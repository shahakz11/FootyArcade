const tr = (key, fallback, vars) => {
  if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.tr === 'function') {
    return FootyI18n.tr(key, fallback, vars);
  }
  if (!vars || typeof fallback !== 'string') return fallback;
  return fallback.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
};

const GAME_ID = 'anyone_but';
const ACCENT_HEX = '#ff94b8';
const INITIAL_LIVES = 5;

FootyUI.bootGamePermalink(
  {
    gameId: GAME_ID,
    embeddedData: typeof DAILY_ANYONEBUT_GAME !== 'undefined' ? DAILY_ANYONEBUT_GAME : null,
  },
  ({
    gameData: initialGameData,
    puzzleNum: initialPuzzleNum,
    puzzleId: initialPuzzleId,
    isBackInTime,
    dayOffset,
    maxBackDays = 7,
  }) => {
    let activeGameData = initialGameData;
    let puzzleNum = initialPuzzleNum;
    let puzzleId = initialPuzzleId;
    const allPlayersList = typeof ALL_PLAYERS !== 'undefined' ? [...ALL_PLAYERS] : [];
    const seenIds = new Set(
      allPlayersList
        .filter((p) => p && p.player_id != null && String(p.player_id).trim() !== '')
        .map((p) => String(p.player_id).trim())
    );
    const seenLocal = new Set(allPlayersList.map((p) => FootyUI.normalizeStr(p.Name)));
    const addLocal = (name, pid) => {
      if (!name) return;
      const normN = FootyUI.normalizeStr(name);
      const pidKey =
        pid !== undefined && pid !== null && String(pid).trim() !== '' && Number(pid) !== 0
          ? String(pid).trim()
          : null;
      if (pidKey !== null) {
        if (!seenIds.has(pidKey)) {
          seenIds.add(pidKey);
          if (normN) seenLocal.add(normN);
          allPlayersList.push({
            player_id: pid,
            Name: name,
            Nationality: '',
            Position: 'Player',
            MarketValue: 50000000,
          });
        }
      } else if (normN && !seenLocal.has(normN)) {
        seenLocal.add(normN);
        allPlayersList.push({
          Name: name,
          Nationality: '',
          Position: 'Player',
          MarketValue: 50000000,
        });
      }
    };
    function syncActivePlayersToCatalog() {
      if (!activeGameData) return;
      addLocal(activeGameData.excluded_player, activeGameData.excluded_player_id);
      if (Array.isArray(activeGameData.tables)) {
        activeGameData.tables.forEach((t) => {
          if (Array.isArray(t.answers)) {
            const ansIds = Array.isArray(t.answer_player_ids) ? t.answer_player_ids : null;
            t.answers.forEach((ans, idx) => {
              addLocal(ans, ansIds && idx < ansIds.length ? ansIds[idx] : null);
            });
          }
        });
      }
    }
    syncActivePlayersToCatalog();

    // Game State
    // solvedAnswers: { tableIndex: Set(slotIndex) }
    let solvedAnswers = {};
    let slotOwners = {};
    let newlySolvedKeys = new Set();
    let guessedPlayers = new Set();
    let revealedHints = new Set();
    let gameOver = false;
    const varLifecycle =
      typeof FootyUI !== 'undefined' && typeof FootyUI.createVarLifecycleController === 'function'
        ? FootyUI.createVarLifecycleController({
            isGameOver: () => gameOver,
            getLivesCtrl: () => livesCtrl,
            onEndGame: () => endGame(false),
            onPendingLossStart: () => persistence.savePendingLoss(),
            onPendingLossClear: () => persistence.clearPendingLoss(),
          })
        : null;

    // FootyUI Controller Instances
    let dropdown, livesCtrl, wrongGuessesCtrl, modal, storage;

    function getLocalizedTableLabel(tbl) {
      if (!tbl) return '';
      const activeLang =
        typeof FootyI18n !== 'undefined' && typeof FootyI18n.getLang === 'function'
          ? FootyI18n.getLang()
          : 'en';
      if (activeLang === 'pt' && tbl.label_pt) return tbl.label_pt;
      if (activeLang === 'es' && tbl.label_es) return tbl.label_es;
      return tbl.label || '';
    }

    const persistence = FootyEngineKit.createPersistenceLifecycle({
      storage: () => storage,
      gameId: GAME_ID,
      puzzleNum: () => puzzleNum,
      isBackInTime: () => isBackInTime,
      maxBackDays: () => maxBackDays,
      isGameOver: () => gameOver,
      varLifecycle: () => varLifecycle,
      onPendingLoss: () => endGame(false),
      buildState: () => {
        const serializableSolved = {};
        for (const key in solvedAnswers) {
          serializableSolved[key] = Array.from(solvedAnswers[key]);
        }
        return {
          solvedAnswers: serializableSolved,
          guessedPlayers: Array.from(guessedPlayers),
          hints: Array.from(revealedHints),
          lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
          wrongGuesses: wrongGuessesCtrl ? wrongGuessesCtrl.getAll() : [],
          tables: (activeGameData.tables || []).map((t) => {
            const entry = {
              label: getLocalizedTableLabel(t),
              answers: t.answers,
            };
            if (Array.isArray(t.answer_player_ids)) {
              entry.answer_player_ids = t.answer_player_ids.slice();
            }
            return entry;
          }),
        };
      },
      onRestoreInProgress: (saved) => {
        hydrateSnapshot(saved);
      },
      getCompletedSnapshotKey: (leagueScope, pNum, isBit) =>
        `footy_v2_${GAME_ID}${leagueScope}_completed_${pNum}${isBit ? '_bit' : ''}`,
      onAlreadyPlayed: (result, { isRestore, stats, bitLinks, completedSnapshot: saved }) => {
        gameOver = true;

        // Hydrate snapshot, reveal all & render tables
        hydrateSnapshot(saved);

        const guessPanel = document.getElementById('fa-guess-panel');
        if (guessPanel) guessPanel.classList.add('hidden');
        const addLifeBtn = document.getElementById('add-life-btn');
        if (addLifeBtn) addLifeBtn.classList.add('hidden');
        const giveUpBtn = document.getElementById('give-up-btn');
        if (giveUpBtn) giveUpBtn.classList.add('hidden');

        let totalTarget = 0;
        let totalSolved = 0;
        (activeGameData.tables || []).forEach((tbl, idx) => {
          totalTarget += tbl.answers.length;
          totalSolved += solvedAnswers[idx] ? solvedAnswers[idx].size : 0;
        });

        const isFullWin = result.won || result.outcome === 'win';
        const isPartial =
          !isFullWin && (result.outcome === 'partial' || totalSolved >= Math.ceil(totalTarget / 2));
        const outcome = isFullWin ? 'win' : isPartial ? 'partial' : 'loss';

        showEndgameModal({
          isFullWin,
          isPartial,
          outcome,
          totalSolved,
          totalTarget,
          stats,
          bitLinks,
          isRestore,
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
          onAddLife: () => persistence.save(),
          onDead: () => {
            if ((!varLifecycle || !varLifecycle.isAutoDeadSuppressed()) && !gameOver) {
              endGame(false);
            }
          },
        },
        modal: {},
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
        isUsedFn: (p) =>
          Boolean(
            p &&
            (hasGuessedPlayer(p) ||
              (wrongGuessesCtrl &&
                typeof wrongGuessesCtrl.has === 'function' &&
                wrongGuessesCtrl.has(p)))
          ),
      });

      initGame();
      setupEvents();
      persistence.hydrate();

      // Real-time Cloud Synchronization of Community VAR Overrides
      if (FootyUI.syncPuzzleOverrides) {
        const syncPuzzleId =
          puzzleId !== undefined && puzzleId !== null && String(puzzleId).trim() !== ''
            ? puzzleId
            : activeGameData && (activeGameData.puzzle_id || activeGameData.puzzle_num)
              ? activeGameData.puzzle_id || activeGameData.puzzle_num
              : typeof PUZZLE_ID !== 'undefined'
                ? PUZZLE_ID
                : puzzleNum;
        const bootPuzzleId = puzzleId;
        FootyUI.syncPuzzleOverrides(GAME_ID, syncPuzzleId, (overrides) => {
          if (puzzleId !== bootPuzzleId || FootyEngineKit.isPassAndPlayActive() || gameOver) return;
          if (!activeGameData || !Array.isArray(activeGameData.tables)) return;
          let changed = false;
          overrides.forEach((ov) => {
            const playerName = ov.player_name;
            if (!playerName) return;

            const pid = FootyUI.resolveOverridePlayerId
              ? FootyUI.resolveOverridePlayerId(ov, allPlayersList)
              : normalizePlayerId(ov.player_id);
            const normPid = normalizePlayerId(pid);

            getMatchingTableIndices(playerName, ov).forEach((tIdx) => {
              const tbl = activeGameData.tables[tIdx];
              if (!tbl || !Array.isArray(tbl.answers)) return;
              let ids = Array.isArray(tbl.answer_player_ids) ? tbl.answer_player_ids : null;
              const exists =
                (normPid && ids && ids.some((a) => normalizePlayerId(a) === normPid)) ||
                tbl.answers.some(
                  (a, i) =>
                    normalizePlayerName(a).toLowerCase() ===
                      normalizePlayerName(playerName).toLowerCase() &&
                    (!normPid ||
                      !ids ||
                      !normalizePlayerId(ids[i]) ||
                      normalizePlayerId(ids[i]) === normPid)
                );
              if (!exists) {
                if (!ids && normPid) ids = tbl.answer_player_ids = tbl.answers.map(() => null);
                if (ids) while (ids.length < tbl.answers.length) ids.push(null);
                tbl.answers.push(playerName);
                if (ids) ids.push(normPid ? pid : null);
                tbl.answer_count = tbl.answers.length;
                changed = true;
              }
            });

            FootyUI.upsertOverridePlayer(
              allPlayersList,
              ov,
              normPid ? { Nationality: '', player_id: pid } : { Nationality: '' }
            );
          });

          if (changed) {
            renderTables();
            updateScoreBar();
          }
        });
      }
    });

    function initGame() {
      if (!activeGameData) return;

      // Excluded player header
      const excludedEl = document.getElementById('excluded-player-name');
      if (excludedEl) excludedEl.textContent = activeGameData.excluded_player || '...';

      // Badge text
      const badge = document.getElementById('puzzle-badge');
      if (badge) {
        badge.textContent =
          typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function'
            ? FootyI18n.t(isBackInTime ? 'puzzle_badge_past' : 'puzzle_badge_current', {
                num: puzzleNum,
              })
            : `PUZZLE #${puzzleNum}${isBackInTime ? ' — PAST' : ''}`;
      }

      // Game note
      FootyUI.initGameNote(typeof GAME_NOTE !== 'undefined' ? GAME_NOTE : '');

      // Initialize solved tracker
      (activeGameData.tables || []).forEach((tbl, idx) => {
        if (!solvedAnswers[idx]) solvedAnswers[idx] = new Set();
      });

      renderTables();
      updateScoreBar();
      setupNavButtons();
    }

    function setupNavButtons() {
      const resolvedOffset =
        typeof dayOffset === 'number' && !Number.isNaN(dayOffset)
          ? dayOffset
          : typeof DAY_OFFSET === 'number' && !Number.isNaN(DAY_OFFSET)
            ? DAY_OFFSET
            : undefined;
      FootyUI.initDayNavigation({
        gameId: GAME_ID,
        puzzleNum,
        dayOffset: resolvedOffset,
        maxBackDays,
        isBackInTime,
      });
    }

    function getHintText(name) {
      const p =
        allPlayersList.find((pl) => normalizePlayerName(pl.Name) === normalizePlayerName(name)) ||
        (typeof FootyUI !== 'undefined' && FootyUI.FootyCatalog
          ? FootyUI.FootyCatalog.findCached('players', name)
          : null);
      const nat = p && p.Nationality ? p.Nationality : '';
      const natDisplay = nat
        ? typeof FootyI18n !== 'undefined' && FootyI18n.translateNationality
          ? FootyI18n.translateNationality(nat)
          : nat
        : '';
      const initial = name.charAt(0).toUpperCase();
      if (natDisplay) {
        return `${initial}... (${natDisplay})`;
      }
      return `${initial}...`;
    }

    function revealSlotHint(tIdx, sIdx, ans) {
      if (gameOver) return;
      const key = `${tIdx}_${sIdx}`;
      const legacyKey = `${tIdx}_${ans}`;
      if (revealedHints.has(key) || revealedHints.has(legacyKey)) return;
      if (FootyEngineKit.isPassAndPlayActive()) {
        const hintRes = FootyEngineKit.consumePassAndPlayHint();
        if (hintRes && !hintRes.allowed) return;
      }
      revealedHints.add(key);
      if (typeof FootyUI.trackHint === 'function') {
        FootyUI.trackHint({
          step: tIdx + 1,
          hintType: 'slot_hint',
          hintText: ans,
          lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
        });
      }
      if (typeof FootyUI !== 'undefined' && typeof FootyUI.preserveFocusOnRemoval === 'function') {
        FootyUI.preserveFocusOnRemoval(
          document.activeElement,
          () => {
            renderTables();
          },
          {
            container: '#tables-container',
            fallbackSelectors: ['#guess-input'],
          }
        );
      } else {
        renderTables();
      }
      persistence.save();
      FootyUI.toast(tr('toast_hint_revealed', 'Hint revealed! 💡'), 'info', {
        silentAnnounce: true,
      });
      FootyUI.announceHint(getHintText(ans));
    }

    function renderTables() {
      const container = document.getElementById('tables-container');
      if (!container || !activeGameData) return;

      container.textContent = '';

      const slotHintTitle =
        typeof FootyI18n !== 'undefined'
          ? FootyI18n.t('slot_hint_title', 'Reveal hint for this slot')
          : 'Reveal hint for this slot';

      (activeGameData.tables || []).forEach((tbl, tIdx) => {
        const solvedSet = solvedAnswers[tIdx] || new Set();
        const totalAns = tbl.answers.length;
        const solvedCount = solvedSet.size;

        const col = document.createElement('div');
        col.className =
          'bg-surface border border-white/10 rounded-2xl p-4 sm:p-5 flex flex-col space-y-3 shadow-xl';

        const header = document.createElement('div');
        header.className = 'flex items-start justify-between gap-2 border-b border-white/5 pb-3';

        const localizedLabel = getLocalizedTableLabel(tbl);
        const titleWrap = document.createElement('div');
        titleWrap.className = 'pr-2';
        const heading = document.createElement('h3');
        heading.className = 'font-title text-sm sm:text-base font-bold text-white leading-tight';
        heading.textContent = localizedLabel;
        titleWrap.appendChild(heading);

        const counter = document.createElement('span');
        counter.className =
          'font-mono text-xs font-bold px-2 py-0.5 rounded-lg bg-white/5 border border-white/10 text-on-surface-variant shrink-0';
        counter.textContent = `${solvedCount}/${totalAns}`;

        header.appendChild(titleWrap);
        header.appendChild(counter);
        col.appendChild(header);

        const slotsWrap = document.createElement('div');
        slotsWrap.className = 'space-y-1.5 flex-1 overflow-y-auto max-h-80 sm:max-h-96 pr-1';
        slotsWrap.id = `table-slots-${tIdx}`;

        const hasKit = typeof FootyEngineKit !== 'undefined';
        const buckets = activeGameData && activeGameData.rarity_buckets;
        const tblBenchmarks =
          gameOver && hasKit && typeof FootyEngineKit.getSlotRarityBenchmarks === 'function'
            ? FootyEngineKit.getSlotRarityBenchmarks(tbl.answers, tbl.rarity_weights, buckets)
            : null;
        const popNorm =
          tblBenchmarks && tblBenchmarks.mostPopular
            ? normalizePlayerName(tblBenchmarks.mostPopular.name)
            : '';
        const rareNorm =
          tblBenchmarks && tblBenchmarks.rarestPossible
            ? normalizePlayerName(tblBenchmarks.rarestPossible.name)
            : '';

        tbl.answers.forEach((ans, sIdx) => {
          const isSolved = solvedSet.has(sIdx);
          const slotKey = `${tIdx}_${sIdx}`;
          const legacyKey = `${tIdx}_${ans}`;
          const isHinted =
            revealedHints.has(slotKey) || revealedHints.has(legacyKey) || revealedHints.has(ans);
          const slotEl = document.createElement('div');
          const slotWeight =
            (isSolved || gameOver) && hasKit
              ? typeof FootyEngineKit.getRarityWeightAtIndex === 'function'
                ? FootyEngineKit.getRarityWeightAtIndex(sIdx, tbl.rarity_weights, buckets)
                : typeof FootyEngineKit.lookupPlayerRarityWeight === 'function'
                  ? FootyEngineKit.lookupPlayerRarityWeight(
                      ans,
                      tbl.answers,
                      tbl.rarity_weights,
                      buckets
                    )
                  : null
              : null;
          const normAns = gameOver ? normalizePlayerName(ans) : '';
          const isRarestSlot = Boolean(gameOver && rareNorm && normAns === rareNorm);
          const isPopSlot = Boolean(gameOver && popNorm && normAns === popNorm && !isRarestSlot);

          if (isSolved) {
            const owner = slotOwners[slotKey] || slotOwners[legacyKey] || null;
            const isNewlySolved = newlySolvedKeys.has(slotKey);
            slotEl.className = `slot-solved px-3 py-2 rounded-xl border text-xs sm:text-sm font-mono flex items-center justify-between gap-2 font-bold${
              isNewlySolved ? ' fa-reveal-slot fa-reveal-glow' : ''
            }`;
            if (owner) {
              FootyEngineKit.applySlotOwnerClass?.(slotEl, owner);
            }
            const leftGroup = document.createElement('span');
            leftGroup.className = 'flex items-center gap-1.5 min-w-0';
            const nameSpan = document.createElement('span');
            nameSpan.className = 'truncate';
            const ansPid = Array.isArray(tbl.answer_player_ids)
              ? tbl.answer_player_ids[sIdx]
              : null;
            if (
              typeof FootyUI !== 'undefined' &&
              typeof FootyUI.renderPlayerProfileLink === 'function'
            ) {
              nameSpan.innerHTML = FootyUI.renderPlayerProfileLink(ans, ansPid);
            } else {
              nameSpan.textContent = ans;
            }
            leftGroup.appendChild(nameSpan);
            if (slotWeight !== null && typeof FootyEngineKit.createRarityBadge === 'function') {
              const badge = FootyEngineKit.createRarityBadge(slotWeight, {
                variant: isRarestSlot ? 'rarest' : isPopSlot ? 'popular' : 'pick',
              });
              if (badge) leftGroup.appendChild(badge);
            }
            const rightGroup = document.createElement('span');
            rightGroup.className = 'flex items-center gap-1.5 shrink-0';
            if (owner && window.FootyPassAndPlay?.createOwnerBadgeElement) {
              const ownerEl = window.FootyPassAndPlay.createOwnerBadgeElement(owner);
              if (ownerEl) rightGroup.appendChild(ownerEl);
            }
            const iconSpan = document.createElement('span');
            iconSpan.className = 'material-symbols-outlined text-sm shrink-0';
            iconSpan.setAttribute('aria-hidden', 'true');
            iconSpan.textContent = 'check_circle';
            rightGroup.appendChild(iconSpan);
            slotEl.appendChild(leftGroup);
            slotEl.appendChild(rightGroup);
          } else if (gameOver) {
            slotEl.className =
              'slot-revealed px-3 py-2 rounded-xl border text-xs sm:text-sm font-mono flex items-center justify-between gap-2';
            const leftGroup = document.createElement('span');
            leftGroup.className = 'flex items-center gap-1.5 min-w-0';
            const nameSpan = document.createElement('span');
            nameSpan.className = 'truncate';
            const missedPid = Array.isArray(tbl.answer_player_ids)
              ? tbl.answer_player_ids[sIdx]
              : null;
            if (
              typeof FootyUI !== 'undefined' &&
              typeof FootyUI.renderPlayerProfileLink === 'function'
            ) {
              nameSpan.innerHTML = FootyUI.renderPlayerProfileLink(ans, missedPid);
            } else {
              nameSpan.textContent = ans;
            }
            leftGroup.appendChild(nameSpan);
            if (slotWeight !== null && typeof FootyEngineKit.createRarityBadge === 'function') {
              const badge = FootyEngineKit.createRarityBadge(slotWeight, {
                variant: isRarestSlot ? 'rarest' : isPopSlot ? 'popular' : 'pick',
              });
              if (badge) leftGroup.appendChild(badge);
            }
            const missedSpan = document.createElement('span');
            missedSpan.className = 'text-[10px] uppercase font-bold text-error shrink-0';
            missedSpan.textContent =
              typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function'
                ? FootyI18n.t('outcome_missed', 'Missed')
                : 'Missed';
            slotEl.appendChild(leftGroup);
            slotEl.appendChild(missedSpan);
          } else if (isHinted) {
            slotEl.className =
              'px-3 py-2 rounded-xl border border-dashed border-accent/40 bg-accent/5 text-xs sm:text-sm font-mono text-accent flex items-center justify-between';
            const hintWrap = document.createElement('span');
            hintWrap.className = 'font-bold flex items-center gap-1.5';
            const iconSpan = document.createElement('span');
            iconSpan.className = 'material-symbols-outlined text-xs';
            iconSpan.setAttribute('aria-hidden', 'true');
            iconSpan.textContent = 'lightbulb';
            const hintTextSpan = document.createElement('span');
            hintTextSpan.textContent = getHintText(ans);
            hintWrap.appendChild(iconSpan);
            hintWrap.appendChild(hintTextSpan);

            const labelSpan = document.createElement('span');
            labelSpan.className = 'text-[10px] uppercase font-bold text-accent';
            labelSpan.textContent =
              typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function'
                ? FootyI18n.t('hint', 'Hint')
                : 'Hint';
            slotEl.appendChild(hintWrap);
            slotEl.appendChild(labelSpan);
          } else {
            slotEl.className =
              'px-3 py-2 rounded-xl border border-dashed border-white/10 text-xs sm:text-sm font-mono text-on-surface-variant flex items-center justify-between';
            const maskedSpan = document.createElement('span');
            maskedSpan.className = 'tracking-widest';
            maskedSpan.textContent = '? ? ? ? ?';

            const slotHintAria =
              typeof FootyI18n !== 'undefined'
                ? FootyI18n.t('slot_hint_aria', { label: localizedLabel, num: sIdx + 1 })
                : `Reveal hint for ${localizedLabel} slot #${sIdx + 1}`;
            const hintBtn = document.createElement('button');
            hintBtn.type = 'button';
            hintBtn.className =
              'fa-icon-action-btn inline-flex items-center justify-center min-w-[44px] min-h-[44px] transition-colors p-2 rounded-lg cursor-pointer';
            hintBtn.title = slotHintTitle;
            hintBtn.setAttribute('aria-label', slotHintAria);
            hintBtn.setAttribute('data-pnp-hint-btn', 'true');
            hintBtn.addEventListener('click', () => revealSlotHint(tIdx, sIdx, ans));

            const iconSpan = document.createElement('span');
            iconSpan.className = 'material-symbols-outlined text-base';
            iconSpan.setAttribute('aria-hidden', 'true');
            iconSpan.textContent = 'lightbulb';
            hintBtn.appendChild(iconSpan);

            slotEl.appendChild(maskedSpan);
            slotEl.appendChild(hintBtn);
          }

          slotsWrap.appendChild(slotEl);
        });

        col.appendChild(slotsWrap);
        if (
          tblBenchmarks &&
          hasKit &&
          typeof FootyEngineKit.createCandidateBenchmarksStrip === 'function'
        ) {
          const strip = FootyEngineKit.createCandidateBenchmarksStrip(tblBenchmarks);
          if (strip) col.appendChild(strip);
        }
        container.appendChild(col);
      });
      newlySolvedKeys.clear();
    }

    function getScoreTotals() {
      let totalTarget = 0;
      let totalSolved = 0;
      (activeGameData?.tables || []).forEach((tbl, idx) => {
        totalTarget += tbl.answers.length;
        totalSolved += solvedAnswers[idx] ? solvedAnswers[idx].size : 0;
      });
      return { score: totalSolved, maxScore: totalTarget };
    }

    function updateScoreBar() {
      const { score: totalSolved, maxScore: totalTarget } = getScoreTotals();

      const solvedEl = document.getElementById('solved-count');
      const totalEl = document.getElementById('total-target-count');
      if (solvedEl) solvedEl.textContent = totalSolved;
      if (totalEl) totalEl.textContent = totalTarget;
    }

    function resetBoardForMatch(newData, meta) {
      if (varLifecycle) varLifecycle.clearPendingLoss({ preserveStorage: true });
      if (newData && typeof newData === 'object') {
        activeGameData = newData;
        if (meta?.puzzleNum != null) puzzleNum = meta.puzzleNum;
        if (meta?.puzzleId != null) puzzleId = meta.puzzleId;
        syncActivePlayersToCatalog();
      } else if (meta?.restoreInitial) {
        activeGameData = initialGameData;
        puzzleNum = initialPuzzleNum;
        puzzleId = initialPuzzleId;
        syncActivePlayersToCatalog();
      }
      solvedAnswers = {};
      slotOwners = {};
      guessedPlayers = new Set();
      revealedHints = new Set();
      gameOver = false;
      if (wrongGuessesCtrl && typeof wrongGuessesCtrl.clear === 'function') {
        wrongGuessesCtrl.clear();
      } else {
        const wgSec = document.getElementById('wrong-guesses-section');
        const wgBox = document.getElementById('wrong-guesses-container');
        if (wgSec) wgSec.classList.add('hidden');
        if (wgBox) wgBox.textContent = '';
      }
      if (livesCtrl) livesCtrl.set(INITIAL_LIVES);
      const gp = document.getElementById('fa-guess-panel');
      if (gp) {
        gp.classList.remove('hidden');
        gp.style.display = '';
      }
      const giveUpBtn = document.getElementById('give-up-btn');
      if (giveUpBtn) giveUpBtn.classList.remove('hidden');
      const input = document.getElementById('guess-input');
      if (input) input.value = '';
      if (dropdown) {
        dropdown.clearSelection();
        dropdown.reset();
      }
      initGame();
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
      if (varLifecycle) varLifecycle.clearPendingLoss();
      gameOver = true;
      const guessPanel = document.getElementById('fa-guess-panel');
      if (guessPanel) guessPanel.classList.add('hidden');
      const addLifeBtn = document.getElementById('add-life-btn');
      if (addLifeBtn) addLifeBtn.classList.add('hidden');
      const giveUpBtn = document.getElementById('give-up-btn');
      if (giveUpBtn) giveUpBtn.classList.add('hidden');
      renderTables();
      updateScoreBar();
    }

    const pnpAdapter = {
      gameId: GAME_ID,
      accentColor: ACCENT_HEX,
      initialLives: INITIAL_LIVES,
      anchorSelector: '#fa-guess-panel',
      getPuzzleNum: () => puzzleNum,
      getMaxBackDays: () => maxBackDays,
      revealAllRemaining,
      resetBoardForMatch,
      exitToSolo,
    };

    function setupEvents() {
      document.getElementById('submit-btn').addEventListener('click', submitGuess);
      FootyEngineKit.bindPassAndPlay(() => pnpAdapter);

      FootyEngineKit.bindGuessEnter({
        mode: 'select-and-submit',
        dropdown: () => dropdown,
        onSubmit: submitGuess,
      });

      FootyUI?.FootyShortcuts?.registerModeShortcuts?.({
        onHint: () => {
          if (gameOver) return false;
          const isHintBtnAvailable = (btn) =>
            Boolean(
              btn &&
              !btn.disabled &&
              !btn.classList?.contains('hidden') &&
              btn.style?.display !== 'none'
            );
          const active = document.activeElement;
          if (
            active &&
            active.getAttribute?.('data-pnp-hint-btn') === 'true' &&
            isHintBtnAvailable(active)
          ) {
            active.click();
            return true;
          }
          const nextBtn = Array.from(
            document.querySelectorAll('button[data-pnp-hint-btn="true"]')
          ).find(isHintBtnAvailable);
          if (!nextBtn) return false;
          nextBtn.click();
          return true;
        },
      });

      FootyEngineKit.bindGiveUpButton({
        isGameOver: () => gameOver,
        messageKey: 'top10_give_up_msg',
        onConfirm: () => {
          let totalSolved = 0;
          let totalTarget = 0;
          (activeGameData.tables || []).forEach((tbl, idx) => {
            totalTarget += tbl.answers.length;
            totalSolved += solvedAnswers[idx] ? solvedAnswers[idx].size : 0;
          });
          if (typeof FootyUI.trackGiveUp === 'function') {
            FootyUI.trackGiveUp({
              step: 1,
              score: totalSolved,
              maxScore: totalTarget,
              lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
              target: activeGameData ? activeGameData.excluded_player : '',
            });
          }
          endGame(false);
        },
      });
    }

    function stripAllSuffix(name) {
      if (!name) return '';
      return String(name)
        .replace(/\s*\(all\)$/i, '')
        .trim();
    }

    function normalizePlayerName(name) {
      const stripped = stripAllSuffix(name);
      if (!stripped) return '';
      return typeof FootyUI !== 'undefined' && typeof FootyUI.normalizeStr === 'function'
        ? FootyUI.normalizeStr(stripped)
        : stripped.toLowerCase();
    }

    function findCatalogPlayer(name) {
      const normTarget = normalizePlayerName(name);
      if (!normTarget) return null;
      return (
        allPlayersList.find((p) => normalizePlayerName(p.Name) === normTarget) ||
        (typeof FootyUI !== 'undefined' &&
        FootyUI.FootyCatalog &&
        typeof FootyUI.FootyCatalog.findCached === 'function'
          ? FootyUI.FootyCatalog.findCached('players', name)
          : null)
      );
    }

    function normalizePlayerId(pid) {
      if (pid === undefined || pid === null) return null;
      const s = String(pid).trim();
      if (!s || s === '0') return null;
      return s;
    }

    function getPlayerKey(candidate, explicitId) {
      const pid =
        normalizePlayerId(explicitId) ||
        (candidate && typeof candidate === 'object'
          ? normalizePlayerId(candidate.player_id)
          : null);
      if (pid !== null) return pid;
      const rawName =
        candidate && typeof candidate === 'object'
          ? candidate.Name || candidate.name || ''
          : String(candidate || '');
      return normalizePlayerName(rawName);
    }

    function restoreGuessedKeys(savedEntries) {
      const restored = new Set();
      if (!Array.isArray(savedEntries)) return restored;
      const tables = (activeGameData && activeGameData.tables) || [];
      savedEntries.forEach((entry) => {
        const raw = String(entry ?? '').trim();
        if (!raw) return;
        if (/^\d+$/.test(raw) || raw.startsWith('custom:')) {
          restored.add(raw);
          return;
        }
        const normEntry = normalizePlayerName(raw);
        if (!normEntry) return;
        let mapped = false;
        tables.forEach((tbl) => {
          const ansIds = Array.isArray(tbl.answer_player_ids) ? tbl.answer_player_ids : null;
          (tbl.answers || []).forEach((ans, idx) => {
            if (normalizePlayerName(ans) === normEntry) {
              const aid = ansIds && idx < ansIds.length ? normalizePlayerId(ansIds[idx]) : null;
              if (aid !== null) {
                restored.add(aid);
                mapped = true;
              }
            }
          });
        });
        if (!mapped) {
          restored.add(normEntry);
        }
      });
      return restored;
    }

    function hasGuessedPlayer(candidate) {
      if (!candidate) return false;
      const pid = typeof candidate === 'object' ? normalizePlayerId(candidate.player_id) : null;
      if (pid !== null) {
        if (guessedPlayers.has(pid)) return true;
        // Legacy name-only entries in guessedPlayers (non-ID strings) still match via name
        const normName = normalizePlayerName(candidate.Name || candidate.name || '');
        if (normName && guessedPlayers.has(normName)) return true;
        return false;
      }
      const normName = normalizePlayerName(
        typeof candidate === 'object' ? candidate.Name || candidate.name || '' : String(candidate)
      );
      return Boolean(normName && guessedPlayers.has(normName));
    }

    function isSamePlayer(candidate, targetName, targetId) {
      const cleanTarget = stripAllSuffix(targetName);
      if (!cleanTarget) return false;
      const normTargetId = normalizePlayerId(targetId);
      if (normTargetId !== null) {
        const catalogTarget = allPlayersList.find(
          (p) => normalizePlayerId(p && p.player_id) === normTargetId
        );
        const targetObj = { Name: cleanTarget, player_id: targetId };
        const targetNat =
          catalogTarget && (catalogTarget.Nationality || catalogTarget.nationality || '');
        if (targetNat) targetObj.Nationality = targetNat;
        if (typeof FootyUI !== 'undefined' && typeof FootyUI.isPlayerMatch === 'function') {
          return FootyUI.isPlayerMatch(candidate, targetObj);
        }
      }
      const targetPlayer = findCatalogPlayer(cleanTarget);
      if (typeof FootyUI !== 'undefined' && typeof FootyUI.isPlayerMatch === 'function') {
        return FootyUI.isPlayerMatch(candidate, targetPlayer || cleanTarget);
      }
      const candidateName =
        candidate && typeof candidate === 'object'
          ? candidate.Name || candidate.name || ''
          : String(candidate || '');
      return normalizePlayerName(candidateName) === normalizePlayerName(cleanTarget);
    }

    function getPlayerId(player) {
      if (!player || typeof player !== 'object') return null;
      const raw = player.player_id ?? player.id ?? null;
      if (raw === null || raw === undefined || raw === '' || raw === 0 || raw === '0') return null;
      return String(raw).trim() || null;
    }

    function isExcludedPlayer(candidate) {
      if (!activeGameData) return false;
      const exclIdRaw = activeGameData.excluded_player_id;
      const exclId =
        exclIdRaw !== null &&
        exclIdRaw !== undefined &&
        exclIdRaw !== '' &&
        exclIdRaw !== 0 &&
        exclIdRaw !== '0'
          ? String(exclIdRaw).trim()
          : null;
      if (exclId) {
        const candObj =
          candidate && typeof candidate === 'object'
            ? candidate
            : findCatalogPlayer(stripAllSuffix(candidate));
        const candId = getPlayerId(candObj);
        if (candId) return candId === exclId;
      }
      return isSamePlayer(
        candidate,
        activeGameData.excluded_player,
        activeGameData.excluded_player_id
      );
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
      const err = document.getElementById('error-message');
      err.classList.add('hidden');

      const rawVal = input.value.trim();
      if (!rawVal) return;

      const normRaw = normalizePlayerName(rawVal);

      // Validate against unsolved board targets first, then excluded/solved, then catalog
      const selected =
        dropdown && typeof dropdown.getSelected === 'function' ? dropdown.getSelected() : null;
      const boardTargets = [];
      const secondaryTargets = [];
      if (!selected && activeGameData) {
        if (activeGameData.excluded_player) {
          const exclTarget = { Name: stripAllSuffix(activeGameData.excluded_player) };
          if (
            activeGameData.excluded_player_id != null &&
            String(activeGameData.excluded_player_id).trim() !== ''
          ) {
            exclTarget.player_id = activeGameData.excluded_player_id;
          }
          secondaryTargets.push(exclTarget);
        }
        (activeGameData.tables || []).forEach((tbl, tIdx) => {
          const ansIds = Array.isArray(tbl.answer_player_ids) ? tbl.answer_player_ids : null;
          const solvedSet = solvedAnswers[tIdx];
          (tbl.answers || []).forEach((ans, aIdx) => {
            const cleanName = stripAllSuffix(ans);
            if (!cleanName) return;
            const aid = ansIds && aIdx < ansIds.length ? ansIds[aIdx] : null;
            const cand =
              aid != null && String(aid).trim() !== ''
                ? { Name: cleanName, player_id: aid }
                : { Name: cleanName };
            if ((solvedSet && solvedSet.has(aIdx)) || hasGuessedPlayer(cand)) {
              secondaryTargets.push(cand);
            } else {
              boardTargets.push(cand);
            }
          });
        });
      }
      const resolvedPlayer =
        selected ||
        (await FootyUI.resolveBoardAwarePlayer({
          rawGuess: rawVal,
          selected,
          targets: boardTargets,
          secondaryTargets,
          pools: [allPlayersList],
          fallback: async () =>
            allPlayersList.find(
              (p) =>
                (typeof FootyUI !== 'undefined' &&
                  typeof FootyUI.isPlayerMatch === 'function' &&
                  FootyUI.isPlayerMatch(p, rawVal)) ||
                normalizePlayerName(p.Name) === normRaw
            ) ||
            (dropdown && typeof dropdown.resolveMatch === 'function'
              ? await dropdown.resolveMatch(rawVal, { exactOnly: true })
              : null),
        }));
      const inCatalog = Boolean(resolvedPlayer);
      if (!inCatalog) {
        FootyUI.reportCatalogError(dropdown, { entity: 'players', errorEl: err });
        return;
      }

      // Clear input & dropdown selection
      if (dropdown) {
        dropdown.clearSelection();
        dropdown.reset();
      } else {
        input.value = '';
      }

      const canonicalName = stripAllSuffix(resolvedPlayer.Name || resolvedPlayer.name || rawVal);
      const matchCandidate =
        resolvedPlayer && typeof resolvedPlayer === 'object'
          ? { ...resolvedPlayer, Name: canonicalName }
          : canonicalName;

      // CHECK 1: Excluded Player Trap (friendly reminder, no life lost)
      if (isExcludedPlayer(matchCandidate)) {
        FootyUI.toast(
          tr('ab_excluded_toast', "🚫 That's the player of the day! (Anyone but...)"),
          'info'
        );
        return;
      }

      // CHECK 2: Already guessed (correct or wrong)
      const alreadyWrong =
        wrongGuessesCtrl &&
        typeof wrongGuessesCtrl.has === 'function' &&
        wrongGuessesCtrl.has(matchCandidate);
      if (hasGuessedPlayer(matchCandidate) || alreadyWrong) {
        const totals = getScoreTotals();
        if (typeof FootyUI.trackGuess === 'function') {
          FootyUI.trackGuess({
            guess: canonicalName,
            isCorrect: false,
            isDuplicate: true,
            step: 1,
            target: activeGameData ? activeGameData.excluded_player : '',
            lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
            score: totals.score,
            maxScore: totals.maxScore,
            extraDetails: 'duplicate guess',
          });
        }
        FootyUI.toast(
          tr('ab_already_guessed', `Already guessed ${canonicalName}!`, {
            name: canonicalName,
          }),
          'info'
        );
        return;
      }

      // CHECK 3: Match against tables
      const matchedTableIndices = [];
      const claimedKeys = [];
      (activeGameData.tables || []).forEach((tbl, tIdx) => {
        const ansIds = Array.isArray(tbl.answer_player_ids) ? tbl.answer_player_ids : null;
        const matchIdx = tbl.answers.findIndex((a, aIdx) => {
          if (solvedAnswers[tIdx] && solvedAnswers[tIdx].has(aIdx)) return false;
          const aid = ansIds && aIdx < ansIds.length ? ansIds[aIdx] : null;
          return isSamePlayer(matchCandidate, a, aid);
        });
        if (matchIdx !== -1) {
          const match = tbl.answers[matchIdx];
          const matchId = ansIds && matchIdx < ansIds.length ? ansIds[matchIdx] : null;
          matchedTableIndices.push(tIdx);
          claimedKeys.push(`${tIdx}_${matchIdx}`);
          if (!solvedAnswers[tIdx]) solvedAnswers[tIdx] = new Set();
          solvedAnswers[tIdx].add(matchIdx);
          const matchKey = getPlayerKey(match, matchId);
          if (matchKey) guessedPlayers.add(matchKey);
        }
      });

      if (matchedTableIndices.length > 0) {
        // Correct guess!
        const pnpRes = pnpActive
          ? FootyEngineKit.onGuessResult({
              isCorrect: true,
              points: matchedTableIndices.length,
              slotIds: claimedKeys,
              guess: canonicalName,
            })
          : null;
        if (pnpRes?.owner) {
          claimedKeys.forEach((k) => {
            slotOwners[k] = pnpRes.owner;
          });
        }
        const candKey = getPlayerKey(matchCandidate);
        if (candKey) guessedPlayers.add(candKey);
        const totals = getScoreTotals();
        if (typeof FootyUI.trackGuess === 'function') {
          FootyUI.trackGuess({
            guess: canonicalName,
            isCorrect: true,
            isDuplicate: false,
            step: matchedTableIndices[0] + 1,
            target: activeGameData ? activeGameData.excluded_player : '',
            lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
            score: totals.score,
            maxScore: totals.maxScore,
          });
        }
        newlySolvedKeys = new Set(claimedKeys);
        renderTables();
        updateScoreBar();
        persistence.save();

        if (matchedTableIndices.length > 1) {
          FootyUI.toast(
            tr(
              'ab_multi_hit',
              `🔥 MULTI-HIT! ${canonicalName} solved slots in ${matchedTableIndices.length} tables!`,
              { name: canonicalName, count: matchedTableIndices.length }
            ),
            'success'
          );
        } else {
          FootyUI.toast(
            tr('ab_correct_toast', `✅ Correct: ${canonicalName}!`, {
              name: canonicalName,
            }),
            'success'
          );
        }

        // Check win condition (all slots across all tables solved)
        checkWinCondition();
      } else {
        // Incorrect guess
        wrongGuessesCtrl.add(matchCandidate);
        FootyUI.shakeElement?.('fa-guess-panel');
        if (pnpActive) {
          const pnpRes = FootyEngineKit.onGuessResult({
            isCorrect: false,
            guess: canonicalName,
          });
          FootyUI.toast(
            tr('ab_wrong_toast', `${canonicalName} doesn't fit any active table.`, {
              name: canonicalName,
            }),
            'error'
          );
          if (pnpRes?.ended) endGame(false);
          return;
        }
        const totals = getScoreTotals();
        const remainingLives = livesCtrl ? Math.max(0, livesCtrl.get() - 1) : 0;
        if (typeof FootyUI.trackGuess === 'function') {
          FootyUI.trackGuess({
            guess: canonicalName,
            isCorrect: false,
            isDuplicate: false,
            step: 1,
            target: activeGameData ? activeGameData.excluded_player : '',
            lives: remainingLives,
            score: totals.score,
            maxScore: totals.maxScore,
          });
        }
        if (varLifecycle) {
          varLifecycle.handleLifeLoss({
            livesCtrl,
            guessName: canonicalName,
            player_id:
              matchCandidate &&
              typeof matchCandidate === 'object' &&
              matchCandidate.player_id != null
                ? matchCandidate.player_id
                : null,
            onEndGame: () => endGame(false),
            delayMs: 5800,
          });
        } else {
          livesCtrl.lose();
        }
        const isDeadAfterMiss =
          typeof livesCtrl.isDead === 'function' ? livesCtrl.isDead() : livesCtrl.get() <= 0;
        if (!isDeadAfterMiss) {
          persistence.save();
        }

        const criteriaContext = (activeGameData.tables || [])
          .map((t, idx) => `Table ${idx + 1}: ${t.label}`)
          .join(' | ');
        const varPuzzleId =
          puzzleId !== undefined && puzzleId !== null
            ? puzzleId
            : typeof PUZZLE_ID !== 'undefined'
              ? PUZZLE_ID
              : activeGameData && (activeGameData.puzzle_id || activeGameData.puzzle_num)
                ? activeGameData.puzzle_id || activeGameData.puzzle_num
                : puzzleNum;

        FootyUI.showFeedback({
          isCorrect: false,
          title: tr('ab_wrong_title', 'INCORRECT GUESS'),
          message: tr(
            'ab_wrong_msg',
            `${canonicalName} doesn't fit any active table. Lost 1 life.`,
            { name: canonicalName }
          ),
          guess: canonicalName,
          player_id:
            matchCandidate && typeof matchCandidate === 'object' && matchCandidate.player_id != null
              ? matchCandidate.player_id
              : null,
          gameId: GAME_ID,
          puzzleNum: puzzleNum,
          puzzleId: varPuzzleId,
          theme: `Excluded: ${activeGameData.excluded_player}`,
          context: `Tables: ${criteriaContext}. Excluded: ${activeGameData.excluded_player}.`,
          canVar: true,
          livesCtrl,
          onVarAccepted: (res) => handleVarApproved(matchCandidate, res),
          onVarRejected: () => varLifecycle?.handleRejection(),
        });
      }
    }

    function getMatchingTableIndices(matched, res) {
      if (
        !activeGameData ||
        !Array.isArray(activeGameData.tables) ||
        !res ||
        typeof res !== 'object'
      )
        return [];
      if (
        typeof isExcludedPlayer === 'function'
          ? isExcludedPlayer(matched)
          : isSamePlayer(matched, activeGameData.excluded_player)
      ) {
        return [];
      }
      const tables = activeGameData.tables;
      const matchedIndices = [];

      // 1. Direct table_numbers / table_number from VAR API response
      if (res) {
        if (Array.isArray(res.table_numbers) && res.table_numbers.length > 0) {
          res.table_numbers.forEach((num) => {
            const idx = parseInt(num, 10) - 1;
            if (idx >= 0 && idx < tables.length && !matchedIndices.includes(idx)) {
              matchedIndices.push(idx);
            }
          });
          if (matchedIndices.length > 0) return matchedIndices;
        }
        if (
          typeof res.table_number === 'number' ||
          (typeof res.table_number === 'string' && /^\d+$/.test(res.table_number))
        ) {
          const idx = parseInt(res.table_number, 10) - 1;
          if (idx >= 0 && idx < tables.length) {
            return [idx];
          }
        }
      }

      // 2. Regex search in VAR reason or explanation
      const reasonText = [
        res?.reason || '',
        res?.reason_en || '',
        res?.explanation || '',
        res?.stat || '',
      ]
        .join(' ')
        .toLowerCase();

      const explicitTableMatches = [];
      const tableRegex = /(?:table|tabla|tabela)\s*([1-3])/gi;
      let m;
      while ((m = tableRegex.exec(reasonText)) !== null) {
        const idx = parseInt(m[1], 10) - 1;
        if (idx >= 0 && idx < tables.length && !explicitTableMatches.includes(idx)) {
          explicitTableMatches.push(idx);
        }
      }
      if (explicitTableMatches.length > 0) {
        return explicitTableMatches;
      }

      // 3. Player metadata lookup
      const playerObj =
        (typeof allPlayersList !== 'undefined' && Array.isArray(allPlayersList)
          ? allPlayersList.find(
              (p) =>
                normalizePlayerName(p.Name).toLowerCase() ===
                normalizePlayerName(matched).toLowerCase()
            )
          : null) ||
        (typeof FootyUI !== 'undefined' && FootyUI.FootyCatalog
          ? FootyUI.FootyCatalog.findCached('players', matched)
          : null);
      const playerNat = (playerObj?.Nationality || res?.nationality || '').toLowerCase();
      const playerVal =
        playerObj?.MarketValue || (res?.fee_amount ? parseFloat(res.fee_amount) : 0);
      const combinedText = (
        reasonText +
        ' ' +
        (res?.club || '') +
        ' ' +
        (res?.from_club || '') +
        ' ' +
        (res?.to_club || '')
      ).toLowerCase();

      // 4. Score each table based on criteria type and evidence
      const tableScores = tables.map((tbl, idx) => {
        const label = tbl.label.toLowerCase();
        let score = 0;

        // Check A: "Played for BOTH {club_a} & {club_b}"
        const bothMatch =
          label.match(/both\s+(.+?)\s+&\s+(.+?)(?:$|\))/i) ||
          label.match(/tanto en\s+(.+?)\s+como en\s+(.+?)(?:$|\))/i);
        if (bothMatch) {
          const clubA = bothMatch[1].trim().toLowerCase();
          const clubB = bothMatch[2].trim().toLowerCase();
          const hasA = combinedText.includes(clubA);
          const hasB = combinedText.includes(clubB);
          if (hasA && hasB) score += 10;
          else if (hasA || hasB) score += 1;
          else score -= 5;
        }

        // Check B: "Played for {club} (peak market value ≥ €{N}M)"
        const valMatch =
          label.match(/played for\s+(.+?)\s*\(.*?(?:peak|máx).*?€?(\d+)m/i) ||
          label.match(/jugó en\s+(.+?)\s*\(.*?(?:peak|máx).*?€?(\d+)m/i);
        if (valMatch) {
          const club = valMatch[1].trim().toLowerCase();
          const reqValM = parseInt(valMatch[2], 10);
          const reqVal = reqValM * 1_000_000;
          const hasClub = combinedText.includes(club);
          const meetsVal = playerVal >= reqVal || combinedText.includes(reqValM + 'm');
          if (hasClub && meetsVal) score += 10;
          else if (hasClub) score += 4;
          else score -= 5;
        }

        // Check C: "{Nationality} with {N}+ career goals"
        const goalsMatch =
          label.match(/with\s+(\d+)\+\s*career goals/i) || label.match(/con\s+(\d+)\+\s*goles/i);
        if (goalsMatch) {
          const reqGoals = parseInt(goalsMatch[1], 10);
          const natInLabel = label.split(/\s+/)[0];
          const natStem = natInLabel.slice(0, 4);
          const natMatches =
            playerNat && (playerNat.includes(natStem) || playerNat.includes(natInLabel));
          const hasGoalsMention =
            combinedText.includes('goal') ||
            combinedText.includes('gol') ||
            (res?.goals && res.goals >= reqGoals);
          if (natMatches && hasGoalsMention) score += 10;
          else if (natMatches) score += 5;
          else if (playerNat && !natMatches) score -= 20; // Disqualifier: distinct different nationality
        }

        // Check D: "{Nationality} who played for {club}"
        const natClubMatch =
          label.match(/^(.+?)\s+who played for\s+(.+?)$/i) ||
          label.match(/^(.+?)\s+que jugó en\s+(.+?)$/i);
        if (natClubMatch) {
          const natName = natClubMatch[1].trim().toLowerCase();
          const natStem = natName.slice(0, 4);
          const club = natClubMatch[2].trim().toLowerCase();
          const hasClub = combinedText.includes(club);
          const hasNat = playerNat.includes(natStem) || combinedText.includes(natName);
          if (hasClub && hasNat) score += 10;
          else if (hasClub) score += 4;
          else if (playerNat && !hasNat) score -= 20;
        }

        // Exact player matches from table answers
        tbl.answers.forEach((ans) => {
          if (
            normalizePlayerName(ans).toLowerCase() === normalizePlayerName(matched).toLowerCase()
          ) {
            score += 50;
          }
        });

        return { idx, score };
      });

      const validScores = tableScores.filter((ts) => ts.score > 0);
      if (validScores.length > 0) {
        validScores.sort((a, b) => b.score - a.score);
        const topScore = validScores[0].score;
        return validScores.filter((ts) => ts.score >= topScore - 1).map((ts) => ts.idx);
      }

      // 5. Fail closed if no valid table matched
      return [];
    }

    function handleVarApproved(matched, res) {
      const tr = (k, fb, v) =>
        typeof FootyI18n !== 'undefined' && typeof FootyI18n.tr === 'function'
          ? FootyI18n.tr(k, fb, v)
          : fb;
      if (typeof FootyEngineKit !== 'undefined' && FootyEngineKit.isPassAndPlayActive()) {
        return false;
      }
      const applyApproval = () => {
        if (!res || typeof res !== 'object' || res.accepted === false) return false;
        const assignedTableIndices = getMatchingTableIndices(matched, res);
        if (!Array.isArray(assignedTableIndices) || assignedTableIndices.length === 0) {
          return false;
        }

        const cleanName = (v) =>
          typeof stripAllSuffix === 'function' ? stripAllSuffix(v) : String(v || '').trim();
        const normPid = (v) =>
          typeof normalizePlayerId === 'function'
            ? normalizePlayerId(v)
            : v !== undefined && v !== null && String(v).trim() && String(v).trim() !== '0'
              ? String(v).trim()
              : null;
        const matchedName =
          matched && typeof matched === 'object'
            ? cleanName(matched.Name || matched.name || '')
            : cleanName(matched);
        const matchedObjPid =
          matched && typeof matched === 'object' ? normPid(matched.player_id) : null;
        const resPid = normPid(res.player_id);
        const matchedRawPid =
          matchedObjPid !== null ? matched.player_id : resPid !== null ? res.player_id : null;
        const matchedPid = matchedObjPid || resPid;

        livesCtrl.add(1, 'var');
        if (wrongGuessesCtrl && typeof wrongGuessesCtrl.delete === 'function') {
          wrongGuessesCtrl.delete(matched);
        }

        const varClaimedKeys = [];
        assignedTableIndices.forEach((tIdx) => {
          const targetTable = activeGameData.tables[tIdx];
          if (!targetTable) return;

          let ansIds = Array.isArray(targetTable.answer_player_ids)
            ? targetTable.answer_player_ids
            : null;
          const existingIdx = targetTable.answers.findIndex((a, aIdx) => {
            const aid = ansIds && aIdx < ansIds.length ? ansIds[aIdx] : null;
            return isSamePlayer(matched, a, aid);
          });
          if (existingIdx !== -1) {
            if (matchedPid && ansIds && !normPid(ansIds[existingIdx])) {
              ansIds[existingIdx] = matchedRawPid;
            }
            if (!solvedAnswers[tIdx]) solvedAnswers[tIdx] = new Set();
            solvedAnswers[tIdx].add(existingIdx);
            varClaimedKeys.push(`${tIdx}_${existingIdx}`);
          } else {
            // Append new approved player to table answers rather than replacing
            if (!ansIds && matchedPid) {
              ansIds = targetTable.answer_player_ids = targetTable.answers.map(() => null);
            }
            if (ansIds) while (ansIds.length < targetTable.answers.length) ansIds.push(null);
            const newIdx = targetTable.answers.length;
            targetTable.answers.push(matchedName);
            if (ansIds) ansIds.push(matchedPid ? matchedRawPid : null);
            targetTable.answer_count = targetTable.answers.length;
            if (!solvedAnswers[tIdx]) solvedAnswers[tIdx] = new Set();
            solvedAnswers[tIdx].add(newIdx);
            varClaimedKeys.push(`${tIdx}_${newIdx}`);
          }
        });
        newlySolvedKeys = new Set(varClaimedKeys);

        const guessKey =
          typeof getPlayerKey === 'function'
            ? getPlayerKey(matched, matchedRawPid)
            : matchedPid || normalizePlayerName(matchedName);
        if (guessKey) guessedPlayers.add(guessKey);

        if (assignedTableIndices.length > 1) {
          FootyUI.toast(
            tr(
              'ab_var_multi',
              `🔥 VAR Overruled: "${matchedName}" solved slots in ${assignedTableIndices.length} tables!`,
              { name: matchedName, count: assignedTableIndices.length }
            ),
            'success'
          );
        } else {
          const tblNum = assignedTableIndices[0] + 1;
          FootyUI.toast(
            tr('ab_var_single', `✅ VAR Overruled: "${matchedName}" added to Table ${tblNum}!`, {
              name: matchedName,
              num: tblNum,
            }),
            'success'
          );
        }

        renderTables();
        updateScoreBar();
        persistence.save();
        checkWinCondition();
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

    function computeAnyoneButRarity() {
      if (
        typeof FootyEngineKit === 'undefined' ||
        typeof FootyEngineKit.computeRaritySummary !== 'function'
      ) {
        return {};
      }
      const picks = [];
      const slotPicks = {};
      let totalSlots = 0;
      const buckets = activeGameData && activeGameData.rarity_buckets;
      (activeGameData && activeGameData.tables ? activeGameData.tables : []).forEach((tbl, idx) => {
        const answers = tbl.answers || [];
        totalSlots += answers.length;
        const solvedSet = solvedAnswers[idx];
        if (solvedSet && solvedSet.size > 0) {
          const tablePicks = [];
          const lookupWeight =
            typeof FootyEngineKit.createRarityLookup === 'function'
              ? FootyEngineKit.createRarityLookup(answers, tbl.rarity_weights, buckets)
              : (name) =>
                  FootyEngineKit.lookupPlayerRarityWeight(
                    name,
                    answers,
                    tbl.rarity_weights,
                    buckets
                  );
          solvedSet.forEach((slotEntry) => {
            const name = typeof slotEntry === 'number' ? answers[slotEntry] : slotEntry;
            if (!name) return;
            tablePicks.push(name);
            const w =
              typeof slotEntry === 'number' &&
              typeof FootyEngineKit.getRarityWeightAtIndex === 'function'
                ? FootyEngineKit.getRarityWeightAtIndex(slotEntry, tbl.rarity_weights, buckets)
                : lookupWeight(name);
            picks.push({
              slotKey: String(idx),
              name,
              weight: w,
              label: getLocalizedTableLabel(tbl),
              candidates: answers,
              weightStr: tbl.rarity_weights,
              buckets,
            });
          });
          if (tablePicks.length > 0) {
            slotPicks[String(idx)] = tablePicks;
          }
        }
      });
      return {
        ...FootyEngineKit.computeRaritySummary(picks, totalSlots, { buckets }),
        slotPicks,
      };
    }

    function checkWinCondition() {
      if (!activeGameData) return;
      let allFilled = true;
      (activeGameData.tables || []).forEach((tbl, idx) => {
        const solvedSet = solvedAnswers[idx] || new Set();
        if (solvedSet.size < tbl.answers.length) {
          allFilled = false;
        }
      });

      if (allFilled) {
        endGame(true);
      }
    }

    function endGame(won) {
      if (varLifecycle) varLifecycle.clearPendingLoss();
      if (gameOver) return;
      gameOver = true;
      wrongGuessesCtrl?.refreshVarButtons?.();

      // Hide guess panel, add life button, and give up button
      const guessPanel = document.getElementById('fa-guess-panel');
      if (guessPanel) guessPanel.classList.add('hidden');
      const addLifeBtn = document.getElementById('add-life-btn');
      if (addLifeBtn) addLifeBtn.classList.add('hidden');
      const giveUpBtn = document.getElementById('give-up-btn');
      if (giveUpBtn) giveUpBtn.classList.add('hidden');

      // Calculate total score
      let totalTarget = 0;
      let totalSolved = 0;
      (activeGameData.tables || []).forEach((tbl, idx) => {
        totalTarget += tbl.answers.length;
        totalSolved += solvedAnswers[idx] ? solvedAnswers[idx].size : 0;
      });

      const isFullWin = won && totalSolved === totalTarget;
      const isPartial = !isFullWin && totalSolved > 0;
      const outcome = isFullWin ? 'win' : isPartial ? 'partial' : 'loss';

      if (FootyEngineKit.isPassAndPlayActive()) {
        renderTables();
        updateScoreBar();
        FootyEngineKit.onMatchEnd({ reason: isFullWin ? 'board_cleared' : 'lives_exhausted' });
        return;
      }

      // Save completed state snapshot to localStorage so refresh shows exact progress
      const serializableSolved = {};
      for (const key in solvedAnswers) {
        serializableSolved[key] = Array.from(solvedAnswers[key]);
      }
      const completedSnapshot = {
        puzzleNum,
        solvedAnswers: serializableSolved,
        guessedPlayers: Array.from(guessedPlayers),
        hints: Array.from(revealedHints),
        lives: livesCtrl ? livesCtrl.get() : 0,
        wrongGuesses: wrongGuessesCtrl ? wrongGuessesCtrl.getAll() : [],
        tables: (activeGameData.tables || []).map((t) => {
          const entry = {
            label: getLocalizedTableLabel(t),
            answers: t.answers,
          };
          if (Array.isArray(t.answer_player_ids)) {
            entry.answer_player_ids = t.answer_player_ids.slice();
          }
          return entry;
        }),
        outcome: outcome,
        totalSolved: totalSolved,
        totalTarget: totalTarget,
        won: isFullWin,
        isPartial: isPartial,
      };
      const leagueScope = FootyEngineKit.getLeagueScope(GAME_ID);
      const stateKey = `footy_v2_${GAME_ID}${leagueScope}_completed_${puzzleNum}${isBackInTime ? '_bit' : ''}`;
      FootyEngineKit.writeJsonStorage(stateKey, completedSnapshot, GAME_ID);

      // Reveal all answers in tables
      renderTables();
      updateScoreBar();

      const stats = storage.recordResult(
        puzzleNum,
        isFullWin,
        totalSolved,
        totalTarget,
        isBackInTime,
        outcome
      );

      const bitLinks = FootyUI.buildBackInTimeLinks(GAME_ID, maxBackDays, storage, puzzleNum);

      showEndgameModal({
        isFullWin,
        isPartial,
        outcome,
        totalSolved,
        totalTarget,
        stats,
        bitLinks,
      });
    }

    function hydrateSnapshot(saved) {
      if (saved) {
        if (saved.tables && Array.isArray(saved.tables)) {
          saved.tables.forEach((t, i) => {
            if (activeGameData.tables[i] && Array.isArray(t.answers)) {
              activeGameData.tables[i].answers = t.answers;
              activeGameData.tables[i].answer_count = t.answers.length;
              if (Array.isArray(t.answer_player_ids)) {
                activeGameData.tables[i].answer_player_ids = t.answer_player_ids.slice();
              }
            }
          });
        }
        if (saved.solvedAnswers) {
          for (const key in saved.solvedAnswers) {
            const tblIdx = Number(key);
            const tbl =
              activeGameData && Array.isArray(activeGameData.tables)
                ? activeGameData.tables[tblIdx]
                : null;
            const answers = tbl && Array.isArray(tbl.answers) ? tbl.answers : [];
            const restoredSet = new Set();
            const rawEntries = Array.isArray(saved.solvedAnswers[key])
              ? saved.solvedAnswers[key]
              : [];
            rawEntries.forEach((entry) => {
              if (typeof entry === 'number' && Number.isInteger(entry)) {
                if (entry >= 0 && entry < answers.length) {
                  restoredSet.add(entry);
                }
              } else if (typeof entry === 'string') {
                let matchIdx = answers.findIndex(
                  (a, sIdx) => !restoredSet.has(sIdx) && a === entry
                );
                if (matchIdx === -1) {
                  const normEntry = normalizePlayerName(entry);
                  matchIdx = answers.findIndex(
                    (a, sIdx) => !restoredSet.has(sIdx) && normalizePlayerName(a) === normEntry
                  );
                }
                if (matchIdx !== -1) {
                  restoredSet.add(matchIdx);
                }
              }
            });
            solvedAnswers[key] = restoredSet;
          }
        }
        if (Array.isArray(saved.guessedPlayers)) {
          guessedPlayers = restoreGuessedKeys(saved.guessedPlayers);
        }
        if (Array.isArray(saved.hints)) {
          revealedHints = new Set(saved.hints);
        }
        if (typeof saved.lives === 'number' && livesCtrl) {
          livesCtrl.set(saved.lives);
        }
        if (Array.isArray(saved.wrongGuesses) && wrongGuessesCtrl) {
          wrongGuessesCtrl.restore(saved.wrongGuesses);
        }
      }

      renderTables();
      updateScoreBar();
    }

    function showEndgameModal({
      isFullWin,
      isPartial,
      outcome,
      totalSolved,
      totalTarget,
      stats,
      bitLinks,
      isRestore,
    }) {
      let modalTitle = tr('ab_over_title', 'PUZZLE OVER!');
      let modalMsg = tr(
        'ab_over_msg',
        `You solved ${totalSolved} of ${totalTarget} qualifying slots.`,
        { solved: totalSolved, total: totalTarget }
      );

      if (isFullWin) {
        modalTitle = tr('ab_win_title', 'ALL TABLES CONQUERED!');
        modalMsg = tr('ab_win_msg', 'Brilliant! You found all qualifying players!');
      } else if (isPartial) {
        modalTitle = tr('ab_partial_title', 'TABLES SURVIVED!');
        modalMsg = tr(
          'ab_partial_msg',
          `Solid effort! You completed over 50% of the targets (${totalSolved}/${totalTarget})!`,
          { solved: totalSolved, total: totalTarget }
        );
      }

      modal.show({
        gameId: GAME_ID,
        puzzleNum: puzzleNum,
        won: isFullWin,
        outcome: outcome,
        isPartial: isPartial,
        ...(isRestore !== undefined ? { isRestore } : {}),
        title: modalTitle,
        message: modalMsg,
        score: totalSolved,
        maxScore: totalTarget,
        lives: livesCtrl ? livesCtrl.get() : 0,
        initialLives: INITIAL_LIVES,
        targetName: activeGameData.excluded_player,
        customEmojiGrid: buildAnyoneButEmojiGrid(),
        streak: stats.streak || 0,
        backInTimeLinks: bitLinks,
        ...computeAnyoneButRarity(),
      });
    }

    function buildAnyoneButEmojiGrid() {
      return (activeGameData.tables || [])
        .map((tbl, idx) => {
          const s = solvedAnswers[idx] ? solvedAnswers[idx].size : 0;
          const tot = tbl.answers.length || 1;
          const pct = s / tot;
          if (pct === 1) return '🟩';
          if (pct >= 0.5) return '🟨';
          return '⬛';
        })
        .join('');
    }
  }
);
