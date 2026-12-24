// Zero-dependency Canvas 2D 1080x1080 PNG Scorecard Generator
// Loaded lazily on demand by share.js (ESM chunk) and footy-lobby.js (standalone ESM bundle).

const CARD_SIZE = 1080;
const FONT_DISPLAY =
  "'Barlow Condensed', 'Space Grotesk', 'Anton', system-ui, -apple-system, sans-serif";
const FONT_BODY = "'Space Grotesk', 'Inter', system-ui, -apple-system, sans-serif";
const FONT_MONO = "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, monospace";

export function getScorecardPalette(prefs) {
  const theme = prefs?.theme === 'light' ? 'light' : 'dark';
  const high = prefs?.contrast === 'high';
  const isLight = theme === 'light';

  if (isLight) {
    return {
      theme: 'light',
      highContrast: high,
      bgTop: '#f8fafc',
      bgBottom: '#e9eef5',
      pitchLine: high ? 'rgba(15, 23, 42, 0.12)' : 'rgba(15, 23, 42, 0.07)',
      glow: high ? 'rgba(245, 121, 58, 0.16)' : 'rgba(22, 163, 74, 0.14)',
      cardBg: '#ffffff',
      cardBorder: high ? '#0f172a' : 'rgba(15, 23, 42, 0.14)',
      panelBg: '#f1f5f9',
      panelBorder: high ? '#334155' : 'rgba(15, 23, 42, 0.12)',
      textPrimary: '#0f172a',
      textSecondary: '#334155',
      textMuted: '#475569',
      accent: high ? '#ea580c' : '#15803d',
      accentBg: high ? 'rgba(234, 88, 12, 0.14)' : 'rgba(21, 128, 61, 0.12)',
      accentText: '#ffffff',
      tileWin: high ? '#f97316' : '#22c55e',
      tileWinBorder: high ? '#c2410c' : '#15803d',
      tilePartial: high ? '#0284c7' : '#eab308',
      tilePartialBorder: high ? '#0369a1' : '#a16207',
      tileLoss: high ? '#b91c1c' : '#ef4444',
      tileLossBorder: high ? '#7f1d1d' : '#b91c1c',
      tileEmpty: '#cbd5e1',
      tileEmptyBorder: '#94a3b8',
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
    bgTop: '#0d1114',
    bgBottom: '#07090b',
    pitchLine: high ? 'rgba(255, 255, 255, 0.1)' : 'rgba(57, 255, 20, 0.06)',
    glow: high ? 'rgba(249, 115, 22, 0.18)' : 'rgba(57, 255, 20, 0.14)',
    cardBg: '#14181c',
    cardBorder: high ? 'rgba(255, 255, 255, 0.34)' : 'rgba(57, 255, 20, 0.24)',
    panelBg: '#1c2127',
    panelBorder: high ? 'rgba(255, 255, 255, 0.26)' : 'rgba(255, 255, 255, 0.1)',
    textPrimary: '#f8fafc',
    textSecondary: '#cbd5e1',
    textMuted: '#94a3b8',
    accent: high ? '#fb923c' : '#39ff14',
    accentBg: high ? 'rgba(249, 115, 22, 0.2)' : 'rgba(57, 255, 20, 0.14)',
    accentText: '#06120c',
    tileWin: high ? '#f97316' : '#22c55e',
    tileWinBorder: high ? '#fdba74' : '#4ade80',
    tilePartial: high ? '#38bdf8' : '#facc15',
    tilePartialBorder: high ? '#bae6fd' : '#fde047',
    tileLoss: high ? '#f43f5e' : '#ef4444',
    tileLossBorder: high ? '#fda4af' : '#f87171',
    tileEmpty: '#2b323b',
    tileEmptyBorder: '#475569',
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
  drawRoundedRect(ctx, 56, 56, CARD_SIZE - 112, CARD_SIZE - 112, 36);
  ctx.fillStyle = palette.cardBg;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = palette.cardBorder;
  ctx.stroke();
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
    ctx.font = `700 22px ${FONT_MONO}`;
    const tagW =
      typeof ctx.measureText === 'function'
        ? Math.max(120, Math.ceil(ctx.measureText(rightTag).width) + 40)
        : 180;
    const tagX = CARD_SIZE - 96 - tagW;
    drawRoundedRect(ctx, tagX, 102, tagW, 48, 24);
    ctx.fillStyle = palette.panelBg;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = palette.panelBorder;
    ctx.stroke();

    ctx.fillStyle = palette.textSecondary;
    ctx.textAlign = 'center';
    ctx.fillText(rightTag, tagX + tagW / 2, 127);
  }
  ctx.restore();
}

function drawFooter(ctx, palette, promptText) {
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
  ctx.fillText(fitText(ctx, promptText, 560), 96, CARD_SIZE - 104);

  ctx.textAlign = 'right';
  ctx.font = `700 26px ${FONT_MONO}`;
  ctx.fillStyle = palette.accent;
  ctx.fillText('playmaker.best', CARD_SIZE - 96, CARD_SIZE - 104);
  ctx.restore();
}

function drawTile(ctx, x, y, size, kind, palette) {
  const fillMap = {
    win: palette.tileWin,
    partial: palette.tilePartial,
    loss: palette.tileLoss,
    empty: palette.tileEmpty,
  };
  const borderMap = {
    win: palette.tileWinBorder,
    partial: palette.tilePartialBorder,
    loss: palette.tileLossBorder,
    empty: palette.tileEmptyBorder,
  };

  ctx.save();
  const radius =
    size >= 30 ? Math.max(10, Math.round(size * 0.2)) : Math.max(3, Math.round(size * 0.22));
  drawRoundedRect(ctx, x, y, size, size, radius);
  ctx.fillStyle = fillMap[kind] || palette.tileEmpty;
  ctx.fill();
  ctx.lineWidth = size < 24 ? 1.5 : 3;
  ctx.strokeStyle = borderMap[kind] || palette.tileEmptyBorder;
  ctx.stroke();

  // Subtle top bevel highlight
  if (size >= 20) {
    drawRoundedRect(ctx, x + 5, y + 5, size - 10, Math.max(6, Math.round(size * 0.16)), 6);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.fill();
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

export function renderGameScorecardCanvas(data, canvasFactory) {
  const opts = data || {};
  const isEs = opts.lang === 'es';
  const palette = getScorecardPalette(opts.displayPrefs);
  const canvas = createCanvasElement(canvasFactory);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize Canvas 2D context');
  }

  drawPitchBackground(ctx, palette);

  const puzzleNum = Number(opts.puzzleNum);
  const puzzleTag =
    Number.isInteger(puzzleNum) && puzzleNum > 0
      ? `#${puzzleNum}`
      : opts.dateStr || (isEs ? 'DIARIO' : 'DAILY');
  drawBrandHeader(ctx, palette, puzzleTag);

  let cursorY = 192;

  // Optional League Pack badge
  if (opts.leagueName) {
    ctx.save();
    ctx.font = `700 20px ${FONT_MONO}`;
    const leagueLabel = fitText(ctx, String(opts.leagueName).toUpperCase(), 620);
    const pillW =
      typeof ctx.measureText === 'function'
        ? Math.min(720, Math.ceil(ctx.measureText(leagueLabel).width) + 44)
        : 280;
    const pillX = (CARD_SIZE - pillW) / 2;
    drawRoundedRect(ctx, pillX, cursorY, pillW, 40, 20);
    ctx.fillStyle = palette.accentBg;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = palette.accent;
    ctx.stroke();

    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(leagueLabel, CARD_SIZE / 2, cursorY + 21);
    ctx.restore();
    cursorY += 56;
  }

  // Game Title
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 66px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.textPrimary;
  const gameTitle = fitText(
    ctx,
    String(opts.gameName || (isEs ? 'TRIVIA DE FÚTBOL' : 'PLAYMAKER')).toUpperCase(),
    860
  );
  ctx.fillText(gameTitle, CARD_SIZE / 2, cursorY + 34);
  cursorY += 76;

  // Optional Subtitle / Target Name
  if (opts.subtitle) {
    ctx.font = `600 28px ${FONT_BODY}`;
    ctx.fillStyle = palette.textSecondary;
    ctx.fillText(fitText(ctx, String(opts.subtitle), 840), CARD_SIZE / 2, cursorY + 14);
    cursorY += 46;
  }

  // Outcome Pill
  const outcome = opts.outcome || (opts.won ? 'win' : opts.isPartial ? 'partial' : 'loss');
  const outcomeLabel =
    outcome === 'win'
      ? isEs
        ? '¡VICTORIA!'
        : 'VICTORY!'
      : outcome === 'partial'
        ? isEs
          ? '¡GRAN ESFUERZO!'
          : 'SOLID EFFORT!'
        : isEs
          ? 'FIN DEL JUEGO'
          : 'GAME OVER';
  const outcomeColor =
    outcome === 'win'
      ? palette.tileWin
      : outcome === 'partial'
        ? palette.tilePartial
        : palette.tileLoss;

  ctx.font = `800 24px ${FONT_MONO}`;
  const badgeW =
    typeof ctx.measureText === 'function'
      ? Math.max(220, Math.ceil(ctx.measureText(outcomeLabel).width) + 56)
      : 260;
  drawRoundedRect(ctx, (CARD_SIZE - badgeW) / 2, cursorY + 6, badgeW, 46, 23);
  ctx.fillStyle = outcomeColor;
  ctx.fill();
  ctx.fillStyle = palette.theme === 'dark' && outcome !== 'loss' ? '#06120c' : '#ffffff';
  ctx.fillText(outcomeLabel, CARD_SIZE / 2, cursorY + 30);
  ctx.restore();
  cursorY += 78;

  // Central Emoji Tile Grid Panel
  const rows = parseEmojiGridRows(opts.emojiGrid);
  const hasRarity = Number.isFinite(Number(opts.rarityScore));
  const gridPanelHeight = hasRarity ? 228 : 292;
  const gridPanelY = cursorY;

  ctx.save();
  drawRoundedRect(ctx, 96, gridPanelY, CARD_SIZE - 192, gridPanelHeight, 26);
  ctx.fillStyle = palette.panelBg;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = palette.panelBorder;
  ctx.stroke();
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

  // Optional Rarity Badge for open-answer modes
  if (hasRarity) {
    const roundedRarity = Math.round(Number(opts.rarityScore));
    const rarityLabel = isEs ? 'RAREZA' : 'RARITY SCORE';
    const tierSuffix = opts.rarityTier ? ` · ${String(opts.rarityTier).toUpperCase()}` : '';
    const rarityText = `${rarityLabel}: ${roundedRarity}${tierSuffix}`;

    ctx.save();
    drawRoundedRect(ctx, 96, cursorY, CARD_SIZE - 192, 60, 18);
    ctx.fillStyle = palette.rarityBg;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = palette.rarityBorder;
    ctx.stroke();

    ctx.font = `700 24px ${FONT_MONO}`;
    ctx.fillStyle = palette.rarityText;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fitText(ctx, rarityText, CARD_SIZE - 230), CARD_SIZE / 2, cursorY + 31);
    ctx.restore();
    cursorY += 80;
  }

  // Stats Row (Score, Lives, optional Streak)
  const score = opts.score ?? 0;
  const maxScore = opts.maxScore ?? 10;
  const lives = opts.lives ?? 0;
  const streak = Number(opts.streak) || 0;
  const stats = [
    {
      label: isEs ? 'PUNTOS' : 'SCORE',
      value: `${score}/${maxScore}`,
      color: palette.accent,
    },
    {
      label: isEs ? 'VIDAS' : 'LIVES',
      value: `${lives}`,
      color: palette.textPrimary,
    },
  ];
  if (streak > 0) {
    stats.push({
      label: isEs ? 'RACHA' : 'STREAK',
      value: `${streak}`,
      color: palette.streakText,
    });
  }

  const statsY = Math.min(cursorY, CARD_SIZE - 266);
  const statsH = 104;
  ctx.save();
  drawRoundedRect(ctx, 96, statsY, CARD_SIZE - 192, statsH, 22);
  ctx.fillStyle = palette.panelBg;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = palette.panelBorder;
  ctx.stroke();

  const colW = (CARD_SIZE - 192) / stats.length;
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
    ctx.font = `800 44px ${FONT_DISPLAY}`;
    ctx.fillStyle = stat.color;
    ctx.fillText(stat.value, cx, statsY + 42);

    ctx.font = `700 17px ${FONT_MONO}`;
    ctx.fillStyle = palette.textMuted;
    ctx.fillText(stat.label, cx, statsY + 80);
  });
  ctx.restore();

  const challengePrompt = isEs ? '¿Puedes superar mi puntuación?' : 'Can you beat my score?';
  drawFooter(ctx, palette, challengePrompt);

  return canvas;
}

