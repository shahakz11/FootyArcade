// End-game modal (win / partial / loss) & post-game reopen bar
import '../css/lazy-tokens.css';
import '../css/modals.css';
import '../css/notifications-modal.css';
import '../css/modal-daily-progress.css';
import '../css/modal-leaderboard-card.css';
import '../css/post-game-bar.css';
import {
  $id,
  $el,
  _once,
  getLocale,
  getLocalePrefix,
  resolveActiveLocale,
  uiT,
  _tKey,
  escapeStatsHtml,
  faIconSvg,
  ICON_EMOJI_EVENTS,
  remapEmojiGrid,
  formatSolveTime,
  prefersReducedMotion,
  scrollToElement,
  todayStr,
} from './core.js';
import {
  fetchGiphyGif,
  fetchDailyBenchmark,
  renderCommunityBenchmarkHtml,
  collectPlayedDatesFromRecord,
  computeUtcDayDiff,
  ICON_DOWNLOAD,
  ICON_LEADERBOARD,
  ICON_ROTATE_RIGHT,
  ICON_WARNING,
  ICON_ARROW_BACK,
  sanitizeLeaderboardNickname,
  getDailyLeaderboardNickname,
  hasPendingDailyLeaderboardSync,
  enqueuePendingDailyLeaderboardSync,
  clearPendingDailyLeaderboardSync,
  trLeaderboard,
  renderPostGameLeaderboardPendingView,
  renderPostGameLeaderboardSyncedView,
  renderPostGameLeaderboardFormView,
} from './lazy-utils.js';
import {
  buildGoogleCalendarUrl,
  downloadDailyReminderIcs,
  enablePushReminders,
  formatReminderDisplayTime,
  getPushSupportState,
  getReminderPrefs,
  openGoogleCalendarReminder,
} from './reminders.js';
import { getChallengeName, setChallengeName } from './challenge-codec.js';

const OPEN_ANSWER_RARITY_MODES = new Set([
  'passport_fc',
  'anyone_but',
  'player_chain',
  'this_and_that',
]);

const TIMELINE_CLUE_MODES = new Set(['played_with', 'club_connect']);
const TIMELINE_ROUND_MODES = new Set(['teammates', 'more_or_less']);

function _tlLoc(key, fallback) {
  return typeof window !== 'undefined' && window.FootyI18n?.tr
    ? window.FootyI18n.tr(key, fallback)
    : fallback;
}

function _tlMk(tag, cls, text, parent, id) {
  const el = $el(tag);
  if (id) el.id = id;
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  parent?.appendChild?.(el);
  return el;
}

function _normalizeTimelineSteps(entries) {
  if (typeof window !== 'undefined' && window.FootyEngineKit?.normalizeGuessHistory) {
    return window.FootyEngineKit.normalizeGuessHistory(entries);
  }
  return Array.isArray(entries) ? entries.filter((e) => e && typeof e === 'object' && e.label) : [];
}

const _mPick = (lang, en, es, pt) => (lang === 'pt' ? pt : lang === 'es' ? es : en);

const _modalI18nSrc = () => {
  const m = runtimeState.entryScriptUrl?.match(/^(.*\/)footy-(?:shell|ui)\b[^?]*(\?[^#]*)?/);
  const ex =
    typeof document !== 'undefined'
      ? (
          document.querySelector?.('script[src*="i18n-shell."]') ||
          document.querySelector?.('script[src*="footy-i18n."]')
        )?.getAttribute?.('src')
      : null;
  return ex
    ? ex.replace(/i18n(?:-shell)?\./, 'i18n-modals.')
    : `${m?.[1] || '/games/'}footy-i18n-modals.${resolveActiveLocale()}.min.js${m?.[2] || ''}`;
};

const _loadModalI18nScript = _once(
  () =>
    new Promise((res, rej) => {
      const d = typeof document !== 'undefined' ? document : null;
      const g = globalThis;
      if (!d?.head || !g.HTMLScriptElement) return rej();
      const s = d.createElement('script');
      let done;
      const end = (ok) => {
        if (done) return;
        done = 1;
        clearTimeout(t);
        s.remove?.();
        (ok === 1 ? res : rej)();
      };
      const t = setTimeout(end, 3e3);
      s.src = _modalI18nSrc();
      s.async = 1;
      s.onload = () => end(1);
      s.onerror = end;
      d.head.appendChild(s);
    })
);

function _needsModalI18n() {
  if (typeof window === 'undefined' || !window.FootyI18n?.TRANSLATIONS) return false;
  const dict = window.FootyI18n.TRANSLATIONS[resolveActiveLocale()];
  return Boolean(dict && (!dict.m_eb || !dict.feedback_submit_btn));
}

export function renderModalRarityRow(rarityRow, opts) {
  if (!rarityRow || !opts || typeof document === 'undefined') return;
  const mk = (tag, cls, txt, parent, id) => {
    const n = $el(tag);
    if (id) n.id = id;
    if (cls) n.className = cls;
    if (txt != null) n.textContent = txt;
    parent?.appendChild?.(n);
    return n;
  };
  const clampWeight = (w) =>
    typeof w === 'number' && Number.isFinite(w) ? Math.max(1, Math.min(99, Math.round(w))) : 50;
  const isLive = Boolean(opts.isLiveRarity);
  const liveCount = Number.isFinite(Number(opts.liveSampleCount))
    ? Math.max(0, Math.round(Number(opts.liveSampleCount)))
    : 0;
  const pctSuffix = isLive ? '%' : '';
  const tierText = opts.rarityTier || (opts.rarityTierKey ? _tKey(opts.rarityTierKey, '') : '');
  const tierIcon =
    { un: '🦄', de: '💎', cu: '🎯', cr: '⭐', ho: '🏟️' }[
      (opts.rarityTierKey || '').slice(12, 14)
    ] || '💎';

  rarityRow.title = isLive
    ? _tKey(
        'rarity_tooltip_live',
        'Lower is rarer (1%–99% of today’s players per pick, +100 per missed slot)'
      )
    : _tKey('rarity_tooltip', 'Lower is rarer (1–99 per pick, +100 per missed slot)');
  rarityRow.setAttribute?.('data-rarity-source', isLive ? 'live' : 'estimated');
  rarityRow.textContent = '';

  const topLine = mk('div', 'flex items-center justify-between gap-2 flex-wrap', null, rarityRow);
  const labelWrap = mk('div', 'flex items-center gap-2', null, topLine);
  mk(
    'span',
    'text-[10px] sm:text-xs font-mono uppercase tracking-widest text-on-surface-variant',
    _tKey('rarity_score', 'Rarity Score'),
    labelWrap
  );
  mk(
    'span',
    'font-headline text-xl sm:text-2xl text-accent leading-none tabular-nums',
    `${Math.round(opts.rarityScore)}`,
    labelWrap,
    'modal-rarity-score'
  );
  if (tierText) {
    mk(
      'span',
      'fa-rarity-badge font-mono',
      `${tierIcon} ${tierText}`,
      topLine,
      'modal-rarity-tier'
    );
  }

  const statusLine = mk(
    'div',
    `fa-rarity-status ${isLive ? 'fa-rarity-status--live' : 'fa-rarity-status--estimated'}`,
    null,
    rarityRow,
    'modal-rarity-status'
  );
  if (isLive) {
    const dot = mk('span', 'fa-rarity-live-dot', '', statusLine);
    dot.setAttribute?.('aria-hidden', 'true');
    const liveText =
      liveCount > 0
        ? _tKey('rarity_status_live', 'Live community picks · {count} players', {
            count: liveCount,
          })
        : _tKey('rarity_status_live_generic', 'Live community picks');
    mk('span', '', liveText, statusLine);
  } else {
    const liveEligible = opts.liveBenchmarkEligible !== false;
    mk(
      'span',
      '',
      liveEligible
        ? _tKey('rarity_status_estimated', 'Estimated · Live picks unlock at 20 plays')
        : _tKey('rarity_est', 'Estimated rarity'),
      statusLine
    );
  }

  if (opts.rarestPick && opts.rarestPick.name) {
    const pickLine = mk(
      'div',
      'text-[11px] font-mono text-on-surface-variant flex items-center justify-between gap-2 flex-wrap',
      null,
      rarityRow,
      'modal-rarest-pick'
    );
    mk('span', '', `${_tKey('rarity_rarest_pick', 'Rarest Pick')}:`, pickLine);
    mk(
      'span',
      'text-white font-semibold tabular-nums',
      `${opts.rarestPick.name} (${opts.rarestPick.weight}${pctSuffix})`,
      pickLine
    );
  }

  const breakdown = Array.isArray(opts.pickBreakdown) ? opts.pickBreakdown : [];
  if (breakdown.length > 0) {
    const detailsWrap = mk(
      'details',
      'fa-rarity-breakdown-details',
      null,
      rarityRow,
      'modal-rarity-breakdown'
    );

    const summaryEl = mk('summary', 'fa-rarity-breakdown-summary', null, detailsWrap);
    mk(
      'span',
      'fa-rarity-breakdown-summary-label',
      _tKey('rarity_breakdown_toggle', 'View pick breakdown'),
      summaryEl
    );
    const chevronEl = mk('span', 'fa-rarity-breakdown-chevron', '', summaryEl);
    chevronEl.setAttribute?.('aria-hidden', 'true');
    chevronEl.innerHTML =
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>';

    const tableWrap = mk('div', 'fa-rarity-breakdown-body text-[11px]', null, detailsWrap);

    const rowsWrap = mk('div', 'fa-rarity-breakdown-scroll', null, tableWrap);
    rowsWrap.setAttribute('tabindex', '0');
    rowsWrap.setAttribute('role', 'region');
    rowsWrap.setAttribute(
      'aria-label',
      _tKey('rarity_breakdown_region', 'Per-pick rarity breakdown')
    );

    const table = mk('table', 'fa-rarity-breakdown-table', null, rowsWrap);
    mk(
      'caption',
      'fa-sr-only',
      _tKey(
        'rarity_breakdown_caption',
        'Per-pick rarity comparison against most popular and rarest possible answers'
      ),
      table
    );

    const headerRow = mk('tr', '', null, mk('thead', '', null, table));
    for (const [k, fb] of [
      ['rarity_col_pick', 'Your Pick'],
      ['rarity_col_popular', 'Most Pop.'],
      ['rarity_col_rarest', 'Rarest'],
    ]) {
      mk('th', '', _tKey(k, fb), headerRow).setAttribute('scope', 'col');
    }

    const tbody = mk('tbody', '', null, table);
    const missedLabel = _tKey('rarity_missed_label', 'Missed');
    const createBadge = typeof window !== 'undefined' && window.FootyEngineKit?.createRarityBadge;

    for (const entry of breakdown) {
      if (!entry) continue;
      const row = mk('tr', '', null, tbody);
      const pickCell = mk('div', 'fa-rarity-pick-cell', null, mk('td', '', null, row));
      const pickText = [entry.label, entry.name || missedLabel].filter(Boolean).join(' · ');
      mk(
        'span',
        `fa-rarity-pick-name font-medium ${entry.name ? 'text-white' : 'text-error'}`,
        pickText,
        pickCell
      ).title = pickText;

      const hasW = entry.name && typeof entry.weight === 'number';
      const pickBadge = createBadge?.(hasW ? entry.weight : 100, {
        variant: hasW ? 'pick' : 'missed',
        compact: true,
        isLive,
      });
      if (pickBadge) pickCell.appendChild(pickBadge);

      const renderBenchTd = (item, wCls) => {
        const td = mk('td', 'fa-rarity-benchmark-cell', null, row);
        mk(
          'span',
          `fa-rarity-benchmark-weight tabular-nums ${wCls}`,
          item ? `${clampWeight(item.weight)}${pctSuffix}` : '—',
          td
        );
        if (item && item.name) mk('span', 'fa-rarity-benchmark-name', item.name, td);
      };
      renderBenchTd(entry.mostPopular, 'text-on-surface-variant');
      renderBenchTd(entry.rarestPossible, 'text-accent font-semibold');
    }
  }
}

export async function ensureModalI18n() {
  const noop = () => {};
  const g = globalThis;
  if (!_needsModalI18n()) return;
  if (g.navigator?.onLine !== false || (await g.caches?.match?.(_modalI18nSrc()).catch(noop))) {
    await _loadModalI18nScript().catch(noop);
  }
}

function computeGuessTimelineSummary(history, opts) {
  const steps = _normalizeTimelineSteps(history);
  const cfg = opts || {};
  const lang = getLocale();
  const gameId = String(cfg.gameId || '').toLowerCase();
  const isClueMode = TIMELINE_CLUE_MODES.has(gameId);
  const isRoundMode = TIMELINE_ROUND_MODES.has(gameId);

  const guessSteps = steps.filter((s) => s.action === 'guess');
  const correctGuesses = guessSteps.filter((s) => s.outcome === 'correct');
  const accuracyVal =
    guessSteps.length > 0
      ? `${Math.round((correctGuesses.length / guessSteps.length) * 100)}%`
      : '—';

  let cluesLabel;
  let cluesVal;
  if (isClueMode) {
    cluesLabel = _tlLoc(
      'timeline_clues_used',
      _mPick(lang, 'Clues Used', 'Pistas usadas', 'Dicas usadas')
    );
    const maxClue = steps.reduce((acc, s) => Math.max(acc, s.clueNum || 0), 0);
    const totalClues =
      steps.reduce((acc, s) => Math.max(acc, s.totalClues || 0), 0) ||
      (typeof cfg.maxScore === 'number' && Number.isFinite(cfg.maxScore) && cfg.maxScore > 0
        ? Math.round(cfg.maxScore)
        : 5);
    const used = Math.max(1, Math.min(totalClues, maxClue || 1));
    cluesVal = `${used}/${totalClues}`;
  } else {
    cluesLabel = _tlLoc(
      'timeline_hints_used',
      _mPick(lang, 'Hints Used', 'Pistas usadas', 'Dicas usadas')
    );
    const hintCount = steps.filter((s) => s.action === 'hint' || s.action === 'reveal').length;
    cluesVal = String(hintCount);
  }

  const fmtUnit = (num) => {
    if (isClueMode) return _mPick(lang, `Clue ${num}`, `Pista ${num}`, `Dica ${num}`);
    if (isRoundMode) return _mPick(lang, `Round ${num}`, `Ronda ${num}`, `Rodada ${num}`);
    return _mPick(lang, `Step ${num}`, `Paso ${num}`, `Passo ${num}`);
  };

  let turningPointVal = '—';
  const isWin = cfg.outcome === 'win' || Boolean(cfg.won);
  if (isWin && correctGuesses.length > 0) {
    const solveStep = isClueMode ? correctGuesses[correctGuesses.length - 1] : correctGuesses[0];
    const n = isClueMode || isRoundMode ? solveStep.clueNum || solveStep.step : solveStep.step;
    turningPointVal = fmtUnit(n);
  } else {
    const firstBreak = steps.find(
      (s) => s.outcome === 'wrong' || s.outcome === 'skipped' || s.action === 'reveal'
    );
    if (firstBreak) {
      const n = isClueMode || isRoundMode ? firstBreak.clueNum || firstBreak.step : firstBreak.step;
      turningPointVal = fmtUnit(n);
    } else if (steps.length > 0) {
      const last = steps[steps.length - 1];
      turningPointVal = fmtUnit(isClueMode || isRoundMode ? last.clueNum || last.step : last.step);
    }
  }

  return {
    steps,
    accuracyLabel: _tlLoc('timeline_accuracy', _mPick(lang, 'Accuracy', 'Precisión', 'Precisão')),
    accuracyVal,
    cluesLabel,
    cluesVal,
    turningPointLabel: _tlLoc(
      'timeline_turning_point',
      _mPick(lang, 'Turning Point', 'Punto clave', 'Momento chave')
    ),
    turningPointVal,
  };
}

function renderTimelineIconSvg(outcome, action) {
  if (outcome === 'correct') {
    return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>';
  }
  if (outcome === 'wrong') {
    return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';
  }
  if (outcome === 'skipped' || action === 'skip') {
    return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="5 4 15 12 5 20 5 4"></polygon><line x1="19" y1="5" x2="19" y2="19"></line></svg>';
  }
  if (action === 'hint') {
    return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18h6"></path><path d="M10 22h4"></path><path d="M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"></path></svg>';
  }
  return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>';
}

function renderModalGuessTimeline(container, opts) {
  if (!container || !opts || typeof document === 'undefined') return;
  const summary = computeGuessTimelineSummary(opts.guessHistory, opts);
  if (summary.steps.length === 0) {
    container.classList?.add('hidden');
    container.textContent = '';
    return;
  }

  const lang = getLocale();
  const titleText = _tlLoc(
    'timeline_title',
    _mPick(lang, 'Review Your Run', 'Revisa tu partida', 'Revise sua partida')
  );
  const stepCountText =
    summary.steps.length === 1
      ? _mPick(lang, '1 step', '1 paso', '1 passo')
      : _mPick(
          lang,
          `${summary.steps.length} steps`,
          `${summary.steps.length} pasos`,
          `${summary.steps.length} passos`
        );
  const listRegionLabel = _tlLoc(
    'timeline_region_label',
    _mPick(
      lang,
      'Chronological guess and clue timeline',
      'Historial cronológico de intentos y pistas',
      'Linha do tempo de palpites e dicas'
    )
  );

  container.classList?.remove('hidden');
  container.classList?.remove('is-expanded');
  container.setAttribute?.('aria-label', titleText);
  container.textContent = '';

  const toggleBtn = _tlMk(
    'button',
    'fa-timeline-toggle',
    null,
    container,
    'modal-guess-timeline-toggle'
  );
  toggleBtn.type = 'button';
  toggleBtn.setAttribute('aria-expanded', 'false');
  toggleBtn.setAttribute('aria-controls', 'modal-guess-timeline-panel');

  const titleWrap = _tlMk('span', 'fa-timeline-title-wrap', null, toggleBtn);
  _tlMk('span', 'fa-timeline-title font-headline', titleText, titleWrap);
  _tlMk('span', 'fa-timeline-count-pill', stepCountText, titleWrap);

  const chevron = _tlMk('span', 'fa-timeline-chevron', '', toggleBtn);
  chevron.setAttribute('aria-hidden', 'true');
  chevron.innerHTML =
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>';

  const metricsRow = _tlMk(
    'div',
    'fa-timeline-metrics',
    null,
    container,
    'modal-guess-timeline-metrics'
  );
  const metricDefs = [
    {
      id: 'modal-timeline-accuracy',
      label: summary.accuracyLabel,
      value: summary.accuracyVal,
      accent: false,
    },
    {
      id: 'modal-timeline-clues',
      label: summary.cluesLabel,
      value: summary.cluesVal,
      accent: false,
    },
    {
      id: 'modal-timeline-turning-point',
      label: summary.turningPointLabel,
      value: summary.turningPointVal,
      accent: true,
    },
  ];
  for (const m of metricDefs) {
    const cell = _tlMk('div', 'fa-timeline-metric', null, metricsRow);
    _tlMk('span', 'fa-timeline-metric-label', m.label, cell);
    _tlMk(
      'span',
      `fa-timeline-metric-val font-headline tabular-nums${m.accent ? ' is-accent' : ''}`,
      m.value,
      cell,
      m.id
    );
  }

  const panel = _tlMk('div', 'fa-timeline-drawer', null, container, 'modal-guess-timeline-panel');
  panel.setAttribute('role', 'region');
  panel.setAttribute('aria-labelledby', 'modal-guess-timeline-toggle');
  panel.setAttribute('aria-hidden', 'true');
  panel.setAttribute('inert', '');

  const inner = _tlMk('div', 'fa-timeline-drawer-inner', null, panel);
  const scrollWrap = _tlMk('div', 'fa-timeline-scroll', null, inner);
  scrollWrap.setAttribute('tabindex', '0');
  scrollWrap.setAttribute('role', 'region');
  scrollWrap.setAttribute('aria-label', listRegionLabel);

  const list = _tlMk('ol', 'fa-timeline-list', null, scrollWrap);
  const outcomeCopy = (s) => {
    if (s.outcome === 'correct') return _mPick(lang, 'Correct solve', 'Acierto', 'Acerto');
    if (s.outcome === 'wrong') return _mPick(lang, 'Wrong guess', 'Fallo', 'Erro');
    if (s.outcome === 'skipped') return _mPick(lang, 'Skipped', 'Saltado', 'Pulado');
    if (s.action === 'hint') return _mPick(lang, 'Hint used', 'Pista', 'Dica');
    return _mPick(lang, 'Revealed', 'Revelado', 'Revelado');
  };
  const answerPrefix = _mPick(lang, 'Answer', 'Respuesta', 'Resposta');

  summary.steps.forEach((s, idx) => {
    const isWinningHighlight =
      s.outcome === 'correct' &&
      (idx === summary.steps.length - 1 ||
        TIMELINE_CLUE_MODES.has(String(opts.gameId || '').toLowerCase()));
    const li = _tlMk(
      'li',
      `fa-timeline-step fa-timeline-step--${s.outcome}${isWinningHighlight ? ' is-highlight' : ''}`,
      null,
      list
    );
    const badge = _tlMk('div', `fa-timeline-icon fa-timeline-icon--${s.outcome}`, '', li);
    badge.setAttribute('aria-hidden', 'true');
    badge.innerHTML = renderTimelineIconSvg(s.outcome, s.action);

    const content = _tlMk('div', 'fa-timeline-content', null, li);
    const header = _tlMk('div', 'fa-timeline-step-head', null, content);
    _tlMk('span', 'fa-timeline-step-label', s.label, header);
    _tlMk('span', `fa-timeline-step-badge is-${s.outcome}`, `· ${outcomeCopy(s)}`, header);

    if (s.context) {
      _tlMk('p', 'fa-timeline-step-context', s.context, content);
    }
    if (s.target && s.outcome !== 'correct' && s.target.toLowerCase() !== s.label.toLowerCase()) {
      _tlMk('p', 'fa-timeline-step-target', `${answerPrefix}: ${s.target}`, content);
    }
  });

  const setExpanded = (nextExpanded) => {
    toggleBtn.setAttribute('aria-expanded', nextExpanded ? 'true' : 'false');
    panel.setAttribute('aria-hidden', nextExpanded ? 'false' : 'true');
    if (nextExpanded) {
      container.classList?.add('is-expanded');
      panel.removeAttribute?.('inert');
    } else {
      container.classList?.remove('is-expanded');
      panel.setAttribute?.('inert', '');
    }
  };

  toggleBtn.addEventListener('click', () => {
    const nextExpanded = toggleBtn.getAttribute('aria-expanded') !== 'true';
    setExpanded(nextExpanded);
    trackEvent('guess_timeline_toggle', {
      gameId: opts.gameId,
      value: nextExpanded ? 'expand' : 'collapse',
      total_count: summary.steps.length,
      won: opts.won,
      outcome: opts.outcome,
    });
  });
}

function _serializeCompactSlotPicks(opts) {
  if (!opts || typeof opts !== 'object') return '';
  const raw = opts.slotPicks;
  const out = {};
  let slotCount = 0;

  const pushClean = (slotKey, val) => {
    const k = String(slotKey == null ? '' : slotKey).trim();
    if (!k || k.length > 24) return;
    if (typeof val === 'string') {
      const clean = val.trim().slice(0, 120);
      if (clean) {
        out[k] = clean;
        slotCount++;
      }
      return;
    }
    if (Array.isArray(val)) {
      const seen = new Set();
      const arr = [];
      for (let i = 0; i < val.length && arr.length < 60; i++) {
        const clean = typeof val[i] === 'string' ? val[i].trim().slice(0, 120) : '';
        if (clean && !seen.has(clean)) {
          seen.add(clean);
          arr.push(clean);
        }
      }
      if (arr.length > 0) {
        out[k] = arr;
        slotCount++;
      }
    }
  };

  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const keys = Object.keys(raw);
    for (let i = 0; i < keys.length && slotCount < 32; i++) {
      pushClean(keys[i], raw[keys[i]]);
    }
  } else if (Array.isArray(opts.pickBreakdown)) {
    const grouped = new Map();
    opts.pickBreakdown.forEach((entry, idx) => {
      if (!entry || !entry.name || entry.solved === false) return;
      const k =
        entry.slotKey !== undefined && entry.slotKey !== null ? String(entry.slotKey) : String(idx);
      const clean = String(entry.name).trim().slice(0, 120);
      if (!clean) return;
      if (!grouped.has(k)) grouped.set(k, []);
      const list = grouped.get(k);
      if (!list.includes(clean) && list.length < 60) list.push(clean);
    });
    grouped.forEach((list, k) => {
      if (slotCount >= 32) return;
      pushClean(k, list.length === 1 ? list[0] : list);
    });
  }

  if (slotCount === 0) return '';
  try {
    return JSON.stringify(out);
  } catch (_) {
    return '';
  }
}

function _extractModalRarityFields(opts, ctx) {
  if (!opts || !Number.isFinite(opts.rarityScore)) return;
  const tier = opts.rarityTierKey || opts.rarityTier;
  const pick = typeof opts.rarestPick === 'string' ? opts.rarestPick : opts.rarestPick?.name;
  const includeSlotPicks = Boolean(
    ctx &&
    ctx.includeSlotPicks &&
    OPEN_ANSWER_RARITY_MODES.has(String(ctx.gameId || opts.gameId || '').toLowerCase())
  );
  const slotPicksJson = includeSlotPicks ? _serializeCompactSlotPicks(opts) : '';
  return {
    rarity_score: Math.round(opts.rarityScore),
    ...(tier && { rarity_tier: tier }),
    ...(pick && { rarest_pick: pick }),
    ...(slotPicksJson && { slot_picks: slotPicksJson }),
  };
}

const ICON_ARROW_FORWARD = 'M5 12h14m-7-7 7 7-7 7';
const ICON_BELL = 'M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0';
const _MODAL_ICON_CALENDAR = 'M3 4h18v18H3zm13-2v4M8 2v4M3 10h18';
const _MODAL_ICON_EXTERNAL_LINK =
  'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14 21 3';
const ICON_CHAT = 'M21 12a8.5 8.5 0 0 1-12 7.5L3 21l1.5-6A8.5 8.5 0 1 1 21 12';
const ICON_CHECK_CIRCLE = 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20m-3 10 2 2 4-4';
const ICON_HISTORY = 'M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5m4-1v5l4 2';
const ICON_HOME = 'M3 10 12 3l9 7v11H3zm6 11v-8h6v8';
const ICON_LINK =
  'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2m3 6a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2';
const ICON_SHARE =
  'M18 5a2 2 0 1 0 0 .1M6 12a2 2 0 1 0 0 .1M18 19a2 2 0 1 0 0 .1M8 13l8 5m0-12-8 5';
const ICON_SPORTS_SOCCER =
  'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20m0 5 4.5 3.2-1.7 5.3H9.2l-1.7-5.3zm0 0V2m4.5 8.2 4.7-1.5m-6.4 6.8 2.9 4.1m-8.5-4.1-2.9 4.1M7.5 10.2 2.8 8.7';

const STREAK_MILESTONE_TIERS = [30, 14, 7, 3];
export const CONFETTI_DURATION_MS = 1800;
const COUNTUP_DURATION_MS = 550;
const _trackedCelebrationKeys = new Set();

function _claimCelebrationKey(key) {
  let storageAvailable = false;
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function') {
      storageAvailable = true;
      if (localStorage.getItem(key) === '1') return false;
    }
  } catch (_) {
    storageAvailable = false;
  }
  if (!storageAvailable && _trackedCelebrationKeys.has(key)) return false;
  let persisted = false;
  if (storageAvailable) {
    try {
      localStorage.setItem(key, '1');
      persisted = localStorage.getItem(key) === '1';
    } catch (_) {
      persisted = false;
    }
  }
  if (!persisted) {
    if (_trackedCelebrationKeys.has(key)) return false;
    _trackedCelebrationKeys.add(key);
  }
  return true;
}

const CONFETTI_PIECES = [
  { x: -112, y: -26, r: -48, d: 0, c: '#059669', w: 9, h: 9, rad: 2 },
  { x: -86, y: -48, r: 35, d: 40, c: '#F59E0B', w: 8, h: 8, rad: 99 },
  { x: -64, y: -16, r: -72, d: 20, c: '#10b981', w: 12, h: 5, rad: 99 },
  { x: -42, y: -56, r: 64, d: 60, c: '#fcca66', w: 8, h: 8, rad: 2 },
  { x: -20, y: -38, r: -28, d: 30, c: '#059669', w: 10, h: 5, rad: 99 },
  { x: 18, y: -54, r: 52, d: 50, c: '#F59E0B', w: 9, h: 9, rad: 2 },
  { x: 44, y: -34, r: -60, d: 15, c: '#10b981', w: 8, h: 8, rad: 99 },
  { x: 68, y: -50, r: 42, d: 70, c: '#fcca66', w: 12, h: 5, rad: 99 },
  { x: 92, y: -22, r: -35, d: 35, c: '#059669', w: 9, h: 9, rad: 2 },
  { x: 116, y: -36, r: 78, d: 85, c: '#F59E0B', w: 7, h: 7, rad: 99 },
  { x: -102, y: 18, r: 54, d: 90, c: '#fcca66', w: 10, h: 5, rad: 99 },
  { x: -74, y: 36, r: -44, d: 55, c: '#059669', w: 8, h: 8, rad: 2 },
  { x: -48, y: 24, r: 28, d: 110, c: '#F59E0B', w: 7, h: 7, rad: 99 },
  { x: 48, y: 26, r: -52, d: 95, c: '#10b981', w: 10, h: 5, rad: 99 },
  { x: 76, y: 38, r: 66, d: 65, c: '#F59E0B', w: 9, h: 9, rad: 2 },
  { x: 106, y: 16, r: -30, d: 105, c: '#059669', w: 8, h: 8, rad: 99 },
  { x: -58, y: -62, r: 82, d: 120, c: '#059669', w: 7, h: 7, rad: 2 },
  { x: 58, y: -64, r: -84, d: 130, c: '#fcca66', w: 8, h: 8, rad: 99 },
  { x: -28, y: 42, r: 46, d: 80, c: '#10b981', w: 9, h: 4, rad: 99 },
  { x: 30, y: 44, r: -40, d: 75, c: '#F59E0B', w: 9, h: 4, rad: 99 },
];

