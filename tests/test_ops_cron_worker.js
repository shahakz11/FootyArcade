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
    resetOpsCronInMemoryState,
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

    // Critical push_health failure marks criticalOk = false and ok = false
    const partialReport = await runSyntheticProbes(env, async (url) => {
      if (url.includes('/api/push/health')) return new Response('DNS error', { status: 502 });
      if (url.endsWith('/')) return new Response('<html>ok</html>', { status: 200 });
      if (url.endsWith('/games.json')) return new Response('[{"id":"x"}]', { status: 200 });
      return new Response('{"status":"ok"}', { status: 200 });
    });
    assert.strictEqual(partialReport.ok, false);
    assert.strictEqual(partialReport.criticalOk, false);
    const pushProbe = partialReport.probes.find((p) => p.name === 'push_health');
    assert.strictEqual(pushProbe.critical, true);
    assert.strictEqual(pushProbe.ok, false);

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
    assert.strictEqual(healthJson.service, 'playmaker-ops-cron');
    assert.strictEqual(healthJson.deployedCommit, 'unknown');
    assert.strictEqual(healthJson.jobsCount, 7);
    assert.strictEqual(healthJson.dispatchConfigured, true);

    const blankCommitHealthRes = await worker.fetch(new Request('https://ops.example/health'), {
      DEPLOYED_COMMIT: '   ',
    });
    assert.strictEqual(blankCommitHealthRes.status, 200);
    const blankCommitHealthJson = await blankCommitHealthRes.json();
    assert.strictEqual(blankCommitHealthJson.deployedCommit, 'unknown');

    const stampedSha = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2';
    const stampedHealthRes = await worker.fetch(new Request('https://ops.example/health'), {
      GITHUB_DISPATCH_TOKEN: 'tok',
      DEPLOYED_COMMIT: `  ${stampedSha}  `,
    });
    assert.strictEqual(stampedHealthRes.status, 200);
    const stampedHealthJson = await stampedHealthRes.json();
    assert.strictEqual(stampedHealthJson.ok, true);
    assert.strictEqual(stampedHealthJson.service, 'playmaker-ops-cron');
    assert.strictEqual(stampedHealthJson.deployedCommit, stampedSha);
    assert.strictEqual(stampedHealthJson.jobsCount, 7);
    assert.strictEqual(stampedHealthJson.dispatchConfigured, true);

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

  // 7. Throttled ops_watchdog.yml alert dispatch on probe & dispatch failures + healthy tick log gating
  {
    resetOpsCronInMemoryState();
    const origLog = console.log;
    const origError = console.error;
    let logCalls = [];
    let errorCalls = [];
    console.log = (...args) => logCalls.push(args.join(' '));
    console.error = (...args) => errorCalls.push(args.join(' '));
    try {
      // Healthy tick suppresses routine console.log unless LOG_HEALTHY_TICKS=true
      const healthyEnv = {
        GITHUB_DISPATCH_TOKEN: 'tok',
        SITE_URL: 'https://playmaker.best',
        PUSH_HEALTH_URL: '',
        GAS_HEALTH_URL: '',
      };
      const okFetch = async (url) => {
        if (url.endsWith('/games.json')) return new Response('[{"id":"a"}]', { status: 200 });
        return new Response('<html>ok</html>', { status: 200 });
      };
      await runScheduledTick(new Date(Date.UTC(2026, 11, 31, 10, 15, 0)), healthyEnv, okFetch);
      assert.strictEqual(
        logCalls.length,
        0,
        'Expected healthy tick console.log to be suppressed by default'
      );

      await runScheduledTick(
        new Date(Date.UTC(2026, 11, 31, 10, 15, 0)),
        { ...healthyEnv, LOG_HEALTHY_TICKS: 'true' },
        okFetch
      );
      assert.strictEqual(
        logCalls.length,
        1,
        'Expected healthy tick console.log when LOG_HEALTHY_TICKS=true'
      );

      // Probe failure (push_health 502) dispatches ops_watchdog.yml once and throttles within cooldown
      const dispatchedUrls = [];
      const pushFailEnv = {
        GITHUB_DISPATCH_TOKEN: 'ghp_alert_tok',
        GITHUB_OWNER: 'shahakz11',
        GITHUB_REPO: 'FootyArcade',
        SITE_URL: 'https://playmaker.best',
        PUSH_HEALTH_URL: 'https://push.playmaker.best/api/push/health',
        GAS_HEALTH_URL: '',
        ALERT_DISPATCH_ENABLED: 'true',
      };
      const pushFailFetch = async (url) => {
        if (url.includes('api.github.com')) {
          dispatchedUrls.push(url);
          return new Response(null, { status: 204 });
        }
        if (url.includes('/api/push/health')) return new Response('Bad Gateway', { status: 502 });
        if (url.endsWith('/games.json')) return new Response('[{"id":"a"}]', { status: 200 });
        return new Response('<html>ok</html>', { status: 200 });
      };

      const t0 = new Date(Date.UTC(2026, 11, 31, 10, 15, 0));
      const firstFail = await runScheduledTick(t0, pushFailEnv, pushFailFetch);
      assert.strictEqual(firstFail.criticalProbesOk, false);
      assert.strictEqual(firstFail.alert.dispatched, true);
      assert.strictEqual(firstFail.alert.throttled, false);
      assert.strictEqual(firstFail.alert.signature, 'probes:push_health');
      assert.strictEqual(dispatchedUrls.length, 1);
      assert(dispatchedUrls[0].endsWith('/workflows/ops_watchdog.yml/dispatches'));

      // 30 minutes later: same failure signature is throttled
      const t30 = new Date(Date.UTC(2026, 11, 31, 10, 45, 0));
      const secondFail = await runScheduledTick(t30, pushFailEnv, pushFailFetch);
      assert.strictEqual(secondFail.alert.dispatched, false);
      assert.strictEqual(secondFail.alert.throttled, true);
      assert.strictEqual(dispatchedUrls.length, 1);

      // 65 minutes later: cooldown expired, dispatches again
      const t65 = new Date(Date.UTC(2026, 11, 31, 11, 20, 0));
      const thirdFail = await runScheduledTick(t65, pushFailEnv, pushFailFetch);
      assert.strictEqual(thirdFail.alert.dispatched, true);
      assert.strictEqual(thirdFail.alert.throttled, false);
      assert.strictEqual(dispatchedUrls.length, 2);

      // ALERT_DISPATCH_ENABLED=false suppresses alert dispatch
      resetOpsCronInMemoryState();
      const disabledFail = await runScheduledTick(
        t0,
        { ...pushFailEnv, ALERT_DISPATCH_ENABLED: 'false' },
        pushFailFetch
      );
      assert.strictEqual(disabledFail.alert.enabled, false);
      assert.strictEqual(disabledFail.alert.dispatched, false);
      assert.strictEqual(dispatchedUrls.length, 2);

      // Non-skipped dispatch failure triggers ops_watchdog.yml alert
      resetOpsCronInMemoryState();
      const dispatchFailUrls = [];
      const dispatchFailTick = await runScheduledTick(
        new Date(Date.UTC(2026, 11, 31, 9, 0, 0)),
        {
          GITHUB_DISPATCH_TOKEN: 'ghp_alert_tok',
          SITE_URL: 'https://playmaker.best',
          PUSH_HEALTH_URL: '',
          GAS_HEALTH_URL: '',
          ALERT_DISPATCH_ENABLED: 'true',
        },
        async (url) => {
          if (url.includes('daily_shorts_reels.yml')) {
            return new Response('Service Unavailable', { status: 503 });
          }
          if (url.includes('ops_watchdog.yml')) {
            dispatchFailUrls.push(url);
            return new Response(null, { status: 204 });
          }
          if (url.endsWith('/games.json')) return new Response('[{"id":"a"}]', { status: 200 });
          return new Response('<html>ok</html>', { status: 200 });
        }
      );
      assert.strictEqual(dispatchFailTick.criticalProbesOk, true);
      assert.strictEqual(dispatchFailTick.dispatches[0].ok, false);
      assert.strictEqual(dispatchFailTick.alert.dispatched, true);
      assert.strictEqual(
        dispatchFailTick.alert.signature,
        'dispatches:morning_this_and_that_short'
      );
      assert.strictEqual(dispatchFailUrls.length, 1);

      // Missing GITHUB_DISPATCH_TOKEN or GitHub API failure during alert is caught and logged once without throwing
      resetOpsCronInMemoryState();
      errorCalls = [];
      const missingTokTick = await runScheduledTick(
        t0,
        { ...pushFailEnv, GITHUB_DISPATCH_TOKEN: '' },
        pushFailFetch
      );
      assert.strictEqual(missingTokTick.alert.dispatched, false);
      assert.strictEqual(missingTokTick.alert.skipped, true);
      assert.strictEqual(missingTokTick.alert.error, 'missing_github_dispatch_token');
      assert.strictEqual(
        errorCalls.length,
        1,
        'Expected exactly one console.error call on missing token alert failure'
      );

      resetOpsCronInMemoryState();
      errorCalls = [];
      const ghDownTick = await runScheduledTick(t0, pushFailEnv, async (url) => {
        if (url.includes('api.github.com')) throw new Error('github_network_down');
        if (url.includes('/api/push/health')) return new Response('Bad Gateway', { status: 502 });
        if (url.endsWith('/games.json')) return new Response('[{"id":"a"}]', { status: 200 });
        return new Response('<html>ok</html>', { status: 200 });
      });
      assert.strictEqual(ghDownTick.alert.dispatched, false);
      assert(ghDownTick.alert.error.includes('github_network_down'));
      assert.strictEqual(
        errorCalls.length,
        1,
        'Expected exactly one console.error call when GitHub API is down'
      );
    } finally {
      console.log = origLog;
      console.error = origError;
    }
    console.log(
      '  ✓ Throttled ops_watchdog.yml alert dispatch, error fallback, and healthy log gating verified'
    );
  }

  // 8. CSP documentUri allowlist filtering and rate limiting on /api/obs/csp and /api/obs/rum
  {
    resetOpsCronInMemoryState();
    const origWarn = console.warn;
    const origError = console.error;
    let warnCalls = [];
    let errorCalls = [];
    console.warn = (...args) => warnCalls.push(args.join(' '));
    console.error = (...args) => errorCalls.push(args.join(' '));
    try {
      // Third-party documentUri is dropped without logging
      const thirdPartyCsp = await worker.fetch(
        new Request('https://ops.example/api/obs/csp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/csp-report', 'CF-Connecting-IP': '198.51.100.1' },
          body: JSON.stringify({
            'csp-report': {
              'document-uri': 'https://evil.example/phish?x=1',
              'blocked-uri': 'https://evil.example/s.js',
              'violated-directive': 'script-src',
            },
          }),
        }),
        {}
      );
      assert.strictEqual(thirdPartyCsp.status, 204);
      assert.strictEqual(
        warnCalls.length,
        0,
        'Expected third-party CSP documentUri to be dropped without console.warn'
      );

      // Mixed Reporting API batch keeps only allowlisted origin
      const mixedCsp = await worker.fetch(
        new Request('https://ops.example/api/obs/csp', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/reports+json',
            'CF-Connecting-IP': '198.51.100.2',
          },
          body: JSON.stringify([
            {
              body: {
                documentURL: 'https://thirdparty.example/page',
                blockedURL: 'https://x.example/a.js',
                effectiveDirective: 'script-src',
              },
            },
            {
              body: {
                documentURL: 'https://www.playmaker.best/es/games/top_scorers.html?q=1',
                blockedURL: 'https://blocked.example/b.js',
                effectiveDirective: 'img-src',
              },
            },
          ]),
        }),
        {}
      );
      assert.strictEqual(mixedCsp.status, 204);
      assert.strictEqual(warnCalls.length, 1);
      const loggedCsp = JSON.parse(warnCalls[0]);
      assert.strictEqual(loggedCsp.count, 1);
      assert.strictEqual(
        loggedCsp.violations[0].documentUri,
        'https://www.playmaker.best/es/games/top_scorers.html'
      );

      // Per-IP rate limit on /api/obs/csp returns 429 without logging
      resetOpsCronInMemoryState();
      warnCalls = [];
      const cspRateEnv = {
        OBS_RATE_LIMIT_PER_IP_PER_MIN: '2',
        OBS_RATE_LIMIT_GLOBAL_PER_MIN: '10',
      };
      const makeCspReq = (ip) =>
        new Request('https://ops.example/api/obs/csp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/csp-report', 'CF-Connecting-IP': ip },
          body: JSON.stringify({
            'csp-report': {
              'document-uri': 'https://playmaker.best/',
              'blocked-uri': 'https://evil.example/a.js',
              'violated-directive': 'script-src',
            },
          }),
        });
      assert.strictEqual((await worker.fetch(makeCspReq('203.0.113.10'), cspRateEnv)).status, 204);
      assert.strictEqual((await worker.fetch(makeCspReq('203.0.113.10'), cspRateEnv)).status, 204);
      const cspLimited = await worker.fetch(makeCspReq('203.0.113.10'), cspRateEnv);
      assert.strictEqual(cspLimited.status, 429);
      assert(Number(cspLimited.headers.get('Retry-After')) >= 1);
      assert.strictEqual(
        warnCalls.length,
        2,
        'Rate-limited CSP request must not call console.warn'
      );

      // Global rate limit on /api/obs/rum returns 429 across distinct IPs without logging
      resetOpsCronInMemoryState();
      errorCalls = [];
      const rumRateEnv = {
        OBS_RATE_LIMIT_PER_IP_PER_MIN: '5',
        OBS_RATE_LIMIT_GLOBAL_PER_MIN: '2',
      };
      const makeRumReq = (ip) =>
        new Request('https://ops.example/api/obs/rum', {
          method: 'POST',
          headers: {
            Origin: 'https://playmaker.best',
            'Content-Type': 'application/json',
            'CF-Connecting-IP': ip,
          },
          body: JSON.stringify({ message: 'TypeError: fail', path: '/games/top_scorers.html' }),
        });
      assert.strictEqual((await worker.fetch(makeRumReq('203.0.113.1'), rumRateEnv)).status, 204);
      assert.strictEqual((await worker.fetch(makeRumReq('203.0.113.2'), rumRateEnv)).status, 204);
      const rumLimited = await worker.fetch(makeRumReq('203.0.113.3'), rumRateEnv);
      assert.strictEqual(rumLimited.status, 429);
      assert.strictEqual(
        rumLimited.headers.get('Access-Control-Allow-Origin'),
        'https://playmaker.best'
      );
      assert.strictEqual(
        errorCalls.length,
        2,
        'Rate-limited RUM request must not call console.error'
      );
    } finally {
      console.warn = origWarn;
      console.error = origError;
    }
    console.log(
      '  ✓ CSP documentUri allowlist and /api/obs/csp + /api/obs/rum rate limits verified'
    );
  }

  // 9. Pre-dispatch workflow run deduplication & fail-open behavior
  {
    const job = CRON_DISPATCH_JOBS.find((j) => j.id === 'social_auto_reply_bot');
    const env = {
      GITHUB_DISPATCH_TOKEN: 'ghp_dedupe_test',
      GITHUB_OWNER: 'shahakz11',
      GITHUB_REPO: 'FootyArcade',
    };
    const nowMs = Date.UTC(2026, 11, 31, 15, 30, 0);
    const origLog = console.log;
    const origWarn = console.warn;
    let logCalls = [];
    let warnCalls = [];
    console.log = (...args) => logCalls.push(args.join(' '));
    console.warn = (...args) => warnCalls.push(args.join(' '));

    try {
      // 9a. In-flight queued & in_progress runs skip dispatch and log { ok: true, skipped: true, reason }
      for (const activeStatus of ['queued', 'in_progress']) {
        logCalls = [];
        let postCalled = false;
        const res = await dispatchGitHubWorkflow(
          job,
          env,
          async (url, opts) => {
            if (opts.method === 'GET' && url.includes('/runs?per_page=5')) {
              return new Response(
                JSON.stringify({
                  workflow_runs: [
                    {
                      id: 99001,
                      status: activeStatus,
                      event: 'workflow_dispatch',
                      head_branch: 'main',
                      created_at: new Date(nowMs - 60_000).toISOString(),
                    },
                  ],
                }),
                { status: 200 }
              );
            }
            postCalled = true;
            return new Response(null, { status: 204 });
          },
          { nowMs }
        );
        assert.strictEqual(postCalled, false, `Should not POST when run is ${activeStatus}`);
        assert.strictEqual(res.ok, true);
        assert.strictEqual(res.skipped, true);
        assert.strictEqual(res.reason, `in_flight_${activeStatus}`);
        assert.strictEqual(res.existingRunId, 99001);
        assert.strictEqual(logCalls.length, 1);
        const logged = JSON.parse(logCalls[0]);
        assert.strictEqual(logged.ok, true);
        assert.strictEqual(logged.skipped, true);
        assert.strictEqual(logged.reason, `in_flight_${activeStatus}`);
      }

      // 9b. Completed run started within dedupe window skips dispatch
      logCalls = [];
      let postCalledRecent = false;
      const recentRes = await dispatchGitHubWorkflow(
        job,
        env,
        async (url, opts) => {
          if (opts.method === 'GET' && url.includes('/runs?per_page=5')) {
            return new Response(
              JSON.stringify({
                workflow_runs: [
                  {
                    id: 99002,
                    status: 'completed',
                    conclusion: 'success',
                    event: 'workflow_dispatch',
                    head_branch: 'main',
                    run_started_at: new Date(nowMs - 5 * 60 * 1000).toISOString(),
                  },
                ],
              }),
              { status: 200 }
            );
          }
          postCalledRecent = true;
          return new Response(null, { status: 204 });
        },
        { nowMs, dedupeWindowSeconds: 1800 }
      );
      assert.strictEqual(postCalledRecent, false);
      assert.strictEqual(recentRes.ok, true);
      assert.strictEqual(recentRes.skipped, true);
      assert.strictEqual(recentRes.reason, 'recent_run_within_dedupe_window');
      assert.strictEqual(logCalls.length, 1);

      // 9c. Old run, pull_request run, and cancelled run do NOT block dispatch
      let postCallsNonBlocking = 0;
      const allowRes = await dispatchGitHubWorkflow(
        job,
        env,
        async (url, opts) => {
          if (opts.method === 'GET' && url.includes('/runs?per_page=5')) {
            return new Response(
              JSON.stringify({
                workflow_runs: [
                  {
                    id: 1,
                    status: 'in_progress',
                    event: 'pull_request',
                    head_branch: 'feature-pr',
                    created_at: new Date(nowMs - 30_000).toISOString(),
                  },
                  {
                    id: 2,
                    status: 'completed',
                    conclusion: 'cancelled',
                    event: 'workflow_dispatch',
                    head_branch: 'main',
                    run_started_at: new Date(nowMs - 60_000).toISOString(),
                  },
                  {
                    id: 3,
                    status: 'completed',
                    conclusion: 'success',
                    event: 'workflow_dispatch',
                    head_branch: 'main',
                    run_started_at: new Date(nowMs - 2 * 3600 * 1000).toISOString(),
                  },
                ],
              }),
              { status: 200 }
            );
          }
          postCallsNonBlocking++;
          return new Response(null, { status: 204 });
        },
        { nowMs, dedupeWindowSeconds: 1800 }
      );
      assert.strictEqual(postCallsNonBlocking, 1);
      assert.strictEqual(allowRes.ok, true);
      assert.strictEqual(allowRes.status, 204);

      // 9d. Fail-open when pre-dispatch lookup returns HTTP 500 or throws a network error
      for (const mode of ['http_500', 'network_error']) {
        warnCalls = [];
        let postCalls = 0;
        const failOpenRes = await dispatchGitHubWorkflow(
          job,
          env,
          async (url, opts) => {
            if (opts.method === 'GET' && url.includes('/runs?per_page=5')) {
              if (mode === 'http_500') {
                return new Response('Internal Server Error', { status: 500 });
              }
              throw new Error('lookup_network_reset');
            }
            postCalls++;
            return new Response(null, { status: 204 });
          },
          { nowMs }
        );
        assert.strictEqual(postCalls, 1, `Fail-open (${mode}) must still POST dispatch`);
        assert.strictEqual(failOpenRes.ok, true);
        assert.strictEqual(failOpenRes.status, 204);
        assert.strictEqual(warnCalls.length, 1, `Fail-open (${mode}) must log a warning`);
        const warnPayload = JSON.parse(warnCalls[0]);
        assert.strictEqual(warnPayload.action, 'fail_open');
      }

      // 9e. Lookup query sends per_page=5, branch=main (when ref is set), and exclude_pull_requests=true
      {
        const lookupUrls = [];
        const resWithBranch = await dispatchGitHubWorkflow(
          job,
          env,
          async (url, opts) => {
            if (opts.method === 'GET') {
              lookupUrls.push(url);
              return new Response(JSON.stringify({ workflow_runs: [] }), { status: 200 });
            }
            return new Response(null, { status: 204 });
          },
          { nowMs }
        );
        assert.strictEqual(resWithBranch.ok, true);
        assert.strictEqual(lookupUrls.length, 1);
        const parsedWithBranch = new URL(lookupUrls[0]);
        assert.strictEqual(parsedWithBranch.searchParams.get('per_page'), '5');
        assert.strictEqual(parsedWithBranch.searchParams.get('branch'), 'main');
        assert.strictEqual(parsedWithBranch.searchParams.get('exclude_pull_requests'), 'true');

        const lookupUrlsNoBranch = [];
        const jobWithoutRef = {
          id: 'custom_no_ref_job',
          workflow: 'auto_reply_comments.yml',
          body: {},
        };
        const resNoBranch = await dispatchGitHubWorkflow(
          jobWithoutRef,
          env,
          async (url, opts) => {
            if (opts.method === 'GET') {
              lookupUrlsNoBranch.push(url);
              return new Response(JSON.stringify({ workflow_runs: [] }), { status: 200 });
            }
            return new Response(null, { status: 204 });
          },
          { nowMs }
        );
        assert.strictEqual(resNoBranch.ok, true);
        assert.strictEqual(lookupUrlsNoBranch.length, 1);
        const parsedNoBranch = new URL(lookupUrlsNoBranch[0]);
        assert.strictEqual(parsedNoBranch.searchParams.get('per_page'), '5');
        assert.strictEqual(parsedNoBranch.searchParams.get('exclude_pull_requests'), 'true');
        assert.strictEqual(parsedNoBranch.searchParams.has('branch'), false);
      }

      // 9f. Realistic ~65 KiB 5-run GitHub Actions response parses cleanly and skips duplicate dispatch
      {
        const pad = 'x'.repeat(12500);
        const makeRealisticRun = (overrides) => ({
          id: 100000,
          name: 'Social Media Auto-Reply Bot',
          node_id: 'WFR_kwLOExampleNodeId',
          head_branch: 'main',
          head_sha: '0123456789abcdef0123456789abcdef01234567',
          path: '.github/workflows/auto_reply_comments.yml',
          display_title: 'Social Media Auto-Reply Bot',
          run_number: 420,
          event: 'workflow_dispatch',
          status: 'completed',
          conclusion: 'success',
          workflow_id: 12345678,
          created_at: new Date(nowMs - 4 * 3600 * 1000).toISOString(),
          updated_at: new Date(nowMs - 4 * 3600 * 1000).toISOString(),
          run_started_at: new Date(nowMs - 4 * 3600 * 1000).toISOString(),
          actor: { login: 'shahakz11', type: 'User' },
          head_commit: { id: '0123456789abcdef', message: pad },
          repository: { full_name: 'shahakz11/FootyArcade', description: 'Playmaker' },
          ...overrides,
        });

        const realisticBody = JSON.stringify({
          total_count: 5,
          workflow_runs: [
            makeRealisticRun({ id: 100001 }),
            makeRealisticRun({ id: 100002 }),
            makeRealisticRun({ id: 100003 }),
            makeRealisticRun({ id: 100004 }),
            makeRealisticRun({
              id: 100005,
              status: 'completed',
              conclusion: 'success',
              run_started_at: new Date(nowMs - 90_000).toISOString(),
            }),
          ],
        });
        assert(
          realisticBody.length >= 65000 && realisticBody.length < 262144,
          `Expected realistic 5-run payload >= 65 KiB, got ${realisticBody.length}`
        );

        logCalls = [];
        warnCalls = [];
        let postCalledLarge = false;
        const largeRes = await dispatchGitHubWorkflow(
          job,
          env,
          async (url, opts) => {
            if (opts.method === 'GET') {
              return new Response(realisticBody, { status: 200 });
            }
            postCalledLarge = true;
            return new Response(null, { status: 204 });
          },
          { nowMs, dedupeWindowSeconds: 1800 }
        );
        assert.strictEqual(postCalledLarge, false, '65 KiB payload must still dedupe without POST');
        assert.strictEqual(largeRes.ok, true);
        assert.strictEqual(largeRes.skipped, true);
        assert.strictEqual(largeRes.reason, 'recent_run_within_dedupe_window');
        assert.strictEqual(largeRes.existingRunId, 100005);
        assert.strictEqual(warnCalls.length, 0, '65 KiB payload must not emit lookup warnings');
      }

      // 9g. Oversized response (> 262144 chars) logs response_truncated warning with bytesRead and fails open
      {
        warnCalls = [];
        let postCalledTruncated = false;
        const oversizedBody = JSON.stringify({
          total_count: 5,
          workflow_runs: [
            {
              id: 200001,
              status: 'in_progress',
              event: 'workflow_dispatch',
              head_branch: 'main',
              blob: 'z'.repeat(270000),
            },
          ],
        });
        assert(oversizedBody.length > 262144);

        const truncRes = await dispatchGitHubWorkflow(
          job,
          env,
          async (url, opts) => {
            if (opts.method === 'GET') {
              return new Response(oversizedBody, { status: 200 });
            }
            postCalledTruncated = true;
            return new Response(null, { status: 204 });
          },
          { nowMs }
        );
        assert.strictEqual(postCalledTruncated, true, 'Truncated response must fail open');
        assert.strictEqual(truncRes.ok, true);
        assert.strictEqual(truncRes.status, 204);
        assert.strictEqual(warnCalls.length, 1);
        const truncWarn = JSON.parse(warnCalls[0]);
        assert.strictEqual(truncWarn.event, 'ops_cron_dedupe_lookup_warning');
        assert.strictEqual(truncWarn.error, 'response_truncated');
        assert.strictEqual(truncWarn.action, 'fail_open');
        assert.strictEqual(truncWarn.maxChars, 262144);
        assert(
          Number.isFinite(truncWarn.bytesRead) && truncWarn.bytesRead >= 262144,
          `Expected bytesRead >= 262144, got ${truncWarn.bytesRead}`
        );
      }

      // 9h. midnight_firebase_deploy requires same UTC day for completed runs, while keeping active runs blocking
      {
        const midnightJob = CRON_DISPATCH_JOBS.find((j) => j.id === 'midnight_firebase_deploy');
        assert.strictEqual(midnightJob.requireSameUtcDay, true);

        const rolloverNowMs = Date.UTC(2027, 0, 1, 0, 0, 5);
        const priorDayPushMs = Date.UTC(2026, 11, 31, 23, 35, 0);
        let postCalledRollover = false;
        const rolloverRes = await dispatchGitHubWorkflow(
          midnightJob,
          env,
          async (url, opts) => {
            if (opts.method === 'GET') {
              return new Response(
                JSON.stringify({
                  workflow_runs: [
                    {
                      id: 300001,
                      status: 'completed',
                      conclusion: 'success',
                      event: 'push',
                      head_branch: 'main',
                      run_started_at: new Date(priorDayPushMs).toISOString(),
                    },
                  ],
                }),
                { status: 200 }
              );
            }
            postCalledRollover = true;
            return new Response(null, { status: 204 });
          },
          { nowMs: rolloverNowMs, dedupeWindowSeconds: 1800 }
        );
        assert.strictEqual(
          postCalledRollover,
          true,
          '23:35 UTC push on prior UTC day must NOT suppress 00:00:05 UTC midnight_firebase_deploy'
        );
        assert.strictEqual(rolloverRes.ok, true);
        assert.strictEqual(rolloverRes.status, 204);

        // Same UTC day completed run at 00:00:02 UTC suppresses duplicate at 00:00:15 UTC
        const sameDayDupNowMs = Date.UTC(2027, 0, 1, 0, 0, 15);
        const sameDayRunMs = Date.UTC(2027, 0, 1, 0, 0, 2);
        let postCalledSameDayDup = false;
        const sameDayDupRes = await dispatchGitHubWorkflow(
          midnightJob,
          env,
          async (url, opts) => {
            if (opts.method === 'GET') {
              return new Response(
                JSON.stringify({
                  workflow_runs: [
                    {
                      id: 300002,
                      status: 'completed',
                      conclusion: 'success',
                      event: 'workflow_dispatch',
                      head_branch: 'main',
                      run_started_at: new Date(sameDayRunMs).toISOString(),
                    },
                  ],
                }),
                { status: 200 }
              );
            }
            postCalledSameDayDup = true;
            return new Response(null, { status: 204 });
          },
          { nowMs: sameDayDupNowMs, dedupeWindowSeconds: 1800 }
        );
        assert.strictEqual(
          postCalledSameDayDup,
          false,
          '00:00:02 UTC run on same UTC day must suppress 00:00:15 UTC duplicate'
        );
        assert.strictEqual(sameDayDupRes.ok, true);
        assert.strictEqual(sameDayDupRes.skipped, true);
        assert.strictEqual(sameDayDupRes.reason, 'recent_run_within_dedupe_window');
        assert.strictEqual(sameDayDupRes.existingRunId, 300002);

        // Active in_progress run on main started just before midnight still blocks duplicate dispatch
        let postCalledActiveAcrossMidnight = false;
        const activeAcrossMidnightRes = await dispatchGitHubWorkflow(
          midnightJob,
          env,
          async (url, opts) => {
            if (opts.method === 'GET') {
              return new Response(
                JSON.stringify({
                  workflow_runs: [
                    {
                      id: 300003,
                      status: 'in_progress',
                      event: 'push',
                      head_branch: 'main',
                      run_started_at: new Date(Date.UTC(2026, 11, 31, 23, 59, 30)).toISOString(),
                    },
                  ],
                }),
                { status: 200 }
              );
            }
            postCalledActiveAcrossMidnight = true;
            return new Response(null, { status: 204 });
          },
          { nowMs: rolloverNowMs, dedupeWindowSeconds: 1800 }
        );
        assert.strictEqual(
          postCalledActiveAcrossMidnight,
          false,
          'Active in_progress run on main must still suppress duplicate dispatch'
        );
        assert.strictEqual(activeAcrossMidnightRes.ok, true);
        assert.strictEqual(activeAcrossMidnightRes.skipped, true);
        assert.strictEqual(activeAcrossMidnightRes.reason, 'in_flight_in_progress');
      }
    } finally {
      console.log = origLog;
      console.warn = origWarn;
    }
    console.log(
      '  ✓ Pre-dispatch deduplication (in-flight, recent, 65 KiB, truncation, UTC rollover, fail-open) verified'
    );
  }

  // 10. Bounded retries on 429/5xx/timeout/network and immediate failure on permanent 4xx
  {
    const job = CRON_DISPATCH_JOBS[1];
    const env = {
      GITHUB_DISPATCH_TOKEN: 'ghp_retry_test',
      GITHUB_OWNER: 'shahakz11',
      GITHUB_REPO: 'FootyArcade',
    };

    // 10a. HTTP 429 twice then 204 succeeds on attempt 3 with bounded backoff
    {
      let postAttempts = 0;
      const sleepDelays = [];
      const res = await dispatchGitHubWorkflow(
        job,
        env,
        async (url, opts) => {
          if (opts.method === 'GET') {
            return new Response(JSON.stringify({ workflow_runs: [] }), { status: 200 });
          }
          postAttempts++;
          if (postAttempts === 1) {
            return new Response('Rate limited', {
              status: 429,
              headers: { 'Retry-After': '1' },
            });
          }
          if (postAttempts === 2) {
            return new Response('Rate limited again', {
              status: 429,
              headers: { 'Retry-After': '120' },
            });
          }
          return new Response(null, { status: 204 });
        },
        {
          baseDelayMs: 500,
          maxDelayMs: 2000,
          sleepImpl: async (ms) => {
            sleepDelays.push(ms);
          },
        }
      );
      assert.strictEqual(res.ok, true);
      assert.strictEqual(res.status, 204);
      assert.strictEqual(res.attempts, 3);
      assert.strictEqual(postAttempts, 3);
      assert.deepStrictEqual(sleepDelays, [1000, 2000]);
    }

    // 10b. HTTP 503 twice then 204 succeeds on attempt 3 with exponential backoff
    {
      let postAttempts = 0;
      const sleepDelays = [];
      const res = await dispatchGitHubWorkflow(
        job,
        env,
        async (url, opts) => {
          if (opts.method === 'GET') {
            return new Response(JSON.stringify({ workflow_runs: [] }), { status: 200 });
          }
          postAttempts++;
          if (postAttempts < 3) {
            return new Response('Service Unavailable', { status: 503 });
          }
          return new Response(null, { status: 204 });
        },
        {
          baseDelayMs: 500,
          maxDelayMs: 2000,
          sleepImpl: async (ms) => {
            sleepDelays.push(ms);
          },
        }
      );
      assert.strictEqual(res.ok, true);
      assert.strictEqual(res.attempts, 3);
      assert.deepStrictEqual(sleepDelays, [500, 1000]);
    }

    // 10c. AbortError timeout retries up to 3 attempts and succeeds if recovered
    {
      let postAttempts = 0;
      const sleepDelays = [];
      const res = await dispatchGitHubWorkflow(
        job,
        env,
        async (url, opts) => {
          if (opts.method === 'GET') {
            return new Response(JSON.stringify({ workflow_runs: [] }), { status: 200 });
          }
          postAttempts++;
          if (postAttempts < 3) {
            const abortErr = new Error('The operation was aborted');
            abortErr.name = 'AbortError';
            throw abortErr;
          }
          return new Response(null, { status: 204 });
        },
        {
          baseDelayMs: 500,
          maxDelayMs: 2000,
          sleepImpl: async (ms) => {
            sleepDelays.push(ms);
          },
        }
      );
      assert.strictEqual(res.ok, true);
      assert.strictEqual(res.attempts, 3);
      assert.deepStrictEqual(sleepDelays, [500, 1000]);
    }

    // 10d. Persistent timeout fails after exactly 3 attempts
    {
      let postAttempts = 0;
      const sleepDelays = [];
      const res = await dispatchGitHubWorkflow(
        job,
        env,
        async (url, opts) => {
          if (opts.method === 'GET') {
            return new Response(JSON.stringify({ workflow_runs: [] }), { status: 200 });
          }
          postAttempts++;
          const abortErr = new Error('The operation was aborted');
          abortErr.name = 'AbortError';
          throw abortErr;
        },
        {
          baseDelayMs: 500,
          maxDelayMs: 2000,
          sleepImpl: async (ms) => {
            sleepDelays.push(ms);
          },
        }
      );
      assert.strictEqual(res.ok, false);
      assert.strictEqual(res.error, 'timeout');
      assert.strictEqual(res.attempts, 3);
      assert.strictEqual(postAttempts, 3);
      assert.deepStrictEqual(sleepDelays, [500, 1000]);
    }

    // 10e. Permanent client errors (401, 403, 404, 422) fail immediately on attempt 1 without retry
    for (const permanentStatus of [401, 403, 404, 422]) {
      let postAttempts = 0;
      const sleepDelays = [];
      const res = await dispatchGitHubWorkflow(
        job,
        env,
        async (url, opts) => {
          if (opts.method === 'GET') {
            return new Response(JSON.stringify({ workflow_runs: [] }), { status: 200 });
          }
          postAttempts++;
          return new Response(`{"message":"client_${permanentStatus}"}`, {
            status: permanentStatus,
          });
        },
        {
          baseDelayMs: 500,
          maxDelayMs: 2000,
          sleepImpl: async (ms) => {
            sleepDelays.push(ms);
          },
        }
      );
      assert.strictEqual(res.ok, false);
      assert.strictEqual(res.status, permanentStatus);
      assert.strictEqual(res.attempts, 1, `HTTP ${permanentStatus} must not retry`);
      assert.strictEqual(postAttempts, 1, `HTTP ${permanentStatus} must not retry`);
      assert.deepStrictEqual(sleepDelays, []);
    }

    console.log(
      '  ✓ Bounded retries on 429/5xx/timeout and immediate failure on 401/403/404/422 verified'
    );
  }

  console.log('\n✅ All Ops Cron Worker tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Ops Cron Worker tests failed:', err);
  process.exit(1);
});
