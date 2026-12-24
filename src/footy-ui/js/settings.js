// Shared Display Settings modal (#fa-settings-modal), header trigger (#fa-settings-btn),
// and persisted Light Mode / High Contrast Mode preferences.
import {
  $id,
  $el,
  isSpanishLocale,
  _tKey,
  escapeStatsHtml,
  faIconSvg,
  ICON_CLOSE,
  getDisplayPrefs,
  setDisplayPrefs,
  applyDisplayPrefs,
} from './core.js';
import { FootyAnnouncer, FootyDialog } from './accessibility.js';
import { trackEvent } from './analytics.js';
import {
  getReminderPrefs,
  setReminderPrefs,
  normalizeReminderTime,
  buildGoogleCalendarUrl,
  downloadDailyReminderIcs,
  openGoogleCalendarReminder,
} from './reminders.js';

export {
  getReminderPrefs,
  setReminderPrefs,
  buildDailyReminderIcs,
  buildGoogleCalendarUrl,
  downloadDailyReminderIcs,
  openGoogleCalendarReminder,
} from './reminders.js';

const ICON_CALENDAR = 'M3 4h18v18H3zm13-2v4M8 2v4M3 10h18';
const ICON_EXTERNAL_LINK =
  'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6m4-3h6v6m-11 5L21 3';

function _ensureSettingsModal() {
  let modal = $id('fa-settings-modal');
  if (!modal) {
    modal = $el('div');
    modal.id = 'fa-settings-modal';
    modal.className = 'hidden';
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeSettingsModal();
    });
    document.body.appendChild(modal);
  }
  return modal;
}

export function closeSettingsModal() {
  const modal = $id('fa-settings-modal');
  if (!modal) return;
  FootyDialog.close(modal);
  modal.classList.add('hidden');
}

