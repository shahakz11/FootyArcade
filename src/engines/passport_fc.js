const tr = (key, fallback, vars) => {
  if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.tr === 'function') {
    return FootyI18n.tr(key, fallback, vars);
  }
  if (!vars || typeof fallback !== 'string') return fallback;
  return fallback.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
};

// ── Country Flag Mapping ──────────────────────────────────
const COUNTRY_FLAGS = {
  France: '🇫🇷',
  Argentina: '🇦🇷',
  'Ivory Coast': '🇨🇮',
  "Cote d'Ivoire": '🇨🇮',
  Iceland: '🇮🇸',
  Spain: '🇪🇸',
  Brazil: '🇧🇷',
  England: '🏴󠁧󠁢󠁥󠁮󠁧󠁿',
  Germany: '🇩🇪',
  Italy: '🇮🇹',
  Netherlands: '🇳🇱',
  Portugal: '🇵🇹',
  Uruguay: '🇺🇾',
  Belgium: '🇧🇪',
  Croatia: '🇭🇷',
  Colombia: '🇨🇴',
  Chile: '🇨🇱',
  Denmark: '🇩🇰',
  Sweden: '🇸🇪',
  Norway: '🇳🇴',
  Poland: '🇵🇱',
  'United States': '🇺🇸',
  Mexico: '🇲🇽',
  Nigeria: '🇳🇬',
  Cameroon: '🇨🇲',
  Senegal: '🇸🇳',
  Ghana: '🇬🇭',
  Egypt: '🇪🇬',
  Morocco: '🇲🇦',
  Algeria: '🇩🇿',
  Turkey: '🇹🇷',
  Türkiye: '🇹🇷',
  Ukraine: '🇺🇦',
  Serbia: '🇷🇸',
  Switzerland: '🇨🇭',
  Austria: '🇦🇹',
  'Czech Republic': '🇨🇿',
  Scotland: '🏴󠁧󠁢󠁳󠁣󠁴󠁿',
  Wales: '🏴󠁧󠁢󠁷󠁬󠁳󠁿',
  'Republic of Ireland': '🇮🇪',
  Ireland: '🇮🇪',
  'Northern Ireland': '🇬🇧',
  Japan: '🇯🇵',
  'South Korea': '🇰🇷',
  Australia: '🇦🇺',
  Canada: '🇨🇦',
  'Costa Rica': '🇨🇷',
  Gabon: '🇬🇦',
  Bulgaria: '🇧🇬',
  Finland: '🇫🇮',
  Romania: '🇷🇴',
  Greece: '🇬🇷',
  Hungary: '🇭🇺',
  Slovakia: '🇸🇰',
  Slovenia: '🇸🇮',
  'Bosnia & Herzegovina': '🇧🇦',
  'Bosnia and Herzegovina': '🇧🇦',
  'North Macedonia': '🇲🇰',
  Montenegro: '🇲🇪',
  Albania: '🇦🇱',
  Kosovo: '🇽🇰',
  Georgia: '🇬🇪',
  Armenia: '🇦🇲',
  Israel: '🇮🇱',
  Mali: '🇲🇱',
  Guinea: '🇬🇳',
  'Burkina Faso': '🇧🇫',
  'DR Congo': '🇨🇩',
  'South Africa': '🇿🇦',
  Togo: '🇹🇬',
  Ecuador: '🇪🇨',
  Paraguay: '🇵🇾',
  Peru: '🇵🇪',
  Venezuela: '🇻🇪',
  Curacao: '🇨🇼',
  'Cape Verde': '🇨🇻',
  Luxembourg: '🇱🇺',
};

function getFlag(nat) {
  return COUNTRY_FLAGS[nat] || '🌐';
}

// ── Country to Nationality Demonym Mapping ─────────────────
const COUNTRY_DEMONYMS = {
  Albania: 'Albanian',
  Algeria: 'Algerian',
  Argentina: 'Argentine',
  Armenia: 'Armenian',
  Australia: 'Australian',
  Austria: 'Austrian',
  Belgium: 'Belgian',
  'Bosnia & Herzegovina': 'Bosnian',
  'Bosnia and Herzegovina': 'Bosnian',
  Brazil: 'Brazilian',
  Bulgaria: 'Bulgarian',
  'Burkina Faso': 'Burkinabe',
  Cameroon: 'Cameroonian',
  Canada: 'Canadian',
  'Cape Verde': 'Cape Verdean',
  Chile: 'Chilean',
  Colombia: 'Colombian',
  'Costa Rica': 'Costa Rican',
  Croatia: 'Croatian',
  Curacao: 'Curacaoan',
  'Czech Republic': 'Czech',
  'DR Congo': 'Congolese',
  Congo: 'Congolese',
  Denmark: 'Danish',
  Ecuador: 'Ecuadorian',
  Egypt: 'Egyptian',
  England: 'English',
  Finland: 'Finnish',
  France: 'French',
  Gabon: 'Gabonese',
  Georgia: 'Georgian',
  Germany: 'German',
  Ghana: 'Ghanaian',
  Greece: 'Greek',
  Guinea: 'Guinean',
  'Guinea-Bissau': 'Bissau-Guinean',
  Hungary: 'Hungarian',
  Iceland: 'Icelandic',
  Iran: 'Iranian',
  Israel: 'Israeli',
  Italy: 'Italian',
  'Ivory Coast': 'Ivorian',
  "Cote d'Ivoire": 'Ivorian',
  Japan: 'Japanese',
  Kenya: 'Kenyan',
  Kosovo: 'Kosovar',
  Liberia: 'Liberian',
  Luxembourg: 'Luxembourgish',
  Mali: 'Malian',
  Mexico: 'Mexican',
  Montenegro: 'Montenegrin',
  Morocco: 'Moroccan',
  Netherlands: 'Dutch',
  Nigeria: 'Nigerian',
  'North Macedonia': 'North Macedonian',
  Norway: 'Norwegian',
  Panama: 'Panamanian',
  Paraguay: 'Paraguayan',
  Peru: 'Peruvian',
  Poland: 'Polish',
  Portugal: 'Portuguese',
  Qatar: 'Qatari',
  'Republic of Ireland': 'Irish',
  Ireland: 'Irish',
  'Northern Ireland': 'Northern Irish',
  Romania: 'Romanian',
  'Saudi Arabia': 'Saudi',
  Scotland: 'Scottish',
  Senegal: 'Senegalese',
  Serbia: 'Serbian',
  Slovakia: 'Slovak',
  Slovenia: 'Slovenian',
  'South Africa': 'South African',
  'South Korea': 'South Korean',
  Spain: 'Spanish',
  Sweden: 'Swedish',
  Switzerland: 'Swiss',
  Tanzania: 'Tanzanian',
  Togo: 'Togolese',
  'Trinidad and Tobago': 'Trinidadian',
  Tunisia: 'Tunisian',
  Turkey: 'Turkish',
  Türkiye: 'Turkish',
  Ukraine: 'Ukrainian',
  'United States': 'American',
  USA: 'American',
  Uruguay: 'Uruguayan',
  Venezuela: 'Venezuelan',
  Wales: 'Welsh',
};

function getDemonym(country) {
  return COUNTRY_DEMONYMS[country] || country;
}

function getArticle(word) {
  if (!word) return 'A';
  const first = word.trim().charAt(0).toUpperCase();
  return ['A', 'E', 'I', 'O', 'U'].includes(first) ? 'AN' : 'A';
}

// Deduplicate spelling variants (accents vs non-accents) to canonical names
function dedupeCanonicalNames(names) {
  if (!Array.isArray(names)) return [];
  const seen = new Map();
  for (const name of names) {
    if (!name || typeof name !== 'string') continue;
    const norm = FootyUI.normalizeStr(name);
    if (!seen.has(norm)) {
      seen.set(norm, name);
    } else {
      const existing = seen.get(norm);
      if (name !== norm && existing === norm) {
        seen.set(norm, name);
      }
    }
  }
  return Array.from(seen.values());
}