function isCleanSheetWin(opts, isWin) {
  if (!isWin || !opts) return false;
  if (typeof opts.cleanSheet === 'boolean') return opts.cleanSheet;
  if (typeof opts.mistakes === 'number') return opts.mistakes === 0;
  if (typeof opts.wrongGuesses === 'number') return opts.wrongGuesses === 0;
  if (Array.isArray(opts.wrongGuesses)) return opts.wrongGuesses.length === 0;
  const lc = runtimeState.activeLivesController;
  const initialLives =
    typeof opts.initialLives === 'number'
      ? opts.initialLives
      : typeof opts.maxLives === 'number'
        ? opts.maxLives
        : typeof lc?.getInitial === 'function'
          ? lc.getInitial()
          : null;
  if (typeof opts.lives === 'number' && initialLives !== null && initialLives > 0) {
    return opts.lives >= initialLives;
  }
  return false;
}
import { runtimeState } from './state.js';
import { FootyAnnouncer } from './accessibility.js';
import { FootyDialog, setFieldInvalid } from './dialog.js';
import { GAMES_REGISTRY, getGamePuzzleNum, getMinArchivePuzzleNum } from './registry.js';
import { FootyStorage } from './storage.js';
import {
  STREAK_MILESTONES,
  getArcadeStreakState,
  computeArcadeStreakMetrics,
  readAllDailyGameRecords,
  getLastArcadeStreakUpdate,
  resolveComebackCtaTarget,
  isStreakRiskDismissedToday,
} from './arcade-streak.js';
import {
  consumeLastMilestoneUnlocks,
  getLastMilestoneUnlocks,
  getMilestoneCopy,
  getMilestoneIconSvg,
  shareMilestoneCard,
} from './milestones.js';
import { FootyConsent } from './consent.js';
import { getActiveGameMetadata, trackEvent } from './analytics.js';
import { FootyDailyProgress } from './daily-progress.js';
import { shareDailyScorecard, shareDailyScorecardImage } from './daily-scorecard-share.js';

function resolveArcadeStreakMilestoneValue(opts, lastUpdate, curArcade) {
  if (
    Number.isFinite(opts?.arcadeStreakMilestone) &&
    STREAK_MILESTONES.includes(Number(opts.arcadeStreakMilestone))
  ) {
    return Number(opts.arcadeStreakMilestone);
  }
  if (
    lastUpdate &&
    !lastUpdate.alreadyCounted &&
    STREAK_MILESTONES.includes(lastUpdate.milestone)
  ) {
    return lastUpdate.milestone;
  }
  if (STREAK_MILESTONES.includes(curArcade) && lastUpdate?.current === curArcade) {
    return curArcade;
  }
  return null;
}

function resolveMilestoneUnlocks({
  opts,
  activeLeague,
  isArchivePath,
  isPassAndPlaySession,
  isRestore,
  isWin,
  resolvedStreak,
  arcadeStreakMilestone,
  lastArcadeUpdate,
  consume = false,
}) {
  const isYesterdayRepairUnlock = Boolean(
    isArchivePath && lastArcadeUpdate?.repaired && !lastArcadeUpdate?.alreadyCounted
  );
  const allowMilestoneBanner =
    !activeLeague && !isPassAndPlaySession && (!isArchivePath || isYesterdayRepairUnlock);
  const explicitUnlocks = Array.isArray(opts?.newlyUnlockedMilestones)
    ? opts.newlyUnlockedMilestones
    : null;
  const pendingUnlocks = explicitUnlocks
    ? [...explicitUnlocks]
    : allowMilestoneBanner && !isRestore
      ? consume
        ? consumeLastMilestoneUnlocks()
        : getLastMilestoneUnlocks()
      : [];
  if (pendingUnlocks.length === 0 && allowMilestoneBanner) {
    const exactStreakMilestone =
      arcadeStreakMilestone &&
      STREAK_MILESTONES.includes(arcadeStreakMilestone) &&
      (explicitUnlocks === null || Number.isFinite(opts?.arcadeStreakMilestone))
        ? arcadeStreakMilestone
        : explicitUnlocks === null &&
            !isArchivePath &&
            isWin &&
            STREAK_MILESTONES.includes(resolvedStreak)
          ? resolvedStreak
          : null;
    if (exactStreakMilestone) {
      pendingUnlocks.push({
        id: `streak_${exactStreakMilestone}`,
        category: 'streak',
        target: exactStreakMilestone,
        accent: 'amber',
        icon: 'flame',
      });
    }
  }
  return { allowMilestoneBanner, pendingUnlocks };
}

// ────────────────────────────────────────────────────────
// 3. FootyModal — End-game modal (success / failure)
// ────────────────────────────────────────────────────────
/**
 * @param {object} cfg
 * @param {string}   cfg.modalId        — Wrapper div ID (default "result-modal")
 * @param {string}   cfg.iconId         — material icon element ID
 * @param {string}   cfg.titleId        — h3 element ID
 * @param {string}   cfg.messageId      — p element ID
 * @param {string}   cfg.scoreId        — score span ID
 * @param {string}   cfg.streakId       — streak span ID
 * @param {string}   [cfg.extraInfoId]  — optional extra element (e.g. player name)
 * @param {string}   [cfg.backInTimeContainerId] — container for back-in-time links
 * @param {Function} [cfg.onSecondaryClose] — optional callback invoked after hide() when #modal-close-btn2 is clicked
 * @param {boolean}  [cfg.closeOnBackdrop]  — optional flag to hide modal when clicking the backdrop element
 */
export function spawnWinConfetti(card, opts = {}) {
  if (!card || typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null;
  }
  if (prefersReducedMotion()) return null;
  const layerId =
    typeof opts?.id === 'string' && opts.id.trim() ? opts.id.trim() : 'fa-win-confetti';
  const durationMs =
    typeof opts?.durationMs === 'number' && opts.durationMs > 0
      ? opts.durationMs
      : CONFETTI_DURATION_MS;
  const existing = $id(layerId);
  existing?.remove?.();
  const layer = $el('div');
  layer.id = layerId;
  layer.className = 'fa-win-confetti';
  layer.setAttribute?.('aria-hidden', 'true');
  layer.innerHTML = CONFETTI_PIECES.map(
    (p) =>
      `<span class="fa-confetti-piece" style="--fa-cx:${p.x}px;--fa-cy:${p.y}px;--fa-rot:${p.r}deg;--fa-delay:${p.d}ms;background:${p.c};width:${p.w}px;height:${p.h}px;border-radius:${p.rad}px;"></span>`
  ).join('');
  if (card.insertBefore && card.firstChild) {
    card.insertBefore(layer, card.firstChild);
  } else {
    card.appendChild?.(layer);
  }
  let timer = null;
  timer = setTimeout(() => {
    layer.remove?.();
    timer = null;
  }, durationMs);
  const cleanup = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    layer.remove?.();
  };
  return { layer, cleanup };
}

