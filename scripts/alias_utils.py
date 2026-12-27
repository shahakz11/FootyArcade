"""
scripts/alias_utils.py

Shared utilities for loading, saving, querying, and applying alias groups
and hidden statuses for clubs and players.
Used by:
  - scripts/alias_portal.py (the local GUI portal)
  - build_transfer_datasets.py (pipeline dataset generation)
  - fetch_daily.py (daily games HTML compilation)
"""

import contextlib
from functools import lru_cache
import hashlib
import html
import os
import json
import re
import tempfile
import threading
from types import MappingProxyType
import unicodedata

try:
    import fcntl
except ImportError:  # pragma: no cover - non-POSIX platforms
    fcntl = None

try:
    from scripts.name_normalization import INVISIBLE_CHARS_RE, SPECIAL_LATIN_MAP
except ImportError:
    from name_normalization import INVISIBLE_CHARS_RE, SPECIAL_LATIN_MAP

try:
    from scripts.nationality_utils import is_known_nationality, normalize_nationality
except ImportError:
    from nationality_utils import is_known_nationality, normalize_nationality

CONFIG_RELATIVE_PATH = os.path.join("data", "aliases_config.json")
LEGACY_CONFIG_RELATIVE_PATH = os.path.join("private", "aliases_config.json")


def has_invisible_format_chars(text):
    """Return True if *text* contains any Unicode format (Cf) character."""
    if not text:
        return False
    return any(unicodedata.category(ch) == "Cf" for ch in str(text))


_PUNCT_SEARCH_RE = re.compile(r"[-._'/()’´]")
_PUNCT_NON_WORD_RE = re.compile(r"[^\w\s]")
_PUNCT_NON_ALNUM_RE = re.compile(r"[^a-z0-9\s]")
_MULTI_SPACE_RE = re.compile(r"\s+")
_SLUG_NON_ALNUM_RE = re.compile(r"[^a-z0-9]+")
_PAREN_ALL_SUFFIX_RE = re.compile(r"\(\s*all\s*\)$", re.IGNORECASE)
_INT_FLOAT_ID_RE = re.compile(r"\d+\.0+")
_CYRILLIC_RE = re.compile(r"[\u0400-\u04FF]")
_LATIN_ASCII_RE = re.compile(r"[A-Za-z]")
_CLUB_PLACEHOLDER_NORMS = frozenset({"unknown", "n a", "none", "tbd"})
_CLUB_JUNK_TOKEN_NORMS = frozenset({"city", "united", "utd", "rm"})

_CYRILLIC_HOMOGLYPH_MAP = {
    "А": "A",
    "а": "a",
    "В": "B",
    "Е": "E",
    "е": "e",
    "Ё": "E",
    "ё": "e",
    "І": "I",
    "і": "i",
    "Ј": "J",
    "ј": "j",
    "К": "K",
    "к": "k",
    "М": "M",
    "Н": "H",
    "О": "O",
    "о": "o",
    "Р": "P",
    "р": "p",
    "С": "C",
    "с": "c",
    "Ѕ": "S",
    "ѕ": "s",
    "Т": "T",
    "У": "Y",
    "у": "y",
    "Х": "X",
    "х": "x",
}
_CYRILLIC_HOMOGLYPH_TRANS = str.maketrans(_CYRILLIC_HOMOGLYPH_MAP)

_CYRILLIC_TRANSLIT_MAP = {
    "А": "A",
    "а": "a",
    "Б": "B",
    "б": "b",
    "В": "V",
    "в": "v",
    "Г": "G",
    "г": "g",
    "Ґ": "G",
    "ґ": "g",
    "Д": "D",
    "д": "d",
    "Е": "E",
    "е": "e",
    "Ё": "E",
    "ё": "e",
    "Є": "Ye",
    "є": "ye",
    "Ж": "Zh",
    "ж": "zh",
    "З": "Z",
    "з": "z",
    "И": "I",
    "и": "i",
    "І": "I",
    "і": "i",
    "Ї": "Yi",
    "ї": "yi",
    "Й": "Y",
    "й": "y",
    "К": "K",
    "к": "k",
    "Л": "L",
    "л": "l",
    "М": "M",
    "м": "m",
    "Н": "N",
    "н": "n",
    "О": "O",
    "о": "o",
    "П": "P",
    "п": "p",
    "Р": "R",
    "р": "r",
    "С": "S",
    "с": "s",
    "Т": "T",
    "т": "t",
    "У": "U",
    "у": "u",
    "Ў": "U",
    "ў": "u",
    "Ф": "F",
    "ф": "f",
    "Х": "Kh",
    "х": "kh",
    "Ц": "Ts",
    "ц": "ts",
    "Ч": "Ch",
    "ч": "ch",
    "Ш": "Sh",
    "ш": "sh",
    "Щ": "Shch",
    "щ": "shch",
    "Ъ": "",
    "ъ": "",
    "Ы": "Y",
    "ы": "y",
    "Ь": "",
    "ь": "",
    "Э": "E",
    "э": "e",
    "Ю": "Yu",
    "ю": "yu",
    "Я": "Ya",
    "я": "ya",
}
_CYRILLIC_TRANSLIT_TRANS = str.maketrans(_CYRILLIC_TRANSLIT_MAP)


def has_mixed_cyrillic_latin(text):
    """Return True if *text* mixes Cyrillic and Latin characters (likely homoglyph corruption)."""
    if not text:
        return False
    s = str(text)
    return bool(_CYRILLIC_RE.search(s) and _LATIN_ASCII_RE.search(s))


def transliterate_cyrillic_to_latin(text):
    """Deterministically transliterates Cyrillic characters (and mixed homoglyphs) to Latin."""
    if not text:
        return ""
    s = str(text)
    if not _CYRILLIC_RE.search(s):
        return s
    if has_mixed_cyrillic_latin(s):
        s = s.translate(_CYRILLIC_HOMOGLYPH_TRANS)
    # Soft sign before 'е'/'Е' renders as 'ye'/'Ye' (e.g. 'Заволжье' -> 'Zavolzhye')
    s = s.replace("ье", "ye").replace("ЬЕ", "YE").replace("Ье", "Ye")
    return s.translate(_CYRILLIC_TRANSLIT_TRANS)


def is_placeholder_or_punctuation_club_name(name):
    """Return True if *name* is empty, punctuation-only, a status string, or an ambiguous junk token."""
    if not name or not isinstance(name, str):
        return True
    s = name.strip()
    if not s:
        return True
    norm = normalize_search_text(transliterate_cyrillic_to_latin(s))
    if not norm or not re.search(r"[a-z0-9]", norm):
        return True
    return (
        norm in _CLUB_PLACEHOLDER_NORMS
        or norm in DUMMY_STATUS_CLUBS
        or norm in _CLUB_JUNK_TOKEN_NORMS
    )


LATIN_MAPS = {
    "canonical": dict(SPECIAL_LATIN_MAP),
    "auto_reply": {
        "Ø": "O",
        "ø": "o",
        "ß": "ss",
        "Æ": "AE",
        "æ": "ae",
        "Ł": "L",
        "ł": "l",
        "Đ": "D",
        "đ": "d",
    },
    "icelandic_full": {
        "ð": "d",
        "Ð": "D",
        "þ": "th",
        "Þ": "Th",
        "ø": "o",
        "Ø": "O",
        "ł": "l",
        "Ł": "L",
        "đ": "d",
        "Đ": "D",
        "æ": "ae",
        "Æ": "Ae",
        "œ": "oe",
        "Œ": "Oe",
        "ß": "ss",
        "ı": "i",
        "İ": "I",
    },
    "icelandic_lower_thorn": {
        "ð": "d",
        "Ð": "d",
        "þ": "th",
        "ø": "o",
        "Ø": "o",
        "ł": "l",
        "Ł": "l",
        "đ": "d",
        "Đ": "d",
        "æ": "ae",
        "Æ": "ae",
        "œ": "oe",
        "Œ": "oe",
        "ß": "ss",
        "ı": "i",
        "İ": "i",
    },
}
_LATIN_TRANS_TABLES = {name: str.maketrans(mapping) for name, mapping in LATIN_MAPS.items()}


def normalize_text(
    text,
    *,
    strip_invisible=True,
    latin_map="canonical",
    unicode_form="NFD",
    ascii_only=False,
    lowercase=True,
    punctuation_mode="search",
    collapse_whitespace=True,
    replace_ampersand=False,
):
    """
    Parameterized shared Unicode text normalizer.

    Pipeline:
      1. Optional invisible-mark removal (`strip_invisible`).
      2. Optional ampersand expansion (`replace_ampersand`: `&` -> ` and `).
      3. Optional special Latin transliteration (`latin_map`: preset name, dict, or None).
      4. Unicode normalization (`unicode_form`: 'NFD' or 'NFKD').
      5. ASCII-ignore filtering (`ascii_only=True`) or combining-mark filtering (`ascii_only=False`).
      6. Optional lowercasing (`lowercase`).
      7. Punctuation handling (`punctuation_mode`: 'search', 'non_word', 'non_alnum', or 'preserve').
      8. Whitespace collapsing (`collapse_whitespace=True`) or `.strip()` (`False`).
    """
    if unicode_form not in ("NFD", "NFKD"):
        raise ValueError(f"Unsupported unicode_form: {unicode_form!r}")
    if punctuation_mode not in ("search", "non_word", "non_alnum", "preserve"):
        raise ValueError(f"Unsupported punctuation_mode: {punctuation_mode!r}")

    trans_table = None
    is_custom_latin_map = False
    if latin_map is not None:
        if isinstance(latin_map, str):
            if latin_map not in _LATIN_TRANS_TABLES:
                raise ValueError(f"Unknown latin_map preset: {latin_map!r}")
            trans_table = _LATIN_TRANS_TABLES[latin_map]
        elif isinstance(latin_map, dict):
            trans_table = str.maketrans(latin_map)
            is_custom_latin_map = True
        else:
            raise ValueError(f"Unsupported latin_map type: {type(latin_map).__name__}")

    if not text:
        return ""
    s = str(text)

    if not s.isascii() or is_custom_latin_map:
        if strip_invisible:
            s = INVISIBLE_CHARS_RE.sub("", s)
        if replace_ampersand:
            s = s.replace("&", " and ")
        if trans_table is not None:
            s = s.translate(trans_table)

        s = unicodedata.normalize(unicode_form, s)
        if ascii_only:
            s = s.encode("ascii", "ignore").decode("utf-8")
        elif unicode_form == "NFD":
            s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
        else:
            s = "".join(ch for ch in s if not unicodedata.combining(ch))
    elif replace_ampersand:
        s = s.replace("&", " and ")

    if lowercase:
        s = s.lower()

    if punctuation_mode == "search":
        s = _PUNCT_SEARCH_RE.sub(" ", s)
    elif punctuation_mode == "non_word":
        s = _PUNCT_NON_WORD_RE.sub(" ", s)
    elif punctuation_mode == "non_alnum":
        s = _PUNCT_NON_ALNUM_RE.sub(" ", s)

    if collapse_whitespace:
        return _MULTI_SPACE_RE.sub(" ", s).strip()
    return s.strip()


@lru_cache(maxsize=262144)
def _normalize_search_text_cached(text):
    return normalize_text(text, replace_ampersand=True)


def normalize_search_text(text):
    """
    Normalizes a search query or entity name:
      - Strips invisible unicode marks
      - Maps special characters (ı/İ->i, ø->o, ł->l, đ->d, æ->ae, œ->oe, ß->ss, etc.)
      - Strips NFD diacritics / accents (e.g. ü -> u, ö -> o, é -> e)
      - Normalizes punctuation (-._') to spaces
      - Lowercases and collapses multiple spaces
    e.g. 'Nürnberg' -> 'nurnberg', 'Mönchengladbach' -> 'monchengladbach'
    """
    if not text:
        return ""
    return _normalize_search_text_cached(text if type(text) is str else str(text))


normalize_search_text.cache_info = _normalize_search_text_cached.cache_info
normalize_search_text.cache_clear = _normalize_search_text_cached.cache_clear


def normalize_verifier_text(text):
    """
    Normalizes text for verifier and catalog-pool matching:
      - Returns "" for empty or non-string inputs
      - Strips invisible unicode marks
      - Maps full Icelandic/special Latin characters (`icelandic_full`)
      - Strips NFD combining marks, lowercases, and preserves punctuation and internal whitespace
    """
    if not text or not isinstance(text, str):
        return ""
    if text.isascii():
        return text.lower().strip()
    return normalize_text(
        text,
        strip_invisible=True,
        latin_map="icelandic_full",
        unicode_form="NFD",
        ascii_only=False,
        lowercase=True,
        punctuation_mode="preserve",
        collapse_whitespace=False,
    )


def normalize_nfd_text(text):
    """
    Normalizes text using NFD combining-mark stripping and lowercasing:
      - Returns "" for non-string inputs
      - Preserves invisible marks, special Latin letters, punctuation, and internal whitespace
    """
    if not isinstance(text, str):
        return ""
    return normalize_text(
        text,
        strip_invisible=False,
        latin_map=None,
        unicode_form="NFD",
        ascii_only=False,
        lowercase=True,
        punctuation_mode="preserve",
        collapse_whitespace=False,
    )


@lru_cache(maxsize=65536)
def _make_entity_slug_cached(text):
    norm = _normalize_search_text_cached(transliterate_cyrillic_to_latin(text))
    slug = _SLUG_NON_ALNUM_RE.sub("-", norm).strip("-")
    return slug or "unknown"


def make_entity_slug(text):
    """Creates a deterministic URL/ID-safe ASCII slug from an entity name."""
    if not text:
        return "unknown"
    return _make_entity_slug_cached(text if type(text) is str else str(text))


make_entity_slug.cache_info = _make_entity_slug_cached.cache_info
make_entity_slug.cache_clear = _make_entity_slug_cached.cache_clear


def make_custom_player_id(name, nationality="", position=""):
    """Creates a deterministic custom:player:<slug> ID for entries without a Transfermarkt player_id."""
    parts = [make_entity_slug(name)]
    nat_slug = make_entity_slug(canonicalize_country(nationality)) if nationality else ""
    pos_slug = make_entity_slug(position) if position and position.lower() != "player" else ""
    if nat_slug and nat_slug != "unknown":
        parts.append(nat_slug)
    if pos_slug and pos_slug != "unknown":
        parts.append(pos_slug)
    return "custom:player:" + "-".join(parts)


def make_custom_club_id(name):
    """Creates a deterministic custom:club:<slug> ID for clubs without a Transfermarkt club_id."""
    return "custom:club:" + make_entity_slug(name)


def normalize_entity_id(raw_id):
    """Normalizes a numeric Transfermarkt ID to int or preserves a non-empty string ID; returns None if empty."""
    if raw_id is None or raw_id == "":
        return None
    if isinstance(raw_id, bool):
        return None
    if isinstance(raw_id, int):
        return raw_id if raw_id > 0 else None
    if isinstance(raw_id, float):
        if raw_id != raw_id:  # NaN
            return None
        iv = int(raw_id)
        return iv if iv > 0 else None
    s = str(raw_id).strip()
    if not s or s.lower() == "nan" or s.lower() == "none":
        return None
    if s.isdigit():
        iv = int(s)
        return iv if iv > 0 else None
    if _INT_FLOAT_ID_RE.fullmatch(s):
        iv = int(float(s))
        return iv if iv > 0 else None
    return s


def is_numeric_entity_id(eid):
    return isinstance(eid, int) and not isinstance(eid, bool) and eid > 0


