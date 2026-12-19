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
    embeddedPuzzleNum: typeof PUZZLE_NUMBER !== 'undefined' ? PUZZLE_NUMBER : 1,
    embeddedPuzzleId: typeof PUZZLE_ID !== 'undefined' ? PUZZLE_ID : 1,
    embeddedIsBackInTime: typeof IS_BACK_IN_TIME !== 'undefined' ? IS_BACK_IN_TIME : false,
    embeddedDayOffset: typeof DAY_OFFSET !== 'undefined' ? DAY_OFFSET : 0,
    maxBackDays: typeof MAX_BACK_DAYS !== 'undefined' ? MAX_BACK_DAYS : 7,
  },
  ({ gameData: puzzleData, puzzleNum, puzzleId, isBackInTime, dayOffset }) => {
    window.PUZZLE_NUMBER = puzzleNum;
    window.PUZZLE_ID = puzzleId;
    const maxBackDays = typeof MAX_BACK_DAYS !== 'undefined' ? MAX_BACK_DAYS : 7;

    // Game State
    let livesCtrl;
    let wrongGuessesCtrl;
    let dropdown;
    let modal;
    let storage;
    let gameOver = false;
    let gameSurrendered = false;
    let guessedPlayers = new Set();
    let revealedHints = new Set();
    let manuallyRevealed = new Set();
    let score = 0;
    let totalAnswers =
      puzzleData.total_answers || (puzzleData.answer_names ? puzzleData.answer_names.length : 0);
    const validAnswerNames = (puzzleData.answer_names || []).slice();

    function isSpanish() {
      return (
        (typeof FootyI18n !== 'undefined' && FootyI18n.getLang() === 'es') ||
        (typeof window !== 'undefined' &&
          window.location &&
          window.location.pathname.includes('/es/'))
      );
    }

    // Canonical mapping for normalization
    function norm(s) {
      return FootyUI.normalizeStr(s || '');
    }

    const validNormMap = {};
    validAnswerNames.forEach((name, idx) => {
      validNormMap[norm(name)] = { name, index: idx };
    });

    // Autocomplete with ALL_PLAYERS + any answer players
    const allPlayersList = (typeof ALL_PLAYERS !== 'undefined' ? ALL_PLAYERS : []).slice();
    const playerNamesSet = new Set(allPlayersList.map((p) => norm(p.Name)));
    validAnswerNames.forEach((name) => {
      if (!playerNamesSet.has(norm(name))) {
        playerNamesSet.add(norm(name));
        const details =
          (puzzleData.answer_details || []).find((d) => norm(d.name) === norm(name)) || {};
        allPlayersList.push({
          Name: name,
          Nationality: details.nationality || '',
          Position: details.position || 'Forward',
        });
      }
    });

    (document.readyState === 'loading'
      ? (fn) => document.addEventListener('DOMContentLoaded', fn)
      : (fn) => fn())(() => {
      FootyUI.initAccentColor(ACCENT_HEX);

      storage = new FootyUI.FootyStorage(GAME_ID);
      wrongGuessesCtrl = new FootyUI.FootyWrongGuesses(
        'wrong-guesses-section',
        'wrong-guesses-container'
      );

      livesCtrl = new FootyUI.FootyLives({
        counterId: 'lives-counter',
        heartId: 'fa-heart-icon',
        initial: INITIAL_LIVES,
        onDead: () => {
          endGame(false);
        },
        onChange: (val) => {
          const addLifeBtn = document.getElementById('add-life-btn');
          if (addLifeBtn) {
            if (val < INITIAL_LIVES && !gameOver) {
              addLifeBtn.classList.remove('hidden');
            } else {
              addLifeBtn.classList.add('hidden');
            }
          }
        },
      });

      dropdown = new FootyUI.FootyDropdown({
        catalogType: 'players',
        inputId: 'guess-input',
        listId: 'autocomplete-list',
        data: allPlayersList,
        maxResults: 25,
        labelFn: (p) => p.Name,
        badgeFn: (p) => {
          if (!p || (p.Name && /\(all\)$/i.test(p.Name))) return '';
          const nat =
            typeof FootyI18n !== 'undefined' && FootyI18n.translateNationality
              ? FootyI18n.translateNationality(p.Nationality || '')
              : p.Nationality || '';
          const pos =
            typeof FootyI18n !== 'undefined' && FootyI18n.translatePosition
              ? FootyI18n.translatePosition(p.Position || '')
              : p.Position || '';
          return `${nat}${pos ? ' · ' + pos : ''}`;
        },
        isUsedFn: (p) => {
          if (!p) return false;
          const normName = norm(p.Name || '');
          if (guessedPlayers.has(normName)) return true;
          if (
            wrongGuessesCtrl &&
            typeof wrongGuessesCtrl.has === 'function' &&
            wrongGuessesCtrl.has(p.Name)
          )
            return true;
          if (puzzleData && Array.isArray(puzzleData.answers) && manuallyRevealed.size > 0) {
            return puzzleData.answers.some(
              (ans, idx) => manuallyRevealed.has(idx) && FootyUI.isPlayerMatch(p, ans)
            );
          }
          return false;
        },
      });

      modal = new FootyUI.FootyModal({
        modalId: 'result-modal',
        iconId: 'modal-icon',
        titleId: 'modal-title',
        messageId: 'modal-message',
        scoreId: 'modal-score',
        streakId: 'modal-streak',
        extraInfoId: 'modal-extra',
        backInTimeContainerId: 'back-in-time-container',
        closeOnBackdrop: true,
      });

      initUI();
      setupEvents();
      checkAlreadyPlayed();
      if (!gameOver) {
        restoreInProgressState();
      }

      // Real-time Cloud Synchronization of Community VAR Overrides
      if (FootyUI.syncPuzzleOverrides) {
        FootyUI.syncPuzzleOverrides(GAME_ID, puzzleId, (overrides) => {
          const grid = document.getElementById('answers-grid');
          overrides.forEach((ov) => {
            const playerName = ov.player_name;
            if (!playerName) return;
            const nVal = norm(playerName);
            if (!(nVal in validNormMap)) {
              const targetIndex = validAnswerNames.length;
              validAnswerNames.push(playerName);
              validNormMap[nVal] = { name: playerName, index: targetIndex };
              totalAnswers = validAnswerNames.length;
              const totalEl = document.getElementById('total-count');
              if (totalEl) totalEl.textContent = totalAnswers;
              if (grid) grid.appendChild(createAnswerCard(targetIndex));
            }
            const inPool = allPlayersList.some((p) => norm(p.Name) === nVal);
            if (!inPool) {
              allPlayersList.push({ Name: playerName, Nationality: '', Position: 'Player' });
            }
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
        <div class="flex items-center gap-3">
            <div id="card-badge-${i}" class="w-8 h-8 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center font-mono text-xs font-bold text-on-surface-variant">
                #${i + 1}
            </div>
            <div>
                <div id="card-name-${i}" class="font-headline text-base sm:text-lg text-on-surface-variant uppercase italic tracking-wide">
                    ${typeof FootyI18n !== 'undefined' ? FootyI18n.t('this_and_that_locked_player', 'Locked Player') : 'Locked Player'}
                </div>
                <div id="card-meta-${i}" class="text-[11px] font-mono text-on-surface-variant/60 hidden">
                    ...
                </div>
            </div>
        </div>
        <div class="flex items-center gap-2">
            <button id="hint-btn-${i}" onclick="window.revealCardHint(${i})" class="text-accent/60 hover:text-accent hover:bg-accent/10 p-1.5 rounded-lg transition-colors cursor-pointer" title="${hintTitle}" aria-label="${hintAria}">
                <span class="material-symbols-outlined text-lg" aria-hidden="true">lightbulb</span>
            </button>
            <button id="reveal-btn-${i}" onclick="window.revealPlayerCardManual(${i})" class="text-accent/60 hover:text-error hover:bg-error/10 p-1.5 rounded-lg transition-colors cursor-pointer" title="${revealTitle}" aria-label="${revealAria}">
                <span class="material-symbols-outlined text-lg" aria-hidden="true">visibility</span>
            </button>
            <div id="card-status-${i}">
                <span class="material-symbols-outlined text-white/20 text-xl" aria-hidden="true">lock</span>
            </div>
        </div>
    `;
      return card;
    }

    function initUI() {
      // Puzzle number & dates
      const isEs = isSpanish();
      document.getElementById('puzzle-badge').textContent =
        `PUZZLE #${puzzleNum}${isBackInTime ? (isEs ? ' — ANTERIOR' : ' — PAST') : ''}`;

      // Dual Statements
      const stmtA = isEs
        ? puzzleData.statement_a_es || puzzleData.statement_a
        : puzzleData.statement_a;
      const stmtB = isEs
        ? puzzleData.statement_b_es || puzzleData.statement_b
        : puzzleData.statement_b;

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

      // Back-in-time arrow states (supports daily, _d{N}.html, and _p{N}.html permalinks)
      if (typeof FootyUI !== 'undefined' && typeof FootyUI.initDayNavigation === 'function') {
        FootyUI.initDayNavigation({
          gameId: GAME_ID,
          puzzleNum,
          dayOffset,
          maxBackDays,
          isBackInTime,
          backBtnId: 'prev-puzzle-btn',
          frontBtnId: 'next-puzzle-btn',
        });
      }
    }

    window.revealCardHint = function (index, silent = false) {
      if (gameOver || revealedHints.has(index)) return;
      const name = validAnswerNames[index];
      if (!name) return;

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
        const isEs = isSpanish();
        FootyUI.toast(
          isEs
            ? `Pista #${index + 1}: ${displayNat} · ${displayPos}`
            : `Hint #${index + 1}: ${displayNat} · ${displayPos}`,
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
        saveCurrentProgress();
      }
    };

    window.revealPlayerCardManual = function (index) {
      if (gameOver || manuallyRevealed.has(index)) return;
      const name = validAnswerNames[index];
      if (!name) return;

      const isEs = isSpanish();
      FootyUI.confirm({
        title: isEs ? '¿REVELAR JUGADOR?' : 'REVEAL PLAYER?',
        message: isEs
          ? '¿Seguro que deseas revelar este jugador? Contará como fallo.'
          : 'Are you sure you want to reveal this player? It will count as missed.',
        confirmText: isEs ? 'REVELAR' : 'REVEAL',
        cancelText: isEs ? 'CANCELAR' : 'CANCEL',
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

          if (typeof FootyUI.trackHint === 'function') {
            FootyUI.trackHint({
              gameId: GAME_ID,
              puzzleNum,
              step: index + 1,
              target: name,
              lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
              hintType: 'manual_reveal',
              hintText: name,
            });
          }

          FootyUI.announceReveal(name, { type: 'player' });
          livesCtrl.lose();
          saveCurrentProgress();

          if (score + manuallyRevealed.size >= totalAnswers) {
            endGame(false);
          }
        },
      });
    };

    function setupEvents() {
      document.getElementById('submit-btn').addEventListener('click', submitGuess);

      document.getElementById('guess-input').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const list = document.getElementById('autocomplete-list');
          if (list && !list.classList.contains('hidden') && dropdown) {
            dropdown.selectHighlightedOrTop();
          }
          submitGuess();
        }
      });

      // Reopen modal button
      document.getElementById('reopen-modal-btn')?.addEventListener('click', () => {
        const isFullWin = score >= totalAnswers;
        const isPartial = !isFullWin && !gameSurrendered && score >= Math.ceil(totalAnswers / 2);
        const outcome = isFullWin ? 'win' : isPartial ? 'partial' : 'loss';
        showResultModal(isFullWin, outcome, isPartial, gameSurrendered, null, true);
      });

      // +1 Life Button
      document.getElementById('add-life-btn')?.addEventListener('click', () => {
        if (!gameOver) livesCtrl.add();
      });

      // Give up button with FootyUI.confirm
      document.getElementById('give-up-btn')?.addEventListener('click', () => {
        if (gameOver) return;
        const isEs = isSpanish();
        FootyUI.confirm({
          title: isEs ? '¿RENDIRSE?' : 'GIVE UP?',
          message: isEs
            ? '¿Seguro que quieres rendirte? Se revelarán todas las respuestas.'
            : 'Are you sure you want to give up? All answers will be revealed.',
          confirmText: isEs ? 'RENDIRSE' : 'GIVE UP',
          cancelText: isEs ? 'SEGUIR JUGANDO' : 'KEEP PLAYING',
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
      });
    }

    function handleVarApproved(playerName, _res) {
      livesCtrl.add(1, 'var');
      if (wrongGuessesCtrl && typeof wrongGuessesCtrl.delete === 'function') {
        wrongGuessesCtrl.delete(playerName);
      }

      const nVal = norm(playerName);
      guessedPlayers.add(nVal);

      let targetIndex;
      if (nVal in validNormMap) {
        targetIndex = validNormMap[nVal].index;
      } else {
        // VAR challenge accepted adds a new card slot (does not replace existing answer)
        targetIndex = validAnswerNames.length;
        validAnswerNames.push(playerName);
        validNormMap[nVal] = { name: playerName, index: targetIndex };
        totalAnswers = validAnswerNames.length;
        document.getElementById('total-count').textContent = totalAnswers;

        const grid = document.getElementById('answers-grid');
        grid.appendChild(createAnswerCard(targetIndex));
      }

      revealPlayerCard(targetIndex, playerName, true);
      score++;
      document.getElementById('found-count').textContent = score;

      const isEs = isSpanish();
      FootyUI.toast(
        isEs
          ? `¡VAR Aprobado! ${playerName} es válido.`
          : `VAR Approved! ${playerName} matches both statements.`,
        'success'
      );
      saveCurrentProgress();

      if (score >= totalAnswers) {
        endGame(true);
      }
    }

    async function submitGuess() {
      if (gameOver) return;
      const input = document.getElementById('guess-input');
      const val = (input.value || '').trim();
      const errEl = document.getElementById('error-message');

      if (!val) return;

      const nVal = norm(val);
      const isEs = isSpanish();

      // Resolve input against player catalog
      const selected =
        dropdown && typeof dropdown.getSelected === 'function' ? dropdown.getSelected() : null;
      const matchedPlayer =
        selected ||
        allPlayersList.find((p) => FootyUI.isPlayerMatch(p, val) || norm(p.Name) === nVal) ||
        (dropdown && typeof dropdown.resolveMatch === 'function'
          ? await dropdown.resolveMatch(val)
          : null) ||
        (dropdown && typeof dropdown.getTopMatch === 'function' ? dropdown.getTopMatch(val) : null);

      if (gameOver) return;

      if (!matchedPlayer) {
        if (errEl) {
          const isFetchErr = Boolean(
            dropdown && typeof dropdown.hasFetchError === 'function' && dropdown.hasFetchError()
          );
          if (!errEl.dataset.defaultMsg) errEl.dataset.defaultMsg = errEl.textContent.trim();
          const errMsg = isFetchErr
            ? typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function'
              ? FootyI18n.t('catalog_submit_error_players')
              : 'Could not verify player — connection issue. Check your connection and try again.'
            : errEl.dataset.defaultMsg;
          errEl.textContent = errMsg;
          errEl.classList.remove('hidden');
          if (typeof FootyUI !== 'undefined' && typeof FootyUI.announce === 'function') {
            FootyUI.announce(errMsg, 'assertive');
          }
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

      // Match resolved player against valid answers (including bidirectional aliases)
      let match = null;
      if (normPlayerName in validNormMap) {
        match = validNormMap[normPlayerName];
      } else {
        for (let i = 0; i < validAnswerNames.length; i++) {
          const ansName = validAnswerNames[i];
          const ansNorm = norm(ansName);
          const ansPlayer =
            allPlayersList.find((p) => norm(p.Name) === ansNorm) ||
            (typeof FootyUI !== 'undefined' &&
            FootyUI.FootyCatalog &&
            typeof FootyUI.FootyCatalog.findCached === 'function'
              ? FootyUI.FootyCatalog.findCached('players', ansName)
              : null);
          if (FootyUI.isPlayerMatch(matchedPlayer, ansPlayer || ansName)) {
            match = { name: ansName, index: i };
            break;
          }
        }
      }

      const canonicalNorm = match ? norm(match.name) : normPlayerName;

      // Block repeat correct, manually revealed, or wrong guesses
      const alreadyGuessed =
        guessedPlayers.has(canonicalNorm) ||
        guessedPlayers.has(normPlayerName) ||
        (match && manuallyRevealed.has(match.index)) ||
        (wrongGuessesCtrl && wrongGuessesCtrl.has(playerName));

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
        FootyUI.toast(
          isEs ? '¡Ya has propuesto a este jugador!' : 'You already guessed this player!',
          'info'
        );
        return;
      }

      if (match) {
        // Correct guess!
        revealPlayerCard(match.index, match.name, true);
        guessedPlayers.add(canonicalNorm);
        score++;
        document.getElementById('found-count').textContent = score;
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
          isEs
            ? `¡Correcto! ${match.name} cumple ambas condiciones.`
            : `Correct! ${match.name} matches both statements!`,
          'success'
        );

        saveCurrentProgress();

        if (score >= totalAnswers) {
          endGame(true);
        }
      } else {
        // Wrong guess
        wrongGuessesCtrl.add(playerName);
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
        livesCtrl.lose();

        FootyUI.showFeedback({
          isCorrect: false,
          title: isEs ? 'INCORRECTO' : 'INCORRECT!',
          message: isEs
            ? `${playerName} no cumple ambas condiciones. Pierdes 1 vida.`
            : `${playerName} does not match both statements! Lost 1 life.`,
          guess: playerName,
          gameId: GAME_ID,
          puzzleNum,
          puzzleId,
          theme: `${puzzleData.statement_a} & ${puzzleData.statement_b}`,
          context: `This & That intersection challenge. Statement A: "${puzzleData.statement_a}", Statement B: "${puzzleData.statement_b}". User guessed: "${playerName}". Verify if this player genuinely satisfies BOTH conditions in senior football (1990-2026 or verified historic legends). If valid, set verified=true and provide exact career details.`,
          canVar: true,
          onVarAccepted: (res) => {
            handleVarApproved(playerName, res);
          },
        });

        saveCurrentProgress();
      }
    }

    function revealPlayerCard(index, name, isCorrect) {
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

      nameEl.textContent = name;
      nameEl.classList.remove('text-on-surface-variant');

      // Find detail if available
      const details = puzzleData.answer_details || [];
      const pDetail = details.find((d) => norm(d.name) === norm(name)) || {};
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
        badgeEl.classList.add('bg-correct/20', 'border-correct/40', 'text-correct');
        nameEl.classList.add('text-white');
        statusEl.innerHTML =
          '<span class="material-symbols-outlined text-correct text-xl" aria-hidden="true">check_circle</span>';
      } else {
        // Missed (revealed on defeat / surrender)
        card.classList.remove('border-white/10');
        card.classList.add('missed-card-glow', 'bg-error/5');
        badgeEl.classList.add('bg-error/20', 'border-error/40', 'text-error');
        nameEl.classList.add('text-error/90');
        statusEl.innerHTML =
          '<span class="text-[10px] font-mono font-bold uppercase text-error/80 px-1.5 py-0.5 rounded border border-error/30 bg-error/10">MISSED</span>';
      }
    }

    function endGame(won, isSurrender = false) {
      gameOver = true;
      gameSurrendered = Boolean(isSurrender);

      // Hide guess panel and action buttons, show summary
      document.getElementById('fa-guess-panel').style.display = 'none';
      document.getElementById('endgame-summary-section').classList.remove('hidden');
      document.getElementById('add-life-btn')?.classList.add('hidden');
      document.getElementById('give-up-btn')?.classList.add('hidden');
      document.getElementById('give-up-trigger-btn')?.classList.add('hidden');

      // Reveal all unfound answers
      validAnswerNames.forEach((name, idx) => {
        const nVal = norm(name);
        if (!guessedPlayers.has(nVal)) {
          revealPlayerCard(idx, name, false);
        }
      });

      // Update board status text
      const isEs = isSpanish();
      document.getElementById('board-status-text').textContent = won
        ? isEs
          ? '¡Todos los jugadores encontrados!'
          : 'All players found!'
        : `${score} / ${totalAnswers} ${isEs ? 'jugadores encontrados' : 'players found'}`;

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
        totalAnswers,
        wrongGuesses: wrongGuessesCtrl ? wrongGuessesCtrl.getGuesses() : [],
        won: isFullWin,
        outcome,
        isPartial,
        isSurrender,
      };
      try {
        const leagueScope =
          typeof window !== 'undefined' &&
          window.FootyLeagueMode &&
          typeof window.FootyLeagueMode.getStorageScope === 'function'
            ? window.FootyLeagueMode.getStorageScope(GAME_ID)
            : '';
        const stateKey = `footy_v2_${GAME_ID}${leagueScope}_completed_${puzzleNum}${isBackInTime ? '_bit' : ''}`;
        localStorage.setItem(stateKey, JSON.stringify(snapshot));
      } catch (e) {}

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

    function showResultModal(won, outcome, isPartial, isSurrender, stats, isRestore = false) {
      const currentStats = stats || storage.getStats();
      document.getElementById('modal-best').textContent = currentStats.bestStreak || 0;

      const bitLinks = isBackInTime
        ? []
        : FootyUI.buildBackInTimeLinks(GAME_ID, maxBackDays, storage);
      const isEs = isSpanish();

      let modalTitle = won ? 'MASTERMIND' : isPartial ? 'SOLID EFFORT!' : 'GAME OVER';
      let modalMsg = won
        ? 'Flawless intersection! You identified every qualifying footballer.'
        : isPartial
          ? `Great knowledge! You uncovered ${score} out of ${totalAnswers} matching players.`
          : `You uncovered ${score} out of ${totalAnswers} matching players.`;

      if (isEs) {
        modalTitle = won ? '¡MAESTRO TOTAL!' : isPartial ? '¡BUEN INTENTO!' : '¡FIN DEL JUEGO!';
        modalMsg = won
          ? '¡Intersección impecable! Identificaste a todos los futbolistas que cumplen ambas premisas.'
          : isPartial
            ? `¡Gran conocimiento! Descubriste ${score} de ${totalAnswers} futbolistas válidos.`
            : `Descubriste ${score} de ${totalAnswers} futbolistas válidos.`;
      }

      if (isSurrender) {
        modalTitle = isEs ? '¡RETO ABANDONADO!' : 'SURRENDERED';
        modalMsg = isEs
          ? `Te has rendido. Descubriste ${score} de ${totalAnswers} futbolistas válidos.`
          : `Challenge surrendered. You uncovered ${score} out of ${totalAnswers} matching players.`;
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

    function saveCurrentProgress() {
      if (gameOver) return;
      try {
        storage.saveInProgress(
          puzzleNum,
          {
            score,
            guessed: Array.from(guessedPlayers),
            revealedHints: Array.from(revealedHints),
            manuallyRevealed: Array.from(manuallyRevealed),
            validAnswerNames: validAnswerNames.slice(),
            totalAnswers,
            lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
            wrongGuesses: wrongGuessesCtrl ? wrongGuessesCtrl.getGuesses() : [],
          },
          isBackInTime
        );
      } catch (e) {}
    }

    function restoreInProgressState() {
      try {
        const state = storage.getInProgress(puzzleNum, isBackInTime);
        if (!state || state.gameOver) return;

        // Reconstruct any dynamically approved VAR cards before revealing
        if (
          Array.isArray(state.validAnswerNames) &&
          state.validAnswerNames.length > validAnswerNames.length
        ) {
          const grid = document.getElementById('answers-grid');
          for (let i = validAnswerNames.length; i < state.validAnswerNames.length; i++) {
            const newName = state.validAnswerNames[i];
            validAnswerNames.push(newName);
            validNormMap[norm(newName)] = { name: newName, index: i };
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
          state.guessed.forEach((nVal) => {
            if (nVal in validNormMap) {
              const match = validNormMap[nVal];
              revealPlayerCard(match.index, match.name, true);
              guessedPlayers.add(nVal);
            }
          });
        }
        score = typeof state.score === 'number' ? state.score : guessedPlayers.size;
        const foundEl = document.getElementById('found-count');
        if (foundEl) foundEl.textContent = score;
        const livesEl = document.getElementById('lives-counter');
        if (livesEl && livesCtrl) livesEl.textContent = livesCtrl.get();
      } catch (e) {}
    }

    function checkAlreadyPlayed() {
      const result = storage.getPuzzleResult(puzzleNum, isBackInTime);
      if (!result) return;

      gameOver = true;

      let saved = null;
      try {
        const leagueScope =
          typeof window !== 'undefined' &&
          window.FootyLeagueMode &&
          typeof window.FootyLeagueMode.getStorageScope === 'function'
            ? window.FootyLeagueMode.getStorageScope(GAME_ID)
            : '';
        const stateKey = `footy_v2_${GAME_ID}${leagueScope}_completed_${puzzleNum}${isBackInTime ? '_bit' : ''}`;
        const raw = localStorage.getItem(stateKey);
        if (raw) saved = JSON.parse(raw);
      } catch (e) {}

      if (saved) {
        // Reconstruct any dynamically approved VAR cards before revealing completed state
        if (
          Array.isArray(saved.validAnswerNames) &&
          saved.validAnswerNames.length > validAnswerNames.length
        ) {
          const grid = document.getElementById('answers-grid');
          for (let i = validAnswerNames.length; i < saved.validAnswerNames.length; i++) {
            const newName = saved.validAnswerNames[i];
            validAnswerNames.push(newName);
            validNormMap[norm(newName)] = { name: newName, index: i };
            if (grid) grid.appendChild(createAnswerCard(i));
          }
          totalAnswers = validAnswerNames.length;
          const totEl = document.getElementById('total-count');
          if (totEl) totEl.textContent = totalAnswers;
        }

        if (typeof saved.score === 'number') score = saved.score;
        if (Array.isArray(saved.guessed)) {
          guessedPlayers = new Set(saved.guessed);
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

      // Reveal solved answers
      guessedPlayers.forEach((nVal) => {
        if (nVal in validNormMap) {
          const match = validNormMap[nVal];
          revealPlayerCard(match.index, match.name, true);
        }
      });

      // Reveal remaining answers as missed
      validAnswerNames.forEach((name, idx) => {
        const nVal = norm(name);
        if (!guessedPlayers.has(nVal)) {
          revealPlayerCard(idx, name, false);
        }
      });

      // Disable input and lock board
      const guessPanel = document.getElementById('fa-guess-panel');
      if (guessPanel) guessPanel.style.display = 'none';
      const endgameSummary = document.getElementById('endgame-summary-section');
      if (endgameSummary) endgameSummary.classList.remove('hidden');
      const addLifeBtn = document.getElementById('add-life-btn');
      if (addLifeBtn) addLifeBtn.classList.add('hidden');
      const giveUpBtn = document.getElementById('give-up-btn');
      if (giveUpBtn) giveUpBtn.classList.add('hidden');
      const giveUpTrigger = document.getElementById('give-up-trigger-btn');
      if (giveUpTrigger) giveUpTrigger.classList.add('hidden');

      const isEs = isSpanish();
      document.getElementById('found-count').textContent = score;
      document.getElementById('board-status-text').textContent =
        score >= totalAnswers
          ? isEs
            ? '¡Todos los jugadores encontrados!'
            : 'All players found!'
          : `${score} / ${totalAnswers} ${isEs ? 'jugadores encontrados' : 'players found'}`;

      const isFullWin = result.won || result.outcome === 'win';
      gameSurrendered = Boolean(
        saved
          ? saved.isSurrender
          : !isFullWin && result.outcome === 'loss' && score >= Math.ceil(totalAnswers / 2)
      );
      const isPartial =
        !isFullWin &&
        !gameSurrendered &&
        (result.outcome === 'partial' || (!result.outcome && score >= Math.ceil(totalAnswers / 2)));
      const outcome = isFullWin ? 'win' : isPartial ? 'partial' : 'loss';

      const stats =
        storage.getStats && typeof storage.getStats === 'function'
          ? storage.getStats()
          : { streak: result.streak || 0, bestStreak: 0 };
      document.getElementById('modal-best').textContent = stats.bestStreak || 0;

      const bitLinks = isBackInTime
        ? []
        : FootyUI.buildBackInTimeLinks(GAME_ID, maxBackDays, storage);

      let modalTitle = isEs ? 'RETO YA COMPLETADO' : 'PUZZLE ALREADY COMPLETED';
      let modalMsg = isEs
        ? `Ya has jugado este desafío hoy. Puntuación final: ${score} de ${totalAnswers}.`
        : `You already completed this challenge today. Final score: ${score} / ${totalAnswers}.`;

      if (isFullWin) {
        modalTitle = isEs ? '¡MAESTRO TOTAL!' : 'MASTERMIND';
        modalMsg = isEs
          ? '¡Intersección impecable! Identificaste a todos los futbolistas que cumplen ambas premisas.'
          : 'Flawless intersection! You identified every qualifying footballer.';
      } else if (isPartial) {
        modalTitle = isEs ? '¡BUEN INTENTO!' : 'SOLID EFFORT!';
        modalMsg = isEs
          ? `¡Gran conocimiento! Descubriste ${score} de ${totalAnswers} futbolistas válidos.`
          : `Great knowledge! You uncovered ${score} out of ${totalAnswers} matching players.`;
      } else if (gameSurrendered) {
        modalTitle = isEs ? '¡RETO ABANDONADO!' : 'SURRENDERED';
        modalMsg = isEs
          ? `Te has rendido. Descubriste ${score} de ${totalAnswers} futbolistas válidos.`
          : `Challenge surrendered. You uncovered ${score} out of ${totalAnswers} matching players.`;
      }

      modal.show({
        isRestore: true,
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
      });
    }
  }
);
