// Standardised Game-Specific Share Cards, WhatsApp Share & Clipboard Fallbacks
import { $id, $el, isSpanishLocale, _tKey } from './core.js';
import { runtimeState } from './state.js';
import { GAMES_REGISTRY } from './registry.js';
import { toast } from './notifications.js';
import { getActiveGameMetadata, trackEvent } from './analytics.js';
import { getDisplayPrefs } from './settings.js';
import { encodeChallengePayload, getChallengeName } from './challenge.js';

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
  const buildPermBase = (pathname, gId, pNum) =>
    `https://playmaker.best${resolveLangPrefix(pathname)}games/${gId}_p${pNum}.html`;
  const buildLeagueBase = (pathname, gId) =>
    `https://playmaker.best${resolveLangPrefix(pathname)}games/${gId}.html`;
  try {
    const parsed = new URL(base, 'https://playmaker.best');
    const resolvedGameId = resolveCampaignGameId(parsed.pathname);
    const resolvedPuzzleNum = resolvePuzzleNum(parsed.pathname);
    const isSameOriginOrLocal =
      parsed.hostname === 'playmaker.best' ||
      parsed.hostname === 'www.playmaker.best' ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      (typeof window !== 'undefined' &&
        window.location &&
        parsed.hostname === window.location.hostname);

    const queryLeague = (parsed.searchParams.get('league') || '').trim().toLowerCase();
    const rawActiveLeague =
      typeof window !== 'undefined' && window.FootyLeagueMode && window.FootyLeagueMode.active
        ? window.FootyLeagueMode.active
        : null;
    const psp = parsed.searchParams;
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
      targetUrl = new URL(buildLeagueBase(parsed.pathname, resolvedGameId));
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
      targetUrl = new URL(buildPermBase(parsed.pathname, resolvedGameId, resolvedPuzzleNum));
    } else {
      targetUrl = parsed;
    }

    const sp = targetUrl.searchParams;
    ['utm_source', 'utm_medium', 'utm_campaign', 'ref', 'source', 'c'].forEach((k) => sp.delete(k));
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
    const clean = (base || 'https://playmaker.best/').split('#')[0].split('?')[0];
    const resolvedGameId = resolveCampaignGameId(clean);
    const resolvedPuzzleNum = resolvePuzzleNum(clean);
    const finalBase =
      resolvedGameId && resolvedPuzzleNum > 0
        ? buildPermBase(clean, resolvedGameId, resolvedPuzzleNum)
        : clean;
    const parts = [];
    if (source) {
      parts.push(`utm_source=${encodeURIComponent(source)}`, 'utm_medium=social_share');
      if (resolvedGameId) parts.push(`utm_campaign=${encodeURIComponent(resolvedGameId)}`);
    }
    const query = parts.length ? `${finalBase}?${parts.join('&')}` : finalBase;
    return encodedChallenge ? `${query}#c=${encodeURIComponent(encodedChallenge)}` : query;
  }
}

function _buildChallengePayloadFromOpts(opts) {
  if (!opts || opts.includeChallenge === false) return null;
  if (opts.challengePayload && typeof opts.challengePayload === 'object') {
    return opts.challengePayload;
  }
  const score = opts.score;
  const maxScore = opts.maxScore !== undefined ? opts.maxScore : 10;
  if (
    score === undefined ||
    score === null ||
    !Number.isInteger(Number(maxScore)) ||
    Number(maxScore) < 1
  ) {
    return null;
  }
  const won = !!opts.won;
  const outcome = opts.outcome || (won ? 'win' : opts.isPartial ? 'partial' : 'loss');
  const lives = opts.lives !== undefined && opts.lives !== null ? opts.lives : 0;
  const name = opts.challengerName !== undefined ? opts.challengerName : getChallengeName();
  return { score, maxScore, lives, outcome, name };
}

