#!/usr/bin/env python3
"""
tests/test_ci_state_sync.py
===========================
Hermetic stdlib unit and integration tests for scripts/ci_state_sync.py and workflow wiring:
1. Orphan `automation-state` branch creation, restore, and save via a local bare Git remote.
2. Strict allowlist enforcement ensuring credential files NEVER enter `automation-state` or Git history.
3. Concurrent push retry loop and JSON merge across two simulated parallel workflow runs.
4. Consecutive broll_manager and audio_manager runs persisting and rotating assets across CI runs.
5. TikTok secret rotation detection and `gh secret set` invocation via stdin with zero secret leakage.
6. Workflow YAML verification for daily_shorts_reels.yml and auto_reply_comments.yml.
"""

import base64
import contextlib
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import MagicMock, patch

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

import scripts.audio_manager as audio_manager
import scripts.broll_manager as broll_manager
import scripts.ci_state_sync as state_sync


def _git(args, cwd):
    return subprocess.run(
        ["git", *args],
        cwd=cwd,
        text=True,
        capture_output=True,
        check=True,
    )


def _init_bare_and_clone(root_dir, clone_name="clone1"):
    bare_dir = os.path.join(root_dir, "remote.git")
    os.makedirs(bare_dir, exist_ok=True)
    _git(["init", "--bare", "--initial-branch=main"], cwd=bare_dir)

    clone_dir = os.path.join(root_dir, clone_name)
    _git(["clone", bare_dir, clone_dir], cwd=root_dir)
    _git(["config", "user.name", "Test User"], cwd=clone_dir)
    _git(["config", "user.email", "test@example.com"], cwd=clone_dir)
    with open(os.path.join(clone_dir, "README.md"), "w", encoding="utf-8") as f:
        f.write("main repo\n")
    _git(["add", "README.md"], cwd=clone_dir)
    _git(["commit", "-m", "initial commit"], cwd=clone_dir)
    _git(["push", "-u", "origin", "main"], cwd=clone_dir)
    return bare_dir, clone_dir


