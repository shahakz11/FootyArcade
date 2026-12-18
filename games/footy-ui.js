/**
 * footy-ui.js — Playmaker Shared Component Library
 *
 * Loaded by every game BEFORE the game-specific script.
 * Exposes a global `FootyUI` object with factory methods for all
 * shared game components: autocomplete dropdown, lives, hints,
 * end-game modal, share, localStorage storage, and back-in-time.
 *
 * Design decisions:
 *  - No external dependencies (vanilla JS only)
 *  - All components are opt-in; games call only what they need
 *  - Accent color injected via CSS custom property --fa-accent-rgb
 *    (set by each game template's inline <style>)
 */

(function (global) {
  'use strict';

  // ── Global Configuration ──────────────────────────────────
  const FEEDBACK_WEBHOOK_URL =
    'https://script.google.com/macros/s/AKfycbxEG3jA0QduSlh3ZmMR-98lTK1i4AbO-FgmFpymlJTof_8DZpZdmODSto0Q4NTyX7_7OA/exec';

  // ── Canonical Domain & Route Enforcement ─────────────────
  if (typeof window !== 'undefined' && window.location) {
    const host = window.location.hostname;
    const path = window.location.pathname;

    // Redirect Firebase default subdomains to official domain
    if (host === 'footyarcade.web.app' || host === 'footyarcade.firebaseapp.com') {
      window.location.replace(
        'https://playmaker.best' + path + window.location.search + window.location.hash
      );
      return;
    }

    // Redirect any direct template file access to homepage
    if (path.startsWith('/templates/') || path.includes('_template.html')) {
      window.location.replace('https://playmaker.best/');
      return;
    }
  }

  /**
   * Accent-insensitive normalization helper
   * e.g. "Ángel Di María" -> "angel di maria"
   */
  const FAST_DIACRITIC_MAP = {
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
  function normalizeStr(str) {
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
        c === 39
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

  const CANONICAL_COUNTRY_MAP = {
    'cote d ivoire': 'Ivory Coast',
    'ivory coast': 'Ivory Coast',
    'bosnia herzegovina': 'Bosnia and Herzegovina',
    'bosnia and herzegovina': 'Bosnia and Herzegovina',
    'korea south': 'South Korea',
    'south korea': 'South Korea',
    'republic of korea': 'South Korea',
    'korea north': 'North Korea',
    'north korea': 'North Korea',
    turkiye: 'Turkey',
    turkey: 'Turkey',
    usa: 'United States',
    'u s a': 'United States',
    'united states of america': 'United States',
    'united states': 'United States',
    czechia: 'Czech Republic',
    'czech republic': 'Czech Republic',
    'republic of ireland': 'Ireland',
    ireland: 'Ireland',
    'dr congo': 'DR Congo',
    'democratic republic of the congo': 'DR Congo',
    'congo dr': 'DR Congo',
    'cabo verde': 'Cape Verde',
    'cape verde': 'Cape Verde',
    macedonia: 'North Macedonia',
    'fyr macedonia': 'North Macedonia',
    'north macedonia': 'North Macedonia',
    neukaledonien: 'New Caledonia',
    'new caledonia': 'New Caledonia',
    'turks and caicosinseln': 'Turks and Caicos Islands',
    'turks and caicos islands': 'Turks and Caicos Islands',
    'southern sudan': 'South Sudan',
    'south sudan': 'South Sudan',
    hongkong: 'Hong Kong',
    'hong kong': 'Hong Kong',
    uae: 'United Arab Emirates',
    'united arab emirates': 'United Arab Emirates',
    gambia: 'The Gambia',
    'the gambia': 'The Gambia',
    curacao: 'Curacao',
    reunion: 'Réunion',
    'st vincent and grenadinen': 'St. Vincent & the Grenadines',
    'saint vincent and the grenadines': 'St. Vincent & the Grenadines',
    'st kitts and nevis': 'St. Kitts & Nevis',
    'saint kitts and nevis': 'St. Kitts & Nevis',
    'st lucia': 'St. Lucia',
    'saint lucia': 'St. Lucia',
  };

  function canonicalizeCountry(country) {
    if (!country || typeof country !== 'string') return '';
    const raw = country.trim();
    if (!raw) return '';
    const norm = normalizeStr(raw.replace(/&/g, ' and ').replace(/,/g, ' '));
    return CANONICAL_COUNTRY_MAP[norm] || raw;
  }

  /**
   * Common club aliases and equivalence mapping
   */
  const CLUB_ALIASES = {
    // England
    'man city': 'manchester city',
    'manchester city': 'manchester city',
    'man utd': 'manchester united',
    'man united': 'manchester united',
    'manchester united': 'manchester united',
    spurs: 'tottenham hotspur',
    tottenham: 'tottenham hotspur',
    'tottenham hotspur': 'tottenham hotspur',
    newcastle: 'newcastle united',
    'newcastle united': 'newcastle united',
    'west ham': 'west ham united',
    'west ham united': 'west ham united',
    wolves: 'wolverhampton wanderers',
    wolverhampton: 'wolverhampton wanderers',
    'wolverhampton wanderers': 'wolverhampton wanderers',
    leicester: 'leicester city',
    'leicester city': 'leicester city',
    leeds: 'leeds united',
    'leeds united': 'leeds united',
    brighton: 'brighton and hove albion',
    'brighton hove albion': 'brighton and hove albion',
    'brighton and hove albion': 'brighton and hove albion',
    'nottingham forest': 'nottingham forest',
    'nott m forest': 'nottingham forest',
    'nottm forest': 'nottingham forest',
    ipswich: 'ipswich town',
    'ipswich town': 'ipswich town',
    norwich: 'norwich city',
    'norwich city': 'norwich city',
    swansea: 'swansea city',
    'swansea city': 'swansea city',
    cardiff: 'cardiff city',
    'cardiff city': 'cardiff city',
    'new york': 'new york city',
    'new york city': 'new york city',
    'aston villa': 'aston villa',

    // Spain
    barca: 'barcelona',
    'fc barcelona': 'barcelona',
    barcelona: 'barcelona',
    'real madrid': 'real madrid',
    atletico: 'atletico madrid',
    'atletico madrid': 'atletico madrid',
    'atletico de madrid': 'atletico madrid',
    athletic: 'athletic bilbao',
    'athletic bilbao': 'athletic bilbao',
    'athletic club': 'athletic bilbao',
    sevilla: 'sevilla',
    'sevilla fc': 'sevilla',
    'real betis': 'real betis',
    betis: 'real betis',
    'real sociedad': 'real sociedad',
    villarreal: 'villarreal',
    'villarreal cf': 'villarreal',
    valencia: 'valencia',
    'valencia cf': 'valencia',
    'celta vigo': 'celta vigo',
    'celta de vigo': 'celta vigo',
    espanyol: 'espanyol',
    'rcd espanyol': 'espanyol',
    mallorca: 'mallorca',
    'rcd mallorca': 'mallorca',

    // Germany
    'bayern munich': 'bayern munich',
    'bayern munchen': 'bayern munich',
    'fc bayern': 'bayern munich',
    'fc bayern munchen': 'bayern munich',
    'fc bayern munich': 'bayern munich',
    dortmund: 'borussia dortmund',
    'b dortmund': 'borussia dortmund',
    'bor dortmund': 'borussia dortmund',
    'borussia dortmund': 'borussia dortmund',
    leverkusen: 'bayer leverkusen',
    'b leverkusen': 'bayer leverkusen',
    'bayer leverkusen': 'bayer leverkusen',
    'bayer 04 leverkusen': 'bayer leverkusen',
    leipzig: 'rb leipzig',
    'rb leipzig': 'rb leipzig',
    'rasenballsport leipzig': 'rb leipzig',
    'm gladbach': 'borussia monchengladbach',
    'borussia m gladbach': 'borussia monchengladbach',
    'borussia monchengladbach': 'borussia monchengladbach',
    schalke: 'schalke 04',
    'schalke 04': 'schalke 04',
    'fc schalke 04': 'schalke 04',
    hoffenheim: 'tsg hoffenheim',
    'tsg hoffenheim': 'tsg hoffenheim',
    'tsg 1899 hoffenheim': 'tsg hoffenheim',
    '1899 hoffenheim': 'tsg hoffenheim',
    mainz: 'mainz 05',
    'mainz 05': 'mainz 05',
    '1 fsv mainz 05': 'mainz 05',
    'fsv mainz 05': 'mainz 05',
    frankfurt: 'eintracht frankfurt',
    'eintracht frankfurt': 'eintracht frankfurt',
    stuttgart: 'vfb stuttgart',
    'vfb stuttgart': 'vfb stuttgart',
    wolfsburg: 'vfl wolfsburg',
    'vfl wolfsburg': 'vfl wolfsburg',
    nuremberg: '1 fc nurnberg',
    nurnberg: '1 fc nurnberg',
    '1 fc nuremberg': '1 fc nurnberg',
    '1 fc nurnberg': '1 fc nurnberg',
    koln: '1 fc koln',
    cologne: '1 fc koln',
    'fc koln': '1 fc koln',
    '1 fc koln': '1 fc koln',

    // Italy
    inter: 'inter milan',
    'inter milan': 'inter milan',
    internazionale: 'inter milan',
    'fc internazionale': 'inter milan',
    'fc internazionale milano': 'inter milan',
    'ac milan': 'ac milan',
    milan: 'ac milan',
    juventus: 'juventus',
    juve: 'juventus',
    'juventus fc': 'juventus',
    roma: 'as roma',
    'as roma': 'as roma',
    napoli: 'ssc napoli',
    'ssc napoli': 'ssc napoli',
    lazio: 'ss lazio',
    'ss lazio': 'ss lazio',
    atalanta: 'atalanta',
    'atalanta bc': 'atalanta',
    fiorentina: 'acf fiorentina',
    'acf fiorentina': 'acf fiorentina',

    // France
    psg: 'paris saint germain',
    'paris sg': 'paris saint germain',
    'paris saint germain': 'paris saint germain',
    om: 'marseille',
    'olympique marseille': 'marseille',
    'olympique de marseille': 'marseille',
    marseille: 'marseille',
    ol: 'lyon',
    'olympique lyon': 'lyon',
    'olympique lyonnais': 'lyon',
    lyon: 'lyon',
    monaco: 'as monaco',
    'as monaco': 'as monaco',
    lille: 'lille osc',
    'lille osc': 'lille osc',
    'losc lille': 'lille osc',
    rennes: 'stade rennais',
    'stade rennais': 'stade rennais',
    'stade rennais fc': 'stade rennais',

    // Others
    sporting: 'sporting cp',
    'sporting lisbon': 'sporting cp',
    'sporting cp': 'sporting cp',
    benfica: 'sl benfica',
    'sl benfica': 'sl benfica',
    porto: 'fc porto',
    'fc porto': 'fc porto',
    ajax: 'afc ajax',
    'afc ajax': 'afc ajax',
    psv: 'psv eindhoven',
    'psv eindhoven': 'psv eindhoven',
    feyenoord: 'feyenoord rotterdam',
    'feyenoord rotterdam': 'feyenoord rotterdam',
    salzburg: 'red bull salzburg',
    'rb salzburg': 'red bull salzburg',
    'red bull salzburg': 'red bull salzburg',
    'club brugge': 'club brugge',
    brugge: 'club brugge',
    bruges: 'club brugge',
    lyngby: 'lyngby',
    'lyngby bk': 'lyngby',
    'lyngby boldklub': 'lyngby',
    copenhagen: 'fc copenhagen',
    'fc copenhagen': 'fc copenhagen',
  };

  function canonicalClub(str) {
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

  function isClubMatch(guess, target) {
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
    const strG =
      typeof guess === 'object' && guess ? guess.name || guess.Name || '' : String(guess);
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

  function isPlayerMatch(guess, target) {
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

  // ────────────────────────────────────────────────────────
  // 0.5. FootyCatalog — Prefix-sharded async catalog client
  // ────────────────────────────────────────────────────────
  const FootyCatalog = (function () {
    const shardCache = { players: new Map(), clubs: new Map() };
    const inflight = { players: new Map(), clubs: new Map() };
    const seedCache = { players: null, clubs: null };
    const seedInflight = { players: null, clubs: null };
    const manifestCache = { players: null, clubs: null };
    const manifestInflight = { players: null, clubs: null };
    const EMPTY_MANIFEST = { split2: new Set(), split3: new Set() };
    let resolvedConfig = null;

    function getConfig() {
      if (resolvedConfig) return resolvedConfig;
      let baseUrl = '../games/catalog';
      let version = '';
      try {
        let scriptSrc = '';
        if (typeof document !== 'undefined') {
          if (document.currentScript && document.currentScript.src) {
            scriptSrc = document.currentScript.src;
          } else if (document.scripts && document.scripts.length) {
            for (let i = document.scripts.length - 1; i >= 0; i--) {
              const src = document.scripts[i].getAttribute
                ? document.scripts[i].getAttribute('src') || document.scripts[i].src || ''
                : document.scripts[i].src || '';
              if (src && /(?:^|\/)footy-ui(?:\.min)?\.js(?:\?|$)/.test(src)) {
                scriptSrc = src;
                break;
              }
            }
          }
        }
        if (scriptSrc) {
          const qIdx = scriptSrc.indexOf('?');
          if (qIdx !== -1) {
            const qs = scriptSrc.slice(qIdx + 1);
            const m = qs.match(/(?:^|&)v=([^&]+)/);
            if (m) version = decodeURIComponent(m[1]);
          }
          const cleanSrc = qIdx !== -1 ? scriptSrc.slice(0, qIdx) : scriptSrc;
          baseUrl = cleanSrc.replace(/\/footy-ui(?:\.min)?\.js$/, '/catalog');
        }
      } catch (e) {}
      resolvedConfig = { baseUrl, version };
      return resolvedConfig;
    }

    function buildUrl(entityType, fileName) {
      const cfg = getConfig();
      const q = cfg.version ? `?v=${encodeURIComponent(cfg.version)}` : '';
      return `${cfg.baseUrl}/${entityType}/${fileName}.json${q}`;
    }

    function toPrefixSet(val) {
      if (!val) return null;
      if (val instanceof Set) return val;
      if (Array.isArray(val)) return new Set(val);
      return null;
    }

    function getShardPrefix(query, manifest) {
      const norm = normalizeStr(query);
      if (!norm) return null;
      const rawWords = norm.split(/\s+/);
      let tok = null;
      let tokIdx = -1;
      for (let i = 0; i < rawWords.length; i++) {
        const clean = rawWords[i].replace(/[^a-z0-9]/g, '');
        if (clean.length >= 2) {
          tok = clean;
          tokIdx = i;
          break;
        }
      }
      if (tok === null) {
        const collapsed = norm.replace(/[^a-z0-9]/g, '');
        if (collapsed.length >= 2) {
          tok = collapsed;
          tokIdx = rawWords.length - 1;
        }
      }
      if (!tok) return null;
      const p2 = tok.slice(0, 2);
      if (!/^[a-z]{2}$/.test(p2)) return '_other';

      const split2 = manifest ? toPrefixSet(manifest.split2) : null;
      if (!split2 || !split2.has(p2)) return p2;

      if (tok.length === 2) {
        return tokIdx < rawWords.length - 1 ? `${p2}_` : p2;
      }
      const c3 = tok.charAt(2);
      const p3 = p2 + (/^[a-z]$/.test(c3) ? c3 : '_');

      const split3 = manifest ? toPrefixSet(manifest.split3) : null;
      if (!split3 || !split3.has(p3)) return p3;

      if (tok.length === 3) {
        return tokIdx < rawWords.length - 1 ? `${p3}_` : p3;
      }
      const c4 = tok.charAt(3);
      return p3 + (/^[a-z]$/.test(c4) ? c4 : '_');
    }

    function makeEntitySlug(text) {
      const norm = normalizeStr(text);
      const slug = norm.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
      return slug || 'unknown';
    }

    function makeCustomPlayerId(name, nat, pos) {
      const parts = [makeEntitySlug(name)];
      const natSlug = nat ? makeEntitySlug(canonicalizeCountry(nat)) : '';
      const posSlug = pos && String(pos).toLowerCase() !== 'player' ? makeEntitySlug(pos) : '';
      if (natSlug && natSlug !== 'unknown') parts.push(natSlug);
      if (posSlug && posSlug !== 'unknown') parts.push(posSlug);
      return 'custom:player:' + parts.join('-');
    }

    function makeCustomClubId(name) {
      return 'custom:club:' + makeEntitySlug(name);
    }

    function unpackTuple(entityType, row) {
      if (!Array.isArray(row)) return row;
      if (entityType === 'clubs') {
        // Support [name, mv], [name, mv, aliases], [name, mv, club_id], [name, mv, club_id, aliases]
        const hasExplicitId =
          row.length > 2 &&
          !Array.isArray(row[2]) &&
          row[2] !== null &&
          row[2] !== undefined &&
          row[2] !== '';
        const name = row[0] || '';
        const obj = {
          club_id: hasExplicitId
            ? row[2] === 'c'
              ? makeCustomClubId(name)
              : row[2]
            : makeCustomClubId(name),
          name,
          market_value: Number(row[1]) || 0,
          aliases: Array.isArray(row[2]) ? row[2] : Array.isArray(row[3]) ? row[3] : [],
        };
        return obj;
      }
      // Support [name, nat, pos, mv], [name, nat, pos, mv, aliases], [name, nat, pos, mv, player_id], [name, nat, pos, mv, player_id, aliases]
      const hasExplicitPid =
        row.length > 4 &&
        !Array.isArray(row[4]) &&
        row[4] !== null &&
        row[4] !== undefined &&
        row[4] !== '';
      const name = row[0] || '';
      const nat = row[1] || '';
      const pos = row[2] || '';
      const obj = {
        player_id: hasExplicitPid
          ? row[4] === 'p'
            ? makeCustomPlayerId(name, nat, pos)
            : row[4]
          : makeCustomPlayerId(name, nat, pos),
        Name: name,
        Nationality: nat,
        Position: pos,
        MarketValue: Number(row[3]) || 0,
      };
      const aliases = Array.isArray(row[4]) ? row[4] : row[5];
      if (Array.isArray(aliases) && aliases.length > 0) {
        obj.Aliases = aliases;
      }
      return obj;
    }

    function unpackList(entityType, rows) {
      if (!Array.isArray(rows)) return [];
      const out = new Array(rows.length);
      for (let i = 0; i < rows.length; i++) {
        out[i] = unpackTuple(entityType, rows[i]);
      }
      return out;
    }

    async function fetchJson(url) {
      if (typeof fetch !== 'function') {
        return { ok: false, notFound: false, data: [] };
      }
      try {
        const res = await fetch(url);
        if (res.status === 404) {
          return { ok: true, notFound: true, data: [] };
        }
        if (!res.ok) {
          return { ok: false, notFound: false, data: [] };
        }
        const data = await res.json();
        return { ok: true, notFound: false, data };
      } catch (e) {
        return { ok: false, notFound: false, data: [] };
      }
    }

    async function loadSeedResult(entityType) {
      const type = entityType === 'clubs' ? 'clubs' : 'players';
      if (seedCache[type] !== null) {
        return { ok: true, notFound: false, items: seedCache[type], cached: true };
      }
      if (seedInflight[type]) return seedInflight[type];
      const p = fetchJson(buildUrl(type, '_seed')).then((res) => {
        seedInflight[type] = null;
        if (res.ok) {
          const items = unpackList(type, res.data);
          seedCache[type] = items;
          return { ok: true, notFound: Boolean(res.notFound), items, cached: false };
        }
        return { ok: false, notFound: false, items: [], cached: false };
      });
      seedInflight[type] = p;
      return p;
    }

    async function loadSeed(entityType) {
      const res = await loadSeedResult(entityType);
      return res.items;
    }

    async function loadShardResult(entityType, prefix) {
      const type = entityType === 'clubs' ? 'clubs' : 'players';
      if (!prefix) return loadSeedResult(type);
      if (shardCache[type].has(prefix)) {
        return { ok: true, notFound: false, items: shardCache[type].get(prefix), cached: true };
      }
      if (inflight[type].has(prefix)) return inflight[type].get(prefix);

      const p = fetchJson(buildUrl(type, prefix)).then((res) => {
        inflight[type].delete(prefix);
        if (res.ok) {
          const items = unpackList(type, res.data);
          shardCache[type].set(prefix, items);
          return { ok: true, notFound: Boolean(res.notFound), items, cached: false };
        }
        return { ok: false, notFound: false, items: [], cached: false };
      });
      inflight[type].set(prefix, p);
      return p;
    }

    async function loadManifest(entityType) {
      const type = entityType === 'clubs' ? 'clubs' : 'players';
      if (type !== 'players') {
        return { ok: true, manifest: EMPTY_MANIFEST, cached: true };
      }
      if (manifestCache[type] !== null) {
        return { ok: true, manifest: manifestCache[type], cached: true };
      }
      if (manifestInflight[type]) return manifestInflight[type];

      const p = fetchJson(buildUrl(type, '_manifest')).then((res) => {
        manifestInflight[type] = null;
        if (res.ok) {
          const data =
            res.data && typeof res.data === 'object' && !Array.isArray(res.data) ? res.data : {};
          const manifest = {
            split2: new Set(Array.isArray(data.split2) ? data.split2 : []),
            split3: new Set(Array.isArray(data.split3) ? data.split3 : []),
          };
          manifestCache[type] = manifest;
          return { ok: true, manifest, cached: false };
        }
        return { ok: false, manifest: EMPTY_MANIFEST, cached: false };
      });
      manifestInflight[type] = p;
      return p;
    }

    async function resolveShardPrefix(entityType, query) {
      const type = entityType === 'clubs' ? 'clubs' : 'players';
      const basePrefix = getShardPrefix(query, null);
      if (!basePrefix) {
        return { ok: true, prefix: null };
      }
      if (type !== 'players') {
        return { ok: true, prefix: basePrefix };
      }
      const mRes = await loadManifest(type);
      if (!mRes.ok) {
        return { ok: false, prefix: basePrefix };
      }
      return { ok: true, prefix: getShardPrefix(query, mRes.manifest) };
    }

    async function loadQueryResult(entityType, query) {
      const type = entityType === 'clubs' ? 'clubs' : 'players';
      const resolved = await resolveShardPrefix(type, query);
      if (!resolved.ok) {
        return { ok: false, notFound: false, items: [], cached: false };
      }
      if (!resolved.prefix) {
        return loadSeedResult(type);
      }
      return loadShardResult(type, resolved.prefix);
    }

    async function loadShard(entityType, prefix) {
      const res = await loadShardResult(entityType, prefix);
      return res.ok ? res.items : null;
    }

    function getCachedForQuery(entityType, query) {
      const type = entityType === 'clubs' ? 'clubs' : 'players';
      const manifest = manifestCache[type];
      const prefix = getShardPrefix(query, manifest);
      if (prefix) {
        return shardCache[type].has(prefix) ? shardCache[type].get(prefix) : null;
      }
      return seedCache[type];
    }

    function getLoadedItems(entityType) {
      const type = entityType === 'clubs' ? 'clubs' : 'players';
      const combined = [];
      if (Array.isArray(seedCache[type])) {
        for (let i = 0; i < seedCache[type].length; i++) combined.push(seedCache[type][i]);
      }
      shardCache[type].forEach((items) => {
        for (let i = 0; i < items.length; i++) combined.push(items[i]);
      });
      return combined;
    }

    function matchInList(entityType, list, rawName) {
      if (!Array.isArray(list) || !rawName) return null;
      const normTarget = normalizeStr(rawName);
      if (!normTarget) return null;
      const matchFn = entityType === 'clubs' ? isClubMatch : isPlayerMatch;
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        if (!item) continue;
        const label = typeof item === 'object' ? item.Name || item.name || '' : String(item);
        if (normalizeStr(label) === normTarget) return item;
      }
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        if (item && matchFn(item, rawName)) return item;
      }
      return null;
    }

    function findCached(entityType, rawName) {
      const type = entityType === 'clubs' ? 'clubs' : 'players';
      const prefix = getShardPrefix(rawName, manifestCache[type]);
      if (prefix && shardCache[type].has(prefix)) {
        const hit = matchInList(type, shardCache[type].get(prefix), rawName);
        if (hit) return hit;
      }
      if (Array.isArray(seedCache[type])) {
        const hit = matchInList(type, seedCache[type], rawName);
        if (hit) return hit;
      }
      return matchInList(type, getLoadedItems(type), rawName);
    }

    async function resolveMatch(entityType, rawQuery, localItems) {
      const type = entityType === 'clubs' ? 'clubs' : 'players';
      const q = String(rawQuery || '').trim();
      if (!q) return null;
      const localHit = matchInList(type, localItems, q);
      if (localHit) return localHit;
      const cachedHit = findCached(type, q);
      if (cachedHit) return cachedHit;
      const res = await loadQueryResult(type, q);
      const items = res && res.ok ? res.items : null;
      if (Array.isArray(items) && items.length) {
        const hit = matchInList(type, items, q);
        if (hit) return hit;
      }
      return null;
    }

    function configure(opts) {
      const cur = getConfig();
      resolvedConfig = {
        baseUrl: opts && opts.baseUrl ? opts.baseUrl : cur.baseUrl,
        version: opts && typeof opts.version === 'string' ? opts.version : cur.version,
      };
    }

    function clearCache() {
      shardCache.players.clear();
      shardCache.clubs.clear();
      inflight.players.clear();
      inflight.clubs.clear();
      seedCache.players = null;
      seedCache.clubs = null;
      seedInflight.players = null;
      seedInflight.clubs = null;
      manifestCache.players = null;
      manifestCache.clubs = null;
      manifestInflight.players = null;
      manifestInflight.clubs = null;
    }

    return {
      getShardPrefix,
      loadManifest,
      resolveShardPrefix,
      loadQueryResult,
      unpackTuple,
      loadSeed,
      loadSeedResult,
      loadShard,
      loadShardResult,
      getCachedForQuery,
      getLoadedItems,
      findCached,
      resolveMatch,
      configure,
      clearCache,
    };
  })();

  // ────────────────────────────────────────────────────────
  // 1. FootyDropdown — Unified autocomplete component
  // ────────────────────────────────────────────────────────
  /**
   * @param {object} cfg
   * @param {string}   cfg.inputId       — ID of the text input
   * @param {string}   cfg.listId        — ID of the dropdown container
   * @param {Array}    cfg.data          — Array of items to search
   * @param {Function} cfg.labelFn       — (item) => string displayed in list
   * @param {Function} [cfg.badgeFn]     — (item) => string for right badge (optional)
   * @param {Function} [cfg.filterFn]    — (item, query) => boolean (optional)
   * @param {Function} [cfg.isUsedFn]    — (item) => boolean to mark already-used rows disabled (optional)
   * @param {boolean}  [cfg.keepFocusOnSelect] — keep focus on input after selecting on touch devices (optional)
   * @param {Function} cfg.onSelect      — (item) => void called on selection
   * @param {number}   [cfg.maxResults]  — Max dropdown rows (default 200)
   */
  function FootyDropdown(cfg) {
    const input = document.getElementById(cfg.inputId);
    const list = document.getElementById(cfg.listId);
    if (!input || !list) {
      console.warn('[FootyUI] FootyDropdown: element not found', cfg);
      return;
    }

    function getItemLabel(item) {
      if (cfg.labelFn) {
        try {
          const res = cfg.labelFn(item);
          if (typeof res === 'string' && res !== '[object Object]') return res;
        } catch (e) {}
      }
      if (item && typeof item === 'object') {
        return item.name || item.Name || item.player_name || item.club_name || '';
      }
      return String(item || '');
    }

    const maxResults = cfg.maxResults || 25;
    const catalogType = cfg.catalogType || null;
    let activeIndex = -1;
    let currentItems = [];
    let selectedItem = null;
    let statusTimer = null;
    let loadingTimer = null;
    let requestSeq = 0;
    let lastFetchError = false;
    let lastQuery = '';

    function getMinQueryLength() {
      if (typeof cfg.minQueryLength === 'number') return cfg.minQueryLength;
      if (!isClubDropdown && Array.isArray(cfg.data) && cfg.data.length >= 1000) return 2;
      return 1;
    }

    function nowMs() {
      return typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();
    }

    function removeAttr(el, name) {
      if (el && typeof el.removeAttribute === 'function') {
        el.removeAttribute(name);
      } else if (el && typeof el.setAttribute === 'function') {
        el.setAttribute(name, '');
      }
    }

    function i18nText(key, params, fallback) {
      if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function') {
        const translated = FootyI18n.t(key, params);
        if (translated && translated !== key) return translated;
      }
      if (params && typeof params === 'object') {
        return Object.keys(params).reduce(
          (str, k) => str.replace(new RegExp('\\{' + k + '\\}', 'g'), String(params[k])),
          fallback
        );
      }
      return fallback;
    }

    const placeholderText =
      (typeof input.getAttribute === 'function' ? input.getAttribute('placeholder') : null) ||
      input.placeholder ||
      '';
    const isClubDropdown = cfg.entityType === 'club' || /\bclub\b/i.test(placeholderText);

    const listboxId = `${cfg.listId}-listbox`;
    const feedbackId = `${cfg.listId}-feedback`;

    // WAI-ARIA 1.2 editable combobox with list autocomplete
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-controls', listboxId);

    // ARIA14 fallback: only set aria-label from placeholder when no programmatic label exists
    const existingAriaLabel =
      typeof input.getAttribute === 'function' ? input.getAttribute('aria-label') : null;
    const existingAriaLabelledBy =
      typeof input.getAttribute === 'function' ? input.getAttribute('aria-labelledby') : null;
    let hasProgrammaticLabel = !!(existingAriaLabel || existingAriaLabelledBy);
    if (!hasProgrammaticLabel && typeof document.querySelector === 'function') {
      try {
        const assocLabel = document.querySelector(`label[for="${cfg.inputId}"]`);
        if (assocLabel && String(assocLabel.tagName || '').toLowerCase() === 'label') {
          hasProgrammaticLabel = true;
        }
      } catch (e) {}
    }
    if (!hasProgrammaticLabel) {
      const fallbackName =
        placeholderText.replace(/\.+$/, '').trim() ||
        (isClubDropdown
          ? i18nText('label_guess_club', null, 'Guess club')
          : i18nText('label_guess_player', null, 'Guess player'));
      input.setAttribute('aria-label', fallbackName);
    }

    // Keep #autocomplete-list as a neutral popup shell; host listbox and sibling feedback inside
    const existingListAriaLabel =
      typeof list.getAttribute === 'function' ? list.getAttribute('aria-label') : null;
    removeAttr(list, 'role');
    removeAttr(list, 'aria-label');
    list.classList.add('fa-dropdown-shell');

    const existingChildren = list.children ? Array.from(list.children) : [];
    let listboxEl = existingChildren.find((c) => c && c.id === listboxId) || null;
    if (!listboxEl) {
      listboxEl = document.createElement('div');
      listboxEl.id = listboxId;
      list.appendChild(listboxEl);
    }
    listboxEl.className = 'fa-dropdown-listbox hidden';
    listboxEl.setAttribute('role', 'listbox');
    const listboxLabel =
      cfg.listboxLabel ||
      existingListAriaLabel ||
      (isClubDropdown
        ? i18nText('listbox_matching_clubs', null, 'Matching clubs')
        : i18nText('listbox_matching_players', null, 'Matching players'));
    listboxEl.setAttribute('aria-label', listboxLabel);

    let feedbackEl = existingChildren.find((c) => c && c.id === feedbackId) || null;
    if (!feedbackEl) {
      feedbackEl = document.createElement('div');
      feedbackEl.id = feedbackId;
      list.appendChild(feedbackEl);
    }
    feedbackEl.className = 'fa-dropdown-feedback hidden';

    // Visually hidden polite status live region for debounced match-count announcements
    const statusId = `${cfg.listId}-status`;
    let statusEl = document.getElementById(statusId);
    if (!statusEl || String(statusEl.getAttribute?.('role') || '') !== 'status') {
      statusEl = document.createElement('div');
      statusEl.id = statusId;
      statusEl.className = 'fa-sr-only';
      statusEl.setAttribute('role', 'status');
      statusEl.setAttribute('aria-live', 'polite');
      statusEl.setAttribute('aria-atomic', 'true');
      if (list.parentNode && typeof list.parentNode.appendChild === 'function') {
        list.parentNode.appendChild(statusEl);
      } else if (document.body && typeof document.body.appendChild === 'function') {
        document.body.appendChild(statusEl);
      }
    }

    function announceStatus(message) {
      clearTimeout(statusTimer);
      if (!statusEl) return;
      statusTimer = setTimeout(() => {
        statusEl.textContent = message;
      }, 250);
    }

    function isEsLocale() {
      return (
        (typeof document !== 'undefined' &&
          document.documentElement &&
          document.documentElement.lang === 'es') ||
        (typeof location !== 'undefined' && location.pathname && location.pathname.includes('/es/'))
      );
    }

    function isItemUsed(item) {
      if (typeof cfg.isUsedFn !== 'function') return false;
      try {
        return Boolean(cfg.isUsedFn(item));
      } catch (e) {
        return false;
      }
    }

    function findFirstSelectableIndex() {
      for (let i = 0; i < currentItems.length; i++) {
        if (!isItemUsed(currentItems[i])) return i;
      }
      return -1;
    }

    function findNextSelectableIndex(startIdx, delta) {
      const len = currentItems.length;
      if (!len) return -1;
      for (let step = 0; step < len; step++) {
        const idx = (startIdx + step * delta + len * 2) % len;
        if (!isItemUsed(currentItems[idx])) return idx;
      }
      return -1;
    }

    function isCoarsePointerDevice() {
      if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
        try {
          if (window.matchMedia('(pointer: coarse)').matches) return true;
        } catch (e) {}
      }
      return false;
    }

    function positionList() {
      if (!list || list.classList.contains('hidden')) return;
      if (typeof input.getBoundingClientRect !== 'function') return;

      const vv =
        typeof window !== 'undefined' && window.visualViewport ? window.visualViewport : null;
      const vvTop = vv && typeof vv.offsetTop === 'number' ? vv.offsetTop : 0;
      const vvHeight =
        vv && typeof vv.height === 'number' && vv.height > 0
          ? vv.height
          : typeof window !== 'undefined' && typeof window.innerHeight === 'number'
            ? window.innerHeight
            : 0;
      if (vvHeight <= 0) return;

      const rect = input.getBoundingClientRect();
      const gap = 8;
      const viewportMargin = 8;
      const spaceBelow = vvTop + vvHeight - rect.bottom - gap - viewportMargin;
      const spaceAbove = rect.top - vvTop - gap - viewportMargin;
      const shouldFlipUp = spaceBelow < 160 && spaceAbove > spaceBelow;

      // Expand dropdown to match the enclosing input+button row width on narrow viewports so
      // long player names and badges do not clip against sibling GUESS/Skip buttons.
      const offsetParent = list.parentElement || null;
      const rowContainer =
        offsetParent && offsetParent.parentElement ? offsetParent.parentElement : null;
      if (
        offsetParent &&
        rowContainer &&
        typeof offsetParent.getBoundingClientRect === 'function' &&
        typeof rowContainer.getBoundingClientRect === 'function'
      ) {
        const parentRect = offsetParent.getBoundingClientRect();
        const rowRect = rowContainer.getBoundingClientRect();
        const vw =
          vv && typeof vv.width === 'number' && vv.width > 0
            ? vv.width
            : typeof window !== 'undefined' && typeof window.innerWidth === 'number'
              ? window.innerWidth
              : 0;
        if (
          rowRect.width > parentRect.width + 20 &&
          Math.abs(rowRect.height - parentRect.height) <= 24 &&
          (vw <= 0 || rowRect.width <= vw)
        ) {
          list.style.left = `${Math.round(rowRect.left - parentRect.left)}px`;
          list.style.right = 'auto';
          list.style.width = `${Math.round(rowRect.width)}px`;
        } else {
          list.style.left = '';
          list.style.right = '';
          list.style.width = '';
        }
      }

      if (shouldFlipUp) {
        list.classList.add('fa-dropdown-upward');
        list.style.top = 'auto';
        list.style.bottom = '100%';
        list.style.marginTop = '0px';
        list.style.marginBottom = `${gap}px`;
        const clampedMax = Math.min(240, Math.max(0, Math.floor(spaceAbove)));
        list.style.maxHeight = `${clampedMax}px`;
      } else {
        list.classList.remove('fa-dropdown-upward');
        list.style.top = '100%';
        list.style.bottom = 'auto';
        list.style.marginTop = `${gap}px`;
        list.style.marginBottom = '0px';
        const clampedMax = Math.min(240, Math.max(0, Math.floor(spaceBelow)));
        list.style.maxHeight = `${clampedMax}px`;
      }
    }

    let dlBufPrevPrev = new Int32Array(64);
    let dlBufPrev = new Int32Array(64);
    let dlBufCurr = new Int32Array(64);

    function boundedDamerauLevenshtein(a, b, maxDist) {
      const m = a.length;
      const n = b.length;
      if (Math.abs(m - n) > maxDist) return maxDist + 1;
      if (m === 0) return n <= maxDist ? n : maxDist + 1;
      if (n === 0) return m <= maxDist ? m : maxDist + 1;
      if (a === b) return 0;

      if (n + 1 > dlBufCurr.length) {
        const nextLen = Math.max(n + 1, dlBufCurr.length * 2);
        dlBufPrevPrev = new Int32Array(nextLen);
        dlBufPrev = new Int32Array(nextLen);
        dlBufCurr = new Int32Array(nextLen);
      }

      let prevPrev = dlBufPrevPrev;
      let prev = dlBufPrev;
      let curr = dlBufCurr;

      for (let j = 0; j <= n; j++) prev[j] = j;

      for (let i = 1; i <= m; i++) {
        curr[0] = i;
        let rowMin = curr[0];
        const ai = a.charCodeAt(i - 1);
        for (let j = 1; j <= n; j++) {
          const cost = ai === b.charCodeAt(j - 1) ? 0 : 1;
          let val = prev[j] + 1;
          const ins = curr[j - 1] + 1;
          if (ins < val) val = ins;
          const sub = prev[j - 1] + cost;
          if (sub < val) val = sub;
          if (
            i > 1 &&
            j > 1 &&
            ai === b.charCodeAt(j - 2) &&
            a.charCodeAt(i - 2) === b.charCodeAt(j - 1)
          ) {
            const trans = prevPrev[j - 2] + 1;
            if (trans < val) val = trans;
          }
          curr[j] = val;
          if (val < rowMin) rowMin = val;
        }
        if (rowMin > maxDist) return maxDist + 1;
        const tmp = prevPrev;
        prevPrev = prev;
        prev = curr;
        curr = tmp;
      }
      return prev[n];
    }

    function closeList(clearItems) {
      clearTimeout(loadingTimer);
      list.classList.add('hidden');
      listboxEl.classList.add('hidden');
      feedbackEl.classList.add('hidden');
      input.setAttribute('aria-expanded', 'false');
      removeAttr(input, 'aria-activedescendant');
      activeIndex = -1;
      if (clearItems) {
        currentItems = [];
        activeRenderPools = null;
        activeRenderQuery = '';
      }
      clearTimeout(statusTimer);
    }

    function showLoading() {
      listboxEl.innerHTML = '';
      listboxEl.classList.add('hidden');
      feedbackEl.innerHTML = '';
      activeIndex = -1;
      currentItems = [];
      removeAttr(input, 'aria-activedescendant');
      const row = document.createElement('div');
      row.className = 'fa-dropdown-loading';
      row.setAttribute('role', 'status');
      row.setAttribute('aria-live', 'polite');
      row.textContent = i18nText('searching', null, isEsLocale() ? 'Buscando...' : 'Searching...');
      feedbackEl.appendChild(row);
      feedbackEl.classList.remove('hidden');
      list.classList.remove('hidden');
      positionList();
      input.setAttribute('aria-expanded', 'false');
    }

    function indexItem(item, rank) {
      if (item && typeof item === 'object' && item._faIndexed) {
        if (typeof rank === 'number' && item._rank === undefined) item._rank = rank;
        return item;
      }
      const rawLabel = getItemLabel(item);
      const cleanLabel = rawLabel.replace(/\s*\(\s*all\s*\)$/i, '').trim();
      const normCleanLabel = normalizeStr(cleanLabel);
      const normLabel = cleanLabel === rawLabel ? normCleanLabel : normalizeStr(rawLabel);
      const words = normCleanLabel ? normCleanLabel.split(' ') : [];

      let aliasObjs = null;
      const aliases =
        (item &&
          typeof item === 'object' &&
          (item.Aliases || item.aliases || item.AltNames || item.alt_names)) ||
        [];
      if (Array.isArray(aliases) && aliases.length > 0) {
        aliasObjs = [];
        for (let j = 0; j < aliases.length; j++) {
          const a = aliases[j];
          const cleanA = String(a)
            .replace(/\s*\(\s*all\s*\)$/i, '')
            .trim();
          const normA = normalizeStr(cleanA);
          if (normA) {
            aliasObjs.push({ raw: a, norm: normA, words: normA.split(' ') });
          }
        }
      }

      let value = 0;
      if (typeof cfg.valueFn === 'function') {
        value = Number(cfg.valueFn(item)) || 0;
      } else if (item && typeof item === 'object') {
        value =
          Number(
            item.MarketValue || item.market_value || item.highest_market_value || item.value || 0
          ) || 0;
      }

      let canonNatKey = '';
      if (item && typeof item === 'object') {
        const rawNat =
          item.Nationality || item.nationality || item.country || item.country_of_citizenship || '';
        if (rawNat) {
          canonNatKey = normalizeStr(canonicalizeCountry(rawNat));
        }
        item._faIndexed = true;
        item._rawLabel = rawLabel;
        item._cleanLabel = cleanLabel;
        item._normCleanLabel = normCleanLabel;
        item._normLabel = normLabel;
        item._words = words;
        item._aliases = aliasObjs;
        item._value = value;
        item._canonNatKey = canonNatKey;
        item._rank = typeof rank === 'number' ? rank : 0;
      }
      return item;
    }

    // ── Per-source reusable 2-character prefix bucket index ──
    const INDEX_CHUNK_SIZE = 2000;
    const SYNC_INDEX_THRESHOLD = 500;
    const poolIndexCache = new WeakMap();
    let localPoolIndex = null;
    let activeRenderPools = null;
    let activeRenderQuery = '';

    function createPoolIndex(items) {
      const poolItems = Array.isArray(items) ? items : [];
      const pool = {
        items: poolItems,
        prefixBuckets: new Map(),
        indexedCount: 0,
        indexComplete: false,
        idleHandle: null,
        idleUsesRic: false,
        cancelled: false,

        addItemToBuckets(item) {
          if (!item || typeof item !== 'object') return;
          const prefixes = [];
          const addPrefix = (p) => {
            if (p && p.length === 2 && prefixes.indexOf(p) === -1) {
              prefixes.push(p);
            }
          };

          const normClean = item._normCleanLabel;
          if (normClean && normClean.length >= 2) {
            addPrefix(normClean.slice(0, 2));
          }
          const words = item._words;
          if (words) {
            for (let w = 0; w < words.length; w++) {
              if (words[w].length >= 2) addPrefix(words[w].slice(0, 2));
            }
          }
          const aliases = item._aliases;
          if (aliases) {
            for (let a = 0; a < aliases.length; a++) {
              const al = aliases[a];
              if (al.norm.length >= 2) addPrefix(al.norm.slice(0, 2));
              for (let w = 0; w < al.words.length; w++) {
                if (al.words[w].length >= 2) addPrefix(al.words[w].slice(0, 2));
              }
            }
          }

          for (let p = 0; p < prefixes.length; p++) {
            const key = prefixes[p];
            let bucket = pool.prefixBuckets.get(key);
            if (!bucket) {
              bucket = [];
              pool.prefixBuckets.set(key, bucket);
            }
            bucket.push(item);
          }
        },

        cancelIdle() {
          if (pool.idleHandle !== null) {
            if (pool.idleUsesRic && typeof global.cancelIdleCallback === 'function') {
              global.cancelIdleCallback(pool.idleHandle);
            } else {
              clearTimeout(pool.idleHandle);
            }
            pool.idleHandle = null;
          }
        },

        cancel() {
          pool.cancelled = true;
          pool.cancelIdle();
        },

        indexChunk(deadline) {
          pool.idleHandle = null;
          if (pool.cancelled || pool.indexComplete) return;
          const dataLen = pool.items.length;
          if (pool.indexedCount >= dataLen) {
            pool.indexComplete = true;
            return;
          }

          let processed = 0;
          const maxPerTick = INDEX_CHUNK_SIZE * 2;
          while (pool.indexedCount < dataLen && processed < maxPerTick) {
            const end = Math.min(pool.indexedCount + INDEX_CHUNK_SIZE, dataLen);
            for (; pool.indexedCount < end; pool.indexedCount++) {
              const item = indexItem(pool.items[pool.indexedCount], pool.indexedCount);
              pool.addItemToBuckets(item);
              processed++;
            }
            if (
              deadline &&
              typeof deadline.timeRemaining === 'function' &&
              deadline.timeRemaining() <= 4
            ) {
              break;
            }
            if (!deadline) break;
          }

          if (pool.indexedCount >= dataLen) {
            pool.indexComplete = true;
            pool.cancelIdle();
            if (
              activeRenderPools &&
              activeRenderQuery &&
              activeRenderPools.includes(pool.items) &&
              !list.classList.contains('hidden') &&
              (input.value || '').trim() === activeRenderQuery
            ) {
              const refreshed = searchAndRankPools(activeRenderPools, activeRenderQuery).slice(
                0,
                maxResults
              );
              renderList(refreshed, activeRenderQuery, { fetchError: lastFetchError });
            }
          } else {
            pool.scheduleIdle();
          }
        },

        scheduleIdle() {
          if (pool.cancelled || pool.indexComplete || pool.idleHandle !== null) return;
          if (typeof global.requestIdleCallback === 'function') {
            pool.idleUsesRic = true;
            pool.idleHandle = global.requestIdleCallback((deadline) => pool.indexChunk(deadline), {
              timeout: 200,
            });
          } else {
            pool.idleUsesRic = false;
            const t = setTimeout(() => pool.indexChunk(null), 16);
            if (t && typeof t.unref === 'function') t.unref();
            pool.idleHandle = t;
          }
        },
      };

      if (poolItems.length === 0) {
        pool.indexComplete = true;
      } else if (poolItems.length <= SYNC_INDEX_THRESHOLD) {
        for (let i = 0; i < poolItems.length; i++) {
          const item = indexItem(poolItems[i], i);
          pool.addItemToBuckets(item);
        }
        pool.indexedCount = poolItems.length;
        pool.indexComplete = true;
      } else {
        pool.scheduleIdle();
      }

      return pool;
    }

    function getPoolIndex(items) {
      if (!Array.isArray(items)) return null;
      if (items === cfg.data) {
        if (!localPoolIndex || localPoolIndex.items !== items) {
          if (localPoolIndex) localPoolIndex.cancel();
          localPoolIndex = createPoolIndex(items);
        }
        return localPoolIndex;
      }
      let idx = poolIndexCache.get(items);
      if (!idx) {
        idx = createPoolIndex(items);
        poolIndexCache.set(items, idx);
      }
      return idx;
    }

    function rebuildIndex() {
      if (localPoolIndex) {
        localPoolIndex.cancel();
      }
      localPoolIndex = createPoolIndex(cfg.data);
    }

    rebuildIndex();

    function searchAndRankPools(pools, query) {
      const normQ = normalizeStr(query);
      if (!normQ) return [];
      const activePools = [];
      if (Array.isArray(pools)) {
        for (let p = 0; p < pools.length; p++) {
          const arr = pools[p];
          if (Array.isArray(arr) && arr.length > 0 && activePools.indexOf(arr) === -1) {
            activePools.push(arr);
          }
        }
      }
      if (!activePools.length) return [];

      const tier1 = [];
      const tier2 = [];
      const tier3 = [];
      const tier4 = [];

      function evaluateItem(item, rank) {
        if (item && typeof item === 'object' && !item._faIndexed) {
          item = indexItem(item, rank);
        }
        const isObj = item && typeof item === 'object';
        const rawLabel = isObj ? item._rawLabel : getItemLabel(item);
        const normCleanLabel = isObj ? item._normCleanLabel : normalizeStr(rawLabel);
        const normLabel = isObj ? item._normLabel : normCleanLabel;
        const words = isObj ? item._words : normCleanLabel ? normCleanLabel.split(' ') : [];
        const aliases = isObj ? item._aliases : null;
        const value = isObj ? item._value : 0;
        const itemRank = isObj && typeof item._rank === 'number' ? item._rank : rank;

        let matches = normCleanLabel.includes(normQ) || normLabel.includes(normQ);
        let matchedAlias = null;
        let bestAliasTier = 99;

        if (aliases) {
          for (let j = 0; j < aliases.length; j++) {
            const al = aliases[j];
            const normA = al.norm;
            let currentAliasTier = 99;
            if (normA === normQ || al.words.indexOf(normQ) !== -1) {
              currentAliasTier = 1;
            } else if (normA.startsWith(normQ) || al.words.some((w) => w.startsWith(normQ))) {
              currentAliasTier = 2;
            } else if (normA.includes(normQ)) {
              currentAliasTier = 3;
            }

            if (currentAliasTier < 99) {
              matches = true;
              if (currentAliasTier < bestAliasTier) {
                bestAliasTier = currentAliasTier;
                matchedAlias = al.raw;
              }
            }
          }
        }

        if (!matches && cfg.filterFn) {
          matches = cfg.filterFn(item, query);
        }

        if (!matches) return;

        let tier = 4;
        if (normCleanLabel === normQ || words.indexOf(normQ) !== -1) {
          tier = 1;
        } else if (normCleanLabel.startsWith(normQ) || words.some((w) => w.startsWith(normQ))) {
          tier = 2;
        } else if (normCleanLabel.includes(normQ)) {
          tier = 3;
        }

        if (bestAliasTier < tier) {
          tier = bestAliasTier;
        }

        const entry = {
          item,
          tier,
          value,
          len: normCleanLabel.length,
          rank: itemRank,
          normLabel: normCleanLabel,
          label: rawLabel,
          matchedAlias,
        };

        if (tier === 1) tier1.push(entry);
        else if (tier === 2) tier2.push(entry);
        else tier3.push(entry);
      }

      const useBucketIndex = normQ.length >= 2 && !cfg.filterFn;
      let tColdStart = 0;
      let coldBudgetExhausted = false;

      if (useBucketIndex) {
        const prefixKey = normQ.slice(0, 2);
        const substringFallbackPools = [];
        let coldScanned = 0;

        for (let p = 0; p < activePools.length; p++) {
          const data = activePools[p];
          const dataLen = data.length;
          const poolIdx = getPoolIndex(data);

          if (poolIdx.indexComplete) {
            const bucket = poolIdx.prefixBuckets.get(prefixKey);
            if (bucket) {
              for (let i = 0; i < bucket.length; i++) {
                evaluateItem(bucket[i], bucket[i]._rank);
              }
            }
            substringFallbackPools.push({ data, bucket, limit: dataLen });
          } else {
            // Cold first-keystroke before idle indexing completes:
            // 1) Evaluate items already indexed in the matching prefix bucket
            if (tColdStart === 0) tColdStart = nowMs();
            const prevIndexedCount = poolIdx.indexedCount;
            const bucket = poolIdx.prefixBuckets.get(prefixKey);
            if (bucket) {
              for (let i = 0; i < bucket.length; i++) {
                evaluateItem(bucket[i], bucket[i]._rank);
              }
            }
            if (dataLen > 2000 && nowMs() - tColdStart >= 6) {
              coldBudgetExhausted = true;
            }
            // 2) Scan & index forward in pre-sorted pool within shared 6ms frame budget
            //    (compact prefix shards <= 2000 items always index to completion so homonyms are never dropped under CPU jitter)
            if ((!coldBudgetExhausted || dataLen <= 2000) && tier1.length < maxResults * 2) {
              while (poolIdx.indexedCount < dataLen) {
                const item = indexItem(data[poolIdx.indexedCount], poolIdx.indexedCount);
                poolIdx.addItemToBuckets(item);
                evaluateItem(item, poolIdx.indexedCount);
                poolIdx.indexedCount++;
                coldScanned++;
                if ((coldScanned & 127) === 0) {
                  if (tier1.length >= maxResults * 2) break;
                  if (dataLen > 2000 && nowMs() - tColdStart >= 6) {
                    coldBudgetExhausted = true;
                    break;
                  }
                }
              }
            }
            if (poolIdx.indexedCount >= dataLen) {
              poolIdx.indexComplete = true;
              poolIdx.cancelIdle();
              if (prevIndexedCount > 0) {
                substringFallbackPools.push({ data, bucket, limit: prevIndexedCount });
              }
            } else {
              poolIdx.scheduleIdle();
            }
          }
        }

        // Fallback for mid-word substring matches only when prefix buckets yield no exact match and very few prefix matches
        if (tier1.length === 0 && tier2.length < 5 && substringFallbackPools.length > 0) {
          const tSubStart = nowMs();
          let subChecked = 0;
          let subTimedOut = false;
          for (let p = 0; p < substringFallbackPools.length && !subTimedOut; p++) {
            const { data, bucket, limit } = substringFallbackPools[p];
            const seenInBucket = bucket ? new Set(bucket) : null;
            for (let i = 0; i < limit; i++) {
              if ((subChecked & 1023) === 0 && subChecked > 0 && nowMs() - tSubStart > 4) {
                subTimedOut = true;
                break;
              }
              subChecked++;
              const item = data[i];
              if (seenInBucket && seenInBucket.has(item)) continue;
              if (item && typeof item === 'object' && item._faIndexed) {
                if (
                  item._normCleanLabel.includes(normQ) ||
                  (item._aliases && item._aliases.some((al) => al.norm.includes(normQ)))
                ) {
                  evaluateItem(item, i);
                }
              } else {
                evaluateItem(item, i);
              }
            }
          }
        }
      } else {
        for (let p = 0; p < activePools.length; p++) {
          const data = activePools[p];
          const dataLen = data.length;
          for (let i = 0; i < dataLen; i++) {
            evaluateItem(data[i], i);
          }
        }
      }

      const strictCount = tier1.length + tier2.length + tier3.length;
      if (
        normQ.length >= 4 &&
        strictCount < maxResults &&
        !(coldBudgetExhausted && strictCount > 0)
      ) {
        const matchedItemsSet = new Set();
        for (let i = 0; i < tier1.length; i++) matchedItemsSet.add(tier1[i].item);
        for (let i = 0; i < tier2.length; i++) matchedItemsSet.add(tier2[i].item);
        for (let i = 0; i < tier3.length; i++) matchedItemsSet.add(tier3[i].item);
        const maxDist = normQ.length >= 7 ? 2 : 1;
        const qLen = normQ.length;
        const qHasSpace = normQ.indexOf(' ') !== -1;
        const fuzzyBudgetMs =
          strictCount === 0
            ? coldBudgetExhausted
              ? Math.max(1, 8 - (nowMs() - tColdStart))
              : 10
            : 2;
        const tFuzzyStart = nowMs();
        let fuzzyChecked = 0;
        let fuzzyTimedOut = false;

        const evalFuzzyItem = (item, rank) => {
          if (!item || matchedItemsSet.has(item)) return;
          if (typeof item === 'object' && !item._faIndexed) {
            item = indexItem(item, rank);
          }
          const isObj = typeof item === 'object';
          const rawLabel = isObj ? item._rawLabel : getItemLabel(item);
          const normCleanLabel = isObj ? item._normCleanLabel : normalizeStr(rawLabel);
          const words = isObj ? item._words : normCleanLabel ? normCleanLabel.split(' ') : [];
          const aliases = isObj ? item._aliases : null;

          let bestDist = maxDist + 1;
          let matchedAlias = null;

          if (Math.abs(normCleanLabel.length - qLen) <= maxDist) {
            const d = boundedDamerauLevenshtein(normQ, normCleanLabel, maxDist);
            if (d < bestDist) bestDist = d;
          }

          if (!qHasSpace && bestDist > 1 && words) {
            for (let w = 0; w < words.length; w++) {
              const word = words[w];
              if (Math.abs(word.length - qLen) > maxDist) continue;
              const d = boundedDamerauLevenshtein(normQ, word, maxDist);
              if (d < bestDist) {
                bestDist = d;
                if (bestDist === 1) break;
              }
            }
          }

          if (bestDist > 1 && aliases) {
            for (let j = 0; j < aliases.length; j++) {
              const al = aliases[j];
              if (Math.abs(al.norm.length - qLen) <= maxDist) {
                const d = boundedDamerauLevenshtein(normQ, al.norm, maxDist);
                if (d < bestDist) {
                  bestDist = d;
                  matchedAlias = al.raw;
                }
              }
              if (!qHasSpace && bestDist > 1) {
                for (let w = 0; w < al.words.length; w++) {
                  const aw = al.words[w];
                  if (Math.abs(aw.length - qLen) > maxDist) continue;
                  const d = boundedDamerauLevenshtein(normQ, aw, maxDist);
                  if (d < bestDist) {
                    bestDist = d;
                    matchedAlias = al.raw;
                    if (bestDist === 1) break;
                  }
                }
              }
              if (bestDist === 1) break;
            }
          }

          if (bestDist <= maxDist) {
            matchedItemsSet.add(item);
            tier4.push({
              item,
              tier: 4,
              editDist: bestDist,
              value: isObj ? item._value : 0,
              len: normCleanLabel.length,
              rank: isObj && typeof item._rank === 'number' ? item._rank : rank,
              normLabel: normCleanLabel,
              label: rawLabel,
              matchedAlias,
            });
          }
        };

        for (let p = 0; p < activePools.length && !fuzzyTimedOut; p++) {
          const data = activePools[p];
          const poolIdx = useBucketIndex ? getPoolIndex(data) : null;
          // On large unindexed pools during cold first-keystroke, only scan already-indexed items
          // so we stay within the 16ms frame budget while idle indexing finishes in the background.
          const scanLimit =
            poolIdx && !poolIdx.indexComplete && strictCount > 0
              ? poolIdx.indexedCount
              : data.length;
          const bucketSeen = new Set();

          // Prioritize matching 2-char prefix bucket first so common mid/end-word typos resolve immediately
          if (poolIdx && poolIdx.prefixBuckets.size > 0) {
            const bucket = poolIdx.prefixBuckets.get(normQ.slice(0, 2));
            if (bucket) {
              for (let i = 0; i < bucket.length; i++) {
                if (
                  (fuzzyChecked & 255) === 0 &&
                  fuzzyChecked > 0 &&
                  nowMs() - tFuzzyStart > fuzzyBudgetMs
                ) {
                  fuzzyTimedOut = true;
                  break;
                }
                fuzzyChecked++;
                const it = bucket[i];
                bucketSeen.add(it);
                evalFuzzyItem(it, it._rank);
              }
            }
          }

          for (let i = 0; i < scanLimit && !fuzzyTimedOut; i++) {
            if (
              (fuzzyChecked & 255) === 0 &&
              fuzzyChecked > 0 &&
              nowMs() - tFuzzyStart > fuzzyBudgetMs
            ) {
              fuzzyTimedOut = true;
              break;
            }
            fuzzyChecked++;
            const item = data[i];
            if (bucketSeen.has(item)) continue;
            evalFuzzyItem(item, i);
          }
        }
      }

      const sortFn = (a, b) => {
        if (b.value !== a.value) return b.value - a.value;
        if (a.len !== b.len) return a.len - b.len;
        if (a.rank !== b.rank) return a.rank - b.rank;
        return a.normLabel < b.normLabel ? -1 : a.normLabel > b.normLabel ? 1 : 0;
      };

      tier1.sort(sortFn);
      tier2.sort(sortFn);
      if (tier1.length + tier2.length < maxResults * 2) {
        tier3.sort(sortFn);
      }
      if (tier4.length > 0) {
        tier4.sort((a, b) => {
          if (a.editDist !== b.editDist) return a.editDist - b.editDist;
          return sortFn(a, b);
        });
      }

      const rawCandidates = [...tier1, ...tier2, ...tier3, ...tier4];
      const candidateLimit = Math.min(rawCandidates.length, maxResults * 3);

      // Deduplicate top candidates by canonical player_id / club_id first (preserving distinct homonyms),
      // falling back to normalized name + canonical nationality + role bucket for legacy entries without IDs.
      const uniqueResults = [];
      const seenKeys = new Map();
      for (let i = 0; i < candidateLimit; i++) {
        const r = rawCandidates[i];
        const norm = r.normLabel || normalizeStr(r.label);
        let dedupeKey = norm;
        if (r.item && typeof r.item === 'object') {
          const pid =
            r.item.player_id !== undefined && r.item.player_id !== null && r.item.player_id !== ''
              ? String(r.item.player_id)
              : null;
          const cid =
            r.item.club_id !== undefined && r.item.club_id !== null && r.item.club_id !== ''
              ? String(r.item.club_id)
              : null;
          if (pid !== null) {
            dedupeKey = `pid:${pid}`;
          } else if (cid !== null) {
            dedupeKey = `cid:${cid}`;
          } else {
            const natKey =
              r.item._canonNatKey !== undefined
                ? r.item._canonNatKey
                : normalizeStr(
                    canonicalizeCountry(
                      r.item.Nationality ||
                        r.item.nationality ||
                        r.item.country ||
                        r.item.country_of_citizenship ||
                        ''
                    )
                  );
            if (natKey) {
              const rawPos = String(r.item.Position || r.item.position || '')
                .trim()
                .toLowerCase();
              const roleBucket = rawPos === 'goalkeeper' ? 'gk' : 'outfield';
              dedupeKey = `${norm}|${natKey}|${roleBucket}`;
            } else if (r.item.id) {
              dedupeKey = `${norm}|${r.item.id}`;
            }
          }
        }
        if (!seenKeys.has(dedupeKey)) {
          seenKeys.set(dedupeKey, r);
          uniqueResults.push(r);
          if (uniqueResults.length >= maxResults) break;
        } else {
          const existing = seenKeys.get(dedupeKey);
          if (r.value > existing.value) {
            const idx = uniqueResults.indexOf(existing);
            if (idx !== -1) {
              uniqueResults[idx] = r;
              seenKeys.set(dedupeKey, r);
            }
          } else if (
            r.value === existing.value &&
            // eslint-disable-next-line no-control-regex
            /[^\x00-\x7F]/.test(r.label) &&
            // eslint-disable-next-line no-control-regex
            !/[^\x00-\x7F]/.test(existing.label)
          ) {
            const idx = uniqueResults.indexOf(existing);
            if (idx !== -1) {
              uniqueResults[idx] = r;
              seenKeys.set(dedupeKey, r);
            }
          }
        }
      }

      return uniqueResults.map((r) => {
        if (r.item && typeof r.item === 'object') {
          r.item._matchedAlias = r.matchedAlias;
        }
        return r.item;
      });
    }

    function appendHighlightedLabel(labelEl, text, query) {
      const normQ = normalizeStr(query);
      if (!normQ || typeof document.createTextNode !== 'function') {
        labelEl.textContent = text;
        return;
      }

      // Build normalized string with original character index map for accent-insensitive highlighting
      let normText = '';
      const origStart = [];
      const origEnd = [];
      let prevSpace = true;

      for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        let chunk = '';
        if (c >= 97 && c <= 122) {
          chunk = text[i];
          prevSpace = false;
        } else if (c >= 65 && c <= 90) {
          chunk = String.fromCharCode(c + 32);
          prevSpace = false;
        } else if (c >= 48 && c <= 57) {
          chunk = text[i];
          prevSpace = false;
        } else if (c === 32 || c === 9 || c === 45 || c === 46 || c === 95 || c === 39) {
          if (!prevSpace) {
            chunk = ' ';
            prevSpace = true;
          }
        } else if (c > 127) {
          chunk =
            FAST_DIACRITIC_MAP[text[i]] ||
            text[i]
              .normalize('NFD')
              .replace(/[\u0300-\u036f]/g, '')
              .toLowerCase();
          if (chunk) prevSpace = false;
        } else {
          chunk = text[i];
          prevSpace = false;
        }

        for (let k = 0; k < chunk.length; k++) {
          normText += chunk[k];
          origStart.push(i);
          origEnd.push(i + 1);
        }
      }

      const matchIdx = normText.indexOf(normQ);
      if (matchIdx === -1) {
        labelEl.textContent = text;
        return;
      }

      const startPos = origStart[matchIdx];
      const endPos = origEnd[matchIdx + normQ.length - 1];
      if (startPos > 0) {
        labelEl.appendChild(document.createTextNode(text.slice(0, startPos)));
      }
      const mark = document.createElement('mark');
      mark.className = 'fa-match-highlight';
      mark.textContent = text.slice(startPos, endPos);
      labelEl.appendChild(mark);
      if (endPos < text.length) {
        labelEl.appendChild(document.createTextNode(text.slice(endPos)));
      }
    }

    function buildErrorRow(message, isFooter) {
      const row = document.createElement('div');
      row.className = isFooter ? 'fa-dropdown-error-footer' : 'fa-dropdown-error';
      row.setAttribute('data-fa-dropdown-error', isFooter ? 'partial' : 'empty');

      const content = document.createElement('div');
      content.className = 'fa-dropdown-error-content';

      const icon = document.createElement('span');
      icon.className = 'fa-dropdown-error-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.innerHTML =
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"/></svg>';
      content.appendChild(icon);

      const text = document.createElement('span');
      text.className = 'fa-dropdown-error-text';
      text.textContent = message;
      content.appendChild(text);

      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.setAttribute('type', 'button');
      retryBtn.className = 'fa-dropdown-retry-btn';
      retryBtn.textContent = i18nText('catalog_retry', null, 'Retry');
      retryBtn.addEventListener('click', (e) => {
        if (e && typeof e.preventDefault === 'function') e.preventDefault();
        if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
        runQuery((input.value || '').trim() || lastQuery, { focusInput: true });
      });
      retryBtn.addEventListener('keydown', (e) => {
        if (!e) return;
        if (e.key === 'Escape') {
          if (typeof e.preventDefault === 'function') e.preventDefault();
          closeList(false);
          input.focus();
        } else if (e.key === 'Tab' && !e.shiftKey) {
          closeList(false);
        }
      });

      row.appendChild(content);
      row.appendChild(retryBtn);
      return row;
    }

    function renderList(items, query, opts) {
      const fetchError = Boolean(opts && opts.fetchError);
      listboxEl.innerHTML = '';
      feedbackEl.innerHTML = '';
      activeIndex = -1;
      currentItems = items;
      removeAttr(input, 'aria-activedescendant');

      if (!items.length) {
        if (fetchError) {
          const errMsg = isClubDropdown
            ? i18nText(
                'catalog_error_clubs',
                null,
                'Could not load club list. Check your connection.'
              )
            : i18nText(
                'catalog_error_players',
                null,
                'Could not load player list. Check your connection.'
              );
          listboxEl.classList.add('hidden');
          feedbackEl.appendChild(buildErrorRow(errMsg, false));
          feedbackEl.classList.remove('hidden');
          list.classList.remove('hidden');
          positionList();
          input.setAttribute('aria-expanded', 'false');
          announceStatus(errMsg);
          return;
        }
        closeList(false);
        if (input.value && input.value.trim()) {
          const noMatchMsg = isClubDropdown
            ? i18nText('no_matches_club', null, 'No matching clubs found')
            : i18nText('no_matches', null, 'No matching players found');
          announceStatus(noMatchMsg);
        } else if (statusEl) {
          statusEl.textContent = '';
        }
        return;
      }

      const frag =
        typeof document.createDocumentFragment === 'function'
          ? document.createDocumentFragment()
          : null;
      const target = frag || listboxEl;
      const activeQuery = typeof query === 'string' ? query : (input.value || '').trim();

      const alreadyUsedLabel = i18nText(
        'badge_already_used',
        null,
        isEsLocale() ? 'Ya usado' : 'Already Used'
      );

      items.forEach((item, idx) => {
        const used = isItemUsed(item);
        const row = document.createElement('div');
        row.className = used ? 'fa-dropdown-row fa-dropdown-row-used' : 'fa-dropdown-row';
        row.id = `${cfg.listId}-row-${idx}`;
        row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', 'false');
        if (used) {
          row.setAttribute('aria-disabled', 'true');
        }

        const itemLabel = getItemLabel(item);
        const label = document.createElement('span');
        appendHighlightedLabel(label, itemLabel, activeQuery);
        row.appendChild(label);

        // Note: Secondary bracketed alias hints are suppressed for clean UI

        if (used) {
          const usedBadge = document.createElement('span');
          usedBadge.className = 'fa-row-badge fa-row-badge-used';
          usedBadge.textContent = alreadyUsedLabel;
          row.appendChild(usedBadge);
        } else if (cfg.badgeFn) {
          const badgeText = cfg.badgeFn(item);
          const isAllAlias =
            item &&
            (/\(\s*all\s*\)$/i.test(itemLabel) ||
              (typeof item === 'object' &&
                (/\(\s*all\s*\)$/i.test(item.Name || item.name || item.player_name || '') ||
                  (!item.Position &&
                    !item.position &&
                    !item.Nationality &&
                    !item.nationality &&
                    !item.country &&
                    !item.country_of_citizenship))));
          if (badgeText && !isAllAlias) {
            const badge = document.createElement('span');
            badge.className = 'fa-row-badge';
            badge.textContent = badgeText;
            row.appendChild(badge);
          }
        }

        if (!used) {
          row.addEventListener('click', () => select(item));
        }
        target.appendChild(row);
      });

      if (frag) {
        listboxEl.appendChild(frag);
      }
      listboxEl.classList.remove('hidden');

      if (fetchError) {
        const partialMsg = i18nText(
          'catalog_partial_offline',
          null,
          'Offline — showing cached results.'
        );
        feedbackEl.appendChild(buildErrorRow(partialMsg, true));
        feedbackEl.classList.remove('hidden');
      } else {
        feedbackEl.classList.add('hidden');
      }

      list.classList.remove('hidden');
      positionList();
      input.setAttribute('aria-expanded', 'true');
      const countMsg =
        items.length === 1
          ? i18nText('results_available_one', null, '1 result available')
          : i18nText(
              'results_available_many',
              { count: items.length },
              `${items.length} results available`
            );
      if (fetchError) {
        const partialMsg = i18nText(
          'catalog_partial_offline',
          null,
          'Offline — showing cached results.'
        );
        announceStatus(`${countMsg}. ${partialMsg}`);
      } else {
        announceStatus(countMsg);
      }
    }

    function highlight(idx) {
      currentItems.forEach((_, i) => {
        const row = document.getElementById(`${cfg.listId}-row-${i}`);
        if (!row) return;
        const isActive = i === idx;
        row.classList.toggle('fa-active', isActive);
        row.setAttribute('aria-selected', isActive ? 'true' : 'false');
        if (isActive) row.scrollIntoView({ block: 'nearest' });
      });
      if (idx >= 0 && idx < currentItems.length) {
        input.setAttribute('aria-activedescendant', `${cfg.listId}-row-${idx}`);
      } else {
        removeAttr(input, 'aria-activedescendant');
      }
    }

    function select(item) {
      selectedItem = item;
      lastFetchError = false;
      input.value = getItemLabel(item);
      closeList(false);
      if (statusEl) statusEl.textContent = '';
      document.getElementById('error-message')?.classList.add('hidden');
      if (!cfg.keepFocusOnSelect && isCoarsePointerDevice()) {
        if (typeof input.blur === 'function') input.blur();
      } else if (typeof input.focus === 'function') {
        input.focus();
      }
      if (cfg.onSelect) cfg.onSelect(item);
    }

    // Public method — call after programmatic value set to reset selection
    this.clearSelection = () => {
      selectedItem = null;
    };

    // Public method — returns the currently selected item (null if none)
    this.getSelected = () => selectedItem;

    // Public method — returns whether the latest catalog fetch failed
    this.hasFetchError = () => lastFetchError;

    // Public method — update dataset
    this.setData = (newData) => {
      cfg.data = newData;
      rebuildIndex();
    };

    // Public method — clear the input & selection
    this.reset = () => {
      input.value = '';
      selectedItem = null;
      lastFetchError = false;
      lastQuery = '';
      closeList(true);
      if (statusEl) statusEl.textContent = '';
    };

    function runQuery(rawQ, opts) {
      clearTimeout(loadingTimer);
      const q = String(rawQ || '').trim();
      lastQuery = q;
      const mySeq = ++requestSeq;

      if (!q || q.length < getMinQueryLength()) {
        lastFetchError = false;
        closeList(true);
        if (statusEl) statusEl.textContent = '';
        return Promise.resolve([]);
      }
      if (!catalogType) {
        lastFetchError = false;
        activeRenderPools = [cfg.data];
        activeRenderQuery = q;
        const matches = searchAndRankPools(activeRenderPools, q).slice(0, maxResults);
        renderList(matches, q, { fetchError: false });
        return Promise.resolve(matches);
      }

      const cached = FootyCatalog.getCachedForQuery(catalogType, q);
      if (cached !== null) {
        lastFetchError = false;
        activeRenderPools = [cfg.data, cached];
        activeRenderQuery = q;
        const matches = searchAndRankPools(activeRenderPools, q).slice(0, maxResults);
        renderList(matches, q, { fetchError: false });
        return Promise.resolve(matches);
      }

      // Subtle loading indicator only if fetch takes >120ms
      loadingTimer = setTimeout(() => {
        if (mySeq === requestSeq && input.value.trim() === q) {
          showLoading();
        }
      }, 120);

      const hasShardPrefix = Boolean(FootyCatalog.getShardPrefix(q));
      const fetchPromise = FootyCatalog.loadQueryResult(catalogType, q);

      // Opportunistically warm seed in background on first interaction for offline resilience
      if (hasShardPrefix) {
        FootyCatalog.loadSeed(catalogType).catch(() => {});
      }

      return fetchPromise
        .then((res) => {
          clearTimeout(loadingTimer);
          if (mySeq !== requestSeq) return null; // cancel stale response
          if (input.value.trim() !== q) return null;
          const failed = !(res && res.ok);
          lastFetchError = failed;
          const poolSource = failed ? FootyCatalog.getLoadedItems(catalogType) : res.items;
          activeRenderPools = [cfg.data, poolSource];
          activeRenderQuery = q;
          const matches = searchAndRankPools(activeRenderPools, q).slice(0, maxResults);
          renderList(matches, q, { fetchError: failed });
          if (opts && opts.focusInput) input.focus();
          return matches;
        })
        .catch(() => {
          clearTimeout(loadingTimer);
          if (mySeq !== requestSeq) return null;
          if (input.value.trim() !== q) return null;
          lastFetchError = true;
          const matches = searchAndRankPools(
            [cfg.data, FootyCatalog.getLoadedItems(catalogType)],
            q
          ).slice(0, maxResults);
          renderList(matches, q, { fetchError: true });
          if (opts && opts.focusInput) input.focus();
          return matches;
        });
    }

    // Public method — retry fetching the active or most recent query without clearing input
    this.retryLastQuery = (opts) => {
      clearTimeout(debounceTimer);
      const q = (input.value || '').trim() || lastQuery;
      if (!q) return Promise.resolve([]);
      return runQuery(q, opts);
    };

    // Debounce helper
    let debounceTimer = null;
    input.addEventListener('input', () => {
      clearTimeout(debounceTimer);
      clearTimeout(loadingTimer);
      selectedItem = null; // typing invalidates a previous selection
      ++requestSeq; // invalidate any in-flight request immediately
      debounceTimer = setTimeout(
        () => {
          runQuery(input.value);
        },
        catalogType ? 20 : 80
      );
    });

    input.addEventListener('keydown', (e) => {
      if (list.classList.contains('hidden')) {
        // No dropdown open — Enter submits directly
        return;
      }
      if (!currentItems.length) {
        if (e.key === 'Escape') {
          e.preventDefault();
          closeList(false);
        }
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        const start = activeIndex < 0 ? 0 : (activeIndex + 1) % currentItems.length;
        activeIndex = findNextSelectableIndex(start, 1);
        highlight(activeIndex);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const start =
          activeIndex < 0
            ? currentItems.length - 1
            : (activeIndex - 1 + currentItems.length) % currentItems.length;
        activeIndex = findNextSelectableIndex(start, -1);
        highlight(activeIndex);
      } else if (e.key === 'Enter') {
        const targetIdx =
          activeIndex >= 0 && !isItemUsed(currentItems[activeIndex])
            ? activeIndex
            : findFirstSelectableIndex();
        e.preventDefault();
        if (e.stopImmediatePropagation) e.stopImmediatePropagation();
        if (targetIdx >= 0) {
          select(currentItems[targetIdx]);
        }
      } else if (e.key === 'Tab') {
        if (!lastFetchError) {
          closeList(false);
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeList(false);
      }
    });

    // Public method — get active highlighted index (-1 if none)
    this.getActiveIndex = () => activeIndex;

    // Public method — select highlighted item, or fall back to top selectable result
    this.selectHighlightedOrTop = () => {
      if (!currentItems.length) return null;
      const targetIdx =
        activeIndex >= 0 && !isItemUsed(currentItems[activeIndex])
          ? activeIndex
          : findFirstSelectableIndex();
      if (targetIdx < 0) return null;
      const item = currentItems[targetIdx];
      select(item);
      return item;
    };

    // Public method — reposition dropdown within the current visual viewport
    this.positionList = positionList;

    // Public method — resolve top matching item for a query string (sync, uses local + cached shards)
    this.getTopMatch = (query) => {
      const q = (query || input.value || '').trim();
      if (!q) return null;
      const pools = catalogType
        ? [
            cfg.data,
            FootyCatalog.getCachedForQuery(catalogType, q) ||
              FootyCatalog.getLoadedItems(catalogType),
          ]
        : [cfg.data];
      const matches = searchAndRankPools(pools, q);
      return matches.length > 0 ? matches[0] : null;
    };

    // Public method — async match resolver for form submission (fetches shard if needed)
    this.resolveMatch = async (query, opts) => {
      const q = (query || input.value || '').trim();
      if (!q) {
        lastFetchError = false;
        return null;
      }
      const exactOnly = Boolean(opts && opts.exactOnly);
      const matchFn = catalogType === 'clubs' ? isClubMatch : isPlayerMatch;

      if (selectedItem && matchFn(selectedItem, q)) {
        lastFetchError = false;
        return selectedItem;
      }

      const local = Array.isArray(cfg.data) ? cfg.data : [];
      const normQ = normalizeStr(q);
      const findExact = (arr) => {
        for (let i = 0; i < arr.length; i++) {
          const it = arr[i];
          if (it && normalizeStr(getItemLabel(it)) === normQ) return it;
        }
        for (let i = 0; i < arr.length; i++) {
          const it = arr[i];
          if (it && matchFn(it, q)) return it;
        }
        return null;
      };

      const localExact = findExact(local);
      if (localExact) {
        lastFetchError = false;
        return localExact;
      }

      let remoteSource = null;
      if (catalogType) {
        const cached = FootyCatalog.getCachedForQuery(catalogType, q);
        if (cached !== null) {
          lastFetchError = false;
          remoteSource = cached;
        } else {
          const res = await FootyCatalog.loadQueryResult(catalogType, q);
          const failed = !(res && res.ok);
          lastFetchError = failed;
          remoteSource = failed ? FootyCatalog.getLoadedItems(catalogType) : res.items;
        }
        if (Array.isArray(remoteSource) && remoteSource.length > 0) {
          const remoteExact = findExact(remoteSource);
          if (remoteExact) return remoteExact;
        }
      } else {
        lastFetchError = false;
      }

      if (exactOnly) return null;
      const ranked = searchAndRankPools(remoteSource ? [local, remoteSource] : [local], q);
      return ranked.length > 0 ? ranked[0] : null;
    };

    // Public method — get current matching items
    this.getCurrentItems = () => currentItems;

    const handleViewportChange = () => {
      if (!list.classList.contains('hidden')) {
        positionList();
      }
    };
    if (
      typeof window !== 'undefined' &&
      window.visualViewport &&
      typeof window.visualViewport.addEventListener === 'function'
    ) {
      window.visualViewport.addEventListener('resize', handleViewportChange);
      window.visualViewport.addEventListener('scroll', handleViewportChange);
    } else if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('resize', handleViewportChange);
    }

    document.addEventListener('click', (e) => {
      const insideInput = typeof input.contains === 'function' && input.contains(e.target);
      const insideList = typeof list.contains === 'function' && list.contains(e.target);
      if (!insideInput && !insideList) {
        closeList(false);
      }
    });
  }

  // ────────────────────────────────────────────────────────
  // 1.5. FootyAnnouncer — Centralized ARIA Live-Region Utility (WCAG 2.2 4.1.3)
  // ────────────────────────────────────────────────────────
  const FootyAnnouncer = (function () {
    const POLITE_ID = 'fa-live-polite';
    const ASSERTIVE_ID = 'fa-live-assertive';
    const FLUSH_DELAY_MS = 30;
    const pendingTimers = { polite: null, assertive: null };
    const pendingQueue = { polite: [], assertive: [] };

    function canAccessDom() {
      return (
        typeof document !== 'undefined' &&
        document &&
        typeof document.getElementById === 'function' &&
        typeof document.createElement === 'function' &&
        document.body &&
        typeof document.body.appendChild === 'function'
      );
    }

    function ensureRegion(id, role, politeness) {
      if (!canAccessDom()) return null;
      let el = document.getElementById(id);
      if (!el) {
        el = document.createElement('div');
        el.id = id;
        el.className = 'fa-sr-only';
        if (typeof el.setAttribute === 'function') {
          el.setAttribute('role', role);
          el.setAttribute('aria-live', politeness);
          el.setAttribute('aria-atomic', 'true');
        }
        document.body.appendChild(el);
      } else if (typeof el.setAttribute === 'function') {
        el.setAttribute('role', role);
        el.setAttribute('aria-live', politeness);
        el.setAttribute('aria-atomic', 'true');
        if (el.classList && typeof el.classList.add === 'function') {
          el.classList.add('fa-sr-only');
        }
      }
      return el;
    }

    function init() {
      if (!canAccessDom()) return { polite: null, assertive: null };
      const polite = ensureRegion(POLITE_ID, 'status', 'polite');
      const assertive = ensureRegion(ASSERTIVE_ID, 'alert', 'assertive');
      return { polite, assertive };
    }

    function stripEmojis(message) {
      const raw = String(message == null ? '' : message).trim();
      if (!raw) return '';
      // Strip decorative emojis, pictographs, dingbats, variation selectors, and ZWJ while preserving EN/ES text
      const cleaned = raw
        // eslint-disable-next-line no-misleading-character-class
        .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{200D}\u{20E3}]/gu, '')
        .replace(/\s+/g, ' ')
        .trim();
      return cleaned || raw;
    }

    function joinMessages(messages) {
      return messages
        .map((m) => String(m || '').trim())
        .filter(Boolean)
        .reduce((acc, part) => {
          if (!acc) return part;
          return /[.!?]$/.test(acc) ? `${acc} ${part}` : `${acc}. ${part}`;
        }, '');
    }

    function announce(message, politeness = 'polite') {
      const cleanText = stripEmojis(message);
      if (!cleanText) return '';

      const level = politeness === 'assertive' ? 'assertive' : 'polite';
      const regions = init();
      const region = level === 'assertive' ? regions.assertive : regions.polite;
      if (!region) return cleanText;

      if (!pendingQueue[level].includes(cleanText)) {
        pendingQueue[level].push(cleanText);
      }

      if (pendingTimers[level]) {
        clearTimeout(pendingTimers[level]);
        pendingTimers[level] = null;
      }

      // Clear synchronously so repeated identical messages across actions still trigger AT speech
      region.textContent = '';

      pendingTimers[level] = setTimeout(() => {
        pendingTimers[level] = null;
        const combined = joinMessages(pendingQueue[level]);
        pendingQueue[level] = [];
        if (combined) {
          region.textContent = combined;
        }
      }, FLUSH_DELAY_MS);

      return cleanText;
    }

    function formatDetails(details) {
      if (Array.isArray(details)) {
        return details
          .map((part) => stripEmojis(part))
          .filter(Boolean)
          .join(', ');
      }
      return stripEmojis(details);
    }

    function announceHint(details, opts = {}) {
      const cleanDetails = formatDetails(details);
      if (!cleanDetails) return '';

      const isEs = isSpanishLocale();
      const message =
        typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function'
          ? FootyI18n.t('a11y_hint_revealed', { details: cleanDetails })
          : isEs
            ? `Pista revelada: ${cleanDetails}`
            : `Hint revealed: ${cleanDetails}`;
      const politeness = (opts && opts.politeness) || 'polite';
      return announce(message, politeness);
    }

    function announceReveal(details, opts = {}) {
      const cleanDetails = formatDetails(details);
      if (!cleanDetails) return '';

      const isEs = isSpanishLocale();
      const isStep = Boolean(opts && opts.type === 'step');
      const key = isStep ? 'a11y_step_revealed' : 'a11y_player_revealed';
      const fallback = isStep
        ? isEs
          ? `Paso revelado: ${cleanDetails}`
          : `Step revealed: ${cleanDetails}`
        : isEs
          ? `Jugador revelado: ${cleanDetails}`
          : `Player revealed: ${cleanDetails}`;
      const message =
        typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function'
          ? FootyI18n.t(key, { name: cleanDetails, details: cleanDetails })
          : fallback;
      const politeness = (opts && opts.politeness) || 'polite';
      return announce(message, politeness);
    }

    function clear() {
      ['polite', 'assertive'].forEach((level) => {
        if (pendingTimers[level]) {
          clearTimeout(pendingTimers[level]);
          pendingTimers[level] = null;
        }
        pendingQueue[level] = [];
      });
      if (!canAccessDom()) return;
      const politeEl = document.getElementById(POLITE_ID);
      const assertiveEl = document.getElementById(ASSERTIVE_ID);
      if (politeEl) politeEl.textContent = '';
      if (assertiveEl) assertiveEl.textContent = '';
    }

    return {
      init,
      announce,
      announceHint,
      announceReveal,
      clear,
      stripEmojis,
      POLITE_ID,
      ASSERTIVE_ID,
    };
  })();

  // ────────────────────────────────────────────────────────
  // 2. FootyLives — Life counter with animation
  // ────────────────────────────────────────────────────────
  /**
   * @param {object} cfg
   * @param {string}   cfg.counterId  — ID of the <span> showing the number
   * @param {string}   cfg.heartId    — ID of the heart icon element (optional)
   * @param {number}   cfg.initial    — Starting lives
   * @param {Function} [cfg.onDead]   — Called when lives reach 0
   * @param {Function} [cfg.onChange] — Called whenever lives change (newVal)
   */
  function FootyLives(cfg, onDeadCb) {
    const options =
      typeof cfg === 'number'
        ? { initial: cfg, counterId: 'lives-counter', heartId: 'fa-heart-icon', onDead: onDeadCb }
        : cfg || {};
    let lives = options.initial !== undefined ? options.initial : 5;
    const counterEl = options.counterId
      ? document.getElementById(options.counterId)
      : document.getElementById('lives-counter');
    const heartEl = options.heartId ? document.getElementById(options.heartId) : null;

    function announceLivesCount(count) {
      const isEs = isSpanishLocale();
      let msg;
      if (count <= 0) {
        msg =
          typeof FootyI18n !== 'undefined' && FootyI18n.t
            ? FootyI18n.t('a11y_lives_none', 'No lives remaining')
            : isEs
              ? 'No quedan vidas'
              : 'No lives remaining';
      } else if (count === 1) {
        msg =
          typeof FootyI18n !== 'undefined' && FootyI18n.t
            ? FootyI18n.t('a11y_lives_remaining_one', '1 life remaining')
            : isEs
              ? 'Queda 1 vida'
              : '1 life remaining';
      } else {
        msg =
          typeof FootyI18n !== 'undefined' && FootyI18n.t
            ? FootyI18n.t('a11y_lives_remaining_many', { count })
            : isEs
              ? `Quedan ${count} vidas`
              : `${count} lives remaining`;
      }
      FootyAnnouncer.announce(msg, 'polite');
    }

    function update(prevLives, updateOpts) {
      if (counterEl) counterEl.textContent = lives;

      // Pulse animation on the heart
      const target = heartEl || counterEl?.closest('[data-fa-heart]');
      if (target) {
        target.classList.remove('fa-heart-pulse');
        // Force reflow to restart animation
        void target.offsetWidth;
        target.classList.add('fa-heart-pulse');
      }

      if (updateOpts && updateOpts.announce && lives !== prevLives) {
        announceLivesCount(lives);
      }

      if (cfg.onChange) cfg.onChange(lives);
      if (lives <= 0 && cfg.onDead) cfg.onDead();
    }

    this.get = () => lives;
    this.set = (n, opts = {}) => {
      const prev = lives;
      lives = n;
      update(prev, { announce: !opts?.silent });
    };
    this.add = (n = 1, reason = 'bonus', opts = {}) => {
      const before = lives;
      lives += n;
      // Skip duplicate FootyLives announcement when toast() announces the bonus life or VAR announces the overrule
      update(before, { announce: false });
      trackEvent('extra_life', {
        lives: lives,
        extraDetails: `before: ${before} | after: ${lives} | added: ${n} | reason: ${reason}`,
      });
      if (!opts?.silent && reason !== 'var' && reason !== 'var_overrule') {
        const isEs =
          (typeof FootyI18n !== 'undefined' && FootyI18n.getLang && FootyI18n.getLang() === 'es') ||
          (typeof document !== 'undefined' && document.documentElement.lang === 'es') ||
          (typeof location !== 'undefined' && location.pathname.includes('/es/'));
        const toastMsg =
          typeof FootyI18n !== 'undefined' && FootyI18n.t
            ? FootyI18n.t('toast_life_added')
            : isEs
              ? '¡+1 Vida! ❤️'
              : '+1 Life! ❤️';
        toast(toastMsg, 'success');
      }
    };
    this.lose = (n = 1) => {
      const prev = lives;
      lives = Math.max(0, lives - n);
      update(prev, { announce: true });
    };
    this.loseLife = this.lose;
    this.isDead = () => lives <= 0;

    // Render initial value
    if (counterEl) counterEl.textContent = lives;
  }

  // Shared Giphy GIF fetcher (proxied via Google Apps Script so no API key is exposed in client code)
  function fetchGiphyGif(query, callback) {
    const cleanQuery = String(query || '')
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 80);
    if (!cleanQuery || !FEEDBACK_WEBHOOK_URL || FEEDBACK_WEBHOOK_URL.includes('XXXX')) {
      return callback(null);
    }

    const url = `${FEEDBACK_WEBHOOK_URL}?action=giphy_search&q=${encodeURIComponent(cleanQuery)}`;

    fetch(url)
      .then((res) => {
        if (!res || !res.ok) {
          throw new Error(`Giphy proxy HTTP ${res ? res.status : 'unknown'}`);
        }
        return res.json();
      })
      .then((data) => {
        const gifUrl = data && typeof data.gifUrl === 'string' ? data.gifUrl.trim() : '';
        if (gifUrl && /^https?:\/\//i.test(gifUrl)) {
          callback(gifUrl);
        } else {
          callback(null);
        }
      })
      .catch((err) => {
        console.warn('Giphy proxy fetch failed:', err);
        callback(null);
      });
  }

  // ────────────────────────────────────────────────────────
  // 2.5. FootyDialog — Shared Accessible Modal Dialog Controller
  // ────────────────────────────────────────────────────────
  function isSpanishLocale() {
    if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.getLang === 'function') {
      if (FootyI18n.getLang() === 'es') return true;
    }
    if (
      typeof document !== 'undefined' &&
      document.documentElement &&
      document.documentElement.lang === 'es'
    ) {
      return true;
    }
    if (
      typeof window !== 'undefined' &&
      window.location &&
      window.location.pathname &&
      window.location.pathname.includes('/es/')
    ) {
      return true;
    }
    return false;
  }

  const FootyDialog = (() => {
    const FOCUSABLE_SELECTOR = [
      'a[href]',
      'area[href]',
      'button:not([disabled])',
      'input:not([disabled]):not([type="hidden"])',
      'select:not([disabled])',
      'textarea:not([disabled])',
      '[tabindex]:not([tabindex="-1"])',
      'details > summary:first-of-type',
    ].join(', ');

    const SKIP_INERT_TAGS = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'TEMPLATE', 'NOSCRIPT']);
    const stack = [];
    const savedSiblingStates = new Map();
    let titleIdCounter = 0;
    let keydownBound = false;

    function supportsInert() {
      return typeof HTMLElement !== 'undefined' && 'inert' in HTMLElement.prototype;
    }

    function isElementVisible(el, boundary) {
      if (!el) return false;
      if (typeof el.hasAttribute === 'function' && el.hasAttribute('hidden')) return false;
      if (el.disabled) return false;

      let cur = el;
      while (cur && cur !== boundary) {
        if (
          cur.classList &&
          typeof cur.classList.contains === 'function' &&
          cur.classList.contains('hidden')
        ) {
          return false;
        }
        if (typeof cur.hasAttribute === 'function' && cur.hasAttribute('hidden')) {
          return false;
        }
        if (typeof cur.getAttribute === 'function' && cur.getAttribute('aria-hidden') === 'true') {
          return false;
        }
        if (cur.style && (cur.style.display === 'none' || cur.style.visibility === 'hidden')) {
          return false;
        }
        if (
          typeof window !== 'undefined' &&
          typeof window.getComputedStyle === 'function' &&
          typeof HTMLElement !== 'undefined' &&
          cur instanceof HTMLElement
        ) {
          const cs = window.getComputedStyle(cur);
          if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) {
            return false;
          }
        }
        cur = cur.parentNode;
      }
      return true;
    }

    function getFocusableElements(container) {
      if (!container || typeof container.querySelectorAll !== 'function') return [];
      const candidates = Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR));
      return candidates.filter((el) => {
        if (!el || el.disabled) return false;
        if (typeof el.getAttribute === 'function' && el.getAttribute('tabindex') === '-1')
          return false;
        return isElementVisible(el, container);
      });
    }

    function focusSafely(el) {
      if (!el || typeof el.focus !== 'function') return false;
      try {
        el.focus({ preventScroll: true });
      } catch (_) {
        try {
          el.focus();
        } catch (_err) {
          return false;
        }
      }
      return true;
    }

    function getBodyRoot(el) {
      if (!el || typeof document === 'undefined' || !document.body) return null;
      let cur = el;
      while (cur && cur.parentNode && cur.parentNode !== document.body) {
        cur = cur.parentNode;
      }
      return cur && cur.parentNode === document.body ? cur : null;
    }

    function applyInertToSibling(sibling) {
      if (!sibling) return;
      if (supportsInert()) {
        sibling.inert = true;
      } else if (typeof sibling.setAttribute === 'function') {
        sibling.setAttribute('aria-hidden', 'true');
      }
    }

    function restoreSiblingState(sibling, state) {
      if (!sibling || !state) return;
      if (supportsInert()) {
        sibling.inert = state.prevInert;
        if (!state.hadInertAttr && typeof sibling.removeAttribute === 'function') {
          sibling.removeAttribute('inert');
        }
      } else if (typeof sibling.setAttribute === 'function') {
        if (state.prevAriaHidden === null || state.prevAriaHidden === undefined) {
          if (typeof sibling.removeAttribute === 'function') {
            sibling.removeAttribute('aria-hidden');
          }
        } else {
          sibling.setAttribute('aria-hidden', state.prevAriaHidden);
        }
      }
    }

    function syncBackgroundInert() {
      if (typeof document === 'undefined' || !document.body) return;
      const bodyChildren = Array.from(document.body.children || []);

      if (stack.length === 0) {
        savedSiblingStates.forEach((state, sibling) => {
          restoreSiblingState(sibling, state);
        });
        savedSiblingStates.clear();
        return;
      }

      const topEntry = stack[stack.length - 1];
      const topRoot = getBodyRoot(topEntry.el);

      bodyChildren.forEach((child) => {
        if (!child) return;
        const tag = (child.tagName || '').toUpperCase();
        if (SKIP_INERT_TAGS.has(tag)) return;
        if (
          child.id === 'fa-toast-container' ||
          (child.classList && child.classList.contains('fa-toast'))
        )
          return;

        if (child === topRoot) {
          if (savedSiblingStates.has(child)) {
            restoreSiblingState(child, savedSiblingStates.get(child));
          }
          return;
        }

        if (!savedSiblingStates.has(child)) {
          savedSiblingStates.set(child, {
            hadInertAttr:
              typeof child.hasAttribute === 'function' ? child.hasAttribute('inert') : false,
            prevInert: Boolean(child.inert),
            prevAriaHidden:
              typeof child.getAttribute === 'function' ? child.getAttribute('aria-hidden') : null,
          });
        }
        applyInertToSibling(child);
      });
    }

    function ensureDialogAria(el, opts) {
      if (!el || typeof el.setAttribute !== 'function') return;
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');

      let labelledBy = opts && opts.labelledBy ? opts.labelledBy : null;
      if (!labelledBy && typeof el.getAttribute === 'function') {
        const existing = el.getAttribute('aria-labelledby');
        if (existing && existing.trim()) {
          labelledBy = existing.trim();
        }
      }

      if (!labelledBy && typeof el.querySelector === 'function') {
        const heading = el.querySelector('h1, h2, h3, h4, h5, h6');
        if (heading) {
          if (!heading.id) {
            const baseId = el.id ? `${el.id}-title` : `fa-dialog-title-${++titleIdCounter}`;
            heading.id = baseId;
          }
          labelledBy = heading.id;
        }
      }

      if (labelledBy) {
        el.setAttribute('aria-labelledby', labelledBy);
      }
    }

    function handleKeydown(e) {
      if (stack.length === 0) return;
      const top = stack[stack.length - 1];
      if (!top || !top.el) return;

      if (e.key === 'Escape') {
        if (top.dismissible === false) {
          return;
        }
        if (typeof e.preventDefault === 'function') e.preventDefault();
        if (typeof top.onRequestClose === 'function') {
          top.onRequestClose();
        } else {
          close(top.el);
        }
        return;
      }

      if (e.key === 'Tab') {
        const focusables = getFocusableElements(top.el);
        if (focusables.length === 0) {
          if (typeof e.preventDefault === 'function') e.preventDefault();
          if (
            typeof top.el.getAttribute === 'function' &&
            top.el.getAttribute('tabindex') === null
          ) {
            top.el.setAttribute('tabindex', '-1');
            top.addedTabIndex = true;
          }
          focusSafely(top.el);
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = typeof document !== 'undefined' ? document.activeElement : null;
        const inside =
          active && typeof top.el.contains === 'function' ? top.el.contains(active) : false;

        if (e.shiftKey) {
          if (active === first || !inside) {
            if (typeof e.preventDefault === 'function') e.preventDefault();
            focusSafely(last);
          }
        } else {
          if (active === last || !inside) {
            if (typeof e.preventDefault === 'function') e.preventDefault();
            focusSafely(first);
          }
        }
      }
    }

    function ensureKeydownBound() {
      if (
        keydownBound ||
        typeof document === 'undefined' ||
        typeof document.addEventListener !== 'function'
      )
        return;
      document.addEventListener('keydown', handleKeydown);
      keydownBound = true;
    }

    function resolveInitialFocus(el, initialFocus) {
      if (!initialFocus) return null;
      if (typeof initialFocus === 'function') {
        return initialFocus(el);
      }
      if (typeof initialFocus === 'string' && typeof el.querySelector === 'function') {
        return el.querySelector(initialFocus);
      }
      if (typeof initialFocus === 'object' && typeof initialFocus.focus === 'function') {
        return initialFocus;
      }
      return null;
    }

    function open(el, opts = {}) {
      if (!el) return null;
      ensureKeydownBound();
      ensureDialogAria(el, opts);

      const existingIdx = stack.findIndex((item) => item.el === el);
      let entry;
      if (existingIdx !== -1) {
        entry = stack.splice(existingIdx, 1)[0];
        if (opts.dismissible !== undefined) entry.dismissible = opts.dismissible;
        if (opts.onRequestClose !== undefined) entry.onRequestClose = opts.onRequestClose;
        if (opts.onClose !== undefined) entry.onClose = opts.onClose;
      } else {
        const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
        entry = {
          el,
          triggerEl: opts.triggerEl || activeEl || null,
          dismissible: opts.dismissible !== false,
          onRequestClose: typeof opts.onRequestClose === 'function' ? opts.onRequestClose : null,
          onClose: typeof opts.onClose === 'function' ? opts.onClose : null,
          addedTabIndex: false,
        };
      }

      stack.push(entry);
      syncBackgroundInert();

      let target = resolveInitialFocus(el, opts.initialFocus);
      if (target && !isElementVisible(target, el)) {
        target = null;
      }
      if (!target) {
        const focusables = getFocusableElements(el);
        if (focusables.length > 0) {
          target = focusables[0];
        }
      }
      if (target) {
        focusSafely(target);
      } else {
        if (typeof el.getAttribute === 'function' && el.getAttribute('tabindex') === null) {
          el.setAttribute('tabindex', '-1');
          entry.addedTabIndex = true;
        }
        focusSafely(el);
      }

      return entry;
    }

    function close(el) {
      if (stack.length === 0) return false;
      const idx = el ? stack.findIndex((item) => item.el === el) : stack.length - 1;
      if (idx === -1) return false;

      const [entry] = stack.splice(idx, 1);

      if (entry.addedTabIndex && entry.el && typeof entry.el.removeAttribute === 'function') {
        entry.el.removeAttribute('tabindex');
      }

      // Restore background inert/aria-hidden BEFORE restoring focus
      syncBackgroundInert();

      const trigger = entry.triggerEl;
      if (trigger && trigger !== (typeof document !== 'undefined' ? document.body : null)) {
        const connected = trigger.isConnected !== false;
        if (connected && !trigger.disabled && typeof trigger.focus === 'function') {
          focusSafely(trigger);
        }
      }

      if (typeof entry.onClose === 'function') {
        entry.onClose();
      }

      return true;
    }

    function setDismissible(el, dismissible) {
      const entry = stack.find((item) => item.el === el);
      if (entry) {
        entry.dismissible = Boolean(dismissible);
      }
    }

    function isOpen(el) {
      if (!el) return stack.length > 0;
      return stack.some((item) => item.el === el);
    }

    function getStack() {
      return stack.slice();
    }

    return {
      open,
      close,
      setDismissible,
      isOpen,
      getStack,
      getFocusableElements,
      focusSafely,
      isElementVisible,
    };
  })();

  // ────────────────────────────────────────────────────────
  // 2b. Shared Focus Handoff Helpers (WCAG 2.2 SC 2.4.3)
  // ────────────────────────────────────────────────────────
  function isElementFocusableTarget(el) {
    if (!el || typeof el.focus !== 'function') return false;
    if (el.isConnected === false) return false;
    if (el.disabled) return false;
    const boundary = typeof document !== 'undefined' && document.body ? document.body : null;
    return FootyDialog.isElementVisible(el, boundary);
  }

  function resolveFocusElement(candidate) {
    if (!candidate) return null;
    if (typeof candidate === 'string') {
      if (typeof document === 'undefined' || typeof document.querySelector !== 'function')
        return null;
      try {
        return document.querySelector(candidate);
      } catch (_) {
        return null;
      }
    }
    return candidate;
  }

  function queryContainerFocusables(container, itemSelector) {
    if (!container) return [];
    if (itemSelector && typeof container.querySelectorAll === 'function') {
      let matches;
      try {
        matches = Array.from(container.querySelectorAll(itemSelector));
      } catch (_) {
        matches = [];
      }
      return matches.filter((el) => {
        if (!el || el.disabled || el.isConnected === false) return false;
        if (typeof el.getAttribute === 'function' && el.getAttribute('tabindex') === '-1')
          return false;
        return FootyDialog.isElementVisible(el, container);
      });
    }
    return FootyDialog.getFocusableElements(container);
  }

  /**
   * Safely moves keyboard focus to the first connected, visible, focusable candidate
   * without triggering viewport scroll jumps (uses FootyDialog.focusSafely).
   *
   * @param {Element|string|Array<Element|string>|null} target
   * @param {string|Array<Element|string>} [fallbackSelectors=['#guess-input']]
   * @returns {Element|null} The element that received focus, or null if none succeeded.
   */
  function moveFocusSafely(target, fallbackSelectors) {
    const candidates = [];
    if (Array.isArray(target)) {
      candidates.push(...target);
    } else if (target) {
      candidates.push(target);
    }

    const fallbacks =
      fallbackSelectors === undefined
        ? ['#guess-input']
        : Array.isArray(fallbackSelectors)
          ? fallbackSelectors
          : fallbackSelectors
            ? [fallbackSelectors]
            : [];
    candidates.push(...fallbacks);

    for (let i = 0; i < candidates.length; i++) {
      const el = resolveFocusElement(candidates[i]);
      if (el && isElementFocusableTarget(el)) {
        if (FootyDialog.focusSafely(el)) {
          return el;
        }
      }
    }
    return null;
  }

  /**
   * Runs a DOM mutation (hiding, disabling, or replacing controls via innerHTML) while
   * preserving logical keyboard focus order when the activated trigger or container held focus.
   *
   * @param {Element|string|null} triggerEl
   * @param {Function} mutationFn
   * @param {object} [options]
   * @param {Element|string} [options.container]
   * @param {string} [options.itemSelector]
   * @param {Element|string|Function} [options.preferredTarget]
   * @param {string|Array<Element|string>} [options.fallbackSelectors=['#guess-input']]
   * @param {boolean} [options.force=false]
   * @returns {*} The return value of mutationFn.
   */
  function preserveFocusOnRemoval(triggerEl, mutationFn, options) {
    if (typeof mutationFn !== 'function') return undefined;
    const opts = options || {};
    const doc = typeof document !== 'undefined' ? document : null;
    const resolvedTrigger = resolveFocusElement(triggerEl);
    const resolvedContainer = resolveFocusElement(opts.container);
    const activeBefore = doc ? doc.activeElement : null;

    const triggerHeldFocus = Boolean(
      resolvedTrigger &&
      activeBefore &&
      (activeBefore === resolvedTrigger ||
        (typeof resolvedTrigger.contains === 'function' && resolvedTrigger.contains(activeBefore)))
    );
    const containerHeldFocus = Boolean(
      resolvedContainer &&
      activeBefore &&
      activeBefore !== doc.body &&
      activeBefore !== doc.documentElement &&
      typeof resolvedContainer.contains === 'function' &&
      resolvedContainer.contains(activeBefore)
    );
    const hadFocus = Boolean(opts.force) || triggerHeldFocus || containerHeldFocus;

    if (!hadFocus) {
      return mutationFn();
    }

    let prevIndex = -1;
    let nextSiblingEl = null;
    let prevSiblingEl = null;

    if (resolvedContainer) {
      const preList = queryContainerFocusables(resolvedContainer, opts.itemSelector);
      const needle = resolvedTrigger || activeBefore;
      prevIndex = preList.indexOf(needle);
      if (prevIndex === -1 && activeBefore && activeBefore !== needle) {
        prevIndex = preList.indexOf(activeBefore);
      }
      if (prevIndex === -1 && needle) {
        prevIndex = preList.findIndex(
          (item) => typeof item.contains === 'function' && item.contains(needle)
        );
      }
      if (prevIndex >= 0) {
        nextSiblingEl = preList[prevIndex + 1] || null;
        prevSiblingEl = preList[prevIndex - 1] || null;
      }
    }

    const result = mutationFn();

    // Do not steal focus if mutation opened a modal dialog
    if (FootyDialog.isOpen()) {
      return result;
    }

    // If focus already moved intentionally to another connected, visible focusable control, keep it
    const activeAfter = doc ? doc.activeElement : null;
    if (
      activeAfter &&
      activeAfter !== doc.body &&
      activeAfter !== doc.documentElement &&
      activeAfter !== resolvedTrigger &&
      activeAfter !== activeBefore &&
      isElementFocusableTarget(activeAfter)
    ) {
      return result;
    }

    // Priority 1: Explicit preferredTarget
    if (opts.preferredTarget) {
      const preferred =
        typeof opts.preferredTarget === 'function' ? opts.preferredTarget() : opts.preferredTarget;
      if (preferred && moveFocusSafely(preferred, [])) {
        return result;
      }
    }

    // Priority 2: Next (or previous if last) focusable control in DOM order within container
    const postContainer = resolveFocusElement(opts.container) || resolvedContainer;
    if (postContainer) {
      if (
        nextSiblingEl &&
        nextSiblingEl !== resolvedTrigger &&
        isElementFocusableTarget(nextSiblingEl)
      ) {
        if (moveFocusSafely(nextSiblingEl, [])) {
          return result;
        }
      }

      const postList = queryContainerFocusables(postContainer, opts.itemSelector);
      if (postList.length > 0) {
        const targetIdx = prevIndex >= 0 ? Math.min(prevIndex, postList.length - 1) : 0;
        if (moveFocusSafely(postList[targetIdx], [])) {
          return result;
        }
      }

      if (
        prevSiblingEl &&
        prevSiblingEl !== resolvedTrigger &&
        isElementFocusableTarget(prevSiblingEl)
      ) {
        if (moveFocusSafely(prevSiblingEl, [])) {
          return result;
        }
      }
    }

    // Priority 3: Fallback selectors (defaults to '#guess-input')
    const fallbacks =
      opts.fallbackSelectors !== undefined ? opts.fallbackSelectors : ['#guess-input'];
    moveFocusSafely(null, fallbacks);

    return result;
  }

  // ────────────────────────────────────────────────────────
  // 3. FootyModal — End-game modal (success / failure)
  // ────────────────────────────────────────────────────────
  /**
   * @param {object} cfg
   * @param {string}   cfg.modalId        — Wrapper div ID (default "result-modal")
   * @param {string}   cfg.iconId         — material icon element ID
   * @param {string}   cfg.titleId        — h3 element ID
   * @param {string}   cfg.messageId      — p element ID
   * @param {string}   cfg.scoreId        — score span ID
   * @param {string}   cfg.streakId       — streak span ID
   * @param {string}   [cfg.extraInfoId]  — optional extra element (e.g. player name)
   * @param {string}   [cfg.backInTimeContainerId] — container for back-in-time links
   * @param {Function} [cfg.onSecondaryClose] — optional callback invoked after hide() when #modal-close-btn2 is clicked
   * @param {boolean}  [cfg.closeOnBackdrop]  — optional flag to hide modal when clicking the backdrop element
   */
  function FootyModal(cfg) {
    const modal = document.getElementById(cfg.modalId || 'result-modal');
    let hasTrackedGameEnd = false;
    let stopDailyCountdown = null;

    function clearDailyCountdown() {
      if (typeof stopDailyCountdown === 'function') {
        try {
          stopDailyCountdown();
        } catch (_) {}
        stopDailyCountdown = null;
      }
    }

    function isElementVisible(el) {
      if (!el) return false;
      let cur = el;
      while (cur && cur.nodeType !== 9) {
        if (cur.classList && cur.classList.contains('hidden')) return false;
        if (cur.style && cur.style.display === 'none') return false;
        if (typeof cur.hasAttribute === 'function' && cur.hasAttribute('hidden')) return false;
        if (
          typeof window !== 'undefined' &&
          typeof window.getComputedStyle === 'function' &&
          cur.nodeType === 1
        ) {
          try {
            const cs = window.getComputedStyle(cur);
            if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false;
          } catch (_) {}
        }
        cur = cur.parentElement || cur.parentNode;
      }
      return true;
    }

    function hidePostGameControls() {
      ['give-up-btn', 'add-life-btn'].forEach((id) => {
        const btn = document.getElementById(id);
        if (!btn) return;
        if (btn.classList && typeof btn.classList.add === 'function') {
          btn.classList.add('hidden');
        }
        if (btn.style) {
          btn.style.display = 'none';
        }
      });
    }

    function hasVisibleTemplateReopenButton() {
      const templateBtn = document.getElementById('reopen-modal-btn');
      if (!templateBtn) return false;
      return isElementVisible(templateBtn);
    }

    const self = this;

    function ensurePostGameBar() {
      const existingBar = document.getElementById('fa-post-game-bar');
      if (hasVisibleTemplateReopenButton()) {
        if (existingBar && typeof existingBar.remove === 'function') {
          existingBar.remove();
        }
        return;
      }

      const livesBar = document.getElementById('fa-lives-bar');
      if (
        !livesBar ||
        !livesBar.parentNode ||
        typeof livesBar.parentNode.insertBefore !== 'function'
      ) {
        return;
      }

      const isEs = isSpanishLocale();
      const statusText =
        typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function'
          ? FootyI18n.t('post_game_completed')
          : isEs
            ? 'Juego Completado'
            : 'Game Completed';
      const reopenText =
        typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function'
          ? FootyI18n.t('view_results_share')
          : isEs
            ? 'Ver Resultados y Compartir'
            : 'View Results & Share';

      let bar = existingBar;
      if (!bar) {
        bar = document.createElement('div');
        bar.id = 'fa-post-game-bar';
        bar.setAttribute('role', 'region');
        bar.setAttribute('aria-label', statusText);
        livesBar.parentNode.insertBefore(bar, livesBar.nextSibling || null);
      } else {
        bar.classList?.remove('hidden');
        if (bar.style && bar.style.display === 'none') {
          bar.style.display = '';
        }
        bar.setAttribute('aria-label', statusText);
      }

      bar.innerHTML = `
                <div class="fa-post-game-status-wrap">
                    <span class="material-symbols-outlined fa-post-game-icon" aria-hidden="true">check_circle</span>
                    <span class="fa-post-game-status">${statusText}</span>
                </div>
                <button id="fa-reopen-modal-btn" type="button">
                    <span class="material-symbols-outlined fa-post-game-btn-icon" aria-hidden="true">leaderboard</span>
                    <span>${reopenText}</span>
                </button>
            `;

      const reopenBtn =
        document.getElementById('fa-reopen-modal-btn') ||
        (typeof bar.querySelector === 'function'
          ? bar.querySelector('#fa-reopen-modal-btn')
          : null);
      if (reopenBtn) {
        reopenBtn.onclick = () => {
          const reopenOpts = Object.assign({}, lastEndGameOpts || {}, { isRestore: true });
          self.show(reopenOpts);
        };
      }
    }

    function ensureModalCloseLabel() {
      if (!modal || typeof modal.querySelector !== 'function') return;
      const closeBtn = modal.querySelector('#modal-close-btn');
      if (!closeBtn || typeof closeBtn.setAttribute !== 'function') return;
      const isEs = isSpanishLocale();
      const localizedLabel = isEs ? 'Cerrar ventana' : 'Close modal';
      const currentLabel =
        typeof closeBtn.getAttribute === 'function' ? closeBtn.getAttribute('aria-label') : null;
      if (!currentLabel || (isEs && currentLabel === 'Close modal')) {
        closeBtn.setAttribute('aria-label', localizedLabel);
      }
    }

    this.resetTracking = () => {
      hasTrackedGameEnd = false;
    };

    this.hide = () => {
      clearDailyCountdown();
      modal?.classList.add('hidden');
      if (modal) {
        FootyDialog.close(modal);
      }
    };

    ensureModalCloseLabel();

    if (modal && !modal._faDialogCloseBound && typeof modal.querySelector === 'function') {
      modal._faDialogCloseBound = true;
      ['#modal-close-btn', '#modal-close-btn2'].forEach((sel) => {
        const btn = modal.querySelector(sel);
        if (btn && typeof btn.addEventListener === 'function') {
          btn.addEventListener('click', () => {
            if (FootyDialog.isOpen(modal)) {
              this.hide();
              if (sel === '#modal-close-btn2' && typeof cfg.onSecondaryClose === 'function') {
                cfg.onSecondaryClose();
              }
            }
          });
        }
      });
      if (cfg.closeOnBackdrop && typeof modal.addEventListener === 'function') {
        modal.addEventListener('click', (e) => {
          if (e.target === modal && FootyDialog.isOpen(modal)) {
            this.hide();
          }
        });
      }
    }

    function buildGiphyQuery(opts) {
      const isPartial = opts.outcome === 'partial' || opts.isPartial;
      if (isPartial) {
        if (opts.partialQuery) return opts.partialQuery;
        if (opts.query) return opts.query;
        const targetName = (opts.targetName || '').trim();
        const playerName = (opts.playerName || opts.extraText || '').trim();
        const name = playerName || targetName;
        if (name) {
          return `${name} football respect`;
        }
        return 'football applause';
      }

      if (!opts.won) {
        return 'soccer fail';
      }

      if (opts.query) return opts.query;

      const targetName = (opts.targetName || '').trim();
      const playerName = (opts.playerName || opts.extraText || '').trim();
      const type = opts.targetType || opts.mode || '';

      // Common national teams list for automatic national team query detection
      const NATIONAL_TEAMS = [
        'Italy',
        'Brazil',
        'France',
        'Spain',
        'Argentina',
        'Germany',
        'England',
        'Portugal',
        'Netherlands',
        'Belgium',
        'Croatia',
        'Uruguay',
        'Colombia',
        'Senegal',
        'Japan',
        'Morocco',
        'Nigeria',
        'Cameroon',
        'Ivory Coast',
        'Mexico',
        'USA',
        'United States',
        'Wales',
        'Scotland',
        'Poland',
        'Denmark',
        'Sweden',
        'Switzerland',
        'Austria',
        'Norway',
        'Algeria',
        'Egypt',
        'Ghana',
      ];

      const isNationalTeam =
        type === 'nationality' ||
        type === 'national_team' ||
        (targetName &&
          NATIONAL_TEAMS.some((team) => team.toLowerCase() === targetName.toLowerCase()));

      if (isNationalTeam) {
        return `${targetName} football team`;
      }

      // If a player name (like the #1 player in a league or grid) is provided, use it
      if (playerName) {
        return playerName;
      }

      if (targetName) {
        return targetName;
      }

      return 'soccer celebration';
    }

    this.show = (opts) => {
      opts = opts || {};
      const outcome = opts.outcome || (opts.won ? 'win' : opts.isPartial ? 'partial' : 'loss');
      const isWin = outcome === 'win';
      const isPartial = outcome === 'partial';

      // Track game completion only when the game actively ends (not on page restore or modal re-open)
      const isRestore = Boolean(opts.isRestore || opts.restore || opts.track === false);
      if (isRestore) {
        hasTrackedGameEnd = true;
        hasRestoredCompletedPuzzle = true;
        detachGameStartListeners();
      }
      if (!isRestore && !hasTrackedGameEnd) {
        hasTrackedGameEnd = true;
        let storageStats = null;
        try {
          const activeGameId = opts.gameId || getActiveGameMetadata().gameId;
          if (activeGameId && activeGameId !== 'lobby') {
            storageStats = new FootyStorage(activeGameId).getStats();
          }
        } catch (_) {}
        const streakValue =
          opts.streak !== undefined && opts.streak !== null && opts.streak !== ''
            ? Number(opts.streak)
            : storageStats && typeof storageStats.streak === 'number'
              ? storageStats.streak
              : 0;
        const isReturningPlayer = Boolean(storageStats && Number(storageStats.played) > 1);
        trackEvent('game_end', {
          won: opts.won,
          outcome: outcome,
          score: opts.score,
          maxScore: opts.maxScore,
          streak: streakValue,
          is_returning_player: isReturningPlayer,
          extraDetails: opts.title,
        });
      }

      // opts: { won, outcome, isPartial, score, maxScore, streak, extraText, shareText, backInTimeLinks, playerName, targetName, targetType }
      const iconEl = document.getElementById(cfg.iconId || 'modal-icon');
      const titleEl = document.getElementById(cfg.titleId || 'modal-title');
      const msgEl = document.getElementById(cfg.messageId || 'modal-message');
      const scoreEl =
        cfg.scoreId !== undefined && cfg.scoreId !== null
          ? cfg.scoreId
            ? document.getElementById(cfg.scoreId)
            : null
          : document.getElementById('modal-score');
      const streakEl = document.getElementById(cfg.streakId || 'modal-streak');
      const modalCard = modal
        ? modal.querySelector('.fa-modal-card') || modal.firstElementChild
        : null;

      if (modalCard) {
        if (isPartial) {
          modalCard.classList.add('is-partial');
        } else {
          modalCard.classList.remove('is-partial');
        }
      }

      if (iconEl) {
        iconEl.setAttribute('aria-hidden', 'true');
        if (isWin) {
          iconEl.textContent = 'emoji_events';
          iconEl.className = 'material-symbols-outlined text-6xl text-accent';
        } else if (isPartial) {
          iconEl.textContent = 'military_tech';
          iconEl.className = 'material-symbols-outlined text-6xl text-amber-400';
        } else {
          iconEl.textContent = 'dangerous';
          iconEl.className = 'material-symbols-outlined text-6xl text-error';
        }
      }
      const defaultTitle = isWin
        ? typeof FootyI18n !== 'undefined'
          ? FootyI18n.t('outcome_win_title')
          : 'COMPLETED!'
        : isPartial
          ? typeof FootyI18n !== 'undefined'
            ? FootyI18n.t('outcome_partial_title')
            : 'GRITTY FINISH!'
          : typeof FootyI18n !== 'undefined'
            ? FootyI18n.t('outcome_loss_title')
            : 'GAME OVER';
      const resolvedTitle = opts.title || defaultTitle;
      const defaultMsg = isWin
        ? ''
        : isPartial
          ? typeof FootyI18n !== 'undefined'
            ? FootyI18n.t('outcome_partial_default_msg', {
                score: opts.score,
                maxScore: opts.maxScore,
              })
            : `You reached the final whistle! Score: ${opts.score}/${opts.maxScore}. Not a clean sheet, but a resilient shift.`
          : typeof FootyI18n !== 'undefined'
            ? FootyI18n.t('outcome_loss_default_msg')
            : '';
      const resolvedMsg = opts.message || defaultMsg;

      if (titleEl) {
        titleEl.textContent = resolvedTitle;
        titleEl.className = `font-headline text-3xl sm:text-4xl uppercase italic tracking-wide ${isWin ? 'text-accent' : isPartial ? 'text-amber-400' : 'text-error'}`;
      }
      if (msgEl) {
        msgEl.textContent = resolvedMsg;
      }
      if (scoreEl) {
        scoreEl.textContent = `${opts.score}/${opts.maxScore}`;
        if (isPartial) {
          scoreEl.className = 'font-headline text-2xl sm:text-3xl text-amber-400';
        } else if (isWin) {
          scoreEl.className = 'font-headline text-2xl sm:text-3xl text-correct';
        } else {
          scoreEl.className = 'font-headline text-2xl sm:text-3xl text-on-surface-variant';
        }
      }
      if (streakEl) streakEl.textContent = opts.streak;

      if (cfg.extraInfoId && opts.extraText) {
        const el = document.getElementById(cfg.extraInfoId);
        if (el) el.textContent = opts.extraText;
      }

      // Giphy GIF integration
      let gifContainer = document.getElementById(cfg.gifContainerId || 'modal-gif-container');
      let gifEl = document.getElementById(cfg.gifId || 'modal-gif');

      if (!gifContainer && modal) {
        if (modalCard) {
          gifContainer = document.createElement('div');
          gifContainer.id = cfg.gifContainerId || 'modal-gif-container';
          gifContainer.className =
            'w-full max-h-48 sm:max-h-56 rounded-2xl overflow-hidden bg-black/60 border border-white/10 flex items-center justify-center relative my-2 sm:my-3 hidden';
          gifEl = document.createElement('img');
          gifEl.id = cfg.gifId || 'modal-gif';
          gifEl.className =
            'max-w-full max-h-48 sm:max-h-56 w-auto h-auto object-contain rounded-xl';
          gifContainer.appendChild(gifEl);

          const msgElParent = msgEl?.parentElement || titleEl?.parentElement;
          if (msgElParent && msgElParent.nextSibling) {
            modalCard.insertBefore(gifContainer, msgElParent.nextSibling);
          } else {
            modalCard.appendChild(gifContainer);
          }
        }
      }

      if (gifContainer && gifEl) {
        gifContainer.classList.add('hidden');
        gifEl.src = '';
        // Ensure responsive non-crop classes if HTML already had fixed object-cover
        gifContainer.classList.remove('max-h-36');
        gifContainer.classList.add('max-h-48', 'sm:max-h-56');
        gifEl.classList.remove('object-cover', 'h-36', 'sm:h-44');
        gifEl.classList.add(
          'object-contain',
          'w-auto',
          'h-auto',
          'mx-auto',
          'max-h-48',
          'sm:max-h-56'
        );

        const query = buildGiphyQuery(opts);

        fetchGiphyGif(query, (gifUrl) => {
          if (gifUrl) {
            gifEl.src = gifUrl;
            gifContainer.classList.remove('hidden');
          } else if (isPartial && query !== 'football applause') {
            fetchGiphyGif('football applause', (fallbackUrl) => {
              if (fallbackUrl) {
                gifEl.src = fallbackUrl;
                gifContainer.classList.remove('hidden');
              }
            });
          } else if (opts.won && query !== 'soccer celebration') {
            // Fallback search if specific GIF not found
            fetchGiphyGif('soccer celebration', (fallbackUrl) => {
              if (fallbackUrl) {
                gifEl.src = fallbackUrl;
                gifContainer.classList.remove('hidden');
              }
            });
          }
        });
      }

      // Results Emoji Preview Container
      let emojiPreviewEl = document.getElementById('modal-emoji-preview');
      const emojiGrid =
        opts.customEmojiGrid || buildEmojiGrid(opts.score, opts.maxScore, opts.won, isPartial);
      const bitWrapper = document.getElementById('bit-wrapper');

      // Reset any prior manual copy box when opening modal fresh
      const existingManualCopyBox = document.getElementById('fa-manual-copy-box');
      if (existingManualCopyBox && existingManualCopyBox.classList) {
        existingManualCopyBox.classList.add('hidden');
      }

      if (!emojiPreviewEl && modal) {
        emojiPreviewEl = document.createElement('div');
        emojiPreviewEl.id = 'modal-emoji-preview';
        emojiPreviewEl.className =
          'w-full py-2.5 px-3 bg-black/40 border border-white/10 rounded-xl my-2 text-center font-mono text-sm sm:text-base tracking-widest leading-normal text-white select-all cursor-pointer hover:border-accent/40 transition-all';

        if (bitWrapper && bitWrapper.parentElement === modalCard) {
          modalCard.insertBefore(emojiPreviewEl, bitWrapper);
        } else {
          const actionGroup =
            modal.querySelector('#modal-share-btn')?.parentElement ||
            modal.querySelector('.flex.gap-3.pt-1');
          if (actionGroup) {
            modalCard.insertBefore(emojiPreviewEl, actionGroup);
          } else {
            modalCard.appendChild(emojiPreviewEl);
          }
        }
      }

      if (emojiPreviewEl) {
        const isEs = typeof FootyI18n !== 'undefined' && FootyI18n.getLang() === 'es';
        const resolvedPuzzleNum =
          typeof opts.puzzleNum === 'number' && opts.puzzleNum > 0
            ? opts.puzzleNum
            : getActiveGameMetadata().puzzleNum;
        let cardLabel = isEs ? 'Tu Tarjeta para Compartir' : 'Your Share Card';
        if (resolvedPuzzleNum > 0) {
          if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function') {
            const localizedPermalink = FootyI18n.t('share_card_permalink', {
              num: resolvedPuzzleNum,
            });
            cardLabel =
              localizedPermalink && localizedPermalink !== 'share_card_permalink'
                ? localizedPermalink
                : isEs
                  ? `TU TARJETA · #${resolvedPuzzleNum} ENLACE`
                  : `YOUR SHARE CARD · #${resolvedPuzzleNum} PERMALINK`;
          } else {
            cardLabel = isEs
              ? `TU TARJETA · #${resolvedPuzzleNum} ENLACE`
              : `YOUR SHARE CARD · #${resolvedPuzzleNum} PERMALINK`;
          }
        }
        const cardTitle = isEs ? 'Clic para compartir resultado' : 'Click to share result';
        const linkGlyph =
          resolvedPuzzleNum > 0
            ? ' <span class="material-symbols-outlined align-middle opacity-75" style="font-size:13px" aria-hidden="true">link</span>'
            : '';
        emojiPreviewEl.innerHTML = `
                    <div class="text-[10px] uppercase font-mono tracking-widest text-on-surface-variant mb-1 flex items-center justify-center gap-1"><span>${cardLabel}</span>${linkGlyph}</div>
                    <div class="whitespace-pre-line font-medium">${emojiGrid}</div>
                `;
        emojiPreviewEl.title = cardTitle;
        emojiPreviewEl.onclick = () => share(opts);
      }

      // Share Action Row: SHARE | COPY | WHATSAPP positioned directly below #modal-emoji-preview and above #bit-wrapper
      const shareBtn = document.getElementById('modal-share-btn');
      let copyBtn = document.getElementById('modal-copy-btn');
      let waBtn = document.getElementById('modal-whatsapp-btn');
      const shareActionRow = shareBtn && shareBtn.parentElement;

      if (shareActionRow) {
        const isEs = isSpanishLocale();
        const shareLabel =
          typeof FootyI18n !== 'undefined' && FootyI18n.t
            ? FootyI18n.t('share', {}, isEs ? 'es' : 'en').toUpperCase()
            : isEs
              ? 'COMPARTIR'
              : 'SHARE';
        const copyLabel =
          typeof FootyI18n !== 'undefined' && FootyI18n.t
            ? FootyI18n.t('copy_btn', {}, isEs ? 'es' : 'en')
            : isEs
              ? 'COPIAR'
              : 'COPY';

        if (shareBtn) {
          shareBtn.innerHTML = `<span class="material-symbols-outlined text-base" aria-hidden="true">share</span> <span>${shareLabel}</span>`;
        }

        if (!copyBtn) {
          copyBtn = document.createElement('button');
          copyBtn.id = 'modal-copy-btn';
          copyBtn.type = 'button';
          copyBtn.className =
            'py-2.5 px-3 bg-[#1c2026] border border-white/10 text-white font-headline text-xs uppercase rounded-xl hover:bg-[#252a32] active:scale-95 transition-all flex items-center justify-center gap-1.5';
          copyBtn.innerHTML = `<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg> <span>${copyLabel}</span>`;
          shareActionRow.insertBefore(copyBtn, shareBtn.nextSibling || null);
        } else {
          copyBtn.innerHTML = `<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg> <span>${copyLabel}</span>`;
        }

        if (!waBtn) {
          waBtn = document.createElement('button');
          waBtn.id = 'modal-whatsapp-btn';
          waBtn.type = 'button';
          waBtn.className =
            'py-2.5 px-3 bg-[#1ce876] text-black font-headline text-xs sm:text-sm uppercase italic rounded-xl hover:brightness-110 active:scale-95 transition-all flex items-center justify-center gap-1.5';
          waBtn.innerHTML =
            '<span class="material-symbols-outlined text-base" aria-hidden="true">chat</span> <span>WHATSAPP</span>';
          shareActionRow.insertBefore(waBtn, copyBtn.nextSibling || null);
        }

        // Keep #modal-close-btn2 cleanly separated below #bit-wrapper so share actions stay a 3-button row
        const closeBtn2 = document.getElementById('modal-close-btn2');
        if (
          closeBtn2 &&
          closeBtn2.parentElement === shareActionRow &&
          modalCard &&
          typeof modalCard.appendChild === 'function'
        ) {
          let closeRow = document.getElementById('fa-modal-close-row');
          if (!closeRow) {
            closeRow = document.createElement('div');
            closeRow.id = 'fa-modal-close-row';
            closeRow.className = 'fa-modal-close-row';
            modalCard.appendChild(closeRow);
          }
          if (typeof closeRow.appendChild === 'function') {
            closeRow.appendChild(closeBtn2);
          }
        }

        if (shareActionRow.classList && typeof shareActionRow.classList.add === 'function') {
          shareActionRow.classList.remove('fa-modal-secondary-actions');
          shareActionRow.classList.add('fa-modal-share-actions');
        }

        // Position share action row directly below #modal-emoji-preview and above #bit-wrapper
        if (
          modalCard &&
          typeof modalCard.insertBefore === 'function' &&
          shareActionRow.parentElement === modalCard
        ) {
          if (bitWrapper && bitWrapper.parentElement === modalCard) {
            modalCard.insertBefore(shareActionRow, bitWrapper);
          } else if (emojiPreviewEl && emojiPreviewEl.parentElement === modalCard) {
            modalCard.insertBefore(shareActionRow, emojiPreviewEl.nextSibling || null);
          }
        }
      }

      if (waBtn) {
        waBtn.onclick = (e) => {
          e.preventDefault();
          shareWhatsApp(opts);
        };
      }
      if (copyBtn) {
        copyBtn.onclick = (e) => {
          e.preventDefault();
          share(Object.assign({}, opts, { forceClipboard: true }));
        };
      }
      if (shareBtn) {
        shareBtn.onclick = (e) => {
          e.preventDefault();
          share(opts);
        };
      }

      // Daily Progress Bar + Primary Next-Game CTA (injected cleanly without template edits)
      try {
        clearDailyCountdown();
        if (modal && modalCard && typeof document.createElement === 'function') {
          const activeGameId = opts.gameId || getActiveGameMetadata().gameId || '';
          const isEs = isSpanishLocale();
          const lang = isEs ? 'es' : 'en';
          const t = (k, paramsOrFallback, fb) => {
            if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function') {
              const hasParams = paramsOrFallback && typeof paramsOrFallback === 'object';
              const res = hasParams
                ? FootyI18n.t(k, paramsOrFallback, lang)
                : FootyI18n.t(k, {}, lang);
              if (res && res !== k) return res;
            }
            return typeof paramsOrFallback === 'string' ? paramsOrFallback : fb || k;
          };

          const snapshot = FootyDailyProgress.getSnapshot({
            excludeGameId: activeGameId,
            context: 'game',
            lang,
          });

          const closeRowEl = document.getElementById('fa-modal-close-row');

          // 1) Compact Daily Progress Bar
          let progressEl = document.getElementById('fa-modal-daily-progress');
          if (!progressEl) {
            progressEl = document.createElement('div');
            progressEl.id = 'fa-modal-daily-progress';
            progressEl.className = 'fa-modal-daily-progress';
            if (typeof modalCard.insertBefore === 'function') {
              if (emojiPreviewEl && emojiPreviewEl.parentElement === modalCard) {
                modalCard.insertBefore(progressEl, emojiPreviewEl);
              } else if (shareActionRow && shareActionRow.parentElement === modalCard) {
                modalCard.insertBefore(progressEl, shareActionRow);
              } else if (typeof modalCard.appendChild === 'function') {
                modalCard.appendChild(progressEl);
              }
            }
          }

          const playedLabel = snapshot.allCompleted
            ? t(
                'daily_progress_completed',
                { completed: snapshot.completed, total: snapshot.total },
                `${snapshot.completed} / ${snapshot.total} COMPLETED`
              )
            : t(
                'daily_progress_played',
                { completed: snapshot.completed, total: snapshot.total },
                `${snapshot.completed} / ${snapshot.total} PLAYED TODAY`
              );
          const resetLabel = t('daily_reset_in', isEs ? 'REINICIO EN' : 'NEXT RESET IN');
          const initialCountdown = FootyDailyProgress.formatUtcCountdown();

          progressEl.innerHTML = `
                        <div class="fa-modal-daily-progress-header">
                            <span class="fa-modal-daily-progress-count">${playedLabel}</span>
                            <span class="fa-modal-daily-progress-reset">${resetLabel} <span id="fa-modal-reset-timer" class="fa-modal-reset-timer">${initialCountdown}</span></span>
                        </div>
                        <div class="fa-modal-daily-progress-track">
                            <div class="fa-modal-daily-progress-fill" role="progressbar" aria-label="${playedLabel}" aria-valuemin="0" aria-valuemax="${snapshot.total}" aria-valuenow="${snapshot.completed}" style="width: ${snapshot.percent}%;"></div>
                        </div>
                    `;

          const timerEl =
            (typeof progressEl.querySelector === 'function'
              ? progressEl.querySelector('#fa-modal-reset-timer')
              : null) || document.getElementById('fa-modal-reset-timer');
          if (timerEl) {
            stopDailyCountdown = FootyDailyProgress.startUtcCountdown((formatted) => {
              timerEl.textContent = formatted;
            });
          }

          // 2) Primary Next-Game CTA (or All-Completed hub link) placed after #bit-wrapper and before close row
          let ctaWrap = document.getElementById('fa-modal-next-game-wrap');
          if (!ctaWrap) {
            ctaWrap = document.createElement('div');
            ctaWrap.id = 'fa-modal-next-game-wrap';
            ctaWrap.className = 'fa-modal-next-cta-wrap';
            if (
              typeof modalCard.insertBefore === 'function' &&
              closeRowEl &&
              closeRowEl.parentElement === modalCard
            ) {
              modalCard.insertBefore(ctaWrap, closeRowEl);
            } else if (typeof modalCard.appendChild === 'function') {
              modalCard.appendChild(ctaWrap);
            }
          }

          if (!snapshot.allCompleted && snapshot.nextGame) {
            const nextGame = snapshot.nextGame;
            const playNextText = t(
              'play_next_game',
              { game: nextGame.title },
              `${isEs ? 'SIGUIENTE' : 'PLAY NEXT'}: ${nextGame.title}`
            );
            const leftText =
              snapshot.remaining === 1
                ? t('daily_left_one', isEs ? '1 RESTANTE' : '1 LEFT')
                : t(
                    'daily_left_count',
                    { count: snapshot.remaining },
                    isEs ? `${snapshot.remaining} RESTANTES` : `${snapshot.remaining} LEFT`
                  );

            ctaWrap.innerHTML = `
                            <a id="fa-modal-next-game-cta" href="${nextGame.url}" class="fa-modal-next-cta" data-game-id="${nextGame.id}">
                                <span class="fa-modal-next-cta-title">${playNextText}</span>
                                <span class="fa-modal-next-cta-pill">
                                    <span>${leftText}</span>
                                    <span class="material-symbols-outlined fa-modal-next-cta-arrow" aria-hidden="true">arrow_forward</span>
                                </span>
                            </a>
                        `;

            const nextCtaEl =
              (typeof ctaWrap.querySelector === 'function'
                ? ctaWrap.querySelector('#fa-modal-next-game-cta')
                : null) || document.getElementById('fa-modal-next-game-cta');
            if (nextCtaEl && typeof nextCtaEl.addEventListener === 'function') {
              nextCtaEl.addEventListener('click', () => {
                trackEvent('next_game_cta_click', {
                  from_game: activeGameId || 'unknown',
                  to_game: nextGame.id,
                  daily_completed: snapshot.completed,
                  locale: snapshot.locale,
                });
              });
            }
          } else {
            const hubUrl = FootyDailyProgress.resolveHubUrl({ context: 'game', lang });
            const allDoneText = t(
              'daily_all_done_cta',
              isEs ? 'TODO COMPLETADO — IR AL INICIO' : 'ALL DONE — BACK TO HUB'
            );
            ctaWrap.innerHTML = `
                            <a id="fa-modal-all-done-cta" href="${hubUrl}" class="fa-modal-all-done-cta">
                                <span class="material-symbols-outlined" style="font-size:16px" aria-hidden="true">home</span>
                                <span>${allDoneText}</span>
                            </a>
                        `;

            const allDoneCtaEl =
              (typeof ctaWrap.querySelector === 'function'
                ? ctaWrap.querySelector('#fa-modal-all-done-cta')
                : null) || document.getElementById('fa-modal-all-done-cta');
            if (allDoneCtaEl && typeof allDoneCtaEl.addEventListener === 'function') {
              allDoneCtaEl.addEventListener('click', () => {
                trackEvent('all_done_hub_cta_click', {
                  from_game: activeGameId || 'unknown',
                  to_game: 'lobby',
                  daily_completed: snapshot.completed,
                  locale: snapshot.locale,
                });
              });
            }
          }
        }
      } catch (_) {}

      // Back-in-time links
      if (cfg.backInTimeContainerId && opts.backInTimeLinks?.length) {
        const container = document.getElementById(cfg.backInTimeContainerId);
        if (container) {
          container.innerHTML = '';
          opts.backInTimeLinks.forEach((link, idx) => {
            const a = document.createElement('a');
            a.href = link.href;
            a.className = 'fa-bit-link';
            a.innerHTML = `<span class="material-symbols-outlined" style="font-size:14px" aria-hidden="true">history</span>${link.label}`;
            const archiveGameId = link.gameId || opts.gameId || getActiveGameMetadata().gameId;
            const daysAgo =
              typeof link.daysAgo === 'number' && !isNaN(link.daysAgo)
                ? link.daysAgo
                : (() => {
                    const m = String(link.href || '').match(/_d(\d+)\.html/i);
                    return m ? parseInt(m[1], 10) : idx + 1;
                  })();
            if (typeof a.setAttribute === 'function') {
              if (archiveGameId) a.setAttribute('data-game-id', archiveGameId);
              a.setAttribute('data-days-ago', String(daysAgo));
            }
            if (typeof a.addEventListener === 'function') {
              a.addEventListener('click', () => {
                trackEvent('archive_replay_click', {
                  game_id: archiveGameId,
                  days_ago: daysAgo,
                });
              });
            }
            container.appendChild(a);
          });
          container.parentElement?.classList.remove('hidden');
        }
      }

      lastEndGameOpts = opts;
      hidePostGameControls();
      ensurePostGameBar();
      ensureModalCloseLabel();
      if (modal) {
        modal.classList.remove('hidden');
        FootyDialog.open(modal, {
          labelledBy: cfg.titleId || 'modal-title',
          onRequestClose: () => this.hide(),
        });
      }

      if (!isRestore) {
        const isEs = isSpanishLocale();
        const parts = [resolvedTitle];
        if (opts.score !== undefined && opts.maxScore !== undefined) {
          const scoreAnnouncement =
            typeof FootyI18n !== 'undefined' && FootyI18n.t
              ? FootyI18n.t('a11y_modal_score', { score: opts.score, maxScore: opts.maxScore })
              : isEs
                ? `Puntuación final ${opts.score} de ${opts.maxScore}.`
                : `Final score ${opts.score} out of ${opts.maxScore}.`;
          parts.push(scoreAnnouncement);
        } else if (resolvedMsg) {
          parts.push(resolvedMsg);
        }
        FootyAnnouncer.announce(parts.filter(Boolean).join(' '), 'polite');
      }
    };
  }

  let lastEndGameOpts = null;

  // ────────────────────────────────────────────────────────
  // 4. FootyShare — Standardised Game-Specific Share Cards
  // ────────────────────────────────────────────────────────
  /**
   * Constructs a clean permanent puzzle-numbered share URL with utm_source, utm_medium=social_share,
   * and utm_campaign=<gameId>. Canonicalizes same-origin rolling URLs to /games/{gameId}_p{puzzleNum}.html
   * (or /es/games/...) when puzzleNum is known, and strips existing tracking parameters to prevent compounding.
   */
  function buildShareUrl(rawUrl, source, gameId, puzzleNum) {
    let base = rawUrl;
    if (!base) {
      if (typeof window !== 'undefined' && window.location) {
        const host = window.location.hostname;
        const path = window.location.pathname;
        if (host === 'playmaker.best' || host === 'www.playmaker.best') {
          base = window.location.href;
        } else if (path && path !== '/') {
          base = 'https://playmaker.best' + (path.startsWith('/') ? path : '/' + path);
        } else {
          base = window.location.href;
        }
      } else {
        base = 'https://playmaker.best/';
      }
    }
    const resolveCampaignGameId = (pathname) => {
      if (gameId && typeof gameId === 'string' && gameId.trim()) {
        return gameId.trim();
      }
      if (typeof pathname === 'string') {
        const match = pathname.match(/\/games\/([a-zA-Z0-9_-]+?)(?:_(?:d|p)\d+)?\.html/);
        if (match && match[1]) return match[1];
      }
      try {
        const meta = getActiveGameMetadata();
        if (meta && meta.gameId && meta.gameId !== 'lobby') return meta.gameId;
      } catch (_) {}
      return '';
    };
    const resolvePuzzleNum = (pathname) => {
      const explicitNum = Number(puzzleNum);
      if (Number.isInteger(explicitNum) && explicitNum > 0) {
        return explicitNum;
      }
      if (typeof pathname === 'string') {
        const permMatch = pathname.match(/_p(\d+)\.html$/);
        if (permMatch && permMatch[1]) {
          const parsedNum = parseInt(permMatch[1], 10);
          if (parsedNum > 0) return parsedNum;
        }
      }
      try {
        const meta = getActiveGameMetadata();
        if (meta && Number.isInteger(meta.puzzleNum) && meta.puzzleNum > 0) {
          return meta.puzzleNum;
        }
      } catch (_) {}
      return 0;
    };
    const resolveLangPrefix = (pathname) => {
      if (typeof pathname === 'string' && (pathname === '/es' || pathname.startsWith('/es/'))) {
        return '/es/';
      }
      if (!rawUrl) {
        if (
          typeof window !== 'undefined' &&
          window.location &&
          typeof window.location.pathname === 'string' &&
          (window.location.pathname === '/es' || window.location.pathname.startsWith('/es/'))
        ) {
          return '/es/';
        }
        if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.getLang === 'function') {
          if (FootyI18n.getLang() === 'es') return '/es/';
        }
      }
      return '/';
    };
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

      let targetUrl = parsed;
      if (isSameOriginOrLocal && resolvedGameId && resolvedPuzzleNum > 0) {
        const langPrefix = resolveLangPrefix(parsed.pathname);
        targetUrl = new URL(
          `https://playmaker.best${langPrefix}games/${resolvedGameId}_p${resolvedPuzzleNum}.html`
        );
      }

      targetUrl.searchParams.delete('utm_source');
      targetUrl.searchParams.delete('utm_medium');
      targetUrl.searchParams.delete('utm_campaign');
      targetUrl.searchParams.delete('ref');
      targetUrl.searchParams.delete('source');
      if (source) {
        targetUrl.searchParams.set('utm_source', source);
        targetUrl.searchParams.set('utm_medium', 'social_share');
        if (resolvedGameId) {
          targetUrl.searchParams.set('utm_campaign', resolvedGameId);
        }
      }
      return targetUrl.toString();
    } catch (e) {
      const clean = (base || 'https://playmaker.best/').split('?')[0];
      const resolvedGameId = resolveCampaignGameId(clean);
      const resolvedPuzzleNum = resolvePuzzleNum(clean);
      const finalBase =
        resolvedGameId && resolvedPuzzleNum > 0
          ? `https://playmaker.best${resolveLangPrefix(clean)}games/${resolvedGameId}_p${resolvedPuzzleNum}.html`
          : clean;
      if (!source) return finalBase;
      const query =
        `utm_source=${encodeURIComponent(source)}&utm_medium=social_share` +
        (resolvedGameId ? `&utm_campaign=${encodeURIComponent(resolvedGameId)}` : '');
      return `${finalBase}?${query}`;
    }
  }

  const ATTRIBUTION_STORAGE_KEYS = ['fa_url_source', 'fa_utm_medium', 'fa_utm_campaign'];

  function readAttributionStorage(key) {
    try {
      if (typeof sessionStorage !== 'undefined') {
        return sessionStorage.getItem(key) || '';
      }
    } catch (e) {}
    return '';
  }

  function writeAttributionStorage(key, value) {
    try {
      if (typeof sessionStorage !== 'undefined') {
        if (value) {
          sessionStorage.setItem(key, value);
        } else {
          sessionStorage.removeItem(key);
        }
      }
    } catch (e) {}
  }

  function clearAttributionStorage() {
    try {
      if (typeof sessionStorage !== 'undefined') {
        ATTRIBUTION_STORAGE_KEYS.forEach((key) => sessionStorage.removeItem(key));
      }
    } catch (e) {}
  }

  function resolveReferrerSource() {
    if (typeof document === 'undefined' || !document.referrer) return '';
    const ref = document.referrer.toLowerCase();
    const currentHost = ((window.location && window.location.hostname) || '').toLowerCase();

    let isInternal = false;
    let refHost = '';
    try {
      const refUrl = new URL(document.referrer);
      refHost = refUrl.hostname.toLowerCase();
      if (
        refHost === currentHost ||
        refHost === 'playmaker.best' ||
        refHost === 'www.playmaker.best'
      ) {
        isInternal = true;
      }
    } catch (e) {
      if (currentHost && window.location && ref.startsWith(window.location.origin)) {
        isInternal = true;
      }
    }

    if (isInternal) return '';

    if (
      refHost.includes('google.') ||
      ref.includes('google.co') ||
      ref.includes('google.com') ||
      ref.includes('google.')
    ) {
      return 'google';
    }
    if (
      refHost.includes('instagram.com') ||
      ref.includes('instagram.com') ||
      ref.includes('instagr.am')
    ) {
      return 'instagram';
    }
    if (refHost.includes('tiktok.com') || ref.includes('tiktok.com')) {
      return 'tiktok';
    }
    if (
      refHost.includes('youtube.com') ||
      refHost.includes('youtu.be') ||
      ref.includes('youtube.com') ||
      ref.includes('youtu.be')
    ) {
      return 'youtube';
    }
    if (
      refHost.includes('twitter.com') ||
      refHost.includes('t.co') ||
      refHost.includes('x.com') ||
      ref.includes('twitter.com') ||
      ref.includes('t.co') ||
      ref.includes('x.com')
    ) {
      return 'twitter';
    }
    if (
      refHost.includes('facebook.com') ||
      refHost.includes('fb.com') ||
      refHost.includes('fb.me') ||
      ref.includes('facebook.com') ||
      ref.includes('fb.me')
    ) {
      return 'facebook';
    }
    if (refHost.includes('threads.net') || ref.includes('threads.net')) {
      return 'threads';
    }
    if (ref.includes('whatsapp') || ref.includes('wa.me')) {
      return 'whatsapp';
    }
    if (
      refHost.includes('reddit.com') ||
      refHost.includes('redd.it') ||
      ref.includes('reddit.com')
    ) {
      return 'reddit';
    }
    if (
      refHost.includes('linkedin.com') ||
      refHost.includes('lnkd.in') ||
      ref.includes('linkedin.com')
    ) {
      return 'linkedin';
    }
    if (
      refHost.includes('telegram.org') ||
      refHost.includes('t.me') ||
      ref.includes('telegram.org') ||
      ref.includes('t.me')
    ) {
      return 'telegram';
    }
    if (
      refHost.includes('discord.com') ||
      refHost.includes('discord.gg') ||
      ref.includes('discord.com')
    ) {
      return 'discord';
    }
    if (refHost.includes('bing.com') || ref.includes('bing.com')) {
      return 'bing';
    }
    if (
      refHost.includes('yahoo.com') ||
      refHost.includes('yahoo.co') ||
      ref.includes('yahoo.com')
    ) {
      return 'yahoo';
    }
    if (refHost.includes('duckduckgo.com') || ref.includes('duckduckgo.com')) {
      return 'duckduckgo';
    }
    if (
      refHost.includes('pinterest.com') ||
      refHost.includes('pin.it') ||
      ref.includes('pinterest.com')
    ) {
      return 'pinterest';
    }

    if (refHost) {
      const cleanDomain = refHost.replace(/^www\./, '');
      if (cleanDomain) return cleanDomain;
    }

    return '';
  }

  /**
   * Captures and returns non-identifying landing campaign attribution
   * (urlSource, utmMedium, utmCampaign) in tab-scoped sessionStorage.
   * Never writes storage when consent is explicitly denied.
   */
  function getAttributionContext() {
    if (typeof window === 'undefined' || !window.location) {
      return { urlSource: '', utmMedium: '', utmCampaign: '' };
    }
    if (typeof FootyConsent !== 'undefined' && FootyConsent.getConsent() === 'denied') {
      return { urlSource: '', utmMedium: '', utmCampaign: '' };
    }
    try {
      const params = new URLSearchParams(window.location.search);
      const rawSource =
        params.get('utm_source') ||
        params.get('ref') ||
        params.get('source') ||
        params.get('referrer');
      const rawMedium = params.get('utm_medium');
      const rawCampaign = params.get('utm_campaign');

      let explicitUrlSource = '';
      if (rawSource && rawSource.trim()) {
        explicitUrlSource = rawSource.trim().toLowerCase();
      } else if (params.get('gclid')) {
        explicitUrlSource = 'google_ads';
      } else if (params.get('fbclid')) {
        explicitUrlSource = 'facebook';
      } else if (params.get('ttclid')) {
        explicitUrlSource = 'tiktok';
      } else if (params.get('twclid')) {
        explicitUrlSource = 'twitter';
      } else if (params.get('msclkid')) {
        explicitUrlSource = 'bing';
      }

      const prevStoredSource = readAttributionStorage('fa_url_source');
      let urlSource = explicitUrlSource || prevStoredSource;
      if (!urlSource) {
        urlSource = resolveReferrerSource();
      }
      if (urlSource) {
        writeAttributionStorage('fa_url_source', urlSource);
      }

      const sourceChanged = Boolean(
        explicitUrlSource && prevStoredSource && explicitUrlSource !== prevStoredSource
      );

      let utmMedium = '';
      if (rawMedium && rawMedium.trim()) {
        utmMedium = rawMedium.trim().toLowerCase();
        writeAttributionStorage('fa_utm_medium', utmMedium);
      } else if (sourceChanged) {
        writeAttributionStorage('fa_utm_medium', '');
      } else {
        utmMedium = readAttributionStorage('fa_utm_medium');
      }

      let utmCampaign = '';
      if (rawCampaign && rawCampaign.trim()) {
        utmCampaign = rawCampaign.trim().toLowerCase();
        writeAttributionStorage('fa_utm_campaign', utmCampaign);
      } else if (sourceChanged) {
        writeAttributionStorage('fa_utm_campaign', '');
      } else {
        utmCampaign = readAttributionStorage('fa_utm_campaign');
      }

      return { urlSource, utmMedium, utmCampaign };
    } catch (e) {
      return { urlSource: '', utmMedium: '', utmCampaign: '' };
    }
  }

  function captureLandingAttribution() {
    return getAttributionContext();
  }

  /**
   * Detects incoming traffic source from URL query parameters (utm_source, ref, source, referrer, click IDs)
   * or session storage, or document.referrer (google, instagram, tiktok, youtube, twitter, facebook, etc.).
   */
  function getUrlSource() {
    return getAttributionContext().urlSource;
  }

  /**
   * Builds game-specific spoiler-free share text for any game.
   */
  function buildShareText(opts, source) {
    opts = opts || lastEndGameOpts || {};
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
    const url = buildShareUrl(opts.url, shareSource, gameId, puzzleNum);

    const isEs =
      (typeof FootyI18n !== 'undefined' && FootyI18n.getLang() === 'es') ||
      (typeof window !== 'undefined' &&
        window.location &&
        window.location.pathname.includes('/es/'));

    const regEntry = GAMES_REGISTRY.find((g) => g.id === gameId);
    let fallbackGameName = opts.gameName;
    if (!fallbackGameName && regEntry) {
      if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function') {
        const translated = FootyI18n.t(regEntry.nameKey, regEntry.defaultName, isEs ? 'es' : 'en');
        fallbackGameName =
          translated && translated !== regEntry.nameKey ? translated : regEntry.defaultName;
      } else {
        fallbackGameName = regEntry.defaultName;
      }
    }
    if (!fallbackGameName) {
      fallbackGameName = isEs ? 'Trivia de Fútbol' : 'Daily Football Quiz';
    }

    let titleLine;
    let subLine = '';
    let emojiGrid = opts.customEmojiGrid || '';
    let statusLine;
    const challengeLine = isEs
      ? typeof FootyI18n !== 'undefined'
        ? FootyI18n.t('share_challenge')
        : '¿Puedes superar mi puntuación?'
      : 'Can you beat my score?';

    if (!emojiGrid) {
      emojiGrid = buildEmojiGrid(score, maxScore, won, isPartial);
    }

    switch (gameId) {
      case 'top_transfers': {
        titleLine = isEs
          ? `⚽ Playmaker: Top Fichajes #${puzzleNum}`
          : `⚽ Playmaker: Top Transfers #${puzzleNum}`;
        const target =
          opts.targetName ||
          (typeof DAILY_TRANSFER_GAME !== 'undefined'
            ? DAILY_TRANSFER_GAME.name
            : isEs
              ? 'Fichajes Récord'
              : 'Record Transfers');
        subLine = isEs ? `🏛️ ${target}: Fichajes Récord` : `🏛️ ${target}: Record Transfers`;
        if (isEs) {
          statusLine = won
            ? `🏆 ¡TODOS LOS ${maxScore} FICHAJES ENCONTRADOS! · ❤️ ${lives} vidas`
            : isPartial
              ? `🎖️ ¡TABLERO COMPLETADO! · ${score}/${maxScore} fichajes encontrados · ❤️ ${lives} vidas`
              : `🎯 ${score}/${maxScore} fichajes encontrados · ❤️ ${lives} vidas`;
        } else {
          statusLine = won
            ? `🏆 ALL ${maxScore} TRANSFERS FOUND! · ❤️ ${lives} left`
            : isPartial
              ? `🎖️ BOARD CLEARED! · ${score}/${maxScore} transfers found · ❤️ ${lives} left`
              : `🎯 ${score}/${maxScore} transfers found · ❤️ ${lives} left`;
        }
        break;
      }
      case 'transfer_destination': {
        titleLine = isEs
          ? `⚽ Playmaker: Destino de Fichaje #${puzzleNum}`
          : `⚽ Playmaker: Transfer Destination #${puzzleNum}`;
        subLine = isEs
          ? `🧭 Trayectoria del Jugador (${maxScore} Fichajes)`
          : `🧭 Mystery Player Career Path (${maxScore} Transfers)`;
        if (isEs) {
          statusLine = won
            ? `🌟 ¡TRAYECTORIA COMPLETADA! · ❤️ ${lives} vidas`
            : isPartial
              ? `🎖️ ¡TRAYECTORIA SUPERADA! · ${score}/${maxScore} clubes adivinados · ❤️ ${lives} vidas`
              : `🎯 ${score}/${maxScore} clubes adivinados · ❤️ ${lives} vidas`;
        } else {
          statusLine = won
            ? `🌟 CAREER PATH COMPLETED! · ❤️ ${lives} left`
            : isPartial
              ? `🎖️ CAREER SURVIVED! · ${score}/${maxScore} clubs guessed backwards · ❤️ ${lives} left`
              : `🎯 ${score}/${maxScore} clubs guessed backwards · ❤️ ${lives} left`;
        }
        break;
      }
      case 'club_connect': {
        titleLine = isEs
          ? `⚽ Playmaker: Conexión de Clubes #${puzzleNum}`
          : `⚽ Playmaker: Club Connect #${puzzleNum}`;
        subLine = isEs ? `🔍 Conexión de Club Misterioso` : `🔍 Mystery Club Connection`;
        if (isEs) {
          statusLine = won
            ? `✨ ¡CONECTADO EN ${score} PISTA${score > 1 ? 'S' : ''}! · ❤️ ${lives} vidas`
            : `❌ Conexión Fallida · 💔 Sin vidas`;
        } else {
          statusLine = won
            ? `✨ CONNECTED IN ${score} REVEAL${score > 1 ? 'S' : ''}! · ❤️ ${lives} left`
            : `❌ Connection Missed · 💔 Out of lives`;
        }
        break;
      }
      case 'player_chain': {
        titleLine = isEs
          ? `⚽ Playmaker: Cadena de Jugadores #${puzzleNum}`
          : `⚽ Playmaker: Player Chain #${puzzleNum}`;
        subLine = isEs
          ? `🔗 Cadena de Compañeros (${maxScore} Pasos)`
          : `🔗 Teammate Chain (${maxScore} Steps)`;
        if (opts.didInstantWin) {
          statusLine = isEs
            ? `⭐️ ¡VICTORIA DIRECTA! · 🎯 ¡Conexión en 1 solo paso!`
            : `⭐️ INSTANT WIN! · 🎯 1-step direct teammate connection!`;
        } else {
          if (isEs) {
            statusLine = won
              ? `✅ ¡CADENA PERFECTA! · ❤️ ${lives} vidas`
              : isPartial
                ? `🎖️ ¡CADENA SUPERADA! · ${score}/${maxScore} pasos resueltos · ❤️ ${lives} vidas`
                : `🎯 ${score}/${maxScore} pasos resueltos · ❤️ ${lives} vidas`;
          } else {
            statusLine = won
              ? `✅ PERFECT CHAIN! · ❤️ ${lives} left`
              : isPartial
                ? `🎖️ CHAIN SURVIVED! · ${score}/${maxScore} steps solved · ❤️ ${lives} left`
                : `🎯 ${score}/${maxScore} steps solved · ❤️ ${lives} left`;
          }
        }
        break;
      }
      case 'top_scorers': {
        titleLine = isEs
          ? `⚽ Playmaker: Máximos Goleadores #${puzzleNum}`
          : `⚽ Playmaker: Top Scorers #${puzzleNum}`;
        const target =
          opts.targetName ||
          (typeof DAILY_SCORERS_GAME !== 'undefined'
            ? `${DAILY_SCORERS_GAME.league} ${DAILY_SCORERS_GAME.season}`
            : isEs
              ? 'Bota de Oro'
              : 'Golden Boot');
        subLine = isEs ? `🏆 ${target} Bota de Oro` : `🏆 ${target} Golden Boot`;
        if (isEs) {
          statusLine = won
            ? `👑 ¡TODOS LOS ${maxScore} GOLEADORES ENCONTRADOS! · ❤️ ${lives} vidas`
            : isPartial
              ? `🎖️ ¡TABLERO COMPLETADO! · ${score}/${maxScore} goleadores adivinados · ❤️ ${lives} vidas`
              : `🎯 ${score}/${maxScore} goleadores adivinados · ❤️ ${lives} vidas`;
        } else {
          statusLine = won
            ? `👑 ALL ${maxScore} TOP SCORERS FOUND! · ❤️ ${lives} left`
            : isPartial
              ? `🎖️ BOARD CLEARED! · ${score}/${maxScore} top scorers guessed · ❤️ ${lives} left`
              : `🎯 ${score}/${maxScore} top scorers guessed · ❤️ ${lives} left`;
        }
        break;
      }
      case 'passport_fc': {
        titleLine = isEs
          ? `⚽ Playmaker: Pasaporte FC #${puzzleNum}`
          : `⚽ Playmaker: Passport FC #${puzzleNum}`;
        const club =
          opts.targetName ||
          (typeof DAILY_PASSPORT_GAME !== 'undefined'
            ? DAILY_PASSPORT_GAME.club
            : isEs
              ? 'Pasaporte de Club'
              : 'Club Passport');
        subLine = isEs ? `✈️ Pasaporte de Club: ${club}` : `✈️ Club Passport: ${club}`;
        if (isEs) {
          statusLine = won
            ? `🌟 ¡PASAPORTE COMPLETADO! · ❤️ ${lives} vidas`
            : isPartial
              ? `🎖️ ¡PASAPORTE SUPERADO! · ${score}/${maxScore} sellos obtenidos · ❤️ ${lives} vidas`
              : `🎯 ${score}/${maxScore} sellos obtenidos · ❤️ ${lives} vidas`;
        } else {
          statusLine = won
            ? `🌟 PASSPORT COMPLETED! · ❤️ ${lives} left`
            : isPartial
              ? `🎖️ LADDER SURVIVED! · ${score}/${maxScore} stamps collected · ❤️ ${lives} left`
              : `🎯 ${score}/${maxScore} stamps collected · ❤️ ${lives} left`;
        }
        break;
      }
      case 'played_with': {
        titleLine = isEs
          ? `⚽ Playmaker: Jugó Con #${puzzleNum}`
          : `⚽ Playmaker: Played With #${puzzleNum}`;
        subLine = isEs ? `🤝 Compañeros del Jugador Misterioso` : `🤝 Mystery Player Teammates`;
        if (isEs) {
          statusLine = won
            ? `🏆 ¡JUGADOR MISTERIOSO ADIVINADO! (${score}/${maxScore}) · ❤️ ${lives} vidas`
            : isPartial
              ? `🎖️ ${score}/${maxScore} · ❤️ ${lives} vidas`
              : `❌ Jugador Misterioso Fallado · ❤️ ${lives} vidas`;
        } else {
          statusLine = won
            ? `🏆 MYSTERY PLAYER SOLVED! (${score}/${maxScore}) · ❤️ ${lives} left`
            : isPartial
              ? `🎖️ ${score}/${maxScore} · ❤️ ${lives} left`
              : `❌ Mystery Player Missed · ❤️ ${lives} left`;
        }
        break;
      }
      case 'this_and_that': {
        titleLine = isEs
          ? `⚽ Playmaker: Esto y Aquello #${puzzleNum}`
          : `⚽ Playmaker: This & That #${puzzleNum}`;
        const rawTarget = (opts.targetName || '').trim();
        const isGenericTarget =
          !rawTarget || /^(this\s*&\s*that|esto\s+y\s+aquello)$/i.test(rawTarget);
        subLine = isGenericTarget
          ? isEs
            ? `🔀 Intersección de Futbolistas`
            : `🔀 Footballer Intersection`
          : `🔀 ${rawTarget}`;
        if (isEs) {
          statusLine = won
            ? `🏆 ¡TODOS LOS ${maxScore} JUGADORES ENCONTRADOS! · ❤️ ${lives} vidas`
            : isPartial
              ? `🎖️ ¡INTERSECCIÓN SUPERADA! · ${score}/${maxScore} jugadores encontrados · ❤️ ${lives} vidas`
              : `🎯 ${score}/${maxScore} jugadores encontrados · ❤️ ${lives} vidas`;
        } else {
          statusLine = won
            ? `🏆 ALL ${maxScore} PLAYERS FOUND! · ❤️ ${lives} left`
            : isPartial
              ? `🎖️ INTERSECTION SURVIVED! · ${score}/${maxScore} players found · ❤️ ${lives} left`
              : `🎯 ${score}/${maxScore} players found · ❤️ ${lives} left`;
        }
        break;
      }
      case 'anyone_but': {
        titleLine = isEs
          ? `⚽ Playmaker: Cualquiera Menos #${puzzleNum}`
          : `⚽ Playmaker: Anyone But #${puzzleNum}`;
        const excluded =
          opts.targetName ||
          (typeof DAILY_ANYONE_BUT_GAME !== 'undefined'
            ? DAILY_ANYONE_BUT_GAME.excluded_player
            : '');
        subLine = excluded
          ? `🚫 ${excluded}`
          : isEs
            ? `🚫 Trivia Inversa`
            : `🚫 Inverse Football Trivia`;
        if (isEs) {
          statusLine = won
            ? `🏆 ¡TODAS LAS ${maxScore} CASILLAS CONQUISTADAS! · ❤️ ${lives} vidas`
            : isPartial
              ? `🎖️ ¡TABLAS SUPERADAS! · ${score}/${maxScore} resueltas · ❤️ ${lives} vidas`
              : `🎯 ${score}/${maxScore} resueltas · ❤️ ${lives} vidas`;
        } else {
          statusLine = won
            ? `🏆 ALL ${maxScore} SLOTS CONQUERED! · ❤️ ${lives} left`
            : isPartial
              ? `🎖️ TABLES SURVIVED! · ${score}/${maxScore} solved · ❤️ ${lives} left`
              : `🎯 ${score}/${maxScore} solved · ❤️ ${lives} left`;
        }
        break;
      }
      case 'linem_up': {
        titleLine = `⚽ Playmaker: Lin'em Up #${puzzleNum}`;
        const clash =
          opts.targetName ||
          (typeof DAILY_LINEM_UP_GAME !== 'undefined'
            ? `${DAILY_LINEM_UP_GAME.clash_name} (${DAILY_LINEM_UP_GAME.season})`
            : isEs
              ? 'Alineación Histórica'
              : 'Historic Lineup');
        subLine = `🏆 ${clash}`;
        if (isEs) {
          statusLine = won
            ? `🏆 ¡TODOS LOS ${maxScore} TITULARES ENCONTRADOS! · ❤️ ${lives} vidas`
            : isPartial
              ? `🎖️ ¡ALINEACIÓN SUPERADA! · ${score}/${maxScore} titulares acertados · ❤️ ${lives} vidas`
              : `🎯 ${score}/${maxScore} titulares acertados · ❤️ ${lives} vidas`;
        } else {
          statusLine = won
            ? `🏆 ALL ${maxScore} STARTERS FOUND! · ❤️ ${lives} left`
            : isPartial
              ? `🎖️ LINEUP SURVIVED! · ${score}/${maxScore} starters solved · ❤️ ${lives} left`
              : `🎯 ${score}/${maxScore} starters solved · ❤️ ${lives} left`;
        }
        break;
      }
      case 'teammates': {
        titleLine = isEs
          ? `⚽ Playmaker: Compañeros #${puzzleNum}`
          : `⚽ Playmaker: Teammates #${puzzleNum}`;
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
        if (isEs) {
          statusLine = isFullWin
            ? `🏆 ¡TODOS LOS ${maxScore} COMPAÑEROS ADIVINADOS!`
            : isPartial
              ? `🎖️ ${score}/${maxScore} compañeros adivinados`
              : `🎯 ${score}/${maxScore} compañeros adivinados`;
        } else {
          statusLine = isFullWin
            ? `🏆 ALL ${maxScore} TEAMMATES NAMED!`
            : isPartial
              ? `🎖️ ${score}/${maxScore} teammates named`
              : `🎯 ${score}/${maxScore} teammates named`;
        }
        break;
      }
      default: {
        titleLine = `⚽ Playmaker: ${fallbackGameName} #${puzzleNum}`;
        if (isEs) {
          statusLine = won
            ? `✅ ${score}/${maxScore} correctos · ❤️ ${lives} vidas`
            : isPartial
              ? `🎖️ ${score}/${maxScore} correctos · ❤️ ${lives} vidas`
              : `❌ ${score}/${maxScore} correctos · ❤️ ${lives} vidas`;
        } else {
          statusLine = won
            ? `✅ ${score}/${maxScore} correct · ❤️ ${lives} left`
            : isPartial
              ? `🎖️ ${score}/${maxScore} correct · ❤️ ${lives} left`
              : `❌ ${score}/${maxScore} correct · ❤️ ${lives} left`;
        }
        break;
      }
    }

    const lines = [titleLine, subLine, emojiGrid, statusLine, challengeLine, `🔗 ${url}`].filter(
      Boolean
    );

    return lines.join('\n');
  }

  function isMobileOrTouchDevice() {
    if (typeof navigator === 'undefined') return false;
    if (typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 0) {
      return true;
    }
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
    const shareUrl = buildShareUrl(opts.url, shareSource, resolvedGameId, resolvedPuzzleNum);

    trackEvent('share', {
      method: 'clipboard',
      shareChannel: shareSource,
      shareUrl: shareUrl,
      extraDetails: `share_channel: ${shareSource}`,
      gameId: resolvedGameId,
      won: opts.won,
      outcome: opts.outcome || (opts.won ? 'win' : opts.isPartial ? 'partial' : 'loss'),
      score: opts.score,
      maxScore: opts.maxScore,
      lives: opts.lives,
    });

    const copiedMsg =
      typeof FootyI18n !== 'undefined' && FootyI18n.t
        ? FootyI18n.t('copied_toast', 'Copied result to clipboard!')
        : 'Copied result to clipboard!';

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard
        .writeText(text)
        .then(() => toast(copiedMsg, 'success'))
        .catch(() => _fallbackShare(text));
    } else {
      _fallbackShare(text);
    }
  }

  /**
   * Shares the canonical game card via native Web Share API on mobile/touch devices,
   * falling back to clipboard copy on desktop, non-abort errors, or when forceClipboard is set.
   */
  let _lastShareTime = 0;
  function share(opts) {
    const now = Date.now();
    if (now - _lastShareTime < 600) return;
    _lastShareTime = now;

    opts = opts || lastEndGameOpts || {};
    const meta = getActiveGameMetadata();
    const resolvedGameId = opts.gameId || meta.gameId;
    const resolvedPuzzleNum = opts.puzzleNum !== undefined ? opts.puzzleNum : meta.puzzleNum;
    const forceClipboard = !!opts.forceClipboard;

    if (
      !forceClipboard &&
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      isMobileOrTouchDevice()
    ) {
      const webShareSource = opts.source || opts.shareSource || 'web_share';
      const fullText = buildShareText(opts, webShareSource);
      const shareUrl = buildShareUrl(opts.url, webShareSource, resolvedGameId, resolvedPuzzleNum);
      const lines = fullText.split('\n');
      const title = lines[0] || 'Playmaker';
      const shareBody =
        lines.length > 1 && lines[lines.length - 1].trim() === shareUrl
          ? lines.slice(0, -1).join('\n').trim()
          : fullText;

      try {
        const sharePromise = navigator.share({
          title,
          text: shareBody,
          url: shareUrl,
        });
        Promise.resolve(sharePromise)
          .then(() => {
            trackEvent('share', {
              method: 'web_share',
              shareChannel: webShareSource,
              shareUrl: shareUrl,
              extraDetails: `share_channel: ${webShareSource}`,
              gameId: resolvedGameId,
              won: opts.won,
              outcome: opts.outcome || (opts.won ? 'win' : opts.isPartial ? 'partial' : 'loss'),
              score: opts.score,
              maxScore: opts.maxScore,
              lives: opts.lives,
            });
          })
          .catch((err) => {
            if (err && err.name === 'AbortError') {
              return;
            }
            _performClipboardShare(
              opts,
              opts.source || opts.shareSource || 'share',
              resolvedGameId,
              resolvedPuzzleNum
            );
          });
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') {
          return;
        }
      }
    }

    const shareSource = opts.source || opts.shareSource || 'share';
    _performClipboardShare(opts, shareSource, resolvedGameId, resolvedPuzzleNum);
  }

  /**
   * Opens WhatsApp with pre-filled share card text.
   */
  let _lastWaTime = 0;
  function shareWhatsApp(opts) {
    const now = Date.now();
    if (now - _lastWaTime < 600) return;
    _lastWaTime = now;

    opts = opts || lastEndGameOpts || {};
    const meta = getActiveGameMetadata();
    const shareSource = 'whatsapp';
    const resolvedGameId = opts.gameId || meta.gameId;
    const resolvedPuzzleNum = opts.puzzleNum !== undefined ? opts.puzzleNum : meta.puzzleNum;
    const text = buildShareText(opts, shareSource);
    const shareUrl = buildShareUrl(opts.url, shareSource, resolvedGameId, resolvedPuzzleNum);

    trackEvent('share', {
      method: 'whatsapp',
      shareChannel: shareSource,
      shareUrl: shareUrl,
      extraDetails: `share_channel: ${shareSource}`,
      gameId: resolvedGameId,
      won: opts.won,
      outcome: opts.outcome || (opts.won ? 'win' : opts.isPartial ? 'partial' : 'loss'),
      score: opts.score,
      maxScore: opts.maxScore,
      lives: opts.lives,
    });

    const waUrl = 'https://api.whatsapp.com/send?text=' + encodeURIComponent(text);
    window.open(waUrl, '_blank', 'noopener,noreferrer');
  }

  function buildEmojiGrid(score, maxScore, won, isPartial = false) {
    const cells = [];
    for (let i = 0; i < maxScore; i++) {
      if (i < score) {
        cells.push('🟩');
      } else if (isPartial) {
        cells.push('🟨');
      } else {
        cells.push('⬛');
      }
    }
    // Group into rows of 5
    const rows = [];
    for (let i = 0; i < cells.length; i += 5) {
      rows.push(cells.slice(i, i + 5).join(''));
    }
    return rows.join('\n');
  }

  function _showManualCopyBox(text) {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return;
    const isEs = isSpanishLocale();
    const promptText =
      typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function'
        ? (() => {
            const val = FootyI18n.t('manual_copy_prompt', {}, isEs ? 'es' : 'en');
            return val && val !== 'manual_copy_prompt'
              ? val
              : isEs
                ? 'Copia tu resultado manualmente:'
                : 'Copy your result manually:';
          })()
        : isEs
          ? 'Copia tu resultado manualmente:'
          : 'Copy your result manually:';

    const modal = document.getElementById('result-modal');
    const modalCard =
      (modal && typeof modal.querySelector === 'function'
        ? modal.querySelector('.fa-modal-card')
        : null) ||
      modal ||
      document.body;

    let box = document.getElementById('fa-manual-copy-box');
    let textarea = document.getElementById('fa-manual-copy-textarea');
    let labelEl = document.getElementById('fa-manual-copy-label');

    if (!box) {
      box = document.createElement('div');
      box.id = 'fa-manual-copy-box';
      box.className = 'fa-manual-copy-box';

      labelEl = document.createElement('label');
      labelEl.id = 'fa-manual-copy-label';
      labelEl.className = 'fa-manual-copy-label';
      if (typeof labelEl.setAttribute === 'function') {
        labelEl.setAttribute('for', 'fa-manual-copy-textarea');
      }

      textarea = document.createElement('textarea');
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

      const bitWrapper = document.getElementById('bit-wrapper');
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
    const ta = document.createElement('textarea');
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
      const copiedMsg =
        typeof FootyI18n !== 'undefined' && FootyI18n.t
          ? FootyI18n.t('copied_toast', 'Copied to clipboard!')
          : 'Copied to clipboard!';
      toast(copiedMsg, 'success');
      return;
    }

    const isEs = isSpanishLocale();
    const failedMsg =
      typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function'
        ? (() => {
            const val = FootyI18n.t('copy_failed_toast', {}, isEs ? 'es' : 'en');
            return val && val !== 'copy_failed_toast'
              ? val
              : isEs
                ? 'No se pudo copiar automáticamente. Copia tu resultado abajo.'
                : 'Could not copy automatically. Copy your result below.';
          })()
        : isEs
          ? 'No se pudo copiar automáticamente. Copia tu resultado abajo.'
          : 'Could not copy automatically. Copy your result below.';
    toast(failedMsg, 'error');
    _showManualCopyBox(text);
  }

  /**
   * Shows a custom toast alert.
   * @param {string} msg
   * @param {'success'|'error'|'info'} [type='info']
   * @param {object} [opts]
   */
  function toast(msg, type = 'info', opts = {}) {
    let container = document.getElementById('fa-toast-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'fa-toast-container';
      document.body.appendChild(container);
    }

    const item = document.createElement('div');
    item.className = `fa-toast-item fa-toast-${type}`;
    item.textContent = msg;

    container.appendChild(item);

    if (!opts || !opts.silentAnnounce) {
      FootyAnnouncer.announce(msg, type === 'error' ? 'assertive' : 'polite');
    }

    // Auto remove after animation finishes
    setTimeout(() => {
      item.style.opacity = '0';
      setTimeout(() => item.remove(), 300);
    }, 2200);
  }

  /**
   * Shows a beautiful theme-aware custom confirmation modal.
   * @param {object} opts
   * @param {string} opts.title
   * @param {string} opts.message
   * @param {string} [opts.confirmText='CONFIRM']
   * @param {string} [opts.cancelText='CANCEL']
   * @param {Function} opts.onConfirm
   * @param {Function} [opts.onCancel]
   */
  function confirmModal(opts) {
    const isEs = typeof FootyI18n !== 'undefined' && FootyI18n.getLang() === 'es';
    const defaultCancel = isEs ? 'CANCELAR' : 'CANCEL';
    const defaultConfirm = isEs ? 'CONFIRMAR' : 'CONFIRM';

    const backdrop = document.createElement('div');
    backdrop.className = 'fa-confirm-backdrop';

    const card = document.createElement('div');
    card.className = 'fa-confirm-card';

    card.innerHTML = `
            <h2 id="fa-confirm-title" class="font-headline text-2xl text-accent uppercase italic tracking-wide mb-2">${opts.title}</h2>
            <p class="text-on-surface-variant text-sm mb-6">${opts.message}</p>
            <div class="flex gap-3 justify-center">
                <button id="fa-confirm-cancel" type="button" class="flex-1 py-2.5 bg-surface-container-high border border-white/10 text-white font-headline text-md uppercase italic rounded-xl hover:bg-surface-container-highest transition-all">
                    ${opts.cancelText || defaultCancel}
                </button>
                <button id="fa-confirm-ok" type="button" class="flex-1 py-2.5 bg-accent text-black font-headline text-md uppercase italic rounded-xl hover:brightness-110 active:scale-95 transition-all">
                    ${opts.confirmText || defaultConfirm}
                </button>
            </div>
        `;

    backdrop.appendChild(card);
    document.body.appendChild(backdrop);

    let closed = false;
    const close = (cb) => {
      if (closed) return;
      closed = true;
      FootyDialog.close(backdrop);
      backdrop.remove();
      if (cb) cb();
    };

    const okBtn = card.querySelector('#fa-confirm-ok') || document.getElementById('fa-confirm-ok');
    const cancelBtn =
      card.querySelector('#fa-confirm-cancel') || document.getElementById('fa-confirm-cancel');
    if (okBtn) okBtn.onclick = () => close(opts.onConfirm);
    if (cancelBtn) cancelBtn.onclick = () => close(opts.onCancel);

    FootyDialog.open(backdrop, {
      labelledBy: 'fa-confirm-title',
      onRequestClose: () => close(opts.onCancel),
    });
  }

  // ── VAR System State ──────────────────────────────────────────
  const varState = {
    checkedPlayers: new Set(),
    tokens: 1, // Player starts with 1 token!
    successfulUses: 0, // Number of successful appeals
    maxSuccess: 3, // Hard cap: max 3 successful reviews per game
  };

  const activeWrongGuessesInstances = new Set();

  function canAppealGuessWithVar(normGuess) {
    if (!normGuess) return false;
    return (
      varState.tokens > 0 &&
      varState.successfulUses < varState.maxSuccess &&
      !varState.checkedPlayers.has(normGuess)
    );
  }

  function refreshAllWrongGuessVarButtons() {
    activeWrongGuessesInstances.forEach((inst) => {
      if (inst && typeof inst.refreshVarButtons === 'function') {
        inst.refreshVarButtons();
      }
    });
  }

  function registerWrongGuessVarAppeal(opts) {
    if (!opts || !opts.guess) return;
    activeWrongGuessesInstances.forEach((inst) => {
      if (inst && typeof inst.setVarAppeal === 'function') {
        inst.setVarAppeal(opts.guess, opts);
      }
    });
  }

  /**
   * Shows a transient right/wrong answer feedback popup with optional VAR review button.
   * @param {object} opts
   * @param {boolean} opts.isCorrect
   * @param {string} opts.title
   * @param {string} opts.message
   * @param {string} [opts.guess]
   * @param {string} [opts.gameId]
   * @param {number} [opts.puzzleNum]
   * @param {string} [opts.theme]
   * @param {string} [opts.context]
   * @param {boolean} [opts.canVar]
   * @param {Function} [opts.onVarAccepted]
   * @param {Function} [opts.onVarRejected]
   */
  function showFeedback(opts) {
    // Clean up any existing feedback cards to avoid stacking
    document.querySelectorAll('.fa-feedback-backdrop').forEach((el) => el.remove());

    const meta = getActiveGameMetadata();
    const gameId = opts.gameId || meta.gameId;
    const isVarSupportedGame = [
      'top_scorers',
      'top_transfers',
      'player_chain',
      'passport_fc',
      'anyone_but',
      'this_and_that',
    ].includes(gameId);
    const normGuess = opts.guess ? normalizeStr(opts.guess) : '';
    const alreadyChecked = normGuess && varState.checkedPlayers.has(normGuess);
    const hasToken = varState.tokens > 0 && varState.successfulUses < varState.maxSuccess;
    const isVarEligibleGuess =
      !opts.isCorrect && opts.canVar !== false && isVarSupportedGame && Boolean(opts.guess);
    const canShowVar = isVarEligibleGuess && !alreadyChecked && hasToken;

    // Dispatch bottom toast for high visibility across mobile & desktop viewports
    // Suppress toast's own announcement so showFeedback speaks exactly once (with optional VAR note)
    const toastMsg = opts.title
      ? `${opts.title} ${opts.message ? '— ' + opts.message : ''}`
      : opts.message || (opts.isCorrect ? 'Correct!' : 'Incorrect!');
    toast(toastMsg, opts.isCorrect ? 'success' : 'error', { silentAnnounce: true });

    let announceMsg = toastMsg;
    if (canShowVar) {
      const isEs = isSpanishLocale();
      const varNote =
        typeof FootyI18n !== 'undefined' && FootyI18n.t
          ? FootyI18n.t('a11y_var_available', 'VAR appeal button available.')
          : isEs
            ? 'Botón de apelación al VAR disponible.'
            : 'VAR appeal button available.';
      announceMsg = /[.!?]$/.test(toastMsg.trim())
        ? `${toastMsg.trim()} ${varNote}`
        : `${toastMsg.trim()}. ${varNote}`;
    }
    FootyAnnouncer.announce(announceMsg, 'polite');

    if (isVarEligibleGuess) {
      registerWrongGuessVarAppeal(Object.assign({}, opts, { gameId }));
    }

    const backdrop = document.createElement('div');
    backdrop.className = 'fa-feedback-backdrop';

    const card = document.createElement('div');
    card.className = 'fa-feedback-card';

    const color = opts.isCorrect ? '#39ff14' : '#ff4d4d';
    const glow = opts.isCorrect ? 'rgba(57, 255, 20, 0.35)' : 'rgba(255, 77, 77, 0.35)';

    card.style.setProperty('--feedback-color', color);
    card.style.setProperty('--feedback-glow', glow);

    const canShowReportIssue = !opts.isCorrect && !canShowVar;
    const tFeedback = (key, fallback) =>
      typeof FootyI18n !== 'undefined' && FootyI18n.t ? FootyI18n.t(key, fallback) : fallback;
    const reportIssueLabel = tFeedback(
      'feedback_report_issue_link',
      isSpanishLocale() ? 'Reportar problema' : 'Report Issue'
    );

    card.innerHTML = `
            <span class="material-symbols-outlined text-4xl shrink-0" style="color: ${color}" aria-hidden="true">
                ${opts.isCorrect ? 'check_circle' : 'cancel'}
            </span>
            <div style="flex: 1;">
                <h4 class="font-headline text-lg uppercase italic tracking-wide" style="color: ${color}; margin: 0; line-height: 1.2;"></h4>
                <p class="text-on-surface-variant text-xs font-semibold" style="margin: 4px 0 0 0; color: #a3a3a3; line-height: 1.3;"></p>
                ${
                  canShowVar
                    ? `
                <div style="margin-top: 8px; display: flex; align-items: center; justify-content: space-between; gap: 8px;">
                    <button id="fa-feedback-var-btn" class="fa-var-btn" type="button">
                        <span class="material-symbols-outlined" style="font-size: 15px;" aria-hidden="true">live_tv</span>
                        <span>${typeof FootyI18n !== 'undefined' && FootyI18n.t ? FootyI18n.t('var_check_btn', 'Check VAR') : 'Check VAR'}</span>
                        <span class="fa-var-badge">${typeof FootyI18n !== 'undefined' && FootyI18n.t ? FootyI18n.t('var_left_badge', { count: 1 }) : '1 left'}</span>
                    </button>
                </div>
                `
                    : canShowReportIssue
                      ? `
                <div>
                    <button id="fa-feedback-report-btn" class="fa-report-issue-link" type="button">
                        <span class="material-symbols-outlined" style="font-size: 14px;" aria-hidden="true">flag</span>
                        <span>${reportIssueLabel}</span>
                    </button>
                </div>
                `
                      : ''
                }
            </div>
        `;
    const feedbackTitleEl = card.querySelector('h4');
    if (feedbackTitleEl) feedbackTitleEl.textContent = opts.title || '';
    const feedbackMsgEl = card.querySelector('p');
    if (feedbackMsgEl) feedbackMsgEl.textContent = opts.message || '';

    backdrop.appendChild(card);
    document.body.appendChild(backdrop);

    let dismissTimer = null;
    const dismissDelay = canShowVar ? 5500 : canShowReportIssue ? 4000 : 1500;

    function dismiss() {
      if (!backdrop.parentNode) return;
      backdrop.style.opacity = '0';
      backdrop.style.transform = 'translate(-50%, -20px)';
      backdrop.style.transition =
        'opacity 0.25s cubic-bezier(0.4, 0, 1, 1), transform 0.25s cubic-bezier(0.4, 0, 1, 1)';
      setTimeout(() => {
        if (backdrop.parentNode) backdrop.remove();
        refreshAllWrongGuessVarButtons();
      }, 250);
    }

    dismissTimer = setTimeout(dismiss, dismissDelay);

    if (canShowVar) {
      const varBtn = card.querySelector('#fa-feedback-var-btn');
      if (varBtn) {
        varBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          clearTimeout(dismissTimer);
          backdrop.remove();
          startVarReview(opts);
        });
      }
    } else if (canShowReportIssue) {
      const reportBtn = card.querySelector('#fa-feedback-report-btn');
      if (reportBtn) {
        reportBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          clearTimeout(dismissTimer);
          backdrop.remove();
          openFeedback({
            category: 'Wrong / Missing Answer',
            guess: opts.guess || '',
            gameId,
            triggerEl: reportBtn,
          });
        });
      }
    }
  }

  /**
   * Triggers the full VAR Review Modal and dispatches Groq Llama 3.3 verification via Google Apps Script.
   * @param {object} opts
   */
  function startVarReview(opts) {
    const meta = getActiveGameMetadata();
    const gameId = opts.gameId || meta.gameId;
    const puzzleNum = opts.puzzleNum !== undefined ? opts.puzzleNum : meta.puzzleNum;
    const puzzleId =
      opts.puzzleId !== undefined
        ? opts.puzzleId
        : opts.contentPuzzleId !== undefined
          ? opts.contentPuzzleId
          : meta.puzzleId !== undefined
            ? meta.puzzleId
            : puzzleNum;
    const normGuess = normalizeStr(opts.guess || '');

    if (!opts.guess) return;

    if (varState.checkedPlayers.has(normGuess)) {
      toast(
        typeof FootyI18n !== 'undefined' && FootyI18n.t
          ? FootyI18n.t('var_already_reviewed', { guess: opts.guess })
          : `"${opts.guess}" was already reviewed by VAR!`,
        'info'
      );
      return;
    }

    if (varState.tokens <= 0 || varState.successfulUses >= varState.maxSuccess) {
      toast(
        typeof FootyI18n !== 'undefined' && FootyI18n.t
          ? FootyI18n.t('var_no_checks_left', 'No VAR checks remaining for this match!')
          : 'No VAR checks remaining for this match!',
        'error'
      );
      return;
    }

    // Consume token while review is in flight
    varState.tokens = 0;
    // Mark this player as reviewed for this match (strictly 1 time per player per game)
    varState.checkedPlayers.add(normGuess);
    refreshAllWrongGuessVarButtons();

    const varT = (key, paramsOrFallback, fallbackStr) => {
      if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function') {
        return FootyI18n.t(key, paramsOrFallback);
      }
      if (typeof fallbackStr === 'string') return fallbackStr;
      return typeof paramsOrFallback === 'string' ? paramsOrFallback : key;
    };

    // Build Loading Modal DOM
    const modalBackdrop = document.createElement('div');
    modalBackdrop.className = 'fa-var-modal-backdrop';

    const modalCard = document.createElement('div');
    modalCard.className = 'fa-var-modal-card';

    modalCard.innerHTML = `
            <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px;">
                <div style="display: flex; align-items: center; gap: 8px;">
                    <span class="material-symbols-outlined" style="color: #39ff14; font-size: 20px;" aria-hidden="true">live_tv</span>
                    <span style="font-family: 'Space Grotesk', monospace; font-size: 0.75rem; font-weight: 700; color: #39ff14; letter-spacing: 0.08em; text-transform: uppercase;">
                        ${varT('var_official_review', 'OFFICIAL VAR REVIEW')}
                    </span>
                </div>
                <span class="fa-var-badge" id="var-modal-badge">${varT('var_in_review_badge', '1 in review')}</span>
            </div>

            <div style="margin-bottom: 14px;">
                <h3 style="font-family: 'Anton', Impact, sans-serif; font-size: 1.5rem; text-transform: uppercase; letter-spacing: 0.03em; margin: 0; line-height: 1.1; color: #ffffff;" id="var-modal-title">
                    ${varT('var_check_in_progress', 'VAR CHECK IN PROGRESS')}
                </h3>
                <p style="margin: 4px 0 0 0; font-size: 0.82rem; color: #a3a3a3;">
                    ${varT('var_appealing', 'Appealing:')} <strong id="var-appeal-guess" style="color: #ffffff;"></strong>
                </p>
            </div>

            <!-- TV Monitor Frame -->
            <div class="fa-var-monitor" id="var-monitor">
                <div class="fa-var-scanlines"></div>
                <div class="fa-var-rec-badge">
                    <span class="fa-var-rec-dot"></span>
                    <span>${varT('var_room_live', 'VAR ROOM / LIVE')}</span>
                </div>
                <img class="fa-var-gif" id="var-gif-img" src="" alt="${varT('var_replay_alt', 'VAR Replay')}" style="display: none;" />
                <div id="var-gif-spinner" style="display: flex; flex-direction: column; align-items: center; gap: 8px; color: #666;">
                    <span class="material-symbols-outlined text-3xl animate-spin" style="color: #39ff14;" aria-hidden="true">rotate_right</span>
                    <span style="font-size: 0.7rem; font-family: 'Space Grotesk', monospace; letter-spacing: 0.05em; color: #888;">${varT('var_loading_replay', 'LOADING REPLAY...')}</span>
                </div>
            </div>

            <!-- Animated Scanline Pulse Bar -->
            <div class="fa-var-pulse-bar" id="var-pulse-bar">
                <div class="fa-var-pulse-bar-fill"></div>
            </div>

            <!-- Status Box / Result Explanation -->
            <div id="var-status-box" style="text-align: center; margin-top: 8px;">
                <p id="var-status-text" style="margin: 0; font-size: 0.8rem; font-weight: 600; color: #a3a3a3; font-family: 'Space Grotesk', monospace; letter-spacing: 0.04em;">
                    ${varT('var_status_connecting', 'CONNECTING TO MATCH OFFICIALS...')}
                </p>
            </div>

            <!-- Action Button -->
            <div id="var-action-container" style="display: none; margin-top: 16px; text-align: center;">
                <button id="var-dismiss-btn" style="width: 100%; padding: 12px; border-radius: 10px; font-weight: 700; font-family: 'Space Grotesk', sans-serif; text-transform: uppercase; letter-spacing: 0.05em; cursor: pointer; transition: all 0.2s;">
                    ${varT('var_continue_match', 'CONTINUE MATCH')}
                </button>
            </div>
        `;

    const appealGuessEl = modalCard.querySelector('#var-appeal-guess');
    if (appealGuessEl) appealGuessEl.textContent = String(opts.guess);

    modalBackdrop.appendChild(modalCard);
    document.body.appendChild(modalBackdrop);

    let varModalClosed = false;
    const dismissVarModal = () => {
      if (varModalClosed) return;
      varModalClosed = true;
      FootyDialog.close(modalBackdrop);
      modalBackdrop.style.opacity = '0';
      modalBackdrop.style.transition = 'opacity 0.2s ease-out';
      setTimeout(() => modalBackdrop.remove(), 200);
    };

    FootyDialog.open(modalBackdrop, {
      labelledBy: 'var-modal-title',
      dismissible: false,
      onRequestClose: dismissVarModal,
    });

    const isEsVar = isSpanishLocale();
    const varStartedMsg =
      typeof FootyI18n !== 'undefined' && FootyI18n.t
        ? FootyI18n.t('a11y_var_started', { guess: opts.guess })
        : isEsVar
          ? `Revisión del VAR iniciada para ${opts.guess}.`
          : `VAR review started for ${opts.guess}.`;
    FootyAnnouncer.announce(varStartedMsg, 'polite');

    // Fetch Giphy GIF using search query 'VAR'
    const gifImg = modalCard.querySelector('#var-gif-img');
    const gifSpinner = modalCard.querySelector('#var-gif-spinner');

    fetchGiphyGif('VAR', (gifUrl) => {
      if (gifUrl && gifImg) {
        gifImg.src = gifUrl;
        gifImg.onload = () => {
          gifImg.style.display = 'block';
          if (gifSpinner) gifSpinner.style.display = 'none';
        };
      }
    });

    // Backup fallback GIF if Giphy search is delayed
    setTimeout(() => {
      if (gifSpinner && gifImg && gifImg.style.display === 'none') {
        gifImg.src = 'https://media.giphy.com/media/3o7TKSjRrfIPjeiVyM/giphy.gif';
        gifImg.style.display = 'block';
        gifSpinner.style.display = 'none';
      }
    }, 2200);

    // Rotating status messages while checking
    const statusMsgs = [
      varT('var_status_connecting', 'CONNECTING TO MATCH OFFICIALS...'),
      varT('var_status_analyzing', 'ANALYZING MULTI-ANGLE REPLAY...'),
      varT('var_status_archive', 'REVIEWING OFFICIAL COMPETITION ARCHIVE...'),
      varT('var_status_pending', 'DECISION PENDING...'),
    ];
    let msgIndex = 0;
    const msgInterval = setInterval(() => {
      msgIndex = (msgIndex + 1) % statusMsgs.length;
      const sEl = modalCard.querySelector('#var-status-text');
      if (sEl && !sEl.dataset.done) {
        sEl.textContent = statusMsgs[msgIndex];
      }
    }, 800);

    // Prepare payload for backend
    const hasConsent = FootyConsent.getConsent() === 'granted';
    const payload = {
      type: 'var_check',
      gameId: gameId,
      puzzleNum: puzzleNum,
      puzzleId: puzzleId,
      theme: opts.theme || '',
      guess: opts.guess,
      context: opts.context || '',
      url: window.location.href,
    };
    if (hasConsent) {
      payload.visitorId = getVisitorId();
      payload.sessionId = getSessionId();
    }

    trackEvent('var_appeal', {
      gameId: gameId,
      puzzleNum: puzzleNum,
      puzzleId: puzzleId,
      guess: opts.guess,
      extraDetails: `theme: ${opts.theme || ''} | context: ${opts.context || ''}`,
    });

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = setTimeout(() => {
      if (controller) controller.abort();
    }, 35000);

    fetch(FEEDBACK_WEBHOOK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify(payload),
      signal: controller ? controller.signal : undefined,
    })
      .then((res) => {
        clearTimeout(timeoutId);
        return res.text();
      })
      .then((text) => {
        clearInterval(msgInterval);
        let data;
        try {
          data = JSON.parse(text);
        } catch (jsonErr) {
          console.warn('[FootyUI] VAR returned non-JSON response:', text);
          data = {
            accepted: false,
            isError: true,
            reason: varT(
              'var_invalid_response',
              'VAR service returned an invalid response. Token restored for retry.'
            ),
          };
        }
        trackEvent('var_decision', {
          gameId: gameId,
          puzzleNum: puzzleNum,
          puzzleId: puzzleId,
          guess: opts.guess,
          isCorrect: data.accepted === true,
          extraDetails: `accepted: ${data.accepted} | reason: ${data.reason || ''} | stat: ${data.stat || ''}`,
        });
        renderDecision(data);
      })
      .catch((err) => {
        clearTimeout(timeoutId);
        console.error('[FootyUI] VAR check request failed:', err);
        clearInterval(msgInterval);
        const isTimeout = err && err.name === 'AbortError';
        trackEvent('var_decision', {
          gameId: gameId,
          puzzleNum: puzzleNum,
          puzzleId: puzzleId,
          guess: opts.guess,
          isCorrect: false,
          extraDetails: isTimeout ? 'error: timeout' : 'error: unable to reach VAR review server',
        });
        renderDecision({
          accepted: false,
          isError: true,
          reason: isTimeout
            ? varT('var_timeout_error', 'VAR review server timed out. Token restored for retry.')
            : varT(
                'var_connection_error',
                'Unable to reach VAR review server. Please check connection. Token restored.'
              ),
        });
      });

    function renderDecision(result) {
      const titleEl = modalCard.querySelector('#var-modal-title');
      const badgeEl = modalCard.querySelector('#var-modal-badge');
      const monitorEl = modalCard.querySelector('#var-monitor');
      const statusTextEl = modalCard.querySelector('#var-status-text');
      const pulseBar = modalCard.querySelector('#var-pulse-bar');
      const actionCont = modalCard.querySelector('#var-action-container');
      let dismissBtn = modalCard.querySelector('#var-dismiss-btn');

      if (statusTextEl) statusTextEl.dataset.done = 'true';
      if (pulseBar) pulseBar.style.display = 'none';

      if (result.accepted) {
        modalCard.classList.add('accepted');
        if (titleEl) {
          titleEl.textContent = varT('var_overruled_title', 'DECISION OVERRULED! ⚽');
          titleEl.style.color = '#39ff14';
        }

        // If correct, refund the token (up to max 3 successful uses)
        varState.successfulUses++;
        if (varState.successfulUses < varState.maxSuccess) {
          varState.tokens = 1; // REFUND TOKEN!
        } else {
          varState.tokens = 0; // Reached max 3 successful appeals
        }
        if (badgeEl)
          badgeEl.textContent = varT(
            'var_left_badge',
            { count: varState.tokens },
            `${varState.tokens} left`
          );

        const tokenStatusNote =
          varState.tokens > 0
            ? varT(
                'var_token_refunded',
                { used: varState.successfulUses, max: varState.maxSuccess },
                `✓ TOKEN REFUNDED (1 VAR AVAILABLE • ${varState.successfulUses}/${varState.maxSuccess} USED)`
              )
            : varT('var_max_reviews_reached', '✓ MAX 3 VAR REVIEWS REACHED (0 LEFT)');

        if (statusTextEl) {
          statusTextEl.textContent = '';
          const box = document.createElement('div');
          box.setAttribute(
            'style',
            'background: rgba(57, 255, 20, 0.12); border: 1px solid rgba(57, 255, 20, 0.35); border-radius: 10px; padding: 12px; margin-top: 8px; text-align: left;'
          );

          const headerRow = document.createElement('div');
          headerRow.setAttribute(
            'style',
            'display: flex; align-items: center; gap: 6px; margin-bottom: 6px;'
          );
          const iconEl = document.createElement('span');
          iconEl.className = 'material-symbols-outlined text-sm';
          iconEl.setAttribute('style', 'color: #39ff14;');
          iconEl.setAttribute('aria-hidden', 'true');
          iconEl.textContent = 'check_circle';
          const headerLabel = document.createElement('span');
          headerLabel.setAttribute(
            'style',
            'color: #39ff14; font-weight: 700; font-size: 0.75rem; text-transform: uppercase;'
          );
          headerLabel.textContent = varT('var_appeal_upheld', 'APPEAL UPHELD — DECISION OVERRULED');
          headerRow.appendChild(iconEl);
          headerRow.appendChild(headerLabel);

          const reasonEl = document.createElement('p');
          reasonEl.setAttribute(
            'style',
            'margin: 0 0 6px 0; color: #e5e2e1; font-size: 0.82rem; line-height: 1.4; font-family: system-ui, sans-serif;'
          );
          reasonEl.textContent =
            result.reason ||
            varT('var_criteria_met', 'Criteria met according to official records.');

          const noteEl = document.createElement('div');
          noteEl.setAttribute(
            'style',
            "font-family: 'Space Grotesk', monospace; font-size: 0.68rem; font-weight: 700; color: #39ff14; letter-spacing: 0.05em; text-transform: uppercase;"
          );
          noteEl.textContent = tokenStatusNote;

          box.appendChild(headerRow);
          box.appendChild(reasonEl);
          box.appendChild(noteEl);
          statusTextEl.appendChild(box);
        }

        if (dismissBtn) {
          dismissBtn.textContent = varT('var_continue_match', 'CONTINUE MATCH');
          dismissBtn.style.background = '#39ff14';
          dismissBtn.style.color = '#000000';
          dismissBtn.style.border = 'none';
          dismissBtn.style.boxShadow = '0 0 15px rgba(57, 255, 20, 0.35)';
        }

        if (opts.onVarAccepted) opts.onVarAccepted(result);

        const acceptedReason =
          result.reason || varT('var_criteria_met', 'Criteria met according to official records.');
        const acceptedAnnouncement =
          typeof FootyI18n !== 'undefined' && FootyI18n.t
            ? FootyI18n.t('a11y_var_accepted', { reason: acceptedReason })
            : isEsVar
              ? `VAR corrige: apelación aceptada. ${acceptedReason}`
              : `VAR overruled: appeal upheld. ${acceptedReason}`;
        FootyAnnouncer.announce(acceptedAnnouncement, 'polite');
      } else if (result.isError) {
        modalCard.classList.add('var-error');
        // Technical error — refund token and unmark player so they can retry
        varState.tokens = 1;
        varState.checkedPlayers.delete(normGuess);
        if (badgeEl) badgeEl.textContent = varT('var_left_badge', { count: 1 }, '1 left');

        if (titleEl) {
          titleEl.textContent = varT('var_unavailable_title', 'VAR UNAVAILABLE');
          titleEl.style.color = '#f59e0b';
          titleEl.style.fontStyle = 'italic';
          titleEl.style.textShadow = '0 0 14px rgba(245, 158, 11, 0.35)';
        }

        if (monitorEl) {
          monitorEl.innerHTML = `
                        <div class="fa-var-scanlines"></div>
                        <div class="fa-var-rec-badge" style="color: #a3a3a3;">
                            <span class="fa-var-rec-dot" style="background: #f59e0b; animation: none;"></span>
                            <span>${varT('var_paused_replay', 'PAUSED • REPLAY')}</span>
                        </div>
                        <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 24px 12px; z-index: 1;">
                            <div style="width: 40px; height: 40px; border-radius: 9999px; background: rgba(255, 255, 255, 0.05); border: 1px solid rgba(255, 255, 255, 0.12); display: flex; align-items: center; justify-content: center; color: #9ca3af;">
                                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                                    <path d="M6 5h4v14H6V5zm8 0h4v14h-4V5z"></path>
                                </svg>
                            </div>
                            <span style="font-family: 'Space Grotesk', monospace; font-size: 0.65rem; font-weight: 700; letter-spacing: 0.12em; color: #737373; text-transform: uppercase;">
                                ${varT('var_signal_interrupted', 'SIGNAL INTERRUPTED')}
                            </span>
                        </div>
                    `;
        }

        if (statusTextEl) {
          statusTextEl.textContent = '';
          const box = document.createElement('div');
          box.setAttribute(
            'style',
            'background: rgba(245, 158, 11, 0.1); border: 1px solid rgba(245, 158, 11, 0.4); border-radius: 12px; padding: 14px; margin-top: 8px; text-align: left;'
          );

          const headingEl = document.createElement('div');
          headingEl.setAttribute(
            'style',
            "font-family: 'Space Grotesk', monospace; color: #f59e0b; font-weight: 700; font-size: 0.75rem; letter-spacing: 0.05em; text-transform: uppercase; margin-bottom: 6px;"
          );
          headingEl.textContent = varT('var_technical_error', 'TECHNICAL ERROR — TOKEN RESTORED');

          const reasonEl = document.createElement('p');
          reasonEl.setAttribute(
            'style',
            'margin: 0 0 8px 0; color: #d4d4d4; font-size: 0.82rem; line-height: 1.45; font-family: system-ui, sans-serif;'
          );
          reasonEl.textContent =
            result.reason ||
            varT(
              'var_timeout_default',
              'VAR review server timed out. Your token has been restored.'
            );

          const noteEl = document.createElement('div');
          noteEl.setAttribute(
            'style',
            "font-family: 'Space Grotesk', monospace; font-size: 0.68rem; font-weight: 700; color: #39ff14; letter-spacing: 0.05em; text-transform: uppercase;"
          );
          noteEl.textContent = varT('var_token_preserved', '1 VAR TOKEN PRESERVED FOR RETRY');

          box.appendChild(headingEl);
          box.appendChild(reasonEl);
          box.appendChild(noteEl);
          statusTextEl.appendChild(box);
        }

        if (actionCont) {
          actionCont.innerHTML = `
                        <div class="fa-var-actions-grid">
                            <button id="var-retry-btn" class="fa-var-retry-btn" type="button">${varT('var_retry_btn', 'RETRY VAR')}</button>
                            <button id="var-dismiss-btn" class="fa-var-close-btn" type="button">${varT('var_close_btn', 'CLOSE')}</button>
                        </div>
                    `;
          const retryBtn = actionCont.querySelector('#var-retry-btn');
          dismissBtn = actionCont.querySelector('#var-dismiss-btn');
          if (retryBtn) {
            retryBtn.onclick = () => {
              if (!varModalClosed) {
                varModalClosed = true;
                FootyDialog.close(modalBackdrop);
              }
              modalBackdrop.remove();
              startVarReview(opts);
            };
          }
        }

        const errorReason =
          result.reason ||
          varT('var_timeout_default', 'VAR review server timed out. Your token has been restored.');
        const errorAnnouncement =
          typeof FootyI18n !== 'undefined' && FootyI18n.t
            ? FootyI18n.t('a11y_var_error', { reason: errorReason })
            : isEsVar
              ? `VAR no disponible. ${errorReason}`
              : `VAR unavailable. ${errorReason}`;
        FootyAnnouncer.announce(errorAnnouncement, 'assertive');
      } else {
        modalCard.classList.add('rejected');
        // If incorrect, DO NOT refund token!
        varState.tokens = 0;
        if (badgeEl) badgeEl.textContent = varT('var_left_badge', { count: 0 }, '0 left');

        if (titleEl) {
          titleEl.textContent = varT('var_decision_stands_title', 'DECISION STANDS ❌');
          titleEl.style.color = '#ff4d4d';
        }

        if (statusTextEl) {
          statusTextEl.textContent = '';
          const box = document.createElement('div');
          box.setAttribute(
            'style',
            'background: rgba(255, 77, 77, 0.1); border: 1px solid rgba(255, 77, 77, 0.3); border-radius: 10px; padding: 14px; margin-top: 8px; text-align: left;'
          );

          const headerRow = document.createElement('div');
          headerRow.setAttribute(
            'style',
            'display: flex; align-items: center; gap: 6px; margin-bottom: 6px;'
          );
          const iconEl = document.createElement('span');
          iconEl.className = 'material-symbols-outlined text-sm';
          iconEl.setAttribute('style', 'color: #ff4d4d;');
          iconEl.setAttribute('aria-hidden', 'true');
          iconEl.textContent = 'cancel';
          const headerLabel = document.createElement('span');
          headerLabel.setAttribute(
            'style',
            'color: #ff4d4d; font-weight: 700; font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.05em;'
          );
          headerLabel.textContent = varT('var_challenge_failed', 'VAR CHALLENGE FAILED');
          headerRow.appendChild(iconEl);
          headerRow.appendChild(headerLabel);

          const reasonEl = document.createElement('p');
          reasonEl.setAttribute(
            'style',
            'margin: 0; color: #e5e2e1; font-size: 0.88rem; line-height: 1.4; font-family: system-ui, sans-serif;'
          );
          reasonEl.textContent =
            result.reason ||
            varT(
              'var_challenge_failed_default',
              'The VAR challenge failed and the decision stands.'
            );

          box.appendChild(headerRow);
          box.appendChild(reasonEl);
          statusTextEl.appendChild(box);
        }

        if (dismissBtn) {
          dismissBtn.textContent = varT('var_close_btn', 'CLOSE');
          dismissBtn.style.background = '#222';
          dismissBtn.style.color = '#fff';
          dismissBtn.style.border = '1px solid rgba(255,255,255,0.15)';
        }

        if (opts.onVarRejected) opts.onVarRejected(result);

        const rejectedReason =
          result.reason ||
          varT('var_challenge_failed_default', 'The VAR challenge failed and the decision stands.');
        const rejectedAnnouncement =
          typeof FootyI18n !== 'undefined' && FootyI18n.t
            ? FootyI18n.t('a11y_var_rejected', { reason: rejectedReason })
            : isEsVar
              ? `VAR confirma: se mantiene la decisión. ${rejectedReason}`
              : `VAR confirmed: decision stands. ${rejectedReason}`;
        FootyAnnouncer.announce(rejectedAnnouncement, 'polite');
      }

      refreshAllWrongGuessVarButtons();

      if (actionCont) actionCont.style.display = 'block';
      FootyDialog.setDismissible(modalBackdrop, true);
      if (dismissBtn) {
        dismissBtn.onclick = dismissVarModal;
        if (typeof dismissBtn.focus === 'function') {
          try {
            dismissBtn.focus({ preventScroll: true });
          } catch (_) {
            dismissBtn.focus();
          }
        }
      }
    }
  }

  // ────────────────────────────────────────────────────────
  // 5. FootyStorage — Namespaced localStorage per game
  // ────────────────────────────────────────────────────────
  /**
   * @param {string} gameId — e.g. "top_transfers"
   */
  function FootyStorage(gameId) {
    const KEY = `footy_v2_${gameId}`;
    const INPROGRESS_KEY = `footy_v2_${gameId}_inprogress`;
    let cachedMainRaw = undefined;
    let cachedMainData = null;
    let cachedInProgressRaw = undefined;
    let cachedInProgressData = null;

    function invalidateMainCache() {
      cachedMainRaw = undefined;
      cachedMainData = null;
    }

    function invalidateInProgressCache() {
      cachedInProgressRaw = undefined;
      cachedInProgressData = null;
    }

    function cloneMainData(d) {
      return {
        played: d.played,
        won: d.won,
        streak: d.streak,
        bestStreak: d.bestStreak,
        lastPlayedDate: d.lastPlayedDate,
        lastPuzzleNum: d.lastPuzzleNum,
        history: Object.assign({}, d.history),
      };
    }

    function load() {
      try {
        const raw = localStorage.getItem(KEY);
        if (cachedMainData !== null && raw === cachedMainRaw) {
          return cloneMainData(cachedMainData);
        }
        if (raw) {
          const parsed = JSON.parse(raw);
          const normalized = {
            played: parsed.played || 0,
            won: parsed.won || 0,
            streak: parsed.streak || 0,
            bestStreak: parsed.bestStreak || 0,
            lastPlayedDate: parsed.lastPlayedDate || null,
            lastPuzzleNum: parsed.lastPuzzleNum !== undefined ? parsed.lastPuzzleNum : null,
            history: parsed.history ? Object.assign({}, parsed.history) : {},
          };
          cachedMainRaw = raw;
          cachedMainData = normalized;
          return cloneMainData(normalized);
        }
        cachedMainRaw = raw;
        cachedMainData = null;
      } catch (_) {
        invalidateMainCache();
      }
      return {
        played: 0,
        won: 0,
        streak: 0,
        bestStreak: 0,
        lastPlayedDate: null,
        lastPuzzleNum: null,
        history: {},
      };
    }

    function save(data) {
      invalidateMainCache();
      try {
        const serialized = JSON.stringify(data);
        localStorage.setItem(KEY, serialized);
        cachedMainRaw = serialized;
        cachedMainData = cloneMainData(data);
      } catch (_) {
        invalidateMainCache();
      }
    }

    function loadInProgressData() {
      try {
        const raw = localStorage.getItem(INPROGRESS_KEY);
        if (cachedInProgressRaw !== undefined && raw === cachedInProgressRaw) {
          return cachedInProgressData;
        }
        if (!raw) {
          cachedInProgressRaw = raw;
          cachedInProgressData = null;
          return null;
        }
        const parsed = JSON.parse(raw);
        cachedInProgressRaw = raw;
        cachedInProgressData = parsed;
        return parsed;
      } catch (_) {
        invalidateInProgressCache();
        return null;
      }
    }

    /** Returns today's ISO date string "YYYY-MM-DD" */
    function todayStr() {
      return new Date().toISOString().slice(0, 10);
    }

    /** Returns true if a history key belongs to a Back-in-Time archive puzzle */
    function isArchiveKey(key) {
      return typeof key === 'string' && key.startsWith('bit_');
    }

    /**
     * Computes whole UTC calendar days between two "YYYY-MM-DD" strings (toDateStr - fromDateStr).
     * Returns null if either input is missing or malformed.
     */
    function utcDayDiff(fromDateStr, toDateStr) {
      if (typeof fromDateStr !== 'string' || typeof toDateStr !== 'string') return null;
      const fromMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fromDateStr);
      const toMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(toDateStr);
      if (!fromMatch || !toMatch) return null;
      const fromMs = Date.UTC(Number(fromMatch[1]), Number(fromMatch[2]) - 1, Number(fromMatch[3]));
      const toMs = Date.UTC(Number(toMatch[1]), Number(toMatch[2]) - 1, Number(toMatch[3]));
      return Math.round((toMs - fromMs) / 86400000);
    }

    /** Returns active streak or 0 if lastPlayedDate is older than yesterday in UTC */
    function getActiveStreak(data) {
      if (!data || !data.streak) return 0;
      const daysSinceLast = utcDayDiff(data.lastPlayedDate, todayStr());
      if (daysSinceLast === null || daysSinceLast > 1) {
        return 0;
      }
      return data.streak;
    }

    /** Returns true if the user has already completed today's puzzle */
    this.hasPlayedToday = () => {
      const d = load();
      const today = todayStr();
      if (d.lastPlayedDate === today) return true;
      for (const k in d.history || {}) {
        if (isArchiveKey(k)) continue;
        if (d.history[k] && d.history[k].date === today) {
          return true;
        }
      }
      return false;
    };

    function resolveTodayResult(d) {
      const today = todayStr();
      if (d.lastPlayedDate === today && d.lastPuzzleNum !== null) {
        const lastKey = String(d.lastPuzzleNum);
        if (!isArchiveKey(lastKey)) {
          const res = d.history[lastKey];
          if (res) return res;
        }
      }
      for (const k in d.history || {}) {
        if (isArchiveKey(k)) continue;
        if (d.history[k] && d.history[k].date === today) {
          return d.history[k];
        }
      }
      return null;
    }

    function resolveTodayStatus(d) {
      const res = resolveTodayResult(d);
      if (res) {
        if (res.won || res.outcome === 'win') {
          return { status: 'won', score: res.score, maxScore: res.maxScore, outcome: 'win' };
        }
        if (res.outcome === 'partial') {
          return {
            status: 'partial',
            score: res.score,
            maxScore: res.maxScore,
            outcome: 'partial',
          };
        }
        return { status: 'loss', score: res.score, maxScore: res.maxScore, outcome: 'loss' };
      }
      const data = loadInProgressData();
      if (data && data.date === todayStr() && data.state) {
        return { status: 'in_progress', state: data.state, puzzleNum: data.puzzleNum };
      }
      return { status: 'unplayed' };
    }

    /** Returns today's completed result if present */
    this.getTodayResult = () => resolveTodayResult(load());

    /** Returns true if this specific puzzleNum is already in history */
    this.hasPlayedPuzzle = (puzzleNum, isBackInTime = false) => {
      const d = load();
      const histKey = isBackInTime ? `bit_${puzzleNum}` : String(puzzleNum);
      const res = d.history[histKey];
      if (!res) return false;
      // Strict date verification: today's puzzle is only already played if recorded today
      if (!isBackInTime && res.date !== todayStr()) {
        return false;
      }
      return true;
    };

    /** Get stored puzzle result or null */
    this.getPuzzleResult = (puzzleNum, isBackInTime = false) => {
      const d = load();
      const histKey = isBackInTime ? `bit_${puzzleNum}` : String(puzzleNum);
      const res = d.history[histKey] || null;
      // Strict date verification: ignore stale results from previous calendar dates or missing dates
      if (res && !isBackInTime && res.date !== todayStr()) {
        return null;
      }
      return res;
    };

    /** Reset a specific puzzle from history (e.g. for replay / practice mode or recovering corrupt state) */
    this.resetPuzzle = (puzzleNum, isBackInTime = false) => {
      const d = load();
      const histKey = isBackInTime ? `bit_${puzzleNum}` : String(puzzleNum);
      if (d.history[histKey]) {
        delete d.history[histKey];
        if (!isBackInTime && String(d.lastPuzzleNum) === String(puzzleNum)) {
          d.lastPlayedDate = null;
          d.lastPuzzleNum = null;
        }
        save(d);
      } else {
        invalidateMainCache();
      }
      return d;
    };

    const ARCHIVE_INPROGRESS_MAX_AGE_DAYS = 14;
    const ARCHIVE_INPROGRESS_MAX_ENTRIES = 10;
    let lastArchiveWriteTs = 0;

    function getArchiveInProgressKey() {
      return `footy_v2_${gameId}_inprogress_bit`;
    }

    function loadArchiveInProgressMap() {
      try {
        const raw = localStorage.getItem(getArchiveInProgressKey());
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
        return parsed;
      } catch (_) {
        return {};
      }
    }

    function saveArchiveInProgressMap(map) {
      try {
        const key = getArchiveInProgressKey();
        const keys = map && typeof map === 'object' ? Object.keys(map) : [];
        if (keys.length === 0) {
          localStorage.removeItem(key);
        } else {
          localStorage.setItem(key, JSON.stringify(map));
        }
      } catch (_) {}
    }

    function pruneArchiveInProgressMap(map) {
      const today = todayStr();
      const validEntries = [];
      for (const k of Object.keys(map || {})) {
        const entry = map[k];
        if (!entry || typeof entry !== 'object' || !entry.state) continue;
        const daysOld = utcDayDiff(entry.date, today);
        if (daysOld === null || daysOld > ARCHIVE_INPROGRESS_MAX_AGE_DAYS) continue;
        const sortTs =
          typeof entry.updatedAt === 'number' && !Number.isNaN(entry.updatedAt)
            ? entry.updatedAt
            : Date.parse(entry.date) || 0;
        validEntries.push({ key: k, entry, sortTs });
      }
      validEntries.sort((a, b) => b.sortTs - a.sortTs);
      const pruned = {};
      const limit = Math.min(validEntries.length, ARCHIVE_INPROGRESS_MAX_ENTRIES);
      for (let i = 0; i < limit; i++) {
        pruned[validEntries[i].key] = validEntries[i].entry;
      }
      return pruned;
    }

    /** Clear any mid-game in-progress state */
    this.clearInProgress = (puzzleNum, isBackInTime = false) => {
      if (isBackInTime) {
        if (puzzleNum === undefined || puzzleNum === null) return;
        const map = loadArchiveInProgressMap();
        const key = String(puzzleNum);
        if (Object.prototype.hasOwnProperty.call(map, key)) {
          delete map[key];
          saveArchiveInProgressMap(map);
        }
        return;
      }
      invalidateInProgressCache();
      try {
        localStorage.removeItem(INPROGRESS_KEY);
        cachedInProgressRaw = null;
        cachedInProgressData = null;
      } catch (_) {
        invalidateInProgressCache();
      }
    };

    /** Save mid-game in-progress state for today's puzzle or a Back-in-Time archive puzzle */
    this.saveInProgress = (puzzleNum, state, isBackInTime = false) => {
      if (this.hasPlayedPuzzle(puzzleNum, isBackInTime)) return;
      if (isBackInTime) {
        if (puzzleNum === undefined || puzzleNum === null) return;
        try {
          const map = loadArchiveInProgressMap();
          const nowTs = Math.max(Date.now(), lastArchiveWriteTs + 1);
          lastArchiveWriteTs = nowTs;
          map[String(puzzleNum)] = {
            puzzleNum: Number(puzzleNum),
            date: todayStr(),
            updatedAt: nowTs,
            state: state,
          };
          saveArchiveInProgressMap(pruneArchiveInProgressMap(map));
        } catch (_) {}
        return;
      }
      invalidateInProgressCache();
      try {
        const payload = {
          puzzleNum: Number(puzzleNum),
          date: todayStr(),
          state: state,
        };
        const serialized = JSON.stringify(payload);
        localStorage.setItem(INPROGRESS_KEY, serialized);
        cachedInProgressRaw = serialized;
        cachedInProgressData = payload;
      } catch (_) {
        invalidateInProgressCache();
      }
    };

    /** Retrieve in-progress state for current or archive puzzle, discarding if stale/mismatched */
    this.getInProgress = (puzzleNum, isBackInTime = false) => {
      if (this.hasPlayedPuzzle(puzzleNum, isBackInTime)) return null;
      if (isBackInTime) {
        if (puzzleNum === undefined || puzzleNum === null) return null;
        try {
          const map = loadArchiveInProgressMap();
          const key = String(puzzleNum);
          const entry = map[key];
          if (!entry || typeof entry !== 'object') return null;
          const daysOld = utcDayDiff(entry.date, todayStr());
          if (daysOld === null || daysOld > ARCHIVE_INPROGRESS_MAX_AGE_DAYS) {
            delete map[key];
            saveArchiveInProgressMap(map);
            return null;
          }
          return entry.state || null;
        } catch (_) {
          return null;
        }
      }
      try {
        const data = loadInProgressData();
        if (!data) return null;
        if (data.date !== todayStr() || Number(data.puzzleNum) !== Number(puzzleNum)) {
          // Stale or different day / different puzzle -> clean up to prevent spoilers
          this.clearInProgress();
          return null;
        }
        return data.state || null;
      } catch (_) {
        return null;
      }
    };

    /** Returns true if there is an active mid-game in-progress session for today */
    this.hasInProgressToday = () => {
      if (this.hasPlayedToday()) return false;
      const data = loadInProgressData();
      return Boolean(data && data.date === todayStr() && data.state);
    };

    /** Returns comprehensive today status: 'won' | 'partial' | 'loss' | 'in_progress' | 'unplayed' */
    this.getTodayStatus = () => resolveTodayStatus(load());

    /** Returns today's status and full stats in a single storage read pass */
    this.getLobbyState = () => {
      const d = load();
      const todayStatus = resolveTodayStatus(d);
      const stats = Object.assign({}, d, { streak: getActiveStreak(d) });
      return { todayStatus, stats };
    };

    /** Record a completed game result */
    this.recordResult = (
      puzzleNum,
      won,
      score,
      maxScore,
      isBackInTime = false,
      outcome = null,
      extra = null
    ) => {
      this.clearInProgress(puzzleNum, isBackInTime);
      const d = load();
      const today = todayStr();
      const histKey = isBackInTime ? `bit_${puzzleNum}` : String(puzzleNum);
      const existing = d.history[histKey];
      if (existing && (isBackInTime || existing.date === today)) {
        return Object.assign({}, d, { streak: getActiveStreak(d) });
      }
      const resolvedOutcome = outcome || (won ? 'win' : 'loss');
      const isPartial = resolvedOutcome === 'partial';

      if (!isBackInTime) {
        const isConsecutiveDay = utcDayDiff(d.lastPlayedDate, today) === 1;
        d.played++;
        if (won) {
          d.won++;
          d.streak = isConsecutiveDay ? d.streak + 1 : 1;
        } else if (isPartial) {
          // Partial success preserves streak only on consecutive UTC days
          d.streak = isConsecutiveDay ? d.streak : 0;
        } else {
          d.streak = 0;
        }
        d.bestStreak = Math.max(d.bestStreak, d.streak);
        d.lastPlayedDate = today;
        d.lastPuzzleNum = puzzleNum;
      }
      // Always record in history (even back-in-time, separately keyed)
      const entry =
        extra && typeof extra === 'object' && !Array.isArray(extra)
          ? Object.assign({}, extra, {
              won,
              outcome: resolvedOutcome,
              score,
              maxScore,
              date: today,
            })
          : { won, outcome: resolvedOutcome, score, maxScore, date: today };
      d.history[histKey] = entry;
      save(d);
      return Object.assign({}, d, { streak: getActiveStreak(d) });
    };

    /** Get full stats object */
    this.getStats = () => {
      const d = load();
      d.streak = getActiveStreak(d);
      return d;
    };

    /** Get streak from stored data */
    this.getStreak = () => getActiveStreak(load());

    /** Get best streak */
    this.getBestStreak = () => load().bestStreak;
  }

  // ────────────────────────────────────────────────────────
  // 6. FootyWrongGuesses — Wrong guess badge renderer
  // ────────────────────────────────────────────────────────
  /**
   * @param {string} sectionId   — ID of the wrapper section (hidden by default)
   * @param {string} containerId — ID of the flex container for badges
   */
  function FootyWrongGuesses(sectionId, containerId) {
    let section = document.getElementById(sectionId);
    let container = document.getElementById(containerId);

    // Auto-correct if arguments were passed in reverse
    if (
      section &&
      typeof sectionId === 'string' &&
      sectionId.includes('container') &&
      typeof containerId === 'string' &&
      containerId.includes('section')
    ) {
      const tmp = section;
      section = container;
      container = tmp;
    }

    const shown = new Set();
    const varAppeals = new Map();
    const badgeElements = new Map();

    function renderBadgeVarButton(badge, norm) {
      if (!badge) return;
      const existingBtn =
        typeof badge.querySelector === 'function' ? badge.querySelector('.fa-wrong-var-btn') : null;
      const appealOpts = varAppeals.get(norm);
      const eligible = Boolean(appealOpts) && canAppealGuessWithVar(norm);

      if (!eligible) {
        if (existingBtn && typeof existingBtn.remove === 'function') existingBtn.remove();
        if (badge.classList) badge.classList.remove('has-var-action');
        return;
      }

      if (badge.classList) badge.classList.add('has-var-action');
      if (existingBtn) return;

      const isEs = typeof FootyI18n !== 'undefined' && FootyI18n.getLang() === 'es';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'fa-wrong-var-btn';
      btn.textContent =
        typeof FootyI18n !== 'undefined' && FootyI18n.t
          ? FootyI18n.t('var_check_btn', 'Check VAR')
          : isEs
            ? 'Revisar VAR'
            : 'Check VAR';
      if (typeof btn.setAttribute === 'function') {
        btn.setAttribute(
          'aria-label',
          typeof FootyI18n !== 'undefined' && FootyI18n.t
            ? FootyI18n.t('var_check_for_aria', { guess: appealOpts.guess })
            : isEs
              ? `Revisar VAR para ${appealOpts.guess}`
              : `Check VAR for ${appealOpts.guess}`
        );
      }
      if (typeof btn.addEventListener === 'function') {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          document.querySelectorAll('.fa-feedback-backdrop').forEach((el) => el.remove());
          const latestOpts = varAppeals.get(norm) || appealOpts;
          if (latestOpts) {
            startVarReview(latestOpts);
          }
        });
      }
      if (typeof badge.appendChild === 'function') {
        badge.appendChild(btn);
      }
    }

    this.has = (text) => {
      if (!text) return false;
      return shown.has(FootyUI.normalizeStr(text));
    };

    this.getAll = () => Array.from(shown);
    this.getGuesses = this.getAll;

    this.setVarAppeal = (text, appealOpts) => {
      if (!text || !appealOpts) return;
      const norm = FootyUI.normalizeStr(text);
      if (!shown.has(norm)) return;
      varAppeals.set(norm, appealOpts);
      renderBadgeVarButton(badgeElements.get(norm), norm);
    };

    this.refreshVarButtons = () => {
      badgeElements.forEach((badge, norm) => {
        renderBadgeVarButton(badge, norm);
      });
    };

    this.restore = (list) => {
      if (Array.isArray(list)) {
        list.forEach((item) => {
          if (item) this.add(item);
        });
      }
    };

    this.add = (text, appealOpts) => {
      const norm = FootyUI.normalizeStr(text);
      if (shown.has(norm)) {
        if (appealOpts) {
          this.setVarAppeal(text, appealOpts);
        }
        return;
      }
      shown.add(norm);
      if (appealOpts) {
        varAppeals.set(norm, appealOpts);
      }

      section?.classList.remove('hidden');
      const badge = document.createElement('span');
      badge.className = 'fa-wrong-badge';
      if (badge.dataset) {
        badge.dataset.guessNorm = norm;
      } else {
        badge._guessNorm = norm;
      }

      if (typeof badge.appendChild === 'function') {
        const nameSpan = document.createElement('span');
        nameSpan.className = 'fa-wrong-badge-name';
        nameSpan.textContent = text;
        badge.appendChild(nameSpan);
      } else {
        badge.textContent = text;
      }

      badgeElements.set(norm, badge);
      renderBadgeVarButton(badge, norm);
      container?.appendChild(badge);
    };

    this.delete = (text) => {
      if (!text) return;
      const norm = FootyUI.normalizeStr(text);
      if (!shown.has(norm)) return;
      shown.delete(norm);
      varAppeals.delete(norm);
      badgeElements.delete(norm);

      if (container) {
        const badges = container.querySelectorAll('.fa-wrong-badge');
        badges.forEach((b) => {
          const badgeNorm =
            (b.dataset && b.dataset.guessNorm) ||
            b._guessNorm ||
            FootyUI.normalizeStr(b.textContent);
          if (badgeNorm === norm) {
            b.remove();
          }
        });
      }
      if (shown.size === 0 && section) {
        section.classList.add('hidden');
      }
    };
    this.remove = this.delete;

    this.clear = () => {
      shown.clear();
      varAppeals.clear();
      badgeElements.clear();
      if (container) container.innerHTML = '';
      section?.classList.add('hidden');
    };

    activeWrongGuessesInstances.add(this);
  }

  // ────────────────────────────────────────────────────────
  // 7. buildBackInTimeLinks — Generate back-in-time hrefs
  // ────────────────────────────────────────────────────────
  /**
   * Generates link objects for the modal's "play past puzzles" section.
   * @param {string} gameId    — e.g. "top_transfers"
   * @param {number} maxDays   — how many past days to offer (default 7)
   * @param {FootyStorage} storage
   * @param {number} [currentPuzzleNum] — current puzzle number
   * @returns {Array<{label, href}>}
   */
  function buildBackInTimeLinks(gameId, maxDays, storage, currentPuzzleNum) {
    maxDays = maxDays || 7;
    const isEs = typeof FootyI18n !== 'undefined' && FootyI18n.getLang() === 'es';
    const enLabels = [
      'Yesterday',
      '2 days ago',
      '3 days ago',
      '4 days ago',
      '5 days ago',
      '6 days ago',
      '7 days ago',
      '8 days ago',
      '9 days ago',
      '10 days ago',
    ];
    const esLabels = [
      'Ayer',
      'Hace 2 días',
      'Hace 3 días',
      'Hace 4 días',
      'Hace 5 días',
      'Hace 6 días',
      'Hace 7 días',
      'Hace 8 días',
      'Hace 9 días',
      'Hace 10 días',
    ];
    const labels = isEs ? esLabels : enLabels;

    const resolvedPuzzleNum =
      typeof currentPuzzleNum === 'number' && currentPuzzleNum > 0
        ? currentPuzzleNum
        : getActiveGameMetadata().puzzleNum;

    const links = [];
    for (let d = 1; d <= maxDays; d++) {
      if (resolvedPuzzleNum > 0) {
        const targetPuzzleNum = resolvedPuzzleNum - d;
        if (targetPuzzleNum < 1) {
          break;
        }
        const label =
          typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function'
            ? (() => {
                const val = FootyI18n.t(
                  'puzzle_pill',
                  { num: targetPuzzleNum },
                  isEs ? 'es' : 'en'
                );
                return val && val !== 'puzzle_pill' ? val : `Puzzle #${targetPuzzleNum}`;
              })()
            : `Puzzle #${targetPuzzleNum}`;
        links.push({
          label,
          href: `${gameId}_p${targetPuzzleNum}.html`,
          gameId,
          daysAgo: d,
        });
      } else {
        const label = labels[d - 1] || (isEs ? `Hace ${d} días` : `${d} days ago`);
        links.push({
          label,
          href: `${gameId}_d${d}.html`,
          gameId,
          daysAgo: d,
        });
      }
    }
    return links;
  }

  // ────────────────────────────────────────────────────────
  // 8. initAccentColor — Set CSS custom properties from hex
  // ────────────────────────────────────────────────────────
  /**
   * Called once per game to wire up the --fa-accent-rgb CSS var
   * so shared components (dropdown hover, badges, etc.) use the
   * game's own accent color without hardcoding it in footy-ui.css.
   * @param {string} hex — e.g. "#39ff14" or "#00f0ff"
   */
  function initAccentColor(hex) {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    document.documentElement.style.setProperty('--fa-accent-rgb', `${r},${g},${b}`);
    document.documentElement.style.setProperty('--fa-accent-glow', `rgba(${r},${g},${b},0.25)`);
  }

  // ────────────────────────────────────────────────────────
  // 9. Utility helpers
  // ────────────────────────────────────────────────────────
  function formatFee(val, transferType) {
    const isEs = typeof FootyI18n !== 'undefined' && FootyI18n.getLang() === 'es';
    const fee = parseFloat(val);
    const typeStr = (transferType || '').toString().trim().toLowerCase();

    if (!isNaN(fee) && fee > 0) {
      const formatted =
        fee >= 1000000
          ? `€${(fee / 1000000).toFixed(1)}M`
          : fee >= 1000
            ? `€${(fee / 1000).toFixed(0)}K`
            : `€${fee}`;
      if (typeStr === 'loan') {
        return isEs ? `${formatted} (Cesión)` : `${formatted} (Loan)`;
      }
      return formatted;
    }

    if (typeStr === 'loan') {
      return isEs ? 'Cesión' : 'Loan';
    }
    if (typeStr === 'return from loan' || typeStr === 'loan return') {
      return isEs ? 'Fin de Cesión' : 'Loan Return';
    }
    if (typeStr === 'transfer' || typeStr === 'free' || typeStr === 'free transfer') {
      return isEs ? 'Traspaso Libre' : 'Free Transfer';
    }
    if (typeStr === 'draft') {
      return isEs ? 'Draft' : 'Draft';
    }

    return isEs ? 'Libre / Cesión' : 'Free / Loan';
  }

  function todayStr() {
    return new Date().toISOString().slice(0, 10);
  }

  // ────────────────────────────────────────────────────────
  // ────────────────────────────────────────────────────────
  // 10. GDPR Cookie Consent & Google Consent Mode v2
  // ────────────────────────────────────────────────────────
  const FootyConsent = {
    STORAGE_KEY: 'playmaker_cookie_consent',
    LEGACY_KEY: 'footy_consent',

    getConsent() {
      try {
        const stored = localStorage.getItem(this.STORAGE_KEY);
        if (stored === 'granted' || stored === 'denied') {
          return stored;
        }
        const legacy = localStorage.getItem(this.LEGACY_KEY);
        if (legacy === 'accepted') {
          localStorage.setItem(this.STORAGE_KEY, 'granted');
          return 'granted';
        }
        if (legacy === 'declined') {
          localStorage.setItem(this.STORAGE_KEY, 'denied');
          return 'denied';
        }
      } catch (e) {}
      return null;
    },

    setConsent(status) {
      const normalized = status === 'granted' ? 'granted' : 'denied';
      try {
        localStorage.setItem(this.STORAGE_KEY, normalized);
        localStorage.setItem(this.LEGACY_KEY, normalized === 'granted' ? 'accepted' : 'declined');
        if (normalized === 'denied') {
          localStorage.removeItem('footy_visitor_id');
        }
      } catch (e) {}

      if (normalized === 'denied') {
        try {
          if (typeof sessionStorage !== 'undefined') {
            sessionStorage.removeItem('footy_session_id');
          }
        } catch (e) {}
        clearAttributionStorage();
      }

      if (typeof window !== 'undefined' && typeof window.gtag === 'function') {
        window.gtag('consent', 'update', {
          ad_storage: normalized,
          ad_user_data: normalized,
          ad_personalization: normalized,
          analytics_storage: normalized,
        });
      }

      if (normalized === 'granted' && typeof trackEvent === 'function') {
        if (!hasTrackedPageView) {
          trackEvent('page_view');
        }
        trackEvent('cookie_consent_decision', { consent_status: normalized });
      }

      this.hideBanner();

      if (typeof FootyI18n !== 'undefined' && typeof toast === 'function') {
        toast(FootyI18n.t('toast_consent_saved', 'Cookie preferences saved! 🍪'), 'success');
      }
    },

    _lastTriggerEl: null,
    _hideTimer: null,
    _resizeHandler: null,

    _syncBannerMetrics(banner) {
      if (!banner || typeof document === 'undefined') return;
      let heightPx = 0;
      if (typeof banner.getBoundingClientRect === 'function') {
        const rect = banner.getBoundingClientRect();
        if (rect && rect.height > 0) {
          if (
            typeof window !== 'undefined' &&
            typeof window.innerHeight === 'number' &&
            window.innerHeight > 0 &&
            typeof rect.top === 'number'
          ) {
            heightPx = Math.max(Math.ceil(rect.height), Math.ceil(window.innerHeight - rect.top));
          } else {
            heightPx = Math.ceil(rect.height);
          }
        }
      }
      if (!heightPx && typeof banner.offsetHeight === 'number' && banner.offsetHeight > 0) {
        heightPx = Math.ceil(banner.offsetHeight);
      }
      if (
        document.documentElement &&
        document.documentElement.style &&
        typeof document.documentElement.style.setProperty === 'function'
      ) {
        document.documentElement.style.setProperty('--fa-consent-height', `${heightPx}px`);
      }
      if (
        document.body &&
        document.body.classList &&
        typeof document.body.classList.add === 'function'
      ) {
        document.body.classList.add('fa-consent-open');
      }
    },

    _clearBannerMetrics() {
      if (typeof document !== 'undefined') {
        if (
          document.documentElement &&
          document.documentElement.style &&
          typeof document.documentElement.style.setProperty === 'function'
        ) {
          document.documentElement.style.setProperty('--fa-consent-height', '0px');
        }
        if (
          document.body &&
          document.body.classList &&
          typeof document.body.classList.remove === 'function'
        ) {
          document.body.classList.remove('fa-consent-open');
        }
      }
      if (
        this._resizeHandler &&
        typeof window !== 'undefined' &&
        typeof window.removeEventListener === 'function'
      ) {
        window.removeEventListener('resize', this._resizeHandler);
        this._resizeHandler = null;
      }
    },

    showBanner(options = {}) {
      const opts = options || {};
      const existing = document.getElementById('fa-cookie-consent-banner');
      if (existing) {
        if (this._hideTimer) {
          clearTimeout(this._hideTimer);
          this._hideTimer = null;
        }
        existing.style.opacity = '';
        existing.style.transform = '';
        this._syncBannerMetrics(existing);
        this._focusAndScrollBanner(existing, opts);
        return;
      }

      const banner = document.createElement('div');
      banner.id = 'fa-cookie-consent-banner';
      banner.className = 'fa-consent-banner';
      banner.setAttribute('role', 'region');
      banner.setAttribute('aria-labelledby', 'fa-consent-title');

      const pathname =
        typeof window !== 'undefined' &&
        window.location &&
        typeof window.location.pathname === 'string'
          ? window.location.pathname
          : '';
      const isEsPath = pathname === '/es' || pathname.startsWith('/es/');
      const isEs = typeof FootyI18n !== 'undefined' ? FootyI18n.getLang() === 'es' : isEsPath;
      const privacyPath = isEs ? '/es/privacy.html' : '/privacy.html';
      const termsPath = isEs ? '/es/terms.html' : '/terms.html';
      const legalHreflang = '';
      const legalLangCue = '';

      const t = (key, fallback) =>
        typeof FootyI18n !== 'undefined' ? FootyI18n.t(key, fallback) : fallback;

      const title = t('cookie_consent_title', 'COOKIE PREFERENCES');
      const msg = t('cookie_consent_msg', 'We use cookies for gameplay analytics.');
      const privacyText = t('cookie_privacy_link', 'Privacy Policy');
      const termsText = t('cookie_terms_link', 'Terms');
      const declineText = t('cookie_consent_decline', 'DECLINE');
      const acceptText = t('cookie_consent_accept', 'ACCEPT ALL');

      banner.innerHTML = `
                <div class="fa-consent-content">
                    <h2 id="fa-consent-title" tabindex="-1" class="sr-only">${title}</h2>
                    <div class="fa-consent-copy">
                        <span class="material-symbols-outlined text-accent fa-consent-icon select-none" aria-hidden="true">cookie</span>
                        <p class="fa-consent-text">
                            ${msg}
                            <a href="${privacyPath}"${legalHreflang} class="text-accent underline hover:brightness-110 transition-colors">${privacyText}${legalLangCue}</a>
                            <span class="text-white/30" aria-hidden="true">&middot;</span>
                            <a href="${termsPath}"${legalHreflang} class="text-accent underline hover:brightness-110 transition-colors">${termsText}${legalLangCue}</a>
                        </p>
                    </div>
                    <div class="fa-consent-actions">
                        <button id="fa-consent-decline" type="button" class="fa-consent-btn bg-surface-container-high border border-white/10 hover:border-white/20 text-on-surface-variant hover:text-white rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer">
                            ${declineText}
                        </button>
                        <button id="fa-consent-accept" type="button" class="fa-consent-btn bg-accent text-black font-bold uppercase tracking-wider rounded-xl text-xs hover:brightness-110 active:scale-95 transition-all shadow-lg shadow-accent/20 cursor-pointer">
                            ${acceptText}
                        </button>
                    </div>
                </div>
            `;

      if (document.body && typeof document.body.appendChild === 'function') {
        document.body.appendChild(banner);
      }

      this._syncBannerMetrics(banner);
      if (typeof window !== 'undefined') {
        if (typeof window.requestAnimationFrame === 'function') {
          window.requestAnimationFrame(() => {
            const liveBanner = document.getElementById('fa-cookie-consent-banner');
            if (liveBanner) this._syncBannerMetrics(liveBanner);
          });
        }
        if (typeof window.addEventListener === 'function') {
          if (this._resizeHandler && typeof window.removeEventListener === 'function') {
            window.removeEventListener('resize', this._resizeHandler);
          }
          this._resizeHandler = () => {
            const liveBanner = document.getElementById('fa-cookie-consent-banner');
            if (liveBanner) this._syncBannerMetrics(liveBanner);
          };
          window.addEventListener('resize', this._resizeHandler);
        }
      }

      const acceptBtn = document.getElementById('fa-consent-accept');
      if (acceptBtn) {
        acceptBtn.addEventListener('click', () => {
          this.setConsent('granted');
        });
      }

      const declineBtn = document.getElementById('fa-consent-decline');
      if (declineBtn) {
        declineBtn.addEventListener('click', () => {
          this.setConsent('denied');
        });
      }

      this._focusAndScrollBanner(banner, opts);
    },

    _focusAndScrollBanner(banner, opts) {
      if (!banner || !opts) return;
      if (opts.focus) {
        const focusTarget =
          (typeof banner.querySelector === 'function'
            ? banner.querySelector('#fa-consent-decline') ||
              banner.querySelector('#fa-consent-accept') ||
              banner.querySelector('#fa-consent-title')
            : null) ||
          document.getElementById('fa-consent-decline') ||
          document.getElementById('fa-consent-accept') ||
          document.getElementById('fa-consent-title');
        if (focusTarget && typeof focusTarget.focus === 'function') {
          try {
            focusTarget.focus({ preventScroll: true });
          } catch (e) {
            focusTarget.focus();
          }
        }
      }
    },

    hideBanner() {
      const el = document.getElementById('fa-cookie-consent-banner');
      const triggerEl = this._lastTriggerEl;
      this._lastTriggerEl = null;
      this._clearBannerMetrics();

      if (el) {
        const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
        const focusWasInside = Boolean(
          activeEl &&
          (activeEl === el || (typeof el.contains === 'function' && el.contains(activeEl)))
        );

        if (triggerEl && triggerEl.isConnected !== false && typeof triggerEl.focus === 'function') {
          try {
            triggerEl.focus();
          } catch (e) {}
        } else if (focusWasInside && typeof document.querySelector === 'function') {
          const mainEl = document.querySelector('main');
          if (mainEl && typeof mainEl.focus === 'function') {
            if (typeof mainEl.hasAttribute === 'function' && !mainEl.hasAttribute('tabindex')) {
              mainEl.setAttribute('tabindex', '-1');
            }
            try {
              mainEl.focus({ preventScroll: true });
            } catch (e) {
              mainEl.focus();
            }
          }
        }

        el.style.opacity = '0';
        el.style.transform = 'translateY(16px)';
        if (this._hideTimer) {
          clearTimeout(this._hideTimer);
        }
        this._hideTimer = setTimeout(() => {
          this._hideTimer = null;
          if (typeof el.remove === 'function') {
            el.remove();
          }
        }, 200);
      }
    },

    bindSettingsTriggers() {
      if (typeof document === 'undefined') return;
      document.querySelectorAll('[data-action="open-cookie-settings"]').forEach((btn) => {
        btn.removeEventListener('click', this._onTriggerClick);
        btn.addEventListener('click', this._onTriggerClick);
      });
    },

    _onTriggerClick(e) {
      if (e && e.preventDefault) e.preventDefault();
      FootyConsent._lastTriggerEl =
        e && e.currentTarget
          ? e.currentTarget
          : typeof document !== 'undefined'
            ? document.activeElement
            : null;
      FootyConsent.showBanner({ focus: true, scrollIntoView: true });
    },
  };

  function initAnalyticsAndConsent() {
    const consent = FootyConsent.getConsent();
    if (consent !== 'denied') {
      captureLandingAttribution();
    }
    if (!consent) {
      FootyConsent.showBanner();
    } else {
      if (typeof window !== 'undefined' && typeof window.gtag === 'function') {
        window.gtag('consent', 'update', {
          ad_storage: consent,
          ad_user_data: consent,
          ad_personalization: consent,
          analytics_storage: consent,
        });
      }
    }
    FootyConsent.bindSettingsTriggers();

    // Error tracking catcher (anonymous exception logging)
    if (typeof window !== 'undefined') {
      window.addEventListener('error', function (event) {
        if (FootyConsent.getConsent() === 'granted' && window.gtag) {
          window.gtag('event', 'exception', {
            description: event.message + ' at ' + event.filename + ':' + event.lineno,
            fatal: true,
          });
        }
      });

      window.addEventListener('unhandledrejection', function (event) {
        if (FootyConsent.getConsent() === 'granted' && window.gtag) {
          window.gtag('event', 'exception', {
            description:
              'Unhandled Promise: ' +
              (event.reason ? event.reason.message || event.reason : 'unknown'),
            fatal: false,
          });
        }
      });
    }
  }

  // ── Visitor & Session Identification ─────────────────────
  function getVisitorId() {
    if (FootyConsent.getConsent() !== 'granted') {
      return null;
    }
    let vid = null;
    try {
      vid = localStorage.getItem('footy_visitor_id');
    } catch (_) {}
    if (!vid) {
      vid =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : 'v_' + Math.random().toString(36).substring(2, 11) + Date.now().toString(36);
      try {
        localStorage.setItem('footy_visitor_id', vid);
      } catch (_) {}
    }
    return vid;
  }

  function getSessionId() {
    if (FootyConsent.getConsent() !== 'granted') {
      return null;
    }
    let sid = null;
    try {
      if (typeof sessionStorage !== 'undefined') {
        sid = sessionStorage.getItem('footy_session_id');
      }
    } catch (_) {}
    if (!sid) {
      sid =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : 's_' + Math.random().toString(36).substring(2, 11) + Date.now().toString(36);
      try {
        if (typeof sessionStorage !== 'undefined') {
          sessionStorage.setItem('footy_session_id', sid);
        }
      } catch (_) {}
    }
    return sid;
  }

  // ── Feedback System ──────────────────────────────────────
  function classifyNonGameRoute(pathname) {
    if (!pathname || typeof pathname !== 'string') return 'lobby';
    let normalized = pathname.trim().toLowerCase();
    if (!normalized) return 'lobby';
    if (!normalized.startsWith('/')) normalized = '/' + normalized;
    normalized = normalized.replace(/\/{2,}/g, '/');

    if (
      normalized === '/' ||
      normalized === '/index.html' ||
      normalized === '/es' ||
      normalized === '/es/' ||
      normalized === '/es/index.html'
    ) {
      return 'lobby';
    }

    const stripped = normalized.startsWith('/es/') ? normalized.slice(3) : normalized;

    if (
      stripped === '/guides' ||
      stripped.startsWith('/guides/') ||
      stripped === '/guias' ||
      stripped.startsWith('/guias/')
    ) {
      return 'guides';
    }
    if (
      stripped === '/leagues' ||
      stripped.startsWith('/leagues/') ||
      stripped === '/ligas' ||
      stripped.startsWith('/ligas/')
    ) {
      return 'leagues';
    }
    if (
      stripped === '/answers' ||
      stripped.startsWith('/answers/') ||
      stripped === '/respuestas' ||
      stripped.startsWith('/respuestas/')
    ) {
      return 'answers';
    }
    if (stripped === '/trivia' || stripped.startsWith('/trivia/')) {
      return 'trivia';
    }

    const cleanStandalone = stripped.replace(/\/+$/, '');
    if (cleanStandalone === '/contact' || cleanStandalone === '/contact.html') return 'contact';
    if (cleanStandalone === '/report-bug' || cleanStandalone === '/report-bug.html')
      return 'report_bug';
    if (cleanStandalone === '/about' || cleanStandalone === '/about.html') return 'about';
    if (cleanStandalone === '/privacy' || cleanStandalone === '/privacy.html') return 'privacy';
    if (cleanStandalone === '/terms' || cleanStandalone === '/terms.html') return 'terms';
    if (cleanStandalone === '/marketing' || cleanStandalone === '/marketing.html')
      return 'marketing';
    if (cleanStandalone === '/404' || cleanStandalone === '/404.html') return '404';

    return 'lobby';
  }

  function getActiveGameMetadata() {
    const path =
      typeof window !== 'undefined' &&
      window.location &&
      typeof window.location.pathname === 'string'
        ? window.location.pathname
        : '';
    const gameIdMatch = path.match(/\/games\/([a-zA-Z0-9_-]+?)(?:_(?:d|p)\d+)?\.html/);
    const gameId = gameIdMatch ? gameIdMatch[1] : classifyNonGameRoute(path);
    const isBackInTime = /_(?:d|p)\d+\.html$/.test(path);
    const locale = path === '/es' || path.startsWith('/es/') ? 'es' : 'en';

    let puzzleNum = 0;
    let puzzleId = 0;
    const permMatch = path.match(/_p(\d+)\.html$/);
    if (permMatch) {
      puzzleNum = parseInt(permMatch[1], 10);
    }
    const badgeEl = document.getElementById('puzzle-badge');
    if (badgeEl) {
      const badgeText = badgeEl.textContent || '';
      const numMatch = badgeText.match(/#(\d+)/);
      if (numMatch) {
        puzzleNum = parseInt(numMatch[1], 10);
      }
    }
    if (typeof window !== 'undefined') {
      if (typeof window.PUZZLE_NUMBER !== 'undefined') {
        puzzleNum = window.PUZZLE_NUMBER;
      } else if (typeof PUZZLE_NUMBER !== 'undefined') {
        puzzleNum = PUZZLE_NUMBER;
      }
      if (typeof window.PUZZLE_ID !== 'undefined') {
        puzzleId = window.PUZZLE_ID;
      } else if (typeof PUZZLE_ID !== 'undefined') {
        puzzleId = PUZZLE_ID;
      }
    }
    if (!puzzleId) {
      puzzleId = puzzleNum;
    }
    return { gameId, isBackInTime, locale, puzzleNum, puzzleId };
  }

  function getActiveLocale(params = {}) {
    if (params && typeof params.locale === 'string' && params.locale.trim()) {
      return params.locale.trim().toLowerCase();
    }
    try {
      if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.getLang === 'function') {
        const lang = FootyI18n.getLang();
        if (lang) return String(lang).trim().toLowerCase();
      }
    } catch (_) {}
    if (
      typeof window !== 'undefined' &&
      window.location &&
      typeof window.location.pathname === 'string'
    ) {
      const p = window.location.pathname;
      if (p === '/es' || p.startsWith('/es/')) return 'es';
    }
    if (
      typeof document !== 'undefined' &&
      document.documentElement &&
      document.documentElement.lang
    ) {
      const docLang = String(document.documentElement.lang).trim().toLowerCase();
      if (docLang) return docLang.slice(0, 2);
    }
    return 'en';
  }

  const GAME_START_TRIGGER_EVENTS = new Set(['guess', 'hint', 'skip', 'give_up', 'extra_life']);
  let hasTrackedPageView = false;
  let hasTrackedGameStart = false;
  let hasRestoredCompletedPuzzle = false;

  function isInteractiveControlDisabled(el) {
    if (!el) return true;
    if (el.disabled === true) return true;
    if (typeof el.hasAttribute === 'function' && el.hasAttribute('disabled')) return true;
    if (typeof el.getAttribute === 'function' && el.getAttribute('aria-disabled') === 'true')
      return true;
    return false;
  }

  function detachGameStartListeners() {
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('click', detectGameStart, true);
      document.removeEventListener('keydown', detectGameStart, true);
    }
  }

  function trackEvent(eventName, params = {}) {
    if (FootyConsent.getConsent() !== 'granted') {
      return;
    }

    if (!FEEDBACK_WEBHOOK_URL || FEEDBACK_WEBHOOK_URL.includes('XXXX')) {
      return;
    }

    params = params && typeof params === 'object' ? params : {};

    if (typeof window !== 'undefined' && window.location) {
      const host = window.location.hostname;
      const path = window.location.pathname;

      // Only track production events from the official domain
      if (host !== 'playmaker.best' && host !== 'www.playmaker.best') {
        return;
      }

      // Never track template files or invalid paths
      if (path.includes('/templates/') || path.endsWith('_template.html')) {
        return;
      }
    }

    if (eventName === 'page_view') {
      hasTrackedPageView = true;
    }

    if (eventName === 'game_start') {
      if (hasTrackedGameStart) {
        return;
      }
      hasTrackedGameStart = true;
      detachGameStartListeners();
    } else if (GAME_START_TRIGGER_EVENTS.has(eventName) && !hasTrackedGameStart) {
      const startParams = {};
      if (params.gameId !== undefined) startParams.gameId = params.gameId;
      if (params.puzzleNum !== undefined) startParams.puzzleNum = params.puzzleNum;
      if (params.puzzleId !== undefined) startParams.puzzleId = params.puzzleId;
      if (params.contentPuzzleId !== undefined)
        startParams.contentPuzzleId = params.contentPuzzleId;
      if (params.locale !== undefined) startParams.locale = params.locale;
      if (params.isBackInTime !== undefined) startParams.isBackInTime = params.isBackInTime;
      trackEvent('game_start', startParams);
    }

    const meta = getActiveGameMetadata();
    const attribution = getAttributionContext();
    const urlSource = attribution.urlSource;
    const utmMedium = attribution.utmMedium;
    const utmCampaign = attribution.utmCampaign;
    const shareChannel = params.shareChannel || params.share_channel || '';
    const locale = getActiveLocale(params);

    let extraDetails = params.extraDetails || '';
    if (urlSource && !extraDetails.includes('source:')) {
      extraDetails = extraDetails
        ? `${extraDetails} | source: ${urlSource}`
        : `source: ${urlSource}`;
    }
    if (params.method && !extraDetails.includes('method:')) {
      extraDetails = extraDetails
        ? `${extraDetails} | method: ${params.method}`
        : `method: ${params.method}`;
    }

    const puzzleNum = params.puzzleNum !== undefined ? params.puzzleNum : meta.puzzleNum;
    const puzzleId =
      params.puzzleId !== undefined
        ? params.puzzleId
        : params.contentPuzzleId !== undefined
          ? params.contentPuzzleId
          : meta.puzzleId !== undefined
            ? meta.puzzleId
            : puzzleNum;

    const payload = {
      type: 'event',
      eventName: eventName,
      visitorId: getVisitorId(),
      sessionId: getSessionId(),
      gameId: params.gameId || params.game_id || meta.gameId,
      puzzleNum: puzzleNum,
      puzzleId: puzzleId,
      score: params.score,
      maxScore: params.maxScore,
      lives: params.lives !== undefined ? params.lives : params.livesLeft,
      won: params.won,
      outcome: params.outcome !== undefined ? params.outcome : undefined,
      locale: locale,
      isCorrect:
        params.isCorrect !== undefined
          ? params.isCorrect
          : params.correct !== undefined
            ? params.correct
            : undefined,
      guess: params.guess !== undefined ? params.guess : undefined,
      step:
        params.step !== undefined
          ? params.step
          : params.slot !== undefined
            ? params.slot
            : undefined,
      target: params.target !== undefined ? params.target : undefined,
      isBackInTime: params.isBackInTime !== undefined ? params.isBackInTime : meta.isBackInTime,
      extraDetails: extraDetails,
      url: window.location.href,
      urlSource: urlSource,
      source: urlSource,
      trafficSource: urlSource,
      utmMedium: utmMedium,
      utmCampaign: utmCampaign,
      referrer: typeof document !== 'undefined' ? document.referrer || '' : '',
      method: params.method || '',
      shareUrl: params.shareUrl || '',
      timestamp: new Date().toISOString(),
    };

    if (shareChannel) payload.shareChannel = shareChannel;
    if (params.consent_status !== undefined) payload.consent_status = params.consent_status;
    if (params.from_game !== undefined) payload.from_game = params.from_game;
    if (params.to_game !== undefined) payload.to_game = params.to_game;
    if (params.daily_completed !== undefined) payload.daily_completed = params.daily_completed;
    if (params.target_status !== undefined) payload.target_status = params.target_status;
    if (params.sort_rank !== undefined) payload.sort_rank = params.sort_rank;
    if (params.card_status !== undefined) payload.card_status = params.card_status;
    if (params.days_ago !== undefined) payload.days_ago = params.days_ago;
    if (params.streak !== undefined) payload.streak = params.streak;
    if (params.is_returning_player !== undefined)
      payload.is_returning_player = params.is_returning_player;
    if (params.source_locale !== undefined) payload.source_locale = params.source_locale;
    if (params.target_locale !== undefined) payload.target_locale = params.target_locale;

    // Bridge to Google Analytics 4 (gtag)
    // Skip manual page_view forwarding because gtag("config", "G-8BC1041NX3")
    // already emits an automatic GA4 page_view on every public page load.
    if (
      eventName !== 'page_view' &&
      typeof window !== 'undefined' &&
      typeof window.gtag === 'function'
    ) {
      try {
        const gtagParams = {
          game_id: payload.gameId,
          puzzle_id: payload.puzzleId,
          puzzle_num: payload.puzzleNum,
          won: payload.won,
          outcome: payload.outcome,
          locale: payload.locale,
          score: payload.score,
          max_score: payload.maxScore,
          lives: payload.lives,
          is_correct: payload.isCorrect,
          is_back_in_time: payload.isBackInTime,
          traffic_source: payload.trafficSource,
          method: payload.method,
          extra_details: payload.extraDetails,
        };
        if (payload.utmMedium) gtagParams.utm_medium = payload.utmMedium;
        if (payload.utmCampaign) gtagParams.utm_campaign = payload.utmCampaign;
        if (payload.shareChannel) gtagParams.share_channel = payload.shareChannel;
        if (payload.consent_status !== undefined)
          gtagParams.consent_status = payload.consent_status;
        if (payload.from_game !== undefined) gtagParams.from_game = payload.from_game;
        if (payload.to_game !== undefined) gtagParams.to_game = payload.to_game;
        if (payload.daily_completed !== undefined)
          gtagParams.daily_completed = payload.daily_completed;
        if (payload.target_status !== undefined) gtagParams.target_status = payload.target_status;
        if (payload.sort_rank !== undefined) gtagParams.sort_rank = payload.sort_rank;
        if (payload.card_status !== undefined) gtagParams.card_status = payload.card_status;
        if (payload.days_ago !== undefined) gtagParams.days_ago = payload.days_ago;
        if (payload.streak !== undefined) gtagParams.streak = payload.streak;
        if (payload.is_returning_player !== undefined)
          gtagParams.is_returning_player = payload.is_returning_player;
        if (payload.source_locale !== undefined) gtagParams.source_locale = payload.source_locale;
        if (payload.target_locale !== undefined) gtagParams.target_locale = payload.target_locale;
        window.gtag('event', eventName, gtagParams);
      } catch (gtagErr) {
        // Ignore analytics dispatch errors
      }
    }

    if (!FEEDBACK_WEBHOOK_URL || FEEDBACK_WEBHOOK_URL.includes('XXXX')) {
      return;
    }

    fetch(FEEDBACK_WEBHOOK_URL, {
      method: 'POST',
      mode: 'no-cors',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    }).catch((err) => {
      console.error('[FootyUI] Event tracking error:', err);
    });
  }

  // ── Global Puzzle Overrides (Real-time Cloud Sync) ───────
  function sanitizeOverrideText(value, maxLen = 300) {
    if (value === null || value === undefined) return '';
    let str = String(value);
    str = str.replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '');
    str = str.replace(/<[^>]*>/g, '');
    str = str.replace(/[<>]/g, '');
    // eslint-disable-next-line no-control-regex
    str = str.replace(/[\r\n\t]+/g, ' ').replace(/[\u0000-\u001F\u007F]/g, '');
    str = str.replace(/\s{2,}/g, ' ').trim();
    if (maxLen > 0 && str.length > maxLen) {
      str = str.slice(0, maxLen).trim();
    }
    return str;
  }

  function sanitizeOverrideRecord(ov) {
    if (!ov || typeof ov !== 'object') return null;
    const sanitized = {
      gameId: sanitizeOverrideText(ov.gameId, 64),
      puzzleNum: Number.isFinite(Number(ov.puzzleNum)) ? parseInt(ov.puzzleNum, 10) : 0,
      player_name: sanitizeOverrideText(ov.player_name, 150),
      stat: sanitizeOverrideText(ov.stat, 120),
      fee_amount: Number(ov.fee_amount) || 0,
      year: sanitizeOverrideText(ov.year, 32),
      from_club: sanitizeOverrideText(ov.from_club, 120),
      to_club: sanitizeOverrideText(ov.to_club, 120),
      club: sanitizeOverrideText(ov.club, 120),
      goals: parseInt(ov.goals, 10) || 0,
      appearances: sanitizeOverrideText(ov.appearances, 32),
      nationality: sanitizeOverrideText(ov.nationality, 80),
      reason: sanitizeOverrideText(ov.reason, 400),
    };
    if (ov.table_number !== undefined) {
      sanitized.table_number = parseInt(ov.table_number, 10) || 0;
    }
    if (Array.isArray(ov.table_numbers)) {
      sanitized.table_numbers = ov.table_numbers
        .map((n) => parseInt(n, 10) || 0)
        .filter((n) => n > 0);
    }
    return sanitized;
  }

  function sanitizeOverrideList(list) {
    if (!Array.isArray(list)) return [];
    return list.map(sanitizeOverrideRecord).filter(Boolean);
  }

  async function syncPuzzleOverrides(gameId, puzzleNum, onApply) {
    if (!gameId || !puzzleNum || !FEEDBACK_WEBHOOK_URL) return;

    const cacheKey = `fa_overrides_${gameId}_${puzzleNum}`;
    const cacheTimeKey = `fa_overrides_time_${gameId}_${puzzleNum}`;
    const now = Date.now();

    // 1. Check local cache (valid for 15 minutes)
    let hasFreshCache = false;
    let cachedOverrides = [];
    try {
      const cached = localStorage.getItem(cacheKey);
      const cachedTime = parseInt(localStorage.getItem(cacheTimeKey) || '0', 10);
      if (cached && cachedTime > 0 && now - cachedTime < 15 * 60 * 1000) {
        const rawParsed = JSON.parse(cached);
        if (Array.isArray(rawParsed)) {
          cachedOverrides = sanitizeOverrideList(rawParsed);
          hasFreshCache = true;
        }
      }
    } catch (e) {}

    if (hasFreshCache) {
      if (cachedOverrides.length > 0 && typeof onApply === 'function') {
        try {
          onApply(cachedOverrides);
        } catch (applyErr) {
          console.debug('[FootyUI] Cached overrides apply error:', applyErr);
        }
      }
      return;
    }

    // 2. Fetch fresh overrides from Apps Script backend
    try {
      const url = `${FEEDBACK_WEBHOOK_URL}?action=get_overrides&gameId=${encodeURIComponent(gameId)}&puzzleNum=${encodeURIComponent(puzzleNum)}`;
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        if (data.status === 'success' && Array.isArray(data.overrides)) {
          const sanitizedOverrides = sanitizeOverrideList(data.overrides);
          try {
            localStorage.setItem(cacheKey, JSON.stringify(sanitizedOverrides));
            localStorage.setItem(cacheTimeKey, now.toString());
          } catch (storageErr) {}
          if (sanitizedOverrides.length > 0 && typeof onApply === 'function') {
            onApply(sanitizedOverrides);
          }
        }
      }
    } catch (err) {
      // Non-blocking background sync
      console.debug('[FootyUI] Cloud overrides sync error:', err);
    }
  }

  let openFeedbackModalHandler = null;

  function getGameDisplayName(gameId) {
    if (!gameId || gameId === 'lobby') return '';
    const entry = Array.isArray(GAMES_REGISTRY)
      ? GAMES_REGISTRY.find((g) => g.id === gameId)
      : null;
    if (entry) {
      if (typeof FootyI18n !== 'undefined' && FootyI18n.t) {
        return FootyI18n.t(entry.nameKey, entry.defaultName);
      }
      return entry.defaultName;
    }
    return gameId.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }

  async function submitFeedbackPayload(rawPayload) {
    const isEs = isSpanishLocale();
    const host = window.location.hostname;
    const path = window.location.pathname;
    if (host !== 'playmaker.best' && host !== 'www.playmaker.best') {
      toast(
        isEs
          ? 'Los comentarios solo se envían en el sitio oficial.'
          : 'Feedback is only submitted on the live site.',
        'info'
      );
      return { skipped: true, reason: 'non_production_host' };
    }
    if (path.includes('/templates/') || path.endsWith('_template.html')) {
      return { skipped: true, reason: 'template_path' };
    }

    const hasConsent = FootyConsent.getConsent() === 'granted';
    const payload = Object.assign(
      {
        type: 'feedback',
        url: window.location.href,
        timestamp: new Date().toISOString(),
      },
      rawPayload
    );

    if (hasConsent) {
      payload.visitorId = getVisitorId();
      payload.sessionId = getSessionId();
    } else {
      delete payload.visitorId;
      delete payload.sessionId;
    }

    if (!FEEDBACK_WEBHOOK_URL || FEEDBACK_WEBHOOK_URL.includes('XXXX')) {
      throw new Error('Webhook URL not configured');
    }

    const res = await fetch(FEEDBACK_WEBHOOK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const responseText = await res.text();
    let data;
    try {
      data = JSON.parse(responseText);
    } catch (parseErr) {
      throw new Error('Invalid JSON response', { cause: parseErr });
    }

    if (!data || data.status !== 'success') {
      throw new Error((data && (data.message || data.reason)) || 'Feedback was not saved');
    }

    return { ok: true, data, payload };
  }

  function openFeedback(prefill) {
    if (typeof openFeedbackModalHandler !== 'function') {
      initFeedbackSystem();
    }
    if (typeof openFeedbackModalHandler === 'function') {
      openFeedbackModalHandler(prefill || {});
    }
  }

  function initFeedbackSystem() {
    if (document.getElementById('fa-feedback-modal')) {
      return;
    }
    const isEs = isSpanishLocale();
    const t = (key, fallback) =>
      typeof FootyI18n !== 'undefined' && FootyI18n.t ? FootyI18n.t(key, fallback) : fallback;

    // Create feedback trigger (docked in footer on <1024px, fixed bottom-left on >=1024px)
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'fa-feedback-trigger';
    trigger.id = 'fa-feedback-btn';
    trigger.innerHTML = `
            <span class="material-symbols-outlined" style="font-size: 18px" aria-hidden="true">rate_review</span>
            <span>${t('feedback', isEs ? 'Comentarios' : 'Feedback')}</span>
        `;
    const dock = document.createElement('div');
    dock.className = 'fa-feedback-dock';
    dock.appendChild(trigger);

    const feedbackHost =
      (typeof document.querySelector === 'function'
        ? document.querySelector('footer') || document.querySelector('main')
        : null) || document.body;
    if (feedbackHost && typeof feedbackHost.appendChild === 'function') {
      feedbackHost.appendChild(dock);
    }

    const reportBugPath = isEs ? '/es/report-bug' : '/report-bug';
    const contactPath = isEs ? '/es/contact' : '/contact';
    const submitLabel = t('feedback_submit_btn', isEs ? 'ENVIAR REPORTE' : 'SUBMIT REPORT');
    const submittingLabel = t('feedback_submitting_btn', isEs ? 'ENVIANDO...' : 'SUBMITTING...');

    // Create modal
    const modal = document.createElement('div');
    modal.className = 'fa-feedback-modal-backdrop hidden';
    modal.id = 'fa-feedback-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'fa-feedback-title');
    modal.innerHTML = `
            <div class="fa-feedback-modal-card">
                <button id="fa-feedback-close" aria-label="${t('feedback_close_aria', isEs ? 'Cerrar comentarios' : 'Close feedback')}" class="absolute top-4 right-4 text-on-surface-variant hover:text-white transition-colors" type="button">
                    <span class="material-symbols-outlined text-2xl" aria-hidden="true">close</span>
                </button>
                <h2 id="fa-feedback-title" class="font-headline text-2xl text-accent uppercase italic tracking-wide mb-2">${t('feedback_modal_title_puzzle', isEs ? 'REPORTAR PROBLEMA DEL PUZZLE' : 'REPORT PUZZLE ISSUE')}</h2>
                <div id="fa-feedback-context-pill" class="fa-feedback-context-pill hidden" aria-live="polite"></div>
                <p id="fa-feedback-subtitle" class="text-on-surface-variant text-xs mb-4">${t('feedback_modal_subtitle', isEs ? '¿Tienes una sugerencia o encontraste un error? ¡Cuéntanos!' : 'Have a bug report or a suggestion? Let us know!')}</p>

                <form id="fa-feedback-form" class="space-y-4 text-left">
                    <div>
                        <label for="fa-feedback-category" class="block text-[10px] font-mono uppercase tracking-widest text-on-surface-variant mb-1.5">${t('feedback_category_label', isEs ? 'Categoría' : 'Category')}</label>
                        <select id="fa-feedback-category" class="fa-feedback-input" style="color-scheme: dark;" required>
                            <option value="Wrong / Missing Answer">${t('feedback_cat_wrong_answer', isEs ? 'Respuesta Incorrecta / Faltante' : 'Wrong / Missing Answer')}</option>
                            <option value="Player / Transfer Data Error">${t('feedback_cat_data_error', isEs ? 'Error de Datos de Jugador / Fichaje' : 'Player / Transfer Data Error')}</option>
                            <option value="Bug Report">${t('feedback_cat_bug_report', isEs ? 'Reporte de Error' : 'Bug Report')}</option>
                            <option value="Suggestion">${t('feedback_cat_suggestion', isEs ? 'Sugerencia' : 'Suggestion')}</option>
                            <option value="General Contact">${t('feedback_cat_general_contact', isEs ? 'Contacto General' : 'General Contact')}</option>
                        </select>
                    </div>

                    <div>
                        <label for="fa-feedback-message" class="block text-[10px] font-mono uppercase tracking-widest text-on-surface-variant mb-1.5">${t('feedback_message_label', isEs ? 'Tu Mensaje' : 'Your Message')}</label>
                        <textarea id="fa-feedback-message" rows="3" class="fa-feedback-input" placeholder="${t('feedback_message_placeholder', isEs ? 'Describe el jugador faltante, club incorrecto o error...' : 'Describe the missing player, wrong club, or bug...')}" required></textarea>
                    </div>

                    <div>
                        <label for="fa-feedback-email" class="block text-[10px] font-mono uppercase tracking-widest text-on-surface-variant mb-1.5">${t('feedback_email_label', isEs ? 'Correo Electrónico (Opcional)' : 'Email (Optional)')}</label>
                        <input type="email" id="fa-feedback-email" class="fa-feedback-input" placeholder="${t('feedback_email_placeholder', isEs ? 'tu@correo.com' : 'your@email.com')}">
                    </div>

                    <div id="fa-feedback-error" class="fa-feedback-error hidden" role="alert">
                        <span id="fa-feedback-error-msg"></span>
                        <button type="button" id="fa-feedback-retry" class="fa-feedback-retry-btn">${isEs ? 'REINTENTAR' : 'RETRY'}</button>
                    </div>

                    <div class="pt-1">
                        <button type="submit" id="fa-feedback-submit" class="w-full py-3 bg-accent text-black font-headline text-lg uppercase italic rounded-xl hover:brightness-110 active:scale-95 transition-all flex items-center justify-center gap-2">
                            ${submitLabel}
                        </button>
                    </div>
                </form>

                <p class="fa-feedback-secondary-links">
                    ${t('feedback_full_form_label', isEs ? 'Formulario:' : 'Full form:')} <a id="fa-feedback-report-bug-link" href="${reportBugPath}">${reportBugPath}</a>
                    <span aria-hidden="true"> · </span>
                    ${t('feedback_contact_label', isEs ? 'Contacto:' : 'Contact:')} <a id="fa-feedback-contact-link" href="${contactPath}">${contactPath}</a>
                </p>
            </div>
        `;
    document.body.appendChild(modal);

    const titleEl = modal.querySelector('#fa-feedback-title');
    const subtitleEl = modal.querySelector('#fa-feedback-subtitle');
    const contextPillEl = modal.querySelector('#fa-feedback-context-pill');
    const reportBugLinkEl = modal.querySelector('#fa-feedback-report-bug-link');
    const categoryEl = modal.querySelector('#fa-feedback-category');
    const messageEl = modal.querySelector('#fa-feedback-message');
    const emailEl = modal.querySelector('#fa-feedback-email');
    const errorBox = modal.querySelector('#fa-feedback-error');
    const errorMsgEl = modal.querySelector('#fa-feedback-error-msg');
    const retryBtn = modal.querySelector('#fa-feedback-retry');

    let activeFeedbackContext = {
      gameId: 'lobby',
      puzzleNum: 0,
      puzzleId: 0,
      isBackInTime: false,
      guess: '',
    };

    const clearFeedbackError = () => {
      if (errorBox) errorBox.classList.add('hidden');
      if (errorMsgEl) errorMsgEl.textContent = '';
    };

    const showFeedbackError = (msg) => {
      if (errorMsgEl) errorMsgEl.textContent = msg;
      if (errorBox) errorBox.classList.remove('hidden');
    };

    const syncContextUI = (prefillOpts) => {
      const meta = getActiveGameMetadata();
      const prefill = prefillOpts && typeof prefillOpts === 'object' ? prefillOpts : {};
      const gameId = prefill.gameId || meta.gameId || 'lobby';
      const puzzleNum = prefill.puzzleNum !== undefined ? prefill.puzzleNum : meta.puzzleNum;
      const puzzleId = prefill.puzzleId !== undefined ? prefill.puzzleId : meta.puzzleId;
      const isBackInTime =
        prefill.isBackInTime !== undefined
          ? Boolean(prefill.isBackInTime)
          : Boolean(meta.isBackInTime);
      const guess = typeof prefill.guess === 'string' ? prefill.guess.trim() : '';

      activeFeedbackContext = { gameId, puzzleNum, puzzleId, isBackInTime, guess };

      const isGamePage = Boolean(gameId && gameId !== 'lobby');
      if (titleEl) {
        titleEl.textContent = isGamePage
          ? t(
              'feedback_modal_title_puzzle',
              isEs ? 'REPORTAR PROBLEMA DEL PUZZLE' : 'REPORT PUZZLE ISSUE'
            )
          : t('feedback_modal_title_general', isEs ? 'ENVIAR COMENTARIOS' : 'SEND FEEDBACK');
      }

      if (contextPillEl) {
        if (isGamePage) {
          const parts = [getGameDisplayName(gameId)];
          if (puzzleNum) parts.push(`Puzzle #${puzzleNum}`);
          if (isBackInTime) parts.push(t('feedback_archive_badge', isEs ? 'Archivo' : 'Archive'));
          if (guess)
            parts.push(`${t('feedback_guess_label', isEs ? 'Respuesta' : 'Guess')}: ${guess}`);
          contextPillEl.textContent = parts.join(' · ');
          contextPillEl.classList.remove('hidden');
          if (subtitleEl) subtitleEl.classList.add('hidden');
        } else {
          contextPillEl.textContent = '';
          contextPillEl.classList.add('hidden');
          if (subtitleEl) subtitleEl.classList.remove('hidden');
        }
      }

      if (reportBugLinkEl) {
        const params = new URLSearchParams();
        if (isGamePage) params.set('game', gameId);
        if (puzzleNum) params.set('puzzle', String(puzzleNum));
        if (guess) params.set('guess', guess);
        if (isBackInTime) params.set('backInTime', '1');
        const qs = params.toString();
        reportBugLinkEl.setAttribute('href', qs ? `${reportBugPath}?${qs}` : reportBugPath);
      }

      if (categoryEl) {
        const desiredCategory =
          prefill.category || (isGamePage ? 'Wrong / Missing Answer' : 'Bug Report');
        const hasOption = Array.from(categoryEl.options).some(
          (opt) => opt.value === desiredCategory
        );
        if (hasOption) {
          categoryEl.value = desiredCategory;
        }
      }

      if (messageEl && typeof prefill.message === 'string' && prefill.message.trim()) {
        messageEl.value = prefill.message;
      }
    };

    // Close modal
    const closeBtn = modal.querySelector('#fa-feedback-close');
    const closeModal = () => {
      modal.classList.add('hidden');
      FootyDialog.close(modal);
    };
    if (closeBtn) closeBtn.addEventListener('click', closeModal);

    // Open modal helper
    const openFeedbackModal = (prefillOrTrigger) => {
      const isElement =
        prefillOrTrigger &&
        typeof prefillOrTrigger === 'object' &&
        typeof prefillOrTrigger.nodeType === 'number';
      const prefill = isElement ? { triggerEl: prefillOrTrigger } : prefillOrTrigger || {};
      clearFeedbackError();
      syncContextUI(prefill);
      modal.classList.remove('hidden');
      FootyDialog.open(modal, {
        labelledBy: 'fa-feedback-title',
        triggerEl: prefill.triggerEl || trigger,
        onRequestClose: closeModal,
      });
      trackEvent('feedback_open', {
        extraDetails: activeFeedbackContext.gameId !== 'lobby' ? activeFeedbackContext.gameId : '',
      });
    };

    openFeedbackModalHandler = openFeedbackModal;

    trigger.addEventListener('click', () => openFeedbackModal({ triggerEl: trigger }));

    document.querySelectorAll('[data-action="open-feedback"]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        if (e && e.preventDefault) e.preventDefault();
        const btnPrefill = { triggerEl: btn };
        const attrCat = btn.getAttribute('data-feedback-category');
        if (attrCat) btnPrefill.category = attrCat;
        openFeedbackModal(btnPrefill);
      });
    });

    // Close on background click
    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        closeModal();
      }
    });

    // Submit form
    const form = modal.querySelector('#fa-feedback-form');
    const submitBtn = modal.querySelector('#fa-feedback-submit');

    const submitFeedback = async () => {
      const category = categoryEl ? categoryEl.value : 'Bug Report';
      const message = messageEl ? messageEl.value : '';
      const email = emailEl ? emailEl.value : '';

      const meta = getActiveGameMetadata();
      const gameId = activeFeedbackContext.gameId || meta.gameId || 'lobby';
      const puzzleNum =
        activeFeedbackContext.puzzleNum !== undefined
          ? activeFeedbackContext.puzzleNum
          : meta.puzzleNum;
      const puzzleId =
        activeFeedbackContext.puzzleId !== undefined
          ? activeFeedbackContext.puzzleId
          : meta.puzzleId;
      const isBackInTime =
        activeFeedbackContext.isBackInTime !== undefined
          ? activeFeedbackContext.isBackInTime
          : meta.isBackInTime;
      const guess = activeFeedbackContext.guess || '';

      clearFeedbackError();
      submitBtn.disabled = true;
      if (retryBtn) retryBtn.disabled = true;
      submitBtn.textContent = submittingLabel;

      try {
        const result = await submitFeedbackPayload({
          category,
          message,
          email,
          gameId,
          puzzleNum,
          puzzleId,
          isBackInTime,
          guess,
        });
        if (result && result.skipped) {
          return;
        }

        clearFeedbackError();
        toast(
          isEs ? '¡Reporte enviado! Muchas gracias.' : 'Report submitted! Thank you.',
          'success'
        );
        trackEvent('feedback_submit', { extraDetails: category });
        if (messageEl) messageEl.value = '';
        if (emailEl) emailEl.value = '';
        closeModal();
      } catch (err) {
        console.error('[FootyUI] Feedback submission error:', err);
        const fallbackError = isEs
          ? 'No se pudieron enviar tus comentarios. Conservamos tu mensaje — intenta de nuevo.'
          : 'Could not send feedback. Your message was preserved — please try again.';
        showFeedbackError(fallbackError);
        toast(
          isEs
            ? 'Error al enviar comentarios. Por favor intenta de nuevo.'
            : 'Error submitting feedback. Please try again.',
          'error'
        );
      } finally {
        submitBtn.disabled = false;
        if (retryBtn) retryBtn.disabled = false;
        submitBtn.textContent = submitLabel;
      }
    };

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      submitFeedback();
    });

    if (retryBtn) {
      retryBtn.addEventListener('click', () => {
        submitFeedback();
      });
    }
  }

  // Auto game start detection
  function detectGameStart(e) {
    if (hasTrackedGameStart) {
      detachGameStartListeners();
      return;
    }
    if (hasRestoredCompletedPuzzle) return;
    if (!e || !e.target || typeof e.target.closest !== 'function') return;

    const isGuessInputKeydown =
      e.type === 'keydown' && !isInteractiveControlDisabled(e.target.closest('#guess-input'));
    const isEnabledRevealClick =
      e.type === 'click' &&
      !isInteractiveControlDisabled(e.target.closest('button[onclick*="reveal"]'));

    if (!isGuessInputKeydown && !isEnabledRevealClick) return;
    if (FootyConsent.getConsent() !== 'granted') return;

    trackEvent('game_start');
    if (hasTrackedGameStart) {
      detachGameStartListeners();
    }
  }
  document.addEventListener('click', detectGameStart, true);
  document.addEventListener('keydown', detectGameStart, true);

  // Run initialization
  // ────────────────────────────────────────────────────────
  // PWA Service Worker & Install Prompt System
  // ────────────────────────────────────────────────────────
  let deferredInstallPrompt = null;

  function isAppInstalled() {
    if (typeof window === 'undefined') return false;
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true ||
      document.referrer.includes('android-app://')
    );
  }

  function isIOSDevice() {
    if (typeof navigator === 'undefined') return false;
    const ua = (navigator.userAgent || '').toLowerCase();
    return /iphone|ipad|ipod/.test(ua) && !ua.includes('crios') && !ua.includes('fxios');
  }

  function isPWADismissedRecently() {
    try {
      const dismissedAt = localStorage.getItem('playmaker_pwa_dismissed');
      if (!dismissedAt) return false;
      const daysSince = (Date.now() - parseInt(dismissedAt, 10)) / (1000 * 60 * 60 * 24);
      return daysSince < 7; // Cooldown for 7 days
    } catch (e) {
      return false;
    }
  }

  function dismissPWAPrompt() {
    try {
      localStorage.setItem('playmaker_pwa_dismissed', Date.now().toString());
    } catch (e) {}
    const el = document.getElementById('fa-pwa-banner-wrap');
    if (el) el.remove();
    trackEvent('pwa_prompt_dismissed');
  }

  function showIOSInstallSheet() {
    if (document.getElementById('fa-pwa-ios-modal')) return;

    const pwaT = (key, paramsOrFallback, fallbackStr) => {
      if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function') {
        return FootyI18n.t(key, paramsOrFallback);
      }
      if (typeof fallbackStr === 'string') return fallbackStr;
      return typeof paramsOrFallback === 'string' ? paramsOrFallback : key;
    };
    const shareIconHtml =
      '<span class="material-symbols-outlined" style="font-size:16px; vertical-align:middle; color:#39ff14;" aria-hidden="true">ios_share</span>';

    const overlay = document.createElement('div');
    overlay.id = 'fa-pwa-ios-modal';
    overlay.className = 'fa-pwa-ios-modal-overlay';
    overlay.innerHTML = `
            <div class="fa-pwa-ios-sheet">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:16px;">
                    <div style="display:flex; align-items:center; gap:10px;">
                        <span class="material-symbols-outlined" style="color:#39ff14; font-size:24px;" aria-hidden="true">install_mobile</span>
                        <h3 id="fa-pwa-ios-title" style="font-family:'Space Grotesk',system-ui,sans-serif; font-size:1.1rem; font-weight:700; margin:0;">${pwaT('pwa_ios_title', 'Install Playmaker')}</h3>
                    </div>
                    <button id="fa-pwa-ios-close" type="button" class="fa-pwa-btn-close" aria-label="${pwaT('pwa_close_label', 'Close')}">
                        <span class="material-symbols-outlined" aria-hidden="true">close</span>
                    </button>
                </div>
                <p style="font-size:0.85rem; color:rgba(255,255,255,0.7); margin-bottom:16px;">
                    ${pwaT('pwa_ios_desc', 'Install this app on your iPhone or iPad for the best fullscreen arcade experience:')}
                </p>
                <div class="fa-pwa-ios-step">
                    <span class="fa-pwa-ios-step-num">1</span>
                    <span>${pwaT('pwa_ios_step1_pre', 'Tap the')} <strong>${pwaT('pwa_ios_step1_share', 'Share')}</strong> ${pwaT('pwa_ios_step1_post', { icon: shareIconHtml }, `button ${shareIconHtml} in Safari's toolbar`)}</span>
                </div>
                <div class="fa-pwa-ios-step">
                    <span class="fa-pwa-ios-step-num">2</span>
                    <span>${pwaT('pwa_ios_step2_pre', 'Scroll down and tap')} <strong>${pwaT('pwa_ios_step2_add', 'Add to Home Screen')}</strong> <span class="material-symbols-outlined" style="font-size:16px; vertical-align:middle; color:#39ff14;" aria-hidden="true">add_box</span></span>
                </div>
                <button id="fa-pwa-ios-done" type="button" class="fa-pwa-btn-install" style="width:100%; justify-content:center; margin-top:16px; padding:12px;">
                    ${pwaT('pwa_ios_done', 'Got It!')}
                </button>
            </div>
        `;

    document.body.appendChild(overlay);

    const closeBtn =
      overlay.querySelector('#fa-pwa-ios-close') || document.getElementById('fa-pwa-ios-close');
    const doneBtn =
      overlay.querySelector('#fa-pwa-ios-done') || document.getElementById('fa-pwa-ios-done');
    let sheetClosed = false;
    const closeSheet = () => {
      if (sheetClosed) return;
      sheetClosed = true;
      FootyDialog.close(overlay);
      overlay.remove();
      dismissPWAPrompt();
    };

    if (closeBtn) closeBtn.addEventListener('click', closeSheet);
    if (doneBtn) doneBtn.addEventListener('click', closeSheet);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeSheet();
    });

    FootyDialog.open(overlay, {
      labelledBy: 'fa-pwa-ios-title',
      onRequestClose: closeSheet,
    });
  }

  function renderPWABanner() {
    if (
      isAppInstalled() ||
      isPWADismissedRecently() ||
      document.getElementById('fa-pwa-banner-wrap')
    ) {
      return;
    }

    const pwaT = (key, fallback) =>
      typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function'
        ? FootyI18n.t(key, fallback)
        : fallback;

    const iconPath = '/assets/favicon.png';

    const wrap = document.createElement('div');
    wrap.id = 'fa-pwa-banner-wrap';
    wrap.className = 'fa-pwa-banner-wrap';
    wrap.innerHTML = `
            <div class="fa-pwa-banner">
                <img src="${iconPath}" alt="${pwaT('pwa_icon_alt', 'Playmaker Icon')}" class="fa-pwa-icon" onerror="this.src='https://playmaker.best/assets/favicon.png'" />
                <div class="fa-pwa-content">
                    <div class="fa-pwa-title">
                        Playmaker <span class="fa-pwa-badge">${pwaT('pwa_badge_app', 'App')}</span>
                    </div>
                    <div class="fa-pwa-desc">
                        ${pwaT('pwa_banner_desc', 'Install for instant daily quizzes & streak tracking!')}
                    </div>
                </div>
                <div class="fa-pwa-actions">
                    <button id="fa-pwa-btn-install" class="fa-pwa-btn-install" aria-label="${pwaT('pwa_install_label', 'Install App')}">
                        <span class="material-symbols-outlined" style="font-size:16px;" aria-hidden="true">download</span> ${pwaT('pwa_install_btn', 'Install')}
                    </button>
                    <button id="fa-pwa-btn-close" class="fa-pwa-btn-close" aria-label="${pwaT('pwa_dismiss_label', 'Dismiss banner')}">
                        <span class="material-symbols-outlined" style="font-size:18px;" aria-hidden="true">close</span>
                    </button>
                </div>
            </div>
        `;

    document.body.appendChild(wrap);
    trackEvent('pwa_banner_shown');

    const installBtn = document.getElementById('fa-pwa-btn-install');
    const closeBtn = document.getElementById('fa-pwa-btn-close');

    if (installBtn) {
      installBtn.addEventListener('click', async () => {
        trackEvent('pwa_install_click');
        if (deferredInstallPrompt) {
          deferredInstallPrompt.prompt();
          const { outcome } = await deferredInstallPrompt.userChoice;
          trackEvent('pwa_prompt_outcome', { outcome });
          if (outcome === 'accepted') {
            wrap.remove();
          }
          deferredInstallPrompt = null;
        } else if (isIOSDevice()) {
          showIOSInstallSheet();
        } else {
          // Fallback guidance for desktop / general browsers without prompt
          toast(
            pwaT(
              'pwa_fallback_guidance',
              'Tap your browser settings menu (⋮) and select "Install App" or "Add to Home Screen".'
            )
          );
          dismissPWAPrompt();
        }
      });
    }

    if (closeBtn) {
      closeBtn.addEventListener('click', dismissPWAPrompt);
    }
  }

  function initPWAInstall() {
    if (typeof window === 'undefined') return;

    // Register Service Worker
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        const swUrl = '/sw.js';
        navigator.serviceWorker.register(swUrl).catch((err) => {
          console.debug('[FootyUI] SW registration note:', err);
        });
      });
    }

    // Catch native install prompt
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      renderPWABanner();
    });

    // For iOS devices or standalone check
    if (isIOSDevice() && !isAppInstalled() && !isPWADismissedRecently()) {
      // Delay slightly so it does not interfere with initial page rendering
      setTimeout(renderPWABanner, 2500);
    }

    window.addEventListener('appinstalled', () => {
      trackEvent('pwa_installed_success');
      const wrap = document.getElementById('fa-pwa-banner-wrap');
      if (wrap) wrap.remove();
    });
  }

  // ── Language Switcher & Delegated CTA Tracking ───────────
  let hasBoundDelegatedAnalyticsTracking = false;

  function resolveLanguageSwitchTargetLocale(linkEl) {
    if (!linkEl) return '';
    const getAttr = (name) =>
      typeof linkEl.getAttribute === 'function' ? linkEl.getAttribute(name) : null;
    const explicit =
      getAttr('data-target-lang') ||
      (linkEl.dataset && linkEl.dataset.targetLang) ||
      getAttr('hreflang') ||
      getAttr('lang');
    if (explicit) {
      const norm = String(explicit).trim().toLowerCase().slice(0, 2);
      if (norm === 'en' || norm === 'es') return norm;
    }
    const onclickAttr = getAttr('onclick') || '';
    const onclickMatch = String(onclickAttr).match(/setLang\(\s*['"](en|es)['"]\s*\)/i);
    if (onclickMatch) return onclickMatch[1].toLowerCase();
    const hrefAttr = getAttr('href') || linkEl.href || '';
    if (/(?:^|\/)es(?:\/|$)/i.test(String(hrefAttr))) return 'es';
    const text = String(linkEl.textContent || '')
      .trim()
      .toLowerCase();
    if (text === 'es' || text === 'en') return text;
    return getActiveLocale() === 'es' ? 'en' : 'es';
  }

  function handleLanguageSwitcherClick(linkEl, event) {
    if (!linkEl) return;
    if (event && event.__faLangSwitchTracked) return;
    if (event && typeof event === 'object') {
      event.__faLangSwitchTracked = true;
    }
    const sourceLocale = getActiveLocale();
    const targetLocale = resolveLanguageSwitchTargetLocale(linkEl);
    const meta = getActiveGameMetadata();
    trackEvent('language_switch_click', {
      gameId: meta.gameId,
      locale: sourceLocale,
      source_locale: sourceLocale,
      target_locale: targetLocale,
      extraDetails: `from: ${sourceLocale} | to: ${targetLocale}`,
    });
  }

  function findClosestAnchor(target, selector) {
    if (!target) return null;
    if (typeof target.closest === 'function') {
      return target.closest(selector);
    }
    let node = target;
    let guard = 0;
    while (node && guard < 12) {
      const tag = String(node.tagName || '').toUpperCase();
      if (tag === 'A') {
        if (selector === 'a[href]') {
          const href =
            typeof node.getAttribute === 'function' ? node.getAttribute('href') : node.href;
          return href ? node : null;
        }
        if (selector === '#lang-switcher a') {
          let parent = node.parentNode || node.parentElement;
          let pGuard = 0;
          while (parent && pGuard < 6) {
            if (parent.id === 'lang-switcher') return node;
            parent = parent.parentNode || parent.parentElement;
            pGuard += 1;
          }
          return null;
        }
        return node;
      }
      node = node.parentNode || node.parentElement;
      guard += 1;
    }
    return null;
  }

  function initDelegatedAnalyticsTracking() {
    if (hasBoundDelegatedAnalyticsTracking) return;
    const delegateRoot =
      typeof document !== 'undefined' &&
      document.body &&
      typeof document.body.addEventListener === 'function'
        ? document.body
        : typeof document !== 'undefined' && typeof document.addEventListener === 'function'
          ? document
          : null;
    if (!delegateRoot) return;
    hasBoundDelegatedAnalyticsTracking = true;

    delegateRoot.addEventListener('click', (event) => {
      const target = event && event.target;
      if (!target) return;

      const langLink = findClosestAnchor(target, '#lang-switcher a');
      if (langLink) {
        handleLanguageSwitcherClick(langLink, event);
        return;
      }

      const meta = getActiveGameMetadata();
      if (meta.gameId !== 'answers') return;

      const anchor = findClosestAnchor(target, 'a[href]');
      if (!anchor) return;
      const href =
        (typeof anchor.getAttribute === 'function' ? anchor.getAttribute('href') : null) ||
        anchor.href ||
        '';
      const archiveMatch = String(href).match(
        /(?:^|\/)(?:es\/)?games\/([a-zA-Z0-9_-]+)_d(\d+)\.html(?:[?#].*)?$/i
      );
      if (!archiveMatch) return;

      trackEvent('archive_replay_click', {
        game_id: archiveMatch[1],
        days_ago: parseInt(archiveMatch[2], 10),
        extraDetails: 'surface: answers_hub',
      });
    });
  }

  function initLanguageSwitcher(containerId = 'lang-switcher') {
    initDelegatedAnalyticsTracking();
    if (typeof FootyI18n === 'undefined') return;
    const container = document.getElementById(containerId);
    if (container) {
      const isEs = FootyI18n.getLang() === 'es';
      const enTitle = FootyI18n.t('switch_to_en_title', 'Switch to English');
      const esTitle = FootyI18n.t('switch_to_es_title', 'Switch to Spanish');
      const enLabel = isEs ? '<span lang="en">EN</span>' : 'EN';
      const esLabel = !isEs ? '<span lang="es">ES</span>' : 'ES';
      container.innerHTML = `
                <a href="${FootyI18n.getCounterpartUrl('en')}" onclick="FootyI18n.setLang('en')" data-target-lang="en" class="px-2 py-0.5 rounded transition-all ${!isEs ? 'bg-accent/20 text-accent font-bold shadow-sm' : 'text-on-surface-variant hover:text-white'}" title="${enTitle}" hreflang="en">${enLabel}</a>
                <span class="text-white/20 text-[10px] select-none">|</span>
                <a href="${FootyI18n.getCounterpartUrl('es')}" onclick="FootyI18n.setLang('es')" data-target-lang="es" class="px-2 py-0.5 rounded transition-all ${isEs ? 'bg-accent/20 text-accent font-bold shadow-sm' : 'text-on-surface-variant hover:text-white'}" title="${esTitle}" hreflang="es">${esLabel}</a>
            `;
      if (typeof container.querySelectorAll === 'function') {
        const links = container.querySelectorAll('a');
        if (links && typeof links.forEach === 'function') {
          links.forEach((link) => {
            if (link && typeof link.addEventListener === 'function') {
              link.addEventListener('click', (event) => handleLanguageSwitcherClick(link, event));
            }
          });
        }
      }
    }
  }

  // Auto-init on DOM ready
  function initHowToPlay() {
    const htpBtn = document.getElementById('how-to-play-btn');
    const htpModal = document.getElementById('how-to-play-modal');
    if (!htpModal) return;

    const closeModal = () => {
      htpModal.classList.add('hidden');
      FootyDialog.close(htpModal);
    };
    const openModal = () => {
      htpModal.classList.remove('hidden');
      FootyDialog.open(htpModal, {
        triggerEl: htpBtn,
        onRequestClose: closeModal,
      });
      trackEvent('how_to_play_open');
    };

    if (htpBtn) {
      htpBtn.addEventListener('click', openModal);
    }

    const closeBtn = document.getElementById('close-how-to-play-btn');
    const closeBtn2 = document.getElementById('close-how-to-play-btn2');
    if (closeBtn) closeBtn.addEventListener('click', closeModal);
    if (closeBtn2) closeBtn2.addEventListener('click', closeModal);

    htpModal.addEventListener('click', (e) => {
      if (e.target === htpModal) closeModal();
    });
  }

  // ────────────────────────────────────────────────────────
  // Shared Runtime Statistics Modal (#stats-btn & #stats-modal)
  // ────────────────────────────────────────────────────────
  const CLUE_STATS_GAMES = new Set(['club_connect', 'played_with']);
  let statsCountdownInterval = null;
  let activeStatsGameId = null;

  function statsT(key, fallback) {
    if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function') {
      const val = FootyI18n.t(key, fallback);
      if (val && val !== key) return val;
    }
    return fallback;
  }

  function escapeStatsHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function classifyStatsBucket(gameId, entry) {
    if (!entry || typeof entry !== 'object') return null;
    if (CLUE_STATS_GAMES.has(gameId)) {
      if (!entry.won || entry.outcome === 'loss') return 'missed';
      const rawScore = Number(entry.score);
      const maxS = Number(entry.maxScore) || 5;
      const clues =
        gameId === 'played_with'
          ? Number.isFinite(rawScore)
            ? Math.min(5, Math.max(1, Math.round(maxS + 1 - rawScore)))
            : 5
          : Number.isFinite(rawScore)
            ? Math.min(5, Math.max(1, Math.round(rawScore)))
            : 5;
      return String(clues);
    }

    const score = Number(entry.score);
    const maxScore = Number(entry.maxScore);
    if (Number.isFinite(maxScore) && maxScore > 0) {
      if (!Number.isFinite(score) || score <= 0) return 'missed';
      const pct = (score / maxScore) * 100;
      if (pct >= 100) return '100%';
      if (pct >= 75) return '75-99%';
      if (pct >= 50) return '50-74%';
      return '1-49%';
    }
    return entry.won ? '100%' : 'missed';
  }

  function computeGameStatsData(gameId) {
    const storage = new FootyStorage(gameId);
    const stats = storage.getStats();
    const played = Number(stats.played) || 0;
    const won = Number(stats.won) || 0;
    const winPct = played > 0 ? Math.round((won / played) * 100) : 0;
    const streak = Number(stats.streak) || 0;
    const bestStreak = Number(stats.bestStreak) || 0;
    const hasPlayedToday = storage.hasPlayedToday();
    const todayResult = hasPlayedToday ? storage.getTodayResult() : null;
    const todayBucket = todayResult ? classifyStatsBucket(gameId, todayResult) : null;

    const isClueGame = CLUE_STATS_GAMES.has(gameId);
    const isEs = isSpanishLocale();
    const missedLabel = statsT('stats_missed', isEs ? 'Fallado' : 'Missed');

    const bucketDefs = isClueGame
      ? [
          { key: '1', label: '1' },
          { key: '2', label: '2' },
          { key: '3', label: '3' },
          { key: '4', label: '4' },
          { key: '5', label: '5' },
          { key: 'missed', label: missedLabel },
        ]
      : [
          { key: '100%', label: '100%' },
          { key: '75-99%', label: '75–99%' },
          { key: '50-74%', label: '50–74%' },
          { key: '1-49%', label: '1–49%' },
          { key: 'missed', label: missedLabel },
        ];

    const counts = Object.create(null);
    bucketDefs.forEach((b) => {
      counts[b.key] = 0;
    });

    const history = stats.history || {};
    let totalDistributed = 0;
    Object.keys(history).forEach((k) => {
      if (typeof k === 'string' && k.startsWith('bit_')) return;
      const bucket = classifyStatsBucket(gameId, history[k]);
      if (bucket && Object.prototype.hasOwnProperty.call(counts, bucket)) {
        counts[bucket]++;
        totalDistributed++;
      }
    });

    let maxCount = 0;
    bucketDefs.forEach((b) => {
      if (counts[b.key] > maxCount) maxCount = counts[b.key];
    });

    const distribution = bucketDefs.map((b) => ({
      key: b.key,
      label: b.label,
      count: counts[b.key],
      pct:
        maxCount > 0 && counts[b.key] > 0
          ? Math.max(14, Math.round((counts[b.key] / maxCount) * 100))
          : 0,
      isToday: todayBucket === b.key,
    }));

    return {
      gameId,
      played,
      won,
      winPct,
      streak,
      bestStreak,
      isClueGame,
      hasPlayedToday,
      todayResult,
      todayBucket,
      totalDistributed,
      lastPuzzleNum: stats.lastPuzzleNum,
      distribution,
    };
  }

  function formatTimeUntilNextUtcDay() {
    const now = new Date();
    const nextUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    const diffSec = Math.max(0, Math.floor((nextUtc - now.getTime()) / 1000));
    const hours = String(Math.floor(diffSec / 3600)).padStart(2, '0');
    const mins = String(Math.floor((diffSec % 3600) / 60)).padStart(2, '0');
    const secs = String(diffSec % 60).padStart(2, '0');
    return `${hours}:${mins}:${secs}`;
  }

  function stopStatsCountdown() {
    if (statsCountdownInterval !== null) {
      clearInterval(statsCountdownInterval);
      statsCountdownInterval = null;
    }
  }

  function closeStatsModal() {
    stopStatsCountdown();
    const modal = document.getElementById('stats-modal');
    if (!modal) return;
    modal.classList.add('hidden');
    FootyDialog.close(modal);
  }

  function resolveStatsGameId(explicitGameId) {
    if (explicitGameId && explicitGameId !== 'lobby') return explicitGameId;
    const meta = getActiveGameMetadata();
    if (meta && meta.gameId && meta.gameId !== 'lobby') return meta.gameId;
    if (
      typeof window !== 'undefined' &&
      typeof window.GAME_ID === 'string' &&
      window.GAME_ID &&
      window.GAME_ID !== 'lobby'
    ) {
      return window.GAME_ID;
    }
    return null;
  }

  function openStatsModal(explicitGameId, triggerEl) {
    const gameId = resolveStatsGameId(explicitGameId);
    if (!gameId || typeof document === 'undefined' || !document.body) return;
    activeStatsGameId = gameId;

    const data = computeGameStatsData(gameId);
    const regEntry = GAMES_REGISTRY.find((g) => g.id === gameId);
    const isEs = isSpanishLocale();
    const gameTitle = regEntry
      ? statsT(regEntry.nameKey, regEntry.defaultName)
      : gameId.replace(/_/g, ' ');

    const statsTitle = statsT('stats_title', isEs ? 'Estadísticas' : 'Statistics');
    const closeAria = statsT('stats_close_aria', isEs ? 'Cerrar estadísticas' : 'Close statistics');
    const playedLabel = statsT('played', isEs ? 'Jugadas' : 'Played');
    const winPctLabel = statsT('win_pct', isEs ? '% Victoria' : 'Win %');
    const streakLabel = statsT('streak', isEs ? 'Racha' : 'Streak');
    const bestStreakLabel = statsT('best_streak', isEs ? 'Mejor Racha' : 'Best Streak');
    const distTitle = data.isClueGame
      ? statsT('stats_clue_distribution', isEs ? 'Distribución de Pistas' : 'Clue Distribution')
      : statsT(
          'stats_score_distribution',
          isEs ? 'Distribución de Puntuación' : 'Score Distribution'
        );
    const emptyStateText = statsT(
      'stats_empty_state',
      isEs
        ? 'Completa el puzzle de hoy para ver tu distribución de puntuaciones.'
        : "Complete today's puzzle to see your score distribution."
    );
    const nextPuzzleLabel = statsT(
      'next_puzzle_in',
      isEs ? 'Siguiente puzzle en' : 'Next puzzle in'
    );
    const shareLabel = statsT('share', isEs ? 'Compartir' : 'Share');

    let distBodyHtml;
    if (data.totalDistributed === 0) {
      distBodyHtml = `<p class="fa-stats-empty" id="stats-empty-state">${escapeStatsHtml(emptyStateText)}</p>`;
    } else {
      const rowsHtml = data.distribution
        .map((row) => {
          const widthStyle = row.count > 0 ? `width: ${row.pct}%` : 'width: 10%';
          const labelCls = row.isToday ? 'fa-stats-bar-label is-today' : 'fa-stats-bar-label';
          const barCls = row.isToday
            ? 'fa-stats-bar-fill is-today'
            : row.count === 0
              ? 'fa-stats-bar-fill is-zero'
              : 'fa-stats-bar-fill';
          return `
                    <div class="fa-stats-bar-row" data-bucket="${escapeStatsHtml(row.key)}">
                        <span class="${labelCls}">${escapeStatsHtml(row.label)}</span>
                        <div class="fa-stats-bar-track">
                            <div class="${barCls}" style="${widthStyle}">${row.count}</div>
                        </div>
                    </div>
                `;
        })
        .join('');
      distBodyHtml = `<div class="fa-stats-bars" id="stats-distribution-bars">${rowsHtml}</div>`;
    }

    const footerHiddenCls = data.hasPlayedToday ? '' : ' hidden';
    const countdownInitial = data.hasPlayedToday ? formatTimeUntilNextUtcDay() : '00:00:00';

    let modal = document.getElementById('stats-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'stats-modal';
      modal.className = 'hidden';
      modal.addEventListener('click', (e) => {
        if (e.target === modal) closeStatsModal();
      });
      document.body.appendChild(modal);
    }

    modal.innerHTML = `
            <section class="fa-modal-card fa-stats-card" data-stats-game="${escapeStatsHtml(gameId)}">
                <div class="fa-stats-header">
                    <div>
                        <h2 id="stats-modal-title" class="font-headline fa-stats-title">${escapeStatsHtml(gameTitle)}</h2>
                        <p class="fa-stats-subtitle">${escapeStatsHtml(statsTitle)}</p>
                    </div>
                    <button id="stats-close-btn" type="button" class="fa-stats-close-btn" aria-label="${escapeStatsHtml(closeAria)}">
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
                            <path d="M6 18L18 6M6 6l12 12"></path>
                        </svg>
                    </button>
                </div>

                <div class="fa-stats-strip" role="group" aria-label="${escapeStatsHtml(statsTitle)}">
                    <div class="fa-stats-metric">
                        <span id="stats-val-played" class="font-headline fa-stats-metric-val">${data.played}</span>
                        <span class="fa-stats-metric-label">${escapeStatsHtml(playedLabel)}</span>
                    </div>
                    <div class="fa-stats-metric">
                        <span id="stats-val-winpct" class="font-headline fa-stats-metric-val">${data.winPct}%</span>
                        <span class="fa-stats-metric-label">${escapeStatsHtml(winPctLabel)}</span>
                    </div>
                    <div class="fa-stats-metric">
                        <span id="stats-val-streak" class="font-headline fa-stats-metric-val">${data.streak}</span>
                        <span class="fa-stats-metric-label">${escapeStatsHtml(streakLabel)}</span>
                    </div>
                    <div class="fa-stats-metric">
                        <span id="stats-val-beststreak" class="font-headline fa-stats-metric-val is-accent">${data.bestStreak}</span>
                        <span class="fa-stats-metric-label">${escapeStatsHtml(bestStreakLabel)}</span>
                    </div>
                </div>

                <div class="fa-stats-dist">
                    <h3 class="fa-stats-dist-title">${escapeStatsHtml(distTitle)}</h3>
                    ${distBodyHtml}
                </div>

                <footer class="fa-stats-footer${footerHiddenCls}" id="stats-modal-footer">
                    <div>
                        <p class="fa-stats-countdown-label">${escapeStatsHtml(nextPuzzleLabel)}</p>
                        <p class="fa-stats-countdown-time" id="stats-countdown-timer">${countdownInitial}</p>
                    </div>
                    <button id="stats-share-btn" type="button" class="font-headline fa-stats-share-btn">
                        <span>${escapeStatsHtml(shareLabel)}</span>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
                            <path d="M7.217 10.907a2.25 2.25 0 100 2.186m0-2.186c.18.324.283.696.283 1.093s-.103.77-.283 1.093m0-2.186l9.566-5.314m-9.566 7.5l9.566 5.314m0 0a2.25 2.25 0 103.935 2.186 2.25 2.25 0 00-3.935-2.186zm0-12.814a2.25 2.25 0 103.933-2.185 2.25 2.25 0 00-3.933 2.185z"></path>
                        </svg>
                    </button>
                </footer>
            </section>
        `;

    const closeBtn = modal.querySelector('#stats-close-btn');
    if (closeBtn) {
      closeBtn.addEventListener('click', closeStatsModal);
    }

    const shareBtn = modal.querySelector('#stats-share-btn');
    if (shareBtn) {
      shareBtn.addEventListener('click', (e) => {
        e.preventDefault();
        if (lastEndGameOpts) {
          share(lastEndGameOpts);
        } else if (data.todayResult) {
          const meta = getActiveGameMetadata();
          share({
            gameId: activeStatsGameId,
            puzzleNum: data.lastPuzzleNum || (meta && meta.puzzleNum) || 0,
            won: Boolean(data.todayResult.won),
            outcome: data.todayResult.outcome || (data.todayResult.won ? 'win' : 'loss'),
            score: data.todayResult.score,
            maxScore: data.todayResult.maxScore,
          });
        }
      });
    }

    stopStatsCountdown();
    if (data.hasPlayedToday) {
      statsCountdownInterval = setInterval(() => {
        const timerEl = document.getElementById('stats-countdown-timer');
        if (timerEl) {
          timerEl.textContent = formatTimeUntilNextUtcDay();
        } else {
          stopStatsCountdown();
        }
      }, 1000);
      if (statsCountdownInterval && typeof statsCountdownInterval.unref === 'function') {
        statsCountdownInterval.unref();
      }
    }

    modal.classList.remove('hidden');
    FootyDialog.open(modal, {
      triggerEl: triggerEl || document.getElementById('stats-btn'),
      labelledBy: 'stats-modal-title',
      onRequestClose: closeStatsModal,
    });
    trackEvent('stats_modal_open', { game_id: gameId });
  }

  function initStatsModal() {
    if (typeof document === 'undefined') return;
    const gameId = resolveStatsGameId();
    if (!gameId) return;

    const htpBtn = document.getElementById('how-to-play-btn');
    if (!htpBtn || !htpBtn.parentNode) return;
    if (document.getElementById('stats-btn')) return;

    const isEs = isSpanishLocale();
    const btnAria = statsT('stats_btn_aria', isEs ? 'Ver estadísticas' : 'View statistics');
    const btnTitle = statsT('stats_title', isEs ? 'Estadísticas' : 'Statistics');

    const statsBtn = document.createElement('button');
    statsBtn.id = 'stats-btn';
    statsBtn.type = 'button';
    statsBtn.className =
      'fa-header-stats-btn text-on-surface-variant hover:text-accent transition-colors p-1.5 rounded-lg hover:bg-white/5 cursor-pointer';
    statsBtn.setAttribute('aria-label', btnAria);
    statsBtn.setAttribute('title', btnTitle);
    statsBtn.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z"></path></svg>`;

    statsBtn.addEventListener('click', () => {
      openStatsModal(gameId, statsBtn);
    });

    htpBtn.parentNode.insertBefore(statsBtn, htpBtn);
  }

  // ────────────────────────────────────────────────────────
  // More Daily Challenges Suggestions Component
  // ────────────────────────────────────────────────────────
  const DEFAULT_LAUNCH_DATE = '2026-07-27';
  const DEFAULT_CYCLE_DAYS = 180;

  const GAMES_REGISTRY = [
    {
      id: 'top_transfers',
      icon: 'payments',
      color: '#00f0ff',
      nameKey: 'game_top_transfers',
      taglineKey: 'tagline_top_transfers',
      defaultName: 'Top Transfers',
      defaultTagline: 'Guess the record signings',
      launchDate: '2026-07-27',
      cycleDays: 360,
      file: 'top_transfers.html',
    },
    {
      id: 'transfer_destination',
      icon: 'alt_route',
      color: '#39ff14',
      nameKey: 'game_transfer_destination',
      taglineKey: 'tagline_transfer_destination',
      defaultName: 'Transfer Destination',
      defaultTagline: "Guess a player's career path",
      launchDate: '2026-07-27',
      cycleDays: 360,
      file: 'transfer_destination.html',
    },
    {
      id: 'top_scorers',
      icon: 'sports_soccer',
      color: '#f59e0b',
      nameKey: 'game_top_scorers',
      taglineKey: 'tagline_top_scorers',
      defaultName: 'Top Scorers',
      defaultTagline: 'Name the top goalscorers',
      launchDate: '2026-07-27',
      cycleDays: 360,
      file: 'top_scorers.html',
    },
    {
      id: 'club_connect',
      icon: 'hub',
      color: '#e879f9',
      nameKey: 'game_club_connect',
      taglineKey: 'tagline_club_connect',
      defaultName: 'Club Connect',
      defaultTagline: '5 players, 1 club signed them all',
      launchDate: '2026-07-31',
      cycleDays: 360,
      file: 'club_connect.html',
    },
    {
      id: 'player_chain',
      icon: 'link',
      color: '#38bdf8',
      nameKey: 'game_player_chain',
      taglineKey: 'tagline_player_chain',
      defaultName: 'Player Chain',
      defaultTagline: 'Connect consecutive clubs through shared teammates',
      launchDate: '2026-09-11',
      cycleDays: 360,
      file: 'player_chain.html',
    },
    {
      id: 'played_with',
      icon: 'group',
      color: '#f97316',
      nameKey: 'game_played_with',
      taglineKey: 'tagline_played_with',
      defaultName: 'Played With',
      defaultTagline: '5 teammates revealed by appearances together',
      launchDate: '2026-09-27',
      cycleDays: 365,
      file: 'played_with.html',
    },
    {
      id: 'passport_fc',
      icon: 'public',
      color: '#10b981',
      nameKey: 'game_passport_fc',
      taglineKey: 'tagline_passport_fc',
      defaultName: 'Passport FC',
      defaultTagline: 'Collect nationality stamps for a mystery club',
      launchDate: '2026-09-14',
      cycleDays: 360,
      file: 'passport_fc.html',
    },
    {
      id: 'this_and_that',
      icon: 'join_inner',
      color: '#c084fc',
      nameKey: 'game_this_and_that',
      taglineKey: 'tagline_this_and_that',
      defaultName: 'This & That',
      defaultTagline: 'Name footballers who match BOTH statements',
      launchDate: '2026-11-02',
      cycleDays: 360,
      file: 'this_and_that.html',
    },
    {
      id: 'anyone_but',
      icon: 'person_off',
      color: '#ff0055',
      nameKey: 'game_anyone_but',
      taglineKey: 'tagline_anyone_but',
      defaultName: 'Anyone But',
      defaultTagline: 'Inverse trivia: guess anyone except the star',
      launchDate: '2026-10-31',
      cycleDays: 360,
      file: 'anyone_but.html',
    },
    {
      id: 'linem_up',
      icon: 'scoreboard',
      color: '#a3e635',
      nameKey: 'game_linem_up',
      taglineKey: 'tagline_linem_up',
      defaultName: "Lin'em Up",
      defaultTagline: 'Guess the missing 6 starters from historic matches',
      launchDate: '2026-11-23',
      cycleDays: 360,
      file: 'linem_up.html',
    },
    {
      id: 'teammates',
      icon: 'diversity_3',
      color: '#06b6d4',
      nameKey: 'game_teammates',
      taglineKey: 'tagline_teammates',
      defaultName: 'Teammates',
      defaultTagline: 'Identify 10 teammates from photos and shared clubs',
      launchDate: '2026-12-16',
      cycleDays: 365,
      file: 'teammates.html',
    },
  ];

  function getLaunchDaysDiff(launchStr, targetDate) {
    if (!launchStr) return null;
    const parts = String(launchStr).split('-').map(Number);
    if (parts.length !== 3 || parts.some(isNaN)) return null;
    const launchUtc = Date.UTC(parts[0], parts[1] - 1, parts[2]);

    let targetUtc;
    if (targetDate instanceof Date) {
      targetUtc = Date.UTC(
        targetDate.getUTCFullYear(),
        targetDate.getUTCMonth(),
        targetDate.getUTCDate()
      );
    } else if (typeof targetDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
      const tParts = targetDate.split('-').map(Number);
      targetUtc = Date.UTC(tParts[0], tParts[1] - 1, tParts[2]);
    } else {
      const d = new Date();
      targetUtc = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    }

    return Math.floor((targetUtc - launchUtc) / (86400 * 1000));
  }

  function resolveGameCycleDays(game) {
    const rawCycle = game && game.cycleDays !== undefined ? parseInt(game.cycleDays, 10) : NaN;
    if (Number.isFinite(rawCycle) && rawCycle > 0) {
      return rawCycle;
    }
    if (game && game.id) {
      const regEntry = GAMES_REGISTRY.find((g) => g.id === game.id);
      const regCycle =
        regEntry && regEntry.cycleDays !== undefined ? parseInt(regEntry.cycleDays, 10) : NaN;
      if (Number.isFinite(regCycle) && regCycle > 0) {
        return regCycle;
      }
    }
    return DEFAULT_CYCLE_DAYS;
  }

  /**
   * Calculates the chronological puzzle number (1-based) for a given game.
   * Matches the Python fetch_daily.py arithmetic: (target_date - launch_date).days % effective_cycle + 1
   */
  function getGamePuzzleNum(game, targetDate) {
    if (!game) return 0;
    if (typeof game === 'string') {
      const found = GAMES_REGISTRY.find((g) => g.id === game);
      return found ? getGamePuzzleNum(found, targetDate) : 0;
    }
    if (typeof game.puzzleNum === 'number' && game.puzzleNum > 0) {
      return game.puzzleNum;
    }
    const launchStr = game.launchDate || DEFAULT_LAUNCH_DATE;
    const daysDiff = getLaunchDaysDiff(launchStr, targetDate);
    if (daysDiff === null || daysDiff < 0) return 0;
    const effectiveCycle = resolveGameCycleDays(game);
    return (daysDiff % effectiveCycle) + 1;
  }

  /**
   * Checks if a game is newly released (first 30 calendar days from launchDate, without modulo wrapping).
   */
  function isNewGame(game, targetDate) {
    if (!game) return false;
    if (typeof game === 'string') {
      const found = GAMES_REGISTRY.find((g) => g.id === game);
      return found ? isNewGame(found, targetDate) : false;
    }
    if (game.status === 'coming_soon') return false;
    if (typeof game.isNew === 'boolean') return game.isNew;
    if (!game.launchDate && typeof game.puzzleNum === 'number' && game.puzzleNum > 0) {
      return game.puzzleNum >= 1 && game.puzzleNum <= 30;
    }
    const launchStr = game.launchDate || DEFAULT_LAUNCH_DATE;
    const daysDiff = getLaunchDaysDiff(launchStr, targetDate);
    return daysDiff !== null && daysDiff >= 0 && daysDiff < 30;
  }

  // ────────────────────────────────────────────────────────
  // Shared Daily Progress & UTC Midnight Countdown Helper
  // ────────────────────────────────────────────────────────
  const FootyDailyProgress = (() => {
    const COMPLETED_STATUSES = new Set(['won', 'partial', 'loss']);
    const NEXT_PRIORITY = {
      unplayed: 1,
      in_progress: 2,
    };

    function getMsUntilUtcMidnight(nowInput) {
      const now =
        nowInput instanceof Date
          ? nowInput
          : typeof nowInput === 'number'
            ? new Date(nowInput)
            : new Date();
      const nextMidnightUtc = Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate() + 1,
        0,
        0,
        0,
        0
      );
      return Math.max(0, nextMidnightUtc - now.getTime());
    }

    function formatUtcCountdown(nowInput) {
      const totalSeconds = Math.max(0, Math.floor(getMsUntilUtcMidnight(nowInput) / 1000));
      const hours = Math.floor(totalSeconds / 3600);
      const minutes = Math.floor((totalSeconds % 3600) / 60);
      const seconds = totalSeconds % 60;
      const pad = (n) => String(n).padStart(2, '0');
      return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
    }

    function startUtcCountdown(onTick, intervalMs = 1000) {
      if (typeof onTick === 'function') {
        onTick(formatUtcCountdown());
      }
      if (typeof setInterval !== 'function') {
        return () => {};
      }
      const timerId = setInterval(() => {
        if (typeof onTick === 'function') {
          onTick(formatUtcCountdown());
        }
      }, intervalMs);
      if (timerId && typeof timerId.unref === 'function') {
        timerId.unref();
      }
      let stopped = false;
      return () => {
        if (stopped) return;
        stopped = true;
        if (typeof clearInterval === 'function') {
          clearInterval(timerId);
        }
      };
    }

    function resolveLocale(opts = {}) {
      if (opts.lang === 'es' || opts.locale === 'es') return 'es';
      if (opts.lang === 'en' || opts.locale === 'en') return 'en';
      const isI18nEs =
        typeof FootyI18n !== 'undefined' &&
        typeof FootyI18n.getLang === 'function' &&
        FootyI18n.getLang() === 'es';
      const isPathEs =
        typeof window !== 'undefined' &&
        window.location &&
        typeof window.location.pathname === 'string' &&
        (window.location.pathname === '/es' ||
          window.location.pathname.startsWith('/es/') ||
          window.location.pathname.includes('/es/'));
      return isI18nEs || isPathEs ? 'es' : 'en';
    }

    function inferContext(opts = {}) {
      if (opts.context === 'hub' || opts.context === 'game') return opts.context;
      const pathname =
        typeof window !== 'undefined' &&
        window.location &&
        typeof window.location.pathname === 'string'
          ? window.location.pathname
          : '';
      if (pathname.includes('/games/')) return 'game';
      if (
        pathname === '/' ||
        pathname === '/index.html' ||
        pathname === '/es' ||
        pathname === '/es/' ||
        pathname === '/es/index.html'
      ) {
        return 'hub';
      }
      return 'root';
    }

    function extractGameFile(gameOrFile) {
      if (!gameOrFile) return '';
      if (typeof gameOrFile === 'string') {
        return gameOrFile.replace(/^.*\//, '');
      }
      if (gameOrFile.file) return String(gameOrFile.file).replace(/^.*\//, '');
      if (gameOrFile.link) return String(gameOrFile.link).replace(/^.*\//, '');
      if (gameOrFile.id) return `${gameOrFile.id}.html`;
      return '';
    }

    function resolveGameUrl(gameOrFile, opts = {}) {
      const file = extractGameFile(gameOrFile);
      if (!file) return '#';
      const lang = resolveLocale(opts);
      const context = inferContext(opts);
      if (context === 'game') {
        return file;
      }
      if (context === 'hub') {
        return `games/${file}`;
      }
      return lang === 'es' ? `/es/games/${file}` : `../games/${file}`;
    }

    function resolveHubUrl(opts = {}) {
      const lang = resolveLocale(opts);
      const context = inferContext(opts);
      if (context === 'game') {
        return lang === 'es' ? '../../es/' : '/';
      }
      return lang === 'es' ? '/es/' : '/';
    }

    function getLocalizedGameTitle(game, lang) {
      if (!game) return '';
      if (lang === 'es' && game.name_es) return game.name_es;
      if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function' && game.nameKey) {
        const translated = FootyI18n.t(game.nameKey, {}, lang);
        if (translated && translated !== game.nameKey) return translated;
      }
      return game.defaultName || game.name || game.id || '';
    }

    function getSnapshot(opts = {}) {
      const lang = resolveLocale(opts);
      const context = inferContext(opts);
      const excludeGameId = opts.excludeGameId || '';
      const sourceList =
        Array.isArray(opts.games) && opts.games.length ? opts.games : GAMES_REGISTRY;
      const liveGames = sourceList.filter((g) => g && g.status !== 'coming_soon');
      const statusByGameId = opts.statusByGameId || null;

      const enriched = liveGames.map((game, originalIndex) => {
        let todayStatus = { status: 'unplayed' };
        if (
          statusByGameId &&
          typeof statusByGameId.get === 'function' &&
          statusByGameId.has(game.id)
        ) {
          todayStatus = statusByGameId.get(game.id);
        } else if (
          statusByGameId &&
          Object.prototype.hasOwnProperty.call(statusByGameId, game.id)
        ) {
          todayStatus = statusByGameId[game.id];
        } else {
          try {
            const storage = new FootyStorage(game.id);
            todayStatus = storage.getTodayStatus();
          } catch (_) {}
        }
        const status = (todayStatus && todayStatus.status) || 'unplayed';
        const isCompleted = COMPLETED_STATUSES.has(status);
        const isNew = isNewGame(game);
        const puzzleNum = getGamePuzzleNum(game);
        const title = getLocalizedGameTitle(game, lang);
        const url = resolveGameUrl(game, { lang, context });

        return {
          id: game.id,
          title,
          icon: game.icon || 'sports_soccer',
          color: game.color || game.accentHex || '#39ff14',
          file: extractGameFile(game),
          url,
          status,
          todayStatus,
          isCompleted,
          isNew,
          puzzleNum,
          originalIndex,
        };
      });

      const total = enriched.length;
      const completed = enriched.filter((g) => g.isCompleted).length;
      const remaining = Math.max(0, total - completed);
      const allCompleted = total > 0 && remaining === 0;
      const percent = total > 0 ? Math.round((completed / total) * 100) : 0;

      const candidates = enriched
        .filter((g) => !g.isCompleted && g.id !== excludeGameId)
        .map((g) => Object.assign({}, g, { rank: NEXT_PRIORITY[g.status] || 1 }));

      candidates.sort((a, b) => {
        const newA = a.isNew ? 0 : 1;
        const newB = b.isNew ? 0 : 1;
        if (newA !== newB) return newA - newB;
        if (a.isNew && b.isNew && a.rank === b.rank && a.puzzleNum !== b.puzzleNum) {
          return a.puzzleNum - b.puzzleNum;
        }
        return a.rank - b.rank || a.originalIndex - b.originalIndex;
      });

      const nextGame = candidates.length > 0 ? candidates[0] : null;

      return {
        completed,
        total,
        remaining,
        percent,
        allCompleted,
        nextGame,
        games: enriched,
        locale: lang,
      };
    }

    return {
      getSnapshot,
      getMsUntilUtcMidnight,
      formatUtcCountdown,
      startUtcCountdown,
      resolveGameUrl,
      resolveHubUrl,
    };
  })();

  function initGameSuggestions(opts = {}) {
    const container = document.getElementById(opts.containerId || 'fa-game-suggestions');
    if (!container) return;

    const currentGame =
      opts.currentGame ||
      (typeof container.getAttribute === 'function'
        ? container.getAttribute('data-current-game')
        : '') ||
      (typeof window !== 'undefined' ? window.GAME_ID : '') ||
      '';
    const rawOtherGames = GAMES_REGISTRY.filter((g) => g.id !== currentGame);

    const isI18n = typeof FootyI18n !== 'undefined';
    const t = (k, fb) => (isI18n ? FootyI18n.t(k, fb) : fb);
    const currentLang = isI18n ? FootyI18n.getLang() : 'en';

    const isSpanishPath =
      typeof window !== 'undefined' &&
      window.location &&
      (window.location.pathname.includes('/es/') || currentLang === 'es');

    const homeUrl = isSpanishPath ? '../../es/' : '/';
    const sectionTitle = t('more_daily_challenges', 'MORE DAILY CHALLENGES');
    const backText = t('back_to_playmaker', '← Back to Playmaker');

    const newText = t('badge_new', 'NEW ✨');
    const solvedText = t('badge_solved', 'SOLVED ✅');
    const partialText = t('badge_partial', 'PARTIAL ⚡');
    const failedText = t('badge_failed', 'MISSED ❌');
    const inProgressText = t('badge_in_progress', 'IN PROGRESS ⏳');

    const STATUS_PRIORITY = {
      unplayed: 1,
      in_progress: 2,
      won: 3,
      partial: 4,
      loss: 5,
    };

    const otherGames = rawOtherGames.map((game, originalIndex) => {
      let todayStatus = { status: 'unplayed' };
      try {
        const storage = new FootyStorage(game.id);
        todayStatus = storage.getTodayStatus();
      } catch (_) {}
      const rank = STATUS_PRIORITY[todayStatus.status] || 1;
      const isNew = isNewGame(game);
      const puzzleNum = getGamePuzzleNum(game);
      return {
        ...game,
        todayStatus,
        rank,
        isNew,
        puzzleNum,
        originalIndex,
      };
    });

    // Boost new games (puzzles #1 to #30) so they appear first during that time.
    // Ties break by status priority rank, then newer puzzle, then original order.
    otherGames.sort((a, b) => {
      const newA = a.isNew ? 0 : 1;
      const newB = b.isNew ? 0 : 1;
      if (newA !== newB) return newA - newB;
      if (a.isNew && b.isNew && a.rank === b.rank && a.puzzleNum !== b.puzzleNum) {
        return a.puzzleNum - b.puzzleNum;
      }
      return a.rank - b.rank || a.originalIndex - b.originalIndex;
    });

    let cardsHtml = '';
    otherGames.forEach((game) => {
      const rawTitle = t(game.nameKey, game.defaultName);
      const gameTitle = rawTitle === game.nameKey || !rawTitle ? game.defaultName : rawTitle;
      const rawTagline = t(game.taglineKey, game.defaultTagline);
      const gameTagline =
        rawTagline === game.taglineKey || !rawTagline ? game.defaultTagline : rawTagline;
      const statusKey = game.todayStatus ? game.todayStatus.status : 'unplayed';

      let statusBadge = '';
      if (statusKey === 'won') {
        statusBadge = `<span class="fa-suggestion-badge-solved">${solvedText}</span>`;
      } else if (statusKey === 'partial') {
        statusBadge = `<span class="fa-suggestion-badge-partial">${partialText}</span>`;
      } else if (statusKey === 'loss') {
        statusBadge = `<span class="fa-suggestion-badge-failed">${failedText}</span>`;
      } else if (statusKey === 'in_progress') {
        statusBadge = `<span class="fa-suggestion-badge-inprogress">${inProgressText}</span>`;
      }

      const isNew = game.isNew;
      const newBadge = isNew
        ? `<span class="fa-suggestion-badge-new fa-new-game-tag">${newText}</span>`
        : '';

      cardsHtml += `
                <a href="${game.file}" class="fa-suggestion-card" data-game-id="${game.id}" data-status="${statusKey}" data-is-new="${isNew ? 'true' : 'false'}">
                    <div class="fa-suggestion-icon-wrap" style="color: ${game.color}">
                        <span class="material-symbols-outlined fa-suggestion-icon" aria-hidden="true">${game.icon}</span>
                    </div>
                    <div class="fa-suggestion-content">
                        <div class="fa-suggestion-title-row">
                            <span class="fa-suggestion-title" style="color: ${game.color}">${gameTitle}</span>
                            <div class="fa-suggestion-badges">
                                ${newBadge}
                                ${statusBadge}
                            </div>
                        </div>
                        <p class="fa-suggestion-tagline">${gameTagline}</p>
                    </div>
                </a>
            `;
    });

    container.innerHTML = `
            <section class="fa-suggestions-wrapper">
                <div class="fa-suggestions-header">
                    <span class="material-symbols-outlined text-sm text-accent" aria-hidden="true">grid_view</span>
                    <h3>${sectionTitle}</h3>
                </div>
                <div class="fa-suggestions-grid">
                    ${cardsHtml}
                </div>
                <div class="fa-suggestions-back">
                    <a href="${homeUrl}">${backText}</a>
                </div>
            </section>
        `;

    const cardLinks = container.querySelectorAll('.fa-suggestion-card');
    cardLinks.forEach((card, index) => {
      card.addEventListener('click', () => {
        const targetGame = card.getAttribute('data-game-id');
        const targetStatus = card.getAttribute('data-status') || 'unplayed';
        trackEvent('game_suggestion_click', {
          from_game: currentGame,
          to_game: targetGame,
          target_status: targetStatus,
          sort_rank: index + 1,
          locale: currentLang,
        });
      });
    });
  }

  function autoInitSuggestions() {
    const el = document.getElementById('fa-game-suggestions');
    if (el) {
      initGameSuggestions({ containerId: 'fa-game-suggestions' });
    }
  }

  /**
   * Returns true when the user prefers reduced motion (WCAG 2.2 SCR40).
   */
  function prefersReducedMotion() {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

  /**
   * Scrolls an element into view respecting prefers-reduced-motion.
   */
  function scrollToElement(el, opts) {
    if (!el || typeof el.scrollIntoView !== 'function') return;
    const options = Object.assign({}, opts || {});
    options.behavior = prefersReducedMotion() ? 'auto' : options.behavior || 'smooth';
    el.scrollIntoView(options);
  }

  /**
   * Renders an accessible, localized outcome status badge pairing an
   * aria-hidden Material Symbols icon with visible text (WCAG 2.2 SC 1.4.1 / G14 / G205).
   *
   * @param {'solved'|'missed'|'revealed'} status
   * @param {{ compact?: boolean, className?: string }} [opts]
   * @returns {string} HTML string for the badge
   */
  function renderOutcomeBadge(status, opts) {
    const normalized = typeof status === 'string' ? status.trim().toLowerCase() : '';
    if (normalized !== 'solved' && normalized !== 'missed' && normalized !== 'revealed') {
      return '';
    }

    const options = opts && typeof opts === 'object' ? opts : {};
    const isSolved = normalized === 'solved';
    const isRevealed = normalized === 'revealed';
    const iconName = isSolved ? 'check_circle' : isRevealed ? 'visibility' : 'cancel';

    const keyMap = {
      solved: { key: 'outcome_solved', en: 'Solved', es: 'Resuelto' },
      missed: { key: 'outcome_missed', en: 'Missed', es: 'Fallado' },
      revealed: { key: 'outcome_revealed', en: 'Revealed', es: 'Revelado' },
    };
    const cfg = keyMap[normalized];

    const isEs =
      (typeof document !== 'undefined' &&
        document.documentElement &&
        document.documentElement.lang === 'es') ||
      (typeof location !== 'undefined' && location.pathname && location.pathname.includes('/es/'));
    const fallbackLabel = isEs ? cfg.es : cfg.en;
    const label =
      typeof global.FootyI18n !== 'undefined' && typeof global.FootyI18n.t === 'function'
        ? global.FootyI18n.t(cfg.key, fallbackLabel)
        : fallbackLabel;

    const classes = ['fa-outcome-badge', `fa-outcome-badge--${normalized}`];
    if (options.compact) classes.push('fa-outcome-badge--compact');
    if (options.className) classes.push(String(options.className).trim());

    return `<span class="${classes.join(' ')}" data-outcome="${normalized}"><span class="material-symbols-outlined fa-outcome-badge__icon" aria-hidden="true">${iconName}</span><span class="fa-outcome-badge__label">${label}</span></span>`;
  }

  const COMPETITION_LABELS = {
    'uefa-champions-league': 'UEFA Champions League',
    laliga: 'LaLiga',
    'fa-cup': 'FA Cup',
    'premier-league': 'Premier League',
    'serie-a': 'Serie A',
    bundesliga: 'Bundesliga',
    'ligue-1': 'Ligue 1',
  };

  const EN_SHORT_MONTHS = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  const ES_SHORT_MONTHS = [
    'ene',
    'feb',
    'mar',
    'abr',
    'may',
    'jun',
    'jul',
    'ago',
    'sep',
    'oct',
    'nov',
    'dic',
  ];

  /**
   * Formats a competition slug (e.g. "uefa-champions-league") into a clean display title.
   * Falls back to hyphen-to-space title case for unknown slugs.
   *
   * @param {string} slug
   * @returns {string}
   */
  function formatCompetition(slug) {
    if (slug == null) return '';
    const raw = String(slug).trim();
    if (!raw) return '';
    const key = raw.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(COMPETITION_LABELS, key)) {
      return COMPETITION_LABELS[key];
    }
    return raw
      .replace(/[-_]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .split(' ')
      .map((word) => (word ? word.charAt(0).toUpperCase() + word.slice(1).toLowerCase() : ''))
      .join(' ');
  }

  /**
   * Formats an ISO YYYY-MM-DD date string into a localized human-readable date
   * (e.g. "May 17, 2023" in English, "17 may 2023" in Spanish).
   *
   * @param {string} isoDate
   * @param {string} [lang]
   * @returns {string}
   */
  function formatMatchDate(isoDate, lang) {
    if (isoDate == null) return '';
    const raw = String(isoDate).trim();
    if (!raw) return '';

    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    if (!match) return raw;

    const year = parseInt(match[1], 10);
    const month = parseInt(match[2], 10);
    const day = parseInt(match[3], 10);

    if (month < 1 || month > 12 || day < 1 || day > 31) return raw;
    const utcDate = new Date(Date.UTC(year, month - 1, day));
    if (
      utcDate.getUTCFullYear() !== year ||
      utcDate.getUTCMonth() !== month - 1 ||
      utcDate.getUTCDate() !== day
    ) {
      return raw;
    }

    const resolvedLang =
      typeof lang === 'string' && lang.trim()
        ? lang.trim().toLowerCase()
        : (typeof document !== 'undefined' &&
              document.documentElement &&
              document.documentElement.lang === 'es') ||
            (typeof location !== 'undefined' &&
              location.pathname &&
              location.pathname.includes('/es/'))
          ? 'es'
          : 'en';

    if (resolvedLang.startsWith('es')) {
      return `${day} ${ES_SHORT_MONTHS[month - 1]} ${year}`;
    }
    return `${EN_SHORT_MONTHS[month - 1]} ${day}, ${year}`;
  }

  // ────────────────────────────────────────────────────────
  // Public API
  // ────────────────────────────────────────────────────────
  global.FootyUI = {
    FootyAnnouncer,
    announce: (msg, politeness) => FootyAnnouncer.announce(msg, politeness),
    announceHint: (details, opts) => FootyAnnouncer.announceHint(details, opts),
    announceReveal: (details, opts) => FootyAnnouncer.announceReveal(details, opts),
    FootyCatalog,
    loadCatalog: (type) => FootyCatalog.loadSeed(type),
    FootyDialog,
    moveFocusSafely,
    preserveFocusOnRemoval,
    FootyDropdown,
    FootyLives,
    FootyModal,
    FootyStorage,
    FootyWrongGuesses,
    buildBackInTimeLinks,
    initAccentColor,
    share,
    shareWhatsApp,
    buildShareText,
    buildShareUrl,
    getUrlSource,
    buildEmojiGrid,
    formatFee,
    formatCompetition,
    formatMatchDate,
    todayStr,
    toast,
    confirm: confirmModal,
    showFeedback,
    openFeedback,
    getActiveGameMetadata,
    submitFeedbackPayload,
    startVarReview,
    getVarState: () => varState,
    trackEvent,
    trackGuess: (params) => trackEvent('guess', params),
    trackHint: (params) => trackEvent('hint', params),
    trackSkip: (params) => trackEvent('skip', params),
    trackGiveUp: (params) => trackEvent('give_up', params),
    trackExtraLife: (params) => trackEvent('extra_life', params),
    trackVarAppeal: (params) => trackEvent('var_appeal', params),
    trackVarDecision: (params) => trackEvent('var_decision', params),
    trackGameEnd: (params) => trackEvent('game_end', params),
    syncPuzzleOverrides,
    getVisitorId,
    getSessionId,
    normalizeStr,
    CLUB_ALIASES,
    canonicalClub,
    isClubMatch,
    isPlayerMatch,
    initPWAInstall,
    showIOSInstallSheet,
    renderPWABanner,
    initLanguageSwitcher,
    initStatsModal,
    openStatsModal,
    closeStatsModal,
    computeGameStatsData,
    initGameSuggestions,
    GAMES_REGISTRY,
    FootyDailyProgress,
    isNewGame,
    getGamePuzzleNum,
    prefersReducedMotion,
    scrollToElement,
    renderOutcomeBadge,
    FootyConsent,
  };

  global.FootyConsent = FootyConsent;

  // DOM Ready Auto-initializations
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      FootyAnnouncer.init();
      initAnalyticsAndConsent();
      initFeedbackSystem();
      initPWAInstall();
      initLanguageSwitcher();
      initDelegatedAnalyticsTracking();
      initHowToPlay();
      initStatsModal();
      autoInitSuggestions();
      trackEvent('page_view');
    });
  } else {
    FootyAnnouncer.init();
    initAnalyticsAndConsent();
    initFeedbackSystem();
    initPWAInstall();
    initLanguageSwitcher();
    initDelegatedAnalyticsTracking();
    initHowToPlay();
    initStatsModal();
    autoInitSuggestions();
    trackEvent('page_view');
  }
})(window);
