"""Unit tests for scripts/kaggle_cache.py and migrated script contracts."""

from __future__ import annotations

import builtins
import importlib
import os
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

import build_played_with_datasets as bpw
import build_teammates_datasets as btd
import build_this_and_that_datasets as btat
from scripts.kaggle_cache import (
    get_kaggle_cache_root,
    resolve_kaggle_dataset_dir,
    resolve_kaggle_dataset_file,
    resolve_or_download_kaggle_dataset,
)

REPO_ROOT = Path(__file__).resolve().parent.parent

MIGRATED_SCRIPTS = (
    "build_linem_up_datasets.py",
    "build_passport_fc_datasets.py",
    "build_transfer_datasets.py",
    "build_played_with_datasets.py",
    "build_teammates_datasets.py",
    "build_anyone_but_datasets.py",
    "build_player_chain_datasets.py",
    "build_this_and_that_datasets.py",
    "player_chain_ml.py",
    "scripts/alias_portal.py",
    "scripts/enrich_club_market_values.py",
    "scripts/enrich_player_market_values.py",
    "scripts/player_scores_utils.py",
    "scripts/player_stats_aggregator.py",
)


def _make_version_dir(cache_root: str, dataset_slug: str, version: str) -> str:
    path = os.path.join(cache_root, "datasets", dataset_slug, "versions", version)
    os.makedirs(path, exist_ok=True)
    return path


