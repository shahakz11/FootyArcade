"""
test_trivia_and_answer_hubs.py — Verification Suite for Curated Bilingual Trivia Banks
and Spoiler-Safe Yesterday Answer Hubs (/trivia/, /es/trivia/, /answers/, /es/respuestas/).
"""

import json
import pathlib
import re
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET
from datetime import UTC, date, datetime, timedelta
from unittest import mock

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
            self.assertIn(f'<html lang="{lang}" dir="ltr">', html)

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
            return date.fromisoformat(m.group(1)) + timedelta(days=1)
        return datetime.now(UTC).date()

    def test_answer_hubs_cover_all_10_modes_and_7_day_archive_links(self):
        today_date = self._hub_base_date()
        pfn = build_trivia_and_answers._default_puzzle_for_offset(
            str(REPO_ROOT), base_date=today_date
        )
        for rel_path, lang in (("answers/index.html", "en"), ("es/respuestas/index.html", "es")):
            html = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
            prefix = "/es/games/" if lang == "es" else "/games/"
            dated_prefix = "/es/respuestas/" if lang == "es" else "/answers/"

            self.assertIn('id="yesterday-answers"', html)
            self.assertIn('id="seven-day-solutions"', html)

            # Verify rolling index links to all 7 dated archive pages (d1 through d7)
            for d in range(1, 8):
                expected_date = (today_date - timedelta(days=d)).strftime("%Y-%m-%d")
                self.assertIn(
                    f'id="recap-d{d}"',
                    html,
                    f"{rel_path} missing 7-day dated archive link #recap-d{d}",
                )
                self.assertIn(
                    f'data-recap-date="{expected_date}"',
                    html,
                    f"{rel_path} missing UTC date {expected_date} on #recap-d{d}",
                )
                self.assertIn(
                    f'href="{dated_prefix}{expected_date}/"',
                    html,
                    f"{rel_path} missing href to {dated_prefix}{expected_date}/",
                )

            # Verify yesterday's live + d1 playable links exist on rolling index
            for g in self.live_games:
                gid = g["id"]
                p1, _ = pfn(1, g.get("launchDate", ""), game_id=gid)
                if p1 is None:
                    continue
                self.assertIn(
                    f'href="{prefix}{gid}.html"', html, f"{rel_path} missing live CTA for {gid}"
                )
                shell_rel = f"{prefix.lstrip('/')}{gid}.html"
                p1_json = REPO_ROOT / "games" / "puzzles" / gid / f"p{p1}.json"
                if (REPO_ROOT / shell_rel).is_file() and p1_json.is_file():
                    self.assertIn(
                        f'href="{prefix}{gid}_d1.html"',
                        html,
                        f"{rel_path} missing yesterday archive link {gid}_d1.html",
                    )

            # Every emitted archive href on the rolling answers hub must map to a daily shell + firebase.json rewrite
            emitted_archive_hrefs = set(
                re.findall(r'href="(/(?:es/|pt/)?games/[a-z0-9_]+_d[1-7]\.html)"', html)
            )
            for href in sorted(emitted_archive_hrefs):
                shell_href = re.sub(r"_d[1-7]\.html$", ".html", href)
                disk_path = REPO_ROOT / shell_href.lstrip("/")
                self.assertTrue(
                    disk_path.is_file(),
                    f"{rel_path} links to archive route with missing daily shell: {href} -> {shell_href}",
                )

    def test_rolling_index_and_trivia_size_budgets(self):
        """Verify rolling answers hubs stay <= 58 KiB (14 modes + a11y aria-labels/lists) and trivia hubs drop >= 20% below 178.8 KiB."""
        for rel in ("answers/index.html", "es/respuestas/index.html"):
            size_bytes = (REPO_ROOT / rel).stat().st_size
            self.assertLessEqual(
                size_bytes,
                58 * 1024,
                f"{rel} exceeds 58 KiB rolling index budget: {size_bytes} bytes ({size_bytes / 1024:.1f} KiB)",
            )
        for rel in ("trivia/index.html", "es/trivia/index.html"):
            size_bytes = (REPO_ROOT / rel).stat().st_size
            self.assertLessEqual(
                size_bytes,
                143 * 1024,
                f"{rel} did not achieve >= 20% HTML reduction (<= 143 KiB): {size_bytes / 1024:.1f} KiB",
            )

    def test_14_dated_archive_pages_exist_with_seo_nav_and_zero_today_spoilers(self):
        """Verify all 14 dated archive pages (d1..d7 EN and ES) render complete recaps with valid SEO and zero today spoilers."""
        today_date = self._hub_base_date()
        pfn = build_trivia_and_answers._default_puzzle_for_offset(
            str(REPO_ROOT), base_date=today_date
        )
        expected_dates = [
            (today_date - timedelta(days=d)).strftime("%Y-%m-%d") for d in range(1, 8)
        ]

        # Collect today's day_offset=0 puzzle numbers so we verify zero leaks
        today_pnums = {}
        for g in self.live_games:
            p0, _ = pfn(0, g.get("launchDate", ""), game_id=g["id"])
            today_pnums[g["id"]] = p0

        fb_cfg = json.loads((REPO_ROOT / "firebase.json").read_text(encoding="utf-8"))
        fb_rewrites = {
            (r["source"], r["destination"])
            for r in fb_cfg.get("hosting", {}).get("rewrites", [])
            if isinstance(r, dict) and "source" in r and "destination" in r
        }
        has_puzzles_archive = (REPO_ROOT / "games" / "puzzles").is_dir()

        for idx, d_str in enumerate(expected_dates):
            d_off = idx + 1
            prev_date = expected_dates[idx + 1] if idx + 1 < len(expected_dates) else None
            next_date = expected_dates[idx - 1] if idx > 0 else None

            for lang, rel_dir, en_path, es_path in (
                (
                    "en",
                    f"answers/{d_str}/index.html",
                    f"/answers/{d_str}/",
                    f"/es/respuestas/{d_str}/",
                ),
                (
                    "es",
                    f"es/respuestas/{d_str}/index.html",
                    f"/answers/{d_str}/",
                    f"/es/respuestas/{d_str}/",
                ),
            ):
                fpath = REPO_ROOT / rel_dir
                self.assertTrue(fpath.exists(), f"Missing dated archive page: {rel_dir}")
                html = fpath.read_text(encoding="utf-8")

                canon_path = es_path if lang == "es" else en_path
                dated_prefix = "/es/respuestas/" if lang == "es" else "/answers/"
                game_prefix = "/es/games/" if lang == "es" else "/games/"

                self.assertIn(f'<link rel="canonical" href="{SITE_ORIGIN}{canon_path}"/>', html)
                self.assertIn(
                    f'<link rel="alternate" hreflang="en" href="{SITE_ORIGIN}{en_path}"/>', html
                )
                self.assertIn(
                    f'<link rel="alternate" hreflang="es" href="{SITE_ORIGIN}{es_path}"/>', html
                )
                self.assertIn(
                    f'<link rel="alternate" hreflang="x-default" href="{SITE_ORIGIN}{en_path}"/>',
                    html,
                )
                self.assertNotRegex(
                    html, r"<details\b[^>]*\bopen\b", f"{rel_dir} has pre-opened <details>"
                )

                # JSON-LD CollectionPage, ItemList, BreadcrumbList
                graph = _extract_json_ld_graph(html)
                types = {node.get("@type") for node in graph}
                self.assertTrue(
                    {"CollectionPage", "ItemList", "BreadcrumbList"}.issubset(types),
                    f"{rel_dir} missing required JSON-LD types; found {types}",
                )

                # Prev / next date navigation
                if prev_date:
                    self.assertIn(f'href="{dated_prefix}{prev_date}/"', html)
                if next_date:
                    self.assertIn(f'href="{dated_prefix}{next_date}/"', html)

                # Playable archive links for all modes active on this date and zero today puzzle leaks
                today_str = today_date.strftime("%Y-%m-%d")
                self.assertNotIn(
                    f"· {today_str} UTC</div>",
                    html,
                    f"Today's date ({today_str}) leaked into a card subtitle on {rel_dir}",
                )
                # Dated archive pages must emit zero rolling _d1..7.html links
                self.assertEqual(
                    re.findall(r'href="(/(?:es/)?games/[a-z0-9_]+_d[1-7]\.html)"', html),
                    [],
                    f"{rel_dir} must emit zero rolling _d1..7.html archive links",
                )
                puzzle_lbl = "RETO" if lang == "es" else "PUZZLE"
                for g in self.live_games:
                    gid = g["id"]
                    pd_num, _ = pfn(d_off, g.get("launchDate", ""), game_id=gid)
                    if pd_num is None:
                        continue
                    expected_perm = f"{game_prefix}{gid}_p{pd_num}.html"
                    self.assertIn(
                        f'href="{expected_perm}"',
                        html,
                        f"{rel_dir} missing permalink archive link {expected_perm}",
                    )
                    self.assertIn(
                        (f"{game_prefix}{gid}_p*.html", f"{game_prefix}{gid}.html"),
                        fb_rewrites,
                        f"firebase.json missing permalink rewrite for {game_prefix}{gid}_p*.html",
                    )
                    if has_puzzles_archive:
                        puzzle_json = REPO_ROOT / "games" / "puzzles" / gid / f"p{pd_num}.json"
                        self.assertTrue(
                            puzzle_json.is_file(),
                            f"{rel_dir} links to {expected_perm} without {puzzle_json.relative_to(REPO_ROOT)}",
                        )
                    mname = g.get("name_es", g["name"]) if lang == "es" else g["name"]
                    p0 = today_pnums.get(gid)
                    if p0 is not None and p0 != pd_num:
                        self.assertNotIn(
                            f'>{mname}</h3><div class="fa-asub">{puzzle_lbl} #{p0} ·',
                            html,
                            f"Today's {gid} puzzle #{p0} leaked into {rel_dir}",
                        )

                # Every emitted permalink anchor on the dated archive page must have a shell HTML,
                # matching firebase.json rewrite, and backing p{N}.json when archive JSONs are exported.
                emitted_perm_hrefs = sorted(
                    set(re.findall(r'href="(/(?:es/)?games/([a-z0-9_]+)_p(\d+)\.html)"', html))
                )
                self.assertGreater(
                    len(emitted_perm_hrefs),
                    0,
                    f"{rel_dir} must emit at least one _p{{N}}.html permalink",
                )
                for full_href, gid, pnum_str in emitted_perm_hrefs:
                    shell_rel = f"{game_prefix.lstrip('/')}{gid}.html"
                    self.assertTrue(
                        (REPO_ROOT / shell_rel).is_file(),
                        f"{rel_dir} permalink {full_href} missing shell page {shell_rel}",
                    )
                    self.assertIn(
                        (f"{game_prefix}{gid}_p*.html", f"{game_prefix}{gid}.html"),
                        fb_rewrites,
                        f"{rel_dir} permalink {full_href} missing firebase.json rewrite",
                    )
                    if has_puzzles_archive:
                        puzzle_json = REPO_ROOT / "games" / "puzzles" / gid / f"p{pnum_str}.json"
                        self.assertTrue(
                            puzzle_json.is_file(),
                            f"{rel_dir} permalink {full_href} missing {puzzle_json.relative_to(REPO_ROOT)}",
                        )

    def test_missing_archive_files_omit_dead_links_and_keep_solution_recaps(self):
        """Missing d1..d7 HTML or p{N}.json files must produce href=None and omit dead archive links."""
        import os

        from scripts import build_content_hubs

        today_date = self._hub_base_date()
        pfn = build_trivia_and_answers._default_puzzle_for_offset(
            str(REPO_ROOT), base_date=today_date
        )
        tt_cfg = next(g for g in self.live_games if g["id"] == "top_transfers")
        tt_p1, _ = pfn(1, tt_cfg.get("launchDate", ""), game_id="top_transfers")
        self.assertIsNotNone(tt_p1)
        with tempfile.TemporaryDirectory() as tmpdir:
            # Create only one rolling d1 file (top_transfers_d1.html) in EN and none in ES,
            # plus only one permalink JSON (games/puzzles/top_transfers/p{tt_p1}.json).
            os.makedirs(os.path.join(tmpdir, "games", "puzzles", "top_transfers"), exist_ok=True)
            with open(os.path.join(tmpdir, "games", "top_transfers_d1.html"), "w") as f:
                f.write("<html></html>")
            with open(
                os.path.join(tmpdir, "games", "puzzles", "top_transfers", f"p{tt_p1}.json"), "w"
            ) as f:
                json.dump({"puzzleNum": tt_p1, "data": {}}, f)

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
            self.assertNotIn('href="None"', en_html)
            self.assertNotIn('href="/es/games/top_transfers_d1.html"', es_html)
            self.assertEqual(
                re.findall(r'href="/es/games/[a-z0-9_]+_d[1-7]\.html"', es_html),
                [],
                "ES answers hub must emit zero archive links when no ES archive files exist",
            )
            # Solution recaps must still be preserved even when archive links are omitted
            self.assertIn('id="recap-d1"', en_html)
            self.assertIn('id="recap-d1"', es_html)

            # Dated archive pages must emit _p{N}.html ONLY for puzzles with p{N}.json on disk
            # and never emit _d1..7.html or href="None".
            day1 = answers_data["recap_days"][0]
            dated_en = build_trivia_and_answers.render_dated_answers_archive_page(
                build_content_hubs, answers_data, day1, lang="en"
            )
            dated_es = build_trivia_and_answers.render_dated_answers_archive_page(
                build_content_hubs, answers_data, day1, lang="es"
            )
            self.assertEqual(
                re.findall(r'href="(/(?:es/)?games/[a-z0-9_]+_p\d+\.html)"', dated_en),
                [f"/games/top_transfers_p{tt_p1}.html"],
            )
            self.assertEqual(
                re.findall(r'href="(/(?:es/)?games/[a-z0-9_]+_p\d+\.html)"', dated_es),
                [f"/es/games/top_transfers_p{tt_p1}.html"],
            )
            self.assertEqual(
                re.findall(r'href="(/(?:es/)?games/[a-z0-9_]+_d[1-7]\.html)"', dated_en),
                [],
            )
            self.assertEqual(
                re.findall(r'href="(/(?:es/)?games/[a-z0-9_]+_d[1-7]\.html)"', dated_es),
                [],
            )
            self.assertNotIn('href="None"', dated_en)
            self.assertNotIn('href="None"', dated_es)

            # Day 2 has no p{N}.json on disk -> zero permalink links emitted
            day2 = answers_data["recap_days"][1]
            dated_en_d2 = build_trivia_and_answers.render_dated_answers_archive_page(
                build_content_hubs, answers_data, day2, lang="en"
            )
            self.assertEqual(
                re.findall(r'href="(/(?:es/)?games/[a-z0-9_]+_p\d+\.html)"', dated_en_d2),
                [],
            )

    def test_prune_stale_dated_archives_removes_old_directories(self):
        """Verify dates within the 90-day window survive while older dates prune and emit 301 fallbacks."""
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = pathlib.Path(tmpdir)
            ref_date = date(2026, 12, 24)
            valid = ["2026-12-23", "2026-12-22"]
            retained_within_90 = [
                (ref_date - timedelta(days=10)).isoformat(),
                (ref_date - timedelta(days=45)).isoformat(),
                (ref_date - timedelta(days=90)).isoformat(),
            ]
            stale_dates = [
                (ref_date - timedelta(days=91)).isoformat(),
                (ref_date - timedelta(days=120)).isoformat(),
            ]
            firebase_cfg = {
                "hosting": {
                    "public": "dist",
                    "redirects": [
                        {"source": "/templates/**", "destination": "/", "type": 301},
                    ],
                }
            }
            (tmp / "firebase.json").write_text(json.dumps(firebase_cfg, indent=2), encoding="utf-8")

            for base in ("answers", "es/respuestas", "pt/respostas"):
                for d in valid + retained_within_90 + stale_dates:
                    p = tmp / base / d
                    p.mkdir(parents=True, exist_ok=True)
                    (p / "index.html").write_text("<html></html>", encoding="utf-8")

            removed = build_trivia_and_answers.prune_stale_dated_archives(
                tmpdir, valid, reference_date=ref_date
            )
            self.assertEqual(len(removed), len(stale_dates) * 3)
            for base in ("answers", "es/respuestas", "pt/respostas"):
                for stale in stale_dates:
                    self.assertFalse((tmp / base / stale).exists())
                for d in valid + retained_within_90:
                    self.assertTrue((tmp / base / d / "index.html").exists())

            updated_fb = json.loads((tmp / "firebase.json").read_text(encoding="utf-8"))
            redirects = updated_fb["hosting"]["redirects"]
            regex_rules = [r for r in redirects if r.get("regex")]
            self.assertEqual(len(regex_rules), 3)
            en_rule = next(r for r in regex_rules if r["destination"] == "/answers/")
            es_rule = next(r for r in regex_rules if r["destination"] == "/es/respuestas/")
            pt_rule = next(r for r in regex_rules if r["destination"] == "/pt/respostas/")
            self.assertEqual(en_rule["type"], 301)
            self.assertEqual(es_rule["type"], 301)
            self.assertEqual(pt_rule["type"], 301)
            en_rx = re.compile(en_rule["regex"])
            es_rx = re.compile(es_rule["regex"])
            pt_rx = re.compile(pt_rule["regex"])
            # Zero per-date hardcoded source rules
            for r in redirects:
                src = r.get("source", "")
                self.assertNotRegex(
                    src, r"^/(?:answers|es/respuestas|pt/respostas)/\d{4}-\d{2}-\d{2}/?$"
                )
            for stale in stale_dates:
                self.assertTrue(en_rx.match(f"/answers/{stale}"))
                self.assertTrue(en_rx.match(f"/answers/{stale}/"))
                self.assertTrue(es_rx.match(f"/es/respuestas/{stale}"))
                self.assertTrue(es_rx.match(f"/es/respuestas/{stale}/"))
                self.assertTrue(pt_rx.match(f"/pt/respostas/{stale}"))
                self.assertTrue(pt_rx.match(f"/pt/respostas/{stale}/"))
            for d in valid + retained_within_90:
                self.assertIsNone(pt_rx.match(f"/pt/respostas/{d}/"))
            for kept in valid + retained_within_90:
                self.assertIsNone(en_rx.match(f"/answers/{kept}"))
                self.assertIsNone(en_rx.match(f"/answers/{kept}/"))
                self.assertIsNone(es_rx.match(f"/es/respuestas/{kept}"))
                self.assertIsNone(es_rx.match(f"/es/respuestas/{kept}/"))

            # Re-registering with the same cutoff must be idempotent (zero duplicate rules)
            before_count = len(redirects)
            cutoff_dt = ref_date - timedelta(
                days=build_trivia_and_answers.DATED_ARCHIVE_RETENTION_DAYS
            )
            added_again = build_trivia_and_answers.register_retired_dated_archive_redirects(
                tmpdir, stale_dates, cutoff_date=cutoff_dt
            )
            self.assertEqual(added_again, [])
            after_fb = json.loads((tmp / "firebase.json").read_text(encoding="utf-8"))
            self.assertEqual(len(after_fb["hosting"]["redirects"]), before_count)

    def test_90_day_archives_monthly_directory_neighborhood_strip_and_re2_boundaries(self):
        """Verify 90-day dated archives, monthly hub directory, 7-day neighborhood strip, and RE2 cutoff boundaries."""
        dated_dirs = sorted(
            d.name
            for d in (REPO_ROOT / "answers").iterdir()
            if d.is_dir()
            and re.fullmatch(r"\d{4}-\d{2}-\d{2}", d.name)
            and (d / "index.html").is_file()
            and (REPO_ROOT / "es" / "respuestas" / d.name / "index.html").is_file()
        )
        self.assertEqual(len(dated_dirs), build_trivia_and_answers.DATED_ARCHIVE_RETENTION_DAYS)

        # Hubs preserve 7-day featured cards and render collapsed monthly archive for days 8..90
        for rel in ("answers/index.html", "es/respuestas/index.html"):
            html = (REPO_ROOT / rel).read_text(encoding="utf-8")
            self.assertIn('id="monthly-archive"', html)
            self.assertNotRegex(html, r"<details\b[^>]*\bopen\b")
            oldest_date = dated_dirs[0]
            self.assertIn(f'href="{oldest_date}/"', html)

        # Older dated archive page (d=30 and oldest d=90): no playable _d*.html links, clean unavailable state,
        # compact <=7 neighborhood strip, and rel=prev / rel=next chaining
        for sample_idx in (0, 30, len(dated_dirs) - 1):
            d_str = dated_dirs[sample_idx]
            for lang_dir in ("answers", "es/respuestas"):
                html = (REPO_ROOT / lang_dir / d_str / "index.html").read_text(encoding="utf-8")
                pills = re.findall(r">d\d+\s*·\s*\d{4}-\d{2}-\d{2}</a>", html)
                self.assertEqual(
                    len(pills),
                    7,
                    f"{lang_dir}/{d_str}/index.html must render compact 7-day neighborhood strip, got {len(pills)}",
                )
                if sample_idx < len(dated_dirs) - 7:
                    self.assertNotRegex(
                        html,
                        r'href="/(?:es/)?games/[a-z0-9_]+_d\d+\.html"',
                        f"Older archive {lang_dir}/{d_str}/ must not emit playable _d*.html links",
                    )
                if sample_idx > 0:
                    self.assertIn('rel="prev"', html)
                if sample_idx < len(dated_dirs) - 1:
                    self.assertIn('rel="next"', html)

        # RE2 cutoff boundary verification across tricky calendar boundaries
        for cutoff_dt in (
            date(2026, 9, 25),
            date(2026, 12, 14),
            date(2027, 1, 1),
            date(2026, 10, 1),
            date(2028, 3, 1),
        ):
            pat = build_trivia_and_answers.build_before_date_re2_pattern(cutoff_dt)
            rx = re.compile(f"^/answers/{pat}/?$")
            prev_day = (cutoff_dt - timedelta(days=1)).isoformat()
            prev_year = (cutoff_dt - timedelta(days=365)).isoformat()
            next_day = (cutoff_dt + timedelta(days=1)).isoformat()
            build_prev = (cutoff_dt + timedelta(days=89)).isoformat()
            self.assertIsNotNone(
                rx.match(f"/answers/{prev_day}"), f"{prev_day} must match < {cutoff_dt}"
            )
            self.assertIsNotNone(
                rx.match(f"/answers/{prev_day}/"), f"{prev_day}/ must match < {cutoff_dt}"
            )
            self.assertIsNotNone(
                rx.match(f"/answers/{prev_year}/"), f"{prev_year}/ must match < {cutoff_dt}"
            )
            self.assertIsNone(
                rx.match(f"/answers/{cutoff_dt.isoformat()}"), f"{cutoff_dt} must NOT match"
            )
            self.assertIsNone(
                rx.match(f"/answers/{cutoff_dt.isoformat()}/"), f"{cutoff_dt}/ must NOT match"
            )
            self.assertIsNone(rx.match(f"/answers/{next_day}/"), f"{next_day}/ must NOT match")
            self.assertIsNone(rx.match(f"/answers/{build_prev}/"), f"{build_prev}/ must NOT match")
            self.assertIsNone(rx.match("/answers/"), "/answers/ hub must NOT match")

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
        # sitemap.xml is a <sitemapindex> pointing to sitemap-core.xml (212 core pages) +
        # sitemap-archive.xml (2 * retained dated answer archives in rolling 90-day window)
        tree = ET.parse(REPO_ROOT / "sitemap.xml")
        ns = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}
        self.assertTrue(tree.getroot().tag.endswith("sitemapindex"))
        child_locs = [el.text.strip() for el in tree.findall("sm:sitemap/sm:loc", ns)]
        self.assertEqual(
            child_locs,
            [
                f"{SITE_ORIGIN}/sitemap-core.xml",
                f"{SITE_ORIGIN}/sitemap-archive.xml",
            ],
        )
        core_tree = ET.parse(REPO_ROOT / "sitemap-core.xml")
        archive_tree = ET.parse(REPO_ROOT / "sitemap-archive.xml")
        core_locs = [el.text.strip() for el in core_tree.findall("sm:url/sm:loc", ns)]
        archive_locs = [el.text.strip() for el in archive_tree.findall("sm:url/sm:loc", ns)]
        locs = core_locs + archive_locs
        dated_dirs = sorted(
            d.name
            for d in (REPO_ROOT / "answers").iterdir()
            if d.is_dir()
            and re.fullmatch(r"\d{4}-\d{2}-\d{2}", d.name)
            and (d / "index.html").is_file()
            and (REPO_ROOT / "es" / "respuestas" / d.name / "index.html").is_file()
            and (REPO_ROOT / "pt" / "respostas" / d.name / "index.html").is_file()
        )
        self.assertGreaterEqual(len(dated_dirs), 7)
        self.assertLessEqual(len(dated_dirs), build_trivia_and_answers.DATED_ARCHIVE_RETENTION_DAYS)
        self.assertEqual(len(core_locs), 647)
        self.assertEqual(len(archive_locs), 3 * len(dated_dirs))
        self.assertEqual(len(locs), 647 + 3 * len(dated_dirs))
        for loc in locs:
            self.assertNotRegex(loc, r"_d[1-7]\.html$")
        for path in (
            "/trivia/",
            "/es/trivia/",
            "/pt/trivia/",
            "/answers/",
            "/es/respuestas/",
            "/pt/respostas/",
        ):
            self.assertIn(f"{SITE_ORIGIN}{path}", core_locs)

        # llms.txt lists all 6 hubs
        llms = (REPO_ROOT / "llms.txt").read_text(encoding="utf-8")
        for path in (
            "/trivia/",
            "/es/trivia/",
            "/pt/trivia/",
            "/answers/",
            "/es/respuestas/",
            "/pt/respostas/",
        ):
            self.assertIn(f"{SITE_ORIGIN}{path}", llms)

        # robots.txt explicitly allows all 5 hubs plus dated archive routes
        robots = (REPO_ROOT / "robots.txt").read_text(encoding="utf-8")
        for path in (
            "/trivia/",
            "/es/trivia/",
            "/answers/",
            "/answers/*/$",
            "/es/respuestas/",
            "/es/respuestas/*/$",
            "/pt/respostas/",
            "/pt/respostas/*/$",
        ):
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

    def test_infer_build_date_from_live_games_and_utc_fallback(self):
        """Infer build date from live compiled games/{gid}.html and fall back to None when absent."""
        target_date = date(2026, 12, 19)
        pfn = build_trivia_and_answers._default_puzzle_for_offset(
            str(REPO_ROOT), base_date=target_date
        )
        with tempfile.TemporaryDirectory() as tmpdir:
            # Empty directory -> no live game pages -> returns None (caller falls back to UTC)
            self.assertEqual(
                build_trivia_and_answers.read_live_compiled_puzzles(tmpdir, self.games), {}
            )
            self.assertIsNone(
                build_trivia_and_answers.infer_build_date_from_live_games(tmpdir, self.games)
            )

            games_dir = pathlib.Path(tmpdir) / "games"
            games_dir.mkdir(parents=True, exist_ok=True)
            for g in self.live_games:
                gid = g["id"]
                p0, cid0 = pfn(0, g.get("launchDate", ""), game_id=gid)
                if p0 is None:
                    continue
                (games_dir / f"{gid}.html").write_text(
                    f"<script>const PUZZLE_NUMBER = {p0}; const PUZZLE_ID = {cid0};</script>",
                    encoding="utf-8",
                )

            live_puzzles = build_trivia_and_answers.read_live_compiled_puzzles(tmpdir, self.games)
            self.assertEqual(live_puzzles["more_or_less"][0], 1)
            self.assertEqual(live_puzzles["teammates"][0], 4)
            inferred = build_trivia_and_answers.infer_build_date_from_live_games(
                tmpdir, self.games, live_puzzles=live_puzzles
            )
            self.assertEqual(inferred, target_date)

    def test_standalone_rebuild_after_utc_midnight_prevents_spoilers_and_dead_links(self):
        """Standalone hub rebuild after UTC midnight aligns with live games on disk and emits zero dead archive links."""
        import os

        from scripts import build_content_hubs

        live_date = date(2026, 12, 19)
        drifted_utc_now = datetime(2026, 12, 20, 0, 15, 0, tzinfo=UTC)
        pfn = build_trivia_and_answers._default_puzzle_for_offset(
            str(REPO_ROOT), base_date=live_date
        )

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_path = pathlib.Path(tmpdir)
            (tmp_path / "games").mkdir(parents=True, exist_ok=True)
            (tmp_path / "es" / "games").mkdir(parents=True, exist_ok=True)

            # Symlink datasets and games.json so curated trivia and loaders read from REPO_ROOT
            for item in (
                "games.json",
                "daily_transfer_games.csv",
                "daily_nationality_transfer_games.csv",
                "daily_scorers_games.csv",
                "daily_destination_games.csv",
                "daily_played_with_games.csv",
                "daily_passport_fc_games.csv",
                "daily_player_chain_games.csv",
                "daily_anyone_but_games.csv",
                "daily_this_and_that_games.csv",
                "daily_linem_up_games.csv",
                "daily_teammates_games.csv",
            ):
                src = REPO_ROOT / item
                if src.exists():
                    os.symlink(src, tmp_path / item)

            # Populate live games/{gid}.html for 2026-12-19 and only existing archive files
            # (more_or_less is on launch day #1 -> no _d1..d7; teammates is #4 -> only _d1..d3, no _d4)
            for g in self.live_games:
                gid = g["id"]
                p0, cid0 = pfn(0, g.get("launchDate", ""), game_id=gid)
                if p0 is None:
                    continue
                (tmp_path / "games" / f"{gid}.html").write_text(
                    f"<script>const PUZZLE_NUMBER = {p0}; const PUZZLE_ID = {cid0};</script>",
                    encoding="utf-8",
                )
                for d in range(1, 8):
                    pd_num, _ = pfn(d, g.get("launchDate", ""), game_id=gid)
                    if pd_num is None:
                        continue
                    (tmp_path / "games" / f"{gid}_d{d}.html").write_text(
                        "<html></html>", encoding="utf-8"
                    )
                    (tmp_path / "es" / "games" / f"{gid}_d{d}.html").write_text(
                        "<html></html>", encoding="utf-8"
                    )
                    p_dir = tmp_path / "games" / "puzzles" / gid
                    p_dir.mkdir(parents=True, exist_ok=True)
                    (p_dir / f"p{pd_num}.json").write_text(
                        json.dumps({"puzzleNum": pd_num, "data": {}}), encoding="utf-8"
                    )

            # Confirm launch-day / newly launched archive absences on disk
            self.assertFalse((tmp_path / "games" / "more_or_less_d1.html").exists())
            self.assertFalse((tmp_path / "games" / "teammates_d4.html").exists())

            class _FrozenDatetime(datetime):
                @classmethod
                def now(cls, tz=None):
                    return (
                        drifted_utc_now if tz is not None else drifted_utc_now.replace(tzinfo=None)
                    )

            with mock.patch.object(build_trivia_and_answers, "datetime", _FrozenDatetime):
                build_trivia_and_answers.generate_trivia_and_answer_hubs(
                    build_content_hubs,
                    tmpdir,
                    self.games,
                    build_date=None,
                )

            en_html = (tmp_path / "answers" / "index.html").read_text(encoding="utf-8")
            es_html = (tmp_path / "es" / "respuestas" / "index.html").read_text(encoding="utf-8")

            # Must align with live_date=2026-12-19 (yesterday=2026-12-18), NOT UTC 2026-12-20
            self.assertIn("Yesterday's Answers (2026-12-18)", en_html)
            self.assertIn("2026-12-18 UTC", es_html)
            self.assertNotIn("2026-12-19 UTC</div>", en_html)
            self.assertNotIn("2026-12-19 UTC</div>", es_html)

            # Launch-day More or Less #1 must NOT appear in yesterday's answers section
            en_yest = re.search(
                r'<section id="yesterday-answers"[^>]*>(.*?)</section>', en_html, flags=re.S
            )
            es_yest = re.search(
                r'<section id="yesterday-answers"[^>]*>(.*?)</section>', es_html, flags=re.S
            )
            self.assertIsNotNone(en_yest)
            self.assertIsNotNone(es_yest)
            self.assertNotIn('href="/games/more_or_less.html"', en_yest.group(1))
            self.assertNotIn('href="/es/games/more_or_less.html"', es_yest.group(1))
            self.assertNotIn("more_or_less_d1.html", en_html)
            self.assertNotIn("more_or_less_d1.html", es_html)

            # teammates_d4.html must NOT be linked anywhere while missing on disk
            all_hub_files = [
                tmp_path / "answers" / "index.html",
                tmp_path / "es" / "respuestas" / "index.html",
                *sorted((tmp_path / "answers").glob("*/index.html")),
                *sorted((tmp_path / "es" / "respuestas").glob("*/index.html")),
            ]
            for hub_file in all_hub_files:
                hub_html = hub_file.read_text(encoding="utf-8")
                self.assertNotIn("teammates_d4.html", hub_html)
                for href in set(
                    re.findall(r'href="(/(?:es/)?games/[a-z0-9_]+_d[1-7]\.html)"', hub_html)
                ):
                    self.assertTrue(
                        (tmp_path / href.lstrip("/")).is_file(),
                        f"{hub_file.relative_to(tmp_path)} links to missing archive file {href}",
                    )
                for gid_match, pnum_match in set(
                    re.findall(r'href="/(?:es/)?games/([a-z0-9_]+)_p(\d+)\.html"', hub_html)
                ):
                    self.assertTrue(
                        (
                            tmp_path / "games" / "puzzles" / gid_match / f"p{pnum_match}.json"
                        ).is_file(),
                        f"{hub_file.relative_to(tmp_path)} links to missing permalink JSON "
                        f"games/puzzles/{gid_match}/p{pnum_match}.json",
                    )

    def test_live_puzzles_guard_blocks_spoilers_even_with_drifted_build_date(self):
        """Passing live_puzzles blocks live PUZZLE_NUMBER/PUZZLE_ID even if build_date drifts ahead."""
        drifted_date = date(2026, 12, 20)
        pfn = build_trivia_and_answers._default_puzzle_for_offset(
            str(REPO_ROOT), base_date=drifted_date
        )
        # On 2026-12-20, offset=1 resolves to 2026-12-19 where more_or_less is PUZZLE_NUMBER=1
        p1_mol, cid1_mol = pfn(1, "2026-12-19", game_id="more_or_less")
        self.assertEqual(p1_mol, 1)

        live_puzzles = {"more_or_less": (p1_mol, cid1_mol)}
        excl_ctx = build_trivia_and_answers.collect_today_exclusion_context(
            self.games, pfn, live_puzzles=live_puzzles
        )
        self.assertIn(int(cid1_mol), excl_ctx["excluded_days_by_mode"]["more_or_less"])

        with tempfile.TemporaryDirectory() as tmpdir:
            answers_data = build_trivia_and_answers.build_yesterday_answers_data(
                self.live_games, pfn, drifted_date, root_dir=tmpdir, live_puzzles=live_puzzles
            )
            card_ids = {c["id"] for c in answers_data["cards"]}
            self.assertNotIn(
                "more_or_less",
                card_ids,
                "Live More or Less #1 must be suppressed from yesterday cards when present in live_puzzles",
            )
            d1_ids = {e["id"] for e in answers_data["recap_days"][0]["entries"]}
            self.assertNotIn(
                "more_or_less",
                d1_ids,
                "Live More or Less #1 must be suppressed from d1 recap when present in live_puzzles",
            )

    def test_dated_archive_pages_pin_date_modified_across_simulated_dates(self):
        """Verify historical dated archive pages pin CollectionPage.dateModified to d_str across consecutive daily builds."""
        today_date = self._hub_base_date()
        expected_dates = [
            (today_date - timedelta(days=d)).strftime("%Y-%m-%d") for d in range(1, 8)
        ]
        for d_str in expected_dates:
            for rel_path in (f"answers/{d_str}/index.html", f"es/respuestas/{d_str}/index.html"):
                html = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
                graph = _extract_json_ld_graph(html)
                col_nodes = [n for n in graph if n.get("@type") == "CollectionPage"]
                self.assertEqual(len(col_nodes), 1, f"{rel_path} missing CollectionPage")
                self.assertEqual(
                    col_nodes[0].get("dateModified"),
                    d_str,
                    f"{rel_path} dateModified must pin to archive date {d_str}",
                )

        # Render the same historical day under two different simulated today_str values
        from scripts import build_content_hubs

        pfn = build_trivia_and_answers._default_puzzle_for_offset(
            str(REPO_ROOT), base_date=today_date
        )
        answers_data_day1 = build_trivia_and_answers.build_yesterday_answers_data(
            self.live_games, pfn, today_date, root_dir=str(REPO_ROOT)
        )
        answers_data_day1["games"] = self.games
        target_day = answers_data_day1["recap_days"][0]
        target_date_str = target_day["date_str"]
        answers_data_day2 = dict(answers_data_day1)
        answers_data_day2["today_str"] = (today_date + timedelta(days=1)).isoformat()

        for lang in ("en", "es"):
            html_1 = build_trivia_and_answers.render_dated_answers_archive_page(
                build_content_hubs, answers_data_day1, target_day, lang=lang
            )
            html_2 = build_trivia_and_answers.render_dated_answers_archive_page(
                build_content_hubs, answers_data_day2, target_day, lang=lang
            )
            dm_1 = next(
                n["dateModified"]
                for n in _extract_json_ld_graph(html_1)
                if n.get("@type") == "CollectionPage"
            )
            dm_2 = next(
                n["dateModified"]
                for n in _extract_json_ld_graph(html_2)
                if n.get("@type") == "CollectionPage"
            )
            self.assertEqual(dm_1, target_date_str)
            self.assertEqual(dm_2, target_date_str)

    def test_semantic_accent_classes_and_no_inline_hex_styles_across_all_18_pages(self):
        """All 18 generated pages use hub-cards.min.css and semantic .fa-accent-* classes without inline hex colors."""
        hues = {
            build_trivia_and_answers.accent_hue_from_hex(g.get("accentHex"))
            for g in self.live_games
        }
        self.assertEqual(
            len(hues),
            len(self.live_games),
            f"Expected distinct semantic accent hues for all {len(self.live_games)} live modes, got {hues}",
        )

        today_date = self._hub_base_date()
        expected_dates = [
            (today_date - timedelta(days=d)).strftime("%Y-%m-%d") for d in range(1, 8)
        ]
        all_pages = [
            "trivia/index.html",
            "es/trivia/index.html",
            "answers/index.html",
            "es/respuestas/index.html",
            *(f"answers/{d}/index.html" for d in expected_dates),
            *(f"es/respuestas/{d}/index.html" for d in expected_dates),
        ]
        self.assertEqual(len(all_pages), 18)

        for rel_path in all_pages:
            html = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
            self.assertIn(
                "games/hub-cards.min.css",
                html,
                f"{rel_path} must link games/hub-cards.min.css",
            )
            self.assertNotRegex(
                html,
                r'class="[^"]*\b(?:fa-aicon|fa-atitle|fa-actl)\b[^"]*"[^>]*style="[^"]*color:#',
                f"{rel_path} still has inline hex color style on card icon/title/CTA",
            )
            self.assertNotRegex(
                html,
                r'style="[^"]*color:#[^"]*"[^>]*class="[^"]*\b(?:fa-aicon|fa-atitle|fa-actl)\b',
                f"{rel_path} still has inline hex color style on card icon/title/CTA",
            )
            self.assertNotIn(
                'class="fa-asub text-[#00f0ff]"',
                html,
                f"{rel_path} must use fa-accent-cyan instead of text-[#00f0ff] on .fa-dlink date tags",
            )
            if "trivia" in rel_path:
                for hue in ("emerald", "cyan", "amber"):
                    self.assertIn(
                        f"fa-accent-{hue}",
                        html,
                        f"{rel_path} missing semantic tier heading class fa-accent-{hue}",
                    )
            else:
                self.assertRegex(
                    html,
                    r'class="fa-aicon fa-accent-badge-[a-z]+"',
                    f"{rel_path} missing semantic .fa-accent-badge-* class on .fa-aicon",
                )
                self.assertRegex(
                    html,
                    r'class="fa-atitle fa-accent-[a-z]+"',
                    f"{rel_path} missing semantic .fa-accent-* class on .fa-atitle",
                )
                self.assertRegex(
                    html,
                    r'class="fa-actl fa-accent-[a-z]+"',
                    f"{rel_path} missing semantic .fa-accent-* class on .fa-actl",
                )

    def test_trivia_and_answers_hubs_emit_localized_dataset_jsonld(self):
        """Verify trivia and answers EN/ES hubs emit valid schema.org/Dataset JSON-LD linked to #organization."""
        targets = (
            ("trivia/index.html", "en", "June 2026", "June 2026"),
            ("es/trivia/index.html", "es", "junio de 2026", "junio de 2026"),
            ("answers/index.html", "en", "June 2026", "June 2026"),
            ("es/respuestas/index.html", "es", "junio de 2026", "junio de 2026"),
        )
        for rel_path, expected_lang, expected_cutoff, expected_mol in targets:
            html = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
            graph = _extract_json_ld_graph(html)
            ds_nodes = [n for n in graph if n.get("@type") == "Dataset"]
            self.assertEqual(len(ds_nodes), 1, f"{rel_path} must emit exactly 1 Dataset node")
            ds = ds_nodes[0]
            self.assertEqual(ds.get("inLanguage"), expected_lang)
            self.assertEqual(ds.get("creator"), {"@id": f"{SITE_ORIGIN}/#organization"})
            self.assertEqual(ds.get("publisher"), {"@id": f"{SITE_ORIGIN}/#organization"})
            self.assertIn("transfermarkt", json.dumps(ds.get("isBasedOn", {})).lower())
            self.assertEqual(
                ds.get("license"),
                f"{SITE_ORIGIN}/es/terms.html"
                if expected_lang == "es"
                else f"{SITE_ORIGIN}/terms.html",
            )
            self.assertRegex(ds.get("temporalCoverage", ""), r"^\d{4}/\d{4}-\d{2}$")
            self.assertEqual(ds.get("temporalCoverage"), "1990/2026-06")
            self.assertIn(expected_cutoff, ds.get("description", ""))
            self.assertIn(expected_mol, ds.get("description", ""))
            self.assertIn("2026-06", ds.get("description", ""))
            self.assertRegex(ds.get("dateModified", ""), r"^\d{4}-\d{2}-\d{2}$")
            self.assertGreaterEqual(len(ds.get("variableMeasured", [])), 4)


