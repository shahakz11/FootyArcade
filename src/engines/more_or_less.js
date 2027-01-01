const tr = (key, fallback, vars) => {
  if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.tr === 'function') {
    return FootyI18n.tr(key, fallback, vars);
  }
  if (!vars || typeof fallback !== 'string') return fallback;
  return fallback.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
};

const GAME_ID = 'more_or_less';
const ACCENT_HEX = '#fb7185';
const INITIAL_LIVES = 5;

const STAT_I18N_MAP = {
  'club.goals': ['mol_stat_club_goals', 'Club Goals'],
  'club.appearances': ['mol_stat_club_appearances', 'Club Appearances'],
  'club.assists': ['mol_stat_club_assists', 'Club Assists'],
  'international.caps': ['mol_stat_international_caps', 'International Caps'],
  'international.goals': ['mol_stat_international_goals', 'International Goals'],
  'overall.total_appearances': ['mol_stat_overall_total_appearances', 'Career Appearances'],
  'overall.total_goals': ['mol_stat_overall_total_goals', 'Career Goals'],
};

FootyUI.bootGamePermalink(
  {
    gameId: GAME_ID,
    embeddedData: typeof DAILY_MOREORLESS_GAME !== 'undefined' ? DAILY_MOREORLESS_GAME : null,
  },
  ({
    gameData: initialGameData,
    puzzleNum: initialPuzzleNum,
    isBackInTime,
    dayOffset,
    maxBackDays = 7,
  }) => {
    let rawGameData = initialGameData;
    let puzzleNum = initialPuzzleNum;
    const gameNote = typeof GAME_NOTE !== 'undefined' ? GAME_NOTE : '';

    function statLabel(statKey) {
      const entry = STAT_I18N_MAP[statKey];
      if (!entry) return String(statKey || '');
      return tr(entry[0], entry[1]);
    }

    function formatNumber(val) {
      const num = Number(val);
      if (!Number.isFinite(num)) return '0';
      return num.toLocaleString();
    }

    function prefersReducedMotion() {
      return (
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      );
    }

    let chain = [];
    let totalRounds = 0;
    function syncChainData() {
      chain = Array.isArray(rawGameData?.chain) ? rawGameData.chain : [];
      totalRounds = Math.max(
        0,
        Math.min(Number(rawGameData?.total_rounds) || 10, chain.length - 1)
      );
    }
    syncChainData();

    // Session state
    let currentRoundIdx = 0; // 0 .. totalRounds - 1
    let roundResults = []; // [{ round, anchor, challenger, choice, isCorrect }]
    let guessHistory = [];
    let isRevealing = false;
    let gameOver = false;
    let savedResult = null;
    let pendingFocusButtonId = null;
    let livesCtrl, modal, storage;

    function recordTimelineStep(entry) {
      if (typeof FootyEngineKit !== 'undefined' && FootyEngineKit.appendGuessHistory) {
        FootyEngineKit.appendGuessHistory(guessHistory, entry);
      } else {
        guessHistory.push({ step: guessHistory.length + 1, ...entry });
        if (guessHistory.length > 40) guessHistory = guessHistory.slice(-40);
      }
    }

    function formatRoundTimelineEntry(r, livesLeft) {
      const choiceWord =
        r.choice === 'more'
          ? tr('mol_more_btn', 'MORE')
          : r.choice === 'less'
            ? tr('mol_less_btn', 'LESS')
            : tr('eng_revealed', 'Revealed');
      const diff = Number(r.challengerVal) - Number(r.anchorVal);
      const marginStr = Number.isFinite(diff) ? `${diff >= 0 ? '+' : ''}${formatNumber(diff)}` : '';
      const statName = statLabel(r.challengerStatKey);
      return {
        action: r.choice ? 'guess' : 'reveal',
        outcome: r.isCorrect ? 'correct' : r.revealed ? 'revealed' : 'wrong',
        label: `${r.challengerName} (${choiceWord})`,
        context: `${statName}: ${formatNumber(r.challengerVal)} vs ${formatNumber(r.anchorVal)}${marginStr ? ` (${marginStr})` : ''}`,
        livesLeft: typeof livesLeft === 'number' ? livesLeft : undefined,
        clueNum: r.round,
        totalClues: totalRounds,
        target: r.challengerName,
      };
    }

    function synthesizeHistoryFromRounds(rounds) {
      if (!Array.isArray(rounds) || !rounds.length) return [];
      return rounds.map((r, idx) => ({
        step: idx + 1,
        ...formatRoundTimelineEntry(r),
      }));
    }

    function renderLivesHearts(remaining) {
      const container = document.getElementById('lives-container');
      if (!container) return;
      container.innerHTML = '';
      for (let i = 0; i < INITIAL_LIVES; i++) {
        const pip = document.createElement('span');
        const alive = i < remaining;
        pip.setAttribute('data-alive', alive ? 'true' : 'false');
        pip.className = alive
          ? 'inline-block w-2.5 h-2.5 rounded-full bg-negative shadow-sm'
          : 'inline-block w-2.5 h-2.5 rounded-full bg-white/15';
        container.appendChild(pip);
      }
    }

    const persistence = FootyEngineKit.createPersistenceLifecycle({
      storage: () => storage,
      gameId: GAME_ID,
      puzzleNum: () => puzzleNum,
      isBackInTime: () => isBackInTime,
      maxBackDays: () => maxBackDays,
      isGameOver: () => gameOver,
      allowSaveWhenGameOver: true,
      buildState: () => ({
        puzzleNum,
        currentRoundIdx,
        roundResults,
        guessHistory,
        livesLeft: livesCtrl.get(),
      }),
      validateInProgress: (saved) => Boolean(saved && saved.puzzleNum === puzzleNum),
      onRestoreInProgress: (saved) => {
        if (Array.isArray(saved.roundResults)) {
          roundResults = saved.roundResults;
          currentRoundIdx = Number(saved.currentRoundIdx) || roundResults.length;
          const livesLeft = Number(saved.livesLeft);
          if (Number.isFinite(livesLeft) && livesLeft >= 0 && livesLeft <= INITIAL_LIVES) {
            livesCtrl.set(livesLeft, { silent: true });
          }
        }
        if (Array.isArray(saved.guessHistory) && saved.guessHistory.length > 0) {
          guessHistory = FootyEngineKit.normalizeGuessHistory
            ? FootyEngineKit.normalizeGuessHistory(saved.guessHistory)
            : saved.guessHistory.slice(-40);
        } else {
          guessHistory = synthesizeHistoryFromRounds(roundResults);
        }
      },
      onAlreadyPlayed: (rec) => {
        gameOver = true;
        savedResult = rec;
        if (Array.isArray(rec.rounds)) {
          roundResults = rec.rounds;
          currentRoundIdx = roundResults.length;
        }
        if (Array.isArray(rec.guessHistory) && rec.guessHistory.length > 0) {
          guessHistory = FootyEngineKit.normalizeGuessHistory
            ? FootyEngineKit.normalizeGuessHistory(rec.guessHistory)
            : rec.guessHistory.slice(-40);
        } else {
          guessHistory = synthesizeHistoryFromRounds(roundResults);
        }
        const restoredLives = rec.lives ?? rec.livesLeft;
        if (typeof restoredLives === 'number') {
          livesCtrl.set(restoredLives, { silent: true });
        } else if (rec.outcome === 'loss' || (!rec.won && rec.outcome !== 'partial')) {
          livesCtrl.set(0, { silent: true });
        }
      },
    });

    FootyEngineKit.onReady(() => {
      const ui = FootyEngineKit.createStandardUI({
        gameId: GAME_ID,
        accentColor: ACCENT_HEX,
        lives: {
          initial: INITIAL_LIVES,
          addBtnId: null,
          onChange: (val) => renderLivesHearts(val),
        },
        modal: {},
        dayNavigation: {
          gameId: GAME_ID,
          puzzleNum,
          dayOffset,
          maxBackDays,
          isBackInTime,
        },
      });
      storage = ui.storage;
      livesCtrl = ui.livesCtrl;
      modal = ui.modal;
      renderLivesHearts(INITIAL_LIVES);

      setupEvents();
      initUI();
      persistence.hydrate();
      renderState();
      focusGuessPanelOnDesktopLoad();
    });

    let revealTimerId = null;

    function clearRevealTimer() {
      if (revealTimerId !== null) {
        clearTimeout(revealTimerId);
        revealTimerId = null;
      }
    }

    function setupEvents() {
      document.getElementById('btn-more').addEventListener('click', () => handleGuess('more'));
      document.getElementById('btn-less').addEventListener('click', () => handleGuess('less'));
      FootyEngineKit.bindPassAndPlay(() =>
        window.FootyPassAndPlay.createEngineAdapter({
          gameId: GAME_ID,
          accentColor: ACCENT_HEX,
          initialLives: INITIAL_LIVES,
          supportsHints: false,
          anchorSelector: '#arena-section',
          getPuzzleNum: () => puzzleNum,
          getMaxBackDays: () => maxBackDays,
          beforeReset: clearRevealTimer,
          applyPuzzleData: (newData, meta) => {
            rawGameData = newData;
            if (meta?.puzzleNum != null) puzzleNum = meta.puzzleNum;
            syncChainData();
          },
          restoreInitialPuzzle: () => {
            rawGameData = initialGameData;
            puzzleNum = initialPuzzleNum;
            syncChainData();
          },
          resetState: () => {
            currentRoundIdx = 0;
            roundResults = [];
            guessHistory = [];
            isRevealing = false;
            gameOver = false;
            savedResult = null;
            pendingFocusButtonId = null;
          },
          livesCtrl: () => livesCtrl,
          silentLivesReset: true,
          guessPanelMode: 'none',
          onAfterReset: () => {
            renderLivesHearts(INITIAL_LIVES);
            initUI();
            renderState();
          },
          beforeExit: clearRevealTimer,
          persistence: () => persistence,
          isGameOver: () => gameOver,
          onAfterExit: () => renderState(),
          revealAllRemaining: () => {
            clearRevealTimer();
            gameOver = true;
            isRevealing = false;
            pendingFocusButtonId = null;
            for (let i = roundResults.length; i < totalRounds; i++) {
              const anchor = chain[i];
              const challenger = chain[i + 1];
              if (!anchor || !challenger) break;
              roundResults.push({
                round: i + 1,
                anchorName: anchor.name,
                anchorStatKey: anchor.stat_key,
                anchorVal: anchor.stat_value,
                challengerName: challenger.name,
                challengerStatKey: challenger.stat_key,
                challengerVal: challenger.stat_value,
                choice: null,
                isCorrect: false,
                revealed: true,
              });
            }
            renderState();
          },
        })
      );
      document.getElementById('inline-share-btn').addEventListener('click', triggerShare);
      document
        .getElementById('inline-modal-btn')
        .addEventListener('click', () => showEndModal(true));
      FootyEngineKit.bindGiveUpButton({
        isGameOver: () => gameOver,
        canGiveUp: () => !isRevealing,
        messageKey: 'give_up_confirm',
        messageFallback: 'Are you sure you want to give up? Your current score will be saved.',
        onConfirm: () => {
          if (gameOver || isRevealing) return;
          if (typeof FootyUI.trackGiveUp === 'function') {
            FootyUI.trackGiveUp({
              step: currentRoundIdx + 1,
              target: chain[currentRoundIdx + 1]?.name || '',
              lives: livesCtrl.get(),
              score: getScore(),
              maxScore: totalRounds,
            });
          }
          finishGame(false, 'give_up');
        },
      });

      const isPnpResultModalVisible = () => {
        const pnpModal = document.getElementById('fa-pnp-result-modal');
        return Boolean(
          pnpModal &&
          !pnpModal.classList?.contains?.('hidden') &&
          !pnpModal.hidden &&
          pnpModal.style?.display !== 'none'
        );
      };

      const isRemoteOpponentTurn = () =>
        typeof window !== 'undefined' && window.FootyPassAndPlay?.isLocalPlayersTurn?.() === false;

      const guessPanelEl = document.getElementById('fa-guess-panel');
      if (guessPanelEl && !guessPanelEl.hasAttribute?.('tabindex')) {
        guessPanelEl.setAttribute?.('tabindex', '-1');
      }

      if (FootyUI?.FootyShortcuts?.registerModeShortcuts) {
        FootyUI.FootyShortcuts.registerModeShortcuts([
          {
            keys: ['ArrowUp', 'm'],
            displayKeys: ['↑', 'M'],
            labelKey: 'shortcuts_action_more_or_less_more',
            label: 'Choose More (when focused)',
            scope: '#fa-guess-panel',
            when: () =>
              !gameOver &&
              !isRevealing &&
              !isPnpResultModalVisible() &&
              !isRemoteOpponentTurn() &&
              !document.getElementById('btn-more')?.disabled,
            handler: () => handleGuess('more'),
          },
          {
            keys: ['ArrowDown', 'l'],
            displayKeys: ['↓', 'L'],
            labelKey: 'shortcuts_action_more_or_less_less',
            label: 'Choose Less (when focused)',
            scope: '#fa-guess-panel',
            when: () =>
              !gameOver &&
              !isRevealing &&
              !isPnpResultModalVisible() &&
              !isRemoteOpponentTurn() &&
              !document.getElementById('btn-less')?.disabled,
            handler: () => handleGuess('less'),
          },
        ]);
      } else {
        const guessPanel = document.getElementById('fa-guess-panel');
        if (guessPanel) {
          guessPanel.addEventListener('keydown', (e) => {
            if (gameOver || isRevealing || isPnpResultModalVisible() || isRemoteOpponentTurn()) {
              return;
            }
            if (e.metaKey || e.ctrlKey || e.altKey) return;
            const isInsideGuessPanel =
              e.target &&
              (e.target === guessPanel ||
                (typeof guessPanel.contains === 'function' && guessPanel.contains(e.target)));
            if (!isInsideGuessPanel) return;
            const tag = (e.target && e.target.tagName) || '';
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
            if (FootyUI?.FootyDialog?.isOpen?.()) return;
            const dialogs = document.querySelectorAll?.(
              '[role="dialog"][aria-modal="true"], [aria-modal="true"], [role="dialog"]'
            );
            if (dialogs) {
              for (const el of dialogs) {
                if (
                  el &&
                  el.id !== 'fa-toast-container' &&
                  el.id !== 'fa-cookie-consent-banner' &&
                  !el.classList?.contains?.('hidden') &&
                  !el.hidden &&
                  el.style?.display !== 'none'
                ) {
                  return;
                }
              }
            }
            if (e.key === 'ArrowUp' || e.key === 'm' || e.key === 'M') {
              if (document.getElementById('btn-more')?.disabled) return;
              e.preventDefault();
              handleGuess('more');
            } else if (e.key === 'ArrowDown' || e.key === 'l' || e.key === 'L') {
              if (document.getElementById('btn-less')?.disabled) return;
              e.preventDefault();
              handleGuess('less');
            }
          });
        }
      }
    }

    function isAnyModalOpenOnLoad() {
      if (FootyUI?.FootyDialog?.isOpen?.()) return true;
      const pnpModal = document.getElementById('fa-pnp-result-modal');
      if (
        pnpModal &&
        !pnpModal.classList?.contains?.('hidden') &&
        !pnpModal.hidden &&
        pnpModal.style?.display !== 'none'
      ) {
        return true;
      }
      const dialogs = document.querySelectorAll?.(
        '[role="dialog"][aria-modal="true"], [aria-modal="true"], [role="dialog"]'
      );
      if (dialogs) {
        for (const el of dialogs) {
          if (
            el &&
            el.id !== 'fa-toast-container' &&
            el.id !== 'fa-cookie-consent-banner' &&
            !el.classList?.contains?.('hidden') &&
            !el.hidden &&
            el.style?.display !== 'none'
          ) {
            return true;
          }
        }
      }
      return false;
    }

    function focusGuessPanelOnDesktopLoad() {
      if (gameOver) return;
      const isDesktop =
        typeof window !== 'undefined' &&
        (typeof window.matchMedia !== 'function' ||
          window.matchMedia('(min-width: 640px)').matches);
      if (!isDesktop) return;
      if (isAnyModalOpenOnLoad()) return;
      const activeEl = document.activeElement;
      if (activeEl && activeEl !== document.body) return;
      const guessPanel = document.getElementById('fa-guess-panel');
      if (!guessPanel || typeof guessPanel.focus !== 'function') return;
      if (!guessPanel.hasAttribute?.('tabindex')) {
        guessPanel.setAttribute?.('tabindex', '-1');
      }
      try {
        guessPanel.focus({ preventScroll: true });
      } catch (_) {
        guessPanel.focus();
      }
    }

    function initUI() {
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

      const titleEl = document.getElementById('game-title-heading');
      if (titleEl) titleEl.textContent = tr('mol_title', 'MORE OR LESS');
      const subEl = document.getElementById('game-subtitle-heading');
      if (subEl)
        subEl.textContent = tr('mol_subtitle', 'Compare Verified Career Stats Across 10 Rounds');
      const anchorBadge = document.getElementById('anchor-role-badge');
      if (anchorBadge) anchorBadge.textContent = tr('mol_anchor_badge', 'ANCHOR');
      const challengerBadge = document.getElementById('challenger-role-badge');
      if (challengerBadge) challengerBadge.textContent = tr('mol_challenger_badge', 'CHALLENGER');
      const moreLbl = document.getElementById('btn-more-label');
      if (moreLbl) moreLbl.textContent = tr('mol_more_btn', 'MORE');
      const lessLbl = document.getElementById('btn-less-label');
      if (lessLbl) lessLbl.textContent = tr('mol_less_btn', 'LESS');
      const kbdHint = document.getElementById('kbd-hint');
      if (kbdHint)
        kbdHint.textContent = tr(
          'mol_kbd_hint',
          'When focused on More/Less: ↑ / M for More · ↓ / L for Less'
        );
      const livesLbl = document.getElementById('lives-label');
      if (livesLbl) livesLbl.textContent = `${tr('lives', 'Lives')}:`;
      const giveUpLbl = document.getElementById('give-up-btn-label');
      if (giveUpLbl) giveUpLbl.textContent = tr('give_up', 'Give Up');
      const breakdownHeading = document.getElementById('modal-breakdown-heading');
      if (breakdownHeading)
        breakdownHeading.textContent = tr('mol_breakdown_title', 'ROUND BREAKDOWN');

      FootyUI.initGameNote(gameNote);
    }

    function getScore() {
      return roundResults.filter((r) => r && r.isCorrect).length;
    }

    function setCardImage(imgId, fallbackId, url, altText) {
      const img = document.getElementById(imgId);
      const fb = document.getElementById(fallbackId);
      if (!img || !fb) return;
      img.alt = altText;
      if (url) {
        img.onerror = () => {
          img.classList.add('hidden');
          fb.classList.remove('hidden');
        };
        img.onload = () => {
          img.classList.remove('hidden');
          fb.classList.add('hidden');
        };
        img.src = url;
      } else {
        img.classList.add('hidden');
        fb.classList.remove('hidden');
      }
    }

    function formatPlayerMeta(node) {
      const nat =
        typeof FootyI18n !== 'undefined' && FootyI18n.translateNationality
          ? FootyI18n.translateNationality(node.nationality || '')
          : node.nationality || '';
      const pos =
        typeof FootyI18n !== 'undefined' && FootyI18n.translatePosition
          ? FootyI18n.translatePosition(node.position || '')
          : node.position || '';
      const disambig = node.disambiguation ? String(node.disambiguation).trim() : '';
      return [nat, pos, disambig].filter(Boolean).join(' · ');
    }

    function renderProgressBar() {
      const bar = document.getElementById('round-progress-bar');
      if (!bar) return;
      bar.innerHTML = '';
      bar.setAttribute('aria-valuemax', String(totalRounds));
      bar.setAttribute('aria-valuenow', String(Math.min(currentRoundIdx + 1, totalRounds)));
      for (let i = 0; i < totalRounds; i++) {
        const seg = document.createElement('div');
        const res = roundResults[i];
        let cls = 'h-2 rounded-full transition-all ';
        if (res) {
          cls += res.isCorrect ? 'bg-positive-border' : 'bg-negative';
        } else if (i === currentRoundIdx && !gameOver) {
          cls += 'bg-accent ring-2 ring-accent/50';
        } else {
          cls += 'bg-white/10';
        }
        seg.className = cls;
        bar.appendChild(seg);
      }
    }

    function renderState(animateSlide = false) {
      const score = getScore();
      const roundDisplay = Math.min(currentRoundIdx + 1, totalRounds);
      document.getElementById('round-counter-label').textContent = tr(
        'mol_round_of',
        `Round ${roundDisplay}/${totalRounds}`,
        { round: roundDisplay, total: totalRounds }
      );
      document.getElementById('score-counter-label').textContent = tr(
        'mol_score_of',
        `Score: ${score}/${totalRounds}`,
        { score, total: totalRounds }
      );
      renderProgressBar();

      const arena = document.getElementById('arena-section');
      const inlineSummary = document.getElementById('inline-summary-card');
      const giveUpBtn = document.getElementById('give-up-btn');

      if (gameOver || currentRoundIdx >= totalRounds) {
        if (arena) arena.classList.add('hidden');
        if (giveUpBtn) {
          giveUpBtn.classList.add('hidden');
          giveUpBtn.disabled = true;
        }
        if (inlineSummary) {
          inlineSummary.classList.remove('hidden');
          const pnpActive = FootyEngineKit.isPassAndPlayActive();
          const shareBtn = document.getElementById('inline-share-btn');
          const modalBtn = document.getElementById('inline-modal-btn');
          if (shareBtn) {
            if (pnpActive) shareBtn.classList.add('hidden');
            else shareBtn.classList.remove('hidden');
          }
          if (modalBtn) {
            if (pnpActive) modalBtn.classList.add('hidden');
            else modalBtn.classList.remove('hidden');
          }
          document.getElementById('inline-score-display').textContent = `${score}/${totalRounds}`;
          renderBreakdown('inline-breakdown-list');
        }
        return;
      }

      if (arena) arena.classList.remove('hidden');
      if (giveUpBtn) {
        giveUpBtn.classList.remove('hidden');
        giveUpBtn.disabled = false;
      }
      if (inlineSummary) inlineSummary.classList.add('hidden');

      const anchor = chain[currentRoundIdx];
      const challenger = chain[currentRoundIdx + 1];
      if (!anchor || !challenger) return;

      const anchorCard = document.getElementById('anchor-card');
      const challengerCard = document.getElementById('challenger-card');
      challengerCard.classList.remove(
        'border-positive-border',
        'border-negative',
        'fa-reveal-glow'
      );
      challengerCard.classList.add('border-accent/35');

      if (animateSlide && !prefersReducedMotion()) {
        anchorCard.classList.remove('mol-card-enter');
        challengerCard.classList.remove('mol-card-enter');
        void anchorCard.offsetWidth;
        anchorCard.classList.add('mol-card-enter');
        challengerCard.classList.add('mol-card-enter');
      }

      // Anchor card (revealed)
      document.getElementById('anchor-name').textContent = anchor.name;
      document.getElementById('anchor-meta').textContent = formatPlayerMeta(anchor);
      document.getElementById('anchor-flag').textContent = anchor.flag || '';
      document.getElementById('anchor-stat-label').textContent = statLabel(anchor.stat_key);
      document.getElementById('anchor-stat-value').textContent = formatNumber(anchor.stat_value);
      setCardImage('anchor-img', 'anchor-img-fallback', anchor.image_url, anchor.name);

      // Challenger card (hidden)
      document.getElementById('challenger-name').textContent = challenger.name;
      document.getElementById('challenger-meta').textContent = formatPlayerMeta(challenger);
      document.getElementById('challenger-flag').textContent = challenger.flag || '';
      document.getElementById('challenger-stat-label').textContent = statLabel(challenger.stat_key);
      const valEl = document.getElementById('challenger-stat-value');
      valEl.textContent = '?';
      valEl.className = 'font-headline text-4xl sm:text-5xl text-accent tracking-wide tabular-nums';
      setCardImage(
        'challenger-img',
        'challenger-img-fallback',
        challenger.image_url,
        challenger.name
      );

      document.getElementById('comparison-prompt').textContent = tr(
        'mol_prompt',
        `Does ${challenger.name} have MORE or LESS ${statLabel(challenger.stat_key)} than ${anchor.name} has ${statLabel(anchor.stat_key)} (${formatNumber(anchor.stat_value)})?`,
        {
          challenger: challenger.name,
          challengerStat: statLabel(challenger.stat_key),
          anchor: anchor.name,
          anchorStat: statLabel(anchor.stat_key),
          anchorVal: formatNumber(anchor.stat_value),
        }
      );

      const isOpponentTurn =
        typeof window !== 'undefined' && window.FootyPassAndPlay?.isLocalPlayersTurn?.() === false;
      setControlsDisabled(isOpponentTurn);

      if (
        animateSlide &&
        !gameOver &&
        !(typeof window !== 'undefined' && window.FootyUI?.FootyDialog?.isOpen?.())
      ) {
        const focusTargetId = pendingFocusButtonId || 'btn-more';
        pendingFocusButtonId = null;
        const activeEl = document.activeElement;
        if (!activeEl || activeEl === document.body) {
          const targetBtn = document.getElementById(focusTargetId);
          if (targetBtn && !targetBtn.disabled && typeof targetBtn.focus === 'function') {
            targetBtn.focus();
          }
        }
      }
    }

    function setControlsDisabled(disabled) {
      const moreBtn = document.getElementById('btn-more');
      const lessBtn = document.getElementById('btn-less');
      if (moreBtn) moreBtn.disabled = disabled;
      if (lessBtn) lessBtn.disabled = disabled;
    }

    function handleGuess(choice) {
      const isReplaying = Boolean(
        typeof window !== 'undefined' && window.FootyPassAndPlay?.isReplayingRemoteMove?.()
      );
      if (isReplaying && isRevealing) {
        clearRevealTimer();
        isRevealing = false;
      }
      if (gameOver || isRevealing || currentRoundIdx >= totalRounds) return;
      const anchor = chain[currentRoundIdx];
      const challenger = chain[currentRoundIdx + 1];
      if (!anchor || !challenger) return;

      const activeEl = document.activeElement;
      pendingFocusButtonId =
        activeEl && (activeEl.id === 'btn-more' || activeEl.id === 'btn-less')
          ? activeEl.id
          : 'btn-more';

      isRevealing = true;
      setControlsDisabled(true);

      const isMore = challenger.stat_value > anchor.stat_value;
      const isCorrect = (choice === 'more' && isMore) || (choice === 'less' && !isMore);
      const pnpActive = FootyEngineKit.isPassAndPlayActive();
      const completedAll = currentRoundIdx + 1 >= totalRounds;
      const activePnpPlayer = pnpActive ? window.FootyPassAndPlay?.getActivePlayer?.() : null;
      const roundEntry = {
        round: currentRoundIdx + 1,
        anchorName: anchor.name,
        anchorStatKey: anchor.stat_key,
        anchorVal: anchor.stat_value,
        challengerId: challenger.player_id ?? null,
        challengerName: challenger.name,
        challengerStatKey: challenger.stat_key,
        challengerVal: challenger.stat_value,
        choice,
        isCorrect,
        ...(activePnpPlayer
          ? {
              pnpOwner: {
                index: activePnpPlayer.index,
                name: activePnpPlayer.name,
                accent: activePnpPlayer.accent,
              },
            }
          : {}),
      };
      roundResults.push(roundEntry);

      const pnpRes = pnpActive
        ? FootyEngineKit.onGuessResult({
            isCorrect,
            points: isCorrect ? 1 : 0,
            slotIds: isCorrect ? [currentRoundIdx] : [],
            guess: choice,
            boardExhausted: completedAll,
            deferTurnTimer: true,
          })
        : null;
      if (pnpRes?.owner) {
        roundEntry.pnpOwner = pnpRes.owner;
      }

      const valEl = document.getElementById('challenger-stat-value');
      valEl.textContent = formatNumber(challenger.stat_value);
      const challengerCard = document.getElementById('challenger-card');
      challengerCard.classList.remove('border-accent/35');

      if (isCorrect) {
        valEl.className =
          'font-headline text-4xl sm:text-5xl text-positive-border tracking-wide tabular-nums fa-reveal-stat';
        challengerCard.classList.add('border-positive-border', 'fa-reveal-glow');
        const msg = tr(
          'mol_correct_toast',
          `Correct! ${challenger.name} has ${formatNumber(challenger.stat_value)} ${statLabel(challenger.stat_key)} ✅`,
          {
            name: challenger.name,
            val: formatNumber(challenger.stat_value),
            stat: statLabel(challenger.stat_key),
          }
        );
        FootyUI.toast(msg, 'success');
        if (typeof FootyUI.announce === 'function') FootyUI.announce(msg);
      } else {
        valEl.className =
          'font-headline text-4xl sm:text-5xl text-negative-border tracking-wide tabular-nums';
        challengerCard.classList.add('border-negative');
        FootyUI.shakeElement?.('challenger-card');
        if (!pnpActive) livesCtrl.loseLife();
        const msg = tr(
          'mol_wrong_toast',
          `Wrong! ${challenger.name} has ${formatNumber(challenger.stat_value)} ${statLabel(challenger.stat_key)} — lost 1 life`,
          {
            name: challenger.name,
            val: formatNumber(challenger.stat_value),
            stat: statLabel(challenger.stat_key),
          }
        );
        FootyUI.toast(msg, 'error');
        if (typeof FootyUI.announce === 'function') FootyUI.announce(msg, { assertive: true });
      }

      if (!pnpActive) {
        recordTimelineStep(formatRoundTimelineEntry(roundEntry, livesCtrl.get()));
      }

      if (typeof FootyUI.trackGuess === 'function') {
        FootyUI.trackGuess({
          guess: choice,
          isCorrect,
          step: currentRoundIdx + 1,
          target: challenger.name,
          lives: livesCtrl.get(),
          score: getScore(),
          maxScore: totalRounds,
          puzzleNum,
        });
      }

      const outOfLives = pnpActive ? Boolean(pnpRes?.ended) : livesCtrl.get() <= 0;
      renderProgressBar();

      if (pnpActive && pnpRes?.ended) {
        clearRevealTimer();
        isRevealing = false;
        return;
      }

      clearRevealTimer();
      if (isReplaying) {
        isRevealing = false;
        if (!outOfLives && !completedAll) {
          currentRoundIdx += 1;
          renderState(false);
        } else if (completedAll) {
          currentRoundIdx = totalRounds;
          renderState(false);
        }
        return;
      }
      if (outOfLives || completedAll) {
        const delayMs = prefersReducedMotion() ? 150 : 900;
        revealTimerId = setTimeout(() => {
          revealTimerId = null;
          isRevealing = false;
          finishGame(!outOfLives, outOfLives ? 'out_of_lives' : null);
        }, delayMs);
      } else {
        currentRoundIdx += 1;
        persistence.save();
        const delayMs = prefersReducedMotion() ? 200 : 950;
        revealTimerId = setTimeout(() => {
          revealTimerId = null;
          isRevealing = false;
          renderState(true);
          const isOpponentTurn =
            typeof window !== 'undefined' &&
            window.FootyPassAndPlay?.isLocalPlayersTurn?.() === false;
          if (FootyEngineKit.isPassAndPlayActive() && !gameOver && !isOpponentTurn) {
            FootyEngineKit.startTurnTimer?.();
          }
        }, delayMs);
      }
    }

    function finishGame(survived, reason = null) {
      gameOver = true;
      pendingFocusButtonId = null;
      if (FootyEngineKit.isPassAndPlayActive()) {
        renderState();
        FootyEngineKit.onMatchEnd({
          reason: reason || (survived ? 'board_cleared' : 'lives_exhausted'),
        });
        return;
      }
      const score = getScore();
      const livesLeft = livesCtrl.get();
      const outcome = !survived ? 'loss' : score === totalRounds ? 'win' : 'partial';
      const won = outcome === 'win';
      const isPartial = outcome === 'partial';
      const outcomeReason =
        outcome === 'loss' ? reason || (livesLeft > 0 ? 'give_up' : 'out_of_lives') : null;

      if (outcomeReason === 'give_up' && guessHistory.length === 0) {
        recordTimelineStep({
          action: 'reveal',
          outcome: 'revealed',
          label: tr('eng_gave_up', 'Gave up'),
          context: `${score}/${totalRounds}`,
          livesLeft,
          totalClues: totalRounds,
        });
      }

      const payload = {
        score,
        maxScore: totalRounds,
        lives: livesLeft,
        livesLeft,
        won,
        isPartial,
        outcome,
        ...(outcomeReason ? { outcomeReason } : {}),
        rounds: roundResults,
        guessHistory,
      };

      storage.recordResult(puzzleNum, won, score, totalRounds, isBackInTime, outcome, {
        lives: livesLeft,
        livesLeft,
        ...(outcomeReason ? { outcomeReason } : {}),
        rounds: roundResults,
        guessHistory,
      });
      savedResult = payload;

      renderState();
      showEndModal(false);
    }

    function renderBreakdown(containerId) {
      const list = document.getElementById(containerId);
      if (!list) return;
      list.innerHTML = '';
      if (containerId === 'modal-breakdown-list') {
        const isEmpty = roundResults.length === 0;
        const heading = document.getElementById('modal-breakdown-heading');
        const wrapper =
          heading && heading.parentElement && heading.parentElement === list.parentElement
            ? heading.parentElement
            : null;
        if (isEmpty) {
          if (heading) heading.classList.add('hidden');
          list.classList.add('hidden');
          if (wrapper) wrapper.classList.add('hidden');
        } else {
          if (heading) heading.classList.remove('hidden');
          list.classList.remove('hidden');
          if (wrapper) wrapper.classList.remove('hidden');
        }
      }
      roundResults.forEach((r) => {
        const row = document.createElement('div');
        row.className =
          'flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-black/30 border border-white/5 text-xs';
        if (r.pnpOwner) {
          FootyEngineKit.applySlotOwnerClass?.(row, r.pnpOwner);
        }
        const statusIcon = r.isCorrect ? '✅' : r.revealed ? '👁️' : '❌';
        const left = document.createElement('div');
        left.className = 'min-w-0 text-left';
        const challengerId =
          r.challengerId ?? (Array.isArray(chain) ? chain[r.round]?.player_id : null);
        const challengerNameHtml =
          typeof FootyUI !== 'undefined' && typeof FootyUI.renderPlayerProfileLink === 'function'
            ? FootyUI.renderPlayerProfileLink(r.challengerName, challengerId)
            : FootyUI.escapeHtml
              ? FootyUI.escapeHtml(r.challengerName)
              : r.challengerName;
        left.innerHTML = `<div class="font-bold text-white truncate">#${r.round} ${challengerNameHtml}</div><div class="text-[11px] font-mono text-on-surface-variant truncate">${statLabel(r.challengerStatKey)}: ${formatNumber(r.challengerVal)} vs ${formatNumber(r.anchorVal)}</div>`;
        const right = document.createElement('div');
        right.className = 'flex items-center gap-1.5 shrink-0';
        if (r.pnpOwner && window.FootyPassAndPlay?.createOwnerBadgeElement) {
          const ownerEl = window.FootyPassAndPlay.createOwnerBadgeElement(r.pnpOwner);
          if (ownerEl) right.appendChild(ownerEl);
        }
        const iconSpan = document.createElement('span');
        iconSpan.className = 'text-sm';
        iconSpan.textContent = statusIcon;
        right.appendChild(iconSpan);
        row.appendChild(left);
        row.appendChild(right);
        list.appendChild(row);
      });
    }

    function generateEmojiGrid() {
      const cells = roundResults.map((r) => (r && r.isCorrect ? '🟩' : '🟥'));
      while (cells.length < totalRounds) cells.push('⬛');
      const rowLen = Math.ceil(totalRounds / 2) || 5;
      if (cells.length <= rowLen) return cells.join('');
      return `${cells.slice(0, rowLen).join('')}\n${cells.slice(rowLen, totalRounds).join('')}`;
    }

    function buildShareOpts() {
      const hasRoundResults = roundResults.length > 0;
      const score = hasRoundResults
        ? getScore()
        : savedResult && typeof savedResult.score === 'number'
          ? savedResult.score
          : 0;
      const lives = livesCtrl.get();
      const outcome =
        (savedResult && savedResult.outcome) ||
        (lives <= 0 ? 'loss' : score === totalRounds ? 'win' : 'partial');
      const won = outcome === 'win';
      const isPartial = outcome === 'partial';
      const outcomeReason =
        outcome === 'loss'
          ? (savedResult && savedResult.outcomeReason) || (lives > 0 ? 'give_up' : 'out_of_lives')
          : null;
      const opts = {
        gameId: GAME_ID,
        puzzleNum,
        won,
        isPartial,
        outcome,
        ...(outcomeReason ? { outcomeReason } : {}),
        score,
        maxScore: totalRounds,
        lives,
        initialLives: INITIAL_LIVES,
      };
      if (hasRoundResults) {
        opts.customEmojiGrid = generateEmojiGrid();
      }
      return opts;
    }

    function showEndModal(reopen) {
      const shareOpts = buildShareOpts();
      const { score, lives: livesLeft, outcome, outcomeReason } = shareOpts;
      const isSurrender = outcome === 'loss' && (outcomeReason === 'give_up' || livesLeft > 0);
      const stats = storage.getStats();

      const bestEl = document.getElementById('modal-best');
      if (bestEl) bestEl.textContent = String(stats.bestStreak || 0);
      renderBreakdown('modal-breakdown-list');

      const lossRound = Math.max(1, roundResults.length);
      const msg =
        outcome === 'win'
          ? tr(
              'mol_win_msg',
              `You conquered the ${totalRounds}-round chain with ${livesLeft} lives left!`,
              { total: totalRounds, lives: livesLeft }
            )
          : outcome === 'partial'
            ? tr(
                'mol_partial_msg',
                `You completed all ${totalRounds} rounds with ${score}/${totalRounds} right!`,
                { total: totalRounds, score }
              )
            : isSurrender
              ? roundResults.length === 0
                ? tr(
                    'mol_surrender_zero_msg',
                    `You gave up before making a guess. Final score: 0/${totalRounds}.`,
                    { total: totalRounds }
                  )
                : tr(
                    'mol_surrender_msg',
                    `You ended the run early. Final score: ${score}/${totalRounds}.`,
                    { score, total: totalRounds }
                  )
              : tr(
                  'mol_loss_msg',
                  `Out of lives on Round ${lossRound}! Final score: ${score}/${totalRounds}.`,
                  { round: lossRound, score, total: totalRounds }
                );

      // prettier-ignore
      const backInTimeLinks = FootyUI.buildBackInTimeLinks(GAME_ID, maxBackDays, storage, puzzleNum);

      modal.show({
        ...shareOpts,
        title:
          outcome === 'win'
            ? tr('outcome_perfect_title', 'MASTERMIND!')
            : outcome === 'partial'
              ? tr('outcome_partial_title', 'GRITTY FINISH!')
              : isSurrender
                ? tr('mol_surrender_title', 'GAVE UP')
                : tr('outcome_loss_title', 'GAME OVER'),
        message: msg,
        streak: stats.streak || 0,
        isBackInTime,
        dayOffset,
        maxBackDays,
        backInTimeLinks,
        skipConfetti: reopen,
        isRestore: Boolean(reopen),
        guessHistory,
      });
    }

    function triggerShare() {
      FootyUI.share({ ...buildShareOpts(), shareSurface: 'inline_summary' });
    }
  }
);
