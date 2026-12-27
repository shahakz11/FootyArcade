// Shared lazy-loaded Google Apps Script JSON client with bounded timeouts,
// structured error classification, jittered retries, and override cache pruning.

const DEFAULT_GAS_TIMEOUT_MS = 12000;
const DEFAULT_GAS_MAX_RETRIES = 2;
const DEFAULT_GAS_BASE_DELAY_MS = 250;
const OVERRIDE_CACHE_TTL_MS = 9e5;
const OVERRIDE_CACHE_MAX_KEYS = 20;

function defaultSleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isRetryableHttpStatus(status) {
  return status === 429 || (status >= 500 && status <= 599);
}

function isRetryablePayload(data) {
  return Boolean(
    data && typeof data === 'object' && (data.code === 'lock_timeout' || data.retryable === true)
  );
}

function computeBackoffDelayMs(attempt, baseDelayMs, randomFn) {
  const exp = baseDelayMs * Math.pow(2, attempt);
  const jitter = Math.floor(randomFn() * Math.max(1, Math.floor(exp * 0.5)));
  return exp + jitter;
}

/**
 * Fetches JSON from a Google Apps Script endpoint with:
 * - Bounded AbortController timeout covering both headers and body reads
 * - Consistent classification: timeout, http_error, invalid_payload, network_error, fetch_unavailable
 * - Bounded exponential backoff + jitter retries on lock_timeout, retryable: true, HTTP 429, or 5xx
 * - Never retries unknown network drops or timeouts on non-idempotent POSTs
 */