# Curated club canonical equivalence map (mirrors FootyUI.CLUB_ALIASES in games/footy-ui.js)
# BEGIN GENERATED: CLUB_CANONICAL_ALIASES (from data/aliases_config.json; npm run build:runtime)
CLUB_CANONICAL_ALIASES = {
    "08 homburg": "08 homburg",
    "fc 08 homburg": "08 homburg",
    "1 fc koln": "1 fc koln",
    "cologne": "1 fc koln",
    "fc koln": "1 fc koln",
    "fussball club koln": "1 fc koln",
    "koln": "1 fc koln",
    "1 fc nurnberg": "1 fc nurnberg",
    "1 fc nuremberg": "1 fc nurnberg",
    "nuremberg": "1 fc nurnberg",
    "nurnberg": "1 fc nurnberg",
    "a salzburg": "a salzburg",
    "salzburg a": "a salzburg",
    "abha": "abha",
    "abha club": "abha",
    "ac milan": "ac milan",
    "associazione calcio milan": "ac milan",
    "milan": "ac milan",
    "acf fiorentina": "acf fiorentina",
    "associazione calcio fiorentina": "acf fiorentina",
    "fiorentina": "acf fiorentina",
    "ae kifisias": "ae kifisias",
    "athlitiki enosi kifisias": "ae kifisias",
    "kifisia": "ae kifisias",
    "ae larisa": "ae larisa",
    "athlitiki enosi larisas": "ae larisa",
    "aek athens": "aek athens",
    "aek": "aek athens",
    "athlitiki enosi konstantinoupoleos": "aek athens",
    "pae aek": "aek athens",
    "afc ajax": "afc ajax",
    "ajax": "afc ajax",
    "ajax amsterdam": "afc ajax",
    "akhmat grozny": "akhmat grozny",
    "rfk akhmat grozny": "akhmat grozny",
    "al ahli doha": "al ahli doha",
    "al ahli sc doha": "al ahli doha",
    "al ahli saudi": "al ahli saudi",
    "al ahli saudi fc": "al ahli saudi",
    "al duhail": "al duhail",
    "al duhail sc": "al duhail",
    "al ettifaq": "al ettifaq",
    "al ettifaq football club": "al ettifaq",
    "al fateh": "al fateh",
    "al fateh club": "al fateh",
    "al hazem": "al hazem",
    "al hazem sport club": "al hazem",
    "al hilal": "al hilal",
    "al hilal saudi": "al hilal",
    "al ittihad alexandria": "al ittihad alexandria",
    "ittihad alex": "al ittihad alexandria",
    "al ittihad": "al ittihad",
    "al ittihad club": "al ittihad",
    "al ittihad jeddah": "al ittihad",
    "al khaleej": "al khaleej",
    "al khaleej club saihat": "al khaleej",
    "al kholood": "al kholood",
    "al kholood club": "al kholood",
    "al najma": "al najma",
    "al najma sport club": "al najma",
    "al okhdood": "al okhdood",
    "al okhdood club": "al okhdood",
    "al riyadh": "al riyadh",
    "al riyadh saudi club": "al riyadh",
    "al taawoun": "al taawoun",
    "al taawoun football club": "al taawoun",
    "alaves": "alaves",
    "deportivo alaves": "alaves",
    "deportivo alaves s a d": "alaves",
    "america coapa": "america coapa",
    "america premier": "america coapa",
    "ankara bb": "ankara bb",
    "bb ankara": "ankara bb",
    "anzhi": "anzhi",
    "anzhi makhachkala": "anzhi",
    "apol limassol": "apol limassol",
    "apollon limassol": "apol limassol",
    "argentinos jrs": "argentinos jrs",
    "argentinos juniors": "argentinos jrs",
    "asociacion atletica argentinos juniors": "argentinos jrs",
    "arsenal de sarandi": "arsenal de sarandi",
    "arsenal sarandi": "arsenal de sarandi",
    "as monaco": "as monaco",
    "association sportive de monaco": "as monaco",
    "monaco": "as monaco",
    "as roma": "as roma",
    "associazione sportiva roma": "as roma",
    "roma": "as roma",
    "asteras tripolis": "asteras tripolis",
    "a g s asteras tripolis": "asteras tripolis",
    "aston villa": "aston villa",
    "atalanta": "atalanta",
    "atalanta bc": "atalanta",
    "atalanta bergamasca calcio s p a": "atalanta",
    "athletic bilbao": "athletic bilbao",
    "athletic": "athletic bilbao",
    "athletic club": "athletic bilbao",
    "bilbao": "athletic bilbao",
    "athletico pr": "athletico pr",
    "athletico paranaense": "athletico pr",
    "atletico paranaense": "athletico pr",
    "atletico pr": "athletico pr",
    "clube atletico paranaense": "athletico pr",
    "atl nacional": "atl nacional",
    "atletico nacional": "atl nacional",
    "atlanta united": "atlanta united",
    "atlanta united football club": "atlanta united",
    "atletico madrid b": "atletico madrid b",
    "atl madrileno": "atletico madrid b",
    "atletico madrileno": "atletico madrid b",
    "atletico madrid": "atletico madrid",
    "atl madrid": "atletico madrid",
    "atleti": "atletico madrid",
    "atletico": "atletico madrid",
    "atletico de madrid": "atletico madrid",
    "atletico de madrid s a d": "atletico madrid",
    "atletico mg": "atletico mg",
    "atletico mineiro": "atletico mg",
    "clube atletico mineiro": "atletico mg",
    "atromitos": "atromitos",
    "aps atromitos athinon": "atromitos",
    "augsburg": "augsburg",
    "fussball club augsburg 1907": "augsburg",
    "bangu rj": "bangu rj",
    "bangu": "bangu rj",
    "banik ostrava": "banik ostrava",
    "banik ostrava a s": "banik ostrava",
    "barbara": "barbara",
    "barbara calcio": "barbara",
    "barcelona sc": "barcelona sc",
    "barcelona guayaquil": "barcelona sc",
    "barcelona sporting club": "barcelona sc",
    "guayaquil": "barcelona sc",
    "guayaquil city": "barcelona sc",
    "ldu guayaquil": "barcelona sc",
    "barcelona": "barcelona",
    "barca": "barcelona",
    "fc barcelona": "barcelona",
    "futbol barcelona": "barcelona",
    "basel": "basel",
    "basel 1893": "basel",
    "basel 1893 ag": "basel",
    "fcc basel": "basel",
    "batman belediye": "batman belediye",
    "belediye batman": "batman belediye",
    "bayer leverkusen": "bayer leverkusen",
    "b leverkusen": "bayer leverkusen",
    "bayer 04 leverkusen": "bayer leverkusen",
    "bayer 04 leverkusen fussball": "bayer leverkusen",
    "leverkusen": "bayer leverkusen",
    "bayern munich": "bayern munich",
    "bayern": "bayern munich",
    "bayern munchen": "bayern munich",
    "fc bayern": "bayern munich",
    "fc bayern munchen": "bayern munich",
    "fc bayern munich": "bayern munich",
    "beerschot": "beerschot",
    "beerschot v a": "beerschot",
    "beerschot va": "beerschot",
    "g beerschot": "beerschot",
    "germ beerschot": "beerschot",
    "kfco beerschot": "beerschot",
    "vac beerschot": "beerschot",
    "benevento": "benevento",
    "benevento calcio": "benevento",
    "besiktas": "besiktas",
    "besiktas jimnastik kulubu": "besiktas",
    "bingol belediye": "bingol belediye",
    "belediye bingol": "bingol belediye",
    "birmingham": "birmingham",
    "birmingham city": "birmingham",
    "blau weiss linz": "blau weiss linz",
    "fussballclub blau weiss linz": "blau weiss linz",
    "boca juniors": "boca juniors",
    "atletico boca juniors": "boca juniors",
    "bodo glimt": "bodo glimt",
    "fotballklubben bodo glimt": "bodo glimt",
    "bohemians 1905": "bohemians 1905",
    "bohemians praha": "bohemians 1905",
    "bohemians praha 1905 a s": "bohemians 1905",
    "bologna": "bologna",
    "bologna fc 1909": "bologna",
    "borussia dortmund": "borussia dortmund",
    "b dortmund": "borussia dortmund",
    "bor dortmund": "borussia dortmund",
    "dortmund": "borussia dortmund",
    "borussia monchengladbach": "borussia monchengladbach",
    "borussia m gladbach": "borussia monchengladbach",
    "borussia verein fur leibesubungen 1900 monchengladbach": "borussia monchengladbach",
    "m gladbach": "borussia monchengladbach",
    "monchengladbach": "borussia monchengladbach",
    "botafogo": "botafogo",
    "s a f botafogo": "botafogo",
    "brescia": "brescia",
    "brescia calcio": "brescia",
    "brighton and hove albion": "brighton and hove albion",
    "brighton": "brighton and hove albion",
    "brighton hove albion": "brighton and hove albion",
    "buca 1928": "buca 1928",
    "1928 buca": "buca 1928",
    "bucaspor 1928": "bucaspor 1928",
    "1928 bucaspor": "bucaspor 1928",
    "c rizespor": "c rizespor",
    "caykur rizespor": "c rizespor",
    "caykur rizespor kulubu": "c rizespor",
    "rizespor": "c rizespor",
    "cagliari": "cagliari",
    "cagliari calcio": "cagliari",
    "cardiff city": "cardiff city",
    "cardiff": "cardiff city",
    "celta vigo": "celta vigo",
    "celta": "celta vigo",
    "celta de vigo": "celta vigo",
    "real celta de vigo s a d": "celta vigo",
    "cercle brugge": "cercle brugge",
    "cercle brugge koninklijke sportvereniging": "cercle brugge",
    "chapecoense": "chapecoense",
    "associacao chapecoense de futebol": "chapecoense",
    "charlotte": "charlotte",
    "charlotte football club": "charlotte",
    "chelsea": "chelsea",
    "chelsea fc": "chelsea",
    "in chelsea": "chelsea",
    "chicago fire": "chicago fire",
    "chicago fire soccer club": "chicago fire",
    "chivas": "chivas",
    "deportivo guadalajara": "chivas",
    "deportivo guadalajara s a de c v": "chivas",
    "cincinnati": "cincinnati",
    "football club cincinnati": "cincinnati",
    "ciudad nueva": "ciudad nueva",
    "nueva ciudad": "ciudad nueva",
    "clermont foot 63": "clermont foot 63",
    "clermont": "clermont foot 63",
    "club brugge": "club brugge",
    "bruges": "club brugge",
    "brugge": "club brugge",
    "brugge koninklijke voetbalvereniging": "club brugge",
    "brugge kv": "club brugge",
    "club brugge kv": "club brugge",
    "como 1907": "como 1907",
    "como": "como 1907",
    "coventry": "coventry",
    "coventry city": "coventry",
    "cremonese": "cremonese",
    "unione sportiva cremonese s p a": "cremonese",
    "cruz azul": "cruz azul",
    "cd cruz azul": "cruz azul",
    "cruzeiro": "cruzeiro",
    "cruzeiro esporte clube": "cruzeiro",
    "cska moscow": "cska moscow",
    "pfk cska moskva": "cska moscow",
    "cupello": "cupello",
    "cupello calcio": "cupello",
    "damac": "damac",
    "damac football club": "damac",
    "darmstadt 98": "darmstadt 98",
    "darmstadt": "darmstadt 98",
    "dep la coruna": "dep la coruna",
    "deportivo de la coruna": "dep la coruna",
    "deportivo la coruna": "dep la coruna",
    "rc deportivo de la coruna": "dep la coruna",
    "rc deportivo la coruna": "dep la coruna",
    "derince bld": "derince bld",
    "bld derince": "derince bld",
    "desportivo aves": "desportivo aves",
    "desportivo aves 2020": "desportivo aves",
    "dijon": "dijon",
    "dijon fco": "dijon",
    "dinamo zagreb": "dinamo zagreb",
    "croatia zagreb": "dinamo zagreb",
    "d zagreb": "dinamo zagreb",
    "din zagreb": "dinamo zagreb",
    "gnk dinamo zagreb": "dinamo zagreb",
    "dnipro": "dnipro",
    "dnipro dnipropetrovsk": "dnipro",
    "dnipro dnipropetrovsk 2020": "dnipro",
    "dundee united": "dundee united",
    "dundee utd": "dundee united",
    "dynamo moscow": "dynamo moscow",
    "dinamo moscow": "dynamo moscow",
    "dinamo moskva": "dynamo moscow",
    "ec bahia": "ec bahia",
    "bahia": "ec bahia",
    "esporte clube bahia": "ec bahia",
    "ec vitoria": "ec vitoria",
    "esporte clube vitoria": "ec vitoria",
    "vitoria": "ec vitoria",
    "eintracht frankfurt": "eintracht frankfurt",
    "e frankfurt": "eintracht frankfurt",
    "frankfurt": "eintracht frankfurt",
    "elche": "elche",
    "elche s a d": "elche",
    "elversberg": "elversberg",
    "sv 07 elversberg": "elversberg",
    "emirates": "emirates",
    "emirates club": "emirates",
    "erzurum bb": "erzurum bb",
    "bb erzurum": "erzurum bb",
    "espanyol": "espanyol",
    "espanyol barcelona": "espanyol",
    "rcd espanyol": "espanyol",
    "rcd espanyol de barcelona": "espanyol",
    "reial deportiu espanyol de barcelona s a d": "espanyol",
    "estoril": "estoril",
    "estoril praia": "estoril",
    "gd estoril praia": "estoril",
    "grupo desportivo estoril praia": "estoril",
    "eto gyor": "eto gyor",
    "eto": "eto gyor",
    "eto fc": "eto gyor",
    "fc copenhagen": "fc copenhagen",
    "copenhagen": "fc copenhagen",
    "fc porto": "fc porto",
    "porto": "fc porto",
    "fcsb": "fcsb",
    "fotbal fcsb sa": "fcsb",
    "steaua": "fcsb",
    "steaua bucharest": "fcsb",
    "steaua bucuresti": "fcsb",
    "fenerbahce": "fenerbahce",
    "fenerbahce sk": "fenerbahce",
    "feyenoord rotterdam": "feyenoord rotterdam",
    "feyenoord": "feyenoord rotterdam",
    "flamengo": "flamengo",
    "clube de regatas do flamengo": "flamengo",
    "cr flamengo": "flamengo",
    "foligno": "foligno",
    "foligno calcio": "foligno",
    "fondi": "fondi",
    "fondi calcio": "fondi",
    "fortaleza": "fortaleza",
    "fortaleza esporte clube": "fortaleza",
    "freiburg": "freiburg",
    "sport club freiburg": "freiburg",
    "frosinone": "frosinone",
    "frosinone calcio": "frosinone",
    "g bordeaux": "g bordeaux",
    "fc girondins de bordeaux": "g bordeaux",
    "girondins bordeaux": "g bordeaux",
    "girondins de bordeaux": "g bordeaux",
    "galatasaray": "galatasaray",
    "galatasaray sk": "galatasaray",
    "gaziantepspor": "gaziantepspor",
    "gaziantepspor 2020": "gaziantepspor",
    "genclerbirligi": "genclerbirligi",
    "genclerbirligi spor kulubu": "genclerbirligi",
    "gil vicente": "gil vicente",
    "gil vicente futebol clube": "gil vicente",
    "girona": "girona",
    "girona s a d": "girona",
    "glykon neron": "glykon neron",
    "ao glykon neron": "glykon neron",
    "gremio": "gremio",
    "gremio foot ball porto alegrense": "gremio",
    "gz r and f": "gz r and f",
    "guangzhou r and f": "gz r and f",
    "hajduk split": "hajduk split",
    "hnk hajduk split": "hajduk split",
    "hamburger": "hamburger",
    "hamburg": "hamburger",
    "hamburger sv": "hamburger",
    "hannover 96": "hannover 96",
    "hannover": "hannover 96",
    "hanoi t and t": "hanoi t and t",
    "t and t hanoi": "hanoi t and t",
    "hatria": "hatria",
    "hatria calcio": "hatria",
    "heerenveen": "heerenveen",
    "sportclub heerenveen": "heerenveen",
    "heidenheim 1846": "heidenheim 1846",
    "fussballclub heidenheim 1846": "heidenheim 1846",
    "heidenheim": "heidenheim",
    "1 fussballclub heidenheim 1846": "heidenheim",
    "hertha berlin": "hertha berlin",
    "hertha bsc": "hertha berlin",
    "hull city": "hull city",
    "hull": "hull city",
    "indep santa fe": "indep santa fe",
    "independiente santa fe": "indep santa fe",
    "industriya borovs": "industriya borovs",
    "индустрия боровс": "industriya borovs",
    "industriya obnins": "industriya obnins",
    "индустрия обнинс": "industriya obnins",
    "ingolstadt 04": "ingolstadt 04",
    "ingolstadt": "ingolstadt 04",
    "inter miami": "inter miami",
    "inter miami cf": "inter miami",
    "inter milan": "inter milan",
    "fc internazionale": "inter milan",
    "fc internazionale milano": "inter milan",
    "football internazionale milano s p a": "inter milan",
    "inter": "inter milan",
    "internazionale": "inter milan",
    "ipswich town": "ipswich town",
    "ipswich": "ipswich town",
    "junior": "junior",
    "atletico junior": "junior",
    "juventude": "juventude",
    "esporte clube juventude": "juventude",
    "juventus": "juventus",
    "juve": "juventus",
    "juve e": "juventus",
    "juventus fc": "juventus",
    "kapan": "kapan",
    "капан": "kapan",
    "krylya sovetov samara": "krylya sovetov samara",
    "pfk krylya sovetov samara": "krylya sovetov samara",
    "ksc lokeren": "ksc lokeren",
    "ksc lokeren 2020": "ksc lokeren",
    "la galaxy": "la galaxy",
    "los angeles galaxy": "la galaxy",
    "lafc": "lafc",
    "los angeles football club": "lafc",
    "las palmas": "las palmas",
    "ud las palmas": "las palmas",
    "lask": "lask",
    "lask linz": "lask",
    "latina": "latina",
    "latina calcio": "latina",
    "lausanne sport": "lausanne sport",
    "football club lausanne sport": "lausanne sport",
    "lausanne": "lausanne sport",
    "sport lausanne": "lausanne sport",
    "le havre": "le havre",
    "le havre ac": "le havre",
    "lecce": "lecce",
    "unione sportiva lecce": "lecce",
    "leeds united": "leeds united",
    "leeds": "leeds united",
    "legia warszawa": "legia warszawa",
    "legia warsaw": "legia warszawa",
    "legia warszawa spolka akcyjna": "legia warszawa",
    "leicester city": "leicester city",
    "leicester": "leicester city",
    "leicester sa": "leicester city",
    "lens": "lens",
    "racing club de lens": "lens",
    "levante": "levante",
    "levante union deportiva s a d": "levante",
    "lierse": "lierse",
    "lierse 2018": "lierse",
    "lille osc": "lille osc",
    "lille": "lille osc",
    "losc lille": "lille osc",
    "liverpool montevideo": "liverpool montevideo",
    "livorno": "livorno",
    "livorno 1915": "livorno",
    "loko moscow": "loko moscow",
    "loko moskau": "loko moscow",
    "lokomotiv moscow": "lokomotiv moscow",
    "fc lokomotiv moscow": "lokomotiv moscow",
    "lokomotiv moskva": "lokomotiv moscow",
    "футбольныи клуб локомотив москва": "lokomotiv moscow",
    "lommel": "lommel",
    "lommel sk": "lommel",
    "los angeles": "los angeles",
    "los angeles fc": "los angeles",
    "luton": "luton",
    "luton town": "luton",
    "lyngby": "lyngby",
    "lyngby bk": "lyngby",
    "lyngby boldklub": "lyngby",
    "lyon": "lyon",
    "lyon decines": "lyon",
    "ol": "lyon",
    "ol lyon": "lyon",
    "olymp lyon": "lyon",
    "olympique lyon": "lyon",
    "olympique lyonnais": "lyon",
    "mainz 05": "mainz 05",
    "1 fsv mainz 05": "mainz 05",
    "fsv mainz 05": "mainz 05",
    "mainz": "mainz 05",
    "mallorca": "mallorca",
    "rcd mallorca": "mallorca",
    "real deportivo mallorca s a d": "mallorca",
    "malmo ff": "malmo ff",
    "malmo fotbollforening": "malmo ff",
    "manchester city": "manchester city",
    "man city": "manchester city",
    "manchester united": "manchester united",
    "man united": "manchester united",
    "man utd": "manchester united",
    "marseille": "marseille",
    "olympique de marseille": "marseille",
    "olympique marseille": "marseille",
    "om": "marseille",
    "mechelen": "mechelen",
    "kv mechelen": "mechelen",
    "yellow red koninklijke voetbalclub mechelen": "mechelen",
    "metalist kharkiv": "metalist kharkiv",
    "metalist kharkiv 2016": "metalist kharkiv",
    "metallurg metizn": "metallurg metizn",
    "металлург метизн": "metallurg metizn",
    "metallurg mtsop": "metallurg mtsop",
    "mtsop metallurg": "metallurg mtsop",
    "minnesota": "minnesota",
    "minnesota united": "minnesota",
    "montpellier hsc": "montpellier hsc",
    "montpellier": "montpellier hsc",
    "moreirense": "moreirense",
    "moreirense futebol clube": "moreirense",
    "narnese": "narnese",
    "narnese calcio": "narnese",
    "neas ionias": "neas ionias",
    "ao neas ionias": "neas ionias",
    "neos asteras": "neos asteras",
    "ao neos asteras": "neos asteras",
    "new york city": "new york city",
    "new york red bulls": "new york red bulls",
    "newcastle jets": "newcastle jets",
    "newcastle united jets": "newcastle jets",
    "newcastle united": "newcastle united",
    "newcastle": "newcastle united",
    "nk slavonac": "nk slavonac",
    "slavonac nk": "nk slavonac",
    "norwich city": "norwich city",
    "norwich": "norwich city",
    "nottingham forest": "nottingham forest",
    "forest": "nottingham forest",
    "nott m forest": "nottingham forest",
    "nottingham": "nottingham forest",
    "nottm forest": "nottingham forest",
    "novi grad s": "novi grad s",
    "s novi grad": "novi grad s",
    "novi": "novi",
    "novi calcio": "novi",
    "rfk novi": "novi",
    "olympiacos": "olympiacos",
    "olympiakos": "olympiacos",
    "olympiakos syndesmos filathlon peiraios": "olympiacos",
    "orlando": "orlando",
    "orlando city": "orlando",
    "paderborn 07": "paderborn 07",
    "paderborn": "paderborn 07",
    "sc paderborn": "paderborn 07",
    "palmeiras": "palmeiras",
    "sociedade esportiva palmeiras": "palmeiras",
    "panathinaikos": "panathinaikos",
    "panathinaikos athlitikos omilos": "panathinaikos",
    "paok": "paok",
    "panthessalonikios athlitikos omilos konstantinoupoliton": "paok",
    "paok salonika": "paok",
    "paok saloniki": "paok",
    "paris saint germain": "paris saint germain",
    "paris sg": "paris saint germain",
    "psg": "paris saint germain",
    "parma": "parma",
    "parma calcio 1913": "parma",
    "pescara": "pescara",
    "delfino pescara 1936": "pescara",
    "peterborough": "peterborough",
    "peterborough united": "peterborough",
    "pisa": "pisa",
    "pisa sporting": "pisa",
    "polatli 1926": "polatli 1926",
    "1926 polatli": "polatli 1926",
    "psv eindhoven": "psv eindhoven",
    "eindhovense voetbalvereniging philips sport vereniging": "psv eindhoven",
    "psv": "psv eindhoven",
    "psv 35": "psv eindhoven",
    "pune city": "pune city",
    "fc pune city": "pune city",
    "queens park rangers": "queens park rangers",
    "r charleroi": "r charleroi",
    "r charleroi sc": "r charleroi",
    "r strasbourg": "r strasbourg",
    "racing club de strasbourg": "r strasbourg",
    "racing strasbourg": "r strasbourg",
    "rc strasbourg": "r strasbourg",
    "rc strasbourg alsace": "r strasbourg",
    "strasbourg": "r strasbourg",
    "strasbourg alsace": "r strasbourg",
    "racing club": "racing club",
    "racing santander": "racing santander",
    "real racing club de santander": "racing santander",
    "raec mons": "raec mons",
    "raec mons 2015": "raec mons",
    "rapid": "rapid",
    "sportklub rapid": "rapid",
    "rayo vallecano": "rayo vallecano",
    "rayo vallecano de madrid s a d": "rayo vallecano",
    "rb leipzig": "rb leipzig",
    "leipzig": "rb leipzig",
    "rasenballsport leipzig": "rb leipzig",
    "real betis": "real betis",
    "betis": "real betis",
    "real betis balompie": "real betis",
    "real betis balompie s a d": "real betis",
    "real madrid": "real madrid",
    "real madrid dep": "real madrid",
    "real oviedo": "real oviedo",
    "real oviedo s a d": "real oviedo",
    "real sociedad": "real sociedad",
    "r sociedad": "real sociedad",
    "real sociedad de futbol s a d": "real sociedad",
    "recr huelva": "recr huelva",
    "recreativo de huelva": "recr huelva",
    "recreativo huelva": "recr huelva",
    "red bull salzburg": "red bull salzburg",
    "fc red bull salzburg": "red bull salzburg",
    "fussballclub red bull salzburg": "red bull salzburg",
    "rb salzburg": "red bull salzburg",
    "salzburg": "red bull salzburg",
    "red star": "red star",
    "crvena zvezda": "red star",
    "fudbalski klub crvena zvezda beograd": "red star",
    "red star belgrade": "red star",
    "rimini": "rimini",
    "rimini calcio": "rimini",
    "rio ave": "rio ave",
    "rio ave futebol clube": "rio ave",
    "rio grande": "rio grande",
    "grande rio": "rio grande",
    "royal charleroi sporting": "royal charleroi sporting",
    "charleroi": "royal charleroi sporting",
    "saarbrucken": "saarbrucken",
    "fv saarbrucken": "saarbrucken",
    "saint pierroise": "saint pierroise",
    "js saint pierroise": "saint pierroise",
    "salernitana": "salernitana",
    "salernitana 1919": "salernitana",
    "san martin san juan": "san martin san juan",
    "san martin de san juan": "san martin san juan",
    "santos laguna": "santos laguna",
    "santos laguna s a de c v": "santos laguna",
    "santos": "santos",
    "santos futebol clube": "santos",
    "sao paulo": "sao paulo",
    "sao paulo futebol clube": "sao paulo",
    "sassuolo": "sassuolo",
    "unione sportiva sassuolo calcio": "sassuolo",
    "schalke 04": "schalke 04",
    "fc schalke 04": "schalke 04",
    "schalke": "schalke 04",
    "sevastopol": "sevastopol",
    "sevastopol 2014": "sevastopol",
    "sevilla": "sevilla",
    "sevilla fc": "sevilla",
    "sevilla s a d": "sevilla",
    "shakhtar d": "shakhtar d",
    "fc shakhtar donetsk": "shakhtar d",
    "shakhtar donetsk": "shakhtar d",
    "sheffield united": "sheffield united",
    "sheff utd": "sheffield united",
    "sheriff tiraspol": "sheriff tiraspol",
    "fc sheriff tiraspol": "sheriff tiraspol",
    "shrewsbury": "shrewsbury",
    "shrewsbury town": "shrewsbury",
    "skd": "skd",
    "скд": "skd",
    "sl benfica": "sl benfica",
    "benfica": "sl benfica",
    "slavia prague": "slavia prague",
    "slavia praha": "slavia prague",
    "spartak moscow": "spartak moscow",
    "spartak moskva": "spartak moscow",
    "spartak peresvet": "spartak peresvet",
    "спартак пересвет": "spartak peresvet",
    "spezia": "spezia",
    "spezia calcio": "spezia",
    "sporting cp": "sporting cp",
    "sporting": "sporting cp",
    "sporting lisbon": "sporting cp",
    "sporting gijon": "sporting gijon",
    "sporting de gijon": "sporting gijon",
    "sr brasov": "sr brasov",
    "brasov sr": "sr brasov",
    "ss lazio": "ss lazio",
    "lazio": "ss lazio",
    "societa sportiva lazio s p a": "ss lazio",
    "ssc napoli": "ssc napoli",
    "napoli": "ssc napoli",
    "societa sportiva calcio napoli": "ssc napoli",
    "st louis city": "st louis city",
    "st louis city soccer club": "st louis city",
    "st martin m": "st martin m",
    "m st martin": "st martin m",
    "st pauli": "st pauli",
    "fussball club st pauli von 1910": "st pauli",
    "stade brestois 29": "stade brestois 29",
    "stade brestois": "stade brestois 29",
    "stade reims": "stade reims",
    "stade de reims": "stade reims",
    "stade rennais": "stade rennais",
    "rennes": "stade rennais",
    "stade rennais fc": "stade rennais",
    "stal kamyanske 2018": "stal kamyanske 2018",
    "pfk stal kamyanske 2018": "stal kamyanske 2018",
    "stoke city": "stoke city",
    "stoke": "stoke city",
    "sturm graz": "sturm graz",
    "sportklub puntigamer sturm graz": "sturm graz",
    "swansea city": "swansea city",
    "swansea": "swansea city",
    "tambov 2021": "tambov 2021",
    "pfk tambov 2021": "tambov 2021",
    "tecos uag": "tecos uag",
    "uag tecos": "tecos uag",
    "telstar": "telstar",
    "sportclub telstar": "telstar",
    "tianjin tianhai": "tianjin tianhai",
    "tianjin quanjian": "tianjin tianhai",
    "tj quanjian": "tianjin tianhai",
    "tj tianhai": "tianjin tianhai",
    "tijuana": "tijuana",
    "club tijuana": "tijuana",
    "toluca": "toluca",
    "deportivo toluca": "toluca",
    "torino": "torino",
    "torino calcio": "torino",
    "tottenham hotspur": "tottenham hotspur",
    "spurs": "tottenham hotspur",
    "tottenham": "tottenham hotspur",
    "tsg hoffenheim": "tsg hoffenheim",
    "1899 hoffenheim": "tsg hoffenheim",
    "hoffenheim": "tsg hoffenheim",
    "tsg 1899 hoffenheim": "tsg hoffenheim",
    "turn und sportgemeinschaft 1899 hoffenheim fussball spielbetriebs": "tsg hoffenheim",
    "u catolica": "u catolica",
    "universidad catolica": "u catolica",
    "u craiova": "u craiova",
    "univ craiova": "u craiova",
    "udinese": "udinese",
    "udinese calcio": "udinese",
    "unam pumas": "unam pumas",
    "pumas": "unam pumas",
    "pumas unam": "unam pumas",
    "unam": "unam pumas",
    "union berlin": "union berlin",
    "fussballclub union berlin": "union berlin",
    "union sg": "union sg",
    "union saint gilloise": "union sg",
    "uso": "uso",
    "uso calcio": "uso",
    "uta arad": "uta arad",
    "asociatia fotbal uta arad": "uta arad",
    "valencia": "valencia",
    "valencia cf": "valencia",
    "valencia s a d": "valencia",
    "verona": "verona",
    "hellas verona": "verona",
    "vfb stuttgart": "vfb stuttgart",
    "stuttgart": "vfb stuttgart",
    "verein fur bewegungsspiele stuttgart 1893": "vfb stuttgart",
    "vfl wolfsburg": "vfl wolfsburg",
    "verein fur leibesubungen wolfsburg": "vfl wolfsburg",
    "wolfsburg": "vfl wolfsburg",
    "vicenza": "vicenza",
    "lr vicenza": "vicenza",
    "viking fotballklubb": "viking fotballklubb",
    "viking fk": "viking fotballklubb",
    "villarreal": "villarreal",
    "villarreal cf": "villarreal",
    "villarreal s a d": "villarreal",
    "vit guimaraes": "vit guimaraes",
    "vitoria de guimaraes": "vit guimaraes",
    "vitoria guimaraes": "vit guimaraes",
    "vitoria sc": "vit guimaraes",
    "vittoria": "vittoria",
    "vittoria calcio": "vittoria",
    "werder bremen": "werder bremen",
    "sportverein werder bremen von 1899": "werder bremen",
    "west brom": "west brom",
    "west bromwich albion": "west brom",
    "west ham united": "west ham united",
    "west ham": "west ham united",
    "wigan": "wigan",
    "wigan athletic": "wigan",
    "willem ii": "willem ii",
    "willem": "willem ii",
    "winterthur": "winterthur",
    "fussballclub winterthur": "winterthur",
    "wolverhampton wanderers": "wolverhampton wanderers",
    "wolverhampton": "wolverhampton wanderers",
    "wolves": "wolverhampton wanderers",
    "zavolzhye engels": "zavolzhye engels",
    "заволжье энгельс": "zavolzhye engels",
    "zenit s pb": "zenit s pb",
    "ao fk zenit sankt peterburg": "zenit s pb",
    "ao zenit sankt peterburg": "zenit s pb",
    "zenit saint petersburg": "zenit s pb",
}
# END GENERATED: CLUB_CANONICAL_ALIASES

