"""
test_dataset_claims_parity.py — CSV-to-Copy Dataset Claims Parity Suite
=======================================================================
Parses daily_scorers_games.csv, daily_destination_games.csv, and
daily_linem_up_games.csv to enforce factual alignment across all English
and Spanish SEO/GEO surfaces:

1. Top Scorers: Reject national-team or all-time Top Scorers claims when
   daily_scorers_games.csv contains zero all-time or national team targets.
2. Transfer Destination: Reject €1M+ only claims across EN/ES surfaces
   (including when daily_destination_games.csv contains zero-fee or sub-1M rows).
3. Serie A Hub: Reject plural Serie A derby lineup claims across
   leagues/serie-a/index.html and es/ligas/serie-a/index.html when
   daily_linem_up_games.csv contains fewer than 2 IT1 matches.
4. GEO-ANALYSIS.md: Verify the audit document reflects the current 10-mode
   bilingual architecture and removes the stale September 22, 2026 6-game summary.
"""

import csv
import glob
import json
import os
import re
import unittest

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _read_text(rel_path):
    with open(os.path.join(ROOT_DIR, rel_path), encoding="utf-8") as f:
        return f.read()


def _get_hub_and_guide_rel_paths():
    patterns = [
        os.path.join(ROOT_DIR, "leagues", "*", "index.html"),
        os.path.join(ROOT_DIR, "es", "ligas", "*", "index.html"),
        os.path.join(ROOT_DIR, "guides", "*", "index.html"),
        os.path.join(ROOT_DIR, "es", "guias", "*", "index.html"),
    ]
    paths = []
    for pattern in patterns:
        for abs_path in sorted(glob.glob(pattern)):
            paths.append(os.path.relpath(abs_path, ROOT_DIR))
    return paths


def _strip_non_jsonld_scripts_and_suggestions(html_text):
    cleaned = re.sub(
        r"<!-- GEO:SUGGESTIONS_START -->[\s\S]*?<!-- GEO:SUGGESTIONS_END -->",
        "",
        html_text,
        flags=re.IGNORECASE,
    )
    cleaned = re.sub(
        r"<script(?![^>]*application/ld\+json)[^>]*>[\s\S]*?</script>",
        lambda m: "\n".join(line for line in m.group(0).splitlines() if "GAME_NOTE" in line),
        cleaned,
        flags=re.IGNORECASE,
    )
    return cleaned


