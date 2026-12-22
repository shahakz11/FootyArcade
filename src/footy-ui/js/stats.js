// Shared Runtime Statistics Modal (#stats-btn & #stats-modal)
import {
  $id,
  $el,
  isSpanishLocale,
  uiT,
  escapeStatsHtml,
  faIconSvg,
  formatSolveTime,
} from './core.js';
import { runtimeState } from './state.js';
import { GAMES_REGISTRY } from './registry.js';
import { FootyDialog } from './accessibility.js';
import { FootyStorage } from './storage.js';
import { getActiveGameMetadata, trackEvent } from './analytics.js';
import { FootyDailyProgress } from './daily-progress.js';

// ────────────────────────────────────────────────────────
// Shared Runtime Statistics Modal (#stats-btn & #stats-modal)
// ────────────────────────────────────────────────────────
const CLUE_STATS_GAMES = new Set(['club_connect', 'played_with']);
let statsCountdownInterval = null;
let activeStatsGameId = null;

const statsT = uiT;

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

export function computeGameStatsData(gameId) {
  const storage = new FootyStorage(gameId);
  const stats = storage.getStats();
  const played = Number(stats.played) || 0;
  const won = Number(stats.won) || 0;
  const winPct = played > 0 ? Math.round((won / played) * 100) : 0;
  const streak = Number(stats.streak) || 0;
  const bestStreak = Number(stats.bestStreak) || 0;
  const hasPlayedToday = storage.hasPlayedToday();
  const todayResult = hasPlayedToday ? storage.getTodayResult() : null;
  const todayBucket = todayResult ? classifyStatsBucket(gameId, todayResult) : null;

  const isClueGame = CLUE_STATS_GAMES.has(gameId);
  const isEs = isSpanishLocale();
  const missedLabel = statsT('stats_missed', isEs ? 'Fallado' : 'Missed');

  const bucketDefs = (
    isClueGame ? ['1', '2', '3', '4', '5'] : ['100%', '75-99%', '50-74%', '1-49%']
  )
    .map((key) => ({ key, label: key.replace('-', '–') }))
    .concat({ key: 'missed', label: missedLabel });

  const counts = Object.create(null);
  bucketDefs.forEach((b) => {
    counts[b.key] = 0;
  });

  const history = stats.history || {};
  let totalDistributed = 0;
  let bestTimeSec = null;
  let totalTimeSec = 0;
  let timedWins = 0;
  Object.keys(history).forEach((k) => {
    if (typeof k === 'string' && k.startsWith('bit_')) return;
    const entry = history[k];
    const bucket = classifyStatsBucket(gameId, entry);
    if (bucket && Object.prototype.hasOwnProperty.call(counts, bucket)) {
      counts[bucket]++;
      totalDistributed++;
    }
    if (entry && (entry.won === true || entry.outcome === 'win')) {
      const t = Number(entry.solveTimeSec);
      if (Number.isFinite(t) && t > 0) {
        const sec = Math.round(t);
        if (bestTimeSec === null || sec < bestTimeSec) bestTimeSec = sec;
        totalTimeSec += sec;
        timedWins++;
      }
    }
  });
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
    todayBucket,
    totalDistributed,
    lastPuzzleNum: stats.lastPuzzleNum,
    bestTimeSec,
    avgTimeSec,
    timedWins,
    distribution,
  };
}

const formatTimeUntilNextUtcDay = () => FootyDailyProgress.formatUtcCountdown();
const statsSvg = (sz, sw, d) => faIconSvg(d, sz, '', '', sw);

function stopStatsCountdown() {
  if (statsCountdownInterval !== null) {
    clearInterval(statsCountdownInterval);
    statsCountdownInterval = null;
  }
}

export function closeStatsModal() {
  stopStatsCountdown();
  const modal = $id('stats-modal');
  if (!modal) return;
  modal.classList.add('hidden');
  FootyDialog.close(modal);
}

function resolveStatsGameId(explicitGameId) {
  for (const id of [
    explicitGameId,
    getActiveGameMetadata()?.gameId,
    typeof window !== 'undefined' && typeof window.GAME_ID === 'string' && window.GAME_ID,
  ]) {
    if (id && id !== 'lobby') return id;
  }
  return null;
}

