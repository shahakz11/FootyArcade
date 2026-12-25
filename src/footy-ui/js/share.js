// Standardised Game-Specific Share Cards, WhatsApp Share & Clipboard Fallbacks
import {
  $id,
  $el,
  isSpanishLocale,
  _tKey,
  getDisplayPrefs,
  remapEmojiGrid,
  buildEmojiGrid,
  formatSolveTime,
  playSfx,
} from './core.js';

function extractRarityEventFields(opts) {
  if (!opts || !Number.isFinite(opts.rarityScore)) return;
  const tier = opts.rarityTierKey || opts.rarityTier;
  const pick = typeof opts.rarestPick === 'string' ? opts.rarestPick : opts.rarestPick?.name;
  return {
    rarity_score: Math.round(opts.rarityScore),
    ...(tier && { rarity_tier: tier }),
    ...(pick && { rarest_pick: pick }),
  };
}
import { runtimeState } from './state.js';
import { GAMES_REGISTRY } from './registry.js';
import { toast } from './notifications.js';
import { getActiveGameMetadata, trackEvent } from './analytics.js';
import { encodeChallengePayload, getChallengeName } from './challenge-codec.js';

// ────────────────────────────────────────────────────────
// 4. FootyShare — Standardised Game-Specific Share Cards
// ────────────────────────────────────────────────────────
/**
 * Constructs a clean permanent puzzle-numbered share URL with utm_source, utm_medium=social_share,
 * and utm_campaign=<gameId>. Canonicalizes same-origin rolling URLs to /games/{gameId}_p{puzzleNum}.html
 * (or /es/games/...) when puzzleNum is known, and strips existing tracking parameters to prevent compounding.
 */
