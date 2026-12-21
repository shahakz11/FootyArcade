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

  function isSpanishLocale() {
    if (typeof FootyUI !== 'undefined' && typeof FootyUI.isSpanishLocale === 'function') {
      return Boolean(FootyUI.isSpanishLocale());
    }
    return (
      typeof document !== 'undefined' &&
      Boolean(document.documentElement && document.documentElement.lang === 'es')
    );
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function clampWeight(w) {
    return typeof w === 'number' && Number.isFinite(w)
      ? Math.max(1, Math.min(99, Math.round(w)))
      : NEUTRAL_RARITY_WEIGHT;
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
      idx = candidates.findIndex((c) => normalize(extractCandidateName(c)) === targetNorm);
    }
    if (idx < 0 || idx >= weightStr.length) return NEUTRAL_RARITY_WEIGHT;
    const bucketIdx = Number(weightStr[idx]);
    const weight = table[bucketIdx];
    return typeof weight === 'number' && Number.isFinite(weight) ? weight : NEUTRAL_RARITY_WEIGHT;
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
    if (!Array.isArray(candidates) || typeof weightStr !== 'string' || !weightStr.length) {
      return null;
    }
    const table = Array.isArray(buckets) && buckets.length > 0 ? buckets : DEFAULT_RARITY_BUCKETS;
    const len = Math.min(candidates.length, weightStr.length);
    let mostPopular = null;
    let rarestPossible = null;

    for (let i = 0; i < len; i++) {
      const name = extractCandidateName(candidates[i]);
      if (!name) continue;
      const bucketIdx = Number(weightStr[i]);
      const rawWeight = table[bucketIdx];
      const weight =
        typeof rawWeight === 'number' && Number.isFinite(rawWeight)
          ? clampWeight(rawWeight)
          : NEUTRAL_RARITY_WEIGHT;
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
    const items = Array.isArray(picks) ? picks : [];
    const defaultBuckets = opts && Array.isArray(opts.buckets) ? opts.buckets : undefined;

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
      pickBreakdown,
    };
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
    if (variant === 'popular') {
      return {
        toneClass: 'fa-pick-rarity-badge--popular',
        title: isEs ? `Más popular (${weight})` : `Most popular (${weight})`,
        srText: translate(
          'rarity_badge_popular_sr',
          isEs
            ? `Puntuación de rareza más popular ${weight}`
            : `Most popular rarity score ${weight}`,
          { weight }
        ),
      };
    }
    if (variant === 'rarest') {
      return {
        toneClass: 'fa-pick-rarity-badge--rarest',
        title: isEs ? `Más raro posible (${weight})` : `Rarest possible (${weight})`,
        srText: translate(
          'rarity_badge_rarest_sr',
          isEs
            ? `Puntuación de rareza más rara posible ${weight}`
            : `Rarest possible rarity score ${weight}`,
          { weight }
        ),
      };
    }
    if (variant === 'missed') {
      return {
        toneClass: 'fa-pick-rarity-badge--missed',
        title: isEs ? `Casilla fallada (+${weight})` : `Missed slot (+${weight})`,
        srText: translate(
          'rarity_badge_missed_sr',
          isEs ? `Penalización por casilla fallada ${weight}` : `Missed slot penalty ${weight}`,
          { weight }
        ),
      };
    }
    return {
      toneClass: 'fa-pick-rarity-badge--pick',
      title: isEs ? `Rareza: ${weight} (menor es más raro)` : `Rarity: ${weight} (lower is rarer)`,
      srText: translate(
        'rarity_badge_pick_sr',
        isEs
          ? `Puntuación de rareza ${weight}, menor es más raro`
          : `Rarity score ${weight}, lower is rarer`,
        { weight }
      ),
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
    const variant = (opts && opts.variant) || 'pick';
    const w = variant === 'missed' ? Math.round(Number(weight) || 100) : clampWeight(weight);
    const prefix = opts && opts.prefix ? `${escapeHtml(opts.prefix)} ` : '';
    const meta = getRarityBadgeMeta(w, variant);
    const compactClass = opts && opts.compact ? ' fa-pick-rarity-badge--compact' : '';
    return `<span class="fa-pick-rarity-badge ${meta.toneClass}${compactClass}" title="${escapeHtml(meta.title)}"><span class="fa-sr-only">${escapeHtml(meta.srText)}</span><span aria-hidden="true">${prefix}${w}</span></span>`;
  }

  /**
   * Build a compact inline monospace rarity weight badge DOM element.
   *
   * @param {number} weight
   * @param {Object} [opts]
   * @returns {HTMLElement|null}
   */
  function createRarityBadge(weight, opts) {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
      return null;
    }
    const variant = (opts && opts.variant) || 'pick';
    const w = variant === 'missed' ? Math.round(Number(weight) || 100) : clampWeight(weight);
    const prefix = opts && opts.prefix ? `${opts.prefix} ` : '';
    const meta = getRarityBadgeMeta(w, variant);
    const compactClass = opts && opts.compact ? ' fa-pick-rarity-badge--compact' : '';
    const span = document.createElement('span');
    span.className = `fa-pick-rarity-badge ${meta.toneClass}${compactClass}`;
    span.title = meta.title;
    const srSpan = document.createElement('span');
    srSpan.className = 'fa-sr-only';
    srSpan.textContent = meta.srText;
    const visualSpan = document.createElement('span');
    visualSpan.setAttribute('aria-hidden', 'true');
    visualSpan.textContent = `${prefix}${w}`;
    span.appendChild(srSpan);
    span.appendChild(visualSpan);
    return span;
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
    if (
      !benchmarks ||
      (!benchmarks.mostPopular && !benchmarks.rarestPossible) ||
      typeof document === 'undefined' ||
      typeof document.createElement !== 'function'
    ) {
      return null;
    }
    const isEs = isSpanishLocale();
    const wrap = document.createElement('div');
    wrap.className =
      (opts && opts.className) ||
      'fa-rarity-benchmarks mt-2 pt-2 border-t border-white/5 flex flex-wrap items-center justify-between gap-2 text-[11px]';

    const appendPill = (labelText, item, isRarest) => {
      if (!item || !item.name) return;
      const group = document.createElement('div');
      group.className = 'flex items-center gap-1.5 min-w-0';

      const lbl = document.createElement('span');
      lbl.className =
        'text-[10px] font-mono uppercase tracking-wider text-on-surface-variant shrink-0';
      lbl.textContent = `${labelText}:`;

      const pill = document.createElement('span');
      pill.className = isRarest
        ? 'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-accent/10 border border-accent/30 text-accent font-medium truncate'
        : 'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-white/5 border border-white/10 text-white font-medium truncate';

      const nameEl = document.createElement('span');
      nameEl.className = 'truncate';
      nameEl.textContent = item.name;

      const weightEl = document.createElement('span');
      weightEl.className = isRarest
        ? 'font-mono font-bold text-accent shrink-0'
        : 'font-mono font-bold text-on-surface-variant shrink-0';
      weightEl.textContent = String(clampWeight(item.weight));

      pill.appendChild(nameEl);
      pill.appendChild(weightEl);
      group.appendChild(lbl);
      group.appendChild(pill);
      wrap.appendChild(group);
    };

    appendPill(isEs ? 'Más Popular' : 'Most Popular', benchmarks.mostPopular, false);
    appendPill(isEs ? 'Más Raro Posible' : 'Rarest Possible', benchmarks.rarestPossible, true);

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
    const isEs = isSpanishLocale();
    const parts = [];
    if (benchmarks.mostPopular && benchmarks.mostPopular.name) {
      parts.push(
        `<div class="flex items-center gap-1.5 min-w-0">` +
          `<span class="text-[10px] font-mono uppercase tracking-wider text-on-surface-variant shrink-0">${isEs ? 'Más Popular' : 'Most Popular'}:</span>` +
          `<span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-white/5 border border-white/10 text-white font-medium truncate">` +
          `<span class="truncate">${escapeHtml(benchmarks.mostPopular.name)}</span>` +
          `<span class="font-mono font-bold text-on-surface-variant shrink-0">${clampWeight(benchmarks.mostPopular.weight)}</span>` +
          `</span></div>`
      );
    }
    if (benchmarks.rarestPossible && benchmarks.rarestPossible.name) {
      parts.push(
        `<div class="flex items-center gap-1.5 min-w-0">` +
          `<span class="text-[10px] font-mono uppercase tracking-wider text-on-surface-variant shrink-0">${isEs ? 'Más Raro Posible' : 'Rarest Possible'}:</span>` +
          `<span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-accent/10 border border-accent/30 text-accent font-medium truncate">` +
          `<span class="truncate">${escapeHtml(benchmarks.rarestPossible.name)}</span>` +
          `<span class="font-mono font-bold text-accent shrink-0">${clampWeight(benchmarks.rarestPossible.weight)}</span>` +
          `</span></div>`
      );
    }
    if (!parts.length) return '';
    return `<div class="fa-rarity-benchmarks mt-2 pt-2 border-t border-white/5 flex flex-wrap items-center justify-between gap-2 text-[11px]">${parts.join('')}</div>`;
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
    const mk = (tag, cls, txt, id, parent) => {
      const n = document.createElement(tag);
      if (id) n.id = id;
      if (cls) n.className = cls;
      if (txt != null) n.textContent = txt;
      if (parent && typeof parent.appendChild === 'function') parent.appendChild(n);
      return n;
    };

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

    const topLine = mk(
      'div',
      'flex items-center justify-between gap-2 flex-wrap',
      null,
      null,
      rarityRow
    );
    const labelWrap = mk('div', 'flex items-center gap-2', null, null, topLine);
    mk(
      'span',
      'text-[10px] sm:text-xs font-mono uppercase tracking-widest text-on-surface-variant',
      translate('rarity_score', isEs ? 'Puntuación de Rareza' : 'Rarity Score'),
      null,
      labelWrap
    );
    mk(
      'span',
      'font-headline text-xl sm:text-2xl text-accent leading-none',
      `${Math.round(opts.rarityScore)}`,
      'modal-rarity-score',
      labelWrap
    );
    if (tierText) {
      mk(
        'span',
        'fa-rarity-badge font-mono',
        `${tierIcon} ${tierText}`,
        'modal-rarity-tier',
        topLine
      );
    }

    if (opts.rarestPick && opts.rarestPick.name) {
      const pickLine = mk(
        'div',
        'text-[11px] font-mono text-on-surface-variant flex items-center justify-between gap-2 flex-wrap',
        null,
        'modal-rarest-pick',
        rarityRow
      );
      mk(
        'span',
        '',
        `${translate('rarity_rarest_pick', isEs ? 'Elección más rara' : 'Rarest Pick')}:`,
        null,
        pickLine
      );
      mk(
        'span',
        'text-white font-semibold',
        `${opts.rarestPick.name} (${opts.rarestPick.weight})`,
        null,
        pickLine
      );
    }

    const breakdown = Array.isArray(opts.pickBreakdown) ? opts.pickBreakdown : [];
    if (breakdown.length > 0) {
      const tableWrap = mk(
        'div',
        'mt-2 pt-2 border-t border-white/10 text-[11px]',
        null,
        'modal-rarity-breakdown',
        rarityRow
      );

      const rowsWrap = mk('div', 'fa-rarity-breakdown-scroll', null, null, tableWrap);
      rowsWrap.setAttribute('tabindex', '0');
      rowsWrap.setAttribute('role', 'region');
      rowsWrap.setAttribute(
        'aria-label',
        translate(
          'rarity_breakdown_region',
          isEs ? 'Desglose de rareza por elección' : 'Per-pick rarity breakdown'
        )
      );

      const table = mk('table', 'fa-rarity-breakdown-table', null, null, rowsWrap);
      mk(
        'caption',
        'fa-sr-only',
        translate(
          'rarity_breakdown_caption',
          isEs
            ? 'Comparación de rareza por elección frente a las respuestas más populares y más raras posibles'
            : 'Per-pick rarity comparison against most popular and rarest possible answers'
        ),
        null,
        table
      );

      const thead = mk('thead', '', null, null, table);
      const headerRow = mk('tr', '', null, null, thead);
      const hPick = mk(
        'th',
        '',
        translate('rarity_col_pick', isEs ? 'Tu Elección' : 'Your Pick'),
        null,
        headerRow
      );
      hPick.setAttribute('scope', 'col');
      const hPop = mk(
        'th',
        '',
        translate('rarity_col_popular', isEs ? 'Más Pop.' : 'Most Pop.'),
        null,
        headerRow
      );
      hPop.setAttribute('scope', 'col');
      const hRare = mk(
        'th',
        '',
        translate('rarity_col_rarest', isEs ? 'Más Raro' : 'Rarest'),
        null,
        headerRow
      );
      hRare.setAttribute('scope', 'col');

      const tbody = mk('tbody', '', null, null, table);
      const missedLabel = translate('rarity_missed_label', isEs ? 'Fallado' : 'Missed');

      for (let i = 0; i < breakdown.length; i++) {
        const entry = breakdown[i];
        if (!entry) continue;
        const row = mk('tr', '', null, null, tbody);

        const pickTd = mk('td', '', null, null, row);
        const pickCell = mk('div', 'fa-rarity-pick-cell', null, null, pickTd);
        const pickText = entry.name
          ? entry.label
            ? `${entry.label} · ${entry.name}`
            : entry.name
          : entry.label
            ? `${entry.label} · ${missedLabel}`
            : missedLabel;
        const nameSpan = mk(
          'span',
          entry.name
            ? 'fa-rarity-pick-name text-white font-medium'
            : 'fa-rarity-pick-name text-error font-medium',
          pickText,
          null,
          pickCell
        );
        nameSpan.title = pickText;

        const pickBadge =
          entry.name && typeof entry.weight === 'number'
            ? createRarityBadge(entry.weight, { variant: 'pick', compact: true })
            : createRarityBadge(100, { variant: 'missed', compact: true });
        if (pickBadge) {
          pickCell.appendChild(pickBadge);
        }

        const popTd = mk('td', 'fa-rarity-benchmark-cell', null, null, row);
        if (entry.mostPopular) {
          const popWeight = clampWeight(entry.mostPopular.weight);
          mk(
            'span',
            'fa-rarity-benchmark-weight text-on-surface-variant',
            String(popWeight),
            null,
            popTd
          );
          if (entry.mostPopular.name) {
            mk('span', 'fa-rarity-benchmark-name', entry.mostPopular.name, null, popTd);
          }
        } else {
          mk('span', 'fa-rarity-benchmark-weight text-on-surface-variant', '—', null, popTd);
        }

        const rareTd = mk('td', 'fa-rarity-benchmark-cell', null, null, row);
        if (entry.rarestPossible) {
          const rareWeight = clampWeight(entry.rarestPossible.weight);
          mk(
            'span',
            'fa-rarity-benchmark-weight text-accent font-semibold',
            String(rareWeight),
            null,
            rareTd
          );
          if (entry.rarestPossible.name) {
            mk('span', 'fa-rarity-benchmark-name', entry.rarestPossible.name, null, rareTd);
          }
        } else {
          mk('span', 'fa-rarity-benchmark-weight text-accent font-semibold', '—', null, rareTd);
        }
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
