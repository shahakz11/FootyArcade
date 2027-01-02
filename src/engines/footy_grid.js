const tr = (key, fallback, vars) => {
  if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.tr === 'function') {
    return FootyI18n.tr(key, fallback, vars);
  }
  if (!vars || typeof fallback !== 'string') return fallback;
  return fallback.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
};

const GAME_ID = 'footy_grid';
const ACCENT_HEX = '#059669';
const INITIAL_LIVES = 9;
const ELITE_RARITY_THRESHOLD = 15;
const WINNING_LINES = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

FootyUI.bootGamePermalink(
  {
    gameId: GAME_ID,
    embeddedData:
      typeof DAILY_FOOTYGRID_GAME !== 'undefined'
        ? DAILY_FOOTYGRID_GAME
        : {
            game_day: 1,
            rows: [
              {
                id: 'club:Real Madrid',
                type: 'club',
                label_en: 'Real Madrid',
                label_es: 'Real Madrid',
                label_pt: 'Real Madrid',
              },
              {
                id: 'club:Barcelona',
                type: 'club',
                label_en: 'Barcelona',
                label_es: 'Barcelona',
                label_pt: 'Barcelona',
              },
              {
                id: 'club:Chelsea',
                type: 'club',
                label_en: 'Chelsea',
                label_es: 'Chelsea',
                label_pt: 'Chelsea',
              },
            ],
            cols: [
              {
                id: 'nation:Spain',
                type: 'nation',
                label_en: 'Spain',
                label_es: 'España',
                label_pt: 'Espanha',
              },
              {
                id: 'nation:France',
                type: 'nation',
                label_en: 'France',
                label_es: 'Francia',
                label_pt: 'França',
              },
              {
                id: 'nation:Brazil',
                type: 'nation',
                label_en: 'Brazil',
                label_es: 'Brasil',
                label_pt: 'Brasil',
              },
            ],
            rarity_buckets: [5, 10, 15, 25, 35, 50, 65, 75, 85, 95],
            cells: Array.from({ length: 9 }, (_, i) => ({
              r: Math.floor(i / 3),
              c: i % 3,
              pids: [],
              rw: '',
              total: 0,
              top: [],
              rarest: '',
            })),
          },
  },
  ({
    gameData: initialPuzzleData,
    puzzleNum: initialPuzzleNum,
    puzzleId: initialPuzzleId,
    isBackInTime,
    dayOffset: _dayOffset,
    maxBackDays = 7,
  }) => {
    let puzzleData = initialPuzzleData;
    let puzzleNum = initialPuzzleNum;
    let puzzleId = initialPuzzleId;
    window.PUZZLE_NUMBER = puzzleNum;
    window.PUZZLE_ID = puzzleId;

    let livesCtrl;
    let wrongGuessesCtrl;
    let dropdown;
    let modal;
    let storage;
    let gameOver = false;
    let gameSurrendered = false;
    let selectedCellIdx = 0;
    let focusedCellIdx = 0;

    // cellStates[0..8]: null | { name, pid, weight, elite, missed, ownerIndex }
    let cellStates = Array(9).fill(null);
    let usedPlayerIds = new Set();
    let usedPlayerNormNames = new Set();
    let cellValidPidMaps = [];
    let pnpWinningLine = null;
    let pnpLineWinnerIndex = null;

    function norm(s) {
      return FootyUI.normalizeStr(s || '');
    }

    function normalizePid(pid) {
      if (pid === undefined || pid === null) return null;
      const s = String(pid).trim();
      return s !== '' ? s : null;
    }

    function getLocaleCode() {
      if (typeof FootyUI !== 'undefined' && typeof FootyUI.getLocale === 'function') {
        const loc = FootyUI.getLocale();
        if (loc === 'es' || loc === 'pt') return loc;
      }
      const htmlLang = (document.documentElement.lang || '').toLowerCase();
      if (htmlLang.startsWith('es')) return 'es';
      if (htmlLang.startsWith('pt')) return 'pt';
      return 'en';
    }

    function getAxisLabel(axis) {
      if (!axis) return '';
      const loc = getLocaleCode();
      if (loc === 'es') return axis.label_es || axis.label_en || '';
      if (loc === 'pt') return axis.label_pt || axis.label_en || '';
      return axis.label_en || '';
    }

    function getAxisTypeLabel(type) {
      const loc = getLocaleCode();
      const map = {
        club: { en: 'Club', es: 'Club', pt: 'Clube' },
        nation: { en: 'Nation', es: 'País', pt: 'Seleção' },
        league: { en: 'League', es: 'Liga', pt: 'Liga' },
        honour: { en: 'Honour', es: 'Título', pt: 'Título' },
      };
      return (map[type] && map[type][loc]) || '';
    }

    function getBuckets() {
      if (Array.isArray(puzzleData?.rarity_buckets) && puzzleData.rarity_buckets.length > 0) {
        return puzzleData.rarity_buckets;
      }
      return [5, 10, 15, 25, 35, 50, 65, 75, 85, 95];
    }

    function rebuildCellMaps() {
      const buckets = getBuckets();
      const cells = Array.isArray(puzzleData?.cells) ? puzzleData.cells : [];
      cellValidPidMaps = Array.from({ length: 9 }, (_, idx) => {
        const cell = cells[idx] || { pids: [], rw: '' };
        const pidMap = new Map();
        const pids = Array.isArray(cell.pids) ? cell.pids : [];
        const rw = typeof cell.rw === 'string' ? cell.rw : '';
        for (let i = 0; i < pids.length; i++) {
          const key = normalizePid(pids[i]);
          if (!key) continue;
          const digit = i < rw.length ? rw.charCodeAt(i) - 48 : 5;
          const weight = digit >= 0 && digit < buckets.length ? buckets[digit] : 50;
          pidMap.set(key, weight);
        }
        return pidMap;
      });
    }

    function getSolvedCount() {
      let n = 0;
      for (let i = 0; i < 9; i++) {
        if (cellStates[i] && !cellStates[i].missed) n++;
      }
      return n;
    }

    function getCurrentRaritySum(includeMissedPenalty = false) {
      let total = 0;
      for (let i = 0; i < 9; i++) {
        const st = cellStates[i];
        if (st && !st.missed && Number.isFinite(st.weight)) {
          total += st.weight;
        } else if (includeMissedPenalty) {
          total += 100;
        }
      }
      return Math.min(900, Math.max(0, Math.round(total)));
    }

    function findFirstOpenCell() {
      for (let i = 0; i < 9; i++) {
        if (!cellStates[i]) return i;
      }
      return -1;
    }

    function checkTikiTakaToeWinner() {
      for (let l = 0; l < WINNING_LINES.length; l++) {
        const [a, b, c] = WINNING_LINES[l];
        const sa = cellStates[a];
        const sb = cellStates[b];
        const sc = cellStates[c];
        if (
          sa &&
          sb &&
          sc &&
          !sa.missed &&
          !sb.missed &&
          !sc.missed &&
          sa.ownerIndex !== null &&
          sa.ownerIndex !== undefined &&
          sa.ownerIndex === sb.ownerIndex &&
          sa.ownerIndex === sc.ownerIndex
        ) {
          return { winnerIndex: sa.ownerIndex, line: [a, b, c] };
        }
      }
      return null;
    }

    function updateCountersUI() {
      const solvedEl = document.getElementById('fg-solved-count');
      if (solvedEl) solvedEl.textContent = String(getSolvedCount());
      const rarityEl = document.getElementById('fg-rarity-score');
      if (rarityEl) {
        const includePenalty = gameOver && !FootyEngineKit.isPassAndPlayActive();
        rarityEl.textContent = String(getCurrentRaritySum(includePenalty));
      }
    }

    function updatePromptLabel() {
      const label = document.getElementById('active-step-label');
      if (!label) return;
      const isPnp = FootyEngineKit.isPassAndPlayActive();
      const rows = puzzleData?.rows || [];
      const cols = puzzleData?.cols || [];

      if (selectedCellIdx < 0 || selectedCellIdx > 8 || cellStates[selectedCellIdx]) {
        if (isPnp && window.FootyPassAndPlay?.getActivePlayer) {
          const ap = window.FootyPassAndPlay.getActivePlayer();
          const mark = ap && ap.index === 0 ? 'X' : 'O';
          label.textContent = tr(
            'fg_pnp_pick_cell',
            `${ap?.name || 'Player'} (${mark}) — Tap an open cell:`,
            { name: ap?.name || 'Player', mark }
          );
        } else {
          label.textContent = tr(
            'fg_select_cell',
            'Tap any open cell on the 3x3 grid to enter a player'
          );
        }
        return;
      }

      const rIdx = Math.floor(selectedCellIdx / 3);
      const cIdx = selectedCellIdx % 3;
      const rowLabel = getAxisLabel(rows[rIdx]);
      const colLabel = getAxisLabel(cols[cIdx]);

      if (isPnp && window.FootyPassAndPlay?.getActivePlayer) {
        const ap = window.FootyPassAndPlay.getActivePlayer();
        const mark = ap && ap.index === 0 ? 'X' : 'O';
        label.textContent = tr(
          'fg_pnp_turn_prompt',
          `${ap?.name || 'Player'} (${mark}) — ${rowLabel} × ${colLabel}:`,
          { name: ap?.name || 'Player', mark, row: rowLabel, col: colLabel }
        );
      } else {
        label.textContent = tr(
          'fg_active_prompt',
          `${rowLabel} × ${colLabel} — Pick a footballer:`,
          { row: rowLabel, col: colLabel }
        );
      }
    }

    function showError(msg) {
      const errEl = document.getElementById('error-message');
      if (errEl) {
        errEl.textContent = msg;
        errEl.classList.remove('hidden');
      }
      if (typeof FootyUI !== 'undefined' && typeof FootyUI.announce === 'function') {
        FootyUI.announce(msg, { politeness: 'assertive' });
      }
    }

    function clearError() {
      const errEl = document.getElementById('error-message');
      if (!errEl) return;
      errEl.classList.add('hidden');
    }

    function selectCell(idx, focusInput = true) {
      if (gameOver || idx < 0 || idx > 8 || cellStates[idx]) return;
      selectedCellIdx = idx;
      focusedCellIdx = idx;
      clearError();
      renderGrid();
      updatePromptLabel();
      if (focusInput) {
        const input = document.getElementById('guess-input');
        if (input) input.focus();
      }
    }

    function syncRovingTabIndex(board, activeIdx) {
      if (!board) return;
      const cells = board.querySelectorAll('button[role="gridcell"]');
      cells.forEach((cell) => {
        const cIdx = Number(cell.dataset.cellIdx);
        cell.tabIndex = cIdx === activeIdx ? 0 : -1;
      });
    }

    function buildCellAriaLabel(rowLabel, colLabel, st, isSelected, isPnp, topName) {
      if (st) {
        if (st.missed) {
          return topName
            ? tr('fg_cell_aria_missed', `${rowLabel} × ${colLabel}, missed, example: ${topName}`, {
                row: rowLabel,
                col: colLabel,
                name: topName,
              })
            : tr('fg_cell_aria_missed_no_ex', `${rowLabel} × ${colLabel}, missed`, {
                row: rowLabel,
                col: colLabel,
              });
        }
        if (isPnp && (st.ownerIndex === 0 || st.ownerIndex === 1)) {
          const mark = st.ownerIndex === 0 ? 'X' : 'O';
          return tr(
            'fg_cell_aria_pnp_solved',
            `${rowLabel} × ${colLabel}, claimed by ${mark}: ${st.name}`,
            { row: rowLabel, col: colLabel, mark, name: st.name }
          );
        }
        if (!isPnp && Number.isFinite(st.weight)) {
          return tr(
            'fg_cell_aria_solved',
            `${rowLabel} × ${colLabel}, solved: ${st.name}, ${st.weight}% rarity`,
            { row: rowLabel, col: colLabel, name: st.name, pct: st.weight }
          );
        }
        return tr('fg_cell_aria_solved_no_pct', `${rowLabel} × ${colLabel}, solved: ${st.name}`, {
          row: rowLabel,
          col: colLabel,
          name: st.name,
        });
      }
      if (isSelected) {
        return tr('fg_cell_aria_selected', `${rowLabel} × ${colLabel}, selected, empty`, {
          row: rowLabel,
          col: colLabel,
        });
      }
      return tr('fg_cell_aria_empty', `${rowLabel} × ${colLabel}, empty`, {
        row: rowLabel,
        col: colLabel,
      });
    }

    function renderGrid(newlySolvedIdx = -1) {
      const board = document.getElementById('fg-grid-board');
      if (!board) return;
      const rows = puzzleData?.rows || [];
      const cols = puzzleData?.cols || [];
      const cells = puzzleData?.cells || [];
      const isPnp = FootyEngineKit.isPassAndPlayActive();

      // Preserve keyboard focus if a gridcell inside the board currently has focus
      const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
      const activeCell =
        activeEl && board.contains(activeEl) ? activeEl.closest?.('button[role="gridcell"]') : null;
      const restoreFocusIdx =
        activeCell && activeCell.dataset.cellIdx !== undefined
          ? Number(activeCell.dataset.cellIdx)
          : null;

      if (focusedCellIdx < 0 || focusedCellIdx > 8) {
        focusedCellIdx = selectedCellIdx >= 0 && selectedCellIdx <= 8 ? selectedCellIdx : 0;
      }

      board.textContent = '';

      // Header row: corner cell + 3 column headers
      const headerRow = document.createElement('div');
      headerRow.className = 'fg-row';
      headerRow.setAttribute('role', 'row');

      const corner = document.createElement('div');
      corner.className = 'fg-corner';
      corner.setAttribute('role', 'columnheader');
      const cornerBadge = document.createElement('span');
      cornerBadge.className =
        'font-headline text-sm sm:text-base font-extrabold italic text-accent uppercase leading-none';
      cornerBadge.textContent = isPnp ? 'X vs O' : '3×3';
      corner.appendChild(cornerBadge);
      headerRow.appendChild(corner);

      for (let c = 0; c < 3; c++) {
        const colAxis = cols[c] || {};
        const header = document.createElement('div');
        header.className = 'fg-axis-header';
        header.setAttribute('role', 'columnheader');
        header.dataset.colIdx = String(c);

        const typeEl = document.createElement('span');
        typeEl.className = 'fg-axis-type';
        typeEl.textContent = getAxisTypeLabel(colAxis.type);

        const labelEl = document.createElement('span');
        labelEl.className = 'fg-axis-label';
        labelEl.textContent = getAxisLabel(colAxis);

        header.appendChild(typeEl);
        header.appendChild(labelEl);
        headerRow.appendChild(header);
      }
      board.appendChild(headerRow);

      // 3 Data rows: [row header] + [3 interactive gridcells]
      for (let r = 0; r < 3; r++) {
        const dataRow = document.createElement('div');
        dataRow.className = 'fg-row';
        dataRow.setAttribute('role', 'row');

        const rowAxis = rows[r] || {};
        const rowLabel = getAxisLabel(rowAxis);
        const rHeader = document.createElement('div');
        rHeader.className = 'fg-axis-header';
        rHeader.setAttribute('role', 'rowheader');
        rHeader.dataset.rowIdx = String(r);

        const rType = document.createElement('span');
        rType.className = 'fg-axis-type';
        rType.textContent = getAxisTypeLabel(rowAxis.type);

        const rLabel = document.createElement('span');
        rLabel.className = 'fg-axis-label';
        rLabel.textContent = rowLabel;

        rHeader.appendChild(rType);
        rHeader.appendChild(rLabel);
        dataRow.appendChild(rHeader);

        for (let c = 0; c < 3; c++) {
          const idx = r * 3 + c;
          const st = cellStates[idx];
          const cellData = cells[idx] || {};
          const colLabel = getAxisLabel(cols[c]);
          const topName = Array.isArray(cellData.top) && cellData.top[0] ? cellData.top[0] : '';
          const isSelected = !gameOver && !st && selectedCellIdx === idx;
          const isCellDisabled = Boolean(st || gameOver);

          const btn = document.createElement('button');
          btn.type = 'button';
          btn.id = `fg-cell-${idx}`;
          btn.dataset.cellIdx = String(idx);
          btn.dataset.row = String(r);
          btn.dataset.col = String(c);
          btn.setAttribute('role', 'gridcell');
          btn.tabIndex = idx === focusedCellIdx ? 0 : -1;
          btn.setAttribute(
            'aria-label',
            buildCellAriaLabel(rowLabel, colLabel, st, isSelected, isPnp, topName)
          );

          const classes = ['fg-cell'];
          if (isSelected) {
            classes.push('fg-cell-active');
            btn.setAttribute('aria-selected', 'true');
          } else {
            btn.setAttribute('aria-selected', 'false');
          }

          if (isCellDisabled) {
            btn.setAttribute('aria-disabled', 'true');
          }

          if (st) {
            if (st.missed) {
              classes.push('fg-cell-missed');
              const missedLbl = document.createElement('span');
              missedLbl.className = 'text-[10px] font-bold uppercase tracking-wider text-error';
              missedLbl.textContent = tr('fg_missed_label', 'Missed');
              btn.appendChild(missedLbl);

              if (topName) {
                const exEl = document.createElement('span');
                exEl.className = 'fg-player-name mt-0.5 opacity-85';
                exEl.textContent = topName;
                btn.appendChild(exEl);
              }
            } else {
              classes.push('fg-cell-solved');
              if (idx === newlySolvedIdx) {
                classes.push('fa-reveal-slot', 'fa-reveal-glow');
              }
              if (isPnp && (st.ownerIndex === 0 || st.ownerIndex === 1)) {
                classes.push(st.ownerIndex === 0 ? 'fg-cell-p1' : 'fg-cell-p2');
                const mark = document.createElement('span');
                mark.className = `fg-pnp-mark ${st.ownerIndex === 0 ? 'fg-pnp-mark-x' : 'fg-pnp-mark-o'}`;
                mark.textContent = st.ownerIndex === 0 ? 'X' : 'O';
                btn.appendChild(mark);
              } else if (st.elite) {
                classes.push('fg-cell-elite');
              }

              if (Array.isArray(pnpWinningLine) && pnpWinningLine.includes(idx)) {
                classes.push('fg-cell-winline');
              }

              const nameEl = document.createElement('span');
              nameEl.className = 'fg-player-name';
              nameEl.textContent = st.name;
              btn.appendChild(nameEl);

              if (!isPnp && Number.isFinite(st.weight)) {
                const badge = document.createElement('span');
                badge.className = `fg-rarity-badge${st.elite ? ' fg-rarity-elite' : ''}`;
                badge.textContent = `${st.weight}%`;
                btn.appendChild(badge);
              }
            }
          } else {
            const iconWrap = document.createElement('span');
            iconWrap.className =
              selectedCellIdx === idx && !gameOver
                ? 'inline-flex items-center justify-center text-accent/80'
                : 'inline-flex items-center justify-center text-on-surface-variant/45';
            iconWrap.setAttribute('aria-hidden', 'true');
            iconWrap.innerHTML =
              selectedCellIdx === idx && !gameOver
                ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>'
                : '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>';
            btn.appendChild(iconWrap);
          }

          btn.className = classes.join(' ');
          btn.addEventListener('click', () => {
            if (isCellDisabled || btn.getAttribute('aria-disabled') === 'true') return;
            selectCell(idx, true);
          });
          dataRow.appendChild(btn);
        }
        board.appendChild(dataRow);
      }

      if (restoreFocusIdx !== null && Number.isInteger(restoreFocusIdx)) {
        const targetBtn = document.getElementById(`fg-cell-${restoreFocusIdx}`);
        if (targetBtn && typeof targetBtn.focus === 'function') {
          focusedCellIdx = restoreFocusIdx;
          syncRovingTabIndex(board, restoreFocusIdx);
          targetBtn.focus();
        }
      }

      updateCountersUI();
    }

    function buildEmojiMatrix() {
      const lines = [];
      for (let r = 0; r < 3; r++) {
        let rowStr = '';
        for (let c = 0; c < 3; c++) {
          const st = cellStates[r * 3 + c];
          if (st && !st.missed) {
            rowStr += st.elite ? '🟨' : '🟩';
          } else {
            rowStr += '⬛';
          }
        }
        lines.push(rowStr);
      }
      return lines.join('\n');
    }

    function shakeCell(idx) {
      const cellEl = document.getElementById(`fg-cell-${idx}`);
      if (!cellEl) return;
      cellEl.classList.remove('fg-cell-shake');
      void cellEl.offsetWidth;
      cellEl.classList.add('fg-cell-shake');
    }

    function getRarityTierLabel(totalRarity) {
      if (totalRarity <= 120) return 'Unicorn';
      if (totalRarity <= 250) return 'Elite Scout';
      if (totalRarity <= 420) return 'Tactician';
      if (totalRarity <= 620) return 'Matchday Pro';
      return 'Crowd Favorite';
    }

    function submitGuess() {
      if (gameOver) return;
      clearError();

      if (selectedCellIdx < 0 || selectedCellIdx > 8 || cellStates[selectedCellIdx]) {
        const nextOpen = findFirstOpenCell();
        if (nextOpen === -1) return;
        selectedCellIdx = nextOpen;
        renderGrid();
        updatePromptLabel();
      }

      const selectedItem = dropdown ? dropdown.getSelected() : null;
      const inputEl = document.getElementById('guess-input');
      if (!selectedItem) {
        showError(tr('fg_pick_from_dropdown', 'Please select a footballer from the dropdown.'));
        return;
      }

      const playerName = String(selectedItem.Name || selectedItem.name || '').trim();
      const pidKey = normalizePid(selectedItem.player_id);
      const normName = norm(playerName);

      // Duplicate player reuse guard (never consumes a guess)
      if (
        (pidKey && usedPlayerIds.has(pidKey)) ||
        (normName && usedPlayerNormNames.has(normName))
      ) {
        showError(
          tr('fg_duplicate_player', `${playerName} is already used in another cell!`, {
            name: playerName,
          })
        );
        if (dropdown) dropdown.reset();
        return;
      }

      const targetIdx = selectedCellIdx;
      const rIdx = Math.floor(targetIdx / 3);
      const cIdx = targetIdx % 3;
      const rowLabel = getAxisLabel((puzzleData?.rows || [])[rIdx]);
      const colLabel = getAxisLabel((puzzleData?.cols || [])[cIdx]);

      const validMap = cellValidPidMaps[targetIdx] || new Map();
      const isMatch = pidKey !== null && validMap.has(pidKey);
      const isPnp = FootyEngineKit.isPassAndPlayActive();

      if (dropdown) dropdown.reset();
      if (inputEl) inputEl.value = '';

      if (isPnp) {
        handlePassAndPlayGuess(
          targetIdx,
          isMatch,
          playerName,
          pidKey,
          normName,
          validMap,
          rowLabel,
          colLabel
        );
        return;
      }

      // Solo mode: every submitted unique guess consumes 1 of 9 guesses
      if (isMatch) {
        const weight = validMap.get(pidKey) ?? 50;
        const elite = weight < ELITE_RARITY_THRESHOLD;
        cellStates[targetIdx] = {
          name: playerName,
          pid: pidKey,
          weight,
          elite,
          missed: false,
          ownerIndex: null,
        };
        if (pidKey) usedPlayerIds.add(pidKey);
        if (normName) usedPlayerNormNames.add(normName);

        if (typeof FootyUI.toast === 'function') {
          FootyUI.toast(
            elite
              ? tr('fg_elite_pull', `ELITE PULL! ${playerName} (${weight}%)`, {
                  name: playerName,
                  pct: weight,
                })
              : tr('fg_correct_cell', `${playerName} locked in! (${weight}%)`, {
                  name: playerName,
                  pct: weight,
                }),
            'success'
          );
        }
      } else {
        if (typeof FootyUI.playSfx === 'function') FootyUI.playSfx('wrong');
        if (wrongGuessesCtrl) wrongGuessesCtrl.add(selectedItem);
        shakeCell(targetIdx);
        showError(
          tr('fg_wrong_cell', `${playerName} does not match ${rowLabel} × ${colLabel}.`, {
            name: playerName,
            row: rowLabel,
            col: colLabel,
          })
        );
      }

      // Deduct 1 of 9 guesses (prevent auto onDead before we finish updating board)
      const guessesBefore = livesCtrl ? livesCtrl.get() : 0;
      const nextGuesses = Math.max(0, guessesBefore - 1);
      if (livesCtrl && typeof livesCtrl.set === 'function') {
        livesCtrl.set(nextGuesses);
      }

      const solvedNow = getSolvedCount();
      if (typeof FootyUI.trackGuess === 'function') {
        FootyUI.trackGuess({
          guess: playerName,
          isCorrect: isMatch,
          step: 9 - nextGuesses,
          target: `${rowLabel} × ${colLabel}`,
          lives: nextGuesses,
          score: solvedNow,
          maxScore: 9,
          puzzleNum,
        });
      } else if (isMatch && typeof FootyUI.playSfx === 'function') {
        FootyUI.playSfx('correct');
      }
      if (solvedNow >= 9) {
        endGame(true, false, isMatch ? targetIdx : -1);
        return;
      }

      if (nextGuesses <= 0) {
        endGame(false, false);
        return;
      }

      if (isMatch) {
        selectedCellIdx = findFirstOpenCell();
        if (selectedCellIdx >= 0) focusedCellIdx = selectedCellIdx;
      }
      renderGrid(isMatch ? targetIdx : -1);
      updatePromptLabel();
      persistence.save();
    }

    function handlePassAndPlayGuess(
      targetIdx,
      isMatch,
      playerName,
      pidKey,
      normName,
      validMap,
      rowLabel,
      colLabel
    ) {
      const ap = window.FootyPassAndPlay?.getActivePlayer?.();
      const ownerIndex = ap ? ap.index : 0;
      const mark = ownerIndex === 0 ? 'X' : 'O';
      let boardExhausted = false;

      if (isMatch) {
        const weight = validMap.get(pidKey) ?? 50;
        cellStates[targetIdx] = {
          name: playerName,
          pid: pidKey,
          weight,
          elite: weight < ELITE_RARITY_THRESHOLD,
          missed: false,
          ownerIndex,
        };
        if (pidKey) usedPlayerIds.add(pidKey);
        if (normName) usedPlayerNormNames.add(normName);

        const lineWin = checkTikiTakaToeWinner();
        if (lineWin) {
          pnpWinningLine = lineWin.line;
          pnpLineWinnerIndex = lineWin.winnerIndex;
          boardExhausted = true;
        } else if (findFirstOpenCell() === -1) {
          boardExhausted = true;
        }

        if (typeof FootyUI.toast === 'function') {
          FootyUI.toast(
            tr(
              'fg_pnp_claimed',
              `${ap?.name || 'Player'} (${mark}) claimed ${rowLabel} × ${colLabel} with ${playerName}!`,
              {
                player: ap?.name || 'Player',
                mark,
                row: rowLabel,
                col: colLabel,
                name: playerName,
              }
            ),
            'success'
          );
        }
      } else {
        shakeCell(targetIdx);
        showError(
          tr(
            'fg_pnp_missed',
            `${ap?.name || 'Player'} (${mark}) missed ${rowLabel} × ${colLabel}!`,
            {
              player: ap?.name || 'Player',
              mark,
              row: rowLabel,
              col: colLabel,
            }
          )
        );
      }

      if (isMatch && !boardExhausted) {
        selectedCellIdx = findFirstOpenCell();
        if (selectedCellIdx >= 0) focusedCellIdx = selectedCellIdx;
      }
      renderGrid(isMatch ? targetIdx : -1);

      if (window.FootyPassAndPlay?.onGuessResult) {
        window.FootyPassAndPlay.onGuessResult({
          isCorrect: isMatch,
          slotId: targetIdx,
          guessName: playerName,
          boardExhausted,
        });
      }

      if (!gameOver) {
        updatePromptLabel();
      }
    }

    function revealMissedCells(newlySolvedIdx = -1) {
      for (let i = 0; i < 9; i++) {
        if (!cellStates[i]) {
          cellStates[i] = {
            name: '',
            pid: null,
            weight: 100,
            elite: false,
            missed: true,
            ownerIndex: null,
          };
        }
      }
      renderGrid(newlySolvedIdx);
    }

    function endGame(won, isSurrender = false, newlySolvedIdx = -1) {
      if (gameOver) return;
      gameOver = true;
      gameSurrendered = Boolean(isSurrender);

      const gp = document.getElementById('fa-guess-panel');
      if (gp) gp.style.display = 'none';
      document.getElementById('endgame-summary-section')?.classList.remove('hidden');
      document.getElementById('give-up-btn')?.classList.add('hidden');

      revealMissedCells(newlySolvedIdx);

      if (FootyEngineKit.isPassAndPlayActive()) {
        FootyEngineKit.onMatchEnd({
          reason: isSurrender ? 'surrender' : 'board_cleared',
        });
        return;
      }

      const solvedCount = getSolvedCount();
      const totalRarity = getCurrentRaritySum(true);
      const isFullWin = solvedCount >= 9;
      const isPartial = !isFullWin && !isSurrender && solvedCount >= 5;
      const outcome = isFullWin ? 'win' : isPartial ? 'partial' : 'loss';

      const snapshot = {
        solvedCount,
        totalRarity,
        guessesLeft: livesCtrl ? livesCtrl.get() : 0,
        cellStates,
        usedPlayerIds: Array.from(usedPlayerIds),
        wrongGuesses: wrongGuessesCtrl ? wrongGuessesCtrl.getGuesses() : [],
        won: isFullWin,
        outcome,
        isPartial,
        isSurrender,
      };
      const scope = FootyEngineKit.getLeagueScope
        ? FootyEngineKit.getLeagueScope(GAME_ID)
        : GAME_ID;
      const stateKey = `footy_v2_${scope}_completed_${puzzleNum}${isBackInTime ? '_bit' : ''}`;
      FootyEngineKit.writeJsonStorage(stateKey, snapshot, GAME_ID);
      if (storage && typeof storage.clearInProgress === 'function') {
        storage.clearInProgress(puzzleNum, isBackInTime);
      }

      const stats = storage.recordResult(
        puzzleNum,
        isFullWin,
        solvedCount,
        9,
        isBackInTime,
        outcome
      );
      const bestEl = document.getElementById('modal-best');
      if (bestEl) bestEl.textContent = String(stats.bestStreak || 0);

      showResultModal(isFullWin, outcome, isPartial, isSurrender, stats, false);
    }

    function showResultModal(won, outcome, isPartial, isSurrender, stats, isRestore = false) {
      const currentStats = stats || storage.getStats();
      const bestEl = document.getElementById('modal-best');
      if (bestEl) bestEl.textContent = String(currentStats.bestStreak || 0);

      const solvedCount = getSolvedCount();
      const totalRarity = getCurrentRaritySum(true);
      const rarityTier = getRarityTierLabel(totalRarity);
      const bitLinks = FootyUI.buildBackInTimeLinks(GAME_ID, maxBackDays, storage, puzzleNum);

      let title = won
        ? tr('fg_win_title', 'GRID COMPLETE!')
        : isPartial
          ? tr('fg_partial_title', 'SOLID GRID!')
          : tr('fg_loss_title', 'OUT OF GUESSES');
      let message = won
        ? tr('fg_win_msg', `Immaculate 9/9! Total Rarity Score: ${totalRarity}.`, {
            score: solvedCount,
            rarity: totalRarity,
          })
        : isPartial
          ? tr(
              'fg_partial_msg',
              `You solved ${solvedCount}/9 cells. Total Rarity Score: ${totalRarity}.`,
              {
                score: solvedCount,
                rarity: totalRarity,
              }
            )
          : tr(
              'fg_loss_msg',
              `You solved ${solvedCount}/9 cells. Total Rarity Score: ${totalRarity}.`,
              {
                score: solvedCount,
                rarity: totalRarity,
              }
            );

      if (isSurrender) {
        title = tr('fg_surrender_title', 'GRID REVEALED');
        message = tr(
          'fg_surrender_msg',
          `Grid revealed. You solved ${solvedCount}/9 cells (Rarity: ${totalRarity}).`,
          { score: solvedCount, rarity: totalRarity }
        );
      }

      modal.show({
        isRestore: Boolean(isRestore),
        gameId: GAME_ID,
        puzzleNum,
        won,
        outcome,
        isPartial,
        title,
        message,
        score: solvedCount,
        maxScore: 9,
        lives: livesCtrl ? livesCtrl.get() : 0,
        initialLives: INITIAL_LIVES,
        streak: currentStats.streak || 0,
        targetName: 'Footy Grid',
        customEmojiGrid: buildEmojiMatrix(),
        rarityScore: totalRarity,
        rarityTier,
        backInTimeLinks: bitLinks,
      });
    }

    const persistence = FootyEngineKit.createPersistenceLifecycle({
      storage: () => storage,
      gameId: GAME_ID,
      puzzleNum: () => puzzleNum,
      isBackInTime: () => isBackInTime,
      maxBackDays: () => maxBackDays,
      isGameOver: () => gameOver,
      catchErrors: true,
      getCompletedSnapshotKey: (scope, pNum, isBit) =>
        `footy_v2_${scope}_completed_${pNum}${isBit ? '_bit' : ''}`,
      buildState: () => ({
        cellStates,
        usedPlayerIds: Array.from(usedPlayerIds),
        usedPlayerNormNames: Array.from(usedPlayerNormNames),
        guessesLeft: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
        selectedCellIdx,
        wrongGuesses: wrongGuessesCtrl ? wrongGuessesCtrl.getGuesses() : [],
      }),
      validateInProgress: (ip) =>
        Boolean(ip && Array.isArray(ip.cellStates) && ip.cellStates.length === 9),
      onRestoreInProgress: (ip) => {
        cellStates = ip.cellStates;
        usedPlayerIds = new Set(ip.usedPlayerIds || []);
        usedPlayerNormNames = new Set(ip.usedPlayerNormNames || []);
        selectedCellIdx =
          typeof ip.selectedCellIdx === 'number' && !cellStates[ip.selectedCellIdx]
            ? ip.selectedCellIdx
            : findFirstOpenCell();
        if (livesCtrl && typeof ip.guessesLeft === 'number') {
          livesCtrl.set(ip.guessesLeft);
        }
        if (wrongGuessesCtrl && Array.isArray(ip.wrongGuesses)) {
          ip.wrongGuesses.forEach((wg) => wrongGuessesCtrl.add(wg));
        }
        renderGrid();
        updatePromptLabel();
      },
      onAlreadyPlayed: (result, { stats, completedSnapshot }) => {
        const snap = completedSnapshot;
        if (snap && Array.isArray(snap.cellStates) && snap.cellStates.length === 9) {
          cellStates = snap.cellStates;
          usedPlayerIds = new Set(snap.usedPlayerIds || []);
          usedPlayerNormNames = new Set(
            cellStates.filter((s) => s && s.name).map((s) => norm(s.name))
          );
          gameSurrendered = Boolean(snap.isSurrender);
          if (livesCtrl && typeof snap.guessesLeft === 'number') {
            livesCtrl.set(snap.guessesLeft);
          }
        }
        gameOver = true;
        const gp = document.getElementById('fa-guess-panel');
        if (gp) gp.style.display = 'none';
        document.getElementById('give-up-btn')?.classList.add('hidden');
        document.getElementById('endgame-summary-section')?.classList.remove('hidden');
        renderGrid();
        const isFullWin = Boolean(result && (result.outcome === 'win' || result.won));
        const isPartial = Boolean(result && result.outcome === 'partial');
        const outcome = isFullWin ? 'win' : isPartial ? 'partial' : 'loss';
        showResultModal(isFullWin, outcome, isPartial, gameSurrendered, stats, true);
      },
    });

    function resetBoardForMatch(nextData, nextNum) {
      if (nextData) {
        puzzleData = nextData;
        if (Number.isInteger(nextNum)) puzzleNum = nextNum;
        rebuildCellMaps();
      }
      gameOver = false;
      gameSurrendered = false;
      cellStates = Array(9).fill(null);
      usedPlayerIds = new Set();
      usedPlayerNormNames = new Set();
      pnpWinningLine = null;
      pnpLineWinnerIndex = null;
      selectedCellIdx = 0;
      focusedCellIdx = 0;

      if (wrongGuessesCtrl) wrongGuessesCtrl.clear();
      if (livesCtrl) livesCtrl.set(INITIAL_LIVES);
      const gp = document.getElementById('fa-guess-panel');
      if (gp) gp.style.display = '';
      document.getElementById('endgame-summary-section')?.classList.add('hidden');
      document.getElementById('give-up-btn')?.classList.remove('hidden');
      const rarityPill = document.getElementById('fg-rarity-pill');
      if (rarityPill) {
        rarityPill.classList.toggle('hidden', FootyEngineKit.isPassAndPlayActive());
      }
      clearError();
      if (dropdown) dropdown.reset();
      renderGrid();
      updatePromptLabel();
    }

    function exitToSolo() {
      puzzleData = initialPuzzleData;
      puzzleNum = initialPuzzleNum;
      puzzleId = initialPuzzleId;
      rebuildCellMaps();
      resetBoardForMatch();
      const rarityPill = document.getElementById('fg-rarity-pill');
      if (rarityPill) rarityPill.classList.remove('hidden');
      persistence.hydrate();
    }

    const pnpAdapter = {
      gameId: GAME_ID,
      accentColor: ACCENT_HEX,
      initialLives: 3,
      anchorSelector: '#fa-guess-panel',
      getPuzzleNum: () => puzzleNum,
      getMaxBackDays: () => maxBackDays,
      revealAllRemaining: () => {
        gameOver = true;
        const gp = document.getElementById('fa-guess-panel');
        if (gp) gp.style.display = 'none';
        revealMissedCells();
      },
      resetBoardForMatch,
      exitToSolo,
      getWinnerOverride: (state) => {
        if (pnpLineWinnerIndex === 0 || pnpLineWinnerIndex === 1) {
          const winner = state?.players?.[pnpLineWinnerIndex] || null;
          return {
            winnerIndex: pnpLineWinnerIndex,
            winner,
            isDraw: false,
            tiebreaker: tr('fg_pnp_three_in_row', '3-in-a-Row (Tiki-Taka-Toe)!'),
          };
        }
        return null;
      },
    };

    function init() {
      rebuildCellMaps();

      storage = new FootyUI.FootyStorage(GAME_ID);
      livesCtrl = new FootyUI.FootyLives({
        counterId: 'lives-counter',
        heartId: 'fa-heart-icon',
        initial: INITIAL_LIVES,
        onDead: () => {
          if (!gameOver && !FootyEngineKit.isPassAndPlayActive()) {
            endGame(false, false);
          }
        },
      });
      wrongGuessesCtrl = new FootyUI.FootyWrongGuesses(
        'wrong-guesses-section',
        'wrong-guesses-container'
      );
      modal = new FootyUI.FootyModal({
        modalId: 'result-modal',
        iconId: 'modal-icon',
        titleId: 'modal-title',
        messageId: 'modal-message',
        scoreId: 'modal-score',
        streakId: 'modal-streak',
        extraInfoId: 'modal-extra',
        backInTimeContainerId: 'back-in-time-container',
      });

      const allPlayersList = (typeof ALL_PLAYERS !== 'undefined' ? ALL_PLAYERS : []).slice();
      dropdown = new FootyUI.FootyDropdown({
        catalogType: 'players',
        inputId: 'guess-input',
        listId: 'autocomplete-list',
        data: allPlayersList,
        maxResults: 25,
        labelFn: (p) => p.Name,
        isUsedFn: (p) => {
          if (!p) return false;
          const pid = normalizePid(p.player_id);
          if (pid && usedPlayerIds.has(pid)) return true;
          const nm = norm(p.Name || '');
          if (nm && usedPlayerNormNames.has(nm)) return true;
          return false;
        },
      });

      // Configure puzzle badge (archive nav links are statically rendered by fetch_daily.py)
      const puzzleBadge = document.getElementById('puzzle-badge');
      if (puzzleBadge) {
        const isNarrowBadge =
          typeof window !== 'undefined' &&
          typeof window.innerWidth === 'number' &&
          window.innerWidth > 0 &&
          window.innerWidth <= 429 &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(max-width: 429px)').matches;
        puzzleBadge.textContent = isNarrowBadge
          ? isBackInTime
            ? `#${puzzleNum} ↺`
            : `#${puzzleNum}`
          : isBackInTime
            ? tr('puzzle_badge_past', `PUZZLE #${puzzleNum} — PAST`, { num: puzzleNum })
            : tr('puzzle_badge_current', `PUZZLE #${puzzleNum}`, { num: puzzleNum });
      }

      renderGrid();
      updatePromptLabel();
      persistence.hydrate();

      const gridBoard = document.getElementById('fg-grid-board');
      if (gridBoard) {
        gridBoard.addEventListener('focusin', (e) => {
          const cell = e.target?.closest?.('button[role="gridcell"]');
          if (!cell) return;
          const idx = Number(cell.dataset.cellIdx);
          if (Number.isInteger(idx) && idx >= 0 && idx <= 8) {
            focusedCellIdx = idx;
            syncRovingTabIndex(gridBoard, idx);
          }
        });
        gridBoard.addEventListener('keydown', (e) => {
          const cell = e.target?.closest?.('button[role="gridcell"]');
          if (!cell) return;
          const idx = Number(cell.dataset.cellIdx);
          if (!Number.isInteger(idx) || idx < 0 || idx > 8) return;
          const row = Math.floor(idx / 3);
          const col = idx % 3;
          let nextIdx;
          if (e.key === 'ArrowUp') {
            nextIdx = Math.max(0, row - 1) * 3 + col;
          } else if (e.key === 'ArrowDown') {
            nextIdx = Math.min(2, row + 1) * 3 + col;
          } else if (e.key === 'ArrowLeft') {
            nextIdx = row * 3 + Math.max(0, col - 1);
          } else if (e.key === 'ArrowRight') {
            nextIdx = row * 3 + Math.min(2, col + 1);
          } else if (e.key === 'Home') {
            nextIdx = e.ctrlKey ? 0 : row * 3;
          } else if (e.key === 'End') {
            nextIdx = e.ctrlKey ? 8 : row * 3 + 2;
          } else if (
            (e.key === 'Enter' || e.key === ' ') &&
            cell.getAttribute('aria-disabled') === 'true'
          ) {
            e.preventDefault();
            return;
          } else {
            return;
          }
          e.preventDefault();
          focusedCellIdx = nextIdx;
          syncRovingTabIndex(gridBoard, nextIdx);
          const nextBtn = document.getElementById(`fg-cell-${nextIdx}`);
          if (nextBtn && typeof nextBtn.focus === 'function') {
            nextBtn.focus();
          }
        });
      }

      document.getElementById('submit-btn')?.addEventListener('click', submitGuess);
      FootyEngineKit.bindPassAndPlay(() => pnpAdapter);

      FootyEngineKit.bindGuessEnter({
        mode: 'select-and-submit',
        dropdown: () => dropdown,
        onSubmit: submitGuess,
      });

      document.getElementById('reopen-modal-btn')?.addEventListener('click', () => {
        const solvedCount = getSolvedCount();
        const isFullWin = solvedCount >= 9;
        const isPartial = !isFullWin && !gameSurrendered && solvedCount >= 5;
        const outcome = isFullWin ? 'win' : isPartial ? 'partial' : 'loss';
        showResultModal(isFullWin, outcome, isPartial, gameSurrendered, null, true);
      });

      FootyEngineKit.bindGiveUpButton({
        isGameOver: () => gameOver,
        messageKey: 'fg_give_up_msg',
        onConfirm: () => {
          endGame(false, true);
        },
      });
    }

    init();
  }
);