export function FootyModal(cfg, facade) {
  const modal = $id(cfg.modalId || 'result-modal');
  let hasTrackedGameEnd = false;
  let hasTrackedChallengeEnd = false;
  let stopDailyCountdown = null;
  let stopModalRollover = null;
  let hasPostGameSurface = false;
  let benchmarkSeq = 0;
  let challengeRenderSeq = 0;
  let pngPreviewSeq = 0;
  let pngPreviewOpenedAt = 0;
  let pngPreviewEntrySource = '';
  let currentRefreshCallback = null;
  let confettiHandle = null;
  let countUpRaf = null;

  function trackPngPreviewClose(reason, fallbackEntrySource) {
    if (pngPreviewOpenedAt <= 0) return;
    const durationMs = Math.max(0, Date.now() - pngPreviewOpenedAt);
    trackEvent('png_preview_close', {
      entry_source: pngPreviewEntrySource || fallbackEntrySource || '',
      reason,
      duration_ms: durationMs,
    });
    pngPreviewOpenedAt = 0;
  }

  function clearCelebrationEffects() {
    if (confettiHandle) {
      confettiHandle.cleanup();
      confettiHandle = null;
    }
    if (countUpRaf !== null && typeof cancelAnimationFrame === 'function') {
      try {
        cancelAnimationFrame(countUpRaf);
      } catch (_) {}
      countUpRaf = null;
    }
    const existingConfetti = $id('fa-win-confetti');
    existingConfetti?.remove?.();
  }

  function runCountUp(targets, durationMs = COUNTUP_DURATION_MS) {
    if (!targets.length) return;
    const snapFinal = () => {
      for (let i = 0; i < targets.length; i++) {
        const t = targets[i];
        if (t.el) t.el.textContent = t.format(t.to);
      }
      countUpRaf = null;
    };
    if (typeof requestAnimationFrame !== 'function') {
      snapFinal();
      return;
    }
    const nowFn =
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? () => performance.now()
        : () => Date.now();
    const start = nowFn();
    let scheduling = false;
    const schedule = (fn) => {
      scheduling = true;
      const id = requestAnimationFrame(fn);
      scheduling = false;
      return id;
    };
    const step = (ts) => {
      if (scheduling) {
        snapFinal();
        return;
      }
      const elapsed = Math.max(0, (typeof ts === 'number' ? ts : nowFn()) - start);
      const progress = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      for (let i = 0; i < targets.length; i++) {
        const t = targets[i];
        const val = Math.round(t.from + (t.to - t.from) * eased);
        if (t.el) t.el.textContent = t.format(progress >= 1 ? t.to : val);
      }
      if (progress < 1) {
        countUpRaf = schedule(step);
      } else {
        countUpRaf = null;
      }
    };
    countUpRaf = schedule(step);
  }

  function clearDailyCountdown() {
    try {
      stopDailyCountdown?.();
    } catch (_) {}
    stopDailyCountdown = null;
  }

  function clearModalRollover() {
    try {
      stopModalRollover?.();
    } catch (_) {}
    stopModalRollover = null;
  }

  function isElementVisible(el) {
    for (let cur = el; cur && cur.nodeType !== 9; cur = cur.parentElement || cur.parentNode) {
      if (
        cur.classList?.contains('hidden') ||
        cur.style?.display === 'none' ||
        cur.hasAttribute?.('hidden')
      )
        return false;
      if (typeof window !== 'undefined' && cur.nodeType === 1 && window.getComputedStyle) {
        try {
          const cs = window.getComputedStyle(cur);
          if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false;
        } catch (_) {}
      }
    }
    return Boolean(el);
  }

  function hidePostGameControls() {
    ['give-up-btn', 'add-life-btn'].forEach((id) => {
      const btn = $id(id);
      if (!btn) return;
      btn.classList?.add?.('hidden');
      if (btn.style) btn.style.display = 'none';
    });
  }

  const hasVisibleTemplateReopenButton = () => isElementVisible($id('reopen-modal-btn'));

  const self = this;
  const host = facade || self;

  const formatLeftLabel = (n) =>
    n === 1 ? uiT('daily_left_one', '1 LEFT') : uiT('daily_left_count', { count: n }, `${n} LEFT`);

  function resolveNextArchivePuzzle({
    activeGameId = '',
    isArchivePath = false,
    curNum = 0,
    dayOffset = 0,
    getActiveStorage,
  } = {}) {
    if (!activeGameId || activeGameId === 'lobby') return null;
    const st =
      typeof getActiveStorage === 'function' ? getActiveStorage() : new FootyStorage(activeGameId);
    if (!st) return null;
    const validCurNum = Number.isInteger(curNum) && curNum > 0 ? curNum : 0;
    const todayNum =
      getGamePuzzleNum(activeGameId) ||
      (dayOffset > 0 && validCurNum > 0 ? validCurNum + dayOffset : 0);
    const minArchiveNum = getMinArchivePuzzleNum(todayNum);
    const maxArchiveNum = todayNum - 1;
    if (maxArchiveNum < minArchiveNum) return null;

    const isPlayed = (p) => Boolean(st.getPuzzleResult(p, true) || st.getPuzzleResult(p, false));
    const findFirstUnplayed = (from, to) => {
      for (let p = from; p >= to; p--) {
        if (!isPlayed(p)) return p;
      }
      return null;
    };

    const nextArchiveNum = isArchivePath
      ? findFirstUnplayed(
          validCurNum > minArchiveNum ? Math.min(validCurNum - 1, maxArchiveNum) : 0,
          minArchiveNum
        ) || findFirstUnplayed(maxArchiveNum, Math.max(minArchiveNum, validCurNum + 1))
      : findFirstUnplayed(maxArchiveNum, minArchiveNum);

    if (!nextArchiveNum) return null;
    return {
      puzzleNum: nextArchiveNum,
      todayNum,
      daysAgo: todayNum - nextArchiveNum,
      href: `${activeGameId}_p${nextArchiveNum}.html`,
    };
  }

  function resolveNextGameCta(ctx = {}) {
    const lang = ctx.lang || (ctx.isEs === true ? 'es' : getLocale());
    const hasExplicitNullGame =
      Object.hasOwn(ctx, 'activeGameId') && (ctx.activeGameId === null || ctx.activeGameId === '');
    const excludeCurrentGame =
      ctx.excludeCurrentGame !== undefined ? Boolean(ctx.excludeCurrentGame) : !hasExplicitNullGame;
    const activeGameId =
      (typeof ctx.activeGameId === 'string' && ctx.activeGameId) ||
      getActiveGameMetadata().gameId ||
      '';
    const isArchivePath = Boolean(ctx.isArchivePath);
    const leagueApi =
      ctx.leagueApi !== undefined
        ? ctx.leagueApi
        : typeof window !== 'undefined'
          ? window.FootyLeagueMode
          : null;
    const activeLeague =
      ctx.activeLeague !== undefined
        ? ctx.activeLeague
        : !isArchivePath &&
            leagueApi?.active?.slug &&
            (!activeGameId || !leagueApi.active.gameId || leagueApi.active.gameId === activeGameId)
          ? leagueApi.active
          : null;

    if (activeLeague) {
      const slug = activeLeague.slug || '';
      const rawLeagueName = String(activeLeague.leagueName || slug).trim();
      const leagueName = escapeStatsHtml(rawLeagueName);
      const p =
        (typeof activeLeague.getPackProgress === 'function'
          ? activeLeague.getPackProgress()
          : leagueApi?.getPackProgress?.(activeGameId)) || {};
      const total = Math.max(1, +(p.total || activeLeague.total) || 1);
      const solved = Math.min(
        total,
        Math.max(
          0,
          typeof p.solved === 'number'
            ? p.solved
            : Object.keys(ctx.getActiveLobbyState?.()?.stats?.history || {}).filter(
                (k) => !k.startsWith('bit_')
              ).length
        )
      );
      const remaining = Math.max(0, total - solved);
      const isPackComplete = Boolean(p.allCompleted) || remaining === 0;
      const hubUrl = activeLeague.hubUrl || getLocalePrefix(lang);
      const dailyUrl =
        activeLeague.dailyUrl || (activeGameId ? `${activeGameId}.html` : getLocalePrefix(lang));
      const hubLabel = uiT(
        'league_back_to_hub',
        { league: leagueName },
        `BACK TO ${leagueName} HUB`
      );
      const dailyLabel = uiT('league_play_daily_puzzle', 'PLAY DAILY PUZZLE');
      const nextHref =
        p.nextHref ??
        activeLeague.nextHref ??
        (remaining && activeGameId && slug && activeLeague.index + 1 < total
          ? `${activeGameId}.html?league=${encodeURIComponent(slug)}&p=${activeLeague.index + 2}`
          : null);
      const hrefPageMatch = typeof nextHref === 'string' ? nextHref.match(/[?&]p=(\d+)/i) : null;
      const posIdx = (n) => (typeof n === 'number' && n >= 0 ? n + 1 : null);
      const nextNum =
        posIdx(p.nextIndex) ??
        (hrefPageMatch ? parseInt(hrefPageMatch[1], 10) : null) ??
        posIdx(activeLeague.nextIndex) ??
        (typeof activeLeague.index === 'number' && activeLeague.index + 1 < total
          ? activeLeague.index + 2
          : null);

      if (!isPackComplete && remaining && nextHref) {
        const title = nextNum
          ? uiT(
              'league_play_next',
              { league: leagueName, num: nextNum },
              `PLAY NEXT: ${leagueName} #${nextNum}`
            )
          : uiT('play_next_game', { game: leagueName }, `PLAY NEXT: ${leagueName}`);
        return {
          mode: 'league',
          kind: 'league_next',
          href: nextHref,
          title,
          pill: formatLeftLabel(remaining),
          slug,
          leagueName,
          total,
          solved,
          remaining,
          isPackComplete,
          hubUrl,
          dailyUrl,
          hubLabel,
          dailyLabel,
          nextNum,
          eventName: 'league_next_puzzle_cta_click',
          toGame: activeGameId || 'unknown',
          dataAttrs: { 'data-league': slug },
        };
      }

      return {
        mode: 'league',
        kind: 'league_hub',
        href: hubUrl,
        title: hubLabel,
        pill: `${solved}/${total}`,
        slug,
        leagueName,
        total,
        solved,
        remaining,
        isPackComplete,
        hubUrl,
        dailyUrl,
        hubLabel,
        dailyLabel,
        nextNum,
        eventName: 'league_hub_cta_click',
        toGame: 'leagues',
        dataAttrs: { 'data-league': slug },
      };
    }

    let snapshot = ctx.snapshot || null;
    if (!snapshot) {
      try {
        snapshot = FootyDailyProgress.getSnapshot(
          typeof ctx.snapshotOpts === 'function'
            ? ctx.snapshotOpts()
            : {
                ...(isArchivePath || !excludeCurrentGame ? {} : { excludeGameId: activeGameId }),
                context: 'game',
                lang,
              }
        );
      } catch (_) {}
    }
    if (!snapshot) return null;

    if (!snapshot.allCompleted && snapshot.nextGame) {
      const nextGame = snapshot.nextGame;
      const isResume = nextGame.status === 'in_progress';
      const title = isResume
        ? uiT('resume_next_game', { game: nextGame.title }, `RESUME: ${nextGame.title}`)
        : uiT('play_next_game', { game: nextGame.title }, `PLAY NEXT: ${nextGame.title}`);
      return {
        mode: 'daily',
        kind: 'daily_next',
        href: nextGame.url,
        title,
        pill: formatLeftLabel(snapshot.remaining),
        isResume,
        gameId: nextGame.id,
        recReason: nextGame.recReason || 'daily_rotation',
        snapshot,
        eventName: 'next_game_cta_click',
        toGame: nextGame.id,
        dataAttrs: {
          'data-game-id': nextGame.id,
          ...(isResume ? { 'data-cta-mode': 'resume' } : {}),
        },
      };
    }

    if (snapshot.allCompleted) {
      if (isArchivePath && activeGameId && activeGameId !== 'lobby') {
        const meta = getActiveGameMetadata();
        const curNum =
          typeof ctx.puzzleNum === 'number' && ctx.puzzleNum > 0 ? ctx.puzzleNum : meta.puzzleNum;
        const archiveNext = resolveNextArchivePuzzle({
          activeGameId,
          isArchivePath: true,
          curNum,
          dayOffset: typeof ctx.dayOffset === 'number' ? ctx.dayOffset : meta.dayOffset,
          getActiveStorage: ctx.getActiveStorage,
        });
        if (archiveNext) {
          const title = _mPick(
            lang,
            `PLAY NEXT ARCHIVE: PUZZLE #${archiveNext.puzzleNum}`,
            `SIGUIENTE ARCHIVO: PUZZLE #${archiveNext.puzzleNum}`,
            `PRÓXIMO ARQUIVO: DESAFIO #${archiveNext.puzzleNum}`
          );
          const pill = uiT('feedback_archive_badge', 'Archive').toUpperCase();
          return {
            mode: 'archive',
            kind: 'archive_next',
            href: archiveNext.href,
            title,
            pill,
            gameId: activeGameId,
            puzzleNum: archiveNext.puzzleNum,
            daysAgo: archiveNext.daysAgo,
            snapshot,
            eventName: 'archive_replay_click',
            toGame: activeGameId,
            dataAttrs: {
              'data-game-id': activeGameId,
              'data-puzzle-num': String(archiveNext.puzzleNum),
              'data-days-ago': String(archiveNext.daysAgo),
              'data-cta-mode': 'archive',
            },
          };
        }
      }
      const hubUrl = FootyDailyProgress.resolveHubUrl({ context: 'game', lang });
      const title = uiT('daily_all_done_cta', 'ALL DONE — BACK TO HUB');
      return {
        mode: 'daily',
        kind: 'daily_all_done',
        href: hubUrl,
        title,
        pill: `${snapshot.completed}/${snapshot.total}`,
        isAllDone: true,
        snapshot,
        eventName: 'all_done_hub_cta_click',
        toGame: snapshot.league ? 'leagues' : 'lobby',
        dataAttrs: { 'data-cta-mode': 'all_done' },
      };
    }

    return null;
  }

  function trackInlineNextCtaClick(cta, surface, activeGameId, lang) {
    if (!cta) return;
    if (cta.mode === 'league') {
      const extraPrefix =
        cta.kind === 'league_next'
          ? `surface: ${surface} | next_puzzle: ${cta.nextNum || ''}`
          : `surface: ${surface}`;
      trackEvent(cta.eventName, {
        from_game: activeGameId || 'unknown',
        to_game: cta.toGame,
        league_id: cta.slug,
        locale: lang,
        surface,
        extraDetails: `${extraPrefix} | pack_completed: ${cta.solved}/${cta.total}`,
      });
    } else if (cta.kind === 'archive_next') {
      trackEvent('archive_replay_click', {
        game_id: cta.gameId || activeGameId || 'unknown',
        days_ago: cta.daysAgo,
        locale: cta.snapshot?.locale || lang,
        surface,
        extraDetails: `surface: ${surface}`,
      });
    } else {
      trackEvent(cta.eventName, {
        from_game: activeGameId || 'unknown',
        to_game: cta.toGame,
        daily_completed: cta.snapshot?.completed,
        locale: cta.snapshot?.locale || lang,
        surface,
        ...(cta.recReason ? { rec_reason: cta.recReason } : {}),
      });
    }
  }

  function buildInlineNextCtaInnerHtml(cta) {
    const iconHtml =
      cta.kind === 'daily_all_done' || cta.kind === 'league_hub'
        ? faIconSvg(ICON_HOME, 15, 'fa-post-game-next-cta-arrow shrink-0')
        : faIconSvg(ICON_ARROW_FORWARD, 15, 'fa-post-game-next-cta-arrow shrink-0');
    return `<span class="fa-post-game-next-cta-title">${cta.title}</span>${iconHtml}`;
  }

  function createInlineNextCtaElement(id, cta, surface, activeGameId, lang) {
    const a = $el('a');
    a.id = id;
    a.href = cta.href;
    a.className = `fa-post-game-next-cta${cta.isAllDone ? ' fa-post-game-next-cta--all-done' : ''}`;
    a.setAttribute?.('data-surface', surface);
    if (cta.dataAttrs) {
      for (const [k, v] of Object.entries(cta.dataAttrs)) {
        if (v !== undefined && v !== null && v !== '') a.setAttribute?.(k, String(v));
      }
    }
    a.innerHTML = buildInlineNextCtaInnerHtml(cta);
    a.addEventListener?.('click', () => trackInlineNextCtaClick(cta, surface, activeGameId, lang));
    return a;
  }

  function ensurePostGameBar(ctaContext = {}) {
    const lang = ctaContext.lang || (ctaContext.isEs === true ? 'es' : getLocale());
    const hasExplicitNullGame =
      Object.hasOwn(ctaContext, 'activeGameId') &&
      (ctaContext.activeGameId === null || ctaContext.activeGameId === '');
    const excludeCurrentGame =
      ctaContext.excludeCurrentGame !== undefined
        ? Boolean(ctaContext.excludeCurrentGame)
        : !hasExplicitNullGame;
    const activeGameId =
      (typeof ctaContext.activeGameId === 'string' && ctaContext.activeGameId) ||
      getActiveGameMetadata().gameId ||
      '';
    const isPnp = Boolean(typeof window !== 'undefined' && window.FootyPassAndPlay?.isActive?.());
    const nextCta = isPnp
      ? null
      : resolveNextGameCta({ ...ctaContext, lang, activeGameId, excludeCurrentGame });

    const existingBar = $id('fa-post-game-bar');
    if (hasVisibleTemplateReopenButton()) {
      existingBar?.remove?.();
      const existingTemplateCta = $id('fa-template-next-game-cta');
      existingTemplateCta?.remove?.();
      if (!nextCta) return false;
      const reopenBtn = $id('reopen-modal-btn');
      const reopenParent = reopenBtn?.parentElement || reopenBtn?.parentNode;
      if (!reopenParent) return false;
      let actionWrap = $id('fa-template-reopen-actions');
      if (!actionWrap) {
        actionWrap = $el('div');
        actionWrap.id = 'fa-template-reopen-actions';
        actionWrap.className = 'fa-post-game-actions fa-post-game-actions--template';
        if (typeof reopenParent.insertBefore === 'function') {
          reopenParent.insertBefore(actionWrap, reopenBtn);
          if (reopenBtn.parentNode === reopenParent || reopenBtn.parentElement === reopenParent) {
            reopenParent.removeChild?.(reopenBtn);
          }
          actionWrap.appendChild?.(reopenBtn);
        }
      }
      const ctaEl = createInlineNextCtaElement(
        'fa-template-next-game-cta',
        nextCta,
        'template_reopen_row',
        activeGameId,
        lang
      );
      if (
        (actionWrap.parentElement || actionWrap.parentNode) &&
        typeof actionWrap.insertBefore === 'function'
      ) {
        const refNode =
          reopenBtn.parentElement === actionWrap || reopenBtn.parentNode === actionWrap
            ? reopenBtn
            : null;
        actionWrap.insertBefore(ctaEl, refNode);
      } else if (typeof reopenParent.insertBefore === 'function') {
        reopenParent.insertBefore(ctaEl, reopenBtn);
      } else {
        reopenParent.appendChild?.(ctaEl);
      }
      return true;
    }

    const livesBar = $id('fa-lives-bar');
    if (!livesBar?.parentNode?.insertBefore) {
      const inlineSummary = $id('inline-summary-card');
      const existingInlineCta = $id('fa-inline-next-game-cta');
      existingInlineCta?.remove?.();
      if (!inlineSummary || !nextCta) return false;
      const shareBtn = $id('inline-share-btn');
      const modalBtn = $id('inline-modal-btn');
      const anchorBtn = shareBtn || modalBtn;
      const actionRow = anchorBtn?.parentElement || anchorBtn?.parentNode || inlineSummary;
      actionRow.classList?.add?.('fa-inline-summary-actions');
      const headerRow =
        actionRow !== inlineSummary ? actionRow.parentElement || actionRow.parentNode : null;
      if (headerRow && headerRow !== inlineSummary) {
        headerRow.classList?.add?.('fa-inline-summary-header');
      }
      const ctaEl = createInlineNextCtaElement(
        'fa-inline-next-game-cta',
        nextCta,
        'inline_summary_card',
        activeGameId,
        lang
      );
      if (
        typeof actionRow.insertBefore === 'function' &&
        anchorBtn &&
        (anchorBtn.parentElement === actionRow || anchorBtn.parentNode === actionRow)
      ) {
        actionRow.insertBefore(ctaEl, anchorBtn);
      } else {
        actionRow.appendChild?.(ctaEl);
      }
      return true;
    }

    const statusText = _tKey(
      'post_game_completed',
      _mPick(lang, 'Game Completed', 'Juego Completado', 'Jogo Concluído')
    );
    const reopenText = _tKey(
      'view_results_share',
      _mPick(
        lang,
        'View Results & Share',
        'Ver Resultados y Compartir',
        'Ver Resultados e Compartilhar'
      )
    );

    let bar = existingBar;
    if (!bar) {
      bar = $el('div');
      bar.id = 'fa-post-game-bar';
      bar.setAttribute('role', 'region');
      livesBar.parentNode.insertBefore(bar, livesBar.nextSibling || null);
    } else {
      bar.classList?.remove('hidden');
      if (bar.style?.display === 'none') bar.style.display = '';
    }
    bar.setAttribute('aria-label', statusText);

    const nextCtaAttrs = nextCta
      ? [
          `data-surface="post_game_bar"`,
          ...Object.entries(nextCta.dataAttrs || {}).map(
            ([k, v]) => `${k}="${escapeStatsHtml(String(v))}"`
          ),
        ].join(' ')
      : '';
    const nextCtaHtml = nextCta
      ? `<a id="fa-post-game-next-cta" href="${escapeStatsHtml(nextCta.href)}" class="fa-post-game-next-cta${nextCta.isAllDone ? ' fa-post-game-next-cta--all-done' : ''}" ${nextCtaAttrs}>${buildInlineNextCtaInnerHtml(nextCta)}</a>`
      : '';

    bar.innerHTML = `
              <div class="fa-post-game-status-wrap">
                  ${faIconSvg(ICON_CHECK_CIRCLE, 18, 'fa-post-game-icon shrink-0')}
                  <span class="fa-post-game-status">${statusText}</span>
              </div>
              <div class="fa-post-game-actions">
                  ${nextCtaHtml}
                  <button id="fa-reopen-modal-btn" type="button">
                      ${faIconSvg(ICON_LEADERBOARD, 16, 'fa-post-game-btn-icon shrink-0')}
                      <span>${reopenText}</span>
                  </button>
              </div>
          `;

    const postNextCta = qId(bar, 'fa-post-game-next-cta');
    if (postNextCta && nextCta) {
      postNextCta.addEventListener?.('click', () =>
        trackInlineNextCtaClick(nextCta, 'post_game_bar', activeGameId, lang)
      );
    }

    const reopenBtn = qId(bar, 'fa-reopen-modal-btn');
    if (reopenBtn) {
      reopenBtn.onclick = () => {
        const reopenOpts = Object.assign({}, runtimeState.lastEndGameOpts || {}, {
          isRestore: true,
        });
        (host && typeof host.show === 'function' ? host : self).show(reopenOpts);
      };
    }
    return true;
  }

  const qId = (root, id) => root?.querySelector?.(`#${id}`) || $id(id);

  function ensureModalCloseLabel() {
    const closeBtn = modal?.querySelector?.('#modal-close-btn');
    if (!closeBtn?.setAttribute) return;
    const lang = getLocale();
    const cur = closeBtn.getAttribute?.('aria-label');
    if (!cur || (lang !== 'en' && cur === 'Close modal')) {
      closeBtn.setAttribute(
        'aria-label',
        _mPick(lang, 'Close modal', 'Cerrar ventana', 'Fechar janela')
      );
    }
  }

  this.resetTracking = () => {
    hasTrackedGameEnd = false;
    hasTrackedChallengeEnd = false;
  };

  this.hide = () => {
    benchmarkSeq += 1;
    challengeRenderSeq += 1;
    const openPngSheet = $id('fa-png-preview-sheet');
    if (openPngSheet && !openPngSheet.classList?.contains?.('hidden') && pngPreviewOpenedAt > 0) {
      openPngSheet.classList?.add?.('hidden');
      pngPreviewSeq += 1;
      trackPngPreviewClose('modal_close');
    }
    if (
      currentRefreshCallback &&
      runtimeState.refreshModalChallengeCards === currentRefreshCallback
    ) {
      runtimeState.refreshModalChallengeCards = null;
    }
    currentRefreshCallback = null;
    clearDailyCountdown();
    const hasSurface =
      hasPostGameSurface ||
      Boolean(
        $id('fa-post-game-bar') ||
        $id('fa-template-next-game-cta') ||
        $id('fa-inline-next-game-cta')
      );
    if (!hasSurface) {
      clearModalRollover();
    }
    clearCelebrationEffects();
    modal?.classList.add('hidden');
    if (modal) {
      FootyDialog.close(modal);
    }
  };

  ensureModalCloseLabel();

  if (modal && !modal._faDialogCloseBound && typeof modal.querySelector === 'function') {
    modal._faDialogCloseBound = true;
    ['#modal-close-btn', '#modal-close-btn2'].forEach((sel) => {
      modal.querySelector(sel)?.addEventListener?.('click', () => {
        if (FootyDialog.isOpen(modal)) {
          this.hide();
          if (sel === '#modal-close-btn2') cfg.onSecondaryClose?.();
        }
      });
    });
    if (cfg.closeOnBackdrop) {
      modal.addEventListener?.('click', (e) => {
        if (e.target === modal && FootyDialog.isOpen(modal)) this.hide();
      });
    }
  }

  function buildGiphyQuery(opts) {
    const isPartial = opts.outcome === 'partial' || opts.isPartial;
    const targetName = (opts.targetName || '').trim();
    const playerName = (opts.playerName || opts.extraText || '').trim();
    if (isPartial) {
      return (
        opts.partialQuery ||
        opts.query ||
        (playerName || targetName
          ? `${playerName || targetName} football respect`
          : 'football applause')
      );
    }
    if (!opts.won) return 'soccer fail';
    if (opts.query) return opts.query;

    const type = opts.targetType || opts.mode || '';
    const natMap = typeof FootyI18n !== 'undefined' && FootyI18n.NATIONALITIES_ES;
    const isNationalTeam =
      type === 'nationality' ||
      type === 'national_team' ||
      (targetName &&
        natMap &&
        Object.keys(natMap).some((team) => team.toLowerCase() === targetName.toLowerCase()));

    if (isNationalTeam) return `${targetName} football team`;
    return playerName || targetName || 'soccer celebration';
  }

  const _renderShow = (opts) => {
    opts = opts || {};
    const lang = getLocale();
    clearCelebrationEffects();
    const outcome = opts.outcome || (opts.won ? 'win' : opts.isPartial ? 'partial' : 'loss');
    const isWin = outcome === 'win';
    const isPartial = outcome === 'partial';
    const skipConfetti = Boolean(opts.skipConfetti);

    // Track game completion only when the game actively ends (not on page restore or modal re-open)
    const isRestore = Boolean(opts.isRestore || opts.restore || opts.track === false);
    const reducedMotion = prefersReducedMotion();
    const suppressMotion = isRestore || skipConfetti || reducedMotion;
    if (isRestore) {
      hasTrackedGameEnd = true;
      runtimeState.hasRestoredCompletedPuzzle = true;
      runtimeState._detachStart?.();
    }
    const meta = getActiveGameMetadata();
    const activeGameId = opts.gameId || meta.gameId || '';
    const isArchivePath =
      typeof opts.isBackInTime === 'boolean'
        ? opts.isBackInTime
        : typeof window !== 'undefined' && typeof window.IS_BACK_IN_TIME === 'boolean'
          ? window.IS_BACK_IN_TIME
          : typeof meta.isBackInTime === 'boolean'
            ? meta.isBackInTime
            : /_(?:p|d)\d+\.html$/i.test(
                (typeof window !== 'undefined' && window.location?.pathname) || ''
              );
    const leagueApi = typeof window !== 'undefined' ? window.FootyLeagueMode : null;
    const activeLeague =
      !isArchivePath &&
      leagueApi?.active?.slug &&
      (!activeGameId || !leagueApi.active.gameId || leagueApi.active.gameId === activeGameId)
        ? leagueApi.active
        : null;
    const isLeagueSession = Boolean(activeLeague || meta.leagueSlug || leagueApi?.active?.slug);
    const isPassAndPlaySession = Boolean(
      opts.isPassAndPlay ||
      opts.passAndPlay ||
      (typeof window !== 'undefined' &&
        (window.FootyPassAndPlay?.isActive?.() || window.FootyPassAndPlay?.active))
    );
    const resolvedPuzzleNum =
      typeof opts.puzzleNum === 'number' && opts.puzzleNum > 0 ? opts.puzzleNum : meta.puzzleNum;
    const posSec = (v) => {
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
    };
    let activeStorage = null;
    let activeLobbyState = null;
    const getActiveStorage = () => {
      if (!activeStorage && activeGameId && activeGameId !== 'lobby') {
        activeStorage = new FootyStorage(activeGameId);
      }
      return activeStorage;
    };
    const getActiveLobbyState = () => {
      if (!activeLobbyState) {
        const st = getActiveStorage();
        if (st) activeLobbyState = st.getLobbyState();
      }
      return activeLobbyState;
    };
    const statusByGameId = new Map();
    let dailySnapshot = null;
    let rolledOver = Boolean(
      !isArchivePath && !activeLeague && FootyDailyProgress.hasRolledOver?.()
    );
    let refreshDailyProgressSection = null;
    const snapshotOpts = () => ({
      ...(isArchivePath || rolledOver ? {} : { excludeGameId: activeGameId }),
      context: 'game',
      lang,
      ...(statusByGameId.size ? { statusByGameId } : {}),
    });
    let resolvedSolveTimeSec = posSec(
      opts.solveTimeSec ??
        (!isRestore
          ? (host?._solveTimer?.getFinalSec?.() ?? self._solveTimer?.getFinalSec?.())
          : null)
    );
    if (resolvedSolveTimeSec === null && activeGameId && activeGameId !== 'lobby') {
      try {
        const st = getActiveStorage();
        const stored =
          (resolvedPuzzleNum > 0 ? st.getPuzzleResult(resolvedPuzzleNum, isArchivePath) : null) ||
          st.getTodayResult();
        resolvedSolveTimeSec = posSec(stored?.solveTimeSec);
      } catch (_) {}
    }
    if (resolvedSolveTimeSec !== null && opts.solveTimeSec == null) {
      opts = { ...opts, solveTimeSec: resolvedSolveTimeSec };
    }
    let storageStats = null;
    try {
      storageStats = getActiveLobbyState()?.stats || null;
    } catch (_) {}
    const resolvedStreak =
      opts.streak !== undefined && opts.streak !== null && opts.streak !== ''
        ? Number(opts.streak)
        : storageStats && typeof storageStats.streak === 'number'
          ? storageStats.streak
          : 0;
    if (opts._alreadyTrackedGameEnd) {
      hasTrackedGameEnd = true;
    }
    if (!isRestore && !hasTrackedGameEnd) {
      hasTrackedGameEnd = true;
      const leagueSlug = activeLeague?.slug || '';
      let totalPlayed = 0;
      let activeCounted = false;
      const dailyRecords = [];
      const sumPlayed = (ids, dailyOnly) => {
        const collectStatus = dailyOnly !== Boolean(leagueSlug);
        for (const id of ids) {
          try {
            const isActive = id === activeGameId && collectStatus;
            let st;
            if (isActive && activeLobbyState) {
              st = activeLobbyState.stats;
              statusByGameId.set(id, activeLobbyState.todayStatus);
            } else if (collectStatus) {
              const ls = new FootyStorage(
                id,
                dailyOnly ? { dailyOnly: true } : undefined
              ).getLobbyState();
              st = ls.stats;
              statusByGameId.set(id, ls.todayStatus);
            } else {
              st = new FootyStorage(id, dailyOnly ? { dailyOnly: true } : undefined).getStats();
            }
            if (dailyOnly && st) dailyRecords.push(st);
            totalPlayed += Number(st?.played) || 0;
            if (isActive) activeCounted = true;
          } catch (_) {}
        }
      };
      if (Array.isArray(GAMES_REGISTRY)) {
        sumPlayed(
          GAMES_REGISTRY.filter((g) => g && g.status !== 'coming_soon').map((g) => g.id),
          true
        );
      }
      if (leagueSlug) {
        const modes = leagueApi?.LEAGUE_MODES?.[leagueSlug];
        sumPlayed(
          Array.isArray(modes)
            ? modes
            : activeGameId && activeGameId !== 'lobby'
              ? [activeGameId]
              : [],
          false
        );
      }
      if (!activeCounted && storageStats) {
        totalPlayed += Number(storageStats.played) || 0;
        dailyRecords.push(storageStats);
      }
      let dailyCompleted;
      try {
        dailySnapshot = FootyDailyProgress.getSnapshot(snapshotOpts());
        if (typeof dailySnapshot?.completed === 'number') dailyCompleted = dailySnapshot.completed;
      } catch (_) {}
      const today = todayStr();
      const lastStreakUpdate = getLastArcadeStreakUpdate();
      const arcadeStreakMetrics = computeArcadeStreakMetrics(dailyRecords, today);
      const arcadeStreak = Math.max(
        arcadeStreakMetrics.currentArcadeStreak,
        lastStreakUpdate?.current || 0
      );
      if (!skipConfetti) {
        const isSweepNow = Boolean(!activeLeague && dailySnapshot?.allCompleted);
        let playedDailySweep = false;
        if (isSweepNow) {
          const sweepKey = `fa_daily_sweep_sfx_${today}`;
          let alreadyCelebrated = false;
          try {
            alreadyCelebrated = localStorage?.getItem(sweepKey) === '1';
          } catch (_) {}
          if (!alreadyCelebrated) {
            try {
              localStorage?.setItem(sweepKey, '1');
            } catch (_) {}
            (typeof window < 'u' ? window : globalThis)?.FootyUI?.playSfx?.('dailySweep');
            playedDailySweep = true;
          }
        }
        if (!playedDailySweep) {
          const ui = (typeof window < 'u' ? window : globalThis)?.FootyUI;
          const resolvedArcadeStreakForSfx = Number.isFinite(opts.arcadeStreak)
            ? Number(opts.arcadeStreak)
            : arcadeStreak;
          const earlyArcadeStreakMilestone = resolveArcadeStreakMilestoneValue(
            opts,
            lastStreakUpdate,
            resolvedArcadeStreakForSfx
          );
          const earlyMilestoneState = resolveMilestoneUnlocks({
            opts,
            activeLeague,
            isArchivePath,
            isPassAndPlaySession,
            isRestore,
            isWin,
            resolvedStreak,
            arcadeStreakMilestone: earlyArcadeStreakMilestone,
            lastArcadeUpdate: lastStreakUpdate,
            consume: false,
          });
          const hasMilestoneUnlock =
            earlyMilestoneState.allowMilestoneBanner &&
            earlyMilestoneState.pendingUnlocks.length > 0;
          if (hasMilestoneUnlock) {
            ui?.playSfx?.('milestone');
          } else if (isWin && resolvedStreak >= 2) {
            ui?.playSfx?.('streak');
          } else {
            ui?.playSfx?.(outcome);
          }
        }
      }
      const isReturningPlayer = totalPlayed > 1;
      const playedDates = new Set();
      for (const rec of dailyRecords) collectPlayedDatesFromRecord(rec, playedDates);
      let earliestPriorDate = null;
      let latestPriorDate = null;
      for (const d of playedDates) {
        if (d < today) {
          if (!earliestPriorDate || d < earliestPriorDate) earliestPriorDate = d;
          if (!latestPriorDate || d > latestPriorDate) latestPriorDate = d;
        }
      }
      const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
      const readLocal = (k) => {
        try {
          const v = localStorage.getItem(k);
          return typeof v === 'string' && ISO_DATE_RE.test(v) ? v : null;
        } catch (_) {
          return null;
        }
      };
      const isLeagueReplay = Boolean(leagueApi?.isReplayMode?.(activeGameId));
      const canPersistLocal = !isLeagueReplay && FootyConsent.getConsent() === 'granted';
      const writeLocal = (k, v) => {
        if (!canPersistLocal) return;
        try {
          localStorage.setItem(k, v);
        } catch (_) {}
      };
      let firstVisitDate = readLocal('footy_v2_first_visit_date');
      if (!firstVisitDate) {
        firstVisitDate = earliestPriorDate || today;
        writeLocal('footy_v2_first_visit_date', firstVisitDate);
      }
      const storedLastVisit = readLocal('footy_v2_last_visit_date');
      let priorVisitDate = null;
      try {
        const cachedPrior = sessionStorage.getItem('fa_session_prior_visit_date') || '';
        const sepIdx = cachedPrior.indexOf('|');
        if (sepIdx > 0 && cachedPrior.slice(0, sepIdx) === today) {
          const candidate = cachedPrior.slice(sepIdx + 1);
          if (ISO_DATE_RE.test(candidate)) priorVisitDate = candidate;
        }
      } catch (_) {}
      if (!priorVisitDate) {
        priorVisitDate = storedLastVisit || latestPriorDate || today;
        if (!isLeagueReplay) {
          try {
            sessionStorage.setItem('fa_session_prior_visit_date', `${today}|${priorVisitDate}`);
          } catch (_) {}
        }
      }
      writeLocal('footy_v2_last_visit_date', today);
      const daysSinceLastVisit = Math.max(0, computeUtcDayDiff(priorVisitDate, today) ?? 0);
      const isReturningDay = Boolean(
        (computeUtcDayDiff(firstVisitDate, today) ?? 0) > 0 || daysSinceLastVisit > 0
      );
      let sessionGamesCompleted = 1;
      try {
        const prevCount = parseInt(sessionStorage.getItem('fa_session_games_completed') || '0', 10);
        const baseCount = Number.isFinite(prevCount) && prevCount > 0 ? prevCount : 0;
        sessionGamesCompleted = isLeagueReplay ? baseCount || 1 : baseCount + 1;
        if (!isLeagueReplay) {
          sessionStorage.setItem('fa_session_games_completed', String(sessionGamesCompleted));
        }
      } catch (_) {}
      const includeSlotPicks = Boolean(
        !isArchivePath && !activeLeague && !isLeagueReplay && !opts.isReplay
      );
      trackEvent('game_end', {
        won: opts.won,
        outcome,
        outcome_reason: opts.outcomeReason || undefined,
        score: opts.score,
        maxScore: opts.maxScore,
        lives: opts.lives,
        streak: resolvedStreak,
        daily_completed: dailyCompleted,
        is_returning_player: isReturningPlayer,
        first_visit_date: firstVisitDate,
        days_since_last_visit: daysSinceLastVisit,
        is_returning_day: isReturningDay,
        arcade_streak: arcadeStreak,
        session_games_completed: sessionGamesCompleted,
        solve_time_sec: resolvedSolveTimeSec ?? undefined,
        extraDetails: opts.title,
        ..._extractModalRarityFields(opts, { includeSlotPicks, gameId: activeGameId }),
      });

      const canTrackDailyCelebration =
        !isArchivePath &&
        !activeLeague &&
        !isLeagueReplay &&
        !meta.leagueSlug &&
        !leagueApi?.active?.slug &&
        !isPassAndPlaySession;
      if (canTrackDailyCelebration) {
        const lastArcadeUpdate = getLastArcadeStreakUpdate();
        const resolvedArcadeStreak = Number.isFinite(opts.arcadeStreak)
          ? Number(opts.arcadeStreak)
          : Math.max(arcadeStreak, lastArcadeUpdate?.current || 0);
        if (dailySnapshot?.allCompleted) {
          const sweepTrackKey = `fa_daily_sweep_tracked_${today}`;
          if (_claimCelebrationKey(sweepTrackKey)) {
            trackEvent('daily_sweep_completed', {
              daily_completed: dailyCompleted ?? dailySnapshot.completed,
              total_count: dailySnapshot.total,
              arcade_streak: resolvedArcadeStreak,
              date_key: today,
            });
          }
        }
        if (isWin && STREAK_MILESTONE_TIERS.includes(resolvedStreak)) {
          const perGameMilestoneKey = `fa_streak_milestone_tracked_per_game_${activeGameId || 'game'}_${resolvedStreak}_${today}`;
          if (_claimCelebrationKey(perGameMilestoneKey)) {
            trackEvent('streak_milestone_reached', {
              surface: 'per_game',
              value: resolvedStreak,
              streak: resolvedStreak,
              arcade_streak: resolvedArcadeStreak,
              date_key: today,
            });
          }
        }
        const arcadeMilestone =
          Number.isFinite(opts.arcadeStreakMilestone) &&
          STREAK_MILESTONES.includes(Number(opts.arcadeStreakMilestone))
            ? Number(opts.arcadeStreakMilestone)
            : lastArcadeUpdate &&
                !lastArcadeUpdate.alreadyCounted &&
                STREAK_MILESTONES.includes(lastArcadeUpdate.milestone)
              ? lastArcadeUpdate.milestone
              : STREAK_MILESTONES.includes(resolvedArcadeStreak) &&
                  (!lastArcadeUpdate || lastArcadeUpdate.current === resolvedArcadeStreak)
                ? resolvedArcadeStreak
                : null;
        if (arcadeMilestone) {
          const arcadeMilestoneKey = `fa_streak_milestone_tracked_arcade_${arcadeMilestone}_${today}`;
          if (_claimCelebrationKey(arcadeMilestoneKey)) {
            trackEvent('streak_milestone_reached', {
              surface: 'arcade',
              value: arcadeMilestone,
              streak: resolvedStreak,
              arcade_streak: resolvedArcadeStreak,
              date_key: today,
            });
          }
        }
      }
    }

    // opts: { won, outcome, isPartial, score, maxScore, streak, extraText, shareText, backInTimeLinks, playerName, targetName, targetType }
    const iconEl = $id(cfg.iconId || 'modal-icon');
    const titleEl = $id(cfg.titleId || 'modal-title');
    const msgEl = $id(cfg.messageId || 'modal-message');
    const scoreEl =
      cfg.scoreId !== undefined && cfg.scoreId !== null
        ? cfg.scoreId
          ? $id(cfg.scoreId)
          : null
        : $id('modal-score');
    const streakEl = $id(cfg.streakId || 'modal-streak');
    const bestEl = $id(cfg.bestStreakId || 'modal-best');
    const modalCard = modal
      ? modal.querySelector('.fa-modal-card') || modal.firstElementChild
      : null;
    const inCard = (el) => Boolean(el && modalCard && el.parentElement === modalCard);
    const placeAfter = (parent, node, anchor) => {
      if (!parent || !node || node === parent || !parent.insertBefore) return;
      if (!anchor || anchor.parentElement !== parent) return;
      if (node.parentElement === parent) {
        if (!('nextSibling' in anchor) || anchor.nextSibling === node) return;
      }
      parent.insertBefore(node, anchor.nextSibling || null);
    };
    const resolveStatsBox = () => {
      const candidates = [
        scoreEl?.parentElement?.parentElement,
        streakEl?.parentElement?.parentElement,
        bestEl?.parentElement?.parentElement,
      ].filter(Boolean);
      return (
        candidates.find((box) => inCard(box)) ||
        candidates.find((box) => box !== modal) ||
        candidates[0] ||
        null
      );
    };
    const ensureBox = (id, cls, before) => {
      let el = $id(id);
      if (!el) {
        el = $el('div');
        el.id = id;
        el.className = cls;
        if (modalCard.insertBefore && before) modalCard.insertBefore(el, before);
        else modalCard.appendChild?.(el);
      }
      return el;
    };
    const isMobileModalViewport = () => {
      if (typeof window === 'undefined') return false;
      if (typeof window.matchMedia === 'function') {
        try {
          return Boolean(window.matchMedia('(max-width: 639px)')?.matches);
        } catch (_) {}
      }
      return (
        typeof window.innerWidth === 'number' && window.innerWidth > 0 && window.innerWidth <= 639
      );
    };
    const secondarySummaryLabel = () =>
      _mPick(
        lang,
        'More: Archive, Challenge & Standings',
        'Más: Archivo, Reto y Clasificación',
        'Mais: Arquivo, Desafio e Classificação'
      );
    const ensureSecondaryDrawer = () => {
      if (!modalCard || typeof document.createElement !== 'function') {
        return { drawer: null, summary: null, body: null };
      }
      let drawer = $id('fa-modal-secondary-drawer');
      if (!drawer) {
        drawer = $el('details');
        drawer.id = 'fa-modal-secondary-drawer';
        drawer.className = 'fa-modal-secondary-drawer';
        modalCard.appendChild?.(drawer);
      }
      let summary = $id('fa-modal-secondary-summary');
      if (!summary) {
        summary = $el('summary');
        summary.id = 'fa-modal-secondary-summary';
        summary.className = 'fa-modal-secondary-summary';
        if (drawer.insertBefore && drawer.firstElementChild) {
          drawer.insertBefore(summary, drawer.firstElementChild);
        } else {
          drawer.appendChild?.(summary);
        }
      }
      summary.innerHTML =
        `<span class="fa-modal-secondary-summary-label">${escapeStatsHtml(secondarySummaryLabel())}</span>` +
        `<span class="fa-modal-secondary-chevron" aria-hidden="true">${faIconSvg('M6 9l6 6 6-6', 18)}</span>`;
      let body = $id('fa-modal-secondary-body');
      if (!body) {
        body = $el('div');
        body.id = 'fa-modal-secondary-body';
        body.className = 'fa-modal-secondary-body';
        drawer.appendChild?.(body);
      }
      return { drawer, summary, body };
    };
    const setSecondaryDrawerOpen = (isOpen) => {
      const { drawer } = ensureSecondaryDrawer();
      if (!drawer) return;
      drawer.open = Boolean(isOpen);
      if (isOpen) drawer.setAttribute?.('open', '');
      else drawer.removeAttribute?.('open');
    };
    const placeInSecondaryDrawer = (node, { prepend = false } = {}) => {
      if (!node || !modalCard) return;
      const { body } = ensureSecondaryDrawer();
      if (!body || node === body || node === modalCard) return;
      if (
        prepend &&
        body.insertBefore &&
        body.firstElementChild &&
        body.firstElementChild !== node
      ) {
        body.insertBefore(node, body.firstElementChild);
      } else {
        body.appendChild?.(node);
      }
    };

    modalCard?.classList?.[isWin ? 'add' : 'remove']?.('is-win');
    modalCard?.classList?.[isWin && suppressMotion ? 'add' : 'remove']?.('is-win-static');
    modalCard?.classList?.[isPartial ? 'add' : 'remove']?.('is-partial');
    const toneCls = isWin ? 'text-accent' : isPartial ? 'text-amber-400' : 'text-error';

    if (iconEl) {
      iconEl.setAttribute('aria-hidden', 'true');
      if (isWin) {
        iconEl.textContent = 'emoji_events';
      } else if (isPartial) {
        iconEl.textContent = 'military_tech';
      } else {
        iconEl.textContent = 'dangerous';
      }
      iconEl.className = `material-symbols-outlined text-6xl ${toneCls}`;
    }
    if (isWin && !suppressMotion && modalCard) {
      confettiHandle = spawnWinConfetti(modalCard);
    }
    const defaultTitle = isWin
      ? _tKey('outcome_win_title', 'COMPLETED!')
      : isPartial
        ? _tKey('outcome_partial_title', 'GRITTY FINISH!')
        : _tKey('outcome_loss_title', 'GAME OVER');
    const resolvedTitle = opts.title || defaultTitle;
    const defaultMsg = isWin
      ? ''
      : isPartial
        ? _tKey('outcome_partial_default_msg', `${opts.score}/${opts.maxScore}`, {
            score: opts.score,
            maxScore: opts.maxScore,
          })
        : _tKey('outcome_loss_default_msg', '');
    const resolvedMsg = opts.message || defaultMsg;

    if (titleEl) {
      titleEl.textContent = resolvedTitle;
      titleEl.className = `font-headline text-3xl sm:text-4xl uppercase italic tracking-wide ${toneCls}`;
    }
    if (msgEl) {
      msgEl.textContent = resolvedMsg;
    }

    // Zero-mistake Clean Sheet badge in the modal header
    const cleanSheetEarned = isCleanSheetWin(opts, isWin);
    let cleanSheetEl = $id('fa-modal-clean-sheet');
    if (cleanSheetEarned && modalCard && typeof document.createElement === 'function') {
      if (!cleanSheetEl) {
        cleanSheetEl = $el('div');
        cleanSheetEl.id = 'fa-modal-clean-sheet';
        cleanSheetEl.className = 'fa-clean-sheet-pill';
        const headerWrap = titleEl?.parentElement;
        if (headerWrap?.insertBefore && titleEl) {
          headerWrap.insertBefore(cleanSheetEl, titleEl.nextSibling || null);
        } else {
          modalCard.appendChild?.(cleanSheetEl);
        }
      }
      cleanSheetEl.classList?.remove?.('hidden');
      const cleanSheetCopy = _mPick(
        lang,
        'CLEAN SHEET · ZERO MISTAKES',
        'PORTERÍA A CERO · SIN FALLOS',
        'BALIZA A ZERO · SEM ERROS'
      );
      cleanSheetEl.textContent = _tKey('clean_sheet_badge', cleanSheetCopy);
    } else if (cleanSheetEl) {
      cleanSheetEl.classList?.add?.('hidden');
    }

    const numericScore = Number(opts.score);
    const numericMaxScore = Number(opts.maxScore);
    const hasNumericScore =
      opts.score !== undefined &&
      opts.maxScore !== undefined &&
      Number.isFinite(numericScore) &&
      Number.isFinite(numericMaxScore);
    const hasNumericStreak =
      opts.streak !== undefined && opts.streak !== null && Number.isFinite(Number(opts.streak));
    const countUpTargets = [];

    if (scoreEl) {
      scoreEl.className = `font-headline text-2xl sm:text-3xl tabular-nums ${isPartial ? 'text-amber-400' : isWin ? 'text-correct' : 'text-on-surface-variant'}`;
      if (opts.scoreText !== undefined && opts.scoreText !== null) {
        scoreEl.textContent = String(opts.scoreText);
      } else if (!opts.preserveScoreText) {
        if (!suppressMotion && isWin && hasNumericScore && numericScore > 0) {
          scoreEl.textContent = `0/${numericMaxScore}`;
          countUpTargets.push({
            el: scoreEl,
            from: 0,
            to: numericScore,
            format: (v) => `${v}/${numericMaxScore}`,
          });
        } else {
          scoreEl.textContent = `${opts.score}/${opts.maxScore}`;
        }
      }
    }
    const statsBox = resolveStatsBox();
    if (streakEl) {
      streakEl.classList?.add?.('tabular-nums');
      if (!suppressMotion && isWin && hasNumericStreak && Number(opts.streak) > 0) {
        streakEl.textContent = '0';
        countUpTargets.push({
          el: streakEl,
          from: 0,
          to: Number(opts.streak),
          format: (v) => String(v),
        });
      } else {
        streakEl.textContent = opts.streak;
      }
      const streakLabelEl = streakEl.previousElementSibling;
      if (
        streakLabelEl &&
        /^(streak|racha|sequência)$/i.test(String(streakLabelEl.textContent || '').trim())
      ) {
        streakLabelEl.textContent = uiT('win_streak', 'Win Streak');
      }
      // Subtle +1 streak increment pill on fresh win (skip for custom puzzles)
      let deltaEl = $id('fa-modal-streak-delta');
      const isCustomModal = Boolean(opts.isCustomPuzzle || window.__FA_CUSTOM_PUZZLE__?.active);
      const showDelta =
        !isCustomModal && isWin && !isRestore && hasNumericStreak && Number(opts.streak) > 0;
      if (showDelta && streakEl.parentElement && typeof document.createElement === 'function') {
        if (!deltaEl) {
          deltaEl = $el('span');
          deltaEl.id = 'fa-modal-streak-delta';
          deltaEl.className = 'fa-modal-streak-delta';
          deltaEl.setAttribute?.('aria-hidden', 'true');
          deltaEl.textContent = '+1';
          streakEl.parentElement.appendChild?.(deltaEl);
        }
        deltaEl.classList?.remove?.('hidden');
      } else if (deltaEl) {
        deltaEl.classList?.add?.('hidden');
      }
    }
    if (countUpTargets.length) {
      runCountUp(countUpTargets, COUNTUP_DURATION_MS);
    }

    // Arcade Streak, Freeze Count, & Milestone Detection (3, 7, 14, 30, 50, 100 days)
    let arcadeStreakMilestone = null;
    const renderArcadeStreakRow = ({ isRollover = false } = {}) => {
      if (!modalCard) return;
      const lastUpdate = isRollover ? null : getLastArcadeStreakUpdate();
      const metrics = computeArcadeStreakMetrics(readAllDailyGameRecords());
      const curArcade =
        !isRollover && Number.isFinite(opts.arcadeStreak)
          ? Number(opts.arcadeStreak)
          : Math.max(metrics.currentArcadeStreak, lastUpdate?.current || 0);
      const bestArcade = Math.max(metrics.bestArcadeStreak, curArcade);
      const freezes =
        !isRollover && Number.isFinite(opts.streakFreezes)
          ? Number(opts.streakFreezes)
          : (lastUpdate?.freezes ?? metrics.freezes);
      const maxFreezes = metrics.maxFreezes || 2;
      if (!isRollover) {
        arcadeStreakMilestone = resolveArcadeStreakMilestoneValue(opts, lastUpdate, curArcade);
      }

      const showModalRepairStrip = Boolean(
        metrics.comebackStatus === 'repair_available' &&
        metrics.recoverableStreak > 0 &&
        !isArchivePath &&
        !isLeagueSession &&
        !isPassAndPlaySession &&
        !lastUpdate?.repaired &&
        !isStreakRiskDismissedToday()
      );
      const repairTarget = showModalRepairStrip
        ? resolveComebackCtaTarget('repair_available', { lang })
        : null;

      let arcadeRow = $id('modal-arcade-streak-row');
      if (
        curArcade > 0 ||
        freezes > 0 ||
        lastUpdate?.repaired ||
        lastUpdate?.freezeUsed ||
        showModalRepairStrip
      ) {
        if (!arcadeRow && typeof document.createElement === 'function') {
          arcadeRow = $el('div');
          arcadeRow.id = 'modal-arcade-streak-row';
          arcadeRow.className = 'fa-modal-arcade-streak';
          const anchor = statsBox?.parentElement === modalCard ? statsBox.nextSibling : null;
          if (anchor && modalCard.insertBefore) modalCard.insertBefore(arcadeRow, anchor);
          else modalCard.appendChild?.(arcadeRow);
        }
        if (arcadeRow) {
          arcadeRow.classList?.remove('hidden');
          const playedStreakLbl = uiT('played_streak', 'Played Streak');
          const bestShortLbl = uiT('best_short', 'Best');
          const freezeLbl = uiT('streak_freezes_label', 'Freezes');
          const statusTags = [];
          if (lastUpdate?.freezeUsed) {
            statusTags.push(
              `<span class="fa-modal-streak-pill is-freeze">❄️ ${escapeStatsHtml(
                uiT('streak_freeze_used', 'Freeze applied')
              )}</span>`
            );
          }
          if (lastUpdate?.freezeEarned) {
            statusTags.push(
              `<span class="fa-modal-streak-pill is-earned">✨ ${escapeStatsHtml(
                uiT('streak_freeze_earned', '+1 Freeze earned')
              )}</span>`
            );
          }
          if (lastUpdate?.repaired) {
            statusTags.push(
              `<span class="fa-modal-streak-pill is-repaired">🔧 ${escapeStatsHtml(
                uiT('streak_repaired_msg', 'Yesterday repaired')
              )}</span>`
            );
          }
          let repairStripHtml = '';
          if (showModalRepairStrip && repairTarget?.href) {
            const repairPrompt =
              typeof FootyI18n !== 'undefined' && FootyI18n.trPlural
                ? FootyI18n.trPlural(
                    'streak_modal_repair_prompt',
                    metrics.recoverableStreak,
                    `Restore your ${metrics.recoverableStreak}-day streak`,
                    { count: metrics.recoverableStreak }
                  )
                : uiT(
                    Number(metrics.recoverableStreak) === 1
                      ? 'streak_modal_repair_prompt_one'
                      : 'streak_modal_repair_prompt',
                    { count: metrics.recoverableStreak },
                    `Restore your ${metrics.recoverableStreak}-day streak`
                  );
            const repairCtaLabel = uiT('streak_modal_repair_cta', 'Repair Yesterday');
            repairStripHtml =
              `<div id="modal-arcade-repair-strip" class="fa-modal-repair-strip" data-comeback-status="repair_available" role="status">` +
              `<span class="fa-modal-repair-copy"><span aria-hidden="true">🛠️</span> ${escapeStatsHtml(repairPrompt)}</span>` +
              `<a id="modal-arcade-repair-cta" href="${escapeStatsHtml(repairTarget.href)}" class="fa-modal-repair-cta" data-comeback-action="repair" data-repair-game="${escapeStatsHtml(repairTarget.gameId || '')}">${escapeStatsHtml(repairCtaLabel)} <span aria-hidden="true">→</span></a>` +
              `</div>`;
          }
          arcadeRow.innerHTML =
            `<div class="fa-modal-arcade-streak-main">` +
            `<span class="fa-modal-arcade-streak-stat">🔥 <span class="fa-modal-arcade-streak-lbl">${escapeStatsHtml(playedStreakLbl)}</span> <strong id="modal-arcade-streak-val" class="font-headline">${curArcade}</strong> <span class="fa-modal-arcade-streak-best">(${escapeStatsHtml(bestShortLbl)} ${bestArcade})</span></span>` +
            `<span id="modal-streak-freezes" class="fa-modal-freeze-badge" title="${escapeStatsHtml(freezeLbl)}">❄️ ${freezes}/${maxFreezes} ${escapeStatsHtml(freezeLbl)}</span>` +
            `</div>` +
            (statusTags.length
              ? `<div class="fa-modal-streak-pills">${statusTags.join('')}</div>`
              : '') +
            repairStripHtml;

          if (showModalRepairStrip && repairTarget?.href) {
            const todayKey = todayStr();
            const modalRepairViewKey = 'fa_streak_risk_banner_viewed_end_modal';
            let alreadyViewedToday = false;
            try {
              if (typeof sessionStorage !== 'undefined') {
                alreadyViewedToday = sessionStorage.getItem(modalRepairViewKey) === todayKey;
                if (!alreadyViewedToday) sessionStorage.setItem(modalRepairViewKey, todayKey);
              }
            } catch (_) {}
            if (!alreadyViewedToday) {
              trackEvent('streak_risk_banner_view', {
                surface: 'end_modal',
                reason: 'repair_available',
                arcade_streak: metrics.recoverableStreak,
                streak_freezes_remaining: freezes,
                date_key: todayKey,
                extraDetails: 'comeback_status: repair_available',
                ...(activeGameId ? { gameId: activeGameId } : {}),
              });
            }
            const repairCtaEl = arcadeRow.querySelector?.('#modal-arcade-repair-cta');
            if (repairCtaEl) {
              repairCtaEl.addEventListener?.('click', () => {
                trackEvent('streak_repair_cta_click', {
                  surface: 'end_modal',
                  reason: 'repair_available',
                  useBeacon: true,
                  arcade_streak: metrics.recoverableStreak,
                  to_game: repairTarget.gameId || '',
                  locale: lang,
                  date_key: todayKey,
                  extraDetails: 'comeback_status: repair_available',
                  ...(activeGameId ? { gameId: activeGameId } : {}),
                });
              });
            }
          }
        }
      } else if (arcadeRow) {
        arcadeRow.classList?.add('hidden');
      }

      // Legacy duplicate streak milestone node is consolidated into #fa-modal-milestone-banner
      $id('modal-streak-milestone')?.remove?.();
    };
    renderArcadeStreakRow({ isRollover: false });

    const toFiniteNum = (v) => {
      if (v === undefined || v === null || v === '') return null;
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    };
    if (bestEl) {
      const activeStreakNum = toFiniteNum(opts.streak) ?? 0;
      let rawBest = toFiniteNum(opts.bestStreak);
      if (rawBest === null) {
        try {
          rawBest =
            toFiniteNum(getActiveLobbyState()?.stats?.bestStreak) ??
            toFiniteNum(getActiveStorage()?.getStats?.()?.bestStreak);
        } catch (_) {}
      }
      bestEl.textContent = String(Math.max(0, activeStreakNum, rawBest ?? 0));
    }

    let timeWrap = $id('modal-time-wrap');
    if (resolvedSolveTimeSec !== null && statsBox) {
      if (!timeWrap && typeof document.createElement === 'function') {
        timeWrap = $el('div');
        timeWrap.id = 'modal-time-wrap';
        statsBox.appendChild?.(timeWrap);
      }
      if (timeWrap) {
        timeWrap.classList?.remove('hidden');
        const timeLabel = _tKey('modal_time_label', _mPick(getLocale(), 'Time', 'Tiempo', 'Tempo'));
        timeWrap.innerHTML =
          `<span class="block text-[10px] sm:text-xs font-mono uppercase tracking-widest text-on-surface-variant">${escapeStatsHtml(timeLabel)}</span>` +
          `<span id="modal-time" class="font-headline text-2xl sm:text-3xl text-accent tabular-nums">${formatSolveTime(resolvedSolveTimeSec)}</span>`;
      }
    } else if (timeWrap) {
      timeWrap.classList?.add('hidden');
    }

    // Legacy duplicate streak milestone strip is consolidated into #fa-modal-milestone-banner
    $id('fa-modal-streak-milestone')?.remove?.();

    if (cfg.extraInfoId && (opts.extraText || opts.extraPlayerName)) {
      const el = $id(cfg.extraInfoId);
      if (el) {
        const linkName = opts.extraPlayerName || opts.extraText;
        el.textContent = opts.extraText ?? opts.extraPlayerName ?? '';
        const _buildUrl = (pid) => {
          if (typeof window !== 'undefined' && window.FootyUI?.buildPlayerProfileUrl) {
            return window.FootyUI.buildPlayerProfileUrl(pid);
          }
          if (pid == null) return null;
          const sid = String(pid).trim();
          if (!/^[1-9]\d*$/.test(sid)) return null;
          const lang = getLocale();
          const tld = lang === 'es' ? 'es' : lang === 'pt' ? 'com.br' : 'com';
          return `https://www.transfermarkt.${tld}/profil/spieler/${sid}`;
        };
        const profileUrl = opts.extraPlayerId != null ? _buildUrl(opts.extraPlayerId) : null;
        if (profileUrl) {
          if (typeof window !== 'undefined' && window.FootyUI?.renderPlayerProfileLink) {
            el.innerHTML = window.FootyUI.renderPlayerProfileLink(linkName, opts.extraPlayerId);
          } else {
            const safeName = escapeStatsHtml(`${linkName ?? ''}`);
            const lang = getLocale();
            const fallbackAria =
              lang === 'es'
                ? `Ver perfil de ${linkName ?? ''} en Transfermarkt`
                : lang === 'pt'
                  ? `Ver perfil de ${linkName ?? ''} no Transfermarkt`
                  : `View ${linkName ?? ''} on Transfermarkt`;
            const aria = escapeStatsHtml(
              _tKey('player_profile_link_aria', fallbackAria, { name: `${linkName ?? ''}` })
            );
            const iconSvg = faIconSvg(
              'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14 21 3',
              12,
              'fa-player-profile-link__icon',
              '',
              2.25
            );
            el.innerHTML = `<a href="${profileUrl}" target="_blank" rel="noopener noreferrer" class="fa-player-profile-link" aria-label="${aria}"><span class="fa-player-profile-link__name">${safeName}</span>${iconSvg}</a>`;
          }
        }
      }
    }

    const isLiveBenchmarkEligible = Boolean(
      !activeLeague &&
      !isArchivePath &&
      !opts.isPassAndPlay &&
      !window.FootyPassAndPlay?.isActive?.() &&
      activeGameId &&
      resolvedPuzzleNum > 0
    );

    // Rarity Score Row (open-answer modes only)
    let rarityRow = $id('modal-rarity-row');
    if (Number.isFinite(opts.rarityScore) && modalCard) {
      if (!rarityRow) {
        rarityRow = $el('div');
        rarityRow.id = 'modal-rarity-row';
        rarityRow.className =
          'w-full bg-black/30 border border-white/10 rounded-2xl px-3.5 py-2.5 text-left space-y-1';
        modalCard.insertBefore(
          rarityRow,
          statsBox?.parentElement === modalCard ? statsBox.nextSibling : null
        );
      }
      rarityRow.classList.remove('hidden');
      if (
        typeof window !== 'undefined' &&
        window.FootyEngineKit &&
        !window.FootyEngineKit.renderModalRarityRow
      ) {
        window.FootyEngineKit.renderModalRarityRow = renderModalRarityRow;
      }
      renderModalRarityRow(rarityRow, {
        ...opts,
        liveBenchmarkEligible: isLiveBenchmarkEligible,
      });
    } else rarityRow?.classList?.add('hidden');

    // Turn-by-turn Guess & Clue Timeline Drawer (deductive & list modes)
    let timelineBox = $id('modal-guess-timeline');
    const guessHistory =
      Array.isArray(opts.guessHistory) && opts.guessHistory.length > 0 ? opts.guessHistory : null;
    if (
      guessHistory &&
      modalCard &&
      !OPEN_ANSWER_RARITY_MODES.has(String(activeGameId).toLowerCase())
    ) {
      if (!timelineBox && typeof document.createElement === 'function') {
        timelineBox = $el('section');
        timelineBox.id = 'modal-guess-timeline';
        timelineBox.className = 'fa-guess-timeline';
        const tAnchor =
          rarityRow && inCard(rarityRow) && !rarityRow.classList?.contains('hidden')
            ? rarityRow
            : statsBox && inCard(statsBox)
              ? statsBox
              : null;
        if (modalCard.insertBefore && tAnchor) {
          modalCard.insertBefore(timelineBox, tAnchor.nextSibling || null);
        } else {
          modalCard.appendChild?.(timelineBox);
        }
      }
      if (timelineBox) {
        timelineBox.classList?.remove('hidden');
        renderModalGuessTimeline(timelineBox, {
          ...opts,
          gameId: activeGameId,
          guessHistory,
        });
      }
    } else if (timelineBox) {
      timelineBox.classList?.add('hidden');
    }

    // Today's Community Benchmark Card (non-blocking async fetch after personal metrics render)
    const benchReqSeq = ++benchmarkSeq;
    let benchBox = $id('modal-community-benchmark');
    if (modalCard) {
      if (!benchBox && typeof document.createElement === 'function') {
        benchBox = $el('section');
        benchBox.id = 'modal-community-benchmark';
        benchBox.className = 'fa-community-bench fa-community-bench--modal hidden';
        const anchor =
          timelineBox && inCard(timelineBox) && !timelineBox.classList?.contains('hidden')
            ? timelineBox
            : rarityRow && inCard(rarityRow) && !rarityRow.classList?.contains('hidden')
              ? rarityRow
              : statsBox && inCard(statsBox)
                ? statsBox
                : null;
        if (modalCard.insertBefore && anchor) {
          modalCard.insertBefore(benchBox, anchor.nextSibling || null);
        } else {
          modalCard.appendChild?.(benchBox);
        }
      }
      if (benchBox) {
        benchBox.setAttribute?.('aria-label', uiT('b_t', "Today's Community"));
        benchBox.classList?.add('hidden');
        benchBox.innerHTML = '';
        if (isLiveBenchmarkEligible) {
          fetchDailyBenchmark(activeGameId, resolvedPuzzleNum, {
            surface: 'post_game_modal',
          }).then((bench) => {
            if (benchReqSeq !== benchmarkSeq || !bench) return;
            if (
              bench.ready &&
              bench.slotPicks &&
              typeof bench.slotPicks === 'object' &&
              rarityRow &&
              !rarityRow.classList?.contains('hidden') &&
              Number.isFinite(opts.rarityScore) &&
              Array.isArray(opts.pickBreakdown) &&
              opts.pickBreakdown.length > 0 &&
              OPEN_ANSWER_RARITY_MODES.has(String(activeGameId).toLowerCase())
            ) {
              const kit = typeof window !== 'undefined' && window.FootyEngineKit;
              if (kit?.computeRaritySummary && kit?.renderModalRarityRow) {
                const liveSummary = kit.computeRaritySummary(
                  opts.pickBreakdown,
                  opts.totalSlots || opts.maxScore || opts.pickBreakdown.length,
                  {
                    instantWin: Boolean(opts.instantWin || opts.didInstantWin),
                    liveSlotPicks: bench.slotPicks,
                    liveSampleCount: bench.sampleCount,
                  }
                );
                if (liveSummary && liveSummary.isLiveRarity) {
                  opts.rarityScore = liveSummary.rarityScore;
                  opts.rarityTierKey = liveSummary.rarityTierKey;
                  opts.rarityTier = liveSummary.rarityTier;
                  opts.rarestPick = liveSummary.rarestPick;
                  opts.isLiveRarity = true;
                  opts.liveSampleCount = liveSummary.liveSampleCount;
                  kit.renderModalRarityRow(rarityRow, liveSummary);
                  if (isChallengeRenderCurrent()) {
                    if (window.FootyUI?._challengeApi) {
                      renderH2HComparison(window.FootyUI._challengeApi);
                    } else if (runtimeState.activeChallenge) {
                      window.FootyUI?._loadChallenge?.()
                        .then((api) => {
                          if (api && isChallengeRenderCurrent()) renderH2HComparison(api);
                        })
                        .catch(() => {});
                    }
                    const openSheet = $id('fa-png-preview-sheet');
                    if (openSheet && !openSheet.classList?.contains?.('hidden')) {
                      openPngPreviewSheet(null, { refresh: true });
                    }
                  }
                }
              }
            }
            const html = renderCommunityBenchmarkHtml(bench, {
              gameId: activeGameId,
              puzzleNum: resolvedPuzzleNum,
              score: opts.score,
              maxScore: opts.maxScore,
            });
            if (!html) return;
            benchBox.innerHTML = html;
            benchBox.classList?.remove('hidden');
            trackEvent('community_benchmark_render', {
              gameId: activeGameId,
              puzzleNum: resolvedPuzzleNum,
              surface: 'post_game_modal',
              reason: bench.ready ? 'ready' : 'low_sample',
              method: bench._fromCache ? 'cache_hit' : 'network',
              locale: lang,
              is_live_rarity: Boolean(opts.isLiveRarity),
            });
          });
        }
      }
    }

    // Giphy GIF integration
    let gifContainer = $id(cfg.gifContainerId || 'modal-gif-container');
    let gifEl = $id(cfg.gifId || 'modal-gif');

    if (!gifContainer && modal && modalCard) {
      gifContainer = $el('div');
      gifContainer.id = cfg.gifContainerId || 'modal-gif-container';
      gifContainer.className =
        'w-full rounded-2xl overflow-hidden bg-black/60 border border-white/10 flex items-center justify-center relative my-2 sm:my-3';
      gifEl = $el('img');
      gifEl.id = cfg.gifId || 'modal-gif';
      gifEl.className = 'max-w-full rounded-xl';
      gifContainer.appendChild(gifEl);

      const gifAnchor =
        benchBox && inCard(benchBox)
          ? benchBox
          : rarityRow && inCard(rarityRow) && !rarityRow.classList?.contains('hidden')
            ? rarityRow
            : statsBox && inCard(statsBox)
              ? statsBox
              : null;
      if (gifAnchor) {
        placeAfter(modalCard, gifContainer, gifAnchor);
      } else {
        modalCard.appendChild(gifContainer);
      }
    }

    if (gifContainer && gifEl) {
      if (gifEl.getAttribute?.('alt') == null) {
        gifEl.alt = '';
        gifEl.setAttribute?.('alt', '');
      }
      gifContainer.classList.add('hidden');
      gifEl.src = '';
      // Ensure responsive non-crop classes if HTML already had fixed object-cover
      gifContainer.classList.remove('max-h-36');
      gifContainer.classList.add('max-h-48', 'sm:max-h-56');
      gifEl.classList.remove('object-cover', 'h-36', 'sm:h-44');
      gifEl.classList.add(
        'object-contain',
        'w-auto',
        'h-auto',
        'mx-auto',
        'max-h-48',
        'sm:max-h-56'
      );

      const query = buildGiphyQuery(opts);
      const showGif = (url) => {
        if (url) {
          gifEl.src = url;
          gifContainer.classList.remove('hidden');
        }
      };

      fetchGiphyGif(query, (gifUrl) => {
        if (gifUrl) {
          showGif(gifUrl);
        } else if (isPartial && query !== 'football applause') {
          fetchGiphyGif('football applause', showGif);
        } else if (opts.won && query !== 'soccer celebration') {
          // Fallback search if specific GIF not found
          fetchGiphyGif('soccer celebration', showGif);
        }
      });
    }

    // Results Emoji Preview Container
    let emojiPreviewEl = $id('modal-emoji-preview');
    const emojiGrid = opts.customEmojiGrid
      ? remapEmojiGrid(opts.customEmojiGrid)
      : ((typeof window < 'u' ? window : globalThis)?.FootyUI?.buildEmojiGrid?.(
          opts.score,
          opts.maxScore,
          opts.won,
          isPartial
        ) ?? '');
    const bitWrapper = $id('bit-wrapper');

    // Reset any prior manual copy box when opening modal fresh
    const existingManualCopyBox = $id('fa-manual-copy-box');
    if (existingManualCopyBox && existingManualCopyBox.classList) {
      existingManualCopyBox.classList.add('hidden');
    }

    if (!emojiPreviewEl && modal) {
      emojiPreviewEl = $el('div');
      emojiPreviewEl.id = 'modal-emoji-preview';
      emojiPreviewEl.className =
        'fa-modal-emoji-preview w-full py-2 px-3 bg-black/40 border border-white/10 rounded-xl text-center font-mono text-sm sm:text-base tracking-widest leading-normal text-white transition-all';
    }
    if (emojiPreviewEl && modalCard) {
      emojiPreviewEl.classList?.add?.('fa-modal-emoji-preview');
      if (inCard(statsBox)) {
        placeAfter(modalCard, emojiPreviewEl, statsBox);
      } else if (!inCard(emojiPreviewEl)) {
        const actionGroup =
          modal.querySelector('#modal-share-btn')?.parentElement ||
          modal.querySelector('.flex.gap-3.pt-1');
        if (inCard(actionGroup)) {
          modalCard.insertBefore(emojiPreviewEl, actionGroup);
        } else {
          modalCard.appendChild?.(emojiPreviewEl);
        }
      }
    }

    if (emojiPreviewEl) {
      const safeLeagueName = activeLeague?.leagueName
        ? escapeStatsHtml(String(activeLeague.leagueName).trim())
        : '';
      const cardLabel =
        resolvedPuzzleNum > 0
          ? safeLeagueName
            ? uiT(
                'share_card_league_permalink',
                { league: safeLeagueName, num: resolvedPuzzleNum },
                `${safeLeagueName} · #${resolvedPuzzleNum} PERMALINK`
              )
            : uiT(
                'share_card_permalink',
                { num: resolvedPuzzleNum },
                `YOUR SHARE CARD · #${resolvedPuzzleNum} PERMALINK`
              )
          : _mPick(lang, 'Your Share Card', 'Tu Tarjeta para Compartir', 'Seu Cartão de Resultado');
      const linkGlyph =
        resolvedPuzzleNum > 0
          ? ` ${faIconSvg(ICON_LINK, 13, 'inline-block align-middle opacity-75')}`
          : '';
      const pngBadgeLabel = _mPick(lang, 'PNG CARD', 'TARJETA PNG', 'CARTÃO PNG');
      const pngReadyLabel = _mPick(lang, 'READY', 'LISTA', 'PRONTO');
      const pngOpenAria = uiT(
        'png_preview_open_aria',
        _mPick(
          lang,
          'PNG Card Ready: Open scorecard preview',
          'Tarjeta PNG Lista: Abrir vista previa',
          'Cartão PNG Pronto: Abrir pré-visualização'
        )
      );
      const emojiShareAria = _mPick(
        lang,
        'Share emoji result',
        'Compartir resultado con emojis',
        'Compartilhar resultado com emojis'
      );
      const scoreBadge =
        opts.score !== undefined && opts.maxScore !== undefined
          ? `${opts.score}/${opts.maxScore}`
          : 'PNG';
      emojiPreviewEl.innerHTML = `<div class="text-[10px] uppercase font-mono tracking-widest text-on-surface-variant mb-1.5 flex items-center justify-center gap-1"><span>${cardLabel}</span>${linkGlyph}</div><div class="fa-emoji-preview-body"><button type="button" class="fa-emoji-preview-share" aria-label="${escapeStatsHtml(emojiShareAria)}"><span class="whitespace-pre-line font-medium" aria-hidden="true">${emojiGrid}</span></button><button type="button" class="fa-png-ready-badge" aria-label="${escapeStatsHtml(pngOpenAria)}"><span class="fa-png-mini-card" aria-hidden="true"><span class="fa-png-mini-bar"></span><span class="fa-png-mini-score" data-score="${escapeStatsHtml(scoreBadge)}"></span><span class="fa-png-mini-line"></span></span><span class="fa-png-ready-text"><span class="fa-png-ready-title">${escapeStatsHtml(pngBadgeLabel)}</span> <span class="fa-png-ready-sub">${escapeStatsHtml(pngReadyLabel)}</span></span></button></div>`;
      emojiPreviewEl.onclick = null;
      emojiPreviewEl.removeAttribute?.('title');
      const emojiShareBtn = emojiPreviewEl.querySelector?.('.fa-emoji-preview-share');
      if (emojiShareBtn) {
        emojiShareBtn.onclick = () =>
          window.FootyUI?.share?.({ ...opts, shareSurface: 'result_modal_emoji_preview' });
      }
    }

    // Hide any stale inline PNG preview sheet on modal show
    const stalePngSheet = $id('fa-png-preview-sheet');
    if (stalePngSheet) stalePngSheet.classList?.add?.('hidden');
    pngPreviewSeq += 1;
    pngPreviewOpenedAt = 0;
    pngPreviewEntrySource = '';

    // Share Action Row: 2x2 grid (SHARE | COPY / WHATSAPP | POST ON X) + full-width IMAGE preview button
    const shareBtn = $id('modal-share-btn');
    let copyBtn = $id('modal-copy-btn');
    let waBtn = $id('modal-whatsapp-btn');
    let xBtn = $id('modal-x-btn');
    let imageBtn = $id('modal-image-btn');
    const shareActionRow = shareBtn?.parentElement;

    if (shareActionRow) {
      const shareLabel = uiT('share', 'SHARE').toUpperCase();
      const imageLabel = uiT('img_btn', 'IMAGE').toUpperCase();
      const copyLabel = uiT('copy_btn', 'COPY');
      const xLabel = uiT(
        'x_btn',
        _mPick(lang, 'POST ON X', 'PUBLICAR EN X', 'PUBLICAR NO X')
      ).toUpperCase();
      const imageIconPath = 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3';
      const xIconSvg =
        '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>';
      const imageHtml = `${faIconSvg(imageIconPath, 15)} <span>${imageLabel}</span>`;
      const copyHtml = `${faIconSvg('M9 9h13v13H9zM5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1', 15)} <span>${copyLabel}</span>`;
      const xHtml = `${xIconSvg} <span>${escapeStatsHtml(xLabel)}</span>`;
      const btnBase =
        'py-2.5 px-3 font-headline text-xs uppercase rounded-xl active:scale-95 transition-all flex items-center justify-center gap-1.5';

      if (shareBtn) {
        shareBtn.innerHTML = `${faIconSvg(ICON_SHARE, 15)} <span>${shareLabel}</span>`;
      }

      const makeActionBtn = (id, cls, after) => {
        const b = $el('button');
        b.id = id;
        b.type = 'button';
        b.className = `${btnBase} ${cls}`;
        shareActionRow.insertBefore(b, after.nextSibling || null);
        return b;
      };

      if (!imageBtn) {
        imageBtn = makeActionBtn(
          'modal-image-btn',
          'bg-[#1c2026] border border-accent/50 text-white hover:bg-[#252a32]',
          shareBtn
        );
      }
      imageBtn.innerHTML = imageHtml;
      imageBtn.disabled = false;

      if (!copyBtn) {
        copyBtn = makeActionBtn(
          'modal-copy-btn',
          'bg-[#1c2026] border border-white/10 text-white hover:bg-[#252a32]',
          imageBtn
        );
      }
      copyBtn.classList?.remove?.('is-copied');
      copyBtn.removeAttribute?.('data-copied');
      copyBtn.innerHTML = copyHtml;
      copyBtn._faDefaultHtml = copyHtml;

      if (!waBtn) {
        waBtn = makeActionBtn(
          'modal-whatsapp-btn',
          'bg-[#1ce876] text-black sm:text-sm italic hover:brightness-110',
          copyBtn
        );
        waBtn.innerHTML = `${faIconSvg(ICON_CHAT, 15)} <span>WHATSAPP</span>`;
      }

      if (!xBtn) {
        xBtn = makeActionBtn(
          'modal-x-btn',
          'bg-[#16191c] border border-white/20 text-white hover:bg-[#23272c]',
          waBtn
        );
      }
      xBtn.innerHTML = xHtml;
      xBtn.removeAttribute?.('aria-label');

      // Keep DOM / keyboard focus order aligned with 2-row visual grid:
      // Row 1: SHARE | IMAGE — Row 2: COPY | WHATSAPP | POST ON X
      if (shareActionRow.appendChild) {
        [shareBtn, imageBtn, copyBtn, waBtn, xBtn].forEach((btn) => {
          if (btn && btn.parentElement === shareActionRow) {
            shareActionRow.appendChild(btn);
          }
        });
      }

      // Keep #modal-close-btn2 cleanly separated at bottom outside the secondary drawer
      const closeBtn2 = $id('modal-close-btn2');
      if (closeBtn2?.parentElement === shareActionRow && modalCard?.appendChild) {
        ensureBox('fa-modal-close-row', 'fa-modal-close-row').appendChild?.(closeBtn2);
      }

      shareActionRow.classList?.remove('fa-modal-secondary-actions');
      shareActionRow.classList?.add('fa-modal-share-actions');

      // Optional Display Name input stored in localStorage for outgoing challenge links
      if (modalCard && typeof document.createElement === 'function') {
        const nameWrap = ensureBox('fa-challenge-name-wrap', 'fa-challenge-name-wrap');
        const nameLabel = uiT('challenge_name_label', 'Your name');
        const namePlaceholder = uiT('challenge_name_placeholder', 'Optional (max 16)');
        nameWrap.innerHTML =
          `<label for="fa-challenge-name-input" class="fa-challenge-name-label">${escapeStatsHtml(nameLabel)}</label>` +
          `<input id="fa-challenge-name-input" type="text" maxlength="16" autocomplete="nickname" placeholder="${escapeStatsHtml(namePlaceholder)}" />`;
        placeInSecondaryDrawer(nameWrap);
        const nameInput = qId(nameWrap, 'fa-challenge-name-input');
        if (nameInput) {
          nameInput.value = getChallengeName();
          const syncName = () => setChallengeName(nameInput.value);
          if (typeof nameInput.addEventListener === 'function') {
            nameInput.addEventListener('input', syncName);
            nameInput.addEventListener('change', syncName);
          } else {
            nameInput.oninput = nameInput.onchange = syncName;
          }
        }
      }
    }

    // Head-to-Head Challenge Comparison Card (#fa-modal-h2h)
    const renderH2HComparison = (challengeApi) => {
      try {
        const activeChallenge = challengeApi.getActiveChallenge(
          activeGameId,
          resolvedPuzzleNum,
          meta.leagueSlug
        );
        const comparison =
          activeChallenge && opts.score !== undefined
            ? challengeApi.compareChallengeResults(
                {
                  gameId: activeGameId,
                  score: opts.score,
                  maxScore: opts.maxScore,
                  lives: opts.lives,
                  won: Boolean(opts.won),
                  outcome,
                  rarityScore: opts.rarityScore,
                  solveTimeSec: resolvedSolveTimeSec,
                },
                activeChallenge
              )
            : null;

        let h2hEl = $id('fa-modal-h2h');
        if (comparison && modal && modalCard && typeof document.createElement === 'function') {
          const safeFriendName = comparison.challengerName
            ? escapeStatsHtml(comparison.challengerName)
            : '';
          const friendLabel = safeFriendName || uiT('challenge_friend', 'Friend');
          const youLabel = uiT('challenge_you', 'You');
          const v = comparison.verdict;
          const verdictText =
            v === 'tie'
              ? uiT('challenge_h2h_tie', "It's a tie!")
              : v === 'win'
                ? safeFriendName
                  ? uiT(
                      'challenge_h2h_win_named',
                      { name: safeFriendName },
                      `You beat ${safeFriendName}!`
                    )
                  : uiT('challenge_h2h_win', 'You won the challenge!')
                : safeFriendName
                  ? uiT(
                      'challenge_h2h_loss_named',
                      { name: safeFriendName },
                      `${safeFriendName} wins!`
                    )
                  : uiT('challenge_h2h_loss', 'Challenger wins!');
          const challengeBackLabel = uiT('challenge_back_btn', 'Challenge Back');
          const h2hImageLabel = uiT('challenge_h2h_image_btn', 'Share Image');

          if (!h2hEl) {
            h2hEl = ensureBox(
              'fa-modal-h2h',
              '',
              inCard(emojiPreviewEl)
                ? emojiPreviewEl
                : inCard(shareActionRow)
                  ? shareActionRow
                  : null
            );
            h2hEl.setAttribute?.('role', 'region');
          }
          const tb = comparison.tieBreaker;
          const h2hRarityLabel = _mPick(lang, 'Rarity', 'Rareza', 'Raridade');
          const tieNote =
            tb === 'rarity' || tb === 'time'
              ? ` (${v === 'win' ? _mPick(lang, 'Won', 'Ganado', 'Venceu') : _mPick(lang, 'Lost', 'Perdido', 'Perdeu')} ${_mPick(lang, 'on', 'por', 'por')} ${tb === 'rarity' ? h2hRarityLabel : _mPick(lang, 'Time', 'Tiempo', 'Tempo')})`
              : '';
          const h2hCol = (lbl, sc, lv, out, r, tSec) => {
            const normOut = String(out || '')
              .trim()
              .toLowerCase();
            const isLoss = normOut === 'loss' || normOut === 'l';
            const fmt = challengeApi.formatChallengeStats({
              gameId: comparison.gameId || activeGameId,
              score: sc,
              maxScore: comparison.maxScore,
              lives: lv,
              outcome: out,
              lang,
            });
            return (
              `<div class="fa-h2h-col"><div class="fa-h2h-label">${lbl}</div>` +
              `<div class="fa-h2h-score">${escapeStatsHtml(fmt.scoreText)}</div>` +
              `${fmt.showLives && !isLoss ? `<div class="fa-h2h-lives">${fmt.livesText}</div>` : ''}` +
              `${Number.isFinite(r) ? `<div class="fa-h2h-lives">💎 ${h2hRarityLabel} ${Math.round(r)}</div>` : ''}` +
              `${posSec(tSec) ? `<div class="fa-h2h-lives">⏱ ${formatSolveTime(tSec)}</div>` : ''}</div>`
            );
          };
          h2hEl.className = `is-${v}`;
          h2hEl.setAttribute?.('data-verdict', v);
          h2hEl.setAttribute?.('aria-label', `${verdictText}${tieNote}`);
          h2hEl.innerHTML =
            `<div class="fa-h2h-verdict">${verdictText}${tieNote}</div><div class="fa-h2h-grid">` +
            `${h2hCol(escapeStatsHtml(youLabel), comparison.playerScore, comparison.playerLives, comparison.playerOutcome, comparison.playerRarity, comparison.playerTimeSec)}` +
            `<div class="fa-h2h-vs">VS</div>` +
            `${h2hCol(friendLabel, comparison.challengerScore, comparison.challengerLives, comparison.challengerOutcome, comparison.challengerRarity, comparison.challengerTimeSec)}</div>` +
            `<div class="fa-h2h-actions">` +
            `<button id="fa-challenge-back-btn" type="button">${faIconSvg(ICON_SHARE, 16)}<span>${escapeStatsHtml(challengeBackLabel)}</span></button>` +
            `<button id="fa-h2h-image-btn" type="button" class="fa-h2h-image-btn">${faIconSvg(ICON_DOWNLOAD, 15)}<span>${escapeStatsHtml(h2hImageLabel)}</span></button>` +
            `</div>`;

          const challengeBackBtn = qId(h2hEl, 'fa-challenge-back-btn');
          if (challengeBackBtn) {
            challengeBackBtn.onclick = (e) => {
              e?.preventDefault?.();
              window.FootyUI?.share?.(
                Object.assign({}, opts, {
                  h2h: { comparison },
                  shareSurface: 'result_modal_challenge_back',
                })
              );
            };
          }
          const h2hImgBtn = qId(h2hEl, 'fa-h2h-image-btn');
          if (h2hImgBtn) {
            h2hImgBtn.onclick = (e) => {
              e?.preventDefault?.();
              if (h2hImgBtn.disabled) return;
              const defaultHtml = h2hImgBtn.innerHTML;
              const waitLabel = uiT('img_wait', 'CREATING...');
              const savedLabel = uiT('img_saved', 'SAVED!');
              h2hImgBtn.disabled = true;
              h2hImgBtn.innerHTML = `${faIconSvg(ICON_DOWNLOAD, 15)}<span>${escapeStatsHtml(waitLabel)}</span>`;
              Promise.resolve(
                window.FootyUI?.shareImage?.(
                  Object.assign({}, opts, {
                    h2h: { comparison },
                    shareSurface: 'result_modal_h2h_image_btn',
                  })
                )
              )
                .then((res) => {
                  if (
                    res &&
                    (res.method === 'web_share_image' ||
                      (res.method === 'image_download' && res.downloaded !== false))
                  ) {
                    h2hImgBtn.innerHTML = `${faIconSvg(ICON_DOWNLOAD, 15)}<span>${escapeStatsHtml(savedLabel)}</span>`;
                    setTimeout(() => {
                      h2hImgBtn.innerHTML = defaultHtml;
                      h2hImgBtn.disabled = false;
                    }, 1400);
                  } else {
                    h2hImgBtn.innerHTML = defaultHtml;
                    h2hImgBtn.disabled = false;
                  }
                })
                .catch(() => {
                  h2hImgBtn.innerHTML = defaultHtml;
                  h2hImgBtn.disabled = false;
                });
            };
          }

          if (!isRestore && !hasTrackedChallengeEnd) {
            hasTrackedChallengeEnd = true;
            trackEvent('challenge_completed', {
              gameId: activeGameId,
              puzzleNum: resolvedPuzzleNum,
              score: opts.score,
              maxScore: opts.maxScore,
              lives: opts.lives,
              won: opts.won,
              outcome,
              challenge_result: comparison.verdict,
              tie_breaker: comparison.tieBreaker,
              challenger_rarity: comparison.challengerRarity,
              solve_time_sec: posSec(comparison.playerTimeSec) ?? resolvedSolveTimeSec ?? undefined,
              challenger_solve_time_sec: posSec(comparison.challengerTimeSec) ?? undefined,
              ..._extractModalRarityFields(opts),
            });
          }
        } else if (h2hEl) {
          h2hEl.classList?.add('hidden');
        }
      } catch (_) {}
    };

    const myChallengeSeq = ++challengeRenderSeq;
    let ocSubmittedForId = '';
    const isChallengeRenderCurrent = () =>
      myChallengeSeq === challengeRenderSeq && !modal?.classList?.contains('hidden');

    const isCustomPuzzleModal = Boolean(opts.isCustomPuzzle || window.__FA_CUSTOM_PUZZLE__?.active);

    if (isCustomPuzzleModal) {
      const h2hEl = $id('fa-modal-h2h');
      if (h2hEl) h2hEl.classList?.add('hidden');
    } else if (window.FootyUI?._challengeApi) {
      renderH2HComparison(window.FootyUI._challengeApi);
    } else if (runtimeState.activeChallenge) {
      window.FootyUI?._loadChallenge?.()
        .then((api) => {
          if (api && isChallengeRenderCurrent()) renderH2HComparison(api);
        })
        .catch(() => {});
    } else {
      const h2hEl = $id('fa-modal-h2h');
      if (h2hEl) h2hEl.classList?.add('hidden');
    }

    // Open Challenge End-Game Card (#fa-modal-open-challenge):
    // - If playing an active Open Challenge: auto-submit result & show live rank + Leaderboard + Copy Link
    // - Otherwise: show a clean "Create Open Challenge" CTA button so players can invite friends
    const renderOpenChallengeCard = (challengeApi, refreshOpts = {}) => {
      try {
        if (!modal || !modalCard || typeof document.createElement !== 'function') return;
        const activeOc = challengeApi?.getActiveOpenChallenge?.(
          activeGameId,
          resolvedPuzzleNum,
          meta.leagueSlug
        );
        const ocEl = ensureBox('fa-modal-open-challenge', 'fa-modal-open-challenge');
        placeInSecondaryDrawer(ocEl);
        ocEl.classList?.remove('hidden');
        if (activeOc) {
          setSecondaryDrawerOpen(true);
        }

        const drawActiveCard = (challenge, syncResult = null, cardOpts = {}) => {
          const ranked = challengeApi.rankOpenChallengeEntries(
            challenge.entries || [],
            challenge.gameId || activeGameId
          );
          const myPid = challengeApi.getOpenChallengeParticipantId();
          const myRow = ranked.find((r) =>
            typeof r.isMe === 'boolean' ? r.isMe : r.participantId === myPid
          );
          const total = ranked.length;
          const syncState = challengeApi.getOpenChallengeSyncState?.(challenge.id);
          const isPending =
            syncResult?.status === 'pending_sync' || syncState?.status === 'pending_sync';
          const isTerminalErr =
            Boolean(syncResult?.terminal) || syncState?.status === 'terminal_error';
          const errCode = syncResult?.errorCode || syncState?.errorCode || '';
          const needsName = Boolean(
            cardOpts?.needsName && cardOpts?.pendingEntry && !myRow && !isPending && !isTerminalErr
          );

          const _ocUiT = (k, en, es, pt, v) =>
            v ? uiT(k, v, _mPick(lang, en, es, pt)) : uiT(k, _mPick(lang, en, es, pt));
          const rankLabel = isPending
            ? _ocUiT(
                'oc_pending_badge',
                'Pending sync',
                'Sincronización pendiente',
                'Sincronização pendente'
              )
            : myRow
              ? _ocUiT(
                  'oc_modal_rank_of',
                  `Rank #${myRow.rank} of ${total}`,
                  `Puesto #${myRow.rank} de ${total}`,
                  `Posição #${myRow.rank} de ${total}`,
                  { rank: myRow.rank, total }
                )
              : needsName
                ? _ocUiT(
                    'oc_claim_badge',
                    'Post your score',
                    'Sube tu puntuación',
                    'Envie sua pontuação'
                  )
                : _ocUiT('oc_title', 'Open Challenge', 'Reto Abierto', 'Desafio Aberto');
          const boardLabel = _ocUiT(
            'oc_view_board',
            'View Leaderboard',
            'Ver Clasificación',
            'Ver Ranking'
          );
          const ocImageLabel = uiT('oc_share_image', 'Share Image');
          const copyLabel = _ocUiT('oc_copy_link', 'Copy Link', 'Copiar Enlace', 'Copiar Link');
          const retryLabel = _ocUiT('oc_retry_cta', 'Retry Sync', 'Reintentar', 'Tentar novamente');
          const creatorSub = _ocUiT(
            'oc_created_by',
            `Created by ${challenge.creatorName || ''}`,
            `Creado por ${challenge.creatorName || ''}`,
            `Criado por ${challenge.creatorName || ''}`,
            { name: challenge.creatorName || '' }
          );

          let syncNoticeHtml = '';
          if (isPending) {
            const pendingMsg =
              challengeApi.getOpenChallengeSyncCopy?.('transient') ||
              _mPick(
                lang,
                'Score saved locally — couldn’t reach the leaderboard yet.',
                'Puntuación guardada localmente — aún no se pudo conectar con la clasificación.',
                'Pontuação salva localmente — ainda não foi possível conectar ao ranking.'
              );
            syncNoticeHtml =
              `<div class="fa-modal-oc-sync-notice is-pending" role="status">` +
              `<span class="fa-modal-oc-sync-text">${escapeStatsHtml(pendingMsg)}</span>` +
              `<button id="fa-open-challenge-retry-btn" type="button" class="fa-oc-retry-btn">${faIconSvg(ICON_ROTATE_RIGHT, 14)}<span>${escapeStatsHtml(retryLabel)}</span></button>` +
              `</div>`;
          } else if (isTerminalErr) {
            const errMsg =
              syncResult?.message ||
              challengeApi.getOpenChallengeSyncCopy?.(errCode) ||
              _mPick(
                lang,
                'Your score couldn’t be added to the leaderboard.',
                'No se pudo añadir tu puntuación a la clasificación.',
                'Não foi possível adicionar sua pontuação ao ranking.'
              );
            syncNoticeHtml =
              `<div class="fa-modal-oc-sync-notice is-error" role="alert">` +
              `${faIconSvg(ICON_WARNING, 15, 'shrink-0')}` +
              `<span class="fa-modal-oc-sync-text">${escapeStatsHtml(errMsg)}</span>` +
              `</div>`;
          }

          let claimPromptHtml = '';
          if (needsName) {
            const claimPrompt = _ocUiT(
              'oc_claim_prompt',
              'Enter your name to post your score to the live leaderboard.',
              'Introduce tu nombre para subir tu puntuación a la clasificación en vivo.',
              'Digite seu nome para enviar sua pontuação ao ranking ao vivo.'
            );
            const nameLabel = _ocUiT('oc_name_label', 'Your display name', 'Tu nombre', 'Seu nome');
            const namePh = _ocUiT(
              'oc_name_placeholder',
              'Enter your name (max 16)',
              'Escribe tu nombre (máx. 16)',
              'Digite seu nome (máx. 16)'
            );
            const submitCta = _ocUiT('oc_claim_submit', 'Post Score', 'Subir', 'Enviar');
            const openJoinLabel = _ocUiT(
              'oc_claim_open_join',
              'Or open the Join dialog',
              'O abrir el diálogo para unirte',
              'Ou abrir a janela para entrar'
            );
            claimPromptHtml =
              `<div class="fa-modal-oc-claim">` +
              `<p class="fa-modal-oc-claim-copy">${escapeStatsHtml(claimPrompt)}</p>` +
              `<form id="fa-modal-oc-claim-form" class="fa-modal-oc-claim-form" novalidate>` +
              `<label for="fa-modal-oc-name-input" class="fa-oc-label fa-modal-oc-claim-label">${escapeStatsHtml(nameLabel)}</label>` +
              `<div class="fa-modal-oc-claim-row">` +
              `<input id="fa-modal-oc-name-input" class="fa-oc-input fa-modal-oc-claim-input" type="text" maxlength="16" autocomplete="nickname" placeholder="${escapeStatsHtml(namePh)}" required />` +
              `<button id="fa-modal-oc-claim-submit-btn" type="submit" class="fa-modal-oc-btn fa-modal-oc-btn--primary fa-modal-oc-claim-btn">${escapeStatsHtml(submitCta)}</button>` +
              `</div>` +
              `<p id="fa-modal-oc-name-error" class="fa-oc-error hidden" role="alert"></p>` +
              `<button id="fa-modal-oc-open-join-btn" type="button" class="fa-modal-oc-join-link">${escapeStatsHtml(openJoinLabel)}</button>` +
              `</form>` +
              `</div>`;
          }

          const boardBtnClass = needsName
            ? 'fa-modal-oc-btn fa-modal-oc-btn--full'
            : 'fa-modal-oc-btn fa-modal-oc-btn--primary';

          ocEl.className = `fa-modal-open-challenge is-active${isPending ? ' is-pending-sync' : isTerminalErr ? ' is-sync-error' : needsName ? ' is-needs-name' : ''}`;
          ocEl.innerHTML =
            `<div class="fa-modal-oc-head">` +
            `<span class="fa-modal-oc-badge${isPending ? ' is-pending' : ''}">${faIconSvg(isPending ? ICON_WARNING : ICON_EMOJI_EVENTS, 15)}<span>${escapeStatsHtml(rankLabel)}</span></span>` +
            `<span class="fa-modal-oc-sub">${escapeStatsHtml(creatorSub)}</span>` +
            `</div>` +
            syncNoticeHtml +
            claimPromptHtml +
            `<div class="fa-modal-oc-actions">` +
            `<button id="fa-open-challenge-view-board-btn" type="button" class="${boardBtnClass}">${faIconSvg(ICON_LEADERBOARD, 15)}<span>${escapeStatsHtml(boardLabel)}</span></button>` +
            `<button id="fa-open-challenge-image-btn" type="button" class="fa-modal-oc-btn">${faIconSvg(ICON_DOWNLOAD, 15)}<span>${escapeStatsHtml(ocImageLabel)}</span></button>` +
            `<button id="fa-open-challenge-copy-link-btn" type="button" class="fa-modal-oc-btn">${faIconSvg(ICON_LINK, 15)}<span>${escapeStatsHtml(copyLabel)}</span></button>` +
            `</div>`;

          if (needsName) {
            const claimForm = qId(ocEl, 'fa-modal-oc-claim-form');
            const claimInput = qId(ocEl, 'fa-modal-oc-name-input');
            const claimSubmitBtn = qId(ocEl, 'fa-modal-oc-claim-submit-btn');
            const claimErrEl = qId(ocEl, 'fa-modal-oc-name-error');
            const openJoinBtn = qId(ocEl, 'fa-modal-oc-open-join-btn');

            challengeApi.bindOpenChallengeNameInput?.(
              claimInput,
              claimErrEl,
              'fa-modal-oc-name-error'
            );

            if (openJoinBtn) {
              openJoinBtn.onclick = () => {
                challengeApi.openOpenChallengeModal({
                  mode: 'join',
                  challenge: runtimeState.activeOpenChallenge || challenge,
                  pendingEntry: cardOpts.pendingEntry,
                  triggerEl: openJoinBtn,
                  shareSurface: 'end_modal_claim',
                });
              };
            }

            if (claimForm) {
              let claimSubmitting = false;
              claimForm.onsubmit = (e) => {
                e?.preventDefault?.();
                if (claimSubmitting) return;
                const cleaned =
                  typeof challengeApi.validateOpenChallengeName === 'function'
                    ? challengeApi.validateOpenChallengeName(
                        claimInput,
                        claimErrEl,
                        'fa-modal-oc-name-error'
                      )
                    : challengeApi.sanitizeChallengeName?.(claimInput?.value || '') || '';
                if (!cleaned) return;
                if (challengeApi.hasSubmittedOpenChallenge?.(challenge.id)) {
                  drawActiveCard(runtimeState.activeOpenChallenge || challenge);
                  return;
                }
                claimSubmitting = true;
                challengeApi.setChallengeName?.(cleaned);
                const origSubmitText = claimSubmitBtn?.textContent || '';
                if (claimSubmitBtn) {
                  claimSubmitBtn.disabled = true;
                  claimSubmitBtn.textContent = _ocUiT(
                    'oc_claim_submitting',
                    'Posting...',
                    'Enviando...',
                    'Enviando...'
                  );
                }
                ocSubmittedForId = challenge.id;
                const payloadWithName = Object.assign({}, cardOpts.pendingEntry, {
                  playerName: cleaned,
                });
                Promise.resolve(
                  challengeApi.submitOpenChallengeEntry(challenge.id, payloadWithName, {
                    joinSurface: 'post_game_claim',
                  })
                )
                  .then((res) => {
                    if (res?.status === 'success' && res.challenge) {
                      if (runtimeState.pendingOpenChallengeEntry?.challengeId === challenge.id) {
                        runtimeState.pendingOpenChallengeEntry = null;
                      }
                      challengeApi.renderOpenChallengeBanner?.(res.challenge);
                      drawActiveCard(res.challenge, res);
                      qId(ocEl, 'fa-open-challenge-view-board-btn')?.focus?.();
                    } else if (res?.status === 'pending_sync' || res?.terminal) {
                      if (runtimeState.pendingOpenChallengeEntry?.challengeId === challenge.id) {
                        runtimeState.pendingOpenChallengeEntry = null;
                      }
                      drawActiveCard(res.challenge || challenge, res);
                      if (res?.status === 'pending_sync') {
                        window.FootyUI?.toast?.(
                          res.errorCode === 'rate_limited' && res.message
                            ? res.message
                            : _ocUiT(
                                'oc_submit_unsynced',
                                "Score saved on this device, but couldn't sync to the live leaderboard right now.",
                                'Puntuación guardada en este dispositivo, pero no se pudo sincronizar con la clasificación en vivo.',
                                'Pontuação salva neste dispositivo, mas não foi possível sincronizar com o ranking ao vivo.'
                              ),
                          'error'
                        );
                        qId(ocEl, 'fa-open-challenge-retry-btn')?.focus?.();
                      } else {
                        qId(ocEl, 'fa-open-challenge-view-board-btn')?.focus?.();
                      }
                    } else {
                      ocSubmittedForId = '';
                      claimSubmitting = false;
                      if (claimSubmitBtn) {
                        claimSubmitBtn.disabled = false;
                        claimSubmitBtn.textContent = origSubmitText;
                      }
                      if (claimErrEl) {
                        claimErrEl.textContent =
                          res?.message ||
                          _ocUiT(
                            'oc_name_required',
                            'Please enter your name to continue.',
                            'Por favor, introduce tu nombre para continuar.',
                            'Por favor, digite seu nome para continuar.'
                          );
                        claimErrEl.classList?.remove('hidden');
                      }
                      setFieldInvalid(claimInput, 'fa-modal-oc-name-error', true);
                      claimInput?.focus?.();
                    }
                  })
                  .catch(() => {
                    ocSubmittedForId = '';
                    claimSubmitting = false;
                    if (claimSubmitBtn) {
                      claimSubmitBtn.disabled = false;
                      claimSubmitBtn.textContent = origSubmitText;
                    }
                  });
              };
            }
          }

          const retryBtn = qId(ocEl, 'fa-open-challenge-retry-btn');
          if (retryBtn) {
            retryBtn.onclick = () => {
              retryBtn.disabled = true;
              retryBtn.innerHTML = `${faIconSvg(ICON_ROTATE_RIGHT, 14)}<span>${escapeStatsHtml(_ocUiT('oc_retrying', 'Syncing...', 'Sincronizando...', 'Sincronizando...'))}</span>`;
              Promise.resolve(
                challengeApi.retryPendingOpenChallengeSync?.(challenge.id, {
                  method: 'manual_retry',
                  shareSurface: 'end_modal',
                })
              )
                .then((res) => {
                  if (res?.status === 'success' && res.challenge) {
                    challengeApi.renderOpenChallengeBanner?.(res.challenge);
                    drawActiveCard(res.challenge, res);
                    window.FootyUI?.toast?.(
                      _ocUiT(
                        'oc_sync_success',
                        'Score synced to the leaderboard!',
                        '¡Puntuación sincronizada con la clasificación!',
                        'Pontuação sincronizada com o ranking!'
                      )
                    );
                  } else {
                    drawActiveCard(res?.challenge || challenge, res);
                    window.FootyUI?.toast?.(
                      res?.terminal || (res?.errorCode === 'rate_limited' && res?.message)
                        ? res.message
                        : _ocUiT(
                            'oc_sync_still_pending',
                            'Still couldn’t sync. We’ll keep your score queued.',
                            'Aún no se pudo sincronizar. Seguiremos intentando.',
                            'Ainda não foi possível sincronizar. Vamos manter sua pontuação na fila.'
                          ),
                      res?.errorCode === 'rate_limited' ? 'error' : undefined
                    );
                  }
                })
                .catch(() => drawActiveCard(challenge));
            };
          }

          const viewBtn = qId(ocEl, 'fa-open-challenge-view-board-btn');
          if (viewBtn) {
            viewBtn.onclick = () => {
              challengeApi.openOpenChallengeModal({
                mode: 'dashboard',
                challenge: runtimeState.activeOpenChallenge || challenge,
                triggerEl: viewBtn,
                shareSurface: 'end_modal',
              });
            };
          }
          const ocImgBtn = qId(ocEl, 'fa-open-challenge-image-btn');
          if (ocImgBtn) {
            ocImgBtn.onclick = (e) => {
              e?.preventDefault?.();
              if (ocImgBtn.disabled) return;
              const defaultHtml = ocImgBtn.innerHTML;
              const waitLabel = uiT('img_wait', 'CREATING...');
              const savedLabel = uiT('img_saved', 'SAVED!');
              ocImgBtn.disabled = true;
              ocImgBtn.innerHTML = `${faIconSvg(ICON_DOWNLOAD, 15)}<span>${escapeStatsHtml(waitLabel)}</span>`;
              const latestChallenge = runtimeState.activeOpenChallenge || challenge;
              Promise.resolve(
                window.FootyUI?.shareOpenChallengeImage?.({
                  challenge: latestChallenge,
                  shareSurface: 'end_modal',
                })
              )
                .then((res) => {
                  if (
                    res &&
                    (res.method === 'web_share_image' ||
                      (res.method === 'image_download' && res.downloaded !== false))
                  ) {
                    ocImgBtn.innerHTML = `${faIconSvg(ICON_DOWNLOAD, 15)}<span>${escapeStatsHtml(savedLabel)}</span>`;
                    setTimeout(() => {
                      ocImgBtn.innerHTML = defaultHtml;
                      ocImgBtn.disabled = false;
                    }, 1400);
                  } else {
                    ocImgBtn.innerHTML = defaultHtml;
                    ocImgBtn.disabled = false;
                  }
                })
                .catch(() => {
                  ocImgBtn.innerHTML = defaultHtml;
                  ocImgBtn.disabled = false;
                });
            };
          }
          const copyBtn = qId(ocEl, 'fa-open-challenge-copy-link-btn');
          if (copyBtn) {
            copyBtn.onclick = () => {
              const shareUrl = challengeApi.buildOpenChallengeUrl(challenge.id, {
                ...challenge,
                utmSource: 'copy_link',
              });
              Promise.resolve(challengeApi.copyTextToClipboard?.(shareUrl)).then((copied) => {
                if (copied) {
                  trackEvent('open_challenge_shared', {
                    gameId: challenge.gameId || activeGameId,
                    puzzleNum: challenge.puzzleNum || resolvedPuzzleNum,
                    challenge_id: challenge.id,
                    method: 'clipboard',
                    share_channel: 'copy_link',
                    share_surface: 'end_modal',
                    shareUrl,
                    extraDetails: `challenge_id: ${challenge.id} | share_channel: copy_link | share_surface: end_modal`,
                  });
                }
                window.FootyUI?.toast?.(challengeApi.getOpenChallengeCopyToast?.(copied));
              });
            };
          }
        };

        if (activeOc) {
          const alreadySubmitted = Boolean(challengeApi.hasSubmittedOpenChallenge?.(activeOc.id));
          const syncState = challengeApi.getOpenChallengeSyncState?.(activeOc.id);
          const hasPendingOrTerminal =
            syncState?.status === 'pending_sync' || syncState?.status === 'terminal_error';
          const entryPayload =
            opts.score !== undefined
              ? {
                  score: opts.score,
                  maxScore: opts.maxScore ?? 10,
                  lives: opts.lives ?? 0,
                  won: Boolean(opts.won),
                  outcome,
                  rarityScore: opts.rarityScore,
                  solveTimeSec: resolvedSolveTimeSec,
                  attempts: opts.attempts,
                }
              : null;
          const resolvedPlayerName =
            challengeApi.getOpenChallengePlayerName?.(activeOc.id) ||
            challengeApi.sanitizeChallengeName?.(challengeApi.getChallengeName?.() || '') ||
            '';

          if (entryPayload && !alreadySubmitted && !hasPendingOrTerminal && !resolvedPlayerName) {
            runtimeState.pendingOpenChallengeEntry = {
              challengeId: activeOc.id,
              entry: entryPayload,
            };
            drawActiveCard(activeOc, null, { needsName: true, pendingEntry: entryPayload });
          } else {
            drawActiveCard(activeOc);
            if (
              entryPayload &&
              ocSubmittedForId !== activeOc.id &&
              !alreadySubmitted &&
              !hasPendingOrTerminal &&
              !refreshOpts?.skipAutoSubmit &&
              resolvedPlayerName
            ) {
              if (runtimeState.pendingOpenChallengeEntry?.challengeId === activeOc.id) {
                runtimeState.pendingOpenChallengeEntry = null;
              }
              ocSubmittedForId = activeOc.id;
              Promise.resolve(
                challengeApi.submitOpenChallengeEntry(activeOc.id, entryPayload, {
                  joinSurface: 'post_game_auto_submit',
                })
              )
                .then((res) => {
                  if (res?.status === 'success' && res.challenge) {
                    challengeApi.renderOpenChallengeBanner?.(res.challenge);
                    drawActiveCard(res.challenge, res);
                  } else if (res?.errorCode === 'missing_player_name') {
                    ocSubmittedForId = '';
                    runtimeState.pendingOpenChallengeEntry = {
                      challengeId: activeOc.id,
                      entry: entryPayload,
                    };
                    drawActiveCard(activeOc, null, {
                      needsName: true,
                      pendingEntry: entryPayload,
                    });
                  } else if (res?.status === 'pending_sync' || res?.terminal) {
                    drawActiveCard(res.challenge || activeOc, res);
                    if (res?.status === 'pending_sync') {
                      window.FootyUI?.toast?.(
                        res.errorCode === 'rate_limited' && res.message
                          ? res.message
                          : uiT(
                              'oc_submit_unsynced',
                              _mPick(
                                lang,
                                "Score saved on this device, but couldn't sync to the live leaderboard right now.",
                                'Puntuación guardada en este dispositivo, pero no se pudo sincronizar con la clasificación en vivo.',
                                'Pontuação salva neste dispositivo, mas não foi possível sincronizar com o ranking ao vivo.'
                              )
                            ),
                        'error'
                      );
                    }
                  }
                })
                .catch(() => {});
            }
          }
        } else {
          const createLabel = uiT(
            'oc_modal_create_cta',
            _mPick(lang, 'Create Open Challenge', 'Crear Reto Abierto', 'Criar Desafio Aberto')
          );
          ocEl.className = 'fa-modal-open-challenge is-cta';
          ocEl.innerHTML =
            `<button id="fa-open-challenge-create-btn" type="button" class="fa-modal-oc-create-btn">` +
            `${faIconSvg(ICON_EMOJI_EVENTS, 16)}<span>${escapeStatsHtml(createLabel)}</span>` +
            `</button>`;
          const createBtn = qId(ocEl, 'fa-open-challenge-create-btn');
          if (createBtn) {
            createBtn.onclick = () => {
              const openFn = (api) =>
                api?.openOpenChallengeModal?.({
                  mode: 'create',
                  gameId: activeGameId,
                  puzzleNum: resolvedPuzzleNum,
                  leagueSlug: meta.leagueSlug,
                  triggerEl: createBtn,
                  entrySource: 'end_modal',
                  initialEntry:
                    opts.score !== undefined
                      ? {
                          score: opts.score,
                          maxScore: opts.maxScore ?? 10,
                          lives: opts.lives ?? 0,
                          won: Boolean(opts.won),
                          outcome,
                          rarityScore: opts.rarityScore,
                          solveTimeSec: resolvedSolveTimeSec,
                          attempts: opts.attempts,
                        }
                      : null,
                });
              if (challengeApi?.openOpenChallengeModal) {
                openFn(challengeApi);
              } else {
                window.FootyUI?._loadChallenge?.()
                  .then(openFn)
                  .catch(() => {});
              }
            };
          }
        }
      } catch (_) {}
    };

    const syncChallengeCards = (challengeApi, refreshOpts = {}) => {
      if (!challengeApi || !isChallengeRenderCurrent()) return;
      renderH2HComparison(challengeApi);
      renderOpenChallengeCard(challengeApi, refreshOpts);
    };
    currentRefreshCallback = syncChallengeCards;
    runtimeState.refreshModalChallengeCards = syncChallengeCards;

    if (isCustomPuzzleModal) {
      const ocEl = $id('fa-modal-open-challenge');
      if (ocEl) ocEl.classList?.add('hidden');
      if (modalCard && typeof document.createElement === 'function') {
        const customCtaWrap = ensureBox(
          'fa-modal-create-custom-wrap',
          'fa-modal-open-challenge is-cta'
        );
        customCtaWrap.classList?.remove('hidden');
        const studioHref = lang === 'es' ? '/es/jugar/crear/' : '/play/create/';
        const createOwnLabel = _mPick(
          lang,
          'Create Your Own Custom Puzzle',
          'Crea Tu Propio Reto Personalizado',
          'Crie Seu Próprio Desafio Personalizado'
        );
        customCtaWrap.innerHTML =
          `<a id="fa-modal-create-custom-btn" href="${studioHref}" class="fa-modal-oc-create-btn" style="text-decoration:none;">` +
          `${faIconSvg(ICON_EMOJI_EVENTS, 16)}<span>${escapeStatsHtml(createOwnLabel)}</span>` +
          `</a>`;
        placeInSecondaryDrawer(customCtaWrap);
        setSecondaryDrawerOpen(true);
      }
    } else {
      const customCtaWrap = $id('fa-modal-create-custom-wrap');
      if (customCtaWrap) customCtaWrap.classList?.add('hidden');
      if (window.FootyUI?._challengeApi) {
        renderOpenChallengeCard(window.FootyUI._challengeApi);
      } else if (runtimeState.activeOpenChallenge) {
        window.FootyUI?._loadChallenge?.()
          .then((api) => {
            if (api && isChallengeRenderCurrent()) renderOpenChallengeCard(api);
          })
          .catch(() => {});
      } else {
        renderOpenChallengeCard(null);
      }

      if (runtimeState.challengeInitPromise) {
        Promise.resolve(runtimeState.challengeInitPromise)
          .then((api) => {
            if (api) syncChallengeCards(api);
          })
          .catch(() => {});
      }
    }

    // Global Daily Leaderboard post-game opt-in prompt / auto-sync (daily games only)
    try {
      const existingLbEl = modal?.querySelector?.('#fa-modal-daily-lb');
      const isEligibleDaily =
        !isCustomPuzzleModal &&
        !opts.isBackInTime &&
        !meta.isBackInTime &&
        !meta.leagueSlug &&
        !window.FootyLeagueMode?.active &&
        !opts.isPassAndPlay &&
        !window.FootyPassAndPlay?.isActive?.() &&
        !window.FootyPassAndPlay?.active &&
        Boolean(activeGameId && activeGameId !== 'lobby');
      if (isEligibleDaily && modal) {
        let lbEl = existingLbEl;
        if (!lbEl && typeof document !== 'undefined') {
          lbEl = $el('div');
          lbEl.id = 'fa-modal-daily-lb';
          placeInSecondaryDrawer(lbEl);
        } else if (lbEl) {
          placeInSecondaryDrawer(lbEl);
        }
        if (lbEl) {
          const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
          const lbLang = lang;
          const lbOpts = {
            lang: lbLang,
            gameId: activeGameId,
            score: opts.score,
            maxScore: opts.maxScore,
            won: Boolean(opts.won || outcome === 'win'),
            isRestore,
          };
          const savedNick = getDailyLeaderboardNickname();
          if (savedNick) {
            lbEl.classList?.remove?.('hidden');
            const today = todayStr();
            const pendingPayload = {
              utcDate: today,
              nickname: savedNick,
              gameId: activeGameId,
              score: opts.score,
              maxScore: opts.maxScore,
              won: Boolean(opts.won || outcome === 'win'),
            };
            const runOptedInSync = () => {
              const onlineNow = typeof navigator === 'undefined' || navigator.onLine !== false;
              const seq = (lbEl._faLbSyncSeq = (lbEl._faLbSyncSeq || 0) + 1);
              if (!onlineNow) {
                enqueuePendingDailyLeaderboardSync({ ...pendingPayload, reason: 'offline' });
                renderPostGameLeaderboardPendingView(lbEl, savedNick, {
                  state: 'offline',
                  lang: lbLang,
                  onRetry: runOptedInSync,
                });
                return;
              }
              renderPostGameLeaderboardPendingView(lbEl, savedNick, {
                state: 'syncing',
                lang: lbLang,
              });
              Promise.resolve(
                window.FootyUI?.syncOptedInDailyScores?.({
                  lang: lbLang,
                  entrySource: 'post_game_modal',
                  utcDate: today,
                  gameId: activeGameId,
                  score: opts.score,
                  maxScore: opts.maxScore,
                  won: Boolean(opts.won || outcome === 'win'),
                })
              )
                .then((res) => {
                  if (lbEl._faLbSyncSeq !== seq) return;
                  if (res?.status === 'success') {
                    clearPendingDailyLeaderboardSync(today);
                    renderPostGameLeaderboardSyncedView(lbEl, savedNick, lbLang);
                  } else if (res?.status === 'skipped' && !hasPendingDailyLeaderboardSync(today)) {
                    renderPostGameLeaderboardSyncedView(lbEl, savedNick, lbLang);
                  } else {
                    const stillOffline =
                      typeof navigator !== 'undefined' && navigator.onLine === false;
                    enqueuePendingDailyLeaderboardSync({
                      ...pendingPayload,
                      reason: res?.code || (stillOffline ? 'offline' : 'sync_failed'),
                    });
                    renderPostGameLeaderboardPendingView(lbEl, savedNick, {
                      state: stillOffline ? 'offline' : 'failed',
                      lang: lbLang,
                      onRetry: runOptedInSync,
                    });
                  }
                })
                .catch(() => {
                  if (lbEl._faLbSyncSeq !== seq) return;
                  const stillOffline =
                    typeof navigator !== 'undefined' && navigator.onLine === false;
                  enqueuePendingDailyLeaderboardSync({
                    ...pendingPayload,
                    reason: stillOffline ? 'offline' : 'network_error',
                  });
                  renderPostGameLeaderboardPendingView(lbEl, savedNick, {
                    state: stillOffline ? 'offline' : 'failed',
                    lang: lbLang,
                    onRetry: runOptedInSync,
                  });
                });
            };

            if (isRestore) {
              if (hasPendingDailyLeaderboardSync(today)) {
                renderPostGameLeaderboardPendingView(lbEl, savedNick, {
                  state: isOnline ? 'failed' : 'offline',
                  lang: lbLang,
                  onRetry: runOptedInSync,
                });
              } else {
                renderPostGameLeaderboardSyncedView(lbEl, savedNick, lbLang);
              }
            } else if (!isOnline) {
              enqueuePendingDailyLeaderboardSync({ ...pendingPayload, reason: 'offline' });
              renderPostGameLeaderboardPendingView(lbEl, savedNick, {
                state: 'offline',
                lang: lbLang,
                onRetry: runOptedInSync,
              });
            } else {
              runOptedInSync();
            }
          } else if (isOnline) {
            lbEl.classList?.remove?.('hidden');
            const { form, input, btn, fb, feedbackId } = renderPostGameLeaderboardFormView(
              lbEl,
              lbLang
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
                  locale: lbLang,
                });
                if (fb) {
                  fb.textContent = trLeaderboard(
                    'lb_nickname_invalid',
                    'Enter a nickname (2–16 characters).',
                    'Introduce un apodo (2–16 caracteres).',
                    null,
                    lbLang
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
                  lbLang
                );
              }
              if (fb) fb.classList.add('hidden');

              const showLoadFailure = () => {
                trackEvent('daily_leaderboard_error', {
                  entry_source: 'post_game_modal',
                  surface: 'post_game_modal',
                  method: 'chunk_load',
                  reason: 'chunk_load_failed',
                  locale: lbLang,
                });
                if (btn) {
                  btn.disabled = false;
                  btn.textContent = origBtnText;
                }
                if (fb) {
                  fb.textContent = trLeaderboard(
                    'lb_submit_score_error',
                    'Could not save your score right now. Check your connection and try again.',
                    'No se pudo guardar tu puntuación ahora mismo. Comprueba tu conexión e inténtalo de nuevo.',
                    null,
                    lbLang,
                    'Não foi possível salvar sua pontuação agora. Verifique sua conexão e tente novamente.'
                  );
                  fb.classList.remove('hidden', 'is-ok');
                  fb.classList.add('is-error');
                }
                setFieldInvalid(input, feedbackId, true);
              };

              Promise.resolve(
                window.FootyUI?.renderPostGameLeaderboardCard?.(lbEl, {
                  ...lbOpts,
                  submitNickname: clean,
                  _submitUi: { btn, fb, input, feedbackId, origBtnText },
                })
              )
                .then((res) => {
                  if (res === undefined) showLoadFailure();
                })
                .catch(showLoadFailure)
                .finally(() => {
                  submitting = false;
                });
            });
          } else {
            lbEl.classList?.add?.('hidden');
            lbEl.innerHTML = '';
          }
        }
      } else if (existingLbEl) {
        existingLbEl.classList?.add?.('hidden');
        existingLbEl.innerHTML = '';
      }
    } catch (_) {}

    const bindShare = (btn, fn) => {
      if (btn)
        btn.onclick = (e) => {
          e.preventDefault();
          fn(e);
        };
    };

    const openPngPreviewSheet = (triggerEl, openOpts) => {
      const refresh = Boolean(openOpts && typeof openOpts === 'object' && openOpts.refresh);
      const explicitEntrySource =
        typeof openOpts === 'string'
          ? openOpts
          : openOpts && typeof openOpts === 'object'
            ? openOpts.entrySource || ''
            : '';
      const resolvedEntrySource =
        explicitEntrySource ||
        (refresh && pngPreviewEntrySource) ||
        (triggerEl === pngReadyBadgeBtn
          ? 'result_modal_png_ready_badge'
          : 'result_modal_image_btn');
      if (!modalCard || typeof document.createElement !== 'function') {
        window.FootyUI?.shareImage?.({
          ...opts,
          shareSurface: 'result_modal_image_btn',
          entrySource: resolvedEntrySource,
        });
        return;
      }

      const previewTitle = uiT('png_preview_title', 'YOUR SHARE CARD');
      const loadingLabel = uiT('png_preview_loading', 'Rendering PNG scorecard…');
      const saveLabel = uiT('png_save_btn', 'SAVE PNG');
      const shareImgLabel = uiT('png_share_btn', 'SHARE IMAGE');
      const closeAria = uiT('png_preview_close', 'Close PNG preview');
      const errLabel = uiT('img_err', 'PNG error.');

      let sheet = $id('fa-png-preview-sheet');
      if (!refresh && sheet && !sheet.classList?.contains?.('hidden') && triggerEl === imageBtn) {
        sheet.classList?.add?.('hidden');
        pngPreviewSeq += 1;
        trackPngPreviewClose('toggle_btn', resolvedEntrySource);
        triggerEl?.focus?.();
        return;
      }

      if (!refresh) {
        pngPreviewOpenedAt = Date.now();
        pngPreviewEntrySource = resolvedEntrySource;
        trackEvent('png_preview_open', {
          entry_source: resolvedEntrySource,
        });
      }

      if (!sheet) {
        sheet = $el('div');
        sheet.id = 'fa-png-preview-sheet';
        sheet.className = 'fa-png-preview-sheet';
      }
      const shareAnchorParent = shareActionRow?.parentElement;
      if (shareAnchorParent?.insertBefore) {
        if (sheet.parentElement && sheet.parentElement !== shareAnchorParent) {
          sheet.remove?.();
        }
        placeAfter(shareAnchorParent, sheet, shareActionRow);
      } else if (!sheet.parentElement) {
        modalCard.appendChild?.(sheet);
      }

      const revealPngPreviewSheet = (expectedSeq) => {
        if (refresh) return;
        if (expectedSeq !== undefined && expectedSeq !== pngPreviewSeq) return;
        if (sheet.classList?.contains?.('hidden')) return;
        const behavior = suppressMotion || prefersReducedMotion() ? 'auto' : 'smooth';
        if (
          typeof modalCard.getBoundingClientRect === 'function' &&
          typeof sheet.getBoundingClientRect === 'function'
        ) {
          const cardRect = modalCard.getBoundingClientRect();
          const sheetRect = sheet.getBoundingClientRect();
          if (cardRect.height > 0 && sheetRect.height > 0) {
            const winH =
              typeof window !== 'undefined' && window.innerHeight
                ? window.innerHeight
                : cardRect.bottom;
            const visibleBottom = Math.min(cardRect.bottom, winH);
            const pad = 12;
            let targetScrollTop = null;
            if (sheetRect.bottom > visibleBottom - 4) {
              targetScrollTop = modalCard.scrollTop + (sheetRect.bottom - visibleBottom) + pad;
            } else if (sheetRect.top < cardRect.top + 4) {
              targetScrollTop = modalCard.scrollTop - (cardRect.top - sheetRect.top) - pad;
            }
            if (targetScrollTop !== null) {
              const clampedTop = Math.max(0, targetScrollTop);
              if (typeof modalCard.scrollTo === 'function') {
                modalCard.scrollTo({ top: clampedTop, behavior });
              } else {
                modalCard.scrollTop = clampedTop;
              }
              return;
            }
            return;
          }
        }
        scrollToElement(sheet, { behavior, block: 'nearest' });
      };

      sheet.classList?.remove?.('hidden');
      sheet.setAttribute?.('role', 'region');
      sheet.setAttribute?.('aria-label', previewTitle);
      sheet.setAttribute?.('aria-busy', 'true');
      sheet.innerHTML =
        `<div class="fa-png-preview-head">` +
        `<h3 class="fa-png-preview-title">${escapeStatsHtml(previewTitle)}</h3>` +
        `<button id="fa-png-close-btn" type="button" class="fa-png-preview-close" aria-label="${escapeStatsHtml(closeAria)}"><span aria-hidden="true">×</span></button>` +
        `</div>` +
        `<div class="fa-png-preview-body">` +
        `<div id="fa-png-preview-stage" class="fa-png-preview-stage"><div class="fa-png-preview-loading">${escapeStatsHtml(loadingLabel)}</div></div>` +
        `<div class="fa-png-preview-actions">` +
        `<button id="fa-png-save-btn" type="button" class="fa-png-preview-btn fa-png-preview-btn--save" disabled>${escapeStatsHtml(saveLabel)}</button>` +
        `<button id="fa-png-share-btn" type="button" class="fa-png-preview-btn fa-png-preview-btn--share" disabled>${escapeStatsHtml(shareImgLabel)}</button>` +
        `</div>` +
        `</div>`;
      revealPngPreviewSheet();

      const closeBtn = qId(sheet, 'fa-png-close-btn');
      if (closeBtn) {
        closeBtn.onclick = (e) => {
          e?.preventDefault?.();
          sheet.classList?.add?.('hidden');
          pngPreviewSeq += 1;
          trackPngPreviewClose('close_btn', resolvedEntrySource);
          triggerEl?.focus?.();
        };
      }

      if (typeof window.FootyUI?.renderScorecardPreview !== 'function') {
        sheet.setAttribute?.('aria-busy', 'false');
        trackEvent('png_preview_error', {
          entry_source: resolvedEntrySource,
          outcome_reason: 'renderer_unavailable',
        });
        window.FootyUI?.shareImage?.({
          ...opts,
          shareSurface: 'result_modal_image_btn',
          entrySource: resolvedEntrySource,
        });
        return;
      }

      const myPreviewSeq = ++pngPreviewSeq;
      Promise.resolve(
        window.FootyUI.renderScorecardPreview({
          ...opts,
          shareSurface: 'result_modal_image_btn',
          entrySource: resolvedEntrySource,
        })
      )
        .then((preview) => {
          if (myPreviewSeq !== pngPreviewSeq) return;
          sheet.setAttribute?.('aria-busy', 'false');
          const stage = qId(sheet, 'fa-png-preview-stage');
          const saveBtn = qId(sheet, 'fa-png-save-btn');
          const shareImgBtn = qId(sheet, 'fa-png-share-btn');
          if (!preview || !preview.dataUrl) {
            trackEvent('png_preview_error', {
              entry_source: resolvedEntrySource,
              outcome_reason: 'empty_data_url',
            });
            if (stage) {
              stage.innerHTML = `<div class="fa-png-preview-loading">${escapeStatsHtml(errLabel)}</div>`;
            }
            return;
          }
          if (stage) {
            const imgAlt = preview.title || previewTitle;
            stage.innerHTML = `<img class="fa-png-preview-img" src="${preview.dataUrl}" alt="${escapeStatsHtml(imgAlt)}" />`;
            const previewImgEl = stage.querySelector?.('.fa-png-preview-img');
            const scheduleReveal = () => {
              if (typeof requestAnimationFrame === 'function') {
                requestAnimationFrame(() => revealPngPreviewSheet(myPreviewSeq));
              } else {
                revealPngPreviewSheet(myPreviewSeq);
              }
            };
            if (previewImgEl && previewImgEl.complete === false) {
              previewImgEl.addEventListener?.('load', scheduleReveal, { once: true });
            }
            scheduleReveal();
          }
          if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.onclick = (e) => {
              e?.preventDefault?.();
              if (saveBtn.disabled) return;
              saveBtn.disabled = true;
              Promise.resolve(preview.savePng())
                .catch(() => {})
                .finally(() => {
                  saveBtn.disabled = false;
                });
            };
          }
          if (shareImgBtn) {
            shareImgBtn.disabled = false;
            shareImgBtn.onclick = (e) => {
              e?.preventDefault?.();
              if (shareImgBtn.disabled) return;
              shareImgBtn.disabled = true;
              Promise.resolve(preview.sharePng())
                .catch(() => {})
                .finally(() => {
                  shareImgBtn.disabled = false;
                });
            };
          }
        })
        .catch(() => {
          if (myPreviewSeq !== pngPreviewSeq) return;
          sheet.setAttribute?.('aria-busy', 'false');
          trackEvent('png_preview_error', {
            entry_source: resolvedEntrySource,
            outcome_reason: 'render_exception',
          });
          const stage = qId(sheet, 'fa-png-preview-stage');
          if (stage) {
            stage.innerHTML = `<div class="fa-png-preview-loading">${escapeStatsHtml(errLabel)}</div>`;
          }
          window.FootyUI?.toast?.(errLabel, 'error');
        });
    };

    const pngReadyBadgeBtn = emojiPreviewEl?.querySelector?.('.fa-png-ready-badge');
    if (pngReadyBadgeBtn) {
      pngReadyBadgeBtn.onclick = (e) => {
        e?.preventDefault?.();
        openPngPreviewSheet(pngReadyBadgeBtn, 'result_modal_png_ready_badge');
      };
    }

    runtimeState._preloadShare?.();
    bindShare(waBtn, () =>
      window.FootyUI?.shareWhatsApp?.({ ...opts, shareSurface: 'result_modal_whatsapp_btn' })
    );
    bindShare(xBtn, () =>
      window.FootyUI?.shareX?.({ ...opts, shareSurface: 'result_modal_x_btn' })
    );
    bindShare(copyBtn, () =>
      window.FootyUI?.share?.({
        ...opts,
        forceClipboard: true,
        shareSurface: 'result_modal_copy_btn',
      })
    );
    bindShare(imageBtn, () => openPngPreviewSheet(imageBtn, 'result_modal_image_btn'));
    bindShare(shareBtn, () =>
      window.FootyUI?.share?.({ ...opts, shareSurface: 'result_modal_share_btn' })
    );

    // Daily Progress Bar + Primary Next-Game CTA (or League Pack Progress + Next League Puzzle CTA)
    // Anchored directly after #modal-emoji-preview (or statsBox fallback) so Share Card + Share Bar + CTA stay above the fold
    try {
      clearDailyCountdown();
      if (modal && modalCard && typeof document.createElement === 'function') {
        const actionAnchor =
          emojiPreviewEl && inCard(emojiPreviewEl)
            ? emojiPreviewEl
            : statsBox && inCard(statsBox)
              ? statsBox
              : null;
        let actionZone = $id('fa-modal-action-zone');
        if (!actionZone) {
          actionZone = $el('section');
          actionZone.id = 'fa-modal-action-zone';
          actionZone.className = 'fa-modal-action-zone';
        }
        actionZone.setAttribute?.(
          'aria-label',
          activeLeague
            ? uiT(
                'modal_league_action_zone_label',
                _mPick(
                  lang,
                  'Pack progress and next puzzle',
                  'Progreso de liga y siguiente juego',
                  'Progresso da liga e próximo desafio'
                )
              )
            : uiT(
                'modal_action_zone_label',
                _mPick(
                  lang,
                  'Daily progress and next puzzle',
                  'Progreso diario y siguiente juego',
                  'Progresso diário e próximo desafio'
                )
              )
        );
        if (actionAnchor) {
          placeAfter(modalCard, actionZone, actionAnchor);
        } else if (!inCard(actionZone)) {
          const fallbackBefore = inCard(shareActionRow) ? shareActionRow : null;
          if (modalCard.insertBefore && fallbackBefore) {
            modalCard.insertBefore(actionZone, fallbackBefore);
          } else {
            modalCard.appendChild?.(actionZone);
          }
        }

        let milestoneEl = $id('fa-modal-milestone-banner');
        const { allowMilestoneBanner, pendingUnlocks } = resolveMilestoneUnlocks({
          opts,
          activeLeague,
          isArchivePath,
          isPassAndPlaySession,
          isRestore,
          isWin,
          resolvedStreak,
          arcadeStreakMilestone,
          lastArcadeUpdate: getLastArcadeStreakUpdate(),
          consume: true,
        });
        if (pendingUnlocks.length > 0 && allowMilestoneBanner) {
          const primary = pendingUnlocks[0];
          const copy = getMilestoneCopy(primary, {
            lang,
            cleanSweepCount: primary.cleanSweepCount,
          });
          const eyebrow = uiT('m_eb', 'MILESTONE UNLOCKED');
          const shareBadgeLbl = uiT('m_sb', 'Share Badge');
          const moreCount = pendingUnlocks.length - 1;
          const morePillHtml =
            moreCount > 0 ? `<span class="fa-milestone-more-pill">+${moreCount}</span>` : '';
          const accentCls = primary.accent === 'amber' ? ' is-amber' : ' is-green';
          if (!milestoneEl) {
            milestoneEl = $el('div');
            milestoneEl.id = 'fa-modal-milestone-banner';
          }
          milestoneEl.setAttribute?.('role', 'status');
          milestoneEl.setAttribute?.('aria-live', 'polite');
          milestoneEl.setAttribute?.('data-badge-id', primary.id);
          if (primary.category === 'streak' && primary.target != null) {
            milestoneEl.setAttribute?.('data-milestone-tier', String(primary.target));
          } else {
            milestoneEl.removeAttribute?.('data-milestone-tier');
          }
          milestoneEl.className = `fa-modal-milestone-banner${accentCls}${suppressMotion ? ' is-static' : ''}`;
          milestoneEl.innerHTML =
            `<div class="fa-milestone-banner-main">` +
            `<div class="fa-milestone-banner-emblem${accentCls}">${getMilestoneIconSvg(primary.icon, 22)}</div>` +
            `<div class="fa-milestone-banner-copy">` +
            `<span class="fa-milestone-banner-eyebrow">${escapeStatsHtml(eyebrow)}${morePillHtml}</span>` +
            `<strong class="font-headline fa-milestone-banner-title">${escapeStatsHtml(copy.title)}</strong>` +
            `<span class="fa-milestone-banner-sub">${escapeStatsHtml(copy.criteria)}</span>` +
            `</div></div>` +
            `<button id="fa-modal-milestone-share-btn" type="button" class="fa-milestone-banner-share-btn" data-share-badge="${escapeStatsHtml(primary.id)}">${escapeStatsHtml(shareBadgeLbl)}</button>`;
          if (milestoneEl.parentElement !== actionZone) {
            actionZone.insertBefore?.(milestoneEl, actionZone.firstChild || null);
          }
          if (!isRestore) {
            FootyAnnouncer.announce(`${copy.title} ${copy.criteria}`, 'polite');
          }
          trackEvent('milestone_banner_shown', {
            ...(opts.gameId ? { gameId: opts.gameId } : {}),
            target: primary.id,
            total_count: pendingUnlocks.length,
            ...(primary.category ? { extraDetails: `category: ${primary.category}` } : {}),
            locale: lang,
          });
          const msShareBtn = qId(milestoneEl, 'fa-modal-milestone-share-btn');
          if (msShareBtn) {
            msShareBtn.onclick = () => {
              if (msShareBtn.disabled) return;
              const prevText = msShareBtn.textContent;
              msShareBtn.disabled = true;
              msShareBtn.textContent = uiT('img_wait', 'CREATING...');
              Promise.resolve(shareMilestoneCard(primary, { lang, shareSurface: 'end_modal' }))
                .then((res) => {
                  if (res && res.method !== 'error' && res.method !== 'cancelled') {
                    msShareBtn.textContent = uiT('img_saved', 'SAVED!');
                    setTimeout(() => {
                      msShareBtn.textContent = prevText;
                      msShareBtn.disabled = false;
                    }, 1400);
                  } else {
                    msShareBtn.textContent = prevText;
                    msShareBtn.disabled = false;
                  }
                })
                .catch(() => {
                  msShareBtn.textContent = prevText;
                  msShareBtn.disabled = false;
                });
            };
          }
        } else if (milestoneEl) {
          milestoneEl.classList?.add?.('hidden');
          milestoneEl.remove?.();
        }

        if (
          shareActionRow &&
          shareActionRow !== actionZone &&
          shareActionRow !== modalCard &&
          shareActionRow !== modal
        ) {
          actionZone.appendChild?.(shareActionRow);
        }

        let ctaWrap = $id('fa-modal-next-game-wrap');
        if (!ctaWrap) {
          ctaWrap = $el('div');
          ctaWrap.id = 'fa-modal-next-game-wrap';
          ctaWrap.className = 'fa-modal-next-cta-wrap';
        }
        actionZone.appendChild?.(ctaWrap);

        let progressEl = $id('fa-modal-daily-progress');
        if (!progressEl) {
          progressEl = $el('div');
          progressEl.id = 'fa-modal-daily-progress';
          progressEl.className = 'fa-modal-daily-progress';
        }
        actionZone.appendChild?.(progressEl);

        // Keep rarity breakdown, async community benchmark, GIF, and collapsible secondary drawer below action zone,
        // with #fa-modal-close-row preserved cleanly at the bottom outside the drawer.
        const { drawer: secondaryDrawer, body: secondaryBody } = ensureSecondaryDrawer();
        if (inCard(actionZone)) {
          let cursor = actionZone;
          if (rarityRow && rarityRow !== modalCard && !rarityRow.classList?.contains('hidden')) {
            placeAfter(modalCard, rarityRow, cursor);
            cursor = rarityRow;
          }
          if (benchBox && benchBox !== modalCard) {
            placeAfter(modalCard, benchBox, cursor);
            cursor = benchBox;
          }
          if (gifContainer && gifContainer !== modalCard) {
            placeAfter(modalCard, gifContainer, cursor);
            cursor = gifContainer;
          }
          if (secondaryDrawer && secondaryDrawer !== modalCard) {
            placeAfter(modalCard, secondaryDrawer, cursor);
            cursor = secondaryDrawer;
          }
          const closeRowNode = $id('fa-modal-close-row');
          if (closeRowNode && closeRowNode !== modalCard) {
            placeAfter(modalCard, closeRowNode, cursor);
          }
        }
        if (secondaryBody) {
          const arcadeRowNode = $id('modal-arcade-streak-row');
          const nameWrapNode = $id('fa-challenge-name-wrap');
          const ocNode = $id('fa-modal-open-challenge');
          const lbNode = $id('fa-modal-daily-lb');
          [arcadeRowNode, timelineBox, nameWrapNode, bitWrapper, ocNode, lbNode].forEach((node) => {
            if (node && node !== modalCard && node !== secondaryBody) {
              secondaryBody.appendChild?.(node);
            }
          });
        }
        const hasActiveOpenChallenge = Boolean(
          runtimeState.activeOpenChallenge ||
          window.FootyUI?._challengeApi?.getActiveOpenChallenge?.(
            activeGameId,
            resolvedPuzzleNum,
            meta.leagueSlug
          )
        );
        setSecondaryDrawerOpen(hasActiveOpenChallenge);

        const renderBar = (label, rightHtml, ariaLabel, max, val, pct) =>
          `<div class="fa-modal-daily-progress-header"><span class="fa-modal-daily-progress-count">${label}</span>` +
          `<span class="fa-modal-daily-progress-reset">${rightHtml}</span></div>` +
          `<div class="fa-modal-daily-progress-track"><div class="fa-modal-daily-progress-fill" role="progressbar" aria-label="${ariaLabel}" aria-valuemin="0" aria-valuemax="${max}" aria-valuenow="${val}" style="width: ${pct}%;"></div></div>`;
        const renderCta = (id, href, attr, title, pill) =>
          `<a id="${id}" href="${href}" class="fa-modal-next-cta" ${attr}><span class="fa-modal-next-cta-title">${title}</span><span class="fa-modal-next-cta-pill"><span>${pill}</span>${faIconSvg(ICON_ARROW_FORWARD, 15, 'fa-modal-next-cta-arrow shrink-0')}</span></a>`;
        if (activeLeague) {
          $id('fa-modal-reminder-card')?.remove?.();
          actionZone.classList?.remove?.('is-daily-sweep-active');
          ctaWrap.classList?.remove?.('has-sweep-sticky-cta');
          const leagueCta = resolveNextGameCta({
            activeGameId,
            isArchivePath,
            activeLeague,
            leagueApi,
            lang,
            getActiveLobbyState,
          });
          const slug = leagueCta.slug;
          const leagueName = leagueCta.leagueName;
          const total = leagueCta.total;
          const solved = leagueCta.solved;
          const isPackComplete = leagueCta.isPackComplete;
          const progressText = isPackComplete
            ? uiT(
                'league_pack_complete',
                { league: leagueName, completed: solved, total },
                `${leagueName} · PACK COMPLETE`
              )
            : uiT(
                'league_pack_progress_played',
                { league: leagueName, completed: solved, total },
                `${leagueName} · ${solved} / ${total} PLAYED`
              );
          const progressRightLabel = isPackComplete
            ? `${solved} / ${total}`
            : uiT('league_pack_progress_label', 'PACK PROGRESS');

          progressEl.setAttribute?.('data-league', slug);
          progressEl.innerHTML = renderBar(
            progressText,
            progressRightLabel,
            progressText,
            total,
            solved,
            Math.round((solved / total) * 100)
          );

          const hubUrl = escapeStatsHtml(leagueCta.hubUrl);
          const dailyUrl = escapeStatsHtml(leagueCta.dailyUrl);
          const hubLabel = leagueCta.hubLabel;
          const dailyLabel = leagueCta.dailyLabel;
          const leagueAttr = `data-league="${escapeStatsHtml(slug)}"`;
          const nextNum = leagueCta.nextNum;

          const bindLeagueCta = (elId, ev, toGame, extra) => {
            qId(ctaWrap, elId)?.addEventListener?.('click', () => {
              trackEvent(ev, {
                from_game: activeGameId || 'unknown',
                to_game: toGame,
                league_id: slug,
                locale: lang,
                extraDetails: `${extra} | pack_completed: ${solved}/${total}`,
              });
            });
          };

          if (leagueCta.kind === 'league_next') {
            ctaWrap.innerHTML =
              renderCta(
                'fa-modal-next-league-cta',
                escapeStatsHtml(leagueCta.href),
                leagueAttr,
                leagueCta.title,
                leagueCta.pill
              ) +
              `<a id="fa-modal-league-hub-link" href="${hubUrl}" class="fa-modal-league-hub-link" ${leagueAttr}>${faIconSvg(ICON_ARROW_BACK, 14)}<span>${hubLabel}</span></a>`;

            bindLeagueCta(
              'fa-modal-next-league-cta',
              'league_next_puzzle_cta_click',
              activeGameId || 'unknown',
              `surface: end_modal | next_puzzle: ${nextNum || ''}`
            );
            bindLeagueCta(
              'fa-modal-league-hub-link',
              'league_hub_cta_click',
              'leagues',
              'surface: end_modal_secondary'
            );
          } else {
            ctaWrap.innerHTML =
              renderCta(
                'fa-modal-league-hub-cta',
                hubUrl,
                leagueAttr,
                hubLabel,
                `${solved}/${total}`
              ) +
              `<a id="fa-modal-league-daily-link" href="${dailyUrl}" class="fa-modal-league-hub-link" ${leagueAttr}>${faIconSvg(ICON_SPORTS_SOCCER, 14)}<span>${dailyLabel}</span></a>`;

            bindLeagueCta(
              'fa-modal-league-hub-cta',
              'league_hub_cta_click',
              'leagues',
              'surface: end_modal'
            );
            bindLeagueCta(
              'fa-modal-league-daily-link',
              'league_daily_cta_click',
              activeGameId || 'unknown',
              'surface: end_modal_secondary'
            );
          }
        } else {
          const renderDailyProgressSection = (initialSnap) => {
            if (typeof stopDailyCountdown === 'function') {
              try {
                stopDailyCountdown();
              } catch (_) {}
              stopDailyCountdown = null;
            }
            const snapshot = initialSnap || FootyDailyProgress.getSnapshot(snapshotOpts());
            dailySnapshot = snapshot;
            const isDailySweep = Boolean(snapshot.allCompleted);
            const isBackInTimeModal = Boolean(opts.isBackInTime || meta.isBackInTime);
            const showSweepShareCtas = isDailySweep && !isBackInTimeModal;

            const playedLabel = isDailySweep
              ? _mPick(
                  lang,
                  `DAILY SWEEP ${snapshot.completed}/${snapshot.total}`,
                  `PLENO DIARIO ${snapshot.completed}/${snapshot.total}`,
                  `PLENO DIÁRIO ${snapshot.completed}/${snapshot.total}`
                )
              : uiT(
                  'daily_progress_played',
                  { completed: snapshot.completed, total: snapshot.total },
                  `${snapshot.completed} / ${snapshot.total} PLAYED TODAY`
                );
            const resetLabel = uiT('daily_reset_in', 'NEXT RESET IN');
            const reminderLabel = uiT('rem_cta', 'Set Daily Reminder');
            const initialCountdown = FootyDailyProgress.formatUtcCountdown();

            progressEl.classList?.[isDailySweep ? 'add' : 'remove']?.('is-daily-sweep');
            progressEl.classList?.[isDailySweep && suppressMotion ? 'add' : 'remove']?.(
              'is-daily-sweep-static'
            );
            actionZone.classList?.[showSweepShareCtas ? 'add' : 'remove']?.(
              'is-daily-sweep-active'
            );
            ctaWrap.classList?.[showSweepShareCtas ? 'add' : 'remove']?.('has-sweep-sticky-cta');
            shareBtn?.classList?.remove?.('is-daily-sweep-primary');

            // On 12/12 Daily Sweep (non-archive), elevate the sweep banner + scorecard share CTAs
            // above the single-game share buttons so both stay above the fold on mobile.
            if (showSweepShareCtas) {
              if (
                actionZone.insertBefore &&
                shareActionRow &&
                shareActionRow.parentElement === actionZone
              ) {
                actionZone.insertBefore(progressEl, shareActionRow);
                actionZone.insertBefore(ctaWrap, shareActionRow);
              } else if (actionZone.insertBefore && ctaWrap.parentElement === actionZone) {
                actionZone.insertBefore(progressEl, ctaWrap);
              }
            } else if (actionZone.appendChild) {
              if (shareActionRow && shareActionRow.parentElement === actionZone) {
                actionZone.appendChild(ctaWrap);
              }
              actionZone.appendChild(progressEl);
            }

            const resetTimerHtml = `<span class="fa-modal-daily-progress-reset">${resetLabel} <span id="fa-modal-reset-timer" class="fa-modal-reset-timer">${initialCountdown}</span></span>`;
            const reminderPrefs = getReminderPrefs();
            const isPushReminderActive = Boolean(reminderPrefs?.pushEnabled);
            const hasActiveReminder = Boolean(reminderPrefs?.addedAt || isPushReminderActive);
            const formatActiveReminderLabel = (prefs) =>
              prefs?.pushEnabled
                ? uiT('rem_push_active_short', { time: prefs.time }, `Push · ${prefs.time}`)
                : _mPick(
                    lang,
                    `Active · ${prefs.time}`,
                    `Activo · ${prefs.time}`,
                    `Ativo · ${prefs.time}`
                  );
            const buildActiveReminderBtnHtml = (prefs) =>
              `<button type="button" id="fa-modal-reminder-active" class="fa-modal-reminder-btn fa-modal-reminder-active">${faIconSvg(ICON_BELL, 12, 'shrink-0')}<span>${escapeStatsHtml(formatActiveReminderLabel(prefs))}</span></button>`;
            const reminderBtnHtml = hasActiveReminder
              ? buildActiveReminderBtnHtml(reminderPrefs)
              : '';

            const rolloverRefreshHtml =
              rolledOver && !isArchivePath && !activeLeague
                ? `<div id="fa-modal-rollover-banner" class="fa-modal-rollover-banner" role="status">` +
                  `<span class="fa-modal-rollover-title">${escapeStatsHtml(uiT('rollover_title', "Today's new puzzle is live!"))}</span>` +
                  `<button type="button" id="fa-modal-rollover-refresh-btn" class="fa-modal-rollover-refresh-btn">${escapeStatsHtml(uiT('rollover_cta', "Play Today's Puzzle"))}</button>` +
                  `</div>`
                : '';

            if (isDailySweep) {
              const segCount = Math.max(1, snapshot.total || 12);
              const sweepSegmentsHtml = Array.from(
                { length: segCount },
                () => '<span class="fa-modal-sweep-seg" aria-hidden="true"></span>'
              ).join('');
              progressEl.innerHTML =
                rolloverRefreshHtml +
                `<div class="fa-modal-daily-progress-header fa-modal-sweep-header">` +
                `<div class="fa-modal-daily-progress-meta">` +
                `<span class="fa-modal-daily-progress-count fa-modal-sweep-title">${faIconSvg(ICON_EMOJI_EVENTS, 16, 'fa-daily-sweep-icon shrink-0')}<span>${escapeStatsHtml(playedLabel)}</span></span>` +
                `${resetTimerHtml}</div>` +
                `<span class="fa-modal-reset-group">${reminderBtnHtml}</span></div>` +
                `<div class="fa-modal-sweep-segments" role="progressbar" aria-label="${escapeStatsHtml(playedLabel)}" aria-valuemin="0" aria-valuemax="${snapshot.total}" aria-valuenow="${snapshot.completed}">${sweepSegmentsHtml}</div>`;
            } else {
              progressEl.innerHTML =
                rolloverRefreshHtml +
                `<div class="fa-modal-daily-progress-header">` +
                `<div class="fa-modal-daily-progress-meta">` +
                `<span class="fa-modal-daily-progress-count">${playedLabel}</span>` +
                `${resetTimerHtml}</div>` +
                `<span class="fa-modal-reset-group">${reminderBtnHtml}</span></div>` +
                `<div class="fa-modal-daily-progress-track"><div class="fa-modal-daily-progress-fill" role="progressbar" aria-label="${playedLabel}" aria-valuemin="0" aria-valuemax="${snapshot.total}" aria-valuenow="${snapshot.completed}" style="width: ${snapshot.percent}%;"></div></div>`;
            }

            qId(progressEl, 'fa-modal-rollover-refresh-btn')?.addEventListener?.('click', () => {
              trackEvent('daily_rollover_modal_refresh', {
                from_game: activeGameId || 'unknown',
                locale: snapshot.locale,
              });
              window.location?.reload?.();
            });

            const timerEl = qId(progressEl, 'fa-modal-reset-timer');
            if (timerEl) {
              stopDailyCountdown = FootyDailyProgress.startUtcCountdown((formatted) => {
                timerEl.textContent = formatted;
              }, 1000);
            }

            const bindReminderActiveBtn = () => {
              const reminderActiveBtn = qId(progressEl, 'fa-modal-reminder-active');
              reminderActiveBtn?.addEventListener?.('click', () => {
                window.FootyUI?.openSettingsModal?.(reminderActiveBtn, {
                  focusSection: 'reminders',
                });
              });
            };
            bindReminderActiveBtn();

            let reminderCardEl = $id('fa-modal-reminder-card');
            if (hasActiveReminder) {
              reminderCardEl?.remove?.();
            } else {
              if (!reminderCardEl) {
                reminderCardEl = $el('div');
                reminderCardEl.id = 'fa-modal-reminder-card';
              }
              reminderCardEl.className = 'fa-modal-reminder-card';
              actionZone.appendChild?.(reminderCardEl);

              const trackInlineReminderClick = () => {
                trackEvent('reminder_cta_click', {
                  from_game: activeGameId || 'unknown',
                  daily_completed: snapshot.completed,
                  locale: snapshot.locale,
                  entry_source: 'result_modal_reminder_cta',
                });
              };

              const switchToActiveBadge = (prefs) => {
                reminderCardEl?.remove?.();
                const activeBtn = $el('button');
                activeBtn.type = 'button';
                activeBtn.id = 'fa-modal-reminder-active';
                activeBtn.className = 'fa-modal-reminder-btn fa-modal-reminder-active';
                activeBtn.innerHTML = `${faIconSvg(ICON_BELL, 12, 'shrink-0')}<span>${escapeStatsHtml(formatActiveReminderLabel(prefs))}</span>`;
                activeBtn.addEventListener?.('click', () => {
                  window.FootyUI?.openSettingsModal?.(activeBtn, {
                    focusSection: 'reminders',
                  });
                });
                const resetGroup = progressEl.querySelector?.('.fa-modal-reset-group');
                if (resetGroup) {
                  resetGroup.innerHTML = '';
                  resetGroup.appendChild?.(activeBtn);
                } else {
                  progressEl.appendChild?.(activeBtn);
                }
                for (const staleId of [
                  'fa-hub-reminder-chip',
                  'fa-streak-comeback-remind-btn',
                  'fa-streak-risk-remind-btn',
                  'stats-streak-risk-remind-btn',
                ]) {
                  $id(staleId)?.remove?.();
                }
              };

              const targetTime = reminderPrefs.time;
              const displayTime = formatReminderDisplayTime(targetTime, lang);
              const gcalUrl = buildGoogleCalendarUrl({ time: targetTime, lang });
              const cardTitle = uiT('rem_cta', reminderLabel);
              const icsLabel = _mPick(lang, '.ics', '.ics', '.ics');
              const gcalLabel = _mPick(lang, 'Google', 'Google', 'Google');
              const icsAriaLabel = uiT(
                'rem_ics',
                _mPick(
                  lang,
                  'Download .ics calendar reminder',
                  'Descargar recordatorio .ics',
                  'Baixar lembrete .ics'
                )
              );
              const gcalAriaLabel = _mPick(
                lang,
                'Add daily reminder to Google Calendar',
                'Añadir recordatorio diario a Google Calendar',
                'Adicionar lembrete diário ao Google Agenda'
              );
              const calendarFallbackHtml =
                `<div class="fa-modal-reminder-cal-row">` +
                `<button type="button" id="fa-modal-reminder-ics-btn" class="fa-modal-reminder-cal-btn" aria-label="${escapeStatsHtml(icsAriaLabel)}">${faIconSvg(_MODAL_ICON_CALENDAR, 14, 'shrink-0')}<span>${escapeStatsHtml(icsLabel)}</span></button>` +
                `<a id="fa-modal-reminder-gcal-btn" href="${escapeStatsHtml(gcalUrl)}" target="_blank" rel="noopener noreferrer" class="fa-modal-reminder-cal-btn" aria-label="${escapeStatsHtml(gcalAriaLabel)}">${faIconSvg(_MODAL_ICON_EXTERNAL_LINK, 14, 'shrink-0')}<span>${escapeStatsHtml(gcalLabel)}</span></a>` +
                `</div>`;

              const bindCalendarFallbacks = () => {
                qId(reminderCardEl, 'fa-modal-reminder-ics-btn')?.addEventListener?.(
                  'click',
                  () => {
                    trackInlineReminderClick();
                    downloadDailyReminderIcs({
                      time: targetTime,
                      lang,
                      entry_source: 'result_modal_reminder_cta',
                    });
                    switchToActiveBadge(getReminderPrefs());
                  }
                );
                qId(reminderCardEl, 'fa-modal-reminder-gcal-btn')?.addEventListener?.(
                  'click',
                  () => {
                    trackInlineReminderClick();
                    openGoogleCalendarReminder({
                      time: targetTime,
                      lang,
                      skipOpen: true,
                      entry_source: 'result_modal_reminder_cta',
                    });
                    switchToActiveBadge(getReminderPrefs());
                  }
                );
              };

              let inlinePushBusy = false;
              const renderInlineReminderCard = (mode, statusMsg = '') => {
                reminderCardEl.setAttribute?.('data-reminder-mode', mode);
                if (mode === 'push' || mode === 'error') {
                  const isError = mode === 'error';
                  const subCopy = isError
                    ? statusMsg
                    : _mPick(
                        lang,
                        `Daily alert · ${displayTime}`,
                        `Aviso diario · ${displayTime}`,
                        `Alerta diário · ${displayTime}`
                      );
                  const ctaText = isError
                    ? uiT('rem_push_retry', _mPick(lang, 'Retry', 'Reintentar', 'Tentar novamente'))
                    : _mPick(lang, 'Notify me', 'Activar', 'Ativar');
                  reminderCardEl.innerHTML =
                    `<div class="fa-modal-reminder-card-row">` +
                    `<div class="fa-modal-reminder-card-copy">` +
                    `<span class="fa-modal-reminder-card-title">${faIconSvg(ICON_BELL, 14, 'shrink-0')}<span>${escapeStatsHtml(cardTitle)}</span></span>` +
                    `<span class="fa-modal-reminder-card-desc${isError ? ' is-error' : ''}" role="${isError ? 'status' : 'note'}" aria-live="${isError ? 'polite' : 'off'}">${escapeStatsHtml(subCopy)}</span>` +
                    `</div>` +
                    `<button type="button" id="fa-modal-reminder-btn" class="fa-modal-reminder-primary-btn">${faIconSvg(ICON_BELL, 14, 'shrink-0')}<span>${escapeStatsHtml(ctaText)}</span></button>` +
                    `</div>` +
                    (isError ? calendarFallbackHtml : '');

                  const primaryBtn = qId(reminderCardEl, 'fa-modal-reminder-btn');
                  primaryBtn?.addEventListener?.('click', () => {
                    if (inlinePushBusy) return;
                    inlinePushBusy = true;
                    trackInlineReminderClick();
                    primaryBtn.disabled = true;
                    primaryBtn.setAttribute?.('aria-busy', 'true');
                    primaryBtn.innerHTML = `${faIconSvg(ICON_BELL, 14, 'shrink-0')}<span>${escapeStatsHtml(_mPick(lang, 'Saving...', 'Guardando...', 'Salvando...'))}</span>`;

                    Promise.resolve(
                      enablePushReminders({
                        time: targetTime,
                        lang,
                        entry_source: 'result_modal_reminder_cta',
                      })
                    )
                      .then((res) => {
                        inlinePushBusy = false;
                        if (res?.ok) {
                          const updatedPrefs = res.prefs || getReminderPrefs();
                          switchToActiveBadge(updatedPrefs);
                          FootyAnnouncer.announce(
                            _mPick(
                              lang,
                              `Daily reminder enabled for ${displayTime}.`,
                              `Recordatorio diario activado a las ${displayTime}.`,
                              `Lembrete diário ativado para ${displayTime}.`
                            ),
                            'polite'
                          );
                          return;
                        }
                        if (res?.reason === 'ios_not_standalone') {
                          renderInlineReminderCard('ios');
                          window.FootyUI?.showIOSInstallSheet?.({
                            entrySource: 'result_modal_reminder_cta',
                            fromManual: true,
                          });
                          return;
                        }
                        if (res?.reason === 'permission_denied') {
                          renderInlineReminderCard('denied');
                          FootyAnnouncer.announce(
                            _mPick(
                              lang,
                              'Notifications are blocked. Use calendar links below.',
                              'Notificaciones bloqueadas. Usa el calendario abajo.',
                              'Notificações bloqueadas. Use a agenda abaixo.'
                            ),
                            'polite'
                          );
                          return;
                        }
                        if (res?.reason === 'unsupported' || res?.reason === 'unconfigured') {
                          renderInlineReminderCard('calendar');
                          return;
                        }
                        if (res?.reason === 'permission_dismissed') {
                          renderInlineReminderCard('push');
                          return;
                        }
                        const errCopy =
                          res?.reason === 'offline'
                            ? _mPick(
                                lang,
                                'You are offline. Reconnect or add to calendar.',
                                'Sin conexión. Reconéctate o añade al calendario.',
                                'Você está offline. Reconecte-se ou adicione à agenda.'
                              )
                            : _mPick(
                                lang,
                                "Couldn't enable push. Retry or add to calendar.",
                                'No se pudo activar. Reintenta o añade al calendario.',
                                'Não foi possível ativar. Tente novamente ou use a agenda.'
                              );
                        renderInlineReminderCard('error', errCopy);
                        FootyAnnouncer.announce(errCopy, 'polite');
                      })
                      .catch(() => {
                        inlinePushBusy = false;
                        const errCopy = _mPick(
                          lang,
                          "Couldn't enable push. Retry or add to calendar.",
                          'No se pudo activar. Reintenta o añade al calendario.',
                          'Não foi possível ativar. Tente novamente ou use a agenda.'
                        );
                        renderInlineReminderCard('error', errCopy);
                        FootyAnnouncer.announce(errCopy, 'polite');
                      });
                  });
                  if (isError) bindCalendarFallbacks();
                  return;
                }

                if (mode === 'ios') {
                  const iosDesc = _mPick(
                    lang,
                    'Install to Home Screen for push alerts, or add to calendar:',
                    'Instala en inicio para avisos push, o añade al calendario:',
                    'Instale na tela inicial para alertas push ou use a agenda:'
                  );
                  const iosBtnLabel = _mPick(
                    lang,
                    'Install Steps',
                    'Cómo instalar',
                    'Como instalar'
                  );
                  reminderCardEl.innerHTML =
                    `<div class="fa-modal-reminder-card-row">` +
                    `<div class="fa-modal-reminder-card-copy">` +
                    `<span class="fa-modal-reminder-card-title">${faIconSvg(ICON_BELL, 14, 'shrink-0')}<span>${escapeStatsHtml(cardTitle)}</span></span>` +
                    `<span class="fa-modal-reminder-card-desc">${escapeStatsHtml(iosDesc)}</span>` +
                    `</div>` +
                    `<button type="button" id="fa-modal-reminder-btn" class="fa-modal-reminder-primary-btn">${faIconSvg(ICON_BELL, 14, 'shrink-0')}<span>${escapeStatsHtml(iosBtnLabel)}</span></button>` +
                    `</div>` +
                    calendarFallbackHtml;
                  qId(reminderCardEl, 'fa-modal-reminder-btn')?.addEventListener?.('click', () => {
                    trackInlineReminderClick();
                    window.FootyUI?.showIOSInstallSheet?.({
                      entrySource: 'result_modal_reminder_cta',
                      fromManual: true,
                    });
                  });
                  bindCalendarFallbacks();
                  return;
                }

                // 'denied' or 'calendar' (unsupported / unconfigured)
                const fallbackTitle =
                  mode === 'denied'
                    ? _mPick(lang, 'Alerts blocked', 'Sin avisos', 'Sem alertas')
                    : cardTitle;
                const fallbackDesc =
                  mode === 'denied'
                    ? _mPick(lang, 'Use calendar instead', 'Usa tu calendario', 'Use sua agenda')
                    : _mPick(
                        lang,
                        `Daily · ${displayTime}`,
                        `Diario · ${displayTime}`,
                        `Diário · ${displayTime}`
                      );
                reminderCardEl.innerHTML =
                  `<div class="fa-modal-reminder-card-row">` +
                  `<div class="fa-modal-reminder-card-copy">` +
                  `<span class="fa-modal-reminder-card-title">${faIconSvg(ICON_BELL, 14, 'shrink-0')}<span>${escapeStatsHtml(fallbackTitle)}</span></span>` +
                  `<span class="fa-modal-reminder-card-desc${mode === 'denied' ? ' is-warn' : ''}">${escapeStatsHtml(fallbackDesc)}</span>` +
                  `</div>` +
                  calendarFallbackHtml +
                  `</div>`;
                bindCalendarFallbacks();
              };

              const pushSupport = getPushSupportState({ allowRemoteVapidKey: true });
              if (pushSupport.reason === 'ios_not_standalone') {
                renderInlineReminderCard('ios');
              } else if (pushSupport.supported && pushSupport.permission !== 'denied') {
                renderInlineReminderCard('push');
              } else if (pushSupport.permission === 'denied') {
                renderInlineReminderCard('denied');
              } else {
                renderInlineReminderCard('calendar');
              }
            }

            const bindDailyCta = (id, ev, to, extraParams = {}) =>
              qId(ctaWrap, id)?.addEventListener?.('click', () =>
                trackEvent(ev, {
                  from_game: activeGameId || 'unknown',
                  to_game: to,
                  daily_completed: snapshot.completed,
                  locale: snapshot.locale,
                  ...extraParams,
                })
              );

            const dailyCta = resolveNextGameCta({
              activeGameId: rolledOver ? null : activeGameId,
              isArchivePath,
              puzzleNum: resolvedPuzzleNum,
              dayOffset: meta.dayOffset,
              getActiveStorage,
              activeLeague: null,
              leagueApi,
              lang,
              snapshot,
            });
            if (dailyCta && dailyCta.kind === 'daily_next') {
              const primaryStatus = snapshot.nextGame?.status || 'unplayed';
              const quickPicks = Array.isArray(snapshot.nextCandidates)
                ? snapshot.nextCandidates.slice(1, 3)
                : [];
              const inProgressTag = _mPick(lang, 'IN PROGRESS', 'EN CURSO', 'EM ANDAMENTO');
              const quickPicksAriaLabel = _mPick(
                lang,
                'More daily quick picks',
                'Más juegos diarios rápidos',
                'Mais jogos diários rápidos'
              );
              const quickPicksHtml = quickPicks.length
                ? `<div id="fa-modal-quick-picks" class="fa-modal-quick-picks${quickPicks.length === 1 ? ' fa-modal-quick-picks--single' : ''}" role="group" aria-label="${escapeStatsHtml(quickPicksAriaLabel)}">` +
                  quickPicks
                    .map((chip, idx) => {
                      const pickRank = idx + 2;
                      const chipStatus = chip.status || 'unplayed';
                      const chipIsResume = chipStatus === 'in_progress';
                      const statusHtml = chipIsResume
                        ? `<span class="fa-modal-quick-pick-status">${escapeStatsHtml(inProgressTag)}</span>`
                        : '';
                      return (
                        `<a id="fa-modal-quick-pick-${pickRank}" href="${chip.url}" class="fa-modal-quick-pick${chipIsResume ? ' is-resume' : ''}" ` +
                        `data-game-id="${chip.id}" data-cta-slot="quick_pick" data-pick-rank="${pickRank}" data-target-status="${chipStatus}">` +
                        `<span class="fa-modal-quick-pick-title">${escapeStatsHtml(chip.title)}</span>` +
                        `${statusHtml}</a>`
                      );
                    })
                    .join('') +
                  `</div>`
                : '';

              const moveQuickPicksToDrawer = Boolean(
                quickPicksHtml && isMobileModalViewport() && secondaryBody
              );
              const existingDrawerQuickPicks = $id('fa-modal-quick-picks-drawer-wrap');
              if (existingDrawerQuickPicks) {
                existingDrawerQuickPicks.innerHTML = '';
                existingDrawerQuickPicks.classList?.add?.('hidden');
              }

              ctaWrap.innerHTML =
                renderCta(
                  'fa-modal-next-game-cta',
                  dailyCta.href,
                  `data-game-id="${dailyCta.gameId}" data-cta-slot="primary" data-pick-rank="1" data-target-status="${primaryStatus}"${dailyCta.isResume ? ' data-cta-mode="resume"' : ''}`,
                  dailyCta.title,
                  dailyCta.pill
                ) + (moveQuickPicksToDrawer ? '' : quickPicksHtml);

              let quickPicksHost = ctaWrap;
              if (moveQuickPicksToDrawer) {
                let drawerQpWrap = existingDrawerQuickPicks;
                if (!drawerQpWrap) {
                  drawerQpWrap = $el('div');
                  drawerQpWrap.id = 'fa-modal-quick-picks-drawer-wrap';
                  drawerQpWrap.className = 'fa-modal-quick-picks-drawer-wrap';
                }
                drawerQpWrap.classList?.remove?.('hidden');
                drawerQpWrap.innerHTML = quickPicksHtml;
                placeInSecondaryDrawer(drawerQpWrap, { prepend: true });
                quickPicksHost = drawerQpWrap;
              }

              bindDailyCta('fa-modal-next-game-cta', 'next_game_cta_click', dailyCta.gameId, {
                cta_slot: 'primary',
                pick_rank: 1,
                target_status: primaryStatus,
                rec_reason: snapshot.nextGame?.recReason || dailyCta.recReason || 'daily_rotation',
              });
              quickPicks.forEach((chip, idx) => {
                const pickRank = idx + 2;
                qId(quickPicksHost, `fa-modal-quick-pick-${pickRank}`)?.addEventListener?.(
                  'click',
                  () =>
                    trackEvent('next_game_cta_click', {
                      from_game: activeGameId || 'unknown',
                      to_game: chip.id,
                      daily_completed: snapshot.completed,
                      locale: snapshot.locale,
                      cta_slot: 'quick_pick',
                      pick_rank: pickRank,
                      target_status: chip.status || 'unplayed',
                      rec_reason: chip.recReason || 'daily_rotation',
                    })
                );
              });
            } else if (
              dailyCta &&
              (dailyCta.kind === 'daily_all_done' || dailyCta.kind === 'archive_next')
            ) {
              const hubUrl =
                dailyCta.kind === 'daily_all_done'
                  ? dailyCta.href
                  : FootyDailyProgress.resolveHubUrl({ context: 'game', lang });
              if (showSweepShareCtas) {
                const shareScorecardLabel = uiT(
                  'modal_share_daily_scorecard_btn',
                  'SHARE DAILY SCORECARD'
                );
                const imageLabel = uiT('img_btn', 'IMAGE');
                const backToHubLabel = uiT('modal_back_to_hub_cta', 'BACK TO HUB');
                const downloadIconHtml = faIconSvg(ICON_DOWNLOAD, 16, 'shrink-0');
                const sweepArchiveNext = resolveNextArchivePuzzle({
                  activeGameId,
                  isArchivePath: false,
                  curNum: resolvedPuzzleNum,
                  dayOffset: meta.dayOffset,
                  getActiveStorage,
                });
                const hubLinkHtml = `<a id="fa-modal-all-done-cta" href="${hubUrl}" class="fa-modal-all-done-cta fa-modal-all-done-cta--secondary">${faIconSvg(ICON_HOME, 15, 'shrink-0')}<span>${escapeStatsHtml(backToHubLabel)}</span></a>`;
                let secondaryRowHtml = hubLinkHtml;
                if (sweepArchiveNext) {
                  const playArchiveLabel = _mPick(
                    lang,
                    'Play Archive',
                    'Jugar Archivo',
                    'Jogar Arquivo'
                  );
                  const archiveLinkHtml =
                    `<a id="fa-modal-sweep-archive-cta" href="${sweepArchiveNext.href}" class="fa-modal-all-done-cta fa-modal-all-done-cta--secondary fa-modal-sweep-archive-cta" ` +
                    `data-game-id="${activeGameId}" data-puzzle-num="${sweepArchiveNext.puzzleNum}" data-days-ago="${sweepArchiveNext.daysAgo}">` +
                    `${faIconSvg(ICON_HISTORY, 15, 'shrink-0')}<span>${escapeStatsHtml(playArchiveLabel)}</span></a>`;
                  secondaryRowHtml = `<div class="fa-modal-sweep-secondary-row">${archiveLinkHtml}${hubLinkHtml}</div>`;
                }
                ctaWrap.innerHTML =
                  `<div class="fa-modal-sweep-cta-row">` +
                  `<button id="fa-modal-share-scorecard-btn" type="button" class="fa-modal-share-scorecard-btn is-daily-sweep-primary">${faIconSvg(ICON_SHARE, 16, 'shrink-0')}<span>${escapeStatsHtml(shareScorecardLabel)}</span></button>` +
                  `<button id="fa-modal-share-scorecard-image-btn" type="button" class="fa-modal-share-scorecard-image-btn">${downloadIconHtml}<span>${escapeStatsHtml(imageLabel)}</span></button>` +
                  `</div>` +
                  secondaryRowHtml;

                if (sweepArchiveNext) {
                  qId(ctaWrap, 'fa-modal-sweep-archive-cta')?.addEventListener?.('click', () => {
                    trackEvent('archive_replay_click', {
                      game_id: activeGameId,
                      days_ago: sweepArchiveNext.daysAgo,
                      extraDetails: 'surface: daily_sweep_modal_secondary',
                    });
                  });
                }

                const resolveSweepStreak = () => Number(getArcadeStreakState()?.current) || 0;

                const sweepShareBtn = qId(ctaWrap, 'fa-modal-share-scorecard-btn');
                sweepShareBtn?.addEventListener?.('click', () => {
                  shareDailyScorecard({
                    snapshot,
                    arcadeStreak: resolveSweepStreak(),
                    lang,
                    shareSurface: 'modal_daily_sweep_scorecard',
                    triggerEl: sweepShareBtn,
                  });
                });

                const sweepImageBtn = qId(ctaWrap, 'fa-modal-share-scorecard-image-btn');
                sweepImageBtn?.addEventListener?.('click', () => {
                  if (sweepImageBtn.disabled) return;
                  const defaultHtml = sweepImageBtn.innerHTML;
                  const waitLabel = uiT('img_wait', 'CREATING...');
                  const savedLabel = uiT('img_saved', 'SAVED!');
                  const restore = () => {
                    sweepImageBtn.innerHTML = defaultHtml;
                    sweepImageBtn.disabled = false;
                  };
                  sweepImageBtn.disabled = true;
                  sweepImageBtn.innerHTML = `${downloadIconHtml}<span>${escapeStatsHtml(waitLabel)}</span>`;
                  Promise.resolve(
                    shareDailyScorecardImage({
                      snapshot,
                      arcadeStreak: resolveSweepStreak(),
                      lang,
                      shareSurface: 'modal_daily_sweep_scorecard_image',
                    })
                  )
                    .then((res) => {
                      if (
                        res &&
                        (res.method === 'web_share_image' ||
                          (res.method === 'image_download' && res.downloaded !== false))
                      ) {
                        sweepImageBtn.innerHTML = `${downloadIconHtml}<span>${escapeStatsHtml(savedLabel)}</span>`;
                        setTimeout(restore, 1400);
                      } else {
                        restore();
                      }
                    })
                    .catch(restore);
                });
              } else if (dailyCta.kind === 'archive_next') {
                const backToHubLabel = uiT('modal_back_to_hub_cta', 'BACK TO HUB');
                ctaWrap.innerHTML =
                  renderCta(
                    'fa-modal-next-archive-cta',
                    dailyCta.href,
                    `data-game-id="${activeGameId}" data-puzzle-num="${dailyCta.puzzleNum}" data-days-ago="${dailyCta.daysAgo}"`,
                    dailyCta.title,
                    dailyCta.pill
                  ) +
                  `<a id="fa-modal-all-done-cta" href="${hubUrl}" class="fa-modal-all-done-cta fa-modal-all-done-cta--secondary">${faIconSvg(ICON_HOME, 15, 'shrink-0')}<span>${escapeStatsHtml(backToHubLabel)}</span></a>`;
                qId(ctaWrap, 'fa-modal-next-archive-cta')?.addEventListener?.('click', () => {
                  trackEvent('archive_replay_click', {
                    game_id: activeGameId,
                    days_ago: dailyCta.daysAgo,
                    extraDetails: 'surface: end_modal_cta',
                  });
                });
              } else {
                const allDoneText = uiT('daily_all_done_cta', 'ALL DONE — BACK TO HUB');
                ctaWrap.innerHTML = `<a id="fa-modal-all-done-cta" href="${hubUrl}" class="fa-modal-all-done-cta">${faIconSvg(ICON_HOME, 16)}<span>${allDoneText}</span></a>`;
              }
              bindDailyCta(
                'fa-modal-all-done-cta',
                'all_done_hub_cta_click',
                snapshot.league ? 'leagues' : 'lobby'
              );
            } else {
              ctaWrap.innerHTML = '';
            }
          };

          refreshDailyProgressSection = renderDailyProgressSection;
          renderDailyProgressSection(dailySnapshot);
        }
      }
    } catch (_) {}

    // Back-in-time links
    if (cfg.backInTimeContainerId && opts.backInTimeLinks?.length) {
      const container = $id(cfg.backInTimeContainerId);
      if (container) {
        const bitBadgeLabels = {
          won: _mPick(lang, 'Solved', 'Resuelto', 'Resolvido'),
          partial: _mPick(lang, 'Partial', 'Parcial', 'Parcial'),
          loss: _mPick(lang, 'Missed', 'Fallado', 'Errado'),
          in_progress: _mPick(lang, 'In progress', 'En curso', 'Em andamento'),
        };
        container.innerHTML = '';
        opts.backInTimeLinks.forEach((link, idx) => {
          const a = $el('a');
          const status = link.status || 'unplayed';
          const isToday = Boolean(link.isToday);
          const badgeText = bitBadgeLabels[status] || '';
          a.href = link.href;
          a.className = `fa-bit-link${isToday ? ' fa-bit-link--today' : ''}${badgeText ? ` fa-bit-link--${status}` : ''}`;
          const badgeHtml = badgeText
            ? `<span class="fa-bit-status fa-bit-status--${status}">${badgeText}</span>`
            : '';
          a.innerHTML = `${faIconSvg(ICON_HISTORY, 14)}<span>${link.label}</span>${badgeHtml}`;
          const archiveGameId = link.gameId || opts.gameId || getActiveGameMetadata().gameId;
          const daysAgo =
            typeof link.daysAgo === 'number' && !isNaN(link.daysAgo)
              ? link.daysAgo
              : (() => {
                  const m = String(link.href || '').match(/_d(\d+)\.html/i);
                  return m ? parseInt(m[1], 10) : idx + 1;
                })();
          if (archiveGameId) a.setAttribute?.('data-game-id', archiveGameId);
          a.setAttribute?.('data-days-ago', String(daysAgo));
          a.setAttribute?.('data-bit-status', status);
          if (isToday) a.setAttribute?.('data-bit-today', 'true');
          a.addEventListener?.('click', () => {
            if (isToday) {
              trackEvent('daily_return_click', {
                game_id: archiveGameId,
                extraDetails: 'surface: end_modal',
              });
            } else {
              trackEvent('archive_replay_click', {
                game_id: archiveGameId,
                days_ago: daysAgo,
                extraDetails: 'surface: end_modal',
              });
            }
          });
          container.appendChild(a);
        });
        const w = container.parentElement;
        if (w) {
          w.classList.remove('hidden');
          $id('fa-browse-archive-btn')?.remove?.();
          const ab = $el('button');
          ab.type = 'button';
          ab.id = 'fa-browse-archive-btn';
          ab.className = 'fa-bit-link';
          ab.textContent = _mPick(
            lang,
            'Browse 90-Day Archive',
            'Explorar archivo 90 días',
            'Explorar arquivo 90 dias'
          );
          ab.onclick = () =>
            globalThis.FootyUI?.openArchiveBrowser?.(activeGameId, {
              source: 'end_modal',
              triggerEl: ab,
            });
          w.appendChild?.(ab);
        }
      }
    }

    runtimeState.lastEndGameOpts = opts;
    hidePostGameControls();
    hasPostGameSurface = ensurePostGameBar({
      activeGameId: rolledOver && !isArchivePath && !activeLeague ? null : activeGameId,
      excludeCurrentGame: !(rolledOver && !isArchivePath && !activeLeague),
      isArchivePath,
      puzzleNum: resolvedPuzzleNum,
      dayOffset: meta.dayOffset,
      getActiveStorage,
      activeLeague,
      leagueApi,
      lang,
      snapshot: dailySnapshot,
      snapshotOpts,
      getActiveLobbyState,
    });
    try {
      (typeof window < 'u' ? window : globalThis)?.FootyUI?.initGameSuggestions?.({
        currentGame: rolledOver && !isArchivePath && !activeLeague ? null : activeGameId,
        excludeCurrentGame: !(rolledOver && !isArchivePath && !activeLeague),
        snapshot: dailySnapshot,
      });
    } catch (_) {}
    clearModalRollover();
    if (!activeLeague) {
      stopModalRollover = FootyDailyProgress.subscribeRollover(() => {
        rolledOver = true;
        statusByGameId.clear();
        dailySnapshot = null;
        const isModalOpen = Boolean(modal && !modal.classList?.contains?.('hidden'));
        if (isModalOpen) {
          renderArcadeStreakRow({ isRollover: true });
          refreshDailyProgressSection?.(null);
        }
        hasPostGameSurface = ensurePostGameBar({
          activeGameId: isArchivePath ? activeGameId : null,
          excludeCurrentGame: false,
          isArchivePath,
          puzzleNum: resolvedPuzzleNum,
          dayOffset: meta.dayOffset,
          getActiveStorage,
          activeLeague,
          leagueApi,
          lang,
          snapshotOpts,
          getActiveLobbyState,
        });
      });
    }
    ensureModalCloseLabel();
    if (modal) {
      modal.classList.remove('hidden');
      FootyDialog.open(modal, {
        labelledBy: cfg.titleId || 'modal-title',
        behind: isRestore,
        onRequestClose: () => this.hide(),
      });
    }

    if (!isRestore) {
      const parts = [resolvedTitle];
      if (opts.score !== undefined && opts.maxScore !== undefined) {
        parts.push(
          _tKey('a11y_modal_score', `Final score ${opts.score} out of ${opts.maxScore}.`, {
            score: opts.score,
            maxScore: opts.maxScore,
          })
        );
      } else if (resolvedMsg) {
        parts.push(resolvedMsg);
      }
      FootyAnnouncer.announce(parts.filter(Boolean).join(' '), 'polite');
    }
  };

  this.show = (opts) => {
    if (
      _needsModalI18n() &&
      typeof document !== 'undefined' &&
      document.head &&
      globalThis.HTMLScriptElement
    ) {
      return ensureModalI18n().then(() => _renderShow(opts));
    }
    return _renderShow(opts);
  };
}

