// User feedback modal and webhook submission
import '../css/lazy-tokens.css';
import '../css/modals.css';
import '../css/modal-shell.css';
import '../css/feedback-modal.css';
import {
  $id,
  $el,
  FEEDBACK_WEBHOOK_URL,
  getLocale,
  getLocalePrefix,
  _tKey,
  faIconSvg,
  ICON_RATE_REVIEW,
  ICON_CLOSE,
} from './core.js';
import { runtimeState } from './state.js';
import { getGameDisplayName } from './registry.js';
import { FootyDialog, setFieldInvalid } from './dialog.js';
import { toast } from './notifications.js';
import { FootyConsent } from './consent.js';
import { getActiveGameMetadata, getVisitorId, getSessionId, trackEvent } from './analytics.js';
import { fetchGasJson } from './gas-client.js';
export { trackOutreachReferralLanding } from './outreach-referral.js';

let openFeedbackModalHandler = null;
const _fbPick = (lang, en, es, pt) => (lang === 'pt' ? pt : lang === 'es' ? es : en);
const getFeedbackPreviewNotice = (lang = getLocale()) =>
  _tKey(
    'feedback_preview_notice',
    _fbPick(
      lang,
      'Preview mode: reports are only sent to the live sheet from playmaker.best.',
      'Modo vista previa: los reportes solo se envían desde playmaker.best.',
      'Modo de pré-visualização: os relatos só são enviados a partir de playmaker.best.'
    )
  );

const getEmptySupportMessage = (lang) =>
  _fbPick(
    lang,
    'Please enter your message before submitting.',
    'Por favor escribe tu mensaje antes de enviar.',
    'Por favor, escreva sua mensagem antes de enviar.'
  );

function bindSupportMessageValidation({
  form,
  messageEl,
  statusId,
  emptyMsg,
  showError,
  hideError,
}) {
  const setMessageInvalid = (isInvalid) => setFieldInvalid(messageEl, statusId, isInvalid);

  messageEl?.addEventListener?.('input', () => {
    if (String(messageEl.value || '').trim()) {
      setMessageInvalid(false);
    }
  });

  form?.addEventListener?.('reset', () => {
    setMessageInvalid(false);
    hideError?.();
  });

  return {
    validateMessage() {
      const message = String(messageEl?.value || '').trim();
      if (!message) {
        showError?.(emptyMsg);
        setMessageInvalid(true);
        messageEl?.focus?.();
        return '';
      }
      setMessageInvalid(false);
      hideError?.();
      return message;
    },
    clearValidation() {
      setMessageInvalid(false);
      hideError?.();
    },
  };
}

export async function submitFeedbackPayload(rawPayload) {
  const lang = getLocale();
  const host = window.location.hostname;
  const path = window.location.pathname;
  if (host !== 'playmaker.best' && host !== 'www.playmaker.best') {
    toast(
      _fbPick(
        lang,
        'Feedback is only submitted on the live site.',
        'Los comentarios solo se envían en el sitio oficial.',
        'Os comentários só são enviados no site oficial.'
      ),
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

  const result = await fetchGasJson(FEEDBACK_WEBHOOK_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/plain;charset=utf-8',
    },
    body: JSON.stringify(payload),
    timeoutMs: 15000,
  });

  if (!result.ok) {
    const err = new Error(
      result.code === 'invalid_payload'
        ? 'Invalid JSON response'
        : result.message || 'Feedback was not saved'
    );
    err.code = result.code;
    err.retryable = Boolean(result.retryable);
    throw err;
  }

  const data = result.data;
  if (!data || data.status !== 'success') {
    const err = new Error((data && (data.message || data.reason)) || 'Feedback was not saved');
    if (data?.code) err.code = data.code;
    if (data?.retryable) err.retryable = true;
    throw err;
  }

  return { ok: true, data, payload };
}

export function openFeedback(prefill, opts) {
  if (typeof openFeedbackModalHandler !== 'function') {
    initFeedbackSystem();
  }
  if (typeof openFeedbackModalHandler === 'function') {
    openFeedbackModalHandler(prefill || {}, opts);
  }
}

