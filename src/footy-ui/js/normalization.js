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

export const CANONICAL_COUNTRY_MAP = /* @__PURE__ */ _expandMap(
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
// BEGIN GENERATED: CLUB_ALIASES (from data/aliases_config.json — run `npm run build:runtime`)
export const CLUB_ALIASES = /* @__PURE__ */ _expandMap(
  '1 fc koln|cologne|fc koln|koln;1 fc nurnberg|1 fc nuremberg|nuremberg|nurnberg;' +
    'ac milan|milan;acf fiorentina|fiorentina;aek athens|pae aek;' +
    'afc ajax|ajax|ajax amsterdam;al hilal|al hilal saudi;arsenal|arsenal fc;' +
    'as monaco|association sportive de monaco|monaco;as roma|roma;aston villa;' +
    'atalanta|atalanta bc;athletic bilbao|athletic|athletic club|bilbao;' +
    'atletico madrid|atl madrid|atleti|atletico|atletico de madrid;' +
    'barcelona sc|barcelona guayaquil|barcelona sporting club;' +
    'barcelona|barca|fc barcelona|futbol barcelona;basel|basel 1893|basel 1893 ag|fcc basel;' +
    'bayer leverkusen|b leverkusen|bayer 04 leverkusen|bayer 04 leverkusen fussball|leverkusen;' +
    'bayern munich|bayern|bayern munchen|fc bayern|fc bayern munchen|fc bayern munich;' +
    'beerschot|beerschot v a|beerschot va|g beerschot|germ beerschot|kfco beerschot|vac beerschot;' +
    'bologna|bologna fc 1909;borussia dortmund|b dortmund|bor dortmund|dortmund;' +
    'borussia monchengladbach|borussia m gladbach|m gladbach;' +
    'brighton and hove albion|brighton|brighton hove albion;cardiff city|cardiff;' +
    'celta vigo|celta|celta de vigo|real celta de vigo s a d;cercle brugge;' +
    'chelsea|chelsea fc|in chelsea;club brugge|bruges|brugge|club brugge kv;' +
    'deportivo la coruna|dep la coruna|deportivo de la coruna|rc deportivo de la coruna|rc deportivo la coruna;' +
    'dinamo zagreb|croatia zagreb|d zagreb|din zagreb|gnk dinamo zagreb;' +
    'eintracht frankfurt|e frankfurt|frankfurt;elversberg|sv 07 elversberg;' +
    'espanyol|espanyol barcelona|rcd espanyol|rcd espanyol de barcelona|reial deportiu espanyol de barcelona s a d;' +
    'everton|everton fc;fc copenhagen|copenhagen;fc porto|porto;fenerbahce|fenerbahce sk;' +
    'feyenoord rotterdam|feyenoord;fulham|fulham fc;galatasaray|galatasaray sk;' +
    'girondins de bordeaux|bordeaux|fc girondins de bordeaux|g bordeaux|girondins bordeaux;' +
    'hacken|bk hacken;hull city|hull;inter miami|inter miami cf;' +
    'inter milan|fc internazionale|fc internazionale milano|inter|internazionale;' +
    'ipswich town|ipswich;juventus|juve|juve e|juventus fc;lask|lask linz;leeds united|leeds;' +
    'leicester city|leicester|leicester sa;lens|racing club de lens;' +
    'lille osc|lille|losc lille;liverpool montevideo;liverpool|liverpool fc;' +
    'lyngby|lyngby bk|lyngby boldklub;lyon|lyon decines|ol|olympique lyon|olympique lyonnais;' +
    'mainz 05|1 fsv mainz 05|fsv mainz 05|mainz;mallorca|rcd mallorca;' +
    'manchester city|man city;manchester united|man united|man utd;' +
    'marseille|olympique de marseille|olympique marseille|om;new york city|new york;' +
    'newcastle united|newcastle;norwich city|norwich;' +
    'nottingham forest|forest|nott m forest|nottingham|nottm forest;' +
    'paris saint germain|paris sg|psg;' +
    'psv eindhoven|eindhovense voetbalvereniging philips sport vereniging|psv|psv 35;' +
    'racing|real racing club de santander;rb leipzig|leipzig|rasenballsport leipzig;' +
    'rc strasbourg|r strasbourg|racing club de strasbourg|racing strasbourg|rc strasbourg alsace|strasbourg;' +
    'real betis|betis|real betis balompie|real betis balompie s a d;' +
    'real madrid|real madrid dep;real sociedad|r sociedad|real sociedad de futbol s a d;' +
    'red bull salzburg|rb salzburg|salzburg;sabah|sabah fk;' +
    'san martin san juan|san martin de san juan;schalke 04|fc schalke 04|schalke;' +
    'sevilla|sevilla fc|sevilla s a d;' +
    'shakhtar donetsk|fc shakhtar donetsk|shakhtar|shakhtar d;sl benfica|benfica;' +
    'sporting cp|sporting|sporting lisbon;ss lazio|lazio|societa sportiva lazio s p a;' +
    'ssc napoli|napoli;stade rennais|rennes|stade rennais fc;swansea city|swansea;' +
    'tottenham hotspur|spurs|tottenham;' +
    'tsg hoffenheim|1899 hoffenheim|hoffenheim|tsg 1899 hoffenheim;' +
    'u catolica|universidad catolica;valencia|valencia cf|valencia s a d;' +
    'vfb stuttgart|stuttgart;vfl wolfsburg|wolfsburg;viking fotballklubb|viking fk;' +
    'villarreal|villarreal cf;' +
    'vitoria guimaraes|vit guimaraes|vitoria de guimaraes|vitoria sc;' +
    'west ham united|west ham;wolverhampton wanderers|wolverhampton|wolves',
  true
);
// END GENERATED: CLUB_ALIASES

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

export function evidenceMentionsClub(evidenceText, requiredClub) {
  const e = normalizeStr(evidenceText)
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const c = normalizeStr(requiredClub)
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!e || !c) return false;
  const target = canonicalClub(requiredClub);
  let pad = ` ${e} `;
  const abbrevMatch = !CLUB_ALIASES[c]
    ? c.match(/^([a-z]|atl|bor|dep|din|germ|indep|ph|vit)\s+([a-z]{2,}(?:\s+[a-z]{2,})?)$/)
    : null;
  const abbrevPrefix = abbrevMatch && abbrevMatch[2].length >= 5 ? abbrevMatch[1] : '';
  const abbrevSuffix = abbrevMatch && abbrevMatch[2].length >= 5 ? abbrevMatch[2] : '';
  const keys = Object.keys(CLUB_ALIASES);
  const comp = keys.filter(
    (k) =>
      k.includes(' ') &&
      CLUB_ALIASES[k] !== target &&
      !(abbrevSuffix && k.startsWith(abbrevPrefix) && k.endsWith(` ${abbrevSuffix}`)) &&
      pad.includes(` ${k} `)
  );
  comp.sort((a, b) => b.length - a.length);
  for (const k of comp) pad = pad.split(` ${k} `).join(' ');
  const cands = [c];
  if (target) {
    for (const k of keys) {
      if (CLUB_ALIASES[k] === target && !cands.includes(k)) cands.push(k);
    }
  }
  if (!CLUB_ALIASES[c]) {
    const core = stripClubAffixes(c);
    if (
      core.length > 2 &&
      (!CLUB_ALIASES[core] || CLUB_ALIASES[core] === target) &&
      !cands.includes(core)
    ) {
      cands.push(core);
    }
  }
  if (cands.some((k) => pad.includes(` ${k} `))) return true;
  return Boolean(abbrevSuffix && pad.includes(` ${abbrevSuffix}`));
}

