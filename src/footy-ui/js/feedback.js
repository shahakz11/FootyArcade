// User feedback modal and webhook submission
import { $id, $el, FEEDBACK_WEBHOOK_URL, isSpanishLocale, _tKey } from './core.js';
import { getGameDisplayName } from './registry.js';
import { FootyDialog } from './accessibility.js';
import { toast } from './notifications.js';
import { FootyConsent } from './consent.js';
import { getActiveGameMetadata, getVisitorId, getSessionId, trackEvent } from './analytics.js';

let openFeedbackModalHandler = null;

export async function submitFeedbackPayload(rawPayload) {
  const isEs = isSpanishLocale();
  const host = window.location.hostname;
  const path = window.location.pathname;
  if (host !== 'playmaker.best' && host !== 'www.playmaker.best') {
    toast(
      isEs
        ? 'Los comentarios solo se envían en el sitio oficial.'
        : 'Feedback is only submitted on the live site.',
      'info'
    );
    return { skipped: true, reason: 'non_production_host' };
  }
  if (path.includes('/templates/') || path.endsWith('_template.html')) {
    return { skipped: true, reason: 'template_path' };
  }

  const hasConsent = FootyConsent.getConsent() === 'granted';
  const payload = Object.assign(
    {
      type: 'feedback',
      url: window.location.href,
      timestamp: new Date().toISOString(),
    },
    rawPayload
  );

  if (hasConsent) {
    payload.visitorId = getVisitorId();
    payload.sessionId = getSessionId();
  } else {
    delete payload.visitorId;
    delete payload.sessionId;
  }

  if (!FEEDBACK_WEBHOOK_URL || FEEDBACK_WEBHOOK_URL.includes('XXXX')) {
    throw new Error('Webhook URL not configured');
  }

  const res = await fetch(FEEDBACK_WEBHOOK_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/plain;charset=utf-8',
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }

  const responseText = await res.text();
  let data;
  try {
    data = JSON.parse(responseText);
  } catch (parseErr) {
    throw new Error('Invalid JSON response', { cause: parseErr });
  }

  if (!data || data.status !== 'success') {
    throw new Error((data && (data.message || data.reason)) || 'Feedback was not saved');
  }

  return { ok: true, data, payload };
}

export function openFeedback(prefill) {
  if (typeof openFeedbackModalHandler !== 'function') {
    initFeedbackSystem();
  }
  if (typeof openFeedbackModalHandler === 'function') {
    openFeedbackModalHandler(prefill || {});
  }
}

