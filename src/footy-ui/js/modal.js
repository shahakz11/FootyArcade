// End-game modal (win / partial / loss) & post-game reopen bar
import { $id, $el, isSpanishLocale, _tKey, fetchGiphyGif } from './core.js';
import { runtimeState } from './state.js';
import { FootyAnnouncer, FootyDialog } from './accessibility.js';
import { FootyStorage } from './storage.js';
import { getActiveGameMetadata, detachGameStartListeners, trackEvent } from './analytics.js';
import { FootyDailyProgress } from './daily-progress.js';
import { share, shareWhatsApp, buildEmojiGrid, remapEmojiGrid } from './share.js';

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
    if (!el) return false;
    let cur = el;
    while (cur && cur.nodeType !== 9) {
      if (cur.classList && cur.classList.contains('hidden')) return false;
      if (cur.style && cur.style.display === 'none') return false;
      if (typeof cur.hasAttribute === 'function' && cur.hasAttribute('hidden')) return false;
      if (
        typeof window !== 'undefined' &&
        typeof window.getComputedStyle === 'function' &&
        cur.nodeType === 1
      ) {
        try {
          const cs = window.getComputedStyle(cur);
          if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false;
        } catch (_) {}
      }
      cur = cur.parentElement || cur.parentNode;
    }
    return true;
  }

  function hidePostGameControls() {
    ['give-up-btn', 'add-life-btn'].forEach((id) => {
      const btn = $id(id);
      if (!btn) return;
      if (btn.classList && typeof btn.classList.add === 'function') {
        btn.classList.add('hidden');
      }
      if (btn.style) {
        btn.style.display = 'none';
      }
    });
  }

  function hasVisibleTemplateReopenButton() {
    const templateBtn = $id('reopen-modal-btn');
    if (!templateBtn) return false;
    return isElementVisible(templateBtn);
  }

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
    const statusText =
      typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function'
        ? FootyI18n.t('post_game_completed')
        : isEs
          ? 'Juego Completado'
          : 'Game Completed';
    const reopenText =
      typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function'
        ? FootyI18n.t('view_results_share')
        : isEs
          ? 'Ver Resultados y Compartir'
          : 'View Results & Share';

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
                  <span class="material-symbols-outlined fa-post-game-icon" aria-hidden="true">check_circle</span>
                  <span class="fa-post-game-status">${statusText}</span>
              </div>
              <button id="fa-reopen-modal-btn" type="button">
                  <span class="material-symbols-outlined fa-post-game-btn-icon" aria-hidden="true">leaderboard</span>
                  <span>${reopenText}</span>
              </button>
          `;

    const reopenBtn =
      $id('fa-reopen-modal-btn') ||
      (typeof bar.querySelector === 'function' ? bar.querySelector('#fa-reopen-modal-btn') : null);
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
      const btn = modal.querySelector(sel);
      if (btn && typeof btn.addEventListener === 'function') {
        btn.addEventListener('click', () => {
          if (FootyDialog.isOpen(modal)) {
            this.hide();
            if (sel === '#modal-close-btn2' && typeof cfg.onSecondaryClose === 'function') {
              cfg.onSecondaryClose();
            }
          }
        });
      }
    });
    if (cfg.closeOnBackdrop && typeof modal.addEventListener === 'function') {
      modal.addEventListener('click', (e) => {
        if (e.target === modal && FootyDialog.isOpen(modal)) {
          this.hide();
        }
      });
    }
  }

  function buildGiphyQuery(opts) {
    const isPartial = opts.outcome === 'partial' || opts.isPartial;
    if (isPartial) {
      if (opts.partialQuery) return opts.partialQuery;
      if (opts.query) return opts.query;
      const targetName = (opts.targetName || '').trim();
      const playerName = (opts.playerName || opts.extraText || '').trim();
      const name = playerName || targetName;
      if (name) {
        return `${name} football respect`;
      }
      return 'football applause';
    }

    if (!opts.won) {
      return 'soccer fail';
    }

    if (opts.query) return opts.query;

    const targetName = (opts.targetName || '').trim();
    const playerName = (opts.playerName || opts.extraText || '').trim();
    const type = opts.targetType || opts.mode || '';

    const natMap = typeof FootyI18n !== 'undefined' && FootyI18n.NATIONALITIES_ES;
    const isNationalTeam =
      type === 'nationality' ||
      type === 'national_team' ||
      (targetName &&
        natMap &&
        Object.keys(natMap).some((team) => team.toLowerCase() === targetName.toLowerCase()));

    if (isNationalTeam) {
      return `${targetName} football team`;
    }

    // If a player name (like the #1 player in a league or grid) is provided, use it
    if (playerName) {
      return playerName;
    }

    if (targetName) {
      return targetName;
    }

    return 'soccer celebration';
  }

  this.show = (opts) => {
    opts = opts || {};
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
    if (!isRestore && !hasTrackedGameEnd) {
      hasTrackedGameEnd = true;
      let storageStats = null;
      try {
        const activeGameId = opts.gameId || getActiveGameMetadata().gameId;
        if (activeGameId && activeGameId !== 'lobby') {
          storageStats = new FootyStorage(activeGameId).getStats();
        }
      } catch (_) {}
      const streakValue =
        opts.streak !== undefined && opts.streak !== null && opts.streak !== ''
          ? Number(opts.streak)
          : storageStats && typeof storageStats.streak === 'number'
            ? storageStats.streak
            : 0;
      const isReturningPlayer = Boolean(storageStats && Number(storageStats.played) > 1);
      trackEvent('game_end', {
        won: opts.won,
        outcome: outcome,
        score: opts.score,
        maxScore: opts.maxScore,
        streak: streakValue,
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

    if (modalCard) {
      if (isPartial) {
        modalCard.classList.add('is-partial');
      } else {
        modalCard.classList.remove('is-partial');
      }
    }

    if (iconEl) {
      iconEl.setAttribute('aria-hidden', 'true');
      if (isWin) {
        iconEl.textContent = 'emoji_events';
        iconEl.className = 'material-symbols-outlined text-6xl text-accent';
      } else if (isPartial) {
        iconEl.textContent = 'military_tech';
        iconEl.className = 'material-symbols-outlined text-6xl text-amber-400';
      } else {
        iconEl.textContent = 'dangerous';
        iconEl.className = 'material-symbols-outlined text-6xl text-error';
      }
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
      titleEl.className = `font-headline text-3xl sm:text-4xl uppercase italic tracking-wide ${isWin ? 'text-accent' : isPartial ? 'text-amber-400' : 'text-error'}`;
    }
    if (msgEl) {
      msgEl.textContent = resolvedMsg;
    }
    if (scoreEl) {
      scoreEl.textContent = `${opts.score}/${opts.maxScore}`;
      if (isPartial) {
        scoreEl.className = 'font-headline text-2xl sm:text-3xl text-amber-400';
      } else if (isWin) {
        scoreEl.className = 'font-headline text-2xl sm:text-3xl text-correct';
      } else {
        scoreEl.className = 'font-headline text-2xl sm:text-3xl text-on-surface-variant';
      }
    }
    if (streakEl) streakEl.textContent = opts.streak;

    if (cfg.extraInfoId && opts.extraText) {
      const el = $id(cfg.extraInfoId);
      if (el) el.textContent = opts.extraText;
    }

    // Giphy GIF integration
    let gifContainer = $id(cfg.gifContainerId || 'modal-gif-container');
    let gifEl = $id(cfg.gifId || 'modal-gif');

    if (!gifContainer && modal) {
      if (modalCard) {
        gifContainer = $el('div');
        gifContainer.id = cfg.gifContainerId || 'modal-gif-container';
        gifContainer.className =
          'w-full max-h-48 sm:max-h-56 rounded-2xl overflow-hidden bg-black/60 border border-white/10 flex items-center justify-center relative my-2 sm:my-3 hidden';
        gifEl = $el('img');
        gifEl.id = cfg.gifId || 'modal-gif';
        gifEl.className = 'max-w-full max-h-48 sm:max-h-56 w-auto h-auto object-contain rounded-xl';
        gifContainer.appendChild(gifEl);

        const msgElParent = msgEl?.parentElement || titleEl?.parentElement;
        if (msgElParent && msgElParent.nextSibling) {
          modalCard.insertBefore(gifContainer, msgElParent.nextSibling);
        } else {
          modalCard.appendChild(gifContainer);
        }
      }
    }

    if (gifContainer && gifEl) {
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

      fetchGiphyGif(query, (gifUrl) => {
        if (gifUrl) {
          gifEl.src = gifUrl;
          gifContainer.classList.remove('hidden');
        } else if (isPartial && query !== 'football applause') {
          fetchGiphyGif('football applause', (fallbackUrl) => {
            if (fallbackUrl) {
              gifEl.src = fallbackUrl;
              gifContainer.classList.remove('hidden');
            }
          });
        } else if (opts.won && query !== 'soccer celebration') {
          // Fallback search if specific GIF not found
          fetchGiphyGif('soccer celebration', (fallbackUrl) => {
            if (fallbackUrl) {
              gifEl.src = fallbackUrl;
              gifContainer.classList.remove('hidden');
            }
          });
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

    if (emojiPreviewEl) {
      const isEs = isSpanishLocale();
      const resolvedPuzzleNum =
        typeof opts.puzzleNum === 'number' && opts.puzzleNum > 0
          ? opts.puzzleNum
          : getActiveGameMetadata().puzzleNum;
      const cardLabel =
        resolvedPuzzleNum > 0
          ? _tKey(
              'share_card_permalink',
              isEs
                ? `TU TARJETA · #${resolvedPuzzleNum} ENLACE`
                : `YOUR SHARE CARD · #${resolvedPuzzleNum} PERMALINK`,
              { num: resolvedPuzzleNum }
            )
          : isEs
            ? 'Tu Tarjeta para Compartir'
            : 'Your Share Card';
      const cardTitle = isEs ? 'Clic para compartir resultado' : 'Click to share result';
      const linkGlyph =
        resolvedPuzzleNum > 0
          ? ' <span class="material-symbols-outlined align-middle opacity-75" style="font-size:13px" aria-hidden="true">link</span>'
          : '';
      emojiPreviewEl.innerHTML = `<div class="text-[10px] uppercase font-mono tracking-widest text-on-surface-variant mb-1 flex items-center justify-center gap-1"><span>${cardLabel}</span>${linkGlyph}</div><div class="whitespace-pre-line font-medium">${emojiGrid}</div>`;
      emojiPreviewEl.title = cardTitle;
      emojiPreviewEl.onclick = () => share(opts);
    }

    // Share Action Row: SHARE | COPY | WHATSAPP positioned directly below #modal-emoji-preview and above #bit-wrapper
    const shareBtn = $id('modal-share-btn');
    let copyBtn = $id('modal-copy-btn');
    let waBtn = $id('modal-whatsapp-btn');
    const shareActionRow = shareBtn && shareBtn.parentElement;

    if (shareActionRow) {
      const isEs = isSpanishLocale();
      const langCode = isEs ? 'es' : 'en';
      const shareLabel = _tKey('share', isEs ? 'COMPARTIR' : 'SHARE', {}, langCode).toUpperCase();
      const copyLabel = _tKey('copy_btn', isEs ? 'COPIAR' : 'COPY', {}, langCode);
      const copyHtml = `<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg> <span>${copyLabel}</span>`;

      if (shareBtn) {
        shareBtn.innerHTML = `<span class="material-symbols-outlined text-base" aria-hidden="true">share</span> <span>${shareLabel}</span>`;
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
        waBtn.innerHTML =
          '<span class="material-symbols-outlined text-base" aria-hidden="true">chat</span> <span>WHATSAPP</span>';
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

      if (shareActionRow.classList?.add) {
        shareActionRow.classList.remove('fa-modal-secondary-actions');
        shareActionRow.classList.add('fa-modal-share-actions');
      }

      // Position share action row directly below #modal-emoji-preview and above #bit-wrapper
      if (modalCard?.insertBefore && shareActionRow.parentElement === modalCard) {
        if (bitWrapper?.parentElement === modalCard) {
          modalCard.insertBefore(shareActionRow, bitWrapper);
        } else if (emojiPreviewEl?.parentElement === modalCard) {
          modalCard.insertBefore(shareActionRow, emojiPreviewEl.nextSibling || null);
        }
      }
    }

    if (waBtn) {
      waBtn.onclick = (e) => {
        e.preventDefault();
        shareWhatsApp(opts);
      };
    }
    if (copyBtn) {
      copyBtn.onclick = (e) => {
        e.preventDefault();
        share(Object.assign({}, opts, { forceClipboard: true }));
      };
    }
    if (shareBtn) {
      shareBtn.onclick = (e) => {
        e.preventDefault();
        share(opts);
      };
    }

    // Daily Progress Bar + Primary Next-Game CTA (injected cleanly without template edits)
    try {
      clearDailyCountdown();
      if (modal && modalCard && typeof document.createElement === 'function') {
        const activeGameId = opts.gameId || getActiveGameMetadata().gameId || '';
        const lang = isSpanishLocale() ? 'es' : 'en';
        const t = (k, p, fb) =>
          _tKey(k, typeof p === 'string' ? p : fb || k, p && typeof p === 'object' ? p : {}, lang);

        const snapshot = FootyDailyProgress.getSnapshot({
          excludeGameId: activeGameId,
          context: 'game',
          lang,
        });

        const closeRowEl = $id('fa-modal-close-row');

        // 1) Compact Daily Progress Bar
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

        progressEl.innerHTML =
          `<div class="fa-modal-daily-progress-header"><span class="fa-modal-daily-progress-count">${playedLabel}</span>` +
          `<span class="fa-modal-daily-progress-reset">${resetLabel} <span id="fa-modal-reset-timer" class="fa-modal-reset-timer">${initialCountdown}</span></span></div>` +
          `<div class="fa-modal-daily-progress-track"><div class="fa-modal-daily-progress-fill" role="progressbar" aria-label="${playedLabel}" aria-valuemin="0" aria-valuemax="${snapshot.total}" aria-valuenow="${snapshot.completed}" style="width: ${snapshot.percent}%;"></div></div>`;

        const timerEl =
          progressEl.querySelector?.('#fa-modal-reset-timer') || $id('fa-modal-reset-timer');
        if (timerEl) {
          stopDailyCountdown = FootyDailyProgress.startUtcCountdown((formatted) => {
            timerEl.textContent = formatted;
          });
        }

        // 2) Primary Next-Game CTA (or All-Completed hub link) placed after #bit-wrapper and before close row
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
              : t('daily_left_count', { count: snapshot.remaining }, `${snapshot.remaining} LEFT`);

          ctaWrap.innerHTML = `<a id="fa-modal-next-game-cta" href="${nextGame.url}" class="fa-modal-next-cta" data-game-id="${nextGame.id}"><span class="fa-modal-next-cta-title">${playNextText}</span><span class="fa-modal-next-cta-pill"><span>${leftText}</span><span class="material-symbols-outlined fa-modal-next-cta-arrow" aria-hidden="true">arrow_forward</span></span></a>`;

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
          ctaWrap.innerHTML = `<a id="fa-modal-all-done-cta" href="${hubUrl}" class="fa-modal-all-done-cta"><span class="material-symbols-outlined" style="font-size:16px" aria-hidden="true">home</span><span>${allDoneText}</span></a>`;

          const allDoneCtaEl =
            (typeof ctaWrap.querySelector === 'function'
              ? ctaWrap.querySelector('#fa-modal-all-done-cta')
              : null) || $id('fa-modal-all-done-cta');
          if (allDoneCtaEl && typeof allDoneCtaEl.addEventListener === 'function') {
            allDoneCtaEl.addEventListener('click', () => {
              trackEvent('all_done_hub_cta_click', {
                from_game: activeGameId || 'unknown',
                to_game: 'lobby',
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
          a.innerHTML = `<span class="material-symbols-outlined" style="font-size:14px" aria-hidden="true">history</span>${link.label}`;
          const archiveGameId = link.gameId || opts.gameId || getActiveGameMetadata().gameId;
          const daysAgo =
            typeof link.daysAgo === 'number' && !isNaN(link.daysAgo)
              ? link.daysAgo
              : (() => {
                  const m = String(link.href || '').match(/_d(\d+)\.html/i);
                  return m ? parseInt(m[1], 10) : idx + 1;
                })();
          if (typeof a.setAttribute === 'function') {
            if (archiveGameId) a.setAttribute('data-game-id', archiveGameId);
            a.setAttribute('data-days-ago', String(daysAgo));
          }
          if (typeof a.addEventListener === 'function') {
            a.addEventListener('click', () => {
              trackEvent('archive_replay_click', {
                game_id: archiveGameId,
                days_ago: daysAgo,
              });
            });
          }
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
      const isEs = isSpanishLocale();
      const parts = [resolvedTitle];
      if (opts.score !== undefined && opts.maxScore !== undefined) {
        const scoreAnnouncement =
          typeof FootyI18n !== 'undefined' && FootyI18n.t
            ? FootyI18n.t('a11y_modal_score', { score: opts.score, maxScore: opts.maxScore })
            : isEs
              ? `Puntuación final ${opts.score} de ${opts.maxScore}.`
              : `Final score ${opts.score} out of ${opts.maxScore}.`;
        parts.push(scoreAnnouncement);
      } else if (resolvedMsg) {
        parts.push(resolvedMsg);
      }
      FootyAnnouncer.announce(parts.filter(Boolean).join(' '), 'polite');
    }
  };
}
