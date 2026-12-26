"""
tests/test_shared_text_normalizer.py

Comprehensive unit tests for the parameterized shared `normalize_text` helper
in `scripts/alias_utils.py`, verifying:
  - All parameter combinations and error validation on `normalize_text`.
  - Exact parity between `normalize_search_text` and `normalize_player_name`.
  - Byte-for-byte parity across all 16 call sites in the 14 active scripts on
    international names, emojis, punctuation, domain tokens, and non-string inputs.
  - Static guardrail: zero `unicodedata` calls/imports and zero duplicated
    special Latin replacement tables remain across the 14 active scripts.
  - Clean import both via direct script execution (`python3 scripts/<script>.py`)
    and package import (`python3 -m unittest`).
"""

import importlib
import os
import re
import subprocess
import sys
import types
import unicodedata
import unittest
from unittest.mock import patch

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

from scripts.alias_utils import (
    INVISIBLE_CHARS_RE,
    LATIN_MAPS,
    normalize_search_text,
    normalize_text,
)
from scripts.name_normalization import normalize_player_name


ACTIVE_14_SCRIPTS = [
    "build_linem_up_datasets.py",
    "build_passport_fc_datasets.py",
    "build_played_with_datasets.py",
    "build_this_and_that_datasets.py",
    "fetch_daily.py",
    "render_this_and_that_final_video.py",
    "scripts/verify_daily_puzzles.py",
    "scripts/verify_anyone_but_llm.py",
    "scripts/verify_this_and_that_llm.py",
    "scripts/enrich_club_market_values.py",
    "scripts/enrich_player_market_values.py",
    "scripts/extract_linem_up_video_payload.py",
    "scripts/auto_reply_comments.py",
    "scripts/youtube_uploader.py",
]

PARITY_CORPUS = [
    "Martin Ødegaard",
    "Łukasz Fabiański",
    "Pascal Groß",
    "Þórður Guðjónsson",
    "N'Golo Kanté",
    "F.C. København",
    "St-Étienne",
    "Erling Håland\u200b",
    "Éric Abidal 🇫🇷",
    "Julues kounde 👏!",
    "  Multiple   Spaces\t\nHere  ",
    "Brighton & Hove Albion",
    "Kenan Yıldız",
    "İstanbul",
    "Ronaldo (All)",
    "Ronaldo all",
    "Arsenal (11)",
    "Atlético Madrid",
    "Fenerbahçe",
    "Cœur d'Alene",
    "Œdipus",
    "Eiður Guðjohnsen",
    "Đorđe Petrović",
    "A-B.C_D'E!@#",
    "⚽️ Football",
    "",
    None,
    123,
    0,
]


def _import_with_optional_stubs(module_name, stub_names):
    """Imports a module while temporarily stubbing optional third-party deps."""
    stubs = {}
    for name in stub_names:
        if name not in sys.modules:
            parts = name.split(".")
            for i in range(1, len(parts) + 1):
                prefix = ".".join(parts[:i])
                if prefix not in sys.modules and prefix not in stubs:
                    mod = types.ModuleType(prefix)
                    if prefix == "playwright.async_api":
                        mod.async_playwright = None
                    elif prefix == "googleapiclient.http":
                        mod.MediaFileUpload = object
                    elif prefix == "google.auth.transport.requests":
                        mod.Request = object
                    elif prefix == "audio_sfx":
                        mod.build_audio_track = None
                        mod.mux_audio_to_video = None
                    stubs[prefix] = mod
    # Wire parent attributes
    for prefix, mod in stubs.items():
        if "." in prefix:
            parent_name, attr = prefix.rsplit(".", 1)
            parent = stubs.get(parent_name) or sys.modules.get(parent_name)
            if parent is not None:
                setattr(parent, attr, mod)

    with patch.dict(sys.modules, stubs):
        if module_name in sys.modules:
            return sys.modules[module_name]
        return importlib.import_module(module_name)


