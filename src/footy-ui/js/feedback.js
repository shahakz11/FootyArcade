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

  const reportBugPath = isEs ? '/es/report-bug' : '/report-bug';
  const contactPath = isEs ? '/es/contact' : '/contact';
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
    const puzzleNum = prefill.puzzleNum !== undefined ? prefill.puzzleNum : meta.puzzleNum;
    const puzzleId = prefill.puzzleId !== undefined ? prefill.puzzleId : meta.puzzleId;
    const isBackInTime =
      prefill.isBackInTime !== undefined
        ? Boolean(prefill.isBackInTime)
        : Boolean(meta.isBackInTime);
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
      if (isGamePage) {
        const parts = [getGameDisplayName(gameId)];
        if (puzzleNum) parts.push(`Puzzle #${puzzleNum}`);
        if (isBackInTime) parts.push(t('feedback_archive_badge', isEs ? 'Archivo' : 'Archive'));
        if (guess)
          parts.push(`${t('feedback_guess_label', isEs ? 'Respuesta' : 'Guess')}: ${guess}`);
        contextPillEl.textContent = parts.join(' · ');
        contextPillEl.classList.remove('hidden');
        if (subtitleEl) subtitleEl.classList.add('hidden');
      } else {
        contextPillEl.textContent = '';
        contextPillEl.classList.add('hidden');
        if (subtitleEl) subtitleEl.classList.remove('hidden');
      }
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
  const closeBtn = modal.querySelector('#fa-feedback-close');
  const closeModal = () => {
    modal.classList.add('hidden');
    FootyDialog.close(modal);
  };
  if (closeBtn) closeBtn.addEventListener('click', closeModal);

  // Open modal helper
  const openFeedbackModal = (prefillOrTrigger) => {
    const isElement =
      prefillOrTrigger &&
      typeof prefillOrTrigger === 'object' &&
      typeof prefillOrTrigger.nodeType === 'number';
    const prefill = isElement ? { triggerEl: prefillOrTrigger } : prefillOrTrigger || {};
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
  const form = modal.querySelector('#fa-feedback-form');
  const submitBtn = modal.querySelector('#fa-feedback-submit');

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

  if (retryBtn) {
    retryBtn.addEventListener('click', () => {
      submitFeedback();
    });
  }
}
