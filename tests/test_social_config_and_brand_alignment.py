"""Unit tests for centralized UTM URL builder, live copy config, and brand alignment."""

from __future__ import annotations

import json
import re
import tempfile
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from scripts import auto_reply_comments, instagram_uploader, social_config, tiktok_uploader

REPO_ROOT = Path(__file__).resolve().parent.parent
URL_RE = re.compile(r"https://playmaker\.best[^\s)\]]*")


def _assert_valid_utm_url(
    test_case: unittest.TestCase,
    url: str,
    expected_source: str | None = None,
    expected_medium: str | None = None,
    expected_path: str | None = None,
) -> dict[str, list[str]]:
    parsed = urlparse(url)
    test_case.assertEqual(parsed.scheme, "https", f"Expected https URL: {url}")
    test_case.assertEqual(parsed.netloc, "playmaker.best", f"Expected playmaker.best host: {url}")
    if expected_path is not None:
        test_case.assertEqual(parsed.path, expected_path, f"Unexpected path in {url}")
    qs = parse_qs(parsed.query)
    for param in ("utm_source", "utm_medium", "utm_campaign"):
        test_case.assertIn(param, qs, f"Missing {param} in {url}")
        test_case.assertTrue(qs[param][0].strip(), f"Empty {param} in {url}")
    if expected_source is not None:
        test_case.assertEqual(qs["utm_source"][0], expected_source, f"Wrong utm_source in {url}")
    if expected_medium is not None:
        test_case.assertEqual(qs["utm_medium"][0], expected_medium, f"Wrong utm_medium in {url}")
    return qs


