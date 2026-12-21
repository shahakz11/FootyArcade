// VAR (Video Assistant Referee) Review System & Wrong Guess Badge Renderer
import {
  $id,
  $el,
  FEEDBACK_WEBHOOK_URL,
  isSpanishLocale,
  uiT,
  _tKey,
  fetchGiphyGif,
  faIconSvg,
  ICON_CHECK_CIRCLE,
  ICON_CANCEL,
  ICON_LIVE_TV,
  ICON_FLAG,
  ICON_ROTATE_RIGHT,
} from './core.js';
import { normalizeStr } from './normalization.js';
import { FootyAnnouncer, FootyDialog } from './accessibility.js';
import { toast } from './notifications.js';
import { FootyConsent } from './consent.js';
import {
  getActiveGameMetadata,
  getVisitorId,
  getSessionId,
  trackEvent,
  withEventHold,
} from './analytics.js';
import { openFeedback } from './feedback.js';

// ── VAR System State ──────────────────────────────────────────
export const varState = {
  checkedPlayers: new Set(),
  tokens: 1, // Player starts with 1 token!
  successfulUses: 0, // Number of successful appeals
  maxSuccess: 3, // Hard cap: max 3 successful reviews per game
};

const activeWrongGuessesInstances = new Set();

const ephemeralVarToken =
  (typeof crypto !== 'undefined' && crypto.randomUUID?.()) ||
  (Math.random().toString(16).slice(2) + Date.now().toString(16)).slice(0, 32);

function canAppealGuessWithVar(normGuess) {
  if (!normGuess) return false;
  return (
    varState.tokens > 0 &&
    varState.successfulUses < varState.maxSuccess &&
    !varState.checkedPlayers.has(normGuess)
  );
}

export function createVarLifecycleController(cfg = {}) {
  const isFn = (v) => typeof v === 'function';
  const toMs = (v, fb) => (typeof v === 'number' && v >= 0 ? v : fb);
  const defMs = toMs(cfg.defaultDelayMs, 5800);
  let timer = null;
  let suppress = false;
  let lastLc = null;
  let lastEnd = null;
  const isOver = (o) => {
    const f = o !== undefined ? o : cfg.isGameOver;
    return !!(isFn(f) ? f() : f);
  };
  const getLc = (o) => o || (isFn(cfg.getLivesCtrl) ? cfg.getLivesCtrl() : lastLc);
  const getEnd = (o) => (isFn(o) ? o : isFn(cfg.onEndGame) ? cfg.onEndGame : lastEnd);
  const canOfferVar = (g) => !!g && canAppealGuessWithVar(normalizeStr(g));
  const clearPendingLoss = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };
  const schedulePendingLoss = (ms = defMs, ov = {}) => {
    clearPendingLoss();
    timer = setTimeout(
      () => {
        timer = null;
        if (isOver(ov.isGameOver)) return;
        if (getLc(ov.livesCtrl)?.isDead?.() === false) return;
        if (typeof document !== 'undefined' && document.querySelector?.('.fa-var-modal-backdrop')) {
          schedulePendingLoss(1000, ov);
          return;
        }
        getEnd(ov.onEndGame)?.();
      },
      toMs(ms, defMs)
    );
  };
  const handleLifeLoss = ({
    livesCtrl,
    guessName,
    onEndGame,
    delayMs = defMs,
    amount = 1,
  } = {}) => {
    const lc = getLc(livesCtrl);
    if (lc) lastLc = lc;
    if (isFn(onEndGame)) lastEnd = onEndGame;
    if (!lc?.lose) return { isFinalLife: false, varAvailable: false, isDead: false };
    const isFinalLife = lc.get ? lc.get() <= amount : false;
    const varAvailable = isFinalLife && canOfferVar(guessName);
    suppress = varAvailable;
    try {
      lc.lose(amount);
    } finally {
      suppress = false;
    }
    const isDead = !!lc.isDead?.();
    if (isDead && varAvailable) schedulePendingLoss(delayMs, { livesCtrl: lc, onEndGame });
    return { isFinalLife, varAvailable, isDead };
  };
  const guardApproval = ({ isGameOver, expectedStep, getCurrentStep, res, onApprove } = {}) => {
    if (isOver(isGameOver)) return false;
    if (expectedStep !== undefined && isFn(getCurrentStep) && expectedStep !== getCurrentStep()) {
      return false;
    }
    if (res !== undefined && (!res || typeof res !== 'object' || res.accepted === false))
      return false;
    const out = isFn(onApprove) ? onApprove(res) : true;
    if (out === false) return false;
    clearPendingLoss();
    return out === undefined ? true : !!out;
  };
  return {
    canOfferVar,
    handleLifeLoss,
    schedulePendingLoss,
    clearPendingLoss,
    guardApproval,
    isAutoDeadSuppressed: () => suppress,
  };
}

