// Animated life counter with ARIA live announcements & synchronous wrong-guess / VAR lifecycle helpers
import { $id, $el, FEEDBACK_WEBHOOK_URL, getLocale, uiT, _tKey, remapEmojiGrid } from './core.js';
import { playSfx } from './sfx.js';
export { playSfx } from './sfx.js';

export function buildEmojiGrid(score, maxScore, won, isPartial = false) {
  let out = '';
  for (let i = 0; i < maxScore; i++)
    out += (i && i % 5 === 0 ? '\n' : '') + (i < score ? '🟩' : isPartial ? '🟨' : '⬛');
  return remapEmojiGrid(out);
}
import { isPlayerMatch, normalizeStr } from './normalization.js';
import { activeWrongGuessesInstances, canAppealGuessWithVar, runtimeState } from './state.js';
import { FootyAnnouncer } from './accessibility.js';
import { toast } from './notifications.js';
import {
  W,
  D,
  isAnalyticsFn,
  isAObj,
  getActiveGameMetadata,
  trackEvent,
  flushAnalyticsBatch,
  safeTry,
  trimLow,
} from './analytics.js';
import { getGamePuzzleNum, getMinArchivePuzzleNum, resolveIsBackInTime } from './registry.js';

const isBool = (v) => !!(isAnalyticsFn(v) ? v() : v);
const isArr = Array.isArray;
const listen = (el, on, name, fn, cap) =>
  el?.[on ? 'addEventListener' : 'removeEventListener']?.(name, fn, cap);

// ────────────────────────────────────────────────────────
// 2. FootyLives — Life counter with animation
// ────────────────────────────────────────────────────────
/**
 * @param {object} cfg
 * @param {string}   cfg.counterId  — ID of the <span> showing the number
 * @param {string}   cfg.heartId    — ID of the heart icon element (optional)
 * @param {number}   cfg.initial    — Starting lives
 * @param {Function} [cfg.onDead]   — Called when lives reach 0
 * @param {Function} [cfg.onChange] — Called whenever lives change (newVal)
 */
export function FootyLives(cfg, onDeadCb) {
  const options =
    typeof cfg === 'number'
      ? { initial: cfg, heartId: 'fa-heart-icon', onDead: onDeadCb }
      : cfg || {};
  const initialLives = options.initial ?? 5;
  let lives = initialLives;
  let pendingDead = false;
  const counterEl = $id(options.counterId || 'lives-counter');
  const heartEl = options.heartId && $id(options.heartId);
  const addBtn = options.addBtnId && $id(options.addBtnId);
  const maxForAdd = options.maxLivesForAdd ?? initialLives;

  const isOver = () => isBool(options.isGameOver);
  const isDead = () => lives <= 0;

  const syncAddBtn = () =>
    addBtn?.classList?.toggle('hidden', isOver() || isDead() || lives >= maxForAdd);

  function update(prevLives, updateOpts) {
    const deferDead = !!updateOpts?.deferDead;
    if (lives > 0) pendingDead = false;

    if (counterEl) counterEl.textContent = lives;

    // Pulse animation on the heart
    const target = heartEl || counterEl?.closest('[data-fa-heart]');
    const cl = target?.classList;
    if (cl) {
      cl.remove('fa-heart-pulse');
      // Force reflow to restart animation
      void target.offsetWidth;
      cl.add('fa-heart-pulse');
    }

    if (updateOpts?.announce && lives !== prevLives) {
      FootyAnnouncer.announce(
        isDead()
          ? _tKey('a11y_lives_none', 'No lives remaining')
          : lives === 1
            ? _tKey('a11y_lives_remaining_one', '1 life remaining')
            : _tKey('a11y_lives_remaining_many', `${lives} lives remaining`, { count: lives }),
        'polite'
      );
    }

    options.onChange?.(lives);
    if (isDead()) {
      pendingDead = deferDead;
      if (!deferDead) options.onDead?.();
    }
    syncAddBtn();
  }

  this.lose = (n = 1, opts) => {
    const prev = lives;
    lives = Math.max(0, lives - n);
    if (lives < prev) playSfx('wrong');
    update(prev, { announce: 1, deferDead: opts?.deferDead });
  };
  this.loseLife = this.lose;
  this.add = (n = 1, reason = 'bonus', opts = {}) => {
    const before = lives;
    lives += n;
    // Skip duplicate FootyLives announcement when toast() announces the bonus life or VAR announces the overrule
    update(before);
    if (!opts?.silent && n > 0) playSfx('bonus');
    trackEvent('extra_life', {
      lives,
      extraDetails: `before: ${before} | after: ${lives} | added: ${n} | reason: ${reason}`,
    });
    if (!opts?.silent && reason !== 'var' && reason !== 'var_overrule') {
      toast(_tKey('toast_life_added', '+1 Life! ❤️'), 'success');
    }
  };
  this.get = () => lives;
  this.getInitial = () => initialLives;
  this.set = (n, opts) => {
    const prev = lives;
    lives = n;
    update(prev, { announce: !opts?.silent, deferDead: opts?.deferDead });
  };
  this.isDead = isDead;
  this.hasPendingDead = () => pendingDead && isDead();
  this.cancelPendingDead = () => {
    pendingDead = false;
  };
  this.confirmDead = () => {
    if (!pendingDead || !isDead()) return false;
    pendingDead = false;
    options.onDead?.();
    syncAddBtn();
    return true;
  };
  this.syncAddBtn = syncAddBtn;
  this.isGameOver = isOver;

  runtimeState.activeLivesController = this;

  addBtn?.addEventListener?.('click', () => {
    if (isOver() || lives >= maxForAdd) return;
    this.add();
    options.onAddLife?.();
  });

  // Render initial value
  if (counterEl) counterEl.textContent = lives;
  syncAddBtn();
}

