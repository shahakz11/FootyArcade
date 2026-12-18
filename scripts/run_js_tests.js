#!/usr/bin/env node
/**
 * Zero-dependency runner for all JavaScript test suites (tests/test_*.js).
 *
 * Discovers every `tests/test_*.js` file in sorted order, executes each in a
 * fresh Node process, and exits non-zero if any suite fails.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const repoRoot = path.resolve(__dirname, '..');
const testsDir = path.join(repoRoot, 'tests');

const testFiles = fs
  .readdirSync(testsDir)
  .filter((name) => name.startsWith('test_') && name.endsWith('.js'))
  .sort();

if (testFiles.length === 0) {
  console.error('ERROR: No JavaScript test files (tests/test_*.js) found.');
  process.exit(1);
}

const failures = [];

for (const fileName of testFiles) {
  const relPath = path.join('tests', fileName);
  console.log(`\n=== Running ${relPath} ===`);
  const result = spawnSync(process.execPath, [relPath], {
    cwd: repoRoot,
    stdio: 'inherit',
  });

  if (result.error) {
    console.error(`FAIL: ${relPath} (${result.error.message})`);
    failures.push({ file: relPath, reason: result.error.message });
  } else if (result.status !== 0) {
    const reason =
      result.signal != null
        ? `terminated by signal ${result.signal}`
        : `exited with code ${result.status}`;
    console.error(`FAIL: ${relPath} (${reason})`);
    failures.push({ file: relPath, reason });
  }
}

const passed = testFiles.length - failures.length;
console.log(`\nJS test summary: ${passed}/${testFiles.length} suites passed.`);

if (failures.length > 0) {
  console.error('Failed suites:');
  for (const failure of failures) {
    console.error(`  - ${failure.file}: ${failure.reason}`);
  }
  process.exit(1);
}