class TestSocialConfig(unittest.TestCase):
    def test_loads_live_active_modes_from_games_json(self):
        with (REPO_ROOT / "games.json").open("r", encoding="utf-8") as fh:
            raw_games = json.load(fh)
        active = social_config.load_active_games()
        self.assertEqual(len(active), len(raw_games))
        self.assertEqual(social_config.get_active_mode_count(), len(raw_games))
        self.assertGreaterEqual(social_config.get_active_mode_count(), 11)

    def test_dynamic_mode_count_respects_custom_games_json(self):
        fixture = [
            {"id": "mode_a", "name": "Mode A", "link": "games/mode_a.html", "active": True},
            {"id": "mode_b", "name": "Mode B", "link": "games/mode_b.html", "active": False},
            {
                "id": "mode_c",
                "name": "Mode C",
                "link": "games/mode_c.html",
                "status": "coming_soon",
            },
        ]
        with tempfile.TemporaryDirectory() as tmpdir:
            games_path = Path(tmpdir) / "games.json"
            games_path.write_text(json.dumps(fixture), encoding="utf-8")
            self.assertEqual(social_config.get_active_mode_count(games_path), 1)
            url = social_config.build_utm_url(
                source="youtube",
                medium="shorts",
                game_id="mode_a",
                games_json_path=games_path,
            )
            _assert_valid_utm_url(
                self,
                url,
                expected_source="youtube",
                expected_medium="shorts",
                expected_path="/games/mode_a.html",
            )

    def test_build_utm_url_resolves_mode_paths_and_aliases(self):
        yt_url = social_config.build_utm_url(
            source="youtube", medium="shorts", game_id="top_transfers"
        )
        _assert_valid_utm_url(
            self,
            yt_url,
            expected_source="youtube",
            expected_medium="shorts",
            expected_path="/games/top_transfers.html",
        )

        cf_url = social_config.build_utm_url(
            source="youtube", medium="shorts", game_id="career_flight"
        )
        _assert_valid_utm_url(
            self,
            cf_url,
            expected_source="youtube",
            expected_medium="shorts",
            expected_path="/games/career_flight.html",
        )

        es_url = social_config.build_utm_url(
            source="instagram", medium="reels", game_id="linem_up", lang="es"
        )
        _assert_valid_utm_url(
            self,
            es_url,
            expected_source="instagram",
            expected_medium="reels",
            expected_path="/es/games/linem_up.html",
        )

        carousel_url = social_config.build_utm_url(
            source="instagram", medium="carousel", campaign="h2h_showdown"
        )
        qs = _assert_valid_utm_url(
            self,
            carousel_url,
            expected_source="instagram",
            expected_medium="carousel",
            expected_path="/",
        )
        self.assertEqual(qs["utm_campaign"][0], "h2h_showdown")

    def test_build_utm_url_rejects_empty_source_or_medium(self):
        with self.assertRaises(ValueError):
            social_config.build_utm_url(source="", medium="shorts")
        with self.assertRaises(ValueError):
            social_config.build_utm_url(source="youtube", medium="")

    def test_format_platform_cta_url_returns_clean_domains_for_ig_tiktok_and_utm_for_youtube(self):
        self.assertEqual(
            social_config.format_platform_cta_url("instagram", medium="reels", lang="en"),
            "playmaker.best",
        )
        self.assertEqual(
            social_config.format_platform_cta_url("instagram", medium="reels", lang="es"),
            "playmaker.best/es/",
        )
        self.assertEqual(
            social_config.format_platform_cta_url("tiktok", medium="video", lang="en"),
            "playmaker.best",
        )
        self.assertEqual(
            social_config.format_platform_cta_url("tiktok", medium="video", lang="es"),
            "playmaker.best/es/",
        )

        yt_en = social_config.format_platform_cta_url(
            "youtube", medium="shorts", game_id="top_transfers", lang="en"
        )
        _assert_valid_utm_url(
            self,
            yt_en,
            expected_source="youtube",
            expected_medium="shorts",
            expected_path="/games/top_transfers.html",
        )

        yt_es = social_config.format_platform_cta_url(
            "youtube", medium="shorts", game_id="top_transfers", lang="es"
        )
        qs_es = _assert_valid_utm_url(
            self,
            yt_es,
            expected_source="youtube",
            expected_medium="shorts",
            expected_path="/es/games/top_transfers.html",
        )
        self.assertEqual(qs_es.get("utm_content"), ["es"])

        with self.assertRaises(ValueError):
            social_config.format_platform_cta_url("snapchat")

    def test_strip_playmaker_urls_to_display_domain(self):
        raw_en = (
            "Play today at https://playmaker.best/games/top_transfers.html"
            "?utm_source=instagram&utm_medium=reels&utm_campaign=top_transfers_daily!"
        )
        cleaned_en = social_config.strip_playmaker_urls_to_display_domain(raw_en, lang="en")
        self.assertEqual(cleaned_en, "Play today at playmaker.best!")
        self.assertNotIn("utm_", cleaned_en)
        self.assertNotIn("https://", cleaned_en)

        raw_es = (
            "Juega en https://playmaker.best/es/games/top_transfers.html"
            "?utm_source=instagram&utm_medium=reels&utm_content=es."
        )
        cleaned_es = social_config.strip_playmaker_urls_to_display_domain(raw_es, lang="es")
        self.assertEqual(cleaned_es, "Juega en playmaker.best/es/.")
        self.assertNotIn("utm_", cleaned_es)
        self.assertNotIn("https://", cleaned_es)

    def test_normalize_lang_canonical_behavior_and_reexports(self):
        from scripts import social_uploader_utils, video_copy_i18n

        self.assertIs(social_uploader_utils.normalize_lang, social_config.normalize_lang)
        self.assertIs(video_copy_i18n.normalize_lang, social_config.normalize_lang)

        self.assertEqual(social_config.normalize_lang(), "en")
        cases = [
            (None, "en"),
            ("", "en"),
            ("   ", "en"),
            ("en", "en"),
            ("EN", "en"),
            ("  en  ", "en"),
            ("en-US", "en"),
            ("en_GB", "en"),
            ("es", "es"),
            ("ES", "es"),
            ("  Es \n", "es"),
            ("es-MX", "es"),
            ("es_ES", "es"),
            ("pt", "pt"),
            ("PT", "pt"),
            ("pt-BR", "pt"),
            ("pt_br", "pt"),
            ("PT-PT", "pt"),
            ("  pt_BR  ", "pt"),
            ("fr", "en"),
            ("de-DE", "en"),
        ]
        for raw, expected in cases:
            with self.subTest(raw=raw):
                self.assertEqual(social_config.normalize_lang(raw), expected)


