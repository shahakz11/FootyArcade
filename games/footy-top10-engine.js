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
    const {
      gameId: GAME_ID,
      accentHex: ACCENT_HEX,
      initialLives: INITIAL_LIVES,
      dataKey: DATA_KEY,
      varStoragePrefix: VAR_STORAGE_PREFIX,
      poolMarketValueField: POOL_MV_FIELD,
    } = config;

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
    const setText = (id, v) => {
      const el = $(id);
      if (el) el.textContent = v;
    };
    const hideEl = (id) => $(id)?.style.setProperty('display', 'none');
    const tr = (k, fb, vars) => FootyI18n.tr(k, fb, vars);
    const ICON_CLS = 'material-symbols-outlined text-lg';
    const HINT_BTN_BASE =
      'w-11 h-11 min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-xl border transition-colors';
    const HINT_BTN_USED = `${HINT_BTN_BASE} bg-correct/10 border-correct/20 text-correct/50 cursor-default`;
    const hideRowBtns = (i) =>
      ['row-actions-', 'hint-btn-', 'reveal-btn-'].forEach((p) => hideEl(`${p}${i}`));
    const mk = (tag, cls, txt) => {
      const el = document.createElement(tag);
      if (cls) el.className = cls;
      if (txt != null) el.textContent = txt;
      return el;
    };
    const syncScore = () => {
      score = [...guessedPlayers].filter((k) => !manuallyRevealed.has(k)).length;
      setText('score-counter', score);
    };
    const samePlayer = (item, pid, normName) => {
      const itemPid = getPlayerId(item);
      return pid !== null && itemPid !== null
        ? itemPid === pid
        : FootyUI.normalizeStr(item.player_name) === normName;
    };
    const buildPool = () =>
      (config.buildPoolFallback || defaultBuildPoolFallback)(activeGameData, activeAllPlayers);
    const makePlayerNameLinkNode = (name, playerId) => {
      if (
        playerId == null ||
        typeof FootyUI === 'undefined' ||
        typeof FootyUI.renderPlayerProfileLink !== 'function' ||
        typeof FootyUI.buildPlayerProfileUrl !== 'function' ||
        !FootyUI.buildPlayerProfileUrl(playerId)
      ) {
        return null;
      }
      const html = FootyUI.renderPlayerProfileLink(name, playerId);
      if (!html || !html.includes('<a ')) return null;
      const tpl = document.createElement('template');
      tpl.innerHTML = html;
      return tpl.content?.firstElementChild || null;
    };
    const setRowPlayerName = (el, name, isVar, playerId, isTiedMatch) => {
      const linkNode = makePlayerNameLinkNode(name, playerId);
      if (isVar || isTiedMatch) {
        el.textContent = '';
        const wrap = mk('span', 'inline-flex items-center gap-2 flex-wrap');
        const nameSpan = mk('span', '');
        if (linkNode) nameSpan.appendChild(linkNode);
        else nameSpan.textContent = name;
        wrap.appendChild(nameSpan);
        if (isVar) {
          wrap.appendChild(mk('span', 'var-approved-badge', 'VAR'));
        }
        if (isTiedMatch) {
          wrap.appendChild(mk('span', 'var-approved-badge', tr('top10_tied_badge', 'TIED')));
        }
        el.appendChild(wrap);
      } else if (linkNode) {
        el.textContent = '';
        el.appendChild(linkNode);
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

    const setOutcomeBadge = (i, status) => {
      const el = $(`row-outcome-${i}`);
      if (el && FootyUI.renderOutcomeBadge) {
        el.innerHTML = FootyUI.renderOutcomeBadge(status);
        el.classList.remove('hidden');
      }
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
        setRowPlayerName(
          textEl,
          item.player_name,
          withVar && item.is_var,
          item.player_id,
          item.is_tied_match
        );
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
      const id = obj?.player_id != null ? String(obj.player_id).trim() : '';
      return id || null;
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
      const tiedItems = Array.isArray(gameData && gameData.tied_valid_scorers)
        ? gameData.tied_valid_scorers
        : [];
      [...boardItems, ...tiedItems].forEach((item) => {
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

    const defaultMatchGuess = (matched, items, guessed, wrong) => {
      const matchedId = getPlayerId(matched);
      const findUnsolved = (pred) =>
        items.findIndex((item, idx) => !guessed.has(getItemKey(item, idx)) && pred(item));

      // 1. Find matching unsolved row (prefer exact player_id match first)
      let matchedIdx =
        matchedId !== null ? findUnsolved((item) => getPlayerId(item) === matchedId) : -1;
      if (matchedIdx === -1) {
        matchedIdx = findUnsolved((item) => FootyUI.isPlayerMatch(matched, item));
      }

      // 2. Duplicate check: only block if this exact player_id (or legacy name-only entry) was already guessed
      let alreadyCorrect =
        matchedIdx === -1 &&
        ((matchedId !== null && guessed.has(matchedId)) ||
          items.some(
            (item, idx) =>
              guessed.has(getItemKey(item, idx)) && FootyUI.isPlayerMatch(matched, item)
          ));

      // 3. Optional tied-at-cutoff check (provided by Top Scorers engine)
      let tiedMatch = null;
      if (matchedIdx === -1 && !alreadyCorrect && config.matchTied) {
        const tRes = config.matchTied({
          matched,
          matchedId,
          activeGameData,
          guessed,
          bonusTiedPlayers,
          getPlayerId,
        });
        if (tRes?.alreadyCorrect) alreadyCorrect = true;
        else if (tRes?.tiedMatch) tiedMatch = tRes.tiedMatch;
      }

      const alreadyWrong =
        matchedIdx === -1 && !alreadyCorrect && !tiedMatch && Boolean(wrong?.has?.(matched));

      return {
        alreadyCorrect,
        alreadyWrong,
        matchedIndices: matchedIdx !== -1 ? [matchedIdx] : [],
        tiedMatch,
      };
    };

    const matchGuessFn = config.matchGuess || defaultMatchGuess;

    // ── Game State ────────────────────────────────────────────
    let score = 0;
    let gameOver = false;
    let guessedPlayers = new Set();
    let bonusTiedPlayers = new Set();
    let manuallyRevealed = new Set();
    let revealedHints = new Set();
    let guessHistory = [];
    let allPlayersPool = [];
    let initialListLength = 0;

    const recordTimelineStep = (entry) => kit.appendGuessHistory(guessHistory, entry);

    function sanitizeRestoredGuessHistory(entries) {
      if (!Array.isArray(entries)) return [];
      const list = kit.normalizeGuessHistory(entries);
      const prompt = String(activeGameData?.name || '')
        .trim()
        .toLowerCase();
      return list.map((s) => {
        if (!s?.target) return s;
        if (s.action === 'guess' || (prompt && String(s.target).trim().toLowerCase() === prompt)) {
          const c = { ...s };
          delete c.target;
          return c;
        }
        return s;
      });
    }

    // ── FootyUI components (initialized via FootyEngineKit.createStandardUI) ──
    const kit = global.FootyEngineKit;
    let storage, wrongGuesses, livesCtrl, dropdown, modal;
    const isPnp = () => Boolean(global.FootyEngineKit?.isPassAndPlayActive?.());
    const varLifecycle =
      FootyUI.createVarLifecycleController?.({
        isGameOver: () => gameOver,
        getLivesCtrl: () => livesCtrl,
        onEndGame: () => endGame(false),
        onPendingLossStart: () => persistence.savePendingLoss(),
        onPendingLossClear: () =>
          isPnp() ? false : storage.clearPendingLoss?.(puzzleNum, isBackInTime),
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
      if (varLifecycle) varLifecycle.clearPendingLoss({ preserveStorage: true });
      if (nextData) activeGameData = nextData;
      if (nextNum != null) puzzleNum = nextNum;
      if (nextId != null) puzzleId = nextId;
      score = 0;
      gameOver = false;
      guessedPlayers = new Set();
      bonusTiedPlayers = new Set();
      manuallyRevealed = new Set();
      revealedHints = new Set();
      guessHistory = [];
      initialListLength = getItems().length;
      wrongGuesses?.clear?.();
      livesCtrl?.set?.(nextLives ?? INITIAL_LIVES);
      allPlayersPool = buildPool();
      dropdown?.setData?.(allPlayersPool);
      setText('score-counter', '0');
      setText('target-name', activeGameData.name || '');
      setText('total-rows-counter', getItems().length);
      config.applyHeaderLabels?.(activeGameData);
      const gp = $('fa-guess-panel');
      if (gp) gp.style.display = '';
      renderTable();
    }

    const resolveKeys = config.resolveSavedKeys || defaultResolveSavedKeys;
    const restoreTiedState = (saved, items, gSet) =>
      Boolean(
        config.restoreTied?.({
          saved,
          items,
          guessedPlayers: gSet,
          bonusTiedPlayers,
          activeGameData,
          getItemKey,
          getPlayerId,
        })
      );

    const persistence = kit.createPersistenceLifecycle({
      storage: () => storage,
      gameId: GAME_ID,
      puzzleNum: () => puzzleNum,
      isBackInTime: () => isBackInTime,
      maxBackDays: () => maxBackDays,
      isGameOver: () => gameOver,
      varLifecycle: () => varLifecycle,
      buildState: () => ({
        score,
        lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
        guessedPlayers: Array.from(guessedPlayers),
        ...(bonusTiedPlayers.size ? { bonusTiedPlayers: Array.from(bonusTiedPlayers) } : {}),
        manuallyRevealed: Array.from(manuallyRevealed),
        revealedHints: Array.from(revealedHints),
        wrongGuesses: wrongGuesses ? wrongGuesses.getAll() : [],
        guessHistory,
      }),
      onPendingLoss: () => endGame(false),
      onRestoreInProgress: (saved) => {
        if (typeof saved.score === 'number') {
          score = saved.score;
          setText('score-counter', score);
        }
        if (typeof saved.lives === 'number' && livesCtrl) {
          livesCtrl.set(
            saved.lives,
            saved.pendingLoss ? { silent: true, deferDead: true } : undefined
          );
        }

        const items = getItems();
        resolveKeys(saved.guessedPlayers, guessedPlayers, items);

        const restoredTiedSwap = restoreTiedState(saved, items, guessedPlayers);

        resolveKeys(saved.manuallyRevealed, manuallyRevealed, items);
        resolveKeys(saved.revealedHints, revealedHints, items);

        if (Array.isArray(saved.wrongGuesses) && wrongGuesses) {
          wrongGuesses.restore(saved.wrongGuesses);
        }
        if (Array.isArray(saved.guessHistory)) {
          guessHistory = sanitizeRestoredGuessHistory(saved.guessHistory);
        }

        if (restoredTiedSwap) {
          renderTable();
        } else {
          items.forEach((item, i) => {
            const itemKey = getItemKey(item, i);
            const isGuessed = guessedPlayers.has(itemKey);
            const isManual = manuallyRevealed.has(itemKey);
            if (isGuessed || isManual || revealedHints.has(itemKey)) revealHint(i, true);
            if (isGuessed) revealRow(i, item.player_name, isManual);
          });
        }
      },
      onAlreadyPlayed: (result, { stats, bitLinks }) => {
        gameOver = true;
        score = result.score;
        guessHistory = sanitizeRestoredGuessHistory(result.guessHistory);
        setText('score-counter', score);

        const items = getItems();
        if (Array.isArray(result.guessedPlayers)) {
          const solved = new Set();
          resolveKeys(result.guessedPlayers, solved, items);
          if (restoreTiedState(result, items, solved)) renderTable();
        }
        items.forEach((item, i) => {
          revealHint(i, true);
          revealUnrevealedRow(item, i, false, false);
          hideRowBtns(i);
        });

        hideEl('fa-guess-panel');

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
            ? tr('top10_completed_title', 'COMPLETED')
            : isPartial
              ? tr('top10_solid_effort_title', 'SOLID EFFORT!')
              : tr('top10_game_over_title', 'GAME OVER'),
          message: result.won
            ? tr('top10_already_completed_msg', 'You have already completed this puzzle.')
            : tr(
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
      },
    });
    const saveCurrentProgress = persistence.save;
    function checkAlreadyPlayed() {
      return persistence.hydrate();
    }

    function initUI() {
      setText(
        'puzzle-badge',
        isBackInTime
          ? tr('puzzle_badge_past', `PUZZLE #${puzzleNum} — PAST`, { num: puzzleNum })
          : tr('puzzle_badge_current', `PUZZLE #${puzzleNum}`, { num: puzzleNum })
      );
      setText('target-name', activeGameData.name);
      setText('total-rows-counter', getItems().length);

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
        setRowPlayerName(
          playerNameWrap,
          item.player_name || '',
          item.is_var,
          isGuessed ? item.player_id : null,
          isGuessed && item.is_tied_match
        );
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

        const mkActionBtn = (id, cls, iconCls, iconName, aria, onClick, disabled) => {
          const b = mk('button', cls);
          b.type = 'button';
          b.id = id;
          b.title = aria;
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
          hasHints ? `${ICON_CLS} text-correct/50` : ICON_CLS,
          hasHints ? 'check_circle' : 'lightbulb',
          hintAria,
          () => revealHint(i),
          hasHints
        );
        hintBtn.setAttribute('aria-label', hintAria);
        actionsDiv.appendChild(hintBtn);
        const revealBtn = mkActionBtn(
          `reveal-btn-${i}`,
          `${HINT_BTN_BASE} border-white/15 bg-white/5 text-on-surface-variant hover:bg-white/10 hover:text-white hover:border-white/25`,
          ICON_CLS,
          'visibility',
          revealAria,
          () => revealPlayerRow(i)
        );
        revealBtn.setAttribute('aria-label', revealAria);
        actionsDiv.appendChild(revealBtn);
        actionsTd.appendChild(actionsDiv);

        const outcomeDiv = mk(
          'div',
          `flex items-center justify-center ${outcomeStatus ? '' : 'hidden'}`
        );
        outcomeDiv.id = `row-outcome-${i}`;
        const pnpOwner = isPnp() ? global.FootyPassAndPlay?.getOwner?.(i) : null;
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
        if (isPnp()) {
          const hintRes = kit.consumePassAndPlayHint?.();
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
          btn.innerHTML = `<span class="${ICON_CLS} text-correct/50" aria-hidden="true">check_circle</span>`;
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
        const lang =
          (typeof FootyUI !== 'undefined' && FootyUI.getLocale?.()) ||
          (typeof FootyI18n !== 'undefined' && FootyI18n.getLang?.()) ||
          'en';
        const hintToastMsg = tr('toast_hint_revealed', 'Hint revealed! 💡');
        FootyUI.toast(hintToastMsg, 'info', { silentAnnounce: true });
        const parts = item && config.getHintAnnouncementParts?.(item, lang === 'es');
        if (Array.isArray(parts)) FootyUI.announceHint(parts);
        if (!isPnp()) {
          const hintCtx = Array.isArray(parts) ? parts.filter(Boolean).join(' · ') : '';
          recordTimelineStep({
            action: 'hint',
            outcome: 'revealed',
            label: tr('top10_tl_row_hint', `Row #${index + 1} hint`, { num: index + 1 }),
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
        title: tr('top10_reveal_player_title', 'REVEAL PLAYER?'),
        message: tr('top10_reveal_player_msg', 'Are you sure you want to reveal this player?'),
        confirmText: tr('top10_reveal_player_confirm', 'REVEAL'),
        cancelText: tr('top10_reveal_player_cancel', 'CANCEL'),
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
          if (isPnp()) {
            const boardExhausted = guessedPlayers.size >= getItems().length;
            const pnpRes = kit.onReveal?.({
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
            label: item.player_name || tr('top10_tl_row', `Row #${index + 1}`, { num: index + 1 }),
            context: tr('top10_tl_revealed_row', `Revealed row #${index + 1}`, { num: index + 1 }),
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
      const pnpMode = isPnp();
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

      if (!matched && typeof config.resolveUnsolvedBoardMatch === 'function') {
        matched = await config.resolveUnsolvedBoardMatch(
          raw,
          normRaw,
          items,
          guessedPlayers,
          allPlayersPool
        );
      }
      if (!matched) {
        const fallbackLookup = async () =>
          allPlayersPool.find(
            (p) => FootyUI.isPlayerMatch(p, raw) || FootyUI.normalizeStr(p.Name) === normRaw
          ) ||
          (await dropdown?.resolveMatch?.(raw)) ||
          dropdown?.getTopMatch?.(raw) ||
          null;
        if (typeof FootyUI.resolveBoardAwarePlayer === 'function') {
          const unsolvedItems = items.filter(
            (item, idx) => !guessedPlayers.has(getItemKey(item, idx))
          );
          const extraTargets =
            config.getExtraTargets?.({
              activeGameData,
              guessedPlayers,
              bonusTiedPlayers,
              getPlayerId,
            }) || [];
          const solvedItems = items.filter((item, idx) =>
            guessedPlayers.has(getItemKey(item, idx))
          );
          matched = await FootyUI.resolveBoardAwarePlayer({
            rawGuess: raw,
            selected: matched,
            targets: [...unsolvedItems, ...extraTargets],
            secondaryTargets: solvedItems,
            pools: [allPlayersPool],
            fallback: fallbackLookup,
          });
        } else {
          matched = await fallbackLookup();
        }
      }
      if (!matched) {
        FootyUI.reportCatalogError(dropdown, { entity: 'players', errorEl: errEl });
        return;
      }
      errEl.classList.add('hidden');

      input.value = '';
      $('autocomplete-list').classList.add('hidden');
      dropdown.clearSelection();

      const matchRes = matchGuessFn(matched, items, guessedPlayers, wrongGuesses) || {};
      const matchedIndices = Array.isArray(matchRes.matchedIndices) ? matchRes.matchedIndices : [];

      const puzzleTarget = activeGameData?.name || '';

      if (matchRes.alreadyCorrect || matchRes.alreadyWrong) {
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
          tr('toast_already_guessed', `"${matched.Name}" was already guessed!`, {
            name: matched.Name,
          }),
          'error'
        );
        return;
      }

      let found = false;
      let tiedRes = null;
      const newlySolvedIndices = [];
      if (matchRes.tiedMatch && !matchedIndices.length && config.applyTied) {
        tiedRes = config.applyTied({
          tiedMatch: matchRes.tiedMatch,
          matched,
          items,
          guessedPlayers,
          bonusTiedPlayers,
          activeGameData,
          getItemKey,
          getPlayerId,
        });
        if (tiedRes?.kind === 'slot') {
          syncScore();
          renderTable();
          const newRow = $(`row-${tiedRes.slotIdx}`);
          if (newRow) flashReveal(newRow, 2000);
          newlySolvedIndices.push(tiedRes.slotIdx);
          found = true;
        } else if (tiedRes?.kind === 'bonus') {
          found = true;
        }
      }
      matchedIndices.forEach((idx) => {
        const item = items[idx];
        if (!item) return;
        const itemKey = getItemKey(item, idx);
        if (!guessedPlayers.has(itemKey)) {
          guessedPlayers.add(itemKey);
          revealRow(idx, item.player_name, false, true);
          score++;
          newlySolvedIndices.push(idx);
          found = true;
        }
      });

      if (found) {
        const isBonus = tiedRes?.kind === 'bonus';
        const guessLabel = tiedRes ? tiedRes.name : matched.Name;
        const tiedFb = tiedRes?.feedback || null;
        const stepNum = isBonus
          ? items.length
          : newlySolvedIndices.length
            ? newlySolvedIndices[0] + 1
            : score;
        FootyUI.trackGuess({
          guess: guessLabel,
          isCorrect: true,
          step: stepNum,
          target: puzzleTarget,
          lives: livesCtrl.get(),
          score: score,
          maxScore: items.length,
        });
        $('score-counter').textContent = score;
        if (pnpMode) {
          if (isBonus) FootyUI.toast(tiedFb.message, 'success');
          else {
            kit.onGuessResult?.({
              isCorrect: true,
              points: newlySolvedIndices.length,
              slotIds: newlySolvedIndices,
              guessName: guessLabel,
              boardExhausted: guessedPlayers.size >= items.length,
            });
          }
          return;
        }
        FootyUI.showFeedback({
          isCorrect: true,
          title: tiedFb ? tiedFb.title : tr('top10_correct_title', 'CORRECT!'),
          message: tiedFb
            ? tiedFb.message
            : tr('top10_correct_msg', `${matched.Name} is on the list!`, {
                name: matched.Name,
              }),
        });
        const rankLabel = newlySolvedIndices.length
          ? newlySolvedIndices.map((idx) => `#${idx + 1}`).join(', ')
          : `#${score}`;
        recordTimelineStep({
          action: 'guess',
          outcome: 'correct',
          label: guessLabel,
          context: tiedFb
            ? tiedFb.context
            : tr('top10_tl_rank_progress', `Rank ${rankLabel} (${score}/${items.length})`, {
                rank: rankLabel,
                score,
                total: items.length,
              }),
          livesLeft: livesCtrl.get(),
          clueNum: stepNum,
          totalClues: items.length,
        });
        if (!isBonus) checkWinLoss();
        saveCurrentProgress();
      } else {
        wrongGuesses.add(matched);
        FootyUI.shakeElement?.('fa-guess-panel');
        const wrongMsg = tr(
          'top10_incorrect_msg',
          `${matched.Name} is not on the list. Lost 1 life.`,
          {
            name: matched.Name,
          }
        );
        if (pnpMode) {
          FootyUI.toast(wrongMsg, 'error');
          kit.onGuessResult?.({
            isCorrect: false,
            guessName: matched.Name,
          });
          return;
        }
        const pid = matched?.player_id ?? null;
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
          context: tr(
            'top10_tl_not_in_top',
            `Not in top ${items.length} (${score}/${items.length})`,
            {
              score,
              total: items.length,
            }
          ),
          livesLeft: remainingLives,
          clueNum: score,
          totalClues: items.length,
        });
        if (varLifecycle) {
          varLifecycle.handleLifeLoss({
            livesCtrl,
            guessName: matched.Name,
            player_id: pid,
            onEndGame: () => endGame(false),
            delayMs: 5800,
          });
        } else {
          livesCtrl.lose();
        }
        if (!(livesCtrl.isDead ? livesCtrl.isDead() : livesCtrl.get() <= 0)) saveCurrentProgress();
        const varContext = config.buildVarContext?.(matched.Name, activeGameData) || '';
        const varPayload = config.buildVarPayload?.(matched.Name, activeGameData);
        FootyUI.showFeedback({
          ...(varPayload && typeof varPayload === 'object' ? varPayload : {}),
          isCorrect: false,
          title: tr('top10_incorrect_title', 'INCORRECT!'),
          message: wrongMsg,
          guess: matched.Name,
          player_id: pid,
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
      if (globalThis.FootyEngineKit?.isPassAndPlayActive?.()) return false;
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
        let items = getItems().filter((item) => !samePlayer(item, newRecPid, normNewName));
        setItems(items);

        // Insert in sorted position descending by metric (fee or goals) and trim overflow
        const { insertedIndex, droppedItem, maxListLength } = insertAndTrim(
          items,
          newRecord,
          sortValue
        );

        // Add newly inserted player to guessed set and compute solved-only score
        guessedPlayers.add(getItemKey(newRecord, insertedIndex));
        syncScore();

        // Re-render the table with the new lineup
        renderTable();

        // Scroll & reveal newly inserted row
        const newRow = $(`row-${insertedIndex}`);
        if (newRow) {
          flashReveal(newRow, 2500);
          FootyUI.scrollToElement(newRow, { block: 'center' });
        }

        const droppedText = droppedItem
          ? tr(
              'top10_var_dropped_suffix',
              ` (${droppedItem.player_name} moved off top ${maxListLength})`,
              { dropped: droppedItem.player_name, max: maxListLength }
            )
          : '';
        const toastMsg =
          tr(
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
          context: tr('top10_tl_var_approved', `VAR approved · Rank #${insertedIndex + 1}`, {
            rank: insertedIndex + 1,
          }),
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

    function flashReveal(el, ms) {
      el.classList.add('fa-reveal-slot', 'fa-reveal-glow');
      setTimeout(() => el.classList.remove('fa-reveal-slot', 'fa-reveal-glow'), ms);
    }

    function revealRow(index, name, isManual, isNew) {
      const row = $(`row-${index}`);
      if (!row) return;
      const textEl = row.querySelector('.player-name');
      const redactEl = row.querySelector('.redacted-box');
      const item = getItems()[index];

      setRowPlayerName(
        textEl,
        name,
        item && item.is_var,
        item && item.player_id,
        item && item.is_tied_match
      );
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

      setOutcomeBadge(index, isManual ? 'revealed' : 'solved');

      if (isManual) {
        textEl.classList.add('text-error/80');
        row.classList.add('bg-error/5');
      } else {
        row.classList.add('bg-correct/10');
        if (isNew) flashReveal(row, 2000);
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
          setOutcomeBadge(i, 'missed');
        } else if (outcomeEl && !outcomeEl.innerHTML.trim()) {
          setOutcomeBadge(i, manuallyRevealed.has(itemKey) ? 'revealed' : 'solved');
        }
        hideRowBtns(i);
      });

      hideEl('fa-guess-panel');

      if (isPnp()) {
        kit.onMatchEnd?.({ reason: 'board_complete' });
        return;
      }

      const total = items.length;
      const isFullWin = score >= total;
      const isPartial = !isFullWin && score > 0;
      const outcome = isFullWin ? 'win' : isPartial ? 'partial' : 'loss';

      if (!isFullWin && guessHistory.length === 0) {
        recordTimelineStep({
          action: 'reveal',
          outcome: 'revealed',
          label: tr('top10_tl_gave_up', 'Gave up'),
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
          guessedPlayers: Array.from(guessedPlayers),
        }
      );

      setText('modal-best', stats.bestStreak);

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
      allPlayersPool = buildPool();

      ({ storage, wrongGuesses, livesCtrl, modal } = kit.createStandardUI({
        gameId: GAME_ID,
        accentColor: ACCENT_HEX,
        wrongGuesses: true,
        lives: {
          initial: INITIAL_LIVES,
          isGameOver: () => gameOver,
          onDead: () => {
            if ((!varLifecycle || !varLifecycle.isAutoDeadSuppressed()) && !gameOver) {
              endGame(false);
            }
          },
        },
      }));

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

      initUI();
      renderTable();
      checkAlreadyPlayed();

      // Real-time Cloud Synchronization of Community VAR Overrides
      if (FootyUI.syncPuzzleOverrides) {
        const bootPuzzleId = puzzleId;
        FootyUI.syncPuzzleOverrides(GAME_ID, bootPuzzleId, (overrides) => {
          const pnpActive = isPnp();
          if (puzzleId !== bootPuzzleId || pnpActive || gameOver) return;
          let changed = false;
          let evictedGuessed = false;
          const items = getItems();
          overrides.forEach((ov) => {
            const playerName = ov.player_name;
            if (!playerName) return;
            const ovPid = getPlayerId(ov);
            const normOvName = FootyUI.normalizeStr(playerName);
            if (items.some((item) => samePlayer(item, ovPid, normOvName))) return;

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
            syncScore();
            dropdown.setData(allPlayersPool);
            renderTable();
            if (evictedGuessed) {
              saveCurrentProgress();
            }
          }
        });
      }

      kit.bindPassAndPlay?.({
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
            hideEl(`row-actions-${i}`);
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
        },
      });

      $('submit-btn').addEventListener('click', submitGuess);
      kit.bindGuessEnter({ mode: 'submit-when-hidden', onSubmit: submitGuess });
      FootyUI?.FootyShortcuts?.registerModeShortcuts?.({
        onHint: () => {
          if (gameOver) return false;
          const isHintBtnAvailable = (btn) =>
            Boolean(
              btn &&
              !btn.disabled &&
              !btn.classList?.contains('hidden') &&
              btn.style?.display !== 'none' &&
              btn.parentElement?.style?.display !== 'none' &&
              !btn.parentElement?.classList?.contains('hidden')
            );
          const active = document.activeElement;
          if (
            active &&
            typeof active.id === 'string' &&
            active.id.startsWith('hint-btn-') &&
            isHintBtnAvailable(active)
          ) {
            active.click();
            return true;
          }
          const nextBtn = Array.from(document.querySelectorAll('button[id^="hint-btn-"]')).find(
            isHintBtnAvailable
          );
          if (!nextBtn) return false;
          nextBtn.click();
          return true;
        },
      });
      kit.bindGiveUpButton({
        gameId: GAME_ID,
        storage,
        isBackInTime,
        getScore: () => score,
        getHintAction: () => {
          const items = getItems();
          const idx = items.findIndex((item, i) => {
            const k = getItemKey(item, i);
            return !guessedPlayers.has(k) && !revealedHints.has(k);
          });
          return idx >= 0 ? () => revealHint(idx) : null;
        },
        isGameOver: () => gameOver,
        onConfirm: () => {
          FootyUI.trackGiveUp({
            step: 1,
            target: (activeGameData && activeGameData.name) || '',
            score,
            maxScore: getItems().length,
            lives: livesCtrl.get(),
          });
          endGame(false);
        },
      });
    };
    kit.onReady(onDomReady);

    const instance = {
      getState: () => ({
        score,
        gameOver,
        guessedPlayers: Array.from(guessedPlayers),
        bonusTiedPlayers: Array.from(bonusTiedPlayers),
        manuallyRevealed: Array.from(manuallyRevealed),
        revealedHints: Array.from(revealedHints),
        lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
      }),
      getControls: () => ({ livesCtrl, dropdown, modal, storage, wrongGuesses }),
      onGuessResult: (payload) => kit.onGuessResult?.(payload) || null,
      onTurnAdvance: () => kit.onTurnAdvance?.() || null,
      onMatchEnd: (info) => kit.onMatchEnd?.(info),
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