# Legal/corporate and external-API club name mappings used during Python catalog canonicalization
# (kept separate from CLUB_CANONICAL_ALIASES so JS/Python FootyUI.CLUB_ALIASES stay in 1:1 parity).
_LEGAL_CLUB_ALIASES = {
    "mufc": "manchester united",
    "club atletico de madrid": "atletico madrid",
    "bvb 09 borussia dortmund": "borussia dortmund",
    "atalanta bergamasca": "atalanta",
    "deportivo alaves": "alaves",
    "deportivo toluca": "toluca",
    "football internazionale milano": "inter milan",
    "augsburg 1907": "augsburg",
    "rayo vallecano de madrid": "rayo vallecano",
    "real deportivo mallorca": "mallorca",
    "stuttgart 1893": "vfb stuttgart",
    "puntigamer sturm graz": "sturm graz",
    "sportklub puntigamer sturm graz": "sturm graz",
    "dijon fco": "dijon",
    "anzhi makhachkala": "anzhi",
    "wigan athletic": "wigan",
    "dnipro dnipropetrovsk": "dnipro",
    "clube atletico mineiro": "atletico mg",
    "clube atletico paranaense": "athletico pr",
    "club athletico paranaense": "athletico pr",
    "atletico paranaense": "athletico pr",
    "gd estoril praia": "estoril",
    "estoril praia": "estoril",
    "grupo desportivo estoril praia": "estoril",
    "esporte clube vitoria": "ec vitoria",
    "red star belgrade": "red star",
    "gremio foot ball porto alegrense": "gremio",
    'футбольный клуб "локомотив" москва': "lokomotiv moscow",
    "футбольный клуб локомотив москва": "lokomotiv moscow",
    'футбольныи клуб "локомотив" москва': "lokomotiv moscow",
    "футбольныи клуб локомотив москва": "lokomotiv moscow",
    'futbolnyy klub "lokomotiv" moskva': "lokomotiv moscow",
    "futbolnyy klub lokomotiv moskva": "lokomotiv moscow",
    # 23 verified split-identity club groups & legal-name mappings
    "panthessalonikios athlitikos omilos konstantinoupoliton": "paok",
    "paok salonika": "paok",
    "paok saloniki": "paok",
    "athlitiki enosi konstantinoupoleos": "aek athens",
    "pae aek": "aek athens",
    "aek": "aek athens",
    "esporte clube bahia": "ec bahia",
    "bahia": "ec bahia",
    "deportivo guadalajara": "chivas",
    "deportivo guadalajara s a de c v": "chivas",
    "pumas unam": "unam pumas",
    "pumas": "unam pumas",
    "unam": "unam pumas",
    "fotbal fcsb sa": "fcsb",
    "steaua bucharest": "fcsb",
    "steaua bucuresti": "fcsb",
    "steaua": "fcsb",
    "fudbalski klub crvena zvezda beograd": "red star",
    "crvena zvezda": "red star",
    "brugge koninklijke voetbalvereniging": "club brugge",
    "cercle brugge koninklijke sportvereniging": "cercle brugge",
    "kv mechelen": "kv mechelen",
    "krc mechelen": "krc mechelen",
    "yellow red koninklijke voetbalclub mechelen": "kv mechelen",
    "atletico boca juniors": "boca juniors",
    "atletico junior": "junior",
    "associacao chapecoense de futebol": "chapecoense",
    "genclerbirligi spor kulubu": "genclerbirligi",
    "athlitiki enosi larisas": "ae larisa",
    "athlitiki enosi kifisias": "ae kifisias",
    "kifisia": "ae kifisias",
    "asociatia fotbal uta arad": "uta arad",
    "banik ostrava a s": "banik ostrava",
    "bohemians praha 1905 a s": "bohemians 1905",
    "bohemians praha": "bohemians 1905",
    "football club lausanne sport": "lausanne sport",
    "sport lausanne": "lausanne sport",
    "lausanne": "lausanne sport",
    "t and t hanoi": "hanoi t and t",
    "1928 bucaspor": "bucaspor 1928",
    "bb ankara": "ankara bb",
    # Remaining verified word-order-swap pairs
    "1926 polatli": "polatli 1926",
    "1928 buca": "buca 1928",
    "salzburg a": "a salzburg",
    "belediye batman": "batman belediye",
    "bb erzurum": "erzurum bb",
    "belediye bingol": "bingol belediye",
    "bld derince": "derince bld",
    "brasov sr": "sr brasov",
    "nueva ciudad": "ciudad nueva",
    "grande rio": "rio grande",
    "m st martin": "st martin m",
    "mtsop metallurg": "metallurg mtsop",
    "slavonac nk": "nk slavonac",
    "s novi grad": "novi grad s",
    "uag tecos": "tecos uag",
    # Leaking non-canonical / uncatalogued league-pack & daily CSV tokens
    "1899 hoffenheim": "tsg hoffenheim",
    "cr flamengo": "flamengo",
    "legia warsaw": "legia warszawa",
    "legia warszawa spolka akcyjna": "legia warszawa",
    "js saint pierroise": "saint pierroise",
    "fv saarbrucken": "saarbrucken",
}

HTML_ENTITY_RE = re.compile(r"&(?:amp|lt|gt|quot|apos|nbsp|#\d+|#x[0-9a-fA-F]+);")


_CLUB_DEFUNCT_YEAR_RE = re.compile(r"\s*\(\s*-\s*(?:18|19|20)\d{2}\s*\)")
_CLUB_BRAZIL_STATE_SUFFIX_RE = re.compile(r"(?:-[A-Z]{2}|\([A-Z]{2}\))$")
_CLUB_LEGAL_SUFFIX_RE = re.compile(
    r"\s+(?:s\s+a\s+d|s\s+p\s+a|s\s+a\s+de\s+c\s+v|s\s+a\s+f|fussball\s+spielbetriebs|"
    r"esporte\s+clube|jimnastik\s+kulubu|athlitikos\s+omilos)$"
)
_CLUB_LEGAL_PREFIX_RE = re.compile(
    r"^(?:fussball\s+club|fussballclub|associazione\s+calcio|societa\s+sportiva\s+calcio|"
    r"societa\s+sportiva|unione\s+sportiva|verein\s+fur\s+leibesubungen|"
    r"verein\s+fur\s+bewegungsspiele|sport\s+club|sportclub|sportverein|"
    r"turn\s+und\s+sportgemeinschaft|esporte\s+clube|sociedade\s+esportiva|"
    r"clube\s+de\s+regatas\s+do|s\s+a\s+f|sportklub)\s+"
)
_CLUB_GERMAN_LEGAL_INFIX_RE = re.compile(r"\bverein\s+fur\s+leibesubungen(?:\s+\d{4})?\b")
_CLUB_GERMAN_FOUNDING_YEAR_RE = re.compile(r"\s+von\s+(?:18|19)\d{2}$")
_CLUB_TRAILING_LEGAL_PHRASE_RE = re.compile(
    r"\s+(?:union\s+deportiva|futebol\s+clube|calcio(?:\s+(?:18|19)\d{2})?)$"
)
_CLUB_SHORT_PREFIX_RE = re.compile(
    r"^(1\s+fc|1\s+fsv|fc|cf|ac|as|ss|sv|sc|sd|cd|ud|rc|rcd|fk|sk|bk|if|ifk|ogc|us|afc|ca|vfb|vfl|tsg|bsc|fsv|sl|ssc|acf|rsc|krc|hnk|uc|kv)\s+"
)
_CLUB_SHORT_SUFFIX_RE = re.compile(r"\s+(fc|cf|sc|bk|sv|ac|sd|ud|rc|afc|bc|cp|osc|cfc|fk|kv)$")
_AMBIGUOUS_CLUB_AFFIX_STEMS = frozenset({"atletico", "inter", "sporting", "athletic", "vitoria"})

_KNOWN_CROSS_CLUB_ALIAS_LEAKS = frozenset(
    {
        ("atletico madrid", "atletico cp"),
        ("ec vitoria", "vitoria fc"),
        ("ec vitoria", "vitoria sc"),
        ("ec vitoria", "vitoria setubal"),
        ("ec vitoria", "vitoria guimaraes"),
        ("ec vitoria", "vitoria de guimaraes"),
        ("kv mechelen", "krc mechelen"),
        ("krc mechelen", "kv mechelen"),
    }
)


def strip_club_legal_stem(name):
    """
    Strips defunct-year tags (e.g. '(-2020)') and corporate/legal prefixes/suffixes
    (e.g. 'Esporte Clube', 'Sociedade Esportiva', 'Clube de Regatas do', 'S. A. F.',
    'Jimnastik Kulübü', 'Athlitikos Omilos', 'Sportklub', 'S.A.D.', 'S.p.A.') from a
    club name without collapsing Brazilian state-suffixed clubs or ambiguous affix stems.
    """
    if not name:
        return ""
    raw = (name if type(name) is str else str(name)).strip()
    if not raw:
        return ""
    raw_no_defunct = _CLUB_DEFUNCT_YEAR_RE.sub("", raw).strip()
    if _CLUB_BRAZIL_STATE_SUFFIX_RE.search(raw_no_defunct):
        return _normalize_search_text_cached(raw_no_defunct)
    stripped = _normalize_search_text_cached(raw_no_defunct)
    if not stripped:
        return ""
    stripped = _CLUB_LEGAL_SUFFIX_RE.sub("", stripped).strip()
    stripped = _CLUB_LEGAL_PREFIX_RE.sub("", stripped).strip()
    stripped = _CLUB_GERMAN_LEGAL_INFIX_RE.sub(" ", stripped)
    stripped = _MULTI_SPACE_RE.sub(" ", stripped).strip()
    stripped = _CLUB_GERMAN_FOUNDING_YEAR_RE.sub("", stripped).strip()
    calcio_candidate = _CLUB_TRAILING_LEGAL_PHRASE_RE.sub("", stripped).strip()
    if calcio_candidate and calcio_candidate not in ("atletico", "spezia"):
        stripped = calcio_candidate
    return stripped


def is_cross_club_alias_leak(club_name, alias, club_id=None):
    """
    Returns True if `alias` is a known or ambiguous-affix cross-club alias leak on `club_name`
    (for example, 'Atlético CP' leaked onto 'Atletico Madrid' or 'Vitória FC' onto 'EC Vitória').
    """
    if not club_name or not alias:
        return False
    c_canon = canonicalize_club_key(club_name)
    a_norm = _normalize_search_text_cached(str(alias).strip())
    if not c_canon or not a_norm:
        return False
    if (c_canon, a_norm) in _KNOWN_CROSS_CLUB_ALIAS_LEAKS:
        return True
    a_canon = canonicalize_club_key(alias)
    if a_canon == c_canon:
        return False
    short = _CLUB_SHORT_PREFIX_RE.sub("", a_norm)
    short = _CLUB_SHORT_SUFFIX_RE.sub("", short).strip()
    return short != a_norm and short in _AMBIGUOUS_CLUB_AFFIX_STEMS


