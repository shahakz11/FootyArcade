// ── Game constants ────────────────────────────────────────
const GAME_ID = 'club_connect';
const ACCENT_HEX = '#e879f9';
const INITIAL_LIVES = 3;

// ── Injected data (replaced by fetch_daily.py) ────────────
FootyUI.bootGamePermalink(
  {
    gameId: GAME_ID,
    embeddedData:
      typeof DAILY_CLUBCONNECT_GAME !== 'undefined'
        ? DAILY_CLUBCONNECT_GAME
        : { club: 'Bayern Munich', players: [] },
    embeddedPuzzleNum: typeof PUZZLE_NUMBER !== 'undefined' ? PUZZLE_NUMBER : 0,
    embeddedPuzzleId: typeof PUZZLE_ID !== 'undefined' ? PUZZLE_ID : undefined,
    embeddedIsBackInTime: typeof IS_BACK_IN_TIME !== 'undefined' ? IS_BACK_IN_TIME : false,
    embeddedDayOffset: typeof DAY_OFFSET !== 'undefined' ? DAY_OFFSET : 0,
    maxBackDays: typeof MAX_BACK_DAYS !== 'undefined' ? MAX_BACK_DAYS : 7,
  },
  ({ gameData: activeGameData, puzzleNum, puzzleId: bootPuzzleId, isBackInTime, dayOffset }) => {
    const puzzleId = bootPuzzleId !== undefined ? bootPuzzleId : puzzleNum;
    const acceptedClubOverrides = Array.isArray(activeGameData?.accepted_clubs)
      ? activeGameData.accepted_clubs
          .map((c) => (c != null ? String(c).trim() : ''))
          .filter(Boolean)
      : [];
    const rawClubs =
      typeof ALL_CLUBS !== 'undefined' && ALL_CLUBS.length > 0
        ? ALL_CLUBS
        : typeof ANSWER_CLUBS !== 'undefined'
          ? ANSWER_CLUBS
          : [];
    const activeClubs = rawClubs.map((c) =>
      typeof c === 'object' && c ? c : { name: c, aliases: [] }
    );
    const answerClubTarget =
      activeGameData && activeGameData.club
        ? activeGameData.club_id != null
          ? { name: activeGameData.club, club_id: activeGameData.club_id }
          : activeGameData.club
        : null;
    if (
      answerClubTarget &&
      !activeClubs.some(
        (c) =>
          (activeGameData.club_id != null &&
            c.club_id != null &&
            String(c.club_id) === String(activeGameData.club_id)) ||
          (typeof FootyUI !== 'undefined' && FootyUI.isClubMatch
            ? FootyUI.isClubMatch(c, answerClubTarget)
            : c.name === activeGameData.club)
      )
    ) {
      activeClubs.push(
        typeof answerClubTarget === 'object'
          ? { ...answerClubTarget, aliases: [] }
          : { name: answerClubTarget, aliases: [] }
      );
    }
    const maxBackDays = typeof MAX_BACK_DAYS !== 'undefined' ? MAX_BACK_DAYS : 7;
    const gameNote = typeof GAME_NOTE !== 'undefined' ? GAME_NOTE : '';

    // ── Game State ────────────────────────────────────────────
    let revealedCount = 0; // how many player cards are currently face-up
    let guessCount = 0; // total guesses made (revealed cards = guessCount for wrong + 1 initial)
    let gameOver = false;
    const totalPlayers = 5;

    // ── FootyUI components ────────────────────────────────────
    let storage, wrongGuesses, livesCtrl, dropdown, modal;

    function isActiveLeagueMode() {
      const pathname =
        typeof window !== 'undefined' && window.location && window.location.pathname
          ? window.location.pathname
          : '';
      if (/_(?:p|d)\d+\.html$/i.test(pathname)) return false;
      const active =
        typeof window !== 'undefined' && window.FootyLeagueMode && window.FootyLeagueMode.active
          ? window.FootyLeagueMode.active
          : null;
      return Boolean(active && active.slug && (!active.gameId || active.gameId === GAME_ID));
    }

    const varLifecycle =
      typeof FootyUI !== 'undefined' && typeof FootyUI.createVarLifecycleController === 'function'
        ? FootyUI.createVarLifecycleController({
            isGameOver: () => gameOver,
            getLivesCtrl: () => livesCtrl,
            onEndGame: () => endGame(false, 'out_of_lives'),
          })
        : null;

    const persistence = FootyEngineKit.createPersistenceLifecycle({
      storage: () => storage,
      gameId: GAME_ID,
      puzzleNum: () => puzzleNum,
      isBackInTime: () => isBackInTime,
      maxBackDays: () => maxBackDays,
      isGameOver: () => gameOver,
      buildState: () => {
        const hints = [];
        for (let i = 0; i < totalPlayers; i++) {
          const details = document.getElementById(`hint-details-${i}`);
          if (details && !details.classList.contains('hidden')) {
            hints.push(i);
          }
        }
        return {
          revealedCount: revealedCount,
          guessCount: guessCount,
          lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
          revealedHints: hints,
          wrongGuesses: wrongGuesses ? wrongGuesses.getAll() : [],
        };
      },
      onRestoreInProgress: (saved) => {
        if (typeof saved.guessCount === 'number') {
          guessCount = saved.guessCount;
        }
        if (typeof saved.lives === 'number' && livesCtrl) {
          livesCtrl.set(saved.lives);
        }
        if (Array.isArray(saved.wrongGuesses) && wrongGuesses) {
          wrongGuesses.restore(saved.wrongGuesses);
        }

        const targetRevealed =
          typeof saved.revealedCount === 'number' ? Math.min(saved.revealedCount, totalPlayers) : 1;
        for (let i = 1; i < targetRevealed; i++) {
          revealCard(i);
        }

        if (Array.isArray(saved.revealedHints)) {
          saved.revealedHints.forEach((idx) => {
            revealCardHint(idx, true);
          });
        }
      },
      onAlreadyPlayed: (result, { isRestore, stats, bitLinks }) => {
        gameOver = true;
        const restoredLives =
          typeof result.lives === 'number' && Number.isFinite(result.lives)
            ? result.lives
            : result.won
              ? INITIAL_LIVES
              : 0;
        if (livesCtrl) {
          livesCtrl.set(restoredLives, { silent: true });
        }
        const restoredReason = !result.won
          ? result.outcomeReason || (restoredLives > 0 ? 'give_up' : 'out_of_lives')
          : null;
        for (let i = 0; i < totalPlayers; i++) revealCard(i);
        markAnswerCards(result.won ? 'won' : 'lost');

        document.getElementById('fa-guess-panel').style.display = 'none';

        showResultModal(result.won, result.score, stats, bitLinks, isRestore, restoredReason);
        if (bitLinks.length) document.getElementById('bit-wrapper')?.classList.remove('hidden');
      },
    });

    // ── Init ──────────────────────────────────────────────────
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
              endGame(false, 'out_of_lives');
            }
          },
        },
        modal: {
          scoreId: null,
          extraInfoId: 'modal-club-name',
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
      wrongGuesses = ui.wrongGuesses;
      livesCtrl = ui.livesCtrl;
      modal = ui.modal;

      dropdown = new FootyUI.FootyDropdown({
        catalogType: 'clubs',
        inputId: 'guess-input',
        listId: 'autocomplete-list',
        data: activeClubs,
        labelFn: (c) => (typeof c === 'object' && c ? c.name : c),
        maxResults: 7,
        isUsedFn: (c) => {
          const name = typeof c === 'object' && c ? c.name : c;
          return Boolean(
            name && wrongGuesses && typeof wrongGuesses.has === 'function' && wrongGuesses.has(name)
          );
        },
      });

      initUI();
      renderCards();
      // Reveal first card immediately (free clue)
      revealCard(0);
      checkAlreadyPlayed();
      if (!gameOver) {
        restoreInProgressState();
      }
      if (typeof FootyUI.syncPuzzleOverrides === 'function') {
        FootyUI.syncPuzzleOverrides(GAME_ID, puzzleId, (overrides) => {
          if (!Array.isArray(overrides)) return;
          overrides.forEach((ov) => {
            const clubName = String(
              ov.player_name || ov.club || ov.to_club || ov.from_club || ''
            ).trim();
            if (!clubName) return;
            const alreadyAccepted = acceptedClubOverrides.some((c) =>
              FootyUI.isClubMatch
                ? FootyUI.isClubMatch(c, clubName)
                : FootyUI.normalizeStr(c) === FootyUI.normalizeStr(clubName)
            );
            if (!alreadyAccepted) acceptedClubOverrides.push(clubName);
            const inPool = activeClubs.some((c) =>
              FootyUI.isClubMatch
                ? FootyUI.isClubMatch(c, clubName)
                : FootyUI.normalizeStr(typeof c === 'object' && c ? c.name : c) ===
                  FootyUI.normalizeStr(clubName)
            );
            if (!inPool) activeClubs.push({ name: clubName, aliases: [] });
          });
        });
      }

      document.getElementById('submit-btn').addEventListener('click', submitGuess);
      FootyEngineKit.bindGuessEnter({
        mode: 'submit-when-hidden',
        preventDefault: false,
        onSubmit: submitGuess,
      });
      FootyEngineKit.bindGiveUpButton({
        isGameOver: () => gameOver,
        messageKey: 'cc_give_up_msg',
        messageFallback: 'Are you sure you want to give up and reveal the answer?',
        onConfirm: () => {
          FootyUI.trackGiveUp({
            step: revealedCount,
            score: revealedCount,
            maxScore: totalPlayers,
            lives: livesCtrl.get(),
            target: activeGameData.club,
          });
          endGame(false, 'give_up');
        },
      });
    });

    // ─────────────────────────────────────────────────────────
    function checkAlreadyPlayed() {
      return persistence.checkPlayed();
    }

    function saveCurrentProgress() {
      return persistence.save();
    }

    function restoreInProgressState() {
      return persistence.restore();
    }

    function initUI() {
      document.getElementById('puzzle-badge').textContent = isBackInTime
        ? FootyI18n.t('puzzle_badge_past', { num: puzzleNum })
        : `PUZZLE #${puzzleNum}`;

      FootyUI.initGameNote(gameNote);
    }

    // ─────────────────────────────────────────────────────────
    function renderCards() {
      const grid = document.getElementById('cards-grid');
      grid.innerHTML = '';
      const isEs = typeof FootyI18n !== 'undefined' && FootyI18n.getLang() === 'es';
      const playerLabel = isEs ? 'Jugador' : 'Player';
      const hintBtnText = isEs ? 'PISTA' : 'HINT';
      activeGameData.players.forEach((_, i) => {
        const lockedAriaRaw =
          typeof FootyI18n !== 'undefined'
            ? FootyI18n.t('club_connect_hint_aria_locked', { num: i + 1 })
            : isEs
              ? `Pista para Jugador #${i + 1}`
              : `Hint for Player #${i + 1}`;
        const lockedAriaEscaped =
          typeof FootyI18n !== 'undefined' && FootyI18n.escapeAttr
            ? FootyI18n.escapeAttr(lockedAriaRaw)
            : String(lockedAriaRaw).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
        const wrapper = document.createElement('div');
        wrapper.className = 'player-card' + (i === 0 ? ' card-current' : '');
        wrapper.id = `card-wrapper-${i}`;
        wrapper.innerHTML = `
            <div class="card-inner" id="card-inner-${i}">
                <!-- Front: locked -->
                <div class="card-face card-locked card-front flex flex-col items-center justify-center gap-1 p-2 text-center" id="card-front-${i}">
                    <span class="material-symbols-outlined lock-icon" aria-hidden="true">lock</span>
                    <span class="text-[10px] font-mono uppercase tracking-widest fa-locked-text text-center w-full block">${playerLabel} ${i + 1}</span>
                </div>
                <!-- Back: revealed -->
                <div class="card-face card-back card-revealed p-1.5 sm:p-3 flex flex-col items-center justify-between text-center" id="card-revealed-${i}" inert aria-hidden="true">
                    <div class="flex flex-col items-center gap-0.5 w-full">
                        <span class="material-symbols-outlined text-accent text-sm sm:text-lg shrink-0" style="font-variation-settings:'FILL' 1" aria-hidden="true">person</span>
                        <span class="font-bold text-[10px] sm:text-xs leading-snug text-on-background player-name-text w-full break-words text-center" id="card-name-${i}"></span>
                    </div>

                    <div class="flex flex-col items-center justify-center w-full my-1">
                        <button type="button" onclick="revealCardHint(${i})" id="btn-hint-${i}" class="card-hint-btn" aria-label="${lockedAriaEscaped}" disabled>
                            <span class="material-symbols-outlined" style="font-size:10px" aria-hidden="true">lightbulb</span> ${hintBtnText}
                        </button>
                        <div id="hint-details-${i}" class="hidden flex flex-col items-center gap-0.5 w-full">
                            <span class="hint-cell hint-blur text-[8.5px] sm:text-[10px] font-mono text-on-surface-variant/80 leading-tight block break-words text-center w-full" id="card-from-${i}"></span>
                            <span class="hint-cell hint-blur player-fee text-[9px] sm:text-[10px] font-mono font-bold leading-tight block fa-wrap-text text-center w-full" id="card-fee-${i}"></span>
                        </div>
                    </div>
                </div>
            </div>`;
        grid.appendChild(wrapper);
      });
    }

    function revealCard(index) {
      const p = activeGameData.players[index];
      const inner = document.getElementById(`card-inner-${index}`);
      const wrapper = document.getElementById(`card-wrapper-${index}`);
      if (!p || !inner || inner.classList.contains('flipped')) return;

      const isEs = typeof FootyI18n !== 'undefined' && FootyI18n.getLang() === 'es';
      // Populate back face data
      document.getElementById(`card-name-${index}`).textContent = p.player_name;
      document.getElementById(`card-from-${index}`).textContent = isEs
        ? `desde ${p.from_club_name}`
        : `from ${p.from_club_name}`;
      document.getElementById(`card-fee-${index}`).textContent =
        p.transfer_fee > 0
          ? `€${(p.transfer_fee / 1e6).toFixed(1)}m`
          : isEs
            ? 'Libre / No revelado'
            : 'Free/Undisclosed';

      // Expose revealed face and hide locked front face from keyboard & assistive tech
      const frontFace = document.getElementById(`card-front-${index}`);
      if (frontFace) {
        frontFace.inert = true;
        frontFace.setAttribute('inert', '');
        frontFace.setAttribute('aria-hidden', 'true');
      }
      const revealedFace = document.getElementById(`card-revealed-${index}`);
      if (revealedFace) {
        revealedFace.inert = false;
        revealedFace.removeAttribute('inert');
        revealedFace.removeAttribute('aria-hidden');
      }
      const hintBtn = document.getElementById(`btn-hint-${index}`);
      if (hintBtn) {
        hintBtn.disabled = false;
        hintBtn.removeAttribute('disabled');
        const hintAria =
          typeof FootyI18n !== 'undefined'
            ? FootyI18n.t('club_connect_hint_aria', { name: p.player_name || '', num: index + 1 })
            : isEs
              ? `Pista para ${p.player_name || ''} (Jugador #${index + 1})`
              : `Hint for ${p.player_name || ''} (Player #${index + 1})`;
        hintBtn.setAttribute('aria-label', hintAria);
      }

      // Flip card
      setTimeout(
        () => {
          inner.classList.add('flipped');
          wrapper.classList.remove('card-current');
          revealedCount++;
          const nextWrapper = document.getElementById(`card-wrapper-${index + 1}`);
          if (nextWrapper) nextWrapper.classList.add('card-current');
        },
        index === 0 ? 200 : 0
      );
    }

    function revealCardHint(index, silent = false) {
      const btn = document.getElementById(`btn-hint-${index}`);
      const details = document.getElementById(`hint-details-${index}`);
      const fromEl = document.getElementById(`card-from-${index}`);
      const feeEl = document.getElementById(`card-fee-${index}`);
      if (!btn || !details) return;

      if (!silent) {
        FootyUI.trackHint({
          step: index + 1,
          hintType: 'card_details',
          hintText: activeGameData.players[index]?.player_name || '',
          lives: livesCtrl.get(),
        });
      }

      btn.classList.add('hidden');
      details.classList.remove('hidden');
      if (fromEl) fromEl.classList.add('hint-revealed');
      if (feeEl) feeEl.classList.add('hint-revealed');

      if (!silent && !gameOver) {
        const hintToastMsg =
          typeof FootyI18n !== 'undefined' && FootyI18n.t
            ? FootyI18n.t('toast_hint_revealed')
            : document.documentElement.lang === 'es' || location.pathname.includes('/es/')
              ? '¡Pista revelada! 💡'
              : 'Hint revealed! 💡';
        FootyUI.toast(hintToastMsg, 'info', { silentAnnounce: true });
        const fromText = fromEl ? fromEl.textContent.trim() : '';
        const feeText = feeEl ? feeEl.textContent.trim() : '';
        FootyUI.announceHint([fromText, feeText]);
        saveCurrentProgress();
      }
    }

    function markAnswerCards(outcome) {
      for (let i = 0; i < totalPlayers; i++) {
        const revealedEl = document.getElementById(`card-revealed-${i}`);
        if (!revealedEl) continue;
        // Reveal any unrevealed hints automatically at end of game
        revealCardHint(i, true);

        if (outcome === 'won') {
          revealedEl.classList.add('answer-revealed');
        } else {
          revealedEl.classList.add('answer-missed');
        }
      }
    }

    // ─────────────────────────────────────────────────────────
    async function submitGuess() {
      if (gameOver || (livesCtrl && livesCtrl.isDead())) return;
      const input = document.getElementById('guess-input');
      const errEl = document.getElementById('error-message');
      const raw = input.value.trim();
      if (!raw) return;

      const normRaw = FootyUI.normalizeStr(raw);
      const selected = dropdown.getSelected();
      const matched =
        selected ||
        activeClubs.find((c) => {
          const name = typeof c === 'object' && c ? c.name : c;
          return FootyUI.normalizeStr(name) === normRaw;
        }) ||
        (dropdown && typeof dropdown.resolveMatch === 'function'
          ? await dropdown.resolveMatch(raw, { exactOnly: true })
          : null);

      if (!matched) {
        FootyUI.reportCatalogError(dropdown, { entity: 'clubs', errorEl: errEl });
        return;
      }
      errEl.classList.add('hidden');

      input.value = '';
      document.getElementById('autocomplete-list').classList.add('hidden');
      dropdown.clearSelection();

      const guessedName = typeof matched === 'string' ? matched : matched.name || '';
      if (wrongGuesses.has(guessedName)) {
        FootyUI.trackGuess({
          guess: guessedName,
          isCorrect: false,
          isDuplicate: true,
          step: revealedCount,
          target: activeGameData.club,
          lives: livesCtrl.get(),
          score: revealedCount,
          maxScore: totalPlayers,
          extraDetails: 'duplicate guess',
        });
        FootyUI.toast(FootyI18n.t('toast_already_guessed', { name: guessedName }), 'error');
        return;
      }

      guessCount++;
      const normAnswer = FootyUI.normalizeStr(activeGameData.club);
      const normGuess = FootyUI.normalizeStr(guessedName);
      const matchesPrimary = FootyUI.isClubMatch
        ? FootyUI.isClubMatch(matched, answerClubTarget || activeGameData.club)
        : normGuess === normAnswer;
      const matchesOverride = acceptedClubOverrides.some((ovClub) =>
        FootyUI.isClubMatch
          ? FootyUI.isClubMatch(matched, ovClub)
          : normGuess === FootyUI.normalizeStr(ovClub)
      );
      const isMatch = matchesPrimary || matchesOverride;

      if (isMatch) {
        // ✅ Correct!
        FootyUI.trackGuess({
          guess: guessedName,
          isCorrect: true,
          step: revealedCount,
          target: activeGameData.club,
          lives: livesCtrl.get(),
          score: revealedCount,
          maxScore: totalPlayers,
        });
        endGame(true);
      } else {
        // ❌ Wrong — lose a life and reveal next card
        const cardsAtGuess = Math.max(1, revealedCount);
        const allPuzzlePlayers = (activeGameData.players || [])
          .map((p) => (p && p.player_name ? String(p.player_name).trim() : ''))
          .filter(Boolean);
        const revealedPlayers = allPuzzlePlayers.slice(0, cardsAtGuess);
        const remainingLives = Math.max(0, livesCtrl.get() - 1);
        wrongGuesses.add(guessedName);

        FootyUI.trackGuess({
          guess: guessedName,
          isCorrect: false,
          step: cardsAtGuess,
          target: activeGameData.club,
          lives: remainingLives,
          score: cardsAtGuess,
          maxScore: totalPlayers,
        });

        if (varLifecycle) {
          varLifecycle.handleLifeLoss({
            livesCtrl,
            guessName: guessedName,
            onEndGame: () => endGame(false, 'out_of_lives'),
            delayMs: 5800,
          });
        } else {
          livesCtrl.lose();
        }

        if (!livesCtrl.isDead()) {
          // Reveal the next player card
          revealCard(revealedCount);
          saveCurrentProgress();
        }

        FootyUI.showFeedback({
          isCorrect: false,
          title: FootyI18n.t('cc_wrong_club_title', 'WRONG CLUB!'),
          message: FootyI18n.t('cc_wrong_club_msg', { club: guessedName }),
          guess: guessedName,
          gameId: GAME_ID,
          puzzleNum,
          puzzleId,
          theme: 'Club Connect',
          players: allPuzzlePlayers,
          revealedCount: cardsAtGuess,
          context: `Revealed hint players (${revealedPlayers.length}/${allPuzzlePlayers.length || totalPlayers}): ${revealedPlayers.join(', ')}. Verify whether ALL ${allPuzzlePlayers.length || totalPlayers} puzzle players signed for or played senior football for "${guessedName}".`,
          canVar: true,
          livesCtrl,
          onVarAccepted: (res) => handleVarApproved(guessedName, cardsAtGuess, res),
          onVarRejected: () => {
            if (!gameOver && livesCtrl && livesCtrl.isDead() && varLifecycle) {
              varLifecycle.schedulePendingLoss(1000);
            }
          },
        });
      }
    }

    function handleVarApproved(guessedName, cardsAtGuess, res) {
      const applyApproval = () => {
        if (!res || typeof res !== 'object' || res.accepted === false) return false;
        const alreadyAccepted = acceptedClubOverrides.some((c) =>
          FootyUI.isClubMatch
            ? FootyUI.isClubMatch(c, guessedName)
            : FootyUI.normalizeStr(c) === FootyUI.normalizeStr(guessedName)
        );
        if (!alreadyAccepted) acceptedClubOverrides.push(guessedName);
        livesCtrl.add(1, 'var');
        if (wrongGuesses && typeof wrongGuesses.delete === 'function') {
          wrongGuesses.delete(guessedName);
        }
        revealedCount = Math.max(1, Math.min(revealedCount, cardsAtGuess));
        endGame(true);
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

    // ─────────────────────────────────────────────────────────
    function endGame(won, reason = null) {
      if (varLifecycle) varLifecycle.clearPendingLoss();
      gameOver = true;

      // Reveal all remaining cards
      for (let i = revealedCount; i < totalPlayers; i++) revealCard(i);
      setTimeout(() => markAnswerCards(won ? 'won' : 'lost'), 600);

      document.getElementById('fa-guess-panel').style.display = 'none';

      // Score = number of cards needed (1 = perfect, 5 = barely got it / gave up)
      // For losses score = totalPlayers (all revealed, still wrong)
      const score = won ? revealedCount : totalPlayers;
      const livesLeft = livesCtrl ? livesCtrl.get() : 0;
      const resolvedReason = !won ? reason || (livesLeft > 0 ? 'give_up' : 'out_of_lives') : null;

      const stats = storage.recordResult(
        puzzleNum,
        won,
        score,
        totalPlayers,
        isBackInTime,
        won ? 'win' : 'loss',
        {
          lives: livesLeft,
          ...(resolvedReason ? { outcomeReason: resolvedReason } : {}),
        }
      );
      const bitLinks = isBackInTime
        ? []
        : FootyUI.buildBackInTimeLinks(GAME_ID, maxBackDays, storage);

      setTimeout(() => {
        showResultModal(won, score, stats, bitLinks, false, resolvedReason);
        if (bitLinks.length) document.getElementById('bit-wrapper').classList.remove('hidden');
      }, 750);
    }

    function showResultModal(won, score, stats, bitLinks, isRestore = false, outcomeReason = null) {
      // Populate the answer block (mystery club name)
      const answerBlock = document.getElementById('modal-answer-block');
      if (answerBlock) answerBlock.classList.remove('hidden');
      const clubEl = document.getElementById('modal-club-name');
      if (clubEl) clubEl.textContent = activeGameData.club;

      const answerLabel = document.getElementById('modal-answer-label');
      if (answerLabel) {
        answerLabel.textContent = won
          ? FootyI18n.t('cc_mystery_club_label', 'THE MYSTERY CLUB')
          : FootyI18n.t('cc_mystery_club_was_label', 'THE MYSTERY CLUB WAS');
      }

      // "Guessed In" stat
      const guessedInEl = document.getElementById('modal-guessed-in');
      if (guessedInEl) {
        if (won) {
          guessedInEl.textContent =
            score === 1
              ? FootyI18n.t('cc_one_card', '1 card')
              : FootyI18n.t('cc_many_cards', { count: score });
        } else {
          guessedInEl.textContent = '—';
        }
      }

      const bestEl = document.getElementById('modal-best');
      if (bestEl) bestEl.textContent = stats.bestStreak;

      // Custom emoji share grid: misses (🟥), correct card (🟩), unrevealed (⬛)
      const emojiCells = [];
      for (let i = 0; i < totalPlayers; i++) {
        if (won) {
          if (i < score - 1) emojiCells.push('🟥');
          else if (i === score - 1) emojiCells.push('🟩');
          else emojiCells.push('⬛');
        } else {
          emojiCells.push('🟥');
        }
      }
      const customEmojiGrid = emojiCells.join('');

      let modalMessage;
      if (won) {
        if (score === 1) {
          modalMessage = FootyI18n.t('cc_win_first_msg', { club: activeGameData.club });
        } else if (score === totalPlayers) {
          modalMessage = FootyI18n.t('cc_win_final_msg', { club: activeGameData.club });
        } else {
          modalMessage = FootyI18n.t('cc_win_reveals_msg', { club: activeGameData.club, score });
        }
      } else {
        modalMessage = FootyI18n.t(isActiveLeagueMode() ? 'cc_loss_msg_league' : 'cc_loss_msg', {
          club: activeGameData.club,
        });
      }

      const livesLeft = livesCtrl ? livesCtrl.get() : 0;
      const resolvedOutcomeReason = !won
        ? outcomeReason || (livesLeft > 0 ? 'give_up' : 'out_of_lives')
        : null;

      modal.show({
        isRestore,
        gameId: GAME_ID,
        won,
        ...(resolvedOutcomeReason ? { outcomeReason: resolvedOutcomeReason } : {}),
        title: won
          ? FootyI18n.t('cc_connected_title', 'CONNECTED!')
          : FootyI18n.t('top10_game_over_title', 'GAME OVER'),
        message: modalMessage,
        score,
        maxScore: totalPlayers,
        lives: livesLeft,
        initialLives: INITIAL_LIVES,
        streak: stats.streak,
        targetName: activeGameData.club,
        targetType: 'club',
        extraText: activeGameData.club,
        customEmojiGrid: customEmojiGrid,
        backInTimeLinks: bitLinks,
      });
    }
  }
);
