// Shared Display Settings modal (#fa-settings-modal), header trigger (#fa-settings-btn),
// and persisted Light Mode / High Contrast Mode preferences.
import { $id, $el, isSpanishLocale, _tKey, escapeStatsHtml } from './core.js';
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

function _settingsT(key, fallback) {
  return _tKey(key, fallback);
}

function _settingsSvg(size, strokeWidth, innerPaths) {
  return (
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" ` +
    `stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" ` +
    `stroke-linejoin="round" aria-hidden="true" focusable="false">${innerPaths}</svg>`
  );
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
  const darkSwitch = $id('fa-toggle-dark-theme');
  if (darkSwitch && typeof darkSwitch.setAttribute === 'function') {
    darkSwitch.setAttribute('aria-checked', current.theme === 'dark' ? 'true' : 'false');
  }
  const hcSwitch = $id('fa-toggle-high-contrast');
  if (hcSwitch && typeof hcSwitch.setAttribute === 'function') {
    hcSwitch.setAttribute('aria-checked', current.contrast === 'high' ? 'true' : 'false');
  }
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

  const title = _settingsT('settings_title', isEs ? 'Ajustes' : 'Settings');
  const subtitle = _settingsT(
    'settings_subtitle',
    isEs ? 'PREFERENCIAS DE PANTALLA' : 'DISPLAY PREFERENCES'
  );
  const closeAria = _settingsT('settings_close_aria', isEs ? 'Cerrar ajustes' : 'Close settings');
  const darkLabel = _settingsT('settings_dark_theme_label', isEs ? 'Tema Oscuro' : 'Dark Theme');
  const darkDesc = _settingsT(
    'settings_dark_theme_desc',
    isEs
      ? 'Usa una superficie oscura. Desactívalo para el Modo Claro.'
      : 'Use a dark stadium surface. Turn off for Light Mode.'
  );
  const hcLabel = _settingsT(
    'settings_high_contrast_label',
    isEs ? 'Modo Alto Contraste' : 'High Contrast Mode'
  );
  const hcDesc = _settingsT(
    'settings_high_contrast_desc',
    isEs
      ? 'Para mejor visión del color. Usa naranja y azul cielo en estados y resultados.'
      : 'For improved color vision. Uses orange and sky blue for states and shared grids.'
  );

  const isDark = prefs.theme === 'dark';
  const isHighContrast = prefs.contrast === 'high';

  modal.innerHTML =
    `<div class="fa-settings-card">` +
    `<div class="fa-settings-header">` +
    `<div>` +
    `<h2 id="fa-settings-modal-title" class="fa-settings-title font-headline">${escapeStatsHtml(title)}</h2>` +
    `<p class="fa-settings-subtitle">${escapeStatsHtml(subtitle)}</p>` +
    `</div>` +
    `<button type="button" id="fa-settings-close-btn" class="fa-settings-close-btn" aria-label="${escapeStatsHtml(closeAria)}">` +
    _settingsSvg(20, 2.25, '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>') +
    `</button>` +
    `</div>` +
    `<div class="fa-settings-list">` +
    `<div class="fa-settings-row">` +
    `<div class="fa-settings-copy">` +
    `<span id="fa-setting-dark-label" class="fa-settings-row-label">${escapeStatsHtml(darkLabel)}</span>` +
    `<span id="fa-setting-dark-desc" class="fa-settings-row-desc">${escapeStatsHtml(darkDesc)}</span>` +
    `</div>` +
    `<button type="button" id="fa-toggle-dark-theme" class="fa-switch" role="switch" aria-checked="${isDark ? 'true' : 'false'}" aria-labelledby="fa-setting-dark-label" aria-describedby="fa-setting-dark-desc">` +
    `<span class="fa-switch-thumb" aria-hidden="true"></span>` +
    `</button>` +
    `</div>` +
    `<div class="fa-settings-row">` +
    `<div class="fa-settings-copy">` +
    `<span id="fa-setting-hc-label" class="fa-settings-row-label">${escapeStatsHtml(hcLabel)}</span>` +
    `<span id="fa-setting-hc-desc" class="fa-settings-row-desc">${escapeStatsHtml(hcDesc)}</span>` +
    `</div>` +
    `<button type="button" id="fa-toggle-high-contrast" class="fa-switch" role="switch" aria-checked="${isHighContrast ? 'true' : 'false'}" aria-labelledby="fa-setting-hc-label" aria-describedby="fa-setting-hc-desc">` +
    `<span class="fa-switch-thumb" aria-hidden="true"></span>` +
    `</button>` +
    `</div>` +
    `</div>` +
    `</div>`;

  const closeBtn = modal.querySelector('#fa-settings-close-btn');
  if (closeBtn) {
    closeBtn.addEventListener('click', closeSettingsModal);
  }

  const darkSwitch = modal.querySelector('#fa-toggle-dark-theme');
  if (darkSwitch) {
    darkSwitch.addEventListener('click', () => {
      const current = getDisplayPrefs();
      const nextTheme = current.theme === 'dark' ? 'light' : 'dark';
      setDisplayPrefs({ theme: nextTheme });
      const msg =
        nextTheme === 'dark'
          ? _settingsT(
              'settings_dark_theme_on_announce',
              isEs ? 'Tema oscuro activado.' : 'Dark theme enabled.'
            )
          : _settingsT(
              'settings_dark_theme_off_announce',
              isEs ? 'Modo claro activado.' : 'Light mode enabled.'
            );
      FootyAnnouncer.announce(msg, 'polite');
      trackEvent('display_setting_toggle', { setting: 'theme', value: nextTheme });
    });
  }

  const hcSwitch = modal.querySelector('#fa-toggle-high-contrast');
  if (hcSwitch) {
    hcSwitch.addEventListener('click', () => {
      const current = getDisplayPrefs();
      const nextContrast = current.contrast === 'high' ? 'default' : 'high';
      setDisplayPrefs({ contrast: nextContrast });
      const msg =
        nextContrast === 'high'
          ? _settingsT(
              'settings_high_contrast_on_announce',
              isEs ? 'Modo de alto contraste activado.' : 'High contrast mode enabled.'
            )
          : _settingsT(
              'settings_high_contrast_off_announce',
              isEs ? 'Modo de alto contraste desactivado.' : 'High contrast mode disabled.'
            );
      FootyAnnouncer.announce(msg, 'polite');
      trackEvent('display_setting_toggle', { setting: 'contrast', value: nextContrast });
    });
  }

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
  const btnAria = _settingsT(
    'settings_btn_aria',
    isEs ? 'Ajustes de pantalla' : 'Display settings'
  );
  const btnTitle = _settingsT('settings_title', isEs ? 'Ajustes' : 'Settings');

  const btn = $el('button');
  btn.id = 'fa-settings-btn';
  btn.type = 'button';
  btn.className =
    'fa-header-settings-btn text-on-surface-variant hover:text-accent transition-colors p-1.5 rounded-lg hover:bg-white/5 cursor-pointer';
  btn.setAttribute('aria-label', btnAria);
  btn.setAttribute('title', btnTitle);
  btn.innerHTML = _settingsSvg(
    20,
    2,
    '<circle cx="12" cy="12" r="3"/>' +
      '<path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>'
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
  }
}