function refreshAllWrongGuessVarButtons() {
  activeWrongGuessesInstances.forEach((inst) => inst?.refreshVarButtons?.());
}

function registerWrongGuessVarAppeal(opts) {
  if (!opts?.guess) return;
  activeWrongGuessesInstances.forEach((inst) => inst?.setVarAppeal?.(opts.guess, opts));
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
  document.querySelectorAll('.fa-feedback-backdrop').forEach((el) => el.remove());

  const meta = getActiveGameMetadata();
  const gameId = opts.gameId || meta.gameId;
  const isVarSupportedGame = [
    'top_scorers',
    'top_transfers',
    'player_chain',
    'passport_fc',
    'anyone_but',
    'this_and_that',
    'club_connect',
    'transfer_destination',
  ].includes(gameId);
  const normGuess = opts.guess ? normalizeStr(opts.guess) : '';
  const alreadyChecked = normGuess && varState.checkedPlayers.has(normGuess);
  const hasToken = varState.tokens > 0 && varState.successfulUses < varState.maxSuccess;
  const isVarEligibleGuess =
    !opts.isCorrect && opts.canVar !== false && isVarSupportedGame && Boolean(opts.guess);
  const canShowVar = isVarEligibleGuess && !alreadyChecked && hasToken;

  // Dispatch bottom toast for high visibility across mobile & desktop viewports
  // Suppress toast's own announcement so showFeedback speaks exactly once (with optional VAR note)
  const toastMsg = opts.title
    ? `${opts.title} ${opts.message ? '— ' + opts.message : ''}`
    : opts.message || (opts.isCorrect ? 'Correct!' : 'Incorrect!');
  toast(toastMsg, opts.isCorrect ? 'success' : 'error', { silentAnnounce: true });

  let announceMsg = toastMsg;
  if (canShowVar) {
    const varNote = _tKey(
      'a11y_var_available',
      isSpanishLocale() ? 'Botón de apelación al VAR disponible.' : 'VAR appeal button available.'
    );
    announceMsg = /[.!?]$/.test(toastMsg.trim())
      ? `${toastMsg.trim()} ${varNote}`
      : `${toastMsg.trim()}. ${varNote}`;
  }
  FootyAnnouncer.announce(announceMsg, 'polite');

  if (isVarEligibleGuess) {
    registerWrongGuessVarAppeal(Object.assign({}, opts, { gameId }));
  }

  const backdrop = $el('div');
  backdrop.className = 'fa-feedback-backdrop';

  const card = $el('div');
  card.className = 'fa-feedback-card';

  const color = opts.isCorrect ? '#39ff14' : '#ff4d4d';
  const glow = opts.isCorrect ? 'rgba(57, 255, 20, 0.35)' : 'rgba(255, 77, 77, 0.35)';

  card.style.setProperty('--feedback-color', color);
  card.style.setProperty('--feedback-glow', glow);

  const canShowReportIssue = !opts.isCorrect && !canShowVar;
  const reportIssueLabel = _tKey(
    'feedback_report_issue_link',
    isSpanishLocale() ? 'Reportar problema' : 'Report Issue'
  );

  card.innerHTML =
    `${faIconSvg(opts.isCorrect ? ICON_CHECK_CIRCLE : ICON_CANCEL, 32, 'shrink-0', `color:${color}`)}` +
    `<div style="flex:1;"><h4 class="font-headline text-lg uppercase italic tracking-wide" style="color:${color};margin:0;line-height:1.2;"></h4>` +
    `<p class="text-on-surface-variant text-xs font-semibold" style="margin:4px 0 0;color:#a3a3a3;line-height:1.3;"></p>` +
    (canShowVar
      ? `<div style="margin-top:8px;display:flex;align-items:center;justify-content:space-between;gap:8px;"><button id="fa-feedback-var-btn" class="fa-var-btn" type="button">${faIconSvg(ICON_LIVE_TV, 15)}<span>${_tKey('var_check_btn', 'Check VAR')}</span><span class="fa-var-badge">${_tKey('var_left_badge', '1 left', { count: 1 })}</span></button></div>`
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

  let dismissTimer = null;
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
    bindAction('#fa-feedback-var-btn', () => startVarReview(opts));
  } else if (canShowReportIssue) {
    bindAction('#fa-feedback-report-btn', (triggerEl) =>
      openFeedback({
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
  const meta = getActiveGameMetadata();
  const gameId = opts.gameId || meta.gameId;
  const puzzleNum = opts.puzzleNum ?? meta.puzzleNum;
  const puzzleId = opts.puzzleId ?? opts.contentPuzzleId ?? meta.puzzleId ?? puzzleNum;
  const normGuess = normalizeStr(opts.guess || '');

  if (!opts.guess) return;

  if (varState.checkedPlayers.has(normGuess)) {
    toast(
      _tKey('var_already_reviewed', `"${opts.guess}" was already reviewed by VAR!`, {
        guess: opts.guess,
      }),
      'info'
    );
    return;
  }

  if (varState.tokens <= 0 || varState.successfulUses >= varState.maxSuccess) {
    toast(_tKey('var_no_checks_left', ''), 'error');
    return;
  }

  // Consume token while review is in flight
  varState.tokens = 0;
  // Mark this player as reviewed for this match (strictly 1 time per player per game)
  varState.checkedPlayers.add(normGuess);
  refreshAllWrongGuessVarButtons();

  // Build Loading Modal DOM
  const modalBackdrop = $el('div');
  modalBackdrop.className = 'fa-var-modal-backdrop';

  const modalCard = $el('div');
  modalCard.className = 'fa-var-modal-card';
  const varT = uiT;
  const M7 = "font-family:'Space Grotesk',monospace;font-weight:700;text-transform:uppercase;";
  const FX = 'display:flex;align-items:center;';

  modalCard.innerHTML =
    `<div style="${FX}justify-content:space-between;margin-bottom:12px;">` +
    `<div style="${FX}gap:8px;">${faIconSvg(ICON_LIVE_TV, 20, '', 'color:#39ff14;')}` +
    `<span style="${M7}font-size:0.75rem;color:#39ff14;letter-spacing:0.08em;">${varT('var_official_review', '')}</span></div>` +
    `<span class="fa-var-badge" id="var-modal-badge">${varT('var_in_review_badge', '')}</span></div>` +
    `<div style="margin-bottom:14px;"><h3 style="font-family:'Anton',Impact,sans-serif;font-size:1.5rem;text-transform:uppercase;letter-spacing:0.03em;margin:0;line-height:1.1;color:#fff;" id="var-modal-title">${varT('var_check_in_progress', '')}</h3>` +
    `<p style="margin:4px 0 0;font-size:0.82rem;color:#a3a3a3;">${varT('var_appealing', '')} <strong id="var-appeal-guess" style="color:#fff;"></strong></p></div>` +
    `<div class="fa-var-monitor" id="var-monitor"><div class="fa-var-scanlines"></div><div class="fa-var-rec-badge"><span class="fa-var-rec-dot"></span><span>${varT('var_room_live', '')}</span></div>` +
    `<img class="fa-var-gif" id="var-gif-img" src="" alt="${varT('var_replay_alt', '')}" style="display:none;" />` +
    `<div id="var-gif-spinner" style="${FX}flex-direction:column;gap:8px;color:#666;">${faIconSvg(ICON_ROTATE_RIGHT, 28, 'animate-spin', 'color:#39ff14;')}` +
    `<span style="font-size:0.7rem;font-family:'Space Grotesk',monospace;letter-spacing:0.05em;color:#888;">${varT('var_loading_replay', '')}</span></div></div>` +
    `<div class="fa-var-pulse-bar" id="var-pulse-bar"><div class="fa-var-pulse-bar-fill"></div></div>` +
    `<div id="var-status-box" style="text-align:center;margin-top:8px;"><p id="var-status-text" style="margin:0;font-size:0.8rem;font-weight:600;color:#a3a3a3;font-family:'Space Grotesk',monospace;letter-spacing:0.04em;">${varT('var_status_connecting', '')}</p></div>` +
    `<div id="var-action-container" style="display:none;margin-top:16px;text-align:center;"><button id="var-dismiss-btn" style="width:100%;padding:12px;border-radius:10px;font-weight:700;font-family:'Space Grotesk',sans-serif;text-transform:uppercase;letter-spacing:0.05em;cursor:pointer;transition:all 0.2s;">${varT('var_continue_match', '')}</button></div>`;

  const appealGuessEl = modalCard.querySelector('#var-appeal-guess');
  if (appealGuessEl) appealGuessEl.textContent = String(opts.guess);

  modalBackdrop.appendChild(modalCard);
  document.body.appendChild(modalBackdrop);

  let varModalClosed = false;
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
    modalBackdrop.style.opacity = '0';
    modalBackdrop.style.transition = 'opacity 0.2s ease-out';
    setTimeout(() => modalBackdrop.remove(), 200);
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
  if (hasConsent) {
    payload.visitorId = getVisitorId();
    payload.sessionId = getSessionId();
  } else {
    payload.varClientToken = ephemeralVarToken;
  }

  const baseTrack = { gameId, puzzleNum, puzzleId, guess: opts.guess };
  let hasTrackedVarDecision = false;
  trackEvent('var_appeal', {
    ...baseTrack,
    extraDetails: `theme: ${opts.theme || ''} | context: ${opts.context || ''}`,
  });

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = setTimeout(() => controller?.abort(), 35000);

  fetch(FEEDBACK_WEBHOOK_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload),
    signal: controller?.signal,
  })
    .then((res) => {
      clearTimeout(timeoutId);
      return res.text();
    })
    .then((text) => {
      clearInterval(msgInterval);
      let data;
      try {
        data = JSON.parse(text);
        if (!data || typeof data !== 'object') throw 0;
      } catch (jsonErr) {
        console.warn('VAR:', text);
        return renderDecision(
          {
            accepted: false,
            isError: true,
            reason: varT('var_invalid_response', 'VAR error.'),
          },
          'error: invalid_json'
        );
      }
      renderDecision(data);
    })
    .catch((err) => {
      clearTimeout(timeoutId);
      console.error('VAR:', err);
      clearInterval(msgInterval);
      const isTimeout = err?.name === 'AbortError';
      renderDecision(
        {
          accepted: false,
          isError: true,
          reason: varT(isTimeout ? 'var_timeout_error' : 'var_connection_error', 'VAR error.'),
        },
        isTimeout ? 'error: timeout' : 'error: unable to reach VAR review server'
      );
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

    const renderVarBox = (boxStyle, color, icon, heading, reason, note) => {
      if (!statusTextEl) return;
      statusTextEl.textContent = '';
      const mk = (tag, st, txt, cls) => {
        const el = $el(tag);
        if (cls) el.className = cls;
        if (st) el.setAttribute('style', st);
        if (txt !== undefined) el.textContent = txt;
        return el;
      };
      const box = mk(
        'div',
        `${boxStyle}border-radius:10px;padding:14px;margin-top:8px;text-align:left;`
      );
      if (icon) {
        const row = mk('div', `${FX}gap:6px;margin-bottom:6px;`);
        row.innerHTML = faIconSvg(icon, 16, 'shrink-0', `color:${color}`);
        row.appendChild(
          mk(
            'span',
            `color:${color};font-weight:700;font-size:0.75rem;text-transform:uppercase;letter-spacing:0.05em;`,
            heading
          )
        );
        box.appendChild(row);
      } else {
        box.appendChild(
          mk(
            'div',
            `${M7}color:${color};font-size:0.75rem;letter-spacing:0.05em;margin-bottom:6px;`,
            heading
          )
        );
      }
      box.appendChild(
        mk(
          'p',
          `margin:0 0 ${note ? 6 : 0}px 0;color:#e5e2e1;font-size:0.82rem;line-height:1.45;font-family:system-ui,sans-serif;`,
          reason
        )
      );
      if (note) {
        box.appendChild(
          mk('div', `${M7}font-size:0.68rem;color:#39ff14;letter-spacing:0.05em;`, note)
        );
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
        titleEl.style.color = '#39ff14';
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
        'background:rgba(57,255,20,0.12);border:1px solid rgba(57,255,20,0.35);',
        '#39ff14',
        ICON_CHECK_CIRCLE,
        varT('var_appeal_upheld', ''),
        acceptedReason,
        tokenStatusNote
      );

      if (dismissBtn) {
        dismissBtn.textContent = varT('var_continue_match', 'CONTINUE');
        Object.assign(dismissBtn.style, {
          background: '#39ff14',
          color: '#000',
          border: 'none',
          boxShadow: '0 0 15px rgba(57,255,20,0.35)',
        });
      }
      FootyAnnouncer.announce(
        varT('a11y_var_accepted', { reason: acceptedReason }, acceptedReason),
        'polite'
      );
    } else if (isTechnicalError) {
      const isRateLimited = result.rateLimited === true;
      const isDailyLimit = isRateLimited && result.rateLimitScope === 'daily';
      modalCard.classList.add('var-error');
      varState.tokens = 1;
      varState.checkedPlayers.delete(normGuess);
      if (badgeEl) badgeEl.textContent = varT('var_left_badge', { count: 1 }, '1 left');
      if (titleEl) {
        titleEl.textContent = isRateLimited
          ? varT('var_rate_limit_title', 'VAR RATE LIMITED')
          : varT('var_unavailable_title', 'VAR UNAVAILABLE');
        Object.assign(titleEl.style, {
          color: '#f59e0b',
          fontStyle: 'italic',
          textShadow: '0 0 14px rgba(245, 158, 11, 0.35)',
        });
      }
      if (monitorEl) {
        monitorEl.innerHTML =
          `<div class="fa-var-scanlines"></div><div class="fa-var-rec-badge" style="color:#a3a3a3;"><span class="fa-var-rec-dot" style="background:#f59e0b;animation:none;"></span><span>${varT('var_paused_replay', 'PAUSED • REPLAY')}</span></div>` +
          `<div style="${FX}flex-direction:column;justify-content:center;gap:8px;padding:24px 12px;z-index:1;"><div style="width:40px;height:40px;border-radius:9999px;background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.12);${FX}justify-content:center;color:#9ca3af;"><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 5h4v14H6V5zm8 0h4v14h-4V5z"></path></svg></div>` +
          `<span style="${M7}font-size:0.65rem;letter-spacing:0.12em;color:#737373;">${varT('var_signal_interrupted', 'SIGNAL INTERRUPTED')}</span></div>`;
      }
      const errorHeading = isRateLimited
        ? varT('var_rate_limit_heading', 'TOO MANY VAR APPEALS')
        : varT('var_technical_error', 'TECHNICAL ERROR — TOKEN RESTORED');
      const errorReason = isDailyLimit
        ? varT('var_rate_limit_daily_reason', '')
        : isRateLimited
          ? varT('var_rate_limit_window_reason', '')
          : result.reason || varT('var_timeout_default', '');
      renderVarBox(
        'background:rgba(245,158,11,0.1);border:1px solid rgba(245,158,11,0.4);',
        '#f59e0b',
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
                retryBtn.textContent = varT('var_retry_countdown_btn', { sec }, `RETRY IN ${sec}s`);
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
              clearRetryCountdown();
              if (!varModalClosed) {
                varModalClosed = true;
                FootyDialog.close(modalBackdrop);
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
        titleEl.style.color = '#ff4d4d';
      }
      const rejectedReason = rejectedByClient
        ? varT(
            'var_challenge_failed_default',
            'The VAR ruling could not be verified against puzzle criteria and the on-pitch decision stands.'
          )
        : result.reason || varT('var_challenge_failed_default', '');
      renderVarBox(
        'background:rgba(255,77,77,0.1);border:1px solid rgba(255,77,77,0.3);',
        '#ff4d4d',
        ICON_CANCEL,
        varT('var_challenge_failed', ''),
        rejectedReason,
        ''
      );
      if (dismissBtn) {
        dismissBtn.textContent = varT('var_close_btn', 'CLOSE');
        Object.assign(dismissBtn.style, {
          background: '#222',
          color: '#fff',
          border: '1px solid rgba(255,255,255,0.15)',
        });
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
}

// ────────────────────────────────────────────────────────
// 6. FootyWrongGuesses — Wrong guess badge renderer
// ────────────────────────────────────────────────────────
/**
 * @param {string} sectionId   — ID of the wrapper section (hidden by default)
 * @param {string} containerId — ID of the flex container for badges
 */
export function FootyWrongGuesses(sectionId, containerId) {
  let section = $id(sectionId);
  let container = $id(containerId);

  // Auto-correct if arguments were passed in reverse
  if (
    section &&
    typeof sectionId === 'string' &&
    sectionId.includes('container') &&
    typeof containerId === 'string' &&
    containerId.includes('section')
  ) {
    const tmp = section;
    section = container;
    container = tmp;
  }

  const entries = new Map();
  const varAppeals = new Map();
  const badgeElements = new Map();

  function parseEntry(item) {
    if (!item) return null;
    if (typeof item === 'object') {
      const label = String(item.Name || item.name || item.player_name || '').trim();
      const rawId = item.player_id ?? item.id;
      const id = (rawId != null && String(rawId).trim()) || null;
      const norm = label ? normalizeStr(label) : '';
      if (!norm && !id) return null;
      return { id, label: label || id, norm, key: id ? `id:${id}` : norm };
    }
    const label = String(item).trim();
    const norm = normalizeStr(label);
    if (!norm) return null;
    return { id: null, label, norm, key: norm };
  }

  function findMatchKey(parsed) {
    if (!parsed) return null;
    if (parsed.id !== null && entries.has(parsed.key)) return parsed.key;
    const isNumQuery = parsed.id !== null && /^\d+$/.test(parsed.id);
    let fallbackKey = null;
    entries.forEach((entry, k) => {
      if (parsed.id !== null && entry.id !== null) {
        if (entry.id === parsed.id) {
          fallbackKey = k;
        } else if (
          !(isNumQuery && /^\d+$/.test(entry.id)) &&
          parsed.norm &&
          entry.norm === parsed.norm
        ) {
          fallbackKey = k;
        }
      } else if (parsed.norm && entry.norm === parsed.norm) {
        fallbackKey = k;
      }
    });
    return fallbackKey;
  }

  function renderBadgeVarButton(badge, entryKey) {
    if (!badge) return;
    const existingBtn = badge.querySelector?.('.fa-wrong-var-btn') || null;
    const appealOpts = varAppeals.get(entryKey);
    const entry = entries.get(entryKey);
    const varNorm = (entry && entry.norm) || entryKey;
    const eligible = Boolean(appealOpts) && canAppealGuessWithVar(varNorm);

    if (!eligible) {
      existingBtn?.remove?.();
      badge.classList?.remove('has-var-action');
      return;
    }

    badge.classList?.add('has-var-action');
    if (existingBtn) return;

    const btn = $el('button');
    btn.type = 'button';
    btn.className = 'fa-wrong-var-btn';
    btn.textContent = uiT('var_check_btn', 'Check VAR');
    btn.setAttribute?.(
      'aria-label',
      uiT('var_check_for_aria', { guess: appealOpts.guess }, `Check VAR for ${appealOpts.guess}`)
    );
    btn.addEventListener?.('click', (e) => {
      e.stopPropagation();
      document.querySelectorAll('.fa-feedback-backdrop').forEach((el) => el.remove());
      const latestOpts = varAppeals.get(entryKey) || appealOpts;
      if (latestOpts) startVarReview(latestOpts);
    });
    badge.appendChild?.(btn);
  }

  this.has = (item) => {
    const parsed = parseEntry(item);
    return parsed ? findMatchKey(parsed) !== null : false;
  };

  this.getAll = () =>
    Array.from(entries.values()).map((e) =>
      e.id !== null ? { name: e.label, player_id: e.id } : e.norm
    );
  this.getGuesses = this.getAll;

  this.setVarAppeal = (item, appealOpts) => {
    if (!item || !appealOpts) return;
    const key = findMatchKey(parseEntry(item));
    if (!key) return;
    varAppeals.set(key, appealOpts);
    renderBadgeVarButton(badgeElements.get(key), key);
  };

  this.refreshVarButtons = () => {
    badgeElements.forEach((badge, key) => {
      renderBadgeVarButton(badge, key);
    });
  };

  this.restore = (list) => {
    if (Array.isArray(list)) {
      list.forEach((item) => {
        if (item) this.add(item);
      });
    }
  };

  this.add = (item, appealOpts) => {
    const parsed = parseEntry(item);
    if (!parsed) return;
    const existingKey = findMatchKey(parsed);
    if (existingKey !== null) {
      if (appealOpts) {
        this.setVarAppeal(item, appealOpts);
      }
      return;
    }
    entries.set(parsed.key, parsed);
    if (appealOpts) {
      varAppeals.set(parsed.key, appealOpts);
    }

    section?.classList.remove('hidden');
    const badge = $el('span');
    badge.className = 'fa-wrong-badge';
    if (badge.dataset) {
      badge.dataset.guessNorm = parsed.norm;
      badge.dataset.guessKey = parsed.key;
    } else {
      badge._guessNorm = parsed.norm;
      badge._guessKey = parsed.key;
    }

    if (typeof badge.appendChild === 'function') {
      const nameSpan = $el('span');
      nameSpan.className = 'fa-wrong-badge-name';
      nameSpan.textContent = parsed.label;
      badge.appendChild(nameSpan);
    } else {
      badge.textContent = parsed.label;
    }

    badgeElements.set(parsed.key, badge);
    renderBadgeVarButton(badge, parsed.key);
    container?.appendChild(badge);
  };

  this.delete = (item) => {
    const parsed = parseEntry(item);
    if (!parsed) return;
    const key = findMatchKey(parsed);
    if (!key) return;
    const removed = entries.get(key);
    entries.delete(key);
    varAppeals.delete(key);
    badgeElements.delete(key);

    if (container) {
      const badges = container.querySelectorAll('.fa-wrong-badge');
      badges.forEach((b) => {
        const badgeKey = (b.dataset && b.dataset.guessKey) || b._guessKey;
        const badgeNorm =
          (b.dataset && b.dataset.guessNorm) || b._guessNorm || normalizeStr(b.textContent);
        if (badgeKey ? badgeKey === key : removed && badgeNorm === removed.norm) {
          b.remove();
        }
      });
    }
    if (entries.size === 0 && section) {
      section.classList.add('hidden');
    }
  };
  this.remove = this.delete;

  this.clear = () => {
    entries.clear();
    varAppeals.clear();
    badgeElements.clear();
    if (container) container.innerHTML = '';
    section?.classList.add('hidden');
  };

  activeWrongGuessesInstances.add(this);
}

export function resolveOverridePlayerId(ov, list, opts) {
  if (!ov || typeof ov !== 'object') return null;
  const idOf = (v) => {
    const s = String(v ?? '').trim();
    return s && s !== '0' ? (typeof v === 'string' ? s : v) : null;
  };
  let id = idOf(ov.player_id);
  if (id !== null) return id;
  const raw = String(ov.player_name || '').trim();
  const name = normalizeStr(raw);
  if (!name) return null;
  const nat = normalizeStr(opts?.nationality || ov.nationality);
  const scan = (arr) => {
    for (const p of arr || []) {
      const pid = idOf(p?.player_id);
      if (pid === null || normalizeStr(p.Name || p.name) !== name) continue;
      if (!nat || normalizeStr(p.Nationality || p.nationality) === nat) return pid;
      id ??= pid;
    }
    return id;
  };
  const cat = opts?.catalog || (typeof window !== 'undefined' && window.FootyUI?.FootyCatalog);
  return (
    scan(list) ??
    (nat ? scan(cat?.getLoadedItems?.('players')) : null) ??
    idOf(cat?.findCached?.('players', raw)?.player_id)
  );
}