export function createVarLifecycleController(cfg = {}) {
  const toMs = (v, fb) => (typeof v === 'number' && v >= 0 ? v : fb);
  const defMs = toMs(cfg.defaultDelayMs, 5800);
  let timer = null;
  let suppress = false;
  let pendingLossActive = false;
  let unloadBound = false;
  let lastLc = null;
  let lastEnd = null;
  let pendingOv = null;
  const isOver = (f = cfg.isGameOver) => isBool(f);
  const getLc = (o) => o || cfg.getLivesCtrl?.() || lastLc;
  const getEnd = (o) =>
    isAnalyticsFn(o) ? o : isAnalyticsFn(cfg.onEndGame) ? cfg.onEndGame : lastEnd;
  const canOfferVar = (g, meta) => !!g && canAppealGuessWithVar(meta ? { ...meta, guess: g } : g);
  const clearTimer = () => (clearTimeout(timer), (timer = null));
  const hasVarModal = () => !!D()?.querySelector?.('.fa-var-modal-backdrop');
  const hasOpenVarUi = () =>
    hasVarModal() || !!D()?.querySelector?.('.fa-feedback-backdrop[data-var-defer="true"]');
  const onUnload = () => flushPendingLoss();
  const setPending = (active) => {
    pendingLossActive = runtimeState.hasPendingVarLoss = active;
    if (unloadBound === active) return;
    const w = W();
    if (!w?.addEventListener) return;
    unloadBound = active;
    listen(w, active, 'pagehide', onUnload);
    listen(w, active, 'beforeunload', onUnload);
  };
  const resetPending = () => (clearTimer(), (pendingOv = null), setPending(false));
  const clearPendingLoss = (opts) => {
    resetPending();
    getLc()?.cancelPendingDead?.();
    if (!opts?.preserveStorage) cfg.onPendingLossClear?.();
  };
  const flushPendingLoss = (ov = {}) => {
    const merged = { ...pendingOv, ...ov };
    const lc = getLc(merged.livesCtrl);
    if (
      !(pendingLossActive || timer !== null || lc?.hasPendingDead?.()) ||
      isOver(merged.isGameOver)
    )
      return (resetPending(), false);
    if (lc?.isDead?.() === false) return (clearPendingLoss(), false);
    resetPending();
    const useBeacon = merged.useBeacon !== false;
    const before = runtimeState.gameEndTrackedCount;
    const prevBeacon = runtimeState.forceGameEndBeacon;
    if (useBeacon) runtimeState.forceGameEndBeacon = true;
    try {
      if (lc?.hasPendingDead?.() && isAnalyticsFn(lc.confirmDead)) lc.confirmDead();
      else getEnd(merged.onEndGame)?.();
      if (runtimeState.gameEndTrackedCount === before) {
        trackEvent('game_end', {
          won: false,
          outcome: 'loss',
          lives: lc?.get?.() ?? 0,
          ...(isAnalyticsFn(cfg.getGameEndPayload) ? cfg.getGameEndPayload() : null),
          useBeacon,
        });
      }
      if (useBeacon) flushAnalyticsBatch({ useBeacon: true });
    } finally {
      runtimeState.forceGameEndBeacon = prevBeacon;
    }
    return true;
  };
  const schedulePendingLoss = (ms = defMs, ov = {}) => {
    clearTimer();
    pendingOv = ov;
    setPending(true);
    timer = setTimeout(
      () => {
        timer = null;
        if (!isOver(ov.isGameOver) && getLc(ov.livesCtrl)?.isDead?.() !== false && hasOpenVarUi())
          return schedulePendingLoss(1000, ov);
        flushPendingLoss({ ...ov, useBeacon: false });
      },
      toMs(ms, defMs)
    );
  };
  const runWithAutoDeadSuppressed = (fn) => {
    const prev = suppress;
    suppress = true;
    try {
      return isAnalyticsFn(fn) ? fn() : undefined;
    } finally {
      suppress = prev;
    }
  };
  const handleLifeLoss = (opts = {}) => {
    const { livesCtrl, guessName, onEndGame, delayMs = defMs, amount = 1 } = opts;
    const lc = getLc(livesCtrl);
    if (lc) lastLc = lc;
    if (isAnalyticsFn(onEndGame)) lastEnd = onEndGame;
    if (!lc?.lose) return { isFinalLife: false, varAvailable: false, isDead: false };
    const isFinalLife = lc.get ? lc.get() <= amount : false;
    const varAvailable = isFinalLife && canOfferVar(guessName, opts);
    const lose = () => lc.lose(amount, { deferDead: varAvailable });
    if (varAvailable) runWithAutoDeadSuppressed(lose);
    else lose();
    const isDead = !!lc.isDead?.();
    if (isDead && varAvailable) {
      cfg.onPendingLossStart?.();
      schedulePendingLoss(delayMs, { livesCtrl: lc, onEndGame });
    }
    return { isFinalLife, varAvailable, isDead };
  };
  const guardApproval = ({ isGameOver, expectedStep, getCurrentStep, res, onApprove } = {}) => {
    if (
      isOver(isGameOver) ||
      (expectedStep !== undefined &&
        isAnalyticsFn(getCurrentStep) &&
        expectedStep !== getCurrentStep()) ||
      (res !== undefined && (!isAObj(res) || res.accepted === false))
    )
      return false;
    const out = isAnalyticsFn(onApprove) ? onApprove(res) : true;
    if (out === false) return false;
    clearPendingLoss();
    return out === undefined || !!out;
  };
  const handleRejection = (delayMs) => {
    if (isOver() || !getLc()?.isDead?.()) return false;
    if (typeof delayMs === 'number' && delayMs > 0) return (schedulePendingLoss(delayMs), false);
    if (hasVarModal()) return (clearTimer(), setPending(true), false);
    setPending(true);
    return flushPendingLoss({ useBeacon: false });
  };
  return {
    canOfferVar,
    handleLifeLoss,
    handleRejection,
    schedulePendingLoss,
    clearPendingLoss,
    flushPendingLoss,
    hasPendingLoss: () => pendingLossActive || !!getLc()?.hasPendingDead?.(),
    guardApproval,
    isAutoDeadSuppressed: () => suppress,
    runWithAutoDeadSuppressed,
  };
}