export function initFeedbackSystem() {
  if ($id('fa-feedback-modal')) {
    return;
  }
  const isEs = isSpanishLocale();
  const t = _tKey;

  // Create feedback trigger (docked in footer on <1024px, fixed bottom-left on >=1024px)
  const trigger = $el('button');
  trigger.type = 'button';
  trigger.className = 'fa-feedback-trigger';
  trigger.id = 'fa-feedback-btn';
  trigger.innerHTML = `
          <span class="material-symbols-outlined" style="font-size: 18px" aria-hidden="true">rate_review</span>
          <span>${t('feedback', isEs ? 'Comentarios' : 'Feedback')}</span>
      `;
  const dock = $el('div');
  dock.className = 'fa-feedback-dock';
  dock.appendChild(trigger);

  const feedbackHost =
    (typeof document.querySelector === 'function'
      ? document.querySelector('footer') || document.querySelector('main')
      : null) || document.body;
  if (feedbackHost && typeof feedbackHost.appendChild === 'function') {
    feedbackHost.appendChild(dock);
  }

  const localePrefix = isEs ? '/es' : '';
  const reportBugPath = `${localePrefix}/report-bug`;
  const contactPath = `${localePrefix}/contact`;
  const reportBugLinkText = t(
    'feedback_report_bug_link',
    isEs ? 'Reportar un error' : 'Report a Bug'
  );
  const contactLinkText = t('feedback_contact_link', isEs ? 'Contacto' : 'Contact Us');
  const submitLabel = t('feedback_submit_btn', isEs ? 'ENVIAR REPORTE' : 'SUBMIT REPORT');
  const submittingLabel = t('feedback_submitting_btn', isEs ? 'ENVIANDO...' : 'SUBMITTING...');

  // Create modal
  const modal = $el('div');
  modal.className = 'fa-feedback-modal-backdrop hidden';
  modal.id = 'fa-feedback-modal';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-labelledby', 'fa-feedback-title');
  const lblCls =
    'block text-[10px] font-mono uppercase tracking-widest text-on-surface-variant mb-1.5';
  const cats = [
    ['Wrong / Missing Answer', 'feedback_cat_wrong_answer'],
    ['Player / Transfer Data Error', 'feedback_cat_data_error'],
    ['Bug Report', 'feedback_cat_bug_report'],
    ['Suggestion', 'feedback_cat_suggestion'],
    ['General Contact', 'feedback_cat_general_contact'],
  ];
  modal.innerHTML =
    `<div class="fa-feedback-modal-card">` +
    `<button id="fa-feedback-close" aria-label="${t('feedback_close_aria', 'Close')}" class="absolute top-4 right-4 text-on-surface-variant hover:text-white transition-colors" type="button"><span class="material-symbols-outlined text-2xl" aria-hidden="true">close</span></button>` +
    `<h2 id="fa-feedback-title" class="font-headline text-2xl text-accent uppercase italic tracking-wide mb-2">${t('feedback_modal_title_puzzle', '')}</h2>` +
    `<div id="fa-feedback-context-pill" class="fa-feedback-context-pill hidden" aria-live="polite"></div>` +
    `<p id="fa-feedback-subtitle" class="text-on-surface-variant text-xs mb-4">${t('feedback_modal_subtitle', '')}</p>` +
    `<form id="fa-feedback-form" class="space-y-4 text-left">` +
    `<div><label for="fa-feedback-category" class="${lblCls}">${t('feedback_category_label', 'Category')}</label>` +
    `<select id="fa-feedback-category" class="fa-feedback-input" style="color-scheme: dark;" required>${cats.map(([v, k]) => `<option value="${v}">${t(k, v)}</option>`).join('')}</select></div>` +
    `<div><label for="fa-feedback-message" class="${lblCls}">${t('feedback_message_label', 'Message')}</label>` +
    `<textarea id="fa-feedback-message" rows="3" class="fa-feedback-input" placeholder="${t('feedback_message_placeholder', '')}" required></textarea></div>` +
    `<div><label for="fa-feedback-email" class="${lblCls}">${t('feedback_email_label', 'Email')}</label>` +
    `<input type="email" id="fa-feedback-email" class="fa-feedback-input" placeholder="${t('feedback_email_placeholder', '')}"></div>` +
    `<div id="fa-feedback-error" class="fa-feedback-error hidden" role="alert"><span id="fa-feedback-error-msg"></span><button type="button" id="fa-feedback-retry" class="fa-feedback-retry-btn">${isEs ? 'REINTENTAR' : 'RETRY'}</button></div>` +
    `<div class="pt-1"><button type="submit" id="fa-feedback-submit" class="w-full py-3 bg-accent text-black font-headline text-lg uppercase italic rounded-xl hover:brightness-110 active:scale-95 transition-all flex items-center justify-center gap-2">${submitLabel}</button></div></form>` +
    `<p class="fa-feedback-secondary-links"><a id="fa-feedback-report-bug-link" href="${reportBugPath}">${reportBugLinkText}</a><span aria-hidden="true"> · </span><a id="fa-feedback-contact-link" href="${contactPath}">${contactLinkText}</a></p></div>`;
  document.body.appendChild(modal);

  const fq = (s) => modal.querySelector(`#fa-feedback-${s}`);
  const [
    titleEl,
    subtitleEl,
    contextPillEl,
    reportBugLinkEl,
    categoryEl,
    messageEl,
    emailEl,
    errorBox,
    errorMsgEl,
    retryBtn,
    closeBtn,
    form,
    submitBtn,
  ] = [
    'title',
    'subtitle',
    'context-pill',
    'report-bug-link',
    'category',
    'message',
    'email',
    'error',
    'error-msg',
    'retry',
    'close',
    'form',
    'submit',
  ].map(fq);

  let activeFeedbackContext = {
    gameId: 'lobby',
    puzzleNum: 0,
    puzzleId: 0,
    isBackInTime: false,
    guess: '',
  };

  const setFeedbackStatus = (msg, isInfo) => {
    if (errorMsgEl) errorMsgEl.textContent = msg;
    if (errorBox) {
      errorBox.classList[isInfo ? 'add' : 'remove']('fa-feedback-error--info');
      errorBox.setAttribute('role', isInfo ? 'status' : 'alert');
      errorBox.classList[msg ? 'remove' : 'add']('hidden');
    }
    if (retryBtn) retryBtn.classList[isInfo ? 'add' : 'remove']('hidden');
  };

  const clearFeedbackError = () => setFeedbackStatus('', false);
  const showFeedbackError = (msg) => setFeedbackStatus(msg, false);
  const showFeedbackNotice = (msg) => setFeedbackStatus(msg, true);

  const syncContextUI = (prefillOpts) => {
    const meta = getActiveGameMetadata();
    const prefill = prefillOpts && typeof prefillOpts === 'object' ? prefillOpts : {};
    const gameId = prefill.gameId || meta.gameId || 'lobby';
    const puzzleNum = prefill.puzzleNum ?? meta.puzzleNum;
    const puzzleId = prefill.puzzleId ?? meta.puzzleId;
    const isBackInTime = Boolean(prefill.isBackInTime ?? meta.isBackInTime);
    const guess = typeof prefill.guess === 'string' ? prefill.guess.trim() : '';

    activeFeedbackContext = { gameId, puzzleNum, puzzleId, isBackInTime, guess };

    const isGamePage = Boolean(gameId && gameId !== 'lobby');
    if (titleEl) {
      titleEl.textContent = isGamePage
        ? t(
            'feedback_modal_title_puzzle',
            isEs ? 'REPORTAR PROBLEMA DEL PUZZLE' : 'REPORT PUZZLE ISSUE'
          )
        : t('feedback_modal_title_general', isEs ? 'ENVIAR COMENTARIOS' : 'SEND FEEDBACK');
    }

    if (contextPillEl) {
      contextPillEl.textContent = isGamePage
        ? [
            getGameDisplayName(gameId),
            puzzleNum && `Puzzle #${puzzleNum}`,
            isBackInTime && t('feedback_archive_badge', isEs ? 'Archivo' : 'Archive'),
            guess && `${t('feedback_guess_label', isEs ? 'Respuesta' : 'Guess')}: ${guess}`,
          ]
            .filter(Boolean)
            .join(' · ')
        : '';
      contextPillEl.classList[isGamePage ? 'remove' : 'add']('hidden');
      if (subtitleEl) subtitleEl.classList[isGamePage ? 'add' : 'remove']('hidden');
    }

    if (reportBugLinkEl) {
      const params = new URLSearchParams();
      if (isGamePage) params.set('game', gameId);
      if (puzzleNum) params.set('puzzle', String(puzzleNum));
      if (guess) params.set('guess', guess);
      if (isBackInTime) params.set('backInTime', '1');
      const qs = params.toString();
      reportBugLinkEl.setAttribute('href', qs ? `${reportBugPath}?${qs}` : reportBugPath);
    }

    if (categoryEl) {
      const desiredCategory =
        prefill.category || (isGamePage ? 'Wrong / Missing Answer' : 'Bug Report');
      const hasOption = Array.from(categoryEl.options).some((opt) => opt.value === desiredCategory);
      if (hasOption) {
        categoryEl.value = desiredCategory;
      }
    }

    if (messageEl && typeof prefill.message === 'string' && prefill.message.trim()) {
      messageEl.value = prefill.message;
    }
  };

  // Close modal
  const closeModal = () => {
    modal.classList.add('hidden');
    FootyDialog.close(modal);
  };
  if (closeBtn) closeBtn.addEventListener('click', closeModal);

  // Open modal helper
  const openFeedbackModal = (prefillOrTrigger) => {
    const prefill =
      prefillOrTrigger && typeof prefillOrTrigger.nodeType === 'number'
        ? { triggerEl: prefillOrTrigger }
        : prefillOrTrigger || {};
    clearFeedbackError();
    syncContextUI(prefill);
    modal.classList.remove('hidden');
    FootyDialog.open(modal, {
      labelledBy: 'fa-feedback-title',
      triggerEl: prefill.triggerEl || trigger,
      onRequestClose: closeModal,
    });
    trackEvent('feedback_open', {
      extraDetails: activeFeedbackContext.gameId !== 'lobby' ? activeFeedbackContext.gameId : '',
    });
  };

  openFeedbackModalHandler = openFeedbackModal;

  trigger.addEventListener('click', () => openFeedbackModal({ triggerEl: trigger }));

  document.querySelectorAll('[data-action="open-feedback"]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      if (e && e.preventDefault) e.preventDefault();
      const btnPrefill = { triggerEl: btn };
      const attrCat = btn.getAttribute('data-feedback-category');
      if (attrCat) btnPrefill.category = attrCat;
      openFeedbackModal(btnPrefill);
    });
  });

  // Close on background click
  modal.addEventListener('click', (e) => {
    if (e.target === modal) {
      closeModal();
    }
  });

  // Submit form
  const submitFeedback = async () => {
    const category = categoryEl ? categoryEl.value : 'Bug Report';
    const message = messageEl ? messageEl.value : '';
    const email = emailEl ? emailEl.value : '';

    const meta = getActiveGameMetadata();
    const {
      gameId = meta.gameId || 'lobby',
      puzzleNum = meta.puzzleNum,
      puzzleId = meta.puzzleId,
      isBackInTime = meta.isBackInTime,
      guess = '',
    } = activeFeedbackContext;

    clearFeedbackError();
    submitBtn.disabled = true;
    if (retryBtn) retryBtn.disabled = true;
    submitBtn.textContent = submittingLabel;

    try {
      const result = await submitFeedbackPayload({
        category,
        message,
        email,
        gameId,
        puzzleNum,
        puzzleId,
        isBackInTime,
        guess,
      });
      if (result && result.skipped) {
        const previewNotice = t(
          'feedback_preview_notice',
          isEs
            ? 'Modo vista previa: los reportes solo se envían desde playmaker.best.'
            : 'Preview mode: reports are only sent to the live sheet from playmaker.best.'
        );
        showFeedbackNotice(previewNotice);
        return;
      }

      clearFeedbackError();
      toast(isEs ? '¡Reporte enviado! Muchas gracias.' : 'Report submitted! Thank you.', 'success');
      trackEvent('feedback_submit', { extraDetails: category });
      if (messageEl) messageEl.value = '';
      if (emailEl) emailEl.value = '';
      closeModal();
    } catch (err) {
      console.error('Feedback:', err);
      const fallbackError = isEs
        ? 'No se pudieron enviar tus comentarios. Conservamos tu mensaje — intenta de nuevo.'
        : 'Could not send feedback. Your message was preserved — please try again.';
      showFeedbackError(fallbackError);
      toast(
        isEs
          ? 'Error al enviar comentarios. Por favor intenta de nuevo.'
          : 'Error submitting feedback. Please try again.',
        'error'
      );
    } finally {
      submitBtn.disabled = false;
      if (retryBtn) retryBtn.disabled = false;
      submitBtn.textContent = submitLabel;
    }
  };

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    submitFeedback();
  });

  if (retryBtn) retryBtn.addEventListener('click', submitFeedback);
}

