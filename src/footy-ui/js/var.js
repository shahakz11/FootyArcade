// VAR (Video Assistant Referee) Review System & Wrong Guess Badge Renderer
import '../css/lazy-tokens.css';
import '../css/modals.css';
import '../css/notifications-modal.css';
import '../css/modal-shell.css';
import '../css/var.css';
import {
  $el,
  FEEDBACK_WEBHOOK_URL,
  getLocale,
  getLocalePrefix,
  uiT,
  _tKey,
  faIconSvg,
} from './core.js';
import { fetchGasJson } from './gas-client.js';
import { fetchGiphyGif, ICON_ROTATE_RIGHT } from './lazy-utils.js';
import { ensureShellI18n, needsModalI18n } from './shell-i18n.js';

const ICON_CANCEL = 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20m3 7-6 6m0-6 6 6';
const _VAR_ICON_CHECK_CIRCLE = 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20m-3 10 2 2 4-4';
const ICON_FLAG = 'M4 22V4l8-1 8 2v11l-8-2-8 1';
const ICON_LIVE_TV = 'M3 7h18v14H3zm14-5-5 5-5-5';
import { isVarSupportedGame } from './registry.js';
import { runtimeState, varState, activeWrongGuessesInstances, buildVarCheckKey } from './state.js';
import { FootyAnnouncer } from './accessibility.js';
import { FootyDialog } from './dialog.js';
import { toast } from './notifications.js';
import { FootyConsent } from './consent.js';
import {
  getActiveGameMetadata,
  getVisitorId,
  getSessionId,
  isPassAndPlayActive,
  trackEvent,
  withEventHold,
} from './analytics.js';

const ephemeralVarToken =
  (typeof crypto !== 'undefined' && crypto.randomUUID?.()) ||
  (Math.random().toString(16).slice(2) + Date.now().toString(16)).slice(0, 32);

function refreshAllWrongGuessVarButtons() {
  activeWrongGuessesInstances.forEach((inst) => inst?.refreshVarButtons?.());
}

function resolveLivesCtrl(opts) {
  return opts?.livesCtrl || runtimeState.activeLivesController || null;
}

function isMatchOver(opts, lc) {
  const flag = opts?.isGameOver;
  if (typeof flag === 'function' ? flag() : Boolean(flag)) return true;
  return Boolean((lc || resolveLivesCtrl(opts))?.isGameOver?.());
}

function resolvePendingDeadIfIdle(lc) {
  if (!lc || typeof lc.hasPendingDead !== 'function' || !lc.hasPendingDead()) return false;
  if (
    typeof document !== 'undefined' &&
    (document.querySelector?.('.fa-var-modal-backdrop') ||
      document.querySelector?.('.fa-feedback-backdrop[data-var-defer="true"]'))
  ) {
    return false;
  }
  return Boolean(lc.confirmDead?.());
}

function registerWrongGuessVarAppeal(opts) {
  if (!opts?.guess) return;
  const hasPid = opts.player_id != null && String(opts.player_id).trim() !== '';
  const target = hasPid ? { Name: opts.guess, player_id: opts.player_id } : opts.guess;
  activeWrongGuessesInstances.forEach((inst) => inst?.setVarAppeal?.(target, opts));
}

/**
 * Shows a transient right/wrong answer feedback popup with optional VAR review button.
 * @param {object} opts
 * @param {boolean} opts.isCorrect
 * @param {string} opts.title
 * @param {string} opts.message
 * @param {string} [opts.guess]
 * @param {string} [opts.gameId]
 * @param {number} [opts.puzzleNum]
 * @param {string} [opts.theme]
 * @param {string} [opts.context]
 * @param {boolean} [opts.canVar]
 * @param {Function} [opts.onVarAccepted]
 * @param {Function} [opts.onVarRejected]
 */
