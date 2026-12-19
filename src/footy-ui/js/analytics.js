// Attribution, visitor/session tracking, analytics events, puzzle overrides, and language switcher
import { $id, FEEDBACK_WEBHOOK_URL } from './core.js';
import { runtimeState } from './state.js';
import { FootyConsent } from './consent.js';

export const ATTRIBUTION_STORAGE_KEYS = ['fa_url_source', 'fa_utm_medium', 'fa_utm_campaign'];

export function readAttributionStorage(key) {
  try {
    if (typeof sessionStorage !== 'undefined') {
      return sessionStorage.getItem(key) || '';
    }
  } catch (e) {}
  return '';
}

export function writeAttributionStorage(key, value) {
  try {
    if (typeof sessionStorage !== 'undefined') {
      if (value) {
        sessionStorage.setItem(key, value);
      } else {
        sessionStorage.removeItem(key);
      }
    }
  } catch (e) {}
}

export function clearAttributionStorage() {
  try {
    if (typeof sessionStorage !== 'undefined') {
      ATTRIBUTION_STORAGE_KEYS.forEach((key) => sessionStorage.removeItem(key));
    }
  } catch (e) {}
}

export function resolveReferrerSource() {
  if (typeof document === 'undefined' || !document.referrer) return '';
  const ref = document.referrer.toLowerCase();
  const currentHost = ((window.location && window.location.hostname) || '').toLowerCase();

  let isInternal = false;
  let refHost = '';
  try {
    const refUrl = new URL(document.referrer);
    refHost = refUrl.hostname.toLowerCase();
    if (
      refHost === currentHost ||
      refHost === 'playmaker.best' ||
      refHost === 'www.playmaker.best'
    ) {
      isInternal = true;
    }
  } catch (e) {
    if (currentHost && window.location && ref.startsWith(window.location.origin)) {
      isInternal = true;
    }
  }

  if (isInternal) return '';

  const REF_MAP = [
    ['google', ['google.']],
    ['instagram', ['instagram.com', 'instagr.am']],
    ['tiktok', ['tiktok.com']],
    ['youtube', ['youtube.com', 'youtu.be']],
    ['twitter', ['twitter.com', 't.co', 'x.com']],
    ['facebook', ['facebook.com', 'fb.com', 'fb.me']],
    ['threads', ['threads.net']],
    ['whatsapp', ['whatsapp', 'wa.me']],
    ['reddit', ['reddit.com', 'redd.it']],
    ['linkedin', ['linkedin.com', 'lnkd.in']],
    ['telegram', ['telegram.org', 't.me']],
    ['discord', ['discord.com', 'discord.gg']],
    ['bing', ['bing.com']],
    ['yahoo', ['yahoo.co']],
    ['duckduckgo', ['duckduckgo.com']],
    ['pinterest', ['pinterest.com', 'pin.it']],
  ];
  for (const [src, pats] of REF_MAP) {
    if (pats.some((p) => refHost.includes(p) || ref.includes(p))) return src;
  }

  return refHost ? refHost.replace(/^www\./, '') : '';
}

/**
 * Captures and returns non-identifying landing campaign attribution
 * (urlSource, utmMedium, utmCampaign) in tab-scoped sessionStorage.
 * Never writes storage when consent is explicitly denied.
 */
