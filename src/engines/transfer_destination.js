const tr = (key, fallback, vars) => {
  if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.tr === 'function') {
    return FootyI18n.tr(key, fallback, vars);
  }
  if (!vars || typeof fallback !== 'string') return fallback;
  return fallback.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
};

// ── Game constants ─────────────────────────────────────────
const GAME_ID = 'transfer_destination';
const ACCENT_HEX = '#059669';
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
  },
  ({
    gameData: initialGameData,
    puzzleNum: initialPuzzleNum,
    puzzleId: bootPuzzleId,
    isBackInTime,
    dayOffset,
    maxBackDays = 7,
    isCustomPuzzle = false,
    customPuzzleMeta = null,
  }) => {
    let activeGameData = initialGameData;
    let puzzleNum = initialPuzzleNum;
    const initialPuzzleId = bootPuzzleId !== undefined ? bootPuzzleId : initialPuzzleNum;
    let puzzleId = initialPuzzleId;
    const rawClubs = typeof ALL_CLUBS !== 'undefined' ? ALL_CLUBS : [];
    const allClubs = rawClubs.map((c) =>
      typeof c === 'object' && c ? c : { name: c, aliases: [] }
    );
    // Ensure all clubs from the active puzzle are guaranteed to be in allClubs (deduplicated by club_id / isClubMatch)
    function ensurePuzzleClubs(gameData) {
      if (!gameData || !Array.isArray(gameData.transfers)) return;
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
      gameData.transfers.forEach((tr) => {
        ensurePuzzleClub(tr.from_club_name, tr.from_club_id);
        ensurePuzzleClub(tr.to_club_name, tr.to_club_id);
      });
    }
    ensurePuzzleClubs(activeGameData);
    const gameNote = typeof GAME_NOTE !== 'undefined' ? GAME_NOTE : '';

    // ── Game state ─────────────────────────────────────────────
    let activeStep = 0;
    let score = 0;
    let gameOver = false;
    let revealedSteps = new Set();
    let stepOwners = new Map();
    let guessHistory = [];
    const recordTimelineStep = (entry) => {
      if (typeof FootyEngineKit?.appendGuessHistory === 'function') {
        FootyEngineKit.appendGuessHistory(guessHistory, entry);
      }
    };

    // ── FootyUI components ─────────────────────────────────────
    let storage, wrongGuesses, livesCtrl, dropdown, modal;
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

    const persistence = FootyEngineKit.createPersistenceLifecycle({
      storage: () => storage,
      gameId: GAME_ID,
      puzzleNum: () => puzzleNum,
      isBackInTime: () => isBackInTime,
      maxBackDays: () => maxBackDays,
      isCustomPuzzle: () => isCustomPuzzle,
      isGameOver: () => gameOver,
      varLifecycle: () => varLifecycle,
      onPendingLoss: () => endGame(false),
      buildState: () => ({
        activeStep: activeStep,
        score: score,
        lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
        revealedSteps: Array.from(revealedSteps),
        wrongGuesses: wrongGuesses ? wrongGuesses.getAll() : [],
        guessHistory: guessHistory,
      }),
      onRestoreInProgress: (saved) => {
        if (Array.isArray(saved.guessHistory)) {
          guessHistory = FootyEngineKit.normalizeGuessHistory
            ? FootyEngineKit.normalizeGuessHistory(saved.guessHistory)
            : saved.guessHistory.slice(-40);
        }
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
      },
      onAlreadyPlayed: (result, { isRestore, stats, bitLinks }) => {
        gameOver = true;
        guessHistory = Array.isArray(result.guessHistory)
          ? FootyEngineKit.normalizeGuessHistory
            ? FootyEngineKit.normalizeGuessHistory(result.guessHistory)
            : result.guessHistory.slice(-40)
          : [];
        const total = activeGameData.transfers.length;
        score = Math.min(result.score, total);
        activeStep = total;
        document.getElementById('progress-counter').textContent = score;
        document.getElementById('total-steps-counter').textContent = total;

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

        const guessPanel = document.getElementById('fa-guess-panel');
        if (guessPanel) guessPanel.style.display = 'none';
        const heroNameEl = document.getElementById('player-name-display');
        if (
          heroNameEl &&
          typeof FootyUI !== 'undefined' &&
          typeof FootyUI.renderPlayerProfileLink === 'function'
        ) {
          heroNameEl.innerHTML = FootyUI.renderPlayerProfileLink(
            activeGameData.player_name,
            activeGameData.player_id
          );
        }

        const isPartial =
          result.outcome === 'partial' || (!result.won && score > 0 && score < total);
        const outcome = result.outcome || (result.won ? 'win' : isPartial ? 'partial' : 'loss');

        modal.show({
          isRestore,
          gameId: GAME_ID,
          won: result.won,
          outcome,
          isPartial,
          title: result.won
            ? tr('td_career_solved_title', 'CAREER SOLVED!')
            : isPartial
              ? tr('td_career_survived_title', 'CAREER SURVIVED!')
              : tr('top10_game_over_title', 'GAME OVER'),
          message: result.won
            ? tr('top10_already_completed_msg', 'You have already completed this puzzle.')
            : tr(
                'top10_already_played_msg',
                `You already played this puzzle. Final score: ${score} / ${total}.`,
                { score, total }
              ),
          score: score,
          maxScore: total,
          lives: livesCtrl.get(),
          initialLives: INITIAL_LIVES,
          streak: stats.streak,
          targetName: activeGameData.player_name,
          targetType: 'player',
          extraText: activeGameData.player_name,
          extraPlayerId: activeGameData.player_id ?? null,
          extraPlayerName: activeGameData.player_name,
          guessHistory: guessHistory,
          backInTimeLinks: bitLinks,
        });

        if (bitLinks.length) document.getElementById('bit-wrapper')?.classList.remove('hidden');
      },
    });

    // ── Init ───────────────────────────────────────────────────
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
          extraInfoId: 'modal-player-name',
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
        data: allClubs,
        labelFn: (c) => (typeof c === 'object' && c ? c.name : c),
        isUsedFn: (c) => {
          const name = typeof c === 'object' && c ? c.name : c;
          return Boolean(
            name && wrongGuesses && typeof wrongGuesses.has === 'function' && wrongGuesses.has(name)
          );
        },
      });

      initUI();
      renderTimeline();
      updateStepState();
      persistence.hydrate();
      if (typeof FootyUI.syncPuzzleOverrides === 'function') {
        const syncBootPuzzleId = puzzleId;
        FootyUI.syncPuzzleOverrides(GAME_ID, syncBootPuzzleId, (overrides) => {
          if (
            puzzleId !== syncBootPuzzleId ||
            (typeof FootyEngineKit !== 'undefined' && FootyEngineKit.isPassAndPlayActive()) ||
            gameOver
          ) {
            return;
          }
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
      FootyEngineKit.bindPassAndPlay(() => pnpAdapter);
      FootyEngineKit.bindGuessEnter({
        mode: 'submit-when-hidden',
        preventDefault: false,
        onSubmit: submitGuess,
      });
      FootyEngineKit.bindGiveUpButton({
        isGameOver: () => gameOver,
        messageKey: 'td_give_up_msg',
        messageFallback: 'Are you sure you want to give up and reveal the full career path?',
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
            const pnpActive = FootyEngineKit.isPassAndPlayActive();
            const activeTr = activeGameData.transfers[activeStep];
            const revealedClub = activeTr?.from_club_name || '';
            const destClubName = activeTr?.to_club_name || '';
            const stepNum = activeStep + 1;
            FootyUI.trackHint({
              step: stepNum,
              hintType: 'step_reveal',
              hintText: revealedClub,
              lives: livesCtrl.get(),
            });
            if (!pnpActive) {
              recordTimelineStep({
                action: 'reveal',
                outcome: 'revealed',
                label: revealedClub || tr('td_step_num', `Step ${stepNum}`, { step: stepNum }),
                context: destClubName
                  ? tr('td_step_revealed_to', `Step ${stepNum} revealed (→ ${destClubName})`, {
                      step: stepNum,
                      dest: destClubName,
                    })
                  : tr('td_step_revealed', `Step ${stepNum} revealed`, { step: stepNum }),
                livesLeft: livesCtrl.get(),
                clueNum: stepNum,
                totalClues: activeGameData.transfers.length,
                target: revealedClub,
              });
            }
            revealedSteps.add(activeStep);
            activeStep++;
            wrongGuesses.clear();
            const boardExhausted = activeStep >= activeGameData.transfers.length;
            const pnpRes = pnpActive
              ? FootyEngineKit.onReveal({
                  slotId: activeStep - 1,
                  deductLife: false,
                  boardExhausted,
                })
              : null;
            updateStepState();
            const hintToastMsg = tr('toast_hint_revealed', 'Hint revealed! 💡');
            FootyUI.toast(hintToastMsg, 'info', { silentAnnounce: true });
            if (revealedClub) {
              FootyUI.announceReveal(revealedClub, { type: 'step' });
            }
            if (pnpActive) {
              if (pnpRes?.ended || boardExhausted) endGame(false);
              return;
            }
            checkWinLoss();
            persistence.save();
          },
        });
      });
    });

    function tagSlot(stepIdx, owner) {
      if (stepIdx == null || !owner) return;
      stepOwners.set(Number(stepIdx), owner);
      const content = document.getElementById(`step-content-${stepIdx}`);
      if (content) {
        FootyEngineKit.applySlotOwnerClass?.(content, owner);
      }
      const outcomeEl = document.getElementById(`step-outcome-${stepIdx}`);
      if (outcomeEl && window.FootyPassAndPlay?.renderOwnerBadgeHtml) {
        outcomeEl.innerHTML = window.FootyPassAndPlay.renderOwnerBadgeHtml(owner);
        outcomeEl.classList.remove('hidden');
      }
    }

    function revealAllStepsVisual() {
      if (!activeGameData || !Array.isArray(activeGameData.transfers)) return;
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
        const owner = stepOwners.get(i);
        const stepStatus =
          i < activeStep ? (revealedSteps.has(i) ? 'revealed' : 'solved') : 'missed';
        if (outcomeEl) {
          if (owner && stepStatus === 'solved' && window.FootyPassAndPlay?.renderOwnerBadgeHtml) {
            outcomeEl.innerHTML = window.FootyPassAndPlay.renderOwnerBadgeHtml(owner);
            outcomeEl.classList.remove('hidden');
          } else if (FootyUI.renderOutcomeBadge) {
            outcomeEl.innerHTML = FootyUI.renderOutcomeBadge(stepStatus, { compact: true });
            outcomeEl.classList.remove('hidden');
          }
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
    }

    function resetBoardForMatch(newData, meta) {
      if (varLifecycle) varLifecycle.clearPendingLoss({ preserveStorage: true });
      if (newData && typeof newData === 'object') {
        activeGameData = newData;
        if (meta?.puzzleNum != null) puzzleNum = meta.puzzleNum;
        if (meta?.puzzleId != null) puzzleId = meta.puzzleId;
        ensurePuzzleClubs(activeGameData);
      } else if (meta?.restoreInitial) {
        activeGameData = initialGameData;
        puzzleNum = initialPuzzleNum;
        puzzleId = initialPuzzleId;
        ensurePuzzleClubs(activeGameData);
      }
      activeStep = 0;
      score = 0;
      gameOver = false;
      revealedSteps = new Set();
      stepOwners = new Map();
      guessHistory = [];
      if (wrongGuesses && typeof wrongGuesses.clear === 'function') {
        wrongGuesses.clear();
      }
      if (livesCtrl) livesCtrl.set(INITIAL_LIVES);
      const gp = document.getElementById('fa-guess-panel');
      if (gp) gp.style.display = '';
      const giveUpBtn = document.getElementById('give-up-btn');
      if (giveUpBtn) giveUpBtn.classList.remove('hidden');
      initUI();
      renderTimeline();
      updateStepState();
    }

    function exitToSolo() {
      activeGameData = initialGameData;
      puzzleNum = initialPuzzleNum;
      puzzleId = initialPuzzleId;
      resetBoardForMatch();
      persistence.checkPlayed();
      if (!gameOver) {
        persistence.restore();
      }
    }

    function revealAllRemaining() {
      if (varLifecycle) varLifecycle.clearPendingLoss();
      gameOver = true;
      const gp = document.getElementById('fa-guess-panel');
      if (gp) gp.style.display = 'none';
      const giveUpBtn = document.getElementById('give-up-btn');
      if (giveUpBtn) giveUpBtn.classList.add('hidden');
      const input = document.getElementById('guess-input');
      if (input) input.blur();
      revealAllStepsVisual();
    }

    function replayReveal(move) {
      if (gameOver || !activeGameData || !Array.isArray(activeGameData.transfers)) return;
      const total = activeGameData.transfers.length;
      const hasSlotId = Array.isArray(move?.slotIds) && move.slotIds.length > 0;
      const targetIdx = hasSlotId ? Number(move.slotIds[0]) : activeStep;
      if (!Number.isInteger(targetIdx) || targetIdx < 0 || targetIdx >= total) return;
      if (revealedSteps.has(targetIdx) || targetIdx < activeStep) return;
      revealedSteps.add(targetIdx);
      activeStep = Math.max(activeStep, targetIdx + 1);
      if (wrongGuesses && typeof wrongGuesses.clear === 'function') {
        wrongGuesses.clear();
      }
      updateStepState();
    }

    const pnpAdapter = {
      gameId: GAME_ID,
      accentColor: ACCENT_HEX,
      initialLives: INITIAL_LIVES,
      supportsHints: false,
      anchorSelector: '#fa-guess-panel',
      getPuzzleNum: () => puzzleNum,
      getMaxBackDays: () => maxBackDays,
      resetBoardForMatch,
      exitToSolo,
      tagSlot,
      revealAllRemaining,
      replayReveal,
    };

    function initUI() {
      if (!isCustomPuzzle) {
        document.getElementById('puzzle-badge').textContent = isBackInTime
          ? FootyI18n.t('puzzle_badge_past', { num: puzzleNum })
          : `PUZZLE #${puzzleNum}`;
      }
      const posBadge = document.getElementById('player-position-badge');
      const natBadge = document.getElementById('player-nat-badge');
      if (posBadge) {
        posBadge.textContent =
          typeof FootyI18n !== 'undefined' && FootyI18n.translatePosition
            ? FootyI18n.translatePosition(activeGameData.position)
            : activeGameData.position;
        if (isCustomPuzzle && !activeGameData.position) posBadge.classList.add('hidden');
      }
      if (natBadge) {
        natBadge.textContent =
          typeof FootyI18n !== 'undefined' && FootyI18n.translateNationality
            ? FootyI18n.translateNationality(activeGameData.nationality)
            : activeGameData.nationality;
        if (isCustomPuzzle && !activeGameData.nationality) natBadge.classList.add('hidden');
      }
      document.getElementById('player-name-display').textContent = activeGameData.player_name;
      const initStepLabel = document.getElementById('active-step-label');
      if (initStepLabel) {
        initStepLabel.textContent = FootyI18n.t(
          'td_initial_step_label',
          'GUESS DESTINATION FOR STEP 1'
        );
        if (FootyEngineKit.isPassAndPlayActive()) {
          window.FootyPassAndPlay?.syncPromptLabel?.();
        }
      }
      document.getElementById('total-steps-counter').textContent = activeGameData.transfers.length;
      document.getElementById('progress-counter').textContent = score;

      // Show game note if available
      FootyUI.initGameNote(gameNote);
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
                        <span class="text-[8px] uppercase font-mono tracking-wider text-on-surface-variant block">${FootyI18n.t('td_from_label', 'FROM')}</span>
                        <span class="block h-5 w-full rounded shimmer" id="redacted-from-${i}"></span>
                        <span class="font-bold text-accent text-xs md:text-sm fa-wrap-club-name hidden" id="revealed-from-${i}">${tr.from_club_name}</span>
                    </div>
                    <div class="col-span-1 text-center text-on-surface-variant">
                        <span class="material-symbols-outlined text-base" aria-hidden="true">arrow_forward</span>
                    </div>
                    <div class="col-span-2 min-w-0">
                        <span class="text-[8px] uppercase font-mono tracking-wider text-on-surface-variant block">${FootyI18n.t('td_to_label', 'TO')}</span>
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
            const owner = stepOwners.get(i);
            badge.className =
              'relative z-10 flex items-center justify-center w-10 h-10 rounded-full border border-accent bg-accent/10 text-accent font-mono font-bold text-xs shrink-0';
            content.className =
              'flex-grow bg-surface border border-accent/20 rounded-2xl p-4 space-y-2 relative overflow-hidden';
            FootyEngineKit.applySlotOwnerClass?.(content, owner);
            revFrom.classList.remove('text-error/85');
            if (outcomeEl) {
              if (owner && window.FootyPassAndPlay?.renderOwnerBadgeHtml) {
                outcomeEl.innerHTML = window.FootyPassAndPlay.renderOwnerBadgeHtml(owner);
                outcomeEl.classList.remove('hidden');
              } else if (FootyUI.renderOutcomeBadge) {
                outcomeEl.innerHTML = FootyUI.renderOutcomeBadge('solved', { compact: true });
                outcomeEl.classList.remove('hidden');
              }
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
          if (FootyEngineKit.isPassAndPlayActive()) {
            window.FootyPassAndPlay?.syncPromptLabel?.();
          }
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
      const pnpActive = FootyEngineKit.isPassAndPlayActive();
      if (gameOver || (!pnpActive && livesCtrl && livesCtrl.isDead())) return;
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
        const solvedIdx = activeStep;
        const boardExhausted = solvedIdx + 1 >= activeGameData.transfers.length;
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
        if (!pnpActive) {
          const destName = activeTransfer.to_club_name || '';
          recordTimelineStep({
            action: 'guess',
            outcome: 'correct',
            label: guessedName,
            context: destName
              ? tr('td_step_ok_to', `Step ${solvedIdx + 1}: ${guessedName} → ${destName}`, {
                  step: solvedIdx + 1,
                  club: guessedName,
                  dest: destName,
                })
              : tr('td_step_solved', `Step ${solvedIdx + 1} solved`, {
                  step: solvedIdx + 1,
                }),
            livesLeft: livesCtrl.get(),
            clueNum: solvedIdx + 1,
            totalClues: activeGameData.transfers.length,
          });
        }
        document.getElementById('progress-counter').textContent = score;
        const pnpRes = pnpActive
          ? FootyEngineKit.onGuessResult({
              isCorrect: true,
              points: 1,
              slotId: solvedIdx,
              guess: guessedName,
              boardExhausted,
            })
          : null;
        if (pnpRes?.owner) {
          stepOwners.set(solvedIdx, pnpRes.owner);
        }

        FootyUI.showFeedback({
          isCorrect: true,
          title: FootyI18n.t('top10_correct_title', 'CORRECT!'),
          message: FootyI18n.t('td_correct_club_msg', { club: guessedName }),
        });

        updateStepState();

        // Reveal newly completed step card after updateStepState sets base classes
        const doneContent = document.getElementById(`step-content-${activeStep - 1}`);
        if (doneContent) {
          doneContent.classList.add('fa-reveal-slot', 'fa-reveal-glow', 'correct-glow');
          setTimeout(() => {
            doneContent.classList.remove('fa-reveal-slot', 'fa-reveal-glow', 'correct-glow');
          }, 1500);
        }
        if (pnpActive) {
          if (pnpRes?.ended || boardExhausted) endGame(true);
          return;
        }
        checkWinLoss();
        persistence.save();
      } else {
        const guessStepIdx = activeStep;
        const stepNumber = guessStepIdx + 1;
        const transferYear = (activeTransfer.transfer_date || '').split('-')[0] || '';
        const destClub = activeTransfer.to_club_name || '';

        wrongGuesses.add(guessedName);
        FootyUI.shakeElement?.('fa-guess-panel');
        if (pnpActive) {
          const pnpRes = FootyEngineKit.onGuessResult({
            isCorrect: false,
            guess: guessedName,
          });
          FootyUI.toast(FootyI18n.t('td_incorrect_club_msg', { club: guessedName }), 'error');
          if (pnpRes?.ended) endGame(false);
          return;
        }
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
        recordTimelineStep({
          action: 'guess',
          outcome: 'wrong',
          label: guessedName,
          context: destClub
            ? tr('td_step_wrong_to', `Step ${stepNumber}: transfer to ${destClub}`, {
                step: stepNumber,
                dest: destClub,
              })
            : tr('td_step_num', `Step ${stepNumber}`, { step: stepNumber }),
          livesLeft: remainingLives,
          clueNum: stepNumber,
          totalClues: activeGameData.transfers.length,
          target: targetClub,
        });
        if (varLifecycle) {
          varLifecycle.handleLifeLoss({
            livesCtrl,
            guessName: guessedName,
            step_number: stepNumber,
            onEndGame: () => endGame(false),
            delayMs: 5800,
          });
        } else {
          livesCtrl.lose();
        }
        if (!livesCtrl.isDead()) {
          persistence.save();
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
          destination_club: destClub,
          transfer_year: transferYear,
          theme: activeGameData.player_name,
          context: `Transfer Destination Step ${stepNumber}${transferYear ? ` (${transferYear})` : ''}: ${activeGameData.player_name} transferred TO ${destClub}. Player guessed "${guessedName}" as the previous club (FROM club) immediately before joining ${destClub}.`,
          canVar: true,
          livesCtrl,
          onVarAccepted: (res) => handleVarApproved(guessedName, guessStepIdx, res),
          onVarRejected: () => varLifecycle?.handleRejection(),
        });

        // livesCtrl.onDead fires endGame if at 0 (unless deferred for final-life VAR)
        if (!livesCtrl.isDead()) checkWinLoss();
      }
    }

    function handleVarApproved(guessedClub, stepIdx, res) {
      const tr = (k, fb, v) =>
        typeof FootyI18n !== 'undefined' && typeof FootyI18n.tr === 'function'
          ? FootyI18n.tr(k, fb, v)
          : fb;
      if (typeof FootyEngineKit !== 'undefined' && FootyEngineKit.isPassAndPlayActive()) {
        return false;
      }
      const applyApproval = () => {
        if (!res || typeof res !== 'object' || res.accepted === false) return false;
        livesCtrl.add(1, 'var');
        if (wrongGuesses && typeof wrongGuesses.delete === 'function') {
          wrongGuesses.delete(guessedClub);
        }
        wrongGuesses.clear();
        const varTransfer = activeGameData?.transfers?.[stepIdx];
        const varDestClub = varTransfer?.to_club_name || '';
        if (typeof recordTimelineStep === 'function') {
          recordTimelineStep({
            action: 'guess',
            outcome: 'correct',
            label: guessedClub,
            context: varDestClub
              ? tr(
                  'td_var_approved_step_to',
                  `VAR approved · Step ${stepIdx + 1} (→ ${varDestClub})`,
                  { step: stepIdx + 1, club: varDestClub }
                )
              : tr('td_var_approved_step', `VAR approved · Step ${stepIdx + 1}`, {
                  step: stepIdx + 1,
                }),
            livesLeft: livesCtrl.get(),
            clueNum: stepIdx + 1,
            totalClues: activeGameData?.transfers?.length || 0,
            target: guessedClub,
          });
        }
        score++;
        activeStep++;
        const progEl = document.getElementById('progress-counter');
        if (progEl) progEl.textContent = score;

        updateStepState();

        const doneContent = document.getElementById(`step-content-${activeStep - 1}`);
        if (doneContent) {
          doneContent.classList.add('fa-reveal-slot', 'fa-reveal-glow', 'correct-glow');
          setTimeout(() => {
            doneContent.classList.remove('fa-reveal-slot', 'fa-reveal-glow', 'correct-glow');
          }, 1500);
        }

        checkWinLoss();
        persistence.save();
        return true;
      };

      if (
        typeof varLifecycle !== 'undefined' &&
        varLifecycle &&
        typeof varLifecycle.guardApproval === 'function'
      ) {
        return varLifecycle.guardApproval({
          isGameOver: () => typeof gameOver !== 'undefined' && Boolean(gameOver),
          expectedStep: stepIdx,
          getCurrentStep: () => activeStep,
          res,
          onApprove: applyApproval,
        });
      }
      if (typeof gameOver !== 'undefined' && gameOver) return false;
      if (stepIdx !== activeStep) return false;
      return applyApproval();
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
      if (varLifecycle) varLifecycle.clearPendingLoss();
      gameOver = true;
      wrongGuesses?.refreshVarButtons?.();

      // Reveal all remaining steps
      revealAllStepsVisual();

      document.getElementById('fa-guess-panel').style.display = 'none';

      if (FootyEngineKit.isPassAndPlayActive()) {
        FootyEngineKit.onMatchEnd({
          reason: won ? 'board_complete' : 'out_of_lives',
        });
        return;
      }

      const total = activeGameData.transfers.length;
      const isPartial = !won && score >= total / 2;
      const outcome = won ? 'win' : isPartial ? 'partial' : 'loss';
      if (!won && guessHistory.length === 0) {
        const firstClub =
          activeGameData.transfers[activeStep]?.from_club_name || activeGameData.player_name;
        recordTimelineStep({
          action: 'reveal',
          outcome: 'revealed',
          label: firstClub,
          context: tr('td_career_revealed', 'Career path revealed.'),
          livesLeft: livesCtrl.get(),
          clueNum: Math.min(total, activeStep + 1),
          totalClues: total,
          target: firstClub,
        });
      }

      const stats = isCustomPuzzle
        ? { streak: 0, bestStreak: 0 }
        : storage.recordResult(puzzleNum, won, score, total, isBackInTime, outcome, {
            guessHistory,
          });
      if (isCustomPuzzle) {
        FootyUI.trackEvent?.('custom_puzzle_completed', {
          gameId: GAME_ID,
          custom_mode: GAME_ID,
          won,
          outcome,
          score,
          maxScore: total,
          lives: livesCtrl.get(),
        });
      }
      document.getElementById('modal-best').textContent = stats.bestStreak;

      const bitLinks = isCustomPuzzle
        ? []
        : FootyUI.buildBackInTimeLinks(GAME_ID, maxBackDays, storage, puzzleNum);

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

      const heroNameEl = document.getElementById('player-name-display');
      if (
        heroNameEl &&
        typeof FootyUI !== 'undefined' &&
        typeof FootyUI.renderPlayerProfileLink === 'function'
      ) {
        heroNameEl.innerHTML = FootyUI.renderPlayerProfileLink(
          activeGameData.player_name,
          activeGameData.player_id
        );
      }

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
        extraPlayerId: activeGameData.player_id ?? null,
        extraPlayerName: activeGameData.player_name,
        guessHistory: guessHistory,
        backInTimeLinks: bitLinks,
        ...(isCustomPuzzle ? { isCustomPuzzle: true, customPuzzleMeta } : {}),
      });

      if (bitLinks.length) document.getElementById('bit-wrapper').classList.remove('hidden');
    }
  }
);
