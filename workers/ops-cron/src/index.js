/**
 * Playmaker Ops Cron & Synthetic Prober (Cloudflare Worker — $0 Free Tier)
 *
 * Replaces external cron-job.org triggers and mitigates GitHub Actions cron lag
 * by dispatching scheduled workflows on exact 15-minute UTC slots while running
 * live synthetic HTTP health probes against playmaker.best, Push Worker, and GAS.
 *
 * Secrets (set via `wrangler secret bulk` / GitHub Actions):
 *  - GITHUB_DISPATCH_TOKEN: Fine-grained PAT with `actions: write` on shahakz11/FootyArcade
 *  - OPS_CRON_ADMIN_TOKEN: Optional Bearer token protecting on-demand `POST /run`
 */

const GITHUB_API_BASE = 'https://api.github.com';
const DISPATCH_TIMEOUT_MS = 8000;
const RUN_LOOKUP_TIMEOUT_MS = 5000;
const DISPATCH_MAX_ATTEMPTS = 3;
const DISPATCH_RETRY_BASE_DELAY_MS = 500;
const DISPATCH_RETRY_MAX_DELAY_MS = 2000;
const DEFAULT_DEDUPE_WINDOW_SECONDS = 1800;
const MAX_RUN_LOOKUP_BODY_CHARS = 262144;
const ACTIVE_RUN_STATUSES = new Set(['queued', 'in_progress']);
const PROBE_TIMEOUT_MS = 10000;
const MAX_PROBE_BODY_CHARS = 4096;
const ALERT_WATCHDOG_WORKFLOW = 'ops_watchdog.yml';
const DEFAULT_ALERT_COOLDOWN_SECONDS = 3600;
const DEFAULT_OBS_RATE_LIMIT_PER_IP_PER_MIN = 20;
const DEFAULT_OBS_RATE_LIMIT_GLOBAL_PER_MIN = 120;
const MAX_IN_MEMORY_COOLDOWN_ENTRIES = 256;
const MAX_IN_MEMORY_RATE_LIMIT_ENTRIES = 2048;

const alertCooldownStore = new Map();
const obsRateLimitStore = new Map();

export function resetOpsCronInMemoryState() {
  alertCooldownStore.clear();
  obsRateLimitStore.clear();
}

