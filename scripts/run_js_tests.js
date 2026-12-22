#!/usr/bin/env node
/**
 * Zero-dependency runner for all JavaScript test suites (tests/test_*.js).
 *
 * Discovers every `tests/test_*.js` file in sorted order, executes each in a
 * fresh Node process inside a bounded async worker pool, buffers per-suite
 * output so logs never interleave, forwards SIGINT/SIGTERM to active children,
 * and exits non-zero if any suite fails.
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const DEFAULT_MAX_JOBS = 4;

function getDefaultJobs(availableParallelism = os.availableParallelism()) {
  const count = Number(availableParallelism);
  if (!Number.isFinite(count) || count < 1) {
    return 1;
  }
  return Math.max(1, Math.min(DEFAULT_MAX_JOBS, Math.floor(count)));
}

function parsePositiveInt(rawValue, sourceLabel) {
  const value = String(rawValue);
  if (!/^[1-9]\d*$/.test(value)) {
    throw new Error(
      `Invalid ${sourceLabel} value "${rawValue}": expected a positive integer (>= 1).`
    );
  }
  const parsed = Number.parseInt(value, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(
      `Invalid ${sourceLabel} value "${rawValue}": expected a positive integer (>= 1).`
    );
  }
  return parsed;
}

function parseArgs(
  argv,
  env = process.env,
  defaultTestsDir = path.resolve(__dirname, '..', 'tests')
) {
  let cliJobsRaw = null;
  let testsDir = defaultTestsDir;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--jobs') {
      if (i + 1 >= argv.length) {
        throw new Error('Missing value for --jobs: expected a positive integer (>= 1).');
      }
      cliJobsRaw = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--jobs=')) {
      cliJobsRaw = arg.slice('--jobs='.length);
    } else if (arg === '--tests-dir') {
      if (i + 1 >= argv.length) {
        throw new Error('Missing value for --tests-dir.');
      }
      testsDir = path.resolve(argv[i + 1]);
      i += 1;
    } else if (arg.startsWith('--tests-dir=')) {
      const dirVal = arg.slice('--tests-dir='.length);
      if (!dirVal) {
        throw new Error('Missing value for --tests-dir.');
      }
      testsDir = path.resolve(dirVal);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  let jobs;
  if (cliJobsRaw !== null) {
    jobs = parsePositiveInt(cliJobsRaw, '--jobs');
  } else if (env.JS_TEST_JOBS !== undefined && String(env.JS_TEST_JOBS).trim() !== '') {
    jobs = parsePositiveInt(env.JS_TEST_JOBS, 'JS_TEST_JOBS');
  } else {
    jobs = getDefaultJobs();
  }

  return { jobs, testsDir };
}

function discoverTestFiles(testsDir) {
  return fs
    .readdirSync(testsDir)
    .filter((name) => name.startsWith('test_') && name.endsWith('.js'))
    .sort();
}

function runSuite({ execPath, spawnTarget, displayPath, cwd, activeChildren }) {
  return new Promise((resolve) => {
    const chunks = [];
    let settled = false;

    const finish = (outcome) => {
      if (settled) {
        return;
      }
      settled = true;
      activeChildren.delete(child);
      resolve({
        file: displayPath,
        chunks,
        ...outcome,
      });
    };

    const child = spawn(execPath, [spawnTarget], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    activeChildren.add(child);

    if (child.stdout) {
      child.stdout.on('data', (data) => {
        chunks.push({ stream: 'stdout', data });
      });
    }
    if (child.stderr) {
      child.stderr.on('data', (data) => {
        chunks.push({ stream: 'stderr', data });
      });
    }

    child.on('error', (error) => {
      finish({
        failed: true,
        reason: error.message,
      });
    });

    child.on('close', (code, signal) => {
      if (signal != null) {
        finish({
          failed: true,
          reason: `terminated by signal ${signal}`,
        });
      } else if (code !== 0) {
        finish({
          failed: true,
          reason: `exited with code ${code}`,
        });
      } else {
        finish({
          failed: false,
          reason: null,
        });
      }
    });
  });
}

function flushSuiteResult(result, { stdout = process.stdout, stderr = process.stderr } = {}) {
  stdout.write(`\n=== Running ${result.file} ===\n`);

  let endedWithNewline = true;
  for (const chunk of result.chunks) {
    if (chunk.data.length === 0) {
      continue;
    }
    const target = chunk.stream === 'stderr' ? stderr : stdout;
    target.write(chunk.data);
    endedWithNewline = chunk.data[chunk.data.length - 1] === 0x0a;
  }

  if (result.failed) {
    if (!endedWithNewline) {
      stderr.write('\n');
    }
    stderr.write(`FAIL: ${result.file} (${result.reason})\n`);
  }
}

async function runTestSuites({
  repoRoot = path.resolve(__dirname, '..'),
  testsDir = path.join(repoRoot, 'tests'),
  jobs = getDefaultJobs(),
  execPath = process.execPath,
  stdout = process.stdout,
  stderr = process.stderr,
  registerSignalHandlers = true,
} = {}) {
  const testFiles = discoverTestFiles(testsDir);

  if (testFiles.length === 0) {
    stderr.write('ERROR: No JavaScript test files (tests/test_*.js) found.\n');
    return {
      exitCode: 1,
      total: 0,
      passed: 0,
      failures: [],
      interruptedSignal: null,
    };
  }

  const isDefaultTestsDir = path.resolve(testsDir) === path.resolve(repoRoot, 'tests');
  const activeChildren = new Set();
  const results = new Array(testFiles.length);
  let nextIndex = 0;
  let interruptedSignal = null;

  const forwardSignal = (signal) => {
    const alreadyInterrupted = interruptedSignal !== null;
    interruptedSignal = signal;
    const forward = alreadyInterrupted ? 'SIGKILL' : signal;
    for (const child of activeChildren) {
      try {
        child.kill(forward);
      } catch {
        // Child may have already exited.
      }
    }
  };

  const onSigInt = () => forwardSignal('SIGINT');
  const onSigTerm = () => forwardSignal('SIGTERM');

  if (registerSignalHandlers) {
    process.on('SIGINT', onSigInt);
    process.on('SIGTERM', onSigTerm);
  }

  try {
    const workerCount = Math.min(jobs, testFiles.length);
    const workers = Array.from({ length: workerCount }, async () => {
      while (interruptedSignal === null) {
        const index = nextIndex;
        if (index >= testFiles.length) {
          break;
        }
        nextIndex += 1;

        const fileName = testFiles[index];
        const displayPath = isDefaultTestsDir ? path.join('tests', fileName) : fileName;
        const spawnTarget = isDefaultTestsDir ? displayPath : path.join(testsDir, fileName);

        const result = await runSuite({
          execPath,
          spawnTarget,
          displayPath,
          cwd: repoRoot,
          activeChildren,
        });
        results[index] = result;
        flushSuiteResult(result, { stdout, stderr });
      }
    });

    await Promise.all(workers);
  } finally {
    if (registerSignalHandlers) {
      process.off('SIGINT', onSigInt);
      process.off('SIGTERM', onSigTerm);
    }
  }

  if (interruptedSignal !== null) {
    const sigNum = os.constants.signals[interruptedSignal] || 1;
    stderr.write(`\nJS test run interrupted by ${interruptedSignal}.\n`);
    return {
      exitCode: 128 + sigNum,
      total: testFiles.length,
      passed: results.filter((r) => r && !r.failed).length,
      failures: results.filter((r) => r && r.failed),
      interruptedSignal,
    };
  }

  const failures = results.filter((r) => r && r.failed);
  const passed = testFiles.length - failures.length;
  stdout.write(`\nJS test summary: ${passed}/${testFiles.length} suites passed.\n`);

  if (failures.length > 0) {
    stderr.write('Failed suites:\n');
    for (const failure of failures) {
      stderr.write(`  - ${failure.file}: ${failure.reason}\n`);
    }
    return {
      exitCode: 1,
      total: testFiles.length,
      passed,
      failures,
      interruptedSignal: null,
    };
  }

  return {
    exitCode: 0,
    total: testFiles.length,
    passed,
    failures: [],
    interruptedSignal: null,
  };
}

async function main(argv = process.argv.slice(2), env = process.env) {
  const repoRoot = path.resolve(__dirname, '..');
  const defaultTestsDir = path.join(repoRoot, 'tests');

  let config;
  try {
    config = parseArgs(argv, env, defaultTestsDir);
  } catch (error) {
    process.stderr.write(`ERROR: ${error.message}\n`);
    process.exitCode = 1;
    return 1;
  }

  const summary = await runTestSuites({
    repoRoot,
    testsDir: config.testsDir,
    jobs: config.jobs,
  });

  if (summary.exitCode !== 0) {
    process.exitCode = summary.exitCode;
  }
  return summary.exitCode;
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`ERROR: ${error && error.stack ? error.stack : String(error)}\n`);
    process.exit(1);
  });
}

module.exports = {
  DEFAULT_MAX_JOBS,
  getDefaultJobs,
  parsePositiveInt,
  parseArgs,
  discoverTestFiles,
  runSuite,
  flushSuiteResult,
  runTestSuites,
  main,
};
