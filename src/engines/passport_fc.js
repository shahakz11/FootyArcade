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
    embeddedPuzzleNum: typeof PUZZLE_NUMBER !== 'undefined' ? PUZZLE_NUMBER : 1,
    embeddedPuzzleId: typeof PUZZLE_ID !== 'undefined' ? PUZZLE_ID : undefined,
    embeddedIsBackInTime: typeof IS_BACK_IN_TIME !== 'undefined' ? IS_BACK_IN_TIME : false,
    embeddedDayOffset: typeof DAY_OFFSET !== 'undefined' ? DAY_OFFSET : 0,
    maxBackDays: typeof MAX_BACK_DAYS !== 'undefined' ? MAX_BACK_DAYS : 7,
  },
  ({ gameData: activeGameData, puzzleNum, puzzleId: _bootPuzzleId, isBackInTime, dayOffset }) => {
    // Key playerMap by canonical player_id (falling back to name|nationality|position) so homonyms like Ronaldo and Rodri are never collapsed
    const rawPlayers = typeof ALL_PLAYERS !== 'undefined' ? ALL_PLAYERS : [];
    const playerMap = new Map();
    for (const p of rawPlayers) {
      if (!p || !p.Name) continue;
      const norm = FootyUI.normalizeStr(p.Name);
      const natKey = FootyUI.normalizeStr(p.Nationality || '');
      const posKey = FootyUI.normalizeStr(p.Position || '');
      const key =
        p.player_id !== undefined && p.player_id !== null && p.player_id !== ''
          ? `pid:${p.player_id}`
          : `${norm}|${natKey}|${posKey}`;
      if (!playerMap.has(key)) {
        playerMap.set(key, p);
      } else {
        const existing = playerMap.get(key);
        const higherValue = Math.max(Number(p.MarketValue || 0), Number(existing.MarketValue || 0));
        const nationality = existing.Nationality || p.Nationality || '';
        const position =
          existing.Position && existing.Position !== 'Player'
            ? existing.Position
            : p.Position || '';
        const name =
          // eslint-disable-next-line no-control-regex
          /[^\x00-\x7F]/.test(p.Name) && !/[^\x00-\x7F]/.test(existing.Name)
            ? p.Name
            : existing.Name;
        playerMap.set(key, {
          ...existing,
          Name: name,
          Nationality: nationality,
          Position: position,
          MarketValue: higherValue,
        });
      }
    }

    const allPlayersList = Array.from(playerMap.values());

    const puzzleId =
      _bootPuzzleId !== undefined
        ? _bootPuzzleId
        : typeof activeGameData !== 'undefined' &&
            activeGameData &&
            (activeGameData.puzzle_id || activeGameData.puzzle_num)
          ? activeGameData.puzzle_id || activeGameData.puzzle_num
          : puzzleNum;
    const maxBackDays = typeof MAX_BACK_DAYS !== 'undefined' ? MAX_BACK_DAYS : 7;
    const gameNote = typeof GAME_NOTE !== 'undefined' ? GAME_NOTE : '';

    // Session State
    let activeStepIndex = 0;
    let guessedPlayers = []; // player names already used
    let stepRecords = []; // { step: 0, won: bool, guessed: name, skipped: bool }
    let gameOver = false;
    let revealedHints = new Set(); // tracks step indexes where hint was revealed

    // FootyUI Controller Instances
    let dropdown, livesCtrl, wrongGuesses, modal, storage;

    (document.readyState === 'loading'
      ? (fn) => document.addEventListener('DOMContentLoaded', fn)
      : (fn) => fn())(() => {
      FootyUI.initAccentColor('#10b981');

      storage = new FootyUI.FootyStorage(GAME_ID);
      wrongGuesses = new FootyUI.FootyWrongGuesses(
        'wrong-guesses-section',
        'wrong-guesses-container'
      );
      livesCtrl = new FootyUI.FootyLives({
        counterId: 'lives-counter',
        heartId: 'fa-heart-icon',
        initial: INITIAL_LIVES,
        onDead: () => {
          if (!gameOver) endGame(false);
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

      // End-game modal setup
      modal = new FootyUI.FootyModal({
        modalId: 'result-modal',
        iconId: 'modal-icon',
        titleId: 'modal-title',
        messageId: 'modal-message',
        scoreId: 'modal-score',
        streakId: 'modal-streak',
        extraInfoId: 'modal-club-name',
        gifContainerId: 'modal-gif-container',
        gifId: 'modal-gif',
        backInTimeContainerId: 'back-in-time-container',
        onSecondaryClose: () => {
          const sum = document.getElementById('endgame-summary-section');
          if (sum) FootyUI.scrollToElement(sum);
        },
      });

      setupEvents();
      initUI();
      checkAlreadyPlayed();
      if (!gameOver) {
        restoreInProgressState();
      }

      // Real-time Cloud Synchronization of Community VAR Overrides
      if (FootyUI.syncPuzzleOverrides) {
        FootyUI.syncPuzzleOverrides('passport_fc', puzzleId, (overrides) => {
          if (!activeGameData || !Array.isArray(activeGameData.steps)) return;
          overrides.forEach((ov) => {
            const playerName = ov.player_name;
            if (!playerName) return;

            const hintText = `${ov.reason || ''} ${ov.stat || ''}`.toLowerCase();
            const stepMatch = hintText.match(/step\s*(\d+)/i);
            const targetStepNum = stepMatch ? parseInt(stepMatch[1], 10) : 0;

            let matchedSteps = activeGameData.steps.filter(
              (s) => s.nationality && hintText.includes(String(s.nationality).toLowerCase())
            );
            if (matchedSteps.length === 0 && targetStepNum > 0) {
              const byNum =
                activeGameData.steps.find((s) => Number(s.step_number) === targetStepNum) ||
                activeGameData.steps[targetStepNum - 1];
              if (byNum) matchedSteps = [byNum];
            }
            if (matchedSteps.length === 0) {
              matchedSteps = activeGameData.steps;
            }

            matchedSteps.forEach((step) => {
              if (!Array.isArray(step.valid_players)) return;
              const exists = step.valid_players.some((p) => FootyUI.isPlayerMatch(p, playerName));
              if (!exists) step.valid_players.push(playerName);
            });

            const inPool = allPlayersList.some(
              (p) => FootyUI.normalizeStr(p.Name) === FootyUI.normalizeStr(playerName)
            );
            if (!inPool) {
              allPlayersList.push({
                player_id: ov.player_id != null ? ov.player_id : null,
                Name: playerName,
                Nationality: '',
                Position: '',
              });
            }
          });
        });
      }
    });

    function setupEvents() {
      document.getElementById('submit-btn').addEventListener('click', submitGuess);
      document.getElementById('skip-step-btn').addEventListener('click', skipCurrentStep);

      // Input Enter key: if dropdown is open, select highlighted or top result, then submit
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

      // Hint Button
      document.getElementById('hint-btn').addEventListener('click', revealActiveHint);

      // Give Up button
      document.getElementById('give-up-btn').addEventListener('click', () => {
        if (gameOver) return;
        FootyUI.confirm({
          title: FootyI18n.t('top10_give_up_title', 'GIVE UP?'),
          message: FootyI18n.t(
            'pf_give_up_msg',
            'Are you sure you want to give up? The full ladder answers will be revealed.'
          ),
          confirmText: FootyI18n.t('top10_give_up_confirm', 'GIVE UP'),
          cancelText: FootyI18n.t('top10_give_up_cancel', 'KEEP PLAYING'),
          onConfirm: () => {
            const score = stepRecords.filter((r) => r && r.won).length;
            FootyUI.trackGiveUp({
              step: activeStepIndex + 1,
              score: score,
              maxScore: activeGameData.total_steps,
              lives: livesCtrl.get(),
              target: activeGameData.club,
            });
            endGame(false);
          },
        });
      });

      // Add Life button
      const addLifeBtn = document.getElementById('add-life-btn');
      if (addLifeBtn) {
        addLifeBtn.addEventListener('click', () => {
          if (!gameOver) livesCtrl.add();
        });
      }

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
      if (gameNote) {
        document.getElementById('game-note-text').textContent = gameNote;
        document.getElementById('game-note-bar').classList.remove('hidden');
      }

      // Back-in-time Prev/Next navigation
      FootyUI.initDayNavigation({
        gameId: GAME_ID,
        puzzleNum,
        dayOffset,
        maxBackDays,
        isBackInTime,
      });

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

        const card = document.createElement('div');
        card.className = `p-4 sm:p-5 rounded-2xl border transition-all duration-300 relative z-10 ${cardBorderClass}`;

        // Progressive reveal: Lock future steps until current step is completed (unless game over)
        if (!isCurrent && !isPassed && !gameOver) {
          card.innerHTML = `
                <div class="flex items-center justify-between gap-2">
                    <div class="flex items-center gap-3">
                        <div class="w-10 h-10 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center fa-locked-text">
                            <span class="material-symbols-outlined text-xl" aria-hidden="true">flight_takeoff</span>
                        </div>
                        <div>
                            <div class="flex items-center gap-2">
                                <span class="font-headline text-lg sm:text-xl fa-locked-text uppercase tracking-wide">${FootyI18n.t('pf_stamp_upper', { num: idx + 1 })}</span>
                                <span class="text-[10px] font-mono px-2 py-0.5 rounded-md bg-white/5 fa-locked-text border border-white/10">${FootyI18n.t('pf_locked_upper', 'LOCKED')}</span>
                            </div>
                            <span class="text-xs font-mono fa-locked-text">${FootyI18n.t('pf_complete_prev_stamp', { num: idx })}</span>
                        </div>
                    </div>
                    <div>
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
            statusBadge = `<span class="inline-flex items-center gap-1 text-xs font-mono text-correct font-bold"><span class="material-symbols-outlined text-sm" aria-hidden="true">check_circle</span> ${FootyI18n.t('outcome_solved', 'Solved')}</span>`;
          }
        } else if (isCurrent) {
          statusBadge = `<span class="inline-flex items-center gap-1 text-xs font-mono text-accent font-bold"><span class="material-symbols-outlined text-sm" aria-hidden="true">sync</span> ${FootyI18n.t('pf_in_progress', 'In Progress')}</span>`;
        } else {
          statusBadge = `<span class="inline-flex items-center gap-1 text-xs font-mono fa-locked-text"><span class="material-symbols-outlined text-sm" aria-hidden="true">lock</span> ${FootyI18n.t('pf_locked_label', 'Locked')}</span>`;
        }

        // Answer reveal section for passed or game over
        let answerDetail = '';
        if (isPassed && rec && !isSkipped) {
          const poolBadge = gameOver
            ? `<span class="text-[11px] font-mono text-accent/80">${FootyI18n.t('pf_total_qualifying', { count: poolCount })}</span>`
            : '';
          answerDetail = `
                <div class="mt-2 pt-2 border-t border-white/5 flex items-center justify-between">
                    <span class="text-xs font-mono text-on-surface-variant">${FootyI18n.t('pf_your_answer', 'Your answer:')} <strong class="text-white font-bold">${rec.guessed}</strong></span>
                    ${poolBadge}
                </div>
            `;
        } else if (gameOver) {
          const sampleNames = dedupeCanonicalNames(st.sample_players || canonicalPool).slice(0, 3);
          answerDetail = `
                <div class="mt-2 pt-2 border-t border-white/5 text-xs font-mono text-on-surface-variant/80">
                    ${FootyI18n.t('pf_valid_label', 'Valid:')} <strong class="text-white">${sampleNames.join(', ')}</strong>
                </div>
            `;
        }

        card.innerHTML = `
            <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-3">
                    <span class="text-2xl sm:text-3xl">${flag}</span>
                    <div>
                        <div class="flex items-center gap-2">
                            <span class="font-headline text-lg sm:text-xl text-on-background uppercase tracking-wide">${st.nationality}</span>
                            <span class="text-[10px] font-mono px-2 py-0.5 rounded-md ${diffPill}">${localizeDifficulty(st.difficulty).toUpperCase()}</span>
                        </div>
                        <span class="text-xs font-mono text-on-surface-variant">${poolText}</span>
                    </div>
                </div>
                <div>
                    ${statusBadge}
                </div>
            </div>
            ${answerDetail}
        `;

        container.appendChild(card);
      });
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
      const isEs = typeof FootyI18n !== 'undefined' && FootyI18n.getLang() === 'es';
      if (isEs) {
        const demonymEs =
          typeof FootyI18n !== 'undefined'
            ? FootyI18n.translateDemonym(step.nationality)
            : step.nationality;
        document.getElementById('active-step-label').textContent =
          `PASO ${activeStepIndex + 1} — NOMBRA A UN JUGADOR ${demonymEs.toUpperCase()} DE ${activeGameData.club.toUpperCase()}:`;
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
      if (isEs) {
        const demonymEs =
          typeof FootyI18n !== 'undefined'
            ? FootyI18n.translateDemonym(step.nationality)
            : step.nationality;
        input.placeholder = `Escribe un futbolista ${demonymEs} que haya jugado en ${activeGameData.club}...`;
      } else {
        const demonym = getDemonym(step.nationality);
        input.placeholder = `Type any ${demonym} footballer who played for ${activeGameData.club}...`;
      }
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

      const hintToastMsg =
        typeof FootyI18n !== 'undefined' && FootyI18n.t
          ? FootyI18n.t('toast_hint_revealed')
          : document.documentElement.lang === 'es' || location.pathname.includes('/es/')
            ? '¡Pista revelada! 💡'
            : 'Hint revealed! 💡';
      FootyUI.toast(hintToastMsg, 'info', { silentAnnounce: true });
      const isEs = document.documentElement.lang === 'es' || location.pathname.includes('/es/');
      const posDisplay =
        isEs && typeof FootyI18n !== 'undefined' && FootyI18n.translatePosition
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
      const posLabel = isEs ? `Posición: ${posDisplay}` : `Position: ${posDisplay}`;
      const initialsLabel = readableInitials
        ? isEs
          ? `Iniciales: ${readableInitials}`
          : `Initials: ${readableInitials}`
        : '';
      FootyUI.announceHint([posLabel, initialsLabel]);
      saveCurrentProgress();
    }

    async function submitGuess() {
      if (gameOver) return;

      const input = document.getElementById('guess-input');
      const rawVal = input.value.trim();
      const normVal = FootyUI.normalizeStr(rawVal);

      const errElem = document.getElementById('error-message');
      errElem.classList.add('hidden');

      if (!rawVal) {
        showError("Please type a footballer's name.");
        return;
      }

      // Resolve player: 1) dropdown selection, 2) exact name/alias match, 3) exact async catalog match
      const selected =
        dropdown && typeof dropdown.getSelected === 'function' ? dropdown.getSelected() : null;
      const matchedPlayer =
        selected ||
        allPlayersList.find(
          (p) => FootyUI.isPlayerMatch(p, rawVal) || FootyUI.normalizeStr(p.Name) === normVal
        ) ||
        (dropdown && typeof dropdown.resolveMatch === 'function'
          ? await dropdown.resolveMatch(rawVal, { exactOnly: true })
          : null);

      if (!matchedPlayer) {
        const isFetchErr = Boolean(
          dropdown && typeof dropdown.hasFetchError === 'function' && dropdown.hasFetchError()
        );
        if (isFetchErr) {
          const errMsg =
            typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function'
              ? FootyI18n.t('catalog_submit_error_players')
              : 'Could not verify player — connection issue. Check your connection and try again.';
          showError(errMsg);
        } else {
          showError(
            FootyI18n.t(
              'pf_player_not_recognized',
              'Player not recognized. Please pick from the dropdown.'
            )
          );
        }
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
      const currentStep = activeGameData.steps[activeStepIndex];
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
        showError('You already used this player in an earlier step!');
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
          title: 'STAMP COLLECTED!',
          message: `${playerName} played for ${activeGameData.club} & ${currentStep.nationality}!`,
        });

        activeStepIndex++;

        if (activeStepIndex >= activeGameData.total_steps) {
          renderLadderUI();
          endGame(true);
        } else {
          renderLadderUI();
          updateActiveStepPanel({ focusInput: true });
          saveCurrentProgress();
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
          showError(FootyI18n.t('pf_already_guessed_player', { player: playerName }));
          return;
        }

        // Incorrect
        wrongGuesses.add(matchedPlayer);
        shakeInput();
        const remainingLives = Math.max(0, livesCtrl.get() - 1);

        FootyUI.trackGuess({
          guess: playerName,
          isCorrect: false,
          step: activeStepIndex + 1,
          target: currentStep.nationality,
          lives: remainingLives,
          score: currentScore,
          maxScore: activeGameData.total_steps,
        });

        livesCtrl.lose(1);
        saveCurrentProgress();

        FootyUI.showFeedback({
          isCorrect: false,
          title: FootyI18n.t('pf_incorrect_guess_title', 'INCORRECT GUESS'),
          message: `${playerName} did not represent ${activeGameData.club} with ${currentStep.nationality}. Lost 1 life.`,
          guess: playerName,
          gameId: 'passport_fc',
          puzzleNum: puzzleNum,
          theme: `Anchor Club: ${activeGameData.club}`,
          context: `Passport FC Step ${currentStep.step_number} (${currentStep.nationality}). Constraint: Represented ${activeGameData.club} and ${currentStep.nationality}.`,
          onVarAccepted: (res) => handleVarApproved(matchedPlayer, res),
        });
      }
    }

    function handleVarApproved(matched, res) {
      if (!res || typeof res !== 'object') return false;
      const currentStep =
        activeGameData && Array.isArray(activeGameData.steps)
          ? activeGameData.steps[activeStepIndex]
          : null;
      if (!currentStep) return false;

      const normVal = (s) =>
        typeof FootyUI !== 'undefined' && typeof FootyUI.normalizeStr === 'function'
          ? FootyUI.normalizeStr(s || '')
          : String(s || '')
              .toLowerCase()
              .trim();
      const stripClub = (s) =>
        normVal(s)
          .replace(
            /\b(?:fc|cf|afc|sc|ac|ssc|as|rc|cd|ud|sd|sv|vfb|vfl|rb|tsg|fk|sk|club|de|futbol)\b/g,
            ' '
          )
          .replace(/\s+/g, ' ')
          .trim();
      const returnedClub = res.club || res.to_club || res.from_club || '';
      const requiredClub = activeGameData.club || '';
      const normRetClub = normVal(returnedClub);
      const normReqClub = normVal(requiredClub);
      const coreRetClub = stripClub(returnedClub) || normRetClub;
      const coreReqClub = stripClub(requiredClub) || normReqClub;
      const clubOk =
        Boolean(normRetClub && normReqClub) &&
        (normRetClub === normReqClub ||
          coreRetClub === coreReqClub ||
          (coreRetClub.length >= 4 &&
            coreReqClub.length >= 4 &&
            (normRetClub.includes(coreReqClub) || normReqClub.includes(coreRetClub))));

      const normRetNat = normVal(res.nationality || '');
      const normReqNat = normVal(currentStep.nationality || '');
      const natGroups = [
        ['england', 'english'],
        ['spain', 'spanish'],
        ['france', 'french'],
        ['netherlands', 'dutch', 'holland'],
        ['germany', 'german'],
        ['italy', 'italian'],
        ['portugal', 'portuguese'],
        ['argentina', 'argentine', 'argentinian'],
        ['brazil', 'brazilian'],
        ['belgium', 'belgian'],
        ['scotland', 'scottish'],
        ['wales', 'welsh'],
        ['ireland', 'irish'],
        ['sweden', 'swedish'],
        ['denmark', 'danish'],
        ['norway', 'norwegian'],
        ['poland', 'polish'],
        ['turkey', 'turkish', 'turkiye'],
        ['greece', 'greek'],
        ['croatia', 'croatian'],
        ['serbia', 'serbian'],
        ['switzerland', 'swiss'],
        ['austria', 'austrian'],
        ['czech republic', 'czechia', 'czech'],
        ['ivory coast', 'cote d ivoire', 'ivorian'],
        ['south korea', 'korea republic', 'korean'],
        ['united states', 'usa', 'american'],
        ['japan', 'japanese'],
        ['senegal', 'senegalese'],
        ['nigeria', 'nigerian'],
        ['morocco', 'moroccan'],
        ['egypt', 'egyptian'],
        ['colombia', 'colombian'],
        ['uruguay', 'uruguayan'],
        ['chile', 'chilean'],
        ['mexico', 'mexican'],
        ['canada', 'canadian'],
        ['australia', 'australian'],
      ];
      const natOk =
        Boolean(normRetNat && normReqNat) &&
        (normRetNat === normReqNat ||
          normRetNat.includes(normReqNat) ||
          normReqNat.includes(normRetNat) ||
          natGroups.some((g) => g.includes(normRetNat) && g.includes(normReqNat)));

      if (!clubOk || !natOk) {
        return false;
      }

      const matchedName =
        matched && typeof matched === 'object' ? matched.Name || matched.name || '' : matched;
      livesCtrl.add(1, 'var');
      if (wrongGuesses && typeof wrongGuesses.delete === 'function') {
        wrongGuesses.delete(matched);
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

      FootyUI.toast(
        FootyI18n.t('pf_var_overruled_msg', { nat: currentStep.nationality, player: matchedName }),
        'success'
      );

      activeStepIndex++;
      if (activeStepIndex >= activeGameData.total_steps) {
        renderLadderUI();
        endGame(true);
      } else {
        renderLadderUI();
        updateActiveStepPanel();
        saveCurrentProgress();
      }
      return true;
    }

    function skipCurrentStep() {
      if (gameOver) return;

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
          FootyUI.toast('Stamp skipped.', 'info');
          activeStepIndex++;

          if (activeStepIndex >= activeGameData.total_steps) {
            renderLadderUI();
            endGame(true);
          } else {
            renderLadderUI();
            updateActiveStepPanel({ focusInput: true });
            saveCurrentProgress();
          }
        },
      });
    }

    function showError(msg) {
      const errElem = document.getElementById('error-message');
      errElem.textContent = msg;
      errElem.classList.remove('hidden');
      if (typeof FootyUI !== 'undefined' && typeof FootyUI.announce === 'function') {
        FootyUI.announce(msg, 'assertive');
      }
    }

    function shakeInput() {
      const panel = document.getElementById('fa-guess-panel');
      panel.classList.add('animate-shake');
      setTimeout(() => panel.classList.remove('animate-shake'), 400);
    }

    function generateEmojiGrid(_won, _score, _total) {
      let grid = '';
      (activeGameData.steps || []).forEach((st, idx) => {
        const rec = stepRecords[idx];
        const flag = getFlag(st.nationality);
        if (rec && rec.won) {
          grid += `🟩 Step ${idx + 1}: ${flag} ${st.nationality}\n`;
        } else {
          grid += `🟥 Step ${idx + 1}: ${flag} ${st.nationality}\n`;
        }
      });
      return grid.trim();
    }

    function showPassportModal(isRestore = false) {
      const score = stepRecords.filter((r) => r && r.won).length;
      const total = activeGameData.total_steps;
      const isFullWin = score === total;
      const isPartial = !isFullWin && score >= total / 2;
      const outcome = isFullWin ? 'win' : isPartial ? 'partial' : 'loss';
      const stats = storage.getStats();
      const customEmojiGrid = generateEmojiGrid(isFullWin, score, total);
      const bitLinks = isBackInTime
        ? []
        : FootyUI.buildBackInTimeLinks(GAME_ID, maxBackDays, storage, puzzleNum);
      const hasI18n = typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function';
      const club = activeGameData.club;

      const title = isFullWin
        ? hasI18n
          ? FootyI18n.t('passport_modal_win_title')
          : 'LADDER CONQUERED!'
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
        : isPartial
          ? hasI18n
            ? FootyI18n.t('passport_modal_partial_msg', { score, total, club })
            : `Ladder survived! You completed ${score} of ${total} passport steps for ${club}.`
          : hasI18n
            ? FootyI18n.t('passport_modal_loss_msg', { score, total, club })
            : `Tough break! You completed ${score} of ${total} steps for ${club}.`;

      modal.show({
        gameId: GAME_ID,
        puzzleNum: puzzleNum,
        isRestore: isRestore,
        won: isFullWin,
        outcome,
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
      });
    }

    function endGame(won) {
      gameOver = true;
      document.getElementById('fa-guess-panel').classList.add('hidden');
      const addLifeBtn = document.getElementById('add-life-btn');
      if (addLifeBtn) addLifeBtn.classList.add('hidden');

      const score = stepRecords.filter((r) => r && r.won).length;
      const total = activeGameData.total_steps;
      const isFullWin = won && score === total;
      const isPartial = !isFullWin && score >= total / 2;
      const outcome = isFullWin ? 'win' : isPartial ? 'partial' : 'loss';

      // Save to FootyStorage and step history
      storage.recordResult(puzzleNum, isFullWin, score, total, isBackInTime, outcome, {
        lives: livesCtrl ? livesCtrl.get() : 0,
      });
      try {
        const leagueScope =
          typeof window !== 'undefined' &&
          window.FootyLeagueMode &&
          typeof window.FootyLeagueMode.getStorageScope === 'function'
            ? window.FootyLeagueMode.getStorageScope(GAME_ID)
            : '';
        const stepKey = `passport_fc${leagueScope}_steps_${isBackInTime ? 'bit_' : ''}${puzzleNum}`;
        localStorage.setItem(stepKey, JSON.stringify(stepRecords));
      } catch (_) {}

      // Populate End-Game Summary Breakdown
      populateSummaryBreakdown();
      document.getElementById('endgame-summary-section').classList.remove('hidden');

      // Modal Display
      showPassportModal(false);

      renderLadderUI();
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

      const t = (key, params) =>
        typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function'
          ? FootyI18n.t(key, params)
          : key;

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
        natSpan.textContent = st.nationality || '';
        const subSpan = document.createElement('span');
        subSpan.className = 'text-[11px] font-mono text-on-surface-variant block';
        const localizedDiff = localizeDifficulty(st.difficulty);
        const eligibleText = t('passport_eligible_players', { count: poolCount });
        subSpan.textContent = `${localizedDiff} • ${eligibleText}`;
        metaWrap.appendChild(natSpan);
        metaWrap.appendChild(subSpan);
        leftWrap.appendChild(flagSpan);
        leftWrap.appendChild(metaWrap);

        const statusWrap = document.createElement('div');
        const statusBadge = document.createElement('span');
        const statusIcon = document.createElement('span');
        statusIcon.className = 'material-symbols-outlined text-sm';
        statusIcon.setAttribute('aria-hidden', 'true');
        if (isWon) {
          statusBadge.className =
            'text-xs font-mono text-correct font-bold flex items-center gap-1';
          statusIcon.textContent = 'check_circle';
          statusBadge.appendChild(statusIcon);
          const solvedText = t('passport_solved_player', { player: rec.guessed || '' });
          statusBadge.appendChild(document.createTextNode(` ${solvedText}`));
        } else {
          statusBadge.className = 'text-xs font-mono text-error font-bold flex items-center gap-1';
          statusIcon.textContent = 'cancel';
          statusBadge.appendChild(statusIcon);
          const missedText = rec ? t('passport_skipped') : t('passport_unfinished');
          statusBadge.appendChild(document.createTextNode(` ${missedText}`));
        }
        statusWrap.appendChild(statusBadge);

        topRow.appendChild(leftWrap);
        topRow.appendChild(statusWrap);
        card.appendChild(topRow);

        const detailsWrap = document.createElement('div');
        detailsWrap.className = 'pt-2 border-t border-white/5';
        const details = document.createElement('details');
        details.className = 'cursor-pointer';

        const summary = document.createElement('summary');
        summary.className = 'text-xs font-mono text-accent hover:underline flex items-center gap-1';
        const summaryLabel = document.createElement('span');
        summaryLabel.textContent = t('passport_view_all_qualifying', {
          count: canonicalPool.length,
        });
        const expandIcon = document.createElement('span');
        expandIcon.className = 'material-symbols-outlined text-xs';
        expandIcon.setAttribute('aria-hidden', 'true');
        expandIcon.textContent = 'expand_more';
        summary.appendChild(summaryLabel);
        summary.appendChild(expandIcon);
        details.appendChild(summary);

        const poolList = document.createElement('div');
        poolList.className = 'mt-2.5 flex flex-wrap gap-1.5 pt-1';
        canonicalPool.forEach((p) => {
          const pill = document.createElement('span');
          pill.className =
            'px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 text-xs font-mono text-on-surface-variant';
          pill.textContent = p;
          poolList.appendChild(pill);
        });
        details.appendChild(poolList);

        detailsWrap.appendChild(details);
        card.appendChild(detailsWrap);
        container.appendChild(card);
      });
    }

    function checkAlreadyPlayed() {
      const result = storage.getPuzzleResult(puzzleNum, isBackInTime);
      if (!result) return;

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

      try {
        const leagueScope =
          typeof window !== 'undefined' &&
          window.FootyLeagueMode &&
          typeof window.FootyLeagueMode.getStorageScope === 'function'
            ? window.FootyLeagueMode.getStorageScope(GAME_ID)
            : '';
        const stepKey = `passport_fc${leagueScope}_steps_${isBackInTime ? 'bit_' : ''}${puzzleNum}`;
        const raw = localStorage.getItem(stepKey);
        if (raw) stepRecords = JSON.parse(raw) || [];
      } catch (_) {}

      guessedPlayers = stepRecords.filter((r) => r && r.won).map((r) => r.guessed);

      renderLadderUI();
      populateSummaryBreakdown();
      document.getElementById('endgame-summary-section').classList.remove('hidden');
      document.getElementById('fa-guess-panel').classList.add('hidden');
      const addLifeBtn = document.getElementById('add-life-btn');
      if (addLifeBtn) addLifeBtn.classList.add('hidden');
      showPassportModal(true);
    }

    function saveCurrentProgress() {
      if (gameOver) return;
      storage.saveInProgress(
        puzzleNum,
        {
          activeStepIndex: activeStepIndex,
          lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
          guessedPlayers: guessedPlayers,
          stepRecords: stepRecords,
          revealedHints: Array.from(revealedHints),
          wrongGuesses: wrongGuesses ? wrongGuesses.getAll() : [],
        },
        isBackInTime
      );
    }

    function restoreInProgressState() {
      const saved = storage.getInProgress(puzzleNum, isBackInTime);
      if (!saved) return;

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
    }
  }
);
