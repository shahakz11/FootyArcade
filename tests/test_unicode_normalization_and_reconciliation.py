"""
tests/test_unicode_normalization_and_reconciliation.py

Automated verification for:
  1. Exact Unicode normalization parity between Python (`scripts.name_normalization`,
     `scripts.alias_utils`) and JavaScript (`FootyUI.normalizeStr` in `games/footy-ui.js`).
  2. Canonical deduplication preferring accented display spellings and stripping invisible chars.
  3. Career database legend-to-Transfermarkt entity reconciliation and homonym isolation.
  4. Zero duplicate player pairs and exact pool_size/answer_count/total_answers across
     all daily CSV datasets and `fetch_daily.py` loaders.
"""

import csv
import json
import os
import pickle
import subprocess
import sys
import unittest
from collections import defaultdict

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

csv.field_size_limit(sys.maxsize)

from scripts.name_normalization import (
    INVISIBLE_CHARS_RE,
    dedupe_canonical_names,
    dedupe_canonical_records,
    normalize_player_name,
    prefer_canonical_display_name,
)
from scripts.alias_utils import normalize_search_text
from build_player_chain_datasets import reconcile_legend_records
import fetch_daily


def _eval_js_normalize_str(inputs):
    """Runs FootyUI.normalizeStr in games/footy-ui.js via Node on a list of strings."""
    js_path = os.path.join(ROOT_DIR, "games", "footy-ui.js")
    script = r"""
const fs = require('fs');
const vm = require('vm');
const code = fs.readFileSync(process.argv[1], 'utf8');
const inputs = JSON.parse(process.argv[2]);
const noop = () => {};
const mockEl = () => ({
    setAttribute: noop, getAttribute: () => null, addEventListener: noop,
    removeEventListener: noop, appendChild: noop, remove: noop,
    classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
    style: {}, dataset: {}, querySelector: () => null, querySelectorAll: () => [],
});
const sandbox = {
    console, setTimeout, clearTimeout, setInterval, clearInterval, URL, URLSearchParams,
    window: {
        location: { hostname: 'localhost', pathname: '/games/test.html', search: '', hash: '', replace: noop },
        addEventListener: noop, removeEventListener: noop,
        matchMedia: () => ({ matches: false, addEventListener: noop }),
        localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    },
    document: {
        readyState: 'loading',
        addEventListener: noop, removeEventListener: noop,
        getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
        createElement: mockEl, head: mockEl(), body: mockEl(), documentElement: mockEl(),
    },
    navigator: { language: 'en-US', userAgent: 'node' },
    localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
};
sandbox.globalThis = sandbox;
sandbox.self = sandbox.window;
vm.runInNewContext(code, sandbox);
const api = sandbox.window.FootyUI || sandbox.FootyUI;
const out = inputs.map((s) => api.normalizeStr(s));
process.stdout.write(JSON.stringify(out));
"""
    proc = subprocess.run(
        ["node", "-e", script, js_path, json.dumps(inputs, ensure_ascii=False)],
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(proc.stdout)


class TestUnicodeNormalizationParity(unittest.TestCase):
    PARITY_CASES = [
        ("Hamit Altıntop", "hamit altintop"),
        ("Hamit Altintop", "hamit altintop"),
        ("İstanbul", "istanbul"),
        ("İbrahim Toraman", "ibrahim toraman"),
        ("Serdar Taşçı", "serdar tasci"),
        ("Tarık Çamdal", "tarik camdal"),
        ("Fatih Şanlıtürk", "fatih sanliturk"),
        ("Łukasz Piszczek", "lukasz piszczek"),
        ("Lukasz Piszczek", "lukasz piszczek"),
        ("Joakim Mæhle", "joakim maehle"),
        ("Ægir", "aegir"),
        ("Eiður Guðjohnsen", "eidur gudjohnsen"),
        ("Ðorđe", "dorde"),
        ("Þórður Guðjónsson", "thordur gudjonsson"),
        ("þór", "thor"),
        ("Martin Ødegaard", "martin odegaard"),
        ("Øystein", "oystein"),
        ("Đorđe Petrović", "dorde petrovic"),
        ("Edin Džeko", "edin dzeko"),
        ("Cœur", "coeur"),
        ("Œdipus", "oedipus"),
        ("Pascal Groß", "pascal gross"),
        ("GROẞ", "gross"),
        ("Ángel Di María", "angel di maria"),
        ("Ángel\u00a0Di\u00a0María", "angel di maria"),
        ("West Ham All", "west ham all"),
        ("A\u2003B\u3000C", "a b c"),
        ("Luís Figo", "luis figo"),
        ("Nemanja Vidić", "nemanja vidic"),
        ("Nemanja Vidic\u200e", "nemanja vidic"),
        ("\ufeff\u200bLuka\u200f Modrić\u202a\u202e", "luka modric"),
        ("Pierre-Emerick Aubameyang", "pierre emerick aubameyang"),
        ("N'Golo Kanté", "n golo kante"),
        ("Harry Kane", "harry kane"),
        ("This & That", "this and that"),
        ("Brighton & Hove Albion", "brighton and hove albion"),
        ("A&B", "a and b"),
        ("  O'Connor-Smith (Jr.)  ", "o connor smith jr"),
        ("Jean-Pierre_Papin.Jr", "jean pierre papin jr"),
        ("  Multiple   Spaces  ", "multiple spaces"),
    ]

    def test_python_and_js_normalize_str_exact_parity(self):
        inputs = [raw for raw, _ in self.PARITY_CASES]
        js_results = _eval_js_normalize_str(inputs)

        for (raw, expected), js_val in zip(self.PARITY_CASES, js_results):
            py_val = normalize_player_name(raw)
            alias_val = normalize_search_text(raw)
            self.assertEqual(py_val, expected, f"Python mismatch for {raw!r}")
            self.assertEqual(alias_val, expected, f"alias_utils mismatch for {raw!r}")
            self.assertEqual(js_val, expected, f"JS FootyUI.normalizeStr mismatch for {raw!r}")
            self.assertEqual(py_val, js_val, f"Python/JS parity mismatch for {raw!r}")

    def test_ascii_fast_path_and_edge_cases(self):
        self.assertEqual(normalize_player_name(None), "")
        self.assertEqual(normalize_player_name(""), "")
        self.assertEqual(normalize_player_name(0), "")
        self.assertEqual(normalize_player_name(12345), "12345")
        self.assertEqual(normalize_player_name("This & That"), "this and that")
        self.assertEqual(normalize_player_name("  A-B_C.D'E/F(G)  "), "a b c d e f g")
        self.assertEqual(normalize_player_name("Ángel & Di María"), "angel and di maria")
        self.assertEqual(normalize_player_name("Łukasz & Groß"), "lukasz and gross")
        self.assertEqual(
            normalize_player_name("\ufeff\u200bThis\u200e & That\u202e"), "this and that"
        )

    def test_dedupe_canonical_names_prefers_accented_and_strips_invisible(self):
        self.assertEqual(
            dedupe_canonical_names(["Angel Di Maria", "Ángel Di María"]),
            ["Ángel Di María"],
        )
        self.assertEqual(
            dedupe_canonical_names(["Eidur Gudjohnsen", "Eiður Guðjohnsen"]),
            ["Eiður Guðjohnsen"],
        )
        self.assertEqual(
            dedupe_canonical_names(["Hamit Altintop", "Hamit Altıntop"]),
            ["Hamit Altıntop"],
        )
        self.assertEqual(
            dedupe_canonical_names(["Nemanja Vidic\u200e", "Nemanja Vidić"]),
            ["Nemanja Vidić"],
        )
        self.assertEqual(
            dedupe_canonical_names(["Lukasz Piszczek", "Łukasz Piszczek"]),
            ["Łukasz Piszczek"],
        )
        self.assertEqual(
            prefer_canonical_display_name("Luis Figo", "Luís Figo"),
            "Luís Figo",
        )

    def test_dedupe_canonical_records(self):
        records = [
            {"name": "Lukasz Piszczek", "market_value": 16000000},
            {"name": "Łukasz Piszczek", "market_value": 80000000},
        ]
        deduped = dedupe_canonical_records(records, name_key="name")
        self.assertEqual(len(deduped), 1)
        self.assertEqual(deduped[0]["name"], "Łukasz Piszczek")
        self.assertEqual(deduped[0]["market_value"], 80000000)


class TestCareerDbReconciliation(unittest.TestCase):
    def test_reconcile_legend_records_merges_matches_and_isolates_homonyms(self):
        entity_name = {
            29241: "Thiago Silva",
            68293: "Thiago Silva",
            45320: "Ángel Di María",
            999001: "John Smith",
        }
        entity_clubs = defaultdict(
            set,
            {
                29241: {"AC Milan", "Paris Saint-Germain", "Chelsea", "Brazil"},
                68293: {"Some Other Club", "Brazil"},
                45320: {"Benfica", "Real Madrid", "Argentina"},
                999001: {"Leeds United", "England"},
            },
        )
        entity_nationality = {
            29241: "Brazil",
            68293: "Brazil",
            45320: "Argentina",
            999001: "England",
        }
        club_to_entities = defaultdict(set)
        for eid, clubs in entity_clubs.items():
            for c in clubs:
                club_to_entities[c].add(eid)
        player_metadata = {}

        records = {
            # Matches 29241 by name + nat + club overlap (must NOT merge into 68293)
            "Thiago Silva": {
                "nationality": "Brazil",
                "position": "Defender",
                "clubs": ["Fluminense", "AC Milan", "Paris Saint-Germain", "Chelsea"],
            },
            # ASCII spelling must merge into accented numeric ID 45320 and keep accented name
            "Angel Di Maria": {
                "nationality": "Argentina",
                "position": "Attack",
                "clubs": ["Real Madrid", "Juventus"],
            },
            # Distinct homonym (different nationality AND zero overlapping clubs) -> synthetic legend_*
            "John Smith": {
                "nationality": "Australia",
                "position": "Midfield",
                "clubs": ["Sydney FC"],
            },
            # Pure historical player with no numeric entity -> synthetic legend_*
            "Johan Cruyff": {
                "nationality": "Netherlands",
                "position": "Attack",
                "clubs": ["Ajax", "Barcelona"],
            },
        }

        reconcile_legend_records(
            records,
            entity_name=entity_name,
            entity_clubs=entity_clubs,
            entity_nationality=entity_nationality,
            club_to_entities=club_to_entities,
            player_metadata=player_metadata,
            club_cleaner=lambda x: x,
        )

        # Thiago Silva merged into 29241 only; 68293 untouched
        self.assertIn("Fluminense", entity_clubs[29241])
        self.assertNotIn("Fluminense", entity_clubs[68293])
        self.assertNotIn("legend_thiago_silva", entity_name)

        # Angel Di Maria merged into 45320 with accented display name preserved
        self.assertEqual(entity_name[45320], "Ángel Di María")
        self.assertIn("Juventus", entity_clubs[45320])
        self.assertNotIn("legend_angel_di_maria", entity_name)

        # Distinct John Smith homonym stayed separated from 999001
        self.assertIn("legend_john_smith", entity_name)
        self.assertNotIn("Sydney FC", entity_clubs[999001])
        self.assertIn("Sydney FC", entity_clubs["legend_john_smith"])

        # Pure historical legend fell back to synthetic legend_*
        self.assertIn("legend_johan_cruyff", entity_name)

    def test_cached_career_db_has_zero_mixed_groups_and_preserves_homonyms(self):
        pkl_path = os.path.join(ROOT_DIR, ".player_career_db.pkl")
        with open(pkl_path, "rb") as f:
            _p_clubs, _meta, _c2e, entity_name, _entity_clubs = pickle.load(f)

        by_norm = defaultdict(list)
        for eid, name in entity_name.items():
            by_norm[normalize_player_name(name)].append((eid, name))

        mixed = []
        for k, v in by_norm.items():
            num_ids = [e for e, _ in v if isinstance(e, int)]
            str_ids = [e for e, _ in v if isinstance(e, str)]
            if not (num_ids and str_ids):
                continue
            # Flag any legacy synthetic `legend_*` / `manual_*` duplicate alongside a numeric ID,
            # or any `custom:player:*` entity that actually overlaps clubs with a numeric namesake.
            for sid in str_ids:
                if not sid.startswith("custom:player:"):
                    mixed.append((k, sid))
                    break
                s_clubs = _entity_clubs.get(sid, set())
                if any(s_clubs & _entity_clubs.get(nid, set()) for nid in num_ids):
                    mixed.append((k, sid))
                    break
        self.assertEqual(len(mixed), 0, f"Unexpected mixed numeric+synthetic groups: {mixed[:10]}")

        # True homonyms remain separated under distinct numeric Transfermarkt IDs
        self.assertGreater(len(by_norm["pedro"]), 1)
        self.assertTrue(all(isinstance(e, int) for e, _ in by_norm["pedro"]))
        self.assertGreater(len(by_norm["thiago silva"]), 1)
        self.assertTrue(all(isinstance(e, int) for e, _ in by_norm["thiago silva"]))

        # Canonical single numeric entities
        self.assertEqual(by_norm["angel di maria"], [(45320, "Ángel Di María")])
        self.assertEqual(by_norm["luis figo"], [(3446, "Luis Figo")])


class TestDailyCsvEntityAudit(unittest.TestCase):
    def _audit_csv(self, filename, list_col, count_col=None, id_col=None):
        path = os.path.join(ROOT_DIR, filename)
        with open(path, encoding="utf-8") as f:
            for row_idx, r in enumerate(csv.DictReader(f), start=2):
                items = json.loads(r.get(list_col, "[]"))
                ids = json.loads(r.get(id_col, "[]")) if id_col else None
                if ids is not None:
                    self.assertEqual(
                        len(ids),
                        len(items),
                        f"{filename}:{row_idx} len({id_col})={len(ids)} != len({list_col})={len(items)}",
                    )
                seen = {}
                for idx, name in enumerate(items):
                    self.assertFalse(
                        INVISIBLE_CHARS_RE.search(name),
                        f"{filename}:{row_idx} contains invisible char in {name!r}",
                    )
                    pid = ids[idx] if ids is not None else None
                    pid_key = str(pid).strip() if pid is not None else ""
                    if ids is not None and pid_key:
                        key = ("id", pid_key)
                    else:
                        key = ("name", normalize_player_name(name))
                    self.assertNotIn(
                        key,
                        seen,
                        f"{filename}:{row_idx} duplicate pair: {seen.get(key)!r} vs {name!r} (key={key!r})",
                    )
                    seen[key] = name
                expected_count = len(seen)
                if count_col:
                    self.assertEqual(
                        int(r[count_col]),
                        expected_count,
                        f"{filename}:{row_idx} {count_col}={r[count_col]} != {expected_count}",
                    )

    def test_zero_duplicates_across_all_daily_csvs(self):
        self._audit_csv("daily_player_chain_games.csv", "valid_players", id_col="valid_player_ids")
        self._audit_csv("daily_anyone_but_games.csv", "answers", "answer_count")
        self._audit_csv(
            "daily_passport_fc_games.csv", "valid_players", "pool_size", id_col="valid_player_ids"
        )
        self._audit_csv("daily_this_and_that_games.csv", "answer_names", "total_answers")

    def test_passport_fc_day_121_galatasaray_turkey(self):
        orig_cwd = os.getcwd()
        try:
            os.chdir(ROOT_DIR)
            data, _ = fetch_daily.load_passport_fc(121)
        finally:
            os.chdir(orig_cwd)
        self.assertIsNotNone(data)
        self.assertEqual(data["club"], "Galatasaray")
        step1 = data["steps"][0]
        self.assertEqual(step1["nationality"], "Turkey")
        # Senior appearances backfill from Transfermarkt appearances.csv (minutes_played > 0)
        # added 4 verified Galatasaray senior debutants (Berat Luş, Caner Doğan,
        # Enes Emre Büyük, Jem Karacan), bringing the pool from 162 to 166.
        self.assertEqual(step1["pool_size"], 166)
        self.assertEqual(len(step1["valid_players"]), 166)
        self.assertIn("Hamit Altintop", step1["valid_players"])
        self.assertNotIn("Hamit Altıntop", step1["valid_players"])

    def test_anyone_but_day_6_table_3_gudjohnsen(self):
        orig_cwd = os.getcwd()
        try:
            os.chdir(ROOT_DIR)
            data, _ = fetch_daily.load_anyone_but(6)
        finally:
            os.chdir(orig_cwd)
        self.assertIsNotNone(data)
        table3 = data["tables"][2]
        self.assertEqual(table3["answer_count"], 7)
        self.assertEqual(len(table3["answers"]), 7)
        self.assertIn("Eiður Guðjohnsen", table3["answers"])
        self.assertNotIn("Eidur Gudjohnsen", table3["answers"])

    def test_this_and_that_day_50_piszczek(self):
        orig_cwd = os.getcwd()
        try:
            os.chdir(ROOT_DIR)
            data, _ = fetch_daily.load_this_and_that(50)
        finally:
            os.chdir(orig_cwd)
        self.assertIsNotNone(data)
        # Uruguayan Luis Suárez never played for Sporting CP (Colombian namesake did);
        # entity-ID joins yield the 8 true Sporting CP + Uruguay players.
        self.assertEqual(data["total_answers"], 8)
        self.assertEqual(len(data["answer_names"]), 8)
        self.assertEqual(len(data["answer_details"]), 8)
        self.assertNotIn("Luis Suárez", data["answer_names"])
        self.assertNotIn("Luis Suarez", data["answer_names"])
        self.assertIn("Sebastián Coates", data["answer_names"])
        self.assertNotIn("Sebastian Coates", data["answer_names"])


class TestNormalizePlayerNameMemoization(unittest.TestCase):
    def test_memoized_normalize_player_name_cases_and_cache_hits(self):
        class _NamedObj:
            def __str__(self):
                return "Ángel Di María"

        cases = [
            ("Harry Kane", "harry kane"),
            ("Pierre-Emerick Aubameyang", "pierre emerick aubameyang"),
            ("This & That", "this and that"),
            ("Ángel Di María", "angel di maria"),
            ("Łukasz Piszczek", "lukasz piszczek"),
            ("Martin Ødegaard", "martin odegaard"),
            ("Pascal Groß", "pascal gross"),
            ("\ufeff\u200bLuka\u200f Modrić\u202a\u202e", "luka modric"),
            ("", ""),
            (None, ""),
            (0, ""),
            (False, ""),
            (12345, "12345"),
            (_NamedObj(), "angel di maria"),
        ]

        normalize_player_name.cache_clear()
        for raw, expected in cases:
            self.assertEqual(normalize_player_name(raw), expected)

        after_first = normalize_player_name.cache_info()
        # _NamedObj() converts to "Ángel Di María" which already populated the cache above
        self.assertGreaterEqual(after_first.hits, 1)
        self.assertEqual(after_first.misses, 9)

        for raw, expected in cases:
            self.assertEqual(normalize_player_name(raw), expected)

        after_second = normalize_player_name.cache_info()
        self.assertEqual(after_second.misses, after_first.misses)
        # 10 truthy inputs hit cache on the second pass
        self.assertEqual(after_second.hits, after_first.hits + 10)

    def test_build_compact_player_chain_step_normalizes_no_id_player_once(self):
        from unittest import mock

        with mock.patch.object(
            fetch_daily,
            "normalize_player_name",
            wraps=fetch_daily.normalize_player_name,
        ) as spy:
            compact_fields, _, _, _ = fetch_daily.build_compact_player_chain_step(
                ["Ángel Di María", "Harry Kane"],
                [None, 132098],
            )

        self.assertEqual(spy.call_count, 2)
        self.assertEqual(compact_fields["valid_names_no_id"], ["Ángel Di María"])
        self.assertEqual(compact_fields["valid_id_deltas"], [132098])


if __name__ == "__main__":
    unittest.main()