@lru_cache(maxsize=65536)
def _canonicalize_club_key_cached(raw):
    raw_clean = _CLUB_DEFUNCT_YEAR_RE.sub("", raw).strip() or raw
    norm = _normalize_search_text_cached(raw_clean)
    if not norm:
        return ""
    if norm in CLUB_CANONICAL_ALIASES:
        return CLUB_CANONICAL_ALIASES[norm]
    if norm in _LEGAL_CLUB_ALIASES:
        return _LEGAL_CLUB_ALIASES[norm]
    # Preserve Brazilian state suffixes like -SC, -AC, -SP, -MG, -RJ, -BA, -RS, -PR, -PE, -CE, -GO
    if _CLUB_BRAZIL_STATE_SUFFIX_RE.search(raw_clean):
        return norm
    stripped = norm
    # Strip trailing legal/corporate entity suffixes (S.A.D., S.p.A., S.A. de C.V., S.A.F., etc.)
    stripped = _CLUB_LEGAL_SUFFIX_RE.sub("", stripped).strip()
    # Strip leading full-word legal club prefixes
    stripped = _CLUB_LEGAL_PREFIX_RE.sub("", stripped).strip()
    # Strip internal German legal phrase (e.g. Borussia Verein für Leibesübungen 1900 Mönchengladbach)
    stripped = _CLUB_GERMAN_LEGAL_INFIX_RE.sub(" ", stripped)
    stripped = _MULTI_SPACE_RE.sub(" ", stripped).strip()
    # Strip German founding-year phrase (e.g. 'von 1899', 'von 1910')
    stripped = _CLUB_GERMAN_FOUNDING_YEAR_RE.sub("", stripped).strip()
    # Strip trailing legal club phrases (Unión Deportiva, Futebol Clube, Calcio [YYYY])
    calcio_candidate = _CLUB_TRAILING_LEGAL_PHRASE_RE.sub("", stripped).strip()
    # Avoid collapsing generic amateur clubs ('Atletico Calcio') or distinct CSV primary names ('Spezia')
    if calcio_candidate and calcio_candidate not in ("atletico", "spezia"):
        stripped = calcio_candidate
    short_stripped = _CLUB_SHORT_PREFIX_RE.sub("", stripped)
    short_stripped = _CLUB_SHORT_SUFFIX_RE.sub("", short_stripped).strip()
    if short_stripped != stripped and short_stripped in _AMBIGUOUS_CLUB_AFFIX_STEMS:
        target = CLUB_CANONICAL_ALIASES.get(short_stripped) or _LEGAL_CLUB_ALIASES.get(
            short_stripped
        )
        if target and target != short_stripped:
            return norm
    stripped = short_stripped
    if stripped in CLUB_CANONICAL_ALIASES:
        return CLUB_CANONICAL_ALIASES[stripped]
    if stripped in _LEGAL_CLUB_ALIASES:
        return _LEGAL_CLUB_ALIASES[stripped]
    return stripped or norm


def canonicalize_club_key(name):
    """
    Returns a canonical club comparison key for merging obvious club spelling variants
    (e.g. 'Inter', 'Inter Milan', 'Internazionale' -> 'inter milan';
     'Arsenal', 'Arsenal FC' -> 'arsenal'; 'FC Porto', 'Porto' -> 'fc porto')
    without merging distinct reserve/state clubs (e.g. 'B', 'II', '-SC', '-AC').
    """
    if not name:
        return ""
    raw = (name if type(name) is str else str(name)).strip()
    if not raw:
        return ""
    return _canonicalize_club_key_cached(raw)


canonicalize_club_key.cache_info = _canonicalize_club_key_cached.cache_info
canonicalize_club_key.cache_clear = _canonicalize_club_key_cached.cache_clear


def get_config_path(root_dir=None, for_writing=False):
    """
    Return the path to aliases_config.json.
    Prioritizes data/aliases_config.json (tracked in git for production deployment).
    Falls back to legacy private/aliases_config.json if data/ does not exist during reads.
    """
    if not root_dir:
        cur_dir = os.path.dirname(os.path.abspath(__file__))
        root_dir = os.path.abspath(os.path.join(cur_dir, ".."))

    primary_path = os.path.join(root_dir, CONFIG_RELATIVE_PATH)
    if for_writing:
        return primary_path

    if os.path.exists(primary_path):
        return primary_path

    legacy_path = os.path.join(root_dir, LEGACY_CONFIG_RELATIVE_PATH)
    if os.path.exists(legacy_path):
        return legacy_path

    return primary_path


def load_aliases_config(root_dir=None):
    """
    Load aliases_config.json from data/ (or legacy private/) folder via the shared
    stat-keyed JSON cache.
    If missing or invalid, returns an empty default schema.
    Callers must treat the returned dict as read-only (copy before mutating).
    """
    path = get_config_path(root_dir)
    default_cfg = {
        "version": 1,
        "clubs": {"groups": [], "hidden_standalone": []},
        "players": {"groups": [], "hidden": []},
    }

    if not os.path.exists(path):
        return default_cfg

    try:
        try:
            from scripts.player_catalog_cache import load_json_cached
        except ImportError:
            from player_catalog_cache import load_json_cached

        data = load_json_cached(path)
        if not isinstance(data, dict):
            return default_cfg

        clubs = data.get("clubs")
        players = data.get("players")
        clubs_ok = (
            isinstance(clubs, dict)
            and isinstance(clubs.get("groups"), list)
            and isinstance(clubs.get("hidden_standalone"), list)
        )
        players_ok = (
            isinstance(players, dict)
            and isinstance(players.get("groups"), list)
            and isinstance(players.get("hidden"), list)
        )
        if clubs_ok and players_ok:
            return data

        normalized = dict(data)
        if not isinstance(clubs, dict):
            normalized["clubs"] = default_cfg["clubs"]
        else:
            norm_clubs = dict(clubs)
            if not isinstance(norm_clubs.get("groups"), list):
                norm_clubs["groups"] = []
            if not isinstance(norm_clubs.get("hidden_standalone"), list):
                norm_clubs["hidden_standalone"] = []
            normalized["clubs"] = norm_clubs
        if not isinstance(players, dict):
            normalized["players"] = default_cfg["players"]
        else:
            norm_players = dict(players)
            if not isinstance(norm_players.get("groups"), list):
                norm_players["groups"] = []
            if not isinstance(norm_players.get("hidden"), list):
                norm_players["hidden"] = []
            normalized["players"] = norm_players
        return normalized
    except Exception as e:
        print(f"[alias_utils] Warning: Error reading {path}: {e}")
        return default_cfg


_ALIASES_CONFIG_THREAD_LOCK = threading.RLock()
_ALIASES_CONFIG_LOCK_STATE = threading.local()


@contextlib.contextmanager
def aliases_config_lock(root_dir=None):
    """
    Reentrant thread + cross-process lock serializing reads/writes of aliases_config.json.
    Uses a lock file in the system temp directory keyed by the canonical target path so the
    repository working tree stays clean.
    """
    path = get_config_path(root_dir, for_writing=True)
    lock_key = hashlib.sha256(os.path.realpath(path).encode("utf-8")).hexdigest()[:16]
    lock_path = os.path.join(tempfile.gettempdir(), f"footyarcade_aliases_config_{lock_key}.lock")
    with _ALIASES_CONFIG_THREAD_LOCK:
        held = getattr(_ALIASES_CONFIG_LOCK_STATE, "held_paths", None)
        if held is None:
            held = set()
            _ALIASES_CONFIG_LOCK_STATE.held_paths = held
        already_held = lock_path in held
        lock_file = None
        try:
            if not already_held:
                if fcntl is not None:
                    lock_file = open(lock_path, "a+", encoding="utf-8")
                    fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX)
                held.add(lock_path)
            yield
        finally:
            if not already_held:
                held.discard(lock_path)
                if lock_file is not None:
                    try:
                        fcntl.flock(lock_file.fileno(), fcntl.LOCK_UN)
                    finally:
                        lock_file.close()


def save_aliases_config(config, root_dir=None):
    """
    Atomically save aliases_config.json to data/aliases_config.json.
    """
    path = get_config_path(root_dir, for_writing=True)
    config_dir = os.path.dirname(path)
    os.makedirs(config_dir, exist_ok=True)
    with aliases_config_lock(root_dir):
        tmp_path = None
        try:
            with tempfile.NamedTemporaryFile(
                mode="w",
                encoding="utf-8",
                dir=config_dir,
                prefix=".aliases_config_",
                suffix=".tmp",
                delete=False,
            ) as f:
                tmp_path = f.name
                json.dump(config, f, indent=2, ensure_ascii=False)
                f.flush()
                os.fsync(f.fileno())
            os.replace(tmp_path, path)
            tmp_path = None
        finally:
            if tmp_path and os.path.exists(tmp_path):
                try:
                    os.unlink(tmp_path)
                except OSError:
                    pass
        try:
            from scripts.player_catalog_cache import evict_json_cache_path
        except ImportError:
            try:
                from player_catalog_cache import evict_json_cache_path
            except ImportError:
                evict_json_cache_path = None
        if evict_json_cache_path is not None:
            evict_json_cache_path(path)
    return True


def get_club_alias_map(config):
    """
    Returns a dictionary mapping every variant (including display_name itself and aliases)
    to its canonical display_name.
    e.g. {'FC Bayern': 'Bayern Munich', 'Bayern München': 'Bayern Munich', 'Bayern Munich': 'Bayern Munich'}
    """
    alias_map = {}
    if not config or "clubs" not in config:
        return alias_map

    for group in config.get("clubs", {}).get("groups", []):
        display_name = group.get("display_name", "").strip()
        if not display_name:
            continue
        alias_map[display_name] = display_name
        for alias in group.get("aliases", []):
            a_clean = alias.strip()
            if a_clean:
                alias_map[a_clean] = display_name
    return alias_map


def get_player_alias_map(config):
    """
    Returns a dictionary mapping every player alias variant (including display_name itself)
    to its canonical display_name.
    e.g. {'Raphael Dias Belloli': 'Raphinha', 'Raphinha': 'Raphinha'}
    """
    alias_map = {}
    if not config or "players" not in config:
        return alias_map

    for group in config.get("players", {}).get("groups", []):
        display_name = group.get("display_name", "").strip()
        if not display_name:
            continue
        alias_map[display_name] = display_name
        for alias in group.get("aliases", []):
            a_clean = alias.strip()
            if a_clean:
                alias_map[a_clean] = display_name
    return alias_map


def get_club_alias_groups(config):
    """
    Returns a dictionary mapping canonical club display_name to its list of aliases.
    e.g. {'Manchester City': ['Man City', 'Man. City']}
    """
    groups = {}
    if not config or "clubs" not in config:
        return groups
    for g in config.get("clubs", {}).get("groups", []):
        d = g.get("display_name", "").strip()
        if d:
            aliases = [a.strip() for a in g.get("aliases", []) if a.strip()]
            if aliases:
                groups[d] = aliases
    return groups


def _extract_group_player_ids(group):
    """Return normalized string player_ids if a player alias group is scoped by player_id/player_ids."""
    scoped_ids = []
    raw_single = group.get("player_id")
    if raw_single is not None and str(raw_single).strip():
        norm_single = normalize_entity_id(raw_single)
        if norm_single is not None:
            scoped_ids.append(str(norm_single))
    raw_multi = group.get("player_ids")
    if isinstance(raw_multi, (list, tuple, set)):
        for raw_pid in raw_multi:
            if raw_pid is not None and str(raw_pid).strip():
                norm_pid = normalize_entity_id(raw_pid)
                if norm_pid is not None and str(norm_pid) not in scoped_ids:
                    scoped_ids.append(str(norm_pid))
    return scoped_ids


def get_player_alias_groups(config):
    """
    Returns a dictionary mapping canonical player display_name to its list of aliases
    for unscoped (name-based) player alias groups.
    Groups scoped via 'player_id' or 'player_ids' are returned by get_player_id_alias_groups().
    """
    groups = {}
    if not config or "players" not in config:
        return groups
    for g in config.get("players", {}).get("groups", []):
        if _extract_group_player_ids(g):
            continue
        d = g.get("display_name", "").strip()
        if d:
            aliases = [a.strip() for a in g.get("aliases", []) if a.strip()]
            if aliases:
                groups.setdefault(d, [])
                for alias in aliases:
                    if alias not in groups[d]:
                        groups[d].append(alias)
    return groups


def get_player_id_alias_groups(config):
    """
    Returns a dictionary mapping str(player_id) to its list of aliases for
    player alias groups scoped via 'player_id' or 'player_ids'.
    e.g. {'129473': ['Rafael Alcantara']}
    """
    groups = {}
    if not config or "players" not in config:
        return groups
    for g in config.get("players", {}).get("groups", []):
        scoped_ids = _extract_group_player_ids(g)
        if not scoped_ids:
            continue
        aliases = [a.strip() for a in g.get("aliases", []) if a.strip()]
        if not aliases:
            continue
        for pid_key in scoped_ids:
            groups.setdefault(pid_key, [])
            for alias in aliases:
                if alias not in groups[pid_key]:
                    groups[pid_key].append(alias)
    return groups


def get_hidden_clubs(config):
    """
    Returns a set of club names that should be hidden from dropdowns / games.
    Includes clubs from groups flagged with 'hidden': True, plus 'hidden_standalone'.
    """
    hidden = set()
    if not config or "clubs" not in config:
        return hidden

    clubs_cfg = config.get("clubs", {})
    # Groups marked hidden
    for group in clubs_cfg.get("groups", []):
        if group.get("hidden", False):
            display = group.get("display_name", "").strip()
            if display:
                hidden.add(display)
            for a in group.get("aliases", []):
                if a.strip():
                    hidden.add(a.strip())

    # Standalone hidden
    for c in clubs_cfg.get("hidden_standalone", []):
        if c and isinstance(c, str) and c.strip():
            hidden.add(c.strip())

    return hidden


def get_hidden_players(config):
    """
    Returns a set of player names that should be hidden from player dropdowns.
    Includes players from player groups flagged with 'hidden': True, plus standalone hidden players.
    """
    hidden = set()
    if not config or "players" not in config:
        return hidden

    players_cfg = config.get("players", {})
    for group in players_cfg.get("groups", []):
        if group.get("hidden", False):
            display = group.get("display_name", "").strip()
            if display:
                hidden.add(display)
            for a in group.get("aliases", []):
                if a.strip():
                    hidden.add(a.strip())

    for p in players_cfg.get("hidden", []):
        if isinstance(p, str) and p.strip():
            hidden.add(p.strip())
        elif isinstance(p, dict):
            name = (p.get("Name") or p.get("name") or "").strip()
            full_name = (p.get("FullName") or p.get("full_name") or "").strip()
            if name:
                hidden.add(name)
            if full_name:
                hidden.add(full_name)
    return hidden


YOUTH_OR_RESERVE_CLUB_RE = re.compile(
    r"(?:^|[\s.])(?:"
    r"U-?\s*(?:1[0-9]|2[0-3]|[7-9])|Under-?\s*(?:1[0-9]|2[0-3]|[7-9])|"
    r"Sub-?\s*(?:1[0-9]|2[0-3]|[7-9])|S(?:1[5-9]|2[0-3])|"
    r"[YJ](?:1[0-9]|2[0-3]|[7-9])|"
    r"Youth|Yth|Yout|Academy|Acad\.?|Aca|Junioren|Juniores|Jugend|Jgd|Juvenil|Primavera|Next\s+Gen|Futuro|"
    r"Reserves?|Res\.?|Castilla|Atl[eé]tico\s+B|Amateure|Amateurs|Amat\.?|Am\.\s*\d+|"
    r"Amateur\s*\([A-Z]{2}\)|Espoirs|"
    r"EDS|Berretti|Allievi|Infantil|Cadete|Promesas|Mestalla|Vetusta|Fabril|Sanse|Mirandilla|"
    r"B[- ]Team|Polvor[ií]n|FC\s+Barcelona\s+Atl[eè]tic|Chertanovo\s+2|CJ|"
    r"High\s+School|University|College|School\s+Team|Football\s+School|Sports\s+School|"
    r"Transnet\s+School\s+of\s+Excellence"
    r")(?:\s|$|\.|\)|-)"
    r"|\s+(?:II|III|IV|B)(?:\s*\([^)]*\))?\.?$"
    r"|^B$"
    r"|^Military$"
    r"|\s+(?:HS|MS)(?:\s*\([^)]*\))?(?:\s+[BC])?\.?$"
    r"|\s+(?:Univ|Uni)\.?$"
    r"|(?<!S\.\sA\.)(?<!S\.A\.)\s+(?:C|D)$"
    r"|\s+(?:Atl[eè]tic|Atlco|Atl\.?|You|Yo|Y\.?|2)$"
    r"|^(?:Jong|U\d{2})\s+"
    r"|^(?:Betis\s+Deportivo(?:\s+Balompi[eé])?|Bilbao\s+Athletic|"
    r"Atl[eé]tico\s+Madrile[nñ]o|Sevilla\s+Atl[eé]tico|"
    r"(?:RC\s+)?Celta\s+Fortuna|Milan\s+Futuro|Rayo\s+Cantabria|"
    r"(?:(?:A|Atl)\.?\s+)?Malague[nñ]o|"
    r"(?:RB|Altach|BSV|SZ)\s+Juniors|(?:LASK\s+)?Juniors\s+O[OÖ])$",
    re.I,
)

# Legitimate senior club names that must never be flagged as youth/reserve squads
SENIOR_CLUB_ALLOWLIST = {
    "athletic club",
    "athletic bilbao",
    "athletic",
    "atletico madrid",
    "atlético madrid",
    "atlético de madrid",
    "atlético",
    "atléti",
    "real betis",
    "willem ii",
    "willem ii tilburg",
    "b sad",
    "shakhtar d",
    "shakhtar d.",
    "metalurg d",
    "metalurg d.",
    "paris fc",
    "club brugge",
    "toronto fc",
    "hamilton acad",
    "hamilton academical",
}


WOMENS_CLUB_RE = re.compile(
    r"(?:^|[\s(\-])(?:"
    r"Women(?:'s|’s)?|W\.?F\.?C\.?|Ladies|"
    r"Femen[ií]|Femenino|F[eé]minin(?:e|es)?|Frauen"
    r")(?=$|[\s.)\-,])",
    re.I,
)

ORPHANED_ALL_PLAYER_GROUP_RE = re.compile(r"\(\s*all\s*\)$", re.IGNORECASE)

# Mangled club name patterns caused by over-aggressive prefix/suffix stripping:
# - Leading lowercase 'de ' / 'du ' (e.g. 'de Foot Montréal', 'de Lyon')
# - Mid-string 'Club' stripped after 'Football' (e.g. 'Football de Nantes', 'Football Groningen')
MANGLED_CLUB_LEADING_PREP_RE = re.compile(r"^(?:de|du)\s+")
MANGLED_CLUB_FOOTBALL_PREFIX_RE = re.compile(
    r"^Football\s+(?!Club\b|School\b|Kingz\b|Association\b|Academy\b|United\b|League\b)"
)

CAREER_DB_ALIAS_MIN_ROSTER = 50
CAREER_DB_ALIAS_MAX_OVERLAP_RATIO = 0.15


def is_mangled_club_name(name):
    """Returns True if a club name appears truncated by broken prefix/suffix regex stripping."""
    if not name or not isinstance(name, str):
        return False
    s = name.strip()
    if not s:
        return False
    return bool(MANGLED_CLUB_LEADING_PREP_RE.match(s) or MANGLED_CLUB_FOOTBALL_PREFIX_RE.match(s))


def _strip_accents(text):
    """Strip Unicode combining diacritical marks for accent-insensitive matching."""
    return "".join(
        ch for ch in unicodedata.normalize("NFKD", text) if unicodedata.category(ch) != "Mn"
    )


def is_youth_or_reserve_club_name(name):
    """Returns True if a raw club name represents a youth, reserve, amateur, U19/U21/U23, or B/C/D/II squad."""
    if not name or not isinstance(name, str):
        return False
    s = name.strip()
    if not s:
        return False
    s_folded = _strip_accents(s)
    if s.lower() in SENIOR_CLUB_ALLOWLIST or s_folded.lower() in SENIOR_CLUB_ALLOWLIST:
        return False
    return bool(YOUTH_OR_RESERVE_CLUB_RE.search(s) or YOUTH_OR_RESERVE_CLUB_RE.search(s_folded))


def is_womens_club_name(name):
    """Returns True if a raw club name represents a women's squad."""
    if not name or not isinstance(name, str):
        return False
    s = name.strip()
    if not s:
        return False
    if s.lower() in SENIOR_CLUB_ALLOWLIST:
        return False
    return bool(WOMENS_CLUB_RE.search(s))