export async function fetchGasJson(url, opts = {}) {
  const fetchFn = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!fetchFn) {
    return {
      ok: false,
      status: 0,
      code: 'fetch_unavailable',
      retryable: false,
      message: 'Fetch unavailable',
      attempts: 0,
    };
  }

  const method = String(opts.method || 'GET').toUpperCase();
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : DEFAULT_GAS_TIMEOUT_MS;
  const maxRetries =
    Number.isInteger(opts.maxRetries) && opts.maxRetries >= 0
      ? opts.maxRetries
      : DEFAULT_GAS_MAX_RETRIES;
  const baseDelayMs =
    Number(opts.baseDelayMs) >= 0 ? Number(opts.baseDelayMs) : DEFAULT_GAS_BASE_DELAY_MS;
  const sleepFn = typeof opts.sleepFn === 'function' ? opts.sleepFn : defaultSleep;
  const randomFn = typeof opts.randomFn === 'function' ? opts.randomFn : Math.random;

  const baseInit = { method };
  if (opts.headers) {
    baseInit.headers = opts.headers;
  } else if (method === 'POST' && opts.body !== undefined) {
    baseInit.headers = { 'Content-Type': 'text/plain;charset=utf-8' };
  }
  if (opts.body !== undefined) {
    baseInit.body = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
  }
  if (opts.cache !== undefined) {
    baseInit.cache = opts.cache;
  }

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let timedOut = false;
    let started = false;
    let rejectTimeout = null;
    const timeoutPromise = new Promise((_, reject) => {
      rejectTimeout = reject;
    });
    timeoutPromise.catch(() => {});

    const timerId = setTimeout(() => {
      if (!started) return;
      timedOut = true;
      try {
        controller?.abort();
      } catch (_) {}
      const abortErr = new Error('Request timed out');
      abortErr.name = 'AbortError';
      rejectTimeout(abortErr);
    }, timeoutMs);
    started = true;

    let result;
    let shouldRetry = false;
    try {
      const fetchInit = controller ? { ...baseInit, signal: controller.signal } : { ...baseInit };
      const res = await Promise.race([fetchFn(url, fetchInit), timeoutPromise]);
      const hasHttpError =
        !res ||
        res.ok === false ||
        (typeof res.status === 'number' && (res.status < 200 || res.status >= 300));
      if (hasHttpError) {
        const httpStatus = Number(res?.status) || 0;
        const retryable = isRetryableHttpStatus(httpStatus);
        let errData;
        if (httpStatus === 429 && res) {
          try {
            let parsedErr;
            if (typeof res.text === 'function') {
              const rawErrText = await Promise.race([res.text(), timeoutPromise]);
              parsedErr = JSON.parse(rawErrText);
            } else if (typeof res.json === 'function') {
              parsedErr = await Promise.race([res.json(), timeoutPromise]);
            }
            if (parsedErr && typeof parsedErr === 'object') {
              errData = parsedErr;
            }
          } catch (bodyErr) {
            if (timedOut || bodyErr?.name === 'AbortError') {
              throw bodyErr;
            }
          }
        }
        result = {
          ok: false,
          status: httpStatus,
          code: 'http_error',
          retryable,
          message: `HTTP ${httpStatus}`,
          ...(errData ? { data: errData } : {}),
          attempts: attempt + 1,
        };
        shouldRetry = retryable;
      } else {
        let parsed;
        let rawText;
        let parseFailed = false;
        if (typeof res.text === 'function') {
          rawText = await Promise.race([res.text(), timeoutPromise]);
          try {
            parsed = JSON.parse(rawText);
          } catch (_) {
            parseFailed = true;
          }
        } else if (typeof res.json === 'function') {
          try {
            parsed = await Promise.race([res.json(), timeoutPromise]);
          } catch (bodyErr) {
            if (timedOut || bodyErr?.name === 'AbortError') {
              throw bodyErr;
            }
            parseFailed = true;
          }
        } else {
          parseFailed = true;
        }

        if (parseFailed || !parsed || typeof parsed !== 'object') {
          result = {
            ok: false,
            status: Number(res.status) || 200,
            code: 'invalid_payload',
            retryable: false,
            message: 'Invalid response',
            ...(rawText !== undefined ? { rawText } : {}),
            attempts: attempt + 1,
          };
        } else {
          const retryable = isRetryablePayload(parsed);
          result = {
            ok: true,
            status: Number(res.status) || 200,
            data: parsed,
            ...(parsed.code ? { code: parsed.code } : {}),
            retryable,
            attempts: attempt + 1,
          };
          shouldRetry = retryable;
        }
      }
    } catch (err) {
      const isTimeout = timedOut || err?.name === 'AbortError';
      result = {
        ok: false,
        status: 0,
        code: isTimeout ? 'timeout' : 'network_error',
        retryable: false,
        message: isTimeout ? 'Request timed out' : err?.message || 'Network error',
        attempts: attempt + 1,
      };
    } finally {
      if (timerId !== null) clearTimeout(timerId);
    }

    if (shouldRetry && attempt < maxRetries) {
      await sleepFn(computeBackoffDelayMs(attempt, baseDelayMs, randomFn));
      continue;
    }
    return result;
  }
}

function listStorageKeys(ls) {
  const keys = [];
  if (!ls) return keys;
  if (typeof ls.length === 'number' && typeof ls.key === 'function') {
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i);
      if (typeof k === 'string') keys.push(k);
    }
    return keys;
  }
  return Object.keys(ls);
}

/**
 * Prunes expired fa_overrides_* / fa_overrides_time_* pairs from localStorage
 * and evicts the oldest remaining puzzle pairs so at most maxEntries remain.
 */
export function pruneOverrideCache(
  ls,
  now = Date.now(),
  maxEntries = OVERRIDE_CACHE_MAX_KEYS,
  ttlMs = OVERRIDE_CACHE_TTL_MS
) {
  try {
    const keys = listStorageKeys(ls);
    const suffixes = new Set();
    for (const k of keys) {
      if (k.startsWith('fa_overrides_time_')) {
        suffixes.add(k.slice(18));
      } else if (k.startsWith('fa_overrides_')) {
        suffixes.add(k.slice(13));
      }
    }
    const valid = [];
    for (const suf of suffixes) {
      const ck = `fa_overrides_${suf}`;
      const tk = `fa_overrides_time_${suf}`;
      const ts = +ls.getItem(tk) || 0;
      if (ts <= 0 || now - ts >= ttlMs) {
        ls.removeItem(ck);
        ls.removeItem(tk);
      } else {
        valid.push({ suf, ts });
      }
    }
    if (valid.length > maxEntries) {
      valid.sort((a, b) => a.ts - b.ts);
      const excess = valid.length - maxEntries;
      for (let i = 0; i < excess; i++) {
        ls.removeItem(`fa_overrides_${valid[i].suf}`);
        ls.removeItem(`fa_overrides_time_${valid[i].suf}`);
      }
    }
  } catch (_) {}
}

