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

export interface CaptionCue {
  start: number;
  end: number;
  text: string;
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
  music_track?: string;
  musicTrack?: string;
  narration_audio?: string;
  narrationAudio?: string;
  captions?: CaptionCue[];
};

// ----------------- Normalized Accessors -----------------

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

export const DEFAULT_MUSIC_TRACK = 'assets/audio/brazilian_phonk_drift.wav';

export function getMusicTrack(payload: LineUpVideoPayload): string {
  const raw = (payload.musicTrack || payload.music_track || '').trim().replace(/^\/+/, '');
  return raw || DEFAULT_MUSIC_TRACK;
}

export function getNarrationAudio(payload: LineUpVideoPayload): string | undefined {
  const raw = (payload.narrationAudio || payload.narration_audio || '').trim().replace(/^\/+/, '');
  return raw || undefined;
}

export function getCaptions(payload: LineUpVideoPayload): CaptionCue[] {
  if (!Array.isArray(payload.captions)) {
    return [];
  }
  return payload.captions.filter(
    (c): c is CaptionCue =>
      Boolean(c) &&
      typeof c.start === 'number' &&
      typeof c.end === 'number' &&
      typeof c.text === 'string' &&
      c.end > c.start &&
      c.text.trim().length > 0
  );
}

export const ROUND_LABEL_ES_MAP: Record<string, string> = {
  'GOALKEEPER BATTLE': 'DUELO DE PORTEROS',
  'CENTRE-BACK CLASH': 'CHOQUE DE CENTRALES',
  'CENTRE-BACK TITAN CLASH': 'CHOQUE DE CENTRALES',
  'RIGHT-BACK SHOWDOWN': 'DUELO DE LATERALES DERECHOS',
  'LEFT-BACK SHOWDOWN': 'DUELO DE LATERALES IZQUIERDOS',
  'FULL-BACK SHOWDOWN': 'DUELO DE LATERALES',
  'DEFENSIVE ROCK': 'MURO DEFENSIVO',
  'DEFENSIVE WALL BATTLE': 'DUELO DEFENSIVO',
  'DEFENSIVE MIDFIELD ANCHOR': 'DUELO DE PIVOTES',
  'ATTACKING MIDFIELD CREATOR': 'DUELO DE MEDIAPUNTAS',
  'MIDFIELD MAESTRO': 'DUELO DE MEDIOCAMPISTAS',
  'MIDFIELD MAESTRO DUEL': 'DUELO DE MEDIOCAMPISTAS',
  'MIDFIELD ENGINE': 'MOTOR DEL MEDIOCAMPO',
  'MIDFIELD ENGINE BATTLE': 'DUELO EN EL MEDIOCAMPO',
  'MIDFIELD BATTLE': 'DUELO EN EL MEDIOCAMPO',
  'PLAYMAKER DUEL': 'DUELO DE ENGANCHES',
  'WING WIZARD SHOWDOWN': 'DUELO DE EXTREMOS',
  'STRIKE FORCE CLASH': 'CHOQUE DE DELANTEROS',
  'CLASH OF TITANS': 'CHOQUE DE TITANES',
  'FLANK BATTLE': 'DUELO POR LA BANDA',
  'TACTICAL SHOWDOWN': 'DUELO TÁCTICO',
  '1-ON-1 BATTLE': 'DUELO 1 CONTRA 1',
};

export const POSITION_ES_MAP: Record<string, string> = {
  goalkeeper: 'Portero',
  'right-back': 'Lateral Derecho',
  'right wing-back': 'Carrilero Derecho',
  'centre-back': 'Defensa Central',
  'center-back': 'Defensa Central',
  'left-back': 'Lateral Izquierdo',
  'left wing-back': 'Carrilero Izquierdo',
  defender: 'Defensa',
  sweeper: 'Líbero',
  'defensive midfield': 'Pivote',
  'central midfield': 'Mediocentro',
  'right midfield': 'Interior Derecho',
  'left midfield': 'Interior Izquierdo',
  'attacking midfield': 'Mediapunta',
  midfield: 'Mediocampista',
  'right winger': 'Extremo Derecho',
  'left winger': 'Extremo Izquierdo',
  'second striker': 'Segundo Delantero',
  'centre-forward': 'Delantero Centro',
  'center-forward': 'Delantero Centro',
  attack: 'Delantero',
  player: 'Jugador',
};

export function getPlayerPosition(p: PlayerCard, lang?: string): string {
  const isEs = normalizeLang(lang) === 'es';
  const raw = (p.position || '').trim();
  if (!raw) {
    return isEs ? 'Jugador' : 'Player';
  }
  if (!isEs) {
    return raw;
  }
  return POSITION_ES_MAP[raw.toLowerCase()] || raw;
}

export function formatPlayerAge(age?: number, lang?: string): string {
  if (typeof age !== 'number' || !Number.isFinite(age) || age <= 0) {
    return '';
  }
  return normalizeLang(lang) === 'es' ? `${age} años` : `${age}y`;
}

export function getRoundLabel(r: Round, lang?: string): string {
  const raw = r.roundLabel || r.round_label || '1-ON-1 BATTLE';
  if (normalizeLang(lang) !== 'es') {
    return raw;
  }
  const hiddenDotMatch = raw.match(/(\s*•\s*HIDDEN PUZZLE STARTER)$/i);
  if (hiddenDotMatch) {
    const base = raw.slice(0, hiddenDotMatch.index).trim();
    const translatedBase = ROUND_LABEL_ES_MAP[base.toUpperCase()] || base;
    return `${translatedBase} • TITULAR OCULTO`;
  }
  const missingParenMatch = raw.match(/(\s*\(MISSING\))$/i);
  if (missingParenMatch) {
    const base = raw.slice(0, missingParenMatch.index).trim();
    const translatedBase = ROUND_LABEL_ES_MAP[base.toUpperCase()] || base;
    return `${translatedBase} (OCULTO)`;
  }
  const ocultoParenMatch = raw.match(/(\s*\(OCULTO\))$/i);
  if (ocultoParenMatch) {
    const base = raw.slice(0, ocultoParenMatch.index).trim();
    const translatedBase = ROUND_LABEL_ES_MAP[base.toUpperCase()] || base;
    return `${translatedBase} (OCULTO)`;
  }
  const base = raw.trim();
  return ROUND_LABEL_ES_MAP[base.toUpperCase()] || base;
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

export function getPlayerName(p: PlayerCard, lang?: string): string {
  const fallback = normalizeLang(lang) === 'es' ? 'Jugador desconocido' : 'Unknown Player';
  return p.playerName || p.name || fallback;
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