def is_national_team_country_name(name):
    """
    Returns True if a raw club catalog name is a bare national-team country name
    (backed by scripts.nationality_utils.is_known_nationality), excluding 'Monaco'
    (so AS Monaco is never affected) and slash-separated composite club names
    (e.g. 'Austria/VSV').
    """
    if not name or not isinstance(name, str):
        return False
    s = name.strip()
    if not s or "/" in s or "  " in s:
        return False
    canon = normalize_nationality(s)
    if not canon or canon == "Monaco":
        return False
    return bool(is_known_nationality(s))


def validate_aliases_config(config, all_clubs=None, club_to_entities=None):
    """
    Validates an aliases config dictionary against the same blocking rules enforced by
    audit_master_entities in scripts/verify_daily_puzzles.py:
      - Club groups:
          * Disallowed youth, reserve, amateur, or women's team names
          * Mangled club names (leading lowercase 'de '/'du ' or mid-string stripped 'Club')
          * Cross-group normalized alias collisions
          * Aliases colliding with distinct numeric clubs in all_clubs.json (when all_clubs is provided)
          * High-roster career DB collisions where display_name and alias have large,
            nearly disjoint player rosters in .player_career_db.pkl (when club_to_entities is provided)
      - Player groups:
          * Orphaned '(All)' display names
          * Cross-group normalized player alias conflicts
    Returns a list of violation dicts (empty when valid).
    """
    violations = []
    if not isinstance(config, dict):
        return violations

    clubs_cfg = config.get("clubs") or {}
    club_groups = clubs_cfg.get("groups") or []
    players_cfg = config.get("players") or {}
    player_groups = players_cfg.get("groups") or []

    numeric_clubs_by_norm = {}
    numeric_clubs_by_canon = {}
    if all_clubs:
        for c in all_clubs:
            if not isinstance(c, dict):
                continue
            cid = c.get("club_id")
            cname = (c.get("name") or "").strip()
            if not cname or not is_numeric_entity_id(cid):
                continue
            norm_c = normalize_search_text(cname)
            canon_c = canonicalize_club_key(cname)
            if norm_c:
                numeric_clubs_by_norm.setdefault(norm_c, []).append((cid, cname))
            if canon_c:
                numeric_clubs_by_canon.setdefault(canon_c, []).append((cid, cname))

    club_norm_owners = {}
    for idx, group in enumerate(club_groups):
        if not isinstance(group, dict):
            continue
        display = str(group.get("display_name") or "").strip()
        if not display:
            continue

        raw_aliases = [
            str(a).strip()
            for a in (group.get("aliases") or [])
            if isinstance(a, str) and str(a).strip()
        ]

        # 1. Disallowed youth/reserve/amateur or women's team names
        for candidate in [display] + [a for a in raw_aliases if a != display]:
            if is_youth_or_reserve_club_name(candidate):
                violations.append(
                    {
                        "entity_type": "club",
                        "code": "youth_or_reserve_club",
                        "group": display,
                        "alias": candidate,
                        "message": (
                            f"Club group '{display}': youth, reserve, or amateur alias "
                            f"'{candidate}' is not allowed in senior club groups"
                        ),
                    }
                )
            elif is_womens_club_name(candidate):
                violations.append(
                    {
                        "entity_type": "club",
                        "code": "womens_club",
                        "group": display,
                        "alias": candidate,
                        "message": (
                            f"Club group '{display}': women's squad alias '{candidate}' "
                            f"is not allowed in senior club groups"
                        ),
                    }
                )
            elif is_mangled_club_name(candidate):
                violations.append(
                    {
                        "entity_type": "club",
                        "code": "mangled_club_name",
                        "group": display,
                        "alias": candidate,
                        "message": (
                            f"Club group '{display}': mangled/truncated club name '{candidate}' "
                            f"is not allowed"
                        ),
                    }
                )

        # 2. Track normalized club aliases across groups
        seen_in_group = set()
        for candidate in [display] + raw_aliases:
            norm = normalize_search_text(candidate)
            if norm and norm not in seen_in_group:
                seen_in_group.add(norm)
                club_norm_owners.setdefault(norm, []).append((idx, display, candidate))

        # 3. Distinct numeric club collisions against all_clubs.json
        if numeric_clubs_by_norm or numeric_clubs_by_canon:
            d_norm = normalize_search_text(display)
            d_canon = canonicalize_club_key(display)
            group_numeric_ids = {
                m[0]
                for m in (
                    numeric_clubs_by_norm.get(d_norm, []) + numeric_clubs_by_canon.get(d_canon, [])
                )
            }
            for alias_clean in raw_aliases:
                if alias_clean == display:
                    continue
                a_norm = normalize_search_text(alias_clean)
                a_canon = canonicalize_club_key(alias_clean)
                colliding = []
                for m in numeric_clubs_by_norm.get(a_norm, []) + numeric_clubs_by_canon.get(
                    a_canon, []
                ):
                    if m[0] not in group_numeric_ids and m not in colliding:
                        colliding.append(m)
                if colliding:
                    violations.append(
                        {
                            "entity_type": "club",
                            "code": "club_numeric_collision",
                            "group": display,
                            "alias": alias_clean,
                            "colliding_clubs": [{"club_id": m[0], "name": m[1]} for m in colliding],
                            "message": (
                                f"Club group '{display}': alias '{alias_clean}' collides "
                                f"with distinct numeric club(s) {colliding}"
                            ),
                        }
                    )

        # 3b. High-roster .player_career_db.pkl alias collisions
        if isinstance(club_to_entities, dict) and club_to_entities:
            display_roster = set(club_to_entities.get(display) or ())
            if len(display_roster) >= CAREER_DB_ALIAS_MIN_ROSTER:
                for alias_clean in raw_aliases:
                    if alias_clean == display:
                        continue
                    alias_roster = set(club_to_entities.get(alias_clean) or ())
                    if len(alias_roster) < CAREER_DB_ALIAS_MIN_ROSTER:
                        continue
                    overlap = len(display_roster & alias_roster)
                    min_roster = min(len(display_roster), len(alias_roster))
                    overlap_ratio = overlap / min_roster if min_roster else 0.0
                    if overlap_ratio < CAREER_DB_ALIAS_MAX_OVERLAP_RATIO:
                        violations.append(
                            {
                                "entity_type": "club",
                                "code": "club_career_db_collision",
                                "group": display,
                                "alias": alias_clean,
                                "display_roster_size": len(display_roster),
                                "alias_roster_size": len(alias_roster),
                                "overlap": overlap,
                                "overlap_ratio": round(overlap_ratio, 4),
                                "message": (
                                    f"Club group '{display}' ({len(display_roster)} players): "
                                    f"alias '{alias_clean}' ({len(alias_roster)} players) "
                                    f"merges distinct career rosters "
                                    f"(overlap={overlap}/{min_roster}, {overlap_ratio:.1%})"
                                ),
                            }
                        )

    for norm, owners in sorted(club_norm_owners.items()):
        if len(owners) > 1:
            group_names = sorted({o[1] for o in owners})
            sample_alias = owners[0][2]
            violations.append(
                {
                    "entity_type": "club",
                    "code": "club_alias_conflict",
                    "group": group_names[0],
                    "groups": group_names,
                    "alias": sample_alias,
                    "normalized_alias": norm,
                    "message": (
                        f"Normalized club alias conflict for '{norm}' across groups {group_names}"
                    ),
                }
            )

    player_norm_owners = {}
    for idx, group in enumerate(player_groups):
        if not isinstance(group, dict):
            continue
        display = str(group.get("display_name") or "").strip()
        if not display:
            continue

        # 4. Orphaned '(All)' player display names
        if ORPHANED_ALL_PLAYER_GROUP_RE.search(display):
            violations.append(
                {
                    "entity_type": "player",
                    "code": "orphaned_all_player_group",
                    "group": display,
                    "alias": display,
                    "message": f"Orphaned '(All)' player alias group '{display}' is not allowed",
                }
            )

        # 5. Track normalized player aliases across groups
        scoped_pids = frozenset(_extract_group_player_ids(group))
        raw_aliases = [
            str(a).strip()
            for a in (group.get("aliases") or [])
            if isinstance(a, str) and str(a).strip()
        ]
        seen_in_group = set()
        for candidate in [display] + raw_aliases:
            norm = normalize_search_text(candidate)
            if norm and norm not in seen_in_group:
                seen_in_group.add(norm)
                player_norm_owners.setdefault(norm, []).append(
                    (idx, display, candidate, scoped_pids)
                )

    for norm, owners in sorted(player_norm_owners.items()):
        if len(owners) > 1:
            has_unscoped = any(not o[3] for o in owners)
            seen_scoped_pids = set()
            has_overlapping_pid = False
            for o in owners:
                if o[3] & seen_scoped_pids:
                    has_overlapping_pid = True
                    break
                seen_scoped_pids.update(o[3])
            if has_unscoped or has_overlapping_pid:
                group_names = sorted({o[1] for o in owners})
                sample_alias = owners[0][2]
                violations.append(
                    {
                        "entity_type": "player",
                        "code": "player_alias_conflict",
                        "group": group_names[0],
                        "groups": group_names,
                        "alias": sample_alias,
                        "normalized_alias": norm,
                        "message": (
                            f"Normalized player alias conflict for '{norm}' across groups {group_names}"
                        ),
                    }
                )

    return violations


def filter_and_canonicalize_clubs(club_list, config, as_objects=False, *, snapshot_out=None):
    """
    Takes a raw list of club names (strings or dicts):
      1. Translates names to canonical display names using alias map (exact or normalized).
      2. Merges all aliases/variants of a club into a single record per club_id (or canonical club key),
         eliminating unmerged club collision groups such as Inter / Inter Milan / Internazionale.
      3. Removes any club in the hidden set.
      4. If as_objects=True, returns list of dicts:
         {'club_id': ..., 'name': canonical, 'aliases': [...], 'market_value': ...}.
    Returns: cleaned list of strings or objects.
    """
    alias_map = get_club_alias_map(config)
    alias_map_norm = {normalize_search_text(k): v for k, v in alias_map.items() if k}
    club_groups = get_club_alias_groups(config)
    configured_display_names = {
        g.get("display_name", "").strip()
        for g in config.get("clubs", {}).get("groups", [])
        if g.get("display_name", "").strip()
    } | _ETL_CLUB_DISPLAY_NAMES
    hidden_clubs = get_hidden_clubs(config)
    hidden_lower = {h.lower() for h in hidden_clubs}
    hidden_norm = {normalize_search_text(h) for h in hidden_clubs if h}

    result = []
    seen_by_id = {}  # str(club_id) -> index in result
    seen_by_canon = {}  # canonicalize_club_key(name) -> index in result

    def _resolve_display(raw_name):
        if raw_name in alias_map:
            return alias_map[raw_name]
        n = normalize_search_text(raw_name)
        if n in alias_map_norm:
            return alias_map_norm[n]
        if raw_name in _ETL_CLUB_DISPLAY_ALIASES:
            return _ETL_CLUB_DISPLAY_ALIASES[raw_name]
        if n in _ETL_CLUB_DISPLAY_ALIASES_NORM:
            return _ETL_CLUB_DISPLAY_ALIASES_NORM[n]
        return raw_name

    def _merge_club_into(
        idx,
        raw_name,
        canonical,
        incoming_cid,
        incoming_val,
        incoming_aliases,
        incoming_authoritative=False,
    ):
        if not as_objects:
            return
        existing = result[idx]
        old_name = existing["name"]
        old_cid = existing.get("club_id")
        old_val = int(existing.get("market_value") or 0)
        old_authoritative = bool(existing.get("_authoritative_senior_id"))

        # Prefer numeric Transfermarkt club_id over custom:club:*;
        # if both are numeric, prefer an authoritative verified senior ID even when market values match,
        # otherwise prefer the one with higher market_value (senior club over youth/reserve)
        if is_numeric_entity_id(incoming_cid):
            should_override = (
                not is_numeric_entity_id(old_cid)
                or (incoming_authoritative and not old_authoritative)
                or (incoming_authoritative and old_authoritative and incoming_val > old_val)
                or (not old_authoritative and incoming_val > old_val)
            )
            if should_override:
                existing["club_id"] = incoming_cid
                if incoming_authoritative:
                    existing["_authoritative_senior_id"] = True
                seen_by_id[str(incoming_cid)] = idx

        # Update market value to max
        if incoming_val > old_val:
            existing["market_value"] = incoming_val

        # Choose best display name: configured display_name > numeric Transfermarkt club > clean (non-defunct-year) name > higher market_value > accented > cleaner shorter name
        best_name = old_name
        old_is_numeric = is_numeric_entity_id(old_cid)
        incoming_is_numeric = is_numeric_entity_id(incoming_cid)
        old_has_defunct = bool(_CLUB_DEFUNCT_YEAR_RE.search(old_name))
        incoming_has_defunct = bool(_CLUB_DEFUNCT_YEAR_RE.search(canonical))
        if canonical in configured_display_names and old_name not in configured_display_names:
            best_name = canonical
        elif old_name not in configured_display_names:
            if incoming_is_numeric and not old_is_numeric:
                best_name = canonical
            elif old_is_numeric and not incoming_is_numeric:
                best_name = old_name
            elif old_has_defunct and not incoming_has_defunct:
                best_name = canonical
            elif incoming_has_defunct and not old_has_defunct:
                best_name = old_name
            elif incoming_val > old_val:
                best_name = canonical
            elif (
                incoming_val == old_val
                and _has_non_ascii(canonical)
                and not _has_non_ascii(old_name)
            ):
                best_name = canonical
            elif (
                incoming_val == old_val
                and len(canonical) < len(old_name)
                and not _has_non_ascii(old_name)
            ):
                best_name = canonical

        extra_aliases = list(incoming_aliases or [])
        if raw_name and raw_name != best_name:
            extra_aliases.append(raw_name)
        if canonical and canonical != best_name:
            extra_aliases.append(canonical)
        if old_name and old_name != best_name:
            extra_aliases.append(old_name)
        if best_name in club_groups:
            extra_aliases.extend(club_groups[best_name])

        existing["name"] = best_name
        existing["aliases"] = _merge_aliases(
            existing.get("aliases") or [], extra_aliases, best_name
        )

        # Register both keys in lookup tables
        c_key = canonicalize_club_key(best_name)
        if c_key:
            seen_by_canon[c_key] = idx
        if existing.get("club_id") is not None:
            seen_by_id[str(existing["club_id"])] = idx

    collect_snapshot = snapshot_out is not None
    primary_by_name = {} if collect_snapshot else None
    primary_by_canon = {} if collect_snapshot else None
    club_primary_names = set() if collect_snapshot else None

    for item in club_list:
        val = 0
        cid = None
        item_aliases = []
        is_authoritative = False
        raw_ckey = None
        if isinstance(item, dict):
            raw_dict_name = item.get("name")
            cid = normalize_entity_id(
                item.get("club_id") if item.get("club_id") is not None else item.get("id")
            )
            if collect_snapshot and raw_dict_name:
                raw_stripped = raw_dict_name.strip()
                if raw_stripped:
                    club_primary_names.add(raw_stripped)
                v_entry = MappingProxyType(
                    {
                        "name": raw_stripped,
                        "club_id": cid,
                        "aliases": tuple(item.get("aliases") or ()),
                    }
                )
                primary_by_name[raw_stripped] = v_entry
                raw_ckey = canonicalize_club_key(raw_stripped)
                if raw_ckey and raw_ckey not in primary_by_canon:
                    primary_by_canon[raw_ckey] = v_entry
            c = html.unescape((raw_dict_name or item.get("Name") or "").strip()).strip()
            val = int(item.get("market_value") or item.get("MarketValue") or 0)
            item_aliases = [
                html.unescape(str(a)).strip()
                for a in (item.get("aliases") or item.get("Aliases") or [])
                if a and str(a).strip()
            ]
            is_authoritative = bool(item.get("authoritative_senior_id"))
        elif isinstance(item, str):
            raw_stripped = item.strip()
            if collect_snapshot and raw_stripped:
                v_entry = MappingProxyType({"name": raw_stripped, "club_id": None, "aliases": ()})
                primary_by_name[raw_stripped] = v_entry
                raw_ckey = canonicalize_club_key(raw_stripped)
                if raw_ckey and raw_ckey not in primary_by_canon:
                    primary_by_canon[raw_ckey] = v_entry
            c = html.unescape(raw_stripped).strip()
        else:
            continue

        if not c:
            continue

        canonical = _resolve_display(c)
        if canonical.lower() in hidden_lower or normalize_search_text(canonical) in hidden_norm:
            continue

        if raw_ckey is not None and canonical == raw_stripped:
            canon_key = raw_ckey
        else:
            canon_key = canonicalize_club_key(canonical)
        incoming_aliases = list(item_aliases)
        if c != canonical:
            incoming_aliases.append(c)
        if canonical in club_groups:
            incoming_aliases.extend(club_groups[canonical])

        # Match existing record by club_id first, then by canonical club key
        existing_idx = None
        if cid is not None and str(cid) in seen_by_id:
            existing_idx = seen_by_id[str(cid)]
        elif canon_key and canon_key in seen_by_canon:
            existing_idx = seen_by_canon[canon_key]

        if existing_idx is None:
            idx = len(result)
            final_cid = cid if cid is not None else make_custom_club_id(canonical)
            if as_objects:
                merged_aliases = _merge_aliases([], incoming_aliases, canonical)
                entry = {
                    "club_id": final_cid,
                    "name": canonical,
                    "aliases": merged_aliases,
                    "market_value": val,
                }
                if is_authoritative and is_numeric_entity_id(final_cid):
                    entry["_authoritative_senior_id"] = True
                result.append(entry)
            else:
                result.append(canonical)
            seen_by_id[str(final_cid)] = idx
            if canon_key:
                seen_by_canon[canon_key] = idx
        else:
            _merge_club_into(
                existing_idx,
                c,
                canonical,
                cid,
                val,
                incoming_aliases,
                incoming_authoritative=is_authoritative,
            )

    # 5. Guarantee any configured club group is included if not already present
    c_groups_list = config.get("clubs", {}).get("groups", [])
    for g in c_groups_list:
        d_name = g.get("display_name", "").strip()
        if (
            not d_name
            or d_name.lower() in hidden_lower
            or normalize_search_text(d_name) in hidden_norm
        ):
            continue
        canon_key = canonicalize_club_key(d_name)
        g_aliases = [a.strip() for a in g.get("aliases", []) if a and a.strip()]
        g_val = int(g.get("market_value", 0) or 0)
        if canon_key in seen_by_canon:
            _merge_club_into(seen_by_canon[canon_key], d_name, d_name, None, g_val, g_aliases)
        else:
            idx = len(result)
            cid = make_custom_club_id(d_name)
            if as_objects:
                result.append(
                    {
                        "club_id": cid,
                        "name": d_name,
                        "aliases": _merge_aliases([], g_aliases, d_name),
                        "market_value": g_val,
                    }
                )
            else:
                result.append(d_name)
            seen_by_id[str(cid)] = idx
            if canon_key:
                seen_by_canon[canon_key] = idx

    if as_objects:
        by_norm = {} if collect_snapshot else None
        by_canon = {} if collect_snapshot else None
        trailing_paren_all = _PAREN_ALL_SUFFIX_RE if collect_snapshot else None
        trailing_word_all = re.compile(r"\s+all$", re.IGNORECASE) if collect_snapshot else None

        def _norm_cat_str(val):
            s = normalize_search_text(val)
            if s and (s.endswith("all") or s.endswith(")")):
                s = trailing_paren_all.sub("", s)
                s = trailing_word_all.sub("", s)
                return s.strip()
            return s

        for obj in result:
            if isinstance(obj, dict):
                obj.pop("_authoritative_senior_id", None)
                cname = (obj.get("name") or "").strip()
                if obj.get("aliases") and cname and not is_youth_or_reserve_club_name(cname):
                    obj["aliases"] = [
                        a
                        for a in obj["aliases"]
                        if not is_youth_or_reserve_club_name(a)
                        and not is_cross_club_alias_leak(cname, a, obj.get("club_id"))
                    ]
                if collect_snapshot:
                    nm = obj.get("name", "")
                    if nm:
                        n = _norm_cat_str(nm)
                        if n and n not in by_norm:
                            by_norm[n] = obj
                        ck = canonicalize_club_key(nm)
                        if ck and ck not in by_canon:
                            by_canon[ck] = obj
                        for a in obj.get("aliases") or []:
                            na = _norm_cat_str(a)
                            if na and na not in by_norm:
                                by_norm[na] = obj
                            cka = canonicalize_club_key(a)
                            if cka and cka not in by_canon:
                                by_canon[cka] = obj

        if collect_snapshot:
            snapshot_out["verifier_club_indexes"] = MappingProxyType(
                {
                    "primary_clubs_by_name": MappingProxyType(primary_by_name),
                    "primary_clubs_by_canon": MappingProxyType(primary_by_canon),
                    "club_primary_names": frozenset(club_primary_names),
                    "_selectable_club_norms": frozenset(),
                    "_selectable_club_canons": frozenset(),
                }
            )
            snapshot_out["fetch_daily_club_index"] = (
                MappingProxyType(by_norm),
                MappingProxyType(by_canon),
            )
    elif collect_snapshot:
        snapshot_out["verifier_club_indexes"] = MappingProxyType(
            {
                "primary_clubs_by_name": MappingProxyType(primary_by_name),
                "primary_clubs_by_canon": MappingProxyType(primary_by_canon),
                "club_primary_names": frozenset(club_primary_names),
                "_selectable_club_norms": frozenset(),
                "_selectable_club_canons": frozenset(),
            }
        )

    return result