export function buildShareUrl(rawUrl, source, gameId, puzzleNum, challengePayload) {
  const encodedChallenge = challengePayload ? encodeChallengePayload(challengePayload) : '';
  let base = rawUrl;
  if (!base) {
    if (typeof window !== 'undefined' && window.location) {
      const { hostname: host, pathname: path, search = '', href } = window.location;
      base =
        host === 'playmaker.best' || host === 'www.playmaker.best' || !path || path === '/'
          ? href
          : 'https://playmaker.best' + (path.startsWith('/') ? path : '/' + path) + (search || '');
    } else {
      base = 'https://playmaker.best/';
    }
  }
  const resolveCampaignGameId = (pathname) => {
    if (gameId && typeof gameId === 'string' && gameId.trim()) return gameId.trim();
    const match =
      typeof pathname === 'string' &&
      pathname.match(/\/games\/([a-zA-Z0-9_-]+?)(?:_(?:d|p)\d+)?\.html/);
    if (match && match[1]) return match[1];
    try {
      const meta = getActiveGameMetadata();
      if (meta && meta.gameId && meta.gameId !== 'lobby') return meta.gameId;
    } catch (_) {}
    return '';
  };
  const resolvePuzzleNum = (pathname) => {
    const explicitNum = Number(puzzleNum);
    if (Number.isInteger(explicitNum) && explicitNum > 0) return explicitNum;
    const permMatch = typeof pathname === 'string' && pathname.match(/_p(\d+)\.html$/);
    if (permMatch && parseInt(permMatch[1], 10) > 0) return parseInt(permMatch[1], 10);
    try {
      const meta = getActiveGameMetadata();
      if (meta && Number.isInteger(meta.puzzleNum) && meta.puzzleNum > 0) return meta.puzzleNum;
    } catch (_) {}
    return 0;
  };
  const resolveLangPrefix = (pathname) =>
    (typeof pathname === 'string' && (pathname === '/es' || pathname.startsWith('/es/'))) ||
    (!rawUrl && isSpanishLocale())
      ? '/es/'
      : '/';
  const buildGameBase = (pathname, gId, suffix = '') =>
    `https://playmaker.best${resolveLangPrefix(pathname)}games/${gId}${suffix}.html`;
  try {
    const parsed = new URL(base, 'https://playmaker.best');
    const resolvedGameId = resolveCampaignGameId(parsed.pathname);
    const resolvedPuzzleNum = resolvePuzzleNum(parsed.pathname);
    const isSameOriginOrLocal =
      /^(?:(?:www\.)?playmaker\.best|localhost|127\.0\.0\.1)$/.test(parsed.hostname) ||
      (typeof window !== 'undefined' && parsed.hostname === window.location?.hostname);

    const psp = parsed.searchParams;
    const isPassAndPlayMode = (psp.get('mode') || '').trim().toLowerCase() === 'pass-and-play';
    const queryLeague = (psp.get('league') || '').trim().toLowerCase();
    const rawActiveLeague = typeof window !== 'undefined' ? window.FootyLeagueMode?.active : null;
    const isArchivePath = /_(?:p|d)\d+\.html$/i.test(parsed.pathname);
    const activeLeague =
      rawActiveLeague?.slug &&
      !isArchivePath &&
      (!rawActiveLeague.gameId || !resolvedGameId || rawActiveLeague.gameId === resolvedGameId)
        ? rawActiveLeague
        : null;
    const leagueSlug =
      queryLeague || (activeLeague ? String(activeLeague.slug).trim().toLowerCase() : '');

    let targetUrl;
    if (isSameOriginOrLocal && resolvedGameId && leagueSlug) {
      targetUrl = new URL(buildGameBase(parsed.pathname, resolvedGameId));
      const tsp = targetUrl.searchParams;
      tsp.set('league', leagueSlug);
      const leagueMatch =
        (psp.get('match') || '').trim() ||
        (resolvedGameId === 'linem_up' && activeLeague?.matchId
          ? String(activeLeague.matchId).trim()
          : '');
      if (leagueMatch) {
        tsp.set('match', leagueMatch);
      } else {
        const parsedQueryPage = parseInt((psp.get('p') || psp.get('idx') || '').trim(), 10);
        const queryPage =
          Number.isInteger(parsedQueryPage) && parsedQueryPage > 0 ? parsedQueryPage : 0;
        const activePage =
          activeLeague && Number.isInteger(activeLeague.index) && activeLeague.index >= 0
            ? activeLeague.index + 1
            : 0;
        const leaguePage =
          queryPage || activePage || (resolvedPuzzleNum > 0 ? resolvedPuzzleNum : 0);
        if (leaguePage > 0) tsp.set('p', String(leaguePage));
      }
    } else if (isSameOriginOrLocal && resolvedGameId && resolvedPuzzleNum > 0) {
      targetUrl = new URL(buildGameBase(parsed.pathname, resolvedGameId, `_p${resolvedPuzzleNum}`));
    } else {
      targetUrl = parsed;
    }

    const sp = targetUrl.searchParams;
    'utm_source,utm_medium,utm_campaign,utm_content,utm_term,ref,source,c'
      .split(',')
      .forEach((k) => sp.delete(k));
    if (isPassAndPlayMode) {
      sp.set('mode', 'pass-and-play');
    }
    if (source) {
      sp.set('utm_source', source);
      sp.set('utm_medium', 'social_share');
      if (resolvedGameId) sp.set('utm_campaign', resolvedGameId);
    }
    if (encodedChallenge) {
      targetUrl.hash = `c=${encodedChallenge}`;
    } else if (new URLSearchParams(targetUrl.hash.slice(1)).has('c')) {
      targetUrl.hash = '';
    }
    return targetUrl.toString();
  } catch (e) {
    const clean = (base || 'https://playmaker.best/').split(/[?#]/)[0];
    const resolvedGameId = resolveCampaignGameId(clean);
    const resolvedPuzzleNum = resolvePuzzleNum(clean);
    const finalBase =
      resolvedGameId && resolvedPuzzleNum > 0
        ? buildGameBase(clean, resolvedGameId, `_p${resolvedPuzzleNum}`)
        : clean;
    const parts = [];
    if (/[?&]mode=pass-and-play(?:&|$)/i.test(String(base || ''))) {
      parts.push('mode=pass-and-play');
    }
    if (source) {
      parts.push(`utm_source=${encodeURIComponent(source)}`, 'utm_medium=social_share');
      if (resolvedGameId) parts.push(`utm_campaign=${encodeURIComponent(resolvedGameId)}`);
    }
    const query = parts.length ? `${finalBase}?${parts.join('&')}` : finalBase;
    return encodedChallenge ? `${query}#c=${encodeURIComponent(encodedChallenge)}` : query;
  }
}

function _buildChallengePayloadFromOpts(opts) {
  if (!opts || opts.includeChallenge === false || opts.passAndPlay) return null;
  if (opts.challengePayload && typeof opts.challengePayload === 'object') {
    return opts.challengePayload;
  }
  const score = opts.score;
  const maxScore = opts.maxScore ?? 10;
  if (score == null || !Number.isInteger(Number(maxScore)) || Number(maxScore) < 1) {
    return null;
  }
  const won = !!opts.won;
  const outcome = opts.outcome || (won ? 'win' : opts.isPartial ? 'partial' : 'loss');
  const lives = opts.lives ?? 0;
  const name = opts.challengerName ?? getChallengeName();
  const payload = { score, maxScore, lives, outcome, name };
  const meta = getActiveGameMetadata();
  const resolvedGameId = opts.gameId || (meta.gameId && meta.gameId !== 'lobby' ? meta.gameId : '');
  const resolvedPuzzleNum =
    opts.puzzleNum != null && Number.isInteger(Number(opts.puzzleNum)) && Number(opts.puzzleNum) > 0
      ? Number(opts.puzzleNum)
      : Number.isInteger(meta.puzzleNum) && meta.puzzleNum > 0
        ? meta.puzzleNum
        : 0;
  if (resolvedGameId) payload.gameId = resolvedGameId;
  if (resolvedPuzzleNum > 0) payload.puzzleNum = resolvedPuzzleNum;
  if (opts.rarityScore != null && Number.isFinite(Number(opts.rarityScore))) {
    payload.rarityScore = Math.round(Number(opts.rarityScore));
  }
  if (
    opts.solveTimeSec != null &&
    Number.isFinite(Number(opts.solveTimeSec)) &&
    Number(opts.solveTimeSec) > 0
  ) {
    payload.solveTimeSec = Math.round(Number(opts.solveTimeSec));
  }
  return payload;
}

function _trackShareEvent(method, shareChannel, shareUrl, gameId, opts, extraFields) {
  const shareSurface = opts?.shareSurface || opts?.share_surface;
  trackEvent('share', {
    method,
    shareChannel,
    shareUrl,
    extraDetails: `share_channel: ${shareChannel}`,
    gameId,
    won: opts.won,
    outcome: opts.outcome || (opts.won ? 'win' : opts.isPartial ? 'partial' : 'loss'),
    score: opts.score,
    maxScore: opts.maxScore,
    lives: opts.lives,
    ...(shareSurface && { share_surface: shareSurface }),
    ...extractRarityEventFields(opts),
    ...extraFields,
  });
}

function _sanitizeShareName(raw, fallback) {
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

function _resolveRawShareUrl(opts) {
  let raw = opts?.url;
  if (!opts?.passAndPlay) return raw;
  if (!raw && typeof window !== 'undefined' && window.location) {
    const { hostname: host, pathname: path, search = '', href } = window.location;
    raw =
      host === 'playmaker.best' || host === 'www.playmaker.best' || !path || path === '/'
        ? href
        : 'https://playmaker.best' + (path.startsWith('/') ? path : '/' + path) + (search || '');
  }
  if (!raw) raw = 'https://playmaker.best/';
  try {
    const parsed = new URL(raw, 'https://playmaker.best');
    parsed.searchParams.set('mode', 'pass-and-play');
    if (opts.passAndPlay.packSlug && !parsed.searchParams.get('league')) {
      parsed.searchParams.set('league', String(opts.passAndPlay.packSlug).trim().toLowerCase());
    }
    return parsed.toString();
  } catch (_) {
    return raw.includes('mode=pass-and-play')
      ? raw
      : `${raw}${raw.includes('?') ? '&' : '?'}mode=pass-and-play`;
  }
}

export function buildShareText(opts, source) {
  opts = opts || runtimeState.lastEndGameOpts || {};
  const meta = getActiveGameMetadata();
  const gameId = opts.gameId || meta.gameId;
  const puzzleNum = opts.puzzleNum ?? meta.puzzleNum;
  const score = opts.score ?? 0;
  const maxScore = opts.maxScore ?? 10;
  const won = !!opts.won;
  const outcome = opts.outcome || (won ? 'win' : opts.isPartial ? 'partial' : 'loss');
  const isPartial = outcome === 'partial';
  const lives = opts.lives ?? 0;
  const shareSource = source || opts.shareSource || opts.source || 'share';
  const challengePayload = _buildChallengePayloadFromOpts(opts);
  const url = buildShareUrl(
    _resolveRawShareUrl(opts),
    shareSource,
    gameId,
    puzzleNum,
    challengePayload
  );
  const isEs = isSpanishLocale();

  const regEntry = GAMES_REGISTRY.find((g) => g.id === gameId);
  const fallbackGameName =
    opts.gameName ||
    (regEntry
      ? _tKey(regEntry.nameKey, regEntry.defaultName, regEntry.defaultName, isEs ? 'es' : 'en')
      : isEs
        ? 'Trivia de Fútbol'
        : 'Daily Football Quiz');

  if (opts.passAndPlay && typeof opts.passAndPlay === 'object') {
    const pnp = opts.passAndPlay;
    const p1Name = _sanitizeShareName(pnp.p1?.name, isEs ? 'Jugador 1' : 'Player 1');
    const p2Name = _sanitizeShareName(pnp.p2?.name, isEs ? 'Jugador 2' : 'Player 2');
    const p1Score = Number(pnp.p1?.score) || 0;
    const p2Score = Number(pnp.p2?.score) || 0;
    const p1Lives = Number(pnp.p1?.lives) || 0;
    const p2Lives = Number(pnp.p2?.lives) || 0;
    const p1MaxLives = Number(pnp.p1?.maxLives) || Number(pnp.livesPerPlayer) || 5;
    const p2MaxLives = Number(pnp.p2?.maxLives) || Number(pnp.livesPerPlayer) || 5;
    const isDraw = typeof pnp.isDraw === 'boolean' ? pnp.isDraw : p1Score === p2Score;
    const winnerIndex =
      typeof pnp.winnerIndex === 'number'
        ? pnp.winnerIndex
        : isDraw
          ? -1
          : p1Score > p2Score
            ? 0
            : 1;
    const winnerName = winnerIndex === 0 ? p1Name : winnerIndex === 1 ? p2Name : '';
    const puzzleSuffix =
      Number.isInteger(Number(puzzleNum)) && Number(puzzleNum) > 0 ? ` #${puzzleNum}` : '';
    const titleLine = isEs
      ? `⚽ Playmaker Pasar y Jugar: ${fallbackGameName}${puzzleSuffix}`
      : `⚽ Playmaker Pass & Play: ${fallbackGameName}${puzzleSuffix}`;
    const puzzleLine = pnp.puzzleLabel ? `🎯 ${pnp.puzzleLabel}` : '';
    const outcomeLine = isDraw
      ? isEs
        ? '🤝 ¡Empate en duelo local 2J!'
        : "🤝 It's a draw in 2P Pass & Play!"
      : isEs
        ? `🏆 ¡Gana ${winnerName}!`
        : `🏆 ${winnerName} wins!`;
    const tiebreakerLine =
      !isDraw && pnp.tiebreaker === 'lives'
        ? isEs
          ? '⚖️ Desempate: Más vidas restantes'
          : '⚖️ Tie-breaker: More lives left'
        : !isDraw && pnp.tiebreaker === 'hints'
          ? isEs
            ? '⚖️ Desempate: Menos pistas usadas'
            : '⚖️ Tie-breaker: Fewer hints used'
          : '';
    const p1Line = `🟣 ${p1Name}: ${p1Score} (❤️ ${p1Lives}/${p1MaxLives})`;
    const p2Line = `🟢 ${p2Name}: ${p2Score} (❤️ ${p2Lives}/${p2MaxLives})`;
    const s = pnp.series && typeof pnp.series === 'object' ? pnp.series : null;
    const sP1 = Number(s?.p1Wins) || 0;
    const sP2 = Number(s?.p2Wins) || 0;
    const sDraws = Number(s?.draws) || 0;
    const seriesLine =
      sP1 + sP2 + sDraws > 0
        ? isEs
          ? `📊 Serie: ${p1Name} ${sP1}–${sP2} ${p2Name}${sDraws > 0 ? ` (${sDraws}E)` : ''}`
          : `📊 Series: ${p1Name} ${sP1}–${sP2} ${p2Name}${sDraws > 0 ? ` (${sDraws}D)` : ''}`
        : '';
    const inviteLine = isEs
      ? '¿Os atrevéis a jugar un duelo 2J en el mismo dispositivo?'
      : 'Play a 2-player local match on one device:';
    return [
      titleLine,
      puzzleLine,
      outcomeLine,
      tiebreakerLine,
      p1Line,
      p2Line,
      seriesLine,
      inviteLine,
      `🔗 ${url}`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  let resolvedSharePath = '';
  if (opts.url) {
    try {
      resolvedSharePath = new URL(opts.url, 'https://playmaker.best').pathname;
    } catch (_) {
      resolvedSharePath = String(opts.url).split(/[?#]/)[0];
    }
  } else if (typeof window !== 'undefined') {
    resolvedSharePath = window.location?.pathname || '';
  }
  const isArchiveRoute = /_(?:p|d)\d+\.html$/i.test(resolvedSharePath);
  const rawActiveLeague = typeof window !== 'undefined' ? window.FootyLeagueMode?.active : null;
  const activeLeagueName =
    rawActiveLeague?.slug &&
    rawActiveLeague?.leagueName &&
    !isArchiveRoute &&
    (!rawActiveLeague.gameId || !gameId || rawActiveLeague.gameId === gameId)
      ? String(rawActiveLeague.leagueName).trim()
      : '';
  const leaguePrefix = activeLeagueName ? `${activeLeagueName} · ` : '';

  const titleFor = (en, es) => `⚽ Playmaker: ${leaguePrefix}${isEs ? es || en : en} #${puzzleNum}`;
  const livesTag = ` · ❤️ ${lives} ${isEs ? 'vidas' : 'left'}`;
  const ratio = `${score}/${maxScore}`;
  const statusFor = (winText, partialText, lossText) =>
    `${won ? winText : isPartial ? partialText : lossText}${livesTag}`;
  const statusByUnit = (winText, partialTitle, unit) =>
    statusFor(winText, `🎖️ ${partialTitle} · ${ratio} ${unit}`, `🎯 ${ratio} ${unit}`);

  let titleLine;
  let subLine = '';
  const emojiGrid = opts.customEmojiGrid
    ? remapEmojiGrid(opts.customEmojiGrid)
    : buildEmojiGrid(score, maxScore, won, isPartial);
  let statusLine;
  const challengeLine = isEs
    ? _tKey('share_challenge', '¿Puedes superar mi puntuación?')
    : 'Can you beat my score?';

  switch (gameId) {
    case 'top_transfers': {
      titleLine = titleFor('Top Transfers', 'Top Fichajes');
      const target =
        opts.targetName ||
        (typeof DAILY_TRANSFER_GAME !== 'undefined'
          ? DAILY_TRANSFER_GAME.name
          : isEs
            ? 'Fichajes Récord'
            : 'Record Transfers');
      subLine = `🏛️ ${target}: ${isEs ? 'Fichajes Récord' : 'Record Transfers'}`;
      statusLine = isEs
        ? statusByUnit(
            `🏆 ¡TODOS LOS ${maxScore} FICHAJES ENCONTRADOS!`,
            '¡TABLERO COMPLETADO!',
            'fichajes encontrados'
          )
        : statusByUnit(`🏆 ALL ${maxScore} TRANSFERS FOUND!`, 'BOARD CLEARED!', 'transfers found');
      break;
    }
    case 'transfer_destination': {
      titleLine = titleFor('Transfer Destination', 'Destino de Fichaje');
      subLine = isEs
        ? `🧭 Trayectoria del Jugador (${maxScore} Fichajes)`
        : `🧭 Mystery Player Career Path (${maxScore} Transfers)`;
      statusLine = isEs
        ? statusByUnit('🌟 ¡TRAYECTORIA COMPLETADA!', '¡TRAYECTORIA SUPERADA!', 'clubes adivinados')
        : statusByUnit('🌟 CAREER PATH COMPLETED!', 'CAREER SURVIVED!', 'clubs guessed backwards');
      break;
    }
    case 'club_connect': {
      titleLine = titleFor('Club Connect', 'Conexión de Clubes');
      subLine = isEs ? '🔍 Conexión de Club Misterioso' : '🔍 Mystery Club Connection';
      const isSurrender = !won && (opts.outcomeReason === 'give_up' || lives > 0);
      statusLine = won
        ? (isEs
            ? `✨ ¡CONECTADO EN ${score} PISTA${score > 1 ? 'S' : ''}!`
            : `✨ CONNECTED IN ${score} REVEAL${score > 1 ? 'S' : ''}!`) + livesTag
        : isSurrender
          ? (isEs ? '🏳️ Rendición' : '🏳️ Gave up') + livesTag
          : isEs
            ? '❌ Conexión Fallida · 💔 Sin vidas'
            : '❌ Connection Missed · 💔 Out of lives';
      break;
    }
    case 'player_chain': {
      titleLine = titleFor('Player Chain', 'Cadena de Jugadores');
      subLine = isEs
        ? `🔗 Cadena de Compañeros (${maxScore} Pasos)`
        : `🔗 Teammate Chain (${maxScore} Steps)`;
      statusLine = opts.didInstantWin
        ? isEs
          ? '⭐️ ¡VICTORIA DIRECTA! · 🎯 ¡Conexión en 1 solo paso!'
          : '⭐️ INSTANT WIN! · 🎯 1-step direct teammate connection!'
        : isEs
          ? statusByUnit('✅ ¡CADENA PERFECTA!', '¡CADENA SUPERADA!', 'pasos resueltos')
          : statusByUnit('✅ PERFECT CHAIN!', 'CHAIN SURVIVED!', 'steps solved');
      break;
    }
    case 'top_scorers': {
      titleLine = titleFor('Top Scorers', 'Máximos Goleadores');
      const target =
        opts.targetName ||
        (typeof DAILY_SCORERS_GAME !== 'undefined'
          ? `${DAILY_SCORERS_GAME.league} ${DAILY_SCORERS_GAME.season}`
          : isEs
            ? 'Bota de Oro'
            : 'Golden Boot');
      subLine = `🏆 ${target} ${isEs ? 'Bota de Oro' : 'Golden Boot'}`;
      statusLine = isEs
        ? statusByUnit(
            `👑 ¡TODOS LOS ${maxScore} GOLEADORES ENCONTRADOS!`,
            '¡TABLERO COMPLETADO!',
            'goleadores adivinados'
          )
        : statusByUnit(
            `👑 ALL ${maxScore} TOP SCORERS FOUND!`,
            'BOARD CLEARED!',
            'top scorers guessed'
          );
      break;
    }
    case 'passport_fc': {
      titleLine = titleFor('Passport FC', 'Pasaporte FC');
      const club =
        opts.targetName ||
        (typeof DAILY_PASSPORT_GAME !== 'undefined'
          ? DAILY_PASSPORT_GAME.club
          : isEs
            ? 'Pasaporte de Club'
            : 'Club Passport');
      subLine = `✈️ ${isEs ? 'Pasaporte de Club' : 'Club Passport'}: ${club}`;
      statusLine = isEs
        ? statusByUnit('🌟 ¡PASAPORTE COMPLETADO!', '¡PASAPORTE SUPERADO!', 'sellos obtenidos')
        : statusByUnit('🌟 PASSPORT COMPLETED!', 'LADDER SURVIVED!', 'stamps collected');
      break;
    }
    case 'played_with': {
      titleLine = titleFor('Played With', 'Jugó Con');
      subLine = isEs ? '🤝 Compañeros del Jugador Misterioso' : '🤝 Mystery Player Teammates';
      statusLine = isEs
        ? statusFor(
            `🏆 ¡JUGADOR MISTERIOSO ADIVINADO! (${ratio})`,
            `🎖️ ${ratio}`,
            '❌ Jugador Misterioso Fallado'
          )
        : statusFor(
            `🏆 MYSTERY PLAYER SOLVED! (${ratio})`,
            `🎖️ ${ratio}`,
            '❌ Mystery Player Missed'
          );
      break;
    }
    case 'this_and_that': {
      titleLine = titleFor('This & That', 'Esto y Aquello');
      const rawTarget = (opts.targetName || '').trim();
      subLine =
        !rawTarget || /^(this\s*&\s*that|esto\s+y\s+aquello)$/i.test(rawTarget)
          ? isEs
            ? '🔀 Intersección de Futbolistas'
            : '🔀 Footballer Intersection'
          : `🔀 ${rawTarget}`;
      statusLine = isEs
        ? statusByUnit(
            `🏆 ¡TODOS LOS ${maxScore} JUGADORES ENCONTRADOS!`,
            '¡INTERSECCIÓN SUPERADA!',
            'jugadores encontrados'
          )
        : statusByUnit(
            `🏆 ALL ${maxScore} PLAYERS FOUND!`,
            'INTERSECTION SURVIVED!',
            'players found'
          );
      break;
    }
    case 'anyone_but': {
      titleLine = titleFor('Anyone But', 'Cualquiera Menos');
      const excluded =
        opts.targetName ||
        (typeof DAILY_ANYONEBUT_GAME !== 'undefined' ? DAILY_ANYONEBUT_GAME.excluded_player : '');
      subLine = excluded
        ? `🚫 ${excluded}`
        : isEs
          ? '🚫 Trivia Inversa'
          : '🚫 Inverse Football Trivia';
      statusLine = isEs
        ? statusByUnit(
            `🏆 ¡TODAS LAS ${maxScore} CASILLAS CONQUISTADAS!`,
            '¡TABLAS SUPERADAS!',
            'resueltas'
          )
        : statusByUnit(`🏆 ALL ${maxScore} SLOTS CONQUERED!`, 'TABLES SURVIVED!', 'solved');
      break;
    }
    case 'linem_up': {
      titleLine = titleFor("Lin'em Up", 'Once Inicial');
      const clash =
        opts.targetName ||
        (typeof DAILY_LINEMUP_GAME !== 'undefined'
          ? `${DAILY_LINEMUP_GAME.clash_name} (${DAILY_LINEMUP_GAME.season})`
          : isEs
            ? 'Alineación Histórica'
            : 'Historic Lineup');
      subLine = `🏆 ${clash}`;
      statusLine = isEs
        ? statusByUnit(
            `🏆 ¡TODOS LOS ${maxScore} TITULARES ENCONTRADOS!`,
            '¡ALINEACIÓN SUPERADA!',
            'titulares acertados'
          )
        : statusByUnit(`🏆 ALL ${maxScore} STARTERS FOUND!`, 'LINEUP SURVIVED!', 'starters solved');
      break;
    }
    case 'teammates': {
      titleLine = titleFor('Teammates', 'Compañeros');
      const starName =
        (opts.targetName || '').trim() ||
        (typeof TEAMMATES_DATA !== 'undefined' && TEAMMATES_DATA?.main_player?.name
          ? String(TEAMMATES_DATA.main_player.name).trim()
          : isEs
            ? 'Estrella del Día'
            : "Today's Star");
      subLine = `📸 ${starName}`;
      const isFullWin = outcome === 'win' || (won && !isPartial);
      statusLine = isEs
        ? isFullWin
          ? `🏆 ¡TODOS LOS ${maxScore} COMPAÑEROS ADIVINADOS!`
          : `${isPartial ? '🎖️' : '🎯'} ${ratio} compañeros adivinados`
        : isFullWin
          ? `🏆 ALL ${maxScore} TEAMMATES NAMED!`
          : `${isPartial ? '🎖️' : '🎯'} ${ratio} teammates named`;
      break;
    }
    case 'more_or_less': {
      titleLine = titleFor('More or Less', 'Más o Menos');
      statusLine = isEs
        ? statusFor(
            `🏆 ¡CADENA COMPLETADA! ${ratio}`,
            `🎖️ ¡CADENA SUPERADA! · ${ratio} comparaciones correctas`,
            `📊 ${ratio} comparaciones correctas`
          )
        : statusFor(
            `🏆 CHAIN CONQUERED! ${ratio}`,
            `🎖️ CHAIN SURVIVED! · ${ratio} comparisons right`,
            `📊 ${ratio} comparisons right`
          );
      break;
    }
    default: {
      titleLine = titleFor(fallbackGameName);
      const unit = isEs ? 'correctos' : 'correct';
      statusLine = statusFor(`✅ ${ratio} ${unit}`, `🎖️ ${ratio} ${unit}`, `❌ ${ratio} ${unit}`);
      break;
    }
  }

  const timeStr = formatSolveTime(opts.solveTimeSec);
  if (timeStr && statusLine) {
    statusLine = `${statusLine} · ⏱ ${timeStr}`;
  }

  let rarityLine = '';
  if (
    ['passport_fc', 'this_and_that', 'anyone_but', 'player_chain'].includes(gameId) &&
    Number.isFinite(opts.rarityScore)
  ) {
    const roundedRarity = Math.round(opts.rarityScore);
    const tierLabel = opts.rarityTier || (opts.rarityTierKey ? _tKey(opts.rarityTierKey, '') : '');
    rarityLine = tierLabel
      ? _tKey('rarity_share_line', `💎 Rarity Score: ${roundedRarity} (${tierLabel})`, {
          score: roundedRarity,
          tier: tierLabel,
        })
      : `💎 ${isEs ? 'Rareza' : 'Rarity Score'}: ${roundedRarity}`;
  }

  return [titleLine, subLine, emojiGrid, statusLine, rarityLine, challengeLine, `🔗 ${url}`]
    .filter(Boolean)
    .join('\n');
}

function isMobileOrTouchDevice() {
  if (typeof navigator === 'undefined') return false;
  if (
    navigator.maxTouchPoints > 0 ||
    /Android|iPhone|iPad|iPod|Mobile|webOS|BlackBerry|IEMobile|Opera Mini/i.test(
      navigator.userAgent || ''
    )
  ) {
    return true;
  }
  try {
    return Boolean(
      typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)')?.matches
    );
  } catch (_) {}
  return false;
}

function _buildShareUrlForOpts(opts, shareSource, gameId, puzzleNum) {
  return buildShareUrl(
    _resolveRawShareUrl(opts),
    shareSource,
    gameId,
    puzzleNum,
    _buildChallengePayloadFromOpts(opts)
  );
}

let _copyBtnRevertTimer = null;

function _triggerCopyBtnConfirmation() {
  const copyBtn = $id('modal-copy-btn');
  if (!copyBtn) return;
  const isEs = isSpanishLocale();
  const copiedLabel = _tKey('copied_btn', isEs ? 'COPIADO ✓' : 'COPIED ✓', {}, isEs ? 'es' : 'en');
  if (!copyBtn.classList?.contains?.('is-copied')) {
    copyBtn._faDefaultHtml = copyBtn.innerHTML;
  }
  copyBtn.classList?.add?.('is-copied');
  copyBtn.setAttribute?.('data-copied', 'true');
  copyBtn.innerHTML =
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>' +
    ` <span>${copiedLabel}</span>`;
  if (_copyBtnRevertTimer) {
    clearTimeout(_copyBtnRevertTimer);
    _copyBtnRevertTimer = null;
  }
  _copyBtnRevertTimer = setTimeout(() => {
    _copyBtnRevertTimer = null;
    const btn = $id('modal-copy-btn');
    if (!btn) return;
    btn.classList?.remove?.('is-copied');
    btn.removeAttribute?.('data-copied');
    if (typeof btn._faDefaultHtml === 'string') {
      btn.innerHTML = btn._faDefaultHtml;
    }
  }, 2000);
}

function _performClipboardShare(opts, shareSource, resolvedGameId, resolvedPuzzleNum) {
  const text = buildShareText(opts, shareSource);
  const shareUrl = _buildShareUrlForOpts(opts, shareSource, resolvedGameId, resolvedPuzzleNum);
  const copiedMsg = _tKey('copied_toast', 'Copied result to clipboard!');
  const runFallback = () => {
    const copied = _fallbackShare(text);
    _trackShareEvent(
      copied ? 'clipboard' : 'manual_copy_fallback',
      shareSource,
      shareUrl,
      resolvedGameId,
      opts
    );
  };
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      Promise.resolve(navigator.clipboard.writeText(text))
        .then(() => {
          _triggerCopyBtnConfirmation();
          playSfx('shareCopy');
          toast(copiedMsg, 'success');
          _trackShareEvent('clipboard', shareSource, shareUrl, resolvedGameId, opts);
        })
        .catch(runFallback);
    } catch (_) {
      runFallback();
    }
  } else {
    runFallback();
  }
}

/**
 * Shares the canonical game card via native Web Share API on mobile/touch devices,
 * falling back to clipboard copy on desktop, non-abort errors, or when forceClipboard is set.
 */
let _lastShareTime = 0;
export function share(opts) {
  const now = Date.now();
  if (now - _lastShareTime < 600) return;
  _lastShareTime = now;

  opts = opts || runtimeState.lastEndGameOpts || {};
  const meta = getActiveGameMetadata();
  const resolvedGameId = opts.gameId || meta.gameId;
  const resolvedPuzzleNum = opts.puzzleNum ?? meta.puzzleNum;
  const fallbackSource = opts.source || opts.shareSource || 'share';

  if (
    !opts.forceClipboard &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    isMobileOrTouchDevice()
  ) {
    const webShareSource = opts.source || opts.shareSource || 'web_share';
    const fullText = buildShareText(opts, webShareSource);
    const shareUrl = _buildShareUrlForOpts(opts, webShareSource, resolvedGameId, resolvedPuzzleNum);
    const lines = fullText.split('\n');
    const title = lines[0] || 'Playmaker';
    const lastLine = lines[lines.length - 1].trim().replace(/^🔗\s*/, '');
    const shareBody =
      (lines.length > 1 && lastLine === shareUrl ? lines.slice(0, -1).join('\n').trim() : '') ||
      fullText;
    const onCancel = () =>
      _trackShareEvent('native_share_cancelled', webShareSource, shareUrl, resolvedGameId, opts);

    try {
      Promise.resolve(navigator.share({ title, text: shareBody, url: shareUrl }))
        .then(() => {
          const isEs = isSpanishLocale();
          toast(
            _tKey(
              'share_success_toast',
              isEs ? '¡Resultado compartido!' : 'Result shared!',
              {},
              isEs ? 'es' : 'en'
            ),
            'success'
          );
          _trackShareEvent('web_share', webShareSource, shareUrl, resolvedGameId, opts);
        })
        .catch((err) => {
          if (err?.name === 'AbortError') return onCancel();
          _performClipboardShare(opts, fallbackSource, resolvedGameId, resolvedPuzzleNum);
        });
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return onCancel();
    }
  }

  _performClipboardShare(opts, fallbackSource, resolvedGameId, resolvedPuzzleNum);
}

/**
 * Opens WhatsApp with pre-filled share card text.
 */
let _lastWaTime = 0;
export function shareWhatsApp(opts) {
  const now = Date.now();
  if (now - _lastWaTime < 600) return;
  _lastWaTime = now;

  opts = opts || runtimeState.lastEndGameOpts || {};
  const meta = getActiveGameMetadata();
  const shareSource = 'whatsapp';
  const resolvedGameId = opts.gameId || meta.gameId;
  const resolvedPuzzleNum = opts.puzzleNum ?? meta.puzzleNum;
  const text = buildShareText(opts, shareSource);
  const shareUrl = _buildShareUrlForOpts(opts, shareSource, resolvedGameId, resolvedPuzzleNum);
  _trackShareEvent('whatsapp', shareSource, shareUrl, resolvedGameId, opts);
  window.open(
    'https://api.whatsapp.com/send?text=' + encodeURIComponent(text),
    '_blank',
    'noopener,noreferrer'
  );
  const isEs = isSpanishLocale();
  toast(
    _tKey(
      'whatsapp_opened_toast',
      isEs ? 'Abriendo WhatsApp…' : 'Opening WhatsApp…',
      {},
      isEs ? 'es' : 'en'
    ),
    'success'
  );
}

/**
 * Opens X (Twitter) intent composer with pre-filled share card text.
 */
let _lastXTime = 0;
export function shareX(opts) {
  const now = Date.now();
  if (now - _lastXTime < 600) return;
  _lastXTime = now;

  opts = opts || runtimeState.lastEndGameOpts || {};
  const meta = getActiveGameMetadata();
  const shareSource = 'x_twitter';
  const resolvedGameId = opts.gameId || meta.gameId;
  const resolvedPuzzleNum = opts.puzzleNum ?? meta.puzzleNum;
  const text = buildShareText(opts, shareSource);
  const shareUrl = _buildShareUrlForOpts(opts, shareSource, resolvedGameId, resolvedPuzzleNum);
  _trackShareEvent('x_twitter', shareSource, shareUrl, resolvedGameId, opts);
  window.open(
    'https://x.com/intent/tweet?text=' + encodeURIComponent(text),
    '_blank',
    'noopener,noreferrer'
  );
  const isEs = isSpanishLocale();
  toast(
    _tKey('x_opened_toast', isEs ? 'Abriendo X…' : 'Opening X…', {}, isEs ? 'es' : 'en'),
    'success'
  );
}

let _scorecardModPromise = null;
function _loadScorecardImage() {
  if (typeof globalThis !== 'undefined' && globalThis.FootyScorecardImage) {
    return Promise.resolve(globalThis.FootyScorecardImage);
  }
  return (_scorecardModPromise ??= import('./scorecard-image.js').catch((err) => {
    _scorecardModPromise = null;
    throw err;
  }));
}

function _resolveImageGameName(resolvedGameId, explicitName, lang) {
  if (explicitName) return explicitName;
  const reg = GAMES_REGISTRY.find((g) => g.id === resolvedGameId);
  return reg
    ? _tKey(reg.nameKey, reg.defaultName, reg.defaultName, lang)
    : lang === 'es'
      ? 'Trivia de Fútbol'
      : 'Daily Football Quiz';
}

function _resolveImageLeagueName(resolvedGameId, explicitLeagueName) {
  if (explicitLeagueName) return String(explicitLeagueName).trim();
  const active = typeof window !== 'undefined' ? window.FootyLeagueMode?.active : null;
  const path = typeof window !== 'undefined' ? window.location?.pathname || '' : '';
  return active?.slug &&
    active?.leagueName &&
    !/_(?:p|d)\d+\.html$/i.test(path) &&
    (!active.gameId || !resolvedGameId || active.gameId === resolvedGameId)
    ? String(active.leagueName).trim()
    : '';
}

function _buildImageFileSuffix(resolvedPuzzleNum) {
  return Number.isInteger(Number(resolvedPuzzleNum)) && Number(resolvedPuzzleNum) > 0
    ? `-${resolvedPuzzleNum}`
    : `-${new Date().toISOString().slice(0, 10)}`;
}

function _finalizeImageExport(result, lang, trackFn) {
  const isEs = lang === 'es';
  if (result.method === 'web_share_image' || result.method === 'cancelled') {
    trackFn(result.method === 'cancelled' ? 'native_share_cancelled' : result.method);
  } else if (result.downloaded === false) {
    toast(_tKey('img_err', isEs ? 'Error PNG.' : 'PNG error.', {}, lang), 'error');
    trackFn('image_download_failed', { outcome_reason: 'download_unavailable' });
  } else {
    toast(_tKey('img_ok', isEs ? '¡PNG listo!' : 'PNG saved!', {}, lang), 'success');
    trackFn('image_download');
  }
  return result;
}

function _handleImageExportError(err, lang, trackFn) {
  const isEs = lang === 'es';
  const outcome_reason =
    String(err?.name || 'unknown_error')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 48) || 'unknown_error';
  toast(_tKey('img_err', isEs ? 'Error PNG.' : 'PNG error.', {}, lang), 'error');
  trackFn('image_error', { outcome_reason });
  return { method: 'error', error: err };
}

function _resolveRenderer(opts) {
  return typeof opts.loadRenderer === 'function' ? opts.loadRenderer() : _loadScorecardImage();
}

function _mkImageExportOpts(opts, filename, title, text) {
  return {
    filename,
    title,
    text,
    canvasFactory: opts.canvasFactory,
    navigatorObj: opts.navigatorObj,
    FileCtor: opts.FileCtor,
    downloadImpl: opts.downloadImpl,
  };
}

function _buildScorecardRenderSpec(opts, renderer, meta, resolvedGameId, resolvedPuzzleNum, lang) {
  const isEs = lang === 'es';
  const shareSource = opts.source || opts.shareSource || 'image';
  const shareUrl = _buildShareUrlForOpts(opts, shareSource, resolvedGameId, resolvedPuzzleNum);
  const safeId = String(resolvedGameId).replace(/[^a-z0-9_-]/gi, '') || 'game';
  const suffix = _buildImageFileSuffix(resolvedPuzzleNum);
  const numSuffix = resolvedPuzzleNum ? ` #${resolvedPuzzleNum}` : '';
  const displayPrefs = opts.displayPrefs || getDisplayPrefs();
  const mkOpts = (filename, title, customText) =>
    _mkImageExportOpts(opts, filename, title, customText || buildShareText(opts, shareSource));

  const h2hPayload =
    !opts.passAndPlay && opts.h2h !== false && renderer.buildH2HScorecardPayload
      ? renderer.buildH2HScorecardPayload({
          opts,
          meta,
          resolvedGameId,
          resolvedPuzzleNum,
          lang,
          gameName: _resolveImageGameName(
            resolvedGameId,
            opts.h2h?.gameName || opts.gameName,
            lang
          ),
          leagueName: _resolveImageLeagueName(
            resolvedGameId,
            opts.h2h?.leagueName || opts.leagueName
          ),
          challengeApi: typeof window !== 'undefined' ? window.FootyUI?._challengeApi : null,
          defaultPlayerName: getChallengeName(),
          displayPrefs,
        })
      : null;

  if (opts.passAndPlay && typeof opts.passAndPlay === 'object') {
    const gameName = _resolveImageGameName(resolvedGameId, opts.gameName, lang);
    const pnp = opts.passAndPlay;
    return {
      shareUrl,
      renderCanvas: () =>
        renderer.renderPassAndPlayScorecardCanvas(
          {
            ...pnp,
            gameId: resolvedGameId,
            gameName,
            puzzleNum: resolvedPuzzleNum,
            puzzleLabel: pnp.puzzleLabel || '',
            leagueName: pnp.leagueName || opts.leagueName || '',
            tiebreaker: pnp.tiebreaker || 'none',
            series: pnp.series || null,
            roundNumber: pnp.roundNumber || 1,
            lang,
            displayPrefs,
          },
          opts.canvasFactory
        ),
      renderAndShare: () =>
        renderer.renderAndSharePassAndPlayScorecard(
          {
            ...pnp,
            gameId: resolvedGameId,
            gameName,
            puzzleNum: resolvedPuzzleNum,
            puzzleLabel: pnp.puzzleLabel || '',
            leagueName: pnp.leagueName || opts.leagueName || '',
            tiebreaker: pnp.tiebreaker || 'none',
            series: pnp.series || null,
            roundNumber: pnp.roundNumber || 1,
            lang,
            displayPrefs,
          },
          mkOpts(`playmaker-2p-${safeId}${suffix}.png`, `Playmaker 2P · ${gameName}${numSuffix}`)
        ),
      exportOpts: mkOpts(
        `playmaker-2p-${safeId}${suffix}.png`,
        `Playmaker 2P · ${gameName}${numSuffix}`
      ),
    };
  }

  if (h2hPayload) {
    const exportOpts = mkOpts(
      `playmaker-h2h-${safeId}${suffix}.png`,
      `Playmaker H2H · ${h2hPayload.gameName}${numSuffix}`,
      renderer.buildH2HShareText?.(h2hPayload, shareUrl, isEs)
    );
    return {
      shareUrl,
      renderCanvas: () => renderer.renderH2HScorecardCanvas(h2hPayload, opts.canvasFactory),
      renderAndShare: () => renderer.renderAndShareH2HScorecard(h2hPayload, exportOpts),
      exportOpts,
    };
  }

  const score = opts.score ?? 0;
  const maxScore = opts.maxScore ?? 10;
  const won = !!opts.won;
  const outcome = opts.outcome || (won ? 'win' : opts.isPartial ? 'partial' : 'loss');
  const data = renderer.buildGameScorecardPayload({
    opts,
    resolvedGameId,
    resolvedPuzzleNum,
    lang,
    gameName: _resolveImageGameName(resolvedGameId, opts.gameName, lang),
    leagueName: _resolveImageLeagueName(resolvedGameId, opts.leagueName),
    emojiGrid: opts.customEmojiGrid
      ? remapEmojiGrid(opts.customEmojiGrid)
      : buildEmojiGrid(score, maxScore, won, outcome === 'partial'),
    rarityTier: opts.rarityTier || (opts.rarityTierKey ? _tKey(opts.rarityTierKey, '') : ''),
    displayPrefs,
  });
  const exportOpts = mkOpts(
    `playmaker-${safeId}${suffix}.png`,
    `Playmaker · ${data.gameName}${numSuffix}`
  );
  return {
    shareUrl,
    renderCanvas: () => renderer.renderGameScorecardCanvas(data, opts.canvasFactory),
    renderAndShare: () => renderer.renderAndShareGameScorecard(data, exportOpts),
    exportOpts,
  };
}

/**
 * Renders the Canvas 2D PNG scorecard for inline preview and returns dataUrl plus
 * explicit Save PNG (download) and Share Image (Web Share / download fallback) helpers.
 */
export async function renderScorecardPreview(opts) {
  opts = opts || runtimeState.lastEndGameOpts || {};
  const meta = getActiveGameMetadata();
  const resolvedGameId = opts.gameId || meta.gameId || 'playmaker';
  const resolvedPuzzleNum = opts.puzzleNum ?? meta.puzzleNum;
  const isEs = isSpanishLocale();
  const lang = isEs ? 'es' : 'en';
  const renderer = await _resolveRenderer(opts);
  const spec = _buildScorecardRenderSpec(
    opts,
    renderer,
    meta,
    resolvedGameId,
    resolvedPuzzleNum,
    lang
  );
  const track = (m, extra) =>
    _trackShareEvent(m, 'image', spec.shareUrl, resolvedGameId, opts, extra);
  const canvas = spec.renderCanvas();
  const dataUrl = typeof canvas?.toDataURL === 'function' ? canvas.toDataURL('image/png') : '';
  const blob = await renderer.canvasToPngBlob(canvas);

  const exportWith = async (forceDownload) => {
    try {
      const res = await renderer.exportScorecardBlob(blob, {
        ...spec.exportOpts,
        ...(forceDownload ? { navigatorObj: {} } : {}),
      });
      return _finalizeImageExport(res, lang, track);
    } catch (err) {
      return _handleImageExportError(err, lang, track);
    }
  };

  return {
    dataUrl,
    blob,
    filename: spec.exportOpts.filename,
    title: spec.exportOpts.title,
    savePng: () => exportWith(true),
    sharePng: () => exportWith(false),
  };
}

/**
 * Lazily loads the Canvas 2D PNG generator, renders a 1080x1080 scorecard PNG,
 * and shares it via navigator.share({ files }) or falls back to a PNG download.
 */
export async function shareImage(opts) {
  opts = opts || runtimeState.lastEndGameOpts || {};
  const meta = getActiveGameMetadata();
  const resolvedGameId = opts.gameId || meta.gameId || 'playmaker';
  const resolvedPuzzleNum = opts.puzzleNum ?? meta.puzzleNum;
  const shareSource = opts.source || opts.shareSource || 'image';
  const shareUrl = _buildShareUrlForOpts(opts, shareSource, resolvedGameId, resolvedPuzzleNum);
  const isEs = isSpanishLocale();
  const lang = isEs ? 'es' : 'en';
  const track = (m, extra) => _trackShareEvent(m, 'image', shareUrl, resolvedGameId, opts, extra);

  try {
    const renderer = await _resolveRenderer(opts);
    const spec = _buildScorecardRenderSpec(
      opts,
      renderer,
      meta,
      resolvedGameId,
      resolvedPuzzleNum,
      lang
    );
    const result = await spec.renderAndShare();
    return _finalizeImageExport(result, lang, track);
  } catch (err) {
    return _handleImageExportError(err, lang, track);
  }
}

/**
 * Lazily loads scorecard-image.js, renders a 1080x1080 Open Challenge leaderboard PNG,
 * exports it via Web Share or PNG download, and tracks `open_challenge_shared`.
 */
export async function shareOpenChallengeImage(opts = {}) {
  const challengeApi = typeof window !== 'undefined' ? window.FootyUI?._challengeApi : null;
  const meta = getActiveGameMetadata();
  const challenge = opts.challenge || runtimeState.activeOpenChallenge || {};
  const resolvedGameId = opts.gameId || challenge.gameId || meta.gameId || 'playmaker';
  const resolvedPuzzleNum = opts.puzzleNum ?? challenge.puzzleNum ?? meta.puzzleNum;
  const shareSurface = opts.shareSurface || 'oc_dashboard';
  const lang = opts.lang ? (opts.lang === 'es' ? 'es' : 'en') : isSpanishLocale() ? 'es' : 'en';
  const shareUrl =
    opts.shareUrl ||
    challengeApi?.buildOpenChallengeUrl?.(challenge.id, challenge) ||
    _buildShareUrlForOpts(
      { gameId: resolvedGameId, puzzleNum: resolvedPuzzleNum },
      'image',
      resolvedGameId,
      resolvedPuzzleNum
    );
  const safeId = String(resolvedGameId).replace(/[^a-z0-9_-]/gi, '') || 'game';
  const filename = `playmaker-oc-${safeId}${_buildImageFileSuffix(resolvedPuzzleNum)}.png`;
  const trackOc = (method, extra = {}) => {
    const chId = challenge.id || '';
    trackEvent('open_challenge_shared', {
      gameId: resolvedGameId,
      puzzleNum: resolvedPuzzleNum,
      challenge_id: chId,
      method,
      share_channel: 'image',
      share_surface: shareSurface,
      shareUrl,
      extraDetails: `challenge_id: ${chId} | share_channel: image | share_surface: ${shareSurface}`,
      ...extra,
    });
  };

  try {
    const renderer = await _resolveRenderer(opts);
    const built = renderer.buildOpenChallengeScorecardPayload({
      opts,
      challenge,
      resolvedGameId,
      resolvedPuzzleNum,
      lang,
      gameName: _resolveImageGameName(resolvedGameId, opts.gameName, lang),
      leagueName: _resolveImageLeagueName(resolvedGameId, opts.leagueName || challenge.leagueName),
      shareUrl,
      challengeApi,
      displayPrefs: opts.displayPrefs || getDisplayPrefs(),
    });
    const result = await renderer.renderAndShareOpenChallengeScorecard(
      built.payload,
      _mkImageExportOpts(opts, filename, built.title, built.text)
    );
    return _finalizeImageExport(result, lang, trackOc);
  } catch (err) {
    return _handleImageExportError(err, lang, trackOc);
  }
}

function _showManualCopyBox(text) {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return;
  const isEs = isSpanishLocale();
  const promptText = _tKey(
    'manual_copy_prompt',
    isEs ? 'Copia tu resultado manualmente:' : 'Copy your result manually:',
    {},
    isEs ? 'es' : 'en'
  );

  const modal = $id('result-modal');
  const modalCard = modal?.querySelector?.('.fa-modal-card') || modal || document.body;

  let box = $id('fa-manual-copy-box');
  let textarea = $id('fa-manual-copy-textarea');
  let labelEl = $id('fa-manual-copy-label');

  if (!box) {
    const mk = (tag, id) => Object.assign($el(tag), { id, className: id });
    box = mk('div', 'fa-manual-copy-box');
    labelEl = mk('label', 'fa-manual-copy-label');
    labelEl.setAttribute?.('for', 'fa-manual-copy-textarea');
    textarea = Object.assign(mk('textarea', 'fa-manual-copy-textarea'), { readOnly: true });
    textarea.setAttribute?.('readonly', 'readonly');
    textarea.setAttribute?.('rows', '4');
    textarea.setAttribute?.('aria-label', promptText);
    box.appendChild(labelEl);
    box.appendChild(textarea);

    const bitWrapper = $id('bit-wrapper');
    if (modalCard?.insertBefore && bitWrapper?.parentElement === modalCard) {
      modalCard.insertBefore(box, bitWrapper);
    } else {
      modalCard?.appendChild?.(box);
    }
  }

  if (labelEl) labelEl.textContent = promptText;
  box.classList?.remove?.('hidden');
  if (textarea) {
    textarea.value = text;
    textarea.focus?.();
    textarea.select?.();
    try {
      textarea.setSelectionRange?.(0, text.length);
    } catch (_) {}
  }
}

function _fallbackShare(text) {
  let copied;
  const ta = Object.assign($el('textarea'), { value: text });
  Object.assign(ta.style, { position: 'fixed', opacity: '0' });
  document.body.appendChild(ta);
  try {
    ta.select();
    copied = Boolean(document.execCommand('copy'));
  } catch (_) {
    copied = false;
  } finally {
    try {
      (ta.parentNode || document.body)?.removeChild?.(ta);
    } catch (_) {}
  }

  if (copied) {
    _triggerCopyBtnConfirmation();
    playSfx('shareCopy');
    toast(_tKey('copied_toast', 'Copied to clipboard!'), 'success');
    return true;
  }

  const isEs = isSpanishLocale();
  toast(
    _tKey(
      'copy_failed_toast',
      isEs
        ? 'No se pudo copiar automáticamente. Copia tu resultado abajo.'
        : 'Could not copy automatically. Copy your result below.',
      {},
      isEs ? 'es' : 'en'
    ),
    'error'
  );
  _showManualCopyBox(text);
  return false;
}
