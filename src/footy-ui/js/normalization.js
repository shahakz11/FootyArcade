// Accent-insensitive text normalization and entity matching helpers

/**
 * Accent-insensitive normalization helper
 * e.g. "Ángel Di María" -> "angel di maria"
 */
export const FAST_DIACRITIC_MAP = {
  á: 'a',
  à: 'a',
  â: 'a',
  ä: 'a',
  ã: 'a',
  å: 'a',
  ā: 'a',
  ă: 'a',
  ą: 'a',
  Á: 'a',
  À: 'a',
  Â: 'a',
  Ä: 'a',
  Ã: 'a',
  Å: 'a',
  Ā: 'a',
  Ă: 'a',
  Ą: 'a',
  é: 'e',
  è: 'e',
  ê: 'e',
  ë: 'e',
  ē: 'e',
  ĕ: 'e',
  ė: 'e',
  ę: 'e',
  ě: 'e',
  É: 'e',
  È: 'e',
  Ê: 'e',
  Ë: 'e',
  Ē: 'e',
  Ĕ: 'e',
  Ė: 'e',
  Ę: 'e',
  Ě: 'e',
  í: 'i',
  ì: 'i',
  î: 'i',
  ï: 'i',
  ĩ: 'i',
  ī: 'i',
  ĭ: 'i',
  į: 'i',
  ı: 'i',
  Í: 'i',
  Ì: 'i',
  Î: 'i',
  Ï: 'i',
  Ĩ: 'i',
  Ī: 'i',
  Ĭ: 'i',
  Į: 'i',
  İ: 'i',
  ó: 'o',
  ò: 'o',
  ô: 'o',
  ö: 'o',
  õ: 'o',
  ø: 'o',
  ō: 'o',
  ŏ: 'o',
  ő: 'o',
  Ó: 'o',
  Ò: 'o',
  Ô: 'o',
  Ö: 'o',
  Õ: 'o',
  Ø: 'o',
  Ō: 'o',
  Ŏ: 'o',
  Ő: 'o',
  ú: 'u',
  ù: 'u',
  û: 'u',
  ü: 'u',
  ũ: 'u',
  ū: 'u',
  ŭ: 'u',
  ů: 'u',
  ű: 'u',
  ų: 'u',
  Ú: 'u',
  Ù: 'u',
  Û: 'u',
  Ü: 'u',
  Ũ: 'u',
  Ū: 'u',
  Ŭ: 'u',
  Ů: 'u',
  Ű: 'u',
  Ų: 'u',
  ñ: 'n',
  ń: 'n',
  ņ: 'n',
  ň: 'n',
  Ñ: 'n',
  Ń: 'n',
  Ņ: 'n',
  Ň: 'n',
  ç: 'c',
  ć: 'c',
  ĉ: 'c',
  ċ: 'c',
  č: 'c',
  Ç: 'c',
  Ć: 'c',
  Ĉ: 'c',
  Ċ: 'c',
  Č: 'c',
  ý: 'y',
  ÿ: 'y',
  ŷ: 'y',
  Ý: 'y',
  Ÿ: 'y',
  Ŷ: 'y',
  ž: 'z',
  ź: 'z',
  ż: 'z',
  Ž: 'z',
  Ź: 'z',
  Ż: 'z',
  š: 's',
  ś: 's',
  ŝ: 's',
  ş: 's',
  ș: 's',
  Š: 's',
  Ś: 's',
  Ŝ: 's',
  Ş: 's',
  Ș: 's',
  ř: 'r',
  ŕ: 'r',
  ŗ: 'r',
  Ř: 'r',
  Ŕ: 'r',
  Ŗ: 'r',
  ł: 'l',
  ĺ: 'l',
  ļ: 'l',
  ľ: 'l',
  Ł: 'l',
  Ĺ: 'l',
  Ļ: 'l',
  Ľ: 'l',
  đ: 'd',
  ð: 'd',
  ď: 'd',
  Đ: 'd',
  Ð: 'd',
  Ď: 'd',
  ğ: 'g',
  ĝ: 'g',
  ġ: 'g',
  ģ: 'g',
  Ğ: 'g',
  Ĝ: 'g',
  Ġ: 'g',
  Ģ: 'g',
  ť: 't',
  ţ: 't',
  ț: 't',
  Ť: 't',
  Ţ: 't',
  Ț: 't',
  æ: 'ae',
  Æ: 'ae',
  œ: 'oe',
  Œ: 'oe',
  ß: 'ss',
  þ: 'th',
  Þ: 'th',
};

/**
 * Accent-insensitive & punctuation-normalized helper
 * e.g. "Ángel Di María" -> "angel di maria"
 * e.g. "Al-Nassr" -> "al nassr"
 */