export function showFeedback(opts) {
  // Clean up any existing feedback cards to avoid stacking
  document.querySelectorAll('.fa-feedback-backdrop').forEach((el) => {
    FootyDialog.close(el);
    el.remove();
  });

  const meta = getActiveGameMetadata();
  const gameId = opts.gameId || meta.gameId;
  const checkKey = buildVarCheckKey(opts);
  const alreadyChecked = Boolean(checkKey && varState.checkedPlayers.has(checkKey));
  const hasToken = varState.tokens > 0 && varState.successfulUses < varState.maxSuccess;
  const lc = resolveLivesCtrl(opts);
  const isVarEligibleGuess =
    !isMatchOver(opts, lc) &&
    !isPassAndPlayActive() &&
    !opts.isCorrect &&
    opts.canVar !== false &&
    isVarSupportedGame(gameId) &&
    Boolean(opts.guess);
  const canShowVar = isVarEligibleGuess && !alreadyChecked && hasToken;

  const isFinalLifeVarPrompt = Boolean(canShowVar && lc?.hasPendingDead?.());

  // Dispatch bottom toast for high visibility across mobile & desktop viewports
  // Suppress toast's own announcement so showFeedback speaks exactly once (with optional VAR note)
  const toastMsg = opts.title
    ? `${opts.title} ${opts.message ? '— ' + opts.message : ''}`
    : opts.message || (opts.isCorrect ? 'Correct!' : 'Incorrect!');
  toast(toastMsg, opts.isCorrect ? 'success' : 'error', { silentAnnounce: true });

  let announceMsg = toastMsg;
  if (canShowVar) {
    const varNote = isFinalLifeVarPrompt
      ? _tKey('a11y_var_final', 'Final life. Check VAR or End Match.')
      : _tKey('a11y_var_available', 'VAR appeal button available.');
    announceMsg = /[.!?]$/.test(toastMsg.trim())
      ? `${toastMsg.trim()} ${varNote}`
      : `${toastMsg.trim()}. ${varNote}`;
  }
  FootyAnnouncer.announce(announceMsg, 'polite');

  const varAppealOpts =
    lc && !opts.livesCtrl
      ? Object.assign({}, opts, { gameId, livesCtrl: lc })
      : Object.assign({}, opts, { gameId });

  if (isVarEligibleGuess) {
    registerWrongGuessVarAppeal(varAppealOpts);
  }

  if (!canShowVar) {
    resolvePendingDeadIfIdle(lc);
  }

  const backdrop = $el('div');
  backdrop.className = isFinalLifeVarPrompt
    ? 'fa-feedback-backdrop fa-feedback-backdrop--modal'
    : 'fa-feedback-backdrop';
  if (isFinalLifeVarPrompt) {
    backdrop.setAttribute?.('data-var-defer', 'true');
  }

  const card = $el('div');
  card.className = `fa-feedback-card fa-feedback-card--${opts.isCorrect ? 'correct' : 'error'}`;

  const canShowReportIssue = !opts.isCorrect && !canShowVar;
  const reportIssueLabel = _tKey('feedback_report_issue_link', 'Report Issue');
  const endMatchLabel = _tKey('var_end_btn', 'End Match');

  card.innerHTML =
    `${faIconSvg(opts.isCorrect ? _VAR_ICON_CHECK_CIRCLE : ICON_CANCEL, 32, 'shrink-0 fa-feedback-ico')}` +
    `<div class="fa-feedback-body"><h4 id="fa-feedback-title" class="font-headline text-lg uppercase italic tracking-wide fa-feedback-title"></h4>` +
    `<p class="text-xs font-semibold fa-feedback-msg"></p>` +
    (canShowVar
      ? `<div class="fa-feedback-actions"><button id="fa-feedback-var-btn" class="fa-var-btn" type="button">${faIconSvg(ICON_LIVE_TV, 15)}<span>${_tKey('var_check_btn', 'Check VAR')}</span><span class="fa-var-badge">${_tKey('var_left_badge', '1 left', { count: 1 })}</span></button>` +
        (isFinalLifeVarPrompt
          ? `<button id="fa-feedback-end-btn" class="fa-feedback-end-btn" type="button">${endMatchLabel}</button>`
          : '') +
        `</div>`
      : canShowReportIssue
        ? `<div><button id="fa-feedback-report-btn" class="fa-report-issue-link" type="button">${faIconSvg(ICON_FLAG, 14)}<span>${reportIssueLabel}</span></button></div>`
        : '') +
    `</div>`;
  const feedbackTitleEl = card.querySelector('h4');
  if (feedbackTitleEl) feedbackTitleEl.textContent = opts.title || '';
  const feedbackMsgEl = card.querySelector('p');
  if (feedbackMsgEl) feedbackMsgEl.textContent = opts.message || '';

  backdrop.appendChild(card);
  document.body.appendChild(backdrop);

  if (isFinalLifeVarPrompt) {
    let promptClosed = false;
    const closeFinalLifePrompt = ({ openVar = false } = {}) => {
      if (promptClosed) return;
      promptClosed = true;
      FootyDialog.close(backdrop);
      if (backdrop.parentNode) backdrop.remove();
      refreshAllWrongGuessVarButtons();
      if (openVar) {
        startVarReview(varAppealOpts);
      } else {
        resolvePendingDeadIfIdle(lc);
      }
    };

    const varBtn = card.querySelector('#fa-feedback-var-btn');
    varBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      closeFinalLifePrompt({ openVar: true });
    });

    const endBtn = card.querySelector('#fa-feedback-end-btn');
    endBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      closeFinalLifePrompt({ openVar: false });
    });

    FootyDialog.open(backdrop, {
      initialFocus: '#fa-feedback-var-btn',
      labelledBy: 'fa-feedback-title',
      dismissible: true,
      onRequestClose: () => closeFinalLifePrompt({ openVar: false }),
    });
    return;
  }

  let dismissTimer = null;
  let varReviewOpened = false;
  const dismissDelay = canShowVar ? 5500 : canShowReportIssue ? 4000 : 1500;

  function dismiss() {
    if (!backdrop.parentNode) return;
    backdrop.style.opacity = '0';
    backdrop.style.transform = 'translate(-50%, -20px)';
    backdrop.style.transition =
      'opacity 0.25s cubic-bezier(0.4, 0, 1, 1), transform 0.25s cubic-bezier(0.4, 0, 1, 1)';
    setTimeout(() => {
      if (backdrop.parentNode) backdrop.remove();
      refreshAllWrongGuessVarButtons();
      if (!varReviewOpened) {
        resolvePendingDeadIfIdle(lc);
      }
    }, 250);
  }

  dismissTimer = setTimeout(dismiss, dismissDelay);

  const bindAction = (sel, fn) => {
    const btn = card.querySelector(sel);
    btn?.addEventListener('click', (e) => {
      e.stopPropagation();
      clearTimeout(dismissTimer);
      backdrop.remove();
      fn(btn);
    });
  };
  if (canShowVar) {
    bindAction('#fa-feedback-var-btn', () => {
      varReviewOpened = true;
      startVarReview(varAppealOpts);
    });
  } else if (canShowReportIssue) {
    bindAction('#fa-feedback-report-btn', (triggerEl) =>
      window.FootyUI?.openFeedback?.({
        category: 'Wrong / Missing Answer',
        guess: opts.guess || '',
        gameId,
        triggerEl,
      })
    );
  }
}