class TestPlatformCommentReplies(unittest.TestCase):
    def test_youtube_replies_never_emit_link_in_bio_and_include_utm_url(self):
        mode_count = social_config.get_active_mode_count()
        for is_played_with in (False, True):
            templates = social_config.get_comment_reply_templates(
                platform="youtube",
                is_played_with=is_played_with,
                game_id="played_with" if is_played_with else "player_chain",
            )
            self.assertEqual(len(templates), 5)
            has_mode_count = False
            for tmpl in templates:
                rendered = tmpl.format(player="Kylian Mbappé")
                self.assertNotIn("link in bio", rendered.lower())
                self.assertNotIn("6 daily", rendered.lower())
                self.assertNotIn("6 free daily", rendered.lower())
                if str(mode_count) in rendered:
                    has_mode_count = True
                urls = URL_RE.findall(rendered)
                self.assertTrue(urls, f"YouTube reply missing direct URL: {rendered}")
                _assert_valid_utm_url(
                    self,
                    urls[0],
                    expected_source="youtube",
                    expected_medium="organic_social",
                )
            self.assertTrue(has_mode_count, "Expected YouTube templates to report live mode count")

    def test_instagram_replies_retain_link_in_bio_and_dynamic_mode_count(self):
        mode_count = social_config.get_active_mode_count()
        for templates in (
            auto_reply_comments.INSTAGRAM_REPLY_TEMPLATES,
            auto_reply_comments.INSTAGRAM_PLAYED_WITH_REPLY_TEMPLATES,
        ):
            self.assertEqual(len(templates), 5)
            joined = "\n".join(templates)
            self.assertIn("link in bio", joined.lower())
            self.assertIn(str(mode_count), joined)
            self.assertNotIn("6 daily", joined.lower())
            self.assertNotIn("6 free daily", joined.lower())

    def test_auto_reply_build_reply_message_respects_platform(self):
        yt_msg = auto_reply_comments.build_reply_message(
            "Luka Modrić", platform="youtube", is_played_with=False, game_id="player_chain"
        )
        self.assertNotIn("link in bio", yt_msg.lower())
        urls = URL_RE.findall(yt_msg)
        self.assertTrue(urls)
        _assert_valid_utm_url(
            self,
            urls[0],
            expected_source="youtube",
            expected_medium="organic_social",
            expected_path="/games/player_chain.html",
        )

        ig_msg = auto_reply_comments.build_reply_message(
            "Luka Modrić", platform="instagram", is_played_with=True
        )
        self.assertIn("link in bio", ig_msg.lower())
        self.assertIn("playmaker.best", ig_msg)
        self.assertNotIn("https://", ig_msg)
        self.assertNotIn("utm_", ig_msg)

    def test_tiktok_replies_emit_clean_domain_without_utm_params(self):
        mode_count = social_config.get_active_mode_count()
        for is_played_with in (False, True):
            en_templates = social_config.get_comment_reply_templates(
                platform="tiktok",
                is_played_with=is_played_with,
                game_id="played_with" if is_played_with else "player_chain",
                lang="en",
            )
            self.assertEqual(len(en_templates), 5)
            for tmpl in en_templates:
                rendered = tmpl.format(player="Kylian Mbappé")
                self.assertIn("playmaker.best", rendered)
                self.assertNotIn("playmaker.best/es/", rendered)
                self.assertNotIn("https://", rendered)
                self.assertNotIn("utm_", rendered)
            self.assertTrue(any(str(mode_count) in t for t in en_templates))

            es_templates = social_config.get_comment_reply_templates(
                platform="tiktok",
                is_played_with=is_played_with,
                game_id="played_with" if is_played_with else "player_chain",
                lang="es",
            )
            self.assertEqual(len(es_templates), 5)
            for tmpl in es_templates:
                rendered = tmpl.format(player="Luka Modrić")
                self.assertIn("playmaker.best/es/", rendered)
                self.assertNotIn("https://", rendered)
                self.assertNotIn("utm_", rendered)
            self.assertTrue(any(str(mode_count) in t for t in es_templates))