export function normalizeStr(str) {
  if (!str) return '';
  const s = String(str);
  let out = '';
  let prevSpace = true;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 97 && c <= 122) {
      out += s[i];
      prevSpace = false;
    } else if (c >= 65 && c <= 90) {
      out += String.fromCharCode(c + 32);
      prevSpace = false;
    } else if (c >= 48 && c <= 57) {
      out += s[i];
      prevSpace = false;
    } else if (c === 38) {
      if (!prevSpace) {
        out += ' ';
      }
      out += 'and ';
      prevSpace = true;
    } else if (
      c === 32 ||
      c === 9 ||
      c === 10 ||
      c === 13 ||
      c === 45 ||
      c === 46 ||
      c === 95 ||
      c === 39 ||
      c === 47 ||
      c === 40 ||
      c === 41 ||
      c === 0x2019 ||
      c === 0x00b4
    ) {
      if (!prevSpace) {
        out += ' ';
        prevSpace = true;
      }
    } else if (c === 0xfeff || (c >= 0x200b && c <= 0x200f) || (c >= 0x202a && c <= 0x202e)) {
      continue;
    } else if (c > 127) {
      const mapped = FAST_DIACRITIC_MAP[s[i]];
      if (mapped) {
        out += mapped;
        prevSpace = false;
      } else {
        const folded = s[i]
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase();
        if (folded) {
          out += folded;
          prevSpace = false;
        }
      }
    } else {
      out += s[i];
      prevSpace = false;
    }
  }
  if (prevSpace && out.length > 0) {
    out = out.slice(0, -1);
  }
  if (out.endsWith('all') || out.endsWith(')')) {
    out = out
      .replace(/\s*\(\s*all\s*\)$/i, '')
      .replace(/\s+all$/i, '')
      .trim();
  }
  return out;
}

const _expandMap = (str, includeFirst) => {
  const out = {};
  str.split(';').forEach((g) => {
    const [val, ...keys] = g.split('|');
    if (includeFirst) out[val] = val;
    keys.forEach((k) => {
      out[k] = val;
    });
  });
  return out;
};

export const CANONICAL_COUNTRY_MAP = _expandMap(
  'Ivory Coast|cote d ivoire|ivory coast;Bosnia and Herzegovina|bosnia herzegovina|bosnia and herzegovina;' +
    'South Korea|korea south|south korea|republic of korea;North Korea|korea north|north korea;' +
    'Turkey|turkiye|turkey;United States|usa|u s a|united states of america|united states;' +
    'Czech Republic|czechia|czech republic;Ireland|republic of ireland|ireland;' +
    'DR Congo|dr congo|democratic republic of the congo|congo dr;Cape Verde|cabo verde|cape verde;' +
    'North Macedonia|macedonia|fyr macedonia|north macedonia;New Caledonia|neukaledonien|new caledonia;' +
    'Turks and Caicos Islands|turks and caicosinseln|turks and caicos islands;' +
    'South Sudan|southern sudan|south sudan;Hong Kong|hongkong|hong kong;' +
    'United Arab Emirates|uae|united arab emirates;The Gambia|gambia|the gambia;' +
    'Curacao|curacao;Réunion|reunion;St. Vincent & the Grenadines|st vincent and grenadinen|saint vincent and the grenadines;' +
    'St. Kitts & Nevis|st kitts and nevis|saint kitts and nevis;St. Lucia|st lucia|saint lucia'
);

export function canonicalizeCountry(country) {
  if (!country || typeof country !== 'string') return '';
  const raw = country.trim();
  if (!raw) return '';
  const norm = normalizeStr(raw.replace(/&/g, ' and ').replace(/,/g, ' '));
  return CANONICAL_COUNTRY_MAP[norm] || raw;
}

/**
 * Common club aliases and equivalence mapping
 */
