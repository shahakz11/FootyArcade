const tr = (key, fallback, vars) => {
  if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.tr === 'function') {
    return FootyI18n.tr(key, fallback, vars);
  }
  if (!vars || typeof fallback !== 'string') return fallback;
  return fallback.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
};

const GAME_ID = 'linem_up';
const INITIAL_LIVES = 5;

// Injected variables fallback
FootyUI.bootGamePermalink(
  {
    gameId: GAME_ID,
    embeddedData:
      typeof DAILY_LINEMUP_GAME !== 'undefined'
        ? DAILY_LINEMUP_GAME
        : {
            game_day: 1,
            clash_name: 'Real Madrid vs Atlético de Madrid',
            competition_name: 'UEFA Champions League',
            season: '2013',
            round: 'Final',
            date: '2014-05-24',
            stadium: 'Estádio da Luz',
            home_club_name: 'Real Madrid',
            home_club_crest: 'assets/badges/real_madrid.png',
            home_club_score: 4,
            home_club_formation: '4-3-3',
            away_club_name: 'Atlético de Madrid',
            away_club_crest: 'assets/badges/atletico_madrid.png',
            away_club_score: 1,
            away_club_formation: '4-4-2',
            home_lineup: [],
            away_lineup: [],
            total_missing: 6,
          },
    ...(typeof PUZZLE_NUMBER === 'undefined' &&
    typeof DAILY_LINEMUP_GAME !== 'undefined' &&
    DAILY_LINEMUP_GAME &&
    DAILY_LINEMUP_GAME.game_day
      ? { embeddedPuzzleNum: DAILY_LINEMUP_GAME.game_day }
      : {}),
  },
  ({
    gameData: initialPuzzleData,
    puzzleNum: initialPuzzleNum,
    isBackInTime,
    dayOffset,
    maxBackDays = 7,
  }) => {
    let puzzleData = initialPuzzleData;
    let puzzleNum = initialPuzzleNum;

    // Game State
    let livesCtrl;
    let wrongGuessesCtrl;
    let dropdown;
    let modal;
    let storage;
    let gameOver = false;
    let lastGameWasSurrender = false;

    // Unlocked / Found players set (keys: player_id)
    let foundPlayerIds = new Set();
    let wrongGuessesSet = new Set();
    let revealedHints = new Set();
    let slotOwners = new Map();
    let guessHistory = [];
    let newlySolvedPlayerId = null;
    let newlyRevealedHintPlayerId = null;
    const recordTimelineStep = (entry) => {
      if (typeof FootyEngineKit?.appendGuessHistory === 'function') {
        FootyEngineKit.appendGuessHistory(guessHistory, entry);
      }
    };

    // Normalization helper
    function normStr(s) {
      if (typeof FootyUI !== 'undefined' && typeof FootyUI.normalizeStr === 'function') {
        return FootyUI.normalizeStr(s);
      }
      return (s || '')
        .replace(/[\u0131\u0130]/g, 'i')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9 ]/g, '')
        .trim();
    }

    function resolveAssetUrl(relPath) {
      const ds = typeof document !== 'undefined' && document.body && document.body.dataset;
      const isLocalizedSubdir =
        (typeof window !== 'undefined' && /\/(?:es|pt)\//.test(window.location.pathname || '')) ||
        (typeof FootyI18n !== 'undefined' &&
          typeof FootyI18n.getLang === 'function' &&
          FootyI18n.getLang() !== 'en');
      const prefix = (ds && ds.assetPrefix) || (isLocalizedSubdir ? '../../' : '../');
      if (!relPath) return prefix + 'assets/badges/mystery_origin.png';
      const clean = relPath.replace(/^(\.\.\/)+/, '').replace(/^\//, '');
      return prefix + clean;
    }

    const persistence = FootyEngineKit.createPersistenceLifecycle({
      storage: () => storage,
      gameId: GAME_ID,
      puzzleNum: () => puzzleNum,
      isBackInTime: () => isBackInTime,
      maxBackDays: () => maxBackDays,
      isGameOver: () => gameOver,
      buildState: () => ({
        found: Array.from(foundPlayerIds),
        wrong:
          wrongGuessesCtrl && typeof wrongGuessesCtrl.getAll === 'function'
            ? wrongGuessesCtrl.getAll()
            : Array.from(wrongGuessesSet),
        hints: Array.from(revealedHints),
        guessHistory: guessHistory,
        lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
      }),
      validateInProgress: (saved) => Boolean(saved && typeof saved === 'object'),
      onRestoreInProgress: (saved) => {
        if (Array.isArray(saved.guessHistory)) {
          guessHistory = FootyEngineKit.normalizeGuessHistory
            ? FootyEngineKit.normalizeGuessHistory(saved.guessHistory)
            : saved.guessHistory.slice(-40);
        }
        if (Array.isArray(saved.found)) {
          saved.found.forEach((id) => foundPlayerIds.add(id));
        }
        if (Array.isArray(saved.wrong)) {
          saved.wrong.forEach((w) => {
            wrongGuessesSet.add(w);
            wrongGuessesCtrl.add(w);
          });
        }
        if (Array.isArray(saved.hints)) {
          saved.hints.forEach((id) => revealedHints.add(id));
        }
        if (typeof saved.lives === 'number' && livesCtrl) {
          livesCtrl.set(saved.lives);
        }
        renderPitchBoards();

        if (foundPlayerIds.size >= (puzzleData.total_missing || 6)) {
          endGame(true, false);
        } else if (livesCtrl.isDead()) {
          endGame(false, false);
        }
      },
      onAlreadyPlayed: (result, { isRestore }) => {
        gameOver = true;
        guessHistory = Array.isArray(result.guessHistory)
          ? FootyEngineKit.normalizeGuessHistory
            ? FootyEngineKit.normalizeGuessHistory(result.guessHistory)
            : result.guessHistory.slice(-40)
          : [];
        (puzzleData.home_lineup || []).concat(puzzleData.away_lineup || []).forEach((p) => {
          if (p.is_hidden) foundPlayerIds.add(p.player_id);
        });
        renderPitchBoards();

        const guessPanel = document.getElementById('fa-guess-panel');
        if (guessPanel) guessPanel.classList.add('hidden');
        const giveUpBtn = document.getElementById('give-up-btn');
        if (giveUpBtn) giveUpBtn.classList.add('hidden');

        const score = result.score !== undefined ? result.score : foundPlayerIds.size;
        const maxScore = result.maxScore || puzzleData.total_missing || 6;
        const isFullWin = Boolean(result.won);
        const isPartial =
          !isFullWin && (result.outcome === 'partial' || score >= Math.ceil(maxScore / 2));
        const outcome = isFullWin ? 'win' : isPartial ? 'partial' : 'loss';

        const banner = document.getElementById('game-over-banner');
        if (banner) banner.classList.remove('hidden');
        const headline = document.getElementById('game-over-headline');
        if (headline) {
          const hasI18n = typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function';
          headline.textContent = isFullWin
            ? hasI18n
              ? FootyI18n.t('outcome_lineups_completed')
              : 'LINEUPS COMPLETED!'
            : isPartial
              ? hasI18n
                ? FootyI18n.t('outcome_solid_effort')
                : 'SOLID EFFORT!'
              : hasI18n
                ? FootyI18n.t('outcome_match_completed')
                : 'MATCH COMPLETED';
        }

        revealAllUnsolved();
        showResultModal(isFullWin, outcome, isRestore, score, false);
      },
    });

    // Initialize UI on DOM Ready
    FootyEngineKit.onReady(() => {
      initFootyUI();
      renderMatchHeader();
      renderPitchBoards();
      persistence.hydrate();
    });

    function initFootyUI() {
      const ui = FootyEngineKit.createStandardUI({
        gameId: GAME_ID,
        wrongGuesses: true,
        lives: {
          initial: INITIAL_LIVES,
          isGameOver: () => gameOver,
          onDead: () => endGame(false, false),
        },
        modal: {
          extraInfoId: 'modal-extra',
          closeOnBackdrop: true,
        },
        dayNavigation: {
          gameId: GAME_ID,
          puzzleNum,
          dayOffset,
          maxBackDays,
          isBackInTime,
        },
      });
      livesCtrl = ui.livesCtrl;
      wrongGuessesCtrl = ui.wrongGuesses;
      storage = ui.storage;
      modal = ui.modal;

      // Autocomplete Dropdown (seed hidden starters with real player_id & metadata for offline resilience)
      const playersData =
        typeof ALL_PLAYERS !== 'undefined' && Array.isArray(ALL_PLAYERS) ? [...ALL_PLAYERS] : [];
      if (typeof puzzleData !== 'undefined' && puzzleData) {
        const seenIds = new Set(
          playersData.filter((p) => p && p.player_id != null).map((p) => String(p.player_id))
        );
        const seenLocal = new Set(playersData.map((p) => normStr(p.Name || p.name || '')));
        const addStarterFallback = (sp, requireHidden) => {
          if (!sp) return;
          const isStr = typeof sp === 'string';
          if (requireHidden && (isStr || !sp.is_hidden)) return;
          const name = isStr
            ? sp.trim()
            : sp.player_name || sp.autocomplete_name || sp.name || sp.Name;
          if (!name) return;
          const pid = !isStr && sp.player_id != null ? sp.player_id : null;
          if (pid != null && seenIds.has(String(pid))) return;
          const n = normStr(name);
          if (pid == null && n && seenLocal.has(n)) return;
          if (pid != null) seenIds.add(String(pid));
          if (n) seenLocal.add(n);
          const rawMv = !isStr ? (sp.market_value ?? sp.MarketValue) : null;
          const parsedMv = rawMv != null && rawMv !== '' ? Number(rawMv) : NaN;
          const entry = {
            Name: name,
            Nationality: (!isStr && (sp.nationality || sp.Nationality)) || '',
            Position: (!isStr && (sp.position || sp.Position)) || '',
            MarketValue: Number.isFinite(parsedMv) && parsedMv > 0 ? parsedMv : null,
          };
          if (pid != null) entry.player_id = pid;
          playersData.push(entry);
        };
        if (Array.isArray(puzzleData.home_lineup))
          puzzleData.home_lineup.forEach((sp) => addStarterFallback(sp, true));
        if (Array.isArray(puzzleData.away_lineup))
          puzzleData.away_lineup.forEach((sp) => addStarterFallback(sp, true));
        if (Array.isArray(puzzleData.home_hidden_players))
          puzzleData.home_hidden_players.forEach((sp) => addStarterFallback(sp, false));
        if (Array.isArray(puzzleData.away_hidden_players))
          puzzleData.away_hidden_players.forEach((sp) => addStarterFallback(sp, false));
      }
      dropdown = new FootyUI.FootyDropdown({
        catalogType: 'players',
        inputId: 'guess-input',
        listId: 'autocomplete-list',
        data: playersData,
        labelFn: (p) => p.Name || p.name || '',
        maxResults: 8,
        isUsedFn: (p) => {
          if (!p) return false;
          if (
            wrongGuessesCtrl &&
            typeof wrongGuessesCtrl.has === 'function' &&
            wrongGuessesCtrl.has(p)
          )
            return true;
          if (Array.from(wrongGuessesSet).some((w) => FootyUI.isPlayerMatch(w, p))) return true;
          const starters = puzzleData
            ? (puzzleData.home_lineup || []).concat(puzzleData.away_lineup || [])
            : [];
          return starters.some((s) => {
            if (!s || (s.is_hidden && !foundPlayerIds.has(s.player_id))) return false;
            if (p.player_id != null && s.player_id != null) {
              return FootyUI.isPlayerMatch(p, s);
            }
            return FootyUI.isPlayerMatch(p, s.autocomplete_name || s.player_name);
          });
        },
      });

      // Submit Guess
      document.getElementById('submit-btn').addEventListener('click', () => handleGuessSubmit());
      document.getElementById('guess-input').addEventListener('input', () => {
        document.getElementById('error-message')?.classList.add('hidden');
      });
      FootyEngineKit.bindGuessEnter({
        mode: 'select-or-submit',
        dropdown: () => dropdown,
        onSubmit: () => handleGuessSubmit(),
      });

      // Reopen modal button
      document.getElementById('reopen-modal-btn')?.addEventListener('click', () => {
        const stored = storage.getPuzzleResult(puzzleNum, isBackInTime);
        const score =
          stored && typeof stored.score === 'number' ? stored.score : foundPlayerIds.size;
        const maxScore = (stored && stored.maxScore) || puzzleData.total_missing || 6;
        const won = stored ? Boolean(stored.won) : score >= maxScore;
        const isPartial =
          !won && ((stored && stored.outcome === 'partial') || score >= Math.ceil(maxScore / 2));
        const outcome = won ? 'win' : isPartial ? 'partial' : 'loss';
        showResultModal(won, outcome, true, score, lastGameWasSurrender);
      });

      // Give Up Button
      FootyEngineKit.bindGiveUpButton({
        isGameOver: () => gameOver,
        messageKey: 'top10_give_up_msg',
        onConfirm: () => {
          if (typeof FootyUI.trackGiveUp === 'function') {
            FootyUI.trackGiveUp({
              step: 1,
              score: foundPlayerIds.size,
              maxScore: puzzleData.total_missing || 6,
              lives: livesCtrl.get(),
              target: puzzleData.clash_name || '',
            });
          }
          endGame(false, true);
        },
      });

      // Pass & Play Trigger & Deep Link
      FootyEngineKit.bindPassAndPlay(() => pnpAdapter);

      // Keyboard shortcut 'h' triggers focused or next available slot hint button
      FootyUI?.FootyShortcuts?.registerModeShortcuts?.({
        onHint: () => {
          if (gameOver) return false;
          const active = document.activeElement;
          if (
            active &&
            active.classList?.contains('slot-hint-btn') &&
            !active.disabled &&
            !active.classList.contains('hidden')
          ) {
            active.click();
            return true;
          }
          const nextBtn = Array.from(
            document.querySelectorAll('#lineup-boards-container .slot-hint-btn')
          ).find((btn) => !btn.disabled && !btn.classList.contains('hidden'));
          if (!nextBtn) return false;
          nextBtn.click();
          return true;
        },
      });

      // Suggestions Component
      if (typeof FootyUI.renderGameSuggestions === 'function') {
        FootyUI.renderGameSuggestions('fa-game-suggestions', GAME_ID);
      }
    }

    function tagSlot(slotId, owner) {
      if (slotId == null || !owner) return;
      slotOwners.set(String(slotId), owner);
      const slotEl = document.querySelector(`[data-player-id="${slotId}"]`);
      if (!slotEl) return;
      FootyEngineKit.applySlotOwnerClass?.(slotEl, owner);
      const existing = slotEl.querySelector('.fa-pnp-owner-badge');
      if (existing) existing.remove();
      if (window.FootyPassAndPlay?.createOwnerBadgeElement) {
        const wrap = document.createElement('div');
        wrap.className = 'mt-0.5 flex justify-center';
        wrap.appendChild(window.FootyPassAndPlay.createOwnerBadgeElement(owner));
        slotEl.appendChild(wrap);
      }
    }

    function resetBoardForMatch(newData, meta) {
      if (newData && typeof newData === 'object') {
        puzzleData = newData;
        if (meta?.puzzleNum != null) puzzleNum = meta.puzzleNum;
      } else if (meta?.restoreInitial) {
        puzzleData = initialPuzzleData;
        puzzleNum = initialPuzzleNum;
      }
      foundPlayerIds = new Set();
      wrongGuessesSet = new Set();
      revealedHints = new Set();
      slotOwners = new Map();
      guessHistory = [];
      newlySolvedPlayerId = null;
      newlyRevealedHintPlayerId = null;
      gameOver = false;
      lastGameWasSurrender = false;
      if (wrongGuessesCtrl && typeof wrongGuessesCtrl.clear === 'function') {
        wrongGuessesCtrl.clear();
      }
      if (livesCtrl) livesCtrl.set(INITIAL_LIVES);
      const guessPanel = document.getElementById('fa-guess-panel');
      if (guessPanel) {
        guessPanel.classList.remove('hidden');
        guessPanel.style.display = '';
      }
      const giveUpBtn = document.getElementById('give-up-btn');
      if (giveUpBtn) giveUpBtn.classList.remove('hidden');
      const banner = document.getElementById('game-over-banner');
      if (banner) banner.classList.add('hidden');
      renderMatchHeader();
      renderPitchBoards();
    }

    function exitToSolo() {
      puzzleData = initialPuzzleData;
      puzzleNum = initialPuzzleNum;
      resetBoardForMatch();
      const played = persistence.checkPlayed();
      if (!played) {
        persistence.restore();
      }
    }

    function revealAllRemaining() {
      gameOver = true;
      const guessPanel = document.getElementById('fa-guess-panel');
      if (guessPanel) guessPanel.classList.add('hidden');
      const giveUpBtn = document.getElementById('give-up-btn');
      if (giveUpBtn) giveUpBtn.classList.add('hidden');
      const banner = document.getElementById('game-over-banner');
      if (banner) banner.classList.add('hidden');
      const input = document.getElementById('guess-input');
      if (input) input.blur();
      revealAllUnsolved();
    }

    const pnpAdapter = {
      gameId: GAME_ID,
      accentColor: '#a3e635',
      initialLives: INITIAL_LIVES,
      anchorSelector: '#fa-guess-panel',
      getPuzzleNum: () => puzzleNum,
      getMaxBackDays: () => maxBackDays,
      resetBoardForMatch,
      exitToSolo,
      tagSlot,
      revealAllRemaining,
    };

    function renderMatchHeader() {
      // Puzzle badge
      const badgeEl = document.getElementById('puzzle-badge');
      if (badgeEl) {
        badgeEl.textContent = isBackInTime
          ? tr('eng_puzzle_past', `PUZZLE #${puzzleNum} — PAST`, { num: puzzleNum })
          : `PUZZLE #${puzzleNum}`;
      }

      // Competition & Match info
      const compLabel = document.getElementById('competition-label');
      if (compLabel) {
        const formattedComp =
          typeof FootyUI !== 'undefined' && FootyUI.formatCompetition
            ? FootyUI.formatCompetition(puzzleData.competition_name)
            : puzzleData.competition_name || '';
        compLabel.textContent = (formattedComp || 'Historic Match').toUpperCase();
      }

      const roundBadge = document.getElementById('match-round-badge');
      if (roundBadge) {
        const rawRound = puzzleData.round || puzzleData.season || 'Classic';
        const localizedRound =
          typeof FootyI18n !== 'undefined' && FootyI18n.translateMatchRound
            ? FootyI18n.translateMatchRound(rawRound)
            : rawRound;
        roundBadge.textContent = localizedRound.toUpperCase();
      }

      const matchDate = document.getElementById('match-date');
      if (matchDate) {
        const dateLang =
          typeof FootyI18n !== 'undefined' && typeof FootyI18n.getLang === 'function'
            ? FootyI18n.getLang()
            : 'en';
        matchDate.textContent =
          typeof FootyUI !== 'undefined' && FootyUI.formatMatchDate
            ? FootyUI.formatMatchDate(puzzleData.date || '', dateLang)
            : puzzleData.date || '';
      }

      const matchStadium = document.getElementById('match-stadium');
      if (matchStadium) matchStadium.textContent = puzzleData.stadium || '';

      // Club 1 details
      const homeName = document.getElementById('home-club-name');
      if (homeName) homeName.textContent = puzzleData.home_club_name || 'Club 1';

      const homeCrest = document.getElementById('home-club-crest');
      if (homeCrest) {
        homeCrest.src = resolveAssetUrl(puzzleData.home_club_crest);
        homeCrest.onerror = function () {
          this.onerror = null;
          this.src = resolveAssetUrl('assets/badges/mystery_origin.png');
        };
      }

      const homeScore = document.getElementById('home-score');
      if (homeScore) homeScore.textContent = puzzleData.home_club_score ?? 0;

      const homeForm = document.getElementById('home-formation-badge');
      if (homeForm) {
        const rawHomeForm = puzzleData.home_club_formation || '4-3-3';
        homeForm.textContent =
          typeof FootyI18n !== 'undefined' && FootyI18n.translateFormation
            ? FootyI18n.translateFormation(rawHomeForm)
            : rawHomeForm;
      }

      // Club 2 details
      const awayName = document.getElementById('away-club-name');
      if (awayName) awayName.textContent = puzzleData.away_club_name || 'Club 2';

      const awayCrest = document.getElementById('away-club-crest');
      if (awayCrest) {
        awayCrest.src = resolveAssetUrl(puzzleData.away_club_crest);
        awayCrest.onerror = function () {
          this.onerror = null;
          this.src = resolveAssetUrl('assets/badges/mystery_origin.png');
        };
      }

      const awayScore = document.getElementById('away-score');
      if (awayScore) awayScore.textContent = puzzleData.away_club_score ?? 0;

      const awayForm = document.getElementById('away-formation-badge');
      if (awayForm) {
        const rawAwayForm = puzzleData.away_club_formation || '4-3-3';
        awayForm.textContent =
          typeof FootyI18n !== 'undefined' && FootyI18n.translateFormation
            ? FootyI18n.translateFormation(rawAwayForm)
            : rawAwayForm;
      }

      // Boards Headers
      const homeBoardTitle = document.getElementById('home-board-title');
      if (homeBoardTitle) homeBoardTitle.textContent = puzzleData.home_club_name || 'Club 1';
      const homeBoardCrest = document.getElementById('home-board-crest');
      if (homeBoardCrest) {
        homeBoardCrest.src = resolveAssetUrl(puzzleData.home_club_crest);
        homeBoardCrest.onerror = function () {
          this.onerror = null;
          this.src = resolveAssetUrl('assets/badges/mystery_origin.png');
        };
      }

      const awayBoardTitle = document.getElementById('away-board-title');
      if (awayBoardTitle) awayBoardTitle.textContent = puzzleData.away_club_name || 'Club 2';
      const awayBoardCrest = document.getElementById('away-board-crest');
      if (awayBoardCrest) {
        awayBoardCrest.src = resolveAssetUrl(puzzleData.away_club_crest);
        awayBoardCrest.onerror = function () {
          this.onerror = null;
          this.src = resolveAssetUrl('assets/badges/mystery_origin.png');
        };
      }
    }

    function organizeIntoLines(lineup, formation) {
      // Group 11 starters into authentic tactical lines based on the match's exact formation
      const form = (formation || '').toLowerCase();

      function getTacticalDepth(pos) {
        const p = (pos || '').toLowerCase();
        if (p.includes('goalkeeper')) return 0;
        if (p.includes('back')) return 1;

        if (form.includes('3-4-2-1')) {
          if (p.includes('attacking midfield') || p.includes('second striker')) return 3;
          if (p.includes('forward') || p.includes('winger') || p.includes('striker')) return 4;
          return 2; // Midfield 4
        }

        if (form.includes('4-2-3-1')) {
          if (p.includes('defensive') || (p.includes('central') && !p.includes('attacking')))
            return 2;
          if (
            p.includes('attacking') ||
            p.includes('winger') ||
            p.includes('left midfield') ||
            p.includes('right midfield')
          )
            return 3;
          if (p.includes('forward') || p.includes('striker')) return 4;
          return 2;
        }

        if (form.includes('4-3-1-2')) {
          if (p.includes('attacking')) return 3;
          if (p.includes('forward') || p.includes('striker')) return 4;
          return 2;
        }

        if (form.includes('4-3-3') && form.includes('attacking')) {
          if (p.includes('defensive') || p.includes('central')) return 2;
          if (p.includes('attacking')) return 3;
          if (p.includes('forward') || p.includes('winger') || p.includes('striker')) return 4;
          return 2;
        }

        if (form.includes('4-3-3') && form.includes('defending')) {
          if (p.includes('defensive')) return 2;
          if (p.includes('central') || p.includes('attacking')) return 3;
          if (p.includes('forward') || p.includes('winger') || p.includes('striker')) return 4;
          return 2;
        }

        if (form.includes('4-1-4-1')) {
          if (p.includes('defensive')) return 2;
          if (p.includes('forward') || p.includes('striker') || p.includes('winger')) return 4;
          return 3;
        }

        if (form.includes('4-4-2') && form.includes('diamond')) {
          if (p.includes('defensive')) return 2;
          if (p.includes('central') || p.includes('left midfield') || p.includes('right midfield'))
            return 3;
          if (p.includes('attacking')) return 4;
          if (p.includes('forward') || p.includes('striker')) return 5;
          return 3;
        }

        // General fallback
        if (p.includes('defensive')) return 2;
        if (p.includes('attacking')) return 3;
        if (p.includes('midfield')) return 2;
        if (p.includes('winger') || p.includes('forward') || p.includes('striker')) return 4;
        return 1;
      }

      function getHorizontalWeight(pos) {
        const p = (pos || '').toLowerCase();
        if (p.includes('left-back') || p.includes('left winger') || p.includes('left midfield'))
          return -10;
        if (p.includes('left')) return -5;
        if (p.includes('right-back') || p.includes('right winger') || p.includes('right midfield'))
          return 10;
        if (p.includes('right')) return 5;
        return 0; // Central
      }

      // Group players into rows by tactical depth
      const rowMap = new Map();
      lineup.forEach((p) => {
        const depth = getTacticalDepth(p.position || p.zone);
        if (!rowMap.has(depth)) rowMap.set(depth, []);
        rowMap.get(depth).push(p);
      });

      // Sort rows in ascending depth (0: GK, 1: DEF, 2: MID, 3: AM, 4: FWD, etc.)
      const sortedDepths = Array.from(rowMap.keys()).sort((a, b) => a - b);
      const rows = [];

      sortedDepths.forEach((d) => {
        let players = rowMap.get(d);
        // Sort horizontally from Left to Right
        players.sort((a, b) => getHorizontalWeight(a.position) - getHorizontalWeight(b.position));

        // If any row exceeds 4 players, split it into balanced sub-rows
        if (players.length > 4) {
          const mid = Math.ceil(players.length / 2);
          rows.push({ name: `ROW_${d}_A`, players: players.slice(0, mid) });
          rows.push({ name: `ROW_${d}_B`, players: players.slice(mid) });
        } else {
          rows.push({ name: `ROW_${d}`, players: players });
        }
      });

      return rows;
    }

    function renderPitchBoards() {
      renderTeamPitch(
        'home',
        puzzleData.home_lineup || [],
        'home-pitch-board',
        puzzleData.home_club_formation
      );
      renderTeamPitch(
        'away',
        puzzleData.away_lineup || [],
        'away-pitch-board',
        puzzleData.away_club_formation
      );
      updateCounters();
    }

    function renderTeamPitch(teamSide, lineup, boardId, formation) {
      const board = document.getElementById(boardId);
      if (!board) return;
      board.innerHTML = '';

      const lines = organizeIntoLines(lineup, formation);
      let slotIndex = 0;

      lines.forEach((line) => {
        if (line.players.length === 0) return;
        const rowEl = document.createElement('div');
        rowEl.className = 'flex items-stretch justify-around gap-1 sm:gap-2 my-1';

        line.players.forEach((p) => {
          slotIndex += 1;
          const slotEl = createPlayerSlotElement(teamSide, p, slotIndex);
          rowEl.appendChild(slotEl);
        });

        board.appendChild(rowEl);
      });
    }

    function createPlayerSlotElement(teamSide, p, slotIndex) {
      const isFound = foundPlayerIds.has(p.player_id);
      const isMissing = p.is_hidden && !isFound;
      const isHintRevealed = revealedHints.has(p.player_id);
      const isNewlySolved = p.player_id === newlySolvedPlayerId;
      const slotId = `slot-${teamSide}-${p.player_id}`;
      const displayZone =
        typeof FootyI18n !== 'undefined' && FootyI18n.translateZone
          ? FootyI18n.translateZone(p.zone)
          : p.zone || '';
      const displayPosition = p.position
        ? typeof FootyI18n !== 'undefined' && FootyI18n.translatePosition
          ? FootyI18n.translatePosition(p.position)
          : p.position
        : displayZone;
      const displayNationality =
        typeof FootyI18n !== 'undefined' && FootyI18n.translateNationality
          ? FootyI18n.translateNationality(p.nationality || '')
          : p.nationality || '';

      const card = document.createElement('div');
      card.id = slotId;
      card.dataset.playerId = p.player_id;
      card.dataset.team = teamSide;
      card.dataset.zone = p.zone;

      if (isMissing) {
        // Missing Player: Displayed in BLANK with position in formation
        card.className =
          'flex-1 min-w-0 max-w-[130px] rounded-lg sm:rounded-xl p-1 sm:p-2 text-center transition-all slot-blank-card flex flex-col justify-between';
        const teamName =
          (teamSide === 'home' ? puzzleData.home_club_name : puzzleData.away_club_name) ||
          (teamSide === 'home' ? 'Club 1' : 'Club 2');
        const hasJerseyNum =
          p.number !== undefined && p.number !== null && String(p.number).trim() !== '';
        const rawHintAria =
          typeof FootyI18n !== 'undefined'
            ? hasJerseyNum
              ? FootyI18n.t('starter_hint_aria', {
                  team: teamName,
                  zone: displayZone,
                  num: p.number,
                })
              : FootyI18n.t('starter_hint_aria_no_num', {
                  team: teamName,
                  zone: displayZone,
                  index: slotIndex || 1,
                })
            : hasJerseyNum
              ? tr('lu_hint_aria_num', `Hint for ${teamName} ${displayZone} #${p.number}`, {
                  team: teamName,
                  zone: displayZone,
                  num: p.number,
                })
              : tr(
                  'lu_hint_aria_slot',
                  `Hint for ${teamName} ${displayZone} starter ${slotIndex || 1}`,
                  { team: teamName, zone: displayZone, num: slotIndex || 1 }
                );
        const escapedHintAria =
          typeof FootyI18n !== 'undefined' && FootyI18n.escapeAttr
            ? FootyI18n.escapeAttr(rawHintAria)
            : String(rawHintAria).replace(/&/g, '&amp;').replace(/"/g, '&quot;');

        const isNewlyRevealedHint = p.player_id === newlyRevealedHintPlayerId;
        const hintContent = isHintRevealed
          ? `
            <div class="my-0.5 space-y-0.5${isNewlyRevealedHint ? ' fa-reveal-slot' : ''} min-h-[26px] sm:min-h-[30px] flex flex-col justify-center">
                <span class="text-[9px] sm:text-[11px] font-mono text-accent font-bold block fa-wrap-text">
                    ${displayPosition}
                </span>
                <span class="text-[8px] sm:text-[10px] font-mono text-on-background block fa-wrap-text">
                    ${p.flag || ''} ${displayNationality}
                </span>
            </div>
        `
          : `
            <div class="flex flex-col items-center justify-center my-1 w-full">
                <button type="button" class="slot-hint-btn w-full rounded-full bg-accent/15 border border-accent/40 text-accent text-[10px] sm:text-[11px] font-mono font-bold tracking-wide hover:bg-accent/25 transition-all flex items-center justify-center gap-1 cursor-pointer" onclick="window.revealSlotHint(${typeof p.player_id === 'number' ? p.player_id : `'${String(p.player_id).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`})" title="${tr('lu_hint_title', 'Reveal nationality & detailed position hint')}" aria-label="${escapedHintAria}">
                    <svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/></svg>
                    <span>${tr('eng_hint_btn', 'HINT')}</span>
                </button>
            </div>
        `;

        card.innerHTML = `
            <div class="flex items-center justify-between text-[8px] sm:text-[10px] font-mono text-on-surface-variant mb-0.5">
                <span class="bg-surface-container-high px-1 py-0.2 rounded text-accent font-bold">${displayZone}</span>
                ${p.number ? `<span class="fa-locked-text">#${p.number}</span>` : ''}
            </div>
            ${hintContent}
            <div class="text-[8px] font-mono text-transparent select-none leading-none">&nbsp;</div>
        `;
      } else {
        const pnpOwner = isFound ? slotOwners.get(String(p.player_id)) || null : null;
        // Revealed or Solved Starter: Name displayed clearly with 2-line wrapping
        card.className = `flex-1 min-w-0 max-w-[130px] rounded-lg sm:rounded-xl p-1 sm:p-2 text-center transition-all flex flex-col justify-between ${
          isFound
            ? isNewlySolved
              ? 'bg-correct/15 border-2 border-correct/80 slot-revealed-glow fa-reveal-slot fa-reveal-glow'
              : 'bg-correct/15 border-2 border-correct/80 slot-revealed-glow'
            : 'bg-surface-container-high border border-white/10'
        }`;
        FootyEngineKit.applySlotOwnerClass?.(card, pnpOwner);

        const solvedOutcomeBadge =
          isFound && pnpOwner && window.FootyPassAndPlay?.renderOwnerBadgeHtml
            ? `<div class="mt-0.5 flex justify-center">${window.FootyPassAndPlay.renderOwnerBadgeHtml(pnpOwner)}</div>`
            : isFound && FootyUI.renderOutcomeBadge
              ? `<div class="mt-0.5 flex justify-center">${FootyUI.renderOutcomeBadge('solved', { compact: true })}</div>`
              : '';

        const starterNameHtml =
          (isFound || gameOver) &&
          typeof FootyUI !== 'undefined' &&
          typeof FootyUI.renderPlayerProfileLink === 'function'
            ? FootyUI.renderPlayerProfileLink(p.player_name, p.player_id)
            : p.player_name;

        card.innerHTML = `
            <div class="flex items-center justify-between text-[8px] sm:text-[10px] font-mono text-on-surface-variant mb-0.5">
                <span class="px-1 py-0.2 rounded ${isFound ? 'bg-correct/20 text-correct font-bold' : 'bg-white/5 text-on-surface-variant'}">${displayZone}</span>
                <div class="flex items-center gap-1">
                    ${p.team_captain ? '<span class="text-amber-800 dark:text-amber-300 font-bold text-[8px] sm:text-[9px] bg-amber-500/15 dark:bg-amber-400/15 px-0.5 rounded">(C)</span>' : ''}
                    ${p.number ? `<span class="text-on-surface-variant">#${p.number}</span>` : ''}
                </div>
            </div>
            <div class="my-0.5 min-h-[26px] sm:min-h-[30px] flex items-center justify-center">
                <span class="text-[9px] sm:text-xs md:text-sm font-title font-bold text-white block fa-wrap-text leading-tight text-center" title="${p.player_name}">
                    ${starterNameHtml}
                </span>
            </div>
            <div class="text-[8px] sm:text-[10px] font-mono text-on-surface-variant fa-wrap-text">
                ${p.flag || ''} ${displayNationality}
            </div>
            ${solvedOutcomeBadge}
        `;
      }

      return card;
    }

    window.revealSlotHint = function (playerId) {
      if (gameOver) return;
      if (FootyEngineKit.isPassAndPlayActive()) {
        const hintRes = FootyEngineKit.consumePassAndPlayHint();
        if (!hintRes || !hintRes.allowed) return;
      }
      revealedHints.add(playerId);
      const allStarters = (puzzleData.home_lineup || []).concat(puzzleData.away_lineup || []);
      const hiddenStarters = allStarters.filter((x) => x.is_hidden);
      const p = allStarters.find((x) => x.player_id === playerId);
      const slotIdx = hiddenStarters.findIndex((x) => x.player_id === playerId);
      const rawHintText = p
        ? [p.nationality || '', p.position || p.zone || ''].filter(Boolean).join(' · ')
        : '';
      if (!FootyEngineKit.isPassAndPlayActive()) {
        recordTimelineStep({
          action: 'hint',
          outcome: 'revealed',
          label: tr('lu_starter_hint_step', `Starter #${slotIdx >= 0 ? slotIdx + 1 : 1} hint`, {
            num: slotIdx >= 0 ? slotIdx + 1 : 1,
          }),
          context: rawHintText || tr('eng_hint_revealed', 'Hint revealed'),
          livesLeft: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
          clueNum: slotIdx >= 0 ? slotIdx + 1 : 1,
          totalClues: puzzleData.total_missing || 6,
        });
      }
      if (typeof FootyUI.trackHint === 'function') {
        FootyUI.trackHint({
          hintType: 'slot_hint',
          hintText: rawHintText,
          step: slotIdx >= 0 ? slotIdx + 1 : 1,
          score: foundPlayerIds.size,
          maxScore: puzzleData.total_missing || 6,
          lives: livesCtrl ? livesCtrl.get() : 0,
          target: (p && p.player_name) || puzzleData.clash_name || '',
        });
      }
      const triggerEl =
        document.activeElement &&
        document.activeElement.classList &&
        document.activeElement.classList.contains('slot-hint-btn')
          ? document.activeElement
          : null;
      newlyRevealedHintPlayerId = playerId;
      try {
        if (
          typeof FootyUI !== 'undefined' &&
          typeof FootyUI.preserveFocusOnRemoval === 'function'
        ) {
          FootyUI.preserveFocusOnRemoval(
            triggerEl,
            () => {
              renderPitchBoards();
            },
            {
              container: '#lineup-boards-container',
              itemSelector: '.slot-hint-btn',
              fallbackSelectors: ['#guess-input'],
            }
          );
        } else {
          renderPitchBoards();
        }
      } finally {
        newlyRevealedHintPlayerId = null;
      }
      if (p) {
        const hintLabel = tr('eng_hint_label', 'Hint');
        const hintNat =
          typeof FootyI18n !== 'undefined' && FootyI18n.translateNationality
            ? FootyI18n.translateNationality(p.nationality || '')
            : p.nationality || '';
        const hintPos = p.position
          ? typeof FootyI18n !== 'undefined' && FootyI18n.translatePosition
            ? FootyI18n.translatePosition(p.position)
            : p.position
          : typeof FootyI18n !== 'undefined' && FootyI18n.translateZone
            ? FootyI18n.translateZone(p.zone)
            : p.zone || '';
        FootyUI.toast(`💡 ${hintLabel}: ${p.flag || ''} ${hintNat} · ${hintPos}`, 'info');
      }
      persistence.save();
    };

    async function handleGuessSubmit(selectedPlayer = null) {
      if (gameOver) return;

      const input = document.getElementById('guess-input');
      const errEl = document.getElementById('error-message');
      const rawVal = input ? input.value.trim() : '';

      // Ignore empty submission without error
      if (!rawVal && !selectedPlayer) {
        return;
      }

      const playersData =
        typeof ALL_PLAYERS !== 'undefined' && Array.isArray(ALL_PLAYERS) ? ALL_PLAYERS : [];
      const normRaw = normStr(rawVal);
      let explicitSelected = null;
      const dropdownSelected =
        dropdown && typeof dropdown.getSelected === 'function' ? dropdown.getSelected() : null;

      if (selectedPlayer && typeof selectedPlayer === 'object') {
        explicitSelected = selectedPlayer;
      } else if (dropdownSelected && typeof dropdownSelected === 'object') {
        const selLabel = dropdownSelected.Name || dropdownSelected.name || '';
        if (!rawVal || normStr(selLabel) === normRaw) {
          explicitSelected = dropdownSelected;
        }
      }

      const allHomeStarters = puzzleData.home_lineup || [];
      const allAwayStarters = puzzleData.away_lineup || [];
      const allStarters = [...allHomeStarters, ...allAwayStarters];
      const toStarterTarget = (p) => {
        const primaryName = p.autocomplete_name || p.player_name || '';
        const target = { Name: primaryName };
        if (p.player_id != null) target.player_id = p.player_id;
        if (p.autocomplete_name && p.player_name && p.autocomplete_name !== p.player_name) {
          target.Aliases = [p.player_name];
        }
        return target;
      };
      const boardTargets = [];
      const secondaryTargets = [];
      if (!explicitSelected && rawVal) {
        allStarters.forEach((p) => {
          if (!p) return;
          if (p.is_hidden && !foundPlayerIds.has(p.player_id)) {
            boardTargets.push(toStarterTarget(p));
          } else {
            secondaryTargets.push(toStarterTarget(p));
          }
        });
      }

      const matchedPlayer =
        explicitSelected ||
        (await FootyUI.resolveBoardAwarePlayer({
          rawGuess: rawVal,
          selected: explicitSelected,
          targets: boardTargets,
          secondaryTargets,
          pools: [playersData],
          fallback: async () =>
            rawVal
              ? playersData.find((p) => {
                  const pNameNorm = normStr(p.Name || p.name || '');
                  if (pNameNorm && pNameNorm === normRaw) return true;
                  const aliases = Array.isArray(p.Aliases || p.aliases)
                    ? p.Aliases || p.aliases
                    : [];
                  return aliases.some((a) => normStr(a) === normRaw);
                }) ||
                (dropdown && typeof dropdown.resolveMatch === 'function'
                  ? await dropdown.resolveMatch(rawVal, { exactOnly: true })
                  : null)
              : null,
        }));

      if (!matchedPlayer) {
        FootyUI.reportCatalogError(dropdown, {
          entity: 'players',
          errorEl: errEl,
          fallbackMsg: tr(
            'eng_select_dropdown',
            'Please select a footballer from the dropdown list.'
          ),
        });
        FootyUI.shakeElement(document.getElementById('guess-input-container') || input);
        return;
      }
      if (errEl) errEl.classList.add('hidden');

      // Reset dropdown and input immediately to prevent double submissions
      if (dropdown) {
        dropdown.clearSelection();
        dropdown.reset();
      }
      if (input) input.value = '';
      const listEl = document.getElementById('autocomplete-list');
      if (listEl) listEl.classList.add('hidden');

      const guessName = matchedPlayer.Name || matchedPlayer.name || rawVal;
      const normGuess = normStr(guessName);

      const isStarterMatch = (p) => {
        if (p.player_id != null && matchedPlayer.player_id != null) {
          return FootyUI.isPlayerMatch
            ? FootyUI.isPlayerMatch(matchedPlayer, p)
            : String(p.player_id) === String(matchedPlayer.player_id);
        }
        if (FootyUI.isPlayerMatch) {
          if (FootyUI.isPlayerMatch(matchedPlayer, p.player_name)) return true;
          if (p.autocomplete_name && FootyUI.isPlayerMatch(matchedPlayer, p.autocomplete_name))
            return true;
        }
        const pNorm = normStr(p.autocomplete_name || p.player_name);
        return Boolean(pNorm && pNorm === normGuess);
      };

      const hiddenStarters = allStarters.filter((p) => p.is_hidden);

      // 1. Check if matches any missing player on Home OR Away
      const matchedMissing = allStarters.find((p) => {
        if (!p.is_hidden || foundPlayerIds.has(p.player_id)) return false;
        return isStarterMatch(p);
      });

      const pnpActive = FootyEngineKit.isPassAndPlayActive();

      if (matchedMissing) {
        // Correct guess! Flip ONLY this tile
        foundPlayerIds.add(matchedMissing.player_id);
        newlySolvedPlayerId = matchedMissing.player_id;
        const matchedSlotIdx = hiddenStarters.findIndex(
          (p) => p.player_id === matchedMissing.player_id
        );
        const totalMissing = puzzleData.total_missing || 6;
        const boardExhausted = foundPlayerIds.size >= totalMissing;
        const pnpRes = pnpActive
          ? FootyEngineKit.onGuessResult({
              isCorrect: true,
              points: 1,
              slotIds: [matchedMissing.player_id],
              guess: guessName,
              boardExhausted,
            })
          : null;
        if (pnpRes?.owner) {
          slotOwners.set(String(matchedMissing.player_id), pnpRes.owner);
        }

        if (typeof FootyUI.trackGuess === 'function') {
          FootyUI.trackGuess({
            guess: guessName,
            isCorrect: true,
            step: matchedSlotIdx >= 0 ? matchedSlotIdx + 1 : foundPlayerIds.size,
            score: foundPlayerIds.size,
            maxScore: totalMissing,
            lives: livesCtrl ? livesCtrl.get() : 0,
            target: matchedMissing.player_name || puzzleData.clash_name || '',
          });
        }
        if (!pnpActive) {
          const isHomeSlot = (puzzleData.home_lineup || []).some(
            (hp) => hp.player_id === matchedMissing.player_id
          );
          const clubLabel = isHomeSlot ? puzzleData.home_club_name : puzzleData.away_club_name;
          recordTimelineStep({
            action: 'guess',
            outcome: 'correct',
            label: matchedMissing.player_name,
            context: [clubLabel, matchedMissing.zone || matchedMissing.position]
              .filter(Boolean)
              .join(' · '),
            livesLeft: livesCtrl ? livesCtrl.get() : 0,
            clueNum: foundPlayerIds.size,
            totalClues: totalMissing,
          });
        }

        dropdown.clearSelection();
        dropdown.reset();
        if (input) input.value = '';

        // Refresh pitch boards
        renderPitchBoards();
        newlySolvedPlayerId = null;

        const remaining = totalMissing - foundPlayerIds.size;
        const msg = tr(
          'lu_spot_on',
          `⚽ Spot on! ${matchedMissing.player_name} unlocked! (${remaining} remaining)`,
          { name: matchedMissing.player_name, remaining }
        );
        FootyUI.toast(msg, 'success');

        persistence.save();

        // Check Win condition
        if (boardExhausted || pnpRes?.ended) {
          endGame(true, false);
        }
        return;
      }

      // 2. Check if already solved
      const alreadyFound = allStarters.find((p) => {
        if (!p.is_hidden || !foundPlayerIds.has(p.player_id)) return false;
        return isStarterMatch(p);
      });
      if (alreadyFound) {
        const solvedSlotIdx = hiddenStarters.findIndex(
          (p) => p.player_id === alreadyFound.player_id
        );
        if (typeof FootyUI.trackGuess === 'function') {
          FootyUI.trackGuess({
            guess: guessName,
            isCorrect: false,
            isDuplicate: true,
            step: solvedSlotIdx >= 0 ? solvedSlotIdx + 1 : 1,
            score: foundPlayerIds.size,
            maxScore: puzzleData.total_missing || 6,
            lives: livesCtrl ? livesCtrl.get() : 0,
            target: alreadyFound.player_name || puzzleData.clash_name || '',
            extraDetails: 'already_solved',
          });
        }
        FootyUI.toast(
          tr('lu_already_solved', `${alreadyFound.player_name} was already solved!`, {
            name: alreadyFound.player_name,
          }),
          'info'
        );
        dropdown.clearSelection();
        dropdown.reset();
        if (input) input.value = '';
        return;
      }

      // 3. Check if already visible in non-missing starters
      const alreadyRevealed = allStarters.find((p) => {
        if (p.is_hidden) return false;
        return isStarterMatch(p);
      });
      if (alreadyRevealed) {
        if (typeof FootyUI.trackGuess === 'function') {
          FootyUI.trackGuess({
            guess: guessName,
            isCorrect: false,
            isDuplicate: true,
            step: 1,
            score: foundPlayerIds.size,
            maxScore: puzzleData.total_missing || 6,
            lives: livesCtrl ? livesCtrl.get() : 0,
            target: alreadyRevealed.player_name || puzzleData.clash_name || '',
            extraDetails: 'already_visible',
          });
        }
        FootyUI.toast(
          tr(
            'lu_already_visible',
            `${alreadyRevealed.player_name} is already visible in the starting lineup!`,
            { name: alreadyRevealed.player_name }
          ),
          'info'
        );
        dropdown.clearSelection();
        dropdown.reset();
        if (input) input.value = '';
        return;
      }

      // 4. Check if already guessed wrong
      const alreadyWrong =
        (wrongGuessesCtrl &&
          typeof wrongGuessesCtrl.has === 'function' &&
          wrongGuessesCtrl.has(matchedPlayer)) ||
        Array.from(wrongGuessesSet).some((w) => FootyUI.isPlayerMatch(w, matchedPlayer));
      if (alreadyWrong) {
        if (typeof FootyUI.trackGuess === 'function') {
          FootyUI.trackGuess({
            guess: guessName,
            isCorrect: false,
            isDuplicate: true,
            step: 1,
            score: foundPlayerIds.size,
            maxScore: puzzleData.total_missing || 6,
            lives: livesCtrl ? livesCtrl.get() : 0,
            target: puzzleData.clash_name || '',
            extraDetails: 'already_wrong',
          });
        }
        FootyUI.toast(
          tr('lu_already_wrong', `You already guessed ${guessName}!`, {
            name: guessName,
          }),
          'info'
        );
        dropdown.clearSelection();
        dropdown.reset();
        if (input) input.value = '';
        return;
      }

      // 5. Incorrect guess: player was not in this starting XI
      const wrongEntry =
        matchedPlayer && matchedPlayer.player_id != null
          ? { name: guessName, player_id: matchedPlayer.player_id }
          : guessName;
      wrongGuessesSet.add(wrongEntry);
      wrongGuessesCtrl.add(matchedPlayer);
      FootyUI.shakeElement?.('fa-guess-panel');
      if (pnpActive) {
        const pnpRes = FootyEngineKit.onGuessResult({
          isCorrect: false,
          guess: guessName,
        });
        dropdown.clearSelection();
        dropdown.reset();
        if (input) input.value = '';
        FootyUI.showFeedback({
          isCorrect: false,
          title: tr('lu_not_starter_title', 'NOT A STARTER'),
          message: tr('lu_not_starter_msg', `${guessName} was not in this match's starting XI.`, {
            name: guessName,
          }),
          guess: guessName,
          canVar: false,
        });
        if (pnpRes?.ended) endGame(false, false);
        return;
      }
      const remainingLives = livesCtrl ? Math.max(0, livesCtrl.get() - 1) : 0;
      if (typeof FootyUI.trackGuess === 'function') {
        FootyUI.trackGuess({
          guess: guessName,
          isCorrect: false,
          step: 1,
          score: foundPlayerIds.size,
          maxScore: puzzleData.total_missing || 6,
          lives: remainingLives,
          target: puzzleData.clash_name || '',
        });
      }
      recordTimelineStep({
        action: 'guess',
        outcome: 'wrong',
        label: guessName,
        context: tr('lu_not_starter_ctx', 'Not in this match starting XI.'),
        livesLeft: remainingLives,
        clueNum: foundPlayerIds.size + 1,
        totalClues: puzzleData.total_missing || 6,
      });
      livesCtrl.lose();
      dropdown.clearSelection();
      dropdown.reset();
      if (input) input.value = '';

      FootyUI.showFeedback({
        isCorrect: false,
        title: tr('lu_not_starter_title', 'NOT A STARTER'),
        message: tr('lu_not_starter_msg', `${guessName} was not in this match's starting XI.`, {
          name: guessName,
        }),
        guess: guessName,
        canVar: false,
      });
      persistence.save();
    }

    function updateCounters() {
      const homeLineup = puzzleData.home_lineup || [];
      const awayLineup = puzzleData.away_lineup || [];

      const homeFound = homeLineup.filter(
        (p) => p.is_hidden && foundPlayerIds.has(p.player_id)
      ).length;
      const awayFound = awayLineup.filter(
        (p) => p.is_hidden && foundPlayerIds.has(p.player_id)
      ).length;
      const totalFound = foundPlayerIds.size;
      const totalMissing = puzzleData.total_missing || 6;

      const progressEl = document.getElementById('progress-counter');
      if (progressEl) progressEl.textContent = `${totalFound} / ${totalMissing}`;

      const solvedLabel = document.getElementById('solved-label');
      if (solvedLabel) solvedLabel.textContent = tr('lu_solved_label', 'SOLVED');

      const homeFoundBadge = document.getElementById('home-found-badge');
      if (homeFoundBadge)
        homeFoundBadge.textContent = tr('lu_found_badge', `${homeFound}/3 FOUND`, {
          found: homeFound,
        });

      const awayFoundBadge = document.getElementById('away-found-badge');
      if (awayFoundBadge)
        awayFoundBadge.textContent = tr('lu_found_badge', `${awayFound}/3 FOUND`, {
          found: awayFound,
        });

      const homeMissingCount = document.getElementById('home-board-missing-count');
      if (homeMissingCount)
        homeMissingCount.textContent = tr('lu_missing_count', `${3 - homeFound} MISSING`, {
          count: 3 - homeFound,
        });

      const awayMissingCount = document.getElementById('away-board-missing-count');
      if (awayMissingCount)
        awayMissingCount.textContent = tr('lu_missing_count', `${3 - awayFound} MISSING`, {
          count: 3 - awayFound,
        });
    }

    function revealAllUnsolved() {
      const allHome = puzzleData.home_lineup || [];
      const allAway = puzzleData.away_lineup || [];

      [...allHome, ...allAway].forEach((p) => {
        if (p.is_hidden && !foundPlayerIds.has(p.player_id)) {
          const slot = document.querySelector(`[data-player-id="${p.player_id}"]`);
          const missedOutcomeBadge = FootyUI.renderOutcomeBadge
            ? `<div class="mt-0.5 flex justify-center">${FootyUI.renderOutcomeBadge('missed', { compact: true })}</div>`
            : '';
          if (slot) {
            const displayZone =
              typeof FootyI18n !== 'undefined' && FootyI18n.translateZone
                ? FootyI18n.translateZone(p.zone)
                : p.zone || '';
            const displayNationality =
              typeof FootyI18n !== 'undefined' && FootyI18n.translateNationality
                ? FootyI18n.translateNationality(p.nationality || '')
                : p.nationality || '';
            const missedNameHtml =
              typeof FootyUI !== 'undefined' &&
              typeof FootyUI.renderPlayerProfileLink === 'function'
                ? FootyUI.renderPlayerProfileLink(p.player_name, p.player_id)
                : p.player_name;
            slot.className =
              'flex-1 min-w-0 max-w-[130px] rounded-lg sm:rounded-xl p-1 sm:p-2 text-center transition-all bg-error/15 border-2 border-error/70 slot-missed-glow flex flex-col justify-between';
            slot.innerHTML = `
                    <div class="flex items-center justify-between text-[8px] sm:text-[10px] font-mono text-error mb-0.5">
                        <span class="px-1 py-0.2 rounded bg-error/20 text-error font-bold">${displayZone}</span>
                        ${p.number ? `<span>#${p.number}</span>` : ''}
                    </div>
                    <div class="my-0.5 min-h-[26px] sm:min-h-[30px] flex items-center justify-center">
                        <span class="text-[9px] sm:text-xs md:text-sm font-title font-bold text-error block fa-wrap-text leading-tight" title="${p.player_name}">
                            ${missedNameHtml}
                        </span>
                    </div>
                    <div class="text-[8px] sm:text-[10px] font-mono text-error/80 fa-wrap-text">
                        ${p.flag || ''} ${displayNationality}
                    </div>
                    ${missedOutcomeBadge}
                `;
          }
        }
      });
    }

    function showResultModal(
      won,
      outcome = 'win',
      isRestore = false,
      scoreOverride = null,
      isSurrender = false
    ) {
      const score = typeof scoreOverride === 'number' ? scoreOverride : foundPlayerIds.size;
      const maxScore = puzzleData.total_missing || 6;
      const isFullWin = won || score >= maxScore;
      const isPartial = !isFullWin && (outcome === 'partial' || score >= Math.ceil(maxScore / 2));
      const canonicalOutcome = isFullWin ? 'win' : isPartial ? 'partial' : 'loss';
      const stats = storage.getStats();

      const bitLinks = FootyUI.buildBackInTimeLinks(GAME_ID, maxBackDays, storage, puzzleNum);

      const lineupsCompletedLabel =
        typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function'
          ? FootyI18n.t('outcome_lineups_completed')
          : 'LINEUPS COMPLETED!';
      const solidEffortLabel =
        typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function'
          ? FootyI18n.t('outcome_solid_effort')
          : 'SOLID EFFORT!';
      let title = isFullWin
        ? lineupsCompletedLabel
        : isPartial
          ? solidEffortLabel
          : isSurrender
            ? tr('eng_surrendered_title', 'SURRENDERED')
            : tr('top10_game_over_title', 'GAME OVER');

      let msg = isFullWin
        ? tr(
            'lu_win_msg',
            `Sensational! You identified all 6 missing starters from ${puzzleData.clash_name}!`,
            { clash: puzzleData.clash_name }
          )
        : isPartial
          ? tr(
              'lu_partial_msg',
              `Solid effort! You found ${score} of ${maxScore} missing starters in this classic encounter.`,
              { score, max: maxScore }
            )
          : tr(
              'lu_loss_msg',
              `You found ${score} of ${maxScore} missing starters from this classic encounter.`,
              { score, max: maxScore }
            );

      const homeMissing = (puzzleData.home_lineup || []).filter((p) => p.is_hidden);
      const awayMissing = (puzzleData.away_lineup || []).filter((p) => p.is_hidden);
      const homeGrid = homeMissing
        .map((p) => (foundPlayerIds.has(p.player_id) ? '🟩' : '🟥'))
        .join('');
      const awayGrid = awayMissing
        .map((p) => (foundPlayerIds.has(p.player_id) ? '🟩' : '🟥'))
        .join('');
      const customEmojiGrid = [
        `🛡️ ${puzzleData.home_club_name}: ${homeGrid}`,
        `⚔️ ${puzzleData.away_club_name}: ${awayGrid}`,
      ].join('\n');

      modal.show({
        gameId: GAME_ID,
        puzzleNum: puzzleNum,
        isRestore: isRestore,
        won: isFullWin,
        isPartial: isPartial,
        outcome: canonicalOutcome,
        title: title,
        message: msg,
        score: score,
        maxScore: maxScore,
        lives: livesCtrl ? livesCtrl.get() : 0,
        initialLives: INITIAL_LIVES,
        streak: stats.streak || 0,
        bestStreak: stats.bestStreak || 0,
        targetName: `${puzzleData.clash_name} (${puzzleData.season})`,
        extraText: `${puzzleData.clash_name} (${puzzleData.season})`,
        customEmojiGrid: customEmojiGrid,
        guessHistory: guessHistory,
        backInTimeLinks: bitLinks,
      });

      if (bitLinks.length) {
        document.getElementById('bit-wrapper')?.classList.remove('hidden');
      }
    }

    function endGame(won, isSurrender = false) {
      if (gameOver) return;
      gameOver = true;
      lastGameWasSurrender = Boolean(isSurrender);

      // Hide input panel and surrender button
      const guessPanel = document.getElementById('fa-guess-panel');
      if (guessPanel) guessPanel.classList.add('hidden');
      const giveUpBtn = document.getElementById('give-up-btn');
      if (giveUpBtn) giveUpBtn.classList.add('hidden');

      const score = foundPlayerIds.size;
      const maxScore = puzzleData.total_missing || 6;
      const isFullWin = won || score >= maxScore;
      const isPartial = !isFullWin && score >= Math.ceil(maxScore / 2);
      const finalOutcome = isFullWin ? 'win' : isPartial ? 'partial' : 'loss';

      const pnpActive = FootyEngineKit.isPassAndPlayActive();

      // Show Game Over Summary Banner (solo only)
      const banner = document.getElementById('game-over-banner');
      if (banner) banner.classList.toggle('hidden', pnpActive);
      const headline = document.getElementById('game-over-headline');
      if (!pnpActive && headline) {
        const hasI18n = typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function';
        headline.textContent = isFullWin
          ? hasI18n
            ? FootyI18n.t('outcome_lineups_completed')
            : 'LINEUPS COMPLETED!'
          : isPartial
            ? hasI18n
              ? FootyI18n.t('outcome_solid_effort')
              : 'SOLID EFFORT!'
            : hasI18n
              ? FootyI18n.t('outcome_match_completed')
              : 'MATCH COMPLETED';
      }

      // Blur input to dismiss mobile keyboard
      const input = document.getElementById('guess-input');
      if (input) input.blur();

      // Reveal unrevealed answers in red
      revealAllUnsolved();

      if (pnpActive) {
        FootyEngineKit.onMatchEnd({
          reason: isSurrender ? 'give_up' : isFullWin ? 'board_complete' : 'out_of_lives',
        });
        return;
      }

      if (!isFullWin && guessHistory.length === 0) {
        recordTimelineStep({
          action: 'reveal',
          outcome: 'revealed',
          label: puzzleData.clash_name || tr('lu_lineups_revealed', 'Lineups revealed'),
          context: tr('lu_starters_revealed', `Missing starters revealed (${score}/${maxScore}).`, {
            score,
            max: maxScore,
          }),
          livesLeft: livesCtrl ? livesCtrl.get() : 0,
          totalClues: maxScore,
        });
      }

      // Record in storage
      storage.recordResult(puzzleNum, isFullWin, score, maxScore, isBackInTime, finalOutcome, {
        guessHistory,
      });

      // Clear in-progress state
      storage.clearInProgress(puzzleNum, isBackInTime);
      const leagueScope = FootyEngineKit.getLeagueScope(GAME_ID);
      FootyEngineKit.removeStorageItem(
        `footy_v2_${GAME_ID}${leagueScope}_progress_${puzzleNum}`,
        GAME_ID
      );

      showResultModal(isFullWin, finalOutcome, false, null, Boolean(isSurrender));
    }
  }
);
