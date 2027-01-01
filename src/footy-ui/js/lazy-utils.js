// Lazy-only helpers and icon paths shared by dynamically loaded game chunks
// (kept out of core.js so footy-shell.min.js and footy-ui.min.js stay under initial-graph budgets).
import {
  FEEDBACK_WEBHOOK_URL,
  getLocale,
  getLocalePrefix,
  uiT,
  escapeStatsHtml,
  faIconSvg,
  todayStr,
} from './core.js';
import { GAMES_REGISTRY } from './registry.js';
import { trackEvent } from './analytics.js';
import { fetchGasJson } from './gas-client.js';
import { setFieldInvalid } from './dialog.js';

export const ICON_ARROW_BACK = 'M19 12H5m7 7-7-7 7-7';
export const ICON_CLOUD_OFF =
  'M22.61 16.95A5 5 0 0 0 18 10h-1.26a8 8 0 0 0-7.05-6M5 5a8 8 0 0 0 4 15h9a5 5 0 0 0 1.7-.3M1 1l22 22';
export const ICON_DOWNLOAD = 'M4 17v3h16v-3M7 10l5 5 5-5m-5 5V3';
export const ICON_LEADERBOARD = 'M18 20V10M12 20V4M6 20v-6';
export const ICON_ROTATE_RIGHT = 'M21 12a9 9 0 1 1-3-6.7L21 8m0-5v5h-5';
export const ICON_WARNING =
  'M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0M12 9v4m0 4h.01';

const DAILY_BENCHMARK_CACHE_PREFIX = 'footy_daily_bench_v1_';
const DAILY_BENCHMARK_CACHE_TTL_MS = 5 * 60 * 1000;
const DAILY_BENCHMARK_TIMEOUT_MS = 4500;
const DAILY_BENCHMARK_MIN_SAMPLE = 20;
const DAILY_BENCHMARK_PARTICIPANT_KEY = 'fa_oc_participant_id';
const PARTICIPANT_ID_PATTERN = /^[a-zA-Z0-9_-]{6,64}$/;
let fallbackSessionParticipantId = '';

function getBenchmarkParticipantId(explicitParticipantId) {
  if (typeof explicitParticipantId === 'string') {
    const trimmed = explicitParticipantId.trim();
    if (PARTICIPANT_ID_PATTERN.test(trimmed)) return trimmed;
  }
  try {
    if (typeof localStorage !== 'undefined' && localStorage?.getItem) {
      const existing = localStorage.getItem(DAILY_BENCHMARK_PARTICIPANT_KEY);
      if (existing && PARTICIPANT_ID_PATTERN.test(existing)) return existing;
    }
  } catch (_) {}
  if (fallbackSessionParticipantId) {
    return fallbackSessionParticipantId;
  }
  const generated =
    'p_' +
    (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 10) + Date.now().toString(36));
  fallbackSessionParticipantId = generated;
  try {
    if (typeof localStorage !== 'undefined' && localStorage?.setItem) {
      localStorage.setItem(DAILY_BENCHMARK_PARTICIPANT_KEY, generated);
    }
  } catch (_) {}
  return generated;
}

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

  const participantId = getBenchmarkParticipantId(opts.participantId);
  const url = `${FEEDBACK_WEBHOOK_URL}?action=get_daily_benchmarks&gameId=${encodeURIComponent(gid)}&puzzleNum=${encodeURIComponent(String(pNum))}&participantId=${encodeURIComponent(participantId)}`;
  const timeoutMs =
    Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : DAILY_BENCHMARK_TIMEOUT_MS;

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
        locale: getLocale(),
      });
    } catch (_) {}
  };

  return fetchGasJson(url, { method: 'GET', timeoutMs, maxRetries: 0 }).then((res) => {
    if (!res.ok) {
      trackBenchErr(res.code || 'network_error');
      return null;
    }
    const data = res.data;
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
  });
}