class TestKaggleCacheHelper(unittest.TestCase):
    def test_module_imports_with_stdlib_only(self):
        real_import = builtins.__import__

        def _guarded_import(name, globals=None, locals=None, fromlist=(), level=0):
            root = name.split(".", 1)[0]
            if root in {"pandas", "kagglehub"}:
                raise ImportError(f"blocked optional dependency: {name}")
            return real_import(name, globals, locals, fromlist, level)

        saved = sys.modules.pop("scripts.kaggle_cache", None)
        try:
            with mock.patch("builtins.__import__", side_effect=_guarded_import):
                reloaded = importlib.import_module("scripts.kaggle_cache")
            self.assertTrue(callable(reloaded.resolve_kaggle_dataset_dir))
            self.assertTrue(callable(reloaded.resolve_or_download_kaggle_dataset))
            self.assertTrue(callable(reloaded.resolve_kaggle_dataset_file))
        finally:
            if saved is not None:
                sys.modules["scripts.kaggle_cache"] = saved

    def test_kagglehub_cache_env_precedence_over_home(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            env_cache = os.path.join(tmpdir, "custom-cache")
            home_dir = os.path.join(tmpdir, "fake-home")
            _make_version_dir(env_cache, "davidcariboo/player-scores", "700")
            _make_version_dir(
                os.path.join(home_dir, ".cache", "kagglehub"),
                "davidcariboo/player-scores",
                "679",
            )

            with mock.patch.dict(os.environ, {"KAGGLEHUB_CACHE": env_cache}, clear=False):
                self.assertEqual(get_kaggle_cache_root(home=home_dir), env_cache)
                resolved = resolve_kaggle_dataset_dir(
                    "davidcariboo/player-scores",
                    home=home_dir,
                )
                self.assertEqual(
                    resolved,
                    os.path.join(
                        env_cache, "datasets", "davidcariboo/player-scores", "versions", "700"
                    ),
                )

            with mock.patch.dict(os.environ, {"KAGGLEHUB_CACHE": ""}, clear=False):
                self.assertEqual(
                    get_kaggle_cache_root(home=home_dir),
                    os.path.join(home_dir, ".cache", "kagglehub"),
                )
                resolved = resolve_kaggle_dataset_dir(
                    "davidcariboo/player-scores",
                    home=home_dir,
                )
                self.assertEqual(
                    resolved,
                    os.path.join(
                        home_dir,
                        ".cache",
                        "kagglehub",
                        "datasets",
                        "davidcariboo/player-scores",
                        "versions",
                        "679",
                    ),
                )

    def test_numeric_version_sorting_prefers_679_over_9(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            _make_version_dir(tmpdir, "davidcariboo/player-scores", "9")
            v679 = _make_version_dir(tmpdir, "davidcariboo/player-scores", "679")
            _make_version_dir(tmpdir, "davidcariboo/player-scores", "12")
            _make_version_dir(tmpdir, "davidcariboo/player-scores", "snapshot-z")

            with mock.patch.dict(os.environ, {"KAGGLEHUB_CACHE": tmpdir}, clear=False):
                self.assertEqual(
                    resolve_kaggle_dataset_dir("davidcariboo/player-scores"),
                    v679,
                )

    def test_preferred_versions_honored_in_order(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            v671 = _make_version_dir(tmpdir, "davidcariboo/player-scores", "671")
            _make_version_dir(tmpdir, "davidcariboo/player-scores", "700")

            with mock.patch.dict(os.environ, {"KAGGLEHUB_CACHE": tmpdir}, clear=False):
                resolved = resolve_kaggle_dataset_dir(
                    "davidcariboo/player-scores",
                    preferred_versions=["679", "671"],
                )
                self.assertEqual(resolved, v671)

    def test_missing_cache_default_version_vs_none(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            with mock.patch.dict(os.environ, {"KAGGLEHUB_CACHE": tmpdir}, clear=False):
                self.assertIsNone(resolve_kaggle_dataset_dir("davidcariboo/player-scores"))
                self.assertEqual(
                    resolve_kaggle_dataset_dir(
                        "davidcariboo/player-scores",
                        default_version="679",
                    ),
                    os.path.join(
                        tmpdir, "datasets", "davidcariboo/player-scores", "versions", "679"
                    ),
                )

    def test_pinned_version_returns_exact_pinned_path(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            _make_version_dir(tmpdir, "davidcariboo/player-scores", "700")
            with mock.patch.dict(os.environ, {"KAGGLEHUB_CACHE": tmpdir}, clear=False):
                self.assertEqual(
                    resolve_kaggle_dataset_dir(
                        "davidcariboo/player-scores",
                        pinned_version="679",
                    ),
                    os.path.join(
                        tmpdir, "datasets", "davidcariboo/player-scores", "versions", "679"
                    ),
                )

    def test_resolve_or_download_explicit_override_and_download_behaviors(self):
        # 1. Explicit dataset_path override returns immediately without touching kagglehub
        self.assertEqual(
            resolve_or_download_kaggle_dataset(
                "davidcariboo/player-scores",
                dataset_path="/tmp/custom-override",
            ),
            "/tmp/custom-override",
        )

        # 2. Successful lazy kagglehub.dataset_download with pinned_version handle
        calls: list[str] = []
        fake_kh = types.SimpleNamespace(
            dataset_download=lambda handle: calls.append(handle) or "/downloaded/path"
        )
        with mock.patch.dict(sys.modules, {"kagglehub": fake_kh}):
            result = resolve_or_download_kaggle_dataset(
                "davidcariboo/player-scores",
                pinned_version="679",
            )
        self.assertEqual(result, "/downloaded/path")
        self.assertEqual(calls, ["davidcariboo/player-scores/versions/679"])

        # 3. Exception from kagglehub.dataset_download falls back to KAGGLEHUB_CACHE
        def _boom(_handle: str) -> str:
            raise RuntimeError("offline")

        failing_kh = types.SimpleNamespace(dataset_download=_boom)
        with tempfile.TemporaryDirectory() as tmpdir:
            v679 = _make_version_dir(tmpdir, "davidcariboo/player-scores", "679")
            with (
                mock.patch.dict(sys.modules, {"kagglehub": failing_kh}),
                mock.patch.dict(os.environ, {"KAGGLEHUB_CACHE": tmpdir}, clear=False),
            ):
                self.assertEqual(
                    resolve_or_download_kaggle_dataset(
                        "davidcariboo/player-scores",
                        default_version="679",
                    ),
                    v679,
                )

        # 4. Missing kagglehub package falls back cleanly to cache
        real_import = builtins.__import__

        def _block_kagglehub(name, globals=None, locals=None, fromlist=(), level=0):
            if name == "kagglehub" or name.startswith("kagglehub."):
                raise ImportError("No module named 'kagglehub'")
            return real_import(name, globals, locals, fromlist, level)

        with tempfile.TemporaryDirectory() as tmpdir:
            v2 = _make_version_dir(tmpdir, "xfkzujqjvx97n/football-datasets", "2")
            with (
                mock.patch.dict(sys.modules, {"kagglehub": None}),
                mock.patch("builtins.__import__", side_effect=_block_kagglehub),
                mock.patch.dict(os.environ, {"KAGGLEHUB_CACHE": tmpdir}, clear=False),
            ):
                self.assertEqual(
                    resolve_or_download_kaggle_dataset(
                        "xfkzujqjvx97n/football-datasets",
                        default_version="2",
                    ),
                    v2,
                )

        # 5. allow_download=False skips kagglehub even when present
        called_when_disabled = False

        def _should_not_run(_handle: str) -> str:
            nonlocal called_when_disabled
            called_when_disabled = True
            return "/unexpected"

        with tempfile.TemporaryDirectory() as tmpdir:
            v679 = _make_version_dir(tmpdir, "davidcariboo/player-scores", "679")
            with (
                mock.patch.dict(
                    sys.modules,
                    {"kagglehub": types.SimpleNamespace(dataset_download=_should_not_run)},
                ),
                mock.patch.dict(os.environ, {"KAGGLEHUB_CACHE": tmpdir}, clear=False),
            ):
                resolved = resolve_or_download_kaggle_dataset(
                    "davidcariboo/player-scores",
                    allow_download=False,
                )
            self.assertFalse(called_when_disabled)
            self.assertEqual(resolved, v679)

    def test_resolve_kaggle_dataset_file_integer_sort_and_nested_paths(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            v9 = _make_version_dir(tmpdir, "davidcariboo/player-scores", "9")
            v679 = _make_version_dir(tmpdir, "davidcariboo/player-scores", "679")
            v680 = _make_version_dir(tmpdir, "davidcariboo/player-scores", "680")

            # Both 9 and 679 have players.csv; 680 is empty (missing players.csv)
            Path(v9, "players.csv").write_text("v9\n", encoding="utf-8")
            Path(v679, "players.csv").write_text("v679\n", encoding="utf-8")
            # Ensure v680 exists without players.csv to verify graceful fallback to 679
            self.assertTrue(os.path.isdir(v680))

            # Nested file inside salimt dataset
            salimt_v2 = _make_version_dir(tmpdir, "xfkzujqjvx97n/football-datasets", "2")
            salimt_v9 = _make_version_dir(tmpdir, "xfkzujqjvx97n/football-datasets", "9")
            salimt_v12 = _make_version_dir(tmpdir, "xfkzujqjvx97n/football-datasets", "12")
            for vdir in (salimt_v2, salimt_v9, salimt_v12):
                os.makedirs(os.path.join(vdir, "player_profiles"), exist_ok=True)
                Path(vdir, "player_profiles", "player_profiles.csv").write_text(
                    "ok\n", encoding="utf-8"
                )

            with mock.patch.dict(os.environ, {"KAGGLEHUB_CACHE": tmpdir}, clear=False):
                self.assertEqual(
                    resolve_kaggle_dataset_file("davidcariboo/player-scores", "players.csv"),
                    os.path.join(v679, "players.csv"),
                )
                self.assertIsNone(
                    resolve_kaggle_dataset_file("davidcariboo/player-scores", "missing.csv")
                )
                self.assertEqual(
                    resolve_kaggle_dataset_file(
                        "xfkzujqjvx97n/football-datasets",
                        os.path.join("player_profiles", "player_profiles.csv"),
                    ),
                    os.path.join(salimt_v12, "player_profiles", "player_profiles.csv"),
                )

    def test_migrated_builders_honor_kagglehub_cache_and_overrides(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            v9 = _make_version_dir(tmpdir, "davidcariboo/player-scores", "9")
            v679 = _make_version_dir(tmpdir, "davidcariboo/player-scores", "679")
            self.assertTrue(os.path.isdir(v9))

            with mock.patch.dict(os.environ, {"KAGGLEHUB_CACHE": tmpdir}, clear=False):
                self.assertEqual(btat._best_dc_path(), v679)
                self.assertEqual(bpw.resolve_dataset_path("/tmp/override"), "/tmp/override")
                self.assertEqual(btd.resolve_dataset_path("/tmp/override"), "/tmp/override")

                # When kagglehub is unavailable, pinned builders resolve inside KAGGLEHUB_CACHE
                with mock.patch.dict(sys.modules, {"kagglehub": None}):
                    self.assertEqual(bpw.resolve_dataset_path(), v679)
                    self.assertEqual(btd.resolve_dataset_path(), v679)

    def test_no_hardcoded_kagglehub_scans_or_lexicographic_globs_remain(self):
        for rel_path in MIGRATED_SCRIPTS:
            text = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
            self.assertNotIn(
                "~/.cache/kagglehub",
                text,
                f"{rel_path} still contains a hardcoded ~/.cache/kagglehub path",
            )
            self.assertNotIn(
                "glob.glob(",
                text,
                f"{rel_path} still contains a recursive glob.glob lookup",
            )
            if rel_path == "scripts/player_scores_utils.py":
                self.assertIn(
                    "kaggle_cache",
                    text,
                    f"{rel_path} must import from scripts/kaggle_cache.py",
                )
            else:
                self.assertTrue(
                    "kaggle_cache" in text
                    or "player_scores_utils" in text
                    or "dataset_source_loader" in text,
                    f"{rel_path} must import from scripts/kaggle_cache.py, scripts/player_scores_utils.py, or scripts/dataset_source_loader.py",
                )


if __name__ == "__main__":
    unittest.main()
