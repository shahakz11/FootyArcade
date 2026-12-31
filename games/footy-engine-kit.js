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
  const getLocale = () => {
    const raw =
      window.FootyI18n?.getLang?.() ||
      (window.FootyI18n?.isPortuguese?.()
        ? 'pt'
        : (window.FootyI18n?.isSpanish?.() ?? window.FootyUI?.isSpanishLocale?.())
          ? 'es'
          : window.FootyUI?.getLocale?.() ||
            (typeof document !== 'undefined' ? document.documentElement?.lang : '') ||
            /^\/(pt|es)(?:\/|$)/i.exec(window.location?.pathname || '')?.[1] ||
            '');
    const c = String(raw || '')
      .trim()
      .toLowerCase()
      .slice(0, 2);
    return c === 'pt' || c === 'es' ? c : 'en';
  };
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
  const isCustomPuzzleActive = () => Boolean(window.__FA_CUSTOM_PUZZLE__?.active);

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
    if (cfg.dayNavigation && !isCustomPuzzleActive() && FootyUI.initDayNavigation) {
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

  function resolveGiveUpGameId(cfg) {
    if (isStr(cfg.gameId) && cfg.gameId) return cfg.gameId;
    const metaId = window.FootyUI?.getActiveGameMetadata?.()?.gameId;
    if (isStr(metaId) && metaId) return metaId;
    const m = /\/games\/([a-z0-9_]+?)(?:_(?:p|d)\d+)?\.html$/i.exec(
      String(window.location?.pathname || '')
    );
    return m ? m[1] : '';
  }

  function isArchiveGiveUp(cfg) {
    const v = isFn(cfg.isBackInTime) ? cfg.isBackInTime() : cfg.isBackInTime;
    return Boolean(
      v ||
      window.IS_BACK_IN_TIME ||
      /_(?:p|d)\d+\.html$/i.test(String(window.location?.pathname || ''))
    );
  }

  function readGiveUpScore(cfg) {
    if (isFn(cfg.getScore)) {
      const v = Number(cfg.getScore());
      return Number.isFinite(v) ? v : 0;
    }
    const el = $('score-counter') || $('current-score');
    const m = el ? /^\s*(\d+)/.exec(String(el.textContent || '')) : null;
    return m ? parseInt(m[1], 10) || 0 : 0;
  }

  function readGiveUpStreak(cfg, gameId) {
    try {
      const store =
        cfg.storage ||
        (gameId && isFn(window.FootyUI?.FootyStorage)
          ? new window.FootyUI.FootyStorage(gameId)
          : null);
      const stats = store?.getStats?.();
      return stats && isNum(stats.streak) && stats.streak > 0 ? stats.streak : 0;
    } catch (_) {
      return 0;
    }
  }

  function resolveGiveUpHintCallback(cfg) {
    if (isFn(cfg.getHintAction)) {
      const fn = cfg.getHintAction();
      return isFn(fn) ? fn : null;
    }
    if (!hasDom() || !isFn(document.querySelectorAll)) return null;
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

  function resolveGiveUpSwitchMode(gameId, lang) {
    const dp = window.FootyUI?.FootyDailyProgress || window.FootyDailyProgress;
    if (!dp || !isFn(dp.resolveGameUrl)) return null;
    const snap = isFn(dp.getSnapshot) ? dp.getSnapshot({ excludeGameId: gameId, lang }) : null;
    const games = isArr(snap?.games) ? snap.games : [];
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
      label: loc('top10_give_up_switch_btn', 'TRY {game} INSTEAD', {
        game: target.title || target.id,
      }),
    };
  }

  function bindGiveUpButton(opts) {
    const cfg = opts || {};
    const g = (k, s, def) =>
      loc(cfg[`${k}Key`] || `top10_give_up_${s}`, cfg[`${k}Fallback`] || def);
    const handler = () => {
      if (cfg.isGameOver?.() || (cfg.canGiveUp && !cfg.canGiveUp())) return;
      const pnpActive = Boolean(window.FootyPassAndPlay?.isActive?.());
      const gameId = resolveGiveUpGameId(cfg);
      const suppressSoloExtras =
        pnpActive || isArchiveGiveUp(cfg) || isReplayMode(gameId) || isCustomPuzzleActive();
      const lang = getLocale();
      const activeStreak = suppressSoloExtras ? 0 : readGiveUpStreak(cfg, gameId);
      const currentScore = readGiveUpScore(cfg);
      const canProtectPartial = currentScore > 0 && PARTIAL_SURRENDER_GAMES.has(gameId);

      let streakNote = null;
      if (!suppressSoloExtras) {
        if (activeStreak > 0 && canProtectPartial) {
          streakNote = {
            tone: 'safe',
            text: loc(
              'top10_give_up_streak_safe',
              'Your {streak}-day streak stays safe with partial credit.',
              { streak: activeStreak }
            ),
          };
        } else if (activeStreak > 0) {
          streakNote = {
            tone: 'warn',
            text: loc(
              'top10_give_up_streak_warn',
              'Giving up now records a loss and resets your {streak}-day streak.',
              { streak: activeStreak }
            ),
          };
        } else if (canProtectPartial) {
          streakNote = {
            tone: 'safe',
            text: loc(
              'top10_give_up_partial_credit',
              'Your progress counts as a partial finish and keeps your streak alive.'
            ),
          };
        } else {
          streakNote = {
            tone: 'warn',
            text: loc('top10_give_up_zero_warn', 'Giving up with 0 progress records a loss.'),
          };
        }
      }

      const hintCb = resolveGiveUpHintCallback(cfg);
      const rescueAction = hintCb
        ? {
            label: loc('top10_give_up_hint_btn', 'USE A HINT INSTEAD'),
            onClick: () => {
              window.FootyUI?.trackEvent?.('give_up_rescue_hint', {
                from_game: gameId || 'unknown',
                surface: 'give_up_modal',
                streak: activeStreak,
              });
              hintCb();
            },
          }
        : null;

      const sw = suppressSoloExtras ? null : resolveGiveUpSwitchMode(gameId, lang);
      const switchModeAction = sw
        ? {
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
          }
        : null;

      FootyUI.confirm({
        title: g('title', 'title', 'GIVE UP?'),
        message: g('message', 'msg', 'Are you sure you want to give up and reveal all answers?'),
        confirmText: g('confirm', 'confirm', 'GIVE UP'),
        cancelText: g('cancel', 'cancel', 'KEEP PLAYING'),
        ...(streakNote ? { streakNote } : null),
        ...(rescueAction ? { rescueAction } : null),
        ...(switchModeAction ? { switchModeAction } : null),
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
    const isCustom = () => Boolean(resolve(cfg.isCustomPuzzle) || isCustomPuzzleActive());

    const runGuarded = (exec) => {
      if (!cfg.catchErrors) return exec();
      try {
        return exec();
      } catch (_) {
        return false;
      }
    };

    function writeProgress(pending) {
      if (isCustom() || pnp('isActive') || (!cfg.allowSaveWhenGameOver && isOver())) return false;
      const store = getStorage();
      if (!store || (!pending && !isFn(cfg.buildState))) return false;
      return runGuarded(() => {
        const state = isFn(cfg.buildState) ? cfg.buildState() : {};
        if (state == null) return false;
        const pNum = resolve(cfg.puzzleNum);
        const bit = getBit();
        if (pending && isFn(store.markPendingLoss)) return store.markPendingLoss(pNum, state, bit);
        store.saveInProgress(
          pNum,
          pending ? { ...state, lives: 0, pendingLoss: true } : state,
          bit
        );
        return true;
      });
    }
    const save = () => writeProgress(false);
    const savePendingLoss = () => writeProgress(true);
    const clearPendingLoss = () => {
      if (isCustom() || pnp('isActive')) return false;
      const store = getStorage();
      return store && isFn(store.clearPendingLoss)
        ? runGuarded(() => store.clearPendingLoss(resolve(cfg.puzzleNum), getBit()))
        : false;
    };

    function restore() {
      if (isCustom()) return false;
      const store = getStorage();
      if (!store || !isFn(cfg.onRestoreInProgress)) return false;

      return runGuarded(() => {
        const saved = store.getInProgress(resolve(cfg.puzzleNum), getBit());
        if (!saved || (cfg.validateInProgress && !cfg.validateInProgress(saved))) return false;
        if (saved.elapsedSec > 0) store._solveTimer?.restore?.(saved.elapsedSec);
        const pendingLoss = Boolean(saved.pendingLoss);
        const runRestore = () => cfg.onRestoreInProgress(saved, { isRestore: true, pendingLoss });
        const handlePending = pendingLoss && isFn(cfg.onPendingLoss);
        const vl = handlePending && resolve(cfg.varLifecycle);
        if (vl?.runWithAutoDeadSuppressed) vl.runWithAutoDeadSuppressed(runRestore);
        else runRestore();
        if (handlePending && !isOver()) cfg.onPendingLoss(saved);
        return true;
      });
    }

    function checkPlayed() {
      if (isCustom()) return false;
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
      savePendingLoss,
      clearPendingLoss,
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
  const RARITY_TIPS = {
    en: [
      'Most popular today ({w}%)',
      'Rarest possible ({w}%)',
      'Picked by {w}% today (lower is rarer)',
      'Most popular ({w})',
      'Rarest possible ({w})',
      'Missed slot (+{w})',
      'Rarity: {w} (lower is rarer)',
    ],
    es: [
      'Más popular hoy ({w}%)',
      'Más raro posible ({w}%)',
      'Elegido por el {w}% hoy (menor es más raro)',
      'Más popular ({w})',
      'Más raro posible ({w})',
      'Casilla fallada (+{w})',
      'Rareza: {w} (menor es más raro)',
    ],
    pt: [
      'Mais popular hoje ({w}%)',
      'Mais raro possível ({w}%)',
      'Escolhido por {w}% hoje (menor é mais raro)',
      'Mais popular ({w})',
      'Mais raro possível ({w})',
      'Vaga perdida (+{w})',
      'Raridade: {w} (menor é mais raro)',
    ],
  };

  function getRarityBadgeMeta(weight, variant, isLive) {
    const tips = RARITY_TIPS[getLocale()] || RARITY_TIPS.en;
    const tip = (i) => tips[i].replace('{w}', weight);
    if (isLive && variant !== 'missed') {
      const cfg =
        variant === 'popular'
          ? ['popular', tip(0), `Most popular pick today, ${weight}% of players`]
          : variant === 'rarest'
            ? ['rarest', tip(1), `Rarest pick, ${weight}% of players`]
            : ['pick', tip(2), `Picked by ${weight}% of players today, lower is rarer`];
      return {
        toneClass: `fa-pick-rarity-badge--${cfg[0]}`,
        title: cfg[1],
        srText: loc(`rarity_badge_${cfg[0]}_live_sr`, cfg[2], { weight }),
      };
    }
    const rs = `rarity score ${weight}`;
    const cfg =
      variant === 'popular'
        ? ['popular', tip(3), `Most popular ${rs}`]
        : variant === 'rarest'
          ? ['rarest', tip(4), `Rarest possible ${rs}`]
          : variant === 'missed'
            ? ['missed', tip(5), `Missed slot penalty ${weight}`]
            : ['pick', tip(6), `Rarity score ${weight}, lower is rarer`];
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
  const BENCH_TITLES = {
    en: ['Most Popular', 'Rarest Possible'],
    es: ['Más Popular', 'Más Raro Posible'],
    pt: ['Mais Popular', 'Mais Raro Possível'],
  };
  const benchTitle = (r) => (BENCH_TITLES[getLocale()] || BENCH_TITLES.en)[r ? 1 : 0];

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

  const MAX_GUESS_HISTORY_STEPS = 40;
  const TL_ACT = { guess: 1, hint: 1, reveal: 1, skip: 1 };
  const TL_OUT = { correct: 1, wrong: 1, revealed: 1, skipped: 1 };

  function sanitizeGuessStep(raw, fallbackStep) {
    if (!raw || typeof raw !== 'object') return null;
    const action = TL_ACT[raw.action] ? raw.action : 'guess';
    const outcome = TL_OUT[raw.outcome]
      ? raw.outcome
      : action === 'skip'
        ? 'skipped'
        : action === 'guess'
          ? 'wrong'
          : 'revealed';
    const label = String(raw.label ?? '')
      .trim()
      .slice(0, 120);
    if (!label) return null;
    const out = {
      step: isNum(raw.step) && raw.step > 0 ? Math.round(raw.step) : fallbackStep,
      action,
      label,
      outcome,
    };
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
    if (!isArr(entries) || !entries.length) return [];
    const cleaned = [];
    for (let i = 0; i < entries.length; i++) {
      const item = sanitizeGuessStep(entries[i], cleaned.length + 1);
      if (item) cleaned.push(item);
    }
    return cleaned.length > MAX_GUESS_HISTORY_STEPS
      ? cleaned.slice(-MAX_GUESS_HISTORY_STEPS)
      : cleaned;
  }

  function appendGuessHistory(history, entry) {
    const arr = isArr(history) ? history : [];
    const last = arr[arr.length - 1]?.step;
    const step = sanitizeGuessStep(
      entry,
      (Number.isFinite(Number(last)) ? Number(last) : arr.length) + 1
    );
    if (!step) return arr;
    if (arr.length >= MAX_GUESS_HISTORY_STEPS) arr.shift();
    arr.push(step);
    return arr;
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
        : `${/\/(?:es|pt)\/games\//.test(path) ? '../../games/' : '../games/'}footy-pass-and-play.min.js`;
      s.onload = () => (window.FootyPassAndPlay ? res(window.FootyPassAndPlay) : fail());
      s.onerror = fail;
      target.appendChild(s);
    });
    return pnpLoadPromise;
  }

  function bindPassAndPlay(adapterOrGetter, options) {
    const opts = options || {};
    const open = (openOpts) =>
      loadPassAndPlay()
        .then((ctrl) =>
          ctrl.openSetup(isFn(adapterOrGetter) ? adapterOrGetter() : adapterOrGetter, openOpts)
        )
        .catch(() => window.FootyUI?.notifyLoadError?.());
    $(opts.buttonId || 'pnp-trigger-btn')?.addEventListener('click', () => open());
    const search = window.location?.search || '';
    const roomMatch = search.match(/[?&]room=([A-Za-z0-9-]{4,12})(?:&|$)/i);
    if (roomMatch) {
      setTimeout(() => open({ initialTab: 'live', roomCode: roomMatch[1] }), 0);
    } else if (/[?&]mode=live-1v1(&|$)/.test(search)) {
      setTimeout(() => open({ initialTab: 'live' }), 0);
    } else if (/[?&]mode=pass-and-play(&|$)/.test(search)) {
      setTimeout(() => open(), 0);
    }
    return open;
  }

  const _TM_ID_RE = /^[1-9]\d*$/;
  const _TM_ICON_PATH =
    'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14 21 3';

  function _escapeHtml(str) {
    return `${str ?? ''}`
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function _resolveLocaleCode(override) {
    if (override != null) {
      const c = String(override).trim().toLowerCase().slice(0, 2);
      return c === 'es' || c === 'pt' ? c : 'en';
    }
    return getLocale();
  }

  function buildPlayerProfileUrl(playerId, opts) {
    if (playerId == null) return null;
    const id = String(playerId).trim();
    if (!_TM_ID_RE.test(id)) return null;
    const isEs = _resolveLocaleCode(opts?.locale) === 'es';
    return `https://www.transfermarkt.${isEs ? 'es' : 'com'}/profil/spieler/${id}`;
  }

  function renderPlayerProfileLink(playerName, playerId, opts) {
    const rawName = `${playerName ?? ''}`;
    const safeName = _escapeHtml(rawName);
    const url = buildPlayerProfileUrl(playerId, opts);
    if (!url) return safeName;
    const lang = _resolveLocaleCode(opts?.locale);
    const fallbackAria =
      lang === 'es'
        ? `Ver perfil de ${rawName} en Transfermarkt`
        : lang === 'pt'
          ? `Ver perfil de ${rawName} no Transfermarkt`
          : `View ${rawName} on Transfermarkt`;
    const ariaRaw =
      opts?.locale == null && window.FootyI18n?.tr
        ? window.FootyI18n.tr('player_profile_link_aria', fallbackAria, { name: rawName })
        : fallbackAria;
    const aria = _escapeHtml(ariaRaw);
    const extraCls = opts?.className ? ` ${_escapeHtml(opts.className)}` : '';
    const sz = Number(opts?.iconSize) || 12;
    const iconSvg = `<svg class="fa-icon fa-player-profile-link__icon" width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="${_TM_ICON_PATH}"/></svg>`;
    return `<a href="${url}" target="_blank" rel="noopener noreferrer" class="fa-player-profile-link${extraCls}" aria-label="${aria}"><span class="fa-player-profile-link__name">${safeName}</span>${iconSvg}</a>`;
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
    isCustomPuzzleActive,
    canUsePassAndPlayHint: () => !pnp('isActive') || !!pnp('canUseHint'),
    consumePassAndPlayHint: (o) =>
      pnp('isActive') ? pnp('consumeHint', o) : { allowed: true, pnp: false },
    onGuessResult: (p) => pnp('onGuessResult', p) ?? null,
    onReveal: (p) => pnp('onReveal', p) ?? null,
    onTurnAdvance: () => pnp('onTurnAdvance') ?? null,
    startTurnTimer: () => pnp('startTurnTimer'),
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
    MAX_GUESS_HISTORY_STEPS,
    normalizeGuessHistory,
    appendGuessHistory,
    buildPlayerProfileUrl,
    renderPlayerProfileLink,
  };

  if (typeof window !== 'undefined' && window.FootyUI) {
    if (!window.FootyUI.buildPlayerProfileUrl) {
      window.FootyUI.buildPlayerProfileUrl = buildPlayerProfileUrl;
    }
    if (!window.FootyUI.renderPlayerProfileLink) {
      window.FootyUI.renderPlayerProfileLink = renderPlayerProfileLink;
    }
  }
})();