export function renderCommunityBenchmarkHtml(benchmark, opts = {}) {
  if (!benchmark || typeof benchmark !== 'object') return '';
  const puzzleNum = Number(benchmark.puzzleNum) || Number(opts.puzzleNum) || 0;

  const communityTitle = uiT('b_t', "Today's Community");

  if (!benchmark.ready) {
    const minSample = Number(benchmark.minSample) || DAILY_BENCHMARK_MIN_SAMPLE;
    const shortHeader = `${communityTitle} · #${puzzleNum}`;
    const lowMsg = uiT(
      'b_ls',
      { min: minSample },
      `Community stats unlock after ${minSample} daily plays.`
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
  const playersLabel = uiT('b_p', { count: sampleCount }, `${sampleCount} players`);
  const headerText = `${communityTitle} · ${puzzleLabel} (${playersLabel})`;
  const winRateLabel = uiT('b_wr', 'Community Win Rate');
  const avgScoreLabel = uiT('b_as', 'Avg Score');
  const rankLabel = uiT('b_rk', 'Your Rank');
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
  fetchGasJson(`${FEEDBACK_WEBHOOK_URL}?action=giphy_search&q=${encodeURIComponent(q)}`, {
    method: 'GET',
    timeoutMs: 8000,
  }).then((res) => {
    if (!res.ok) {
      console.warn('Giphy:', res.message || res.code);
      callback(null);
      return;
    }
    const u = typeof res.data?.gifUrl === 'string' ? res.data.gifUrl.trim() : '';
    callback(/^https?:\/\//i.test(u) ? u : null);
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

export function computeArcadeStreakFromRecords(records, referenceDate, opts) {
  const dates = new Set();
  for (const data of records) collectPlayedDatesFromRecord(data, dates);
  const repaired = opts?.repairedDates;
  if (Array.isArray(repaired) || repaired instanceof Set) {
    for (const d of repaired) {
      if (typeof d === 'string' && UTC_DATE_RE.test(d)) dates.add(d);
    }
  }
  const frozen = new Set();
  const rawFrozen = opts?.frozenDates;
  if (Array.isArray(rawFrozen) || rawFrozen instanceof Set) {
    for (const d of rawFrozen) {
      if (typeof d === 'string' && UTC_DATE_RE.test(d) && !dates.has(d)) frozen.add(d);
    }
  }
  const today =
    typeof referenceDate === 'string' && UTC_DATE_RE.test(referenceDate)
      ? referenceDate
      : todayStr();
  const yesterday = shiftLazyUtcDateStr(today, -1);
  let cursor = dates.has(today)
    ? today
    : dates.has(yesterday)
      ? yesterday
      : frozen.has(yesterday)
        ? yesterday
        : null;
  let streak = 0;
  while (cursor) {
    if (dates.has(cursor)) {
      streak++;
      cursor = shiftLazyUtcDateStr(cursor, -1);
    } else if (frozen.has(cursor)) {
      cursor = shiftLazyUtcDateStr(cursor, -1);
    } else {
      break;
    }
  }
  return streak;
}

export const DAILY_LEADERBOARD_NICKNAME_KEY = 'fa_daily_lb_nickname';
export const DAILY_LEADERBOARD_SYNC_QUEUE_KEY = 'fa_daily_lb_sync_queue_v1';
const DAILY_LEADERBOARD_SYNC_QUEUE_TTL_DAYS = 7;
const DAILY_LEADERBOARD_SYNC_QUEUE_TTL_MS = DAILY_LEADERBOARD_SYNC_QUEUE_TTL_DAYS * 86400000;

function _sanitizeQueuedLeaderboardEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const gameId = String(entry.gameId || '')
    .trim()
    .toLowerCase();
  const score = Number(entry.score);
  if (!gameId || !Number.isFinite(score)) return null;
  const item = { gameId, score };
  const maxScore = Number(entry.maxScore);
  if (Number.isFinite(maxScore) && maxScore > 0) item.maxScore = maxScore;
  if (typeof entry.won === 'boolean') item.won = entry.won;
  return item;
}

function _mergeQueuedLeaderboardEntries(existing, incoming) {
  const byGame = new Map();
  const addList = (list) => {
    if (!Array.isArray(list)) return;
    for (const raw of list) {
      const clean = _sanitizeQueuedLeaderboardEntry(raw);
      if (clean) byGame.set(clean.gameId, clean);
    }
  };
  addList(existing);
  addList(incoming);
  return Array.from(byGame.values());
}

function _isPendingQueueRecordFresh(utcDate, record, today, nowMs) {
  if (!UTC_DATE_RE.test(utcDate) || !record || typeof record !== 'object') return false;
  const dayDiff = computeUtcDayDiff(utcDate, today);
  if (dayDiff === null || dayDiff > DAILY_LEADERBOARD_SYNC_QUEUE_TTL_DAYS || dayDiff < -1) {
    return false;
  }
  const queuedAt = Number(record.queuedAt);
  if (Number.isFinite(queuedAt) && nowMs - queuedAt > DAILY_LEADERBOARD_SYNC_QUEUE_TTL_MS) {
    return false;
  }
  return true;
}

function _writePendingDailyLeaderboardQueue(queue) {
  try {
    if (typeof localStorage === 'undefined') return false;
    const keys = Object.keys(queue || {});
    if (!keys.length) {
      localStorage.removeItem(DAILY_LEADERBOARD_SYNC_QUEUE_KEY);
    } else {
      localStorage.setItem(DAILY_LEADERBOARD_SYNC_QUEUE_KEY, JSON.stringify(queue));
    }
    return true;
  } catch (_) {
    return false;
  }
}

export function getPendingDailyLeaderboardSync(utcDate) {
  let raw;
  try {
    if (typeof localStorage === 'undefined') return utcDate ? null : {};
    raw = localStorage.getItem(DAILY_LEADERBOARD_SYNC_QUEUE_KEY);
  } catch (_) {
    return utcDate ? null : {};
  }
  if (!raw) return utcDate ? null : {};
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (_) {
    _writePendingDailyLeaderboardQueue({});
    return utcDate ? null : {};
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    _writePendingDailyLeaderboardQueue({});
    return utcDate ? null : {};
  }
  const today = todayStr();
  const nowMs = Date.now();
  const fresh = {};
  let dirty = false;
  for (const [dateKey, rec] of Object.entries(parsed)) {
    if (!_isPendingQueueRecordFresh(dateKey, rec, today, nowMs)) {
      dirty = true;
      continue;
    }
    const cleanNick = sanitizeLeaderboardNickname(rec.nickname);
    const entries = _mergeQueuedLeaderboardEntries([], rec.entries);
    fresh[dateKey] = {
      utcDate: dateKey,
      nickname: cleanNick,
      entries,
      queuedAt: Number.isFinite(Number(rec.queuedAt)) ? Number(rec.queuedAt) : nowMs,
      ...(typeof rec.reason === 'string' && rec.reason ? { reason: rec.reason } : {}),
    };
  }
  if (dirty) _writePendingDailyLeaderboardQueue(fresh);
  if (typeof utcDate === 'string' && utcDate) {
    return fresh[utcDate] || null;
  }
  return fresh;
}

export function hasPendingDailyLeaderboardSync(utcDate) {
  try {
    if (typeof utcDate === 'string' && utcDate) {
      return Boolean(getPendingDailyLeaderboardSync(utcDate));
    }
    return Object.keys(getPendingDailyLeaderboardSync()).length > 0;
  } catch (_) {
    return false;
  }
}

export function enqueuePendingDailyLeaderboardSync(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const utcDate =
    typeof payload.utcDate === 'string' && UTC_DATE_RE.test(payload.utcDate)
      ? payload.utcDate
      : todayStr();
  const nickname = sanitizeLeaderboardNickname(
    payload.nickname !== undefined ? payload.nickname : getDailyLeaderboardNickname()
  );
  if (nickname.length < 2) return null;

  const incomingEntries = [];
  if (Array.isArray(payload.entries)) {
    incomingEntries.push(...payload.entries);
  }
  if (payload.gameId && payload.score !== undefined && payload.score !== null) {
    incomingEntries.push({
      gameId: payload.gameId,
      score: payload.score,
      maxScore: payload.maxScore,
      won: payload.won,
    });
  }

  const queue = getPendingDailyLeaderboardSync();
  const existing = queue[utcDate];
  const mergedEntries = _mergeQueuedLeaderboardEntries(existing?.entries, incomingEntries);
  const queuedAt = Number.isFinite(Number(payload.queuedAt))
    ? Number(payload.queuedAt)
    : Date.now();
  const record = {
    utcDate,
    nickname,
    entries: mergedEntries,
    queuedAt,
    ...(typeof payload.reason === 'string' && payload.reason
      ? { reason: payload.reason }
      : existing?.reason
        ? { reason: existing.reason }
        : {}),
  };
  queue[utcDate] = record;
  return _writePendingDailyLeaderboardQueue(queue) ? record : null;
}

export function clearPendingDailyLeaderboardSync(utcDate) {
  if (typeof utcDate === 'string' && utcDate) {
    const queue = getPendingDailyLeaderboardSync();
    if (!(utcDate in queue)) return;
    delete queue[utcDate];
    _writePendingDailyLeaderboardQueue(queue);
    return;
  }
  _writePendingDailyLeaderboardQueue({});
}

export function sanitizeLeaderboardNickname(raw) {
  if (raw === undefined || raw === null) return '';
  return (
    String(raw)
      .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '')
      .replace(/<[^>]*>/g, '')
      // eslint-disable-next-line no-control-regex
      .replace(/[<>"'`\u0000-\u001F\u007F]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 16)
      .trim()
  );
}

export function getDailyLeaderboardNickname() {
  try {
    const raw = localStorage.getItem(DAILY_LEADERBOARD_NICKNAME_KEY);
    const clean = sanitizeLeaderboardNickname(raw);
    return clean.length >= 2 ? clean : '';
  } catch (_) {
    return '';
  }
}

export function trLeaderboard(key, fallbackEn, fallbackEs, vars, lang, fallbackPt) {
  const resolvedLang = getLocale(lang);
  const fallback =
    resolvedLang === 'pt'
      ? fallbackPt || fallbackEn
      : resolvedLang === 'es'
        ? fallbackEs
        : fallbackEn;
  let text =
    typeof FootyI18n !== 'undefined' && typeof FootyI18n.tr === 'function'
      ? FootyI18n.tr(key, fallback, vars, resolvedLang)
      : uiT(key, fallback);
  if (vars && typeof vars === 'object') {
    Object.entries(vars).forEach(([k, v]) => {
      text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
    });
  }
  return text;
}

export function renderPostGameLeaderboardPendingView(container, savedNick, opts = {}) {
  const options = typeof opts === 'string' ? { lang: opts } : opts || {};
  const resolvedLang = getLocale(options.lang);
  const state =
    options.state === 'syncing' || options.state === 'failed' ? options.state : 'offline';
  const isSyncing = state === 'syncing';

  let titleText;
  let subText;
  if (isSyncing) {
    titleText = trLeaderboard(
      'lb_post_game_syncing',
      'Syncing to Daily Leaderboard as {name}...',
      'Sincronizando en la clasificación como {name}...',
      { name: savedNick },
      resolvedLang,
      'Sincronizando na Classificação Diária como {name}...'
    );
    subText = trLeaderboard(
      'lb_post_game_syncing_sub',
      'Updating today’s standings...',
      'Actualizando la clasificación de hoy...',
      null,
      resolvedLang,
      'Atualizando a classificação de hoje...'
    );
  } else if (state === 'failed') {
    titleText = trLeaderboard(
      'lb_post_game_sync_pending',
      'Saved locally as {name}',
      'Guardado localmente como {name}',
      { name: savedNick },
      resolvedLang,
      'Salvo localmente como {name}'
    );
    subText = trLeaderboard(
      'lb_post_game_sync_pending_sub',
      'Could not sync right now — will retry automatically.',
      'No se pudo sincronizar ahora — se reintentará automáticamente.',
      null,
      resolvedLang,
      'Não foi possível sincronizar agora — tentaremos novamente automaticamente.'
    );
  } else {
    titleText = trLeaderboard(
      'lb_post_game_saved_offline',
      'Saved offline as {name}',
      'Guardado sin conexión como {name}',
      { name: savedNick },
      resolvedLang,
      'Salvo offline como {name}'
    );
    subText = trLeaderboard(
      'lb_post_game_saved_offline_sub',
      'Will sync to Daily Leaderboard when online.',
      'Se sincronizará con la Clasificación Diaria al volver a conectarte.',
      null,
      resolvedLang,
      'Será sincronizado na Classificação Diária quando você estiver online.'
    );
  }

  const retryLabel = trLeaderboard(
    'lb_retry_btn',
    'Retry',
    'Reintentar',
    null,
    resolvedLang,
    'Tentar novamente'
  );
  const iconSvg = faIconSvg(isSyncing ? ICON_ROTATE_RIGHT : ICON_CLOUD_OFF, 20);
  const retryHtml = isSyncing
    ? ''
    : `<button type="button" class="fa-modal-lb-retry-btn">${escapeStatsHtml(retryLabel)}</button>`;

  container.className = isSyncing
    ? 'fa-modal-lb-card is-pending is-syncing'
    : 'fa-modal-lb-card is-pending';
  container.setAttribute?.('data-lb-sync-state', state);
  container.innerHTML =
    `<div class="fa-modal-lb-pending-row" role="status"${isSyncing ? ' aria-busy="true"' : ''}>` +
    `<div class="fa-modal-lb-pending-info">` +
    `<span class="fa-modal-lb-pending-icon" aria-hidden="true">${iconSvg}</span>` +
    `<div class="fa-modal-lb-pending-copy">` +
    `<p class="fa-modal-lb-pending-title">${escapeStatsHtml(titleText)}</p>` +
    `<p class="fa-modal-lb-pending-sub">${escapeStatsHtml(subText)}</p>` +
    `</div>` +
    `</div>` +
    `${retryHtml}` +
    `</div>`;

  const retryBtn = container.querySelector?.('.fa-modal-lb-retry-btn') || null;
  if (retryBtn && typeof options.onRetry === 'function') {
    retryBtn.addEventListener?.('click', () => options.onRetry());
  }
  return { retryBtn, state };
}

export function renderPostGameLeaderboardSyncedView(container, savedNick, lang) {
  const resolvedLang = getLocale(lang);
  const homeHref = `${getLocalePrefix(resolvedLang)}/#fa-daily-leaderboard-section`;
  const syncedText = trLeaderboard(
    'lb_post_game_synced',
    'Synced to Daily Leaderboard as {name}',
    'Sincronizado en la clasificación como {name}',
    { name: savedNick },
    resolvedLang,
    'Sincronizado na Classificação Diária como {name}'
  );
  const viewLabel = trLeaderboard(
    'lb_post_game_view',
    'View Standings',
    'Ver Clasificación',
    null,
    resolvedLang,
    'Ver Classificação'
  );
  container.className = 'fa-modal-lb-card is-synced';
  container.innerHTML = `<div class="fa-modal-lb-synced-row"><span class="fa-modal-lb-synced-text">${escapeStatsHtml(syncedText)}</span><a href="${homeHref}" class="fa-modal-lb-link">${escapeStatsHtml(viewLabel)}</a></div>`;
  container.querySelector?.('.fa-modal-lb-link')?.addEventListener?.('click', () => {
    trackEvent('daily_leaderboard_cta_click', {
      entry_source: 'post_game_modal',
      surface: 'post_game_modal',
      locale: resolvedLang,
    });
  });
}

export function runPostGameLeaderboardOptedInSync(container, savedNick, opts = {}) {
  const lang = getLocale(opts.lang);
  const today = opts.utcDate || todayStr();
  const allowOfflineFetch = Boolean(opts.allowOfflineFetch);
  const pendingPayload = {
    utcDate: today,
    nickname: savedNick,
    gameId: opts.gameId,
    score: opts.score,
    maxScore: opts.maxScore,
    won: opts.won,
  };
  const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;

  const runSync = () => {
    const onlineNow = typeof navigator === 'undefined' || navigator.onLine !== false;
    const seq = (container._faLbSyncSeq = (container._faLbSyncSeq || 0) + 1);
    if (!onlineNow && !allowOfflineFetch) {
      enqueuePendingDailyLeaderboardSync({ ...pendingPayload, reason: 'offline' });
      renderPostGameLeaderboardPendingView(container, savedNick, {
        state: 'offline',
        lang,
        onRetry: runSync,
      });
      return Promise.resolve({ status: 'error', code: 'offline', retryable: true });
    }
    renderPostGameLeaderboardPendingView(container, savedNick, {
      state: 'syncing',
      lang,
    });
    const syncPayload = {
      lang,
      utcDate: today,
      gameId: opts.gameId,
      score: opts.score,
      maxScore: opts.maxScore,
      won: opts.won,
      entrySource: 'post_game_modal',
    };
    return Promise.resolve(
      typeof opts.syncScores === 'function' ? opts.syncScores(syncPayload) : undefined
    )
      .then((res) => {
        if (container._faLbSyncSeq !== seq) return res;
        if (res?.status === 'success') {
          clearPendingDailyLeaderboardSync(today);
          renderPostGameLeaderboardSyncedView(container, savedNick, lang);
        } else if (res?.status === 'skipped' && !hasPendingDailyLeaderboardSync(today)) {
          renderPostGameLeaderboardSyncedView(container, savedNick, lang);
        } else {
          const stillOffline =
            typeof navigator !== 'undefined' && navigator.onLine === false && !allowOfflineFetch;
          enqueuePendingDailyLeaderboardSync({
            ...pendingPayload,
            reason: res?.code || (stillOffline ? 'offline' : 'sync_failed'),
          });
          renderPostGameLeaderboardPendingView(container, savedNick, {
            state: stillOffline ? 'offline' : 'failed',
            lang,
            onRetry: runSync,
          });
        }
        return res;
      })
      .catch(() => {
        if (container._faLbSyncSeq !== seq) return;
        const stillOffline =
          typeof navigator !== 'undefined' && navigator.onLine === false && !allowOfflineFetch;
        enqueuePendingDailyLeaderboardSync({
          ...pendingPayload,
          reason: stillOffline ? 'offline' : 'network_error',
        });
        renderPostGameLeaderboardPendingView(container, savedNick, {
          state: stillOffline ? 'offline' : 'failed',
          lang,
          onRetry: runSync,
        });
      });
  };

  if (opts.isRestore) {
    if (hasPendingDailyLeaderboardSync(today)) {
      renderPostGameLeaderboardPendingView(container, savedNick, {
        state: isOnline ? 'failed' : 'offline',
        lang,
        onRetry: runSync,
      });
    } else {
      renderPostGameLeaderboardSyncedView(container, savedNick, lang);
    }
  } else if (!isOnline && !allowOfflineFetch) {
    enqueuePendingDailyLeaderboardSync({ ...pendingPayload, reason: 'offline' });
    renderPostGameLeaderboardPendingView(container, savedNick, {
      state: 'offline',
      lang,
      onRetry: runSync,
    });
  } else {
    return runSync();
  }
  return;
}

export function renderPostGameLeaderboardFormView(container, lang) {
  const resolvedLang = getLocale(lang);
  const title = trLeaderboard(
    'lb_post_game_title',
    'JOIN DAILY LEADERBOARD',
    'ÚNETE A LA CLASIFICACIÓN DIARIA',
    null,
    resolvedLang,
    'ENTRE NA CLASSIFICAÇÃO DIÁRIA'
  );
  const hint = trLeaderboard(
    'lb_join_inline_hint',
    'Opt in to post today’s normalized score to the global standings.',
    'Activa tu apodo para subir tu puntuación diaria al ranking global.',
    null,
    resolvedLang,
    'Ative seu apelido para enviar sua pontuação diária ao ranking global.'
  );
  const placeholder = trLeaderboard(
    'lb_nickname_placeholder',
    'Nickname (2–16 chars)',
    'Apodo (2–16 caracteres)',
    null,
    resolvedLang,
    'Apelido (2–16 caracteres)'
  );
  const btnLabel = trLeaderboard(
    'lb_save_sync_btn',
    'Save & Sync',
    'Guardar y Sincronizar',
    null,
    resolvedLang,
    'Salvar e Sincronizar'
  );
  const feedbackId = container.id ? `${container.id}-feedback` : 'fa-modal-lb-feedback';
  container.className = 'fa-modal-lb-card';
  container.innerHTML = `<div class="fa-modal-lb-header"><span class="fa-modal-lb-title">${escapeStatsHtml(title)}</span><p class="fa-modal-lb-hint">${escapeStatsHtml(hint)}</p></div><form class="fa-modal-lb-form" novalidate><input type="text" class="fa-lb-nick-input" maxlength="16" placeholder="${escapeStatsHtml(placeholder)}" aria-label="${escapeStatsHtml(placeholder)}" autocomplete="nickname" /><button type="submit" class="fa-lb-cta-btn fa-lb-cta-btn--sm">${escapeStatsHtml(btnLabel)}</button></form><p id="${escapeStatsHtml(feedbackId)}" class="fa-lb-nick-feedback hidden" role="status"></p>`;
  const form = container.querySelector('.fa-modal-lb-form');
  const input = container.querySelector('.fa-lb-nick-input');
  const btn = container.querySelector('button[type="submit"]');
  const fb = container.querySelector('.fa-lb-nick-feedback');
  if (fb && !fb.id) fb.id = feedbackId;
  return {
    form,
    input,
    btn,
    fb,
    feedbackId: fb?.id || feedbackId,
  };
}

export function bindPostGameLeaderboardOptInForm(container, lang, onValidSubmit) {
  const resolvedLang = getLocale(lang);
  const { form, input, btn, fb, feedbackId } = renderPostGameLeaderboardFormView(
    container,
    resolvedLang
  );

  input?.addEventListener('input', () => {
    setFieldInvalid(input, feedbackId, false);
  });

  let submitting = false;
  form?.addEventListener('submit', (e) => {
    e.preventDefault();
    if (submitting) return;
    const clean = sanitizeLeaderboardNickname(input?.value || '');
    if (clean.length < 2) {
      trackEvent('daily_leaderboard_error', {
        entry_source: 'post_game_modal',
        surface: 'post_game_modal',
        method: 'manual_submit',
        reason: 'invalid_nickname',
        locale: resolvedLang,
      });
      if (fb) {
        fb.textContent = trLeaderboard(
          'lb_nickname_invalid',
          'Enter a nickname (2–16 characters).',
          'Introduce un apodo (2–16 caracteres).',
          null,
          resolvedLang
        );
        fb.classList.remove('hidden', 'is-ok');
        fb.classList.add('is-error');
      }
      setFieldInvalid(input, feedbackId, true);
      input?.focus?.();
      return;
    }

    setFieldInvalid(input, feedbackId, false);
    submitting = true;
    const origBtnText = btn?.textContent || '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = trLeaderboard(
        'lb_saving',
        'Syncing...',
        'Sincronizando...',
        null,
        resolvedLang
      );
    }
    if (fb) fb.classList.add('hidden');

    const submitUi = { btn, fb, input, feedbackId, origBtnText };
    return Promise.resolve(
      typeof onValidSubmit === 'function' ? onValidSubmit(clean, submitUi) : undefined
    ).finally(() => {
      submitting = false;
    });
  });

  return { form, input, btn, fb, feedbackId };
}