export function initFeedbackSystem() {
  if ($id('fa-feedback-modal')) {
    return;
  }
  const lang = getLocale();
  const t = _tKey;

  // Reuse pre-mounted feedback trigger if present, otherwise create it
  let trigger = $id('fa-feedback-btn');
  if (!trigger) {
    trigger = $el('button');
    trigger.type = 'button';
    trigger.className = 'fa-feedback-trigger';
    trigger.id = 'fa-feedback-btn';
    trigger.innerHTML = `
          ${faIconSvg(ICON_RATE_REVIEW, 18, 'shrink-0')}
          <span>${t('feedback', 'Feedback')}</span>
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
  }

  const localePrefix = getLocalePrefix(lang);
  const reportBugPath = `${localePrefix}/report-bug`;
  const contactPath = `${localePrefix}/contact`;
  const reportBugLinkText = t(
    'feedback_report_bug_link',
    _fbPick(lang, 'Report a Bug', 'Reportar un error', 'Relatar um erro')
  );
  const contactLinkText = t(
    'feedback_contact_link',
    _fbPick(lang, 'Contact Us', 'Contacto', 'Contato')
  );
  const submitLabel = t('feedback_submit_btn', 'SUBMIT REPORT');
  const submittingLabel = t('feedback_submitting_btn', 'SUBMITTING...');

  // Create modal
  const modal = $el('div');
  modal.className = 'fa-dialog-backdrop fa-feedback-modal-backdrop hidden';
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
    `<div class="fa-dialog-card fa-feedback-modal-card">` +
    `<button id="fa-feedback-close" aria-label="${t('feedback_close_aria', 'Close')}" class="absolute top-4 right-4 text-on-surface-variant hover:text-white transition-colors" type="button">${faIconSvg(ICON_CLOSE, 22)}</button>` +
    `<h2 id="fa-feedback-title" class="font-headline text-2xl text-accent uppercase italic tracking-wide mb-2">${t('feedback_modal_title_puzzle', '')}</h2>` +
    `<div id="fa-feedback-context-pill" class="fa-feedback-context-pill hidden" aria-live="polite"></div>` +
    `<p id="fa-feedback-subtitle" class="text-on-surface-variant text-xs mb-4">${t('feedback_modal_subtitle', '')}</p>` +
    `<form id="fa-feedback-form" class="space-y-4 text-left" novalidate>` +
    `<div><label for="fa-feedback-category" class="${lblCls}">${t('feedback_category_label', 'Category')}</label>` +
    `<select id="fa-feedback-category" class="fa-feedback-input" required>${cats.map(([v, k]) => `<option value="${v}">${t(k, v)}</option>`).join('')}</select></div>` +
    `<div><label for="fa-feedback-message" class="${lblCls}">${t('feedback_message_label', 'Message')}</label>` +
    `<textarea id="fa-feedback-message" rows="3" class="fa-feedback-input" placeholder="${t('feedback_message_placeholder', '')}" required></textarea></div>` +
    `<div><label for="fa-feedback-email" class="${lblCls}">${t('feedback_email_label', 'Email')}</label>` +
    `<input type="email" id="fa-feedback-email" class="fa-feedback-input" placeholder="${t('feedback_email_placeholder', '')}"></div>` +
    `<div id="fa-feedback-error" class="fa-feedback-error hidden" role="alert"><span id="fa-feedback-error-msg"></span><button type="button" id="fa-feedback-retry" class="fa-feedback-retry-btn">${_fbPick(lang, 'RETRY', 'REINTENTAR', 'TENTAR NOVAMENTE')}</button></div>` +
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

  const showFeedbackError = (msg, isInfo, hideRetry = isInfo) => {
    if (errorMsgEl) errorMsgEl.textContent = msg;
    if (errorBox) {
      errorBox.classList[isInfo ? 'add' : 'remove']('fa-feedback-error--info');
      errorBox.setAttribute('role', isInfo ? 'status' : 'alert');
      errorBox.classList[msg ? 'remove' : 'add']('hidden');
    }
    if (retryBtn) retryBtn.classList[hideRetry ? 'add' : 'remove']('hidden');
  };

  const { validateMessage, clearValidation } = bindSupportMessageValidation({
    form,
    messageEl,
    statusId: 'fa-feedback-error',
    emptyMsg: getEmptySupportMessage(lang),
    showError: (msg) => showFeedbackError(msg, false, true),
    hideError: () => showFeedbackError('', false),
  });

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
        ? t('feedback_modal_title_puzzle', 'REPORT PUZZLE ISSUE')
        : t('feedback_modal_title_general', 'SEND FEEDBACK');
    }

    if (contextPillEl) {
      contextPillEl.textContent = isGamePage
        ? [
            getGameDisplayName(gameId),
            puzzleNum && t('puzzle_pill', `Puzzle #${puzzleNum}`, { num: puzzleNum }),
            isBackInTime && t('feedback_archive_badge', 'Archive'),
            guess && `${t('feedback_guess_label', 'Guess')}: ${guess}`,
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

    selectIfValid(
      categoryEl,
      prefill.category || (isGamePage ? 'Wrong / Missing Answer' : 'Bug Report')
    );

    if (messageEl && typeof prefill.message === 'string' && prefill.message.trim()) {
      messageEl.value = prefill.message;
    }
  };

  // Close modal
  const closeModal = () => {
    modal.classList.add('hidden');
    FootyDialog.close(modal);
  };
  closeBtn?.addEventListener('click', closeModal);

  // Open modal helper
  const openFeedbackModal = (prefillOrTrigger, opts) => {
    const isEl = prefillOrTrigger && typeof prefillOrTrigger.nodeType === 'number';
    const attrCat = isEl && prefillOrTrigger.getAttribute?.('data-feedback-category');
    const prefill = isEl
      ? attrCat
        ? { triggerEl: prefillOrTrigger, category: attrCat }
        : { triggerEl: prefillOrTrigger }
      : prefillOrTrigger || {};
    clearValidation();
    syncContextUI(prefill);
    modal.classList.remove('hidden');
    FootyDialog.open(modal, {
      labelledBy: 'fa-feedback-title',
      triggerEl: prefill.triggerEl || trigger,
      onRequestClose: closeModal,
    });
    const entrySource =
      opts?.entrySource ||
      opts?.entry_source ||
      prefill.entrySource ||
      prefill.entry_source ||
      prefill.triggerEl?._faEntrySourceOverride ||
      '';
    trackEvent('feedback_open', {
      ...(entrySource ? { entry_source: entrySource } : {}),
      extraDetails: activeFeedbackContext.gameId !== 'lobby' ? activeFeedbackContext.gameId : '',
    });
  };

  openFeedbackModalHandler = openFeedbackModal;

  if (!runtimeState.delegatedTriggers) {
    trigger.addEventListener('click', () => openFeedbackModal({ triggerEl: trigger }));

    document.querySelectorAll('[data-action="open-feedback"]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e?.preventDefault?.();
        const attrCat = btn.getAttribute('data-feedback-category');
        openFeedbackModal(attrCat ? { triggerEl: btn, category: attrCat } : { triggerEl: btn });
      });
    });
  }

  // Close on background click
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal();
  });

  // Submit form
  const submitFeedback = async () => {
    const message = validateMessage();
    if (!message) return;

    const category = categoryEl ? categoryEl.value : 'Bug Report';
    const email = String(emailEl?.value || '').trim();

    const meta = getActiveGameMetadata();
    const {
      gameId = meta.gameId || 'lobby',
      puzzleNum = meta.puzzleNum,
      puzzleId = meta.puzzleId,
      isBackInTime = meta.isBackInTime,
      guess = '',
    } = activeFeedbackContext;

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
      if (result?.skipped) {
        showFeedbackError(getFeedbackPreviewNotice(), true);
        return;
      }

      showFeedbackError('', false);
      toast(
        _fbPick(
          lang,
          'Report submitted! Thank you.',
          '¡Reporte enviado! Muchas gracias.',
          'Relato enviado! Muito obrigado.'
        ),
        'success'
      );
      trackEvent('feedback_submit', { extraDetails: category });
      if (messageEl) messageEl.value = '';
      if (emailEl) emailEl.value = '';
      closeModal();
    } catch (err) {
      console.error('Feedback:', err);
      showFeedbackError(
        _fbPick(
          lang,
          'Could not send feedback. Your message was preserved — please try again.',
          'No se pudieron enviar tus comentarios. Conservamos tu mensaje — intenta de nuevo.',
          'Não foi possível enviar seu relato. Sua mensagem foi mantida — tente novamente.'
        ),
        false
      );
      toast(
        _fbPick(
          lang,
          'Error submitting feedback. Please try again.',
          'Error al enviar comentarios. Por favor intenta de nuevo.',
          'Erro ao enviar relato. Por favor, tente novamente.'
        ),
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

  retryBtn?.addEventListener('click', submitFeedback);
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

  const lang = getLocale();
  const [categoryEl, emailEl, messageEl, statusEl, submitBtn] = [
    'category',
    'email',
    'message',
    'status',
    'submit',
  ].map((s) => $id(`contact-${s}`));

  const params = getLocationSearchParams();
  const qGame = params.get('game') || '';
  const qPuzzle = params.get('puzzle') || '';
  selectIfValid(categoryEl, params.get('category') || '');

  const okCls = ['fa-support-status--ok'];
  const errCls = ['fa-support-status--error'];
  const showStatus = (msg, isError) => {
    if (!statusEl) return;
    statusEl.textContent = msg;
    if (statusEl.classList) {
      statusEl.classList.remove('hidden', ...okCls, ...errCls);
      statusEl.classList.add(...(isError ? errCls : okCls));
    }
  };
  const hideStatus = () => {
    if (!statusEl) return;
    statusEl.textContent = '';
    if (statusEl.classList) {
      statusEl.classList.remove(...okCls, ...errCls);
      statusEl.classList.add('hidden');
    }
  };
  const { validateMessage } = bindSupportMessageValidation({
    form,
    messageEl,
    statusId: 'contact-status',
    emptyMsg: getEmptySupportMessage(lang),
    showError: (msg) => showStatus(msg, true),
    hideError: hideStatus,
  });

  const submitLabelEl = submitBtn?.querySelector?.('span:not([aria-hidden="true"])') || submitBtn;
  const defaultSubmitLabel =
    submitLabelEl?.textContent ||
    _fbPick(lang, 'Send Message', 'Enviar Mensaje', 'Enviar Mensagem');
  const submittingLabel = _tKey('feedback_submitting_btn', 'SUBMITTING...');
  const previewNotice = getFeedbackPreviewNotice();

  const successMsg = _fbPick(
    lang,
    'Message received! Thank you for contacting Playmaker.',
    '¡Mensaje recibido! Gracias por contactar con Playmaker.',
    'Mensagem recebida! Obrigado por entrar em contato com o Playmaker.'
  );
  const errorMsg = _fbPick(
    lang,
    'Could not send your message right now. Please try again shortly.',
    'No pudimos enviar tu mensaje ahora. Inténtalo de nuevo en unos instantes.',
    'Não foi possível enviar sua mensagem agora. Tente novamente em instantes.'
  );

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const message = validateMessage();
    if (!message) return;
    if (submitBtn) submitBtn.disabled = true;
    if (submitLabelEl) submitLabelEl.textContent = submittingLabel;
    const payload = {
      category: categoryEl ? categoryEl.value : 'General Contact',
      message,
      email: String(emailEl?.value || '').trim(),
      gameId: qGame,
      puzzleNum: qPuzzle ? parseInt(qPuzzle, 10) || qPuzzle : '',
    };
    try {
      const submitFn = resolveSubmitFeedbackFn() || submitFeedbackPayload;
      const res = await submitFn(payload);
      if (res?.skipped || res?.simulated) {
        showStatus(previewNotice, false);
      } else {
        showStatus(successMsg, false);
        const trackParams = { extraDetails: payload.category };
        if (payload.gameId) trackParams.gameId = payload.gameId;
        if (payload.puzzleNum !== '') trackParams.puzzleNum = payload.puzzleNum;
        trackEvent('feedback_submit', trackParams);
        if (messageEl) messageEl.value = '';
      }
    } catch {
      showStatus(errorMsg, true);
    } finally {
      if (submitBtn) submitBtn.disabled = false;
      if (submitLabelEl) submitLabelEl.textContent = defaultSubmitLabel;
    }
  });
}

