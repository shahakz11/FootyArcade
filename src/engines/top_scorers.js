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

      renderRowCells({ item: scorer, index: i, row, mobHints, hintStateClass }) {
        const mobClubSpan = document.createElement('span');
        mobClubSpan.className = `hint-cell ${hintStateClass}`;
        mobClubSpan.id = `hint-club-mob-${i}`;
        mobClubSpan.textContent = scorer.club_name || '';
        const mobGoalsSpan = document.createElement('span');
        mobGoalsSpan.className = `hint-cell ${hintStateClass}`;
        mobGoalsSpan.id = `hint-goals-mob-${i}`;
        mobGoalsSpan.textContent = FootyI18n.tr(
          'top_scorers_mob_goals',
          `(${scorer.goals} goals)`,
          {
            goals: scorer.goals,
          }
        );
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

      buildVarContext(playerName, activeGameData) {
        const compName = (activeGameData && activeGameData.name) || '';
        const lastScorer = activeGameData.scorers[activeGameData.scorers.length - 1];
        const lowestGoals = parseInt(lastScorer?.goals || 5, 10);
        const clubSpanMatch = compName
          .trim()
          .match(/^(.+?)\s*\(\s*(\d{4})\s*[-–—]\s*(\d{4})\s*\)$/);
        if (clubSpanMatch) {
          const targetClub = clubSpanMatch[1].trim();
          const startYear = clubSpanMatch[2];
          const yearRange = `${startYear}–${clubSpanMatch[3]}`;
          return `Top goalscorers for ${targetClub} (${yearRange}). 10th-place cutoff is ${lowestGoals} goals. The goals field MUST be senior goals scored specifically for ${targetClub} during ${yearRange} in Big-5 top-flight leagues (Premier League, La Liga, Serie A, Bundesliga, Ligue 1) plus UEFA Champions League and UEFA Europa League main tournaments ONLY (exclude second-tier leagues such as Championship, 2. Bundesliga, Segunda Division, Serie B, Ligue 2, domestic cups, and goals for other clubs or outside this year range), and club MUST match ${targetClub}. If ${playerName} joined ${targetClub} before ${startYear}, you MUST subtract all pre-${startYear} seasons and never use full club career totals; return accepted=false if exact per-season splits cannot be verified. Verify if ${playerName} scored at least ${lowestGoals} qualifying goals for ${targetClub} in ${yearRange}.`;
        }
        const isDomesticLeague =
          /\b(?:premier\s*league|la\s*liga|serie\s*a|bundesliga|ligue\s*1|eredivisie|primeira\s*liga|liga\s*portugal|scottish\s*premiership|super\s*lig|süper\s*lig|mls|major\s*league\s*soccer|brasileirão|brasileirao|championship|pro\s*league)\b/i.test(
            compName
          );
        if (isDomesticLeague) {
          return `Top goalscorers for ${compName}. 10th-place cutoff is ${lowestGoals} goals. The goals field MUST be strictly the goals scored in ${compName} ONLY (never domestic cup, European competition, or all-competition totals). Verify if ${playerName} scored at least ${lowestGoals} goals in this exact league and season.`;
        }
        return `Top goalscorers for ${compName}. 10th-place cutoff is ${lowestGoals} goals. The goals field MUST be strictly the goals scored in ${compName} ONLY (never domestic league or all-competition totals). Verify if ${playerName} scored at least ${lowestGoals} goals in this exact competition and season.`;
      },

      parseVarApproval(playerName, res, activeGameData, allPlayersPool, matchedPlayer) {
        if (!res || typeof res !== 'object') return null;

        // 1. Determine goals
        let goalsNum = 0;
        if (res.goals && !isNaN(res.goals)) {
          goalsNum = parseInt(res.goals, 10);
        } else {
          const raw = ((res.stat || '') + ' ' + (res.reason_en || res.reason || '')).toLowerCase();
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
        const matchedPid =
          matchedPlayer &&
          typeof matchedPlayer === 'object' &&
          matchedPlayer.player_id != null &&
          String(matchedPlayer.player_id).trim() !== ''
            ? matchedPlayer.player_id
            : null;
        const resPid =
          res.player_id != null && String(res.player_id).trim() !== '' ? res.player_id : null;
        const poolList = Array.isArray(allPlayersPool) ? allPlayersPool : [];
        const poolPlayer =
          (matchedPid != null
            ? poolList.find(
                (p) =>
                  p &&
                  p.player_id != null &&
                  String(p.player_id).trim() === String(matchedPid).trim()
              )
            : null) ||
          poolList.find(
            (p) => p && FootyUI.normalizeStr(p.Name) === FootyUI.normalizeStr(playerName)
          ) ||
          (typeof FootyUI !== 'undefined' && FootyUI.FootyCatalog
            ? FootyUI.FootyCatalog.findCached('players', playerName)
            : null);
        const resolvedPlayerId = matchedPid ?? resPid ?? poolPlayer?.player_id ?? null;
        const natDisplay =
          res.nationality ||
          (matchedPlayer && typeof matchedPlayer === 'object' ? matchedPlayer.Nationality : '') ||
          poolPlayer?.Nationality ||
          '—';
        let clubDisplay = res.club || '—';
        if (clubDisplay === '—') {
          const forMatch = (res.reason_en || res.reason || '').match(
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
            player_id: resolvedPlayerId,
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
        const normOvPid =
          ov.player_id !== undefined && ov.player_id !== null && String(ov.player_id).trim() !== ''
            ? String(ov.player_id).trim()
            : null;
        const poolPlayer =
          (normOvPid !== null
            ? allPlayersPool.find(
                (p) =>
                  p &&
                  p.player_id !== undefined &&
                  p.player_id !== null &&
                  String(p.player_id).trim() === normOvPid
              )
            : null) ||
          allPlayersPool.find(
            (p) => FootyUI.normalizeStr(p.Name) === FootyUI.normalizeStr(playerName)
          ) ||
          (typeof FootyUI !== 'undefined' && FootyUI.FootyCatalog
            ? FootyUI.FootyCatalog.findCached('players', playerName)
            : null);
        const natDisplay = ov.nationality || poolPlayer?.Nationality || '—';
        const clubDisplay = ov.club || ov.to_club || ov.from_club || activeGameData.name || '—';
        const resolvedPlayerId =
          normOvPid !== null ? ov.player_id : (poolPlayer?.player_id ?? null);
        const poolEntry = { Name: playerName, Nationality: natDisplay, Position: 'Player', Age: 0 };
        if (
          resolvedPlayerId !== null &&
          resolvedPlayerId !== undefined &&
          String(resolvedPlayerId).trim() !== ''
        ) {
          poolEntry.player_id = resolvedPlayerId;
        }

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
          poolEntry,
        };
      },

      getEndModalCopy({ isFullWin, isPartial, score, total }) {
        return {
          title: isFullWin
            ? FootyI18n.tr('top_scorers_win_title', 'GOLDEN BOOT')
            : isPartial
              ? FootyI18n.tr('top10_solid_effort_title', 'SOLID EFFORT!')
              : FootyI18n.tr('top10_game_over_title', 'GAME OVER'),
          message: isFullWin
            ? FootyI18n.tr(
                'top_scorers_win_msg',
                'Incredible! You solved the scorers grid flawlessly.'
              )
            : isPartial
              ? FootyI18n.tr(
                  'top_scorers_partial_msg',
                  `Full time whistle! You cleared the board and found ${score} out of ${total} top scorers.`,
                  { score, total }
                )
              : FootyI18n.tr(
                  'top_scorers_loss_msg',
                  `You found ${score} out of ${total} top scorers.`,
                  { score, total }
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
