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
  ẞ: 'ss',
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
  let s = String(str);
  if (s.includes('(')) {
    s = s.replace(/\s*\(\s*all\s*\)\s*$/i, '');
  }
  let out = '';
  let prevSpace = true;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 65 && c <= 90) {
      out += String.fromCharCode(c + 32);
      prevSpace = false;
    } else if (c === 38) {
      if (!prevSpace) out += ' ';
      out += 'and ';
      prevSpace = true;
    } else if (
      c === 32 ||
      c === 9 ||
      c === 10 ||
      c === 11 ||
      c === 12 ||
      c === 13 ||
      c === 45 ||
      c === 46 ||
      c === 95 ||
      c === 39 ||
      c === 47 ||
      c === 40 ||
      c === 41 ||
      c === 0x0085 ||
      c === 0x00a0 ||
      c === 0x00b4 ||
      c === 0x1680 ||
      (c >= 0x2000 && c <= 0x200a) ||
      c === 0x2019 ||
      c === 0x2028 ||
      c === 0x2029 ||
      c === 0x202f ||
      c === 0x205f ||
      c === 0x3000
    ) {
      if (!prevSpace) {
        out += ' ';
        prevSpace = true;
      }
    } else if (c === 0xfeff || (c >= 0x200b && c <= 0x200f) || (c >= 0x202a && c <= 0x202e)) {
      continue;
    } else if (c > 127) {
      const mapped =
        FAST_DIACRITIC_MAP[s[i]] ||
        s[i]
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase();
      if (mapped) {
        out += mapped;
        prevSpace = false;
      }
    } else {
      out += s[i];
      prevSpace = false;
    }
  }
  if (prevSpace && out.length > 0) {
    out = out.slice(0, -1);
  }
  return out;
}

const _expandMap = (str, includeFirst) => {
  const out = {};
  str.split(';').forEach((g) => {
    const [val, ...keys] = g.split('|');
    out[includeFirst ? val : normalizeStr(val)] = val;
    keys.forEach((k) => {
      out[k] = val;
    });
  });
  return out;
};

const _expandMultiMap = (str) => {
  const out = {};
  str.split(';').forEach((g) => {
    const parts = g.split('|');
    const canon = parts[0];
    if (!canon) return;
    parts.forEach((k) => {
      if (!k) return;
      if (!out[k]) out[k] = [canon];
      else if (!out[k].includes(canon)) out[k].push(canon);
    });
  });
  return out;
};

