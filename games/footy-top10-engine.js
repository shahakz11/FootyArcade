/**
 * footy-top10-engine.js — Shared Top-10 Quiz Runtime Engine
 *
 * Consolidates shared game-loop state, persistence, table rendering,
 * hints, reveals, guessing, VAR review/overrides, and end-game modals
 * for Top Transfers and Top Scorers.
 */

(function (global) {
  'use strict';

  function t(key, params, fallback) {
    if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function') {
      return FootyI18n.t(key, params);
    }
    let out = fallback !== undefined ? fallback : key;
    if (params && typeof params === 'object') {
      Object.keys(params).forEach((k) => {
        out = out.replace(new RegExp('\\{' + k + '\\}', 'g'), String(params[k]));
      });
    }
    return out;
  }

  function init(config) {
    const GAME_ID = config.gameId;
    const ACCENT_HEX = config.accentHex;
    const INITIAL_LIVES = config.initialLives;
    const DATA_KEY = config.dataKey;
    const VAR_STORAGE_PREFIX = config.varStoragePrefix;

    const activeGameData = config.getGameData();
    const activeAllPlayers = Array.isArray(config.allPlayers) ? config.allPlayers : [];
    const puzzleNum = config.puzzleNum !== undefined ? config.puzzleNum : 0;
    const puzzleId =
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
    const getItemKey =
      typeof config.getItemKey === 'function'
        ? config.getItemKey
        : (item) => {
            if (
              item &&
              item.player_id !== undefined &&
              item.player_id !== null &&
              String(item.player_id).trim() !== ''
            ) {
              return String(item.player_id).trim();
            }
            return item ? item.player_name : '';
          };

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
    let livesCtrl, dropdown, modal;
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
          ? t('top10_completed_title', null, 'COMPLETED')
          : isPartial
            ? t('top10_solid_effort_title', null, 'SOLID EFFORT!')
            : t('top10_game_over_title', null, 'GAME OVER'),
        message: result.won
          ? t('top10_already_completed_msg', null, 'You have already completed this puzzle.')
          : t(
              'top10_already_played_msg',
              { score: result.score, total },
              `You already played this puzzle. Final score: ${result.score} / ${total}.`
            ),
        score: result.score,
        maxScore: total,
        lives: livesCtrl.get(),
        initialLives: INITIAL_LIVES,
        streak: stats.streak,
        targetName: activeGameData.name,
        ...extraFields,
        backInTimeLinks: bitLinks,
      });

      if (bitLinks.length) document.getElementById('bit-wrapper')?.classList.remove('hidden');
    }

    function saveCurrentProgress() {
      if (gameOver) return;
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

      if (typeof saved.score === 'number') {
        score = saved.score;
        const scoreEl = document.getElementById('score-counter');
        if (scoreEl) scoreEl.textContent = score;
      }
      if (typeof saved.lives === 'number' && livesCtrl) {
        livesCtrl.set(saved.lives);
      }

      const items = getItems();
      if (typeof config.resolveSavedKeys === 'function') {
        config.resolveSavedKeys(saved.guessedPlayers, guessedPlayers, items);
        config.resolveSavedKeys(saved.manuallyRevealed, manuallyRevealed, items);
        config.resolveSavedKeys(saved.revealedHints, revealedHints, items);
      } else {
        if (Array.isArray(saved.guessedPlayers)) {
          saved.guessedPlayers.forEach((p) => guessedPlayers.add(p));
        }
        if (Array.isArray(saved.manuallyRevealed)) {
          saved.manuallyRevealed.forEach((p) => manuallyRevealed.add(p));
        }
        if (Array.isArray(saved.revealedHints)) {
          saved.revealedHints.forEach((p) => revealedHints.add(p));
        }
      }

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
        ? t('puzzle_badge_past', { num: puzzleNum }, `PUZZLE #${puzzleNum} — PAST`)
        : t('puzzle_badge_current', { num: puzzleNum }, `PUZZLE #${puzzleNum}`);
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
        const hintAria = t('row_hint_aria', { num: i + 1 }, `Reveal all hints for row #${i + 1}`);
        const revealAria = t('row_reveal_aria', { num: i + 1 }, `Reveal player for row #${i + 1}`);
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
        if (outcomeBadgeHtml) outcomeDiv.innerHTML = outcomeBadgeHtml;
        actionsTd.appendChild(outcomeDiv);

        row.appendChild(actionsTd);
        tbody.appendChild(row);
      });
    }

    function revealHint(index, silent = false) {
      const item = getItems()[index];
      if (item) revealedHints.add(getItemKey(item, index));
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
        title: t('top10_reveal_player_title', null, 'REVEAL PLAYER?'),
        message: t('top10_reveal_player_msg', null, 'Are you sure you want to reveal this player?'),
        confirmText: t('top10_reveal_player_confirm', null, 'REVEAL'),
        cancelText: t('top10_reveal_player_cancel', null, 'CANCEL'),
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
          checkWinLoss();
          saveCurrentProgress();
        },
      });
    }

    async function submitGuess() {
      if (
        gameOver ||
        (livesCtrl &&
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

      if (!matched && typeof config.resolveUnsolvedBoardMatch === 'function') {
        matched = config.resolveUnsolvedBoardMatch(
          raw,
          normRaw,
          items,
          guessedPlayers,
          allPlayersPool
        );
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

      let alreadyCorrect;
      let alreadyWrong;
      let matchedIndices = [];

      if (typeof config.matchGuess === 'function') {
        const matchRes = config.matchGuess(matched, items, guessedPlayers, wrongGuesses);
        alreadyCorrect = Boolean(matchRes.alreadyCorrect);
        alreadyWrong = Boolean(matchRes.alreadyWrong);
        matchedIndices = Array.isArray(matchRes.matchedIndices) ? matchRes.matchedIndices : [];
      } else {
        const matchedId =
          matched &&
          matched.player_id !== undefined &&
          matched.player_id !== null &&
          String(matched.player_id).trim() !== ''
            ? String(matched.player_id).trim()
            : null;
        alreadyCorrect =
          (matchedId !== null && guessedPlayers.has(matchedId)) ||
          items.some((item, idx) => {
            const itemKey = getItemKey(item, idx);
            return guessedPlayers.has(itemKey) && FootyUI.isPlayerMatch(matched, item);
          }) ||
          Array.from(guessedPlayers).some(
            (p) => !/^\d+$/.test(String(p)) && FootyUI.isPlayerMatch(p, matched)
          );
        alreadyWrong = wrongGuesses.has(matched);
        if (!alreadyCorrect && !alreadyWrong) {
          items.forEach((item, idx) => {
            const itemKey = getItemKey(item, idx);
            if (FootyUI.isPlayerMatch(matched, item) && !guessedPlayers.has(itemKey)) {
              matchedIndices.push(idx);
            }
          });
        }
      }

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
          t(
            'toast_already_guessed',
            { name: matched.Name },
            `"${matched.Name}" was already guessed!`
          ),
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
        FootyUI.showFeedback({
          isCorrect: true,
          title: t('top10_correct_title', null, 'CORRECT!'),
          message: t(
            'top10_correct_msg',
            { name: matched.Name },
            `${matched.Name} is on the list!`
          ),
        });
        checkWinLoss();
        saveCurrentProgress();
      } else {
        wrongGuesses.add(matched);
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
          title: t('top10_incorrect_title', null, 'INCORRECT!'),
          message: t(
            'top10_incorrect_msg',
            { name: matched.Name },
            `${matched.Name} is not on the list. Lost 1 life.`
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
          onVarRejected: () => {
            if (!gameOver && livesCtrl && livesCtrl.isDead() && varLifecycle) {
              varLifecycle.schedulePendingLoss(1000);
            }
          },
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
          ? t(
              'top10_var_dropped_suffix',
              { dropped: droppedItem.player_name, max: maxListLength },
              ` (${droppedItem.player_name} moved off top ${maxListLength})`
            )
          : '';
        const toastMsg =
          t(
            'top10_var_overruled_msg',
            { player: playerName, rank: insertedIndex + 1 },
            `VAR Overruled: ${playerName} inserted at #${insertedIndex + 1}!`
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
          : [...activeAllPlayers];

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
          if (typeof config.matchGuess === 'function') {
            const res = config.matchGuess(p, getItems(), guessedPlayers, wrongGuesses);
            return Boolean(res && (res.alreadyCorrect || res.alreadyWrong));
          }
          const pId =
            p &&
            p.player_id !== undefined &&
            p.player_id !== null &&
            String(p.player_id).trim() !== ''
              ? String(p.player_id).trim()
              : null;
          const usedCorrect =
            (pId !== null && guessedPlayers.has(pId)) ||
            getItems().some((item, idx) => {
              const itemKey = getItemKey(item, idx);
              return guessedPlayers.has(itemKey) && FootyUI.isPlayerMatch(p, item);
            }) ||
            Array.from(guessedPlayers).some(
              (g) => !/^\d+$/.test(String(g)) && FootyUI.isPlayerMatch(g, p)
            );
          return Boolean(
            usedCorrect ||
            (wrongGuesses && typeof wrongGuesses.has === 'function' && wrongGuesses.has(p))
          );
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
          title: t('top10_give_up_title', null, 'GIVE UP?'),
          message: t(
            'top10_give_up_msg',
            null,
            'Are you sure you want to give up and reveal all answers?'
          ),
          confirmText: t('top10_give_up_confirm', null, 'GIVE UP'),
          cancelText: t('top10_give_up_cancel', null, 'KEEP PLAYING'),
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
