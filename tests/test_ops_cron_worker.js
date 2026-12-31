/**
 * Unit & schedule-parity tests for workers/ops-cron/src/index.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');

async function runTests() {
  console.log('Running Ops Cron Worker unit & parity tests...');

  const workerPath = path.join(ROOT, 'workers/ops-cron/src/index.js');
  const mod = await import(pathToFileURL(workerPath).href);
  const {
    CRON_DISPATCH_JOBS,
    resolveDueJobs,
    dispatchGitHubWorkflow,
    runSyntheticProbes,
    runScheduledTick,
    default: worker,
  } = mod;

  // 1. Schedule parity with scripts/setup_cronjob_org.py
  {
    const pySource = fs.readFileSync(path.join(ROOT, 'scripts/setup_cronjob_org.py'), 'utf8');
    assert.strictEqual(CRON_DISPATCH_JOBS.length, 7, 'Expected 7 canonical cron jobs');

    const byWorkflow = {};
    for (const job of CRON_DISPATCH_JOBS) {
      byWorkflow[job.workflow] = (byWorkflow[job.workflow] || 0) + 1;
      assert(
        pySource.includes(`"${job.workflow}"`),
        `Expected setup_cronjob_org.py to reference workflow ${job.workflow}`
      );
      if (job.workflow === 'daily_shorts_reels.yml') {
        assert(
          pySource.includes(`"mode": "${job.body.inputs.mode}"`),
          `Expected setup_cronjob_org.py to include mode ${job.body.inputs.mode}`
        );
      }
    }
    assert.strictEqual(byWorkflow['deploy.yml'], 1);
    assert.strictEqual(byWorkflow['daily_shorts_reels.yml'], 5);
    assert.strictEqual(byWorkflow['auto_reply_comments.yml'], 1);
    console.log('  ✓ Schedule parity with scripts/setup_cronjob_org.py verified (7 jobs)');
  }

  // 2. resolveDueJobs across all 96 15-minute UTC slots in a 24h day
  {
    let totalFires = 0;
    const firesById = {};
    for (let h = 0; h < 24; h++) {
      for (const m of [0, 15, 30, 45]) {
        const dt = new Date(Date.UTC(2026, 11, 31, h, m, 5));
        const due = resolveDueJobs(dt);
        totalFires += due.length;
        for (const job of due) {
          firesById[job.id] = (firesById[job.id] || 0) + 1;
        }
      }
    }
    assert.strictEqual(firesById.midnight_firebase_deploy, 1);
    assert.strictEqual(firesById.morning_career_flight_short, 1);
    assert.strictEqual(firesById.morning_this_and_that_short, 1);
    assert.strictEqual(firesById.midday_linem_up_short, 1);
    assert.strictEqual(firesById.afternoon_played_with_short, 1);
    assert.strictEqual(firesById.evening_ugc_short, 1);
    assert.strictEqual(firesById.social_auto_reply_bot, 12);
    assert.strictEqual(
      totalFires,
      18,
      'Expected 18 total daily dispatches (6 daily + 12 bi-hourly)'
    );

    // Jitter within 15-min bucket (e.g. 00:02:30 UTC still matches 00:00 slot)
    const jittered = resolveDueJobs(new Date(Date.UTC(2026, 11, 31, 0, 2, 30)));
    assert.deepStrictEqual(
      jittered.map((j) => j.id),
      ['midnight_firebase_deploy']
    );
    // 00:15:00 UTC does NOT re-fire midnight deploy
    assert.strictEqual(resolveDueJobs(new Date(Date.UTC(2026, 11, 31, 0, 15, 0))).length, 0);
    console.log('  ✓ resolveDueJobs fires exact 18 UTC slots with jitter safety');
  }

  // 3. dispatchGitHubWorkflow handles missing token, 204 success, and HTTP 422 errors
  {
    const job = CRON_DISPATCH_JOBS[0];
    const skipped = await dispatchGitHubWorkflow(job, {}, async () => {
      throw new Error('fetch should not be called without token');
    });
    assert.strictEqual(skipped.ok, false);
    assert.strictEqual(skipped.skipped, true);
    assert.strictEqual(skipped.error, 'missing_github_dispatch_token');

    let capturedUrl = '';
    let capturedOpts = null;
    const okRes = await dispatchGitHubWorkflow(
      job,
      {
        GITHUB_DISPATCH_TOKEN: 'ghp_test_token',
        GITHUB_OWNER: 'shahakz11',
        GITHUB_REPO: 'FootyArcade',
      },
      async (url, opts) => {
        capturedUrl = url;
        capturedOpts = opts;
        return new Response(null, { status: 204 });
      }
    );
    assert.strictEqual(okRes.ok, true);
    assert.strictEqual(okRes.status, 204);
    assert.strictEqual(
      capturedUrl,
      'https://api.github.com/repos/shahakz11/FootyArcade/actions/workflows/deploy.yml/dispatches'
    );
    assert.strictEqual(capturedOpts.headers.Authorization, 'Bearer ghp_test_token');
    assert.deepStrictEqual(JSON.parse(capturedOpts.body), {
      ref: 'main',
      inputs: { auto_detect_gas: 'true' },
    });

    const errRes = await dispatchGitHubWorkflow(
      job,
      { GITHUB_DISPATCH_TOKEN: 'ghp_test_token' },
      async () => new Response('{"message":"Unprocessable Entity"}', { status: 422 })
    );
    assert.strictEqual(errRes.ok, false);
    assert.strictEqual(errRes.status, 422);
    assert(errRes.error.includes('Unprocessable Entity'));
    console.log('  ✓ dispatchGitHubWorkflow token/204/error behavior verified');
  }

  // 4. runSyntheticProbes checks live site, games.json, push_health, and gas_health
  {
    const env = {
      SITE_URL: 'https://playmaker.best',
      PUSH_HEALTH_URL: 'https://push.playmaker.best/api/push/health',
      GAS_HEALTH_URL: 'https://script.google.com/macros/s/test/exec?action=health',
    };
    const okReport = await runSyntheticProbes(env, async (url) => {
      if (url.endsWith('/'))
        return new Response('<!doctype html><html>Playmaker</html>', { status: 200 });
      if (url.endsWith('/games.json'))
        return new Response(JSON.stringify([{ id: 'top_scorers' }]), { status: 200 });
      if (url.includes('/api/push/health'))
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      if (url.includes('action=health'))
        return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
      return new Response('not found', { status: 404 });
    });
    assert.strictEqual(okReport.ok, true);
    assert.strictEqual(okReport.criticalOk, true);
    assert.strictEqual(okReport.probes.length, 4);

    // Non-critical push_health failure leaves criticalOk = true, ok = false
    const partialReport = await runSyntheticProbes(env, async (url) => {
      if (url.includes('/api/push/health')) return new Response('DNS error', { status: 502 });
      if (url.endsWith('/')) return new Response('<html>ok</html>', { status: 200 });
      if (url.endsWith('/games.json')) return new Response('[{"id":"x"}]', { status: 200 });
      return new Response('{"status":"ok"}', { status: 200 });
    });
    assert.strictEqual(partialReport.ok, false);
    assert.strictEqual(partialReport.criticalOk, true);

    // Critical gas_health failure marks criticalOk = false
    const badGasReport = await runSyntheticProbes(env, async (url) => {
      if (url.includes('action=health')) return new Response('{"status":"error"}', { status: 500 });
      if (url.endsWith('/')) return new Response('<html>ok</html>', { status: 200 });
      if (url.endsWith('/games.json')) return new Response('[{"id":"x"}]', { status: 200 });
      return new Response('{"ok":true}', { status: 200 });
    });
    assert.strictEqual(badGasReport.ok, false);
    assert.strictEqual(badGasReport.criticalOk, false);
    console.log('  ✓ runSyntheticProbes critical/non-critical status semantics verified');
  }

  // 5. fetch() /health, /run auth, and 404 + runScheduledTick end-to-end
  {
    const healthRes = await worker.fetch(new Request('https://ops.example/health'), {
      GITHUB_DISPATCH_TOKEN: 'tok',
    });
    assert.strictEqual(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.strictEqual(healthJson.ok, true);
    assert.strictEqual(healthJson.jobsCount, 7);
    assert.strictEqual(healthJson.dispatchConfigured, true);

    const unauthRes = await worker.fetch(
      new Request('https://ops.example/run', { method: 'POST' }),
      { OPS_CRON_ADMIN_TOKEN: 'super-secret' }
    );
    assert.strictEqual(unauthRes.status, 401);

    const notFoundRes = await worker.fetch(new Request('https://ops.example/unknown'), {});
    assert.strictEqual(notFoundRes.status, 404);

    const tick = await runScheduledTick(
      new Date(Date.UTC(2026, 11, 31, 9, 0, 10)),
      {
        GITHUB_DISPATCH_TOKEN: 'tok',
        SITE_URL: 'https://playmaker.best',
        PUSH_HEALTH_URL: '',
        GAS_HEALTH_URL: '',
      },
      async (url) => {
        if (url.includes('api.github.com')) return new Response(null, { status: 204 });
        if (url.endsWith('/games.json')) return new Response('[{"id":"a"}]', { status: 200 });
        return new Response('<html>ok</html>', { status: 200 });
      }
    );
    assert.strictEqual(tick.dueCount, 1);
    assert.strictEqual(tick.dispatches[0].id, 'morning_this_and_that_short');
    assert.strictEqual(tick.dispatches[0].ok, true);
    assert.strictEqual(tick.criticalProbesOk, true);
    console.log('  ✓ fetch() routes and runScheduledTick end-to-end verified');
  }

  // 6. Edge observability routes: /api/obs/csp, /api/obs/rum, and /api/obs/summary
  {
    const cspRes = await worker.fetch(
      new Request('https://ops.example/api/obs/csp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/csp-report' },
        body: JSON.stringify({
          'csp-report': {
            'document-uri': 'https://playmaker.best/games/top_scorers.html?secret=123',
            'blocked-uri': 'https://evil.example/script.js?token=abc',
            'violated-directive': 'script-src',
            disposition: 'enforce',
          },
        }),
      }),
      {}
    );
    assert.strictEqual(cspRes.status, 204);

    const cspOversize = await worker.fetch(
      new Request('https://ops.example/api/obs/csp', {
        method: 'POST',
        body: 'x'.repeat(9000),
      }),
      {}
    );
    assert.strictEqual(cspOversize.status, 413);

    const rumBadOrigin = await worker.fetch(
      new Request('https://ops.example/api/obs/rum', {
        method: 'POST',
        headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'TypeError: boom' }),
      }),
      {}
    );
    assert.strictEqual(rumBadOrigin.status, 403);

    const rumOk = await worker.fetch(
      new Request('https://ops.example/api/obs/rum', {
        method: 'POST',
        headers: { Origin: 'https://playmaker.best', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'unhandledrejection',
          message: 'ChunkLoadError',
          source: 'https://playmaker.best/games/footy-ui.min.js?v=218',
          path: '/games/top_scorers.html?oc=secret',
          version: '218',
        }),
      }),
      {}
    );
    assert.strictEqual(rumOk.status, 204);
    assert.strictEqual(rumOk.headers.get('Access-Control-Allow-Origin'), 'https://playmaker.best');

    const summaryUnauth = await worker.fetch(new Request('https://ops.example/api/obs/summary'), {
      OPS_CRON_ADMIN_TOKEN: 'admin-tok',
    });
    assert.strictEqual(summaryUnauth.status, 401);
    console.log('  ✓ /api/obs/csp, /api/obs/rum, and /api/obs/summary guards verified');
  }

  console.log('\n✅ All Ops Cron Worker tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Ops Cron Worker tests failed:', err);
  process.exit(1);
});
