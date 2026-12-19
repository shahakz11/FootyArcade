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
    embeddedPuzzleNum:
      typeof PUZZLE_NUMBER !== 'undefined'
        ? PUZZLE_NUMBER
        : typeof DAILY_LINEMUP_GAME !== 'undefined' &&
            DAILY_LINEMUP_GAME &&
            DAILY_LINEMUP_GAME.game_day
          ? DAILY_LINEMUP_GAME.game_day
          : 1,
    embeddedPuzzleId: typeof PUZZLE_ID !== 'undefined' ? PUZZLE_ID : undefined,
    embeddedIsBackInTime: typeof IS_BACK_IN_TIME !== 'undefined' ? IS_BACK_IN_TIME : false,
    embeddedDayOffset: typeof DAY_OFFSET !== 'undefined' ? DAY_OFFSET : 0,
    maxBackDays: typeof MAX_BACK_DAYS !== 'undefined' ? MAX_BACK_DAYS : 7,
  },
  ({ gameData: puzzleData, puzzleNum, isBackInTime, dayOffset }) => {
    const maxBackDays = typeof MAX_BACK_DAYS !== 'undefined' ? MAX_BACK_DAYS : 7;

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
    let newlySolvedPlayerId = null;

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

    function isSpanish() {
      return (
        (typeof FootyI18n !== 'undefined' && FootyI18n.getLang() === 'es') ||
        (typeof window !== 'undefined' &&
          window.location &&
          window.location.pathname.includes('/es/'))
      );
    }

    function resolveAssetUrl(relPath) {
      if (!relPath) return (isSpanish() ? '../../' : '../') + 'assets/badges/mystery_origin.png';
      const clean = relPath.replace(/^(\.\.\/)+/, '').replace(/^\//, '');
      const prefix = isSpanish() ? '../../' : '../';
      return prefix + clean;
    }

    // Initialize UI on DOM Ready
    (document.readyState === 'loading'
      ? (fn) => document.addEventListener('DOMContentLoaded', fn)
      : (fn) => fn())(() => {
      initFootyUI();
      setupDayNavigation();
      renderMatchHeader();
      renderPitchBoards();
      const played = checkAlreadyPlayed();
      if (!played) {
        restoreInProgressState();
      }
    });

    function initFootyUI() {
      // Lives Controller with +1 Life button synchronization
      livesCtrl = new FootyUI.FootyLives({
        counterId: 'lives-counter',
        heartId: 'fa-heart-icon',
        initial: INITIAL_LIVES,
        onDead: () => endGame(false, false),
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

      // Wrong Guesses Controller
      wrongGuessesCtrl = new FootyUI.FootyWrongGuesses(
        'wrong-guesses-section',
        'wrong-guesses-container'
      );

      // Storage Controller
      storage = new FootyUI.FootyStorage(GAME_ID);

      // Modal Controller
      modal = new FootyUI.FootyModal({
        modalId: 'result-modal',
        iconId: 'modal-icon',
        titleId: 'modal-title',
        messageId: 'modal-message',
        scoreId: 'modal-score',
        streakId: 'modal-streak',
        extraInfoId: 'modal-extra',
        backInTimeContainerId: 'back-in-time-container',
        closeOnBackdrop: true,
      });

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
          const entry = {
            Name: name,
            Nationality: (!isStr && (sp.nationality || sp.Nationality)) || '',
            Position: (!isStr && (sp.position || sp.Position)) || '',
            MarketValue: (!isStr && Number(sp.market_value || sp.MarketValue)) || 0,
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
      document.getElementById('guess-input').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const list = document.getElementById('autocomplete-list');
          if (list && !list.classList.contains('hidden') && dropdown) {
            dropdown.selectHighlightedOrTop();
            return;
          }
          handleGuessSubmit();
        }
      });

      // +1 Life Button
      document.getElementById('add-life-btn')?.addEventListener('click', () => {
        if (!gameOver && livesCtrl) {
          livesCtrl.add();
        }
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
      document.getElementById('give-up-btn').addEventListener('click', () => {
        if (gameOver) return;
        const isEs = isSpanish();
        FootyUI.confirm({
          title: isEs ? '¿RENDIRSE?' : 'GIVE UP?',
          message: isEs
            ? '¿Seguro que quieres rendirte? Se revelarán todos los titulares que faltan.'
            : 'Are you sure you want to surrender? All missing starting players will be revealed.',
          confirmText: isEs ? 'RENDIRSE' : 'GIVE UP',
          cancelText: isEs ? 'SEGUIR JUGANDO' : 'KEEP PLAYING',
          onConfirm: () => {
            if (typeof FootyUI.trackGiveUp === 'function') {
              FootyUI.trackGiveUp({
                score: foundPlayerIds.size,
                maxScore: puzzleData.total_missing || 6,
                lives: livesCtrl.get(),
              });
            }
            endGame(false, true);
          },
        });
      });

      // Suggestions Component
      if (typeof FootyUI.renderGameSuggestions === 'function') {
        FootyUI.renderGameSuggestions('fa-game-suggestions', GAME_ID);
      }
    }

    function setupDayNavigation() {
      FootyUI.initDayNavigation({
        gameId: GAME_ID,
        puzzleNum,
        dayOffset,
        maxBackDays,
        isBackInTime,
      });
    }

    function renderMatchHeader() {
      const isEs = isSpanish();

      // Puzzle badge
      const badgeEl = document.getElementById('puzzle-badge');
      if (badgeEl) {
        badgeEl.textContent = isBackInTime
          ? isEs
            ? `PUZZLE #${puzzleNum} — ANTERIOR`
            : `PUZZLE #${puzzleNum} — PAST`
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
      if (roundBadge)
        roundBadge.textContent = (puzzleData.round || puzzleData.season || 'Classic').toUpperCase();

      const matchDate = document.getElementById('match-date');
      if (matchDate) {
        const dateLang = isEs ? 'es' : 'en';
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
      if (homeForm) homeForm.textContent = puzzleData.home_club_formation || '4-3-3';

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
      if (awayForm) awayForm.textContent = puzzleData.away_club_formation || '4-3-3';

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
      const isEs = isSpanish();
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
              ? `${isEs ? 'Pista para' : 'Hint for'} ${teamName} ${displayZone} #${p.number}`
              : `${isEs ? 'Pista para' : 'Hint for'} ${teamName} ${displayZone} ${isEs ? 'titular' : 'starter'} ${slotIndex || 1}`;
        const escapedHintAria =
          typeof FootyI18n !== 'undefined' && FootyI18n.escapeAttr
            ? FootyI18n.escapeAttr(rawHintAria)
            : String(rawHintAria).replace(/&/g, '&amp;').replace(/"/g, '&quot;');

        const hintContent = isHintRevealed
          ? `
            <div class="my-0.5 space-y-0.5 animate-slot-flip min-h-[26px] sm:min-h-[30px] flex flex-col justify-center">
                <span class="text-[9px] sm:text-[11px] font-mono text-accent font-bold block fa-wrap-text">
                    ${displayPosition}
                </span>
                <span class="text-[8px] sm:text-[10px] font-mono text-white/90 block fa-wrap-text">
                    ${p.flag || ''} ${displayNationality}
                </span>
            </div>
        `
          : `
            <div class="flex flex-col items-center justify-center my-1 w-full">
                <button type="button" class="slot-hint-btn w-full rounded-full bg-accent/15 border border-accent/40 text-accent text-[10px] sm:text-[11px] font-mono font-bold tracking-wide hover:bg-accent/25 transition-all flex items-center justify-center gap-1 cursor-pointer" onclick="window.revealSlotHint(${p.player_id})" title="${isEs ? 'Mostrar pista de nacionalidad y posición' : 'Reveal nationality & detailed position hint'}" aria-label="${escapedHintAria}">
                    <span class="material-symbols-outlined text-[13px] sm:text-sm" aria-hidden="true">lightbulb</span>
                    <span>${isEs ? 'PISTA' : 'HINT'}</span>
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
        // Revealed or Solved Starter: Name displayed clearly with 2-line wrapping
        card.className = `flex-1 min-w-0 max-w-[130px] rounded-lg sm:rounded-xl p-1 sm:p-2 text-center transition-all flex flex-col justify-between ${
          isFound
            ? isNewlySolved
              ? 'bg-correct/15 border-2 border-correct/80 slot-revealed-glow animate-slot-flip'
              : 'bg-correct/15 border-2 border-correct/80 slot-revealed-glow'
            : 'bg-surface-container-high border border-white/10'
        }`;

        const solvedOutcomeBadge =
          isFound && FootyUI.renderOutcomeBadge
            ? `<div class="mt-0.5 flex justify-center">${FootyUI.renderOutcomeBadge('solved', { compact: true })}</div>`
            : '';

        card.innerHTML = `
            <div class="flex items-center justify-between text-[8px] sm:text-[10px] font-mono text-on-surface-variant mb-0.5">
                <span class="px-1 py-0.2 rounded ${isFound ? 'bg-correct/20 text-correct font-bold' : 'bg-white/5 text-white/70'}">${displayZone}</span>
                <div class="flex items-center gap-1">
                    ${p.team_captain ? '<span class="text-amber-400 font-bold text-[8px] sm:text-[9px] bg-amber-400/20 px-0.5 rounded">(C)</span>' : ''}
                    ${p.number ? `<span class="text-white/60">#${p.number}</span>` : ''}
                </div>
            </div>
            <div class="my-0.5 min-h-[26px] sm:min-h-[30px] flex items-center justify-center">
                <span class="text-[9px] sm:text-xs md:text-sm font-title font-bold text-white block fa-wrap-text leading-tight text-center" title="${p.player_name}">
                    ${p.player_name}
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
      revealedHints.add(playerId);
      const allStarters = (puzzleData.home_lineup || []).concat(puzzleData.away_lineup || []);
      const p = allStarters.find((x) => x.player_id === playerId);
      if (typeof FootyUI.trackHint === 'function') {
        FootyUI.trackHint({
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
      if (typeof FootyUI !== 'undefined' && typeof FootyUI.preserveFocusOnRemoval === 'function') {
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
      const isEs = isSpanish();
      if (p) {
        const hintLabel = isEs ? 'Pista' : 'Hint';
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
      saveGameProgress();
    };

    async function handleGuessSubmit(selectedPlayer = null) {
      if (gameOver) return;

      const input = document.getElementById('guess-input');
      const errEl = document.getElementById('error-message');
      const rawVal = input ? input.value.trim() : '';
      const isEs = isSpanish();

      // Ignore empty submission without error
      if (!rawVal && !selectedPlayer) {
        return;
      }

      const playersData =
        typeof ALL_PLAYERS !== 'undefined' && Array.isArray(ALL_PLAYERS) ? ALL_PLAYERS : [];
      const normRaw = normStr(rawVal);
      let matchedPlayer = null;
      const dropdownSelected =
        dropdown && typeof dropdown.getSelected === 'function' ? dropdown.getSelected() : null;

      if (selectedPlayer && typeof selectedPlayer === 'object') {
        matchedPlayer = selectedPlayer;
      } else if (dropdownSelected && typeof dropdownSelected === 'object') {
        const selLabel = dropdownSelected.Name || dropdownSelected.name || '';
        if (!rawVal || normStr(selLabel) === normRaw) {
          matchedPlayer = dropdownSelected;
        }
      }

      if (!matchedPlayer && rawVal) {
        matchedPlayer =
          playersData.find((p) => {
            const pNameNorm = normStr(p.Name || p.name || '');
            if (pNameNorm && pNameNorm === normRaw) return true;
            const aliases = Array.isArray(p.Aliases || p.aliases) ? p.Aliases || p.aliases : [];
            return aliases.some((a) => normStr(a) === normRaw);
          }) ||
          (dropdown && typeof dropdown.resolveMatch === 'function'
            ? await dropdown.resolveMatch(rawVal, { exactOnly: true })
            : null);
      }

      if (!matchedPlayer) {
        const isFetchErr = Boolean(
          dropdown && typeof dropdown.hasFetchError === 'function' && dropdown.hasFetchError()
        );
        const errMsg = isFetchErr
          ? typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function'
            ? FootyI18n.t('catalog_submit_error_players')
            : isEs
              ? 'No se pudo verificar el jugador — problema de conexión. Comprueba tu conexión e inténtalo de nuevo.'
              : 'Could not verify player — connection issue. Check your connection and try again.'
          : isEs
            ? 'Por favor selecciona un futbolista de la lista desplegable.'
            : 'Please select a footballer from the dropdown list.';
        if (errEl) {
          errEl.textContent = errMsg;
          errEl.classList.remove('hidden');
        }
        if (typeof FootyUI !== 'undefined' && typeof FootyUI.announce === 'function') {
          FootyUI.announce(errMsg, 'assertive');
        }
        const guessBar = document.getElementById('guess-input-container') || input;
        if (guessBar) {
          guessBar.classList.add('animate-shake');
          setTimeout(() => guessBar.classList.remove('animate-shake'), 400);
        }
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
      const allHomeStarters = puzzleData.home_lineup || [];
      const allAwayStarters = puzzleData.away_lineup || [];
      const allStarters = [...allHomeStarters, ...allAwayStarters];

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

      // 1. Check if matches any missing player on Home OR Away
      const matchedMissing = allStarters.find((p) => {
        if (!p.is_hidden || foundPlayerIds.has(p.player_id)) return false;
        return isStarterMatch(p);
      });

      if (matchedMissing) {
        // Correct guess! Flip ONLY this tile
        foundPlayerIds.add(matchedMissing.player_id);
        newlySolvedPlayerId = matchedMissing.player_id;

        if (typeof FootyUI.trackGuess === 'function') {
          FootyUI.trackGuess({
            guess: guessName,
            isCorrect: true,
            score: foundPlayerIds.size,
            maxScore: puzzleData.total_missing || 6,
            lives: livesCtrl ? livesCtrl.get() : 0,
            target: matchedMissing.player_name || puzzleData.clash_name || '',
          });
        }

        dropdown.clearSelection();
        dropdown.reset();
        if (input) input.value = '';

        // Refresh pitch boards
        renderPitchBoards();
        newlySolvedPlayerId = null;

        const remaining = (puzzleData.total_missing || 6) - foundPlayerIds.size;
        const msg = isEs
          ? `⚽ ¡En el clavo! ¡${matchedMissing.player_name} desbloqueado! (${remaining} restantes)`
          : `⚽ Spot on! ${matchedMissing.player_name} unlocked! (${remaining} remaining)`;
        FootyUI.toast(msg, 'success');

        saveGameProgress();

        // Check Win condition
        if (foundPlayerIds.size >= (puzzleData.total_missing || 6)) {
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
        if (typeof FootyUI.trackGuess === 'function') {
          FootyUI.trackGuess({
            guess: guessName,
            isCorrect: false,
            isDuplicate: true,
            score: foundPlayerIds.size,
            maxScore: puzzleData.total_missing || 6,
            lives: livesCtrl ? livesCtrl.get() : 0,
            target: alreadyFound.player_name || puzzleData.clash_name || '',
          });
        }
        FootyUI.toast(
          isEs
            ? `¡${alreadyFound.player_name} ya fue resuelto!`
            : `${alreadyFound.player_name} was already solved!`,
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
            score: foundPlayerIds.size,
            maxScore: puzzleData.total_missing || 6,
            lives: livesCtrl ? livesCtrl.get() : 0,
            target: alreadyRevealed.player_name || puzzleData.clash_name || '',
          });
        }
        FootyUI.toast(
          isEs
            ? `¡${alreadyRevealed.player_name} ya es visible en la alineación titular!`
            : `${alreadyRevealed.player_name} is already visible in the starting lineup!`,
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
            score: foundPlayerIds.size,
            maxScore: puzzleData.total_missing || 6,
            lives: livesCtrl ? livesCtrl.get() : 0,
            target: puzzleData.clash_name || '',
          });
        }
        FootyUI.toast(
          isEs ? `¡Ya habías intentado ${guessName}!` : `You already guessed ${guessName}!`,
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
      const remainingLives = livesCtrl ? Math.max(0, livesCtrl.get() - 1) : 0;
      if (typeof FootyUI.trackGuess === 'function') {
        FootyUI.trackGuess({
          guess: guessName,
          isCorrect: false,
          score: foundPlayerIds.size,
          maxScore: puzzleData.total_missing || 6,
          lives: remainingLives,
          target: puzzleData.clash_name || '',
        });
      }
      livesCtrl.lose();
      dropdown.clearSelection();
      dropdown.reset();
      if (input) input.value = '';

      FootyUI.showFeedback({
        isCorrect: false,
        title: isEs ? 'NO FUE TITULAR' : 'NOT A STARTER',
        message: isEs
          ? `${guessName} no fue titular en este partido.`
          : `${guessName} was not in this match's starting XI.`,
        guess: guessName,
        canVar: false,
      });
      saveGameProgress();
    }

    function updateCounters() {
      const homeLineup = puzzleData.home_lineup || [];
      const awayLineup = puzzleData.away_lineup || [];
      const isEs = isSpanish();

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
      if (solvedLabel) solvedLabel.textContent = isEs ? 'ACERTADOS' : 'SOLVED';

      const homeFoundBadge = document.getElementById('home-found-badge');
      if (homeFoundBadge)
        homeFoundBadge.textContent = `${homeFound}/3 ${isEs ? 'ENCONTRADOS' : 'FOUND'}`;

      const awayFoundBadge = document.getElementById('away-found-badge');
      if (awayFoundBadge)
        awayFoundBadge.textContent = `${awayFound}/3 ${isEs ? 'ENCONTRADOS' : 'FOUND'}`;

      const homeMissingCount = document.getElementById('home-board-missing-count');
      if (homeMissingCount)
        homeMissingCount.textContent = `${3 - homeFound} ${isEs ? 'FALTAN' : 'MISSING'}`;

      const awayMissingCount = document.getElementById('away-board-missing-count');
      if (awayMissingCount)
        awayMissingCount.textContent = `${3 - awayFound} ${isEs ? 'FALTAN' : 'MISSING'}`;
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
            slot.className =
              'flex-1 min-w-0 max-w-[130px] rounded-lg sm:rounded-xl p-1 sm:p-2 text-center transition-all bg-error/15 border-2 border-error/70 slot-missed-glow flex flex-col justify-between';
            slot.innerHTML = `
                    <div class="flex items-center justify-between text-[8px] sm:text-[10px] font-mono text-error mb-0.5">
                        <span class="px-1 py-0.2 rounded bg-error/20 text-error font-bold">${displayZone}</span>
                        ${p.number ? `<span>#${p.number}</span>` : ''}
                    </div>
                    <div class="my-0.5 min-h-[26px] sm:min-h-[30px] flex items-center justify-center">
                        <span class="text-[9px] sm:text-xs md:text-sm font-title font-bold text-error block fa-wrap-text leading-tight" title="${p.player_name}">
                            ${p.player_name}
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
      const isEs = isSpanish();

      const bitLinks = isBackInTime
        ? []
        : FootyUI.buildBackInTimeLinks(GAME_ID, maxBackDays, storage, puzzleNum);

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
            ? isEs
              ? 'RENDIDO'
              : 'SURRENDERED'
            : isEs
              ? 'FIN DEL JUEGO'
              : 'GAME OVER';

      let msg = isFullWin
        ? isEs
          ? `¡Sensacional! ¡Identificaste los 6 titulares que faltaban de ${puzzleData.clash_name}!`
          : `Sensational! You identified all 6 missing starters from ${puzzleData.clash_name}!`
        : isPartial
          ? isEs
            ? `¡Buen esfuerzo! Encontraste ${score} de ${maxScore} titulares en este clásico encuentro.`
            : `Solid effort! You found ${score} of ${maxScore} missing starters in this classic encounter.`
          : isEs
            ? `Encontraste ${score} de ${maxScore} titulares de este clásico encuentro.`
            : `You found ${score} of ${maxScore} missing starters from this classic encounter.`;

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

      // Show Game Over Summary Banner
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

      // Blur input to dismiss mobile keyboard
      const input = document.getElementById('guess-input');
      if (input) input.blur();

      // Reveal unrevealed answers in red
      revealAllUnsolved();

      // Record in storage
      storage.recordResult(puzzleNum, isFullWin, score, maxScore, isBackInTime, finalOutcome);

      // Clear in-progress state
      storage.clearInProgress(puzzleNum, isBackInTime);
      try {
        const leagueScope =
          typeof window !== 'undefined' &&
          window.FootyLeagueMode &&
          typeof window.FootyLeagueMode.getStorageScope === 'function'
            ? window.FootyLeagueMode.getStorageScope(GAME_ID)
            : '';
        if (leagueScope) {
          localStorage.removeItem(`footy_v2_${GAME_ID}${leagueScope}_progress_${puzzleNum}`);
        } else {
          localStorage.removeItem(`footy_v2_${GAME_ID}_progress_${puzzleNum}`);
        }
      } catch (e) {}

      showResultModal(isFullWin, finalOutcome, false, null, Boolean(isSurrender));
    }

    function saveGameProgress() {
      if (gameOver) return;
      const state = {
        found: Array.from(foundPlayerIds),
        wrong:
          wrongGuessesCtrl && typeof wrongGuessesCtrl.getAll === 'function'
            ? wrongGuessesCtrl.getAll()
            : Array.from(wrongGuessesSet),
        hints: Array.from(revealedHints),
        lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
      };
      storage.saveInProgress(puzzleNum, state, isBackInTime);
    }

    function checkAlreadyPlayed() {
      const result = storage.getPuzzleResult(puzzleNum, isBackInTime);
      if (!result) return false;

      gameOver = true;
      (puzzleData.home_lineup || []).concat(puzzleData.away_lineup || []).forEach((p) => {
        if (p.is_hidden) foundPlayerIds.add(p.player_id);
      });
      renderPitchBoards();

      // Hide guess panel and give up button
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
      showResultModal(isFullWin, outcome, true, score, false);
      return true;
    }

    function restoreInProgressState() {
      const saved = storage.getInProgress(puzzleNum, isBackInTime);

      if (saved && typeof saved === 'object') {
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

        // If saved progress completed the match or expended lives
        if (foundPlayerIds.size >= (puzzleData.total_missing || 6)) {
          endGame(true, false);
        } else if (livesCtrl.isDead()) {
          endGame(false, false);
        }
      }
    }
  }
);