def canonicalize_country(country):
    """Normalizes country spelling variants to a single canonical country name."""
    return normalize_nationality(country)


def _has_non_ascii(text):
    return any(ord(ch) > 127 for ch in (text or ""))


def _merge_aliases(existing_aliases, incoming_aliases, display_name=""):
    merged = []
    seen = set()
    for src in (existing_aliases, incoming_aliases):
        if not src:
            continue
        for alias in src:
            a_clean = html.unescape(str(alias).strip()).strip()
            if not a_clean:
                continue
            a_key = a_clean.lower()
            if a_key not in seen and a_clean != display_name:
                seen.add(a_key)
                merged.append(a_clean)
    return merged


def filter_and_canonicalize_players(player_list, config):
    """
    Takes a raw list of player dicts or player names (strings):
      1. Translates names to canonical display names using player alias map,
         EXCEPT records carrying a canonical player_id are NOT collapsed into
         empty-metadata '(All)' wildcard groups (preserving real Nationality & Position).
      2. Normalizes country spelling variants to canonical country names.
      3. Deduplicates dicts by player_id when present (preserving distinct same-nationality
         homonyms such as Ronaldo and Rodri), falling back to (normalized name, canonical
         nationality) when player_id is absent.
      4. Removes any player in the hidden set.
      5. Attaches 'Aliases' list to each player dict if defined in config.
      6. Guarantees every output dict carries a non-null canonical player_id.
    Returns: cleaned list.
    """
    alias_map = get_player_alias_map(config)
    player_groups = get_player_alias_groups(config)
    player_id_groups = get_player_id_alias_groups(config)
    hidden_players = get_hidden_players(config)
    hidden_lower = {h.lower() for h in hidden_players}

    result = []
    seen_by_id = {}  # str(numeric_player_id) -> index in result
    seen_by_name_nat = {}  # (norm_name, canon_nat_lower, role_bucket) -> index in result (any record)
    seen_custom_by_name_nat = {}  # (norm_name, canon_nat_lower, role_bucket) -> index in result (only non-numeric custom records)
    seen_str = set()
    seen_names = set()
    seen_real_names = set()  # normalized names of real (non-All) player_id records

    for item in player_list:
        if isinstance(item, dict):
            raw_name = (
                item.get("Name") or item.get("name") or item.get("player_name") or ""
            ).strip()
            if not raw_name:
                continue
            pid = normalize_entity_id(
                item.get("player_id") if item.get("player_id") is not None else item.get("id")
            )
            pid_is_num = is_numeric_entity_id(pid)
            mapped_name = alias_map.get(raw_name, raw_name)
            mapped_is_all = bool(_PAREN_ALL_SUFFIX_RE.search(mapped_name))

            # Preserve real player name, Nationality, and Position when record has a player_id
            # instead of collapsing into empty-metadata '(All)' wildcard duplicates.
            if pid is not None and mapped_is_all:
                canonical = raw_name
                is_all_wildcard = False
            else:
                canonical = mapped_name
                is_all_wildcard = mapped_is_all

            if canonical.lower() in hidden_lower or raw_name.lower() in hidden_lower:
                continue

            raw_nat = (item.get("Nationality") or item.get("nationality") or "").strip()
            canon_nat = "" if is_all_wildcard else canonicalize_country(raw_nat)
            raw_pos = (
                ""
                if is_all_wildcard
                else (item.get("Position") or item.get("position") or "").strip()
            )
            role_bucket = (
                "" if is_all_wildcard else ("gk" if raw_pos.lower() == "goalkeeper" else "outfield")
            )
            try:
                val = float(item.get("MarketValue") or item.get("market_value") or 0)
            except (TypeError, ValueError):
                val = 0.0

            norm_name = normalize_search_text(canonical)
            name_nat_key = (norm_name, canon_nat.lower(), role_bucket)

            # Determine merge target:
            # - Numeric Transfermarkt IDs merge on exact numeric ID, OR upgrade an existing custom-ID
            #   duplicate with the same (norm_name, canon_nat, role_bucket), while keeping distinct numeric IDs separate.
            # - Non-numeric / custom IDs merge into any existing record with the same (norm_name, canon_nat, role_bucket).
            target_idx = None
            if pid_is_num:
                if str(pid) in seen_by_id:
                    target_idx = seen_by_id[str(pid)]
                elif name_nat_key in seen_custom_by_name_nat:
                    target_idx = seen_custom_by_name_nat[name_nat_key]
            else:
                if name_nat_key in seen_by_name_nat:
                    target_idx = seen_by_name_nat[name_nat_key]

            incoming_aliases = list(item.get("Aliases") or item.get("aliases") or [])
            if not (pid is not None and mapped_is_all):
                if canonical in player_groups:
                    incoming_aliases.extend(player_groups[canonical])
                if pid is not None and str(pid) in player_id_groups:
                    incoming_aliases.extend(player_id_groups[str(pid)])

            if target_idx is None:
                c_item = dict(item)
                if "Name" in c_item:
                    c_item["Name"] = canonical
                elif "name" in c_item:
                    c_item["name"] = canonical
                elif "player_name" in c_item:
                    c_item["player_name"] = canonical

                if is_all_wildcard:
                    if "Nationality" in c_item:
                        c_item["Nationality"] = ""
                    if "nationality" in c_item:
                        c_item["nationality"] = ""
                    if "Position" in c_item:
                        c_item["Position"] = ""
                    if "position" in c_item:
                        c_item["position"] = ""
                else:
                    if "Nationality" in c_item or canon_nat:
                        c_item["Nationality"] = canon_nat
                    if "nationality" in c_item:
                        c_item["nationality"] = canon_nat

                assigned_pid = (
                    pid if pid is not None else make_custom_player_id(canonical, canon_nat, raw_pos)
                )
                c_item["player_id"] = assigned_pid

                merged_aliases = _merge_aliases([], incoming_aliases, canonical)
                if merged_aliases:
                    c_item["Aliases"] = merged_aliases

                idx = len(result)
                if pid_is_num:
                    seen_by_id[str(pid)] = idx
                else:
                    seen_custom_by_name_nat[name_nat_key] = idx
                if name_nat_key not in seen_by_name_nat:
                    seen_by_name_nat[name_nat_key] = idx
                seen_names.add(norm_name)
                if not is_all_wildcard and pid is not None:
                    seen_real_names.add(norm_name)
                result.append(c_item)
            else:
                existing = result[target_idx]
                existing_pid_is_num = is_numeric_entity_id(existing.get("player_id"))
                try:
                    existing_val = float(
                        existing.get("MarketValue") or existing.get("market_value") or 0
                    )
                except (TypeError, ValueError):
                    existing_val = 0.0

                existing_name = (
                    existing.get("Name")
                    or existing.get("name")
                    or existing.get("player_name")
                    or ""
                ).strip()
                existing_pos = (existing.get("Position") or existing.get("position") or "").strip()

                # Upgrade custom player_id to authoritative numeric Transfermarkt player_id
                if pid_is_num and not existing_pid_is_num:
                    existing["player_id"] = pid
                    seen_by_id[str(pid)] = target_idx
                    seen_custom_by_name_nat.pop(name_nat_key, None)
                    seen_by_name_nat[name_nat_key] = target_idx
                    if not is_all_wildcard:
                        seen_real_names.add(norm_name)
                    # Prefer authoritative Transfermarkt record's Position if valid
                    if raw_pos and raw_pos.lower() != "player":
                        if "Position" in existing or "Position" in item:
                            existing["Position"] = raw_pos
                        elif "position" in existing:
                            existing["position"] = raw_pos

                # Keep highest MarketValue and its primary position (preferring numeric record's position when present)
                if val > existing_val:
                    if "MarketValue" in existing or "MarketValue" in item:
                        existing["MarketValue"] = item.get(
                            "MarketValue", item.get("market_value", val)
                        )
                    elif "market_value" in existing:
                        existing["market_value"] = item.get("market_value", val)
                    if (
                        (pid_is_num or not existing_pid_is_num)
                        and raw_pos
                        and raw_pos.lower() != "player"
                    ):
                        if "Position" in existing or "Position" in item:
                            existing["Position"] = raw_pos
                        elif "position" in existing:
                            existing["position"] = raw_pos
                elif (
                    (not existing_pos or existing_pos.lower() == "player")
                    and raw_pos
                    and raw_pos.lower() != "player"
                ):
                    if "Position" in existing or "Position" in item:
                        existing["Position"] = raw_pos
                    elif "position" in existing:
                        existing["position"] = raw_pos

                # Preserve accented display names over pure ASCII
                best_name = existing_name
                if _has_non_ascii(canonical) and not _has_non_ascii(existing_name):
                    best_name = canonical
                    if "Name" in existing:
                        existing["Name"] = best_name
                    elif "name" in existing:
                        existing["name"] = best_name
                    elif "player_name" in existing:
                        existing["player_name"] = best_name

                # Preserve optional Disambiguator if incoming has one and existing does not
                if item.get("Disambiguator") and not existing.get("Disambiguator"):
                    existing["Disambiguator"] = item["Disambiguator"]

                # Merge Aliases
                merged_aliases = _merge_aliases(
                    existing.get("Aliases") or existing.get("aliases") or [],
                    incoming_aliases,
                    best_name,
                )
                if merged_aliases:
                    existing["Aliases"] = merged_aliases
        elif isinstance(item, str):
            c = item.strip()
            if not c:
                continue
            canonical = alias_map.get(c, c)
            if canonical.lower() in hidden_lower:
                continue
            c_norm = normalize_search_text(canonical)
            if c_norm not in seen_str:
                seen_str.add(c_norm)
                seen_names.add(c_norm)
                result.append(canonical)
        else:
            result.append(item)

    # 6. Guarantee any configured non-wildcard player group is included if not already present;
    #    skip empty-metadata '(All)' wildcard groups when real player_id records already exist.
    p_groups_list = config.get("players", {}).get("groups", [])
    for g in p_groups_list:
        d_name = g.get("display_name", "").strip()
        if not d_name or d_name.lower() in hidden_lower:
            continue
        is_all_group = bool(re.search(r"\(\s*all\s*\)$", d_name, re.IGNORECASE))
        base_name = re.sub(r"\s*\(\s*all\s*\)$", "", d_name, flags=re.IGNORECASE).strip()
        d_norm = normalize_search_text(base_name if is_all_group else d_name)
        if is_all_group and d_norm in seen_real_names:
            continue
        if d_norm not in seen_names:
            seen_names.add(d_norm)
            result.append(
                {
                    "player_id": make_custom_player_id(d_name),
                    "Name": d_name,
                    "Nationality": "",
                    "Position": "",
                    "MarketValue": 0,
                    "Aliases": g.get("aliases", []),
                }
            )

    return result


def separate_alias(
    entity_type,
    group_display_name,
    alias_to_separate,
    new_display_name=None,
    config=None,
    root_dir=None,
):
    """
    Separates an alias out of an existing group into its own standalone group.
    """
    is_custom_config = config is not None
    if config is None:
        import copy

        config = copy.deepcopy(load_aliases_config(root_dir))

    target_key = "players" if entity_type == "players" else "clubs"
    groups = config.get(target_key, {}).get("groups", [])

    found_group = None
    for g in groups:
        if g.get("display_name", "").strip().lower() == group_display_name.strip().lower():
            found_group = g
            break

    if not found_group:
        return False, f"Group '{group_display_name}' not found in {target_key}.", config

    # Remove alias from existing group (fail if alias is not present)
    original_aliases = found_group.get("aliases", [])
    target_alias_lower = alias_to_separate.strip().lower()
    new_aliases = [
        a
        for a in original_aliases
        if not isinstance(a, str) or a.strip().lower() != target_alias_lower
    ]
    if len(new_aliases) == len(original_aliases):
        return (
            False,
            f"Alias '{alias_to_separate}' not found in group '{group_display_name}'.",
            config,
        )
    found_group["aliases"] = new_aliases

    # Create new independent group for the separated alias
    sep_display = (new_display_name or alias_to_separate).strip()
    if sep_display:
        # Check if group already exists
        exists = any(
            g.get("display_name", "").strip().lower() == sep_display.lower() for g in groups
        )
        if not exists:
            groups.append({"display_name": sep_display, "aliases": [], "hidden": False})

    if not is_custom_config:
        save_aliases_config(config, root_dir)
    return (
        True,
        f"Separated '{alias_to_separate}' from '{group_display_name}' into its own group '{sep_display}'.",
        config,
    )


# Backwards compatibility alias
filter_hidden_players = filter_and_canonicalize_players


KNOWN_CANONICAL_CLUBS = {
    "olymp lyon": "Lyon",
    "ol lyon": "Lyon",
    "olympique lyon": "Lyon",
    "olympique lyonnais": "Lyon",
    "fenerbahce": "Fenerbahçe",
    "fenerbahce sk": "Fenerbahçe",
    "fc schalke 04": "Schalke",
    "schalke 04": "Schalke",
    "schalke": "Schalke",
    "e frankfurt": "Eintracht Frankfurt",
    "frankfurt": "Eintracht Frankfurt",
    "eintracht frankfurt": "Eintracht Frankfurt",
    "krc genk": "KRC Genk",
    "genk": "KRC Genk",
    "sporting lisbon": "Sporting CP",
    "barca": "Barcelona",
    "fc barcelona": "Barcelona",
    "inter milan": "Inter",
    "internazionale": "Inter",
    "fc internazionale milano": "Inter",
    "as roma": "Roma",
    "associazione sportiva roma": "Roma",
    "brugge kv": "Club Brugge",
    "club brugge kv": "Club Brugge",
    "psg": "Paris Saint-Germain",
    "paris sg": "Paris Saint-Germain",
    "paris fc": "Paris FC",
    "atletico de madrid": "Atletico Madrid",
    "atletico madrid": "Atletico Madrid",
    "sheff utd": "Sheffield United",
    "sheffield utd": "Sheffield United",
    "sheffield united": "Sheffield United",
    "forest": "Nottingham Forest",
    "nott m forest": "Nottingham Forest",
    "nottingham forest": "Nottingham Forest",
    "eto": "ETO Győr",
    "eto gyor": "ETO Győr",
    "salzburg": "Salzburg",
    "rb salzburg": "Salzburg",
    "red bull salzburg": "Salzburg",
    "r sociedad": "Real Sociedad",
    "r. sociedad": "Real Sociedad",
    "milan": "AC Milan",
    "ac milan": "AC Milan",
    "rm": "Real Madrid",
    "athletic club": "Athletic Club",
    "athletic bilbao": "Athletic Club",
    "club brugge": "Club Brugge",
    "toronto fc": "Toronto FC",
    "atletico pr": "Athletico-PR",
    "athletico pr": "Athletico-PR",
    "atletico paranaense": "Athletico-PR",
    "athletico paranaense": "Athletico-PR",
    "tj quanjian": "Tianjin Tianhai",
    "tj tianhai": "Tianjin Tianhai",
    "tianjin quanjian": "Tianjin Tianhai",
    "tianjin tianhai": "Tianjin Tianhai",
    "willem ii": "Willem II",
    "vfb stuttgart": "Stuttgart",
    "stuttgart": "Stuttgart",
    "1 fsv mainz 05": "Mainz 05",
    "mainz 05": "Mainz 05",
}


DUMMY_STATUS_CLUBS = {
    "without club",
    "without",
    "without team",
    "retired",
    "career break",
    "unknown",
    "end of career",
    "ban",
    "suspended",
    "unknown club",
    "unattached",
    "none",
}

NON_CLUB_STATUS_NAMES = DUMMY_STATUS_CLUBS | {
    "free agent",
    "death",
    "disqualified",
    "draft",
    "special olympics",
}

CLUB_YOUTH_PATTERNS = YOUTH_OR_RESERVE_CLUB_RE

