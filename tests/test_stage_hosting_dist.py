"""Tests for scripts/stage_hosting_dist.py and Firebase Hosting allowlist staging."""

import gzip
import json
import tempfile
import unittest
from pathlib import Path

from scripts.stage_hosting_dist import (
    ALLOWED_ASSET_SUBDIRS,
    ALLOWED_MARKETING_ASSET_EXTENSIONS,
    ALLOWED_PUBLIC_DIRS,
    ALLOWED_ROOT_FILES,
    ALLOWED_RUNTIME_GAMES_JSON_KEYS,
    EXCLUDED_GAMES_SOURCE_FILES,
    EXPECTED_LEAGUE_PACK_COUNT,
    FORBIDDEN_EXTENSIONS,
    HIGH_DIST_RATIO,
    MAX_DIST_BYTES,
    MAX_STAGED_GAMES_JSON_BYTES,
    PUZZLE_ARCHIVE_RETENTION_DAYS,
    WARN_DIST_RATIO,
    _compact_html_whitespace,
    _compute_puzzle_retention_min,
    evaluate_dist_utilization,
    main,
    stage_hosting_dist,
    verify_staged_dist,
)

REPO_ROOT = Path(__file__).resolve().parent.parent


def _synthetic_html_page(
    manifest_href: str,
    icon_href: str,
    *,
    theme_color: str = "#f8fafc",
    include_pwa_buffer: bool = True,
    head_extra: str = "",
    body: str = "ok",
) -> str:
    pwa_buffer = "<script>window.__faPwaBuffer=[];</script>" if include_pwa_buffer else ""
    return (
        "<!DOCTYPE html><html><head>"
        f'<link rel="manifest" href="{manifest_href}"/>'
        f'<meta name="theme-color" content="{theme_color}"/>'
        f'<link rel="apple-touch-icon" sizes="180x180" href="{icon_href}"/>'
        f"{pwa_buffer}"
        f"{head_extra}"
        f"</head><body>{body}</body></html>"
    )


def _build_synthetic_staged_dist(base_dir: Path, *, include_league_pack: bool = True) -> Path:
    """Create a minimal, clean staged dist/ tree for fast isolated negative verification tests."""
    dist_dir = base_dir / "dist"
    dist_dir.mkdir(parents=True, exist_ok=True)

    games_entries = [
        {
            "id": "top_transfers",
            "category": "Transfers",
            "name": "Top Transfers",
            "name_es": "Fichajes Top",
            "description": "Name the ten most expensive football transfers for the daily club or league challenge.",
            "description_es": "Nombra los diez fichajes mas caros del futbol para el reto diario del club o liga.",
            "link": "games/top_transfers.html",
            "link_es": "es/games/top_transfers.html",
            "link_pt": "pt/games/top_transfers.html",
            "icon": "swap_horiz",
            "accentHex": "#059669",
            "initialLives": 5,
            "launchDate": "2026-07-27",
            "cycleDays": 360,
        },
        {
            "id": "club_connect",
            "category": "Clubs",
            "name": "Club Connect",
            "name_es": "Conecta Clubes",
            "description": "Guess football players who played for every club shown in the daily connection puzzle.",
            "description_es": "Adivina futbolistas que jugaron en cada club mostrado en el reto diario.",
            "link": "games/club_connect.html",
            "link_es": "es/games/club_connect.html",
            "link_pt": "pt/games/club_connect.html",
            "icon": "hub",
            "accentHex": "#2563eb",
            "initialLives": 5,
            "launchDate": "2026-07-27",
            "cycleDays": 360,
        },
        {
            "id": "more_or_less",
            "category": "Stats",
            "name": "More or Less",
            "name_es": "Mas o Menos",
            "description": "Compare two football legends across goals, appearances, or transfer fees in each daily round.",
            "description_es": "Compara dos leyendas del futbol en goles, partidos o traspasos en cada ronda diaria.",
            "link": "games/more_or_less.html",
            "link_es": "es/games/more_or_less.html",
            "link_pt": "pt/games/more_or_less.html",
            "icon": "compare_arrows",
            "accentHex": "#d97706",
            "initialLives": 3,
            "launchDate": "2026-07-27",
            "cycleDays": 360,
        },
        {
            "id": "anyone_but",
            "category": "Trivia",
            "name": "Anyone But",
            "name_es": "Cualquiera Menos",
            "description": "Find a valid footballer matching every clue while avoiding the excluded star player.",
            "description_es": "Encuentra un futbolista valido que cumpla todas las pistas evitando al jugador excluido.",
            "link": "games/anyone_but.html",
            "link_es": "es/games/anyone_but.html",
            "link_pt": "pt/games/anyone_but.html",
            "icon": "block",
            "accentHex": "#dc2626",
            "initialLives": 5,
            "launchDate": "2026-07-27",
            "cycleDays": 360,
        },
    ]

    sitemap_xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
        "<url><loc>https://playmaker.best/</loc></url>"
        "</urlset>"
    )

    for fname in ALLOWED_ROOT_FILES:
        if fname in ("sitemap.xml", "sitemap-core.xml", "sitemap-archive.xml"):
            (dist_dir / fname).write_text(sitemap_xml, encoding="utf-8")
        elif fname == "sw.js":
            (dist_dir / fname).write_text(
                "const PRECACHE_ASSETS = ['./', './index.html', './assets/favicon.png', './assets/favicon-192.png'];",
                encoding="utf-8",
            )
        elif fname == "games.json":
            (dist_dir / fname).write_text(
                json.dumps(games_entries, separators=(",", ":"), ensure_ascii=False),
                encoding="utf-8",
            )
        elif fname == "manifest.json":
            (dist_dir / fname).write_text(
                json.dumps(
                    {
                        "name": "Playmaker",
                        "short_name": "Playmaker",
                        "start_url": "/",
                        "theme_color": "#f8fafc",
                    }
                ),
                encoding="utf-8",
            )
        elif fname == "index.html":
            (dist_dir / fname).write_text(
                _synthetic_html_page(
                    "manifest.json",
                    "assets/apple-touch-icon.png",
                    head_extra=(
                        '<link rel="stylesheet" href="games/footy-ui.min.css"/>'
                        '<link rel="modulepreload" href="games/chunks/chunk-shell.js"/>'
                        '<script type="module" src="games/footy-shell.min.js"></script>'
                    ),
                ),
                encoding="utf-8",
            )
        elif fname.endswith(".html"):
            (dist_dir / fname).write_text(
                _synthetic_html_page("manifest.json", "assets/apple-touch-icon.png"),
                encoding="utf-8",
            )
        else:
            (dist_dir / fname).write_text("ok", encoding="utf-8")

    for dname in ALLOWED_PUBLIC_DIRS:
        d = dist_dir / dname
        d.mkdir(parents=True, exist_ok=True)
        if dname == "assets":
            for icon_name in ("favicon.png", "favicon-192.png", "apple-touch-icon.png"):
                (d / icon_name).write_bytes(f"png:{icon_name}".encode())
            for subdir in ALLOWED_ASSET_SUBDIRS:
                sd = d / subdir
                sd.mkdir(parents=True, exist_ok=True)
                sample_name = "banner.webp" if subdir == "marketing" else "badge.png"
                (sd / sample_name).write_bytes(f"{subdir}:{sample_name}".encode())
        elif dname == "games":
            chunks_dir = d / "chunks"
            chunks_dir.mkdir(parents=True, exist_ok=True)
            (chunks_dir / "chunk-ui.js").write_text(
                "export const uiChunk = true;\n", encoding="utf-8"
            )
            (chunks_dir / "chunk-shell.js").write_text(
                "export const shellChunk = true;\n", encoding="utf-8"
            )
            (d / "footy-ui.min.js").write_text("import './chunks/chunk-ui.js';\n", encoding="utf-8")
            (d / "footy-shell.min.js").write_text(
                "import './chunks/chunk-shell.js';\n", encoding="utf-8"
            )
            (d / "footy-ui.min.css").write_text("body{margin:0;}\n", encoding="utf-8")
            for entry in games_entries:
                gid = entry["id"]
                body = (
                    "<script>const PUZZLE_NUMBER = 42;</script>" if gid == "more_or_less" else "ok"
                )
                (d / f"{gid}.html").write_text(
                    _synthetic_html_page(
                        "../manifest.json",
                        "../assets/apple-touch-icon.png",
                        head_extra=(
                            '<link rel="stylesheet" href="../games/footy-ui.min.css"/>'
                            '<link rel="modulepreload" href="../games/chunks/chunk-ui.js"/>'
                            '<script type="module" src="../games/footy-ui.min.js"></script>'
                        ),
                        body=body,
                    ),
                    encoding="utf-8",
                )
            if include_league_pack:
                (d / "footy-league-mode.min.js").write_text(
                    "export const leagueMode = true;\n", encoding="utf-8"
                )
                pools_dir = d / "league-packs" / "_pools"
                pools_dir.mkdir(parents=True, exist_ok=True)
                (pools_dir / "premier_league_pool.json").write_text(
                    json.dumps(
                        {"valid_players": [f"Premier League Player {i:03d}" for i in range(1, 50)]}
                    ),
                    encoding="utf-8",
                )
                pack_dir = d / "league-packs" / "premier-league" / "top_scorers"
                pack_dir.mkdir(parents=True, exist_ok=True)
                (pack_dir / "index.json").write_text(
                    json.dumps(
                        {
                            "version": "1",
                            "game_id": "top_scorers",
                            "count": 1,
                            "chunk_size": 10,
                            "chunks": ["c0.json"],
                        }
                    ),
                    encoding="utf-8",
                )
                (pack_dir / "c0.json").write_text(
                    json.dumps(
                        {
                            "puzzles": [
                                {
                                    "id": 1,
                                    "data": {
                                        "steps": [
                                            {"valid_players_pool": {"id": "premier_league_pool"}}
                                        ]
                                    },
                                }
                            ]
                        }
                    ),
                    encoding="utf-8",
                )
        elif dname == "es":
            (d / "manifest.json").write_text(
                json.dumps(
                    {
                        "name": "Playmaker ES",
                        "short_name": "Playmaker",
                        "start_url": "/es/",
                        "theme_color": "#f8fafc",
                    }
                ),
                encoding="utf-8",
            )
            es_games_dir = d / "games"
            es_games_dir.mkdir(parents=True, exist_ok=True)
            for entry in games_entries:
                gid = entry["id"]
                (es_games_dir / f"{gid}.html").write_text(
                    _synthetic_html_page(
                        "../manifest.json",
                        "../../assets/apple-touch-icon.png",
                        head_extra=(
                            '<link rel="stylesheet" href="../../games/footy-ui.min.css"/>'
                            '<link rel="modulepreload" href="../../games/chunks/chunk-ui.js"/>'
                            '<script type="module" src="../../games/footy-ui.min.js"></script>'
                        ),
                    ),
                    encoding="utf-8",
                )
            es_resp_dir = d / "respuestas"
            es_resp_dir.mkdir(parents=True, exist_ok=True)
            (es_resp_dir / "index.html").write_text(
                _synthetic_html_page(
                    "../manifest.json",
                    "../../assets/apple-touch-icon.png",
                    body="<main></main>",
                ),
                encoding="utf-8",
            )
        elif dname == "pt":
            (d / "manifest.json").write_text(
                json.dumps(
                    {
                        "name": "Playmaker PT",
                        "short_name": "Playmaker",
                        "start_url": "/pt/",
                        "lang": "pt-BR",
                        "theme_color": "#f8fafc",
                    }
                ),
                encoding="utf-8",
            )
            pt_games_dir = d / "games"
            pt_games_dir.mkdir(parents=True, exist_ok=True)
            for entry in games_entries:
                gid = entry["id"]
                (pt_games_dir / f"{gid}.html").write_text(
                    _synthetic_html_page(
                        "../manifest.json",
                        "../../assets/apple-touch-icon.png",
                        head_extra=(
                            '<link rel="stylesheet" href="../../games/footy-ui.min.css"/>'
                            '<link rel="modulepreload" href="../../games/chunks/chunk-ui.js"/>'
                            '<script type="module" src="../../games/footy-ui.min.js"></script>'
                        ),
                    ),
                    encoding="utf-8",
                )
            (d / "index.html").write_text(
                _synthetic_html_page(
                    "manifest.json",
                    "../assets/apple-touch-icon.png",
                    body="<main></main>",
                ),
                encoding="utf-8",
            )
        elif dname == "answers":
            (d / "index.html").write_text(
                _synthetic_html_page(
                    "../manifest.json",
                    "../assets/apple-touch-icon.png",
                    body="<main></main>",
                ),
                encoding="utf-8",
            )
        elif dname == "guides":
            how_to_dir = d / "how-to-play"
            how_to_dir.mkdir(parents=True, exist_ok=True)
            (how_to_dir / "index.html").write_text(
                _synthetic_html_page(
                    "../../manifest.json",
                    "../../assets/apple-touch-icon.png",
                    head_extra=(
                        '<link rel="stylesheet" href="../../games/footy-ui.min.css"/>'
                        '<link rel="modulepreload" href="../../games/chunks/chunk-shell.js"/>'
                        '<script type="module" src="../../games/footy-shell.min.js"></script>'
                    ),
                ),
                encoding="utf-8",
            )
        else:
            (d / "index.html").write_text(
                _synthetic_html_page("../manifest.json", "../assets/apple-touch-icon.png"),
                encoding="utf-8",
            )

    return dist_dir


