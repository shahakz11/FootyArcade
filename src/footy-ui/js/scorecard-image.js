// Zero-dependency Canvas 2D 1080x1080 PNG Scorecard Generator
// Loaded lazily on demand by share.js (ESM chunk) and footy-lobby.js (standalone ESM bundle).

import { isMobileOrTouchDevice } from './share-transport.js';
import { formatH2HShareText } from './h2h-share-copy.js';
import { GAMES_REGISTRY, getActiveDailyGameCount } from './registry.js';

const SCORECARD_WEEKLY_DAYS = 7;
const DEFAULT_DAILY_GAME_COUNT = GAMES_REGISTRY.length;
const DEFAULT_WEEKLY_GAME_COUNT = DEFAULT_DAILY_GAME_COUNT * SCORECARD_WEEKLY_DAYS;

const CARD_SIZE = 1080;
const FONT_DISPLAY =
  "'Barlow Condensed', 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif";
const FONT_BODY = "'Plus Jakarta Sans', 'Inter', system-ui, -apple-system, sans-serif";
const FONT_MONO = "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, monospace";

const SCORECARD_FONT_SPECS = [
  "800 58px 'Barlow Condensed'",
  "700 32px 'Barlow Condensed'",
  "700 24px 'Plus Jakarta Sans'",
  "600 24px 'Plus Jakarta Sans'",
  "700 22px 'JetBrains Mono'",
  "600 16px 'JetBrains Mono'",
];
const SCORECARD_FONT_TIMEOUT_MS = 1500;

export async function ensureScorecardFontsLoaded(opts = {}) {
  const doc =
    opts && typeof opts === 'object' && 'documentObj' in opts
      ? opts.documentObj
      : typeof document !== 'undefined'
        ? document
        : null;
  const fonts = doc?.fonts;
  if (!fonts) return false;

  const rawTimeout = Number(opts?.timeoutMs);
  const timeoutMs =
    Number.isFinite(rawTimeout) && rawTimeout >= 0 ? rawTimeout : SCORECARD_FONT_TIMEOUT_MS;

  const tasks = [];
  if (typeof fonts.load === 'function') {
    for (const spec of SCORECARD_FONT_SPECS) {
      try {
        tasks.push(Promise.resolve(fonts.load(spec)).catch(() => []));
      } catch (_) {
        // Ignore synchronous errors from unsupported font specs
      }
    }
  }
  if (fonts.ready && typeof fonts.ready.then === 'function') {
    tasks.push(Promise.resolve(fonts.ready).catch(() => {}));
  }
  if (!tasks.length) return true;

  let timerId = null;
  let timedOut = false;
  const allLoaded = Promise.all(tasks).then(() => true);
  const timeoutPromise = new Promise((resolve) => {
    timerId = setTimeout(() => {
      timedOut = true;
      resolve(false);
    }, timeoutMs);
    timerId?.unref?.();
  });

  try {
    await Promise.race([allLoaded, timeoutPromise]);
    return !timedOut;
  } catch (_) {
    return false;
  } finally {
    if (timerId !== null) clearTimeout(timerId);
  }
}

const _SC_LOCALE_META = {
  en: { code: 'en', prefix: '', domain: 'playmaker.best', intlLocale: 'en-US' },
  es: { code: 'es', prefix: '/es', domain: 'playmaker.best/es', intlLocale: 'es-ES' },
  pt: { code: 'pt', prefix: '/pt', domain: 'playmaker.best/pt', intlLocale: 'pt-BR' },
};

function _scNormLang(raw, legacyIsEs) {
  if (typeof raw === 'boolean') return raw ? 'es' : 'en';
  if (raw === undefined || raw === null || raw === '') {
    if (legacyIsEs === true) return 'es';
    const g = typeof globalThis !== 'undefined' ? globalThis.FootyI18n?.getLang?.() : '';
    const gc = typeof g === 'string' ? g.trim().toLowerCase().slice(0, 2) : '';
    return _SC_LOCALE_META[gc] ? gc : 'en';
  }
  if (
    typeof globalThis !== 'undefined' &&
    typeof globalThis.FootyI18n?.normalizeLocale === 'function'
  ) {
    return globalThis.FootyI18n.normalizeLocale(raw);
  }
  const c = String(raw).trim().toLowerCase().slice(0, 2);
  return _SC_LOCALE_META[c] ? c : 'en';
}

function _scLocaleMeta(lang) {
  const code = _scNormLang(lang);
  return (
    (typeof globalThis !== 'undefined' && globalThis.FootyI18n?.getLocaleMeta?.(code)) ||
    _SC_LOCALE_META[code] ||
    _SC_LOCALE_META.en
  );
}

function _scPick(map, lang) {
  const code = _scNormLang(lang);
  return map[code] ?? map.en ?? '';
}

function _scFmtNum(val, lang) {
  const v = Math.max(0, Math.round(Number(val) || 0));
  try {
    return v.toLocaleString(_scLocaleMeta(lang).intlLocale);
  } catch (_) {
    return String(v);
  }
}

export function getScorecardPalette(prefs) {
  const theme = prefs?.theme === 'dark' ? 'dark' : 'light';
  const high = prefs?.contrast === 'high';
  const isLight = theme === 'light';

  if (isLight) {
    return {
      theme: 'light',
      highContrast: high,
      bgTop: '#f8fafc',
      bgBottom: '#e9eef5',
      pitchLine: high ? 'rgba(15, 23, 42, 0.12)' : 'rgba(15, 23, 42, 0.07)',
      glow: high ? 'rgba(245, 121, 58, 0.16)' : 'rgba(5, 150, 105, 0.14)',
      cardBg: '#ffffff',
      cardBorder: high ? '#0f172a' : 'rgba(15, 23, 42, 0.14)',
      panelBg: '#f1f5f9',
      panelBorder: high ? '#334155' : 'rgba(15, 23, 42, 0.12)',
      textPrimary: '#0f172a',
      textSecondary: '#334155',
      textMuted: '#475569',
      accent: high ? '#ea580c' : '#059669',
      accentBg: high ? 'rgba(234, 88, 12, 0.14)' : 'rgba(5, 150, 105, 0.12)',
      accentText: '#ffffff',
      tileWin: high ? '#f97316' : '#10b981',
      tileWinBorder: high ? '#c2410c' : '#059669',
      tilePartial: high ? '#0284c7' : '#eab308',
      tilePartialBorder: high ? '#0369a1' : '#a16207',
      tileLoss: high ? '#b91c1c' : '#ef4444',
      tileLossBorder: high ? '#7f1d1d' : '#b91c1c',
      tileEmpty: '#cbd5e1',
      tileEmptyBorder: '#94a3b8',
      tileFlight: high ? '#0369a1' : '#0284c7',
      tileFlightBorder: high ? '#0c4a6e' : '#0369a1',
      tileFlightIcon: '#ffffff',
      tileCar: high ? '#4338ca' : '#475569',
      tileCarBorder: high ? '#312e81' : '#334155',
      tileCarIcon: '#ffffff',
      pillTextWin: '#06120c',
      pillTextPartial: '#06120c',
      pillTextLoss: high ? '#ffffff' : '#06120c',
      statusWinText: high ? '#9a3412' : '#047857',
      statusPartialText: high ? '#0369a1' : '#854d0e',
      statusLossText: '#b91c1c',
      rarityBg: high ? 'rgba(2, 132, 199, 0.14)' : 'rgba(99, 102, 241, 0.12)',
      rarityBorder: high ? '#0284c7' : '#6366f1',
      rarityText: high ? '#0369a1' : '#4338ca',
      streakBg: high ? 'rgba(234, 88, 12, 0.15)' : 'rgba(245, 158, 11, 0.15)',
      streakText: high ? '#c2410c' : '#b45309',
    };
  }

  return {
    theme: 'dark',
    highContrast: high,
    bgTop: '#0f172a',
    bgBottom: '#020617',
    pitchLine: high ? 'rgba(255, 255, 255, 0.1)' : 'rgba(16, 185, 129, 0.08)',
    glow: high ? 'rgba(249, 115, 22, 0.18)' : 'rgba(16, 185, 129, 0.14)',
    cardBg: '#1e293b',
    cardBorder: high ? 'rgba(255, 255, 255, 0.34)' : 'rgba(16, 185, 129, 0.28)',
    panelBg: '#334155',
    panelBorder: high ? 'rgba(255, 255, 255, 0.26)' : 'rgba(148, 163, 184, 0.2)',
    textPrimary: '#f8fafc',
    textSecondary: '#cbd5e1',
    textMuted: '#94a3b8',
    accent: high ? '#fb923c' : '#10b981',
    accentBg: high ? 'rgba(249, 115, 22, 0.2)' : 'rgba(16, 185, 129, 0.16)',
    accentText: '#020617',
    tileWin: high ? '#f97316' : '#10b981',
    tileWinBorder: high ? '#fdba74' : '#34d399',
    tilePartial: high ? '#38bdf8' : '#facc15',
    tilePartialBorder: high ? '#bae6fd' : '#fde047',
    tileLoss: high ? '#f43f5e' : '#ef4444',
    tileLossBorder: high ? '#fda4af' : '#f87171',
    tileEmpty: '#334155',
    tileEmptyBorder: '#475569',
    tileFlight: high ? '#0369a1' : '#0284c7',
    tileFlightBorder: high ? '#7dd3fc' : '#38bdf8',
    tileFlightIcon: '#ffffff',
    tileCar: high ? '#4f46e5' : '#475569',
    tileCarBorder: high ? '#c7d2fe' : '#94a3b8',
    tileCarIcon: '#f8fafc',
    pillTextWin: '#06120c',
    pillTextPartial: '#06120c',
    pillTextLoss: '#ffffff',
    statusWinText: high ? '#f97316' : '#10b981',
    statusPartialText: high ? '#38bdf8' : '#facc15',
    statusLossText: high ? '#f43f5e' : '#ef4444',
    rarityBg: high ? 'rgba(56, 189, 248, 0.18)' : 'rgba(139, 92, 246, 0.18)',
    rarityBorder: high ? '#38bdf8' : '#a78bfa',
    rarityText: high ? '#bae6fd' : '#ddd6fe',
    streakBg: high ? 'rgba(249, 115, 22, 0.22)' : 'rgba(245, 158, 11, 0.18)',
    streakText: high ? '#fdba74' : '#fcd34d',
  };
}