export function openSettingsModal(triggerEl) {
  if (typeof document === 'undefined' || !document.body) return;
  const modal = _ensureSettingsModal();
  const prefs = getDisplayPrefs();
  const reminderPrefs = getReminderPrefs();
  const isEs = isSpanishLocale();
  const esc = escapeStatsHtml;
  const initialGcalUrl = buildGoogleCalendarUrl({ time: reminderPrefs.time, isEs });

  const renderRow = (prefix, toggleId, checked, label, desc) =>
    `<div class="fa-settings-row"><div class="fa-settings-copy">` +
    `<span id="fa-setting-${prefix}-label" class="fa-settings-row-label">${esc(label)}</span>` +
    `<span id="fa-setting-${prefix}-desc" class="fa-settings-row-desc">${esc(desc)}</span>` +
    `</div><button type="button" id="${toggleId}" class="fa-switch" role="switch" aria-checked="${checked ? 'true' : 'false'}" aria-labelledby="fa-setting-${prefix}-label" aria-describedby="fa-setting-${prefix}-desc"><span class="fa-switch-thumb" aria-hidden="true"></span></button></div>`;

  modal.innerHTML =
    `<div class="fa-settings-card"><div class="fa-settings-header"><div>` +
    `<h2 id="fa-settings-modal-title" class="fa-settings-title font-headline">${esc(_tKey('settings_title', isEs ? 'Ajustes' : 'Settings'))}</h2>` +
    `<p class="fa-settings-subtitle">${esc(_tKey('settings_subtitle', isEs ? 'PREFERENCIAS DE PANTALLA' : 'DISPLAY PREFERENCES'))}</p>` +
    `</div><button type="button" id="fa-settings-close-btn" class="fa-settings-close-btn" aria-label="${esc(_tKey('settings_close_aria', isEs ? 'Cerrar ajustes' : 'Close settings'))}">` +
    faIconSvg(ICON_CLOSE, 20, '', '', 2.25) +
    `</button></div><div class="fa-settings-list">` +
    renderRow(
      'dark',
      'fa-toggle-dark-theme',
      prefs.theme === 'dark',
      _tKey('settings_dark_theme_label', isEs ? 'Tema Oscuro' : 'Dark Theme'),
      _tKey(
        'settings_dark_theme_desc',
        isEs
          ? 'Usa una superficie oscura. Desactívalo para el Modo Claro.'
          : 'Use a dark stadium surface. Turn off for Light Mode.'
      )
    ) +
    renderRow(
      'hc',
      'fa-toggle-high-contrast',
      prefs.contrast === 'high',
      _tKey('settings_high_contrast_label', isEs ? 'Modo Alto Contraste' : 'High Contrast Mode'),
      _tKey(
        'settings_high_contrast_desc',
        isEs
          ? 'Para mejor visión del color. Usa naranja y azul cielo en estados y resultados.'
          : 'For improved color vision. Uses orange and sky blue for states and shared grids.'
      )
    ) +
    renderRow(
      'sfx',
      'fa-toggle-sound-effects',
      prefs.sound !== 'off',
      _tKey('sfx_label', isEs ? 'Efectos de Sonido' : 'Sound Effects'),
      _tKey('sfx_desc', isEs ? 'Sonidos y háptica al jugar.' : 'Audio cues & haptics.')
    ) +
    `</div><div class="fa-settings-section fa-reminders-section">` +
    `<h3 class="fa-settings-section-title">${esc(_tKey('rem_sub', isEs ? 'RECORDATORIOS DIARIOS' : 'DAILY REMINDERS'))}</h3>` +
    `<div class="fa-settings-row fa-reminder-time-row"><div class="fa-settings-copy">` +
    `<label for="fa-reminder-time-input" id="fa-setting-reminder-label" class="fa-settings-row-label">${esc(_tKey('rem_lbl', isEs ? 'Hora del Recordatorio Diario' : 'Daily Reminder Time'))}</label>` +
    `<span id="fa-setting-reminder-desc" class="fa-settings-row-desc">${esc(_tKey('rem_desc', isEs ? 'Elige cuándo recibir aviso antes del reinicio 00:00 UTC' : 'Choose when to get reminded before the 00:00 UTC reset'))}</span>` +
    `</div><input type="time" id="fa-reminder-time-input" class="fa-reminder-time-input" value="${esc(reminderPrefs.time)}" aria-labelledby="fa-setting-reminder-label" aria-describedby="fa-setting-reminder-desc" /></div>` +
    `<div class="fa-reminder-actions">` +
    `<button type="button" id="fa-reminder-ics-btn" class="fa-reminder-btn fa-reminder-btn--primary">${faIconSvg(ICON_CALENDAR, 15, 'shrink-0')}<span>${esc(_tKey('rem_ics', isEs ? 'Descargar .ics' : 'Download .ics'))}</span></button>` +
    `<a id="fa-reminder-gcal-btn" href="${esc(initialGcalUrl)}" target="_blank" rel="noopener noreferrer" class="fa-reminder-btn fa-reminder-btn--secondary">${faIconSvg(ICON_EXTERNAL_LINK, 15, 'shrink-0')}<span>Google Calendar</span></a>` +
    `</div><p class="fa-reminder-caption">${esc(_tKey('rem_cap', isEs ? 'Compatible con Apple, Google Calendar y Outlook. Sin cuenta.' : 'Works with Apple Calendar, Google Calendar, and Outlook. No account needed.'))}</p>` +
    `</div></div>`;

  modal.querySelector('#fa-settings-close-btn')?.addEventListener('click', closeSettingsModal);

  const timeInput = modal.querySelector('#fa-reminder-time-input');
  const icsBtn = modal.querySelector('#fa-reminder-ics-btn');
  const gcalBtn = modal.querySelector('#fa-reminder-gcal-btn');

  const triggerId = triggerEl?.id || '';
  const entry_source =
    {
      'fa-modal-reminder-btn': 'result_modal_reminder_cta',
      'fa-settings-btn': 'header_settings_btn',
    }[triggerId] ||
    triggerId ||
    'programmatic';
  let lastCommittedTime = reminderPrefs.time;

  const syncReminderTime = (announce) => {
    const nextTime = normalizeReminderTime(timeInput?.value);
    if (timeInput && timeInput.value !== nextTime) timeInput.value = nextTime;
    setReminderPrefs({ time: nextTime });
    if (gcalBtn) gcalBtn.setAttribute('href', buildGoogleCalendarUrl({ time: nextTime, isEs }));
    if (announce) {
      FootyAnnouncer.announce(
        isEs ? `Hora fijada a las ${nextTime}.` : `Reminder time set to ${nextTime}.`,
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
    downloadDailyReminderIcs({ time: selectedTime, isEs, entry_source });
  });

  gcalBtn?.addEventListener('click', () => {
    const selectedTime = syncReminderTime(false);
    openGoogleCalendarReminder({ time: selectedTime, isEs, skipOpen: true, entry_source });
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
    () =>
      _tKey(
        'settings_dark_theme_on_announce',
        isEs ? 'Tema oscuro activado.' : 'Dark theme enabled.'
      ),
    () =>
      _tKey(
        'settings_dark_theme_off_announce',
        isEs ? 'Modo claro activado.' : 'Light mode enabled.'
      )
  );
  bindToggle(
    '#fa-toggle-high-contrast',
    'contrast',
    'high',
    'default',
    () =>
      _tKey(
        'settings_high_contrast_on_announce',
        isEs ? 'Modo de alto contraste activado.' : 'High contrast mode enabled.'
      ),
    () =>
      _tKey(
        'settings_high_contrast_off_announce',
        isEs ? 'Modo de alto contraste desactivado.' : 'High contrast mode disabled.'
      )
  );
  bindToggle(
    '#fa-toggle-sound-effects',
    'sound',
    'on',
    'off',
    () => _tKey('sfx_on', isEs ? 'Sonido activado.' : 'Sound on.'),
    () => _tKey('sfx_off', isEs ? 'Sonido desactivado.' : 'Sound off.')
  );

  modal.classList.remove('hidden');
  FootyDialog.open(modal, {
    triggerEl: triggerEl || $id('fa-settings-btn'),
    labelledBy: 'fa-settings-modal-title',
    onRequestClose: closeSettingsModal,
  });
  trackEvent('settings_modal_open', { entry_source });
}

function _createSettingsButton() {
  const isEs = isSpanishLocale();
  const btn = $el('button');
  btn.id = 'fa-settings-btn';
  btn.type = 'button';
  btn.className =
    'fa-header-settings-btn text-on-surface-variant hover:text-accent transition-colors p-1.5 rounded-lg hover:bg-white/5 cursor-pointer';
  btn.setAttribute(
    'aria-label',
    _tKey('settings_btn_aria', isEs ? 'Ajustes de pantalla' : 'Display settings')
  );
  btn.setAttribute('title', _tKey('settings_title', isEs ? 'Ajustes' : 'Settings'));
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