// ────────────────────────────────────────────────────────
// 6. FootyWrongGuesses — Wrong guess badge renderer
// ────────────────────────────────────────────────────────
/**
 * @param {string} sectionId   — ID of the wrapper section (hidden by default)
 * @param {string} containerId — ID of the flex container for badges
 */
export function FootyWrongGuesses(sectionId, containerId, opts) {
  let section = $id(sectionId);
  let container = $id(containerId);

  // Auto-correct if arguments were passed in reverse
  if (section && sectionId?.includes?.('container') && containerId?.includes?.('section')) {
    [section, container] = [container, section];
  }

  const entries = new Map();
  const varAppeals = new Map();
  const badgeElements = new Map();
  const maps = [entries, varAppeals, badgeElements];
  const over = (x) => isBool(x?.isGameOver);
  const isOver = (a) =>
    over(opts) || over(a) || over(a?.livesCtrl || runtimeState.activeLivesController);

  function parseEntry(item) {
    if (!item) return null;
    const obj = typeof item === 'object';
    const label = String(obj ? item.Name || item.name || item.player_name || '' : item).trim();
    const id = String(obj ? (item.player_id ?? item.id ?? '') : '').trim() || null;
    const norm = label ? normalizeStr(label) : '';
    return norm || id ? { id, label: label || id, norm, key: id ? `id:${id}` : norm } : null;
  }

  function findMatchKey(p) {
    if (!p) return null;
    if (p.id && entries.has(p.key)) return p.key;
    for (const [k, e] of entries) {
      if (p.id && e.id ? e.id === p.id : p.norm && e.norm === p.norm) return k;
    }
    return null;
  }

  function renderBadgeVarButton(badge, entryKey) {
    if (!badge) return;
    const existingBtn = badge.querySelector?.('.fa-wrong-var-btn');
    const appealOpts = varAppeals.get(entryKey);
    const entry = entries.get(entryKey);
    const eligible =
      !!appealOpts &&
      !isOver(appealOpts) &&
      canAppealGuessWithVar({
        ...appealOpts,
        guess: appealOpts.guess || entry?.norm || entryKey,
        player_id: normOverridePid(appealOpts.player_id) ?? entry?.id,
      });

    badge.classList?.[eligible ? 'add' : 'remove']?.('has-var-action');
    if (!eligible) return existingBtn?.remove?.();
    if (existingBtn) return;

    const btn = $el('button');
    btn.type = 'button';
    btn.className = 'fa-wrong-var-btn';
    btn.textContent = uiT('var_check_btn', 'Check VAR');
    btn.setAttribute?.(
      'aria-label',
      uiT('var_check_for_aria', { guess: appealOpts.guess }, `Check VAR for ${appealOpts.guess}`)
    );
    btn.addEventListener?.('click', (e) => {
      e.stopPropagation();
      D()
        ?.querySelectorAll('.fa-feedback-backdrop')
        .forEach((el) => {
          runtimeState._footyDialog?.close(el);
          el.remove();
        });
      W()?.FootyUI?.startVarReview?.(varAppeals.get(entryKey) || appealOpts);
    });
    badge.appendChild?.(btn);
  }

  this.getAll = () =>
    Array.from(entries.values(), (e) => (e.id ? { name: e.label, player_id: e.id } : e.norm));
  this.getGuesses = this.getAll;
  this.setVarAppeal = (item, appealOpts) => {
    const key = item && appealOpts && findMatchKey(parseEntry(item));
    if (!key) return;
    varAppeals.set(key, appealOpts);
    renderBadgeVarButton(badgeElements.get(key), key);
  };
  this.refreshVarButtons = () => badgeElements.forEach(renderBadgeVarButton);
  const del = (item) => {
    const key = findMatchKey(parseEntry(item));
    if (!key) return;
    const removed = entries.get(key);
    maps.forEach((m) => m.delete(key));

    container?.querySelectorAll('.fa-wrong-badge').forEach((b) => {
      const bk = b.dataset?.guessKey || b._guessKey;
      if (
        bk
          ? bk === key
          : (b.dataset?.guessNorm || b._guessNorm || normalizeStr(b.textContent)) === removed.norm
      )
        b.remove();
    });
    if (!entries.size) section?.classList.add('hidden');
  };
  this.has = (item) => !!findMatchKey(parseEntry(item));
  this.restore = (list) => {
    if (isArr(list)) list.forEach((item) => item && this.add(item));
  };
  this.add = (item, appealOpts) => {
    const parsed = parseEntry(item);
    if (!parsed) return;
    if (findMatchKey(parsed)) {
      if (appealOpts) this.setVarAppeal(item, appealOpts);
      return;
    }
    entries.set(parsed.key, parsed);
    if (appealOpts) varAppeals.set(parsed.key, appealOpts);

    section?.classList.remove('hidden');
    const badge = $el('span');
    badge.className = 'fa-wrong-badge';
    const meta = badge.dataset || badge;
    const pre = badge.dataset ? '' : '_';
    meta[pre + 'guessNorm'] = parsed.norm;
    meta[pre + 'guessKey'] = parsed.key;

    if (isAnalyticsFn(badge.appendChild)) {
      const nameSpan = $el('span');
      nameSpan.className = 'fa-wrong-badge-name';
      nameSpan.textContent = parsed.label;
      badge.appendChild(nameSpan);
    } else {
      badge.textContent = parsed.label;
    }

    badgeElements.set(parsed.key, badge);
    renderBadgeVarButton(badge, parsed.key);
    container?.appendChild(badge);
  };
  this.remove = this.delete = del;
  this.clear = () => {
    maps.forEach((m) => m.clear());
    if (container) container.innerHTML = '';
    section?.classList.add('hidden');
  };

  activeWrongGuessesInstances.add(this);
}

