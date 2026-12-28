// Cookieless outreach email referral landing counter (lazy-loaded on game pages)
import { FEEDBACK_WEBHOOK_URL } from './core.js';
import { FootyConsent } from './consent.js';
import { getActiveLocale } from './analytics.js';

const OUTREACH_UTM_MEDIUMS = new Set([
  'outreach_email',
  'outreach_social_dm',
  'outreach_web_form',
  'shorts',
  'reels',
  'social',
]);
const OUTREACH_PROD_HOST_RE = /^(?:www\.)?playmaker\.best$/;
let hasTrackedOutreachReferral = false;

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
 * visitor lands on a production playmaker.best route with a supported outreach/video/social
 * utm_medium and has not yet made a cookie consent decision (FootyConsent.getConsent() === null).
 * Never sends when consent is 'denied' or 'granted', and never includes cookies or user IDs.
 */
export function trackOutreachReferralLanding() {
  if (hasTrackedOutreachReferral) return false;
  if (typeof FootyConsent === 'undefined' || FootyConsent.getConsent() !== null) return false;
  if (!FEEDBACK_WEBHOOK_URL || FEEDBACK_WEBHOOK_URL.includes('XXXX')) return false;
  if (typeof window === 'undefined' || !window.location || typeof fetch !== 'function') {
    return false;
  }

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
  if (!OUTREACH_UTM_MEDIUMS.has(utmMedium)) return false;

  const utmSource = normalizeOutreachSlug(params.get('utm_source'));
  if (!utmSource) return false;

  const utmCampaign = normalizeOutreachSlug(params.get('utm_campaign'));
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
}