CLUB_DISAMBIGUATION_MAP = {
    # Liverpool (Uruguay)
    "Liverpool FC Montevideo": "Liverpool Montevideo",
    "Liverpool Montevideo": "Liverpool Montevideo",
    "Liverpool (Montevideo)": "Liverpool Montevideo",
    "Liverpool M.": "Liverpool Montevideo",
    "Liverpool FC (URU)": "Liverpool Montevideo",
    "Liverpool FC (Montevideo)": "Liverpool Montevideo",
    "Liverpool Fútbol Club": "Liverpool Montevideo",
    "Liverpool Futbol Club": "Liverpool Montevideo",
    # Barcelona (Ecuador)
    "Barcelona SC": "Barcelona Guayaquil",
    "Barcelona SC Guayaquil": "Barcelona Guayaquil",
    "Barcelona Sporting Club": "Barcelona Guayaquil",
    "Barcelona Guayaquil": "Barcelona Guayaquil",
    "Barcelona de Guayaquil": "Barcelona Guayaquil",
    # Everton (Chile / Other)
    "Everton de Viña del Mar": "Everton de Viña",
    "Everton (Chile)": "Everton de Viña",
    "Everton Viña del Mar": "Everton de Viña",
    "Everton Moldes": "Everton Moldes",
    "CD Everton": "Everton de Viña",
    # Arsenal (Argentina)
    "Arsenal de Sarandí": "Arsenal de Sarandí",
    "Arsenal Sarandí": "Arsenal de Sarandí",
    "Arsenal Sarandi": "Arsenal de Sarandí",
    "Arsenal FC (Sarandí)": "Arsenal de Sarandí",
    "Arsenal Fútbol Club": "Arsenal de Sarandí",
    "Arsenal Futbol Club": "Arsenal de Sarandí",
    # Newcastle Jets (Australia)
    "Newcastle United Jets": "Newcastle Jets",
    "Newcastle Jets": "Newcastle Jets",
    "Newcastle Jets FC": "Newcastle Jets",
    # Athletic Club (Brazil - MG)
    "Athletic Club (MG)": "Athletic-MG",
    "Athletic Club MG": "Athletic-MG",
    "Athletic-MG": "Athletic-MG",
    # Sporting clubs
    "Sporting Cristal": "Sporting Cristal",
    "Sporting Gijón": "Sporting Gijón",
    "Real Sporting de Gijón": "Sporting Gijón",
    "Sporting de Gijón": "Sporting Gijón",
    "Sporting Kansas City": "Sporting Kansas City",
    # Juventus homonyms
    "Juventus-SP": "Juventus-SP",
    "Juventus de São Paulo": "Juventus-SP",
    "Juve Pergamino": "Juve Pergamino",
    "Juve Stabia": "Juve Stabia",
    # Valencia homonyms
    "Gran Valencia": "Gran Valencia",
    "FCM Valencia": "FCM Valencia",
    "IDA Valencia": "IDA Valencia",
    # Real Madriz (Nicaragua)
    "Real Madriz": "Real Madriz",
    "Real Madriz FC": "Real Madriz",
    # Inter homonyms
    "Inter de Limeira": "Inter de Limeira",
    "Inter de Santa Maria": "Inter de Santa Maria",
    "Internacional": "Internacional",
    "SC Internacional": "Internacional",
    "Internacional de Porto Alegre": "Internacional",
    "Inter Miami": "Inter Miami",
    "Inter Miami CF": "Inter Miami",
    "Club Internacional de Fútbol Miami": "Inter Miami",
    "Miami FC": "Miami FC",
    "Miami Fusion": "Miami Fusion",
    # Al-Ahli homonyms (Saudi vs UAE vs Qatar vs Egypt vs Libya vs Jordan)
    "Al-Ahli Saudi": "Al-Ahli Saudi",
    "Al-Ahli Saudi FC": "Al-Ahli Saudi",
    "Al-Ahli Saudi Football Club": "Al-Ahli Saudi",
    "Al-Ahli (UAE)": "Al-Ahli (UAE)",
    "Al-Ahli Dubai": "Al-Ahli (UAE)",
    "Al-Ahli Doha": "Al-Ahli Doha",
    "Al-Ahli SC (Doha)": "Al-Ahli Doha",
    "Al-Ahli Cairo": "Al-Ahli Cairo",
    "Al-Ahly Cairo": "Al-Ahli Cairo",
    "Al Ahly Cairo": "Al-Ahli Cairo",
    "Al-Ahli Tripoli": "Al-Ahli Tripoli",
    "Al-Ahli Benghazi": "Al-Ahli Benghazi",
    "Al-Ahli Amman": "Al-Ahli Amman",
    "Al-Ahli Manama": "Al-Ahli Manama",
    "Al-Ahli Khartoum": "Al-Ahli Khartoum",
    # Al-Ittihad homonyms (Saudi vs Egypt vs Libya vs Qatar)
    "Al-Ittihad Jeddah": "Al-Ittihad",
    "Al-Ittihad Club (Jeddah)": "Al-Ittihad",
    "Al-Ittihad Football Club": "Al-Ittihad",
    "Al-Ittihad Alexandria": "Al-Ittihad Alexandria",
    "Ittihad Alex": "Al-Ittihad Alexandria",
    "Al-Ittihad Tripoli": "Al-Ittihad Tripoli",
    "Al-Gharafa": "Al-Gharafa",
    "Al-Gharafa SC": "Al-Gharafa",
    # Nacional homonyms
    "Atlético Nacional": "Atl. Nacional",
    "Nacional da Madeira": "CD Nacional",
    "CD Nacional": "CD Nacional",
    "Club Nacional de Football": "Nacional",
    # Torque (Uruguay)
    "Montevideo City Torque": "Montevideo City Torque",
    "Club Atlético Torque": "Montevideo City Torque",
    # River Plate (Uruguay / Paraguay) & other Montevideo homonyms
    "River Plate Montevideo": "River Plate Montevideo",
    "CA River Plate Montevideo": "River Plate Montevideo",
    "Club Atlético River Plate Montevideo": "River Plate Montevideo",
    "River Plate (Montevideo)": "River Plate Montevideo",
    "River Plate Asunción": "River Plate Asunción",
    "Montevideo Wanderers": "Montevideo Wanderers",
    "Montevideo Wanderers FC": "Montevideo Wanderers",
    "Racing de Montevideo": "Racing de Montevideo",
    "Racing Club de Montevideo": "Racing de Montevideo",
    # National-name SC clubs (preserve SC so strip_club_affixes never collapses them to country tokens)
    "Kuwait SC": "Kuwait SC",
    "Qatar SC": "Qatar SC",
    # Affix-collision guards (never collapse distinct clubs into bigger homonyms or city tokens)
    "Paris FC": "Paris FC",
    "Paris FC.": "Paris FC",
    "Willem II": "Willem II",
    "Atlético CP": "Atlético CP",
    "Atletico CP": "Atlético CP",
    "Atlético Clube de Portugal": "Atlético CP",
    "Atletico Clube de Portugal": "Atlético CP",
    "FSV Frankfurt": "FSV Frankfurt",
    "1. FSV Frankfurt": "FSV Frankfurt",
    "1.FSV Frankfurt": "FSV Frankfurt",
    "FSV Frankfurt 1899": "FSV Frankfurt",
}

CLUB_PREFIX_RE = re.compile(
    r"^(1\.\s*FC|1\.\s*FSV|1\.\s*|FC|CF|AC|AS|SS|SV|SC|SD|CD|UD|RC|RCD|FK|SK|BK|IF|IFK|OGC|US|USM|GC|AFC|SAD|CA|CE|CS|CP|VfB|VfL|TSG|BSC|FSV|SSV|SpVgg|Club)\s+",
    re.I,
)
CLUB_SUFFIX_RE = re.compile(
    r"\s+(Football Club|Association Football Club|Club de Fútbol|Club de Futbol|Fútbol Club|Futbol Club|Soccer Club|Sports Club|Sport Club|Athletic Club|Club|FC|CF|SC|CSC|S\.A\.D\.|R\.C\.D\.|C\.D\.|F\.C\.|C\.F\.|AF|FK|SK|BK|SV|EV|e\.V\.|eV|AC|SD|UD|RC|SAD)\b",
    re.I,
)


def build_normalized_club_alias_map(alias_map):
    """Builds a lookup map from normalize_search_text(k) -> v, preserving first-key-wins precedence."""
    normalized = {}
    if not alias_map:
        return normalized
    for k, v in alias_map.items():
        normalized.setdefault(normalize_search_text(k), v)
    return normalized


try:
    from scripts.transfermarkt_club_aliases import (
        PLAYER_CHAIN_EXTRA_CLUB_ALIASES,
        TRANSFER_DATASET_EXTRA_CLUB_ALIASES,
        TRANSFERMARKT_COMMON_CLUB_ALIASES,
        normalize_al_prefix,
        strip_club_affixes,
    )
except ImportError:
    from transfermarkt_club_aliases import (
        PLAYER_CHAIN_EXTRA_CLUB_ALIASES,
        TRANSFER_DATASET_EXTRA_CLUB_ALIASES,
        TRANSFERMARKT_COMMON_CLUB_ALIASES,
        normalize_al_prefix,
        strip_club_affixes,
    )


# Python-only ETL display-name canonicalization for split-identity clubs, legal names,
# and word-order swaps (kept out of data/aliases_config.json to avoid bloating client JS/SW bundles).
_ETL_CLUB_DISPLAY_ALIASES = {
    "1899 Hoffenheim": "Hoffenheim",
    "1926 Polatli": "Polatli 1926",
    "1928 Buca": "Buca 1928",
    "1928 Bucaspor": "Bucaspor 1928",
    "A. Salzburg": "A. Salzburg",
    "AE Kifisias": "AE Kifisias",
    "AE Larisa": "AE Larisa",
    "AEK": "AEK Athens",
    "Amèrica": "Amèrica",
    "América": "Amèrica",
    "Ankara BB": "Ankara BB",
    "Anzhi": "Anzhi",
    "Anzhi Makhachkala": "Anzhi",
    "Asociația Fotbal UTA Arad": "UTA Arad",
    "Associação Chapecoense de Futebol": "Chapecoense",
    "Athlitiki Enosi Kifisias": "AE Kifisias",
    "Athlitiki Enosi Konstantinoupoleos": "AEK Athens",
    "Athlitiki Enosi Larisas": "AE Larisa",
    "Atlético Boca Juniors": "Boca Juniors",
    "Atlético Junior": "Junior",
    "BB Ankara": "Ankara BB",
    "BB Erzurum": "Erzurum BB",
    "Bahia": "EC Bahia",
    "Bangu": "Bangu-RJ",
    "Bangu-RJ": "Bangu-RJ",
    "Baník Ostrava a.s": "Banik Ostrava",
    "Batman Belediye": "Batman Belediye",
    "Belediye Batman": "Batman Belediye",
    "Belediye Bingöl": "Bingöl Belediye",
    "Besiktas": "Besiktas",
    "Beşiktaş": "Besiktas",
    "Beşiktaş Jimnastik Kulübü": "Besiktas",
    "Bingöl Belediye": "Bingöl Belediye",
    "Bld Derince": "Derince Bld",
    "Boca Juniors": "Boca Juniors",
    "Bohemians 1905": "Bohemians 1905",
    "Bohemians Praha": "Bohemians 1905",
    "Bohemians Praha 1905 a.s": "Bohemians 1905",
    "Borussia Mönchengladbach": "Borussia Mönchengladbach",
    "Borussia Verein für Leibesübungen 1900 Mönchengladbach": "Borussia Mönchengladbach",
    "Botafogo": "Botafogo",
    "Brasov-SR": "SR Brasov",
    "Brugge Koninklijke Voetbalvereniging": "Club Brugge",
    "Bröndby": "Bröndby",
    "Brøndby": "Bröndby",
    "Buca 1928": "Buca 1928",
    "Bucaspor 1928": "Bucaspor 1928",
    "CR Flamengo": "Flamengo",
    "CSKA Sofia": "CSKA-Sofia",
    "CSKA-Sofia": "CSKA-Sofia",
    "Cercle Brugge": "Cercle Brugge",
    "Cercle Brugge Koninklijke Sportvereniging": "Cercle Brugge",
    "Chapecoense": "Chapecoense",
    "Chivas": "Chivas",
    "Ciudad Nueva": "Ciudad Nueva",
    "Clube de Regatas do Flamengo": "Flamengo",
    "Crvena zvezda": "Red Star",
    "Deportivo Guadalajara": "Chivas",
    "Deportivo Guadalajara S. A. de C. V": "Chivas",
    "Derince Bld": "Derince Bld",
    "Dijon": "Dijon",
    "Dijon FCO": "Dijon",
    "EC Bahia": "EC Bahia",
    "El Jaish": "El-Jaish",
    "El-Jaish": "El-Jaish",
    "Erzurum BB": "Erzurum BB",
    "Esporte Clube Bahia": "EC Bahia",
    "Estoril": "Estoril",
    "Estoril Praia": "Estoril",
    "FCSB": "FCSB",
    "FV Saarbrücken": "Saarbrücken",
    "Flamengo": "Flamengo",
    "Football Club Lausanne-Sport": "Lausanne-Sport",
    "Fotbal FCSB SA": "FCSB",
    "Fudbalski klub Crvena zvezda Beograd": "Red Star",
    "GD Estoril Praia": "Estoril",
    "Gençlerbirliği Spor Kulübü": "Genclerbirligi",
    "Grande Rio": "Rio Grande",
    "Grupo Desportivo Estoril Praia": "Estoril",
    "Hanoi T&T": "Hanoi T&T",
    "JS Saint-Pierroise": "Saint-Pierroise",
    "KRC Mechelen": "KRC Mechelen",
    "KV Mechelen": "KV Mechelen",
    "Kifisia": "AE Kifisias",
    "Köge": "Köge",
    "Køge": "Köge",
    "Lausanne": "Lausanne-Sport",
    "Lausanne-Sport": "Lausanne-Sport",
    "Legia Warsaw": "Legia Warszawa",
    "Legia Warszawa": "Legia Warszawa",
    "Legia Warszawa Spółka Akcyjna": "Legia Warszawa",
    "M. St. Martin": "St. Martin/M",
    "MTsOP-Metallurg": "Metallurg-MTsOP",
    "MYPA": "MYPA",
    "Mechelen": "KV Mechelen",
    "Metalist Kharkiv": "Metalist Kharkiv",
    "Metalist Kharkiv (- 2016)": "Metalist Kharkiv",
    "Metallurg-MTsOP": "Metallurg-MTsOP",
    "Montpellier": "Montpellier HSC",
    "Montpellier HSC": "Montpellier HSC",
    "MyPa": "MYPA",
    "Mönchengladbach": "Borussia Mönchengladbach",
    "NK Slavonac": "NK Slavonac",
    "Nordsjaelland": "Nordsjaelland",
    "Nordsjælland": "Nordsjaelland",
    "Novi Grad S": "Novi Grad S",
    "Nueva Ciudad": "Ciudad Nueva",
    "PAOK": "PAOK",
    "PAOK Salonika": "PAOK",
    "PAOK Saloniki": "PAOK",
    "Palmeiras": "Palmeiras",
    "Panathinaikos": "Panathinaikos",
    "Panathinaikos Athlitikos Omilos": "Panathinaikos",
    "Panthessalonikios Athlitikos Omilos Konstantinoupoliton": "PAOK",
    "Polatli 1926": "Polatli 1926",
    "Pumas": "UNAM Pumas",
    "Pumas UNAM": "UNAM Pumas",
    "Red Star": "Red Star",
    "Red Star Belgrade": "Red Star",
    "Rio Grande": "Rio Grande",
    "Ruch Chorzow": "Ruch Chorzow",
    "Ruch Chorzów": "Ruch Chorzow",
    "S. A. F. Botafogo": "Botafogo",
    "S. Novi Grad": "Novi Grad S",
    "SR Brasov": "SR Brasov",
    "Saint-Pierroise": "Saint-Pierroise",
    "Salzburg A": "A. Salzburg",
    "Slavonac NK": "NK Slavonac",
    "Sociedade Esportiva Palmeiras": "Palmeiras",
    "Sport Lausanne": "Lausanne-Sport",
    "St. Martin/M": "St. Martin/M",
    "Steaua": "FCSB",
    "Steaua Bucharest": "FCSB",
    "Steaua București": "FCSB",
    "Sunderland": "Sunderland AFC",
    "Sunderland AFC": "Sunderland AFC",
    "T&T Hanoi": "Hanoi T&T",
    "Tecos UAG": "Tecos UAG",
    "UAG Tecos": "Tecos UAG",
    "UNAM": "UNAM Pumas",
    "UNAM Pumas": "UNAM Pumas",
    "UTA Arad": "UTA Arad",
    "Vasco Da Gama": "Vasco Da Gama",
    "Vasco da Gama": "Vasco Da Gama",
    "Widzew Lodz": "Widzew Lodz",
    "Widzew Łódź": "Widzew Lodz",
    "Wigan": "Wigan",
    "Wigan Athletic": "Wigan",
    "Yellow-Red Koninklijke Voetbalclub Mechelen": "KV Mechelen",
    "Zaglebie Lubin": "Zaglebie Lubin",
    "Zagłębie Lubin": "Zaglebie Lubin",
}
_ETL_CLUB_DISPLAY_ALIASES_NORM = build_normalized_club_alias_map(_ETL_CLUB_DISPLAY_ALIASES)
_ETL_CLUB_DISPLAY_NAMES = set(_ETL_CLUB_DISPLAY_ALIASES.values())

_UNIFIED_DEFAULT_CLUB_ALIASES = {
    **TRANSFERMARKT_COMMON_CLUB_ALIASES,
    **PLAYER_CHAIN_EXTRA_CLUB_ALIASES,
    **TRANSFER_DATASET_EXTRA_CLUB_ALIASES,
    **_ETL_CLUB_DISPLAY_ALIASES,
}
_UNIFIED_DEFAULT_CLUB_ALIASES_NORM = build_normalized_club_alias_map(_UNIFIED_DEFAULT_CLUB_ALIASES)
for _k_known, _v_known in KNOWN_CANONICAL_CLUBS.items():
    _UNIFIED_DEFAULT_CLUB_ALIASES_NORM.setdefault(_k_known, _v_known)

_DEFAULT_CONFIG_CLUB_ALIAS_CACHE = {
    "cfg_id": None,
    "alias_map": {},
    "norm_alias_map": {},
}


def _get_default_config_club_alias_maps():
    """Return cached (alias_map, norm_alias_map) built from data/aliases_config.json."""
    cfg = load_aliases_config()
    cfg_id = id(cfg)
    if _DEFAULT_CONFIG_CLUB_ALIAS_CACHE["cfg_id"] != cfg_id:
        alias_map = get_club_alias_map(cfg)
        norm_alias_map = build_normalized_club_alias_map(alias_map)
        _DEFAULT_CONFIG_CLUB_ALIAS_CACHE["cfg_id"] = cfg_id
        _DEFAULT_CONFIG_CLUB_ALIAS_CACHE["alias_map"] = alias_map
        _DEFAULT_CONFIG_CLUB_ALIAS_CACHE["norm_alias_map"] = norm_alias_map
    return (
        _DEFAULT_CONFIG_CLUB_ALIAS_CACHE["alias_map"],
        _DEFAULT_CONFIG_CLUB_ALIAS_CACHE["norm_alias_map"],
    )


def _match_disambiguated_club(val):
    """Return canonical club name if *val* matches an explicit disambiguation guard, else None."""
    if val in CLUB_DISAMBIGUATION_MAP:
        return CLUB_DISAMBIGUATION_MAP[val]
    val_lower = val.lower()
    if val_lower in ("paris fc", "paris fc."):
        return "Paris FC"
    if val_lower == "willem ii":
        return "Willem II"
    if (
        ("liverpool" in val_lower and "montevideo" in val_lower)
        or "liverpool futbol club" in val_lower
        or "liverpool fútbol club" in val_lower
        or "liverpool fc (uru)" in val_lower
    ):
        return "Liverpool Montevideo"
    if (
        "guayaquil" in val_lower
        or "barcelona sc" in val_lower
        or "barcelona sporting club" in val_lower
    ):
        return "Barcelona Guayaquil"
    if (
        "sarandi" in val_lower
        or "sarandí" in val_lower
        or "arsenal futbol club" in val_lower
        or "arsenal fútbol club" in val_lower
    ):
        return "Arsenal de Sarandí"
    if "viña del mar" in val_lower or "vina del mar" in val_lower or "cd everton" in val_lower:
        return "Everton de Viña"
    if "newcastle jets" in val_lower or "newcastle united jets" in val_lower:
        return "Newcastle Jets"
    if "athletic club (mg)" in val_lower or "athletic club mg" in val_lower:
        return "Athletic-MG"
    if "sporting cristal" in val_lower:
        return "Sporting Cristal"
    if (
        "sporting gijon" in val_lower
        or "sporting gijón" in val_lower
        or "sporting de gijon" in val_lower
        or "sporting de gijón" in val_lower
    ):
        return "Sporting Gijón"
    if "sporting kansas" in val_lower:
        return "Sporting Kansas City"
    if "juventus-sp" in val_lower or "juve pergamino" in val_lower or "juve stabia" in val_lower:
        return (
            "Juventus-SP"
            if "juventus-sp" in val_lower
            else ("Juve Pergamino" if "pergamino" in val_lower else "Juve Stabia")
        )
    if (
        val_lower in ("atlético cp", "atletico cp")
        or "atlético clube de portugal" in val_lower
        or "atletico clube de portugal" in val_lower
    ):
        return "Atlético CP"
    if "fsv frankfurt" in val_lower:
        return "FSV Frankfurt"
    return None


def _lookup_alias_pair(name, exact_map, norm_map):
    """Resolve *name* via exact lookup first, then normalized lookup."""
    if not name:
        return None
    if exact_map and name in exact_map:
        return exact_map[name]
    if norm_map:
        norm = normalize_search_text(name)
        if norm and norm in norm_map:
            return norm_map[norm]
    return None