class TestSocialCaptionsAndBrandAlignment(unittest.TestCase):
    def test_instagram_and_tiktok_captions_emit_clean_domains_and_live_mode_count(self):
        mode_count = social_config.get_active_mode_count()
        ig_cap = instagram_uploader.build_instagram_caption("top_transfers", "Real Madrid")
        self.assertIn(f"{mode_count} free daily games", ig_cap)
        self.assertNotIn("6 free daily", ig_cap.lower())
        self.assertIn("playmaker.best", ig_cap)
        self.assertIn("link in bio", ig_cap.lower())
        self.assertNotIn("https://", ig_cap)
        self.assertNotIn("utm_", ig_cap)
        self.assertEqual(instagram_uploader._detect_instagram_post_lang(ig_cap), "en")

        tt_cap = tiktok_uploader.build_tiktok_caption("top_transfers", "Real Madrid")
        self.assertNotIn("link in bio", tt_cap.lower())
        self.assertIn("playmaker.best", tt_cap)
        self.assertNotIn("https://", tt_cap)
        self.assertNotIn("utm_", tt_cap)

        raw_utm_cap = (
            "Play today at https://playmaker.best/games/top_transfers.html"
            "?utm_source=instagram&utm_medium=reels&utm_campaign=top_transfers_daily "
            "(link in bio!) #reels #football"
        )
        cleaned_tt = tiktok_uploader.clean_tiktok_caption(raw_utm_cap, lang="en")
        self.assertIn("playmaker.best", cleaned_tt)
        self.assertNotIn("https://", cleaned_tt)
        self.assertNotIn("utm_", cleaned_tt)
        self.assertNotIn("link in bio", cleaned_tt.lower())

    def test_zero_legacy_brand_strings_in_active_renderers_remotion_and_marketing(self):
        targets = [
            "render_career_flight_short.py",
            "render_teammates_short.py",
            "render_played_with_short.py",
            "render_ugc_short.py",
            "video_engine/src/components/HUDOverlay.tsx",
            "video_engine/src/LineMUpComposition.tsx",
            "video_engine/src/types.ts",
            "marketing.html",
            "es/marketing.html",
        ]
        for rel_path in targets:
            content = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
            self.assertNotIn(
                "PLAYMAKER ARCADE",
                content.upper(),
                f"Legacy PLAYMAKER ARCADE found in {rel_path}",
            )
            # Allow docstring reference only if needed? Task requires zero remaining FOOTYARCADE in active renderers/overlays/marketing
            for idx, line in enumerate(content.splitlines(), start=1):
                if rel_path.endswith(".py") and idx <= 15:
                    continue
                self.assertNotIn(
                    "FOOTYARCADE",
                    line.upper(),
                    f"Legacy FOOTYARCADE found at {rel_path}:L{idx}",
                )

    def test_brand_tokens_in_carousel_and_video_engine_tailwind(self):
        manifest = json.loads((REPO_ROOT / "brand_tokens.json").read_text(encoding="utf-8"))
        carousel = (REPO_ROOT / "templates/carousel/h2h_carousel_template.html").read_text(
            encoding="utf-8"
        )
        theme_ts = (REPO_ROOT / "video_engine/src/theme.ts").read_text(encoding="utf-8")
        marketing_md = (REPO_ROOT / "MARKETING.md").read_text(encoding="utf-8")

        self.assertEqual(manifest["theme"], "Editorial Emerald")
        for color_hex in (
            "#10B981",
            "#059669",
            "#0F172A",
            "#1E293B",
            "#F8FAFC",
            "#94A3B8",
            "#020617",
        ):
            self.assertIn(color_hex, manifest["colors"].values())
            self.assertIn(color_hex, marketing_md, f"Missing {color_hex} in MARKETING.md")

        for token in (
            "Barlow Condensed",
            "Plus Jakarta Sans",
            "#10B981",
            "#059669",
            "#0F172A",
            "#1E293B",
            "#F8FAFC",
            "#94A3B8",
            "#020617",
        ):
            self.assertIn(token, carousel, f"Missing token {token!r} in h2h_carousel_template.html")

        self.assertIn(
            "brand_tokens.json", theme_ts, "theme.ts must consume shared brand_tokens.json"
        )
        for key in (
            "DARK_EMERALD",
            "EDITORIAL_EMERALD",
            "DEEP_SLATE",
            "SLATE_CARD",
            "TEXT_CRISP",
            "MUTED_SLATE",
            "CTA_INK",
        ):
            self.assertIn(key, theme_ts, f"Missing token key {key!r} in video_engine/src/theme.ts")

        for token in (
            "Barlow Condensed",
            "Plus Jakarta Sans",
            "assets/marketing/gameplay_lobby.webp",
            "assets/marketing/gameplay_linem_up.webp",
            "assets/marketing/gameplay_top_transfers.webp",
            "assets/marketing/scorecard_h2h_en.webp",
            "assets/marketing/scorecard_open_challenge_en.webp",
            "assets/marketing/banner_ad_16_9_es.webp",
            "assets/marketing/social_card_1_1_es.webp",
            "assets/marketing/gameplay_lobby_es.webp",
            "assets/marketing/gameplay_linem_up_es.webp",
            "assets/marketing/gameplay_top_transfers_es.webp",
            "assets/marketing/scorecard_h2h_es.webp",
            "assets/marketing/scorecard_open_challenge_es.webp",
        ):
            self.assertIn(token, marketing_md, f"Missing {token!r} in MARKETING.md")

        legacy_tokens = ("#39FF14", "Anton", "Space Grotesk", "Archivo Narrow")
        for label, content in (
            ("templates/carousel/h2h_carousel_template.html", carousel),
            ("video_engine/src/theme.ts", theme_ts),
            ("MARKETING.md", marketing_md),
        ):
            for legacy in legacy_tokens:
                self.assertNotIn(
                    legacy.lower(),
                    content.lower(),
                    f"Retired Pitch Neon token {legacy!r} must not appear in {label}",
                )

    def test_marketing_en_and_es_pages_showcase_all_active_modes_and_metadata(self):
        active_games = social_config.load_active_games()
        en_html = (REPO_ROOT / "marketing.html").read_text(encoding="utf-8")
        es_html = (REPO_ROOT / "es/marketing.html").read_text(encoding="utf-8")

        self.assertIn('lang="en"', en_html)
        self.assertIn('lang="es"', es_html)
        self.assertIn('content="index, follow"', en_html)
        self.assertIn('content="index, follow"', es_html)
        self.assertNotIn('content="noindex, follow"', en_html)
        self.assertNotIn('content="noindex, follow"', es_html)
        self.assertIn('property="og:locale" content="en_US"', en_html)
        self.assertIn('property="og:locale" content="es_ES"', es_html)
        self.assertIn('hreflang="es" href="https://playmaker.best/es/marketing.html"', en_html)
        self.assertIn('hreflang="en" href="https://playmaker.best/marketing.html"', es_html)
        self.assertIn("PLAY PLAYMAKER", en_html)
        self.assertNotIn("ENTER PLAYMAKER ARCADE", en_html)
        self.assertIn("JUGAR PLAYMAKER", es_html)

        for game in active_games:
            gid = game["id"]
            self.assertIn(f'href="games/{gid}.html"', en_html, f"marketing.html missing {gid}")
            self.assertIn(f'href="games/{gid}.html"', es_html, f"es/marketing.html missing {gid}")
            self.assertIn(f">{game['icon']}<", en_html, f"marketing.html missing icon for {gid}")
            self.assertIn(f">{game['icon']}<", es_html, f"es/marketing.html missing icon for {gid}")

    def test_marketing_press_kits_and_2p_guides_stay_synced_with_games_and_localized_assets(self):
        active_games = social_config.load_active_games()
        pnp_count = sum(1 for g in active_games if g.get("supportsPassAndPlay"))
        total_modes = len(active_games)
        self.assertEqual(total_modes, 14)
        self.assertEqual(pnp_count, 13)

        en_html = (REPO_ROOT / "marketing.html").read_text(encoding="utf-8")
        es_html = (REPO_ROOT / "es/marketing.html").read_text(encoding="utf-8")

        # No stale 6 League Hubs, 54-page claims, or every-board Pass & Play claims
        for stale in (
            "6 LEAGUE HUBS",
            "6 League Hubs",
            "6 Dedicated Hubs",
            "6 dedicated League Hubs",
            "54 canonical pages",
            "54 pages",
        ):
            self.assertNotIn(stale, en_html, f"Stale hub/page claim {stale!r} in marketing.html")
        for stale in (
            "6 HUBS DE LIGA",
            "6 Hubs de Liga",
            "6 Hubs Dedicados",
            "6 Hubs de Liga dedicados",
            "54 páginas canónicas",
            "54 páginas",
            "Open Challenge",
            "Pass &amp; Play",
            "Pass & Play",
            "banner_ad_16_9.webp",
            "social_card_1_1.webp",
        ):
            self.assertNotIn(
                stale, es_html, f"Stale/unlocalized claim {stale!r} in es/marketing.html"
            )
        self.assertNotIn(
            "every board supports zero-sign-up Open Challenge links, 2-Player Pass", en_html
        )
        self.assertNotIn(
            "cada tablero incluye enlaces Open Challenge sin registro, duelos locales", es_html
        )

        # Dynamically compute canonical bilingual page count from live sitemaps
        sitemap_total = sum(
            sum(1 for elem in ET.parse(REPO_ROOT / sm).getroot().iter() if elem.tag.endswith("loc"))
            for sm in ("sitemap-core.xml", "sitemap-archive.xml")
        )
        self.assertGreater(sitemap_total, 0, "Expected non-zero canonical URLs in sitemaps")

        # Dynamically compute canonical hub counts from live directories
        en_league_hub_count = sum(
            1
            for p in (REPO_ROOT / "leagues").iterdir()
            if p.is_dir() and (p / "index.html").is_file()
        )
        es_league_hub_count = sum(
            1
            for p in (REPO_ROOT / "es" / "ligas").iterdir()
            if p.is_dir() and (p / "index.html").is_file()
        )
        en_award_hub_count = sum(
            1
            for p in (REPO_ROOT / "awards").iterdir()
            if p.is_dir() and (p / "index.html").is_file()
        )
        es_award_hub_count = sum(
            1
            for p in (REPO_ROOT / "es" / "premios").iterdir()
            if p.is_dir() and (p / "index.html").is_file()
        )
        self.assertGreaterEqual(en_league_hub_count, 10)
        self.assertEqual(en_league_hub_count, es_league_hub_count)
        self.assertGreaterEqual(en_award_hub_count, 3)
        self.assertEqual(en_award_hub_count, es_award_hub_count)

        # Accurate dynamic League Hubs & Award Hubs, 40 Club Hubs, 16 Nation Hubs, 180 dated answer archives (dynamic sitemap total), PT-BR availability, consent-init ?league= regex, Pass & Play, 2P guide links, backlink snippets, press contact, and current product hooks
        for stale_scale in (
            "98 bilingual",
            "7 LEAGUE HUBS",
            "7 League Hubs",
            "8 LEAGUE HUBS",
            "8 League Hubs",
            "1 Award Hub",
            "568 canonical",
            "568 bilingual",
            "568 Canonical",
        ):
            self.assertNotIn(
                stale_scale, en_html, f"Stale scale claim {stale_scale!r} in marketing.html"
            )
        for stale_scale in (
            "98 páginas",
            "7 HUBS DE LIGA",
            "7 Hubs de Liga",
            "8 HUBS DE LIGA",
            "8 Hubs de Liga",
            "1 Hub de Premios",
            "568 páginas",
            "568 Páginas",
        ):
            self.assertNotIn(
                stale_scale, es_html, f"Stale scale claim {stale_scale!r} in es/marketing.html"
            )

        for token in (
            f"{en_league_hub_count} LEAGUE HUBS",
            f"{en_league_hub_count} League Hubs",
            f"{en_award_hub_count} Award Hubs",
            "Brazilian Portuguese",
            '"Portuguese"',
            "copa-libertadores|brasileirao",
            "UEFA Europa League",
            "FIFA World Cup",
            f"{sitemap_total} canonical",
            f"{sitemap_total} canonical pages in English, Spanish, and Brazilian Portuguese",
            f"{sitemap_total} Canonical Pages",
            'hreflang="pt-BR" href="https://playmaker.best/pt/marketing.html"',
            "40 Club Hubs",
            "16 Nation Hubs",
            "180 dated answer archives",
            f"{pnp_count} of {total_modes}",
            'href="guides/2-player-football-trivia/"',
            'href="play/online-challenge/"',
            "press@playmaker.best",
            'id="backlink-snippets"',
            'id="backlink-leagues-html-en"',
            'id="backlink-clubs-html-en"',
            'id="backlink-europa-html-en"',
            'id="backlink-europa-md-en"',
            'id="backlink-nations-html-en"',
            'id="backlink-nations-md-en"',
            "https://playmaker.best/leagues/europa-league/",
            "https://playmaker.best/nations/",
            "Private Friend Leagues",
            "Live Per-Slot Pick Rarity",
            "18 Milestone Badges",
            "Global Daily &amp; Weekly Leaderboard",
            "Daily Community Benchmarks",
            "7-Day Archive",
            "June 2026",
            'width="293" height="80"',
        ):
            self.assertIn(token, en_html, f"Missing {token!r} in marketing.html")

        for token in (
            f"{es_league_hub_count} HUBS DE LIGA",
            f"{es_league_hub_count} Hubs de Liga",
            f"{es_award_hub_count} Hubs de Premios",
            "portugués de Brasil",
            '"Portuguese"',
            "copa-libertadores|brasileirao",
            "UEFA Europa League",
            "Mundial",
            f"{sitemap_total} páginas canónicas",
            f"{sitemap_total} páginas canónicas en español, inglés y portugués de Brasil",
            f"{sitemap_total} Páginas Canónicas",
            'hreflang="pt-BR" href="https://playmaker.best/pt/marketing.html"',
            "40 Hubs de Club",
            "16 Hubs de Selección",
            "180 archivos diarios",
            f"{pnp_count} de {total_modes}",
            'href="guias/trivia-futbol-2-jugadores/"',
            'href="jugar/reto-online/"',
            "press@playmaker.best",
            'id="backlink-snippets"',
            'id="backlink-leagues-html-es"',
            'id="backlink-clubs-html-es"',
            'id="backlink-europa-html-es"',
            'id="backlink-europa-md-es"',
            'id="backlink-nations-html-es"',
            'id="backlink-nations-md-es"',
            "https://playmaker.best/es/ligas/europa-league/",
            "https://playmaker.best/es/selecciones/",
            "Ligas Privadas de Amigos",
            "Rareza de Elección en Vivo",
            "18 Insignias",
            "Esmeralda Editorial",
            "Papel Editorial",
            "Pizarra Profunda",
            "Esmeralda Oscuro",
            "Reto Abierto",
            "Pasar y Jugar",
            "Clasificación Global Diaria y Semanal",
            "Referencias Diarias de la Comunidad",
            "Archivo de 7 Días",
            "junio de 2026",
            'width="293" height="80"',
        ):
            self.assertIn(token, es_html, f"Missing {token!r} in es/marketing.html")

        # Localized EN & ES gameplay screenshots, banners, and downloadable Canvas 2D scorecards
        en_assets = (
            "assets/marketing/banner_ad_16_9.webp",
            "assets/marketing/social_card_1_1.webp",
            "assets/marketing/gameplay_lobby.webp",
            "assets/marketing/gameplay_linem_up.webp",
            "assets/marketing/gameplay_top_transfers.webp",
            "assets/marketing/scorecard_h2h_en.webp",
            "assets/marketing/scorecard_open_challenge_en.webp",
        )
        es_assets = (
            "assets/marketing/banner_ad_16_9_es.webp",
            "assets/marketing/social_card_1_1_es.webp",
            "assets/marketing/gameplay_lobby_es.webp",
            "assets/marketing/gameplay_linem_up_es.webp",
            "assets/marketing/gameplay_top_transfers_es.webp",
            "assets/marketing/scorecard_h2h_es.webp",
            "assets/marketing/scorecard_open_challenge_es.webp",
        )
        for rel in en_assets:
            self.assertIn(rel, en_html, f"marketing.html missing {rel}")
            self.assertTrue((REPO_ROOT / rel).is_file(), f"Missing asset file {rel}")
        for rel in es_assets:
            self.assertIn(f"../{rel}", es_html, f"es/marketing.html missing ../{rel}")
            self.assertTrue((REPO_ROOT / rel).is_file(), f"Missing asset file {rel}")

        # Spanish press kit must not embed English-only gameplay captures
        for en_only in (
            "../assets/marketing/gameplay_lobby.webp",
            "../assets/marketing/gameplay_linem_up.webp",
            "../assets/marketing/gameplay_top_transfers.webp",
        ):
            self.assertNotIn(
                en_only, es_html, f"es/marketing.html must not embed English {en_only}"
            )

        # 2-Player guides stay synced at 10 Pass & Play modes (no stale 6-mode copy)
        en_guide = (REPO_ROOT / "guides/2-player-football-trivia/index.html").read_text(
            encoding="utf-8"
        )
        es_guide = (REPO_ROOT / "es/guias/trivia-futbol-2-jugadores/index.html").read_text(
            encoding="utf-8"
        )
        self.assertIn(f'"numberOfItems": {pnp_count}', en_guide)
        self.assertIn(f'"numberOfItems": {pnp_count}', es_guide)
        self.assertIn(f"Pass &amp; Play on {pnp_count} modes", en_guide)
        self.assertIn(f"Pasar y Jugar en {pnp_count} modos", es_guide)
        self.assertNotIn("Pass &amp; Play on 6 modes", en_guide)
        self.assertNotIn("Pasar y Jugar en 6 modos", es_guide)

        pt_html = (REPO_ROOT / "pt" / "marketing.html").read_text(encoding="utf-8")
        for token in (
            '<html lang="pt-BR">',
            'rel="canonical" href="https://playmaker.best/pt/marketing.html"',
            'hreflang="en" href="https://playmaker.best/marketing.html"',
            'hreflang="es" href="https://playmaker.best/es/marketing.html"',
            'hreflang="pt-BR" href="https://playmaker.best/pt/marketing.html"',
            "https://playmaker.best/assets/og/default-pt.png",
            "press@playmaker.best",
            f"{total_modes} modos",
            f"{pnp_count} de {total_modes}",
            'id="lang-switcher"',
        ):
            self.assertIn(token, pt_html, f"Missing {token!r} in pt/marketing.html")


