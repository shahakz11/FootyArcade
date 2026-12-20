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
} from './core.js';
import { FootyAnnouncer, FootyDialog } from './accessibility.js';
import { trackEvent } from './analytics.js';

export const DISPLAY_PREFS_STORAGE_KEY = 'footy_v2_display_prefs';
const DEFAULT_DISPLAY_PREFS = Object.freeze({
  theme: 'dark',
  contrast: 'default',
});

let _memoryDisplayPrefs = null;

function _normalizePrefs(raw) {
  const theme = raw && raw.theme === 'light' ? 'light' : 'dark';
  const contrast = raw && raw.contrast === 'high' ? 'high' : 'default';
  return { theme, contrast };
}

export function getDisplayPrefs() {
  try {
    if (typeof localStorage !== 'undefined' && localStorage) {
      const raw = localStorage.getItem(DISPLAY_PREFS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        const normalized = _normalizePrefs(parsed);
        _memoryDisplayPrefs = normalized;
        return { ...normalized };
      }
    }
  } catch (e) {}

  if (_memoryDisplayPrefs) {
    return { ..._memoryDisplayPrefs };
  }
  return { ...DEFAULT_DISPLAY_PREFS };
}

export function applyDisplayPrefs(prefs) {
  const normalized = _normalizePrefs(prefs);
  _memoryDisplayPrefs = normalized;

  if (typeof document !== 'undefined' && document.documentElement) {
    const root = document.documentElement;
    if (typeof root.setAttribute === 'function') {
      root.setAttribute('data-theme', normalized.theme);
      root.setAttribute('data-contrast', normalized.contrast);
    }
    if (root.classList) {
      if (normalized.theme === 'light') {
        root.classList.remove('dark');
      } else {
        root.classList.add('dark');
      }
    }
  }

  return normalized;
}

export function setDisplayPrefs(partial) {
  const current = getDisplayPrefs();
  const next = _normalizePrefs({ ...current, ...(partial || {}) });
  _memoryDisplayPrefs = next;

  try {
    if (typeof localStorage !== 'undefined' && localStorage) {
      localStorage.setItem(DISPLAY_PREFS_STORAGE_KEY, JSON.stringify(next));
    }
  } catch (e) {}

  applyDisplayPrefs(next);
  _syncSettingsSwitchStates(next);

  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      const evt =
        typeof CustomEvent === 'function'
          ? new CustomEvent('footy:display-prefs-changed', { detail: { ...next } })
          : { type: 'footy:display-prefs-changed', detail: { ...next } };
      window.dispatchEvent(evt);
    } catch (e) {}
  }

  return next;
}

function _syncSettingsSwitchStates(prefs) {
  const current = _normalizePrefs(prefs);
  $id('fa-toggle-dark-theme')?.setAttribute?.(
    'aria-checked',
    current.theme === 'dark' ? 'true' : 'false'
  );
  $id('fa-toggle-high-contrast')?.setAttribute?.(
    'aria-checked',
    current.contrast === 'high' ? 'true' : 'false'
  );
}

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
  const isEs = isSpanishLocale();
  const esc = escapeStatsHtml;
  const t = (k, en, es) => _tKey(k, isEs ? es : en);

  const renderRow = (prefix, toggleId, checked, label, desc) =>
    `<div class="fa-settings-row"><div class="fa-settings-copy">` +
    `<span id="fa-setting-${prefix}-label" class="fa-settings-row-label">${esc(label)}</span>` +
    `<span id="fa-setting-${prefix}-desc" class="fa-settings-row-desc">${esc(desc)}</span>` +
    `</div><button type="button" id="${toggleId}" class="fa-switch" role="switch" aria-checked="${checked ? 'true' : 'false'}" aria-labelledby="fa-setting-${prefix}-label" aria-describedby="fa-setting-${prefix}-desc"><span class="fa-switch-thumb" aria-hidden="true"></span></button></div>`;

  modal.innerHTML =
    `<div class="fa-settings-card"><div class="fa-settings-header"><div>` +
    `<h2 id="fa-settings-modal-title" class="fa-settings-title font-headline">${esc(t('settings_title', 'Settings', 'Ajustes'))}</h2>` +
    `<p class="fa-settings-subtitle">${esc(t('settings_subtitle', 'DISPLAY PREFERENCES', 'PREFERENCIAS DE PANTALLA'))}</p>` +
    `</div><button type="button" id="fa-settings-close-btn" class="fa-settings-close-btn" aria-label="${esc(t('settings_close_aria', 'Close settings', 'Cerrar ajustes'))}">` +
    faIconSvg(ICON_CLOSE, 20, '', '', 2.25) +
    `</button></div><div class="fa-settings-list">` +
    renderRow(
      'dark',
      'fa-toggle-dark-theme',
      prefs.theme === 'dark',
      t('settings_dark_theme_label', 'Dark Theme', 'Tema Oscuro'),
      t(
        'settings_dark_theme_desc',
        'Use a dark stadium surface. Turn off for Light Mode.',
        'Usa una superficie oscura. Desactívalo para el Modo Claro.'
      )
    ) +
    renderRow(
      'hc',
      'fa-toggle-high-contrast',
      prefs.contrast === 'high',
      t('settings_high_contrast_label', 'High Contrast Mode', 'Modo Alto Contraste'),
      t(
        'settings_high_contrast_desc',
        'For improved color vision. Uses orange and sky blue for states and shared grids.',
        'Para mejor visión del color. Usa naranja y azul cielo en estados y resultados.'
      )
    ) +
    `</div></div>`;

  modal.querySelector('#fa-settings-close-btn')?.addEventListener('click', closeSettingsModal);

  const bindToggle = (id, key, onVal, offVal, onMsg, offMsg) => {
    modal.querySelector(id)?.addEventListener('click', () => {
      const next = getDisplayPrefs()[key] === onVal ? offVal : onVal;
      setDisplayPrefs({ [key]: next });
      FootyAnnouncer.announce(t(...(next === onVal ? onMsg : offMsg)), 'polite');
      trackEvent('display_setting_toggle', { setting: key, value: next });
    });
  };
  bindToggle(
    '#fa-toggle-dark-theme',
    'theme',
    'dark',
    'light',
    ['settings_dark_theme_on_announce', 'Dark theme enabled.', 'Tema oscuro activado.'],
    ['settings_dark_theme_off_announce', 'Light mode enabled.', 'Modo claro activado.']
  );
  bindToggle(
    '#fa-toggle-high-contrast',
    'contrast',
    'high',
    'default',
    [
      'settings_high_contrast_on_announce',
      'High contrast mode enabled.',
      'Modo de alto contraste activado.',
    ],
    [
      'settings_high_contrast_off_announce',
      'High contrast mode disabled.',
      'Modo de alto contraste desactivado.',
    ]
  );

  modal.classList.remove('hidden');
  FootyDialog.open(modal, {
    triggerEl: triggerEl || $id('fa-settings-btn'),
    labelledBy: 'fa-settings-modal-title',
    onRequestClose: closeSettingsModal,
  });
  trackEvent('settings_modal_open');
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