function _trackShareEvent(method, shareChannel, shareUrl, gameId, opts) {
  const shareSurface = (opts && (opts.shareSurface || opts.share_surface)) || '';
  const eventParams = {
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
  };
  if (shareSurface) {
    eventParams.share_surface = shareSurface;
  }
  trackEvent('share', eventParams);
}

export function buildShareText(opts, source) {
  opts = opts || runtimeState.lastEndGameOpts || {};
  const meta = getActiveGameMetadata();
  const gameId = opts.gameId || meta.gameId;
  const puzzleNum = opts.puzzleNum !== undefined ? opts.puzzleNum : meta.puzzleNum;
  const score = opts.score !== undefined ? opts.score : 0;
  const maxScore = opts.maxScore !== undefined ? opts.maxScore : 10;
  const won = !!opts.won;
  const outcome = opts.outcome || (won ? 'win' : opts.isPartial ? 'partial' : 'loss');
  const isPartial = outcome === 'partial';
  const lives = opts.lives !== undefined ? opts.lives : 0;
  const shareSource = source || opts.shareSource || opts.source || 'share';
  const challengePayload = _buildChallengePayloadFromOpts(opts);
  const url = buildShareUrl(opts.url, shareSource, gameId, puzzleNum, challengePayload);
  const isEs = isSpanishLocale();

  const regEntry = GAMES_REGISTRY.find((g) => g.id === gameId);
  const fallbackGameName =
    opts.gameName ||
    (regEntry
      ? _tKey(regEntry.nameKey, regEntry.defaultName, regEntry.defaultName, isEs ? 'es' : 'en')
      : isEs
        ? 'Trivia de Fútbol'
        : 'Daily Football Quiz');

  const titleFor = (en, es) => `⚽ Playmaker: ${isEs ? es || en : en} #${puzzleNum}`;
  const livesTag = ` · ❤️ ${lives} ${isEs ? 'vidas' : 'left'}`;
  const statusFor = (winText, partialText, lossText) =>
    `${won ? winText : isPartial ? partialText : lossText}${livesTag}`;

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
      subLine = isEs ? `🏛️ ${target}: Fichajes Récord` : `🏛️ ${target}: Record Transfers`;
      statusLine = isEs
        ? statusFor(
            `🏆 ¡TODOS LOS ${maxScore} FICHAJES ENCONTRADOS!`,
            `🎖️ ¡TABLERO COMPLETADO! · ${score}/${maxScore} fichajes encontrados`,
            `🎯 ${score}/${maxScore} fichajes encontrados`
          )
        : statusFor(
            `🏆 ALL ${maxScore} TRANSFERS FOUND!`,
            `🎖️ BOARD CLEARED! · ${score}/${maxScore} transfers found`,
            `🎯 ${score}/${maxScore} transfers found`
          );
      break;
    }
    case 'transfer_destination': {
      titleLine = titleFor('Transfer Destination', 'Destino de Fichaje');
      subLine = isEs
        ? `🧭 Trayectoria del Jugador (${maxScore} Fichajes)`
        : `🧭 Mystery Player Career Path (${maxScore} Transfers)`;
      statusLine = isEs
        ? statusFor(
            '🌟 ¡TRAYECTORIA COMPLETADA!',
            `🎖️ ¡TRAYECTORIA SUPERADA! · ${score}/${maxScore} clubes adivinados`,
            `🎯 ${score}/${maxScore} clubes adivinados`
          )
        : statusFor(
            '🌟 CAREER PATH COMPLETED!',
            `🎖️ CAREER SURVIVED! · ${score}/${maxScore} clubs guessed backwards`,
            `🎯 ${score}/${maxScore} clubs guessed backwards`
          );
      break;
    }
    case 'club_connect': {
      titleLine = titleFor('Club Connect', 'Conexión de Clubes');
      subLine = isEs ? '🔍 Conexión de Club Misterioso' : '🔍 Mystery Club Connection';
      statusLine = won
        ? (isEs
            ? `✨ ¡CONECTADO EN ${score} PISTA${score > 1 ? 'S' : ''}!`
            : `✨ CONNECTED IN ${score} REVEAL${score > 1 ? 'S' : ''}!`) + livesTag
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
          ? statusFor(
              '✅ ¡CADENA PERFECTA!',
              `🎖️ ¡CADENA SUPERADA! · ${score}/${maxScore} pasos resueltos`,
              `🎯 ${score}/${maxScore} pasos resueltos`
            )
          : statusFor(
              '✅ PERFECT CHAIN!',
              `🎖️ CHAIN SURVIVED! · ${score}/${maxScore} steps solved`,
              `🎯 ${score}/${maxScore} steps solved`
            );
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
      subLine = isEs ? `🏆 ${target} Bota de Oro` : `🏆 ${target} Golden Boot`;
      statusLine = isEs
        ? statusFor(
            `👑 ¡TODOS LOS ${maxScore} GOLEADORES ENCONTRADOS!`,
            `🎖️ ¡TABLERO COMPLETADO! · ${score}/${maxScore} goleadores adivinados`,
            `🎯 ${score}/${maxScore} goleadores adivinados`
          )
        : statusFor(
            `👑 ALL ${maxScore} TOP SCORERS FOUND!`,
            `🎖️ BOARD CLEARED! · ${score}/${maxScore} top scorers guessed`,
            `🎯 ${score}/${maxScore} top scorers guessed`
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
      subLine = isEs ? `✈️ Pasaporte de Club: ${club}` : `✈️ Club Passport: ${club}`;
      statusLine = isEs
        ? statusFor(
            '🌟 ¡PASAPORTE COMPLETADO!',
            `🎖️ ¡PASAPORTE SUPERADO! · ${score}/${maxScore} sellos obtenidos`,
            `🎯 ${score}/${maxScore} sellos obtenidos`
          )
        : statusFor(
            '🌟 PASSPORT COMPLETED!',
            `🎖️ LADDER SURVIVED! · ${score}/${maxScore} stamps collected`,
            `🎯 ${score}/${maxScore} stamps collected`
          );
      break;
    }
    case 'played_with': {
      titleLine = titleFor('Played With', 'Jugó Con');
      subLine = isEs ? '🤝 Compañeros del Jugador Misterioso' : '🤝 Mystery Player Teammates';
      statusLine = isEs
        ? statusFor(
            `🏆 ¡JUGADOR MISTERIOSO ADIVINADO! (${score}/${maxScore})`,
            `🎖️ ${score}/${maxScore}`,
            '❌ Jugador Misterioso Fallado'
          )
        : statusFor(
            `🏆 MYSTERY PLAYER SOLVED! (${score}/${maxScore})`,
            `🎖️ ${score}/${maxScore}`,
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
        ? statusFor(
            `🏆 ¡TODOS LOS ${maxScore} JUGADORES ENCONTRADOS!`,
            `🎖️ ¡INTERSECCIÓN SUPERADA! · ${score}/${maxScore} jugadores encontrados`,
            `🎯 ${score}/${maxScore} jugadores encontrados`
          )
        : statusFor(
            `🏆 ALL ${maxScore} PLAYERS FOUND!`,
            `🎖️ INTERSECTION SURVIVED! · ${score}/${maxScore} players found`,
            `🎯 ${score}/${maxScore} players found`
          );
      break;
    }
    case 'anyone_but': {
      titleLine = titleFor('Anyone But', 'Cualquiera Menos');
      const excluded =
        opts.targetName ||
        (typeof DAILY_ANYONE_BUT_GAME !== 'undefined' ? DAILY_ANYONE_BUT_GAME.excluded_player : '');
      subLine = excluded
        ? `🚫 ${excluded}`
        : isEs
          ? '🚫 Trivia Inversa'
          : '🚫 Inverse Football Trivia';
      statusLine = isEs
        ? statusFor(
            `🏆 ¡TODAS LAS ${maxScore} CASILLAS CONQUISTADAS!`,
            `🎖️ ¡TABLAS SUPERADAS! · ${score}/${maxScore} resueltas`,
            `🎯 ${score}/${maxScore} resueltas`
          )
        : statusFor(
            `🏆 ALL ${maxScore} SLOTS CONQUERED!`,
            `🎖️ TABLES SURVIVED! · ${score}/${maxScore} solved`,
            `🎯 ${score}/${maxScore} solved`
          );
      break;
    }
    case 'linem_up': {
      titleLine = titleFor("Lin'em Up", 'Once Inicial');
      const clash =
        opts.targetName ||
        (typeof DAILY_LINEM_UP_GAME !== 'undefined'
          ? `${DAILY_LINEM_UP_GAME.clash_name} (${DAILY_LINEM_UP_GAME.season})`
          : isEs
            ? 'Alineación Histórica'
            : 'Historic Lineup');
      subLine = `🏆 ${clash}`;
      statusLine = isEs
        ? statusFor(
            `🏆 ¡TODOS LOS ${maxScore} TITULARES ENCONTRADOS!`,
            `🎖️ ¡ALINEACIÓN SUPERADA! · ${score}/${maxScore} titulares acertados`,
            `🎯 ${score}/${maxScore} titulares acertados`
          )
        : statusFor(
            `🏆 ALL ${maxScore} STARTERS FOUND!`,
            `🎖️ LINEUP SURVIVED! · ${score}/${maxScore} starters solved`,
            `🎯 ${score}/${maxScore} starters solved`
          );
      break;
    }
    case 'teammates': {
      titleLine = titleFor('Teammates', 'Compañeros');
      const starName =
        (opts.targetName || '').trim() ||
        (typeof TEAMMATES_DATA !== 'undefined' &&
        TEAMMATES_DATA &&
        TEAMMATES_DATA.main_player &&
        TEAMMATES_DATA.main_player.name
          ? String(TEAMMATES_DATA.main_player.name).trim()
          : isEs
            ? 'Estrella del Día'
            : "Today's Star");
      subLine = `📸 ${starName}`;
      const isFullWin = outcome === 'win' || (won && !isPartial);
      statusLine = isEs
        ? isFullWin
          ? `🏆 ¡TODOS LOS ${maxScore} COMPAÑEROS ADIVINADOS!`
          : `${isPartial ? '🎖️' : '🎯'} ${score}/${maxScore} compañeros adivinados`
        : isFullWin
          ? `🏆 ALL ${maxScore} TEAMMATES NAMED!`
          : `${isPartial ? '🎖️' : '🎯'} ${score}/${maxScore} teammates named`;
      break;
    }
    case 'more_or_less': {
      titleLine = titleFor('More or Less', 'Más o Menos');
      statusLine = isEs
        ? statusFor(
            `🏆 ¡CADENA COMPLETADA! ${score}/${maxScore}`,
            `🎖️ ¡CADENA SUPERADA! · ${score}/${maxScore} comparaciones correctas`,
            `📊 ${score}/${maxScore} comparaciones correctas`
          )
        : statusFor(
            `🏆 CHAIN CONQUERED! ${score}/${maxScore}`,
            `🎖️ CHAIN SURVIVED! · ${score}/${maxScore} comparisons right`,
            `📊 ${score}/${maxScore} comparisons right`
          );
      break;
    }
    default: {
      titleLine = titleFor(fallbackGameName);
      const unit = isEs ? 'correctos' : 'correct';
      statusLine = statusFor(
        `✅ ${score}/${maxScore} ${unit}`,
        `🎖️ ${score}/${maxScore} ${unit}`,
        `❌ ${score}/${maxScore} ${unit}`
      );
      break;
    }
  }

  let rarityLine = '';
  if (
    (gameId === 'passport_fc' ||
      gameId === 'this_and_that' ||
      gameId === 'anyone_but' ||
      gameId === 'player_chain') &&
    typeof opts.rarityScore === 'number' &&
    Number.isFinite(opts.rarityScore)
  ) {
    const roundedRarity = Math.round(opts.rarityScore);
    const tierLabel = opts.rarityTier || (opts.rarityTierKey ? _tKey(opts.rarityTierKey, '') : '');
    if (tierLabel) {
      rarityLine = _tKey(
        'rarity_share_line',
        isEs
          ? `💎 Rareza: ${roundedRarity} (${tierLabel})`
          : `💎 Rarity Score: ${roundedRarity} (${tierLabel})`,
        { score: roundedRarity, tier: tierLabel }
      );
    } else {
      rarityLine = isEs ? `💎 Rareza: ${roundedRarity}` : `💎 Rarity Score: ${roundedRarity}`;
    }
  }

  return [titleLine, subLine, emojiGrid, statusLine, rarityLine, challengeLine, `🔗 ${url}`]
    .filter(Boolean)
    .join('\n');
}