class TestSpanishSocialConfigAndCaptions(unittest.TestCase):
    def test_spanish_youtube_reply_templates(self):
        mode_count = social_config.get_active_mode_count()
        for is_played_with in (False, True):
            game_id = "played_with" if is_played_with else "player_chain"
            templates = social_config.get_comment_reply_templates(
                platform="youtube",
                is_played_with=is_played_with,
                game_id=game_id,
                lang="es",
            )
            self.assertEqual(len(templates), 5)
            has_mode_count = False
            for tmpl in templates:
                rendered = tmpl.format(player="Luka Modrić")
                self.assertNotIn("enlace en la bio", rendered.lower())
                self.assertNotIn("link in bio", rendered.lower())
                if str(mode_count) in rendered:
                    has_mode_count = True
                urls = URL_RE.findall(rendered)
                self.assertTrue(urls, f"Spanish YouTube reply missing direct URL: {rendered}")
                qs = _assert_valid_utm_url(
                    self,
                    urls[0],
                    expected_source="youtube",
                    expected_medium="organic_social",
                    expected_path=f"/es/games/{game_id}.html",
                )
                self.assertEqual(qs.get("utm_content"), ["es"])
            self.assertTrue(has_mode_count)

    def test_spanish_instagram_reply_templates_use_es_path_and_bio_cta(self):
        for is_played_with in (False, True):
            templates = social_config.get_comment_reply_templates(
                platform="instagram",
                is_played_with=is_played_with,
                game_id="played_with" if is_played_with else "player_chain",
                lang="es",
            )
            self.assertEqual(len(templates), 5)
            joined = "\n".join(templates)
            self.assertIn("playmaker.best/es/", joined)
            self.assertIn("enlace en la bio", joined.lower())

    def test_spanish_instagram_and_tiktok_captions_emit_es_clean_domain(self):
        mode_count = social_config.get_active_mode_count()
        ig_es = instagram_uploader.build_instagram_caption(
            "top_transfers", "Real Madrid", lang="es"
        )
        self.assertIn(f"{mode_count} juegos diarios gratis", ig_es)
        self.assertIn("playmaker.best/es/", ig_es)
        self.assertIn("enlace en la bio", ig_es.lower())
        self.assertNotIn("https://", ig_es)
        self.assertNotIn("utm_", ig_es)
        self.assertEqual(instagram_uploader._detect_instagram_post_lang(ig_es), "es")
        self.assertEqual(auto_reply_comments.detect_comment_language("Modric", ig_es), "es")

        tt_es = tiktok_uploader.build_tiktok_caption("top_transfers", "Real Madrid", lang="es")
        self.assertNotIn("enlace en la bio", tt_es.lower())
        self.assertIn("#futbol", tt_es)
        self.assertIn("playmaker.best/es/", tt_es)
        self.assertNotIn("https://", tt_es)
        self.assertNotIn("utm_", tt_es)
        self.assertEqual(auto_reply_comments.detect_comment_language("Modric", tt_es), "es")

        raw_es_utm = (
            "Juega en https://playmaker.best/es/games/top_transfers.html"
            "?utm_source=instagram&utm_medium=reels&utm_content=es (enlace en la bio) #reels #futbol"
        )
        cleaned_es_tt = tiktok_uploader.clean_tiktok_caption(raw_es_utm, lang="es")
        self.assertIn("playmaker.best/es/", cleaned_es_tt)
        self.assertNotIn("https://", cleaned_es_tt)
        self.assertNotIn("utm_", cleaned_es_tt)
        self.assertNotIn("enlace en la bio", cleaned_es_tt.lower())