class TestCIStateBranchSync(unittest.TestCase):
    def test_orphan_branch_creation_restore_and_credential_exclusion(self):
        """
        Verifies:
        - First save creates an orphan `automation-state` branch (0 parents, separate from `main`).
        - Only allowlisted JSON files are committed; credential files are strictly excluded.
        - A fresh CI run restores all allowlisted JSON files into a clean `private/` directory.
        """
        with tempfile.TemporaryDirectory() as tmpdir:
            bare_dir, clone1 = _init_bare_and_clone(tmpdir, "run1")
            private1 = os.path.join(clone1, "private")
            os.makedirs(private1, exist_ok=True)

            # First restore when branch doesn't exist yet must succeed cleanly
            restored = state_sync.restore_state(repo_dir=clone1, private_dir=private1)
            self.assertEqual(restored, [])

            # Populate allowlisted state files AND forbidden credential files
            with open(os.path.join(private1, "tiktok_ledger.json"), "w", encoding="utf-8") as f:
                json.dump({"2026-10-01_played_with": {"publish_id": "tt_123"}}, f)
            with open(os.path.join(private1, "instagram_ledger.json"), "w", encoding="utf-8") as f:
                json.dump({"2026-10-01_played_with": {"permalink": "https://ig.test/1"}}, f)
            with open(
                os.path.join(private1, "youtube_replies_ledger.json"), "w", encoding="utf-8"
            ) as f:
                json.dump({"comment_1": {"status": "replied"}}, f)

            # Write all forbidden credential files + an arbitrary unallowlisted file
            for cred_name in state_sync.FORBIDDEN_CREDENTIAL_FILES:
                with open(os.path.join(private1, cred_name), "w", encoding="utf-8") as f:
                    f.write('{"secret": "SUPER_SECRET_VALUE"}')
            with open(os.path.join(private1, "random_debug.log"), "w", encoding="utf-8") as f:
                f.write("not allowlisted")

            pushed = state_sync.save_state(
                repo_dir=clone1, private_dir=private1, workflow="daily_shorts_reels", base_backoff=0
            )
            self.assertTrue(pushed)

            # Verify branch exists on bare remote and is an orphan commit (no parents)
            parents = (
                _git(
                    ["rev-list", "--parents", "-n", "1", "refs/heads/automation-state"],
                    cwd=bare_dir,
                )
                .stdout.strip()
                .split()
            )
            self.assertEqual(len(parents), 1, "automation-state initial commit must be an orphan")

            # Verify ONLY allowlisted files exist on automation-state and ZERO credential files
            tree_files = set(
                _git(
                    ["ls-tree", "-r", "--name-only", "refs/heads/automation-state"], cwd=bare_dir
                ).stdout.splitlines()
            )
            self.assertEqual(
                tree_files,
                {"tiktok_ledger.json", "instagram_ledger.json", "youtube_replies_ledger.json"},
            )
            self.assertTrue(tree_files.isdisjoint(state_sync.FORBIDDEN_CREDENTIAL_FILES))
            self.assertNotIn("random_debug.log", tree_files)
            self.assertNotIn("README.md", tree_files)

            # Verify entire history of automation-state never contained any credential file
            history_files = set(
                line.strip()
                for line in _git(
                    ["log", "--format=", "--name-only", "refs/heads/automation-state"],
                    cwd=bare_dir,
                ).stdout.splitlines()
                if line.strip()
            )
            self.assertTrue(history_files.isdisjoint(state_sync.FORBIDDEN_CREDENTIAL_FILES))

            # Simulate a brand-new CI runner with an empty private/ directory
            clone2 = os.path.join(tmpdir, "run2")
            _git(["clone", bare_dir, clone2], cwd=tmpdir)
            private2 = os.path.join(clone2, "private")

            restored2 = state_sync.restore_state(repo_dir=clone2, private_dir=private2)
            self.assertEqual(
                set(restored2),
                {"tiktok_ledger.json", "instagram_ledger.json", "youtube_replies_ledger.json"},
            )
            with open(os.path.join(private2, "tiktok_ledger.json"), encoding="utf-8") as f:
                self.assertEqual(json.load(f), {"2026-10-01_played_with": {"publish_id": "tt_123"}})
            for cred_name in state_sync.FORBIDDEN_CREDENTIAL_FILES:
                self.assertFalse(os.path.exists(os.path.join(private2, cred_name)))

    def test_concurrent_workflows_push_retry_and_merge_without_overwriting(self):
        """
        Simulates daily_shorts_reels and auto_reply_comments restoring from the same baseline,
        updating both distinct and overlapping ledgers, and saving sequentially/concurrently.
        Both workflows' updates must survive in `automation-state`.
        """
        with tempfile.TemporaryDirectory() as tmpdir:
            bare_dir, seed_clone = _init_bare_and_clone(tmpdir, "seed")
            seed_private = os.path.join(seed_clone, "private")
            os.makedirs(seed_private, exist_ok=True)
            with open(os.path.join(seed_private, "tiktok_ledger.json"), "w", encoding="utf-8") as f:
                json.dump({"2026-10-01_career_flight": {"publish_id": "tt_0"}}, f)
            with open(
                os.path.join(seed_private, "youtube_replies_ledger.json"), "w", encoding="utf-8"
            ) as f:
                json.dump({"c_0": {"status": "replied"}}, f)
            state_sync.save_state(repo_dir=seed_clone, private_dir=seed_private, base_backoff=0)

            # Two parallel workflow runners clone and restore at T=0
            wf_daily = os.path.join(tmpdir, "wf_daily")
            wf_reply = os.path.join(tmpdir, "wf_reply")
            _git(["clone", bare_dir, wf_daily], cwd=tmpdir)
            _git(["clone", bare_dir, wf_reply], cwd=tmpdir)

            priv_daily = os.path.join(wf_daily, "private")
            priv_reply = os.path.join(wf_reply, "private")
            state_sync.restore_state(repo_dir=wf_daily, private_dir=priv_daily)
            state_sync.restore_state(repo_dir=wf_reply, private_dir=priv_reply)

            # wf_reply updates youtube_replies_ledger.json and pushes first
            with open(
                os.path.join(priv_reply, "youtube_replies_ledger.json"), "w", encoding="utf-8"
            ) as f:
                json.dump(
                    {"c_0": {"status": "replied"}, "c_from_reply_wf": {"status": "replied"}}, f
                )
            self.assertTrue(
                state_sync.save_state(
                    repo_dir=wf_reply,
                    private_dir=priv_reply,
                    workflow="auto_reply_comments",
                    base_backoff=0,
                )
            )

            # wf_daily updates tiktok_ledger.json AND adds a different entry to youtube_replies_ledger.json
            with open(os.path.join(priv_daily, "tiktok_ledger.json"), "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "2026-10-01_career_flight": {"publish_id": "tt_0"},
                        "2026-10-02_played_with": {"publish_id": "tt_1"},
                    },
                    f,
                )
            with open(
                os.path.join(priv_daily, "youtube_replies_ledger.json"), "w", encoding="utf-8"
            ) as f:
                json.dump(
                    {"c_0": {"status": "replied"}, "c_from_daily_wf": {"status": "replied"}}, f
                )

            # Simulate a transient push rejection on attempt 1 to exercise the retry loop
            real_run_git = state_sync._run_git
            push_attempts = {"count": 0}

            def flaky_git(args, cwd, check=True):
                if args and args[0] == "push":
                    push_attempts["count"] += 1
                    if push_attempts["count"] == 1:
                        return subprocess.CompletedProcess(
                            ["git", *args], 1, "", "! [rejected] non-fast-forward"
                        )
                return real_run_git(args, cwd=cwd, check=check)

            with patch.object(state_sync, "_run_git", side_effect=flaky_git):
                self.assertTrue(
                    state_sync.save_state(
                        repo_dir=wf_daily,
                        private_dir=priv_daily,
                        workflow="daily_shorts_reels",
                        max_retries=3,
                        base_backoff=0,
                    )
                )

            self.assertEqual(push_attempts["count"], 2)

            # Verify final merged state on remote contains BOTH workflows' updates
            yt_final = json.loads(
                _git(
                    ["show", "refs/heads/automation-state:youtube_replies_ledger.json"],
                    cwd=bare_dir,
                ).stdout
            )
            self.assertIn("c_0", yt_final)
            self.assertIn("c_from_reply_wf", yt_final)
            self.assertIn("c_from_daily_wf", yt_final)

            tt_final = json.loads(
                _git(
                    ["show", "refs/heads/automation-state:tiktok_ledger.json"],
                    cwd=bare_dir,
                ).stdout
            )
            self.assertIn("2026-10-02_played_with", tt_final)

    def test_broll_and_audio_rotation_persists_across_ci_runs(self):
        """
        Verifies consecutive simulated CI runs of broll_manager and audio_manager
        increment usage counts in `automation-state` and rotate through distinct assets.
        """
        with tempfile.TemporaryDirectory() as tmpdir:
            bare_dir, clone_dir = _init_bare_and_clone(tmpdir, "ci_runner")
            broll_dir = os.path.join(tmpdir, "broll")
            audio_dir = os.path.join(tmpdir, "audio")
            os.makedirs(broll_dir, exist_ok=True)
            os.makedirs(audio_dir, exist_ok=True)

            # Create 2 synthetic valid b-roll clips (>100KB) and 2 valid audio tracks (>10KB)
            for name in ("clip_a.mp4", "clip_b.mp4"):
                with open(os.path.join(broll_dir, name), "wb") as f:
                    f.write(b"\x00" * 120_000)
            for name in ("track_a.mp3", "track_b.mp3"):
                with open(os.path.join(audio_dir, name), "wb") as f:
                    f.write(b"\x00" * 20_000)

            selected_clips = []
            selected_tracks = []

            for run_idx in range(2):
                priv_dir = os.path.join(clone_dir, "private")
                if os.path.exists(priv_dir):
                    shutil.rmtree(priv_dir)
                state_sync.restore_state(repo_dir=clone_dir, private_dir=priv_dir)

                with (
                    patch.object(broll_manager, "BROLL_DIR", broll_dir),
                    patch.object(broll_manager, "PRIVATE_DIR", priv_dir),
                    patch.object(
                        broll_manager,
                        "HISTORY_FILE",
                        os.path.join(priv_dir, "broll_history.json"),
                    ),
                    patch.object(audio_manager, "AUDIO_DIR", audio_dir),
                    patch.object(audio_manager, "PRIVATE_DIR", priv_dir),
                    patch.object(
                        audio_manager,
                        "HISTORY_FILE",
                        os.path.join(priv_dir, "audio_history.json"),
                    ),
                ):
                    clip = broll_manager.select_broll_clip(game_id=f"game_{run_idx}")
                    track = audio_manager.select_audio_track(game_id=f"game_{run_idx}")
                    selected_clips.append(os.path.basename(clip))
                    selected_tracks.append(os.path.basename(track))

                self.assertTrue(
                    state_sync.save_state(
                        repo_dir=clone_dir,
                        private_dir=priv_dir,
                        workflow="daily_shorts_reels",
                        base_backoff=0,
                    )
                )

            # Both distinct clips and both distinct tracks must have been selected without repeating
            self.assertEqual(set(selected_clips), {"clip_a.mp4", "clip_b.mp4"})
            self.assertEqual(set(selected_tracks), {"track_a.mp3", "track_b.mp3"})

            broll_hist = json.loads(
                _git(
                    ["show", "refs/heads/automation-state:broll_history.json"], cwd=bare_dir
                ).stdout
            )
            self.assertEqual(broll_hist["clip_a.mp4"]["use_count"], 1)
            self.assertEqual(broll_hist["clip_b.mp4"]["use_count"], 1)

            audio_hist = json.loads(
                _git(
                    ["show", "refs/heads/automation-state:audio_history.json"], cwd=bare_dir
                ).stdout
            )
            self.assertEqual(audio_hist["track_a.mp3"]["count"], 1)
            self.assertEqual(audio_hist["track_b.mp3"]["count"], 1)

    def test_concurrent_broll_history_merge_unions_cycle_used_and_preserves_counts(self):
        """
        Verifies _merge_history_dicts merges `_cycle.used` from concurrent runs in the same
        cycle without losing either run's used clips or concurrent use_count increments.
        """
        remote_obj = {
            "_cycle": {
                "cycle_number": 1,
                "used": ["clip_a.mp4"],
                "last_selected": "clip_a.mp4",
                "last_selected_at": "2026-12-22T10:00:00+00:00",
            },
            "clip_a.mp4": {
                "use_count": 1,
                "last_used": "2026-12-22T10:00:00+00:00",
                "last_game": "played_with",
                "history": [{"date": "2026-12-22T10:00:00+00:00", "game": "played_with"}],
            },
        }
        local_obj = {
            "_cycle": {
                "cycle_number": 1,
                "used": ["clip_b.mp4"],
                "last_selected": "clip_b.mp4",
                "last_selected_at": "2026-12-22T10:01:00+00:00",
            },
            "clip_b.mp4": {
                "use_count": 1,
                "last_used": "2026-12-22T10:01:00+00:00",
                "last_game": "passport_fc",
                "history": [{"date": "2026-12-22T10:01:00+00:00", "game": "passport_fc"}],
            },
        }
        merged = state_sync._merge_history_dicts(remote_obj, local_obj)
        self.assertEqual(merged["_cycle"]["cycle_number"], 1)
        self.assertEqual(merged["_cycle"]["used"], ["clip_a.mp4", "clip_b.mp4"])
        self.assertEqual(merged["_cycle"]["last_selected"], "clip_b.mp4")
        self.assertEqual(merged["clip_a.mp4"]["use_count"], 1)
        self.assertEqual(merged["clip_b.mp4"]["use_count"], 1)

        # Also verify concurrent uses of the same clip do not lose a count increment
        same_remote = {
            "clip_a.mp4": {
                "use_count": 1,
                "last_used": "2026-12-22T10:00:00+00:00",
                "last_game": "played_with",
                "history": [{"date": "2026-12-22T10:00:00+00:00", "game": "played_with"}],
            }
        }
        same_local = {
            "clip_a.mp4": {
                "use_count": 1,
                "last_used": "2026-12-22T10:02:00+00:00",
                "last_game": "player_chain",
                "history": [{"date": "2026-12-22T10:02:00+00:00", "game": "player_chain"}],
            }
        }
        merged_same = state_sync._merge_history_dicts(same_remote, same_local)
        self.assertEqual(merged_same["clip_a.mp4"]["use_count"], 2)
        self.assertEqual(len(merged_same["clip_a.mp4"]["history"]), 2)