const normOverridePid = (v) => {
  const s = String(v ?? '').trim();
  return s && s !== '0' ? s : null;
};

export function resolveOverridePlayerId(ov, list, opts) {
  if (!isAObj(ov)) return null;
  const idOf = (v) => {
    const s = normOverridePid(v);
    return s ? (typeof v === 'string' ? s : v) : null;
  };
  let id = idOf(ov.player_id);
  if (id !== null) return id;
  const raw = String(ov.player_name || '').trim();
  const name = normalizeStr(raw);
  if (!name) return null;
  const nat = normalizeStr(opts?.nationality || ov.nationality);
  const scan = (arr) => {
    for (const p of arr || []) {
      const pid = idOf(p?.player_id);
      if (pid === null || normalizeStr(p.Name || p.name) !== name) continue;
      if (!nat || normalizeStr(p.Nationality || p.nationality) === nat) return pid;
      id ??= pid;
    }
    return id;
  };
  const cat = opts?.catalog || W()?.FootyUI?.FootyCatalog;
  return (
    scan(list) ??
    (nat ? scan(cat?.getLoadedItems?.('players')) : null) ??
    idOf(cat?.findCached?.('players', raw)?.player_id)
  );
}

export function upsertOverridePlayer(pool, ov, defaults) {
  if (!isArr(pool) || !ov?.player_name) return false;
  const entry = {
    player_id: (ov.player_id ?? '') !== '' ? ov.player_id : null,
    Name: ov.player_name,
    Nationality: ov.nationality || '',
    Position: 'Player',
    ...defaults,
  };
  if (pool.some((p) => isPlayerMatch(entry, p))) return false;
  pool.push(entry);
  return true;
}