function parsePositiveInt(value, defaultValue) {
  if (value === undefined || value === null || value === '') return defaultValue;
  const parsed = Number.parseInt(String(value).trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : defaultValue;
}

function getDefaultCache() {
  try {
    if (typeof caches !== 'undefined' && caches && caches.default) {
      return caches.default;
    }
  } catch {
    // ignore environments where caches is unavailable
  }
  return null;
}

function pruneBoundedMap(store, maxEntries, nowMs) {
  for (const [key, entry] of store.entries()) {
    if (!entry || entry.expiresAt <= nowMs) {
      store.delete(key);
    }
  }
  while (store.size >= maxEntries) {
    const oldestKey = store.keys().next().value;
    if (oldestKey === undefined) break;
    store.delete(oldestKey);
  }
}

/**
 * Canonical schedule table mirroring JOB_SPECS in scripts/setup_cronjob_org.py.
 * Every slot aligns to a 15-minute UTC boundary (minute 0 or 30).
 */
export const CRON_DISPATCH_JOBS = Object.freeze([
  Object.freeze({
    id: 'midnight_firebase_deploy',
    title: 'Midnight Firebase Deploy',
    workflow: 'deploy.yml',
    utcHours: Object.freeze([0]),
    utcMinutes: Object.freeze([0]),
    requireSameUtcDay: true,
    body: Object.freeze({
      ref: 'main',
      inputs: Object.freeze({ auto_detect_gas: 'true' }),
    }),
  }),
  Object.freeze({
    id: 'morning_career_flight_short',
    title: 'Morning Career Flight Short & Reel',
    workflow: 'daily_shorts_reels.yml',
    utcHours: Object.freeze([7]),
    utcMinutes: Object.freeze([0]),
    body: Object.freeze({
      ref: 'main',
      inputs: Object.freeze({ mode: 'career_flight', trigger_source: 'cloudflare_ops_cron' }),
    }),
  }),
  Object.freeze({
    id: 'morning_this_and_that_short',
    title: 'Morning This & That Short & Reel',
    workflow: 'daily_shorts_reels.yml',
    utcHours: Object.freeze([9]),
    utcMinutes: Object.freeze([0]),
    body: Object.freeze({
      ref: 'main',
      inputs: Object.freeze({ mode: 'this_and_that', trigger_source: 'cloudflare_ops_cron' }),
    }),
  }),
  Object.freeze({
    id: 'midday_linem_up_short',
    title: "Midday Lin'em Up Head-to-Head Short & Reel",
    workflow: 'daily_shorts_reels.yml',
    utcHours: Object.freeze([11]),
    utcMinutes: Object.freeze([0]),
    body: Object.freeze({
      ref: 'main',
      inputs: Object.freeze({ mode: 'linem_up', trigger_source: 'cloudflare_ops_cron' }),
    }),
  }),
  Object.freeze({
    id: 'afternoon_played_with_short',
    title: 'Afternoon Played With Short & Reel',
    workflow: 'daily_shorts_reels.yml',
    utcHours: Object.freeze([14]),
    utcMinutes: Object.freeze([0]),
    body: Object.freeze({
      ref: 'main',
      inputs: Object.freeze({ mode: 'played_with', trigger_source: 'cloudflare_ops_cron' }),
    }),
  }),
  Object.freeze({
    id: 'evening_ugc_short',
    title: 'Evening UGC Short & Reel',
    workflow: 'daily_shorts_reels.yml',
    utcHours: Object.freeze([17]),
    utcMinutes: Object.freeze([0]),
    body: Object.freeze({
      ref: 'main',
      inputs: Object.freeze({ mode: 'short', trigger_source: 'cloudflare_ops_cron' }),
    }),
  }),
  Object.freeze({
    id: 'social_auto_reply_bot',
    title: 'Social Media Auto-Reply Bot',
    workflow: 'auto_reply_comments.yml',
    utcHours: Object.freeze([1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23]),
    utcMinutes: Object.freeze([30]),
    body: Object.freeze({
      ref: 'main',
    }),
  }),
]);

function isFlagEnabled(value, defaultValue = true) {
  if (value === undefined || value === null || value === '') return defaultValue;
  const norm = String(value).trim().toLowerCase();
  return !['0', 'false', 'no', 'off'].includes(norm);
}

/**
 * Resolves all jobs whose UTC hour & 15-minute slot bucket match `now`.
 * Using 15-minute buckets avoids missed slots when Cloudflare delivers a cron
 * trigger a few seconds or minutes past the exact boundary.
 */
export function resolveDueJobs(now = new Date(), jobs = CRON_DISPATCH_JOBS) {
  const dt = now instanceof Date ? now : new Date(now);
  const utcHour = dt.getUTCHours();
  const slotMinute = Math.floor(dt.getUTCMinutes() / 15) * 15;
  return jobs.filter(
    (job) => job.utcHours.includes(utcHour) && job.utcMinutes.includes(slotMinute)
  );
}

async function readBoundedText(response, maxChars = MAX_PROBE_BODY_CHARS) {
  if (!response || !response.body || typeof response.body.getReader !== 'function') {
    const fallback = response && typeof response.text === 'function' ? await response.text() : '';
    return String(fallback || '').slice(0, maxChars);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let out = '';
  try {
    while (out.length < maxChars) {
      const { value, done } = await reader.read();
      if (done) break;
      out += decoder.decode(value, { stream: true });
      if (out.length >= maxChars) {
        out = out.slice(0, maxChars);
        break;
      }
    }
    out += decoder.decode();
  } finally {
    try {
      await reader.cancel();
    } catch {
      // ignore cancel errors on already-closed streams
    }
  }
  return out.slice(0, maxChars);
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableStatus(status) {
  return status === 429 || (status >= 500 && status <= 599);
}

function computeRetryDelayMs(attempt, baseDelayMs, maxDelayMs, retryAfterHeader = null) {
  const expDelay = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
  if (retryAfterHeader) {
    const parsedSec = Number.parseFloat(String(retryAfterHeader).trim());
    if (Number.isFinite(parsedSec) && parsedSec > 0) {
      const retryAfterMs = Math.min(maxDelayMs, Math.round(parsedSec * 1000));
      return Math.max(expDelay, retryAfterMs);
    }
  }
  return expDelay;
}

function isSameUtcDay(msA, msB) {
  const a = new Date(msA);
  const b = new Date(msB);
  return (
    a.getUTCFullYear() === b.getUTCFullYear() &&
    a.getUTCMonth() === b.getUTCMonth() &&
    a.getUTCDate() === b.getUTCDate()
  );
}

function isMatchingWorkflowRun(run, job) {
  if (!run || typeof run !== 'object') return false;
  // Ignore pull_request dry-run checks (e.g. deploy.yml PR verification)
  if (run.event && run.event === 'pull_request') return false;
  // Ignore cancelled completed runs so they do not suppress a legitimate dispatch
  if (run.status === 'completed' && run.conclusion === 'cancelled') return false;
  // If both run.head_branch and job.body.ref are set, require them to match
  const expectedRef = job?.body?.ref;
  if (run.head_branch && expectedRef && run.head_branch !== expectedRef) return false;
  return true;
}

async function checkRecentWorkflowRun(job, owner, repo, token, fetchImpl, options = {}) {
  const dedupeWindowSeconds =
    options.dedupeWindowSeconds !== undefined
      ? options.dedupeWindowSeconds
      : job?.dedupeWindowSeconds !== undefined
        ? job.dedupeWindowSeconds
        : DEFAULT_DEDUPE_WINDOW_SECONDS;

  if (!Number.isFinite(dedupeWindowSeconds) || dedupeWindowSeconds <= 0) {
    return { skip: false };
  }

  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const lookupTimeoutMs = parsePositiveInt(options.lookupTimeoutMs, RUN_LOOKUP_TIMEOUT_MS);
  const requireSameUtcDay =
    options.requireSameUtcDay !== undefined
      ? Boolean(options.requireSameUtcDay)
      : Boolean(job?.requireSameUtcDay);
  const query = new URLSearchParams({
    per_page: '5',
    exclude_pull_requests: 'true',
  });
  const expectedRef = String(job?.body?.ref || '').trim();
  if (expectedRef) {
    query.set('branch', expectedRef);
  }
  const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/workflows/${encodeURIComponent(job.workflow)}/runs?${query.toString()}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), lookupTimeoutMs);

  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'playmaker-ops-cron/1.0',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      signal: controller.signal,
    });

    if (res.status === 204) {
      if (res.body && typeof res.body.cancel === 'function') {
        await res.body.cancel().catch(() => {});
      }
      return { skip: false };
    }

    if (res.status < 200 || res.status >= 300) {
      const errSnippet = (await readBoundedText(res, 300)).trim();
      console.warn(
        JSON.stringify({
          event: 'ops_cron_dedupe_lookup_warning',
          id: job.id,
          workflow: job.workflow,
          status: res.status,
          error: errSnippet || `http_${res.status}`,
          action: 'fail_open',
        })
      );
      return { skip: false, lookupFailed: true };
    }

    const bodyText = await readBoundedText(res, MAX_RUN_LOOKUP_BODY_CHARS + 1);
    if (bodyText.length > MAX_RUN_LOOKUP_BODY_CHARS) {
      const bytesRead = new TextEncoder().encode(
        bodyText.slice(0, MAX_RUN_LOOKUP_BODY_CHARS)
      ).byteLength;
      console.warn(
        JSON.stringify({
          event: 'ops_cron_dedupe_lookup_warning',
          id: job.id,
          workflow: job.workflow,
          status: res.status,
          error: 'response_truncated',
          bytesRead,
          maxChars: MAX_RUN_LOOKUP_BODY_CHARS,
          action: 'fail_open',
        })
      );
      return { skip: false, lookupFailed: true };
    }

    let parsed;
    try {
      parsed = JSON.parse(bodyText);
    } catch {
      console.warn(
        JSON.stringify({
          event: 'ops_cron_dedupe_lookup_warning',
          id: job.id,
          workflow: job.workflow,
          status: res.status,
          error: 'invalid_json',
          action: 'fail_open',
        })
      );
      return { skip: false, lookupFailed: true };
    }

    const runs = Array.isArray(parsed?.workflow_runs) ? parsed.workflow_runs : [];
    const dedupeWindowMs = dedupeWindowSeconds * 1000;

    for (const run of runs) {
      if (!isMatchingWorkflowRun(run, job)) continue;
      if (ACTIVE_RUN_STATUSES.has(String(run.status || '').toLowerCase())) {
        return {
          skip: true,
          reason: `in_flight_${String(run.status).toLowerCase()}`,
          runId: run.id ?? null,
          runStatus: run.status,
        };
      }
    }

    for (const run of runs) {
      if (!isMatchingWorkflowRun(run, job)) continue;
      const ts = run.run_started_at || run.created_at;
      const runMs = ts ? Date.parse(ts) : Number.NaN;
      if (Number.isFinite(runMs) && runMs <= nowMs + 60000 && nowMs - runMs <= dedupeWindowMs) {
        if (requireSameUtcDay && !isSameUtcDay(runMs, nowMs)) {
          continue;
        }
        return {
          skip: true,
          reason: 'recent_run_within_dedupe_window',
          runId: run.id ?? null,
          runStatus: run.status || null,
        };
      }
    }

    return { skip: false };
  } catch (err) {
    console.warn(
      JSON.stringify({
        event: 'ops_cron_dedupe_lookup_warning',
        id: job.id,
        workflow: job.workflow,
        status: 0,
        error: err && err.name === 'AbortError' ? 'timeout' : String(err?.message || err),
        action: 'fail_open',
      })
    );
    return { skip: false, lookupFailed: true };
  } finally {
    clearTimeout(timer);
  }
}

