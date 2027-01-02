// Standardised Game-Specific Share Cards, WhatsApp Share & Clipboard Fallbacks
import {
  $id,
  $el,
  getLocale,
  getLocalePrefix,
  pickLocale,
  _tKey,
  getDisplayPrefs,
  remapEmojiGrid,
  formatSolveTime,
} from './core.js';

function extractRarityEventFields(o) {
  if (!Number.isFinite(o?.rarityScore)) return;
  const tier = o.rarityTierKey || o.rarityTier;
  const pick = typeof o.rarestPick === 'string' ? o.rarestPick : o.rarestPick?.name;
  return {
    rarity_score: Math.round(o.rarityScore),
    is_live_rarity: !!o.isLiveRarity,
    ...(tier && { rarity_tier: tier }),
    ...(pick && { rarest_pick: pick }),
  };
}
import { runtimeState } from './state.js';
import { GAMES_REGISTRY } from './registry.js';
import { toast } from './notifications.js';
import { getActiveGameMetadata, trackEvent } from './analytics.js';
import {
  encodeChallengePayload,
  getChallengeName,
  sanitizeChallengeName,
} from './challenge-codec.js';
import { formatH2HShareText } from './h2h-share-copy.js';
import {
  appendSocialUtm,
  copyTextViaExecCommand,
  executeWebShareOrCopy,
  isMobileOrTouchDevice,
  openExternalPopup,
  triggerCopyButtonConfirmation,
} from './share-transport.js';

const _PLAYMAKER_ORIGIN = 'https://playmaker.best';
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
    : (_w()?.FootyUI?.buildEmojiGrid?.(
        o.score ?? 0,
        o.maxScore ?? 10,
        !!o.won,
        outcome === 'partial'
      ) ?? '');
const _rarityTier = (o) => o.rarityTier || (o.rarityTierKey ? _tKey(o.rarityTierKey, '') : '');
const _w = () => (typeof window < 'u' ? window : null);
const _low = (v) =>
  String(v || '')
    .trim()
    .toLowerCase();
const _activeLeague = (gameId, rawPath) => {
  const w = _w();
  const active = w?.FootyLeagueMode?.active || null;
  const path = rawPath ?? (w?.location?.pathname || '');
  return active?.slug &&
    !/_(?:p|d)\d+\.html$/i.test(path) &&
    (!active.gameId || !gameId || active.gameId === gameId)
    ? active
    : null;
};
const _cpState = () => _w()?.__FA_CUSTOM_PUZZLE__;
const _activeCustomPuzzle = (o) =>
  (o?.isCustomPuzzle && o.customPuzzleMeta) || (_cpState()?.active ? _cpState() : null);