class TestDatasetClaimsParity(unittest.TestCase):
    def test_top_scorers_claims_match_csv_scope(self):
        """Reject national-team or all-time Top Scorers claims when daily_scorers_games.csv has zero all-time or national team targets."""
        csv_path = os.path.join(ROOT_DIR, "daily_scorers_games.csv")
        self.assertTrue(os.path.exists(csv_path), "daily_scorers_games.csv must exist")

        seasonal_club_comp_re = re.compile(
            r"^(Premier League|La Liga|Serie A|Bundesliga|Ligue 1|"
            r"UEFA Champions League|UEFA Europa League)\s+\d{4}/\d{2}$"
        )
        targets = set()
        with open(csv_path, encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                target = (row.get("selected_target") or "").strip()
                if target:
                    targets.add(target)

        self.assertGreater(len(targets), 0, "daily_scorers_games.csv must contain targets")
        non_seasonal_targets = [t for t in targets if not seasonal_club_comp_re.match(t)]
        has_all_time_or_national = len(non_seasonal_targets) > 0

        if not has_all_time_or_national:
            with open(os.path.join(ROOT_DIR, "games.json"), encoding="utf-8") as f:
                games = json.load(f)
            with open(os.path.join(ROOT_DIR, "data", "seo_metadata.json"), encoding="utf-8") as f:
                seo_meta = json.load(f)

            ts_game = next(g for g in games if g["id"] == "top_scorers")
            ts_dedicated_surfaces = [
                ("games.json[top_scorers]", json.dumps(ts_game, ensure_ascii=False)),
                (
                    "data/seo_metadata.json[top_scorers]",
                    json.dumps(seo_meta["top_scorers"], ensure_ascii=False),
                ),
                (
                    "templates/top_scorers_template.html",
                    _strip_non_jsonld_scripts_and_suggestions(
                        _read_text("templates/top_scorers_template.html")
                    ),
                ),
                (
                    "games/top_scorers.html",
                    _strip_non_jsonld_scripts_and_suggestions(_read_text("games/top_scorers.html")),
                ),
                (
                    "es/games/top_scorers.html",
                    _strip_non_jsonld_scripts_and_suggestions(
                        _read_text("es/games/top_scorers.html")
                    ),
                ),
            ]

            shared_surfaces = [
                ("llms.txt", _read_text("llms.txt")),
                ("index.html", _read_text("index.html")),
                ("es/index.html", _read_text("es/index.html")),
            ]
            for rel in _get_hub_and_guide_rel_paths():
                shared_surfaces.append((rel, _read_text(rel)))

            forbidden_shared = [
                "all-time top scorers",
                "all-time or seasonal",
                "all-time club goalscorers",
                "all-time goalscoring records",
                "club, league, or national team",
                "club, liga o selección",
                "goleadores históricos",
                "national team leaderboard",
                "selección nacional destacada",
            ]
            for label, text in ts_dedicated_surfaces + shared_surfaces:
                lower = text.lower()
                for phrase in forbidden_shared:
                    self.assertNotIn(
                        phrase,
                        lower,
                        f"{label} contradicts daily_scorers_games.csv (0 all-time/national targets) with: '{phrase}'",
                    )

            forbidden_ts_only = [
                "all-time",
                "national team",
                "selección nacional",
            ]
            for label, text in ts_dedicated_surfaces:
                lower = text.lower()
                for phrase in forbidden_ts_only:
                    self.assertNotIn(
                        phrase,
                        lower,
                        f"{label} contradicts daily_scorers_games.csv with: '{phrase}'",
                    )

    def test_transfer_destination_claims_match_csv_fee_rules(self):
        """Enforce copy-to-CSV parity for Transfer Destination paid permanent transfer scope across EN/ES surfaces."""
        csv_path = os.path.join(ROOT_DIR, "daily_destination_games.csv")
        self.assertTrue(os.path.exists(csv_path), "daily_destination_games.csv must exist")

        total_rows = 0
        zero_or_sub_1m_rows = 0
        loan_rows = 0
        with open(csv_path, encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                total_rows += 1
                fee_raw = (row.get("transfer_fee") or "").strip()
                try:
                    fee_val = float(fee_raw) if fee_raw else 0.0
                except ValueError:
                    fee_val = 0.0
                if fee_val < 1_000_000:
                    zero_or_sub_1m_rows += 1
                if "loan" in (row.get("transfer_type") or "").strip().lower():
                    loan_rows += 1

        self.assertGreater(total_rows, 0, "daily_destination_games.csv must not be empty")

        with open(os.path.join(ROOT_DIR, "games.json"), encoding="utf-8") as f:
            games = json.load(f)
        with open(os.path.join(ROOT_DIR, "data", "seo_metadata.json"), encoding="utf-8") as f:
            seo_meta = json.load(f)

        td_game = next(g for g in games if g["id"] == "transfer_destination")
        surfaces = [
            ("games.json[transfer_destination]", json.dumps(td_game, ensure_ascii=False)),
            (
                "data/seo_metadata.json[transfer_destination]",
                json.dumps(seo_meta["transfer_destination"], ensure_ascii=False),
            ),
            (
                "templates/transfer_destination_template.html",
                _read_text("templates/transfer_destination_template.html"),
            ),
            ("games/transfer_destination.html", _read_text("games/transfer_destination.html")),
            (
                "es/games/transfer_destination.html",
                _read_text("es/games/transfer_destination.html"),
            ),
            ("llms.txt", _read_text("llms.txt")),
            ("llms-full.txt", _read_text("llms-full.txt")),
            ("index.html", _read_text("index.html")),
            ("es/index.html", _read_text("es/index.html")),
        ]
        for rel in _get_hub_and_guide_rel_paths():
            surfaces.append((rel, _read_text(rel)))

        if zero_or_sub_1m_rows == 0 and loan_rows == 0:
            # Paid-permanent-only CSV: reject claims that Transfer Destination includes free transfers or loans.
            forbidden_free_or_loan_claims = [
                "official senior transfers, free transfers, and loans",
                "official senior transfer, free transfer, and loan",
                "paid transfers, free transfers, and loans",
                "paid transfers, free transfers, and official senior loans",
                "paid transfers, free moves, and loans",
                "paid moves, free transfers, and loans",
                "all official senior transfers, loans, and career moves",
                "traspasos oficiales sénior, agentes libres y cesiones",
                "traspasos oficiales, agentes libres y cesiones",
                "traspasos pagados, agentes libres y cesiones",
                "traspasos pagados, cesiones y agentes libres",
                "traspaso sénior, fichaje libre y cesión",
                "todos los traspasos oficiales, cesiones y movimientos",
                "destino de fichaje incluye cesiones y agentes libres",
                "transfer destination includes loans and free moves",
            ]
            for label, text in surfaces:
                lower = text.lower()
                for phrase in forbidden_free_or_loan_claims:
                    self.assertNotIn(
                        phrase,
                        lower,
                        f"{label} falsely claims Transfer Destination includes free transfers/loans "
                        f"with '{phrase}' despite paid-only CSV (rows={total_rows}, sub-1M=0, loans=0)",
                    )

            # Verify core EN/ES Transfer Destination copy explicitly documents paid permanent transfers
            # and exclusion of loans and free transfers.
            for label, text in surfaces[:5]:
                lower = text.lower()
                if "es/games/" in label:
                    self.assertIn("traspasos sénior permanentes con coste", lower, label)
                    self.assertIn("excluy", lower, label)
                else:
                    self.assertIn("paid permanent senior transfers", lower, label)
                    self.assertIn("exclud", lower, label)

    def test_serie_a_hub_lineup_claims_match_csv_count(self):
        """Reject plural Serie A derby lineup claims when daily_linem_up_games.csv has fewer than 2 IT1 matches."""
        csv_path = os.path.join(ROOT_DIR, "daily_linem_up_games.csv")
        self.assertTrue(os.path.exists(csv_path), "daily_linem_up_games.csv must exist")

        it1_matches = []
        with open(csv_path, encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                comp = (row.get("competition") or "").strip().upper()
                comp_name = (row.get("competition_name") or "").strip().lower()
                if comp == "IT1" or comp_name == "serie-a":
                    it1_matches.append(row)

        self.assertGreaterEqual(
            len(it1_matches), 1, "Expected at least 1 IT1 match in daily_linem_up_games.csv"
        )

        if len(it1_matches) < 2:
            en_hub = _read_text("leagues/serie-a/index.html")
            es_hub = _read_text("es/ligas/serie-a/index.html")

            forbidden_en_plural = [
                "iconic milan derby lineups",
                "milan derbies",
                "serie a matches",
                "milan derby lineups",
            ]
            for phrase in forbidden_en_plural:
                self.assertNotIn(
                    phrase,
                    en_hub.lower(),
                    f"leagues/serie-a/index.html makes plural Serie A lineup claim '{phrase}' "
                    f"despite only {len(it1_matches)} IT1 match in daily_linem_up_games.csv",
                )

            forbidden_es_plural = [
                "alineaciones históricas",
                "derbis italianos",
                "duelos clásicos de la serie a",
            ]
            for phrase in forbidden_es_plural:
                self.assertNotIn(
                    phrase,
                    es_hub.lower(),
                    f"es/ligas/serie-a/index.html makes plural Serie A lineup claim '{phrase}' "
                    f"despite only {len(it1_matches)} IT1 match in daily_linem_up_games.csv",
                )

            # Verify CollectionPage JSON-LD description also contains zero plural claims
            for rel, html_text, forbidden in [
                ("leagues/serie-a/index.html", en_hub, forbidden_en_plural),
                ("es/ligas/serie-a/index.html", es_hub, forbidden_es_plural),
            ]:
                ld_matches = re.findall(
                    r'<script\s+type="application/ld\+json">([\s\S]*?)</script>',
                    html_text,
                    flags=re.IGNORECASE,
                )
                self.assertEqual(len(ld_matches), 1, f"{rel} must have 1 JSON-LD block")
                ld_data = json.loads(ld_matches[0])
                cp = next(n for n in ld_data["@graph"] if n.get("@type") == "CollectionPage")
                cp_desc = cp.get("description", "").lower()
                for phrase in forbidden:
                    self.assertNotIn(
                        phrase,
                        cp_desc,
                        f"{rel} CollectionPage JSON-LD description contains plural claim '{phrase}'",
                    )

            # Positive check: verified single IT1 match appears on both hubs
            self.assertIn("Inter Milan vs AC Milan", en_hub)
            self.assertIn("Inter Milan vs AC Milan", es_hub)

    def test_geo_analysis_reflects_current_architecture(self):
        """Verify GEO-ANALYSIS.md reflects the current live-mode bilingual architecture from games.json."""
        content = _read_text("GEO-ANALYSIS.md")
        lower = content.lower()
        games = json.loads(_read_text("games.json"))
        live_count = len([g for g in games if g.get("status") != "coming_soon"])

        self.assertNotIn(
            "september 22, 2026", lower, "GEO-ANALYSIS.md still has stale September 22, 2026 date"
        )
        self.assertNotIn("79/100", content, "GEO-ANALYSIS.md still has stale 79/100 score")
        self.assertNotIn(
            "all 6 games", lower, "GEO-ANALYSIS.md still references outdated 6-game inventory"
        )
        self.assertNotIn(
            "all 6 core puzzle games",
            lower,
            "GEO-ANALYSIS.md still references outdated 6-game inventory",
        )
        if live_count != 10:
            self.assertNotIn("10-mode", lower, "GEO-ANALYSIS.md still has stale 10-mode claim")
            self.assertNotIn(
                "10 live daily game modes",
                lower,
                "GEO-ANALYSIS.md still has stale 10 live modes claim",
            )

        self.assertIn(f"{live_count}-mode", lower)
        self.assertIn(f"{live_count} live daily game modes", lower)
        self.assertIn("Once Inicial", content)
        self.assertIn("Compañeros", content)
        self.assertIn("/es/", content)
        self.assertIn("/leagues/serie-a/", content)
        self.assertIn("/es/ligas/serie-a/", content)
        self.assertIn("test_dataset_claims_parity.py", content)

    def test_top_scorers_season_count_matches_csv_across_all_canonical_pages(self):
        """Derive exact Top Scorers season count and range from daily_scorers_games.csv and reject stale 13-season / 2012/13-2024/25 claims."""
        import xml.etree.ElementTree as ET

        csv_path = os.path.join(ROOT_DIR, "daily_scorers_games.csv")
        self.assertTrue(os.path.exists(csv_path), "daily_scorers_games.csv must exist")

        season_re = re.compile(r"(\d{4}/\d{2})$")
        seasons_by_comp = {}
        with open(csv_path, encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                target = (row.get("selected_target") or "").strip()
                m = season_re.search(target)
                if not m:
                    continue
                comp = target[: m.start()].strip()
                seasons_by_comp.setdefault(comp, set()).add(m.group(1))

        expected_comps = (
            "Premier League",
            "La Liga",
            "Serie A",
            "Bundesliga",
            "Ligue 1",
            "UEFA Champions League",
        )
        for comp in expected_comps:
            comp_seasons = sorted(seasons_by_comp.get(comp, set()))
            self.assertEqual(
                len(comp_seasons),
                14,
                f"Expected 14 seasons for {comp} in daily_scorers_games.csv, got {len(comp_seasons)}",
            )
            self.assertEqual(comp_seasons[0], "2012/13", f"{comp} start season mismatch")
            self.assertEqual(comp_seasons[-1], "2025/26", f"{comp} end season mismatch")

        stale_season_re = re.compile(
            r"\b13\s+(?:seasons|temporadas|Golden Boot|Pichichi|UCL|Capocannoniere|Torjägerkanone|scoring|campañas)\b"
            r"|2012/13\s*(?:[–-]|through|to|a|hasta|y)\s*2024/25",
            re.IGNORECASE,
        )

        site_url = "https://playmaker.best"
        tree = ET.parse(os.path.join(ROOT_DIR, "sitemap.xml"))
        ns = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}
        surfaces = [
            ("llms.txt", _read_text("llms.txt")),
            ("llms-full.txt", _read_text("llms-full.txt")),
        ]
        for u in tree.getroot().findall("sm:url", ns):
            loc = u.findtext("sm:loc", default="", namespaces=ns).strip()
            rel = loc.replace(site_url, "", 1).lstrip("/")
            if not rel or rel.endswith("/"):
                rel = f"{rel}index.html"
            surfaces.append((rel, _read_text(rel)))

        for label, text in surfaces:
            m = stale_season_re.search(text)
            self.assertIsNone(
                m,
                f"{label} contains stale 13-season / 2012/13–2024/25 claim '{m.group(0) if m else ''}' "
                f"contradicting daily_scorers_games.csv (14 seasons: 2012/13–2025/26)",
            )


if __name__ == "__main__":
    unittest.main()