export const CLUB_ALIASES = _expandMap(
  'manchester city|man city;manchester united|man utd|man united;tottenham hotspur|spurs|tottenham;' +
    'newcastle united|newcastle;west ham united|west ham;wolverhampton wanderers|wolves|wolverhampton;' +
    'leicester city|leicester;leeds united|leeds;brighton and hove albion|brighton|brighton hove albion;' +
    'nottingham forest|nott m forest|nottm forest;ipswich town|ipswich;norwich city|norwich;' +
    'swansea city|swansea;cardiff city|cardiff;new york city|new york;aston villa;' +
    'barcelona|barca|fc barcelona;real madrid;atletico madrid|atletico|atletico de madrid;' +
    'athletic bilbao|athletic|athletic club;sevilla|sevilla fc;real betis|betis;real sociedad;' +
    'villarreal|villarreal cf;valencia|valencia cf;celta vigo|celta de vigo;espanyol|rcd espanyol;' +
    'mallorca|rcd mallorca;bayern munich|bayern munchen|fc bayern|fc bayern munchen|fc bayern munich;' +
    'borussia dortmund|dortmund|b dortmund|bor dortmund;' +
    'bayer leverkusen|leverkusen|b leverkusen|bayer 04 leverkusen;' +
    'rb leipzig|leipzig|rasenballsport leipzig;borussia monchengladbach|m gladbach|borussia m gladbach;' +
    'schalke 04|schalke|fc schalke 04;tsg hoffenheim|hoffenheim|tsg 1899 hoffenheim|1899 hoffenheim;' +
    'mainz 05|mainz|1 fsv mainz 05|fsv mainz 05;eintracht frankfurt|frankfurt;vfb stuttgart|stuttgart;' +
    'vfl wolfsburg|wolfsburg;1 fc nurnberg|nuremberg|nurnberg|1 fc nuremberg;' +
    '1 fc koln|koln|cologne|fc koln;inter milan|inter|internazionale|fc internazionale|fc internazionale milano;' +
    'ac milan|milan;juventus|juve|juventus fc;as roma|roma;ssc napoli|napoli;ss lazio|lazio;' +
    'atalanta|atalanta bc;acf fiorentina|fiorentina;paris saint germain|psg|paris sg;' +
    'marseille|om|olympique marseille|olympique de marseille;lyon|ol|olympique lyon|olympique lyonnais;' +
    'as monaco|monaco;lille osc|lille|losc lille;stade rennais|rennes|stade rennais fc;' +
    'sporting cp|sporting|sporting lisbon;sl benfica|benfica;fc porto|porto;afc ajax|ajax;' +
    'psv eindhoven|psv;feyenoord rotterdam|feyenoord;red bull salzburg|salzburg|rb salzburg;' +
    'club brugge|brugge|bruges;lyngby|lyngby bk|lyngby boldklub;fc copenhagen|copenhagen',
  true
);

export function canonicalClub(str) {
  if (!str) return '';
  const raw = String(str).trim();
  const norm = normalizeStr(raw);
  if (!norm) return '';
  if (CLUB_ALIASES[norm]) return CLUB_ALIASES[norm];
  // Preserve Brazilian state suffixes like -SC, -AC, -SP, -MG, -RJ, -BA, -RS, -PR, -PE, -CE, -GO
  if (/-[A-Z]{2}$/.test(raw)) return norm;
  const stripped = norm
    .replace(
      /^(1\s+fc|1\s+fsv|fc|cf|ac|as|ss|sv|sc|sd|cd|ud|rc|rcd|fk|sk|bk|if|ifk|ogc|us|afc|ca|vfb|vfl|tsg|bsc|fsv|sl|ssc|acf)\s+/,
      ''
    )
    .replace(/\s+(fc|cf|sc|bk|sv|ac|sd|ud|rc|afc|bc|cp|osc)$/, '')
    .trim();
  if (CLUB_ALIASES[stripped]) return CLUB_ALIASES[stripped];
  return stripped || norm;
}