// ── Global Puzzle Overrides (Real-time Cloud Sync) ───────
const toInt = (v) => parseInt(v, 10) || 0;

export function resolveOverrideSteps(steps, ov, opts) {
  if (!isArr(steps) || !isAObj(ov)) return [];
  const nat = opts?.matchNationality && trimLow(ov.nationality);
  const num =
    toInt(ov.step_number) ||
    +(`${ov.reason || ''} ${ov.stat || ''}`.match(/step\s*(\d+)/i)?.[1] || 0);
  const list =
    num > 0
      ? [steps.find((s) => +s.step_number === num) || steps[num - 1]].filter(Boolean)
      : nat
        ? steps
        : [];
  return nat
    ? list.filter((s) => {
        const sn = trimLow(s.nationality);
        return sn === nat || (num > 0 && !sn);
      })
    : list;
}

export async function syncPuzzleOverrides(gameId, puzzleIdOrNum, onApply) {
  const pk = normOverridePid(puzzleIdOrNum);
  if (!gameId || !pk || !FEEDBACK_WEBHOOK_URL) return;
  if (
    globalThis.navigator?.onLine === false &&
    !safeTry(() => localStorage.getItem(`fa_overrides_${gameId}_${pk}`), null)
  )
    return;
  const gas = runtimeState._gas || (await import('./gas-client.js').catch(() => null));
  return gas?.syncPuzzleOverridesImpl(gameId, pk, onApply, FEEDBACK_WEBHOOK_URL);
}