export function getAttributionContext() {
  if (typeof window === 'undefined' || !window.location) {
    return { urlSource: '', utmMedium: '', utmCampaign: '' };
  }
  if (typeof FootyConsent !== 'undefined' && FootyConsent.getConsent() === 'denied') {
    return { urlSource: '', utmMedium: '', utmCampaign: '' };
  }
  try {
    const params = new URLSearchParams(window.location.search);
    const rawSource =
      params.get('utm_source') ||
      params.get('ref') ||
      params.get('source') ||
      params.get('referrer');
    const rawMedium = params.get('utm_medium');
    const rawCampaign = params.get('utm_campaign');

    let explicitUrlSource = rawSource?.trim().toLowerCase() || '';
    if (!explicitUrlSource) {
      const hit = [
        ['gclid', 'google_ads'],
        ['fbclid', 'facebook'],
        ['ttclid', 'tiktok'],
        ['twclid', 'twitter'],
        ['msclkid', 'bing'],
      ].find(([k]) => params.get(k));
      if (hit) explicitUrlSource = hit[1];
    }

    const prevStoredSource = readAttributionStorage('fa_url_source');
    const urlSource = explicitUrlSource || prevStoredSource || resolveReferrerSource();
    if (urlSource) writeAttributionStorage('fa_url_source', urlSource);

    const sourceChanged = Boolean(
      explicitUrlSource && prevStoredSource && explicitUrlSource !== prevStoredSource
    );

    const syncUtm = (raw, key) => {
      if (raw && raw.trim()) {
        const val = raw.trim().toLowerCase();
        writeAttributionStorage(key, val);
        return val;
      }
      if (sourceChanged) {
        writeAttributionStorage(key, '');
        return '';
      }
      return readAttributionStorage(key);
    };

    return {
      urlSource,
      utmMedium: syncUtm(rawMedium, 'fa_utm_medium'),
      utmCampaign: syncUtm(rawCampaign, 'fa_utm_campaign'),
    };
  } catch (e) {
    return { urlSource: '', utmMedium: '', utmCampaign: '' };
  }
}

export function captureLandingAttribution() {
  return getAttributionContext();
}

/**
 * Detects incoming traffic source from URL query parameters (utm_source, ref, source, referrer, click IDs)
 * or session storage, or document.referrer (google, instagram, tiktok, youtube, twitter, facebook, etc.).
 */
export function getUrlSource() {
  return getAttributionContext().urlSource;
}

// ── Visitor & Session Identification ─────────────────────
export function getVisitorId() {
  if (FootyConsent.getConsent() !== 'granted') {
    return null;
  }
  let vid = null;
  try {
    vid = localStorage.getItem('footy_visitor_id');
  } catch (_) {}
  if (!vid) {
    vid =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : 'v_' + Math.random().toString(36).substring(2, 11) + Date.now().toString(36);
    try {
      localStorage.setItem('footy_visitor_id', vid);
    } catch (_) {}
  }
  return vid;
}

export function getSessionId() {
  if (FootyConsent.getConsent() !== 'granted') {
    return null;
  }
  let sid = null;
  try {
    if (typeof sessionStorage !== 'undefined') {
      sid = sessionStorage.getItem('footy_session_id');
    }
  } catch (_) {}
  if (!sid) {
    sid =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : 's_' + Math.random().toString(36).substring(2, 11) + Date.now().toString(36);
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem('footy_session_id', sid);
      }
    } catch (_) {}
  }
  return sid;
}