export function stripClubAffixes(str) {
  return normalizeStr(str || '')
    .replace(
      /\b(?:fc|cf|afc|sc|ac|ssc|as|rc|cd|ud|sd|sv|vfb|vfl|rb|tsg|fk|sk|club|de|futbol)\b/g,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function _extractClubId(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const raw = obj.club_id !== undefined ? obj.club_id : obj.id;
  if (raw === null || raw === undefined || raw === '') return null;
  return String(raw);
}

function _extractPlayerId(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const raw = obj.player_id !== undefined ? obj.player_id : obj.id;
  if (raw === null || raw === undefined || raw === '') return null;
  return String(raw);
}

export function isClubMatch(guess, target) {
  if (!guess || !target) return false;

  // 1. Canonical club_id match first when both objects carry club_id
  const idG = _extractClubId(guess);
  const idT = _extractClubId(target);
  if (idG !== null && idT !== null) {
    if (idG === idT) return true;
    // If both carry authoritative numeric Transfermarkt IDs and they differ, they are distinct clubs
    if (/^\d+$/.test(idG) && /^\d+$/.test(idT)) return false;
  }

  // 2. Fallback to normalized strings, aliases, and canonicalClub
  const strG = typeof guess === 'object' && guess ? guess.name || guess.Name || '' : String(guess);
  const strT =
    typeof target === 'object' && target ? target.name || target.Name || '' : String(target);
  if (!strG || !strT) return false;

  const normG = normalizeStr(strG);
  const normT = normalizeStr(strT);
  if (normG && normT && normG === normT) return true;

  const canonG = canonicalClub(strG);
  const canonT = canonicalClub(strT);
  if (canonG && canonT && canonG === canonT) return true;

  // Check aliases on guess or target objects
  const aliasesG =
    typeof guess === 'object' && guess && Array.isArray(guess.aliases || guess.Aliases)
      ? guess.aliases || guess.Aliases
      : [];
  const aliasesT =
    typeof target === 'object' && target && Array.isArray(target.aliases || target.Aliases)
      ? target.aliases || target.Aliases
      : [];

  for (let i = 0; i < aliasesG.length; i++) {
    const normA = normalizeStr(aliasesG[i]);
    if (normA && (normA === normT || canonicalClub(aliasesG[i]) === canonT)) return true;
  }
  for (let i = 0; i < aliasesT.length; i++) {
    const normA = normalizeStr(aliasesT[i]);
    if (normA && (normA === normG || canonicalClub(aliasesT[i]) === canonG)) return true;
  }
  return false;
}

export function isPlayerMatch(guess, target) {
  if (!guess || !target) return false;

  // 1. Canonical player_id match first when both objects carry player_id
  const idG = _extractPlayerId(guess);
  const idT = _extractPlayerId(target);
  let customIdFallback = false;
  if (idG !== null && idT !== null) {
    if (idG === idT) return true;
    // If both carry authoritative numeric Transfermarkt IDs and they differ, they are distinct players
    if (/^\d+$/.test(idG) && /^\d+$/.test(idT)) return false;
    customIdFallback = true;
  }

  // 2. Fallback to normalized strings and Aliases
  const strG =
    typeof guess === 'object' && guess
      ? guess.Name || guess.name || guess.player_name || ''
      : String(guess);
  const strT =
    typeof target === 'object' && target
      ? target.Name || target.name || target.player_name || ''
      : String(target);
  if (!strG || !strT) return false;

  // When falling back across a custom:player:* ID, disambiguate homonyms by nationality if both provide one
  if (customIdFallback) {
    const natG =
      typeof guess === 'object' && guess ? guess.Nationality || guess.nationality || '' : '';
    const natT =
      typeof target === 'object' && target ? target.Nationality || target.nationality || '' : '';
    if (natG && natT) {
      const canonNatG = normalizeStr(canonicalizeCountry(natG));
      const canonNatT = normalizeStr(canonicalizeCountry(natT));
      if (canonNatG && canonNatT && canonNatG !== canonNatT) return false;
    }
  }

  const normG = normalizeStr(strG);
  const normT = normalizeStr(strT);
  if (normG && normT && normG === normT) return true;

  // Check Aliases if present on object
  const aliasesG =
    typeof guess === 'object' && guess && Array.isArray(guess.Aliases || guess.aliases)
      ? guess.Aliases || guess.aliases
      : [];
  const aliasesT =
    typeof target === 'object' && target && Array.isArray(target.Aliases || target.aliases)
      ? target.Aliases || target.aliases
      : [];
  for (let a of aliasesG) {
    const normA = normalizeStr(a);
    if (normA && normA === normT) return true;
  }
  for (let a of aliasesT) {
    const normA = normalizeStr(a);
    if (normA && normA === normG) return true;
  }
  return false;
}

export function dedupePlayers(rawPlayers) {
  if (!Array.isArray(rawPlayers)) return [];
  const map = new Map();
  // eslint-disable-next-line no-control-regex
  const hasNonAscii = (s) => /[^\x00-\x7F]/.test(s);
  for (const p of rawPlayers) {
    if (!p) continue;
    const pName = p.Name || p.name;
    if (!pName) continue;
    const nat = p.Nationality || p.country || '';
    const pos = p.Position || p.position || '';
    const mv = Number(p.MarketValue || p.market_value || 0) || 0;
    const hasPid = p.player_id !== undefined && p.player_id !== null && p.player_id !== '';
    const key = hasPid
      ? `pid:${p.player_id}`
      : `${normalizeStr(pName)}|${normalizeStr(nat)}|${normalizeStr(pos)}`;
    const prev = map.get(key);
    if (!prev) {
      const entry = { ...p, Name: pName, Nationality: nat, Position: pos, MarketValue: mv };
      if (hasPid) entry.player_id = p.player_id;
      map.set(key, entry);
    } else {
      map.set(key, {
        ...prev,
        Name: hasNonAscii(pName) && !hasNonAscii(prev.Name) ? pName : prev.Name,
        Nationality: prev.Nationality || nat,
        Position: prev.Position && prev.Position !== 'Player' ? prev.Position : pos,
        MarketValue: Math.max(mv, prev.MarketValue || 0),
      });
    }
  }
  return Array.from(map.values());
}
