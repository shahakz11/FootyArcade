function getScorerKey(scorer, index) {
  if (
    scorer &&
    scorer.player_id !== undefined &&
    scorer.player_id !== null &&
    String(scorer.player_id).trim() !== ''
  ) {
    return String(scorer.player_id).trim();
  }
  if (scorer && scorer.is_var && scorer.player_name) {
    return `var:${FootyUI.normalizeStr(scorer.player_name)}`;
  }
  return `row:${index}`;
}

FootyUI.bootGamePermalink(
  {
    gameId: 'top_scorers',
    embeddedData:
      typeof DAILY_SCORERS_GAME !== 'undefined'
        ? DAILY_SCORERS_GAME
        : { name: 'Real Madrid', scorers: [] },
    embeddedPuzzleNum: typeof PUZZLE_NUMBER !== 'undefined' ? PUZZLE_NUMBER : 0,
    embeddedPuzzleId: typeof PUZZLE_ID !== 'undefined' ? PUZZLE_ID : undefined,
    embeddedIsBackInTime: typeof IS_BACK_IN_TIME !== 'undefined' ? IS_BACK_IN_TIME : false,
    embeddedDayOffset: typeof DAY_OFFSET !== 'undefined' ? DAY_OFFSET : 0,
    maxBackDays: typeof MAX_BACK_DAYS !== 'undefined' ? MAX_BACK_DAYS : 7,
  },
  ({ gameData: activeScorersGame, puzzleNum, puzzleId, isBackInTime, dayOffset }) => {
    const resolvedPuzzleId =
      puzzleId !== undefined
        ? puzzleId
        : activeScorersGame && (activeScorersGame.puzzle_id || activeScorersGame.puzzle_num)
          ? activeScorersGame.puzzle_id || activeScorersGame.puzzle_num
          : puzzleNum;

    FootyTop10.init({
      gameId: 'top_scorers',
      gameName: 'Top Scorers',
      accentHex: '#f59e0b',
      initialLives: 6,
      dataKey: 'scorers',
      varStoragePrefix: 'var_scorers',
      puzzleNum,
      puzzleId: resolvedPuzzleId,
      isBackInTime,
      dayOffset,
      maxBackDays: typeof MAX_BACK_DAYS !== 'undefined' ? MAX_BACK_DAYS : 7,
      gameNote: typeof GAME_NOTE !== 'undefined' ? GAME_NOTE : '',
      allPlayers: typeof ALL_PLAYERS !== 'undefined' ? ALL_PLAYERS : [],

      getGameData: () => activeScorersGame,
      getItemKey: getScorerKey,

      buildPoolFallback(activeGameData, activeAllPlayers) {
        const pool = [...activeAllPlayers];
        const addedIds = new Set(
          pool
            .filter(
              (p) =>
                p &&
                p.player_id !== undefined &&
                p.player_id !== null &&
                String(p.player_id).trim() !== ''
            )
            .map((p) => String(p.player_id).trim())
        );
        const addedNames = new Set(pool.map((p) => p.Name.toLowerCase()));
        activeGameData.scorers.forEach((tr) => {
          const pid =
            tr &&
            tr.player_id !== undefined &&
            tr.player_id !== null &&
            String(tr.player_id).trim() !== ''
              ? String(tr.player_id).trim()
              : null;
          const nl = tr.player_name.toLowerCase();
          if (pid !== null) {
            if (!addedIds.has(pid)) {
              addedIds.add(pid);
              addedNames.add(nl);
              pool.push({
                player_id: tr.player_id,
                Name: tr.player_name,
                Nationality: tr.nationality || '',
                Position: tr.position || 'Player',
                Age: 0,
                MarketValue: 50000000,
              });
            }
          } else if (!addedNames.has(nl)) {
            addedNames.add(nl);
            pool.push({
              Name: tr.player_name,
              Nationality: tr.nationality || '',
              Position: 'Player',
              Age: 0,
              MarketValue: 50000000,
            });
          }
        });
        return pool;
      },

      resolveSavedKeys(entries, targetSet, scorers) {
        if (!Array.isArray(entries)) return;
        const validKeys = new Set(scorers.map((s, i) => getScorerKey(s, i)));
        entries.forEach((entry) => {
          const rawKey = String(entry ?? '').trim();
          if (!rawKey) return;
          if (validKeys.has(rawKey)) {
            targetSet.add(rawKey);
          } else {
            // Backward compatibility: legacy saves stored player_name strings
            const matchIdx = scorers.findIndex((s, i) => {
              const k = getScorerKey(s, i);
              return !targetSet.has(k) && FootyUI.isPlayerMatch(rawKey, s.player_name);
            });
            if (matchIdx !== -1) {
              targetSet.add(getScorerKey(scorers[matchIdx], matchIdx));
            }
          }
        });
      },

      resolveUnsolvedBoardMatch(raw, normRaw, scorers, guessedPlayers, allPlayersPool) {
        // If user submitted raw text without clicking a dropdown option, prefer an unsolved homonym on the board
        const unsolvedBoardMatch = scorers.find((s, idx) => {
          const k = getScorerKey(s, idx);
          return (
            !guessedPlayers.has(k) &&
            (FootyUI.isPlayerMatch(s.player_name, raw) ||
              FootyUI.normalizeStr(s.player_name) === normRaw)
          );
        });
        if (
          unsolvedBoardMatch &&
          unsolvedBoardMatch.player_id !== undefined &&
          unsolvedBoardMatch.player_id !== null &&
          String(unsolvedBoardMatch.player_id).trim() !== ''
        ) {
          const targetPid = String(unsolvedBoardMatch.player_id).trim();
          return (
            allPlayersPool.find(
              (p) => p && p.player_id != null && String(p.player_id).trim() === targetPid
            ) || {
              player_id: unsolvedBoardMatch.player_id,
              Name: unsolvedBoardMatch.player_name,
              Nationality: unsolvedBoardMatch.nationality || '',
            }
          );
        }
        return null;
      },

      matchGuess(matched, scorers, guessedPlayers, wrongGuesses) {
        const matchedId =
          matched.player_id !== undefined &&
          matched.player_id !== null &&
          String(matched.player_id).trim() !== ''
            ? String(matched.player_id).trim()
            : null;

        // 1. Find matching unsolved row (prefer exact player_id match first)
        let matchedIdx = -1;
        if (matchedId !== null) {
          matchedIdx = scorers.findIndex((scorer, idx) => {
            const scorerKey = getScorerKey(scorer, idx);
            if (guessedPlayers.has(scorerKey)) return false;
            return (
              scorer.player_id !== undefined &&
              scorer.player_id !== null &&
              String(scorer.player_id).trim() === matchedId
            );
          });
        }
        if (matchedIdx === -1) {
          matchedIdx = scorers.findIndex((scorer, idx) => {
            const scorerKey = getScorerKey(scorer, idx);
            if (guessedPlayers.has(scorerKey)) return false;
            // If both carry distinct player_ids, FootyUI.isPlayerMatch returns false
            return FootyUI.isPlayerMatch(matched, scorer);
          });
        }

        // 2. Duplicate check: only block if this exact player_id (or legacy name-only entry) was already guessed
        let alreadyCorrect = false;
        if (matchedIdx === -1) {
          if (matchedId !== null && guessedPlayers.has(matchedId)) {
            alreadyCorrect = true;
          } else {
            alreadyCorrect = scorers.some((scorer, idx) => {
              const scorerKey = getScorerKey(scorer, idx);
              return guessedPlayers.has(scorerKey) && FootyUI.isPlayerMatch(matched, scorer);
            });
          }
        }
        const alreadyWrong = matchedIdx === -1 && !alreadyCorrect && wrongGuesses.has(matched);

        return {
          alreadyCorrect,
          alreadyWrong,
          matchedIndices: matchedIdx !== -1 ? [matchedIdx] : [],
        };
      },

      renderRowCells({ item: scorer, index: i, row, mobHints, hintStateClass }) {
        const mobClubSpan = document.createElement('span');
        mobClubSpan.className = `hint-cell ${hintStateClass}`;
        mobClubSpan.id = `hint-club-mob-${i}`;
        mobClubSpan.textContent = scorer.club_name || '';
        const mobGoalsSpan = document.createElement('span');
        mobGoalsSpan.className = `hint-cell ${hintStateClass}`;
        mobGoalsSpan.id = `hint-goals-mob-${i}`;
        mobGoalsSpan.textContent = `(${scorer.goals} goals)`;
        mobHints.appendChild(mobClubSpan);
        mobHints.appendChild(mobGoalsSpan);

        // Goals cell
        const goalsTd = document.createElement('td');
        goalsTd.className = 'py-3 px-3 text-right font-mono font-bold text-accent';
        const goalsSpan = document.createElement('span');
        goalsSpan.className = `hint-cell ${hintStateClass}`;
        goalsSpan.id = `hint-goals-${i}`;
        goalsSpan.textContent =
          scorer.goals !== undefined && scorer.goals !== null ? String(scorer.goals) : '';
        goalsTd.appendChild(goalsSpan);
        row.appendChild(goalsTd);

        // Club cell
        const clubTd = document.createElement('td');
        clubTd.className = 'py-3 px-3 text-sm text-on-surface-variant hidden sm:table-cell';
        const clubSpan = document.createElement('span');
        clubSpan.className = `hint-cell ${hintStateClass}`;
        clubSpan.id = `hint-club-${i}`;
        clubSpan.textContent = scorer.club_name || '';
        clubTd.appendChild(clubSpan);
        row.appendChild(clubTd);

        // Appearances cell
        const appsTd = document.createElement('td');
        appsTd.className =
          'py-3 px-3 text-center font-mono text-xs text-on-surface-variant hidden md:table-cell';
        const appsSpan = document.createElement('span');
        appsSpan.className = `hint-cell ${hintStateClass}`;
        appsSpan.id = `hint-apps-${i}`;
        appsSpan.textContent =
          scorer.appearances !== undefined && scorer.appearances !== null
            ? String(scorer.appearances)
            : '';
        appsTd.appendChild(appsSpan);
        row.appendChild(appsTd);

        // Nationality cell
        const natTd = document.createElement('td');
        natTd.className = 'py-3 px-3 text-sm text-on-surface-variant hidden lg:table-cell';
        const natSpan = document.createElement('span');
        natSpan.className = `hint-cell ${hintStateClass}`;
        natSpan.id = `hint-nat-${i}`;
        natSpan.textContent = scorer.nationality
          ? typeof FootyI18n !== 'undefined' && FootyI18n.translateNationality
            ? FootyI18n.translateNationality(scorer.nationality)
            : scorer.nationality
          : '';
        natTd.appendChild(natSpan);
        row.appendChild(natTd);
      },

      hintElementIds(index) {
        return [
          `hint-goals-${index}`,
          `hint-goals-mob-${index}`,
          `hint-club-${index}`,
          `hint-club-mob-${index}`,
          `hint-apps-${index}`,
          `hint-nat-${index}`,
        ];
      },

      getHintAnnouncementParts(scorer, isEs) {
        const goalsPart =
          scorer.goals != null ? (isEs ? `${scorer.goals} goles` : `${scorer.goals} goals`) : '';
        const clubPart = scorer.club_name || '';
        const appsPart =
          scorer.appearances != null
            ? isEs
              ? `${scorer.appearances} partidos`
              : `${scorer.appearances} appearances`
            : '';
        const natPart = scorer.nationality
          ? isEs && typeof FootyI18n !== 'undefined' && FootyI18n.translateNationality
            ? FootyI18n.translateNationality(scorer.nationality)
            : scorer.nationality
          : '';
        return [goalsPart, clubPart, appsPart, natPart];
      },

      getSortValue(scorer) {
        return parseInt(scorer.goals, 10);
      },

      getVarSessionKey(_phase, ctx) {
        const key = ctx.puzzleId != null && ctx.puzzleId !== '' ? ctx.puzzleId : ctx.puzzleNum;
        return `var_scorers_${ctx.gameId}_${key}`;
      },

      buildVarContext(playerName, activeGameData) {
        const compName = activeGameData.name || '';
        const lastScorer = activeGameData.scorers[activeGameData.scorers.length - 1];
        const lowestGoals = parseInt(lastScorer?.goals || 5, 10);
        return `Top goalscorers for ${compName}. 10th-place cutoff is ${lowestGoals} goals. The goals field MUST be strictly the goals scored in ${compName} ONLY (never domestic league or all-competition totals). Verify if ${playerName} scored at least ${lowestGoals} goals in this exact competition and season.`;
      },

      parseVarApproval(playerName, res, activeGameData, allPlayersPool) {
        if (!res || typeof res !== 'object') return null;

        // 1. Determine goals
        let goalsNum = 0;
        if (res.goals && !isNaN(res.goals)) {
          goalsNum = parseInt(res.goals, 10);
        } else {
          const raw = ((res.stat || '') + ' ' + (res.reason || '')).toLowerCase();
          const m = raw.match(/(\d+)\s*(?:goals?|g\b)/i);
          if (m) goalsNum = parseInt(m[1], 10);
        }

        // Sanity guard against domestic league hallucination in Champions League single-season tallies
        const compName = activeGameData.name || '';
        const isUclSingleSeason =
          compName.toLowerCase().includes('champions league') &&
          !/all[\s-]*time|career|history/i.test(compName);
        if (isUclSingleSeason && goalsNum > 17) {
          console.warn(
            `[VAR Top Scorers] Goals ${goalsNum} exceeds single-season Champions League record (17). Rejecting client approval.`
          );
          return null;
        }

        const lastScorer = activeGameData.scorers[activeGameData.scorers.length - 1];
        const minGoals = parseInt(lastScorer?.goals || 0, 10);
        if (!(minGoals > 0) || !(goalsNum > 0) || goalsNum < minGoals) {
          console.warn(
            `[VAR Top Scorers] Goals ${goalsNum} is missing or below cutoff ${minGoals}. Rejecting client approval.`
          );
          return null;
        }

        // 2. Determine club, apps, nationality
        const poolPlayer =
          allPlayersPool.find(
            (p) => FootyUI.normalizeStr(p.Name) === FootyUI.normalizeStr(playerName)
          ) ||
          (typeof FootyUI !== 'undefined' && FootyUI.FootyCatalog
            ? FootyUI.FootyCatalog.findCached('players', playerName)
            : null);
        const natDisplay = res.nationality || poolPlayer?.Nationality || '—';
        let clubDisplay = res.club || '—';
        if (clubDisplay === '—') {
          const forMatch = (res.reason || '').match(
            /(?:for|with|at)\s+([A-Za-z0-9\s.]+?)(?:\s+in|\s+during|\s*,|\s*\.|\s*\(|$)/i
          );
          if (forMatch && forMatch[1]) clubDisplay = forMatch[1].trim();
          else if (activeGameData.mode === 'club') clubDisplay = activeGameData.name;
        }
        const appsDisplay =
          res.appearances || res.apps || res.stat?.match(/(\d+)\s*apps?/i)?.[1] || '—';

        return {
          sortValue: goalsNum,
          record: {
            player_id: poolPlayer?.player_id ?? null,
            player_name: playerName,
            club_name: clubDisplay,
            goals: goalsNum,
            appearances: appsDisplay,
            nationality: natDisplay,
            is_var: true,
            var_reason: res.reason,
          },
        };
      },

      parseCloudOverride(ov, activeGameData, allPlayersPool) {
        if (!ov || typeof ov !== 'object') return null;
        const playerName = ov.player_name;
        if (!playerName) return null;

        let goalsNum = 0;
        if (ov.goals !== undefined && ov.goals !== null && ov.goals !== '' && !isNaN(ov.goals)) {
          goalsNum = parseInt(ov.goals, 10);
        } else {
          const raw = ((ov.stat || '') + ' ' + (ov.reason || '')).toLowerCase();
          const m = raw.match(/(\d+)\s*(?:goals?|g\b)/i);
          if (m) goalsNum = parseInt(m[1], 10);
        }

        const compName = (activeGameData && activeGameData.name) || '';
        const isUclSingleSeason =
          compName.toLowerCase().includes('champions league') &&
          !/all[\s-]*time|career|history/i.test(compName);
        if (isUclSingleSeason && goalsNum > 17) {
          return null;
        }

        const scorers =
          activeGameData && Array.isArray(activeGameData.scorers) ? activeGameData.scorers : [];
        const lastScorer = scorers[scorers.length - 1];
        const minGoals = parseInt(lastScorer?.goals || 0, 10);
        if (
          !(minGoals > 0) ||
          !Number.isFinite(goalsNum) ||
          !(goalsNum > 0) ||
          goalsNum < minGoals
        ) {
          return null;
        }
        const poolPlayer =
          allPlayersPool.find(
            (p) => FootyUI.normalizeStr(p.Name) === FootyUI.normalizeStr(playerName)
          ) ||
          (typeof FootyUI !== 'undefined' && FootyUI.FootyCatalog
            ? FootyUI.FootyCatalog.findCached('players', playerName)
            : null);
        const natDisplay = ov.nationality || poolPlayer?.Nationality || '—';
        const clubDisplay = ov.club || ov.to_club || ov.from_club || activeGameData.name || '—';
        const resolvedPlayerId =
          ov.player_id != null && ov.player_id !== ''
            ? ov.player_id
            : (poolPlayer?.player_id ?? null);

        return {
          sortValue: goalsNum,
          record: {
            player_id: resolvedPlayerId,
            player_name: playerName,
            club_name: clubDisplay,
            goals: goalsNum,
            appearances: ov.appearances || ov.stat?.match(/(\d+)\s*apps?/i)?.[1] || '—',
            nationality: natDisplay,
            is_var: true,
            var_reason: ov.reason,
          },
          poolEntry: { Name: playerName, Nationality: natDisplay, Position: 'Player', Age: 0 },
        };
      },

      getEndModalCopy({ isFullWin, isPartial, score, total }) {
        const t = (key, params, fallback) =>
          typeof FootyI18n !== 'undefined' && FootyI18n.t ? FootyI18n.t(key, params) : fallback;
        return {
          title: isFullWin
            ? t('top_scorers_win_title', null, 'GOLDEN BOOT')
            : isPartial
              ? t('top10_solid_effort_title', null, 'SOLID EFFORT!')
              : t('top10_game_over_title', null, 'GAME OVER'),
          message: isFullWin
            ? t('top_scorers_win_msg', null, 'Incredible! You solved the scorers grid flawlessly.')
            : isPartial
              ? t(
                  'top_scorers_partial_msg',
                  { score, total },
                  `Full time whistle! You cleared the board and found ${score} out of ${total} top scorers.`
                )
              : t(
                  'top_scorers_loss_msg',
                  { score, total },
                  `You found ${score} out of ${total} top scorers.`
                ),
        };
      },

      getExtraModalFields(activeGameData) {
        return {
          targetType: activeGameData.mode || 'auto',
          playerName:
            activeGameData.scorers && activeGameData.scorers[0]
              ? activeGameData.scorers[0].player_name
              : '',
        };
      },
    });
  }
);
