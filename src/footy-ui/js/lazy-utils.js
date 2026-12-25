// Lazy-only helpers and icon paths shared by dynamically loaded game chunks
// (kept out of core.js so footy-shell.min.js and footy-ui.min.js stay under initial-graph budgets).
import { FEEDBACK_WEBHOOK_URL, isSpanishLocale, uiT, escapeStatsHtml, todayStr } from './core.js';
import { GAMES_REGISTRY } from './registry.js';
import { trackEvent } from './analytics.js';

export const ICON_ARROW_BACK = 'M19 12H5m7 7-7-7 7-7';
export const ICON_DOWNLOAD = 'M4 17v3h16v-3M7 10l5 5 5-5m-5 5V3';
export const ICON_LEADERBOARD = 'M18 20V10M12 20V4M6 20v-6';
export const ICON_ROTATE_RIGHT = 'M21 12a9 9 0 1 1-3-6.7L21 8m0-5v5h-5';
export const ICON_WARNING =
  'M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0M12 9v4m0 4h.01';

const DAILY_BENCHMARK_CACHE_PREFIX = 'footy_daily_bench_v1_';
const DAILY_BENCHMARK_CACHE_TTL_MS = 5 * 60 * 1000;
const DAILY_BENCHMARK_TIMEOUT_MS = 4500;
const DAILY_BENCHMARK_MIN_SAMPLE = 20;

export function computeScorePercentile(score, scoreHistogram, opts = {}) {
  const playerScore = Number(score);
  if (!Number.isFinite(playerScore) || !scoreHistogram || typeof scoreHistogram !== 'object') {
    return null;
  }
  const gameId = opts.gameId || '';
  const maxScore = Number(opts.maxScore) > 0 ? Number(opts.maxScore) : 5;
  const toRank = (val) => (gameId === 'club_connect' ? (val > 0 ? maxScore + 1 - val : 0) : val);
  const playerRank = toRank(Math.round(playerScore));

  let total = 0;
  let strictlyBetter = 0;
  let tied = 0;
  for (const key of Object.keys(scoreHistogram)) {
    const bucketScore = Number(key);
    const count = Number(scoreHistogram[key]);
    if (!Number.isFinite(bucketScore) || !Number.isFinite(count) || count <= 0) continue;
    const c = Math.round(count);
    total += c;
    const r = toRank(Math.round(bucketScore));
    if (r > playerRank) strictlyBetter += c;
    else if (r === playerRank) tied += c;
  }
  if (total <= 0) return null;
  const pct = Math.round(((strictlyBetter + tied * 0.5) / total) * 100);
  return Math.max(1, Math.min(99, pct));
}

