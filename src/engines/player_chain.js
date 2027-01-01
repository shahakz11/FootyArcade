// ── Global Game Variables ─────────────────────────────
const tr = (key, fallback, vars) => {
  if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.tr === 'function') {
    return FootyI18n.tr(key, fallback, vars);
  }
  if (!vars || typeof fallback !== 'string') return fallback;
  return fallback.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
};
const GAME_ID = 'player_chain';
const INITIAL_LIVES = 5;
FootyUI.bootGamePermalink(
  {
    gameId: GAME_ID,
    embeddedData: typeof DAILY_CHAIN_GAME !== 'undefined' ? DAILY_CHAIN_GAME : null,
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
    const allPlayersList = typeof ALL_PLAYERS !== 'undefined' ? [...ALL_PLAYERS] : [];
    const allPlayersMap = new Map();
    const allPlayersIdMap = new Map();

    function indexPlayerInMap(player) {
      if (!player || typeof player !== 'object') return;
      const pid =
        player.player_id != null && String(player.player_id).trim() !== ''
          ? String(player.player_id).trim()
          : null;
      if (pid && !allPlayersIdMap.has(pid)) {
        allPlayersIdMap.set(pid, player);
      }
      const rawName = player.Name || player.name || player.player_name || '';
      const normName = FootyUI.normalizeStr(rawName);
      if (normName && !allPlayersMap.has(normName)) {
        allPlayersMap.set(normName, player);
      }
      const aliases = Array.isArray(player.Aliases)
        ? player.Aliases
        : Array.isArray(player.aliases)
          ? player.aliases
          : null;
      if (aliases) {
        for (let i = 0; i < aliases.length; i++) {
          const normAlias = FootyUI.normalizeStr(aliases[i]);
          if (normAlias && !allPlayersMap.has(normAlias)) {
            allPlayersMap.set(normAlias, player);
          }
        }
      }
    }

    allPlayersList.forEach(indexPlayerInMap);

    function ensureTargetPlayerIndexed(gameData) {
      if (!gameData || !gameData.target_player) return;
      const targetPid =
        gameData.target_player_id != null && String(gameData.target_player_id).trim() !== ''
          ? gameData.target_player_id
          : null;
      const normTarget = FootyUI.normalizeStr(gameData.target_player);
      const hasTarget =
        targetPid !== null
          ? allPlayersIdMap.has(String(targetPid).trim())
          : Boolean(normTarget) && allPlayersMap.has(normTarget);
      if (normTarget && !hasTarget) {
        const targetObj = {
          Name: gameData.target_player,
          Nationality: gameData.target_nationality || '',
          Position: gameData.target_position || 'Player',
          MarketValue: 50000000,
        };
        if (targetPid !== null) targetObj.player_id = targetPid;
        allPlayersList.push(targetObj);
        indexPlayerInMap(targetObj);
      }
    }
    ensureTargetPlayerIndexed(activeGameData);

    const stepValidIndexCache = new WeakMap();
    const lazyNamePoolCache = new Map();

    function normalizePidValue(raw) {
      if (raw == null) return null;
      if (typeof raw === 'string') {
        const len = raw.length;
        if (len === 0) return null;
        if (raw.charCodeAt(0) > 32 && raw.charCodeAt(len - 1) > 32) return raw;
        const trimmed = raw.trim();
        return trimmed.length > 0 ? trimmed : null;
      }
      if (typeof raw === 'number') {
        return Number.isFinite(raw) ? String(raw) : null;
      }
      const trimmed = String(raw).trim();
      return trimmed.length > 0 ? trimmed : null;
    }

    function isCompactStep(step) {
      return Boolean(
        step &&
        typeof step === 'object' &&
        !Array.isArray(step.valid_players) &&
        (Array.isArray(step.valid_id_deltas) ||
          Array.isArray(step.valid_custom_ids) ||
          Array.isArray(step.valid_names_no_id))
      );
    }

    function getStepValidIndex(step) {
      if (!step || typeof step !== 'object') {
        return {
          byId: new Set(),
          idToWeightIdx: new Map(),
          noIdWeightOffset: 0,
          byNormNoId: new Map(),
          byNorm: new Map(),
          objects: [],
          hasStringWithoutId: false,
          normBuilt: true,
        };
      }
      let cached = stepValidIndexCache.get(step);
      if (cached) return cached;

      const byId = new Set();
      const idToWeightIdx = new Map();
      const objects = [];
      let hasStringWithoutId = false;
      let weightIdx = 0;

      if (Array.isArray(step.valid_id_deltas)) {
        let acc = 0;
        for (let i = 0; i < step.valid_id_deltas.length; i++) {
          const delta = Number(step.valid_id_deltas[i]);
          if (Number.isFinite(delta)) {
            acc += delta;
            const pidStr = String(acc);
            byId.add(pidStr);
            if (!idToWeightIdx.has(pidStr)) idToWeightIdx.set(pidStr, weightIdx);
          }
          weightIdx++;
        }
      }

      if (Array.isArray(step.valid_custom_ids)) {
        for (let i = 0; i < step.valid_custom_ids.length; i++) {
          const cid = normalizePidValue(step.valid_custom_ids[i]);
          if (cid !== null) {
            byId.add(cid);
            if (!idToWeightIdx.has(cid)) idToWeightIdx.set(cid, weightIdx);
          }
          weightIdx++;
        }
      }

      const noIdWeightOffset = weightIdx;
      if (Array.isArray(step.valid_names_no_id) && step.valid_names_no_id.length > 0) {
        hasStringWithoutId = true;
      }

      const list = Array.isArray(step.valid_players) ? step.valid_players : [];
      const ids = Array.isArray(step.valid_player_ids) ? step.valid_player_ids : null;
      const idsLen = ids ? ids.length : 0;
      for (let i = 0; i < list.length; i++) {
        const entry = list[i];
        let normPid = i < idsLen ? normalizePidValue(ids[i]) : null;
        if (typeof entry === 'string') {
          if (normPid !== null) {
            byId.add(normPid);
            if (!idToWeightIdx.has(normPid)) idToWeightIdx.set(normPid, i);
          } else {
            hasStringWithoutId = true;
          }
        } else if (entry && typeof entry === 'object') {
          if (normPid === null) normPid = normalizePidValue(entry.player_id);
          if (normPid !== null) {
            byId.add(normPid);
            if (!idToWeightIdx.has(normPid)) idToWeightIdx.set(normPid, i);
          }
          objects.push(entry);
        }
      }
      cached = {
        byId,
        idToWeightIdx,
        noIdWeightOffset,
        byNormNoId: null,
        byNorm: null,
        objects,
        hasStringWithoutId,
        normBuilt: false,
      };
      stepValidIndexCache.set(step, cached);
      return cached;
    }

    function ensureStepNormIndex(step, stepIndex) {
      if (stepIndex.normBuilt) return stepIndex;
      const byNormNoId = new Map();
      const byNorm = new Map();
      if (Array.isArray(step.valid_names_no_id)) {
        for (let i = 0; i < step.valid_names_no_id.length; i++) {
          const entry = step.valid_names_no_id[i];
          if (typeof entry !== 'string') continue;
          const norm = FootyUI.normalizeStr(entry);
          if (!norm) continue;
          if (!byNormNoId.has(norm)) byNormNoId.set(norm, entry);
          if (!byNorm.has(norm)) byNorm.set(norm, entry);
        }
      }
      const list = Array.isArray(step.valid_players) ? step.valid_players : [];
      const ids = Array.isArray(step.valid_player_ids) ? step.valid_player_ids : null;
      const idsLen = ids ? ids.length : 0;
      for (let i = 0; i < list.length; i++) {
        const entry = list[i];
        if (typeof entry !== 'string') continue;
        const rawPid = i < idsLen ? ids[i] : null;
        const normPid = normalizePidValue(rawPid);
        const norm = FootyUI.normalizeStr(entry);
        if (!norm) continue;
        if (normPid !== null) {
          if (!byNorm.has(norm)) {
            byNorm.set(norm, { Name: entry, player_id: rawPid });
          }
        } else {
          if (!byNormNoId.has(norm)) {
            byNormNoId.set(norm, entry);
          }
          if (!byNorm.has(norm)) {
            byNorm.set(norm, entry);
          }
        }
      }
      stepIndex.byNormNoId = byNormNoId;
      stepIndex.byNorm = byNorm;
      stepIndex.normBuilt = true;
      return stepIndex;
    }

    function isPlayerInStep(candidate, step) {
      if (!candidate || !step) return false;
      const stepIndex = getStepValidIndex(step);
      const isObj = typeof candidate === 'object';
      const candPid = isObj ? normalizePidValue(candidate.player_id) : null;
      if (candPid !== null && stepIndex.byId.has(candPid)) return true;

      if (candPid === null || stepIndex.hasStringWithoutId) {
        const rawName = isObj
          ? candidate.Name || candidate.name || candidate.player_name || ''
          : String(candidate);
        if (rawName) {
          ensureStepNormIndex(step, stepIndex);
          const normLookup = candPid !== null ? stepIndex.byNormNoId : stepIndex.byNorm;
          const normName = FootyUI.normalizeStr(rawName);
          if (normName && normLookup.has(normName)) return true;
          const aliases =
            isObj && Array.isArray(candidate.Aliases || candidate.aliases)
              ? candidate.Aliases || candidate.aliases
              : null;
          if (aliases) {
            for (let i = 0; i < aliases.length; i++) {
              const normAlias = FootyUI.normalizeStr(aliases[i]);
              if (normAlias && normLookup.has(normAlias)) return true;
            }
          }
        }
      }
      if (stepIndex.objects.length > 0) {
        return stepIndex.objects.some((entry) => FootyUI.isPlayerMatch(candidate, entry));
      }
      return false;
    }

    function resolveStepBenchmarks(step, buckets) {
      if (
        step &&
        step.rarity_benchmarks &&
        typeof step.rarity_benchmarks === 'object' &&
        (step.rarity_benchmarks.mostPopular || step.rarity_benchmarks.rarestPossible)
      ) {
        return step.rarity_benchmarks;
      }
      if (
        typeof FootyEngineKit !== 'undefined' &&
        typeof FootyEngineKit.getSlotRarityBenchmarks === 'function' &&
        step &&
        Array.isArray(step.valid_players)
      ) {
        return FootyEngineKit.getSlotRarityBenchmarks(
          step.valid_players,
          step.rarity_weights,
          buckets
        );
      }
      return null;
    }

    function resolveGuessedPlayerId(rec) {
      if (!rec) return null;
      const directPid = normalizePidValue(rec.guessedId);
      if (directPid !== null) return directPid;
      if (!rec.guessed) return null;
      const normGuessed = FootyUI.normalizeStr(rec.guessed);
      if (!normGuessed) return null;
      for (let i = 0; i < guessedPlayers.length; i++) {
        const g = guessedPlayers[i];
        if (!g || typeof g !== 'object') continue;
        const gPid = normalizePidValue(g.player_id);
        if (gPid === null) continue;
        const gName = g.Name || g.name || g.player_name || '';
        if (FootyUI.normalizeStr(gName) === normGuessed) return gPid;
      }
      const catalogMatch = allPlayersMap.get(normGuessed);
      return catalogMatch ? normalizePidValue(catalogMatch.player_id) : null;
    }

    function resolveStepPlayerRarityWeight(step, rec, buckets) {
      if (!step || !rec || !rec.guessed || typeof FootyEngineKit === 'undefined') return null;
      const weightStr = step.rarity_weights;
      if (
        isCompactStep(step) &&
        typeof weightStr === 'string' &&
        weightStr.length > 0 &&
        typeof FootyEngineKit.getRarityWeightAtIndex === 'function'
      ) {
        const stepIndex = getStepValidIndex(step);
        const pid = resolveGuessedPlayerId(rec);
        if (pid !== null && stepIndex.idToWeightIdx.has(pid)) {
          return FootyEngineKit.getRarityWeightAtIndex(
            stepIndex.idToWeightIdx.get(pid),
            weightStr,
            buckets
          );
        }
        if (Array.isArray(step.valid_names_no_id) && step.valid_names_no_id.length > 0) {
          const normGuessed = FootyUI.normalizeStr(rec.guessed);
          for (let i = 0; i < step.valid_names_no_id.length; i++) {
            if (FootyUI.normalizeStr(step.valid_names_no_id[i]) === normGuessed) {
              return FootyEngineKit.getRarityWeightAtIndex(
                stepIndex.noIdWeightOffset + i,
                weightStr,
                buckets
              );
            }
          }
        }
        return null;
      }
      if (
        Array.isArray(step.valid_players) &&
        typeof FootyEngineKit.lookupPlayerRarityWeight === 'function'
      ) {
        return FootyEngineKit.lookupPlayerRarityWeight(
          rec.guessed,
          step.valid_players,
          weightStr,
          buckets
        );
      }
      return null;
    }

    function resolveNamePoolUrl(poolRef) {
      const poolId = typeof poolRef === 'string' ? poolRef : poolRef && poolRef.id;
      if (!poolId) return '';
      const poolHash =
        typeof poolRef === 'object' && poolRef ? poolRef.v || poolRef.hash || '' : '';
      let base = '/games/pools';
      try {
        const assetPrefix =
          typeof document !== 'undefined' &&
          document.body &&
          typeof document.body.getAttribute === 'function'
            ? document.body.getAttribute('data-asset-prefix') || ''
            : '';
        if (assetPrefix) {
          base = `${assetPrefix}games/pools`;
        } else {
          const pathname =
            typeof window !== 'undefined' && window.location && window.location.pathname
              ? window.location.pathname
              : '';
          const localePrefix =
            typeof FootyI18n !== 'undefined' && typeof FootyI18n.getLocalePrefix === 'function'
              ? FootyI18n.getLocalePrefix()
              : '';
          if (
            pathname.includes('/es/games/') ||
            pathname.includes('/pt/games/') ||
            (localePrefix && pathname.includes(`${localePrefix}/games/`))
          ) {
            base = '../../games/pools';
          } else if (pathname.includes('/games/')) {
            base = '../games/pools';
          }
        }
      } catch (_) {}
      const q = poolHash ? `?v=${encodeURIComponent(poolHash)}` : '';
      return `${base}/${encodeURIComponent(poolId)}.json${q}`;
    }

    function loadStepValidNamesPool(step) {
      if (Array.isArray(step.valid_players)) {
        return Promise.resolve({
          names: step.valid_players,
          rarityWeights: typeof step.rarity_weights === 'string' ? step.rarity_weights : '',
        });
      }
      const poolRef = step && step.valid_names_pool;
      const poolId = typeof poolRef === 'string' ? poolRef : poolRef && poolRef.id;
      if (!poolId) {
        const fallbackNames = Array.isArray(step && step.valid_names_no_id)
          ? step.valid_names_no_id.slice()
          : [];
        return Promise.resolve({ names: fallbackNames, rarityWeights: '' });
      }
      const poolHash =
        typeof poolRef === 'object' && poolRef ? poolRef.v || poolRef.hash || '' : '';
      const cacheKey = `${poolId}|${poolHash}`;
      if (lazyNamePoolCache.has(cacheKey)) {
        return lazyNamePoolCache.get(cacheKey);
      }
      const url = resolveNamePoolUrl(poolRef);
      if (!url || typeof fetch !== 'function') {
        return Promise.reject(new Error('Fetch unavailable for valid_names_pool'));
      }
      const reqPromise = Promise.resolve()
        .then(() => fetch(url))
        .then((res) => {
          if (!res || !res.ok) {
            throw new Error(`HTTP ${res ? res.status : 'ERR'}`);
          }
          return res.json();
        })
        .then((payload) => {
          if (Array.isArray(payload)) {
            return { names: payload, rarityWeights: '' };
          }
          if (payload && Array.isArray(payload.names)) {
            return {
              names: payload.names,
              rarityWeights:
                typeof payload.rarity_weights === 'string' ? payload.rarity_weights : '',
            };
          }
          throw new Error('Invalid valid_names_pool payload');
        })
        .catch((err) => {
          lazyNamePoolCache.delete(cacheKey);
          throw err;
        });
      lazyNamePoolCache.set(cacheKey, reqPromise);
      return reqPromise;
    }
    const puzzleId =
      _bootPuzzleId !== undefined
        ? _bootPuzzleId
        : typeof activeGameData !== 'undefined' &&
            activeGameData &&
            (activeGameData.puzzle_id || activeGameData.puzzle_num)
          ? activeGameData.puzzle_id || activeGameData.puzzle_num
          : puzzleNum;
    const initialPuzzleId = puzzleId;
    let activePuzzleId = puzzleId;
    const gameNote = typeof GAME_NOTE !== 'undefined' ? GAME_NOTE : '';

    // Session State
    let activeStepIndex = 0;
    let newlySolvedStepIdx = null;
    let guessedPlayers = [];
    let stepRecords = [];
    let gameOver = false;
    const varLifecycle =
      typeof FootyUI !== 'undefined' && typeof FootyUI.createVarLifecycleController === 'function'
        ? FootyUI.createVarLifecycleController({
            isGameOver: () => gameOver,
            getLivesCtrl: () => livesCtrl,
            onEndGame: () => endGame(false, false),
            onPendingLossStart: () => persistence.savePendingLoss(),
            onPendingLossClear: () => persistence.clearPendingLoss(),
          })
        : null;
    let didInstantWin = false;

    // FootyUI Controller Instances
    let dropdown, livesCtrl, wrongGuesses, modal, storage;

    const persistence = FootyEngineKit.createPersistenceLifecycle({
      storage: () => storage,
      gameId: GAME_ID,
      puzzleNum: () => puzzleNum,
      isBackInTime: () => isBackInTime,
      maxBackDays: () => maxBackDays,
      isGameOver: () => gameOver,
      varLifecycle: () => varLifecycle,
      onPendingLoss: () => endGame(false, false),
      buildState: () => {
        const hints = [];
        const natBadge = document.getElementById('player-nat-badge');
        if (natBadge && !natBadge.classList.contains('hidden')) {
          hints.push('nat');
        }
        const posBadge = document.getElementById('player-pos-badge');
        if (posBadge && !posBadge.classList.contains('hidden')) {
          hints.push('pos');
        }
        return {
          activeStepIndex: activeStepIndex,
          lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
          guessedPlayers: guessedPlayers,
          stepRecords: stepRecords,
          revealedHints: hints,
          wrongGuesses: wrongGuesses ? wrongGuesses.getAll() : [],
        };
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
          if (saved.revealedHints.includes('nat')) {
            document.getElementById('hint-nat-btn')?.classList.add('hidden');
            document.getElementById('player-nat-badge')?.classList.remove('hidden');
          }
          if (saved.revealedHints.includes('pos')) {
            document.getElementById('hint-pos-btn')?.classList.add('hidden');
            document.getElementById('player-pos-badge')?.classList.remove('hidden');
          }
        }
        if (Array.isArray(saved.wrongGuesses) && wrongGuesses) {
          wrongGuesses.restore(saved.wrongGuesses);
          const wrongEl = document.getElementById('wrong-count');
          if (wrongEl)
            wrongEl.textContent = document.querySelectorAll('#wrong-guesses-container > *').length;
        }

        renderChainUI();
        if (activeStepIndex < activeGameData.steps.length) {
          updateActiveStepPanel();
        }
      },
      onAlreadyPlayed: (result, { isRestore, stats, bitLinks }) => {
        gameOver = true;
        didInstantWin = result.won && result.score === activeGameData.total_steps;

        const leagueScope = FootyEngineKit.getLeagueScope(GAME_ID);
        const stepKey = `player_chain${leagueScope}_steps_${isBackInTime ? 'bit_' : ''}${puzzleNum}`;
        const savedSteps = FootyEngineKit.readJsonStorage(stepKey);
        if (savedSteps) stepRecords = savedSteps;
        const guessKey = `player_chain${leagueScope}_guessed_${isBackInTime ? 'bit_' : ''}${puzzleNum}`;
        const savedGuesses = FootyEngineKit.readJsonStorage(guessKey);
        if (savedGuesses) guessedPlayers = savedGuesses;

        revealMysteryPlayerCard();

        renderChainUI();
        showEndGameSummary(result.won);

        const guessPanel = document.getElementById('fa-guess-panel');
        if (guessPanel) guessPanel.style.display = 'none';
        const addLifeBtn = document.getElementById('add-life-btn');
        if (addLifeBtn) addLifeBtn.classList.add('hidden');

        const bestEl = document.getElementById('modal-best');
        if (bestEl) bestEl.textContent = stats.bestStreak || 0;

        const isPartial =
          result.outcome === 'partial' ||
          (!result.won && result.score > 0 && result.score < activeGameData.total_steps);
        const outcome = result.outcome || (result.won ? 'win' : isPartial ? 'partial' : 'loss');

        modal.show(
          buildResultModalPayload({
            isRestore,
            won: result.won,
            score: result.score,
            outcome,
            isPartial,
            didInstantWin,
            stats,
            bitLinks,
          })
        );

        if (bitLinks.length) document.getElementById('bit-wrapper')?.classList.remove('hidden');
      },
    });

    FootyEngineKit.onReady(() => {
      const ui = FootyEngineKit.createStandardUI({
        gameId: GAME_ID,
        accentColor: '#38bdf8',
        wrongGuesses: true,
        lives: {
          initial: INITIAL_LIVES,
          addBtnId: 'add-life-btn',
          isGameOver: () => gameOver,
          onDead: () => {
            if ((!varLifecycle || !varLifecycle.isAutoDeadSuppressed()) && !gameOver) {
              endGame(false, false);
            }
          },
        },
        modal: {
          extraInfoId: 'modal-player-name',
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

      // Unified autocomplete component with proper data and labelFn
      dropdown = new FootyUI.FootyDropdown({
        catalogType: 'players',
        inputId: 'guess-input',
        listId: 'autocomplete-list',
        data: allPlayersList,
        labelFn: (p) => p.Name,
        isUsedFn: (p) =>
          Boolean(
            p &&
            (guessedPlayers.some((g) => FootyUI.isPlayerMatch(g, p)) ||
              (wrongGuesses && typeof wrongGuesses.has === 'function' && wrongGuesses.has(p)))
          ),
      });

      setupEvents();
      initUI();
      persistence.hydrate();

      // Real-time Cloud Synchronization of Community VAR Overrides
      if (FootyUI.syncPuzzleOverrides) {
        const bootPuzzleId = activePuzzleId;
        FootyUI.syncPuzzleOverrides('player_chain', bootPuzzleId, (overrides) => {
          if (
            activePuzzleId !== bootPuzzleId ||
            (typeof FootyEngineKit !== 'undefined' && FootyEngineKit.isPassAndPlayActive()) ||
            gameOver
          ) {
            return;
          }
          if (!activeGameData || !Array.isArray(activeGameData.steps)) return;
          overrides.forEach((ov) => {
            const playerName = ov.player_name;
            if (!playerName) return;

            // Skip unscoped overrides instead of injecting into all steps
            const matchedStep = FootyUI.resolveOverrideSteps(activeGameData.steps, ov)[0];
            if (!matchedStep || typeof matchedStep !== 'object') return;
            const hasLegacyList = Array.isArray(matchedStep.valid_players);
            const isCompact = isCompactStep(matchedStep);
            if (!hasLegacyList && !isCompact) return;

            const normPlayerName = FootyUI.normalizeStr(playerName);
            const ovPid = normalizePidValue(ov.player_id);
            const stepIndex = getStepValidIndex(matchedStep);
            let exists = false;
            if (ovPid !== null && stepIndex.byId.has(ovPid)) {
              exists = true;
            } else if (normPlayerName) {
              if (ovPid === null || stepIndex.hasStringWithoutId) {
                ensureStepNormIndex(matchedStep, stepIndex);
                const lookup = ovPid !== null ? stepIndex.byNormNoId : stepIndex.byNorm;
                if (lookup.has(normPlayerName)) exists = true;
              }
            }
            if (!exists && stepIndex.objects.length > 0) {
              exists = stepIndex.objects.some((p) => FootyUI.isPlayerMatch(p, playerName));
            }
            if (!exists) {
              if (hasLegacyList) {
                matchedStep.valid_players.push(playerName);
                if (Array.isArray(matchedStep.valid_player_ids)) {
                  matchedStep.valid_player_ids.push(ovPid !== null ? ov.player_id : null);
                }
              } else {
                if (ovPid !== null) {
                  if (!Array.isArray(matchedStep.valid_custom_ids)) {
                    matchedStep.valid_custom_ids = [];
                  }
                  matchedStep.valid_custom_ids.push(ovPid);
                } else {
                  if (!Array.isArray(matchedStep.valid_names_no_id)) {
                    matchedStep.valid_names_no_id = [];
                  }
                  matchedStep.valid_names_no_id.push(playerName);
                }
                if (!Array.isArray(matchedStep._varAddedNames)) {
                  matchedStep._varAddedNames = [];
                }
                matchedStep._varAddedNames.push(playerName);
                if (typeof matchedStep.valid_players_count === 'number') {
                  matchedStep.valid_players_count += 1;
                }
              }
              if (ovPid !== null) {
                stepIndex.byId.add(ovPid);
                if (
                  stepIndex.normBuilt &&
                  normPlayerName &&
                  !stepIndex.byNorm.has(normPlayerName)
                ) {
                  stepIndex.byNorm.set(normPlayerName, {
                    Name: playerName,
                    player_id: ov.player_id,
                  });
                }
              } else if (normPlayerName) {
                stepIndex.hasStringWithoutId = true;
                if (stepIndex.normBuilt) {
                  if (!stepIndex.byNormNoId.has(normPlayerName)) {
                    stepIndex.byNormNoId.set(normPlayerName, playerName);
                  }
                  if (!stepIndex.byNorm.has(normPlayerName)) {
                    stepIndex.byNorm.set(normPlayerName, playerName);
                  }
                }
              }
            }

            const addedToPool = FootyUI.upsertOverridePlayer(allPlayersList, ov);
            if (addedToPool) {
              indexPlayerInMap(allPlayersList[allPlayersList.length - 1]);
            } else if (normPlayerName && !allPlayersMap.has(normPlayerName)) {
              const existing = allPlayersList.find(
                (p) => FootyUI.normalizeStr(p && p.Name) === normPlayerName
              );
              if (existing) indexPlayerInMap(existing);
            }
          });
        });
      }
    });

    function resetBoardForMatch(newData, meta) {
      if (varLifecycle) varLifecycle.clearPendingLoss({ preserveStorage: true });
      if (newData && typeof newData === 'object') {
        activeGameData = newData;
        if (meta?.puzzleNum != null) puzzleNum = meta.puzzleNum;
        if (meta?.puzzleId != null) activePuzzleId = meta.puzzleId;
        ensureTargetPlayerIndexed(activeGameData);
      } else if (meta?.restoreInitial) {
        activeGameData = initialGameData;
        puzzleNum = initialPuzzleNum;
        activePuzzleId = initialPuzzleId;
        ensureTargetPlayerIndexed(activeGameData);
      }
      activeStepIndex = 0;
      newlySolvedStepIdx = null;
      guessedPlayers = [];
      stepRecords = [];
      gameOver = false;
      didInstantWin = false;
      if (wrongGuesses && typeof wrongGuesses.clear === 'function') {
        wrongGuesses.clear();
      }
      const wrongEl = document.getElementById('wrong-count');
      if (wrongEl) wrongEl.textContent = '0';
      if (livesCtrl) livesCtrl.set(INITIAL_LIVES);
      const nameEl = document.getElementById('player-name-display');
      if (nameEl) {
        nameEl.textContent = '??? ??????';
        nameEl.className =
          'font-headline text-3xl sm:text-4xl text-on-background uppercase italic tracking-wide leading-tight';
      }
      document.getElementById('hint-nat-btn')?.classList.remove('hidden');
      document.getElementById('player-nat-badge')?.classList.add('hidden');
      document.getElementById('hint-pos-btn')?.classList.remove('hidden');
      document.getElementById('player-pos-badge')?.classList.add('hidden');
      document.getElementById('endgame-summary-section')?.classList.add('hidden');
      const gp = document.getElementById('fa-guess-panel');
      if (gp) gp.style.display = '';
      initUI();
    }

    function exitToSolo() {
      activeGameData = initialGameData;
      puzzleNum = initialPuzzleNum;
      activePuzzleId = initialPuzzleId;
      resetBoardForMatch();
      const addLifeBtn = document.getElementById('add-life-btn');
      if (addLifeBtn) addLifeBtn.classList.remove('hidden');
      persistence.checkPlayed();
      if (!gameOver) persistence.restore();
    }

    function getRevealedPlayerInfo() {
      const player = String(activeGameData?.target_player || '').trim();
      if (!player) return null;
      const label = didInstantWin
        ? FootyI18n.t('mystery_player_label', 'THE MYSTERY PLAYER')
        : FootyI18n.t('mystery_player_was_label', 'THE MYSTERY PLAYER WAS');
      return { label, value: player };
    }

    function revealAllRemaining() {
      if (!activeGameData || !Array.isArray(activeGameData.steps)) return;
      for (let i = 0; i < activeGameData.steps.length; i++) {
        if (!stepRecords[i]) {
          stepRecords[i] = {
            step_number: activeGameData.steps[i].step_number,
            status: didInstantWin ? 'instant_win_unreached' : 'unreached',
            guessed: null,
          };
        }
      }
      gameOver = true;
      revealMysteryPlayerCard();
      renderChainUI();
    }

    function replayReveal(move) {
      if (gameOver || !activeGameData || !Array.isArray(activeGameData.steps)) return;
      const totalSteps = activeGameData.steps.length;
      const hasSlotId = Array.isArray(move?.slotIds) && move.slotIds.length > 0;
      const targetIdx = hasSlotId ? Number(move.slotIds[0]) : activeStepIndex;
      if (!Number.isInteger(targetIdx) || targetIdx < 0 || targetIdx >= totalSteps) return;
      if (stepRecords[targetIdx] || targetIdx < activeStepIndex) return;
      const currStep = activeGameData.steps[targetIdx];
      if (!currStep) return;
      stepRecords[targetIdx] = {
        step_number: currStep.step_number,
        status: 'skipped',
        guessed: null,
      };
      if (wrongGuesses && typeof wrongGuesses.clear === 'function') {
        wrongGuesses.clear();
      }
      const wrongElSkipped = document.getElementById('wrong-count');
      if (wrongElSkipped) wrongElSkipped.textContent = '0';
      activeStepIndex = Math.max(activeStepIndex, targetIdx + 1);
      renderChainUI();
      if (activeStepIndex < totalSteps) {
        updateActiveStepPanel();
      }
    }

    const pnpAdapter = {
      gameId: GAME_ID,
      accentColor: '#38bdf8',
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
      document.getElementById('skip-step-btn').addEventListener('click', skipCurrentStep);
      FootyEngineKit.bindPassAndPlay(() => pnpAdapter);

      // Input Enter key: submit if dropdown list is closed or selection was made
      FootyEngineKit.bindGuessEnter({
        mode: 'submit-when-hidden',
        preventDefault: true,
        onSubmit: submitGuess,
      });

      // Triggerable Hints: Nationality & Position
      document.getElementById('hint-nat-btn').addEventListener('click', () => {
        if (FootyEngineKit.isPassAndPlayActive()) {
          const hintRes = FootyEngineKit.consumePassAndPlayHint();
          if (!hintRes || !hintRes.allowed) return;
        }
        FootyUI.trackHint({
          hintType: 'nationality',
          hintText: activeGameData.target_nationality,
          step: activeStepIndex + 1,
          lives: livesCtrl.get(),
        });
        const natBtn = document.getElementById('hint-nat-btn');
        const mutateNatHint = () => {
          if (natBtn) natBtn.classList.add('hidden');
          document.getElementById('player-nat-badge').classList.remove('hidden');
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
        const natVal =
          typeof FootyI18n !== 'undefined' && FootyI18n.translateNationality
            ? FootyI18n.translateNationality(activeGameData.target_nationality)
            : activeGameData.target_nationality;
        const msg = tr('eng_nat_revealed_toast', `Nationality revealed: ${natVal} 💡`, {
          val: natVal,
        });
        FootyUI.toast(msg, 'info');
        persistence.save();
      });

      document.getElementById('hint-pos-btn').addEventListener('click', () => {
        if (FootyEngineKit.isPassAndPlayActive()) {
          const hintRes = FootyEngineKit.consumePassAndPlayHint();
          if (!hintRes || !hintRes.allowed) return;
        }
        FootyUI.trackHint({
          hintType: 'position',
          hintText: activeGameData.target_position,
          step: activeStepIndex + 1,
          lives: livesCtrl.get(),
        });
        const posBtn = document.getElementById('hint-pos-btn');
        const mutatePosHint = () => {
          if (posBtn) posBtn.classList.add('hidden');
          document.getElementById('player-pos-badge').classList.remove('hidden');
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
        const posVal =
          typeof FootyI18n !== 'undefined' && FootyI18n.translatePosition
            ? FootyI18n.translatePosition(activeGameData.target_position)
            : activeGameData.target_position;
        const msg = tr('eng_pos_revealed_toast', `Position revealed: ${posVal} 💡`, {
          val: posVal,
        });
        FootyUI.toast(msg, 'info');
        persistence.save();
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

      FootyEngineKit.bindGiveUpButton({
        isGameOver: () => gameOver,
        messageKey: 'pc_give_up_msg',
        messageFallback:
          'Are you sure you want to give up? The mystery player and full chain will be revealed.',
        onConfirm: () => {
          FootyUI.trackGiveUp({
            step: activeStepIndex + 1,
            score: getCompletedScore(),
            maxScore: activeGameData.steps.length,
            lives: livesCtrl.get(),
            target: activeGameData.target_player,
          });
          endGame(false, false);
        },
      });

      // Reopen Modal from summary
      document.getElementById('reopen-modal-btn')?.addEventListener('click', () => {
        if (!activeGameData) return;
        const stored = storage.getPuzzleResult(puzzleNum, isBackInTime);
        const totalSteps = activeGameData.total_steps;
        const score =
          stored && typeof stored.score === 'number'
            ? stored.score
            : didInstantWin
              ? totalSteps
              : getCompletedScore();
        const won = stored ? Boolean(stored.won) : didInstantWin || score === totalSteps;
        const isPartial =
          !won &&
          ((stored && stored.outcome === 'partial') ||
            (score > 0 && score < totalSteps && score >= totalSteps / 2));
        const outcome =
          (stored && stored.outcome) || (won ? 'win' : isPartial ? 'partial' : 'loss');
        const stats = storage.getStats();
        const bestEl = document.getElementById('modal-best');
        if (bestEl) bestEl.textContent = stats.bestStreak || 0;
        const bitLinks = FootyUI.buildBackInTimeLinks(GAME_ID, maxBackDays, storage, puzzleNum);

        modal.show(
          buildResultModalPayload({
            isRestore: true,
            won,
            score,
            outcome,
            isPartial,
            didInstantWin,
            stats,
            bitLinks,
          })
        );
        if (bitLinks.length) document.getElementById('bit-wrapper')?.classList.remove('hidden');
      });
    }

    function saveSessionProgress() {
      if (FootyEngineKit.isPassAndPlayActive()) return;
      const leagueScope = FootyEngineKit.getLeagueScope(GAME_ID);
      const stepKey = `player_chain${leagueScope}_steps_${isBackInTime ? 'bit_' : ''}${puzzleNum}`;
      const guessKey = `player_chain${leagueScope}_guessed_${isBackInTime ? 'bit_' : ''}${puzzleNum}`;
      FootyEngineKit.writeJsonStorage(stepKey, stepRecords, GAME_ID);
      FootyEngineKit.writeJsonStorage(guessKey, guessedPlayers, GAME_ID);
    }

    function initUI() {
      if (!activeGameData) return;

      // Puzzle badge
      document.getElementById('puzzle-badge').textContent = isBackInTime
        ? FootyI18n.t('puzzle_badge_past', { num: puzzleNum })
        : `PUZZLE #${puzzleNum}`;

      // Initialize total steps
      document.getElementById('total-steps').textContent = activeGameData.total_steps;

      // Populate hint text (remains hidden until user triggers)
      const natVal =
        typeof FootyI18n !== 'undefined' && FootyI18n.translateNationality
          ? FootyI18n.translateNationality(activeGameData.target_nationality)
          : activeGameData.target_nationality || 'Unknown';
      const posVal =
        typeof FootyI18n !== 'undefined' && FootyI18n.translatePosition
          ? FootyI18n.translatePosition(activeGameData.target_position)
          : activeGameData.target_position || 'Forward';

      document.getElementById('mystery-nat-text').textContent = natVal;
      document.getElementById('mystery-pos-text').textContent = posVal;

      // Show game note if available
      FootyUI.initGameNote(gameNote);

      renderChainUI();
      updateActiveStepPanel();
    }

    function revealMysteryPlayerCard({ isNew = false, won = false } = {}) {
      const nameEl = document.getElementById('player-name-display');
      if (typeof FootyUI !== 'undefined' && typeof FootyUI.renderPlayerProfileLink === 'function') {
        nameEl.innerHTML = FootyUI.renderPlayerProfileLink(
          activeGameData.target_player,
          activeGameData.target_player_id
        );
      } else {
        nameEl.textContent = activeGameData.target_player;
      }
      nameEl.className = `font-headline text-3xl sm:text-4xl text-accent uppercase italic tracking-wide py-1 neon-text-glow${
        isNew && won ? ' fa-reveal-hero' : ''
      }`;

      // Reveal hint badges
      document.getElementById('hint-nat-btn')?.classList.add('hidden');
      document.getElementById('player-nat-badge')?.classList.remove('hidden');
      document.getElementById('hint-pos-btn')?.classList.add('hidden');
      document.getElementById('player-pos-badge')?.classList.remove('hidden');
    }

    function isCountryConstraint(name) {
      if (!name) return false;
      if (
        typeof FootyI18n !== 'undefined' &&
        typeof FootyI18n.translateNationality === 'function'
      ) {
        const tr = FootyI18n.translateNationality(name);
        if (tr && tr !== name) return true;
      }
      const KNOWN_NATIONS = new Set([
        'Argentina',
        'Brazil',
        'France',
        'Germany',
        'Italy',
        'Spain',
        'England',
        'Netherlands',
        'Portugal',
        'Belgium',
        'Croatia',
        'Uruguay',
        'Algeria',
        'Wales',
        'Norway',
        'Poland',
        'Denmark',
        'Sweden',
        'Senegal',
        'Morocco',
        'Nigeria',
        'Ghana',
        'Egypt',
        'Ivory Coast',
        'Colombia',
        'Chile',
        'Mexico',
        'United States',
        'Japan',
        'South Korea',
        'Turkey',
        'Türkiye',
        'Austria',
        'Switzerland',
        'Czech Republic',
        'Serbia',
        'Scotland',
        'Northern Ireland',
        'Republic of Ireland',
      ]);
      return KNOWN_NATIONS.has(name);
    }

    /**
     * Renders the chain steps.
     * KEY REQUIREMENT: Display steps ONE AT A TIME!
     * Future steps (step index > activeStepIndex) MUST NOT reveal their clubs.
     */
    function renderChainUI() {
      const container = document.getElementById('chain-steps-container');
      container.innerHTML = '';

      activeGameData.steps.forEach((step, idx) => {
        const nodeEl = document.createElement('div');
        nodeEl.id = `chain-node-${idx}`;

        const rec = stepRecords[idx] || null;

        const isSolved = rec && rec.status === 'correct';
        const isInstant = rec && rec.status === 'instant_win';
        const isSkipped = rec && rec.status === 'skipped';

        const isPast = idx < activeStepIndex || (gameOver && isInstant);
        const isCurrent = idx === activeStepIndex && !gameOver;

        if (isCurrent) {
          // Current Active Step (Revealed club constraint with responsive wrapping club chips)
          nodeEl.className =
            'rounded-2xl border border-accent bg-surface-container active-node-glow ring-1 ring-accent/30 p-4 transition-all duration-300 relative z-10 shadow-lg';

          const clubChipsHtml = step.active_clubs
            .map((c, cIdx) => {
              const isNewest = cIdx === step.active_clubs.length - 1;
              const iconName = isCountryConstraint(c) ? 'flag' : 'shield';
              if (isNewest) {
                return `
                        <span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-accent/15 border border-accent/40 text-xs font-title font-bold text-accent shadow-sm">
                            <span class="material-symbols-outlined text-xs text-accent" aria-hidden="true">add_circle</span>
                            <span>${c}</span>
                        </span>
                    `;
              }
              return `
                    <span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 text-xs font-title font-bold text-on-background shadow-sm">
                        <span class="material-symbols-outlined text-xs text-accent/70" aria-hidden="true">${iconName}</span>
                        <span>${c}</span>
                    </span>
                `;
            })
            .join('<span class="text-accent/40 text-xs font-bold font-mono px-0.5">&amp;</span>');

          nodeEl.innerHTML = `
                <div class="space-y-2.5">
                    <div class="flex items-center justify-between gap-3">
                        <div class="flex items-center gap-2.5 min-w-0">
                            <div class="w-8 h-8 rounded-xl bg-accent/15 border border-accent/40 flex items-center justify-center shrink-0 text-accent">
                                <span class="material-symbols-outlined text-sm" aria-hidden="true">radio_button_checked</span>
                            </div>
                            <div class="flex items-center gap-2 flex-wrap">
                                <span class="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold uppercase border bg-accent/10 text-accent border-accent/30 shrink-0">
                                    ${FootyI18n.t('pc_current_step', { step: step.step_number })}
                                </span>
                                <span class="text-sm font-title font-bold text-white">
                                    + ${step.club}
                                </span>
                            </div>
                        </div>
                        <div class="shrink-0 text-right">
                            <span class="text-[10px] sm:text-[11px] font-mono text-accent font-bold px-2 py-1 bg-accent/10 rounded-md border border-accent/20">${FootyI18n.t('pc_active_badge', 'ACTIVE')}</span>
                        </div>
                    </div>

                    <div class="pt-2 border-t border-white/5">
                        <div class="text-[10px] uppercase font-mono tracking-wider text-on-surface-variant mb-1.5 flex items-center gap-1">
                            <span class="material-symbols-outlined text-xs text-accent" aria-hidden="true">link</span>
                            <span>${FootyI18n.t('pc_must_have_played', { count: step.active_clubs.length })}</span>
                        </div>
                        <div class="flex flex-wrap items-center gap-1.5">
                            ${clubChipsHtml}
                        </div>
                    </div>
                </div>
            `;
        } else if (isPast) {
          // Past Completed Step (Solved, Skipped, or Instant Win)
          let borderClass = 'border-correct/40 bg-correct/[0.03]';
          let iconHtml = `<span class="material-symbols-outlined text-correct text-sm" aria-hidden="true">check_circle</span>`;
          let badgeClass = 'bg-correct/10 text-correct border-correct/30';
          let badgeText = FootyI18n.t('pc_badge_solved', 'SOLVED');

          if (isInstant) {
            borderClass =
              'border-amber-600/45 dark:border-amber-400/50 bg-amber-500/[0.06] dark:bg-amber-500/[0.04]';
            iconHtml = `<span class="material-symbols-outlined text-amber-700 dark:text-amber-400 text-sm" aria-hidden="true">stars</span>`;
            badgeClass =
              'bg-amber-500/15 dark:bg-amber-400/10 text-amber-800 dark:text-amber-400 border-amber-600/35 dark:border-amber-400/30';
            badgeText = FootyI18n.t('pc_badge_instant_win', 'INSTANT WIN ⭐️');
          } else if (isSkipped) {
            borderClass =
              'border-amber-600/35 dark:border-amber-500/30 bg-amber-500/[0.04] dark:bg-amber-500/[0.02]';
            iconHtml = `<span class="material-symbols-outlined text-amber-700 dark:text-amber-400 text-sm" aria-hidden="true">fast_forward</span>`;
            badgeClass =
              'bg-amber-500/10 text-amber-800 dark:text-amber-400 border-amber-600/30 dark:border-amber-500/30';
            badgeText = FootyI18n.t('pc_badge_skipped', 'SKIPPED');
          }

          const pnpOwnerHtml =
            (isSolved || isInstant) &&
            rec &&
            rec.pnpOwner &&
            window.FootyPassAndPlay?.renderOwnerBadgeHtml
              ? `${window.FootyPassAndPlay.renderOwnerBadgeHtml(rec.pnpOwner)} `
              : '';
          const isNewlySolved = newlySolvedStepIdx === idx && (isSolved || isInstant);
          nodeEl.className = `rounded-2xl border p-3.5 transition-all duration-300 relative ${borderClass}${
            isNewlySolved ? ' fa-reveal-slot fa-reveal-glow' : ''
          }`;
          FootyEngineKit.applySlotOwnerClass?.(
            nodeEl,
            (isSolved || isInstant) && rec ? rec.pnpOwner : null
          );

          const clubChipsHtml = step.active_clubs
            .map((c) => {
              return `
                    <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/10 text-[11px] font-medium text-on-surface-variant">
                        <span>${c}</span>
                    </span>
                `;
            })
            .join('<span class="text-on-surface-variant text-[10px] px-0.5">&amp;</span>');

          const hasKit = typeof FootyEngineKit !== 'undefined';
          const buckets = activeGameData && activeGameData.rarity_buckets;
          const pickWeight =
            (isSolved || isInstant) && rec && rec.guessed
              ? resolveStepPlayerRarityWeight(step, rec, buckets)
              : null;
          const pickRarityHtml =
            pickWeight !== null &&
            hasKit &&
            typeof FootyEngineKit.renderRarityBadgeHtml === 'function'
              ? ` ${FootyEngineKit.renderRarityBadgeHtml(pickWeight)}`
              : '';
          const stepBenchmarksHtml =
            gameOver && hasKit && typeof FootyEngineKit.renderCandidateBenchmarksHtml === 'function'
              ? FootyEngineKit.renderCandidateBenchmarksHtml(resolveStepBenchmarks(step, buckets))
              : '';

          nodeEl.innerHTML = `
                <div class="space-y-2">
                    <div class="flex items-center justify-between gap-3">
                        <div class="flex items-center gap-2.5 min-w-0">
                            <div class="w-7 h-7 rounded-lg bg-surface-container-high border border-white/10 flex items-center justify-center shrink-0">
                                ${iconHtml}
                            </div>
                            <div class="flex items-center gap-2 flex-wrap">
                                <span class="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold uppercase border ${badgeClass} shrink-0">
                                    ${badgeText}
                                </span>
                                <span class="text-xs sm:text-sm font-title font-bold text-white">
                                    ${FootyI18n.t('pc_step_club', { step: step.step_number, club: step.club })}
                                </span>
                            </div>
                        </div>
                        <div class="text-right shrink-0 flex items-center gap-1.5 justify-end">
                            ${pnpOwnerHtml}<span class="font-headline text-sm sm:text-base tracking-wide ${isSolved ? 'text-correct' : isInstant ? 'text-amber-700 dark:text-amber-400' : 'text-amber-800 dark:text-amber-500/70'}">
                                ${rec ? rec.guessed || FootyI18n.t('passport_skipped', 'Skipped') : FootyI18n.t('passport_skipped', 'Skipped')}
                            </span>${pickRarityHtml}
                        </div>
                    </div>

                    <div class="pt-1.5 border-t border-white/5 flex flex-wrap items-center gap-1 text-[11px] text-on-surface-variant">
                        <span class="text-[10px] font-mono uppercase text-on-surface-variant mr-1">${FootyI18n.t('pc_clubs_label', 'Clubs:')}</span>
                        ${clubChipsHtml}
                    </div>${stepBenchmarksHtml}
                </div>
            `;
        } else {
          // Future Locked Step (DO NOT REVEAL THE CLUB OR CONSTRAINT!)
          // Displayed one at a time as mystery locked step
          nodeEl.className =
            'rounded-2xl border fa-locked-surface p-3 sm:p-3.5 transition-all relative';

          nodeEl.innerHTML = `
                <div class="flex items-center justify-between gap-3">
                    <div class="flex items-center gap-3 min-w-0">
                        <div class="w-8 h-8 rounded-xl bg-surface-container-low border border-white/10 flex items-center justify-center shrink-0 fa-locked-text">
                            <span class="material-symbols-outlined text-sm" aria-hidden="true">lock</span>
                        </div>
                        <div class="min-w-0">
                            <div class="font-mono text-xs uppercase tracking-wider fa-locked-text font-bold">
                                ${FootyI18n.t('pc_step_locked', { step: step.step_number })}
                            </div>
                            <div class="text-[11px] fa-locked-text font-body mt-0.5">
                                ${FootyI18n.t('pc_complete_prev_step', { step: step.step_number - 1 })}
                            </div>
                        </div>
                    </div>
                    <div class="text-right shrink-0">
                        <span class="text-xs font-mono fa-locked-text tracking-widest bg-white/5 px-2.5 py-1 rounded-md">???</span>
                    </div>
                </div>
            `;
        }

        container.appendChild(nodeEl);
      });
      newlySolvedStepIdx = null;
    }

    function updateActiveStepPanel() {
      if (gameOver || activeStepIndex >= activeGameData.steps.length) return;

      const currStep = activeGameData.steps[activeStepIndex];
      document.getElementById('progress-step').textContent = currStep.step_number;

      document.getElementById('active-step-label').textContent = FootyI18n.t(
        'pc_step_criteria_label',
        { step: currStep.step_number }
      );
      if (FootyEngineKit.isPassAndPlayActive()) {
        window.FootyPassAndPlay?.syncPromptLabel?.();
      }

      const tagsContainer = document.getElementById('current-clubs-tags');
      tagsContainer.innerHTML = '';

      currStep.active_clubs.forEach((club, idx) => {
        const isNewest = idx === currStep.active_clubs.length - 1;
        const iconName = isCountryConstraint(club) ? 'flag' : 'shield';
        const tag = document.createElement('span');
        tag.className = `px-3 py-1 rounded-xl text-xs sm:text-sm font-title font-bold flex items-center gap-1.5 border shadow-sm ${
          isNewest
            ? 'bg-accent/15 border-accent text-accent'
            : 'bg-surface-container-high border-white/10 text-on-background'
        }`;
        tag.innerHTML = `<span class="material-symbols-outlined text-xs" aria-hidden="true">${iconName}</span>${club}`;
        tagsContainer.appendChild(tag);
      });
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
      const errEl = document.getElementById('error-message');
      const rawGuess = input.value.trim();

      if (!rawGuess) return;

      const normGuess = FootyUI.normalizeStr(rawGuess);
      const selected = dropdown.getSelected();
      const currStep = activeGameData.steps[activeStepIndex];
      const targetPlayerObj =
        activeGameData.target_player_id != null &&
        String(activeGameData.target_player_id).trim() !== ''
          ? {
              Name: activeGameData.target_player,
              player_id: activeGameData.target_player_id,
              Nationality: activeGameData.target_nationality || '',
            }
          : activeGameData.target_player;
      const isAlreadyGuessedTarget = (cand) =>
        guessedPlayers.some((p) => FootyUI.isPlayerMatch(p, cand));
      const boardTargets = [];
      const currStepIndex = currStep ? getStepValidIndex(currStep) : null;
      if (!selected) {
        if (targetPlayerObj && !isAlreadyGuessedTarget(targetPlayerObj)) {
          boardTargets.push(targetPlayerObj);
        }
        if (currStep && currStepIndex) {
          const validList = Array.isArray(currStep.valid_players) ? currStep.valid_players : [];
          const validIds = Array.isArray(currStep.valid_player_ids)
            ? currStep.valid_player_ids
            : null;
          for (let i = 0; i < validList.length; i++) {
            const entry = validList[i];
            if (!entry) continue;
            const rawPid = validIds && i < validIds.length ? validIds[i] : null;
            const cand =
              typeof entry === 'string'
                ? rawPid != null && String(rawPid).trim() !== ''
                  ? { Name: entry, player_id: rawPid }
                  : { Name: entry }
                : entry;
            if (!isAlreadyGuessedTarget(cand)) boardTargets.push(cand);
          }
          if (Array.isArray(currStep.valid_names_no_id)) {
            for (let i = 0; i < currStep.valid_names_no_id.length; i++) {
              const name = currStep.valid_names_no_id[i];
              if (typeof name === 'string' && name && !isAlreadyGuessedTarget(name)) {
                boardTargets.push({ Name: name });
              }
            }
          }
          if (isCompactStep(currStep) && currStepIndex.byId.size > 0) {
            const seenPids = new Set();
            const collectCompactPool = (pool) => {
              if (!Array.isArray(pool)) return;
              for (let i = 0; i < pool.length; i++) {
                const p = pool[i];
                const pid = p ? normalizePidValue(p.player_id) : null;
                if (!pid || !currStepIndex.byId.has(pid) || seenPids.has(pid)) continue;
                seenPids.add(pid);
                if (!isAlreadyGuessedTarget(p)) boardTargets.push(p);
              }
            };
            collectCompactPool(allPlayersList);
            if (FootyUI.FootyCatalog && typeof FootyUI.FootyCatalog.getLoadedItems === 'function') {
              collectCompactPool(FootyUI.FootyCatalog.getLoadedItems('players'));
            }
          }
        }
      }
      let resolvedObj =
        selected ||
        (await FootyUI.resolveBoardAwarePlayer({
          rawGuess,
          selected,
          targets: boardTargets,
          secondaryTargets: guessedPlayers,
          pools: [allPlayersIdMap, allPlayersList],
          fallback: async () => {
            if (
              currStep &&
              currStepIndex &&
              isCompactStep(currStep) &&
              currStepIndex.byId.size > 0 &&
              FootyUI.FootyCatalog &&
              typeof FootyUI.FootyCatalog.loadQueryResult === 'function'
            ) {
              const shardRes = await FootyUI.FootyCatalog.loadQueryResult('players', rawGuess);
              if (shardRes && shardRes.ok && Array.isArray(shardRes.items)) {
                const compactMatch = shardRes.items.find((p) => {
                  const pid = p ? normalizePidValue(p.player_id) : null;
                  return (
                    pid !== null &&
                    currStepIndex.byId.has(pid) &&
                    !isAlreadyGuessedTarget(p) &&
                    FootyUI.isPlayerMatch(rawGuess, p)
                  );
                });
                if (compactMatch) return compactMatch;
              }
            }
            return (
              (normGuess ? allPlayersMap.get(normGuess) : null) ||
              (dropdown && typeof dropdown.resolveMatch === 'function'
                ? await dropdown.resolveMatch(rawGuess)
                : null) ||
              (dropdown && typeof dropdown.getTopMatch === 'function'
                ? dropdown.getTopMatch(rawGuess)
                : null)
            );
          },
        }));
      if (!resolvedObj && currStep && normGuess) {
        const stepIndex = ensureStepNormIndex(currStep, currStepIndex);
        const stepEntry = stepIndex.byNorm.get(normGuess);
        if (stepEntry) {
          resolvedObj = typeof stepEntry === 'string' ? { Name: stepEntry } : stepEntry;
        } else if (stepIndex.objects.length > 0) {
          const stepObjMatch = stepIndex.objects.find((entry) =>
            FootyUI.isPlayerMatch(entry, rawGuess)
          );
          if (stepObjMatch) resolvedObj = stepObjMatch;
        }
      }
      const matched = resolvedObj ? resolvedObj.Name || resolvedObj.name || null : null;

      if (!matched) {
        FootyUI.reportCatalogError(dropdown, { entity: 'players', errorEl: errEl });
        return;
      }
      errEl.classList.add('hidden');

      input.value = '';
      document.getElementById('autocomplete-list').classList.add('hidden');
      dropdown.clearSelection();

      const matchedEntry =
        resolvedObj && resolvedObj.player_id != null
          ? { Name: matched, player_id: resolvedObj.player_id }
          : matched;

      // 1. Check No Repeat Guesses Rule (both correct & wrong)
      const alreadyCorrect = guessedPlayers.some((p) =>
        FootyUI.isPlayerMatch(p, resolvedObj || matched)
      );
      const alreadyWrong = wrongGuesses && wrongGuesses.has(resolvedObj || matched);
      if (alreadyCorrect || alreadyWrong) {
        FootyUI.trackGuess({
          guess: matched,
          isCorrect: false,
          isDuplicate: true,
          step: activeStepIndex + 1,
          target: activeGameData.target_player,
          lives: livesCtrl.get(),
          score: getCompletedScore(),
          maxScore: activeGameData.steps.length,
          extraDetails: 'duplicate guess',
        });
        FootyUI.toast(FootyI18n.t('toast_already_guessed', { name: matched }), 'error');
        return;
      }

      // 2. Check Instant Win Rule (Guessing Mystery Player of the Day)
      if (FootyUI.isPlayerMatch(resolvedObj || matched, targetPlayerObj)) {
        // INSTANT WIN! In Pass & Play, award remaining-step bonus points and end the match.
        didInstantWin = true;
        guessedPlayers.push(matchedEntry);
        const remainingBonus = Math.max(1, activeGameData.steps.length - activeStepIndex);
        const record = {
          step_number: currStep.step_number,
          status: 'instant_win',
          guessed: matched,
          guessedId: resolvedObj && resolvedObj.player_id != null ? resolvedObj.player_id : null,
        };
        const activePnpPlayer = pnpActive ? window.FootyPassAndPlay?.getActivePlayer?.() : null;
        if (activePnpPlayer) {
          record.pnpOwner = {
            index: activePnpPlayer.index,
            name: activePnpPlayer.name,
            accent: activePnpPlayer.accent,
          };
        }
        stepRecords[activeStepIndex] = record;
        const pnpRes = pnpActive
          ? FootyEngineKit.onGuessResult({
              isCorrect: true,
              points: remainingBonus,
              slotId: activeStepIndex,
              guess: matched,
              boardExhausted: true,
            })
          : null;
        if (pnpRes?.owner) {
          record.pnpOwner = pnpRes.owner;
        }
        saveSessionProgress();

        FootyUI.trackGuess({
          guess: matched,
          isCorrect: true,
          step: activeStepIndex + 1,
          target: activeGameData.target_player,
          lives: livesCtrl.get(),
          score: getCompletedScore() + 1,
          maxScore: activeGameData.steps.length,
          extraDetails: 'instant_win',
        });

        FootyUI.showFeedback({
          isCorrect: true,
          title: FootyI18n.t('pc_instant_win_toast_title', '⭐️ INSTANT WIN! ⭐️'),
          message: FootyI18n.t('pc_instant_win_toast_msg', {
            player: activeGameData.target_player,
          }),
        });

        newlySolvedStepIdx = activeStepIndex;
        endGame(true, true);
        return;
      }

      // 3. Check Valid Player for this Step
      const isStepValid = isPlayerInStep(resolvedObj || matched, currStep);

      if (isStepValid) {
        const solvedIdx = activeStepIndex;
        const boardExhausted = solvedIdx + 1 >= activeGameData.steps.length;
        guessedPlayers.push(matchedEntry);
        const record = {
          step_number: currStep.step_number,
          status: 'correct',
          guessed: matched,
          guessedId: resolvedObj && resolvedObj.player_id != null ? resolvedObj.player_id : null,
        };
        const activePnpPlayer = pnpActive ? window.FootyPassAndPlay?.getActivePlayer?.() : null;
        if (activePnpPlayer) {
          record.pnpOwner = {
            index: activePnpPlayer.index,
            name: activePnpPlayer.name,
            accent: activePnpPlayer.accent,
          };
        }
        stepRecords[solvedIdx] = record;
        const pnpRes = pnpActive
          ? FootyEngineKit.onGuessResult({
              isCorrect: true,
              points: 1,
              slotId: solvedIdx,
              guess: matched,
              boardExhausted,
            })
          : null;
        if (pnpRes?.owner) {
          record.pnpOwner = pnpRes.owner;
        }
        saveSessionProgress();

        FootyUI.trackGuess({
          guess: matched,
          isCorrect: true,
          step: solvedIdx + 1,
          target: activeGameData.target_player,
          lives: livesCtrl.get(),
          score: getCompletedScore() + 1,
          maxScore: activeGameData.steps.length,
        });

        FootyUI.showFeedback({
          isCorrect: true,
          title: FootyI18n.t('pc_step_solved_title', 'STEP SOLVED!'),
          message: FootyI18n.t('pc_step_solved_msg', { player: matched }),
        });

        if (wrongGuesses && typeof wrongGuesses.clear === 'function') {
          wrongGuesses.clear();
        }
        const wrongElSolved = document.getElementById('wrong-count');
        if (wrongElSolved) wrongElSolved.textContent = '0';
        newlySolvedStepIdx = solvedIdx;
        activeStepIndex++;

        if (activeStepIndex >= activeGameData.steps.length || pnpRes?.ended) {
          // Completed full chain!
          endGame(true, false);
        } else {
          renderChainUI();
          updateActiveStepPanel();
          persistence.save();
        }
      } else {
        // Invalid Guess -> Lose life
        const guessStepIdx = activeStepIndex;
        wrongGuesses.add(resolvedObj || matched);
        FootyUI.shakeElement?.('fa-guess-panel');
        const wrongEl = document.getElementById('wrong-count');
        if (wrongEl)
          wrongEl.textContent = document.querySelectorAll('#wrong-guesses-container > *').length;
        if (pnpActive) {
          const pnpRes = FootyEngineKit.onGuessResult({
            isCorrect: false,
            guess: matched,
          });
          const activeClubsStr = currStep.active_clubs.join(' & ');
          FootyUI.toast(
            FootyI18n.t('pc_wrong_guess_msg', { player: matched, clubs: activeClubsStr }),
            'error'
          );
          if (pnpRes?.ended) endGame(false, false);
          return;
        }
        const remainingLives = Math.max(0, livesCtrl.get() - 1);
        FootyUI.trackGuess({
          guess: matched,
          isCorrect: false,
          step: guessStepIdx + 1,
          target: activeGameData.target_player,
          lives: remainingLives,
          score: getCompletedScore(),
          maxScore: activeGameData.steps.length,
        });
        if (varLifecycle) {
          varLifecycle.handleLifeLoss({
            livesCtrl,
            guessName: matched,
            player_id: resolvedObj && resolvedObj.player_id != null ? resolvedObj.player_id : null,
            step_number: currStep.step_number,
            onEndGame: () => endGame(false, false),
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

        const activeClubsStr = currStep.active_clubs.join(' & ');
        FootyUI.showFeedback({
          isCorrect: false,
          title: FootyI18n.t('pc_wrong_guess_title', 'WRONG GUESS'),
          message: FootyI18n.t('pc_wrong_guess_msg', { player: matched, clubs: activeClubsStr }),
          guess: matched,
          gameId: 'player_chain',
          puzzleNum: activeGameData.puzzle_num,
          puzzleId: puzzleId,
          step_number: currStep.step_number,
          player_id: resolvedObj && resolvedObj.player_id != null ? resolvedObj.player_id : null,
          clubs: Array.isArray(currStep.active_clubs) ? currStep.active_clubs.slice() : [],
          theme: `Target Player: ${activeGameData.target_player}`,
          context: `Player Chain Step ${currStep.step_number}. Verify only this step's listed clubs/national teams (ignore Target Player; no teammate/chain link required). Constraint: Must have played for ${activeClubsStr}.`,
          livesCtrl,
          onVarAccepted: (res) => handleVarApproved(matchedEntry, res, guessStepIdx),
          onVarRejected: () => varLifecycle?.handleRejection(),
        });

        // onDead will trigger endGame(false) if out of lives (unless deferred for final-life VAR)
      }
    }

    function handleVarApproved(matchedEntry, res, expectedStep) {
      if (typeof FootyEngineKit !== 'undefined' && FootyEngineKit.isPassAndPlayActive()) {
        return false;
      }
      const applyApproval = () => {
        if (!res || typeof res !== 'object' || res.accepted === false) return false;
        const currStep =
          activeGameData && Array.isArray(activeGameData.steps)
            ? activeGameData.steps[activeStepIndex]
            : null;
        if (
          !currStep ||
          !Array.isArray(currStep.active_clubs) ||
          currStep.active_clubs.length === 0
        ) {
          return false;
        }

        const clubEvidenceText = [
          res.club,
          res.from_club,
          res.to_club,
          res.stat,
          res.reason,
          res.reason_en,
        ]
          .filter(Boolean)
          .join(' ');
        const evidenceText = [clubEvidenceText, res.nationality].filter(Boolean).join(' ');
        if (!evidenceText.trim()) return false;

        const normText = (val) =>
          typeof FootyUI !== 'undefined' && typeof FootyUI.normalizeStr === 'function'
            ? FootyUI.normalizeStr(val || '')
            : String(val || '')
                .toLowerCase()
                .trim();
        const canonCountry = (val) => {
          if (!val || typeof val !== 'string') return '';
          const mapped =
            typeof FootyUI !== 'undefined' && typeof FootyUI.canonicalizeCountry === 'function'
              ? FootyUI.canonicalizeCountry(val)
              : val;
          return normText(mapped);
        };
        const resNatCanon = canonCountry(res.nationality);
        const clubAliases =
          typeof FootyUI !== 'undefined' &&
          FootyUI.CLUB_ALIASES &&
          typeof FootyUI.CLUB_ALIASES === 'object'
            ? FootyUI.CLUB_ALIASES
            : null;
        const allClubsMatched = currStep.active_clubs.every((clubName) => {
          const reqNorm = normText(clubName);
          const reqCanon = canonCountry(clubName);
          const isClubOnly =
            reqCanon === 'as monaco' || Boolean(clubAliases && clubAliases[reqNorm]);
          if (!isClubOnly && resNatCanon && reqCanon && resNatCanon === reqCanon) {
            return true;
          }
          if (FootyUI.evidenceMentionsClub(clubEvidenceText, clubName)) {
            return true;
          }
          return (
            !isClubOnly &&
            Boolean(res.nationality) &&
            FootyUI.evidenceMentionsClub(evidenceText, clubName)
          );
        });
        if (!allClubsMatched) {
          return false;
        }

        const matched =
          matchedEntry && typeof matchedEntry === 'object'
            ? matchedEntry.Name || matchedEntry.name || ''
            : matchedEntry;
        livesCtrl.add(1, 'var');
        if (wrongGuesses && typeof wrongGuesses.delete === 'function') {
          wrongGuesses.delete(matchedEntry);
        }
        if (wrongGuesses && typeof wrongGuesses.clear === 'function') {
          wrongGuesses.clear();
        }
        const wrongEl = document.getElementById('wrong-count');
        if (wrongEl) wrongEl.textContent = '0';

        const solvedIdx = activeStepIndex;
        guessedPlayers.push(matchedEntry);
        const record = {
          step_number: currStep.step_number,
          status: 'correct',
          guessed: matched,
          guessedId:
            matchedEntry && typeof matchedEntry === 'object' && matchedEntry.player_id != null
              ? matchedEntry.player_id
              : null,
          isVar: true,
        };
        stepRecords[solvedIdx] = record;
        saveSessionProgress();

        FootyUI.toast(
          FootyI18n.t('pc_var_overruled_msg', { step: currStep.step_number, player: matched }),
          'success'
        );

        newlySolvedStepIdx = solvedIdx;
        activeStepIndex++;
        if (activeStepIndex >= activeGameData.steps.length) {
          endGame(true, false);
        } else {
          renderChainUI();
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
      const pnpActive = FootyEngineKit.isPassAndPlayActive();
      if (isStepSkipBlocked(pnpActive)) return;

      const currStep = activeGameData.steps[activeStepIndex];
      FootyUI.trackSkip({
        step: currStep.step_number,
        target: activeGameData.target_player,
        score: getCompletedScore(),
        lives: livesCtrl.get(),
      });
      stepRecords[activeStepIndex] = {
        step_number: currStep.step_number,
        status: 'skipped',
        guessed: null,
      };
      saveSessionProgress();

      FootyUI.toast(FootyI18n.t('pc_skipped_step_toast', { step: currStep.step_number }), 'info');

      if (wrongGuesses && typeof wrongGuesses.clear === 'function') {
        wrongGuesses.clear();
      }
      const wrongElSkipped = document.getElementById('wrong-count');
      if (wrongElSkipped) wrongElSkipped.textContent = '0';
      activeStepIndex++;

      const boardExhausted = activeStepIndex >= activeGameData.steps.length;
      const pnpRes = pnpActive
        ? FootyEngineKit.onReveal({
            slotId: activeStepIndex - 1,
            deductLife: false,
            boardExhausted,
          })
        : null;

      if (boardExhausted || pnpRes?.ended) {
        endGame(getCompletedScore() > 0, false);
      } else {
        renderChainUI();
        updateActiveStepPanel();
        persistence.save();
      }
    }

    function computePlayerChainRarity(isInstantWin) {
      if (
        typeof FootyEngineKit === 'undefined' ||
        typeof FootyEngineKit.computeRaritySummary !== 'function'
      ) {
        return {};
      }
      const picks = [];
      const slotPicks = {};
      const steps = (activeGameData && activeGameData.steps) || [];
      const buckets = activeGameData && activeGameData.rarity_buckets;
      steps.forEach((st, idx) => {
        const rec = stepRecords[idx];
        const isSolved = Boolean(
          rec && (rec.status === 'correct' || rec.status === 'instant_win') && rec.guessed
        );
        if (isSolved) {
          slotPicks[String(idx)] = rec.guessed;
        }
        if (isSolved || !isInstantWin) {
          const w = isSolved ? resolveStepPlayerRarityWeight(st, rec, buckets) : null;
          const stBenchmarks = resolveStepBenchmarks(st, buckets);
          picks.push({
            slotKey: String(idx),
            name: isSolved ? rec.guessed : null,
            weight: w,
            label: st.club || `#${st.step_number}`,
            solved: isSolved,
            candidates: st.valid_players,
            weightStr: st.rarity_weights,
            mostPopular: stBenchmarks ? stBenchmarks.mostPopular : undefined,
            rarestPossible: stBenchmarks ? stBenchmarks.rarestPossible : undefined,
            buckets,
          });
        }
      });
      return {
        ...FootyEngineKit.computeRaritySummary(
          picks,
          (activeGameData && activeGameData.total_steps) || steps.length,
          { instantWin: Boolean(isInstantWin), buckets }
        ),
        slotPicks,
      };
    }

    function getCompletedScore() {
      return stepRecords.filter((r) => r && (r.status === 'correct' || r.status === 'instant_win'))
        .length;
    }

    function endGame(won, instantWin) {
      if (varLifecycle) varLifecycle.clearPendingLoss();
      if (gameOver) return;
      gameOver = true;
      wrongGuesses?.refreshVarButtons?.();
      didInstantWin = instantWin;

      // Fill unreached steps with unreached status
      for (let i = 0; i < activeGameData.steps.length; i++) {
        if (!stepRecords[i]) {
          stepRecords[i] = {
            step_number: activeGameData.steps[i].step_number,
            status: instantWin ? 'instant_win_unreached' : 'unreached',
            guessed: null,
          };
        }
      }
      saveSessionProgress();

      // Hide active guess panel
      const guessPanel = document.getElementById('fa-guess-panel');
      if (guessPanel) guessPanel.style.display = 'none';
      const addLifeBtn = document.getElementById('add-life-btn');
      if (addLifeBtn) addLifeBtn.classList.add('hidden');

      // Reveal player identity & all hints
      revealMysteryPlayerCard({ isNew: won || instantWin, won: won || instantWin });

      // Update chain nodes UI
      renderChainUI();

      if (FootyEngineKit.isPassAndPlayActive()) {
        FootyEngineKit.onMatchEnd({
          reason: instantWin ? 'mystery_player_bonus' : won ? 'board_complete' : 'out_of_lives',
        });
        return;
      }

      // Reveal End-Game Career Breakdown
      showEndGameSummary(won);

      // Record session in FootyStorage
      const totalSteps = activeGameData.total_steps;
      const finalScore = didInstantWin ? totalSteps : getCompletedScore();
      const isFullWin = didInstantWin || finalScore === totalSteps;
      const isPartial = !isFullWin && finalScore > 0;
      const outcome = isFullWin ? 'win' : isPartial ? 'partial' : 'loss';

      storage.recordResult(puzzleNum, isFullWin, finalScore, totalSteps, isBackInTime, outcome);

      const stats = storage.getStats();
      const bitLinks = FootyUI.buildBackInTimeLinks(GAME_ID, maxBackDays, storage, puzzleNum);

      // Populate best streak
      const bestEl = document.getElementById('modal-best');
      if (bestEl) bestEl.textContent = stats.bestStreak || 0;

      modal.show(
        buildResultModalPayload({
          isRestore: false,
          won: isFullWin,
          score: finalScore,
          outcome,
          isPartial,
          didInstantWin,
          stats,
          bitLinks,
        })
      );

      if (bitLinks.length) document.getElementById('bit-wrapper')?.classList.remove('hidden');
    }

    function buildResultModalPayload({
      isRestore = false,
      won,
      score,
      outcome,
      isPartial,
      didInstantWin: instantWin,
      stats,
      bitLinks,
    }) {
      const totalSteps = activeGameData.total_steps;
      let modalTitle = FootyI18n.t('pc_chain_completed_title', 'CHAIN COMPLETED!');
      let modalMsg = FootyI18n.t('pc_win_modal_msg', { player: activeGameData.target_player });

      if (instantWin) {
        modalTitle = FootyI18n.t('pc_instant_win_title', 'INSTANT WIN!');
        modalMsg = FootyI18n.t('pc_instant_win_modal_msg', {
          player: activeGameData.target_player,
        });
      } else if (isPartial) {
        modalTitle = FootyI18n.t('pc_chain_survived_title', 'CHAIN SURVIVED!');
        modalMsg = FootyI18n.t('pc_partial_modal_msg', {
          player: activeGameData.target_player,
          score,
          total: totalSteps,
        });
      } else if (!won) {
        modalTitle = FootyI18n.t('top10_game_over_title', 'GAME OVER');
        modalMsg = FootyI18n.t(
          FootyEngineKit.isActiveLeagueMode(GAME_ID)
            ? 'pc_loss_modal_msg_league'
            : 'pc_loss_modal_msg',
          { player: activeGameData.target_player }
        );
      }

      const emojis = stepRecords
        .map((r) => {
          if (r.status === 'instant_win') return '⭐️';
          if (r.status === 'correct') return '🟩';
          if (r.status === 'skipped') return '⏭️';
          return '⬛';
        })
        .join('');

      return {
        isRestore,
        gameId: GAME_ID,
        puzzleNum: puzzleNum,
        won,
        outcome,
        isPartial,
        title: modalTitle,
        message: modalMsg,
        score,
        maxScore: totalSteps,
        lives: livesCtrl.get(),
        initialLives: INITIAL_LIVES,
        customEmojiGrid: emojis,
        didInstantWin: instantWin,
        streak: stats.streak,
        playerName: activeGameData.target_player,
        targetName: activeGameData.target_player,
        targetType: 'player',
        extraText: activeGameData.target_player,
        extraPlayerId: activeGameData.target_player_id ?? null,
        extraPlayerName: activeGameData.target_player,
        backInTimeLinks: bitLinks,
        ...computePlayerChainRarity(instantWin),
      };
    }

    function showEndGameSummary(_won) {
      const summarySec = document.getElementById('endgame-summary-section');
      summarySec.classList.remove('hidden');

      const revealedTargetEl = document.getElementById('revealed-target-name');
      if (revealedTargetEl) {
        if (
          typeof FootyUI !== 'undefined' &&
          typeof FootyUI.renderPlayerProfileLink === 'function'
        ) {
          revealedTargetEl.innerHTML = FootyUI.renderPlayerProfileLink(
            activeGameData.target_player,
            activeGameData.target_player_id
          );
        } else {
          revealedTargetEl.textContent = activeGameData.target_player;
        }
      }
      document.getElementById('revealed-target-nat').textContent =
        typeof FootyI18n !== 'undefined' && FootyI18n.translateNationality
          ? FootyI18n.translateNationality(activeGameData.target_nationality)
          : activeGameData.target_nationality || 'Unknown';
      document.getElementById('revealed-target-pos').textContent =
        typeof FootyI18n !== 'undefined' && FootyI18n.translatePosition
          ? FootyI18n.translatePosition(activeGameData.target_position)
          : activeGameData.target_position || 'Forward';

      const container = document.getElementById('summary-steps-container');
      container.textContent = '';

      const PAGE_SIZE = 100;

      const targetNorm = activeGameData.target_player
        ? FootyUI.normalizeStr(activeGameData.target_player)
        : '';
      const guessedNormSet = new Set();
      for (let i = 0; i < guessedPlayers.length; i++) {
        const entry = guessedPlayers[i];
        if (!entry) continue;
        if (typeof entry === 'object') {
          const rawName = entry.Name || entry.name || entry.player_name || '';
          const normName = FootyUI.normalizeStr(rawName);
          if (normName) guessedNormSet.add(normName);
          const aliases = Array.isArray(entry.Aliases)
            ? entry.Aliases
            : Array.isArray(entry.aliases)
              ? entry.aliases
              : null;
          if (aliases) {
            for (let j = 0; j < aliases.length; j++) {
              const normAlias = FootyUI.normalizeStr(aliases[j]);
              if (normAlias) guessedNormSet.add(normAlias);
            }
          }
        } else {
          const normName = FootyUI.normalizeStr(String(entry));
          if (normName) guessedNormSet.add(normName);
        }
      }

      activeGameData.steps.forEach((step, idx) => {
        const rec = stepRecords[idx];
        const card = document.createElement('div');
        card.className =
          'bg-surface border border-white/10 rounded-2xl p-4 sm:p-5 space-y-3 shadow-lg';

        const constraintsStr = step.active_clubs.join(' & ');
        const hasInlineList = Array.isArray(step.valid_players);
        let validList = hasInlineList ? step.valid_players : [];
        let activeRarityWeights = hasInlineList ? step.rarity_weights : '';
        const totalValidCount =
          typeof step.valid_players_count === 'number'
            ? step.valid_players_count
            : validList.length;

        const topRow = document.createElement('div');
        topRow.className =
          'flex flex-wrap items-center justify-between gap-2 border-b border-white/5 pb-3';

        const leftCol = document.createElement('div');
        const stepMeta = document.createElement('div');
        stepMeta.className =
          'text-[10px] font-mono uppercase tracking-widest text-accent font-bold';
        stepMeta.textContent = tr('pc_step_meta', `STEP ${step.step_number} · ${step.club}`, {
          num: step.step_number,
          club: step.club,
        });

        const playedForP = document.createElement('p');
        playedForP.className =
          'font-title text-sm sm:text-base font-bold text-on-background mt-0.5';
        playedForP.appendChild(document.createTextNode(tr('pc_played_for', 'Played for: ')));
        const constraintsSpan = document.createElement('span');
        constraintsSpan.className = 'text-accent';
        constraintsSpan.textContent = constraintsStr;
        playedForP.appendChild(constraintsSpan);

        leftCol.appendChild(stepMeta);
        leftCol.appendChild(playedForP);

        const hasKit = typeof FootyEngineKit !== 'undefined';
        const buckets = activeGameData && activeGameData.rarity_buckets;
        const stepBenchmarks = resolveStepBenchmarks(step, buckets);

        const rightCol = document.createElement('div');
        rightCol.className = 'flex items-center gap-1.5 flex-wrap justify-end';
        if (rec && rec.guessed) {
          const isWinPick = rec.status === 'instant_win';
          const pickSpan = document.createElement('span');
          pickSpan.className = `text-xs font-mono px-2.5 py-1 rounded-lg ${isWinPick ? 'bg-amber-500/15 dark:bg-amber-400/15 text-amber-800 dark:text-amber-300 border border-amber-600/35 dark:border-amber-400/30' : 'bg-correct/15 text-correct border border-correct/30'}`;
          pickSpan.appendChild(document.createTextNode(tr('pc_your_pick', 'Your pick: ')));
          const guessStrong = document.createElement('strong');
          guessStrong.className = 'font-bold';
          guessStrong.textContent = rec.guessed;
          pickSpan.appendChild(guessStrong);
          rightCol.appendChild(pickSpan);
          if (hasKit && typeof FootyEngineKit.createRarityBadge === 'function') {
            const pw = resolveStepPlayerRarityWeight(step, rec, buckets);
            if (pw !== null) {
              const rBadge = FootyEngineKit.createRarityBadge(pw);
              if (rBadge) rightCol.appendChild(rBadge);
            }
          }
        } else if (rec && rec.status === 'skipped') {
          const skipSpan = document.createElement('span');
          skipSpan.className =
            'text-xs font-mono px-2.5 py-1 rounded-lg bg-amber-500/10 text-amber-800 dark:text-amber-400 border border-amber-600/30 dark:border-amber-500/25';
          skipSpan.textContent = tr('pc_skipped', 'Skipped');
          rightCol.appendChild(skipSpan);
        }

        topRow.appendChild(leftCol);
        topRow.appendChild(rightCol);
        card.appendChild(topRow);

        if (
          stepBenchmarks &&
          hasKit &&
          typeof FootyEngineKit.createCandidateBenchmarksStrip === 'function'
        ) {
          const strip = FootyEngineKit.createCandidateBenchmarksStrip(stepBenchmarks);
          if (strip) card.appendChild(strip);
        }

        const details = document.createElement('details');
        details.className = 'group cursor-pointer';

        const summary = document.createElement('summary');
        summary.className =
          'text-xs font-mono text-on-surface-variant hover:text-accent cursor-pointer flex items-center justify-between py-1 transition-colors select-none';
        const summaryLabel = document.createElement('span');
        summaryLabel.className = 'font-medium';
        summaryLabel.textContent = tr(
          'pc_show_valid',
          `Show all ${totalValidCount} valid footballers`,
          { count: totalValidCount }
        );
        const expandIcon = document.createElement('span');
        expandIcon.className =
          'material-symbols-outlined text-sm transition-transform group-open:rotate-180';
        expandIcon.setAttribute('aria-hidden', 'true');
        expandIcon.textContent = 'expand_more';
        summary.appendChild(summaryLabel);
        summary.appendChild(expandIcon);
        details.appendChild(summary);

        const detailsContent = document.createElement('div');
        detailsContent.className =
          'details-content mt-3 pt-3 border-t border-white/5 flex flex-wrap gap-1.5';

        let renderedCount = 0;
        let initialized = false;
        let showMoreBtn = null;

        function renderNextPage() {
          if (showMoreBtn) {
            showMoreBtn.remove();
            showMoreBtn = null;
          }

          const end = Math.min(renderedCount + PAGE_SIZE, validList.length);
          const fragment = document.createDocumentFragment();

          const popNorm =
            stepBenchmarks && stepBenchmarks.mostPopular
              ? FootyUI.normalizeStr(stepBenchmarks.mostPopular.name)
              : '';
          const rareNorm =
            stepBenchmarks && stepBenchmarks.rarestPossible
              ? FootyUI.normalizeStr(stepBenchmarks.rarestPossible.name)
              : '';

          for (let i = renderedCount; i < end; i++) {
            const p = validList[i];
            const pName =
              typeof p === 'object' && p ? p.Name || p.name || p.player_name || '' : String(p);
            const normP = FootyUI.normalizeStr(pName);
            const isTarget = Boolean(targetNorm && normP === targetNorm);
            const isUserGuessed = Boolean(normP && guessedNormSet.has(normP));
            const isRarest = Boolean(rareNorm && normP === rareNorm);
            const isPop = Boolean(popNorm && normP === popNorm && !isRarest);

            let cls =
              'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-mono border transition-all ';
            if (isTarget) {
              cls +=
                'bg-amber-500/15 dark:bg-amber-400/20 text-amber-800 dark:text-amber-300 border-amber-600/40 dark:border-amber-400/40 font-bold shadow-sm';
            } else if (isUserGuessed || isRarest) {
              cls += 'bg-accent/15 text-accent border-accent/30 font-bold';
            } else if (isPop) {
              cls += 'bg-white/10 text-white border-white/25 font-semibold';
            } else {
              cls +=
                'bg-surface-container-high text-on-surface-variant border-white/5 hover:border-white/10';
            }

            const badge = document.createElement('span');
            badge.className = cls;
            badge.textContent = isTarget ? `${pName} ⭐` : pName;
            if (
              hasKit &&
              typeof activeRarityWeights === 'string' &&
              activeRarityWeights.length > 0 &&
              (typeof FootyEngineKit.getRarityWeightAtIndex === 'function' ||
                typeof FootyEngineKit.lookupPlayerRarityWeight === 'function')
            ) {
              const pw =
                typeof FootyEngineKit.getRarityWeightAtIndex === 'function'
                  ? FootyEngineKit.getRarityWeightAtIndex(i, activeRarityWeights, buckets)
                  : FootyEngineKit.lookupPlayerRarityWeight(
                      pName,
                      validList,
                      activeRarityWeights,
                      buckets
                    );
              const wSpan = document.createElement('span');
              wSpan.className = 'text-[10px] opacity-75';
              wSpan.textContent = String(pw);
              badge.appendChild(wSpan);
            }
            fragment.appendChild(badge);
          }

          renderedCount = end;

          if (renderedCount < validList.length) {
            const remaining = validList.length - renderedCount;
            showMoreBtn = document.createElement('button');
            showMoreBtn.type = 'button';
            showMoreBtn.className =
              'w-full mt-2 px-3 py-2 rounded-lg text-xs font-mono font-bold bg-surface-container-high text-accent border border-accent/30 hover:bg-accent/15 transition-colors cursor-pointer';
            showMoreBtn.textContent = tr('pc_show_more', `Show more (${remaining} remaining)`, {
              remaining,
            });
            showMoreBtn.addEventListener('click', renderNextPage);
            fragment.appendChild(showMoreBtn);
          }

          detailsContent.appendChild(fragment);
        }

        details.addEventListener('toggle', () => {
          if (details.open && !initialized) {
            initialized = true;
            if (hasInlineList || !step.valid_names_pool) {
              renderNextPage();
              return;
            }
            detailsContent.textContent = '';
            const loadingMsg = document.createElement('p');
            loadingMsg.className = 'text-xs font-mono text-on-surface-variant py-1';
            loadingMsg.textContent = tr('pc_loading_valid', 'Loading valid footballers...');
            detailsContent.appendChild(loadingMsg);

            loadStepValidNamesPool(step)
              .then(({ names, rarityWeights }) => {
                let mergedNames = Array.isArray(names) ? names.slice() : [];
                if (Array.isArray(step._varAddedNames) && step._varAddedNames.length > 0) {
                  const existingNorms = new Set(
                    mergedNames.map((n) => FootyUI.normalizeStr(String(n || '')))
                  );
                  for (let k = 0; k < step._varAddedNames.length; k++) {
                    const extraName = step._varAddedNames[k];
                    const extraNorm = FootyUI.normalizeStr(extraName);
                    if (extraNorm && !existingNorms.has(extraNorm)) {
                      existingNorms.add(extraNorm);
                      mergedNames.push(extraName);
                    }
                  }
                }
                validList = mergedNames;
                activeRarityWeights = rarityWeights || '';
                renderedCount = 0;
                detailsContent.textContent = '';
                renderNextPage();
              })
              .catch(() => {
                detailsContent.textContent = '';
                const errMsg = document.createElement('p');
                errMsg.className = 'text-xs font-mono text-amber-800 dark:text-amber-400 py-1';
                errMsg.textContent = tr(
                  'pc_load_error',
                  'Could not load the full footballers list. Check your connection and reopen to try again.'
                );
                detailsContent.appendChild(errMsg);
                initialized = false;
              });
          }
        });

        details.appendChild(detailsContent);
        card.appendChild(details);
        container.appendChild(card);
      });
    }
  }
);