function isMobileOrTouchDevice() {
  if (typeof navigator === 'undefined') return false;
  if (typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 0) return true;
  const ua = typeof navigator.userAgent === 'string' ? navigator.userAgent : '';
  if (/Android|iPhone|iPad|iPod|Mobile|webOS|BlackBerry|IEMobile|Opera Mini/i.test(ua)) {
    return true;
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    try {
      if (window.matchMedia('(pointer: coarse)').matches) return true;
    } catch (_) {}
  }
  return false;
}

function _performClipboardShare(opts, shareSource, resolvedGameId, resolvedPuzzleNum) {
  const text = buildShareText(opts, shareSource);
  const challengePayload = _buildChallengePayloadFromOpts(opts);
  const shareUrl = buildShareUrl(
    opts.url,
    shareSource,
    resolvedGameId,
    resolvedPuzzleNum,
    challengePayload
  );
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
  if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
    try {
      Promise.resolve(navigator.clipboard.writeText(text))
        .then(() => {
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
  const resolvedPuzzleNum = opts.puzzleNum !== undefined ? opts.puzzleNum : meta.puzzleNum;
  const fallbackSource = opts.source || opts.shareSource || 'share';

  if (
    !opts.forceClipboard &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    isMobileOrTouchDevice()
  ) {
    const webShareSource = opts.source || opts.shareSource || 'web_share';
    const fullText = buildShareText(opts, webShareSource);
    const challengePayload = _buildChallengePayloadFromOpts(opts);
    const shareUrl = buildShareUrl(
      opts.url,
      webShareSource,
      resolvedGameId,
      resolvedPuzzleNum,
      challengePayload
    );
    const lines = fullText.split('\n');
    const title = lines[0] || 'Playmaker';
    const lastLine = lines[lines.length - 1].trim();
    const normalizedLastLine = lastLine.replace(/^🔗\s*/, '');
    const strippedBody =
      lines.length > 1 && normalizedLastLine === shareUrl
        ? lines.slice(0, -1).join('\n').trim()
        : '';
    const shareBody = strippedBody || fullText;

    try {
      Promise.resolve(navigator.share({ title, text: shareBody, url: shareUrl }))
        .then(() => {
          _trackShareEvent('web_share', webShareSource, shareUrl, resolvedGameId, opts);
        })
        .catch((err) => {
          if (err && err.name === 'AbortError') {
            _trackShareEvent(
              'native_share_cancelled',
              webShareSource,
              shareUrl,
              resolvedGameId,
              opts
            );
            return;
          }
          _performClipboardShare(opts, fallbackSource, resolvedGameId, resolvedPuzzleNum);
        });
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') {
        _trackShareEvent('native_share_cancelled', webShareSource, shareUrl, resolvedGameId, opts);
        return;
      }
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
  const resolvedPuzzleNum = opts.puzzleNum !== undefined ? opts.puzzleNum : meta.puzzleNum;
  const text = buildShareText(opts, shareSource);
  const challengePayload = _buildChallengePayloadFromOpts(opts);
  const shareUrl = buildShareUrl(
    opts.url,
    shareSource,
    resolvedGameId,
    resolvedPuzzleNum,
    challengePayload
  );
  _trackShareEvent('whatsapp', shareSource, shareUrl, resolvedGameId, opts);
  window.open(
    'https://api.whatsapp.com/send?text=' + encodeURIComponent(text),
    '_blank',
    'noopener,noreferrer'
  );
}

export function remapEmojiGrid(gridStr) {
  if (!gridStr) return '';
  const prefs = getDisplayPrefs();
  let out = String(gridStr);
  if (prefs.contrast === 'high') {
    out = out.replace(/🟩/g, '🟧').replace(/🟨/g, '🟦');
  }
  if (prefs.theme === 'light') {
    out = out.replace(/⬛/g, '⬜');
  }
  return out;
}

export function buildEmojiGrid(score, maxScore, won, isPartial = false) {
  const cells = [];
  for (let i = 0; i < maxScore; i++) {
    cells.push(i < score ? '🟩' : isPartial ? '🟨' : '⬛');
  }
  const rows = [];
  for (let i = 0; i < cells.length; i += 5) {
    rows.push(cells.slice(i, i + 5).join(''));
  }
  return remapEmojiGrid(rows.join('\n'));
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
  const modalCard =
    (modal && typeof modal.querySelector === 'function'
      ? modal.querySelector('.fa-modal-card')
      : null) ||
    modal ||
    document.body;

  let box = $id('fa-manual-copy-box');
  let textarea = $id('fa-manual-copy-textarea');
  let labelEl = $id('fa-manual-copy-label');

  if (!box) {
    box = $el('div');
    box.id = 'fa-manual-copy-box';
    box.className = 'fa-manual-copy-box';

    labelEl = $el('label');
    labelEl.id = 'fa-manual-copy-label';
    labelEl.className = 'fa-manual-copy-label';
    if (typeof labelEl.setAttribute === 'function') {
      labelEl.setAttribute('for', 'fa-manual-copy-textarea');
    }

    textarea = $el('textarea');
    textarea.id = 'fa-manual-copy-textarea';
    textarea.className = 'fa-manual-copy-textarea';
    textarea.readOnly = true;
    if (typeof textarea.setAttribute === 'function') {
      textarea.setAttribute('readonly', 'readonly');
      textarea.setAttribute('rows', '4');
      textarea.setAttribute('aria-label', promptText);
    }

    box.appendChild(labelEl);
    box.appendChild(textarea);

    const bitWrapper = $id('bit-wrapper');
    if (
      modalCard &&
      typeof modalCard.insertBefore === 'function' &&
      bitWrapper &&
      bitWrapper.parentElement === modalCard
    ) {
      modalCard.insertBefore(box, bitWrapper);
    } else if (modalCard && typeof modalCard.appendChild === 'function') {
      modalCard.appendChild(box);
    }
  }

  if (labelEl) labelEl.textContent = promptText;
  if (box.classList && typeof box.classList.remove === 'function') {
    box.classList.remove('hidden');
  }
  if (textarea) {
    textarea.value = text;
    if (typeof textarea.focus === 'function') textarea.focus();
    if (typeof textarea.select === 'function') textarea.select();
    if (typeof textarea.setSelectionRange === 'function') {
      try {
        textarea.setSelectionRange(0, text.length);
      } catch (_) {}
    }
  }
}

function _fallbackShare(text) {
  let copied;
  const ta = $el('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  try {
    ta.select();
    copied = Boolean(document.execCommand('copy'));
  } catch (_) {
    copied = false;
  } finally {
    if (ta.parentNode && typeof ta.parentNode.removeChild === 'function') {
      ta.parentNode.removeChild(ta);
    } else if (document.body && typeof document.body.removeChild === 'function') {
      try {
        document.body.removeChild(ta);
      } catch (_) {}
    }
  }

  if (copied) {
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
