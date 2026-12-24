"""
scripts/nationality_utils.py

Shared nationality taxonomy loader and normalizer backed by
data/nationality_taxonomy.json.

Exposes:
  - load_nationality_taxonomy(root_dir=None)
  - normalize_nationality(raw_value)
  - get_demonym(country)
  - get_nation_from_demonym(demonym)
  - get_flag_emoji(country)
  - get_fifa_code(country)
  - is_known_nationality(value)
  - get_canonical_nationalities()

Zero third-party dependencies (Python stdlib only).
"""

import json
import os
import re
import unicodedata

TAXONOMY_RELATIVE_PATH = os.path.join("data", "nationality_taxonomy.json")
_DEFAULT_ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
_DEFAULT_TAXONOMY_PATH = os.path.abspath(os.path.join(_DEFAULT_ROOT_DIR, TAXONOMY_RELATIVE_PATH))

_CACHE = {}
_DEFAULT_INDEX = None


def _normalize_key(text):
    """Normalizes a country or demonym string for case/diacritic/punctuation-insensitive lookup."""
    if not text or not isinstance(text, str):
        return ""
    s = re.sub(r"[\u200b-\u200f\u202a-\u202e\ufeff]", "", text)
    replacements = {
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
    }
    for k, v in replacements.items():
        s = s.replace(k, v)
    s = "".join(c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn")
    s = s.replace("&", " and ").replace(",", " ")
    s = s.lower()
    s = re.sub(r"[-._'’`]", " ", s)
    s = re.sub(r"\s+", " ", s)
    return s.strip()


def _split_dual_citizenship(raw_value):
    """
    Extracts primary nationality from dual-citizenship strings separated by
    double spaces or slashes (matching build_passport_fc_datasets.py).
    """
    val = raw_value.strip()
    if "  " in val:
        val = re.split(r"\s{2,}", val)[0].strip()
    if " / " in val:
        val = val.split(" / ")[0].strip()
    elif "/" in val:
        val = val.split("/")[0].strip()
    return val


def _iso_alpha2_to_flag(iso_code):
    """Deterministically computes a Unicode flag emoji from an ISO 3166-1 alpha-2 code."""
    if not iso_code or not isinstance(iso_code, str):
        return "🌐"
    code = iso_code.strip().upper()
    if len(code) == 2 and code.isalpha():
        return "".join(chr(0x1F1E6 + ord(ch) - ord("A")) for ch in code)
    return "🌐"


def get_taxonomy_path(root_dir=None):
    if not root_dir:
        return _DEFAULT_TAXONOMY_PATH
    return os.path.join(root_dir, TAXONOMY_RELATIVE_PATH)


def _build_index(root_dir=None):
    global _DEFAULT_INDEX
    if root_dir is None or root_dir == _DEFAULT_ROOT_DIR:
        if _DEFAULT_INDEX is not None:
            return _DEFAULT_INDEX
        path = _DEFAULT_TAXONOMY_PATH
        st = os.stat(path)
        cache_key = (st.st_mtime_ns, st.st_size)
        cached = _CACHE.get(path)
        if cached is not None and cached[0] == cache_key:
            _DEFAULT_INDEX = cached[1]
            return _DEFAULT_INDEX
    else:
        path = os.path.abspath(get_taxonomy_path(root_dir))
        st = os.stat(path)
        cache_key = (st.st_mtime_ns, st.st_size)
        cached = _CACHE.get(path)
        if cached is not None and cached[0] == cache_key:
            return cached[1]

    with open(path, encoding="utf-8") as f:
        data = json.load(f)

    nations = data.get("nations", [])
    alias_to_canonical = {}
    canonical_to_entry = {}
    demonym_to_canonical = {}
    canonical_set = set()

    for entry in nations:
        canon = entry.get("canonical_name", "").strip()
        if not canon:
            continue
        canonical_set.add(canon)
        canonical_to_entry[canon] = entry

        canon_key = _normalize_key(canon)
        if canon_key:
            alias_to_canonical[canon_key] = canon

        for alias in entry.get("aliases", []):
            a_key = _normalize_key(alias)
            if a_key and a_key not in alias_to_canonical:
                alias_to_canonical[a_key] = canon

        demonym = entry.get("demonym", "").strip()
        if demonym:
            d_key = _normalize_key(demonym)
            # Prefer Dominican Republic for "Dominican" over Dominica
            if d_key and (d_key not in demonym_to_canonical or canon == "Dominican Republic"):
                demonym_to_canonical[d_key] = canon

    # Extra well-known demonym aliases (e.g., Argentine -> Argentina, Slovakian -> Slovakia)
    extra_demonyms = {
        "argentine": "Argentina",
        "burkinabe": "Burkina Faso",
        "north macedonian": "North Macedonia",
        "saudi arabian": "Saudi Arabia",
        "slovakian": "Slovakia",
        "slovene": "Slovenia",
        "dr congolese": "DR Congo",
        "republic of ireland": "Ireland",
    }
    for k, v in extra_demonyms.items():
        if v in canonical_set:
            demonym_to_canonical.setdefault(k, v)

    index = {
        "raw": data,
        "nations": nations,
        "alias_to_canonical": alias_to_canonical,
        "canonical_to_entry": canonical_to_entry,
        "demonym_to_canonical": demonym_to_canonical,
        "canonical_set": canonical_set,
    }
    _CACHE[path] = (cache_key, index)
    if root_dir is None:
        _DEFAULT_INDEX = index
    return index


def load_nationality_taxonomy(root_dir=None):
    """Loads and returns the raw nationality taxonomy dictionary."""
    return _build_index(root_dir)["raw"]


_EMPTY_SENTINELS = frozenset(("nan", "none", "unknown", "n/a"))


def normalize_nationality(raw_value, root_dir=None):
    """
    Normalizes a raw nationality/citizenship string to its canonical English name.
    Splits dual-citizenship strings on double spaces or slashes before lookup.
    Returns "" for empty/None/NaN-like inputs, or the cleaned input if unmapped.
    """
    if not isinstance(raw_value, str):
        return ""
    idx = (
        _DEFAULT_INDEX
        if root_dir is None and _DEFAULT_INDEX is not None
        else _build_index(root_dir)
    )
    canonical_set = idx["canonical_set"]
    if raw_value in canonical_set:
        return raw_value

    primary = _split_dual_citizenship(raw_value)
    if not primary or primary.lower() in _EMPTY_SENTINELS:
        return ""

    if primary in canonical_set:
        return primary

    key = _normalize_key(primary)
    if key in idx["alias_to_canonical"]:
        return idx["alias_to_canonical"][key]

    return primary


def get_demonym(country, root_dir=None):
    """Returns the English demonym for a country name (or alias), falling back to canonical name."""
    canon = normalize_nationality(country, root_dir=root_dir)
    if not canon:
        return ""
    idx = _build_index(root_dir)
    entry = idx["canonical_to_entry"].get(canon)
    if entry and entry.get("demonym"):
        return entry["demonym"]
    return canon


def get_nation_from_demonym(demonym, root_dir=None):
    """Returns the canonical English country name for a demonym (e.g., 'South Korean' -> 'South Korea')."""
    if not demonym or not isinstance(demonym, str):
        return None
    idx = _build_index(root_dir)
    key = _normalize_key(demonym)
    if not key:
        return None
    if key in idx["demonym_to_canonical"]:
        return idx["demonym_to_canonical"][key]
    if key in idx["alias_to_canonical"]:
        return idx["alias_to_canonical"][key]
    return None


def get_flag_emoji(country, root_dir=None):
    """
    Returns the Unicode flag emoji for a country name (or alias).
    Uses home-nation/custom emojis from data/nationality_taxonomy.json and
    deterministic Unicode regional indicators for ISO alpha-2 codes.
    Returns '🌐' if empty or unmapped.
    """
    canon = normalize_nationality(country, root_dir=root_dir)
    if not canon:
        return "🌐"
    idx = _build_index(root_dir)
    entry = idx["canonical_to_entry"].get(canon)
    if not entry:
        return "🌐"
    if entry.get("flag_emoji"):
        return entry["flag_emoji"]
    return _iso_alpha2_to_flag(entry.get("iso_code", ""))


def get_fifa_code(country, root_dir=None):
    """
    Returns the official uppercase FIFA alpha-3 code for a country name (or alias)
    from data/nationality_taxonomy.json (e.g. 'Nigeria' -> 'NGA', 'Japan' -> 'JPN',
    'DR Congo' -> 'COD'). Returns '' if empty or unmapped; never slices raw strings.
    """
    canon = normalize_nationality(country, root_dir=root_dir)
    if not canon:
        return ""
    idx = _build_index(root_dir)
    entry = idx["canonical_to_entry"].get(canon)
    if not entry:
        return ""
    code = str(entry.get("fifa_code") or "").strip().upper()
    return code


def is_known_nationality(value, root_dir=None):
    """Returns True if value (after normalization) maps to a known canonical nation in the taxonomy."""
    canon = normalize_nationality(value, root_dir=root_dir)
    if not canon:
        return False
    idx = _build_index(root_dir)
    return canon in idx["canonical_set"]


def get_canonical_nationalities(root_dir=None):
    """Returns the set of all canonical country names in the taxonomy."""
    return set(_build_index(root_dir)["canonical_set"])


# Verified dual-citizenship internationals who hold a different primary nationality in
# all_players.json than the national team they represented at senior international level.
# Keyed by str(player_id) -> frozenset of canonical country names.
VERIFIED_DUAL_CITIZENSHIP_ALLOWLIST = {
    "40995": frozenset({"Serbia"}),  # Neven Subotic (Germany in Transfermarkt, capped by Serbia)
}


def is_entity_allowed_for_country(
    player_id,
    country,
    canonical_nationality=None,
    allowlist=None,
    root_dir=None,
):
    """
    Returns True if player_id is eligible for a national-team constraint `country`
    (always True for 'Monaco', which is also the canonical club name for AS Monaco).
    """
    canon_country = normalize_nationality(country, root_dir=root_dir)
    if not canon_country or canon_country == "Monaco":
        return True
    if canonical_nationality:
        canon_nat = normalize_nationality(canonical_nationality, root_dir=root_dir)
        if canon_nat == canon_country:
            return True
    active_allowlist = VERIFIED_DUAL_CITIZENSHIP_ALLOWLIST if allowlist is None else allowlist
    if player_id is not None:
        allowed_countries = active_allowlist.get(str(player_id).strip())
        if allowed_countries and canon_country in allowed_countries:
            return True
    return False
