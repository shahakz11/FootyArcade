// Shared 12-game Daily Scorecard text + lazy PNG sharing module
import { runtimeState } from './state.js';
import { todayStr, remapEmojiGrid, getDisplayPrefs } from './core.js';
import { toast } from './notifications.js';
import { trackEvent } from './analytics.js';
import { FootyDailyProgress } from './daily-progress.js';
import { getArcadeStreakState } from './streak-core.js';

const _ui = () =>
  typeof window !== 'undefined' && window.FootyUI
    ? window.FootyUI
    : typeof globalThis !== 'undefined'
      ? globalThis.FootyUI
      : null;

const _scTr = (key, fallback, params, lang) =>
  typeof globalThis.FootyI18n !== 'undefined' && typeof globalThis.FootyI18n.tr === 'function'
    ? globalThis.FootyI18n.tr(key, fallback, params, lang)
    : fallback;

const _scTitle = (lang) =>
  _scTr(
    'daily_scorecard_title',
    lang === 'es' ? 'Resumen Diario de Playmaker' : 'Playmaker Daily Scorecard',
    null,
    lang
  );

function _resolveScorecardContext(cfg) {
  const lang = cfg.lang === 'es' ? 'es' : 'en';
  const dp = _ui()?.FootyDailyProgress || FootyDailyProgress;
  const snapshot = cfg.snapshot ||
    dp?.getSnapshot?.({ context: cfg.context || 'hub', lang }) || {
      completed: 0,
      total: 12,
      games: [],
    };
  const arcadeStreak =
    typeof cfg.arcadeStreak === 'number'
      ? cfg.arcadeStreak
      : Number(getArcadeStreakState()?.current) || 0;
  return { lang, snapshot, arcadeStreak };
}

function _trackScorecardShare(
  method,
  shareChannel,
  shareSurface,
  shareUrl,
  snapshot,
  streak,
  locale,
  extra
) {
  const spy = _ui()?.trackEvent;
  if (spy && spy !== trackEvent) {
    return spy('daily_scorecard_share', {
      method,
      shareChannel,
      share_surface: shareSurface,
      shareUrl,
      daily_completed: snapshot.completed,
      streak,
      locale,
      ...extra,
    });
  }
  return trackEvent('daily_scorecard_share', {
    method,
    shareChannel,
    share_surface: shareSurface,
    shareUrl,
    daily_completed: snapshot.completed,
    streak,
    locale,
    ...extra,
  });
}

export function buildDailyScorecardUrl(lang, utmSource) {
  const base = lang === 'es' ? 'https://playmaker.best/es/' : 'https://playmaker.best/';
  return `${base}?utm_source=${encodeURIComponent(utmSource || 'clipboard')}&utm_medium=social_share&utm_campaign=daily_scorecard`;
}

export function buildDailyScorecardText(opts) {
  const cfg = opts || {};
  const { lang, snapshot, arcadeStreak } = _resolveScorecardContext(cfg);
  const isEs = lang === 'es';
  const dateStr =
    typeof cfg.dateStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(cfg.dateStr)
      ? cfg.dateStr
      : todayStr();
  const title = _scTitle(lang);
  const completedLine = _scTr(
    'daily_scorecard_completed',
    isEs
      ? `${snapshot.completed}/${snapshot.total} Completados`
      : `${snapshot.completed}/${snapshot.total} Completed`,
    { completed: snapshot.completed, total: snapshot.total },
    lang
  );

  const rawGrid = (snapshot.games || [])
    .map((g) => ({ won: '🟩', partial: '🟨', loss: '🟥' })[g?.status] || '⬛')
    .join('');
  const remap = _ui()?.remapEmojiGrid || remapEmojiGrid;
  const emojiGrid = remap ? remap(rawGrid) : rawGrid;

  const lines = [`⚽ ${title} · ${dateStr}`, completedLine, emojiGrid];
  if (arcadeStreak > 0) {
    const streakLine =
      arcadeStreak === 1
        ? _scTr(
            'daily_scorecard_streak_one',
            isEs ? 'Racha Arcade de 1 día' : '1-day Arcade Streak',
            null,
            lang
          )
        : _scTr(
            'daily_scorecard_streak',
            isEs ? `Racha Arcade de ${arcadeStreak} días` : `${arcadeStreak}-day Arcade Streak`,
            { count: arcadeStreak },
            lang
          );
    lines.push(`🔥 ${streakLine}`);
  }
  if (cfg.includeUrl !== false) {
    lines.push(buildDailyScorecardUrl(lang, cfg.utmSource || 'clipboard'));
  }
  return lines.join('\n');
}

