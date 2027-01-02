// Shared Runtime Statistics Modal (#stats-btn & #stats-modal)
import '../css/lazy-tokens.css';
import '../css/modals.css';
import '../css/modal-shell.css';
import '../css/streak-risk-banner.css';
import '../css/stats-modal.css';
import {
  $id,
  $el,
  getLocale,
  getLocalePrefix,
  uiT,
  escapeStatsHtml,
  faIconSvg,
  formatSolveTime,
  todayStr,
  ICON_CLOSE,
} from './core.js';
import { fetchDailyBenchmark, renderCommunityBenchmarkHtml } from './lazy-utils.js';

const _STATS_ICON_ARROW_BACK = 'M19 12H5m7 7-7-7 7-7';
const _STATS_ICON_CHEVRON_LEFT = 'M15 18l-6-6 6-6';
const _STATS_ICON_CHEVRON_RIGHT = 'M9 18l6-6-6-6';
const _STATS_ICON_WRENCH =
  'M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z';
const _STATS_ICON_SNOWFLAKE = 'M12 2v20M2 12h20M4.93 4.93l14.14 14.14M19.07 4.93L4.93 19.07';
const _UTC_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const _LOBBY_VIEWS = ['overview', 'calendar', 'trophies'];
import { runtimeState } from './state.js';
import { utcDayDiff } from './date-utils.js';
import {
  GAMES_REGISTRY,
  PUZZLE_ARCHIVE_RETENTION_DAYS,
  getActiveDailyGameCount,
  getGamePuzzleNum,
} from './registry.js';
import { FootyAnnouncer } from './accessibility.js';
import { FootyDialog } from './dialog.js';
import { FootyStorage } from './storage.js';
import {
  computeArcadeStreakMetrics,
  resolveComebackCtaTarget,
  isStreakRiskDismissedToday,
  dismissStreakRiskBanner,
} from './arcade-streak.js';
import { getTrophyShelfData, getMilestoneIconSvg, shareMilestoneCard } from './milestones.js';

export {
  computeArcadeStreakMetrics,
  resolveComebackCtaTarget,
  isStreakRiskDismissedToday,
  dismissStreakRiskBanner,
} from './arcade-streak.js';
export {
  ensureMilestonesBackfilled,
  getTrophyShelfData,
  shareMilestoneCard,
} from './milestones.js';
import {
  enablePushReminders,
  formatLocalUtcResetTime,
  formatReminderDisplayTime,
  getPushSupportState,
  getReminderPrefs,
} from './reminders.js';
import { getActiveGameMetadata, trackEvent } from './analytics.js';
import { FootyDailyProgress } from './daily-progress.js';

// ────────────────────────────────────────────────────────
// Shared Runtime Statistics Modal (#stats-btn & #stats-modal)
// ────────────────────────────────────────────────────────
const CLUE_STATS_GAMES = new Set(['club_connect', 'played_with']);
const COMPLETED_STATUSES = new Set(['won', 'partial', 'loss']);
let stopStatsCountdownFn = null;
let statsBenchmarkSeq = 0;
let activeStatsGameId = null;
let lobbyModalState = null;

const statsT = uiT;
const statsTPlural = (key, count, params, fallback) =>
  typeof FootyI18n !== 'undefined' && FootyI18n.trPlural
    ? FootyI18n.trPlural(key, count, fallback, params)
    : statsT(Number(count) === 1 ? `${key}_one` : key, params, fallback);

function classifyStatsBucket(gameId, entry) {
  if (!entry || typeof entry !== 'object') return null;
  if (CLUE_STATS_GAMES.has(gameId)) {
    if (!entry.won || entry.outcome === 'loss') return 'missed';
    const rawScore = Number(entry.score);
    const maxS = Number(entry.maxScore) || 5;
    const clues = Number.isFinite(rawScore)
      ? Math.min(
          5,
          Math.max(1, Math.round(gameId === 'played_with' ? maxS + 1 - rawScore : rawScore))
        )
      : 5;
    return String(clues);
  }

  const score = Number(entry.score);
  const maxScore = Number(entry.maxScore);
  if (Number.isFinite(maxScore) && maxScore > 0) {
    if (!Number.isFinite(score) || score <= 0) return 'missed';
    const pct = (score / maxScore) * 100;
    if (pct >= 100) return '100%';
    if (pct >= 75) return '75-99%';
    if (pct >= 50) return '50-74%';
    return '1-49%';
  }
  return entry.won ? '100%' : 'missed';
}

function buildGameStatsData(gameId, stats, todayStatus) {
  const s = stats && typeof stats === 'object' ? stats : {};
  const played = Math.max(0, Math.floor(Number(s.played) || 0));
  const won = Math.max(0, Math.floor(Number(s.won) || 0));
  const winPct = played > 0 ? Math.min(100, Math.max(0, Math.round((won / played) * 100))) : 0;
  const streak = Math.max(0, Math.floor(Number(s.streak) || 0));
  const bestStreak = Math.max(0, Math.floor(Number(s.bestStreak) || 0));

  const isClueGame = CLUE_STATS_GAMES.has(gameId);
  const missedLabel = statsT('stats_missed', 'Missed');

  const bucketDefs = (
    isClueGame ? ['1', '2', '3', '4', '5'] : ['100%', '75-99%', '50-74%', '1-49%']
  )
    .map((key) => ({ key, label: key.replace('-', '–') }))
    .concat({ key: 'missed', label: missedLabel });

  const counts = Object.create(null);
  bucketDefs.forEach((b) => {
    counts[b.key] = 0;
  });

  const today = todayStr();
  const isArchivePath = /_(?:p|d)\d+\.html$/i.test(
    (typeof window !== 'undefined' && window.location?.pathname) || ''
  );
  const activeMeta = !isArchivePath ? getActiveGameMetadata?.() : null;
  const activePuzzleKey =
    activeMeta?.gameId === gameId && Number(activeMeta.puzzleNum) > 0
      ? String(Number(activeMeta.puzzleNum))
      : '';
  const history =
    s.history && typeof s.history === 'object' && !Array.isArray(s.history) ? s.history : {};
  const lk =
    s.lastPlayedDate === today && s.lastPuzzleNum !== null && s.lastPuzzleNum !== undefined
      ? String(s.lastPuzzleNum)
      : '';
  const isEntryObj = (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v));
  let todayResult =
    (lk && !lk.startsWith('bit_') && isEntryObj(history[lk]) && history[lk]) ||
    (activePuzzleKey &&
      !activePuzzleKey.startsWith('bit_') &&
      isEntryObj(history[activePuzzleKey]) &&
      history[activePuzzleKey]) ||
    null;
  let totalDistributed = 0;
  let bestTimeSec = null;
  let totalTimeSec = 0;
  let timedWins = 0;
  Object.keys(history).forEach((k) => {
    if (typeof k === 'string' && k.startsWith('bit_')) return;
    const entry = history[k];
    if (!isEntryObj(entry)) return;
    if (!todayResult && entry.date === today) todayResult = entry;
    const bucket = classifyStatsBucket(gameId, entry);
    if (bucket && Object.prototype.hasOwnProperty.call(counts, bucket)) {
      counts[bucket]++;
      totalDistributed++;
    }
    if (entry.won === true || entry.outcome === 'win') {
      const t = Number(entry.solveTimeSec);
      if (Number.isFinite(t) && t > 0) {
        const sec = Math.round(t);
        if (bestTimeSec === null || sec < bestTimeSec) bestTimeSec = sec;
        totalTimeSec += sec;
        timedWins++;
      }
    }
  });
  const hasPlayedToday = s.lastPlayedDate === today || Boolean(todayResult);
  const todayBucket = todayResult ? classifyStatsBucket(gameId, todayResult) : null;
  const avgTimeSec = timedWins > 0 ? Math.round(totalTimeSec / timedWins) : null;

  let maxCount = 0;
  bucketDefs.forEach((b) => {
    if (counts[b.key] > maxCount) maxCount = counts[b.key];
  });

  const distribution = bucketDefs.map((b) => ({
    key: b.key,
    label: b.label,
    count: counts[b.key],
    pct:
      maxCount > 0 && counts[b.key] > 0
        ? Math.max(14, Math.round((counts[b.key] / maxCount) * 100))
        : 0,
    isToday: todayBucket === b.key,
  }));

  return {
    gameId,
    played,
    won,
    winPct,
    streak,
    bestStreak,
    isClueGame,
    hasPlayedToday,
    todayResult,
    todayStatus,
    todayBucket,
    totalDistributed,
    lastPuzzleNum: s.lastPuzzleNum ?? null,
    bestTimeSec,
    avgTimeSec,
    timedWins,
    distribution,
  };
}

export function computeGameStatsData(gameId, storageOpts) {
  const { todayStatus, stats } = new FootyStorage(gameId, storageOpts).getLobbyState();
  return buildGameStatsData(gameId, stats, todayStatus);
}

export function computeLobbyStatsData(referenceDate) {
  const lang = getLocale();
  let totalPlayed = 0;
  let totalWon = 0;
  let bestGameStreak = 0;
  let playedTodayCount = 0;
  const rawRecords = [];

  const games = GAMES_REGISTRY.map((regEntry) => {
    const { todayStatus, stats } = new FootyStorage(regEntry.id, {
      dailyOnly: true,
    }).getLobbyState();
    rawRecords.push(stats);
    const data = buildGameStatsData(regEntry.id, stats, todayStatus);
    totalPlayed += data.played;
    totalWon += data.won;
    if (data.bestStreak > bestGameStreak) bestGameStreak = data.bestStreak;
    const status = data.todayStatus?.status || 'unplayed';
    if (COMPLETED_STATUSES.has(status)) playedTodayCount++;

    return {
      id: regEntry.id,
      name: statsT(regEntry.nameKey, regEntry.defaultName),
      icon: regEntry.icon || 'sports_soccer',
      color: regEntry.color || '#0ea5e9',
      href: FootyDailyProgress.resolveGameUrl(regEntry, { context: 'hub', lang }),
      status,
      data,
    };
  });

  const winPct =
    totalPlayed > 0 ? Math.min(100, Math.max(0, Math.round((totalWon / totalPlayed) * 100))) : 0;
  const streakMetrics = computeArcadeStreakMetrics(rawRecords, referenceDate);
  const arcadeStreak = streakMetrics.currentArcadeStreak;
  const bestArcadeStreak = streakMetrics.bestArcadeStreak;
  const comebackStatus = streakMetrics.comebackStatus || 'none';
  const recoverableStreak = streakMetrics.recoverableStreak || 0;
  const missedDate = streakMetrics.missedDate || null;
  const isRecoverable = Boolean(streakMetrics.isRecoverable);
  const isRepairAvailable = comebackStatus === 'repair_available' && recoverableStreak > 0;
  const displayArcadeStreak = isRepairAvailable
    ? recoverableStreak
    : arcadeStreak > 0
      ? arcadeStreak
      : recoverableStreak;
  const isStreakAtRisk = Boolean(streakMetrics.isAtRisk) && playedTodayCount === 0;
  const streakRiskTier = isStreakAtRisk ? streakMetrics.riskTier || 'at_risk' : 'none';
  const recordsByGameId = {};
  games.forEach((g, idx) => {
    recordsByGameId[g.id] = rawRecords[idx];
  });
  const comebackCta =
    comebackStatus !== 'none' && (playedTodayCount === 0 || isRepairAvailable)
      ? resolveComebackCtaTarget(comebackStatus, {
          lang,
          referenceDate,
          games,
          recordsByGameId,
        })
      : null;

  const todayDate = _UTC_DATE_RE.test(String(referenceDate || ''))
    ? String(referenceDate)
    : todayStr();

  const activityByDate = {};
  const activitySeen = {};
  const normalizeHistoryOutcome = (entry) => {
    if (entry.won === true || entry.outcome === 'win' || entry.outcome === 'won') return 'won';
    if (entry.outcome === 'partial') return 'partial';
    return 'loss';
  };
  const recordDateActivity = (dateStr, gameId, outcome, isBit) => {
    if (!_UTC_DATE_RE.test(String(dateStr || ''))) return;
    if (!activityByDate[dateStr]) {
      activityByDate[dateStr] = [];
      activitySeen[dateStr] = Object.create(null);
    }
    const existing = activitySeen[dateStr][gameId];
    if (existing) {
      if (existing.isBit && !isBit) {
        existing.item.outcome = outcome;
        existing.isBit = false;
      }
      return;
    }
    const item = { gameId, outcome };
    activityByDate[dateStr].push(item);
    activitySeen[dateStr][gameId] = { item, isBit: Boolean(isBit) };
  };

  games.forEach((g, idx) => {
    const rec = rawRecords[idx];
    const history =
      rec?.history && typeof rec.history === 'object' && !Array.isArray(rec.history)
        ? rec.history
        : null;
    if (history) {
      Object.keys(history).forEach((k) => {
        const entry = history[k];
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return;
        const isBit = typeof k === 'string' && k.startsWith('bit_');
        recordDateActivity(entry.date, g.id, normalizeHistoryOutcome(entry), isBit);
      });
    }
    if (COMPLETED_STATUSES.has(g.status)) {
      recordDateActivity(todayDate, g.id, g.status, false);
    }
  });

  return {
    totalPlayed,
    totalWon,
    winPct,
    arcadeStreak,
    currentArcadeStreak: arcadeStreak,
    displayArcadeStreak,
    bestArcadeStreak,
    streakFreezes: streakMetrics.freezes,
    maxStreakFreezes: streakMetrics.maxFreezes,
    playedDates: Array.isArray(streakMetrics.playedDates) ? streakMetrics.playedDates : [],
    frozenDates: Array.isArray(streakMetrics.frozenDates) ? streakMetrics.frozenDates : [],
    repairedDates: Array.isArray(streakMetrics.repairedDates) ? streakMetrics.repairedDates : [],
    activityByDate,
    todayDate,
    isStreakAtRisk,
    streakRiskTier,
    comebackStatus,
    recoverableStreak,
    missedDate,
    isRecoverable,
    comebackCta,
    bestGameStreak,
    playedTodayCount,
    totalGames: games.length,
    games,
  };
}