function sanitizeOverrideText(value, maxLen = 300) {
  const str = String(value ?? '')
    .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '')
    .replace(/<[^>]*>|[<>]/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return maxLen > 0 && str.length > maxLen ? str.slice(0, maxLen).trim() : str;
}

const toOverrideInt = (v) => parseInt(v, 10) || 0;

function sanitizeOverrideRecord(ov) {
  if (!ov || typeof ov !== 'object') return null;
  const t = sanitizeOverrideText;
  const nonEmpty = (v) => !!(v != null && String(v).trim());
  const sanitized = {
    gameId: t(ov.gameId, 64),
    puzzleNum: toOverrideInt(ov.puzzleNum),
    puzzleId: t(nonEmpty(ov.puzzleId) ? ov.puzzleId : ov.puzzleNum, 120),
    fee_amount: Number(ov.fee_amount) || 0,
    goals: toOverrideInt(ov.goals),
    step_number: toOverrideInt(ov.step_number),
    player_id: nonEmpty(ov.player_id) ? t(ov.player_id, 64) : null,
  };
  for (const spec of 'player_name:150,stat,year:32,from_club,to_club,club,appearances:32,nationality:80,reason:400'.split(
    ','
  )) {
    const [k, len] = spec.split(':');
    sanitized[k] = t(ov[k], +len || 120);
  }
  if (ov.table_number !== undefined) {
    sanitized.table_number = toOverrideInt(ov.table_number);
  }
  let rawTables = ov.table_numbers;
  const rt = typeof rawTables === 'string' && rawTables.trim();
  if (rt) {
    try {
      rawTables = rt[0] === '[' ? JSON.parse(rt) : rt.split(',');
    } catch (_) {
      rawTables = null;
    }
  }
  if (Array.isArray(rawTables)) {
    sanitized.table_numbers = rawTables.map(toOverrideInt).filter((n) => n > 0);
  }
  return sanitized;
}

function sanitizeOverrideList(list, puzzleKey) {
  if (!Array.isArray(list)) return [];
  const out = list.map(sanitizeOverrideRecord).filter(Boolean);
  return puzzleKey ? out.filter((ov) => !ov.puzzleId || ov.puzzleId === puzzleKey) : out;
}

export async function syncPuzzleOverridesImpl(gameId, pk, onApply, webhookUrl) {
  const suf = `${gameId}_${pk}`,
    ck = `fa_overrides_${suf}`,
    tk = `fa_overrides_time_${suf}`,
    now = Date.now(),
    ls = localStorage,
    apply = (list) => list.length && onApply?.(list);
  try {
    const c = ls.getItem(ck),
      ct = +ls.getItem(tk) || 0;
    if (c && ct > 0 && now - ct < OVERRIDE_CACHE_TTL_MS) {
      const p = JSON.parse(c);
      if (Array.isArray(p)) {
        try {
          apply(sanitizeOverrideList(p, pk));
        } catch (_) {}
        return;
      }
    }
  } catch (_) {}
  try {
    const enc = encodeURIComponent,
      epk = enc(pk),
      res = await fetchGasJson(
        `${webhookUrl}?action=get_overrides&gameId=${enc(gameId)}&puzzleId=${epk}&puzzleNum=${epk}`,
        { timeoutMs: 8000 }
      ),
      data = res.ok && res.data;
    if (data?.status === 'success' && Array.isArray(data.overrides)) {
      const list = sanitizeOverrideList(data.overrides, pk);
      try {
        ls.setItem(ck, JSON.stringify(list));
        ls.setItem(tk, String(now));
        pruneOverrideCache(ls, now);
      } catch (_) {}
      apply(list);
    }
  } catch (_) {}
}
