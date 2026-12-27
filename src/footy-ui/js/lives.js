// Animated life counter with ARIA live announcements & synchronous wrong-guess / VAR lifecycle helpers
import { $id, $el, FEEDBACK_WEBHOOK_URL, isSpanishLocale, uiT, _tKey, playSfx } from './core.js';
import { isPlayerMatch, normalizeStr } from './normalization.js';
import { activeWrongGuessesInstances, canAppealGuessWithVar, runtimeState } from './state.js';
import { FootyAnnouncer, FootyDialog } from './accessibility.js';
import { toast } from './notifications.js';
import { getActiveGameMetadata, trackEvent, flushAnalyticsBatch } from './analytics.js';
import { getGamePuzzleNum, resolveIsBackInTime } from './registry.js';

const isFn = (v) => typeof v === 'function';
const isBool = (v) => !!(isFn(v) ? v() : v);
const isLivesObj = (v) => !!(v && typeof v === 'object');
const isArr = Array.isArray;
const getWin = () => (typeof window !== 'undefined' ? window : null);
const getDoc = () => (typeof document !== 'undefined' ? document : null);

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
      const isEs = isSpanishLocale();
      FootyAnnouncer.announce(
        isDead()
          ? _tKey('a11y_lives_none', isEs ? 'No quedan vidas' : 'No lives remaining')
          : lives === 1
            ? _tKey('a11y_lives_remaining_one', isEs ? 'Queda 1 vida' : '1 life remaining')
            : _tKey(
                'a11y_lives_remaining_many',
                isEs ? `Quedan ${lives} vidas` : `${lives} lives remaining`,
                { count: lives }
              ),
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
    update(prev, { announce: true, deferDead: !!opts?.deferDead });
  };
  this.loseLife = this.lose;
  this.add = (n = 1, reason = 'bonus', opts = {}) => {
    const before = lives;
    lives += n;
    // Skip duplicate FootyLives announcement when toast() announces the bonus life or VAR announces the overrule
    update(before, { announce: false });
    if (!opts?.silent && n > 0) playSfx('bonus');
    trackEvent('extra_life', {
      lives,
      extraDetails: `before: ${before} | after: ${lives} | added: ${n} | reason: ${reason}`,
    });
    if (!opts?.silent && reason !== 'var' && reason !== 'var_overrule') {
      toast(
        _tKey('toast_life_added', isSpanishLocale() ? '¡+1 Vida! ❤️' : '+1 Life! ❤️'),
        'success'
      );
    }
  };
  this.get = () => lives;
  this.getInitial = () => initialLives;
  this.set = (n, opts) => {
    const prev = lives;
    lives = n;
    update(prev, { announce: !opts?.silent, deferDead: !!opts?.deferDead });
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
  const getEnd = (o) => (isFn(o) ? o : isFn(cfg.onEndGame) ? cfg.onEndGame : lastEnd);
  const canOfferVar = (g, meta) => !!g && canAppealGuessWithVar(meta ? { ...meta, guess: g } : g);
  const clearTimer = () => (clearTimeout(timer), (timer = null));
  const hasOpenVarUi = () =>
    ['.fa-var-modal-backdrop', '.fa-feedback-backdrop[data-var-defer="true"]'].some((s) =>
      getDoc()?.querySelector?.(s)
    );
  const onUnload = () => {
    flushPendingLoss({ useBeacon: true });
  };
  const bindUnloadListeners = () => {
    if (unloadBound) return;
    const win = getWin();
    if (!win?.addEventListener) return;
    unloadBound = true;
    win.addEventListener('pagehide', onUnload);
    win.addEventListener('beforeunload', onUnload);
  };
  const unbindUnloadListeners = () => {
    if (!unloadBound) return;
    unloadBound = false;
    const win = getWin();
    win?.removeEventListener?.('pagehide', onUnload);
    win?.removeEventListener?.('beforeunload', onUnload);
  };
  const setPendingActive = (active) => {
    pendingLossActive = active;
    runtimeState.hasPendingVarLoss = active;
    if (active) bindUnloadListeners();
    else unbindUnloadListeners();
  };
  const clearPendingLoss = () => {
    clearTimer();
    pendingOv = null;
    setPendingActive(false);
    getLc()?.cancelPendingDead?.();
    cfg.onPendingLossClear?.();
  };
  const flushPendingLoss = (ov = {}) => {
    const merged = { ...(pendingOv || null), ...(ov || null) };
    const lc = getLc(merged.livesCtrl);
    const isPending = pendingLossActive || timer !== null || Boolean(lc?.hasPendingDead?.());
    if (!isPending || isOver(merged.isGameOver)) {
      clearTimer();
      pendingOv = null;
      setPendingActive(false);
      return false;
    }
    if (lc?.isDead?.() === false) {
      clearPendingLoss();
      return false;
    }
    clearTimer();
    pendingOv = null;
    setPendingActive(false);
    const useBeacon = merged.useBeacon !== false;
    const beforeCount = runtimeState.gameEndTrackedCount || 0;
    const prevBeacon = runtimeState.forceGameEndBeacon;
    if (useBeacon) runtimeState.forceGameEndBeacon = true;
    try {
      if (isFn(lc?.confirmDead) && lc.hasPendingDead?.()) {
        lc.confirmDead();
      } else {
        getEnd(merged.onEndGame)?.();
      }
      if ((runtimeState.gameEndTrackedCount || 0) === beforeCount) {
        const extra = isFn(cfg.getGameEndPayload) ? cfg.getGameEndPayload() : null;
        trackEvent('game_end', {
          won: false,
          outcome: 'loss',
          lives: lc?.get?.() ?? 0,
          ...(extra && typeof extra === 'object' ? extra : null),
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
    setPendingActive(true);
    timer = setTimeout(
      () => {
        timer = null;
        if (isOver(ov.isGameOver)) {
          pendingOv = null;
          setPendingActive(false);
          return;
        }
        const lc = getLc(ov.livesCtrl);
        if (lc?.isDead?.() === false) {
          clearPendingLoss();
          return;
        }
        if (hasOpenVarUi()) {
          return schedulePendingLoss(1000, ov);
        }
        flushPendingLoss({ ...ov, useBeacon: false });
      },
      toMs(ms, defMs)
    );
  };
  const handleLifeLoss = (opts = {}) => {
    const { livesCtrl, guessName, onEndGame, delayMs = defMs, amount = 1 } = opts;
    const lc = getLc(livesCtrl);
    if (lc) lastLc = lc;
    if (isFn(onEndGame)) lastEnd = onEndGame;
    if (!lc?.lose) return { isFinalLife: false, varAvailable: false, isDead: false };
    const isFinalLife = lc.get ? lc.get() <= amount : false;
    const varAvailable = isFinalLife && canOfferVar(guessName, opts);
    suppress = varAvailable;
    try {
      lc.lose(amount, { deferDead: varAvailable });
    } finally {
      suppress = false;
    }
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
      (expectedStep !== undefined && isFn(getCurrentStep) && expectedStep !== getCurrentStep()) ||
      (res !== undefined && (!isLivesObj(res) || res.accepted === false))
    )
      return false;
    const out = isFn(onApprove) ? onApprove(res) : true;
    if (out === false) return false;
    clearPendingLoss();
    return out === undefined || !!out;
  };
  const handleRejection = (delayMs) => {
    if (isOver() || !getLc()?.isDead?.()) return false;
    if (typeof delayMs === 'number' && delayMs > 0) {
      schedulePendingLoss(delayMs);
      return false;
    }
    if (getDoc()?.querySelector?.('.fa-var-modal-backdrop')) {
      clearTimer();
      setPendingActive(true);
      return false;
    }
    setPendingActive(true);
    return flushPendingLoss({ useBeacon: false });
  };
  const runWithAutoDeadSuppressed = (fn) => {
    const prev = suppress;
    suppress = true;
    try {
      return isFn(fn) ? fn() : undefined;
    } finally {
      suppress = prev;
    }
  };
  return {
    canOfferVar,
    handleLifeLoss,
    handleRejection,
    schedulePendingLoss,
    clearPendingLoss,
    flushPendingLoss,
    hasPendingLoss: () => pendingLossActive || Boolean(getLc()?.hasPendingDead?.()),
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
      getDoc()
        ?.querySelectorAll('.fa-feedback-backdrop')
        .forEach((el) => {
          FootyDialog.close(el);
          el.remove();
        });
      getWin()?.FootyUI?.startVarReview?.(varAppeals.get(entryKey) || appealOpts);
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

    if (isFn(badge.appendChild)) {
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
  if (!isLivesObj(ov)) return null;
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
  const cat = opts?.catalog || getWin()?.FootyUI?.FootyCatalog;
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
const trimLowOverride = (v) =>
  String(v || '')
    .trim()
    .toLowerCase();

const toInt = (v) => parseInt(v, 10) || 0;

export function resolveOverrideSteps(steps, ov, opts) {
  if (!isArr(steps) || !isLivesObj(ov)) return [];
  const nat = opts?.matchNationality && trimLowOverride(ov.nationality);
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
        const sn = trimLowOverride(s.nationality);
        return sn === nat || (num > 0 && !sn);
      })
    : list;
}

export async function syncPuzzleOverrides(gameId, puzzleIdOrNum, onApply) {
  const pk = normOverridePid(puzzleIdOrNum);
  if (!gameId || !pk || !FEEDBACK_WEBHOOK_URL) return;
  if (globalThis.navigator?.onLine === false) {
    try {
      if (!localStorage.getItem(`fa_overrides_${gameId}_${pk}`)) return;
    } catch (_) {
      return;
    }
  }
  const gas = runtimeState._gas || (await import('./gas-client.js').catch(() => null));
  return gas?.syncPuzzleOverridesImpl(gameId, pk, onApply, FEEDBACK_WEBHOOK_URL);
}

export function buildBackInTimeLinks(gameId, maxDays = 7, storage, currentPuzzleNum) {
  const isEs = isSpanishLocale();
  const win = getWin();
  const pathname = win?.location?.pathname || '';
  const m = pathname.match(/_(?:(d)|p)(\d+)\.html$/i);
  const curNum =
    typeof currentPuzzleNum === 'number' && currentPuzzleNum > 0
      ? currentPuzzleNum
      : getActiveGameMetadata().puzzleNum;
  const isArchive = m?.[1]
    ? true
    : m
      ? typeof win?.IS_BACK_IN_TIME === 'boolean'
        ? win.IS_BACK_IN_TIME
        : resolveIsBackInTime(pathname, gameId, curNum)
      : !!win?.IS_BACK_IN_TIME;
  const activeDay = m?.[1] ? +m[2] : win?.DAY_OFFSET > 0 ? win.DAY_OFFSET : 0;
  const readStatus = (n, arch, today) => {
    try {
      const s = today && storage?.getTodayStatus?.()?.status;
      if (s) return s;
      if (n > 0) {
        const gp = (a) => storage?.getPuzzleResult?.(n, a);
        const r = gp(arch) || (arch && gp(false));
        if (r) {
          return r.won || r.outcome === 'win'
            ? 'won'
            : r.outcome === 'partial'
              ? 'partial'
              : 'loss';
        }
        if (storage?.getInProgress?.(n, arch)) return 'in_progress';
      }
    } catch (_) {}
    return 'unplayed';
  };
  const todayNum = !isArchive
    ? curNum
    : curNum > 0 && activeDay > 0
      ? curNum + activeDay
      : Math.max(getGamePuzzleNum(gameId), curNum > 0 ? curNum + 1 : 0);
  const isDay = !(todayNum > 0);
  const links = [];

  if (isArchive) {
    links.push({
      label: isEs ? 'Puzzle de Hoy' : "Today's Puzzle",
      href: `${gameId}.html`,
      gameId,
      daysAgo: 0,
      isToday: true,
      status: readStatus(todayNum, false, true),
    });
  }

  for (let d = 1; d <= maxDays; d++) {
    const pNum = todayNum - d;
    if (!isDay && pNum < 1) break;
    if (isArchive && (isDay ? d === activeDay : pNum === curNum)) continue;
    links.push({
      label: isDay
        ? d === 1
          ? isEs
            ? 'Ayer'
            : 'Yesterday'
          : isEs
            ? `Hace ${d} días`
            : `${d} days ago`
        : _tKey('puzzle_pill', `Puzzle #${pNum}`, { num: pNum }, isEs ? 'es' : 'en'),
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
  const es = isSpanishLocale();
  const fee = parseFloat(val);
  const t = trimLowOverride(transferType);
  const loan = es ? 'Cesión' : 'Loan';
  if (fee > 0) {
    const f =
      '€' +
      (fee >= 1e6 ? (fee / 1e6).toFixed(1) + 'M' : fee >= 1e3 ? (fee / 1e3).toFixed(0) + 'K' : fee);
    return t === 'loan' ? `${f} (${loan})` : f;
  }
  return t === 'loan'
    ? loan
    : t === 'return from loan' || t === 'loan return'
      ? es
        ? 'Fin de Cesión'
        : 'Loan Return'
      : t === 'transfer' || t === 'free' || t === 'free transfer'
        ? es
          ? 'Traspaso Libre'
          : 'Free Transfer'
        : t === 'draft'
          ? 'Draft'
          : es
            ? 'Libre / Cesión'
            : 'Free / Loan';
}

export function renderOutcomeBadge(status, opts = {}) {
  const key = typeof status === 'string' ? trimLowOverride(status) : '';
  const outcomeIcon = { solved: 'check_circle', missed: 'cancel', revealed: 'visibility' }[key];
  if (!outcomeIcon) return '';
  const p = 'fa-outcome-badge';
  const label =
    key === 'solved'
      ? _tKey('outcome_solved', isSpanishLocale() ? 'Resuelto' : 'Solved')
      : key === 'missed'
        ? _tKey('outcome_missed', isSpanishLocale() ? 'Fallado' : 'Missed')
        : _tKey('outcome_revealed', isSpanishLocale() ? 'Revelado' : 'Revealed');
  const extra = opts.className ? ` ${String(opts.className).trim()}` : '';
  return `<span class="${p} ${p}--${key}${opts.compact ? ` ${p}--compact` : ''}${extra}" data-outcome="${key}"><span class="material-symbols-outlined ${p}__icon" aria-hidden="true">${outcomeIcon}</span><span class="${p}__label">${label}</span></span>`;
}

const COMPETITION_LABELS = {
  'uefa-champions-league': 'UEFA Champions League',
  laliga: 'LaLiga',
  'fa-cup': 'FA Cup',
};

export function formatCompetition(slug) {
  const raw = trimLowOverride(slug);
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
  const l = typeof lang === 'string' ? trimLowOverride(lang) : '';
  const isEs = l ? l.startsWith('es') : isSpanishLocale();
  const mName = (
    isEs
      ? 'ene feb mar abr may jun jul ago sep oct nov dic'
      : 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'
  ).split(' ')[mo - 1];
  return isEs ? `${d} ${mName} ${y}` : `${mName} ${d}, ${y}`;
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

export function shakeElement(elOrId, durationMs = 400) {
  const el = typeof elOrId === 'string' ? $id(elOrId) : elOrId;
  if (!el?.classList) return;
  el.classList.add('animate-shake');
  setTimeout(() => el.classList.remove('animate-shake'), durationMs);
}

const PAUSE_DLG_RE = /^(how-to-play|fa-(settings|feedback|open-challenge)|stats)-modal$/;

export function createSolveTimer(opts = {}) {
  const isFin = Number.isFinite;
  const maxMs = (opts.maxSec > 0 && isFin(opts.maxSec) ? Math.round(opts.maxSec) : 3600) * 1000;
  const now = isFn(opts.now) ? opts.now : Date.now;
  const doc = getDoc();
  const win = getWin();
  const isPaused = () =>
    !!(doc?.hidden || FootyDialog.getStack().some((i) => PAUSE_DLG_RE.test(i?.el?.id || '')));
  const listen = (el, on, name, fn, cap) =>
    el?.[on ? 'addEventListener' : 'removeEventListener']?.(name, fn, cap);
  let onPauseSave = isFn(opts.onPauseSave) ? opts.onPauseSave : null;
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
  const hasPendingLoss = () =>
    Boolean(
      opts.hasPendingLoss?.() ||
      runtimeState.hasPendingVarLoss ||
      runtimeState.activeLivesController?.hasPendingDead?.()
    );
  const onHide = () => {
    flush();
    if (started && !stopped && !hasPendingLoss()) onPauseSave?.();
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
    setPauseSave: (cb) => (onPauseSave = isFn(cb) ? cb : null),
    destroy: end,
  };
}
