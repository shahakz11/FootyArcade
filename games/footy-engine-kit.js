/**
 * FootyEngineKit — Shared runtime scaffolding for non-Top10 daily game engines.
 *
 * Centralizes duplicated DOMContentLoaded bootstrap, FootyUI widget setup,
 * localized give-up confirmation dialogs, Enter-key autocomplete/submission
 * modes, and FootyStorage persistence lifecycle helpers without adding bytes
 * to the 4-bundle core runtime budget.
 */
(function () {
  'use strict';

  const isFn = (v) => typeof v === 'function';
  const isArr = Array.isArray;
  const isStr = (v) => typeof v === 'string';
  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  const loc = (k, fb, vars) => (window.FootyI18n?.tr ? window.FootyI18n.tr(k, fb, vars) : fb);
  const isEsLocale = () =>
    window.FootyI18n?.isSpanish?.() ?? Boolean(window.FootyUI?.isSpanishLocale?.());
  const mk = (tag, cls, txt, parent, id) => {
    const n = document.createElement(tag);
    if (id) n.id = id;
    if (cls) n.className = cls;
    if (txt != null) n.textContent = txt;
    if (parent && isFn(parent.appendChild)) parent.appendChild(n);
    return n;
  };

  function onReady(fn) {
    if (!isFn(fn)) return;
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', fn);
    } else {
      fn();
    }
  }

  function getLeagueScope(gameId) {
    const lm = window.FootyLeagueMode;
    return lm && isFn(lm.getStorageScope) ? lm.getStorageScope(gameId) || '' : '';
  }

  function isActiveLeagueMode(gameId) {
    if (/_(?:p|d)\d+\.html$/i.test(window.location?.pathname || '')) return false;
    const a = window.FootyLeagueMode?.active;
    return Boolean(a && a.slug && (!a.gameId || a.gameId === gameId));
  }

  /**
   * Safely parse a JSON payload from localStorage, returning null on any failure.
   *
   * @param {string} key
   * @returns {*}
   */
  function readJsonStorage(key) {
    if (!key) return null;
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function createSolveTimer(opts) {
    return isFn(FootyUI.createSolveTimer) ? FootyUI.createSolveTimer(opts) : null;
  }

  /**
   * Initialize standard FootyUI widgets from per-game configuration options.
   *
   * @param {Object} [opts]
   * @param {string} [opts.gameId] - Game identifier for FootyStorage.
   * @param {string} [opts.accentColor] - Hex accent color passed to FootyUI.initAccentColor.
   * @param {boolean} [opts.storage] - Set false to skip FootyStorage creation.
   * @param {boolean|Object} [opts.wrongGuesses] - True for default IDs, or `{ sectionId, containerId }`.
   * @param {Object} [opts.lives] - Options merged with standard counter/heart/add-life IDs for FootyLives.
   * @param {boolean|Object} [opts.modal] - Set false to skip FootyModal; object merges with standard modal IDs.
   * @param {Object} [opts.dayNavigation] - Options passed to FootyUI.initDayNavigation.
   * @returns {{ storage: Object|null, wrongGuesses: Object|null, livesCtrl: Object|null, modal: Object|null }}
   */
  function createStandardUI(opts) {
    const cfg = opts || {};

    if (cfg.accentColor && isFn(FootyUI.initAccentColor)) {
      FootyUI.initAccentColor(cfg.accentColor);
    }

    let storage = null;
    if (cfg.storage !== false && cfg.gameId) {
      storage = new FootyUI.FootyStorage(cfg.gameId);
    }

    let wrongGuesses = null;
    if (cfg.wrongGuesses) {
      const wgCfg = typeof cfg.wrongGuesses === 'object' ? cfg.wrongGuesses : {};
      wrongGuesses = new FootyUI.FootyWrongGuesses(
        wgCfg.sectionId || 'wrong-guesses-section',
        wgCfg.containerId || 'wrong-guesses-container'
      );
    }

    let livesCtrl = null;
    if (cfg.lives && typeof cfg.lives === 'object') {
      const livesOpts = { counterId: 'lives-counter', heartId: 'fa-heart-icon', ...cfg.lives };
      if (cfg.lives.addBtnId === undefined) livesOpts.addBtnId = 'add-life-btn';
      else if (cfg.lives.addBtnId === false || cfg.lives.addBtnId === null) {
        delete livesOpts.addBtnId;
      }
      livesCtrl = new FootyUI.FootyLives(livesOpts);
    }

    let modal = null;
    if (cfg.modal !== false) {
      modal = new FootyUI.FootyModal({
        modalId: 'result-modal',
        iconId: 'modal-icon',
        titleId: 'modal-title',
        messageId: 'modal-message',
        scoreId: 'modal-score',
        streakId: 'modal-streak',
        backInTimeContainerId: 'back-in-time-container',
        ...(cfg.modal && typeof cfg.modal === 'object' ? cfg.modal : null),
      });
    }

    let solveTimer = null;
    if (storage && cfg.solveTimer !== false) {
      solveTimer = createSolveTimer();
      storage._solveTimer = solveTimer;
      if (modal) modal._solveTimer = solveTimer;
    }

    if (cfg.dayNavigation && typeof FootyUI !== 'undefined' && isFn(FootyUI.initDayNavigation)) {
      FootyUI.initDayNavigation(cfg.dayNavigation);
    }

    return {
      storage,
      wrongGuesses,
      livesCtrl,
      modal,
      solveTimer,
    };
  }

  /**
   * Bind a give-up button to a localized FootyUI.confirm dialog using FootyI18n.t keys.
   * Replaces duplicated click handlers and hardcoded isSpanishLocale() ternaries.
   *
   * @param {Object} opts
   * @param {string} [opts.buttonId='give-up-btn']
   * @param {Function} [opts.isGameOver] - Returns true if the game has already ended.
   * @param {Function} [opts.canGiveUp] - Optional extra guard returning false to ignore click.
   * @param {string} [opts.titleKey='top10_give_up_title']
   * @param {string} [opts.titleFallback='GIVE UP?']
   * @param {string} [opts.messageKey='top10_give_up_msg']
   * @param {string} [opts.messageFallback='Are you sure you want to give up and reveal all answers?']
   * @param {string} [opts.confirmKey='top10_give_up_confirm']
   * @param {string} [opts.confirmFallback='GIVE UP']
   * @param {string} [opts.cancelKey='top10_give_up_cancel']
   * @param {string} [opts.cancelFallback='KEEP PLAYING']
   * @param {Function} opts.onConfirm - Callback executed when the player confirms surrender.
   * @returns {Function} Handler function attached to the button (can also be invoked directly).
   */
  function bindGiveUpButton(opts) {
    const cfg = opts || {};
    const g = (k, s, def) =>
      loc(cfg[`${k}Key`] || `top10_give_up_${s}`, cfg[`${k}Fallback`] || def);
    const handler = () => {
      if ((isFn(cfg.isGameOver) && cfg.isGameOver()) || (isFn(cfg.canGiveUp) && !cfg.canGiveUp())) {
        return;
      }
      FootyUI.confirm({
        title: g('title', 'title', 'GIVE UP?'),
        message: g('message', 'msg', 'Are you sure you want to give up and reveal all answers?'),
        confirmText: g('confirm', 'confirm', 'GIVE UP'),
        cancelText: g('cancel', 'cancel', 'KEEP PLAYING'),
        onConfirm: () => {
          if (isFn(cfg.onConfirm)) cfg.onConfirm();
        },
      });
    };

    const btn = document.getElementById(cfg.buttonId || 'give-up-btn');
    if (btn) btn.addEventListener('click', handler);
    return handler;
  }

  /**
   * Bind Enter-key handling on a guess input with explicit autocomplete mode flags.
   *
   * Supported modes:
   * - 'select-and-submit': preventDefault, selectHighlightedOrTop() if list is open, then submit.
   * - 'select-or-submit': preventDefault, if list is open selectHighlightedOrTop() and return; else submit.
   * - 'submit-when-hidden': submit only when list has class 'hidden'; preventDefault controlled by `opts.preventDefault`.
   *
   * @param {Object} opts
   * @param {string} [opts.inputId='guess-input']
   * @param {string} [opts.listId='autocomplete-list']
   * @param {string} [opts.mode='select-and-submit']
   * @param {boolean} [opts.preventDefault] - For 'submit-when-hidden' mode, whether to call e.preventDefault().
   * @param {Object|Function} [opts.dropdown] - FootyDropdown instance or getter function.
   * @param {Function} opts.onSubmit - Submission callback.
   * @returns {Function|null} Attached keydown handler, or null if input element not found.
   */
  function bindGuessEnter(opts) {
    const cfg = opts || {};
    const input = document.getElementById(cfg.inputId || 'guess-input');
    if (!input) return null;

    const listId = cfg.listId || 'autocomplete-list';
    const mode = cfg.mode || 'select-and-submit';

    const handler = (e) => {
      if (e.key !== 'Enter') return;
      const list = document.getElementById(listId);
      const isHidden = Boolean(list && list.classList.contains('hidden'));
      const dd = isFn(cfg.dropdown) ? cfg.dropdown() : cfg.dropdown;

      if (mode === 'submit-when-hidden') {
        if (isHidden) {
          if (cfg.preventDefault) e.preventDefault();
          if (isFn(cfg.onSubmit)) cfg.onSubmit();
        }
        return;
      }

      e.preventDefault();
      if (list && !isHidden && dd) {
        dd.selectHighlightedOrTop();
        if (mode === 'select-or-submit') return;
      }
      if (isFn(cfg.onSubmit)) cfg.onSubmit();
    };

    input.addEventListener('keydown', handler);
    return handler;
  }

  /**
   * Create a persistence lifecycle controller sharing common storage lookup,
   * in-progress save/restore, back-in-time links, and `isRestore` guard flows.
   *
   * @param {Object} opts
   * @param {Object|Function} opts.storage - FootyStorage instance or getter function.
   * @param {string} opts.gameId
   * @param {number|string|Function} opts.puzzleNum
   * @param {boolean|Function} [opts.isBackInTime=false]
   * @param {number|Function} [opts.maxBackDays=7]
   * @param {Function} [opts.isGameOver] - Guard returning true when game is finished.
   * @param {boolean} [opts.allowSaveWhenGameOver=false]
   * @param {boolean} [opts.catchErrors=false] - Wrap save/restore calls in try/catch.
   * @param {Function} [opts.buildState] - Returns serializable in-progress state object.
   * @param {Function} [opts.validateInProgress] - Optional predicate to accept/reject saved state.
   * @param {Function} [opts.onRestoreInProgress] - Called with `(saved, { isRestore: true })`.
   * @param {Function} [opts.validateResult] - Optional predicate to accept/reject completed result.
   * @param {Function} [opts.getCompletedSnapshotKey] - Optional function returning a localStorage key for completed snapshot JSON.
   * @param {Function} [opts.onAlreadyPlayed] - Called with `(result, { isRestore: true, stats, bitLinks, completedSnapshot })`.
   * @returns {{ save: Function, restore: Function, checkPlayed: Function, hydrate: Function }}
   */
  function createPersistenceLifecycle(opts) {
    const cfg = opts || {};

    const resolve = (val) => (isFn(val) ? val() : val);
    const getStorage = () => resolve(cfg.storage);

    function runGuarded(exec) {
      if (!cfg.catchErrors) return exec();
      try {
        return exec();
      } catch (_) {
        return false;
      }
    }

    function save() {
      if (!cfg.allowSaveWhenGameOver && isFn(cfg.isGameOver) && cfg.isGameOver()) return false;
      const store = getStorage();
      if (!store || !isFn(cfg.buildState)) return false;

      return runGuarded(() => {
        const state = cfg.buildState();
        if (state == null) return false;
        store.saveInProgress(resolve(cfg.puzzleNum), state, Boolean(resolve(cfg.isBackInTime)));
        return true;
      });
    }

    function restore() {
      const store = getStorage();
      if (!store || !isFn(cfg.onRestoreInProgress)) return false;

      return runGuarded(() => {
        const saved = store.getInProgress(
          resolve(cfg.puzzleNum),
          Boolean(resolve(cfg.isBackInTime))
        );
        if (!saved || (isFn(cfg.validateInProgress) && !cfg.validateInProgress(saved))) {
          return false;
        }
        if (saved && isNum(saved.elapsedSec) && saved.elapsedSec > 0) {
          store._solveTimer?.restore?.(saved.elapsedSec);
        }
        cfg.onRestoreInProgress(saved, { isRestore: true });
        return true;
      });
    }

    function checkPlayed() {
      const store = getStorage();
      if (!store || !isFn(cfg.onAlreadyPlayed)) return false;

      const pNum = resolve(cfg.puzzleNum);
      const isBit = Boolean(resolve(cfg.isBackInTime));
      const result = store.getPuzzleResult(pNum, isBit);
      if (!result || (isFn(cfg.validateResult) && !cfg.validateResult(result))) return false;
      store._solveTimer?.destroy?.();

      const stats = isFn(store.getStats)
        ? store.getStats()
        : { streak: result.streak || 0, bestStreak: 0 };
      const bitLinks =
        isBit || typeof FootyUI === 'undefined' || !isFn(FootyUI.buildBackInTimeLinks)
          ? []
          : FootyUI.buildBackInTimeLinks(cfg.gameId, resolve(cfg.maxBackDays), store, pNum);
      const completedSnapshot = isFn(cfg.getCompletedSnapshotKey)
        ? readJsonStorage(cfg.getCompletedSnapshotKey(getLeagueScope(cfg.gameId), pNum, isBit))
        : null;

      cfg.onAlreadyPlayed(result, { isRestore: true, stats, bitLinks, completedSnapshot });
      return true;
    }

    function hydrate() {
      const played = checkPlayed();
      if (!played && !(isFn(cfg.isGameOver) && cfg.isGameOver())) {
        restore();
        const store = getStorage();
        store?._solveTimer?.setPauseSave?.(() => {
          if (!(isFn(cfg.isGameOver) && cfg.isGameOver())) save();
        });
      }
      return played;
    }

    return {
      save,
      restore,
      checkPlayed,
      hydrate,
    };
  }

  const DEFAULT_RARITY_BUCKETS = [5, 10, 15, 25, 35, 50, 65, 75, 85, 95];
  const NEUTRAL_RARITY_WEIGHT = 50;
  const slotBenchmarkCache = typeof WeakMap === 'function' ? new WeakMap() : null;

  const resolveRarityTable = (buckets) =>
    isArr(buckets) && buckets.length > 0 ? buckets : DEFAULT_RARITY_BUCKETS;

  function resolveNormalizer(normFn) {
    if (isFn(normFn)) return normFn;
    if (typeof FootyUI !== 'undefined' && isFn(FootyUI.normalizeStr)) return FootyUI.normalizeStr;
    return (s) =>
      String(s || '')
        .toLowerCase()
        .trim();
  }

  const HTML_ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function escapeHtml(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, (c) => HTML_ESC[c]);
  }

  function clampWeight(w) {
    return isNum(w) ? Math.max(1, Math.min(99, Math.round(w))) : NEUTRAL_RARITY_WEIGHT;
  }

  function extractCandidateName(entry) {
    if (entry && typeof entry === 'object') {
      return String(entry.Name || entry.name || entry.player_name || '').trim();
    }
    return String(entry || '').trim();
  }

  function getRarityWeightAtIndex(index, weightStr, buckets) {
    if (!isStr(weightStr) || index !== (index | 0) || index < 0 || index >= weightStr.length) {
      return NEUTRAL_RARITY_WEIGHT;
    }
    const weight = resolveRarityTable(buckets)[weightStr.charCodeAt(index) - 48];
    return isNum(weight) ? weight : NEUTRAL_RARITY_WEIGHT;
  }

  function createRarityLookup(candidates, weightStr, buckets, normFn) {
    if (!isArr(candidates) || !isStr(weightStr) || !weightStr.length) {
      return () => NEUTRAL_RARITY_WEIGHT;
    }
    const normalize = resolveNormalizer(normFn);
    const exactMap = new Map();
    const normMap = new Map();
    for (let i = 0; i < candidates.length; i++) {
      const entry = candidates[i];
      const w = getRarityWeightAtIndex(i, weightStr, buckets);
      if (isStr(entry) && !exactMap.has(entry)) exactMap.set(entry, w);
      const normName = normalize(extractCandidateName(entry));
      if (normName && !normMap.has(normName)) normMap.set(normName, w);
    }
    return (playerName) =>
      !playerName
        ? NEUTRAL_RARITY_WEIGHT
        : exactMap.has(playerName)
          ? exactMap.get(playerName)
          : (normMap.get(normalize(playerName)) ?? NEUTRAL_RARITY_WEIGHT);
  }

  function lookupPlayerRarityWeight(playerName, candidates, weightStr, buckets, normFn) {
    if (!playerName || !isArr(candidates) || !isStr(weightStr)) {
      return NEUTRAL_RARITY_WEIGHT;
    }
    let idx = candidates.indexOf(playerName);
    if (idx === -1) {
      const normalize = resolveNormalizer(normFn);
      const targetNorm = normalize(playerName);
      idx = candidates.findIndex((c) => normalize(extractCandidateName(c)) === targetNorm);
    }
    return getRarityWeightAtIndex(idx, weightStr, buckets);
  }

  function getSlotRarityBenchmarks(candidates, weightStr, buckets) {
    if (!isArr(candidates) || !isStr(weightStr) || !weightStr.length) {
      return null;
    }
    const table = resolveRarityTable(buckets);
    const cacheKey = `${candidates.length}|${weightStr}|${table === DEFAULT_RARITY_BUCKETS ? '' : table}`;
    let byKey = slotBenchmarkCache?.get(candidates);
    if (byKey?.has(cacheKey)) return byKey.get(cacheKey);

    const len = Math.min(candidates.length, weightStr.length);
    let mostPopular = null;
    let rarestPossible = null;

    for (let i = 0; i < len; i++) {
      const name = extractCandidateName(candidates[i]);
      if (!name) continue;
      const weight = clampWeight(getRarityWeightAtIndex(i, weightStr, table));
      if (!mostPopular || weight > mostPopular.weight) mostPopular = { name, weight };
      if (!rarestPossible || weight < rarestPossible.weight) rarestPossible = { name, weight };
    }

    const result = mostPopular && rarestPossible ? { mostPopular, rarestPossible } : null;
    if (slotBenchmarkCache) {
      if (!byKey) slotBenchmarkCache.set(candidates, (byKey = new Map()));
      byKey.set(cacheKey, result);
    }
    return result;
  }

  function computeRaritySummary(picks, totalSlots, opts) {
    const items = isArr(picks) ? picks : [];
    const defaultBuckets = opts && isArr(opts.buckets) ? opts.buckets : undefined;

    let solvedCount = 0;
    let weightSum = 0;
    let rarestPick = null;
    const pickBreakdown = [];

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item) continue;
      const isSolved = Boolean(item.name) && item.solved !== false;
      const benchmarks =
        item.mostPopular || item.rarestPossible
          ? {
              mostPopular: item.mostPopular || null,
              rarestPossible: item.rarestPossible || null,
            }
          : getSlotRarityBenchmarks(
              item.candidates,
              item.weightStr,
              item.buckets || defaultBuckets
            );

      let w = null;
      if (isSolved) {
        solvedCount++;
        w = clampWeight(item.weight);
        weightSum += w;
        if (!rarestPick || w < rarestPick.weight) {
          rarestPick = { name: item.name, weight: w };
        }
      }

      if (isSolved || item.label || benchmarks) {
        pickBreakdown.push({
          name: isSolved ? item.name : null,
          weight: w,
          label: item.label || '',
          solved: isSolved,
          mostPopular: benchmarks ? benchmarks.mostPopular : null,
          rarestPossible: benchmarks ? benchmarks.rarestPossible : null,
        });
      }
    }

    const total = Math.max(Number(totalSlots) || 0, solvedCount, 1);
    const isInstantWin = Boolean(opts && opts.instantWin);
    const unsolved = isInstantWin ? 0 : Math.max(0, total - solvedCount);

    const rarityScore = weightSum + unsolved * 100;
    const effectiveSlots = isInstantWin ? Math.max(solvedCount, 1) : total;
    const avgWeight = rarityScore / effectiveSlots;

    const [tierSlug, fallbackTier] =
      unsolved === 0 && avgWeight <= 20
        ? ['unicorn', 'Unicorn']
        : unsolved === 0 && avgWeight <= 35
          ? ['deep_cut', 'Deep Cut']
          : avgWeight <= 55
            ? ['cult_hero', 'Cult Hero']
            : avgWeight <= 75
              ? ['crowd_fav', 'Crowd Favorite']
              : ['household', 'Household Name'];
    const rarityTierKey = `rarity_tier_${tierSlug}`;

    return {
      rarityScore,
      rarityTierKey,
      rarityTier: loc(rarityTierKey, fallbackTier),
      rarestPick,
      pickBreakdown,
    };
  }

  /**
   * Build badge tone class, tooltip title, and localized screen-reader text.
   * Dynamic i18n keys: rarity_badge_popular_sr, rarity_badge_rarest_sr,
   * rarity_badge_missed_sr, rarity_badge_pick_sr.
   */
  function getRarityBadgeMeta(weight, variant) {
    const isEs = isEsLocale();
    const cfg =
      variant === 'popular'
        ? [
            'popular',
            isEs ? `Más popular (${weight})` : `Most popular (${weight})`,
            `Most popular rarity score ${weight}`,
          ]
        : variant === 'rarest'
          ? [
              'rarest',
              isEs ? `Más raro posible (${weight})` : `Rarest possible (${weight})`,
              `Rarest possible rarity score ${weight}`,
            ]
          : variant === 'missed'
            ? [
                'missed',
                isEs ? `Casilla fallada (+${weight})` : `Missed slot (+${weight})`,
                `Missed slot penalty ${weight}`,
              ]
            : [
                'pick',
                isEs
                  ? `Rareza: ${weight} (menor es más raro)`
                  : `Rarity: ${weight} (lower is rarer)`,
                `Rarity score ${weight}, lower is rarer`,
              ];
    return {
      toneClass: `fa-pick-rarity-badge--${cfg[0]}`,
      title: cfg[1],
      srText: loc(`rarity_badge_${cfg[0]}_sr`, cfg[2], { weight }),
    };
  }

  function resolveBadgeProps(weight, opts) {
    const variant = opts?.variant || 'pick';
    const w = variant === 'missed' ? Math.round(Number(weight) || 100) : clampWeight(weight);
    const meta = getRarityBadgeMeta(w, variant);
    const cls = `fa-pick-rarity-badge ${meta.toneClass}${opts?.compact ? ' fa-pick-rarity-badge--compact' : ''}`;
    return { w, meta, cls, pfx: opts?.prefix ? `${opts.prefix} ` : '' };
  }

  function renderRarityBadgeHtml(weight, opts) {
    const { w, meta, cls, pfx } = resolveBadgeProps(weight, opts);
    return `<span class="${cls}" title="${escapeHtml(meta.title)}"><span class="fa-sr-only">${escapeHtml(meta.srText)}</span><span aria-hidden="true">${escapeHtml(pfx)}${w}</span></span>`;
  }

  function createRarityBadge(weight, opts) {
    if (typeof document === 'undefined' || !isFn(document.createElement)) return null;
    const { w, meta, cls, pfx } = resolveBadgeProps(weight, opts);
    const span = mk('span', cls);
    span.title = meta.title;
    mk('span', 'fa-sr-only', meta.srText, span);
    mk('span', '', `${pfx}${w}`, span).setAttribute('aria-hidden', 'true');
    return span;
  }

  const BENCH_WRAP_CLS =
    'fa-rarity-benchmarks mt-2 pt-2 border-t border-white/5 flex flex-wrap items-center justify-between gap-2 text-[11px]';
  const BENCH_LBL_CLS =
    'text-[10px] font-mono uppercase tracking-wider text-on-surface-variant shrink-0';
  const benchPillCls = (r) =>
    `inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md font-medium truncate ${
      r
        ? 'bg-accent/10 border border-accent/30 text-accent'
        : 'bg-white/5 border border-white/10 text-white'
    }`;
  const benchWeightCls = (r) =>
    `font-mono font-bold shrink-0 ${r ? 'text-accent' : 'text-on-surface-variant'}`;
  const benchTitle = (r) =>
    isEsLocale()
      ? r
        ? 'Más Raro Posible'
        : 'Más Popular'
      : r
        ? 'Rarest Possible'
        : 'Most Popular';

  function createCandidateBenchmarksStrip(benchmarks, opts) {
    if (
      (!benchmarks?.mostPopular && !benchmarks?.rarestPossible) ||
      typeof document === 'undefined' ||
      !isFn(document.createElement)
    ) {
      return null;
    }
    const wrap = mk('div', opts?.className || BENCH_WRAP_CLS);
    const appendPill = (item, isRarest) => {
      if (!item?.name) return;
      const group = mk('div', 'flex items-center gap-1.5 min-w-0', null, wrap);
      mk('span', BENCH_LBL_CLS, `${benchTitle(isRarest)}:`, group);
      const pill = mk('span', benchPillCls(isRarest), null, group);
      mk('span', 'truncate', item.name, pill);
      mk('span', benchWeightCls(isRarest), String(clampWeight(item.weight)), pill);
    };
    appendPill(benchmarks.mostPopular, false);
    appendPill(benchmarks.rarestPossible, true);
    return wrap;
  }

  function renderCandidateBenchmarksHtml(benchmarks) {
    if (!benchmarks?.mostPopular && !benchmarks?.rarestPossible) return '';
    const pillHtml = (item, isRarest) =>
      item?.name
        ? `<div class="flex items-center gap-1.5 min-w-0"><span class="${BENCH_LBL_CLS}">${benchTitle(isRarest)}:</span><span class="${benchPillCls(isRarest)}"><span class="truncate">${escapeHtml(item.name)}</span><span class="${benchWeightCls(isRarest)}">${clampWeight(item.weight)}</span></span></div>`
        : '';
    const body =
      pillHtml(benchmarks.mostPopular, false) + pillHtml(benchmarks.rarestPossible, true);
    return body ? `<div class="${BENCH_WRAP_CLS}">${body}</div>` : '';
  }

  function renderModalRarityRow(rarityRow, opts) {
    if (!rarityRow || !opts || typeof document === 'undefined') return;
    const tierText = opts.rarityTier || (opts.rarityTierKey ? loc(opts.rarityTierKey, '') : '');
    const tierIcon =
      { un: '🦄', de: '💎', cu: '🎯', cr: '⭐', ho: '🏟️' }[
        (opts.rarityTierKey || '').slice(12, 14)
      ] || '💎';

    rarityRow.title = loc('rarity_tooltip', 'Lower is rarer (1–99 per pick, +100 per missed slot)');
    rarityRow.textContent = '';

    const topLine = mk('div', 'flex items-center justify-between gap-2 flex-wrap', null, rarityRow);
    const labelWrap = mk('div', 'flex items-center gap-2', null, topLine);
    mk(
      'span',
      'text-[10px] sm:text-xs font-mono uppercase tracking-widest text-on-surface-variant',
      loc('rarity_score', 'Rarity Score'),
      labelWrap
    );
    mk(
      'span',
      'font-headline text-xl sm:text-2xl text-accent leading-none',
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

    if (opts.rarestPick && opts.rarestPick.name) {
      const pickLine = mk(
        'div',
        'text-[11px] font-mono text-on-surface-variant flex items-center justify-between gap-2 flex-wrap',
        null,
        rarityRow,
        'modal-rarest-pick'
      );
      mk('span', '', `${loc('rarity_rarest_pick', 'Rarest Pick')}:`, pickLine);
      mk(
        'span',
        'text-white font-semibold',
        `${opts.rarestPick.name} (${opts.rarestPick.weight})`,
        pickLine
      );
    }

    const breakdown = isArr(opts.pickBreakdown) ? opts.pickBreakdown : [];
    if (breakdown.length > 0) {
      const tableWrap = mk(
        'div',
        'mt-2 pt-2 border-t border-white/10 text-[11px]',
        null,
        rarityRow,
        'modal-rarity-breakdown'
      );

      const rowsWrap = mk('div', 'fa-rarity-breakdown-scroll', null, tableWrap);
      rowsWrap.setAttribute('tabindex', '0');
      rowsWrap.setAttribute('role', 'region');
      rowsWrap.setAttribute(
        'aria-label',
        loc('rarity_breakdown_region', 'Per-pick rarity breakdown')
      );

      const table = mk('table', 'fa-rarity-breakdown-table', null, rowsWrap);
      mk(
        'caption',
        'fa-sr-only',
        loc(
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
        mk('th', '', loc(k, fb), headerRow).setAttribute('scope', 'col');
      }

      const tbody = mk('tbody', '', null, table);
      const missedLabel = loc('rarity_missed_label', 'Missed');

      for (let i = 0; i < breakdown.length; i++) {
        const entry = breakdown[i];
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
        const pickBadge = createRarityBadge(hasW ? entry.weight : 100, {
          variant: hasW ? 'pick' : 'missed',
          compact: true,
        });
        if (pickBadge) pickCell.appendChild(pickBadge);

        const renderBenchTd = (item, wCls) => {
          const td = mk('td', 'fa-rarity-benchmark-cell', null, row);
          mk(
            'span',
            `fa-rarity-benchmark-weight ${wCls}`,
            item ? String(clampWeight(item.weight)) : '—',
            td
          );
          if (item && item.name) mk('span', 'fa-rarity-benchmark-name', item.name, td);
        };
        renderBenchTd(entry.mostPopular, 'text-on-surface-variant');
        renderBenchTd(entry.rarestPossible, 'text-accent font-semibold');
      }
    }
  }

  window.FootyEngineKit = {
    onReady,
    createSolveTimer,
    createStandardUI,
    bindGiveUpButton,
    bindGuessEnter,
    createPersistenceLifecycle,
    getLeagueScope,
    isActiveLeagueMode,
    readJsonStorage,
    getRarityWeightAtIndex,
    createRarityLookup,
    lookupPlayerRarityWeight,
    getSlotRarityBenchmarks,
    computeRaritySummary,
    createRarityBadge,
    renderRarityBadgeHtml,
    createCandidateBenchmarksStrip,
    renderCandidateBenchmarksHtml,
    renderModalRarityRow,
  };
})();