export function fetchDailyBenchmark(gameId, puzzleNum, opts = {}) {
  const gid = String(gameId || '')
    .trim()
    .toLowerCase();
  const pNum = parseInt(String(puzzleNum || ''), 10);
  if (!gid || !GAMES_REGISTRY.some((g) => g.id === gid) || !Number.isFinite(pNum) || pNum <= 0) {
    return Promise.resolve(null);
  }

  const cacheKey = `${DAILY_BENCHMARK_CACHE_PREFIX}${gid}|${pNum}`;
  const now = Date.now();
  try {
    if (typeof sessionStorage !== 'undefined' && sessionStorage?.getItem) {
      const raw = sessionStorage.getItem(cacheKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (
          parsed &&
          typeof parsed.ts === 'number' &&
          now - parsed.ts < DAILY_BENCHMARK_CACHE_TTL_MS &&
          parsed.data &&
          parsed.data.status === 'success'
        ) {
          Object.defineProperty(parsed.data, '_fromCache', {
            value: true,
            enumerable: false,
            configurable: true,
          });
          return Promise.resolve(parsed.data);
        }
      }
    }
  } catch (_) {}

  if (
    (typeof navigator !== 'undefined' && navigator.onLine === false) ||
    typeof fetch !== 'function' ||
    !FEEDBACK_WEBHOOK_URL
  ) {
    return Promise.resolve(null);
  }

  const url = `${FEEDBACK_WEBHOOK_URL}?action=get_daily_benchmarks&gameId=${encodeURIComponent(gid)}&puzzleNum=${encodeURIComponent(String(pNum))}`;
  const timeoutMs =
    Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : DAILY_BENCHMARK_TIMEOUT_MS;
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timerId = null;
  let timedOut = false;
  if (controller) {
    timerId = setTimeout(() => {
      timedOut = true;
      try {
        controller.abort();
      } catch (_) {}
    }, timeoutMs);
    if (timerId && typeof timerId.unref === 'function') timerId.unref();
  }

  let errorTracked = false;
  const surface = typeof opts.surface === 'string' && opts.surface ? opts.surface : '';
  const trackBenchErr = (reason) => {
    if (errorTracked) return;
    errorTracked = true;
    try {
      trackEvent('community_benchmark_fetch_error', {
        gameId: gid,
        puzzleNum: pNum,
        reason,
        ...(surface ? { surface } : {}),
        locale: isSpanishLocale() ? 'es' : 'en',
      });
    } catch (_) {}
  };

  return fetch(url, controller ? { signal: controller.signal } : undefined)
    .then((res) => {
      if (!res || !res.ok) {
        trackBenchErr('http_error');
        return null;
      }
      return res.json().catch((err) => {
        trackBenchErr(timedOut || err?.name === 'AbortError' ? 'timeout' : 'invalid_payload');
        return null;
      });
    })
    .then((data) => {
      if (!data || data.status !== 'success' || typeof data.ready !== 'boolean') {
        trackBenchErr('invalid_payload');
        return null;
      }
      try {
        if (typeof sessionStorage !== 'undefined' && sessionStorage?.setItem) {
          sessionStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), data }));
        }
      } catch (_) {}
      return data;
    })
    .catch((err) => {
      trackBenchErr(timedOut || err?.name === 'AbortError' ? 'timeout' : 'network_error');
      return null;
    })
    .finally(() => {
      if (timerId !== null) clearTimeout(timerId);
    });
}

export function renderCommunityBenchmarkHtml(benchmark, opts = {}) {
  if (!benchmark || typeof benchmark !== 'object') return '';
  const isEs = isSpanishLocale();
  const puzzleNum = Number(benchmark.puzzleNum) || Number(opts.puzzleNum) || 0;

  const communityTitle = uiT('b_t', isEs ? 'Comunidad de Hoy' : "Today's Community");

  if (!benchmark.ready) {
    const minSample = Number(benchmark.minSample) || DAILY_BENCHMARK_MIN_SAMPLE;
    const shortHeader = `${communityTitle} · #${puzzleNum}`;
    const lowMsg = uiT(
      'b_ls',
      { min: minSample },
      isEs
        ? `Las estadísticas globales se activan tras ${minSample} partidas hoy.`
        : `Community stats unlock after ${minSample} daily plays.`
    );
    return (
      `<p class="fa-community-bench-header">${escapeStatsHtml(shortHeader)}</p>` +
      `<p class="fa-community-bench-low">${escapeStatsHtml(lowMsg)}</p>`
    );
  }

  const sampleCount = Math.max(0, Math.round(Number(benchmark.sampleCount) || 0));
  const winRate = Math.max(0, Math.min(100, Math.round(Number(benchmark.winRate) || 0)));
  const maxScore = Number(benchmark.maxScore) || Number(opts.maxScore) || 0;
  const avgNum = Number(benchmark.avgScore);
  const avgFormatted = Number.isFinite(avgNum) ? avgNum.toFixed(1).replace(/\.0$/, '') : '0';
  const avgScoreText = maxScore > 0 ? `${avgFormatted}/${maxScore}` : avgFormatted;

  const hasPlayerScore = opts.score !== undefined && opts.score !== null && opts.score !== '';
  const topPct = hasPlayerScore
    ? computeScorePercentile(Number(opts.score), benchmark.scoreHistogram, {
        gameId: benchmark.gameId || opts.gameId || '',
        maxScore,
      })
    : null;

  const puzzleLabel = uiT('puzzle_pill', { num: puzzleNum }, `Puzzle #${puzzleNum}`);
  const playersLabel = uiT(
    'b_p',
    { count: sampleCount },
    isEs ? `${sampleCount} jugadores` : `${sampleCount} players`
  );
  const headerText = `${communityTitle} · ${puzzleLabel} (${playersLabel})`;
  const winRateLabel = uiT('b_wr', isEs ? '% Victoria Global' : 'Community Win Rate');
  const avgScoreLabel = uiT('b_as', isEs ? 'Media' : 'Avg Score');
  const rankLabel = uiT('b_rk', isEs ? 'Tu Posición' : 'Your Rank');
  const rankText = topPct !== null ? `Top ${topPct}%` : '';

  const cols = [
    `<div class="fa-community-bench-col"><span class="font-headline fa-community-bench-val">${winRate}%</span><span class="fa-community-bench-label">${escapeStatsHtml(winRateLabel)}</span></div>`,
    `<div class="fa-community-bench-col"><span class="font-headline fa-community-bench-val">${escapeStatsHtml(avgScoreText)}</span><span class="fa-community-bench-label">${escapeStatsHtml(avgScoreLabel)}</span></div>`,
  ];
  if (rankText) {
    cols.push(
      `<div class="fa-community-bench-col"><span class="font-headline fa-community-bench-val is-accent">${escapeStatsHtml(rankText)}</span><span class="fa-community-bench-label">${escapeStatsHtml(rankLabel)}</span></div>`
    );
  }
  const gridCls =
    cols.length === 2 ? 'fa-community-bench-grid is-two-col' : 'fa-community-bench-grid';
  return (
    `<p class="fa-community-bench-header">${escapeStatsHtml(headerText)}</p>` +
    `<div class="${gridCls}">${cols.join('')}</div>`
  );
}