const PARTIAL_SURRENDER_GAMES = new Set([
  'this_and_that',
  'top_transfers',
  'top_scorers',
  'passport_fc',
  'transfer_destination',
  'linem_up',
  'anyone_but',
  'player_chain',
  'teammates',
]);

function _resolveGiveUpGameId(cfg) {
  if (typeof cfg.gameId === 'string' && cfg.gameId) return cfg.gameId;
  const metaId =
    typeof window !== 'undefined' ? window.FootyUI?.getActiveGameMetadata?.()?.gameId : '';
  if (typeof metaId === 'string' && metaId) return metaId;
  const m = /\/games\/([a-z0-9_]+?)(?:_(?:p|d)\d+)?\.html$/i.exec(
    String((typeof window !== 'undefined' && window.location?.pathname) || '')
  );
  return m ? m[1] : '';
}

function _isArchiveGiveUp(cfg) {
  const v = typeof cfg.isBackInTime === 'function' ? cfg.isBackInTime() : cfg.isBackInTime;
  return Boolean(
    v ||
    (typeof window !== 'undefined' && window.IS_BACK_IN_TIME) ||
    /_(?:p|d)\d+\.html$/i.test(
      String((typeof window !== 'undefined' && window.location?.pathname) || '')
    )
  );
}

function _readGiveUpScore(cfg) {
  if (typeof cfg.getScore === 'function') {
    const v = Number(cfg.getScore());
    return Number.isFinite(v) ? v : 0;
  }
  const el = $id('score-counter') || $id('current-score');
  const m = el ? /^\s*(\d+)/.exec(String(el.textContent || '')) : null;
  return m ? parseInt(m[1], 10) || 0 : 0;
}