class TestTikTokSecretSync(unittest.TestCase):
    def test_unchanged_tiktok_config_skips_secret_update(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            cfg = os.path.join(tmpdir, "tiktok_config.json")
            hash_file = os.path.join(tmpdir, "tiktok.sha256")
            with open(cfg, "w", encoding="utf-8") as f:
                json.dump(
                    {"access_token": "tok_old", "refresh_token": "ref_old"},
                    f,
                )

            state_sync.record_tiktok_hash(hash_file=hash_file, config_path=cfg)
            with patch("subprocess.run") as mock_run:
                updated = state_sync.sync_tiktok_secret(
                    hash_file=hash_file,
                    config_path=cfg,
                    repo="shahakz11/FootyArcade",
                    token="ghp_write_secret_token",
                )
            self.assertFalse(updated)
            mock_run.assert_not_called()

    def test_rotated_tiktok_config_updates_secret_via_stdin_without_leaking_secrets(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            cfg = os.path.join(tmpdir, "tiktok_config.json")
            hash_file = os.path.join(tmpdir, "tiktok.sha256")
            initial = {
                "client_key": "ck_123",
                "client_secret": "SUPER_CLIENT_SECRET_XYZ",
                "access_token": "OLD_ACCESS_TOKEN_111",
                "refresh_token": "OLD_REFRESH_TOKEN_111",
            }
            with open(cfg, "w", encoding="utf-8") as f:
                json.dump(initial, f)

            state_sync.record_tiktok_hash(hash_file=hash_file, config_path=cfg)

            # Simulate refresh_access_token rotating tokens
            rotated = dict(initial)
            rotated["access_token"] = "NEW_ACCESS_TOKEN_999"
            rotated["refresh_token"] = "NEW_REFRESH_TOKEN_999"
            with open(cfg, "w", encoding="utf-8") as f:
                json.dump(rotated, f, indent=2)

            captured_out = io.StringIO()
            captured_err = io.StringIO()
            mock_res = MagicMock(returncode=0, stdout="", stderr="")

            with (
                patch("subprocess.run", return_value=mock_res) as mock_run,
                contextlib.redirect_stdout(captured_out),
                contextlib.redirect_stderr(captured_err),
            ):
                updated = state_sync.sync_tiktok_secret(
                    hash_file=hash_file,
                    config_path=cfg,
                    repo="shahakz11/FootyArcade",
                    token="SECRETS_WRITE_PAT_VALUE",
                )

            self.assertTrue(updated)
            mock_run.assert_called_once()
            cmd = mock_run.call_args[0][0]
            kwargs = mock_run.call_args[1]

            self.assertEqual(
                cmd, ["gh", "secret", "set", "TIKTOK_CONFIG", "--repo", "shahakz11/FootyArcade"]
            )
            # Secret payload passed via stdin, never CLI args
            self.assertEqual(json.loads(kwargs["input"]), rotated)
            self.assertEqual(kwargs["env"]["GH_TOKEN"], "SECRETS_WRITE_PAT_VALUE")
            for arg in cmd:
                self.assertNotIn("NEW_ACCESS_TOKEN_999", arg)
                self.assertNotIn("SUPER_CLIENT_SECRET_XYZ", arg)

            # Verify zero secret values were logged
            combined_logs = captured_out.getvalue() + captured_err.getvalue()
            for secret_val in (
                "SUPER_CLIENT_SECRET_XYZ",
                "OLD_ACCESS_TOKEN_111",
                "NEW_ACCESS_TOKEN_999",
                "NEW_REFRESH_TOKEN_999",
                "SECRETS_WRITE_PAT_VALUE",
            ):
                self.assertNotIn(secret_val, combined_logs)

    def test_missing_secrets_write_token_raises_without_leaking_tokens(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            cfg = os.path.join(tmpdir, "tiktok_config.json")
            hash_file = os.path.join(tmpdir, "tiktok.sha256")
            with open(cfg, "w", encoding="utf-8") as f:
                json.dump({"access_token": "a1_secret_val", "refresh_token": "r1_secret_val"}, f)
            state_sync.record_tiktok_hash(hash_file=hash_file, config_path=cfg)

            with open(cfg, "w", encoding="utf-8") as f:
                json.dump({"access_token": "a2_secret_val", "refresh_token": "r2_secret_val"}, f)

            captured = io.StringIO()
            with (
                patch("subprocess.run") as mock_run,
                contextlib.redirect_stdout(captured),
                self.assertRaises(RuntimeError) as ctx,
            ):
                state_sync.sync_tiktok_secret(hash_file=hash_file, config_path=cfg, token="")

            mock_run.assert_not_called()
            combined = str(ctx.exception) + captured.getvalue()
            self.assertIn("SECRETS_WRITE_TOKEN", str(ctx.exception))
            self.assertNotIn("a2_secret_val", combined)
            self.assertNotIn("r2_secret_val", combined)

            # CLI entrypoint must also fail closed when SECRETS_WRITE_TOKEN is unset
            with (
                patch.dict(os.environ, {"SECRETS_WRITE_TOKEN": ""}, clear=False),
                patch("subprocess.run") as mock_cli_run,
                self.assertRaises(RuntimeError),
            ):
                state_sync.main(
                    [
                        "sync-tiktok-secret",
                        "--hash-file",
                        hash_file,
                        "--config-path",
                        cfg,
                    ]
                )
            mock_cli_run.assert_not_called()


class TestSanitizeFailureLogs(unittest.TestCase):
    def test_sanitize_failure_logs_redacts_secrets_and_excludes_credentials(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            private_dir = os.path.join(tmpdir, "private")
            diag_dir = os.path.join(tmpdir, "diag")
            out_dir = os.path.join(tmpdir, "sanitized")
            os.makedirs(private_dir)
            os.makedirs(diag_dir)

            # Credential files must NEVER be copied to the artifact output directory
            with open(os.path.join(private_dir, "tiktok_config.json"), "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "access_token": "TT_LIVE_ACCESS_SECRET_999",
                        "refresh_token": "TT_LIVE_REFRESH_SECRET_888",
                        "client_secret": "TT_CLIENT_SECRET_777",
                    },
                    f,
                )
            with open(os.path.join(private_dir, "youtube_token.json"), "w", encoding="utf-8") as f:
                json.dump({"token": "YT_OAUTH_SECRET_666"}, f)

            # Log files should be copied with all secrets redacted
            with open(os.path.join(private_dir, "tiktok_uploader.log"), "w", encoding="utf-8") as f:
                f.write(
                    "ERROR Bearer abcdef1234567890 failed with TT_LIVE_ACCESS_SECRET_999 "
                    'and {"refresh_token": "TT_LIVE_REFRESH_SECRET_888"}\n'
                )
            with open(os.path.join(diag_dir, "publisher.log"), "w", encoding="utf-8") as f:
                f.write(
                    "PAT ghp_1234567890abcdef1234567890 and env SECRETS_WRITE_PAT_99999 "
                    "and YT_OAUTH_SECRET_666\n"
                )

            with patch.dict(
                os.environ, {"SECRETS_WRITE_TOKEN": "SECRETS_WRITE_PAT_99999"}, clear=False
            ):
                written = state_sync.sanitize_failure_logs(
                    output_dir=out_dir,
                    private_dir=private_dir,
                    diag_dir=diag_dir,
                )

            out_names = sorted(os.listdir(out_dir))
            self.assertEqual(len(written), 2)
            self.assertEqual(out_names, ["diag_publisher.log", "private_tiktok_uploader.log"])
            self.assertNotIn("tiktok_config.json", out_names)
            self.assertNotIn("youtube_token.json", out_names)

            combined = ""
            for path in written:
                with open(path, encoding="utf-8") as f:
                    combined += f.read()

            self.assertIn("[REDACTED]", combined)
            for secret in (
                "TT_LIVE_ACCESS_SECRET_999",
                "TT_LIVE_REFRESH_SECRET_888",
                "TT_CLIENT_SECRET_777",
                "YT_OAUTH_SECRET_666",
                "SECRETS_WRITE_PAT_99999",
                "ghp_1234567890abcdef1234567890",
                "abcdef1234567890",
            ):
                self.assertNotIn(secret, combined)


class TestGitPushAuth(unittest.TestCase):
    def test_save_state_injects_transient_extraheader_for_https_github_remote(self):
        """
        Verifies that when GITHUB_TOKEN is set and origin points to https://github.com/...,
        save_state passes transient GIT_CONFIG_* env vars for remote Git commands without
        modifying .git/config or passing tokens in CLI arguments.
        """
        token = "ghs_test_secret_token_ABC123"
        expected_b64 = base64.b64encode(f"x-access-token:{token}".encode()).decode("ascii")
        expected_header = f"AUTHORIZATION: basic {expected_b64}"

        with tempfile.TemporaryDirectory() as tmpdir:
            _bare_dir, clone_dir = _init_bare_and_clone(tmpdir, "gh_runner")
            _git(
                ["remote", "set-url", "origin", "https://github.com/shahakz11/FootyArcade.git"],
                cwd=clone_dir,
            )
            config_path = os.path.join(clone_dir, ".git", "config")
            with open(config_path, encoding="utf-8") as f:
                git_config_before = f.read()

            private_dir = os.path.join(clone_dir, "private")
            os.makedirs(private_dir, exist_ok=True)
            with open(os.path.join(private_dir, "tiktok_ledger.json"), "w", encoding="utf-8") as f:
                json.dump({"2026-10-03_played_with": {"publish_id": "tt_999"}}, f)

            real_run_git = state_sync._run_git
            remote_calls: list[tuple[list[str], dict[str, str] | None]] = []
            local_calls: list[tuple[list[str], dict[str, str] | None]] = []

            def intercept_git(args, cwd, check=True, env=None):
                for arg in args:
                    self.assertNotIn(token, arg)
                    self.assertNotIn(expected_b64, arg)
                if args and args[0] in {"ls-remote", "fetch", "push"}:
                    remote_calls.append((list(args), env))
                    return subprocess.CompletedProcess(["git", *args], 0, "", "")
                local_calls.append((list(args), env))
                return real_run_git(args, cwd=cwd, check=check, env=env)

            with (
                patch.dict(os.environ, {"GITHUB_TOKEN": token}, clear=False),
                patch.object(state_sync, "_run_git", side_effect=intercept_git),
            ):
                pushed = state_sync.save_state(
                    repo_dir=clone_dir,
                    private_dir=private_dir,
                    workflow="daily_shorts_reels",
                    base_backoff=0,
                )

            self.assertTrue(pushed)
            self.assertGreaterEqual(len(remote_calls), 2)
            self.assertIn("ls-remote", [args[0] for args, _ in remote_calls])
            self.assertIn("push", [args[0] for args, _ in remote_calls])

            for args, env in remote_calls:
                self.assertIsNotNone(env, f"Expected transient auth env for git {args[0]}")
                assert env is not None
                self.assertEqual(env.get("GIT_CONFIG_COUNT"), "1")
                self.assertEqual(
                    env.get("GIT_CONFIG_KEY_0"), "http.https://github.com/.extraheader"
                )
                self.assertEqual(env.get("GIT_CONFIG_VALUE_0"), expected_header)

            for args, env in local_calls:
                self.assertIsNone(env, f"Local git {args[0]} must not receive push auth env")

            with open(config_path, encoding="utf-8") as f:
                git_config_after = f.read()
            self.assertEqual(git_config_before, git_config_after)
            self.assertNotIn("extraheader", git_config_after)
            self.assertNotIn(token, git_config_after)
            self.assertNotIn(expected_b64, git_config_after)

    def test_build_remote_git_env_skips_empty_token_and_non_github_remotes(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            _bare_dir, clone_dir = _init_bare_and_clone(tmpdir, "local_runner")

            # Local bare remote with GITHUB_TOKEN set -> must skip extraheader injection
            with patch.dict(os.environ, {"GITHUB_TOKEN": "ghs_some_token"}, clear=False):
                self.assertIsNone(state_sync._build_remote_git_env(clone_dir, "origin"))

            # Non-GitHub and spoofed HTTPS hosts -> must skip extraheader injection
            for bad_url in (
                "https://example.com/shahakz11/FootyArcade.git",
                "https://github.com.evil.com/shahakz11/FootyArcade.git",
                "http://github.com/shahakz11/FootyArcade.git",
                "git@github.com:shahakz11/FootyArcade.git",
            ):
                _git(["remote", "set-url", "origin", bad_url], cwd=clone_dir)
                with patch.dict(os.environ, {"GITHUB_TOKEN": "ghs_some_token"}, clear=False):
                    self.assertIsNone(
                        state_sync._build_remote_git_env(clone_dir, "origin"),
                        f"Expected None for non-HTTPS-GitHub remote {bad_url!r}",
                    )

            # Valid HTTPS GitHub remote with empty GITHUB_TOKEN -> must skip extraheader injection
            _git(
                ["remote", "set-url", "origin", "https://github.com/shahakz11/FootyArcade.git"],
                cwd=clone_dir,
            )
            with patch.dict(os.environ, {"GITHUB_TOKEN": ""}, clear=False):
                self.assertIsNone(state_sync._build_remote_git_env(clone_dir, "origin"))

    def test_save_state_redacts_token_and_base64_header_on_push_failure(self):
        token = "ghs_super_secret_push_token_789"
        encoded = base64.b64encode(f"x-access-token:{token}".encode()).decode("ascii")

        with tempfile.TemporaryDirectory() as tmpdir:
            _bare_dir, clone_dir = _init_bare_and_clone(tmpdir, "fail_runner")
            _git(
                ["remote", "set-url", "origin", "https://github.com/shahakz11/FootyArcade.git"],
                cwd=clone_dir,
            )
            private_dir = os.path.join(clone_dir, "private")
            os.makedirs(private_dir, exist_ok=True)
            with open(os.path.join(private_dir, "tiktok_ledger.json"), "w", encoding="utf-8") as f:
                json.dump({"2026-10-04_played_with": {"publish_id": "tt_fail"}}, f)

            real_run_git = state_sync._run_git

            def failing_git(args, cwd, check=True, env=None):
                if args and args[0] == "ls-remote":
                    return subprocess.CompletedProcess(["git", *args], 0, "", "")
                if args and args[0] == "push":
                    return subprocess.CompletedProcess(
                        ["git", *args],
                        1,
                        "",
                        f"fatal: auth failed for token={token} header=basic {encoded}",
                    )
                return real_run_git(args, cwd=cwd, check=check, env=env)

            captured_out = io.StringIO()
            captured_err = io.StringIO()
            with (
                patch.dict(os.environ, {"GITHUB_TOKEN": token}, clear=False),
                patch.object(state_sync, "_run_git", side_effect=failing_git),
                contextlib.redirect_stdout(captured_out),
                contextlib.redirect_stderr(captured_err),
            ):
                with self.assertRaises(RuntimeError) as ctx:
                    state_sync.save_state(
                        repo_dir=clone_dir,
                        private_dir=private_dir,
                        workflow="daily_shorts_reels",
                        max_retries=1,
                        base_backoff=0,
                    )

            err_msg = str(ctx.exception)
            combined = err_msg + captured_out.getvalue() + captured_err.getvalue()
            self.assertIn("[REDACTED]", err_msg)
            self.assertNotIn(token, combined)
            self.assertNotIn(encoded, combined)


class TestWorkflowWiring(unittest.TestCase):
    def test_daily_shorts_workflow_has_state_sync_and_secret_sync(self):
        wf_path = os.path.join(BASE_DIR, ".github", "workflows", "daily_shorts_reels.yml")
        with open(wf_path, encoding="utf-8") as f:
            content = f.read()

        jobs_start = content.index("\njobs:\n")
        top_level = content[:jobs_start]
        self.assertIn("permissions:\n  contents: read", top_level)
        self.assertNotIn("contents: write", top_level)

        self.assertIn("contents: write", content[jobs_start:])
        self.assertIn("persist-credentials: false", content)
        self.assertIn("group: daily-shorts-reels", content)
        self.assertIn("scripts/ci_state_sync.py restore", content)
        self.assertIn("scripts/ci_state_sync.py sync-tiktok-secret", content)
        self.assertIn("SECRETS_WRITE_TOKEN: ${{ secrets.SECRETS_WRITE_TOKEN }}", content)
        self.assertIn("scripts/ci_state_sync.py save --workflow daily_shorts_reels", content)
        self.assertGreaterEqual(content.count("if: always()"), 2)

        # Pre-flight SECRETS_WRITE_TOKEN check and TikTok hash recording via shared composite action
        restore_step = content[
            content.index("- name: Restore API Secrets & Credentials") : content.index(
                "- name: Verify Credentials Health"
            )
        ]
        self.assertIn("uses: ./.github/actions/restore-social-credentials", restore_step)
        self.assertIn("enable-tiktok: 'true'", restore_step)
        self.assertIn("secrets-write-token: ${{ secrets.SECRETS_WRITE_TOKEN }}", restore_step)
        self.assertIn("lang: ${{ steps.resolve-slot.outputs.lang }}", restore_step)
        self.assertIn(
            "allow-es-fallback: ${{ vars.ALLOW_ES_CREDENTIAL_FALLBACK == 'true' && 'true' || 'false' }}",
            restore_step,
        )
        self.assertIn(
            "!(steps.resolve-slot.outputs.lang == 'es' && steps.resolve-slot.outputs.dry_run == 'true')",
            restore_step,
        )
        self.assertIn("youtube-token-json-es: ${{ secrets.YOUTUBE_TOKEN_JSON_ES }}", restore_step)
        self.assertIn("instagram-config-es: ${{ secrets.INSTAGRAM_CONFIG_ES }}", restore_step)
        self.assertIn("tiktok-config-es: ${{ secrets.TIKTOK_CONFIG_ES }}", restore_step)
        self.assertIn(
            "TIKTOK_SECRET_NAME: ${{ steps.restore-credentials.outputs.tiktok-secret-name || 'TIKTOK_CONFIG' }}",
            content,
        )
        self.assertIn('--secret-name "$TIKTOK_SECRET_NAME"', content)

        action_path = os.path.join(
            BASE_DIR, ".github", "actions", "restore-social-credentials", "action.yml"
        )
        with open(action_path, encoding="utf-8") as f:
            action_content = f.read()
        self.assertIn("scripts/ci_state_sync.py record-tiktok-hash", action_content)
        self.assertIn('if [ -z "$SECRETS_WRITE_TOKEN" ]; then', action_content)

        # Independent credential health probes + step summary + sanitized failure log upload
        verify_step = content[
            content.index("- name: Verify Credentials Health") : content.index(
                "- name: Verify B-Roll Library"
            )
        ]
        self.assertIn("GITHUB_STEP_SUMMARY", verify_step)
        self.assertIn("YT_HEALTH", verify_step)
        self.assertIn("IG_HEALTH", verify_step)
        self.assertIn("TT_HEALTH", verify_step)
        self.assertIn("scripts/ci_state_sync.py sanitize-logs", content)
        self.assertIn("actions/upload-artifact@", content)
        self.assertIn("if: failure()", content)
        self.assertIn("retention-days: 7", content)

        # GITHUB_TOKEN must be scoped exclusively to Save Automation State
        self.assertEqual(content.count("GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}"), 1)
        save_step = content[content.index("- name: Save Automation State") :]
        self.assertIn("GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}", save_step)

        # Early Spanish readiness gate after Resolve Publishing Slot and before dependency setup
        resolve_slot_idx = content.index("- name: Resolve Publishing Slot")
        es_readiness_idx = content.index("- name: Check Spanish Publishing Readiness")
        install_py_idx = content.index("- name: Install Python dependencies")
        setup_pw_idx = content.index("- name: Set up Playwright Chromium")
        setup_node_idx = content.index("- name: Set up Node.js for Remotion Video Engine")
        install_ve_idx = content.index("- name: Install Video Engine Dependencies")
        self.assertLess(resolve_slot_idx, es_readiness_idx)
        self.assertLess(es_readiness_idx, install_py_idx)
        self.assertLess(install_py_idx, setup_pw_idx)
        self.assertLess(setup_pw_idx, setup_node_idx)
        self.assertLess(setup_node_idx, install_ve_idx)
        self.assertIn("steps.es-readiness.outputs.skip != 'true'", content)
        self.assertIn(
            "!(steps.resolve-slot.outputs.lang == 'es' && steps.resolve-slot.outputs.dry_run == 'true')",
            verify_step,
        )

        # Slot deduplication guard after Restore Automation State and slot recording after publisher
        restore_state_idx = content.index("- name: Restore Automation State")
        slot_guard_idx = content.index("- name: Check Publishing Slot Ledger")
        restore_creds_idx = content.index("- name: Restore API Secrets & Credentials")
        publisher_idx = content.index("- name: Run Shorts & Reels Publisher")
        record_slot_idx = content.index("- name: Record Completed Publishing Slot")
        save_state_idx = content.index("- name: Save Automation State")
        self.assertLess(es_readiness_idx, restore_state_idx)
        self.assertLess(restore_state_idx, slot_guard_idx)
        self.assertLess(slot_guard_idx, restore_creds_idx)
        self.assertLess(publisher_idx, record_slot_idx)
        self.assertLess(record_slot_idx, save_state_idx)
        self.assertIn("scripts/ci_state_sync.py check-slot", content)
        self.assertIn("scripts/ci_state_sync.py record-slot", content)
        self.assertIn("steps.slot-guard.outputs.skip != 'true'", content)
        record_slot_step = content[record_slot_idx:save_state_idx]
        self.assertIn("steps.es-readiness.outputs.skip != 'true'", record_slot_step)

    def test_auto_reply_workflow_has_state_sync(self):
        wf_path = os.path.join(BASE_DIR, ".github", "workflows", "auto_reply_comments.yml")
        with open(wf_path, encoding="utf-8") as f:
            content = f.read()

        jobs_start = content.index("\njobs:\n")
        top_level = content[:jobs_start]
        self.assertIn("permissions:\n  contents: read", top_level)
        self.assertNotIn("contents: write", top_level)

        self.assertIn("contents: write", content[jobs_start:])
        self.assertIn("persist-credentials: false", content)
        self.assertIn("group: social-auto-replies", content)
        self.assertIn("scripts/ci_state_sync.py restore", content)
        self.assertIn("scripts/ci_state_sync.py save --workflow auto_reply_comments", content)
        self.assertIn("if: always()", content)

        # Restore API Secrets & Credentials must fail closed when selected platform secrets are missing
        restore_step = content[
            content.index("- name: Restore API Secrets & Credentials") : content.index(
                "- name: Run Auto-Reply Engine"
            )
        ]
        self.assertIn("uses: ./.github/actions/restore-social-credentials", restore_step)
        self.assertIn("platform: ${{ github.event.inputs.platform || 'all' }}", restore_step)
        self.assertIn("youtube-token-json: ${{ secrets.YOUTUBE_TOKEN_JSON }}", restore_step)
        self.assertIn("instagram-config: ${{ secrets.INSTAGRAM_CONFIG }}", restore_step)

        action_path = os.path.join(
            BASE_DIR, ".github", "actions", "restore-social-credentials", "action.yml"
        )
        with open(action_path, encoding="utf-8") as f:
            action_content = f.read()
        self.assertIn("INPUT_PLATFORM", action_content)
        self.assertIn("YOUTUBE_TOKEN_JSON", action_content)
        self.assertIn("INSTAGRAM_CONFIG", action_content)
        self.assertIn("exit 1", action_content)

        # GITHUB_TOKEN must be scoped exclusively to Save Automation State
        self.assertEqual(content.count("GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}"), 1)
        save_step = content[content.index("- name: Save Automation State") :]
        self.assertIn("GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}", save_step)


class TestRestoreSocialCredentialsRouting(unittest.TestCase):
    """Executes restore-social-credentials composite action script for EN/ES credential routing."""

    @staticmethod
    def _extract_action_script() -> str:
        action_path = os.path.join(
            BASE_DIR, ".github", "actions", "restore-social-credentials", "action.yml"
        )
        with open(action_path, encoding="utf-8") as f:
            lines = f.read().splitlines()
        start_idx = None
        run_indent = None
        for idx, line in enumerate(lines):
            stripped = line.lstrip(" ")
            if stripped == "run: |":
                start_idx = idx + 1
                run_indent = len(line) - len(stripped)
                break
        if start_idx is None or run_indent is None:
            raise AssertionError("Could not locate `run: |` block in restore-social-credentials")

        script_lines: list[str] = []
        block_indent: int | None = None
        for line in lines[start_idx:]:
            if not line.strip():
                script_lines.append("")
                continue
            indent = len(line) - len(line.lstrip(" "))
            if indent <= run_indent:
                break
            if block_indent is None:
                block_indent = indent
            script_lines.append(line[block_indent:])
        return "\n".join(script_lines) + "\n"

    def _run_restore(
        self, extra_env: dict[str, str]
    ) -> tuple[subprocess.CompletedProcess[str], dict[str, str], dict[str, str], str]:
        script = self._extract_action_script()
        with tempfile.TemporaryDirectory() as tmpdir:
            scripts_link = os.path.join(tmpdir, "scripts")
            os.symlink(os.path.join(BASE_DIR, "scripts"), scripts_link)
            gh_out = os.path.join(tmpdir, "github_output.txt")
            gh_summary = os.path.join(tmpdir, "github_step_summary.md")
            runner_temp = os.path.join(tmpdir, "runner_temp")
            os.makedirs(runner_temp, exist_ok=True)
            env = {
                "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
                "RUNNER_TEMP": runner_temp,
                "GITHUB_OUTPUT": gh_out,
                "GITHUB_STEP_SUMMARY": gh_summary,
                "INPUT_PLATFORM": "all",
                "INPUT_LANG": "en",
                "ALLOW_ES_FALLBACK": "false",
                "ENABLE_TIKTOK": "true",
                "YOUTUBE_TOKEN_JSON": '{"account":"en_yt"}',
                "YOUTUBE_TOKEN_BASE64": "",
                "YOUTUBE_TOKEN_JSON_ES": "",
                "YOUTUBE_TOKEN_BASE64_ES": "",
                "INSTAGRAM_CONFIG": '{"account":"en_ig"}',
                "INSTAGRAM_CONFIG_ES": "",
                "TIKTOK_CONFIG": '{"access_token":"en_tt","refresh_token":"en_ref"}',
                "TIKTOK_CONFIG_ES": "",
                "TIKTOK_BUSINESS_CONFIG": "",
                "REQUIRE_TIKTOK_BUSINESS": "false",
                "SECRETS_WRITE_TOKEN": "ghp_test_write_token",
                **extra_env,
            }
            proc = subprocess.run(
                ["bash", "-c", script],
                cwd=tmpdir,
                env=env,
                capture_output=True,
                text=True,
            )
            outputs: dict[str, str] = {}
            if os.path.isfile(gh_out):
                with open(gh_out, encoding="utf-8") as f:
                    for line in f.read().splitlines():
                        if "=" in line:
                            k, v = line.split("=", 1)
                            outputs[k] = v
            summary = ""
            if os.path.isfile(gh_summary):
                with open(gh_summary, encoding="utf-8") as f:
                    summary = f.read()
            files: dict[str, str] = {}
            priv_dir = os.path.join(tmpdir, "private")
            if os.path.isdir(priv_dir):
                for name in os.listdir(priv_dir):
                    full = os.path.join(priv_dir, name)
                    if os.path.isfile(full):
                        with open(full, encoding="utf-8") as f:
                            files[name] = f.read()
            return proc, outputs, files, summary

    def test_action_allow_es_fallback_defaults_to_false(self):
        action_path = os.path.join(
            BASE_DIR, ".github", "actions", "restore-social-credentials", "action.yml"
        )
        with open(action_path, encoding="utf-8") as f:
            content = f.read()
        fallback_block = content[
            content.index("allow-es-fallback:") : content.index("enable-tiktok:")
        ]
        self.assertIn("default: 'false'", fallback_block)

    def test_en_uses_primary_secrets_and_tiktok_config_secret_name(self):
        proc, outputs, files, summary = self._run_restore({"INPUT_LANG": "en"})
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(files["youtube_token.json"], '{"account":"en_yt"}')
        self.assertEqual(files["instagram_config.json"], '{"account":"en_ig"}')
        self.assertEqual(
            files["tiktok_config.json"], '{"access_token":"en_tt","refresh_token":"en_ref"}'
        )
        self.assertEqual(outputs.get("tiktok-secret-name"), "TIKTOK_CONFIG")
        self.assertNotIn("Spanish Credential Fallback", summary)

    def test_es_uses_es_secrets_when_configured_and_scopes_tiktok_secret_name(self):
        proc, outputs, files, summary = self._run_restore(
            {
                "INPUT_LANG": "es",
                "YOUTUBE_TOKEN_JSON_ES": '{"account":"es_yt"}',
                "INSTAGRAM_CONFIG_ES": '{"account":"es_ig"}',
                "TIKTOK_CONFIG_ES": '{"access_token":"es_tt","refresh_token":"es_ref"}',
            }
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(files["youtube_token.json"], '{"account":"es_yt"}')
        self.assertEqual(files["instagram_config.json"], '{"account":"es_ig"}')
        self.assertEqual(
            files["tiktok_config.json"], '{"access_token":"es_tt","refresh_token":"es_ref"}'
        )
        self.assertEqual(outputs.get("tiktok-secret-name"), "TIKTOK_CONFIG_ES")
        self.assertNotIn("Spanish Credential Fallback", summary)
        self.assertNotIn("Spanish YouTube Credential Fallback", proc.stdout)

    def test_es_falls_back_to_primary_secrets_when_allowed_and_emits_warnings(self):
        proc, outputs, files, summary = self._run_restore(
            {
                "INPUT_LANG": "es",
                "ALLOW_ES_FALLBACK": "true",
            }
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(files["youtube_token.json"], '{"account":"en_yt"}')
        self.assertEqual(files["instagram_config.json"], '{"account":"en_ig"}')
        self.assertEqual(
            files["tiktok_config.json"], '{"access_token":"en_tt","refresh_token":"en_ref"}'
        )
        self.assertEqual(outputs.get("tiktok-secret-name"), "TIKTOK_CONFIG")
        self.assertIn("::warning title=Spanish YouTube Credential Fallback::", proc.stdout)
        self.assertIn("::warning title=Spanish Instagram Credential Fallback::", proc.stdout)
        self.assertIn("::warning title=Spanish TikTok Credential Fallback::", proc.stdout)
        self.assertIn("Spanish Credential Fallback Active", summary)
        self.assertIn("YOUTUBE_TOKEN_JSON_ES", summary)
        self.assertIn("INSTAGRAM_CONFIG_ES", summary)
        self.assertIn("TIKTOK_CONFIG_ES", summary)

    def test_es_fails_closed_by_default_when_es_secrets_missing(self):
        proc, _outputs, _files, _summary = self._run_restore(
            {
                "INPUT_LANG": "es",
            }
        )
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn("YOUTUBE_TOKEN_JSON_ES", proc.stderr)

    def test_es_fails_closed_naming_instagram_secret_when_only_youtube_es_present(self):
        proc, _outputs, _files, _summary = self._run_restore(
            {
                "INPUT_LANG": "es",
                "YOUTUBE_TOKEN_JSON_ES": '{"account":"es_yt"}',
            }
        )
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn("INSTAGRAM_CONFIG_ES", proc.stderr)


class TestSpanishPublishingReadinessGate(unittest.TestCase):
    """Executes the early Spanish readiness check step in daily_shorts_reels.yml directly."""

    @staticmethod
    def _extract_readiness_script() -> str:
        wf_path = os.path.join(BASE_DIR, ".github", "workflows", "daily_shorts_reels.yml")
        with open(wf_path, encoding="utf-8") as f:
            lines = f.read().splitlines()
        step_idx = None
        for idx, line in enumerate(lines):
            if line.strip() == "- name: Check Spanish Publishing Readiness":
                step_idx = idx
                break
        if step_idx is None:
            raise AssertionError("Could not locate Check Spanish Publishing Readiness step")

        start_idx = None
        run_indent = None
        for idx in range(step_idx + 1, len(lines)):
            line = lines[idx]
            stripped = line.lstrip(" ")
            if stripped == "run: |":
                start_idx = idx + 1
                run_indent = len(line) - len(stripped)
                break
        if start_idx is None or run_indent is None:
            raise AssertionError("Could not locate `run: |` block in readiness step")

        script_lines: list[str] = []
        block_indent: int | None = None
        for line in lines[start_idx:]:
            if not line.strip():
                script_lines.append("")
                continue
            indent = len(line) - len(line.lstrip(" "))
            if indent <= run_indent:
                break
            if block_indent is None:
                block_indent = indent
            script_lines.append(line[block_indent:])
        return "\n".join(script_lines) + "\n"

    def _run_readiness(
        self, extra_env: dict[str, str]
    ) -> tuple[subprocess.CompletedProcess[str], dict[str, str], str]:
        script = self._extract_readiness_script()
        with tempfile.TemporaryDirectory() as tmpdir:
            gh_out = os.path.join(tmpdir, "github_output.txt")
            gh_summary = os.path.join(tmpdir, "github_step_summary.md")
            env = {
                "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
                "GITHUB_OUTPUT": gh_out,
                "GITHUB_STEP_SUMMARY": gh_summary,
                "EVENT_NAME": "schedule",
                "INPUT_MODE": "short",
                "INPUT_LANG": "es",
                "INPUT_DRY_RUN": "false",
                "ALLOW_ES_FALLBACK": "false",
                "YOUTUBE_TOKEN_JSON_ES": "",
                "YOUTUBE_TOKEN_BASE64_ES": "",
                "INSTAGRAM_CONFIG_ES": "",
                "TIKTOK_CONFIG_ES": "",
                **extra_env,
            }
            proc = subprocess.run(
                ["bash", "-c", script],
                cwd=tmpdir,
                env=env,
                capture_output=True,
                text=True,
            )
            outputs: dict[str, str] = {}
            if os.path.isfile(gh_out):
                with open(gh_out, encoding="utf-8") as f:
                    for line in f.read().splitlines():
                        if "=" in line:
                            k, v = line.split("=", 1)
                            outputs[k] = v
            summary = ""
            if os.path.isfile(gh_summary):
                with open(gh_summary, encoding="utf-8") as f:
                    summary = f.read()
            return proc, outputs, summary

    def test_schedule_es_missing_secrets_skips_cleanly_with_warning_and_checklist(self):
        proc, outputs, summary = self._run_readiness({})
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(outputs.get("skip"), "true")
        self.assertIn("::warning title=Spanish Publishing Skipped::", proc.stdout)
        self.assertIn("YOUTUBE_TOKEN_JSON_ES/YOUTUBE_TOKEN_BASE64_ES", proc.stdout)
        self.assertIn("INSTAGRAM_CONFIG_ES", proc.stdout)
        self.assertIn("Secret Provisioning Checklist", summary)
        self.assertIn("- [ ] `YOUTUBE_TOKEN_JSON_ES`", summary)
        self.assertIn("- [ ] `INSTAGRAM_CONFIG_ES`", summary)
        self.assertIn("- [ ] `TIKTOK_CONFIG_ES`", summary)

    def test_workflow_dispatch_es_live_missing_secrets_fails_fast_with_error(self):
        proc, outputs, summary = self._run_readiness(
            {
                "EVENT_NAME": "workflow_dispatch",
                "INPUT_DRY_RUN": "false",
            }
        )
        self.assertNotEqual(proc.returncode, 0)
        self.assertNotIn("skip", outputs)
        self.assertIn("::error title=Missing Spanish Publishing Secrets::", proc.stdout)
        self.assertIn("YOUTUBE_TOKEN_JSON_ES/YOUTUBE_TOKEN_BASE64_ES", proc.stdout)
        self.assertIn("INSTAGRAM_CONFIG_ES", proc.stdout)
        self.assertIn("Spanish Publishing Readiness Check (Failed)", summary)

    def test_workflow_dispatch_es_dry_run_bypasses_secret_check(self):
        proc, outputs, _summary = self._run_readiness(
            {
                "EVENT_NAME": "workflow_dispatch",
                "INPUT_DRY_RUN": "true",
            }
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(outputs.get("skip"), "false")

    def test_schedule_es_explicit_fallback_proceeds_without_skip(self):
        proc, outputs, _summary = self._run_readiness(
            {
                "ALLOW_ES_FALLBACK": "true",
            }
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(outputs.get("skip"), "false")

    def test_schedule_es_with_required_secrets_passes_without_leaking_values(self):
        yt_secret = "SUPER_SECRET_YT_ES_TOKEN_VALUE"
        ig_secret = "SUPER_SECRET_IG_ES_CONFIG_VALUE"
        proc, outputs, summary = self._run_readiness(
            {
                "YOUTUBE_TOKEN_BASE64_ES": yt_secret,
                "INSTAGRAM_CONFIG_ES": ig_secret,
            }
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(outputs.get("skip"), "false")
        combined = proc.stdout + proc.stderr + summary
        self.assertNotIn(yt_secret, combined)
        self.assertNotIn(ig_secret, combined)

    def test_schedule_en_never_skips_when_es_secrets_unset(self):
        proc, outputs, _summary = self._run_readiness(
            {
                "INPUT_LANG": "en",
            }
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(outputs.get("skip"), "false")


class TestShortsSlotLedgerDeduplication(unittest.TestCase):
    """Verifies shorts_slot_ledger.json allowlist, deterministic merge, skip guard, and force bypass."""

    def test_slot_ledger_allowlisted_and_persisted_across_ci_runs(self):
        self.assertIn("shorts_slot_ledger.json", state_sync.ALLOWED_STATE_FILES)
        with tempfile.TemporaryDirectory() as tmpdir:
            bare_dir, clone1 = _init_bare_and_clone(tmpdir, "slot_run1")
            priv1 = os.path.join(clone1, "private")
            os.makedirs(priv1, exist_ok=True)
            gh_out1 = os.path.join(tmpdir, "out1.txt")
            summary1 = os.path.join(tmpdir, "summary1.md")

            # First run: slot not yet completed -> skip=false
            res1 = state_sync.check_slot_ledger(
                mode="career_flight",
                lang="en",
                utc_date="2026-12-25",
                force=False,
                private_dir=priv1,
                github_output=gh_out1,
                step_summary=summary1,
            )
            self.assertFalse(res1["skip"])
            self.assertEqual(res1["utc_date"], "2026-12-25")
            with open(gh_out1, encoding="utf-8") as f:
                self.assertIn("skip=false", f.read())

            # Record completion and persist to automation-state branch
            entry = state_sync.record_slot_completion(
                mode="career_flight",
                lang="en",
                utc_date="2026-12-25",
                run_id="987654",
                event_name="workflow_dispatch",
                private_dir=priv1,
            )
            self.assertEqual(entry["status"], "completed")
            self.assertTrue(
                state_sync.save_state(
                    repo_dir=clone1,
                    private_dir=priv1,
                    workflow="daily_shorts_reels",
                    base_backoff=0,
                )
            )

            # Second fresh CI run restores shorts_slot_ledger.json and skips duplicate slot
            clone2 = os.path.join(tmpdir, "slot_run2")
            _git(["clone", bare_dir, clone2], cwd=tmpdir)
            priv2 = os.path.join(clone2, "private")
            restored = state_sync.restore_state(repo_dir=clone2, private_dir=priv2)
            self.assertIn("shorts_slot_ledger.json", restored)

            gh_out2 = os.path.join(tmpdir, "out2.txt")
            summary2 = os.path.join(tmpdir, "summary2.md")
            res2 = state_sync.check_slot_ledger(
                mode="career_flight",
                lang="en",
                utc_date="2026-12-25",
                force=False,
                private_dir=priv2,
                github_output=gh_out2,
                step_summary=summary2,
            )
            self.assertTrue(res2["skip"])
            with open(gh_out2, encoding="utf-8") as f:
                self.assertIn("skip=true", f.read())
            with open(summary2, encoding="utf-8") as f:
                summary_text = f.read()
            self.assertIn("Publishing Slot Deduplication", summary_text)
            self.assertIn("(2026-12-25, career_flight, en)", summary_text)
            self.assertIn("force: true", summary_text)

            # Different language on same day & mode does NOT skip
            res_es = state_sync.check_slot_ledger(
                mode="career_flight",
                lang="es",
                utc_date="2026-12-25",
                force=False,
                private_dir=priv2,
            )
            self.assertFalse(res_es["skip"])

            # force=true explicitly bypasses the slot ledger check
            gh_out_force = os.path.join(tmpdir, "out_force.txt")
            res_force = state_sync.check_slot_ledger(
                mode="career_flight",
                lang="en",
                utc_date="2026-12-25",
                force="true",
                private_dir=priv2,
                github_output=gh_out_force,
            )
            self.assertFalse(res_force["skip"])
            self.assertTrue(res_force["already_completed"])
            with open(gh_out_force, encoding="utf-8") as f:
                self.assertIn("skip=false", f.read())

            # dry_run=true also bypasses skip without blocking preview renders
            res_dry = state_sync.check_slot_ledger(
                mode="career_flight",
                lang="en",
                utc_date="2026-12-25",
                force="false",
                dry_run="true",
                private_dir=priv2,
            )
            self.assertFalse(res_dry["skip"])

    def test_concurrent_slot_ledger_merge_is_deterministic_and_preserves_both_slots(self):
        remote_obj = {
            "2026-12-25|career_flight|en": {
                "utc_date": "2026-12-25",
                "mode": "career_flight",
                "lang": "en",
                "status": "completed",
                "completed_at": "2026-12-25T07:05:00Z",
                "run_id": "1001",
            },
            "2026-12-25|played_with|en": {
                "utc_date": "2026-12-25",
                "mode": "played_with",
                "lang": "en",
                "status": "completed",
                "completed_at": "2026-12-25T14:04:00Z",
                "run_id": "1002",
            },
        }
        local_obj = {
            "2026-12-25|career_flight|en": {
                "utc_date": "2026-12-25",
                "mode": "career_flight",
                "lang": "en",
                "status": "completed",
                "completed_at": "2026-12-25T07:08:00Z",
                "run_id": "1003",
            },
            "2026-12-25|played_with|es": {
                "utc_date": "2026-12-25",
                "mode": "played_with",
                "lang": "es",
                "status": "completed",
                "completed_at": "2026-12-25T18:35:00Z",
                "run_id": "1004",
            },
        }
        remote_bytes = json.dumps(remote_obj).encode("utf-8")
        local_bytes = json.dumps(local_obj).encode("utf-8")

        merged_rl = state_sync._merge_json_state(
            "shorts_slot_ledger.json", remote_bytes, local_bytes
        )
        merged_lr = state_sync._merge_json_state(
            "shorts_slot_ledger.json", local_bytes, remote_bytes
        )
        # Merge must be commutative and byte-for-byte deterministic
        self.assertEqual(merged_rl, merged_lr)

        parsed = json.loads(merged_rl.decode("utf-8"))
        self.assertEqual(
            list(parsed.keys()),
            [
                "2026-12-25|career_flight|en",
                "2026-12-25|played_with|en",
                "2026-12-25|played_with|es",
            ],
        )
        self.assertEqual(
            parsed["2026-12-25|career_flight|en"]["completed_at"], "2026-12-25T07:08:00Z"
        )
        self.assertEqual(parsed["2026-12-25|played_with|en"]["run_id"], "1002")
        self.assertEqual(parsed["2026-12-25|played_with|es"]["run_id"], "1004")

    def test_cli_check_slot_and_record_slot_roundtrip(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            priv_dir = os.path.join(tmpdir, "private")
            gh_out = os.path.join(tmpdir, "gh_out.txt")
            summary = os.path.join(tmpdir, "summary.md")

            rc = state_sync.main(
                [
                    "record-slot",
                    "--mode",
                    "linem_up",
                    "--lang",
                    "es",
                    "--utc-date",
                    "2026-12-25",
                    "--run-id",
                    "555",
                    "--event-name",
                    "workflow_dispatch",
                    "--private-dir",
                    priv_dir,
                ]
            )
            self.assertEqual(rc, 0)

            rc2 = state_sync.main(
                [
                    "check-slot",
                    "--mode",
                    "linem_up",
                    "--lang",
                    "es",
                    "--utc-date",
                    "2026-12-25",
                    "--force",
                    "false",
                    "--private-dir",
                    priv_dir,
                    "--github-output",
                    gh_out,
                    "--step-summary",
                    summary,
                ]
            )
            self.assertEqual(rc2, 0)
            with open(gh_out, encoding="utf-8") as f:
                self.assertIn("skip=true", f.read())
            with open(summary, encoding="utf-8") as f:
                self.assertIn("2026-12-25, linem_up, es", f.read())


if __name__ == "__main__":
    unittest.main()
