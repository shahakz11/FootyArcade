"""
scripts/name_normalization.py

Shared Unicode player-name normalization and canonical deduplication utilities.
Mirrors `FootyUI.normalizeStr` in `games/footy-ui.js` so Python dataset builders,
daily compilation (`fetch_daily.py`), and frontend matching produce identical keys.
"""

from functools import lru_cache
import re
import unicodedata

INVISIBLE_CHARS_RE = re.compile(r"[\u200b-\u200f\u202a-\u202e\ufeff]")
PUNCT_TO_SPACE_RE = re.compile(r"[-._'/()’´]")
MULTI_SPACE_RE = re.compile(r"\s+")

# Special Latin letters that do not decompose to ASCII base letters under NFD
SPECIAL_LATIN_MAP = {
    "ı": "i",
    "İ": "i",
    "ł": "l",
    "Ł": "l",
    "æ": "ae",
    "Æ": "ae",
    "ð": "d",
    "Ð": "d",
    "þ": "th",
    "Þ": "th",
    "ø": "o",
    "Ø": "o",
    "đ": "d",
    "Đ": "d",
    "œ": "oe",
    "Œ": "oe",
    "ß": "ss",
    "ẞ": "ss",
}
_SPECIAL_LATIN_TRANS = str.maketrans(SPECIAL_LATIN_MAP)


def strip_invisible_chars(text):
    """Removes invisible Unicode control/formatting characters and trims outer whitespace."""
    if not text or not isinstance(text, str):
        return ""
    if text.isascii():
        return text.strip()
    return INVISIBLE_CHARS_RE.sub("", text).strip()


@lru_cache(maxsize=131072)
def _normalize_player_name_cached(s: str) -> str:
    if s.isascii():
        if "&" in s:
            s = s.replace("&", " and ")
    else:
        s = INVISIBLE_CHARS_RE.sub("", s)
        if "&" in s:
            s = s.replace("&", " and ")
        s = s.translate(_SPECIAL_LATIN_TRANS)
        s = unicodedata.normalize("NFD", s)
        s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    s = s.lower()
    s = PUNCT_TO_SPACE_RE.sub(" ", s)
    s = MULTI_SPACE_RE.sub(" ", s)
    return s.strip()


def normalize_player_name(text):
    """
    Canonical Unicode folding for player names and search queries:
      1. Strip invisible Unicode control characters (U+200B..U+200F, U+202A..U+202E, U+FEFF).
      2. Fold special Latin letters (ı, İ, ł, Ł, æ, Æ, ð, Ð, þ, Þ, ø, Ø, đ, Đ, œ, Œ, ß, ẞ).
      3. Strip combining diacritical marks via NFD decomposition.
      4. Lowercase.
      5. Replace punctuation (-._') with spaces and collapse whitespace.
    """
    if not text:
        return ""
    if type(text) is str:
        return _normalize_player_name_cached(text)
    return _normalize_player_name_cached(str(text))


normalize_player_name.cache_info = _normalize_player_name_cached.cache_info
normalize_player_name.cache_clear = _normalize_player_name_cached.cache_clear


def _non_ascii_count(text):
    return sum(1 for ch in text if ord(ch) > 127)


def prefer_canonical_display_name(existing, candidate):
    """
    Chooses the preferred display spelling when collapsing two variants of the same player.
    Always strips invisible control characters and prefers the richer accented/diacritic
    spelling over plain ASCII (e.g., 'Ángel Di María' over 'Angel Di Maria',
    'Nemanja Vidić' over 'Nemanja Vidic\\u200e').
    """
    clean_existing = strip_invisible_chars(existing)
    clean_candidate = strip_invisible_chars(candidate)
    if not clean_existing:
        return clean_candidate
    if not clean_candidate:
        return clean_existing

    cand_non_ascii = _non_ascii_count(clean_candidate)
    exist_non_ascii = _non_ascii_count(clean_existing)
    if cand_non_ascii > exist_non_ascii:
        return clean_candidate
    if exist_non_ascii > cand_non_ascii:
        return clean_existing

    # Tie-breaker: prefer mixed/title case over all-lowercase
    if clean_existing.islower() and not clean_candidate.islower():
        return clean_candidate
    return clean_existing


def dedupe_canonical_names(names):
    """
    Deduplicates an iterable of player names using full Unicode folding.
    Preserves first-seen order while upgrading each entry to the preferred
    canonical accented display spelling (and stripping invisible control chars).
    """
    if not names:
        return []
    seen = {}
    for raw in names:
        if not raw or not isinstance(raw, str):
            continue
        clean = strip_invisible_chars(raw)
        if not clean:
            continue
        norm = normalize_player_name(clean)
        if not norm:
            continue
        if norm not in seen:
            seen[norm] = clean
        else:
            seen[norm] = prefer_canonical_display_name(seen[norm], clean)
    return list(seen.values())


def dedupe_canonical_records(records, name_key="name"):
    """
    Deduplicates a list of player dicts (e.g. This and That `answer_details`)
    using full Unicode folding on `record[name_key]`.
    Prefers the accented display name and higher market_value when collapsing duplicates.
    """
    if not records or not isinstance(records, list):
        return []
    seen = {}
    for rec in records:
        if not isinstance(rec, dict):
            continue
        raw_name = rec.get(name_key, "")
        clean_name = strip_invisible_chars(raw_name)
        norm = normalize_player_name(clean_name)
        if not norm:
            continue

        item = dict(rec)
        item[name_key] = clean_name

        if norm not in seen:
            seen[norm] = item
        else:
            cur = seen[norm]
            best_name = prefer_canonical_display_name(cur.get(name_key, ""), clean_name)
            cur_mv = float(cur.get("market_value") or 0)
            new_mv = float(item.get("market_value") or 0)
            if new_mv > cur_mv:
                merged = dict(item)
                merged[name_key] = best_name
                seen[norm] = merged
            else:
                cur[name_key] = best_name
    return list(seen.values())
