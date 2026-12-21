function getTransferKey(transfer, index) {
  if (
    transfer &&
    transfer.player_id !== undefined &&
    transfer.player_id !== null &&
    String(transfer.player_id).trim() !== ''
  ) {
    return String(transfer.player_id).trim();
  }
  if (transfer && transfer.is_var && transfer.player_name) {
    return `var:${FootyUI.normalizeStr(transfer.player_name)}`;
  }
  return `row:${index}`;
}

function formatOrdinal(n) {
  const num = parseInt(n, 10);
  if (!num || num <= 0) return '10th';
  const mod100 = num % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${num}th`;
  const mod10 = num % 10;
  if (mod10 === 1) return `${num}st`;
  if (mod10 === 2) return `${num}nd`;
  if (mod10 === 3) return `${num}rd`;
  return `${num}th`;
}

FootyUI.bootGamePermalink(
  {
    gameId: 'top_transfers',
    embeddedData:
      typeof DAILY_TRANSFER_GAME !== 'undefined'
        ? DAILY_TRANSFER_GAME
        : { mode: 'club', name: 'Juventus', transfers: [] },
    embeddedPuzzleNum: typeof PUZZLE_NUMBER !== 'undefined' ? PUZZLE_NUMBER : 0,
    embeddedPuzzleId: typeof PUZZLE_ID !== 'undefined' ? PUZZLE_ID : undefined,
    embeddedIsBackInTime: typeof IS_BACK_IN_TIME !== 'undefined' ? IS_BACK_IN_TIME : false,
    embeddedDayOffset: typeof DAY_OFFSET !== 'undefined' ? DAY_OFFSET : 0,
    maxBackDays: typeof MAX_BACK_DAYS !== 'undefined' ? MAX_BACK_DAYS : 7,
  },
  ({ gameData: activeTransferGame, puzzleNum, puzzleId, isBackInTime, dayOffset }) => {
    const resolvedPuzzleId =
      puzzleId !== undefined
        ? puzzleId
        : activeTransferGame && (activeTransferGame.puzzle_id || activeTransferGame.puzzle_num)
          ? activeTransferGame.puzzle_id || activeTransferGame.puzzle_num
          : puzzleNum;

    FootyTop10.init({
      gameId: 'top_transfers',
      gameName: 'Top Transfers',
      accentHex: '#00f0ff',
      initialLives: 5,
      dataKey: 'transfers',
      varStoragePrefix: 'var_transfers',
      puzzleNum,
      puzzleId: resolvedPuzzleId,
      isBackInTime,
      dayOffset,
      maxBackDays: typeof MAX_BACK_DAYS !== 'undefined' ? MAX_BACK_DAYS : 7,
      gameNote: typeof GAME_NOTE !== 'undefined' ? GAME_NOTE : '',
      allPlayers: typeof ALL_PLAYERS !== 'undefined' ? ALL_PLAYERS : [],

      getGameData: () => activeTransferGame,
      getItemKey: getTransferKey,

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
        activeGameData.transfers.forEach((tr) => {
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
                MarketValue: parseFloat(tr.transfer_fee) || 50000000,
              });
            }
          } else if (!addedNames.has(nl)) {
            addedNames.add(nl);
            pool.push({
              Name: tr.player_name,
              Nationality: tr.nationality || '',
              Position: tr.position || 'Player',
              Age: 0,
              MarketValue: parseFloat(tr.transfer_fee) || 50000000,
            });
          }
        });
        return pool;
      },

      resolveSavedKeys(entries, targetSet, transfers) {
        if (!Array.isArray(entries)) return;
        const validKeys = new Set(transfers.map((tr, i) => getTransferKey(tr, i)));
        entries.forEach((entry) => {
          const rawKey = String(entry ?? '').trim();
          if (!rawKey) return;
          if (validKeys.has(rawKey)) {
            targetSet.add(rawKey);
          } else {
            // Backward compatibility: legacy saves stored player_name strings
            const matchIdx = transfers.findIndex((tr, i) => {
              const k = getTransferKey(tr, i);
              return !targetSet.has(k) && FootyUI.isPlayerMatch(rawKey, tr.player_name);
            });
            if (matchIdx !== -1) {
              targetSet.add(getTransferKey(transfers[matchIdx], matchIdx));
            }
          }
        });
      },

      resolveUnsolvedBoardMatch(raw, normRaw, transfers, guessedPlayers, allPlayersPool) {
        const unsolvedBoardMatch = transfers.find((tr, idx) => {
          const k = getTransferKey(tr, idx);
          return (
            !guessedPlayers.has(k) &&
            (FootyUI.isPlayerMatch(tr.player_name, raw) ||
              FootyUI.normalizeStr(tr.player_name) === normRaw)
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

      matchGuess(matched, transfers, guessedPlayers, wrongGuesses) {
        const matchedId =
          matched.player_id !== undefined &&
          matched.player_id !== null &&
          String(matched.player_id).trim() !== ''
            ? String(matched.player_id).trim()
            : null;

        // 1. Find matching unsolved row (prefer exact player_id match first)
        let matchedIdx = -1;
        if (matchedId !== null) {
          matchedIdx = transfers.findIndex((tr, idx) => {
            const trKey = getTransferKey(tr, idx);
            if (guessedPlayers.has(trKey)) return false;
            return (
              tr.player_id !== undefined &&
              tr.player_id !== null &&
              String(tr.player_id).trim() === matchedId
            );
          });
        }
        if (matchedIdx === -1) {
          matchedIdx = transfers.findIndex((tr, idx) => {
            const trKey = getTransferKey(tr, idx);
            if (guessedPlayers.has(trKey)) return false;
            // If both carry distinct numeric player_ids, FootyUI.isPlayerMatch returns false
            return FootyUI.isPlayerMatch(matched, tr);
          });
        }

        // 2. Duplicate check: only block if this exact player_id (or legacy name-only entry) was already guessed
        let alreadyCorrect = false;
        if (matchedIdx === -1) {
          if (matchedId !== null && guessedPlayers.has(matchedId)) {
            alreadyCorrect = true;
          } else {
            alreadyCorrect = transfers.some((tr, idx) => {
              const trKey = getTransferKey(tr, idx);
              return guessedPlayers.has(trKey) && FootyUI.isPlayerMatch(matched, tr);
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

      applyHeaderLabels(activeGameData) {
        const trText = (key, fallback) =>
          typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function'
            ? FootyI18n.t(key)
            : fallback;
        if (activeGameData.mode === 'club') {
          document.getElementById('game-title').textContent = trText(
            'top_transfers_club_title',
            'Club Record Signings'
          );
          document.getElementById('target-label').textContent = trText(
            'top_transfers_club_label',
            'RECORD SIGNINGS FOR'
          );
          document.getElementById('th-club-header').textContent = trText(
            'top_transfers_th_transfer',
            'Transfer'
          );
        } else {
          document.getElementById('game-title').textContent = trText(
            'top_transfers_nat_title',
            'Nationality Transfer Records'
          );
          document.getElementById('target-label').textContent = trText(
            'top_transfers_nat_label',
            'MOST EXPENSIVE TRANSFERS FOR'
          );
          document.getElementById('th-club-header').textContent = trText(
            'top_transfers_th_transfer',
            'Transfer'
          );
        }
      },

      renderRowCells({ item: tr, index: i, row, mobHints, hintStateClass }) {
        const fromClub = tr.from_club_name || '—';
        const toClub = tr.to_club_name || '—';
        const transferRoute = `${fromClub} ➔ ${toClub}`;
        const yearStr = tr.transfer_date ? String(tr.transfer_date).split('-')[0] : '—';

        const mobClubSpan = document.createElement('span');
        mobClubSpan.className = `hint-cell ${hintStateClass}`;
        mobClubSpan.id = `hint-club-mob-${i}`;
        mobClubSpan.textContent = transferRoute;
        const mobDateSpan = document.createElement('span');
        mobDateSpan.className = `hint-cell ${hintStateClass}`;
        mobDateSpan.id = `hint-date-mob-${i}`;
        mobDateSpan.textContent = `(${yearStr})`;
        mobHints.appendChild(mobClubSpan);
        mobHints.appendChild(mobDateSpan);

        // Desktop club route cell
        const clubTd = document.createElement('td');
        clubTd.className = 'py-3 px-3 text-sm text-on-surface-variant hidden sm:table-cell';
        const clubSpan = document.createElement('span');
        clubSpan.className = `hint-cell ${hintStateClass}`;
        clubSpan.id = `hint-club-${i}`;
        clubSpan.textContent = transferRoute;
        clubTd.appendChild(clubSpan);
        row.appendChild(clubTd);

        // Fee cell
        const feeTd = document.createElement('td');
        feeTd.className = 'py-3 px-3 text-right font-mono font-bold text-accent';
        const feeSpan = document.createElement('span');
        feeSpan.className = `hint-cell ${hintStateClass}`;
        feeSpan.id = `hint-fee-${i}`;
        feeSpan.textContent = FootyUI.formatFee(tr.transfer_fee);
        feeTd.appendChild(feeSpan);
        row.appendChild(feeTd);

        // Year cell
        const dateTd = document.createElement('td');
        dateTd.className =
          'py-3 px-3 text-center font-mono text-xs text-on-surface-variant hidden md:table-cell';
        const dateSpan = document.createElement('span');
        dateSpan.className = `hint-cell ${hintStateClass}`;
        dateSpan.id = `hint-date-${i}`;
        dateSpan.textContent = yearStr;
        dateTd.appendChild(dateSpan);
        row.appendChild(dateTd);
      },

      hintElementIds(index) {
        return [
          `hint-club-${index}`,
          `hint-club-mob-${index}`,
          `hint-fee-${index}`,
          `hint-date-${index}`,
          `hint-date-mob-${index}`,
        ];
      },

      getHintAnnouncementParts(tr, isEs) {
        const fromClub = tr.from_club_name || '';
        const toClub = tr.to_club_name || '';
        const route =
          fromClub || toClub
            ? (isEs ? `${fromClub} a ${toClub}` : `${fromClub} to ${toClub}`).trim()
            : '';
        const fee = FootyUI.formatFee ? FootyUI.formatFee(tr.transfer_fee) : '';
        const year = tr.transfer_date ? tr.transfer_date.split('-')[0] : '';
        return [route, fee, year];
      },

      getSortValue(tr) {
        return parseFloat(tr.transfer_fee);
      },

      getVarSessionKey(phase, ctx) {
        return phase === 'save'
          ? `var_transfers_${ctx.gameId}_${ctx.puzzleId}`
          : `var_transfers_${ctx.gameId}_${ctx.puzzleNum}`;
      },

      buildVarContext(playerName, activeGameData) {
        const lastTransfer = activeGameData.transfers[activeGameData.transfers.length - 1];
        const lowestFee = parseFloat(lastTransfer?.transfer_fee || lastTransfer?.fee_cleaned || 0);
        const formattedCutoff = lowestFee > 0 ? FootyUI.formatFee(lowestFee) : '€8.0M';
        const cutoffRankLabel = formatOrdinal(activeGameData.transfers.length);
        return activeGameData.mode === 'club'
          ? `Top record signings / incoming transfers TO ${activeGameData.name} (club mode). ${cutoffRankLabel}-place cutoff fee is ${formattedCutoff}. Verify if ${playerName} has a legitimate incoming transfer signed BY ${activeGameData.name} meeting or exceeding this cutoff according to official Transfermarkt records. The buying club (to_club) MUST be ${activeGameData.name}. Outgoing departures/sales FROM ${activeGameData.name} are strictly invalid. Return exact fee_amount, year, from_club, and to_club.`
          : `Top transfers for ${activeGameData.name} players (nationality mode). ${cutoffRankLabel}-place cutoff fee is ${formattedCutoff}. Verify if ${playerName} represented ${activeGameData.name} internationally and had a legitimate club-to-club transfer meeting or exceeding this cutoff according to official Transfermarkt records. Return exact fee_amount, year, from_club, to_club, and nationality.`;
      },

      parseVarApproval(playerName, res, activeGameData, allPlayersPool, matchedPlayer) {
        if (!res || typeof res !== 'object') return null;

        // 1. Determine numeric fee
        let feeNum = 0;
        if (typeof res.fee_amount === 'number' && res.fee_amount > 0) {
          feeNum = res.fee_amount;
        } else {
          const feeRaw =
            typeof res.fee_amount === 'string' && res.fee_amount.trim() !== ''
              ? res.fee_amount.trim().toLowerCase()
              : '';
          const mFee = feeRaw.match(/€?\s*([\d.]+)\s*(m(?:illion)?|k|b(?:illion)?)?/i);
          if (mFee) {
            let v = parseFloat(mFee[1]);
            const u = (mFee[2] || '').toLowerCase();
            if (u.startsWith('b')) v *= 1000000000;
            else if (u.startsWith('m')) v *= 1000000;
            else if (u.startsWith('k')) v *= 1000;
            else if (v < 1000) v *= 1000000;
            feeNum = v;
          } else {
            const raw = ((res.stat || '') + ' ' + (res.reason || '')).toLowerCase();
            const m = raw.match(/€\s*([\d.]+)\s*(m(?:illion)?|k|b(?:illion)?)?/i);
            if (m) {
              let v = parseFloat(m[1]);
              const u = (m[2] || '').toLowerCase();
              if (u.startsWith('b')) v *= 1000000000;
              else if (u.startsWith('m')) v *= 1000000;
              else if (u.startsWith('k')) v *= 1000;
              else if (v < 1000) v *= 1000000;
              feeNum = v;
            }
          }
        }
        const lastTr = activeGameData.transfers[activeGameData.transfers.length - 1];
        const minCutoff = parseFloat(lastTr?.transfer_fee || 0);
        if (!(minCutoff > 0) || !(feeNum > 0) || feeNum < minCutoff) {
          console.warn(
            `[VAR Top Transfers] Fee €${(feeNum / 1e6).toFixed(1)}M is missing or below cutoff €${(minCutoff / 1e6).toFixed(1)}M. Rejecting approval.`
          );
          return null;
        }

        // 2. Determine year
        let yearDisplay = '2020';
        const yearMatch = (res.year || res.reason || '').toString().match(/\b(19\d\d|20\d\d)\b/);
        if (yearMatch) {
          yearDisplay = yearMatch[1];
        }

        // 3. Determine from_club and to_club
        let fromClub = (res.from_club || '').trim();
        let toClub = (res.to_club || '').trim();

        if (activeGameData.mode === 'club') {
          const anchorClub = activeGameData.name;
          if (!toClub || !FootyUI.isClubMatch(toClub, anchorClub)) {
            console.warn(
              `[VAR Top Transfers] Destination club "${toClub}" does not match "${anchorClub}". Rejecting approval.`
            );
            return null;
          }
          if (fromClub && FootyUI.isClubMatch(fromClub, anchorClub)) {
            console.warn(
              `[VAR Top Transfers] Outgoing transfer from "${anchorClub}" is invalid in club mode. Rejecting approval.`
            );
            return null;
          }
          toClub = anchorClub;
          if (!fromClub) fromClub = '—';
        } else {
          const requiredNat = activeGameData.name || '';
          const returnedNat = (res.nationality || '').trim();
          const normRetNat = FootyUI.normalizeStr(returnedNat);
          const normReqNat = FootyUI.normalizeStr(requiredNat);
          const natGroups = [
            ['england', 'english'],
            ['spain', 'spanish'],
            ['france', 'french'],
            ['netherlands', 'dutch', 'holland'],
            ['germany', 'german'],
            ['italy', 'italian'],
            ['portugal', 'portuguese'],
            ['argentina', 'argentine', 'argentinian'],
            ['brazil', 'brazilian'],
            ['belgium', 'belgian'],
            ['scotland', 'scottish'],
            ['wales', 'welsh'],
            ['ireland', 'irish'],
            ['sweden', 'swedish'],
            ['denmark', 'danish'],
            ['norway', 'norwegian'],
            ['poland', 'polish'],
            ['turkey', 'turkish', 'turkiye'],
            ['greece', 'greek'],
            ['croatia', 'croatian'],
            ['serbia', 'serbian'],
            ['switzerland', 'swiss'],
            ['austria', 'austrian'],
            ['czech republic', 'czechia', 'czech'],
            ['ivory coast', 'cote d ivoire', 'ivorian'],
            ['south korea', 'korea republic', 'korean'],
            ['united states', 'usa', 'american'],
            ['japan', 'japanese'],
            ['senegal', 'senegalese'],
            ['nigeria', 'nigerian'],
            ['morocco', 'moroccan'],
            ['egypt', 'egyptian'],
            ['colombia', 'colombian'],
            ['uruguay', 'uruguayan'],
            ['chile', 'chilean'],
            ['mexico', 'mexican'],
            ['canada', 'canadian'],
            ['australia', 'australian'],
          ];
          const natOk =
            Boolean(normRetNat && normReqNat) &&
            (normRetNat === normReqNat ||
              normRetNat.includes(normReqNat) ||
              normReqNat.includes(normRetNat) ||
              natGroups.some((g) => g.includes(normRetNat) && g.includes(normReqNat)));
          if (!natOk) {
            console.warn(
              `[VAR Top Transfers] Nationality "${returnedNat}" does not match "${requiredNat}". Rejecting approval.`
            );
            return null;
          }
          if (!fromClub && !toClub) {
            const parseMatch = (res.reason || '').match(
              /from\s+([A-Za-z0-9\s.]+?)\s+to\s+([A-Za-z0-9\s.]+?)(?:\s+in|\s+for|\s*,|\s*\.|\s*\(|$)/i
            );
            if (parseMatch) {
              fromClub = parseMatch[1].trim();
              toClub = parseMatch[2].trim();
            } else {
              fromClub = res.from_club || '—';
              toClub = res.to_club || '—';
            }
          } else {
            if (!fromClub) fromClub = '—';
            if (!toClub) toClub = '—';
          }
        }

        const poolList = Array.isArray(allPlayersPool) ? allPlayersPool : [];
        const poolPlayer =
          poolList.find(
            (p) => p && FootyUI.normalizeStr(p.Name) === FootyUI.normalizeStr(playerName)
          ) ||
          (typeof FootyUI !== 'undefined' &&
          FootyUI.FootyCatalog &&
          typeof FootyUI.FootyCatalog.findCached === 'function'
            ? FootyUI.FootyCatalog.findCached('players', playerName)
            : null);
        const resolvedPlayerId =
          matchedPlayer &&
          typeof matchedPlayer === 'object' &&
          matchedPlayer.player_id != null &&
          String(matchedPlayer.player_id).trim() !== ''
            ? matchedPlayer.player_id
            : res.player_id != null && String(res.player_id).trim() !== ''
              ? res.player_id
              : (poolPlayer?.player_id ?? null);

        return {
          sortValue: feeNum,
          record: {
            player_id: resolvedPlayerId,
            player_name: playerName,
            from_club_name: fromClub,
            to_club_name: toClub,
            transfer_fee: feeNum.toString(),
            transfer_date: `${yearDisplay}-07-01`,
            is_var: true,
            var_reason: res.reason,
          },
        };
      },

      parseCloudOverride(ov, activeGameData, allPlayersPool) {
        const playerName = ov.player_name;
        const feeNum = parseFloat(ov.fee_amount || 0);
        const yearStr = ov.year || '2010';
        const fromClub = ov.from_club || '—';
        const toClub = activeGameData.mode === 'club' ? activeGameData.name : ov.to_club || '—';
        const poolList = Array.isArray(allPlayersPool) ? allPlayersPool : [];
        const poolPlayer =
          poolList.find(
            (p) => p && FootyUI.normalizeStr(p.Name) === FootyUI.normalizeStr(playerName)
          ) ||
          (typeof FootyUI !== 'undefined' &&
          FootyUI.FootyCatalog &&
          typeof FootyUI.FootyCatalog.findCached === 'function'
            ? FootyUI.FootyCatalog.findCached('players', playerName)
            : null);
        const resolvedPlayerId =
          ov.player_id != null && String(ov.player_id).trim() !== ''
            ? ov.player_id
            : (poolPlayer?.player_id ?? null);

        return {
          sortValue: feeNum,
          record: {
            player_id: resolvedPlayerId,
            player_name: playerName,
            from_club_name: fromClub,
            to_club_name: toClub,
            transfer_fee: feeNum.toString(),
            transfer_date: `${yearStr}-07-01`,
            is_var: true,
            var_reason: ov.reason,
          },
          poolEntry: {
            ...(resolvedPlayerId != null ? { player_id: resolvedPlayerId } : {}),
            Name: playerName,
            Nationality: '',
            Position: 'Player',
            Age: 0,
          },
        };
      },

      getEndModalCopy({ isFullWin, isPartial, score, total }) {
        const t = (key, params, fallback) =>
          typeof FootyI18n !== 'undefined' && FootyI18n.t ? FootyI18n.t(key, params) : fallback;
        return {
          title: isFullWin
            ? t('top_transfers_win_title', null, 'MASTERMIND')
            : isPartial
              ? t('top10_solid_effort_title', null, 'SOLID EFFORT!')
              : t('top10_game_over_title', null, 'GAME OVER'),
          message: isFullWin
            ? t(
                'top_transfers_win_msg',
                null,
                'Incredible! You solved the transfer grid flawlessly.'
              )
            : isPartial
              ? t(
                  'top_transfers_partial_msg',
                  { score, total },
                  `Hard-fought shift! You cleared the board and found ${score} out of ${total} record transfers.`
                )
              : t(
                  'top_transfers_loss_msg',
                  { score, total },
                  `You found ${score} out of ${total} record transfers.`
                ),
        };
      },

      getExtraModalFields(activeGameData) {
        return {
          targetType: activeGameData.mode,
        };
      },
    });
  }
);