const formatTimeUntilNextUtcDay = () => FootyDailyProgress.formatUtcCountdown();
const statsSvg = (sz, sw, d) => faIconSvg(d, sz, '', '', sw);

function stopStatsCountdown() {
  if (typeof stopStatsCountdownFn === 'function') {
    try {
      stopStatsCountdownFn();
    } catch (_) {}
    stopStatsCountdownFn = null;
  }
}

export function closeStatsModal() {
  statsBenchmarkSeq += 1;
  stopStatsCountdown();
  lobbyModalState = null;
  const modal = $id('stats-modal');
  if (!modal) return;
  modal.classList.add('hidden');
  FootyDialog.close(modal);
}

function resolveStatsGameId(explicitGameId) {
  if (explicitGameId) return explicitGameId;
  for (const id of [
    getActiveGameMetadata()?.gameId,
    typeof window !== 'undefined' && typeof window.GAME_ID === 'string' && window.GAME_ID,
  ]) {
    if (id && (id === 'lobby' || GAMES_REGISTRY.some((g) => g.id === id))) return id;
  }
  return null;
}

function ensureStatsModalContainer() {
  let modal = $id('stats-modal');
  if (!modal) {
    modal = $el('div');
    modal.id = 'stats-modal';
    modal.className = 'fa-dialog-backdrop hidden';
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeStatsModal();
    });
    document.body.appendChild(modal);
  }
  return modal;
}

function renderDistributionBarsHtml(data, emptyStateText, idPrefix = 'stats') {
  if (data.totalDistributed === 0) {
    return `<p class="fa-stats-empty" id="${idPrefix}-empty-state">${escapeStatsHtml(emptyStateText)}</p>`;
  }
  return `<div class="fa-stats-bars" id="${idPrefix}-distribution-bars">${data.distribution
    .map((row) => {
      const widthStyle = row.count > 0 ? `width: ${row.pct}%` : 'width: 10%';
      const labelCls = row.isToday ? 'fa-stats-bar-label is-today' : 'fa-stats-bar-label';
      const barCls = row.isToday
        ? 'fa-stats-bar-fill is-today'
        : row.count === 0
          ? 'fa-stats-bar-fill is-zero'
          : 'fa-stats-bar-fill';
      return `<div class="fa-stats-bar-row" data-bucket="${escapeStatsHtml(row.key)}"><span class="${labelCls}">${escapeStatsHtml(row.label)}</span><div class="fa-stats-bar-track"><div class="${barCls}" style="${widthStyle}">${row.count}</div></div></div>`;
    })
    .join('')}</div>`;
}

const _stPick = (lang, en, es, pt) => (lang === 'pt' ? pt : lang === 'es' ? es : en);

function renderSpeedRowHtml(data, lang, idPrefix = 'stats') {
  const bestTimeLabel = statsT(
    'stats_best_time',
    _stPick(lang, 'Best Time', 'Mejor Tiempo', 'Melhor Tempo')
  );
  const avgTimeLabel = statsT(
    'stats_avg_time',
    _stPick(lang, 'Avg Time', 'Tiempo Medio', 'Tempo Médio')
  );
  const bestTimeText = data.bestTimeSec ? formatSolveTime(data.bestTimeSec) : '--';
  const avgTimeText = data.avgTimeSec ? formatSolveTime(data.avgTimeSec) : '--';
  const stopwatchIcon = statsSvg(
    16,
    2.2,
    'M12 5a8 8 0 1 0 0 16 8 8 0 0 0 0-16m0 4v4l2.5 1.5M9.5 3h5M12 3v2'
  );
  const extraCls = idPrefix === 'stats-lobby' ? ' fa-lobby-speed-row' : '';
  return (
    `<div class="fa-stats-speed-row${extraCls}" id="${idPrefix}-speed-row" role="group" aria-label="${escapeStatsHtml(bestTimeLabel)} / ${escapeStatsHtml(avgTimeLabel)}">` +
    `<div class="fa-stats-speed-col"><div class="fa-stats-speed-val-wrap"><span class="fa-stats-speed-icon">${stopwatchIcon}</span><span id="${idPrefix}-val-besttime" class="font-headline fa-stats-speed-val is-accent">${escapeStatsHtml(bestTimeText)}</span></div><span class="fa-stats-metric-label">${escapeStatsHtml(bestTimeLabel)}</span></div>` +
    `<div class="fa-stats-speed-col"><span id="${idPrefix}-val-avgtime" class="font-headline fa-stats-speed-val">${escapeStatsHtml(avgTimeText)}</span><span class="fa-stats-metric-label">${escapeStatsHtml(avgTimeLabel)}</span></div>` +
    `</div>`
  );
}

function getLobbyStatusMeta(status, lang) {
  if (status === 'won') {
    return {
      label: _stPick(lang, 'Won', 'Ganado', 'Vencido'),
      cls: 'fa-status-badge-won',
    };
  }
  if (status === 'partial') {
    return {
      label: _stPick(lang, 'Partial', 'Parcial', 'Parcial'),
      cls: 'fa-status-badge-partial',
    };
  }
  if (status === 'loss') {
    return {
      label: statsT('stats_missed', 'Missed'),
      cls: 'fa-status-badge-loss',
    };
  }
  if (status === 'in_progress') {
    return {
      label: statsT('pf_in_progress', 'In Progress'),
      cls: 'fa-status-badge-in-progress',
    };
  }
  return {
    label: _stPick(lang, 'Unplayed', 'Sin jugar', 'Não jogado'),
    cls: 'fa-lobby-status-unplayed',
  };
}

function renderLobbyDetailHtml(lobbyData, selectedGameId, lang) {
  const backLabel = statsT('all_games', 'All Games');
  const playNowLabel = _stPick(lang, 'Play', 'Jugar', 'Jogar');

  if (!selectedGameId && lobbyData.totalPlayed === 0) {
    const emptyTitle = _stPick(
      lang,
      'No puzzles completed yet',
      'Aún no has completado puzzles',
      'Nenhum desafio concluído ainda'
    );
    const emptyDesc = _stPick(
      lang,
      'Play any daily challenge to track your win rates, streaks, and score distributions.',
      'Juega cualquier reto diario para seguir tus victorias, rachas y puntuaciones.',
      'Jogue qualquer desafio diário para acompanhar vitórias, sequências e pontuações.'
    );
    const startFirstLabel = _stPick(
      lang,
      'Start First Challenge',
      'Jugar Primer Reto',
      'Jogar Primeiro Desafio'
    );
    const firstGame = lobbyData.games[0];
    return (
      `<div class="fa-lobby-stats-empty-panel" id="stats-lobby-empty-state">` +
      `<div class="fa-lobby-stats-empty-icon"><span class="material-symbols-outlined" aria-hidden="true">emoji_events</span></div>` +
      `<h3 id="stats-lobby-detail-title" class="font-headline fa-lobby-stats-empty-title">${escapeStatsHtml(emptyTitle)}</h3>` +
      `<p class="fa-lobby-stats-empty-desc">${escapeStatsHtml(emptyDesc)}</p>` +
      (firstGame
        ? `<a href="${escapeStatsHtml(firstGame.href)}" class="font-headline fa-stats-share-btn fa-lobby-stats-cta" id="stats-lobby-start-btn" data-lobby-cta-game="${escapeStatsHtml(firstGame.id)}" data-lobby-cta-surface="empty_state"><span>${escapeStatsHtml(startFirstLabel)}</span><span aria-hidden="true">→</span></a>`
        : '') +
      `</div>`
    );
  }

  const game =
    lobbyData.games.find((g) => g.id === selectedGameId) ||
    lobbyData.games.find((g) => g.data.played > 0) ||
    lobbyData.games[0];
  if (!game) return '';

  const d = game.data;
  const statusMeta = getLobbyStatusMeta(game.status, lang);
  const todayPrefix = _stPick(lang, 'Today', 'Hoy', 'Hoje');
  const playedLabel = statsT('played', 'Played');
  const winPctLabel = statsT('win_pct', 'Win %');
  const streakLabel = statsT('streak', 'Streak');
  const bestShortLabel = _stPick(lang, 'Best', 'Mejor', 'Melhor');
  const distTitle = statsT(
    d.isClueGame ? 'stats_clue_distribution' : 'stats_score_distribution',
    d.isClueGame ? 'Clue Distribution' : 'Score Distribution'
  );
  const emptyStateText = statsT(
    'stats_empty_state',
    "Complete today's puzzle to see your score distribution."
  );

  let todayDetailText = `${todayPrefix}: ${statusMeta.label}`;
  if (game.status === 'won' && d.todayBucket && d.todayBucket !== 'missed') {
    const suffix = d.isClueGame ? `${d.todayBucket}/5` : d.todayBucket;
    todayDetailText = `${todayPrefix}: ${statusMeta.label} (${suffix})`;
  }

  const playActionHtml =
    game.status === 'unplayed' || game.status === 'in_progress'
      ? `<a href="${escapeStatsHtml(game.href)}" class="fa-lobby-detail-play-btn" data-lobby-cta-game="${escapeStatsHtml(game.id)}" data-lobby-cta-surface="detail">${escapeStatsHtml(playNowLabel)} <span aria-hidden="true">→</span></a>`
      : '';
  const detailNavCls = playActionHtml
    ? 'fa-lobby-detail-nav has-play-action'
    : 'fa-lobby-detail-nav';

  return (
    `<div class="fa-lobby-detail-inner" data-detail-game="${escapeStatsHtml(game.id)}">` +
    `<div class="${detailNavCls}">` +
    `<button id="stats-lobby-back-btn" type="button" class="fa-lobby-back-btn">${statsSvg(15, 2.2, _STATS_ICON_ARROW_BACK)}<span>${escapeStatsHtml(backLabel)}</span></button>` +
    playActionHtml +
    `</div>` +
    `<div class="fa-lobby-detail-head">` +
    `<span class="fa-lobby-game-icon fa-lobby-game-icon--lg" style="--fa-row-color: ${escapeStatsHtml(game.color)}"><span class="material-symbols-outlined" aria-hidden="true">${escapeStatsHtml(game.icon)}</span></span>` +
    `<div class="fa-lobby-detail-titles">` +
    `<h3 id="stats-lobby-detail-title" class="font-headline fa-lobby-detail-title">${escapeStatsHtml(game.name)}</h3>` +
    `<span class="fa-lobby-detail-status ${statusMeta.cls}">${escapeStatsHtml(todayDetailText)}</span>` +
    `</div></div>` +
    `<div class="fa-lobby-mini-grid" role="group" aria-label="${escapeStatsHtml(game.name)}">` +
    `<div class="fa-lobby-mini-card"><span class="font-headline fa-lobby-mini-val">${d.played}</span><span class="fa-lobby-mini-label">${escapeStatsHtml(playedLabel)}</span></div>` +
    `<div class="fa-lobby-mini-card"><span class="font-headline fa-lobby-mini-val">${d.winPct}%</span><span class="fa-lobby-mini-label">${escapeStatsHtml(winPctLabel)}</span></div>` +
    `<div class="fa-lobby-mini-card"><span class="font-headline fa-lobby-mini-val is-streak">${d.streak}</span><span class="fa-lobby-mini-label">${escapeStatsHtml(streakLabel)}</span></div>` +
    `<div class="fa-lobby-mini-card"><span class="font-headline fa-lobby-mini-val is-accent">${d.bestStreak}</span><span class="fa-lobby-mini-label">${escapeStatsHtml(bestShortLabel)}</span></div>` +
    `</div>` +
    renderSpeedRowHtml(d, lang, 'stats-lobby') +
    `<div class="fa-lobby-detail-dist">` +
    `<h4 class="fa-stats-dist-title">${escapeStatsHtml(distTitle)}</h4>` +
    renderDistributionBarsHtml(d, emptyStateText, 'stats-lobby') +
    `</div></div>`
  );
}