// BEGIN GENERATED: NATIONALITY_MAP (from data/nationality_taxonomy.json — run `npm run build:runtime`)
export const NATIONALITY_MAP = /* @__PURE__ */ _expandMultiMap(
  'afghanistan|afghan;albania|albanian;algeria|algerian;american samoa|american samoan;' +
    'american virgin islands|u s virgin islands|united states virgin islands|us virgin islander|us virgin islands|virgin islands u s;' +
    'andorra|andorran;angola|angolan;anguilla|anguillan;antigua and barbuda|antiguan;' +
    'argentina|argentine|argentinian;armenia|armenian;aruba|aruban;australia|australian;' +
    'austria|austrian;azerbaijan|azerbaijani;bahamas|bahamian|the bahamas;bahrain|bahraini;' +
    'bangladesh|bangladeshi;barbados|barbadian;belarus|belarusian;belgium|belgian;' +
    'belize|belizean;benin|beninese;bermuda|bermudian;bhutan|bhutanese;bolivia|bolivian;' +
    'bonaire|bonaire sint eustatius and saba|bonairean;' +
    'bosnia and herzegovina|bosnia|bosnia herzegovina|bosnian;botswana|motswana;' +
    'brazil|brasil|brazilian;' +
    'british virgin islands|british virgin islander|virgin islands british;' +
    'brunei darussalam|brunei|bruneian;bulgaria|bulgarian;burkina faso|burkinabe;' +
    'burundi|burundian;cambodia|cambodian;cameroon|cameroonian;canada|canadian;' +
    'cape verde|cabo verde|cape verdean;cayman islands|caymanian;' +
    'central african republic|central african;chad|chadian;chile|chilean;' +
    'china|china pr|chinese|people s republic of china;chinese taipei|taiwan|taiwanese;' +
    'colombia|colombian;comoros|comorian;' +
    'congo|congo brazzaville|congolese|republic of the congo;cook islands|cook islander;' +
    'costa rica|costa rican;croatia|croatian;cuba|cuban;curacao|curacaoan;cyprus|cypriot;' +
    'czech republic|czech|czechia;denmark|danish;djibouti|djiboutian;' +
    'dominican republic|dominican;dominica|dominican;' +
    'dr congo|congo dr|congo kinshasa|democratic republic of the congo|dr congolese|zaire;' +
    'ecuador|ecuadorian;egypt|egyptian;el salvador|salvadoran;england|english;' +
    'equatorial guinea|equatoguinean;eritrea|eritrean;estonia|estonian;' +
    'eswatini|swazi|swaziland;ethiopia|ethiopian;falkland islands|falkland islander;' +
    'faroe islands|faroese;fiji|fijian;finland|finnish;france|french;' +
    'french guiana|french guianese;gabon|gabonese;georgia|georgian;' +
    'germany|east germany|german|west germany;ghana|ghanaian;gibraltar|gibraltarian;' +
    'greece|greek;grenada|grenadian;guadeloupe|guadeloupean;guam|guamanian;' +
    'guatemala|guatemalan;guinea bissau|bissau guinean;guinea|guinean;guyana|guyanese;' +
    'haiti|haitian;honduras|honduran;hong kong|hong kong china|hong konger|hongkong;' +
    'hungary|hungarian;iceland|icelandic;india|indian;indonesia|indonesian;' +
    'iran|ir iran|iranian|islamic republic of iran;iraq|iraqi;' +
    'ireland|irish|republic of ireland;isle of man|manx;israel|israeli;italy|italian;' +
    'ivory coast|cote d ivoire|ivorian;jamaica|jamaican;japan|japanese;jersey|jerseyman;' +
    'jordan|jordanian;kazakhstan|kazakh|kazakhstani;kenya|kenyan;kiribati|i kiribati;' +
    'kosovo|kosovan;kuwait|kuwaiti;kyrgyzstan|kyrgyz|kyrgyz republic;laos|lao pdr|laotian;' +
    'latvia|latvian;lebanon|lebanese;lesotho|basotho;liberia|liberian;libya|libyan;' +
    'liechtenstein|liechtensteiner;lithuania|lithuanian;luxembourg|luxembourgish;' +
    'macao|macanese|macau;madagascar|malagasy;malawi|malawian;malaysia|malaysian;' +
    'maldives|maldivian;mali|malian;malta|maltese;marshall islands|marshallese;' +
    'martinique|martiniquais;mauritania|mauritanian;mauritius|mauritian;mexico|mexican;' +
    'micronesia|federated states of micronesia|micronesian;moldova|moldovan;' +
    'monaco|monegasque;mongolia|mongolian;montenegro|montenegrin;montserrat|montserratian;' +
    'morocco|moroccan;mozambique|mozambican;myanmar|burma|burmese;namibia|namibian;' +
    'nauru|nauruan;nepal|nepalese;netherlands|dutch|holland|the netherlands;' +
    'new caledonia|neukaledonien|new caledonian;new zealand|new zealander;' +
    'nicaragua|nicaraguan;nigeria|nigerian;niger|nigerien;' +
    'north korea|dpr korea|korea dpr|korea north|north korean;' +
    'north macedonia|fyr macedonia|macedonia|macedonian|north macedonian;' +
    'northern ireland|northern irish;norway|norwegian;oman|omani;pakistan|pakistani;' +
    'palau|palauan;palestine|palestinian;panama|panamanian;' +
    'papua new guinea|papua new guinean;paraguay|paraguayan;peru|peruvian;' +
    'philippines|filipino;poland|polish;portugal|portuguese;puerto rico|puerto rican;' +
    'qatar|qatari;reunion|reunionese;romania|romanian;' +
    'russia|russian|russian federation|soviet union|ussr;rwanda|rwandan;' +
    'saint martin|saint martinoise;samoa|samoan;san marino|sammarinese;' +
    'sao tome and principe|sao tomean;saudi arabia|saudi|saudi arabian;scotland|scottish;' +
    'senegal|senegalese;serbia|serbia and montenegro|serbian|yugoslavia;' +
    'seychelles|seychellois;sierra leone|sierra leonean;singapore|singaporean;' +
    'sint maarten|sint maartener;slovakia|slovak|slovakian;slovenia|slovene|slovenian;' +
    'solomon islands|solomon islander;somalia|somali;south africa|south african;' +
    'south korea|korea republic|korea south|republic of korea|south korean;' +
    'south sudan|south sudanese|southern sudan;spain|spanish;sri lanka|sri lankan;' +
    'st kitts and nevis|kittitian|saint kitts and nevis;st lucia|saint lucia|saint lucian;' +
    'st vincent and the grenadines|saint vincent and the grenadines|st vincent and grenadinen|st vincent and grenadines|vincentian;' +
    'sudan|sudanese;suriname|surinamese;sweden|swedish;switzerland|swiss;' +
    'syria|syrian|syrian arab republic;tahiti|french polynesia|tahitian;tajikistan|tajik;' +
    'tanzania|tanzanian;thailand|thai;the gambia|gambia|gambian;' +
    'timor leste|east timor|timorese;togo|togolese;tonga|tongan;' +
    'trinidad and tobago|trinidadian;tunisia|tunisian;turkey|turkish|turkiye;' +
    'turkmenistan|turkmen;' +
    'turks and caicos islands|turks and caicos islander|turks and caicosinseln;' +
    'tuvalu|tuvaluan;uganda|ugandan;ukraine|ukrainian;united arab emirates|emirati|u a e|uae;' +
    'united kingdom|british|great britain|uk;' +
    'united states|american|u s a|united states of america|usa;uruguay|uruguayan;' +
    'uzbekistan|uzbek;vanuatu|ni vanuatu;vatican city|holy see|vatican;venezuela|venezuelan;' +
    'vietnam|viet nam|vietnamese;wales|welsh;yemen|yemeni;zambia|zambian;zimbabwe|zimbabwean'
);
// END GENERATED: NATIONALITY_MAP