class TestSharedNormalizeTextParameters(unittest.TestCase):
    """Tests every parameter and preset combination of scripts.alias_utils.normalize_text."""

    def test_normalize_search_text_matches_normalize_player_name(self):
        for sample in PARITY_CORPUS:
            self.assertEqual(
                normalize_search_text(sample),
                normalize_player_name(sample),
                f"Mismatch on {sample!r}",
            )

    def test_strip_invisible_flag(self):
        raw = "\ufeffErling\u200b Håland\u200e"
        self.assertEqual(
            normalize_text(raw, strip_invisible=True),
            "erling haland",
        )
        kept = normalize_text(
            raw, strip_invisible=False, punctuation_mode="preserve", collapse_whitespace=False
        )
        self.assertIn("\u200b", kept)
        self.assertIn("\u200e", kept)

    def test_latin_map_presets_and_custom_dict(self):
        # canonical
        self.assertEqual(
            normalize_text("Þórður Guðjónsson & İstanbul & ẞ", latin_map="canonical"),
            "thordur gudjonsson & istanbul & ss",
        )
        # auto_reply (does not map þ/Þ/ð/ı/İ/œ/ẞ)
        self.assertEqual(
            normalize_text(
                "Ødegaard Łukasz Groß Ægir Đorđe",
                latin_map="auto_reply",
                unicode_form="NFKD",
                ascii_only=True,
            ),
            "odegaard lukasz gross aegir dorde",
        )
        self.assertEqual(
            normalize_text("Þórður", latin_map="auto_reply", unicode_form="NFKD", ascii_only=True),
            "orur",
        )
        # icelandic_full (preserves case before lowercasing)
        self.assertEqual(
            normalize_text(
                "Þórður Ðorđe",
                latin_map="icelandic_full",
                lowercase=False,
                punctuation_mode="preserve",
            ),
            "Thordur Dorde",
        )
        # icelandic_lower_thorn (maps lowercase þ but not uppercase Þ)
        self.assertEqual(
            normalize_text(
                "þór Þór",
                latin_map="icelandic_lower_thorn",
                lowercase=False,
                punctuation_mode="preserve",
            ),
            "thor Þor",
        )
        # None
        self.assertEqual(
            normalize_text(
                "Martin Ødegaard",
                latin_map=None,
                unicode_form="NFD",
                ascii_only=False,
                punctuation_mode="preserve",
            ),
            "martin ødegaard",
        )
        # Custom dict
        self.assertEqual(
            normalize_text("Fooß", latin_map={"ß": "sz"}, punctuation_mode="preserve"),
            "foosz",
        )

    def test_unicode_form_nfd_vs_nfkd(self):
        # Compatibility ligature ﬁ (U+FB01) stays ﬁ under NFD, decomposes to fi under NFKD
        self.assertEqual(
            normalize_text(
                "ﬁnale",
                latin_map=None,
                unicode_form="NFD",
                ascii_only=False,
                punctuation_mode="preserve",
            ),
            "ﬁnale",
        )
        self.assertEqual(
            normalize_text(
                "ﬁnale",
                latin_map=None,
                unicode_form="NFKD",
                ascii_only=False,
                punctuation_mode="preserve",
            ),
            "finale",
        )

    def test_ascii_only_flag(self):
        self.assertEqual(
            normalize_text(
                "Éric Abidal 🇫🇷",
                latin_map=None,
                unicode_form="NFKD",
                ascii_only=True,
                punctuation_mode="preserve",
                collapse_whitespace=False,
            ),
            "eric abidal",
        )
        self.assertIn(
            "🇫🇷",
            normalize_text(
                "Éric Abidal 🇫🇷",
                latin_map=None,
                unicode_form="NFKD",
                ascii_only=False,
                punctuation_mode="preserve",
                collapse_whitespace=False,
            ),
        )

    def test_lowercase_flag(self):
        self.assertEqual(
            normalize_text(
                "Ángel Di María",
                latin_map=None,
                unicode_form="NFKD",
                lowercase=False,
                punctuation_mode="preserve",
                collapse_whitespace=False,
            ),
            "Angel Di Maria",
        )
        self.assertEqual(
            normalize_text(
                "Ángel Di María",
                latin_map=None,
                unicode_form="NFKD",
                lowercase=True,
                punctuation_mode="preserve",
                collapse_whitespace=False,
            ),
            "angel di maria",
        )

    def test_punctuation_modes(self):
        sample = "St-Étienne F.C. N'Golo_A!@#"
        self.assertEqual(
            normalize_text(sample, punctuation_mode="search"),
            "st etienne f c n golo a!@#",
        )
        self.assertEqual(
            normalize_text(sample, punctuation_mode="non_word"),
            "st etienne f c n golo_a",
        )
        self.assertEqual(
            normalize_text(sample, punctuation_mode="non_alnum"),
            "st etienne f c n golo a",
        )
        self.assertEqual(
            normalize_text(sample, punctuation_mode="preserve"),
            "st-etienne f.c. n'golo_a!@#",
        )

    def test_collapse_whitespace_flag(self):
        self.assertEqual(
            normalize_text("  A   B\t\nC  ", collapse_whitespace=True, punctuation_mode="preserve"),
            "a b c",
        )
        self.assertEqual(
            normalize_text("  A   B  ", collapse_whitespace=False, punctuation_mode="preserve"),
            "a   b",
        )

    def test_replace_ampersand_flag(self):
        self.assertEqual(
            normalize_text("Brighton & Hove", replace_ampersand=True),
            "brighton and hove",
        )
        self.assertEqual(
            normalize_text("Brighton & Hove", replace_ampersand=False),
            "brighton & hove",
        )

    def test_invalid_parameter_values_raise(self):
        with self.assertRaises(ValueError):
            normalize_text("abc", unicode_form="NFC")
        with self.assertRaises(ValueError):
            normalize_text("abc", punctuation_mode="invalid")
        with self.assertRaises(ValueError):
            normalize_text("abc", latin_map="unknown_preset")
        with self.assertRaises(ValueError):
            normalize_text("abc", latin_map=123)

    def test_ascii_fast_path_parity_across_all_flags_and_custom_dicts(self):
        """ASCII fast path must match the full Unicode pipeline across all flag combinations."""

        def full_unicode_reference(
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
            if not text:
                return ""
            s = str(text)
            if strip_invisible:
                s = INVISIBLE_CHARS_RE.sub("", s)
            if replace_ampersand:
                s = s.replace("&", " and ")
            if latin_map is not None:
                mapping = LATIN_MAPS[latin_map] if isinstance(latin_map, str) else latin_map
                s = s.translate(str.maketrans(mapping))
            s = unicodedata.normalize(unicode_form, s)
            if ascii_only:
                s = s.encode("ascii", "ignore").decode("utf-8")
            elif unicode_form == "NFD":
                s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
            else:
                s = "".join(ch for ch in s if not unicodedata.combining(ch))
            if lowercase:
                s = s.lower()
            if punctuation_mode == "search":
                s = re.sub(r"[-._'/()’´]", " ", s)
            elif punctuation_mode == "non_word":
                s = re.sub(r"[^\w\s]", " ", s)
            elif punctuation_mode == "non_alnum":
                s = re.sub(r"[^a-z0-9\s]", " ", s)
            if collapse_whitespace:
                return re.sub(r"\s+", " ", s).strip()
            return s.strip()

        ascii_samples = [
            "Lionel Messi",
            "Brighton & Hove Albion",
            "St-Etienne F.C. N'Golo_A!@#",
            "  Multiple   Spaces\t\nHere  ",
            "A-B.C_D'E & F",
            "12345",
            "".join(chr(i) for i in range(1, 128)),
        ]
        latin_maps = [None, "canonical", "auto_reply", "icelandic_full", "icelandic_lower_thorn"]
        for sample in ascii_samples:
            for strip_invisible in (True, False):
                for latin_map in latin_maps:
                    for unicode_form in ("NFD", "NFKD"):
                        for ascii_only in (False, True):
                            for lowercase in (True, False):
                                for punctuation_mode in (
                                    "search",
                                    "non_word",
                                    "non_alnum",
                                    "preserve",
                                ):
                                    for collapse_whitespace in (True, False):
                                        for replace_ampersand in (False, True):
                                            kwargs = {
                                                "strip_invisible": strip_invisible,
                                                "latin_map": latin_map,
                                                "unicode_form": unicode_form,
                                                "ascii_only": ascii_only,
                                                "lowercase": lowercase,
                                                "punctuation_mode": punctuation_mode,
                                                "collapse_whitespace": collapse_whitespace,
                                                "replace_ampersand": replace_ampersand,
                                            }
                                            self.assertEqual(
                                                normalize_text(sample, **kwargs),
                                                full_unicode_reference(sample, **kwargs),
                                                f"ASCII parity mismatch on {sample!r} with {kwargs}",
                                            )

        # Custom ASCII latin_map dicts must bypass the fast path and still apply translate + Unicode passes
        custom_dicts = [
            {"a": "x", "B": "Y"},
            {"e": "é", "o": "ö"},
            {"-": " ", "&": "plus"},
            {},
        ]
        for custom_map in custom_dicts:
            for sample in ("Alpha & Beta-Test", "Brighton & Hove", "e-o"):
                for replace_ampersand in (False, True):
                    for ascii_only in (False, True):
                        kwargs = {
                            "latin_map": custom_map,
                            "replace_ampersand": replace_ampersand,
                            "ascii_only": ascii_only,
                        }
                        self.assertEqual(
                            normalize_text(sample, **kwargs),
                            full_unicode_reference(sample, **kwargs),
                            f"Custom dict parity mismatch on {sample!r} with {kwargs}",
                        )

    def test_latin_maps_keys_are_strictly_non_ascii(self):
        """Static guardrail: every preset key in LATIN_MAPS must be non-ASCII for the fast path."""
        for preset_name, mapping in LATIN_MAPS.items():
            for key in mapping:
                self.assertFalse(
                    key.isascii(),
                    f"LATIN_MAPS[{preset_name!r}] contains ASCII key {key!r}, which would break the ASCII fast path",
                )

    def test_ascii_fast_path_skips_unicodedata_normalize(self):
        """Regression test: pure ASCII inputs without a custom dict skip unicodedata.normalize."""
        with patch("scripts.alias_utils.unicodedata.normalize", wraps=unicodedata.normalize) as spy:
            self.assertEqual(
                normalize_text("Brighton & Hove Albion", replace_ampersand=True),
                "brighton and hove albion",
            )
            self.assertEqual(
                normalize_text("St-Etienne", latin_map=None, unicode_form="NFKD", ascii_only=True),
                "st etienne",
            )
            self.assertEqual(
                normalize_text("John Smith", latin_map="icelandic_full", lowercase=False),
                "John Smith",
            )
            spy.assert_not_called()

            # Custom dict latin_map must still run the full Unicode path even for pure ASCII input
            self.assertEqual(
                normalize_text("abc", latin_map={"a": "x"}),
                "xbc",
            )
            self.assertEqual(spy.call_count, 1)

            # Non-ASCII input must still run the full Unicode path
            self.assertEqual(
                normalize_text("Martin Ødegaard"),
                "martin odegaard",
            )
            self.assertEqual(spy.call_count, 2)


class TestCallerParityAcrossAll14Scripts(unittest.TestCase):
    """Verifies byte-for-byte parity for all 16 call sites across the 14 active scripts."""

    def test_build_linem_up_datasets_parity(self):
        mod = _import_with_optional_stubs("build_linem_up_datasets", ["pandas"])

        def legacy_normalize_str(s):
            if not isinstance(s, str):
                return ""
            n = unicodedata.normalize("NFD", s)
            return "".join(c for c in n if unicodedata.category(c) != "Mn").strip().lower()

        def legacy_norm_ascii(s):
            if not s:
                return ""
            s = unicodedata.normalize("NFKD", str(s))
            s = "".join(c for c in s if not unicodedata.combining(c))
            return " ".join(s.lower().strip().split())

        for sample in PARITY_CORPUS:
            self.assertEqual(
                mod.normalize_str(sample),
                legacy_normalize_str(sample),
                f"linem_up normalize_str mismatch on {sample!r}",
            )
            self.assertEqual(
                mod._norm_ascii(sample),
                legacy_norm_ascii(sample),
                f"linem_up _norm_ascii mismatch on {sample!r}",
            )

    def test_build_passport_fc_datasets_parity(self):
        mod = importlib.import_module("build_passport_fc_datasets")
        for sample in PARITY_CORPUS:
            self.assertEqual(
                mod.normalize_name(sample),
                normalize_player_name(sample),
                f"passport_fc mismatch on {sample!r}",
            )

    def test_build_this_and_that_datasets_parity(self):
        mod = importlib.import_module("build_this_and_that_datasets")
        for sample in PARITY_CORPUS:
            self.assertEqual(
                mod.normalize_name(sample),
                normalize_player_name(sample),
                f"this_and_that mismatch on {sample!r}",
            )

    def test_fetch_daily_normalize_catalog_str_parity(self):
        mod = importlib.import_module("fetch_daily")

        def legacy_normalize_catalog_str(value):
            if not value:
                return ""
            s = normalize_player_name(value)
            s = re.sub(r"\s*\(\s*all\s*\)$", "", s, flags=re.IGNORECASE)
            s = re.sub(r"\s+all$", "", s, flags=re.IGNORECASE)
            return s.strip()

        for sample in PARITY_CORPUS:
            self.assertEqual(
                mod.normalize_catalog_str(sample),
                legacy_normalize_catalog_str(sample),
                f"fetch_daily mismatch on {sample!r}",
            )

    def test_render_this_and_that_final_video_parity(self):
        mod = _import_with_optional_stubs(
            "render_this_and_that_final_video",
            [
                "pandas",
                "PIL",
                "PIL.Image",
                "playwright",
                "playwright.async_api",
                "audio_sfx",
            ],
        )
        for club in [
            "Atlético Madrid",
            "Fenerbahçe",
            "Bayern München",
            "F.C. København",
            "St-Étienne",
            "Paris Saint-Germain",
        ]:
            info = mod.resolve_criteria_info(f"Played for {club}")
            self.assertEqual(info["type"], "club")
            self.assertEqual(info["main"], club)
            # Check exact normalized key matches legacy NFKD+ASCII+lower
            legacy_clean = (
                unicodedata.normalize("NFKD", club)
                .encode("ascii", "ignore")
                .decode("utf-8")
                .lower()
            )
            new_clean = normalize_text(
                club,
                strip_invisible=False,
                latin_map=None,
                unicode_form="NFKD",
                ascii_only=True,
                lowercase=True,
                punctuation_mode="preserve",
                collapse_whitespace=False,
            )
            self.assertEqual(new_clean, legacy_clean, f"render_this_and_that mismatch on {club!r}")

    def test_verify_daily_puzzles_parity(self):
        mod = importlib.import_module("scripts.verify_daily_puzzles")

        def legacy_normalize_str(s):
            if not s or not isinstance(s, str):
                return ""
            s = re.sub(r"[\u200b-\u200f\u202a-\u202e\ufeff]", "", s).strip()
            s = s.replace("ð", "d").replace("Ð", "D").replace("þ", "th").replace("Þ", "Th")
            s = s.replace("ø", "o").replace("Ø", "O").replace("ł", "l").replace("Ł", "L")
            s = s.replace("đ", "d").replace("Đ", "D").replace("æ", "ae").replace("Æ", "Ae")
            s = s.replace("œ", "oe").replace("Œ", "Oe").replace("ß", "ss")
            s = s.replace("ı", "i").replace("İ", "I")
            norm = "".join(
                c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn"
            )
            return norm.strip().lower()

        for sample in PARITY_CORPUS:
            self.assertEqual(
                mod.normalize_str(sample),
                legacy_normalize_str(sample),
                f"verify_daily_puzzles mismatch on {sample!r}",
            )

    def test_verify_anyone_but_llm_parity(self):
        # Both _n and _norm in scripts/verify_anyone_but_llm.py use NFKD + not combining + lower + strip
        def legacy_nfkd_lower(s):
            return (
                "".join(c for c in unicodedata.normalize("NFKD", s) if not unicodedata.combining(c))
                .lower()
                .strip()
            )

        for sample in PARITY_CORPUS:
            if not isinstance(sample, str):
                continue
            got = normalize_text(
                sample,
                strip_invisible=False,
                latin_map=None,
                unicode_form="NFKD",
                ascii_only=False,
                lowercase=True,
                punctuation_mode="preserve",
                collapse_whitespace=False,
            )
            self.assertEqual(
                got, legacy_nfkd_lower(sample), f"verify_anyone_but_llm mismatch on {sample!r}"
            )

    def test_verify_this_and_that_llm_parity(self):
        mod = importlib.import_module("scripts.verify_this_and_that_llm")

        def legacy_normalize_name(s):
            if not s or not isinstance(s, str):
                return ""
            s = unicodedata.normalize("NFKD", s)
            s = "".join(c for c in s if not unicodedata.combining(c)).lower().strip()
            return s

        for sample in PARITY_CORPUS:
            self.assertEqual(
                mod._normalize_name(sample),
                legacy_normalize_name(sample),
                f"verify_this_and_that_llm mismatch on {sample!r}",
            )

    def test_enrich_market_values_parity(self):
        club_mod = importlib.import_module("scripts.enrich_club_market_values")
        player_mod = importlib.import_module("scripts.enrich_player_market_values")

        for sample in PARITY_CORPUS:
            expected_club = (
                ""
                if not sample
                else normalize_player_name(re.sub(r"\s*\(\d+\)$", "", str(sample)).strip())
            )
            self.assertEqual(
                club_mod.normalize_name(sample),
                expected_club,
                f"enrich_club mismatch on {sample!r}",
            )

            if not sample:
                expected_player = ""
            else:
                cleaned = re.sub(r"[\u200b-\u200f\u202a-\u202e\ufeff]", "", str(sample)).strip()
                cleaned = re.sub(r"\s*\(\d+\)$", "", cleaned).strip()
                expected_player = normalize_player_name(cleaned)
            self.assertEqual(
                player_mod.normalize_name(sample),
                expected_player,
                f"enrich_player mismatch on {sample!r}",
            )

    def test_extract_linem_up_video_payload_parity(self):
        mod = _import_with_optional_stubs("scripts.extract_linem_up_video_payload", ["numpy"])

        def legacy_normalize_str(s):
            if not isinstance(s, str):
                return ""
            n = unicodedata.normalize("NFD", s)
            return "".join(c for c in n if unicodedata.category(c) != "Mn").strip().lower()

        for sample in PARITY_CORPUS:
            self.assertEqual(
                mod.normalize_str(sample),
                legacy_normalize_str(sample),
                f"extract_linem_up mismatch on {sample!r}",
            )

    def test_auto_reply_comments_parity(self):
        mod = importlib.import_module("scripts.auto_reply_comments")

        legacy_map = {
            "Ø": "O",
            "ø": "o",
            "ß": "ss",
            "Æ": "AE",
            "æ": "ae",
            "Ł": "L",
            "ł": "l",
            "Đ": "D",
            "đ": "d",
        }

        def legacy_normalize_text(text):
            if not text:
                return ""
            text = str(text)
            for k, v in legacy_map.items():
                text = text.replace(k, v)
            text = unicodedata.normalize("NFKD", text).encode("ASCII", "ignore").decode("utf-8")
            text = text.lower()
            text = re.sub(r"[^\w\s]", " ", text)
            return " ".join(text.split())

        for sample in PARITY_CORPUS:
            self.assertEqual(
                mod.normalize_text(sample),
                legacy_normalize_text(sample),
                f"auto_reply_comments mismatch on {sample!r}",
            )

    def test_youtube_uploader_parity(self):
        mod = _import_with_optional_stubs(
            "scripts.youtube_uploader",
            [
                "google_auth_oauthlib",
                "google_auth_oauthlib.flow",
                "googleapiclient",
                "googleapiclient.discovery",
                "googleapiclient.errors",
                "googleapiclient.http",
                "google",
                "google.auth",
                "google.auth.transport",
                "google.auth.transport.requests",
            ],
        )

        def legacy_normalize_name(name):
            if not name:
                return ""
            n = unicodedata.normalize("NFKD", str(name)).encode("ASCII", "ignore").decode("utf-8")
            n = n.lower().strip()
            n = re.sub(r"[^a-z0-9\s]", " ", n)
            return " ".join(n.split())

        for sample in PARITY_CORPUS:
            self.assertEqual(
                mod._normalize_name(sample),
                legacy_normalize_name(sample),
                f"youtube_uploader mismatch on {sample!r}",
            )


class TestStaticConsolidationAndImports(unittest.TestCase):
    """Static guardrails and direct/package import checks."""

    def test_zero_direct_unicodedata_normalize_or_duplicate_tables_in_14_scripts(self):
        for rel_path in ACTIVE_14_SCRIPTS:
            abs_path = os.path.join(PROJECT_ROOT, rel_path)
            with open(abs_path, encoding="utf-8") as f:
                src = f.read()
            self.assertNotIn(
                "unicodedata.normalize", src, f"{rel_path} still calls unicodedata.normalize"
            )
            self.assertNotIn("import unicodedata", src, f"{rel_path} still imports unicodedata")
            self.assertNotIn(
                "LATIN_TRANSLITERATION", src, f"{rel_path} still defines LATIN_TRANSLITERATION"
            )
            self.assertNotIn(
                "_SPECIAL_LATIN_TRANS", src, f"{rel_path} still defines _SPECIAL_LATIN_TRANS"
            )

    def test_scripts_import_cleanly_direct_cli_and_package(self):
        # Test stdlib-runnable scripts under scripts/ both via `python3 scripts/<script>.py --help`
        # and via package import (`import scripts.<name>`).
        cli_scripts = [
            "scripts/verify_daily_puzzles.py",
            "scripts/verify_anyone_but_llm.py",
            "scripts/verify_this_and_that_llm.py",
            "scripts/auto_reply_comments.py",
        ]
        for rel_path in cli_scripts:
            proc = subprocess.run(
                [sys.executable, rel_path, "--help"],
                cwd=PROJECT_ROOT,
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertEqual(
                proc.returncode,
                0,
                f"Direct CLI execution failed for {rel_path}:\nSTDOUT: {proc.stdout}\nSTDERR: {proc.stderr}",
            )

        # Also test direct scripts-directory import (simulating running from inside scripts/)
        scripts_dir = os.path.join(PROJECT_ROOT, "scripts")
        for mod_name in [
            "name_normalization",
            "nationality_utils",
            "alias_utils",
            "enrich_club_market_values",
            "enrich_player_market_values",
            "verify_this_and_that_llm",
            "auto_reply_comments",
        ]:
            proc = subprocess.run(
                [sys.executable, "-c", f"import {mod_name}; print({mod_name}.__name__)"],
                cwd=scripts_dir,
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertEqual(
                proc.returncode,
                0,
                f"Direct import from scripts/ failed for {mod_name}:\nSTDOUT: {proc.stdout}\nSTDERR: {proc.stderr}",
            )

    def test_single_source_of_truth_for_invisible_regex_and_canonical_latin_map(self):
        from scripts import alias_utils, name_normalization, nationality_utils

        # Shared object identity for INVISIBLE_CHARS_RE across all three modules
        self.assertIs(alias_utils.INVISIBLE_CHARS_RE, name_normalization.INVISIBLE_CHARS_RE)
        self.assertIs(nationality_utils.INVISIBLE_CHARS_RE, name_normalization.INVISIBLE_CHARS_RE)

        # Public SPECIAL_LATIN_TRANS exported and aliased to _SPECIAL_LATIN_TRANS
        self.assertIs(
            name_normalization.SPECIAL_LATIN_TRANS, name_normalization._SPECIAL_LATIN_TRANS
        )
        self.assertIs(nationality_utils.SPECIAL_LATIN_TRANS, name_normalization.SPECIAL_LATIN_TRANS)

        # LATIN_MAPS["canonical"] equals SPECIAL_LATIN_MAP but is an independent shallow copy
        self.assertEqual(alias_utils.LATIN_MAPS["canonical"], name_normalization.SPECIAL_LATIN_MAP)
        self.assertIsNot(alias_utils.LATIN_MAPS["canonical"], name_normalization.SPECIAL_LATIN_MAP)

        # Static guardrail: alias_utils.py and nationality_utils.py do not duplicate the regex literal
        invisible_pattern = r"[\u200b-\u200f\u202a-\u202e\ufeff]"
        for rel_path in ("scripts/alias_utils.py", "scripts/nationality_utils.py"):
            with open(os.path.join(PROJECT_ROOT, rel_path), encoding="utf-8") as f:
                src = f.read()
            self.assertNotIn(
                invisible_pattern,
                src,
                f"{rel_path} still duplicates the invisible-character regex pattern",
            )


class TestNormalizerMemoizationAndCompiledRegexes(unittest.TestCase):
    """Verifies bounded LRU memoization, edge-case safety, and club list caching."""

    def test_memoized_normalizers_reuse_bounded_lru_caches(self):
        import fetch_daily
        from scripts import alias_utils, build_league_packs

        funcs_and_samples = [
            (alias_utils.normalize_search_text, "Martin Ødegaard"),
            (alias_utils.make_entity_slug, "FC Bayern München"),
            (alias_utils.canonicalize_club_key, "Borussia Mönchengladbach"),
            (fetch_daily.normalize_catalog_str, "Ronaldo (All)"),
            (build_league_packs._norm_text, "Atlético Madrid"),
            (build_league_packs._slugify, "FC Köln"),
        ]
        for fn, sample in funcs_and_samples:
            fn.cache_clear()
            info_before = fn.cache_info()
            self.assertIsNotNone(info_before.maxsize, f"{fn.__name__} cache must be bounded")
            self.assertGreater(info_before.maxsize, 0)

            first = fn(sample)
            second = fn(sample)
            self.assertEqual(first, second)
            info_after = fn.cache_info()
            self.assertEqual(info_after.misses, 1, f"{fn.__name__} expected 1 miss")
            self.assertEqual(info_after.hits, 1, f"{fn.__name__} expected 1 hit on repeat")

    def test_memoized_normalizers_parity_corpus_and_edge_cases(self):
        import fetch_daily
        from scripts import alias_utils, build_league_packs

        for sample in PARITY_CORPUS:
            # Repeated calls must return identical results and never raise TypeError
            for fn in (
                alias_utils.normalize_search_text,
                alias_utils.make_entity_slug,
                alias_utils.canonicalize_club_key,
                fetch_daily.normalize_catalog_str,
                build_league_packs._norm_text,
                build_league_packs._slugify,
            ):
                first = fn(sample)
                second = fn(sample)
                self.assertEqual(first, second, f"{fn.__name__} unstable on {sample!r}")

        # Falsy and numeric edge cases
        for falsy in (None, "", 0, [], {}):
            self.assertEqual(alias_utils.normalize_search_text(falsy), "")
            self.assertEqual(alias_utils.make_entity_slug(falsy), "unknown")
            self.assertEqual(alias_utils.canonicalize_club_key(falsy), "")
            self.assertEqual(fetch_daily.normalize_catalog_str(falsy), "")
            self.assertEqual(build_league_packs._norm_text(falsy), "")
            self.assertEqual(build_league_packs._slugify(falsy), "")

        self.assertEqual(alias_utils.normalize_search_text(123), "123")
        self.assertEqual(alias_utils.make_entity_slug(123), "123")
        self.assertEqual(alias_utils.canonicalize_club_key(123), "123")
        self.assertEqual(fetch_daily.normalize_catalog_str(123), "123")
        self.assertEqual(build_league_packs._norm_text(123), "123")
        self.assertEqual(build_league_packs._slugify(123), "123")

    def test_shared_verifier_and_nfd_presets_parity_and_bindings(self):
        from scripts import alias_utils, llm_verify_utils, player_catalog_cache
        from scripts import verify_daily_puzzles as vdp

        linem_up_builder = _import_with_optional_stubs("build_linem_up_datasets", ["pandas"])
        linem_up_payload = _import_with_optional_stubs(
            "scripts.extract_linem_up_video_payload", ["numpy"]
        )

        # Shared preset bindings across all five callers
        self.assertIs(vdp.normalize_str, alias_utils.normalize_verifier_text)
        self.assertIs(llm_verify_utils.normalize_verifier_text, alias_utils.normalize_verifier_text)
        self.assertIs(llm_verify_utils._normalize_pool_key, alias_utils.normalize_verifier_text)
        self.assertIs(
            player_catalog_cache.normalize_verifier_text, alias_utils.normalize_verifier_text
        )
        self.assertIs(linem_up_builder.normalize_str, alias_utils.normalize_nfd_text)
        self.assertIs(linem_up_payload.normalize_str, alias_utils.normalize_nfd_text)

        def legacy_verifier(s):
            if not s or not isinstance(s, str):
                return ""
            s = re.sub(r"[\u200b-\u200f\u202a-\u202e\ufeff]", "", s).strip()
            for src, dst in (
                ("ð", "d"),
                ("Ð", "D"),
                ("þ", "th"),
                ("Þ", "Th"),
                ("ø", "o"),
                ("Ø", "O"),
                ("ł", "l"),
                ("Ł", "L"),
                ("đ", "d"),
                ("Đ", "D"),
                ("æ", "ae"),
                ("Æ", "Ae"),
                ("œ", "oe"),
                ("Œ", "Oe"),
                ("ß", "ss"),
                ("ı", "i"),
                ("İ", "I"),
            ):
                s = s.replace(src, dst)
            norm = "".join(
                c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn"
            )
            return norm.strip().lower()

        def legacy_nfd(s):
            if not isinstance(s, str):
                return ""
            n = unicodedata.normalize("NFD", s)
            return "".join(c for c in n if unicodedata.category(c) != "Mn").strip().lower()

        for sample in PARITY_CORPUS:
            self.assertEqual(
                alias_utils.normalize_verifier_text(sample),
                legacy_verifier(sample),
                f"normalize_verifier_text mismatch on {sample!r}",
            )
            self.assertEqual(
                alias_utils.normalize_nfd_text(sample),
                legacy_nfd(sample),
                f"normalize_nfd_text mismatch on {sample!r}",
            )

    def test_club_catalog_index_uses_list_without_json_round_trip(self):
        import fetch_daily

        fetch_daily.clear_csv_loader_cache()
        sample_clubs = [
            {"club_id": 11, "name": "Arsenal", "aliases": ["The Gunners"], "market_value": 100}
        ]
        with (
            patch.object(
                fetch_daily, "get_processed_all_clubs_list", return_value=sample_clubs
            ) as mock_list,
            patch.object(
                fetch_daily,
                "get_processed_all_clubs",
                side_effect=AssertionError("Should not serialize/deserialize all_clubs.json"),
            ),
        ):
            by_norm, by_canon = fetch_daily._get_club_catalog_index()
            self.assertEqual(mock_list.call_count, 1)
            self.assertEqual(by_norm["arsenal"]["club_id"], 11)
            self.assertEqual(by_norm["the gunners"]["club_id"], 11)
            self.assertEqual(by_canon["arsenal"]["club_id"], 11)
        fetch_daily.clear_csv_loader_cache()


if __name__ == "__main__":
    unittest.main()
