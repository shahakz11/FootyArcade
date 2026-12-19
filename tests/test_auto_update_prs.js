'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WORKFLOW_PATH = path.resolve(__dirname, '..', '.github', 'workflows', 'auto-update-prs.yml');

function extractGithubScript(workflowText) {
  const lines = workflowText.split(/\r?\n/);
  const scriptStartIdx = lines.findIndex((line) => /^\s*script:\s*\|\s*$/.test(line));
  assert.notEqual(scriptStartIdx, -1, 'Could not locate `script: |` block in auto-update-prs.yml');

  const keyIndent = lines[scriptStartIdx].match(/^(\s*)/)[1].length;
  const bodyLines = [];
  let blockIndent = null;

  for (let i = scriptStartIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '') {
      bodyLines.push('');
      continue;
    }
    const indent = line.match(/^(\s*)/)[1].length;
    if (indent <= keyIndent) {
      break;
    }
    if (blockIndent === null) {
      blockIndent = indent;
    }
    bodyLines.push(line.slice(Math.min(indent, blockIndent)));
  }

  const scriptBody = bodyLines.join('\n').trim();
  assert.ok(scriptBody.length > 0, 'Extracted script body must be non-empty');
  return scriptBody;
}

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const workflowScript = extractGithubScript(fs.readFileSync(WORKFLOW_PATH, 'utf8'));
const runWorkflowScript = new AsyncFunction(
  'github',
  'context',
  'core',
  'setTimeout',
  workflowScript
);

function makePr(number, overrides = {}) {
  return {
    number,
    title: `PR #${number}`,
    draft: false,
    state: 'open',
    auto_merge: { enabled_by: { login: 'owner' } },
    labels: [],
    mergeable_state: 'behind',
    head: { sha: `sha-${number}` },
    ...overrides,
  };
}

function makeError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function createHarness({
  openPrs,
  getPr,
  listFiles,
  updateBranch,
  eventName = 'push',
  payload = {},
}) {
  const logs = { info: [], warning: [], failed: [] };
  const updatedPrs = [];

  const core = {
    info: (msg) => logs.info.push(msg),
    warning: (msg) => logs.warning.push(msg),
    setFailed: (msg) => logs.failed.push(msg),
  };

  const context = {
    eventName,
    repo: { owner: 'shahakz11', repo: 'FootyArcade' },
    payload,
  };

  const pulls = {
    list: 'pulls.list',
    listFiles: 'pulls.listFiles',
    get: async ({ pull_number }) => {
      if (getPr) {
        return getPr(pull_number);
      }
      const match = openPrs.find((pr) => pr.number === pull_number);
      return { data: match };
    },
    updateBranch: async (params) => {
      if (updateBranch) {
        await updateBranch(params);
      }
      updatedPrs.push(params.pull_number);
    },
  };

  const github = {
    rest: { pulls },
    paginate: async (endpoint, params) => {
      if (endpoint === pulls.list) {
        return openPrs;
      }
      if (endpoint === pulls.listFiles) {
        if (listFiles) {
          return listFiles(params.pull_number);
        }
        return [];
      }
      throw new Error(`Unexpected paginate endpoint: ${String(endpoint)}`);
    },
  };

  const instantSetTimeout = (fn) => {
    fn();
  };

  return {
    run: () => runWorkflowScript(github, context, core, instantSetTimeout),
    logs,
    updatedPrs,
  };
}