class TestStageHostingDist(unittest.TestCase):
    _real_dist_tmp: tempfile.TemporaryDirectory | None = None
    _real_dist_dir: Path | None = None

    @classmethod
    def _get_real_dist_dir(cls) -> Path:
        if cls._real_dist_dir is None:
            cls._real_dist_tmp = tempfile.TemporaryDirectory()
            cls._real_dist_dir = Path(cls._real_dist_tmp.name) / "dist"
            stage_hosting_dist(repo_root=REPO_ROOT, dist_dir=cls._real_dist_dir)
        return cls._real_dist_dir

    @classmethod
    def tearDownClass(cls) -> None:
        if cls._real_dist_tmp is not None:
            cls._real_dist_tmp.cleanup()
            cls._real_dist_tmp = None
            cls._real_dist_dir = None
        super().tearDownClass()

    def test_stage_real_repo_and_verify(self):
        """Staging the real repository populates only allowlisted public files and passes verification."""
        dist_dir = self._get_real_dist_dir()

        errors, stats = verify_staged_dist(dist_dir)
        self.assertEqual(errors, [], f"Unexpected verification errors: {errors}")
        self.assertGreater(stats["files"], 100)
        self.assertGreater(stats["bytes"], 0)
        self.assertLessEqual(stats["bytes"], MAX_DIST_BYTES)
        self.assertGreater(stats["sitemap_routes"], 20)
        self.assertGreater(stats["sw_assets"], 5)
        self.assertGreaterEqual(stats["active_games"], 11)
        self.assertEqual(stats["league_pack_files"], EXPECTED_LEAGUE_PACK_COUNT)
        self.assertGreaterEqual(stats["html_pwa_checked"], 250)
        self.assertFalse((dist_dir / "firebase.json").exists())

        # Confirm all core root files exist
        for fname in ALLOWED_ROOT_FILES:
            self.assertTrue((dist_dir / fname).is_file(), f"Missing {fname} in dist/")
        self.assertTrue((dist_dir / "llms-full.txt").is_file(), "Missing llms-full.txt in dist/")

        # Confirm all public directories exist
        for dname in ALLOWED_PUBLIC_DIRS:
            self.assertTrue((dist_dir / dname).is_dir(), f"Missing {dname}/ in dist/")

        # Confirm allowlisted assets subdirectories and root icons exist
        for subdir in ALLOWED_ASSET_SUBDIRS:
            self.assertTrue(
                (dist_dir / "assets" / subdir).is_dir(),
                f"Missing assets/{subdir}/ in dist/",
            )
        for root_icon in ("favicon.png", "favicon-192.png", "social_share.png", "logo.png"):
            self.assertTrue(
                (dist_dir / "assets" / root_icon).is_file(),
                f"Missing assets/{root_icon} in dist/",
            )

        # Confirm non-web assets subdirectories and media files are absent
        forbidden_asset_entries = [
            "broll",
            "avatar_clips",
            "audio",
            "players",
            "fonts",
            "map",
            "portraits",
            "preview_short.mp4",
        ]
        for entry_name in forbidden_asset_entries:
            self.assertFalse(
                (dist_dir / "assets" / entry_name).exists(),
                f"Leaked non-web asset in dist/assets/: {entry_name}",
            )

        # Confirm internal directories and root files are absent
        forbidden_dirs = [
            "scripts",
            "gas",
            "gas_outreach",
            "video_engine",
            "mockups",
            "docs",
            "supabase",
            ".github",
            ".stitch",
            ".firebase",
            "templates",
            "tests",
            "data",
            "private",
            "reports",
            "src",
        ]
        for dname in forbidden_dirs:
            self.assertFalse((dist_dir / dname).exists(), f"Leaked directory in dist/: {dname}")

        forbidden_root_files = [
            "admin_tiktok.html",
            "tight_header_stadium.html",
            "appsscript.json",
            "package.json",
            "package-lock.json",
            "requirements.txt",
            "puzzle_calendar_ledger.json",
            "google-apps-script.js",
            "all_players.json",
            "all_clubs.json",
            "historical_careers.json",
        ]
        for fname in forbidden_root_files:
            self.assertFalse((dist_dir / fname).exists(), f"Leaked root file in dist/: {fname}")

        for entry in dist_dir.iterdir():
            self.assertFalse(
                entry.name.startswith("preview_career_flight_"),
                f"Leaked preview image in dist/: {entry.name}",
            )

        # Confirm minified runtime bundles are staged and unminified/legacy sources are excluded
        for min_name in (
            "footy-ui.min.js",
            "footy-shell.min.js",
            "footy-i18n.en.min.js",
            "footy-i18n.es.min.js",
            "footy-i18n-shell.en.min.js",
            "footy-i18n-shell.es.min.js",
            "footy-lobby.min.js",
            "footy-top10-engine.min.js",
            "footy-consent-init.min.js",
            "footy-route-prefetch.min.js",
            "footy-ui.min.css",
            "footy-lobby-critical.min.css",
            "footy-ui-deferred.min.css",
            "footy-lobby-deferred.min.css",
            "footy-gameplay-deferred.min.css",
        ):
            self.assertTrue(
                (dist_dir / "games" / min_name).is_file(), f"Missing games/{min_name} in dist/"
            )
        for src_name in (
            "footy-ui.js",
            "footy-shell.js",
            "footy-i18n.js",
            "footy-i18n.min.js",
            "footy-lobby.js",
            "footy-top10-engine.js",
            "footy-consent-init.js",
            "footy-route-prefetch.js",
            "footy-ui.css",
            "footy-lobby-critical.css",
            "footy-ui-deferred.css",
            "footy-lobby-deferred.css",
            "footy-gameplay-deferred.css",
        ):
            self.assertFalse(
                (dist_dir / "games" / src_name).exists(),
                f"Leaked unminified/legacy games/{src_name} in dist/",
            )

        # Confirm verify_staged_dist rejects unminified consent/prefetch scripts if leaked
        with tempfile.TemporaryDirectory() as tmp:
            synth_dist = _build_synthetic_staged_dist(Path(tmp))
            for leaked_src in ("footy-consent-init.js", "footy-route-prefetch.js"):
                leaked_path = synth_dist / "games" / leaked_src
                leaked_path.write_text("// unminified", encoding="utf-8")
                leaked_errors, _ = verify_staged_dist(synth_dist, expected_league_pack_count=1)
                self.assertTrue(
                    any(leaked_src in err for err in leaked_errors),
                    f"Expected verification error for leaked games/{leaked_src}, got {leaked_errors}",
                )
                leaked_path.unlink()

    def test_verify_fails_when_required_file_missing(self):
        """Verification exits non-zero when a required public root file is missing."""
        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = _build_synthetic_staged_dist(Path(tmp), include_league_pack=False)
            self.assertEqual(main(["--output", str(dist_dir), "--verify-only"]), 0)
            (dist_dir / "games.json").unlink()

            exit_code = main(["--output", str(dist_dir), "--verify-only"])
            self.assertNotEqual(exit_code, 0)

    def test_verify_fails_when_sw_precache_or_active_game_missing(self):
        """Verification fails if a sw.js precache asset or an active game page is missing."""
        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = _build_synthetic_staged_dist(Path(tmp))

            # Remove a sw.js precached asset
            favicon_png = dist_dir / "assets" / "favicon-192.png"
            favicon_bytes = favicon_png.read_bytes()
            favicon_png.unlink()
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertTrue(
                any(
                    "Service worker precache asset missing" in err
                    and "assets/favicon-192.png" in err
                    for err in errors
                ),
                f"Expected SW precache error, got {errors}",
            )
            favicon_png.write_bytes(favicon_bytes)

            # Remove an active game HTML page declared in games.json
            game_page = dist_dir / "games" / "top_transfers.html"
            game_page_html = game_page.read_text(encoding="utf-8")
            game_page.unlink()
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertTrue(
                any(
                    "Active game page missing" in err and "games/top_transfers.html" in err
                    for err in errors
                ),
                f"Expected active game error, got {errors}",
            )
            game_page.write_text(game_page_html, encoding="utf-8")

            # Remove a Portuguese active game HTML page declared via link_pt in games.json
            pt_game_page = dist_dir / "pt" / "games" / "top_transfers.html"
            pt_game_page.unlink()
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertTrue(
                any(
                    "Active game page missing" in err and "pt/games/top_transfers.html" in err
                    for err in errors
                ),
                f"Expected Portuguese active game error, got {errors}",
            )

    def test_verify_fails_when_non_web_asset_dir_or_file_staged(self):
        """Verification fails if a non-web directory or media file is staged into dist/assets/."""
        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = _build_synthetic_staged_dist(Path(tmp))

            broll_dir = dist_dir / "assets" / "broll"
            broll_dir.mkdir()
            (broll_dir / "clip.mp4").write_bytes(b"fake-video")
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertTrue(
                any(
                    "Unexpected asset directory" in err and "assets/broll/" in err for err in errors
                ),
                f"Expected unexpected asset directory error, got {errors}",
            )
            (broll_dir / "clip.mp4").unlink()
            broll_dir.rmdir()

            preview_mp4 = dist_dir / "assets" / "preview_short.mp4"
            preview_mp4.write_bytes(b"fake-video")
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertTrue(
                any("assets/preview_short.mp4" in err for err in errors),
                f"Expected error for assets/preview_short.mp4, got {errors}",
            )

    def test_verify_fails_when_dist_exceeds_max_bytes(self):
        """Verification fails if staged dist/ exceeds the configured byte-size ceiling."""
        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = _build_synthetic_staged_dist(Path(tmp), include_league_pack=False)

            errors, stats = verify_staged_dist(dist_dir, max_dist_bytes=1024)
            self.assertGreater(stats["bytes"], 1024)
            self.assertTrue(
                any("exceeds ceiling" in err for err in errors),
                f"Expected byte-size ceiling error, got {errors}",
            )
            exit_code = main(["--output", str(dist_dir), "--verify-only", "--max-bytes", "1024"])
            self.assertNotEqual(exit_code, 0)

    def test_verify_fails_on_forbidden_extensions_and_dotfiles(self):
        """Verification rejects every forbidden extension and hidden dotfile in dist/."""
        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = _build_synthetic_staged_dist(Path(tmp))

            for ext in sorted(FORBIDDEN_EXTENSIONS):
                leaked = dist_dir / "games" / f"leaked{ext}"
                leaked.write_text("secret", encoding="utf-8")
                errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
                self.assertTrue(
                    any(ext in err for err in errors),
                    f"Expected verification error for forbidden extension {ext}, got {errors}",
                )
                leaked.unlink()

            ds_store = dist_dir / "assets" / ".DS_Store"
            ds_store.write_text("junk", encoding="utf-8")
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertTrue(
                any(".DS_Store" in err for err in errors),
                f"Expected verification error for .DS_Store, got {errors}",
            )

    def test_new_top_level_directory_and_dotfiles_excluded_automatically(self):
        """Any new top-level directory, non-web asset folder, or dotfile is excluded by default."""
        with tempfile.TemporaryDirectory() as tmp:
            fake_root = Path(tmp) / "repo"
            fake_root.mkdir()
            for fname in ALLOWED_ROOT_FILES:
                if fname == "sitemap.xml":
                    (fake_root / fname).write_text(
                        '<?xml version="1.0" encoding="UTF-8"?>'
                        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
                        "<url><loc>https://playmaker.best/</loc></url>"
                        "</urlset>",
                        encoding="utf-8",
                    )
                elif fname == "sw.js":
                    (fake_root / fname).write_text(
                        "const PRECACHE_ASSETS = ['./', './index.html', './assets/favicon.png'];",
                        encoding="utf-8",
                    )
                elif fname == "games.json":
                    (fake_root / fname).write_text(
                        json.dumps(
                            [
                                {
                                    "id": "sample",
                                    "link": "games/sample.html",
                                    "link_es": "es/sample.html",
                                }
                            ]
                        ),
                        encoding="utf-8",
                    )
                elif fname == "manifest.json":
                    (fake_root / fname).write_text(
                        json.dumps(
                            {
                                "name": "Playmaker",
                                "short_name": "Playmaker",
                                "start_url": "/",
                                "theme_color": "#f8fafc",
                            }
                        ),
                        encoding="utf-8",
                    )
                elif fname.endswith(".html"):
                    (fake_root / fname).write_text(
                        _synthetic_html_page(
                            "manifest.json",
                            "assets/apple-touch-icon.png",
                            include_pwa_buffer=(fname != "offline.html"),
                        ),
                        encoding="utf-8",
                    )
                else:
                    (fake_root / fname).write_text("ok", encoding="utf-8")

            for dname in ALLOWED_PUBLIC_DIRS:
                d = fake_root / dname
                d.mkdir()
                if dname == "assets":
                    (d / "favicon.png").write_bytes(b"png:favicon")
                    (d / "apple-touch-icon.png").write_bytes(b"png:apple-touch-icon")
                    (d / "preview_short.mp4").write_bytes(b"mp4")
                    for subdir in ALLOWED_ASSET_SUBDIRS:
                        sd = d / subdir
                        sd.mkdir()
                        sample_name = "banner.webp" if subdir == "marketing" else "badge.png"
                        (sd / sample_name).write_bytes(f"{subdir}:{sample_name}".encode())
                        (sd / ".DS_Store").write_text("ignore-me", encoding="utf-8")
                    non_web_asset_dir = d / "new_video_broll"
                    non_web_asset_dir.mkdir()
                    (non_web_asset_dir / "raw.mp4").write_bytes(b"mp4")
                elif dname == "es":
                    (d / "manifest.json").write_text(
                        json.dumps(
                            {
                                "name": "Playmaker ES",
                                "short_name": "Playmaker",
                                "start_url": "/es/",
                                "theme_color": "#f8fafc",
                            }
                        ),
                        encoding="utf-8",
                    )
                    (d / "sample.html").write_text(
                        _synthetic_html_page("manifest.json", "../assets/apple-touch-icon.png"),
                        encoding="utf-8",
                    )
                elif dname == "pt":
                    (d / "manifest.json").write_text(
                        json.dumps(
                            {
                                "name": "Playmaker PT",
                                "short_name": "Playmaker",
                                "start_url": "/pt/",
                                "lang": "pt-BR",
                                "theme_color": "#f8fafc",
                            }
                        ),
                        encoding="utf-8",
                    )
                    (d / "sample.html").write_text(
                        _synthetic_html_page("manifest.json", "../assets/apple-touch-icon.png"),
                        encoding="utf-8",
                    )
                else:
                    (d / "sample.html").write_text(
                        _synthetic_html_page("../manifest.json", "../assets/apple-touch-icon.png"),
                        encoding="utf-8",
                    )
                (d / ".DS_Store").write_text("ignore-me", encoding="utf-8")

            # Add a brand-new internal directory and scratch file at repo root
            new_internal = fake_root / "new_ml_pipeline"
            new_internal.mkdir()
            (new_internal / "train.py").write_text("print('secret')", encoding="utf-8")
            (fake_root / "scratch_notes.txt").write_text("secret", encoding="utf-8")

            dist_dir = fake_root / "dist"
            exit_code = main(["--root", str(fake_root), "--output", str(dist_dir)])
            self.assertEqual(exit_code, 0)
            self.assertFalse((dist_dir / "new_ml_pipeline").exists())
            self.assertFalse((dist_dir / "scratch_notes.txt").exists())
            self.assertFalse((dist_dir / "assets" / "preview_short.mp4").exists())
            self.assertFalse((dist_dir / "assets" / "new_video_broll").exists())
            self.assertTrue((dist_dir / "assets" / "favicon.png").is_file())
            for subdir in ALLOWED_ASSET_SUBDIRS:
                sample_name = "banner.webp" if subdir == "marketing" else "badge.png"
                self.assertTrue((dist_dir / "assets" / subdir / sample_name).is_file())
                self.assertFalse((dist_dir / "assets" / subdir / ".DS_Store").exists())
            for dname in ALLOWED_PUBLIC_DIRS:
                self.assertFalse((dist_dir / dname / ".DS_Store").exists())

    def test_firebase_json_and_gitignore_contract(self):
        """Verify firebase.json points to dist and .gitignore ignores dist/ and .firebase/."""
        fb = json.loads((REPO_ROOT / "firebase.json").read_text(encoding="utf-8"))
        self.assertEqual(fb["hosting"]["public"], "dist")
        self.assertEqual(
            fb["hosting"]["ignore"],
            ["firebase.json", "**/.*", "**/node_modules/**"],
        )
        self.assertGreaterEqual(len(fb["hosting"].get("redirects", [])), 8)

        gitignore_lines = {
            line.strip()
            for line in (REPO_ROOT / ".gitignore").read_text(encoding="utf-8").splitlines()
        }
        self.assertIn("dist/", gitignore_lines)
        self.assertIn(".firebase/", gitignore_lines)
        self.assertIn("games/puzzles/", gitignore_lines)

    def test_verify_puzzle_archive_staging_and_rejects_future_puzzles(self):
        """Verification accepts published puzzle JSONs and fails if any future puzzle (N > today) is staged."""
        from scripts.stage_hosting_dist import _compute_live_today_puzzle_num

        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = _build_synthetic_staged_dist(Path(tmp))

            games_list = json.loads((dist_dir / "games.json").read_text(encoding="utf-8"))
            club_connect_today = 1
            for game_cfg in games_list:
                today_num = _compute_live_today_puzzle_num(game_cfg)
                if today_num < 1:
                    continue
                if game_cfg["id"] == "club_connect":
                    club_connect_today = today_num
                min_retained = _compute_puzzle_retention_min(today_num)
                game_puzzles_dir = dist_dir / "games" / "puzzles" / game_cfg["id"]
                game_puzzles_dir.mkdir(parents=True, exist_ok=True)
                for pnum in range(min_retained, today_num + 1):
                    (game_puzzles_dir / f"p{pnum}.json").write_text(
                        json.dumps({"puzzleNum": pnum, "puzzleId": pnum, "data": {"clubs": []}}),
                        encoding="utf-8",
                    )

            puzzles_dir = dist_dir / "games" / "puzzles" / "club_connect"
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertEqual(
                errors,
                [],
                f"Valid contiguous archives for all active games should pass verification, got: {errors}",
            )

            # Future puzzle JSON (N > today) must fail staging verification
            future_file = puzzles_dir / "p9999.json"
            future_file.write_text(
                json.dumps({"puzzleNum": 9999, "puzzleId": 9999, "data": {"clubs": []}}),
                encoding="utf-8",
            )
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertTrue(
                any(
                    "Future/unpublished puzzle JSON" in err and "p9999.json" in err
                    for err in errors
                ),
                f"Expected future puzzle leak error, got: {errors}",
            )
            future_file.unlink()

            # Mismatched puzzleNum inside JSON must fail staging verification
            bad_file = puzzles_dir / f"p{club_connect_today}.json"
            bad_file.write_text(
                json.dumps(
                    {
                        "puzzleNum": club_connect_today + 1,
                        "puzzleId": club_connect_today + 1,
                        "data": {},
                    }
                ),
                encoding="utf-8",
            )
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertTrue(
                any("Mismatched puzzleNum" in err for err in errors),
                f"Expected mismatched puzzleNum error, got: {errors}",
            )

    def test_stage_games_json_strips_build_only_fields_and_preserves_runtime_keys(self):
        """Staging dist/games.json strips build-only SEO fields, preserves runtime keys, and minifies."""
        expected_runtime_keys = {
            "id",
            "category",
            "name",
            "name_es",
            "name_pt",
            "description",
            "description_es",
            "description_pt",
            "link",
            "link_es",
            "link_pt",
            "icon",
            "accentHex",
            "initialLives",
            "launchDate",
            "cycleDays",
        }
        build_only_keys = {
            "articleBody",
            "articleBody_es",
            "faqs",
            "faqs_es",
            "howToSteps",
            "howToSteps_es",
            "geoSummary",
            "geoSummary_es",
            "databaseCoverage",
            "rulesSummary",
            "difficultyFormat",
            "templateFile",
            "dataVariable",
            "storageKey",
        }

        source_games = json.loads((REPO_ROOT / "games.json").read_text(encoding="utf-8"))
        dist_dir = self._get_real_dist_dir()

        staged_path = dist_dir / "games.json"
        staged_bytes = staged_path.read_bytes()
        staged_gzip_bytes = gzip.compress(staged_bytes)
        staged_games = json.loads(staged_bytes.decode("utf-8"))

        self.assertEqual(len(staged_games), len(source_games))
        self.assertEqual(
            [g["id"] for g in staged_games],
            [g["id"] for g in source_games],
        )
        self.assertLessEqual(len(staged_bytes), 11000)
        self.assertLessEqual(len(staged_bytes), MAX_STAGED_GAMES_JSON_BYTES)
        self.assertLessEqual(len(staged_gzip_bytes), 3500)

        for src_entry, staged_entry in zip(source_games, staged_games):
            staged_keys = set(staged_entry.keys())
            self.assertTrue(
                staged_keys.issubset(ALLOWED_RUNTIME_GAMES_JSON_KEYS),
                f"Unexpected keys in staged entry {staged_entry.get('id')}: "
                f"{sorted(staged_keys - ALLOWED_RUNTIME_GAMES_JSON_KEYS)}",
            )
            self.assertEqual(staged_keys & build_only_keys, set())
            for key in expected_runtime_keys:
                self.assertIn(key, staged_entry)
                self.assertEqual(staged_entry[key], src_entry[key])
            for optional_key in ("livesLabel", "livesLabel_es", "livesLabel_pt"):
                if optional_key in src_entry:
                    self.assertEqual(staged_entry.get(optional_key), src_entry[optional_key])

    def test_stage_games_json_is_idempotent(self):
        """Re-running stage_hosting_dist() on already-staged output produces byte-identical games.json."""
        first_dist = self._get_real_dist_dir()
        with tempfile.TemporaryDirectory() as tmp:
            second_dist = Path(tmp) / "dist_pass2"

            stage_hosting_dist(repo_root=first_dist, dist_dir=second_dist)

            self.assertEqual(
                (first_dist / "games.json").read_bytes(),
                (second_dist / "games.json").read_bytes(),
            )
            errors, _ = verify_staged_dist(second_dist)
            self.assertEqual(errors, [], f"Idempotent re-stage failed verification: {errors}")

    def test_verify_rejects_leaked_build_only_fields_and_oversized_games_json(self):
        """Verification fails if build-only SEO fields leak into dist/games.json or size exceeds ceiling."""
        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = _build_synthetic_staged_dist(Path(tmp), include_league_pack=False)

            games_path = dist_dir / "games.json"
            original_bytes = games_path.read_bytes()

            for leaked_key, leaked_value in (
                ("articleBody", "Build-only SEO prose"),
                ("faqs", [{"question": "Q", "answer": "A"}]),
            ):
                entries = json.loads(original_bytes.decode("utf-8"))
                entries[0][leaked_key] = leaked_value
                games_path.write_text(
                    json.dumps(entries, separators=(",", ":"), ensure_ascii=False),
                    encoding="utf-8",
                )
                errors, _ = verify_staged_dist(dist_dir)
                self.assertTrue(
                    any(leaked_key in err and "dist/games.json" in err for err in errors),
                    f"Expected disallowed key error for {leaked_key}, got: {errors}",
                )
                exit_code = main(["--output", str(dist_dir), "--verify-only"])
                self.assertNotEqual(exit_code, 0)

            games_path.write_bytes(original_bytes)
            errors, _ = verify_staged_dist(dist_dir, max_staged_games_json_bytes=1024)
            self.assertTrue(
                any("dist/games.json" in err and "exceeds ceiling" in err for err in errors),
                f"Expected dist/games.json size ceiling error, got: {errors}",
            )

    def test_verify_league_packs_rejects_missing_malformed_empty_and_oversized(self):
        """Verification fails when staged league packs are missing, malformed, empty, or oversized."""
        import shutil

        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = _build_synthetic_staged_dist(Path(tmp))

            sample_dir = dist_dir / "games" / "league-packs" / "premier-league" / "top_scorers"
            manifest_path = sample_dir / "index.json"
            chunk0_path = sample_dir / "c0.json"
            orig_manifest = manifest_path.read_bytes()
            orig_chunk0 = chunk0_path.read_bytes()

            # 1. Missing pack directory / pack count mismatch against EXPECTED_LEAGUE_PACK_COUNT
            backup_dir = Path(tmp) / "backup_top_scorers"
            shutil.move(str(sample_dir), str(backup_dir))
            errors, stats = verify_staged_dist(dist_dir)
            self.assertEqual(stats["league_pack_files"], 0)
            self.assertTrue(
                any(
                    "games/league-packs" in err
                    and f"does not match expected ({EXPECTED_LEAGUE_PACK_COUNT})" in err
                    for err in errors
                ),
                f"Expected pack count mismatch error, got: {errors}",
            )
            shutil.move(str(backup_dir), str(sample_dir))

            # 2. Malformed manifest JSON
            manifest_path.write_text("{not valid json", encoding="utf-8")
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertTrue(
                any("Invalid JSON in staged league pack manifest" in err for err in errors),
                f"Expected malformed manifest JSON error, got: {errors}",
            )
            manifest_path.write_bytes(orig_manifest)

            # 3. Empty puzzles array in chunk
            chunk0_path.write_text(json.dumps({"puzzles": []}), encoding="utf-8")
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertTrue(
                any("Empty or missing 'puzzles' array" in err for err in errors),
                f"Expected empty chunk puzzles error, got: {errors}",
            )
            chunk0_path.write_bytes(orig_chunk0)

            # 4. Legacy monolithic file rejected
            legacy_file = (
                dist_dir / "games" / "league-packs" / "premier-league" / "top_scorers.json"
            )
            legacy_file.write_text("{}", encoding="utf-8")
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertTrue(
                any("Unexpected entry in dist/games/league-packs/" in err for err in errors),
                f"Expected legacy monolithic file error, got: {errors}",
            )
            legacy_file.unlink()

            # 5. Missing shared pool referenced by player_chain chunk
            pools_dir = dist_dir / "games" / "league-packs" / "_pools"
            first_pool = sorted(pools_dir.glob("*.json"))[0]
            first_pool_bytes = first_pool.read_bytes()
            first_pool.unlink()
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertTrue(
                any("Missing shared pool" in err for err in errors),
                f"Expected missing shared pool error, got: {errors}",
            )
            first_pool.write_bytes(first_pool_bytes)

            # 6. Oversized league packs
            errors, _ = verify_staged_dist(
                dist_dir, expected_league_pack_count=1, max_league_packs_bytes=1024
            )
            self.assertTrue(
                any("games/league-packs" in err and "exceeds ceiling" in err for err in errors),
                f"Expected league-packs size ceiling error, got: {errors}",
            )

            # 7. Missing games/league-packs directory when footy-league-mode.min.js is staged
            shutil.rmtree(dist_dir / "games" / "league-packs")
            errors, stats = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertEqual(stats["league_pack_files"], 0)
            self.assertTrue(
                any("Missing required league packs directory" in err for err in errors),
                f"Expected missing league-packs directory error, got: {errors}",
            )

    def test_verify_html_pwa_metadata_rejects_missing_tags_and_broken_manifest(self):
        """Verification fails if any staged HTML omits manifest, theme-color, apple-touch-icon, or uses a broken manifest href."""
        import re

        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = _build_synthetic_staged_dist(Path(tmp))

            errors, stats = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertEqual(errors, [], f"Expected clean staged dist, got: {errors}")
            self.assertGreater(stats["html_pwa_checked"], 10)

            target_html = dist_dir / "about.html"
            original = target_html.read_text(encoding="utf-8")

            # 1. Missing <meta name="theme-color">
            target_html.write_text(
                re.sub(r'<meta\b[^>]*name=["\']theme-color["\'][^>]*>', "", original, flags=re.I),
                encoding="utf-8",
            )
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertTrue(
                any(
                    'missing <meta name="theme-color">' in err and "about.html" in err
                    for err in errors
                ),
                f"Expected missing theme-color error, got: {errors}",
            )

            # 2. Missing <link rel="manifest">
            target_html.write_text(
                re.sub(r'<link\b[^>]*rel=["\']manifest["\'][^>]*>', "", original, flags=re.I),
                encoding="utf-8",
            )
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertTrue(
                any(
                    'missing <link rel="manifest">' in err and "about.html" in err for err in errors
                ),
                f"Expected missing manifest error, got: {errors}",
            )

            # 3. Broken manifest href
            target_html.write_text(
                re.sub(
                    r'(<link\b[^>]*rel=["\']manifest["\'][^>]*href=["\'])[^"\']+(["\'])',
                    r"\1nonexistent-manifest.json\2",
                    original,
                    flags=re.I,
                ),
                encoding="utf-8",
            )
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertTrue(
                any(
                    "does not resolve to a staged manifest.json" in err and "about.html" in err
                    for err in errors
                ),
                f"Expected broken manifest href error, got: {errors}",
            )

            # 4. Missing <link rel="apple-touch-icon">
            target_html.write_text(
                re.sub(
                    r'<link\b[^>]*rel=["\']apple-touch-icon["\'][^>]*>', "", original, flags=re.I
                ),
                encoding="utf-8",
            )
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertTrue(
                any(
                    'missing <link rel="apple-touch-icon">' in err and "about.html" in err
                    for err in errors
                ),
                f"Expected missing apple-touch-icon error, got: {errors}",
            )

    def test_verify_html_pwa_metadata_enforces_locale_icon_theme_and_buffer(self):
        """_verify_staged_html_pwa_metadata rejects cross-locale manifests, broken icons, wrong theme-color, and missing __faPwaBuffer while exempting offline pages."""
        from scripts.stage_hosting_dist import _verify_staged_html_pwa_metadata

        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = _build_synthetic_staged_dist(Path(tmp))
            en_page = dist_dir / "about.html"
            es_page = dist_dir / "es" / "respuestas" / "index.html"
            orig_en = en_page.read_text(encoding="utf-8")
            orig_es = es_page.read_text(encoding="utf-8")

            # Offline fallback pages are exempt from __faPwaBuffer
            (dist_dir / "offline.html").write_text(
                _synthetic_html_page(
                    "manifest.json",
                    "assets/apple-touch-icon.png",
                    include_pwa_buffer=False,
                ),
                encoding="utf-8",
            )
            (dist_dir / "es" / "offline.html").write_text(
                _synthetic_html_page(
                    "/es/manifest.json",
                    "/assets/apple-touch-icon.png",
                    include_pwa_buffer=False,
                ),
                encoding="utf-8",
            )
            # Case-insensitive theme-color (#F8FAFC) is accepted
            en_page.write_text(
                _synthetic_html_page(
                    "manifest.json", "assets/apple-touch-icon.png", theme_color="#F8FAFC"
                ),
                encoding="utf-8",
            )
            errors, _ = _verify_staged_html_pwa_metadata(dist_dir)
            self.assertEqual(
                errors, [], f"Expected clean baseline with offline exemption, got: {errors}"
            )
            en_page.write_text(orig_en, encoding="utf-8")

            # 1. Spanish page pointing to English /manifest.json
            es_page.write_text(
                _synthetic_html_page("/manifest.json", "/assets/apple-touch-icon.png"),
                encoding="utf-8",
            )
            errors, _ = _verify_staged_html_pwa_metadata(dist_dir)
            self.assertTrue(
                any(
                    "es/respuestas/index.html" in err and "/es/manifest.json" in err
                    for err in errors
                ),
                f"Expected ES cross-locale manifest error, got: {errors}",
            )
            es_page.write_text(orig_es, encoding="utf-8")

            # 2. English page pointing to Spanish /es/manifest.json
            en_page.write_text(
                _synthetic_html_page("/es/manifest.json", "/assets/apple-touch-icon.png"),
                encoding="utf-8",
            )
            errors, _ = _verify_staged_html_pwa_metadata(dist_dir)
            self.assertTrue(
                any("about.html" in err and "/manifest.json" in err for err in errors),
                f"Expected EN cross-locale manifest error, got: {errors}",
            )

            # 3. Broken apple-touch-icon target (nonexistent file)
            en_page.write_text(
                _synthetic_html_page("/manifest.json", "/assets/does-not-exist.png"),
                encoding="utf-8",
            )
            errors, _ = _verify_staged_html_pwa_metadata(dist_dir)
            self.assertTrue(
                any(
                    "apple-touch-icon" in err
                    and "does not resolve to a staged file" in err
                    and "about.html" in err
                    for err in errors
                ),
                f"Expected broken apple-touch-icon error, got: {errors}",
            )

            # 4. External apple-touch-icon URL
            en_page.write_text(
                _synthetic_html_page("/manifest.json", "https://cdn.example.com/icon.png"),
                encoding="utf-8",
            )
            errors, _ = _verify_staged_html_pwa_metadata(dist_dir)
            self.assertTrue(
                any(
                    "invalid apple-touch-icon href" in err and "about.html" in err for err in errors
                ),
                f"Expected external apple-touch-icon error, got: {errors}",
            )

            # 5. Missing href on apple-touch-icon
            en_page.write_text(
                "<!DOCTYPE html><html><head>"
                '<link rel="manifest" href="/manifest.json"/>'
                '<meta name="theme-color" content="#f8fafc"/>'
                '<link rel="apple-touch-icon" sizes="180x180"/>'
                "<script>window.__faPwaBuffer=[];</script>"
                "</head><body>ok</body></html>",
                encoding="utf-8",
            )
            errors, _ = _verify_staged_html_pwa_metadata(dist_dir)
            self.assertTrue(
                any(
                    "invalid apple-touch-icon href" in err and "about.html" in err for err in errors
                ),
                f"Expected missing apple-touch-icon href error, got: {errors}",
            )

            # 6. Wrong theme-color (differs from #f8fafc)
            en_page.write_text(
                _synthetic_html_page(
                    "/manifest.json", "/assets/apple-touch-icon.png", theme_color="#0e0e0e"
                ),
                encoding="utf-8",
            )
            errors, _ = _verify_staged_html_pwa_metadata(dist_dir)
            self.assertTrue(
                any(
                    "theme-color" in err and "#f8fafc" in err and "about.html" in err
                    for err in errors
                ),
                f"Expected theme-color mismatch error, got: {errors}",
            )

            # 7. Missing __faPwaBuffer on non-offline page
            en_page.write_text(
                _synthetic_html_page(
                    "/manifest.json", "/assets/apple-touch-icon.png", include_pwa_buffer=False
                ),
                encoding="utf-8",
            )
            errors, _ = _verify_staged_html_pwa_metadata(dist_dir)
            self.assertTrue(
                any("__faPwaBuffer" in err and "about.html" in err for err in errors),
                f"Expected missing __faPwaBuffer error, got: {errors}",
            )

    def test_verify_answers_hubs_rejects_broken_internal_links_and_live_spoilers(self):
        """Verification fails if answers hubs contain broken internal links or publish live PUZZLE_NUMBER."""
        import re

        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = _build_synthetic_staged_dist(Path(tmp))

            en_hub = dist_dir / "answers" / "index.html"
            es_hub = dist_dir / "es" / "respuestas" / "index.html"
            orig_en = en_hub.read_text(encoding="utf-8")
            orig_es = es_hub.read_text(encoding="utf-8")

            # 1. Broken internal archive link in answers/index.html
            en_hub.write_text(
                orig_en.replace(
                    "</main>",
                    '<a href="/games/teammates_d9.html">Broken archive</a></main>',
                ),
                encoding="utf-8",
            )
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertTrue(
                any(
                    "Broken internal link in answers/index.html" in err
                    and "/games/teammates_d9.html" in err
                    for err in errors
                ),
                f"Expected broken internal link error in EN answers hub, got: {errors}",
            )
            en_hub.write_text(orig_en, encoding="utf-8")

            # 2. Broken internal archive link in es/respuestas/index.html
            es_hub.write_text(
                orig_es.replace(
                    "</main>",
                    '<a href="/es/games/more_or_less_d9.html">Archivo roto</a></main>',
                ),
                encoding="utf-8",
            )
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertTrue(
                any(
                    "Broken internal link in es/respuestas/index.html" in err
                    and "/es/games/more_or_less_d9.html" in err
                    for err in errors
                ),
                f"Expected broken internal link error in ES answers hub, got: {errors}",
            )
            es_hub.write_text(orig_es, encoding="utf-8")

            # 3. Live PUZZLE_NUMBER spoiler in answers/index.html
            live_mol_html = (dist_dir / "games" / "more_or_less.html").read_text(encoding="utf-8")
            m = re.search(r"\bconst\s+PUZZLE_NUMBER\s*=\s*(\d+)\b", live_mol_html)
            self.assertIsNotNone(m, "Expected const PUZZLE_NUMBER in games/more_or_less.html")
            live_pnum = int(m.group(1))
            spoiler_card = (
                '<article class="fa-acard">'
                f'<div class="fa-asub">PUZZLE #{live_pnum} · 2026-12-21 UTC</div>'
                '<a href="/games/more_or_less.html" class="fa-actl">Play Today</a>'
                "</article>"
            )
            en_hub.write_text(
                orig_en.replace("</main>", f"{spoiler_card}</main>"),
                encoding="utf-8",
            )
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertTrue(
                any(
                    "Live puzzle spoiler in answers/index.html" in err
                    and f"more_or_less card publishes live PUZZLE_NUMBER #{live_pnum}" in err
                    for err in errors
                ),
                f"Expected live PUZZLE_NUMBER spoiler error, got: {errors}",
            )

    def test_verify_answers_hubs_validates_permalinks_and_excludes_firebase_json(self):
        """Staging excludes firebase.json from dist/ and validates _p{N}.html permalink targets."""
        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = _build_synthetic_staged_dist(Path(tmp))

            # firebase.json must never be staged as a public file inside dist/
            self.assertFalse((dist_dir / "firebase.json").exists())

            # Ensure games/puzzles/top_transfers/p1.json exists in dist/ for permalink validation
            puzzles_tt = dist_dir / "games" / "puzzles" / "top_transfers"
            puzzles_tt.mkdir(parents=True, exist_ok=True)
            if not (puzzles_tt / "p1.json").is_file():
                (puzzles_tt / "p1.json").write_text(
                    json.dumps({"puzzleNum": 1, "data": {}}), encoding="utf-8"
                )

            en_hub = dist_dir / "answers" / "index.html"
            es_hub = dist_dir / "es" / "respuestas" / "index.html"
            orig_en = en_hub.read_text(encoding="utf-8")
            orig_es = es_hub.read_text(encoding="utf-8")

            # 1. Valid permalink backed by shell HTML + p1.json passes
            en_hub.write_text(
                orig_en.replace(
                    "</main>",
                    '<a href="/games/top_transfers_p1.html">Valid permalink</a></main>',
                ),
                encoding="utf-8",
            )
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertEqual(
                [err for err in errors if "/games/top_transfers_p1.html" in err],
                [],
                f"Expected valid permalink to pass, got: {errors}",
            )

            # 2. Permalink missing its backing p{N}.json fails verification
            en_hub.write_text(
                orig_en.replace(
                    "</main>",
                    '<a href="/games/top_transfers_p999999.html">Missing JSON permalink</a></main>',
                ),
                encoding="utf-8",
            )
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertTrue(
                any(
                    "Broken internal link in answers/index.html" in err
                    and "/games/top_transfers_p999999.html" in err
                    and "games/puzzles/top_transfers/p999999.json" in err
                    for err in errors
                ),
                f"Expected missing permalink JSON error, got: {errors}",
            )
            en_hub.write_text(orig_en, encoding="utf-8")

            # 3. Permalink referencing a missing shell HTML page fails verification
            es_hub.write_text(
                orig_es.replace(
                    "</main>",
                    '<a href="/es/games/nonexistent_mode_p1.html">Missing shell</a></main>',
                ),
                encoding="utf-8",
            )
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertTrue(
                any(
                    "Broken internal link in es/respuestas/index.html" in err
                    and "/es/games/nonexistent_mode_p1.html" in err
                    and "es/games/nonexistent_mode.html" in err
                    for err in errors
                ),
                f"Expected missing permalink shell error, got: {errors}",
            )

    def test_verify_fails_when_modulepreload_chunk_missing_or_drifted(self):
        """Verification fails if a staged game HTML page omits a static chunk modulepreload or points to a missing chunk."""
        import re

        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = _build_synthetic_staged_dist(Path(tmp))

            game_page = dist_dir / "games" / "anyone_but.html"
            orig_html = game_page.read_text(encoding="utf-8")

            # 1. Strip modulepreload tags -> verify_staged_dist must report missing static chunk preload
            stripped_html = re.sub(
                r'<link\s+rel="modulepreload"\s+href="[^"]*games/chunks/[^"]+\.js"\s*/?>\r?\n?',
                "",
                orig_html,
            )
            game_page.write_text(stripped_html, encoding="utf-8")
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertTrue(
                any(
                    "games/anyone_but.html missing modulepreload for static footy-ui.min.js chunk"
                    in err
                    for err in errors
                ),
                f"Expected missing modulepreload error, got {errors}",
            )

            # 2. Inject a bogus chunk filename -> verify_staged_dist must report missing chunk file
            drifted_html = orig_html.replace(
                "</head>",
                '<link rel="modulepreload" href="../games/chunks/chunk-NONEXISTENT.js"/>\n</head>',
            )
            game_page.write_text(drifted_html, encoding="utf-8")
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertTrue(
                any(
                    "Missing modulepreload chunk referenced by games/anyone_but.html: games/chunks/chunk-NONEXISTENT.js"
                    in err
                    for err in errors
                ),
                f"Expected drifted modulepreload chunk error, got {errors}",
            )

    def test_verify_fails_when_shell_page_modulepreload_missing_or_wrong_prefix(self):
        """Verification fails if a staged footy-shell.min.js page omits a static chunk modulepreload, drifts, or uses the wrong path prefix."""
        import re

        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = _build_synthetic_staged_dist(Path(tmp))

            index_page = dist_dir / "index.html"
            orig_index = index_page.read_text(encoding="utf-8")

            # 1. Strip modulepreload tags from index.html -> verify_staged_dist must report missing static shell chunk preload
            stripped_index = re.sub(
                r'<link\s+rel="modulepreload"\s+href="[^"]*games/chunks/[^"]+\.js"\s*/?>\r?\n?',
                "",
                orig_index,
            )
            index_page.write_text(stripped_index, encoding="utf-8")
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertTrue(
                any(
                    "index.html missing modulepreload for static footy-shell.min.js chunk" in err
                    for err in errors
                ),
                f"Expected missing shell modulepreload error for index.html, got {errors}",
            )

            # 2. Restore index.html and inject wrong prefix on nested shell page -> verify_staged_dist must report prefix mismatch
            index_page.write_text(orig_index, encoding="utf-8")
            guide_page = dist_dir / "guides" / "how-to-play" / "index.html"
            orig_guide = guide_page.read_text(encoding="utf-8")
            wrong_prefix_guide = orig_guide.replace(
                'rel="modulepreload" href="../../games/chunks/',
                'rel="modulepreload" href="../games/chunks/',
                1,
            )
            guide_page.write_text(wrong_prefix_guide, encoding="utf-8")
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertTrue(
                any(
                    "guides/how-to-play/index.html modulepreload href" in err
                    and "expected '../../'" in err
                    for err in errors
                ),
                f"Expected modulepreload prefix mismatch error, got {errors}",
            )

    def test_compute_live_today_puzzle_num_monotonic_past_cycle_boundary(self):
        """_compute_live_today_puzzle_num stays monotonic (360, 361, 362) on 2027-07-21..23."""
        from datetime import date

        from scripts.stage_hosting_dist import _compute_live_today_puzzle_num

        game_entry = {"id": "top_transfers", "launchDate": "2026-07-27", "cycleDays": 360}
        self.assertEqual(_compute_live_today_puzzle_num(game_entry, date(2027, 7, 21)), 360)
        self.assertEqual(_compute_live_today_puzzle_num(game_entry, date(2027, 7, 22)), 361)
        self.assertEqual(_compute_live_today_puzzle_num(game_entry, date(2027, 7, 23)), 362)

    def test_verify_entity_hubs_rejects_missing_page_json_leak_slug_and_english_position(self):
        """_verify_entity_hubs detects missing pages, raw JSON array leaks, raw competition slugs, and English positions on ES nation hubs."""
        from scripts.stage_hosting_dist import _verify_entity_hubs

        dist_dir = self._get_real_dist_dir()
        milan_en = dist_dir / "clubs" / "ac-milan" / "index.html"
        alemania_es = dist_dir / "es" / "selecciones" / "alemania" / "index.html"
        orig_milan = milan_en.read_text(encoding="utf-8")
        orig_alemania = alemania_es.read_text(encoding="utf-8")

        try:
            self.assertEqual(_verify_entity_hubs(dist_dir), [])

            # 1. Raw JSON array artifact '[&quot;'
            milan_en.write_text(
                orig_milan.replace("Luka Modrić", "[&quot;Luka Modrić&quot;]", 1),
                encoding="utf-8",
            )
            errors = _verify_entity_hubs(dist_dir)
            self.assertTrue(
                any(
                    "raw JSON array artifact" in err and "/clubs/ac-milan/" in err for err in errors
                ),
                f"Expected raw JSON artifact error, got: {errors}",
            )

            # 2. Raw competition slug in <td> cell
            milan_en.write_text(
                orig_milan.replace("Serie A</td>", "serie-a</td>", 1),
                encoding="utf-8",
            )
            errors = _verify_entity_hubs(dist_dir)
            self.assertTrue(
                any("raw competition slug" in err and "/clubs/ac-milan/" in err for err in errors),
                f"Expected raw competition slug error, got: {errors}",
            )
            milan_en.write_text(orig_milan, encoding="utf-8")

            # 3. Untranslated English position on /es/selecciones/*/
            alemania_es.write_text(
                orig_alemania.replace("Defensa</td>", "Defender</td>", 1),
                encoding="utf-8",
            )
            errors = _verify_entity_hubs(dist_dir)
            self.assertTrue(
                any(
                    "untranslated English position" in err and "/es/selecciones/alemania/" in err
                    for err in errors
                ),
                f"Expected untranslated English position error, got: {errors}",
            )
            alemania_es.write_text(orig_alemania, encoding="utf-8")

            # 4. Missing entity hub file
            milan_en.unlink()
            errors = _verify_entity_hubs(dist_dir)
            self.assertTrue(
                any(
                    "Missing entity hub page" in err and "clubs/ac-milan/index.html" in err
                    for err in errors
                ),
                f"Expected missing entity hub page error, got: {errors}",
            )
        finally:
            milan_en.write_text(orig_milan, encoding="utf-8")
            alemania_es.write_text(orig_alemania, encoding="utf-8")

    def test_verify_entity_hubs_enforces_europa_league_faqpage_parity_without_exemption(self):
        """Europa League EN/ES hubs pass FAQPage parity with zero hardcoded exemptions and fail if a FAQ question drifts."""
        from scripts.stage_hosting_dist import _verify_entity_hubs

        stage_src = (REPO_ROOT / "scripts" / "stage_hosting_dist.py").read_text(encoding="utf-8")
        self.assertNotIn(
            'if faq_nodes and rel_path not in (\n                        "/leagues/europa-league/",',
            stage_src,
            "scripts/stage_hosting_dist.py must not exempt Europa League from FAQPage parity",
        )

        dist_dir = self._get_real_dist_dir()
        self.assertEqual(_verify_entity_hubs(dist_dir), [])

        for rel_path, file_path, sample_q in (
            (
                "/leagues/europa-league/",
                dist_dir / "leagues" / "europa-league" / "index.html",
                "How many UEFA Europa League Top Scorers seasons are verified in Playmaker?",
            ),
            (
                "/es/ligas/europa-league/",
                dist_dir / "es" / "ligas" / "europa-league" / "index.html",
                "¿Cuántas temporadas de goleadores de la UEFA Europa League están verificadas?",
            ),
        ):
            orig = file_path.read_text(encoding="utf-8")
            try:
                mutated = orig.replace(
                    f">{sample_q}</summary>", f">{sample_q} (drifted)</summary>", 1
                )
                self.assertNotEqual(mutated, orig, f"Expected FAQ summary question in {rel_path}")
                file_path.write_text(mutated, encoding="utf-8")
                errors = _verify_entity_hubs(dist_dir)
                self.assertTrue(
                    any("FAQPage JSON-LD mismatch" in err and rel_path in err for err in errors),
                    f"Expected FAQPage parity failure for {rel_path}, got: {errors}",
                )
            finally:
                file_path.write_text(orig, encoding="utf-8")

    def test_verify_puzzle_archive_requires_today_puzzle_and_allows_prelaunch(self):
        """_verify_puzzle_archive_dir rejects missing today's live puzzle after rollover and allows today_puzzle_num == 0."""
        from datetime import date

        from scripts.stage_hosting_dist import _verify_puzzle_archive_dir

        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = Path(tmp) / "dist"
            puzzles_dir = dist_dir / "games" / "puzzles"
            top_dir = puzzles_dir / "top_transfers"
            prelaunch_dir = puzzles_dir / "future_game"
            top_dir.mkdir(parents=True)
            prelaunch_dir.mkdir(parents=True)

            games_json = dist_dir / "games.json"
            games_json.write_text(
                json.dumps(
                    [
                        {"id": "top_transfers", "launchDate": "2026-07-27", "cycleDays": 360},
                        {"id": "future_game", "launchDate": "2027-01-10", "cycleDays": 360},
                    ]
                ),
                encoding="utf-8",
            )

            # On 2026-07-28, top_transfers live today puzzle is #2, future_game is #0 (pre-launch).
            # Staging only p1.json for top_transfers (missing p2.json) must fail verification.
            (top_dir / "p1.json").write_text(
                json.dumps({"puzzleNum": 1, "puzzleId": 1, "data": {"ok": True}}),
                encoding="utf-8",
            )
            errors, checked = _verify_puzzle_archive_dir(
                dist_dir, games_json, today_date=date(2026, 7, 28)
            )
            self.assertEqual(checked, 1)
            self.assertTrue(
                any(
                    "Missing today's live puzzle JSON" in err
                    and "games/puzzles/top_transfers/p2.json" in err
                    for err in errors
                ),
                f"Expected missing today puzzle error for top_transfers/p2.json, got: {errors}",
            )
            self.assertFalse(
                any("future_game" in err for err in errors),
                f"Pre-launch game with today_puzzle_num == 0 must not error: {errors}",
            )

            # Adding p2.json for top_transfers satisfies today's live puzzle requirement.
            (top_dir / "p2.json").write_text(
                json.dumps({"puzzleNum": 2, "puzzleId": 2, "data": {"ok": True}}),
                encoding="utf-8",
            )
            errors, checked = _verify_puzzle_archive_dir(
                dist_dir, games_json, today_date=date(2026, 7, 28)
            )
            self.assertEqual(
                errors, [], f"Expected clean verification once p2.json is staged: {errors}"
            )
            self.assertEqual(checked, 2)

    def test_verify_fails_closed_when_puzzle_archive_missing_and_allows_opt_out(self):
        """Missing dist/games/puzzles/ fails closed when dated answer hubs link to _p{N}.html, unless opted out."""
        from scripts.stage_hosting_dist import (
            _verify_answers_hubs,
            _verify_puzzle_archive_dir,
        )

        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = Path(tmp) / "dist"
            dist_dir.mkdir(parents=True, exist_ok=True)
            for fname in ALLOWED_ROOT_FILES:
                if fname == "sitemap.xml":
                    (dist_dir / fname).write_text(
                        '<?xml version="1.0" encoding="UTF-8"?>'
                        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
                        "<url><loc>https://playmaker.best/</loc></url>"
                        "</urlset>",
                        encoding="utf-8",
                    )
                elif fname == "sw.js":
                    (dist_dir / fname).write_text(
                        "const PRECACHE_ASSETS = ['./', './index.html', './assets/favicon.png'];",
                        encoding="utf-8",
                    )
                elif fname == "games.json":
                    (dist_dir / fname).write_text(
                        json.dumps(
                            [
                                {
                                    "id": "top_transfers",
                                    "link": "games/top_transfers.html",
                                    "link_es": "es/games/top_transfers.html",
                                    "launchDate": "2026-07-27",
                                }
                            ]
                        ),
                        encoding="utf-8",
                    )
                elif fname == "manifest.json":
                    (dist_dir / fname).write_text(
                        json.dumps(
                            {
                                "name": "Playmaker",
                                "short_name": "Playmaker",
                                "start_url": "/",
                                "theme_color": "#f8fafc",
                            }
                        ),
                        encoding="utf-8",
                    )
                elif fname.endswith(".html"):
                    (dist_dir / fname).write_text(
                        _synthetic_html_page(
                            "manifest.json",
                            "assets/apple-touch-icon.png",
                            include_pwa_buffer=(fname != "offline.html"),
                        ),
                        encoding="utf-8",
                    )
                else:
                    (dist_dir / fname).write_text("ok", encoding="utf-8")

            pwa_head = (
                "<!DOCTYPE html><html><head>"
                '<link rel="manifest" href="/manifest.json"/>'
                '<meta name="theme-color" content="#f8fafc"/>'
                '<link rel="apple-touch-icon" sizes="180x180" href="/assets/apple-touch-icon.png"/>'
                "<script>window.__faPwaBuffer=[];</script>"
                "</head><body>"
            )
            es_pwa_head = (
                "<!DOCTYPE html><html><head>"
                '<link rel="manifest" href="/es/manifest.json"/>'
                '<meta name="theme-color" content="#f8fafc"/>'
                '<link rel="apple-touch-icon" sizes="180x180" href="/assets/apple-touch-icon.png"/>'
                "<script>window.__faPwaBuffer=[];</script>"
                "</head><body>"
            )
            for dname in ALLOWED_PUBLIC_DIRS:
                d = dist_dir / dname
                d.mkdir(parents=True, exist_ok=True)
                if dname == "assets":
                    (d / "favicon.png").write_bytes(b"png:favicon")
                    (d / "apple-touch-icon.png").write_bytes(b"png:apple-touch-icon")
                    for subdir in ALLOWED_ASSET_SUBDIRS:
                        sd = d / subdir
                        sd.mkdir(parents=True, exist_ok=True)
                        sample_name = "banner.webp" if subdir == "marketing" else "badge.png"
                        (sd / sample_name).write_bytes(f"{subdir}:{sample_name}".encode())
                elif dname == "es":
                    (d / "manifest.json").write_text(
                        json.dumps(
                            {
                                "name": "Playmaker ES",
                                "short_name": "Playmaker",
                                "start_url": "/es/",
                                "theme_color": "#f8fafc",
                            }
                        ),
                        encoding="utf-8",
                    )
                else:
                    (d / "placeholder.txt").write_text("ok", encoding="utf-8")

            (dist_dir / "games" / "top_transfers.html").write_text(
                f"{pwa_head}ok</body></html>", encoding="utf-8"
            )
            (dist_dir / "es" / "games").mkdir(parents=True, exist_ok=True)
            (dist_dir / "es" / "games" / "top_transfers.html").write_text(
                f"{es_pwa_head}ok</body></html>", encoding="utf-8"
            )
            dated_hub = dist_dir / "answers" / "2026-10-21"
            dated_hub.mkdir(parents=True, exist_ok=True)
            (dated_hub / "index.html").write_text(
                f'{pwa_head}<a href="/games/top_transfers_p87.html">Archive</a></body></html>',
                encoding="utf-8",
            )

            # Default require_puzzle_archive=True fails closed in both helpers and verify_staged_dist.
            archive_errors, checked = _verify_puzzle_archive_dir(dist_dir, dist_dir / "games.json")
            self.assertEqual(checked, 0)
            self.assertTrue(
                any("games/puzzles" in err for err in archive_errors),
                f"Expected missing puzzle archive error, got: {archive_errors}",
            )

            hub_errors = _verify_answers_hubs(dist_dir)
            self.assertTrue(
                any("games/puzzles/top_transfers/p87.json" in err for err in hub_errors),
                f"Expected missing permalink JSON error, got: {hub_errors}",
            )

            full_errors, _ = verify_staged_dist(dist_dir)
            self.assertTrue(
                any("games/puzzles" in err for err in full_errors),
                f"Expected missing puzzle archive error from verify_staged_dist, got: {full_errors}",
            )
            self.assertTrue(
                any("games/puzzles/top_transfers/p87.json" in err for err in full_errors),
                f"Expected missing permalink JSON error from verify_staged_dist, got: {full_errors}",
            )

            # Explicit require_puzzle_archive=False opt-out succeeds cleanly.
            self.assertEqual(
                _verify_puzzle_archive_dir(
                    dist_dir, dist_dir / "games.json", require_puzzle_archive=False
                ),
                ([], 0),
            )
            self.assertEqual(_verify_answers_hubs(dist_dir, require_puzzle_archive=False), [])
            opt_out_errors, _ = verify_staged_dist(dist_dir, require_puzzle_archive=False)
            self.assertEqual(
                opt_out_errors,
                [],
                f"Expected require_puzzle_archive=False to pass cleanly, got: {opt_out_errors}",
            )

    def test_compute_live_today_puzzle_num_strict_utc_on_positive_offset_host(self):
        """_compute_live_today_puzzle_num uses strict UTC even when local date is ahead (UTC+N)."""
        from datetime import UTC, date, datetime
        from unittest import mock

        from scripts.stage_hosting_dist import (
            _compute_live_today_puzzle_num,
            _verify_puzzle_archive_dir,
        )

        class _SkewedDate(date):
            @classmethod
            def today(cls):
                return cls(2026, 12, 27)

        class _SkewedDateTime(datetime):
            @classmethod
            def now(cls, tz=None):
                if tz is UTC:
                    return cls(2026, 12, 26, 22, 30, 0, tzinfo=UTC)
                return cls(2026, 12, 27, 0, 30, 0)

        game_entry = {"id": "top_transfers", "launchDate": "2026-07-27", "cycleDays": 360}
        with (
            mock.patch("scripts.stage_hosting_dist.date", _SkewedDate),
            mock.patch("scripts.stage_hosting_dist.datetime", _SkewedDateTime),
        ):
            # 2026-12-26 UTC is day 153 since 2026-07-27 (not 154 from local 2026-12-27).
            self.assertEqual(_compute_live_today_puzzle_num(game_entry), 153)
            # Invalid launchDate falls back to DEFAULT_LAUNCH_DATE (2026-07-27).
            self.assertEqual(
                _compute_live_today_puzzle_num({"id": "top_transfers", "launchDate": "bad-date"}),
                153,
            )
            # Pre-launch game returns 0 without error.
            self.assertEqual(
                _compute_live_today_puzzle_num({"id": "future_game", "launchDate": "2027-01-10"}),
                0,
            )

            with tempfile.TemporaryDirectory() as tmp:
                dist_dir = Path(tmp) / "dist"
                top_dir = dist_dir / "games" / "puzzles" / "top_transfers"
                top_dir.mkdir(parents=True)
                games_json = dist_dir / "games.json"
                games_json.write_text(json.dumps([game_entry]), encoding="utf-8")

                # Valid contiguous UTC archive within 90-day retention window (p63..p153.json) passes.
                for pnum in range(63, 154):
                    (top_dir / f"p{pnum}.json").write_text(
                        json.dumps({"puzzleNum": pnum, "puzzleId": pnum, "data": {"ok": True}}),
                        encoding="utf-8",
                    )
                errors, checked = _verify_puzzle_archive_dir(dist_dir, games_json)
                self.assertEqual(
                    errors, [], f"Expected valid UTC p63..p153.json to pass, got: {errors}"
                )
                self.assertEqual(checked, 91)

                # Unpublished next-day p154.json is rejected even though local date is 2026-12-27.
                (top_dir / "p154.json").write_text(
                    json.dumps({"puzzleNum": 154, "puzzleId": 154, "data": {"ok": True}}),
                    encoding="utf-8",
                )
                errors, _ = _verify_puzzle_archive_dir(dist_dir, games_json)
                self.assertTrue(
                    any(
                        "Future/unpublished puzzle JSON" in err and "p154.json" in err
                        for err in errors
                    ),
                    f"Expected unpublished p154.json to fail under strict UTC, got: {errors}",
                )

    def test_verify_puzzle_archive_rejects_missing_active_game_dir(self):
        """_verify_puzzle_archive_dir fails when any launched active game is missing its archive directory."""
        from datetime import date

        from scripts.stage_hosting_dist import _verify_puzzle_archive_dir

        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = Path(tmp) / "dist"
            top_dir = dist_dir / "games" / "puzzles" / "top_transfers"
            top_dir.mkdir(parents=True)

            games_json = dist_dir / "games.json"
            games_json.write_text(
                json.dumps(
                    [
                        {"id": "top_transfers", "launchDate": "2026-07-27", "cycleDays": 360},
                        {"id": "club_connect", "launchDate": "2026-07-27", "cycleDays": 360},
                    ]
                ),
                encoding="utf-8",
            )

            # On 2026-07-29, both active games have today_puzzle_num == 3.
            # Stage complete archive for top_transfers, omit club_connect directory entirely.
            for pnum in range(1, 4):
                (top_dir / f"p{pnum}.json").write_text(
                    json.dumps({"puzzleNum": pnum, "puzzleId": pnum, "data": {"ok": True}}),
                    encoding="utf-8",
                )

            errors, checked = _verify_puzzle_archive_dir(
                dist_dir, games_json, today_date=date(2026, 7, 29)
            )
            self.assertEqual(checked, 3)
            self.assertTrue(
                any(
                    "Missing puzzle archive directory" in err
                    and "games/puzzles/club_connect/" in err
                    for err in errors
                ),
                f"Expected missing archive directory error for club_connect, got: {errors}",
            )

    def test_verify_puzzle_archive_rejects_historical_gaps(self):
        """_verify_puzzle_archive_dir reports historical gaps in 1..today-1 concisely per game."""
        from datetime import date

        from scripts.stage_hosting_dist import _verify_puzzle_archive_dir

        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = Path(tmp) / "dist"
            top_dir = dist_dir / "games" / "puzzles" / "top_transfers"
            top_dir.mkdir(parents=True)

            games_json = dist_dir / "games.json"
            games_json.write_text(
                json.dumps(
                    [
                        {"id": "top_transfers", "launchDate": "2026-07-27", "cycleDays": 360},
                    ]
                ),
                encoding="utf-8",
            )

            # On 2026-08-05, today_puzzle_num == 10. Stage only p1, p5, p10 (missing 7 historical files).
            for pnum in (1, 5, 10):
                (top_dir / f"p{pnum}.json").write_text(
                    json.dumps({"puzzleNum": pnum, "puzzleId": pnum, "data": {"ok": True}}),
                    encoding="utf-8",
                )

            errors, checked = _verify_puzzle_archive_dir(
                dist_dir, games_json, today_date=date(2026, 8, 5)
            )
            self.assertEqual(checked, 3)
            self.assertEqual(
                len(errors),
                1,
                f"Expected a single concise historical-gap error for top_transfers, got: {errors}",
            )
            err = errors[0]
            self.assertIn("Missing 7 historical puzzle JSON(s)", err)
            self.assertIn("games/puzzles/top_transfers/p2.json", err)
            self.assertIn("games/puzzles/top_transfers/p7.json", err)
            self.assertTrue(err.endswith(", ..."), f"Expected truncated sample list, got: {err}")
            self.assertFalse(
                any("Missing today's live puzzle JSON" in e for e in errors),
                f"Should not report missing today puzzle when p10.json is present: {errors}",
            )

    def test_verify_puzzle_archive_exempts_prelaunch_inactive_and_coming_soon_games(self):
        """Pre-launch, active=false, and status=coming_soon games do not fail when archive dirs are absent."""
        from datetime import date

        from scripts.stage_hosting_dist import _verify_puzzle_archive_dir

        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = Path(tmp) / "dist"
            top_dir = dist_dir / "games" / "puzzles" / "top_transfers"
            top_dir.mkdir(parents=True)

            games_json = dist_dir / "games.json"
            games_json.write_text(
                json.dumps(
                    [
                        {"id": "top_transfers", "launchDate": "2026-07-27", "cycleDays": 360},
                        {"id": "future_game", "launchDate": "2027-01-10", "cycleDays": 360},
                        {
                            "id": "retired_game",
                            "active": False,
                            "launchDate": "2026-07-27",
                            "cycleDays": 360,
                        },
                        {
                            "id": "upcoming_game",
                            "status": "coming_soon",
                            "launchDate": "2026-07-27",
                            "cycleDays": 360,
                        },
                    ]
                ),
                encoding="utf-8",
            )

            for pnum in range(1, 4):
                (top_dir / f"p{pnum}.json").write_text(
                    json.dumps({"puzzleNum": pnum, "puzzleId": pnum, "data": {"ok": True}}),
                    encoding="utf-8",
                )

            errors, checked = _verify_puzzle_archive_dir(
                dist_dir, games_json, today_date=date(2026, 7, 29)
            )
            self.assertEqual(
                errors,
                [],
                f"Expected pre-launch, inactive, and coming_soon games to be exempt, got: {errors}",
            )
            self.assertEqual(checked, 3)

    def test_deploy_workflow_cleanup_matches_allowed_public_dirs(self):
        """deploy.yml packages full staged dist/ (including assets), extracts directly into clean dist/, and runs --verify-only."""
        import re

        deploy_yml = (REPO_ROOT / ".github" / "workflows" / "deploy.yml").read_text(
            encoding="utf-8"
        )
        self.assertIn(
            "tar -czf /tmp/compiled-site.tar.gz -C dist .",
            deploy_yml,
            "Expected compiled-site.tar.gz packaging to include the full staged dist/ directory",
        )
        self.assertNotIn(
            "--exclude='./assets'",
            deploy_yml,
            "Expected compiled-site.tar.gz packaging not to exclude ./assets",
        )
        match = re.search(
            r"^\s*rm -rf dist && mkdir -p dist\n"
            r"\s*tar -xzf /tmp/compiled-site/compiled-site\.tar\.gz -C dist\n"
            r"\s*cp /tmp/compiled-site/firebase\.json \./firebase\.json\n"
            r"\s*python scripts/stage_hosting_dist\.py --verify-only\s*$",
            deploy_yml,
            flags=re.MULTILINE,
        )
        self.assertIsNotNone(
            match,
            "Expected deploy.yml to reset dist/, extract compiled-site.tar.gz directly into dist, "
            "restore firebase.json, and run stage_hosting_dist.py --verify-only",
        )

    def test_compact_html_whitespace_strips_indentation_and_preserves_protected_blocks(self):
        """_compact_html_whitespace strips indentation/blank lines outside protected tags while preserving script/style/pre/textarea verbatim."""
        sample = (
            "<!DOCTYPE html>\n"
            "<html>\n"
            "  <head>\n"
            "\n"
            "    <style>\n"
            "      .card {\n"
            "        color: #0f172a;\n"
            "      }\n"
            "    </style>\n"
            '    <script type="application/ld+json">\n'
            '      {"@context": "https://schema.org", "name": "Playmaker"}\n'
            "    </script>\n"
            "  </head>\n"
            "  <body>\n"
            "    \n"
            "    <main>\n"
            "      <h1>Hello</h1>\n"
            "      <pre>\n"
            "        line 1\n"
            "\n"
            "        line 2\n"
            "      </pre>\n"
            "      <textarea>\n"
            "        keep   spaces\n"
            "      </textarea>\n"
            "    </main>\n"
            '    <script id="daily-game-data">\n'
            '      const DAILY_GAME = {"id": 1, "note": "  spaced  "};\n'
            "    </script>\n"
            "  </body>\n"
            "</html>\n"
        )
        compacted = _compact_html_whitespace(sample)
        self.assertLess(len(compacted), len(sample))
        # Outside protected tags: leading indentation and blank lines removed
        self.assertIn("<h1>Hello</h1>\n<pre>", compacted)
        self.assertNotIn("    <main>", compacted)
        self.assertNotIn("\n\n    <main>", compacted)
        # Protected tags preserved verbatim
        self.assertIn(
            "<style>\n      .card {\n        color: #0f172a;\n      }\n    </style>",
            compacted,
        )
        self.assertIn(
            '<script type="application/ld+json">\n      {"@context": "https://schema.org", "name": "Playmaker"}\n    </script>',
            compacted,
        )
        self.assertIn("<pre>\n        line 1\n\n        line 2\n      </pre>", compacted)
        self.assertIn("<textarea>\n        keep   spaces\n      </textarea>", compacted)
        self.assertIn(
            '<script id="daily-game-data">\n      const DAILY_GAME = {"id": 1, "note": "  spaced  "};\n    </script>',
            compacted,
        )

    def test_stage_hosting_dist_prunes_orphan_name_pools_and_verifies_references(self):
        """stage_hosting_dist copies only referenced pc_names_*.json pools and verify_staged_dist rejects orphans and missing pools."""
        with tempfile.TemporaryDirectory() as tmp:
            fake_root = Path(tmp) / "repo"
            # Reuse _build_synthetic_staged_dist to scaffold a valid source tree, then rename to fake_root
            scaffold = _build_synthetic_staged_dist(Path(tmp), include_league_pack=True)
            scaffold.rename(fake_root)

            # Add references from puzzle archive, league pool, and compiled game HTML
            puzzle_dir = fake_root / "games" / "puzzles" / "top_transfers"
            puzzle_dir.mkdir(parents=True, exist_ok=True)
            (puzzle_dir / "p1.json").write_text(
                json.dumps(
                    {
                        "puzzleNum": 1,
                        "data": {"steps": [{"valid_names_pool": {"id": "pc_names_a11111111111"}}]},
                    }
                ),
                encoding="utf-8",
            )
            league_pool_path = (
                fake_root / "games" / "league-packs" / "_pools" / "premier_league_pool.json"
            )
            league_pool_path.write_text(
                json.dumps(
                    {
                        "valid_id_deltas": [1, 2, 3],
                        "valid_names_pool": {"id": "pc_names_b22222222222"},
                    }
                ),
                encoding="utf-8",
            )
            game_html = fake_root / "games" / "top_transfers.html"
            game_html.write_text(
                game_html.read_text(encoding="utf-8").replace(
                    "</body>",
                    '<script>const DAILY_GAME = {"valid_names_pool":{"id":"pc_names_c33333333333"}};</script></body>',
                ),
                encoding="utf-8",
            )

            # Populate source games/pools/ with the 3 referenced pools + 1 unreferenced orphan
            src_pools = fake_root / "games" / "pools"
            src_pools.mkdir(parents=True, exist_ok=True)
            for pid in (
                "pc_names_a11111111111",
                "pc_names_b22222222222",
                "pc_names_c33333333333",
                "pc_names_orphan999999",
            ):
                (src_pools / f"{pid}.json").write_text('["Player A"]', encoding="utf-8")

            from datetime import date

            dist_dir = Path(tmp) / "dist"
            stage_hosting_dist(
                repo_root=fake_root,
                dist_dir=dist_dir,
                today_date=date(2026, 7, 27),
            )

            staged_pools = {p.name for p in (dist_dir / "games" / "pools").glob("pc_names_*.json")}
            self.assertEqual(
                staged_pools,
                {
                    "pc_names_a11111111111.json",
                    "pc_names_b22222222222.json",
                    "pc_names_c33333333333.json",
                },
            )
            self.assertFalse((dist_dir / "games" / "pools" / "pc_names_orphan999999.json").exists())

            errors, stats = verify_staged_dist(
                dist_dir,
                expected_league_pack_count=1,
                today_date=date(2026, 7, 27),
                require_puzzle_archive=False,
            )
            pool_errors = [e for e in errors if "name pool" in e.lower()]
            self.assertEqual(pool_errors, [], f"Unexpected pool errors: {pool_errors}")
            self.assertEqual(stats["name_pool_files"], 3)

            # Inject an orphan into dist/games/pools/ -> verify_staged_dist must fail
            (dist_dir / "games" / "pools" / "pc_names_leaked000000.json").write_text(
                '["Orphan"]', encoding="utf-8"
            )
            errors_orphan, _ = verify_staged_dist(
                dist_dir,
                expected_league_pack_count=1,
                today_date=date(2026, 7, 27),
                require_puzzle_archive=False,
            )
            self.assertTrue(
                any(
                    "Unreferenced orphan name pool" in e and "pc_names_leaked000000.json" in e
                    for e in errors_orphan
                ),
                f"Expected orphan pool error, got: {errors_orphan}",
            )

            # Remove a referenced pool -> verify_staged_dist must report missing referenced pool
            (dist_dir / "games" / "pools" / "pc_names_leaked000000.json").unlink()
            (dist_dir / "games" / "pools" / "pc_names_a11111111111.json").unlink()
            errors_missing, _ = verify_staged_dist(
                dist_dir,
                expected_league_pack_count=1,
                today_date=date(2026, 7, 27),
                require_puzzle_archive=False,
            )
            self.assertTrue(
                any(
                    "Missing referenced name pool" in e and "pc_names_a11111111111.json" in e
                    for e in errors_missing
                ),
                f"Expected missing pool error, got: {errors_missing}",
            )

    def test_dist_utilization_warning_thresholds_and_directory_breakdown(self):
        """Non-blocking warnings trigger at 85% and 90% while >100% remains a hard failure, and CLI prints directory breakdown."""
        import io
        from contextlib import redirect_stderr, redirect_stdout

        self.assertAlmostEqual(WARN_DIST_RATIO, 0.85)
        self.assertAlmostEqual(HIGH_DIST_RATIO, 0.90)

        level_ok, msg_ok = evaluate_dist_utilization(800, 1000)
        self.assertIsNone(level_ok)
        self.assertIsNone(msg_ok)

        level_warn, msg_warn = evaluate_dist_utilization(850, 1000)
        self.assertEqual(level_warn, "WARN")
        self.assertIn("WARNING (>= 85%)", msg_warn)

        level_high, msg_high = evaluate_dist_utilization(900, 1000)
        self.assertEqual(level_high, "HIGH")
        self.assertIn("WARNING (HIGH >= 90%)", msg_high)

        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = _build_synthetic_staged_dist(Path(tmp), include_league_pack=False)
            errors, stats = verify_staged_dist(dist_dir, expected_league_pack_count=None)
            self.assertEqual(errors, [])
            total_bytes = stats["bytes"]
            self.assertGreater(total_bytes, 0)
            self.assertIn("games/", stats["dir_bytes"])

            # 1) Below 85% -> exit 0, directory breakdown printed, no WARNING
            buf_out = io.StringIO()
            with redirect_stdout(buf_out):
                rc_ok = main(
                    [
                        "--output",
                        str(dist_dir),
                        "--verify-only",
                        "--max-bytes",
                        str(int(total_bytes / 0.50)),
                    ]
                )
            self.assertEqual(rc_ok, 0)
            self.assertIn("Directory breakdown", buf_out.getvalue())
            self.assertNotIn("WARNING", buf_out.getvalue())

            # 2) Between 85% and 90% -> exit 0 (non-blocking), prints >= 85% warning
            buf_warn = io.StringIO()
            with redirect_stdout(buf_warn):
                rc_warn = main(
                    [
                        "--output",
                        str(dist_dir),
                        "--verify-only",
                        "--max-bytes",
                        str(int(total_bytes / 0.87)),
                    ]
                )
            self.assertEqual(rc_warn, 0)
            self.assertIn("Directory breakdown", buf_warn.getvalue())
            self.assertIn("WARNING (>= 85%)", buf_warn.getvalue())

            # 3) Between 90% and 100% -> exit 0 (non-blocking), prints HIGH >= 90% warning
            buf_high = io.StringIO()
            with redirect_stdout(buf_high):
                rc_high = main(
                    [
                        "--output",
                        str(dist_dir),
                        "--verify-only",
                        "--max-bytes",
                        str(int(total_bytes / 0.95)),
                    ]
                )
            self.assertEqual(rc_high, 0)
            self.assertIn("Directory breakdown", buf_high.getvalue())
            self.assertIn("WARNING (HIGH >= 90%)", buf_high.getvalue())

            # 4) Above 100% -> exit 1 (hard blocking gate)
            buf_fail_out = io.StringIO()
            buf_fail_err = io.StringIO()
            with redirect_stdout(buf_fail_out), redirect_stderr(buf_fail_err):
                rc_fail = main(
                    [
                        "--output",
                        str(dist_dir),
                        "--verify-only",
                        "--max-bytes",
                        str(max(1, total_bytes - 10)),
                    ]
                )
            self.assertEqual(rc_fail, 1)
            self.assertIn("Directory breakdown", buf_fail_out.getvalue())
            self.assertIn("exceeds ceiling", buf_fail_err.getvalue())

    def test_stage_excludes_pass_and_play_and_sfx_and_guards_unminified_siblings(self):
        """footy-pass-and-play.js and footy-sfx.js are excluded and any unminified JS/CSS with a .min. sibling fails verification."""
        self.assertIn("footy-pass-and-play.js", EXCLUDED_GAMES_SOURCE_FILES)
        self.assertIn("footy-sfx.js", EXCLUDED_GAMES_SOURCE_FILES)

        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = _build_synthetic_staged_dist(Path(tmp))
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertEqual(errors, [], f"Clean synthetic dist should pass, got: {errors}")

            # 1) Unminified JS file with .min.js sibling (even outside EXCLUDED_GAMES_SOURCE_FILES) must fail
            (dist_dir / "games" / "custom-widget.min.js").write_text(
                "console.log(1);", encoding="utf-8"
            )
            (dist_dir / "games" / "custom-widget.js").write_text(
                "console.log(1);\n", encoding="utf-8"
            )
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertTrue(
                any(
                    "Unminified file with minified sibling" in err
                    and "games/custom-widget.js" in err
                    for err in errors
                ),
                f"Expected unminified JS sibling error, got: {errors}",
            )
            (dist_dir / "games" / "custom-widget.js").unlink()

            # 2) Unminified CSS file with .min.css sibling under games/ subdirectory must fail
            sub_dir = dist_dir / "games" / "engines"
            sub_dir.mkdir(parents=True, exist_ok=True)
            (sub_dir / "pitch.min.css").write_text("body{color:#fff}", encoding="utf-8")
            (sub_dir / "pitch.css").write_text("body { color: #fff; }\n", encoding="utf-8")
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertTrue(
                any(
                    "Unminified file with minified sibling" in err
                    and "games/engines/pitch.css" in err
                    for err in errors
                ),
                f"Expected unminified CSS sibling error, got: {errors}",
            )

    def test_verify_rejects_duplicate_sha256_assets(self):
        """verify_staged_dist fails when exact SHA-256 duplicate files exist under dist/assets/."""
        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = _build_synthetic_staged_dist(Path(tmp))
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertEqual(errors, [], f"Clean synthetic dist should pass, got: {errors}")

            # Introduce byte-identical duplicate across assets/badges/
            dup_bytes = b"identical-club-crest-payload"
            (dist_dir / "assets" / "badges" / "club_a.png").write_bytes(dup_bytes)
            (dist_dir / "assets" / "badges" / "club_b.png").write_bytes(dup_bytes)

            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertTrue(
                any(
                    "Duplicate SHA-256 asset files" in err
                    and "assets/badges/club_a.png" in err
                    and "assets/badges/club_b.png" in err
                    for err in errors
                ),
                f"Expected duplicate SHA-256 asset error, got: {errors}",
            )

    def test_stage_and_verify_marketing_dir_rejects_uncompressed_png(self):
        """stage_hosting_dist filters non-web PNGs from assets/marketing/ and verify_staged_dist rejects them."""
        self.assertIn(".webp", ALLOWED_MARKETING_ASSET_EXTENSIONS)
        self.assertNotIn(".png", ALLOWED_MARKETING_ASSET_EXTENSIONS)

        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = _build_synthetic_staged_dist(Path(tmp))
            (dist_dir / "assets" / "marketing" / "uncompressed_banner.png").write_bytes(
                b"uncompressed-png-bytes"
            )
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertTrue(
                any(
                    "Uncompressed or non-web marketing asset" in err
                    and "assets/marketing/uncompressed_banner.png" in err
                    for err in errors
                ),
                f"Expected uncompressed marketing PNG error, got: {errors}",
            )

    def test_stage_and_verify_puzzle_archive_90_day_retention_cutoff(self):
        """stage_hosting_dist prunes games/puzzles/ older than 90 days and _verify_puzzle_archive_dir enforces the cutoff."""
        from datetime import date

        from scripts.stage_hosting_dist import _verify_puzzle_archive_dir

        self.assertEqual(PUZZLE_ARCHIVE_RETENTION_DAYS, 90)

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            fake_root = tmp_path / "repo"
            fake_root.mkdir()

            # Build minimal repo root for stage_hosting_dist()
            sitemap_xml = (
                '<?xml version="1.0" encoding="UTF-8"?>'
                '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
                "<url><loc>https://playmaker.best/</loc></url>"
                "</urlset>"
            )
            for fname in ALLOWED_ROOT_FILES:
                if fname in ("sitemap.xml", "sitemap-core.xml", "sitemap-archive.xml"):
                    (fake_root / fname).write_text(sitemap_xml, encoding="utf-8")
                elif fname == "sw.js":
                    (fake_root / fname).write_text(
                        "const PRECACHE_ASSETS = ['./', './index.html'];", encoding="utf-8"
                    )
                elif fname == "games.json":
                    (fake_root / fname).write_text(
                        json.dumps(
                            [
                                {
                                    "id": "top_transfers",
                                    "link": "games/top_transfers.html",
                                    "link_es": "es/games/top_transfers.html",
                                    "launchDate": "2026-07-27",
                                    "cycleDays": 360,
                                }
                            ]
                        ),
                        encoding="utf-8",
                    )
                elif fname == "manifest.json":
                    (fake_root / fname).write_text(
                        json.dumps({"name": "Playmaker", "theme_color": "#f8fafc"}),
                        encoding="utf-8",
                    )
                elif fname.endswith(".html"):
                    (fake_root / fname).write_text(
                        _synthetic_html_page(
                            "manifest.json",
                            "assets/apple-touch-icon.png",
                            include_pwa_buffer=(fname != "offline.html"),
                        ),
                        encoding="utf-8",
                    )
                else:
                    (fake_root / fname).write_text("ok", encoding="utf-8")

            for dname in ALLOWED_PUBLIC_DIRS:
                d = fake_root / dname
                d.mkdir(parents=True, exist_ok=True)
                if dname == "assets":
                    (d / "apple-touch-icon.png").write_bytes(b"png:apple")
                    for subdir in ALLOWED_ASSET_SUBDIRS:
                        sd = d / subdir
                        sd.mkdir(parents=True, exist_ok=True)
                        sample = "banner.webp" if subdir == "marketing" else "badge.png"
                        (sd / sample).write_bytes(f"{subdir}:{sample}".encode())
                elif dname == "games":
                    # Stage source puzzles p1..p150 for 2026-12-23 (today_puzzle_num = 150)
                    pdir = d / "puzzles" / "top_transfers"
                    pdir.mkdir(parents=True, exist_ok=True)
                    for pnum in range(1, 151):
                        (pdir / f"p{pnum}.json").write_text(
                            json.dumps({"puzzleNum": pnum, "puzzleId": pnum, "data": {"ok": True}}),
                            encoding="utf-8",
                        )
                    # Also verify footy-pass-and-play.js and footy-sfx.js are excluded during staging
                    (d / "footy-pass-and-play.js").write_text("var pnp = 1;", encoding="utf-8")
                    (d / "footy-pass-and-play.min.js").write_text("var pnp=1;", encoding="utf-8")
                    (d / "footy-sfx.js").write_text("var sfx = 1;", encoding="utf-8")
                    (d / "footy-sfx.min.js").write_text("var sfx=1;", encoding="utf-8")
                else:
                    (d / "placeholder.txt").write_text("ok", encoding="utf-8")

            dist_dir = tmp_path / "dist"
            ref_date = date(2026, 12, 23)  # day 150 since 2026-07-27 -> cutoff = 150 - 90 = 60
            stage_hosting_dist(repo_root=fake_root, dist_dir=dist_dir, today_date=ref_date)

            # Unminified excluded scripts absent; minified siblings present
            self.assertFalse((dist_dir / "games" / "footy-pass-and-play.js").exists())
            self.assertTrue((dist_dir / "games" / "footy-pass-and-play.min.js").is_file())
            self.assertFalse((dist_dir / "games" / "footy-sfx.js").exists())
            self.assertTrue((dist_dir / "games" / "footy-sfx.min.js").is_file())

            # Puzzles p1..p59 pruned; p60..p150 (91 files) retained
            staged_pdir = dist_dir / "games" / "puzzles" / "top_transfers"
            self.assertFalse((staged_pdir / "p1.json").exists())
            self.assertFalse((staged_pdir / "p59.json").exists())
            self.assertTrue((staged_pdir / "p60.json").is_file())
            self.assertTrue((staged_pdir / "p150.json").is_file())

            errors, checked = _verify_puzzle_archive_dir(
                dist_dir, dist_dir / "games.json", today_date=ref_date
            )
            self.assertEqual(errors, [], f"Expected retained p60..p150 to pass, got: {errors}")
            self.assertEqual(checked, 91)

            # Manually injecting an expired puzzle (p59.json) must fail verification
            (staged_pdir / "p59.json").write_text(
                json.dumps({"puzzleNum": 59, "puzzleId": 59, "data": {"ok": True}}),
                encoding="utf-8",
            )
            errors, _ = _verify_puzzle_archive_dir(
                dist_dir, dist_dir / "games.json", today_date=ref_date
            )
            self.assertTrue(
                any(
                    "Expired puzzle JSON outside 90-day retention window" in err
                    and "p59.json" in err
                    for err in errors
                ),
                f"Expected expired puzzle error for p59.json, got: {errors}",
            )

    def test_verify_answers_hubs_checks_pt_respostas_links_and_spoilers(self):
        """_verify_answers_hubs verifies pt/respostas/index.html and dated pages for broken links and DESAFIO #N spoilers."""
        from scripts.stage_hosting_dist import _verify_answers_hubs

        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = Path(tmp)
            # Minimal valid games.json and live daily HTML for 1 mode
            games_cfg = [
                {
                    "id": "top_transfers",
                    "name": "Top Transfers",
                    "status": "live",
                    "startDate": "2026-07-27",
                    "startNumber": 1,
                }
            ]
            (dist_dir / "games.json").write_text(json.dumps(games_cfg), encoding="utf-8")
            for rel in ("games", "es/games", "pt/games"):
                (dist_dir / rel).mkdir(parents=True, exist_ok=True)
            (dist_dir / "games" / "top_transfers.html").write_text(
                "const PUZZLE_NUMBER = 150;", encoding="utf-8"
            )
            (dist_dir / "es" / "games" / "top_transfers.html").write_text(
                "const PUZZLE_NUMBER = 150;", encoding="utf-8"
            )
            (dist_dir / "pt" / "games" / "top_transfers.html").write_text(
                "const PUZZLE_NUMBER = 150;", encoding="utf-8"
            )

            d_str = "2026-12-22"
            for hub_rel, dated_rel, game_href, badge in (
                ("answers", f"answers/{d_str}", "/games/top_transfers.html", "PUZZLE #149"),
                (
                    "es/respuestas",
                    f"es/respuestas/{d_str}",
                    "/es/games/top_transfers.html",
                    "RETO #149",
                ),
                (
                    "pt/respostas",
                    f"pt/respostas/{d_str}",
                    "/pt/games/top_transfers.html",
                    "DESAFIO #149",
                ),
            ):
                (dist_dir / dated_rel).mkdir(parents=True, exist_ok=True)
                hub_html = (
                    f'<a href="/{dated_rel}/">Archive</a>'
                    f'<article class="fa-acard">{badge}<a href="{game_href}">Play</a></article>'
                )
                (dist_dir / hub_rel / "index.html").write_text(hub_html, encoding="utf-8")
                (dist_dir / dated_rel / "index.html").write_text(
                    f'<article class="fa-acard">{badge}<a href="{game_href}">Play</a></article>',
                    encoding="utf-8",
                )

            errors = _verify_answers_hubs(dist_dir)
            self.assertEqual(errors, [], f"Expected valid EN/ES/PT hubs to pass, got: {errors}")

            # Injecting today's live puzzle number (DESAFIO #150) into pt/respostas/index.html must fail
            (dist_dir / "pt" / "respostas" / "index.html").write_text(
                f'<a href="/pt/respostas/{d_str}/">Arquivo</a>'
                '<article class="fa-acard">DESAFIO #150<a href="/pt/games/top_transfers.html">Jogar</a></article>',
                encoding="utf-8",
            )
            errors = _verify_answers_hubs(dist_dir)
            self.assertTrue(
                any("pt/respostas/index.html" in e and "spoiler" in e.lower() for e in errors),
                f"Expected spoiler error on pt/respostas/index.html, got: {errors}",
            )

            # Injecting a broken internal link into a dated PT page must fail
            (dist_dir / "pt" / "respostas" / d_str / "index.html").write_text(
                '<a href="/pt/trivia/">Broken</a>', encoding="utf-8"
            )
            errors = _verify_answers_hubs(dist_dir)
            self.assertTrue(
                any(f"pt/respostas/{d_str}/index.html" in e and "/pt/trivia/" in e for e in errors),
                f"Expected broken link error for /pt/trivia/ on dated PT page, got: {errors}",
            )

    def test_puzzle_archive_retention_days_matches_client_registry(self):
        import re

        registry_js = (REPO_ROOT / "src" / "footy-ui" / "js" / "registry.js").read_text(
            encoding="utf-8"
        )
        match = re.search(
            r"export\s+const\s+PUZZLE_ARCHIVE_RETENTION_DAYS\s*=\s*(\d+)\s*;",
            registry_js,
        )
        self.assertIsNotNone(
            match,
            "Expected `export const PUZZLE_ARCHIVE_RETENTION_DAYS = <N>;` in src/footy-ui/js/registry.js",
        )
        js_retention_days = int(match.group(1))
        self.assertEqual(
            js_retention_days,
            PUZZLE_ARCHIVE_RETENTION_DAYS,
            "Client PUZZLE_ARCHIVE_RETENTION_DAYS must match scripts/stage_hosting_dist.py",
        )

    def test_verify_pt_support_pages_and_redirects_guardrails(self):
        """_verify_pt_support_pages_and_redirects enforces internal links, 301 clean-URL redirects, and copy guardrails."""
        from scripts.stage_hosting_dist import (
            PT_SUPPORT_CLEAN_URL_SLUGS,
            PT_SUPPORT_PAGE_FILES,
            _verify_pt_support_pages_and_redirects,
        )

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            dist_dir = tmp_path / "dist"
            (dist_dir / "pt" / "games").mkdir(parents=True)
            (dist_dir / "pt" / "ligas" / "brasileirao").mkdir(parents=True)
            (dist_dir / "pt" / "index.html").write_text("<html></html>", encoding="utf-8")
            (dist_dir / "pt" / "games" / "anyone_but.html").write_text(
                "<html></html>", encoding="utf-8"
            )
            (dist_dir / "pt" / "ligas" / "brasileirao" / "index.html").write_text(
                "<html></html>", encoding="utf-8"
            )

            for rel_page in PT_SUPPORT_PAGE_FILES:
                (dist_dir / rel_page).write_text(
                    '<!DOCTYPE html><html lang="pt-BR"><body>'
                    '<a href="/pt/">Início</a>'
                    '<a href="games/anyone_but.html">Qualquer Um Menos</a>'
                    '<a href="/pt/ligas/brasileirao/">Brasileirão</a>'
                    '<a href="/pt/marketing">Imprensa</a>'
                    '<a href="mailto:press@playmaker.best">Email</a>'
                    '<a href="https://playmaker.best/pt/">Externo</a>'
                    "</body></html>",
                    encoding="utf-8",
                )

            fb_path = tmp_path / "firebase.json"
            all_redirects = [
                {"source": f"/pt/{slug}", "destination": f"/pt/{slug}.html", "type": 301}
                for slug in PT_SUPPORT_CLEAN_URL_SLUGS
            ]
            fb_path.write_text(
                json.dumps({"hosting": {"redirects": all_redirects}}),
                encoding="utf-8",
            )

            # Baseline: valid links, valid 301 redirects, clean copy -> zero errors
            errors = _verify_pt_support_pages_and_redirects(dist_dir, firebase_config_path=fb_path)
            self.assertEqual(
                errors, [], f"Expected zero errors on valid PT support pages: {errors}"
            )

            # 1. Removing /pt/marketing from firebase.json must fail verification
            missing_marketing = [r for r in all_redirects if r["source"] != "/pt/marketing"]
            fb_path.write_text(
                json.dumps({"hosting": {"redirects": missing_marketing}}),
                encoding="utf-8",
            )
            errors = _verify_pt_support_pages_and_redirects(dist_dir, firebase_config_path=fb_path)
            self.assertTrue(
                any("/pt/marketing -> /pt/marketing.html" in err for err in errors),
                f"Expected missing /pt/marketing 301 redirect error, got: {errors}",
            )

            # Restore firebase.json
            fb_path.write_text(
                json.dumps({"hosting": {"redirects": all_redirects}}),
                encoding="utf-8",
            )

            # 2. Introducing a broken internal link, Portunhol copy, or player_puzzle.html must fail
            (dist_dir / "pt" / "marketing.html").write_text(
                '<!DOCTYPE html><html lang="pt-BR"><body>'
                "<h3>12 de 12 Modos Passar e Jugar</h3>"
                '<a href="games/player_puzzle.html">Quebra-Cabeça</a>'
                '<a href="clubes/">Clubes</a>'
                "</body></html>",
                encoding="utf-8",
            )
            errors = _verify_pt_support_pages_and_redirects(dist_dir, firebase_config_path=fb_path)
            self.assertTrue(
                any('Portunhol "Passar e Jugar"' in err for err in errors),
                f"Expected Portunhol error, got: {errors}",
            )
            self.assertTrue(
                any("player_puzzle.html" in err for err in errors),
                f"Expected player_puzzle.html error, got: {errors}",
            )
            self.assertTrue(
                any("Broken internal link" in err and "clubes/" in err for err in errors),
                f"Expected broken internal link error for clubes/, got: {errors}",
            )

    def test_verify_rejects_stray_static_day_archive_html_and_validates_rewrites(self):
        """Staging rejects stray static *_dN.html files (while allowing transfer_destination.html) and validates firebase.json _d*.html rewrites."""
        from scripts.stage_hosting_dist import _verify_day_archive_rewrites

        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = _build_synthetic_staged_dist(Path(tmp))
            # transfer_destination.html is a legitimate daily shell containing '_d' and must pass
            errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
            self.assertEqual(errors, [], f"Synthetic dist baseline failed: {errors}")

            # Dropping a stray static *_d1.html in any locale must fail staging verification
            for rel_stray in (
                "games/top_transfers_d1.html",
                "es/games/top_transfers_d2.html",
                "pt/games/top_transfers_d7.html",
            ):
                stray_path = dist_dir / rel_stray
                stray_path.parent.mkdir(parents=True, exist_ok=True)
                stray_path.write_text("<html></html>", encoding="utf-8")
                stray_errors, _ = verify_staged_dist(dist_dir, expected_league_pack_count=1)
                self.assertTrue(
                    any(
                        "Static day-archive HTML file must not be staged in dist/" in err
                        and rel_stray in err
                        for err in stray_errors
                    ),
                    f"Expected stray static day-archive error for {rel_stray}, got: {stray_errors}",
                )
                stray_path.unlink()

            # Missing _d*.html rewrite in firebase.json must fail _verify_day_archive_rewrites
            fb_path = Path(tmp) / "firebase.json"
            fb_path.write_text(
                json.dumps(
                    {
                        "hosting": {
                            "rewrites": [
                                {
                                    "source": "/games/top_transfers_d*.html",
                                    "destination": "/games/top_transfers.html",
                                },
                            ]
                        }
                    }
                ),
                encoding="utf-8",
            )
            rw_errors = _verify_day_archive_rewrites(
                dist_dir, dist_dir / "games.json", firebase_config_path=fb_path
            )
            self.assertTrue(
                any("/es/games/top_transfers_d*.html" in err for err in rw_errors),
                f"Expected missing ES _d*.html rewrite error, got: {rw_errors}",
            )

    def test_verify_curated_league_mode_pages_rejects_broken_game_hrefs(self):
        """_verify_curated_league_mode_pages must reject bare relative *.html hrefs and missing /games/ targets across EN, ES, and PT-BR."""
        from scripts.jsonld_graph import (
            CURATED_LEAGUE_MODE_PT_BY_EN,
            CURATED_LEAGUE_MODE_ROUTES,
            SITE_URL,
        )
        from scripts.stage_hosting_dist import _verify_curated_league_mode_pages

        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = Path(tmp) / "dist"
            for rel_game in (
                "games/footy_grid.html",
                "games/career_flight.html",
                "es/games/footy_grid.html",
                "es/games/career_flight.html",
                "pt/games/footy_grid.html",
                "pt/games/career_flight.html",
            ):
                p = dist_dir / rel_game
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text("<!DOCTYPE html><html></html>", encoding="utf-8")

            for _, en_path, es_path in CURATED_LEAGUE_MODE_ROUTES:
                en_url = f"{SITE_URL}{en_path}"
                es_url = f"{SITE_URL}{es_path}"
                head_tags = (
                    f'<link rel="alternate" hreflang="en" href="{en_url}">'
                    f'<link rel="alternate" hreflang="es" href="{es_url}">'
                    f'<link rel="alternate" hreflang="x-default" href="{en_url}">'
                )
                for rel_path, canon_url, prefix in (
                    (en_path, en_url, "/games/"),
                    (es_path, es_url, "/es/games/"),
                ):
                    page_file = dist_dir / rel_path.lstrip("/") / "index.html"
                    page_file.parent.mkdir(parents=True, exist_ok=True)
                    page_file.write_text(
                        f'<!DOCTYPE html><html><head><link rel="canonical" href="{canon_url}">'
                        f'{head_tags}</head><body><a href="{prefix}footy_grid.html">FG</a>'
                        f'<a href="{prefix}career_flight.html">CF</a></body></html>',
                        encoding="utf-8",
                    )
                pt_path = CURATED_LEAGUE_MODE_PT_BY_EN.get(en_path)
                if pt_path:
                    pt_file = dist_dir / pt_path.lstrip("/") / "index.html"
                    pt_file.parent.mkdir(parents=True, exist_ok=True)
                    pt_file.write_text(
                        '<!DOCTYPE html><html><body><a href="/pt/games/footy_grid.html">FG</a>'
                        '<a href="/pt/games/career_flight.html">CF</a></body></html>',
                        encoding="utf-8",
                    )

            self.assertEqual(_verify_curated_league_mode_pages(dist_dir), [])

            # Inject a bare relative game href on an EN page -> must fail
            en_sample = dist_dir / "leagues" / "premier-league" / "top-transfers" / "index.html"
            orig_en = en_sample.read_text(encoding="utf-8")
            en_sample.write_text(
                orig_en.replace("/games/footy_grid.html", "footy_grid.html"),
                encoding="utf-8",
            )
            bare_errors = _verify_curated_league_mode_pages(dist_dir)
            self.assertTrue(
                any(
                    "Broken bare relative HTML href" in err and "footy_grid.html" in err
                    for err in bare_errors
                ),
                f"Expected bare relative href error, got: {bare_errors}",
            )
            en_sample.write_text(orig_en, encoding="utf-8")

            # Inject a missing internal /pt/games/ href on a PT-BR page -> must fail
            pt_sample = (
                dist_dir / "pt" / "ligas" / "premier-league" / "top-transferencias" / "index.html"
            )
            orig_pt = pt_sample.read_text(encoding="utf-8")
            pt_sample.write_text(
                orig_pt.replace("/pt/games/career_flight.html", "/pt/games/nonexistent_mode.html"),
                encoding="utf-8",
            )
            missing_errors = _verify_curated_league_mode_pages(dist_dir)
            self.assertTrue(
                any(
                    "Broken internal game link" in err and "/pt/games/nonexistent_mode.html" in err
                    for err in missing_errors
                ),
                f"Expected missing internal game link error, got: {missing_errors}",
            )


if __name__ == "__main__":
    unittest.main()