export function buildBackInTimeLinks(gameId, maxDays = 7, storage, currentPuzzleNum) {
  const safeMaxDays = Number.isFinite(+maxDays)
    ? Math.min(14, Math.max(0, Math.floor(+maxDays)))
    : 7;
  const safeStorage =
    storage &&
    typeof storage === 'object' &&
    typeof (storage.getPuzzleResult || storage.getTodayStatus || storage.getInProgress) ===
      'function'
      ? storage
      : null;
  const lang = getLocale();
  const win = W();
  const pathname = win?.location?.pathname || '';
  const m = pathname.match(/_(?:(d)|p)(\d+)\.html$/i);
  const curNum =
    typeof currentPuzzleNum === 'number' && currentPuzzleNum > 0
      ? currentPuzzleNum
      : getActiveGameMetadata().puzzleNum;
  const bit = win?.IS_BACK_IN_TIME;
  const isArchive = !!(
    m?.[1] || (m && typeof bit !== 'boolean' ? resolveIsBackInTime(pathname, gameId, curNum) : bit)
  );
  const activeDay = m?.[1] ? +m[2] : win?.DAY_OFFSET > 0 ? win.DAY_OFFSET : 0;
  const readStatus = (n, arch, today) =>
    safeTry(() => {
      const s = today && safeStorage?.getTodayStatus?.()?.status;
      if (s) return s;
      if (n > 0) {
        const r =
          safeStorage?.getPuzzleResult?.(n, arch) ||
          (arch && safeStorage?.getPuzzleResult?.(n, false));
        if (r)
          return r.won || r.outcome === 'win'
            ? 'won'
            : r.outcome === 'partial'
              ? 'partial'
              : 'loss';
        if (safeStorage?.getInProgress?.(n, arch)) return 'in_progress';
      }
      return 'unplayed';
    }, 'unplayed');
  const todayNum = !isArchive
    ? curNum
    : curNum > 0 && activeDay > 0
      ? curNum + activeDay
      : Math.max(getGamePuzzleNum(gameId), curNum > 0 ? curNum + 1 : 0);
  const isDay = todayNum <= 0;
  const minArchiveNum = isDay ? 1 : getMinArchivePuzzleNum(todayNum);
  const links = isArchive
    ? [
        {
          label: _tKey('bit_today', "Today's Puzzle"),
          href: `${gameId}.html`,
          gameId,
          daysAgo: 0,
          isToday: true,
          status: readStatus(todayNum, false, true),
        },
      ]
    : [];

  const deep = isArchive && curNum > 0 && curNum <= todayNum - safeMaxDays;
  for (
    let d = deep ? Math.max(1, todayNum - curNum - 2) : 1;
    deep ? links.length <= safeMaxDays : d <= safeMaxDays;
    d++
  ) {
    const pNum = todayNum - d;
    if (!isDay && pNum < minArchiveNum) break;
    if (isArchive && (isDay ? d === activeDay : pNum === curNum)) continue;
    links.push({
      label: isDay
        ? d === 1
          ? _tKey('bit_yest', 'Yesterday')
          : _tKey('bit_days', `${d} days ago`, { d }, lang)
        : _tKey('puzzle_pill', `Puzzle #${pNum}`, { num: pNum }, lang),
      href: `${gameId}_${isDay ? 'd' + d : 'p' + pNum}.html`,
      gameId,
      daysAgo: d,
      ...(isDay ? null : { puzzleNum: pNum }),
      status: readStatus(pNum, true),
    });
  }
  return links;
}

