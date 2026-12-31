// Lightweight, zero-UI-dependency share transport, clipboard fallback, and UTM helper module.
// Imported by both footy-shell (lobby/static) and footy-ui (gameplay) lazy share chunks.

const _stClean = (v) =>
  String(v ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '');

const _stStripUrl = (text, url) => {
  const raw = String(text ?? '');
  const t = String(url ?? '').trim();
  if (!raw || !t) return raw.trim();
  const lines = raw.split('\n');
  return lines.length > 1 && lines[lines.length - 1].trim().replace(/^🔗\s*/, '') === t
    ? lines.slice(0, -1).join('\n').trim() || raw.trim()
    : raw.trim();
};

const _stNav = (n) => n || (typeof navigator !== 'undefined' ? navigator : null);
const _stWin = (w) => w || (typeof window !== 'undefined' ? window : null);

export function isMobileOrTouchDevice(navObj, winObj) {
  const nav = _stNav(navObj);
  if (!nav) return false;
  if (
    nav.maxTouchPoints > 0 ||
    /Android|iPhone|iPad|iPod|Mobile|webOS|BlackBerry|IEMobile|Opera Mini/i.test(
      nav.userAgent || ''
    )
  ) {
    return true;
  }
  try {
    return Boolean(_stWin(winObj)?.matchMedia?.('(pointer: coarse)')?.matches);
  } catch (_) {
    return false;
  }
}

export function copyTextViaExecCommand(text) {
  const str = String(text ?? '');
  if (!str) return false;
  try {
    const doc = typeof document !== 'undefined' ? document : null;
    if (doc?.body && doc.createElement) {
      const ta = doc.createElement('textarea');
      ta.value = str;
      ta.setAttribute?.('readonly', '');
      if (ta.style) ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
      doc.body.appendChild(ta);
      let ok = false;
      try {
        ta.select?.();
        try {
          ta.setSelectionRange?.(0, str.length);
        } catch (_) {}
        ok = Boolean(doc.execCommand?.('copy'));
      } finally {
        ta.remove ? ta.remove() : (ta.parentNode || doc.body)?.removeChild?.(ta);
      }
      return ok;
    }
  } catch (_) {}
  return false;
}

export function openExternalPopup(url, opts) {
  let popup = null;
  try {
    popup =
      typeof opts?.openImpl === 'function'
        ? opts.openImpl(url, '_blank')
        : (_stWin(opts?.windowObj)?.open?.(url, '_blank') ?? null);
  } catch (_) {}
  const opened = Boolean(popup && !popup.closed);
  if (opened) {
    try {
      popup.opener = null;
    } catch (_) {}
  }
  return { opened, popup };
}

export async function copyTextWithFallback(text, navObj) {
  const str = String(text ?? '');
  if (!str) return false;
  const nav = _stNav(navObj);
  try {
    if (nav?.clipboard?.writeText) {
      await nav.clipboard.writeText(str);
      return true;
    }
  } catch (_) {}
  return copyTextViaExecCommand(str);
}

export function appendSocialUtm(urlStr, opts) {
  if (!urlStr || typeof urlStr !== 'string') return urlStr || '';
  const cfg = opts || {};
  const src = _stClean(cfg.utmSource ?? cfg.source);
  if (!src) return urlStr;
  const med = _stClean(cfg.utmMedium ?? cfg.medium) || 'social_share';
  const camp = _stClean(cfg.utmCampaign ?? cfg.campaign);
  const entries = [
    ['utm_source', src],
    ['utm_medium', med],
  ];
  if (camp) entries.push(['utm_campaign', camp]);
  try {
    const u = new URL(urlStr);
    entries.forEach(([k, v]) => u.searchParams.set(k, v));
    return u.toString();
  } catch (_) {
    const [before, hash = ''] = urlStr.split('#');
    const [base, q = ''] = before.split('?');
    const pairs = q
      ? q.split('&').filter((p) => p && !/^utm_(?:source|medium|campaign)=/i.test(p))
      : [];
    entries.forEach(([k, v]) => pairs.push(`${k}=${encodeURIComponent(v)}`));
    return `${base}?${pairs.join('&')}${hash ? `#${hash}` : ''}`;
  }
}

export async function executeWebShareOrCopy(opts) {
  const cfg = opts || {};
  const nav = _stNav(cfg.navigatorObj);
  const win = _stWin(cfg.windowObj);
  const baseUrl = cfg.url ?? '';
  const baseText = cfg.text ?? '';
  const shareUrl = cfg.shareUrl ?? baseUrl;
  const clipUrl = cfg.clipboardUrl ?? baseUrl;
  const clipText = cfg.clipboardText ?? baseText;

  if (!cfg.forceClipboard && typeof nav?.share === 'function' && isMobileOrTouchDevice(nav, win)) {
    const text = _stStripUrl(cfg.shareText ?? baseText, shareUrl);
    try {
      const payload = { title: cfg.title || 'Playmaker', text };
      if (shareUrl) payload.url = shareUrl;
      await nav.share(payload);
      return { method: 'web_share', text, url: shareUrl };
    } catch (err) {
      if (err?.name === 'AbortError') return { method: 'cancelled', text, url: shareUrl };
    }
  }

  const copied = await copyTextWithFallback(clipText, nav);
  return { method: copied ? 'clipboard' : 'failed', copied, text: clipText, url: clipUrl };
}

const _copyBtnTimers = new WeakMap();
const _copyBtnDefaultHtml = new WeakMap();

export function triggerCopyButtonConfirmation(btn, opts) {
  if (!btn) return;
  const cfg = opts || {};
  const cls = 'is-copied';
  const attr = 'data-copied';
  const label = cfg.label || (cfg.lang === 'es' || cfg.lang === 'pt' ? 'COPIADO ✓' : 'COPIED ✓');
  const durationMs = +cfg.durationMs > 0 ? +cfg.durationMs : 2000;
  const cl = btn.classList;
  if (!cl?.contains?.(cls)) {
    _copyBtnDefaultHtml.set(btn, btn.innerHTML);
  }
  cl?.add?.(cls);
  btn.setAttribute?.(attr, 'true');
  btn.innerHTML =
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>' +
    ` <span>${label}</span>`;
  const prevTimer = _copyBtnTimers.get(btn);
  if (prevTimer) clearTimeout(prevTimer);
  const timerId = setTimeout(() => {
    _copyBtnTimers.delete(btn);
    const target = typeof cfg.resolveBtn === 'function' ? cfg.resolveBtn() : btn;
    if (!target) return;
    target.classList?.remove?.(cls);
    target.removeAttribute?.(attr);
    const defaultHtml = _copyBtnDefaultHtml.get(btn);
    if (typeof defaultHtml === 'string') {
      target.innerHTML = defaultHtml;
    }
    _copyBtnDefaultHtml.delete(btn);
  }, durationMs);
  _copyBtnTimers.set(btn, timerId);
}
