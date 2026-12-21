"""
test_trivia_and_answer_hubs.py — Verification Suite for Curated Bilingual Trivia Banks
and Spoiler-Safe Yesterday Answer Hubs (/trivia/, /es/trivia/, /answers/, /es/respuestas/).
"""

import json
import pathlib
import re
import sys
import unittest
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta

REPO_ROOT = pathlib.Path(__file__).resolve().parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import fetch_daily
from scripts import build_trivia_and_answers

SITE_ORIGIN = "https://playmaker.best"

HUB_SPECS = [
    ("trivia/index.html", "en", "/trivia/", "/trivia/", "/es/trivia/"),
    ("es/trivia/index.html", "es", "/es/trivia/", "/trivia/", "/es/trivia/"),
    ("answers/index.html", "en", "/answers/", "/answers/", "/es/respuestas/"),
    ("es/respuestas/index.html", "es", "/es/respuestas/", "/answers/", "/es/respuestas/"),
]


def _extract_json_ld_graph(html: str):
    match = re.search(r'<script\s+type="application/ld\+json">(.*?)</script>', html, flags=re.S)
    assert match is not None, "Missing application/ld+json script"
    parsed = json.loads(match.group(1).strip())
    return parsed.get("@graph", [])


class TestTriviaAndAnswerHubs(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.games = json.loads((REPO_ROOT / "games.json").read_text(encoding="utf-8"))
        cls.live_games = [g for g in cls.games if g.get("status") != "coming_soon"]

    def test_all_four_hub_files_exist_with_seo_jsonld_and_word_counts(self):
        for rel_path, lang, canon_path, en_path, es_path in HUB_SPECS:
            fpath = REPO_ROOT / rel_path
            self.assertTrue(fpath.exists(), f"Missing generated hub: {rel_path}")
            html = fpath.read_text(encoding="utf-8")

            # Canonical & bidirectional hreflang
            self.assertIn(f'<link rel="canonical" href="{SITE_ORIGIN}{canon_path}"/>', html)
            self.assertIn(
                f'<link rel="alternate" hreflang="en" href="{SITE_ORIGIN}{en_path}"/>', html
            )
            self.assertIn(
                f'<link rel="alternate" hreflang="es" href="{SITE_ORIGIN}{es_path}"/>', html
            )
            self.assertIn(
                f'<link rel="alternate" hreflang="x-default" href="{SITE_ORIGIN}{en_path}"/>', html
            )
            self.assertIn(f'<html class="dark" lang="{lang}">', html)

            # JSON-LD @graph contains CollectionPage, ItemList, BreadcrumbList, FAQPage
            graph = _extract_json_ld_graph(html)
            types = {node.get("@type") for node in graph}
            self.assertTrue(
                {"CollectionPage", "ItemList", "BreadcrumbList", "FAQPage"}.issubset(types),
                f"{rel_path} missing required JSON-LD types; found {types}",
            )

            # FAQPage entries valid
            faq_node = next(n for n in graph if n.get("@type") == "FAQPage")
            self.assertGreaterEqual(len(faq_node.get("mainEntity", [])), 4)
            for item in faq_node["mainEntity"]:
                self.assertEqual(item.get("@type"), "Question")
                self.assertTrue(item.get("name"))
                self.assertTrue(item.get("acceptedAnswer", {}).get("text"))

            # Static GEO direct-answer summary block strictly 134..167 words
            geo_match = re.search(
                r'<section id="geo-direct-answer"[^>]*>.*?<p[^>]*>(.*?)</p>',
                html,
                flags=re.S,
            )
            self.assertIsNotNone(geo_match, f"{rel_path} missing #geo-direct-answer block")
            geo_text = re.sub(r"<[^>]+>", " ", geo_match.group(1))
            geo_words = len(geo_text.split())
            self.assertGreaterEqual(
                geo_words, 134, f"{rel_path} GEO block too short: {geo_words} words"
            )
            self.assertLessEqual(
                geo_words, 167, f"{rel_path} GEO block too long: {geo_words} words"
            )

            # Total substantive content >= 1,500 words in <main>
            main_match = re.search(r"<main[^>]*>(.*?)</main>", html, flags=re.S)
            self.assertIsNotNone(main_match, f"{rel_path} missing <main>")
            main_text = re.sub(r"<[^>]+>", " ", main_match.group(1))
            total_words = len(re.findall(r"\b\w+\b", main_text))
            self.assertGreaterEqual(
                total_words, 1500, f"{rel_path} has only {total_words} words (< 1500)"
            )

            # All <details> accordions are closed by default
            self.assertNotRegex(
                html, r"<details\b[^>]*\bopen\b", f"{rel_path} has pre-opened <details>"
            )

    def test_trivia_banks_have_at_least_60_questions_grouped_by_difficulty_and_link_all_10_modes(
        self,
    ):
        for rel_path, lang in (("trivia/index.html", "en"), ("es/trivia/index.html", "es")):
            html = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
            # Difficulty sections present
            for tier_id in ("tier-easy", "tier-medium", "tier-hard"):
                self.assertIn(f'id="{tier_id}"', html, f"{rel_path} missing #{tier_id}")

            # At least 60 curated trivia question cards (Q1..Q60+)
            q_badges = re.findall(r">Q(\d+)\s*·", html)
            self.assertGreaterEqual(
                len(q_badges), 60, f"{rel_path} has only {len(q_badges)} trivia questions"
            )

            # Links to all live Playmaker game modes including Teammates (at least 3 HTML links)
            prefix = "/es/games/" if lang == "es" else "/games/"
            for g in self.live_games:
                self.assertIn(
                    f'href="{prefix}{g["id"]}.html"', html, f"{rel_path} missing link to {g['id']}"
                )
            teammates_links = re.findall(rf'href="{re.escape(prefix)}teammates\.html"', html)
            self.assertGreaterEqual(
                len(teammates_links),
                3,
                f"{rel_path} must include at least 3 HTML links to {prefix}teammates.html, found {len(teammates_links)}",
            )

    def _hub_base_date(self):
        answers_html = (REPO_ROOT / "answers/index.html").read_text(encoding="utf-8")
        m = re.search(r"Yesterday's Answers \((\d{4}-\d{2}-\d{2})\)", answers_html)
        if m:
            return datetime.strptime(m.group(1), "%Y-%m-%d").date() + timedelta(days=1)
        return datetime.today().date()

    def test_answer_hubs_cover_all_10_modes_and_7_day_archive_links(self):
        today_date = self._hub_base_date()
        pfn = build_trivia_and_answers._default_puzzle_for_offset(
            str(REPO_ROOT), base_date=today_date
        )
        for rel_path, lang in (("answers/index.html", "en"), ("es/respuestas/index.html", "es")):
            html = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
            prefix = "/es/games/" if lang == "es" else "/games/"

            self.assertIn('id="yesterday-answers"', html)
            self.assertIn('id="seven-day-solutions"', html)
            self.assertIn('id="seven-day-archive"', html)

            # Verify all 7 dated solution recap <details> blocks exist (d1 through d7)
            for d in range(1, 8):
                expected_date = (today_date - timedelta(days=d)).strftime("%Y-%m-%d")
                self.assertIn(
                    f'id="recap-d{d}"',
                    html,
                    f"{rel_path} missing 7-day dated recap accordion #recap-d{d}",
                )
                self.assertIn(
                    f'data-recap-date="{expected_date}"',
                    html,
                    f"{rel_path} missing UTC date {expected_date} on #recap-d{d}",
                )

            for g in self.live_games:
                gid = g["id"]
                p0, _ = pfn(0, g.get("launchDate", ""), game_id=gid)
                p1, _ = pfn(1, g.get("launchDate", ""), game_id=gid)
                if p1 is None:
                    continue
                self.assertIn(
                    f'href="{prefix}{gid}.html"', html, f"{rel_path} missing live CTA for {gid}"
                )
                for d in range(1, 8):
                    if p0 is not None and p0 - d < 1:
                        continue
                    rel_archive = f"{prefix.lstrip('/')}{gid}_d{d}.html"
                    if (REPO_ROOT / rel_archive).is_file():
                        self.assertIn(
                            f'href="{prefix}{gid}_d{d}.html"',
                            html,
                            f"{rel_path} missing archive link {gid}_d{d}.html",
                        )
                    else:
                        self.assertNotIn(
                            f'href="{prefix}{gid}_d{d}.html"',
                            html,
                            f"{rel_path} emitted dead archive link for missing file {rel_archive}",
                        )

            # Every emitted archive anchor on the answers hub must resolve to an existing file on disk
            emitted_archive_hrefs = set(
                re.findall(r'href="(/(?:es/)?games/[a-z0-9_]+_d[1-7]\.html)"', html)
            )
            self.assertTrue(emitted_archive_hrefs, f"{rel_path} emitted zero archive links")
            for href in sorted(emitted_archive_hrefs):
                disk_path = REPO_ROOT / href.lstrip("/")
                self.assertTrue(
                    disk_path.is_file(),
                    f"{rel_path} links to non-existent archive file: {href}",
                )

    def test_missing_archive_files_omit_dead_links_and_keep_solution_recaps(self):
        """Missing d1..d7 archive HTML files must produce href=None and non-linked plain-text cells."""
        import os
        import tempfile

        from scripts import build_content_hubs

        today_date = self._hub_base_date()
        pfn = build_trivia_and_answers._default_puzzle_for_offset(
            str(REPO_ROOT), base_date=today_date
        )
        with tempfile.TemporaryDirectory() as tmpdir:
            # Create only one archive file (top_transfers_d1.html) in EN and none in ES
            os.makedirs(os.path.join(tmpdir, "games"), exist_ok=True)
            with open(os.path.join(tmpdir, "games", "top_transfers_d1.html"), "w") as f:
                f.write("<html></html>")

            answers_data = build_trivia_and_answers.build_yesterday_answers_data(
                self.live_games, pfn, today_date, root_dir=tmpdir
            )
            en_html = build_trivia_and_answers.render_answers_hub(
                build_content_hubs, answers_data, lang="en"
            )
            es_html = build_trivia_and_answers.render_answers_hub(
                build_content_hubs, answers_data, lang="es"
            )

            self.assertIn('href="/games/top_transfers_d1.html"', en_html)
            self.assertNotIn('href="/games/top_transfers_d2.html"', en_html)
            self.assertNotIn('href="/es/games/top_transfers_d1.html"', es_html)
            self.assertEqual(
                re.findall(r'href="/es/games/[a-z0-9_]+_d[1-7]\.html"', es_html),
                [],
                "ES answers hub must emit zero archive links when no ES archive files exist",
            )
            # Solution recaps must still be preserved even when archive links are omitted
            self.assertIn('id="recap-d1"', en_html)
            self.assertIn('id="recap-d1"', es_html)

    def test_zero_overlap_with_today_day_offset_0_targets(self):
        """Automated verification confirming zero overlap between today's day_offset=0 targets and all 4 hubs."""
        today_date = self._hub_base_date()
        pfn = build_trivia_and_answers._default_puzzle_for_offset(
            str(REPO_ROOT), base_date=today_date
        )

        # Build the exact list of today's primary day_offset=0 puzzle targets
        today_primary_targets = {}
        for g in self.live_games:
            gid = g["id"]
            _p0, cid0 = pfn(0, g.get("launchDate", ""), game_id=gid)
            gd0, _ = fetch_daily.GAME_LOADERS[gid](cid0)
            if gid == "top_transfers":
                today_primary_targets[gid] = gd0.get("name", "")
            elif gid == "transfer_destination":
                today_primary_targets[gid] = gd0.get("player_name", "")
            elif gid == "top_scorers":
                today_primary_targets[gid] = gd0.get("name", "")
            elif gid == "club_connect":
                today_primary_targets[gid] = gd0.get("club", "")
            elif gid == "player_chain":
                today_primary_targets[gid] = gd0.get("target_player", "")
            elif gid == "played_with":
                today_primary_targets[gid] = gd0.get("mystery_player", "")
            elif gid == "passport_fc":
                today_primary_targets[gid] = gd0.get("club", "")
            elif gid == "this_and_that":
                today_primary_targets[gid] = (
                    f"{gd0.get('statement_a', '')} + {gd0.get('statement_b', '')}"
                )
            elif gid == "anyone_but":
                today_primary_targets[gid] = gd0.get("excluded_player", "")
            elif gid == "linem_up":
                today_primary_targets[gid] = gd0.get("clash_name", "")

        # Verify curated trivia bank has zero overlap with ANY day_offset=0 target or answer entity
        excl_ctx = build_trivia_and_answers.collect_today_exclusion_context(self.games, pfn)
        qs_by_diff = build_trivia_and_answers.build_curated_trivia_questions(
            str(REPO_ROOT), excl_ctx
        )
        all_qs = qs_by_diff["easy"] + qs_by_diff["medium"] + qs_by_diff["hard"]
        self.assertGreaterEqual(len(all_qs), 60)

        for rel_path in ("trivia/index.html", "es/trivia/index.html"):
            html_lower = (REPO_ROOT / rel_path).read_text(encoding="utf-8").lower()
            for gid, target in today_primary_targets.items():
                if not target or gid == "this_and_that":
                    continue
                self.assertNotIn(
                    target.lower(),
                    html_lower,
                    f"Today's day_offset=0 target '{target}' ({gid}) leaked into {rel_path}",
                )

        # Verify yesterday's answer hubs contain day_offset=1 puzzle numbers and never day_offset=0 targets
        for rel_path, lang in (("answers/index.html", "en"), ("es/respuestas/index.html", "es")):
            html = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
            cards_sec = re.search(
                r'<section id="yesterday-answers"[^>]*>(.*?)</section>', html, flags=re.S
            )
            self.assertIsNotNone(cards_sec)
            cards_html = cards_sec.group(1)
            articles = re.findall(r"<article\b[^>]*>.*?</article>", cards_html, flags=re.S)
            prefix = "/es/games/" if lang == "es" else "/games/"

            for g in self.live_games:
                gid = g["id"]
                p0, _ = pfn(0, g.get("launchDate", ""), game_id=gid)
                p1, _ = pfn(1, g.get("launchDate", ""), game_id=gid)
                mode_cards = [a.lower() for a in articles if f'href="{prefix}{gid}.html"' in a]
                if p1 is None:
                    self.assertEqual(
                        len(mode_cards),
                        0,
                        f"Expected 0 cards for launch-day game {gid} without a yesterday puzzle in {rel_path}",
                    )
                    continue
                self.assertEqual(len(mode_cards), 1, f"Expected 1 card for {gid} in {rel_path}")
                card_lower = mode_cards[0]
                if p1 is not None:
                    self.assertIn(
                        f"#{p1}",
                        card_lower,
                        f"Missing yesterday puzzle #{p1} for {gid} in {rel_path}",
                    )
                if p0 is not None and p0 != p1:
                    self.assertNotIn(
                        f"puzzle #{p0}",
                        card_lower,
                        f"Today's puzzle #{p0} leaked for {gid} in {rel_path}",
                    )
                    self.assertNotIn(
                        f"(#{p0})",
                        card_lower,
                        f"Today's puzzle #{p0} leaked for {gid} in {rel_path}",
                    )

                target = today_primary_targets.get(gid, "")
                if not target or gid == "this_and_that":
                    continue
                if gid in ("top_transfers", "club_connect", "passport_fc"):
                    # Club/nation names (e.g. "England", "Chelsea", "Tottenham") can legitimately appear
                    # as a selling club or player nationality in yesterday's clues; verify this mode's
                    # primary answer (first <li>) and prompt (<p>) do not match today's day_offset=0 target.
                    first_li = re.search(r"<li\b[^>]*>(.*?)</li>", card_lower, flags=re.S)
                    if first_li:
                        self.assertNotIn(
                            target.lower(),
                            first_li.group(1),
                            f"Today's day_offset=0 target '{target}' ({gid}) matched primary answer in {rel_path}",
                        )
                    continue
                self.assertNotIn(
                    target.lower(),
                    card_lower,
                    f"Today's day_offset=0 target '{target}' ({gid}) appeared in its own yesterday card in {rel_path}",
                )

    def test_discovery_surfaces_sitemap_llms_robots_and_homepages(self):
        # sitemap.xml has 106 URLs including /leagues/, /es/ligas/, all 4 hubs, 12 bilingual game modes, 24 curated League x Mode pages, and 12 bilingual guides
        tree = ET.parse(REPO_ROOT / "sitemap.xml")
        ns = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}
        locs = [el.text.strip() for el in tree.findall("sm:url/sm:loc", ns)]
        self.assertEqual(len(locs), 106)
        for path in ("/trivia/", "/es/trivia/", "/answers/", "/es/respuestas/"):
            self.assertIn(f"{SITE_ORIGIN}{path}", locs)

        # llms.txt lists all 4 new hubs
        llms = (REPO_ROOT / "llms.txt").read_text(encoding="utf-8")
        for path in ("/trivia/", "/es/trivia/", "/answers/", "/es/respuestas/"):
            self.assertIn(f"{SITE_ORIGIN}{path}", llms)

        # robots.txt explicitly allows all 4 new hubs
        robots = (REPO_ROOT / "robots.txt").read_text(encoding="utf-8")
        for path in ("/trivia/", "/es/trivia/", "/answers/", "/es/respuestas/"):
            self.assertIn(f"Allow: {path}", robots)

        # index.html and es/index.html link the new hubs in below-the-fold grid & footer
        en_home = (REPO_ROOT / "index.html").read_text(encoding="utf-8")
        es_home = (REPO_ROOT / "es/index.html").read_text(encoding="utf-8")
        self.assertIn('href="/trivia/"', en_home)
        self.assertIn('href="/answers/"', en_home)
        self.assertIn('href="/es/trivia/"', es_home)
        self.assertIn('href="/es/respuestas/"', es_home)

    def test_no_leaked_internal_tokens_or_universal_var_overclaims(self):
        banned_tokens = ("supportsVar", "day_offset=", "_d1.html", "`")
        for rel in (
            "answers/index.html",
            "es/respuestas/index.html",
            "trivia/index.html",
            "es/trivia/index.html",
        ):
            raw = (REPO_ROOT / rel).read_text(encoding="utf-8")
            vis = re.sub(r"<script\b[^>]*>[\s\S]*?</script>", " ", raw, flags=re.IGNORECASE)
            vis = re.sub(r"<style\b[^>]*>[\s\S]*?</style>", " ", vis, flags=re.IGNORECASE)
            vis = re.sub(r"<!--[\s\S]*?-->", " ", vis)
            vis = re.sub(r"<[^>]+>", " ", vis)
            for tok in banned_tokens:
                self.assertNotIn(
                    tok,
                    vis,
                    f"Visible HTML in {rel} leaked internal token {tok!r}",
                )

        es_answers = (REPO_ROOT / "es/respuestas/index.html").read_text(encoding="utf-8")
        self.assertNotIn("botón de apelación VAR integrado en cada modo", es_answers)
        self.assertIn("modos de respuesta fija", es_answers)


if __name__ == "__main__":
    unittest.main()