function renderTrophyShelfHtml(shelf) {
  const unlockedLabel = statsT('m_un', 'UNLOCKED');
  const shareLabel = statsT('share', 'Share');
  const shareAriaPrefix = statsT('m_sb', 'Share Badge');

  const cardsHtml = shelf.shelfCards
    .map((badge) => {
      const iconHtml = getMilestoneIconSvg(badge.icon, 22);
      const accentCls = badge.accent === 'amber' ? ' is-amber' : ' is-green';
      if (badge.unlocked) {
        const subText =
          badge.category === 'sweep' || badge.category === 'explorer'
            ? badge.criteria
            : badge.earnedLabel;
        return (
          `<article class="fa-trophy-card is-unlocked${accentCls}" data-badge-id="${escapeStatsHtml(badge.id)}">` +
          `<div class="fa-trophy-card-top">` +
          `<div class="fa-trophy-emblem${accentCls}">${iconHtml}</div>` +
          `<div class="fa-trophy-copy">` +
          `<h3 class="font-headline fa-trophy-title">${escapeStatsHtml(badge.title)}</h3>` +
          `<p class="fa-trophy-sub">${escapeStatsHtml(subText)}</p>` +
          `</div></div>` +
          `<div class="fa-trophy-card-foot">` +
          `<span class="fa-trophy-status${accentCls}">${escapeStatsHtml(unlockedLabel)}</span>` +
          `<button type="button" class="fa-trophy-share-btn" data-share-badge="${escapeStatsHtml(badge.id)}" aria-label="${escapeStatsHtml(`${shareAriaPrefix}: ${badge.title}`)}">${escapeStatsHtml(shareLabel)}</button>` +
          `</div></article>`
        );
      }
      return (
        `<article class="fa-trophy-card is-locked" data-badge-id="${escapeStatsHtml(badge.id)}">` +
        `<div class="fa-trophy-card-top">` +
        `<div class="fa-trophy-emblem is-locked">${iconHtml}</div>` +
        `<div class="fa-trophy-copy">` +
        `<h3 class="font-headline fa-trophy-title">${escapeStatsHtml(badge.title)}</h3>` +
        `<p class="fa-trophy-progress-text">${escapeStatsHtml(badge.progressLabel)}</p>` +
        `</div></div>` +
        `<div class="fa-trophy-card-foot is-progress">` +
        `<div class="fa-trophy-progress-track" role="progressbar" aria-label="${escapeStatsHtml(badge.title)}" aria-valuemin="0" aria-valuemax="${badge.target}" aria-valuenow="${badge.current}">` +
        `<div class="fa-trophy-progress-fill" style="width: ${badge.percent}%;"></div>` +
        `</div></div></article>`
      );
    })
    .join('');

  return `<div class="fa-trophy-grid" id="stats-trophy-grid">${cardsHtml}</div>`;
}

function getCalendarMonthBounds(lobbyData) {
  const todayDate = _UTC_DATE_RE.test(String(lobbyData?.todayDate || ''))
    ? String(lobbyData.todayDate)
    : todayStr();
  const tm = _UTC_DATE_RE.exec(todayDate);
  const maxYear = tm ? Number(tm[1]) : new Date().getUTCFullYear();
  const maxMonth = tm ? Number(tm[2]) - 1 : new Date().getUTCMonth();
  const maxTotal = maxYear * 12 + maxMonth;
  const twelveBackTotal = maxTotal - 12;

  let earliestDate = null;
  for (const list of [lobbyData?.playedDates, lobbyData?.frozenDates, lobbyData?.repairedDates]) {
    if (!Array.isArray(list)) continue;
    for (const d of list) {
      if (_UTC_DATE_RE.test(String(d || '')) && (!earliestDate || d < earliestDate)) {
        earliestDate = d;
      }
    }
  }
  let minTotal = twelveBackTotal;
  if (earliestDate) {
    const em = _UTC_DATE_RE.exec(earliestDate);
    if (em) {
      const earliestTotal = Number(em[1]) * 12 + (Number(em[2]) - 1);
      minTotal = Math.min(earliestTotal, twelveBackTotal);
    }
  }
  return { todayDate, maxYear, maxMonth, maxTotal, minTotal };
}

function getCalendarDateState(lobbyData, dateStr, todayDate) {
  if (dateStr > todayDate) return 'future';
  if (Array.isArray(lobbyData?.repairedDates) && lobbyData.repairedDates.includes(dateStr)) {
    return 'repaired';
  }
  if (Array.isArray(lobbyData?.playedDates) && lobbyData.playedDates.includes(dateStr)) {
    return 'played';
  }
  if (Array.isArray(lobbyData?.frozenDates) && lobbyData.frozenDates.includes(dateStr)) {
    return 'frozen';
  }
  return 'missed';
}

function renderCalendarDayDetailHtml(lobbyData, dateStr, lang) {
  if (!dateStr || !_UTC_DATE_RE.test(String(dateStr))) return '';
  const bounds = getCalendarMonthBounds(lobbyData);
  const daysAgo = utcDayDiff(dateStr, bounds.todayDate);
  if (daysAgo === null || daysAgo < 0) return '';

  const state = getCalendarDateState(lobbyData, dateStr, bounds.todayDate);
  const isToday = daysAgo === 0;
  const inArchiveWindow = daysAgo <= PUZZLE_ARCHIVE_RETENTION_DAYS;
  const intlLocale = lang === 'es' ? 'es' : lang === 'pt' ? 'pt-BR' : 'en-US';
  const dm = _UTC_DATE_RE.exec(dateStr);
  let fullDateText = dateStr;
  if (dm) {
    try {
      fullDateText = new Intl.DateTimeFormat(intlLocale, {
        month: 'long',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(new Date(Date.UTC(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]))));
    } catch (_) {}
  }

  const statusLabels = {
    played: statsT('stats_cal_played', 'Played'),
    frozen: statsT('stats_cal_frozen', 'Frozen'),
    repaired: statsT('stats_cal_repaired', 'Repaired'),
    missed: statsT('stats_cal_missed', 'Missed'),
  };
  const todayLabel = statsT('stats_cal_today', 'Today');
  const badgeText = isToday ? `${todayLabel} · ${statusLabels[state]}` : statusLabels[state];

  const gamesById = Object.create(null);
  (Array.isArray(lobbyData?.games) ? lobbyData.games : []).forEach((g) => {
    gamesById[g.id] = g;
  });
  const resolveGameName = (id) => {
    if (gamesById[id]?.name) return gamesById[id].name;
    const reg = GAMES_REGISTRY.find((g) => g.id === id);
    return reg ? statsT(reg.nameKey, reg.defaultName) : id;
  };

  const entries = Array.isArray(lobbyData?.activityByDate?.[dateStr])
    ? lobbyData.activityByDate[dateStr]
    : [];
  const playedIds = new Set(entries.map((e) => e.gameId));

  let bodyHtml;
  if (entries.length > 0) {
    const heading = statsT(
      'stats_cal_detail_played_heading',
      _stPick(lang, 'Played on this day', 'Jugado este día', 'Jogado neste dia')
    );
    const chipsHtml = entries
      .map((entry) => {
        const meta = getLobbyStatusMeta(entry.outcome, lang);
        return (
          `<span class="fa-cal-detail-chip" data-cal-entry-game="${escapeStatsHtml(entry.gameId)}">` +
          `<span class="fa-cal-detail-chip-name">${escapeStatsHtml(resolveGameName(entry.gameId))}</span>` +
          `<span class="fa-cal-detail-chip-outcome ${meta.cls}">${escapeStatsHtml(meta.label)}</span>` +
          `</span>`
        );
      })
      .join('');
    bodyHtml =
      `<p class="fa-cal-detail-subheading">${escapeStatsHtml(heading)}</p>` +
      `<div class="fa-cal-detail-games">${chipsHtml}</div>`;
  } else {
    const noteText =
      daysAgo === 1 && lobbyData?.comebackStatus === 'repair_available'
        ? statsT(
            'stats_cal_detail_repair_note',
            _stPick(
              lang,
              'Complete 1 yesterday archive puzzle to restore your streak.',
              'Completa 1 puzzle del archivo de ayer para restaurar tu racha.',
              'Complete 1 desafio do arquivo de ontem para restaurar sua sequência.'
            )
          )
        : state === 'frozen'
          ? statsT(
              'stats_cal_detail_frozen_note',
              _stPick(
                lang,
                'A Streak Freeze protected your streak on this date.',
                'Un Escudo de Racha protegió tu racha en esta fecha.',
                'Um Escudo de Sequência protegeu sua sequência nesta data.'
              )
            )
          : state === 'repaired'
            ? statsT(
                'stats_cal_detail_repaired_note',
                _stPick(
                  lang,
                  'You repaired your streak on this date.',
                  'Reparaste tu racha en esta fecha.',
                  'Você reparou sua sequência nesta data.'
                )
              )
            : statsT(
                'stats_cal_detail_no_games',
                _stPick(
                  lang,
                  'No daily puzzles completed on this date.',
                  'No completaste retos diarios en esta fecha.',
                  'Nenhum desafio diário concluído nesta data.'
                )
              );
    bodyHtml = `<p class="fa-cal-detail-summary">${escapeStatsHtml(noteText)}</p>`;
  }

  const prefix = `${getLocalePrefix(lang)}/games/`;
  const actions = [];
  let repairGameId = null;

  if (daysAgo === 1 && lobbyData?.comebackStatus === 'repair_available') {
    const repairTarget =
      lobbyData.comebackCta?.kind === 'repair'
        ? lobbyData.comebackCta
        : resolveComebackCtaTarget('repair_available', {
            lang,
            referenceDate: bounds.todayDate,
            games: lobbyData.games,
          });
    if (repairTarget?.gameId && repairTarget?.href) {
      repairGameId = repairTarget.gameId;
      const repairLabel = statsT(
        'stats_cal_detail_repair_cta',
        _stPick(
          lang,
          "Repair Yesterday's Streak",
          'Reparar Racha de Ayer',
          'Reparar Sequência de Ontem'
        )
      );
      actions.push(
        `<a id="stats-cal-repair-cta" href="${escapeStatsHtml(repairTarget.href)}" class="fa-cal-detail-cta is-repair" data-cal-launch="repair" data-cal-launch-game="${escapeStatsHtml(repairTarget.gameId)}" data-cal-launch-date="${dateStr}">` +
          `<span aria-hidden="true">🛠️</span><span>${escapeStatsHtml(repairLabel)}</span></a>`
      );
    }
  }

  let archiveTargetGameId = repairGameId || null;
  if (isToday) {
    const playTodayLabel = statsT(
      'stats_cal_detail_play_today',
      _stPick(lang, 'Play Today', 'Jugar Hoy', 'Jogar Hoje')
    );
    const unplayedToday = (Array.isArray(lobbyData?.games) ? lobbyData.games : [])
      .filter((g) => !playedIds.has(g.id))
      .slice(0, 3);
    unplayedToday.forEach((g) => {
      if (!archiveTargetGameId) archiveTargetGameId = g.id;
      actions.push(
        `<a href="${escapeStatsHtml(g.href)}" class="fa-cal-detail-cta" data-cal-launch="daily" data-cal-launch-game="${escapeStatsHtml(g.id)}" data-cal-launch-date="${dateStr}" aria-label="${escapeStatsHtml(`${playTodayLabel}: ${g.name}`)}">` +
          `<span>${escapeStatsHtml(g.name)}</span><span aria-hidden="true">→</span></a>`
      );
    });
  } else if (inArchiveWindow) {
    const playArchiveLabel = statsT(
      'stats_cal_detail_play_archive',
      _stPick(lang, 'Play Archive', 'Jugar Archivo', 'Jogar Arquivo')
    );
    const maxLinks = repairGameId ? 2 : 3;
    let added = 0;
    for (const reg of GAMES_REGISTRY) {
      if (added >= maxLinks) break;
      if (playedIds.has(reg.id) || reg.id === repairGameId) continue;
      const puzzleNum = getGamePuzzleNum(reg, dateStr);
      if (!puzzleNum || puzzleNum < 1) continue;
      if (!archiveTargetGameId) archiveTargetGameId = reg.id;
      const gameName = resolveGameName(reg.id);
      const href = `${prefix}${reg.id}_p${puzzleNum}.html`;
      actions.push(
        `<a href="${escapeStatsHtml(href)}" class="fa-cal-detail-cta" data-cal-launch="archive" data-cal-launch-game="${escapeStatsHtml(reg.id)}" data-cal-launch-date="${dateStr}" data-cal-launch-pnum="${puzzleNum}" aria-label="${escapeStatsHtml(`${playArchiveLabel}: ${gameName} #${puzzleNum}`)}">` +
          `<span>${escapeStatsHtml(gameName)} #${puzzleNum}</span><span aria-hidden="true">→</span></a>`
      );
      added++;
    }
  }

  if (
    inArchiveWindow &&
    typeof window !== 'undefined' &&
    typeof window.FootyUI?.openArchiveBrowser === 'function'
  ) {
    const browseLabel = statsT(
      'stats_cal_detail_browse_archive',
      _stPick(lang, 'Open 90-Day Archive', 'Abrir Archivo de 90 días', 'Abrir Arquivo de 90 dias')
    );
    const fallbackGameId =
      archiveTargetGameId ||
      GAMES_REGISTRY.find((g) => getGamePuzzleNum(g, dateStr) >= 1)?.id ||
      'top_transfers';
    actions.push(
      `<button type="button" id="stats-cal-browse-archive-btn" class="fa-cal-detail-archive-btn" data-cal-archive-date="${dateStr}" data-cal-archive-game="${escapeStatsHtml(fallbackGameId)}">${escapeStatsHtml(browseLabel)}</button>`
    );
  }

  const actionsHtml = actions.length
    ? `<div class="fa-cal-detail-actions">${actions.join('')}</div>`
    : '';

  return (
    `<div class="fa-cal-detail-card" data-cal-detail-date="${dateStr}" data-cal-detail-state="${state}">` +
    `<div class="fa-cal-detail-header">` +
    `<h4 class="font-headline fa-cal-detail-date">${escapeStatsHtml(fullDateText)}</h4>` +
    `<span class="fa-cal-detail-badge is-${state}">${escapeStatsHtml(badgeText)}</span>` +
    `</div>` +
    bodyHtml +
    actionsHtml +
    `</div>`
  );
}

