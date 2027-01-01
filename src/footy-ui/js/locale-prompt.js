// Lazy browser-locale switch banner (loaded only on first-visit locale mismatch)
import { $el, ICON_CLOSE, faIconSvg, getLocale } from './core.js';
import { focusSafely } from './accessibility.js';
import { getActiveGameMetadata, trackEvent } from './analytics.js';

export const LOCALE_PROMPT_DISMISSED_KEY = 'playmaker_locale_prompt_dismissed';
export const LOCALE_PROMPT_BANNER_ID = 'fa-locale-prompt-banner';

const LOCALE_PROMPT_COPY = {
  es: {
    lang: 'es',
    hreflang: 'es',
    regionLabel: 'Sugerencia de idioma',
    message: '¿Prefieres jugar en español?',
    cta: 'Cambiar a Español',
    dismissLabel: 'Cerrar sugerencia de idioma',
  },
  pt: {
    lang: 'pt-BR',
    hreflang: 'pt-BR',
    regionLabel: 'Sugestão de idioma',
    message: 'Prefere jogar em português?',
    cta: 'Mudar para Português',
    dismissLabel: 'Fechar sugestão de idioma',
  },
};

const LOCALE_PROMPT_CSS = `
.fa-locale-prompt{width:100%;max-width:100%;box-sizing:border-box;display:flex;align-items:center;justify-content:space-between;gap:.65rem;padding:.5rem .85rem;border-radius:.85rem;border:1px solid rgba(5,150,105,.38);border-left:4px solid #059669;background:#fff;color:#0f172a;box-shadow:0 2px 10px rgba(15,23,42,.06)}
.fa-locale-prompt-msg{margin:0;min-width:0;flex:1 1 auto;font-size:.875rem;font-weight:600;line-height:1.3;color:var(--fa-text-strong,#0f172a)}
.fa-locale-prompt-actions{display:inline-flex;align-items:center;flex-shrink:0;gap:.35rem}
.fa-locale-prompt-cta,.fa-locale-prompt-dismiss{display:inline-flex;align-items:center;justify-content:center;min-height:44px;box-sizing:border-box;cursor:pointer;text-decoration:none}
.fa-locale-prompt-cta{padding:.45rem .85rem;border-radius:.65rem;border:1px solid #065f46;background:#047857;color:#fff;font-family:var(--fa-font-mono,ui-monospace,monospace);font-size:.75rem;font-weight:700;letter-spacing:.03em;text-transform:uppercase;white-space:nowrap;transition:background-color .15s ease,border-color .15s ease}
.fa-locale-prompt-cta:hover{background:#065f46;border-color:#065f46}
.fa-locale-prompt-dismiss{min-width:44px;border-radius:.55rem;border:0;background:transparent;color:var(--fa-text-muted,#475569)}
.fa-locale-prompt-dismiss:hover{color:var(--fa-text-strong,#0f172a);background:var(--fa-surface-subtle-hover-bg,rgba(15,23,42,.06))}
.fa-locale-prompt-cta:focus-visible,.fa-locale-prompt-dismiss:focus-visible{outline:2px solid rgb(var(--fa-accent-rgb,5,150,105));outline-offset:2px}
:root[data-theme='dark'] .fa-locale-prompt{background:rgba(16,185,129,.12);border-color:rgba(16,185,129,.48);border-left-color:#10b981;color:#f8fafc}
:root[data-theme='dark'] .fa-locale-prompt-cta{border-color:#10b981;background:#10b981;color:#022c22}
:root[data-theme='dark'] .fa-locale-prompt-dismiss{color:#cbd5e1}
:root[data-contrast='high'] .fa-locale-prompt{border-width:2px;border-left-width:5px}
@media (max-width:639px){.fa-locale-prompt{gap:.4rem;padding:.4rem .55rem}.fa-locale-prompt-msg{font-size:.8125rem;line-height:1.25}.fa-locale-prompt-cta{padding:.35rem .65rem;font-size:.6875rem;white-space:normal;text-align:center}}
@media (max-width:359px){.fa-locale-prompt{flex-wrap:wrap}.fa-locale-prompt-msg{flex:1 1 100%}.fa-locale-prompt-actions{flex:1 1 100%;justify-content:flex-end}.fa-locale-prompt-cta{flex:1 1 auto}}
`;

function ensureLocalePromptStyles(doc) {
  const parent = doc?.head || doc?.documentElement;
  if (!parent || typeof doc.createElement !== 'function') return;
  if (doc.querySelector?.('style[data-fa-css="locale-prompt"]')) return;
  const style = doc.createElement('style');
  style.setAttribute?.('data-fa-css', 'locale-prompt');
  style.textContent = LOCALE_PROMPT_CSS;
  parent.appendChild?.(style);
}