const _normNat = (s) =>
  normalizeStr(s || '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export function canonicalizeCountry(country) {
  if (!country || typeof country !== 'string') return '';
  const raw = country.trim();
  if (!raw) return '';
  const norm = _normNat(raw);
  const canons = NATIONALITY_MAP[norm];
  return canons && canons.length === 1 ? canons[0] : raw;
}

/**
 * Common club aliases and equivalence mapping
 */
// BEGIN GENERATED: CLUB_ALIASES (from data/aliases_config.json — run `npm run build:runtime`)
export const CLUB_ALIASES = /* @__PURE__ */ _expandMap(
  '08 homburg|fc 08 homburg;1 fc koln|cologne|fc koln|fussball club koln|koln;' +
    '1 fc nurnberg|1 fc nuremberg|nuremberg|nurnberg;a salzburg|salzburg a;abha|abha club;' +
    'ac milan|associazione calcio milan|milan;' +
    'acf fiorentina|associazione calcio fiorentina|fiorentina;' +
    'ae kifisias|athlitiki enosi kifisias|kifisia;ae larisa|athlitiki enosi larisas;' +
    'aek athens|aek|athlitiki enosi konstantinoupoleos|pae aek;afc ajax|ajax|ajax amsterdam;' +
    'akhmat grozny|rfk akhmat grozny;al ahli doha|al ahli sc doha;' +
    'al ahli saudi|al ahli saudi fc;al duhail|al duhail sc;' +
    'al ettifaq|al ettifaq football club;al fateh|al fateh club;al hazem|al hazem sport club;' +
    'al hilal|al hilal saudi;al ittihad alexandria|ittihad alex;' +
    'al ittihad|al ittihad club|al ittihad jeddah;al khaleej|al khaleej club saihat;' +
    'al kholood|al kholood club;al najma|al najma sport club;al okhdood|al okhdood club;' +
    'al riyadh|al riyadh saudi club;al taawoun|al taawoun football club;' +
    'alaves|deportivo alaves|deportivo alaves s a d;america coapa|america premier;' +
    'ankara bb|bb ankara;anzhi|anzhi makhachkala;apol limassol|apollon limassol;' +
    'argentinos jrs|argentinos juniors|asociacion atletica argentinos juniors;' +
    'arsenal de sarandi|arsenal sarandi;as monaco|association sportive de monaco|monaco;' +
    'as roma|associazione sportiva roma|roma;asteras tripolis|a g s asteras tripolis;' +
    'aston villa;atalanta|atalanta bc|atalanta bergamasca calcio s p a;' +
    'athletic bilbao|athletic|athletic club|bilbao;' +
    'athletico pr|athletico paranaense|atletico paranaense|atletico pr|clube atletico paranaense;' +
    'atl nacional|atletico nacional;atlanta united|atlanta united football club;' +
    'atletico madrid b|atl madrileno|atletico madrileno;' +
    'atletico madrid|atl madrid|atleti|atletico|atletico de madrid|atletico de madrid s a d;' +
    'atletico mg|atletico mineiro|clube atletico mineiro;atromitos|aps atromitos athinon;' +
    'augsburg|fussball club augsburg 1907;bangu rj|bangu;banik ostrava|banik ostrava a s;' +
    'barbara|barbara calcio;' +
    'barcelona sc|barcelona guayaquil|barcelona sporting club|guayaquil|guayaquil city|ldu guayaquil;' +
    'barcelona|barca|fc barcelona|futbol barcelona;basel|basel 1893|basel 1893 ag|fcc basel;' +
    'batman belediye|belediye batman;' +
    'bayer leverkusen|b leverkusen|bayer 04 leverkusen|bayer 04 leverkusen fussball|leverkusen;' +
    'bayern munich|bayern|bayern munchen|fc bayern|fc bayern munchen|fc bayern munich;' +
    'beerschot|beerschot v a|beerschot va|g beerschot|germ beerschot|kfco beerschot|vac beerschot;' +
    'benevento|benevento calcio;besiktas|besiktas jimnastik kulubu;' +
    'bingol belediye|belediye bingol;birmingham|birmingham city;' +
    'blau weiss linz|fussballclub blau weiss linz;boca juniors|atletico boca juniors;' +
    'bodo glimt|fotballklubben bodo glimt;' +
    'bohemians 1905|bohemians praha|bohemians praha 1905 a s;bologna|bologna fc 1909;' +
    'borussia dortmund|b dortmund|bor dortmund|dortmund;' +
    'borussia monchengladbach|borussia m gladbach|borussia verein fur leibesubungen 1900 monchengladbach|m gladbach|monchengladbach;' +
    'botafogo|s a f botafogo;brescia|brescia calcio;' +
    'brighton and hove albion|brighton|brighton hove albion;buca 1928|1928 buca;' +
    'bucaspor 1928|1928 bucaspor;c rizespor|caykur rizespor|caykur rizespor kulubu|rizespor;' +
    'cagliari|cagliari calcio;cardiff city|cardiff;' +
    'celta vigo|celta|celta de vigo|real celta de vigo s a d;' +
    'cercle brugge|cercle brugge koninklijke sportvereniging;' +
    'chapecoense|associacao chapecoense de futebol;charlotte|charlotte football club;' +
    'chelsea|chelsea fc|in chelsea;chicago fire|chicago fire soccer club;' +
    'chivas|deportivo guadalajara|deportivo guadalajara s a de c v;' +
    'cincinnati|football club cincinnati;ciudad nueva|nueva ciudad;clermont foot 63|clermont;' +
    'club brugge|bruges|brugge|brugge koninklijke voetbalvereniging|brugge kv|club brugge kv;' +
    'como 1907|como;coventry|coventry city;cremonese|unione sportiva cremonese s p a;' +
    'cruz azul|cd cruz azul;cruzeiro|cruzeiro esporte clube;cska moscow|pfk cska moskva;' +
    'cupello|cupello calcio;damac|damac football club;darmstadt 98|darmstadt;' +
    'dep la coruna|deportivo de la coruna|deportivo la coruna|rc deportivo de la coruna|rc deportivo la coruna;' +
    'derince bld|bld derince;desportivo aves|desportivo aves 2020;dijon|dijon fco;' +
    'dinamo zagreb|croatia zagreb|d zagreb|din zagreb|gnk dinamo zagreb;' +
    'dnipro|dnipro dnipropetrovsk|dnipro dnipropetrovsk 2020;dundee united|dundee utd;' +
    'dynamo moscow|dinamo moscow|dinamo moskva;ec bahia|bahia|esporte clube bahia;' +
    'ec vitoria|esporte clube vitoria|vitoria;eintracht frankfurt|e frankfurt|frankfurt;' +
    'elche|elche s a d;elversberg|sv 07 elversberg;emirates|emirates club;' +
    'erzurum bb|bb erzurum;' +
    'espanyol|espanyol barcelona|rcd espanyol|rcd espanyol de barcelona|reial deportiu espanyol de barcelona s a d;' +
    'estoril|estoril praia|gd estoril praia|grupo desportivo estoril praia;' +
    'eto gyor|eto|eto fc;fc copenhagen|copenhagen;fc porto|porto;' +
    'fcsb|fotbal fcsb sa|steaua|steaua bucharest|steaua bucuresti;fenerbahce|fenerbahce sk;' +
    'feyenoord rotterdam|feyenoord;flamengo|clube de regatas do flamengo|cr flamengo;' +
    'foligno|foligno calcio;fondi|fondi calcio;fortaleza|fortaleza esporte clube;' +
    'freiburg|sport club freiburg;frosinone|frosinone calcio;' +
    'g bordeaux|fc girondins de bordeaux|girondins bordeaux|girondins de bordeaux;' +
    'galatasaray|galatasaray sk;gaziantepspor|gaziantepspor 2020;' +
    'genclerbirligi|genclerbirligi spor kulubu;gil vicente|gil vicente futebol clube;' +
    'girona|girona s a d;glykon neron|ao glykon neron;' +
    'gremio|gremio foot ball porto alegrense;gz r and f|guangzhou r and f;' +
    'hajduk split|hnk hajduk split;hamburger|hamburg|hamburger sv;hannover 96|hannover;' +
    'hanoi t and t|t and t hanoi;hatria|hatria calcio;heerenveen|sportclub heerenveen;' +
    'heidenheim 1846|fussballclub heidenheim 1846;heidenheim|1 fussballclub heidenheim 1846;' +
    'hertha berlin|hertha bsc;hull city|hull;indep santa fe|independiente santa fe;' +
    'industriya borovs|индустрия боровс;industriya obnins|индустрия обнинс;' +
    'ingolstadt 04|ingolstadt;inter miami|inter miami cf;' +
    'inter milan|fc internazionale|fc internazionale milano|football internazionale milano s p a|inter|internazionale;' +
    'ipswich town|ipswich;junior|atletico junior;juventude|esporte clube juventude;' +
    'juventus|juve|juve e|juventus fc;kapan|капан;' +
    'krylya sovetov samara|pfk krylya sovetov samara;ksc lokeren|ksc lokeren 2020;' +
    'la galaxy|los angeles galaxy;lafc|los angeles football club;las palmas|ud las palmas;' +
    'lask|lask linz;latina|latina calcio;' +
    'lausanne sport|football club lausanne sport|lausanne|sport lausanne;' +
    'le havre|le havre ac;lecce|unione sportiva lecce;leeds united|leeds;' +
    'legia warszawa|legia warsaw|legia warszawa spolka akcyjna;' +
    'leicester city|leicester|leicester sa;lens|racing club de lens;' +
    'levante|levante union deportiva s a d;lierse|lierse 2018;lille osc|lille|losc lille;' +
    'liverpool montevideo;livorno|livorno 1915;loko moscow|loko moskau;' +
    'lokomotiv moscow|fc lokomotiv moscow|lokomotiv moskva|футбольныи клуб локомотив москва;' +
    'lommel|lommel sk;los angeles|los angeles fc;luton|luton town;' +
    'lyngby|lyngby bk|lyngby boldklub;' +
    'lyon|lyon decines|ol|ol lyon|olymp lyon|olympique lyon|olympique lyonnais;' +
    'mainz 05|1 fsv mainz 05|fsv mainz 05|mainz;' +
    'mallorca|rcd mallorca|real deportivo mallorca s a d;malmo ff|malmo fotbollforening;' +
    'manchester city|man city;manchester united|man united|man utd;' +
    'marseille|olympique de marseille|olympique marseille|om;' +
    'mechelen|kv mechelen|yellow red koninklijke voetbalclub mechelen;' +
    'metalist kharkiv|metalist kharkiv 2016;metallurg metizn|металлург метизн;' +
    'metallurg mtsop|mtsop metallurg;minnesota|minnesota united;montpellier hsc|montpellier;' +
    'moreirense|moreirense futebol clube;narnese|narnese calcio;neas ionias|ao neas ionias;' +
    'neos asteras|ao neos asteras;new york city;new york red bulls;' +
    'newcastle jets|newcastle united jets;newcastle united|newcastle;nk slavonac|slavonac nk;' +
    'norwich city|norwich;nottingham forest|forest|nott m forest|nottingham|nottm forest;' +
    'novi grad s|s novi grad;novi|novi calcio|rfk novi;' +
    'olympiacos|olympiakos|olympiakos syndesmos filathlon peiraios;orlando|orlando city;' +
    'paderborn 07|paderborn|sc paderborn;palmeiras|sociedade esportiva palmeiras;' +
    'panathinaikos|panathinaikos athlitikos omilos;' +
    'paok|panthessalonikios athlitikos omilos konstantinoupoliton|paok salonika|paok saloniki;' +
    'paris saint germain|paris sg|psg;parma|parma calcio 1913;pescara|delfino pescara 1936;' +
    'peterborough|peterborough united;pisa|pisa sporting;polatli 1926|1926 polatli;' +
    'psv eindhoven|eindhovense voetbalvereniging philips sport vereniging|psv|psv 35;' +
    'pune city|fc pune city;queens park rangers;r charleroi|r charleroi sc;' +
    'r strasbourg|racing club de strasbourg|racing strasbourg|rc strasbourg|rc strasbourg alsace|strasbourg|strasbourg alsace;' +
    'racing club;racing santander|real racing club de santander;raec mons|raec mons 2015;' +
    'rapid|sportklub rapid;rayo vallecano|rayo vallecano de madrid s a d;' +
    'rb leipzig|leipzig|rasenballsport leipzig;' +
    'real betis|betis|real betis balompie|real betis balompie s a d;' +
    'real madrid|real madrid dep;real oviedo|real oviedo s a d;' +
    'real sociedad|r sociedad|real sociedad de futbol s a d;' +
    'recr huelva|recreativo de huelva|recreativo huelva;' +
    'red bull salzburg|fc red bull salzburg|fussballclub red bull salzburg|rb salzburg|salzburg;' +
    'red star|crvena zvezda|fudbalski klub crvena zvezda beograd|red star belgrade;' +
    'rimini|rimini calcio;rio ave|rio ave futebol clube;rio grande|grande rio;' +
    'royal charleroi sporting|charleroi;saarbrucken|fv saarbrucken;' +
    'saint pierroise|js saint pierroise;salernitana|salernitana 1919;' +
    'san martin san juan|san martin de san juan;santos laguna|santos laguna s a de c v;' +
    'santos|santos futebol clube;sao paulo|sao paulo futebol clube;' +
    'sassuolo|unione sportiva sassuolo calcio;schalke 04|fc schalke 04|schalke;' +
    'sevastopol|sevastopol 2014;sevilla|sevilla fc|sevilla s a d;' +
    'shakhtar d|fc shakhtar donetsk|shakhtar donetsk;sheffield united|sheff utd;' +
    'sheriff tiraspol|fc sheriff tiraspol;shrewsbury|shrewsbury town;skd|скд;' +
    'sl benfica|benfica;slavia prague|slavia praha;spartak moscow|spartak moskva;' +
    'spartak peresvet|спартак пересвет;spezia|spezia calcio;' +
    'sporting cp|sporting|sporting lisbon;sporting gijon|sporting de gijon;' +
    'sr brasov|brasov sr;ss lazio|lazio|societa sportiva lazio s p a;' +
    'ssc napoli|napoli|societa sportiva calcio napoli;' +
    'st louis city|st louis city soccer club;st martin m|m st martin;' +
    'st pauli|fussball club st pauli von 1910;stade brestois 29|stade brestois;' +
    'stade reims|stade de reims;stade rennais|rennes|stade rennais fc;' +
    'stal kamyanske 2018|pfk stal kamyanske 2018;stoke city|stoke;' +
    'sturm graz|sportklub puntigamer sturm graz;swansea city|swansea;' +
    'tambov 2021|pfk tambov 2021;tecos uag|uag tecos;telstar|sportclub telstar;' +
    'tianjin tianhai|tianjin quanjian|tj quanjian|tj tianhai;tijuana|club tijuana;' +
    'toluca|deportivo toluca;torino|torino calcio;tottenham hotspur|spurs|tottenham;' +
    'tsg hoffenheim|1899 hoffenheim|hoffenheim|tsg 1899 hoffenheim|turn und sportgemeinschaft 1899 hoffenheim fussball spielbetriebs;' +
    'u catolica|universidad catolica;u craiova|univ craiova;udinese|udinese calcio;' +
    'unam pumas|pumas|pumas unam|unam;union berlin|fussballclub union berlin;' +
    'union sg|union saint gilloise;uso|uso calcio;uta arad|asociatia fotbal uta arad;' +
    'valencia|valencia cf|valencia s a d;verona|hellas verona;' +
    'vfb stuttgart|stuttgart|verein fur bewegungsspiele stuttgart 1893;' +
    'vfl wolfsburg|verein fur leibesubungen wolfsburg|wolfsburg;vicenza|lr vicenza;' +
    'viking fotballklubb|viking fk;villarreal|villarreal cf|villarreal s a d;' +
    'vit guimaraes|vitoria de guimaraes|vitoria guimaraes|vitoria sc;' +
    'vittoria|vittoria calcio;werder bremen|sportverein werder bremen von 1899;' +
    'west brom|west bromwich albion;west ham united|west ham;wigan|wigan athletic;' +
    'willem ii|willem;winterthur|fussballclub winterthur;' +
    'wolverhampton wanderers|wolverhampton|wolves;zavolzhye engels|заволжье энгельс;' +
    'zenit s pb|ao fk zenit sankt peterburg|ao zenit sankt peterburg|zenit saint petersburg',
  true
);
// END GENERATED: CLUB_ALIASES

