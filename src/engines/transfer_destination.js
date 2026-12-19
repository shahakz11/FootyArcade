// ── Game constants ─────────────────────────────────────────
const GAME_ID = 'transfer_destination';
const ACCENT_HEX = '#39ff14';
const INITIAL_LIVES = 5;

// ── Injected data (replaced by fetch_daily.py) ─────────────
FootyUI.bootGamePermalink(
  {
    gameId: GAME_ID,
    embeddedData:
      typeof DAILY_DESTINATION_GAME !== 'undefined'
        ? DAILY_DESTINATION_GAME
        : {
            player_name: 'Cristiano Ronaldo',
            nationality: 'Portugal',
            position: 'Attack',
            transfers: [],
          },
    embeddedPuzzleNum: typeof PUZZLE_NUMBER !== 'undefined' ? PUZZLE_NUMBER : 0,
    embeddedPuzzleId: typeof PUZZLE_ID !== 'undefined' ? PUZZLE_ID : undefined,
    embeddedIsBackInTime: typeof IS_BACK_IN_TIME !== 'undefined' ? IS_BACK_IN_TIME : false,
    embeddedDayOffset: typeof DAY_OFFSET !== 'undefined' ? DAY_OFFSET : 0,
    maxBackDays: typeof MAX_BACK_DAYS !== 'undefined' ? MAX_BACK_DAYS : 7,
  },
  ({ gameData: activeGameData, puzzleNum, puzzleId: bootPuzzleId, isBackInTime, dayOffset }) => {
    const puzzleId = bootPuzzleId !== undefined ? bootPuzzleId : puzzleNum;
    const rawClubs = typeof ALL_CLUBS !== 'undefined' ? ALL_CLUBS : [];
    const allClubs = rawClubs.map((c) =>
      typeof c === 'object' && c ? c : { name: c, aliases: [] }
    );
    // Ensure all clubs from the active puzzle are guaranteed to be in allClubs (deduplicated by club_id / isClubMatch)
    if (activeGameData && Array.isArray(activeGameData.transfers)) {
      const ensurePuzzleClub = (clubName, clubId) => {
        if (!clubName) return;
        const targetObj = clubId != null ? { name: clubName, club_id: clubId } : clubName;
        const exists = allClubs.some(
          (c) =>
            (clubId != null && c.club_id != null && String(c.club_id) === String(clubId)) ||
            (typeof FootyUI !== 'undefined' && FootyUI.isClubMatch
              ? FootyUI.isClubMatch(c, targetObj)
              : c.name === clubName)
        );
        if (!exists) {
          allClubs.push(
            clubId != null
              ? { name: clubName, club_id: clubId, aliases: [] }
              : { name: clubName, aliases: [] }
          );
        }
      };
      activeGameData.transfers.forEach((tr) => {
        ensurePuzzleClub(tr.from_club_name, tr.from_club_id);
        ensurePuzzleClub(tr.to_club_name, tr.to_club_id);
      });
    }
    const maxBackDays = typeof MAX_BACK_DAYS !== 'undefined' ? MAX_BACK_DAYS : 7;
    const gameNote = typeof GAME_NOTE !== 'undefined' ? GAME_NOTE : '';

    // ── Game state ─────────────────────────────────────────────
    let activeStep = 0;
    let score = 0;
    let gameOver = false;
    let pendingLossTimer = null;
    let suppressAutoDead = false;
    let revealedSteps = new Set();

    function clearPendingLoss() {
      if (pendingLossTimer) {
        clearTimeout(pendingLossTimer);
        pendingLossTimer = null;
      }
    }

    function canOfferVarForGuess(guessName) {
      const state =
        typeof FootyUI.getVarState === 'function' ? FootyUI.getVarState() : FootyUI.varState;
      if (!guessName || !state) return false;
      const norm = FootyUI.normalizeStr(guessName);
      return (
        state.tokens > 0 &&
        state.successfulUses < state.maxSuccess &&
        !state.checkedPlayers.has(norm)
      );
    }

    function schedulePendingLoss(delayMs = 5800) {
      clearPendingLoss();
      pendingLossTimer = setTimeout(() => {
        pendingLossTimer = null;
        if (gameOver || !livesCtrl || !livesCtrl.isDead()) return;
        if (document.querySelector('.fa-var-modal-backdrop')) {
          schedulePendingLoss(1000);
          return;
        }
        endGame(false);
      }, delayMs);
    }

    // ── FootyUI components ─────────────────────────────────────
    FootyUI.initAccentColor(ACCENT_HEX);
    const storage = new FootyUI.FootyStorage(GAME_ID);
    const wrongGuesses = new FootyUI.FootyWrongGuesses(
      'wrong-guesses-section',
      'wrong-guesses-container'
    );
    let livesCtrl, dropdown, modal;

    // ── Init ───────────────────────────────────────────────────
    (document.readyState === 'loading'
      ? (fn) => document.addEventListener('DOMContentLoaded', fn)
      : (fn) => fn())(() => {
      livesCtrl = new FootyUI.FootyLives({
        counterId: 'lives-counter',
        heartId: 'fa-heart-icon',
        initial: INITIAL_LIVES,
        addBtnId: 'add-life-btn',
        isGameOver: () => gameOver,
        onDead: () => {
          if (!suppressAutoDead && !gameOver) endGame(false);
        },
      });

      dropdown = new FootyUI.FootyDropdown({
        catalogType: 'clubs',
        inputId: 'guess-input',
        listId: 'autocomplete-list',
        data: allClubs,
        labelFn: (c) => (typeof c === 'object' && c ? c.name : c),
        isUsedFn: (c) => {
          const name = typeof c === 'object' && c ? c.name : c;
          return Boolean(
            name && wrongGuesses && typeof wrongGuesses.has === 'function' && wrongGuesses.has(name)
          );
        },
      });

      modal = new FootyUI.FootyModal({
        modalId: 'result-modal',
        iconId: 'modal-icon',
        titleId: 'modal-title',
        messageId: 'modal-message',
        scoreId: 'modal-score',
        streakId: 'modal-streak',
        extraInfoId: 'modal-player-name',
        backInTimeContainerId: 'back-in-time-container',
      });

      initUI();
      renderTimeline();
      updateStepState();
      checkAlreadyPlayed();
      if (!gameOver) {
        restoreInProgressState();
      }
      if (typeof FootyUI.syncPuzzleOverrides === 'function') {
        FootyUI.syncPuzzleOverrides(GAME_ID, puzzleId, (overrides) => {
          if (!Array.isArray(overrides) || !Array.isArray(activeGameData.transfers)) return;
          overrides.forEach((ov) => {
            const clubName = String(ov.player_name || ov.from_club || ov.club || '').trim();
            if (!clubName) return;
            let targetStepNum = parseInt(ov.step_number, 10) || 0;
            if (!(targetStepNum > 0)) {
              const hintText = [ov.reason, ov.stat].filter(Boolean).join(' ');
              const stepMatch = hintText.match(/step\s*(\d+)/i);
              if (stepMatch) targetStepNum = parseInt(stepMatch[1], 10) || 0;
            }
            const matchedTransfers =
              targetStepNum > 0 && activeGameData.transfers[targetStepNum - 1]
                ? [activeGameData.transfers[targetStepNum - 1]]
                : ov.to_club
                  ? activeGameData.transfers.filter((tr) =>
                      FootyUI.isClubMatch
                        ? FootyUI.isClubMatch(tr.to_club_name, ov.to_club)
                        : FootyUI.normalizeStr(tr.to_club_name) === FootyUI.normalizeStr(ov.to_club)
                    )
                  : [];
            if (matchedTransfers.length === 0) return;
            matchedTransfers.forEach((tr) => {
              if (!Array.isArray(tr.accepted_clubs)) tr.accepted_clubs = [];
              const exists = tr.accepted_clubs.some((c) =>
                FootyUI.isClubMatch
                  ? FootyUI.isClubMatch(c, clubName)
                  : FootyUI.normalizeStr(c) === FootyUI.normalizeStr(clubName)
              );
              if (!exists) tr.accepted_clubs.push(clubName);
            });
            const inPool = allClubs.some((c) =>
              FootyUI.isClubMatch
                ? FootyUI.isClubMatch(c, clubName)
                : FootyUI.normalizeStr(typeof c === 'object' && c ? c.name : c) ===
                  FootyUI.normalizeStr(clubName)
            );
            if (!inPool) allClubs.push({ name: clubName, aliases: [] });
          });
        });
      }

      document.getElementById('submit-btn').addEventListener('click', submitGuess);
      document.getElementById('guess-input').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          const list = document.getElementById('autocomplete-list');
          if (list.classList.contains('hidden')) submitGuess();
        }
      });
      document.getElementById('give-up-btn').addEventListener('click', () => {
        if (gameOver) return;
        FootyUI.confirm({
          title: FootyI18n.t('top10_give_up_title', 'GIVE UP?'),
          message: FootyI18n.t(
            'td_give_up_msg',
            'Are you sure you want to give up and reveal the full career path?'
          ),
          confirmText: FootyI18n.t('top10_give_up_confirm', 'GIVE UP'),
          cancelText: FootyI18n.t('top10_give_up_cancel', 'KEEP PLAYING'),
          onConfirm: () => {
            FootyUI.trackGiveUp({
              step: activeStep + 1,
              score: score,
              maxScore: activeGameData.transfers.length,
              lives: livesCtrl.get(),
              target: activeGameData.player_name,
            });
            endGame(false);
          },
        });
      });
      document.getElementById('reveal-btn').addEventListener('click', () => {
        if (gameOver) return;
        FootyUI.confirm({
          title: FootyI18n.t('td_reveal_step_title', 'REVEAL STEP?'),
          message: FootyI18n.t(
            'td_reveal_step_msg',
            'Are you sure you want to reveal the previous club for this step? It will count as unsolved/incorrect.'
          ),
          confirmText: FootyI18n.t('top10_reveal_player_confirm', 'REVEAL'),
          cancelText: FootyI18n.t('top10_reveal_player_cancel', 'CANCEL'),
          onConfirm: () => {
            const revealedClub = activeGameData.transfers[activeStep]?.from_club_name || '';
            FootyUI.trackHint({
              step: activeStep + 1,
              hintType: 'step_reveal',
              hintText: revealedClub,
              lives: livesCtrl.get(),
            });
            revealedSteps.add(activeStep);
            activeStep++;
            wrongGuesses.clear();
            updateStepState();
            const hintToastMsg =
              typeof FootyI18n !== 'undefined' && FootyI18n.t
                ? FootyI18n.t('toast_hint_revealed')
                : document.documentElement.lang === 'es' || location.pathname.includes('/es/')
                  ? '¡Pista revelada! 💡'
                  : 'Hint revealed! 💡';
            FootyUI.toast(hintToastMsg, 'info', { silentAnnounce: true });
            if (revealedClub) {
              FootyUI.announceReveal(revealedClub, { type: 'step' });
            }
            checkWinLoss();
            saveCurrentProgress();
          },
        });
      });
    });

    function checkAlreadyPlayed() {
      const result = storage.getPuzzleResult(puzzleNum, isBackInTime);
      if (!result) return;

      gameOver = true;
      const total = activeGameData.transfers.length;
      score = Math.min(result.score, total);
      activeStep = total;
      document.getElementById('progress-counter').textContent = score;
      document.getElementById('total-steps-counter').textContent = total;

      // Reveal all steps
      activeGameData.transfers.forEach((tr, i) => {
        const redFrom = document.getElementById(`redacted-from-${i}`);
        const revFrom = document.getElementById(`revealed-from-${i}`);
        const redDest = document.getElementById(`redacted-dest-${i}`);
        const revDest = document.getElementById(`revealed-dest-${i}`);
        const card = document.getElementById(`step-card-${i}`);

        if (card) card.style.opacity = '1';
        redFrom?.classList.add('hidden');
        revFrom?.classList.remove('hidden');
        redDest?.classList.add('hidden');
        if (revDest) revDest.classList.remove('hidden');
      });

      // Hide guess panel
      const guessPanel = document.getElementById('fa-guess-panel');
      if (guessPanel) guessPanel.style.display = 'none';

      // Show result modal
      const stats = storage.getStats();
      const bitLinks = isBackInTime
        ? []
        : FootyUI.buildBackInTimeLinks(GAME_ID, maxBackDays, storage, puzzleNum);
      const isPartial = result.outcome === 'partial' || (!result.won && score > 0 && score < total);
      const outcome = result.outcome || (result.won ? 'win' : isPartial ? 'partial' : 'loss');

      const t = (key, params, fallback) =>
        typeof FootyI18n !== 'undefined' && FootyI18n.t ? FootyI18n.t(key, params) : fallback;

      modal.show({
        isRestore: true,
        gameId: GAME_ID,
        won: result.won,
        outcome,
        isPartial,
        title: result.won
          ? t('td_career_solved_title', null, 'CAREER SOLVED!')
          : isPartial
            ? t('td_career_survived_title', null, 'CAREER SURVIVED!')
            : t('top10_game_over_title', null, 'GAME OVER'),
        message: result.won
          ? t('top10_already_completed_msg', null, 'You have already completed this puzzle.')
          : t(
              'top10_already_played_msg',
              { score, total },
              `You already played this puzzle. Final score: ${score} / ${total}.`
            ),
        score: score,
        maxScore: total,
        lives: livesCtrl.get(),
        initialLives: INITIAL_LIVES,
        streak: stats.streak,
        targetName: activeGameData.player_name,
        targetType: 'player',
        extraText: activeGameData.player_name,
        backInTimeLinks: bitLinks,
      });

      if (bitLinks.length) document.getElementById('bit-wrapper')?.classList.remove('hidden');
    }

    function saveCurrentProgress() {
      if (gameOver) return;
      storage.saveInProgress(
        puzzleNum,
        {
          activeStep: activeStep,
          score: score,
          lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
          revealedSteps: Array.from(revealedSteps),
          wrongGuesses: wrongGuesses ? wrongGuesses.getAll() : [],
        },
        isBackInTime
      );
    }

    function restoreInProgressState() {
      const saved = storage.getInProgress(puzzleNum, isBackInTime);
      if (!saved) return;

      if (typeof saved.activeStep === 'number') {
        activeStep = saved.activeStep;
      }
      if (typeof saved.score === 'number') {
        score = saved.score;
        const progEl = document.getElementById('progress-counter');
        if (progEl) progEl.textContent = score;
      }
      if (typeof saved.lives === 'number' && livesCtrl) {
        livesCtrl.set(saved.lives);
      }
      if (Array.isArray(saved.revealedSteps)) {
        saved.revealedSteps.forEach((s) => revealedSteps.add(s));
      }
      if (Array.isArray(saved.wrongGuesses) && wrongGuesses) {
        wrongGuesses.restore(saved.wrongGuesses);
      }

      updateStepState();
    }

    function initUI() {
      document.getElementById('puzzle-badge').textContent = isBackInTime
        ? FootyI18n.t('puzzle_badge_past', { num: puzzleNum })
        : `PUZZLE #${puzzleNum}`;
      document.getElementById('player-position-badge').textContent = activeGameData.position;
      document.getElementById('player-nat-badge').textContent = activeGameData.nationality;
      document.getElementById('player-name-display').textContent = activeGameData.player_name;
      document.getElementById('total-steps-counter').textContent = activeGameData.transfers.length;
      document.getElementById('progress-counter').textContent = score;

      // Show game note if available
      FootyUI.initGameNote(gameNote);

      // Initialize header navigation
      FootyUI.initDayNavigation({
        gameId: GAME_ID,
        puzzleNum,
        dayOffset,
        maxBackDays,
        isBackInTime,
      });
    }

    function renderTimeline() {
      const container = document.getElementById('timeline-container');
      container.innerHTML = '';
      activeGameData.transfers.forEach((tr, i) => {
        const year = tr.transfer_date.split('-')[0];
        const card = document.createElement('div');
        card.id = `step-card-${i}`;
        card.className =
          'relative flex gap-3 items-start transition-all duration-300 opacity-30 select-none pointer-events-none';
        card.innerHTML = `
            <div class="relative z-10 flex items-center justify-center w-10 h-10 rounded-full border border-white/10 bg-surface text-on-surface-variant font-mono font-bold text-xs shrink-0 transition-colors" id="step-badge-${i}">
                ${i + 1}
            </div>
            <div class="flex-grow bg-surface border border-white/5 rounded-2xl p-4 space-y-2 relative overflow-hidden transition-all" id="step-content-${i}">
                <div class="flex justify-between items-center gap-2 text-[10px] text-on-surface-variant font-mono">
                    <span>${FootyI18n.t('td_season_label', { year })}</span>
                    <div class="flex items-center gap-2">
                        <span id="step-outcome-${i}" class="hidden"></span>
                        <span class="text-accent font-bold">${FootyUI.formatFee(tr.transfer_fee, tr.transfer_type)}</span>
                    </div>
                </div>
                <div class="grid grid-cols-5 gap-2 items-center">
                    <div class="col-span-2 min-w-0">
                        <span class="text-[8px] uppercase font-mono tracking-wider text-on-surface-variant block">FROM</span>
                        <span class="block h-5 w-full rounded shimmer" id="redacted-from-${i}"></span>
                        <span class="font-bold text-accent text-xs md:text-sm fa-wrap-club-name hidden" id="revealed-from-${i}">${tr.from_club_name}</span>
                    </div>
                    <div class="col-span-1 text-center text-on-surface-variant">
                        <span class="material-symbols-outlined text-base" aria-hidden="true">arrow_forward</span>
                    </div>
                    <div class="col-span-2 min-w-0">
                        <span class="text-[8px] uppercase font-mono tracking-wider text-on-surface-variant block">TO</span>
                        <span class="block h-5 w-full rounded shimmer" id="redacted-dest-${i}"></span>
                        <span class="font-bold text-white text-xs md:text-sm hidden fa-wrap-club-name" id="revealed-dest-${i}">${tr.to_club_name}</span>
                    </div>
                </div>
            </div>
        `;
        container.appendChild(card);
      });
    }

    function updateStepState() {
      if (gameOver) return;
      activeGameData.transfers.forEach((_, i) => {
        const card = document.getElementById(`step-card-${i}`);
        const badge = document.getElementById(`step-badge-${i}`);
        const content = document.getElementById(`step-content-${i}`);
        const redFrom = document.getElementById(`redacted-from-${i}`);
        const revFrom = document.getElementById(`revealed-from-${i}`);
        const redDest = document.getElementById(`redacted-dest-${i}`);
        const revDest = document.getElementById(`revealed-dest-${i}`);
        const outcomeEl = document.getElementById(`step-outcome-${i}`);

        if (i < activeStep) {
          // Completed
          card.style.opacity = '1';
          card.style.pointerEvents = 'auto';
          if (revealedSteps.has(i)) {
            badge.className =
              'relative z-10 flex items-center justify-center w-10 h-10 rounded-full border border-error bg-error/10 text-error font-mono font-bold text-xs shrink-0';
            content.className =
              'flex-grow bg-surface border border-error/20 rounded-2xl p-4 space-y-2 relative overflow-hidden bg-error/[0.02]';
            revFrom.classList.add('text-error/85');
            if (outcomeEl && FootyUI.renderOutcomeBadge) {
              outcomeEl.innerHTML = FootyUI.renderOutcomeBadge('revealed', { compact: true });
              outcomeEl.classList.remove('hidden');
            }
          } else {
            badge.className =
              'relative z-10 flex items-center justify-center w-10 h-10 rounded-full border border-accent bg-accent/10 text-accent font-mono font-bold text-xs shrink-0';
            content.className =
              'flex-grow bg-surface border border-accent/20 rounded-2xl p-4 space-y-2 relative overflow-hidden';
            revFrom.classList.remove('text-error/85');
            if (outcomeEl && FootyUI.renderOutcomeBadge) {
              outcomeEl.innerHTML = FootyUI.renderOutcomeBadge('solved', { compact: true });
              outcomeEl.classList.remove('hidden');
            }
          }
          redFrom.classList.add('hidden');
          revFrom.classList.remove('hidden');
          redDest.classList.add('hidden');
          revDest.classList.remove('hidden');
        } else if (i === activeStep) {
          // Active
          card.style.opacity = '1';
          card.style.pointerEvents = 'auto';
          badge.className =
            'relative z-10 flex items-center justify-center w-10 h-10 rounded-full border-2 border-accent bg-surface text-accent font-mono font-bold text-xs shrink-0 scale-105 shadow-lg';
          content.className =
            'flex-grow bg-surface-container-high border border-white/20 rounded-2xl p-4 space-y-2 relative overflow-hidden';
          if (outcomeEl) {
            outcomeEl.innerHTML = '';
            outcomeEl.classList.add('hidden');
          }
          // Show TO (revealed), hide FROM (redacted for user to guess)
          redDest.classList.add('hidden');
          revDest.classList.remove('hidden');
          redFrom.classList.remove('hidden');
          revFrom.classList.add('hidden');
          // Update guess label
          document.getElementById('active-step-label').textContent = FootyI18n.t(
            'td_guess_club_before',
            { club: activeGameData.transfers[i].to_club_name.toUpperCase() }
          );
        } else {
          // Locked future
          card.style.opacity = '1';
          card.style.pointerEvents = 'none';
          badge.className =
            'relative z-10 flex items-center justify-center w-10 h-10 rounded-full border fa-locked-surface fa-locked-text font-mono font-bold text-xs shrink-0';
          content.className =
            'flex-grow fa-locked-surface border rounded-2xl p-4 space-y-2 relative overflow-hidden';
          if (outcomeEl) {
            outcomeEl.innerHTML = '';
            outcomeEl.classList.add('hidden');
          }
          // Hide both FROM and TO so answers never leak
          redFrom.classList.remove('hidden');
          revFrom.classList.add('hidden');
          redDest.classList.remove('hidden');
          revDest.classList.add('hidden');
        }
      });
    }

    async function submitGuess() {
      if (gameOver || (livesCtrl && livesCtrl.isDead())) return;
      const input = document.getElementById('guess-input');
      const errEl = document.getElementById('error-message');
      const rawGuess = input.value.trim();
      if (!rawGuess) return;

      const normRaw = FootyUI.normalizeStr(rawGuess);
      const selected = dropdown.getSelected();
      const matched =
        selected ||
        allClubs.find((c) => {
          const name = typeof c === 'object' && c ? c.name : c;
          return FootyUI.normalizeStr(name) === normRaw;
        }) ||
        (dropdown && typeof dropdown.resolveMatch === 'function'
          ? await dropdown.resolveMatch(rawGuess, { exactOnly: true })
          : null);
      if (!matched) {
        FootyUI.reportCatalogError(dropdown, { entity: 'clubs', errorEl: errEl });
        return;
      }
      errEl.classList.add('hidden');

      input.value = '';
      document.getElementById('autocomplete-list').classList.add('hidden');
      dropdown.clearSelection();

      const guessedName = typeof matched === 'object' && matched ? matched.name : matched;

      const alreadyWrong = wrongGuesses.has(guessedName);
      if (alreadyWrong) {
        FootyUI.trackGuess({
          guess: guessedName,
          isCorrect: false,
          isDuplicate: true,
          step: activeStep + 1,
          target: activeGameData.transfers[activeStep]?.from_club_name || '',
          lives: livesCtrl.get(),
          score: score,
          maxScore: activeGameData.transfers.length,
          extraDetails: 'duplicate guess',
        });
        FootyUI.toast(FootyI18n.t('toast_already_guessed', { name: guessedName }), 'error');
        return;
      }

      const activeTransfer = activeGameData.transfers[activeStep];
      const targetClub = activeTransfer.from_club_name;
      const targetClubObj =
        activeTransfer.from_club_id != null
          ? { name: targetClub, club_id: activeTransfer.from_club_id }
          : targetClub;
      const matchesPrimary = FootyUI.isClubMatch
        ? FootyUI.isClubMatch(matched, targetClubObj)
        : FootyUI.normalizeStr(guessedName) === FootyUI.normalizeStr(targetClub);
      const matchesOverride =
        Array.isArray(activeTransfer.accepted_clubs) &&
        activeTransfer.accepted_clubs.some((ovClub) =>
          FootyUI.isClubMatch
            ? FootyUI.isClubMatch(matched, ovClub)
            : FootyUI.normalizeStr(guessedName) === FootyUI.normalizeStr(ovClub)
        );
      const isMatch = matchesPrimary || matchesOverride;

      if (isMatch) {
        FootyUI.trackGuess({
          guess: guessedName,
          isCorrect: true,
          step: activeStep + 1,
          target: targetClub,
          lives: livesCtrl.get(),
          score: score + 1,
          maxScore: activeGameData.transfers.length,
        });
        wrongGuesses.clear();
        score++;
        activeStep++;
        document.getElementById('progress-counter').textContent = score;

        FootyUI.showFeedback({
          isCorrect: true,
          title: FootyI18n.t('top10_correct_title', 'CORRECT!'),
          message: FootyI18n.t('td_correct_club_msg', { club: guessedName }),
        });

        // Flash correct glow on the just-completed card
        const doneContent = document.getElementById(`step-content-${activeStep - 1}`);
        if (doneContent) {
          doneContent.classList.add('correct-glow');
          setTimeout(() => doneContent.classList.remove('correct-glow'), 1500);
        }

        updateStepState();
        checkWinLoss();
        saveCurrentProgress();
      } else {
        const guessStepIdx = activeStep;
        const stepNumber = guessStepIdx + 1;
        const transferYear = (activeTransfer.transfer_date || '').split('-')[0] || '';
        const destClub = activeTransfer.to_club_name || '';
        const isFinalLife = livesCtrl.get() <= 1;
        const varAvailableOnFinalLife = isFinalLife && canOfferVarForGuess(guessedName);

        wrongGuesses.add(guessedName);
        const remainingLives = Math.max(0, livesCtrl.get() - 1);
        FootyUI.trackGuess({
          guess: guessedName,
          isCorrect: false,
          step: stepNumber,
          target: targetClub,
          lives: remainingLives,
          score: score,
          maxScore: activeGameData.transfers.length,
        });
        suppressAutoDead = varAvailableOnFinalLife;
        livesCtrl.lose();
        suppressAutoDead = false;
        if (!livesCtrl.isDead()) {
          saveCurrentProgress();
        } else if (varAvailableOnFinalLife) {
          schedulePendingLoss(5800);
        }

        FootyUI.showFeedback({
          isCorrect: false,
          title: FootyI18n.t('top10_incorrect_title', 'INCORRECT!'),
          message: FootyI18n.t('td_incorrect_club_msg', { club: guessedName }),
          guess: guessedName,
          gameId: GAME_ID,
          puzzleNum,
          puzzleId,
          step_number: stepNumber,
          theme: activeGameData.player_name,
          context: `Transfer Destination Step ${stepNumber}${transferYear ? ` (${transferYear})` : ''}: ${activeGameData.player_name} transferred TO ${destClub}. Player guessed "${guessedName}" as the previous club (FROM club) immediately before joining ${destClub}.`,
          canVar: true,
          onVarAccepted: (res) => handleVarApproved(guessedName, guessStepIdx, res),
          onVarRejected: () => {
            if (!gameOver && livesCtrl && livesCtrl.isDead()) {
              schedulePendingLoss(1000);
            }
          },
        });

        // livesCtrl.onDead fires endGame if at 0 (unless deferred for final-life VAR)
        if (!livesCtrl.isDead()) checkWinLoss();
      }
    }

    function handleVarApproved(guessedClub, stepIdx, res) {
      if (
        gameOver ||
        stepIdx !== activeStep ||
        !res ||
        typeof res !== 'object' ||
        res.accepted === false
      ) {
        return false;
      }
      clearPendingLoss();
      livesCtrl.add(1, 'var');
      if (wrongGuesses && typeof wrongGuesses.delete === 'function') {
        wrongGuesses.delete(guessedClub);
      }
      wrongGuesses.clear();
      score++;
      activeStep++;
      const progEl = document.getElementById('progress-counter');
      if (progEl) progEl.textContent = score;

      const doneContent = document.getElementById(`step-content-${activeStep - 1}`);
      if (doneContent) {
        doneContent.classList.add('correct-glow');
        setTimeout(() => doneContent.classList.remove('correct-glow'), 1500);
      }

      updateStepState();
      checkWinLoss();
      saveCurrentProgress();
      return true;
    }

    function checkWinLoss() {
      if (livesCtrl.isDead()) {
        endGame(false);
        return;
      }
      if (activeStep >= activeGameData.transfers.length) {
        endGame(score >= activeGameData.transfers.length);
      }
    }

    function endGame(won) {
      clearPendingLoss();
      gameOver = true;

      // Reveal all remaining steps
      activeGameData.transfers.forEach((tr, i) => {
        const redFrom = document.getElementById(`redacted-from-${i}`);
        const revFrom = document.getElementById(`revealed-from-${i}`);
        const redDest = document.getElementById(`redacted-dest-${i}`);
        const revDest = document.getElementById(`revealed-dest-${i}`);
        const card = document.getElementById(`step-card-${i}`);
        const content = document.getElementById(`step-content-${i}`);
        const badge = document.getElementById(`step-badge-${i}`);
        const outcomeEl = document.getElementById(`step-outcome-${i}`);

        if (card) card.style.opacity = '1';
        redFrom?.classList.add('hidden');
        revFrom?.classList.remove('hidden');
        redDest?.classList.add('hidden');
        revDest?.classList.remove('hidden');
        const stepStatus =
          i < activeStep ? (revealedSteps.has(i) ? 'revealed' : 'solved') : 'missed';
        if (outcomeEl && FootyUI.renderOutcomeBadge) {
          outcomeEl.innerHTML = FootyUI.renderOutcomeBadge(stepStatus, { compact: true });
          outcomeEl.classList.remove('hidden');
        }
        if (revFrom) {
          if (i >= activeStep || revealedSteps.has(i)) {
            revFrom.classList.add('text-error/85');
            content?.classList.add('border-error/20', 'bg-error/[0.02]');
            if (revealedSteps.has(i)) {
              badge?.classList.replace('border-accent', 'border-error');
              badge?.classList.replace('bg-accent/10', 'bg-error/10');
              badge?.classList.replace('text-accent', 'text-error');
            }
          }
        }
      });

      document.getElementById('fa-guess-panel').style.display = 'none';

      const total = activeGameData.transfers.length;
      const isPartial = !won && score >= total / 2;
      const outcome = won ? 'win' : isPartial ? 'partial' : 'loss';

      const stats = storage.recordResult(puzzleNum, won, score, total, isBackInTime, outcome);
      document.getElementById('modal-best').textContent = stats.bestStreak;

      const bitLinks = isBackInTime
        ? []
        : FootyUI.buildBackInTimeLinks(GAME_ID, maxBackDays, storage);

      const modalTitle = won
        ? FootyI18n.t('td_career_solved_title', 'CAREER SOLVED!')
        : isPartial
          ? FootyI18n.t('td_career_survived_title', 'CAREER SURVIVED!')
          : FootyI18n.t('top10_game_over_title', 'GAME OVER');
      const modalMsg = won
        ? FootyI18n.t('td_win_msg', 'Brilliant! You predicted the complete transfer trajectory.')
        : isPartial
          ? FootyI18n.t('td_partial_msg', { score, total })
          : FootyI18n.t('td_loss_msg', "You couldn't predict the entire career path.");

      modal.show({
        gameId: GAME_ID,
        won,
        outcome,
        isPartial,
        title: modalTitle,
        message: modalMsg,
        score,
        maxScore: total,
        lives: livesCtrl.get(),
        initialLives: INITIAL_LIVES,
        streak: stats.streak,
        targetName: activeGameData.player_name,
        targetType: 'player',
        extraText: activeGameData.player_name,
        backInTimeLinks: bitLinks,
      });

      if (bitLinks.length) document.getElementById('bit-wrapper').classList.remove('hidden');
    }
  }
);
