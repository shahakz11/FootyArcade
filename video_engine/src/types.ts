export type PositionZone = 'GK' | 'DEF' | 'MID' | 'FWD';
export type DecisionSide = 'left' | 'right';

export interface Club {
  id?: number;
  name: string;
  crest_path?: string;
  crestPath?: string;
  score?: number;
  formation?: string;
}

export interface PlayerCard {
  player_id?: number;
  playerId?: number;
  name?: string;
  playerName?: string;
  autocomplete_name?: string;
  autocompleteName?: string;
  club_name?: string;
  clubName?: string;
  club_crest?: string;
  clubCrest?: string;
  crest_path?: string;
  crestPath?: string;
  position?: string;
  zone?: PositionZone | string;
  shirt_number?: number;
  shirtNumber?: number;
  nationality?: string;
  flag?: string;
  age_at_match?: number;
  ageAtMatch?: number;
  market_value_eur?: number;
  marketValueEur?: number;
  formatted_market_value?: string;
  formattedMarketValue?: string;
  peak_market_value?: number;
  peakMarketValue?: number;
  formatted_peak_market_value?: string;
  formattedPeakMarketValue?: string;
  image_url?: string;
  imageUrl?: string;
  is_hidden_starter?: boolean;
  isHiddenStarter?: boolean;
  career_goals?: number;
  careerGoals?: number;
  career_apps?: number;
  careerApps?: number;
  career_assists?: number;
  careerAssists?: number;
}

export interface Decision {
  selected_side?: DecisionSide;
  selectedSide?: DecisionSide;
  winning_player_name?: string;
  winningPlayerName?: string;
  winning_player_id?: number;
  winningPlayerId?: number;
  criterion?: string;
  stat_margin?: string;
  statMargin?: string;
}

export interface Round {
  round_index?: number;
  roundIndex?: number;
  round_label?: string;
  roundLabel?: string;
  position_zone?: PositionZone | string;
  positionZone?: PositionZone | string;
  start_sec?: number;
  startSec?: number;
  decision_sec?: number;
  decisionSec?: number;
  end_sec?: number;
  endSec?: number;
  player_left?: PlayerCard;
  playerLeft?: PlayerCard;
  player_right?: PlayerCard;
  playerRight?: PlayerCard;
  decision: Decision;
  avatar_clip?: string;
  avatarClip?: string;
}

export interface OutroCTA {
  start_sec?: number;
  startSec?: number;
  duration_sec?: number;
  durationSec?: number;
  headline: string;
  subheadline: string;
  url: string;
  badge_label?: string;
  badgeLabel?: string;
}

export type LineUpVideoPayload = {
  video_id?: string;
  videoId?: string;
  game_day?: number;
  gameDay?: number;
  game_id?: number;
  gameId?: number;
  lang?: 'en' | 'es' | string;
  title: string;
  subtitle?: string;
  competition?: string;
  competition_name?: string;
  competitionName?: string;
  season?: string;
  round?: string;
  match_date?: string;
  matchDate?: string;
  stadium?: string;
  duration_sec?: number;
  durationSec?: number;
  home_club?: Club;
  homeClub?: Club;
  away_club?: Club;
  awayClub?: Club;
  rounds: Round[];
  outro_cta?: OutroCTA;
  outroCta?: OutroCTA;
};

// ----------------- Normalized Accessors -----------------

export function getClubName(club?: Club): string {
  return club?.name || 'Unknown Club';
}

export function getClubCrest(club?: Club): string {
  return club?.crestPath || club?.crest_path || 'assets/badges/real_madrid.png';
}

export function getHomeClub(payload: LineUpVideoPayload): Club {
  return payload.homeClub || payload.home_club || { name: 'Home Club' };
}

export function getAwayClub(payload: LineUpVideoPayload): Club {
  return payload.awayClub || payload.away_club || { name: 'Away Club' };
}

export function normalizeLang(lang?: string): 'en' | 'es' {
  return String(lang || '')
    .trim()
    .toLowerCase() === 'es'
    ? 'es'
    : 'en';
}

export function getOutroCta(payload: LineUpVideoPayload): OutroCTA {
  const isEs = normalizeLang(payload.lang) === 'es';
  const raw = payload.outroCta || payload.outro_cta;
  if (!raw) {
    return isEs
      ? {
          headline: '¿ADIVINAS LOS 6 TITULARES OCULTOS?',
          subheadline: 'Juega el duelo histórico de hoy en Playmaker',
          url: 'https://playmaker.best/es/games/linem_up.html',
          badgeLabel: 'PLAYMAKER',
        }
      : {
          headline: 'CAN YOU GUESS ALL 6 MISSING STARTERS?',
          subheadline: "Play Today's Historic Clash on Playmaker",
          url: 'https://playmaker.best/games/linem_up.html',
          badgeLabel: 'PLAYMAKER',
        };
  }
  if (!isEs) {
    return raw;
  }
  return {
    ...raw,
    headline:
      raw.headline === 'CAN YOU GUESS ALL 6 MISSING STARTERS?'
        ? '¿ADIVINAS LOS 6 TITULARES OCULTOS?'
        : raw.headline,
    subheadline:
      raw.subheadline === "Play Today's Historic Clash on Playmaker"
        ? 'Juega el duelo histórico de hoy en Playmaker'
        : raw.subheadline,
    url:
      raw.url === 'https://playmaker.best/games/linem_up.html'
        ? 'https://playmaker.best/es/games/linem_up.html'
        : raw.url,
  };
}

