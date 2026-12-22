/**
 * footy-top10-engine.js — Shared Top-10 Quiz Runtime Engine
 *
 * Consolidates shared game-loop state, persistence, table rendering,
 * hints, reveals, guessing, VAR review/overrides, and end-game modals
 * for Top Transfers and Top Scorers.
 */

(function (global) {
  'use strict';

  function init(config) {
    const GAME_ID = config.gameId;
    const ACCENT_HEX = config.accentHex;
    const INITIAL_LIVES = config.initialLives;
    const DATA_KEY = config.dataKey;
    const VAR_STORAGE_PREFIX = config.varStoragePrefix;
    const POOL_MV_FIELD = config.poolMarketValueField;

    const initialSoloGameData = config.getGameData();
    let activeGameData = initialSoloGameData;
    const activeAllPlayers = Array.isArray(config.allPlayers) ? config.allPlayers : [];
    const initialSoloPuzzleNum = config.puzzleNum !== undefined ? config.puzzleNum : 0;
    let puzzleNum = initialSoloPuzzleNum;
    let puzzleId =
      config.puzzleId !== undefined
        ? config.puzzleId
        : activeGameData && (activeGameData.puzzle_id || activeGameData.puzzle_num)
          ? activeGameData.puzzle_id || activeGameData.puzzle_num
          : puzzleNum;
    const isBackInTime = Boolean(config.isBackInTime);
    const maxBackDays = config.maxBackDays !== undefined ? config.maxBackDays : 7;
    const gameNote = config.gameNote || '';

    const getItems = () =>
      Array.isArray(activeGameData[DATA_KEY]) ? activeGameData[DATA_KEY] : [];
    const setItems = (arr) => {
      activeGameData[DATA_KEY] = arr;
    };
    const getPlayerId = (obj) => {
      if (obj && obj.player_id !== undefined && obj.player_id !== null) {
        const id = String(obj.player_id).trim();
        if (id !== '') return id;
      }
      return null;
    };
    const getItemKey =
      typeof config.getItemKey === 'function'
        ? config.getItemKey
        : (item, index) => {
            const pid = getPlayerId(item);
            if (pid !== null) return pid;
            if (item && item.is_var && item.player_name) {
              return `var:${FootyUI.normalizeStr(item.player_name)}`;
            }
            return `row:${index}`;
          };

    const defaultBuildPoolFallback = (gameData, basePlayers) => {
      const pool = [...basePlayers];
      const addedIds = new Set();
      const addedNames = new Set();
      pool.forEach((p) => {
        const pid = getPlayerId(p);
        if (pid !== null) addedIds.add(pid);
        if (p && p.Name) addedNames.add(p.Name.toLowerCase());
      });
      const boardItems = Array.isArray(gameData && gameData[DATA_KEY]) ? gameData[DATA_KEY] : [];
      boardItems.forEach((item) => {
        if (!item || !item.player_name) return;
        const pid = getPlayerId(item);
        const nl = item.player_name.toLowerCase();
        const mv = POOL_MV_FIELD ? parseFloat(item[POOL_MV_FIELD]) || 50000000 : 50000000;
        if (pid !== null) {
          if (!addedIds.has(pid)) {
            addedIds.add(pid);
            addedNames.add(nl);
            pool.push({
              player_id: item.player_id,
              Name: item.player_name,
              Nationality: item.nationality || '',
              Position: item.position || 'Player',
              Age: 0,
              MarketValue: mv,
            });
          }
        } else if (!addedNames.has(nl)) {
          addedNames.add(nl);
          pool.push({
            Name: item.player_name,
            Nationality: item.nationality || '',
            Position: item.position || 'Player',
            Age: 0,
            MarketValue: mv,
          });
        }
      });
      return pool;
    };

    const defaultResolveSavedKeys = (entries, targetSet, items) => {
      if (!Array.isArray(entries)) return;
      const validKeys = new Set(items.map((item, i) => getItemKey(item, i)));
      entries.forEach((entry) => {
        const rawKey = String(entry ?? '').trim();
        if (!rawKey) return;
        if (validKeys.has(rawKey)) {
          targetSet.add(rawKey);
        } else {
          // Backward compatibility: legacy saves stored player_name strings
          const matchIdx = items.findIndex((item, i) => {
            const k = getItemKey(item, i);
            return !targetSet.has(k) && FootyUI.isPlayerMatch(rawKey, item.player_name);
          });
          if (matchIdx !== -1) {
            targetSet.add(getItemKey(items[matchIdx], matchIdx));
          }
        }
      });
    };

    const defaultResolveUnsolvedBoardMatch = (raw, normRaw, items, guessed, pool) => {
      const unsolvedBoardMatch = items.find((item, idx) => {
        const k = getItemKey(item, idx);
        return (
          !guessed.has(k) &&
          (FootyUI.isPlayerMatch(item.player_name, raw) ||
            FootyUI.normalizeStr(item.player_name) === normRaw)
        );
      });
      const targetPid = getPlayerId(unsolvedBoardMatch);
      if (targetPid !== null) {
        return (
          pool.find((p) => getPlayerId(p) === targetPid) || {
            player_id: unsolvedBoardMatch.player_id,
            Name: unsolvedBoardMatch.player_name,
            Nationality: unsolvedBoardMatch.nationality || '',
          }
        );
      }
      return null;
    };

    const defaultMatchGuess = (matched, items, guessed, wrong) => {
      const matchedId = getPlayerId(matched);

      // 1. Find matching unsolved row (prefer exact player_id match first)
      let matchedIdx = -1;
      if (matchedId !== null) {
        matchedIdx = items.findIndex((item, idx) => {
          const itemKey = getItemKey(item, idx);
          if (guessed.has(itemKey)) return false;
          return getPlayerId(item) === matchedId;
        });
      }
      if (matchedIdx === -1) {
        matchedIdx = items.findIndex((item, idx) => {
          const itemKey = getItemKey(item, idx);
          if (guessed.has(itemKey)) return false;
          // If both carry distinct player_ids, FootyUI.isPlayerMatch returns false
          return FootyUI.isPlayerMatch(matched, item);
        });
      }

      // 2. Duplicate check: only block if this exact player_id (or legacy name-only entry) was already guessed
      let alreadyCorrect = false;
      if (matchedIdx === -1) {
        if (matchedId !== null && guessed.has(matchedId)) {
          alreadyCorrect = true;
        } else {
          alreadyCorrect = items.some((item, idx) => {
            const itemKey = getItemKey(item, idx);
            return guessed.has(itemKey) && FootyUI.isPlayerMatch(matched, item);
          });
        }
      }
      const alreadyWrong =
        matchedIdx === -1 &&
        !alreadyCorrect &&
        Boolean(wrong && typeof wrong.has === 'function' && wrong.has(matched));

      return {
        alreadyCorrect,
        alreadyWrong,
        matchedIndices: matchedIdx !== -1 ? [matchedIdx] : [],
      };
    };

    const matchGuessFn =
      typeof config.matchGuess === 'function' ? config.matchGuess : defaultMatchGuess;

    // ── Game State ────────────────────────────────────────────
    let score = 0;
    let gameOver = false;
    let guessedPlayers = new Set();
    let manuallyRevealed = new Set();
    let revealedHints = new Set();
    let allPlayersPool = [];
    let initialListLength = 0;

    // ── FootyUI components ────────────────────────────────────
    FootyUI.initAccentColor(ACCENT_HEX);
    const storage = new FootyUI.FootyStorage(GAME_ID);
    const wrongGuesses = new FootyUI.FootyWrongGuesses(
      'wrong-guesses-section',
      'wrong-guesses-container'
    );
    let livesCtrl, dropdown, modal, solveTimer;
    const varLifecycle =
      typeof FootyUI !== 'undefined' && typeof FootyUI.createVarLifecycleController === 'function'
        ? FootyUI.createVarLifecycleController({
            isGameOver: () => gameOver,
            getLivesCtrl: () => livesCtrl,
            onEndGame: () => endGame(false),
          })
        : null;

    function getVarSessionKey(phase) {
      const leagueScope =
        typeof window !== 'undefined' &&
        window.FootyLeagueMode &&
        typeof window.FootyLeagueMode.getStorageScope === 'function'
          ? window.FootyLeagueMode.getStorageScope(GAME_ID)
          : '';
      if (typeof config.getVarSessionKey === 'function') {
        return (
          config.getVarSessionKey(phase, {
            gameId: GAME_ID,
            varStoragePrefix: VAR_STORAGE_PREFIX,
            puzzleNum,
            puzzleId,
            activeGameData,
          }) + leagueScope
        );
      }
      const suffix = puzzleId != null && puzzleId !== '' ? puzzleId : puzzleNum;
      return `${VAR_STORAGE_PREFIX}_${GAME_ID}${leagueScope}_${suffix}`;
    }

    function checkAlreadyPlayed() {
      const result = storage.getPuzzleResult(puzzleNum, isBackInTime);
      if (!result) return;

      gameOver = true;
      score = result.score;
      document.getElementById('score-counter').textContent = score;

      // Reveal all rows
      const items = getItems();
      items.forEach((item, i) => {
        revealHint(i, true);
        const row = document.getElementById(`row-${i}`);
        const textEl = row?.querySelector('.player-name');
        const rEl = row?.querySelector('.redacted-box');
        if (textEl) {
          textEl.textContent = item.player_name;
          textEl.classList.remove('hidden');
        }
        if (rEl) rEl.classList.add('hidden');
        document.getElementById(`hint-btn-${i}`)?.style.setProperty('display', 'none');
        document.getElementById(`reveal-btn-${i}`)?.style.setProperty('display', 'none');
      });

      // Hide guess panel
      const guessPanel = document.getElementById('fa-guess-panel');
      if (guessPanel) guessPanel.style.display = 'none';

      // Show result modal
      const stats = storage.getStats();
      const bitLinks = isBackInTime
        ? []
        : FootyUI.buildBackInTimeLinks(GAME_ID, maxBackDays, storage, puzzleNum);
      const total = items.length;
      const isPartial =
        result.outcome === 'partial' || (!result.won && result.score > 0 && result.score < total);
      const outcome = result.outcome || (result.won ? 'win' : isPartial ? 'partial' : 'loss');
      const extraFields =
        typeof config.getExtraModalFields === 'function'
          ? config.getExtraModalFields(activeGameData)
          : {};

      modal.show({
        isRestore: true,
        gameId: GAME_ID,
        won: result.won,
        outcome,
        isPartial,
        title: result.won
          ? FootyI18n.tr('top10_completed_title', 'COMPLETED')
          : isPartial
            ? FootyI18n.tr('top10_solid_effort_title', 'SOLID EFFORT!')
            : FootyI18n.tr('top10_game_over_title', 'GAME OVER'),
        message: result.won
          ? FootyI18n.tr('top10_already_completed_msg', 'You have already completed this puzzle.')
          : FootyI18n.tr(
              'top10_already_played_msg',
              `You already played this puzzle. Final score: ${result.score} / ${total}.`,
              { score: result.score, total }
            ),
        score: result.score,
        maxScore: total,
        lives: livesCtrl.get(),
        initialLives: INITIAL_LIVES,
        streak: stats.streak,
        solveTimeSec: result.solveTimeSec,
        targetName: activeGameData.name,
        ...extraFields,
        backInTimeLinks: bitLinks,
      });
      solveTimer?.destroy?.();

      if (bitLinks.length) document.getElementById('bit-wrapper')?.classList.remove('hidden');
    }

    let pnpPromise = null;
    const getPnp = () => (typeof window !== 'undefined' ? window.FootyPassAndPlay : null);
    const isPnpActive = () => Boolean(getPnp()?.isActive?.());
    function loadPassAndPlay() {
      if (getPnp()) return Promise.resolve(getPnp());
      if (pnpPromise) return pnpPromise;
      const target = typeof document !== 'undefined' && (document.head || document.body);
      if (!target?.appendChild) return Promise.reject();
      const sc =
        document.currentScript?.getAttribute?.('src') ||
        document.querySelector?.('script[src*="footy-top10-engine"]')?.getAttribute?.('src') ||
        '';
      const path = (typeof window !== 'undefined' && window.location?.pathname) || '';
      const url = sc
        ? sc.replace(/footy-top10-engine(?:\.min)?\.js/, 'footy-pass-and-play.min.js')
        : `${path.includes('/es/games/') ? '../../games/' : '../games/'}footy-pass-and-play.min.js`;
      pnpPromise = new Promise((res, rej) => {
        const s = document.createElement('script');
        s.src = url;
        s.onload = () => (getPnp() ? res(getPnp()) : rej());
        s.onerror = rej;
        target.appendChild(s);
      });
      return pnpPromise;
    }

    function tagRowOwner(index, owner) {
      if (!owner) return;
      const outcomeEl = document.getElementById(`row-outcome-${index}`);
      if (outcomeEl && getPnp()?.renderOwnerBadgeHtml) {
        outcomeEl.innerHTML = getPnp().renderOwnerBadgeHtml(owner);
        outcomeEl.classList.remove('hidden');
      }
      const row = document.getElementById(`row-${index}`);
      if (row) {
        row.classList.remove('fa-pnp-slot-p1', 'fa-pnp-slot-p2');
        row.classList.add(owner.index === 0 ? 'fa-pnp-slot-p1' : 'fa-pnp-slot-p2');
      }
    }

    function resetBoardState(nextData, nextNum, nextId, nextLives) {
      if (varLifecycle) varLifecycle.clearPendingLoss();
      if (nextData) activeGameData = nextData;
      if (nextNum != null) puzzleNum = nextNum;
      if (nextId != null) puzzleId = nextId;
      score = 0;
      gameOver = false;
      guessedPlayers = new Set();
      manuallyRevealed = new Set();
      revealedHints = new Set();
      initialListLength = getItems().length;
      if (wrongGuesses && typeof wrongGuesses.restore === 'function') wrongGuesses.restore([]);
      if (livesCtrl && typeof livesCtrl.set === 'function') {
        livesCtrl.set(nextLives != null ? nextLives : INITIAL_LIVES);
      }
      allPlayersPool =
        typeof config.buildPoolFallback === 'function'
          ? config.buildPoolFallback(activeGameData, activeAllPlayers)
          : defaultBuildPoolFallback(activeGameData, activeAllPlayers);
      if (dropdown && typeof dropdown.setData === 'function') dropdown.setData(allPlayersPool);
      const scoreEl = document.getElementById('score-counter');
      if (scoreEl) scoreEl.textContent = '0';
      const targetEl = document.getElementById('target-name');
      if (targetEl) targetEl.textContent = activeGameData.name || '';
      const totalEl = document.getElementById('total-rows-counter');
      if (totalEl) totalEl.textContent = getItems().length;
      if (typeof config.applyHeaderLabels === 'function') config.applyHeaderLabels(activeGameData);
      const gp = document.getElementById('fa-guess-panel');
      if (gp) gp.style.display = '';
      renderTable();
    }

    function saveCurrentProgress() {
      if (gameOver || isPnpActive()) return;
      storage.saveInProgress(
        puzzleNum,
        {
          score: score,
          lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
          guessedPlayers: Array.from(guessedPlayers),
          manuallyRevealed: Array.from(manuallyRevealed),
          revealedHints: Array.from(revealedHints),
          wrongGuesses: wrongGuesses ? wrongGuesses.getAll() : [],
        },
        isBackInTime
      );
    }

    function restoreInProgressState() {
      const saved = storage.getInProgress(puzzleNum, isBackInTime);
      if (!saved) return;
      if (saved.elapsedSec > 0) solveTimer?.restore?.(saved.elapsedSec);

      if (typeof saved.score === 'number') {
        score = saved.score;
        const scoreEl = document.getElementById('score-counter');
        if (scoreEl) scoreEl.textContent = score;
      }
      if (typeof saved.lives === 'number' && livesCtrl) {
        livesCtrl.set(saved.lives);
      }

      const items = getItems();
      const resolveKeys =
        typeof config.resolveSavedKeys === 'function'
          ? config.resolveSavedKeys
          : defaultResolveSavedKeys;
      resolveKeys(saved.guessedPlayers, guessedPlayers, items);
      resolveKeys(saved.manuallyRevealed, manuallyRevealed, items);
      resolveKeys(saved.revealedHints, revealedHints, items);

      if (Array.isArray(saved.wrongGuesses) && wrongGuesses) {
        wrongGuesses.restore(saved.wrongGuesses);
      }

      // Apply visual updates to rows
      items.forEach((item, i) => {
        const itemKey = getItemKey(item, i);
        const isGuessed = guessedPlayers.has(itemKey);
        const isManual = manuallyRevealed.has(itemKey);
        const hasHints = isGuessed || isManual || revealedHints.has(itemKey);

        if (hasHints) {
          revealHint(i, true);
        }
        if (isGuessed) {
          revealRow(i, item.player_name, isManual);
        }
      });
    }

    function initUI() {
      document.getElementById('puzzle-badge').textContent = isBackInTime
        ? FootyI18n.tr('puzzle_badge_past', `PUZZLE #${puzzleNum} — PAST`, { num: puzzleNum })
        : FootyI18n.tr('puzzle_badge_current', `PUZZLE #${puzzleNum}`, { num: puzzleNum });
      document.getElementById('target-name').textContent = activeGameData.name;
      document.getElementById('total-rows-counter').textContent = getItems().length;

      if (typeof config.applyHeaderLabels === 'function') {
        config.applyHeaderLabels(activeGameData);
      }

      // Show game note if available
      FootyUI.initGameNote(gameNote);

      // Initialize header navigation
      FootyUI.initDayNavigation({
        gameId: GAME_ID,
        puzzleNum,
        dayOffset: config.dayOffset,
        maxBackDays,
        isBackInTime,
      });
    }

    function renderTable() {
      const tbody = document.getElementById('table-body');
      tbody.textContent = '';

      getItems().forEach((item, i) => {
        const hintAria = FootyI18n.tr('row_hint_aria', `Reveal all hints for row #${i + 1}`, {
          num: i + 1,
        });
        const revealAria = FootyI18n.tr('row_reveal_aria', `Reveal player for row #${i + 1}`, {
          num: i + 1,
        });
        const itemKey = getItemKey(item, i);
        const isGuessed = guessedPlayers.has(itemKey);
        const isManual = manuallyRevealed.has(itemKey);
        const hasHints = isGuessed || isManual || revealedHints.has(itemKey);

        const row = document.createElement('tr');
        row.id = `row-${i}`;
        let rowClass = 'hover:bg-white/[0.01] transition-colors h-14';
        if (isGuessed) {
          rowClass += isManual ? ' bg-error/5' : ' bg-correct/10';
        }
        if (item.is_var) {
          rowClass += ' var-approved-row';
        }
        row.className = rowClass;

        const nameColorClass = isManual ? 'text-error/80' : 'text-white';
        const outcomeStatus = isGuessed
          ? isManual
            ? 'revealed'
            : 'solved'
          : gameOver
            ? 'missed'
            : '';
        const outcomeBadgeHtml =
          outcomeStatus && FootyUI.renderOutcomeBadge
            ? FootyUI.renderOutcomeBadge(outcomeStatus)
            : '';
        const hintStateClass = hasHints ? 'hint-revealed' : 'hint-blur';

        // 1. Rank cell
        const rankTd = document.createElement('td');
        rankTd.className =
          'py-3 px-2 font-mono text-xs font-bold text-center text-on-surface-variant';
        rankTd.textContent = String(i + 1);
        row.appendChild(rankTd);

        // 2. Player name + mobile hints cell
        const nameTd = document.createElement('td');
        nameTd.className = `py-3 px-3 font-bold ${nameColorClass} relative`;

        const playerNameWrap = document.createElement('span');
        playerNameWrap.className = `player-name ${isGuessed ? '' : 'hidden'}`;
        const inlineWrap = document.createElement('span');
        inlineWrap.className = 'inline-flex items-center gap-2';
        const nameTextSpan = document.createElement('span');
        nameTextSpan.textContent = item.player_name || '';
        inlineWrap.appendChild(nameTextSpan);
        if (item.is_var) {
          const varBadge = document.createElement('span');
          varBadge.className = 'var-approved-badge';
          varBadge.textContent = 'VAR';
          inlineWrap.appendChild(varBadge);
        }
        playerNameWrap.appendChild(inlineWrap);
        nameTd.appendChild(playerNameWrap);

        const redactedBox = document.createElement('div');
        redactedBox.className = `redacted-box w-full max-w-[7rem] sm:w-32 sm:max-w-none h-5 rounded-md shimmer ${isGuessed ? 'hidden' : ''}`;
        nameTd.appendChild(redactedBox);

        const mobHints = document.createElement('div');
        mobHints.className =
          'sm:hidden text-[10px] font-normal text-on-surface-variant mt-1 space-x-2';
        nameTd.appendChild(mobHints);
        row.appendChild(nameTd);

        // Game-specific mobile hints and middle table cells
        if (typeof config.renderRowCells === 'function') {
          config.renderRowCells({
            item,
            index: i,
            row,
            mobHints,
            hintStateClass,
          });
        }

        // Last cell: Actions & outcome
        const actionsTd = document.createElement('td');
        actionsTd.className = 'py-2 px-1.5 sm:py-3 sm:px-3 text-center';

        const actionsDiv = document.createElement('div');
        actionsDiv.id = `row-actions-${i}`;
        actionsDiv.className = 'flex items-center justify-center gap-2';
        if (isGuessed || gameOver) {
          actionsDiv.style.display = 'none';
        }

        const hintBtnBaseClass =
          'w-10 h-10 min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-xl border transition-colors';
        const hintBtnActiveClass = `${hintBtnBaseClass} bg-accent/10 border-accent/30 text-accent hover:bg-accent/20 hover:border-accent/50`;
        const hintBtnUsedClass = `${hintBtnBaseClass} bg-correct/10 border-correct/20 text-correct/50 cursor-default`;

        const hintBtn = document.createElement('button');
        hintBtn.type = 'button';
        hintBtn.id = `hint-btn-${i}`;
        hintBtn.className = hasHints ? hintBtnUsedClass : hintBtnActiveClass;
        hintBtn.title = hintAria;
        hintBtn.setAttribute('aria-label', hintAria);
        if (hasHints) hintBtn.disabled = true;
        hintBtn.addEventListener('click', () => revealHint(i));
        const hintIcon = document.createElement('span');
        hintIcon.className = hasHints
          ? 'material-symbols-outlined text-lg text-correct/50'
          : 'material-symbols-outlined text-lg';
        hintIcon.setAttribute('aria-hidden', 'true');
        hintIcon.textContent = hasHints ? 'check_circle' : 'lightbulb';
        hintBtn.appendChild(hintIcon);

        const revealBtn = document.createElement('button');
        revealBtn.type = 'button';
        revealBtn.id = `reveal-btn-${i}`;
        revealBtn.className =
          'w-10 h-10 min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-xl border border-white/15 bg-white/5 text-on-surface-variant hover:bg-white/10 hover:text-white hover:border-white/25 transition-colors';
        revealBtn.title = revealAria;
        revealBtn.setAttribute('aria-label', revealAria);
        revealBtn.addEventListener('click', () => revealPlayerRow(i));
        const revealIcon = document.createElement('span');
        revealIcon.className = 'material-symbols-outlined text-lg';
        revealIcon.setAttribute('aria-hidden', 'true');
        revealIcon.textContent = 'visibility';
        revealBtn.appendChild(revealIcon);

        actionsDiv.appendChild(hintBtn);
        actionsDiv.appendChild(revealBtn);
        actionsTd.appendChild(actionsDiv);

        const outcomeDiv = document.createElement('div');
        outcomeDiv.id = `row-outcome-${i}`;
        outcomeDiv.className = `flex items-center justify-center ${outcomeStatus ? '' : 'hidden'}`;
        const pnpOwner = isPnpActive() ? getPnp()?.getOwner?.(i) : null;
        if (pnpOwner && getPnp()?.renderOwnerBadgeHtml) {
          outcomeDiv.innerHTML = getPnp().renderOwnerBadgeHtml(pnpOwner);
          outcomeDiv.classList.remove('hidden');
        } else if (outcomeBadgeHtml) {
          outcomeDiv.innerHTML = outcomeBadgeHtml;
        }
        actionsTd.appendChild(outcomeDiv);

        row.appendChild(actionsTd);
        tbody.appendChild(row);
      });
    }

    function revealHint(index, silent = false) {
      const item = getItems()[index];
      const itemKey = item ? getItemKey(item, index) : null;
      if (!silent && !gameOver) {
        if (itemKey && revealedHints.has(itemKey)) return;
        if (isPnpActive()) {
          const hintRes = getPnp()?.consumeHint?.();
          if (hintRes && !hintRes.allowed) return;
        }
      }
      if (itemKey) revealedHints.add(itemKey);
      if (!silent) {
        FootyUI.trackHint({
          step: index + 1,
          hintType: 'row_hints',
          hintText: item ? item.player_name : '',
          lives: livesCtrl.get(),
        });
      }

      const ids = typeof config.hintElementIds === 'function' ? config.hintElementIds(index) : [];
      ids.forEach((id) => {
        document.getElementById(id)?.classList.add('hint-revealed');
      });

      const btn = document.getElementById(`hint-btn-${index}`);
      const disableHintBtn = () => {
        if (btn) {
          btn.disabled = true;
          btn.className =
            'w-10 h-10 min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-xl border transition-colors bg-correct/10 border-correct/20 text-correct/50 cursor-default';
          btn.innerHTML =
            '<span class="material-symbols-outlined text-lg text-correct/50" aria-hidden="true">check_circle</span>';
        }
      };
      if (
        !silent &&
        typeof FootyUI !== 'undefined' &&
        typeof FootyUI.preserveFocusOnRemoval === 'function'
      ) {
        FootyUI.preserveFocusOnRemoval(btn, disableHintBtn, {
          container: '#table-body',
          preferredTarget: `#reveal-btn-${index}`,
          fallbackSelectors: ['#guess-input'],
        });
      } else {
        disableHintBtn();
      }
      if (!silent && !gameOver) {
        const isEs = FootyUI.isSpanishLocale();
        const hintToastMsg =
          typeof FootyI18n !== 'undefined' && FootyI18n.t
            ? FootyI18n.t('toast_hint_revealed')
            : isEs
              ? '¡Pista revelada! 💡'
              : 'Hint revealed! 💡';
        FootyUI.toast(hintToastMsg, 'info', { silentAnnounce: true });
        if (item && typeof config.getHintAnnouncementParts === 'function') {
          const parts = config.getHintAnnouncementParts(item, isEs);
          if (Array.isArray(parts)) {
            FootyUI.announceHint(parts);
          }
        }
        saveCurrentProgress();
      }
    }

    function revealPlayerRow(index) {
      if (gameOver) return;
      const item = getItems()[index];
      if (!item) return;
      const itemKey = getItemKey(item, index);
      if (guessedPlayers.has(itemKey) || manuallyRevealed.has(itemKey)) return;

      FootyUI.confirm({
        title: FootyI18n.tr('top10_reveal_player_title', 'REVEAL PLAYER?'),
        message: FootyI18n.tr(
          'top10_reveal_player_msg',
          'Are you sure you want to reveal this player?'
        ),
        confirmText: FootyI18n.tr('top10_reveal_player_confirm', 'REVEAL'),
        cancelText: FootyI18n.tr('top10_reveal_player_cancel', 'CANCEL'),
        onConfirm: () => {
          FootyUI.trackHint({
            step: index + 1,
            hintType: 'player_reveal',
            hintText: item ? item.player_name : '',
            lives: livesCtrl.get(),
          });
          manuallyRevealed.add(itemKey);
          guessedPlayers.add(itemKey);
          revealRow(index, item.player_name, true);
          FootyUI.announceReveal(item.player_name, { type: 'player' });
          if (isPnpActive()) {
            const boardExhausted = guessedPlayers.size >= getItems().length;
            const pnpRes = getPnp()?.onReveal?.({
              slotId: index,
              guessName: item.player_name,
              boardExhausted,
              deductLife: false,
            });
            if (boardExhausted || pnpRes?.ended) {
              endGame(false);
            }
            return;
          }
          checkWinLoss();
          saveCurrentProgress();
        },
      });
    }

    async function submitGuess() {
      const pnpMode = isPnpActive();
      if (
        gameOver ||
        (!pnpMode &&
          livesCtrl &&
          ((typeof livesCtrl.isDead === 'function' ? livesCtrl.isDead() : livesCtrl.get() <= 0) ||
            (typeof livesCtrl.hasPendingDead === 'function' && livesCtrl.hasPendingDead())))
      )
        return;
      const input = document.getElementById('guess-input');
      const errEl = document.getElementById('error-message');
      const raw = input.value.trim();
      if (!raw) return;

      const normRaw = FootyUI.normalizeStr(raw);
      const selected = dropdown.getSelected();
      let matched = selected;
      const items = getItems();

      if (!matched) {
        const resolveUnsolved =
          typeof config.resolveUnsolvedBoardMatch === 'function'
            ? config.resolveUnsolvedBoardMatch
            : defaultResolveUnsolvedBoardMatch;
        matched = resolveUnsolved(raw, normRaw, items, guessedPlayers, allPlayersPool);
      }
      if (!matched) {
        matched =
          allPlayersPool.find(
            (p) => FootyUI.isPlayerMatch(p, raw) || FootyUI.normalizeStr(p.Name) === normRaw
          ) ||
          (dropdown && typeof dropdown.resolveMatch === 'function'
            ? await dropdown.resolveMatch(raw)
            : null) ||
          (dropdown && typeof dropdown.getTopMatch === 'function'
            ? dropdown.getTopMatch(raw)
            : null);
      }
      if (!matched) {
        FootyUI.reportCatalogError(dropdown, { entity: 'players', errorEl: errEl });
        return;
      }
      errEl.classList.add('hidden');

      input.value = '';
      document.getElementById('autocomplete-list').classList.add('hidden');
      dropdown.clearSelection();

      const matchRes = matchGuessFn(matched, items, guessedPlayers, wrongGuesses);
      const alreadyCorrect = Boolean(matchRes && matchRes.alreadyCorrect);
      const alreadyWrong = Boolean(matchRes && matchRes.alreadyWrong);
      const matchedIndices =
        matchRes && Array.isArray(matchRes.matchedIndices) ? matchRes.matchedIndices : [];

      const puzzleTarget = (activeGameData && activeGameData.name) || '';

      if (alreadyCorrect || alreadyWrong) {
        FootyUI.trackGuess({
          guess: matched.Name,
          isCorrect: false,
          isDuplicate: true,
          step: 1,
          target: puzzleTarget,
          lives: livesCtrl.get(),
          score: score,
          maxScore: items.length,
          extraDetails: 'duplicate guess',
        });
        FootyUI.toast(
          FootyI18n.tr('toast_already_guessed', `"${matched.Name}" was already guessed!`, {
            name: matched.Name,
          }),
          'error'
        );
        return;
      }

      let found = false;
      matchedIndices.forEach((idx) => {
        const item = items[idx];
        if (!item) return;
        const itemKey = getItemKey(item, idx);
        if (!guessedPlayers.has(itemKey)) {
          guessedPlayers.add(itemKey);
          revealRow(idx, item.player_name, false);
          score++;
          found = true;
        }
      });

      if (found) {
        FootyUI.trackGuess({
          guess: matched.Name,
          isCorrect: true,
          step: matchedIndices.length ? matchedIndices[0] + 1 : score,
          target: puzzleTarget,
          lives: livesCtrl.get(),
          score: score,
          maxScore: items.length,
        });
        document.getElementById('score-counter').textContent = score;
        if (pnpMode) {
          getPnp()?.onGuessResult?.({
            isCorrect: true,
            points: 1,
            slotIds: matchedIndices,
            guessName: matched.Name,
            boardExhausted: guessedPlayers.size >= items.length,
          });
          return;
        }
        FootyUI.showFeedback({
          isCorrect: true,
          title: FootyI18n.tr('top10_correct_title', 'CORRECT!'),
          message: FootyI18n.tr('top10_correct_msg', `${matched.Name} is on the list!`, {
            name: matched.Name,
          }),
        });
        checkWinLoss();
        saveCurrentProgress();
      } else {
        wrongGuesses.add(matched);
        if (pnpMode) {
          FootyUI.toast(
            FootyI18n.tr(
              'top10_incorrect_msg',
              `${matched.Name} is not on the list. Lost 1 life.`,
              { name: matched.Name }
            ),
            'error'
          );
          getPnp()?.onGuessResult?.({
            isCorrect: false,
            guessName: matched.Name,
          });
          return;
        }
        const remainingLives = Math.max(0, livesCtrl.get() - 1);
        FootyUI.trackGuess({
          guess: matched.Name,
          isCorrect: false,
          step: 1,
          target: puzzleTarget,
          lives: remainingLives,
          score: score,
          maxScore: items.length,
        });
        if (varLifecycle) {
          varLifecycle.handleLifeLoss({
            livesCtrl,
            guessName: matched.Name,
            onEndGame: () => endGame(false),
            delayMs: 5800,
          });
        } else {
          livesCtrl.lose();
        }
        const isDeadAfterMiss =
          typeof livesCtrl.isDead === 'function' ? livesCtrl.isDead() : livesCtrl.get() <= 0;
        if (!isDeadAfterMiss) {
          saveCurrentProgress();
        }
        const varContext =
          typeof config.buildVarContext === 'function'
            ? config.buildVarContext(matched.Name, activeGameData)
            : '';
        FootyUI.showFeedback({
          isCorrect: false,
          title: FootyI18n.tr('top10_incorrect_title', 'INCORRECT!'),
          message: FootyI18n.tr(
            'top10_incorrect_msg',
            `${matched.Name} is not on the list. Lost 1 life.`,
            { name: matched.Name }
          ),
          guess: matched.Name,
          player_id: matched && matched.player_id != null ? matched.player_id : null,
          gameId: GAME_ID,
          puzzleNum: puzzleNum,
          puzzleId: puzzleId,
          theme: activeGameData.name || '',
          context: varContext,
          livesCtrl,
          onVarAccepted: (res) => handleVarApproved(matched, res),
          onVarRejected: () => varLifecycle?.handleRejection(),
        });
      }
    }

    function handleVarApproved(playerOrName, res) {
      const applyApproval = () => {
        const playerName =
          playerOrName && typeof playerOrName === 'object'
            ? playerOrName.Name || playerOrName.name || ''
            : playerOrName;

        const parsed =
          typeof config.parseVarApproval === 'function'
            ? config.parseVarApproval(playerName, res, activeGameData, allPlayersPool, playerOrName)
            : null;
        if (!parsed || !parsed.record) return false;

        livesCtrl.add(1, 'var');
        if (wrongGuesses && typeof wrongGuesses.delete === 'function') {
          wrongGuesses.delete(playerOrName);
        }

        const newRecord = parsed.record;
        const sortValue = parsed.sortValue;

        // Remove existing entry if player is somehow already in list
        let items = getItems().filter(
          (item) => FootyUI.normalizeStr(item.player_name) !== FootyUI.normalizeStr(playerName)
        );
        setItems(items);

        // Find sorted position descending by metric (fee or goals)
        let insertedIndex = items.length;
        for (let i = 0; i < items.length; i++) {
          if (sortValue >= config.getSortValue(items[i])) {
            insertedIndex = i;
            break;
          }
        }
        items.splice(insertedIndex, 0, newRecord);

        // Trim overflow player beyond the initial puzzle list length
        const maxListLength = initialListLength > 0 ? initialListLength : 10;
        let droppedItem = null;
        if (items.length > maxListLength) {
          droppedItem = items.pop();
          if (droppedItem) {
            const droppedKey = getItemKey(droppedItem, items.length);
            guessedPlayers.delete(droppedKey);
            manuallyRevealed.delete(droppedKey);
            revealedHints.delete(droppedKey);
          }
        }

        // Add newly inserted player to guessed set and compute solved-only score
        guessedPlayers.add(getItemKey(newRecord, insertedIndex));
        score = Array.from(guessedPlayers).filter((k) => !manuallyRevealed.has(k)).length;
        document.getElementById('score-counter').textContent = score;

        // Re-render the table with the new lineup
        renderTable();

        // Scroll & pulse glow on the inserted row
        const newRow = document.getElementById(`row-${insertedIndex}`);
        if (newRow) {
          newRow.classList.add('correct-glow');
          setTimeout(() => newRow.classList.remove('correct-glow'), 2500);
          FootyUI.scrollToElement(newRow, { block: 'center' });
        }

        const droppedText = droppedItem
          ? FootyI18n.tr(
              'top10_var_dropped_suffix',
              ` (${droppedItem.player_name} moved off top ${maxListLength})`,
              { dropped: droppedItem.player_name, max: maxListLength }
            )
          : '';
        const toastMsg =
          FootyI18n.tr(
            'top10_var_overruled_msg',
            `VAR Overruled: ${playerName} inserted at #${insertedIndex + 1}!`,
            { player: playerName, rank: insertedIndex + 1 }
          ) + droppedText;
        FootyUI.toast(toastMsg, 'success');

        // Persist modified puzzle for this session
        try {
          sessionStorage.setItem(getVarSessionKey('save'), JSON.stringify(items));
        } catch (e) {}

        checkWinLoss();
        saveCurrentProgress();
        return true;
      };

      if (varLifecycle && typeof varLifecycle.guardApproval === 'function') {
        return varLifecycle.guardApproval({
          isGameOver: () => gameOver,
          res,
          onApprove: applyApproval,
        });
      }
      if (gameOver || !res || typeof res !== 'object' || res.accepted === false) return false;
      return applyApproval();
    }

    function revealRow(index, name, isManual) {
      const row = document.getElementById(`row-${index}`);
      if (!row) return;
      const textEl = row.querySelector('.player-name');
      const redactEl = row.querySelector('.redacted-box');
      const item = getItems()[index];

      if (item && item.is_var) {
        textEl.innerHTML = `<span class="inline-flex items-center gap-2"><span>${name}</span><span class="var-approved-badge">VAR</span></span>`;
      } else {
        textEl.textContent = name;
      }
      textEl.classList.remove('hidden');
      if (redactEl) redactEl.classList.add('hidden');

      const hideRowActions = () => {
        revealHint(index, true);
        document.getElementById(`row-actions-${index}`)?.style.setProperty('display', 'none');
        document.getElementById(`hint-btn-${index}`)?.style.setProperty('display', 'none');
        document.getElementById(`reveal-btn-${index}`)?.style.setProperty('display', 'none');
      };
      if (
        isManual &&
        typeof FootyUI !== 'undefined' &&
        typeof FootyUI.preserveFocusOnRemoval === 'function'
      ) {
        FootyUI.preserveFocusOnRemoval(
          document.getElementById(`reveal-btn-${index}`),
          hideRowActions,
          {
            container: '#table-body',
            fallbackSelectors: ['#guess-input'],
          }
        );
      } else {
        hideRowActions();
      }

      const outcomeEl = document.getElementById(`row-outcome-${index}`);
      if (outcomeEl && FootyUI.renderOutcomeBadge) {
        outcomeEl.innerHTML = FootyUI.renderOutcomeBadge(isManual ? 'revealed' : 'solved');
        outcomeEl.classList.remove('hidden');
      }

      if (isManual) {
        textEl.classList.add('text-error/80');
        row.classList.add('bg-error/5');
      } else {
        row.classList.add('correct-glow', 'bg-correct/10');
        setTimeout(() => row.classList.remove('correct-glow'), 2000);
      }
    }

    function checkWinLoss() {
      const total = getItems().length;
      if (livesCtrl.isDead()) {
        endGame(false);
        return;
      }
      if (guessedPlayers.size >= total) endGame(score >= total);
    }

    function endGame(_won) {
      if (varLifecycle) varLifecycle.clearPendingLoss();
      gameOver = true;
      const items = getItems();

      // Reveal all remaining
      items.forEach((item, i) => {
        revealHint(i, true);
        const itemKey = getItemKey(item, i);
        const outcomeEl = document.getElementById(`row-outcome-${i}`);
        if (!guessedPlayers.has(itemKey)) {
          const row = document.getElementById(`row-${i}`);
          const textEl = row?.querySelector('.player-name');
          const rEl = row?.querySelector('.redacted-box');
          if (textEl) {
            if (item.is_var) {
              textEl.innerHTML = `<span class="inline-flex items-center gap-2"><span>${item.player_name}</span><span class="var-approved-badge">VAR</span></span>`;
            } else {
              textEl.textContent = item.player_name;
            }
            textEl.classList.remove('hidden');
            textEl.classList.add('text-error/80');
          }
          if (rEl) rEl.classList.add('hidden');
          row?.classList.add('bg-error/5');
          if (outcomeEl && FootyUI.renderOutcomeBadge) {
            outcomeEl.innerHTML = FootyUI.renderOutcomeBadge('missed');
            outcomeEl.classList.remove('hidden');
          }
        } else if (outcomeEl && FootyUI.renderOutcomeBadge && !outcomeEl.innerHTML.trim()) {
          outcomeEl.innerHTML = FootyUI.renderOutcomeBadge(
            manuallyRevealed.has(itemKey) ? 'revealed' : 'solved'
          );
          outcomeEl.classList.remove('hidden');
        }
        document.getElementById(`row-actions-${i}`)?.style.setProperty('display', 'none');
        document.getElementById(`hint-btn-${i}`)?.style.setProperty('display', 'none');
        document.getElementById(`reveal-btn-${i}`)?.style.setProperty('display', 'none');
      });

      document.getElementById('fa-guess-panel').style.display = 'none';

      if (isPnpActive()) {
        getPnp()?.onMatchEnd?.({ reason: 'board_complete' });
        return;
      }

      const total = items.length;
      const isFullWin = score >= total;
      const isPartial = !isFullWin && score >= total / 2;
      const outcome = isFullWin ? 'win' : isPartial ? 'partial' : 'loss';

      const stats = storage.recordResult(puzzleNum, isFullWin, score, total, isBackInTime, outcome);

      document.getElementById('modal-best').textContent = stats.bestStreak;

      const bitLinks = isBackInTime
        ? []
        : FootyUI.buildBackInTimeLinks(GAME_ID, maxBackDays, storage);

      const copy = config.getEndModalCopy({ isFullWin, isPartial, score, total });
      const extraFields =
        typeof config.getExtraModalFields === 'function'
          ? config.getExtraModalFields(activeGameData)
          : {};

      modal.show({
        gameId: GAME_ID,
        won: isFullWin,
        outcome,
        isPartial,
        title: copy.title,
        message: copy.message,
        score,
        maxScore: total,
        lives: livesCtrl.get(),
        initialLives: INITIAL_LIVES,
        streak: stats.streak,
        targetName: activeGameData.name,
        ...extraFields,
        backInTimeLinks: bitLinks,
      });

      if (bitLinks.length) document.getElementById('bit-wrapper').classList.remove('hidden');
    }

    // ── Init on DOMContentLoaded (or immediately if DOM is already ready) ──
    const onDomReady = () => {
      initialListLength = getItems().length;

      // Load session-modified puzzle from prior VAR overrules if present
      try {
        const saved = sessionStorage.getItem(getVarSessionKey('restore'));
        if (saved) {
          const parsed = JSON.parse(saved);
          if (
            Array.isArray(parsed) &&
            initialListLength > 0 &&
            parsed.length === initialListLength
          ) {
            setItems(parsed);
          }
        }
      } catch (e) {}

      // Build guaranteed player pool
      allPlayersPool =
        typeof config.buildPoolFallback === 'function'
          ? config.buildPoolFallback(activeGameData, activeAllPlayers)
          : defaultBuildPoolFallback(activeGameData, activeAllPlayers);

      // Lives
      livesCtrl = new FootyUI.FootyLives({
        counterId: 'lives-counter',
        heartId: 'fa-heart-icon',
        initial: INITIAL_LIVES,
        addBtnId: 'add-life-btn',
        isGameOver: () => gameOver,
        onDead: () => {
          if ((!varLifecycle || !varLifecycle.isAutoDeadSuppressed()) && !gameOver) {
            endGame(false);
          }
        },
      });

      // Dropdown
      dropdown = new FootyUI.FootyDropdown({
        catalogType: 'players',
        inputId: 'guess-input',
        listId: 'autocomplete-list',
        data: allPlayersPool,
        labelFn: (p) => p.Name,
        isUsedFn: (p) => {
          if (!p) return false;
          if (typeof config.isUsedFn === 'function') {
            return Boolean(config.isUsedFn(p, getItems(), guessedPlayers, wrongGuesses));
          }
          const res = matchGuessFn(p, getItems(), guessedPlayers, wrongGuesses);
          return Boolean(res && (res.alreadyCorrect || res.alreadyWrong));
        },
      });

      // Modal
      modal = new FootyUI.FootyModal({
        modalId: 'result-modal',
        iconId: 'modal-icon',
        titleId: 'modal-title',
        messageId: 'modal-message',
        scoreId: 'modal-score',
        streakId: 'modal-streak',
        backInTimeContainerId: 'back-in-time-container',
      });
      solveTimer = FootyUI.createSolveTimer?.({
        onPauseSave: () => !gameOver && saveCurrentProgress(),
      });
      storage._solveTimer = solveTimer;
      modal._solveTimer = solveTimer;

      initUI();
      renderTable();
      checkAlreadyPlayed();
      if (!gameOver) {
        restoreInProgressState();
      }

      // Real-time Cloud Synchronization of Community VAR Overrides
      if (FootyUI.syncPuzzleOverrides) {
        FootyUI.syncPuzzleOverrides(GAME_ID, puzzleId, (overrides) => {
          let changed = false;
          const items = getItems();
          overrides.forEach((ov) => {
            const playerName = ov.player_name;
            if (!playerName) return;
            const exists = items.some(
              (item) => FootyUI.normalizeStr(item.player_name) === FootyUI.normalizeStr(playerName)
            );
            if (exists) return;

            const parsedOv =
              typeof config.parseCloudOverride === 'function'
                ? config.parseCloudOverride(ov, activeGameData, allPlayersPool)
                : null;
            if (!parsedOv || !parsedOv.record) return;

            let insertedIndex = items.length;
            for (let i = 0; i < items.length; i++) {
              if (parsedOv.sortValue >= config.getSortValue(items[i])) {
                insertedIndex = i;
                break;
              }
            }
            items.splice(insertedIndex, 0, parsedOv.record);

            const maxListLength = initialListLength > 0 ? initialListLength : 10;
            if (items.length > maxListLength) {
              const dropped = items.pop();
              if (dropped) {
                const droppedKey = getItemKey(dropped, items.length);
                guessedPlayers.delete(droppedKey);
                manuallyRevealed.delete(droppedKey);
                revealedHints.delete(droppedKey);
              }
            }

            if (parsedOv.poolEntry) {
              FootyUI.upsertOverridePlayer(allPlayersPool, ov, parsedOv.poolEntry);
            }
            changed = true;
          });

          if (changed) {
            dropdown.setData(allPlayersPool);
            renderTable();
          }
        });
      }

      const openPnp = () =>
        loadPassAndPlay()
          .then((pnp) =>
            pnp.openSetup({
              gameId: GAME_ID,
              initialLives: INITIAL_LIVES,
              getPuzzleNum: () => puzzleNum,
              tagSlot: tagRowOwner,
              revealAllRemaining: () => {
                gameOver = true;
                getItems().forEach((item, i) => {
                  revealHint(i, true);
                  const itemKey = getItemKey(item, i);
                  if (!guessedPlayers.has(itemKey)) {
                    const row = document.getElementById(`row-${i}`);
                    const textEl = row?.querySelector('.player-name');
                    const rEl = row?.querySelector('.redacted-box');
                    if (textEl) {
                      textEl.textContent = item.player_name;
                      textEl.classList.remove('hidden');
                      textEl.classList.add('text-error/80');
                    }
                    if (rEl) rEl.classList.add('hidden');
                    row?.classList.add('bg-error/5');
                  }
                  document.getElementById(`row-actions-${i}`)?.style.setProperty('display', 'none');
                });
              },
              resetBoardForMatch: (newData, meta) => {
                resetBoardState(
                  newData || initialSoloGameData,
                  meta?.puzzleNum ?? initialSoloPuzzleNum,
                  meta?.puzzleId ?? puzzleId,
                  meta?.livesPerPlayer ?? INITIAL_LIVES
                );
              },
              exitToSolo: () => {
                resetBoardState(initialSoloGameData, initialSoloPuzzleNum, puzzleId, INITIAL_LIVES);
                initUI();
                checkAlreadyPlayed();
                if (!gameOver) restoreInProgressState();
              },
            })
          )
          .catch(() => {});
      document.getElementById('pnp-trigger-btn')?.addEventListener('click', openPnp);
      try {
        if (new URLSearchParams(window.location?.search || '').get('mode') === 'pass-and-play') {
          setTimeout(openPnp, 0);
        }
      } catch (_) {}

      document.getElementById('submit-btn').addEventListener('click', submitGuess);
      document.getElementById('guess-input').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          // Only submit if dropdown is hidden or no item is keyboard-highlighted
          const list = document.getElementById('autocomplete-list');
          if (list.classList.contains('hidden')) submitGuess();
        }
      });
      document.getElementById('give-up-btn').addEventListener('click', () => {
        if (gameOver) return;
        FootyUI.confirm({
          title: FootyI18n.tr('top10_give_up_title', 'GIVE UP?'),
          message: FootyI18n.tr(
            'top10_give_up_msg',
            'Are you sure you want to give up and reveal all answers?'
          ),
          confirmText: FootyI18n.tr('top10_give_up_confirm', 'GIVE UP'),
          cancelText: FootyI18n.tr('top10_give_up_cancel', 'KEEP PLAYING'),
          onConfirm: () => {
            FootyUI.trackGiveUp({
              step: 1,
              target: (activeGameData && activeGameData.name) || '',
              score: score,
              maxScore: getItems().length,
              lives: livesCtrl.get(),
            });
            endGame(false);
          },
        });
      });
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', onDomReady);
    } else {
      onDomReady();
    }

    const instance = {
      getState: () => ({
        score,
        gameOver,
        guessedPlayers: Array.from(guessedPlayers),
        manuallyRevealed: Array.from(manuallyRevealed),
        revealedHints: Array.from(revealedHints),
        lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
      }),
      getControls: () => ({ livesCtrl, dropdown, modal, storage, wrongGuesses }),
      onGuessResult: (payload) => getPnp()?.onGuessResult?.(payload) || null,
      onTurnAdvance: () => getPnp()?.onTurnAdvance?.() || null,
      onMatchEnd: (info) => getPnp()?.onMatchEnd?.(info),
      submitGuess,
      revealHint,
      revealPlayerRow,
      handleVarApproved,
      endGame,
    };

    global.__footyTop10Instance = instance;
    return instance;
  }

  global.FootyTop10 = { init };
})(typeof window !== 'undefined' ? window : globalThis);