export function renderDailyScorecardCanvas(data, canvasFactory) {
  const opts = data || {};
  const isEs = opts.lang === 'es';
  const palette = getScorecardPalette(opts.displayPrefs);
  const canvas = createCanvasElement(canvasFactory);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize Canvas 2D context');
  }

  drawPitchBackground(ctx, palette);
  drawBrandHeader(ctx, palette, opts.dateStr || new Date().toISOString().slice(0, 10));

  // Title
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 58px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.textPrimary;
  ctx.fillText(isEs ? 'RESUMEN DIARIO' : 'DAILY SCORECARD', CARD_SIZE / 2, 212);

  const games = Array.isArray(opts.games) ? opts.games.slice(0, 12) : [];
  const total = opts.total || games.length || 12;
  const completed =
    typeof opts.completed === 'number'
      ? opts.completed
      : games.filter((g) => ['won', 'partial', 'loss'].includes(g?.status)).length;
  const arcadeStreak = Number(opts.arcadeStreak) || 0;

  // Completion + Streak pills
  const compText = isEs ? `${completed}/${total} COMPLETADOS` : `${completed}/${total} COMPLETED`;
  const streakText =
    arcadeStreak > 0
      ? arcadeStreak === 1
        ? isEs
          ? 'RACHA DE 1 DÍA'
          : '1-DAY STREAK'
        : isEs
          ? `RACHA DE ${arcadeStreak} DÍAS`
          : `${arcadeStreak}-DAY STREAK`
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

  drawRoundedRect(ctx, startPillX, 256, compW, 48, 24);
  ctx.fillStyle = palette.accentBg;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = palette.accent;
  ctx.stroke();
  ctx.fillStyle = palette.accent;
  ctx.fillText(compText, startPillX + compW / 2, 281);

  if (streakText) {
    const sx = startPillX + compW + gapPill;
    drawRoundedRect(ctx, sx, 256, streakW, 48, 24);
    ctx.fillStyle = palette.streakBg;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = palette.streakText;
    ctx.stroke();
    ctx.fillStyle = palette.streakText;
    ctx.fillText(streakText, sx + streakW / 2, 281);
  }
  ctx.restore();

  // 3x4 Grid of 12 Daily Game Tiles
  const cols = 3;
  const tileGapX = 20;
  const tileGapY = 20;
  const gridX = 96;
  const gridY = 336;
  const gridW = CARD_SIZE - 192;
  const tileW = Math.floor((gridW - tileGapX * (cols - 1)) / cols);
  const tileH = 126;

  const statusMeta = {
    won: {
      color: palette.tileWin,
      border: palette.tileWinBorder,
      label: isEs ? 'RESUELTO' : 'SOLVED',
      mark: '✓',
    },
    partial: {
      color: palette.tilePartial,
      border: palette.tilePartialBorder,
      label: isEs ? 'PARCIAL' : 'PARTIAL',
      mark: '⚡',
    },
    loss: {
      color: palette.tileLoss,
      border: palette.tileLossBorder,
      label: isEs ? 'FALLADO' : 'MISSED',
      mark: '✕',
    },
    unplayed: {
      color: palette.tileEmpty,
      border: palette.tileEmptyBorder,
      label: isEs ? 'PENDIENTE' : 'UNPLAYED',
      mark: '—',
    },
  };

  games.forEach((game, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = gridX + col * (tileW + tileGapX);
    const y = gridY + row * (tileH + tileGapY);
    const status = statusMeta[game?.status] ? game.status : 'unplayed';
    const meta = statusMeta[status];

    ctx.save();
    drawRoundedRect(ctx, x, y, tileW, tileH, 20);
    ctx.fillStyle = palette.panelBg;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = status === 'unplayed' ? palette.panelBorder : meta.border;
    ctx.stroke();

    // Left colored status bar
    drawRoundedRect(ctx, x + 14, y + 18, 12, tileH - 36, 6);
    ctx.fillStyle = meta.color;
    ctx.fill();

    // Status badge circle
    ctx.beginPath();
    ctx.arc(x + tileW - 30, y + 34, 15, 0, Math.PI * 2);
    ctx.fillStyle = meta.color;
    ctx.fill();
    ctx.font = `800 18px ${FONT_BODY}`;
    ctx.fillStyle =
      status === 'unplayed'
        ? palette.textPrimary
        : palette.theme === 'dark' && status !== 'loss'
          ? '#06120c'
          : '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(meta.mark, x + tileW - 30, y + 35);

    // Game Title
    ctx.textAlign = 'left';
    ctx.font = `700 24px ${FONT_BODY}`;
    ctx.fillStyle = palette.textPrimary;
    ctx.fillText(fitText(ctx, game?.title || game?.id || '', tileW - 92), x + 40, y + 48);

    // Status Label
    ctx.font = `700 16px ${FONT_MONO}`;
    ctx.fillStyle = status === 'unplayed' ? palette.textMuted : meta.color;
    ctx.fillText(meta.label, x + 40, y + 88);
    ctx.restore();
  });

  drawFooter(ctx, palette, isEs ? '12 juegos diarios de fútbol' : '12 daily football trivia games');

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
  const FileCtor = cfg.FileCtor || (typeof File !== 'undefined' ? File : null);

  if (
    nav &&
    typeof nav.share === 'function' &&
    typeof nav.canShare === 'function' &&
    typeof FileCtor === 'function'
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
  isEs = false,
} = {}) {
  const customLabel = String(puzzleLabel || '').trim();
  if (customLabel) return customLabel;

  const num = Number(puzzleNum);
  const hasValidNum = Number.isInteger(num) && num > 0;
  const hasLeague = Boolean(String(leagueName || '').trim());

  if (hasLeague) {
    if (hasValidNum) {
      return isEs ? `Reto #${num}` : `Puzzle #${num}`;
    }
    return isEs ? 'Reto del Pack' : 'Pack Puzzle';
  }

  if (hasValidNum) {
    return isEs ? `Reto Diario #${num}` : `Daily Puzzle #${num}`;
  }
  return isEs ? 'Reto Diario' : 'Daily Puzzle';
}

