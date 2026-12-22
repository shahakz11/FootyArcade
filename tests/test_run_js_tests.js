#!/usr/bin/env node
/**
 * Automated tests for scripts/run_js_tests.js.
 *
 * Verifies default concurrency calculation, CLI/env argument parsing,
 * bounded parallel worker execution, --jobs=1 serial fallback,
 * non-interleaved buffered output, failure reporting, empty-directory
 * handling, and SIGTERM signal forwarding to active child processes.
 */

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const runnerPath = path.resolve(__dirname, '..', 'scripts', 'run_js_tests.js');
const runner = require(runnerPath);

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function runRunnerCli(args, envOverrides = {}) {
  const env = { ...process.env };
  delete env.JS_TEST_JOBS;
  for (const [key, value] of Object.entries(envOverrides)) {
    if (value === undefined) {
      delete env[key];
    } else {
      env[key] = value;
    }
  }
  return spawnSync(process.execPath, [runnerPath, ...args], {
    encoding: 'utf8',
    env,
  });
}

function testDefaultConcurrencyAndArgParsing() {
  assert.equal(runner.getDefaultJobs(1), 1);
  assert.equal(runner.getDefaultJobs(2), 2);
  assert.equal(runner.getDefaultJobs(4), 4);
  assert.equal(runner.getDefaultJobs(16), 4);
  assert.equal(runner.getDefaultJobs(0), 1);
  assert.equal(runner.getDefaultJobs(-3), 1);
  assert.equal(runner.getDefaultJobs(Number.NaN), 1);

  assert.equal(runner.parseArgs(['--jobs=2'], {}).jobs, 2);
  assert.equal(runner.parseArgs(['--jobs', '3'], {}).jobs, 3);
  assert.equal(runner.parseArgs([], { JS_TEST_JOBS: '2' }).jobs, 2);
  // CLI flag takes precedence over JS_TEST_JOBS (even if env is invalid)
  assert.equal(runner.parseArgs(['--jobs=1'], { JS_TEST_JOBS: '4' }).jobs, 1);
  assert.equal(runner.parseArgs(['--jobs', '3'], { JS_TEST_JOBS: 'invalid' }).jobs, 3);

  const invalidCases = [
    [['--jobs=0'], {}],
    [['--jobs=-1'], {}],
    [['--jobs=1.5'], {}],
    [['--jobs=abc'], {}],
    [['--jobs='], {}],
    [['--jobs'], {}],
    [[], { JS_TEST_JOBS: '0' }],
    [[], { JS_TEST_JOBS: '-2' }],
    [[], { JS_TEST_JOBS: 'not-a-number' }],
    [['--unknown-flag'], {}],
  ];

  for (const [argv, env] of invalidCases) {
    assert.throws(() => runner.parseArgs(argv, env), /Invalid|Missing|Unknown/);
  }

  const badCli = runRunnerCli(['--jobs=0']);
  assert.equal(badCli.status, 1);
  assert.match(badCli.stderr, /Invalid --jobs value/);

  const badEnv = runRunnerCli([], { JS_TEST_JOBS: 'abc' });
  assert.equal(badEnv.status, 1);
  assert.match(badEnv.stderr, /Invalid JS_TEST_JOBS value/);
}

function writeConcurrencyFixtures(dir, count, delayMs) {
  const stateDir = path.join(dir, 'state');
  fs.mkdirSync(stateDir, { recursive: true });
  const logFile = path.join(stateDir, 'events.log');

  for (let i = 1; i <= count; i += 1) {
    const name = `test_suite_${String(i).padStart(2, '0')}.js`;
    const script = `
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const stateDir = ${JSON.stringify(stateDir)};
const logFile = ${JSON.stringify(logFile)};
const marker = path.join(stateDir, ${JSON.stringify(name)} + '.running');
fs.writeFileSync(marker, String(process.pid));
const active = fs.readdirSync(stateDir).filter((f) => f.endsWith('.running')).length;
fs.appendFileSync(logFile, JSON.stringify({ suite: ${JSON.stringify(name)}, active }) + '\\n');
setTimeout(() => {
  try { fs.unlinkSync(marker); } catch {}
  console.log('PASSED ' + ${JSON.stringify(name)});
}, ${delayMs});
`;
    fs.writeFileSync(path.join(dir, name), script, 'utf8');
  }

  return { logFile };
}

