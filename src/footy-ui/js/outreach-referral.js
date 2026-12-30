// Cookieless outreach email referral landing counter (lazy-loaded on game pages)
import { FEEDBACK_WEBHOOK_URL } from './core.js';
import { FootyConsent } from './consent.js';
import { getActiveLocale } from './analytics.js';

const OUTREACH_UTM_MEDIUMS = new Set([
  'email',
  'organic_social',
  'organic_video',
  'referral',
  'social',
  'outreach_email',
  'outreach_social_dm',
  'outreach_web_form',
  'shorts',
  'reels',
  'comment_reply',
]);
const GENERIC_OUTREACH_UTM_MEDIUMS = new Set([
  'email',
  'organic_social',
  'organic_video',
  'referral',
]);
const OUTREACH_SCOPED_CAMPAIGN_RE = /^(?:partner_outreach_[a-z0-9_]+|[a-z0-9_]+_(?:daily|reply))$/;

function isSupportedOutreachAttribution(utmMedium, utmCampaign) {
  if (!OUTREACH_UTM_MEDIUMS.has(utmMedium)) return false;
  if (GENERIC_OUTREACH_UTM_MEDIUMS.has(utmMedium)) {
    return OUTREACH_SCOPED_CAMPAIGN_RE.test(String(utmCampaign || ''));
  }
  return true;
}
const OUTREACH_PROD_HOST_RE = /^(?:www\.)?playmaker\.best$/;
const OUTREACH_DWELL_MS = 1500;
const OUTREACH_INTERACTION_EVENTS = ['pointerdown', 'keydown', 'scroll'];
const OUTREACH_BOT_UA_RE =
  /HeadlessChrome|PhantomJS|Playwright|Puppeteer|Selenium|WebDriver|SlimerJS|CasperJS|jsdom|Mimecast|Proofpoint|Barracuda|SafeLinks|Microsoft Office|ms-office|MSOffice|GoogleImageProxy|Google-Safety|YahooMailProxy|Symantec|TrendMicro|Sophos|IronPort|FortiMail|FireEye|CheckPoint|PaloAlto|Zscaler|UrlScan|LinkPreview|UrlPreview|Slackbot|Discordbot|TelegramBot|Twitterbot|facebookexternalhit|LinkedInBot|Applebot|bingbot|Googlebot|DuckDuckBot|Baiduspider|YandexBot|Sogou|Exabot|ia_archiver|SemrushBot|AhrefsBot|MJ12bot|DotBot|PetalBot|Bytespider|GPTBot|ClaudeBot|CCBot|OAI-SearchBot|PerplexityBot|Amazonbot|DataForSeoBot|curl\/|wget\/|python-requests|python-urllib|httpx|aiohttp|Go-http-client|Apache-HttpClient|okhttp|libwww-perl|Scrapy|axios\/|node-fetch|undici|\b(?:bot|crawler|spider|scraper|scanner|headless|prefetch|prerender|lighthouse|pagespeed|gtmetrix|pingdom|uptimerobot|statuscake)\b/i;

let hasTrackedOutreachReferral = false;
let pendingOutreachGate = false;

function isAutomatedOutreachClient() {
  if (typeof navigator === 'undefined' || !navigator) return false;
  if (navigator.webdriver === true) return true;
  const ua = String(navigator.userAgent || '');
  return Boolean(ua && OUTREACH_BOT_UA_RE.test(ua));
}

function isDocumentVisible() {
  if (typeof document === 'undefined' || !document) return false;
  if (typeof document.visibilityState === 'string') {
    return document.visibilityState === 'visible';
  }
  return document.hidden !== true;
}

function normalizeOutreachSlug(value, maxLen = 120) {
  const slug = String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return maxLen > 0 && slug.length > maxLen ? slug.slice(0, maxLen).replace(/_+$/, '') : slug;
}

