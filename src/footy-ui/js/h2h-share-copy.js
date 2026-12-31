// Pure Head-to-Head (H2H) share copy formatter shared by share.js and scorecard-image.js.
// Zero DOM or Canvas dependencies; keeps scorecard-image.js and challenge.js lazy-loaded.
import { sanitizeChallengeName } from './challenge-codec.js';

// [brand, you, friend, tie, winNamed, winAnon, lossNamed, lossAnon, won, lost, on, rarity, time, cta]
const _H2H_COPY = {
  en: "Playmaker H2H|You|Friend|It's a tie!|You beat {n}!|You won the challenge!|{n} wins!|Challenger wins!|Won|Lost|on|Rarity|Time|Ready for a rematch?".split(
    '|'
  ),
  es: 'Playmaker Duelo|Tú|Amigo|¡Empate!|¡Superaste a {n}!|¡Ganaste el reto!|¡Gana {n}!|¡Te superaron!|Ganado|Perdido|por|Rareza|Tiempo|¿Listo para la revancha?'.split(
    '|'
  ),
  pt: 'Playmaker Duelo|Você|Amigo|Empate!|Você venceu {n}!|Você venceu o desafio!|{n} venceu!|O desafiante venceu!|Venceu|Perdeu|por|Raridade|Tempo|Topa a revanche?'.split(
    '|'
  ),
};

const _h2hLang = (raw) => {
  if (typeof raw === 'boolean') return raw ? 'es' : 'en';
  const s = raw || (typeof globalThis < 'u' && globalThis.FootyI18n?.getLang?.()) || '';
  const c = String(s).trim().toLowerCase().slice(0, 2);
  return _H2H_COPY[c] ? c : 'en';
};

const _h2hScore = (sc, mx) => `${Number.isFinite(+sc) ? +sc : 0}/${+mx > 0 ? +mx : 10}`;

export function formatH2HShareText(o = {}) {
  const lang = _h2hLang(o.lang);
  const c = _H2H_COPY[lang];
  const g = String(o.gameName || '').trim();
  const lg = String(o.leagueName || '').trim();
  const lp = lg && !g.toLowerCase().includes(lg.toLowerCase()) ? `${lg} · ` : '';
  const pn = +o.puzzleNum;
  const target = `${lp}${g}${Number.isInteger(pn) && pn > 0 ? ` #${pn}` : ''}`.trim();
  const chRaw = sanitizeChallengeName(o.challengerName);
  const ch = chRaw || c[2];
  const you = sanitizeChallengeName(o.playerName) || c[1];
  const v = o.verdict === 'win' || o.verdict === 'loss' ? o.verdict : 'tie';
  const base =
    v === 'tie'
      ? c[3]
      : (v === 'win' ? (chRaw ? c[4] : c[5]) : chRaw ? c[6] : c[7]).replace('{n}', ch);
  const tb = o.tieBreaker === 'rarity' ? c[11] : o.tieBreaker === 'time' ? c[12] : '';
  const url = String(o.shareUrl || '').trim();
  const s = o.seriesSummary;
  const ps = s?.participants;
  const sr = s?.roundNumber | 0 || s?.totalRounds | 0;
  const sl =
    ps?.length && (sr > 1 || (s.totalRounds | 0) > 1 || s.completedRounds)
      ? `🏆 ${lang === 'es' ? 'Serie' : lang === 'pt' ? 'Série' : 'Series'} (R${sr > 1 ? sr : 1}): ${ps
          .slice(0, 3)
          .map(
            (p) =>
              `${sanitizeChallengeName(p.playerName) || 'P'} ${p.wins | 0}-${p.draws | 0}-${p.losses | 0}`
          )
          .join(' · ')}`
      : '';
  return [
    target ? `⚽ ${c[0]} · ${target}` : `⚽ ${c[0]}`,
    v !== 'tie' && tb ? `${base} (${v === 'win' ? c[8] : c[9]} ${c[10]} ${tb})` : base,
    `${you}: ${String(o.playerScoreText || '').trim() || _h2hScore(o.playerScore, o.maxScore)} vs ${ch}: ${String(o.challengerScoreText || '').trim() || _h2hScore(o.challengerScore, o.maxScore)}`,
    sl,
    String(o.emojiGrid || '').trim(),
    o.includeCta !== false && url ? c[13] : '',
    url ? `🔗 ${url}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