export function showLocalePrompt(targetLocale, opts = {}) {
  const copy = LOCALE_PROMPT_COPY[targetLocale];
  const doc = opts.doc || (typeof document < 'u' ? document : null);
  const i18n = opts.i18n || (typeof FootyI18n < 'u' ? FootyI18n : null);
  const storage =
    opts.storage !== undefined ? opts.storage : typeof localStorage < 'u' ? localStorage : null;
  if (!copy || !doc || !i18n?.getCounterpartUrl) return null;
  if (doc.getElementById?.(LOCALE_PROMPT_BANNER_ID)) return null;
  if (
    targetLocale === 'pt' &&
    typeof i18n.hasPortugueseCounterpart === 'function' &&
    !i18n.hasPortugueseCounterpart()
  ) {
    return null;
  }

  const targetHref = i18n.getCounterpartUrl(targetLocale);
  if (!targetHref) return null;

  ensureLocalePromptStyles(doc);

  const banner = doc.createElement ? doc.createElement('section') : $el('section');
  banner.id = LOCALE_PROMPT_BANNER_ID;
  banner.className = 'fa-locale-prompt';
  banner.setAttribute?.('role', 'region');
  banner.setAttribute?.('aria-label', copy.regionLabel);
  banner.setAttribute?.('lang', copy.lang);

  const msg = doc.createElement ? doc.createElement('p') : $el('p');
  msg.className = 'fa-locale-prompt-msg';
  msg.textContent = copy.message;

  const actions = doc.createElement ? doc.createElement('div') : $el('div');
  actions.className = 'fa-locale-prompt-actions';

  const cta = doc.createElement ? doc.createElement('a') : $el('a');
  cta.className = 'fa-locale-prompt-cta';
  cta.setAttribute?.('href', targetHref);
  cta.setAttribute?.('hreflang', copy.hreflang);
  cta.setAttribute?.('lang', copy.lang);
  cta.setAttribute?.('data-target-lang', targetLocale);
  cta.textContent = copy.cta;
  cta.addEventListener?.('click', (event) => {
    i18n.setLang?.(targetLocale);
    if (!event?.__faLangSwitchTracked) {
      if (event && typeof event === 'object') event.__faLangSwitchTracked = true;
      const sourceLocale = getLocale();
      const meta = getActiveGameMetadata();
      trackEvent('language_switch_click', {
        gameId: meta.gameId,
        locale: sourceLocale,
        source_locale: sourceLocale,
        target_locale: targetLocale,
        entry_source: 'locale_prompt_banner',
        extraDetails: `from: ${sourceLocale} | to: ${targetLocale}`,
      });
    }
  });

  const dismissBtn = doc.createElement ? doc.createElement('button') : $el('button');
  dismissBtn.type = 'button';
  dismissBtn.className = 'fa-locale-prompt-dismiss';
  dismissBtn.setAttribute?.('aria-label', copy.dismissLabel);
  dismissBtn.setAttribute?.('title', copy.dismissLabel);
  dismissBtn.innerHTML = faIconSvg(ICON_CLOSE, 18);
  dismissBtn.addEventListener?.('click', () => {
    try {
      storage?.setItem?.(LOCALE_PROMPT_DISMISSED_KEY, '1');
    } catch {}
    const activeEl = doc.activeElement;
    const focusInside =
      activeEl === dismissBtn ||
      activeEl === cta ||
      activeEl === banner ||
      Boolean(banner.contains?.(activeEl));
    banner.remove?.();
    if (focusInside) {
      const fallbackTarget =
        doc.querySelector?.('main') || doc.querySelector?.('#lang-switcher a') || doc.body;
      focusSafely(fallbackTarget);
    }
  });

  actions.appendChild(cta);
  actions.appendChild(dismissBtn);
  banner.appendChild(msg);
  banner.appendChild(actions);

  const main = doc.querySelector?.('main');
  if (main) {
    if (main.insertBefore) main.insertBefore(banner, main.firstChild || null);
    else main.prepend?.(banner);
  } else {
    const header = doc.querySelector?.('header');
    if (header?.parentNode?.insertBefore) {
      header.parentNode.insertBefore(banner, header.nextSibling || null);
    } else if (doc.body?.insertBefore) {
      doc.body.insertBefore(banner, doc.body.firstChild || null);
    } else {
      doc.body?.appendChild?.(banner);
    }
  }

  return banner;
}
