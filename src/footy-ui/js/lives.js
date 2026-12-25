// Animated life counter with ARIA live announcements & synchronous wrong-guess / VAR lifecycle helpers
import { $id, $el, FEEDBACK_WEBHOOK_URL, isSpanishLocale, uiT, _tKey, playSfx } from './core.js';
import { isPlayerMatch, normalizeStr } from './normalization.js';
import { activeWrongGuessesInstances, canAppealGuessWithVar, runtimeState } from './state.js';
import { FootyAnnouncer, FootyDialog } from './accessibility.js';
import { toast } from './notifications.js';
import { getActiveGameMetadata, trackEvent } from './analytics.js';
import { GAMES_REGISTRY, getGamePuzzleNum } from './registry.js';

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
      ? { initial: cfg, counterId: 'lives-counter', heartId: 'fa-heart-icon', onDead: onDeadCb }
      : cfg || {};
  const initialLives = options.initial ?? 5;
  let lives = initialLives;
  let pendingDead = false;
  const counterEl = $id(options.counterId || 'lives-counter');
  const heartEl = options.heartId ? $id(options.heartId) : null;
  const addBtn = options.addBtnId ? $id(options.addBtnId) : null;
  const maxForAdd = options.maxLivesForAdd ?? initialLives;

  const isOver = () => !!options.isGameOver?.();

  function syncAddBtn() {
    if (!addBtn?.classList) return;
    addBtn.classList.toggle('hidden', isOver() || lives <= 0 || lives >= maxForAdd);
  }

  function announceLivesCount(count) {
    const isEs = isSpanishLocale();
    const msg =
      count <= 0
        ? _tKey('a11y_lives_none', isEs ? 'No quedan vidas' : 'No lives remaining')
        : count === 1
          ? _tKey('a11y_lives_remaining_one', isEs ? 'Queda 1 vida' : '1 life remaining')
          : _tKey(
              'a11y_lives_remaining_many',
              isEs ? `Quedan ${count} vidas` : `${count} lives remaining`,
              { count }
            );
    FootyAnnouncer.announce(msg, 'polite');
  }

  function update(prevLives, updateOpts) {
    const deferDead = Boolean(updateOpts?.deferDead);
    if (lives > 0) pendingDead = false;

    if (counterEl) counterEl.textContent = lives;

    // Pulse animation on the heart
    const target = heartEl || counterEl?.closest('[data-fa-heart]');
    if (target) {
      target.classList.remove('fa-heart-pulse');
      // Force reflow to restart animation
      void target.offsetWidth;
      target.classList.add('fa-heart-pulse');
    }

    if (updateOpts?.announce && lives !== prevLives) announceLivesCount(lives);

    options.onChange?.(lives);
    if (lives <= 0) {
      if (deferDead) {
        pendingDead = true;
      } else {
        pendingDead = false;
        options.onDead?.();
      }
    }
    syncAddBtn();
  }

  this.get = () => lives;
  this.set = (n, opts) => {
    const prev = lives;
    lives = n;
    update(prev, { announce: !opts?.silent, deferDead: Boolean(opts?.deferDead) });
  };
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
      const toastMsg = _tKey(
        'toast_life_added',
        isSpanishLocale() ? '¡+1 Vida! ❤️' : '+1 Life! ❤️'
      );
      toast(toastMsg, 'success');
    }
  };
  this.lose = (n = 1, opts) => {
    const prev = lives;
    lives = Math.max(0, lives - n);
    if (lives < prev) playSfx('wrong');
    update(prev, { announce: true, deferDead: Boolean(opts?.deferDead) });
  };
  this.loseLife = this.lose;
  this.isDead = () => lives <= 0;
  this.hasPendingDead = () => pendingDead && lives <= 0;
  this.cancelPendingDead = () => {
    pendingDead = false;
  };
  this.confirmDead = () => {
    if (!pendingDead || lives > 0) return false;
    pendingDead = false;
    options.onDead?.();
    syncAddBtn();
    return true;
  };
  this.syncAddBtn = syncAddBtn;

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
  const isFn = (v) => typeof v === 'function';
  const toMs = (v, fb) => (typeof v === 'number' && v >= 0 ? v : fb);
  const defMs = toMs(cfg.defaultDelayMs, 5800);
  let timer = null;
  let suppress = false;
  let lastLc = null;
  let lastEnd = null;
  const isOver = (o) => {
    const f = o !== undefined ? o : cfg.isGameOver;
    return !!(isFn(f) ? f() : f);
  };
  const getLc = (o) => o || (isFn(cfg.getLivesCtrl) ? cfg.getLivesCtrl() : lastLc);
  const getEnd = (o) => (isFn(o) ? o : isFn(cfg.onEndGame) ? cfg.onEndGame : lastEnd);
  const canOfferVar = (g, meta) => !!g && canAppealGuessWithVar(meta ? { ...meta, guess: g } : g);
  const clearTimer = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };
  const clearPendingLoss = () => {
    clearTimer();
    getLc()?.cancelPendingDead?.();
  };
  const schedulePendingLoss = (ms = defMs, ov = {}) => {
    clearTimer();
    timer = setTimeout(
      () => {
        timer = null;
        if (isOver(ov.isGameOver)) return;
        const lc = getLc(ov.livesCtrl);
        if (lc?.isDead?.() === false) return;
        if (
          typeof document !== 'undefined' &&
          (document.querySelector?.('.fa-var-modal-backdrop') ||
            document.querySelector?.('.fa-feedback-backdrop[data-var-defer="true"]'))
        ) {
          schedulePendingLoss(1000, ov);
          return;
        }
        if (typeof lc?.confirmDead === 'function' && lc.hasPendingDead?.()) {
          lc.confirmDead();
          return;
        }
        getEnd(ov.onEndGame)?.();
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
    if (isDead && varAvailable) schedulePendingLoss(delayMs, { livesCtrl: lc, onEndGame });
    return { isFinalLife, varAvailable, isDead };
  };
  const guardApproval = ({ isGameOver, expectedStep, getCurrentStep, res, onApprove } = {}) => {
    if (isOver(isGameOver)) return false;
    if (expectedStep !== undefined && isFn(getCurrentStep) && expectedStep !== getCurrentStep())
      return false;
    if (res !== undefined && (!res || typeof res !== 'object' || res.accepted === false))
      return false;
    const out = isFn(onApprove) ? onApprove(res) : true;
    if (out === false) return false;
    clearPendingLoss();
    return out === undefined || !!out;
  };
  const handleRejection = (delayMs = 1000) => {
    if (!isOver() && getLc()?.isDead?.()) schedulePendingLoss(toMs(delayMs, 1000));
  };
  return {
    canOfferVar,
    handleLifeLoss,
    handleRejection,
    schedulePendingLoss,
    clearPendingLoss,
    guardApproval,
    isAutoDeadSuppressed: () => suppress,
  };
}

// ────────────────────────────────────────────────────────
// 6. FootyWrongGuesses — Wrong guess badge renderer
// ────────────────────────────────────────────────────────
/**
 * @param {string} sectionId   — ID of the wrapper section (hidden by default)
 * @param {string} containerId — ID of the flex container for badges
 */
export function FootyWrongGuesses(sectionId, containerId) {
  let section = $id(sectionId);
  let container = $id(containerId);

  // Auto-correct if arguments were passed in reverse
  if (section && sectionId?.includes?.('container') && containerId?.includes?.('section')) {
    [section, container] = [container, section];
  }

  const entries = new Map();
  const varAppeals = new Map();
  const badgeElements = new Map();

  function parseEntry(item) {
    if (!item) return null;
    if (typeof item === 'object') {
      const label = String(item.Name || item.name || item.player_name || '').trim();
      const rawId = item.player_id ?? item.id;
      const id = (rawId != null && String(rawId).trim()) || null;
      const norm = label ? normalizeStr(label) : '';
      if (!norm && !id) return null;
      return { id, label: label || id, norm, key: id ? `id:${id}` : norm };
    }
    const label = String(item).trim();
    const norm = normalizeStr(label);
    if (!norm) return null;
    return { id: null, label, norm, key: norm };
  }

  function findMatchKey(parsed) {
    if (!parsed) return null;
    if (parsed.id !== null && entries.has(parsed.key)) return parsed.key;
    let fallbackKey = null;
    entries.forEach((entry, k) => {
      if (parsed.id !== null && entry.id !== null) {
        if (entry.id === parsed.id) {
          fallbackKey = k;
        }
      } else if (parsed.norm && entry.norm === parsed.norm) {
        fallbackKey = k;
      }
    });
    return fallbackKey;
  }

  function renderBadgeVarButton(badge, entryKey) {
    if (!badge) return;
    const existingBtn = badge.querySelector?.('.fa-wrong-var-btn') || null;
    const appealOpts = varAppeals.get(entryKey);
    const entry = entries.get(entryKey);
    const eligible =
      !!appealOpts &&
      canAppealGuessWithVar({
        ...appealOpts,
        guess: appealOpts.guess || entry?.norm || entryKey,
        player_id: normOverridePid(appealOpts.player_id) ?? entry?.id,
      });

    if (!eligible) {
      existingBtn?.remove?.();
      badge.classList?.remove('has-var-action');
      return;
    }

    badge.classList?.add('has-var-action');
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
      document.querySelectorAll('.fa-feedback-backdrop').forEach((el) => {
        FootyDialog.close(el);
        el.remove();
      });
      const latestOpts = varAppeals.get(entryKey) || appealOpts;
      if (latestOpts) window.FootyUI?.startVarReview?.(latestOpts);
    });
    badge.appendChild?.(btn);
  }

  this.has = (item) => findMatchKey(parseEntry(item)) !== null;

  this.getAll = () =>
    Array.from(entries.values(), (e) =>
      e.id !== null ? { name: e.label, player_id: e.id } : e.norm
    );
  this.getGuesses = this.getAll;

  this.setVarAppeal = (item, appealOpts) => {
    const key = item && appealOpts && findMatchKey(parseEntry(item));
    if (!key) return;
    varAppeals.set(key, appealOpts);
    renderBadgeVarButton(badgeElements.get(key), key);
  };

  this.refreshVarButtons = () => {
    badgeElements.forEach(renderBadgeVarButton);
  };

  this.restore = (list) => {
    if (Array.isArray(list)) list.forEach((item) => item && this.add(item));
  };

  this.add = (item, appealOpts) => {
    const parsed = parseEntry(item);
    if (!parsed) return;
    const existingKey = findMatchKey(parsed);
    if (existingKey !== null) {
      if (appealOpts) {
        this.setVarAppeal(item, appealOpts);
      }
      return;
    }
    entries.set(parsed.key, parsed);
    if (appealOpts) {
      varAppeals.set(parsed.key, appealOpts);
    }

    section?.classList.remove('hidden');
    const badge = $el('span');
    badge.className = 'fa-wrong-badge';
    const metaTarget = badge.dataset || badge;
    metaTarget[badge.dataset ? 'guessNorm' : '_guessNorm'] = parsed.norm;
    metaTarget[badge.dataset ? 'guessKey' : '_guessKey'] = parsed.key;

    if (typeof badge.appendChild === 'function') {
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

  this.delete = (item) => {
    const parsed = parseEntry(item);
    if (!parsed) return;
    const key = findMatchKey(parsed);
    if (!key) return;
    const removed = entries.get(key);
    entries.delete(key);
    varAppeals.delete(key);
    badgeElements.delete(key);

    container?.querySelectorAll('.fa-wrong-badge').forEach((b) => {
      const bk = b.dataset?.guessKey || b._guessKey;
      const bn = b.dataset?.guessNorm || b._guessNorm || normalizeStr(b.textContent);
      if (bk ? bk === key : removed && bn === removed.norm) b.remove();
    });
    if (!entries.size) section?.classList.add('hidden');
  };
  this.remove = this.delete;

  this.clear = () => {
    entries.clear();
    varAppeals.clear();
    badgeElements.clear();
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
  if (!ov || typeof ov !== 'object') return null;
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
  const cat = opts?.catalog || (typeof window !== 'undefined' && window.FootyUI?.FootyCatalog);
  return (
    scan(list) ??
    (nat ? scan(cat?.getLoadedItems?.('players')) : null) ??
    idOf(cat?.findCached?.('players', raw)?.player_id)
  );
}

export function upsertOverridePlayer(pool, ov, defaults) {
  if (!Array.isArray(pool) || !ov?.player_name) return false;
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

function sanitizeOverrideText(value, maxLen = 300) {
  if (value == null) return '';
  let str = String(value)
    .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '')
    .replace(/<[^>]*>|[<>]/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (maxLen > 0 && str.length > maxLen) {
    str = str.slice(0, maxLen).trim();
  }
  return str;
}

function sanitizeOverrideRecord(ov) {
  if (!ov || typeof ov !== 'object') return null;
  const t = sanitizeOverrideText;
  const toInt = (v) => parseInt(v, 10) || 0;
  const nonEmpty = (v) => v != null && String(v).trim() !== '';
  const sanitized = {
    gameId: t(ov.gameId, 64),
    puzzleNum: toInt(ov.puzzleNum),
    puzzleId: t(nonEmpty(ov.puzzleId) ? ov.puzzleId : ov.puzzleNum, 120),
    fee_amount: Number(ov.fee_amount) || 0,
    goals: toInt(ov.goals),
    step_number: toInt(ov.step_number),
    player_id: nonEmpty(ov.player_id) ? t(ov.player_id, 64) : null,
  };
  for (const spec of 'player_name:150,stat:120,year:32,from_club:120,to_club:120,club:120,appearances:32,nationality:80,reason:400'.split(
    ','
  )) {
    const [k, len] = spec.split(':');
    sanitized[k] = t(ov[k], +len);
  }
  if (ov.table_number !== undefined) {
    sanitized.table_number = toInt(ov.table_number);
  }
  let rawTables = ov.table_numbers;
  if (typeof rawTables === 'string' && rawTables.trim()) {
    try {
      const s = rawTables.trim();
      rawTables = s.startsWith('[') ? JSON.parse(s) : s.split(',');
    } catch (_) {
      rawTables = null;
    }
  }
  if (Array.isArray(rawTables)) {
    sanitized.table_numbers = rawTables.map(toInt).filter((n) => n > 0);
  }
  return sanitized;
}

function sanitizeOverrideList(list, puzzleKey) {
  if (!Array.isArray(list)) return [];
  const out = list.map(sanitizeOverrideRecord).filter(Boolean);
  return puzzleKey ? out.filter((ov) => !ov.puzzleId || ov.puzzleId === puzzleKey) : out;
}

export function resolveOverrideSteps(steps, ov, opts) {
  if (!Array.isArray(steps) || !ov || typeof ov !== 'object') return [];
  const num =
    parseInt(ov.step_number, 10) ||
    +(`${ov.reason || ''} ${ov.stat || ''}`.match(/step\s*(\d+)/i)?.[1] || 0);
  if (num > 0) {
    const step = steps.find((s) => +s.step_number === num) || steps[num - 1];
    return step ? [step] : [];
  }
  const nat = opts?.matchNationality && trimLowOverride(ov.nationality);
  return nat ? steps.filter((s) => s.nationality && trimLowOverride(s.nationality) === nat) : [];
}

export async function syncPuzzleOverrides(gameId, puzzleIdOrNum, onApply) {
  const pk = normOverridePid(puzzleIdOrNum);
  if (!gameId || !pk || !FEEDBACK_WEBHOOK_URL) return;
  const ck = `fa_overrides_${gameId}_${pk}`,
    tk = `fa_overrides_time_${gameId}_${pk}`,
    now = Date.now(),
    apply = (list) => list.length && onApply?.(list);
  try {
    const c = localStorage.getItem(ck),
      ct = +localStorage.getItem(tk) || 0;
    if (c && ct > 0 && now - ct < 9e5) {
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
    const enc = encodeURIComponent(pk);
    const res = await fetch(
      `${FEEDBACK_WEBHOOK_URL}?action=get_overrides&gameId=${encodeURIComponent(gameId)}&puzzleId=${enc}&puzzleNum=${enc}`
    );
    const data = res.ok && (await res.json());
    if (data?.status === 'success' && Array.isArray(data.overrides)) {
      const list = sanitizeOverrideList(data.overrides, pk);
      try {
        localStorage.setItem(ck, JSON.stringify(list));
        localStorage.setItem(tk, String(now));
      } catch (_) {}
      apply(list);
    }
  } catch (_) {}
}

function readStoredPuzzleStatus(storage, targetPuzzleNum, isArchive) {
  if (!storage || !(targetPuzzleNum > 0)) return 'unplayed';
  try {
    if (typeof storage.getPuzzleResult === 'function') {
      const res = storage.getPuzzleResult(targetPuzzleNum, isArchive);
      if (res) {
        if (res.won || res.outcome === 'win') return 'won';
        if (res.outcome === 'partial') return 'partial';
        return 'loss';
      }
    }
    if (typeof storage.getInProgress === 'function') {
      if (storage.getInProgress(targetPuzzleNum, isArchive)) return 'in_progress';
    }
  } catch (_) {}
  return 'unplayed';
}

export function buildBackInTimeLinks(gameId, maxDays, storage, currentPuzzleNum) {
  maxDays = maxDays || 7;
  const isEs = isSpanishLocale();
  const lang = isEs ? 'es' : 'en';
  const pathname = (typeof window !== 'undefined' && window.location?.pathname) || '';
  const archiveMatch = pathname.match(/_(d|p)(\d+)\.html$/i);
  const isArchive = Boolean(
    archiveMatch || (typeof window !== 'undefined' && window.IS_BACK_IN_TIME)
  );
  const resolvedPuzzleNum =
    typeof currentPuzzleNum === 'number' && currentPuzzleNum > 0
      ? currentPuzzleNum
      : getActiveGameMetadata().puzzleNum;
  const activeDayOffset =
    archiveMatch && archiveMatch[1].toLowerCase() === 'd'
      ? parseInt(archiveMatch[2], 10)
      : typeof window !== 'undefined' &&
          typeof window.DAY_OFFSET === 'number' &&
          window.DAY_OFFSET > 0
        ? window.DAY_OFFSET
        : 0;

  let todayPuzzleNum = resolvedPuzzleNum;
  if (isArchive) {
    if (resolvedPuzzleNum > 0 && activeDayOffset > 0) {
      todayPuzzleNum = resolvedPuzzleNum + activeDayOffset;
    } else {
      const regGame = GAMES_REGISTRY.find((g) => g.id === gameId);
      const regPuzzleNum = regGame ? getGamePuzzleNum(regGame) : 0;
      if (regPuzzleNum > resolvedPuzzleNum) {
        todayPuzzleNum = regPuzzleNum;
      } else if (resolvedPuzzleNum > 0) {
        todayPuzzleNum = resolvedPuzzleNum + 1;
      }
    }
  }

  const links = [];
  if (isArchive) {
    let todayStatus = 'unplayed';
    try {
      if (typeof storage?.getTodayStatus === 'function') {
        todayStatus = storage.getTodayStatus()?.status || 'unplayed';
      } else {
        todayStatus = readStoredPuzzleStatus(storage, todayPuzzleNum, false);
      }
    } catch (_) {}
    links.push({
      label: isEs ? 'Puzzle de Hoy' : "Today's Puzzle",
      href: `${gameId}.html`,
      gameId,
      daysAgo: 0,
      isToday: true,
      status: todayStatus,
    });
  }

  for (let d = 1; d <= maxDays; d++) {
    const isDay = !(todayPuzzleNum > 0);
    const targetPuzzleNum = todayPuzzleNum - d;
    if (!isDay && targetPuzzleNum < 1) break;
    if (isArchive) {
      if (!isDay && resolvedPuzzleNum > 0 && targetPuzzleNum === resolvedPuzzleNum) continue;
      if (isDay && activeDayOffset > 0 && d === activeDayOffset) continue;
    }
    links.push({
      label: isDay
        ? d === 1
          ? isEs
            ? 'Ayer'
            : 'Yesterday'
          : isEs
            ? `Hace ${d} días`
            : `${d} days ago`
        : _tKey('puzzle_pill', `Puzzle #${targetPuzzleNum}`, { num: targetPuzzleNum }, lang),
      href: `${gameId}_${isDay ? 'd' + d : 'p' + targetPuzzleNum}.html`,
      gameId,
      daysAgo: d,
      ...(isDay ? {} : { puzzleNum: targetPuzzleNum }),
      status: isDay ? 'unplayed' : readStoredPuzzleStatus(storage, targetPuzzleNum, true),
    });
  }
  return links;
}

export function formatFee(val, transferType) {
  const es = isSpanishLocale();
  const fee = parseFloat(val);
  const t = trimLowOverride(transferType);
  if (fee > 0) {
    const f =
      fee >= 1e6
        ? `€${(fee / 1e6).toFixed(1)}M`
        : fee >= 1e3
          ? `€${(fee / 1e3).toFixed(0)}K`
          : `€${fee}`;
    return t === 'loan' ? `${f} (${es ? 'Cesión' : 'Loan'})` : f;
  }
  if (t === 'loan') return es ? 'Cesión' : 'Loan';
  if (t === 'return from loan' || t === 'loan return') return es ? 'Fin de Cesión' : 'Loan Return';
  if (t === 'transfer' || t === 'free' || t === 'free transfer')
    return es ? 'Traspaso Libre' : 'Free Transfer';
  return t === 'draft' ? 'Draft' : es ? 'Libre / Cesión' : 'Free / Loan';
}

export function renderOutcomeBadge(status, opts) {
  const key = typeof status === 'string' ? status.trim().toLowerCase() : '';
  const cfg = {
    solved: ['check_circle', 'Solved', 'Resuelto'],
    missed: ['cancel', 'Missed', 'Fallado'],
    revealed: ['visibility', 'Revealed', 'Revelado'],
  }[key];
  if (!cfg) return '';
  const o = opts || {};
  const label = _tKey(`outcome_${key}`, isSpanishLocale() ? cfg[2] : cfg[1]);
  const cls = [
    'fa-outcome-badge',
    `fa-outcome-badge--${key}`,
    o.compact && 'fa-outcome-badge--compact',
    o.className && String(o.className).trim(),
  ]
    .filter(Boolean)
    .join(' ');
  return `<span class="${cls}" data-outcome="${key}"><span class="material-symbols-outlined fa-outcome-badge__icon" aria-hidden="true">${cfg[0]}</span><span class="fa-outcome-badge__label">${label}</span></span>`;
}

const COMPETITION_LABELS = {
  'uefa-champions-league': 'UEFA Champions League',
  laliga: 'LaLiga',
  'fa-cup': 'FA Cup',
};

const EN_SHORT_MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const ES_SHORT_MONTHS = 'ene feb mar abr may jun jul ago sep oct nov dic'.split(' ');

export function formatCompetition(slug) {
  const raw = trimLowOverride(slug);
  if (!raw) return '';
  const hit = COMPETITION_LABELS[raw];
  if (typeof hit === 'string') return hit;
  return raw
    .replace(/[-_]+/g, ' ')
    .trim()
    .replace(/\S+/g, (w) => w[0].toUpperCase() + w.slice(1));
}

export function formatMatchDate(isoDate, lang) {
  const raw = String(isoDate ?? '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!m) return raw;
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  const u = new Date(Date.UTC(y, mo - 1, d));
  if (u.getUTCFullYear() !== y || u.getUTCMonth() !== mo - 1 || u.getUTCDate() !== d) return raw;
  const isEs =
    typeof lang === 'string' && lang.trim()
      ? lang.trim().toLowerCase().startsWith('es')
      : isSpanishLocale();
  return isEs ? `${d} ${ES_SHORT_MONTHS[mo - 1]} ${y}` : `${EN_SHORT_MONTHS[mo - 1]} ${d}, ${y}`;
}

export function initGameNote(note, opts) {
  if (!note) return false;
  const bar = $id(opts?.barId || 'game-note-bar');
  const text = $id(opts?.textId || 'game-note-text');
  if (!bar || !text) return false;
  text.textContent = note;
  bar.classList.remove('hidden');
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
  const asFn = (v) => (typeof v === 'function' ? v : null);
  const maxSec = opts.maxSec > 0 && Number.isFinite(opts.maxSec) ? Math.round(opts.maxSec) : 3600;
  const maxMs = maxSec * 1000;
  const now = asFn(opts.now) || Date.now;
  const doc = typeof document !== 'undefined' ? document : null;
  const win = typeof window !== 'undefined' ? window : null;
  const isPaused = () =>
    Boolean(doc?.hidden || FootyDialog.getStack().some((i) => PAUSE_DLG_RE.test(i?.el?.id || '')));
  const listen = (el, on, name, fn, cap) =>
    el?.[on ? 'addEventListener' : 'removeEventListener']?.(name, fn, cap);
  let onPauseSave = asFn(opts.onPauseSave);
  let accumMs = 0;
  let startedAt = null;
  let started = false;
  let stopped = false;
  let finalSec = null;
  let bound = false;

  const curMs = () =>
    Math.min(maxMs, accumMs + (startedAt !== null ? Math.max(0, now() - startedAt) : 0));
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
    ['focusin', 'pointerdown', 'keydown'].forEach((ev) => listen(doc, on, ev, onFirst, true));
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
    if (started && !stopped) onPauseSave?.();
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
  const toSec = (ms) => Math.min(maxSec, Math.round(ms / 1000));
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
      const n = Math.round(Number(sec));
      if (!stopped && Number.isFinite(n) && n > 0)
        accumMs = Math.max(accumMs, Math.min(maxMs, n * 1000));
    },
    stop: () =>
      stopped
        ? finalSec
        : (end(), (finalSec = started || accumMs > 0 ? Math.max(1, toSec(accumMs)) : null)),
    getElapsedSec: () => finalSec ?? toSec(curMs()),
    getFinalSec: () => finalSec,
    isStarted: () => started,
    isRunning: () => started && !stopped && startedAt !== null,
    setPauseSave: (cb) => {
      onPauseSave = asFn(cb);
    },
    destroy: end,
  };
}