// ── Feedback System ──────────────────────────────────────
export function classifyNonGameRoute(pathname) {
  if (!pathname || typeof pathname !== 'string') return 'lobby';
  let normalized = pathname.trim().toLowerCase();
  if (!normalized) return 'lobby';
  if (!normalized.startsWith('/')) normalized = '/' + normalized;
  normalized = normalized.replace(/\/{2,}/g, '/');

  if (
    normalized === '/' ||
    normalized === '/index.html' ||
    normalized === '/es' ||
    normalized === '/es/' ||
    normalized === '/es/index.html'
  ) {
    return 'lobby';
  }

  const stripped = normalized.startsWith('/es/') ? normalized.slice(3) : normalized;

  if (
    stripped === '/guides' ||
    stripped.startsWith('/guides/') ||
    stripped === '/guias' ||
    stripped.startsWith('/guias/')
  ) {
    return 'guides';
  }
  if (
    stripped === '/leagues' ||
    stripped.startsWith('/leagues/') ||
    stripped === '/ligas' ||
    stripped.startsWith('/ligas/')
  ) {
    return 'leagues';
  }
  if (
    stripped === '/answers' ||
    stripped.startsWith('/answers/') ||
    stripped === '/respuestas' ||
    stripped.startsWith('/respuestas/')
  ) {
    return 'answers';
  }
  if (stripped === '/trivia' || stripped.startsWith('/trivia/')) {
    return 'trivia';
  }

  const cleanStandalone = stripped.replace(/\/+$/, '');
  if (cleanStandalone === '/contact' || cleanStandalone === '/contact.html') return 'contact';
  if (cleanStandalone === '/report-bug' || cleanStandalone === '/report-bug.html')
    return 'report_bug';
  if (cleanStandalone === '/about' || cleanStandalone === '/about.html') return 'about';
  if (cleanStandalone === '/privacy' || cleanStandalone === '/privacy.html') return 'privacy';
  if (cleanStandalone === '/terms' || cleanStandalone === '/terms.html') return 'terms';
  if (cleanStandalone === '/marketing' || cleanStandalone === '/marketing.html') return 'marketing';
  if (cleanStandalone === '/404' || cleanStandalone === '/404.html') return '404';

  return 'lobby';
}

export function getActiveGameMetadata() {
  const path =
    typeof window !== 'undefined' && window.location && typeof window.location.pathname === 'string'
      ? window.location.pathname
      : '';
  const gameIdMatch = path.match(/\/games\/([a-zA-Z0-9_-]+?)(?:_(?:d|p)\d+)?\.html/);
  const gameId = gameIdMatch ? gameIdMatch[1] : classifyNonGameRoute(path);
  const isBackInTime = /_(?:d|p)\d+\.html$/.test(path);
  const locale = path === '/es' || path.startsWith('/es/') ? 'es' : 'en';

  let puzzleNum = 0;
  let puzzleId = 0;
  const permMatch = path.match(/_p(\d+)\.html$/);
  if (permMatch) {
    puzzleNum = parseInt(permMatch[1], 10);
  }
  const badgeEl = $id('puzzle-badge');
  if (badgeEl) {
    const badgeText = badgeEl.textContent || '';
    const numMatch = badgeText.match(/#(\d+)/);
    if (numMatch) {
      puzzleNum = parseInt(numMatch[1], 10);
    }
  }
  if (typeof window !== 'undefined') {
    if (typeof window.PUZZLE_NUMBER !== 'undefined') {
      puzzleNum = window.PUZZLE_NUMBER;
    } else if (typeof PUZZLE_NUMBER !== 'undefined') {
      puzzleNum = PUZZLE_NUMBER;
    }
    if (typeof window.PUZZLE_ID !== 'undefined') {
      puzzleId = window.PUZZLE_ID;
    } else if (typeof PUZZLE_ID !== 'undefined') {
      puzzleId = PUZZLE_ID;
    }
  }
  if (!puzzleId) {
    puzzleId = puzzleNum;
  }
  return { gameId, isBackInTime, locale, puzzleNum, puzzleId };
}

export function getActiveLocale(params = {}) {
  if (params && typeof params.locale === 'string' && params.locale.trim()) {
    return params.locale.trim().toLowerCase();
  }
  try {
    if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.getLang === 'function') {
      const lang = FootyI18n.getLang();
      if (lang) return String(lang).trim().toLowerCase();
    }
  } catch (_) {}
  if (
    typeof window !== 'undefined' &&
    window.location &&
    typeof window.location.pathname === 'string'
  ) {
    const p = window.location.pathname;
    if (p === '/es' || p.startsWith('/es/')) return 'es';
  }
  if (
    typeof document !== 'undefined' &&
    document.documentElement &&
    document.documentElement.lang
  ) {
    const docLang = String(document.documentElement.lang).trim().toLowerCase();
    if (docLang) return docLang.slice(0, 2);
  }
  return 'en';
}

