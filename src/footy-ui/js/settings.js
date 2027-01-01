// Shared Display Settings modal (#fa-settings-modal), header trigger (#fa-settings-btn),
// and persisted Light Mode / High Contrast Mode preferences.
import '../css/lazy-tokens.css';
import '../css/modals.css';
import '../css/modal-shell.css';
import '../css/settings.css';
import {
  $id,
  $el,
  getLocale,
  _tKey,
  escapeStatsHtml,
  faIconSvg,
  getDisplayMode,
  ICON_CLOSE,
  getDisplayPrefs,
  setDisplayPrefs,
  applyDisplayPrefs,
} from './core.js';
import { FootyAnnouncer } from './accessibility.js';
import { FootyDialog } from './dialog.js';
import { trackEvent } from './analytics.js';
import { runtimeState } from './state.js';
import {
  getReminderPrefs,
  setReminderPrefs,
  normalizeReminderTime,
  formatLocalUtcResetTime,
  formatReminderDisplayTime,
  buildGoogleCalendarUrl,
  downloadDailyReminderIcs,
  openGoogleCalendarReminder,
  getPushSupportState,
  enablePushReminders,
  updatePushReminderSchedule,
  disablePushReminders,
} from './reminders.js';
import {
  exportBackupPayload,
  encodeBackupCode,
  restoreBackup,
  downloadBackupJson,
} from './backup.js';

export {
  getReminderPrefs,
  setReminderPrefs,
  formatLocalUtcResetTime,
  formatReminderDisplayTime,
  buildDailyReminderIcs,
  buildGoogleCalendarUrl,
  downloadDailyReminderIcs,
  openGoogleCalendarReminder,
  getPushSupportState,
  isIOSNonStandalone,
  urlBase64ToUint8Array,
  enablePushReminders,
  updatePushReminderSchedule,
  disablePushReminders,
  syncPushPlayedToday,
  doesSubscriptionMatchVapidKey,
  handlePushSubscriptionRotated,
  trackPushLanding,
} from './reminders.js';

export {
  exportBackupPayload,
  encodeBackupCode,
  decodeBackupCode,
  parseAndValidateBackup,
  restoreBackup,
  downloadBackupJson,
  isAllowedBackupKey,
} from './backup.js';

const ICON_CALENDAR = 'M3 4h18v18H3zm13-2v4M8 2v4M3 10h18';
const ICON_EXTERNAL_LINK =
  'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6m4-3h6v6m-11 5L21 3';
const _SETTINGS_ICON_BELL = 'M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0';
const _SETTINGS_ICON_COPY = 'M8 8h12v12H8zM4 16V4h12';
const _SETTINGS_ICON_DOWNLOAD = 'M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2';
const _SETTINGS_ICON_UPLOAD = 'M12 15V3m0 0-4 4m4-4 4 4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2';
const _SETTINGS_ICON_CHECK = 'M20 6 9 17l-5-5';
const _SETTINGS_ICON_CLOUD_SAVE =
  'M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9ZM12 12v6m-2.5-2.5L12 18l2.5-2.5';
const _SETTINGS_ICON_CLOUD_CHECK =
  'M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Zm-8-5 2 2 4-4';
let _cleanupSettingsListeners = null;

function _ensureSettingsModal() {
  let modal = $id('fa-settings-modal');
  if (!modal) {
    modal = $el('div');
    modal.id = 'fa-settings-modal';
    modal.className = 'fa-dialog-backdrop hidden';
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeSettingsModal();
    });
    document.body.appendChild(modal);
  }
  return modal;
}

export function closeSettingsModal() {
  if (typeof _cleanupSettingsListeners === 'function') {
    _cleanupSettingsListeners();
    _cleanupSettingsListeners = null;
  }
  const modal = $id('fa-settings-modal');
  if (!modal) return;
  FootyDialog.close(modal);
  modal.classList.add('hidden');
}

const _sKey = (key, fallback, vars) => _tKey(key, fallback, vars) || fallback;

const _BACKUP_ERROR_FALLBACKS = {
  empty: {
    en: 'Paste a backup code or import a JSON file first.',
    es: 'Pega un código de copia o selecciona un archivo JSON.',
    pt: 'Cole um código de backup ou importe um arquivo JSON primeiro.',
  },
  too_large: {
    en: 'This backup is too large to import. Try copying a fresh code.',
    es: 'Esta copia es demasiado grande. Intenta copiar un código nuevo.',
    pt: 'Este backup é grande demais. Tente copiar um novo código.',
  },
  invalid_code: {
    en: 'That backup code looks incomplete or damaged. Copy the full code and try again.',
    es: 'Ese código parece incompleto o dañado. Copia el código completo e inténtalo de nuevo.',
    pt: 'Esse código parece incompleto ou danificado. Copie o código completo e tente novamente.',
  },
  invalid_json: {
    en: 'Could not read that backup. Check that you pasted the full code or chose a Playmaker file.',
    es: 'No pudimos leer esa copia. Comprueba que pegaste el código completo o elegiste un archivo de Playmaker.',
    pt: 'Não foi possível ler esse backup. Confira se colou o código completo ou escolheu um arquivo do Playmaker.',
  },
  invalid_type: {
    en: 'Unsupported backup format. Paste a Playmaker code or choose a backup file.',
    es: 'Este formato de copia no es compatible. Pega un código de Playmaker o elige un archivo de copia.',
    pt: 'Formato de backup não compatível. Cole um código do Playmaker ou escolha um arquivo de backup.',
  },
  invalid_schema: {
    en: 'This does not look like a Playmaker backup. Copy a fresh code from Settings.',
    es: 'Esto no parece una copia de Playmaker. Copia un código nuevo desde Ajustes.',
    pt: 'Isso não parece um backup do Playmaker. Copie um novo código nas Configurações.',
  },
  unsupported_version: {
    en: 'This backup was made with a newer version of Playmaker. Refresh the page and try again.',
    es: 'Esta copia se creó con una versión más reciente de Playmaker. Recarga la página e inténtalo de nuevo.',
    pt: 'Este backup foi feito em uma versão mais recente do Playmaker. Recarregue a página e tente novamente.',
  },
  invalid_app: {
    en: 'This file is not a Playmaker backup. Choose a backup exported from Playmaker.',
    es: 'Este archivo no es una copia de Playmaker. Elige una copia exportada desde Playmaker.',
    pt: 'Este arquivo não é um backup do Playmaker. Escolha um backup exportado do Playmaker.',
  },
  invalid_keys: {
    en: 'This backup is missing your saved progress. Export a fresh backup and try again.',
    es: 'A esta copia le falta tu progreso guardado. Exporta una copia nueva e inténtalo de nuevo.',
    pt: 'Este backup está sem o seu progresso salvo. Exporte um novo backup e tente novamente.',
  },
  too_many_keys: {
    en: 'This backup has too many entries to restore. Export a fresh backup and try again.',
    es: 'Esta copia tiene demasiados registros para restaurar. Exporta una copia nueva e inténtalo de nuevo.',
    pt: 'Este backup tem registros demais para restaurar. Exporte um novo backup e tente novamente.',
  },
  disallowed_key: {
    en: 'This backup contains unrecognized data and cannot be restored. Export a fresh backup.',
    es: 'Esta copia contiene datos no reconocidos y no se puede restaurar. Exporta una copia nueva.',
    pt: 'Este backup contém dados não reconhecidos e não pode ser restaurado. Exporte um novo backup.',
  },
  invalid_value: {
    en: 'Some saved progress in this backup is damaged. Export a fresh backup and try again.',
    es: 'Algunos datos guardados en esta copia están dañados. Exporta una copia nueva e inténtalo de nuevo.',
    pt: 'Alguns dados salvos neste backup estão danificados. Exporte um novo backup e tente novamente.',
  },
  storage_unavailable: {
    en: 'Browser storage is unavailable. Allow site data or exit private browsing and try again.',
    es: 'El almacenamiento del navegador no está disponible. Permite datos del sitio o sal del modo privado e inténtalo de nuevo.',
    pt: 'O armazenamento do navegador não está disponível. Permita dados do site ou saia do modo privado e tente novamente.',
  },
  storage_write_failed: {
    en: 'Could not save restored progress. Free up browser storage space and try again.',
    es: 'No se pudo guardar el progreso restaurado. Libera espacio en el navegador e inténtalo de nuevo.',
    pt: 'Não foi possível salvar o progresso restaurado. Libere espaço no navegador e tente novamente.',
  },
  export_code: {
    en: 'Could not create your backup code right now. Please try again.',
    es: 'No se pudo crear tu código de copia ahora mismo. Inténtalo de nuevo.',
    pt: 'Não foi possível criar seu código de backup agora. Tente novamente.',
  },
  export_json: {
    en: 'Could not download your backup file right now. Please try again.',
    es: 'No se pudo descargar tu archivo de copia ahora mismo. Inténtalo de nuevo.',
    pt: 'Não foi possível baixar seu arquivo de backup agora. Tente novamente.',
  },
  file_read: {
    en: 'Could not read the selected file. Please choose your backup file again.',
    es: 'No se pudo leer el archivo seleccionado. Vuelve a elegir tu archivo de copia.',
    pt: 'Não foi possível ler o arquivo selecionado. Escolha seu arquivo de backup novamente.',
  },
};