function _readGiveUpStreak(cfg, gameId) {
  try {
    const store =
      cfg.storage ||
      (gameId && typeof window !== 'undefined' && typeof window.FootyUI?.FootyStorage === 'function'
        ? new window.FootyUI.FootyStorage(gameId)
        : null);
    const stats = store?.getStats?.();
    return stats &&
      typeof stats.streak === 'number' &&
      Number.isFinite(stats.streak) &&
      stats.streak > 0
      ? stats.streak
      : 0;
  } catch (_) {
    return 0;
  }
}

function _resolveGiveUpHintCallback(cfg) {
  if (typeof cfg.getHintAction === 'function') {
    const fn = cfg.getHintAction();
    return typeof fn === 'function' ? fn : null;
  }
  if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function')
    return null;
  const sels = ['#hint-btn', '#hint-nat-btn', 'button[id^="hint-btn-"]', '.slot-hint-btn'];
  for (let i = 0; i < sels.length; i++) {
    const nodes = document.querySelectorAll(sels[i]);
    for (let j = 0; j < nodes.length; j++) {
      const btn = nodes[j];
      if (
        btn &&
        !btn.disabled &&
        !btn.hasAttribute?.('disabled') &&
        !btn.classList?.contains('hidden') &&
        btn.style?.display !== 'none'
      ) {
        return () => btn.click();
      }
    }
  }
  return null;
}