const _brState = /-[A-Z]{2}$/;
const _stripDisbandmentSuffix = (str) =>
  String(str || '')
    .replace(/\s*\(\s*-\d{4}\s*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// BEGIN GENERATED: CLUB_AFFIX_RULES (from scripts/build_runtime.js — run `npm run build:runtime`)
const _clubAffixPrefixRe =
  /^(1\s+fc|1\s+fsv|fc|cf|ac|as|ss|sv|sc|sd|cd|ud|rc|rcd|fk|sk|bk|if|ifk|ogc|us|afc|ca|vfb|vfl|tsg|bsc|fsv|sl|ssc|acf|rsc|krc|hnk|uc|kv|ao|pfk|aps)\s+/;
const _clubAffixSuffixRe = /\s+(fc|cf|cfc|sc|bk|sv|ac|sd|ud|rc|afc|bc|cp|osc|fk|kv)$/;
const _ambiguousAffixStems = new Set(['atletico', 'inter', 'sporting', 'athletic', 'vitoria']);
// END GENERATED: CLUB_AFFIX_RULES

const _stripClubAffixBase = (norm) =>
  norm.replace(_clubAffixPrefixRe, '').replace(_clubAffixSuffixRe, '').trim() || norm;

export function canonicalClub(str) {
  if (!str) return '';
  const raw = _stripDisbandmentSuffix(str);
  const norm = normalizeStr(raw);
  if (!norm) return '';
  if (CLUB_ALIASES[norm]) return CLUB_ALIASES[norm];
  const cleanKey = norm.replace(/[,"]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (cleanKey !== norm && CLUB_ALIASES[cleanKey]) return CLUB_ALIASES[cleanKey];
  // Preserve Brazilian state suffixes like -SC, -AC, -SP, -MG, -RJ, -BA, -RS, -PR, -PE, -CE, -GO
  if (_brState.test(raw)) return norm;
  const stripped = _stripClubAffixBase(norm);
  if (
    stripped !== norm &&
    _ambiguousAffixStems.has(stripped) &&
    CLUB_ALIASES[stripped] &&
    CLUB_ALIASES[stripped] !== stripped
  ) {
    return norm;
  }
  if (CLUB_ALIASES[stripped]) return CLUB_ALIASES[stripped];
  return stripped;
}

export function stripClubAffixes(str) {
  const norm = normalizeStr(_stripDisbandmentSuffix(str));
  if (!norm) return '';
  return _stripClubAffixBase(norm)
    .replace(
      /\b(?:fc|cf|cfc|afc|sc|ac|ssc|as|rc|cd|ud|sd|sv|vfb|vfl|rb|tsg|fk|sk|club|de|futbol)\b/g,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
}

export function evidenceMentionsClub(evidenceText, requiredClub) {
  const clean = (s) =>
    normalizeStr(_stripDisbandmentSuffix(s))
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const rawClub = _stripDisbandmentSuffix(requiredClub);
  const e = clean(evidenceText);
  const c = clean(rawClub);
  if (!e || !c) return false;
  const target = canonicalClub(rawClub);
  let pad = ` ${e} `;
  const abbrevMatch = !CLUB_ALIASES[c]
    ? c.match(/^([a-z]|atl|bor|dep|din|germ|indep|ph|vit)\s+([a-z]{2,}(?:\s+[a-z]{2,})?)$/)
    : null;
  const abbrevPrefix = abbrevMatch && abbrevMatch[2].length >= 5 ? abbrevMatch[1] : '';
  const abbrevSuffix = abbrevMatch && abbrevMatch[2].length >= 5 ? abbrevMatch[2] : '';
  const keys = Object.keys(CLUB_ALIASES);
  const cands = [c];
  if (target) {
    for (const k of keys) {
      if (CLUB_ALIASES[k] === target && !cands.includes(k)) cands.push(k);
    }
  }
  if (!CLUB_ALIASES[c] && !_brState.test(rawClub)) {
    const core = stripClubAffixes(c);
    if (
      core.length > 2 &&
      !(
        core !== c &&
        _ambiguousAffixStems.has(core) &&
        CLUB_ALIASES[core] &&
        CLUB_ALIASES[core] !== target
      ) &&
      (!CLUB_ALIASES[core] || CLUB_ALIASES[core] === target) &&
      !cands.includes(core)
    ) {
      cands.push(core);
    }
  }
  const comp = keys.filter(
    (k) =>
      k.includes(' ') &&
      CLUB_ALIASES[k] !== target &&
      !(abbrevSuffix && k.startsWith(abbrevPrefix) && k.endsWith(` ${abbrevSuffix}`)) &&
      pad.includes(` ${k} `) &&
      !cands.some(
        (cand) =>
          cand.length > k.length && ` ${cand} `.includes(` ${k} `) && pad.includes(` ${cand} `)
      )
  );
  comp.sort((a, b) => b.length - a.length);
  for (const k of comp) pad = pad.split(` ${k} `).join(' ');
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
const _strOf = (v, isPlayer) =>
  typeof v === 'object'
    ? (isPlayer ? v.Name || v.name || v.player_name : v.name || v.Name) || ''
    : String(v);
const _hasAlias = (arr, norm, canon) =>
  arr.some((a) => {
    const n = normalizeStr(a);
    return n && (n === norm || (canon && canonicalClub(a) === canon));
  });

export function isClubMatch(guess, target) {
  if (!guess || !target) return false;
  const idG = _extractId(guess, 'club_id');
  const idT = _extractId(target, 'club_id');
  if (idG !== null && idT !== null) {
    if (idG === idT) return true;
    if (/^\d+$/.test(idG) && /^\d+$/.test(idT)) return false;
  }
  const strG = _strOf(guess);
  const strT = _strOf(target);
  if (!strG || !strT) return false;
  const normG = normalizeStr(strG);
  const normT = normalizeStr(strT);
  if (normG && normT && normG === normT) return true;
  const canonG = canonicalClub(strG);
  const canonT = canonicalClub(strT);
  return (
    Boolean(canonG && canonT && canonG === canonT) ||
    _hasAlias(_aliasesOf(guess), normT, canonT) ||
    _hasAlias(_aliasesOf(target), normG, canonG)
  );
}

export function isNationalityMatch(returnedNat, requiredNat) {
  const a = _normNat(returnedNat).replace(/\s+u\d{2}$/, '');
  const b = _normNat(requiredNat).replace(/\s+u\d{2}$/, '');
  if (!a || !b) return false;
  if (a === b) return true;
  const setA = NATIONALITY_MAP[a];
  const setB = NATIONALITY_MAP[b];
  return Boolean(setA && setB && setA.some((c) => setB.includes(c)));
}

export function isPlayerMatch(guess, target) {
  if (!guess || !target) return false;
  const idG = _extractId(guess, 'player_id');
  const idT = _extractId(target, 'player_id');
  if (idG !== null && idT !== null) return idG === idT;
  const strG = _strOf(guess, 1);
  const strT = _strOf(target, 1);
  if (!strG || !strT) return false;
  const normG = normalizeStr(strG);
  const normT = normalizeStr(strT);
  return (
    Boolean(normG && normT && normG === normT) ||
    _hasAlias(_aliasesOf(guess), normT) ||
    _hasAlias(_aliasesOf(target), normG)
  );
}

export async function resolveBoardAwarePlayer({
  rawGuess,
  selected,
  targets,
  secondaryTargets,
  pools,
  fallback,
} = {}) {
  if (selected) return selected;
  const raw = typeof rawGuess === 'string' ? rawGuess.trim() : '';
  const normRaw = raw ? normalizeStr(raw) : '';
  if (!raw || !normRaw) {
    return typeof fallback === 'function' ? await fallback() : null;
  }

  const poolList = [];
  if (Array.isArray(pools)) {
    for (let i = 0; i < pools.length; i++) {
      if (pools[i]) poolList.push(pools[i]);
    }
  } else if (pools) {
    poolList.push(pools);
  }
  const catalogLoaded = globalThis.FootyUI?.FootyCatalog?.getLoadedItems?.('players');
  if (Array.isArray(catalogLoaded) && catalogLoaded.length > 0) {
    poolList.push(catalogLoaded);
  }

  const hydrateById = (pidStr) => {
    if (pidStr === null) return null;
    for (let i = 0; i < poolList.length; i++) {
      const pool = poolList[i];
      if (pool instanceof Map) {
        const hit = pool.get(pidStr);
        if (hit) return hit;
      } else if (Array.isArray(pool)) {
        for (let j = 0; j < pool.length; j++) {
          const p = pool[j];
          if (p && _extractId(p, 'player_id') === pidStr) return p;
        }
      }
    }
    return null;
  };

  const toResolvedTarget = (target, pidStr) => {
    const hydrated = hydrateById(pidStr);
    if (hydrated) {
      return hydrated.Name
        ? hydrated
        : { ...hydrated, Name: _strOf(hydrated, 1) || _strOf(target, 1) };
    }
    const name = _strOf(target, 1);
    if (typeof target === 'object' && target) {
      const out = { ...target, Name: name };
      if (pidStr !== null && out.player_id == null) {
        out.player_id = target.id ?? pidStr;
      }
      return out;
    }
    return name ? { Name: name } : null;
  };

  const matchList = (list) => {
    if (!Array.isArray(list) || list.length === 0) return null;
    const targetPids = new Set();
    for (let i = 0; i < list.length; i++) {
      const target = list[i];
      if (!target) continue;
      const pidStr = _extractId(target, 'player_id');
      if (pidStr !== null) targetPids.add(pidStr);
      const tName = _strOf(target, 1);
      if ((tName && normalizeStr(tName) === normRaw) || isPlayerMatch(raw, target)) {
        return toResolvedTarget(target, pidStr);
      }
    }
    if (targetPids.size > 0) {
      for (let i = 0; i < poolList.length; i++) {
        const pool = poolList[i];
        if (pool instanceof Map) {
          for (const pidStr of targetPids) {
            const rec = pool.get(pidStr);
            if (rec && isPlayerMatch(raw, rec)) {
              return rec.Name ? rec : { ...rec, Name: _strOf(rec, 1) };
            }
          }
        } else if (Array.isArray(pool)) {
          for (let j = 0; j < pool.length; j++) {
            const rec = pool[j];
            if (!rec) continue;
            const pidStr = _extractId(rec, 'player_id');
            if (pidStr !== null && targetPids.has(pidStr) && isPlayerMatch(raw, rec)) {
              return rec.Name ? rec : { ...rec, Name: _strOf(rec, 1) };
            }
          }
        }
      }
    }
    return null;
  };

  const boardMatch = matchList(targets) || matchList(secondaryTargets);
  if (boardMatch) return boardMatch;
  return typeof fallback === 'function' ? await fallback() : null;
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