export function resolveBackupErrorMessage(code, locale = getLocale()) {
  const key = Object.prototype.hasOwnProperty.call(_BACKUP_ERROR_FALLBACKS, code)
    ? code
    : 'invalid_schema';
  const entry = _BACKUP_ERROR_FALLBACKS[key];
  const resolvedLang = locale === true ? 'es' : locale === false ? 'en' : locale;
  const fallback = resolvedLang === 'pt' ? entry.pt : resolvedLang === 'es' ? entry.es : entry.en;
  return _sKey(`backup_error_${key}`, fallback);
}

export function openSettingsModal(triggerEl, opts = {}) {
  if (typeof document === 'undefined' || !document.body) return;
  const modal = _ensureSettingsModal();
  const prefs = getDisplayPrefs();
  const reminderPrefs = getReminderPrefs();
  const lang = getLocale();
  const pick = (en, es, pt) => (lang === 'pt' ? pt : lang === 'es' ? es : en);
  const esc = escapeStatsHtml;
  const initialGcalUrl = buildGoogleCalendarUrl({ time: reminderPrefs.time, lang });
  const resetInfo = formatLocalUtcResetTime({ lang });
  const reminderDesc = _sKey(
    'rem_desc_local',
    `Choose when to get reminded before the ${resetInfo.label} reset`,
    { resetTime: resetInfo.label }
  );

  const renderRow = (prefix, toggleId, checked, label, desc) =>
    `<div class="fa-settings-row"><div class="fa-settings-copy">` +
    `<span id="fa-setting-${prefix}-label" class="fa-settings-row-label">${esc(label)}</span>` +
    `<span id="fa-setting-${prefix}-desc" class="fa-settings-row-desc">${esc(desc)}</span>` +
    `</div><button type="button" id="${toggleId}" class="fa-switch" role="switch" aria-checked="${checked ? 'true' : 'false'}" aria-labelledby="fa-setting-${prefix}-label" aria-describedby="fa-setting-${prefix}-desc"><span class="fa-switch-thumb" aria-hidden="true"></span></button></div>`;

  const backupTitle = _sKey('backup_section_title', 'BACKUP & RESTORE');
  const backupDesc = _sKey(
    'backup_desc',
    pick(
      'Save or move your history, streaks, milestones, and private leagues across devices with no account.',
      'Guarda o mueve tu historial, rachas, logros y ligas privadas entre dispositivos sin crear cuenta.',
      'Salve ou transfira seu histórico, sequências, conquistas e ligas privadas entre dispositivos sem criar conta.'
    )
  );
  const copyCodeLbl = _sKey(
    'backup_copy_code',
    pick('Copy Backup Code', 'Copiar Código', 'Copiar Código')
  );
  const exportJsonLbl = _sKey('backup_export_json', 'Export JSON');
  const importFileLbl = _sKey('backup_import_file', 'Import JSON');
  const importFileAriaLbl = _sKey('backup_import_file_aria', 'Import JSON backup file');
  const pastePlaceholder = _sKey(
    'backup_paste_placeholder',
    'Paste PM1... backup code or JSON here'
  );
  const mergeModeLbl = _sKey('backup_mode_merge', 'Merge by date');
  const replaceModeLbl = _sKey('backup_mode_replace', 'Replace all');
  const restoreBtnLbl = _sKey('backup_restore_btn', 'Restore Data');

  const isInstalled = getDisplayMode() === 'standalone' || Boolean(runtimeState._pi);
  const installAppLabel = pick('Install App', 'Instalar App', 'Instalar App');
  const installAppDesc = isInstalled
    ? pick(
        'Installed on your home screen.',
        'Instalada en tu pantalla de inicio.',
        'Instalado na sua tela inicial.'
      )
    : pick(
        'Add Playmaker to your home screen for offline play.',
        'Añade Playmaker a tu pantalla de inicio.',
        'Adicione o Playmaker à sua tela inicial para jogar offline.'
      );
  const installAppBtnLabel = _sKey('pwa_install_btn', 'Install');
  const installedBadgeLabel = pick('Installed', 'Instalada', 'Instalado');
  const renderInstallControl = (installed) =>
    installed
      ? `<span id="fa-settings-install-status" class="fa-settings-installed-badge" role="status">${faIconSvg(_SETTINGS_ICON_CHECK, 14, 'shrink-0')}<span>${esc(installedBadgeLabel)}</span></span>`
      : `<button type="button" id="fa-settings-install-btn" class="fa-reminder-btn fa-reminder-btn--primary fa-settings-install-btn" aria-labelledby="fa-setting-install-label" aria-describedby="fa-setting-install-desc">${faIconSvg(_SETTINGS_ICON_DOWNLOAD, 15, 'shrink-0')}<span>${esc(installAppBtnLabel)}</span></button>`;

  const lobbyApi =
    typeof window !== 'undefined' &&
    window.FootyLobby &&
    typeof window.FootyLobby.triggerOfflinePackSave === 'function'
      ? window.FootyLobby
      : null;
  const offlinePackTitle = pick(
    'Offline Daily Pack',
    'Pack Diario Offline',
    'Pacote Diário Offline'
  );
  const resolveOfflinePackMeta = (rawState) => {
    const status =
      rawState?.status === 'ready' || rawState?.status === 'saving' ? rawState.status : 'save';
    const ready = status === 'ready';
    const saving = status === 'saving';
    const fallbackBtnLabel = ready
      ? pick('Offline Ready', 'Listo Offline', 'Pronto Offline')
      : saving
        ? pick('Saving...', 'Guardando...', 'Salvando...')
        : pick('Save Offline', 'Guardar Offline', 'Salvar Offline');
    const btnLabel =
      typeof rawState?.label === 'string' && rawState.label.trim()
        ? rawState.label.trim()
        : fallbackBtnLabel;
    const desc = ready
      ? pick(
          "Today's puzzles are saved for offline play.",
          'Los retos de hoy están guardados para jugar sin conexión.',
          'Os desafios de hoje estão salvos para jogar offline.'
        )
      : saving
        ? pick(
            "Caching today's daily puzzles for offline play...",
            'Guardando los retos de hoy para jugar sin conexión...',
            'Salvando os desafios de hoje para jogar offline...'
          )
        : pick(
            "Save today's puzzles to play without a connection.",
            'Guarda los retos de hoy para jugar sin conexión.',
            'Salve os desafios de hoje para jogar sem conexão.'
          );
    return { status, ready, saving, btnLabel, desc };
  };
  const renderOfflineBtnInner = (meta) =>
    `${faIconSvg(meta.ready ? _SETTINGS_ICON_CLOUD_CHECK : _SETTINGS_ICON_CLOUD_SAVE, 15, 'shrink-0')}<span>${esc(meta.btnLabel)}</span>`;
  const initialOfflineMeta = lobbyApi
    ? resolveOfflinePackMeta(
        typeof lobbyApi.getOfflinePackState === 'function'
          ? lobbyApi.getOfflinePackState(lang)
          : null
      )
    : null;
  const offlinePackRowHtml = initialOfflineMeta
    ? `<div id="fa-settings-offline-row" class="fa-settings-row fa-settings-offline-row" data-offline-state="${initialOfflineMeta.status}"><div class="fa-settings-copy">` +
      `<span id="fa-setting-offline-label" class="fa-settings-row-label">${esc(offlinePackTitle)}</span>` +
      `<span id="fa-setting-offline-desc" class="fa-settings-row-desc">${esc(initialOfflineMeta.desc)}</span>` +
      `</div><div id="fa-settings-offline-control" class="fa-settings-offline-control">` +
      `<button type="button" id="fa-settings-offline-btn" class="fa-reminder-btn ${initialOfflineMeta.ready ? 'is-ready' : 'fa-reminder-btn--primary'} fa-settings-offline-btn" data-offline-state="${initialOfflineMeta.status}" aria-live="polite" aria-busy="${initialOfflineMeta.saving ? 'true' : 'false'}" aria-describedby="fa-setting-offline-label fa-setting-offline-desc"${initialOfflineMeta.saving ? ' disabled=""' : ''}>${renderOfflineBtnInner(initialOfflineMeta)}</button>` +
      `</div></div>`
    : '';

  const formatActiveReminderBadge = (time) =>
    pick(`Active · ${time}`, `Activo · ${time}`, `Ativo · ${time}`);
  const pushSupport = getPushSupportState({ allowRemoteVapidKey: true });
  const isPushConfigured = pushSupport.reason !== 'unconfigured';
  const isPushActive = Boolean(
    isPushConfigured &&
    reminderPrefs.pushEnabled &&
    pushSupport.supported &&
    pushSupport.permission !== 'denied'
  );
  const hasActiveReminder = Boolean(reminderPrefs.addedAt || isPushActive);
  const activeReminderBadgeText = hasActiveReminder
    ? formatActiveReminderBadge(reminderPrefs.time)
    : '';
  const pushLabel = _sKey(
    'rem_push_lbl',
    pick('Push Notifications', 'Notificaciones Push', 'Notificações Push')
  );
  const pushDesc = pick(
    'Get a daily alert on this device. No account needed.',
    'Recibe un aviso diario en este dispositivo. Sin cuenta.',
    'Receba um alerta diário neste dispositivo. Sem conta.'
  );
  const calendarOrLabel = _sKey(
    'rem_cal_or',
    pick('Or add to calendar:', 'O añade al calendario:', 'Ou adicione à agenda:')
  );
  const iosGuideCta = pick(
    'Show Install Steps',
    'Ver pasos de instalación',
    'Ver passos de instalação'
  );
  const retryCta = _sKey('rem_push_retry', pick('Retry', 'Reintentar', 'Tentar novamente'));
  const pushBlockedMsg = pick(
    'Notifications are blocked in browser settings. Re-enable for this site or use calendar links below.',
    'Las notificaciones están bloqueadas en el navegador. Actívalas para este sitio o usa el calendario.',
    'As notificações estão bloqueadas no navegador. Ative-as para este site ou use a agenda abaixo.'
  );
  const isPushToggleDisabled = (supportObj) =>
    Boolean(
      supportObj.permission === 'denied' ||
      (!supportObj.supported && !supportObj.isIOSNonStandalone)
    );
  const resolvePushErrorMessage = (reason) => {
    if (reason === 'offline') {
      return _sKey(
        'rem_push_err_offline',
        pick(
          'Offline. Reconnect and retry.',
          'Sin conexión. Reconecta y reintenta.',
          'Offline. Reconecte e tente novamente.'
        )
      );
    }
    if (reason === 'api_error') {
      return _sKey(
        'rem_push_err_api',
        pick(
          'Server could not save reminder. Retry.',
          'Error del servidor. Reintenta.',
          'O servidor não salvou o horário. Tente novamente.'
        )
      );
    }
    if (reason === 'network_error' || reason === 'timeout') {
      return _sKey(
        'rem_push_err_network',
        pick(
          'Connection failed. Retry.',
          'Error de conexión. Reintenta.',
          'Falha na conexão. Tente novamente.'
        )
      );
    }
    if (reason === 'missing_subscription' || reason === 'missing_subscription_keys') {
      return _sKey(
        'rem_push_err_missing_sub',
        pick(
          'Subscription expired. Retry or re-enable push.',
          'Suscripción caducada. Reintenta.',
          'Inscrição expirada. Tente novamente ou reative o push.'
        )
      );
    }
    return _sKey(
      'rem_push_err_generic',
      pick(
        'Could not save push reminder. Retry.',
        'No se pudo guardar. Reintenta.',
        'Não foi possível salvar o alerta push. Tente novamente.'
      )
    );
  };

  const resolvePushStatusBarModel = (prefsObj, supportObj, statusOverride = null) => {
    if (typeof statusOverride === 'string' && statusOverride) {
      return { tone: 'error', text: statusOverride, showIosBtn: false, showRetryBtn: false };
    }
    if (statusOverride && typeof statusOverride === 'object' && statusOverride.text) {
      return {
        tone: statusOverride.tone || 'error',
        text: statusOverride.text,
        showIosBtn: false,
        showRetryBtn: Boolean(statusOverride.showRetryBtn),
      };
    }
    if (supportObj.isIOSNonStandalone) {
      return {
        tone: 'warn',
        text: pick(
          'On iPhone/iPad, add Playmaker to your Home Screen first to enable push alerts.',
          'En iPhone/iPad, añade Playmaker a tu pantalla de inicio primero para activar alertas push.',
          'No iPhone/iPad, adicione o Playmaker à Tela Inicial primeiro para ativar alertas push.'
        ),
        showIosBtn: true,
        showRetryBtn: false,
      };
    }
    if (!supportObj.supported) {
      return {
        tone: 'warn',
        text: pick(
          'Push alerts are not supported in this browser. Use the calendar links below.',
          'Este navegador no admite alertas push. Usa los enlaces de calendario de abajo.',
          'Este navegador não suporta alertas push. Use os links de calendário abaixo.'
        ),
        showIosBtn: false,
        showRetryBtn: false,
      };
    }
    if (supportObj.permission === 'denied') {
      return {
        tone: 'warn',
        text: pushBlockedMsg,
        showIosBtn: false,
        showRetryBtn: false,
      };
    }
    if (prefsObj?.pushEnabled) {
      const displayTime = formatReminderDisplayTime(prefsObj.time, lang);
      return {
        tone: 'active',
        text: pick(
          `Daily push active for ${displayTime} (before 00:00 UTC reset)`,
          `Aviso diario activo a las ${displayTime} (antes del reinicio 00:00 UTC)`,
          `Push diário ativo às ${displayTime} (antes do reinício 00:00 UTC)`
        ),
        showIosBtn: false,
        showRetryBtn: false,
      };
    }
    return { tone: 'hidden', text: '', showIosBtn: false, showRetryBtn: false };
  };

  const renderPushStatusInner = (model) =>
    `${faIconSvg(_SETTINGS_ICON_BELL, 15, 'shrink-0 fa-push-status-ico')}` +
    `<span class="fa-push-status-text">${esc(model.text)}</span>` +
    (model.showIosBtn
      ? `<button type="button" id="fa-push-ios-guide-btn" class="fa-push-ios-guide-btn">${esc(iosGuideCta)}</button>`
      : '') +
    (model.showRetryBtn
      ? `<button type="button" id="fa-push-retry-btn" class="fa-push-retry-btn">${esc(retryCta)}</button>`
      : '');

  const initialPushStatus = resolvePushStatusBarModel(reminderPrefs, pushSupport);
  const initialPushBarClass =
    initialPushStatus.tone === 'hidden'
      ? 'fa-push-status-bar hidden'
      : `fa-push-status-bar is-${initialPushStatus.tone}`;
  const initialPushDisabled = isPushToggleDisabled(pushSupport);

  const pushSectionHtml = isPushConfigured
    ? `<div class="fa-settings-row fa-push-row"><div class="fa-settings-copy">` +
      `<span id="fa-setting-push-label" class="fa-settings-row-label">${esc(pushLabel)}</span>` +
      `<span id="fa-setting-push-desc" class="fa-settings-row-desc">${esc(pushDesc)}</span>` +
      `</div><button type="button" id="fa-toggle-push-reminders" class="fa-switch" role="switch" aria-checked="${isPushActive ? 'true' : 'false'}"${initialPushDisabled ? ' disabled="" aria-disabled="true"' : ''} aria-labelledby="fa-setting-push-label" aria-describedby="fa-setting-push-desc"><span class="fa-switch-thumb" aria-hidden="true"></span></button></div>` +
      `<div id="fa-push-status-bar" class="${initialPushBarClass}" role="status" aria-live="polite">${initialPushStatus.tone === 'hidden' ? '' : renderPushStatusInner(initialPushStatus)}</div>`
    : '';
  const icsLabel = _sKey('rem_ics', pick('Download .ics', 'Descargar .ics', 'Baixar .ics'));
  const calendarControlsHtml = isPushConfigured
    ? `<div class="fa-reminder-calendar-row">` +
      `<span class="fa-reminder-calendar-label">${esc(calendarOrLabel)}</span>` +
      `<div class="fa-reminder-calendar-actions">` +
      `<button type="button" id="fa-reminder-ics-btn" class="fa-reminder-btn fa-reminder-btn--secondary fa-reminder-btn--compact">${faIconSvg(ICON_CALENDAR, 14, 'shrink-0')}<span>${esc(icsLabel)}</span></button>` +
      `<a id="fa-reminder-gcal-btn" href="${esc(initialGcalUrl)}" target="_blank" rel="noopener noreferrer" class="fa-reminder-btn fa-reminder-btn--secondary fa-reminder-btn--compact">${faIconSvg(ICON_EXTERNAL_LINK, 14, 'shrink-0')}<span>Google Calendar</span></a>` +
      `</div></div>`
    : `<div class="fa-reminder-actions">` +
      `<button type="button" id="fa-reminder-ics-btn" class="fa-reminder-btn fa-reminder-btn--primary">${faIconSvg(ICON_CALENDAR, 15, 'shrink-0')}<span>${esc(icsLabel)}</span></button>` +
      `<a id="fa-reminder-gcal-btn" href="${esc(initialGcalUrl)}" target="_blank" rel="noopener noreferrer" class="fa-reminder-btn fa-reminder-btn--secondary">${faIconSvg(ICON_EXTERNAL_LINK, 15, 'shrink-0')}<span>Google Calendar</span></a>` +
      `</div>`;

  modal.innerHTML =
    `<div class="fa-dialog-card fa-settings-card"><div class="fa-dialog-header fa-settings-header"><div>` +
    `<h2 id="fa-settings-modal-title" class="fa-dialog-title fa-settings-title font-headline">${esc(_sKey('settings_title', pick('Settings', 'Ajustes', 'Configurações')))}</h2>` +
    `<p class="fa-dialog-subtitle fa-settings-subtitle">${esc(_sKey('settings_subtitle', 'DISPLAY PREFERENCES'))}</p>` +
    `</div><button type="button" id="fa-settings-close-btn" class="fa-dialog-close-btn fa-settings-close-btn" aria-label="${esc(_sKey('settings_close_aria', 'Close settings'))}">` +
    faIconSvg(ICON_CLOSE, 20, '', '', 2.25) +
    `</button></div><div class="fa-settings-list">` +
    renderRow(
      'dark',
      'fa-toggle-dark-theme',
      prefs.theme === 'dark',
      _sKey('settings_dark_theme_label', 'Dark Theme'),
      _sKey('settings_dark_theme_desc', 'Use a dark stadium surface. Turn off for Light Mode.')
    ) +
    renderRow(
      'hc',
      'fa-toggle-high-contrast',
      prefs.contrast === 'high',
      _sKey('settings_high_contrast_label', 'High Contrast Mode'),
      _sKey(
        'settings_high_contrast_desc',
        'For improved color vision. Uses orange and sky blue for states and shared grids.'
      )
    ) +
    renderRow(
      'sfx',
      'fa-toggle-sound-effects',
      prefs.sound !== 'off',
      _sKey('sfx_label', 'Sound Effects'),
      _sKey('sfx_desc', 'Audio cues & haptics.')
    ) +
    `<div id="fa-settings-install-row" class="fa-settings-row fa-settings-install-row" data-install-state="${isInstalled ? 'installed' : 'installable'}"><div class="fa-settings-copy">` +
    `<span id="fa-setting-install-label" class="fa-settings-row-label">${esc(installAppLabel)}</span>` +
    `<span id="fa-setting-install-desc" class="fa-settings-row-desc">${esc(installAppDesc)}</span>` +
    `</div><div id="fa-settings-install-control" class="fa-settings-install-control">${renderInstallControl(isInstalled)}</div></div>` +
    offlinePackRowHtml +
    `</div><div id="fa-settings-reminders" class="fa-settings-section fa-reminders-section">` +
    `<div class="fa-settings-section-head">` +
    `<h3 class="fa-settings-section-title">${esc(_sKey('rem_sub', 'DAILY REMINDERS'))}</h3>` +
    `<span id="fa-reminder-status-badge" class="fa-reminder-status-badge${hasActiveReminder ? '' : ' hidden'}" role="status" aria-live="polite">${hasActiveReminder ? `${faIconSvg(_SETTINGS_ICON_CHECK, 12, 'shrink-0')}<span>${esc(activeReminderBadgeText)}</span>` : ''}</span>` +
    `</div>` +
    pushSectionHtml +
    `<div class="fa-settings-row fa-reminder-time-row"><div class="fa-settings-copy">` +
    `<label for="fa-reminder-time-input" id="fa-setting-reminder-label" class="fa-settings-row-label">${esc(_sKey('rem_lbl', 'Daily Reminder Time'))}</label>` +
    `<span id="fa-setting-reminder-desc" class="fa-settings-row-desc">${esc(reminderDesc)}</span>` +
    `</div><input type="time" id="fa-reminder-time-input" class="fa-reminder-time-input" value="${esc(reminderPrefs.time)}" aria-labelledby="fa-setting-reminder-label" aria-describedby="fa-setting-reminder-desc" /></div>` +
    calendarControlsHtml +
    `</div><div id="fa-backup-section" class="fa-settings-section fa-backup-section">` +
    `<h3 class="fa-settings-section-title">${esc(backupTitle)}</h3>` +
    `<p class="fa-settings-row-desc fa-backup-desc">${esc(backupDesc)}</p>` +
    `<div class="fa-reminder-actions fa-backup-export-actions">` +
    `<button type="button" id="fa-backup-copy-btn" class="fa-reminder-btn fa-reminder-btn--primary">${faIconSvg(_SETTINGS_ICON_COPY, 15, 'shrink-0')}<span>${esc(copyCodeLbl)}</span></button>` +
    `<button type="button" id="fa-backup-export-btn" class="fa-reminder-btn fa-reminder-btn--secondary">${faIconSvg(_SETTINGS_ICON_DOWNLOAD, 15, 'shrink-0')}<span>${esc(exportJsonLbl)}</span></button>` +
    `</div>` +
    `<div class="fa-backup-restore-wrap">` +
    `<textarea id="fa-backup-code-input" class="fa-backup-textarea" rows="2" placeholder="${esc(pastePlaceholder)}" aria-label="${esc(pastePlaceholder)}"></textarea>` +
    `<div class="fa-backup-mode-row" role="radiogroup" aria-label="${esc(restoreBtnLbl)}">` +
    `<label class="fa-backup-mode-opt"><input type="radio" name="fa-backup-mode" id="fa-backup-mode-merge" value="merge" checked /><span>${esc(mergeModeLbl)}</span></label>` +
    `<label class="fa-backup-mode-opt"><input type="radio" name="fa-backup-mode" id="fa-backup-mode-replace" value="replace" /><span>${esc(replaceModeLbl)}</span></label>` +
    `</div>` +
    `<div class="fa-reminder-actions fa-backup-restore-actions">` +
    `<button type="button" id="fa-backup-restore-btn" class="fa-reminder-btn fa-reminder-btn--primary"><span>${esc(restoreBtnLbl)}</span></button>` +
    `<button type="button" id="fa-backup-import-file-btn" class="fa-reminder-btn fa-reminder-btn--secondary">${faIconSvg(_SETTINGS_ICON_UPLOAD, 15, 'shrink-0')}<span>${esc(importFileLbl)}</span></button>` +
    `<input type="file" id="fa-backup-file-input" hidden tabindex="-1" aria-hidden="true" aria-label="${esc(importFileAriaLbl)}" accept=".json,application/json" />` +
    `</div>` +
    `<p id="fa-backup-status" class="fa-backup-status hidden" role="status" aria-live="polite"></p>` +
    `</div></div></div>`;

  modal.querySelector('#fa-settings-close-btn')?.addEventListener('click', closeSettingsModal);

  const installRowEl = modal.querySelector('#fa-settings-install-row');
  const installDescEl = modal.querySelector('#fa-setting-install-desc');
  const installCtrlEl = modal.querySelector('#fa-settings-install-control');
  const installBtnEl = modal.querySelector('#fa-settings-install-btn');

  const syncInstallRowToInstalled = (announce) => {
    runtimeState._pi = true;
    installRowEl?.setAttribute?.('data-install-state', 'installed');
    if (installDescEl) {
      installDescEl.textContent = pick(
        'Installed on your home screen.',
        'Instalada en tu pantalla de inicio.',
        'Instalado na sua tela inicial.'
      );
    }
    if (installCtrlEl) {
      installCtrlEl.innerHTML = renderInstallControl(true);
    }
    if (announce) {
      FootyAnnouncer.announce(
        pick('Playmaker installed.', 'Playmaker instalada.', 'Playmaker instalado.'),
        'polite'
      );
    }
  };

  installBtnEl?.addEventListener('click', () => {
    Promise.resolve()
      .then(() =>
        window.FootyUI?.triggerManualPWAInstall?.({ entrySource: 'settings_install_row' })
      )
      .then((res) => {
        if (res?.status === 'installed') {
          syncInstallRowToInstalled(false);
        }
      })
      .catch(() => {
        const guidance = _tKey(
          'pwa_fallback_guidance',
          'Tap your browser settings menu (⋮) and select "Install App" or "Add to Home Screen".'
        );
        window.FootyUI?.toast?.(guidance);
        FootyAnnouncer.announce(guidance, 'polite');
      });
  });

  const offlineRowEl = modal.querySelector('#fa-settings-offline-row');
  const offlineDescEl = modal.querySelector('#fa-setting-offline-desc');
  const offlineBtnEl = modal.querySelector('#fa-settings-offline-btn');
  const syncOfflineRowDom = (rawState, announce) => {
    if (!offlineRowEl && !offlineBtnEl) return;
    const meta = resolveOfflinePackMeta(rawState);
    offlineRowEl?.setAttribute?.('data-offline-state', meta.status);
    if (offlineDescEl) {
      offlineDescEl.textContent = meta.desc;
    }
    if (offlineBtnEl) {
      offlineBtnEl.className = `fa-reminder-btn ${meta.ready ? 'is-ready' : 'fa-reminder-btn--primary'} fa-settings-offline-btn`;
      offlineBtnEl.setAttribute('data-offline-state', meta.status);
      offlineBtnEl.setAttribute('aria-busy', meta.saving ? 'true' : 'false');
      offlineBtnEl.disabled = meta.saving;
      if (meta.saving) {
        offlineBtnEl.setAttribute('disabled', '');
      } else {
        offlineBtnEl.removeAttribute('disabled');
      }
      offlineBtnEl.innerHTML = renderOfflineBtnInner(meta);
    }
    if (announce && meta.ready) {
      FootyAnnouncer.announce(meta.desc, 'polite');
    }
  };

  offlineBtnEl?.addEventListener('click', () => {
    if (!lobbyApi) return;
    const current =
      typeof lobbyApi.getOfflinePackState === 'function'
        ? lobbyApi.getOfflinePackState(lang)
        : null;
    if (current?.status === 'saving' || current?.status === 'ready') {
      syncOfflineRowDom(current, false);
      return;
    }
    const triggered = lobbyApi.triggerOfflinePackSave({ lang, surface: 'settings_modal' });
    if (typeof lobbyApi.getOfflinePackState === 'function') {
      syncOfflineRowDom(lobbyApi.getOfflinePackState(lang), false);
    }
    if (!triggered) {
      const msg =
        typeof lobbyApi.getOfflinePackErrorToast === 'function'
          ? lobbyApi.getOfflinePackErrorToast(lang)
          : pick(
              "Couldn't save offline. Please try again.",
              'No se pudo guardar sin conexión. Inténtalo de nuevo.',
              'Não foi possível salvar offline. Tente novamente.'
            );
      window.FootyUI?.toast?.(msg, 'error');
      FootyAnnouncer.announce(msg, 'polite');
    }
  });

  if (typeof _cleanupSettingsListeners === 'function') {
    _cleanupSettingsListeners();
    _cleanupSettingsListeners = null;
  }
  const onAppInstalledLive = () => syncInstallRowToInstalled(true);
  const onOfflinePackStateLive = (ev) => {
    const nextState =
      ev?.detail ||
      (typeof lobbyApi?.getOfflinePackState === 'function'
        ? lobbyApi.getOfflinePackState(lang)
        : null);
    syncOfflineRowDom(nextState, true);
  };
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('appinstalled', onAppInstalledLive);
    window.addEventListener('fa-offline-pack-state', onOfflinePackStateLive);
    _cleanupSettingsListeners = () => {
      window.removeEventListener?.('appinstalled', onAppInstalledLive);
      window.removeEventListener?.('fa-offline-pack-state', onOfflinePackStateLive);
    };
  }

  const timeInput = modal.querySelector('#fa-reminder-time-input');
  const icsBtn = modal.querySelector('#fa-reminder-ics-btn');
  const gcalBtn = modal.querySelector('#fa-reminder-gcal-btn');
  const reminderBadgeEl = modal.querySelector('#fa-reminder-status-badge');
  const pushToggleBtn = modal.querySelector('#fa-toggle-push-reminders');
  const pushStatusBarEl = modal.querySelector('#fa-push-status-bar');

  const triggerId = triggerEl?.id || '';
  const entry_source =
    opts?.entrySource ||
    opts?.entry_source ||
    triggerEl?._faEntrySourceOverride ||
    {
      'fa-modal-reminder-btn': 'result_modal_reminder_cta',
      'fa-modal-reminder-active': 'result_modal_reminder_cta',
      'fa-streak-risk-remind-btn': 'lobby_streak_risk_banner',
      'fa-streak-comeback-remind-btn': 'lobby_comeback_banner',
      'fa-hub-reminder-chip': 'lobby_progress_strip',
      'fa-settings-btn': 'header_settings_btn',
      'stats-lobby-backup-btn': 'stats_modal_backup_btn',
    }[triggerId] ||
    triggerId ||
    'programmatic';
  let lastCommittedTime = reminderPrefs.time;
  let pushBusy = false;
  let scheduleRequestSeq = 0;
  let pendingRetryAction = null;

  const syncPushToggleDisabled = (supportObj) => {
    if (!pushToggleBtn) return;
    const disabled = isPushToggleDisabled(supportObj);
    pushToggleBtn.disabled = disabled;
    if (disabled) {
      pushToggleBtn.setAttribute('disabled', '');
      pushToggleBtn.setAttribute('aria-disabled', 'true');
    } else {
      pushToggleBtn.removeAttribute('disabled');
      pushToggleBtn.removeAttribute('aria-disabled');
    }
  };
  syncPushToggleDisabled(pushSupport);

  const bindIosGuideBtn = () => {
    modal.querySelector('#fa-push-ios-guide-btn')?.addEventListener('click', () => {
      window.FootyUI?.showIOSInstallSheet?.({
        entrySource: 'settings_push_toggle',
        fromManual: true,
      });
    });
  };
  bindIosGuideBtn();

  let runEnablePush = null;
  let commitPushScheduleUpdate = null;

  const bindRetryBtn = () => {
    modal.querySelector('#fa-push-retry-btn')?.addEventListener('click', () => {
      if (!pendingRetryAction) return;
      const action = pendingRetryAction;
      if (action.type === 'schedule' && typeof commitPushScheduleUpdate === 'function') {
        if (timeInput) timeInput.value = action.time;
        commitPushScheduleUpdate(action.time, { trackChange: true });
      } else if (action.type === 'enable' && typeof runEnablePush === 'function') {
        runEnablePush(action.time);
      }
    });
  };

  const refreshReminderStatus = (statusOverride = null) => {
    const latest = getReminderPrefs();
    const latestSupport = getPushSupportState({ allowRemoteVapidKey: true });
    const pushOn = Boolean(
      latestSupport.reason !== 'unconfigured' &&
      latest?.pushEnabled &&
      latestSupport.supported &&
      latestSupport.permission !== 'denied'
    );
    const active = Boolean(latest?.addedAt || pushOn);
    if (pushToggleBtn) {
      pushToggleBtn.setAttribute('aria-checked', pushOn ? 'true' : 'false');
      syncPushToggleDisabled(latestSupport);
    }
    if (pushStatusBarEl) {
      const model = resolvePushStatusBarModel(latest, latestSupport, statusOverride);
      pushStatusBarEl.classList.remove('hidden', 'is-active', 'is-warn', 'is-error', 'is-saving');
      if (model.tone === 'hidden') {
        pushStatusBarEl.innerHTML = '';
        pushStatusBarEl.classList.add('hidden');
      } else {
        pushStatusBarEl.innerHTML = renderPushStatusInner(model);
        pushStatusBarEl.classList.add(`is-${model.tone}`);
        bindIosGuideBtn();
        bindRetryBtn();
      }
    }
    if (reminderBadgeEl) {
      if (active) {
        const badgeText = formatActiveReminderBadge(latest.time);
        reminderBadgeEl.innerHTML = `${faIconSvg(_SETTINGS_ICON_CHECK, 12, 'shrink-0')}<span>${esc(badgeText)}</span>`;
        reminderBadgeEl.classList.remove('hidden');
      } else {
        reminderBadgeEl.innerHTML = '';
        reminderBadgeEl.classList.add('hidden');
      }
    }
    if (active) {
      for (const staleId of [
        'fa-hub-reminder-chip',
        'fa-streak-comeback-remind-btn',
        'fa-streak-risk-remind-btn',
        'fa-modal-reminder-btn',
        'fa-modal-reminder-card',
        'stats-streak-risk-remind-btn',
      ]) {
        $id(staleId)?.remove?.();
      }
    }
  };

  const formatSavingStatusText = (targetTime) => {
    const savingDisplay = formatReminderDisplayTime(targetTime, lang);
    return _sKey(
      'rem_push_saving',
      pick(
        `Saving ${savingDisplay}...`,
        `Guardando ${savingDisplay}...`,
        `Salvando ${savingDisplay}...`
      ),
      { time: savingDisplay }
    );
  };

  runEnablePush = (selectedTime) => {
    if (pushBusy) return;
    if (pushToggleBtn?.disabled || pushToggleBtn?.getAttribute('aria-disabled') === 'true') return;
    pushBusy = true;
    pendingRetryAction = null;
    pushToggleBtn?.setAttribute('aria-busy', 'true');
    refreshReminderStatus({ tone: 'saving', text: formatSavingStatusText(selectedTime) });

    Promise.resolve(enablePushReminders({ time: selectedTime, lang, entry_source }))
      .then((res) => {
        if (res?.ok) {
          lastCommittedTime = selectedTime;
          pendingRetryAction = null;
          refreshReminderStatus();
        } else if (res?.reason === 'ios_not_standalone') {
          pendingRetryAction = null;
          refreshReminderStatus();
          window.FootyUI?.showIOSInstallSheet?.({
            entrySource: 'settings_push_toggle',
            fromManual: true,
          });
        } else if (
          res?.reason === 'permission_denied' ||
          res?.reason === 'unsupported' ||
          res?.reason === 'permission_dismissed'
        ) {
          pendingRetryAction = null;
          refreshReminderStatus();
          if (res.reason === 'permission_denied') {
            FootyAnnouncer.announce(pushBlockedMsg, 'polite');
          }
        } else {
          pendingRetryAction = { type: 'enable', time: selectedTime };
          const errText = resolvePushErrorMessage(res?.reason);
          refreshReminderStatus({ tone: 'error', text: errText, showRetryBtn: true });
          FootyAnnouncer.announce(errText, 'polite');
        }
      })
      .catch(() => {
        pendingRetryAction = { type: 'enable', time: selectedTime };
        const errText = resolvePushErrorMessage('network_error');
        refreshReminderStatus({ tone: 'error', text: errText, showRetryBtn: true });
        FootyAnnouncer.announce(errText, 'polite');
      })
      .finally(() => {
        pushBusy = false;
        pushToggleBtn?.removeAttribute('aria-busy');
      });
  };

  commitPushScheduleUpdate = (targetTime, { trackChange = true } = {}) => {
    const confirmedTime = lastCommittedTime;
    const reqId = ++scheduleRequestSeq;
    pendingRetryAction = null;
    refreshReminderStatus({ tone: 'saving', text: formatSavingStatusText(targetTime) });

    const handleFailure = (reason) => {
      if (reqId !== scheduleRequestSeq) return;
      lastCommittedTime = confirmedTime;
      if (timeInput) timeInput.value = confirmedTime;
      if (gcalBtn)
        gcalBtn.setAttribute('href', buildGoogleCalendarUrl({ time: confirmedTime, lang }));
      pendingRetryAction = { type: 'schedule', time: targetTime };
      const errText = resolvePushErrorMessage(reason);
      refreshReminderStatus({ tone: 'error', text: errText, showRetryBtn: true });
      FootyAnnouncer.announce(errText, 'polite');
    };

    Promise.resolve(updatePushReminderSchedule({ time: targetTime, lang, entry_source }))
      .then((res) => {
        if (reqId !== scheduleRequestSeq) return;
        if (res?.ok) {
          lastCommittedTime = targetTime;
          pendingRetryAction = null;
          if (timeInput && timeInput.value !== targetTime) timeInput.value = targetTime;
          if (gcalBtn)
            gcalBtn.setAttribute('href', buildGoogleCalendarUrl({ time: targetTime, lang }));
          if (trackChange) {
            trackEvent('daily_reminder_time_change', { value: targetTime, entry_source });
          }
          refreshReminderStatus();
          FootyAnnouncer.announce(
            pick(
              `Reminder time set to ${targetTime}.`,
              `Hora fijada a las ${targetTime}.`,
              `Horário do lembrete definido para ${targetTime}.`
            ),
            'polite'
          );
        } else {
          handleFailure(res?.reason || 'api_error');
        }
      })
      .catch(() => {
        handleFailure('network_error');
      });
  };

  pushToggleBtn?.addEventListener('click', () => {
    if (
      pushBusy ||
      pushToggleBtn.disabled ||
      pushToggleBtn.getAttribute('aria-disabled') === 'true'
    ) {
      return;
    }
    const latest = getReminderPrefs();
    const selectedTime = normalizeReminderTime(timeInput?.value ?? latest.time);

    if (latest.pushEnabled) {
      pushBusy = true;
      scheduleRequestSeq += 1;
      pendingRetryAction = null;
      pushToggleBtn.setAttribute('aria-busy', 'true');
      Promise.resolve(disablePushReminders({ time: selectedTime, lang, entry_source }))
        .then(() => {
          refreshReminderStatus();
        })
        .finally(() => {
          pushBusy = false;
          pushToggleBtn.removeAttribute('aria-busy');
        });
      return;
    }

    runEnablePush(selectedTime);
  });

  const syncReminderTime = (announce) => {
    const nextTime = normalizeReminderTime(timeInput?.value);
    if (timeInput && timeInput.value !== nextTime) timeInput.value = nextTime;
    const latestPrefs = getReminderPrefs();
    const latestSupport = getPushSupportState({ allowRemoteVapidKey: true });
    const isPushSyncActive = Boolean(
      latestSupport.reason !== 'unconfigured' &&
      latestPrefs.pushEnabled &&
      latestSupport.supported &&
      latestSupport.permission !== 'denied'
    );

    if (isPushSyncActive) {
      if (!announce) return nextTime;
      if (nextTime === lastCommittedTime) {
        scheduleRequestSeq += 1;
        pendingRetryAction = null;
        if (gcalBtn) gcalBtn.setAttribute('href', buildGoogleCalendarUrl({ time: nextTime, lang }));
        refreshReminderStatus();
        return nextTime;
      }
      commitPushScheduleUpdate(nextTime, { trackChange: true });
      return nextTime;
    }

    setReminderPrefs({ time: nextTime });
    if (gcalBtn) gcalBtn.setAttribute('href', buildGoogleCalendarUrl({ time: nextTime, lang }));
    refreshReminderStatus();
    if (announce) {
      FootyAnnouncer.announce(
        pick(
          `Reminder time set to ${nextTime}.`,
          `Hora fijada a las ${nextTime}.`,
          `Horário do lembrete definido para ${nextTime}.`
        ),
        'polite'
      );
      if (nextTime !== lastCommittedTime) {
        lastCommittedTime = nextTime;
        trackEvent('daily_reminder_time_change', { value: nextTime, entry_source });
      }
    }
    return nextTime;
  };

  timeInput?.addEventListener('change', () => syncReminderTime(true));
  timeInput?.addEventListener('input', () => syncReminderTime(false));

  icsBtn?.addEventListener('click', () => {
    const selectedTime = syncReminderTime(false);
    downloadDailyReminderIcs({ time: selectedTime, lang, entry_source });
    refreshReminderStatus();
  });

  gcalBtn?.addEventListener('click', () => {
    const selectedTime = syncReminderTime(false);
    openGoogleCalendarReminder({ time: selectedTime, lang, skipOpen: true, entry_source });
    refreshReminderStatus();
  });

  // Backup & Restore handlers
  const backupCopyBtn = modal.querySelector('#fa-backup-copy-btn');
  const backupExportBtn = modal.querySelector('#fa-backup-export-btn');
  const backupInput = modal.querySelector('#fa-backup-code-input');
  const backupRestoreBtn = modal.querySelector('#fa-backup-restore-btn');
  const backupImportFileBtn = modal.querySelector('#fa-backup-import-file-btn');
  const backupFileInput = modal.querySelector('#fa-backup-file-input');
  const backupReplaceRadio = modal.querySelector('#fa-backup-mode-replace');
  const backupStatusEl = modal.querySelector('#fa-backup-status');
  let replaceConfirmed = false;

  const showBackupStatus = (msg, tone = 'success') => {
    if (!backupStatusEl) return;
    backupStatusEl.textContent = msg;
    backupStatusEl.classList.remove('hidden', 'is-error', 'is-success', 'is-warn');
    backupStatusEl.classList.add(
      tone === 'error' ? 'is-error' : tone === 'warn' ? 'is-warn' : 'is-success'
    );
    FootyAnnouncer.announce(msg, 'polite');
  };

  backupReplaceRadio?.addEventListener?.('change', () => {
    replaceConfirmed = false;
  });

  backupCopyBtn?.addEventListener('click', () => {
    try {
      const code = encodeBackupCode(exportBackupPayload());
      const onCopied = () => {
        showBackupStatus(_tKey('backup_copied', 'Backup code copied to clipboard!'), 'success');
        trackEvent('backup_export', { method: 'code', entry_source });
      };
      const onCopyFallback = () => {
        if (backupInput) {
          backupInput.value = code;
          backupInput.focus?.();
          backupInput.select?.();
        }
        showBackupStatus(
          _tKey(
            'backup_copy_fallback',
            pick(
              'Could not copy automatically. Your backup code is selected below—press Ctrl/Cmd+C to copy.',
              'No se pudo copiar automáticamente. Tu código de copia está seleccionado abajo; pulsa Ctrl/Cmd+C para copiarlo.',
              'Não foi possível copiar automaticamente. Seu código de backup está selecionado abaixo—pressione Ctrl/Cmd+C para copiar.'
            )
          ),
          'warn'
        );
        trackEvent('backup_export_error', {
          method: 'code',
          reason: 'clipboard_unavailable',
          entry_source,
        });
      };
      if (navigator?.clipboard?.writeText) {
        navigator.clipboard.writeText(code).then(onCopied, onCopyFallback);
      } else {
        onCopyFallback();
      }
    } catch (err) {
      const code = /maximum size/i.test(String(err?.message || '')) ? 'too_large' : 'export_code';
      showBackupStatus(resolveBackupErrorMessage(code, lang), 'error');
      trackEvent('backup_export_error', {
        method: 'code',
        reason: 'export_failed',
        entry_source,
      });
    }
  });

  backupExportBtn?.addEventListener('click', () => {
    try {
      const { filename } = downloadBackupJson(exportBackupPayload());
      showBackupStatus(
        _tKey('backup_exported_json', `Backup downloaded (${filename}).`, { filename }),
        'success'
      );
      trackEvent('backup_export', { method: 'json', entry_source });
    } catch (_) {
      showBackupStatus(resolveBackupErrorMessage('export_json', lang), 'error');
      trackEvent('backup_export_error', {
        method: 'json',
        reason: 'export_failed',
        entry_source,
      });
    }
  });

  const runRestoreFromText = (rawText, backupSource = 'code') => {
    const mode = backupReplaceRadio?.checked ? 'replace' : 'merge';
    if (!String(rawText || '').trim()) {
      showBackupStatus(resolveBackupErrorMessage('empty', lang), 'error');
      trackEvent('backup_restore_error', {
        method: mode,
        backup_source: backupSource,
        reason: 'empty_input',
        entry_source,
      });
      return;
    }
    if (mode === 'replace' && !replaceConfirmed) {
      replaceConfirmed = true;
      showBackupStatus(
        _tKey(
          'backup_confirm_replace',
          'Click "Restore Data" again to confirm replacing all local data.'
        ),
        'warn'
      );
      return;
    }
    replaceConfirmed = false;
    const res = restoreBackup(rawText, { mode });
    if (!res.ok) {
      showBackupStatus(resolveBackupErrorMessage(res.code, lang), 'error');
      trackEvent('backup_restore_error', {
        method: mode,
        backup_source: backupSource,
        reason: 'invalid_payload',
        entry_source,
      });
      return;
    }
    if (backupInput) backupInput.value = '';
    applyDisplayPrefs(getDisplayPrefs(), 1);
    const restoredReminderPrefs = getReminderPrefs();
    const restoredTime = normalizeReminderTime(restoredReminderPrefs?.time);
    lastCommittedTime = restoredTime;
    if (timeInput) timeInput.value = restoredTime;
    if (gcalBtn) {
      gcalBtn.setAttribute('href', buildGoogleCalendarUrl({ time: restoredTime, lang }));
    }
    refreshReminderStatus();
    if (typeof window !== 'undefined' && window.FootyLobby) {
      window.FootyLobby.calculateGlobalStats?.();
      window.FootyLobby.renderDailyProgressStrip?.({ lang });
    }
    showBackupStatus(
      _tKey('backup_success', `Data restored (${res.keyCount} records)!`, { count: res.keyCount }),
      'success'
    );
    trackEvent('backup_restore', {
      method: mode,
      backup_source: backupSource,
      value: res.keyCount,
      entry_source,
    });
  };

  backupRestoreBtn?.addEventListener('click', () => {
    runRestoreFromText(backupInput?.value || '', 'code');
  });

  backupImportFileBtn?.addEventListener('click', () => {
    backupFileInput?.click?.();
  });

  backupFileInput?.addEventListener('change', () => {
    const file = backupFileInput.files?.[0];
    if (!file) return;
    if (typeof FileReader === 'function') {
      const reader = new FileReader();
      reader.onload = () => {
        backupFileInput.value = '';
        const text = String(reader.result || '');
        if (backupInput) backupInput.value = text;
        runRestoreFromText(text, 'file');
      };
      reader.onerror = () => {
        backupFileInput.value = '';
        const mode = backupReplaceRadio?.checked ? 'replace' : 'merge';
        showBackupStatus(resolveBackupErrorMessage('file_read', lang), 'error');
        trackEvent('backup_restore_error', {
          method: mode,
          backup_source: 'file',
          reason: 'file_read_error',
          entry_source,
        });
      };
      reader.readAsText(file);
    } else {
      backupFileInput.value = '';
    }
  });

  const bindToggle = (id, key, onVal, offVal, onMsg, offMsg) => {
    modal.querySelector(id)?.addEventListener('click', () => {
      const next = getDisplayPrefs()[key] === onVal ? offVal : onVal;
      setDisplayPrefs({ [key]: next });
      FootyAnnouncer.announce(next === onVal ? onMsg() : offMsg(), 'polite');
      trackEvent('display_setting_toggle', { setting: key, value: next });
    });
  };
  bindToggle(
    '#fa-toggle-dark-theme',
    'theme',
    'dark',
    'light',
    () => _tKey('settings_dark_theme_on_announce', 'Dark theme enabled.'),
    () => _tKey('settings_dark_theme_off_announce', 'Light mode enabled.')
  );
  bindToggle(
    '#fa-toggle-high-contrast',
    'contrast',
    'high',
    'default',
    () => _tKey('settings_high_contrast_on_announce', 'High contrast mode enabled.'),
    () => _tKey('settings_high_contrast_off_announce', 'High contrast mode disabled.')
  );
  bindToggle(
    '#fa-toggle-sound-effects',
    'sound',
    'on',
    'off',
    () => _tKey('sfx_on', 'Sound on.'),
    () => _tKey('sfx_off', 'Sound off.')
  );

  modal.classList.remove('hidden');
  FootyDialog.open(modal, {
    triggerEl: triggerEl || $id('fa-settings-btn'),
    labelledBy: 'fa-settings-modal-title',
    onRequestClose: closeSettingsModal,
  });
  if (opts?.focusSection === 'reminders') {
    const remindersSec = modal.querySelector('#fa-settings-reminders');
    remindersSec?.scrollIntoView?.({ behavior: 'auto', block: 'start' });
    const pushToggle = modal.querySelector('#fa-toggle-push-reminders');
    const canFocusPushToggle =
      pushToggle && !pushToggle.disabled && pushToggle.getAttribute?.('aria-disabled') !== 'true';
    (canFocusPushToggle ? pushToggle : modal.querySelector('#fa-reminder-time-input'))?.focus?.();
  } else if (opts?.focusSection === 'backup') {
    const backupSec = modal.querySelector('#fa-backup-section');
    backupSec?.scrollIntoView?.({ behavior: 'auto', block: 'start' });
    modal.querySelector('#fa-backup-copy-btn')?.focus?.();
  }
  trackEvent('settings_modal_open', { entry_source });
}

