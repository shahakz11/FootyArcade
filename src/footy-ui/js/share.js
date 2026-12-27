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
    is_live_rarity: Boolean(opts.isLiveRarity),
    ...(tier && { rarity_tier: tier }),
    ...(pick && { rarest_pick: pick }),
  };
}
import { runtimeState } from './state.js';
import { GAMES_REGISTRY } from './registry.js';
import { toast } from './notifications.js';
import { getActiveGameMetadata, trackEvent } from './analytics.js';
import { encodeChallengePayload, getChallengeName } from './challenge-codec.js';
import {
  appendSocialUtm,
  copyTextViaExecCommand,
  executeWebShareOrCopy,
  isMobileOrTouchDevice,
} from './share-transport.js';

const _PLAYMAKER_ORIGIN = 'https://playmaker.best';
const _tLoc = (k, en, es) => {
  const isEs = isSpanishLocale();
  return _tKey(k, isEs ? es : en, {}, isEs ? 'es' : 'en');
};
const _posInt = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : 0;
};
const _outcome = (o) => o.outcome || (o.won ? 'win' : o.isPartial ? 'partial' : 'loss');
const _shareCtx = (raw) => {
  const opts = raw || runtimeState.lastEndGameOpts || {};
  const meta = getActiveGameMetadata();
  return [opts, meta, opts.gameId || meta.gameId, opts.puzzleNum ?? meta.puzzleNum];
};
const _emojiGrid = (o, outcome) =>
  o.customEmojiGrid
    ? remapEmojiGrid(o.customEmojiGrid)
    : buildEmojiGrid(o.score ?? 0, o.maxScore ?? 10, !!o.won, outcome === 'partial');