const GAME_START_TRIGGER_EVENTS = new Set(['guess', 'hint', 'skip', 'give_up', 'extra_life']);

function isInteractiveControlDisabled(el) {
  if (!el) return true;
  if (el.disabled === true) return true;
  if (typeof el.hasAttribute === 'function' && el.hasAttribute('disabled')) return true;
  if (typeof el.getAttribute === 'function' && el.getAttribute('aria-disabled') === 'true')
    return true;
  return false;
}

export function detachGameStartListeners() {
  if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
    document.removeEventListener('click', detectGameStart, true);
    document.removeEventListener('keydown', detectGameStart, true);
  }
}

export function trackEvent(eventName, params = {}) {
  if (FootyConsent.getConsent() !== 'granted') {
    return;
  }

  if (!FEEDBACK_WEBHOOK_URL || FEEDBACK_WEBHOOK_URL.includes('XXXX')) {
    return;
  }

  params = params && typeof params === 'object' ? params : {};

  if (typeof window !== 'undefined' && window.location) {
    const host = window.location.hostname;
    const path = window.location.pathname;

    // Only track production events from the official domain
    if (host !== 'playmaker.best' && host !== 'www.playmaker.best') {
      return;
    }

    // Never track template files or invalid paths
    if (path.includes('/templates/') || path.endsWith('_template.html')) {
      return;
    }
  }

  if (eventName === 'page_view') {
    runtimeState.hasTrackedPageView = true;
  }

  if (eventName === 'game_start') {
    if (runtimeState.hasTrackedGameStart) {
      return;
    }
    runtimeState.hasTrackedGameStart = true;
    detachGameStartListeners();
  } else if (GAME_START_TRIGGER_EVENTS.has(eventName) && !runtimeState.hasTrackedGameStart) {
    const startParams = {};
    if (params.gameId !== undefined) startParams.gameId = params.gameId;
    if (params.puzzleNum !== undefined) startParams.puzzleNum = params.puzzleNum;
    if (params.puzzleId !== undefined) startParams.puzzleId = params.puzzleId;
    if (params.contentPuzzleId !== undefined) startParams.contentPuzzleId = params.contentPuzzleId;
    if (params.locale !== undefined) startParams.locale = params.locale;
    if (params.isBackInTime !== undefined) startParams.isBackInTime = params.isBackInTime;
    trackEvent('game_start', startParams);
  }

  const meta = getActiveGameMetadata();
  const attribution = getAttributionContext();
  const urlSource = attribution.urlSource;
  const utmMedium = attribution.utmMedium;
  const utmCampaign = attribution.utmCampaign;
  const shareChannel = params.shareChannel || params.share_channel || '';
  const locale = getActiveLocale(params);

  let extraDetails = params.extraDetails || '';
  if (urlSource && !extraDetails.includes('source:')) {
    extraDetails = extraDetails ? `${extraDetails} | source: ${urlSource}` : `source: ${urlSource}`;
  }
  if (params.method && !extraDetails.includes('method:')) {
    extraDetails = extraDetails
      ? `${extraDetails} | method: ${params.method}`
      : `method: ${params.method}`;
  }

  const puzzleNum = params.puzzleNum !== undefined ? params.puzzleNum : meta.puzzleNum;
  const puzzleId =
    params.puzzleId !== undefined
      ? params.puzzleId
      : params.contentPuzzleId !== undefined
        ? params.contentPuzzleId
        : meta.puzzleId !== undefined
          ? meta.puzzleId
          : puzzleNum;

  const payload = {
    type: 'event',
    eventName: eventName,
    visitorId: getVisitorId(),
    sessionId: getSessionId(),
    gameId: params.gameId || params.game_id || meta.gameId,
    puzzleNum: puzzleNum,
    puzzleId: puzzleId,
    score: params.score,
    maxScore: params.maxScore,
    lives: params.lives !== undefined ? params.lives : params.livesLeft,
    won: params.won,
    outcome: params.outcome !== undefined ? params.outcome : undefined,
    locale: locale,
    isCorrect:
      params.isCorrect !== undefined
        ? params.isCorrect
        : params.correct !== undefined
          ? params.correct
          : undefined,
    guess: params.guess !== undefined ? params.guess : undefined,
    step:
      params.step !== undefined ? params.step : params.slot !== undefined ? params.slot : undefined,
    target: params.target !== undefined ? params.target : undefined,
    isBackInTime: params.isBackInTime !== undefined ? params.isBackInTime : meta.isBackInTime,
    extraDetails: extraDetails,
    url: window.location.href,
    urlSource: urlSource,
    source: urlSource,
    trafficSource: urlSource,
    utmMedium: utmMedium,
    utmCampaign: utmCampaign,
    referrer: typeof document !== 'undefined' ? document.referrer || '' : '',
    method: params.method || '',
    shareUrl: params.shareUrl || '',
    timestamp: new Date().toISOString(),
  };

  if (shareChannel) payload.shareChannel = shareChannel;
  if (params.consent_status !== undefined) payload.consent_status = params.consent_status;
  if (params.from_game !== undefined) payload.from_game = params.from_game;
  if (params.to_game !== undefined) payload.to_game = params.to_game;
  if (params.daily_completed !== undefined) payload.daily_completed = params.daily_completed;
  if (params.target_status !== undefined) payload.target_status = params.target_status;
  if (params.sort_rank !== undefined) payload.sort_rank = params.sort_rank;
  if (params.card_status !== undefined) payload.card_status = params.card_status;
  if (params.days_ago !== undefined) payload.days_ago = params.days_ago;
  if (params.streak !== undefined) payload.streak = params.streak;
  if (params.is_returning_player !== undefined)
    payload.is_returning_player = params.is_returning_player;
  if (params.source_locale !== undefined) payload.source_locale = params.source_locale;
  if (params.target_locale !== undefined) payload.target_locale = params.target_locale;

  // Bridge to Google Analytics 4 (gtag)
  // Skip manual page_view forwarding because gtag("config", "G-8BC1041NX3")
  // already emits an automatic GA4 page_view on every public page load.
  if (
    eventName !== 'page_view' &&
    typeof window !== 'undefined' &&
    typeof window.gtag === 'function'
  ) {
    try {
      const gtagParams = {
        game_id: payload.gameId,
        puzzle_id: payload.puzzleId,
        puzzle_num: payload.puzzleNum,
        won: payload.won,
        outcome: payload.outcome,
        locale: payload.locale,
        score: payload.score,
        max_score: payload.maxScore,
        lives: payload.lives,
        is_correct: payload.isCorrect,
        is_back_in_time: payload.isBackInTime,
        traffic_source: payload.trafficSource,
        method: payload.method,
        extra_details: payload.extraDetails,
      };
      if (payload.utmMedium) gtagParams.utm_medium = payload.utmMedium;
      if (payload.utmCampaign) gtagParams.utm_campaign = payload.utmCampaign;
      if (payload.shareChannel) gtagParams.share_channel = payload.shareChannel;
      [
        'consent_status',
        'from_game',
        'to_game',
        'daily_completed',
        'target_status',
        'sort_rank',
        'card_status',
        'days_ago',
        'streak',
        'is_returning_player',
        'source_locale',
        'target_locale',
      ].forEach((k) => {
        if (payload[k] !== undefined) gtagParams[k] = payload[k];
      });
      window.gtag('event', eventName, gtagParams);
    } catch (gtagErr) {
      // Ignore analytics dispatch errors
    }
  }

  if (!FEEDBACK_WEBHOOK_URL || FEEDBACK_WEBHOOK_URL.includes('XXXX')) {
    return;
  }

  fetch(FEEDBACK_WEBHOOK_URL, {
    method: 'POST',
    mode: 'no-cors',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  }).catch((err) => {
    console.error('Track:', err);
  });
}