/**
 * Triggers the full VAR Review Modal and dispatches Groq Llama 3.3 verification via Google Apps Script.
 * @param {object} opts
 */
export function startVarReview(opts) {
  if (isPassAndPlayActive()) return;
  const lc = resolveLivesCtrl(opts);
  if (isMatchOver(opts, lc)) {
    refreshAllWrongGuessVarButtons();
    return;
  }

  const meta = getActiveGameMetadata();
  const startMetaPuzzleId = meta.puzzleId;
  const gameId = opts.gameId || meta.gameId;
  const puzzleNum = opts.puzzleNum ?? meta.puzzleNum;
  const puzzleId = opts.puzzleId ?? opts.contentPuzzleId ?? meta.puzzleId ?? puzzleNum;
  const checkKey = buildVarCheckKey(opts);

  if (!opts.guess || !checkKey) {
    resolvePendingDeadIfIdle(lc);
    return;
  }

  const runVarReview = () => {
    if (isPassAndPlayActive()) return;
    if (isMatchOver(opts, lc)) {
      refreshAllWrongGuessVarButtons();
      return;
    }

    if (varState.checkedPlayers.has(checkKey)) {
      toast(
        _tKey('var_already_reviewed', `"${opts.guess}" was already reviewed by VAR!`, {
          guess: opts.guess,
        }),
        'info'
      );
      resolvePendingDeadIfIdle(lc);
      return;
    }

    if (varState.tokens <= 0 || varState.successfulUses >= varState.maxSuccess) {
      toast(_tKey('var_no_checks_left', ''), 'error');
      resolvePendingDeadIfIdle(lc);
      return;
    }

    // Consume token while review is in flight
    varState.tokens = 0;
    // Mark this entity/step as reviewed for this match
    varState.checkedPlayers.add(checkKey);
    refreshAllWrongGuessVarButtons();

    // Build Loading Modal DOM
    const modalBackdrop = $el('div');
    modalBackdrop.className = 'fa-dialog-backdrop fa-var-modal-backdrop';

    const modalCard = $el('div');
    modalCard.className = 'fa-dialog-card fa-var-modal-card';
    const varT = uiT;

    modalCard.innerHTML =
      `<div class="fa-var-head">` +
      `<div class="fa-var-brand">${faIconSvg(ICON_LIVE_TV, 20, 'fa-var-brand-ico')}` +
      `<span class="fa-var-brand-lbl">${varT('var_official_review', '')}</span></div>` +
      `<span class="fa-var-badge" id="var-modal-badge">${varT('var_in_review_badge', '')}</span></div>` +
      `<div class="fa-var-title-wrap"><h3 class="fa-var-title" id="var-modal-title">${varT('var_check_in_progress', '')}</h3>` +
      `<p class="fa-var-sub">${varT('var_appealing', '')} <strong id="var-appeal-guess" class="fa-var-guess"></strong></p></div>` +
      `<div class="fa-var-monitor" id="var-monitor"><div class="fa-var-scanlines"></div><div class="fa-var-rec-badge"><span class="fa-var-rec-dot"></span><span>${varT('var_room_live', '')}</span></div>` +
      `<img class="fa-var-gif" id="var-gif-img" src="" alt="${varT('var_replay_alt', '')}" style="display:none;" />` +
      `<div id="var-gif-spinner" class="fa-var-spinner">${faIconSvg(ICON_ROTATE_RIGHT, 28, 'animate-spin fa-var-spinner-ico')}` +
      `<span class="fa-var-spinner-lbl">${varT('var_loading_replay', '')}</span></div></div>` +
      `<div class="fa-var-pulse-bar" id="var-pulse-bar"><div class="fa-var-pulse-bar-fill"></div></div>` +
      `<div id="var-status-box" class="fa-var-status"><p id="var-status-text" class="fa-var-status-text">${varT('var_status_connecting', '')}</p></div>` +
      `<div id="var-action-container" class="fa-var-actions" style="display:none;"><button id="var-dismiss-btn" class="fa-var-dismiss-btn" type="button">${varT('var_continue_match', '')}</button></div>`;

    const appealGuessEl = modalCard.querySelector('#var-appeal-guess');
    if (appealGuessEl) appealGuessEl.textContent = String(opts.guess);

    modalBackdrop.appendChild(modalCard);
    document.body.appendChild(modalBackdrop);

    let varModalClosed = false;
    let retryingVar = false;
    let retryCountdownTimer = null;
    const clearRetryCountdown = () => {
      if (retryCountdownTimer) {
        clearInterval(retryCountdownTimer);
        retryCountdownTimer = null;
      }
    };
    const dismissVarModal = () => {
      if (varModalClosed) return;
      varModalClosed = true;
      clearRetryCountdown();
      FootyDialog.close(modalBackdrop);
      if (!retryingVar && lc?.hasPendingDead?.()) {
        modalBackdrop.remove();
        resolvePendingDeadIfIdle(lc);
        return;
      }
      modalBackdrop.style.opacity = '0';
      modalBackdrop.style.transition = 'opacity 0.2s ease-out';
      setTimeout(() => {
        modalBackdrop.remove();
        if (!retryingVar) {
          resolvePendingDeadIfIdle(lc);
        }
      }, 200);
    };

    FootyDialog.open(modalBackdrop, {
      labelledBy: 'var-modal-title',
      dismissible: false,
      onRequestClose: dismissVarModal,
    });

    FootyAnnouncer.announce(
      uiT('a11y_var_started', { guess: opts.guess }, `VAR: ${opts.guess}`),
      'polite'
    );

    // Fetch Giphy GIF using search query 'VAR'
    const gifImg = modalCard.querySelector('#var-gif-img');
    const gifSpinner = modalCard.querySelector('#var-gif-spinner');

    fetchGiphyGif('VAR', (gifUrl) => {
      if (gifUrl && gifImg) {
        gifImg.src = gifUrl;
        gifImg.onload = () => {
          gifImg.style.display = 'block';
          if (gifSpinner) gifSpinner.style.display = 'none';
        };
      }
    });

    // Backup fallback GIF if Giphy search is delayed
    setTimeout(() => {
      if (gifSpinner && gifImg && gifImg.style.display === 'none') {
        gifImg.src = 'https://media.giphy.com/media/3o7TKSjRrfIPjeiVyM/giphy.gif';
        gifImg.style.display = 'block';
        gifSpinner.style.display = 'none';
      }
    }, 2200);

    // Rotating status messages while checking
    const statusMsgs = [
      'var_status_connecting',
      'var_status_analyzing',
      'var_status_archive',
      'var_status_pending',
    ].map((k) => uiT(k, 'VAR...'));
    let msgIndex = 0;
    const msgInterval = setInterval(() => {
      msgIndex = (msgIndex + 1) % statusMsgs.length;
      const sEl = modalCard.querySelector('#var-status-text');
      if (sEl && !sEl.dataset.done) {
        sEl.textContent = statusMsgs[msgIndex];
      }
    }, 800);

    // Prepare payload for backend
    const hasConsent = FootyConsent.getConsent() === 'granted';
    const payload = {
      type: 'var_check',
      gameId,
      puzzleNum,
      puzzleId,
      theme: opts.theme || '',
      guess: opts.guess,
      context: opts.context || '',
      lang: getLocale(),
      url: window.location.href,
    };
    const cleanStr = (v) => (v != null ? String(v).trim() : '');
    const cleanArr = (a) => (Array.isArray(a) ? a.map(cleanStr).filter(Boolean) : []);
    if (opts.step_number != null && opts.step_number !== '') {
      payload.step_number = parseInt(opts.step_number, 10) || 0;
    }
    const pid = cleanStr(opts.player_id);
    if (pid) payload.player_id = pid;
    const pls = cleanArr(opts.players);
    if (pls.length) payload.players = pls;
    if (opts.revealedCount != null && opts.revealedCount !== '') {
      const n = parseInt(opts.revealedCount, 10);
      if (n > 0) payload.revealedCount = n;
    }
    const clbs = cleanArr(opts.clubs);
    if (clbs.length) payload.clubs = clbs;
    const dest = cleanStr(opts.destination_club);
    if (dest) payload.destination_club = dest;
    const yr = cleanStr(opts.transfer_year);
    if (yr) payload.transfer_year = yr;
    if (opts.cutoff_fee != null && opts.cutoff_fee !== '') {
      const cf = Number(opts.cutoff_fee);
      if (Number.isFinite(cf) && cf > 0) {
        payload.cutoff_fee = Math.round(cf);
      }
    }
    if (hasConsent) {
      payload.visitorId = getVisitorId();
      payload.sessionId = getSessionId();
    } else {
      payload.varClientToken = ephemeralVarToken;
    }

    const baseTrack = { gameId, puzzleNum, puzzleId, guess: opts.guess };
    if (payload.step_number !== undefined) {
      baseTrack.step = payload.step_number;
    }
    let hasTrackedVarDecision = false;
    trackEvent('var_appeal', {
      ...baseTrack,
      extraDetails: `theme: ${opts.theme || ''} | context: ${opts.context || ''}`,
    });

    fetchGasJson(FEEDBACK_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      timeoutMs: 35000,
    }).then((res) => {
      clearInterval(msgInterval);
      if (!res.ok) {
        if (res.code === 'invalid_payload') {
          console.warn('VAR:', res.rawText);
          return renderDecision(
            {
              accepted: false,
              isError: true,
              reason: varT('var_invalid_response', 'VAR error.'),
            },
            'error: invalid_json'
          );
        }
        const isTimeout = res.code === 'timeout';
        console.error('VAR:', res.message || res.code);
        return renderDecision(
          {
            accepted: false,
            isError: true,
            reason: varT(isTimeout ? 'var_timeout_error' : 'var_connection_error', 'VAR error.'),
          },
          isTimeout ? 'error: timeout' : 'error: unable to reach VAR review server'
        );
      }
      renderDecision(res.data);
    });

    function renderDecision(result, overrideExtraDetails) {
      const q = (s) => modalCard.querySelector(s);
      const titleEl = q('#var-modal-title');
      const badgeEl = q('#var-modal-badge');
      const monitorEl = q('#var-monitor');
      const statusTextEl = q('#var-status-text');
      const pulseBar = q('#var-pulse-bar');
      const actionCont = q('#var-action-container');
      let dismissBtn = q('#var-dismiss-btn');

      if (statusTextEl) statusTextEl.dataset.done = 'true';
      if (pulseBar) pulseBar.style.display = 'none';

      const renderVarBox = (variant, icon, heading, reason, note) => {
        if (!statusTextEl) return;
        statusTextEl.textContent = '';
        const mk = (tag, cls, txt) => {
          const el = $el(tag);
          if (cls) el.className = cls;
          if (txt !== undefined) el.textContent = txt;
          return el;
        };
        const box = mk('div', `fa-var-box fa-var-box--${variant}`);
        if (icon) {
          const row = mk('div', 'fa-var-box-row');
          row.innerHTML = faIconSvg(icon, 16, 'shrink-0 fa-var-box-ico');
          row.appendChild(mk('span', 'fa-var-box-hd', heading));
          box.appendChild(row);
        } else {
          box.appendChild(mk('div', 'fa-var-box-hd fa-var-box-hd--solo', heading));
        }
        box.appendChild(
          mk('p', note ? 'fa-var-box-reason fa-var-box-reason--gap' : 'fa-var-box-reason', reason)
        );
        if (note) {
          box.appendChild(mk('div', 'fa-var-box-note', note));
        }
        statusTextEl.appendChild(box);
      };

      const isTechnicalError = Boolean(result.isError || result.rateLimited === true);
      let clientAccepted = Boolean(result.accepted) && !isTechnicalError;
      let rejectedByClient = false;
      const emitOutcome = () => {
        if (hasTrackedVarDecision) return;
        hasTrackedVarDecision = true;
        const r = result.reason || '';
        const extraDetails =
          overrideExtraDetails ||
          (isTechnicalError
            ? result.rateLimited === true
              ? `error: rate_limited | scope: ${result.rateLimitScope || 'window'} | reason: ${r}`
              : `error: ${r || 'var_error'}`
            : `accepted: ${clientAccepted} | reason: ${r} | stat: ${result.stat || ''}` +
              (rejectedByClient
                ? ` | client_rejected: true | server_accepted: ${result.accepted}`
                : ''));
        if (isTechnicalError) {
          trackEvent('var_error', { ...baseTrack, extraDetails });
        } else {
          trackEvent('var_decision', { ...baseTrack, isCorrect: clientAccepted, extraDetails });
        }
      };
      if (clientAccepted) {
        const currentMeta = getActiveGameMetadata();
        const currentPuzzleId = currentMeta?.puzzleId;
        const isStalePuzzle =
          currentPuzzleId !== startMetaPuzzleId ||
          (Boolean(currentPuzzleId) &&
            puzzleId != null &&
            String(currentPuzzleId) !== String(puzzleId));
        if (isPassAndPlayActive() || isStalePuzzle) {
          clientAccepted = false;
          rejectedByClient = true;
        }
      }
      if (clientAccepted && typeof opts.onVarAccepted === 'function') {
        withEventHold(() => {
          const callbackOutcome = opts.onVarAccepted(result);
          if (callbackOutcome === false) {
            clientAccepted = false;
            rejectedByClient = true;
          }
        }, emitOutcome);
      } else {
        emitOutcome();
      }

      if (clientAccepted) {
        modalCard.classList.add('accepted');
        if (titleEl) {
          titleEl.textContent = varT('var_overruled_title', '');
        }
        varState.successfulUses++;
        varState.tokens = varState.successfulUses < varState.maxSuccess ? 1 : 0;
        if (badgeEl)
          badgeEl.textContent = varT(
            'var_left_badge',
            { count: varState.tokens },
            `${varState.tokens} left`
          );

        const tokenStatusNote =
          varState.tokens > 0
            ? varT(
                'var_token_refunded',
                { used: varState.successfulUses, max: varState.maxSuccess },
                ''
              )
            : varT('var_max_reviews_reached', '');
        const acceptedReason = result.reason || varT('var_criteria_met', '');
        renderVarBox(
          'ok',
          _VAR_ICON_CHECK_CIRCLE,
          varT('var_appeal_upheld', ''),
          acceptedReason,
          tokenStatusNote
        );

        if (dismissBtn) {
          dismissBtn.textContent = varT('var_continue_match', 'CONTINUE');
          dismissBtn.className = 'fa-var-dismiss-btn fa-var-dismiss-btn--ok';
        }
        FootyAnnouncer.announce(
          varT('a11y_var_accepted', { reason: acceptedReason }, acceptedReason),
          'polite'
        );
      } else if (isTechnicalError) {
        const isRateLimited = result.rateLimited === true;
        const isDailyLimit = isRateLimited && result.rateLimitScope === 'daily';
        modalCard.classList.add('var-error');
        varState.tokens = isDailyLimit ? 0 : 1;
        if (!isDailyLimit) {
          varState.checkedPlayers.delete(checkKey);
        }
        if (badgeEl) {
          badgeEl.textContent = varT(
            'var_left_badge',
            { count: varState.tokens },
            isDailyLimit ? '0' : '1 left'
          );
        }
        if (titleEl) {
          titleEl.textContent = isRateLimited
            ? varT('var_rate_limit_title', 'VAR RATE LIMITED')
            : varT('var_unavailable_title', 'VAR UNAVAILABLE');
        }
        if (monitorEl) {
          monitorEl.innerHTML =
            `<div class="fa-var-scanlines"></div><div class="fa-var-rec-badge fa-var-rec-badge--paused"><span class="fa-var-rec-dot fa-var-rec-dot--paused"></span><span>${varT('var_paused_replay', 'PAUSED • REPLAY')}</span></div>` +
            `<div class="fa-var-paused"><div class="fa-var-paused-ico"><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 5h4v14H6V5zm8 0h4v14h-4V5z"></path></svg></div>` +
            `<span class="fa-var-paused-lbl">${varT('var_signal_interrupted', 'SIGNAL INTERRUPTED')}</span></div>`;
        }
        const errorHeading = isDailyLimit
          ? varT('var_daily_limit_heading', 'DAILY LIMIT REACHED')
          : isRateLimited
            ? varT('var_rate_limit_heading', 'TOO MANY VAR APPEALS')
            : varT('var_technical_error', 'TECHNICAL ERROR — TOKEN RESTORED');
        const errorReason = isDailyLimit
          ? varT('var_rate_limit_daily_reason', '')
          : isRateLimited
            ? varT('var_rate_limit_window_reason', '')
            : result.reason || varT('var_timeout_default', '');
        renderVarBox(
          'err',
          '',
          errorHeading,
          errorReason,
          isDailyLimit ? '' : varT('var_token_preserved', '1 VAR TOKEN PRESERVED FOR RETRY')
        );
        if (actionCont) {
          if (isDailyLimit) {
            actionCont.innerHTML = `<button id="var-dismiss-btn" class="fa-var-close-btn" type="button">${varT('var_close_btn', 'CLOSE')}</button>`;
            dismissBtn = actionCont.querySelector('#var-dismiss-btn');
          } else {
            actionCont.innerHTML = `<div class="fa-var-actions-grid"><button id="var-retry-btn" class="fa-var-retry-btn" type="button">${varT('var_retry_btn', 'RETRY VAR')}</button><button id="var-dismiss-btn" class="fa-var-close-btn" type="button">${varT('var_close_btn', 'CLOSE')}</button></div>`;
            const retryBtn = actionCont.querySelector('#var-retry-btn');
            dismissBtn = actionCont.querySelector('#var-dismiss-btn');
            if (retryBtn) {
              if (isRateLimited) {
                let sec =
                  typeof result.retryAfterSec === 'number' && result.retryAfterSec > 0
                    ? Math.ceil(result.retryAfterSec)
                    : 60;
                const setWaitLabel = () => {
                  retryBtn.textContent = varT(
                    'var_retry_countdown_btn',
                    { sec },
                    `RETRY IN ${sec}s`
                  );
                };
                retryBtn.disabled = true;
                setWaitLabel();
                retryCountdownTimer = setInterval(() => {
                  sec -= 1;
                  if (sec <= 0 || varModalClosed) {
                    clearRetryCountdown();
                    if (!varModalClosed) {
                      retryBtn.disabled = false;
                      retryBtn.textContent = varT('var_retry_btn', 'RETRY VAR');
                    }
                  } else {
                    setWaitLabel();
                  }
                }, 1000);
              }
              retryBtn.onclick = () => {
                if (retryBtn.disabled) return;
                retryingVar = true;
                clearRetryCountdown();
                if (!varModalClosed) {
                  varModalClosed = true;
                  FootyDialog.close(modalBackdrop);
                }
                if (lc && !opts.livesCtrl) {
                  opts = Object.assign({}, opts, { livesCtrl: lc });
                }
                modalBackdrop.remove();
                startVarReview(opts);
              };
            }
          }
        }
        FootyAnnouncer.announce(
          varT('a11y_var_error', { reason: errorReason }, errorReason),
          'assertive'
        );
      } else {
        modalCard.classList.add('rejected');
        varState.tokens = 0;
        if (badgeEl) badgeEl.textContent = varT('var_left_badge', { count: 0 }, '0');
        if (titleEl) {
          titleEl.textContent = varT('var_decision_stands_title', '');
        }
        const rejectedReason = rejectedByClient
          ? varT(
              'var_challenge_failed_default',
              'The VAR ruling could not be verified against puzzle criteria and the on-pitch decision stands.'
            )
          : result.reason || varT('var_challenge_failed_default', '');
        renderVarBox('rej', ICON_CANCEL, varT('var_challenge_failed', ''), rejectedReason, '');
        if (dismissBtn) {
          dismissBtn.textContent = varT('var_close_btn', 'CLOSE');
          dismissBtn.className = 'fa-var-close-btn';
        }
        if (actionCont) {
          const existingReportLink = actionCont.querySelector('#var-report-error-link');
          if (existingReportLink) existingReportLink.remove();
          const reportEntries = [];
          if (gameId && gameId !== 'lobby') reportEntries.push(['game', String(gameId)]);
          const pNumStr = puzzleNum != null ? String(puzzleNum).trim() : '';
          if (/^\d+$/.test(pNumStr) && Number(pNumStr) > 0) reportEntries.push(['puzzle', pNumStr]);
          const pIdStr = puzzleId != null ? String(puzzleId).trim() : '';
          if (pIdStr) reportEntries.push(['puzzleId', pIdStr]);
          const guessStr = opts.guess != null ? String(opts.guess).trim() : '';
          if (guessStr) reportEntries.push(['guess', guessStr]);
          reportEntries.push(['category', 'Player / Transfer Data Error']);
          if (meta.isBackInTime) reportEntries.push(['backInTime', '1']);
          const trimmedReason = String(rejectedReason || '')
            .trim()
            .slice(0, 300);
          if (trimmedReason) reportEntries.push(['varReason', trimmedReason]);
          const queryStr =
            typeof URLSearchParams === 'function'
              ? new URLSearchParams(reportEntries).toString()
              : reportEntries
                  .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
                  .join('&');
          const reportLink = $el('a');
          reportLink.id = 'var-report-error-link';
          reportLink.className = 'fa-var-report-link';
          reportLink.setAttribute('href', `${getLocalePrefix()}/report-bug.html?${queryStr}`);
          reportLink.setAttribute('target', '_blank');
          reportLink.setAttribute('rel', 'noopener noreferrer');
          reportLink.innerHTML = faIconSvg(ICON_FLAG, 15, 'shrink-0 fa-var-report-link-ico');
          const reportLbl = $el('span');
          reportLbl.textContent = varT('var_report_data_error_btn', 'Report Data Error');
          reportLink.appendChild(reportLbl);
          reportLink.addEventListener('click', () => {
            trackEvent('feedback_open', {
              entry_source: 'var_rejection_modal',
              gameId,
              puzzleNum,
              puzzleId,
            });
          });
          actionCont.appendChild(reportLink);
        }
        if (opts.onVarRejected) opts.onVarRejected(result);
        FootyAnnouncer.announce(
          varT('a11y_var_rejected', { reason: rejectedReason }, rejectedReason),
          'polite'
        );
      }

      refreshAllWrongGuessVarButtons();
      if (actionCont) actionCont.style.display = 'block';
      FootyDialog.setDismissible(modalBackdrop, true);
      if (dismissBtn) {
        dismissBtn.onclick = dismissVarModal;
        if (typeof dismissBtn.focus === 'function') {
          try {
            dismissBtn.focus({ preventScroll: true });
          } catch (_) {
            dismissBtn.focus();
          }
        }
      }
    }
  };

  if (
    needsModalI18n() &&
    typeof document !== 'undefined' &&
    document.head &&
    globalThis.HTMLScriptElement
  ) {
    return ensureShellI18n().then(runVarReview);
  }
  return runVarReview();
}
