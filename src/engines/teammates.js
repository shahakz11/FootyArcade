const GAME_ID = 'teammates';
const ACCENT_HEX = '#38bdf8';
const TOTAL_ROUNDS = 10;

FootyUI.bootGamePermalink(
  {
    gameId: GAME_ID,
    embeddedData: typeof TEAMMATES_DATA !== 'undefined' ? TEAMMATES_DATA : null,
    embeddedPuzzleNum: typeof PUZZLE_NUMBER !== 'undefined' ? PUZZLE_NUMBER : 1,
    embeddedPuzzleId: typeof PUZZLE_ID !== 'undefined' ? PUZZLE_ID : undefined,
    embeddedIsBackInTime: typeof IS_BACK_IN_TIME !== 'undefined' ? IS_BACK_IN_TIME : false,
    embeddedDayOffset: typeof DAY_OFFSET !== 'undefined' ? DAY_OFFSET : 0,
    maxBackDays: typeof MAX_BACK_DAYS !== 'undefined' ? MAX_BACK_DAYS : 7,
  },
  ({ gameData: rawTeammatesData, puzzleNum, isBackInTime, dayOffset }) => {
    const maxBackDays = typeof MAX_BACK_DAYS !== 'undefined' ? MAX_BACK_DAYS : 7;
    const gameNote = typeof GAME_NOTE !== 'undefined' ? GAME_NOTE : '';

    function tr(key, params, fallback) {
      if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function') {
        const val = FootyI18n.t(key, params);
        if (val && val !== key) return val;
      }
      let out = fallback || key;
      if (params && typeof params === 'object') {
        Object.keys(params).forEach((k) => {
          out = out.replace(new RegExp('\\{' + k + '\\}', 'g'), String(params[k]));
        });
      }
      return out;
    }

    function isSpanish() {
      return (
        (typeof FootyI18n !== 'undefined' && FootyI18n.getLang && FootyI18n.getLang() === 'es') ||
        (typeof document !== 'undefined' && document.documentElement.lang === 'es') ||
        (typeof location !== 'undefined' && location.pathname.includes('/es/'))
      );
    }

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

    const activeGameData = normalizeGameData(rawTeammatesData);

    // Deduplicate and pre-index local player pool (full catalog loads lazily via FootyCatalog)
    const rawPlayers = typeof ALL_PLAYERS !== 'undefined' ? ALL_PLAYERS : [];
    const playerMap = new Map();
    for (let i = 0; i < rawPlayers.length; i++) {
      const p = rawPlayers[i];
      if (!p) continue;
      const pName = p.Name || p.name;
      if (!pName) continue;
      const norm = FootyUI.normalizeStr(pName);
      if (!playerMap.has(norm)) {
        playerMap.set(norm, {
          Name: pName,
          Nationality: p.Nationality || p.country || '',
          Position: p.Position || p.position || '',
          MarketValue: Number(p.MarketValue || p.market_value || 0) || 0,
        });
      }
    }
    const allPlayersList = Array.from(playerMap.values());

    // Session State
    let currentRoundIdx = 0; // 0 .. 9
    let roundResults = []; // [{ round, name, peak_value_eur, shared_clubs, status: 'guessed'|'skipped', hintUsed }]
    let currentRoundHintRevealed = false;
    let currentRoundNatHintRevealed = false;
    let currentRoundWrongGuesses = [];
    let gameOver = false;
    let savedResult = null;

    // FootyUI Controller Instances
    let dropdown, modal, storage;

    (document.readyState === 'loading'
      ? (fn) => document.addEventListener('DOMContentLoaded', fn)
      : (fn) => fn())(() => {
      FootyUI.initAccentColor(ACCENT_HEX);
      storage = new FootyUI.FootyStorage(GAME_ID);

      dropdown = new FootyUI.FootyDropdown({
        catalogType: 'players',
        inputId: 'guess-input',
        listId: 'autocomplete-list',
        data: allPlayersList,
        maxResults: 25,
        labelFn: (p) => p.Name,
        badgeFn: (p) => {
          if (!p || (p.Name && /\(all\)$/i.test(p.Name))) return '';
          return `${p.Nationality || ''}${p.Position ? ' · ' + p.Position : ''}`;
        },
        isUsedFn: (p) =>
          Boolean(
            p &&
            (currentRoundWrongGuesses.some((g) => FootyUI.isPlayerMatch(g, p)) ||
              roundResults.some((r) => r && r.status === 'guessed' && FootyUI.isPlayerMatch(r, p)))
          ),
      });

      modal = new FootyUI.FootyModal({
        modalId: 'result-modal',
        iconId: 'modal-icon',
        titleId: 'modal-title',
        messageId: 'modal-message',
        scoreId: 'modal-score',
        streakId: 'modal-streak',
        backInTimeContainerId: 'back-in-time-container',
      });

      setupEvents();
      initUI();
      checkAlreadyPlayed();
      if (!gameOver) {
        restoreInProgressState();
      }
      renderState();
    });

    function setupEvents() {
      document.getElementById('submit-btn').addEventListener('click', submitGuess);
      document.getElementById('skip-btn').addEventListener('click', skipRound);
      document.getElementById('hint-btn').addEventListener('click', revealHint);
      document.getElementById('hint-nat-btn')?.addEventListener('click', revealNationalityHint);
      document.getElementById('give-up-btn')?.addEventListener('click', giveUpGame);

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

      // Inline Post-Game Buttons
      document.getElementById('inline-share-btn').addEventListener('click', triggerShare);
      document
        .getElementById('inline-modal-btn')
        .addEventListener('click', () => showEndModal(true));
    }

    function initUI() {
      document.getElementById('puzzle-badge').textContent =
        `${tr('puzzle', null, 'PUZZLE')} #${puzzleNum}`;

      const titleEl = document.getElementById('game-title-heading');
      if (titleEl) titleEl.textContent = tr('teammates_title', null, 'TEAMMATES');
      const subEl = document.getElementById('game-subtitle-heading');
      if (subEl)
        subEl.textContent = tr('teammates_subtitle', null, "Name 10 Teammates of Today's Star");
      const promptEl = document.getElementById('who-is-prompt');
      if (promptEl) promptEl.textContent = tr('teammates_who_is', null, 'Who is this teammate?');
      const hintLabel = document.getElementById('hint-btn-label');
      if (hintLabel) hintLabel.textContent = tr('teammates_hint_btn', null, 'Hint: Shared Clubs');
      const hintNatLabel = document.getElementById('hint-nat-btn-label');
      if (hintNatLabel)
        hintNatLabel.textContent = tr('teammates_hint_nat_btn', null, 'Hint: Nationality');
      const giveUpLabel = document.getElementById('give-up-btn-label');
      if (giveUpLabel) giveUpLabel.textContent = tr('give_up', null, 'Give Up');
      const clubsTitle = document.getElementById('hint-shared-clubs-title');
      if (clubsTitle) clubsTitle.textContent = tr('teammates_shared_clubs', null, 'Shared Club(s)');
      const submitBtn = document.getElementById('submit-btn');
      if (submitBtn) submitBtn.textContent = tr('teammates_name_btn', null, 'SUBMIT');
      const skipLabel = document.getElementById('skip-btn-label');
      if (skipLabel) skipLabel.textContent = tr('teammates_skip_btn', null, 'SKIP');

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
          { val: formatPeakMillions(mp.peak_value_eur) },
          `Peak: €${formatPeakMillions(mp.peak_value_eur)}M`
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

      imgEl.alt =
        altText ||
        tr(
          'teammates_player_portrait_alt',
          null,
          isSpanish() ? 'Retrato del jugador' : 'Player portrait'
        );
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
        } else if (res && res.status === 'skipped') {
          cls += 'bg-error/70';
        } else if (!gameOver && i === currentRoundIdx) {
          cls += 'bg-accent shadow-[0_0_8px_rgba(56,189,248,0.6)]';
        } else {
          cls += 'bg-white/10';
        }
        seg.className = cls;
        seg.title = tr(
          'teammates_round_title',
          { round: i + 1 },
          isSpanish() ? `Ronda ${i + 1}` : `Round ${i + 1}`
        );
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
        renderInlineSummary();
        return;
      }

      activeCard.classList.remove('hidden');
      summaryCard.classList.add('hidden');

      const teammate = activeGameData.teammates[currentRoundIdx];
      const roundNumber = currentRoundIdx + 1;
      document.getElementById('round-tier-badge').textContent = tr(
        'teammates_round_of',
        { round: roundNumber },
        `Round ${roundNumber}/${total}`
      );
      document.getElementById('teammate-peak-badge').textContent = tr(
        'teammates_peak_value',
        { val: formatPeakMillions(teammate.peak_value_eur) },
        `Peak: €${formatPeakMillions(teammate.peak_value_eur)}M`
      );

      setPortraitWithFallback(
        'teammate-img',
        'teammate-img-fallback',
        teammate.image_url,
        tr(
          'teammates_teammate_num_alt',
          { num: roundNumber },
          isSpanish() ? `Compañero #${roundNumber}` : `Teammate #${roundNumber}`
        )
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
        metaParts.push(
          tr(
            'teammates_matches_together',
            { count: teammate.matches_together },
            `${teammate.matches_together} matches together`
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
      saveCurrentProgress();
      FootyUI.trackHint({
        hintType: 'shared_clubs',
        step: currentRoundIdx + 1,
        target: teammate.name,
      });
      FootyUI.toast(tr('toast_hint_revealed', null, 'Hint revealed! 💡'), 'info');
    }

    function revealNationalityHint() {
      if (gameOver || !activeGameData) return;
      const teammate = activeGameData.teammates[currentRoundIdx];
      if (!teammate || !teammate.nationality || !String(teammate.nationality).trim()) return;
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
      saveCurrentProgress();
      FootyUI.trackHint({
        hintType: 'nationality',
        step: currentRoundIdx + 1,
        target: teammate.name,
      });
      const natVal =
        typeof FootyI18n !== 'undefined' && typeof FootyI18n.translateNationality === 'function'
          ? FootyI18n.translateNationality(teammate.nationality)
          : teammate.nationality;
      const displayNat = teammate.flag ? `${teammate.flag} ${natVal}` : natVal;
      FootyUI.toast(
        tr('teammates_nat_hint_toast', { nat: displayNat }, `Nationality: ${displayNat} 💡`),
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
      const matchedPlayer =
        selected ||
        allPlayersList.find((p) => FootyUI.normalizeStr(p.Name) === normVal) ||
        (dropdown && typeof dropdown.resolveMatch === 'function'
          ? await dropdown.resolveMatch(rawVal)
          : null) ||
        (dropdown && typeof dropdown.getTopMatch === 'function'
          ? dropdown.getTopMatch(rawVal)
          : null);

      let candidateObj = matchedPlayer || null;
      // Fallback: accept exact teammate name directly when not found in catalog
      if (!candidateObj && FootyUI.isPlayerMatch(rawVal, teammate)) {
        candidateObj = {
          name: teammate.name,
          player_id: teammate.player_id != null ? teammate.player_id : null,
        };
      }

      const candidateName = candidateObj ? candidateObj.Name || candidateObj.name || '' : null;

      if (!candidateObj || !candidateName) {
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
            tr(
              'toast_invalid_selection',
              null,
              'Please select a player from the dropdown or type the exact name.'
            )
          );
        }
        return;
      }

      input.value = '';
      document.getElementById('autocomplete-list')?.classList.add('hidden');
      if (dropdown && typeof dropdown.clearSelection === 'function') {
        dropdown.clearSelection();
      }

      if (FootyUI.isPlayerMatch(candidateObj, teammate)) {
        // Correct!
        roundResults.push({
          round: currentRoundIdx + 1,
          name: teammate.name,
          player_id: teammate.player_id != null ? teammate.player_id : null,
          peak_value_eur: teammate.peak_value_eur,
          shared_clubs: teammate.shared_clubs,
          status: 'guessed',
          hintUsed: currentRoundHintRevealed || currentRoundNatHintRevealed,
        });

        FootyUI.trackGuess({
          guess: candidateName,
          isCorrect: true,
          step: currentRoundIdx + 1,
          target: teammate.name,
          score: roundResults.filter((r) => r.status === 'guessed').length,
          maxScore: activeGameData.teammates.length,
        });

        FootyUI.toast(
          tr(
            'teammates_correct_toast',
            { name: teammate.name },
            `Correct! It is ${teammate.name} ⚽`
          ),
          'success'
        );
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
            tr(
              'toast_already_guessed',
              { name: candidateName },
              `"${candidateName}" was already guessed!`
            ),
            'warning'
          );
          return;
        }
        currentRoundWrongGuesses.push({
          name: candidateName,
          player_id: candidateObj.player_id != null ? candidateObj.player_id : null,
        });
        shakeInput();
        FootyUI.toast(
          tr(
            'teammates_wrong_guess',
            { name: candidateName },
            `Not ${candidateName} — try again or use a hint!`
          ),
          'error'
        );
        FootyUI.trackGuess({
          guess: candidateName,
          isCorrect: false,
          step: currentRoundIdx + 1,
          target: teammate.name,
          score: roundResults.filter((r) => r.status === 'guessed').length,
          maxScore: activeGameData.teammates.length,
        });
        saveCurrentProgress();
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
      });

      FootyUI.trackSkip({
        step: currentRoundIdx + 1,
        puzzle: puzzleNum,
        target: teammate.name,
      });

      FootyUI.toast(
        tr('teammates_skipped_toast', { name: teammate.name }, `Skipped — it was ${teammate.name}`),
        'info'
      );
      advanceRound();
    }

    function giveUpGame() {
      if (gameOver || !activeGameData) return;
      const isEs = isSpanish();
      FootyUI.confirm({
        title: isEs ? '¿RENDIRSE?' : 'GIVE UP?',
        message: isEs
          ? '¿Seguro que quieres rendirte? Se revelarán todos los compañeros restantes.'
          : 'Are you sure you want to give up? All remaining teammates will be revealed.',
        confirmText: isEs ? 'RENDIRSE' : 'GIVE UP',
        cancelText: isEs ? 'SEGUIR JUGANDO' : 'KEEP PLAYING',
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
          currentRoundIdx = total;
          endGame();
        },
      });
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
        saveCurrentProgress();
        renderState();
      }
    }

    function renderBreakdownInto(containerId) {
      const container = document.getElementById(containerId);
      if (!container) return;
      container.innerHTML = '';

      roundResults.forEach((r) => {
        const isGuessed = r.status === 'guessed';
        const row = document.createElement('div');
        row.className = `flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs ${
          isGuessed ? 'bg-correct/10 border-correct/30' : 'bg-white/[0.03] border-white/10'
        }`;

        const clubsText = (r.shared_clubs || []).join(', ');
        const statusLabel = isGuessed
          ? tr('teammates_guessed_badge', null, 'Guessed')
          : tr('teammates_skipped_badge', null, 'Skipped');

        row.innerHTML = `
            <div class="flex items-center gap-2.5 min-w-0">
                <span class="font-mono font-bold text-on-surface-variant w-5 shrink-0">#${r.round}</span>
                <div class="min-w-0">
                    <div class="font-title font-bold text-white truncate">${r.name}</div>
                    ${clubsText ? `<div class="text-[10px] font-mono text-on-surface-variant truncate">${clubsText}</div>` : ''}
                </div>
            </div>
            <div class="flex items-center gap-2 shrink-0">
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
      if (headEl) headEl.textContent = tr('teammates_breakdown_title', null, 'ROUND BREAKDOWN');
      renderBreakdownInto('modal-breakdown-list');

      const bitLinks = isBackInTime
        ? []
        : FootyUI.buildBackInTimeLinks(GAME_ID, maxBackDays, storage, puzzleNum);

      modal.show({
        ...shareOpts,
        streak: stats.streak || 0,
        isRestore: Boolean(isRestore),
        title:
          outcome === 'win'
            ? tr('outcome_perfect_title', null, 'MASTERMIND!')
            : outcome === 'partial'
              ? tr('outcome_partial_title', null, 'GRITTY FINISH!')
              : tr('outcome_loss_title', null, 'GAME OVER'),
        message: `${mpName} — ${score}/${total}`,
        backInTimeLinks: bitLinks,
      });
    }

    function endGame() {
      gameOver = true;
      const total = activeGameData ? activeGameData.teammates.length : TOTAL_ROUNDS;
      const score = roundResults.filter((r) => r.status === 'guessed').length;
      const outcome = score === total ? 'win' : score > 0 ? 'partial' : 'loss';
      const won = outcome === 'win';

      storage.recordResult(puzzleNum, won, score, total, isBackInTime, outcome, { roundResults });
      renderState();
      showEndModal(false);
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
      const panel = document.getElementById('active-round-card');
      panel.classList.add('animate-shake');
      setTimeout(() => panel.classList.remove('animate-shake'), 400);
    }

    function saveCurrentProgress() {
      if (gameOver) return;
      storage.saveInProgress(
        puzzleNum,
        {
          currentRoundIdx,
          roundResults,
          currentRoundHintRevealed,
          currentRoundNatHintRevealed,
          currentRoundWrongGuesses,
        },
        isBackInTime
      );
    }

    function restoreInProgressState() {
      const inProgress = storage.getInProgress(puzzleNum, isBackInTime);
      if (!inProgress) return;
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
    }

    function checkAlreadyPlayed() {
      const res = storage.getPuzzleResult(puzzleNum, isBackInTime);
      if (!res) return;
      savedResult = res;
      gameOver = true;
      if (Array.isArray(res.roundResults)) {
        roundResults = res.roundResults;
      }
      currentRoundIdx = activeGameData ? activeGameData.teammates.length : TOTAL_ROUNDS;
      renderState();
      showEndModal(true);
    }
  }
);