// ── Global Puzzle Overrides (Real-time Cloud Sync) ───────
function sanitizeOverrideText(value, maxLen = 300) {
  if (value === null || value === undefined) return '';
  let str = String(value);
  str = str.replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '');
  str = str.replace(/<[^>]*>/g, '');
  str = str.replace(/[<>]/g, '');
  // eslint-disable-next-line no-control-regex
  str = str.replace(/[\r\n\t]+/g, ' ').replace(/[\u0000-\u001F\u007F]/g, '');
  str = str.replace(/\s{2,}/g, ' ').trim();
  if (maxLen > 0 && str.length > maxLen) {
    str = str.slice(0, maxLen).trim();
  }
  return str;
}

function sanitizeOverrideRecord(ov) {
  if (!ov || typeof ov !== 'object') return null;
  const sanitized = {
    gameId: sanitizeOverrideText(ov.gameId, 64),
    puzzleNum: Number.isFinite(Number(ov.puzzleNum)) ? parseInt(ov.puzzleNum, 10) : 0,
    player_name: sanitizeOverrideText(ov.player_name, 150),
    stat: sanitizeOverrideText(ov.stat, 120),
    fee_amount: Number(ov.fee_amount) || 0,
    year: sanitizeOverrideText(ov.year, 32),
    from_club: sanitizeOverrideText(ov.from_club, 120),
    to_club: sanitizeOverrideText(ov.to_club, 120),
    club: sanitizeOverrideText(ov.club, 120),
    goals: parseInt(ov.goals, 10) || 0,
    appearances: sanitizeOverrideText(ov.appearances, 32),
    nationality: sanitizeOverrideText(ov.nationality, 80),
    reason: sanitizeOverrideText(ov.reason, 400),
  };
  if (ov.table_number !== undefined) {
    sanitized.table_number = parseInt(ov.table_number, 10) || 0;
  }
  if (Array.isArray(ov.table_numbers)) {
    sanitized.table_numbers = ov.table_numbers
      .map((n) => parseInt(n, 10) || 0)
      .filter((n) => n > 0);
  }
  return sanitized;
}

