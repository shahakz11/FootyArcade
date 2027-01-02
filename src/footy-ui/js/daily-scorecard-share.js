// Shared Daily Scorecard text + lazy PNG sharing module
import { runtimeState } from './state.js';
import { getActiveDailyGameCount } from './registry.js';
import {
  todayStr,
  remapEmojiGrid,
  getDisplayPrefs,
  getLocale,
  getLocalePrefix,
  playSfx,
} from './core.js';
import { toast } from './notifications.js';
import { trackEvent } from './analytics.js';
import { FootyDailyProgress } from './daily-progress.js';
import { getArcadeStreakState } from './streak-core.js';
import {
  appendSocialUtm,
  copyTextWithFallback,
  executeWebShareOrCopy,
  triggerCopyButtonConfirmation,
} from './share-transport.js';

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

const _scTitle = (lang) => _scTr('daily_scorecard_title', 'Playmaker Daily Scorecard', null, lang);

function _resolveScorecardContext(cfg) {
  const lang = getLocale(cfg.lang);
  const dp = _ui()?.FootyDailyProgress || FootyDailyProgress;
  const snapshot = cfg.snapshot ||
    dp?.getSnapshot?.({ context: cfg.context || 'hub', lang }) || {
      completed: 0,
      total: getActiveDailyGameCount(),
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
  const payload = {
    method,
    shareChannel,
    share_surface: shareSurface,
    shareUrl,
    daily_completed: snapshot.completed,
    streak,
    arcade_streak: streak,
    locale,
    ...extra,
  };
  const spy = _ui()?.trackEvent;
  if (spy && spy !== trackEvent) {
    return spy('daily_scorecard_share', payload);
  }
  return trackEvent('daily_scorecard_share', payload);
}

export function buildDailyScorecardUrl(lang, utmSource) {
  const base = `https://playmaker.best${getLocalePrefix(lang)}/`;
  return appendSocialUtm(base, {
    utmSource: utmSource || 'clipboard',
    utmMedium: 'social_share',
    utmCampaign: 'daily_scorecard',
  });
}

export function buildDailyScorecardText(opts) {
  const cfg = opts || {};
  const { lang, snapshot, arcadeStreak } = _resolveScorecardContext(cfg);
  const dateStr =
    typeof cfg.dateStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(cfg.dateStr)
      ? cfg.dateStr
      : todayStr();
  const title = _scTitle(lang);
  const completedLine = _scTr(
    'daily_scorecard_completed',
    `${snapshot.completed}/${snapshot.total} Completed`,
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
        ? _scTr('daily_scorecard_streak_one', '1-day Arcade Streak', null, lang)
        : _scTr(
            'daily_scorecard_streak',
            `${arcadeStreak}-day Arcade Streak`,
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

export function copyScorecardText(text, navObj) {
  return copyTextWithFallback(text, navObj);
}

export async function shareDailyScorecard(opts) {
  const cfg = opts || {};
  const { lang, snapshot, arcadeStreak } = _resolveScorecardContext(cfg);
  const shareSurface = cfg.shareSurface || 'lobby_daily_scorecard';
  const trackShare = (method, ch, url, extra) =>
    _trackScorecardShare(method, ch, shareSurface, url, snapshot, arcadeStreak, lang, extra);
  const copiedMsg = _scTr(
    'daily_scorecard_copied',
    'Daily scorecard copied to clipboard! 📋',
    null,
    lang
  );
  const failedMsg = _scTr(
    'daily_scorecard_copy_failed',
    lang === 'pt'
      ? 'Não foi possível copiar agora. Tente novamente.'
      : lang === 'es'
        ? 'No se pudo copiar ahora mismo. Inténtalo de nuevo.'
        : 'Could not copy right now. Please try again.',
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

  const shareUrl = buildDailyScorecardUrl(lang, 'web_share');
  const shareBody = mkText('web_share', false);
  const clipboardUrl = buildDailyScorecardUrl(lang, 'clipboard');
  const clipboardText = mkText('clipboard', true);

  try {
    const res = await executeWebShareOrCopy({
      title: _scTitle(lang),
      shareText: shareBody,
      shareUrl,
      clipboardText,
      clipboardUrl,
      forceClipboard: Boolean(cfg.forceClipboard),
      navigatorObj: cfg.navigatorObj,
      windowObj: cfg.windowObj,
    });

    if (res.method === 'web_share') {
      trackShare('web_share', 'web_share', res.url);
      return { method: 'web_share', text: res.text, url: res.url };
    }
    if (res.method === 'cancelled') {
      trackShare('native_share_cancelled', 'web_share', res.url);
      return { method: 'cancelled' };
    }
    if (res.copied) {
      if (cfg.triggerEl) {
        const copiedBtnLabel = _scTr(
          'copied_btn',
          lang === 'en' ? 'COPIED ✓' : 'COPIADO ✓',
          null,
          lang
        );
        triggerCopyButtonConfirmation(cfg.triggerEl, {
          label: copiedBtnLabel,
          lang,
        });
      }
      (_ui()?.playSfx || playSfx)?.('shareCopy');
      (_ui()?.toast || toast)?.(copiedMsg, 'success');
      trackShare('clipboard', 'clipboard', res.url);
      return { method: 'clipboard', copied: true, text: res.text };
    }
    (_ui()?.toast || toast)?.(failedMsg, 'error');
    trackShare('clipboard_failed', 'clipboard', res.url, {
      outcome_reason: 'clipboard_write_failed',
    });
    return { method: 'clipboard', copied: false, text: res.text };
  } catch (_) {
    (_ui()?.toast || toast)?.(failedMsg, 'error');
    trackShare('clipboard_failed', 'clipboard', clipboardUrl, {
      outcome_reason: 'clipboard_write_failed',
    });
    return { method: 'clipboard', copied: false, text: clipboardText };
  }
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
  const rel = /\/[a-z]{2}\/games\//i.test(pathname)
    ? '../../games/footy-scorecard-image.min.js'
    : pathname.includes('/games/')
      ? './footy-scorecard-image.min.js'
      : /^\/[a-z]{2}(?:\/|$)/i.test(pathname)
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
  const pick = (en, es, pt) => (lang === 'pt' ? pt : lang === 'es' ? es : en);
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
      _scTr('img_err', pick('PNG error.', 'Error PNG.', 'Erro ao gerar PNG.'), null, lang),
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
        _scTr('img_ok', pick('PNG saved!', '¡PNG listo!', 'PNG salvo!'), null, lang),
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