export function formatFee(val, transferType) {
  const fee = parseFloat(val);
  const t = trimLow(transferType);
  const loan = _tKey('fee_loan', 'Loan');
  if (fee > 0) {
    const f =
      '€' +
      (fee >= 1e6 ? (fee / 1e6).toFixed(1) + 'M' : fee >= 1e3 ? (fee / 1e3).toFixed(0) + 'K' : fee);
    return t === 'loan' ? `${f} (${loan})` : f;
  }
  return t === 'loan'
    ? loan
    : t === 'return from loan' || t === 'loan return'
      ? _tKey('fee_ret', 'Loan Return')
      : t === 'transfer' || t === 'free' || t === 'free transfer'
        ? _tKey('fee_free', 'Free Transfer')
        : t === 'draft'
          ? 'Draft'
          : _tKey('fee_fl', 'Free / Loan');
}

export function renderOutcomeBadge(status, opts = {}) {
  const key = typeof status === 'string' ? trimLow(status) : '';
  const cfg = {
    solved: ['check_circle', 'Solved'],
    missed: ['cancel', 'Missed'],
    revealed: ['visibility', 'Revealed'],
  }[key];
  if (!cfg) return '';
  const p = 'fa-outcome-badge';
  const extra = opts.className ? ` ${String(opts.className).trim()}` : '';
  return `<span class="${p} ${p}--${key}${opts.compact ? ` ${p}--compact` : ''}${extra}" data-outcome="${key}"><span class="material-symbols-outlined ${p}__icon" aria-hidden="true">${cfg[0]}</span><span class="${p}__label">${_tKey(`outcome_${key}`, cfg[1])}</span></span>`;
}

const COMPETITION_LABELS = {
  'uefa-champions-league': 'UEFA Champions League',
  laliga: 'LaLiga',
  'fa-cup': 'FA Cup',
};

export function formatCompetition(slug) {
  const raw = trimLow(slug);
  const hit = raw && COMPETITION_LABELS[raw];
  return typeof hit === 'string'
    ? hit
    : raw
        .replace(/[-_]+/g, ' ')
        .trim()
        .replace(/\S+/g, (w) => w[0].toUpperCase() + w.slice(1));
}

