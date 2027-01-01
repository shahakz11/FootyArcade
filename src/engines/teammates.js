const tr = (key, fallback, vars) => {
  if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.tr === 'function') {
    return FootyI18n.tr(key, fallback, vars);
  }
  if (!vars || typeof fallback !== 'string') return fallback;
  return fallback.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
};

const GAME_ID = 'teammates';
const ACCENT_HEX = '#38bdf8';
const TOTAL_ROUNDS = 10;

FootyUI.bootGamePermalink(
  {
    gameId: GAME_ID,
    embeddedData: typeof TEAMMATES_DATA !== 'undefined' ? TEAMMATES_DATA : null,
  },
  ({
    gameData: initialRawData,
    puzzleNum: initialPuzzleNum,
    isBackInTime,
    dayOffset,
    maxBackDays = 7,
  }) => {
    let rawTeammatesData = initialRawData;
    let puzzleNum = initialPuzzleNum;
    const gameNote = typeof GAME_NOTE !== 'undefined' ? GAME_NOTE : '';

    function formatPeakMillions(val) {
      const num = Number(val || 0);
      if (!num || isNaN(num)) return '0';
      return String(Math.round(num / 1000000));
    }

    function parseSharedClubs(raw) {
      if (Array.isArray(raw)) return raw.filter(Boolean).map(String);
      if (typeof raw === 'string' && raw.trim()) {
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed.filter(Boolean).map(String);
        } catch (_) {}
        return raw
          .split(/[|,;]/)
          .map((s) => s.trim())
          .filter(Boolean);
      }
      return [];
    }

    function normalizeGameData(raw) {
      if (!raw) return null;
      const mp = raw.main_player || {};
      const mainPlayer = {
        player_id: mp.player_id || raw.player_id || null,
        name: mp.name || raw.main_player_name || raw.name || 'Mystery Star',
        nationality: mp.nationality || raw.nationality || '',
        position: mp.position || raw.position || '',
        peak_value_eur: Number(
          mp.peak_value_eur || mp.peak_value || raw.peak_value_eur || raw.peak_value || 0
        ),
        image_url: mp.image_url || raw.image_url || '',
      };
      const list = Array.isArray(raw.teammates)
        ? raw.teammates
        : Array.isArray(raw.rounds)
          ? raw.rounds
          : [];
      const teammates = list.slice(0, TOTAL_ROUNDS).map((t, idx) => ({
        round: Number(t.round || idx + 1),
        player_id: t.player_id || null,
        name: t.name || t.teammate_name || '',
        nationality: t.nationality || t.teammate_nationality || '',
        flag: t.flag || '',
        position: t.position || t.teammate_position || '',
        peak_value_eur: Number(t.peak_value_eur || t.peak_value || 0),
        image_url: t.image_url || '',
        shared_clubs: parseSharedClubs(t.shared_clubs),
        matches_together: Number(t.matches_together || t.appearances_together || 0),
      }));
      return { main_player: mainPlayer, teammates };
    }

    let activeGameData = normalizeGameData(rawTeammatesData);

    // Deduplicate and pre-index local player pool (full catalog loads lazily via FootyCatalog)
    const rawPlayers = typeof ALL_PLAYERS !== 'undefined' ? ALL_PLAYERS : [];
    const allPlayersList = FootyUI.dedupePlayers(rawPlayers);

    // Session State
    let currentRoundIdx = 0; // 0 .. 9
    let newlySolvedRoundIdx = null;
    let shouldAnimateActiveCard = false;
    let activeCardRevealTimer = null;
    let activeCardRevealHandler = null;
    let roundResults = []; // [{ round, name, peak_value_eur, shared_clubs, status: 'guessed'|'skipped', hintUsed }]
    let currentRoundHintRevealed = false;
    let currentRoundNatHintRevealed = false;
    let currentRoundWrongGuesses = [];
    let guessHistory = [];
    let gameOver = false;
    let savedResult = null;

    function recordTimelineStep(entry) {
      if (typeof FootyEngineKit !== 'undefined' && FootyEngineKit.appendGuessHistory) {
        FootyEngineKit.appendGuessHistory(guessHistory, entry);
      } else {
        guessHistory.push({ step: guessHistory.length + 1, ...entry });
        if (guessHistory.length > 40) guessHistory = guessHistory.slice(-40);
      }
    }

    function synthesizeHistoryFromRounds(rounds) {
      if (!Array.isArray(rounds) || !rounds.length) return [];
      const total = activeGameData?.teammates?.length || rounds.length;
      return rounds.map((r, idx) => ({
        step: idx + 1,
        action: r.status === 'guessed' ? 'guess' : 'skip',
        outcome: r.status === 'guessed' ? 'correct' : 'skipped',
        label:
          r.name ||
          tr('teammates_round_title', `Round ${r.round || idx + 1}`, {
            round: r.round || idx + 1,
          }),
        context: tr('tm_round_frac', `Round ${r.round || idx + 1}/${total}`, {
          round: r.round || idx + 1,
          total,
        }),
        clueNum: r.round || idx + 1,
        totalClues: total,
        target: r.name || '',
      }));
    }

    // FootyUI Controller Instances
    let dropdown, modal, storage;

    const persistence = FootyEngineKit.createPersistenceLifecycle({
      storage: () => storage,
      gameId: GAME_ID,
      puzzleNum: () => puzzleNum,
      isBackInTime: () => isBackInTime,
      maxBackDays: () => maxBackDays,
      isGameOver: () => gameOver,
      buildState: () => ({
        currentRoundIdx,
        roundResults,
        currentRoundHintRevealed,
        currentRoundNatHintRevealed,
        currentRoundWrongGuesses,
        guessHistory,
      }),
      onRestoreInProgress: (inProgress) => {
        if (typeof inProgress.currentRoundIdx === 'number') {
          currentRoundIdx = inProgress.currentRoundIdx;
        }
        if (Array.isArray(inProgress.roundResults)) {
          roundResults = inProgress.roundResults;
        }
        currentRoundHintRevealed = Boolean(inProgress.currentRoundHintRevealed);
        currentRoundNatHintRevealed = Boolean(inProgress.currentRoundNatHintRevealed);
        if (Array.isArray(inProgress.currentRoundWrongGuesses)) {
          currentRoundWrongGuesses = inProgress.currentRoundWrongGuesses
            .filter((g) => g && (typeof g === 'string' || typeof g.name === 'string'))
            .map((g) =>
              typeof g === 'string'
                ? { name: g, player_id: null }
                : { name: g.name, player_id: g.player_id != null ? g.player_id : null }
            );
        }
        if (Array.isArray(inProgress.guessHistory)) {
          guessHistory = FootyEngineKit.normalizeGuessHistory
            ? FootyEngineKit.normalizeGuessHistory(inProgress.guessHistory)
            : inProgress.guessHistory.slice(-40);
        }
      },
      onAlreadyPlayed: (res, { isRestore }) => {
        savedResult = res;
        gameOver = true;
        if (Array.isArray(res.roundResults)) {
          roundResults = res.roundResults;
        }
        if (Array.isArray(res.guessHistory) && res.guessHistory.length > 0) {
          guessHistory = FootyEngineKit.normalizeGuessHistory
            ? FootyEngineKit.normalizeGuessHistory(res.guessHistory)
            : res.guessHistory.slice(-40);
        } else {
          guessHistory = synthesizeHistoryFromRounds(roundResults);
        }
        currentRoundIdx = activeGameData ? activeGameData.teammates.length : TOTAL_ROUNDS;
        renderState();
        showEndModal(isRestore);
      },
    });

    FootyEngineKit.onReady(() => {
      const ui = FootyEngineKit.createStandardUI({
        gameId: GAME_ID,
        accentColor: ACCENT_HEX,
        modal: {},
        dayNavigation: {
          gameId: GAME_ID,
          puzzleNum,
          dayOffset,
          maxBackDays,
          isBackInTime,
        },
      });
      storage = ui.storage;
      modal = ui.modal;

      dropdown = new FootyUI.FootyDropdown({
        catalogType: 'players',
        inputId: 'guess-input',
        listId: 'autocomplete-list',
        data: allPlayersList,
        maxResults: 25,
        labelFn: (p) => p.Name,
        isUsedFn: (p) =>
          Boolean(
            p &&
            (currentRoundWrongGuesses.some((g) => FootyUI.isPlayerMatch(g, p)) ||
              roundResults.some((r) => r && r.status === 'guessed' && FootyUI.isPlayerMatch(r, p)))
          ),
      });

      setupEvents();
      initUI();
      persistence.hydrate();
      renderState();
    });

    function resetBoardForMatch(newData, meta) {
      if (newData && typeof newData === 'object') {
        rawTeammatesData = newData;
        activeGameData = normalizeGameData(rawTeammatesData);
        if (meta?.puzzleNum != null) puzzleNum = meta.puzzleNum;
      } else if (meta?.restoreInitial) {
        rawTeammatesData = initialRawData;
        activeGameData = normalizeGameData(rawTeammatesData);
        puzzleNum = initialPuzzleNum;
      }
      currentRoundIdx = 0;
      newlySolvedRoundIdx = null;
      shouldAnimateActiveCard = false;
      roundResults = [];
      currentRoundHintRevealed = false;
      currentRoundNatHintRevealed = false;
      currentRoundWrongGuesses = [];
      guessHistory = [];
      gameOver = false;
      savedResult = null;
      const gp = document.getElementById('fa-guess-panel');
      if (gp) gp.style.display = '';
      initUI();
      renderState();
    }

    function exitToSolo() {
      rawTeammatesData = initialRawData;
      puzzleNum = initialPuzzleNum;
      activeGameData = normalizeGameData(rawTeammatesData);
      resetBoardForMatch();
      persistence.checkPlayed();
      if (!gameOver) {
        persistence.restore();
      }
      renderState();
    }

    function revealAllRemaining() {
      if (!activeGameData || !Array.isArray(activeGameData.teammates)) return;
      const total = activeGameData.teammates.length;
      for (let i = currentRoundIdx; i < total; i++) {
        const tm = activeGameData.teammates[i];
        if (!roundResults.some((r) => r.round === i + 1)) {
          roundResults.push({
            round: i + 1,
            name: tm.name,
            player_id: tm.player_id != null ? tm.player_id : null,
            peak_value_eur: tm.peak_value_eur,
            shared_clubs: tm.shared_clubs,
            status: 'skipped',
            hintUsed: false,
          });
        }
      }
      currentRoundIdx = total;
      gameOver = true;
      renderState();
    }

    function replayReveal(move) {
      if (gameOver || !activeGameData || !Array.isArray(activeGameData.teammates)) return;
      const total = activeGameData.teammates.length;
      const hasSlotId = Array.isArray(move?.slotIds) && move.slotIds.length > 0;
      const targetIdx = hasSlotId ? Number(move.slotIds[0]) : currentRoundIdx;
      if (!Number.isInteger(targetIdx) || targetIdx < 0 || targetIdx >= total) return;
      if (targetIdx < currentRoundIdx || roundResults.some((r) => r && r.round === targetIdx + 1)) {
        return;
      }
      const teammate = activeGameData.teammates[targetIdx];
      if (!teammate) return;
      roundResults.push({
        round: targetIdx + 1,
        name: teammate.name,
        player_id: teammate.player_id != null ? teammate.player_id : null,
        peak_value_eur: teammate.peak_value_eur,
        shared_clubs: teammate.shared_clubs,
        status: 'skipped',
        hintUsed: false,
        wrongGuessesCount: currentRoundWrongGuesses.length,
      });
      currentRoundIdx = Math.max(currentRoundIdx, targetIdx + 1);
      currentRoundHintRevealed = false;
      currentRoundNatHintRevealed = false;
      currentRoundWrongGuesses = [];
      if (currentRoundIdx < total) {
        renderState();
      }
    }

    const pnpAdapter = {
      gameId: GAME_ID,
      accentColor: ACCENT_HEX,
      initialLives: 5,
      anchorSelector: '#active-round-card',
      getPuzzleNum: () => puzzleNum,
      getMaxBackDays: () => maxBackDays,
      resetBoardForMatch,
      exitToSolo,
      revealAllRemaining,
      replayReveal,
    };

    function setupEvents() {
      document.getElementById('submit-btn').addEventListener('click', submitGuess);
      document.getElementById('skip-btn').addEventListener('click', skipRound);
      document.getElementById('hint-btn').addEventListener('click', revealHint);
      document.getElementById('hint-nat-btn')?.addEventListener('click', revealNationalityHint);
      FootyEngineKit.bindPassAndPlay(() => pnpAdapter);
      FootyEngineKit.bindGiveUpButton({
        isGameOver: () => gameOver,
        canGiveUp: () => Boolean(activeGameData),
        messageKey: 'top10_give_up_msg',
        onConfirm: () => {
          const total = activeGameData.teammates.length;
          const score = roundResults.filter((r) => r.status === 'guessed').length;
          const currentTeammate = activeGameData.teammates[currentRoundIdx];
          if (typeof FootyUI.trackGiveUp === 'function') {
            FootyUI.trackGiveUp({
              step: currentRoundIdx + 1,
              score: score,
              maxScore: total,
              target: currentTeammate
                ? currentTeammate.name
                : activeGameData.main_player
                  ? activeGameData.main_player.name
                  : '',
            });
          }
          for (let i = currentRoundIdx; i < total; i++) {
            const tm = activeGameData.teammates[i];
            roundResults.push({
              round: i + 1,
              name: tm.name,
              player_id: tm.player_id != null ? tm.player_id : null,
              peak_value_eur: tm.peak_value_eur,
              shared_clubs: tm.shared_clubs,
              status: 'skipped',
              hintUsed:
                i === currentRoundIdx
                  ? currentRoundHintRevealed || currentRoundNatHintRevealed
                  : false,
            });
          }
          recordTimelineStep({
            action: 'reveal',
            outcome: 'revealed',
            label: tr('eng_gave_up', 'Gave up'),
            context: tr(
              'tm_round_giveup_ctx',
              `Round ${currentRoundIdx + 1}/${total} (${score}/${total})`,
              { round: currentRoundIdx + 1, total, score }
            ),
            clueNum: currentRoundIdx + 1,
            totalClues: total,
          });
          currentRoundIdx = total;
          endGame();
        },
      });

      FootyEngineKit.bindGuessEnter({
        mode: 'select-and-submit',
        dropdown: () => dropdown,
        onSubmit: submitGuess,
      });

      // Inline Post-Game Buttons
      document.getElementById('inline-share-btn').addEventListener('click', triggerShare);
      document
        .getElementById('inline-modal-btn')
        .addEventListener('click', () => showEndModal(true));
    }

    function initUI() {
      document.getElementById('puzzle-badge').textContent =
        `${tr('puzzle', 'PUZZLE')} #${puzzleNum}`;

      const titleEl = document.getElementById('game-title-heading');
      if (titleEl) titleEl.textContent = tr('teammates_title', 'TEAMMATES');
      const subEl = document.getElementById('game-subtitle-heading');
      if (subEl) subEl.textContent = tr('teammates_subtitle', "Name 10 Teammates of Today's Star");
      const promptEl = document.getElementById('who-is-prompt');
      if (promptEl) promptEl.textContent = tr('teammates_who_is', 'Who is this teammate?');
      const hintLabel = document.getElementById('hint-btn-label');
      if (hintLabel) hintLabel.textContent = tr('teammates_hint_btn', 'Hint: Shared Clubs');
      const hintNatLabel = document.getElementById('hint-nat-btn-label');
      if (hintNatLabel)
        hintNatLabel.textContent = tr('teammates_hint_nat_btn', 'Hint: Nationality');
      const giveUpLabel = document.getElementById('give-up-btn-label');
      if (giveUpLabel) giveUpLabel.textContent = tr('give_up', 'Give Up');
      const clubsTitle = document.getElementById('hint-shared-clubs-title');
      if (clubsTitle) clubsTitle.textContent = tr('teammates_shared_clubs', 'Shared Club(s)');
      const submitBtn = document.getElementById('submit-btn');
      if (submitBtn) submitBtn.textContent = tr('teammates_name_btn', 'SUBMIT');
      const skipLabel = document.getElementById('skip-btn-label');
      if (skipLabel) skipLabel.textContent = tr('teammates_skip_btn', 'SKIP');

      FootyUI.initGameNote(gameNote);

      // Render Main Player header
      if (activeGameData && activeGameData.main_player) {
        const mp = activeGameData.main_player;
        document.getElementById('main-player-name').textContent = mp.name;
        const natVal =
          typeof FootyI18n !== 'undefined' && FootyI18n.translateNationality
            ? FootyI18n.translateNationality(mp.nationality)
            : mp.nationality;
        const posVal =
          typeof FootyI18n !== 'undefined' && FootyI18n.translatePosition
            ? FootyI18n.translatePosition(mp.position)
            : mp.position;
        document.getElementById('main-player-meta').textContent = [natVal, posVal]
          .filter(Boolean)
          .join(' · ');
        document.getElementById('main-player-peak-badge').textContent = tr(
          'teammates_peak_value',
          `Peak: €${formatPeakMillions(mp.peak_value_eur)}M`,
          { val: formatPeakMillions(mp.peak_value_eur) }
        );

        setPortraitWithFallback(
          'main-player-img',
          'main-player-img-fallback',
          mp.image_url,
          mp.name
        );
      }

      FootyUI.initLanguageSwitcher();
      FootyUI.initGameSuggestions();
    }

    function setPortraitWithFallback(imgId, fallbackId, url, altText) {
      const imgEl = document.getElementById(imgId);
      const fbEl = document.getElementById(fallbackId);
      if (!imgEl || !fbEl) return;

      imgEl.alt = altText || tr('teammates_player_portrait_alt', 'Player portrait');
      if (!url || /default\.jpg$/i.test(url)) {
        imgEl.classList.add('hidden');
        imgEl.removeAttribute('src');
        fbEl.classList.remove('hidden');
        return;
      }

      fbEl.classList.add('hidden');
      imgEl.classList.remove('hidden');
      imgEl.onerror = function () {
        this.onerror = null;
        this.classList.add('hidden');
        fbEl.classList.remove('hidden');
      };
      imgEl.src = url;
    }

    function renderProgressBar() {
      const bar = document.getElementById('round-progress-bar');
      if (!bar) return;
      const total = activeGameData ? activeGameData.teammates.length : TOTAL_ROUNDS;
      bar.innerHTML = '';

      for (let i = 0; i < total; i++) {
        const seg = document.createElement('div');
        const res = roundResults[i];
        let cls = 'h-2.5 rounded-full transition-all ';
        if (res && res.status === 'guessed') {
          cls += 'bg-correct shadow-[0_0_8px_rgba(34,197,94,0.5)]';
          if (i === newlySolvedRoundIdx) {
            cls += ' fa-reveal-slot fa-reveal-glow';
          }
        } else if (res && res.status === 'skipped') {
          cls += 'bg-error/70';
        } else if (!gameOver && i === currentRoundIdx) {
          cls += 'bg-accent shadow-[0_0_8px_rgba(56,189,248,0.6)]';
        } else {
          cls += 'bg-white/10';
        }
        seg.className = cls;
        seg.title = tr('teammates_round_title', `Round ${i + 1}`, { round: i + 1 });
        bar.appendChild(seg);
      }

      const score =
        roundResults.length > 0
          ? roundResults.filter((r) => r.status === 'guessed').length
          : savedResult && typeof savedResult.score === 'number'
            ? savedResult.score
            : 0;
      const displayRound = gameOver ? total : Math.min(currentRoundIdx + 1, total);
      document.getElementById('current-round-num').textContent = displayRound;
      document.getElementById('current-score-num').textContent = score;
      bar.setAttribute('aria-valuenow', String(displayRound));
    }

    function renderState() {
      renderProgressBar();
      if (!activeGameData || !activeGameData.teammates.length) return;

      const total = activeGameData.teammates.length;
      const activeCard = document.getElementById('active-round-card');
      const summaryCard = document.getElementById('inline-summary-card');

      if (gameOver || currentRoundIdx >= total) {
        activeCard.classList.add('hidden');
        summaryCard.classList.remove('hidden');
        const pnpActive = FootyEngineKit.isPassAndPlayActive();
        const shareBtn = document.getElementById('inline-share-btn');
        const modalBtn = document.getElementById('inline-modal-btn');
        if (shareBtn) {
          if (pnpActive) shareBtn.classList.add('hidden');
          else shareBtn.classList.remove('hidden');
        }
        if (modalBtn) {
          if (pnpActive) modalBtn.classList.add('hidden');
          else modalBtn.classList.remove('hidden');
        }
        renderInlineSummary();
        newlySolvedRoundIdx = null;
        shouldAnimateActiveCard = false;
        return;
      }

      activeCard.classList.remove('hidden');
      summaryCard.classList.add('hidden');
      if (shouldAnimateActiveCard) {
        shouldAnimateActiveCard = false;
        if (activeCardRevealTimer) {
          clearTimeout(activeCardRevealTimer);
          activeCardRevealTimer = null;
        }
        if (activeCardRevealHandler) {
          activeCard.removeEventListener('animationend', activeCardRevealHandler);
          activeCardRevealHandler = null;
        }
        activeCard.classList.remove('fa-reveal-slot');
        void activeCard.offsetWidth;
        activeCard.classList.add('fa-reveal-slot');
        const cleanupActiveCardReveal = () => {
          activeCard.classList.remove('fa-reveal-slot');
          if (activeCardRevealTimer) {
            clearTimeout(activeCardRevealTimer);
            activeCardRevealTimer = null;
          }
          if (activeCardRevealHandler) {
            activeCard.removeEventListener('animationend', activeCardRevealHandler);
            activeCardRevealHandler = null;
          }
        };
        activeCardRevealHandler = (e) => {
          if (e.target === activeCard) cleanupActiveCardReveal();
        };
        activeCard.addEventListener('animationend', activeCardRevealHandler);
        activeCardRevealTimer = setTimeout(cleanupActiveCardReveal, 450);
      }

      const teammate = activeGameData.teammates[currentRoundIdx];
      const roundNumber = currentRoundIdx + 1;
      document.getElementById('round-tier-badge').textContent = tr(
        'teammates_round_of',
        `Round ${roundNumber}/${total}`,
        { round: roundNumber }
      );
      document.getElementById('teammate-peak-badge').textContent = tr(
        'teammates_peak_value',
        `Peak: €${formatPeakMillions(teammate.peak_value_eur)}M`,
        { val: formatPeakMillions(teammate.peak_value_eur) }
      );

      setPortraitWithFallback(
        'teammate-img',
        'teammate-img-fallback',
        teammate.image_url,
        tr('teammates_teammate_num_alt', `Teammate #${roundNumber}`, {
          num: roundNumber,
        })
      );

      // Hint state
      const hintBtn = document.getElementById('hint-btn');
      const hintPanel = document.getElementById('hint-panel');
      if (currentRoundHintRevealed) {
        hintBtn.classList.add('hidden');
        hintPanel.classList.remove('hidden');
        renderHintPanel(teammate);
      } else {
        hintBtn.classList.remove('hidden');
        hintPanel.classList.add('hidden');
      }

      // Nationality hint state
      const hintNatBtn = document.getElementById('hint-nat-btn');
      const natBadge = document.getElementById('teammate-nat-badge');
      const hasNationality = Boolean(teammate.nationality && String(teammate.nationality).trim());
      if (!hasNationality) {
        hintNatBtn?.classList.add('hidden');
        natBadge?.classList.add('hidden');
      } else if (currentRoundNatHintRevealed) {
        hintNatBtn?.classList.add('hidden');
        const natVal =
          typeof FootyI18n !== 'undefined' && typeof FootyI18n.translateNationality === 'function'
            ? FootyI18n.translateNationality(teammate.nationality)
            : teammate.nationality;
        const flagEl = document.getElementById('teammate-nat-flag');
        const textEl = document.getElementById('teammate-nat-text');
        if (flagEl) flagEl.textContent = teammate.flag || '';
        if (textEl) textEl.textContent = natVal;
        natBadge?.classList.remove('hidden');
      } else {
        hintNatBtn?.classList.remove('hidden');
        natBadge?.classList.add('hidden');
      }

      // Wrong guesses for current round
      renderRoundWrongGuesses();
      document.getElementById('error-message').classList.add('hidden');
      newlySolvedRoundIdx = null;
    }

    function renderHintPanel(teammate) {
      const clubsContainer = document.getElementById('hint-clubs-list');
      clubsContainer.innerHTML = '';
      const clubs =
        teammate.shared_clubs && teammate.shared_clubs.length ? teammate.shared_clubs : ['—'];
      clubs.forEach((club) => {
        const pill = document.createElement('span');
        pill.className =
          'px-3 py-1 rounded-lg bg-accent/15 border border-accent/35 text-accent font-mono text-xs font-bold';
        pill.textContent = club;
        clubsContainer.appendChild(pill);
      });

      const metaParts = [];
      if (teammate.matches_together > 0) {
        const count = teammate.matches_together;
        metaParts.push(
          typeof FootyI18n !== 'undefined' && FootyI18n.trPlural
            ? FootyI18n.trPlural(
                'teammates_matches_together',
                count,
                { one: `${count} match together`, other: `${count} matches together` },
                { count }
              )
            : tr(
                count === 1 ? 'teammates_matches_together_one' : 'teammates_matches_together',
                `${count} match${count === 1 ? '' : 'es'} together`,
                { count }
              )
        );
      }
      if (teammate.position) {
        const posVal =
          typeof FootyI18n !== 'undefined' && FootyI18n.translatePosition
            ? FootyI18n.translatePosition(teammate.position)
            : teammate.position;
        metaParts.push(posVal);
      }
      document.getElementById('hint-extra-meta').textContent = metaParts.join(' · ');
    }

    function revealHint() {
      if (gameOver || !activeGameData) return;
      const teammate = activeGameData.teammates[currentRoundIdx];
      if (!teammate) return;
      if (FootyEngineKit.isPassAndPlayActive()) {
        const hintRes = FootyEngineKit.consumePassAndPlayHint();
        if (!hintRes || !hintRes.allowed) return;
      }
      currentRoundHintRevealed = true;
      const hintBtn = document.getElementById('hint-btn');
      if (typeof FootyUI !== 'undefined' && typeof FootyUI.preserveFocusOnRemoval === 'function') {
        FootyUI.preserveFocusOnRemoval(
          hintBtn,
          () => {
            renderState();
          },
          {
            preferredTarget: '#hint-panel',
            fallbackSelectors: ['#guess-input'],
          }
        );
      } else {
        renderState();
      }
      if (!FootyEngineKit.isPassAndPlayActive()) {
        const clubsList =
          teammate.shared_clubs && teammate.shared_clubs.length
            ? teammate.shared_clubs.join(', ')
            : '';
        recordTimelineStep({
          action: 'hint',
          outcome: 'revealed',
          label: tr('tm_hint_clubs', `R${currentRoundIdx + 1}: Shared clubs`, {
            round: currentRoundIdx + 1,
          }),
          context: clubsList,
          clueNum: currentRoundIdx + 1,
          totalClues: activeGameData.teammates.length,
        });
      }
      persistence.save();
      FootyUI.trackHint({
        hintType: 'shared_clubs',
        hintText:
          teammate.shared_clubs && teammate.shared_clubs.length
            ? teammate.shared_clubs.join(', ')
            : '',
        step: currentRoundIdx + 1,
        target: teammate.name,
      });
      FootyUI.toast(tr('toast_hint_revealed', 'Hint revealed! 💡'), 'info');
    }

    function revealNationalityHint() {
      if (gameOver || !activeGameData) return;
      const teammate = activeGameData.teammates[currentRoundIdx];
      if (!teammate || !teammate.nationality || !String(teammate.nationality).trim()) return;
      if (FootyEngineKit.isPassAndPlayActive()) {
        const hintRes = FootyEngineKit.consumePassAndPlayHint();
        if (!hintRes || !hintRes.allowed) return;
      }
      currentRoundNatHintRevealed = true;
      const natBtn = document.getElementById('hint-nat-btn');
      if (typeof FootyUI !== 'undefined' && typeof FootyUI.preserveFocusOnRemoval === 'function') {
        FootyUI.preserveFocusOnRemoval(
          natBtn,
          () => {
            renderState();
          },
          {
            preferredTarget: '#teammate-nat-badge',
            fallbackSelectors: ['#hint-btn', '#guess-input'],
          }
        );
      } else {
        renderState();
      }
      const natVal =
        typeof FootyI18n !== 'undefined' && typeof FootyI18n.translateNationality === 'function'
          ? FootyI18n.translateNationality(teammate.nationality)
          : teammate.nationality;
      const displayNat = teammate.flag ? `${teammate.flag} ${natVal}` : natVal;
      if (!FootyEngineKit.isPassAndPlayActive()) {
        recordTimelineStep({
          action: 'hint',
          outcome: 'revealed',
          label: tr('tm_hint_nat', `R${currentRoundIdx + 1}: Nationality`, {
            round: currentRoundIdx + 1,
          }),
          context: displayNat,
          clueNum: currentRoundIdx + 1,
          totalClues: activeGameData.teammates.length,
        });
      }
      persistence.save();
      FootyUI.trackHint({
        hintType: 'nationality',
        hintText: teammate.nationality || '',
        step: currentRoundIdx + 1,
        target: teammate.name,
      });
      FootyUI.toast(
        tr('teammates_nat_hint_toast', `Nationality: ${displayNat} 💡`, {
          nat: displayNat,
        }),
        'info'
      );
    }

    function renderRoundWrongGuesses() {
      const container = document.getElementById('round-wrong-guesses');
      container.innerHTML = '';
      if (!currentRoundWrongGuesses.length) {
        container.classList.add('hidden');
        return;
      }
      container.classList.remove('hidden');
      currentRoundWrongGuesses.forEach((entry) => {
        const name = typeof entry === 'string' ? entry : entry && entry.name ? entry.name : '';
        if (!name) return;
        const chip = document.createElement('span');
        chip.className =
          'px-2.5 py-1 rounded-lg bg-error/15 border border-error/30 text-error font-mono text-xs';
        chip.textContent = name;
        container.appendChild(chip);
      });
    }

    window.submitGuess = submitGuess;
    async function submitGuess() {
      if (gameOver || !activeGameData) return;
      const teammate = activeGameData.teammates[currentRoundIdx];
      if (!teammate) return;

      const input = document.getElementById('guess-input');
      const rawVal = input.value.trim();
      if (!rawVal) return;

      const normVal = FootyUI.normalizeStr(rawVal);
      const selected =
        dropdown && typeof dropdown.getSelected === 'function' ? dropdown.getSelected() : null;
      // Resolve typed guesses against the active round teammate (including catalog Aliases
      // hydrated by player_id) when the user did not explicitly select a dropdown row.
      const matchedPlayer =
        selected ||
        (await FootyUI.resolveBoardAwarePlayer({
          rawGuess: rawVal,
          selected,
          targets: [teammate],
          secondaryTargets: currentRoundWrongGuesses,
          pools: [allPlayersList],
          fallback: async () =>
            allPlayersList.find(
              (p) => FootyUI.isPlayerMatch(p, rawVal) || FootyUI.normalizeStr(p.Name) === normVal
            ) ||
            (dropdown && typeof dropdown.resolveMatch === 'function'
              ? await dropdown.resolveMatch(rawVal)
              : null) ||
            (dropdown && typeof dropdown.getTopMatch === 'function'
              ? dropdown.getTopMatch(rawVal)
              : null),
        }));

      const candidateObj = matchedPlayer || null;

      const candidateName = candidateObj ? candidateObj.Name || candidateObj.name || '' : null;

      if (!candidateObj || !candidateName) {
        FootyUI.reportCatalogError(dropdown, {
          entity: 'players',
          fallbackMsg: tr(
            'toast_invalid_selection',
            'Please select a player from the dropdown or type the exact name.'
          ),
        });
        return;
      }

      input.value = '';
      document.getElementById('autocomplete-list')?.classList.add('hidden');
      if (dropdown && typeof dropdown.clearSelection === 'function') {
        dropdown.clearSelection();
      }

      const pnpActive = FootyEngineKit.isPassAndPlayActive();

      if (FootyUI.isPlayerMatch(candidateObj, teammate)) {
        // Correct!
        const totalRounds = activeGameData.teammates.length;
        const boardExhausted = currentRoundIdx + 1 >= totalRounds;
        const roundEntry = {
          round: currentRoundIdx + 1,
          name: teammate.name,
          player_id: teammate.player_id != null ? teammate.player_id : null,
          peak_value_eur: teammate.peak_value_eur,
          shared_clubs: teammate.shared_clubs,
          status: 'guessed',
          hintUsed: currentRoundHintRevealed || currentRoundNatHintRevealed,
          wrongGuessesCount: currentRoundWrongGuesses.length,
        };
        roundResults.push(roundEntry);
        const pnpRes = pnpActive
          ? FootyEngineKit.onGuessResult({
              isCorrect: true,
              points: 1,
              slotId: currentRoundIdx + 1,
              guess: candidateName,
              boardExhausted,
            })
          : null;
        if (pnpRes?.owner) {
          roundEntry.pnpOwner = pnpRes.owner;
        }

        if (!pnpActive) {
          recordTimelineStep({
            action: 'guess',
            outcome: 'correct',
            label: teammate.name,
            context: tr('tm_round_frac', `Round ${currentRoundIdx + 1}/${totalRounds}`, {
              round: currentRoundIdx + 1,
              total: totalRounds,
            }),
            clueNum: currentRoundIdx + 1,
            totalClues: totalRounds,
            target: teammate.name,
          });
        }

        FootyUI.trackGuess({
          guess: candidateName,
          isCorrect: true,
          step: currentRoundIdx + 1,
          target: teammate.name,
          score: roundResults.filter((r) => r.status === 'guessed').length,
          maxScore: totalRounds,
        });

        FootyUI.toast(
          tr('teammates_correct_toast', `Correct! It is ${teammate.name} ⚽`, {
            name: teammate.name,
          }),
          'success'
        );
        newlySolvedRoundIdx = currentRoundIdx;
        advanceRound();
      } else {
        if (currentRoundWrongGuesses.some((g) => FootyUI.isPlayerMatch(g, candidateObj))) {
          if (typeof FootyUI.trackGuess === 'function') {
            FootyUI.trackGuess({
              guess: candidateName,
              isCorrect: false,
              isDuplicate: true,
              step: currentRoundIdx + 1,
              target: teammate.name,
              score: roundResults.filter((r) => r.status === 'guessed').length,
              maxScore: activeGameData.teammates.length,
              extraDetails: 'duplicate guess',
            });
          }
          FootyUI.toast(
            tr('toast_already_guessed', `"${candidateName}" was already guessed!`, {
              name: candidateName,
            }),
            'warning'
          );
          return;
        }
        currentRoundWrongGuesses.push({
          name: candidateName,
          player_id: candidateObj.player_id != null ? candidateObj.player_id : null,
        });
        FootyUI.shakeElement('active-round-card');
        FootyUI.showFeedback({
          isCorrect: false,
          title: tr('top10_incorrect_title', 'INCORRECT!'),
          message: tr('teammates_wrong_guess', `Not ${candidateName} — try again or use a hint!`, {
            name: candidateName,
          }),
          guess: candidateName,
          gameId: GAME_ID,
          canVar: false,
        });
        FootyUI.trackGuess({
          guess: candidateName,
          isCorrect: false,
          step: currentRoundIdx + 1,
          target: teammate.name,
          score: roundResults.filter((r) => r.status === 'guessed').length,
          maxScore: activeGameData.teammates.length,
        });
        if (pnpActive) {
          const pnpRes = FootyEngineKit.onGuessResult({
            isCorrect: false,
            guess: candidateName,
          });
          renderRoundWrongGuesses();
          if (pnpRes?.ended) endGame();
          return;
        }
        if (!pnpActive) {
          recordTimelineStep({
            action: 'guess',
            outcome: 'wrong',
            label: candidateName,
            context: tr(
              'tm_round_frac',
              `Round ${currentRoundIdx + 1}/${activeGameData.teammates.length}`,
              { round: currentRoundIdx + 1, total: activeGameData.teammates.length }
            ),
            clueNum: currentRoundIdx + 1,
            totalClues: activeGameData.teammates.length,
            target: teammate.name,
          });
        }
        persistence.save();
        renderRoundWrongGuesses();
      }
    }

    function skipRound() {
      if (gameOver || !activeGameData) return;
      const teammate = activeGameData.teammates[currentRoundIdx];
      if (!teammate) return;

      roundResults.push({
        round: currentRoundIdx + 1,
        name: teammate.name,
        player_id: teammate.player_id != null ? teammate.player_id : null,
        peak_value_eur: teammate.peak_value_eur,
        shared_clubs: teammate.shared_clubs,
        status: 'skipped',
        hintUsed: currentRoundHintRevealed || currentRoundNatHintRevealed,
        wrongGuessesCount: currentRoundWrongGuesses.length,
      });

      if (!FootyEngineKit.isPassAndPlayActive()) {
        recordTimelineStep({
          action: 'skip',
          outcome: 'skipped',
          label: teammate.name,
          context: tr(
            'tm_round_skipped',
            `Round ${currentRoundIdx + 1}/${activeGameData.teammates.length} skipped`,
            { round: currentRoundIdx + 1, total: activeGameData.teammates.length }
          ),
          clueNum: currentRoundIdx + 1,
          totalClues: activeGameData.teammates.length,
          target: teammate.name,
        });
      }

      FootyUI.trackSkip({
        step: currentRoundIdx + 1,
        puzzleNum,
        target: teammate.name,
      });

      FootyUI.toast(
        tr('teammates_skipped_toast', `Skipped — it was ${teammate.name}`, {
          name: teammate.name,
        }),
        'info'
      );

      if (FootyEngineKit.isPassAndPlayActive()) {
        const total = activeGameData.teammates.length;
        const boardExhausted = currentRoundIdx + 1 >= total;
        const pnpRes = FootyEngineKit.onReveal({
          slotId: currentRoundIdx,
          deductLife: false,
          boardExhausted,
        });
        if (pnpRes?.ended) {
          currentRoundIdx = total;
          endGame();
          return;
        }
      }
      advanceRound();
    }

    function advanceRound() {
      currentRoundIdx += 1;
      currentRoundHintRevealed = false;
      currentRoundNatHintRevealed = false;
      currentRoundWrongGuesses = [];

      const total = activeGameData ? activeGameData.teammates.length : TOTAL_ROUNDS;
      if (currentRoundIdx >= total) {
        endGame();
      } else {
        persistence.save();
        shouldAnimateActiveCard = true;
        renderState();
      }
    }

    function renderBreakdownInto(containerId) {
      const container = document.getElementById(containerId);
      if (!container) return;
      container.innerHTML = '';

      roundResults.forEach((r, idx) => {
        const isGuessed = r.status === 'guessed';
        const isNewlySolved = isGuessed && idx === newlySolvedRoundIdx;
        const ownerBadgeHtml =
          isGuessed && r.pnpOwner && window.FootyPassAndPlay?.renderOwnerBadgeHtml
            ? window.FootyPassAndPlay.renderOwnerBadgeHtml(r.pnpOwner)
            : '';
        const row = document.createElement('div');
        row.className = `flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs ${
          isGuessed ? 'bg-correct/10 border-correct/30' : 'bg-white/[0.03] border-white/10'
        }${isNewlySolved ? ' fa-reveal-slot fa-reveal-glow' : ''}`;
        FootyEngineKit.applySlotOwnerClass?.(row, isGuessed ? r.pnpOwner : null);

        const clubsText = (r.shared_clubs || []).join(', ');
        const statusLabel = isGuessed
          ? tr('teammates_guessed_badge', 'Guessed')
          : tr('teammates_skipped_badge', 'Skipped');
        const teammateNameHtml =
          typeof FootyUI !== 'undefined' && typeof FootyUI.renderPlayerProfileLink === 'function'
            ? FootyUI.renderPlayerProfileLink(r.name, r.player_id)
            : r.name;

        row.innerHTML = `
            <div class="flex items-center gap-2.5 min-w-0">
                <span class="font-mono font-bold text-on-surface-variant w-5 shrink-0">#${r.round}</span>
                <div class="min-w-0">
                    <div class="font-title font-bold text-white truncate">${teammateNameHtml}</div>
                    ${clubsText ? `<div class="text-[10px] font-mono text-on-surface-variant truncate">${clubsText}</div>` : ''}
                </div>
            </div>
            <div class="flex items-center gap-2 shrink-0">
                ${ownerBadgeHtml}
                <span class="px-2 py-0.5 rounded bg-white/5 border border-white/10 font-mono text-[10px] text-on-surface-variant">€${formatPeakMillions(r.peak_value_eur)}M</span>
                <span class="px-2 py-0.5 rounded font-mono text-[10px] font-bold ${isGuessed ? 'bg-correct/20 text-correct' : 'bg-error/20 text-error'}">${isGuessed ? '✅' : '⏭️'} ${statusLabel}</span>
            </div>
        `;
        container.appendChild(row);
      });
    }

    function renderInlineSummary() {
      const total = activeGameData ? activeGameData.teammates.length : TOTAL_ROUNDS;
      const score =
        roundResults.length > 0
          ? roundResults.filter((r) => r.status === 'guessed').length
          : savedResult && typeof savedResult.score === 'number'
            ? savedResult.score
            : 0;
      document.getElementById('inline-score-display').textContent = `${score}/${total}`;
      renderBreakdownInto('inline-breakdown-list');
    }

    function generateEmojiGrid() {
      const cells = roundResults.map((r) => (r.status === 'guessed' ? '🟩' : '⬛'));
      while (cells.length < TOTAL_ROUNDS) cells.push('⬛');
      return `${cells.slice(0, 5).join('')}\n${cells.slice(5, 10).join('')}`;
    }

    function buildShareOpts() {
      const total = activeGameData ? activeGameData.teammates.length : TOTAL_ROUNDS;
      const hasRoundResults = roundResults.length > 0;
      const score = hasRoundResults
        ? roundResults.filter((r) => r.status === 'guessed').length
        : savedResult && typeof savedResult.score === 'number'
          ? savedResult.score
          : 0;
      const outcome = hasRoundResults
        ? score === total
          ? 'win'
          : score > 0
            ? 'partial'
            : 'loss'
        : (savedResult && savedResult.outcome) ||
          (score === total ? 'win' : score > 0 ? 'partial' : 'loss');
      const won = outcome === 'win';
      const isPartial = outcome === 'partial';
      const mpName =
        activeGameData && activeGameData.main_player && activeGameData.main_player.name
          ? activeGameData.main_player.name
          : '';
      const opts = {
        gameId: GAME_ID,
        puzzleNum: puzzleNum,
        won: won,
        isPartial: isPartial,
        outcome: outcome,
        score: score,
        maxScore: total,
        targetName: mpName,
      };
      if (hasRoundResults) {
        opts.customEmojiGrid = generateEmojiGrid();
      }
      return opts;
    }

    function triggerShare() {
      FootyUI.share(buildShareOpts());
    }

    function showEndModal(isRestore) {
      const shareOpts = buildShareOpts();
      const total = shareOpts.maxScore;
      const score = shareOpts.score;
      const outcome = shareOpts.outcome;
      const mpName = shareOpts.targetName;

      const stats = storage.getStats();
      document.getElementById('modal-best').textContent = stats.bestStreak || 0;
      const headEl = document.getElementById('modal-breakdown-heading');
      if (headEl) headEl.textContent = tr('teammates_breakdown_title', 'ROUND BREAKDOWN');
      renderBreakdownInto('modal-breakdown-list');

      const bitLinks = FootyUI.buildBackInTimeLinks(GAME_ID, maxBackDays, storage, puzzleNum);

      const hasWrongCounts =
        roundResults.length > 0 &&
        roundResults.every((r) => typeof r?.wrongGuessesCount === 'number');
      const totalWrongGuesses = hasWrongCounts
        ? roundResults.reduce((acc, r) => acc + r.wrongGuessesCount, 0)
        : undefined;

      const mainNameEl = document.getElementById('main-player-name');
      const mp = activeGameData && activeGameData.main_player;
      if (
        mainNameEl &&
        mp &&
        typeof FootyUI !== 'undefined' &&
        typeof FootyUI.renderPlayerProfileLink === 'function'
      ) {
        mainNameEl.innerHTML = FootyUI.renderPlayerProfileLink(mp.name, mp.player_id);
      }

      modal.show({
        ...shareOpts,
        ...(totalWrongGuesses !== undefined ? { wrongGuesses: totalWrongGuesses } : {}),
        extraPlayerId: mp ? mp.player_id : null,
        extraPlayerName: mpName,
        streak: stats.streak || 0,
        isRestore: Boolean(isRestore),
        title:
          outcome === 'win'
            ? tr('outcome_perfect_title', 'MASTERMIND!')
            : outcome === 'partial'
              ? tr('outcome_partial_title', 'GRITTY FINISH!')
              : tr('outcome_loss_title', 'GAME OVER'),
        message: `${mpName} — ${score}/${total}`,
        backInTimeLinks: bitLinks,
        guessHistory,
      });
    }

    function endGame() {
      gameOver = true;
      const total = activeGameData ? activeGameData.teammates.length : TOTAL_ROUNDS;
      const score = roundResults.filter((r) => r.status === 'guessed').length;
      const outcome = score === total ? 'win' : score > 0 ? 'partial' : 'loss';
      const won = outcome === 'win';

      if (FootyEngineKit.isPassAndPlayActive()) {
        renderState();
        FootyEngineKit.onMatchEnd({
          reason: currentRoundIdx >= total ? 'board_complete' : 'out_of_lives',
        });
        return;
      }

      storage.recordResult(puzzleNum, won, score, total, isBackInTime, outcome, {
        roundResults,
        guessHistory,
      });
      renderState();
      showEndModal(false);
    }
  }
);
