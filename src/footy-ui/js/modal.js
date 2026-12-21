// End-game modal (win / partial / loss) & post-game reopen bar
import {
  $id,
  $el,
  isSpanishLocale,
  _tKey,
  fetchGiphyGif,
  escapeStatsHtml,
  faIconSvg,
  ICON_CHECK_CIRCLE,
  ICON_LEADERBOARD,
  ICON_LINK,
  ICON_SHARE,
  ICON_CHAT,
  ICON_ARROW_FORWARD,
  ICON_ARROW_BACK,
  ICON_HOME,
  ICON_HISTORY,
  ICON_SPORTS_SOCCER,
  buildEmojiGrid,
  remapEmojiGrid,
} from './core.js';
import { runtimeState } from './state.js';
import { FootyAnnouncer, FootyDialog } from './accessibility.js';
import { GAMES_REGISTRY } from './registry.js';
import { FootyStorage } from './storage.js';
import { getActiveGameMetadata, detachGameStartListeners, trackEvent } from './analytics.js';
import { FootyDailyProgress } from './daily-progress.js';

// ────────────────────────────────────────────────────────
// 3. FootyModal — End-game modal (success / failure)
// ────────────────────────────────────────────────────────
/**
 * @param {object} cfg
 * @param {string}   cfg.modalId        — Wrapper div ID (default "result-modal")
 * @param {string}   cfg.iconId         — material icon element ID
 * @param {string}   cfg.titleId        — h3 element ID
 * @param {string}   cfg.messageId      — p element ID
 * @param {string}   cfg.scoreId        — score span ID
 * @param {string}   cfg.streakId       — streak span ID
 * @param {string}   [cfg.extraInfoId]  — optional extra element (e.g. player name)
 * @param {string}   [cfg.backInTimeContainerId] — container for back-in-time links
 * @param {Function} [cfg.onSecondaryClose] — optional callback invoked after hide() when #modal-close-btn2 is clicked
 * @param {boolean}  [cfg.closeOnBackdrop]  — optional flag to hide modal when clicking the backdrop element
 */