function normalizeOutreachRoutePath(pathname) {
  let normalized = String(pathname || '/')
    .trim()
    .split(/[?#]/)[0];
  if (!normalized) return '/';
  if (!normalized.startsWith('/')) normalized = '/' + normalized;
  normalized = normalized.replace(/\/{2,}/g, '/');
  return normalized.slice(0, 200);
}

/**
 * Sends a single cookieless, non-identifying aggregate ping per page load when a
 * visible human visitor lands on a production playmaker.best route with a supported
 * outreach/video/social utm_medium and has not yet made a cookie consent decision
 * (FootyConsent.getConsent() === null).
 * Rejects automated clients immediately and defers the fetch until after first visible
 * paint plus either 1500ms of visible dwell or a first visible interaction.
 * Never sends when consent is 'denied' or 'granted', and never includes cookies or user IDs.
 */
export function trackOutreachReferralLanding() {
  if (hasTrackedOutreachReferral || pendingOutreachGate) return false;
  if (typeof FootyConsent === 'undefined' || FootyConsent.getConsent() !== null) return false;
  if (!FEEDBACK_WEBHOOK_URL || FEEDBACK_WEBHOOK_URL.includes('XXXX')) return false;
  if (typeof window === 'undefined' || !window.location || typeof fetch !== 'function') {
    return false;
  }
  if (isAutomatedOutreachClient()) return false;

  const host = String(window.location.hostname || '').toLowerCase();
  const rawPath = String(window.location.pathname || '/');
  if (
    !OUTREACH_PROD_HOST_RE.test(host) ||
    rawPath.includes('/templates/') ||
    rawPath.endsWith('_template.html')
  ) {
    return false;
  }

  let params;
  try {
    params = new URLSearchParams(window.location.search || '');
  } catch (_) {
    return false;
  }

  const utmMedium = String(params.get('utm_medium') || '')
    .trim()
    .toLowerCase();
  const utmCampaign = normalizeOutreachSlug(params.get('utm_campaign'));
  if (!isSupportedOutreachAttribution(utmMedium, utmCampaign)) return false;

  const utmSource = normalizeOutreachSlug(params.get('utm_source'));
  if (!utmSource) return false;

  const utmContent = normalizeOutreachSlug(params.get('utm_content'));
  const routePath = normalizeOutreachRoutePath(rawPath);
  const locale = getActiveLocale();

  const payload = {
    type: 'outreach_referral',
    date: new Date().toISOString().slice(0, 10),
    utm_source: utmSource,
    utm_medium: utmMedium,
    utm_campaign: utmCampaign,
    utm_content: utmContent,
    locale,
    path: routePath,
    host,
  };

  pendingOutreachGate = true;
  let cleanedUp = false;
  let hasPaintedVisible = false;
  let interactionsBound = false;
  let rafId = null;
  let rafUsesTimeout = false;
  let dwellTimerId = null;
  let dwellStartedAt = null;
  let remainingDwellMs = OUTREACH_DWELL_MS;

  const cancelPendingPaint = () => {
    if (rafId === null) return;
    if (rafUsesTimeout) {
      clearTimeout(rafId);
    } else if (typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(rafId);
    }
    rafId = null;
    rafUsesTimeout = false;
  };

  const pauseDwellTimer = () => {
    if (dwellTimerId !== null) {
      clearTimeout(dwellTimerId);
      dwellTimerId = null;
    }
    if (dwellStartedAt !== null) {
      const elapsed = Math.max(0, Date.now() - dwellStartedAt);
      remainingDwellMs = Math.max(0, remainingDwellMs - elapsed);
      dwellStartedAt = null;
    }
  };

  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    pendingOutreachGate = false;
    cancelPendingPaint();
    pauseDwellTimer();
    if (
      typeof document !== 'undefined' &&
      document &&
      typeof document.removeEventListener === 'function'
    ) {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    if (typeof window.removeEventListener === 'function') {
      window.removeEventListener('pagehide', cleanup);
      if (interactionsBound) {
        for (const evtName of OUTREACH_INTERACTION_EVENTS) {
          window.removeEventListener(evtName, onUserInteraction, true);
        }
        interactionsBound = false;
      }
    }
  };

  const sendDeferredPing = () => {
    cleanup();
    if (hasTrackedOutreachReferral) return false;
    if (typeof FootyConsent === 'undefined' || FootyConsent.getConsent() !== null) return false;
    if (!isDocumentVisible()) return false;

    hasTrackedOutreachReferral = true;

    const ac = typeof AbortController === 'function' ? new AbortController() : null;
    const timerId = ac
      ? setTimeout(() => {
          try {
            ac.abort();
          } catch (_) {}
        }, 10000)
      : null;
    if (timerId && typeof timerId.unref === 'function') timerId.unref();

    fetch(FEEDBACK_WEBHOOK_URL, {
      method: 'POST',
      mode: 'no-cors',
      credentials: 'omit',
      keepalive: true,
      headers: {
        'Content-Type': 'text/plain;charset=UTF-8',
      },
      body: JSON.stringify(payload),
      ...(ac ? { signal: ac.signal } : null),
    })
      .catch((err) => {
        console.error('Outreach referral:', err);
      })
      .finally(() => {
        if (timerId !== null) clearTimeout(timerId);
      });

    return true;
  };

  const onUserInteraction = (evt) => {
    if (cleanedUp || !hasPaintedVisible || !isDocumentVisible()) return;
    if (
      evt &&
      evt.target &&
      typeof evt.target.closest === 'function' &&
      evt.target.closest('#fa-cookie-consent-banner')
    ) {
      return;
    }
    sendDeferredPing();
  };

  const bindInteractionListeners = () => {
    if (interactionsBound || typeof window.addEventListener !== 'function') return;
    interactionsBound = true;
    for (const evtName of OUTREACH_INTERACTION_EVENTS) {
      window.addEventListener(evtName, onUserInteraction, { capture: true, passive: true });
    }
  };

  const startDwellTimer = () => {
    if (cleanedUp || dwellTimerId !== null || !isDocumentVisible()) return;
    if (typeof FootyConsent === 'undefined' || FootyConsent.getConsent() !== null) {
      cleanup();
      return;
    }
    dwellStartedAt = Date.now();
    dwellTimerId = setTimeout(
      () => {
        dwellTimerId = null;
        dwellStartedAt = null;
        if (cleanedUp) return;
        sendDeferredPing();
      },
      Math.max(0, remainingDwellMs)
    );
    if (dwellTimerId && typeof dwellTimerId.unref === 'function') dwellTimerId.unref();
  };

  const scheduleVisiblePaint = () => {
    if (cleanedUp || hasPaintedVisible || rafId !== null || !isDocumentVisible()) return;
    if (typeof FootyConsent === 'undefined' || FootyConsent.getConsent() !== null) {
      cleanup();
      return;
    }
    const onFirstVisiblePaint = () => {
      rafId = null;
      rafUsesTimeout = false;
      if (cleanedUp) return;
      if (
        hasTrackedOutreachReferral ||
        typeof FootyConsent === 'undefined' ||
        FootyConsent.getConsent() !== null
      ) {
        cleanup();
        return;
      }
      if (!isDocumentVisible()) return;
      hasPaintedVisible = true;
      bindInteractionListeners();
      startDwellTimer();
    };

    if (typeof window.requestAnimationFrame === 'function') {
      rafUsesTimeout = false;
      rafId = window.requestAnimationFrame(onFirstVisiblePaint);
    } else {
      rafUsesTimeout = true;
      rafId = setTimeout(onFirstVisiblePaint, 0);
      if (rafId && typeof rafId.unref === 'function') rafId.unref();
    }
  };

  const onVisibilityChange = () => {
    if (cleanedUp) return;
    if (
      hasTrackedOutreachReferral ||
      typeof FootyConsent === 'undefined' ||
      FootyConsent.getConsent() !== null
    ) {
      cleanup();
      return;
    }
    if (isDocumentVisible()) {
      if (!hasPaintedVisible) {
        scheduleVisiblePaint();
      } else {
        startDwellTimer();
      }
    } else {
      cancelPendingPaint();
      pauseDwellTimer();
    }
  };

  if (
    typeof document !== 'undefined' &&
    document &&
    typeof document.addEventListener === 'function'
  ) {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', cleanup);
  }

  if (isDocumentVisible()) {
    scheduleVisiblePaint();
  }

  return true;
}