export async function dispatchGitHubWorkflow(job, env, fetchImpl = fetch, options = {}) {
  const token = String(env?.GITHUB_DISPATCH_TOKEN || '').trim();
  const owner = String(env?.GITHUB_OWNER || 'shahakz11').trim();
  const repo = String(env?.GITHUB_REPO || 'FootyArcade').trim();

  if (!token) {
    return {
      ok: false,
      skipped: true,
      status: 0,
      id: job.id,
      workflow: job.workflow,
      error: 'missing_github_dispatch_token',
    };
  }

  const dedupeWindowSeconds =
    options.dedupeWindowSeconds !== undefined
      ? options.dedupeWindowSeconds
      : job?.dedupeWindowSeconds !== undefined
        ? job.dedupeWindowSeconds
        : parsePositiveInt(env?.DISPATCH_DEDUPE_WINDOW_SECONDS, DEFAULT_DEDUPE_WINDOW_SECONDS);

  if (!options.skipDedupe && dedupeWindowSeconds > 0) {
    const dedupe = await checkRecentWorkflowRun(job, owner, repo, token, fetchImpl, {
      ...options,
      dedupeWindowSeconds,
    });
    if (dedupe.skip) {
      const skippedResult = {
        ok: true,
        skipped: true,
        reason: dedupe.reason,
        status: 0,
        id: job.id,
        workflow: job.workflow,
        existingRunId: dedupe.runId,
        existingRunStatus: dedupe.runStatus,
      };
      console.log(JSON.stringify(skippedResult));
      return skippedResult;
    }
  }

  const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/workflows/${encodeURIComponent(job.workflow)}/dispatches`;
  const maxAttempts = parsePositiveInt(options.maxAttempts, DISPATCH_MAX_ATTEMPTS);
  const timeoutMs = parsePositiveInt(options.timeoutMs, DISPATCH_TIMEOUT_MS);
  const baseDelayMs =
    Number.isFinite(options.baseDelayMs) && options.baseDelayMs >= 0
      ? options.baseDelayMs
      : DISPATCH_RETRY_BASE_DELAY_MS;
  const maxDelayMs =
    Number.isFinite(options.maxDelayMs) && options.maxDelayMs >= 0
      ? options.maxDelayMs
      : DISPATCH_RETRY_MAX_DELAY_MS;
  const sleepImpl = typeof options.sleepImpl === 'function' ? options.sleepImpl : defaultSleep;

  const totalStartMs = Date.now();
  let lastResult = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let retryDelayMs;

    try {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
          'User-Agent': 'playmaker-ops-cron/1.0',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        body: JSON.stringify(job.body || { ref: 'main' }),
        signal: controller.signal,
      });
      const latencyMs = Date.now() - totalStartMs;
      if (res.status === 204 || (res.status >= 200 && res.status < 300)) {
        if (res.body && typeof res.body.cancel === 'function') {
          await res.body.cancel().catch(() => {});
        }
        return {
          ok: true,
          status: res.status,
          latencyMs,
          attempts: attempt,
          id: job.id,
          workflow: job.workflow,
        };
      }

      const errSnippet = (await readBoundedText(res, 500)).trim();
      lastResult = {
        ok: false,
        status: res.status,
        latencyMs,
        attempts: attempt,
        id: job.id,
        workflow: job.workflow,
        error: errSnippet || `http_${res.status}`,
      };

      if (!isRetryableStatus(res.status) || attempt >= maxAttempts) {
        return lastResult;
      }

      const retryAfter =
        res.headers && typeof res.headers.get === 'function'
          ? res.headers.get('Retry-After')
          : null;
      retryDelayMs = computeRetryDelayMs(attempt, baseDelayMs, maxDelayMs, retryAfter);
    } catch (err) {
      const latencyMs = Date.now() - totalStartMs;
      lastResult = {
        ok: false,
        status: 0,
        latencyMs,
        attempts: attempt,
        id: job.id,
        workflow: job.workflow,
        error: err && err.name === 'AbortError' ? 'timeout' : String(err?.message || err),
      };

      if (attempt >= maxAttempts) {
        return lastResult;
      }
      retryDelayMs = computeRetryDelayMs(attempt, baseDelayMs, maxDelayMs);
    } finally {
      clearTimeout(timer);
    }

    if (retryDelayMs !== null) {
      await sleepImpl(retryDelayMs);
    }
  }

  return lastResult;
}

async function runSingleProbe(spec, fetchImpl = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  const startMs = Date.now();
  try {
    const res = await fetchImpl(spec.url, {
      method: 'GET',
      headers: {
        Accept: spec.expectJson ? 'application/json' : 'text/html,application/xhtml+xml,*/*',
        'User-Agent': 'playmaker-ops-cron-probe/1.0',
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    const latencyMs = Date.now() - startMs;
    const text = await readBoundedText(res, spec.maxChars || MAX_PROBE_BODY_CHARS);
    if (res.status !== 200) {
      return {
        name: spec.name,
        url: spec.url,
        critical: Boolean(spec.critical),
        ok: false,
        status: res.status,
        latencyMs,
        error: `http_${res.status}`,
      };
    }
    if (spec.expectJson) {
      let parsed = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        return {
          name: spec.name,
          url: spec.url,
          critical: Boolean(spec.critical),
          ok: false,
          status: res.status,
          latencyMs,
          error: 'invalid_json',
        };
      }
      if (typeof spec.validateJson === 'function' && !spec.validateJson(parsed)) {
        return {
          name: spec.name,
          url: spec.url,
          critical: Boolean(spec.critical),
          ok: false,
          status: res.status,
          latencyMs,
          error: 'unexpected_json_contract',
        };
      }
    } else if (!text.trim()) {
      return {
        name: spec.name,
        url: spec.url,
        critical: Boolean(spec.critical),
        ok: false,
        status: res.status,
        latencyMs,
        error: 'empty_body',
      };
    }
    return {
      name: spec.name,
      url: spec.url,
      critical: Boolean(spec.critical),
      ok: true,
      status: res.status,
      latencyMs,
    };
  } catch (err) {
    return {
      name: spec.name,
      url: spec.url,
      critical: Boolean(spec.critical),
      ok: false,
      status: 0,
      latencyMs: Date.now() - startMs,
      error: err && err.name === 'AbortError' ? 'timeout' : String(err?.message || err),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function runSyntheticProbes(env, fetchImpl = fetch) {
  const siteUrl = String(env?.SITE_URL || 'https://playmaker.best')
    .trim()
    .replace(/\/+$/, '');
  const pushHealthUrl = String(env?.PUSH_HEALTH_URL || '').trim();
  const gasHealthUrl = String(env?.GAS_HEALTH_URL || '').trim();

  const specs = [
    {
      name: 'site_home',
      url: `${siteUrl}/`,
      critical: true,
      expectJson: false,
      maxChars: 2048,
    },
    {
      name: 'site_games_json',
      url: `${siteUrl}/games.json`,
      critical: true,
      expectJson: true,
      maxChars: 32768,
      validateJson: (parsed) =>
        Array.isArray(parsed)
          ? parsed.length > 0
          : Boolean(parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0),
    },
  ];

  if (pushHealthUrl) {
    specs.push({
      name: 'push_health',
      url: pushHealthUrl,
      critical: true,
      expectJson: true,
      maxChars: 2048,
      validateJson: (parsed) => Boolean(parsed && parsed.ok === true),
    });
  }

  if (gasHealthUrl) {
    specs.push({
      name: 'gas_health',
      url: gasHealthUrl,
      critical: true,
      expectJson: true,
      maxChars: 4096,
      validateJson: (parsed) =>
        Boolean(
          parsed && (parsed.ok === true || parsed.status === 'ok' || parsed.status === 'success')
        ),
    });
  }

  const results = await Promise.all(specs.map((spec) => runSingleProbe(spec, fetchImpl)));
  const failing = results.filter((r) => !r.ok);
  const criticalFailing = failing.filter((r) => r.critical);
  return {
    ok: failing.length === 0,
    criticalOk: criticalFailing.length === 0,
    checkedAt: new Date().toISOString(),
    probes: results,
  };
}

async function constantTimeBearerMatch(authHeader, expectedSecret) {
  const secret = String(expectedSecret || '').trim();
  if (!secret) return false;
  const header = String(authHeader || '').trim();
  if (!header.toLowerCase().startsWith('bearer ')) return false;
  const provided = header.slice(7).trim();
  if (!provided) return false;

  const encoder = new TextEncoder();
  const [aBuf, bBuf] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(provided)),
    crypto.subtle.digest('SHA-256', encoder.encode(secret)),
  ]);
  const a = new Uint8Array(aBuf);
  const b = new Uint8Array(bBuf);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function buildAlertFailureSignature(probeReport, dispatches) {
  const failingCriticalProbes = (probeReport?.probes || [])
    .filter((p) => p && !p.ok && p.critical)
    .map((p) => p.name)
    .sort();
  const failingDispatches = (dispatches || [])
    .filter((d) => d && !d.ok && !d.skipped)
    .map((d) => d.id || d.workflow)
    .sort();
  const parts = [];
  if (failingCriticalProbes.length > 0) {
    parts.push(`probes:${failingCriticalProbes.join(',')}`);
  }
  if (failingDispatches.length > 0) {
    parts.push(`dispatches:${failingDispatches.join(',')}`);
  }
  return parts.join('|') || 'unknown_failure';
}

async function isAlertInCooldown(signature, nowMs) {
  const memEntry = alertCooldownStore.get(signature);
  if (memEntry) {
    if (memEntry.expiresAt > nowMs) return true;
    alertCooldownStore.delete(signature);
  }
  const cache = getDefaultCache();
  if (!cache) return false;
  const cacheKey = `https://ops-cron.internal/alert-cooldown/${encodeURIComponent(signature)}`;
  try {
    const cached = await cache.match(cacheKey);
    if (!cached) return false;
    const cachedExpiresAt = Number(await cached.text());
    if (Number.isFinite(cachedExpiresAt) && cachedExpiresAt > nowMs) {
      pruneBoundedMap(alertCooldownStore, MAX_IN_MEMORY_COOLDOWN_ENTRIES, nowMs);
      alertCooldownStore.set(signature, { expiresAt: cachedExpiresAt });
      return true;
    }
  } catch {
    // fall back to in-memory store on cache read errors
  }
  return false;
}