export function copyScorecardText(text) {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    return Promise.resolve(navigator.clipboard.writeText(text)).then(() => true);
  }
  try {
    if (typeof document !== 'undefined' && document.body && document.createElement) {
      const ta = document.createElement('textarea');
      ta.value = text;
      if (ta.style) ta.style.cssText = 'position:fixed;opacity:0';
      document.body.appendChild(ta);
      ta.select?.();
      const ok = document.execCommand ? Boolean(document.execCommand('copy')) : true;
      ta.remove ? ta.remove() : document.body.removeChild?.(ta);
      return Promise.resolve(ok);
    }
  } catch (_) {}
  return Promise.resolve(false);
}

export function shareDailyScorecard(opts) {
  const cfg = opts || {};
  const { lang, snapshot, arcadeStreak } = _resolveScorecardContext(cfg);
  const isEs = lang === 'es';
  const shareSurface = cfg.shareSurface || 'lobby_daily_scorecard';
  const trackShare = (method, ch, url) =>
    _trackScorecardShare(method, ch, shareSurface, url, snapshot, arcadeStreak, lang);
  const copiedMsg = _scTr(
    'daily_scorecard_copied',
    isEs
      ? '¡Resumen diario copiado al portapapeles! 📋'
      : 'Daily scorecard copied to clipboard! 📋',
    null,
    lang
  );
  const mkText = (utmSource, includeUrl) =>
    buildDailyScorecardText({
      snapshot,
      arcadeStreak,
      lang,
      dateStr: cfg.dateStr,
      utmSource,
      includeUrl,
    });

  const performClipboardFallback = () => {
    const clipboardUrl = buildDailyScorecardUrl(lang, 'clipboard');
    const text = mkText('clipboard', true);
    return copyScorecardText(text).then((copied) => {
      if (copied) {
        (_ui()?.toast || toast)?.(copiedMsg, 'success');
        trackShare('clipboard', 'clipboard', clipboardUrl);
      }
      return { method: 'clipboard', copied, text };
    });
  };

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    const shareUrl = buildDailyScorecardUrl(lang, 'web_share');
    const shareBody = mkText('web_share', false);
    return Promise.resolve()
      .then(() => navigator.share({ title: _scTitle(lang), text: shareBody, url: shareUrl }))
      .then(() => {
        trackShare('web_share', 'web_share', shareUrl);
        return { method: 'web_share', text: shareBody, url: shareUrl };
      })
      .catch((err) => {
        if (err?.name === 'AbortError') {
          trackShare('native_share_cancelled', 'web_share', shareUrl);
          return { method: 'cancelled' };
        }
        return performClipboardFallback();
      });
  }

  return performClipboardFallback();
}

let _dailyScorecardImagePromise = null;

