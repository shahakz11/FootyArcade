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
  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  const isArr = Array.isArray;

  /**
   * Invoke a callback as soon as the DOM is ready.
   * Replaces duplicated `document.readyState === 'loading'` wrappers across engines.
   *
   * @param {Function} fn
   */
  function onReady(fn) {
    if (!isFn(fn)) return;
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', fn);
    } else {
      fn();
    }
  }

  /**
   * Resolve a localized string via FootyI18n.t when available, falling back cleanly.
   *
   * @param {string} key
   * @param {string} fallback
   * @param {Object} [params]
   * @returns {string}
   */
  function translate(key, fallback, params) {
    if (typeof FootyI18n !== 'undefined' && isFn(FootyI18n.t)) {
      return params !== undefined ? FootyI18n.t(key, params) : FootyI18n.t(key, fallback);
    }
    return fallback;
  }

  /**
   * Resolve the optional league-mode storage scope suffix for a game ID.
   *
   * @param {string} gameId
   * @returns {string}
   */
  function getLeagueScope(gameId) {
    if (
      typeof window !== 'undefined' &&
      window.FootyLeagueMode &&
      isFn(window.FootyLeagueMode.getStorageScope)
    ) {
      return window.FootyLeagueMode.getStorageScope(gameId) || '';
    }
    return '';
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
      const livesOpts = Object.assign(
        {
          counterId: 'lives-counter',
          heartId: 'fa-heart-icon',
        },
        cfg.lives
      );
      if (cfg.lives.addBtnId === undefined) {
        livesOpts.addBtnId = 'add-life-btn';
      } else if (cfg.lives.addBtnId === false || cfg.lives.addBtnId === null) {
        delete livesOpts.addBtnId;
      }
      livesCtrl = new FootyUI.FootyLives(livesOpts);
    }

    let modal = null;
    if (cfg.modal !== false) {
      const modalDefaults = {
        modalId: 'result-modal',
        iconId: 'modal-icon',
        titleId: 'modal-title',
        messageId: 'modal-message',
        scoreId: 'modal-score',
        streakId: 'modal-streak',
        backInTimeContainerId: 'back-in-time-container',
      };
      const modalOpts =
        cfg.modal && typeof cfg.modal === 'object'
          ? Object.assign({}, modalDefaults, cfg.modal)
          : modalDefaults;
      modal = new FootyUI.FootyModal(modalOpts);
    }

    if (cfg.dayNavigation && typeof FootyUI !== 'undefined' && isFn(FootyUI.initDayNavigation)) {
      FootyUI.initDayNavigation(cfg.dayNavigation);
    }

    return {
      storage,
      wrongGuesses,
      livesCtrl,
      modal,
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
    const handler = () => {
      if (isFn(cfg.isGameOver) && cfg.isGameOver()) return;
      if (isFn(cfg.canGiveUp) && !cfg.canGiveUp()) return;
      FootyUI.confirm({
        title: translate(cfg.titleKey || 'top10_give_up_title', cfg.titleFallback || 'GIVE UP?'),
        message: translate(
          cfg.messageKey || 'top10_give_up_msg',
          cfg.messageFallback || 'Are you sure you want to give up and reveal all answers?'
        ),
        confirmText: translate(
          cfg.confirmKey || 'top10_give_up_confirm',
          cfg.confirmFallback || 'GIVE UP'
        ),
        cancelText: translate(
          cfg.cancelKey || 'top10_give_up_cancel',
          cfg.cancelFallback || 'KEEP PLAYING'
        ),
        onConfirm: () => {
          if (isFn(cfg.onConfirm)) {
            cfg.onConfirm();
          }
        },
      });
    };

    const btn = document.getElementById(cfg.buttonId || 'give-up-btn');
    if (btn) {
      btn.addEventListener('click', handler);
    }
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
      const dd = isFn(cfg.dropdown) ? cfg.dropdown() : cfg.dropdown;

      if (mode === 'submit-when-hidden') {
        if (list && list.classList.contains('hidden')) {
          if (cfg.preventDefault) {
            e.preventDefault();
          }
          if (isFn(cfg.onSubmit)) {
            cfg.onSubmit();
          }
        }
        return;
      }

      e.preventDefault();
      if (list && !list.classList.contains('hidden') && dd) {
        dd.selectHighlightedOrTop();
        if (mode === 'select-or-submit') {
          return;
        }
      }
      if (isFn(cfg.onSubmit)) {
        cfg.onSubmit();
      }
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

    function resolve(val) {
      return isFn(val) ? val() : val;
    }

    function getStorage() {
      return resolve(cfg.storage);
    }

    function runGuarded(fn) {
      if (!cfg.catchErrors) return fn();
      try {
        return fn();
      } catch (_) {
        return false;
      }
    }

    function save() {
      if (!cfg.allowSaveWhenGameOver && isFn(cfg.isGameOver) && cfg.isGameOver()) {
        return false;
      }
      const store = getStorage();
      if (!store || !isFn(cfg.buildState)) return false;
      return runGuarded(() => {
        const state = cfg.buildState();
        if (state === null || state === undefined) return false;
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
        if (!saved) return false;
        if (isFn(cfg.validateInProgress) && !cfg.validateInProgress(saved)) {
          return false;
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
      if (!result) return false;
      if (isFn(cfg.validateResult) && !cfg.validateResult(result)) {
        return false;
      }

      const stats = isFn(store.getStats)
        ? store.getStats()
        : { streak: result.streak || 0, bestStreak: 0 };
      const maxBack = resolve(cfg.maxBackDays);
      const bitLinks =
        isBit || typeof FootyUI === 'undefined' || !isFn(FootyUI.buildBackInTimeLinks)
          ? []
          : FootyUI.buildBackInTimeLinks(cfg.gameId, maxBack, store, pNum);
      const completedSnapshot = isFn(cfg.getCompletedSnapshotKey)
        ? readJsonStorage(cfg.getCompletedSnapshotKey(getLeagueScope(cfg.gameId), pNum, isBit))
        : null;

      cfg.onAlreadyPlayed(result, {
        isRestore: true,
        stats,
        bitLinks,
        completedSnapshot,
      });
      return true;
    }

    function hydrate() {
      const played = checkPlayed();
      if (!played && !(isFn(cfg.isGameOver) && cfg.isGameOver())) {
        restore();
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

  function isSpanishLocale() {
    if (typeof FootyUI !== 'undefined' && isFn(FootyUI.isSpanishLocale)) {
      return Boolean(FootyUI.isSpanishLocale());
    }
    return (
      typeof document !== 'undefined' &&
      Boolean(document.documentElement && document.documentElement.lang === 'es')
    );
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str).replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
    );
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

  /**
   * Look up a player's deterministic rarity weight (1..99) from a quantized digit string
   * aligned with a candidate name list, falling back to 50 if unavailable.
   *
   * @param {string} playerName
   * @param {string[]} candidates
   * @param {string} weightStr
   * @param {number[]} [buckets]
   * @param {Function} [normFn]
   * @returns {number}
   */
  function lookupPlayerRarityWeight(playerName, candidates, weightStr, buckets, normFn) {
    if (!playerName || !isArr(candidates) || typeof weightStr !== 'string') {
      return NEUTRAL_RARITY_WEIGHT;
    }
    const table = isArr(buckets) && buckets.length > 0 ? buckets : DEFAULT_RARITY_BUCKETS;
    let idx = candidates.indexOf(playerName);
    if (idx === -1) {
      const normalize = isFn(normFn)
        ? normFn
        : typeof FootyUI !== 'undefined' && isFn(FootyUI.normalizeStr)
          ? FootyUI.normalizeStr
          : (s) =>
              String(s || '')
                .toLowerCase()
                .trim();
      const targetNorm = normalize(playerName);
      idx = candidates.findIndex((c) => normalize(extractCandidateName(c)) === targetNorm);
    }
    if (idx < 0 || idx >= weightStr.length) return NEUTRAL_RARITY_WEIGHT;
    const weight = table[Number(weightStr[idx])];
    return isNum(weight) ? weight : NEUTRAL_RARITY_WEIGHT;
  }

  /**
   * Compute the Most Popular (highest weight) and Rarest Possible (lowest weight)
   * valid candidates for a single open-answer slot from its aligned candidate list
   * and digit-encoded rarity_weights string.
   *
   * @param {Array<string|Object>} candidates
   * @param {string} weightStr
   * @param {number[]} [buckets]
   * @returns {{ mostPopular: { name: string, weight: number }, rarestPossible: { name: string, weight: number } } | null}
   */
  function getSlotRarityBenchmarks(candidates, weightStr, buckets) {
    if (!isArr(candidates) || typeof weightStr !== 'string' || !weightStr.length) {
      return null;
    }
    const table = isArr(buckets) && buckets.length > 0 ? buckets : DEFAULT_RARITY_BUCKETS;
    const len = Math.min(candidates.length, weightStr.length);
    let mostPopular = null;
    let rarestPossible = null;

    for (let i = 0; i < len; i++) {
      const name = extractCandidateName(candidates[i]);
      if (!name) continue;
      const rawWeight = table[Number(weightStr[i])];
      const weight = isNum(rawWeight) ? clampWeight(rawWeight) : NEUTRAL_RARITY_WEIGHT;
      if (!mostPopular || weight > mostPopular.weight) {
        mostPopular = { name, weight };
      }
      if (!rarestPossible || weight < rarestPossible.weight) {
        rarestPossible = { name, weight };
      }
    }

    if (!mostPopular || !rarestPossible) return null;
    return { mostPopular, rarestPossible };
  }

  /**
   * Compute total rarity score (sum of solved pick weights + 100 per unsolved slot),
   * localized tier badge, rarest pick, and per-pick breakdown with Most Popular and
   * Rarest Possible benchmarks for open-answer modes.
   *
   * @param {Array<{ name?: string|null, weight?: number, label?: string, solved?: boolean, candidates?: Array, weightStr?: string, buckets?: number[], mostPopular?: Object, rarestPossible?: Object }>} picks
   * @param {number} totalSlots
   * @param {Object} [opts]
   * @param {boolean} [opts.instantWin]
   * @param {number[]} [opts.buckets]
   * @returns {{ rarityScore: number, rarityTier: string, rarityTierKey: string, rarestPick: { name: string, weight: number } | null, pickBreakdown: Array }}
   */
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
      rarityTier: translate(rarityTierKey, fallbackTier),
      rarestPick,
      pickBreakdown,
    };
  }

  function hasDom() {
    return typeof document !== 'undefined' && isFn(document.createElement);
  }

  function mkEl(tag, parent, cls, txt, id) {
    const n = document.createElement(tag);
    if (id) n.id = id;
    if (cls) n.className = cls;
    if (txt != null) n.textContent = txt;
    if (parent && isFn(parent.appendChild)) parent.appendChild(n);
    return n;
  }

  /**
   * Resolve shared class modifier, tooltip title, and localized screen-reader text for a rarity badge.
   *
   * @param {number} weight
   * @param {string} [variant] - 'pick' (default) | 'popular' | 'rarest' | 'missed'
   * @returns {{ toneClass: string, title: string, srText: string }}
   */
  function getRarityBadgeMeta(weight, variant) {
    const isEs = isSpanishLocale();
    const v =
      variant === 'popular' || variant === 'rarest' || variant === 'missed' ? variant : 'pick';
    const [title, srFallback] = {
      popular: [
        isEs ? `Más popular (${weight})` : `Most popular (${weight})`,
        isEs ? `Puntuación de rareza más popular ${weight}` : `Most popular rarity score ${weight}`,
      ],
      rarest: [
        isEs ? `Más raro posible (${weight})` : `Rarest possible (${weight})`,
        isEs
          ? `Puntuación de rareza más rara posible ${weight}`
          : `Rarest possible rarity score ${weight}`,
      ],
      missed: [
        isEs ? `Casilla fallada (+${weight})` : `Missed slot (+${weight})`,
        isEs ? `Penalización por casilla fallada ${weight}` : `Missed slot penalty ${weight}`,
      ],
      pick: [
        isEs ? `Rareza: ${weight} (menor es más raro)` : `Rarity: ${weight} (lower is rarer)`,
        isEs
          ? `Puntuación de rareza ${weight}, menor es más raro`
          : `Rarity score ${weight}, lower is rarer`,
      ],
    }[v];
    return {
      toneClass: `fa-pick-rarity-badge--${v}`,
      title,
      srText: translate(`rarity_badge_${v}_sr`, srFallback, { weight }),
    };
  }

  function resolveBadgeSpec(weight, opts) {
    const variant = (opts && opts.variant) || 'pick';
    const w = variant === 'missed' ? Math.round(Number(weight) || 100) : clampWeight(weight);
    const meta = getRarityBadgeMeta(w, variant);
    return {
      cls: `fa-pick-rarity-badge ${meta.toneClass}${opts && opts.compact ? ' fa-pick-rarity-badge--compact' : ''}`,
      title: meta.title,
      srText: meta.srText,
      prefix: opts && opts.prefix ? `${opts.prefix} ` : '',
      w,
    };
  }

  /**
   * Build a compact inline monospace rarity weight badge HTML string for solved board cards.
   *
   * @param {number} weight
   * @param {Object} [opts]
   * @param {string} [opts.variant] - 'pick' (default) | 'popular' | 'rarest' | 'missed'
   * @param {string} [opts.prefix]
   * @returns {string}
   */
  function renderRarityBadgeHtml(weight, opts) {
    const b = resolveBadgeSpec(weight, opts);
    return `<span class="${b.cls}" title="${escapeHtml(b.title)}"><span class="fa-sr-only">${escapeHtml(b.srText)}</span><span aria-hidden="true">${escapeHtml(b.prefix)}${b.w}</span></span>`;
  }

  /**
   * Build a compact inline monospace rarity weight badge DOM element.
   *
   * @param {number} weight
   * @param {Object} [opts]
   * @returns {HTMLElement|null}
   */
  function createRarityBadge(weight, opts) {
    if (!hasDom()) return null;
    const b = resolveBadgeSpec(weight, opts);
    const span = mkEl('span', null, b.cls);
    span.title = b.title;
    mkEl('span', span, 'fa-sr-only', b.srText);
    mkEl('span', span, '', `${b.prefix}${b.w}`).setAttribute('aria-hidden', 'true');
    return span;
  }

  const BENCH_WRAP_CLS =
    'fa-rarity-benchmarks mt-2 pt-2 border-t border-white/5 flex flex-wrap items-center justify-between gap-2 text-[11px]';
  const BENCH_GROUP_CLS = 'flex items-center gap-1.5 min-w-0';
  const BENCH_LBL_CLS =
    'text-[10px] font-mono uppercase tracking-wider text-on-surface-variant shrink-0';
  const BENCH_PILL_BASE = 'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md ';
  const BENCH_PILL_RARE = `${BENCH_PILL_BASE}bg-accent/10 border border-accent/30 text-accent font-medium truncate`;
  const BENCH_PILL_POP = `${BENCH_PILL_BASE}bg-white/5 border border-white/10 text-white font-medium truncate`;
  const BENCH_WT_RARE = 'font-mono font-bold text-accent shrink-0';
  const BENCH_WT_POP = 'font-mono font-bold text-on-surface-variant shrink-0';

  function getBenchmarkEntries(benchmarks) {
    const isEs = isSpanishLocale();
    return [
      [isEs ? 'Más Popular' : 'Most Popular', benchmarks.mostPopular, false],
      [isEs ? 'Más Raro Posible' : 'Rarest Possible', benchmarks.rarestPossible, true],
    ].filter(([, item]) => item && item.name);
  }

  /**
   * Build a post-game Most Popular / Rarest Possible candidate comparison strip DOM element.
   *
   * @param {{ mostPopular?: { name: string, weight: number }, rarestPossible?: { name: string, weight: number } } | null} benchmarks
   * @param {Object} [opts]
   * @param {string} [opts.className]
   * @returns {HTMLElement|null}
   */
  function createCandidateBenchmarksStrip(benchmarks, opts) {
    if (!benchmarks || (!benchmarks.mostPopular && !benchmarks.rarestPossible) || !hasDom()) {
      return null;
    }
    const wrap = mkEl('div', null, (opts && opts.className) || BENCH_WRAP_CLS);
    getBenchmarkEntries(benchmarks).forEach(([labelText, item, isRarest]) => {
      const group = mkEl('div', wrap, BENCH_GROUP_CLS);
      mkEl('span', group, BENCH_LBL_CLS, `${labelText}:`);
      const pill = mkEl('span', group, isRarest ? BENCH_PILL_RARE : BENCH_PILL_POP);
      mkEl('span', pill, 'truncate', item.name);
      mkEl('span', pill, isRarest ? BENCH_WT_RARE : BENCH_WT_POP, String(clampWeight(item.weight)));
    });
    return wrap;
  }

  /**
   * Build the HTML string equivalent of createCandidateBenchmarksStrip for innerHTML templates.
   *
   * @param {{ mostPopular?: { name: string, weight: number }, rarestPossible?: { name: string, weight: number } } | null} benchmarks
   * @returns {string}
   */
  function renderCandidateBenchmarksHtml(benchmarks) {
    if (!benchmarks || (!benchmarks.mostPopular && !benchmarks.rarestPossible)) return '';
    const parts = getBenchmarkEntries(benchmarks).map(
      ([labelText, item, isRarest]) =>
        `<div class="${BENCH_GROUP_CLS}"><span class="${BENCH_LBL_CLS}">${labelText}:</span><span class="${isRarest ? BENCH_PILL_RARE : BENCH_PILL_POP}"><span class="truncate">${escapeHtml(item.name)}</span><span class="${isRarest ? BENCH_WT_RARE : BENCH_WT_POP}">${clampWeight(item.weight)}</span></span></div>`
    );
    return parts.length ? `<div class="${BENCH_WRAP_CLS}">${parts.join('')}</div>` : '';
  }

  /**
   * Shared DOM renderer for #modal-rarity-row in the Result Modal.
   * Renders total rarity score, tier badge, rarest pick summary, and (when present)
   * the per-pick comparison table with Most Popular and Rarest Possible benchmarks.
   *
   * @param {HTMLElement} rarityRow
   * @param {Object} opts
   */
  function renderModalRarityRow(rarityRow, opts) {
    if (!rarityRow || !opts || typeof document === 'undefined') return;
    const isEs = isSpanishLocale();

    const tierText =
      opts.rarityTier || (opts.rarityTierKey ? translate(opts.rarityTierKey, '') : '');
    const tierIcon =
      { un: '🦄', de: '💎', cu: '🎯', cr: '⭐', ho: '🏟️' }[
        (opts.rarityTierKey || '').slice(12, 14)
      ] || '💎';

    rarityRow.title = translate(
      'rarity_tooltip',
      isEs
        ? 'Menor es más raro (1–99 por acierto, +100 por casilla fallada)'
        : 'Lower is rarer (1–99 per pick, +100 per missed slot)'
    );
    rarityRow.textContent = '';

    const topLine = mkEl('div', rarityRow, 'flex items-center justify-between gap-2 flex-wrap');
    const labelWrap = mkEl('div', topLine, 'flex items-center gap-2');
    mkEl(
      'span',
      labelWrap,
      'text-[10px] sm:text-xs font-mono uppercase tracking-widest text-on-surface-variant',
      translate('rarity_score', isEs ? 'Puntuación de Rareza' : 'Rarity Score')
    );
    mkEl(
      'span',
      labelWrap,
      'font-headline text-xl sm:text-2xl text-accent leading-none',
      `${Math.round(opts.rarityScore)}`,
      'modal-rarity-score'
    );
    if (tierText) {
      mkEl(
        'span',
        topLine,
        'fa-rarity-badge font-mono',
        `${tierIcon} ${tierText}`,
        'modal-rarity-tier'
      );
    }

    if (opts.rarestPick && opts.rarestPick.name) {
      const pickLine = mkEl(
        'div',
        rarityRow,
        'text-[11px] font-mono text-on-surface-variant flex items-center justify-between gap-2 flex-wrap',
        null,
        'modal-rarest-pick'
      );
      mkEl(
        'span',
        pickLine,
        '',
        `${translate('rarity_rarest_pick', isEs ? 'Elección más rara' : 'Rarest Pick')}:`
      );
      mkEl(
        'span',
        pickLine,
        'text-white font-semibold',
        `${opts.rarestPick.name} (${opts.rarestPick.weight})`
      );
    }

    const breakdown = isArr(opts.pickBreakdown) ? opts.pickBreakdown : [];
    if (breakdown.length > 0) {
      const tableWrap = mkEl(
        'div',
        rarityRow,
        'mt-2 pt-2 border-t border-white/10 text-[11px]',
        null,
        'modal-rarity-breakdown'
      );

      const rowsWrap = mkEl('div', tableWrap, 'fa-rarity-breakdown-scroll');
      rowsWrap.setAttribute('tabindex', '0');
      rowsWrap.setAttribute('role', 'region');
      rowsWrap.setAttribute(
        'aria-label',
        translate(
          'rarity_breakdown_region',
          isEs ? 'Desglose de rareza por elección' : 'Per-pick rarity breakdown'
        )
      );

      const table = mkEl('table', rowsWrap, 'fa-rarity-breakdown-table');
      mkEl(
        'caption',
        table,
        'fa-sr-only',
        translate(
          'rarity_breakdown_caption',
          isEs
            ? 'Comparación de rareza por elección frente a las respuestas más populares y más raras posibles'
            : 'Per-pick rarity comparison against most popular and rarest possible answers'
        )
      );

      const headerRow = mkEl('tr', mkEl('thead', table));
      [
        ['rarity_col_pick', isEs ? 'Tu Elección' : 'Your Pick'],
        ['rarity_col_popular', isEs ? 'Más Pop.' : 'Most Pop.'],
        ['rarity_col_rarest', isEs ? 'Más Raro' : 'Rarest'],
      ].forEach(([key, fb]) => {
        mkEl('th', headerRow, '', translate(key, fb)).setAttribute('scope', 'col');
      });

      const tbody = mkEl('tbody', table);
      const missedLabel = translate('rarity_missed_label', isEs ? 'Fallado' : 'Missed');
      const addBenchCell = (row, item, weightCls) => {
        const td = mkEl('td', row, 'fa-rarity-benchmark-cell');
        mkEl(
          'span',
          td,
          `fa-rarity-benchmark-weight ${weightCls}`,
          item ? String(clampWeight(item.weight)) : '—'
        );
        if (item && item.name) {
          mkEl('span', td, 'fa-rarity-benchmark-name', item.name);
        }
      };

      for (let i = 0; i < breakdown.length; i++) {
        const entry = breakdown[i];
        if (!entry) continue;
        const row = mkEl('tr', tbody);

        const pickCell = mkEl('div', mkEl('td', row), 'fa-rarity-pick-cell');
        const pickBase = entry.name || missedLabel;
        const pickText = entry.label ? `${entry.label} · ${pickBase}` : pickBase;
        mkEl(
          'span',
          pickCell,
          `fa-rarity-pick-name ${entry.name ? 'text-white' : 'text-error'} font-medium`,
          pickText
        ).title = pickText;

        const pickBadge =
          entry.name && typeof entry.weight === 'number'
            ? createRarityBadge(entry.weight, { variant: 'pick', compact: true })
            : createRarityBadge(100, { variant: 'missed', compact: true });
        if (pickBadge) {
          pickCell.appendChild(pickBadge);
        }

        addBenchCell(row, entry.mostPopular, 'text-on-surface-variant');
        addBenchCell(row, entry.rarestPossible, 'text-accent font-semibold');
      }
    }
  }

  window.FootyEngineKit = {
    onReady,
    createStandardUI,
    bindGiveUpButton,
    bindGuessEnter,
    createPersistenceLifecycle,
    getLeagueScope,
    readJsonStorage,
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