const _rarityTier = (o) => o.rarityTier || (o.rarityTierKey ? _tKey(o.rarityTierKey, '') : '');
const _activeLeague = (gameId, rawPath) => {
  const active = typeof window !== 'undefined' ? window.FootyLeagueMode?.active : null;
  const path = rawPath ?? (typeof window !== 'undefined' ? window.location?.pathname || '' : '');
  return active?.slug &&
    !/_(?:p|d)\d+\.html$/i.test(path) &&
    (!active.gameId || !gameId || active.gameId === gameId)
    ? active
    : null;
};
const _challengeApi = () => (typeof window !== 'undefined' ? window.FootyUI?._challengeApi : null);
const _lastShareAt = {};
const _throttle = (k) => {
  const now = Date.now();
  if (now - (_lastShareAt[k] || 0) < 600) return true;
  _lastShareAt[k] = now;
  return false;
};
function _defaultBaseUrl() {
  if (typeof window === 'undefined' || !window.location) return `${_PLAYMAKER_ORIGIN}/`;
  const { hostname: h, pathname: p, search = '', href } = window.location;
  return h === 'playmaker.best' || h === 'www.playmaker.best' || !p || p === '/'
    ? href
    : _PLAYMAKER_ORIGIN + (p.startsWith('/') ? p : '/' + p) + search;
}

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
  const base = rawUrl || _defaultBaseUrl();
  let _meta;
  const getMeta = () => {
    if (_meta === undefined) {
      try {
        _meta = getActiveGameMetadata() || null;
      } catch (_) {
        _meta = null;
      }
    }
    return _meta;
  };
  const resolveCampaignGameId = (pathname) => {
    if (gameId && typeof gameId === 'string' && gameId.trim()) return gameId.trim();
    const match =
      typeof pathname === 'string' &&
      pathname.match(/\/games\/([a-zA-Z0-9_-]+?)(?:_(?:d|p)\d+)?\.html/);
    if (match && match[1]) return match[1];
    const meta = getMeta();
    return meta?.gameId && meta.gameId !== 'lobby' ? meta.gameId : '';
  };
  const resolvePuzzleNum = (pathname) => {
    const explicitNum = _posInt(puzzleNum);
    if (explicitNum) return explicitNum;
    const permMatch = typeof pathname === 'string' && pathname.match(/_p(\d+)\.html$/);
    if (permMatch && parseInt(permMatch[1], 10) > 0) return parseInt(permMatch[1], 10);
    return _posInt(getMeta()?.puzzleNum);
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
    const activeLeague = _activeLeague(resolvedGameId, parsed.pathname);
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
        const qp = parseInt((psp.get('p') || psp.get('idx') || '').trim(), 10);
        const lp =
          (qp > 0 ? qp : 0) ||
          (Number.isInteger(activeLeague?.index) && activeLeague.index >= 0
            ? activeLeague.index + 1
            : 0) ||
          (resolvedPuzzleNum > 0 ? resolvedPuzzleNum : 0);
        if (lp > 0) tsp.set('p', String(lp));
      }
    } else if (isSameOriginOrLocal && resolvedGameId && resolvedPuzzleNum > 0) {
      targetUrl = new URL(buildGameBase(parsed.pathname, resolvedGameId, `_p${resolvedPuzzleNum}`));
    } else {
      targetUrl = parsed;
    }

    const sp = targetUrl.searchParams;
    'utm_source,utm_medium,utm_campaign,utm_content,utm_term,ref,source,c,oc'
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
    } else {
      const hp = new URLSearchParams(targetUrl.hash.slice(1));
      if (hp.has('c') || hp.has('oc')) targetUrl.hash = '';
    }
    return targetUrl.toString();
  } catch (e) {
    const clean = (base || `${_PLAYMAKER_ORIGIN}/`).split(/[?#]/)[0];
    const gId = resolveCampaignGameId(clean);
    const pNum = resolvePuzzleNum(clean);
    let out = gId && pNum > 0 ? buildGameBase(clean, gId, `_p${pNum}`) : clean;
    if (/[?&]mode=pass-and-play(?:&|$)/i.test(String(base || ''))) out += '?mode=pass-and-play';
    if (source) out = appendSocialUtm(out, { utmSource: source, utmCampaign: gId });
    return encodedChallenge ? `${out}#c=${encodeURIComponent(encodedChallenge)}` : out;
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
  const outcome = _outcome(opts);
  const lives = opts.lives ?? 0;
  const name = opts.challengerName ?? getChallengeName();
  const payload = { score, maxScore, lives, outcome, name };
  const meta = getActiveGameMetadata();
  const resolvedGameId = opts.gameId || (meta.gameId && meta.gameId !== 'lobby' ? meta.gameId : '');
  const resolvedPuzzleNum = _posInt(opts.puzzleNum) || _posInt(meta.puzzleNum);
  if (resolvedGameId) payload.gameId = resolvedGameId;
  if (resolvedPuzzleNum > 0) payload.puzzleNum = resolvedPuzzleNum;
  const rarity = opts.rarityScore != null ? Number(opts.rarityScore) : NaN;
  if (Number.isFinite(rarity)) payload.rarityScore = Math.round(rarity);
  const solveSec = opts.solveTimeSec != null ? Number(opts.solveTimeSec) : 0;
  if (Number.isFinite(solveSec) && solveSec > 0) payload.solveTimeSec = Math.round(solveSec);
  return payload;
}

function _trackShareEvent(method, shareChannel, shareUrl, gameId, opts, extraFields) {
  const shareSurface = opts?.shareSurface || opts?.share_surface;
  const entrySource = opts?.entrySource || opts?.entry_source;
  trackEvent('share', {
    method,
    shareChannel,
    shareUrl,
    extraDetails: `share_channel: ${shareChannel}`,
    gameId,
    won: opts.won,
    outcome: _outcome(opts),
    score: opts.score,
    maxScore: opts.maxScore,
    lives: opts.lives,
    ...(shareSurface && { share_surface: shareSurface }),
    ...(entrySource && { entry_source: entrySource }),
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
  raw = raw || _defaultBaseUrl();
  try {
    const parsed = new URL(raw, _PLAYMAKER_ORIGIN);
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

export function buildShareText(rawOpts, source) {
  const [opts, , gameId, puzzleNum] = _shareCtx(rawOpts);
  const score = opts.score ?? 0;
  const maxScore = opts.maxScore ?? 10;
  const won = !!opts.won;
  const outcome = _outcome(opts);
  const isPartial = outcome === 'partial';
  const lives = opts.lives ?? 0;
  const shareSource = source || opts.shareSource || opts.source || 'share';
  const url = _buildShareUrlForOpts(opts, shareSource, gameId, puzzleNum);
  const isEs = isSpanishLocale();
  const lang = isEs ? 'es' : 'en';
  const t = (en, es) => (isEs ? es : en);
  const fallbackGameName = _resolveImageGameName(gameId, opts.gameName, lang);

  if (opts.passAndPlay && typeof opts.passAndPlay === 'object') {
    const pnp = opts.passAndPlay;
    const n = (v, d = 0) => Number(v) || d;
    const p1Name = _sanitizeShareName(pnp.p1?.name, t('Player 1', 'Jugador 1'));
    const p2Name = _sanitizeShareName(pnp.p2?.name, t('Player 2', 'Jugador 2'));
    const p1Score = n(pnp.p1?.score);
    const p2Score = n(pnp.p2?.score);
    const maxL = n(pnp.livesPerPlayer, 5);
    const pLine = (ic, name, p, scVal) =>
      `${ic} ${name}: ${scVal} (❤️ ${n(p?.lives)}/${n(p?.maxLives, maxL)})`;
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
    const puzzleSuffix = _posInt(puzzleNum) ? ` #${puzzleNum}` : '';
    const sc = n(pnp.shotClockSeconds);
    const s = pnp.series && typeof pnp.series === 'object' ? pnp.series : null;
    const sP1 = n(s?.p1Wins);
    const sP2 = n(s?.p2Wins);
    const sDraws = n(s?.draws);
    return [
      `⚽ Playmaker ${t('Pass & Play', 'Pasar y Jugar')}: ${fallbackGameName}${puzzleSuffix}`,
      pnp.puzzleLabel ? `🎯 ${pnp.puzzleLabel}` : '',
      sc > 0 ? `⏱️ ${t('Shot clock', 'Reloj de turno')}: ${sc}s` : '',
      isDraw
        ? t("🤝 It's a draw in 2P Pass & Play!", '🤝 ¡Empate en duelo local 2J!')
        : t(`🏆 ${winnerName} wins!`, `🏆 ¡Gana ${winnerName}!`),
      !isDraw && pnp.tiebreaker === 'lives'
        ? t('⚖️ Tie-breaker: More lives left', '⚖️ Desempate: Más vidas restantes')
        : !isDraw && pnp.tiebreaker === 'hints'
          ? t('⚖️ Tie-breaker: Fewer hints used', '⚖️ Desempate: Menos pistas usadas')
          : '',
      pLine('🟣', p1Name, pnp.p1, p1Score),
      pLine('🟢', p2Name, pnp.p2, p2Score),
      sP1 + sP2 + sDraws > 0
        ? `📊 ${t('Series', 'Serie')}: ${p1Name} ${sP1}–${sP2} ${p2Name}${sDraws > 0 ? ` (${sDraws}${t('D', 'E')})` : ''}`
        : '',
      t(
        'Play a 2-player local match on one device:',
        '¿Os atrevéis a jugar un duelo 2J en el mismo dispositivo?'
      ),
      `🔗 ${url}`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  let resolvedSharePath = '';
  if (opts.url) {
    try {
      resolvedSharePath = new URL(opts.url, _PLAYMAKER_ORIGIN).pathname;
    } catch (_) {
      resolvedSharePath = String(opts.url).split(/[?#]/)[0];
    }
  } else if (typeof window !== 'undefined') {
    resolvedSharePath = window.location?.pathname || '';
  }
  const activeLeagueName = _resolveImageLeagueName(gameId, '', resolvedSharePath);
  const leaguePrefix = activeLeagueName ? `${activeLeagueName} · ` : '';

  const titleFor = (en, es) => `⚽ Playmaker: ${leaguePrefix}${isEs ? es || en : en} #${puzzleNum}`;
  const livesTag = ` · ❤️ ${lives} ${t('left', 'vidas')}`;
  const ratio = `${score}/${maxScore}`;
  const statusFor = (winText, partialText, lossText) =>
    `${won ? winText : isPartial ? partialText : lossText}${livesTag}`;
  const sbu = (wEn, wEs, pEn, pEs, uEn, uEs) =>
    statusFor(
      t(wEn, wEs),
      `🎖️ ${t(pEn, pEs)} · ${ratio} ${t(uEn, uEs)}`,
      `🎯 ${ratio} ${t(uEn, uEs)}`
    );

  let titleLine;
  let subLine = '';
  const emojiGrid = _emojiGrid(opts, outcome);
  let statusLine;
  const challengeLine = isEs
    ? _tKey('share_challenge', '¿Puedes superar mi puntuación?')
    : 'Can you beat my score?';

  const allFound = (en, es, ic = '🏆') =>
    t(`${ic} ALL ${maxScore} ${en} FOUND!`, `${ic} ¡TODOS LOS ${maxScore} ${es} ENCONTRADOS!`);

  switch (gameId) {
    case 'top_transfers': {
      titleLine = titleFor('Top Transfers', 'Top Fichajes');
      const rt = t('Record Transfers', 'Fichajes Récord');
      const target =
        opts.targetName ||
        (typeof DAILY_TRANSFER_GAME !== 'undefined' ? DAILY_TRANSFER_GAME.name : rt);
      subLine = `🏛️ ${target}: ${rt}`;
      statusLine = sbu(
        allFound('TRANSFERS', 'FICHAJES'),
        allFound('TRANSFERS', 'FICHAJES'),
        'BOARD CLEARED!',
        '¡TABLERO COMPLETADO!',
        'transfers found',
        'fichajes encontrados'
      );
      break;
    }
    case 'transfer_destination':
      titleLine = titleFor('Transfer Destination', 'Destino de Fichaje');
      subLine = t(
        `🧭 Mystery Player Career Path (${maxScore} Transfers)`,
        `🧭 Trayectoria del Jugador (${maxScore} Fichajes)`
      );
      statusLine = sbu(
        '🌟 CAREER PATH COMPLETED!',
        '🌟 ¡TRAYECTORIA COMPLETADA!',
        'CAREER SURVIVED!',
        '¡TRAYECTORIA SUPERADA!',
        'clubs guessed backwards',
        'clubes adivinados'
      );
      break;
    case 'club_connect': {
      titleLine = titleFor('Club Connect', 'Conexión de Clubes');
      subLine = t('🔍 Mystery Club Connection', '🔍 Conexión de Club Misterioso');
      const isSurrender = !won && (opts.outcomeReason === 'give_up' || lives > 0);
      statusLine = won
        ? t(
            `✨ CONNECTED IN ${score} REVEAL${score > 1 ? 'S' : ''}!`,
            `✨ ¡CONECTADO EN ${score} PISTA${score > 1 ? 'S' : ''}!`
          ) + livesTag
        : isSurrender
          ? t('🏳️ Gave up', '🏳️ Rendición') + livesTag
          : t('❌ Connection Missed · 💔 Out of lives', '❌ Conexión Fallida · 💔 Sin vidas');
      break;
    }
    case 'player_chain':
      titleLine = titleFor('Player Chain', 'Cadena de Jugadores');
      subLine = t(
        `🔗 Teammate Chain (${maxScore} Steps)`,
        `🔗 Cadena de Compañeros (${maxScore} Pasos)`
      );
      statusLine = opts.didInstantWin
        ? t(
            '⭐️ INSTANT WIN! · 🎯 1-step direct teammate connection!',
            '⭐️ ¡VICTORIA DIRECTA! · 🎯 ¡Conexión en 1 solo paso!'
          )
        : sbu(
            '✅ PERFECT CHAIN!',
            '✅ ¡CADENA PERFECTA!',
            'CHAIN SURVIVED!',
            '¡CADENA SUPERADA!',
            'steps solved',
            'pasos resueltos'
          );
      break;
    case 'top_scorers': {
      titleLine = titleFor('Top Scorers', 'Máximos Goleadores');
      const gb = t('Golden Boot', 'Bota de Oro');
      const target =
        opts.targetName ||
        (typeof DAILY_SCORERS_GAME !== 'undefined'
          ? `${DAILY_SCORERS_GAME.league} ${DAILY_SCORERS_GAME.season}`
          : gb);
      subLine = `🏆 ${target} ${gb}`;
      const win = allFound('TOP SCORERS', 'GOLEADORES', '👑');
      statusLine = sbu(
        win,
        win,
        'BOARD CLEARED!',
        '¡TABLERO COMPLETADO!',
        'top scorers guessed',
        'goleadores adivinados'
      );
      break;
    }
    case 'passport_fc': {
      titleLine = titleFor('Passport FC', 'Pasaporte FC');
      const cp = t('Club Passport', 'Pasaporte de Club');
      const club =
        opts.targetName ||
        (typeof DAILY_PASSPORT_GAME !== 'undefined' ? DAILY_PASSPORT_GAME.club : cp);
      subLine = `✈️ ${cp}: ${club}`;
      statusLine = sbu(
        '🌟 PASSPORT COMPLETED!',
        '🌟 ¡PASAPORTE COMPLETADO!',
        'LADDER SURVIVED!',
        '¡PASAPORTE SUPERADO!',
        'stamps collected',
        'sellos obtenidos'
      );
      break;
    }
    case 'played_with':
      titleLine = titleFor('Played With', 'Jugó Con');
      subLine = t('🤝 Mystery Player Teammates', '🤝 Compañeros del Jugador Misterioso');
      statusLine = statusFor(
        t(`🏆 MYSTERY PLAYER SOLVED! (${ratio})`, `🏆 ¡JUGADOR MISTERIOSO ADIVINADO! (${ratio})`),
        `🎖️ ${ratio}`,
        t('❌ Mystery Player Missed', '❌ Jugador Misterioso Fallado')
      );
      break;
    case 'this_and_that': {
      titleLine = titleFor('This & That', 'Esto y Aquello');
      const rawTarget = (opts.targetName || '').trim();
      subLine =
        !rawTarget || /^(this\s*&\s*that|esto\s+y\s+aquello)$/i.test(rawTarget)
          ? t('🔀 Footballer Intersection', '🔀 Intersección de Futbolistas')
          : `🔀 ${rawTarget}`;
      const win = allFound('PLAYERS', 'JUGADORES');
      statusLine = sbu(
        win,
        win,
        'INTERSECTION SURVIVED!',
        '¡INTERSECCIÓN SUPERADA!',
        'players found',
        'jugadores encontrados'
      );
      break;
    }
    case 'anyone_but': {
      titleLine = titleFor('Anyone But', 'Cualquiera Menos');
      const excluded =
        opts.targetName ||
        (typeof DAILY_ANYONEBUT_GAME !== 'undefined' ? DAILY_ANYONEBUT_GAME.excluded_player : '');
      subLine = excluded ? `🚫 ${excluded}` : t('🚫 Inverse Football Trivia', '🚫 Trivia Inversa');
      statusLine = sbu(
        `🏆 ALL ${maxScore} SLOTS CONQUERED!`,
        `🏆 ¡TODAS LAS ${maxScore} CASILLAS CONQUISTADAS!`,
        'TABLES SURVIVED!',
        '¡TABLAS SUPERADAS!',
        'solved',
        'resueltas'
      );
      break;
    }
    case 'linem_up': {
      titleLine = titleFor("Lin'em Up", 'Once Inicial');
      const clash =
        opts.targetName ||
        (typeof DAILY_LINEMUP_GAME !== 'undefined'
          ? `${DAILY_LINEMUP_GAME.clash_name} (${DAILY_LINEMUP_GAME.season})`
          : t('Historic Lineup', 'Alineación Histórica'));
      subLine = `🏆 ${clash}`;
      const win = allFound('STARTERS', 'TITULARES');
      statusLine = sbu(
        win,
        win,
        'LINEUP SURVIVED!',
        '¡ALINEACIÓN SUPERADA!',
        'starters solved',
        'titulares acertados'
      );
      break;
    }
    case 'teammates': {
      titleLine = titleFor('Teammates', 'Compañeros');
      const starName =
        (opts.targetName || '').trim() ||
        (typeof TEAMMATES_DATA !== 'undefined' && TEAMMATES_DATA?.main_player?.name
          ? String(TEAMMATES_DATA.main_player.name).trim()
          : t("Today's Star", 'Estrella del Día'));
      subLine = `📸 ${starName}`;
      const isFullWin = outcome === 'win' || (won && !isPartial);
      statusLine = isFullWin
        ? t(
            `🏆 ALL ${maxScore} TEAMMATES NAMED!`,
            `🏆 ¡TODOS LOS ${maxScore} COMPAÑEROS ADIVINADOS!`
          )
        : `${isPartial ? '🎖️' : '🎯'} ${ratio} ${t('teammates named', 'compañeros adivinados')}`;
      break;
    }
    case 'more_or_less':
      titleLine = titleFor('More or Less', 'Más o Menos');
      statusLine = statusFor(
        t(`🏆 CHAIN CONQUERED! ${ratio}`, `🏆 ¡CADENA COMPLETADA! ${ratio}`),
        t(
          `🎖️ CHAIN SURVIVED! · ${ratio} comparisons right`,
          `🎖️ ¡CADENA SUPERADA! · ${ratio} comparaciones correctas`
        ),
        t(`📊 ${ratio} comparisons right`, `📊 ${ratio} comparaciones correctas`)
      );
      break;
    default: {
      titleLine = titleFor(fallbackGameName);
      const unit = t('correct', 'correctos');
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
    const tierLabel = _rarityTier(opts);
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
  const copiedLabel = _tLoc('copied_btn', 'COPIED ✓', 'COPIADO ✓');
  if (!copyBtn.classList?.contains?.('is-copied')) {
    copyBtn._faDefaultHtml = copyBtn.innerHTML;
  }
  copyBtn.classList?.add?.('is-copied');
  copyBtn.setAttribute?.('data-copied', 'true');
  copyBtn.innerHTML =
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>' +
    ` <span>${copiedLabel}</span>`;
  if (_copyBtnRevertTimer) clearTimeout(_copyBtnRevertTimer);
  _copyBtnRevertTimer = setTimeout(() => {
    _copyBtnRevertTimer = null;
    const btn = $id('modal-copy-btn');
    if (!btn) return;
    btn.classList?.remove?.('is-copied');
    btn.removeAttribute?.('data-copied');
    if (typeof btn._faDefaultHtml === 'string') btn.innerHTML = btn._faDefaultHtml;
  }, 2000);
}

function _finishClipboardShare(copied, text, shareSource, shareUrl, resolvedGameId, opts) {
  if (copied) {
    _triggerCopyBtnConfirmation();
    playSfx('shareCopy');
    toast(_tKey('copied_toast', 'Copied result to clipboard!'), 'success');
  } else {
    toast(
      _tLoc(
        'copy_failed_toast',
        'Could not copy automatically. Copy your result below.',
        'No se pudo copiar automáticamente. Copia tu resultado abajo.'
      ),
      'error'
    );
    _showManualCopyBox(text);
  }
  _trackShareEvent(
    copied ? 'clipboard' : 'manual_copy_fallback',
    shareSource,
    shareUrl,
    resolvedGameId,
    opts
  );
}

/**
 * Shares the canonical game card via native Web Share API on mobile/touch devices,
 * falling back to clipboard copy on desktop, non-abort errors, or when forceClipboard is set.
 */
export function share(rawOpts) {
  if (_throttle('share')) return;

  const [opts, , resolvedGameId, resolvedPuzzleNum] = _shareCtx(rawOpts);
  const fallbackSource = opts.source || opts.shareSource || 'share';
  const webShareSource = opts.source || opts.shareSource || 'web_share';
  const shareText = buildShareText(opts, webShareSource);
  const shareUrl = _buildShareUrlForOpts(opts, webShareSource, resolvedGameId, resolvedPuzzleNum);
  const clipText =
    webShareSource === fallbackSource ? shareText : buildShareText(opts, fallbackSource);
  const clipUrl =
    webShareSource === fallbackSource
      ? shareUrl
      : _buildShareUrlForOpts(opts, fallbackSource, resolvedGameId, resolvedPuzzleNum);

  const finishClip = (ok) =>
    _finishClipboardShare(ok, clipText, fallbackSource, clipUrl, resolvedGameId, opts);
  const nav = typeof navigator !== 'undefined' ? navigator : null;
  if (!opts.forceClipboard && typeof nav?.share === 'function' && isMobileOrTouchDevice(nav)) {
    executeWebShareOrCopy({
      title: shareText.split('\n')[0] || 'Playmaker',
      shareText,
      shareUrl,
      clipboardText: clipText,
      clipboardUrl: clipUrl,
    }).then((res) => {
      if (res.method === 'web_share') {
        toast(_tLoc('share_success_toast', 'Result shared!', '¡Resultado compartido!'), 'success');
        _trackShareEvent('web_share', webShareSource, res.url, resolvedGameId, opts);
      } else if (res.method === 'cancelled') {
        _trackShareEvent('native_share_cancelled', webShareSource, res.url, resolvedGameId, opts);
      } else {
        finishClip(res.copied);
      }
    });
    return;
  }
  if (nav?.clipboard?.writeText) {
    nav.clipboard.writeText(clipText).then(
      () => finishClip(true),
      () => finishClip(copyTextViaExecCommand(clipText))
    );
  } else {
    finishClip(copyTextViaExecCommand(clipText));
  }
}

function _openSocialShare(rawOpts, source, urlBase, toastKey, enToast, esToast) {
  if (_throttle(source)) return;

  const [opts, , resolvedGameId, resolvedPuzzleNum] = _shareCtx(rawOpts);
  const text = buildShareText(opts, source);
  const shareUrl = _buildShareUrlForOpts(opts, source, resolvedGameId, resolvedPuzzleNum);
  _trackShareEvent(source, source, shareUrl, resolvedGameId, opts);
  window.open(urlBase + encodeURIComponent(text), '_blank', 'noopener,noreferrer');
  toast(_tLoc(toastKey, enToast, esToast), 'success');
}

/**
 * Opens WhatsApp with pre-filled share card text.
 */
export function shareWhatsApp(opts) {
  _openSocialShare(
    opts,
    'whatsapp',
    'https://api.whatsapp.com/send?text=',
    'whatsapp_opened_toast',
    'Opening WhatsApp…',
    'Abriendo WhatsApp…'
  );
}

/**
 * Opens X (Twitter) intent composer with pre-filled share card text.
 */
export function shareX(opts) {
  _openSocialShare(
    opts,
    'x_twitter',
    'https://x.com/intent/tweet?text=',
    'x_opened_toast',
    'Opening X…',
    'Abriendo X…'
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

function _resolveImageLeagueName(resolvedGameId, explicitLeagueName, rawPath) {
  if (explicitLeagueName) return String(explicitLeagueName).trim();
  const active = _activeLeague(resolvedGameId, rawPath);
  return active?.leagueName ? String(active.leagueName).trim() : '';
}

const _toastImgErr = (lang) =>
  toast(_tKey('img_err', lang === 'es' ? 'Error PNG.' : 'PNG error.', {}, lang), 'error');

function _finalizeImageExport(result, lang, trackFn) {
  if (result.method === 'web_share_image' || result.method === 'cancelled') {
    trackFn(result.method === 'cancelled' ? 'native_share_cancelled' : result.method);
  } else if (result.downloaded === false) {
    _toastImgErr(lang);
    trackFn('image_download_failed', { outcome_reason: 'download_unavailable' });
  } else {
    toast(_tKey('img_ok', lang === 'es' ? '¡PNG listo!' : 'PNG saved!', {}, lang), 'success');
    trackFn('image_download');
  }
  return result;
}

function _handleImageExportError(err, lang, trackFn) {
  const outcome_reason =
    String(err?.name || 'unknown_error')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 48) || 'unknown_error';
  _toastImgErr(lang);
  trackFn('image_error', { outcome_reason });
  return { method: 'error', error: err };
}

function _resolveRenderer(opts) {
  return typeof opts.loadRenderer === 'function' ? opts.loadRenderer() : _loadScorecardImage();
}

function _initScorecardShare(rawOpts) {
  const [opts, meta, gameId, resolvedPuzzleNum] = _shareCtx(rawOpts);
  const resolvedGameId = gameId || 'playmaker';
  const lang = isSpanishLocale() ? 'es' : 'en';
  const shareSource = opts.source || opts.shareSource || 'image';
  const shareUrl = _buildShareUrlForOpts(opts, shareSource, resolvedGameId, resolvedPuzzleNum);
  const outcome = _outcome(opts);
  const ctx = {
    opts,
    meta,
    resolvedGameId,
    resolvedPuzzleNum,
    lang,
    shareUrl,
    shareText: buildShareText(opts, shareSource),
    displayPrefs: opts.displayPrefs || getDisplayPrefs(),
    resolveGameName: _resolveImageGameName,
    resolveLeagueName: _resolveImageLeagueName,
    challengeApi: _challengeApi(),
    defaultPlayerName: getChallengeName(),
    emojiGrid: _emojiGrid(opts, outcome),
    rarityTier: _rarityTier(opts),
  };
  const track = (m, extra) => _trackShareEvent(m, 'image', shareUrl, resolvedGameId, opts, extra);
  return { opts, lang, ctx, track };
}

/**
 * Renders the Canvas 2D PNG scorecard for inline preview and returns dataUrl plus
 * explicit Save PNG (download) and Share Image (Web Share / download fallback) helpers.
 */
export async function renderScorecardPreview(rawOpts) {
  const { opts, lang, ctx, track } = _initScorecardShare(rawOpts);
  const renderer = await _resolveRenderer(opts);
  const surfaces = { save_png: 'png_preview_save_btn', share_image: 'png_preview_share_btn' };
  const trackFor = (action) => (m, extra) =>
    track(m, surfaces[action] ? { ...extra, share_surface: surfaces[action] } : extra);
  return renderer.createScorecardPreview(ctx, {
    onExport: (res, action) => _finalizeImageExport(res, lang, trackFor(action)),
    onError: (err, action) => _handleImageExportError(err, lang, trackFor(action)),
  });
}

/**
 * Lazily loads the Canvas 2D PNG generator, renders a 1080x1080 scorecard PNG,
 * and shares it via navigator.share({ files }) or falls back to a PNG download.
 */
export async function shareImage(rawOpts) {
  const { opts, lang, ctx, track } = _initScorecardShare(rawOpts);
  try {
    const renderer = await _resolveRenderer(opts);
    return _finalizeImageExport(
      await renderer.buildScorecardRenderSpec(ctx).renderAndShare(),
      lang,
      track
    );
  } catch (err) {
    return _handleImageExportError(err, lang, track);
  }
}

/**
 * Lazily loads scorecard-image.js, renders a 1080x1080 Open Challenge leaderboard PNG,
 * exports it via Web Share or PNG download, and tracks `open_challenge_shared`.
 */
export async function shareOpenChallengeImage(opts = {}) {
  const challengeApi = _challengeApi();
  const meta = getActiveGameMetadata();
  const challenge = opts.challenge || runtimeState.activeOpenChallenge || {};
  const resolvedGameId = opts.gameId || challenge.gameId || meta.gameId || 'playmaker';
  const resolvedPuzzleNum = opts.puzzleNum ?? challenge.puzzleNum ?? meta.puzzleNum;
  const shareSurface = opts.shareSurface || 'oc_dashboard';
  const lang = opts.lang ? (opts.lang === 'es' ? 'es' : 'en') : isSpanishLocale() ? 'es' : 'en';
  const shareUrl =
    opts.shareUrl ||
    challengeApi?.buildOpenChallengeUrl?.(challenge.id, {
      ...challenge,
      lang,
      utmSource: 'image',
    }) ||
    _buildShareUrlForOpts(
      { gameId: resolvedGameId, puzzleNum: resolvedPuzzleNum },
      'image',
      resolvedGameId,
      resolvedPuzzleNum
    );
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
    const result = await renderer.executeOpenChallengeImageShare({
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
    return _finalizeImageExport(result, lang, trackOc);
  } catch (err) {
    return _handleImageExportError(err, lang, trackOc);
  }
}

function _showManualCopyBox(text) {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return;
  const promptText = _tLoc(
    'manual_copy_prompt',
    'Copy your result manually:',
    'Copia tu resultado manualmente:'
  );

  const modal = $id('result-modal');
  const modalCard = modal?.querySelector?.('.fa-modal-card') || modal || document.body;

  let box = $id('fa-manual-copy-box');
  let textarea = $id('fa-manual-copy-textarea');
  let labelEl = $id('fa-manual-copy-label');

  if (!box) {
    const mk = (tag, id) => Object.assign($el(tag), { id, className: id });
    const sa = (el, k, v) => el.setAttribute?.(k, v);
    box = mk('div', 'fa-manual-copy-box');
    labelEl = mk('label', 'fa-manual-copy-label');
    sa(labelEl, 'for', 'fa-manual-copy-textarea');
    textarea = Object.assign(mk('textarea', 'fa-manual-copy-textarea'), { readOnly: true });
    sa(textarea, 'readonly', 'readonly');
    sa(textarea, 'rows', '4');
    sa(textarea, 'aria-label', promptText);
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