def canonicalize_club_name(
    c,
    *,
    alias_map=None,
    normalized_alias_map=None,
    filter_youth=False,
    filter_non_clubs=True,
    use_config_aliases=True,
):
    """Authoritative club canonicalizer backed by data/aliases_config.json and shared disambiguation guards.

    All builder and verifier club canonicalizers delegate here so club names stay consistent
    across every Playmaker game mode.
    """
    if not c or not isinstance(c, str):
        return ""
    c_clean = html.unescape(c).strip().strip(".").strip('"').strip("'")
    if not c_clean:
        return ""
    c_lower = c_clean.lower()
    if filter_non_clubs and c_lower in NON_CLUB_STATUS_NAMES:
        return ""
    if filter_youth and is_youth_or_reserve_club_name(c_clean):
        return ""

    # Caller-provided explicit alias_map overrides (exact then normalized)
    if alias_map is not None:
        if normalized_alias_map is None:
            normalized_alias_map = build_normalized_club_alias_map(alias_map)
        custom_hit = _lookup_alias_pair(c_clean, alias_map, normalized_alias_map)
        if custom_hit:
            return custom_hit

    # Explicit disambiguation & affix-collision guards (including 'Paris FC', 'Willem II', etc.)
    disamb = _match_disambiguated_club(c_clean)
    if disamb:
        return disamb

    cfg_map = None
    cfg_norm_map = None
    if use_config_aliases:
        cfg_map, cfg_norm_map = _get_default_config_club_alias_maps()
        cfg_hit = _lookup_alias_pair(c_clean, cfg_map, cfg_norm_map)
        if cfg_hit:
            return cfg_hit

    default_hit = _lookup_alias_pair(
        c_clean, _UNIFIED_DEFAULT_CLUB_ALIASES, _UNIFIED_DEFAULT_CLUB_ALIASES_NORM
    )
    if default_hit:
        if cfg_map is not None:
            cfg_resolved = _lookup_alias_pair(default_hit, cfg_map, cfg_norm_map)
            if cfg_resolved:
                return cfg_resolved
        return default_hit

    # Strip club prefixes & suffixes (e.g. LOSC Lille -> Lille, UD Almería -> Almería)
    stripped = strip_club_affixes(c_clean)
    if filter_non_clubs and (not stripped or stripped.lower() in NON_CLUB_STATUS_NAMES):
        return ""
    if filter_youth and stripped and len(stripped) >= 2 and is_youth_or_reserve_club_name(stripped):
        return ""

    if stripped and len(stripped) >= 2:
        disamb_stripped = _match_disambiguated_club(stripped)
        if disamb_stripped:
            return disamb_stripped

        if alias_map is not None:
            custom_stripped = _lookup_alias_pair(stripped, alias_map, normalized_alias_map)
            if custom_stripped:
                return custom_stripped

        if cfg_map is not None:
            cfg_stripped = _lookup_alias_pair(stripped, cfg_map, cfg_norm_map)
            if cfg_stripped:
                return cfg_stripped

        default_stripped = _lookup_alias_pair(
            stripped, _UNIFIED_DEFAULT_CLUB_ALIASES, _UNIFIED_DEFAULT_CLUB_ALIASES_NORM
        )
        if default_stripped:
            if cfg_map is not None:
                cfg_resolved = _lookup_alias_pair(default_stripped, cfg_map, cfg_norm_map)
                if cfg_resolved:
                    return cfg_resolved
            return default_stripped

        stripped = normalize_al_prefix(stripped)
        if alias_map is not None:
            custom_al = _lookup_alias_pair(stripped, alias_map, normalized_alias_map)
            if custom_al:
                return custom_al
        if cfg_map is not None:
            cfg_al = _lookup_alias_pair(stripped, cfg_map, cfg_norm_map)
            if cfg_al:
                return cfg_al
        default_al = _lookup_alias_pair(
            stripped, _UNIFIED_DEFAULT_CLUB_ALIASES, _UNIFIED_DEFAULT_CLUB_ALIASES_NORM
        )
        if default_al:
            if cfg_map is not None:
                cfg_resolved = _lookup_alias_pair(default_al, cfg_map, cfg_norm_map)
                if cfg_resolved:
                    return cfg_resolved
            return default_al
        return stripped

    return c_clean


def canonical_club_name(c, alias_map=None, normalized_alias_map=None):
    """Returns canonical display name for a senior club, rejecting youth/reserve squads with ''."""
    return canonicalize_club_name(
        c,
        alias_map=alias_map,
        normalized_alias_map=normalized_alias_map,
        filter_youth=True,
        filter_non_clubs=True,
        use_config_aliases=True,
    )


def clean_career_transfers(records, alias_map=None, normalized_alias_map=None):
    """
    Cleans, deduplicates, and normalizes a player's career transfers for Transfer Destination quiz:
      - Canonicalizes club names using alias map, prefix/suffix stripping & accent normalization
      - Filters out dummy status clubs ('Without Club', 'Retired') and same-club moves
      - Sorts chronologically by transfer date
      - Deduplicates identical (from_club, to_club) records and exact same-date duplicate entries (merging fees & transfer_type)
    """
    if records and normalized_alias_map is None and alias_map:
        normalized_alias_map = build_normalized_club_alias_map(alias_map)
    parsed = []
    for r in records:
        from_c = canonical_club_name(
            r.get("from_club_name", ""),
            alias_map,
            normalized_alias_map=normalized_alias_map,
        )
        to_c = canonical_club_name(
            r.get("to_club_name", ""),
            alias_map,
            normalized_alias_map=normalized_alias_map,
        )
        if (
            not from_c
            or not to_c
            or from_c.lower() in DUMMY_STATUS_CLUBS
            or to_c.lower() in DUMMY_STATUS_CLUBS
            or normalize_search_text(from_c) == normalize_search_text(to_c)
        ):
            continue
        rec = dict(r)
        rec["from_club_name"] = from_c
        rec["to_club_name"] = to_c
        try:
            rec["transfer_fee"] = float(r.get("transfer_fee", 0.0) or 0.0)
        except Exception:
            rec["transfer_fee"] = 0.0
        try:
            rec["market_value_in_eur"] = float(r.get("market_value_in_eur", 0.0) or 0.0)
        except Exception:
            rec["market_value_in_eur"] = 0.0
        t_type = str(r.get("transfer_type", "") or "").strip()
        rec["transfer_type"] = "" if t_type.lower() == "nan" else t_type
        rec["transfer_date"] = str(
            r.get("transfer_date", r.get("transfer_date_str", "")) or ""
        ).strip()
        parsed.append(rec)

    # Sort chronologically
    parsed.sort(key=lambda x: str(x.get("transfer_date", "")))

    # Deduplicate:
    # 1. Exact identical move (same from_club and same to_club), including non-adjacent
    #    stale obligation-to-buy duplicates when the player already moved away from to_club
    #    without returning to from_club in between
    # 2. Duplicate entries on the exact same date (e.g. Fenerbahçe vs Fenerbahce on 2023-07-01)
    # 3. Duplicate consecutive transitions leaving the same from_club without returning
    filtered = []
    for rec in parsed:
        if not filtered:
            filtered.append(rec)
            continue
        prev = filtered[-1]
        rec_from_l = rec["from_club_name"].lower()
        rec_to_l = rec["to_club_name"].lower()

        # Check for any earlier identical (from_club, to_club) pair where the player never
        # returned to from_club in between (e.g. stale obligation-to-buy date after moving on)
        non_adj_dup_idx = None
        for idx in range(len(filtered) - 1, -1, -1):
            earlier = filtered[idx]
            if (
                earlier["from_club_name"].lower() == rec_from_l
                and earlier["to_club_name"].lower() == rec_to_l
            ):
                returned_to_origin = any(
                    mid["to_club_name"].lower() == rec_from_l for mid in filtered[idx + 1 :]
                )
                if not returned_to_origin:
                    non_adj_dup_idx = idx
                break

        if non_adj_dup_idx is not None:
            target = filtered[non_adj_dup_idx]
            if rec["transfer_fee"] > target["transfer_fee"]:
                target["transfer_fee"] = rec["transfer_fee"]
            if rec["transfer_type"] and not target["transfer_type"]:
                target["transfer_type"] = rec["transfer_type"]
            continue

        # Duplicate entry on the exact same date
        if (
            prev["transfer_date"]
            and prev["transfer_date"] == rec["transfer_date"]
            and (
                prev["from_club_name"].lower() == rec_from_l
                or prev["to_club_name"].lower() == rec_to_l
            )
        ):
            if rec["transfer_fee"] > prev["transfer_fee"]:
                prev["transfer_fee"] = rec["transfer_fee"]
            if rec["transfer_type"] and not prev["transfer_type"]:
                prev["transfer_type"] = rec["transfer_type"]
            continue

        # Consecutive duplicate origin club without intermediate return
        if prev["from_club_name"].lower() == rec_from_l:
            if rec["transfer_fee"] > prev["transfer_fee"]:
                prev["to_club_name"] = rec["to_club_name"]
                if rec.get("to_club_id") is not None:
                    prev["to_club_id"] = rec.get("to_club_id")
                prev["transfer_fee"] = rec["transfer_fee"]
                prev["transfer_date"] = rec["transfer_date"]
                if rec["transfer_type"]:
                    prev["transfer_type"] = rec["transfer_type"]
            continue

        filtered.append(rec)

    return filtered


_CANONICAL_PLAYER_RESOLVER_CACHE = {}


def _default_repo_root():
    return os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))


class CanonicalPlayerResolver:
    """
    Deterministic player_id -> canonical Name resolver backed by all_players.json
    and data/aliases_config.json.

    Resolution order:
      1. Exact player_id match against all_players.json (always authoritative).
      2. Alias-aware fallback only when no player_id is available or present in all_players.json.
    """

    def __init__(self, all_players=None, aliases_config=None, root_dir=None, *, preindexed=None):
        self.root_dir = os.path.abspath(root_dir) if root_dir else _default_repo_root()
        if preindexed is not None:
            self.id_to_name = preindexed["id_to_name"]
            self.id_to_record = preindexed["id_to_record"]
            self.exact_name_to_records = preindexed["exact_name_to_records"]
            self.norm_name_to_records = preindexed["norm_name_to_records"]
            self.alias_to_records = preindexed["alias_to_records"]
            self.id_to_norm_aliases = preindexed["id_to_norm_aliases"]
            self.config_alias_map = preindexed["config_alias_map"]
            self.config_group_norms = preindexed["config_group_norms"]
            self.config_id_group_norms = preindexed["config_id_group_norms"]
            return

        if all_players is None:
            ap_path = os.path.join(self.root_dir, "all_players.json")
            if os.path.exists(ap_path):
                with open(ap_path, encoding="utf-8") as f:
                    all_players = json.load(f)
            else:
                all_players = []
        if aliases_config is None:
            aliases_config = load_aliases_config(self.root_dir)

        self.id_to_name = {}
        self.id_to_record = {}
        self.exact_name_to_records = {}
        self.norm_name_to_records = {}
        self.alias_to_records = {}
        self.id_to_norm_aliases = {}
        self.config_alias_map = {}
        self.config_group_norms = {}
        self.config_id_group_norms = {}

        # Index configured player alias groups
        for group in (aliases_config or {}).get("players", {}).get("groups", []):
            dn = INVISIBLE_CHARS_RE.sub("", str(group.get("display_name") or "")).strip()
            if not dn:
                continue
            members = [dn] + [
                INVISIBLE_CHARS_RE.sub("", str(a or "")).strip()
                for a in (group.get("aliases") or [])
                if str(a or "").strip()
            ]
            norm_members = {normalize_search_text(m) for m in members if normalize_search_text(m)}
            scoped_ids = _extract_group_player_ids(group)
            if scoped_ids:
                for spid in scoped_ids:
                    self.config_id_group_norms.setdefault(spid, set()).update(norm_members)
                    self.id_to_norm_aliases.setdefault(spid, set()).update(norm_members)
            else:
                for nm in norm_members:
                    self.config_alias_map[nm] = dn
                    self.config_group_norms.setdefault(nm, set()).update(norm_members)

        # Index all_players.json
        for rec in all_players or []:
            if not isinstance(rec, dict):
                continue
            name = INVISIBLE_CHARS_RE.sub("", str(rec.get("Name") or "")).strip()
            if not name:
                continue
            pid = normalize_entity_id(rec.get("player_id"))
            pid_key = str(pid) if pid is not None else None
            if pid_key is not None and pid_key not in self.id_to_name:
                self.id_to_name[pid_key] = name
                self.id_to_record[pid_key] = rec

            self.exact_name_to_records.setdefault(name, []).append(rec)
            norm_name = normalize_search_text(name)
            if norm_name:
                self.norm_name_to_records.setdefault(norm_name, []).append(rec)

            norm_tokens = {norm_name} if norm_name else set()
            seen_alias_norms = set()
            for alias in rec.get("Aliases") or []:
                a_clean = INVISIBLE_CHARS_RE.sub("", str(alias or "")).strip()
                a_norm = normalize_search_text(a_clean)
                if a_norm:
                    norm_tokens.add(a_norm)
                    if a_norm not in seen_alias_norms:
                        seen_alias_norms.add(a_norm)
                        self.alias_to_records.setdefault(a_norm, []).append(rec)

            if norm_name and norm_name in self.config_group_norms:
                for cfg_norm in self.config_group_norms[norm_name]:
                    norm_tokens.add(cfg_norm)
                    if cfg_norm != norm_name and cfg_norm not in seen_alias_norms:
                        seen_alias_norms.add(cfg_norm)
                        self.alias_to_records.setdefault(cfg_norm, []).append(rec)

            if pid_key is not None and pid_key in self.config_id_group_norms:
                for cfg_norm in self.config_id_group_norms[pid_key]:
                    norm_tokens.add(cfg_norm)
                    if cfg_norm != norm_name and cfg_norm not in seen_alias_norms:
                        seen_alias_norms.add(cfg_norm)
                        self.alias_to_records.setdefault(cfg_norm, []).append(rec)

            if pid_key is not None:
                self.id_to_norm_aliases.setdefault(pid_key, set()).update(norm_tokens)

        def _rec_sort_key(r):
            try:
                mv = float(r.get("MarketValue") or 0.0)
            except Exception:
                mv = 0.0
            rpid = normalize_entity_id(r.get("player_id"))
            return (mv, 1 if is_numeric_entity_id(rpid) else 0, str(rpid or ""))

        for bucket in (
            self.exact_name_to_records,
            self.norm_name_to_records,
            self.alias_to_records,
        ):
            for lst in bucket.values():
                if len(lst) > 1:
                    lst.sort(key=_rec_sort_key, reverse=True)

    @staticmethod
    def _clean_name(name):
        if not name:
            return ""
        return INVISIBLE_CHARS_RE.sub("", str(name)).strip()

    @staticmethod
    def _rec_mv(rec):
        try:
            return float(rec.get("MarketValue") or 0.0)
        except Exception:
            return 0.0

    def canonical_name_for_id(self, player_id):
        """Return the exact canonical Name in all_players.json for player_id, or None."""
        pid = normalize_entity_id(player_id)
        if pid is None:
            return None
        return self.id_to_name.get(str(pid))

    def get_record_by_id(self, player_id):
        """Return the raw all_players.json record for player_id, or None."""
        pid = normalize_entity_id(player_id)
        if pid is None:
            return None
        return self.id_to_record.get(str(pid))

    def _pick_best_record(self, raw_name, nationality=None):
        clean = self._clean_name(raw_name)
        if not clean:
            return None
        norm = normalize_search_text(clean)
        canon_nat = normalize_nationality(nationality) if nationality else ""

        def _filter_nat(recs):
            if not canon_nat:
                return recs
            return [
                r
                for r in recs
                if normalize_nationality(str(r.get("Nationality") or "")) == canon_nat
            ]

        exact_recs = _filter_nat(self.exact_name_to_records.get(clean, []))
        norm_recs = _filter_nat(self.norm_name_to_records.get(norm, []))
        alias_recs = _filter_nat(self.alias_to_records.get(norm, []))

        # If exact match exists with positive market value (or no prominent alias match exists), use it.
        if exact_recs:
            top_exact = exact_recs[0]
            if (
                alias_recs
                and self._rec_mv(top_exact) <= 0
                and self._rec_mv(alias_recs[0]) >= 1_000_000
            ):
                return alias_recs[0]
            return top_exact

        if norm_recs:
            top_norm = norm_recs[0]
            if (
                alias_recs
                and self._rec_mv(top_norm) <= 0
                and self._rec_mv(alias_recs[0]) >= 1_000_000
            ):
                return alias_recs[0]
            return top_norm

        if alias_recs:
            return alias_recs[0]

        # Check aliases_config.json player group display_name
        cfg_dn = self.config_alias_map.get(norm)
        if cfg_dn:
            cfg_recs = _filter_nat(self.exact_name_to_records.get(cfg_dn, []))
            if cfg_recs:
                return cfg_recs[0]
            cfg_norm_recs = _filter_nat(
                self.norm_name_to_records.get(normalize_search_text(cfg_dn), [])
            )
            if cfg_norm_recs:
                return cfg_norm_recs[0]

        return None

    def resolve_name(self, player_id=None, name=None, nationality=None):
        """
        Resolve a player to their exact canonical Name in all_players.json.
        Always resolves by player_id first; falls back to alias-aware name lookup
        only when player_id is absent or not in all_players.json.
        """
        by_id = self.canonical_name_for_id(player_id)
        if by_id is not None:
            return by_id

        clean = self._clean_name(name)
        if not clean:
            return ""

        rec = self._pick_best_record(clean, nationality=nationality)
        if rec is not None:
            return self._clean_name(rec.get("Name") or clean)

        # If nationality-scoped lookup missed, fall back to unscoped lookup only when name is not exact
        if nationality:
            rec_any = self._pick_best_record(clean, nationality=None)
            if rec_any is not None and not self.exact_name_to_records.get(clean):
                return self._clean_name(rec_any.get("Name") or clean)

        return clean

    def resolve_player_id(self, player_id=None, name=None, nationality=None):
        """Resolve a player to their normalized player_id in all_players.json, or None."""
        pid = normalize_entity_id(player_id)
        if pid is not None and str(pid) in self.id_to_record:
            return pid
        rec = self._pick_best_record(name, nationality=nationality)
        if rec is not None:
            return normalize_entity_id(rec.get("player_id"))
        return pid

    def get_alias_group_norms(self, player_id=None, name=None):
        """Return the set of normalized name/alias tokens associated with this player."""
        norms = set()
        pid = normalize_entity_id(player_id)
        if pid is not None and str(pid) in self.id_to_norm_aliases:
            norms.update(self.id_to_norm_aliases[str(pid)])
        clean = self._clean_name(name)
        if clean:
            n = normalize_search_text(clean)
            if n:
                norms.add(n)
                if n in self.config_group_norms:
                    norms.update(self.config_group_norms[n])
                if pid is None:
                    matching_pids = {
                        str(normalize_entity_id(r.get("player_id")))
                        for r in self.norm_name_to_records.get(n, [])
                        if normalize_entity_id(r.get("player_id")) is not None
                    }
                    if len(matching_pids) <= 1:
                        rec = self._pick_best_record(clean)
                        if rec is not None:
                            rpid = normalize_entity_id(rec.get("player_id"))
                            if rpid is not None and str(rpid) in self.id_to_norm_aliases:
                                norms.update(self.id_to_norm_aliases[str(rpid)])
        return norms

    def canonical_identity_key(self, player_id=None, name=None, nationality=None):
        """Return a deterministic deduplication key (prefers canonical player_id, then alias group)."""
        resolved_pid = self.resolve_player_id(
            player_id=player_id, name=name, nationality=nationality
        )
        if resolved_pid is not None and str(resolved_pid) in self.id_to_record:
            return f"id:{resolved_pid}"
        clean = self._clean_name(name)
        norm = normalize_search_text(clean)
        if norm in self.config_alias_map:
            return f"alias:{normalize_search_text(self.config_alias_map[norm])}"
        return f"name:{norm}"

    def is_same_player(self, pid_a=None, name_a=None, pid_b=None, name_b=None):
        """Return True if two player references denote the same player by ID or alias group."""
        na_pid = normalize_entity_id(pid_a)
        nb_pid = normalize_entity_id(pid_b)
        if na_pid is not None and nb_pid is not None:
            if str(na_pid) == str(nb_pid):
                return True
            if is_numeric_entity_id(na_pid) and is_numeric_entity_id(nb_pid):
                return False
        norms_a = self.get_alias_group_norms(player_id=na_pid, name=name_a)
        norms_b = self.get_alias_group_norms(player_id=nb_pid, name=name_b)
        if norms_a and norms_b and (norms_a & norms_b):
            return True
        return False


def get_canonical_player_resolver(root_dir=None, *, force_reload=False):
    """Load and cache CanonicalPlayerResolver once per repository root."""
    key = os.path.abspath(root_dir) if root_dir else _default_repo_root()
    if force_reload or key not in _CANONICAL_PLAYER_RESOLVER_CACHE:
        _CANONICAL_PLAYER_RESOLVER_CACHE[key] = CanonicalPlayerResolver(root_dir=key)
    return _CANONICAL_PLAYER_RESOLVER_CACHE[key]
