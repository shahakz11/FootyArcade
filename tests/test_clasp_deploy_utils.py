import io
import json
import os
import subprocess
import tempfile
import unittest
import urllib.error
from contextlib import redirect_stdout
from unittest import mock

import scripts.clasp_deploy_utils as clasp_deploy_utils
import scripts.deploy_gas as deploy_gas
import scripts.deploy_gas_outreach as deploy_gas_outreach


class _FakeResponse:
    def __init__(self, status: int, body: str):
        self.status = status
        self._body = body.encode("utf-8")

    def read(self) -> bytes:
        return self._body

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False


def _init_combined_repo(tmpdir: str) -> tuple[str, str, str, str]:
    """Create a git repo with initial commit, backend change, outreach change, and frontend change."""

    def git(*args: str) -> str:
        return subprocess.check_output(["git", *args], cwd=tmpdir, text=True).strip()

    git("init")
    git("config", "user.email", "test@example.com")
    git("config", "user.name", "Test")

    for rel_dir in ("gas", "gas_outreach", "scripts"):
        os.makedirs(os.path.join(tmpdir, rel_dir), exist_ok=True)

    for rel, body in (
        ("index.html", "v1"),
        ("google-apps-script.js", "v1"),
        ("gas/Code.js", "v1"),
        ("gas_outreach/Code.js", "v1"),
        (".clasp.json", '{"scriptId":"1"}'),
        ("scripts/deploy_gas.py", "v1"),
        ("scripts/deploy_gas_outreach.py", "v1"),
    ):
        with open(os.path.join(tmpdir, rel), "w", encoding="utf-8") as fh:
            fh.write(body)
    git("add", ".")
    git("commit", "-m", "initial")
    sha_initial = git("rev-parse", "HEAD")

    with open(os.path.join(tmpdir, "google-apps-script.js"), "w", encoding="utf-8") as fh:
        fh.write("v2")
    git("add", "google-apps-script.js")
    git("commit", "-m", "backend change")
    sha_backend = git("rev-parse", "HEAD")

    with open(os.path.join(tmpdir, "gas_outreach/Code.js"), "w", encoding="utf-8") as fh:
        fh.write("v2")
    git("add", "gas_outreach/Code.js")
    git("commit", "-m", "outreach change")
    sha_outreach = git("rev-parse", "HEAD")

    with open(os.path.join(tmpdir, "index.html"), "w", encoding="utf-8") as fh:
        fh.write("v2")
    git("add", "index.html")
    git("commit", "-m", "frontend only")
    sha_frontend = git("rev-parse", "HEAD")

    return sha_initial, sha_backend, sha_outreach, sha_frontend