export function parseEmojiGridRows(emojiGrid) {
  const raw = String(emojiGrid || '').trim();
  if (!raw) return [];
  const classify = (ch) => {
    if (ch === '🟩' || ch === '🟧' || ch === '✅' || ch === '⭐' || ch === '⭐️' || ch === '💜')
      return 'win';
    if (ch === '🟨' || ch === '🟦' || ch === '⚡') return 'partial';
    if (ch === '🟥' || ch === '❌') return 'loss';
    if (ch === '⬛' || ch === '⬜' || ch === '🔲' || ch === '🔳' || ch === '⏭' || ch === '⏭️')
      return 'empty';
    if (ch === '✈' || ch === '✈️') return 'flight';
    if (ch === '🚗') return 'car';
    return null;
  };
  return raw
    .split('\n')
    .map((line) => {
      const tiles = [];
      for (const ch of Array.from(line)) {
        const kind = classify(ch);
        if (kind) tiles.push(kind);
      }
      return tiles;
    })
    .filter((row) => row.length > 0);
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function fitText(ctx, text, maxWidth) {
  const str = String(text || '').trim();
  if (!str) return '';
  if (typeof ctx.measureText !== 'function') return str;
  if (ctx.measureText(str).width <= maxWidth) return str;
  let out = str;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

function layoutTileTitle(ctx, text, maxWidth, fontFamily = FONT_BODY) {
  const str = String(text || '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!str) return { lines: [], fontSize: 24, lineHeight: 29 };
  if (typeof ctx.measureText !== 'function') {
    return { lines: [str], fontSize: 24, lineHeight: 29 };
  }

  // 1. Single-line fit at 24px -> 22px
  for (const size of [24, 22]) {
    ctx.font = `700 ${size}px ${fontFamily}`;
    if (ctx.measureText(str).width <= maxWidth) {
      return { lines: [str], fontSize: size, lineHeight: Math.round(size * 1.2) };
    }
  }

  const words = str.split(' ');

  // 2. Multi-word two-line word-boundary wrap stepping down 20px -> 19px -> 18px -> 17px
  if (words.length > 1) {
    for (const size of [20, 19, 18, 17]) {
      ctx.font = `700 ${size}px ${fontFamily}`;
      let best = null;
      for (let i = 1; i < words.length; i++) {
        const line1 = words.slice(0, i).join(' ');
        const line2 = words.slice(i).join(' ');
        const w1 = ctx.measureText(line1).width;
        const w2 = ctx.measureText(line2).width;
        if (w1 <= maxWidth && w2 <= maxWidth) {
          const maxLineW = Math.max(w1, w2);
          const diff = Math.abs(w1 - w2);
          if (
            !best ||
            maxLineW < best.maxLineW ||
            (maxLineW === best.maxLineW && diff < best.diff)
          ) {
            best = { lines: [line1, line2], maxLineW, diff };
          }
        }
      }
      if (best) {
        return { lines: best.lines, fontSize: size, lineHeight: Math.round(size * 1.2) };
      }
    }

    // Safety fallback at 17px if a multi-word title still overflows on 2 lines
    const minSize = 17;
    ctx.font = `700 ${minSize}px ${fontFamily}`;
    let bestSplit = null;
    for (let i = 1; i < words.length; i++) {
      const line1 = words.slice(0, i).join(' ');
      const line2 = words.slice(i).join(' ');
      const maxLineW = Math.max(ctx.measureText(line1).width, ctx.measureText(line2).width);
      if (!bestSplit || maxLineW < bestSplit.maxLineW) {
        bestSplit = { line1, line2, maxLineW };
      }
    }
    return {
      lines: [fitText(ctx, bestSplit.line1, maxWidth), fitText(ctx, bestSplit.line2, maxWidth)],
      fontSize: minSize,
      lineHeight: Math.round(minSize * 1.2),
    };
  }

  // 3. Single-word title: step down to 17px before falling back to fitText ellipsis clipping
  for (const size of [20, 19, 18, 17]) {
    ctx.font = `700 ${size}px ${fontFamily}`;
    if (ctx.measureText(str).width <= maxWidth) {
      return { lines: [str], fontSize: size, lineHeight: Math.round(size * 1.2) };
    }
  }

  const minSize = 17;
  ctx.font = `700 ${minSize}px ${fontFamily}`;
  return {
    lines: [fitText(ctx, str, maxWidth)],
    fontSize: minSize,
    lineHeight: Math.round(minSize * 1.2),
  };
}

function drawBox(ctx, x, y, w, h, r, fill, stroke, lineWidth = 2) {
  drawRoundedRect(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.lineWidth = lineWidth;
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function drawPitchBackground(ctx, palette) {
  const grad = ctx.createLinearGradient(0, 0, 0, CARD_SIZE);
  grad.addColorStop(0, palette.bgTop);
  grad.addColorStop(1, palette.bgBottom);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, CARD_SIZE, CARD_SIZE);

  // Subtle top stadium floodlight glow
  if (typeof ctx.createRadialGradient === 'function') {
    const glow = ctx.createRadialGradient(CARD_SIZE / 2, 120, 40, CARD_SIZE / 2, 220, 620);
    glow.addColorStop(0, palette.glow);
    glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, CARD_SIZE, CARD_SIZE);
  }

  // Subtle football pitch geometry
  ctx.save();
  ctx.strokeStyle = palette.pitchLine;
  ctx.lineWidth = 2;
  ctx.strokeRect(36, 36, CARD_SIZE - 72, CARD_SIZE - 72);
  ctx.beginPath();
  ctx.moveTo(36, CARD_SIZE / 2);
  ctx.lineTo(CARD_SIZE - 36, CARD_SIZE / 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(CARD_SIZE / 2, CARD_SIZE / 2, 150, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(CARD_SIZE / 2, CARD_SIZE / 2, 8, 0, Math.PI * 2);
  ctx.fillStyle = palette.pitchLine;
  ctx.fill();
  ctx.restore();

  // Outer card surface
  ctx.save();
  drawBox(ctx, 56, 56, CARD_SIZE - 112, CARD_SIZE - 112, 36, palette.cardBg, palette.cardBorder, 3);
  ctx.restore();
}

function drawBrandHeader(ctx, palette, rightTag) {
  // Vector soccer emblem
  ctx.save();
  ctx.beginPath();
  ctx.arc(122, 126, 26, 0, Math.PI * 2);
  ctx.fillStyle = palette.accentBg;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = palette.accent;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(122, 126, 10, 0, Math.PI * 2);
  ctx.fillStyle = palette.accent;
  ctx.fill();

  ctx.fillStyle = palette.textPrimary;
  ctx.font = `800 34px ${FONT_DISPLAY}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('PLAYMAKER', 162, 128);

  // Right tag pill (e.g. #142 or YYYY-MM-DD)
  if (rightTag) {
    drawPill(ctx, {
      text: rightTag,
      font: `700 22px ${FONT_MONO}`,
      minW: 120,
      padX: 40,
      fallbackW: 180,
      rightX: CARD_SIZE - 96,
      y: 102,
      h: 48,
      fill: palette.panelBg,
      stroke: palette.panelBorder,
      color: palette.textSecondary,
    });
  }
  ctx.restore();
}

function drawFooter(ctx, palette, promptText, lang = 'en') {
  const meta = _scLocaleMeta(lang);
  ctx.save();
  ctx.strokeStyle = palette.panelBorder;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(96, CARD_SIZE - 146);
  ctx.lineTo(CARD_SIZE - 96, CARD_SIZE - 146);
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = `600 24px ${FONT_BODY}`;
  ctx.fillStyle = palette.textMuted;
  ctx.fillText(fitText(ctx, promptText, meta.code === 'en' ? 560 : 540), 96, CARD_SIZE - 104);

  ctx.textAlign = 'right';
  ctx.font = `700 26px ${FONT_MONO}`;
  ctx.fillStyle = palette.accent;
  ctx.fillText(meta.domain, CARD_SIZE - 96, CARD_SIZE - 104);
  ctx.restore();
}

function parseFiniteNumber(val) {
  if (val === null || val === undefined || typeof val === 'boolean') return null;
  if (typeof val === 'string' && val.trim() === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function formatRarestPickLine(raw, lang = 'en') {
  if (!raw) return '';
  const prefix = _scPick(
    { en: 'RAREST PICK', es: 'ELECCIÓN MÁS RARA', pt: 'ESCOLHA MAIS RARA' },
    lang
  );
  if (typeof raw === 'string') {
    const name = raw.trim();
    return name ? `${prefix}: ${name}` : '';
  }
  if (typeof raw === 'object') {
    const name = String(raw.name || '').trim();
    if (!name) return '';
    const weight = parseFiniteNumber(raw.weight ?? raw.pct ?? raw.pickPct);
    const pctSuffix = weight !== null && weight > 0 ? ` (${Math.round(weight)}%)` : '';
    return `${prefix}: ${name}${pctSuffix}`;
  }
  return '';
}

function drawTile(ctx, x, y, size, kind, palette) {
  const fillMap = {
    win: palette.tileWin,
    partial: palette.tilePartial,
    loss: palette.tileLoss,
    empty: palette.tileEmpty,
    flight: palette.tileFlight,
    car: palette.tileCar,
  };
  const borderMap = {
    win: palette.tileWinBorder,
    partial: palette.tilePartialBorder,
    loss: palette.tileLossBorder,
    empty: palette.tileEmptyBorder,
    flight: palette.tileFlightBorder,
    car: palette.tileCarBorder,
  };
  const tileFill = fillMap[kind] || palette.tileEmpty;
  const tileBorder = borderMap[kind] || palette.tileEmptyBorder;

  ctx.save();
  const radius =
    size >= 30 ? Math.max(10, Math.round(size * 0.2)) : Math.max(3, Math.round(size * 0.22));
  drawBox(ctx, x, y, size, size, radius, tileFill, tileBorder, size < 24 ? 1.5 : 3);

  // Subtle top bevel highlight
  if (size >= 20) {
    drawBox(
      ctx,
      x + 5,
      y + 5,
      size - 10,
      Math.max(6, Math.round(size * 0.16)),
      6,
      'rgba(255, 255, 255, 0.22)'
    );
  }

  // Distinct vector glyphs for Career Flight route tiles (airplane & car)
  if (kind === 'flight' || kind === 'car') {
    const cx = x + size / 2;
    const cy = y + size / 2 + size * 0.03;
    const u = size / 64;
    if (kind === 'flight') {
      ctx.fillStyle = palette.tileFlightIcon || '#ffffff';
      ctx.beginPath();
      ctx.moveTo(cx + 21 * u, cy);
      ctx.lineTo(cx + 15 * u, cy - 3.5 * u);
      ctx.lineTo(cx + 4.5 * u, cy - 3.5 * u);
      ctx.lineTo(cx - 5.5 * u, cy - 19.5 * u);
      ctx.lineTo(cx - 10.5 * u, cy - 19.5 * u);
      ctx.lineTo(cx - 4.5 * u, cy - 3.5 * u);
      ctx.lineTo(cx - 14 * u, cy - 3 * u);
      ctx.lineTo(cx - 19.5 * u, cy - 9.5 * u);
      ctx.lineTo(cx - 22.5 * u, cy - 9.5 * u);
      ctx.lineTo(cx - 18.5 * u, cy);
      ctx.lineTo(cx - 22.5 * u, cy + 9.5 * u);
      ctx.lineTo(cx - 19.5 * u, cy + 9.5 * u);
      ctx.lineTo(cx - 14 * u, cy + 3 * u);
      ctx.lineTo(cx - 4.5 * u, cy + 3.5 * u);
      ctx.lineTo(cx - 10.5 * u, cy + 19.5 * u);
      ctx.lineTo(cx - 5.5 * u, cy + 19.5 * u);
      ctx.lineTo(cx + 4.5 * u, cy + 3.5 * u);
      ctx.lineTo(cx + 15 * u, cy + 3.5 * u);
      ctx.closePath();
      ctx.fill();
    } else {
      const iconColor = palette.tileCarIcon || '#ffffff';
      ctx.fillStyle = iconColor;
      // Car body & cabin
      ctx.beginPath();
      ctx.moveTo(cx - 20 * u, cy + 7.5 * u);
      ctx.lineTo(cx - 21.5 * u, cy + 1.5 * u);
      ctx.lineTo(cx - 19 * u, cy - 1.5 * u);
      ctx.lineTo(cx - 14 * u, cy - 2 * u);
      ctx.lineTo(cx - 8.5 * u, cy - 11.5 * u);
      ctx.lineTo(cx + 6.5 * u, cy - 11.5 * u);
      ctx.lineTo(cx + 11.5 * u, cy - 2 * u);
      ctx.lineTo(cx + 19 * u, cy - 1 * u);
      ctx.lineTo(cx + 21.5 * u, cy + 2.5 * u);
      ctx.lineTo(cx + 20 * u, cy + 7.5 * u);
      ctx.closePath();
      ctx.fill();
      // Window cutout
      ctx.fillStyle = tileFill;
      ctx.beginPath();
      ctx.moveTo(cx - 10.5 * u, cy - 2.5 * u);
      ctx.lineTo(cx - 7 * u, cy - 8.5 * u);
      ctx.lineTo(cx + 4.5 * u, cy - 8.5 * u);
      ctx.lineTo(cx + 8 * u, cy - 2.5 * u);
      ctx.closePath();
      ctx.fill();
      // Wheels (outer tire + inner hub cutout)
      for (const wx of [-11.5, 11.5]) {
        ctx.fillStyle = tileFill;
        ctx.beginPath();
        ctx.arc(cx + wx * u, cy + 8.5 * u, 6.8 * u, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = iconColor;
        ctx.beginPath();
        ctx.arc(cx + wx * u, cy + 8.5 * u, 5.2 * u, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = tileFill;
        ctx.beginPath();
        ctx.arc(cx + wx * u, cy + 8.5 * u, 2.2 * u, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.restore();
}

function createCanvasElement(canvasFactory) {
  const canvas =
    typeof canvasFactory === 'function'
      ? canvasFactory(CARD_SIZE, CARD_SIZE)
      : typeof document !== 'undefined' && typeof document.createElement === 'function'
        ? document.createElement('canvas')
        : null;
  if (!canvas) {
    throw new Error('Canvas 2D is not available in this environment');
  }
  canvas.width = CARD_SIZE;
  canvas.height = CARD_SIZE;
  return canvas;
}

function initScorecardCanvas(data, canvasFactory) {
  const opts = data || {};
  const lang = _scNormLang(opts.lang);
  const palette = getScorecardPalette(opts.displayPrefs);
  const canvas = createCanvasElement(canvasFactory);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize Canvas 2D context');
  }
  return { opts, lang, palette, canvas, ctx };
}

function drawPill(ctx, cfg) {
  ctx.save();
  ctx.font = cfg.font;
  const label = cfg.maxTextW ? fitText(ctx, cfg.text, cfg.maxTextW) : String(cfg.text);
  let pillW = cfg.w;
  if (pillW == null) {
    if (typeof ctx.measureText === 'function') {
      pillW = Math.ceil(ctx.measureText(label).width) + (cfg.padX ?? 44);
      if (cfg.minW != null) pillW = Math.max(cfg.minW, pillW);
      if (cfg.maxW != null) pillW = Math.min(cfg.maxW, pillW);
    } else {
      pillW = cfg.fallbackW;
    }
  }
  const pillX =
    cfg.x != null
      ? cfg.x
      : cfg.rightX != null
        ? cfg.rightX - pillW
        : (cfg.centerX ?? CARD_SIZE / 2) - pillW / 2;
  drawBox(ctx, pillX, cfg.y, pillW, cfg.h, cfg.r ?? cfg.h / 2, cfg.fill, cfg.stroke, cfg.lw ?? 2);
  ctx.fillStyle = cfg.color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, pillX + pillW / 2, cfg.y + (cfg.textOffsetY ?? Math.floor(cfg.h / 2) + 1));
  ctx.restore();
}

function drawLeaguePill(ctx, palette, leagueName, cursorY, opts) {
  const height = opts?.height ?? 38;
  const textOffsetY = opts?.textOffsetY ?? 20;
  const advanceY = opts?.advanceY ?? 52;
  drawPill(ctx, {
    text: String(leagueName).toUpperCase(),
    maxTextW: 620,
    font: `700 20px ${FONT_MONO}`,
    maxW: 720,
    fallbackW: 280,
    y: cursorY,
    h: height,
    fill: palette.accentBg,
    stroke: palette.accent,
    color: palette.accent,
    textOffsetY,
  });
  return cursorY + advanceY;
}

function formatPuzzleLabel(opts, lang) {
  return resolveScorecardPuzzleLabel({
    puzzleLabel: opts.puzzleLabel,
    puzzleNum: opts.puzzleNum,
    leagueName: opts.leagueName,
    lang,
  });
}

function drawScorecardHeader(ctx, palette, cfg) {
  let y = cfg.y;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 ${cfg.size}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.textPrimary;
  const fallbackTitle = _scPick(
    { en: 'PLAYMAKER', es: 'TRIVIA DE FÚTBOL', pt: 'TRIVIA DE FUTEBOL' },
    cfg.lang ?? cfg.isEs
  );
  const gameTitle = fitText(ctx, String(cfg.gameName || fallbackTitle).toUpperCase(), 860);
  ctx.fillText(gameTitle, CARD_SIZE / 2, y + cfg.size / 2 + 1);
  y += cfg.step;

  if (cfg.sub) {
    ctx.font = cfg.subFont;
    ctx.fillStyle = palette.textSecondary;
    ctx.fillText(fitText(ctx, String(cfg.sub), cfg.subMaxW ?? 820), CARD_SIZE / 2, y + cfg.subY);
    y += cfg.subStep;
  }
  ctx.restore();
  return y;
}

function drawVsMedallion(ctx, palette, centerX, centerY) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(centerX, centerY, 34, 0, Math.PI * 2);
  ctx.fillStyle = palette.cardBg;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = palette.cardBorder;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 24px ${FONT_MONO}`;
  ctx.fillStyle = palette.textPrimary;
  ctx.fillText('VS', centerX, centerY + 1);
  ctx.restore();
}

function drawComparisonCards(ctx, palette, cfg) {
  const cardGap = 36;
  const cardW = 426;
  const { y, h, cards, pill } = cfg;
  const startX = (CARD_SIZE - (cardW * 2 + cardGap)) / 2;

  cards.forEach((card, i) => {
    const x = startX + i * (cardW + cardGap);
    const cx = x + cardW / 2;

    ctx.save();
    drawBox(
      ctx,
      x,
      y,
      cardW,
      h,
      28,
      card.win ? card.fill : palette.panelBg,
      card.win ? card.border : palette.panelBorder,
      card.win ? 4 : 2
    );

    drawPill(ctx, {
      ...pill,
      text: card.tag,
      centerX: cx,
      y: y + pill.y,
      fill: card.win ? card.fill : palette.cardBg,
      stroke: card.win ? card.border : palette.panelBorder,
      color: card.win ? card.color : palette.textMuted,
    });

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.font = `800 ${cfg.nameSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.textPrimary;
    ctx.fillText(fitText(ctx, card.name.toUpperCase(), cardW - 44), cx, y + cfg.nameY);

    ctx.font = `800 ${card.scoreSize}px ${FONT_MONO}`;
    ctx.fillStyle = card.win ? card.color : palette.textPrimary;
    ctx.fillText(fitText(ctx, card.score, cardW - 40), cx, y + cfg.scoreY);

    const lines = card.lines || [];
    if (lines.length > 0) {
      const statsTop = y + cfg.statsY;
      const lineStep = Math.min(36, Math.max(28, Math.floor((h - 256) / lines.length)));
      ctx.font = cfg.statsFont;
      lines.forEach((line, idx) => {
        ctx.fillStyle = idx === 0 ? palette.textSecondary : palette.textMuted;
        ctx.fillText(fitText(ctx, line, cardW - 44), cx, statsTop + idx * lineStep);
      });
    }
    ctx.restore();
  });

  drawVsMedallion(ctx, palette, CARD_SIZE / 2, y + h / 2);
}

function getLeaderboardMedalColors(isLight) {
  return {
    1: {
      bg: isLight ? 'rgba(245, 158, 11, 0.18)' : 'rgba(245, 158, 11, 0.22)',
      border: '#f59e0b',
      text: isLight ? '#b45309' : '#fcd34d',
    },
    2: {
      bg: isLight ? 'rgba(100, 116, 139, 0.16)' : 'rgba(148, 163, 184, 0.2)',
      border: '#94a3b8',
      text: isLight ? '#334155' : '#e2e8f0',
    },
    3: {
      bg: isLight ? 'rgba(217, 119, 6, 0.16)' : 'rgba(217, 119, 6, 0.22)',
      border: '#d97706',
      text: isLight ? '#92400e' : '#fdba74',
    },
  };
}

function drawMetricStrip(ctx, palette, y, metrics, opts = {}) {
  const stripX = 96;
  const stripW = CARD_SIZE - 192;
  const metricGap = 18;
  const metricH = 82;
  const metricW = Math.floor((stripW - metricGap * 2) / 3);
  const { valueSize = 30, valuePad = 22 } = opts;

  metrics.forEach((m, i) => {
    const mx = stripX + i * (metricW + metricGap);
    ctx.save();
    drawBox(
      ctx,
      mx,
      y,
      metricW,
      metricH,
      18,
      m.accent ? palette.accentBg : palette.panelBg,
      m.accent ? palette.accent : palette.panelBorder,
      m.accent ? 2.5 : 2
    );

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 ${valueSize}px ${FONT_MONO}`;
    ctx.fillStyle = m.accent ? palette.accent : palette.textPrimary;
    ctx.fillText(fitText(ctx, m.val, metricW - valuePad), mx + metricW / 2, y + 32);

    ctx.font = `700 15px ${FONT_MONO}`;
    ctx.fillStyle = palette.textMuted;
    ctx.fillText(fitText(ctx, m.lbl, metricW - 20), mx + metricW / 2, y + 62);
    ctx.restore();
  });

  return y + metricH + 22;
}

function drawLeaderboardRow(ctx, palette, layout, rowSpec) {
  const { x, w, y, lang, medalColors } = layout;
  const { rank, name, isMe, isHost, renderRight } = rowSpec;
  const rowH = 64;

  ctx.save();
  drawBox(
    ctx,
    x,
    y,
    w,
    rowH,
    18,
    isMe ? palette.accentBg : palette.panelBg,
    isMe ? palette.accent : palette.panelBorder,
    isMe ? 3 : 2
  );

  const rankStr = `#${rank}`;
  const medal = medalColors[rank] || {
    bg: palette.cardBg,
    border: palette.panelBorder,
    text: palette.textSecondary,
  };
  const rankPillW = rankStr.length > 3 ? 90 : rankStr.length > 2 ? 78 : 66;
  drawPill(ctx, {
    text: rankStr,
    font: `800 22px ${FONT_MONO}`,
    x: x + 14,
    y: y + 12,
    w: rankPillW,
    h: 40,
    r: 12,
    fill: medal.bg,
    stroke: medal.border,
    color: medal.text,
  });

  const rightBoundaryX = renderRight(ctx, x, y, w);

  const nameX = x + 26 + rankPillW;
  const badgeLabel = isMe
    ? _scPick({ en: 'YOU', es: 'TÚ', pt: 'VOCÊ' }, lang)
    : isHost
      ? _scPick({ en: 'HOST', es: 'ANFITRIÓN', pt: 'ANFITRIÃO' }, lang)
      : '';
  const badgeReserve = badgeLabel ? (badgeLabel.length > 4 ? 124 : 78) : 0;
  const maxNameW = Math.max(120, rightBoundaryX - nameX - badgeReserve);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = `800 28px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.textPrimary;
  const fittedName = fitText(ctx, name, maxNameW);
  ctx.fillText(fittedName, nameX, y + 33);

  if (badgeLabel) {
    const measuredNameW =
      typeof ctx.measureText === 'function'
        ? Math.min(maxNameW, Math.ceil(ctx.measureText(fittedName).width))
        : Math.min(maxNameW, fittedName.length * 14);
    drawPill(ctx, {
      text: badgeLabel,
      font: `800 15px ${FONT_MONO}`,
      minW: 54,
      padX: 22,
      fallbackW: 68,
      x: nameX + measuredNameW + 12,
      y: y + 18,
      h: 28,
      fill: isMe ? palette.accent : palette.cardBg,
      stroke: isMe ? '' : palette.panelBorder,
      lw: 1.5,
      color: isMe ? palette.accentText : palette.textSecondary,
    });
  }

  ctx.restore();
}

function drawLeaderboardSection(ctx, palette, y, topRows, pinnedRow, renderRow) {
  const rowGap = 10;
  const rowH = 64;
  topRows.forEach((row, idx) => {
    renderRow(row, y + idx * (rowH + rowGap));
  });
  let nextY = y + topRows.length * (rowH + rowGap);

  if (pinnedRow) {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 20px ${FONT_MONO}`;
    ctx.fillStyle = palette.textMuted;
    ctx.fillText('•  •  •', CARD_SIZE / 2, nextY + 8);
    ctx.restore();
    nextY += 22;
    renderRow(pinnedRow, nextY);
    nextY += rowH;
  }

  return nextY;
}

export function renderGameScorecardCanvas(data, canvasFactory) {
  const { opts, lang, palette, canvas, ctx } = initScorecardCanvas(data, canvasFactory);

  drawPitchBackground(ctx, palette);

  const puzzleNum = Number(opts.puzzleNum);
  const puzzleTag =
    Number.isInteger(puzzleNum) && puzzleNum > 0
      ? `#${puzzleNum}`
      : opts.dateStr || _scPick({ en: 'DAILY', es: 'DIARIO', pt: 'DIÁRIO' }, lang);
  drawBrandHeader(ctx, palette, puzzleTag);

  let cursorY = 192;

  // Optional League Pack badge
  if (opts.leagueName) {
    cursorY = drawLeaguePill(ctx, palette, opts.leagueName, cursorY, {
      height: 40,
      textOffsetY: 21,
      advanceY: 56,
    });
  }

  // Game Title + Optional Subtitle
  cursorY = drawScorecardHeader(ctx, palette, {
    gameName: opts.gameName,
    lang,
    y: cursorY,
    size: 66,
    step: 76,
    sub: opts.subtitle,
    subFont: `600 28px ${FONT_BODY}`,
    subMaxW: 840,
    subY: 14,
    subStep: 46,
  });

  // Outcome Pill
  const outcome = opts.outcome || (opts.won ? 'win' : opts.isPartial ? 'partial' : 'loss');
  const outcomeLabel =
    outcome === 'win'
      ? _scPick({ en: 'VICTORY!', es: '¡VICTORIA!', pt: 'VITÓRIA!' }, lang)
      : outcome === 'partial'
        ? _scPick({ en: 'SOLID EFFORT!', es: '¡GRAN ESFUERZO!', pt: 'BOM ESFORÇO!' }, lang)
        : _scPick({ en: 'GAME OVER', es: 'FIN DEL JUEGO', pt: 'FIM DE JOGO' }, lang);
  const outcomeColor =
    outcome === 'win'
      ? palette.tileWin
      : outcome === 'partial'
        ? palette.tilePartial
        : palette.tileLoss;

  const outcomeTextColor =
    outcome === 'win'
      ? palette.pillTextWin
      : outcome === 'partial'
        ? palette.pillTextPartial
        : palette.pillTextLoss;

  drawPill(ctx, {
    text: outcomeLabel,
    font: `800 24px ${FONT_MONO}`,
    padX: 56,
    minW: 220,
    fallbackW: 260,
    y: cursorY + 6,
    h: 46,
    fill: outcomeColor,
    color: outcomeTextColor,
  });
  cursorY += 78;

  // Central Emoji Tile Grid Panel
  const rows = parseEmojiGridRows(opts.emojiGrid);
  const parsedRarity = parseFiniteNumber(opts.rarityScore);
  const hasRarity = parsedRarity !== null;
  const rarestPickLine = formatRarestPickLine(opts.rarestPick, lang);
  const hasRarestPick = Boolean(rarestPickLine);
  const gridPanelHeight =
    hasRarity && hasRarestPick
      ? opts.leagueName
        ? 186
        : 208
      : hasRarity || hasRarestPick
        ? 228
        : 292;
  const gridPanelY = cursorY;

  ctx.save();
  drawBox(
    ctx,
    96,
    gridPanelY,
    CARD_SIZE - 192,
    gridPanelHeight,
    26,
    palette.panelBg,
    palette.panelBorder
  );
  ctx.restore();

  if (rows.length > 0) {
    const maxCols = Math.max(...rows.map((r) => r.length));
    const innerW = CARD_SIZE - 260;
    const innerH = gridPanelHeight - 44;
    const gapX = maxCols > 8 ? 12 : 16;
    const gapY = rows.length > 6 ? 4 : rows.length > 4 ? 8 : gapX;
    const maxTileByW = Math.floor((innerW - gapX * (maxCols - 1)) / maxCols);
    const maxTileByH = Math.floor((innerH - gapY * (rows.length - 1)) / rows.length);
    const tileSize = Math.max(14, Math.min(82, maxTileByW, maxTileByH));
    const totalH = rows.length * tileSize + (rows.length - 1) * gapY;
    const startY = gridPanelY + Math.round((gridPanelHeight - totalH) / 2);

    rows.forEach((row, rIdx) => {
      const rowW = row.length * tileSize + (row.length - 1) * gapX;
      const startX = Math.round((CARD_SIZE - rowW) / 2);
      const y = startY + rIdx * (tileSize + gapY);
      row.forEach((kind, cIdx) => {
        drawTile(ctx, startX + cIdx * (tileSize + gapX), y, tileSize, kind, palette);
      });
    });
  }

  cursorY = gridPanelY + gridPanelHeight + 24;

  // Optional Rarity Badge (with live indicator & rarest pick) for open-answer modes
  if (hasRarity || hasRarestPick) {
    const roundedRarity = hasRarity ? Math.round(parsedRarity) : null;
    const rarityLabel = _scPick({ en: 'RARITY SCORE', es: 'RAREZA', pt: 'RARIDADE' }, lang);
    const tierSuffix = opts.rarityTier ? ` · ${String(opts.rarityTier).toUpperCase()}` : '';
    const sampleCount = parseFiniteNumber(opts.liveSampleCount);
    const liveSuffix = opts.isLiveRarity
      ? ` · ${_scPick({ en: 'LIVE', es: 'EN VIVO', pt: 'AO VIVO' }, lang)}${sampleCount !== null && sampleCount > 0 ? ` (${Math.round(sampleCount)})` : ''}`
      : '';
    const rarityText = hasRarity
      ? `${rarityLabel}: ${roundedRarity}${tierSuffix}${liveSuffix}`
      : '';

    if (hasRarity && hasRarestPick) {
      const boxH = 84;
      ctx.save();
      drawBox(
        ctx,
        96,
        cursorY,
        CARD_SIZE - 192,
        boxH,
        18,
        palette.rarityBg,
        palette.rarityBorder,
        2
      );
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 22px ${FONT_MONO}`;
      ctx.fillStyle = palette.rarityText;
      ctx.fillText(fitText(ctx, rarityText, CARD_SIZE - 230), CARD_SIZE / 2, cursorY + 28);
      ctx.font = `600 19px ${FONT_BODY}`;
      ctx.fillStyle = palette.textSecondary;
      ctx.fillText(fitText(ctx, rarestPickLine, CARD_SIZE - 230), CARD_SIZE / 2, cursorY + 58);
      ctx.restore();
      cursorY += boxH + 18;
    } else {
      drawPill(ctx, {
        text: hasRarity ? rarityText : rarestPickLine,
        maxTextW: CARD_SIZE - 230,
        font: hasRarity ? `700 24px ${FONT_MONO}` : `600 21px ${FONT_BODY}`,
        x: 96,
        y: cursorY,
        w: CARD_SIZE - 192,
        h: 60,
        r: 18,
        fill: palette.rarityBg,
        stroke: palette.rarityBorder,
        color: palette.rarityText,
      });
      cursorY += 80;
    }
  }

  // Stats Row (Score/Clues/Result, optional Lives, optional Time, optional Streak)
  const score = opts.score ?? 0;
  const maxScore = opts.maxScore ?? 10;
  const lives = opts.lives ?? 0;
  const streak = Number(opts.streak) || 0;
  const timeStr = formatTimeSec(opts.solveTimeSec);
  const hasLives = typeof opts.hasLives === 'boolean' ? opts.hasLives : opts.gameId !== 'teammates';
  const lowerIsBetter =
    typeof opts.lowerIsBetter === 'boolean' ? opts.lowerIsBetter : opts.gameId === 'club_connect';
  const primaryStat = lowerIsBetter
    ? outcome === 'loss'
      ? {
          label: _scPick({ en: 'RESULT', es: 'RESULTADO', pt: 'RESULTADO' }, lang),
          value: _scPick({ en: 'MISSED', es: 'FALLADO', pt: 'PERDIDO' }, lang),
          color: palette.statusLossText,
        }
      : {
          label: _scPick({ en: 'CLUES', es: 'PISTAS', pt: 'DICAS' }, lang),
          value: `${score}/${maxScore}`,
          color: palette.accent,
        }
    : {
        label: _scPick({ en: 'SCORE', es: 'PUNTOS', pt: 'PONTOS' }, lang),
        value: `${score}/${maxScore}`,
        color: palette.accent,
      };
  const stats = [primaryStat];
  if (hasLives) {
    stats.push({
      label: _scPick({ en: 'LIVES', es: 'VIDAS', pt: 'VIDAS' }, lang),
      value: `${lives}`,
      color: palette.textPrimary,
    });
  }
  if (timeStr) {
    stats.push({
      label: _scPick({ en: 'TIME', es: 'TIEMPO', pt: 'TEMPO' }, lang),
      value: timeStr,
      color: palette.textPrimary,
    });
  }
  if (streak > 0) {
    stats.push({
      label: _scPick({ en: 'STREAK', es: 'RACHA', pt: 'SEQUÊNCIA' }, lang),
      value: `${streak}`,
      color: palette.streakText,
    });
  }

  const statsY = Math.min(cursorY, CARD_SIZE - 266);
  const statsH = 104;
  ctx.save();
  drawBox(ctx, 96, statsY, CARD_SIZE - 192, statsH, 22, palette.panelBg, palette.panelBorder);

  const colW = (CARD_SIZE - 192) / stats.length;
  const statValFont = stats.length >= 4 ? `800 38px ${FONT_DISPLAY}` : `800 44px ${FONT_DISPLAY}`;
  stats.forEach((stat, idx) => {
    const cx = 96 + colW * idx + colW / 2;
    if (idx > 0) {
      ctx.strokeStyle = palette.panelBorder;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(96 + colW * idx, statsY + 20);
      ctx.lineTo(96 + colW * idx, statsY + statsH - 20);
      ctx.stroke();
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = statValFont;
    ctx.fillStyle = stat.color;
    ctx.fillText(fitText(ctx, stat.value, colW - 20), cx, statsY + 42);

    ctx.font = `700 17px ${FONT_MONO}`;
    ctx.fillStyle = palette.textMuted;
    ctx.fillText(fitText(ctx, stat.label, colW - 18), cx, statsY + 80);
  });
  ctx.restore();

  const challengePrompt = _scPick(
    {
      en: 'Can you beat my score?',
      es: '¿Puedes superar mi puntuación?',
      pt: 'Consegue superar minha pontuação?',
    },
    lang
  );
  drawFooter(ctx, palette, challengePrompt, lang);

  return canvas;
}

export function renderDailyScorecardCanvas(data, canvasFactory) {
  const { opts, lang, palette, canvas, ctx } = initScorecardCanvas(data, canvasFactory);

  drawPitchBackground(ctx, palette);
  drawBrandHeader(ctx, palette, opts.dateStr || new Date().toISOString().slice(0, 10));

  // Title
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 58px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.textPrimary;
  ctx.fillText(
    fitText(
      ctx,
      _scPick({ en: 'DAILY SCORECARD', es: 'RESUMEN DIARIO', pt: 'RESUMO DIÁRIO' }, lang),
      860
    ),
    CARD_SIZE / 2,
    212
  );

  const activeCount = getActiveDailyGameCount() || DEFAULT_DAILY_GAME_COUNT;
  const games = Array.isArray(opts.games) ? opts.games : [];
  const total = opts.total || games.length || activeCount;
  const completed =
    typeof opts.completed === 'number'
      ? opts.completed
      : games.filter((g) => ['won', 'partial', 'loss'].includes(g?.status)).length;
  const arcadeStreak = Number(opts.arcadeStreak) || 0;

  // Completion + Streak pills
  const compText = _scPick(
    {
      en: `${completed}/${total} COMPLETED`,
      es: `${completed}/${total} COMPLETADOS`,
      pt: `${completed}/${total} CONCLUÍDOS`,
    },
    lang
  );
  const streakText =
    arcadeStreak > 0
      ? arcadeStreak === 1
        ? _scPick({ en: '1-DAY STREAK', es: 'RACHA DE 1 DÍA', pt: 'SEQUÊNCIA DE 1 DIA' }, lang)
        : _scPick(
            {
              en: `${arcadeStreak}-DAY STREAK`,
              es: `RACHA DE ${arcadeStreak} DÍAS`,
              pt: `SEQUÊNCIA DE ${arcadeStreak} DIAS`,
            },
            lang
          )
      : '';

  ctx.font = `700 22px ${FONT_MONO}`;
  const compW =
    typeof ctx.measureText === 'function'
      ? Math.max(220, Math.ceil(ctx.measureText(compText).width) + 48)
      : 260;
  const streakW = streakText
    ? typeof ctx.measureText === 'function'
      ? Math.max(200, Math.ceil(ctx.measureText(streakText).width) + 48)
      : 240
    : 0;
  const gapPill = streakText ? 18 : 0;
  const rowW = compW + streakW + gapPill;
  const startPillX = (CARD_SIZE - rowW) / 2;

  drawPill(ctx, {
    text: compText,
    font: `700 22px ${FONT_MONO}`,
    x: startPillX,
    y: 256,
    w: compW,
    h: 48,
    fill: palette.accentBg,
    stroke: palette.accent,
    color: palette.accent,
  });

  if (streakText) {
    const sx = startPillX + compW + gapPill;
    drawPill(ctx, {
      text: streakText,
      font: `700 22px ${FONT_MONO}`,
      x: sx,
      y: 256,
      w: streakW,
      h: 48,
      fill: palette.streakBg,
      stroke: palette.streakText,
      color: palette.streakText,
    });
  }
  ctx.restore();

  // Dynamic Grid of Daily Game Tiles inside [gridY, CARD_SIZE - 146 - 22]
  const tileCount = games.length;
  const cols = tileCount > 15 ? 4 : 3;
  const rows = Math.max(1, Math.ceil(tileCount / cols));
  const tileGapX = cols >= 4 ? 16 : 20;
  const tileGapY = rows <= 4 ? 20 : rows === 5 ? 14 : 10;
  const gridX = 96;
  const gridY = 336;
  const gridW = CARD_SIZE - 192;
  const availH = CARD_SIZE - 146 - 22 - gridY;
  const tileW = Math.floor((gridW - tileGapX * (cols - 1)) / cols);
  const tileH = Math.min(126, Math.max(72, Math.floor((availH - tileGapY * (rows - 1)) / rows)));
  const isCompactTile = tileH < 112;
  const barPadY = Math.max(12, Math.round(tileH * 0.143));
  const badgeRadius = isCompactTile ? 13 : 15;
  const badgeCenterYOffset = Math.round(tileH * 0.27);
  const titleSingleYOffset = Math.round(tileH * 0.365);
  const titleMultiCenterYOffset = Math.round(tileH * 0.373);
  const statusLabelYOffset = Math.round(tileH * 0.746);
  const statusFontSize = isCompactTile ? 15 : 16;

  const statusMeta = {
    won: {
      color: palette.tileWin,
      border: palette.tileWinBorder,
      markColor: palette.pillTextWin,
      labelColor: palette.statusWinText,
      label: _scPick({ en: 'SOLVED', es: 'RESUELTO', pt: 'RESOLVIDO' }, lang),
      mark: '✓',
    },
    partial: {
      color: palette.tilePartial,
      border: palette.tilePartialBorder,
      markColor: palette.pillTextPartial,
      labelColor: palette.statusPartialText,
      label: _scPick({ en: 'PARTIAL', es: 'PARCIAL', pt: 'PARCIAL' }, lang),
      mark: '⚡',
    },
    loss: {
      color: palette.tileLoss,
      border: palette.tileLossBorder,
      markColor: palette.pillTextLoss,
      labelColor: palette.statusLossText,
      label: _scPick({ en: 'MISSED', es: 'FALLADO', pt: 'PERDIDO' }, lang),
      mark: '✕',
    },
    unplayed: {
      color: palette.tileEmpty,
      border: palette.tileEmptyBorder,
      markColor: palette.textPrimary,
      labelColor: palette.textMuted,
      label: _scPick({ en: 'UNPLAYED', es: 'PENDIENTE', pt: 'PENDENTE' }, lang),
      mark: '—',
    },
  };

  games.forEach((game, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const itemsInRow = row === rows - 1 ? tileCount - row * cols : cols;
    const rowW = itemsInRow * tileW + Math.max(0, itemsInRow - 1) * tileGapX;
    const rowStartX =
      rows > 1 && itemsInRow < cols ? gridX + Math.round((gridW - rowW) / 2) : gridX;
    const x = rowStartX + col * (tileW + tileGapX);
    const y = gridY + row * (tileH + tileGapY);
    const status = statusMeta[game?.status] ? game.status : 'unplayed';
    const meta = statusMeta[status];

    ctx.save();
    drawBox(
      ctx,
      x,
      y,
      tileW,
      tileH,
      isCompactTile ? 18 : 20,
      palette.panelBg,
      status === 'unplayed' ? palette.panelBorder : meta.border,
      2.5
    );

    // Left colored status bar
    drawBox(ctx, x + 14, y + barPadY, 12, tileH - barPadY * 2, 6, meta.color);

    // Status badge circle
    ctx.beginPath();
    ctx.arc(x + tileW - 30, y + badgeCenterYOffset, badgeRadius, 0, Math.PI * 2);
    ctx.fillStyle = meta.color;
    ctx.fill();
    ctx.font = `800 ${isCompactTile ? 16 : 18}px ${FONT_BODY}`;
    ctx.fillStyle = meta.markColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(meta.mark, x + tileW - 30, y + badgeCenterYOffset + 1);

    // Game Title (adaptive single-line or balanced two-line wrap inside available width budget)
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const titleLayout = layoutTileTitle(ctx, game?.title || game?.id || '', tileW - 92, FONT_BODY);
    const titleFontSize = isCompactTile
      ? Math.min(titleLayout.fontSize, titleLayout.lines.length > 1 ? 18 : 21)
      : titleLayout.fontSize;
    const titleLineHeight = isCompactTile
      ? Math.min(titleLayout.lineHeight, Math.round(titleFontSize * 1.15))
      : titleLayout.lineHeight;
    ctx.font = `700 ${titleFontSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.textPrimary;
    if (titleLayout.lines.length === 1) {
      ctx.fillText(titleLayout.lines[0], x + 40, y + titleSingleYOffset);
    } else if (titleLayout.lines.length > 1) {
      const firstLineY = Math.round(y + titleMultiCenterYOffset - titleLineHeight / 2);
      ctx.fillText(titleLayout.lines[0], x + 40, firstLineY);
      ctx.fillText(titleLayout.lines[1], x + 40, firstLineY + titleLineHeight);
    }

    // Status Label
    ctx.font = `700 ${statusFontSize}px ${FONT_MONO}`;
    ctx.fillStyle = meta.labelColor;
    ctx.fillText(meta.label, x + 40, y + statusLabelYOffset);
    ctx.restore();
  });

  const footerCount = total || activeCount;
  drawFooter(
    ctx,
    palette,
    _scPick(
      {
        en: `${footerCount} daily football trivia games`,
        es: `${footerCount} juegos diarios de fútbol`,
        pt: `${footerCount} jogos diários de futebol`,
      },
      lang
    ),
    lang
  );

  return canvas;
}

function canvasToPngBlob(canvas) {
  return new Promise((resolve, reject) => {
    if (!canvas || typeof canvas.toBlob !== 'function') {
      reject(new Error('Canvas toBlob is not supported'));
      return;
    }
    try {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Canvas toBlob returned empty result'));
      }, 'image/png');
    } catch (err) {
      reject(err);
    }
  });
}

function triggerBlobDownload(blob, filename) {
  if (
    typeof document === 'undefined' ||
    typeof document.createElement !== 'function' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return false;
  }
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  if (link.style) link.style.display = 'none';
  document.body?.appendChild?.(link);
  link.click?.();
  if (typeof link.remove === 'function') {
    link.remove();
  } else {
    document.body?.removeChild?.(link);
  }
  if (typeof URL.revokeObjectURL === 'function') {
    setTimeout(() => {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch (_) {}
    }, 1000);
  }
  return true;
}

export async function exportScorecardBlob(blob, opts) {
  const cfg = opts || {};
  const filename = cfg.filename || 'playmaker-scorecard.png';
  const title = cfg.title || 'Playmaker';
  const text = cfg.text || '';

  const nav = cfg.navigatorObj || (typeof navigator !== 'undefined' ? navigator : null);
  const win = cfg.windowObj || (typeof window !== 'undefined' ? window : null);
  const FileCtor = cfg.FileCtor || (typeof File !== 'undefined' ? File : null);

  if (
    nav &&
    typeof nav.share === 'function' &&
    typeof nav.canShare === 'function' &&
    typeof FileCtor === 'function' &&
    isMobileOrTouchDevice(nav, win)
  ) {
    let file = null;
    try {
      file = new FileCtor([blob], filename, { type: 'image/png' });
    } catch (_) {}
    if (file) {
      let canShareFiles = false;
      try {
        canShareFiles = Boolean(nav.canShare({ files: [file] }));
      } catch (_) {}
      if (canShareFiles) {
        try {
          await nav.share({ files: [file], title, text });
          return { method: 'web_share_image', filename, blob };
        } catch (err) {
          if (err?.name === 'AbortError') {
            return { method: 'cancelled', filename, blob };
          }
        }
      }
    }
  }

  const downloaded =
    typeof cfg.downloadImpl === 'function'
      ? Boolean(cfg.downloadImpl(blob, filename))
      : triggerBlobDownload(blob, filename);
  return { method: 'image_download', downloaded, filename, blob };
}

function cleanName(raw, fallback) {
  const cleaned = String(raw == null ? '' : raw)
    .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '')
    .replace(/<[^>]*>/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[<>"'`\u0000-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 16)
    .trim();
  return cleaned || fallback;
}

function formatTimeSec(sec) {
  const s = Math.round(Number(sec));
  return Number.isFinite(s) && s > 0
    ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
    : '';
}

function cleanChallengeCode(raw) {
  return String(raw == null ? '' : raw)
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 16)
    .toUpperCase();
}

export function resolveScorecardPuzzleLabel({
  puzzleLabel = '',
  puzzleNum,
  leagueName = '',
  lang,
  isEs = false,
} = {}) {
  const resolvedLang = _scNormLang(lang, isEs);
  const cleanLeague = String(leagueName || '').trim();
  let customLabel = String(puzzleLabel || '').trim();
  if (customLabel && cleanLeague) {
    const escapedLeague = cleanLeague.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const stripped = customLabel
      .replace(new RegExp(`^${escapedLeague}\\s*[·•|\\-–—:]\\s*`, 'i'), '')
      .trim();
    if (stripped) {
      customLabel = stripped;
    } else if (customLabel.toLowerCase() === cleanLeague.toLowerCase()) {
      customLabel = '';
    }
  }
  if (customLabel) return customLabel;

  const num = Number(puzzleNum);
  const hasValidNum = Number.isInteger(num) && num > 0;
  const hasLeague = Boolean(cleanLeague);

  if (hasLeague) {
    if (hasValidNum) {
      return _scPick(
        { en: `Puzzle #${num}`, es: `Reto #${num}`, pt: `Desafio #${num}` },
        resolvedLang
      );
    }
    return _scPick(
      { en: 'Pack Puzzle', es: 'Reto del Pack', pt: 'Desafio do Pacote' },
      resolvedLang
    );
  }

  if (hasValidNum) {
    return _scPick(
      { en: `Daily Puzzle #${num}`, es: `Reto Diario #${num}`, pt: `Desafio Diário #${num}` },
      resolvedLang
    );
  }
  return _scPick({ en: 'Daily Puzzle', es: 'Reto Diario', pt: 'Desafio Diário' }, resolvedLang);
}
export function renderPassAndPlayScorecardCanvas(data, canvasFactory) {
  const { opts, lang, palette, canvas, ctx } = initScorecardCanvas(data, canvasFactory);

  const p1Raw = opts.p1 || {};
  const p2Raw = opts.p2 || {};
  const p1 = {
    name: cleanName(
      p1Raw.name,
      _scPick({ en: 'Player 1', es: 'Jugador 1', pt: 'Jogador 1' }, lang)
    ),
    score: Number(p1Raw.score) || 0,
    lives: Number(p1Raw.lives) || 0,
    maxLives: Number(p1Raw.maxLives) || Number(opts.livesPerPlayer) || 5,
  };
  const p2 = {
    name: cleanName(
      p2Raw.name,
      _scPick({ en: 'Player 2', es: 'Jugador 2', pt: 'Jogador 2' }, lang)
    ),
    score: Number(p2Raw.score) || 0,
    lives: Number(p2Raw.lives) || 0,
    maxLives: Number(p2Raw.maxLives) || Number(opts.livesPerPlayer) || 5,
  };
  const isDraw = typeof opts.isDraw === 'boolean' ? opts.isDraw : p1.score === p2.score;
  const winnerIndex =
    typeof opts.winnerIndex === 'number'
      ? opts.winnerIndex
      : isDraw
        ? -1
        : p1.score > p2.score
          ? 0
          : 1;

  const isLight = palette.theme === 'light';
  const p1Accent = isLight ? '#7e22ce' : '#b76dff';
  const p1Text = isLight ? '#6b21a8' : '#ddb7ff';
  const p1Fill = isLight ? 'rgba(147, 51, 234, 0.1)' : 'rgba(183, 109, 255, 0.16)';
  const p2Accent = isLight ? '#047857' : '#4edea3';
  const p2Text = isLight ? '#065f46' : '#4edea3';
  const p2Fill = isLight ? 'rgba(16, 185, 129, 0.1)' : 'rgba(78, 222, 163, 0.14)';
  const drawAccent = isLight ? '#b45309' : '#f59e0b';
  const drawFill = isLight ? 'rgba(245, 158, 11, 0.14)' : 'rgba(245, 158, 11, 0.18)';

  drawPitchBackground(ctx, palette);
  drawBrandHeader(
    ctx,
    palette,
    _scPick({ en: '2P PASS & PLAY', es: '2J PASAR Y JUGAR', pt: '2J PASSA E JOGA' }, lang)
  );

  let cursorY = 188;

  if (String(opts.leagueName || '').trim()) {
    cursorY = drawLeaguePill(ctx, palette, opts.leagueName, cursorY, {
      height: 40,
      textOffsetY: 21,
      advanceY: 54,
    });
  }

  // Game Title + Puzzle Label (+ optional Shot Clock metadata)
  const shotClockSeconds = Number(opts.shotClockSeconds) || 0;
  const puzzleSub = formatPuzzleLabel(opts, lang);
  const shotClockLabel =
    shotClockSeconds > 0
      ? _scPick(
          {
            en: `Shot Clock ${shotClockSeconds}s`,
            es: `Reloj ${shotClockSeconds}s`,
            pt: `Relógio ${shotClockSeconds}s`,
          },
          lang
        )
      : '';
  const headerSub = shotClockLabel ? `${puzzleSub} · ${shotClockLabel}` : puzzleSub;
  cursorY = drawScorecardHeader(ctx, palette, {
    gameName: opts.gameName,
    lang,
    y: cursorY,
    size: 62,
    step: 72,
    sub: headerSub,
    subFont: `700 24px ${FONT_MONO}`,
    subY: 14,
    subStep: 52,
  });

  // Winner / Draw Banner
  const winnerName = winnerIndex === 0 ? p1.name : winnerIndex === 1 ? p2.name : '';
  const bannerText = isDraw
    ? _scPick({ en: "IT'S A DRAW!", es: '¡EMPATE!', pt: 'EMPATE!' }, lang)
    : _scPick(
        {
          en: `${winnerName.toUpperCase()} WINS!`,
          es: `¡GANA ${winnerName.toUpperCase()}!`,
          pt: `${winnerName.toUpperCase()} VENCEU!`,
        },
        lang
      );
  const bannerAccent = isDraw ? drawAccent : winnerIndex === 0 ? p1Accent : p2Accent;
  const bannerFill = isDraw ? drawFill : winnerIndex === 0 ? p1Fill : p2Fill;

  drawPill(ctx, {
    text: bannerText,
    maxTextW: 760,
    font: `800 32px ${FONT_DISPLAY}`,
    padX: 72,
    minW: 360,
    maxW: 820,
    fallbackW: 480,
    y: cursorY,
    h: 64,
    fill: bannerFill,
    stroke: bannerAccent,
    lw: 3,
    color: isDraw ? drawAccent : winnerIndex === 0 ? p1Text : p2Text,
  });
  cursorY += 76;

  const tiebreaker = !isDraw ? String(opts.tiebreaker || 'none') : 'none';
  const tiebreakerLabel =
    tiebreaker === 'lives'
      ? _scPick(
          {
            en: 'TIE-BREAKER: MORE LIVES LEFT',
            es: 'DESEMPATE: MÁS VIDAS RESTANTES',
            pt: 'DESEMPATE: MAIS VIDAS RESTANTES',
          },
          lang
        )
      : tiebreaker === 'hints'
        ? _scPick(
            {
              en: 'TIE-BREAKER: FEWER HINTS USED',
              es: 'DESEMPATE: MENOS PISTAS USADAS',
              pt: 'DESEMPATE: MENOS DICAS USADAS',
            },
            lang
          )
        : '';
  if (tiebreakerLabel) {
    ctx.save();
    ctx.font = `700 20px ${FONT_MONO}`;
    ctx.fillStyle = drawAccent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fitText(ctx, tiebreakerLabel, 820), CARD_SIZE / 2, cursorY + 10);
    ctx.restore();
    cursorY += 32;
  } else {
    cursorY += 16;
  }

  // Head-to-Head Player Cards
  const cardH = 310;
  const pnpCards = [
    { data: p1, idx: 0, border: p1Accent, color: p1Text, fill: p1Fill, fallbackTag: 'P1' },
    { data: p2, idx: 1, border: p2Accent, color: p2Text, fill: p2Fill, fallbackTag: 'P2' },
  ].map((entry) => {
    const win = !isDraw && winnerIndex === entry.idx;
    return {
      win,
      tag: win
        ? _scPick({ en: 'WINNER', es: 'GANADOR', pt: 'VENCEDOR' }, lang)
        : isDraw
          ? _scPick({ en: 'DRAW', es: 'EMPATE', pt: 'EMPATE' }, lang)
          : entry.fallbackTag,
      name: entry.data.name,
      score: String(entry.data.score),
      scoreSize: 92,
      lines: [
        _scPick(
          {
            en: `Lives: ${entry.data.lives}/${entry.data.maxLives}`,
            es: `Vidas: ${entry.data.lives}/${entry.data.maxLives}`,
            pt: `Vidas: ${entry.data.lives}/${entry.data.maxLives}`,
          },
          lang
        ),
      ],
      fill: entry.fill,
      border: entry.border,
      color: entry.color,
    };
  });

  drawComparisonCards(ctx, palette, {
    y: cursorY,
    h: cardH,
    cards: pnpCards,
    pill: {
      font: `700 20px ${FONT_MONO}`,
      minW: 116,
      padX: 38,
      fallbackW: 150,
      y: 26,
      h: 38,
    },
    nameSize: 34,
    nameY: 112,
    scoreY: 196,
    statsY: 270,
    statsFont: `700 22px ${FONT_MONO}`,
  });

  // Cumulative Series Tally Pill
  const series = opts.series && typeof opts.series === 'object' ? opts.series : null;
  const sP1 = Number(series?.p1Wins) || 0;
  const sP2 = Number(series?.p2Wins) || 0;
  const sDraws = Number(series?.draws) || 0;
  if (sP1 + sP2 + sDraws > 0) {
    const seriesY = cursorY + cardH + 26;
    const seriesPrefix = _scPick({ en: 'SERIES', es: 'SERIE', pt: 'SÉRIE' }, lang);
    const drawUnit = _scPick({ en: 'D', es: 'E', pt: 'E' }, lang);
    const seriesLabel = `${seriesPrefix}: ${p1.name.toUpperCase()} ${sP1} – ${sP2} ${p2.name.toUpperCase()}${sDraws > 0 ? ` · ${sDraws}${drawUnit}` : ''}`;
    drawPill(ctx, {
      text: seriesLabel,
      maxTextW: 780,
      font: `700 22px ${FONT_MONO}`,
      padX: 56,
      minW: 320,
      maxW: 860,
      fallbackW: 520,
      y: seriesY,
      h: 48,
      fill: palette.panelBg,
      stroke: palette.panelBorder,
      color: palette.textPrimary,
    });
  }

  drawFooter(
    ctx,
    palette,
    _scPick(
      {
        en: '2-Player Local Match · Pass & Play',
        es: 'Duelo Local 2 Jugadores · Pasar y Jugar',
        pt: 'Duelo Local 2 Jogadores · Passa e Joga',
      },
      lang
    ),
    lang
  );

  return canvas;
}

export function renderH2HScorecardCanvas(data, canvasFactory) {
  const { opts, lang, palette, canvas, ctx } = initScorecardCanvas(data, canvasFactory);

  const verdict = opts.verdict === 'win' || opts.verdict === 'loss' ? opts.verdict : 'tie';
  const tieBreaker =
    opts.tieBreaker === 'rarity' || opts.tieBreaker === 'time' ? opts.tieBreaker : '';
  const youRaw = opts.you || {};
  const chRaw = opts.challenger || {};

  const normalizeSide = (raw, fallbackName) => {
    const score = Number.isFinite(Number(raw.score)) ? Number(raw.score) : 0;
    const maxScore = Number.isFinite(Number(raw.maxScore)) ? Number(raw.maxScore) : 10;
    const scoreText =
      String(raw.scoreText || '').trim() || (maxScore > 0 ? `${score}/${maxScore}` : String(score));
    const normOutcome = String(raw.outcome || '')
      .trim()
      .toLowerCase();
    const isLoss = normOutcome === 'loss' || normOutcome === 'l';
    const showLives =
      !isLoss && raw.showLives !== false && raw.lives != null && Number.isFinite(Number(raw.lives));
    const rarityScore =
      raw.rarityScore != null && Number.isFinite(Number(raw.rarityScore))
        ? Math.round(Number(raw.rarityScore))
        : null;
    const solveTimeSec =
      raw.solveTimeSec != null &&
      Number.isFinite(Number(raw.solveTimeSec)) &&
      Number(raw.solveTimeSec) > 0
        ? Math.round(Number(raw.solveTimeSec))
        : null;
    return {
      name: cleanName(raw.name, fallbackName),
      hasCustomName: Boolean(cleanName(raw.name, '')),
      scoreText,
      lives: showLives ? Number(raw.lives) : null,
      showLives,
      rarityScore,
      solveTimeSec,
    };
  };

  const you = normalizeSide(youRaw, _scPick({ en: 'You', es: 'Tú', pt: 'Você' }, lang));
  const challenger = normalizeSide(
    chRaw,
    _scPick({ en: 'Friend', es: 'Amigo', pt: 'Amigo' }, lang)
  );

  const isLight = palette.theme === 'light';
  const winFill = isLight ? 'rgba(21, 128, 61, 0.12)' : 'rgba(34, 197, 94, 0.16)';
  const hcWinFill = isLight ? 'rgba(234, 88, 12, 0.14)' : 'rgba(249, 115, 22, 0.18)';
  const tieFill = isLight ? 'rgba(202, 138, 4, 0.14)' : 'rgba(250, 204, 21, 0.16)';
  const hcTieFill = isLight ? 'rgba(2, 132, 199, 0.14)' : 'rgba(56, 189, 248, 0.18)';
  const lossFill = isLight ? 'rgba(185, 28, 28, 0.12)' : 'rgba(239, 68, 68, 0.16)';

  const verdictStyle =
    verdict === 'win'
      ? {
          border: palette.tileWinBorder,
          fill: palette.highContrast ? hcWinFill : winFill,
        }
      : verdict === 'tie'
        ? {
            border: palette.tilePartialBorder,
            fill: palette.highContrast ? hcTieFill : tieFill,
          }
        : {
            border: palette.tileLossBorder,
            fill: lossFill,
          };

  drawPitchBackground(ctx, palette);
  drawBrandHeader(
    ctx,
    palette,
    _scPick({ en: 'FRIEND H2H', es: 'DUELO AMIGO', pt: 'DUELO AMIGO' }, lang)
  );

  let cursorY = 180;

  if (String(opts.leagueName || '').trim()) {
    cursorY = drawLeaguePill(ctx, palette, opts.leagueName, cursorY);
  }

  // Game Title + Puzzle Label
  cursorY = drawScorecardHeader(ctx, palette, {
    gameName: opts.gameName,
    lang,
    y: cursorY,
    size: 58,
    step: 66,
    sub: formatPuzzleLabel(opts, lang),
    subFont: `700 22px ${FONT_MONO}`,
    subY: 12,
    subStep: 42,
  });

  // Verdict Banner
  const chUpper = challenger.name.toUpperCase();
  const bannerText =
    verdict === 'tie'
      ? _scPick({ en: "IT'S A TIE!", es: '¡EMPATE!', pt: 'EMPATE!' }, lang)
      : verdict === 'win'
        ? challenger.hasCustomName
          ? _scPick(
              {
                en: `YOU BEAT ${chUpper}!`,
                es: `¡SUPERASTE A ${chUpper}!`,
                pt: `VOCÊ VENCEU ${chUpper}!`,
              },
              lang
            )
          : _scPick(
              {
                en: 'YOU WON THE CHALLENGE!',
                es: '¡GANASTE EL RETO!',
                pt: 'VOCÊ VENCEU O DESAFIO!',
              },
              lang
            )
        : challenger.hasCustomName
          ? _scPick(
              { en: `${chUpper} WINS!`, es: `¡GANA ${chUpper}!`, pt: `${chUpper} VENCEU!` },
              lang
            )
          : _scPick(
              { en: 'CHALLENGER WINS!', es: '¡TE SUPERARON!', pt: 'O DESAFIANTE VENCEU!' },
              lang
            );

  drawPill(ctx, {
    text: bannerText,
    maxTextW: 780,
    font: `800 32px ${FONT_DISPLAY}`,
    padX: 72,
    minW: 380,
    maxW: 840,
    fallbackW: 520,
    y: cursorY,
    h: 60,
    fill: verdictStyle.fill,
    stroke: verdictStyle.border,
    lw: 3,
    color: verdictStyle.border,
  });
  cursorY += 76;

  // Optional Tie-Breaker Pill
  if (tieBreaker && verdict !== 'tie') {
    const tbLabel =
      tieBreaker === 'rarity'
        ? verdict === 'win'
          ? _scPick(
              { en: 'WON ON RARITY', es: 'GANADO POR RAREZA', pt: 'VENCEU NA RARIDADE' },
              lang
            )
          : _scPick(
              { en: 'LOST ON RARITY', es: 'PERDIDO POR RAREZA', pt: 'PERDEU NA RARIDADE' },
              lang
            )
        : verdict === 'win'
          ? _scPick({ en: 'WON ON TIME', es: 'GANADO POR TIEMPO', pt: 'VENCEU NO TEMPO' }, lang)
          : _scPick({ en: 'LOST ON TIME', es: 'PERDIDO POR TIEMPO', pt: 'PERDEU NO TEMPO' }, lang);

    drawPill(ctx, {
      text: tbLabel,
      maxTextW: 560,
      font: `700 19px ${FONT_MONO}`,
      minW: 240,
      maxW: 620,
      fallbackW: 320,
      y: cursorY,
      h: 36,
      fill: tieBreaker === 'rarity' ? palette.rarityBg : palette.panelBg,
      stroke: tieBreaker === 'rarity' ? palette.rarityBorder : palette.panelBorder,
      color: tieBreaker === 'rarity' ? palette.rarityText : palette.textSecondary,
    });
    cursorY += 52;
  } else {
    cursorY += 12;
  }

  // Side-by-side Player Stat Cards
  const maxCardBottom = CARD_SIZE - 172;
  const cardH = Math.min(392, Math.max(330, maxCardBottom - cursorY));
  const h2hCards = [
    {
      side: you,
      win: verdict === 'win',
      fallbackTag: _scPick({ en: 'YOU', es: 'TÚ', pt: 'VOCÊ' }, lang),
      border: palette.tileWinBorder,
      fill: palette.highContrast ? hcWinFill : winFill,
    },
    {
      side: challenger,
      win: verdict === 'loss',
      fallbackTag: _scPick({ en: 'CHALLENGER', es: 'RIVAL', pt: 'RIVAL' }, lang),
      border: palette.tileLossBorder,
      fill: lossFill,
    },
  ].map((entry) => {
    const lines = [];
    if (entry.side.showLives) {
      lines.push(
        `${_scPick({ en: 'Lives', es: 'Vidas', pt: 'Vidas' }, lang)}: ${entry.side.lives}`
      );
    }
    if (entry.side.rarityScore !== null) {
      lines.push(
        `${_scPick({ en: 'Rarity', es: 'Rareza', pt: 'Raridade' }, lang)}: ${entry.side.rarityScore}`
      );
    }
    if (entry.side.solveTimeSec !== null) {
      const formattedTime = formatTimeSec(entry.side.solveTimeSec);
      if (formattedTime) {
        lines.push(`${_scPick({ en: 'Time', es: 'Tiempo', pt: 'Tempo' }, lang)}: ${formattedTime}`);
      }
    }
    return {
      win: entry.win,
      tag: entry.win
        ? _scPick({ en: 'WINNER', es: 'GANADOR', pt: 'VENCEDOR' }, lang)
        : verdict === 'tie'
          ? _scPick({ en: 'TIE', es: 'EMPATE', pt: 'EMPATE' }, lang)
          : entry.fallbackTag,
      name: entry.side.name,
      score: entry.side.scoreText,
      scoreSize: entry.side.scoreText.length > 6 ? 46 : 68,
      lines,
      fill: entry.fill,
      border: entry.border,
      color: entry.border,
    };
  });

  drawComparisonCards(ctx, palette, {
    y: cursorY,
    h: cardH,
    cards: h2hCards,
    pill: {
      font: `700 19px ${FONT_MONO}`,
      minW: 120,
      padX: 36,
      fallbackW: 160,
      y: 24,
      h: 36,
    },
    nameSize: 32,
    nameY: 100,
    scoreY: 174,
    statsY: 236,
    statsFont: `700 21px ${FONT_MONO}`,
  });

  drawFooter(
    ctx,
    palette,
    _scPick(
      {
        en: 'Friend Challenge · Can you beat it?',
        es: 'Reto Amigo · ¿Puedes superarlo?',
        pt: 'Desafio Amigo · Consegue superar?',
      },
      lang
    ),
    lang
  );

  return canvas;
}

export function renderOpenChallengeScorecardCanvas(data, canvasFactory) {
  const { opts, lang, palette, canvas, ctx } = initScorecardCanvas(data, canvasFactory);

  const isLight = palette.theme === 'light';
  const rawEntries = Array.isArray(opts.entries) ? opts.entries : [];
  const normalizeEntry = (row, fallbackRank) => {
    const rank =
      Number.isInteger(Number(row?.rank)) && Number(row.rank) > 0 ? Number(row.rank) : fallbackRank;
    const score = Number.isFinite(Number(row?.score)) ? Number(row.score) : 0;
    const maxScore = Number.isFinite(Number(row?.maxScore)) ? Number(row.maxScore) : 10;
    const scoreText =
      String(row?.scoreText || '').trim() ||
      (maxScore > 0 ? `${score}/${maxScore}` : String(score));
    const outcome =
      row?.outcome === 'win' || row?.outcome === 'partial' || row?.outcome === 'loss'
        ? row.outcome
        : row?.won
          ? 'win'
          : 'loss';
    const timeStr = String(row?.timeText || '').trim() || formatTimeSec(row?.solveTimeSec) || '—';
    return {
      rank,
      playerName: cleanName(
        row?.playerName || row?.name,
        _scPick({ en: 'Player', es: 'Jugador', pt: 'Jogador' }, lang)
      ),
      scoreText,
      outcome,
      timeStr,
      isCurrentPlayer: Boolean(row?.isCurrentPlayer),
      isHost: Boolean(row?.isHost),
    };
  };

  const normalized = rawEntries.map((r, i) => normalizeEntry(r, i + 1));
  const topRows = normalized.slice(0, 5);
  let pinnedRow = null;
  if (opts.currentPlayerRow && typeof opts.currentPlayerRow === 'object') {
    const cand = normalizeEntry(opts.currentPlayerRow, normalized.length + 1);
    if (cand.rank > 5 && !topRows.some((r) => r.isCurrentPlayer)) {
      pinnedRow = { ...cand, isCurrentPlayer: true };
    }
  } else if (!topRows.some((r) => r.isCurrentPlayer)) {
    const foundBelow = normalized.slice(5).find((r) => r.isCurrentPlayer);
    if (foundBelow) pinnedRow = foundBelow;
  }

  const parsedTotalPlayers = parseFiniteNumber(opts.totalPlayers);
  const totalPlayers =
    parsedTotalPlayers !== null ? Math.max(0, Math.round(parsedTotalPlayers)) : normalized.length;
  const parsedSolvedPct = parseFiniteNumber(opts.solvedPct);
  const solvedPct =
    parsedSolvedPct !== null
      ? Math.max(0, Math.min(100, Math.round(parsedSolvedPct)))
      : normalized.length > 0
        ? Math.round(
            (normalized.filter((r) => r.outcome === 'win').length / normalized.length) * 100
          )
        : 0;
  const bestTimeStr =
    String(opts.bestTimeStr || '').trim() ||
    formatTimeSec(opts.bestTimeSec) ||
    (() => {
      const times = rawEntries
        .filter((r) => {
          const o =
            r?.outcome === 'win' || r?.outcome === 'partial' || r?.outcome === 'loss'
              ? r.outcome
              : r?.won
                ? 'win'
                : 'loss';
          return o === 'win';
        })
        .map((r) => Number(r?.solveTimeSec))
        .filter((t) => Number.isFinite(t) && t > 0);
      return times.length ? formatTimeSec(Math.min(...times)) : '—';
    })();

  drawPitchBackground(ctx, palette);
  drawBrandHeader(
    ctx,
    palette,
    _scPick({ en: 'OPEN CHALLENGE', es: 'RETO ABIERTO', pt: 'DESAFIO ABERTO' }, lang)
  );

  let cursorY = 176;

  if (String(opts.leagueName || '').trim()) {
    cursorY = drawLeaguePill(ctx, palette, opts.leagueName, cursorY);
  }

  // Game Title + Puzzle Label + Creator Subtitle
  const puzzleLabel = formatPuzzleLabel(opts, lang);
  const creatorClean = cleanName(opts.creatorName, '');
  const subtitle = creatorClean
    ? `${puzzleLabel} · ${_scPick(
        {
          en: `Created by ${creatorClean}`,
          es: `Creado por ${creatorClean}`,
          pt: `Criado por ${creatorClean}`,
        },
        lang
      )}`
    : puzzleLabel;
  cursorY = drawScorecardHeader(ctx, palette, {
    gameName: opts.gameName,
    lang,
    y: cursorY,
    size: 54,
    step: 60,
    sub: subtitle,
    subFont: `700 21px ${FONT_MONO}`,
    subMaxW: 860,
    subY: 12,
    subStep: 40,
  });

  // Optional Series Rivalry Badge Pill (when seriesSummary has 2+ rounds or a completed round)
  const seriesSummary =
    opts.seriesSummary && typeof opts.seriesSummary === 'object' ? opts.seriesSummary : null;
  const showSeriesPill = Boolean(
    seriesSummary &&
    (Number(seriesSummary.totalRounds) >= 2 ||
      Number(seriesSummary.roundNumber) >= 2 ||
      Number(seriesSummary.completedRounds) >= 1)
  );
  if (showSeriesPill) {
    const roundNum = Math.max(
      1,
      Number(seriesSummary.roundNumber) || Number(seriesSummary.totalRounds) || 1
    );
    const seriesPrefix = _scPick(
      {
        en: `SERIES (R${roundNum})`,
        es: `SERIE (R${roundNum})`,
        pt: `SÉRIE (R${roundNum})`,
      },
      lang
    );
    const wU = _scPick({ en: 'W', es: 'V', pt: 'V' }, lang);
    const dU = _scPick({ en: 'D', es: 'E', pt: 'E' }, lang);
    const lU = _scPick({ en: 'L', es: 'D', pt: 'D' }, lang);
    const sParts = Array.isArray(seriesSummary.participants) ? seriesSummary.participants : [];
    let tallyText = '';
    if (sParts.length === 2) {
      const p1Name = cleanName(sParts[0].playerName, 'P1').toUpperCase();
      const p2Name = cleanName(sParts[1].playerName, 'P2').toUpperCase();
      const draws = Number(sParts[0].draws) || 0;
      tallyText = `${p1Name} ${Number(sParts[0].wins) || 0}–${Number(sParts[1].wins) || 0} ${p2Name}${draws > 0 ? ` · ${draws}${dU}` : ''}`;
    } else if (sParts.length > 0) {
      tallyText = sParts
        .slice(0, 3)
        .map(
          (p) =>
            `${cleanName(p.playerName, 'P').toUpperCase()} ${Number(p.wins) || 0}${wU}-${Number(p.draws) || 0}${dU}-${Number(p.losses) || 0}${lU}`
        )
        .join(' · ');
    }
    const pillText = tallyText ? `${seriesPrefix} · ${tallyText}` : seriesPrefix;
    drawPill(ctx, {
      text: pillText,
      font: `700 18px ${FONT_MONO}`,
      padX: 38,
      minW: 260,
      maxW: CARD_SIZE - 192,
      fallbackW: 480,
      y: cursorY - 6,
      h: 40,
      fill: palette.accentBg,
      stroke: palette.accent,
      color: palette.accent,
    });
    cursorY += 46;
  }

  // Summary Metrics Strip (Players, Solved %, Best Time)
  const stripX = 96;
  const stripW = CARD_SIZE - 192;
  const metrics = [
    {
      val: String(totalPlayers),
      lbl: _scPick({ en: 'PLAYERS', es: 'JUGADORES', pt: 'JOGADORES' }, lang),
    },
    {
      val: `${solvedPct}%`,
      lbl: _scPick({ en: 'SOLVED', es: 'RESUELTOS', pt: 'RESOLVIDOS' }, lang),
    },
    {
      val: bestTimeStr,
      lbl: _scPick({ en: 'BEST TIME', es: 'MEJOR TIEMPO', pt: 'MELHOR TEMPO' }, lang),
    },
  ];
  cursorY = drawMetricStrip(ctx, palette, cursorY, metrics, { valueSize: 32, valuePad: 24 });

  const challengeCode = cleanChallengeCode(opts.challengeId);

  // Empty Board vs Top-5 Leaderboard (+ Optional Pinned Row)
  if (topRows.length === 0) {
    const emptyH = 330;
    ctx.save();
    drawBox(ctx, stripX, cursorY, stripW, emptyH, 28, palette.panelBg, palette.panelBorder);

    // Accent Emblem
    ctx.beginPath();
    ctx.arc(CARD_SIZE / 2, cursorY + 86, 38, 0, Math.PI * 2);
    ctx.fillStyle = palette.accentBg;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = palette.accent;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 30px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.fillText('#1', CARD_SIZE / 2, cursorY + 88);

    ctx.font = `800 36px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.textPrimary;
    ctx.fillText(
      fitText(
        ctx,
        _scPick(
          {
            en: 'WAITING FOR THE FIRST SCORE',
            es: 'ESPERANDO LA PRIMERA PUNTUACIÓN',
            pt: 'AGUARDANDO A PRIMEIRA PONTUAÇÃO',
          },
          lang
        ),
        stripW - 64
      ),
      CARD_SIZE / 2,
      cursorY + 166
    );

    ctx.font = `600 23px ${FONT_BODY}`;
    ctx.fillStyle = palette.textSecondary;
    ctx.fillText(
      fitText(
        ctx,
        _scPick(
          {
            en: 'Share this challenge to start the group leaderboard',
            es: 'Comparte este reto para competir en la clasificación grupal',
            pt: 'Compartilhe este desafio para começar o placar do grupo',
          },
          lang
        ),
        stripW - 80
      ),
      CARD_SIZE / 2,
      cursorY + 216
    );

    if (challengeCode) {
      drawPill(ctx, {
        text: _scPick(
          {
            en: `CODE: ${challengeCode}`,
            es: `CÓDIGO: ${challengeCode}`,
            pt: `CÓDIGO: ${challengeCode}`,
          },
          lang
        ),
        font: `700 22px ${FONT_MONO}`,
        padX: 48,
        minW: 220,
        fallbackW: 280,
        y: cursorY + 256,
        h: 44,
        fill: palette.accentBg,
        stroke: palette.accent,
        color: palette.accent,
      });
    }
    ctx.restore();
  } else {
    const medalColors = getLeaderboardMedalColors(isLight);
    drawLeaderboardSection(ctx, palette, cursorY, topRows, pinnedRow, (row, y) => {
      drawLeaderboardRow(
        ctx,
        palette,
        { x: stripX, w: stripW, y, lang, medalColors },
        {
          rank: row.rank,
          name: row.playerName,
          isMe: row.isCurrentPlayer,
          isHost: row.isHost,
          renderRight: (rowCtx, rx, ry, rw) => {
            rowCtx.textAlign = 'right';
            rowCtx.textBaseline = 'middle';
            rowCtx.font = `700 21px ${FONT_MONO}`;
            rowCtx.fillStyle = palette.textSecondary;
            rowCtx.fillText(row.timeStr, rx + rw - 22, ry + 33);

            const scoreBadgeW = 148;
            const scoreBadgeX = rx + rw - 118 - scoreBadgeW;
            const outcomeStyle =
              row.outcome === 'win'
                ? {
                    bg: isLight ? 'rgba(21, 128, 61, 0.14)' : 'rgba(34, 197, 94, 0.18)',
                    border: palette.tileWinBorder,
                  }
                : row.outcome === 'partial'
                  ? {
                      bg: isLight ? 'rgba(202, 138, 4, 0.14)' : 'rgba(250, 204, 21, 0.16)',
                      border: palette.tilePartialBorder,
                    }
                  : {
                      bg: isLight ? 'rgba(185, 28, 28, 0.12)' : 'rgba(239, 68, 68, 0.16)',
                      border: palette.tileLossBorder,
                    };
            drawPill(rowCtx, {
              text: row.scoreText,
              maxTextW: scoreBadgeW - 18,
              font: `800 21px ${FONT_MONO}`,
              x: scoreBadgeX,
              y: ry + 12,
              w: scoreBadgeW,
              h: 40,
              r: 12,
              fill: outcomeStyle.bg,
              stroke: outcomeStyle.border,
              color: outcomeStyle.border,
            });
            return scoreBadgeX - 20;
          },
        }
      );
    });
  }

  const footerPrompt = challengeCode
    ? _scPick(
        {
          en: `Code ${challengeCode} · Join the Open Challenge`,
          es: `Código ${challengeCode} · Únete al Reto Abierto`,
          pt: `Código ${challengeCode} · Entre no Desafio Aberto`,
        },
        lang
      )
    : _scPick(
        {
          en: 'Open Challenge · Can you top the board?',
          es: 'Reto Abierto · ¿Puedes liderar la tabla?',
          pt: 'Desafio Aberto · Consegue liderar o placar?',
        },
        lang
      );

  drawFooter(ctx, palette, footerPrompt, lang);

  return canvas;
}

export function renderGlobalLeaderboardScorecardCanvas(data, canvasFactory) {
  const { opts, lang, palette, canvas, ctx } = initScorecardCanvas(data, canvasFactory);
  const isLight = palette.theme === 'light';
  const isAllTime = opts.period === 'all_time';
  const isWeekly = opts.period === 'weekly';
  const maxGames = isAllTime
    ? null
    : Number.isFinite(Number(opts.maxGames)) && Number(opts.maxGames) > 0
      ? Math.round(Number(opts.maxGames))
      : isWeekly
        ? DEFAULT_WEEKLY_GAME_COUNT
        : DEFAULT_DAILY_GAME_COUNT;

  const fmtPts = (n) => _scFmtNum(n, lang);

  const normalizeEntry = (row, fallbackRank) => {
    const rank =
      Number.isInteger(Number(row?.rank)) && Number(row.rank) > 0 ? Number(row.rank) : fallbackRank;
    const gamesCompleted = Math.max(0, Math.round(Number(row?.gamesCompleted) || 0));
    const totalPoints = Math.max(0, Math.round(Number(row?.totalPoints) || 0));
    return {
      rank,
      nickname: cleanName(
        row?.nickname || row?.playerName || row?.name,
        _scPick({ en: 'Player', es: 'Jugador', pt: 'Jogador' }, lang)
      ),
      gamesCompleted,
      totalPoints,
      isMe: Boolean(row?.isMe || row?.isCurrentPlayer),
    };
  };

  const rawEntries = Array.isArray(opts.entries) ? opts.entries : [];
  const normalized = rawEntries.map((r, i) => normalizeEntry(r, i + 1));
  const topRows = normalized.slice(0, 5);

  const meRow =
    opts.me && typeof opts.me === 'object'
      ? { ...normalizeEntry(opts.me, normalized.length + 1), isMe: true }
      : normalized.find((r) => r.isMe) || null;

  let pinnedRow = null;
  if (meRow && !topRows.some((r) => r.isMe)) {
    pinnedRow = meRow;
  }

  const totalPlayers = Number.isFinite(Number(opts.totalPlayers))
    ? Math.max(0, Math.round(Number(opts.totalPlayers)))
    : normalized.length;

  const rawLeague = opts.league && typeof opts.league === 'object' ? opts.league : null;
  const leagueCode = rawLeague?.code
    ? String(rawLeague.code)
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, 6)
    : '';
  const leagueName = rawLeague?.name
    ? cleanName(
        rawLeague.name,
        leagueCode ||
          _scPick({ en: 'Private League', es: 'Liga Privada', pt: 'Liga Privada' }, lang)
      )
    : leagueCode;
  const isPrivateLeague = Boolean(leagueCode || leagueName);
  const memberCount = Number.isFinite(Number(rawLeague?.memberCount))
    ? Math.max(0, Math.round(Number(rawLeague.memberCount)))
    : totalPlayers;

  drawPitchBackground(ctx, palette);
  drawBrandHeader(
    ctx,
    palette,
    isPrivateLeague
      ? isAllTime
        ? _scPick(
            {
              en: 'PRIVATE LEAGUE · ALL-TIME',
              es: 'LIGA PRIVADA · HISTÓRICA',
              pt: 'LIGA PRIVADA · GERAL',
            },
            lang
          )
        : isWeekly
          ? _scPick(
              {
                en: 'PRIVATE LEAGUE · WEEKLY',
                es: 'LIGA PRIVADA · SEMANAL',
                pt: 'LIGA PRIVADA · SEMANAL',
              },
              lang
            )
          : _scPick(
              {
                en: 'PRIVATE LEAGUE · DAILY',
                es: 'LIGA PRIVADA · DIARIA',
                pt: 'LIGA PRIVADA · DIÁRIA',
              },
              lang
            )
      : isAllTime
        ? _scPick(
            {
              en: 'ALL-TIME LEADERBOARD',
              es: 'CLASIFICACIÓN HISTÓRICA',
              pt: 'CLASSIFICAÇÃO GERAL',
            },
            lang
          )
        : isWeekly
          ? _scPick(
              {
                en: 'WEEKLY LEADERBOARD',
                es: 'CLASIFICACIÓN SEMANAL',
                pt: 'CLASSIFICAÇÃO SEMANAL',
              },
              lang
            )
          : _scPick(
              {
                en: 'DAILY LEADERBOARD',
                es: 'CLASIFICACIÓN DIARIA',
                pt: 'CLASSIFICAÇÃO DIÁRIA',
              },
              lang
            )
  );

  let cursorY = 176;
  const dateLabel = String(opts.utcDate || '').trim();
  const subParts = [];
  if (isAllTime) {
    subParts.push(
      _scPick(
        {
          en: 'CUMULATIVE CAREER STANDINGS',
          es: 'ACUMULADO HISTÓRICO',
          pt: 'ACUMULADO GERAL',
        },
        lang
      )
    );
  } else if (isWeekly) {
    subParts.push(
      _scPick(
        { en: 'ROLLING 7-DAY STANDINGS', es: 'ACUMULADO 7 DÍAS', pt: 'ACUMULADO 7 DIAS' },
        lang
      )
    );
  } else if (dateLabel) {
    subParts.push(dateLabel);
  } else if (isPrivateLeague) {
    subParts.push(_scPick({ en: 'PRIVATE LEAGUE', es: 'LIGA PRIVADA', pt: 'LIGA PRIVADA' }, lang));
  } else {
    subParts.push(
      _scPick(
        { en: 'GLOBAL STANDINGS', es: 'CLASIFICACIÓN GLOBAL', pt: 'CLASSIFICAÇÃO GLOBAL' },
        lang
      )
    );
  }
  if (isPrivateLeague && memberCount > 0) {
    subParts.push(
      `${fmtPts(memberCount)} ${_scPick({ en: 'MEMBERS', es: 'MIEMBROS', pt: 'MEMBROS' }, lang)}`
    );
  } else if (!isPrivateLeague && totalPlayers > 0) {
    subParts.push(
      `${fmtPts(totalPlayers)} ${_scPick({ en: 'PLAYERS', es: 'JUGADORES', pt: 'JOGADORES' }, lang)}`
    );
  }

  cursorY = drawScorecardHeader(ctx, palette, {
    gameName: isPrivateLeague
      ? leagueName.toUpperCase()
      : isAllTime
        ? _scPick(
            { en: 'GLOBAL ALL-TIME TOP', es: 'TOP HISTÓRICO GLOBAL', pt: 'TOP GERAL GLOBAL' },
            lang
          )
        : isWeekly
          ? _scPick(
              { en: 'GLOBAL WEEKLY TOP', es: 'TOP SEMANAL GLOBAL', pt: 'TOP SEMANAL GLOBAL' },
              lang
            )
          : _scPick(
              { en: 'GLOBAL DAILY TOP', es: 'TOP DIARIO GLOBAL', pt: 'TOP DIÁRIO GLOBAL' },
              lang
            ),
    lang,
    y: cursorY,
    size: 54,
    step: 60,
    sub: subParts.join(' · '),
    subFont: `700 21px ${FONT_MONO}`,
    subMaxW: 860,
    subY: 12,
    subStep: 40,
  });

  // Personal Summary Strip (Rank, Total Points, Games Completed)
  const stripX = 96;
  const stripW = CARD_SIZE - 192;
  const metrics = meRow
    ? [
        {
          val: `#${meRow.rank}`,
          lbl: _scPick({ en: 'YOUR RANK', es: 'TU PUESTO', pt: 'SUA POSIÇÃO' }, lang),
          accent: true,
        },
        {
          val: `${fmtPts(meRow.totalPoints)} pts`,
          lbl: _scPick({ en: 'TOTAL POINTS', es: 'PUNTOS', pt: 'PONTOS' }, lang),
        },
        {
          val: isAllTime ? fmtPts(meRow.gamesCompleted) : `${meRow.gamesCompleted}/${maxGames}`,
          lbl: _scPick({ en: 'GAMES PLAYED', es: 'JUEGOS', pt: 'JOGOS' }, lang),
        },
      ]
    : [
        {
          val: String(isPrivateLeague ? memberCount : totalPlayers),
          lbl: isPrivateLeague
            ? _scPick({ en: 'MEMBERS', es: 'MIEMBROS', pt: 'MEMBROS' }, lang)
            : _scPick({ en: 'PLAYERS', es: 'JUGADORES', pt: 'JOGADORES' }, lang),
        },
        {
          val: isAllTime
            ? _scPick({ en: 'ALL-TIME', es: 'HISTÓRICA', pt: 'GERAL' }, lang)
            : isWeekly
              ? _scPick({ en: '7 DAYS', es: '7 DÍAS', pt: '7 DIAS' }, lang)
              : '24H',
          lbl: _scPick({ en: 'PERIOD', es: 'PERIODO', pt: 'PERÍODO' }, lang),
        },
        {
          val: isAllTime ? '∞' : String(maxGames),
          lbl: isAllTime
            ? _scPick({ en: 'CAREER GAMES', es: 'JUEGOS', pt: 'JOGOS' }, lang)
            : _scPick({ en: 'MAX GAMES', es: 'JUEGOS MÁX.', pt: 'JOGOS MÁX.' }, lang),
        },
      ];
  cursorY = drawMetricStrip(ctx, palette, cursorY, metrics);

  if (topRows.length === 0) {
    const emptyH = 320;
    ctx.save();
    drawBox(ctx, stripX, cursorY, stripW, emptyH, 28, palette.panelBg, palette.panelBorder);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 34px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.textPrimary;
    ctx.fillText(
      fitText(
        ctx,
        isPrivateLeague
          ? leagueName.toUpperCase()
          : _scPick(
              {
                en: 'PLAYMAKER GLOBAL STANDINGS',
                es: 'CLASIFICACIÓN GLOBAL PLAYMAKER',
                pt: 'CLASSIFICAÇÃO GLOBAL PLAYMAKER',
              },
              lang
            ),
        stripW - 64
      ),
      CARD_SIZE / 2,
      cursorY + 135
    );
    ctx.font = `600 23px ${FONT_BODY}`;
    ctx.fillStyle = palette.textSecondary;
    ctx.fillText(
      fitText(
        ctx,
        isPrivateLeague
          ? leagueCode
            ? _scPick(
                {
                  en: `Code ${leagueCode} · Invite friends to compete`,
                  es: `Código ${leagueCode} · Invita a tus amigos a competir`,
                  pt: `Código ${leagueCode} · Convide amigos para competir`,
                },
                lang
              )
            : _scPick(
                {
                  en: `Invite friends and play all ${DEFAULT_DAILY_GAME_COUNT} daily football games`,
                  es: `Invita a tus amigos y juega los ${DEFAULT_DAILY_GAME_COUNT} retos diarios`,
                  pt: `Convide amigos e jogue os ${DEFAULT_DAILY_GAME_COUNT} desafios diários`,
                },
                lang
              )
          : _scPick(
              {
                en: `Play all ${DEFAULT_DAILY_GAME_COUNT} daily football games to climb the global board`,
                es: `Juega los ${DEFAULT_DAILY_GAME_COUNT} retos diarios y sube al podio mundial`,
                pt: `Jogue os ${DEFAULT_DAILY_GAME_COUNT} desafios diários e suba no ranking global`,
              },
              lang
            ),
        stripW - 80
      ),
      CARD_SIZE / 2,
      cursorY + 190
    );
    ctx.restore();
  } else {
    const medalColors = getLeaderboardMedalColors(isLight);
    drawLeaderboardSection(ctx, palette, cursorY, topRows, pinnedRow, (row, y) => {
      drawLeaderboardRow(
        ctx,
        palette,
        { x: stripX, w: stripW, y, lang, medalColors },
        {
          rank: row.rank,
          name: row.nickname,
          isMe: row.isMe,
          renderRight: (rowCtx, rx, ry, rw) => {
            const ptsBadgeW = 166;
            const ptsBadgeX = rx + rw - 14 - ptsBadgeW;
            drawPill(rowCtx, {
              text: `${fmtPts(row.totalPoints)} pts`,
              maxTextW: ptsBadgeW - 16,
              font: `800 21px ${FONT_MONO}`,
              x: ptsBadgeX,
              y: ry + 12,
              w: ptsBadgeW,
              h: 40,
              r: 12,
              fill: row.isMe ? palette.accentBg : palette.cardBg,
              stroke: row.isMe ? palette.accent : palette.panelBorder,
              color: row.isMe ? palette.accent : palette.textPrimary,
            });

            const gamesX = ptsBadgeX - 18;
            rowCtx.textAlign = 'right';
            rowCtx.textBaseline = 'middle';
            rowCtx.font = `700 20px ${FONT_MONO}`;
            rowCtx.fillStyle = palette.textSecondary;
            const gamesText = isAllTime
              ? `${fmtPts(row.gamesCompleted)} ${_scPick({ en: 'games', es: 'juegos', pt: 'jogos' }, lang)}`
              : `${row.gamesCompleted}/${maxGames}`;
            rowCtx.fillText(gamesText, gamesX, ry + 33);

            return gamesX - (isAllTime ? 136 : 96);
          },
        }
      );
    });
  }

  const footerPrompt = isPrivateLeague
    ? leagueCode
      ? meRow
        ? _scPick(
            {
              en: `Code ${leagueCode} · Beat rank #${meRow.rank}?`,
              es: `Código ${leagueCode} · ¿Superas el #${meRow.rank}?`,
              pt: `Código ${leagueCode} · Supera o #${meRow.rank}?`,
            },
            lang
          )
        : _scPick(
            {
              en: `Code ${leagueCode} · Join the league`,
              es: `Código ${leagueCode} · Únete a la liga`,
              pt: `Código ${leagueCode} · Entre na liga`,
            },
            lang
          )
      : _scPick(
          {
            en: 'Private League · Top the board?',
            es: 'Liga Privada · ¿Lideras la tabla?',
            pt: 'Liga Privada · Lidera o placar?',
          },
          lang
        )
    : meRow
      ? _scPick(
          {
            en: `Rank #${meRow.rank} · Can you beat my rank?`,
            es: `Puesto #${meRow.rank} · ¿Puedes superarme?`,
            pt: `Posição #${meRow.rank} · Consegue me superar?`,
          },
          lang
        )
      : _scPick(
          {
            en: 'Global Leaderboard · Crack the Top 5?',
            es: 'Clasificación Global · ¿Llegas al Top 5?',
            pt: 'Classificação Global · Entra no Top 5?',
          },
          lang
        );

  drawFooter(ctx, palette, footerPrompt, lang);

  return canvas;
}

export function buildH2HScorecardPayload({
  opts = {},
  meta = {},
  resolvedGameId,
  resolvedPuzzleNum,
  lang = 'en',
  gameName,
  leagueName = '',
  challengeApi = null,
  defaultPlayerName = '',
  displayPrefs = null,
}) {
  const explicit = opts.h2h && typeof opts.h2h === 'object' ? opts.h2h : null;
  const resolvedLang = _scNormLang(lang);

  let comparison = explicit?.comparison || (explicit && explicit.verdict ? explicit : null);
  if (!comparison && challengeApi && opts.score !== undefined) {
    try {
      const activeChallenge = challengeApi.getActiveChallenge?.(
        resolvedGameId,
        resolvedPuzzleNum,
        meta?.leagueSlug
      );
      if (activeChallenge) {
        const outcome = opts.outcome || (opts.won ? 'win' : opts.isPartial ? 'partial' : 'loss');
        comparison = challengeApi.compareChallengeResults?.(
          {
            gameId: resolvedGameId,
            score: opts.score,
            maxScore: opts.maxScore,
            lives: opts.lives,
            won: Boolean(opts.won),
            outcome,
            rarityScore: opts.rarityScore,
            solveTimeSec: opts.solveTimeSec,
          },
          activeChallenge
        );
      }
    } catch (_) {}
  }

  if (!comparison && !explicit) return null;

  const formatSideStats = (score, maxScore, lives, outcome) => {
    if (challengeApi?.formatChallengeStats) {
      return challengeApi.formatChallengeStats({
        gameId: comparison?.gameId || resolvedGameId,
        score,
        maxScore,
        lives,
        outcome,
        lang,
      });
    }
    const maxVal =
      Number.isFinite(Number(maxScore)) && Number(maxScore) > 0 ? Number(maxScore) : 10;
    const normOutcome = String(outcome || '')
      .trim()
      .toLowerCase();
    const isLoss = normOutcome === 'loss' || normOutcome === 'l';
    return {
      scoreText: `${Number(score) || 0}/${maxVal}`,
      showLives: !isLoss && lives != null && Number.isFinite(Number(lives)),
    };
  };

  if (explicit?.you && explicit?.challenger) {
    return {
      gameId: resolvedGameId,
      gameName,
      puzzleNum: resolvedPuzzleNum,
      puzzleLabel: resolveScorecardPuzzleLabel({
        puzzleLabel: explicit.puzzleLabel,
        puzzleNum: resolvedPuzzleNum,
        leagueName,
        lang: resolvedLang,
      }),
      leagueName,
      verdict: explicit.verdict || 'tie',
      tieBreaker: explicit.tieBreaker || '',
      you: explicit.you,
      challenger: explicit.challenger,
      lang: resolvedLang,
      displayPrefs,
    };
  }

  const maxScore = comparison.maxScore ?? opts.maxScore ?? 10;
  const youFmt = formatSideStats(
    comparison.playerScore,
    maxScore,
    comparison.playerLives,
    comparison.playerOutcome
  );
  const chFmt = formatSideStats(
    comparison.challengerScore,
    maxScore,
    comparison.challengerLives,
    comparison.challengerOutcome
  );
  const myName =
    explicit?.playerName ||
    comparison.playerName ||
    defaultPlayerName ||
    _scPick({ en: 'You', es: 'Tú', pt: 'Você' }, resolvedLang);

  return {
    gameId: resolvedGameId,
    gameName,
    puzzleNum: resolvedPuzzleNum,
    puzzleLabel: resolveScorecardPuzzleLabel({
      puzzleLabel: explicit?.puzzleLabel,
      puzzleNum: resolvedPuzzleNum,
      leagueName,
      lang: resolvedLang,
    }),
    leagueName,
    verdict: comparison.verdict || 'tie',
    tieBreaker: comparison.tieBreaker || '',
    you: {
      name: myName,
      score: comparison.playerScore,
      maxScore,
      scoreText: youFmt.scoreText,
      lives: comparison.playerLives,
      showLives: youFmt.showLives,
      outcome: comparison.playerOutcome,
      rarityScore: comparison.playerRarity,
      solveTimeSec: comparison.playerTimeSec,
    },
    challenger: {
      name: comparison.challengerName || '',
      score: comparison.challengerScore,
      maxScore,
      scoreText: chFmt.scoreText,
      lives: comparison.challengerLives,
      showLives: chFmt.showLives,
      outcome: comparison.challengerOutcome,
      rarityScore: comparison.challengerRarity,
      solveTimeSec: comparison.challengerTimeSec,
    },
    lang,
    displayPrefs,
  };
}

export function buildH2HShareText(h2h, shareUrl, langOrIsEs) {
  const lang = _scNormLang(langOrIsEs);
  return formatH2HShareText({
    gameName: h2h?.gameName || '',
    leagueName: h2h?.leagueName || '',
    puzzleNum: h2h?.puzzleNum,
    verdict: h2h?.verdict,
    tieBreaker: h2h?.tieBreaker,
    playerName: h2h?.you?.name,
    challengerName: h2h?.challenger?.name,
    playerScoreText: h2h?.you?.scoreText,
    challengerScoreText: h2h?.challenger?.scoreText,
    playerScore: h2h?.you?.score,
    challengerScore: h2h?.challenger?.score,
    maxScore: h2h?.you?.maxScore ?? h2h?.challenger?.maxScore,
    shareUrl,
    lang,
  });
}

export function buildOpenChallengeScorecardPayload({
  opts = {},
  challenge = {},
  resolvedGameId,
  resolvedPuzzleNum,
  lang = 'en',
  gameName,
  leagueName = '',
  shareUrl = '',
  challengeApi = null,
  displayPrefs = null,
}) {
  const resolvedLang = _scNormLang(lang);
  const rawEntries = Array.isArray(opts.ranked)
    ? opts.ranked
    : challengeApi?.rankOpenChallengeEntries
      ? challengeApi.rankOpenChallengeEntries(challenge.entries || [], resolvedGameId)
      : Array.isArray(challenge.entries)
        ? challenge.entries.map((e, i) => ({ ...e, rank: e.rank || i + 1 }))
        : [];

  const myPid = opts.myParticipantId || challengeApi?.getOpenChallengeParticipantId?.() || '';
  const creatorPid = challenge.creatorParticipantId || '';

  const mappedRows = rawEntries.map((row, idx) => {
    const rank =
      Number.isInteger(Number(row.rank)) && Number(row.rank) > 0 ? Number(row.rank) : idx + 1;
    const fmt = challengeApi?.formatChallengeStats
      ? challengeApi.formatChallengeStats({
          gameId: resolvedGameId,
          score: Number(row.score) || 0,
          maxScore: Number(row.maxScore) || 10,
          lives: Number(row.lives) || 0,
          outcome: row.outcome,
          lang,
        })
      : null;
    return {
      rank,
      playerName: row.playerName || row.name || '',
      score: Number(row.score) || 0,
      maxScore: Number(row.maxScore) || 10,
      scoreText:
        row.scoreText ||
        fmt?.scoreText ||
        `${Number(row.score) || 0}/${Number(row.maxScore) || 10}`,
      outcome: row.outcome || (row.won ? 'win' : 'loss'),
      solveTimeSec: Number(row.solveTimeSec) || 0,
      isCurrentPlayer:
        typeof row.isCurrentPlayer === 'boolean'
          ? row.isCurrentPlayer
          : typeof row.isMe === 'boolean'
            ? row.isMe
            : Boolean(myPid && row.participantId === myPid),
      isHost:
        typeof row.isHost === 'boolean'
          ? row.isHost
          : Boolean(creatorPid && row.participantId === creatorPid),
    };
  });

  const totalPlayers = mappedRows.length;
  const winCount = mappedRows.filter((r) => r.outcome === 'win').length;
  const solvedPct = totalPlayers > 0 ? Math.round((winCount / totalPlayers) * 100) : 0;
  const timed = mappedRows
    .filter((r) => r.outcome === 'win')
    .map((r) => Number(r.solveTimeSec))
    .filter((t) => Number.isFinite(t) && t > 0);
  const bestTimeSec = timed.length ? Math.min(...timed) : 0;
  const currentPlayerRow = mappedRows.find((r) => r.isCurrentPlayer && r.rank > 5) || null;
  const numSuffix = resolvedPuzzleNum ? ` #${resolvedPuzzleNum}` : '';
  const seriesSummary =
    opts.seriesSummary && typeof opts.seriesSummary === 'object'
      ? opts.seriesSummary
      : challenge.seriesSummary && typeof challenge.seriesSummary === 'object'
        ? challenge.seriesSummary
        : null;

  return {
    payload: {
      gameId: resolvedGameId,
      gameName,
      puzzleNum: resolvedPuzzleNum,
      puzzleLabel: resolveScorecardPuzzleLabel({
        puzzleLabel: opts.puzzleLabel,
        puzzleNum: resolvedPuzzleNum,
        leagueName,
        lang: resolvedLang,
      }),
      leagueName,
      creatorName: challenge.creatorName || '',
      challengeId: challenge.id || '',
      totalPlayers,
      solvedPct,
      bestTimeSec,
      entries: mappedRows.slice(0, 5),
      currentPlayerRow,
      seriesSummary,
      lang: resolvedLang,
      displayPrefs,
    },
    title: _scPick(
      {
        en: `Playmaker Open Challenge · ${gameName}${numSuffix}`,
        es: `Playmaker Reto Abierto · ${gameName}${numSuffix}`,
        pt: `Playmaker Desafio Aberto · ${gameName}${numSuffix}`,
      },
      resolvedLang
    ),
    text: _scPick(
      {
        en: `🏆 Playmaker Open Challenge · ${gameName}${numSuffix}\nJoin and see where you rank!\n🔗 ${shareUrl}`,
        es: `🏆 Reto Abierto de Playmaker · ${gameName}${numSuffix}\n¡Únete y mira tu puesto en la tabla!\n🔗 ${shareUrl}`,
        pt: `🏆 Desafio Aberto Playmaker · ${gameName}${numSuffix}\nEntre e veja sua posição no placar!\n🔗 ${shareUrl}`,
      },
      resolvedLang
    ),
  };
}

const GAME_SCORECARD_MODE_CONFIG = Object.freeze({
  transfer_destination: {
    rarity: false,
    formatSubtitle: ({ maxScore, lang }) =>
      _scPick(
        {
          en: `Mystery Player Career Path (${maxScore} Transfers)`,
          es: `Trayectoria del Jugador (${maxScore} Fichajes)`,
          pt: `Carreira do Jogador Misterioso (${maxScore} Transferências)`,
        },
        lang
      ),
  },
  club_connect: {
    rarity: false,
    formatSubtitle: ({ lang }) =>
      _scPick(
        {
          en: 'Mystery Club Connection',
          es: 'Conexión de Club Misterioso',
          pt: 'Conexão de Clube Misterioso',
        },
        lang
      ),
  },
  player_chain: {
    rarity: true,
    formatSubtitle: ({ maxScore, lang }) =>
      _scPick(
        {
          en: `Teammate Chain (${maxScore} Steps)`,
          es: `Cadena de Compañeros (${maxScore} Pasos)`,
          pt: `Corrente de Companheiros (${maxScore} Passos)`,
        },
        lang
      ),
  },
  played_with: {
    rarity: false,
    formatSubtitle: ({ lang }) =>
      _scPick(
        {
          en: 'Mystery Player Teammates',
          es: 'Compañeros del Jugador Misterioso',
          pt: 'Companheiros do Jogador Misterioso',
        },
        lang
      ),
  },
  passport_fc: {
    rarity: true,
  },
  this_and_that: {
    rarity: true,
    formatSubtitle: ({ rawSubtitle, lang }) =>
      !rawSubtitle || /^(this\s*&\s*that|esto\s+y\s+aquello|isso\s+e\s+aquilo)$/i.test(rawSubtitle)
        ? _scPick(
            {
              en: 'Footballer Intersection',
              es: 'Intersección de Futbolistas',
              pt: 'Interseção de Jogadores',
            },
            lang
          )
        : rawSubtitle,
  },
  anyone_but: {
    rarity: true,
  },
  footy_grid: {
    rarity: true,
    formatSubtitle: ({ rawSubtitle, lang }) =>
      !rawSubtitle ||
      /^(footy\s+grid|cuadr[ií]cula\s+f[uú]tbol|grade\s+do\s+futebol)$/i.test(rawSubtitle)
        ? _scPick(
            {
              en: '3×3 Football Grid',
              es: 'Cuadrícula 3×3 de Fútbol',
              pt: 'Grade 3×3 de Futebol',
            },
            lang
          )
        : rawSubtitle,
  },
  career_flight: {
    rarity: false,
    formatSubtitle: ({ opts, lang }) => {
      const rawKm = parseFiniteNumber(opts?.totalDistanceKm);
      const km = rawKm !== null && rawKm > 0 ? Math.round(rawKm) : 0;
      if (km > 0) {
        const kmStr = _scFmtNum(km, lang);
        return _scPick(
          {
            en: `Mystery Career Route · ${kmStr} km`,
            es: `Ruta de Carrera Misteriosa · ${kmStr} km`,
            pt: `Rota de Carreira Misteriosa · ${kmStr} km`,
          },
          lang
        );
      }
      return _scPick(
        {
          en: 'Mystery Career Route',
          es: 'Ruta de Carrera Misteriosa',
          pt: 'Rota de Carreira Misteriosa',
        },
        lang
      );
    },
  },
});

export function buildGameScorecardPayload({
  opts = {},
  resolvedGameId,
  resolvedPuzzleNum,
  lang = 'en',
  gameName,
  leagueName = '',
  emojiGrid = '',
  rarityTier = '',
  hasLives,
  lowerIsBetter,
  displayPrefs = null,
}) {
  const resolvedLang = _scNormLang(lang);
  const score = opts.score ?? 0;
  const maxScore = opts.maxScore ?? 10;
  const won = !!opts.won;
  const outcome = opts.outcome || (won ? 'win' : opts.isPartial ? 'partial' : 'loss');
  const isPartial = outcome === 'partial';
  const lives = opts.lives ?? 0;
  const resolvedHasLives =
    typeof hasLives === 'boolean'
      ? hasLives
      : typeof opts.hasLives === 'boolean'
        ? opts.hasLives
        : resolvedGameId !== 'teammates';
  const resolvedLowerIsBetter =
    typeof lowerIsBetter === 'boolean'
      ? lowerIsBetter
      : typeof opts.lowerIsBetter === 'boolean'
        ? opts.lowerIsBetter
        : resolvedGameId === 'club_connect';

  const modeConfig = GAME_SCORECARD_MODE_CONFIG[resolvedGameId] || null;
  const isRarityMode = Boolean(modeConfig?.rarity);
  const parsedRarity = parseFiniteNumber(opts.rarityScore);
  const rarityScore = isRarityMode && parsedRarity !== null ? Math.round(parsedRarity) : undefined;
  const isLiveRarity = rarityScore !== undefined && Boolean(opts.isLiveRarity);
  const parsedSampleCount = parseFiniteNumber(opts.liveSampleCount);
  const liveSampleCount =
    isLiveRarity && parsedSampleCount !== null && parsedSampleCount > 0
      ? Math.round(parsedSampleCount)
      : 0;
  const rarestPick =
    isRarityMode &&
    ((typeof opts.rarestPick === 'string' && opts.rarestPick.trim()) ||
      (opts.rarestPick &&
        typeof opts.rarestPick === 'object' &&
        String(opts.rarestPick.name || '').trim()))
      ? opts.rarestPick
      : undefined;
  const parsedSolveTime = parseFiniteNumber(opts.solveTimeSec);
  const solveTimeSec =
    parsedSolveTime !== null && parsedSolveTime > 0 ? Math.round(parsedSolveTime) : undefined;

  let streak = Number(opts.streak) || 0;
  if (!streak && resolvedGameId && typeof window !== 'undefined' && window.FootyUI?.FootyStorage) {
    try {
      streak = Number(new window.FootyUI.FootyStorage(resolvedGameId).getStats()?.streak) || 0;
    } catch (_) {}
  }

  const rawSubtitle = (opts.targetName || '').trim();
  const subtitle =
    typeof modeConfig?.formatSubtitle === 'function'
      ? modeConfig.formatSubtitle({ rawSubtitle, maxScore, opts, lang: resolvedLang })
      : rawSubtitle;

  return {
    gameId: resolvedGameId,
    gameName,
    puzzleNum: resolvedPuzzleNum,
    leagueName,
    subtitle,
    emojiGrid,
    score,
    maxScore,
    lives,
    hasLives: resolvedHasLives,
    lowerIsBetter: resolvedLowerIsBetter,
    won,
    isPartial,
    outcome,
    streak,
    rarityScore,
    rarityTier: rarityScore !== undefined ? rarityTier : '',
    rarestPick,
    isLiveRarity,
    liveSampleCount,
    solveTimeSec,
    lang,
    displayPrefs,
  };
}

async function renderAndShareScorecard(renderFn, data, opts) {
  await ensureScorecardFontsLoaded(
    opts && ('documentObj' in opts || 'fontTimeoutMs' in opts)
      ? {
          ...('documentObj' in opts ? { documentObj: opts.documentObj } : {}),
          ...(opts.fontTimeoutMs !== undefined ? { timeoutMs: opts.fontTimeoutMs } : {}),
        }
      : undefined
  );
  const canvas = renderFn(data, opts?.canvasFactory);
  const blob = await canvasToPngBlob(canvas);
  return exportScorecardBlob(blob, opts);
}

function renderAndShareGameScorecard(data, opts) {
  return renderAndShareScorecard(renderGameScorecardCanvas, data, opts);
}

export function renderAndShareDailyScorecard(data, opts) {
  return renderAndShareScorecard(renderDailyScorecardCanvas, data, opts);
}

function renderAndSharePassAndPlayScorecard(data, opts) {
  return renderAndShareScorecard(renderPassAndPlayScorecardCanvas, data, opts);
}

function renderAndShareH2HScorecard(data, opts) {
  return renderAndShareScorecard(renderH2HScorecardCanvas, data, opts);
}

function buildImageFileSuffix(resolvedPuzzleNum) {
  return Number.isInteger(Number(resolvedPuzzleNum)) && Number(resolvedPuzzleNum) > 0
    ? `-${resolvedPuzzleNum}`
    : `-${new Date().toISOString().slice(0, 10)}`;
}

export function buildScorecardRenderSpec({
  opts = {},
  meta,
  resolvedGameId,
  resolvedPuzzleNum,
  lang,
  shareUrl,
  shareText,
  displayPrefs,
  resolveGameName,
  resolveLeagueName,
  challengeApi,
  defaultPlayerName,
  emojiGrid,
  rarityTier,
}) {
  const resolvedLang = _scNormLang(lang);
  const safeId = String(resolvedGameId).replace(/[^a-z0-9_-]/gi, '') || 'game';
  const suffix = buildImageFileSuffix(resolvedPuzzleNum);
  const numSuffix = resolvedPuzzleNum ? ` #${resolvedPuzzleNum}` : '';
  const mkOpts = (filename, title, customText) => ({
    filename,
    title,
    text: customText || shareText,
    canvasFactory: opts.canvasFactory,
    navigatorObj: opts.navigatorObj,
    windowObj: opts.windowObj,
    FileCtor: opts.FileCtor,
    downloadImpl: opts.downloadImpl,
  });

  const h2hPayload =
    !opts.passAndPlay && opts.h2h !== false
      ? buildH2HScorecardPayload({
          opts,
          meta,
          resolvedGameId,
          resolvedPuzzleNum,
          lang,
          gameName: resolveGameName(resolvedGameId, opts.h2h?.gameName || opts.gameName, lang),
          leagueName: resolveLeagueName(resolvedGameId, opts.h2h?.leagueName || opts.leagueName),
          challengeApi,
          defaultPlayerName,
          displayPrefs,
        })
      : null;

  if (opts.passAndPlay && typeof opts.passAndPlay === 'object') {
    const gameName = resolveGameName(resolvedGameId, opts.gameName, lang);
    const pnp = opts.passAndPlay;
    const pnpData = {
      ...pnp,
      gameId: resolvedGameId,
      gameName,
      puzzleNum: resolvedPuzzleNum,
      puzzleLabel: pnp.puzzleLabel || '',
      leagueName: pnp.leagueName || opts.leagueName || '',
      tiebreaker: pnp.tiebreaker || 'none',
      series: pnp.series || null,
      roundNumber: pnp.roundNumber || 1,
      shotClockSeconds: Number(pnp.shotClockSeconds) || 0,
      lang,
      displayPrefs,
    };
    const exportOpts = mkOpts(
      `playmaker-2p-${safeId}${suffix}.png`,
      `Playmaker 2P · ${gameName}${numSuffix}`
    );
    return {
      shareUrl,
      renderCanvas: () => renderPassAndPlayScorecardCanvas(pnpData, opts.canvasFactory),
      renderAndShare: () => renderAndSharePassAndPlayScorecard(pnpData, exportOpts),
      exportOpts,
    };
  }

  if (h2hPayload) {
    const exportOpts = mkOpts(
      `playmaker-h2h-${safeId}${suffix}.png`,
      `Playmaker H2H · ${h2hPayload.gameName}${numSuffix}`,
      buildH2HShareText(h2hPayload, shareUrl, resolvedLang)
    );
    return {
      shareUrl,
      renderCanvas: () => renderH2HScorecardCanvas(h2hPayload, opts.canvasFactory),
      renderAndShare: () => renderAndShareH2HScorecard(h2hPayload, exportOpts),
      exportOpts,
    };
  }

  const modeMeta = challengeApi?.getChallengeModeMeta?.(resolvedGameId);
  const data = buildGameScorecardPayload({
    opts,
    resolvedGameId,
    resolvedPuzzleNum,
    lang,
    gameName: resolveGameName(resolvedGameId, opts.gameName, lang),
    leagueName: resolveLeagueName(resolvedGameId, opts.leagueName),
    emojiGrid,
    rarityTier,
    hasLives: modeMeta?.hasLives,
    lowerIsBetter: modeMeta?.lowerIsBetter,
    displayPrefs,
  });
  const exportOpts = mkOpts(
    `playmaker-${safeId}${suffix}.png`,
    `Playmaker · ${data.gameName}${numSuffix}`
  );
  return {
    shareUrl,
    renderCanvas: () => renderGameScorecardCanvas(data, opts.canvasFactory),
    renderAndShare: () => renderAndShareGameScorecard(data, exportOpts),
    exportOpts,
  };
}

export async function createScorecardPreview(specCtx, { onExport, onError }) {
  const spec = buildScorecardRenderSpec(specCtx);
  const fontOpts = specCtx?.opts;
  await ensureScorecardFontsLoaded(
    fontOpts && ('documentObj' in fontOpts || 'fontTimeoutMs' in fontOpts)
      ? {
          ...('documentObj' in fontOpts ? { documentObj: fontOpts.documentObj } : {}),
          ...(fontOpts.fontTimeoutMs !== undefined ? { timeoutMs: fontOpts.fontTimeoutMs } : {}),
        }
      : undefined
  );
  const canvas = spec.renderCanvas();
  const dataUrl = typeof canvas?.toDataURL === 'function' ? canvas.toDataURL('image/png') : '';
  const blob = await canvasToPngBlob(canvas);
  const exportWith = async (forceDownload, action) => {
    try {
      const res = await exportScorecardBlob(blob, {
        ...spec.exportOpts,
        ...(forceDownload ? { navigatorObj: {} } : {}),
      });
      return onExport(res, action);
    } catch (err) {
      return onError(err, action);
    }
  };
  return {
    dataUrl,
    blob,
    filename: spec.exportOpts.filename,
    title: spec.exportOpts.title,
    savePng: () => exportWith(true, 'save_png'),
    sharePng: () => exportWith(false, 'share_image'),
  };
}

export async function executeOpenChallengeImageShare({
  opts = {},
  challenge,
  resolvedGameId,
  resolvedPuzzleNum,
  lang,
  gameName,
  leagueName,
  shareUrl,
  challengeApi,
  displayPrefs,
}) {
  const safeId = String(resolvedGameId).replace(/[^a-z0-9_-]/gi, '') || 'game';
  const filename = `playmaker-oc-${safeId}${buildImageFileSuffix(resolvedPuzzleNum)}.png`;
  const built = buildOpenChallengeScorecardPayload({
    opts,
    challenge,
    resolvedGameId,
    resolvedPuzzleNum,
    lang,
    gameName,
    leagueName,
    shareUrl,
    challengeApi,
    displayPrefs,
  });
  return renderAndShareOpenChallengeScorecard(built.payload, {
    filename,
    title: built.title,
    text: built.text,
    canvasFactory: opts.canvasFactory,
    navigatorObj: opts.navigatorObj,
    windowObj: opts.windowObj,
    FileCtor: opts.FileCtor,
    downloadImpl: opts.downloadImpl,
  });
}

function drawMilestoneEmblem(ctx, icon, cx, cy, r, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(4, r * 0.14);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const s = r / 12;
  ctx.translate(cx - 12 * s, cy - 12 * s);
  ctx.scale(s, s);
  if (icon === 'flame') {
    ctx.beginPath();
    ctx.moveTo(12, 2.5);
    ctx.bezierCurveTo(12.6, 5.6, 9.8, 7.5, 9.8, 10.5);
    ctx.bezierCurveTo(9.8, 11.9, 10.7, 13, 11.9, 13.3);
    ctx.bezierCurveTo(11.5, 12, 12.2, 10.7, 13.3, 9.9);
    ctx.bezierCurveTo(13.8, 11.9, 15.8, 13.2, 15.8, 15.6);
    ctx.arc(10.2, 15.6, 5.6, 0, Math.PI, false);
    ctx.bezierCurveTo(4.6, 11.9, 7.8, 9.6, 9.3, 6);
    ctx.bezierCurveTo(9.9, 4.7, 10.8, 3.5, 12, 2.5);
    ctx.closePath();
    ctx.globalAlpha = 0.22;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.stroke();
  } else if (icon === 'shield') {
    ctx.beginPath();
    ctx.moveTo(12, 3);
    ctx.lineTo(19, 6);
    ctx.lineTo(19, 11.5);
    ctx.bezierCurveTo(19, 15.9, 16, 19.6, 12, 21);
    ctx.bezierCurveTo(8, 19.6, 5, 15.9, 5, 11.5);
    ctx.lineTo(5, 6);
    ctx.closePath();
    ctx.globalAlpha = 0.22;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(9, 12);
    ctx.lineTo(11.2, 14.2);
    ctx.lineTo(15.5, 9.8);
    ctx.stroke();
  } else if (icon === 'target') {
    ctx.beginPath();
    ctx.arc(12, 12, 8.5, 0, Math.PI * 2);
    ctx.globalAlpha = 0.16;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(12, 12, 4.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(12, 12, 1.8, 0, Math.PI * 2);
    ctx.fill();
  } else if (icon === 'compass') {
    ctx.beginPath();
    ctx.arc(12, 12, 9, 0, Math.PI * 2);
    ctx.globalAlpha = 0.16;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(15.8, 8.2);
    ctx.lineTo(13.7, 13.7);
    ctx.lineTo(8.2, 15.8);
    ctx.lineTo(10.3, 10.3);
    ctx.closePath();
    ctx.globalAlpha = 0.35;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.stroke();
  } else {
    // trophy
    ctx.beginPath();
    ctx.moveTo(7, 4);
    ctx.lineTo(17, 4);
    ctx.lineTo(17, 9);
    ctx.arc(12, 9, 5, 0, Math.PI, false);
    ctx.closePath();
    ctx.globalAlpha = 0.22;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(7, 6);
    ctx.lineTo(4, 6);
    ctx.lineTo(4, 8);
    ctx.arc(7, 8, 3, Math.PI, Math.PI / 2, true);
    ctx.moveTo(17, 6);
    ctx.lineTo(20, 6);
    ctx.lineTo(20, 8);
    ctx.arc(17, 8, 3, 0, Math.PI / 2, false);
    ctx.moveTo(12, 14);
    ctx.lineTo(12, 18);
    ctx.moveTo(8, 21);
    ctx.lineTo(16, 21);
    ctx.moveTo(10, 18);
    ctx.lineTo(14, 18);
    ctx.stroke();
  }
  ctx.restore();
}

export function renderMilestoneCardCanvas(data = {}, canvasFactory) {
  const { lang, palette, canvas, ctx } = initScorecardCanvas(data, canvasFactory);
  const isAmber = data.accent === 'amber';
  const badgeColor = isAmber ? palette.streakText : palette.accent;
  const badgeBg = isAmber ? palette.streakBg : palette.accentBg;

  drawPitchBackground(ctx, palette);
  drawBrandHeader(ctx, palette, _scPick({ en: 'MILESTONE', es: 'LOGRO', pt: 'CONQUISTA' }, lang));

  // Center glowing emblem medallion
  const cx = CARD_SIZE / 2;
  const cy = 365;
  ctx.save();
  if (typeof ctx.createRadialGradient === 'function') {
    const halo = ctx.createRadialGradient(cx, cy, 40, cx, cy, 175);
    halo.addColorStop(0, badgeBg);
    halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, 175, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(cx, cy, 112, 0, Math.PI * 2);
  ctx.fillStyle = badgeBg;
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = badgeColor;
  ctx.stroke();
  ctx.restore();

  drawMilestoneEmblem(ctx, data.icon || 'trophy', cx, cy, 62, badgeColor);

  // Unlocked pill
  const eyebrow = _scPick(
    { en: 'BADGE UNLOCKED', es: 'INSIGNIA DESBLOQUEADA', pt: 'DISTINTIVO DESBLOQUEADO' },
    lang
  );
  ctx.save();
  ctx.font = `700 22px ${FONT_MONO}`;
  const pillW = Math.min(
    CARD_SIZE - 160,
    Math.max(280, (ctx.measureText?.(eyebrow)?.width || 240) + 56)
  );
  drawBox(ctx, cx - pillW / 2, 515, pillW, 48, 24, badgeBg, badgeColor, 2);
  ctx.fillStyle = badgeColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(fitText(ctx, eyebrow, pillW - 36), cx, 540);
  ctx.restore();

  // Badge Title
  const titleText = String(
    data.title ||
      _scPick(
        { en: 'Milestone Unlocked', es: 'Logro Desbloqueado', pt: 'Conquista Desbloqueada' },
        lang
      )
  ).toUpperCase();
  ctx.save();
  ctx.fillStyle = palette.textPrimary;
  ctx.font = `800 72px ${FONT_DISPLAY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(fitText(ctx, titleText, CARD_SIZE - 190), cx, 632);
  ctx.restore();

  // Criteria subtitle
  const criteriaText = String(data.criteria || '');
  if (criteriaText) {
    ctx.save();
    ctx.fillStyle = palette.textSecondary;
    ctx.font = `500 30px ${FONT_BODY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fitText(ctx, criteriaText, CARD_SIZE - 210), cx, 704);
    ctx.restore();
  }

  // Stats metadata panel
  drawBox(ctx, 112, 766, CARD_SIZE - 224, 128, 24, palette.panelBg, palette.panelBorder, 2);
  const leftLabel = _scPick({ en: 'EARNED', es: 'OBTENIDO', pt: 'CONQUISTADO' }, lang);
  const leftVal = data.earnedLabel
    ? String(data.earnedLabel).replace(/^(?:Earned|Logrado el|Conquistado em|Obtido em)\s+/i, '')
    : _scPick({ en: 'Today', es: 'Hoy', pt: 'Hoje' }, lang);
  const rightLabel = _scPick({ en: 'TROPHY SHELF', es: 'VITRINA', pt: 'GALERIA' }, lang);
  const rightVal = `${data.unlockedCount ?? 1} / ${data.totalCount ?? 18}`;

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // Vertical divider
  ctx.fillStyle = palette.panelBorder;
  ctx.fillRect(cx - 1, 790, 2, 80);

  // Left stat
  ctx.fillStyle = palette.textMuted;
  ctx.font = `600 19px ${FONT_MONO}`;
  ctx.fillText(leftLabel, 112 + (CARD_SIZE - 224) * 0.25, 806);
  ctx.fillStyle = palette.textPrimary;
  ctx.font = `700 34px ${FONT_DISPLAY}`;
  ctx.fillText(fitText(ctx, leftVal, 340), 112 + (CARD_SIZE - 224) * 0.25, 852);

  // Right stat
  ctx.fillStyle = palette.textMuted;
  ctx.font = `600 19px ${FONT_MONO}`;
  ctx.fillText(rightLabel, 112 + (CARD_SIZE - 224) * 0.75, 806);
  ctx.fillStyle = badgeColor;
  ctx.font = `700 34px ${FONT_DISPLAY}`;
  ctx.fillText(rightVal, 112 + (CARD_SIZE - 224) * 0.75, 852);
  ctx.restore();

  // Branded footer
  const parsedTotalDailyModes = parseFiniteNumber(data.totalDailyModes);
  const milestoneModeCount =
    parsedTotalDailyModes !== null && parsedTotalDailyModes > 0
      ? Math.round(parsedTotalDailyModes)
      : getActiveDailyGameCount() || DEFAULT_DAILY_GAME_COUNT;
  ctx.save();
  ctx.fillStyle = palette.textMuted;
  ctx.font = `600 22px ${FONT_MONO}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(
    fitText(
      ctx,
      _scPick(
        {
          en: `PLAYMAKER.BEST · ALL ${milestoneModeCount} DAILY MODES`,
          es: `PLAYMAKER.BEST/ES · LOS ${milestoneModeCount} MODOS DIARIOS`,
          pt: `PLAYMAKER.BEST/PT · TODOS OS ${milestoneModeCount} MODOS DIÁRIOS`,
        },
        lang
      ),
      CARD_SIZE - 160
    ),
    cx,
    958
  );
  ctx.restore();

  return canvas;
}

export function renderAndShareMilestoneCard(data, opts) {
  return renderAndShareScorecard(renderMilestoneCardCanvas, data, opts);
}

function renderAndShareOpenChallengeScorecard(data, opts) {
  return renderAndShareScorecard(renderOpenChallengeScorecardCanvas, data, opts);
}

export function renderAndShareGlobalLeaderboardScorecard(data, opts) {
  return renderAndShareScorecard(renderGlobalLeaderboardScorecardCanvas, data, opts);
}

if (typeof globalThis !== 'undefined') {
  globalThis.FootyScorecardImage = {
    ensureScorecardFontsLoaded,
    getScorecardPalette,
    parseEmojiGridRows,
    resolveScorecardPuzzleLabel,
    renderGameScorecardCanvas,
    renderDailyScorecardCanvas,
    renderPassAndPlayScorecardCanvas,
    renderH2HScorecardCanvas,
    renderOpenChallengeScorecardCanvas,
    renderGlobalLeaderboardScorecardCanvas,
    renderMilestoneCardCanvas,
    buildGameScorecardPayload,
    buildH2HScorecardPayload,
    buildH2HShareText,
    buildOpenChallengeScorecardPayload,
    buildScorecardRenderSpec,
    createScorecardPreview,
    executeOpenChallengeImageShare,
    canvasToPngBlob,
    exportScorecardBlob,
    renderAndShareGameScorecard,
    renderAndShareDailyScorecard,
    renderAndSharePassAndPlayScorecard,
    renderAndShareH2HScorecard,
    renderAndShareOpenChallengeScorecard,
    renderAndShareGlobalLeaderboardScorecard,
    renderAndShareMilestoneCard,
  };
}