function _resolveGiveUpSwitchMode(gameId, lang) {
  const dp =
    typeof window !== 'undefined'
      ? window.FootyUI?.FootyDailyProgress || window.FootyDailyProgress
      : null;
  if (!dp || typeof dp.resolveGameUrl !== 'function') return null;
  const snap =
    typeof dp.getSnapshot === 'function' ? dp.getSnapshot({ excludeGameId: gameId, lang }) : null;
  const games = Array.isArray(snap?.games) ? snap.games : [];
  const preferred = ['more_or_less', 'played_with', 'club_connect'];
  let target = null;
  for (let i = 0; i < preferred.length; i++) {
    const id = preferred[i];
    if (id === gameId) continue;
    const match = games.find((item) => item && item.id === id && !item.isCompleted);
    if (match) {
      target = match;
      break;
    }
  }
  if (!target && snap?.nextGame && snap.nextGame.id !== gameId) {
    target = snap.nextGame;
  }
  if (!target) return null;
  const href = dp.resolveGameUrl(target, { context: 'game', lang });
  if (!href || href === '#') return null;
  return {
    targetId: target.id,
    href,
    label: _tKey('top10_give_up_switch_btn', 'TRY {game} INSTEAD', {
      game: target.title || target.id,
    }),
  };
}

export function resolveGiveUpRescueOptions(opts, lang) {
  const cfg = opts?.giveUpRescue;
  if (!cfg || typeof cfg !== 'object') return opts || {};
  const activeLang = lang || getLocale();
  const pnpActive = Boolean(typeof window !== 'undefined' && window.FootyPassAndPlay?.isActive?.());
  const gameId = _resolveGiveUpGameId(cfg);
  const suppressSoloExtras =
    pnpActive ||
    _isArchiveGiveUp(cfg) ||
    Boolean(typeof cfg.isReplay === 'function' ? cfg.isReplay(gameId) : cfg.isReplay) ||
    Boolean(typeof cfg.isCustom === 'function' ? cfg.isCustom() : cfg.isCustom);
  const activeStreak = suppressSoloExtras ? 0 : _readGiveUpStreak(cfg, gameId);
  const currentScore = _readGiveUpScore(cfg);
  const canProtectPartial = currentScore > 0 && PARTIAL_SURRENDER_GAMES.has(gameId);

  let streakNote = opts.streakNote;
  if (streakNote === undefined && !suppressSoloExtras) {
    if (activeStreak > 0 && canProtectPartial) {
      streakNote = {
        tone: 'safe',
        text: _tKey(
          'top10_give_up_streak_safe',
          'Your {streak}-day streak stays safe with partial credit.',
          { streak: activeStreak }
        ),
      };
    } else if (activeStreak > 0) {
      streakNote = {
        tone: 'warn',
        text: _tKey(
          'top10_give_up_streak_warn',
          'Giving up now records a loss and resets your {streak}-day streak.',
          { streak: activeStreak }
        ),
      };
    } else if (canProtectPartial) {
      streakNote = {
        tone: 'safe',
        text: _tKey(
          'top10_give_up_partial_credit',
          'Your progress counts as a partial finish and keeps your streak alive.'
        ),
      };
    } else {
      streakNote = {
        tone: 'warn',
        text: _tKey('top10_give_up_zero_warn', 'Giving up with 0 progress records a loss.'),
      };
    }
  }

  let rescueAction = opts.rescueAction;
  if (rescueAction === undefined) {
    const hintCb = _resolveGiveUpHintCallback(cfg);
    if (hintCb) {
      rescueAction = {
        label: _tKey('top10_give_up_hint_btn', 'USE A HINT INSTEAD'),
        onClick: () => {
          window.FootyUI?.trackEvent?.('give_up_rescue_hint', {
            from_game: gameId || 'unknown',
            surface: 'give_up_modal',
            streak: activeStreak,
          });
          hintCb();
        },
      };
    }
  }

  let switchModeAction = opts.switchModeAction;
  if (switchModeAction === undefined && !suppressSoloExtras) {
    const sw = _resolveGiveUpSwitchMode(gameId, activeLang);
    if (sw) {
      switchModeAction = {
        label: sw.label,
        href: sw.href,
        onClick: () => {
          window.FootyUI?.trackEvent?.('give_up_rescue_switch', {
            from_game: gameId || 'unknown',
            to_game: sw.targetId,
            surface: 'give_up_modal',
            streak: activeStreak,
            useBeacon: true,
          });
        },
      };
    }
  }

  return {
    ...opts,
    ...(streakNote !== undefined ? { streakNote } : null),
    ...(rescueAction !== undefined ? { rescueAction } : null),
    ...(switchModeAction !== undefined ? { switchModeAction } : null),
  };
}