export function openStatsModal(explicitGameId, triggerEl) {
  const gameId = resolveStatsGameId(explicitGameId);
  if (!gameId || typeof document === 'undefined' || !document.body) return;
  activeStatsGameId = gameId;

  const data = computeGameStatsData(gameId);
  const regEntry = GAMES_REGISTRY.find((g) => g.id === gameId);
  const isEs = isSpanishLocale();
  const gameTitle = regEntry
    ? statsT(regEntry.nameKey, regEntry.defaultName)
    : gameId.replace(/_/g, ' ');

  const statsTitle = statsT('stats_title', isEs ? 'Estadísticas' : 'Statistics');
  const closeAria = statsT('stats_close_aria', 'Close');
  const playedLabel = statsT('played', 'Played');
  const winPctLabel = statsT('win_pct', isEs ? '% Victoria' : 'Win %');
  const streakLabel = statsT('streak', 'Streak');
  const bestStreakLabel = statsT('best_streak', '');
  const distTitle = statsT(
    data.isClueGame ? 'stats_clue_distribution' : 'stats_score_distribution',
    ''
  );
  const emptyStateText = statsT('stats_empty_state', '');
  const nextPuzzleLabel = statsT('next_puzzle_in', '');
  const shareLabel = statsT('share', 'Share');

  const distBodyHtml =
    data.totalDistributed === 0
      ? `<p class="fa-stats-empty" id="stats-empty-state">${escapeStatsHtml(emptyStateText)}</p>`
      : `<div class="fa-stats-bars" id="stats-distribution-bars">${data.distribution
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

  let modal = $id('stats-modal');
  if (!modal) {
    modal = $el('div');
    modal.id = 'stats-modal';
    modal.className = 'hidden';
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeStatsModal();
    });
    document.body.appendChild(modal);
  }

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

  const bestTimeLabel = statsT('stats_best_time', isEs ? 'Mejor Tiempo' : 'Best Time');
  const avgTimeLabel = statsT('stats_avg_time', isEs ? 'Tiempo Medio' : 'Avg Time');
  const bestTimeText = data.bestTimeSec ? formatSolveTime(data.bestTimeSec) : '--';
  const avgTimeText = data.avgTimeSec ? formatSolveTime(data.avgTimeSec) : '--';
  const stopwatchIcon = statsSvg(
    16,
    2.2,
    'M12 5a8 8 0 1 0 0 16 8 8 0 0 0 0-16m0 4v4l2.5 1.5M9.5 3h5M12 3v2'
  );
  const speedRowHtml =
    `<div class="fa-stats-speed-row" id="stats-speed-row" role="group" aria-label="${escapeStatsHtml(bestTimeLabel)} / ${escapeStatsHtml(avgTimeLabel)}">` +
    `<div class="fa-stats-speed-col"><div class="fa-stats-speed-val-wrap"><span class="fa-stats-speed-icon">${stopwatchIcon}</span><span id="stats-val-besttime" class="font-headline fa-stats-speed-val is-accent">${escapeStatsHtml(bestTimeText)}</span></div><span class="fa-stats-metric-label">${escapeStatsHtml(bestTimeLabel)}</span></div>` +
    `<div class="fa-stats-speed-col"><span id="stats-val-avgtime" class="font-headline fa-stats-speed-val">${escapeStatsHtml(avgTimeText)}</span><span class="fa-stats-metric-label">${escapeStatsHtml(avgTimeLabel)}</span></div>` +
    `</div>`;

  modal.innerHTML =
    `<section class="fa-modal-card fa-stats-card" data-stats-game="${escapeStatsHtml(gameId)}"${leagueAttr}>` +
    `<div class="fa-stats-header"><div><h2 id="stats-modal-title" class="font-headline fa-stats-title">${escapeStatsHtml(gameTitle)}</h2>` +
    `<p class="fa-stats-subtitle">${escapeStatsHtml(modalSubtitle)}</p></div>` +
    `<button id="stats-close-btn" type="button" class="fa-stats-close-btn" aria-label="${escapeStatsHtml(closeAria)}">${statsSvg(20, 2, 'M6 18L18 6M6 6l12 12')}</button></div>` +
    `<div class="fa-stats-strip" role="group" aria-label="${escapeStatsHtml(statsTitle)}">${metricsHtml}</div>` +
    speedRowHtml +
    `<div class="fa-stats-dist"><h3 class="fa-stats-dist-title">${escapeStatsHtml(distTitle)}</h3>${distBodyHtml}</div>` +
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
    statsCountdownInterval = setInterval(() => {
      const timerEl = $id('stats-countdown-timer');
      if (timerEl) {
        timerEl.textContent = formatTimeUntilNextUtcDay();
      } else {
        stopStatsCountdown();
      }
    }, 1000);
    if (statsCountdownInterval && typeof statsCountdownInterval.unref === 'function') {
      statsCountdownInterval.unref();
    }
  }

  modal.classList.remove('hidden');
  FootyDialog.open(modal, {
    triggerEl: triggerEl || $id('stats-btn'),
    labelledBy: 'stats-modal-title',
    onRequestClose: closeStatsModal,
  });
  trackEvent('stats_modal_open', { game_id: gameId });
}

export function initStatsModal() {
  if (typeof document === 'undefined') return;
  const gameId = resolveStatsGameId();
  if (!gameId) return;

  const htpBtn = $id('how-to-play-btn');
  if (!htpBtn || !htpBtn.parentNode) return;
  if ($id('stats-btn')) return;

  const isEs = isSpanishLocale();
  const btnAria = statsT('stats_btn_aria', isEs ? 'Ver estadísticas' : 'View statistics');
  const btnTitle = statsT('stats_title', isEs ? 'Estadísticas' : 'Statistics');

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

  htpBtn.parentNode.insertBefore(statsBtn, htpBtn);
}
