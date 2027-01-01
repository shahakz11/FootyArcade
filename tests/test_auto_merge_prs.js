'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WORKFLOW_PATH = path.resolve(__dirname, '..', '.github', 'workflows', 'auto-merge-prs.yml');

function extractGithubScript(workflowText) {
  const lines = workflowText.split(/\r?\n/);
  const scriptStartIdx = lines.findIndex((line) => /^\s*script:\s*\|\s*$/.test(line));
  assert.notEqual(scriptStartIdx, -1, 'Could not locate `script: |` block in auto-merge-prs.yml');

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
const runWorkflowScript = new AsyncFunction('github', 'context', 'core', workflowScript);

function makePr(number, overrides = {}) {
  return {
    number,
    node_id: `PR_node_${number}`,
    title: `PR #${number}`,
    draft: false,
    auto_merge: null,
    labels: [],
    head: {
      sha: `sha-${number}`,
      repo: { full_name: 'shahakz11/FootyArcade' },
    },
    ...overrides,
  };
}

function makeError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function createHarness({
  openPrs = [],
  graphql,
  merge,
  getPr,
  eventName = 'pull_request',
  payload = {},
  env = {},
}) {
  const logs = { info: [], warning: [], failed: [] };
  const graphqlCalls = [];
  const mergeCalls = [];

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

  const github = {
    rest: {
      pulls: {
        list: 'pulls.list',
        get: async ({ pull_number }) => {
          if (getPr) {
            return getPr(pull_number);
          }
          const match = openPrs.find((pr) => pr.number === pull_number);
          return { data: match };
        },
        merge: async (params) => {
          mergeCalls.push(params);
          if (merge) {
            return merge(params);
          }
          return { data: { merged: true } };
        },
      },
    },
    paginate: async (endpoint) => {
      assert.equal(endpoint, 'pulls.list');
      return openPrs;
    },
    graphql: async (query, variables) => {
      graphqlCalls.push({ query, variables });
      if (graphql) {
        return graphql(query, variables);
      }
      return { enablePullRequestAutoMerge: { pullRequest: { number: 1 } } };
    },
  };

  return {
    logs,
    graphqlCalls,
    mergeCalls,
    run: async () => {
      const prevMethod = process.env.MERGE_METHOD;
      if (env.MERGE_METHOD !== undefined) {
        process.env.MERGE_METHOD = env.MERGE_METHOD;
      } else {
        delete process.env.MERGE_METHOD;
      }
      try {
        await runWorkflowScript(github, context, core);
      } finally {
        if (prevMethod === undefined) {
          delete process.env.MERGE_METHOD;
        } else {
          process.env.MERGE_METHOD = prevMethod;
        }
      }
    },
  };
}

async function runTests() {
  // 1. Single-PR pull_request event enables SQUASH auto-merge
  {
    const pr = makePr(101);
    const h = createHarness({
      eventName: 'pull_request',
      payload: { pull_request: pr },
    });
    await h.run();
    assert.equal(h.graphqlCalls.length, 1);
    assert.deepEqual(h.graphqlCalls[0].variables, {
      pullRequestId: 'PR_node_101',
      mergeMethod: 'SQUASH',
    });
    assert.equal(h.logs.failed.length, 0);
    assert.ok(
      h.logs.info.some((line) => line.includes('enabled=1, merged=0, skipped=0, failed=0'))
    );
  }

  // 2. workflow_dispatch skips drafts, external forks, already-enabled, and opt-out labels
  {
    const openPrs = [
      makePr(201),
      makePr(202, { draft: true }),
      makePr(203, { head: { sha: 'sha-203', repo: { full_name: 'someone/FootyArcade' } } }),
      makePr(204, { auto_merge: { merge_method: 'squash' } }),
      makePr(205, { labels: [{ name: 'No-Auto-Merge' }] }),
      makePr(206, { labels: [{ name: 'do-not-merge' }] }),
    ];
    const h = createHarness({
      eventName: 'workflow_dispatch',
      openPrs,
      env: { MERGE_METHOD: 'REBASE' },
    });
    await h.run();
    assert.equal(h.graphqlCalls.length, 1);
    assert.deepEqual(h.graphqlCalls[0].variables, {
      pullRequestId: 'PR_node_201',
      mergeMethod: 'REBASE',
    });
    assert.equal(h.logs.failed.length, 0);
    assert.ok(
      h.logs.info.some((line) => line.includes('enabled=1, merged=0, skipped=5, failed=0'))
    );
  }

  // 3. Clean status PR is merged directly with head SHA pinned
  {
    const pr = makePr(301);
    const h = createHarness({
      eventName: 'pull_request',
      payload: { pull_request: pr },
      graphql: async () => {
        throw makeError(422, 'Pull request is in clean status');
      },
    });
    await h.run();
    assert.equal(h.mergeCalls.length, 1);
    assert.deepEqual(h.mergeCalls[0], {
      owner: 'shahakz11',
      repo: 'FootyArcade',
      pull_number: 301,
      merge_method: 'squash',
      sha: 'sha-301',
    });
    assert.equal(h.logs.failed.length, 0);
    assert.ok(
      h.logs.info.some((line) => line.includes('enabled=0, merged=1, skipped=0, failed=0'))
    );
  }

  // 4. Already-enabled GraphQL error is treated as a clean skip
  {
    const pr = makePr(401);
    const h = createHarness({
      eventName: 'pull_request',
      payload: { pull_request: pr },
      graphql: async () => {
        throw makeError(422, 'Auto-merge is already enabled for this pull request');
      },
    });
    await h.run();
    assert.equal(h.mergeCalls.length, 0);
    assert.equal(h.logs.failed.length, 0);
    assert.ok(
      h.logs.info.some((line) => line.includes('enabled=0, merged=0, skipped=1, failed=0'))
    );
  }

  // 5. HTTP 401 fails fast and stops processing remaining PRs
  {
    const openPrs = [makePr(501), makePr(502)];
    const h = createHarness({
      eventName: 'workflow_dispatch',
      openPrs,
      graphql: async () => {
        throw makeError(401, 'Bad credentials');
      },
    });
    await h.run();
    assert.equal(h.graphqlCalls.length, 1);
    assert.equal(h.logs.failed.length, 1);
    assert.match(h.logs.failed[0], /401/);
  }

  // 6. Single-PR pull_request_target event enables SQUASH auto-merge without paginating pulls.list
  {
    const pr = makePr(601);
    const h = createHarness({
      eventName: 'pull_request_target',
      payload: { pull_request: pr },
    });
    await h.run();
    assert.equal(h.graphqlCalls.length, 1);
    assert.deepEqual(h.graphqlCalls[0].variables, {
      pullRequestId: 'PR_node_601',
      mergeMethod: 'SQUASH',
    });
    assert.equal(h.logs.failed.length, 0);
    assert.ok(
      h.logs.info.some((line) => line.includes('enabled=1, merged=0, skipped=0, failed=0'))
    );
  }

  // 7. Single-PR pull_request_target failure marks step failed
  {
    const pr = makePr(701);
    const h = createHarness({
      eventName: 'pull_request_target',
      payload: { pull_request: pr },
      graphql: async () => {
        throw makeError(422, 'Pull request cannot be auto-merged');
      },
    });
    await h.run();
    assert.equal(h.logs.failed.length, 1);
    assert.match(h.logs.failed[0], /Failed to enable auto-merge on 1 PR/);
  }

  // 8. Workflow trigger uses pull_request_target with synchronize and !auto_merge guard
  {
    const workflowYaml = fs.readFileSync(WORKFLOW_PATH, 'utf8');
    assert.match(
      workflowYaml,
      /^\s*pull_request_target:\s*$/m,
      'auto-merge-prs.yml must trigger on pull_request_target so PRs opened with merge conflicts still run'
    );
    assert.match(
      workflowYaml,
      /^\s*-\s*synchronize\s*$/m,
      'auto-merge-prs.yml must include synchronize as a fallback trigger'
    );
    assert.match(
      workflowYaml,
      /!github\.event\.pull_request\.auto_merge/,
      'auto-merge-prs.yml job condition must skip PRs that already have auto_merge enabled'
    );
    assert.doesNotMatch(
      workflowYaml,
      /actions\/checkout/,
      'pull_request_target workflow must never check out untrusted PR code'
    );
  }

  console.log('All auto-merge-prs workflow tests passed (8/8).');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