function renderStreakCalendarHtml(lobbyData, year, monthIndex, lang, selectedDate = null) {
  const bounds = getCalendarMonthBounds(lobbyData);
  const rawTotal = year * 12 + monthIndex;
  const currentTotal = Math.max(bounds.minTotal, Math.min(bounds.maxTotal, rawTotal));
  const viewYear = Math.floor(currentTotal / 12);
  const viewMonth = currentTotal - viewYear * 12;
  const canPrev = currentTotal > bounds.minTotal;
  const canNext = currentTotal < bounds.maxTotal;
  const intlLocale = lang === 'es' ? 'es' : lang === 'pt' ? 'pt-BR' : 'en-US';

  const prevAria = statsT('stats_cal_prev', 'Previous month');
  const nextAria = statsT('stats_cal_next', 'Next month');
  const statusLabels = {
    played: statsT('stats_cal_played', 'Played'),
    frozen: statsT('stats_cal_frozen', 'Frozen'),
    repaired: statsT('stats_cal_repaired', 'Repaired'),
    missed: statsT('stats_cal_missed', 'Missed'),
    future: statsT('stats_cal_future', 'Upcoming'),
  };
  const todayLabel = statsT('stats_cal_today', 'Today');
  const emptyMonthLabel = statsT('stats_cal_empty', 'No streak activity recorded this month yet.');

  let monthTitle = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}`;
  try {
    monthTitle = new Intl.DateTimeFormat(intlLocale, {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(viewYear, viewMonth, 1)));
  } catch (_) {}

  let weekdayFmt = null;
  let fullDateFmt = null;
  try {
    weekdayFmt = new Intl.DateTimeFormat(intlLocale, { weekday: 'short', timeZone: 'UTC' });
    fullDateFmt = new Intl.DateTimeFormat(intlLocale, {
      month: 'long',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    });
  } catch (_) {}

  const fallbackWeekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const weekdaysHtml = Array.from({ length: 7 }, (_, i) => {
    const rawLabel = weekdayFmt
      ? weekdayFmt.format(new Date(Date.UTC(2024, 0, 1 + i))).replace(/\.$/, '')
      : fallbackWeekdays[i];
    return `<th scope="col" class="fa-cal-weekday">${escapeStatsHtml(rawLabel)}</th>`;
  }).join('');

  const playedSet = new Set(Array.isArray(lobbyData?.playedDates) ? lobbyData.playedDates : []);
  const frozenSet = new Set(Array.isArray(lobbyData?.frozenDates) ? lobbyData.frozenDates : []);
  const repairedSet = new Set(
    Array.isArray(lobbyData?.repairedDates) ? lobbyData.repairedDates : []
  );

  const firstDow = (new Date(Date.UTC(viewYear, viewMonth, 1)).getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(viewYear, viewMonth + 1, 0)).getUTCDate();
  const mm = String(viewMonth + 1).padStart(2, '0');

  let playedCount = 0;
  let frozenCount = 0;
  let repairedCount = 0;
  const cells = [];

  for (let i = 0; i < firstDow; i++) {
    cells.push('<td class="fa-cal-pad" aria-hidden="true"></td>');
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const dd = String(day).padStart(2, '0');
    const dateStr = `${viewYear}-${mm}-${dd}`;
    const isToday = dateStr === bounds.todayDate;
    let state;
    if (dateStr > bounds.todayDate) {
      state = 'future';
    } else if (repairedSet.has(dateStr)) {
      state = 'repaired';
      repairedCount++;
    } else if (playedSet.has(dateStr)) {
      state = 'played';
      playedCount++;
    } else if (frozenSet.has(dateStr)) {
      state = 'frozen';
      frozenCount++;
    } else {
      state = 'missed';
    }

    const fullDateText = fullDateFmt
      ? fullDateFmt.format(new Date(Date.UTC(viewYear, viewMonth, day)))
      : dateStr;
    const statusText = statusLabels[state];
    const ariaLabel = isToday
      ? `${fullDateText}, ${todayLabel}, ${statusText}`
      : `${fullDateText}, ${statusText}`;
    const iconHtml =
      state === 'repaired'
        ? `<span class="fa-cal-cell-icon" aria-hidden="true">${statsSvg(10, 2.4, _STATS_ICON_WRENCH)}</span>`
        : state === 'frozen'
          ? `<span class="fa-cal-cell-icon" aria-hidden="true">${statsSvg(10, 2.4, _STATS_ICON_SNOWFLAKE)}</span>`
          : '';

    const daysAgo = utcDayDiff(dateStr, bounds.todayDate);
    const inArchiveWindow =
      daysAgo !== null && daysAgo >= 0 && daysAgo <= PUZZLE_ARCHIVE_RETENTION_DAYS;
    const hasRecordedActivity =
      state === 'played' ||
      state === 'repaired' ||
      state === 'frozen' ||
      Boolean(lobbyData?.activityByDate?.[dateStr]?.length);
    const isInteractive = state !== 'future' && (inArchiveWindow || hasRecordedActivity);
    const isSelected = isInteractive && selectedDate === dateStr;

    if (isInteractive) {
      cells.push(
        `<td class="fa-cal-td" data-cal-date="${dateStr}" data-cal-state="${state}"${isToday ? ' data-cal-today="true"' : ''}>` +
          `<button type="button" class="fa-cal-cell is-${state}${isToday ? ' is-today' : ''}${isSelected ? ' is-selected' : ''} is-interactive" data-cal-date="${dateStr}" data-cal-state="${state}" aria-pressed="${isSelected ? 'true' : 'false'}" aria-label="${escapeStatsHtml(ariaLabel)}" title="${escapeStatsHtml(ariaLabel)}">` +
          `<span class="fa-cal-day-num" aria-hidden="true">${day}</span>${iconHtml}</button></td>`
      );
    } else {
      cells.push(
        `<td class="fa-cal-td" data-cal-date="${dateStr}" data-cal-state="${state}"${isToday ? ' data-cal-today="true"' : ''} aria-label="${escapeStatsHtml(ariaLabel)}" title="${escapeStatsHtml(ariaLabel)}">` +
          `<div class="fa-cal-cell is-${state}${isToday ? ' is-today' : ''}">` +
          `<span class="fa-cal-day-num" aria-hidden="true">${day}</span>${iconHtml}</div></td>`
      );
    }
  }

  const trailingPads = (7 - (cells.length % 7)) % 7;
  for (let i = 0; i < trailingPads; i++) {
    cells.push('<td class="fa-cal-pad" aria-hidden="true"></td>');
  }

  const rowsHtml = [];
  for (let i = 0; i < cells.length; i += 7) {
    rowsHtml.push(`<tr>${cells.slice(i, i + 7).join('')}</tr>`);
  }

  const hasMonthActivity = playedCount > 0 || frozenCount > 0 || repairedCount > 0;
  const emptyHtml = !hasMonthActivity
    ? `<p id="stats-cal-empty" class="fa-cal-empty">${escapeStatsHtml(emptyMonthLabel)}</p>`
    : '';
  const detailHtml = selectedDate ? renderCalendarDayDetailHtml(lobbyData, selectedDate, lang) : '';

  return (
    `<div class="fa-cal-header">` +
    `<div class="fa-cal-nav">` +
    `<button id="stats-cal-prev" type="button" class="fa-cal-nav-btn" aria-label="${escapeStatsHtml(prevAria)}"${canPrev ? '' : ' disabled'}>${statsSvg(16, 2.2, _STATS_ICON_CHEVRON_LEFT)}</button>` +
    `<h3 id="stats-cal-month-title" class="font-headline fa-cal-month-title" data-cal-year="${viewYear}" data-cal-month="${viewMonth}">${escapeStatsHtml(monthTitle)}</h3>` +
    `<button id="stats-cal-next" type="button" class="fa-cal-nav-btn" aria-label="${escapeStatsHtml(nextAria)}"${canNext ? '' : ' disabled'}>${statsSvg(16, 2.2, _STATS_ICON_CHEVRON_RIGHT)}</button>` +
    `</div>` +
    `<div class="fa-cal-summary" id="stats-cal-summary">` +
    `<span class="fa-cal-sum-item is-played">${playedCount} ${escapeStatsHtml(statusLabels.played)}</span>` +
    `<span class="fa-cal-sum-dot" aria-hidden="true">·</span>` +
    `<span class="fa-cal-sum-item is-frozen">${frozenCount} ${escapeStatsHtml(statusLabels.frozen)}</span>` +
    `<span class="fa-cal-sum-dot" aria-hidden="true">·</span>` +
    `<span class="fa-cal-sum-item is-repaired">${repairedCount} ${escapeStatsHtml(statusLabels.repaired)}</span>` +
    `</div></div>` +
    `<div class="fa-cal-grid-wrap">` +
    `<table class="fa-cal-table" id="stats-cal-grid" aria-labelledby="stats-cal-month-title">` +
    `<thead><tr>${weekdaysHtml}</tr></thead>` +
    `<tbody>${rowsHtml.join('')}</tbody>` +
    `</table>` +
    emptyHtml +
    `<div id="stats-cal-day-detail" class="fa-cal-day-detail${detailHtml ? '' : ' is-empty'}" role="region" aria-label="${escapeStatsHtml(statsT('stats_cal_aria', 'Monthly Streak Calendar'))}">${detailHtml}</div>` +
    `</div>` +
    `<div class="fa-cal-legend" aria-label="${escapeStatsHtml(statsT('stats_cal_aria', 'Monthly Streak Calendar'))}">` +
    `<span class="fa-cal-legend-item"><span class="fa-cal-swatch is-played" aria-hidden="true"></span><span>${escapeStatsHtml(statusLabels.played)}</span></span>` +
    `<span class="fa-cal-legend-item"><span class="fa-cal-swatch is-frozen" aria-hidden="true">${statsSvg(9, 2.4, _STATS_ICON_SNOWFLAKE)}</span><span>${escapeStatsHtml(statusLabels.frozen)}</span></span>` +
    `<span class="fa-cal-legend-item"><span class="fa-cal-swatch is-repaired" aria-hidden="true">${statsSvg(9, 2.4, _STATS_ICON_WRENCH)}</span><span>${escapeStatsHtml(statusLabels.repaired)}</span></span>` +
    `<span class="fa-cal-legend-item"><span class="fa-cal-swatch is-missed" aria-hidden="true"></span><span>${escapeStatsHtml(statusLabels.missed)}</span></span>` +
    `<span class="fa-cal-legend-item"><span class="fa-cal-swatch is-played is-today" aria-hidden="true"></span><span>${escapeStatsHtml(todayLabel)}</span></span>` +
    `</div>`
  );
}

function openLobbyStatsModal(triggerEl, opts = {}) {
  const lang = getLocale();
  const lobbyData = computeLobbyStatsData(opts?.referenceDate);
  const trophyData = getTrophyShelfData({ lang });
  const chipVal = document.querySelector?.('#fa-hub-badges-chip .fa-badges-chip-count');
  if (chipVal) {
    chipVal.textContent = statsT('m_ch', `${trophyData.unlockedCount} Badges`, {
      count: trophyData.unlockedCount,
    });
  }
  const initialView =
    opts?.view === 'trophies' ? 'trophies' : opts?.view === 'calendar' ? 'calendar' : 'overview';
  const calBounds = getCalendarMonthBounds(lobbyData);
  const defaultSelectedId =
    lobbyData.totalPlayed > 0
      ? (lobbyData.games.find((g) => g.data.played > 0) || lobbyData.games[0])?.id || null
      : null;

  lobbyModalState = {
    lobbyData,
    trophyData,
    activeView: initialView,
    calendarYear: calBounds.maxYear,
    calendarMonth: calBounds.maxMonth,
    selectedCalDate: null,
    selectedGameId: defaultSelectedId,
    isDrillDown: false,
    lang,
  };

  const title = _stPick(lang, 'Arcade Statistics', 'Estadísticas Arcade', 'Estatísticas Arcade');
  const activeModeCount = getActiveDailyGameCount();
  const subtitle = _stPick(
    lang,
    `All ${activeModeCount} Daily Modes`,
    `Los ${activeModeCount} Modos Diarios`,
    `Todos os ${activeModeCount} Modos Diários`
  );
  const closeAria = statsT('stats_close_aria', 'Close statistics');
  const closeText = statsT('pwa_close_label', 'Close');
  const playedLabel = statsT('played', 'Played');
  const winPctLabel = statsT('win_pct', 'Win %');
  const streakLabel = statsT('streak', 'Streak');
  const arcadeStreakLabel = statsT('played_streak', 'Played Streak');
  const bestArcadeStreakLabel = statsT('best_played_streak', 'Best Played Streak');
  const bestGameStreakLabel = statsT('best_win_streak', 'Best Win Streak');
  const backupBtnLabel = statsT('stats_backup_btn', 'Backup / Restore');
  const detailFallbackLabel = statsT('stats_title', 'Game statistics');
  const playedShort = _stPick(lang, 'played', 'jug.', 'jog.');
  const bestShort = _stPick(lang, 'Best', 'Mejor', 'Melhor');
  const playNowLabel = _stPick(lang, 'Play', 'Jugar', 'Jogar');
  const nextPuzzleLabel = statsT('next_puzzle_in', 'Next puzzle in');

  const comebackStatus = lobbyData.comebackStatus || 'none';
  const isRepairComeback = comebackStatus === 'repair_available';
  const isFrostComeback = comebackStatus === 'freeze_ready' || comebackStatus === 'frozen_grace';
  const displayedArcadeStreak =
    isRepairComeback && lobbyData.recoverableStreak > 0
      ? lobbyData.recoverableStreak
      : lobbyData.displayArcadeStreak;
  const isComebackActive =
    comebackStatus !== 'none' &&
    (lobbyData.playedTodayCount === 0 || isRepairComeback) &&
    displayedArcadeStreak > 0;

  const comebackTagText = isRepairComeback
    ? statsT('streak_tag_repairable', 'Repairable')
    : comebackStatus === 'freeze_ready'
      ? statsT('streak_tag_freeze_ready', 'Freeze Ready')
      : comebackStatus === 'frozen_grace'
        ? statsT('streak_tag_frozen_grace', 'Protected')
        : '';
  const comebackTagHtml =
    isComebackActive && comebackTagText
      ? `<span class="fa-stats-comeback-tag fa-stats-comeback-tag--${isRepairComeback ? 'repair' : 'frost'}" id="stats-val-comeback-tag" data-comeback-status="${escapeStatsHtml(comebackStatus)}">${escapeStatsHtml(comebackTagText)}</span>`
      : '';

  const freezeBadgeHtml =
    lobbyData.streakFreezes > 0
      ? `<span class="fa-stats-freeze-pill" id="stats-val-freezes" title="${escapeStatsHtml(
          _stPick(
            lang,
            'Streak Freezes available',
            'Escudos de Racha disponibles',
            'Escudos de Sequência disponíveis'
          )
        )}">❄️ ${lobbyData.streakFreezes}/${lobbyData.maxStreakFreezes}</span>`
      : '';
  const streakMetricExtras = comebackTagHtml + freezeBadgeHtml;
  const streakValCls = isRepairComeback
    ? ' is-comeback-repair'
    : isFrostComeback
      ? ' is-comeback-frost'
      : '';

  const summaryHtml = [
    ['played', lobbyData.totalPlayed, playedLabel, '', ''],
    ['winpct', `${lobbyData.winPct}%`, winPctLabel, '', ''],
    ['arcadestreak', displayedArcadeStreak, arcadeStreakLabel, streakValCls, streakMetricExtras],
    ['bestarcadestreak', lobbyData.bestArcadeStreak, bestArcadeStreakLabel, ' is-accent', ''],
    ['bestgamestreak', lobbyData.bestGameStreak, bestGameStreakLabel, ' is-accent', ''],
  ]
    .map(
      ([k, v, lbl, x, extra]) =>
        `<div class="fa-stats-metric${x === ' is-accent' ? ' is-accent-col' : ''}"><span id="stats-val-${k}" class="font-headline fa-stats-metric-val${x}">${v}</span><span class="fa-stats-metric-label">${escapeStatsHtml(lbl)}</span>${extra}</div>`
    )
    .join('');

  const riskTier =
    lobbyData.streakRiskTier ||
    (lobbyData.isStreakAtRisk ? (lobbyData.arcadeStreak >= 2 ? 'at_risk' : 'day1_nudge') : 'none');
  const isDay1Nudge = !isComebackActive && riskTier === 'day1_nudge';
  const showBanner =
    (isComebackActive || lobbyData.isStreakAtRisk) && !isStreakRiskDismissedToday();
  const bannerVariant = isComebackActive ? comebackStatus : riskTier;
  const bannerStreak = isComebackActive ? displayedArcadeStreak : lobbyData.arcadeStreak;
  const bannerFreezes = Number.isFinite(lobbyData.streakFreezes) ? lobbyData.streakFreezes : 0;
  const resetInfo = showBanner ? formatLocalUtcResetTime({ lang }) : null;
  let riskBannerHtml = '';
  if (showBanner) {
    const todayKey = todayStr();
    const bannerViewKey = 'fa_streak_risk_banner_viewed_stats_modal';
    let alreadyViewedToday = false;
    try {
      if (typeof sessionStorage !== 'undefined') {
        alreadyViewedToday = sessionStorage.getItem(bannerViewKey) === todayKey;
        if (!alreadyViewedToday) sessionStorage.setItem(bannerViewKey, todayKey);
      }
    } catch (_) {}
    if (!alreadyViewedToday) {
      trackEvent('streak_risk_banner_view', {
        surface: 'stats_modal',
        reason: bannerVariant,
        arcade_streak: bannerStreak,
        streak_freezes_remaining: bannerFreezes,
        date_key: todayKey,
      });
    }
    const dismissAria = statsT('streak_risk_dismiss_aria', 'Dismiss streak alert');
    if (isComebackActive) {
      const count = displayedArcadeStreak;
      const variantCls = isRepairComeback
        ? 'fa-streak-risk-banner--repair'
        : 'fa-streak-risk-banner--frost';
      const iconText = isRepairComeback ? '🛠️' : '❄️';
      const bannerTitle = isRepairComeback
        ? statsTPlural(
            'streak_comeback_repair_title',
            count,
            { count },
            `Your ${count}-day Played Streak can be repaired!`
          )
        : statsTPlural(
            'streak_comeback_freeze_title',
            count,
            { count },
            `Your ${count}-day Played Streak is protected!`
          );
      const bannerDesc = isRepairComeback
        ? statsT(
            'streak_comeback_repair_desc',
            { resetTime: resetInfo.label },
            `Complete 1 yesterday archive puzzle before ${resetInfo.label} to restore your streak.`
          )
        : comebackStatus === 'frozen_grace'
          ? statsT(
              'streak_comeback_frozen_desc',
              { resetTime: resetInfo.label },
              `Yesterday is covered by a Streak Freeze. Complete 1 game today before ${resetInfo.label} to extend your streak.`
            )
          : statsT(
              'streak_comeback_freeze_desc',
              { resetTime: resetInfo.label },
              `Play 1 game today before ${resetInfo.label} to apply your Streak Freeze and keep it alive.`
            );
      const ctaLabel = isRepairComeback
        ? statsT('streak_comeback_repair_cta', "Repair Yesterday's Puzzle")
        : statsT('streak_comeback_play_cta', 'Play Today to Save');
      const ctaGameId = lobbyData.comebackCta?.gameId || 'top_transfers';
      const ctaHref =
        lobbyData.comebackCta?.href || `${getLocalePrefix(lang)}/games/top_transfers.html`;
      const ctaCls = isRepairComeback
        ? 'fa-streak-risk-cta fa-streak-risk-cta--repair'
        : 'fa-streak-risk-cta fa-streak-risk-cta--frost';

      riskBannerHtml =
        `<div id="stats-streak-risk-banner" class="fa-streak-risk-banner fa-streak-risk-banner--stats fa-streak-risk-banner--comeback ${variantCls}" data-comeback-status="${escapeStatsHtml(comebackStatus)}" role="status">` +
        `<div class="fa-streak-risk-header">` +
        `<div class="fa-streak-risk-copy"><strong class="fa-streak-risk-title"><span aria-hidden="true">${iconText}</span> ${escapeStatsHtml(bannerTitle)}</strong>` +
        `<span class="fa-streak-risk-desc">${escapeStatsHtml(bannerDesc)}</span></div>` +
        `<button type="button" id="stats-streak-risk-dismiss-btn" class="fa-streak-risk-dismiss" aria-label="${escapeStatsHtml(dismissAria)}">${statsSvg(16, 2.2, ICON_CLOSE)}</button>` +
        `</div>` +
        `<div class="fa-streak-risk-cta-row"><a id="stats-streak-comeback-cta" href="${escapeStatsHtml(ctaHref)}" class="${ctaCls}" data-comeback-action="${escapeStatsHtml(lobbyData.comebackCta?.kind || '')}" data-lobby-cta-game="${escapeStatsHtml(ctaGameId)}" data-lobby-cta-surface="streak_comeback_banner" data-banner-variant="${escapeStatsHtml(bannerVariant)}">${escapeStatsHtml(ctaLabel)}</a></div>` +
        `</div>`;
    } else {
      const riskIcon = isDay1Nudge ? '✨' : '🔥';
      const riskTitle = isDay1Nudge
        ? statsT('streak_day1_nudge_title', 'Make it a 2-day streak today!')
        : statsTPlural(
            'streak_risk_title',
            lobbyData.arcadeStreak,
            { count: lobbyData.arcadeStreak },
            `Your ${lobbyData.arcadeStreak}-day Played Streak is at risk!`
          );
      const riskDesc = isDay1Nudge
        ? statsT(
            'streak_day1_nudge_desc',
            { resetTime: resetInfo.label },
            `You started a 1-day streak yesterday. Complete 1 game before ${resetInfo.label} to reach Day 2.`
          )
        : statsT(
            'streak_risk_desc',
            { resetTime: resetInfo.label },
            `Complete 1 game today before ${resetInfo.label}.`
          );
      const riskFreezeNote =
        lobbyData.streakFreezes > 0
          ? ` · ❄️ ${statsT(
              'streak_risk_freeze_note',
              { count: lobbyData.streakFreezes },
              `${lobbyData.streakFreezes} freeze${lobbyData.streakFreezes > 1 ? 's' : ''} ready`
            )}`
          : '';
      const nextRiskGame =
        lobbyData.games.find((g) => g.status === 'unplayed') ||
        lobbyData.games.find((g) => g.status === 'in_progress') ||
        null;
      const playCtaLabel = nextRiskGame?.name
        ? statsT('streak_risk_play_cta', { game: nextRiskGame.name }, `Play ${nextRiskGame.name}`)
        : statsT('streak_risk_play_fallback', 'Play Next Game');
      const playCtaHtml =
        nextRiskGame && nextRiskGame.href
          ? `<a id="stats-streak-risk-play-btn" href="${escapeStatsHtml(nextRiskGame.href)}" class="fa-streak-risk-cta fa-streak-risk-play-cta" data-lobby-cta-game="${escapeStatsHtml(nextRiskGame.id)}" data-lobby-cta-surface="streak_risk_banner" data-banner-variant="${escapeStatsHtml(bannerVariant)}">${escapeStatsHtml(playCtaLabel)} <span aria-hidden="true">→</span></a>`
          : '';
      const remindCtaLabel = statsT('streak_risk_cta', 'Remind Me');
      const hasActiveReminder = Boolean(getReminderPrefs()?.addedAt);
      const statsRemindBtnHtml = hasActiveReminder
        ? ''
        : `<button type="button" id="stats-streak-risk-remind-btn" class="fa-streak-risk-cta fa-streak-risk-remind-cta">${escapeStatsHtml(remindCtaLabel)}</button>`;
      const riskModifierCls = isDay1Nudge ? ' fa-streak-risk-banner--day1' : '';
      riskBannerHtml =
        `<div id="stats-streak-risk-banner" class="fa-streak-risk-banner fa-streak-risk-banner--stats fa-streak-risk-banner--has-actions${riskModifierCls}" data-risk-tier="${escapeStatsHtml(riskTier)}" role="status">` +
        `<div class="fa-streak-risk-header">` +
        `<div class="fa-streak-risk-copy"><strong class="fa-streak-risk-title"><span aria-hidden="true">${riskIcon}</span> ${escapeStatsHtml(riskTitle)}</strong>` +
        `<span class="fa-streak-risk-desc">${escapeStatsHtml(riskDesc + riskFreezeNote)}</span></div>` +
        `<button type="button" id="stats-streak-risk-dismiss-btn" class="fa-streak-risk-dismiss" aria-label="${escapeStatsHtml(dismissAria)}">${statsSvg(16, 2.2, ICON_CLOSE)}</button>` +
        `</div>` +
        `<div class="fa-streak-risk-actions fa-streak-risk-actions--stats">` +
        playCtaHtml +
        statsRemindBtnHtml +
        `</div></div>`;
    }
  }

  const rowsHtml = lobbyData.games
    .map((game) => {
      const d = game.data;
      const isSelected = lobbyModalState.selectedGameId === game.id;
      const statusMeta = getLobbyStatusMeta(game.status, lang);
      const streakCls = d.streak > 0 ? 'fa-lobby-row-streak is-active' : 'fa-lobby-row-streak';
      const rightActionHtml =
        game.status === 'unplayed'
          ? `<a href="${escapeStatsHtml(game.href)}" class="fa-lobby-stats-play-link" data-lobby-cta-game="${escapeStatsHtml(game.id)}" data-lobby-cta-surface="row" aria-label="${escapeStatsHtml(`${playNowLabel} ${game.name}`)}">${escapeStatsHtml(playNowLabel)} <span aria-hidden="true">→</span></a>`
          : `<span class="fa-lobby-status-pill ${statusMeta.cls}">${escapeStatsHtml(statusMeta.label)}</span>`;

      return (
        `<div class="fa-lobby-stats-row${isSelected ? ' is-selected' : ''}" data-row-game="${escapeStatsHtml(game.id)}">` +
        `<button type="button" class="fa-lobby-stats-row-btn" data-lobby-game-id="${escapeStatsHtml(game.id)}" aria-pressed="${isSelected ? 'true' : 'false'}">` +
        `<span class="fa-lobby-game-icon" style="--fa-row-color: ${escapeStatsHtml(game.color)}"><span class="material-symbols-outlined" aria-hidden="true">${escapeStatsHtml(game.icon)}</span></span>` +
        `<span class="fa-lobby-row-info">` +
        `<span class="fa-lobby-row-name">${escapeStatsHtml(game.name)}</span>` +
        `<span class="fa-lobby-row-meta">${d.played} ${escapeStatsHtml(playedShort)} · ${d.winPct}% · ${escapeStatsHtml(bestShort)} ${d.bestStreak}</span>` +
        `</span>` +
        `<span class="${streakCls}"><span aria-hidden="true">🔥</span> <span class="fa-sr-only">${escapeStatsHtml(streakLabel)}: </span>${d.streak}</span>` +
        `</button>` +
        `<div class="fa-lobby-row-status">${rightActionHtml}</div>` +
        `</div>`
      );
    })
    .join('');

  const modal = ensureStatsModalContainer();
  const countdownInitial = formatTimeUntilNextUtcDay();

  const emptyCardCls = lobbyData.totalPlayed === 0 ? ' is-empty' : '';
  const initialDetailHtml = renderLobbyDetailHtml(lobbyData, lobbyModalState.selectedGameId, lang);
  const initialDetailNameAttr = initialDetailHtml.includes('id="stats-lobby-detail-title"')
    ? 'aria-labelledby="stats-lobby-detail-title"'
    : `aria-label="${escapeStatsHtml(detailFallbackLabel)}"`;
  const overviewTabLabel = statsT('m_ov', 'Overview');
  const calendarTabLabel = statsT('stats_tab_calendar', 'Calendar');
  const calendarAriaLabel = statsT('stats_cal_aria', 'Monthly Streak Calendar');
  const trophyTabLabel = statsT('m_tr', 'Trophy Shelf');
  const tabsAria = statsT('stats_title', 'Statistics');
  const badgesCountLabel = statsT(
    'm_ct',
    { unlocked: trophyData.unlockedCount, total: trophyData.totalCount },
    `${trophyData.unlockedCount} / ${trophyData.totalCount} Badges Unlocked`
  );
  const isOverviewInitial = initialView === 'overview';
  const isCalendarInitial = initialView === 'calendar';
  const isTrophyInitial = initialView === 'trophies';
  const calendarHtml = renderStreakCalendarHtml(
    lobbyData,
    lobbyModalState.calendarYear,
    lobbyModalState.calendarMonth,
    lang
  );
  const trophyShelfHtml = renderTrophyShelfHtml(trophyData);

  modal.innerHTML =
    `<section class="fa-modal-card fa-dialog-card fa-stats-card fa-stats-card--lobby${emptyCardCls}${isTrophyInitial ? ' is-trophy-view' : ''}${isCalendarInitial ? ' is-calendar-view' : ''}" data-stats-game="lobby" data-lobby-view="${initialView}">` +
    `<div class="fa-dialog-header fa-stats-header fa-lobby-stats-header"><div><h2 id="stats-modal-title" class="font-headline fa-dialog-title fa-stats-title">${escapeStatsHtml(title)}</h2>` +
    `<p class="fa-dialog-subtitle fa-stats-subtitle">${escapeStatsHtml(subtitle)}</p></div>` +
    `<div class="fa-lobby-header-controls">` +
    `<div class="fa-lobby-view-tabs" role="tablist" aria-label="${escapeStatsHtml(tabsAria)}">` +
    `<button id="stats-tab-overview" type="button" role="tab" aria-selected="${isOverviewInitial ? 'true' : 'false'}" aria-controls="stats-lobby-body" class="fa-lobby-view-tab${isOverviewInitial ? ' is-active' : ''}" data-lobby-tab="overview">${escapeStatsHtml(overviewTabLabel)}</button>` +
    `<button id="stats-tab-calendar" type="button" role="tab" aria-selected="${isCalendarInitial ? 'true' : 'false'}" aria-controls="stats-streak-calendar" class="fa-lobby-view-tab${isCalendarInitial ? ' is-active' : ''}" data-lobby-tab="calendar">${escapeStatsHtml(calendarTabLabel)}</button>` +
    `<button id="stats-tab-trophies" type="button" role="tab" aria-selected="${isTrophyInitial ? 'true' : 'false'}" aria-controls="stats-trophy-shelf" class="fa-lobby-view-tab${isTrophyInitial ? ' is-active' : ''}" data-lobby-tab="trophies">${escapeStatsHtml(trophyTabLabel)}</button>` +
    `</div>` +
    `<button id="stats-close-btn" type="button" class="fa-dialog-close-btn fa-stats-close-btn" aria-label="${escapeStatsHtml(closeAria)}">${statsSvg(20, 2, ICON_CLOSE)}</button></div></div>` +
    riskBannerHtml +
    `<div class="fa-stats-strip fa-lobby-stats-strip fa-lobby-stats-strip--5" role="group" aria-label="${escapeStatsHtml(title)}">${summaryHtml}` +
    `<div class="fa-lobby-badges-summary-row"><span id="stats-badges-count-pill" class="fa-lobby-badges-count-pill">${escapeStatsHtml(badgesCountLabel)}</span></div></div>` +
    `<div class="fa-lobby-stats-body${isOverviewInitial ? '' : ' hidden'}" id="stats-lobby-body" role="tabpanel" aria-labelledby="stats-tab-overview">` +
    `<div class="fa-lobby-stats-list" id="stats-lobby-list" role="region" aria-label="${escapeStatsHtml(subtitle)}">${rowsHtml}</div>` +
    `<div class="fa-lobby-stats-detail" id="stats-lobby-detail" role="region" ${initialDetailNameAttr}>${initialDetailHtml}</div>` +
    `</div>` +
    `<div class="fa-streak-calendar${isCalendarInitial ? '' : ' hidden'}" id="stats-streak-calendar" role="tabpanel" aria-labelledby="stats-tab-calendar" aria-label="${escapeStatsHtml(calendarAriaLabel)}">${calendarHtml}</div>` +
    `<div class="fa-trophy-shelf${isTrophyInitial ? '' : ' hidden'}" id="stats-trophy-shelf" role="tabpanel" aria-labelledby="stats-tab-trophies">${trophyShelfHtml}</div>` +
    `<footer class="fa-stats-footer fa-lobby-stats-footer" id="stats-modal-footer">` +
    `<div class="fa-lobby-countdown-wrap"><span class="fa-lobby-countdown-dot" aria-hidden="true"></span>` +
    `<span class="fa-lobby-countdown-text">${escapeStatsHtml(nextPuzzleLabel)} <strong class="fa-lobby-countdown-val" id="stats-countdown-timer">${countdownInitial}</strong></span></div>` +
    `<div class="fa-lobby-footer-actions">` +
    `<button id="stats-lobby-backup-btn" type="button" class="fa-lobby-backup-footer-btn">${escapeStatsHtml(backupBtnLabel)}</button>` +
    `<button id="stats-lobby-close-footer-btn" type="button" class="fa-lobby-close-footer-btn">${escapeStatsHtml(closeText)}</button>` +
    `</div></footer></section>`;

  const selectGame = (gameId) => {
    if (!lobbyModalState) return;
    lobbyModalState.selectedGameId = gameId;
    lobbyModalState.isDrillDown = true;

    const card = modal.querySelector('.fa-stats-card--lobby');
    card?.classList?.add('is-drilldown');

    const rows = modal.querySelectorAll?.('.fa-lobby-stats-row') || [];
    rows.forEach((row) => {
      const match = row.getAttribute?.('data-row-game') === gameId;
      row.classList?.toggle?.('is-selected', match);
      const btn = row.querySelector?.('.fa-lobby-stats-row-btn');
      btn?.setAttribute?.('aria-pressed', match ? 'true' : 'false');
    });

    const isMobileViewport =
      typeof window !== 'undefined' &&
      typeof window.innerWidth === 'number' &&
      window.innerWidth < 768;

    const detailEl = $id('stats-lobby-detail') || modal.querySelector?.('#stats-lobby-detail');
    if (detailEl) {
      const detailHtml = renderLobbyDetailHtml(lobbyData, gameId, lang);
      detailEl.innerHTML = detailHtml;
      if (detailHtml.includes('id="stats-lobby-detail-title"')) {
        detailEl.setAttribute?.('aria-labelledby', 'stats-lobby-detail-title');
        detailEl.removeAttribute?.('aria-label');
      } else {
        detailEl.removeAttribute?.('aria-labelledby');
        detailEl.setAttribute?.('aria-label', detailFallbackLabel);
      }
      const backBtn = detailEl.querySelector?.('#stats-lobby-back-btn');
      backBtn?.addEventListener?.('click', returnToOverview);
      if (isMobileViewport) {
        backBtn?.focus?.();
      }
    }

    if (!isMobileViewport) {
      const selectedGame = lobbyData.games.find((g) => g.id === gameId);
      if (selectedGame) {
        const d = selectedGame.data;
        const statusMeta = getLobbyStatusMeta(selectedGame.status, lang);
        const announcement = _stPick(
          lang,
          `${selectedGame.name} statistics: ${d.played} played, ${d.winPct}% win rate, ${statusMeta.label}`,
          `Estadísticas de ${selectedGame.name}: ${d.played} jugadas, ${d.winPct}% victoria, ${statusMeta.label}`,
          `Estatísticas de ${selectedGame.name}: ${d.played} jogadas, ${d.winPct}% vitórias, ${statusMeta.label}`
        );
        FootyAnnouncer.announce(announcement, 'polite');
      }
    }

    trackEvent('stats_modal_game_select', { game_id: 'lobby', to_game: gameId });
  };

  const returnToOverview = () => {
    if (!lobbyModalState) return;
    const prevId = lobbyModalState.selectedGameId;
    lobbyModalState.isDrillDown = false;
    const card = modal.querySelector('.fa-stats-card--lobby');
    card?.classList?.remove('is-drilldown');
    if (prevId) {
      const rowBtn = modal.querySelector?.(`button[data-lobby-game-id="${prevId}"]`);
      rowBtn?.focus?.();
    }
  };

  modal.querySelector('#stats-close-btn')?.addEventListener('click', closeStatsModal);
  modal.querySelector('#stats-lobby-close-footer-btn')?.addEventListener('click', closeStatsModal);
  modal.querySelector('#stats-lobby-back-btn')?.addEventListener('click', returnToOverview);
  modal.querySelector('#stats-streak-risk-dismiss-btn')?.addEventListener('click', () => {
    dismissStreakRiskBanner();
    trackEvent('streak_risk_banner_dismiss', {
      surface: 'stats_modal',
      reason: bannerVariant,
      arcade_streak: bannerStreak,
      streak_freezes_remaining: bannerFreezes,
      date_key: todayStr(),
    });
    modal.querySelector('#stats-streak-risk-banner')?.remove?.();
    $id('fa-streak-risk-banner')?.remove?.();
  });
  const statsRemindBtn = modal.querySelector('#stats-streak-risk-remind-btn');
  let statsRemindBusy = false;
  statsRemindBtn?.addEventListener('click', () => {
    if (statsRemindBusy) return;
    trackEvent('reminder_cta_click', {
      from_game: 'lobby',
      daily_completed: lobbyData.playedTodayCount,
      locale: lang,
      entry_source: 'stats_streak_risk_banner',
    });
    const openReminderSettingsFallback = () => {
      closeStatsModal();
      window.FootyUI?.openSettingsModal?.(statsRemindBtn, {
        focusSection: 'reminders',
        entrySource: 'stats_streak_risk_banner',
      });
    };
    const pushSupport = getPushSupportState({ allowRemoteVapidKey: true });
    if (!pushSupport.supported || pushSupport.permission === 'denied') {
      openReminderSettingsFallback();
      return;
    }
    const targetTime = getReminderPrefs().time;
    const prevLabel = statsRemindBtn.textContent;
    statsRemindBusy = true;
    statsRemindBtn.disabled = true;
    statsRemindBtn.setAttribute?.('aria-busy', 'true');
    statsRemindBtn.textContent = _stPick(lang, 'Enabling...', 'Activando...', 'Ativando...');

    Promise.resolve(
      enablePushReminders({
        time: targetTime,
        lang,
        entry_source: 'stats_streak_risk_banner',
      })
    )
      .then((res) => {
        if (res?.ok) {
          const savedTime = res?.prefs?.time || targetTime;
          const displayTime = formatReminderDisplayTime(savedTime, lang);
          const activeLabel = uiT(
            'rem_push_active_short',
            { time: savedTime },
            `Push · ${savedTime}`
          );
          statsRemindBtn.textContent = `✓ ${activeLabel}`;
          statsRemindBtn.classList?.add?.('is-active');
          statsRemindBtn.disabled = true;
          statsRemindBtn.setAttribute?.('aria-disabled', 'true');
          FootyAnnouncer.announce(
            _stPick(
              lang,
              `Daily reminder enabled for ${displayTime}.`,
              `Recordatorio diario activado a las ${displayTime}.`,
              `Lembrete diário ativado para ${displayTime}.`
            ),
            'polite'
          );
          for (const staleId of [
            'fa-hub-reminder-chip',
            'fa-streak-comeback-remind-btn',
            'fa-streak-risk-remind-btn',
            'fa-modal-reminder-btn',
            'fa-modal-reminder-card',
          ]) {
            $id(staleId)?.remove?.();
          }
          return;
        }
        statsRemindBtn.disabled = false;
        if (res?.reason === 'permission_dismissed') {
          statsRemindBtn.textContent = prevLabel;
          return;
        }
        if (
          res?.reason === 'permission_denied' ||
          res?.reason === 'unsupported' ||
          res?.reason === 'ios_not_standalone' ||
          res?.reason === 'unconfigured'
        ) {
          statsRemindBtn.textContent = prevLabel;
          openReminderSettingsFallback();
          return;
        }
        const retryLabel = uiT(
          'rem_push_retry',
          _stPick(lang, 'Retry', 'Reintentar', 'Tentar novamente')
        );
        statsRemindBtn.textContent = retryLabel;
        const errMsg = _stPick(
          lang,
          "Couldn't enable reminder. Tap to retry.",
          'No se pudo activar el recordatorio. Toca para reintentar.',
          'Não foi possível ativar o lembrete. Toque para tentar novamente.'
        );
        FootyAnnouncer.announce(errMsg, 'polite');
      })
      .catch(() => {
        statsRemindBtn.disabled = false;
        statsRemindBtn.textContent = uiT(
          'rem_push_retry',
          _stPick(lang, 'Retry', 'Reintentar', 'Tentar novamente')
        );
        FootyAnnouncer.announce(
          _stPick(
            lang,
            "Couldn't enable reminder. Tap to retry.",
            'No se pudo activar el recordatorio. Toca para reintentar.',
            'Não foi possível ativar o lembrete. Toque para tentar novamente.'
          ),
          'polite'
        );
      })
      .finally(() => {
        statsRemindBusy = false;
        statsRemindBtn.removeAttribute?.('aria-busy');
      });
  });
  const backupBtn = modal.querySelector('#stats-lobby-backup-btn');
  backupBtn?.addEventListener('click', () => {
    closeStatsModal();
    window.FootyUI?.openSettingsModal?.(backupBtn, { focusSection: 'backup' });
  });

  const listEl = $id('stats-lobby-list') || modal.querySelector?.('#stats-lobby-list');
  listEl?.addEventListener?.('click', (e) => {
    const btn = e?.target?.closest?.('button[data-lobby-game-id]');
    if (!btn) return;
    const gid = btn.getAttribute('data-lobby-game-id');
    if (gid) selectGame(gid);
  });

  const ctaDelegateEl =
    modal.querySelector?.('.fa-stats-card--lobby') ||
    $id('stats-lobby-body') ||
    modal.querySelector?.('#stats-lobby-body');
  ctaDelegateEl?.addEventListener?.('click', (e) => {
    const ctaLink = e?.target?.closest?.('a[data-lobby-cta-game]');
    if (!ctaLink) return;
    const toGame = ctaLink.getAttribute('data-lobby-cta-game');
    if (!toGame) return;
    const surface = ctaLink.getAttribute('data-lobby-cta-surface') || 'modal';
    const variant = ctaLink.getAttribute('data-banner-variant');
    trackEvent('stats_modal_game_click', {
      game_id: 'lobby',
      from_game: 'lobby',
      to_game: toGame,
      useBeacon: true,
      extraDetails: `surface: ${surface}`,
      ...(variant ? { reason: variant } : {}),
    });
  });

  const setCalendarMonth = (nextYear, nextMonth) => {
    if (!lobbyModalState) return;
    const bounds = getCalendarMonthBounds(lobbyModalState.lobbyData);
    const clamped = Math.max(bounds.minTotal, Math.min(bounds.maxTotal, nextYear * 12 + nextMonth));
    lobbyModalState.calendarYear = Math.floor(clamped / 12);
    lobbyModalState.calendarMonth = clamped - lobbyModalState.calendarYear * 12;
    lobbyModalState.selectedCalDate = null;
    const calPanel =
      $id('stats-streak-calendar') || modal.querySelector?.('#stats-streak-calendar');
    if (calPanel) {
      calPanel.innerHTML = renderStreakCalendarHtml(
        lobbyModalState.lobbyData,
        lobbyModalState.calendarYear,
        lobbyModalState.calendarMonth,
        lobbyModalState.lang,
        null
      );
    }
  };

  const selectCalendarDate = (dateStr) => {
    if (!lobbyModalState || !dateStr) return;
    const nextDate = lobbyModalState.selectedCalDate === dateStr ? null : dateStr;
    lobbyModalState.selectedCalDate = nextDate;
    const calPanel =
      $id('stats-streak-calendar') || modal.querySelector?.('#stats-streak-calendar');
    if (calPanel) {
      const dayBtns = calPanel.querySelectorAll?.('button.fa-cal-cell[data-cal-date]') || [];
      dayBtns.forEach((btn) => {
        const match = Boolean(nextDate && btn.getAttribute?.('data-cal-date') === nextDate);
        btn.classList?.toggle?.('is-selected', match);
        btn.setAttribute?.('aria-pressed', match ? 'true' : 'false');
      });
      const detailEl =
        calPanel.querySelector?.('#stats-cal-day-detail') || $id('stats-cal-day-detail');
      if (detailEl) {
        const detailHtml = nextDate
          ? renderCalendarDayDetailHtml(lobbyModalState.lobbyData, nextDate, lobbyModalState.lang)
          : '';
        detailEl.innerHTML = detailHtml;
        detailEl.classList?.toggle?.('is-empty', !detailHtml);
      } else {
        calPanel.innerHTML = renderStreakCalendarHtml(
          lobbyModalState.lobbyData,
          lobbyModalState.calendarYear,
          lobbyModalState.calendarMonth,
          lobbyModalState.lang,
          nextDate
        );
      }
    }
    if (nextDate) {
      const bounds = getCalendarMonthBounds(lobbyModalState.lobbyData);
      const dayState = getCalendarDateState(lobbyModalState.lobbyData, nextDate, bounds.todayDate);
      const daysAgo = utcDayDiff(nextDate, bounds.todayDate);
      const selectedBtn = calPanel?.querySelector?.(
        `button.fa-cal-cell[data-cal-date="${nextDate}"]`
      );
      const announcement = selectedBtn?.getAttribute?.('aria-label') || `${nextDate}, ${dayState}`;
      FootyAnnouncer.announce(announcement, 'polite');
      trackEvent('stats_calendar_day_select', {
        game_id: 'lobby',
        surface: 'streak_calendar',
        date_key: nextDate,
        target_status: dayState,
        ...(daysAgo !== null ? { days_ago: daysAgo } : {}),
      });
    }
  };

  const setLobbyView = (nextView) => {
    if (!lobbyModalState) return;
    const view =
      nextView === 'trophies' ? 'trophies' : nextView === 'calendar' ? 'calendar' : 'overview';
    lobbyModalState.activeView = view;
    const card = modal.querySelector('.fa-stats-card--lobby');
    card?.setAttribute?.('data-lobby-view', view);
    card?.classList?.toggle?.('is-trophy-view', view === 'trophies');
    card?.classList?.toggle?.('is-calendar-view', view === 'calendar');
    const overviewBtn = modal.querySelector('#stats-tab-overview');
    const calendarBtn = modal.querySelector('#stats-tab-calendar');
    const trophyBtn = modal.querySelector('#stats-tab-trophies');
    overviewBtn?.classList?.toggle?.('is-active', view === 'overview');
    overviewBtn?.setAttribute?.('aria-selected', view === 'overview' ? 'true' : 'false');
    calendarBtn?.classList?.toggle?.('is-active', view === 'calendar');
    calendarBtn?.setAttribute?.('aria-selected', view === 'calendar' ? 'true' : 'false');
    trophyBtn?.classList?.toggle?.('is-active', view === 'trophies');
    trophyBtn?.setAttribute?.('aria-selected', view === 'trophies' ? 'true' : 'false');
    const overviewPanel = $id('stats-lobby-body') || modal.querySelector?.('#stats-lobby-body');
    const calendarPanel =
      $id('stats-streak-calendar') || modal.querySelector?.('#stats-streak-calendar');
    const trophyPanel = $id('stats-trophy-shelf') || modal.querySelector?.('#stats-trophy-shelf');
    overviewPanel?.classList?.toggle?.('hidden', view !== 'overview');
    calendarPanel?.classList?.toggle?.('hidden', view !== 'calendar');
    trophyPanel?.classList?.toggle?.('hidden', view !== 'trophies');
    trackEvent('stats_modal_view_switch', { game_id: 'lobby', target: view });
  };

  const tabOverviewBtn = modal.querySelector('#stats-tab-overview');
  const tabCalendarBtn = modal.querySelector('#stats-tab-calendar');
  const tabTrophiesBtn = modal.querySelector('#stats-tab-trophies');
  const tabBtnByView = {
    overview: tabOverviewBtn,
    calendar: tabCalendarBtn,
    trophies: tabTrophiesBtn,
  };
  tabOverviewBtn?.addEventListener('click', () => setLobbyView('overview'));
  tabCalendarBtn?.addEventListener('click', () => setLobbyView('calendar'));
  tabTrophiesBtn?.addEventListener('click', () => setLobbyView('trophies'));
  const tablistEl = modal.querySelector('.fa-lobby-view-tabs');
  tablistEl?.addEventListener?.('keydown', (e) => {
    const idx = Math.max(0, _LOBBY_VIEWS.indexOf(lobbyModalState?.activeView || 'overview'));
    let nextIdx = -1;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % _LOBBY_VIEWS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + _LOBBY_VIEWS.length) % _LOBBY_VIEWS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = _LOBBY_VIEWS.length - 1;
    if (nextIdx >= 0) {
      e.preventDefault?.();
      const targetView = _LOBBY_VIEWS[nextIdx];
      setLobbyView(targetView);
      tabBtnByView[targetView]?.focus?.();
    }
  });

  const calPanelEl =
    $id('stats-streak-calendar') || modal.querySelector?.('#stats-streak-calendar');
  calPanelEl?.addEventListener?.('click', (e) => {
    if (!lobbyModalState) return;
    const navBtn = e?.target?.closest?.('#stats-cal-prev, #stats-cal-next');
    if (navBtn) {
      if (navBtn.disabled) return;
      const isPrev = navBtn.id === 'stats-cal-prev';
      setCalendarMonth(
        lobbyModalState.calendarYear,
        lobbyModalState.calendarMonth + (isPrev ? -1 : 1)
      );
      const refreshedBtn = calPanelEl.querySelector?.(`#${navBtn.id}`);
      if (refreshedBtn && !refreshedBtn.disabled) {
        refreshedBtn.focus?.();
      } else {
        calPanelEl.querySelector?.(isPrev ? '#stats-cal-next' : '#stats-cal-prev')?.focus?.();
      }
      return;
    }

    const dayBtn = e?.target?.closest?.('button.fa-cal-cell[data-cal-date]');
    if (dayBtn) {
      const dateStr = dayBtn.getAttribute?.('data-cal-date');
      if (dateStr) selectCalendarDate(dateStr);
      return;
    }

    const launchLink = e?.target?.closest?.('a[data-cal-launch]');
    if (launchLink) {
      const toGame = launchLink.getAttribute?.('data-cal-launch-game') || '';
      const launchKind = launchLink.getAttribute?.('data-cal-launch') || 'archive';
      const launchDate = launchLink.getAttribute?.('data-cal-launch-date') || '';
      if (toGame) {
        trackEvent('stats_calendar_day_launch', {
          game_id: 'lobby',
          from_game: 'lobby',
          to_game: toGame,
          surface: 'calendar_day_detail',
          method: launchKind,
          date_key: launchDate,
          useBeacon: true,
        });
      }
      return;
    }

    const archiveBtn = e?.target?.closest?.('#stats-cal-browse-archive-btn');
    if (archiveBtn) {
      const targetDate = archiveBtn.getAttribute?.('data-cal-archive-date') || '';
      const targetGame = archiveBtn.getAttribute?.('data-cal-archive-game') || 'top_transfers';
      const currentLang = lobbyModalState.lang;
      trackEvent('stats_calendar_day_launch', {
        game_id: 'lobby',
        from_game: 'lobby',
        to_game: targetGame,
        surface: 'calendar_day_detail',
        method: 'archive_browser',
        date_key: targetDate,
      });
      if (
        typeof window !== 'undefined' &&
        typeof window.FootyUI?.openArchiveBrowser === 'function'
      ) {
        closeStatsModal();
        window.FootyUI.openArchiveBrowser(targetGame, {
          targetDate,
          lang: currentLang,
        });
      }
    }
  });

  const trophyShelfEl = $id('stats-trophy-shelf') || modal.querySelector?.('#stats-trophy-shelf');
  trophyShelfEl?.addEventListener?.('click', (e) => {
    const shareBtn = e?.target?.closest?.('button[data-share-badge]');
    if (!shareBtn || shareBtn.disabled) return;
    const badgeId = shareBtn.getAttribute('data-share-badge');
    if (!badgeId) return;
    const prevText = shareBtn.textContent;
    shareBtn.disabled = true;
    shareBtn.textContent = statsT('img_wait', 'CREATING...');
    Promise.resolve(shareMilestoneCard(badgeId, { lang, shareSurface: 'trophy_shelf' }))
      .then((res) => {
        if (res && res.method !== 'error' && res.method !== 'cancelled') {
          shareBtn.textContent = statsT('img_saved', 'SAVED!');
          setTimeout(() => {
            shareBtn.textContent = prevText;
            shareBtn.disabled = false;
          }, 1400);
        } else {
          shareBtn.textContent = prevText;
          shareBtn.disabled = false;
        }
      })
      .catch(() => {
        shareBtn.textContent = prevText;
        shareBtn.disabled = false;
      });
  });

  // Expose lightweight hooks on modal for keyboard/unit-test drill-down verification
  modal._faLobbySelectGame = selectGame;
  modal._faLobbyReturnToOverview = returnToOverview;
  modal._faLobbySetView = setLobbyView;
  modal._faLobbySetCalendarMonth = setCalendarMonth;
  modal._faLobbySelectCalendarDate = selectCalendarDate;

  stopStatsCountdown();
  stopStatsCountdownFn = FootyDailyProgress.startUtcCountdown(
    (formatted) => {
      const timerEl =
        $id('stats-countdown-timer') || modal.querySelector?.('#stats-countdown-timer');
      if (timerEl) {
        timerEl.textContent = formatted;
      } else {
        stopStatsCountdown();
      }
    },
    1000,
    () => {
      if (!modal.classList?.contains?.('hidden') && activeStatsGameId === 'lobby') {
        const currentView = lobbyModalState?.activeView || initialView;
        const selectedGameId = lobbyModalState?.isDrillDown ? lobbyModalState.selectedGameId : null;
        openLobbyStatsModal(triggerEl, { ...opts, view: currentView, _isRolloverRefresh: true });
        if (selectedGameId) {
          modal._faLobbySelectGame?.(selectedGameId);
        }
      } else {
        stopStatsCountdown();
      }
    }
  );

  modal.classList.remove('hidden');
  if (!opts?._isRolloverRefresh) {
    FootyDialog.open(modal, {
      triggerEl: triggerEl || $id('stats-btn') || $id('lobby-stats-btn'),
      labelledBy: 'stats-modal-title',
      onRequestClose: closeStatsModal,
    });
    const entrySource =
      opts?.entrySource ||
      opts?.entry_source ||
      triggerEl?._faEntrySourceOverride ||
      triggerEl?.dataset?.entrySource ||
      triggerEl?.getAttribute?.('data-entry-source') ||
      (triggerEl?.id && triggerEl.id !== 'stats-btn' ? triggerEl.id : '') ||
      '';
    trackEvent('stats_modal_open', {
      game_id: 'lobby',
      target: initialView,
      ...(entrySource ? { entry_source: entrySource } : {}),
    });
  }
}