export function formatOutroCtaLabel(url?: string, lang?: string): string {
  const isEs = normalizeLang(lang) === 'es';
  const prefix = isEs ? 'JUEGA EN' : 'PLAY ON';
  const defaultDomain = isEs ? 'PLAYMAKER.BEST/ES' : 'PLAYMAKER.BEST';
  const raw = (url || '').trim();
  if (!raw) {
    return `${prefix} ${defaultDomain}`;
  }
  const display = raw
    .replace(/^https?:\/\//i, '')
    .split(/[?#]/)[0]
    .replace(/\/+$/, '');
  if (!display) {
    return `${prefix} ${defaultDomain}`;
  }
  return `${prefix} ${display.toUpperCase()}`;
}

export function getRoundIndex(r: Round): number {
  return r.roundIndex ?? r.round_index ?? 1;
}

const ROUND_LABEL_ES_MAP: Record<string, string> = {
  'GOALKEEPER BATTLE': 'DUELO DE PORTEROS',
  'FULL-BACK SHOWDOWN': 'DUELO DE LATERALES',
  'CENTRE-BACK TITAN CLASH': 'CHOQUE DE CENTRALES',
  'DEFENSIVE WALL BATTLE': 'DUELO DEFENSIVO',
  'MIDFIELD ENGINE BATTLE': 'DUELO EN EL MEDIOCAMPO',
  'PLAYMAKER DUEL': 'DUELO DE ENGANCHES',
  'MIDFIELD MAESTRO DUEL': 'DUELO DE MEDIOCAMPISTAS',
  'WING WIZARD SHOWDOWN': 'DUELO DE EXTREMOS',
  'STRIKE FORCE CLASH': 'CHOQUE DE DELANTEROS',
  'CLASH OF TITANS': 'CHOQUE DE TITANES',
  'FLANK BATTLE': 'DUELO POR LA BANDA',
  'TACTICAL SHOWDOWN': 'DUELO TÁCTICO',
  '1-ON-1 BATTLE': 'DUELO 1 CONTRA 1',
};

export function getRoundLabel(r: Round, lang?: string): string {
  const raw = r.roundLabel || r.round_label || '1-ON-1 BATTLE';
  if (normalizeLang(lang) !== 'es') {
    return raw;
  }
  const suffixMatch = raw.match(/(\s*•\s*HIDDEN PUZZLE STARTER)$/i);
  const base = suffixMatch ? raw.slice(0, suffixMatch.index).trim() : raw.trim();
  const translatedBase = ROUND_LABEL_ES_MAP[base.toUpperCase()] || base;
  return suffixMatch ? `${translatedBase} • TITULAR OCULTO` : translatedBase;
}

export function getPositionZone(r: Round): string {
  return r.positionZone || r.position_zone || 'MID';
}

export function getRoundTimings(r: Round, fallbackStart = 0) {
  const startSec = r.startSec ?? r.start_sec ?? fallbackStart;
  const decisionSec = r.decisionSec ?? r.decision_sec ?? startSec + 1.2;
  const endSec = r.endSec ?? r.end_sec ?? startSec + 2.5;
  return { startSec, decisionSec, endSec, durationSec: endSec - startSec };
}

export function getPlayerLeft(r: Round): PlayerCard {
  return r.playerLeft || r.player_left || { name: 'Player Left' };
}

export function getPlayerRight(r: Round): PlayerCard {
  return r.playerRight || r.player_right || { name: 'Player Right' };
}

export function getPlayerName(p: PlayerCard): string {
  return p.playerName || p.name || 'Unknown Player';
}

export function getPlayerImage(p: PlayerCard): string {
  return p.imageUrl || p.image_url || '';
}

export function getPlayerClubCrest(p: PlayerCard): string {
  return p.clubCrest || p.club_crest || p.crestPath || p.crest_path || '';
}

export function getPlayerFormattedValue(p: PlayerCard): string {
  return (
    p.formattedPeakMarketValue ||
    p.formatted_peak_market_value ||
    p.formattedMarketValue ||
    p.formatted_market_value ||
    (p.peakMarketValue ? `€${Math.round(p.peakMarketValue / 1e6)}M` : 'N/A')
  );
}

export function getDecisionSide(d: Decision): DecisionSide {
  return d.selectedSide || d.selected_side || 'left';
}

export function getDecisionMargin(d: Decision, lang?: string): string {
  const raw = d.statMargin || d.stat_margin || '';
  if (normalizeLang(lang) !== 'es' || !raw) {
    return raw;
  }
  return raw
    .replace(/\bpeak value\b/gi, 'valor máximo')
    .replace(/\bcareer G\+A\b/gi, 'G+A en carrera')
    .replace(/\bcareer apps\b/gi, 'partidos')
    .replace(/^Equal career stats$/i, 'Estadísticas empatadas');
}

export function getDecisionCriterion(d: Decision, lang?: string): string {
  const raw = d.criterion || 'Career Peak Value';
  if (normalizeLang(lang) !== 'es') {
    return raw;
  }
  const map: Record<string, string> = {
    'Career Peak Market Value': 'Valor Máximo de Mercado',
    'Career Peak Value': 'Valor Máximo de Carrera',
    'Career Goals + Assists': 'Goles + Asistencias',
    'Career Appearances': 'Partidos Jugados',
    'Home Ground Advantage': 'Ventaja de Local',
  };
  return map[raw] || raw;
}

export function getAvatarClip(r: Round): string {
  return (
    r.avatarClip ||
    r.avatar_clip ||
    (getDecisionSide(r.decision) === 'left'
      ? 'avatar_walk_off_left.mp4'
      : 'avatar_walk_off_right.mp4')
  );
}