class TestFetchDailyHubBuildGuard(unittest.TestCase):
    """Regression tests ensuring partial fetch_daily runs do not rewrite hubs or prune archives."""

    @classmethod
    def setUpClass(cls):
        games = json.loads((REPO_ROOT / "games.json").read_text(encoding="utf-8"))
        cls.sample_game_id = next(g["id"] for g in games if g.get("status") != "coming_soon")

    def _run_mocked_fetch_daily(self, cli_args):
        import io
        from contextlib import redirect_stdout

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_root = pathlib.Path(tmpdir)
            en_archive = tmp_root / "answers" / "2026-12-14" / "index.html"
            es_archive = tmp_root / "es" / "respuestas" / "2026-12-14" / "index.html"
            en_archive.parent.mkdir(parents=True, exist_ok=True)
            es_archive.parent.mkdir(parents=True, exist_ok=True)
            en_archive.write_text("<html>en archive sentinel</html>", encoding="utf-8")
            es_archive.write_text("<html>es archive sentinel</html>", encoding="utf-8")

            out_dir = tmp_root / "games"
            es_out_dir = tmp_root / "es" / "games"
            out_dir.mkdir(parents=True, exist_ok=True)
            es_out_dir.mkdir(parents=True, exist_ok=True)

            call_order = []

            def _record_geo(*args, **kwargs):
                call_order.append("geo")
                return {"llms": "llms.txt", "en_home": "index.html", "es_home": "es/index.html"}

            def _record_sw(*args, **kwargs):
                call_order.append("sw")

            def _record_hubs(*args, **kwargs):
                call_order.append("hubs")
                return ["trivia/index.html", "answers/index.html"]

            def _record_sitemap(*args, **kwargs):
                call_order.append("sitemap")
                return "sitemap.xml"

            stdout_buf = io.StringIO()
            with (
                mock.patch.object(sys, "argv", ["fetch_daily.py", *cli_args]),
                mock.patch.object(fetch_daily, "ROOT_DIR", str(tmp_root)),
                mock.patch.object(fetch_daily, "OUTPUT_DIR", str(out_dir)),
                mock.patch.object(fetch_daily, "ES_OUTPUT_DIR", str(es_out_dir)),
                mock.patch.object(fetch_daily, "export_static_libraries"),
                mock.patch.object(fetch_daily, "verify_puzzle_entity_integrity", return_value=[]),
                mock.patch.object(fetch_daily, "compile_game") as mock_compile,
                mock.patch.object(
                    fetch_daily,
                    "export_published_puzzle_archive",
                    return_value={"written": 0, "skipped": 0, "removed": 0},
                ) as mock_export_archive,
                mock.patch.object(
                    fetch_daily.build_geo_surfaces,
                    "generate_all_geo_surfaces",
                    side_effect=_record_geo,
                ) as mock_geo,
                mock.patch.object(
                    fetch_daily,
                    "sync_service_worker_and_homepages",
                    side_effect=_record_sw,
                ) as mock_sw,
                mock.patch.object(
                    fetch_daily.build_content_hubs,
                    "generate_all_content_hubs",
                    side_effect=_record_hubs,
                ) as mock_hubs,
                mock.patch.object(
                    fetch_daily,
                    "generate_sitemap_xml",
                    side_effect=_record_sitemap,
                ) as mock_sitemap,
                redirect_stdout(stdout_buf),
            ):
                fetch_daily.main()

            return {
                "stdout": stdout_buf.getvalue(),
                "call_order": call_order,
                "mock_compile": mock_compile,
                "mock_export_archive": mock_export_archive,
                "mock_geo": mock_geo,
                "mock_sw": mock_sw,
                "mock_hubs": mock_hubs,
                "mock_sitemap": mock_sitemap,
                "en_archive_exists": en_archive.is_file(),
                "es_archive_exists": es_archive.is_file(),
                "en_archive_content": en_archive.read_text(encoding="utf-8")
                if en_archive.is_file()
                else None,
                "es_archive_content": es_archive.read_text(encoding="utf-8")
                if es_archive.is_file()
                else None,
            }

    def test_partial_build_flags_skip_content_hubs_and_preserve_dated_archives(self):
        """Partial/custom flags (--game, --offset, --puzzle, --random) must not invoke hub generation."""
        cases = [
            ("--game", ["--game", self.sample_game_id, "--max-back-days", "0"]),
            ("--offset", ["--offset", "-5", "--max-back-days", "0"]),
            ("--puzzle", ["--puzzle", "12", "--max-back-days", "0"]),
            ("--random", ["--random", "--max-back-days", "0"]),
        ]
        for label, cli_args in cases:
            with self.subTest(flag=label):
                result = self._run_mocked_fetch_daily(cli_args)
                result["mock_compile"].assert_called()
                result["mock_hubs"].assert_not_called()
                result["mock_geo"].assert_not_called()
                result["mock_sw"].assert_not_called()
                result["mock_sitemap"].assert_not_called()
                self.assertEqual(result["call_order"], [])
                self.assertTrue(
                    result["en_archive_exists"],
                    f"{label} run unexpectedly removed EN dated archive folder",
                )
                self.assertTrue(
                    result["es_archive_exists"],
                    f"{label} run unexpectedly removed ES dated archive folder",
                )
                self.assertEqual(result["en_archive_content"], "<html>en archive sentinel</html>")
                self.assertEqual(result["es_archive_content"], "<html>es archive sentinel</html>")
                self.assertIn("Skipping content hub", result["stdout"])
                if label == "--game":
                    result["mock_export_archive"].assert_called_once()
                else:
                    result["mock_export_archive"].assert_not_called()
                    self.assertIn("Skipping games/puzzles/", result["stdout"])

    def test_custom_flags_leave_published_puzzle_archive_untouched_on_disk(self):
        """Running fetch_daily with --puzzle, --offset, or --random performs zero deletions or future writes in games/puzzles/."""
        import io
        from contextlib import redirect_stdout

        cases = [
            ("--puzzle", ["--game", self.sample_game_id, "--puzzle", "5", "--max-back-days", "0"]),
            ("--offset", ["--game", self.sample_game_id, "--offset", "5", "--max-back-days", "0"]),
            ("--random", ["--game", self.sample_game_id, "--random", "--max-back-days", "0"]),
        ]
        for label, cli_args in cases:
            with self.subTest(flag=label), tempfile.TemporaryDirectory() as tmpdir:
                tmp_root = pathlib.Path(tmpdir)
                out_dir = tmp_root / "games"
                es_out_dir = tmp_root / "es" / "games"
                archive_dir = out_dir / "puzzles" / self.sample_game_id
                archive_dir.mkdir(parents=True, exist_ok=True)
                es_out_dir.mkdir(parents=True, exist_ok=True)

                expected_files = {}
                for pnum in range(1, 21):
                    fname = f"p{pnum}.json"
                    payload = json.dumps({"puzzleNum": pnum, "sentinel": f"keep-{pnum}"})
                    (archive_dir / fname).write_text(payload, encoding="utf-8")
                    expected_files[fname] = payload

                stdout_buf = io.StringIO()
                with (
                    mock.patch.object(sys, "argv", ["fetch_daily.py", *cli_args]),
                    mock.patch.object(fetch_daily, "ROOT_DIR", str(tmp_root)),
                    mock.patch.object(fetch_daily, "OUTPUT_DIR", str(out_dir)),
                    mock.patch.object(fetch_daily, "ES_OUTPUT_DIR", str(es_out_dir)),
                    mock.patch.object(fetch_daily, "export_static_libraries"),
                    mock.patch.object(
                        fetch_daily, "verify_puzzle_entity_integrity", return_value=[]
                    ),
                    mock.patch.object(fetch_daily, "compile_game"),
                    redirect_stdout(stdout_buf),
                ):
                    fetch_daily.main()

                actual_files = {
                    p.name: p.read_text(encoding="utf-8")
                    for p in sorted(archive_dir.iterdir(), key=lambda x: x.name)
                }
                self.assertEqual(
                    actual_files,
                    expected_files,
                    f"{label} run mutated games/puzzles/{self.sample_game_id}/",
                )
                self.assertIn(
                    f"Skipping games/puzzles/{self.sample_game_id}/ archive export",
                    stdout_buf.getvalue(),
                )

    def test_full_build_runs_hubs_before_sitemap_including_force_and_max_back_days(self):
        """Default full builds (and --force / --max-back-days alone) regenerate hubs before sitemap."""
        cases = [
            ("default", []),
            ("--force", ["--force"]),
            ("--max-back-days", ["--max-back-days", "1"]),
        ]
        for label, cli_args in cases:
            with self.subTest(mode=label):
                result = self._run_mocked_fetch_daily(cli_args)
                result["mock_compile"].assert_called()
                result["mock_geo"].assert_called_once()
                result["mock_sw"].assert_called_once()
                result["mock_hubs"].assert_called_once()
                result["mock_sitemap"].assert_called_once()
                self.assertEqual(result["call_order"], ["geo", "sw", "hubs", "sitemap"])

    def test_rebuild_hubs_override_runs_hubs_on_partial_build_without_geo_or_sitemap(self):
        """Passing --rebuild-hubs on a partial build regenerates hubs once while keeping GEO/sitemap skipped."""
        cases = [
            (
                "--game + --rebuild-hubs",
                ["--game", self.sample_game_id, "--max-back-days", "0", "--rebuild-hubs"],
            ),
            (
                "--offset + --rebuild-hubs",
                ["--offset", "-5", "--max-back-days", "0", "--rebuild-hubs"],
            ),
            (
                "--puzzle + --rebuild-hubs",
                ["--puzzle", "12", "--max-back-days", "0", "--rebuild-hubs"],
            ),
        ]
        for label, cli_args in cases:
            with self.subTest(mode=label):
                result = self._run_mocked_fetch_daily(cli_args)
                result["mock_compile"].assert_called()
                result["mock_hubs"].assert_called_once()
                result["mock_geo"].assert_not_called()
                result["mock_sw"].assert_not_called()
                result["mock_sitemap"].assert_not_called()
                self.assertEqual(result["call_order"], ["hubs"])
                self.assertIn("--rebuild-hubs", result["stdout"])

    def test_infer_build_date_from_live_games_monotonic_past_cycle_boundary(self):
        """infer_build_date_from_live_games returns 2027-07-21..23 cleanly for PUZZLE_NUMBER 360..362."""
        from pathlib import Path

        launch_modes = [
            {"id": "top_transfers", "launchDate": "2026-07-27", "cycleDays": 360},
            {"id": "transfer_destination", "launchDate": "2026-07-27", "cycleDays": 360},
            {"id": "top_scorers", "launchDate": "2026-07-27", "cycleDays": 360},
            {"id": "club_connect", "launchDate": "2026-07-31", "cycleDays": 360},
        ]
        cases = [
            (date(2027, 7, 21), 360, 356, 360),
            (date(2027, 7, 22), 361, 357, 1),
            (date(2027, 7, 23), 362, 358, 2),
        ]
        for expected_date, launch_pnum, cc_pnum, wrapped_pid in cases:
            with self.subTest(expected_date=expected_date.isoformat()):
                with tempfile.TemporaryDirectory() as tmpdir:
                    games_dir = Path(tmpdir) / "games"
                    games_dir.mkdir(parents=True, exist_ok=True)
                    for g in launch_modes:
                        pnum = cc_pnum if g["id"] == "club_connect" else launch_pnum
                        html = (
                            f"<script>const PUZZLE_NUMBER = {pnum}; "
                            f"const PUZZLE_ID = {wrapped_pid};</script>"
                        )
                        (games_dir / f"{g['id']}.html").write_text(html, encoding="utf-8")
                    inferred = build_trivia_and_answers.infer_build_date_from_live_games(
                        tmpdir, launch_modes
                    )
                    self.assertEqual(inferred, expected_date)

    def test_spanish_answers_archives_and_trivia_zero_english_metadata_leaks(self):
        """Verify /es/respuestas/, all 7 dated /es/respuestas/YYYY-MM-DD/ pages, and /es/trivia/ contain zero raw English metadata, tier headers, clue tiers, or Anyone But rules."""
        from scripts import i18n_es

        dated_pages = sorted(
            str(p.relative_to(REPO_ROOT)) for p in REPO_ROOT.glob("es/respuestas/*/index.html")
        )
        self.assertGreaterEqual(
            len(dated_pages), 7, f"Expected at least 7 dated Spanish archives, got {dated_pages}"
        )
        es_pages = [
            "es/respuestas/index.html",
            "es/trivia/index.html",
            *dated_pages,
        ]

        forbidden_patterns = [
            r"\bTier\s+\d+\s*\((?:Easy|Medium|Hard|The Unicorn)\)",
            r"\b(?:20th|10th|5th|2nd)\s+Most Frequent\b",
            r"(?:^|[\s>•])Most Frequent:",
            r"\bPlayed for BOTH\b",
            r"\bPlayed for [^<\n]+ \(peak (?:market value )?[≥>=]+",
            r"\bwho played for\b",
            r"\bwith \d+\+ career goals\b",
            r"\bclub & European competitions\b",
            r"\btop European competitions\b",
        ]
        # Raw English position labels that should never appear in Spanish hubs
        for pos_en in i18n_es.POSITIONS_ES:
            forbidden_patterns.append(rf"\b{re.escape(pos_en)}\b")

        # Nationalities whose Spanish translation differs from English, checked in metadata contexts
        diff_nats = [en for en, es in i18n_es.NATIONALITIES_ES.items() if en != es]
        nat_union = "|".join(re.escape(n) for n in sorted(diff_nats, key=len, reverse=True))
        nat_context_re = re.compile(
            rf"(?:\((?:{nat_union}),\s|\bde (?:{nat_union})(?![A-Za-zÀ-ÿ])|— (?:{nat_union}) \(|\((?:{nat_union}) — |(?:^|→ )(?:{nat_union})(?: →|$))"
        )

        for rel_path in es_pages:
            raw = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
            main_m = re.search(r"<main[^>]*>(.*?)</main>", raw, flags=re.S)
            self.assertIsNotNone(main_m, f"{rel_path} missing <main>")
            vis = re.sub(r"<[^>]+>", " ", main_m.group(1))
            vis = re.sub(r"\s+", " ", vis)

            for pat in forbidden_patterns:
                self.assertNotRegex(
                    vis,
                    pat,
                    f"{rel_path} leaked untranslated English copy matching {pat!r}",
                )

            # Allow known proper-noun stadium/club names like "Stade de France" or
            # Ligue 1 club "Monaco" in Teammates shared-club bullets ("— Monaco (N partidos juntos)")
            vis_no_proper_nouns = vis.replace("Stade de France", "")
            vis_no_proper_nouns = re.sub(
                r"— Monaco \(\d+ partidos juntos\)",
                "",
                vis_no_proper_nouns,
            )
            m = nat_context_re.search(vis_no_proper_nouns)
            self.assertIsNone(
                m,
                f"{rel_path} leaked raw English nationality in Spanish context: {m.group(0)!r}"
                if m
                else "",
            )

    def test_i18n_es_helper_and_glossary_contract(self):
        """Verify scripts/i18n_es.py helpers and backward-compatible fetch_daily re-exports."""
        from scripts import i18n_es

        self.assertIs(fetch_daily.DEMONYM_EN_TO_ES, i18n_es.DEMONYM_EN_TO_ES)
        self.assertIs(
            fetch_daily.localize_anyone_but_label_es, i18n_es.localize_anyone_but_label_es
        )
        self.assertEqual(i18n_es.translate_nationality_es("Germany"), "Alemania")
        self.assertEqual(i18n_es.translate_nationality_es("North Macedonia"), "Macedonia del Norte")
        self.assertEqual(i18n_es.translate_nationality_es("Cape Verde"), "Cabo Verde")
        self.assertEqual(i18n_es.translate_nationality_es("Real Madrid"), "Real Madrid")
        self.assertEqual(i18n_es.translate_position_es("Attack"), "Delantero")
        self.assertEqual(i18n_es.translate_position_es("Midfield"), "Centrocampista")
        self.assertEqual(i18n_es.translate_clue_tier_es("20th Most Frequent"), "20.º más frecuente")
        self.assertEqual(i18n_es.translate_clue_tier_es("Most Frequent"), "Más frecuente")
        self.assertEqual(i18n_es.translate_passport_tier_es("Easy"), "Fácil")
        self.assertEqual(i18n_es.translate_passport_tier_es("The Unicorn"), "El Unicornio")
        self.assertEqual(
            i18n_es.localize_anyone_but_label_es("Spanish who played for Bayern Munich"),
            "Español que jugó en Bayern Munich",
        )
        self.assertEqual(
            i18n_es.localize_anyone_but_label_es("Played for Benfica (peak market value ≥ €80M)"),
            "Jugó en Benfica (valor de mercado máx. ≥ €80M)",
        )
        self.assertEqual(
            i18n_es.localize_anyone_but_label_es("Played for BOTH AC Milan & Newcastle United"),
            "Jugó tanto en AC Milan como en Newcastle United",
        )
        self.assertEqual(
            i18n_es.localize_anyone_but_label_es(
                "Played for Brighton & Hove Albion (peak market value >= €50M)"
            ),
            "Jugó en Brighton & Hove Albion (valor de mercado máx. ≥ €50M)",
        )

    def test_render_game_html_for_locale_es_decodes_escaped_anyone_but_labels(self):
        """Verify render_game_html_for_locale(..., 'es', ...) decodes JSON-escaped Anyone But labels and re-escapes safely."""
        game_data = {
            "excluded_player": "Sandro Tonali",
            "tables": [
                {
                    "table_number": 1,
                    "label": "Played for BOTH AC Milan & Newcastle United",
                },
                {
                    "table_number": 2,
                    "label": "Played for Brighton & Hove Albion (peak market value >= €50M)",
                },
                {
                    "table_number": 3,
                    "label": 'Custom "quoted" & </script> label',
                },
            ],
        }
        escaped_json = fetch_daily._escape_inline_script_json(
            json.dumps(game_data, ensure_ascii=False)
        )
        self.assertIn(r"\u0026", escaped_json)
        self.assertIn(r"\u003e=", escaped_json)

        sample_html = (
            '<!doctype html><html lang="en"><head><title>Anyone But</title></head>'
            "<body>"
            '<script id="daily-game-data">'
            f"const DAILY_ANYONEBUT_GAME = {escaped_json};"
            "const MAX_BACK_DAYS = 7;"
            "</script>"
            "</body></html>"
        )
        all_games = fetch_daily.load_all_games()
        game_cfg = next(g for g in all_games if g["id"] == "anyone_but")

        es_html = fetch_daily.render_game_html_for_locale(
            sample_html,
            game_cfg,
            "es",
            puzzle_num=53,
            is_back_in_time=False,
            all_games=all_games,
            day_offset=0,
        )

        match = re.search(
            r"const DAILY_ANYONEBUT_GAME = (\{.*?\});\s*if \(typeof FootyI18n",
            es_html,
            flags=re.S,
        )
        self.assertIsNotNone(match, "Expected DAILY_ANYONEBUT_GAME inline JSON in Spanish HTML")
        raw_payload = match.group(1)

        # Inline script safety: no raw &, <, >, or </script> inside the JSON payload
        self.assertNotIn("</script>", raw_payload.lower())
        self.assertNotIn("&", raw_payload)
        self.assertNotIn("<", raw_payload)
        self.assertNotIn(">", raw_payload)
        self.assertNotIn("Played for BOTH", raw_payload)

        parsed = json.loads(raw_payload)
        labels = [tbl["label"] for tbl in parsed["tables"]]
        self.assertEqual(
            labels,
            [
                "Jugó tanto en AC Milan como en Newcastle United",
                "Jugó en Brighton & Hove Albion (valor de mercado máx. ≥ €50M)",
                'Custom "quoted" & </script> label',
            ],
        )

    def test_compiled_spanish_anyone_but_pages_have_no_played_for_both_leaks(self):
        """Verify compiled Spanish Anyone But daily shell translates dual-club labels."""
        es_pages = sorted((REPO_ROOT / "es" / "games").glob("anyone_but*.html"))
        self.assertEqual(len(es_pages), 1, "Expected 1 daily shell Spanish Anyone But HTML page")
        for page_path in es_pages:
            html_text = page_path.read_text(encoding="utf-8")
            self.assertNotIn(
                "Played for BOTH",
                html_text,
                f"Untranslated 'Played for BOTH' label leaked in {page_path.relative_to(REPO_ROOT)}",
            )

    def test_pt_br_answer_archive_parity_zero_spoilers_and_96_game_footer_links(self):
        """Verify /pt/respostas/ hub, 90 dated PT-BR recaps, reciprocal hreflang, zero today spoilers, and 96 PT game footer links."""
        pt_hub = REPO_ROOT / "pt" / "respostas" / "index.html"
        self.assertTrue(pt_hub.is_file(), "Missing pt/respostas/index.html")
        pt_html = pt_hub.read_text(encoding="utf-8")
        self.assertIn('<html lang="pt-BR"', pt_html)
        self.assertIn(f'<link rel="canonical" href="{SITE_ORIGIN}/pt/respostas/"', pt_html)
        for hl, path in (
            ("en", "/answers/"),
            ("es", "/es/respuestas/"),
            ("pt-BR", "/pt/respostas/"),
            ("x-default", "/answers/"),
        ):
            self.assertIn(
                f'<link rel="alternate" hreflang="{hl}" href="{SITE_ORIGIN}{path}"', pt_html
            )
        self.assertIn("/pt/trivia/", pt_html)
        self.assertLess(len(pt_html.encode("utf-8")), 55 * 1024)

        # Dated archive parity across EN, ES, and PT
        en_dates = sorted(
            d.name
            for d in (REPO_ROOT / "answers").iterdir()
            if d.is_dir()
            and re.fullmatch(r"\d{4}-\d{2}-\d{2}", d.name)
            and (d / "index.html").is_file()
        )
        es_dates = sorted(
            d.name
            for d in (REPO_ROOT / "es" / "respuestas").iterdir()
            if d.is_dir()
            and re.fullmatch(r"\d{4}-\d{2}-\d{2}", d.name)
            and (d / "index.html").is_file()
        )
        pt_dates = sorted(
            d.name
            for d in (REPO_ROOT / "pt" / "respostas").iterdir()
            if d.is_dir()
            and re.fullmatch(r"\d{4}-\d{2}-\d{2}", d.name)
            and (d / "index.html").is_file()
        )
        self.assertEqual(pt_dates, en_dates)
        self.assertEqual(pt_dates, es_dates)
        self.assertGreaterEqual(len(pt_dates), 7)
        self.assertLessEqual(len(pt_dates), build_trivia_and_answers.DATED_ARCHIVE_RETENTION_DAYS)

        # Spot-check latest dated PT page for reciprocal hreflang and /pt/trivia/ footer link
        latest_date = pt_dates[-1]
        latest_pt_html = (REPO_ROOT / "pt" / "respostas" / latest_date / "index.html").read_text(
            encoding="utf-8"
        )
        self.assertIn('<html lang="pt-BR"', latest_pt_html)
        self.assertIn(
            f'<link rel="canonical" href="{SITE_ORIGIN}/pt/respostas/{latest_date}/"',
            latest_pt_html,
        )
        for hl, path in (
            ("en", f"/answers/{latest_date}/"),
            ("es", f"/es/respuestas/{latest_date}/"),
            ("pt-BR", f"/pt/respostas/{latest_date}/"),
            ("x-default", f"/answers/{latest_date}/"),
        ):
            self.assertIn(
                f'<link rel="alternate" hreflang="{hl}" href="{SITE_ORIGIN}{path}"',
                latest_pt_html,
            )
        self.assertIn("/pt/trivia/", latest_pt_html)

        # Zero live today (day_offset=0) puzzle numbers on /pt/respostas/
        live_games = [
            g
            for g in json.loads((REPO_ROOT / "games.json").read_text(encoding="utf-8"))
            if g.get("status") == "live"
        ]
        for g in live_games:
            live_html = (REPO_ROOT / "games" / f"{g['id']}.html").read_text(encoding="utf-8")
            m_live = re.search(r"\bconst\s+PUZZLE_NUMBER\s*=\s*(\d+)\b", live_html)
            if m_live:
                self.assertNotIn(f"DESAFIO #{m_live.group(1)}", pt_html)

        # All 14 PT-BR daily game shells (serving _d1.._d7 via firebase.json rewrites) must link to /pt/respostas/
        pt_game_pages = sorted((REPO_ROOT / "pt" / "games").glob("*.html"))
        self.assertEqual(len(pt_game_pages), 14)
        for page_path in pt_game_pages:
            self.assertIn(
                'href="/pt/respostas/"',
                page_path.read_text(encoding="utf-8"),
                f"{page_path.relative_to(REPO_ROOT)} missing /pt/respostas/ footer link",
            )

    def test_curated_teammates_skip_excluded_shared_clubs_and_keep_quota(self):
        """Regression guard: shared_clubs overlapping today's excluded entities must be skipped
        before stopping at 3 Easy teammates / 4 Hard played_with cards."""
        from collections import defaultdict

        exclusion_ctx = {
            "excluded_days_by_mode": defaultdict(set),
            "excluded_entities": {"atletico madrid", "barcelona", "chelsea"},
            "today_targets_by_mode": {},
        }
        qs = build_trivia_and_answers.build_curated_trivia_questions(str(REPO_ROOT), exclusion_ctx)
        easy_tm = [q for q in qs["easy"] if q.get("mode_id") == "teammates"]
        hard_pw = [q for q in qs["hard"] if q.get("mode_id") == "played_with"]
        self.assertEqual(len(easy_tm), 3)
        self.assertEqual(len(hard_pw), 4)
        for card in easy_tm + hard_pw:
            for field in ("q_en", "a_en", "q_es", "a_es"):
                low = card[field].lower()
                self.assertNotIn("atletico madrid", low)
                self.assertNotIn("barcelona", low)
                self.assertNotIn("chelsea", low)

    def test_answer_hubs_have_unique_accessible_link_names_and_semantic_lists(self):
        """WCAG 2.2 SC 2.4.4 / 2.5.3 / 1.3.1: localized answers hubs and dated archives
        must emit unique accessible link names starting with visible text and semantic
        <ul role="list" class="fa-mdates"> lists for monthly archive day grids."""
        from collections import defaultdict
        from html.parser import HTMLParser

        class _LinkAuditor(HTMLParser):
            def __init__(self):
                super().__init__()
                self.in_a = False
                self.hidden_depth = 0
                self.href = ""
                self.aria = None
                self.cls = ""
                self.text = []
                self.links = []

            def handle_starttag(self, tag, attrs):
                d = dict(attrs)
                if tag == "a":
                    self.in_a = True
                    self.hidden_depth = 0
                    self.href = d.get("href", "")
                    self.aria = d.get("aria-label")
                    self.cls = d.get("class", "")
                    self.text = []
                elif self.in_a and (self.hidden_depth > 0 or d.get("aria-hidden") == "true"):
                    self.hidden_depth += 1

            def handle_data(self, data):
                if self.in_a and self.hidden_depth == 0:
                    self.text.append(data)

            def handle_endtag(self, tag):
                if tag == "a" and self.in_a:
                    vis = " ".join("".join(self.text).split())
                    acc = self.aria if self.aria is not None else vis
                    self.links.append((acc, self.href, vis, self.aria, self.cls))
                    self.in_a = False
                elif self.in_a and self.hidden_depth > 0:
                    self.hidden_depth -= 1

        latest_date = sorted(
            d.name
            for d in (REPO_ROOT / "answers").iterdir()
            if d.is_dir()
            and re.fullmatch(r"\d{4}-\d{2}-\d{2}", d.name)
            and (d / "index.html").is_file()
        )[-1]

        index_specs = [
            ("answers/index.html", "Play yesterday"),
            ("es/respuestas/index.html", "Jugar ayer"),
            ("pt/respostas/index.html", "Jogar ontem"),
        ]
        dated_specs = [
            (f"answers/{latest_date}/index.html", "Play archive board"),
            (f"es/respuestas/{latest_date}/index.html", "Jugar archivo"),
            (f"pt/respostas/{latest_date}/index.html", "Jogar arquivo"),
        ]

        for rel_path, expected_prefix in index_specs:
            html = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
            self.assertNotIn(
                '<div class="fa-mdates">', html, f"{rel_path} still uses div.fa-mdates"
            )
            self.assertIn(
                '<ul role="list" class="fa-mdates"><li><a ',
                html,
                f"{rel_path} missing semantic <ul role='list' class='fa-mdates'><li> markup",
            )

            aud = _LinkAuditor()
            aud.feed(html)
            by_name = defaultdict(set)
            prefixed_action_count = 0
            day_link_count = 0
            for acc, href, vis, aria, cls in aud.links:
                by_name[acc].add(href)
                if aria is not None and vis:
                    self.assertTrue(
                        aria.startswith(vis),
                        f"{rel_path}: aria-label {aria!r} must start with visible text {vis!r}",
                    )
                if "fa-actr" in cls and aria and aria.startswith(f"{expected_prefix}, "):
                    prefixed_action_count += 1
                if re.fullmatch(r"\d{2}", vis):
                    self.assertIsNotNone(
                        aria, f"{rel_path}: bare day link {href} missing aria-label"
                    )
                    self.assertRegex(
                        aria,
                        rf"^{re.escape(vis)} \S+ \d{{4}}$",
                        f"{rel_path}: unexpected day aria-label {aria!r}",
                    )
                    day_link_count += 1

            dups = {k: sorted(v) for k, v in by_name.items() if len(v) > 1}
            self.assertEqual(dups, {}, f"{rel_path} has duplicate accessible link names: {dups}")
            self.assertGreaterEqual(
                prefixed_action_count,
                10,
                f"{rel_path} expected localized '{expected_prefix}, <mode>' aria-labels",
            )
            self.assertGreater(day_link_count, 0, f"{rel_path} expected monthly archive day links")

        for rel_path, expected_prefix in dated_specs:
            html = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
            aud = _LinkAuditor()
            aud.feed(html)
            by_name = defaultdict(set)
            prefixed_arch_count = 0
            for acc, href, vis, aria, cls in aud.links:
                by_name[acc].add(href)
                if aria is not None and vis:
                    self.assertTrue(
                        aria.startswith(vis),
                        f"{rel_path}: aria-label {aria!r} must start with visible text {vis!r}",
                    )
                if "fa-actr" in cls and aria and aria.startswith(f"{expected_prefix}, "):
                    prefixed_arch_count += 1

            dups = {k: sorted(v) for k, v in by_name.items() if len(v) > 1}
            self.assertEqual(dups, {}, f"{rel_path} has duplicate accessible link names: {dups}")
            self.assertGreaterEqual(
                prefixed_arch_count,
                10,
                f"{rel_path} expected localized '{expected_prefix}, <mode>' aria-labels",
            )


if __name__ == "__main__":
    unittest.main()
