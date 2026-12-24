export type PositionZone = 'GK' | 'DEF' | 'MID' | 'FWD';
export type DecisionSide = 'left' | 'right';

export interface Club {
  id?: number;
  name: string;
  crest_path: string;
  score?: number;
  formation?: string;
}

export interface PlayerCard {
  player_id: number;
  name: string;
  autocomplete_name?: string;
  club_name: string;
  club_crest: string;
  position: string;
  zone: PositionZone | string;
  shirt_number?: number | null;
  nationality?: string;
  flag?: string;
  age_at_match?: number | null;
  market_value_eur: number;
  formatted_market_value: string;
  peak_market_value: number;
  formatted_peak_market_value: string;
  image_url?: string;
  is_hidden_starter: boolean;
  career_goals: number;
  career_apps: number;
  career_assists: number;
}

export interface Decision {
  selected_side: DecisionSide;
  winning_player_name: string;
  winning_player_id: number;
  criterion: string;
  stat_margin: string;
}

export interface Round {
  round_index: number;
  round_label: string;
  position_zone: PositionZone | string;
  start_sec: number;
  decision_sec: number;
  end_sec: number;
  player_left: PlayerCard;
  player_right: PlayerCard;
  decision: Decision;
  avatar_clip: string;
}

export interface OutroCTA {
  start_sec?: number;
  duration_sec?: number;
  headline: string;
  subheadline: string;
  url: string;
  badge_label?: string;
}

export type LineUpVideoPayload = {
  video_id: string;
  game_day: number;
  game_id: number;
  lang?: 'en' | 'es' | string;
  title: string;
  subtitle?: string;
  competition: string;
  competition_name?: string;
  season?: string;
  round?: string;
  match_date: string;
  stadium?: string;
  duration_sec: number;
  home_club: Club;
  away_club: Club;
  rounds: Round[];
  outro_cta?: OutroCTA;
  music_track?: string;
};

// ----------------- Localization & Formatting Helpers -----------------

export const DEFAULT_MUSIC_TRACK = 'assets/audio/brazilian_phonk_drift.wav';

export function normalizeLang(lang?: string): 'en' | 'es' {
  return String(lang || '')
    .trim()
    .toLowerCase() === 'es'
    ? 'es'
    : 'en';
}

export function getOutroCta(payload: LineUpVideoPayload): OutroCTA {
  const isEs = normalizeLang(payload.lang) === 'es';
  const raw = payload.outro_cta;
  if (!raw) {
    return isEs
      ? {
          headline: '¿ADIVINAS LOS 6 TITULARES OCULTOS?',
          subheadline: 'Juega el duelo histórico de hoy en Playmaker',
          url: 'https://playmaker.best/es/games/linem_up.html',
          badge_label: 'PLAYMAKER',
        }
      : {
          headline: 'CAN YOU GUESS ALL 6 MISSING STARTERS?',
          subheadline: "Play Today's Historic Clash on Playmaker",
          url: 'https://playmaker.best/games/linem_up.html',
          badge_label: 'PLAYMAKER',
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

export function formatPlayerAge(age?: number | null, lang?: string): string {
  if (typeof age !== 'number' || !Number.isFinite(age) || age <= 0) {
    return '';
  }
  return normalizeLang(lang) === 'es' ? `${age} años` : `${age}y`;
}

export function getRoundLabel(r: Round, lang?: string): string {
  const raw = r.round_label || '1-ON-1 BATTLE';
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

export function getPlayerFormattedValue(p: PlayerCard): string {
  return (
    p.formatted_peak_market_value ||
    p.formatted_market_value ||
    (p.peak_market_value ? `€${Math.round(p.peak_market_value / 1e6)}M` : 'N/A')
  );
}

export function getDecisionMargin(d: Decision, lang?: string): string {
  const raw = d.stat_margin || '';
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