async function runTests() {
  // 1. Workflow-modifying PR returning HTTP 403 warns & skips without aborting remaining PRs
  {
    const pr1 = makePr(101, { title: 'Update CI workflow' });
    const pr2 = makePr(102, { title: 'Regular feature PR' });
    const harness = createHarness({
      openPrs: [pr1, pr2],
      listFiles: async (num) =>
        num === 101 ? [{ filename: '.github/workflows/ci.yml' }] : [{ filename: 'README.md' }],
      updateBranch: async ({ pull_number }) => {
        if (pull_number === 101) {
          throw makeError(403, 'Resource not accessible by personal access token');
        }
      },
    });

    await harness.run();

    assert.deepEqual(harness.logs.failed, [], '403 on workflow PR must not call core.setFailed');
    assert.deepEqual(harness.updatedPrs, [102], 'Remaining eligible PR #102 must still be updated');
    assert.equal(harness.logs.warning.length, 1);
    assert.match(harness.logs.warning[0], /\.github\/workflows\/ci\.yml/);
    assert.match(harness.logs.warning[0], /workflow/i);
    assert.ok(
      harness.logs.info.some((line) => line.includes('Summary: updated=1, skipped=1.')),
      `Expected updated=1, skipped=1 in logs: ${harness.logs.info.join(' | ')}`
    );
  }

  // 2. Non-workflow PR returning HTTP 403 warns & skips without aborting remaining PRs
  {
    const pr1 = makePr(201, { title: 'Protected fork PR' });
    const pr2 = makePr(202, { title: 'Next eligible PR' });
    const harness = createHarness({
      openPrs: [pr1, pr2],
      listFiles: async () => [{ filename: 'games/index.html' }],
      updateBranch: async ({ pull_number }) => {
        if (pull_number === 201) {
          throw makeError(403, 'Protected branch update failed');
        }
      },
    });

    await harness.run();

    assert.deepEqual(harness.logs.failed, [], 'Per-PR 403 must not call core.setFailed');
    assert.deepEqual(harness.updatedPrs, [202], 'PR #202 must still be updated after PR #201 403');
    assert.equal(harness.logs.warning.length, 1);
    assert.match(harness.logs.warning[0], /HTTP 403/);
    assert.doesNotMatch(harness.logs.warning[0], /\.github\/workflows\/\*/);
  }

  // 3. HTTP 403 where listFiles fails falls back to error message detection and still continues
  {
    const pr1 = makePr(301, { title: 'Workflow rename PR' });
    const pr2 = makePr(302, { title: 'Follow-up PR' });
    const harness = createHarness({
      openPrs: [pr1, pr2],
      listFiles: async () => {
        throw makeError(500, 'GitHub API hiccup');
      },
      updateBranch: async ({ pull_number }) => {
        if (pull_number === 301) {
          throw makeError(
            403,
            'refusing to allow a Personal Access Token to create or update workflow `.github/workflows/ci.yml` without `workflow` scope'
          );
        }
      },
    });

    await harness.run();

    assert.deepEqual(harness.logs.failed, []);
    assert.deepEqual(harness.updatedPrs, [302]);
    assert.ok(
      harness.logs.warning.some((msg) => msg.includes('.github/workflows/*')),
      'Should emit workflow permission warning via error-message fallback'
    );
  }

  // 4. HTTP 401 on updateBranch fails fast and aborts the loop
  {
    const pr1 = makePr(401);
    const pr2 = makePr(402);
    const harness = createHarness({
      openPrs: [pr1, pr2],
      updateBranch: async () => {
        throw makeError(401, 'Bad credentials');
      },
    });

    await harness.run();

    assert.equal(harness.logs.failed.length, 1, 'HTTP 401 must call core.setFailed');
    assert.match(harness.logs.failed[0], /401/);
    assert.deepEqual(harness.updatedPrs, [], 'HTTP 401 must abort before updating subsequent PRs');
  }

  // 5. HTTP 401 on pulls.get fails fast and aborts the loop
  {
    const pr1 = makePr(501);
    const pr2 = makePr(502);
    const harness = createHarness({
      openPrs: [pr1, pr2],
      getPr: async () => {
        throw makeError(401, 'Bad credentials');
      },
    });

    await harness.run();

    assert.equal(harness.logs.failed.length, 1, 'HTTP 401 on pulls.get must call core.setFailed');
    assert.deepEqual(harness.updatedPrs, []);
  }

  // 6. Non-401 error on pulls.get warns & skips PR #1 without blocking PR #2
  {
    const pr1 = makePr(601);
    const pr2 = makePr(602);
    const harness = createHarness({
      openPrs: [pr1, pr2],
      getPr: async (num) => {
        if (num === 601) {
          throw makeError(502, 'Bad Gateway');
        }
        return { data: pr2 };
      },
    });

    await harness.run();

    assert.deepEqual(harness.logs.failed, []);
    assert.deepEqual(harness.updatedPrs, [602]);
    assert.equal(harness.logs.warning.length, 1);
    assert.match(harness.logs.warning[0], /HTTP 502/);
  }

  // 7. HTTP 422 on updateBranch warns & skips PR #1 without blocking PR #2
  {
    const pr1 = makePr(701);
    const pr2 = makePr(702);
    const harness = createHarness({
      openPrs: [pr1, pr2],
      updateBranch: async ({ pull_number }) => {
        if (pull_number === 701) {
          throw makeError(422, 'expected head sha does not match');
        }
      },
    });

    await harness.run();

    assert.deepEqual(harness.logs.failed, []);
    assert.deepEqual(harness.updatedPrs, [702]);
    assert.equal(harness.logs.warning.length, 1);
    assert.match(harness.logs.warning[0], /HTTP 422/);
  }

  // 8. mergeable_state === 'unknown' retries and does not block subsequent PRs
  {
    const pr1 = makePr(801, { mergeable_state: 'unknown' });
    const pr2 = makePr(802, { mergeable_state: 'behind' });
    let pr1Attempts = 0;
    const harness = createHarness({
      openPrs: [pr1, pr2],
      getPr: async (num) => {
        if (num === 801) {
          pr1Attempts++;
          return { data: pr1 };
        }
        return { data: pr2 };
      },
    });

    await harness.run();

    assert.equal(pr1Attempts, 5, 'Should retry unknown mergeable_state up to maxAttempts');
    assert.deepEqual(harness.logs.failed, []);
    assert.deepEqual(harness.updatedPrs, [802]);
    assert.ok(
      harness.logs.info.some((line) => line.includes('Summary: updated=1, skipped=1.')),
      'Should skip unknown PR and update subsequent behind PR'
    );
  }

  console.log('All auto-update-prs workflow tests passed (8/8).');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