function sanitizeOverrideList(list) {
  if (!Array.isArray(list)) return [];
  return list.map(sanitizeOverrideRecord).filter(Boolean);
}

export async function syncPuzzleOverrides(gameId, puzzleNum, onApply) {
  if (!gameId || !puzzleNum || !FEEDBACK_WEBHOOK_URL) return;

  const cacheKey = `fa_overrides_${gameId}_${puzzleNum}`;
  const cacheTimeKey = `fa_overrides_time_${gameId}_${puzzleNum}`;
  const now = Date.now();

  // 1. Check local cache (valid for 15 minutes)
  let hasFreshCache = false;
  let cachedOverrides = [];
  try {
    const cached = localStorage.getItem(cacheKey);
    const cachedTime = parseInt(localStorage.getItem(cacheTimeKey) || '0', 10);
    if (cached && cachedTime > 0 && now - cachedTime < 15 * 60 * 1000) {
      const rawParsed = JSON.parse(cached);
      if (Array.isArray(rawParsed)) {
        cachedOverrides = sanitizeOverrideList(rawParsed);
        hasFreshCache = true;
      }
    }
  } catch (e) {}

  if (hasFreshCache) {
    if (cachedOverrides.length > 0 && typeof onApply === 'function') {
      try {
        onApply(cachedOverrides);
      } catch (applyErr) {
        console.debug('Overrides:', applyErr);
      }
    }
    return;
  }

  // 2. Fetch fresh overrides from Apps Script backend
  try {
    const url = `${FEEDBACK_WEBHOOK_URL}?action=get_overrides&gameId=${encodeURIComponent(gameId)}&puzzleNum=${encodeURIComponent(puzzleNum)}`;
    const res = await fetch(url);
    if (res.ok) {
      const data = await res.json();
      if (data.status === 'success' && Array.isArray(data.overrides)) {
        const sanitizedOverrides = sanitizeOverrideList(data.overrides);
        try {
          localStorage.setItem(cacheKey, JSON.stringify(sanitizedOverrides));
          localStorage.setItem(cacheTimeKey, now.toString());
        } catch (storageErr) {}
        if (sanitizedOverrides.length > 0 && typeof onApply === 'function') {
          onApply(sanitizedOverrides);
        }
      }
    }
  } catch (err) {
    // Non-blocking background sync
    console.debug('Overrides sync:', err);
  }
}