function bindSupportFormOnce(id) {
  const form = $id(id);
  if (
    !form ||
    typeof form.addEventListener !== 'function' ||
    form.dataset?.supportFormBound === '1' ||
    form._faSupportFormBound
  ) {
    return null;
  }
  if (form.dataset) form.dataset.supportFormBound = '1';
  form._faSupportFormBound = true;
  return form;
}

function getLocationSearchParams() {
  if (typeof URLSearchParams === 'function') {
    return new URLSearchParams(window.location?.search || '');
  }
  return { get: () => null };
}

function selectIfValid(selectEl, value) {
  if (value && selectEl?.options && Array.from(selectEl.options).some((o) => o.value === value)) {
    selectEl.value = value;
  }
}

function resolveSubmitFeedbackFn() {
  if (
    typeof window !== 'undefined' &&
    typeof window.FootyUI?.submitFeedbackPayload === 'function'
  ) {
    return window.FootyUI.submitFeedbackPayload;
  }
  return typeof submitFeedbackPayload === 'function' ? submitFeedbackPayload : null;
}

export function initContactForm() {
  const form = bindSupportFormOnce('contact-form');
  if (!form) return;

  const isEs = isSpanishLocale();
  const categoryEl = $id('contact-category');
  const emailEl = $id('contact-email');
  const messageEl = $id('contact-message');
  const statusEl = $id('contact-status');
  const submitBtn = $id('contact-submit');

  const params = getLocationSearchParams();
  const qGame = params.get('game') || '';
  const qPuzzle = params.get('puzzle') || '';
  selectIfValid(categoryEl, params.get('category') || '');

  const showStatus = (msg, isError) => {
    if (!statusEl) return;
    statusEl.textContent = msg;
    if (statusEl.classList) {
      statusEl.classList.remove(
        'hidden',
        'text-accent',
        'border-accent/40',
        'bg-accent/10',
        'text-red-400',
        'border-red-400/40',
        'bg-red-500/10'
      );
      if (isError) {
        statusEl.classList.add('text-red-400', 'border-red-400/40', 'bg-red-500/10');
      } else {
        statusEl.classList.add('text-accent', 'border-accent/40', 'bg-accent/10');
      }
    }
  };

  const emptyMsg = isEs
    ? 'Por favor escribe tu mensaje antes de enviar.'
    : 'Please enter your message before submitting.';
  const successMsg = isEs
    ? '¡Mensaje recibido! Gracias por contactar con Playmaker.'
    : 'Message received! Thank you for contacting Playmaker.';
  const errorMsg = isEs
    ? 'No pudimos enviar tu mensaje ahora. Inténtalo de nuevo en unos instantes.'
    : 'Could not send your message right now. Please try again shortly.';

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const message = String(messageEl?.value || '').trim();
    if (!message) {
      showStatus(emptyMsg, true);
      if (messageEl && typeof messageEl.focus === 'function') messageEl.focus();
      return;
    }
    if (submitBtn) submitBtn.disabled = true;
    const payload = {
      category: categoryEl ? categoryEl.value : 'General Contact',
      message,
      email: String(emailEl?.value || '').trim(),
      gameId: qGame,
      puzzleNum: qPuzzle ? parseInt(qPuzzle, 10) || qPuzzle : '',
    };
    const submitFn = resolveSubmitFeedbackFn();
    const sendPromise = submitFn
      ? submitFn(payload)
      : Promise.resolve({ ok: true, simulated: true });

    sendPromise
      .then(() => {
        showStatus(successMsg, false);
        const trackParams = { extraDetails: payload.category };
        if (payload.gameId) trackParams.gameId = payload.gameId;
        if (payload.puzzleNum !== '') trackParams.puzzleNum = payload.puzzleNum;
        trackEvent('feedback_submit', trackParams);
        if (messageEl) messageEl.value = '';
      })
      .catch(() => {
        showStatus(errorMsg, true);
      })
      .finally(() => {
        if (submitBtn) submitBtn.disabled = false;
      });
  });
}

