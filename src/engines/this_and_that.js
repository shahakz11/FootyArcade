const tr = (key, fallback, vars) => {
  if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.tr === 'function') {
    return FootyI18n.tr(key, fallback, vars);
  }
  if (!vars || typeof fallback !== 'string') return fallback;
  return fallback.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
};

const GAME_ID = 'this_and_that';
const ACCENT_HEX = '#c084fc';
const INITIAL_LIVES = 5;

// Injected variables fallback
FootyUI.bootGamePermalink(
  {
    gameId: GAME_ID,
    embeddedData:
      typeof DAILY_THISANDTHAT_GAME !== 'undefined'
        ? DAILY_THISANDTHAT_GAME
        : {
            category: 'club_club',
            statement_a: 'Played for Barcelona',
            statement_b: 'Played for Real Madrid',
            statement_a_es: 'Jugó en el Barcelona',
            statement_b_es: 'Jugó en el Real Madrid',
            statement_a_pt: 'Jogou pelo Barcelona',
            statement_b_pt: 'Jogou pelo Real Madrid',
            total_answers: 6,
            answer_names: [
              'Ronaldo',
              'Luis Figo',
              'Michael Laudrup',
              'Luis Enrique',
              'Javier Saviola',
              "Samuel Eto'o",
            ],
            answer_details: [],
          },
  },
  ({
    gameData: initialPuzzleData,
    puzzleNum: initialPuzzleNum,
    puzzleId: initialPuzzleId,
    isBackInTime,
    dayOffset,
    maxBackDays = 7,
  }) => {
    let puzzleData = initialPuzzleData;
    let puzzleNum = initialPuzzleNum;
    let puzzleId = initialPuzzleId;
    window.PUZZLE_NUMBER = puzzleNum;
    window.PUZZLE_ID = puzzleId;

    // Game State
    let livesCtrl;
    let wrongGuessesCtrl;
    let dropdown;
    let modal;
    let storage;
    let gameOver = false;
    const varLifecycle =
      typeof FootyUI !== 'undefined' && typeof FootyUI.createVarLifecycleController === 'function'
        ? FootyUI.createVarLifecycleController({
            isGameOver: () => gameOver,
            getLivesCtrl: () => livesCtrl,
            onEndGame: () => endGame(false),
            onPendingLossStart: () => persistence.savePendingLoss(),
            onPendingLossClear: () => persistence.clearPendingLoss(),
          })
        : null;
    let gameSurrendered = false;
    let guessedPlayers = new Set();
    let revealedHints = new Set();
    let manuallyRevealed = new Set();
    let score = 0;
    let totalAnswers = 0;
    let validAnswerNames = [];
    let validPlayerIds = [];
    let validNormMap = {};
    let validIdMap = {};

    // Canonical mapping for normalization
    function norm(s) {
      return FootyUI.normalizeStr(s || '');
    }

    function normalizePid(pid) {
      if (pid === undefined || pid === null) return null;
      const s = String(pid).trim();
      return s !== '' ? s : null;
    }

    function getAnswerSlotKey(idx) {
      const pid =
        idx >= 0 && idx < validPlayerIds.length ? normalizePid(validPlayerIds[idx]) : null;
      if (pid !== null) return pid;
      return norm(validAnswerNames[idx] || '');
    }

    function isBoardExhausted() {
      return score + manuallyRevealed.size >= totalAnswers;
    }

    // Autocomplete with ALL_PLAYERS + any answer players
    const allPlayersList = (typeof ALL_PLAYERS !== 'undefined' ? ALL_PLAYERS : []).slice();
    const playerIdsSet = new Set(
      allPlayersList
        .filter((p) => p && p.player_id != null && String(p.player_id).trim() !== '')
        .map((p) => String(p.player_id).trim())
    );
    const playerNamesSet = new Set(allPlayersList.map((p) => norm(p.Name)));

    function rebuildPuzzleIndex() {
      totalAnswers =
        puzzleData.total_answers || (puzzleData.answer_names ? puzzleData.answer_names.length : 0);
      validAnswerNames = (puzzleData.answer_names || []).slice();
      validPlayerIds = validAnswerNames.map((name, idx) => {
        if (
          Array.isArray(puzzleData.valid_player_ids) &&
          idx < puzzleData.valid_player_ids.length
        ) {
          const raw = puzzleData.valid_player_ids[idx];
          if (raw !== undefined && raw !== null && String(raw).trim() !== '') return raw;
        }
        const det = Array.isArray(puzzleData.answer_details)
          ? puzzleData.answer_details[idx]
          : null;
        if (
          det &&
          det.player_id !== undefined &&
          det.player_id !== null &&
          String(det.player_id).trim() !== ''
        ) {
          return det.player_id;
        }
        return null;
      });
      validNormMap = {};
      validIdMap = {};
      validAnswerNames.forEach((name, idx) => {
        const pid = normalizePid(validPlayerIds[idx]);
        validNormMap[norm(name)] = { name, index: idx, player_id: validPlayerIds[idx] };
        if (pid !== null) {
          validIdMap[pid] = { name, index: idx, player_id: validPlayerIds[idx] };
        }
        const alreadyPresent =
          pid !== null ? playerIdsSet.has(pid) : playerNamesSet.has(norm(name));
        if (!alreadyPresent) {
          if (pid !== null) playerIdsSet.add(pid);
          playerNamesSet.add(norm(name));
          const details =
            (puzzleData.answer_details || []).find((d) => norm(d.name) === norm(name)) || {};
          const entry = {
            Name: name,
            Nationality: details.nationality || '',
            Position: details.position || 'Forward',
          };
          if (pid !== null) entry.player_id = validPlayerIds[idx];
          allPlayersList.push(entry);
        }
      });
    }

    rebuildPuzzleIndex();

    function isSoloInitialPuzzle() {
      return (
        Boolean(initialPuzzleData) &&
        puzzleId === initialPuzzleId &&
        !FootyEngineKit.isPassAndPlayActive()
      );
    }

    function mirrorOverrideAppendToInitial(targetIndex, playerName, storedPid) {
      if (!isSoloInitialPuzzle()) return;
      if (!Array.isArray(initialPuzzleData.answer_names)) {
        initialPuzzleData.answer_names = [];
      }
      if (initialPuzzleData.answer_names.length <= targetIndex) {
        initialPuzzleData.answer_names.push(playerName);
      }
      initialPuzzleData.total_answers = initialPuzzleData.answer_names.length;
      if (storedPid !== null || Array.isArray(initialPuzzleData.valid_player_ids)) {
        if (!Array.isArray(initialPuzzleData.valid_player_ids)) {
          initialPuzzleData.valid_player_ids = validPlayerIds.slice(0, targetIndex);
        }
        while (initialPuzzleData.valid_player_ids.length < targetIndex) {
          initialPuzzleData.valid_player_ids.push(null);
        }
        initialPuzzleData.valid_player_ids[targetIndex] = storedPid;
      }
    }

    function mirrorOverrideBackfillToInitial(existingIdx, pid) {
      if (!isSoloInitialPuzzle() || existingIdx < 0) return;
      if (!Array.isArray(initialPuzzleData.valid_player_ids)) {
        initialPuzzleData.valid_player_ids = validPlayerIds.slice();
      }
      while (initialPuzzleData.valid_player_ids.length <= existingIdx) {
        initialPuzzleData.valid_player_ids.push(null);
      }
      if (normalizePid(initialPuzzleData.valid_player_ids[existingIdx]) === null) {
        initialPuzzleData.valid_player_ids[existingIdx] = pid;
      }
    }

    const persistence = FootyEngineKit.createPersistenceLifecycle({
      storage: () => storage,
      gameId: GAME_ID,
      puzzleNum: () => puzzleNum,
      isBackInTime: () => isBackInTime,
      maxBackDays: () => maxBackDays,
      isGameOver: () => gameOver,
      varLifecycle: () => varLifecycle,
      onPendingLoss: () => endGame(false),
      catchErrors: true,
      buildState: () => ({
        score,
        guessed: Array.from(guessedPlayers),
        revealedHints: Array.from(revealedHints),
        manuallyRevealed: Array.from(manuallyRevealed),
        validAnswerNames: validAnswerNames.slice(),
        validPlayerIds: validPlayerIds.slice(),
        totalAnswers,
        lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
        wrongGuesses: wrongGuessesCtrl ? wrongGuessesCtrl.getGuesses() : [],
      }),
      validateInProgress: (state) => Boolean(state && !state.gameOver),
      onRestoreInProgress: (state) => {
        if (
          Array.isArray(state.validAnswerNames) &&
          state.validAnswerNames.length > validAnswerNames.length
        ) {
          const grid = document.getElementById('answers-grid');
          for (let i = validAnswerNames.length; i < state.validAnswerNames.length; i++) {
            const newName = state.validAnswerNames[i];
            const restoredPid =
              Array.isArray(state.validPlayerIds) && i < state.validPlayerIds.length
                ? state.validPlayerIds[i]
                : null;
            const normRestoredPid = normalizePid(restoredPid);
            validAnswerNames.push(newName);
            validPlayerIds.push(normRestoredPid !== null ? restoredPid : null);
            validNormMap[norm(newName)] = {
              name: newName,
              index: i,
              player_id: normRestoredPid !== null ? restoredPid : null,
            };
            if (normRestoredPid !== null) {
              validIdMap[normRestoredPid] = { name: newName, index: i, player_id: restoredPid };
            }
            if (grid) grid.appendChild(createAnswerCard(i));
          }
          totalAnswers = validAnswerNames.length;
          const totEl = document.getElementById('total-count');
          if (totEl) totEl.textContent = totalAnswers;
        }

        if (state.lives !== undefined && livesCtrl) {
          livesCtrl.set(state.lives);
        }
        if (Array.isArray(state.wrongGuesses) && wrongGuessesCtrl) {
          wrongGuessesCtrl.restore(state.wrongGuesses);
        }
        if (Array.isArray(state.revealedHints)) {
          state.revealedHints.forEach((idx) => {
            window.revealCardHint(idx, true);
          });
        }
        if (Array.isArray(state.manuallyRevealed)) {
          state.manuallyRevealed.forEach((idx) => {
            manuallyRevealed.add(idx);
            const name = validAnswerNames[idx];
            if (name) {
              revealPlayerCard(idx, name, false);
            }
          });
        }
        if (Array.isArray(state.guessed)) {
          state.guessed.forEach((entry) => {
            const rawKey = String(entry ?? '').trim();
            if (!rawKey) return;
            if (rawKey in validIdMap) {
              const match = validIdMap[rawKey];
              revealPlayerCard(match.index, match.name, true);
              guessedPlayers.add(rawKey);
            } else if (rawKey in validNormMap) {
              const match = validNormMap[rawKey];
              revealPlayerCard(match.index, match.name, true);
              guessedPlayers.add(getAnswerSlotKey(match.index));
            }
          });
        }
        score = typeof state.score === 'number' ? state.score : guessedPlayers.size;
        const foundEl = document.getElementById('found-count');
        if (foundEl) foundEl.textContent = score;
        const livesEl = document.getElementById('lives-counter');
        if (livesEl && livesCtrl) livesEl.textContent = livesCtrl.get();
      },
      getCompletedSnapshotKey: (leagueScope, pNum, isBit) =>
        `footy_v2_${GAME_ID}${leagueScope}_completed_${pNum}${isBit ? '_bit' : ''}`,
      onAlreadyPlayed: (result, { isRestore, stats, bitLinks, completedSnapshot: saved }) => {
        gameOver = true;

        if (saved) {
          if (
            Array.isArray(saved.validAnswerNames) &&
            saved.validAnswerNames.length > validAnswerNames.length
          ) {
            const grid = document.getElementById('answers-grid');
            for (let i = validAnswerNames.length; i < saved.validAnswerNames.length; i++) {
              const newName = saved.validAnswerNames[i];
              const restoredPid =
                Array.isArray(saved.validPlayerIds) && i < saved.validPlayerIds.length
                  ? saved.validPlayerIds[i]
                  : null;
              const normRestoredPid = normalizePid(restoredPid);
              validAnswerNames.push(newName);
              validPlayerIds.push(normRestoredPid !== null ? restoredPid : null);
              validNormMap[norm(newName)] = {
                name: newName,
                index: i,
                player_id: normRestoredPid !== null ? restoredPid : null,
              };
              if (normRestoredPid !== null) {
                validIdMap[normRestoredPid] = { name: newName, index: i, player_id: restoredPid };
              }
              if (grid) grid.appendChild(createAnswerCard(i));
            }
            totalAnswers = validAnswerNames.length;
            const totEl = document.getElementById('total-count');
            if (totEl) totEl.textContent = totalAnswers;
          }

          if (typeof saved.score === 'number') score = saved.score;
          if (Array.isArray(saved.guessed)) {
            guessedPlayers = new Set();
            saved.guessed.forEach((entry) => {
              const rawKey = String(entry ?? '').trim();
              if (!rawKey) return;
              if (rawKey in validIdMap) {
                guessedPlayers.add(rawKey);
              } else if (rawKey in validNormMap) {
                guessedPlayers.add(getAnswerSlotKey(validNormMap[rawKey].index));
              } else {
                guessedPlayers.add(rawKey);
              }
            });
          }
          if (Array.isArray(saved.revealedHints)) {
            revealedHints = new Set(saved.revealedHints);
          }
          if (typeof saved.lives === 'number' && livesCtrl) {
            livesCtrl.set(saved.lives);
          }
          if (Array.isArray(saved.wrongGuesses) && wrongGuessesCtrl) {
            wrongGuessesCtrl.restore(saved.wrongGuesses);
          }
        } else {
          score = result.score || 0;
        }

        guessedPlayers.forEach((key) => {
          const match = key in validIdMap ? validIdMap[key] : validNormMap[key];
          if (match) {
            revealPlayerCard(match.index, match.name, true);
          }
        });

        validAnswerNames.forEach((name, idx) => {
          const slotKey = getAnswerSlotKey(idx);
          const nVal = norm(name);
          if (!guessedPlayers.has(slotKey) && !guessedPlayers.has(nVal)) {
            revealPlayerCard(idx, name, false);
          }
        });

        const guessPanel = document.getElementById('fa-guess-panel');
        if (guessPanel) guessPanel.style.display = 'none';
        const endgameSummary = document.getElementById('endgame-summary-section');
        if (endgameSummary) {
          endgameSummary.classList.remove('hidden');
          renderEndgameRarityBenchmarks(endgameSummary);
        }
        const addLifeBtn = document.getElementById('add-life-btn');
        if (addLifeBtn) addLifeBtn.classList.add('hidden');
        const giveUpBtn = document.getElementById('give-up-btn');
        if (giveUpBtn) giveUpBtn.classList.add('hidden');
        const giveUpTrigger = document.getElementById('give-up-trigger-btn');
        if (giveUpTrigger) giveUpTrigger.classList.add('hidden');

        document.getElementById('found-count').textContent = score;
        document.getElementById('board-status-text').textContent =
          score >= totalAnswers
            ? tr('tat_all_found', 'All players found!')
            : tr('tat_players_found', `${score} / ${totalAnswers} players found`, {
                score,
                total: totalAnswers,
              });

        const isFullWin = result.won || result.outcome === 'win';
        gameSurrendered = Boolean(
          saved
            ? saved.isSurrender
            : !isFullWin && result.outcome === 'loss' && score >= Math.ceil(totalAnswers / 2)
        );
        const isPartial =
          !isFullWin &&
          !gameSurrendered &&
          (result.outcome === 'partial' ||
            (!result.outcome && score >= Math.ceil(totalAnswers / 2)));
        const outcome = isFullWin ? 'win' : isPartial ? 'partial' : 'loss';

        document.getElementById('modal-best').textContent = stats.bestStreak || 0;

        let modalTitle = tr('tat_already_completed_title', 'PUZZLE ALREADY COMPLETED');
        let modalMsg = tr(
          'tat_already_completed_msg',
          `You already completed this challenge today. Final score: ${score} / ${totalAnswers}.`,
          { score, total: totalAnswers }
        );

        if (isFullWin) {
          modalTitle = tr('tat_win_title', 'MASTERMIND');
          modalMsg = tr(
            'tat_win_msg',
            'Flawless intersection! You identified every qualifying footballer.'
          );
        } else if (isPartial) {
          modalTitle = tr('tat_partial_title', 'SOLID EFFORT!');
          modalMsg = tr(
            'tat_partial_msg',
            `Great knowledge! You uncovered ${score} out of ${totalAnswers} matching players.`,
            { score, total: totalAnswers }
          );
        } else if (gameSurrendered) {
          modalTitle = tr('tat_surrender_title', 'SURRENDERED');
          modalMsg = tr(
            'tat_surrender_msg',
            `Challenge surrendered. You uncovered ${score} out of ${totalAnswers} matching players.`,
            { score, total: totalAnswers }
          );
        }

        modal.show({
          isRestore,
          gameId: GAME_ID,
          puzzleNum: puzzleNum,
          won: isFullWin,
          outcome,
          isPartial,
          title: modalTitle,
          message: modalMsg,
          score,
          maxScore: totalAnswers,
          lives: livesCtrl.get(),
          initialLives: INITIAL_LIVES,
          streak: stats.streak,
          targetName: 'This & That',
          targetType: 'intersection',
          customEmojiGrid: buildThisAndThatEmojiGrid(score, totalAnswers),
          backInTimeLinks: bitLinks,
          ...computeThisAndThatRarity(),
        });
      },
    });

    FootyEngineKit.onReady(() => {
      const ui = FootyEngineKit.createStandardUI({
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
        modal: {
          extraInfoId: 'modal-extra',
          closeOnBackdrop: true,
        },
        dayNavigation: {
          gameId: GAME_ID,
          puzzleNum,
          dayOffset,
          maxBackDays,
          isBackInTime,
        },
      });
      storage = ui.storage;
      wrongGuessesCtrl = ui.wrongGuesses;
      livesCtrl = ui.livesCtrl;
      modal = ui.modal;

      dropdown = new FootyUI.FootyDropdown({
        catalogType: 'players',
        inputId: 'guess-input',
        listId: 'autocomplete-list',
        data: allPlayersList,
        maxResults: 25,
        labelFn: (p) => p.Name,
        isUsedFn: (p) => {
          if (!p) return false;
          const pid = normalizePid(p.player_id);
          if (pid !== null) {
            if (guessedPlayers.has(pid)) return true;
          } else {
            const normName = norm(p.Name || '');
            if (guessedPlayers.has(normName)) return true;
          }
          if (
            wrongGuessesCtrl &&
            typeof wrongGuessesCtrl.has === 'function' &&
            wrongGuessesCtrl.has(p)
          )
            return true;
          if (manuallyRevealed.size > 0) {
            return validAnswerNames.some((ans, idx) => {
              if (!manuallyRevealed.has(idx)) return false;
              const ansPid = normalizePid(validPlayerIds[idx]);
              const ansTarget =
                ansPid !== null ? { Name: ans, player_id: validPlayerIds[idx] } : ans;
              return FootyUI.isPlayerMatch(p, ansTarget);
            });
          }
          return false;
        },
      });

      initUI();
      setupEvents();
      persistence.hydrate();

      // Real-time Cloud Synchronization of Community VAR Overrides
      if (FootyUI.syncPuzzleOverrides) {
        const bootPuzzleId = puzzleId;
        FootyUI.syncPuzzleOverrides(GAME_ID, bootPuzzleId, (overrides) => {
          if (puzzleId !== bootPuzzleId || FootyEngineKit.isPassAndPlayActive()) return;
          const grid = document.getElementById('answers-grid');
          overrides.forEach((ov) => {
            const playerName = ov.player_name;
            if (!playerName) return;
            const nVal = norm(playerName);
            const pid = FootyUI.resolveOverridePlayerId
              ? FootyUI.resolveOverridePlayerId(ov, allPlayersList)
              : normalizePid(ov.player_id);
            const normPid = normalizePid(pid);
            const existing = validNormMap[nVal];
            const exists =
              (normPid !== null && normPid in validIdMap) ||
              (existing &&
                (normPid === null ||
                  normalizePid(existing.player_id) === null ||
                  normalizePid(existing.player_id) === normPid));
            if (!exists) {
              const targetIndex = validAnswerNames.length;
              const storedPid = normPid !== null ? pid : null;
              validAnswerNames.push(playerName);
              validPlayerIds.push(storedPid);
              mirrorOverrideAppendToInitial(targetIndex, playerName, storedPid);
              const entry = { name: playerName, index: targetIndex, player_id: storedPid };
              if (!existing) validNormMap[nVal] = entry;
              if (normPid !== null) validIdMap[normPid] = entry;
              if (!gameOver) {
                totalAnswers = validAnswerNames.length;
                const totalEl = document.getElementById('total-count');
                if (totalEl) totalEl.textContent = totalAnswers;
                if (grid) grid.appendChild(createAnswerCard(targetIndex));
              }
            } else if (normPid !== null && !(normPid in validIdMap) && existing) {
              const existingIdx = existing.index;
              if (normalizePid(validPlayerIds[existingIdx]) === null) {
                validPlayerIds[existingIdx] = pid;
                existing.player_id = pid;
                mirrorOverrideBackfillToInitial(existingIdx, pid);
                validIdMap[normPid] = {
                  name: validAnswerNames[existingIdx],
                  index: existingIdx,
                  player_id: pid,
                };
              }
            }
            FootyUI.upsertOverridePlayer(
              allPlayersList,
              ov,
              normPid !== null ? { Nationality: '', player_id: pid } : { Nationality: '' }
            );
          });
        });
      }

      // Explicitly initialize game suggestions below the fold
      if (typeof FootyUI.initGameSuggestions === 'function') {
        FootyUI.initGameSuggestions({
          containerId: 'fa-game-suggestions',
          currentGame: GAME_ID,
        });
      }
    });

    function createAnswerCard(i) {
      const hintTitle =
        typeof FootyI18n !== 'undefined'
          ? FootyI18n.t('card_hint_title', 'Reveal nationality & position hint')
          : 'Reveal nationality & position hint';
      const hintAria =
        typeof FootyI18n !== 'undefined'
          ? FootyI18n.t('card_hint_aria', { num: i + 1 })
          : `Reveal hint for card #${i + 1}`;
      const revealTitle =
        typeof FootyI18n !== 'undefined'
          ? FootyI18n.t('card_reveal_title', 'Reveal this player')
          : 'Reveal this player';
      const revealAria =
        typeof FootyI18n !== 'undefined'
          ? FootyI18n.t('card_reveal_aria', { num: i + 1 })
          : `Reveal player #${i + 1}`;
      const card = document.createElement('div');
      card.id = `answer-card-${i}`;
      card.className =
        'bg-surface-container border border-white/10 rounded-xl p-3.5 sm:p-4 flex items-center justify-between transition-all duration-300';
      card.innerHTML = `
        <div class="flex items-center gap-3 min-w-0">
            <div id="card-badge-${i}" class="w-8 h-8 shrink-0 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center font-mono text-xs font-bold text-on-surface-variant">
                #${i + 1}
            </div>
            <div class="min-w-0">
                <div id="card-name-${i}" class="font-headline text-base sm:text-lg text-on-surface-variant uppercase italic tracking-wide break-words">
                    ${typeof FootyI18n !== 'undefined' ? FootyI18n.t('this_and_that_locked_player', 'Locked Player') : 'Locked Player'}
                </div>
                <div id="card-meta-${i}" class="text-[11px] font-mono text-on-surface-variant hidden">
                    ...
                </div>
            </div>
        </div>
        <div class="flex items-center gap-2 shrink-0">
            <button id="hint-btn-${i}" onclick="window.revealCardHint(${i})" class="min-w-[44px] min-h-[44px] inline-flex items-center justify-center text-accent hover:bg-accent/10 p-2 rounded-lg transition-colors cursor-pointer" title="${hintTitle}" aria-label="${hintAria}">
                <span class="material-symbols-outlined text-lg" aria-hidden="true">lightbulb</span>
            </button>
            <button id="reveal-btn-${i}" onclick="window.revealPlayerCardManual(${i})" class="min-w-[44px] min-h-[44px] inline-flex items-center justify-center text-accent hover:text-error hover:bg-error/10 p-2 rounded-lg transition-colors cursor-pointer" title="${revealTitle}" aria-label="${revealAria}">
                <span class="material-symbols-outlined text-lg" aria-hidden="true">visibility</span>
            </button>
            <div id="card-status-${i}">
                <span class="material-symbols-outlined text-on-surface-variant text-xl" aria-hidden="true">lock</span>
            </div>
        </div>
    `;
      return card;
    }

    function initUI() {
      // Puzzle number & dates
      const activeLang =
        typeof FootyI18n !== 'undefined' && typeof FootyI18n.getLang === 'function'
          ? FootyI18n.getLang()
          : 'en';
      document.getElementById('puzzle-badge').textContent = isBackInTime
        ? tr('eng_puzzle_past', `PUZZLE #${puzzleNum} — PAST`, { num: puzzleNum })
        : `PUZZLE #${puzzleNum}`;

      // Dual Statements
      const stmtA =
        (activeLang === 'pt' && puzzleData.statement_a_pt) ||
        (activeLang === 'es' && puzzleData.statement_a_es) ||
        puzzleData.statement_a;
      const stmtB =
        (activeLang === 'pt' && puzzleData.statement_b_pt) ||
        (activeLang === 'es' && puzzleData.statement_b_es) ||
        puzzleData.statement_b;

      document.getElementById('statement-a-display').textContent = stmtA;
      document.getElementById('statement-b-display').textContent = stmtB;

      // Counters
      document.getElementById('total-count').textContent = totalAnswers;
      document.getElementById('found-count').textContent = score;

      // Build Answers Board Grid
      const grid = document.getElementById('answers-grid');
      grid.innerHTML = '';

      for (let i = 0; i < totalAnswers; i++) {
        grid.appendChild(createAnswerCard(i));
      }
    }

    window.revealCardHint = function (index, silent = false) {
      if (gameOver || revealedHints.has(index)) return;
      const name = validAnswerNames[index];
      if (!name) return;

      if (!silent && FootyEngineKit.isPassAndPlayActive()) {
        const hintRes = FootyEngineKit.consumePassAndPlayHint();
        if (hintRes && !hintRes.allowed) return;
      }

      revealedHints.add(index);
      const hintBtn = document.getElementById(`hint-btn-${index}`);
      const applyHintHide = () => {
        if (hintBtn) hintBtn.classList.add('hidden');
      };
      if (
        !silent &&
        typeof FootyUI !== 'undefined' &&
        typeof FootyUI.preserveFocusOnRemoval === 'function'
      ) {
        FootyUI.preserveFocusOnRemoval(hintBtn, applyHintHide, {
          container: '#answers-grid',
          itemSelector: 'button[id^="hint-btn-"]',
          fallbackSelectors: ['#guess-input'],
        });
      } else {
        applyHintHide();
      }

      const details =
        (puzzleData.answer_details || []).find((d) => norm(d.name) === norm(name)) || {};
      let nat = details.nationality || '';
      let pos = details.position || '';

      if (!nat || !pos) {
        const found =
          allPlayersList.find((p) => norm(p.Name) === norm(name)) ||
          (typeof FootyUI !== 'undefined' && FootyUI.FootyCatalog
            ? FootyUI.FootyCatalog.findCached('players', name)
            : null);
        if (found) {
          nat = nat || found.Nationality || '';
          pos = pos || found.Position || '';
        }
      }

      const displayNat =
        typeof FootyI18n !== 'undefined' && FootyI18n.translateNationality
          ? FootyI18n.translateNationality(nat)
          : nat;
      const displayPos =
        typeof FootyI18n !== 'undefined' && FootyI18n.translatePosition
          ? FootyI18n.translatePosition(pos)
          : pos;

      const metaEl = document.getElementById(`card-meta-${index}`);
      if (metaEl) {
        metaEl.textContent = `💡 ${displayNat}${displayPos ? ' · ' + displayPos : ''}`;
        metaEl.classList.remove('hidden');
      }

      if (!silent) {
        FootyUI.toast(
          tr('tat_hint_toast', `Hint #${index + 1}: ${displayNat} · ${displayPos}`, {
            num: index + 1,
            nat: displayNat,
            pos: displayPos,
          }),
          'info'
        );
        if (typeof FootyUI.trackHint === 'function') {
          FootyUI.trackHint({
            gameId: GAME_ID,
            puzzleNum,
            step: index + 1,
            target: name,
            lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
            hintType: 'card_hint',
            hintText: name,
          });
        }
        persistence.save();
      }
    };

    window.revealPlayerCardManual = function (index) {
      if (gameOver || manuallyRevealed.has(index)) return;
      const name = validAnswerNames[index];
      if (!name) return;

      FootyUI.confirm({
        title: tr('tat_reveal_title', 'REVEAL PLAYER?'),
        message: tr(
          'tat_reveal_msg',
          'Are you sure you want to reveal this player? It will count as missed.'
        ),
        confirmText: tr('tat_reveal_confirm', 'REVEAL'),
        cancelText: tr('tat_reveal_cancel', 'CANCEL'),
        onConfirm: () => {
          manuallyRevealed.add(index);
          const hintBtn = document.getElementById(`hint-btn-${index}`);
          const revealBtn = document.getElementById(`reveal-btn-${index}`);
          const applyManualReveal = () => {
            if (hintBtn) hintBtn.classList.add('hidden');
            if (revealBtn) revealBtn.classList.add('hidden');
            revealPlayerCard(index, name, false);
          };
          if (
            typeof FootyUI !== 'undefined' &&
            typeof FootyUI.preserveFocusOnRemoval === 'function'
          ) {
            FootyUI.preserveFocusOnRemoval(revealBtn, applyManualReveal, {
              container: '#answers-grid',
              fallbackSelectors: ['#guess-input'],
            });
          } else {
            applyManualReveal();
          }

          const remainingLives = livesCtrl
            ? Math.max(0, livesCtrl.get() - 1)
            : Math.max(0, INITIAL_LIVES - 1);
          if (typeof FootyUI.trackHint === 'function') {
            FootyUI.trackHint({
              gameId: GAME_ID,
              puzzleNum,
              step: index + 1,
              target: name,
              lives: remainingLives,
              hintType: 'manual_reveal',
              hintText: name,
            });
          }

          FootyUI.announceReveal(name, { type: 'player' });
          if (!FootyEngineKit.isPassAndPlayActive()) {
            livesCtrl.lose();
            persistence.save();
            if (!gameOver && isBoardExhausted()) {
              endGame(false);
            }
          } else {
            const boardExhausted = isBoardExhausted();
            const pnpRes = FootyEngineKit.onReveal({
              slotId: index,
              guess: name,
              deductLife: true,
              boardExhausted,
            });
            if (!gameOver && (pnpRes?.ended || boardExhausted)) {
              endGame(false);
            }
          }
        },
      });
    };

    function resetBoardForMatch(newData, meta) {
      if (varLifecycle) varLifecycle.clearPendingLoss({ preserveStorage: true });
      if (newData && typeof newData === 'object') {
        puzzleData = newData;
        if (meta?.puzzleNum != null) puzzleNum = meta.puzzleNum;
        if (meta?.puzzleId != null) puzzleId = meta.puzzleId;
      } else if (meta?.restoreInitial) {
        puzzleData = initialPuzzleData;
        puzzleNum = initialPuzzleNum;
        puzzleId = initialPuzzleId;
      }
      gameOver = false;
      gameSurrendered = false;
      guessedPlayers = new Set();
      revealedHints = new Set();
      manuallyRevealed = new Set();
      score = 0;
      rebuildPuzzleIndex();
      if (wrongGuessesCtrl && typeof wrongGuessesCtrl.clear === 'function') {
        wrongGuessesCtrl.clear();
      } else {
        const wgSec = document.getElementById('wrong-guesses-section');
        const wgBox = document.getElementById('wrong-guesses-container');
        if (wgSec) wgSec.classList.add('hidden');
        if (wgBox) wgBox.textContent = '';
      }
      if (livesCtrl) livesCtrl.set(INITIAL_LIVES);
      const gp = document.getElementById('fa-guess-panel');
      if (gp) gp.style.display = '';
      const sum = document.getElementById('endgame-summary-section');
      if (sum) sum.classList.add('hidden');
      const giveUpBtn = document.getElementById('give-up-btn');
      if (giveUpBtn) giveUpBtn.classList.remove('hidden');
      const giveUpTrigger = document.getElementById('give-up-trigger-btn');
      if (giveUpTrigger) giveUpTrigger.classList.remove('hidden');
      const input = document.getElementById('guess-input');
      if (input) input.value = '';
      if (dropdown && typeof dropdown.clearSelection === 'function') dropdown.clearSelection();
      initUI();
      const statusTxt = document.getElementById('board-status-text');
      if (statusTxt) statusTxt.textContent = '';
    }

    function exitToSolo() {
      puzzleData = initialPuzzleData;
      puzzleNum = initialPuzzleNum;
      puzzleId = initialPuzzleId;
      resetBoardForMatch();
      const addLifeBtn = document.getElementById('add-life-btn');
      if (addLifeBtn) addLifeBtn.classList.remove('hidden');
      persistence.checkPlayed();
      if (!gameOver) persistence.restore();
    }

    function revealAllRemaining() {
      if (varLifecycle) varLifecycle.clearPendingLoss();
      gameOver = true;
      const gp = document.getElementById('fa-guess-panel');
      if (gp) gp.style.display = 'none';
      document.getElementById('add-life-btn')?.classList.add('hidden');
      document.getElementById('give-up-btn')?.classList.add('hidden');
      document.getElementById('give-up-trigger-btn')?.classList.add('hidden');
      validAnswerNames.forEach((name, idx) => {
        const slotKey = getAnswerSlotKey(idx);
        const nVal = norm(name);
        if (!guessedPlayers.has(slotKey) && !guessedPlayers.has(nVal)) {
          revealPlayerCard(idx, name, false);
        }
      });
    }

    function replayReveal(move) {
      if (gameOver || !Array.isArray(validAnswerNames)) return;
      const rawSid =
        Array.isArray(move?.slotIds) && move.slotIds.length > 0 ? move.slotIds[0] : null;
      let targetIdx = rawSid !== null ? Number(rawSid) : -1;
      if (rawSid === null && move?.guessText) {
        const normGuess = norm(move.guessText);
        targetIdx = validAnswerNames.findIndex((n) => norm(n) === normGuess);
      }
      if (!Number.isInteger(targetIdx) || targetIdx < 0 || targetIdx >= validAnswerNames.length) {
        return;
      }
      const name = validAnswerNames[targetIdx];
      if (!name) return;
      const slotKey = getAnswerSlotKey(targetIdx);
      if (
        manuallyRevealed.has(targetIdx) ||
        guessedPlayers.has(slotKey) ||
        guessedPlayers.has(norm(name))
      ) {
        return;
      }
      manuallyRevealed.add(targetIdx);
      const hintBtn = document.getElementById(`hint-btn-${targetIdx}`);
      const revealBtn = document.getElementById(`reveal-btn-${targetIdx}`);
      if (hintBtn) hintBtn.classList.add('hidden');
      if (revealBtn) revealBtn.classList.add('hidden');
      revealPlayerCard(targetIdx, name, false);
    }

    const pnpAdapter = {
      gameId: GAME_ID,
      accentColor: ACCENT_HEX,
      initialLives: INITIAL_LIVES,
      anchorSelector: '#fa-guess-panel',
      getPuzzleNum: () => puzzleNum,
      getMaxBackDays: () => maxBackDays,
      revealAllRemaining,
      replayReveal,
      resetBoardForMatch,
      exitToSolo,
    };

    function setupEvents() {
      document.getElementById('submit-btn').addEventListener('click', submitGuess);
      FootyEngineKit.bindPassAndPlay(() => pnpAdapter);

      // Keyboard shortcut 'h' triggers focused or next available card hint button
      FootyUI?.FootyShortcuts?.registerModeShortcuts?.({
        onHint: () => {
          if (gameOver) return false;
          const active = document.activeElement;
          if (
            active &&
            typeof active.id === 'string' &&
            active.id.startsWith('hint-btn-') &&
            !active.disabled &&
            !active.classList?.contains('hidden')
          ) {
            active.click();
            return true;
          }
          const nextBtn = Array.from(
            document.querySelectorAll('#answers-grid button[id^="hint-btn-"]')
          ).find((btn) => !btn.disabled && !btn.classList.contains('hidden'));
          if (!nextBtn) return false;
          nextBtn.click();
          return true;
        },
      });

      FootyEngineKit.bindGuessEnter({
        mode: 'select-and-submit',
        dropdown: () => dropdown,
        onSubmit: submitGuess,
      });

      // Reopen modal button
      document.getElementById('reopen-modal-btn')?.addEventListener('click', () => {
        const isFullWin = score >= totalAnswers;
        const isPartial = !isFullWin && !gameSurrendered && score >= Math.ceil(totalAnswers / 2);
        const outcome = isFullWin ? 'win' : isPartial ? 'partial' : 'loss';
        showResultModal(isFullWin, outcome, isPartial, gameSurrendered, null, true);
      });

      // Give up button with FootyUI.confirm
      FootyEngineKit.bindGiveUpButton({
        isGameOver: () => gameOver,
        messageKey: 'top10_give_up_msg',
        onConfirm: () => {
          if (typeof FootyUI.trackGiveUp === 'function') {
            FootyUI.trackGiveUp({
              step: 1,
              score,
              maxScore: totalAnswers,
              lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
              target: 'This & That',
            });
          }
          endGame(false, true);
        },
      });
    }

    function handleVarApproved(playerOrName, res) {
      const tr = (k, fb, v) =>
        typeof FootyI18n !== 'undefined' && typeof FootyI18n.tr === 'function'
          ? FootyI18n.tr(k, fb, v)
          : fb;
      if (typeof FootyEngineKit !== 'undefined' && FootyEngineKit.isPassAndPlayActive()) {
        return false;
      }
      const applyApproval = () => {
        if (!res || typeof res !== 'object' || res.accepted === false) return false;
        const reason = String(res.reason || '').trim();
        const reasonEn = String(res.reason_en || '').trim();
        const canonicalReason = reasonEn || reason;
        const genericDefaults = [
          'Appeal accepted after VAR review!',
          '¡Apelación aceptada tras la revisión del VAR!',
          'Recurso aceito após revisão do VAR!',
        ];
        const stmtAEv = String(res.statement_a_evidence || '').trim();
        const stmtBEv = String(res.statement_b_evidence || '').trim();
        if (
          !canonicalReason ||
          canonicalReason.length < 12 ||
          genericDefaults.includes(canonicalReason) ||
          genericDefaults.includes(reason) ||
          stmtAEv.length < 8 ||
          stmtBEv.length < 8
        ) {
          return false;
        }

        const playerName =
          playerOrName && typeof playerOrName === 'object'
            ? playerOrName.Name || playerOrName.name || ''
            : String(playerOrName || '');
        const nVal = norm(playerName);
        const normPidFn =
          typeof normalizePid === 'function'
            ? normalizePid
            : (v) =>
                v !== undefined && v !== null && String(v).trim() !== '' ? String(v).trim() : null;
        const playersPool =
          typeof allPlayersList !== 'undefined' && Array.isArray(allPlayersList)
            ? allPlayersList
            : [];
        const catalogMatch =
          playersPool.find((p) => norm(p && p.Name) === nVal) ||
          (typeof FootyUI !== 'undefined' &&
          FootyUI.FootyCatalog &&
          typeof FootyUI.FootyCatalog.findCached === 'function'
            ? FootyUI.FootyCatalog.findCached('players', playerName)
            : null);
        const rawPid =
          playerOrName &&
          typeof playerOrName === 'object' &&
          normPidFn(playerOrName.player_id) !== null
            ? playerOrName.player_id
            : normPidFn(res.player_id) !== null
              ? res.player_id
              : catalogMatch && normPidFn(catalogMatch.player_id) !== null
                ? catalogMatch.player_id
                : null;
        const pid = normPidFn(rawPid);
        const idMap = typeof validIdMap !== 'undefined' && validIdMap ? validIdMap : null;
        const idList =
          typeof validPlayerIds !== 'undefined' && Array.isArray(validPlayerIds)
            ? validPlayerIds
            : null;

        livesCtrl.add(1, 'var');
        if (wrongGuessesCtrl && typeof wrongGuessesCtrl.delete === 'function') {
          wrongGuessesCtrl.delete(playerOrName);
        }

        let targetIndex;
        const existingNorm = nVal in validNormMap ? validNormMap[nVal] : null;
        const existingNormPid = existingNorm ? normPidFn(existingNorm.player_id) : null;
        if (pid !== null && idMap && pid in idMap) {
          targetIndex = idMap[pid].index;
        } else if (
          existingNorm &&
          (pid === null || existingNormPid === null || existingNormPid === pid)
        ) {
          targetIndex = existingNorm.index;
          if (pid !== null && idList && normPidFn(idList[targetIndex]) === null) {
            idList[targetIndex] = rawPid;
            existingNorm.player_id = rawPid;
            if (typeof mirrorOverrideBackfillToInitial === 'function') {
              mirrorOverrideBackfillToInitial(targetIndex, rawPid);
            }
            if (idMap) {
              idMap[pid] = {
                name: validAnswerNames[targetIndex],
                index: targetIndex,
                player_id: rawPid,
              };
            }
          }
        } else {
          // VAR challenge accepted adds a new card slot (does not replace existing answer)
          targetIndex = validAnswerNames.length;
          validAnswerNames.push(playerName);
          const storedPid = pid !== null ? rawPid : null;
          if (idList) {
            idList.push(storedPid);
          }
          if (typeof mirrorOverrideAppendToInitial === 'function') {
            mirrorOverrideAppendToInitial(targetIndex, playerName, storedPid);
          }
          const newEntry = {
            name: playerName,
            index: targetIndex,
            player_id: storedPid,
          };
          if (!existingNorm) {
            validNormMap[nVal] = newEntry;
          }
          if (pid !== null && idMap) {
            idMap[pid] = newEntry;
          }
          totalAnswers = validAnswerNames.length;
          document.getElementById('total-count').textContent = totalAnswers;

          const grid = document.getElementById('answers-grid');
          grid.appendChild(createAnswerCard(targetIndex));
        }

        const slotKey =
          typeof getAnswerSlotKey === 'function' ? getAnswerSlotKey(targetIndex) : pid || nVal;
        const isNewGuess = !guessedPlayers.has(slotKey);
        guessedPlayers.add(slotKey);
        if (typeof manuallyRevealed !== 'undefined' && manuallyRevealed) {
          manuallyRevealed.delete(targetIndex);
        }

        revealPlayerCard(targetIndex, playerName, true, null, { isNew: true });
        if (isNewGuess) {
          score++;
          document.getElementById('found-count').textContent = score;
        }

        FootyUI.toast(
          tr('tat_var_approved', `VAR Approved! ${playerName} matches both statements.`, {
            name: playerName,
          }),
          'success'
        );
        persistence.save();

        const boardExhausted =
          typeof isBoardExhausted === 'function'
            ? isBoardExhausted()
            : score +
                (typeof manuallyRevealed !== 'undefined' && manuallyRevealed
                  ? manuallyRevealed.size
                  : 0) >=
              totalAnswers;
        if (boardExhausted) {
          endGame(score >= totalAnswers);
        }
        return true;
      };

      if (
        typeof varLifecycle !== 'undefined' &&
        varLifecycle &&
        typeof varLifecycle.guardApproval === 'function'
      ) {
        return varLifecycle.guardApproval({
          isGameOver: () => typeof gameOver !== 'undefined' && Boolean(gameOver),
          res,
          onApprove: applyApproval,
        });
      }
      if (typeof gameOver !== 'undefined' && gameOver) return false;
      return applyApproval();
    }

    async function submitGuess() {
      const pnpActive = FootyEngineKit.isPassAndPlayActive();
      if (
        gameOver ||
        (!pnpActive &&
          livesCtrl &&
          ((typeof livesCtrl.isDead === 'function' ? livesCtrl.isDead() : livesCtrl.get() <= 0) ||
            (typeof livesCtrl.hasPendingDead === 'function' && livesCtrl.hasPendingDead())))
      )
        return;
      const input = document.getElementById('guess-input');
      const val = (input.value || '').trim();
      const errEl = document.getElementById('error-message');

      if (!val) return;

      const nVal = norm(val);

      // Resolve input against unsolved board targets first, then catalog fallback
      const selected =
        dropdown && typeof dropdown.getSelected === 'function' ? dropdown.getSelected() : null;
      const boardTargets = [];
      const secondaryTargets = [];
      if (!selected) {
        for (let i = 0; i < validAnswerNames.length; i++) {
          const ansName = validAnswerNames[i];
          if (!ansName) continue;
          const ansPid = normalizePid(validPlayerIds[i]);
          const ansDetail = Array.isArray(puzzleData.answer_details)
            ? puzzleData.answer_details[i]
            : null;
          const cand = { Name: ansName };
          if (ansPid !== null) cand.player_id = validPlayerIds[i];
          const ansNat = (ansDetail && (ansDetail.nationality || ansDetail.Nationality)) || '';
          if (ansNat) cand.Nationality = ansNat;
          const slotKey = getAnswerSlotKey(i);
          if (guessedPlayers.has(slotKey) || manuallyRevealed.has(i)) {
            secondaryTargets.push(cand);
          } else {
            boardTargets.push(cand);
          }
        }
      }
      const matchedPlayer =
        selected ||
        (await FootyUI.resolveBoardAwarePlayer({
          rawGuess: val,
          selected,
          targets: boardTargets,
          secondaryTargets,
          pools: [allPlayersList],
          fallback: async () =>
            allPlayersList.find((p) => FootyUI.isPlayerMatch(p, val) || norm(p.Name) === nVal) ||
            (dropdown && typeof dropdown.resolveMatch === 'function'
              ? await dropdown.resolveMatch(val)
              : null) ||
            (dropdown && typeof dropdown.getTopMatch === 'function'
              ? dropdown.getTopMatch(val)
              : null),
        }));

      if (gameOver) return;

      if (!matchedPlayer) {
        if (errEl) {
          FootyUI.reportCatalogError(dropdown, { entity: 'players', errorEl: errEl });
        }
        return;
      }

      if (errEl) errEl.classList.add('hidden');
      input.value = '';
      const list = document.getElementById('autocomplete-list');
      if (list) list.classList.add('hidden');
      if (dropdown && typeof dropdown.clearSelection === 'function') {
        dropdown.clearSelection();
      }

      const playerName = matchedPlayer.Name;
      const normPlayerName = norm(playerName);
      const matchedPid = normalizePid(matchedPlayer.player_id);

      // Match resolved player against valid answers (valid_player_ids first, then FootyUI.isPlayerMatch)
      let match = null;
      if (matchedPid !== null && matchedPid in validIdMap) {
        match = validIdMap[matchedPid];
      } else {
        for (let i = 0; i < validAnswerNames.length; i++) {
          const ansName = validAnswerNames[i];
          const ansPid = normalizePid(validPlayerIds[i]);
          const ansDetail = Array.isArray(puzzleData.answer_details)
            ? puzzleData.answer_details[i]
            : null;
          const ansNationality =
            (ansDetail && (ansDetail.nationality || ansDetail.Nationality)) || '';
          let ansTarget;
          if (ansPid !== null) {
            ansTarget = { Name: ansName, player_id: validPlayerIds[i] };
            if (ansNationality) ansTarget.nationality = ansNationality;
          } else {
            const ansNorm = norm(ansName);
            ansTarget =
              allPlayersList.find((p) => norm(p.Name) === ansNorm) ||
              (typeof FootyUI !== 'undefined' &&
              FootyUI.FootyCatalog &&
              typeof FootyUI.FootyCatalog.findCached === 'function'
                ? FootyUI.FootyCatalog.findCached('players', ansName)
                : null) ||
              ansName;
          }
          if (FootyUI.isPlayerMatch(matchedPlayer, ansTarget)) {
            match = { name: ansName, index: i, player_id: validPlayerIds[i] };
            break;
          }
        }
      }

      const canonicalKey = match ? getAnswerSlotKey(match.index) : matchedPid || normPlayerName;

      // Block repeat correct, manually revealed, or wrong guesses
      const alreadyGuessed =
        guessedPlayers.has(canonicalKey) ||
        (matchedPid === null && guessedPlayers.has(normPlayerName)) ||
        (match && manuallyRevealed.has(match.index)) ||
        (wrongGuessesCtrl && wrongGuessesCtrl.has(matchedPlayer));

      const targetLabel = `${puzzleData.statement_a} & ${puzzleData.statement_b}`;

      if (alreadyGuessed) {
        if (typeof FootyUI.trackGuess === 'function') {
          FootyUI.trackGuess({
            guess: playerName,
            isCorrect: false,
            isDuplicate: true,
            step: 1,
            target: targetLabel,
            lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
            score,
            maxScore: totalAnswers,
            extraDetails: 'duplicate guess',
          });
        }
        FootyUI.toast(tr('tat_already_guessed', 'You already guessed this player!'), 'info');
        return;
      }

      if (match) {
        // Correct guess!
        guessedPlayers.add(canonicalKey);
        score++;
        document.getElementById('found-count').textContent = score;
        const boardExhausted = isBoardExhausted();
        const pnpRes = pnpActive
          ? FootyEngineKit.onGuessResult({
              isCorrect: true,
              points: 1,
              slotIds: [match.index],
              guess: match.name,
              boardExhausted,
            })
          : null;
        revealPlayerCard(match.index, match.name, true, pnpRes?.owner || null, { isNew: true });
        if (typeof FootyUI.trackGuess === 'function') {
          FootyUI.trackGuess({
            guess: match.name,
            isCorrect: true,
            isDuplicate: false,
            step: match.index + 1,
            target: targetLabel,
            lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
            score,
            maxScore: totalAnswers,
          });
        }
        FootyUI.toast(
          tr('tat_correct_toast', `Correct! ${match.name} matches both statements!`, {
            name: match.name,
          }),
          'success'
        );

        persistence.save();

        if (boardExhausted || pnpRes?.ended) {
          endGame(score >= totalAnswers);
        }
      } else {
        // Wrong guess
        wrongGuessesCtrl.add(matchedPlayer);
        FootyUI.shakeElement?.('fa-guess-panel');
        if (pnpActive) {
          const pnpRes = FootyEngineKit.onGuessResult({ isCorrect: false, guess: playerName });
          FootyUI.toast(
            tr('tat_wrong_toast', `${playerName} does not match both statements!`, {
              name: playerName,
            }),
            'error'
          );
          if (pnpRes?.ended) endGame(false);
          return;
        }
        const remainingLives = livesCtrl ? Math.max(0, livesCtrl.get() - 1) : 0;
        if (typeof FootyUI.trackGuess === 'function') {
          FootyUI.trackGuess({
            guess: playerName,
            isCorrect: false,
            isDuplicate: false,
            step: 1,
            target: targetLabel,
            lives: remainingLives,
            score,
            maxScore: totalAnswers,
          });
        }
        if (varLifecycle) {
          varLifecycle.handleLifeLoss({
            livesCtrl,
            guessName: playerName,
            player_id:
              matchedPlayer && matchedPlayer.player_id != null ? matchedPlayer.player_id : null,
            onEndGame: () => endGame(false),
            delayMs: 5800,
          });
        } else {
          livesCtrl.lose();
        }

        const isDeadAfterMiss =
          typeof livesCtrl.isDead === 'function' ? livesCtrl.isDead() : livesCtrl.get() <= 0;
        if (!isDeadAfterMiss) {
          persistence.save();
        }

        const appealedPlayer = matchedPlayer;
        FootyUI.showFeedback({
          isCorrect: false,
          title: tr('tat_wrong_title', 'INCORRECT!'),
          message: tr(
            'tat_wrong_msg',
            `${playerName} does not match both statements! Lost 1 life.`,
            { name: playerName }
          ),
          guess: playerName,
          player_id: appealedPlayer.player_id != null ? appealedPlayer.player_id : null,
          gameId: GAME_ID,
          puzzleNum,
          puzzleId,
          theme: `${puzzleData.statement_a} & ${puzzleData.statement_b}`,
          context: `This & That intersection challenge. Statement A: "${puzzleData.statement_a}", Statement B: "${puzzleData.statement_b}". User guessed: "${playerName}". Verify if this player genuinely satisfies BOTH conditions in senior football (1990-2026 or verified historic legends). If valid, set accepted: true and provide exact career evidence for both statements.`,
          canVar: true,
          livesCtrl,
          onVarAccepted: (res) => handleVarApproved(appealedPlayer, res),
          onVarRejected: () => varLifecycle?.handleRejection(),
        });
      }
    }

    function revealPlayerCard(index, name, isCorrect, owner = null, { isNew = false } = {}) {
      const card = document.getElementById(`answer-card-${index}`);
      if (!card) return;

      const nameEl = document.getElementById(`card-name-${index}`);
      const metaEl = document.getElementById(`card-meta-${index}`);
      const badgeEl = document.getElementById(`card-badge-${index}`);
      const statusEl = document.getElementById(`card-status-${index}`);
      const hintBtn = document.getElementById(`hint-btn-${index}`);
      const revealBtn = document.getElementById(`reveal-btn-${index}`);

      if (hintBtn) hintBtn.classList.add('hidden');
      if (revealBtn) revealBtn.classList.add('hidden');

      // Find detail if available
      const details = puzzleData.answer_details || [];
      const pDetail = details.find((d) => norm(d.name) === norm(name)) || {};
      const resolvedPid = validPlayerIds[index] ?? pDetail.player_id ?? null;

      if (typeof FootyUI !== 'undefined' && typeof FootyUI.renderPlayerProfileLink === 'function') {
        nameEl.innerHTML = FootyUI.renderPlayerProfileLink(name, resolvedPid);
      } else {
        nameEl.textContent = name;
      }
      nameEl.classList.remove('text-on-surface-variant');
      let nat = pDetail.nationality || '';
      let pos = pDetail.position || '';

      if (!nat || !pos) {
        const found =
          allPlayersList.find((p) => norm(p.Name) === norm(name)) ||
          (typeof FootyUI !== 'undefined' && FootyUI.FootyCatalog
            ? FootyUI.FootyCatalog.findCached('players', name)
            : null);
        if (found) {
          nat = nat || found.Nationality || '';
          pos = pos || found.Position || '';
        }
      }

      if (nat || pos) {
        const displayNat =
          typeof FootyI18n !== 'undefined' && FootyI18n.translateNationality
            ? FootyI18n.translateNationality(nat)
            : nat;
        const displayPos =
          typeof FootyI18n !== 'undefined' && FootyI18n.translatePosition
            ? FootyI18n.translatePosition(pos)
            : pos;
        metaEl.textContent = `${displayNat}${displayPos ? ' · ' + displayPos : ''}`;
        metaEl.classList.remove('hidden');
      }

      if (isCorrect) {
        card.classList.remove('border-white/10');
        card.classList.add('correct-card-glow', 'bg-correct/10');
        if (isNew) {
          card.classList.add('fa-reveal-slot', 'fa-reveal-glow');
        }
        if (owner) {
          FootyEngineKit.applySlotOwnerClass?.(card, owner);
        }
        badgeEl.classList.add('bg-correct/20', 'border-correct/40', 'text-correct');
        nameEl.classList.add('text-white');
        statusEl.innerHTML =
          '<span class="material-symbols-outlined text-correct text-xl" aria-hidden="true">check_circle</span>';
        if (owner && window.FootyPassAndPlay?.createOwnerBadgeElement) {
          const ownerEl = window.FootyPassAndPlay.createOwnerBadgeElement(owner);
          if (ownerEl) {
            statusEl.classList.add('flex', 'items-center', 'gap-1.5');
            statusEl.insertBefore(ownerEl, statusEl.firstChild);
          }
        }
      } else {
        // Missed (revealed on defeat / surrender)
        card.classList.remove('border-white/10');
        card.classList.add('missed-card-glow', 'bg-error/5');
        badgeEl.classList.add('bg-error/20', 'border-error/40', 'text-error');
        nameEl.classList.add('text-error/90');
        statusEl.innerHTML =
          '<span class="text-[10px] font-mono font-bold uppercase text-error/80 px-1.5 py-0.5 rounded border border-error/30 bg-error/10">MISSED</span>';
      }

      if (
        typeof FootyEngineKit !== 'undefined' &&
        (typeof FootyEngineKit.getRarityWeightAtIndex === 'function' ||
          typeof FootyEngineKit.lookupPlayerRarityWeight === 'function') &&
        typeof FootyEngineKit.createRarityBadge === 'function'
      ) {
        const names = (puzzleData && puzzleData.answer_names) || validAnswerNames || [];
        const weightStr = puzzleData && puzzleData.rarity_weights;
        const buckets = puzzleData && puzzleData.rarity_buckets;
        const w =
          typeof FootyEngineKit.getRarityWeightAtIndex === 'function' && names[index] === name
            ? FootyEngineKit.getRarityWeightAtIndex(index, weightStr, buckets)
            : FootyEngineKit.lookupPlayerRarityWeight(name, names, weightStr, buckets, norm);
        const existingBadge = statusEl.querySelector?.('.fa-pick-rarity-badge');
        if (existingBadge && typeof existingBadge.remove === 'function') existingBadge.remove();
        const benchmarks =
          typeof FootyEngineKit.getSlotRarityBenchmarks === 'function'
            ? FootyEngineKit.getSlotRarityBenchmarks(names, weightStr, buckets)
            : null;
        const nName = norm(name);
        const isRarest = Boolean(
          benchmarks && benchmarks.rarestPossible && norm(benchmarks.rarestPossible.name) === nName
        );
        const isPop = Boolean(
          benchmarks &&
          benchmarks.mostPopular &&
          norm(benchmarks.mostPopular.name) === nName &&
          !isRarest
        );
        const rBadge = FootyEngineKit.createRarityBadge(w, {
          variant: isRarest ? 'rarest' : isPop ? 'popular' : 'pick',
        });
        if (rBadge) {
          statusEl.classList?.add?.('flex', 'items-center', 'gap-1.5');
          if (typeof statusEl.insertBefore === 'function') {
            statusEl.insertBefore(rBadge, statusEl.firstChild || null);
          } else if (typeof statusEl.appendChild === 'function') {
            statusEl.appendChild(rBadge);
          }
        }
      }
    }

    function renderEndgameRarityBenchmarks(summarySec) {
      if (
        !summarySec ||
        typeof FootyEngineKit === 'undefined' ||
        typeof FootyEngineKit.getSlotRarityBenchmarks !== 'function' ||
        typeof FootyEngineKit.createCandidateBenchmarksStrip !== 'function'
      ) {
        return;
      }
      const names = (puzzleData && puzzleData.answer_names) || validAnswerNames || [];
      const benchmarks = FootyEngineKit.getSlotRarityBenchmarks(
        names,
        puzzleData && puzzleData.rarity_weights,
        puzzleData && puzzleData.rarity_buckets
      );
      if (!benchmarks) return;
      const old = summarySec.querySelector?.('.fa-rarity-benchmarks');
      if (old && typeof old.remove === 'function') old.remove();
      const strip = FootyEngineKit.createCandidateBenchmarksStrip(benchmarks, {
        className:
          'fa-rarity-benchmarks bg-surface-container border border-white/10 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs',
      });
      if (strip && typeof summarySec.appendChild === 'function') summarySec.appendChild(strip);
    }

    function endGame(won, isSurrender = false) {
      if (gameOver) return;
      if (varLifecycle) varLifecycle.clearPendingLoss();
      gameOver = true;
      wrongGuessesCtrl?.refreshVarButtons?.();
      gameSurrendered = Boolean(isSurrender);

      // Hide guess panel and action buttons, show summary
      document.getElementById('fa-guess-panel').style.display = 'none';
      const summarySec = document.getElementById('endgame-summary-section');
      if (summarySec) {
        summarySec.classList.remove('hidden');
        renderEndgameRarityBenchmarks(summarySec);
      }
      document.getElementById('add-life-btn')?.classList.add('hidden');
      document.getElementById('give-up-btn')?.classList.add('hidden');
      document.getElementById('give-up-trigger-btn')?.classList.add('hidden');

      // Reveal all unfound answers
      validAnswerNames.forEach((name, idx) => {
        const slotKey = getAnswerSlotKey(idx);
        const nVal = norm(name);
        if (!guessedPlayers.has(slotKey) && !guessedPlayers.has(nVal)) {
          revealPlayerCard(idx, name, false);
        }
      });

      // Update board status text
      document.getElementById('board-status-text').textContent = won
        ? tr('tat_all_found', 'All players found!')
        : tr('tat_players_found', `${score} / ${totalAnswers} players found`, {
            score,
            total: totalAnswers,
          });

      if (FootyEngineKit.isPassAndPlayActive()) {
        FootyEngineKit.onMatchEnd({
          reason: isSurrender
            ? 'surrender'
            : won || isBoardExhausted()
              ? 'board_cleared'
              : 'lives_exhausted',
        });
        return;
      }

      // Record result in storage
      const isFullWin = score >= totalAnswers;
      const isPartial = !isFullWin && !isSurrender && score >= Math.ceil(totalAnswers / 2);
      const outcome = isFullWin ? 'win' : isPartial ? 'partial' : 'loss';

      // Save completed state snapshot for replay locking
      const snapshot = {
        score,
        lives: livesCtrl.get(),
        guessed: Array.from(guessedPlayers),
        revealedHints: Array.from(revealedHints),
        manuallyRevealed: Array.from(manuallyRevealed),
        validAnswerNames: validAnswerNames.slice(),
        validPlayerIds: validPlayerIds.slice(),
        totalAnswers,
        wrongGuesses: wrongGuessesCtrl ? wrongGuessesCtrl.getGuesses() : [],
        won: isFullWin,
        outcome,
        isPartial,
        isSurrender,
      };
      const leagueScope = FootyEngineKit.getLeagueScope(GAME_ID);
      const stateKey = `footy_v2_${GAME_ID}${leagueScope}_completed_${puzzleNum}${isBackInTime ? '_bit' : ''}`;
      FootyEngineKit.writeJsonStorage(stateKey, snapshot, GAME_ID);

      const stats = storage.recordResult(
        puzzleNum,
        isFullWin,
        score,
        totalAnswers,
        isBackInTime,
        outcome
      );
      document.getElementById('modal-best').textContent = stats.bestStreak;

      showResultModal(isFullWin, outcome, isPartial, isSurrender, stats);
    }

    function computeThisAndThatRarity() {
      if (
        typeof FootyEngineKit === 'undefined' ||
        typeof FootyEngineKit.computeRaritySummary !== 'function'
      ) {
        return {};
      }
      const picks = [];
      const solvedNames = [];
      const names = (puzzleData && puzzleData.answer_names) || validAnswerNames || [];
      const weightStr = puzzleData && puzzleData.rarity_weights;
      const buckets = puzzleData && puzzleData.rarity_buckets;
      names.forEach((name, idx) => {
        const slotKey = getAnswerSlotKey(idx);
        if (guessedPlayers.has(slotKey) || guessedPlayers.has(norm(name))) {
          if (name) solvedNames.push(name);
          const w =
            typeof FootyEngineKit.getRarityWeightAtIndex === 'function'
              ? FootyEngineKit.getRarityWeightAtIndex(idx, weightStr, buckets)
              : FootyEngineKit.lookupPlayerRarityWeight(name, names, weightStr, buckets, norm);
          picks.push({
            slotKey: '0',
            name,
            weight: w,
            candidates: names,
            weightStr,
            buckets,
          });
        }
      });
      const slotPicks = solvedNames.length > 0 ? { 0: solvedNames } : {};
      return {
        ...FootyEngineKit.computeRaritySummary(picks, totalAnswers || names.length, { buckets }),
        slotPicks,
      };
    }

    function showResultModal(won, outcome, isPartial, isSurrender, stats, isRestore = false) {
      const currentStats = stats || storage.getStats();
      document.getElementById('modal-best').textContent = currentStats.bestStreak || 0;

      const bitLinks = FootyUI.buildBackInTimeLinks(GAME_ID, maxBackDays, storage, puzzleNum);

      let modalTitle = won
        ? tr('tat_win_title', 'MASTERMIND')
        : isPartial
          ? tr('tat_partial_title', 'SOLID EFFORT!')
          : tr('tat_loss_title', 'GAME OVER');
      let modalMsg = won
        ? tr('tat_win_msg', 'Flawless intersection! You identified every qualifying footballer.')
        : isPartial
          ? tr(
              'tat_partial_msg',
              `Great knowledge! You uncovered ${score} out of ${totalAnswers} matching players.`,
              { score, total: totalAnswers }
            )
          : tr('tat_loss_msg', `You uncovered ${score} out of ${totalAnswers} matching players.`, {
              score,
              total: totalAnswers,
            });

      if (isSurrender) {
        modalTitle = tr('tat_surrender_title', 'SURRENDERED');
        modalMsg = tr(
          'tat_surrender_msg',
          `Challenge surrendered. You uncovered ${score} out of ${totalAnswers} matching players.`,
          { score, total: totalAnswers }
        );
      }

      modal.show({
        isRestore: Boolean(isRestore),
        gameId: GAME_ID,
        puzzleNum: puzzleNum,
        won,
        outcome: won ? 'win' : isPartial ? 'partial' : 'loss',
        isPartial,
        title: modalTitle,
        message: modalMsg,
        score,
        maxScore: totalAnswers,
        lives: livesCtrl.get(),
        initialLives: INITIAL_LIVES,
        streak: currentStats.streak,
        targetName: 'This & That',
        targetType: 'intersection',
        customEmojiGrid: buildThisAndThatEmojiGrid(score, totalAnswers),
        backInTimeLinks: bitLinks,
        ...computeThisAndThatRarity(),
      });
    }

    function buildThisAndThatEmojiGrid(solvedCount, totalCount) {
      const cells = [];
      for (let i = 0; i < totalCount; i++) {
        cells.push(i < solvedCount ? '💜' : '⬛');
      }
      const rows = [];
      for (let i = 0; i < cells.length; i += 5) {
        rows.push(cells.slice(i, i + 5).join(''));
      }
      return rows.join('\n');
    }
  }
);
