const tr = (key, fallback, vars) => {
  if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.tr === 'function') {
    return FootyI18n.tr(key, fallback, vars);
  }
  if (!vars || typeof fallback !== 'string') return fallback;
  return fallback.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
};

const GAME_ID = 'played_with';
const ACCENT_HEX = '#f97316';
const INITIAL_LIVES = 5;

FootyUI.bootGamePermalink(
  {
    gameId: GAME_ID,
    embeddedData: typeof DAILY_PLAYEDWITH_GAME !== 'undefined' ? DAILY_PLAYEDWITH_GAME : null,
  },
  ({
    gameData: bootGameData,
    puzzleNum: bootPuzzleNum,
    isBackInTime,
    dayOffset,
    maxBackDays = 7,
    isCustomPuzzle = false,
    customPuzzleMeta = null,
  }) => {
    const initialGameData = bootGameData;
    const initialPuzzleNum = bootPuzzleNum;
    let activeGameData = initialGameData;
    let puzzleNum = initialPuzzleNum;
    const gameNote = typeof GAME_NOTE !== 'undefined' ? GAME_NOTE : '';

    // Deduplicate and pre-index local player pool (full catalog loads lazily via FootyCatalog)
    const rawPlayers = typeof ALL_PLAYERS !== 'undefined' ? ALL_PLAYERS : [];
    const allPlayersList = FootyUI.dedupePlayers(rawPlayers);
    function ensureTargetPlayerIndexed(data) {
      if (!data || !data.mystery_player) return;
      const targetPid = data.mystery_id;
      const hasTargetPid =
        targetPid !== undefined && targetPid !== null && String(targetPid).trim() !== '';
      const normTarget = FootyUI.normalizeStr(data.mystery_player);
      const hasTarget = allPlayersList.some((p) =>
        hasTargetPid
          ? p.player_id != null && String(p.player_id).trim() === String(targetPid).trim()
          : FootyUI.normalizeStr(p.Name) === normTarget
      );
      if (!hasTarget) {
        const entry = {
          Name: data.mystery_player,
          Nationality: data.mystery_nationality || '',
          Position: data.mystery_position || 'Player',
          MarketValue: 50000000,
        };
        if (hasTargetPid) entry.player_id = targetPid;
        allPlayersList.push(entry);
      }
    }
    ensureTargetPlayerIndexed(activeGameData);

    // Session State
    let revealedClues = [0]; // clue 1 is unlocked initially
    let revealedMatchHints = new Set();
    let revealedMysteryHints = [];
    let wrongGuessesList = [];
    let guessHistory = [];
    let gameOver = false;
    let isWon = false;
    const recordTimelineStep = (entry) => {
      if (typeof FootyEngineKit?.appendGuessHistory === 'function') {
        FootyEngineKit.appendGuessHistory(guessHistory, entry);
      }
    };
    const describeClueStep = (idx) => {
      const st = activeGameData?.steps?.[idx];
      if (!st || !st.teammate_name) {
        return tr('pw_unlocked_clue', `Unlocked Clue ${idx + 1}.`, { num: idx + 1 });
      }
      const clubs = Array.isArray(st.shared_clubs)
        ? st.shared_clubs.filter(Boolean).slice(0, 2).join(', ')
        : '';
      return clubs
        ? tr(
            'pw_unlocked_clue_clubs',
            `Unlocked Clue ${idx + 1}: Played with ${st.teammate_name} at ${clubs}.`,
            { num: idx + 1, name: st.teammate_name, clubs }
          )
        : tr(
            'pw_unlocked_clue_player',
            `Unlocked Clue ${idx + 1}: Played with ${st.teammate_name}.`,
            { num: idx + 1, name: st.teammate_name }
          );
    };

    // FootyUI Controller Instances
    let dropdown, livesCtrl, wrongGuessesCtrl, modal, storage;

    const persistence = FootyEngineKit.createPersistenceLifecycle({
      storage: () => storage,
      gameId: GAME_ID,
      puzzleNum: () => puzzleNum,
      isBackInTime: () => isBackInTime,
      maxBackDays: () => maxBackDays,
      isCustomPuzzle: () => isCustomPuzzle,
      isGameOver: () => gameOver,
      buildState: () => ({
        revealedClues: revealedClues,
        revealedMatchHints: Array.from(revealedMatchHints),
        revealedMysteryHints: revealedMysteryHints,
        wrongGuessesList: wrongGuessesList,
        guessHistory: guessHistory,
        lives: livesCtrl.get(),
      }),
      onRestoreInProgress: (inProgress) => {
        if (Array.isArray(inProgress.guessHistory)) {
          guessHistory = FootyEngineKit.normalizeGuessHistory
            ? FootyEngineKit.normalizeGuessHistory(inProgress.guessHistory)
            : inProgress.guessHistory.slice(-40);
        }
        if (Array.isArray(inProgress.revealedClues)) {
          revealedClues = inProgress.revealedClues;
        }
        if (Array.isArray(inProgress.revealedMatchHints)) {
          revealedMatchHints = new Set(inProgress.revealedMatchHints);
        }
        if (Array.isArray(inProgress.revealedMysteryHints)) {
          revealedMysteryHints = inProgress.revealedMysteryHints;
          if (revealedMysteryHints.includes('nat')) {
            const natVal =
              typeof FootyI18n !== 'undefined' &&
              typeof FootyI18n.translateNationality === 'function'
                ? FootyI18n.translateNationality(
                    activeGameData ? activeGameData.mystery_nationality : ''
                  )
                : activeGameData
                  ? activeGameData.mystery_nationality
                  : '';
            const natEl = document.getElementById('mystery-nat-text');
            if (natEl) natEl.textContent = natVal;
            document.getElementById('hint-nat-btn')?.classList.add('hidden');
            document.getElementById('player-nat-badge')?.classList.remove('hidden');
          }
          if (revealedMysteryHints.includes('pos')) {
            const posVal =
              typeof FootyI18n !== 'undefined' && typeof FootyI18n.translatePosition === 'function'
                ? FootyI18n.translatePosition(activeGameData ? activeGameData.mystery_position : '')
                : activeGameData
                  ? activeGameData.mystery_position
                  : '';
            const posEl = document.getElementById('mystery-pos-text');
            if (posEl) posEl.textContent = posVal;
            document.getElementById('hint-pos-btn')?.classList.add('hidden');
            document.getElementById('player-pos-badge')?.classList.remove('hidden');
          }
        }
        if (Array.isArray(inProgress.wrongGuessesList)) {
          wrongGuessesList = inProgress.wrongGuessesList
            .filter((g) => g && (typeof g === 'string' || typeof g.name === 'string'))
            .map((g) =>
              typeof g === 'string'
                ? { name: g, player_id: null }
                : { name: g.name, player_id: g.player_id != null ? g.player_id : null }
            );
          wrongGuessesList.forEach((g) => wrongGuessesCtrl.add(g.player_id != null ? g : g.name));
        }
        if (typeof inProgress.lives === 'number') {
          livesCtrl.set(inProgress.lives);
        }
        renderClueCards();
      },
      onAlreadyPlayed: (res, { isRestore, stats, bitLinks }) => {
        gameOver = true;
        isWon = res.won || res.outcome === 'win';
        guessHistory = Array.isArray(res.guessHistory)
          ? FootyEngineKit.normalizeGuessHistory
            ? FootyEngineKit.normalizeGuessHistory(res.guessHistory)
            : res.guessHistory.slice(-40)
          : [];
        revealedClues = [0, 1, 2, 3, 4];
        renderClueCards();

        document.getElementById('fa-guess-panel').classList.add('hidden');
        const giveUpBtn = document.getElementById('give-up-btn');
        if (giveUpBtn) giveUpBtn.classList.add('hidden');

        const pName = revealMysteryPlayerAndModalSummary(stats);

        modal.show({
          gameId: GAME_ID,
          puzzleNum: puzzleNum,
          won: isWon,
          outcome: res.outcome || (isWon ? 'win' : 'loss'),
          score: res.score,
          maxScore: res.maxScore || 5,
          lives: livesCtrl ? livesCtrl.get() : 0,
          initialLives: INITIAL_LIVES,
          streak: stats.streak || 0,
          isRestore,
          title: isWon
            ? FootyI18n.t('pw_magnificent_title', 'MAGNIFICENT!')
            : FootyI18n.t('top10_game_over_title', 'GAME OVER'),
          message: isWon
            ? FootyI18n.t('pw_deduced_restore', { player: pName })
            : FootyI18n.t(
                FootyEngineKit.isActiveLeagueMode(GAME_ID) ? 'pw_loss_league' : 'pw_loss_restore',
                {
                  player: pName,
                }
              ),
          extraText: pName,
          extraPlayerId: activeGameData ? activeGameData.mystery_id : null,
          extraPlayerName: pName,
          playerName: pName,
          targetName: pName,
          customEmojiGrid: generateEmojiGrid(isWon, res.score, res.maxScore || 5),
          guessHistory: guessHistory,
          backInTimeLinks: bitLinks,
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
            if (FootyEngineKit.isPassAndPlayActive()) return;
            endGame(false);
          },
        },
        modal: {
          extraInfoId: 'modal-mystery-player',
          gifContainerId: 'modal-gif-container',
          gifId: 'modal-gif',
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
        isUsedFn: (p) => Boolean(p && wrongGuessesList.some((g) => FootyUI.isPlayerMatch(g, p))),
      });

      setupEvents();
      initUI();
      FootyUI.initLanguageSwitcher();
      FootyUI.initGameSuggestions();
      persistence.hydrate();
    });

    function resetBoardForMatch(newData, meta) {
      if (newData && typeof newData === 'object') {
        activeGameData = newData;
        if (meta?.puzzleNum != null) puzzleNum = meta.puzzleNum;
        ensureTargetPlayerIndexed(activeGameData);
      } else if (meta?.restoreInitial) {
        activeGameData = initialGameData;
        puzzleNum = initialPuzzleNum;
        ensureTargetPlayerIndexed(activeGameData);
      }
      revealedClues = [0];
      revealedMatchHints = new Set();
      revealedMysteryHints = [];
      wrongGuessesList = [];
      guessHistory = [];
      gameOver = false;
      isWon = false;
      if (wrongGuessesCtrl && typeof wrongGuessesCtrl.clear === 'function') {
        wrongGuessesCtrl.clear();
      }
      if (livesCtrl) {
        livesCtrl.set(meta?.livesPerPlayer || INITIAL_LIVES, { silent: true });
      }
      const heroDisplay = document.getElementById('mystery-player-display');
      if (heroDisplay) {
        heroDisplay.textContent = '???????';
        heroDisplay.classList.remove('text-accent');
      }
      const heroMeta = document.getElementById('mystery-player-meta-display');
      if (heroMeta) {
        heroMeta.textContent = '';
        heroMeta.classList.add('hidden');
      }
      document.getElementById('hint-nat-btn')?.classList.remove('hidden');
      document.getElementById('player-nat-badge')?.classList.add('hidden');
      document.getElementById('hint-pos-btn')?.classList.remove('hidden');
      document.getElementById('player-pos-badge')?.classList.add('hidden');
      const gp = document.getElementById('fa-guess-panel');
      if (gp) {
        gp.classList.remove('hidden');
        gp.style.display = '';
      }
      const input = document.getElementById('guess-input');
      if (input) input.value = '';
      document.getElementById('error-message')?.classList.add('hidden');
      document.getElementById('autocomplete-list')?.classList.add('hidden');
      dropdown?.clearSelection?.();
      initUI();
    }

    function exitToSolo() {
      activeGameData = initialGameData;
      puzzleNum = initialPuzzleNum;
      ensureTargetPlayerIndexed(activeGameData);
      resetBoardForMatch();
      const giveUpBtn = document.getElementById('give-up-btn');
      if (giveUpBtn) giveUpBtn.classList.remove('hidden');
      persistence.checkPlayed();
      if (!gameOver) {
        persistence.restore();
      }
    }

    function getRevealedPlayerInfo() {
      const player = String(activeGameData?.mystery_player || '').trim();
      if (!player) return null;
      const label = isWon
        ? FootyI18n.t('mystery_player_label', 'THE MYSTERY PLAYER')
        : FootyI18n.t('mystery_player_was_label', 'THE MYSTERY PLAYER WAS');
      return { label, value: player };
    }

    function revealAllRemaining() {
      gameOver = true;
      revealedClues = [0, 1, 2, 3, 4];
      renderClueCards();
      revealMysteryPlayerAndModalSummary(null, { isNew: isWon, won: isWon });
    }

    function replayReveal(move) {
      if (gameOver || !activeGameData) return;
      const totalClues =
        Array.isArray(activeGameData?.steps) && activeGameData.steps.length > 0
          ? activeGameData.steps.length
          : 5;
      const hasSlotId = Array.isArray(move?.slotIds) && move.slotIds.length > 0;
      const targetClue = hasSlotId ? Number(move.slotIds[0]) : revealedClues.length;
      if (!Number.isInteger(targetClue) || targetClue < 0 || targetClue >= totalClues) return;
      if (revealedClues.includes(targetClue)) return;
      revealedClues.push(targetClue);
      renderClueCards();
    }

    const pnpAdapter = {
      gameId: GAME_ID,
      accentColor: ACCENT_HEX,
      initialLives: INITIAL_LIVES,
      anchorSelector: '#fa-guess-panel',
      getPuzzleNum: () => puzzleNum,
      getMaxBackDays: () => maxBackDays,
      getRevealedAnswer: getRevealedPlayerInfo,
      resetBoardForMatch,
      exitToSolo,
      revealAllRemaining,
      replayReveal,
    };

    function setupEvents() {
      document.getElementById('submit-btn').addEventListener('click', submitGuess);
      document.getElementById('skip-clue-btn').addEventListener('click', skipClue);
      FootyEngineKit.bindPassAndPlay(() => pnpAdapter);

      FootyEngineKit.bindGuessEnter({
        mode: 'select-and-submit',
        dropdown: () => dropdown,
        onSubmit: submitGuess,
      });

      // Mystery Player Triggerable Hints: Nationality & Position
      document.getElementById('hint-nat-btn')?.addEventListener('click', () => {
        if (FootyEngineKit.isPassAndPlayActive()) {
          if (revealedMysteryHints.includes('nat')) return;
          const hintRes = FootyEngineKit.consumePassAndPlayHint();
          if (!hintRes || !hintRes.allowed) return;
        }
        if (!revealedMysteryHints.includes('nat')) {
          revealedMysteryHints.push('nat');
        }
        const natVal =
          typeof FootyI18n !== 'undefined' && typeof FootyI18n.translateNationality === 'function'
            ? FootyI18n.translateNationality(
                activeGameData ? activeGameData.mystery_nationality : ''
              )
            : activeGameData
              ? activeGameData.mystery_nationality
              : '';
        const natEl = document.getElementById('mystery-nat-text');
        if (natEl) natEl.textContent = natVal;
        const natBtn = document.getElementById('hint-nat-btn');
        const mutateNatHint = () => {
          natBtn?.classList.add('hidden');
          document.getElementById('player-nat-badge')?.classList.remove('hidden');
        };
        if (
          typeof FootyUI !== 'undefined' &&
          typeof FootyUI.preserveFocusOnRemoval === 'function'
        ) {
          FootyUI.preserveFocusOnRemoval(natBtn, mutateNatHint, {
            preferredTarget: '#hint-pos-btn',
            fallbackSelectors: ['#guess-input'],
          });
        } else {
          mutateNatHint();
        }
        recordTimelineStep({
          action: 'hint',
          outcome: 'revealed',
          label: tr('pw_nat_hint_label', 'Nationality hint'),
          context: natVal,
          livesLeft: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
          clueNum: revealedClues.length,
          totalClues: activeGameData?.steps?.length || 5,
        });
        persistence.save();
        FootyUI.trackHint({
          hintType: 'nationality',
          hintText: activeGameData ? activeGameData.mystery_nationality : '',
          step: revealedClues.length,
          lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
        });
        const msg = tr('eng_nat_revealed_toast', `Nationality revealed: ${natVal} 💡`, {
          val: natVal,
        });
        FootyUI.toast(msg, 'info');
      });

      document.getElementById('hint-pos-btn')?.addEventListener('click', () => {
        if (FootyEngineKit.isPassAndPlayActive()) {
          if (revealedMysteryHints.includes('pos')) return;
          const hintRes = FootyEngineKit.consumePassAndPlayHint();
          if (!hintRes || !hintRes.allowed) return;
        }
        if (!revealedMysteryHints.includes('pos')) {
          revealedMysteryHints.push('pos');
        }
        const posVal =
          typeof FootyI18n !== 'undefined' && typeof FootyI18n.translatePosition === 'function'
            ? FootyI18n.translatePosition(activeGameData ? activeGameData.mystery_position : '')
            : activeGameData
              ? activeGameData.mystery_position
              : '';
        const posEl = document.getElementById('mystery-pos-text');
        if (posEl) posEl.textContent = posVal;
        const posBtn = document.getElementById('hint-pos-btn');
        const mutatePosHint = () => {
          posBtn?.classList.add('hidden');
          document.getElementById('player-pos-badge')?.classList.remove('hidden');
        };
        if (
          typeof FootyUI !== 'undefined' &&
          typeof FootyUI.preserveFocusOnRemoval === 'function'
        ) {
          FootyUI.preserveFocusOnRemoval(posBtn, mutatePosHint, {
            preferredTarget: '#hint-nat-btn',
            fallbackSelectors: ['#guess-input'],
          });
        } else {
          mutatePosHint();
        }
        recordTimelineStep({
          action: 'hint',
          outcome: 'revealed',
          label: tr('pw_pos_hint_label', 'Position hint'),
          context: posVal,
          livesLeft: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
          clueNum: revealedClues.length,
          totalClues: activeGameData?.steps?.length || 5,
        });
        persistence.save();
        FootyUI.trackHint({
          hintType: 'position',
          hintText: activeGameData ? activeGameData.mystery_position : '',
          step: revealedClues.length,
          lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
        });
        const msg = tr('eng_pos_revealed_toast', `Position revealed: ${posVal} 💡`, {
          val: posVal,
        });
        FootyUI.toast(msg, 'info');
      });

      FootyUI?.FootyShortcuts?.registerModeShortcuts?.({
        onHint: () => {
          if (gameOver) return false;
          const candidates = [
            document.getElementById('hint-nat-btn'),
            document.getElementById('hint-pos-btn'),
          ].filter(
            (btn) =>
              btn &&
              !btn.disabled &&
              !btn.classList?.contains('hidden') &&
              btn.style?.display !== 'none'
          );
          if (candidates.length === 0) return false;
          const active = document.activeElement;
          const target = candidates.includes(active) ? active : candidates[0];
          target.click();
          return true;
        },
      });

      // Delegate click for reveal matches hint buttons
      document.getElementById('clue-cards-section').addEventListener('click', (e) => {
        const btn = e.target.closest('.reveal-matches-btn');
        if (!btn) return;
        const idx = parseInt(btn.getAttribute('data-step-idx'), 10);
        if (!isNaN(idx) && activeGameData && activeGameData.steps && activeGameData.steps[idx]) {
          if (FootyEngineKit.isPassAndPlayActive()) {
            if (revealedMatchHints.has(idx)) return;
            const hintRes = FootyEngineKit.consumePassAndPlayHint();
            if (!hintRes || !hintRes.allowed) return;
          }
          const step = activeGameData.steps[idx];
          revealedMatchHints.add(idx);
          if (
            typeof FootyUI !== 'undefined' &&
            typeof FootyUI.preserveFocusOnRemoval === 'function'
          ) {
            FootyUI.preserveFocusOnRemoval(
              btn,
              () => {
                renderClueCards();
              },
              {
                container: '#clue-cards-section',
                itemSelector: '.reveal-matches-btn',
                fallbackSelectors: ['#guess-input'],
              }
            );
          } else {
            renderClueCards();
          }
          const matchCount = step.appearances_together || 0;
          const matchContext =
            typeof FootyI18n !== 'undefined' && FootyI18n.trPlural
              ? FootyI18n.trPlural(
                  'teammates_matches_together',
                  matchCount,
                  {
                    one: `${matchCount} match together`,
                    other: `${matchCount} matches together`,
                  },
                  { count: matchCount }
                )
              : tr(
                  matchCount === 1
                    ? 'teammates_matches_together_one'
                    : 'teammates_matches_together',
                  `${matchCount} match${matchCount === 1 ? '' : 'es'} together`,
                  { count: matchCount }
                );
          recordTimelineStep({
            action: 'hint',
            outcome: 'revealed',
            label: tr('pw_matches_with', `Matches with ${step.teammate_name || ''}`, {
              name: step.teammate_name || '',
            }),
            context: matchContext,
            livesLeft: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
            clueNum: idx + 1,
            totalClues: activeGameData?.steps?.length || 5,
          });
          persistence.save();
          FootyUI.trackHint({
            hintType: 'matches_together',
            hintText: `${step.teammate_name || ''}: ${matchCount}`,
            step: idx + 1,
            target: activeGameData.mystery_player || '',
            lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
          });
          const toastMsg =
            typeof FootyI18n !== 'undefined' && FootyI18n.trPlural
              ? FootyI18n.trPlural(
                  'pw_matches_together_toast',
                  matchCount,
                  {
                    one: `💡 ${step.teammate_name} played ${matchCount} match together!`,
                    other: `💡 ${step.teammate_name} played ${matchCount} matches together!`,
                  },
                  { name: step.teammate_name, count: matchCount }
                )
              : FootyI18n.t(
                  matchCount === 1 ? 'pw_matches_together_toast_one' : 'pw_matches_together_toast',
                  {
                    name: step.teammate_name,
                    count: matchCount,
                  }
                );
          FootyUI.toast(toastMsg, 'info');
        }
      });

      FootyEngineKit.bindGiveUpButton({
        isGameOver: () => gameOver,
        messageKey: 'pw_give_up_msg',
        messageFallback: 'Are you sure you want to give up? The mystery player will be revealed.',
        onConfirm: () => {
          FootyUI.trackGiveUp({
            step: revealedClues.length,
            score: 0,
            maxScore: 5,
            lives: livesCtrl.get(),
            target: activeGameData ? activeGameData.mystery_player : '',
          });
          endGame(false);
        },
      });
    }

    function initUI() {
      if (!isCustomPuzzle) {
        document.getElementById('puzzle-badge').textContent = `PUZZLE #${puzzleNum}`;
      } else {
        if (!activeGameData?.mystery_nationality) {
          document.getElementById('hint-nat-btn')?.classList.add('hidden');
        }
        if (!activeGameData?.mystery_position) {
          document.getElementById('hint-pos-btn')?.classList.add('hidden');
        }
      }

      FootyUI.initGameNote(gameNote);

      renderClueCards();
    }

    function renderClueCards() {
      const container = document.getElementById('clue-cards-section');
      if (!container) return;
      container.innerHTML = '';

      const steps = activeGameData && activeGameData.steps ? activeGameData.steps : [];

      const tierLabels = [
        FootyI18n.t('pw_clue_1', 'CLUE 1 · 20TH MOST FREQUENT 🔥'),
        FootyI18n.t('pw_clue_2', 'CLUE 2 · 10TH MOST FREQUENT 🧠'),
        FootyI18n.t('pw_clue_3', 'CLUE 3 · 5TH MOST FREQUENT ⚡'),
        FootyI18n.t('pw_clue_4', 'CLUE 4 · 2ND MOST FREQUENT 🎯'),
        FootyI18n.t('pw_clue_5', 'CLUE 5 · #1 MOST FREQUENT 🎁'),
      ];

      steps.forEach((step, idx) => {
        const isUnlocked = revealedClues.includes(idx);
        const card = document.createElement('div');
        card.className = `teammate-card rounded-2xl p-4 sm:p-5 border ${isUnlocked ? 'unlocked animate-fadeIn' : 'locked fa-locked-surface'}`;

        if (isUnlocked) {
          const isHintRevealed = revealedMatchHints.has(idx) || gameOver;
          const revealBtnText =
            typeof FootyI18n !== 'undefined' && FootyI18n.t
              ? FootyI18n.t('reveal_matches_btn')
              : 'Reveal Matches';
          const rawRevealAria =
            typeof FootyI18n !== 'undefined' && FootyI18n.t
              ? FootyI18n.t('reveal_matches_aria', { name: step.teammate_name || '', num: idx + 1 })
              : `Reveal Matches for ${step.teammate_name || ''} (Clue #${idx + 1})`;
          const escapedRevealAria =
            typeof FootyI18n !== 'undefined' && FootyI18n.escapeAttr
              ? FootyI18n.escapeAttr(rawRevealAria)
              : String(rawRevealAria).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
          const matchesDisplay = isHintRevealed
            ? `<div class="inline-flex flex-col items-center px-3.5 py-1.5 bg-accent/15 border border-accent/40 rounded-xl shadow-lg animate-fadeIn">
                       <span class="font-headline text-2xl text-accent leading-none">${step.appearances_together}</span>
                       <span class="text-[9px] font-mono text-accent uppercase font-bold tracking-tight">${FootyI18n.t('pw_matches_label', 'Matches')}</span>
                   </div>`
            : `<button type="button" class="reveal-matches-btn px-3 py-2 bg-white/5 hover:bg-accent/15 border border-white/10 hover:border-accent/50 rounded-xl text-xs font-mono text-on-surface hover:text-accent flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer shadow-sm" data-step-idx="${idx}" title="${FootyI18n.escapeAttr(FootyI18n.t('pw_reveal_matches_title', 'Reveal matches together'))}" aria-label="${escapedRevealAria}">
                       <span class="material-symbols-outlined text-sm text-accent" aria-hidden="true">lightbulb</span>
                       <span class="font-bold">${revealBtnText}</span>
                   </button>`;

          const teammateNameHtml =
            gameOver &&
            typeof FootyUI !== 'undefined' &&
            typeof FootyUI.renderPlayerProfileLink === 'function'
              ? FootyUI.renderPlayerProfileLink(step.teammate_name, step.teammate_id)
              : step.teammate_name;

          card.innerHTML = `
                <div class="flex items-center justify-between gap-3">
                    <div class="space-y-1">
                        <div class="text-[10px] font-mono font-bold uppercase tracking-wider text-accent">
                            ${tierLabels[idx] || FootyI18n.t('pw_clue_fallback', { num: idx + 1 })}
                        </div>
                        <div class="font-title font-bold text-lg sm:text-xl text-white flex items-center gap-2">
                            <span>${teammateNameHtml}</span>
                        </div>
                    </div>
                    <div class="shrink-0 text-right">
                        ${matchesDisplay}
                    </div>
                </div>
            `;
        } else {
          card.innerHTML = `
                <div class="flex items-center justify-between">
                    <div class="flex items-center gap-3">
                        <div class="w-9 h-9 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center fa-locked-text">
                            <span class="material-symbols-outlined text-sm" aria-hidden="true">lock</span>
                        </div>
                        <div>
                            <div class="text-xs font-mono uppercase tracking-wider fa-locked-text font-bold">
                                ${tierLabels[idx] || FootyI18n.t('pw_clue_fallback', { num: idx + 1 })}
                            </div>
                            <div class="text-[11px] font-body fa-locked-text">
                                ${FootyI18n.t('pw_reveals_after', 'Reveals after incorrect guess or skip')}
                            </div>
                        </div>
                    </div>
                    <span class="font-headline text-xl fa-locked-text">?</span>
                </div>
            `;
        }

        container.appendChild(card);
      });

      const progressEl = document.getElementById('progress-step');
      if (progressEl) {
        progressEl.textContent = revealedClues.length;
      }
    }

    window.submitGuess = submitGuess;
    async function submitGuess() {
      if (gameOver || !activeGameData) return;

      const input = document.getElementById('guess-input');
      const rawVal = input.value.trim();
      if (!rawVal) return;

      const normVal = FootyUI.normalizeStr(rawVal);
      const selected =
        dropdown && typeof dropdown.getSelected === 'function' ? dropdown.getSelected() : null;
      const boardTargets =
        !selected && activeGameData.mystery_player
          ? [
              {
                Name: activeGameData.mystery_player,
                player_id: activeGameData.mystery_id,
                Nationality: activeGameData.mystery_nationality || '',
              },
            ]
          : [];
      const matchedPlayer =
        selected ||
        (await FootyUI.resolveBoardAwarePlayer({
          rawGuess: rawVal,
          selected,
          targets: boardTargets,
          secondaryTargets: wrongGuessesList,
          pools: [allPlayersList],
          fallback: async () =>
            allPlayersList.find((p) => FootyUI.normalizeStr(p.Name) === normVal) ||
            (dropdown && typeof dropdown.resolveMatch === 'function'
              ? await dropdown.resolveMatch(rawVal)
              : null) ||
            (dropdown && typeof dropdown.getTopMatch === 'function'
              ? dropdown.getTopMatch(rawVal)
              : null),
        }));

      if (!matchedPlayer) {
        FootyUI.reportCatalogError(dropdown, {
          entity: 'players',
          fallbackMsg: FootyI18n.t(
            'pf_player_not_recognized',
            'Player not recognized. Please pick from the dropdown.'
          ),
        });
        return;
      }

      input.value = '';
      const list = document.getElementById('autocomplete-list');
      if (list) list.classList.add('hidden');
      if (dropdown && typeof dropdown.clearSelection === 'function') {
        dropdown.clearSelection();
      }

      const playerName = matchedPlayer.Name;
      const targetMystery = activeGameData.mystery_player;
      const targetObj = {
        player_id: activeGameData.mystery_id,
        name: activeGameData.mystery_player,
        nationality: activeGameData.mystery_nationality,
      };

      if (wrongGuessesList.some((p) => FootyUI.isPlayerMatch(p, matchedPlayer))) {
        FootyUI.trackGuess({
          guess: playerName,
          isCorrect: false,
          isDuplicate: true,
          step: revealedClues.length,
          target: targetMystery,
          lives: livesCtrl.get(),
          score: 0,
          maxScore: 5,
        });
        FootyUI.toast(FootyI18n.t('pf_already_guessed_player', { player: playerName }), 'warning');
        FootyUI.showGuessError(
          FootyI18n.t('pw_already_guessed_err', 'You already guessed this player!')
        );
        return;
      }

      const clueStep = revealedClues.length;
      const isCorrect = FootyUI.isPlayerMatch(matchedPlayer, targetObj);
      const pnpActive = FootyEngineKit.isPassAndPlayActive();

      if (isCorrect) {
        const totalClues =
          Array.isArray(activeGameData?.steps) && activeGameData.steps.length > 0
            ? activeGameData.steps.length
            : 5;
        const revealedCluesCount = Math.max(1, clueStep);
        const bonusPoints = Math.max(1, totalClues - revealedCluesCount + 1);
        if (pnpActive) {
          isWon = true;
          gameOver = true;
        }
        revealedClues = [0, 1, 2, 3, 4];
        renderClueCards();
        FootyUI.trackGuess({
          guess: playerName,
          isCorrect: true,
          step: clueStep,
          target: targetMystery,
          lives: livesCtrl.get(),
          score: pnpActive ? bonusPoints : 6 - (wrongGuessesList.length + 1),
          maxScore: pnpActive ? totalClues : 5,
        });
        FootyUI.showFeedback({
          isCorrect: true,
          title: FootyI18n.t('pw_brilliant_title', 'BRILLIANT!'),
          message: FootyI18n.t('pw_mystery_player_match', { player: playerName }),
        });
        if (pnpActive) {
          FootyEngineKit.onGuessResult({
            isCorrect: true,
            points: bonusPoints,
            slotId: revealedCluesCount - 1,
            guess: playerName,
            boardExhausted: true,
          });
          return;
        }
        const winLives = livesCtrl ? livesCtrl.get() : INITIAL_LIVES;
        recordTimelineStep({
          action: 'guess',
          outcome: 'correct',
          label: playerName,
          context: tr(
            'eng_solved_clue_lives',
            `Solved on Clue ${clueStep} with ${winLives} lives left.`,
            { clue: clueStep, lives: winLives }
          ),
          livesLeft: winLives,
          clueNum: clueStep,
          totalClues,
        });
        endGame(true);
      } else {
        wrongGuessesList.push({
          name: playerName,
          player_id: matchedPlayer.player_id != null ? matchedPlayer.player_id : null,
        });
        wrongGuessesCtrl.add(matchedPlayer);
        FootyUI.shakeElement('fa-guess-panel');

        // Unlock next clue card
        const totalClues =
          Array.isArray(activeGameData?.steps) && activeGameData.steps.length > 0
            ? activeGameData.steps.length
            : 5;
        const nextClue = revealedClues.length;
        if (nextClue < totalClues) {
          revealedClues.push(nextClue);
          renderClueCards();
        }

        const remainingLives = pnpActive ? livesCtrl.get() : Math.max(0, livesCtrl.get() - 1);
        FootyUI.trackGuess({
          guess: playerName,
          isCorrect: false,
          step: clueStep,
          target: targetMystery,
          lives: remainingLives,
          score: 0,
          maxScore: pnpActive ? totalClues : 5,
        });

        if (pnpActive) {
          FootyUI.showFeedback({
            isCorrect: false,
            title: FootyI18n.t('pf_incorrect_guess_title', 'INCORRECT GUESS'),
            message: FootyI18n.t('pw_not_mystery_player', { player: playerName }),
            guess: playerName,
            canVar: false,
          });
          FootyEngineKit.onGuessResult({
            isCorrect: false,
            guess: playerName,
            boardExhausted: false,
          });
          return;
        }

        livesCtrl.lose(1);
        recordTimelineStep({
          action: 'guess',
          outcome: 'wrong',
          label: playerName,
          context:
            remainingLives > 0 && nextClue < totalClues
              ? describeClueStep(nextClue)
              : tr('eng_out_of_lives', 'Out of lives.'),
          livesLeft: remainingLives,
          clueNum: clueStep,
          totalClues,
          target: remainingLives <= 0 ? targetMystery : '',
        });
        persistence.save();

        FootyUI.showFeedback({
          isCorrect: false,
          title: FootyI18n.t('pf_incorrect_guess_title', 'INCORRECT GUESS'),
          message: FootyI18n.t('pw_not_mystery_player', { player: playerName }),
          guess: playerName,
          canVar: false,
        });

        if (livesCtrl.isDead()) {
          endGame(false);
        }
      }
    }

    function skipClue() {
      if (gameOver) return;
      const nextClue = revealedClues.length;
      if (nextClue >= 5) {
        FootyUI.toast(
          FootyI18n.t('pw_all_clues_revealed', 'All 5 teammate clues are already revealed!'),
          'info'
        );
        return;
      }

      FootyUI.confirm({
        title: FootyI18n.t('pw_skip_clue_title', 'SKIP CLUE?'),
        message: FootyI18n.t('pw_skip_clue_msg', { num: nextClue + 1 }),
        confirmText: FootyI18n.t('pw_skip_clue_confirm', 'SKIP CLUE'),
        cancelText: FootyI18n.t('pw_keep_guessing', 'KEEP GUESSING'),
        onConfirm: () => {
          const pnpActive = FootyEngineKit.isPassAndPlayActive();
          revealedClues.push(nextClue);
          renderClueCards();
          if (!pnpActive) {
            recordTimelineStep({
              action: 'skip',
              outcome: 'skipped',
              label: tr('pw_skipped_to_clue', `Skipped to Clue ${nextClue + 1}`, {
                num: nextClue + 1,
              }),
              context: describeClueStep(nextClue),
              livesLeft: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
              clueNum: nextClue + 1,
              totalClues: activeGameData?.steps?.length || 5,
            });
          }
          persistence.save();
          FootyUI.trackSkip({
            step: nextClue + 1,
            puzzleNum,
            target: activeGameData ? activeGameData.mystery_player : '',
            score: 0,
            lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
          });
          FootyUI.toast(FootyI18n.t('pw_clue_revealed_toast', { num: nextClue + 1 }), 'info');
          if (pnpActive) {
            FootyEngineKit.onReveal({ slotId: nextClue, deductLife: false, boardExhausted: false });
          }
        },
      });
    }

    function generateEmojiGrid(won, score, total) {
      const slots = total || 5;
      const wrongCount =
        wrongGuessesList.length > 0
          ? wrongGuessesList.length
          : won
            ? Math.max(0, slots - (score || 0))
            : slots;
      let row = '';
      for (let i = 0; i < slots; i++) {
        if (won && i === wrongCount) {
          row += '🟩';
        } else if (i < wrongCount) {
          row += '🟥';
        } else {
          row += '⬛';
        }
      }
      return row;
    }

    function endGame(won) {
      if (gameOver) return;
      gameOver = true;
      if (FootyEngineKit.isPassAndPlayActive()) {
        gameOver = false;
        return;
      }
      isWon = won;
      revealedClues = [0, 1, 2, 3, 4];
      renderClueCards();

      document.getElementById('fa-guess-panel').classList.add('hidden');
      const addLifeBtn = document.getElementById('add-life-btn');
      if (addLifeBtn) addLifeBtn.classList.add('hidden');
      const giveUpBtn = document.getElementById('give-up-btn');
      if (giveUpBtn) giveUpBtn.classList.add('hidden');

      const cluesNeeded = wrongGuessesList.length + 1;
      const score = won ? Math.max(1, 6 - cluesNeeded) : 0;
      const total = 5;
      const outcome = won ? 'win' : 'loss';
      if (!won && guessHistory.length === 0) {
        const pLabel = activeGameData ? activeGameData.mystery_player : 'Mystery Player';
        recordTimelineStep({
          action: 'reveal',
          outcome: 'revealed',
          label: pLabel,
          context: tr('pw_mystery_revealed', 'Mystery player revealed.'),
          livesLeft: livesCtrl ? livesCtrl.get() : 0,
          clueNum: revealedClues.length,
          totalClues: total,
          target: pLabel,
        });
      }

      let stats;
      if (isCustomPuzzle) {
        stats = { streak: 0, bestStreak: 0 };
        FootyUI.trackEvent?.('custom_puzzle_completed', {
          gameId: GAME_ID,
          custom_mode: GAME_ID,
          won,
          outcome,
          score,
          maxScore: total,
          lives: livesCtrl ? livesCtrl.get() : 0,
        });
      } else {
        storage.recordResult(puzzleNum, won, score, total, isBackInTime, outcome, { guessHistory });
        stats = storage.getStats();
      }

      const pName = revealMysteryPlayerAndModalSummary(stats, { isNew: won, won });

      const bitLinks = isCustomPuzzle
        ? []
        : FootyUI.buildBackInTimeLinks(GAME_ID, maxBackDays, storage, puzzleNum);

      modal.show({
        gameId: GAME_ID,
        puzzleNum: puzzleNum,
        won: won,
        outcome: outcome,
        score: score,
        maxScore: total,
        lives: livesCtrl ? livesCtrl.get() : 0,
        initialLives: INITIAL_LIVES,
        streak: stats.streak || 0,
        title: won
          ? FootyI18n.t('pw_magnificent_title', 'MAGNIFICENT!')
          : FootyI18n.t('top10_game_over_title', 'GAME OVER'),
        message: won
          ? FootyI18n.t('pw_deduced_in_clues', { player: pName, count: cluesNeeded })
          : FootyI18n.t(
              FootyEngineKit.isActiveLeagueMode(GAME_ID) ? 'pw_loss_league' : 'pw_loss_tomorrow',
              {
                player: pName,
              }
            ),
        extraText: pName,
        extraPlayerId: activeGameData ? activeGameData.mystery_id : null,
        extraPlayerName: pName,
        playerName: pName,
        targetName: pName,
        customEmojiGrid: generateEmojiGrid(won, score, total),
        guessHistory: guessHistory,
        backInTimeLinks: bitLinks,
        ...(isCustomPuzzle ? { isCustomPuzzle: true, customPuzzleMeta } : {}),
      });
    }

    function revealMysteryPlayerAndModalSummary(stats, { isNew = false, won = false } = {}) {
      const pName = activeGameData ? activeGameData.mystery_player : 'Mystery Player';
      const pNat = activeGameData ? activeGameData.mystery_nationality : '';
      const pPos = activeGameData ? activeGameData.mystery_position : '';
      const pVal = activeGameData ? activeGameData.mystery_peak_value : 0;

      const pId = activeGameData ? activeGameData.mystery_id : null;
      const heroDisplay = document.getElementById('mystery-player-display');
      if (heroDisplay) {
        heroDisplay.textContent = pName;
        if (
          typeof FootyUI !== 'undefined' &&
          typeof FootyUI.renderPlayerProfileLink === 'function' &&
          typeof FootyUI.buildPlayerProfileUrl === 'function' &&
          FootyUI.buildPlayerProfileUrl(pId)
        ) {
          heroDisplay.innerHTML = FootyUI.renderPlayerProfileLink(pName, pId);
        }
        heroDisplay.classList.add('text-accent');
        if (isNew && won) {
          heroDisplay.classList.add('fa-reveal-hero');
        }
      }
      const natVal =
        typeof FootyI18n !== 'undefined' && typeof FootyI18n.translateNationality === 'function'
          ? FootyI18n.translateNationality(pNat)
          : pNat;
      const posVal =
        typeof FootyI18n !== 'undefined' && typeof FootyI18n.translatePosition === 'function'
          ? FootyI18n.translatePosition(pPos)
          : pPos;

      const heroMeta = document.getElementById('mystery-player-meta-display');
      const peakStr =
        pVal > 0 ? FootyI18n.t('teammates_peak_value', { val: Math.round(pVal / 1000000) }) : '';
      const hasFullMeta = Boolean(natVal && posVal && peakStr);
      const partialMeta = [natVal, posVal, peakStr].filter(Boolean).join(' · ');
      if (heroMeta) {
        heroMeta.textContent = hasFullMeta ? `${natVal} · ${posVal} · ${peakStr}` : partialMeta;
        heroMeta.classList.toggle('hidden', !heroMeta.textContent);
      }

      const natEl = document.getElementById('mystery-nat-text');
      if (natEl) natEl.textContent = natVal;
      const posEl = document.getElementById('mystery-pos-text');
      if (posEl) posEl.textContent = posVal;
      document.getElementById('hint-nat-btn')?.classList.add('hidden');
      if (natVal) document.getElementById('player-nat-badge')?.classList.remove('hidden');
      document.getElementById('hint-pos-btn')?.classList.add('hidden');
      if (posVal) document.getElementById('player-pos-badge')?.classList.remove('hidden');

      const modalMystery = document.getElementById('modal-mystery-player');
      if (modalMystery) {
        modalMystery.textContent = pName;
        if (
          typeof FootyUI !== 'undefined' &&
          typeof FootyUI.renderPlayerProfileLink === 'function' &&
          typeof FootyUI.buildPlayerProfileUrl === 'function' &&
          FootyUI.buildPlayerProfileUrl(pId)
        ) {
          modalMystery.innerHTML = FootyUI.renderPlayerProfileLink(pName, pId);
        }
      }
      const modalMeta = document.getElementById('modal-player-meta');
      if (modalMeta) {
        modalMeta.textContent = hasFullMeta ? `${natVal} · ${posVal} · ${peakStr}` : partialMeta;
      }
      const modalBest = document.getElementById('modal-best');
      if (modalBest && stats) modalBest.textContent = stats.bestStreak || 0;

      return pName;
    }
  }
);