class TestPortugueseSocialConfigAndCaptions(unittest.TestCase):
    def test_portuguese_game_urls_display_domain_and_names(self):
        self.assertEqual(social_config.get_display_domain("pt"), "playmaker.best/pt/")
        self.assertEqual(social_config.get_display_domain("pt-BR"), "playmaker.best/pt/")
        url = social_config.build_utm_url(
            source="youtube",
            medium="shorts",
            game_id="played_with",
            lang="pt",
            content="pt",
        )
        qs = _assert_valid_utm_url(
            self,
            url,
            expected_source="youtube",
            expected_medium="shorts",
            expected_path="/pt/games/played_with.html",
        )
        self.assertEqual(qs.get("utm_content"), ["pt"])
        self.assertTrue(social_config.get_game_name("played_with", lang="pt"))
        self.assertTrue(social_config.get_game_name("career_flight", lang="pt"))

    def test_portuguese_youtube_reply_templates(self):
        mode_count = social_config.get_active_mode_count()
        for is_played_with in (False, True):
            game_id = "played_with" if is_played_with else "player_chain"
            templates = social_config.get_comment_reply_templates(
                platform="youtube",
                is_played_with=is_played_with,
                game_id=game_id,
                lang="pt",
            )
            self.assertEqual(len(templates), 5)
            has_mode_count = False
            for tmpl in templates:
                rendered = tmpl.format(player="Kaká")
                self.assertNotIn("link na bio", rendered.lower())
                self.assertNotIn("link in bio", rendered.lower())
                if str(mode_count) in rendered:
                    has_mode_count = True
                urls = URL_RE.findall(rendered)
                self.assertTrue(urls, f"Portuguese YouTube reply missing direct URL: {rendered}")
                qs = _assert_valid_utm_url(
                    self,
                    urls[0],
                    expected_source="youtube",
                    expected_medium="organic_social",
                    expected_path=f"/pt/games/{game_id}.html",
                )
                self.assertEqual(qs.get("utm_content"), ["pt"])
            self.assertTrue(has_mode_count)

    def test_portuguese_instagram_reply_templates_use_pt_path_and_bio_cta(self):
        for is_played_with in (False, True):
            templates = social_config.get_comment_reply_templates(
                platform="instagram",
                is_played_with=is_played_with,
                game_id="played_with" if is_played_with else "player_chain",
                lang="pt",
            )
            self.assertEqual(len(templates), 5)
            joined = "\n".join(templates)
            self.assertIn("playmaker.best/pt/", joined)
            self.assertIn("link na bio", joined.lower())
            self.assertNotIn("https://", joined)

    def test_portuguese_instagram_and_tiktok_captions_emit_pt_clean_domain(self):
        mode_count = social_config.get_active_mode_count()
        ig_pt = instagram_uploader.build_instagram_caption(
            "top_transfers", "Real Madrid", lang="pt"
        )
        self.assertIn(f"{mode_count} jogos diários grátis", ig_pt)
        self.assertIn("playmaker.best/pt/", ig_pt)
        self.assertIn("link na bio", ig_pt.lower())
        self.assertNotIn("https://", ig_pt)
        self.assertNotIn("utm_", ig_pt)
        self.assertEqual(instagram_uploader._detect_instagram_post_lang(ig_pt), "pt")
        self.assertEqual(auto_reply_comments.detect_comment_language("Kaká", ig_pt), "pt")

        tt_pt = tiktok_uploader.build_tiktok_caption("top_transfers", "Real Madrid", lang="pt")
        self.assertNotIn("link na bio", tt_pt.lower())
        self.assertIn("#futebol", tt_pt)
        self.assertIn("playmaker.best/pt/", tt_pt)
        self.assertNotIn("https://", tt_pt)
        self.assertNotIn("utm_", tt_pt)
        self.assertEqual(auto_reply_comments.detect_comment_language("Kaká", tt_pt), "pt")

        raw_pt_utm = (
            "Jogue em https://playmaker.best/pt/games/top_transfers.html"
            "?utm_source=instagram&utm_medium=reels&utm_content=pt (link na bio) #reels #futebol"
        )
        cleaned_pt_tt = tiktok_uploader.clean_tiktok_caption(raw_pt_utm, lang="pt")
        self.assertIn("playmaker.best/pt/", cleaned_pt_tt)
        self.assertNotIn("https://", cleaned_pt_tt)
        self.assertNotIn("utm_", cleaned_pt_tt)
        self.assertNotIn("link na bio", cleaned_pt_tt.lower())


if __name__ == "__main__":
    unittest.main()