const _readActiveCpHash = (u) =>
  /(?:^|[#&])cp=([^&]+)/.exec(u?.hash || _w()?.location?.hash || '')?.[1]?.trim() ||
  String(_cpState()?.encoded || '').trim();
const _challengeApi = () => _w()?.FootyUI?._challengeApi || null;
const _lastShareAt = {};
const _throttle = (k) => {
  const now = Date.now();
  if (now - (_lastShareAt[k] || 0) < 600) return true;
  _lastShareAt[k] = now;
  return false;
};
function _defaultBaseUrl() {
  const loc = _w()?.location;
  if (!loc) return `${_PLAYMAKER_ORIGIN}/`;
  const { hostname: h, pathname: p, search = '', href } = loc;
  return /^(?:www\.)?playmaker\.best$/.test(h) || !p || p === '/'
    ? href
    : _PLAYMAKER_ORIGIN + (p[0] === '/' ? p : '/' + p) + search;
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
  const enc = challengePayload ? encodeChallengePayload(challengePayload) : '';
  const base = rawUrl || _defaultBaseUrl();
  let _m;
  const meta = () => {
    if (_m === undefined)
      try {
        _m = getActiveGameMetadata() || null;
      } catch (_) {
        _m = null;
      }
    return _m;
  };
  const getGid = (p) => {
    if (typeof gameId === 'string' && gameId.trim()) return gameId.trim();
    const m = p.match(/\/games\/([\w-]+?)(?:_(?:d|p)\d+)?\.html/);
    const id = m?.[1] || meta()?.gameId;
    return id && id !== 'lobby' ? id : '';
  };
  const getPnum = (p) =>
    _posInt(puzzleNum) || _posInt(p.match(/_p(\d+)\.html$/)?.[1]) || _posInt(meta()?.puzzleNum);
  const gameBase = (p, g, suf = '') => {
    const m = p.match(/^\/([a-z]{2})(?:\/|$)/i);
    return `${_PLAYMAKER_ORIGIN}${m ? `/${m[1].toLowerCase()}` : !rawUrl ? getLocalePrefix() : ''}/games/${g}${suf}.html`;
  };
  try {
    const u = new URL(base, _PLAYMAKER_ORIGIN);
    const p = u.pathname,
      g = getGid(p),
      pn = getPnum(p),
      psp = u.searchParams,
      pnp = _low(psp.get('mode')) === 'pass-and-play',
      act = _activeLeague(g, p),
      slug = _low(psp.get('league')) || _low(act?.slug),
      cpEncoded = !enc ? _readActiveCpHash(u) : '',
      local =
        /^(?:(?:www\.)?playmaker\.best|localhost|127\.0\.0\.1)$/.test(u.hostname) ||
        u.hostname === _w()?.location?.hostname;
    let out = u;
    if (local && g && (cpEncoded || slug)) {
      out = new URL(gameBase(p, g));
      if (!cpEncoded) {
        const tsp = out.searchParams;
        tsp.set('league', slug);
        const lm =
          (psp.get('match') || '').trim() ||
          (g === 'linem_up' && act?.matchId ? String(act.matchId).trim() : '');
        if (lm) tsp.set('match', lm);
        else {
          const lp =
            _posInt(psp.get('p') || psp.get('idx')) ||
            (Number.isInteger(act?.index) && act.index >= 0 ? act.index + 1 : 0) ||
            pn;
          if (lp > 0) tsp.set('p', String(lp));
        }
      }
    } else if (local && g && pn > 0) out = new URL(gameBase(p, g, `_p${pn}`));
    const sp = out.searchParams;
    for (const k of 'utm_source,utm_medium,utm_campaign,utm_content,utm_term,ref,source,c,oc'.split(
      ','
    ))
      sp.delete(k);
    if (pnp) sp.set('mode', 'pass-and-play');
    if (source) {
      sp.set('utm_source', source);
      sp.set('utm_medium', 'social_share');
      if (g) sp.set('utm_campaign', g);
    }
    if (enc) out.hash = `c=${enc}`;
    else if (cpEncoded) out.hash = `cp=${cpEncoded}`;
    else if (/(?:^|[#&])(?:c|oc)(?:=|&|$)/.test(out.hash)) out.hash = '';
    return out.toString();
  } catch (_) {
    const clean = String(base || `${_PLAYMAKER_ORIGIN}/`).split(/[?#]/)[0],
      g = getGid(clean),
      pn = getPnum(clean);
    let out = g && pn > 0 ? gameBase(clean, g, `_p${pn}`) : clean;
    if (/[?&]mode=pass-and-play(?:&|$)/i.test(String(base || ''))) out += '?mode=pass-and-play';
    if (source) out = appendSocialUtm(out, { utmSource: source, utmCampaign: g });
    return enc ? `${out}#c=${encodeURIComponent(enc)}` : out;
  }
}

function _buildChallengePayloadFromOpts(opts) {
  if (!opts || opts.includeChallenge === false || opts.passAndPlay || _activeCustomPuzzle(opts))
    return null;
  if (opts.challengePayload && typeof opts.challengePayload === 'object')
    return opts.challengePayload;
  const { score } = opts;
  const maxScore = opts.maxScore ?? 10;
  if (score == null || !Number.isInteger(+maxScore) || +maxScore < 1) return null;
  const m = getActiveGameMetadata();
  const g = opts.gameId || (m.gameId && m.gameId !== 'lobby' ? m.gameId : '');
  const pn = _posInt(opts.puzzleNum) || _posInt(m.puzzleNum);
  return {
    score,
    maxScore,
    lives: opts.lives ?? 0,
    outcome: _outcome(opts),
    name: opts.challengerName ?? getChallengeName(),
    ...(g && { gameId: g }),
    ...(pn > 0 && { puzzleNum: pn }),
    ...(opts.rarityScore != null &&
      Number.isFinite(+opts.rarityScore) && { rarityScore: Math.round(+opts.rarityScore) }),
    ...(opts.solveTimeSec != null &&
      +opts.solveTimeSec > 0 && { solveTimeSec: Math.round(+opts.solveTimeSec) }),
  };
}

function _trackShareEvent(
  method,
  shareChannel,
  shareUrl,
  gameId,
  opts,
  extra,
  eventName = 'share'
) {
  const ss = opts?.shareSurface || opts?.share_surface;
  const es = opts?.entrySource || opts?.entry_source;
  const safeShareUrl = String(shareUrl || '').replace(/#cp=[^&\s]*/i, '#cp=custom');
  trackEvent(eventName, {
    method,
    shareChannel,
    shareUrl: safeShareUrl,
    extraDetails: `share_channel: ${shareChannel}`,
    gameId,
    won: opts.won,
    outcome: _outcome(opts),
    score: opts.score,
    maxScore: opts.maxScore,
    lives: opts.lives,
    ...(ss && { share_surface: ss }),
    ...(es && { entry_source: es }),
    ...extractRarityEventFields(opts),
    ...extra,
  });
}

const _sanitizeShareName = (raw, fallback) => sanitizeChallengeName(raw) || fallback;

function _resolveRawShareUrl(opts) {
  let raw = opts?.url;
  if (!opts?.passAndPlay) return raw;
  raw = raw || _defaultBaseUrl();
  try {
    const parsed = new URL(raw, _PLAYMAKER_ORIGIN);
    parsed.searchParams.set('mode', 'pass-and-play');
    if (opts.passAndPlay.packSlug && !parsed.searchParams.get('league')) {
      parsed.searchParams.set('league', _low(opts.passAndPlay.packSlug));
    }
    return parsed.toString();
  } catch (_) {
    return raw.includes('mode=pass-and-play')
      ? raw
      : `${raw}${raw.includes('?') ? '&' : '?'}mode=pass-and-play`;
  }
}

function _formatActiveH2HShareText(opts, meta, gameId, puzzleNum, outcome, lang, sharePath, url) {
  if (!opts || opts.h2h === false || opts.passAndPlay) return '';
  const ex = opts.h2h && typeof opts.h2h === 'object' ? opts.h2h : null;
  const api = _challengeApi();
  const fmt = (score, maxScore, lives, o, gId = gameId) =>
    api?.formatChallengeStats
      ? api.formatChallengeStats({ gameId: gId, score, maxScore, lives, outcome: o, lang })
          .scoreText
      : `${Number.isFinite(+score) ? +score : 0}/${+maxScore > 0 ? +maxScore : 10}`;

  let verdict, tieBreaker, playerName, challengerName, playerScoreText, challengerScoreText;
  if (ex?.you && ex?.challenger) {
    const { you: y, challenger: c } = ex,
      mx = y.maxScore ?? c.maxScore ?? opts.maxScore ?? 10;
    ({ verdict, tieBreaker } = ex);
    playerName = y.name || ex.playerName;
    challengerName = c.name || ex.challengerName;
    playerScoreText = y.scoreText || fmt(y.score, mx, y.lives, y.outcome);
    challengerScoreText = c.scoreText || fmt(c.score, mx, c.lives, c.outcome);
  } else {
    let cmp = ex?.comparison || (ex?.verdict ? ex : null);
    if (!cmp && api && opts.score != null)
      try {
        const ch = api.getActiveChallenge?.(gameId, puzzleNum, meta?.leagueSlug);
        if (ch)
          cmp = api.compareChallengeResults?.({ ...opts, gameId, won: !!opts.won, outcome }, ch);
      } catch (_) {}
    if (!cmp) return '';
    const gId = cmp.gameId || gameId,
      mx = cmp.maxScore ?? opts.maxScore ?? 10;
    ({ verdict } = cmp);
    tieBreaker = cmp.tieBreaker || ex?.tieBreaker;
    playerName = ex?.playerName || cmp.playerName;
    challengerName = cmp.challengerName || ex?.challengerName;
    playerScoreText = fmt(cmp.playerScore, mx, cmp.playerLives, cmp.playerOutcome, gId);
    challengerScoreText = fmt(
      cmp.challengerScore,
      mx,
      cmp.challengerLives,
      cmp.challengerOutcome,
      gId
    );
  }
  return formatH2HShareText({
    gameName: _resolveImageGameName(gameId, ex?.gameName || opts.gameName, lang),
    leagueName: _resolveImageLeagueName(gameId, ex?.leagueName || opts.leagueName, sharePath),
    puzzleNum,
    verdict,
    tieBreaker,
    playerName: playerName || opts.challengerName || getChallengeName(),
    challengerName,
    playerScoreText,
    challengerScoreText,
    emojiGrid: _emojiGrid(opts, outcome),
    shareUrl: url,
    lang,
  });
}

export function buildShareText(rawOpts, source) {
  const [opts, meta, gameId, puzzleNum] = _shareCtx(rawOpts);
  const score = opts.score ?? 0;
  const maxScore = opts.maxScore ?? 10;
  const won = !!opts.won;
  const outcome = _outcome(opts);
  const isPartial = outcome === 'partial';
  const lives = opts.lives ?? 0;
  const shareSource = source || opts.shareSource || opts.source || 'share';
  const url = _buildShareUrlForOpts(opts, shareSource, gameId, puzzleNum);
  const lang = getLocale();
  const t = (en, es, pt = es) => pickLocale({ en, es, pt }, lang);
  const fallbackGameName = _resolveImageGameName(gameId, opts.gameName, lang);

  const cpMeta = _activeCustomPuzzle(opts);

  if (!cpMeta && opts.passAndPlay && typeof opts.passAndPlay === 'object') {
    const pnp = opts.passAndPlay,
      n = (v, d = 0) => Number(v) || d,
      c = pickLocale(
        {
          en: "Player|Pass & Play|Shot clock|It's a draw in 2P Pass & Play!|{n} wins!|Tie-breaker|More lives left|Fewer hints used|Series|D|Play a 2-player local match on one device:",
          es: 'Jugador|Pasar y Jugar|Reloj de turno|¡Empate en duelo local 2J!|¡Gana {n}!|Desempate|Más vidas restantes|Menos pistas usadas|Serie|E|¿Os atrevéis a jugar un duelo 2J en el mismo dispositivo?',
          pt: 'Jogador|Passa e Joga|Relógio de turno|Empate no duelo local 2J!|{n} venceu!|Desempate|Mais vidas restantes|Menos dicas usadas|Série|E|Encaram um duelo local 2J no mesmo aparelho?',
        },
        lang
      ).split('|'),
      p1Name = _sanitizeShareName(pnp.p1?.name, `${c[0]} 1`),
      p2Name = _sanitizeShareName(pnp.p2?.name, `${c[0]} 2`),
      p1Score = n(pnp.p1?.score),
      p2Score = n(pnp.p2?.score),
      maxL = n(pnp.livesPerPlayer, 5),
      pLine = (ic, nm, p, scVal) =>
        `${ic} ${nm}: ${scVal} (❤️ ${n(p?.lives)}/${n(p?.maxLives, maxL)})`,
      isDraw = typeof pnp.isDraw === 'boolean' ? pnp.isDraw : p1Score === p2Score,
      wIdx =
        typeof pnp.winnerIndex === 'number' ? pnp.winnerIndex : isDraw ? -1 : +(p2Score > p1Score),
      wName = [p1Name, p2Name][wIdx] || '',
      sc = n(pnp.shotClockSeconds),
      s = pnp.series && typeof pnp.series === 'object' ? pnp.series : null,
      sP1 = n(s?.p1Wins),
      sP2 = n(s?.p2Wins),
      sDraws = n(s?.draws),
      tb = pnp.tiebreaker;
    return [
      `⚽ Playmaker ${c[1]}: ${fallbackGameName}${_posInt(puzzleNum) ? ` #${puzzleNum}` : ''}`,
      pnp.puzzleLabel && `🎯 ${pnp.puzzleLabel}`,
      sc > 0 && `⏱️ ${c[2]}: ${sc}s`,
      isDraw ? `🤝 ${c[3]}` : `🏆 ${c[4].replace('{n}', wName)}`,
      !isDraw &&
        (tb === 'lives' || tb === 'hints') &&
        `⚖️ ${c[5]}: ${tb === 'lives' ? c[6] : c[7]}`,
      pLine('🟣', p1Name, pnp.p1, p1Score),
      pLine('🟢', p2Name, pnp.p2, p2Score),
      sP1 + sP2 + sDraws > 0 &&
        `📊 ${c[8]}: ${p1Name} ${sP1}–${sP2} ${p2Name}${sDraws > 0 ? ` (${sDraws}${c[9]})` : ''}`,
      c[10],
      `🔗 ${url}`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  let resolvedSharePath = _w()?.location?.pathname || '';
  if (opts.url)
    try {
      resolvedSharePath = new URL(opts.url, _PLAYMAKER_ORIGIN).pathname;
    } catch (_) {
      resolvedSharePath = String(opts.url).split(/[?#]/)[0];
    }
  const activeLeagueName = _resolveImageLeagueName(gameId, '', resolvedSharePath);
  const leaguePrefix = activeLeagueName ? `${activeLeagueName} · ` : '';

  if (!cpMeta) {
    const h2hText = _formatActiveH2HShareText(
      opts,
      meta,
      gameId,
      puzzleNum,
      outcome,
      lang,
      resolvedSharePath,
      url
    );
    if (h2hText) return h2hText;
  }

  const gCopy = pickLocale(
    {
      en: "Record Transfers|transfers found|Mystery Player Career Path|Transfers|CAREER PATH COMPLETED!|clubs guessed backwards|Mystery Club Connection|Gave up|Connection Missed|Out of lives|Teammate Chain|Steps|INSTANT WIN! · 🎯 1-step direct teammate connection!|PERFECT CHAIN!|steps solved|Golden Boot|top scorers guessed|Club Passport|PASSPORT COMPLETED!|LADDER SURVIVED!|stamps collected|Mystery Player|Missed|Footballer Intersection|players found|Inverse Football Trivia|TABLES SURVIVED!|solved|Historic Lineup|starters solved|teammates named|comparisons right|CHAIN CONQUERED!|correct|BOARD CLEARED!|Today's Star|Custom Puzzle|Created by|Can you solve this|left|Rarity Score",
      es: 'Fichajes Récord|fichajes encontrados|Trayectoria del Jugador|Fichajes|¡TRAYECTORIA COMPLETADA!|clubes adivinados|Conexión de Club Misterioso|Rendición|Conexión Fallida|Sin vidas|Cadena de Compañeros|Pasos|¡VICTORIA DIRECTA! · 🎯 ¡Conexión en 1 solo paso!|¡CADENA PERFECTA!|pasos resueltos|Bota de Oro|goleadores adivinados|Pasaporte de Club|¡PASAPORTE COMPLETADO!|¡PASAPORTE SUPERADO!|sellos obtenidos|Jugador Misterioso|Fallado|Intersección de Futbolistas|jugadores encontrados|Trivia Inversa|¡TABLAS SUPERADAS!|resueltas|Alineación Histórica|titulares acertados|compañeros adivinados|comparaciones correctas|¡CADENA COMPLETADA!|correctos|¡TABLERO COMPLETADO!|Estrella del Día|Reto Personalizado|Creado por|¿Puedes resolver este|vidas|Rareza',
      pt: 'Transferências Recorde|transferências encontradas|Carreira do Jogador Misterioso|Transferências|CARREIRA COMPLETA!|clubes acertados|Conexão de Clube Misterioso|Desistiu|Conexão Perdida|Sem vidas|Corrente de Companheiros|Passos|VITÓRIA DIRETA! · 🎯 Conexão em 1 único passo!|CORRENTE PERFEITA!|passos resolvidos|Chuteira de Ouro|artilheiros acertados|Passaporte do Clube|PASSAPORTE COMPLETO!|PASSAPORTE SUPERADO!|carimbos conquistados|Jogador Misterioso|Perdido|Interseção de Jogadores|jogadores encontrados|Trivia Inversa de Futebol|TABELAS SUPERADAS!|resolvidas|Escalação Histórica|titulares acertados|companheiros acertados|comparações certas|CORRENTE COMPLETA!|certos|TABULEIRO COMPLETO!|Craque do Dia|Desafio Personalizado|Criado por|Consegue resolver este|vidas|Raridade',
    },
    lang
  ).split('|');

  const titleLine = cpMeta
    ? `🧩 Playmaker ${gCopy[36]}: ${fallbackGameName}`
    : `⚽ Playmaker: ${leaguePrefix}${fallbackGameName} #${puzzleNum}`;
  const livesTag = ` · ❤️ ${lives} ${gCopy[39]}`;
  const ratio = `${score}/${maxScore}`;
  const statusFor = (winText, partialText, lossText) =>
    `${won ? winText : isPartial ? partialText : lossText}${livesTag}`;
  const sbu = (w, p, u) => statusFor(w, `🎖️ ${p} · ${ratio} ${u}`, `🎯 ${ratio} ${u}`);
  const surv = (en, es, pt = es) => t(`${en} SURVIVED!`, `¡${es} SUPERADA!`, `${pt} SUPERADA!`);

  let subLine = '';
  const emojiGrid = _emojiGrid(opts, outcome);
  let statusLine;
  const challengeLine = cpMeta
    ? `${gCopy[38]} ${gCopy[36].toLowerCase()}?`
    : _tKey('share_challenge', 'Can you beat my score?', {}, lang);

  const allFound = (en, es, pt = es, ic = '🏆') =>
    `${ic} ${t(`ALL ${maxScore} ${en} FOUND`, `¡TODOS LOS ${maxScore} ${es} ENCONTRADOS`, `TODOS OS ${maxScore} ${pt} ENCONTRADOS`)}!`;

  switch (gameId) {
    case 'top_transfers': {
      const target =
        opts.targetName || (typeof DAILY_TRANSFER_GAME < 'u' ? DAILY_TRANSFER_GAME.name : gCopy[0]);
      subLine = `🏛️ ${target}: ${gCopy[0]}`;
      statusLine = sbu(allFound('TRANSFERS', 'FICHAJES', 'CONTRATAÇÕES'), gCopy[34], gCopy[1]);
      break;
    }
    case 'transfer_destination':
      subLine = `🧭 ${gCopy[2]} (${maxScore} ${gCopy[3]})`;
      statusLine = sbu(`🌟 ${gCopy[4]}`, surv('CAREER', 'TRAYECTORIA', 'CARREIRA'), gCopy[5]);
      break;
    case 'club_connect': {
      subLine = `🔍 ${gCopy[6]}`;
      const isSurrender = !won && (opts.outcomeReason === 'give_up' || lives > 0);
      statusLine = won
        ? `✨ ${t(`CONNECTED IN ${score} REVEAL`, `¡CONECTADO EN ${score} PISTA`, `CONECTADO EM ${score} DICA`)}${score > 1 ? 'S' : ''}!` +
          livesTag
        : isSurrender
          ? `🏳️ ${gCopy[7]}` + livesTag
          : `❌ ${gCopy[8]} · 💔 ${gCopy[9]}`;
      break;
    }
    case 'player_chain':
      subLine = `🔗 ${gCopy[10]} (${maxScore} ${gCopy[11]})`;
      statusLine = opts.didInstantWin
        ? `⭐️ ${gCopy[12]}`
        : sbu(`✅ ${gCopy[13]}`, surv('CHAIN', 'CADENA', 'CORRENTE'), gCopy[14]);
      break;
    case 'top_scorers': {
      const target =
        opts.targetName ||
        (typeof DAILY_SCORERS_GAME < 'u'
          ? `${DAILY_SCORERS_GAME.league} ${DAILY_SCORERS_GAME.season}`
          : gCopy[15]);
      subLine = `🏆 ${target} ${gCopy[15]}`;
      statusLine = sbu(
        allFound('TOP SCORERS', 'GOLEADORES', 'ARTILHEIROS', '👑'),
        gCopy[34],
        gCopy[16]
      );
      break;
    }
    case 'passport_fc': {
      const club =
        opts.targetName ||
        (typeof DAILY_PASSPORT_GAME < 'u' ? DAILY_PASSPORT_GAME.club : gCopy[17]);
      subLine = `✈️ ${gCopy[17]}: ${club}`;
      statusLine = sbu(`🌟 ${gCopy[18]}`, gCopy[19], gCopy[20]);
      break;
    }
    case 'played_with': {
      const mp = gCopy[21],
        MP = mp.toUpperCase();
      subLine = `🤝 ${t(`${mp} Teammates`, `Compañeros del ${mp}`, `Companheiros do ${mp}`)}`;
      statusLine = statusFor(
        `🏆 ${t(`${MP} SOLVED!`, `¡${MP} ADIVINADO!`, `${MP} ACERTADO!`)} (${ratio})`,
        `🎖️ ${ratio}`,
        `❌ ${mp} ${gCopy[22]}`
      );
      break;
    }
    case 'this_and_that': {
      const rawTarget = (opts.targetName || '').trim();
      subLine =
        !rawTarget || /^(this\s*&\s*that|esto\s+y\s+aquello|isso\s+e\s+aquilo)$/i.test(rawTarget)
          ? `🔀 ${gCopy[23]}`
          : `🔀 ${rawTarget}`;
      statusLine = sbu(
        allFound('PLAYERS', 'JUGADORES', 'JOGADORES'),
        surv('INTERSECTION', 'INTERSECCIÓN', 'INTERSEÇÃO'),
        gCopy[24]
      );
      break;
    }
    case 'anyone_but': {
      const excluded =
        opts.targetName ||
        (typeof DAILY_ANYONEBUT_GAME < 'u' ? DAILY_ANYONEBUT_GAME.excluded_player : '');
      subLine = excluded ? `🚫 ${excluded}` : `🚫 ${gCopy[25]}`;
      statusLine = sbu(
        `🏆 ${t(`ALL ${maxScore} SLOTS CONQUERED!`, `¡TODAS LAS ${maxScore} CASILLAS CONQUISTADAS!`, `TODAS AS ${maxScore} CASAS CONQUISTADAS!`)}`,
        gCopy[26],
        gCopy[27]
      );
      break;
    }
    case 'linem_up': {
      const clash =
        opts.targetName ||
        (typeof DAILY_LINEMUP_GAME < 'u'
          ? `${DAILY_LINEMUP_GAME.clash_name} (${DAILY_LINEMUP_GAME.season})`
          : gCopy[28]);
      subLine = `🏆 ${clash}`;
      statusLine = sbu(
        allFound('STARTERS', 'TITULARES'),
        surv('LINEUP', 'ALINEACIÓN', 'ESCALAÇÃO'),
        gCopy[29]
      );
      break;
    }
    case 'teammates': {
      const starName =
        String(
          opts.targetName ||
            (typeof TEAMMATES_DATA < 'u' && TEAMMATES_DATA?.main_player?.name) ||
            ''
        ).trim() || gCopy[35];
      subLine = `📸 ${starName}`;
      const isFullWin = outcome === 'win' || (won && !isPartial);
      statusLine = isFullWin
        ? `🏆 ${t(`ALL ${maxScore} TEAMMATES NAMED!`, `¡TODOS LOS ${maxScore} COMPAÑEROS ADIVINADOS!`, `TODOS OS ${maxScore} COMPANHEIROS ACERTADOS!`)}`
        : `${isPartial ? '🎖️' : '🎯'} ${ratio} ${gCopy[30]}`;
      break;
    }
    case 'more_or_less': {
      statusLine = statusFor(
        `🏆 ${gCopy[32]} ${ratio}`,
        `🎖️ ${surv('CHAIN', 'CADENA', 'CORRENTE')} · ${ratio} ${gCopy[31]}`,
        `📊 ${ratio} ${gCopy[31]}`
      );
      break;
    }
    case 'career_flight': {
      const km = Math.round(
        Number(opts.totalDistanceKm || globalThis.DAILY_CAREER_FLIGHT_GAME?.total_distance_km || 0)
      );
      subLine = km > 0 ? `🛫 ${km.toLocaleString()} km` : '🛫';
      const used = Math.max(1, Math.min(5, 6 - score));
      statusLine =
        (won
          ? `🏆 ${t(`LANDED IN ${used}/5!`, `¡ATERRIZÓ EN ${used}/5!`, `POUSOU EM ${used}/5!`)}`
          : `✈️ ${t('FLIGHT MISSED', 'VUELO PERDIDO', 'VOO PERDIDO')}`) + livesTag;
      break;
    }
    case 'footy_grid': {
      const rawTarget = (opts.targetName || '').trim();
      subLine =
        !rawTarget ||
        /^(footy\s+grid|cuadr[ií]cula\s+f[uú]tbol|grade\s+do\s+futebol)$/i.test(rawTarget)
          ? `🧩 ${t('3×3 Football Grid', 'Cuadrícula 3×3 de Fútbol', 'Grade 3×3 de Futebol')}`
          : `🧩 ${rawTarget}`;
      statusLine = statusFor(
        `🏆 ${t(`ALL ${maxScore} CELLS SOLVED!`, `¡LAS ${maxScore} CASILLAS RESUELTAS!`, `TODAS AS ${maxScore} CASAS RESOLVIDAS!`)}`,
        `🎖️ ${t(`${ratio} CELLS SOLVED`, `${ratio} CASILLAS RESUELTAS`, `${ratio} CASAS RESOLVIDAS`)}`,
        `❌ ${t(`${ratio} CELLS`, `${ratio} CASILLAS`, `${ratio} CASAS`)}`
      );
      break;
    }
    default: {
      statusLine = statusFor(
        `✅ ${ratio} ${gCopy[33]}`,
        `🎖️ ${ratio} ${gCopy[33]}`,
        `❌ ${ratio} ${gCopy[33]}`
      );
      break;
    }
  }

  if (cpMeta) subLine = cpMeta.creatorName ? `👤 ${gCopy[37]} ${cpMeta.creatorName}` : '';

  const timeStr = formatSolveTime(opts.solveTimeSec);
  if (timeStr && statusLine) {
    statusLine = `${statusLine} · ⏱ ${timeStr}`;
  }

  let rarityLine = '';
  if (
    /^(?:passport_fc|this_and_that|anyone_but|player_chain|footy_grid)$/.test(gameId) &&
    Number.isFinite(opts.rarityScore)
  ) {
    const roundedRarity = Math.round(opts.rarityScore);
    const tierLabel = _rarityTier(opts);
    rarityLine = tierLabel
      ? _tKey('rarity_share_line', `💎 Rarity Score: ${roundedRarity} (${tierLabel})`, {
          score: roundedRarity,
          tier: tierLabel,
        })
      : `💎 ${gCopy[40]}: ${roundedRarity}`;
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

const _copyClip = (text, cb, nav = globalThis.navigator) =>
  nav?.clipboard?.writeText
    ? nav.clipboard.writeText(text).then(
        () => cb(true),
        () => cb(copyTextViaExecCommand(text))
      )
    : cb(copyTextViaExecCommand(text));

function _finishClipboardShare(ok, text, shareSource, shareUrl, resolvedGameId, opts) {
  if (ok) {
    const b = $id('modal-copy-btn');
    if (b) {
      const lang = getLocale();
      triggerCopyButtonConfirmation(b, {
        label: _tKey('copied_btn', lang === 'en' ? 'COPIED ✓' : 'COPIADO ✓'),
        lang,
        resolveBtn: () => $id('modal-copy-btn'),
      });
    }
    _w()?.FootyUI?.playSfx?.('shareCopy');
  } else _showManualCopyBox(text);
  toast(
    ok
      ? _tKey('copied_toast', 'Copied result to clipboard!')
      : _tKey('copy_failed_toast', 'Could not copy automatically. Copy your result below.'),
    ok ? 'success' : 'error'
  );
  _trackShareEvent(
    ok ? 'clipboard' : 'manual_copy_fallback',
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
  const src0 = opts.source || opts.shareSource;
  const fallbackSource = src0 || 'share';
  const webShareSource = src0 || 'web_share';
  const shareText = buildShareText(opts, webShareSource);
  const shareUrl = _buildShareUrlForOpts(opts, webShareSource, resolvedGameId, resolvedPuzzleNum);
  const sameSrc = webShareSource === fallbackSource;
  const clipText = sameSrc ? shareText : buildShareText(opts, fallbackSource);
  const clipUrl = sameSrc
    ? shareUrl
    : _buildShareUrlForOpts(opts, fallbackSource, resolvedGameId, resolvedPuzzleNum);

  const finishClip = (ok) =>
    _finishClipboardShare(ok, clipText, fallbackSource, clipUrl, resolvedGameId, opts);
  const nav = globalThis.navigator;
  if (!opts.forceClipboard && typeof nav?.share === 'function' && isMobileOrTouchDevice(nav)) {
    executeWebShareOrCopy({
      title: shareText.split('\n')[0] || 'Playmaker',
      shareText,
      shareUrl,
      clipboardText: clipText,
      clipboardUrl: clipUrl,
    }).then((res) => {
      if (res.method === 'web_share') {
        toast(_tKey('share_success_toast', 'Result shared!'), 'success');
        _trackShareEvent('web_share', webShareSource, res.url, resolvedGameId, opts);
      } else if (res.method === 'cancelled') {
        _trackShareEvent('native_share_cancelled', webShareSource, res.url, resolvedGameId, opts);
      } else {
        finishClip(res.copied);
      }
    });
    return;
  }
  _copyClip(clipText, finishClip, nav);
}

function _openSocialShare(rawOpts, source, urlBase, toastKey, enToast) {
  if (_throttle(source)) return;

  const [opts, , resolvedGameId, resolvedPuzzleNum] = _shareCtx(rawOpts);
  const text = buildShareText(opts, source);
  const shareUrl = _buildShareUrlForOpts(opts, source, resolvedGameId, resolvedPuzzleNum);
  if (openExternalPopup(urlBase + encodeURIComponent(text)).opened) {
    _trackShareEvent(source, source, shareUrl, resolvedGameId, opts);
    toast(_tKey(toastKey, enToast), 'success');
    return;
  }
  _copyClip(text, (ok) => {
    if (ok) _w()?.FootyUI?.playSfx?.('shareCopy');
    else _showManualCopyBox(text);
    toast(
      ok
        ? _tKey('popup_blocked_copied_toast', 'Pop-up blocked — result copied to clipboard! 📋')
        : _tKey('popup_blocked_manual_toast', 'Pop-up blocked — copy your result below.'),
      ok ? 'info' : 'error'
    );
    _trackShareEvent(
      `popup_blocked_${ok ? 'clipboard' : 'manual_copy'}`,
      source,
      shareUrl,
      resolvedGameId,
      opts,
      { outcome_reason: 'popup_blocked' },
      'share_popup_blocked'
    );
  });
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
    'Opening WhatsApp…'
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
    'Opening X…'
  );
}

let _scorecardModPromise = null;
function _loadScorecardImage() {
  if (typeof globalThis < 'u' && globalThis.FootyScorecardImage) {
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
    ? _tKey(reg.nameKey, reg.defaultName, null, lang)
    : pickLocale(
        {
          en: 'Daily Football Quiz',
          es: 'Trivia de Fútbol',
          pt: 'Quiz de Futebol',
        },
        lang
      );
}

function _resolveImageLeagueName(resolvedGameId, explicitLeagueName, rawPath) {
  if (explicitLeagueName) return String(explicitLeagueName).trim();
  const active = _activeLeague(resolvedGameId, rawPath);
  return active?.leagueName ? String(active.leagueName).trim() : '';
}

const _toastImgErr = (lang) => toast(_tKey('img_err', 'PNG error.', {}, lang), 'error');

function _finalizeImageExport(result, lang, trackFn) {
  if (result.method === 'web_share_image' || result.method === 'cancelled') {
    trackFn(result.method === 'cancelled' ? 'native_share_cancelled' : result.method);
  } else if (result.downloaded === false) {
    _toastImgErr(lang);
    trackFn('image_download_failed', { outcome_reason: 'download_unavailable' });
  } else {
    toast(_tKey('img_ok', 'PNG saved!', {}, lang), 'success');
    trackFn('image_download');
  }
  return result;
}

function _handleImageExportError(err, lang, trackFn) {
  const outcome_reason =
    String(err?.name || '')
      .replace(/[^\w-]/g, '_')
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
  const lang = getLocale();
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
async function _runImageExport(opts, lang, track, fn) {
  try {
    return _finalizeImageExport(await fn(await _resolveRenderer(opts)), lang, track);
  } catch (err) {
    return _handleImageExportError(err, lang, track);
  }
}

export async function shareImage(rawOpts) {
  const { opts, lang, ctx, track } = _initScorecardShare(rawOpts);
  return _runImageExport(opts, lang, track, (r) =>
    r.buildScorecardRenderSpec(ctx).renderAndShare()
  );
}

/**
 * Lazily loads scorecard-image.js, renders a 1080x1080 Open Challenge leaderboard PNG,
 * exports it via Web Share or PNG download, and tracks `open_challenge_shared`.
 */
export async function shareOpenChallengeImage(opts = {}) {
  const challengeApi = _challengeApi(),
    challenge = opts.challenge || runtimeState.activeOpenChallenge || {},
    [, meta] = _shareCtx(opts),
    resolvedGameId = opts.gameId || challenge.gameId || meta.gameId || 'playmaker',
    resolvedPuzzleNum = opts.puzzleNum ?? challenge.puzzleNum ?? meta.puzzleNum,
    shareSurface = opts.shareSurface || 'oc_dashboard',
    lang = opts.lang || getLocale(),
    shareUrl =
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
  return _runImageExport(opts, lang, trackOc, (r) =>
    r.executeOpenChallengeImageShare({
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
    })
  );
}

function _showManualCopyBox(text) {
  if (typeof document > 'u' || !document.createElement) return;
  const promptText = _tKey('manual_copy_prompt', 'Copy your result manually:');
  const p = 'fa-manual-copy-',
    modal = $id('result-modal'),
    card = modal?.querySelector?.('.fa-modal-card') || modal || document.body;
  let box = $id(`${p}box`),
    ta = $id(`${p}textarea`),
    lbl = $id(`${p}label`);
  if (!box) {
    const mk = (tag, id, x) => Object.assign($el(tag), { id, className: id }, x),
      sa = (el, k, v) => el.setAttribute?.(k, v);
    box = mk('div', `${p}box`);
    lbl = mk('label', `${p}label`);
    sa(lbl, 'for', `${p}textarea`);
    ta = mk('textarea', `${p}textarea`, { readOnly: true });
    sa(ta, 'readonly', 'readonly');
    sa(ta, 'rows', '4');
    sa(ta, 'aria-label', promptText);
    box.appendChild(lbl);
    box.appendChild(ta);
    const bit = $id('bit-wrapper');
    card?.insertBefore && bit?.parentElement === card
      ? card.insertBefore(box, bit)
      : card?.appendChild?.(box);
  }
  if (lbl) lbl.textContent = promptText;
  box.classList?.remove?.('hidden');
  if (ta) {
    ta.value = text;
    ta.focus?.();
    ta.select?.();
    try {
      ta.setSelectionRange?.(0, text.length);
    } catch (_) {}
  }
}
