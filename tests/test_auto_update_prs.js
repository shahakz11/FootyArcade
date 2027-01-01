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
  listWorkflowRunsForRepo,
  listCheckRuns,
  checkRunsBySha = {},
  queuedRuns = [],
  inProgressRuns = [],
  eventName = 'push',
  runId = 999999,
  payload = {},
  env = {},
}) {
  const logs = { info: [], warning: [], failed: [] };
  const updatedPrs = [];
  const listedRunStatuses = [];
  const checkedRefs = [];

  const core = {
    info: (msg) => logs.info.push(msg),
    warning: (msg) => logs.warning.push(msg),
    setFailed: (msg) => logs.failed.push(msg),
  };

  const context = {
    eventName,
    runId,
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

  const actions = {
    listWorkflowRunsForRepo: async (params) => {
      listedRunStatuses.push(params.status);
      if (listWorkflowRunsForRepo) {
        return listWorkflowRunsForRepo(params);
      }
      if (params.status === 'queued') {
        return { data: { workflow_runs: queuedRuns } };
      }
      if (params.status === 'in_progress') {
        return { data: { workflow_runs: inProgressRuns } };
      }
      return { data: { workflow_runs: [] } };
    },
  };

  const checks = {
    listForRef: async (params) => {
      checkedRefs.push(params.ref);
      if (listCheckRuns) {
        return listCheckRuns(params);
      }
      return { data: { check_runs: checkRunsBySha[params.ref] || [] } };
    },
  };

  const github = {
    rest: { pulls, actions, checks },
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
    run: async () => {
      const savedEnv = {};
      for (const key of ['MAX_UPDATES_PER_RUN', 'MAX_ACTIVE_WORKFLOW_RUNS', ...Object.keys(env)]) {
        savedEnv[key] = process.env[key];
        if (Object.prototype.hasOwnProperty.call(env, key)) {
          process.env[key] = String(env[key]);
        } else {
          delete process.env[key];
        }
      }
      try {
        return await runWorkflowScript(github, context, core, instantSetTimeout);
      } finally {
        for (const [key, val] of Object.entries(savedEnv)) {
          if (val === undefined) {
            delete process.env[key];
          } else {
            process.env[key] = val;
          }
        }
      }
    },
    logs,
    updatedPrs,
    listedRunStatuses,
    checkedRefs,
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

  // 9. Batch cap defaults to 2 on push events and prioritizes auto_merge before auto-update (oldest first)
  {
    const labelOld = makePr(901, {
      auto_merge: null,
      labels: [{ name: 'auto-update' }],
      updated_at: '2026-01-01T00:00:00Z',
    });
    const autoMergeNewer = makePr(902, {
      auto_merge: { enabled_by: { login: 'owner' } },
      updated_at: '2026-01-03T00:00:00Z',
    });
    const autoMergeOldest = makePr(903, {
      auto_merge: { enabled_by: { login: 'owner' } },
      updated_at: '2026-01-02T00:00:00Z',
    });
    const autoMergeThird = makePr(904, {
      auto_merge: { enabled_by: { login: 'owner' } },
      updated_at: '2026-01-04T00:00:00Z',
    });
    const harness = createHarness({
      openPrs: [labelOld, autoMergeNewer, autoMergeOldest, autoMergeThird],
    });

    await harness.run();

    assert.deepEqual(harness.logs.failed, []);
    assert.deepEqual(
      harness.updatedPrs,
      [903, 902],
      'Should update at most 2 PRs, prioritizing auto_merge oldest-updated first'
    );
    assert.ok(
      harness.logs.info.some((line) => line.includes('Summary: updated=2, skipped=0, deferred=2.')),
      `Expected deferred=2 in summary: ${harness.logs.info.join(' | ')}`
    );
  }

  // 10. Custom MAX_UPDATES_PER_RUN on workflow_dispatch respects cap and skipped PRs do not consume it
  {
    const prClean = makePr(1001, {
      mergeable_state: 'clean',
      updated_at: '2026-01-01T00:00:00Z',
    });
    const prBehind1 = makePr(1002, { updated_at: '2026-01-02T00:00:00Z' });
    const prBehind2 = makePr(1003, { updated_at: '2026-01-03T00:00:00Z' });
    const harness = createHarness({
      eventName: 'workflow_dispatch',
      openPrs: [prClean, prBehind1, prBehind2],
      env: { MAX_UPDATES_PER_RUN: '1' },
    });

    await harness.run();

    assert.deepEqual(harness.logs.failed, []);
    assert.deepEqual(harness.updatedPrs, [1002]);
    assert.deepEqual(
      harness.listedRunStatuses,
      [],
      'workflow_dispatch should not be blocked by push queue guard'
    );
  }

  // 11. Active workflow runs meeting pool budget skips bulk updates on push events
  {
    const pr1 = makePr(1101);
    const pr2 = makePr(1102);
    const harness = createHarness({
      eventName: 'push',
      runId: 500,
      openPrs: [pr1, pr2],
      queuedRuns: [{ id: 101 }, { id: 102 }],
      inProgressRuns: [{ id: 103 }, { id: 104 }, { id: 500 }],
    });

    await harness.run();

    assert.deepEqual(harness.logs.failed, []);
    assert.deepEqual(harness.updatedPrs, [], 'Should skip bulk updates when active runs >= 4');
    assert.deepEqual(harness.listedRunStatuses.sort(), ['in_progress', 'queued']);
    assert.ok(
      harness.logs.info.some((line) => line.includes('Skipping bulk PR auto-updates')),
      `Expected skip log when queue is busy: ${harness.logs.info.join(' | ')}`
    );
  }

  // 12. Single-PR pull_request trigger updates immediately even when queue is busy
  {
    const pr1 = makePr(1201, {
      auto_merge: null,
      labels: [{ name: 'auto-update' }],
    });
    const harness = createHarness({
      eventName: 'pull_request',
      payload: { pull_request: pr1 },
      openPrs: [pr1],
      queuedRuns: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }],
      inProgressRuns: [{ id: 6 }, { id: 7 }],
    });

    await harness.run();

    assert.deepEqual(harness.logs.failed, []);
    assert.deepEqual(harness.updatedPrs, [1201]);
    assert.deepEqual(
      harness.listedRunStatuses,
      [],
      'Single-PR pull_request trigger must bypass active-run queue check'
    );
  }

  // 13. workflow_run trigger enforces MAX_ACTIVE_WORKFLOW_RUNS budget guard and recovers when under budget
  {
    const pr1 = makePr(1301);
    const pr2 = makePr(1302);
    const busyHarness = createHarness({
      eventName: 'workflow_run',
      runId: 600,
      openPrs: [pr1, pr2],
      queuedRuns: [{ id: 201 }, { id: 202 }],
      inProgressRuns: [{ id: 203 }, { id: 204 }, { id: 600 }],
    });

    await busyHarness.run();

    assert.deepEqual(busyHarness.logs.failed, []);
    assert.deepEqual(
      busyHarness.updatedPrs,
      [],
      'workflow_run must skip bulk updates when active runs meet or exceed budget'
    );
    assert.deepEqual(busyHarness.listedRunStatuses.sort(), ['in_progress', 'queued']);

    const readyHarness = createHarness({
      eventName: 'workflow_run',
      runId: 601,
      openPrs: [pr1, pr2],
      queuedRuns: [{ id: 201 }],
      inProgressRuns: [{ id: 202 }, { id: 601 }],
    });

    await readyHarness.run();

    assert.deepEqual(readyHarness.logs.failed, []);
    assert.deepEqual(
      readyHarness.updatedPrs,
      [1301, 1302],
      'workflow_run must update behind PRs once active runs drop below budget'
    );
    assert.deepEqual(readyHarness.listedRunStatuses.sort(), ['in_progress', 'queued']);
  }

  // 14. schedule trigger enforces MAX_ACTIVE_WORKFLOW_RUNS budget guard and recovers when under budget
  {
    const pr1 = makePr(1401);
    const pr2 = makePr(1402);
    const busyHarness = createHarness({
      eventName: 'schedule',
      runId: 700,
      openPrs: [pr1, pr2],
      queuedRuns: [{ id: 301 }, { id: 302 }],
      inProgressRuns: [{ id: 303 }, { id: 304 }],
    });

    await busyHarness.run();

    assert.deepEqual(busyHarness.logs.failed, []);
    assert.deepEqual(
      busyHarness.updatedPrs,
      [],
      'schedule must skip bulk updates when active runs meet or exceed budget'
    );
    assert.deepEqual(busyHarness.listedRunStatuses.sort(), ['in_progress', 'queued']);

    const readyHarness = createHarness({
      eventName: 'schedule',
      runId: 701,
      openPrs: [pr1, pr2],
      queuedRuns: [],
      inProgressRuns: [{ id: 301 }, { id: 701 }],
    });

    await readyHarness.run();

    assert.deepEqual(readyHarness.logs.failed, []);
    assert.deepEqual(
      readyHarness.updatedPrs,
      [1401, 1402],
      'schedule must update behind PRs when active runs are below budget'
    );
  }

  // 15. Passing-check prioritization puts passing auto_merge PRs ahead of older failing/pending PRs
  {
    const failingOlder = makePr(1501, {
      updated_at: '2026-01-01T00:00:00Z',
    });
    const pendingOlder = makePr(1502, {
      updated_at: '2026-01-02T00:00:00Z',
    });
    const passingNewer = makePr(1503, {
      updated_at: '2026-01-04T00:00:00Z',
    });
    const passingRerun = makePr(1504, {
      updated_at: '2026-01-03T00:00:00Z',
    });
    const labelOnly = makePr(1505, {
      auto_merge: null,
      labels: [{ name: 'auto-update' }],
      updated_at: '2025-12-31T00:00:00Z',
    });

    const harness = createHarness({
      eventName: 'workflow_run',
      openPrs: [failingOlder, pendingOlder, passingNewer, passingRerun, labelOnly],
      checkRunsBySha: {
        'sha-1501': [
          { name: 'CI Gate (All Tests & Builds)', status: 'completed', conclusion: 'failure' },
          { name: 'Lint Gate (All Checks)', status: 'completed', conclusion: 'success' },
          { name: 'Deploy PR Verification Gate', status: 'completed', conclusion: 'success' },
        ],
        'sha-1502': [
          { name: 'CI Gate (All Tests & Builds)', status: 'in_progress', conclusion: null },
          { name: 'Lint Gate (All Checks)', status: 'completed', conclusion: 'success' },
          { name: 'Deploy PR Verification Gate', status: 'completed', conclusion: 'success' },
        ],
        'sha-1503': [
          { name: 'CI Gate (All Tests & Builds)', status: 'completed', conclusion: 'success' },
          { name: 'Lint Gate (All Checks)', status: 'completed', conclusion: 'success' },
          { name: 'Deploy PR Verification Gate', status: 'completed', conclusion: 'success' },
        ],
        'sha-1504': [
          {
            id: 1,
            name: 'CI Gate (All Tests & Builds)',
            status: 'completed',
            conclusion: 'failure',
            completed_at: '2026-01-03T01:00:00Z',
          },
          {
            id: 2,
            name: 'CI Gate (All Tests & Builds)',
            status: 'completed',
            conclusion: 'success',
            completed_at: '2026-01-03T02:00:00Z',
          },
          { name: 'Lint Gate (All Checks)', status: 'completed', conclusion: 'success' },
          { name: 'Deploy PR Verification Gate', status: 'completed', conclusion: 'success' },
        ],
      },
    });

    await harness.run();

    assert.deepEqual(harness.logs.failed, []);
    assert.deepEqual(
      harness.updatedPrs,
      [1504, 1503],
      'Passing auto_merge PRs (oldest passing first, including re-run passes) must sort ahead of older failing/pending PRs'
    );
    assert.ok(
      !harness.checkedRefs.includes('sha-1505'),
      'Should not query check runs for non-auto_merge labeled PRs'
    );
  }

  // 16. HTTP 403 on checks.listForRef emits a warning and falls back to auto_merge + oldest-updated order
  {
    const olderPr = makePr(1601, { updated_at: '2026-01-01T00:00:00Z' });
    const newerPr = makePr(1602, { updated_at: '2026-01-02T00:00:00Z' });
    const thirdPr = makePr(1603, { updated_at: '2026-01-03T00:00:00Z' });
    const harness = createHarness({
      eventName: 'push',
      openPrs: [thirdPr, newerPr, olderPr],
      listCheckRuns: async () => {
        throw makeError(403, 'Resource not accessible by personal access token');
      },
    });

    await harness.run();

    assert.deepEqual(harness.logs.failed, [], 'HTTP 403 on checks.listForRef must not fail run');
    assert.equal(
      harness.checkedRefs.length,
      1,
      'HTTP 403 on checks.listForRef should stop checking remaining PRs and fall back immediately'
    );
    assert.equal(harness.logs.warning.length, 1);
    assert.match(harness.logs.warning[0], /HTTP 403/);
    assert.deepEqual(
      harness.updatedPrs,
      [1601, 1602],
      'Must fall back cleanly to oldest-updated auto_merge sort order'
    );
  }

  // 17. HTTP 401 on checks.listForRef fails fast without updating PRs
  {
    const pr1 = makePr(1701, { updated_at: '2026-01-01T00:00:00Z' });
    const pr2 = makePr(1702, { updated_at: '2026-01-02T00:00:00Z' });
    const harness = createHarness({
      eventName: 'workflow_run',
      openPrs: [pr1, pr2],
      listCheckRuns: async () => {
        throw makeError(401, 'Bad credentials');
      },
    });

    await harness.run();

    assert.equal(
      harness.logs.failed.length,
      1,
      'HTTP 401 on checks.listForRef must call core.setFailed'
    );
    assert.match(harness.logs.failed[0], /401/);
    assert.deepEqual(harness.updatedPrs, []);
  }

  // 18. Batch-cap draining across sequential push and recovery runs clears all behind PRs
  {
    const prs = [
      makePr(1801, { updated_at: '2026-01-01T00:00:00Z' }),
      makePr(1802, { updated_at: '2026-01-02T00:00:00Z' }),
      makePr(1803, { updated_at: '2026-01-03T00:00:00Z' }),
      makePr(1804, { updated_at: '2026-01-04T00:00:00Z' }),
    ];

    const firstRun = createHarness({
      eventName: 'push',
      openPrs: prs,
      updateBranch: async ({ pull_number }) => {
        const target = prs.find((pr) => pr.number === pull_number);
        if (target) {
          target.mergeable_state = 'clean';
        }
      },
    });
    await firstRun.run();

    assert.deepEqual(firstRun.logs.failed, []);
    assert.deepEqual(firstRun.updatedPrs, [1801, 1802]);
    assert.ok(
      firstRun.logs.info.some((line) => line.includes('Summary: updated=2, skipped=0, deferred=2.'))
    );

    const recoveryRun = createHarness({
      eventName: 'workflow_run',
      openPrs: prs,
      updateBranch: async ({ pull_number }) => {
        const target = prs.find((pr) => pr.number === pull_number);
        if (target) {
          target.mergeable_state = 'clean';
        }
      },
    });
    await recoveryRun.run();

    assert.deepEqual(recoveryRun.logs.failed, []);
    assert.deepEqual(
      recoveryRun.updatedPrs,
      [1803, 1804],
      'Subsequent recovery run must drain deferred behind PRs'
    );
    assert.ok(
      recoveryRun.logs.info.some((line) => line.includes('Summary: updated=2, skipped=2.'))
    );
  }

  // 19. Workflow YAML declares only manual workflow_dispatch (no automated triggers) under non-strict ruleset
  {
    const workflowYaml = fs.readFileSync(WORKFLOW_PATH, 'utf8');
    const onMatch = workflowYaml.match(/\non:\r?\n([\s\S]*?)\npermissions:/);
    assert.ok(onMatch, 'Could not locate top-level `on:` block in auto-update-prs.yml');
    const onBlock = onMatch[1];

    assert.match(
      onBlock,
      /^ {2}workflow_dispatch:\s*$/m,
      'auto-update-prs.yml must declare workflow_dispatch under on:'
    );
    assert.match(
      onBlock,
      /^\s+max_updates:\s*$/m,
      'auto-update-prs.yml workflow_dispatch must retain max_updates input'
    );
    for (const forbiddenTrigger of ['push', 'workflow_run', 'schedule', 'pull_request']) {
      assert.doesNotMatch(
        onBlock,
        new RegExp(`^  ${forbiddenTrigger}:`, 'm'),
        `auto-update-prs.yml must not declare automated '${forbiddenTrigger}' trigger under non-strict ruleset`
      );
    }
    assert.match(
      workflowYaml,
      /^permissions:\s*\{\}\s*$/m,
      'auto-update-prs.yml must preserve least-privilege permissions: {}'
    );
    assert.match(
      workflowYaml,
      /^ {2}group: auto-update-prs-\$\{\{ github\.ref \}\}\s*$/m,
      'auto-update-prs.yml must use simplified ref-scoped concurrency group'
    );
    assert.match(
      workflowYaml,
      /^ {2}cancel-in-progress: false\s*$/m,
      'auto-update-prs.yml must set cancel-in-progress: false'
    );
  }

  console.log('All auto-update-prs workflow tests passed (19/19).');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
