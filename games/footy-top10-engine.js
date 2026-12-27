/**
 * footy-top10-engine.js — Shared Top-10 Quiz Runtime Engine
 *
 * Consolidates shared game-loop state, persistence, table rendering,
 * hints, reveals, guessing, VAR review/overrides, and end-game modals
 * for Top Transfers and Top Scorers.
 */

(function (global) {
  'use strict';

  function init(config) {
    const GAME_ID = config.gameId;
    const ACCENT_HEX = config.accentHex;
    const INITIAL_LIVES = config.initialLives;
    const DATA_KEY = config.dataKey;
    const VAR_STORAGE_PREFIX = config.varStoragePrefix;
    const POOL_MV_FIELD = config.poolMarketValueField;

    const initialSoloGameData = config.getGameData();
    let activeGameData = initialSoloGameData;
    const activeAllPlayers = Array.isArray(config.allPlayers) ? config.allPlayers : [];
    const initialSoloPuzzleNum = config.puzzleNum !== undefined ? config.puzzleNum : 0;
    let puzzleNum = initialSoloPuzzleNum;
    const initialSoloPuzzleId =
      config.puzzleId !== undefined
        ? config.puzzleId
        : activeGameData && (activeGameData.puzzle_id || activeGameData.puzzle_num)
          ? activeGameData.puzzle_id || activeGameData.puzzle_num
          : initialSoloPuzzleNum;
    let puzzleId = initialSoloPuzzleId;
    const isBackInTime = Boolean(config.isBackInTime);
    const maxBackDays = config.maxBackDays !== undefined ? config.maxBackDays : 7;
    const gameNote = config.gameNote || '';

    const $ = (id) => document.getElementById(id);
    const HINT_BTN_BASE =
      'w-11 h-11 min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-xl border transition-colors';
    const HINT_BTN_USED = `${HINT_BTN_BASE} bg-correct/10 border-correct/20 text-correct/50 cursor-default`;
    const hideRowBtns = (i) => {
      ['row-actions-', 'hint-btn-', 'reveal-btn-'].forEach((p) =>
        $(`${p}${i}`)?.style.setProperty('display', 'none')
      );
    };
    const setRowPlayerName = (el, name, isVar) => {
      if (isVar) {
        el.textContent = '';
        const wrap = document.createElement('span');
        wrap.className = 'inline-flex items-center gap-2';
        const nameSpan = document.createElement('span');
        nameSpan.textContent = name;
        const badge = document.createElement('span');
        badge.className = 'var-approved-badge';
        badge.textContent = 'VAR';
        wrap.appendChild(nameSpan);
        wrap.appendChild(badge);
        el.appendChild(wrap);
      } else {
        el.textContent = name;
      }
    };
    const insertAndTrim = (items, record, sortValue) => {
      let insertedIndex = items.length;
      for (let i = 0; i < items.length; i++) {
        if (sortValue >= config.getSortValue(items[i])) {
          insertedIndex = i;
          break;
        }
      }
      items.splice(insertedIndex, 0, record);
      const maxListLength = initialListLength > 0 ? initialListLength : 10;
      let droppedItem = null;
      if (items.length > maxListLength) {
        droppedItem = items.pop();
        if (droppedItem) {
          const droppedKey = getItemKey(droppedItem, items.length);
          guessedPlayers.delete(droppedKey);
          manuallyRevealed.delete(droppedKey);
          revealedHints.delete(droppedKey);
        }
      }
      return { insertedIndex, droppedItem, maxListLength };
    };

    const mk = (tag, cls, txt) => {
      const el = document.createElement(tag);
      if (cls) el.className = cls;
      if (txt != null) el.textContent = txt;
      return el;
    };
    const showResultModal = (opts) => {
      const extraFields = config.getExtraModalFields?.(activeGameData) || {};
      modal.show({
        gameId: GAME_ID,
        lives: livesCtrl.get(),
        initialLives: INITIAL_LIVES,
        targetName: activeGameData.name,
        ...extraFields,
        ...opts,
      });
      if (opts.backInTimeLinks?.length) $('bit-wrapper')?.classList.remove('hidden');
    };
    const revealUnrevealedRow = (item, i, withVar, markError) => {
      const row = $(`row-${i}`);
      const textEl = row?.querySelector('.player-name');
      const rEl = row?.querySelector('.redacted-box');
      if (textEl) {
        setRowPlayerName(textEl, item.player_name, withVar && item.is_var);
        textEl.classList.remove('hidden');
        if (markError) textEl.classList.add('text-error/80');
      }
      if (rEl) rEl.classList.add('hidden');
      if (markError) row?.classList.add('bg-error/5');
    };

    const getItems = () =>
      Array.isArray(activeGameData[DATA_KEY]) ? activeGameData[DATA_KEY] : [];
    const setItems = (arr) => {
      activeGameData[DATA_KEY] = arr;
    };
    const getPlayerId = (obj) => {
      if (obj && obj.player_id !== undefined && obj.player_id !== null) {
        const id = String(obj.player_id).trim();
        if (id !== '') return id;
      }
      return null;
    };
    const getItemKey =
      config.getItemKey ||
      ((item, index) => {
        const pid = getPlayerId(item);
        if (pid !== null) return pid;
        if (item && item.is_var && item.player_name) {
          return `var:${FootyUI.normalizeStr(item.player_name)}`;
        }
        return `row:${index}`;
      });

    const defaultBuildPoolFallback = (gameData, basePlayers) => {
      const pool = [...basePlayers];
      const addedIds = new Set();
      const addedNames = new Set();
      pool.forEach((p) => {
        const pid = getPlayerId(p);
        if (pid !== null) addedIds.add(pid);
        if (p && p.Name) addedNames.add(p.Name.toLowerCase());
      });
      const boardItems = Array.isArray(gameData && gameData[DATA_KEY]) ? gameData[DATA_KEY] : [];
      boardItems.forEach((item) => {
        if (!item || !item.player_name) return;
        const pid = getPlayerId(item);
        const nl = item.player_name.toLowerCase();
        const mv = POOL_MV_FIELD ? parseFloat(item[POOL_MV_FIELD]) || 50000000 : 50000000;
        if (pid !== null ? addedIds.has(pid) : addedNames.has(nl)) return;
        if (pid !== null) addedIds.add(pid);
        addedNames.add(nl);
        const entry = {
          Name: item.player_name,
          Nationality: item.nationality || '',
          Position: item.position || 'Player',
          Age: 0,
          MarketValue: mv,
        };
        if (pid !== null) entry.player_id = item.player_id;
        pool.push(entry);
      });
      return pool;
    };

    const defaultResolveSavedKeys = (entries, targetSet, items) => {
      if (!Array.isArray(entries)) return;
      const validKeys = new Set(items.map((item, i) => getItemKey(item, i)));
      entries.forEach((entry) => {
        const rawKey = String(entry ?? '').trim();
        if (!rawKey) return;
        if (validKeys.has(rawKey)) {
          targetSet.add(rawKey);
        } else {
          // Backward compatibility: legacy saves stored player_name strings
          const matchIdx = items.findIndex((item, i) => {
            const k = getItemKey(item, i);
            return !targetSet.has(k) && FootyUI.isPlayerMatch(rawKey, item.player_name);
          });
          if (matchIdx !== -1) {
            targetSet.add(getItemKey(items[matchIdx], matchIdx));
          }
        }
      });
    };

    const defaultResolveUnsolvedBoardMatch = (raw, normRaw, items, guessed, pool) => {
      const unsolvedBoardMatch = items.find((item, idx) => {
        const k = getItemKey(item, idx);
        return (
          !guessed.has(k) &&
          (FootyUI.isPlayerMatch(item.player_name, raw) ||
            FootyUI.normalizeStr(item.player_name) === normRaw)
        );
      });
      const targetPid = getPlayerId(unsolvedBoardMatch);
      if (targetPid !== null) {
        return (
          pool.find((p) => getPlayerId(p) === targetPid) || {
            player_id: unsolvedBoardMatch.player_id,
            Name: unsolvedBoardMatch.player_name,
            Nationality: unsolvedBoardMatch.nationality || '',
          }
        );
      }
      return null;
    };

    const defaultMatchGuess = (matched, items, guessed, wrong) => {
      const matchedId = getPlayerId(matched);

      // 1. Find matching unsolved row (prefer exact player_id match first)
      let matchedIdx = -1;
      if (matchedId !== null) {
        matchedIdx = items.findIndex((item, idx) => {
          const itemKey = getItemKey(item, idx);
          if (guessed.has(itemKey)) return false;
          return getPlayerId(item) === matchedId;
        });
      }
      if (matchedIdx === -1) {
        matchedIdx = items.findIndex((item, idx) => {
          const itemKey = getItemKey(item, idx);
          if (guessed.has(itemKey)) return false;
          // If both carry distinct player_ids, FootyUI.isPlayerMatch returns false
          return FootyUI.isPlayerMatch(matched, item);
        });
      }

      // 2. Duplicate check: only block if this exact player_id (or legacy name-only entry) was already guessed
      let alreadyCorrect = false;
      if (matchedIdx === -1) {
        if (matchedId !== null && guessed.has(matchedId)) {
          alreadyCorrect = true;
        } else {
          alreadyCorrect = items.some((item, idx) => {
            const itemKey = getItemKey(item, idx);
            return guessed.has(itemKey) && FootyUI.isPlayerMatch(matched, item);
          });
        }
      }
      const alreadyWrong = matchedIdx === -1 && !alreadyCorrect && Boolean(wrong?.has?.(matched));

      return {
        alreadyCorrect,
        alreadyWrong,
        matchedIndices: matchedIdx !== -1 ? [matchedIdx] : [],
      };
    };

    const matchGuessFn = config.matchGuess || defaultMatchGuess;

    // ── Game State ────────────────────────────────────────────
    let score = 0;
    let gameOver = false;
    let guessedPlayers = new Set();
    let manuallyRevealed = new Set();
    let revealedHints = new Set();
    let guessHistory = [];
    let allPlayersPool = [];
    let initialListLength = 0;

    function getLocale() {
      if (typeof FootyUI !== 'undefined' && typeof FootyUI.getLocale === 'function') {
        return FootyUI.getLocale();
      }
      if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.getLang === 'function') {
        return FootyI18n.getLang();
      }
      return 'en';
    }

    function pickLoc(en, es, pt) {
      const lang = getLocale();
      return lang === 'es' ? es : lang === 'pt' ? pt : en;
    }

    function recordTimelineStep(entry) {
      if (global.FootyEngineKit && typeof global.FootyEngineKit.appendGuessHistory === 'function') {
        global.FootyEngineKit.appendGuessHistory(guessHistory, entry);
      } else {
        guessHistory.push({ step: guessHistory.length + 1, ...entry });
        if (guessHistory.length > 40) guessHistory = guessHistory.slice(-40);
      }
    }

    function sanitizeRestoredGuessHistory(entries) {
      if (!Array.isArray(entries)) return [];
      const normalized = global.FootyEngineKit?.normalizeGuessHistory
        ? global.FootyEngineKit.normalizeGuessHistory(entries)
        : entries.slice(-40);
      const promptName = String((activeGameData && activeGameData.name) || '')
        .trim()
        .toLowerCase();
      return normalized.map((step) => {
        if (!step || typeof step !== 'object' || !step.target) return step;
        const targetNorm = String(step.target).trim().toLowerCase();
        if (step.action === 'guess' || (promptName && targetNorm === promptName)) {
          const cleaned = { ...step };
          delete cleaned.target;
          return cleaned;
        }
        return step;
      });
    }

    // ── FootyUI components ────────────────────────────────────
    FootyUI.initAccentColor(ACCENT_HEX);
    const storage = new FootyUI.FootyStorage(GAME_ID);
    const wrongGuesses = new FootyUI.FootyWrongGuesses(
      'wrong-guesses-section',
      'wrong-guesses-container'
    );
    let livesCtrl, dropdown, modal, solveTimer;
    const varLifecycle =
      FootyUI.createVarLifecycleController?.({
        isGameOver: () => gameOver,
        getLivesCtrl: () => livesCtrl,
        onEndGame: () => endGame(false),
        onPendingLossStart: () => savePendingLossProgress(),
        onPendingLossClear: () => storage.clearPendingLoss?.(puzzleNum, isBackInTime),
      }) || null;

    function getVarSessionKey(phase) {
      const leagueScope = global.FootyLeagueMode?.getStorageScope?.(GAME_ID) || '';
      if (config.getVarSessionKey) {
        return (
          config.getVarSessionKey(phase, {
            gameId: GAME_ID,
            varStoragePrefix: VAR_STORAGE_PREFIX,
            puzzleNum,
            puzzleId,
            activeGameData,
          }) + leagueScope
        );
      }
      return `${VAR_STORAGE_PREFIX}_${GAME_ID}${leagueScope}_${puzzleId ?? puzzleNum}`;
    }

    function checkAlreadyPlayed() {
      const result = storage.getPuzzleResult(puzzleNum, isBackInTime);
      if (!result) return;

      gameOver = true;
      score = result.score;
      guessHistory = sanitizeRestoredGuessHistory(result.guessHistory);
      $('score-counter').textContent = score;

      // Reveal all rows
      const items = getItems();
      items.forEach((item, i) => {
        revealHint(i, true);
        revealUnrevealedRow(item, i, false, false);
        $(`hint-btn-${i}`)?.style.setProperty('display', 'none');
        $(`reveal-btn-${i}`)?.style.setProperty('display', 'none');
      });

      // Hide guess panel
      const guessPanel = $('fa-guess-panel');
      if (guessPanel) guessPanel.style.display = 'none';

      // Show result modal
      const stats = storage.getStats();
      const bitLinks = FootyUI.buildBackInTimeLinks(GAME_ID, maxBackDays, storage, puzzleNum);
      const total = items.length;
      const isPartial =
        result.outcome === 'partial' || (!result.won && result.score > 0 && result.score < total);
      const outcome = result.outcome || (result.won ? 'win' : isPartial ? 'partial' : 'loss');

      showResultModal({
        isRestore: true,
        won: result.won,
        outcome,
        isPartial,
        title: result.won
          ? FootyI18n.tr('top10_completed_title', 'COMPLETED')
          : isPartial
            ? FootyI18n.tr('top10_solid_effort_title', 'SOLID EFFORT!')
            : FootyI18n.tr('top10_game_over_title', 'GAME OVER'),
        message: result.won
          ? FootyI18n.tr('top10_already_completed_msg', 'You have already completed this puzzle.')
          : FootyI18n.tr(
              'top10_already_played_msg',
              `You already played this puzzle. Final score: ${result.score} / ${total}.`,
              { score: result.score, total }
            ),
        score: result.score,
        maxScore: total,
        streak: stats.streak,
        solveTimeSec: result.solveTimeSec,
        backInTimeLinks: bitLinks,
        guessHistory,
      });
      solveTimer?.destroy?.();
    }

    function tagRowOwner(index, owner) {
      if (!owner) return;
      const outcomeEl = $(`row-outcome-${index}`);
      if (outcomeEl && global.FootyPassAndPlay?.renderOwnerBadgeHtml) {
        outcomeEl.innerHTML = global.FootyPassAndPlay.renderOwnerBadgeHtml(owner);
        outcomeEl.classList.remove('hidden');
      }
      const row = $(`row-${index}`);
      if (row) {
        row.classList.remove('fa-pnp-slot-p1', 'fa-pnp-slot-p2');
        row.classList.add(owner.index === 0 ? 'fa-pnp-slot-p1' : 'fa-pnp-slot-p2');
      }
    }

    function resetBoardState(nextData, nextNum, nextId, nextLives) {
      if (varLifecycle) varLifecycle.clearPendingLoss();
      if (nextData) activeGameData = nextData;
      if (nextNum != null) puzzleNum = nextNum;
      if (nextId != null) puzzleId = nextId;
      score = 0;
      gameOver = false;
      guessedPlayers = new Set();
      manuallyRevealed = new Set();
      revealedHints = new Set();
      guessHistory = [];
      initialListLength = getItems().length;
      wrongGuesses?.clear?.();
      livesCtrl?.set?.(nextLives ?? INITIAL_LIVES);
      allPlayersPool = (config.buildPoolFallback || defaultBuildPoolFallback)(
        activeGameData,
        activeAllPlayers
      );
      dropdown?.setData?.(allPlayersPool);
      const scoreEl = $('score-counter');
      if (scoreEl) scoreEl.textContent = '0';
      const targetEl = $('target-name');
      if (targetEl) targetEl.textContent = activeGameData.name || '';
      const totalEl = $('total-rows-counter');
      if (totalEl) totalEl.textContent = getItems().length;
      config.applyHeaderLabels?.(activeGameData);
      const gp = $('fa-guess-panel');
      if (gp) gp.style.display = '';
      renderTable();
    }

    function buildProgressState() {
      return {
        score: score,
        lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
        guessedPlayers: Array.from(guessedPlayers),
        manuallyRevealed: Array.from(manuallyRevealed),
        revealedHints: Array.from(revealedHints),
        wrongGuesses: wrongGuesses ? wrongGuesses.getAll() : [],
        guessHistory,
      };
    }

    function saveCurrentProgress() {
      if (gameOver || global.FootyEngineKit?.isPassAndPlayActive?.()) return;
      storage.saveInProgress(puzzleNum, buildProgressState(), isBackInTime);
    }

    function savePendingLossProgress() {
      if (gameOver || global.FootyEngineKit?.isPassAndPlayActive?.()) return;
      const state = buildProgressState();
      if (typeof storage.markPendingLoss === 'function') {
        storage.markPendingLoss(puzzleNum, state, isBackInTime);
      } else {
        storage.saveInProgress(puzzleNum, { ...state, lives: 0, pendingLoss: true }, isBackInTime);
      }
    }

    function restoreInProgressState() {
      const saved = storage.getInProgress(puzzleNum, isBackInTime);
      if (!saved) return;
      if (saved.elapsedSec > 0) solveTimer?.restore?.(saved.elapsedSec);

      if (typeof saved.score === 'number') {
        score = saved.score;
        const scoreEl = $('score-counter');
        if (scoreEl) scoreEl.textContent = score;
      }
      if (typeof saved.lives === 'number' && livesCtrl) {
        livesCtrl.set(
          saved.lives,
          saved.pendingLoss ? { silent: true, deferDead: true } : undefined
        );
      }

      const items = getItems();
      const resolveKeys = config.resolveSavedKeys || defaultResolveSavedKeys;
      resolveKeys(saved.guessedPlayers, guessedPlayers, items);
      resolveKeys(saved.manuallyRevealed, manuallyRevealed, items);
      resolveKeys(saved.revealedHints, revealedHints, items);

      if (Array.isArray(saved.wrongGuesses) && wrongGuesses) {
        wrongGuesses.restore(saved.wrongGuesses);
      }
      if (Array.isArray(saved.guessHistory)) {
        guessHistory = sanitizeRestoredGuessHistory(saved.guessHistory);
      }

      // Apply visual updates to rows
      items.forEach((item, i) => {
        const itemKey = getItemKey(item, i);
        const isGuessed = guessedPlayers.has(itemKey);
        const isManual = manuallyRevealed.has(itemKey);
        const hasHints = isGuessed || isManual || revealedHints.has(itemKey);

        if (hasHints) {
          revealHint(i, true);
        }
        if (isGuessed) {
          revealRow(i, item.player_name, isManual);
        }
      });

      if (saved.pendingLoss && !gameOver) {
        endGame(false);
      }
    }

    function initUI() {
      $('puzzle-badge').textContent = isBackInTime
        ? FootyI18n.tr('puzzle_badge_past', `PUZZLE #${puzzleNum} — PAST`, { num: puzzleNum })
        : FootyI18n.tr('puzzle_badge_current', `PUZZLE #${puzzleNum}`, { num: puzzleNum });
      $('target-name').textContent = activeGameData.name;
      $('total-rows-counter').textContent = getItems().length;

      config.applyHeaderLabels?.(activeGameData);

      // Show game note if available
      FootyUI.initGameNote(gameNote);

      // Initialize header navigation
      FootyUI.initDayNavigation({
        gameId: GAME_ID,
        puzzleNum,
        dayOffset: config.dayOffset,
        maxBackDays,
        isBackInTime,
      });
    }

    function renderTable() {
      const tbody = $('table-body');
      tbody.textContent = '';

      getItems().forEach((item, i) => {
        const hintAria = FootyI18n.tr('row_hint_aria', `Reveal all hints for row #${i + 1}`, {
          num: i + 1,
        });
        const revealAria = FootyI18n.tr('row_reveal_aria', `Reveal player for row #${i + 1}`, {
          num: i + 1,
        });
        const itemKey = getItemKey(item, i);
        const isGuessed = guessedPlayers.has(itemKey);
        const isManual = manuallyRevealed.has(itemKey);
        const hasHints = isGuessed || isManual || revealedHints.has(itemKey);

        const row = mk(
          'tr',
          `hover:bg-white/[0.01] transition-colors h-14${isGuessed ? (isManual ? ' bg-error/5' : ' bg-correct/10') : ''}${item.is_var ? ' var-approved-row' : ''}`
        );
        row.id = `row-${i}`;

        const nameColorClass = isManual ? 'text-error/80' : 'text-white';
        const outcomeStatus = isGuessed
          ? isManual
            ? 'revealed'
            : 'solved'
          : gameOver
            ? 'missed'
            : '';
        const outcomeBadgeHtml =
          outcomeStatus && FootyUI.renderOutcomeBadge
            ? FootyUI.renderOutcomeBadge(outcomeStatus)
            : '';
        const hintStateClass = hasHints ? 'hint-revealed' : 'hint-blur';

        // 1. Rank cell
        row.appendChild(
          mk(
            'td',
            'py-3 px-2 font-mono text-xs font-bold text-center text-on-surface-variant',
            String(i + 1)
          )
        );

        // 2. Player name + mobile hints cell
        const nameTd = mk('td', `py-3 px-3 font-bold ${nameColorClass} relative`);
        const playerNameWrap = mk('span', `player-name ${isGuessed ? '' : 'hidden'}`);
        const inlineWrap = mk('span', 'inline-flex items-center gap-2');
        inlineWrap.appendChild(mk('span', '', item.player_name || ''));
        if (item.is_var) inlineWrap.appendChild(mk('span', 'var-approved-badge', 'VAR'));
        playerNameWrap.appendChild(inlineWrap);
        nameTd.appendChild(playerNameWrap);
        nameTd.appendChild(
          mk(
            'div',
            `redacted-box w-full max-w-[7rem] sm:w-32 sm:max-w-none h-5 rounded-md shimmer ${isGuessed ? 'hidden' : ''}`
          )
        );

        const mobHints = mk(
          'div',
          'sm:hidden text-[10px] font-normal text-on-surface-variant mt-1 space-x-2'
        );
        nameTd.appendChild(mobHints);
        row.appendChild(nameTd);

        // Game-specific mobile hints and middle table cells
        config.renderRowCells?.({ item, index: i, row, mobHints, hintStateClass });

        // Last cell: Actions & outcome
        const actionsTd = mk('td', 'py-2 px-1.5 sm:py-3 sm:px-3 text-center');
        const actionsDiv = mk('div', 'flex items-center justify-center gap-2');
        actionsDiv.id = `row-actions-${i}`;
        if (isGuessed || gameOver) actionsDiv.style.display = 'none';

        const mkActionBtn = (id, cls, iconCls, iconName, onClick, disabled) => {
          const b = mk('button', cls);
          b.type = 'button';
          b.id = id;
          if (disabled) b.disabled = true;
          b.addEventListener('click', onClick);
          const ic = mk('span', iconCls, iconName);
          ic.setAttribute('aria-hidden', 'true');
          b.appendChild(ic);
          return b;
        };

        const hintBtn = mkActionBtn(
          `hint-btn-${i}`,
          hasHints
            ? HINT_BTN_USED
            : `${HINT_BTN_BASE} bg-accent/10 border-accent/30 text-accent hover:bg-accent/20 hover:border-accent/50`,
          hasHints
            ? 'material-symbols-outlined text-lg text-correct/50'
            : 'material-symbols-outlined text-lg',
          hasHints ? 'check_circle' : 'lightbulb',
          () => revealHint(i),
          hasHints
        );
        hintBtn.title = hintAria;
        hintBtn.setAttribute('aria-label', hintAria);
        actionsDiv.appendChild(hintBtn);

        const revealBtn = mkActionBtn(
          `reveal-btn-${i}`,
          `${HINT_BTN_BASE} border-white/15 bg-white/5 text-on-surface-variant hover:bg-white/10 hover:text-white hover:border-white/25`,
          'material-symbols-outlined text-lg',
          'visibility',
          () => revealPlayerRow(i)
        );
        revealBtn.title = revealAria;
        revealBtn.setAttribute('aria-label', revealAria);
        actionsDiv.appendChild(revealBtn);
        actionsTd.appendChild(actionsDiv);

        const outcomeDiv = mk(
          'div',
          `flex items-center justify-center ${outcomeStatus ? '' : 'hidden'}`
        );
        outcomeDiv.id = `row-outcome-${i}`;
        const pnpOwner = global.FootyEngineKit?.isPassAndPlayActive?.()
          ? global.FootyPassAndPlay?.getOwner?.(i)
          : null;
        if (pnpOwner && global.FootyPassAndPlay?.renderOwnerBadgeHtml) {
          outcomeDiv.innerHTML = global.FootyPassAndPlay.renderOwnerBadgeHtml(pnpOwner);
          outcomeDiv.classList.remove('hidden');
        } else if (outcomeBadgeHtml) {
          outcomeDiv.innerHTML = outcomeBadgeHtml;
        }
        actionsTd.appendChild(outcomeDiv);

        row.appendChild(actionsTd);
        tbody.appendChild(row);
      });
    }

    function revealHint(index, silent = false) {
      const item = getItems()[index];
      const itemKey = item ? getItemKey(item, index) : null;
      if (!silent && !gameOver) {
        if (itemKey && revealedHints.has(itemKey)) return;
        if (global.FootyEngineKit?.isPassAndPlayActive?.()) {
          const hintRes = global.FootyEngineKit?.consumePassAndPlayHint?.();
          if (hintRes && !hintRes.allowed) return;
        }
      }
      if (itemKey) revealedHints.add(itemKey);
      if (!silent) {
        FootyUI.trackHint({
          step: index + 1,
          hintType: 'row_hints',
          hintText: item ? item.player_name : '',
          lives: livesCtrl.get(),
        });
      }

      (config.hintElementIds?.(index) || []).forEach((id) => {
        $(id)?.classList.add('hint-revealed');
      });

      const btn = $(`hint-btn-${index}`);
      const disableHintBtn = () => {
        if (btn) {
          btn.disabled = true;
          btn.className = HINT_BTN_USED;
          btn.innerHTML =
            '<span class="material-symbols-outlined text-lg text-correct/50" aria-hidden="true">check_circle</span>';
        }
      };
      if (!silent && FootyUI.preserveFocusOnRemoval) {
        FootyUI.preserveFocusOnRemoval(btn, disableHintBtn, {
          container: '#table-body',
          preferredTarget: `#reveal-btn-${index}`,
          fallbackSelectors: ['#guess-input'],
        });
      } else {
        disableHintBtn();
      }
      if (!silent && !gameOver) {
        const lang = getLocale();
        const hintToastMsg =
          typeof FootyI18n !== 'undefined' && FootyI18n.t
            ? FootyI18n.t('toast_hint_revealed')
            : pickLoc('Hint revealed! 💡', '¡Pista revelada! 💡', 'Dica revelada! 💡');
        FootyUI.toast(hintToastMsg, 'info', { silentAnnounce: true });
        const parts = item && config.getHintAnnouncementParts?.(item, lang === 'es');
        if (Array.isArray(parts)) FootyUI.announceHint(parts);
        if (!global.FootyEngineKit?.isPassAndPlayActive?.()) {
          const hintCtx = Array.isArray(parts) ? parts.filter(Boolean).join(' · ') : '';
          recordTimelineStep({
            action: 'hint',
            outcome: 'revealed',
            label: pickLoc(
              `Row #${index + 1} hint`,
              `Pista fila #${index + 1}`,
              `Dica linha #${index + 1}`
            ),
            context: hintCtx,
            livesLeft: livesCtrl.get(),
            clueNum: index + 1,
            totalClues: getItems().length,
          });
        }
        saveCurrentProgress();
      }
    }

    function revealPlayerRow(index) {
      if (gameOver) return;
      const item = getItems()[index];
      if (!item) return;
      const itemKey = getItemKey(item, index);
      if (guessedPlayers.has(itemKey) || manuallyRevealed.has(itemKey)) return;

      FootyUI.confirm({
        title: FootyI18n.tr('top10_reveal_player_title', 'REVEAL PLAYER?'),
        message: FootyI18n.tr(
          'top10_reveal_player_msg',
          'Are you sure you want to reveal this player?'
        ),
        confirmText: FootyI18n.tr('top10_reveal_player_confirm', 'REVEAL'),
        cancelText: FootyI18n.tr('top10_reveal_player_cancel', 'CANCEL'),
        onConfirm: () => {
          FootyUI.trackHint({
            step: index + 1,
            hintType: 'player_reveal',
            hintText: item ? item.player_name : '',
            lives: livesCtrl.get(),
          });
          manuallyRevealed.add(itemKey);
          guessedPlayers.add(itemKey);
          revealRow(index, item.player_name, true);
          FootyUI.announceReveal(item.player_name, { type: 'player' });
          if (global.FootyEngineKit?.isPassAndPlayActive?.()) {
            const boardExhausted = guessedPlayers.size >= getItems().length;
            const pnpRes = global.FootyEngineKit?.onReveal?.({
              slotId: index,
              guessName: item.player_name,
              boardExhausted,
              deductLife: false,
            });
            if (boardExhausted || pnpRes?.ended) {
              endGame(false);
            }
            return;
          }
          recordTimelineStep({
            action: 'reveal',
            outcome: 'revealed',
            label:
              item.player_name ||
              pickLoc(`Row #${index + 1}`, `Fila #${index + 1}`, `Linha #${index + 1}`),
            context: pickLoc(
              `Revealed row #${index + 1}`,
              `Revelado fila #${index + 1}`,
              `Revelado linha #${index + 1}`
            ),
            livesLeft: livesCtrl.get(),
            clueNum: index + 1,
            totalClues: getItems().length,
            target: item.player_name || '',
          });
          checkWinLoss();
          saveCurrentProgress();
        },
      });
    }

    async function submitGuess() {
      const pnpMode = Boolean(global.FootyEngineKit?.isPassAndPlayActive?.());
      if (
        gameOver ||
        (!pnpMode &&
          livesCtrl &&
          ((livesCtrl.isDead ? livesCtrl.isDead() : livesCtrl.get() <= 0) ||
            livesCtrl.hasPendingDead?.()))
      )
        return;
      const input = $('guess-input');
      const errEl = $('error-message');
      const raw = input.value.trim();
      if (!raw) return;

      const normRaw = FootyUI.normalizeStr(raw);
      let matched = dropdown.getSelected();
      const items = getItems();

      if (!matched) {
        matched = (config.resolveUnsolvedBoardMatch || defaultResolveUnsolvedBoardMatch)(
          raw,
          normRaw,
          items,
          guessedPlayers,
          allPlayersPool
        );
      }
      if (!matched) {
        matched =
          allPlayersPool.find(
            (p) => FootyUI.isPlayerMatch(p, raw) || FootyUI.normalizeStr(p.Name) === normRaw
          ) ||
          (await dropdown?.resolveMatch?.(raw)) ||
          dropdown?.getTopMatch?.(raw) ||
          null;
      }
      if (!matched) {
        FootyUI.reportCatalogError(dropdown, { entity: 'players', errorEl: errEl });
        return;
      }
      errEl.classList.add('hidden');

      input.value = '';
      $('autocomplete-list').classList.add('hidden');
      dropdown.clearSelection();

      const matchRes = matchGuessFn(matched, items, guessedPlayers, wrongGuesses);
      const alreadyCorrect = Boolean(matchRes && matchRes.alreadyCorrect);
      const alreadyWrong = Boolean(matchRes && matchRes.alreadyWrong);
      const matchedIndices =
        matchRes && Array.isArray(matchRes.matchedIndices) ? matchRes.matchedIndices : [];

      const puzzleTarget = (activeGameData && activeGameData.name) || '';

      if (alreadyCorrect || alreadyWrong) {
        FootyUI.trackGuess({
          guess: matched.Name,
          isCorrect: false,
          isDuplicate: true,
          step: 1,
          target: puzzleTarget,
          lives: livesCtrl.get(),
          score: score,
          maxScore: items.length,
          extraDetails: 'duplicate guess',
        });
        FootyUI.toast(
          FootyI18n.tr('toast_already_guessed', `"${matched.Name}" was already guessed!`, {
            name: matched.Name,
          }),
          'error'
        );
        return;
      }

      let found = false;
      const newlySolvedIndices = [];
      matchedIndices.forEach((idx) => {
        const item = items[idx];
        if (!item) return;
        const itemKey = getItemKey(item, idx);
        if (!guessedPlayers.has(itemKey)) {
          guessedPlayers.add(itemKey);
          revealRow(idx, item.player_name, false);
          score++;
          newlySolvedIndices.push(idx);
          found = true;
        }
      });

      if (found) {
        FootyUI.trackGuess({
          guess: matched.Name,
          isCorrect: true,
          step: matchedIndices.length ? matchedIndices[0] + 1 : score,
          target: puzzleTarget,
          lives: livesCtrl.get(),
          score: score,
          maxScore: items.length,
        });
        document.getElementById('score-counter').textContent = score;
        if (pnpMode) {
          global.FootyEngineKit?.onGuessResult?.({
            isCorrect: true,
            points: newlySolvedIndices.length,
            slotIds: newlySolvedIndices,
            guessName: matched.Name,
            boardExhausted: guessedPlayers.size >= items.length,
          });
          return;
        }
        FootyUI.showFeedback({
          isCorrect: true,
          title: FootyI18n.tr('top10_correct_title', 'CORRECT!'),
          message: FootyI18n.tr('top10_correct_msg', `${matched.Name} is on the list!`, {
            name: matched.Name,
          }),
        });
        const rankLabel = newlySolvedIndices.length
          ? newlySolvedIndices.map((idx) => `#${idx + 1}`).join(', ')
          : `#${score}`;
        recordTimelineStep({
          action: 'guess',
          outcome: 'correct',
          label: matched.Name,
          context: pickLoc(
            `Rank ${rankLabel} (${score}/${items.length})`,
            `Puesto ${rankLabel} (${score}/${items.length})`,
            `Posição ${rankLabel} (${score}/${items.length})`
          ),
          livesLeft: livesCtrl.get(),
          clueNum: newlySolvedIndices.length ? newlySolvedIndices[0] + 1 : score,
          totalClues: items.length,
        });
        checkWinLoss();
        saveCurrentProgress();
      } else {
        wrongGuesses.add(matched);
        if (pnpMode) {
          FootyUI.toast(
            FootyI18n.tr(
              'top10_incorrect_msg',
              `${matched.Name} is not on the list. Lost 1 life.`,
              { name: matched.Name }
            ),
            'error'
          );
          global.FootyEngineKit?.onGuessResult?.({
            isCorrect: false,
            guessName: matched.Name,
          });
          return;
        }
        const remainingLives = Math.max(0, livesCtrl.get() - 1);
        FootyUI.trackGuess({
          guess: matched.Name,
          isCorrect: false,
          step: 1,
          target: puzzleTarget,
          lives: remainingLives,
          score: score,
          maxScore: items.length,
        });
        recordTimelineStep({
          action: 'guess',
          outcome: 'wrong',
          label: matched.Name,
          context: pickLoc(
            `Not in top ${items.length} (${score}/${items.length})`,
            `Fuera del top ${items.length} (${score}/${items.length})`,
            `Fora do top ${items.length} (${score}/${items.length})`
          ),
          livesLeft: remainingLives,
          clueNum: score,
          totalClues: items.length,
        });
        if (varLifecycle) {
          varLifecycle.handleLifeLoss({
            livesCtrl,
            guessName: matched.Name,
            player_id: matched && matched.player_id != null ? matched.player_id : null,
            onEndGame: () => endGame(false),
            delayMs: 5800,
          });
        } else {
          livesCtrl.lose();
        }
        const isDeadAfterMiss = livesCtrl.isDead ? livesCtrl.isDead() : livesCtrl.get() <= 0;
        if (!isDeadAfterMiss) saveCurrentProgress();
        const varContext = config.buildVarContext?.(matched.Name, activeGameData) || '';
        const varPayload = config.buildVarPayload?.(matched.Name, activeGameData);
        FootyUI.showFeedback({
          ...(varPayload && typeof varPayload === 'object' ? varPayload : {}),
          isCorrect: false,
          title: FootyI18n.tr('top10_incorrect_title', 'INCORRECT!'),
          message: FootyI18n.tr(
            'top10_incorrect_msg',
            `${matched.Name} is not on the list. Lost 1 life.`,
            { name: matched.Name }
          ),
          guess: matched.Name,
          player_id: matched && matched.player_id != null ? matched.player_id : null,
          gameId: GAME_ID,
          puzzleNum: puzzleNum,
          puzzleId: puzzleId,
          theme: activeGameData.name || '',
          context: varContext,
          livesCtrl,
          onVarAccepted: (res) => handleVarApproved(matched, res),
          onVarRejected: () => varLifecycle?.handleRejection(),
        });
      }
    }

    function handleVarApproved(playerOrName, res) {
      if (typeof FootyEngineKit !== 'undefined' && FootyEngineKit.isPassAndPlayActive()) {
        return false;
      }
      const applyApproval = () => {
        const playerName =
          playerOrName && typeof playerOrName === 'object'
            ? playerOrName.Name || playerOrName.name || ''
            : playerOrName;

        const parsed = config.parseVarApproval?.(
          playerName,
          res,
          activeGameData,
          allPlayersPool,
          playerOrName
        );
        if (!parsed?.record) return false;

        livesCtrl.add(1, 'var');
        wrongGuesses?.delete?.(playerOrName);

        const newRecord = parsed.record;
        const sortValue = parsed.sortValue;

        // Remove existing entry if player is somehow already in list
        const newRecPid = getPlayerId(newRecord);
        const normNewName = FootyUI.normalizeStr(playerName);
        let items = getItems().filter((item) => {
          const itemPid = getPlayerId(item);
          if (newRecPid !== null && itemPid !== null) return itemPid !== newRecPid;
          return FootyUI.normalizeStr(item.player_name) !== normNewName;
        });
        setItems(items);

        // Insert in sorted position descending by metric (fee or goals) and trim overflow
        const { insertedIndex, droppedItem, maxListLength } = insertAndTrim(
          items,
          newRecord,
          sortValue
        );

        // Add newly inserted player to guessed set and compute solved-only score
        guessedPlayers.add(getItemKey(newRecord, insertedIndex));
        score = Array.from(guessedPlayers).filter((k) => !manuallyRevealed.has(k)).length;
        $('score-counter').textContent = score;

        // Re-render the table with the new lineup
        renderTable();

        // Scroll & pulse glow on the inserted row
        const newRow = $(`row-${insertedIndex}`);
        if (newRow) {
          newRow.classList.add('correct-glow');
          setTimeout(() => newRow.classList.remove('correct-glow'), 2500);
          FootyUI.scrollToElement(newRow, { block: 'center' });
        }

        const droppedText = droppedItem
          ? FootyI18n.tr(
              'top10_var_dropped_suffix',
              ` (${droppedItem.player_name} moved off top ${maxListLength})`,
              { dropped: droppedItem.player_name, max: maxListLength }
            )
          : '';
        const toastMsg =
          FootyI18n.tr(
            'top10_var_overruled_msg',
            `VAR Overruled: ${playerName} inserted at #${insertedIndex + 1}!`,
            { player: playerName, rank: insertedIndex + 1 }
          ) + droppedText;
        FootyUI.toast(toastMsg, 'success');

        // Persist modified puzzle for this session
        try {
          sessionStorage.setItem(getVarSessionKey('save'), JSON.stringify(items));
        } catch (e) {}

        recordTimelineStep({
          action: 'guess',
          outcome: 'correct',
          label: playerName,
          context: pickLoc(
            `VAR approved · Rank #${insertedIndex + 1}`,
            `VAR aprobado · Puesto #${insertedIndex + 1}`,
            `VAR aprovado · Posição #${insertedIndex + 1}`
          ),
          livesLeft: livesCtrl.get(),
          clueNum: insertedIndex + 1,
          totalClues: items.length,
        });

        checkWinLoss();
        saveCurrentProgress();
        return true;
      };

      if (varLifecycle && typeof varLifecycle.guardApproval === 'function') {
        return varLifecycle.guardApproval({
          isGameOver: () => gameOver,
          res,
          onApprove: applyApproval,
        });
      }
      if (gameOver || !res || typeof res !== 'object' || res.accepted === false) return false;
      return applyApproval();
    }

    function revealRow(index, name, isManual) {
      const row = $(`row-${index}`);
      if (!row) return;
      const textEl = row.querySelector('.player-name');
      const redactEl = row.querySelector('.redacted-box');
      const item = getItems()[index];

      setRowPlayerName(textEl, name, item && item.is_var);
      textEl.classList.remove('hidden');
      if (redactEl) redactEl.classList.add('hidden');

      const hideRowActions = () => {
        revealHint(index, true);
        hideRowBtns(index);
      };
      if (isManual && FootyUI.preserveFocusOnRemoval) {
        FootyUI.preserveFocusOnRemoval($(`reveal-btn-${index}`), hideRowActions, {
          container: '#table-body',
          fallbackSelectors: ['#guess-input'],
        });
      } else {
        hideRowActions();
      }

      const outcomeEl = $(`row-outcome-${index}`);
      if (outcomeEl && FootyUI.renderOutcomeBadge) {
        outcomeEl.innerHTML = FootyUI.renderOutcomeBadge(isManual ? 'revealed' : 'solved');
        outcomeEl.classList.remove('hidden');
      }

      if (isManual) {
        textEl.classList.add('text-error/80');
        row.classList.add('bg-error/5');
      } else {
        row.classList.add('correct-glow', 'bg-correct/10');
        setTimeout(() => row.classList.remove('correct-glow'), 2000);
      }
    }

    function checkWinLoss() {
      const total = getItems().length;
      if (livesCtrl.isDead()) {
        endGame(false);
        return;
      }
      if (guessedPlayers.size >= total) endGame(score >= total);
    }

    function endGame(_won) {
      if (varLifecycle) varLifecycle.clearPendingLoss();
      gameOver = true;
      wrongGuesses?.refreshVarButtons?.();
      const items = getItems();

      // Reveal all remaining
      items.forEach((item, i) => {
        revealHint(i, true);
        const itemKey = getItemKey(item, i);
        const outcomeEl = $(`row-outcome-${i}`);
        if (!guessedPlayers.has(itemKey)) {
          revealUnrevealedRow(item, i, true, true);
          if (outcomeEl && FootyUI.renderOutcomeBadge) {
            outcomeEl.innerHTML = FootyUI.renderOutcomeBadge('missed');
            outcomeEl.classList.remove('hidden');
          }
        } else if (outcomeEl && FootyUI.renderOutcomeBadge && !outcomeEl.innerHTML.trim()) {
          outcomeEl.innerHTML = FootyUI.renderOutcomeBadge(
            manuallyRevealed.has(itemKey) ? 'revealed' : 'solved'
          );
          outcomeEl.classList.remove('hidden');
        }
        hideRowBtns(i);
      });

      $('fa-guess-panel').style.display = 'none';

      if (global.FootyEngineKit?.isPassAndPlayActive?.()) {
        global.FootyEngineKit?.onMatchEnd?.({ reason: 'board_complete' });
        return;
      }

      const total = items.length;
      const isFullWin = score >= total;
      const isPartial = !isFullWin && score >= total / 2;
      const outcome = isFullWin ? 'win' : isPartial ? 'partial' : 'loss';

      if (!isFullWin && guessHistory.length === 0) {
        recordTimelineStep({
          action: 'reveal',
          outcome: 'revealed',
          label: pickLoc('Gave up', 'Rendición', 'Desistiu'),
          context: `${score}/${total}`,
          livesLeft: livesCtrl ? livesCtrl.get() : 0,
          totalClues: total,
        });
      }

      const stats = storage.recordResult(
        puzzleNum,
        isFullWin,
        score,
        total,
        isBackInTime,
        outcome,
        {
          guessHistory,
        }
      );

      $('modal-best').textContent = stats.bestStreak;

      const bitLinks = FootyUI.buildBackInTimeLinks(GAME_ID, maxBackDays, storage, puzzleNum);

      const copy = config.getEndModalCopy({ isFullWin, isPartial, score, total });

      showResultModal({
        won: isFullWin,
        outcome,
        isPartial,
        title: copy.title,
        message: copy.message,
        score,
        maxScore: total,
        streak: stats.streak,
        backInTimeLinks: bitLinks,
        guessHistory,
      });
    }

    // ── Init on DOMContentLoaded (or immediately if DOM is already ready) ──
    const onDomReady = () => {
      initialListLength = getItems().length;

      // Load session-modified puzzle from prior VAR overrules if present
      try {
        const saved = sessionStorage.getItem(getVarSessionKey('restore'));
        if (saved) {
          const parsed = JSON.parse(saved);
          if (
            Array.isArray(parsed) &&
            initialListLength > 0 &&
            parsed.length === initialListLength
          ) {
            setItems(parsed);
          }
        }
      } catch (e) {}

      // Build guaranteed player pool
      allPlayersPool = (config.buildPoolFallback || defaultBuildPoolFallback)(
        activeGameData,
        activeAllPlayers
      );

      // Lives
      livesCtrl = new FootyUI.FootyLives({
        counterId: 'lives-counter',
        heartId: 'fa-heart-icon',
        initial: INITIAL_LIVES,
        addBtnId: 'add-life-btn',
        isGameOver: () => gameOver,
        onDead: () => {
          if ((!varLifecycle || !varLifecycle.isAutoDeadSuppressed()) && !gameOver) {
            endGame(false);
          }
        },
      });

      // Dropdown
      dropdown = new FootyUI.FootyDropdown({
        catalogType: 'players',
        inputId: 'guess-input',
        listId: 'autocomplete-list',
        data: allPlayersPool,
        labelFn: (p) => p.Name,
        isUsedFn: (p) => {
          if (!p) return false;
          if (typeof config.isUsedFn === 'function') {
            return Boolean(config.isUsedFn(p, getItems(), guessedPlayers, wrongGuesses));
          }
          const res = matchGuessFn(p, getItems(), guessedPlayers, wrongGuesses);
          return Boolean(res && (res.alreadyCorrect || res.alreadyWrong));
        },
      });

      // Modal
      modal = new FootyUI.FootyModal({
        modalId: 'result-modal',
        iconId: 'modal-icon',
        titleId: 'modal-title',
        messageId: 'modal-message',
        scoreId: 'modal-score',
        streakId: 'modal-streak',
        backInTimeContainerId: 'back-in-time-container',
      });
      solveTimer = FootyUI.createSolveTimer?.({
        onPauseSave: () => !gameOver && saveCurrentProgress(),
      });
      storage._solveTimer = solveTimer;
      modal._solveTimer = solveTimer;

      initUI();
      renderTable();
      checkAlreadyPlayed();
      if (!gameOver) {
        restoreInProgressState();
      }

      // Real-time Cloud Synchronization of Community VAR Overrides
      if (FootyUI.syncPuzzleOverrides) {
        const bootPuzzleId = puzzleId;
        FootyUI.syncPuzzleOverrides(GAME_ID, bootPuzzleId, (overrides) => {
          const pnpActive = global.FootyEngineKit?.isPassAndPlayActive?.();
          if (puzzleId !== bootPuzzleId || pnpActive || gameOver) return;
          let changed = false;
          let evictedGuessed = false;
          const items = getItems();
          overrides.forEach((ov) => {
            const playerName = ov.player_name;
            if (!playerName) return;
            const ovPid = getPlayerId(ov);
            const normOvName = FootyUI.normalizeStr(playerName);
            const exists = items.some((item) => {
              const itemPid = getPlayerId(item);
              if (ovPid !== null && itemPid !== null) return itemPid === ovPid;
              return FootyUI.normalizeStr(item.player_name) === normOvName;
            });
            if (exists) return;

            const parsedOv = config.parseCloudOverride?.(ov, activeGameData, allPlayersPool);
            if (!parsedOv?.record) return;

            const prevGuessedSize = guessedPlayers.size;
            insertAndTrim(items, parsedOv.record, parsedOv.sortValue);
            if (guessedPlayers.size < prevGuessedSize) {
              evictedGuessed = true;
            }

            if (parsedOv.poolEntry) {
              FootyUI.upsertOverridePlayer(allPlayersPool, ov, parsedOv.poolEntry);
            }
            changed = true;
          });

          if (changed) {
            score = Array.from(guessedPlayers).filter((k) => !manuallyRevealed.has(k)).length;
            const scoreEl = $('score-counter');
            if (scoreEl) scoreEl.textContent = score;
            dropdown.setData(allPlayersPool);
            renderTable();
            if (evictedGuessed) {
              saveCurrentProgress();
            }
          }
        });
      }

      global.FootyEngineKit?.bindPassAndPlay?.({
        gameId: GAME_ID,
        anchorSelector: '#fa-guess-panel',
        initialLives: INITIAL_LIVES,
        getPuzzleNum: () => puzzleNum,
        tagSlot: tagRowOwner,
        revealAllRemaining: () => {
          gameOver = true;
          getItems().forEach((item, i) => {
            revealHint(i, true);
            const itemKey = getItemKey(item, i);
            if (!guessedPlayers.has(itemKey)) revealUnrevealedRow(item, i, false, true);
            $(`row-actions-${i}`)?.style.setProperty('display', 'none');
          });
        },
        resetBoardForMatch: (newData, meta) => {
          const lives = meta?.livesPerPlayer ?? INITIAL_LIVES;
          if (newData) {
            resetBoardState(
              newData,
              meta?.puzzleNum ?? newData.puzzle_num ?? puzzleNum,
              meta?.puzzleId ?? newData.puzzle_id ?? puzzleId,
              lives
            );
          } else if (meta?.restoreInitial) {
            resetBoardState(initialSoloGameData, initialSoloPuzzleNum, initialSoloPuzzleId, lives);
          } else {
            resetBoardState(activeGameData, puzzleNum, puzzleId, lives);
          }
        },
        exitToSolo: () => {
          resetBoardState(
            initialSoloGameData,
            initialSoloPuzzleNum,
            initialSoloPuzzleId,
            INITIAL_LIVES
          );
          initUI();
          checkAlreadyPlayed();
          if (!gameOver) restoreInProgressState();
        },
      });

      $('submit-btn').addEventListener('click', submitGuess);
      $('guess-input').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          // Only submit if dropdown is hidden or no item is keyboard-highlighted
          if ($('autocomplete-list').classList.contains('hidden')) submitGuess();
        }
      });
      $('give-up-btn').addEventListener('click', () => {
        if (gameOver) return;
        FootyUI.confirm({
          title: FootyI18n.tr('top10_give_up_title', 'GIVE UP?'),
          message: FootyI18n.tr(
            'top10_give_up_msg',
            'Are you sure you want to give up and reveal all answers?'
          ),
          confirmText: FootyI18n.tr('top10_give_up_confirm', 'GIVE UP'),
          cancelText: FootyI18n.tr('top10_give_up_cancel', 'KEEP PLAYING'),
          onConfirm: () => {
            FootyUI.trackGiveUp({
              step: 1,
              target: (activeGameData && activeGameData.name) || '',
              score: score,
              maxScore: getItems().length,
              lives: livesCtrl.get(),
            });
            endGame(false);
          },
        });
      });
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', onDomReady);
    } else {
      onDomReady();
    }

    const instance = {
      getState: () => ({
        score,
        gameOver,
        guessedPlayers: Array.from(guessedPlayers),
        manuallyRevealed: Array.from(manuallyRevealed),
        revealedHints: Array.from(revealedHints),
        lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
      }),
      getControls: () => ({ livesCtrl, dropdown, modal, storage, wrongGuesses }),
      onGuessResult: (payload) => global.FootyEngineKit?.onGuessResult?.(payload) || null,
      onTurnAdvance: () => global.FootyEngineKit?.onTurnAdvance?.() || null,
      onMatchEnd: (info) => global.FootyEngineKit?.onMatchEnd?.(info),
      submitGuess,
      revealHint,
      revealPlayerRow,
      handleVarApproved,
      endGame,
    };

    global.__footyTop10Instance = instance;
    return instance;
  }

  global.FootyTop10 = { init };
})(typeof window !== 'undefined' ? window : globalThis);