const _extractId = (obj, key) => {
  if (!obj || typeof obj !== 'object') return null;
  const raw = obj[key] !== undefined ? obj[key] : obj.id;
  return raw === null || raw === undefined || raw === '' ? null : String(raw);
};
const _aliasesOf = (obj) =>
  obj && typeof obj === 'object' && Array.isArray(obj.Aliases || obj.aliases)
    ? obj.Aliases || obj.aliases
    : [];

export function isClubMatch(guess, target) {
  if (!guess || !target) return false;

  // 1. Canonical club_id match first when both objects carry club_id
  const idG = _extractId(guess, 'club_id');
  const idT = _extractId(target, 'club_id');
  if (idG !== null && idT !== null) {
    if (idG === idT) return true;
    // If both carry authoritative numeric Transfermarkt IDs and they differ, they are distinct clubs
    if (/^\d+$/.test(idG) && /^\d+$/.test(idT)) return false;
  }

  // 2. Fallback to normalized strings, aliases, and canonicalClub
  const strG = typeof guess === 'object' ? guess.name || guess.Name || '' : String(guess);
  const strT = typeof target === 'object' ? target.name || target.Name || '' : String(target);
  if (!strG || !strT) return false;

  const normG = normalizeStr(strG);
  const normT = normalizeStr(strT);
  if (normG && normT && normG === normT) return true;

  const canonG = canonicalClub(strG);
  const canonT = canonicalClub(strT);
  if (canonG && canonT && canonG === canonT) return true;

  // Check aliases on guess or target objects
  const hasAlias = (arr, norm, canon) =>
    arr.some((a) => {
      const n = normalizeStr(a);
      return n && (n === norm || canonicalClub(a) === canon);
    });
  return hasAlias(_aliasesOf(guess), normT, canonT) || hasAlias(_aliasesOf(target), normG, canonG);
}

export function isPlayerMatch(guess, target) {
  if (!guess || !target) return false;

  // 1. Strict canonical player_id equality whenever both objects carry a non-empty player_id
  const idG = _extractId(guess, 'player_id');
  const idT = _extractId(target, 'player_id');
  if (idG !== null && idT !== null) {
    return idG === idT;
  }

  // 2. Fallback to normalized strings and Aliases only when at least one side lacks player_id
  const strG =
    typeof guess === 'object' ? guess.Name || guess.name || guess.player_name || '' : String(guess);
  const strT =
    typeof target === 'object'
      ? target.Name || target.name || target.player_name || ''
      : String(target);
  if (!strG || !strT) return false;

  const normG = normalizeStr(strG);
  const normT = normalizeStr(strT);
  if (normG && normT && normG === normT) return true;

  // Check Aliases if present on object
  return (
    _aliasesOf(guess).some((a) => {
      const n = normalizeStr(a);
      return n && n === normT;
    }) ||
    _aliasesOf(target).some((a) => {
      const n = normalizeStr(a);
      return n && n === normG;
    })
  );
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