export function formatMatchDate(isoDate, lang) {
  const raw = String(isoDate ?? '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!m) return raw;
  const [, y, mo, d] = m.map(Number);
  if (new Date(Date.UTC(y, mo - 1, d)).toISOString().slice(0, 10) !== raw) return raw;
  const loc = getLocale(lang);
  const mName = (
    loc === 'pt'
      ? 'jan fev mar abr mai jun jul ago set out nov dez'
      : loc === 'es'
        ? 'ene feb mar abr may jun jul ago sep oct nov dic'
        : 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'
  ).split(' ')[mo - 1];
  return loc === 'en' ? `${mName} ${d}, ${y}` : `${d} ${mName} ${y}`;
}

export function initGameNote(note, opts) {
  const bar = note && $id(opts?.barId || 'game-note-bar');
  const text = bar && $id(opts?.textId || 'game-note-text');
  if (!text) return false;
  text.textContent = note;
  bar.classList.remove('hidden', 'fa-note-pending');
  bar.classList.add?.('fa-note-collapsible');
  return true;
}

const _shakeTimers = new WeakMap();

export function shakeElement(elOrId, durationMs = 400) {
  const el = typeof elOrId === 'string' ? $id(elOrId) : elOrId;
  const cl = el?.classList;
  if (!cl) return;
  const cls = 'animate-shake';
  const ev = 'animationend';
  _shakeTimers.get(el)?.();
  cl.remove(cls);
  void el.offsetWidth;
  cl.add(cls);
  let t;
  const h = (e) => {
    if (e && (e.target !== el || (e.animationName && e.animationName !== 'fa-shake'))) return;
    clearTimeout(t);
    listen(el, 0, ev, h);
    _shakeTimers.delete(el);
    cl.remove(cls);
  };
  t = setTimeout(h, durationMs);
  listen(el, 1, ev, h);
  _shakeTimers.set(el, h);
}

const PAUSE_DLG_RE = /^(how-to-play|fa-(settings|feedback|open-challenge)|stats)-modal$/;

export function createSolveTimer(opts = {}) {
  const isFin = Number.isFinite;
  const maxMs = (opts.maxSec > 0 && isFin(opts.maxSec) ? Math.round(opts.maxSec) : 3600) * 1000;
  const now = isAnalyticsFn(opts.now) ? opts.now : Date.now;
  const doc = D();
  const win = W();
  const isPaused = () =>
    !!(
      doc?.hidden ||
      (runtimeState._footyDialog?.getStack() || []).some((i) => PAUSE_DLG_RE.test(i?.el?.id || ''))
    );
  let onPauseSave = isAnalyticsFn(opts.onPauseSave) ? opts.onPauseSave : null;
  let accumMs = 0;
  let startedAt = null;
  let started = false;
  let stopped = false;
  let finalSec = null;
  let bound = false;

  const clamp = (ms) => Math.min(maxMs, ms);
  const curMs = () => clamp(accumMs + (startedAt !== null ? Math.max(0, now() - startedAt) : 0));
  const flush = () => {
    if (startedAt !== null) {
      accumMs = curMs();
      startedAt = null;
    }
  };
  const sync = () => {
    if (!started || stopped || isPaused()) flush();
    else if (startedAt === null) startedAt = now();
  };
  const bindFirst = (on) =>
    'focusin pointerdown keydown'.split(' ').forEach((ev) => listen(doc, on, ev, onFirst, true));
  const start = () => {
    if (stopped) return false;
    if (!started) {
      started = true;
      bindFirst(false);
    }
    sync();
    return true;
  };
  function onFirst(e) {
    const t = e?.target;
    if (
      started ||
      stopped ||
      isPaused() ||
      (t?.closest &&
        (t.closest('header,[role="dialog"],#fa-cookie-consent-banner') ||
          (t.id !== 'guess-input' && !t.closest('main'))))
    )
      return;
    start();
  }
  const onHide = () => {
    flush();
    if (
      started &&
      !stopped &&
      !opts.hasPendingLoss?.() &&
      !runtimeState.hasPendingVarLoss &&
      !runtimeState.activeLivesController?.hasPendingDead?.()
    )
      onPauseSave?.();
  };
  const onState = () => (isPaused() ? onHide() : sync());
  const toggle = (on) => {
    if (bound === on) return;
    bound = on;
    bindFirst(on);
    listen(doc, on, 'visibilitychange', onState);
    listen(win, on, 'footy:dialog-change', onState);
    listen(win, on, 'pagehide', onHide);
  };
  if (opts.autoBind !== false && doc?.addEventListener) toggle(true);
  const toSec = (ms) => Math.round(ms / 1000);
  const end = () => {
    flush();
    stopped = true;
    toggle(false);
  };
  return {
    start,
    pause: flush,
    resume: sync,
    restore: (sec) => {
      const n = Math.round(+sec);
      if (!stopped && isFin(n) && n > 0) accumMs = Math.max(accumMs, clamp(n * 1000));
    },
    stop: () =>
      stopped
        ? finalSec
        : (end(), (finalSec = started || accumMs > 0 ? Math.max(1, toSec(accumMs)) : null)),
    getElapsedSec: () => finalSec ?? toSec(curMs()),
    getFinalSec: () => finalSec,
    isStarted: () => started,
    isRunning: () => started && !stopped && startedAt !== null,
    setPauseSave: (cb) => (onPauseSave = isAnalyticsFn(cb) ? cb : null),
    destroy: end,
  };
}