export function openLobbyStatsTrigger(el, opts) {
  const ds = el?.dataset;
  const action = el?.getAttribute?.('data-action');
  const isTrophy = action === 'open-trophy-shelf';
  const view = isTrophy ? 'trophies' : ds?.view;
  return openStatsModal('lobby', el, {
    ...ds,
    ...(view && { view }),
    entrySource:
      ds?.entrySource ||
      el?.getAttribute?.('data-entry-source') ||
      (isTrophy
        ? 'trophy_shelf_trigger'
        : el?.id === 'lobby-stats-btn'
          ? 'lobby_stats_btn'
          : 'lobby_stats_trigger'),
    ...opts,
  });
}

export function openStatsModal(explicitGameId, triggerEl, opts) {
  const gameId = resolveStatsGameId(explicitGameId);
  if (!gameId || typeof document === 'undefined' || !document.body) return;
  activeStatsGameId = gameId;

  if (gameId === 'lobby') {
    openLobbyStatsModal(triggerEl, opts);
    return;
  }

  lobbyModalState = null;
  const { todayStatus, stats } = new FootyStorage(gameId).getLobbyState();
  const data = buildGameStatsData(gameId, stats, todayStatus);
  const regEntry = GAMES_REGISTRY.find((g) => g.id === gameId);
  const lang = getLocale();
  const gameTitle = regEntry
    ? statsT(regEntry.nameKey, regEntry.defaultName)
    : gameId.replace(/_/g, ' ');

  const statsTitle = statsT('stats_title', 'Statistics');
  const closeAria = statsT('stats_close_aria', 'Close');
  const playedLabel = statsT('played', 'Played');
  const winPctLabel = statsT('win_pct', 'Win %');
  const streakLabel = statsT('streak', 'Streak');
  const bestStreakLabel = statsT('best_streak', '');
  const distTitle = statsT(
    data.isClueGame ? 'stats_clue_distribution' : 'stats_score_distribution',
    ''
  );
  const emptyStateText = statsT('stats_empty_state', '');
  const nextPuzzleLabel = statsT('next_puzzle_in', '');
  const shareLabel = statsT('share', 'Share');

  const distBodyHtml = renderDistributionBarsHtml(data, emptyStateText, 'stats');

  const activeLeague =
    typeof window !== 'undefined' && window.FootyLeagueMode?.active?.gameId === gameId
      ? window.FootyLeagueMode.active
      : null;
  const modalSubtitle = activeLeague?.leagueName
    ? `${activeLeague.leagueName} • ${statsTitle}`
    : statsTitle;
  const showDailyFooter = !activeLeague && data.hasPlayedToday;
  const footerHiddenCls = showDailyFooter ? '' : ' hidden';
  const countdownInitial = showDailyFooter ? formatTimeUntilNextUtcDay() : '00:00:00';
  const leagueAttr = activeLeague?.slug
    ? ` data-league="${escapeStatsHtml(activeLeague.slug)}"`
    : '';

  const modal = ensureStatsModalContainer();

  const metricsHtml = [
    ['played', data.played, playedLabel, ''],
    ['winpct', `${data.winPct}%`, winPctLabel, ''],
    ['streak', data.streak, streakLabel, ''],
    ['beststreak', data.bestStreak, bestStreakLabel, ' is-accent'],
  ]
    .map(
      ([k, v, lbl, x]) =>
        `<div class="fa-stats-metric"><span id="stats-val-${k}" class="font-headline fa-stats-metric-val${x}">${v}</span><span class="fa-stats-metric-label">${escapeStatsHtml(lbl)}</span></div>`
    )
    .join('');

  const speedRowHtml = renderSpeedRowHtml(data, lang, 'stats');
  const benchTitle = statsT('b_t', "Today's Community");
  const communityAvgLabel = statsT('b_ca', 'Community Avg');

  modal.innerHTML =
    `<section class="fa-modal-card fa-dialog-card fa-stats-card" data-stats-game="${escapeStatsHtml(gameId)}"${leagueAttr}>` +
    `<div class="fa-dialog-header fa-stats-header"><div><h2 id="stats-modal-title" class="font-headline fa-dialog-title fa-stats-title">${escapeStatsHtml(gameTitle)}</h2>` +
    `<p class="fa-dialog-subtitle fa-stats-subtitle">${escapeStatsHtml(modalSubtitle)}</p></div>` +
    `<button id="stats-close-btn" type="button" class="fa-dialog-close-btn fa-stats-close-btn" aria-label="${escapeStatsHtml(closeAria)}">${statsSvg(20, 2, ICON_CLOSE)}</button></div>` +
    `<div class="fa-stats-strip" role="group" aria-label="${escapeStatsHtml(statsTitle)}">${metricsHtml}</div>` +
    speedRowHtml +
    `<section id="stats-community-benchmark" class="fa-community-bench hidden" aria-label="${escapeStatsHtml(benchTitle)}"></section>` +
    `<div class="fa-stats-dist"><div class="fa-stats-dist-head"><h3 class="fa-stats-dist-title">${escapeStatsHtml(distTitle)}</h3><span id="stats-community-avg-legend" class="fa-stats-dist-legend hidden"><span class="fa-stats-dist-legend-dash" aria-hidden="true"></span><span>${escapeStatsHtml(communityAvgLabel)}</span></span></div><div class="fa-stats-bars-wrap" id="stats-bars-wrap">${distBodyHtml}</div></div>` +
    `<footer class="fa-stats-footer${footerHiddenCls}" id="stats-modal-footer"><div><p class="fa-stats-countdown-label">${escapeStatsHtml(nextPuzzleLabel)}</p>` +
    `<p class="fa-stats-countdown-time" id="stats-countdown-timer">${countdownInitial}</p></div>` +
    `<button id="stats-share-btn" type="button" class="font-headline fa-stats-share-btn"><span>${escapeStatsHtml(shareLabel)}</span>${statsSvg(16, 2.4, 'M7.217 10.907a2.25 2.25 0 100 2.186m0-2.186c.18.324.283.696.283 1.093s-.103.77-.283 1.093m0-2.186l9.566-5.314m-9.566 7.5l9.566 5.314m0 0a2.25 2.25 0 103.935 2.186 2.25 2.25 0 00-3.935-2.186zm0-12.814a2.25 2.25 0 103.933-2.185 2.25 2.25 0 00-3.933 2.185z')}</button></footer></section>`;

  modal.querySelector('#stats-close-btn')?.addEventListener('click', closeStatsModal);
  modal.querySelector('#stats-share-btn')?.addEventListener('click', (e) => {
    e.preventDefault();
    if (runtimeState.lastEndGameOpts) {
      window.FootyUI?.share?.({
        ...runtimeState.lastEndGameOpts,
        shareSurface: 'stats_modal_share_btn',
      });
    } else if (data.todayResult) {
      const r = data.todayResult;
      const fallbackOpts = {
        gameId: activeStatsGameId,
        puzzleNum: data.lastPuzzleNum || getActiveGameMetadata()?.puzzleNum || 0,
        won: Boolean(r.won),
        outcome: r.outcome || (r.won ? 'win' : 'loss'),
        score: r.score,
        maxScore: r.maxScore,
        shareSurface: 'stats_modal_share_btn',
      };
      if (r.lives !== undefined) fallbackOpts.lives = r.lives;
      if (Number.isFinite(Number(r.solveTimeSec)) && Number(r.solveTimeSec) > 0) {
        fallbackOpts.solveTimeSec = Math.round(Number(r.solveTimeSec));
      }
      window.FootyUI?.share?.(fallbackOpts);
    }
  });

  stopStatsCountdown();
  if (showDailyFooter) {
    stopStatsCountdownFn = FootyDailyProgress.startUtcCountdown(
      (formatted) => {
        const timerEl =
          $id('stats-countdown-timer') || modal.querySelector?.('#stats-countdown-timer');
        if (timerEl) {
          timerEl.textContent = formatted;
        } else {
          stopStatsCountdown();
        }
      },
      1000,
      () => {
        if (!modal.classList?.contains?.('hidden') && activeStatsGameId === gameId) {
          openStatsModal(gameId, triggerEl, { ...opts, _isRolloverRefresh: true });
        } else {
          stopStatsCountdown();
        }
      }
    );
  }

  modal.classList.remove('hidden');
  if (!opts?._isRolloverRefresh) {
    FootyDialog.open(modal, {
      triggerEl: triggerEl || $id('stats-btn'),
      labelledBy: 'stats-modal-title',
      onRequestClose: closeStatsModal,
    });
    const entrySource =
      opts?.entrySource || opts?.entry_source || triggerEl?._faEntrySourceOverride || '';
    trackEvent('stats_modal_open', {
      game_id: gameId,
      ...(entrySource ? { entry_source: entrySource } : {}),
    });
  }

  const benchReqSeq = ++statsBenchmarkSeq;
  const isArchivePath = /_(?:p|d)\d+\.html$/i.test(
    (typeof window !== 'undefined' && window.location?.pathname) || ''
  );
  if (!activeLeague && !isArchivePath) {
    const todayPuzzleNum =
      (data.hasPlayedToday && Number(data.lastPuzzleNum) > 0 ? Number(data.lastPuzzleNum) : 0) ||
      Number(getActiveGameMetadata()?.puzzleNum) ||
      getGamePuzzleNum(gameId);
    if (todayPuzzleNum > 0) {
      const benchResult =
        data.todayResult || new FootyStorage(gameId).getPuzzleResult(todayPuzzleNum, false);
      fetchDailyBenchmark(gameId, todayPuzzleNum, { surface: 'stats_modal' })
        .then((bench) => {
          if (benchReqSeq !== statsBenchmarkSeq || !bench) return;
          const benchEl =
            $id('stats-community-benchmark') || modal.querySelector?.('#stats-community-benchmark');
          if (!benchEl) return;
          const html = renderCommunityBenchmarkHtml(bench, {
            gameId,
            puzzleNum: todayPuzzleNum,
            score: benchResult?.score,
            maxScore: benchResult?.maxScore,
          });
          if (!html) return;
          benchEl.innerHTML = html;
          benchEl.classList?.remove('hidden');
          trackEvent('community_benchmark_render', {
            gameId,
            puzzleNum: todayPuzzleNum,
            surface: 'stats_modal',
            reason: bench.ready ? 'ready' : 'low_sample',
            method: bench._fromCache ? 'cache_hit' : 'network',
            locale: lang,
          });

          if (bench.ready && data.totalDistributed > 0 && Number(bench.maxScore) > 0) {
            const legendEl =
              $id('stats-community-avg-legend') ||
              modal.querySelector?.('#stats-community-avg-legend');
            legendEl?.classList?.remove('hidden');
            const barsWrap = $id('stats-bars-wrap') || modal.querySelector?.('#stats-bars-wrap');
            if (barsWrap && typeof document.createElement === 'function') {
              const ratio = Math.max(
                0.12,
                Math.min(0.94, Number(bench.avgScore) / Number(bench.maxScore))
              );
              const marker = $el('div');
              marker.className = 'fa-stats-avg-marker';
              marker.setAttribute('aria-hidden', 'true');
              marker.style.left = `calc(3.975rem + (100% - 3.975rem) * ${ratio.toFixed(3)})`;
              barsWrap.appendChild?.(marker);
            }
          }
        })
        .catch(() => {});
    }
  }
}

