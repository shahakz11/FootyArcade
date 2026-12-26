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
    parent?.appendChild?.(n);
    return n;
  };
  const hasDom = () => typeof document !== 'undefined' && isFn(document.createElement);
  const $ = (id) => document.getElementById(id);

  function onReady(fn) {
    if (!isFn(fn)) return;
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn);
    else fn();
  }

  const getLeagueScope = (gameId) => window.FootyLeagueMode?.getStorageScope?.(gameId) || '';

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
    try {
      return key ? JSON.parse(localStorage.getItem(key) || 'null') : null;
    } catch (_) {
      return null;
    }
  }

  const isReplayMode = (gameId) => Boolean(window.FootyLeagueMode?.isReplayMode?.(gameId));

  /**
   * Safely serialize and write a JSON payload to localStorage, skipping writes in replay mode.
   *
   * @param {string} key
   * @param {*} value
   * @param {string} [gameId]
   * @returns {boolean}
   */
  function writeJsonStorage(key, value, gameId) {
    if (!key || isReplayMode(gameId)) return false;
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (_) {
      return false;
    }
  }

  /**
   * Safely remove a localStorage key, skipping removals in replay mode.
   *
   * @param {string} key
   * @param {string} [gameId]
   * @returns {boolean}
   */
  function removeStorageItem(key, gameId) {
    if (!key || isReplayMode(gameId)) return false;
    try {
      localStorage.removeItem(key);
      return true;
    } catch (_) {
      return false;
    }
  }

  const createSolveTimer = (opts) => FootyUI.createSolveTimer?.(opts) || null;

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
    if (cfg.accentColor) FootyUI.initAccentColor?.(cfg.accentColor);
    const storage =
      cfg.storage !== false && cfg.gameId ? new FootyUI.FootyStorage(cfg.gameId) : null;
    const wgCfg = typeof cfg.wrongGuesses === 'object' ? cfg.wrongGuesses : {};
    const wrongGuesses = cfg.wrongGuesses
      ? new FootyUI.FootyWrongGuesses(
          wgCfg.sectionId || 'wrong-guesses-section',
          wgCfg.containerId || 'wrong-guesses-container'
        )
      : null;
    let livesCtrl = null;
    if (cfg.lives && typeof cfg.lives === 'object') {
      const livesOpts = { counterId: 'lives-counter', heartId: 'fa-heart-icon', ...cfg.lives };
      if (cfg.lives.addBtnId === undefined) livesOpts.addBtnId = 'add-life-btn';
      else if (!cfg.lives.addBtnId) delete livesOpts.addBtnId;
      livesCtrl = new FootyUI.FootyLives(livesOpts);
    }
    const modal =
      cfg.modal !== false
        ? new FootyUI.FootyModal({
            modalId: 'result-modal',
            iconId: 'modal-icon',
            titleId: 'modal-title',
            messageId: 'modal-message',
            scoreId: 'modal-score',
            streakId: 'modal-streak',
            backInTimeContainerId: 'back-in-time-container',
            ...(typeof cfg.modal === 'object' ? cfg.modal : null),
          })
        : null;
    const solveTimer = storage && cfg.solveTimer !== false ? createSolveTimer() : null;
    if (solveTimer) {
      storage._solveTimer = solveTimer;
      if (modal) modal._solveTimer = solveTimer;
    }
    if (cfg.dayNavigation && FootyUI.initDayNavigation) {
      FootyUI.initDayNavigation(cfg.dayNavigation);
    }
    return { storage, wrongGuesses, livesCtrl, modal, solveTimer };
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
      if (cfg.isGameOver?.() || (cfg.canGiveUp && !cfg.canGiveUp())) return;
      FootyUI.confirm({
        title: g('title', 'title', 'GIVE UP?'),
        message: g('message', 'msg', 'Are you sure you want to give up and reveal all answers?'),
        confirmText: g('confirm', 'confirm', 'GIVE UP'),
        cancelText: g('cancel', 'cancel', 'KEEP PLAYING'),
        onConfirm: () => cfg.onConfirm?.(),
      });
    };

    $(cfg.buttonId || 'give-up-btn')?.addEventListener('click', handler);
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
    const input = $(cfg.inputId || 'guess-input');
    if (!input) return null;

    const listId = cfg.listId || 'autocomplete-list';
    const mode = cfg.mode || 'select-and-submit';

    const handler = (e) => {
      if (e.key !== 'Enter') return;
      const list = $(listId);
      const isHidden = Boolean(list?.classList.contains('hidden'));
      const dd = isFn(cfg.dropdown) ? cfg.dropdown() : cfg.dropdown;

      if (mode === 'submit-when-hidden') {
        if (isHidden) {
          if (cfg.preventDefault) e.preventDefault();
          cfg.onSubmit?.();
        }
        return;
      }

      e.preventDefault();
      if (list && !isHidden && dd) {
        dd.selectHighlightedOrTop();
        if (mode === 'select-or-submit') return;
      }
      cfg.onSubmit?.();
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
    const isOver = () => Boolean(cfg.isGameOver?.());
    const getBit = () => Boolean(resolve(cfg.isBackInTime));

    const runGuarded = (exec) => {
      if (!cfg.catchErrors) return exec();
      try {
        return exec();
      } catch (_) {
        return false;
      }
    };

    function save() {
      if (pnp('isActive') || (!cfg.allowSaveWhenGameOver && isOver())) return false;
      const store = getStorage();
      if (!store || !isFn(cfg.buildState)) return false;

      return runGuarded(() => {
        const state = cfg.buildState();
        if (state == null) return false;
        store.saveInProgress(resolve(cfg.puzzleNum), state, getBit());
        return true;
      });
    }

    function restore() {
      const store = getStorage();
      if (!store || !isFn(cfg.onRestoreInProgress)) return false;

      return runGuarded(() => {
        const saved = store.getInProgress(resolve(cfg.puzzleNum), getBit());
        if (!saved || (cfg.validateInProgress && !cfg.validateInProgress(saved))) return false;
        if (saved.elapsedSec > 0) store._solveTimer?.restore?.(saved.elapsedSec);
        cfg.onRestoreInProgress(saved, { isRestore: true });
        return true;
      });
    }

    function checkPlayed() {
      const store = getStorage();
      if (!store || !isFn(cfg.onAlreadyPlayed)) return false;

      const pNum = resolve(cfg.puzzleNum);
      const isBit = getBit();
      const result = store.getPuzzleResult(pNum, isBit);
      if (!result || (cfg.validateResult && !cfg.validateResult(result))) return false;
      store._solveTimer?.destroy?.();

      const stats = store.getStats?.() || { streak: result.streak || 0, bestStreak: 0 };
      const bitLinks =
        typeof FootyUI === 'undefined'
          ? []
          : FootyUI.buildBackInTimeLinks?.(cfg.gameId, resolve(cfg.maxBackDays), store, pNum) || [];
      const completedSnapshot = cfg.getCompletedSnapshotKey
        ? readJsonStorage(cfg.getCompletedSnapshotKey(getLeagueScope(cfg.gameId), pNum, isBit))
        : null;

      cfg.onAlreadyPlayed(result, { isRestore: true, stats, bitLinks, completedSnapshot });
      return true;
    }

    function hydrate() {
      const played = checkPlayed();
      if (!played && !isOver()) {
        restore();
        getStorage()?._solveTimer?.setPauseSave?.(() => !isOver() && save());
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
  const slotBenchmarkCache = new WeakMap();
  const rarityLookupCache = new WeakMap();

  const resolveRarityTable = (buckets) =>
    isArr(buckets) && buckets.length > 0 ? buckets : DEFAULT_RARITY_BUCKETS;

  const fallbackNormalizer = (s) =>
    String(s || '')
      .toLowerCase()
      .trim();

  function resolveNormalizer(normFn) {
    if (isFn(normFn)) return normFn;
    if (typeof FootyUI !== 'undefined' && isFn(FootyUI.normalizeStr)) return FootyUI.normalizeStr;
    return fallbackNormalizer;
  }

  const HTML_ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function escapeHtml(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, (c) => HTML_ESC[c]);
  }

  function clampWeight(w) {
    return isNum(w) ? Math.max(1, Math.min(99, Math.round(w))) : NEUTRAL_RARITY_WEIGHT;
  }

  const extractCandidateName = (e) =>
    String((e && typeof e === 'object' ? e.Name || e.name || e.player_name : e) || '').trim();

  function getRarityWeightAtIndex(index, weightStr, buckets) {
    if (!isStr(weightStr) || index !== (index | 0) || index < 0 || index >= weightStr.length) {
      return NEUTRAL_RARITY_WEIGHT;
    }
    const weight = resolveRarityTable(buckets)[weightStr.charCodeAt(index) - 48];
    return isNum(weight) ? weight : NEUTRAL_RARITY_WEIGHT;
  }

  // Memoized by candidates ref -> normalizer fn ref -> weightStr -> length|buckets.
  // In-place mutation of candidates elements without changing length is unsupported,
  // matching the slotBenchmarkCache contract in getSlotRarityBenchmarks.
  function createRarityLookup(candidates, weightStr, buckets, normFn) {
    if (!isArr(candidates) || !isStr(weightStr) || !weightStr.length) {
      return () => NEUTRAL_RARITY_WEIGHT;
    }
    const normalize = resolveNormalizer(normFn);
    const table = resolveRarityTable(buckets);
    const metaKey = `${candidates.length}|${table === DEFAULT_RARITY_BUCKETS ? '' : table}`;
    let byNorm = rarityLookupCache.get(candidates);
    let byWeight = byNorm?.get(normalize);
    let byMeta = byWeight?.get(weightStr);
    if (byMeta?.has(metaKey)) return byMeta.get(metaKey);

    const map = new Map();
    for (let i = 0; i < candidates.length; i++) {
      const entry = candidates[i];
      const w = getRarityWeightAtIndex(i, weightStr, table);
      if (isStr(entry) && !map.has(entry)) map.set(entry, w);
      const normName = normalize(extractCandidateName(entry));
      if (normName && !map.has(normName)) map.set(normName, w);
    }
    const lookup = (playerName) =>
      playerName
        ? (map.get(playerName) ?? map.get(normalize(playerName)) ?? NEUTRAL_RARITY_WEIGHT)
        : NEUTRAL_RARITY_WEIGHT;
    if (!byNorm) rarityLookupCache.set(candidates, (byNorm = new WeakMap()));
    if (!byWeight) byNorm.set(normalize, (byWeight = new Map()));
    if (!byMeta) byWeight.set(weightStr, (byMeta = new Map()));
    byMeta.set(metaKey, lookup);
    return lookup;
  }

  function lookupPlayerRarityWeight(playerName, candidates, weightStr, buckets, normFn) {
    return createRarityLookup(candidates, weightStr, buckets, normFn)(playerName);
  }

  function getSlotRarityBenchmarks(candidates, weightStr, buckets) {
    if (!isArr(candidates) || !isStr(weightStr) || !weightStr.length) {
      return null;
    }
    const table = resolveRarityTable(buckets);
    const cacheKey = `${candidates.length}|${weightStr}|${table === DEFAULT_RARITY_BUCKETS ? '' : table}`;
    let byKey = slotBenchmarkCache.get(candidates);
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
    if (!byKey) slotBenchmarkCache.set(candidates, (byKey = new Map()));
    byKey.set(cacheKey, result);
    return result;
  }

  function lookupLiveSlotRate(rates, playerName, normalize) {
    if (!rates || typeof rates !== 'object' || !playerName) return null;
    if (Object.prototype.hasOwnProperty.call(rates, playerName)) {
      const exact = Number(rates[playerName]);
      if (Number.isFinite(exact)) return clampWeight(exact);
    }
    const targetNorm = normalize(playerName);
    if (!targetNorm) return null;
    const keys = Object.keys(rates);
    for (let i = 0; i < keys.length; i++) {
      if (normalize(keys[i]) === targetNorm) {
        const matched = Number(rates[keys[i]]);
        if (Number.isFinite(matched)) return clampWeight(matched);
      }
    }
    return null;
  }

  function computeRaritySummary(picks, totalSlots, opts) {
    const items = isArr(picks) ? picks : [];
    const defaultBuckets = opts && isArr(opts.buckets) ? opts.buckets : undefined;
    const liveSlotPicks =
      opts && opts.liveSlotPicks && typeof opts.liveSlotPicks === 'object'
        ? opts.liveSlotPicks
        : null;
    const liveSampleCount =
      opts && Number.isFinite(Number(opts.liveSampleCount))
        ? Math.max(0, Math.round(Number(opts.liveSampleCount)))
        : 0;
    const normalize = resolveNormalizer(opts && opts.normFn);

    let solvedCount = 0;
    let weightSum = 0;
    let rarestPick = null;
    let liveSlotsUsed = 0;
    const pickBreakdown = [];

    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx];
      if (!item) continue;
      const slotKey =
        item.slotKey !== undefined && item.slotKey !== null ? String(item.slotKey) : String(idx);
      const isSolved = Boolean(item.name) && item.solved !== false;
      const staticMostPopular = item.staticMostPopular || item.mostPopular || null;
      const staticRarestPossible = item.staticRarestPossible || item.rarestPossible || null;
      const benchmarks =
        staticMostPopular || staticRarestPossible
          ? {
              mostPopular: staticMostPopular,
              rarestPossible: staticRarestPossible,
            }
          : getSlotRarityBenchmarks(
              item.candidates,
              item.weightStr,
              item.buckets || defaultBuckets
            );

      const liveSlot =
        liveSlotPicks && Object.prototype.hasOwnProperty.call(liveSlotPicks, slotKey)
          ? liveSlotPicks[slotKey]
          : null;
      const liveTotal =
        liveSlot && Number.isFinite(Number(liveSlot.total)) ? Number(liveSlot.total) : 0;
      const hasLiveSlot = Boolean(
        liveSlot && liveTotal > 0 && liveSlot.rates && typeof liveSlot.rates === 'object'
      );
      if (hasLiveSlot) liveSlotsUsed++;

      const staticWeight = isSolved
        ? clampWeight(
            item.staticWeight !== undefined && item.staticWeight !== null
              ? item.staticWeight
              : item.weight
          )
        : null;

      let w = null;
      if (isSolved) {
        solvedCount++;
        if (hasLiveSlot) {
          const matchedRate = lookupLiveSlotRate(liveSlot.rates, item.name, normalize);
          w =
            matchedRate !== null
              ? matchedRate
              : clampWeight(Math.max(1, Math.round(100 / Math.max(liveTotal, 1))));
        } else {
          w = staticWeight;
        }
        weightSum += w;
        if (!rarestPick || w < rarestPick.weight) {
          rarestPick = { name: item.name, weight: w };
        }
      }

      let resolvedMostPopular = benchmarks ? benchmarks.mostPopular : null;
      let resolvedRarestPossible = benchmarks ? benchmarks.rarestPossible : null;
      if (hasLiveSlot) {
        if (liveSlot.top && liveSlot.top.name) {
          resolvedMostPopular = {
            name: String(liveSlot.top.name),
            weight: clampWeight(Number(liveSlot.top.pct)),
          };
        }
        const floorPct = clampWeight(Math.max(1, Math.round(100 / Math.max(liveTotal, 1))));
        let liveMinPick = null;
        for (const [candName, candPct] of Object.entries(liveSlot.rates)) {
          const pct = clampWeight(Number(candPct));
          if (!liveMinPick || pct < liveMinPick.weight) {
            liveMinPick = { name: candName, weight: pct };
          }
        }
        if (resolvedRarestPossible && resolvedRarestPossible.name) {
          const rarestLiveRate = lookupLiveSlotRate(
            liveSlot.rates,
            resolvedRarestPossible.name,
            normalize
          );
          if (rarestLiveRate === null) {
            resolvedRarestPossible = {
              name: resolvedRarestPossible.name,
              weight: Math.min(clampWeight(resolvedRarestPossible.weight), floorPct),
            };
          } else if (liveMinPick && liveMinPick.weight < rarestLiveRate) {
            resolvedRarestPossible = liveMinPick;
          } else {
            resolvedRarestPossible = {
              name: resolvedRarestPossible.name,
              weight: rarestLiveRate,
            };
          }
        } else if (liveMinPick) {
          resolvedRarestPossible = liveMinPick;
        }
      }

      if (isSolved || item.label || benchmarks || hasLiveSlot) {
        pickBreakdown.push({
          slotKey,
          name: isSolved ? item.name : null,
          weight: w,
          staticWeight,
          label: item.label || '',
          solved: isSolved,
          mostPopular: resolvedMostPopular,
          rarestPossible: resolvedRarestPossible,
          staticMostPopular: benchmarks ? benchmarks.mostPopular : null,
          staticRarestPossible: benchmarks ? benchmarks.rarestPossible : null,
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
    const isLiveRarity = liveSlotsUsed > 0;

    return {
      rarityScore,
      rarityTierKey,
      rarityTier: loc(rarityTierKey, fallbackTier),
      rarestPick,
      pickBreakdown,
      totalSlots: total,
      instantWin: isInstantWin,
      isLiveRarity,
      liveSampleCount: isLiveRarity ? liveSampleCount : 0,
    };
  }

  /**
   * Build badge tone class, tooltip title, and localized screen-reader text.
   * Dynamic i18n keys: rarity_badge_popular_sr, rarity_badge_rarest_sr,
   * rarity_badge_missed_sr, rarity_badge_pick_sr, rarity_badge_pick_live_sr,
   * rarity_badge_popular_live_sr, rarity_badge_rarest_live_sr.
   */
  function getRarityBadgeMeta(weight, variant, isLive) {
    const isEs = isEsLocale();
    if (isLive && variant !== 'missed') {
      const cfg =
        variant === 'popular'
          ? [
              'popular',
              isEs ? `Más popular hoy (${weight}%)` : `Most popular today (${weight}%)`,
              `Most popular pick today, ${weight}% of players`,
            ]
          : variant === 'rarest'
            ? [
                'rarest',
                isEs ? `Más raro posible (${weight}%)` : `Rarest possible (${weight}%)`,
                `Rarest pick, ${weight}% of players`,
              ]
            : [
                'pick',
                isEs
                  ? `Elegido por el ${weight}% hoy (menor es más raro)`
                  : `Picked by ${weight}% today (lower is rarer)`,
                `Picked by ${weight}% of players today, lower is rarer`,
              ];
      return {
        toneClass: `fa-pick-rarity-badge--${cfg[0]}`,
        title: cfg[1],
        srText: loc(`rarity_badge_${cfg[0]}_live_sr`, cfg[2], { weight }),
      };
    }
    const rs = `rarity score ${weight}`;
    const cfg =
      variant === 'popular'
        ? [
            'popular',
            isEs ? `Más popular (${weight})` : `Most popular (${weight})`,
            `Most popular ${rs}`,
          ]
        : variant === 'rarest'
          ? [
              'rarest',
              isEs ? `Más raro posible (${weight})` : `Rarest possible (${weight})`,
              `Rarest possible ${rs}`,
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
    const isLive = Boolean(opts?.isLive);
    const w = variant === 'missed' ? Math.round(Number(weight) || 100) : clampWeight(weight);
    const meta = getRarityBadgeMeta(w, variant, isLive);
    const cls = `fa-pick-rarity-badge ${meta.toneClass}${opts?.compact ? ' fa-pick-rarity-badge--compact' : ''}`;
    const suffix = isLive && variant !== 'missed' ? '%' : '';
    return { w, suffix, meta, cls, pfx: opts?.prefix ? `${opts.prefix} ` : '' };
  }

  function renderRarityBadgeHtml(weight, opts) {
    const { w, suffix, meta, cls, pfx } = resolveBadgeProps(weight, opts);
    return `<span class="${cls}" title="${escapeHtml(meta.title)}"><span class="fa-sr-only">${escapeHtml(meta.srText)}</span><span aria-hidden="true">${escapeHtml(pfx)}${w}${suffix}</span></span>`;
  }

  function createRarityBadge(weight, opts) {
    if (!hasDom()) return null;
    const { w, suffix, meta, cls, pfx } = resolveBadgeProps(weight, opts);
    const span = mk('span', cls);
    span.title = meta.title;
    mk('span', 'fa-sr-only', meta.srText, span);
    mk('span', '', `${pfx}${w}${suffix}`, span).setAttribute('aria-hidden', 'true');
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

  function createCandidateBenchmarksStrip(b, opts) {
    if ((!b?.mostPopular && !b?.rarestPossible) || !hasDom()) return null;
    const wrap = mk('div', opts?.className || BENCH_WRAP_CLS);
    [b.mostPopular, b.rarestPossible].forEach((item, isRarest) => {
      if (!item?.name) return;
      const group = mk('div', 'flex items-center gap-1.5 min-w-0', null, wrap);
      mk('span', BENCH_LBL_CLS, `${benchTitle(isRarest)}:`, group);
      const pill = mk('span', benchPillCls(isRarest), null, group);
      mk('span', 'truncate', item.name, pill);
      mk('span', benchWeightCls(isRarest), String(clampWeight(item.weight)), pill);
    });
    return wrap;
  }

  function renderCandidateBenchmarksHtml(b) {
    if (!b?.mostPopular && !b?.rarestPossible) return '';
    const body = [b.mostPopular, b.rarestPossible]
      .map((item, isRarest) =>
        item?.name
          ? `<div class="flex items-center gap-1.5 min-w-0"><span class="${BENCH_LBL_CLS}">${benchTitle(isRarest)}:</span><span class="${benchPillCls(isRarest)}"><span class="truncate">${escapeHtml(item.name)}</span><span class="${benchWeightCls(isRarest)}">${clampWeight(item.weight)}</span></span></div>`
          : ''
      )
      .join('');
    return body ? `<div class="${BENCH_WRAP_CLS}">${body}</div>` : '';
  }

  function renderModalRarityRow(rarityRow, opts) {
    if (!rarityRow || !opts || typeof document === 'undefined') return;
    const isLive = Boolean(opts.isLiveRarity);
    const liveCount = Number.isFinite(Number(opts.liveSampleCount))
      ? Math.max(0, Math.round(Number(opts.liveSampleCount)))
      : 0;
    const pctSuffix = isLive ? '%' : '';
    const tierText = opts.rarityTier || (opts.rarityTierKey ? loc(opts.rarityTierKey, '') : '');
    const tierIcon =
      { un: '🦄', de: '💎', cu: '🎯', cr: '⭐', ho: '🏟️' }[
        (opts.rarityTierKey || '').slice(12, 14)
      ] || '💎';

    rarityRow.title = isLive
      ? loc(
          'rarity_tooltip_live',
          'Lower is rarer (1%–99% of today’s players per pick, +100 per missed slot)'
        )
      : loc('rarity_tooltip', 'Lower is rarer (1–99 per pick, +100 per missed slot)');
    rarityRow.setAttribute?.('data-rarity-source', isLive ? 'live' : 'estimated');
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
          ? loc('rarity_status_live', 'Live community picks · {count} players', {
              count: liveCount,
            })
          : loc('rarity_status_live_generic', 'Live community picks');
      mk('span', '', liveText, statusLine);
    } else {
      const liveEligible = opts.liveBenchmarkEligible !== false;
      mk(
        'span',
        '',
        liveEligible
          ? loc('rarity_status_estimated', 'Estimated · Live picks unlock at 20 plays')
          : loc('rarity_est', 'Estimated rarity'),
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
      mk('span', '', `${loc('rarity_rarest_pick', 'Rarest Pick')}:`, pickLine);
      mk(
        'span',
        'text-white font-semibold tabular-nums',
        `${opts.rarestPick.name} (${opts.rarestPick.weight}${pctSuffix})`,
        pickLine
      );
    }

    const breakdown = isArr(opts.pickBreakdown) ? opts.pickBreakdown : [];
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
        loc('rarity_breakdown_toggle', 'View pick breakdown'),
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
        const pickBadge = createRarityBadge(hasW ? entry.weight : 100, {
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

  const MAX_GUESS_HISTORY_STEPS = 40;
  const TIMELINE_ACTIONS = new Set(['guess', 'hint', 'reveal', 'skip']);
  const TIMELINE_OUTCOMES = new Set(['correct', 'wrong', 'revealed', 'skipped']);
  const CLUE_PROGRESSION_MODES = new Set(['played_with', 'club_connect']);
  const ROUND_MODES = new Set(['teammates', 'more_or_less']);

  function sanitizeGuessStep(raw, fallbackStep) {
    if (!raw || typeof raw !== 'object') return null;
    const action = TIMELINE_ACTIONS.has(raw.action) ? raw.action : 'guess';
    const defaultOutcome =
      action === 'skip'
        ? 'skipped'
        : action === 'hint' || action === 'reveal'
          ? 'revealed'
          : 'wrong';
    const outcome = TIMELINE_OUTCOMES.has(raw.outcome) ? raw.outcome : defaultOutcome;
    const step = isNum(raw.step) && raw.step > 0 ? Math.round(raw.step) : fallbackStep;
    const label = String(raw.label ?? '')
      .trim()
      .slice(0, 120);
    if (!label) return null;
    const out = { step, action, label, outcome };
    const ctx = String(raw.context ?? '')
      .trim()
      .slice(0, 180);
    if (ctx) out.context = ctx;
    if (isNum(raw.livesLeft) && raw.livesLeft >= 0) out.livesLeft = Math.round(raw.livesLeft);
    const target = String(raw.target ?? '')
      .trim()
      .slice(0, 120);
    if (target) out.target = target;
    if (isNum(raw.clueNum) && raw.clueNum > 0) out.clueNum = Math.round(raw.clueNum);
    if (isNum(raw.totalClues) && raw.totalClues > 0) out.totalClues = Math.round(raw.totalClues);
    return out;
  }

  function normalizeGuessHistory(entries) {
    if (!isArr(entries) || entries.length === 0) return [];
    const cleaned = [];
    for (let i = 0; i < entries.length; i++) {
      const item = sanitizeGuessStep(entries[i], cleaned.length + 1);
      if (item) cleaned.push(item);
    }
    if (cleaned.length <= MAX_GUESS_HISTORY_STEPS) return cleaned;
    return cleaned.slice(cleaned.length - MAX_GUESS_HISTORY_STEPS);
  }

  function appendGuessHistory(history, entry) {
    const arr = isArr(history) ? history : [];
    const lastStep =
      arr.length > 0 && Number.isFinite(Number(arr[arr.length - 1]?.step))
        ? Number(arr[arr.length - 1].step)
        : arr.length;
    const step = sanitizeGuessStep(entry, lastStep + 1);
    if (!step) return arr;
    if (arr.length >= MAX_GUESS_HISTORY_STEPS) {
      arr.shift();
    }
    arr.push(step);
    return arr;
  }

  function computeGuessTimelineSummary(history, opts) {
    const steps = normalizeGuessHistory(history);
    const cfg = opts || {};
    const isEs = isEsLocale();
    const gameId = String(cfg.gameId || '').toLowerCase();
    const isClueMode = CLUE_PROGRESSION_MODES.has(gameId);
    const isRoundMode = ROUND_MODES.has(gameId);

    const guessSteps = steps.filter((s) => s.action === 'guess');
    const correctGuesses = guessSteps.filter((s) => s.outcome === 'correct');
    const accuracyVal =
      guessSteps.length > 0
        ? `${Math.round((correctGuesses.length / guessSteps.length) * 100)}%`
        : '—';

    let cluesLabel;
    let cluesVal;
    if (isClueMode) {
      cluesLabel = loc('timeline_clues_used', isEs ? 'Pistas usadas' : 'Clues Used');
      const maxClue = steps.reduce((acc, s) => Math.max(acc, s.clueNum || 0), 0);
      const totalClues =
        steps.reduce((acc, s) => Math.max(acc, s.totalClues || 0), 0) ||
        (isNum(cfg.maxScore) && cfg.maxScore > 0 ? Math.round(cfg.maxScore) : 5);
      const used = Math.max(1, Math.min(totalClues, maxClue || 1));
      cluesVal = `${used}/${totalClues}`;
    } else {
      cluesLabel = loc('timeline_hints_used', isEs ? 'Pistas usadas' : 'Hints Used');
      const hintCount = steps.filter((s) => s.action === 'hint' || s.action === 'reveal').length;
      cluesVal = String(hintCount);
    }

    const fmtUnit = (num) => {
      if (isClueMode) return isEs ? `Pista ${num}` : `Clue ${num}`;
      if (isRoundMode) return isEs ? `Ronda ${num}` : `Round ${num}`;
      return isEs ? `Paso ${num}` : `Step ${num}`;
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
        const n =
          isClueMode || isRoundMode ? firstBreak.clueNum || firstBreak.step : firstBreak.step;
        turningPointVal = fmtUnit(n);
      } else if (steps.length > 0) {
        const last = steps[steps.length - 1];
        turningPointVal = fmtUnit(
          isClueMode || isRoundMode ? last.clueNum || last.step : last.step
        );
      }
    }

    return {
      steps,
      accuracyLabel: loc('timeline_accuracy', isEs ? 'Precisión' : 'Accuracy'),
      accuracyVal,
      cluesLabel,
      cluesVal,
      turningPointLabel: loc('timeline_turning_point', isEs ? 'Punto clave' : 'Turning Point'),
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
    if (!container || !opts || !hasDom()) return;
    const summary = computeGuessTimelineSummary(opts.guessHistory, opts);
    if (summary.steps.length === 0) {
      container.classList?.add('hidden');
      container.textContent = '';
      return;
    }

    const isEs = isEsLocale();
    const titleText = loc('timeline_title', isEs ? 'Revisa tu partida' : 'Review Your Run');
    const stepCountText =
      summary.steps.length === 1
        ? isEs
          ? '1 paso'
          : '1 step'
        : isEs
          ? `${summary.steps.length} pasos`
          : `${summary.steps.length} steps`;
    const listRegionLabel = loc(
      'timeline_region_label',
      isEs ? 'Historial cronológico de intentos y pistas' : 'Chronological guess and clue timeline'
    );

    container.classList?.remove('hidden');
    container.classList?.remove('is-expanded');
    container.setAttribute?.('aria-label', titleText);
    container.textContent = '';

    const toggleBtn = mk(
      'button',
      'fa-timeline-toggle',
      null,
      container,
      'modal-guess-timeline-toggle'
    );
    toggleBtn.type = 'button';
    toggleBtn.setAttribute('aria-expanded', 'false');
    toggleBtn.setAttribute('aria-controls', 'modal-guess-timeline-panel');

    const titleWrap = mk('span', 'fa-timeline-title-wrap', null, toggleBtn);
    mk('span', 'fa-timeline-title font-headline', titleText, titleWrap);
    mk('span', 'fa-timeline-count-pill', stepCountText, titleWrap);

    const chevron = mk('span', 'fa-timeline-chevron', '', toggleBtn);
    chevron.setAttribute('aria-hidden', 'true');
    chevron.innerHTML =
      '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>';

    // Always-visible 3-metric summary strip
    const metricsRow = mk(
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
      const cell = mk('div', 'fa-timeline-metric', null, metricsRow);
      mk('span', 'fa-timeline-metric-label', m.label, cell);
      mk(
        'span',
        `fa-timeline-metric-val font-headline tabular-nums${m.accent ? ' is-accent' : ''}`,
        m.value,
        cell,
        m.id
      );
    }

    // Collapsible vertical timeline drawer (collapsed by default)
    const panel = mk('div', 'fa-timeline-drawer', null, container, 'modal-guess-timeline-panel');
    panel.setAttribute('role', 'region');
    panel.setAttribute('aria-labelledby', 'modal-guess-timeline-toggle');
    panel.setAttribute('aria-hidden', 'true');
    panel.setAttribute('inert', '');

    const inner = mk('div', 'fa-timeline-drawer-inner', null, panel);
    const scrollWrap = mk('div', 'fa-timeline-scroll', null, inner);
    scrollWrap.setAttribute('tabindex', '0');
    scrollWrap.setAttribute('role', 'region');
    scrollWrap.setAttribute('aria-label', listRegionLabel);

    const list = mk('ol', 'fa-timeline-list', null, scrollWrap);
    const outcomeCopy = (s) => {
      if (s.outcome === 'correct') return isEs ? 'Acierto' : 'Correct solve';
      if (s.outcome === 'wrong') return isEs ? 'Fallo' : 'Wrong guess';
      if (s.outcome === 'skipped') return isEs ? 'Saltado' : 'Skipped';
      if (s.action === 'hint') return isEs ? 'Pista' : 'Hint used';
      return isEs ? 'Revelado' : 'Revealed';
    };
    const answerPrefix = isEs ? 'Respuesta' : 'Answer';

    summary.steps.forEach((s, idx) => {
      const isWinningHighlight =
        s.outcome === 'correct' &&
        (idx === summary.steps.length - 1 ||
          CLUE_PROGRESSION_MODES.has(String(opts.gameId || '').toLowerCase()));
      const li = mk(
        'li',
        `fa-timeline-step fa-timeline-step--${s.outcome}${isWinningHighlight ? ' is-highlight' : ''}`,
        null,
        list
      );
      const badge = mk('div', `fa-timeline-icon fa-timeline-icon--${s.outcome}`, '', li);
      badge.setAttribute('aria-hidden', 'true');
      badge.innerHTML = renderTimelineIconSvg(s.outcome, s.action);

      const content = mk('div', 'fa-timeline-content', null, li);
      const header = mk('div', 'fa-timeline-step-head', null, content);
      mk('span', 'fa-timeline-step-label', s.label, header);
      mk('span', `fa-timeline-step-badge is-${s.outcome}`, `· ${outcomeCopy(s)}`, header);

      if (s.context) {
        mk('p', 'fa-timeline-step-context', s.context, content);
      }
      if (s.target && s.outcome !== 'correct' && s.target.toLowerCase() !== s.label.toLowerCase()) {
        mk('p', 'fa-timeline-step-target', `${answerPrefix}: ${s.target}`, content);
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
      const cur = toggleBtn.getAttribute('aria-expanded') === 'true';
      setExpanded(!cur);
    });
  }

  let pnpLoadPromise = null;
  function loadPassAndPlay() {
    if (window.FootyPassAndPlay) return Promise.resolve(window.FootyPassAndPlay);
    if (pnpLoadPromise) return pnpLoadPromise;
    const target = typeof document !== 'undefined' && (document.head || document.body);
    if (!target?.appendChild) return Promise.reject(new Error('Pass & Play load failed'));
    pnpLoadPromise = new Promise((res, rej) => {
      const s = document.createElement('script');
      const fail = (err) => {
        pnpLoadPromise = null;
        s.remove?.();
        rej(err || new Error('Pass & Play load failed'));
      };
      const src =
        document.querySelector?.('script[src*="footy-engine-kit"]')?.getAttribute?.('src') || '';
      const path = window.location?.pathname || '';
      s.src = src
        ? src.replace(/footy-engine-kit(?:\.min)?\.js/, 'footy-pass-and-play.min.js')
        : `${path.includes('/es/games/') ? '../../games/' : '../games/'}footy-pass-and-play.min.js`;
      s.onload = () => (window.FootyPassAndPlay ? res(window.FootyPassAndPlay) : fail());
      s.onerror = fail;
      target.appendChild(s);
    });
    return pnpLoadPromise;
  }

  function bindPassAndPlay(adapterOrGetter, options) {
    const opts = options || {};
    const open = () =>
      loadPassAndPlay()
        .then((ctrl) => ctrl.openSetup(isFn(adapterOrGetter) ? adapterOrGetter() : adapterOrGetter))
        .catch(() => window.FootyUI?.notifyLoadError?.());
    $(opts.buttonId || 'pnp-trigger-btn')?.addEventListener('click', open);
    if (/[?&]mode=pass-and-play(&|$)/.test(window.location?.search || '')) {
      setTimeout(open, 0);
    }
    return open;
  }

  const pnp = (m, ...a) => window.FootyPassAndPlay?.[m]?.(...a);

  window.FootyEngineKit = {
    onReady,
    createSolveTimer,
    createStandardUI,
    bindGiveUpButton,
    bindGuessEnter,
    createPersistenceLifecycle,
    loadPassAndPlay,
    bindPassAndPlay,
    isPassAndPlayActive: () => !!pnp('isActive'),
    canUsePassAndPlayHint: () => !pnp('isActive') || !!pnp('canUseHint'),
    consumePassAndPlayHint: (o) =>
      pnp('isActive') ? pnp('consumeHint', o) : { allowed: true, pnp: false },
    onGuessResult: (p) => pnp('onGuessResult', p) ?? null,
    onReveal: (p) => pnp('onReveal', p) ?? null,
    onTurnAdvance: () => pnp('onTurnAdvance') ?? null,
    onMatchEnd: (i) => pnp('onMatchEnd', i) ?? null,
    applySlotOwnerClass: (el, owner) => pnp('applySlotOwnerClass', el, owner),
    getLeagueScope,
    isActiveLeagueMode,
    readJsonStorage,
    writeJsonStorage,
    removeStorageItem,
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
    MAX_GUESS_HISTORY_STEPS,
    normalizeGuessHistory,
    appendGuessHistory,
    computeGuessTimelineSummary,
    renderModalGuessTimeline,
  };
})();