export function FootyModal(cfg) {
  const modal = $id(cfg.modalId || 'result-modal');
  let hasTrackedGameEnd = false;
  let hasTrackedChallengeEnd = false;
  let stopDailyCountdown = null;

  function clearDailyCountdown() {
    if (typeof stopDailyCountdown === 'function') {
      try {
        stopDailyCountdown();
      } catch (_) {}
      stopDailyCountdown = null;
    }
  }

  function isElementVisible(el) {
    for (let cur = el; cur && cur.nodeType !== 9; cur = cur.parentElement || cur.parentNode) {
      if (
        cur.classList?.contains('hidden') ||
        cur.style?.display === 'none' ||
        cur.hasAttribute?.('hidden')
      )
        return false;
      if (typeof window !== 'undefined' && cur.nodeType === 1 && window.getComputedStyle) {
        try {
          const cs = window.getComputedStyle(cur);
          if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false;
        } catch (_) {}
      }
    }
    return Boolean(el);
  }

  function hidePostGameControls() {
    ['give-up-btn', 'add-life-btn'].forEach((id) => {
      const btn = $id(id);
      if (!btn) return;
      btn.classList?.add?.('hidden');
      if (btn.style) btn.style.display = 'none';
    });
  }

  const hasVisibleTemplateReopenButton = () => isElementVisible($id('reopen-modal-btn'));

  const self = this;

  function ensurePostGameBar() {
    const existingBar = $id('fa-post-game-bar');
    if (hasVisibleTemplateReopenButton()) {
      if (existingBar && typeof existingBar.remove === 'function') {
        existingBar.remove();
      }
      return;
    }

    const livesBar = $id('fa-lives-bar');
    if (
      !livesBar ||
      !livesBar.parentNode ||
      typeof livesBar.parentNode.insertBefore !== 'function'
    ) {
      return;
    }

    const isEs = isSpanishLocale();
    const statusText = _tKey('post_game_completed', isEs ? 'Juego Completado' : 'Game Completed');
    const reopenText = _tKey(
      'view_results_share',
      isEs ? 'Ver Resultados y Compartir' : 'View Results & Share'
    );

    let bar = existingBar;
    if (!bar) {
      bar = $el('div');
      bar.id = 'fa-post-game-bar';
      bar.setAttribute('role', 'region');
      bar.setAttribute('aria-label', statusText);
      livesBar.parentNode.insertBefore(bar, livesBar.nextSibling || null);
    } else {
      bar.classList?.remove('hidden');
      if (bar.style && bar.style.display === 'none') {
        bar.style.display = '';
      }
      bar.setAttribute('aria-label', statusText);
    }

    bar.innerHTML = `
              <div class="fa-post-game-status-wrap">
                  ${faIconSvg(ICON_CHECK_CIRCLE, 18, 'fa-post-game-icon shrink-0')}
                  <span class="fa-post-game-status">${statusText}</span>
              </div>
              <button id="fa-reopen-modal-btn" type="button">
                  ${faIconSvg(ICON_LEADERBOARD, 16, 'fa-post-game-btn-icon shrink-0')}
                  <span>${reopenText}</span>
              </button>
          `;

    const reopenBtn = $id('fa-reopen-modal-btn') || bar.querySelector?.('#fa-reopen-modal-btn');
    if (reopenBtn) {
      reopenBtn.onclick = () => {
        const reopenOpts = Object.assign({}, runtimeState.lastEndGameOpts || {}, {
          isRestore: true,
        });
        self.show(reopenOpts);
      };
    }
  }

  function ensureModalCloseLabel() {
    if (!modal || typeof modal.querySelector !== 'function') return;
    const closeBtn = modal.querySelector('#modal-close-btn');
    if (!closeBtn || typeof closeBtn.setAttribute !== 'function') return;
    const isEs = isSpanishLocale();
    const localizedLabel = isEs ? 'Cerrar ventana' : 'Close modal';
    const currentLabel =
      typeof closeBtn.getAttribute === 'function' ? closeBtn.getAttribute('aria-label') : null;
    if (!currentLabel || (isEs && currentLabel === 'Close modal')) {
      closeBtn.setAttribute('aria-label', localizedLabel);
    }
  }

  this.resetTracking = () => {
    hasTrackedGameEnd = false;
    hasTrackedChallengeEnd = false;
  };

  this.hide = () => {
    clearDailyCountdown();
    modal?.classList.add('hidden');
    if (modal) {
      FootyDialog.close(modal);
    }
  };

  ensureModalCloseLabel();

  if (modal && !modal._faDialogCloseBound && typeof modal.querySelector === 'function') {
    modal._faDialogCloseBound = true;
    ['#modal-close-btn', '#modal-close-btn2'].forEach((sel) => {
      modal.querySelector(sel)?.addEventListener?.('click', () => {
        if (FootyDialog.isOpen(modal)) {
          this.hide();
          if (sel === '#modal-close-btn2') cfg.onSecondaryClose?.();
        }
      });
    });
    if (cfg.closeOnBackdrop) {
      modal.addEventListener?.('click', (e) => {
        if (e.target === modal && FootyDialog.isOpen(modal)) this.hide();
      });
    }
  }

  function buildGiphyQuery(opts) {
    const isPartial = opts.outcome === 'partial' || opts.isPartial;
    const targetName = (opts.targetName || '').trim();
    const playerName = (opts.playerName || opts.extraText || '').trim();
    if (isPartial) {
      return (
        opts.partialQuery ||
        opts.query ||
        (playerName || targetName
          ? `${playerName || targetName} football respect`
          : 'football applause')
      );
    }
    if (!opts.won) return 'soccer fail';
    if (opts.query) return opts.query;

    const type = opts.targetType || opts.mode || '';
    const natMap = typeof FootyI18n !== 'undefined' && FootyI18n.NATIONALITIES_ES;
    const isNationalTeam =
      type === 'nationality' ||
      type === 'national_team' ||
      (targetName &&
        natMap &&
        Object.keys(natMap).some((team) => team.toLowerCase() === targetName.toLowerCase()));

    if (isNationalTeam) return `${targetName} football team`;
    return playerName || targetName || 'soccer celebration';
  }

  this.show = (opts) => {
    opts = opts || {};
    const isEs = isSpanishLocale();
    const lang = isEs ? 'es' : 'en';
    const outcome = opts.outcome || (opts.won ? 'win' : opts.isPartial ? 'partial' : 'loss');
    const isWin = outcome === 'win';
    const isPartial = outcome === 'partial';

    // Track game completion only when the game actively ends (not on page restore or modal re-open)
    const isRestore = Boolean(opts.isRestore || opts.restore || opts.track === false);
    if (isRestore) {
      hasTrackedGameEnd = true;
      runtimeState.hasRestoredCompletedPuzzle = true;
      detachGameStartListeners();
    }
    const meta = getActiveGameMetadata();
    const activeGameId = opts.gameId || meta.gameId || '';
    if (!isRestore && !hasTrackedGameEnd) {
      hasTrackedGameEnd = true;
      let storageStats = null;
      try {
        if (activeGameId && activeGameId !== 'lobby') {
          storageStats = new FootyStorage(activeGameId).getStats();
        }
      } catch (_) {}
      let totalPlayed = 0;
      let activeCounted = false;
      if (Array.isArray(GAMES_REGISTRY)) {
        for (const g of GAMES_REGISTRY) {
          if (!g || g.status === 'coming_soon') continue;
          try {
            const isActive = g.id === activeGameId;
            const st = isActive && storageStats ? storageStats : new FootyStorage(g.id).getStats();
            totalPlayed += Number(st?.played) || 0;
            if (isActive) activeCounted = true;
          } catch (_) {}
        }
      }
      if (!activeCounted && storageStats) totalPlayed += Number(storageStats.played) || 0;
      let dailyCompleted;
      try {
        const snap = FootyDailyProgress.getSnapshot({
          excludeGameId: activeGameId,
          context: 'game',
          lang,
        });
        if (typeof snap?.completed === 'number') dailyCompleted = snap.completed;
      } catch (_) {}
      const streakValue =
        opts.streak !== undefined && opts.streak !== null && opts.streak !== ''
          ? Number(opts.streak)
          : storageStats && typeof storageStats.streak === 'number'
            ? storageStats.streak
            : 0;
      const isReturningPlayer = totalPlayed > 1;
      trackEvent('game_end', {
        won: opts.won,
        outcome: outcome,
        score: opts.score,
        maxScore: opts.maxScore,
        lives: opts.lives,
        streak: streakValue,
        daily_completed: dailyCompleted,
        is_returning_player: isReturningPlayer,
        extraDetails: opts.title,
      });
    }

    // opts: { won, outcome, isPartial, score, maxScore, streak, extraText, shareText, backInTimeLinks, playerName, targetName, targetType }
    const iconEl = $id(cfg.iconId || 'modal-icon');
    const titleEl = $id(cfg.titleId || 'modal-title');
    const msgEl = $id(cfg.messageId || 'modal-message');
    const scoreEl =
      cfg.scoreId !== undefined && cfg.scoreId !== null
        ? cfg.scoreId
          ? $id(cfg.scoreId)
          : null
        : $id('modal-score');
    const streakEl = $id(cfg.streakId || 'modal-streak');
    const modalCard = modal
      ? modal.querySelector('.fa-modal-card') || modal.firstElementChild
      : null;

    modalCard?.classList[isPartial ? 'add' : 'remove']('is-partial');
    const toneCls = isWin ? 'text-accent' : isPartial ? 'text-amber-400' : 'text-error';

    if (iconEl) {
      iconEl.setAttribute('aria-hidden', 'true');
      if (isWin) {
        iconEl.textContent = 'emoji_events';
      } else if (isPartial) {
        iconEl.textContent = 'military_tech';
      } else {
        iconEl.textContent = 'dangerous';
      }
      iconEl.className = `material-symbols-outlined text-6xl ${toneCls}`;
    }
    const defaultTitle = isWin
      ? _tKey('outcome_win_title', 'COMPLETED!')
      : isPartial
        ? _tKey('outcome_partial_title', 'GRITTY FINISH!')
        : _tKey('outcome_loss_title', 'GAME OVER');
    const resolvedTitle = opts.title || defaultTitle;
    const defaultMsg = isWin
      ? ''
      : isPartial
        ? _tKey('outcome_partial_default_msg', `${opts.score}/${opts.maxScore}`, {
            score: opts.score,
            maxScore: opts.maxScore,
          })
        : _tKey('outcome_loss_default_msg', '');
    const resolvedMsg = opts.message || defaultMsg;

    if (titleEl) {
      titleEl.textContent = resolvedTitle;
      titleEl.className = `font-headline text-3xl sm:text-4xl uppercase italic tracking-wide ${toneCls}`;
    }
    if (msgEl) {
      msgEl.textContent = resolvedMsg;
    }
    if (scoreEl) {
      scoreEl.textContent = `${opts.score}/${opts.maxScore}`;
      scoreEl.className = `font-headline text-2xl sm:text-3xl ${isPartial ? 'text-amber-400' : isWin ? 'text-correct' : 'text-on-surface-variant'}`;
    }
    if (streakEl) streakEl.textContent = opts.streak;

    if (cfg.extraInfoId && opts.extraText) {
      const el = $id(cfg.extraInfoId);
      if (el) el.textContent = opts.extraText;
    }

    // Rarity Score Row (open-answer modes only)
    let rarityRow = $id('modal-rarity-row');
    if (Number.isFinite(opts.rarityScore) && modalCard) {
      const mk = (tag, cls, txt, id, parent) => {
        const n = $el(tag);
        if (id) n.id = id;
        if (cls) n.className = cls;
        if (txt != null) n.textContent = txt;
        parent?.appendChild(n);
        return n;
      };
      if (!rarityRow) {
        rarityRow = mk(
          'div',
          'w-full bg-black/30 border border-white/10 rounded-2xl px-3.5 py-2.5 text-left space-y-1',
          null,
          'modal-rarity-row'
        );
        const statsBox = scoreEl?.parentElement?.parentElement;
        modalCard.insertBefore(
          rarityRow,
          statsBox?.parentElement === modalCard ? statsBox.nextSibling : null
        );
      }
      rarityRow.classList.remove('hidden');
      const tierText = opts.rarityTier || (opts.rarityTierKey ? _tKey(opts.rarityTierKey, '') : '');
      const tierIcon =
        { un: '🦄', de: '💎', cu: '🎯', cr: '⭐', ho: '🏟️' }[
          (opts.rarityTierKey || '').slice(12, 14)
        ] || '💎';
      rarityRow.title = _tKey(
        'rarity_tooltip',
        'Lower is rarer (1–99 per pick, +100 per missed slot)'
      );
      rarityRow.textContent = '';

      const topLine = mk(
        'div',
        'flex items-center justify-between gap-2 flex-wrap',
        null,
        null,
        rarityRow
      );
      const labelWrap = mk('div', 'flex items-center gap-2', null, null, topLine);
      mk(
        'span',
        'text-[10px] sm:text-xs font-mono uppercase tracking-widest text-on-surface-variant',
        _tKey('rarity_score', 'Rarity Score'),
        null,
        labelWrap
      );
      mk(
        'span',
        'font-headline text-xl sm:text-2xl text-accent leading-none',
        `${Math.round(opts.rarityScore)}`,
        'modal-rarity-score',
        labelWrap
      );
      if (tierText) {
        mk(
          'span',
          'fa-rarity-badge font-mono',
          `${tierIcon} ${tierText}`,
          'modal-rarity-tier',
          topLine
        );
      }

      if (opts.rarestPick?.name) {
        const pickLine = mk(
          'div',
          'text-[11px] font-mono text-on-surface-variant flex items-center justify-between gap-2 flex-wrap',
          null,
          'modal-rarest-pick',
          rarityRow
        );
        mk('span', '', `${_tKey('rarity_rarest_pick', 'Rarest Pick')}:`, null, pickLine);
        mk(
          'span',
          'text-white font-semibold',
          `${opts.rarestPick.name} (${opts.rarestPick.weight})`,
          null,
          pickLine
        );
      }
    } else rarityRow?.classList?.add('hidden');

    // Giphy GIF integration
    let gifContainer = $id(cfg.gifContainerId || 'modal-gif-container');
    let gifEl = $id(cfg.gifId || 'modal-gif');

    if (!gifContainer && modal && modalCard) {
      gifContainer = $el('div');
      gifContainer.id = cfg.gifContainerId || 'modal-gif-container';
      gifContainer.className =
        'w-full rounded-2xl overflow-hidden bg-black/60 border border-white/10 flex items-center justify-center relative my-2 sm:my-3';
      gifEl = $el('img');
      gifEl.id = cfg.gifId || 'modal-gif';
      gifEl.className = 'max-w-full rounded-xl';
      gifContainer.appendChild(gifEl);

      const msgElParent = msgEl?.parentElement || titleEl?.parentElement;
      if (msgElParent && msgElParent.nextSibling) {
        modalCard.insertBefore(gifContainer, msgElParent.nextSibling);
      } else {
        modalCard.appendChild(gifContainer);
      }
    }

    if (gifContainer && gifEl) {
      if (gifEl.getAttribute?.('alt') == null) {
        gifEl.alt = '';
        gifEl.setAttribute?.('alt', '');
      }
      gifContainer.classList.add('hidden');
      gifEl.src = '';
      // Ensure responsive non-crop classes if HTML already had fixed object-cover
      gifContainer.classList.remove('max-h-36');
      gifContainer.classList.add('max-h-48', 'sm:max-h-56');
      gifEl.classList.remove('object-cover', 'h-36', 'sm:h-44');
      gifEl.classList.add(
        'object-contain',
        'w-auto',
        'h-auto',
        'mx-auto',
        'max-h-48',
        'sm:max-h-56'
      );

      const query = buildGiphyQuery(opts);
      const showGif = (url) => {
        if (url) {
          gifEl.src = url;
          gifContainer.classList.remove('hidden');
        }
      };

      fetchGiphyGif(query, (gifUrl) => {
        if (gifUrl) {
          showGif(gifUrl);
        } else if (isPartial && query !== 'football applause') {
          fetchGiphyGif('football applause', showGif);
        } else if (opts.won && query !== 'soccer celebration') {
          // Fallback search if specific GIF not found
          fetchGiphyGif('soccer celebration', showGif);
        }
      });
    }

    // Results Emoji Preview Container
    let emojiPreviewEl = $id('modal-emoji-preview');
    const emojiGrid = opts.customEmojiGrid
      ? remapEmojiGrid(opts.customEmojiGrid)
      : buildEmojiGrid(opts.score, opts.maxScore, opts.won, isPartial);
    const bitWrapper = $id('bit-wrapper');

    // Reset any prior manual copy box when opening modal fresh
    const existingManualCopyBox = $id('fa-manual-copy-box');
    if (existingManualCopyBox && existingManualCopyBox.classList) {
      existingManualCopyBox.classList.add('hidden');
    }

    if (!emojiPreviewEl && modal) {
      emojiPreviewEl = $el('div');
      emojiPreviewEl.id = 'modal-emoji-preview';
      emojiPreviewEl.className =
        'w-full py-2.5 px-3 bg-black/40 border border-white/10 rounded-xl my-2 text-center font-mono text-sm sm:text-base tracking-widest leading-normal text-white select-all cursor-pointer hover:border-accent/40 transition-all';

      if (bitWrapper && bitWrapper.parentElement === modalCard) {
        modalCard.insertBefore(emojiPreviewEl, bitWrapper);
      } else {
        const actionGroup =
          modal.querySelector('#modal-share-btn')?.parentElement ||
          modal.querySelector('.flex.gap-3.pt-1');
        if (actionGroup) {
          modalCard.insertBefore(emojiPreviewEl, actionGroup);
        } else {
          modalCard.appendChild(emojiPreviewEl);
        }
      }
    }

    const currentPath =
      typeof window !== 'undefined' && window.location && window.location.pathname
        ? window.location.pathname
        : '';
    const isArchivePath = /_(?:p|d)\d+\.html$/i.test(currentPath);
    const leagueApi = typeof window !== 'undefined' ? window.FootyLeagueMode : null;
    const activeLeague =
      !isArchivePath &&
      leagueApi?.active &&
      (!activeGameId || !leagueApi.active.gameId || leagueApi.active.gameId === activeGameId)
        ? leagueApi.active
        : null;

    const resolvedPuzzleNum =
      typeof opts.puzzleNum === 'number' && opts.puzzleNum > 0 ? opts.puzzleNum : meta.puzzleNum;
    if (emojiPreviewEl) {
      const safeLeagueName = activeLeague?.leagueName
        ? escapeStatsHtml(String(activeLeague.leagueName).trim())
        : '';
      const cardLabel =
        resolvedPuzzleNum > 0
          ? safeLeagueName
            ? _tKey(
                'share_card_league_permalink',
                isEs
                  ? `${safeLeagueName} · #${resolvedPuzzleNum} ENLACE`
                  : `${safeLeagueName} · #${resolvedPuzzleNum} PERMALINK`,
                { league: safeLeagueName, num: resolvedPuzzleNum },
                lang
              )
            : _tKey(
                'share_card_permalink',
                isEs
                  ? `TU TARJETA · #${resolvedPuzzleNum} ENLACE`
                  : `YOUR SHARE CARD · #${resolvedPuzzleNum} PERMALINK`,
                { num: resolvedPuzzleNum },
                lang
              )
          : isEs
            ? 'Tu Tarjeta para Compartir'
            : 'Your Share Card';
      const linkGlyph =
        resolvedPuzzleNum > 0
          ? ` ${faIconSvg(ICON_LINK, 13, 'inline-block align-middle opacity-75')}`
          : '';
      emojiPreviewEl.innerHTML = `<div class="text-[10px] uppercase font-mono tracking-widest text-on-surface-variant mb-1 flex items-center justify-center gap-1"><span>${cardLabel}</span>${linkGlyph}</div><div class="whitespace-pre-line font-medium">${emojiGrid}</div>`;
      emojiPreviewEl.title = isEs ? 'Clic para compartir resultado' : 'Click to share result';
      emojiPreviewEl.onclick = () =>
        window.FootyUI?.share?.({ ...opts, shareSurface: 'result_modal_emoji_preview' });
    }

    // Share Action Row: SHARE | COPY | WHATSAPP positioned directly below #modal-emoji-preview and above #bit-wrapper
    const shareBtn = $id('modal-share-btn');
    let copyBtn = $id('modal-copy-btn');
    let waBtn = $id('modal-whatsapp-btn');
    const shareActionRow = shareBtn?.parentElement;

    if (shareActionRow) {
      const shareLabel = _tKey('share', isEs ? 'COMPARTIR' : 'SHARE', {}, lang).toUpperCase();
      const copyLabel = _tKey('copy_btn', isEs ? 'COPIAR' : 'COPY', {}, lang);
      const copyHtml = `${faIconSvg('M9 9h13v13H9zM5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1', 15)} <span>${copyLabel}</span>`;

      if (shareBtn) {
        shareBtn.innerHTML = `${faIconSvg(ICON_SHARE, 15)} <span>${shareLabel}</span>`;
      }

      if (!copyBtn) {
        copyBtn = $el('button');
        copyBtn.id = 'modal-copy-btn';
        copyBtn.type = 'button';
        copyBtn.className =
          'py-2.5 px-3 bg-[#1c2026] border border-white/10 text-white font-headline text-xs uppercase rounded-xl hover:bg-[#252a32] active:scale-95 transition-all flex items-center justify-center gap-1.5';
        shareActionRow.insertBefore(copyBtn, shareBtn.nextSibling || null);
      }
      copyBtn.innerHTML = copyHtml;

      if (!waBtn) {
        waBtn = $el('button');
        waBtn.id = 'modal-whatsapp-btn';
        waBtn.type = 'button';
        waBtn.className =
          'py-2.5 px-3 bg-[#1ce876] text-black font-headline text-xs sm:text-sm uppercase italic rounded-xl hover:brightness-110 active:scale-95 transition-all flex items-center justify-center gap-1.5';
        waBtn.innerHTML = `${faIconSvg(ICON_CHAT, 15)} <span>WHATSAPP</span>`;
        shareActionRow.insertBefore(waBtn, copyBtn.nextSibling || null);
      }

      // Keep #modal-close-btn2 cleanly separated below #bit-wrapper so share actions stay a 3-button row
      const closeBtn2 = $id('modal-close-btn2');
      if (closeBtn2?.parentElement === shareActionRow && modalCard?.appendChild) {
        let closeRow = $id('fa-modal-close-row');
        if (!closeRow) {
          closeRow = $el('div');
          closeRow.id = 'fa-modal-close-row';
          closeRow.className = 'fa-modal-close-row';
          modalCard.appendChild(closeRow);
        }
        closeRow.appendChild?.(closeBtn2);
      }

      shareActionRow.classList?.remove('fa-modal-secondary-actions');
      shareActionRow.classList?.add('fa-modal-share-actions');

      // Position share action row directly below #modal-emoji-preview and above #bit-wrapper
      if (modalCard?.insertBefore && shareActionRow.parentElement === modalCard) {
        if (bitWrapper?.parentElement === modalCard) {
          modalCard.insertBefore(shareActionRow, bitWrapper);
        } else if (emojiPreviewEl?.parentElement === modalCard) {
          modalCard.insertBefore(shareActionRow, emojiPreviewEl.nextSibling || null);
        }
      }

      // Optional Display Name input stored in localStorage for outgoing challenge links
      if (modalCard && typeof document.createElement === 'function') {
        let nameWrap = $id('fa-challenge-name-wrap');
        if (!nameWrap) {
          nameWrap = $el('div');
          nameWrap.id = 'fa-challenge-name-wrap';
          nameWrap.className = 'fa-challenge-name-wrap';
        }
        const nameLabel = _tKey('challenge_name_label', isEs ? 'Tu nombre' : 'Your name', {}, lang);
        const namePlaceholder = _tKey(
          'challenge_name_placeholder',
          isEs ? 'Opcional (máx. 16)' : 'Optional (max 16)',
          {},
          lang
        );
        nameWrap.innerHTML =
          `<label for="fa-challenge-name-input" class="fa-challenge-name-label">${escapeStatsHtml(nameLabel)}</label>` +
          `<input id="fa-challenge-name-input" type="text" maxlength="16" autocomplete="nickname" placeholder="${escapeStatsHtml(namePlaceholder)}" />`;
        if (modalCard.insertBefore && shareActionRow.parentElement === modalCard) {
          modalCard.insertBefore(nameWrap, shareActionRow);
        } else if (!nameWrap.parentElement) {
          modalCard.appendChild?.(nameWrap);
        }
        const nameInput =
          $id('fa-challenge-name-input') || nameWrap.querySelector?.('#fa-challenge-name-input');
        if (nameInput) {
          const syncApi = window.FootyUI?._challengeApi;
          if (syncApi) {
            nameInput.value = syncApi.getChallengeName();
          } else {
            try {
              nameInput.value = (localStorage.getItem('fa_challenge_name') || '').slice(0, 16);
            } catch (_) {
              nameInput.value = '';
            }
          }
          const syncName = () => {
            if (window.FootyUI?._challengeApi) {
              window.FootyUI._challengeApi.setChallengeName(nameInput.value);
            } else {
              window.FootyUI?.setChallengeName?.(nameInput.value);
            }
          };
          nameInput.oninput = syncName;
          nameInput.onchange = syncName;
          nameInput.addEventListener?.('input', syncName);
        }
      }
    }

    // Head-to-Head Challenge Comparison Card (#fa-modal-h2h)
    const renderH2HComparison = (challengeApi) => {
      try {
        const activeChallenge = challengeApi.getActiveChallenge(
          activeGameId,
          resolvedPuzzleNum,
          meta.leagueSlug
        );
        const comparison =
          activeChallenge && opts.score !== undefined
            ? challengeApi.compareChallengeResults(
                {
                  gameId: activeGameId,
                  score: opts.score,
                  maxScore: opts.maxScore,
                  lives: opts.lives,
                  won: Boolean(opts.won),
                  outcome,
                },
                activeChallenge
              )
            : null;

        let h2hEl = $id('fa-modal-h2h');
        if (comparison && modal && modalCard && typeof document.createElement === 'function') {
          const safeFriendName = comparison.challengerName
            ? escapeStatsHtml(comparison.challengerName)
            : '';
          const friendLabel =
            safeFriendName || _tKey('challenge_friend', isEs ? 'Amigo' : 'Friend', {}, lang);
          const youLabel = _tKey('challenge_you', isEs ? 'Tú' : 'You', {}, lang);
          let verdictText;
          if (comparison.verdict === 'win') {
            verdictText = safeFriendName
              ? _tKey(
                  'challenge_h2h_win_named',
                  isEs ? `¡Superaste a ${safeFriendName}!` : `You beat ${safeFriendName}!`,
                  { name: safeFriendName },
                  lang
                )
              : _tKey(
                  'challenge_h2h_win',
                  isEs ? '¡Ganaste el reto!' : 'You won the challenge!',
                  {},
                  lang
                );
          } else if (comparison.verdict === 'tie') {
            verdictText = _tKey('challenge_h2h_tie', isEs ? '¡Empate!' : "It's a tie!", {}, lang);
          } else {
            verdictText = safeFriendName
              ? _tKey(
                  'challenge_h2h_loss_named',
                  isEs ? `¡Gana ${safeFriendName}!` : `${safeFriendName} wins!`,
                  { name: safeFriendName },
                  lang
                )
              : _tKey('challenge_h2h_loss', isEs ? '¡Te superaron!' : 'Challenger wins!', {}, lang);
          }
          const challengeBackLabel = _tKey(
            'challenge_back_btn',
            isEs ? 'Retar de Vuelta' : 'Challenge Back',
            {},
            lang
          );

          if (!h2hEl) {
            h2hEl = $el('div');
            h2hEl.id = 'fa-modal-h2h';
            h2hEl.setAttribute?.('role', 'region');
            if (modalCard.insertBefore) {
              if (emojiPreviewEl?.parentElement === modalCard) {
                modalCard.insertBefore(h2hEl, emojiPreviewEl);
              } else if (shareActionRow?.parentElement === modalCard) {
                modalCard.insertBefore(h2hEl, shareActionRow);
              } else {
                modalCard.appendChild?.(h2hEl);
              }
            }
          }
          h2hEl.className = `is-${comparison.verdict}`;
          h2hEl.setAttribute?.('data-verdict', comparison.verdict);
          h2hEl.setAttribute?.('aria-label', verdictText);
          h2hEl.innerHTML =
            `<div class="fa-h2h-verdict">${verdictText}</div>` +
            `<div class="fa-h2h-grid">` +
            `<div class="fa-h2h-col"><div class="fa-h2h-label">${escapeStatsHtml(youLabel)}</div><div class="fa-h2h-score">${comparison.playerScore}/${comparison.maxScore}</div><div class="fa-h2h-lives">❤️ ${comparison.playerLives}</div></div>` +
            `<div class="fa-h2h-vs">VS</div>` +
            `<div class="fa-h2h-col"><div class="fa-h2h-label">${friendLabel}</div><div class="fa-h2h-score">${comparison.challengerScore}/${comparison.maxScore}</div><div class="fa-h2h-lives">❤️ ${comparison.challengerLives}</div></div>` +
            `</div>` +
            `<button id="fa-challenge-back-btn" type="button">${faIconSvg(ICON_SHARE, 16)}<span>${escapeStatsHtml(challengeBackLabel)}</span></button>`;

          const challengeBackBtn =
            $id('fa-challenge-back-btn') || h2hEl.querySelector?.('#fa-challenge-back-btn');
          if (challengeBackBtn) {
            challengeBackBtn.onclick = (e) => {
              e?.preventDefault?.();
              window.FootyUI?.share?.(
                Object.assign({}, opts, { shareSurface: 'result_modal_challenge_back' })
              );
            };
          }

          if (!isRestore && !hasTrackedChallengeEnd) {
            hasTrackedChallengeEnd = true;
            trackEvent('challenge_completed', {
              gameId: activeGameId,
              puzzleNum: resolvedPuzzleNum,
              score: opts.score,
              maxScore: opts.maxScore,
              lives: opts.lives,
              won: opts.won,
              outcome,
              challenge_result: comparison.verdict,
            });
          }
        } else if (h2hEl) {
          h2hEl.classList?.add('hidden');
        }
      } catch (_) {}
    };

    if (window.FootyUI?._challengeApi) {
      renderH2HComparison(window.FootyUI._challengeApi);
    } else if (runtimeState.activeChallenge) {
      window.FootyUI?._loadChallenge?.()
        .then(renderH2HComparison)
        .catch(() => {});
    } else {
      const h2hEl = $id('fa-modal-h2h');
      if (h2hEl) h2hEl.classList?.add('hidden');
    }

    if (waBtn) {
      waBtn.onclick = (e) => {
        e.preventDefault();
        window.FootyUI?.shareWhatsApp?.({ ...opts, shareSurface: 'result_modal_whatsapp_btn' });
      };
    }
    if (copyBtn) {
      copyBtn.onclick = (e) => {
        e.preventDefault();
        window.FootyUI?.share?.({
          ...opts,
          forceClipboard: true,
          shareSurface: 'result_modal_copy_btn',
        });
      };
    }
    if (shareBtn) {
      shareBtn.onclick = (e) => {
        e.preventDefault();
        window.FootyUI?.share?.({ ...opts, shareSurface: 'result_modal_share_btn' });
      };
    }

    // Daily Progress Bar + Primary Next-Game CTA (or League Pack Progress + Next League Puzzle CTA)
    try {
      clearDailyCountdown();
      if (modal && modalCard && typeof document.createElement === 'function') {
        const t = (k, p, fb) =>
          _tKey(k, typeof p === 'string' ? p : fb || k, p && typeof p === 'object' ? p : {}, lang);

        const closeRowEl = $id('fa-modal-close-row');

        // 1) Progress Bar container
        let progressEl = $id('fa-modal-daily-progress');
        if (!progressEl) {
          progressEl = $el('div');
          progressEl.id = 'fa-modal-daily-progress';
          progressEl.className = 'fa-modal-daily-progress';
          if (modalCard.insertBefore) {
            if (emojiPreviewEl?.parentElement === modalCard) {
              modalCard.insertBefore(progressEl, emojiPreviewEl);
            } else if (shareActionRow?.parentElement === modalCard) {
              modalCard.insertBefore(progressEl, shareActionRow);
            } else {
              modalCard.appendChild?.(progressEl);
            }
          }
        }

        // 2) Primary CTA container placed after #bit-wrapper and before close row
        let ctaWrap = $id('fa-modal-next-game-wrap');
        if (!ctaWrap) {
          ctaWrap = $el('div');
          ctaWrap.id = 'fa-modal-next-game-wrap';
          ctaWrap.className = 'fa-modal-next-cta-wrap';
          if (modalCard.insertBefore && closeRowEl?.parentElement === modalCard) {
            modalCard.insertBefore(ctaWrap, closeRowEl);
          } else {
            modalCard.appendChild?.(ctaWrap);
          }
        }

        const renderBar = (label, rightHtml, ariaLabel, max, val, pct) =>
          `<div class="fa-modal-daily-progress-header"><span class="fa-modal-daily-progress-count">${label}</span>` +
          `<span class="fa-modal-daily-progress-reset">${rightHtml}</span></div>` +
          `<div class="fa-modal-daily-progress-track"><div class="fa-modal-daily-progress-fill" role="progressbar" aria-label="${ariaLabel}" aria-valuemin="0" aria-valuemax="${max}" aria-valuenow="${val}" style="width: ${pct}%;"></div></div>`;
        const renderCta = (id, href, attr, title, pill) =>
          `<a id="${id}" href="${href}" class="fa-modal-next-cta" ${attr}><span class="fa-modal-next-cta-title">${title}</span><span class="fa-modal-next-cta-pill"><span>${pill}</span>${faIconSvg(ICON_ARROW_FORWARD, 15, 'fa-modal-next-cta-arrow shrink-0')}</span></a>`;

        if (activeLeague) {
          const slug = activeLeague.slug || '';
          const rawLeagueName = String(activeLeague.leagueName || slug).trim();
          const leagueName = escapeStatsHtml(rawLeagueName);
          const p =
            (typeof activeLeague.getPackProgress === 'function'
              ? activeLeague.getPackProgress()
              : leagueApi?.getPackProgress?.(activeGameId)) || {};
          const total = Math.max(1, +(p.total || activeLeague.total) || 1);
          const solved = Math.min(
            total,
            Math.max(
              0,
              typeof p.solved === 'number'
                ? p.solved
                : Object.keys(new FootyStorage(activeGameId).getStats().history || {}).filter(
                    (k) => !k.startsWith('bit_')
                  ).length
            )
          );
          const remaining = Math.max(0, total - solved);
          const isPackComplete = Boolean(p.allCompleted) || remaining === 0;
          const progressText = isPackComplete
            ? t(
                'league_pack_complete',
                { league: leagueName, completed: solved, total },
                isEs ? `${leagueName} · PACK COMPLETADO` : `${leagueName} · PACK COMPLETE`
              )
            : t(
                'league_pack_progress_played',
                { league: leagueName, completed: solved, total },
                isEs
                  ? `${leagueName} · ${solved} / ${total} JUGADOS`
                  : `${leagueName} · ${solved} / ${total} PLAYED`
              );
          const progressRightLabel = isPackComplete
            ? `${solved} / ${total}`
            : t('league_pack_progress_label', isEs ? 'PROGRESO DEL PACK' : 'PACK PROGRESS');

          progressEl.setAttribute?.('data-league', slug);
          progressEl.innerHTML = renderBar(
            progressText,
            progressRightLabel,
            progressText,
            total,
            solved,
            Math.round((solved / total) * 100)
          );

          const hubUrl = escapeStatsHtml(activeLeague.hubUrl || (isEs ? '/es/' : '/'));
          const dailyUrl = escapeStatsHtml(
            activeLeague.dailyUrl || (activeGameId ? `${activeGameId}.html` : isEs ? '/es/' : '/')
          );
          const hubLabel = t(
            'league_back_to_hub',
            { league: leagueName },
            isEs ? `VOLVER AL HUB DE ${leagueName}` : `BACK TO ${leagueName} HUB`
          );
          const dailyLabel = t(
            'league_play_daily_puzzle',
            isEs ? 'JUGAR RETO DIARIO' : 'PLAY DAILY PUZZLE'
          );
          const leagueAttr = `data-league="${escapeStatsHtml(slug)}"`;
          const nextHref =
            p.nextHref !== undefined
              ? p.nextHref
              : activeLeague.nextHref !== undefined
                ? activeLeague.nextHref
                : remaining && activeGameId && slug && activeLeague.index + 1 < total
                  ? `${activeGameId}.html?league=${encodeURIComponent(slug)}&p=${activeLeague.index + 2}`
                  : null;
          const hrefPageMatch =
            typeof nextHref === 'string' ? nextHref.match(/[?&]p=(\d+)/i) : null;
          const nextNum =
            typeof p.nextIndex === 'number' && p.nextIndex >= 0
              ? p.nextIndex + 1
              : hrefPageMatch
                ? parseInt(hrefPageMatch[1], 10)
                : typeof activeLeague.nextIndex === 'number' && activeLeague.nextIndex >= 0
                  ? activeLeague.nextIndex + 1
                  : typeof activeLeague.index === 'number' && activeLeague.index + 1 < total
                    ? activeLeague.index + 2
                    : null;

          if (!isPackComplete && remaining && nextHref) {
            const playNextTitle = nextNum
              ? t(
                  'league_play_next',
                  { league: leagueName, num: nextNum },
                  isEs
                    ? `SIGUIENTE: ${leagueName} #${nextNum}`
                    : `PLAY NEXT: ${leagueName} #${nextNum}`
                )
              : t(
                  'play_next_game',
                  { game: leagueName },
                  isEs ? `SIGUIENTE: ${leagueName}` : `PLAY NEXT: ${leagueName}`
                );
            const leftText =
              remaining === 1
                ? t('daily_left_one', isEs ? '1 RESTANTE' : '1 LEFT')
                : t(
                    'daily_left_count',
                    { count: remaining },
                    isEs ? `${remaining} RESTANTES` : `${remaining} LEFT`
                  );

            ctaWrap.innerHTML =
              renderCta(
                'fa-modal-next-league-cta',
                escapeStatsHtml(nextHref),
                leagueAttr,
                playNextTitle,
                leftText
              ) +
              `<a id="fa-modal-league-hub-link" href="${hubUrl}" class="fa-modal-league-hub-link" ${leagueAttr}>${faIconSvg(ICON_ARROW_BACK, 14)}<span>${hubLabel}</span></a>`;

            const nextLeagueCtaEl =
              ctaWrap.querySelector?.('#fa-modal-next-league-cta') ||
              $id('fa-modal-next-league-cta');
            nextLeagueCtaEl?.addEventListener?.('click', () => {
              trackEvent('league_next_puzzle_cta_click', {
                from_game: activeGameId || 'unknown',
                to_game: activeGameId || 'unknown',
                league_id: slug,
                locale: lang,
                extraDetails: `surface: end_modal | next_puzzle: ${nextNum || ''} | pack_completed: ${solved}/${total}`,
              });
            });

            const leagueHubLinkEl =
              ctaWrap.querySelector?.('#fa-modal-league-hub-link') ||
              $id('fa-modal-league-hub-link');
            leagueHubLinkEl?.addEventListener?.('click', () => {
              trackEvent('league_hub_cta_click', {
                from_game: activeGameId || 'unknown',
                to_game: 'leagues',
                league_id: slug,
                locale: lang,
                extraDetails: `surface: end_modal_secondary | pack_completed: ${solved}/${total}`,
              });
            });
          } else {
            ctaWrap.innerHTML =
              renderCta(
                'fa-modal-league-hub-cta',
                hubUrl,
                leagueAttr,
                hubLabel,
                `${solved}/${total}`
              ) +
              `<a id="fa-modal-league-daily-link" href="${dailyUrl}" class="fa-modal-league-hub-link" ${leagueAttr}>${faIconSvg(ICON_SPORTS_SOCCER, 14)}<span>${dailyLabel}</span></a>`;

            const leagueHubCtaEl =
              ctaWrap.querySelector?.('#fa-modal-league-hub-cta') || $id('fa-modal-league-hub-cta');
            leagueHubCtaEl?.addEventListener?.('click', () => {
              trackEvent('league_hub_cta_click', {
                from_game: activeGameId || 'unknown',
                to_game: 'leagues',
                league_id: slug,
                locale: lang,
                extraDetails: `surface: end_modal | pack_completed: ${solved}/${total}`,
              });
            });
          }
        } else {
          const snapshot = FootyDailyProgress.getSnapshot({
            excludeGameId: activeGameId,
            context: 'game',
            lang,
          });

          const playedLabel = snapshot.allCompleted
            ? t(
                'daily_progress_completed',
                { completed: snapshot.completed, total: snapshot.total },
                `${snapshot.completed} / ${snapshot.total} COMPLETED`
              )
            : t(
                'daily_progress_played',
                { completed: snapshot.completed, total: snapshot.total },
                `${snapshot.completed} / ${snapshot.total} PLAYED TODAY`
              );
          const resetLabel = t('daily_reset_in', 'NEXT RESET IN');
          const initialCountdown = FootyDailyProgress.formatUtcCountdown();

          progressEl.innerHTML = renderBar(
            playedLabel,
            `${resetLabel} <span id="fa-modal-reset-timer" class="fa-modal-reset-timer">${initialCountdown}</span>`,
            playedLabel,
            snapshot.total,
            snapshot.completed,
            snapshot.percent
          );

          const timerEl =
            progressEl.querySelector?.('#fa-modal-reset-timer') || $id('fa-modal-reset-timer');
          if (timerEl) {
            stopDailyCountdown = FootyDailyProgress.startUtcCountdown((formatted) => {
              timerEl.textContent = formatted;
            });
          }

          if (!snapshot.allCompleted && snapshot.nextGame) {
            const nextGame = snapshot.nextGame;
            const playNextText = t(
              'play_next_game',
              { game: nextGame.title },
              `PLAY NEXT: ${nextGame.title}`
            );
            const leftText =
              snapshot.remaining === 1
                ? t('daily_left_one', '1 LEFT')
                : t(
                    'daily_left_count',
                    { count: snapshot.remaining },
                    `${snapshot.remaining} LEFT`
                  );

            ctaWrap.innerHTML = renderCta(
              'fa-modal-next-game-cta',
              nextGame.url,
              `data-game-id="${nextGame.id}"`,
              playNextText,
              leftText
            );

            const nextCtaEl =
              ctaWrap.querySelector?.('#fa-modal-next-game-cta') || $id('fa-modal-next-game-cta');
            nextCtaEl?.addEventListener?.('click', () => {
              trackEvent('next_game_cta_click', {
                from_game: activeGameId || 'unknown',
                to_game: nextGame.id,
                daily_completed: snapshot.completed,
                locale: snapshot.locale,
              });
            });
          } else {
            const hubUrl = FootyDailyProgress.resolveHubUrl({ context: 'game', lang });
            const allDoneText = t('daily_all_done_cta', 'ALL DONE — BACK TO HUB');
            ctaWrap.innerHTML = `<a id="fa-modal-all-done-cta" href="${hubUrl}" class="fa-modal-all-done-cta">${faIconSvg(ICON_HOME, 16)}<span>${allDoneText}</span></a>`;

            const allDoneCtaEl =
              ctaWrap.querySelector?.('#fa-modal-all-done-cta') || $id('fa-modal-all-done-cta');
            allDoneCtaEl?.addEventListener?.('click', () => {
              trackEvent('all_done_hub_cta_click', {
                from_game: activeGameId || 'unknown',
                to_game: snapshot.league ? 'leagues' : 'lobby',
                daily_completed: snapshot.completed,
                locale: snapshot.locale,
              });
            });
          }
        }
      }
    } catch (_) {}

    // Back-in-time links
    if (cfg.backInTimeContainerId && opts.backInTimeLinks?.length) {
      const container = $id(cfg.backInTimeContainerId);
      if (container) {
        container.innerHTML = '';
        opts.backInTimeLinks.forEach((link, idx) => {
          const a = $el('a');
          a.href = link.href;
          a.className = 'fa-bit-link';
          a.innerHTML = `${faIconSvg(ICON_HISTORY, 14)}${link.label}`;
          const archiveGameId = link.gameId || opts.gameId || getActiveGameMetadata().gameId;
          const daysAgo =
            typeof link.daysAgo === 'number' && !isNaN(link.daysAgo)
              ? link.daysAgo
              : (() => {
                  const m = String(link.href || '').match(/_d(\d+)\.html/i);
                  return m ? parseInt(m[1], 10) : idx + 1;
                })();
          if (archiveGameId) a.setAttribute?.('data-game-id', archiveGameId);
          a.setAttribute?.('data-days-ago', String(daysAgo));
          a.addEventListener?.('click', () => {
            trackEvent('archive_replay_click', {
              game_id: archiveGameId,
              days_ago: daysAgo,
              extraDetails: 'surface: end_modal',
            });
          });
          container.appendChild(a);
        });
        container.parentElement?.classList.remove('hidden');
      }
    }

    runtimeState.lastEndGameOpts = opts;
    hidePostGameControls();
    ensurePostGameBar();
    ensureModalCloseLabel();
    if (modal) {
      modal.classList.remove('hidden');
      FootyDialog.open(modal, {
        labelledBy: cfg.titleId || 'modal-title',
        onRequestClose: () => this.hide(),
      });
    }

    if (!isRestore) {
      const parts = [resolvedTitle];
      if (opts.score !== undefined && opts.maxScore !== undefined) {
        parts.push(
          _tKey(
            'a11y_modal_score',
            isEs
              ? `Puntuación final ${opts.score} de ${opts.maxScore}.`
              : `Final score ${opts.score} out of ${opts.maxScore}.`,
            { score: opts.score, maxScore: opts.maxScore }
          )
        );
      } else if (resolvedMsg) {
        parts.push(resolvedMsg);
      }
      FootyAnnouncer.announce(parts.filter(Boolean).join(' '), 'polite');
    }
  };
}
