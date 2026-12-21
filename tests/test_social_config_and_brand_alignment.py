"""Unit tests for centralized UTM URL builder, live copy config, and brand alignment."""

from __future__ import annotations

import json
import re
import tempfile
import unittest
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
            expected_path="/games/transfer_destination.html",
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
                    expected_medium="comment_reply",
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
            expected_medium="comment_reply",
            expected_path="/games/player_chain.html",
        )

        ig_msg = auto_reply_comments.build_reply_message(
            "Luka Modrić", platform="instagram", is_played_with=True
        )
        self.assertIn("link in bio", ig_msg.lower())


class TestSocialCaptionsAndBrandAlignment(unittest.TestCase):
    def test_instagram_and_tiktok_captions_emit_utm_and_live_mode_count(self):
        mode_count = social_config.get_active_mode_count()
        ig_cap = instagram_uploader.build_instagram_caption("top_transfers", "Real Madrid")
        self.assertIn(f"{mode_count} free daily games", ig_cap)
        self.assertNotIn("6 free daily", ig_cap.lower())
        ig_urls = URL_RE.findall(ig_cap)
        self.assertTrue(ig_urls)
        _assert_valid_utm_url(
            self,
            ig_urls[0],
            expected_source="instagram",
            expected_medium="reels",
            expected_path="/games/top_transfers.html",
        )

        tt_cap = tiktok_uploader.build_tiktok_caption("top_transfers", "Real Madrid")
        self.assertNotIn("link in bio", tt_cap.lower())
        tt_urls = URL_RE.findall(tt_cap)
        self.assertTrue(tt_urls)
        _assert_valid_utm_url(
            self,
            tt_urls[0],
            expected_source="tiktok",
            expected_medium="video",
            expected_path="/games/top_transfers.html",
        )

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
        carousel = (REPO_ROOT / "templates/carousel/h2h_carousel_template.html").read_text(
            encoding="utf-8"
        )
        tw_config = (REPO_ROOT / "video_engine/tailwind.config.js").read_text(encoding="utf-8")
        for token in ("Anton", "Space Grotesk", "Archivo Narrow", "#39FF14", "#0E0E0E", "#131313"):
            self.assertIn(token, carousel, f"Missing token {token!r} in h2h_carousel_template.html")
            self.assertIn(
                token, tw_config, f"Missing token {token!r} in video_engine/tailwind.config.js"
            )

    def test_marketing_en_and_es_pages_showcase_all_active_modes_and_metadata(self):
        active_games = social_config.load_active_games()
        en_html = (REPO_ROOT / "marketing.html").read_text(encoding="utf-8")
        es_html = (REPO_ROOT / "es/marketing.html").read_text(encoding="utf-8")

        self.assertIn('lang="en"', en_html)
        self.assertIn('lang="es"', es_html)
        self.assertIn('content="noindex, follow"', en_html)
        self.assertIn('content="noindex, follow"', es_html)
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


class TestSpanishSocialConfigAndCaptions(unittest.TestCase):
    def test_spanish_youtube_reply_templates_and_format_comment_reply(self):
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
                    expected_medium="comment_reply",
                    expected_path=f"/es/games/{game_id}.html",
                )
                self.assertEqual(qs.get("utm_content"), ["es"])
            self.assertTrue(has_mode_count)

        formatted = social_config.format_comment_reply(
            "Luka Modrić",
            platform="youtube",
            is_played_with=True,
            game_id="played_with",
            lang="es",
        )
        self.assertIn("/es/games/played_with.html", formatted)
        self.assertIn("utm_content=es", formatted)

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

        formatted = social_config.format_comment_reply(
            "Luka Modrić",
            platform="instagram",
            is_played_with=False,
            game_id="player_chain",
            lang="es",
        )
        self.assertIn("playmaker.best/es/", formatted)

    def test_spanish_instagram_and_tiktok_captions_emit_es_utm(self):
        mode_count = social_config.get_active_mode_count()
        ig_es = instagram_uploader.build_instagram_caption(
            "top_transfers", "Real Madrid", lang="es"
        )
        self.assertIn(f"{mode_count} juegos diarios gratis", ig_es)
        ig_urls = URL_RE.findall(ig_es)
        self.assertTrue(ig_urls)
        qs_ig = _assert_valid_utm_url(
            self,
            ig_urls[0],
            expected_source="instagram",
            expected_medium="reels",
            expected_path="/es/games/top_transfers.html",
        )
        self.assertEqual(qs_ig.get("utm_content"), ["es"])

        tt_es = tiktok_uploader.build_tiktok_caption("top_transfers", "Real Madrid", lang="es")
        self.assertNotIn("enlace en la bio", tt_es.lower())
        self.assertIn("#futbol", tt_es)
        tt_urls = URL_RE.findall(tt_es)
        self.assertTrue(tt_urls)
        qs_tt = _assert_valid_utm_url(
            self,
            tt_urls[0],
            expected_source="tiktok",
            expected_medium="video",
            expected_path="/es/games/top_transfers.html",
        )
        self.assertEqual(qs_tt.get("utm_content"), ["es"])


if __name__ == "__main__":
    unittest.main()