export function initReportBugForm() {
  const form = bindSupportFormOnce('report-bug-form');
  if (!form) return;

  const isEs = isSpanishLocale();
  const t = _tKey;
  const params = getLocationSearchParams();
  const gameEl = $id('rb-game');
  const puzzleEl = $id('rb-puzzle');
  const categoryEl = $id('rb-category');
  const guessEl = $id('rb-guess');
  const messageEl = $id('rb-message');
  const emailEl = $id('rb-email');
  const pillEl = $id('rb-context-pill');
  const statusEl = $id('rb-status');
  const submitBtn = $id('rb-submit');

  const qGame = (params.get('game') || params.get('gameId') || '').trim();
  const qPuzzle = (params.get('puzzle') || params.get('puzzleNum') || '').trim();
  const qPuzzleId = (params.get('puzzleId') || '').trim();
  const qGuess = (params.get('guess') || '').trim();
  const qCategory = (params.get('category') || '').trim();
  const isBackInTime = params.get('backInTime') === '1' || params.get('backInTime') === 'true';

  selectIfValid(gameEl, qGame);
  if (qPuzzle && puzzleEl && /^\d+$/.test(qPuzzle)) {
    puzzleEl.value = qPuzzle;
  }
  if (qGuess && guessEl) {
    guessEl.value = qGuess;
  }
  selectIfValid(categoryEl, qCategory);

  const archiveBadge = t('feedback_archive_badge', isEs ? 'Archivo' : 'Archive');
  const guessLabel = t('feedback_guess_label', isEs ? 'Respuesta' : 'Guess');
  const submitLabel = t('feedback_submit_btn', isEs ? 'ENVIAR REPORTE' : 'SUBMIT REPORT');
  const submittingLabel = t('feedback_submitting_btn', isEs ? 'ENVIANDO...' : 'SUBMITTING...');
  const previewNotice = t(
    'feedback_preview_notice',
    isEs
      ? 'Modo vista previa: los reportes solo se envían desde playmaker.best.'
      : 'Preview mode: reports are only sent to the live sheet from playmaker.best.'
  );
  const successMsg = isEs
    ? '¡Reporte enviado! Muchas gracias por ayudarnos a mejorar Playmaker.'
    : 'Report submitted! Thank you for helping keep Playmaker accurate.';
  const errorMsg = isEs
    ? 'No se pudo enviar el reporte. Conservamos tu mensaje — intenta de nuevo.'
    : 'Could not send your report right now. Your message was preserved — please try again.';

  const refreshContextPill = () => {
    if (!pillEl || !gameEl) return;
    const gid = gameEl.value;
    const pnum = String(puzzleEl?.value || '').trim();
    const guess = String(guessEl?.value || '').trim();
    if (gid && gid !== 'lobby') {
      const label =
        gameEl.options && gameEl.options[gameEl.selectedIndex]
          ? gameEl.options[gameEl.selectedIndex].textContent
          : gid;
      const parts = [label];
      if (pnum) parts.push(`Puzzle #${pnum}`);
      if (isBackInTime) parts.push(archiveBadge);
      if (guess) parts.push(`${guessLabel}: ${guess}`);
      pillEl.textContent = parts.join(' · ');
      if (pillEl.classList) pillEl.classList.remove('hidden');
    } else {
      pillEl.textContent = '';
      if (pillEl.classList) pillEl.classList.add('hidden');
    }
  };

  refreshContextPill();
  if (typeof gameEl?.addEventListener === 'function') {
    gameEl.addEventListener('change', refreshContextPill);
  }
  if (typeof puzzleEl?.addEventListener === 'function') {
    puzzleEl.addEventListener('input', refreshContextPill);
  }
  if (typeof guessEl?.addEventListener === 'function') {
    guessEl.addEventListener('input', refreshContextPill);
  }

  const showStatus = (text, ok) => {
    if (!statusEl) return;
    statusEl.textContent = text;
    statusEl.className = ok
      ? 'rounded-xl p-3 text-xs font-mono bg-accent/10 border border-accent/40 text-accent'
      : 'rounded-xl p-3 text-xs font-mono bg-red-500/10 border border-red-500/40 text-red-300';
  };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = submittingLabel;
    }
    if (statusEl) statusEl.className = 'hidden';

    const rawPuzzle = String(puzzleEl?.value || '').trim();
    const parsedPuzzle = rawPuzzle ? parseInt(rawPuzzle, 10) : 0;
    const parsedPuzzleId =
      qPuzzleId && /^\d+$/.test(qPuzzleId) ? parseInt(qPuzzleId, 10) : parsedPuzzle;

    try {
      const submitFn = resolveSubmitFeedbackFn() || submitFeedbackPayload;
      const res = await submitFn({
        category: categoryEl ? categoryEl.value : 'Bug Report',
        message: messageEl ? messageEl.value : '',
        email: emailEl ? emailEl.value : '',
        gameId: (gameEl && gameEl.value) || 'lobby',
        puzzleNum: parsedPuzzle,
        puzzleId: parsedPuzzleId,
        isBackInTime,
        guess: String(guessEl?.value || '').trim(),
      });
      if (res && res.skipped) {
        showStatus(previewNotice, true);
      } else {
        showStatus(successMsg, true);
        trackEvent('feedback_submit', {
          extraDetails: categoryEl ? categoryEl.value : 'Bug Report',
          gameId: (gameEl && gameEl.value) || 'report_bug',
          puzzleNum: parsedPuzzle,
          puzzleId: parsedPuzzleId,
          isBackInTime,
        });
        if (messageEl) messageEl.value = '';
        if (guessEl) guessEl.value = '';
        refreshContextPill();
      }
    } catch (err) {
      console.error('[ReportBug] Submission failed:', err);
      showStatus(errorMsg, false);
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = submitLabel;
      }
    }
  });
}

export function initSupportForms() {
  initContactForm();
  initReportBugForm();
}