// Auto game start detection
export function detectGameStart(e) {
  if (runtimeState.hasTrackedGameStart) {
    detachGameStartListeners();
    return;
  }
  if (runtimeState.hasRestoredCompletedPuzzle) return;
  if (!e || !e.target || typeof e.target.closest !== 'function') return;

  const isGuessInputKeydown =
    e.type === 'keydown' && !isInteractiveControlDisabled(e.target.closest('#guess-input'));
  const isEnabledRevealClick =
    e.type === 'click' &&
    !isInteractiveControlDisabled(e.target.closest('button[onclick*="reveal"]'));

  if (!isGuessInputKeydown && !isEnabledRevealClick) return;
  if (FootyConsent.getConsent() !== 'granted') return;

  trackEvent('game_start');
  if (runtimeState.hasTrackedGameStart) {
    detachGameStartListeners();
  }
}

export function bindGameStartListeners() {
  document.addEventListener('click', detectGameStart, true);
  document.addEventListener('keydown', detectGameStart, true);
}

// ── Language Switcher & Delegated CTA Tracking ───────────
let hasBoundDelegatedAnalyticsTracking = false;

function resolveLanguageSwitchTargetLocale(linkEl) {
  if (!linkEl) return '';
  const getAttr = (name) =>
    typeof linkEl.getAttribute === 'function' ? linkEl.getAttribute(name) : null;
  const explicit =
    getAttr('data-target-lang') ||
    (linkEl.dataset && linkEl.dataset.targetLang) ||
    getAttr('hreflang') ||
    getAttr('lang');
  if (explicit) {
    const norm = String(explicit).trim().toLowerCase().slice(0, 2);
    if (norm === 'en' || norm === 'es') return norm;
  }
  const onclickAttr = getAttr('onclick') || '';
  const onclickMatch = String(onclickAttr).match(/setLang\(\s*['"](en|es)['"]\s*\)/i);
  if (onclickMatch) return onclickMatch[1].toLowerCase();
  const hrefAttr = getAttr('href') || linkEl.href || '';
  if (/(?:^|\/)es(?:\/|$)/i.test(String(hrefAttr))) return 'es';
  const text = String(linkEl.textContent || '')
    .trim()
    .toLowerCase();
  if (text === 'es' || text === 'en') return text;
  return getActiveLocale() === 'es' ? 'en' : 'es';
}

function handleLanguageSwitcherClick(linkEl, event) {
  if (!linkEl) return;
  if (event && event.__faLangSwitchTracked) return;
  if (event && typeof event === 'object') {
    event.__faLangSwitchTracked = true;
  }
  const sourceLocale = getActiveLocale();
  const targetLocale = resolveLanguageSwitchTargetLocale(linkEl);
  const meta = getActiveGameMetadata();
  trackEvent('language_switch_click', {
    gameId: meta.gameId,
    locale: sourceLocale,
    source_locale: sourceLocale,
    target_locale: targetLocale,
    extraDetails: `from: ${sourceLocale} | to: ${targetLocale}`,
  });
}

function findClosestAnchor(target, selector) {
  if (!target) return null;
  if (typeof target.closest === 'function') {
    return target.closest(selector);
  }
  let node = target;
  let guard = 0;
  while (node && guard < 12) {
    const tag = String(node.tagName || '').toUpperCase();
    if (tag === 'A') {
      if (selector === 'a[href]') {
        const href =
          typeof node.getAttribute === 'function' ? node.getAttribute('href') : node.href;
        return href ? node : null;
      }
      if (selector === '#lang-switcher a') {
        let parent = node.parentNode || node.parentElement;
        let pGuard = 0;
        while (parent && pGuard < 6) {
          if (parent.id === 'lang-switcher') return node;
          parent = parent.parentNode || parent.parentElement;
          pGuard += 1;
        }
        return null;
      }
      return node;
    }
    node = node.parentNode || node.parentElement;
    guard += 1;
  }
  return null;
}

export function initDelegatedAnalyticsTracking() {
  if (hasBoundDelegatedAnalyticsTracking) return;
  const delegateRoot =
    typeof document !== 'undefined' &&
    document.body &&
    typeof document.body.addEventListener === 'function'
      ? document.body
      : typeof document !== 'undefined' && typeof document.addEventListener === 'function'
        ? document
        : null;
  if (!delegateRoot) return;
  hasBoundDelegatedAnalyticsTracking = true;

  delegateRoot.addEventListener('click', (event) => {
    const target = event && event.target;
    if (!target) return;

    const langLink = findClosestAnchor(target, '#lang-switcher a');
    if (langLink) {
      handleLanguageSwitcherClick(langLink, event);
      return;
    }

    const meta = getActiveGameMetadata();
    if (meta.gameId !== 'answers') return;

    const anchor = findClosestAnchor(target, 'a[href]');
    if (!anchor) return;
    const href =
      (typeof anchor.getAttribute === 'function' ? anchor.getAttribute('href') : null) ||
      anchor.href ||
      '';
    const archiveMatch = String(href).match(
      /(?:^|\/)(?:es\/)?games\/([a-zA-Z0-9_-]+)_(d|p)(\d+)\.html(?:[?#].*)?$/i
    );
    if (!archiveMatch) return;

    const routeType = archiveMatch[2].toLowerCase();
    const routeNum = parseInt(archiveMatch[3], 10);
    const payload = {
      game_id: archiveMatch[1],
      extraDetails: 'surface: answers_hub',
    };
    if (routeType === 'd') {
      payload.days_ago = routeNum;
    } else {
      payload.puzzle_num = routeNum;
    }
    trackEvent('archive_replay_click', payload);
  });
}

export function initLanguageSwitcher(containerId = 'lang-switcher') {
  initDelegatedAnalyticsTracking();
  if (typeof FootyI18n === 'undefined') return;
  const container = $id(containerId);
  if (container) {
    const isEs = FootyI18n.getLang() === 'es';
    const mkLink = (code, active, titleKey, titleFb) => {
      const up = code.toUpperCase();
      const label = active ? up : `<span lang="${code}">${up}</span>`;
      const cls = active
        ? 'bg-accent/20 text-accent font-bold shadow-sm'
        : 'text-on-surface-variant hover:text-white';
      return `<a href="${FootyI18n.getCounterpartUrl(code)}" onclick="FootyI18n.setLang('${code}')" data-target-lang="${code}" class="px-2 py-0.5 rounded transition-all ${cls}" title="${FootyI18n.t(titleKey, titleFb)}" hreflang="${code}">${label}</a>`;
    };
    container.innerHTML = `${mkLink('en', !isEs, 'switch_to_en_title', 'Switch to English')}<span class="text-white/20 text-[10px] select-none">|</span>${mkLink('es', isEs, 'switch_to_es_title', 'Switch to Spanish')}`;
    if (typeof container.querySelectorAll === 'function') {
      const links = container.querySelectorAll('a');
      if (links && typeof links.forEach === 'function') {
        links.forEach((link) => {
          if (link && typeof link.addEventListener === 'function') {
            link.addEventListener('click', (event) => handleLanguageSwitcherClick(link, event));
          }
        });
      }
    }
  }
}