function _createSettingsButton() {
  const btn = $el('button');
  btn.id = 'fa-settings-btn';
  btn.type = 'button';
  btn.className =
    'fa-header-settings-btn text-on-surface-variant hover:text-accent transition-colors p-1.5 rounded-lg hover:bg-white/5 cursor-pointer';
  btn.setAttribute('aria-label', _tKey('settings_btn_aria', 'Display settings'));
  btn.setAttribute('title', _tKey('settings_title', 'Settings'));
  btn.innerHTML = faIconSvg(
    'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6m7.4 6a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
    20
  );

  btn.addEventListener('click', () => {
    openSettingsModal(btn);
  });

  return btn;
}

export function initDisplaySettings() {
  if (typeof document === 'undefined') return;

  // Always synchronize root attributes/classes with persisted preferences
  applyDisplayPrefs(getDisplayPrefs());

  if ($id('fa-settings-btn')) return;

  const header =
    typeof document.querySelector === 'function' ? document.querySelector('header') : null;
  if (!header) return;

  const htpBtn = $id('how-to-play-btn');
  if (htpBtn && htpBtn.parentNode) {
    const btn = _createSettingsButton();
    htpBtn.parentNode.insertBefore(btn, htpBtn.nextSibling || null);
    return;
  }

  const langSwitcher = $id('lang-switcher');
  if (langSwitcher && langSwitcher.parentNode) {
    const btn = _createSettingsButton();
    langSwitcher.parentNode.insertBefore(btn, langSwitcher.nextSibling || null);
    return;
  }

  const backLobbyLink = $id('nav-back-lobby');
  if (backLobbyLink && backLobbyLink.parentNode) {
    const btn = _createSettingsButton();
    backLobbyLink.parentNode.insertBefore(btn, backLobbyLink);
    return;
  }

  const lastContainer =
    typeof header.querySelector === 'function'
      ? header.querySelector(':scope > div:last-child, :scope > nav:last-child')
      : null;
  if (lastContainer && typeof lastContainer.appendChild === 'function') {
    lastContainer.appendChild(_createSettingsButton());
    return;
  }

  if (typeof header.appendChild === 'function') {
    header.appendChild(_createSettingsButton());
  }
}