async function recordAlertCooldown(signature, cooldownSeconds, nowMs) {
  const expiresAt = nowMs + cooldownSeconds * 1000;
  pruneBoundedMap(alertCooldownStore, MAX_IN_MEMORY_COOLDOWN_ENTRIES, nowMs);
  alertCooldownStore.set(signature, { expiresAt });
  const cache = getDefaultCache();
  if (!cache) return;
  const cacheKey = `https://ops-cron.internal/alert-cooldown/${encodeURIComponent(signature)}`;
  try {
    await cache.put(
      cacheKey,
      new Response(String(expiresAt), {
        headers: { 'Cache-Control': `public, max-age=${cooldownSeconds}` },
      })
    );
  } catch {
    // ignore cache write errors; in-memory fallback is already populated
  }
}

async function maybeDispatchWatchdogAlert(signature, nowMs, env, fetchImpl) {
  if (!isFlagEnabled(env?.ALERT_DISPATCH_ENABLED, true)) {
    return {
      enabled: false,
      signature,
      dispatched: false,
      throttled: false,
      workflow: ALERT_WATCHDOG_WORKFLOW,
    };
  }

  const cooldownSeconds = parsePositiveInt(
    env?.ALERT_COOLDOWN_SECONDS,
    DEFAULT_ALERT_COOLDOWN_SECONDS
  );
  if (await isAlertInCooldown(signature, nowMs)) {
    return {
      enabled: true,
      signature,
      dispatched: false,
      throttled: true,
      workflow: ALERT_WATCHDOG_WORKFLOW,
    };
  }

  const alertJob = {
    id: 'ops_watchdog_alert',
    workflow: ALERT_WATCHDOG_WORKFLOW,
    body: { ref: 'main' },
  };

  try {
    const res = await dispatchGitHubWorkflow(alertJob, env, fetchImpl, { skipDedupe: true });
    if (res.ok) {
      await recordAlertCooldown(signature, cooldownSeconds, nowMs);
      return {
        enabled: true,
        signature,
        dispatched: true,
        throttled: false,
        workflow: ALERT_WATCHDOG_WORKFLOW,
        status: res.status,
      };
    }
    return {
      enabled: true,
      signature,
      dispatched: false,
      throttled: false,
      skipped: Boolean(res.skipped),
      workflow: ALERT_WATCHDOG_WORKFLOW,
      status: res.status,
      error: res.error || 'alert_dispatch_failed',
    };
  } catch (err) {
    return {
      enabled: true,
      signature,
      dispatched: false,
      throttled: false,
      workflow: ALERT_WATCHDOG_WORKFLOW,
      status: 0,
      error: String(err?.message || err),
    };
  }
}