// ── Global Game Variables ─────────────────────────────
const GAME_ID = 'passport_fc';
const INITIAL_LIVES = 5;
FootyUI.bootGamePermalink(
  {
    gameId: GAME_ID,
    embeddedData: typeof DAILY_PASSPORT_GAME !== 'undefined' ? DAILY_PASSPORT_GAME : null,
  },
  ({
    gameData: initialGameData,
    puzzleNum: initialPuzzleNum,
    puzzleId: _bootPuzzleId,
    isBackInTime,
    dayOffset,
    maxBackDays = 7,
  }) => {
    let activeGameData = initialGameData;
    let puzzleNum = initialPuzzleNum;
    // Key playerMap by canonical player_id (falling back to name|nationality|position) so homonyms like Ronaldo and Rodri are never collapsed
    const rawPlayers = typeof ALL_PLAYERS !== 'undefined' ? ALL_PLAYERS : [];
    const allPlayersList = FootyUI.dedupePlayers(rawPlayers);

    const initialPuzzleId =
      _bootPuzzleId !== undefined
        ? _bootPuzzleId
        : typeof activeGameData !== 'undefined' &&
            activeGameData &&
            (activeGameData.puzzle_id || activeGameData.puzzle_num)
          ? activeGameData.puzzle_id || activeGameData.puzzle_num
          : puzzleNum;
    let puzzleId = initialPuzzleId;
    const gameNote = typeof GAME_NOTE !== 'undefined' ? GAME_NOTE : '';

    // Session State
    let activeStepIndex = 0;
    let newlySolvedStepIdx = null;
    let guessedPlayers = []; // player names already used
    let stepRecords = []; // { step: 0, won: bool, guessed: name, skipped: bool }
    let gameOver = false;
    let currentOutcomeReason = null;
    let revealedHints = new Set(); // tracks step indexes where hint was revealed

    // FootyUI Controller Instances
    let dropdown, livesCtrl, wrongGuesses, modal, storage;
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
      isGameOver: () => gameOver,
      varLifecycle: () => varLifecycle,
      onPendingLoss: () => endGame(false, 'out_of_lives'),
      buildState: () => ({
        activeStepIndex: activeStepIndex,
        lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
        guessedPlayers: guessedPlayers,
        stepRecords: stepRecords,
        revealedHints: Array.from(revealedHints),
        wrongGuesses: wrongGuesses ? wrongGuesses.getAll() : [],
      }),
      getCompletedSnapshotKey: (leagueScope, pNum, isBit) =>
        `passport_fc${leagueScope}_steps_${isBit ? 'bit_' : ''}${pNum}`,
      onAlreadyPlayed: (result, { isRestore, completedSnapshot }) => {
        gameOver = true;
        const isLegacyLoss =
          result.outcome === 'loss' || (!result.won && result.outcome !== 'partial');
        const restoredLives =
          typeof result.lives === 'number' && Number.isFinite(result.lives)
            ? result.lives
            : isLegacyLoss
              ? 0
              : INITIAL_LIVES;
        if (livesCtrl) {
          livesCtrl.set(restoredLives, { silent: true });
        }
        currentOutcomeReason = !result.won
          ? result.outcomeReason ||
            (isLegacyLoss ? (restoredLives > 0 ? 'give_up' : 'out_of_lives') : null)
          : null;

        if (Array.isArray(completedSnapshot)) {
          stepRecords = completedSnapshot;
        }

        guessedPlayers = stepRecords.filter((r) => r && r.won).map((r) => r.guessed);

        renderLadderUI();
        populateSummaryBreakdown();
        document.getElementById('endgame-summary-section').classList.remove('hidden');
        document.getElementById('fa-guess-panel').classList.add('hidden');
        const addLifeBtn = document.getElementById('add-life-btn');
        if (addLifeBtn) addLifeBtn.classList.add('hidden');
        showPassportModal(isRestore);
      },
      onRestoreInProgress: (saved) => {
        if (typeof saved.activeStepIndex === 'number') {
          activeStepIndex = saved.activeStepIndex;
        }
        if (typeof saved.lives === 'number' && livesCtrl) {
          livesCtrl.set(saved.lives);
        }
        if (Array.isArray(saved.guessedPlayers)) {
          guessedPlayers = [...saved.guessedPlayers];
        }
        if (Array.isArray(saved.stepRecords)) {
          stepRecords = [...saved.stepRecords];
        }
        if (Array.isArray(saved.revealedHints)) {
          revealedHints = new Set(saved.revealedHints);
        }
        if (Array.isArray(saved.wrongGuesses) && wrongGuesses) {
          wrongGuesses.restore(saved.wrongGuesses);
        }

        renderLadderUI();
        if (activeStepIndex < activeGameData.total_steps) {
          updateActiveStepPanel();
        }
      },
    });

    FootyEngineKit.onReady(() => {
      const ui = FootyEngineKit.createStandardUI({
        gameId: GAME_ID,
        accentColor: '#10b981',
        wrongGuesses: true,
        lives: {
          initial: INITIAL_LIVES,
          addBtnId: 'add-life-btn',
          isGameOver: () => gameOver,
          onDead: () => {
            if (varLifecycle && varLifecycle.isAutoDeadSuppressed()) return;
            if (!gameOver) endGame(false, 'out_of_lives');
          },
        },
        modal: {
          extraInfoId: 'modal-club-name',
          gifContainerId: 'modal-gif-container',
          gifId: 'modal-gif',
          onSecondaryClose: () => {
            const sum = document.getElementById('endgame-summary-section');
            if (sum) FootyUI.scrollToElement(sum);
          },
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

      // Autocomplete setup
      dropdown = new FootyUI.FootyDropdown({
        catalogType: 'players',
        inputId: 'guess-input',
        listId: 'autocomplete-list',
        data: allPlayersList,
        labelFn: (p) => p.Name,
        isUsedFn: (p) => {
          if (!p) return false;
          const alreadyGuessed = guessedPlayers.some((g) => {
            if (typeof g === 'object' && g && g.player_id != null && p.player_id != null) {
              return String(g.player_id) === String(p.player_id);
            }
            return FootyUI.isPlayerMatch(g, p);
          });
          const alreadyWrong =
            wrongGuesses && typeof wrongGuesses.has === 'function' && wrongGuesses.has(p);
          return Boolean(alreadyGuessed || alreadyWrong);
        },
      });

      setupEvents();
      initUI();
      persistence.hydrate();

      // Real-time Cloud Synchronization of Community VAR Overrides
      if (FootyUI.syncPuzzleOverrides) {
        const bootPuzzleId = puzzleId;
        FootyUI.syncPuzzleOverrides('passport_fc', bootPuzzleId, (overrides) => {
          if (puzzleId !== bootPuzzleId || FootyEngineKit.isPassAndPlayActive()) return;
          if (!activeGameData || !Array.isArray(activeGameData.steps)) return;
          overrides.forEach((ov) => {
            const playerName = ov.player_name;
            if (!playerName) return;

            const matchedSteps = FootyUI.resolveOverrideSteps(activeGameData.steps, ov, {
              matchNationality: true,
            });
            // Skip unscoped overrides instead of injecting into all steps
            if (matchedSteps.length === 0) return;

            let poolPid = null;
            matchedSteps.forEach((step) => {
              if (!Array.isArray(step.valid_players)) return;
              const pid = FootyUI.resolveOverridePlayerId
                ? FootyUI.resolveOverridePlayerId(ov, allPlayersList, {
                    nationality: step.nationality || ov.nationality,
                  })
                : ov.player_id || null;
              const normPid =
                pid != null && String(pid).trim() && String(pid).trim() !== '0'
                  ? String(pid).trim()
                  : null;
              if (normPid && poolPid === null) poolPid = pid;
              const ids = Array.isArray(step.valid_player_ids) ? step.valid_player_ids : null;
              const exists =
                (normPid && ids && ids.some((v) => v != null && String(v).trim() === normPid)) ||
                step.valid_players.some(
                  (p, i) =>
                    FootyUI.isPlayerMatch(p, playerName) &&
                    (!normPid ||
                      !ids ||
                      ids[i] == null ||
                      String(ids[i]).trim() === '' ||
                      String(ids[i]).trim() === normPid)
                );
              if (!exists) {
                if (ids) while (ids.length < step.valid_players.length) ids.push(null);
                step.valid_players.push(playerName);
                if (ids) ids.push(normPid ? pid : null);
              }
            });

            FootyUI.upsertOverridePlayer(
              allPlayersList,
              ov,
              poolPid != null ? { Position: '', player_id: poolPid } : { Position: '' }
            );
          });
        });
      }
    });

    function resetBoardForMatch(newData, meta) {
      if (typeof varLifecycle !== 'undefined' && varLifecycle)
        varLifecycle.clearPendingLoss({ preserveStorage: true });
      if (newData && typeof newData === 'object') {
        activeGameData = newData;
        if (meta?.puzzleNum != null) puzzleNum = meta.puzzleNum;
        if (meta?.puzzleId != null) puzzleId = meta.puzzleId;
      } else if (meta?.restoreInitial) {
        activeGameData = initialGameData;
        puzzleNum = initialPuzzleNum;
        puzzleId = initialPuzzleId;
      }
      activeStepIndex = 0;
      guessedPlayers = [];
      stepRecords = [];
      gameOver = false;
      currentOutcomeReason = null;
      revealedHints = new Set();
      if (wrongGuesses && typeof wrongGuesses.clear === 'function') {
        wrongGuesses.clear();
      }
      const wrongEl = document.getElementById('wrong-count');
      if (wrongEl) wrongEl.textContent = '0';
      if (livesCtrl) livesCtrl.set(INITIAL_LIVES);
      const summarySec = document.getElementById('endgame-summary-section');
      if (summarySec) summarySec.classList.add('hidden');
      const gp = document.getElementById('fa-guess-panel');
      if (gp) {
        gp.classList.remove('hidden');
        gp.style.display = '';
      }
      const giveUpBtn = document.getElementById('give-up-btn');
      if (giveUpBtn) giveUpBtn.classList.remove('hidden');
      initUI();
    }

    function exitToSolo() {
      activeGameData = initialGameData;
      puzzleNum = initialPuzzleNum;
      puzzleId = initialPuzzleId;
      resetBoardForMatch();
      const addLifeBtn = document.getElementById('add-life-btn');
      if (addLifeBtn) addLifeBtn.classList.remove('hidden');
      persistence.checkPlayed();
      if (!gameOver) persistence.restore();
    }

    function revealAllRemaining() {
      if (typeof varLifecycle !== 'undefined' && varLifecycle) varLifecycle.clearPendingLoss();
      gameOver = true;
      const gp = document.getElementById('fa-guess-panel');
      if (gp) gp.classList.add('hidden');
      const addLifeBtn = document.getElementById('add-life-btn');
      if (addLifeBtn) addLifeBtn.classList.add('hidden');
      const giveUpBtn = document.getElementById('give-up-btn');
      if (giveUpBtn) giveUpBtn.classList.add('hidden');
      renderLadderUI();
    }

    function replayReveal(move) {
      if (gameOver || !activeGameData) return;
      const totalSteps =
        Number(activeGameData.total_steps) ||
        (Array.isArray(activeGameData.steps) ? activeGameData.steps.length : 0);
      if (totalSteps <= 0) return;
      const hasSlotId = Array.isArray(move?.slotIds) && move.slotIds.length > 0;
      const targetIdx = hasSlotId ? Number(move.slotIds[0]) : activeStepIndex;
      if (!Number.isInteger(targetIdx) || targetIdx < 0 || targetIdx >= totalSteps) return;
      if (stepRecords[targetIdx] || targetIdx < activeStepIndex) return;
      stepRecords[targetIdx] = {
        step: targetIdx,
        won: false,
        guessed: 'Skipped',
        skipped: true,
      };
      if (wrongGuesses && typeof wrongGuesses.clear === 'function') {
        wrongGuesses.clear();
      }
      const wrongElSkipped = document.getElementById('wrong-count');
      if (wrongElSkipped) wrongElSkipped.textContent = '0';
      activeStepIndex = Math.max(activeStepIndex, targetIdx + 1);
      renderLadderUI();
      if (activeStepIndex < totalSteps) {
        updateActiveStepPanel({ focusInput: false });
      }
    }

    const pnpAdapter = {
      gameId: GAME_ID,
      accentColor: '#10b981',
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
      document.getElementById('skip-step-btn').addEventListener('click', skipCurrentStep);
      FootyEngineKit.bindPassAndPlay(() => pnpAdapter);

      // Input Enter key: if dropdown is open, select highlighted or top result, then submit
      FootyEngineKit.bindGuessEnter({
        mode: 'select-and-submit',
        dropdown: () => dropdown,
        onSubmit: submitGuess,
      });

      // Hint Button
      document.getElementById('hint-btn').addEventListener('click', revealActiveHint);

      // Give Up button
      FootyEngineKit.bindGiveUpButton({
        isGameOver: () => gameOver,
        messageKey: 'pf_give_up_msg',
        messageFallback:
          'Are you sure you want to give up? The full ladder answers will be revealed.',
        onConfirm: () => {
          const score = stepRecords.filter((r) => r && r.won).length;
          FootyUI.trackGiveUp({
            step: activeStepIndex + 1,
            score: score,
            maxScore: activeGameData.total_steps,
            lives: livesCtrl.get(),
            target: activeGameData.club,
          });
          endGame(false, 'give_up');
        },
      });

      // Reopen Modal from summary
      document.getElementById('reopen-modal-btn').addEventListener('click', () => {
        showPassportModal(true);
      });
    }

    function initUI() {
      if (!activeGameData) return;

      // Puzzle badge
      document.getElementById('puzzle-badge').textContent = isBackInTime
        ? FootyI18n.t('puzzle_badge_past', { num: puzzleNum })
        : `PUZZLE #${puzzleNum}`;

      // Initialize anchor club text
      const clubName = activeGameData.club || '...';
      document.getElementById('anchor-club-name').textContent = clubName;
      document.getElementById('anchor-club-subtext').textContent = clubName;
      document.getElementById('total-steps').textContent = activeGameData.total_steps || 4;

      // Game note
      FootyUI.initGameNote(gameNote);

      renderLadderUI();
      updateActiveStepPanel();
    }

    function renderLadderUI() {
      const container = document.getElementById('ladder-steps-container');
      container.innerHTML = '';

      const steps = activeGameData.steps || [];
      steps.forEach((st, idx) => {
        const isCurrent = idx === activeStepIndex && !gameOver;
        const isPassed = idx < activeStepIndex || (gameOver && stepRecords[idx]);
        const isSkipped = stepRecords[idx]?.skipped;
        const rec = stepRecords[idx];
        const flag = getFlag(st.nationality);
        const isUnicorn = st.step_number === 4 || st.difficulty === 'The Unicorn';

        let cardBorderClass = 'fa-locked-surface border-white/10';
        if (isCurrent) {
          cardBorderClass = isUnicorn
            ? 'unicorn-glow bg-surface border-purple-500'
            : 'active-node-glow bg-surface border-accent';
        } else if (isPassed) {
          cardBorderClass = isSkipped
            ? 'border-error/40 bg-surface/60'
            : 'border-correct/40 bg-surface/80';
        }

        const isNewlySolved = newlySolvedStepIdx === idx && isPassed && !isSkipped;
        const card = document.createElement('div');
        card.className = `p-4 sm:p-5 rounded-2xl border transition-all duration-300 relative z-10 ${cardBorderClass}${
          isNewlySolved ? ' fa-reveal-slot fa-reveal-glow' : ''
        }`;
        if (isPassed && rec && !isSkipped && rec.pnpOwner) {
          FootyEngineKit.applySlotOwnerClass?.(card, rec.pnpOwner);
        }

        // Progressive reveal: Lock future steps until current step is completed (unless game over)
        if (!isCurrent && !isPassed && !gameOver) {
          card.innerHTML = `
                <div class="flex flex-wrap items-center justify-between gap-2">
                    <div class="flex items-center gap-3 min-w-0">
                        <div class="w-10 h-10 shrink-0 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center fa-locked-text">
                            <span class="material-symbols-outlined text-xl" aria-hidden="true">flight_takeoff</span>
                        </div>
                        <div class="min-w-0">
                            <div class="flex flex-wrap items-center gap-2">
                                <span class="font-headline text-lg sm:text-xl fa-locked-text uppercase tracking-wide">${FootyI18n.t('pf_stamp_upper', { num: idx + 1 })}</span>
                                <span class="text-[10px] font-mono px-2 py-0.5 rounded-md bg-white/5 fa-locked-text border border-white/10">${FootyI18n.t('pf_locked_upper', 'LOCKED')}</span>
                            </div>
                            <span class="text-xs font-mono fa-locked-text block break-words">${FootyI18n.t('pf_complete_prev_stamp', { num: idx })}</span>
                        </div>
                    </div>
                    <div class="shrink-0">
                        <span class="inline-flex items-center gap-1 text-xs font-mono fa-locked-text"><span class="material-symbols-outlined text-sm" aria-hidden="true">lock</span> ${FootyI18n.t('pf_locked_label', 'Locked')}</span>
                    </div>
                </div>
            `;
          container.appendChild(card);
          return;
        }

        // Difficulty pill color
        let diffPill = 'bg-white/10 text-on-surface-variant';
        if (st.difficulty === 'Easy') diffPill = 'bg-accent/15 text-accent border border-accent/30';
        else if (st.difficulty === 'Medium')
          diffPill = 'bg-sky-500/15 text-sky-400 border border-sky-500/30';
        else if (st.difficulty === 'Hard')
          diffPill = 'bg-amber-500/15 text-amber-400 border border-amber-500/30';
        else if (isUnicorn)
          diffPill =
            'bg-purple-500/20 text-purple-300 border border-purple-500/40 font-bold pulse-anim';

        const canonicalPool = dedupeCanonicalNames(st.valid_players);
        const poolCount = canonicalPool.length || st.pool_size;
        let poolText;
        if (gameOver) {
          poolText =
            poolCount === 1
              ? FootyI18n.t('pf_only_one_unicorn', 'Only 1 Qualifying Unicorn!')
              : FootyI18n.t('pf_qualifying_players', { count: poolCount });
        } else {
          poolText = isUnicorn
            ? FootyI18n.t('pf_unicorn_stamp', 'The Unicorn Stamp')
            : FootyI18n.t('pf_stamp_title', { num: idx + 1 });
        }

        let statusBadge;
        if (isPassed) {
          if (isSkipped) {
            statusBadge = `<span class="inline-flex items-center gap-1 text-xs font-mono text-error font-bold"><span class="material-symbols-outlined text-sm" aria-hidden="true">cancel</span> ${FootyI18n.t('passport_skipped', 'Skipped')}</span>`;
          } else {
            const ownerBadgeHtml =
              rec && rec.pnpOwner && window.FootyPassAndPlay?.renderOwnerBadgeHtml
                ? `${window.FootyPassAndPlay.renderOwnerBadgeHtml(rec.pnpOwner)} `
                : '';
            statusBadge = `<span class="inline-flex items-center gap-1.5 text-xs font-mono text-correct font-bold">${ownerBadgeHtml}<span class="material-symbols-outlined text-sm" aria-hidden="true">check_circle</span> ${FootyI18n.t('outcome_solved', 'Solved')}</span>`;
          }
        } else if (isCurrent) {
          statusBadge = `<span class="inline-flex items-center gap-1 text-xs font-mono text-accent font-bold"><span class="material-symbols-outlined text-sm" aria-hidden="true">sync</span> ${FootyI18n.t('pf_in_progress', 'In Progress')}</span>`;
        } else {
          statusBadge = `<span class="inline-flex items-center gap-1 text-xs font-mono fa-locked-text"><span class="material-symbols-outlined text-sm" aria-hidden="true">lock</span> ${FootyI18n.t('pf_locked_label', 'Locked')}</span>`;
        }

        // Answer reveal section for passed or game over
        let answerDetail = '';
        const hasKit = typeof FootyEngineKit !== 'undefined';
        const buckets = activeGameData && activeGameData.rarity_buckets;
        const stepBenchmarks =
          gameOver && hasKit && typeof FootyEngineKit.getSlotRarityBenchmarks === 'function'
            ? FootyEngineKit.getSlotRarityBenchmarks(st.valid_players, st.rarity_weights, buckets)
            : null;
        const benchmarksHtml =
          stepBenchmarks && typeof FootyEngineKit.renderCandidateBenchmarksHtml === 'function'
            ? FootyEngineKit.renderCandidateBenchmarksHtml(stepBenchmarks)
            : '';

        const resolveStepPlayerId = (playerName) => {
          const validPlayers = Array.isArray(st.valid_players) ? st.valid_players : [];
          const validIds = Array.isArray(st.valid_player_ids) ? st.valid_player_ids : [];
          if (!validIds.length || !playerName) return null;
          const normTarget = FootyUI.normalizeStr(playerName);
          for (let i = 0; i < validPlayers.length && i < validIds.length; i++) {
            if (FootyUI.normalizeStr(validPlayers[i]) === normTarget) return validIds[i];
          }
          return null;
        };
        const formatProfileName = (playerName, explicitId) => {
          const pid = explicitId ?? resolveStepPlayerId(playerName);
          return typeof FootyUI !== 'undefined' &&
            typeof FootyUI.renderPlayerProfileLink === 'function'
            ? FootyUI.renderPlayerProfileLink(playerName, pid)
            : playerName;
        };

        if (isPassed && rec && !isSkipped) {
          const pickWeight =
            hasKit && typeof FootyEngineKit.lookupPlayerRarityWeight === 'function'
              ? FootyEngineKit.lookupPlayerRarityWeight(
                  rec.guessed,
                  st.valid_players,
                  st.rarity_weights,
                  buckets
                )
              : null;
          const pickRarityBadge =
            pickWeight !== null && typeof FootyEngineKit.renderRarityBadgeHtml === 'function'
              ? ` ${FootyEngineKit.renderRarityBadgeHtml(pickWeight)}`
              : '';
          const poolBadge = gameOver
            ? `<span class="text-[11px] font-mono text-accent/80">${FootyI18n.t('pf_total_qualifying', { count: poolCount })}</span>`
            : '';
          const guessedHtml = formatProfileName(rec.guessed, rec.player_id);
          answerDetail = `
                <div class="mt-2 pt-2 border-t border-white/5 flex items-center justify-between gap-2 flex-wrap">
                    <span class="text-xs font-mono text-on-surface-variant inline-flex items-center gap-1.5 flex-wrap">${FootyI18n.t('pf_your_answer', 'Your answer:')} <strong class="text-white font-bold">${guessedHtml}</strong>${pickRarityBadge}</span>
                    ${poolBadge}
                </div>
                ${benchmarksHtml}
            `;
        } else if (gameOver) {
          const sampleNames = dedupeCanonicalNames(st.sample_players || canonicalPool).slice(0, 3);
          const sampleHtml = sampleNames.map((n) => formatProfileName(n, null)).join(', ');
          answerDetail = `
                <div class="mt-2 pt-2 border-t border-white/5 text-xs font-mono text-on-surface-variant/80">
                    ${FootyI18n.t('pf_valid_label', 'Valid:')} <strong class="text-white">${sampleHtml}</strong>
                </div>
                ${benchmarksHtml}
            `;
        }

        card.innerHTML = `
            <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex items-center gap-3 min-w-0">
                    <span class="text-2xl sm:text-3xl shrink-0">${flag}</span>
                    <div class="min-w-0">
                        <div class="flex flex-wrap items-center gap-2">
                            <span class="font-headline text-lg sm:text-xl text-on-background uppercase tracking-wide">${localizeNationality(st.nationality)}</span>
                            <span class="text-[10px] font-mono px-2 py-0.5 rounded-md ${diffPill}">${localizeDifficulty(st.difficulty).toUpperCase()}</span>
                        </div>
                        <span class="text-xs font-mono text-on-surface-variant block break-words">${poolText}</span>
                    </div>
                </div>
                <div class="shrink-0">
                    ${statusBadge}
                </div>
            </div>
            ${answerDetail}
        `;

        container.appendChild(card);
      });
      newlySolvedStepIdx = null;
    }

    function updateActiveStepPanel({ focusInput = false } = {}) {
      if (gameOver || !activeGameData) {
        document.getElementById('fa-guess-panel').classList.add('hidden');
        return;
      }

      document.getElementById('fa-guess-panel').classList.remove('hidden');
      const step = activeGameData.steps[activeStepIndex];
      if (!step) return;

      document.getElementById('progress-step').textContent = activeStepIndex + 1;
      const activeLang =
        typeof FootyI18n !== 'undefined' && typeof FootyI18n.getLang === 'function'
          ? FootyI18n.getLang()
          : 'en';
      if (activeLang !== 'en') {
        const localizedDemonym =
          typeof FootyI18n !== 'undefined' && FootyI18n.translateDemonym
            ? FootyI18n.translateDemonym(step.nationality)
            : step.nationality;
        document.getElementById('active-step-label').textContent = tr(
          'pf_step_prompt_localized',
          `STEP ${activeStepIndex + 1} — NAME ${localizedDemonym.toUpperCase()} PLAYER FOR ${activeGameData.club.toUpperCase()}:`,
          {
            step: activeStepIndex + 1,
            demonym: localizedDemonym.toUpperCase(),
            club: activeGameData.club.toUpperCase(),
          }
        );
      } else {
        const demonym = getDemonym(step.nationality);
        const article = getArticle(demonym);
        document.getElementById('active-step-label').textContent =
          `STEP ${activeStepIndex + 1} — NAME ${article} ${demonym.toUpperCase()} PLAYER FOR ${activeGameData.club.toUpperCase()}:`;
      }

      // Reset hint box
      const hintBox = document.getElementById('hint-display-box');
      if (revealedHints.has(activeStepIndex)) {
        hintBox.classList.remove('hidden');
      } else {
        hintBox.classList.add('hidden');
      }

      // Clear input & dropdown state
      const input = document.getElementById('guess-input');
      input.value = '';
      const lang =
        typeof FootyI18n !== 'undefined' && typeof FootyI18n.getLang === 'function'
          ? FootyI18n.getLang()
          : 'en';
      const demonym =
        lang !== 'en' &&
        typeof FootyI18n !== 'undefined' &&
        typeof FootyI18n.translateDemonym === 'function'
          ? FootyI18n.translateDemonym(step.nationality)
          : getDemonym(step.nationality);
      input.placeholder = tr(
        'pfc_input_placeholder',
        `Type any ${demonym} footballer who played for ${activeGameData.club}...`,
        { demonym, club: activeGameData.club }
      );
      if (dropdown && typeof dropdown.clearSelection === 'function') {
        dropdown.clearSelection();
      }
      const list = document.getElementById('autocomplete-list');
      if (list) list.classList.add('hidden');
      if (focusInput && input && typeof input.focus === 'function') {
        try {
          input.focus({ preventScroll: true });
        } catch (_) {
          input.focus();
        }
      }
    }

    function revealActiveHint() {
      if (gameOver) return;
      const step = activeGameData.steps[activeStepIndex];
      if (!step) return;
      if (revealedHints.has(activeStepIndex)) return;
      if (FootyEngineKit.isPassAndPlayActive()) {
        const hintRes = FootyEngineKit.consumePassAndPlayHint();
        if (hintRes && !hintRes.allowed) return;
      }

      revealedHints.add(activeStepIndex);

      // Find a notable player from valid_players to base hint on
      const sampleName = (step.sample_players && step.sample_players[0]) || step.valid_players[0];
      const meta =
        allPlayersList.find(
          (p) => FootyUI.normalizeStr(p.Name) === FootyUI.normalizeStr(sampleName)
        ) ||
        (typeof FootyUI !== 'undefined' && FootyUI.FootyCatalog
          ? FootyUI.FootyCatalog.findCached('players', sampleName)
          : null);
      const pos = (meta && meta.Position) || 'First Team Player';

      // First letter masked: e.g. "E. G____"
      const parts = sampleName.split(' ');
      let masked = sampleName;
      if (parts.length > 1) {
        masked = `${parts[0][0]}. ${parts[parts.length - 1][0]}${'_'.repeat(parts[parts.length - 1].length - 1)}`;
      }

      const hintBox = document.getElementById('hint-display-box');
      const hintText = document.getElementById('hint-display-text');
      hintText.innerHTML = `Position: <strong class="text-white">${pos}</strong> &bull; Star initials: <strong class="text-white">${masked}</strong>`;
      hintBox.classList.remove('hidden');

      const currentStep = activeGameData.steps[activeStepIndex];
      FootyUI.trackHint({
        step: activeStepIndex + 1,
        hintType: 'passport_initials',
        hintText: `${currentStep ? currentStep.nationality : ''} | ${pos}`,
        lives: livesCtrl.get(),
      });

      const hintToastMsg = tr('toast_hint_revealed', 'Hint revealed! 💡');
      FootyUI.toast(hintToastMsg, 'info', { silentAnnounce: true });
      const posDisplay =
        typeof FootyI18n !== 'undefined' && FootyI18n.translatePosition
          ? FootyI18n.translatePosition(pos)
          : pos;
      const nameParts = String(sampleName || '')
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      const readableInitials =
        nameParts.length > 1
          ? `${nameParts[0][0].toUpperCase()}. ${nameParts[nameParts.length - 1][0].toUpperCase()}.`
          : nameParts.length === 1
            ? `${nameParts[0][0].toUpperCase()}.`
            : '';
      const posLabel = tr('pf_pos_label', `Position: ${posDisplay}`, { pos: posDisplay });
      const initialsLabel = readableInitials
        ? tr('pf_initials_label', `Initials: ${readableInitials}`, {
            initials: readableInitials,
          })
        : '';
      FootyUI.announceHint([posLabel, initialsLabel]);
      persistence.save();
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
      const rawVal = input.value.trim();
      const normVal = FootyUI.normalizeStr(rawVal);

      const errElem = document.getElementById('error-message');
      errElem.classList.add('hidden');

      if (!rawVal) {
        FootyUI.showGuessError("Please type a footballer's name.");
        return;
      }

      // Resolve player: 1) dropdown selection, 2) unsolved step targets, 3) catalog fallback
      const currentStep = activeGameData.steps[activeStepIndex];
      const selected =
        dropdown && typeof dropdown.getSelected === 'function' ? dropdown.getSelected() : null;
      const isAlreadyUsedPlayer = (cand) =>
        guessedPlayers.some((p) => {
          if (typeof p === 'object' && p && p.player_id != null && cand && cand.player_id != null) {
            return String(p.player_id) === String(cand.player_id);
          }
          return FootyUI.isPlayerMatch(p, cand);
        });
      const boardTargets = [];
      if (!selected && currentStep && Array.isArray(currentStep.valid_players)) {
        const validIds = Array.isArray(currentStep.valid_player_ids)
          ? currentStep.valid_player_ids
          : null;
        for (let i = 0; i < currentStep.valid_players.length; i++) {
          const vp = currentStep.valid_players[i];
          if (!vp) continue;
          const vid = validIds && i < validIds.length ? validIds[i] : null;
          const cand =
            typeof vp === 'string'
              ? vid != null && String(vid).trim() !== ''
                ? { Name: vp, player_id: vid }
                : { Name: vp }
              : vp;
          if (!isAlreadyUsedPlayer(cand)) boardTargets.push(cand);
        }
      }
      const matchedPlayer =
        selected ||
        (await FootyUI.resolveBoardAwarePlayer({
          rawGuess: rawVal,
          selected,
          targets: boardTargets,
          secondaryTargets: guessedPlayers,
          pools: [allPlayersList],
          fallback: async () =>
            allPlayersList.find(
              (p) => FootyUI.isPlayerMatch(p, rawVal) || FootyUI.normalizeStr(p.Name) === normVal
            ) ||
            (dropdown && typeof dropdown.resolveMatch === 'function'
              ? await dropdown.resolveMatch(rawVal, { exactOnly: true })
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

      // Clear input and dropdown state upon valid resolution
      input.value = '';
      const list = document.getElementById('autocomplete-list');
      if (list) list.classList.add('hidden');
      if (dropdown && typeof dropdown.clearSelection === 'function') {
        dropdown.clearSelection();
      }

      const playerName = matchedPlayer.Name;
      const currentScore = stepRecords.filter((r) => r && r.won).length;

      // Check if player was already guessed in an earlier step (by player_id when available, else name)
      const alreadyGuessed = guessedPlayers.some((p) => {
        if (typeof p === 'object' && p && p.player_id != null && matchedPlayer.player_id != null) {
          return String(p.player_id) === String(matchedPlayer.player_id);
        }
        return FootyUI.isPlayerMatch(p, matchedPlayer);
      });
      if (alreadyGuessed) {
        FootyUI.trackGuess({
          guess: playerName,
          isCorrect: false,
          isDuplicate: true,
          step: activeStepIndex + 1,
          target: currentStep.nationality,
          lives: livesCtrl.get(),
          score: currentScore,
          maxScore: activeGameData.total_steps,
          extraDetails: 'duplicate guess',
        });
        FootyUI.showGuessError('You already used this player in an earlier step!');
        return;
      }

      const hasValidIdList =
        Array.isArray(currentStep.valid_player_ids) && currentStep.valid_player_ids.length > 0;
      const isStepValid =
        hasValidIdList && matchedPlayer.player_id != null
          ? currentStep.valid_player_ids.some(
              (vid) => String(vid) === String(matchedPlayer.player_id)
            )
          : currentStep.valid_players.some(
              (vp) => FootyUI.isPlayerMatch(matchedPlayer, vp) || FootyUI.isPlayerMatch(rawVal, vp)
            );

      if (isStepValid) {
        // Correct!
        const pnpRes = pnpActive
          ? FootyEngineKit.onGuessResult({
              isCorrect: true,
              points: 1,
              slotIds: [activeStepIndex],
              guess: playerName,
            })
          : null;
        guessedPlayers.push(
          matchedPlayer.player_id != null
            ? { Name: playerName, player_id: matchedPlayer.player_id }
            : playerName
        );
        stepRecords[activeStepIndex] = {
          step: activeStepIndex,
          won: true,
          guessed: playerName,
          skipped: false,
          ...(pnpRes?.owner ? { pnpOwner: pnpRes.owner } : {}),
        };

        FootyUI.trackGuess({
          guess: playerName,
          isCorrect: true,
          step: activeStepIndex + 1,
          target: currentStep.nationality,
          lives: livesCtrl.get(),
          score: currentScore + 1,
          maxScore: activeGameData.total_steps,
        });

        FootyUI.showFeedback({
          isCorrect: true,
          title: FootyI18n.t('pf_stamp_collected_title', 'STAMP COLLECTED!'),
          message: FootyI18n.t('pf_stamp_collected_msg', {
            player: playerName,
            club: activeGameData.club,
            nat: localizeNationality(currentStep.nationality),
          }),
        });

        if (wrongGuesses && typeof wrongGuesses.clear === 'function') {
          wrongGuesses.clear();
        }
        const wrongElSolved = document.getElementById('wrong-count');
        if (wrongElSolved) wrongElSolved.textContent = '0';
        newlySolvedStepIdx = activeStepIndex;
        activeStepIndex++;

        if (activeStepIndex >= activeGameData.total_steps) {
          renderLadderUI();
          endGame(true);
        } else {
          renderLadderUI();
          updateActiveStepPanel({ focusInput: true });
          if (pnpActive) window.FootyPassAndPlay?.syncPromptLabel?.();
          persistence.save();
        }
      } else {
        // Block duplicate wrong guesses without deducting a life
        if (
          wrongGuesses &&
          typeof wrongGuesses.has === 'function' &&
          wrongGuesses.has(matchedPlayer)
        ) {
          FootyUI.trackGuess({
            guess: playerName,
            isCorrect: false,
            isDuplicate: true,
            step: activeStepIndex + 1,
            target: currentStep.nationality,
            lives: livesCtrl.get(),
            score: currentScore,
            maxScore: activeGameData.total_steps,
            extraDetails: 'duplicate wrong guess',
          });
          FootyUI.showGuessError(FootyI18n.t('pf_already_guessed_player', { player: playerName }));
          return;
        }

        // Incorrect
        const guessStepIdx = activeStepIndex;
        wrongGuesses.add(matchedPlayer);
        FootyUI.shakeElement('fa-guess-panel');
        if (pnpActive) {
          const pnpRes = FootyEngineKit.onGuessResult({
            isCorrect: false,
            guess: playerName,
          });
          FootyUI.toast(
            FootyI18n.t('pf_incorrect_guess_msg', {
              player: playerName,
              club: activeGameData.club,
              nat: localizeNationality(currentStep.nationality),
            }),
            'error'
          );
          if (pnpRes?.ended) endGame(false, 'out_of_lives');
          return;
        }
        const remainingLives = Math.max(0, livesCtrl.get() - 1);

        FootyUI.trackGuess({
          guess: playerName,
          isCorrect: false,
          step: guessStepIdx + 1,
          target: currentStep.nationality,
          lives: remainingLives,
          score: currentScore,
          maxScore: activeGameData.total_steps,
        });

        if (varLifecycle) {
          varLifecycle.handleLifeLoss({
            livesCtrl,
            guessName: playerName,
            player_id:
              matchedPlayer && matchedPlayer.player_id != null ? matchedPlayer.player_id : null,
            step_number: currentStep.step_number,
            onEndGame: () => endGame(false, 'out_of_lives'),
            delayMs: 5800,
          });
        } else {
          livesCtrl.lose(1);
        }
        const isDeadAfterMiss =
          typeof livesCtrl.isDead === 'function' ? livesCtrl.isDead() : livesCtrl.get() <= 0;
        if (!isDeadAfterMiss) {
          persistence.save();
        }

        FootyUI.showFeedback({
          isCorrect: false,
          title: FootyI18n.t('pf_incorrect_guess_title', 'INCORRECT GUESS'),
          message: FootyI18n.t('pf_incorrect_guess_msg', {
            player: playerName,
            club: activeGameData.club,
            nat: localizeNationality(currentStep.nationality),
          }),
          guess: playerName,
          gameId: 'passport_fc',
          puzzleNum: puzzleNum,
          puzzleId: puzzleId,
          step_number: currentStep.step_number,
          player_id: matchedPlayer.player_id != null ? matchedPlayer.player_id : null,
          theme: `Anchor Club: ${activeGameData.club}`,
          context: `Passport FC Step ${currentStep.step_number} (${currentStep.nationality}). Constraint: Represented ${activeGameData.club} and ${currentStep.nationality}.`,
          livesCtrl,
          onVarAccepted: (res) => handleVarApproved(matchedPlayer, res, guessStepIdx),
          onVarRejected: () => varLifecycle?.handleRejection(),
        });
      }
    }

    function handleVarApproved(matched, res, expectedStep) {
      if (typeof FootyEngineKit !== 'undefined' && FootyEngineKit.isPassAndPlayActive()) {
        return false;
      }
      const applyApproval = () => {
        if (!res || typeof res !== 'object' || res.accepted === false) return false;
        const currentStep =
          activeGameData && Array.isArray(activeGameData.steps)
            ? activeGameData.steps[activeStepIndex]
            : null;
        if (!currentStep) return false;

        const returnedClub = res.club || res.to_club || res.from_club || '';
        const requiredClub = activeGameData.club || '';
        const clubOk =
          Boolean(returnedClub && requiredClub) && FootyUI.isClubMatch(returnedClub, requiredClub);

        const natOk = FootyUI.isNationalityMatch(
          res.nationality || '',
          currentStep.nationality || ''
        );

        if (!clubOk || !natOk) {
          return false;
        }

        const matchedName =
          matched && typeof matched === 'object' ? matched.Name || matched.name || '' : matched;
        livesCtrl.add(1, 'var');
        if (wrongGuesses && typeof wrongGuesses.delete === 'function') {
          wrongGuesses.delete(matched);
        }
        if (wrongGuesses && typeof wrongGuesses.clear === 'function') {
          wrongGuesses.clear();
        }
        if (typeof document !== 'undefined' && typeof document.getElementById === 'function') {
          const wrongElVar = document.getElementById('wrong-count');
          if (wrongElVar) wrongElVar.textContent = '0';
        }

        guessedPlayers.push(
          matched && typeof matched === 'object' && matched.player_id != null
            ? { Name: matchedName, player_id: matched.player_id }
            : matchedName
        );
        stepRecords[activeStepIndex] = {
          step: activeStepIndex,
          won: true,
          guessed: matchedName,
          skipped: false,
          isVar: true,
        };

        const localizedVarNat =
          typeof FootyI18n !== 'undefined' && typeof FootyI18n.translateNationality === 'function'
            ? FootyI18n.translateNationality(currentStep.nationality)
            : currentStep.nationality;
        FootyUI.toast(
          FootyI18n.t('pf_var_overruled_msg', {
            nat: localizedVarNat,
            player: matchedName,
          }),
          'success'
        );

        newlySolvedStepIdx = activeStepIndex;
        activeStepIndex++;
        if (activeStepIndex >= activeGameData.total_steps) {
          renderLadderUI();
          endGame(true);
        } else {
          renderLadderUI();
          updateActiveStepPanel();
          persistence.save();
        }
        return true;
      };

      const guardStepApproval = () =>
        typeof varLifecycle !== 'undefined' && varLifecycle?.guardApproval
          ? varLifecycle.guardApproval({
              isGameOver: () => typeof gameOver !== 'undefined' && !!gameOver,
              expectedStep,
              getCurrentStep: () => activeStepIndex,
              res,
              onApprove: applyApproval,
            })
          : (typeof gameOver !== 'undefined' && gameOver) ||
              (expectedStep !== undefined && expectedStep !== activeStepIndex)
            ? false
            : applyApproval();
      return guardStepApproval();
    }

    function isStepSkipBlocked(pnpActive) {
      return (
        gameOver ||
        (!pnpActive && livesCtrl && (livesCtrl.isDead?.() || livesCtrl.hasPendingDead?.()))
      );
    }

    function skipCurrentStep() {
      if (isStepSkipBlocked(FootyEngineKit.isPassAndPlayActive())) return;

      FootyUI.confirm({
        title: FootyI18n.t('pf_skip_stamp_title', 'SKIP THIS STAMP?'),
        message: FootyI18n.t(
          'pf_skip_stamp_msg',
          'Skip this nationality stamp and proceed to the next country?'
        ),
        confirmText: FootyI18n.t('pf_skip_stamp_confirm', 'SKIP STAMP'),
        cancelText: FootyI18n.t('pf_keep_trying', 'KEEP TRYING'),
        onConfirm: () => {
          const currentStep = activeGameData.steps[activeStepIndex];
          const currentScore = stepRecords.filter((r) => r && r.won).length;
          FootyUI.trackSkip({
            step: activeStepIndex + 1,
            target: currentStep ? currentStep.nationality : '',
            score: currentScore,
            lives: livesCtrl.get(),
          });

          stepRecords[activeStepIndex] = {
            step: activeStepIndex,
            won: false,
            guessed: 'Skipped',
            skipped: true,
          };
          FootyUI.toast(FootyI18n.t('pf_stamp_skipped', 'Stamp skipped.'), 'info');
          if (wrongGuesses && typeof wrongGuesses.clear === 'function') {
            wrongGuesses.clear();
          }
          const wrongElSkipped = document.getElementById('wrong-count');
          if (wrongElSkipped) wrongElSkipped.textContent = '0';
          activeStepIndex++;

          if (activeStepIndex >= activeGameData.total_steps) {
            renderLadderUI();
            endGame(true);
          } else {
            renderLadderUI();
            updateActiveStepPanel({ focusInput: true });
            if (FootyEngineKit.isPassAndPlayActive()) {
              FootyEngineKit.onReveal({
                slotId: activeStepIndex - 1,
                deductLife: false,
                boardExhausted: false,
              });
            }
            persistence.save();
          }
        },
      });
    }

    function generateEmojiGrid(_won, _score, _total) {
      let grid = '';
      (activeGameData.steps || []).forEach((st, idx) => {
        const rec = stepRecords[idx];
        const flag = getFlag(st.nationality);
        const stepPrefix =
          typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function'
            ? FootyI18n.t('pf_share_step', { num: idx + 1 })
            : `Step ${idx + 1}`;
        const displayNat = localizeNationality(st.nationality);
        if (rec && rec.won) {
          grid += `🟩 ${stepPrefix}: ${flag} ${displayNat}\n`;
        } else {
          grid += `🟥 ${stepPrefix}: ${flag} ${displayNat}\n`;
        }
      });
      return grid.trim();
    }

    function showPassportModal(isRestore = false) {
      const score = stepRecords.filter((r) => r && r.won).length;
      const total = activeGameData.total_steps;
      const isFullWin = score === total;
      const isPartial = !isFullWin && score > 0;
      const outcome = isFullWin ? 'win' : isPartial ? 'partial' : 'loss';
      const stats = storage.getStats();
      const customEmojiGrid = generateEmojiGrid(isFullWin, score, total);
      const bitLinks = FootyUI.buildBackInTimeLinks(GAME_ID, maxBackDays, storage, puzzleNum);
      const hasI18n = typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function';
      const club = activeGameData.club;
      const livesLeft = livesCtrl ? livesCtrl.get() : 0;
      const storedReason =
        typeof currentOutcomeReason !== 'undefined' ? currentOutcomeReason : null;
      const resolvedOutcomeReason = !isFullWin
        ? storedReason || (outcome === 'loss' ? (livesLeft > 0 ? 'give_up' : 'out_of_lives') : null)
        : null;
      const isSurrender =
        !isFullWin &&
        (resolvedOutcomeReason === 'give_up' || (outcome === 'loss' && livesLeft > 0));

      const title = isFullWin
        ? hasI18n
          ? FootyI18n.t('passport_modal_win_title')
          : 'LADDER CONQUERED!'
        : isSurrender
          ? hasI18n
            ? FootyI18n.t('passport_modal_surrender_title')
            : 'GAVE UP'
          : isPartial
            ? hasI18n
              ? FootyI18n.t('passport_modal_partial_title')
              : 'LADDER SURVIVED!'
            : hasI18n
              ? FootyI18n.t('passport_modal_loss_title')
              : 'OUT OF LIVES!';

      const message = isFullWin
        ? hasI18n
          ? FootyI18n.t('passport_modal_win_msg', { club })
          : `Outstanding! You mastered the nationality ladder for ${club}.`
        : isSurrender
          ? hasI18n
            ? FootyI18n.t('passport_modal_surrender_msg', { score, total, club })
            : `You ended the ladder early with ${score} of ${total} steps for ${club}.`
          : isPartial
            ? hasI18n
              ? FootyI18n.t('passport_modal_partial_msg', { score, total, club })
              : `Ladder survived! You completed ${score} of ${total} passport steps for ${club}.`
            : hasI18n
              ? FootyI18n.t('passport_modal_loss_msg', { score, total, club })
              : `Tough break! You completed ${score} of ${total} steps for ${club}.`;

      const hasEngineKit =
        typeof FootyEngineKit !== 'undefined' &&
        typeof FootyEngineKit.computeRaritySummary === 'function';
      const rarityPicks = [];
      const slotPicks = {};
      if (hasEngineKit) {
        const raritySteps = activeGameData.steps || [];
        raritySteps.forEach((st, idx) => {
          const rec = stepRecords[idx];
          const stepFlag = getFlag(st.nationality);
          const stepLabel = `${stepFlag} ${localizeNationality(st.nationality)}`;
          const isStepSolved = Boolean(rec && rec.won && rec.guessed);
          if (isStepSolved) {
            slotPicks[String(idx)] = rec.guessed;
          }
          const w = isStepSolved
            ? FootyEngineKit.lookupPlayerRarityWeight(
                rec.guessed,
                st.valid_players,
                st.rarity_weights,
                activeGameData.rarity_buckets
              )
            : null;
          rarityPicks.push({
            slotKey: String(idx),
            name: isStepSolved ? rec.guessed : null,
            weight: w,
            label: stepLabel,
            solved: isStepSolved,
            candidates: st.valid_players,
            weightStr: st.rarity_weights,
            buckets: activeGameData.rarity_buckets,
          });
        });
      }
      const rarity = hasEngineKit
        ? FootyEngineKit.computeRaritySummary(rarityPicks, total, {
            buckets: activeGameData.rarity_buckets,
          })
        : {};

      modal.show({
        gameId: GAME_ID,
        puzzleNum: puzzleNum,
        isRestore: isRestore,
        won: isFullWin,
        outcome,
        ...(resolvedOutcomeReason ? { outcomeReason: resolvedOutcomeReason } : {}),
        isPartial,
        score: score,
        maxScore: total,
        lives: livesCtrl ? livesCtrl.get() : 0,
        initialLives: INITIAL_LIVES,
        streak: stats.streak || 0,
        title,
        message,
        extraText: club,
        targetName: club,
        targetType: 'club',
        customEmojiGrid: customEmojiGrid,
        backInTimeLinks: bitLinks,
        slotPicks,
        ...rarity,
      });
    }

    function endGame(won, reason = null) {
      if (typeof varLifecycle !== 'undefined' && varLifecycle) varLifecycle.clearPendingLoss();
      gameOver = true;
      if (typeof wrongGuesses !== 'undefined') wrongGuesses?.refreshVarButtons?.();
      document.getElementById('fa-guess-panel').classList.add('hidden');
      const addLifeBtn = document.getElementById('add-life-btn');
      if (addLifeBtn) addLifeBtn.classList.add('hidden');

      const score = stepRecords.filter((r) => r && r.won).length;
      const total = activeGameData.total_steps;
      const isFullWin = won && score === total;
      const isPartial = !isFullWin && score > 0;
      const outcome = isFullWin ? 'win' : isPartial ? 'partial' : 'loss';
      const livesLeft = livesCtrl ? livesCtrl.get() : 0;
      const resolvedReason = !isFullWin
        ? reason || (livesLeft > 0 ? 'give_up' : 'out_of_lives')
        : null;
      currentOutcomeReason = resolvedReason;

      if (FootyEngineKit.isPassAndPlayActive()) {
        renderLadderUI();
        FootyEngineKit.onMatchEnd({
          reason: resolvedReason || (isFullWin ? 'board_cleared' : 'lives_exhausted'),
        });
        return;
      }

      // Save to FootyStorage and step history
      storage.recordResult(puzzleNum, isFullWin, score, total, isBackInTime, outcome, {
        lives: livesLeft,
        ...(resolvedReason ? { outcomeReason: resolvedReason } : {}),
      });
      const leagueScope = FootyEngineKit.getLeagueScope(GAME_ID);
      const stepKey = `passport_fc${leagueScope}_steps_${isBackInTime ? 'bit_' : ''}${puzzleNum}`;
      FootyEngineKit.writeJsonStorage(stepKey, stepRecords, GAME_ID);

      // Populate End-Game Summary Breakdown
      populateSummaryBreakdown();
      document.getElementById('endgame-summary-section').classList.remove('hidden');

      // Modal Display
      showPassportModal(false);

      renderLadderUI();
    }

    function localizeNationality(nationality) {
      if (!nationality) return '';
      return typeof FootyI18n !== 'undefined' &&
        typeof FootyI18n.translateNationality === 'function'
        ? FootyI18n.translateNationality(nationality)
        : nationality;
    }

    function localizeDifficulty(difficulty) {
      const diffMap = {
        Easy: 'passport_difficulty_easy',
        Medium: 'passport_difficulty_medium',
        Hard: 'passport_difficulty_hard',
        'The Unicorn': 'passport_difficulty_unicorn',
      };
      const key = diffMap[difficulty];
      if (key && typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function') {
        return FootyI18n.t(key);
      }
      return difficulty || '';
    }

    function populateSummaryBreakdown() {
      const container = document.getElementById('summary-breakdown-container');
      container.textContent = '';

      const steps = activeGameData.steps || [];
      steps.forEach((st, idx) => {
        const rec = stepRecords[idx];
        const flag = getFlag(st.nationality);
        const isWon = rec && rec.won;
        const canonicalPool = dedupeCanonicalNames(st.valid_players);
        const poolCount = canonicalPool.length || st.pool_size;
        const card = document.createElement('div');
        card.className = 'bg-surface/80 border border-white/10 rounded-2xl p-4 sm:p-5 space-y-3';

        const topRow = document.createElement('div');
        topRow.className = 'flex items-center justify-between';

        const leftWrap = document.createElement('div');
        leftWrap.className = 'flex items-center gap-2.5';
        const flagSpan = document.createElement('span');
        flagSpan.className = 'text-2xl';
        flagSpan.textContent = flag;
        const metaWrap = document.createElement('div');
        const natSpan = document.createElement('span');
        natSpan.className = 'font-headline text-lg text-white uppercase tracking-wide';
        natSpan.textContent = localizeNationality(st.nationality);
        const subSpan = document.createElement('span');
        subSpan.className = 'text-[11px] font-mono text-on-surface-variant block';
        const localizedDiff = localizeDifficulty(st.difficulty);
        const eligibleText = tr('passport_eligible_players', null, { count: poolCount });
        subSpan.textContent = `${localizedDiff} • ${eligibleText}`;
        metaWrap.appendChild(natSpan);
        metaWrap.appendChild(subSpan);
        leftWrap.appendChild(flagSpan);
        leftWrap.appendChild(metaWrap);

        const hasKit = typeof FootyEngineKit !== 'undefined';
        const buckets = activeGameData && activeGameData.rarity_buckets;
        const stepBenchmarks =
          hasKit && typeof FootyEngineKit.getSlotRarityBenchmarks === 'function'
            ? FootyEngineKit.getSlotRarityBenchmarks(st.valid_players, st.rarity_weights, buckets)
            : null;

        const statusWrap = document.createElement('div');
        statusWrap.className = 'flex items-center gap-1.5 flex-wrap justify-end';
        const statusBadge = document.createElement('span');
        const statusIcon = document.createElement('span');
        statusIcon.className = 'material-symbols-outlined text-sm';
        statusIcon.setAttribute('aria-hidden', 'true');
        if (isWon) {
          statusBadge.className =
            'text-xs font-mono text-correct font-bold flex items-center gap-1';
          statusIcon.textContent = 'check_circle';
          statusBadge.appendChild(statusIcon);
          const solvedText = tr('passport_solved_player', null, {
            player: rec.guessed || '',
          });
          statusBadge.appendChild(document.createTextNode(` ${solvedText}`));
          statusWrap.appendChild(statusBadge);
          if (
            hasKit &&
            rec.guessed &&
            typeof FootyEngineKit.lookupPlayerRarityWeight === 'function' &&
            typeof FootyEngineKit.createRarityBadge === 'function'
          ) {
            const w = FootyEngineKit.lookupPlayerRarityWeight(
              rec.guessed,
              st.valid_players,
              st.rarity_weights,
              buckets
            );
            const rBadge = FootyEngineKit.createRarityBadge(w);
            if (rBadge) statusWrap.appendChild(rBadge);
          }
        } else {
          statusBadge.className = 'text-xs font-mono text-error font-bold flex items-center gap-1';
          statusIcon.textContent = 'cancel';
          statusBadge.appendChild(statusIcon);
          const missedText = rec ? tr('passport_skipped') : tr('passport_unfinished');
          statusBadge.appendChild(document.createTextNode(` ${missedText}`));
          statusWrap.appendChild(statusBadge);
        }

        topRow.appendChild(leftWrap);
        topRow.appendChild(statusWrap);
        card.appendChild(topRow);

        if (
          stepBenchmarks &&
          hasKit &&
          typeof FootyEngineKit.createCandidateBenchmarksStrip === 'function'
        ) {
          const strip = FootyEngineKit.createCandidateBenchmarksStrip(stepBenchmarks);
          if (strip) card.appendChild(strip);
        }

        const detailsWrap = document.createElement('div');
        detailsWrap.className = 'pt-2 border-t border-white/5';
        const details = document.createElement('details');
        details.className = 'cursor-pointer';

        const summary = document.createElement('summary');
        summary.className = 'text-xs font-mono text-accent hover:underline flex items-center gap-1';
        const summaryLabel = document.createElement('span');
        summaryLabel.textContent = tr('passport_view_all_qualifying', null, {
          count: canonicalPool.length,
        });
        const expandIcon = document.createElement('span');
        expandIcon.className = 'material-symbols-outlined text-xs';
        expandIcon.setAttribute('aria-hidden', 'true');
        expandIcon.textContent = 'expand_more';
        summary.appendChild(summaryLabel);
        summary.appendChild(expandIcon);
        details.appendChild(summary);

        const popNorm =
          stepBenchmarks && stepBenchmarks.mostPopular
            ? FootyUI.normalizeStr(stepBenchmarks.mostPopular.name)
            : '';
        const rareNorm =
          stepBenchmarks && stepBenchmarks.rarestPossible
            ? FootyUI.normalizeStr(stepBenchmarks.rarestPossible.name)
            : '';
        const poolList = document.createElement('div');
        poolList.className = 'mt-2.5 flex flex-wrap gap-1.5 pt-1';
        let poolInitialized = false;
        details.addEventListener('toggle', () => {
          if (!details.open || poolInitialized) return;
          poolInitialized = true;
          const fragment = document.createDocumentFragment();
          const lookupWeight =
            hasKit && typeof FootyEngineKit.createRarityLookup === 'function'
              ? FootyEngineKit.createRarityLookup(st.valid_players, st.rarity_weights, buckets)
              : hasKit && typeof FootyEngineKit.lookupPlayerRarityWeight === 'function'
                ? (name) =>
                    FootyEngineKit.lookupPlayerRarityWeight(
                      name,
                      st.valid_players,
                      st.rarity_weights,
                      buckets
                    )
                : null;
          canonicalPool.forEach((p) => {
            const normP = FootyUI.normalizeStr(p);
            const isRarest = Boolean(rareNorm && normP === rareNorm);
            const isPop = Boolean(popNorm && normP === popNorm && !isRarest);
            const pill = document.createElement('span');
            pill.className = isRarest
              ? 'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-accent/15 border border-accent/40 text-xs font-mono text-accent font-bold'
              : isPop
                ? 'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 border border-white/25 text-xs font-mono text-white font-semibold'
                : 'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 text-xs font-mono text-on-surface-variant';
            pill.textContent = p;
            if (lookupWeight) {
              const pw = lookupWeight(p);
              const wSpan = document.createElement('span');
              wSpan.className = isRarest
                ? 'text-[10px] font-bold text-accent'
                : 'text-[10px] opacity-75';
              wSpan.textContent = String(pw);
              pill.appendChild(wSpan);
            }
            fragment.appendChild(pill);
          });
          poolList.appendChild(fragment);
        });
        details.appendChild(poolList);

        detailsWrap.appendChild(details);
        card.appendChild(detailsWrap);
        container.appendChild(card);
      });
    }
  }
);
