const tr = (key, fallback, vars) => {
  if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.tr === 'function') {
    return FootyI18n.tr(key, fallback, vars);
  }
  if (!vars || typeof fallback !== 'string') return fallback;
  return fallback.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
};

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
  },
  ({
    gameData: bootGameData,
    puzzleNum: bootPuzzleNum,
    puzzleId: bootPuzzleId,
    isBackInTime,
    dayOffset,
    maxBackDays = 7,
    isCustomPuzzle = false,
    customPuzzleMeta = null,
  }) => {
    const initialGameData = bootGameData;
    const initialPuzzleNum = bootPuzzleNum;
    const initialPuzzleId = bootPuzzleId !== undefined ? bootPuzzleId : bootPuzzleNum;
    let activeGameData = initialGameData;
    let puzzleNum = initialPuzzleNum;
    let puzzleId = initialPuzzleId;
    let acceptedClubOverrides = [];
    const rawClubs =
      typeof ALL_CLUBS !== 'undefined' && ALL_CLUBS.length > 0
        ? ALL_CLUBS
        : typeof ANSWER_CLUBS !== 'undefined'
          ? ANSWER_CLUBS
          : [];
    const activeClubs = rawClubs.map((c) =>
      typeof c === 'object' && c ? c : { name: c, aliases: [] }
    );
    let answerClubTarget = null;
    function syncActiveGameData(data) {
      acceptedClubOverrides = Array.isArray(data?.accepted_clubs)
        ? data.accepted_clubs.map((c) => (c != null ? String(c).trim() : '')).filter(Boolean)
        : [];
      answerClubTarget =
        data && data.club
          ? data.club_id != null
            ? { name: data.club, club_id: data.club_id }
            : data.club
          : null;
      if (
        answerClubTarget &&
        !activeClubs.some(
          (c) =>
            (data.club_id != null &&
              c.club_id != null &&
              String(c.club_id) === String(data.club_id)) ||
            (typeof FootyUI !== 'undefined' && FootyUI.isClubMatch
              ? FootyUI.isClubMatch(c, answerClubTarget)
              : c.name === data.club)
        )
      ) {
        activeClubs.push(
          typeof answerClubTarget === 'object'
            ? { ...answerClubTarget, aliases: [] }
            : { name: answerClubTarget, aliases: [] }
        );
      }
    }
    function isSoloInitialPuzzle() {
      return (
        Boolean(initialGameData) &&
        puzzleId === initialPuzzleId &&
        !(typeof FootyEngineKit !== 'undefined' && FootyEngineKit.isPassAndPlayActive())
      );
    }

    function mirrorClubOverrideToInitial(clubName) {
      const cleaned = clubName != null ? String(clubName).trim() : '';
      if (!cleaned || !isSoloInitialPuzzle()) return;
      if (!Array.isArray(initialGameData.accepted_clubs)) {
        initialGameData.accepted_clubs = [];
      }
      const alreadyMirrored = initialGameData.accepted_clubs.some((c) =>
        FootyUI.isClubMatch
          ? FootyUI.isClubMatch(c, cleaned)
          : FootyUI.normalizeStr(c) === FootyUI.normalizeStr(cleaned)
      );
      if (!alreadyMirrored) {
        initialGameData.accepted_clubs.push(cleaned);
      }
    }

    syncActiveGameData(activeGameData);
    const gameNote = typeof GAME_NOTE !== 'undefined' ? GAME_NOTE : '';

    // ── Game State ────────────────────────────────────────────
    let revealedCount = 0; // how many player cards are currently face-up
    let guessCount = 0; // total guesses made (revealed cards = guessCount for wrong + 1 initial)
    let gameOver = false;
    let didPnpSolve = false;
    let guessHistory = [];
    const totalPlayers = 5;
    const recordTimelineStep = (entry) => {
      if (typeof FootyEngineKit?.appendGuessHistory === 'function') {
        FootyEngineKit.appendGuessHistory(guessHistory, entry);
      }
    };

    // ── FootyUI components ────────────────────────────────────
    let storage, wrongGuesses, livesCtrl, dropdown, modal;

    const varLifecycle =
      typeof FootyUI !== 'undefined' && typeof FootyUI.createVarLifecycleController === 'function'
        ? FootyUI.createVarLifecycleController({
            isGameOver: () => gameOver,
            getLivesCtrl: () => livesCtrl,
            onEndGame: () => endGame(false, 'out_of_lives'),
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
      onPendingLoss: () => endGame(false, 'out_of_lives'),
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
          guessHistory: guessHistory,
        };
      },
      onRestoreInProgress: (saved) => {
        if (typeof saved.guessCount === 'number') {
          guessCount = saved.guessCount;
        }
        if (Array.isArray(saved.guessHistory)) {
          guessHistory = FootyEngineKit.normalizeGuessHistory
            ? FootyEngineKit.normalizeGuessHistory(saved.guessHistory)
            : saved.guessHistory.slice(-40);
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
        guessHistory = Array.isArray(result.guessHistory)
          ? FootyEngineKit.normalizeGuessHistory
            ? FootyEngineKit.normalizeGuessHistory(result.guessHistory)
            : result.guessHistory.slice(-40)
          : [];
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
            if (FootyEngineKit.isPassAndPlayActive()) return;
            if ((!varLifecycle || !varLifecycle.isAutoDeadSuppressed()) && !gameOver) {
              endGame(false, 'out_of_lives');
            }
          },
        },
        modal: {
          scoreId: 'modal-guessed-in',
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
      persistence.hydrate();
      if (typeof FootyUI.syncPuzzleOverrides === 'function') {
        const bootPuzzleId = puzzleId;
        FootyUI.syncPuzzleOverrides(GAME_ID, bootPuzzleId, (overrides) => {
          if (
            puzzleId !== bootPuzzleId ||
            (typeof FootyEngineKit !== 'undefined' && FootyEngineKit.isPassAndPlayActive()) ||
            gameOver
          ) {
            return;
          }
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
            mirrorClubOverrideToInitial(clubName);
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
      FootyEngineKit.bindPassAndPlay(() => pnpAdapter);

      // Keyboard shortcut 'h' triggers focused or next available card hint button
      FootyUI?.FootyShortcuts?.registerModeShortcuts?.({
        onHint: () => {
          if (gameOver) return false;
          const active = document.activeElement;
          if (
            active &&
            typeof active.id === 'string' &&
            active.id.startsWith('btn-hint-') &&
            !active.disabled &&
            !active.classList?.contains('hidden')
          ) {
            active.click();
            return true;
          }
          const nextBtn = Array.from(document.querySelectorAll('button[id^="btn-hint-"]')).find(
            (btn) => !btn.disabled && !btn.classList.contains('hidden')
          );
          if (!nextBtn) return false;
          nextBtn.click();
          return true;
        },
      });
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
    function resetBoardForMatch(newData, meta) {
      if (varLifecycle) varLifecycle.clearPendingLoss({ preserveStorage: true });
      if (newData && typeof newData === 'object') {
        activeGameData = newData;
        if (meta?.puzzleNum != null) puzzleNum = meta.puzzleNum;
        if (meta?.puzzleId != null) puzzleId = meta.puzzleId;
        syncActiveGameData(activeGameData);
      } else if (meta?.restoreInitial) {
        activeGameData = initialGameData;
        puzzleNum = initialPuzzleNum;
        puzzleId = initialPuzzleId;
        syncActiveGameData(activeGameData);
      }
      revealedCount = 0;
      guessCount = 0;
      guessHistory = [];
      gameOver = false;
      didPnpSolve = false;
      if (wrongGuesses && typeof wrongGuesses.clear === 'function') {
        wrongGuesses.clear();
      }
      if (livesCtrl) {
        livesCtrl.set(meta?.livesPerPlayer || INITIAL_LIVES, { silent: true });
      }
      const gp = document.getElementById('fa-guess-panel');
      if (gp) gp.style.display = '';
      const input = document.getElementById('guess-input');
      if (input) input.value = '';
      document.getElementById('error-message')?.classList.add('hidden');
      document.getElementById('autocomplete-list')?.classList.add('hidden');
      dropdown?.clearSelection?.();
      clearPnpAnswerBanner();
      initUI();
      renderCards();
      revealCard(0);
    }

    function getRevealedClubInfo() {
      const club = String(activeGameData?.club || '').trim();
      if (!club) return null;
      const label = didPnpSolve
        ? FootyI18n.t('cc_mystery_club_label', 'THE MYSTERY CLUB')
        : FootyI18n.t('cc_mystery_club_was_label', 'THE MYSTERY CLUB WAS');
      return { label, value: club };
    }

    function renderPnpAnswerBanner() {
      if (typeof document === 'undefined') return;
      const info = getRevealedClubInfo();
      if (!info) return;
      let banner = document.getElementById('cc-pnp-answer-banner');
      if (!banner) {
        const cardsGrid = document.getElementById('cards-grid');
        if (!cardsGrid) return;
        banner = document.createElement('div');
        banner.id = 'cc-pnp-answer-banner';
        banner.setAttribute('role', 'status');
        banner.setAttribute('aria-live', 'polite');
        banner.className =
          'bg-black/30 border border-accent/20 rounded-2xl p-4 space-y-1 text-center mt-4';
        const labelEl = document.createElement('span');
        labelEl.id = 'cc-pnp-answer-label';
        labelEl.className =
          'block text-[10px] font-mono uppercase tracking-widest text-on-surface-variant';
        const clubEl = document.createElement('strong');
        clubEl.id = 'cc-pnp-answer-club';
        clubEl.className =
          'font-headline text-2xl sm:text-3xl text-accent uppercase italic tracking-wider block mt-1';
        banner.appendChild(labelEl);
        banner.appendChild(clubEl);
        if (cardsGrid.parentNode && typeof cardsGrid.parentNode.insertBefore === 'function') {
          cardsGrid.parentNode.insertBefore(banner, cardsGrid.nextSibling || null);
        } else if (typeof cardsGrid.insertAdjacentElement === 'function') {
          cardsGrid.insertAdjacentElement('afterend', banner);
        }
      }
      banner.classList?.remove?.('hidden');
      const labelEl = document.getElementById('cc-pnp-answer-label') || banner.children?.[0];
      const clubEl = document.getElementById('cc-pnp-answer-club') || banner.children?.[1];
      if (labelEl) labelEl.textContent = info.label;
      if (clubEl) clubEl.textContent = info.value;
    }

    function clearPnpAnswerBanner() {
      if (typeof document === 'undefined') return;
      const banner = document.getElementById('cc-pnp-answer-banner');
      if (!banner) return;
      if (typeof banner.remove === 'function') {
        banner.remove();
      } else if (banner.parentNode && typeof banner.parentNode.removeChild === 'function') {
        banner.parentNode.removeChild(banner);
      } else {
        banner.classList?.add?.('hidden');
      }
    }

    function exitToSolo() {
      activeGameData = initialGameData;
      puzzleNum = initialPuzzleNum;
      puzzleId = initialPuzzleId;
      syncActiveGameData(activeGameData);
      resetBoardForMatch();
      persistence.checkPlayed();
      if (!gameOver) {
        persistence.restore();
      }
    }

    function revealAllRemaining() {
      if (varLifecycle) varLifecycle.clearPendingLoss();
      gameOver = true;
      for (let i = 0; i < totalPlayers; i++) {
        revealCard(i);
      }
      markAnswerCards(didPnpSolve ? 'won' : 'lost', { isNew: didPnpSolve });
      renderPnpAnswerBanner();
    }

    const pnpAdapter = {
      gameId: GAME_ID,
      accentColor: ACCENT_HEX,
      initialLives: INITIAL_LIVES,
      anchorSelector: '#fa-guess-panel',
      getPuzzleNum: () => puzzleNum,
      getMaxBackDays: () => maxBackDays,
      getRevealedAnswer: getRevealedClubInfo,
      resetBoardForMatch,
      exitToSolo,
      revealAllRemaining,
    };

    function initUI() {
      if (!isCustomPuzzle) {
        document.getElementById('puzzle-badge').textContent = isBackInTime
          ? FootyI18n.t('puzzle_badge_past', { num: puzzleNum })
          : `PUZZLE #${puzzleNum}`;
      }

      FootyUI.initGameNote(gameNote);
    }

    // ─────────────────────────────────────────────────────────
    function renderCards() {
      const grid = document.getElementById('cards-grid');
      grid.innerHTML = '';
      const playerLabel = tr('cc_player_label', 'Player');
      const hintBtnText = tr('eng_hint_btn', 'HINT');
      activeGameData.players.forEach((_, i) => {
        const lockedAriaRaw =
          typeof FootyI18n !== 'undefined'
            ? FootyI18n.t('club_connect_hint_aria_locked', { num: i + 1 })
            : `Hint for Player #${i + 1}`;
        const lockedAriaEscaped =
          typeof FootyI18n !== 'undefined' && FootyI18n.escapeAttr
            ? FootyI18n.escapeAttr(lockedAriaRaw)
            : String(lockedAriaRaw).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
        const wrapper = document.createElement('div');
        wrapper.className =
          'player-card min-w-0' +
          (i === 0 ? ' card-current' : '') +
          (i === 4 ? ' col-span-2 sm:col-span-1' : '');
        wrapper.id = `card-wrapper-${i}`;
        wrapper.innerHTML = `
            <div class="card-inner" id="card-inner-${i}">
                <!-- Front: locked -->
                <div class="card-face card-locked card-front flex flex-col items-center justify-center gap-1 p-2 text-center" id="card-front-${i}">
                    <span class="material-symbols-outlined lock-icon" aria-hidden="true">lock</span>
                    <span class="text-[11px] sm:text-[10px] font-mono uppercase tracking-widest fa-locked-text text-center w-full block break-words">${playerLabel} ${i + 1}</span>
                </div>
                <!-- Back: revealed -->
                <div class="card-face card-back card-revealed p-3 flex flex-col items-center justify-between text-center" id="card-revealed-${i}" inert aria-hidden="true">
                    <div class="flex flex-col items-center gap-0.5 w-full">
                        <span class="material-symbols-outlined text-accent text-base sm:text-lg shrink-0" style="font-variation-settings:'FILL' 1" aria-hidden="true">person</span>
                        <span class="font-bold text-[13px] sm:text-xs leading-tight sm:leading-snug text-on-background player-name-text w-full break-normal sm:break-words text-center" id="card-name-${i}"></span>
                    </div>

                    <div class="flex flex-col items-center justify-center w-full my-1">
                        <button type="button" onclick="revealCardHint(${i})" id="btn-hint-${i}" class="card-hint-btn" aria-label="${lockedAriaEscaped}" disabled>
                            <span class="material-symbols-outlined" style="font-size:13px" aria-hidden="true">lightbulb</span> ${hintBtnText}
                        </button>
                        <div id="hint-details-${i}" class="hidden flex flex-col items-center gap-0.5 w-full">
                            <span class="hint-cell hint-blur text-[11px] sm:text-[10px] font-mono text-on-surface-variant/80 leading-snug sm:leading-tight block break-normal sm:break-words text-center w-full" id="card-from-${i}"></span>
                            <span class="hint-cell hint-blur player-fee text-xs sm:text-[10px] font-mono font-bold leading-tight block fa-wrap-text text-center w-full" id="card-fee-${i}"></span>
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

      // Populate back face data
      document.getElementById(`card-name-${index}`).textContent = p.player_name;
      const hasFromClub = Boolean(p.from_club_name);
      const hasFee = Number(p.transfer_fee) > 0;
      const yearStr = p.transfer_date ? String(p.transfer_date).slice(0, 4) : '';
      document.getElementById(`card-from-${index}`).textContent = hasFromClub
        ? tr('cc_from_club', `from ${p.from_club_name}`, { club: p.from_club_name })
        : yearStr || '';
      document.getElementById(`card-fee-${index}`).textContent = hasFee
        ? `€${(p.transfer_fee / 1e6).toFixed(1)}m`
        : isCustomPuzzle
          ? hasFromClub && yearStr
            ? yearStr
            : ''
          : tr('cc_free_fee', 'Free/Undisclosed');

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
        if (isCustomPuzzle && !hasFromClub && !hasFee && !yearStr) {
          hintBtn.classList.add('hidden');
        } else {
          hintBtn.disabled = false;
          hintBtn.removeAttribute('disabled');
          const hintAria = tr(
            'club_connect_hint_aria',
            `Hint for ${p.player_name || ''} (Player #${index + 1})`,
            { name: p.player_name || '', num: index + 1 }
          );
          hintBtn.setAttribute('aria-label', hintAria);
        }
      }

      // Update revealedCount synchronously so in-progress persistence captures unlocked cards
      revealedCount = Math.max(revealedCount, index + 1);

      // Flip card
      setTimeout(
        () => {
          inner.classList.add('flipped');
          wrapper.classList.remove('card-current');
          const nextWrapper = document.getElementById(`card-wrapper-${index + 1}`);
          if (nextWrapper) nextWrapper.classList.add('card-current');
        },
        index === 0 ? 200 : 0
      );
    }

    window.revealCardHint = revealCardHint;
    function revealCardHint(index, silent = false) {
      const btn = document.getElementById(`btn-hint-${index}`);
      const details = document.getElementById(`hint-details-${index}`);
      const fromEl = document.getElementById(`card-from-${index}`);
      const feeEl = document.getElementById(`card-fee-${index}`);
      if (!btn || !details) return;

      if (!silent && !details.classList.contains('hidden')) return;
      if (!silent && FootyEngineKit.isPassAndPlayActive()) {
        const hintRes = FootyEngineKit.consumePassAndPlayHint();
        if (!hintRes || !hintRes.allowed) return;
      }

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
        const hintToastMsg = tr('toast_hint_revealed', 'Hint revealed! 💡');
        FootyUI.toast(hintToastMsg, 'info', { silentAnnounce: true });
        const fromText = fromEl ? fromEl.textContent.trim() : '';
        const feeText = feeEl ? feeEl.textContent.trim() : '';
        recordTimelineStep({
          action: 'hint',
          outcome: 'revealed',
          label:
            activeGameData.players[index]?.player_name ||
            tr('cc_clue_num', `Clue #${index + 1}`, { num: index + 1 }),
          context:
            [fromText, feeText].filter(Boolean).join(' · ') ||
            tr('eng_hint_revealed', 'Hint revealed'),
          livesLeft: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
          clueNum: index + 1,
          totalClues: totalPlayers,
        });
        FootyUI.announceHint([fromText, feeText]);
        persistence.save();
      }
    }

    function markAnswerCards(outcome, { isNew = false } = {}) {
      for (let i = 0; i < totalPlayers; i++) {
        const revealedEl = document.getElementById(`card-revealed-${i}`);
        if (!revealedEl) continue;
        // Reveal any unrevealed hints automatically at end of game
        revealCardHint(i, true);

        const p = activeGameData.players[i];
        const nameEl = document.getElementById(`card-name-${i}`);
        if (
          p &&
          nameEl &&
          typeof FootyUI !== 'undefined' &&
          typeof FootyUI.renderPlayerProfileLink === 'function'
        ) {
          nameEl.innerHTML = FootyUI.renderPlayerProfileLink(p.player_name, p.player_id);
        }

        if (outcome === 'won') {
          revealedEl.classList.add('answer-revealed');
          if (isNew) {
            const wrapperEl = document.getElementById(`card-wrapper-${i}`);
            if (wrapperEl) wrapperEl.classList.add('fa-reveal-hero');
          }
        } else {
          revealedEl.classList.add('answer-missed');
        }
      }
    }

    // ─────────────────────────────────────────────────────────
    async function submitGuess() {
      const pnpActive = FootyEngineKit.isPassAndPlayActive();
      if (gameOver || (!pnpActive && livesCtrl && livesCtrl.isDead())) return;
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
        if (pnpActive) {
          const totalClues =
            Array.isArray(activeGameData?.players) && activeGameData.players.length > 0
              ? activeGameData.players.length
              : totalPlayers;
          const revealedCluesCount = Math.max(1, revealedCount);
          const bonusPoints = Math.max(1, totalClues - revealedCluesCount + 1);
          didPnpSolve = true;
          gameOver = true;
          FootyUI.trackGuess({
            guess: guessedName,
            isCorrect: true,
            step: revealedCluesCount,
            target: activeGameData.club,
            lives: livesCtrl.get(),
            score: revealedCluesCount,
            maxScore: totalClues,
          });
          FootyUI.showFeedback({
            isCorrect: true,
            title: FootyI18n.t('cc_connected_title', 'CONNECTED!'),
            message: activeGameData.club,
          });
          FootyEngineKit.onGuessResult({
            isCorrect: true,
            points: bonusPoints,
            slotId: revealedCluesCount - 1,
            guess: guessedName,
            boardExhausted: true,
          });
          return;
        }
        FootyUI.trackGuess({
          guess: guessedName,
          isCorrect: true,
          step: revealedCount,
          target: activeGameData.club,
          lives: livesCtrl.get(),
          score: revealedCount,
          maxScore: totalPlayers,
        });
        const winLives = livesCtrl.get();
        recordTimelineStep({
          action: 'guess',
          outcome: 'correct',
          label: guessedName,
          context: tr(
            'eng_solved_clue_lives',
            `Solved on Clue ${revealedCount} with ${winLives} lives left.`,
            { clue: revealedCount, lives: winLives }
          ),
          livesLeft: winLives,
          clueNum: revealedCount,
          totalClues: totalPlayers,
        });
        endGame(true);
      } else {
        // ❌ Wrong — lose a life and reveal next card
        const cardsAtGuess = Math.max(1, revealedCount);
        const allPuzzlePlayers = (activeGameData.players || [])
          .map((p) => (p && p.player_name ? String(p.player_name).trim() : ''))
          .filter(Boolean);
        const revealedPlayers = allPuzzlePlayers.slice(0, cardsAtGuess);
        FootyUI.shakeElement?.('fa-guess-panel');
        if (pnpActive) {
          const totalClues = allPuzzlePlayers.length > 0 ? allPuzzlePlayers.length : totalPlayers;
          wrongGuesses.add(guessedName);
          FootyUI.trackGuess({
            guess: guessedName,
            isCorrect: false,
            step: cardsAtGuess,
            target: activeGameData.club,
            lives: livesCtrl.get(),
            score: cardsAtGuess,
            maxScore: totalClues,
          });
          if (revealedCount < totalClues) {
            revealCard(revealedCount);
          }
          FootyUI.showFeedback({
            isCorrect: false,
            title: FootyI18n.t('cc_wrong_club_title', 'WRONG CLUB!'),
            message: FootyI18n.t('cc_wrong_club_msg', { club: guessedName }),
            guess: guessedName,
            canVar: false,
          });
          FootyEngineKit.onGuessResult({
            isCorrect: false,
            guess: guessedName,
            boardExhausted: false,
          });
          return;
        }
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
        const nextCluePlayer = allPuzzlePlayers[cardsAtGuess] || '';
        recordTimelineStep({
          action: 'guess',
          outcome: 'wrong',
          label: guessedName,
          context:
            remainingLives > 0 && nextCluePlayer
              ? tr('cc_unlocked_clue', `Unlocked Clue ${cardsAtGuess + 1}: ${nextCluePlayer}.`, {
                  num: cardsAtGuess + 1,
                  player: nextCluePlayer,
                })
              : tr('eng_out_of_lives', 'Out of lives.'),
          livesLeft: remainingLives,
          clueNum: cardsAtGuess,
          totalClues: totalPlayers,
          target: remainingLives <= 0 ? activeGameData.club : '',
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
          persistence.save();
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
          onVarRejected: () => varLifecycle?.handleRejection(),
        });
      }
    }

    function handleVarApproved(guessedName, cardsAtGuess, res) {
      const tr = (k, fb, v) =>
        typeof FootyI18n !== 'undefined' && typeof FootyI18n.tr === 'function'
          ? FootyI18n.tr(k, fb, v)
          : fb;
      if (typeof FootyEngineKit !== 'undefined' && FootyEngineKit.isPassAndPlayActive()) {
        return false;
      }
      const applyApproval = () => {
        if (!res || typeof res !== 'object' || res.accepted === false) return false;
        const alreadyAccepted = acceptedClubOverrides.some((c) =>
          FootyUI.isClubMatch
            ? FootyUI.isClubMatch(c, guessedName)
            : FootyUI.normalizeStr(c) === FootyUI.normalizeStr(guessedName)
        );
        if (!alreadyAccepted) acceptedClubOverrides.push(guessedName);
        mirrorClubOverrideToInitial(guessedName);
        livesCtrl.add(1, 'var');
        if (wrongGuesses && typeof wrongGuesses.delete === 'function') {
          wrongGuesses.delete(guessedName);
        }
        revealedCount = Math.max(1, Math.min(revealedCount, cardsAtGuess));
        recordTimelineStep({
          action: 'guess',
          outcome: 'correct',
          label: guessedName,
          context: tr('cc_var_overruled', `VAR overruled on Clue ${revealedCount}.`, {
            num: revealedCount,
          }),
          livesLeft: livesCtrl.get(),
          clueNum: revealedCount,
          totalClues: totalPlayers,
        });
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
      if (FootyEngineKit.isPassAndPlayActive()) return;
      if (varLifecycle) varLifecycle.clearPendingLoss();
      gameOver = true;
      wrongGuesses?.refreshVarButtons?.();

      // Score = number of cards needed (1 = perfect, 5 = barely got it / gave up)
      // Capture before revealing remaining cards for the end-of-game board.
      const cardsNeeded = Math.max(1, revealedCount);

      // Reveal all remaining cards
      for (let i = revealedCount; i < totalPlayers; i++) revealCard(i);
      setTimeout(() => markAnswerCards(won ? 'won' : 'lost', { isNew: won }), 600);

      document.getElementById('fa-guess-panel').style.display = 'none';

      // For losses score = totalPlayers (all revealed, still wrong)
      const score = won ? cardsNeeded : totalPlayers;
      const livesLeft = livesCtrl ? livesCtrl.get() : 0;
      const resolvedReason = !won ? reason || (livesLeft > 0 ? 'give_up' : 'out_of_lives') : null;
      if (!won && guessHistory.length === 0) {
        recordTimelineStep({
          action: 'reveal',
          outcome: 'revealed',
          label: activeGameData.club,
          context: tr('cc_mystery_revealed', 'Mystery club revealed.'),
          livesLeft,
          clueNum: cardsNeeded,
          totalClues: totalPlayers,
          target: activeGameData.club,
        });
      }

      const stats = isCustomPuzzle
        ? { streak: 0, bestStreak: 0 }
        : storage.recordResult(
            puzzleNum,
            won,
            score,
            totalPlayers,
            isBackInTime,
            won ? 'win' : 'loss',
            {
              lives: livesLeft,
              guessHistory,
              ...(resolvedReason ? { outcomeReason: resolvedReason } : {}),
            }
          );
      if (isCustomPuzzle) {
        FootyUI.trackEvent?.('custom_puzzle_completed', {
          gameId: GAME_ID,
          custom_mode: GAME_ID,
          won,
          outcome: won ? 'win' : 'loss',
          score,
          maxScore: totalPlayers,
          lives: livesLeft,
        });
      }
      const bitLinks = isCustomPuzzle
        ? []
        : FootyUI.buildBackInTimeLinks(GAME_ID, maxBackDays, storage, puzzleNum);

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
      const guessedInText = won
        ? score === 1
          ? FootyI18n.t('cc_one_card', '1 card')
          : FootyI18n.t('cc_many_cards', { count: score })
        : '—';
      const guessedInEl = document.getElementById('modal-guessed-in');
      if (guessedInEl) {
        guessedInEl.textContent = guessedInText;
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
        modalMessage = FootyI18n.t(
          FootyEngineKit.isActiveLeagueMode(GAME_ID) ? 'cc_loss_msg_league' : 'cc_loss_msg',
          {
            club: activeGameData.club,
          }
        );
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
        scoreText: guessedInText,
        maxScore: totalPlayers,
        lives: livesLeft,
        initialLives: INITIAL_LIVES,
        streak: stats.streak,
        bestStreak: stats.bestStreak,
        targetName: activeGameData.club,
        targetType: 'club',
        extraText: activeGameData.club,
        customEmojiGrid: customEmojiGrid,
        guessHistory: guessHistory,
        backInTimeLinks: bitLinks,
        ...(isCustomPuzzle ? { isCustomPuzzle: true, customPuzzleMeta } : {}),
      });
    }
  }
);