export async function runScheduledTick(scheduledDate, env, fetchImpl = fetch) {
  const now = scheduledDate instanceof Date ? scheduledDate : new Date(scheduledDate || Date.now());
  const dueJobs = isFlagEnabled(env?.DISPATCH_ENABLED, true) ? resolveDueJobs(now) : [];

  const [dispatches, probeReport] = await Promise.all([
    Promise.all(
      dueJobs.map((job) => dispatchGitHubWorkflow(job, env, fetchImpl, { nowMs: now.getTime() }))
    ),
    isFlagEnabled(env?.PROBES_ENABLED, true)
      ? runSyntheticProbes(env, fetchImpl)
      : Promise.resolve({ ok: true, criticalOk: true, checkedAt: now.toISOString(), probes: [] }),
  ]);

  const hasFailure = !probeReport.criticalOk || dispatches.some((d) => !d.ok && !d.skipped);
  const summary = {
    event: 'ops_cron_tick',
    scheduledAt: now.toISOString(),
    dueCount: dueJobs.length,
    dispatches,
    probesOk: probeReport.ok,
    criticalProbesOk: probeReport.criticalOk,
    probes: probeReport.probes,
  };

  if (hasFailure) {
    const signature = buildAlertFailureSignature(probeReport, dispatches);
    summary.alert = await maybeDispatchWatchdogAlert(signature, now.getTime(), env, fetchImpl);
    console.error(JSON.stringify(summary));
  } else if (isFlagEnabled(env?.LOG_HEALTHY_TICKS, false)) {
    console.log(JSON.stringify(summary));
  }
  return summary;
}