export function fetchGiphyGif(query, callback) {
  const q = String(query || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 80);
  if (!q || !FEEDBACK_WEBHOOK_URL) return callback(null);
  fetch(`${FEEDBACK_WEBHOOK_URL}?action=giphy_search&q=${encodeURIComponent(q)}`)
    .then((r) => {
      if (!r?.ok) throw new Error(r?.status);
      return r.json();
    })
    .then((d) => {
      const u = typeof d?.gifUrl === 'string' ? d.gifUrl.trim() : '';
      callback(/^https?:\/\//i.test(u) ? u : null);
    })
    .catch((err) => {
      console.warn('Giphy:', err);
      callback(null);
    });
}

const UTC_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const parseLazyUtcMs = (dateStr) => {
  const m = typeof dateStr === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null;
};
export const computeUtcDayDiff = (fromDateStr, toDateStr) => {
  const fromMs = parseLazyUtcMs(fromDateStr);
  const toMs = parseLazyUtcMs(toDateStr);
  return fromMs !== null && toMs !== null ? Math.round((toMs - fromMs) / 86400000) : null;
};
const shiftLazyUtcDateStr = (dateStr, deltaDays) => {
  const ms = parseLazyUtcMs(dateStr);
  return ms !== null ? new Date(ms + deltaDays * 86400000).toISOString().slice(0, 10) : null;
};

export function collectPlayedDatesFromRecord(data, dateSet) {
  if (!data || typeof data !== 'object') return;
  if (typeof data.lastPlayedDate === 'string' && UTC_DATE_RE.test(data.lastPlayedDate)) {
    dateSet.add(data.lastPlayedDate);
  }
  if (data.history && typeof data.history === 'object') {
    for (const k of Object.keys(data.history)) {
      if (k.startsWith('bit_')) continue;
      const d = data.history[k]?.date;
      if (typeof d === 'string' && UTC_DATE_RE.test(d)) dateSet.add(d);
    }
  }
}

export function computeArcadeStreakFromRecords(records, referenceDate) {
  const dates = new Set();
  for (const data of records) collectPlayedDatesFromRecord(data, dates);
  const today =
    typeof referenceDate === 'string' && UTC_DATE_RE.test(referenceDate)
      ? referenceDate
      : todayStr();
  const yesterday = shiftLazyUtcDateStr(today, -1);
  let cursor = dates.has(today) ? today : dates.has(yesterday) ? yesterday : null;
  let streak = 0;
  while (cursor && dates.has(cursor)) {
    streak++;
    cursor = shiftLazyUtcDateStr(cursor, -1);
  }
  return streak;
}
