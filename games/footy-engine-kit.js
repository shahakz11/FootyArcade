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

  /**
   * Invoke a callback as soon as the DOM is ready.
   * Replaces duplicated `document.readyState === 'loading'` wrappers across engines.
   *
   * @param {Function} fn
   */
  function onReady(fn) {
    if (typeof fn !== 'function') return;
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
    if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function') {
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
      typeof window.FootyLeagueMode.getStorageScope === 'function'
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

    if (cfg.accentColor && typeof FootyUI.initAccentColor === 'function') {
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

    if (
      cfg.dayNavigation &&
      typeof FootyUI !== 'undefined' &&
      typeof FootyUI.initDayNavigation === 'function'
    ) {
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
      if (typeof cfg.isGameOver === 'function' && cfg.isGameOver()) return;
      if (typeof cfg.canGiveUp === 'function' && !cfg.canGiveUp()) return;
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
          if (typeof cfg.onConfirm === 'function') {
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
      const dd = typeof cfg.dropdown === 'function' ? cfg.dropdown() : cfg.dropdown;

      if (mode === 'submit-when-hidden') {
        if (list && list.classList.contains('hidden')) {
          if (cfg.preventDefault) {
            e.preventDefault();
          }
          if (typeof cfg.onSubmit === 'function') {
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
      if (typeof cfg.onSubmit === 'function') {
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
      return typeof val === 'function' ? val() : val;
    }

    function getStorage() {
      return resolve(cfg.storage);
    }

    function save() {
      if (!cfg.allowSaveWhenGameOver && typeof cfg.isGameOver === 'function' && cfg.isGameOver()) {
        return false;
      }
      const store = getStorage();
      if (!store || typeof cfg.buildState !== 'function') return false;

      const exec = () => {
        const state = cfg.buildState();
        if (state === null || state === undefined) return false;
        const pNum = resolve(cfg.puzzleNum);
        const isBit = Boolean(resolve(cfg.isBackInTime));
        store.saveInProgress(pNum, state, isBit);
        return true;
      };

      if (cfg.catchErrors) {
        try {
          return exec();
        } catch (_) {
          return false;
        }
      }
      return exec();
    }

    function restore() {
      const store = getStorage();
      if (!store || typeof cfg.onRestoreInProgress !== 'function') return false;

      const exec = () => {
        const pNum = resolve(cfg.puzzleNum);
        const isBit = Boolean(resolve(cfg.isBackInTime));
        const saved = store.getInProgress(pNum, isBit);
        if (!saved) return false;
        if (typeof cfg.validateInProgress === 'function' && !cfg.validateInProgress(saved)) {
          return false;
        }
        cfg.onRestoreInProgress(saved, { isRestore: true });
        return true;
      };

      if (cfg.catchErrors) {
        try {
          return exec();
        } catch (_) {
          return false;
        }
      }
      return exec();
    }

    function checkPlayed() {
      const store = getStorage();
      if (!store || typeof cfg.onAlreadyPlayed !== 'function') return false;

      const pNum = resolve(cfg.puzzleNum);
      const isBit = Boolean(resolve(cfg.isBackInTime));
      const result = store.getPuzzleResult(pNum, isBit);
      if (!result) return false;
      if (typeof cfg.validateResult === 'function' && !cfg.validateResult(result)) {
        return false;
      }

      const stats =
        typeof store.getStats === 'function'
          ? store.getStats()
          : { streak: result.streak || 0, bestStreak: 0 };
      const maxBack = resolve(cfg.maxBackDays);
      const bitLinks =
        isBit ||
        typeof FootyUI === 'undefined' ||
        typeof FootyUI.buildBackInTimeLinks !== 'function'
          ? []
          : FootyUI.buildBackInTimeLinks(cfg.gameId, maxBack, store, pNum);
      const completedSnapshot =
        typeof cfg.getCompletedSnapshotKey === 'function'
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
      if (!played && !(typeof cfg.isGameOver === 'function' && cfg.isGameOver())) {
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
    if (!playerName || !Array.isArray(candidates) || typeof weightStr !== 'string') {
      return NEUTRAL_RARITY_WEIGHT;
    }
    const table = Array.isArray(buckets) && buckets.length > 0 ? buckets : DEFAULT_RARITY_BUCKETS;
    let idx = candidates.indexOf(playerName);
    if (idx === -1) {
      const normalize =
        typeof normFn === 'function'
          ? normFn
          : typeof FootyUI !== 'undefined' && typeof FootyUI.normalizeStr === 'function'
            ? FootyUI.normalizeStr
            : (s) =>
                String(s || '')
                  .toLowerCase()
                  .trim();
      const targetNorm = normalize(playerName);
      idx = candidates.findIndex((c) => normalize(c) === targetNorm);
    }
    if (idx < 0 || idx >= weightStr.length) return NEUTRAL_RARITY_WEIGHT;
    const bucketIdx = Number(weightStr[idx]);
    const weight = table[bucketIdx];
    return typeof weight === 'number' && Number.isFinite(weight) ? weight : NEUTRAL_RARITY_WEIGHT;
  }

  /**
   * Compute total rarity score (sum of solved pick weights + 100 per unsolved slot),
   * localized tier badge, and rarest pick for open-answer modes.
   *
   * @param {Array<{ name: string, weight: number }>} picks
   * @param {number} totalSlots
   * @param {Object} [opts]
   * @param {boolean} [opts.instantWin]
   * @returns {{ rarityScore: number, rarityTier: string, rarityTierKey: string, rarestPick: { name: string, weight: number } | null }}
   */
  function computeRaritySummary(picks, totalSlots, opts) {
    const solved = Array.isArray(picks) ? picks : [];
    const total = Math.max(Number(totalSlots) || 0, solved.length, 1);
    const isInstantWin = Boolean(opts && opts.instantWin);
    const unsolved = isInstantWin ? 0 : Math.max(0, total - solved.length);

    let weightSum = 0;
    let rarestPick = null;
    for (let i = 0; i < solved.length; i++) {
      const item = solved[i];
      if (!item || !item.name) continue;
      const w =
        typeof item.weight === 'number' && Number.isFinite(item.weight)
          ? Math.max(1, Math.min(99, Math.round(item.weight)))
          : NEUTRAL_RARITY_WEIGHT;
      weightSum += w;
      if (!rarestPick || w < rarestPick.weight) {
        rarestPick = { name: item.name, weight: w };
      }
    }

    const rarityScore = weightSum + unsolved * 100;
    const effectiveSlots = isInstantWin ? Math.max(solved.length, 1) : total;
    const avgWeight = rarityScore / effectiveSlots;

    let rarityTierKey = 'rarity_tier_household';
    let fallbackTier = 'Household Name';
    if (unsolved === 0 && avgWeight <= 20) {
      rarityTierKey = 'rarity_tier_unicorn';
      fallbackTier = 'Unicorn';
    } else if (unsolved === 0 && avgWeight <= 35) {
      rarityTierKey = 'rarity_tier_deep_cut';
      fallbackTier = 'Deep Cut';
    } else if (avgWeight <= 55) {
      rarityTierKey = 'rarity_tier_cult_hero';
      fallbackTier = 'Cult Hero';
    } else if (avgWeight <= 75) {
      rarityTierKey = 'rarity_tier_crowd_fav';
      fallbackTier = 'Crowd Favorite';
    }

    return {
      rarityScore,
      rarityTierKey,
      rarityTier: translate(rarityTierKey, fallbackTier),
      rarestPick,
    };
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
    computeRaritySummary,
  };
})();