const MAX_CSP_REPORT_BYTES = 8192;
const MAX_RUM_REPORT_BYTES = 4096;
const DEFAULT_ALLOWED_OBS_ORIGINS = ['https://playmaker.best', 'https://www.playmaker.best'];

function getAllowedObsOrigins(env) {
  const raw = String(env?.ALLOWED_ORIGINS || '').trim();
  if (!raw) return DEFAULT_ALLOWED_OBS_ORIGINS;
  const parsed = raw
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  return parsed.length > 0 ? parsed : DEFAULT_ALLOWED_OBS_ORIGINS;
}

function isAllowedObsUrl(rawUrl, allowedOrigins) {
  const s = String(rawUrl || '').trim();
  if (!s) return false;
  try {
    const parsed = new URL(s);
    return allowedOrigins.includes(parsed.origin);
  } catch {
    return false;
  }
}

function getClientIp(request) {
  const cfIp = String(request.headers.get('CF-Connecting-IP') || '').trim();
  if (cfIp) return cfIp.slice(0, 64);
  const forwarded = String(request.headers.get('X-Forwarded-For') || '')
    .split(',')[0]
    .trim();
  return forwarded ? forwarded.slice(0, 64) : 'unknown';
}

async function readRateLimitCount(key, nowMs) {
  let count = 0;
  const memEntry = obsRateLimitStore.get(key);
  if (memEntry) {
    if (memEntry.expiresAt > nowMs) {
      count = memEntry.count;
    } else {
      obsRateLimitStore.delete(key);
    }
  }
  const cache = getDefaultCache();
  if (!cache) return count;
  const cacheKey = `https://ops-cron.internal/rate-limit/${encodeURIComponent(key)}`;
  try {
    const cached = await cache.match(cacheKey);
    if (cached) {
      const cachedCount = Number.parseInt(await cached.text(), 10);
      if (Number.isFinite(cachedCount) && cachedCount > count) {
        count = cachedCount;
      }
    }
  } catch {
    // fall back to in-memory count on cache read errors
  }
  return count;
}

