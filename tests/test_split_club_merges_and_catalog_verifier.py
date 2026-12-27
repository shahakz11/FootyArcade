import json
import os
import tempfile
import unittest

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class TestSplitClubMergesAndCatalogVerifier(unittest.TestCase):
    def test_willem_ii_preserved_while_reserve_squads_rejected(self):
        from scripts.alias_utils import CLUB_SUFFIX_RE, canonical_club_name

        self.assertEqual(canonical_club_name("Willem II"), "Willem II")
        self.assertEqual(CLUB_SUFFIX_RE.sub("", "Willem II").strip(), "Willem II")
        self.assertEqual(canonical_club_name("Willem II U19"), "")
        # Reserve squads must be rejected rather than collapsed into senior clubs
        self.assertEqual(canonical_club_name("Bayern Munich II"), "")
        self.assertEqual(canonical_club_name("Borussia Dortmund II"), "")

    def test_placeholder_and_junk_club_names_excluded(self):
        from scripts.alias_utils import is_placeholder_or_punctuation_club_name

        for bad in ("Ban", "Career break", "Retired", "Without", "City", "United", "Utd", "RM"):
            self.assertTrue(
                is_placeholder_or_punctuation_club_name(bad),
                f"Expected {bad!r} to be rejected as placeholder/status/junk club name",
            )
        for valid in ("Manchester City", "Manchester United", "Real Madrid", "Willem II", "Genoa"):
            self.assertFalse(
                is_placeholder_or_punctuation_club_name(valid),
                f"Expected valid club {valid!r} not to be rejected",
            )

    def test_unambiguous_affix_normalization_and_ambiguous_suffix_guard(self):
        from scripts.alias_utils import canonicalize_club_key

        self.assertEqual(canonicalize_club_key("Genoa CFC"), canonicalize_club_key("Genoa"))
        self.assertEqual(canonicalize_club_key("Molde FK"), canonicalize_club_key("Molde"))
        self.assertEqual(canonicalize_club_key("KRC Genk"), canonicalize_club_key("Genk"))
        self.assertEqual(
            canonicalize_club_key("HNK Hajduk Split"), canonicalize_club_key("Hajduk Split")
        )
        self.assertEqual(canonicalize_club_key("UC Sampdoria"), canonicalize_club_key("Sampdoria"))
        self.assertEqual(canonicalize_club_key("KV Kortrijk"), canonicalize_club_key("Kortrijk"))
        # Ambiguous suffixes must NOT collapse unrelated clubs
        self.assertNotEqual(
            canonicalize_club_key("Manchester City"), canonicalize_club_key("Manchester United")
        )
        self.assertNotEqual(
            canonicalize_club_key("New York"), canonicalize_club_key("New York City")
        )

    def test_live_all_clubs_and_shards_repaired(self):
        from scripts.alias_utils import make_custom_club_id, normalize_search_text

        with open(os.path.join(PROJECT_ROOT, "all_clubs.json"), encoding="utf-8") as f:
            all_clubs = json.load(f)

        by_id = {str(c["club_id"]): c for c in all_clubs}

        # Willem II maps to 403 with non-zero market_value
        self.assertIn("403", by_id)
        self.assertEqual(by_id["403"]["name"], "Willem II")
        self.assertGreater(int(by_id["403"].get("market_value") or 0), 0)
        self.assertNotIn("custom:club:willem-ii", by_id)

        # All 20 audited split custom IDs must be absent from all_clubs.json
        removed_custom_ids = [
            "custom:club:genoa-cfc",
            "custom:club:uc-sampdoria",
            "custom:club:genk",
            "custom:club:sheff-utd",
            "custom:club:luton-town",
            "custom:club:molde-fk",
            "custom:club:willem-ii",
            "custom:club:hnk-hajduk-split",
            "custom:club:tj-quanjian",
            "custom:club:stoke",
            "custom:club:birmingham-city",
            "custom:club:coventry-city",
            "custom:club:hertha-bsc",
            "custom:club:west-bromwich-albion",
            "custom:club:hamburg",
            "custom:club:orlando-city",
            "custom:club:peterborough-united",
            "custom:club:minnesota-united",
            "custom:club:shrewsbury-town",
            "custom:club:dundee-utd",
        ]
        for cid in removed_custom_ids:
            self.assertNotIn(cid, by_id, f"Duplicate custom club_id {cid} still in all_clubs.json")

        # All 8 status/junk tokens must be absent from all_clubs.json
        junk_norms = {"ban", "career break", "retired", "without", "city", "united", "utd", "rm"}
        for c in all_clubs:
            self.assertNotIn(
                normalize_search_text(c["name"]),
                junk_norms,
                f"Junk/status club {c['name']!r} still in all_clubs.json",
            )

        # Check games/catalog/clubs/*.json shard parity & absence of junk/duplicates
        shard_dir = os.path.join(PROJECT_ROOT, "games", "catalog", "clubs")
        shard_ids = set()
        for fname in os.listdir(shard_dir):
            if not fname.endswith(".json") or fname in ("_seed.json", "_manifest.json"):
                continue
            with open(os.path.join(shard_dir, fname), encoding="utf-8") as f:
                rows = json.load(f)
            for row in rows:
                s_name = row[0]
                self.assertNotIn(
                    normalize_search_text(s_name),
                    junk_norms,
                    f"Junk/status club {s_name!r} still in shard {fname}",
                )
                if len(row) >= 3 and not isinstance(row[2], list) and row[2] not in (None, ""):
                    s_cid = str(row[2])
                else:
                    s_cid = make_custom_club_id(s_name)
                shard_ids.add(s_cid)

        self.assertEqual(shard_ids, set(by_id.keys()))
        for cid in removed_custom_ids:
            self.assertNotIn(cid, shard_ids)

    def test_audit_master_entities_catches_affix_alias_collisions_junk_and_shard_drift(self):
        from scripts.verify_daily_puzzles import PuzzleVerifier

        v = PuzzleVerifier(dry_run=True, fix_mode=False)
        v.all_players = []
        v.all_clubs = [
            {"club_id": 252, "name": "Genoa", "market_value": 169170000, "aliases": ["Genoa CFC"]},
            {"club_id": "custom:club:genoa-cfc", "name": "Genoa CFC", "market_value": 100000},
            {
                "club_id": 1038,
                "name": "Sampdoria",
                "market_value": 53259000,
                "aliases": ["UC Sampdoria"],
            },
            {
                "club_id": "custom:club:samp-alias-dup",
                "name": "Samp Alias Dup",
                "market_value": 0,
                "aliases": ["UC Sampdoria"],
            },
            {"club_id": "custom:club:retired", "name": "Retired", "market_value": 0},
            {"club_id": "custom:club:city", "name": "City", "market_value": 0},
        ]
        v._get_career_db_entities = lambda: ({}, {}, {})

        with tempfile.TemporaryDirectory() as tmpdir:
            # Missing club_id 1038, stale custom:club:stale-dup, and junk 'Ban' in shard
            with open(os.path.join(tmpdir, "ge.json"), "w", encoding="utf-8") as f:
                json.dump(
                    [
                        ["Genoa", 169170000, 252, ["Genoa CFC"]],
                        ["Stale Dup", 0],
                        ["Ban", 0],
                    ],
                    f,
                )
            with open(os.path.join(tmpdir, "_seed.json"), "w", encoding="utf-8") as f:
                json.dump([["Stale Seed", 0]], f)

            v._club_catalog_dir = tmpdir
            v.issues = []
            v.audit_master_entities()
            errs = [i["message"] for i in v.issues if i["severity"] == "ERROR"]

        self.assertTrue(
            any("custom:club:genoa-cfc" in m and "collides with numeric" in m for m in errs),
            errs,
        )
        self.assertTrue(
            any("custom:club:samp-alias-dup" in m and "collides with numeric" in m for m in errs),
            errs,
        )
        self.assertTrue(
            any("punctuation-only or placeholder club name 'Retired'" in m for m in errs),
            errs,
        )
        self.assertTrue(
            any("punctuation-only or placeholder club name 'City'" in m for m in errs),
            errs,
        )
        self.assertTrue(
            any("games/catalog/clubs/*.json is missing" in m for m in errs),
            errs,
        )
        self.assertTrue(
            any("games/catalog/clubs/*.json contains" in m and "stale club_id" in m for m in errs),
            errs,
        )
        self.assertTrue(
            any(
                "games/catalog/clubs/ge.json: placeholder/status/junk club name 'Ban'" in m
                for m in errs
            ),
            errs,
        )
        self.assertTrue(
            any(
                "games/catalog/clubs/_seed.json contains" in m and "stale club_id" in m
                for m in errs
            ),
            errs,
        )

    def test_18_verified_legal_name_duplicates_merged_in_catalog(self):
        from scripts.alias_utils import canonicalize_club_key

        with open(os.path.join(PROJECT_ROOT, "all_clubs.json"), encoding="utf-8") as f:
            all_clubs = json.load(f)
        by_id = {str(c["club_id"]): c for c in all_clubs}

        verified_merges = [
            (
                "609",
                "Cruzeiro",
                "custom:club:cruzeiro-esporte-clube",
                "Cruzeiro Esporte Clube",
                174550000,
            ),
            ("537", "Botafogo", "custom:club:s-a-f-botafogo", "S. A. F. Botafogo", 136550000),
            (
                "265",
                "Panathinaikos",
                "custom:club:panathinaikos-athlitikos-omilos",
                "Panathinaikos Athlitikos Omilos",
                108975000,
            ),
            ("1804", "Toluca", "custom:club:deportivo-toluca", "Deportivo Toluca", 92800000),
            (
                "122",
                "Sturm Graz",
                "custom:club:sportklub-puntigamer-sturm-graz",
                "Sportklub Puntigamer Sturm Graz",
                65575000,
            ),
            ("2969", "Dijon", "custom:club:dijon-fco", "Dijon FCO", 14550000),
            (
                "114",
                "Besiktas",
                "custom:club:besiktas-jimnastik-kulubu",
                "Beşiktaş Jimnastik Kulübü",
                250000000,
            ),
            (
                "1023",
                "Palmeiras",
                "custom:club:sociedade-esportiva-palmeiras",
                "Sociedade Esportiva Palmeiras",
                300000000,
            ),
            (
                "614",
                "Flamengo",
                "custom:club:clube-de-regatas-do-flamengo",
                "Clube de Regatas do Flamengo",
                300000000,
            ),
            (
                "2700",
                "Anzhi",
                "custom:club:anzhi-makhachkala-2022",
                "Anzhi Makhachkala ( -2022)",
                12214600,
            ),
            ("1071", "Wigan", "custom:club:wigan-athletic", "Wigan Athletic", 6963500),
            (
                "339",
                "Dnipro",
                "custom:club:dnipro-dnipropetrovsk-2020",
                "Dnipro Dnipropetrovsk (-2020)",
                3475000,
            ),
            (
                "330",
                "Atlético-MG",
                "custom:club:clube-atletico-mineiro",
                "Clube Atlético Mineiro",
                89800000,
            ),
            (
                "679",
                "Athletico-PR",
                "custom:club:clube-atletico-paranaense",
                "Clube Atlético Paranaense",
                76185000,
            ),
            ("1465", "Estoril", "custom:club:gd-estoril-praia", "GD Estoril Praia", 76220000),
            (
                "2125",
                "EC Vitória",
                "custom:club:esporte-clube-vitoria",
                "Esporte Clube Vitória",
                48325000,
            ),
            ("159", "Red Star", "custom:club:red-star-belgrade", "Red Star Belgrade", 105750000),
            (
                "210",
                "Grêmio",
                "custom:club:gremio-foot-ball-porto-alegrense",
                "Grêmio Foot-Ball Porto Alegrense",
                200000000,
            ),
        ]

        with open(
            os.path.join(PROJECT_ROOT, "games", "catalog", "clubs", "_seed.json"),
            encoding="utf-8",
        ) as f:
            seed_rows = json.load(f)
        seed_names = {row[0] for row in seed_rows if isinstance(row, list) and row}

        for num_id, expected_name, custom_id, legal_name, min_mv in verified_merges:
            self.assertNotIn(
                custom_id, by_id, f"Custom duplicate {custom_id} still in all_clubs.json"
            )
            self.assertNotIn(
                legal_name, seed_names, f"Legal-name duplicate {legal_name!r} still in _seed.json"
            )
            self.assertIn(
                num_id,
                by_id,
                f"Numeric club {num_id} ({expected_name}) missing from all_clubs.json",
            )
            rec = by_id[num_id]
            self.assertEqual(rec["name"], expected_name)
            self.assertGreaterEqual(
                int(rec.get("market_value") or 0),
                min_mv,
                f"Expected {expected_name} ({num_id}) to retain higher market_value >= {min_mv}",
            )
            self.assertIn(
                legal_name,
                rec.get("aliases") or [],
                f"Expected legal name {legal_name!r} in aliases of {expected_name} ({num_id})",
            )

        # Atletico Madrid (#13) must not contain cross-club leak 'Atlético CP'
        self.assertIn("13", by_id)
        self.assertNotIn("Atlético CP", by_id["13"].get("aliases") or [])

        # Vitória FC must not collapse into EC Vitória
        self.assertNotEqual(
            canonicalize_club_key("Vitória FC"),
            canonicalize_club_key("EC Vitória"),
        )

    def test_id_first_club_crosswalk_maps_legal_names_to_numeric_ids(self):
        from unittest import mock
        from scripts import enrich_club_market_values as ecmv

        with tempfile.TemporaryDirectory() as tmpdir:
            clubs_csv = os.path.join(tmpdir, "clubs.csv")
            with open(clubs_csv, "w", encoding="utf-8", newline="") as f:
                f.write("club_id,name\n609,Cruzeiro Esporte Clube\n537,S. A. F. Botafogo\n")

            dest_csv = os.path.join(tmpdir, "daily_destination_games.csv")
            with open(dest_csv, "w", encoding="utf-8", newline="") as f:
                f.write(
                    "from_club_id,from_club_name,to_club_id,to_club_name\n"
                    "537,Botafogo,609,Cruzeiro\n"
                )

            def _fake_resolve(slug, fname):
                return clubs_csv if fname == "clubs.csv" else None

            with mock.patch.object(ecmv, "resolve_kaggle_dataset_file", side_effect=_fake_resolve):
                cw = ecmv._build_club_id_crosswalk(tmpdir)

            self.assertEqual(cw["by_norm"]["cruzeiro esporte clube"], (609, "Cruzeiro"))
            self.assertEqual(cw["by_norm"]["s a f botafogo"], (537, "Botafogo"))
            self.assertEqual(cw["by_id"][609]["name"], "Cruzeiro")
            self.assertIn("Cruzeiro Esporte Clube", cw["by_id"][609]["observed_names"])
            self.assertEqual(cw["by_id"][537]["name"], "Botafogo")
            self.assertIn("S. A. F. Botafogo", cw["by_id"][537]["observed_names"])

    def test_audit_master_entities_catches_legal_name_duplicates_and_cross_club_alias_leaks(self):
        from scripts.verify_daily_puzzles import PuzzleVerifier

        v = PuzzleVerifier(dry_run=True, fix_mode=False)
        v.all_players = []
        v.all_clubs = [
            {"club_id": 609, "name": "Cruzeiro", "market_value": 23011300},
            {
                "club_id": "custom:club:cruzeiro-esporte-clube",
                "name": "Cruzeiro Esporte Clube",
                "market_value": 174550000,
            },
            {
                "club_id": 13,
                "name": "Atletico Madrid",
                "market_value": 750000000,
                "aliases": ["Atlético CP"],
            },
            {
                "club_id": 2125,
                "name": "EC Vitória",
                "market_value": 48325000,
                "aliases": ["Vitória FC"],
            },
        ]
        v._get_career_db_entities = lambda: ({}, {}, {})
        v._club_catalog_dir = os.path.join(tempfile.gettempdir(), "__nonexistent_club_dir__")
        v.issues = []
        v.audit_master_entities()
        errs = [i["message"] for i in v.issues if i["severity"] == "ERROR"]

        self.assertTrue(
            any(
                "custom:club:cruzeiro-esporte-clube" in m and "collides with numeric" in m
                for m in errs
            ),
            errs,
        )
        self.assertTrue(
            any("cross-club alias leak 'Atlético CP'" in m for m in errs),
            errs,
        )
        self.assertTrue(
            any("cross-club alias leak 'Vitória FC'" in m for m in errs),
            errs,
        )

    def test_kv_mechelen_krc_mechelen_cross_club_alias_leak_guard(self):
        from scripts.alias_utils import canonicalize_club_key, is_cross_club_alias_leak

        self.assertTrue(is_cross_club_alias_leak("KV Mechelen", "KRC Mechelen"))
        self.assertTrue(is_cross_club_alias_leak("KRC Mechelen", "KV Mechelen"))
        self.assertNotEqual(
            canonicalize_club_key("KV Mechelen"),
            canonicalize_club_key("KRC Mechelen"),
        )

        with open(os.path.join(PROJECT_ROOT, "all_clubs.json"), encoding="utf-8") as f:
            all_clubs = json.load(f)
        kv_records = [c for c in all_clubs if c.get("name") == "KV Mechelen"]
        self.assertEqual(len(kv_records), 1)
        self.assertNotIn("KRC Mechelen", kv_records[0].get("aliases") or [])

    def test_html_entity_decoding_and_tier1_rejection(self):
        from scripts.alias_utils import (
            HTML_ENTITY_RE,
            canonicalize_club_name,
            filter_and_canonicalize_clubs,
            load_aliases_config,
        )
        from scripts.verify_daily_puzzles import PuzzleVerifier

        self.assertEqual(canonicalize_club_name("Acqua&amp;Sapone"), "Acqua&Sapone")
        self.assertEqual(canonicalize_club_name("Hanoi T&amp;T"), "Hanoi T&T")
        self.assertEqual(canonicalize_club_name("T&amp;T Hanoi"), "Hanoi T&T")

        cfg = load_aliases_config(PROJECT_ROOT)
        merged = filter_and_canonicalize_clubs(
            [
                {
                    "club_id": "custom:club:hanoi-t-and-amp-t",
                    "name": "Hanoi T&amp;T",
                    "market_value": 0,
                },
                {
                    "club_id": "custom:club:t-and-amp-t-hanoi",
                    "name": "T&amp;T Hanoi",
                    "market_value": 0,
                },
                {
                    "club_id": "custom:club:acqua-and-amp-sapone",
                    "name": "Acqua&amp;Sapone",
                    "market_value": 0,
                },
            ],
            cfg,
            as_objects=True,
        )
        by_name = {c["name"]: c for c in merged}
        self.assertIn("Hanoi T&T", by_name)
        self.assertNotIn("T&T Hanoi", by_name)
        self.assertIn("T&T Hanoi", by_name["Hanoi T&T"].get("aliases") or [])
        self.assertIn("Acqua&Sapone", by_name)
        for rec in merged:
            self.assertIsNone(HTML_ENTITY_RE.search(rec["name"]))
            for alias in rec.get("aliases") or []:
                self.assertIsNone(HTML_ENTITY_RE.search(alias))

        # Tier 1 audit_master_entities rejects raw HTML entities in club names and aliases
        v = PuzzleVerifier(dry_run=True, fix_mode=False)
        v.all_players = []
        v.all_clubs = [
            {
                "club_id": "custom:club:acqua-and-amp-sapone",
                "name": "Acqua&amp;Sapone",
                "market_value": 0,
            },
            {
                "club_id": "custom:club:sample-fc",
                "name": "Sample FC",
                "market_value": 0,
                "aliases": ["Sample &amp; Co"],
            },
        ]
        v._get_career_db_entities = lambda: ({}, {}, {})
        v._club_catalog_dir = os.path.join(tempfile.gettempdir(), "__nonexistent_club_dir__")
        v.issues = []
        v.audit_master_entities()
        errs = [i["message"] for i in v.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any("raw HTML entity in club name 'Acqua&amp;Sapone'" in m for m in errs), errs
        )
        self.assertTrue(any("raw HTML entity in alias 'Sample &amp; Co'" in m for m in errs), errs)

        # Live all_clubs.json and games/catalog/clubs/*.json contain zero raw HTML entities
        with open(os.path.join(PROJECT_ROOT, "all_clubs.json"), encoding="utf-8") as f:
            live_clubs = json.load(f)
        for c in live_clubs:
            self.assertIsNone(HTML_ENTITY_RE.search(c["name"]), f"HTML entity in {c['name']!r}")
            for a in c.get("aliases") or []:
                self.assertIsNone(
                    HTML_ENTITY_RE.search(a), f"HTML entity in alias {a!r} of {c['name']!r}"
                )

        shard_dir = os.path.join(PROJECT_ROOT, "games", "catalog", "clubs")
        for fname in os.listdir(shard_dir):
            if not fname.endswith(".json") or fname == "_manifest.json":
                continue
            with open(os.path.join(shard_dir, fname), encoding="utf-8") as f:
                rows = json.load(f)
            for row in rows:
                if isinstance(row, list) and row:
                    self.assertIsNone(
                        HTML_ENTITY_RE.search(str(row[0])), f"HTML entity in {fname}: {row[0]!r}"
                    )

    def test_23_verified_split_clubs_and_20_token_swap_pairs_merged(self):
        with open(os.path.join(PROJECT_ROOT, "all_clubs.json"), encoding="utf-8") as f:
            all_clubs = json.load(f)
        by_id = {str(c["club_id"]): c for c in all_clubs}
        by_name = {c["name"]: c for c in all_clubs}

        # Numeric Transfermarkt IDs preserved for merged split-identity clubs
        numeric_expected = {
            "1091": ("PAOK", 104725000),
            "2441": ("AEK Athens", 101600000),
            "7633": ("UNAM Pumas", 55433400),
            "301": ("FCSB", 40446000),
            "159": ("Red Star", 105750000),
            "2282": ("Club Brugge", 75602400),
            "189": ("Boca Juniors", 250000000),
            "11854": ("Junior", 20295500),
            "715": ("Bohemians 1905", 239000),
            "527": ("Lausanne-Sport", 4398000),
        }
        for cid, (expected_name, min_mv) in numeric_expected.items():
            self.assertIn(cid, by_id, f"Numeric club_id {cid} ({expected_name}) missing")
            self.assertEqual(by_id[cid]["name"], expected_name)
            self.assertGreaterEqual(int(by_id[cid].get("market_value") or 0), min_mv)

        # Duplicate custom IDs removed across all 23 split clubs and 20 token-swap pairs
        removed_ids = [
            "custom:club:panthessalonikios-athlitikos-omilos-konstantinoupoliton",
            "custom:club:paok-salonika",
            "custom:club:paok-saloniki",
            "custom:club:athlitiki-enosi-konstantinoupoleos",
            "custom:club:aek",
            "custom:club:esporte-clube-bahia",
            "custom:club:deportivo-guadalajara",
            "custom:club:pumas-unam",
            "custom:club:pumas",
            "custom:club:unam",
            "custom:club:fotbal-fcsb-sa",
            "custom:club:steaua-bucharest",
            "custom:club:steaua-bucuresti",
            "custom:club:fudbalski-klub-crvena-zvezda-beograd",
            "custom:club:brugge-koninklijke-voetbalvereniging",
            "custom:club:cercle-brugge-koninklijke-sportvereniging",
            "custom:club:yellow-red-koninklijke-voetbalclub-mechelen",
            "custom:club:atletico-boca-juniors",
            "custom:club:atletico-junior",
            "custom:club:associacao-chapecoense-de-futebol",
            "custom:club:genclerbirligi-spor-kulubu",
            "custom:club:athlitiki-enosi-larisas",
            "custom:club:athlitiki-enosi-kifisias",
            "custom:club:kifisia",
            "custom:club:asociatia-fotbal-uta-arad",
            "custom:club:banik-ostrava-a-s",
            "custom:club:bohemians-praha-1905-a-s",
            "custom:club:football-club-lausanne-sport",
            "custom:club:sport-lausanne",
            "custom:club:t-and-amp-t-hanoi",
            "custom:club:1928-bucaspor",
            "custom:club:bb-ankara",
            "custom:club:1926-polatli",
            "custom:club:1928-buca",
            "custom:club:salzburg-a",
            "custom:club:belediye-batman",
            "custom:club:bb-erzurum",
            "custom:club:belediye-bingol",
            "custom:club:bld-derince",
            "custom:club:brasov-sr",
            "custom:club:nueva-ciudad",
            "custom:club:grande-rio",
            "custom:club:m-st-martin",
            "custom:club:mtsop-metallurg",
            "custom:club:slavonac-nk",
            "custom:club:s-novi-grad",
            "custom:club:uag-tecos",
        ]
        for cid in removed_ids:
            self.assertNotIn(
                cid, by_id, f"Split/swap duplicate {cid} still present in all_clubs.json"
            )

        # City rivals remain distinct
        self.assertIn("Club Brugge", by_name)
        self.assertIn("Cercle Brugge", by_name)
        self.assertIn("KV Mechelen", by_name)

    def test_canonicalize_club_token_and_lp_club_catalog_validation(self):
        from scripts.verify_daily_puzzles import PuzzleVerifier

        v = PuzzleVerifier(dry_run=True, fix_mode=False)
        v.all_clubs = [
            {
                "club_id": 999999,
                "name": "Example Athletic",
                "market_value": 50000000,
                "aliases": ["Example Ath. Club"],
            },
            {
                "club_id": "custom:club:lodz-sample",
                "name": "Lodz Sample",
                "market_value": 1000000,
            },
        ]

        # Exact canonical name in all_clubs.json -> is_non_canonical=False
        self.assertEqual(
            v._canonicalize_club_token("Example Athletic"), ("Example Athletic", False)
        )
        # Catalog alias not in aliases_config.json -> resolves to canonical with is_non_canonical=True
        self.assertEqual(
            v._canonicalize_club_token("Example Ath. Club"), ("Example Athletic", True)
        )
        # Normalized diacritic variant of catalog name -> resolves to canonical with is_non_canonical=True
        self.assertEqual(v._canonicalize_club_token("Łódź Sample"), ("Lodz Sample", True))
        # Unknown club not in catalog -> returns unchanged, and _check_lp_club catches it
        self.assertEqual(
            v._canonicalize_club_token("Totally Unknown Rovers"), ("Totally Unknown Rovers", False)
        )

        with tempfile.TemporaryDirectory() as tmpdir:
            pack_dir = os.path.join(tmpdir, "games", "league-packs", "test-league", "top_scorers")
            os.makedirs(pack_dir, exist_ok=True)
            with open(os.path.join(pack_dir, "c0.json"), "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "puzzles": [
                            {
                                "id": "p1",
                                "data": {
                                    "scorers": [
                                        {"player_name": "P1", "club_name": "Example Ath. Club"},
                                        {
                                            "player_name": "P2",
                                            "club_name": "Totally Unknown Rovers",
                                        },
                                    ]
                                },
                            }
                        ]
                    },
                    f,
                )
            v.issues = []
            v.audit_league_packs(root_dir=tmpdir)
            errs = [i["message"] for i in v.issues if i["severity"] == "ERROR"]
            self.assertTrue(
                any(
                    "non-canonical club_name 'Example Ath. Club' (expected 'Example Athletic')" in m
                    for m in errs
                ),
                errs,
            )
            self.assertTrue(
                any(
                    "uncatalogued club_name 'Totally Unknown Rovers' missing from all_clubs.json"
                    in m
                    for m in errs
                ),
                errs,
            )


if __name__ == "__main__":
    unittest.main()