export function confirmModal(opts) {
  const lang = getLocale();
  const resolvedOpts = opts?.giveUpRescue ? resolveGiveUpRescueOptions(opts, lang) : opts || {};
  const defaultCancel = _mPick(lang, 'CANCEL', 'CANCELAR', 'CANCELAR');
  const defaultConfirm = _mPick(lang, 'CONFIRM', 'CONFIRMAR', 'CONFIRMAR');

  const backdrop = $el('div');
  backdrop.className = 'fa-confirm-backdrop';

  const card = $el('div');
  card.className = 'fa-confirm-card';

  const rawNote = resolvedOpts.streakNote;
  const noteText =
    typeof rawNote === 'string'
      ? rawNote.trim()
      : rawNote && typeof rawNote.text === 'string'
        ? rawNote.text.trim()
        : '';
  const noteTone =
    rawNote && typeof rawNote === 'object' && (rawNote.tone === 'safe' || rawNote.tone === 'warn')
      ? rawNote.tone
      : 'neutral';
  const rescue =
    resolvedOpts.rescueAction && typeof resolvedOpts.rescueAction.label === 'string'
      ? resolvedOpts.rescueAction
      : null;
  const switchAct =
    resolvedOpts.switchModeAction && typeof resolvedOpts.switchModeAction.label === 'string'
      ? resolvedOpts.switchModeAction
      : null;
  const hasExtras = Boolean(noteText || rescue || switchAct);

  const streakNoteHtml = noteText
    ? `<p id="fa-confirm-streak-note" class="fa-confirm-streak-note fa-confirm-streak-note--${noteTone}" data-tone="${noteTone}">${escapeStatsHtml(noteText)}</p>`
    : '';
  const rescueBtnHtml = rescue
    ? `<button id="fa-confirm-rescue" type="button" class="fa-confirm-rescue-btn">${escapeStatsHtml(rescue.label)}</button>`
    : '';
  const switchBtnHtml = switchAct
    ? switchAct.href
      ? `<a id="fa-confirm-switch" href="${escapeStatsHtml(switchAct.href)}" class="fa-confirm-switch-btn">${escapeStatsHtml(switchAct.label)}</a>`
      : `<button id="fa-confirm-switch" type="button" class="fa-confirm-switch-btn">${escapeStatsHtml(switchAct.label)}</button>`
    : '';
  const rescueStackHtml =
    rescueBtnHtml || switchBtnHtml
      ? `<div class="fa-confirm-rescue-stack">${rescueBtnHtml}${switchBtnHtml}</div>`
      : '';

  card.innerHTML = `
          <h2 id="fa-confirm-title" class="font-headline text-2xl text-accent uppercase italic tracking-wide mb-2">${resolvedOpts.title}</h2>
          <p class="text-on-surface-variant text-sm ${hasExtras ? 'mb-4' : 'mb-6'}">${resolvedOpts.message}</p>
          ${streakNoteHtml}
          ${rescueStackHtml}
          <div class="fa-confirm-actions flex gap-3 justify-center">
              <button id="fa-confirm-cancel" type="button" class="flex-1 py-2.5 bg-surface-container-high border border-white/10 text-white font-headline text-md uppercase italic rounded-xl hover:bg-surface-container-highest transition-all">
                  ${resolvedOpts.cancelText || defaultCancel}
              </button>
              <button id="fa-confirm-ok" type="button" class="flex-1 py-2.5 bg-accent text-black font-headline text-md uppercase italic rounded-xl hover:brightness-110 active:scale-95 transition-all">
                  ${resolvedOpts.confirmText || defaultConfirm}
              </button>
          </div>
      `;

  backdrop.appendChild(card);
  document.body.appendChild(backdrop);

  let closed = false;
  const close = (cb) => {
    if (closed) return;
    closed = true;
    FootyDialog.close(backdrop);
    backdrop.remove();
    if (cb) cb();
  };

  const okBtn = card.querySelector('#fa-confirm-ok') || $id('fa-confirm-ok');
  const cancelBtn = card.querySelector('#fa-confirm-cancel') || $id('fa-confirm-cancel');
  const rescueBtn = rescue ? card.querySelector('#fa-confirm-rescue') : null;
  const switchBtn = switchAct ? card.querySelector('#fa-confirm-switch') : null;
  if (okBtn) okBtn.onclick = () => close(resolvedOpts.onConfirm);
  if (cancelBtn) cancelBtn.onclick = () => close(resolvedOpts.onCancel);
  if (rescueBtn) rescueBtn.onclick = () => close(rescue.onClick);
  if (switchBtn) {
    switchBtn.onclick = () => {
      if (typeof switchAct.onClick === 'function') switchAct.onClick();
      close();
    };
  }

  FootyDialog.open(backdrop, {
    labelledBy: 'fa-confirm-title',
    onRequestClose: () => close(resolvedOpts.onCancel),
  });
}

FootyModal.computeGuessTimelineSummary = computeGuessTimelineSummary;
FootyModal.renderModalGuessTimeline = renderModalGuessTimeline;
FootyModal.resolveGiveUpRescueOptions = resolveGiveUpRescueOptions;
