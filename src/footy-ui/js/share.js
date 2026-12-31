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
const _activeCustomPuzzle = (opts) => {
  if (opts?.isCustomPuzzle && opts?.customPuzzleMeta) return opts.customPuzzleMeta;
  const g = _w()?.__FA_CUSTOM_PUZZLE__;
  return g?.active ? g : null;
};
const _readActiveCpHash = (urlObj) => {
  try {
    const h = String(urlObj?.hash || '').replace(/^#/, '');
    if (h) {
      const cp = new URLSearchParams(h).get('cp');
      if (cp) return cp.trim();
    }
  } catch (_) {}
  const g = _w()?.__FA_CUSTOM_PUZZLE__;
  if (g?.active && typeof g.encoded === 'string' && g.encoded.trim()) return g.encoded.trim();
  try {
    const locH = String(_w()?.location?.hash || '').replace(/^#/, '');
    if (locH) {
      const cp = new URLSearchParams(locH).get('cp');
      if (cp) return cp.trim();
    }
  } catch (_) {}
  return '';
};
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
  const enc = challengePayload ? encodeChallengePayload(challengePayload) : '';
  const base = rawUrl || _defaultBaseUrl();
  let _m;
  const meta = () => {
    if (_m === undefined) {
      try {
        _m = getActiveGameMetadata() || null;
      } catch (_) {
        _m = null;
      }
    }
    return _m;
  };
  const getGid = (p) => {
    if (typeof gameId === 'string' && gameId.trim()) return gameId.trim();
    const m = typeof p === 'string' && p.match(/\/games\/([\w-]+?)(?:_(?:d|p)\d+)?\.html/);
    if (m?.[1]) return m[1];
    const id = meta()?.gameId;
    return id && id !== 'lobby' ? id : '';
  };
  const getPnum = (p) =>
    _posInt(puzzleNum) ||
    _posInt(typeof p === 'string' && p.match(/_p(\d+)\.html$/)?.[1]) ||
    _posInt(meta()?.puzzleNum);
  const gameBase = (p, g, suf = '') => {
    const m = typeof p === 'string' && p.match(/^\/([a-z]{2})(?:\/|$)/i);
    return `${_PLAYMAKER_ORIGIN}${m ? `/${m[1].toLowerCase()}` : !rawUrl ? getLocalePrefix() : ''}/games/${g}${suf}.html`;
  };
  try {
    const u = new URL(base, _PLAYMAKER_ORIGIN);
    const g = getGid(u.pathname);
    const pn = getPnum(u.pathname);
    const local =
      /^(?:(?:www\.)?playmaker\.best|localhost|127\.0\.0\.1)$/.test(u.hostname) ||
      u.hostname === _w()?.location?.hostname;
    const psp = u.searchParams;
    const pnp = _low(psp.get('mode')) === 'pass-and-play';
    const act = _activeLeague(g, u.pathname);
    const slug = _low(psp.get('league')) || _low(act?.slug);
    const cpEncoded = !enc ? _readActiveCpHash(u) : '';
    let out = u;
    if (local && g && cpEncoded) {
      out = new URL(gameBase(u.pathname, g));
    } else if (local && g && slug) {
      out = new URL(gameBase(u.pathname, g));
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
    } else if (local && g && pn > 0) {
      out = new URL(gameBase(u.pathname, g, `_p${pn}`));
    }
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
    else {
      const hp = new URLSearchParams(out.hash.slice(1));
      if (hp.has('c') || hp.has('oc')) out.hash = '';
    }
    return out.toString();
  } catch (_) {
    const clean = (base || `${_PLAYMAKER_ORIGIN}/`).split(/[?#]/)[0];
    const g = getGid(clean);
    const pn = getPnum(clean);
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
  const payload = {
    score,
    maxScore,
    lives: opts.lives ?? 0,
    outcome: _outcome(opts),
    name: opts.challengerName ?? getChallengeName(),
  };
  const m = getActiveGameMetadata();
  const g = opts.gameId || (m.gameId && m.gameId !== 'lobby' ? m.gameId : '');
  const pn = _posInt(opts.puzzleNum) || _posInt(m.puzzleNum);
  if (g) payload.gameId = g;
  if (pn > 0) payload.puzzleNum = pn;
  if (opts.rarityScore != null && Number.isFinite(+opts.rarityScore))
    payload.rarityScore = Math.round(+opts.rarityScore);
  if (opts.solveTimeSec != null && +opts.solveTimeSec > 0)
    payload.solveTimeSec = Math.round(+opts.solveTimeSec);
  return payload;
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
  const fmt = (score, maxScore, lives, o, gId) =>
    api?.formatChallengeStats
      ? api.formatChallengeStats({
          gameId: gId || gameId,
          score,
          maxScore,
          lives,
          outcome: o,
          lang,
        }).scoreText
      : `${Number.isFinite(+score) ? +score : 0}/${+maxScore > 0 ? +maxScore : 10}`;

  let verdict, tieBreaker, playerName, challengerName, playerScoreText, challengerScoreText;
  if (ex?.you && ex?.challenger) {
    const mx = ex.you.maxScore ?? ex.challenger.maxScore ?? opts.maxScore ?? 10;
    ({ verdict, tieBreaker } = ex);
    playerName = ex.you.name || ex.playerName;
    challengerName = ex.challenger.name || ex.challengerName;
    playerScoreText = ex.you.scoreText || fmt(ex.you.score, mx, ex.you.lives, ex.you.outcome);
    challengerScoreText =
      ex.challenger.scoreText ||
      fmt(ex.challenger.score, mx, ex.challenger.lives, ex.challenger.outcome);
  } else {
    let cmp = ex?.comparison || (ex?.verdict ? ex : null);
    if (!cmp && api && opts.score != null) {
      try {
        const ch = api.getActiveChallenge?.(gameId, puzzleNum, meta?.leagueSlug);
        if (ch)
          cmp = api.compareChallengeResults?.({ ...opts, gameId, won: !!opts.won, outcome }, ch);
      } catch (_) {}
    }
    if (!cmp) return '';
    const gId = cmp.gameId || gameId;
    const mx = cmp.maxScore ?? opts.maxScore ?? 10;
    verdict = cmp.verdict;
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
  if (cpMeta) {
    const emojiGrid = _emojiGrid(opts, outcome);
    const livesTag = ` · ❤️ ${lives} ${t('left', 'vidas')}`;
    const ratio = `${score}/${maxScore}`;
    const creator = cpMeta.creatorName || _w()?.__FA_CUSTOM_PUZZLE__?.creatorName || '';
    let cpStatus;
    if (gameId === 'club_connect') {
      const isSurrender = !won && (opts.outcomeReason === 'give_up' || lives > 0);
      cpStatus = won
        ? `✨ ${t(`CONNECTED IN ${score} REVEAL`, `¡CONECTADO EN ${score} PISTA`, `CONECTADO EM ${score} DICA`)}${score > 1 ? 'S' : ''}!` +
          livesTag
        : isSurrender
          ? `🏳️ ${t('Gave up', 'Rendición', 'Desistiu')}` + livesTag
          : `❌ ${t('Connection Missed', 'Conexión Fallida', 'Conexão Perdida')} · 💔 ${t('Out of lives', 'Sin vidas', 'Sem vidas')}`;
    } else if (gameId === 'played_with') {
      const mp = t('Mystery Player', 'Jugador Misterioso', 'Jogador Misterioso');
      cpStatus = won
        ? `🏆 ${t(`${mp.toUpperCase()} SOLVED!`, `¡${mp.toUpperCase()} ADIVINADO!`, `${mp.toUpperCase()} ACERTADO!`)} (${ratio})${livesTag}`
        : `❌ ${mp} ${t('Missed', 'Fallado', 'Perdido')}${livesTag}`;
    } else if (gameId === 'transfer_destination') {
      cpStatus = won
        ? `🌟 ${t('CAREER PATH COMPLETED!', '¡TRAYECTORIA COMPLETADA!', 'CARREIRA COMPLETA!')}${livesTag}`
        : `🎯 ${ratio} ${t('clubs guessed backwards', 'clubes adivinados', 'clubes acertados')}${livesTag}`;
    } else {
      cpStatus = `${won ? '✅' : '🎯'} ${ratio}${livesTag}`;
    }
    const timeStr = formatSolveTime(opts.solveTimeSec);
    if (timeStr && cpStatus) cpStatus = `${cpStatus} · ⏱ ${timeStr}`;
    return [
      `🧩 Playmaker ${t('Custom Puzzle', 'Reto Personalizado', 'Desafio Personalizado')}: ${fallbackGameName}`,
      creator ? `👤 ${t('Created by', 'Creado por', 'Criado por')} ${creator}` : '',
      emojiGrid,
      cpStatus,
      t(
        'Can you solve this custom puzzle?',
        '¿Puedes resolver este reto personalizado?',
        'Consegue resolver este desafio personalizado?'
      ),
      `🔗 ${url}`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  if (opts.passAndPlay && typeof opts.passAndPlay === 'object') {
    const pnp = opts.passAndPlay;
    const n = (v, d = 0) => Number(v) || d;
    const pLabel = t('Player', 'Jugador', 'Jogador');
    const p1Name = _sanitizeShareName(pnp.p1?.name, `${pLabel} 1`);
    const p2Name = _sanitizeShareName(pnp.p2?.name, `${pLabel} 2`);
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
    const tb = pnp.tiebreaker;
    return [
      `⚽ Playmaker ${t('Pass & Play', 'Pasar y Jugar', 'Passa e Joga')}: ${fallbackGameName}${puzzleSuffix}`,
      pnp.puzzleLabel ? `🎯 ${pnp.puzzleLabel}` : '',
      sc > 0 ? `⏱️ ${t('Shot clock', 'Reloj de turno', 'Relógio de turno')}: ${sc}s` : '',
      isDraw
        ? `🤝 ${t("It's a draw in 2P Pass & Play!", '¡Empate en duelo local 2J!', 'Empate no duelo local 2J!')}`
        : `🏆 ${t(`${winnerName} wins!`, `¡Gana ${winnerName}!`, `${winnerName} venceu!`)}`,
      !isDraw && (tb === 'lives' || tb === 'hints')
        ? `⚖️ ${t('Tie-breaker', 'Desempate')}: ${
            tb === 'lives'
              ? t('More lives left', 'Más vidas restantes', 'Mais vidas restantes')
              : t('Fewer hints used', 'Menos pistas usadas', 'Menos dicas usadas')
          }`
        : '',
      pLine('🟣', p1Name, pnp.p1, p1Score),
      pLine('🟢', p2Name, pnp.p2, p2Score),
      sP1 + sP2 + sDraws > 0
        ? `📊 ${t('Series', 'Serie', 'Série')}: ${p1Name} ${sP1}–${sP2} ${p2Name}${sDraws > 0 ? ` (${sDraws}${t('D', 'E')})` : ''}`
        : '',
      t(
        'Play a 2-player local match on one device:',
        '¿Os atrevéis a jugar un duelo 2J en el mismo dispositivo?',
        'Encaram um duelo local 2J no mesmo aparelho?'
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
  } else if (typeof window < 'u') {
    resolvedSharePath = window.location?.pathname || '';
  }
  const activeLeagueName = _resolveImageLeagueName(gameId, '', resolvedSharePath);
  const leaguePrefix = activeLeagueName ? `${activeLeagueName} · ` : '';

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

  const titleLine = `⚽ Playmaker: ${leaguePrefix}${fallbackGameName} #${puzzleNum}`;
  const livesTag = ` · ❤️ ${lives} ${t('left', 'vidas')}`;
  const ratio = `${score}/${maxScore}`;
  const statusFor = (winText, partialText, lossText) =>
    `${won ? winText : isPartial ? partialText : lossText}${livesTag}`;
  const sbu = (w, p, u) => statusFor(w, `🎖️ ${p} · ${ratio} ${u}`, `🎯 ${ratio} ${u}`);
  const boardCleared = () => t('BOARD CLEARED!', '¡TABLERO COMPLETADO!', 'TABULEIRO COMPLETO!');
  const surv = (en, es, pt = es) => t(`${en} SURVIVED!`, `¡${es} SUPERADA!`, `${pt} SUPERADA!`);

  let subLine = '';
  const emojiGrid = _emojiGrid(opts, outcome);
  let statusLine;
  const challengeLine = _tKey('share_challenge', 'Can you beat my score?', {}, lang);

  const allFound = (en, es, pt = es, ic = '🏆') =>
    t(
      `${ic} ALL ${maxScore} ${en} FOUND!`,
      `${ic} ¡TODOS LOS ${maxScore} ${es} ENCONTRADOS!`,
      `${ic} TODOS OS ${maxScore} ${pt} ENCONTRADOS!`
    );

  switch (gameId) {
    case 'top_transfers': {
      const rt = t('Record Transfers', 'Fichajes Récord', 'Transferências Recorde');
      const target =
        opts.targetName || (typeof DAILY_TRANSFER_GAME < 'u' ? DAILY_TRANSFER_GAME.name : rt);
      subLine = `🏛️ ${target}: ${rt}`;
      statusLine = sbu(
        allFound('TRANSFERS', 'FICHAJES', 'CONTRATAÇÕES'),
        boardCleared(),
        t('transfers found', 'fichajes encontrados', 'transferências encontradas')
      );
      break;
    }
    case 'transfer_destination':
      subLine = `🧭 ${t('Mystery Player Career Path', 'Trayectoria del Jugador', 'Carreira do Jogador Misterioso')} (${maxScore} ${t('Transfers', 'Fichajes', 'Transferências')})`;
      statusLine = sbu(
        `🌟 ${t('CAREER PATH COMPLETED!', '¡TRAYECTORIA COMPLETADA!', 'CARREIRA COMPLETA!')}`,
        surv('CAREER', 'TRAYECTORIA', 'CARREIRA'),
        t('clubs guessed backwards', 'clubes adivinados', 'clubes acertados')
      );
      break;
    case 'club_connect': {
      subLine = `🔍 ${t('Mystery Club Connection', 'Conexión de Club Misterioso', 'Conexão de Clube Misterioso')}`;
      const isSurrender = !won && (opts.outcomeReason === 'give_up' || lives > 0);
      statusLine = won
        ? `✨ ${t(`CONNECTED IN ${score} REVEAL`, `¡CONECTADO EN ${score} PISTA`, `CONECTADO EM ${score} DICA`)}${score > 1 ? 'S' : ''}!` +
          livesTag
        : isSurrender
          ? `🏳️ ${t('Gave up', 'Rendición', 'Desistiu')}` + livesTag
          : `❌ ${t('Connection Missed', 'Conexión Fallida', 'Conexão Perdida')} · 💔 ${t('Out of lives', 'Sin vidas', 'Sem vidas')}`;
      break;
    }
    case 'player_chain':
      subLine = `🔗 ${t('Teammate Chain', 'Cadena de Compañeros', 'Corrente de Companheiros')} (${maxScore} ${t('Steps', 'Pasos', 'Passos')})`;
      statusLine = opts.didInstantWin
        ? `⭐️ ${t('INSTANT WIN! · 🎯 1-step direct teammate connection!', '¡VICTORIA DIRECTA! · 🎯 ¡Conexión en 1 solo paso!', 'VITÓRIA DIRETA! · 🎯 Conexão em 1 único passo!')}`
        : sbu(
            `✅ ${t('PERFECT CHAIN!', '¡CADENA PERFECTA!', 'CORRENTE PERFEITA!')}`,
            surv('CHAIN', 'CADENA', 'CORRENTE'),
            t('steps solved', 'pasos resueltos', 'passos resolvidos')
          );
      break;
    case 'top_scorers': {
      const gb = t('Golden Boot', 'Bota de Oro', 'Chuteira de Ouro');
      const target =
        opts.targetName ||
        (typeof DAILY_SCORERS_GAME < 'u'
          ? `${DAILY_SCORERS_GAME.league} ${DAILY_SCORERS_GAME.season}`
          : gb);
      subLine = `🏆 ${target} ${gb}`;
      statusLine = sbu(
        allFound('TOP SCORERS', 'GOLEADORES', 'ARTILHEIROS', '👑'),
        boardCleared(),
        t('top scorers guessed', 'goleadores adivinados', 'artilheiros acertados')
      );
      break;
    }
    case 'passport_fc': {
      const cp = t('Club Passport', 'Pasaporte de Club', 'Passaporte do Clube');
      const club =
        opts.targetName || (typeof DAILY_PASSPORT_GAME < 'u' ? DAILY_PASSPORT_GAME.club : cp);
      subLine = `✈️ ${cp}: ${club}`;
      statusLine = sbu(
        `🌟 ${t('PASSPORT COMPLETED!', '¡PASAPORTE COMPLETADO!', 'PASSAPORTE COMPLETO!')}`,
        t('LADDER SURVIVED!', '¡PASAPORTE SUPERADO!', 'PASSAPORTE SUPERADO!'),
        t('stamps collected', 'sellos obtenidos', 'carimbos conquistados')
      );
      break;
    }
    case 'played_with': {
      const mp = t('Mystery Player', 'Jugador Misterioso', 'Jogador Misterioso');
      subLine = `🤝 ${t(`${mp} Teammates`, `Compañeros del ${mp}`, `Companheiros do ${mp}`)}`;
      statusLine = statusFor(
        `🏆 ${t(`${mp.toUpperCase()} SOLVED!`, `¡${mp.toUpperCase()} ADIVINADO!`, `${mp.toUpperCase()} ACERTADO!`)} (${ratio})`,
        `🎖️ ${ratio}`,
        `❌ ${mp} ${t('Missed', 'Fallado', 'Perdido')}`
      );
      break;
    }
    case 'this_and_that': {
      const rawTarget = (opts.targetName || '').trim();
      subLine =
        !rawTarget || /^(this\s*&\s*that|esto\s+y\s+aquello|isso\s+e\s+aquilo)$/i.test(rawTarget)
          ? t(
              '🔀 Footballer Intersection',
              '🔀 Intersección de Futbolistas',
              '🔀 Interseção de Jogadores'
            )
          : `🔀 ${rawTarget}`;
      statusLine = sbu(
        allFound('PLAYERS', 'JUGADORES', 'JOGADORES'),
        surv('INTERSECTION', 'INTERSECCIÓN', 'INTERSEÇÃO'),
        t('players found', 'jugadores encontrados', 'jogadores encontrados')
      );
      break;
    }
    case 'anyone_but': {
      const excluded =
        opts.targetName ||
        (typeof DAILY_ANYONEBUT_GAME < 'u' ? DAILY_ANYONEBUT_GAME.excluded_player : '');
      subLine = excluded
        ? `🚫 ${excluded}`
        : t('🚫 Inverse Football Trivia', '🚫 Trivia Inversa', '🚫 Trivia Inversa de Futebol');
      statusLine = sbu(
        `🏆 ${t(`ALL ${maxScore} SLOTS CONQUERED!`, `¡TODAS LAS ${maxScore} CASILLAS CONQUISTADAS!`, `TODAS AS ${maxScore} CASAS CONQUISTADAS!`)}`,
        t('TABLES SURVIVED!', '¡TABLAS SUPERADAS!', 'TABELAS SUPERADAS!'),
        t('solved', 'resueltas', 'resolvidas')
      );
      break;
    }
    case 'linem_up': {
      const clash =
        opts.targetName ||
        (typeof DAILY_LINEMUP_GAME < 'u'
          ? `${DAILY_LINEMUP_GAME.clash_name} (${DAILY_LINEMUP_GAME.season})`
          : t('Historic Lineup', 'Alineación Histórica', 'Escalação Histórica'));
      subLine = `🏆 ${clash}`;
      statusLine = sbu(
        allFound('STARTERS', 'TITULARES'),
        surv('LINEUP', 'ALINEACIÓN', 'ESCALAÇÃO'),
        t('starters solved', 'titulares acertados')
      );
      break;
    }
    case 'teammates': {
      const starName =
        (opts.targetName || '').trim() ||
        (typeof TEAMMATES_DATA < 'u' && TEAMMATES_DATA?.main_player?.name
          ? String(TEAMMATES_DATA.main_player.name).trim()
          : t("Today's Star", 'Estrella del Día', 'Craque do Dia'));
      subLine = `📸 ${starName}`;
      const isFullWin = outcome === 'win' || (won && !isPartial);
      statusLine = isFullWin
        ? `🏆 ${t(`ALL ${maxScore} TEAMMATES NAMED!`, `¡TODOS LOS ${maxScore} COMPAÑEROS ADIVINADOS!`, `TODOS OS ${maxScore} COMPANHEIROS ACERTADOS!`)}`
        : `${isPartial ? '🎖️' : '🎯'} ${ratio} ${t('teammates named', 'compañeros adivinados', 'companheiros acertados')}`;
      break;
    }
    case 'more_or_less': {
      const compUnit = t('comparisons right', 'comparaciones correctas', 'comparações certas');
      statusLine = statusFor(
        `🏆 ${t('CHAIN CONQUERED!', '¡CADENA COMPLETADA!', 'CORRENTE COMPLETA!')} ${ratio}`,
        `🎖️ ${surv('CHAIN', 'CADENA', 'CORRENTE')} · ${ratio} ${compUnit}`,
        `📊 ${ratio} ${compUnit}`
      );
      break;
    }
    default: {
      const unit = t('correct', 'correctos', 'certos');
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
      : `💎 ${t('Rarity Score', 'Rareza', 'Raridade')}: ${roundedRarity}`;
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

function _triggerCopyBtnConfirmation() {
  const b = $id('modal-copy-btn');
  if (!b) return;
  const lang = getLocale();
  triggerCopyButtonConfirmation(b, {
    label: _tKey('copied_btn', lang === 'en' ? 'COPIED ✓' : 'COPIADO ✓'),
    lang,
    resolveBtn: () => $id('modal-copy-btn'),
  });
}

function _finishClipboardShare(copied, text, shareSource, shareUrl, resolvedGameId, opts) {
  if (copied) {
    _triggerCopyBtnConfirmation();
    _w()?.FootyUI?.playSfx?.('shareCopy');
    toast(_tKey('copied_toast', 'Copied result to clipboard!'), 'success');
  } else {
    toast(
      _tKey('copy_failed_toast', 'Could not copy automatically. Copy your result below.'),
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
  const nav = typeof navigator < 'u' ? navigator : null;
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
  if (nav?.clipboard?.writeText) {
    nav.clipboard.writeText(clipText).then(
      () => finishClip(true),
      () => finishClip(copyTextViaExecCommand(clipText))
    );
  } else {
    finishClip(copyTextViaExecCommand(clipText));
  }
}

function _openSocialShare(rawOpts, source, urlBase, toastKey, enToast) {
  if (_throttle(source)) return;

  const [opts, , resolvedGameId, resolvedPuzzleNum] = _shareCtx(rawOpts);
  const text = buildShareText(opts, source);
  const shareUrl = _buildShareUrlForOpts(opts, source, resolvedGameId, resolvedPuzzleNum);
  const url = urlBase + encodeURIComponent(text);
  let popup = null;
  try {
    popup = window.open(url, '_blank');
  } catch (_) {}
  if (popup && !popup.closed) {
    try {
      popup.opener = null;
    } catch (_) {}
    _trackShareEvent(source, source, shareUrl, resolvedGameId, opts);
    toast(_tKey(toastKey, enToast), 'success');
    return;
  }
  const finishBlocked = (copied) => {
    if (copied) {
      _w()?.FootyUI?.playSfx?.('shareCopy');
      toast(
        _tKey('popup_blocked_copied_toast', 'Pop-up blocked — result copied to clipboard! 📋'),
        'info'
      );
    } else {
      toast(
        _tKey('popup_blocked_manual_toast', 'Pop-up blocked — copy your result below.'),
        'error'
      );
      _showManualCopyBox(text);
    }
    _trackShareEvent(
      copied ? 'popup_blocked_clipboard' : 'popup_blocked_manual_copy',
      source,
      shareUrl,
      resolvedGameId,
      opts,
      { outcome_reason: 'popup_blocked' },
      'share_popup_blocked'
    );
  };
  const nav = typeof navigator < 'u' ? navigator : null;
  if (nav?.clipboard?.writeText) {
    nav.clipboard.writeText(text).then(
      () => finishBlocked(true),
      () => finishBlocked(copyTextViaExecCommand(text))
    );
  } else {
    finishBlocked(copyTextViaExecCommand(text));
  }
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
  const lang = opts.lang || getLocale();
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
  if (typeof document > 'u' || !document.createElement) return;
  const promptText = _tKey('manual_copy_prompt', 'Copy your result manually:');
  const p = 'fa-manual-copy-';
  const modal = $id('result-modal');
  const card = modal?.querySelector?.('.fa-modal-card') || modal || document.body;
  let box = $id(`${p}box`),
    ta = $id(`${p}textarea`),
    lbl = $id(`${p}label`);
  if (!box) {
    const mk = (tag, id, x) => Object.assign($el(tag), { id, className: id }, x);
    const sa = (el, k, v) => el.setAttribute?.(k, v);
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