export function resolveScorecardImageUrl() {
  const re = /footy-(?:lobby|shell|ui)(?:\.min)?\.js/i;
  const scripts =
    (typeof document !== 'undefined' && document.querySelectorAll?.('script[src]')) || [];
  let baseUrl = '';
  for (const s of scripts) {
    const src = s.getAttribute?.('src') || s.src || '';
    if (re.test(src)) {
      baseUrl = src;
      break;
    }
  }
  if (!baseUrl && runtimeState.entryScriptUrl && re.test(runtimeState.entryScriptUrl)) {
    baseUrl = runtimeState.entryScriptUrl;
  }
  const loc = typeof window !== 'undefined' ? window.location : globalThis.location;
  if (baseUrl) {
    const replaced = baseUrl.replace(re, 'footy-scorecard-image.min.js');
    try {
      return new URL(replaced, loc?.href || 'https://playmaker.best/').href;
    } catch (_) {
      return replaced;
    }
  }
  const pathname = String(loc?.pathname || '');
  const rel = pathname.includes('/es/games/')
    ? '../../games/footy-scorecard-image.min.js'
    : pathname.includes('/games/')
      ? './footy-scorecard-image.min.js'
      : pathname.includes('/es/')
        ? '../games/footy-scorecard-image.min.js'
        : 'games/footy-scorecard-image.min.js';
  if (loc?.href) {
    try {
      return new URL(rel, loc.href).href;
    } catch (_) {}
  }
  return rel;
}

export function loadScorecardImageModule(customLoader) {
  if (typeof customLoader === 'function') return Promise.resolve(customLoader());
  if (typeof globalThis !== 'undefined' && globalThis.FootyScorecardImage) {
    return Promise.resolve(globalThis.FootyScorecardImage);
  }
  return (_dailyScorecardImagePromise ??= import(resolveScorecardImageUrl()).catch((err) => {
    _dailyScorecardImagePromise = null;
    throw err;
  }));
}

export async function shareDailyScorecardImage(opts) {
  const cfg = opts || {};
  const { lang, snapshot, arcadeStreak } = _resolveScorecardContext(cfg);
  const isEs = lang === 'es';
  const dateStr =
    typeof cfg.dateStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(cfg.dateStr)
      ? cfg.dateStr
      : todayStr();
  const shareUrl = buildDailyScorecardUrl(lang, 'image');
  const shareSurface = cfg.shareSurface || 'lobby_daily_scorecard_image';
  const trackShare = (method, extra) =>
    _trackScorecardShare(
      method,
      'image',
      shareSurface,
      shareUrl,
      snapshot,
      arcadeStreak,
      lang,
      extra
    );

  const errToast = () =>
    (_ui()?.toast || toast)?.(
      _scTr('img_err', isEs ? 'Error PNG.' : 'PNG error.', null, lang),
      'error'
    );

  try {
    const renderer = await loadScorecardImageModule(cfg.loadRenderer);
    const result = await renderer.renderAndShareDailyScorecard(
      {
        games: snapshot.games || [],
        completed: snapshot.completed,
        total: snapshot.total,
        arcadeStreak,
        dateStr,
        lang,
        displayPrefs: cfg.displayPrefs || (_ui()?.getDisplayPrefs || getDisplayPrefs)?.(),
      },
      {
        filename: `playmaker-daily-${dateStr}.png`,
        title: _scTitle(lang),
        text: buildDailyScorecardText({
          snapshot,
          arcadeStreak,
          lang,
          dateStr,
          utmSource: 'image',
          includeUrl: true,
        }),
        canvasFactory: cfg.canvasFactory,
        navigatorObj: cfg.navigatorObj,
        FileCtor: cfg.FileCtor,
        downloadImpl: cfg.downloadImpl,
      }
    );

    if (result.method === 'web_share_image' || result.method === 'cancelled') {
      trackShare(result.method === 'cancelled' ? 'native_share_cancelled' : result.method);
    } else if (result.downloaded === false) {
      errToast();
      trackShare('image_download_failed', { outcome_reason: 'download_unavailable' });
    } else {
      (_ui()?.toast || toast)?.(
        _scTr('img_ok', isEs ? '¡PNG listo!' : 'PNG saved!', null, lang),
        'success'
      );
      trackShare('image_download');
    }
    return result;
  } catch (err) {
    const outcome_reason =
      String(err?.name || 'unknown_error')
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 48) || 'unknown_error';
    errToast();
    trackShare('image_error', { outcome_reason });
    return { method: 'error', error: err };
  }
}