function testConcurrencyBoundsAndSerialFallback() {
  // 1. Bounded parallelism with --jobs=2
  const parallelDir = makeTempDir('js-runner-parallel-');
  try {
    const { logFile } = writeConcurrencyFixtures(parallelDir, 6, 120);
    const res = runRunnerCli(['--tests-dir', parallelDir, '--jobs=2']);
    assert.equal(res.status, 0, `Expected exit 0, got ${res.status}: ${res.stderr}`);
    assert.match(res.stdout, /JS test summary: 6\/6 suites passed\./);

    const events = fs
      .readFileSync(logFile, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    assert.equal(events.length, 6);
    const maxActive = Math.max(...events.map((e) => e.active));
    assert.ok(maxActive >= 2, `Expected concurrent execution (>=2 active), saw max ${maxActive}`);
    assert.ok(maxActive <= 2, `Expected concurrency bound <=2, saw max ${maxActive}`);
  } finally {
    fs.rmSync(parallelDir, { recursive: true, force: true });
  }

  // 2. Serial fallback with --jobs=1
  const serialDir = makeTempDir('js-runner-serial-');
  try {
    const { logFile } = writeConcurrencyFixtures(serialDir, 4, 40);
    const res = runRunnerCli(['--tests-dir', serialDir, '--jobs=1']);
    assert.equal(res.status, 0, `Expected exit 0, got ${res.status}: ${res.stderr}`);
    assert.match(res.stdout, /JS test summary: 4\/4 suites passed\./);

    const events = fs
      .readFileSync(logFile, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    assert.equal(events.length, 4);
    const maxActive = Math.max(...events.map((e) => e.active));
    assert.equal(maxActive, 1, `Expected strictly serial execution (max 1), saw ${maxActive}`);
    assert.deepEqual(
      events.map((e) => e.suite),
      ['test_suite_01.js', 'test_suite_02.js', 'test_suite_03.js', 'test_suite_04.js']
    );
  } finally {
    fs.rmSync(serialDir, { recursive: true, force: true });
  }

  // 3. Environment variable JS_TEST_JOBS=2 works when --jobs is omitted
  const envDir = makeTempDir('js-runner-env-');
  try {
    const { logFile } = writeConcurrencyFixtures(envDir, 4, 100);
    const res = runRunnerCli(['--tests-dir', envDir], { JS_TEST_JOBS: '2' });
    assert.equal(res.status, 0, `Expected exit 0, got ${res.status}: ${res.stderr}`);
    const events = fs
      .readFileSync(logFile, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    const maxActive = Math.max(...events.map((e) => e.active));
    assert.ok(maxActive >= 2 && maxActive <= 2, `Expected maxActive === 2, saw ${maxActive}`);
  } finally {
    fs.rmSync(envDir, { recursive: true, force: true });
  }
}

function testNonInterleavedOutput() {
  const dir = makeTempDir('js-runner-output-');
  try {
    const suiteNames = ['test_alpha.js', 'test_beta.js', 'test_gamma.js', 'test_delta.js'];
    for (const name of suiteNames) {
      const script = `
'use strict';
const lines = [1, 2, 3, 4, 5];
let idx = 0;
function emit() {
  if (idx >= lines.length) return;
  console.log(${JSON.stringify(name)} + ' line ' + lines[idx]);
  idx += 1;
  setTimeout(emit, 15);
}
emit();
`;
      fs.writeFileSync(path.join(dir, name), script, 'utf8');
    }

    const res = runRunnerCli(['--tests-dir', dir, '--jobs=4']);
    assert.equal(res.status, 0, `Expected exit 0, got ${res.status}: ${res.stderr}`);

    for (const name of suiteNames) {
      const expectedBlock = [
        `=== Running ${name} ===`,
        `${name} line 1`,
        `${name} line 2`,
        `${name} line 3`,
        `${name} line 4`,
        `${name} line 5`,
      ].join('\n');
      assert.ok(
        res.stdout.includes(expectedBlock),
        `Expected contiguous non-interleaved block for ${name}.\nActual stdout:\n${res.stdout}`
      );
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function testFailureReportingAndEmptyDirectory() {
  const failDir = makeTempDir('js-runner-fail-');
  try {
    fs.writeFileSync(path.join(failDir, 'test_01_pass.js'), "console.log('pass ok');\n", 'utf8');
    fs.writeFileSync(
      path.join(failDir, 'test_02_fail.js'),
      "console.log('before boom');\nconsole.error('boom detail');\nprocess.exit(2);\n",
      'utf8'
    );
    fs.writeFileSync(
      path.join(failDir, 'test_03_signal.js'),
      "console.log('about to signal');\nprocess.kill(process.pid, 'SIGTERM');\n",
      'utf8'
    );

    const res = runRunnerCli(['--tests-dir', failDir, '--jobs=2']);
    assert.equal(res.status, 1, `Expected exit 1 on suite failures, got ${res.status}`);
    assert.match(res.stdout, /JS test summary: 1\/3 suites passed\./);
    assert.match(res.stderr, /Failed suites:/);
    assert.match(res.stderr, /- test_02_fail\.js: exited with code 2/);
    assert.match(res.stderr, /- test_03_signal\.js: terminated by signal SIGTERM/);
    assert.match(res.stderr, /boom detail/);
  } finally {
    fs.rmSync(failDir, { recursive: true, force: true });
  }

  const emptyDir = makeTempDir('js-runner-empty-');
  try {
    const res = runRunnerCli(['--tests-dir', emptyDir]);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /No JavaScript test files/);
  } finally {
    fs.rmSync(emptyDir, { recursive: true, force: true });
  }
}

async function testSignalForwarding() {
  const dir = makeTempDir('js-runner-signal-');
  const pidFile = path.join(dir, 'child.pid');
  try {
    const script = `
'use strict';
const fs = require('node:fs');
fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
setTimeout(() => {}, 15000);
`;
    fs.writeFileSync(path.join(dir, 'test_sleeper.js'), script, 'utf8');

    const child = spawn(process.execPath, [runnerPath, '--tests-dir', dir, '--jobs=1'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const deadline = Date.now() + 5000;
    while (!fs.existsSync(pidFile) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.ok(fs.existsSync(pidFile), 'Expected child sleeper test to start and write PID file');
    const grandchildPid = Number.parseInt(fs.readFileSync(pidFile, 'utf8').trim(), 10);
    assert.ok(Number.isInteger(grandchildPid) && grandchildPid > 0);

    const exitPromise = new Promise((resolve) => {
      child.on('close', (code, signal) => resolve({ code, signal }));
    });

    child.kill('SIGTERM');
    const outcome = await exitPromise;
    assert.ok(
      outcome.code !== 0 || outcome.signal !== null,
      `Expected non-zero exit after SIGTERM, got ${JSON.stringify(outcome)}`
    );

    // Give the OS a brief moment to reap the forwarded child process
    const reapDeadline = Date.now() + 2000;
    let alive = true;
    while (Date.now() < reapDeadline) {
      try {
        process.kill(grandchildPid, 0);
        await new Promise((r) => setTimeout(r, 25));
      } catch {
        alive = false;
        break;
      }
    }
    if (alive) {
      try {
        process.kill(grandchildPid, 'SIGKILL');
      } catch {
        // Ignore cleanup errors.
      }
    }
    assert.equal(alive, false, `Grandchild PID ${grandchildPid} should not be left orphaned`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function runAll() {
  testDefaultConcurrencyAndArgParsing();
  testConcurrencyBoundsAndSerialFallback();
  testNonInterleavedOutput();
  testFailureReportingAndEmptyDirectory();
  await testSignalForwarding();
  console.log('✅ All JS test runner worker pool tests passed!');
}

runAll().catch((error) => {
  console.error(error);
  process.exit(1);
});
