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

const _decodeTerm = (k, val) => {
  if (k === '!') {
    const w = val.split(' ');
    return w.length === 2 ? `${w[1]} ${w[0]}` : val;
  }
  if (k[0] === '~') return val + k.slice(1);
  if (k[k.length - 1] === '~') return k.slice(0, -1) + val;
  if (k[0] === '^') return val.slice(0, -1) + k.slice(1);
  return k;
};

const _expandMap = (str, includeFirst) => {
  const out = {};
  str.split(';').forEach((g) => {
    const [val, ...keys] = g.split('|');
    out[includeFirst ? val : normalizeStr(val)] = val;
    keys.forEach((k) => {
      out[_decodeTerm(k, val)] = val;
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
    parts.forEach((raw, idx) => {
      if (!raw) return;
      const k = idx === 0 ? raw : _decodeTerm(raw, canon);
      if (!out[k]) out[k] = [canon];
      else if (!out[k].includes(canon)) out[k].push(canon);
    });
  });
  return out;
};

// BEGIN GENERATED: NATIONALITY_MAP (from data/nationality_taxonomy.json — run `npm run build:runtime`)
export const NATIONALITY_MAP = /* @__PURE__ */ _expandMultiMap(
  'afghanistan|afghan;albania|~n;algeria|~n;american samoa|~n;' +
    'american virgin islands|u s virgin islands|united states virgin islands|us virgin islander|us virgin islands|virgin islands u s;' +
    'andorra|~n;angola|~n;anguilla|~n;antigua and barbuda|antiguan;argentina|^e|^ian;' +
    'armenia|~n;aruba|~n;australia|~n;austria|~n;azerbaijan|~i;bahamas|bahamian|the ~;' +
    'bahrain|~i;bangladesh|~i;barbados|barbadian;belarus|~ian;belgium|belgian;belize|~an;' +
    'benin|~ese;bermuda|^ian;bhutan|~ese;bolivia|~n;bonaire|~ sint eustatius and saba|~an;' +
    'bosnia and herzegovina|bosnia|bosnia herzegovina|bosnian;botswana|motswana;' +
    'brazil|brasil|~ian;british virgin islands|^er|virgin islands british;' +
    'brunei darussalam|brunei|bruneian;bulgaria|~n;burkina faso|burkinabe;burundi|~an;' +
    'cambodia|~n;cameroon|~ian;canada|^ian;cape verde|cabo verde|~an;' +
    'cayman islands|caymanian;central african republic|central african;chad|~ian;chile|~an;' +
    'china|~ pr|^ese|people s republic of ~;chinese taipei|taiwan|taiwanese;colombia|~n;' +
    'comoros|comorian;congo|~ brazzaville|~lese|republic of the ~;cook islands|^er;' +
    'costa rica|~n;croatia|~n;cuba|~n;curacao|~an;cyprus|cypriot;' +
    'czech republic|czech|czechia;denmark|danish;djibouti|~an;dominican republic|dominican;' +
    'dominica|~n;' +
    'dr congo|congo dr|congo kinshasa|democratic republic of the congo|~lese|zaire;' +
    'ecuador|~ian;egypt|~ian;el salvador|salvadoran;england|english;' +
    'equatorial guinea|equatoguinean;eritrea|~n;estonia|~n;eswatini|swazi|swaziland;' +
    'ethiopia|~n;falkland islands|^er;faroe islands|faroese;fiji|~an;finland|finnish;' +
    'france|french;french guiana|^ese;gabon|~ese;georgia|~n;germany|east ~|^|west ~;' +
    'ghana|~ian;gibraltar|~ian;greece|greek;grenada|^ian;guadeloupe|~an;guam|~anian;' +
    'guatemala|~n;guinea bissau|bissau guinean;guinea|~n;guyana|^ese;haiti|~an;honduras|^n;' +
    'hong kong|~ china|~er|hongkong;hungary|^ian;iceland|~ic;india|~n;indonesia|~n;' +
    'iran|ir ~|~ian|islamic republic of ~;iraq|~i;ireland|irish|republic of ~;' +
    'isle of man|manx;israel|~i;italy|^ian;ivory coast|cote d ivoire|ivorian;jamaica|~n;' +
    'japan|~ese;jersey|~man;jordan|~ian;kazakhstan|kazakh|~i;kenya|~n;kiribati|i ~;' +
    'kosovo|^an;kuwait|~i;kyrgyzstan|kyrgyz|kyrgyz republic;laos|^ pdr|^tian;latvia|~n;' +
    'lebanon|lebanese;lesotho|basotho;liberia|~n;libya|~n;liechtenstein|~er;lithuania|~n;' +
    'luxembourg|~ish;macao|^nese|^u;madagascar|malagasy;malawi|~an;malaysia|~n;' +
    'maldives|maldivian;mali|~an;malta|^ese;marshall islands|marshallese;martinique|^ais;' +
    'mauritania|~n;mauritius|mauritian;mexico|^an;micronesia|federated states of ~|~n;' +
    'moldova|~n;monaco|monegasque;mongolia|~n;montenegro|^in;montserrat|~ian;morocco|^an;' +
    'mozambique|mozambican;myanmar|burma|burmese;namibia|~n;nauru|~an;nepal|~ese;' +
    'netherlands|dutch|holland|the ~;new caledonia|neukaledonien|~n;new zealand|~er;' +
    'nicaragua|~n;nigeria|~n;niger|~ien;north korea|dpr korea|korea dpr|korea north|~n;' +
    'north macedonia|fyr macedonia|macedonia|macedonian|~n;northern ireland|northern irish;' +
    'norway|norwegian;oman|~i;pakistan|~i;palau|~an;palestine|^ian;panama|~nian;' +
    'papua new guinea|~n;paraguay|~an;peru|~vian;philippines|filipino;poland|polish;' +
    'portugal|portuguese;puerto rico|^an;qatar|~i;reunion|~ese;romania|~n;' +
    'russia|~n|~n federation|soviet union|ussr;rwanda|~n;saint martin|~oise;samoa|~n;' +
    'san marino|sammarinese;sao tome and principe|sao tomean;saudi arabia|saudi|~n;' +
    'scotland|scottish;senegal|~ese;serbia|~ and montenegro|~n|yugoslavia;' +
    'seychelles|seychellois;sierra leone|~an;singapore|~an;sint maarten|~er;' +
    'slovakia|slovak|~n;slovenia|slovene|~n;solomon islands|^er;somalia|^;south africa|~n;' +
    'south korea|korea republic|korea south|republic of korea|~n;' +
    'south sudan|~ese|southern sudan;spain|spanish;sri lanka|~n;' +
    'st kitts and nevis|kittitian|saint kitts and nevis;st lucia|saint lucia|saint lucian;' +
    'st vincent and the grenadines|saint vincent and the grenadines|st vincent and grenadinen|st vincent and grenadines|vincentian;' +
    'sudan|~ese;suriname|~se;sweden|swedish;switzerland|swiss;syria|~n|~n arab republic;' +
    'tahiti|french polynesia|~an;tajikistan|tajik;tanzania|~n;thailand|thai;' +
    'the gambia|gambia|gambian;timor leste|east timor|timorese;togo|~lese;tonga|~n;' +
    'trinidad and tobago|trinidadian;tunisia|~n;turkey|turkish|turkiye;turkmenistan|turkmen;' +
    'turks and caicos islands|^er|turks and caicosinseln;tuvalu|~an;uganda|~n;ukraine|^ian;' +
    'united arab emirates|emirati|u a e|uae;united kingdom|british|great britain|uk;' +
    'united states|american|u s a|~ of america|usa;uruguay|~an;uzbekistan|uzbek;vanuatu|ni ~;' +
    'vatican city|holy see|vatican;venezuela|~n;vietnam|viet nam|~ese;wales|welsh;yemen|~i;' +
    'zambia|~n;zimbabwe|~an'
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
  '1 fc koln|cologne|koln;1 fc nurnberg|nuremberg|nurnberg;a salzburg|!;abha|~ club;' +
    'ac milan|milan;acf fiorentina|fiorentina;ae kifisias|athlitiki enosi kifisias|kifisia;' +
    'ae larisa|athlitiki enosi larisas;' +
    'aek athens|aek|athlitiki enosi konstantinoupoleos|pae aek;afc ajax|ajax|ajax amsterdam;' +
    'akhmat grozny|rfk ~;al ahli doha|al ahli sc doha;al ettifaq|~ football club;' +
    'al fateh|~ club;al hazem|~ sport club;al hilal|~ saudi;' +
    'al ittihad alexandria|ittihad alex;al ittihad|~ club|~ jeddah;al khaleej|~ club saihat;' +
    'al kholood|~ club;al najma|~ sport club;al okhdood|~ club;al riyadh|~ saudi club;' +
    'al taawoun|~ football club;alaves|deportivo ~;america coapa|america premier;ankara bb|!;' +
    'anzhi|~ makhachkala;apol limassol|apollon limassol;' +
    'argentinos jrs|argentinos juniors|asociacion atletica argentinos juniors;' +
    'arsenal de sarandi|arsenal sarandi;as monaco|association sportive de monaco|monaco;' +
    'as roma|associazione sportiva roma|roma;asteras tripolis|a g s ~;aston villa;' +
    'atalanta|~ bergamasca calcio s p a;athletic bilbao|athletic|athletic club|bilbao;' +
    'athletico pr|^aranaense|atletico paranaense|atletico pr|clube atletico paranaense;' +
    'atl nacional|atletico nacional;atlanta united|~ football club;' +
    'atletico madrid b|atl madrileno|atletico madrileno;' +
    'atletico madrid|atl madrid|atleti|atletico|atletico de madrid;' +
    'atletico mg|^ineiro|clube atletico mineiro;atromitos|aps atromitos athinon;' +
    'augsburg|fussball club augsburg 1907;bangu rj|bangu;banik ostrava|~ a s;' +
    'barcelona sc|barcelona guayaquil|^porting club|guayaquil|guayaquil city|ldu guayaquil;' +
    'barcelona|barca|futbol ~;basel|~ 1893|~ 1893 ag|fcc ~;batman belediye|!;' +
    'bayer leverkusen|b leverkusen|bayer 04 leverkusen|bayer 04 leverkusen fussball|leverkusen;' +
    'bayern munich|bayern|bayern munchen;beerschot|~ v a|~ va|g ~|germ ~|kfco ~|vac ~;' +
    'bingol belediye|!;birmingham|~ city;boca juniors|atletico ~;bodo glimt|fotballklubben ~;' +
    'bohemians 1905|bohemians praha|bohemians praha 1905 a s;bologna|~ fc 1909;' +
    'borussia dortmund|b dortmund|bor dortmund|dortmund;' +
    'borussia monchengladbach|borussia m gladbach|m gladbach|monchengladbach;' +
    'brighton and hove albion|brighton|brighton hove albion;buca 1928|!;bucaspor 1928|!;' +
    'c rizespor|caykur rizespor|caykur rizespor kulubu|rizespor;cardiff city|cardiff;' +
    'celta vigo|celta|celta de vigo|real celta de vigo s a d;' +
    'cercle brugge|~ koninklijke sportvereniging;' +
    'chapecoense|associacao chapecoense de futebol;charlotte|~ football club;chelsea|in ~;' +
    'chicago fire|~ soccer club;chivas|deportivo guadalajara;cincinnati|football club ~;' +
    'ciudad nueva|!;clermont foot 63|clermont;' +
    'club brugge|bruges|brugge|brugge koninklijke voetbalvereniging;como 1907|como;' +
    'coventry|~ city;cska moscow|pfk cska moskva;damac|~ football club;' +
    'darmstadt 98|darmstadt;dep la coruna|deportivo de la coruna|deportivo la coruna;' +
    'derince bld|!;dijon|~ fco;dinamo zagreb|croatia zagreb|d zagreb|din zagreb|gnk ~;' +
    'dnipro|~ dnipropetrovsk|~ dnipropetrovsk 2020;dundee united|dundee utd;' +
    'dynamo moscow|dinamo moscow|dinamo moskva;ec bahia|bahia;' +
    'ec vitoria|esporte clube vitoria|vitoria;eintracht frankfurt|e frankfurt|frankfurt;' +
    'elversberg|sv 07 ~;emirates|~ club;erzurum bb|!;' +
    'espanyol|~ barcelona|rcd espanyol de barcelona|reial deportiu espanyol de barcelona s a d;' +
    'estoril|~ praia|gd estoril praia|grupo desportivo estoril praia;eto gyor|eto;' +
    'fc copenhagen|copenhagen;fc porto|porto;' +
    'fcsb|fotbal fcsb sa|steaua|steaua bucharest|steaua bucuresti;fenerbahce|~ sk;' +
    'feyenoord rotterdam|feyenoord;flamengo|cr ~;' +
    'g bordeaux|girondins bordeaux|girondins de bordeaux;galatasaray|~ sk;' +
    'genclerbirligi|~ spor kulubu;gremio|~ foot ball porto alegrense;' +
    'gz r and f|guangzhou r and f;hamburger|hamburg;hannover 96|hannover;' +
    'hanoi t and t|t and t hanoi;heidenheim|1 fussballclub heidenheim 1846;' +
    'hertha berlin|hertha bsc;hull city|hull;indep santa fe|independiente santa fe;' +
    'industriya borovs|индустрия боровс;industriya obnins|индустрия обнинс;' +
    'ingolstadt 04|ingolstadt;inter miami;' +
    'inter milan|fc internazionale milano|football internazionale milano s p a|inter|internazionale;' +
    'ipswich town|ipswich;junior|atletico ~;juventus|juve|juve e;kapan|капан;' +
    'la galaxy|los angeles galaxy;lafc|los angeles football club;lask|~ linz;' +
    'lausanne sport|football club ~|lausanne|!;leeds united|leeds;' +
    'legia warszawa|legia warsaw|~ spolka akcyjna;leicester city|leicester|leicester sa;' +
    'lens|racing club de ~;lille osc|lille|losc lille;liverpool montevideo;livorno|~ 1915;' +
    'loko moscow|loko moskau;' +
    'lokomotiv moscow|lokomotiv moskva|футбольныи клуб локомотив москва;lommel|~ sk;' +
    'los angeles;luton|~ town;lyngby|~ boldklub;' +
    'lyon|~ decines|ol|ol ~|olymp ~|olympique ~|olympique lyonnais;mainz 05|mainz;' +
    'mallorca|real deportivo mallorca s a d;malmo ff|^otbollforening;' +
    'manchester city|man city;manchester united|man united|man utd;' +
    'marseille|olympique de ~|olympique ~|om;mechelen|yellow red koninklijke voetbalclub ~;' +
    'metallurg metizn|металлург метизн;metallurg mtsop|!;minnesota|~ united;' +
    'montpellier hsc|montpellier;new york city;new york red bulls;' +
    'newcastle jets|newcastle united jets;newcastle united|newcastle;nk slavonac|!;' +
    'norwich city|norwich;nottingham forest|forest|nott m forest|nottingham|nottm forest;' +
    'novi grad s|s novi grad;novi|rfk ~;' +
    'olympiacos|olympiakos|olympiakos syndesmos filathlon peiraios;orlando|~ city;' +
    'paderborn 07|paderborn;' +
    'paok|panthessalonikios athlitikos omilos konstantinoupoliton|~ salonika|~ saloniki;' +
    'paris saint germain|paris sg|psg;parma|~ calcio 1913;pescara|delfino pescara 1936;' +
    'peterborough|~ united;pisa|~ sporting;polatli 1926|!;' +
    'psv eindhoven|eindhovense voetbalvereniging philips sport vereniging|psv|psv 35;' +
    'queens park rangers;' +
    'r strasbourg|racing club de strasbourg|racing strasbourg|strasbourg|strasbourg alsace;' +
    'racing club;racing santander|real racing club de santander;' +
    'rayo vallecano|~ de madrid s a d;rb leipzig|leipzig|rasenballsport leipzig;' +
    'real betis|betis|~ balompie;real madrid|~ dep;' +
    'real sociedad|r sociedad|~ de futbol s a d;' +
    'recr huelva|recreativo de huelva|recreativo huelva;' +
    'red bull salzburg|rb salzburg|salzburg;' +
    'red star|crvena zvezda|fudbalski klub crvena zvezda beograd|~ belgrade;rio grande|!;' +
    'royal charleroi sporting|charleroi;saarbrucken|fv ~;saint pierroise|js ~;' +
    'salernitana|~ 1919;san martin san juan|san martin de san juan;schalke 04|schalke;' +
    'shakhtar d|~onetsk;sheffield united|sheff utd;shrewsbury|~ town;skd|скд;' +
    'sl benfica|benfica;slavia prague|slavia praha;spartak moscow|spartak moskva;' +
    'spartak peresvet|спартак пересвет;spezia|~ calcio;sporting cp|sporting|sporting lisbon;' +
    'sporting gijon|sporting de gijon;sr brasov|!;ss lazio|lazio;ssc napoli|napoli;' +
    'st louis city|~ soccer club;st martin m|m st martin;stade brestois 29|stade brestois;' +
    'stade reims|stade de reims;stade rennais|rennes;stoke city|stoke;' +
    'sturm graz|sportklub puntigamer ~;swansea city|swansea;tecos uag|!;' +
    'tianjin tianhai|tianjin quanjian|tj quanjian|tj tianhai;tijuana|club ~;' +
    'toluca|deportivo ~;tottenham hotspur|spurs|tottenham;' +
    'tsg hoffenheim|1899 hoffenheim|hoffenheim;u catolica|universidad catolica;' +
    'u craiova|univ craiova;unam pumas|pumas|!|unam;union sg|^aint gilloise;' +
    'uta arad|asociatia fotbal ~;verona|hellas ~;' +
    'vfb stuttgart|stuttgart|verein fur bewegungsspiele stuttgart 1893;' +
    'vfl wolfsburg|wolfsburg;vicenza|lr ~;viking fotballklubb|viking fk;' +
    'vit guimaraes|vitoria de guimaraes|vitoria guimaraes|vitoria sc;west brom|~wich albion;' +
    'west ham united|west ham;wigan|~ athletic;willem ii|willem;' +
    'wolverhampton wanderers|wolverhampton|wolves;zavolzhye engels|заволжье энгельс;' +
    'zenit s pb|ao fk zenit sankt peterburg|ao zenit sankt peterburg|zenit saint petersburg',
  true
);
// END GENERATED: CLUB_ALIASES

const _brState = /-[A-Z]{2}$/;
const _stripDisbandmentSuffix = (str) =>
  String(str || '')
    .replace(/\s*\(\s*-\s*\d{4}\s*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// BEGIN GENERATED: CLUB_AFFIX_RULES (from scripts/build_runtime.js — run `npm run build:runtime`)
const _clubAffixPrefixRe =
  /^(1\s+fc|1\s+fsv|fussball\s+club|fussballclub|associazione\s+calcio|societa\s+sportiva\s+calcio|societa\s+sportiva|unione\s+sportiva|sport\s+club|sportclub|sportklub|sportverein|turn\s+und\s+sportgemeinschaft|verein\s+fur\s+leibesubungen|verein\s+fur\s+bewegungsspiele|esporte\s+clube|sociedade\s+esportiva|clube\s+de\s+regatas\s+do|s\s+a\s+f|fc|cf|ac|as|ss|sv|sc|sd|cd|ud|rc|rcd|fk|sk|bk|if|ifk|ogc|us|afc|ca|vfb|vfl|tsg|bsc|fsv|sl|ssc|acf|rsc|krc|hnk|uc|kv|ao|pfk|aps)\s+/;
const _clubAffixSuffixRe =
  /\s+(s\s+a\s+de\s+c\s+v|s\s+a\s+d|s\s+p\s+a|s\s+a\s+f|esporte\s+clube|futebol\s+clube|fussball\s+spielbetriebs|union\s+deportiva|jimnastik\s+kulubu|athlitikos\s+omilos|calcio|fc|cf|cfc|sc|bk|sv|ac|sd|ud|rc|afc|bc|cp|osc|fk|kv)$/;
const _ambiguousAffixStems = new Set([
  'atletico',
  'inter',
  'sporting',
  'athletic',
  'vitoria',
  'spezia',
]);
// END GENERATED: CLUB_AFFIX_RULES

const _stripClubAffixBase = (norm) => {
  let cur = norm
    .replace(/\bverein\s+fur\s+leibesubungen(?:\s+\d{4})?\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\s+von\s+(?:18|19)\d{2}$/, '')
    .trim();
  for (let i = 0; i < 3; i++) {
    const next = cur.replace(_clubAffixPrefixRe, '').replace(_clubAffixSuffixRe, '').trim() || cur;
    if (next === cur || _ambiguousAffixStems.has(next)) break;
    cur = next;
  }
  return cur;
};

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