export function initReportBugForm() {
  const form = bindSupportFormOnce('report-bug-form');
  if (!form) return;

  const lang = getLocale();
  const t = _tKey;
  const params = getLocationSearchParams();
  const [gameEl, puzzleEl, categoryEl, guessEl, messageEl, emailEl, pillEl, statusEl, submitBtn] = [
    'game',
    'puzzle',
    'category',
    'guess',
    'message',
    'email',
    'context-pill',
    'status',
    'submit',
  ].map((s) => $id(`rb-${s}`));

  const gp = (k) => (params.get(k) || '').trim();
  const qGame = gp('game') || gp('gameId');
  const qPuzzle = gp('puzzle') || gp('puzzleNum');
  const qPuzzleId = gp('puzzleId');
  const qGuess = gp('guess');
  const qCategoryRaw = gp('category');
  const qCategory =
    qCategoryRaw.toLowerCase() === 'data' ? 'Player / Transfer Data Error' : qCategoryRaw;
  const qVarReason = gp('varReason').slice(0, 300);
  const isBackInTime = /^(?:1|true)$/.test(gp('backInTime'));

  selectIfValid(gameEl, qGame);
  if (qPuzzle && puzzleEl && /^\d+$/.test(qPuzzle)) puzzleEl.value = qPuzzle;
  if (qGuess && guessEl) guessEl.value = qGuess;
  selectIfValid(categoryEl, qCategory);
  if (qVarReason && messageEl && !String(messageEl.value || '').trim()) {
    const varPrefix = _fbPick(
      lang,
      'VAR rejected my appeal with reason:',
      'El VAR rechazó mi apelación con el motivo:',
      'O VAR rejeitou minha apelação com o motivo:'
    );
    messageEl.value = `${varPrefix} ${qVarReason}`;
  }

  const archiveBadge = t('feedback_archive_badge', 'Archive');
  const guessLabel = t('feedback_guess_label', 'Guess');
  const submitLabel = t('feedback_submit_btn', 'SUBMIT REPORT');
  const submittingLabel = t('feedback_submitting_btn', 'SUBMITTING...');
  const previewNotice = getFeedbackPreviewNotice();
  const successMsg = _fbPick(
    lang,
    'Report submitted! Thank you for helping keep Playmaker accurate.',
    '¡Reporte enviado! Muchas gracias por ayudarnos a mejorar Playmaker.',
    'Relato enviado! Muito obrigado por ajudar a manter o Playmaker preciso.'
  );
  const errorMsg = _fbPick(
    lang,
    'Could not send your report right now. Your message was preserved — please try again.',
    'No se pudo enviar el reporte. Conservamos tu mensaje — intenta de nuevo.',
    'Não foi possível enviar seu relato agora. Sua mensagem foi mantida — tente novamente.'
  );

  const refreshContextPill = () => {
    if (!pillEl || !gameEl) return;
    const gid = gameEl.value;
    const pnum = String(puzzleEl?.value || '').trim();
    const guess = String(guessEl?.value || '').trim();
    if (gid && gid !== 'lobby') {
      const label = gameEl.options?.[gameEl.selectedIndex]?.textContent || gid;
      const parts = [label];
      if (pnum) parts.push(t('puzzle_pill', `Puzzle #${pnum}`, { num: pnum }));
      if (isBackInTime) parts.push(archiveBadge);
      if (guess) parts.push(`${guessLabel}: ${guess}`);
      pillEl.textContent = parts.join(' · ');
      pillEl.classList?.remove('hidden');
    } else {
      pillEl.textContent = '';
      pillEl.classList?.add('hidden');
    }
  };

  refreshContextPill();
  gameEl?.addEventListener?.('change', refreshContextPill);
  puzzleEl?.addEventListener?.('input', refreshContextPill);
  guessEl?.addEventListener?.('input', refreshContextPill);

  const showStatus = (text, ok) => {
    if (!statusEl) return;
    statusEl.textContent = text;
    statusEl.className = `rounded-xl p-3 text-xs font-mono border ${
      ok ? 'fa-support-status--ok' : 'fa-support-status--error'
    }`;
  };
  const hideStatus = () => {
    if (!statusEl) return;
    statusEl.textContent = '';
    statusEl.className = 'hidden rounded-xl p-3 text-xs font-mono';
  };
  const { validateMessage } = bindSupportMessageValidation({
    form,
    messageEl,
    statusId: 'rb-status',
    emptyMsg: getEmptySupportMessage(lang),
    showError: (msg) => showStatus(msg, false),
    hideError: hideStatus,
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const message = validateMessage();
    if (!message) return;
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = submittingLabel;
    }

    const rawPuzzle = String(puzzleEl?.value || '').trim();
    const parsedPuzzle = rawPuzzle ? parseInt(rawPuzzle, 10) : 0;
    const parsedPuzzleId =
      qPuzzleId && /^\d+$/.test(qPuzzleId) ? parseInt(qPuzzleId, 10) : parsedPuzzle;

    try {
      const submitFn = resolveSubmitFeedbackFn() || submitFeedbackPayload;
      const res = await submitFn({
        category: categoryEl ? categoryEl.value : 'Bug Report',
        message,
        email: String(emailEl?.value || '').trim(),
        gameId: gameEl?.value || 'lobby',
        puzzleNum: parsedPuzzle,
        puzzleId: parsedPuzzleId,
        isBackInTime,
        guess: String(guessEl?.value || '').trim(),
      });
      if (res?.skipped || res?.simulated) {
        showStatus(previewNotice, true);
      } else {
        showStatus(successMsg, true);
        trackEvent('feedback_submit', {
          extraDetails: categoryEl ? categoryEl.value : 'Bug Report',
          gameId: gameEl?.value || 'report_bug',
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