export function initStatsModal() {
  if (typeof document === 'undefined') return;
  const gameId = resolveStatsGameId();
  if (!gameId || $id('stats-btn')) return;

  const btnAria = statsT('stats_btn_aria', 'View statistics');
  const btnTitle = statsT('stats_title', 'Statistics');

  const statsBtn = $el('button');
  statsBtn.id = 'stats-btn';
  statsBtn.type = 'button';
  statsBtn.className =
    'fa-header-stats-btn text-on-surface-variant hover:text-accent transition-colors p-1.5 rounded-lg hover:bg-white/5 cursor-pointer';
  statsBtn.setAttribute('aria-label', btnAria);
  statsBtn.setAttribute('title', btnTitle);
  statsBtn.innerHTML = statsSvg(
    20,
    2,
    'M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z'
  );

  statsBtn.addEventListener('click', () => {
    openStatsModal(gameId, statsBtn);
  });

  if (gameId !== 'lobby') {
    const htpBtn = $id('how-to-play-btn');
    if (!htpBtn || !htpBtn.parentNode) return;
    htpBtn.parentNode.insertBefore(statsBtn, htpBtn);
    return;
  }

  for (const [id, after] of [
    ['fa-settings-btn', 0],
    ['lang-switcher', 1],
    ['nav-back-lobby', 0],
  ]) {
    const anchor = $id(id);
    if (anchor?.parentNode) {
      anchor.parentNode.insertBefore(statsBtn, after ? anchor.nextSibling || null : anchor);
      return;
    }
  }
  const header = document.querySelector?.('header');
  if (!header) return;
  const target =
    header.querySelector?.(':scope > div:last-child, :scope > nav:last-child') || header;
  target.appendChild?.(statsBtn);
}