function drawLeaguePill(ctx, palette, leagueName, cursorY) {
  ctx.save();
  ctx.font = `700 20px ${FONT_MONO}`;
  const leagueLabel = fitText(ctx, String(leagueName).toUpperCase(), 620);
  const pillW =
    typeof ctx.measureText === 'function'
      ? Math.min(720, Math.ceil(ctx.measureText(leagueLabel).width) + 44)
      : 280;
  const pillX = (CARD_SIZE - pillW) / 2;
  drawRoundedRect(ctx, pillX, cursorY, pillW, 38, 19);
  ctx.fillStyle = palette.accentBg;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = palette.accent;
  ctx.stroke();

  ctx.fillStyle = palette.accent;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(leagueLabel, CARD_SIZE / 2, cursorY + 20);
  ctx.restore();
  return cursorY + 52;
}

export function renderPassAndPlayScorecardCanvas(data, canvasFactory) {
  const opts = data || {};
  const isEs = opts.lang === 'es';
  const palette = getScorecardPalette(opts.displayPrefs);
  const canvas = createCanvasElement(canvasFactory);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize Canvas 2D context');
  }

  const p1Raw = opts.p1 || {};
  const p2Raw = opts.p2 || {};
  const p1 = {
    name: cleanName(p1Raw.name, isEs ? 'Jugador 1' : 'Player 1'),
    score: Number(p1Raw.score) || 0,
    lives: Number(p1Raw.lives) || 0,
    maxLives: Number(p1Raw.maxLives) || Number(opts.livesPerPlayer) || 5,
  };
  const p2 = {
    name: cleanName(p2Raw.name, isEs ? 'Jugador 2' : 'Player 2'),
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
  drawBrandHeader(ctx, palette, isEs ? '2J PASAR Y JUGAR' : '2P PASS & PLAY');

  let cursorY = 188;

  if (String(opts.leagueName || '').trim()) {
    ctx.save();
    ctx.font = `700 20px ${FONT_MONO}`;
    const leagueLabel = fitText(ctx, String(opts.leagueName).toUpperCase(), 620);
    const pillW =
      typeof ctx.measureText === 'function'
        ? Math.min(720, Math.ceil(ctx.measureText(leagueLabel).width) + 44)
        : 280;
    const pillX = (CARD_SIZE - pillW) / 2;
    drawRoundedRect(ctx, pillX, cursorY, pillW, 40, 20);
    ctx.fillStyle = palette.accentBg;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = palette.accent;
    ctx.stroke();

    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(leagueLabel, CARD_SIZE / 2, cursorY + 21);
    ctx.restore();
    cursorY += 54;
  }

  // Game Title
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 62px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.textPrimary;
  const gameTitle = fitText(
    ctx,
    String(opts.gameName || (isEs ? 'TRIVIA DE FÚTBOL' : 'PLAYMAKER')).toUpperCase(),
    860
  );
  ctx.fillText(gameTitle, CARD_SIZE / 2, cursorY + 32);
  cursorY += 72;

  // Puzzle Label
  const puzzleLabel = resolveScorecardPuzzleLabel({
    puzzleLabel: opts.puzzleLabel,
    puzzleNum: opts.puzzleNum,
    leagueName: opts.leagueName,
    isEs,
  });
  ctx.font = `700 24px ${FONT_MONO}`;
  ctx.fillStyle = palette.textSecondary;
  ctx.fillText(fitText(ctx, puzzleLabel, 820), CARD_SIZE / 2, cursorY + 14);
  cursorY += 52;
  ctx.restore();

  // Winner / Draw Banner
  const winnerName = winnerIndex === 0 ? p1.name : winnerIndex === 1 ? p2.name : '';
  const bannerText = isDraw
    ? isEs
      ? '¡EMPATE!'
      : "IT'S A DRAW!"
    : isEs
      ? `¡GANA ${winnerName.toUpperCase()}!`
      : `${winnerName.toUpperCase()} WINS!`;
  const bannerAccent = isDraw ? drawAccent : winnerIndex === 0 ? p1Accent : p2Accent;
  const bannerFill = isDraw ? drawFill : winnerIndex === 0 ? p1Fill : p2Fill;

  ctx.save();
  ctx.font = `800 32px ${FONT_DISPLAY}`;
  const fittedBanner = fitText(ctx, bannerText, 760);
  const bannerW =
    typeof ctx.measureText === 'function'
      ? Math.min(820, Math.max(360, Math.ceil(ctx.measureText(fittedBanner).width) + 72))
      : 480;
  const bannerX = (CARD_SIZE - bannerW) / 2;
  drawRoundedRect(ctx, bannerX, cursorY, bannerW, 64, 32);
  ctx.fillStyle = bannerFill;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = bannerAccent;
  ctx.stroke();

  ctx.fillStyle = isDraw ? drawAccent : winnerIndex === 0 ? p1Text : p2Text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(fittedBanner, CARD_SIZE / 2, cursorY + 33);
  ctx.restore();
  cursorY += 76;

  const tiebreaker = !isDraw ? String(opts.tiebreaker || 'none') : 'none';
  const tiebreakerLabel =
    tiebreaker === 'lives'
      ? isEs
        ? 'DESEMPATE: MÁS VIDAS RESTANTES'
        : 'TIE-BREAKER: MORE LIVES LEFT'
      : tiebreaker === 'hints'
        ? isEs
          ? 'DESEMPATE: MENOS PISTAS USADAS'
          : 'TIE-BREAKER: FEWER HINTS USED'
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
  const cardGap = 36;
  const cardW = 426;
  const cardH = 310;
  const startX = (CARD_SIZE - (cardW * 2 + cardGap)) / 2;
  const players = [
    {
      data: p1,
      idx: 0,
      accent: p1Accent,
      text: p1Text,
      fill: p1Fill,
      fallbackTag: 'P1',
    },
    {
      data: p2,
      idx: 1,
      accent: p2Accent,
      text: p2Text,
      fill: p2Fill,
      fallbackTag: 'P2',
    },
  ];

  players.forEach((entry, i) => {
    const x = startX + i * (cardW + cardGap);
    const isWinner = !isDraw && winnerIndex === entry.idx;
    const tagText = isWinner
      ? isEs
        ? 'GANADOR'
        : 'WINNER'
      : isDraw
        ? isEs
          ? 'EMPATE'
          : 'DRAW'
        : entry.fallbackTag;

    ctx.save();
    drawRoundedRect(ctx, x, cursorY, cardW, cardH, 28);
    ctx.fillStyle = isWinner ? entry.fill : palette.panelBg;
    ctx.fill();
    ctx.lineWidth = isWinner ? 4 : 2;
    ctx.strokeStyle = isWinner ? entry.accent : palette.panelBorder;
    ctx.stroke();

    // Top tag pill
    ctx.font = `700 20px ${FONT_MONO}`;
    const tagW =
      typeof ctx.measureText === 'function'
        ? Math.max(116, Math.ceil(ctx.measureText(tagText).width) + 38)
        : 150;
    const tagX = x + (cardW - tagW) / 2;
    drawRoundedRect(ctx, tagX, cursorY + 26, tagW, 38, 19);
    ctx.fillStyle = isWinner ? entry.fill : palette.cardBg;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = isWinner ? entry.accent : palette.panelBorder;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = isWinner ? entry.text : palette.textMuted;
    ctx.fillText(tagText, x + cardW / 2, cursorY + 46);

    // Player Name
    ctx.font = `800 34px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.textPrimary;
    ctx.fillText(
      fitText(ctx, entry.data.name.toUpperCase(), cardW - 44),
      x + cardW / 2,
      cursorY + 112
    );

    // Score
    ctx.font = `800 92px ${FONT_MONO}`;
    ctx.fillStyle = isWinner ? entry.text : palette.textPrimary;
    ctx.fillText(String(entry.data.score), x + cardW / 2, cursorY + 196);

    // Remaining Lives
    const livesLabel = isEs
      ? `Vidas: ${entry.data.lives}/${entry.data.maxLives}`
      : `Lives: ${entry.data.lives}/${entry.data.maxLives}`;
    ctx.font = `700 22px ${FONT_MONO}`;
    ctx.fillStyle = palette.textSecondary;
    ctx.fillText(livesLabel, x + cardW / 2, cursorY + 270);
    ctx.restore();
  });

  // Center VS Medallion
  ctx.save();
  const vsX = CARD_SIZE / 2;
  const vsY = cursorY + cardH / 2;
  ctx.beginPath();
  ctx.arc(vsX, vsY, 34, 0, Math.PI * 2);
  ctx.fillStyle = palette.cardBg;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = palette.cardBorder;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 24px ${FONT_MONO}`;
  ctx.fillStyle = palette.textPrimary;
  ctx.fillText('VS', vsX, vsY + 1);
  ctx.restore();

  // Cumulative Series Tally Pill
  const series = opts.series && typeof opts.series === 'object' ? opts.series : null;
  const sP1 = Number(series?.p1Wins) || 0;
  const sP2 = Number(series?.p2Wins) || 0;
  const sDraws = Number(series?.draws) || 0;
  if (sP1 + sP2 + sDraws > 0) {
    const seriesY = cursorY + cardH + 26;
    const seriesLabel = isEs
      ? `SERIE: ${p1.name.toUpperCase()} ${sP1} – ${sP2} ${p2.name.toUpperCase()}${sDraws > 0 ? ` · ${sDraws}E` : ''}`
      : `SERIES: ${p1.name.toUpperCase()} ${sP1} – ${sP2} ${p2.name.toUpperCase()}${sDraws > 0 ? ` · ${sDraws}D` : ''}`;
    ctx.save();
    ctx.font = `700 22px ${FONT_MONO}`;
    const fittedSeries = fitText(ctx, seriesLabel, 780);
    const pillW =
      typeof ctx.measureText === 'function'
        ? Math.min(860, Math.max(320, Math.ceil(ctx.measureText(fittedSeries).width) + 56))
        : 520;
    const pillX = (CARD_SIZE - pillW) / 2;
    drawRoundedRect(ctx, pillX, seriesY, pillW, 48, 24);
    ctx.fillStyle = palette.panelBg;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = palette.panelBorder;
    ctx.stroke();

    ctx.fillStyle = palette.textPrimary;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fittedSeries, CARD_SIZE / 2, seriesY + 25);
    ctx.restore();
  }

  drawFooter(
    ctx,
    palette,
    isEs ? 'Duelo Local 2 Jugadores · Pasar y Jugar' : '2-Player Local Match · Pass & Play'
  );

  return canvas;
}

export function renderH2HScorecardCanvas(data, canvasFactory) {
  const opts = data || {};
  const isEs = opts.lang === 'es';
  const palette = getScorecardPalette(opts.displayPrefs);
  const canvas = createCanvasElement(canvasFactory);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize Canvas 2D context');
  }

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
    const showLives =
      raw.showLives !== false && raw.lives != null && Number.isFinite(Number(raw.lives));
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

  const you = normalizeSide(youRaw, isEs ? 'Tú' : 'You');
  const challenger = normalizeSide(chRaw, isEs ? 'Amigo' : 'Friend');

  const isLight = palette.theme === 'light';
  const winFill = isLight ? 'rgba(21, 128, 61, 0.12)' : 'rgba(34, 197, 94, 0.16)';
  const hcWinFill = isLight ? 'rgba(234, 88, 12, 0.14)' : 'rgba(249, 115, 22, 0.18)';
  const tieFill = isLight ? 'rgba(202, 138, 4, 0.14)' : 'rgba(250, 204, 21, 0.16)';
  const hcTieFill = isLight ? 'rgba(2, 132, 199, 0.14)' : 'rgba(56, 189, 248, 0.18)';
  const lossFill = isLight ? 'rgba(185, 28, 28, 0.12)' : 'rgba(239, 68, 68, 0.16)';

  const verdictStyle =
    verdict === 'win'
      ? {
          accent: palette.tileWin,
          border: palette.tileWinBorder,
          fill: palette.highContrast ? hcWinFill : winFill,
          text: isLight ? palette.tileWinBorder : palette.tileWinBorder,
        }
      : verdict === 'tie'
        ? {
            accent: palette.tilePartial,
            border: palette.tilePartialBorder,
            fill: palette.highContrast ? hcTieFill : tieFill,
            text: isLight ? palette.tilePartialBorder : palette.tilePartialBorder,
          }
        : {
            accent: palette.tileLoss,
            border: palette.tileLossBorder,
            fill: lossFill,
            text: isLight ? palette.tileLossBorder : palette.tileLossBorder,
          };

  drawPitchBackground(ctx, palette);
  drawBrandHeader(ctx, palette, isEs ? 'DUELO AMIGO' : 'FRIEND H2H');

  let cursorY = 180;

  if (String(opts.leagueName || '').trim()) {
    cursorY = drawLeaguePill(ctx, palette, opts.leagueName, cursorY);
  }

  // Game Title
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 58px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.textPrimary;
  const gameTitle = fitText(
    ctx,
    String(opts.gameName || (isEs ? 'TRIVIA DE FÚTBOL' : 'PLAYMAKER')).toUpperCase(),
    860
  );
  ctx.fillText(gameTitle, CARD_SIZE / 2, cursorY + 30);
  cursorY += 66;

  // Puzzle Label
  const puzzleLabel = resolveScorecardPuzzleLabel({
    puzzleLabel: opts.puzzleLabel,
    puzzleNum: opts.puzzleNum,
    leagueName: opts.leagueName,
    isEs,
  });
  ctx.font = `700 22px ${FONT_MONO}`;
  ctx.fillStyle = palette.textSecondary;
  ctx.fillText(fitText(ctx, puzzleLabel, 820), CARD_SIZE / 2, cursorY + 12);
  cursorY += 42;
  ctx.restore();

  // Verdict Banner
  const chUpper = challenger.name.toUpperCase();
  const bannerText =
    verdict === 'tie'
      ? isEs
        ? '¡EMPATE!'
        : "IT'S A TIE!"
      : verdict === 'win'
        ? challenger.hasCustomName
          ? isEs
            ? `¡SUPERASTE A ${chUpper}!`
            : `YOU BEAT ${chUpper}!`
          : isEs
            ? '¡GANASTE EL RETO!'
            : 'YOU WON THE CHALLENGE!'
        : challenger.hasCustomName
          ? isEs
            ? `¡GANA ${chUpper}!`
            : `${chUpper} WINS!`
          : isEs
            ? '¡TE SUPERARON!'
            : 'CHALLENGER WINS!';

  ctx.save();
  ctx.font = `800 32px ${FONT_DISPLAY}`;
  const fittedBanner = fitText(ctx, bannerText, 780);
  const bannerW =
    typeof ctx.measureText === 'function'
      ? Math.min(840, Math.max(380, Math.ceil(ctx.measureText(fittedBanner).width) + 72))
      : 520;
  const bannerX = (CARD_SIZE - bannerW) / 2;
  drawRoundedRect(ctx, bannerX, cursorY, bannerW, 60, 30);
  ctx.fillStyle = verdictStyle.fill;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = verdictStyle.border;
  ctx.stroke();

  ctx.fillStyle = verdictStyle.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(fittedBanner, CARD_SIZE / 2, cursorY + 31);
  ctx.restore();
  cursorY += 76;

  // Optional Tie-Breaker Pill
  if (tieBreaker && verdict !== 'tie') {
    const tbLabel =
      tieBreaker === 'rarity'
        ? verdict === 'win'
          ? isEs
            ? 'GANADO POR RAREZA'
            : 'WON ON RARITY'
          : isEs
            ? 'PERDIDO POR RAREZA'
            : 'LOST ON RARITY'
        : verdict === 'win'
          ? isEs
            ? 'GANADO POR TIEMPO'
            : 'WON ON TIME'
          : isEs
            ? 'PERDIDO POR TIEMPO'
            : 'LOST ON TIME';

    ctx.save();
    ctx.font = `700 19px ${FONT_MONO}`;
    const tbText = fitText(ctx, tbLabel, 560);
    const tbW =
      typeof ctx.measureText === 'function'
        ? Math.min(620, Math.max(240, Math.ceil(ctx.measureText(tbText).width) + 44))
        : 320;
    const tbX = (CARD_SIZE - tbW) / 2;
    drawRoundedRect(ctx, tbX, cursorY, tbW, 36, 18);
    ctx.fillStyle = tieBreaker === 'rarity' ? palette.rarityBg : palette.panelBg;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = tieBreaker === 'rarity' ? palette.rarityBorder : palette.panelBorder;
    ctx.stroke();

    ctx.fillStyle = tieBreaker === 'rarity' ? palette.rarityText : palette.textSecondary;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tbText, CARD_SIZE / 2, cursorY + 19);
    ctx.restore();
    cursorY += 52;
  } else {
    cursorY += 12;
  }

  // Side-by-side Player Stat Cards
  const cardGap = 36;
  const cardW = 426;
  const maxCardBottom = CARD_SIZE - 172;
  const cardH = Math.min(392, Math.max(330, maxCardBottom - cursorY));
  const startX = (CARD_SIZE - (cardW * 2 + cardGap)) / 2;

  const sides = [
    {
      side: you,
      isWinner: verdict === 'win',
      fallbackTag: isEs ? 'TÚ' : 'YOU',
      accent: palette.tileWin,
      border: palette.tileWinBorder,
      fill: palette.highContrast ? hcWinFill : winFill,
    },
    {
      side: challenger,
      isWinner: verdict === 'loss',
      fallbackTag: isEs ? 'RIVAL' : 'CHALLENGER',
      accent: palette.tileLoss,
      border: palette.tileLossBorder,
      fill: lossFill,
    },
  ];

  sides.forEach((entry, i) => {
    const x = startX + i * (cardW + cardGap);
    const tagText = entry.isWinner
      ? isEs
        ? 'GANADOR'
        : 'WINNER'
      : verdict === 'tie'
        ? isEs
          ? 'EMPATE'
          : 'TIE'
        : entry.fallbackTag;

    ctx.save();
    drawRoundedRect(ctx, x, cursorY, cardW, cardH, 28);
    ctx.fillStyle = entry.isWinner ? entry.fill : palette.panelBg;
    ctx.fill();
    ctx.lineWidth = entry.isWinner ? 4 : 2;
    ctx.strokeStyle = entry.isWinner ? entry.border : palette.panelBorder;
    ctx.stroke();

    // Top role/status pill
    ctx.font = `700 19px ${FONT_MONO}`;
    const tagW =
      typeof ctx.measureText === 'function'
        ? Math.max(120, Math.ceil(ctx.measureText(tagText).width) + 36)
        : 160;
    const tagX = x + (cardW - tagW) / 2;
    drawRoundedRect(ctx, tagX, cursorY + 24, tagW, 36, 18);
    ctx.fillStyle = entry.isWinner ? entry.fill : palette.cardBg;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = entry.isWinner ? entry.border : palette.panelBorder;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = entry.isWinner ? entry.border : palette.textMuted;
    ctx.fillText(tagText, x + cardW / 2, cursorY + 43);

    // Player Name
    ctx.font = `800 32px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.textPrimary;
    ctx.fillText(
      fitText(ctx, entry.side.name.toUpperCase(), cardW - 44),
      x + cardW / 2,
      cursorY + 100
    );

    // Formatted Score
    const scoreFontSize = entry.side.scoreText.length > 6 ? 46 : 68;
    ctx.font = `800 ${scoreFontSize}px ${FONT_MONO}`;
    ctx.fillStyle = entry.isWinner ? entry.border : palette.textPrimary;
    ctx.fillText(fitText(ctx, entry.side.scoreText, cardW - 40), x + cardW / 2, cursorY + 174);

    // Secondary stats lines (Lives, Rarity, Solve Time)
    const statLines = [];
    if (entry.side.showLives) {
      statLines.push(isEs ? `Vidas: ${entry.side.lives}` : `Lives: ${entry.side.lives}`);
    }
    if (entry.side.rarityScore !== null) {
      statLines.push(
        isEs ? `Rareza: ${entry.side.rarityScore}` : `Rarity: ${entry.side.rarityScore}`
      );
    }
    if (entry.side.solveTimeSec !== null) {
      const formattedTime = formatTimeSec(entry.side.solveTimeSec);
      if (formattedTime) {
        statLines.push(isEs ? `Tiempo: ${formattedTime}` : `Time: ${formattedTime}`);
      }
    }

    if (statLines.length > 0) {
      const statsTop = cursorY + 236;
      const availableH = cardH - 256;
      const lineStep = Math.min(36, Math.max(28, Math.floor(availableH / statLines.length)));
      ctx.font = `700 21px ${FONT_MONO}`;
      statLines.forEach((line, idx) => {
        ctx.fillStyle = idx === 0 ? palette.textSecondary : palette.textMuted;
        ctx.fillText(fitText(ctx, line, cardW - 44), x + cardW / 2, statsTop + idx * lineStep);
      });
    }
    ctx.restore();
  });

  // Center VS Medallion
  ctx.save();
  const vsX = CARD_SIZE / 2;
  const vsY = cursorY + cardH / 2;
  ctx.beginPath();
  ctx.arc(vsX, vsY, 34, 0, Math.PI * 2);
  ctx.fillStyle = palette.cardBg;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = palette.cardBorder;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 24px ${FONT_MONO}`;
  ctx.fillStyle = palette.textPrimary;
  ctx.fillText('VS', vsX, vsY + 1);
  ctx.restore();

  drawFooter(
    ctx,
    palette,
    isEs ? 'Reto Amigo · ¿Puedes superarlo?' : 'Friend Challenge · Can you beat it?'
  );

  return canvas;
}

export function renderOpenChallengeScorecardCanvas(data, canvasFactory) {
  const opts = data || {};
  const isEs = opts.lang === 'es';
  const palette = getScorecardPalette(opts.displayPrefs);
  const canvas = createCanvasElement(canvasFactory);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize Canvas 2D context');
  }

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
      playerName: cleanName(row?.playerName || row?.name, isEs ? 'Jugador' : 'Player'),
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

  const totalPlayers = Number.isFinite(Number(opts.totalPlayers))
    ? Math.max(0, Math.round(Number(opts.totalPlayers)))
    : normalized.length;
  const solvedPct = Number.isFinite(Number(opts.solvedPct))
    ? Math.max(0, Math.min(100, Math.round(Number(opts.solvedPct))))
    : totalPlayers > 0
      ? Math.round((normalized.filter((r) => r.outcome === 'win').length / normalized.length) * 100)
      : 0;
  const bestTimeStr =
    String(opts.bestTimeStr || '').trim() ||
    formatTimeSec(opts.bestTimeSec) ||
    (() => {
      const times = rawEntries
        .map((r) => Number(r?.solveTimeSec))
        .filter((t) => Number.isFinite(t) && t > 0);
      return times.length ? formatTimeSec(Math.min(...times)) : '—';
    })();

  drawPitchBackground(ctx, palette);
  drawBrandHeader(ctx, palette, isEs ? 'RETO ABIERTO' : 'OPEN CHALLENGE');

  let cursorY = 176;

  if (String(opts.leagueName || '').trim()) {
    cursorY = drawLeaguePill(ctx, palette, opts.leagueName, cursorY);
  }

  // Game Title
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 54px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.textPrimary;
  const gameTitle = fitText(
    ctx,
    String(opts.gameName || (isEs ? 'TRIVIA DE FÚTBOL' : 'PLAYMAKER')).toUpperCase(),
    860
  );
  ctx.fillText(gameTitle, CARD_SIZE / 2, cursorY + 28);
  cursorY += 60;

  // Puzzle Label + Creator Subtitle
  const puzzleLabel = resolveScorecardPuzzleLabel({
    puzzleLabel: opts.puzzleLabel,
    puzzleNum: opts.puzzleNum,
    leagueName: opts.leagueName,
    isEs,
  });
  const creatorClean = cleanName(opts.creatorName, '');
  const subtitle = creatorClean
    ? `${puzzleLabel} · ${isEs ? `Creado por ${creatorClean}` : `Created by ${creatorClean}`}`
    : puzzleLabel;
  ctx.font = `700 21px ${FONT_MONO}`;
  ctx.fillStyle = palette.textSecondary;
  ctx.fillText(fitText(ctx, subtitle, 860), CARD_SIZE / 2, cursorY + 12);
  cursorY += 40;
  ctx.restore();

  // Summary Metrics Strip (Players, Solved %, Best Time)
  const stripX = 96;
  const stripW = CARD_SIZE - 192;
  const metricGap = 18;
  const metricW = Math.floor((stripW - metricGap * 2) / 3);
  const metricH = 82;
  const metrics = [
    { val: String(totalPlayers), lbl: isEs ? 'JUGADORES' : 'PLAYERS' },
    { val: `${solvedPct}%`, lbl: isEs ? 'RESUELTOS' : 'SOLVED' },
    { val: bestTimeStr, lbl: isEs ? 'MEJOR TIEMPO' : 'BEST TIME' },
  ];

  metrics.forEach((m, i) => {
    const mx = stripX + i * (metricW + metricGap);
    ctx.save();
    drawRoundedRect(ctx, mx, cursorY, metricW, metricH, 18);
    ctx.fillStyle = palette.panelBg;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = palette.panelBorder;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 32px ${FONT_MONO}`;
    ctx.fillStyle = palette.textPrimary;
    ctx.fillText(fitText(ctx, m.val, metricW - 24), mx + metricW / 2, cursorY + 32);

    ctx.font = `700 15px ${FONT_MONO}`;
    ctx.fillStyle = palette.textMuted;
    ctx.fillText(fitText(ctx, m.lbl, metricW - 20), mx + metricW / 2, cursorY + 62);
    ctx.restore();
  });
  cursorY += metricH + 22;

  const challengeCode = cleanChallengeCode(opts.challengeId);

  // Empty Board vs Top-5 Leaderboard (+ Optional Pinned Row)
  if (topRows.length === 0) {
    const emptyH = 330;
    ctx.save();
    drawRoundedRect(ctx, stripX, cursorY, stripW, emptyH, 28);
    ctx.fillStyle = palette.panelBg;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = palette.panelBorder;
    ctx.stroke();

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
        isEs ? 'ESPERANDO LA PRIMERA PUNTUACIÓN' : 'WAITING FOR THE FIRST SCORE',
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
        isEs
          ? 'Comparte este reto para competir en la clasificación grupal'
          : 'Share this challenge to start the group leaderboard',
        stripW - 80
      ),
      CARD_SIZE / 2,
      cursorY + 216
    );

    if (challengeCode) {
      const codeText = isEs ? `CÓDIGO: ${challengeCode}` : `CODE: ${challengeCode}`;
      ctx.font = `700 22px ${FONT_MONO}`;
      const codeW =
        typeof ctx.measureText === 'function'
          ? Math.max(220, Math.ceil(ctx.measureText(codeText).width) + 48)
          : 280;
      const codeX = (CARD_SIZE - codeW) / 2;
      drawRoundedRect(ctx, codeX, cursorY + 256, codeW, 44, 22);
      ctx.fillStyle = palette.accentBg;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = palette.accent;
      ctx.stroke();
      ctx.fillStyle = palette.accent;
      ctx.fillText(codeText, CARD_SIZE / 2, cursorY + 279);
    }
    ctx.restore();
  } else {
    const medalColors = {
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

    const drawLeaderboardRow = (row, y) => {
      const rowH = 64;
      const isMe = row.isCurrentPlayer;
      ctx.save();
      drawRoundedRect(ctx, stripX, y, stripW, rowH, 18);
      ctx.fillStyle = isMe ? palette.accentBg : palette.panelBg;
      ctx.fill();
      ctx.lineWidth = isMe ? 3 : 2;
      ctx.strokeStyle = isMe ? palette.accent : palette.panelBorder;
      ctx.stroke();

      // Rank Medal Pill (#1-#5 or #N)
      const rankStr = `#${row.rank}`;
      const medal = medalColors[row.rank] || {
        bg: palette.cardBg,
        border: palette.panelBorder,
        text: palette.textSecondary,
      };
      const rankPillW = rankStr.length > 2 ? 78 : 66;
      drawRoundedRect(ctx, stripX + 14, y + 12, rankPillW, 40, 12);
      ctx.fillStyle = medal.bg;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = medal.border;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `800 22px ${FONT_MONO}`;
      ctx.fillStyle = medal.text;
      ctx.fillText(rankStr, stripX + 14 + rankPillW / 2, y + 33);

      // Right Side: Time + Score Badge
      const timeX = stripX + stripW - 22;
      ctx.textAlign = 'right';
      ctx.font = `700 21px ${FONT_MONO}`;
      ctx.fillStyle = palette.textSecondary;
      ctx.fillText(row.timeStr, timeX, y + 33);

      const scoreBadgeW = 148;
      const scoreBadgeX = stripX + stripW - 118 - scoreBadgeW;
      const outcomeStyle =
        row.outcome === 'win'
          ? {
              bg: isLight ? 'rgba(21, 128, 61, 0.14)' : 'rgba(34, 197, 94, 0.18)',
              border: palette.tileWinBorder,
              text: palette.tileWinBorder,
            }
          : row.outcome === 'partial'
            ? {
                bg: isLight ? 'rgba(202, 138, 4, 0.14)' : 'rgba(250, 204, 21, 0.16)',
                border: palette.tilePartialBorder,
                text: palette.tilePartialBorder,
              }
            : {
                bg: isLight ? 'rgba(185, 28, 28, 0.12)' : 'rgba(239, 68, 68, 0.16)',
                border: palette.tileLossBorder,
                text: palette.tileLossBorder,
              };
      drawRoundedRect(ctx, scoreBadgeX, y + 12, scoreBadgeW, 40, 12);
      ctx.fillStyle = outcomeStyle.bg;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = outcomeStyle.border;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.font = `800 21px ${FONT_MONO}`;
      ctx.fillStyle = outcomeStyle.text;
      ctx.fillText(
        fitText(ctx, row.scoreText, scoreBadgeW - 18),
        scoreBadgeX + scoreBadgeW / 2,
        y + 33
      );

      // Player Name + Optional YOU / HOST Pill
      const nameX = stripX + 26 + rankPillW;
      const badgeLabel = isMe
        ? isEs
          ? 'TÚ'
          : 'YOU'
        : row.isHost
          ? isEs
            ? 'ANFITRIÓN'
            : 'HOST'
          : '';
      const badgeReserve = badgeLabel ? (badgeLabel.length > 4 ? 124 : 78) : 0;
      const maxNameW = Math.max(120, scoreBadgeX - nameX - 20 - badgeReserve);

      ctx.textAlign = 'left';
      ctx.font = `800 28px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.textPrimary;
      const fittedName = fitText(ctx, row.playerName, maxNameW);
      ctx.fillText(fittedName, nameX, y + 33);

      if (badgeLabel) {
        const measuredNameW =
          typeof ctx.measureText === 'function'
            ? Math.min(maxNameW, Math.ceil(ctx.measureText(fittedName).width))
            : Math.min(maxNameW, fittedName.length * 14);
        ctx.font = `800 15px ${FONT_MONO}`;
        const pillW =
          typeof ctx.measureText === 'function'
            ? Math.max(54, Math.ceil(ctx.measureText(badgeLabel).width) + 22)
            : 68;
        const pillX = nameX + measuredNameW + 12;
        drawRoundedRect(ctx, pillX, y + 18, pillW, 28, 14);
        ctx.fillStyle = isMe ? palette.accent : palette.cardBg;
        ctx.fill();
        if (!isMe) {
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = palette.panelBorder;
          ctx.stroke();
        }
        ctx.textAlign = 'center';
        ctx.fillStyle = isMe ? palette.accentText : palette.textSecondary;
        ctx.fillText(badgeLabel, pillX + pillW / 2, y + 33);
      }

      ctx.restore();
    };

    const rowGap = 10;
    const rowH = 64;
    topRows.forEach((row, idx) => {
      drawLeaderboardRow(row, cursorY + idx * (rowH + rowGap));
    });
    cursorY += topRows.length * (rowH + rowGap);

    if (pinnedRow) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `800 20px ${FONT_MONO}`;
      ctx.fillStyle = palette.textMuted;
      ctx.fillText('•  •  •', CARD_SIZE / 2, cursorY + 8);
      ctx.restore();
      cursorY += 22;
      drawLeaderboardRow(pinnedRow, cursorY);
    }
  }

  const footerPrompt = challengeCode
    ? isEs
      ? `Código ${challengeCode} · Únete al Reto Abierto`
      : `Code ${challengeCode} · Join the Open Challenge`
    : isEs
      ? 'Reto Abierto · ¿Puedes liderar la tabla?'
      : 'Open Challenge · Can you top the board?';

  drawFooter(ctx, palette, footerPrompt);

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
  const isEs = lang === 'es';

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
    return {
      scoreText: `${Number(score) || 0}/${maxVal}`,
      showLives: lives != null && Number.isFinite(Number(lives)),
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
        isEs,
      }),
      leagueName,
      verdict: explicit.verdict || 'tie',
      tieBreaker: explicit.tieBreaker || '',
      you: explicit.you,
      challenger: explicit.challenger,
      lang,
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
    explicit?.playerName || comparison.playerName || defaultPlayerName || (isEs ? 'Tú' : 'You');

  return {
    gameId: resolvedGameId,
    gameName,
    puzzleNum: resolvedPuzzleNum,
    puzzleLabel: resolveScorecardPuzzleLabel({
      puzzleLabel: explicit?.puzzleLabel,
      puzzleNum: resolvedPuzzleNum,
      leagueName,
      isEs,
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

export function buildH2HShareText(h2h, shareUrl, isEs) {
  const numSuffix = h2h.puzzleNum ? ` #${h2h.puzzleNum}` : '';
  const chName = h2h.challenger?.name || (isEs ? 'Amigo' : 'Friend');
  const verdictLine =
    h2h.verdict === 'tie'
      ? isEs
        ? '¡Empate!'
        : "It's a tie!"
      : h2h.verdict === 'win'
        ? h2h.challenger?.name
          ? isEs
            ? `¡Superaste a ${chName}!`
            : `You beat ${chName}!`
          : isEs
            ? '¡Ganaste el reto!'
            : 'You won the challenge!'
        : h2h.challenger?.name
          ? isEs
            ? `¡Gana ${chName}!`
            : `${chName} wins!`
          : isEs
            ? '¡Te superaron!'
            : 'Challenger wins!';
  const youName = h2h.you?.name || (isEs ? 'Tú' : 'You');
  const header = isEs
    ? `⚽ Playmaker Duelo · ${h2h.gameName}${numSuffix}`
    : `⚽ Playmaker H2H · ${h2h.gameName}${numSuffix}`;
  const scoreLine = `${youName}: ${h2h.you?.scoreText || ''} vs ${chName}: ${h2h.challenger?.scoreText || ''}`;
  return [header, verdictLine, scoreLine, shareUrl ? `🔗 ${shareUrl}` : '']
    .filter(Boolean)
    .join('\n');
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
  const isEs = lang === 'es';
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
    .map((r) => Number(r.solveTimeSec))
    .filter((t) => Number.isFinite(t) && t > 0);
  const bestTimeSec = timed.length ? Math.min(...timed) : 0;
  const currentPlayerRow = mappedRows.find((r) => r.isCurrentPlayer && r.rank > 5) || null;
  const numSuffix = resolvedPuzzleNum ? ` #${resolvedPuzzleNum}` : '';

  return {
    payload: {
      gameId: resolvedGameId,
      gameName,
      puzzleNum: resolvedPuzzleNum,
      puzzleLabel: resolveScorecardPuzzleLabel({
        puzzleLabel: opts.puzzleLabel,
        puzzleNum: resolvedPuzzleNum,
        leagueName,
        isEs,
      }),
      leagueName,
      creatorName: challenge.creatorName || '',
      challengeId: challenge.id || '',
      totalPlayers,
      solvedPct,
      bestTimeSec,
      entries: mappedRows.slice(0, 5),
      currentPlayerRow,
      lang,
      displayPrefs,
    },
    title: isEs
      ? `Playmaker Reto Abierto · ${gameName}${numSuffix}`
      : `Playmaker Open Challenge · ${gameName}${numSuffix}`,
    text: isEs
      ? `🏆 Reto Abierto de Playmaker · ${gameName}${numSuffix}\n¡Únete y mira tu puesto en la tabla!\n🔗 ${shareUrl}`
      : `🏆 Playmaker Open Challenge · ${gameName}${numSuffix}\nJoin and see where you rank!\n🔗 ${shareUrl}`,
  };
}

export function buildGameScorecardPayload({
  opts = {},
  resolvedGameId,
  resolvedPuzzleNum,
  lang = 'en',
  gameName,
  leagueName = '',
  emojiGrid = '',
  rarityTier = '',
  displayPrefs = null,
}) {
  const isEs = lang === 'es';
  const score = opts.score ?? 0;
  const maxScore = opts.maxScore ?? 10;
  const won = !!opts.won;
  const outcome = opts.outcome || (won ? 'win' : opts.isPartial ? 'partial' : 'loss');
  const isPartial = outcome === 'partial';
  const lives = opts.lives ?? 0;

  const isRarityMode = ['passport_fc', 'this_and_that', 'anyone_but', 'player_chain'].includes(
    resolvedGameId
  );
  const rarityScore =
    isRarityMode && Number.isFinite(Number(opts.rarityScore))
      ? Math.round(Number(opts.rarityScore))
      : undefined;

  let streak = Number(opts.streak) || 0;
  if (!streak && resolvedGameId && typeof window !== 'undefined' && window.FootyUI?.FootyStorage) {
    try {
      streak = Number(new window.FootyUI.FootyStorage(resolvedGameId).getStats()?.streak) || 0;
    } catch (_) {}
  }

  const rawSubtitle = (opts.targetName || '').trim();
  let subtitle = rawSubtitle;
  if (resolvedGameId === 'transfer_destination') {
    subtitle = isEs
      ? `Trayectoria del Jugador (${maxScore} Fichajes)`
      : `Mystery Player Career Path (${maxScore} Transfers)`;
  } else if (resolvedGameId === 'club_connect') {
    subtitle = isEs ? 'Conexión de Club Misterioso' : 'Mystery Club Connection';
  } else if (resolvedGameId === 'player_chain') {
    subtitle = isEs
      ? `Cadena de Compañeros (${maxScore} Pasos)`
      : `Teammate Chain (${maxScore} Steps)`;
  } else if (resolvedGameId === 'played_with') {
    subtitle = isEs ? 'Compañeros del Jugador Misterioso' : 'Mystery Player Teammates';
  } else if (
    resolvedGameId === 'this_and_that' &&
    (!rawSubtitle || /^(this\s*&\s*that|esto\s+y\s+aquello)$/i.test(rawSubtitle))
  ) {
    subtitle = isEs ? 'Intersección de Futbolistas' : 'Footballer Intersection';
  }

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
    won,
    isPartial,
    outcome,
    streak,
    rarityScore,
    rarityTier: rarityScore !== undefined ? rarityTier : '',
    lang,
    displayPrefs,
  };
}

export async function renderAndShareGameScorecard(data, opts) {
  const canvas = renderGameScorecardCanvas(data, opts?.canvasFactory);
  const blob = await canvasToPngBlob(canvas);
  return exportScorecardBlob(blob, opts);
}

export async function renderAndShareDailyScorecard(data, opts) {
  const canvas = renderDailyScorecardCanvas(data, opts?.canvasFactory);
  const blob = await canvasToPngBlob(canvas);
  return exportScorecardBlob(blob, opts);
}

export async function renderAndSharePassAndPlayScorecard(data, opts) {
  const canvas = renderPassAndPlayScorecardCanvas(data, opts?.canvasFactory);
  const blob = await canvasToPngBlob(canvas);
  return exportScorecardBlob(blob, opts);
}

export async function renderAndShareH2HScorecard(data, opts) {
  const canvas = renderH2HScorecardCanvas(data, opts?.canvasFactory);
  const blob = await canvasToPngBlob(canvas);
  return exportScorecardBlob(blob, opts);
}

export async function renderAndShareOpenChallengeScorecard(data, opts) {
  const canvas = renderOpenChallengeScorecardCanvas(data, opts?.canvasFactory);
  const blob = await canvasToPngBlob(canvas);
  return exportScorecardBlob(blob, opts);
}

if (typeof globalThis !== 'undefined') {
  globalThis.FootyScorecardImage = {
    getScorecardPalette,
    parseEmojiGridRows,
    resolveScorecardPuzzleLabel,
    renderGameScorecardCanvas,
    renderDailyScorecardCanvas,
    renderPassAndPlayScorecardCanvas,
    renderH2HScorecardCanvas,
    renderOpenChallengeScorecardCanvas,
    buildGameScorecardPayload,
    buildH2HScorecardPayload,
    buildH2HShareText,
    buildOpenChallengeScorecardPayload,
    canvasToPngBlob,
    exportScorecardBlob,
    renderAndShareGameScorecard,
    renderAndShareDailyScorecard,
    renderAndSharePassAndPlayScorecard,
    renderAndShareH2HScorecard,
    renderAndShareOpenChallengeScorecard,
  };
}