class TestClaspDeployUtils(unittest.TestCase):
    def test_shared_constants_are_single_source_of_truth(self):
        for module in (deploy_gas, deploy_gas_outreach):
            self.assertEqual(module.CLASP_VERSION, clasp_deploy_utils.CLASP_VERSION)
            self.assertEqual(module.ZERO_SHA, clasp_deploy_utils.ZERO_SHA)
            self.assertEqual(
                module.DEFAULT_DEPLOY_WORKFLOW, clasp_deploy_utils.DEFAULT_DEPLOY_WORKFLOW
            )

    def test_is_commit_reachable_checks_empty_zero_valid_and_missing_shas(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            sha_initial, _, _, _ = _init_combined_repo(tmpdir)
            self.assertFalse(clasp_deploy_utils.is_commit_reachable("", repo_dir=tmpdir))
            self.assertFalse(
                clasp_deploy_utils.is_commit_reachable(clasp_deploy_utils.ZERO_SHA, repo_dir=tmpdir)
            )
            self.assertTrue(clasp_deploy_utils.is_commit_reachable(sha_initial, repo_dir=tmpdir))
            self.assertFalse(
                clasp_deploy_utils.is_commit_reachable(
                    "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef", repo_dir=tmpdir
                )
            )

    def test_fetch_last_successful_deploy_sha_parses_runs_and_headers(self):
        self.assertIsNone(clasp_deploy_utils.fetch_last_successful_deploy_sha(repo=""))

        captured: dict[str, object] = {}

        def fake_urlopen(req, timeout=15):
            captured["url"] = req.full_url
            captured["headers"] = dict(req.header_items())
            captured["timeout"] = timeout
            payload = {
                "workflow_runs": [
                    {"id": 999, "conclusion": "success", "head_sha": "aaa111"},
                    {"id": 998, "conclusion": "failure", "head_sha": "bbb222"},
                    {"id": 997, "conclusion": "success", "head_sha": clasp_deploy_utils.ZERO_SHA},
                    {"id": 996, "conclusion": "success", "head_sha": "ccc333"},
                ]
            }
            return _FakeResponse(200, json.dumps(payload))

        with mock.patch(
            "scripts.clasp_deploy_utils.urllib.request.urlopen", side_effect=fake_urlopen
        ):
            sha = clasp_deploy_utils.fetch_last_successful_deploy_sha(
                repo="shahakz11/FootyArcade",
                token="ghs_token",
                branch="main",
                current_run_id="999",
                user_agent="CustomAgent/2.0",
            )

        self.assertEqual(sha, "ccc333")
        self.assertIn(
            "/repos/shahakz11/FootyArcade/actions/workflows/deploy.yml/runs?", captured["url"]
        )
        self.assertEqual(captured["headers"]["User-agent"], "CustomAgent/2.0")
        self.assertEqual(captured["headers"]["Authorization"], "Bearer ghs_token")

    def test_fetch_last_successful_deploy_sha_handles_non_200_and_errors(self):
        buf = io.StringIO()
        with (
            mock.patch(
                "scripts.clasp_deploy_utils.urllib.request.urlopen",
                return_value=_FakeResponse(502, "bad gateway"),
            ),
            redirect_stdout(buf),
        ):
            self.assertIsNone(
                clasp_deploy_utils.fetch_last_successful_deploy_sha(repo="shahakz11/FootyArcade")
            )
        self.assertIn("HTTP 502", buf.getvalue())

        buf_err = io.StringIO()
        with (
            mock.patch(
                "scripts.clasp_deploy_utils.urllib.request.urlopen",
                side_effect=urllib.error.URLError("connection reset"),
            ),
            redirect_stdout(buf_err),
        ):
            self.assertIsNone(
                clasp_deploy_utils.fetch_last_successful_deploy_sha(repo="shahakz11/FootyArcade")
            )
        self.assertIn("connection reset", buf_err.getvalue())

    def test_deploy_wrappers_send_distinct_user_agent_headers(self):
        seen_agents: list[str] = []

        def fake_urlopen(req, timeout=15):
            seen_agents.append(dict(req.header_items()).get("User-agent", ""))
            return _FakeResponse(200, json.dumps({"workflow_runs": []}))

        with mock.patch(
            "scripts.clasp_deploy_utils.urllib.request.urlopen", side_effect=fake_urlopen
        ):
            deploy_gas.fetch_last_successful_deploy_sha(repo="shahakz11/FootyArcade")
            deploy_gas_outreach.fetch_last_successful_deploy_sha(repo="shahakz11/FootyArcade")

        self.assertEqual(
            seen_agents,
            ["PlaymakerDeployDetector/1.0", "PlaymakerOutreachDeployDetector/1.0"],
        )

    def test_shallow_clone_root_fallback_for_both_deployers(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            origin_dir = os.path.join(tmpdir, "origin")
            shallow_dir = os.path.join(tmpdir, "shallow")
            os.makedirs(origin_dir)
            sha_initial, sha_backend, sha_outreach, sha_frontend = _init_combined_repo(origin_dir)

            subprocess.check_call(
                ["git", "clone", "--depth", "1", f"file://{origin_dir}", shallow_dir],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )

            self.assertFalse(
                clasp_deploy_utils.is_commit_reachable(sha_initial, repo_dir=shallow_dir)
            )
            self.assertFalse(
                clasp_deploy_utils.is_commit_reachable(sha_outreach, repo_dir=shallow_dir)
            )

            api_payload = json.dumps(
                {"workflow_runs": [{"id": 401, "conclusion": "success", "head_sha": sha_initial}]}
            )

            buf_gas = io.StringIO()
            with (
                mock.patch(
                    "scripts.deploy_gas.urllib.request.urlopen",
                    return_value=_FakeResponse(200, api_payload),
                ),
                redirect_stdout(buf_gas),
            ):
                should_gas, changed_gas, source_gas = deploy_gas.detect_gas_changes(
                    event_name="push",
                    current_sha=sha_frontend,
                    before_sha=sha_backend,
                    repo="shahakz11/FootyArcade",
                    token="ghs_test",
                    repo_dir=shallow_dir,
                )
            self.assertTrue(should_gas)
            self.assertEqual(source_gas, "diff_tree_root_fallback")
            self.assertIn("google-apps-script.js", changed_gas)

            buf_outreach = io.StringIO()
            with (
                mock.patch(
                    "scripts.deploy_gas_outreach.urllib.request.urlopen",
                    return_value=_FakeResponse(200, api_payload),
                ),
                redirect_stdout(buf_outreach),
            ):
                should_outreach, changed_outreach, source_outreach = (
                    deploy_gas_outreach.detect_outreach_changes(
                        event_name="push",
                        current_sha=sha_frontend,
                        before_sha=sha_outreach,
                        repo="shahakz11/FootyArcade",
                        token="ghs_test",
                        repo_dir=shallow_dir,
                    )
                )
            self.assertTrue(should_outreach)
            self.assertEqual(source_outreach, "diff_tree_root_fallback")
            self.assertIn("gas_outreach/Code.js", changed_outreach)
            self.assertIn("scripts/deploy_gas_outreach.py", changed_outreach)

    def test_api_failure_falls_back_to_event_before_for_both_deployers(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            sha_initial, sha_backend, sha_outreach, sha_frontend = _init_combined_repo(tmpdir)

            buf_gas = io.StringIO()
            with (
                mock.patch(
                    "scripts.deploy_gas.urllib.request.urlopen",
                    side_effect=urllib.error.URLError("GitHub API timeout"),
                ),
                redirect_stdout(buf_gas),
            ):
                should_gas, changed_gas, source_gas = deploy_gas.detect_gas_changes(
                    event_name="push",
                    current_sha=sha_backend,
                    before_sha=sha_initial,
                    repo="shahakz11/FootyArcade",
                    token="ghs_test",
                    repo_dir=tmpdir,
                )
            self.assertTrue(should_gas)
            self.assertEqual(changed_gas, ["google-apps-script.js"])
            self.assertEqual(source_gas, "event_before")
            self.assertIn("GitHub API timeout", buf_gas.getvalue())

            buf_outreach = io.StringIO()
            with (
                mock.patch(
                    "scripts.deploy_gas_outreach.urllib.request.urlopen",
                    side_effect=urllib.error.URLError("GitHub API timeout"),
                ),
                redirect_stdout(buf_outreach),
            ):
                should_outreach, changed_outreach, source_outreach = (
                    deploy_gas_outreach.detect_outreach_changes(
                        event_name="push",
                        current_sha=sha_outreach,
                        before_sha=sha_backend,
                        repo="shahakz11/FootyArcade",
                        token="ghs_test",
                        repo_dir=tmpdir,
                    )
                )
            self.assertTrue(should_outreach)
            self.assertEqual(changed_outreach, ["gas_outreach/Code.js"])
            self.assertEqual(source_outreach, "event_before")
            self.assertIn("GitHub API timeout", buf_outreach.getvalue())

            # Frontend-only commit evaluates False under event_before fallback for outreach
            buf_outreach_clean = io.StringIO()
            with (
                mock.patch(
                    "scripts.deploy_gas_outreach.urllib.request.urlopen",
                    side_effect=urllib.error.URLError("GitHub API timeout"),
                ),
                redirect_stdout(buf_outreach_clean),
            ):
                should_clean, changed_clean, source_clean = (
                    deploy_gas_outreach.detect_outreach_changes(
                        event_name="push",
                        current_sha=sha_frontend,
                        before_sha=sha_outreach,
                        repo="shahakz11/FootyArcade",
                        token="ghs_test",
                        repo_dir=tmpdir,
                    )
                )
            self.assertFalse(should_clean)
            self.assertEqual(changed_clean, [])
            self.assertEqual(source_clean, "event_before")

    def test_run_detect_changes_cli_parameterization_and_output(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            _, sha_backend, sha_outreach, _ = _init_combined_repo(tmpdir)
            gh_out = os.path.join(tmpdir, "gh_output.txt")
            env = {
                "EVENT_NAME": "push",
                "BEFORE_SHA": sha_backend,
                "CURRENT_SHA": sha_outreach,
                "DISPATCH_CUSTOM": "",
                "GITHUB_REPOSITORY": "",
                "GITHUB_TOKEN": "",
                "GITHUB_REF_NAME": "main",
                "GITHUB_RUN_ID": "",
                "GITHUB_OUTPUT": gh_out,
            }
            buf = io.StringIO()
            with mock.patch.dict(os.environ, env, clear=False), redirect_stdout(buf):
                rc = clasp_deploy_utils.run_detect_changes_cli(
                    watched_paths=("gas_outreach/",),
                    dispatch_env_var="DISPATCH_CUSTOM",
                    output_key="deploy_custom",
                    target_label="Custom Target",
                    user_agent="CustomDetector/1.0",
                    repo_dir=tmpdir,
                )
            self.assertEqual(rc, 0)
            stdout_text = buf.getvalue()
            self.assertIn("Detected Custom Target changes (source=event_before):", stdout_text)
            self.assertIn("gas_outreach/Code.js", stdout_text)
            self.assertIn(
                "Computed deploy_custom=true (event=push, source=event_before)", stdout_text
            )
            with open(gh_out, "r", encoding="utf-8") as fh:
                self.assertEqual(fh.read().strip(), "deploy_custom=true")

    def test_build_clasp_cmd_prefers_local_bin_and_falls_back_to_pinned_npx(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            fallback = clasp_deploy_utils.build_clasp_cmd(["push", "-f"], root_dir=tmpdir)
            self.assertEqual(
                fallback,
                ["npx", "--yes", f"@google/clasp@{clasp_deploy_utils.CLASP_VERSION}", "push", "-f"],
            )

            bin_dir = os.path.join(tmpdir, "node_modules", ".bin")
            os.makedirs(bin_dir)
            bin_name = "clasp.cmd" if os.name == "nt" else "clasp"
            bin_path = os.path.join(bin_dir, bin_name)
            with open(bin_path, "w", encoding="utf-8") as fh:
                fh.write("#!/bin/sh\n")

            local = clasp_deploy_utils.build_clasp_cmd(["deploy", "-i", "DEP"], root_dir=tmpdir)
            self.assertEqual(local, [bin_path, "deploy", "-i", "DEP"])

    def test_detect_target_changes_handles_schedule_for_changed_and_unchanged_commits(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            sha_initial, sha_backend, sha_outreach, sha_frontend = _init_combined_repo(tmpdir)

            # Scheduled run with pending GAS and outreach changes since sha_initial
            api_payload_pending = json.dumps(
                {"workflow_runs": [{"id": 801, "conclusion": "success", "head_sha": sha_initial}]}
            )
            with mock.patch(
                "scripts.clasp_deploy_utils.urllib.request.urlopen",
                return_value=_FakeResponse(200, api_payload_pending),
            ):
                should_gas, changed_gas, source_gas = clasp_deploy_utils.detect_target_changes(
                    event_name="schedule",
                    watched_paths=deploy_gas.GAS_WATCHED_PATHS,
                    current_sha=sha_frontend,
                    before_sha="",
                    repo="shahakz11/FootyArcade",
                    token="ghs_test",
                    repo_dir=tmpdir,
                )
            self.assertTrue(should_gas)
            self.assertEqual(changed_gas, ["google-apps-script.js"])
            self.assertEqual(source_gas, "last_successful_deploy")

            with mock.patch(
                "scripts.clasp_deploy_utils.urllib.request.urlopen",
                return_value=_FakeResponse(200, api_payload_pending),
            ):
                should_outreach, changed_outreach, source_outreach = (
                    clasp_deploy_utils.detect_target_changes(
                        event_name="schedule",
                        watched_paths=deploy_gas_outreach.OUTREACH_WATCHED_PATHS,
                        current_sha=sha_frontend,
                        before_sha="",
                        repo="shahakz11/FootyArcade",
                        token="ghs_test",
                        repo_dir=tmpdir,
                    )
                )
            self.assertTrue(should_outreach)
            self.assertEqual(changed_outreach, ["gas_outreach/Code.js"])
            self.assertEqual(source_outreach, "last_successful_deploy")

            # Scheduled run when last successful deploy already includes both backend & outreach
            api_payload_clean = json.dumps(
                {"workflow_runs": [{"id": 802, "conclusion": "success", "head_sha": sha_outreach}]}
            )
            with mock.patch(
                "scripts.clasp_deploy_utils.urllib.request.urlopen",
                return_value=_FakeResponse(200, api_payload_clean),
            ):
                should_gas_clean, changed_gas_clean, source_gas_clean = (
                    clasp_deploy_utils.detect_target_changes(
                        event_name="schedule",
                        watched_paths=deploy_gas.GAS_WATCHED_PATHS,
                        current_sha=sha_frontend,
                        before_sha="",
                        repo="shahakz11/FootyArcade",
                        token="ghs_test",
                        repo_dir=tmpdir,
                    )
                )
            self.assertFalse(should_gas_clean)
            self.assertEqual(changed_gas_clean, [])
            self.assertEqual(source_gas_clean, "last_successful_deploy")

            # Scheduled run when current_sha equals last successful deploy SHA
            api_payload_same = json.dumps(
                {"workflow_runs": [{"id": 803, "conclusion": "success", "head_sha": sha_frontend}]}
            )
            with mock.patch(
                "scripts.clasp_deploy_utils.urllib.request.urlopen",
                return_value=_FakeResponse(200, api_payload_same),
            ):
                should_same, changed_same, source_same = clasp_deploy_utils.detect_target_changes(
                    event_name="schedule",
                    watched_paths=deploy_gas_outreach.OUTREACH_WATCHED_PATHS,
                    current_sha=sha_frontend,
                    before_sha="",
                    repo="shahakz11/FootyArcade",
                    token="ghs_test",
                    repo_dir=tmpdir,
                )
            self.assertFalse(should_same)
            self.assertEqual(changed_same, [])
            self.assertEqual(source_same, "last_successful_deploy")


if __name__ == "__main__":
    unittest.main()