async function writeRateLimitCount(key, nextCount, expiresAt, nowMs) {
  pruneBoundedMap(obsRateLimitStore, MAX_IN_MEMORY_RATE_LIMIT_ENTRIES, nowMs);
  obsRateLimitStore.set(key, { count: nextCount, expiresAt });
  const cache = getDefaultCache();
  if (!cache) return;
  const ttlSeconds = Math.max(1, Math.ceil((expiresAt - nowMs) / 1000) + 5);
  const cacheKey = `https://ops-cron.internal/rate-limit/${encodeURIComponent(key)}`;
  try {
    await cache.put(
      cacheKey,
      new Response(String(nextCount), {
        headers: { 'Cache-Control': `public, max-age=${ttlSeconds}` },
      })
    );
  } catch {
    // ignore cache write errors; in-memory fallback is already updated
  }
}

async function checkObsRateLimit(endpoint, request, env, nowMs = Date.now()) {
  const perIpLimit = parsePositiveInt(
    env?.OBS_RATE_LIMIT_PER_IP_PER_MIN,
    DEFAULT_OBS_RATE_LIMIT_PER_IP_PER_MIN
  );
  const globalLimit = parsePositiveInt(
    env?.OBS_RATE_LIMIT_GLOBAL_PER_MIN,
    DEFAULT_OBS_RATE_LIMIT_GLOBAL_PER_MIN
  );
  const minuteBucket = Math.floor(nowMs / 60000);
  const windowExpiresAt = (minuteBucket + 1) * 60000;
  const retryAfterSeconds = Math.max(1, Math.ceil((windowExpiresAt - nowMs) / 1000));

  const ip = getClientIp(request);
  const ipKey = `ip:${endpoint}:${ip}:${minuteBucket}`;
  const globalKey = `global:${endpoint}:${minuteBucket}`;

  const [ipCount, globalCount] = await Promise.all([
    readRateLimitCount(ipKey, nowMs),
    readRateLimitCount(globalKey, nowMs),
  ]);

  if (ipCount >= perIpLimit) {
    return { allowed: false, scope: 'ip', retryAfterSeconds };
  }
  if (globalCount >= globalLimit) {
    return { allowed: false, scope: 'global', retryAfterSeconds };
  }

  await Promise.all([
    writeRateLimitCount(ipKey, ipCount + 1, windowExpiresAt, nowMs),
    writeRateLimitCount(globalKey, globalCount + 1, windowExpiresAt, nowMs),
  ]);
  return { allowed: true, scope: null, retryAfterSeconds: 0 };
}

function stripUrlQueryAndHash(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  try {
    const parsed = new URL(s);
    return `${parsed.origin}${parsed.pathname}`.slice(0, 240);
  } catch {
    return s.split(/[?#]/)[0].slice(0, 240);
  }
}

function sanitizeObsText(val, maxLen = 200) {
  return String(val || '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

async function readBoundedRequestBody(request, maxBytes) {
  const contentLength = Number(request.headers.get('content-length') || 0);
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return { tooLarge: true, text: '' };
  }
  const text = await readBoundedText(request, maxBytes + 1);
  if (text.length > maxBytes) {
    return { tooLarge: true, text: '' };
  }
  return { tooLarge: false, text };
}

export function normalizeCspReportPayload(rawJson) {
  if (!rawJson || typeof rawJson !== 'object') return [];
  if (Array.isArray(rawJson)) {
    return rawJson.slice(0, 10).map((entry) => {
      const body = entry && typeof entry.body === 'object' ? entry.body : entry || {};
      return {
        documentUri: stripUrlQueryAndHash(body.documentURL || body['document-uri'] || entry?.url),
        blockedUri: stripUrlQueryAndHash(body.blockedURL || body['blocked-uri']),
        violatedDirective: sanitizeObsText(
          body.effectiveDirective || body['violated-directive'] || body['effective-directive'],
          120
        ),
        disposition: sanitizeObsText(body.disposition, 32),
      };
    });
  }
  const report =
    rawJson['csp-report'] && typeof rawJson['csp-report'] === 'object'
      ? rawJson['csp-report']
      : rawJson;
  return [
    {
      documentUri: stripUrlQueryAndHash(report['document-uri'] || report.documentURL),
      blockedUri: stripUrlQueryAndHash(report['blocked-uri'] || report.blockedURL),
      violatedDirective: sanitizeObsText(
        report['effective-directive'] || report['violated-directive'] || report.effectiveDirective,
        120
      ),
      disposition: sanitizeObsText(report.disposition, 32),
    },
  ];
}

export function normalizeRumPayload(rawJson) {
  if (!rawJson || typeof rawJson !== 'object' || Array.isArray(rawJson)) return null;
  return {
    kind: sanitizeObsText(rawJson.kind || 'error', 40),
    message: sanitizeObsText(rawJson.message, 240),
    source: stripUrlQueryAndHash(rawJson.source),
    line: Number.isFinite(Number(rawJson.line)) ? Number(rawJson.line) : null,
    col: Number.isFinite(Number(rawJson.col)) ? Number(rawJson.col) : null,
    path: stripUrlQueryAndHash(rawJson.path),
    version: sanitizeObsText(rawJson.version, 32),
  };
}

function buildCorsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/health') {
      const deployedCommit = String(env?.DEPLOYED_COMMIT || '').trim() || 'unknown';
      return jsonResponse({
        ok: true,
        service: 'playmaker-ops-cron',
        deployedCommit,
        jobsCount: CRON_DISPATCH_JOBS.length,
        dispatchConfigured: Boolean(String(env?.GITHUB_DISPATCH_TOKEN || '').trim()),
        timestamp: new Date().toISOString(),
      });
    }

    if (request.method === 'POST' && url.pathname === '/run') {
      const authorized = await constantTimeBearerMatch(
        request.headers.get('Authorization'),
        env?.OPS_CRON_ADMIN_TOKEN
      );
      if (!authorized) {
        return jsonResponse({ ok: false, error: 'unauthorized' }, 401);
      }
      const probeReport = await runSyntheticProbes(env);
      return jsonResponse(probeReport, probeReport.criticalOk ? 200 : 503);
    }

    if (url.pathname === '/api/obs/csp') {
      const allowed = getAllowedObsOrigins(env);
      if (request.method === 'OPTIONS') {
        const origin = String(request.headers.get('Origin') || '').trim();
        if (origin && allowed.includes(origin)) {
          return new Response(null, { status: 204, headers: buildCorsHeaders(origin) });
        }
        return new Response(null, { status: 403 });
      }
      if (request.method !== 'POST') {
        return jsonResponse({ ok: false, error: 'method_not_allowed' }, 405);
      }
      const rateLimit = await checkObsRateLimit('csp', request, env);
      if (!rateLimit.allowed) {
        return jsonResponse({ ok: false, error: 'rate_limited', scope: rateLimit.scope }, 429, {
          'Retry-After': String(rateLimit.retryAfterSeconds),
        });
      }
      const { tooLarge, text } = await readBoundedRequestBody(request, MAX_CSP_REPORT_BYTES);
      if (tooLarge) {
        return jsonResponse({ ok: false, error: 'payload_too_large' }, 413);
      }
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        return jsonResponse({ ok: false, error: 'invalid_json' }, 400);
      }
      const violations = normalizeCspReportPayload(parsed).filter((violation) =>
        isAllowedObsUrl(violation.documentUri, allowed)
      );
      if (violations.length > 0) {
        console.warn(
          JSON.stringify({
            event: 'csp_violation',
            count: violations.length,
            violations,
            receivedAt: new Date().toISOString(),
          })
        );
      }
      return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
    }

    if (url.pathname === '/api/obs/rum') {
      const origin = String(request.headers.get('Origin') || '').trim();
      const allowed = getAllowedObsOrigins(env);
      const originAllowed = Boolean(origin && allowed.includes(origin));
      if (request.method === 'OPTIONS') {
        return originAllowed
          ? new Response(null, { status: 204, headers: buildCorsHeaders(origin) })
          : new Response(null, { status: 403 });
      }
      if (request.method !== 'POST') {
        return jsonResponse({ ok: false, error: 'method_not_allowed' }, 405);
      }
      if (!originAllowed) {
        return jsonResponse({ ok: false, error: 'forbidden_origin' }, 403);
      }
      const rateLimit = await checkObsRateLimit('rum', request, env);
      if (!rateLimit.allowed) {
        return jsonResponse({ ok: false, error: 'rate_limited', scope: rateLimit.scope }, 429, {
          ...buildCorsHeaders(origin),
          'Retry-After': String(rateLimit.retryAfterSeconds),
        });
      }
      const { tooLarge, text } = await readBoundedRequestBody(request, MAX_RUM_REPORT_BYTES);
      if (tooLarge) {
        return jsonResponse({ ok: false, error: 'payload_too_large' }, 413);
      }
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        return jsonResponse({ ok: false, error: 'invalid_json' }, 400);
      }
      const normalized = normalizeRumPayload(parsed);
      if (!normalized || !normalized.message) {
        return jsonResponse({ ok: false, error: 'invalid_rum_payload' }, 400);
      }
      console.error(
        JSON.stringify({
          event: 'client_rum_error',
          ...normalized,
          receivedAt: new Date().toISOString(),
        })
      );
      return new Response(null, {
        status: 204,
        headers: { ...buildCorsHeaders(origin), 'Cache-Control': 'no-store' },
      });
    }

    if (request.method === 'GET' && url.pathname === '/api/obs/summary') {
      const authorized = await constantTimeBearerMatch(
        request.headers.get('Authorization'),
        env?.OPS_CRON_ADMIN_TOKEN
      );
      if (!authorized) {
        return jsonResponse({ ok: false, error: 'unauthorized' }, 401);
      }
      const probeReport = await runSyntheticProbes(env);
      return jsonResponse(
        {
          service: 'playmaker-ops-cron',
          dispatchConfigured: Boolean(String(env?.GITHUB_DISPATCH_TOKEN || '').trim()),
          jobsCount: CRON_DISPATCH_JOBS.length,
          ...probeReport,
        },
        probeReport.criticalOk ? 200 : 503
      );
    }

    return jsonResponse({ ok: false, error: 'not_found' }, 404);
  },

  async scheduled(controller, env, ctx) {
    const scheduledDate =
      controller && controller.scheduledTime ? new Date(controller.scheduledTime) : new Date();
    const work = runScheduledTick(scheduledDate, env);
    if (ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(work);
    } else {
      await work;
    }
  },
};
