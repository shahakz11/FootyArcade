import io
import json
import os
import subprocess
import tempfile
import unittest
import urllib.error
import urllib.parse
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


def _make_actions_api_urlopen(
    runs: list[dict],
    jobs_by_run_id: dict[int, list[dict]] | None = None,
    recorded_urls: list[str] | None = None,
):
    jobs_map = jobs_by_run_id or {}

    def _fake_urlopen(req, timeout=15):
        url = req.full_url
        if recorded_urls is not None:
            recorded_urls.append(url)
        if "/actions/runs/" in url and "/jobs" in url:
            run_id_str = url.split("/actions/runs/", 1)[1].split("/jobs", 1)[0]
            return _FakeResponse(200, json.dumps({"jobs": jobs_map.get(int(run_id_str), [])}))
        qs = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
        page = int(qs.get("page", ["1"])[0])
        per_page = int(qs.get("per_page", [str(len(runs) or 30)])[0])
        start = (page - 1) * per_page
        page_runs = runs[start : start + per_page]
        return _FakeResponse(200, json.dumps({"workflow_runs": page_runs}))

    return _fake_urlopen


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

            runs = [{"id": 401, "conclusion": "success", "head_sha": sha_initial}]
            jobs_by_run = {
                401: [
                    {"name": deploy_gas.DEPLOY_JOB_NAME, "conclusion": "success"},
                    {"name": deploy_gas_outreach.DEPLOY_JOB_NAME, "conclusion": "success"},
                ]
            }

            buf_gas = io.StringIO()
            with (
                mock.patch(
                    "scripts.deploy_gas.urllib.request.urlopen",
                    side_effect=_make_actions_api_urlopen(runs, jobs_by_run),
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
                    side_effect=_make_actions_api_urlopen(runs, jobs_by_run),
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
            with open(gh_out, encoding="utf-8") as fh:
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

    def test_fetch_last_successful_deploy_sha_per_job_watermark_mixed_runs(self):
        runs = [
            {"id": 903, "conclusion": "failure", "head_sha": "sha_current"},
            {"id": 902, "conclusion": "failure", "head_sha": "sha_backend_ok"},
            {"id": 901, "conclusion": "success", "head_sha": "sha_outreach_ok"},
        ]
        jobs_by_run = {
            902: [
                {"name": "Deploy Google Apps Script Backend", "conclusion": "success"},
                {"name": "Deploy Google Apps Script Outreach", "conclusion": "failure"},
            ],
            901: [
                {"name": "Deploy Google Apps Script Backend", "conclusion": "skipped"},
                {"name": "Deploy Google Apps Script Outreach", "conclusion": "success"},
            ],
        }
        backend_urls: list[str] = []
        with mock.patch(
            "scripts.clasp_deploy_utils.urllib.request.urlopen",
            side_effect=_make_actions_api_urlopen(runs, jobs_by_run, backend_urls),
        ):
            backend_sha = clasp_deploy_utils.fetch_last_successful_deploy_sha(
                repo="shahakz11/FootyArcade",
                token="ghs_token",
                current_run_id="903",
                job_name="Deploy Google Apps Script Backend",
            )
        self.assertEqual(backend_sha, "sha_outreach_ok")
        self.assertIn("status=success", backend_urls[0])
        self.assertIn("/actions/runs/901/jobs?per_page=100", backend_urls[1])
        self.assertEqual(len(backend_urls), 2)

        outreach_urls: list[str] = []
        with mock.patch(
            "scripts.clasp_deploy_utils.urllib.request.urlopen",
            side_effect=_make_actions_api_urlopen(runs, jobs_by_run, outreach_urls),
        ):
            outreach_sha = clasp_deploy_utils.fetch_last_successful_deploy_sha(
                repo="shahakz11/FootyArcade",
                token="ghs_token",
                current_run_id="903",
                job_name="Deploy Google Apps Script Outreach",
            )
        self.assertEqual(outreach_sha, "sha_outreach_ok")
        self.assertIn("status=success", outreach_urls[0])
        self.assertIn("/actions/runs/901/jobs?per_page=100", outreach_urls[1])
        self.assertEqual(len(outreach_urls), 2)

    def test_fetch_last_successful_deploy_sha_skipped_job_requires_green_run(self):
        runs = [
            {"id": 703, "conclusion": "failure", "head_sha": "sha_failed_skip"},
            {"id": 702, "conclusion": "cancelled", "head_sha": "sha_cancelled_skip"},
            {"id": 701, "conclusion": "success", "head_sha": "sha_green_skip"},
        ]
        jobs_by_run = {
            703: [{"name": "Deploy Google Apps Script Backend", "conclusion": "skipped"}],
            702: [{"name": "Deploy Google Apps Script Backend", "conclusion": "skipped"}],
            701: [{"name": "Deploy Google Apps Script Backend", "conclusion": "skipped"}],
        }
        with mock.patch(
            "scripts.clasp_deploy_utils.urllib.request.urlopen",
            side_effect=_make_actions_api_urlopen(runs, jobs_by_run),
        ):
            sha = clasp_deploy_utils.fetch_last_successful_deploy_sha(
                repo="shahakz11/FootyArcade",
                token="ghs_token",
                job_name="Deploy Google Apps Script Backend",
            )
        self.assertEqual(sha, "sha_green_skip")

    def test_fetch_last_successful_deploy_sha_jobs_api_error_falls_back_to_event_before(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            sha_initial, sha_backend, _, _ = _init_combined_repo(tmpdir)

            def fake_urlopen_500(req, timeout=15):
                if "/jobs" in req.full_url:
                    return _FakeResponse(500, "internal server error")
                return _FakeResponse(
                    200,
                    json.dumps(
                        {
                            "workflow_runs": [
                                {"id": 811, "conclusion": "success", "head_sha": sha_initial}
                            ]
                        }
                    ),
                )

            buf = io.StringIO()
            with (
                mock.patch(
                    "scripts.clasp_deploy_utils.urllib.request.urlopen",
                    side_effect=fake_urlopen_500,
                ),
                redirect_stdout(buf),
            ):
                base_sha, source = clasp_deploy_utils.resolve_push_base_sha(
                    current_sha=sha_backend,
                    before_sha=sha_initial,
                    repo="shahakz11/FootyArcade",
                    token="ghs_token",
                    repo_dir=tmpdir,
                    job_name="Deploy Google Apps Script Backend",
                )
            self.assertEqual(base_sha, sha_initial)
            self.assertEqual(source, "event_before")
            self.assertIn("HTTP 500", buf.getvalue())

            def fake_urlopen_err(req, timeout=15):
                if "/jobs" in req.full_url:
                    raise urllib.error.URLError("rate limited")
                return _FakeResponse(
                    200,
                    json.dumps(
                        {
                            "workflow_runs": [
                                {"id": 812, "conclusion": "success", "head_sha": sha_initial}
                            ]
                        }
                    ),
                )

            buf_err = io.StringIO()
            with (
                mock.patch(
                    "scripts.clasp_deploy_utils.urllib.request.urlopen",
                    side_effect=fake_urlopen_err,
                ),
                redirect_stdout(buf_err),
            ):
                base_sha2, source2 = clasp_deploy_utils.resolve_push_base_sha(
                    current_sha=sha_backend,
                    before_sha="",
                    repo="shahakz11/FootyArcade",
                    token="ghs_token",
                    repo_dir=tmpdir,
                    job_name="Deploy Google Apps Script Backend",
                )
            self.assertIsNone(base_sha2)
            self.assertEqual(source2, "diff_tree_root_fallback")
            self.assertIn("rate limited", buf_err.getvalue())

    def test_fetch_last_successful_deploy_sha_bounds_jobs_api_pagination(self):
        # 15 successful runs where only the 12th run yielded a valid job watermark; bounded cap of 10 must stop after 10 jobs calls
        runs = [
            {"id": 1000 - i, "conclusion": "success", "head_sha": f"sha_{i}"} for i in range(15)
        ]
        jobs_by_run = {
            1000 - i: [
                {
                    "name": "Deploy Google Apps Script Backend",
                    "conclusion": "success" if i == 11 else "failure",
                }
            ]
            for i in range(15)
        }
        recorded_urls: list[str] = []
        with mock.patch(
            "scripts.clasp_deploy_utils.urllib.request.urlopen",
            side_effect=_make_actions_api_urlopen(runs, jobs_by_run, recorded_urls),
        ):
            sha = clasp_deploy_utils.fetch_last_successful_deploy_sha(
                repo="shahakz11/FootyArcade",
                token="ghs_token",
                job_name="Deploy Google Apps Script Backend",
                max_runs=25,
            )
        self.assertIsNone(sha)
        self.assertIn("status=success", recorded_urls[0])
        self.assertIn(f"per_page={clasp_deploy_utils.WORKFLOW_RUNS_PER_PAGE}", recorded_urls[0])
        self.assertNotIn("event=push", recorded_urls[0])
        jobs_calls = [url for url in recorded_urls if "/jobs" in url]
        self.assertEqual(len(jobs_calls), clasp_deploy_utils.MAX_WORKFLOW_RUNS_TO_INSPECT)

    def test_run_detect_changes_cli_forwards_job_name(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            gh_out = os.path.join(tmpdir, "gh_output.txt")
            env = {
                "EVENT_NAME": "push",
                "BEFORE_SHA": "",
                "CURRENT_SHA": "HEAD",
                "DISPATCH_CUSTOM": "",
                "GITHUB_REPOSITORY": "shahakz11/FootyArcade",
                "GITHUB_TOKEN": "ghs_test",
                "GITHUB_REF_NAME": "main",
                "GITHUB_RUN_ID": "42",
                "GITHUB_OUTPUT": gh_out,
            }
            buf = io.StringIO()
            with (
                mock.patch.dict(os.environ, env, clear=False),
                mock.patch(
                    "scripts.clasp_deploy_utils.detect_target_changes",
                    return_value=(False, [], "last_successful_deploy"),
                ) as mock_detect,
                redirect_stdout(buf),
            ):
                rc = clasp_deploy_utils.run_detect_changes_cli(
                    watched_paths=("google-apps-script.js",),
                    dispatch_env_var="DISPATCH_CUSTOM",
                    output_key="deploy_custom",
                    target_label="Custom Target",
                    job_name="Deploy Google Apps Script Backend",
                    repo_dir=tmpdir,
                )
            self.assertEqual(rc, 0)
            self.assertEqual(
                mock_detect.call_args.kwargs["job_name"],
                "Deploy Google Apps Script Backend",
            )
            self.assertTrue(mock_detect.call_args.kwargs["allow_skipped"])

    def test_fetch_last_successful_deploy_sha_allow_skipped_false_ignores_skipped_jobs(self):
        runs = [
            {"id": 711, "conclusion": "success", "head_sha": "sha_skipped_green"},
            {"id": 710, "conclusion": "success", "head_sha": "sha_real_success"},
        ]
        jobs_by_run = {
            711: [{"name": "Deploy Google Apps Script Outreach", "conclusion": "skipped"}],
            710: [{"name": "Deploy Google Apps Script Outreach", "conclusion": "success"}],
        }
        with mock.patch(
            "scripts.clasp_deploy_utils.urllib.request.urlopen",
            side_effect=_make_actions_api_urlopen(runs, jobs_by_run),
        ):
            default_sha = clasp_deploy_utils.fetch_last_successful_deploy_sha(
                repo="shahakz11/FootyArcade",
                token="ghs_token",
                job_name="Deploy Google Apps Script Outreach",
            )
        self.assertEqual(default_sha, "sha_skipped_green")

        with mock.patch(
            "scripts.clasp_deploy_utils.urllib.request.urlopen",
            side_effect=_make_actions_api_urlopen(runs, jobs_by_run),
        ):
            strict_sha = clasp_deploy_utils.fetch_last_successful_deploy_sha(
                repo="shahakz11/FootyArcade",
                token="ghs_token",
                job_name="Deploy Google Apps Script Outreach",
                allow_skipped=False,
            )
        self.assertEqual(strict_sha, "sha_real_success")

        only_skipped_runs = [{"id": 712, "conclusion": "success", "head_sha": "sha_only_skipped"}]
        only_skipped_jobs = {
            712: [{"name": "Deploy Google Apps Script Outreach", "conclusion": "skipped"}]
        }
        with mock.patch(
            "scripts.clasp_deploy_utils.urllib.request.urlopen",
            side_effect=_make_actions_api_urlopen(only_skipped_runs, only_skipped_jobs),
        ):
            none_sha = clasp_deploy_utils.fetch_last_successful_deploy_sha(
                repo="shahakz11/FootyArcade",
                token="ghs_token",
                job_name="Deploy Google Apps Script Outreach",
                allow_skipped=False,
            )
        self.assertIsNone(none_sha)

    def test_detect_target_changes_and_cli_forward_allow_skipped_false(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            sha_initial, sha_backend, sha_outreach, sha_frontend = _init_combined_repo(tmpdir)
            runs = [
                {"id": 721, "conclusion": "success", "head_sha": sha_outreach},
                {"id": 720, "conclusion": "success", "head_sha": sha_backend},
            ]
            jobs_by_run = {
                721: [{"name": "Deploy Google Apps Script Outreach", "conclusion": "skipped"}],
                720: [{"name": "Deploy Google Apps Script Outreach", "conclusion": "success"}],
            }
            with mock.patch(
                "scripts.clasp_deploy_utils.urllib.request.urlopen",
                side_effect=_make_actions_api_urlopen(runs, jobs_by_run),
            ):
                should_deploy, changed, source = clasp_deploy_utils.detect_target_changes(
                    event_name="push",
                    watched_paths=deploy_gas_outreach.OUTREACH_WATCHED_PATHS,
                    current_sha=sha_frontend,
                    before_sha=sha_outreach,
                    repo="shahakz11/FootyArcade",
                    token="ghs_test",
                    repo_dir=tmpdir,
                    job_name="Deploy Google Apps Script Outreach",
                    allow_skipped=False,
                )
            self.assertTrue(should_deploy)
            self.assertEqual(changed, ["gas_outreach/Code.js"])
            self.assertEqual(source, "last_successful_deploy")

            gh_out = os.path.join(tmpdir, "gh_output.txt")
            env = {
                "EVENT_NAME": "push",
                "BEFORE_SHA": sha_outreach,
                "CURRENT_SHA": sha_frontend,
                "DISPATCH_CUSTOM": "",
                "GITHUB_REPOSITORY": "shahakz11/FootyArcade",
                "GITHUB_TOKEN": "ghs_test",
                "GITHUB_REF_NAME": "main",
                "GITHUB_RUN_ID": "722",
                "GITHUB_OUTPUT": gh_out,
            }
            buf = io.StringIO()
            with (
                mock.patch.dict(os.environ, env, clear=False),
                mock.patch(
                    "scripts.clasp_deploy_utils.detect_target_changes",
                    return_value=(True, ["gas_outreach/Code.js"], "last_successful_deploy"),
                ) as mock_detect,
                redirect_stdout(buf),
            ):
                rc = clasp_deploy_utils.run_detect_changes_cli(
                    watched_paths=deploy_gas_outreach.OUTREACH_WATCHED_PATHS,
                    dispatch_env_var="DISPATCH_CUSTOM",
                    output_key="deploy_custom",
                    target_label="Custom Target",
                    job_name="Deploy Google Apps Script Outreach",
                    allow_skipped=False,
                    repo_dir=tmpdir,
                )
            self.assertEqual(rc, 0)
            self.assertFalse(mock_detect.call_args.kwargs["allow_skipped"])

    def test_detect_target_changes_workflow_dispatch_auto_detect_gas_true_and_false(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            sha_initial, sha_backend, sha_outreach, sha_frontend = _init_combined_repo(tmpdir)

            # auto_detect_gas="true" with pending GAS change since sha_initial -> True
            api_payload_pending = json.dumps(
                {"workflow_runs": [{"id": 851, "conclusion": "success", "head_sha": sha_initial}]}
            )
            with mock.patch(
                "scripts.clasp_deploy_utils.urllib.request.urlopen",
                return_value=_FakeResponse(200, api_payload_pending),
            ):
                should_gas, changed_gas, source_gas = clasp_deploy_utils.detect_target_changes(
                    event_name="workflow_dispatch",
                    watched_paths=deploy_gas.GAS_WATCHED_PATHS,
                    current_sha=sha_frontend,
                    before_sha="",
                    dispatch_flag="false",
                    auto_detect_gas="true",
                    repo="shahakz11/FootyArcade",
                    token="ghs_test",
                    repo_dir=tmpdir,
                )
            self.assertTrue(should_gas)
            self.assertEqual(changed_gas, ["google-apps-script.js"])
            self.assertEqual(source_gas, "last_successful_deploy")

            # auto_detect_gas="true" when last successful deploy already includes sha_outreach -> False
            api_payload_clean = json.dumps(
                {"workflow_runs": [{"id": 852, "conclusion": "success", "head_sha": sha_outreach}]}
            )
            with mock.patch(
                "scripts.clasp_deploy_utils.urllib.request.urlopen",
                return_value=_FakeResponse(200, api_payload_clean),
            ):
                should_clean, changed_clean, source_clean = (
                    clasp_deploy_utils.detect_target_changes(
                        event_name="workflow_dispatch",
                        watched_paths=deploy_gas.GAS_WATCHED_PATHS,
                        current_sha=sha_frontend,
                        before_sha="",
                        dispatch_flag="false",
                        auto_detect_gas="true",
                        repo="shahakz11/FootyArcade",
                        token="ghs_test",
                        repo_dir=tmpdir,
                    )
                )
            self.assertFalse(should_clean)
            self.assertEqual(changed_clean, [])
            self.assertEqual(source_clean, "last_successful_deploy")

            # auto_detect_gas="false" keeps default manual dispatch off without querying API
            with mock.patch("scripts.clasp_deploy_utils.urllib.request.urlopen") as mock_urlopen:
                should_off, changed_off, source_off = clasp_deploy_utils.detect_target_changes(
                    event_name="workflow_dispatch",
                    watched_paths=deploy_gas.GAS_WATCHED_PATHS,
                    current_sha=sha_frontend,
                    before_sha="",
                    dispatch_flag="false",
                    auto_detect_gas="false",
                    repo="shahakz11/FootyArcade",
                    token="ghs_test",
                    repo_dir=tmpdir,
                )
            self.assertFalse(should_off)
            self.assertEqual(changed_off, [])
            self.assertEqual(source_off, "workflow_dispatch")
            mock_urlopen.assert_not_called()

            # Explicit dispatch_flag="true" short-circuits before stateful detection even if auto_detect_gas="true"
            with mock.patch("scripts.clasp_deploy_utils.urllib.request.urlopen") as mock_urlopen:
                should_force, changed_force, source_force = (
                    clasp_deploy_utils.detect_target_changes(
                        event_name="workflow_dispatch",
                        watched_paths=deploy_gas.GAS_WATCHED_PATHS,
                        current_sha=sha_frontend,
                        before_sha="",
                        dispatch_flag="true",
                        auto_detect_gas="true",
                        repo="shahakz11/FootyArcade",
                        token="ghs_test",
                        repo_dir=tmpdir,
                    )
                )
            self.assertTrue(should_force)
            self.assertEqual(changed_force, [])
            self.assertEqual(source_force, "workflow_dispatch")
            mock_urlopen.assert_not_called()

    def test_run_detect_changes_cli_forwards_auto_detect_gas_env_var(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            gh_out = os.path.join(tmpdir, "gh_output.txt")
            env = {
                "EVENT_NAME": "workflow_dispatch",
                "BEFORE_SHA": "",
                "CURRENT_SHA": "HEAD",
                "DISPATCH_CUSTOM": "false",
                "DISPATCH_AUTO_DETECT_GAS": "true",
                "GITHUB_REPOSITORY": "shahakz11/FootyArcade",
                "GITHUB_TOKEN": "ghs_test",
                "GITHUB_REF_NAME": "main",
                "GITHUB_RUN_ID": "99",
                "GITHUB_OUTPUT": gh_out,
            }
            buf = io.StringIO()
            with (
                mock.patch.dict(os.environ, env, clear=False),
                mock.patch(
                    "scripts.clasp_deploy_utils.detect_target_changes",
                    return_value=(True, ["google-apps-script.js"], "last_successful_deploy"),
                ) as mock_detect,
                redirect_stdout(buf),
            ):
                rc = clasp_deploy_utils.run_detect_changes_cli(
                    watched_paths=("google-apps-script.js",),
                    dispatch_env_var="DISPATCH_CUSTOM",
                    output_key="deploy_custom",
                    target_label="Custom Target",
                    repo_dir=tmpdir,
                )
            self.assertEqual(rc, 0)
            self.assertEqual(mock_detect.call_args.kwargs["auto_detect_gas"], "true")
            with open(gh_out, encoding="utf-8") as fh:
                self.assertEqual(fh.read().strip(), "deploy_custom=true")

    def test_fetch_last_successful_deploy_sha_omits_event_push_and_filters_events(self):
        runs = [
            {
                "id": 950,
                "event": "pull_request",
                "conclusion": "success",
                "head_sha": "sha_pr_ignored",
            },
            {
                "id": 949,
                "event": "merge_group",
                "conclusion": "success",
                "head_sha": "sha_merge_group_ignored",
            },
            {
                "id": 948,
                "event": "workflow_dispatch",
                "conclusion": "success",
                "head_sha": "sha_manual_dispatch",
            },
            {
                "id": 947,
                "event": "schedule",
                "conclusion": "success",
                "head_sha": "sha_schedule",
            },
            {
                "id": 946,
                "event": "push",
                "conclusion": "success",
                "head_sha": "sha_push",
            },
        ]
        jobs_by_run = {
            948: [{"name": deploy_gas.DEPLOY_JOB_NAME, "conclusion": "success"}],
            947: [{"name": deploy_gas.DEPLOY_JOB_NAME, "conclusion": "success"}],
            946: [{"name": deploy_gas.DEPLOY_JOB_NAME, "conclusion": "success"}],
        }

        # Job-level lookup accepts workflow_dispatch and skips pull_request / merge_group without querying their jobs
        recorded_urls: list[str] = []
        with mock.patch(
            "scripts.clasp_deploy_utils.urllib.request.urlopen",
            side_effect=_make_actions_api_urlopen(runs, jobs_by_run, recorded_urls),
        ):
            sha_dispatch = clasp_deploy_utils.fetch_last_successful_deploy_sha(
                repo="shahakz11/FootyArcade",
                token="ghs_token",
                job_name=deploy_gas.DEPLOY_JOB_NAME,
            )
        self.assertEqual(sha_dispatch, "sha_manual_dispatch")
        self.assertNotIn("event=push", recorded_urls[0])
        self.assertIn(f"per_page={clasp_deploy_utils.WORKFLOW_RUNS_PER_PAGE}", recorded_urls[0])
        self.assertEqual(len(recorded_urls), 2)
        self.assertIn("/actions/runs/948/jobs?per_page=100", recorded_urls[1])

        # Schedule run advances watermark when newer workflow_dispatch did not succeed for the job
        jobs_schedule = {
            948: [{"name": deploy_gas.DEPLOY_JOB_NAME, "conclusion": "failure"}],
            947: [{"name": deploy_gas.DEPLOY_JOB_NAME, "conclusion": "success"}],
        }
        with mock.patch(
            "scripts.clasp_deploy_utils.urllib.request.urlopen",
            side_effect=_make_actions_api_urlopen(runs, jobs_schedule),
        ):
            sha_schedule = clasp_deploy_utils.fetch_last_successful_deploy_sha(
                repo="shahakz11/FootyArcade",
                token="ghs_token",
                job_name=deploy_gas.DEPLOY_JOB_NAME,
            )
        self.assertEqual(sha_schedule, "sha_schedule")

        # Workflow-level lookup (no job_name) also ignores pull_request and accepts workflow_dispatch
        with mock.patch(
            "scripts.clasp_deploy_utils.urllib.request.urlopen",
            side_effect=_make_actions_api_urlopen(runs, jobs_by_run),
        ):
            sha_workflow = clasp_deploy_utils.fetch_last_successful_deploy_sha(
                repo="shahakz11/FootyArcade",
                token="ghs_token",
            )
        self.assertEqual(sha_workflow, "sha_manual_dispatch")

    def test_fetch_last_successful_deploy_sha_blocked_skip_marker_vs_noop_skip(self):
        marker_step = deploy_gas_outreach.MISSING_SECRETS_MARKER_STEP
        runs = [
            {
                "id": 962,
                "event": "push",
                "conclusion": "success",
                "head_sha": "sha_unprovisioned_skip",
            },
            {
                "id": 961,
                "event": "push",
                "conclusion": "success",
                "head_sha": "sha_noop_skip",
            },
            {
                "id": 960,
                "event": "push",
                "conclusion": "success",
                "head_sha": "sha_deployed",
            },
        ]
        jobs_by_run = {
            962: [
                {
                    "name": clasp_deploy_utils.DETECT_CHANGES_JOB_NAME,
                    "conclusion": "success",
                    "steps": [{"name": marker_step, "conclusion": "success"}],
                },
                {
                    "name": deploy_gas_outreach.DEPLOY_JOB_NAME,
                    "conclusion": "skipped",
                },
            ],
            961: [
                {
                    "name": clasp_deploy_utils.DETECT_CHANGES_JOB_NAME,
                    "conclusion": "success",
                    "steps": [{"name": marker_step, "conclusion": "skipped"}],
                },
                {
                    "name": deploy_gas_outreach.DEPLOY_JOB_NAME,
                    "conclusion": "skipped",
                },
            ],
            960: [
                {
                    "name": clasp_deploy_utils.DETECT_CHANGES_JOB_NAME,
                    "conclusion": "success",
                    "steps": [{"name": marker_step, "conclusion": "skipped"}],
                },
                {
                    "name": deploy_gas_outreach.DEPLOY_JOB_NAME,
                    "conclusion": "success",
                },
            ],
        }

        # Run 962 skipped due to missing-secrets marker -> skipped; run 961 is true no-op skip -> accepted
        recorded_urls: list[str] = []
        with mock.patch(
            "scripts.clasp_deploy_utils.urllib.request.urlopen",
            side_effect=_make_actions_api_urlopen(runs, jobs_by_run, recorded_urls),
        ):
            sha = clasp_deploy_utils.fetch_last_successful_deploy_sha(
                repo="shahakz11/FootyArcade",
                token="ghs_token",
                job_name=deploy_gas_outreach.DEPLOY_JOB_NAME,
                blocked_skip_step_name=marker_step,
            )
        self.assertEqual(sha, "sha_noop_skip")
        # Zero extra API calls: 1 workflow runs call + 2 jobs calls (962, 961)
        self.assertEqual(len(recorded_urls), 3)

        # Without blocked_skip_step_name (e.g. deploy_gas), run 962 is not blocked
        with mock.patch(
            "scripts.clasp_deploy_utils.urllib.request.urlopen",
            side_effect=_make_actions_api_urlopen(runs, jobs_by_run),
        ):
            sha_unblocked = clasp_deploy_utils.fetch_last_successful_deploy_sha(
                repo="shahakz11/FootyArcade",
                token="ghs_token",
                job_name=deploy_gas_outreach.DEPLOY_JOB_NAME,
            )
        self.assertEqual(sha_unblocked, "sha_unprovisioned_skip")

    def test_workflow_dispatch_and_schedule_watermarks_prevent_redundant_frontend_redeploy(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            _, _, sha_outreach, sha_frontend = _init_combined_repo(tmpdir)

            for deploy_event in ("workflow_dispatch", "schedule"):
                runs = [
                    {
                        "id": 971,
                        "event": "pull_request",
                        "conclusion": "success",
                        "head_sha": sha_frontend,
                    },
                    {
                        "id": 970,
                        "event": deploy_event,
                        "conclusion": "success",
                        "head_sha": sha_outreach,
                    },
                ]
                jobs_by_run = {
                    970: [
                        {"name": deploy_gas.DEPLOY_JOB_NAME, "conclusion": "success"},
                        {"name": deploy_gas_outreach.DEPLOY_JOB_NAME, "conclusion": "success"},
                    ],
                }
                with mock.patch(
                    "scripts.clasp_deploy_utils.urllib.request.urlopen",
                    side_effect=_make_actions_api_urlopen(runs, jobs_by_run),
                ):
                    should_gas, changed_gas, source_gas = deploy_gas.detect_gas_changes(
                        event_name="push",
                        current_sha=sha_frontend,
                        before_sha=sha_outreach,
                        repo="shahakz11/FootyArcade",
                        token="ghs_test",
                        repo_dir=tmpdir,
                    )
                self.assertFalse(should_gas, msg=f"Unexpected GAS redeploy after {deploy_event}")
                self.assertEqual(changed_gas, [])
                self.assertEqual(source_gas, "last_successful_deploy")

                with mock.patch(
                    "scripts.clasp_deploy_utils.urllib.request.urlopen",
                    side_effect=_make_actions_api_urlopen(runs, jobs_by_run),
                ):
                    should_outreach, changed_outreach, source_outreach = (
                        deploy_gas_outreach.detect_outreach_changes(
                            event_name="push",
                            current_sha=sha_frontend,
                            before_sha=sha_outreach,
                            repo="shahakz11/FootyArcade",
                            token="ghs_test",
                            repo_dir=tmpdir,
                        )
                    )
                self.assertFalse(
                    should_outreach, msg=f"Unexpected outreach redeploy after {deploy_event}"
                )
                self.assertEqual(changed_outreach, [])
                self.assertEqual(source_outreach, "last_successful_deploy")

    def test_run_detect_changes_cli_forwards_blocked_skip_step_name(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            gh_out = os.path.join(tmpdir, "gh_output.txt")
            env = {
                "EVENT_NAME": "push",
                "BEFORE_SHA": "",
                "CURRENT_SHA": "HEAD",
                "DISPATCH_CUSTOM": "",
                "GITHUB_REPOSITORY": "shahakz11/FootyArcade",
                "GITHUB_TOKEN": "ghs_test",
                "GITHUB_REF_NAME": "main",
                "GITHUB_RUN_ID": "101",
                "GITHUB_OUTPUT": gh_out,
            }
            buf = io.StringIO()
            with (
                mock.patch.dict(os.environ, env, clear=False),
                mock.patch(
                    "scripts.clasp_deploy_utils.detect_target_changes",
                    return_value=(False, [], "last_successful_deploy"),
                ) as mock_detect,
                redirect_stdout(buf),
            ):
                rc = clasp_deploy_utils.run_detect_changes_cli(
                    watched_paths=("gas_outreach/",),
                    dispatch_env_var="DISPATCH_CUSTOM",
                    output_key="deploy_custom",
                    target_label="Custom Target",
                    job_name=deploy_gas_outreach.DEPLOY_JOB_NAME,
                    blocked_skip_step_name=deploy_gas_outreach.MISSING_SECRETS_MARKER_STEP,
                    repo_dir=tmpdir,
                )
            self.assertEqual(rc, 0)
            self.assertEqual(
                mock_detect.call_args.kwargs["blocked_skip_step_name"],
                deploy_gas_outreach.MISSING_SECRETS_MARKER_STEP,
            )

    def test_validate_clasp_config_missing_wrong_script_id_wrong_root_dir_and_valid(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            missing_path = os.path.join(tmpdir, "missing.clasp.json")
            with self.assertRaises(RuntimeError) as cm_missing:
                clasp_deploy_utils.validate_clasp_config(
                    missing_path,
                    expected_script_id="script-123",
                    missing_label="Custom .clasp.json",
                )
            self.assertIn("Custom .clasp.json missing", str(cm_missing.exception))
            self.assertIn(missing_path, str(cm_missing.exception))

            clasp_path = os.path.join(tmpdir, ".clasp.json")
            with open(clasp_path, "w", encoding="utf-8") as fh:
                json.dump({"scriptId": "wrong-id", "rootDir": "gas_outreach"}, fh)

            with self.assertRaises(RuntimeError) as cm_bad_id:
                clasp_deploy_utils.validate_clasp_config(
                    clasp_path,
                    expected_script_id="script-123",
                    project_label="Outreach",
                )
            self.assertIn("Unexpected scriptId", str(cm_bad_id.exception))
            self.assertIn("expected Outreach scriptId 'script-123'", str(cm_bad_id.exception))

            with self.assertRaises(RuntimeError) as cm_bad_id_no_label:
                clasp_deploy_utils.validate_clasp_config(
                    clasp_path,
                    expected_script_id="script-123",
                )
            self.assertIn("expected scriptId 'script-123'", str(cm_bad_id_no_label.exception))

            with open(clasp_path, "w", encoding="utf-8") as fh:
                json.dump({"scriptId": "script-123", "rootDir": "wrong_dir"}, fh)

            with self.assertRaises(RuntimeError) as cm_bad_root:
                clasp_deploy_utils.validate_clasp_config(
                    clasp_path,
                    expected_script_id="script-123",
                    expected_root_dir="gas_outreach",
                )
            self.assertIn("Unexpected rootDir", str(cm_bad_root.exception))
            self.assertIn("'gas_outreach'", str(cm_bad_root.exception))

            # Valid when expected_root_dir is omitted
            cfg_no_root_check = clasp_deploy_utils.validate_clasp_config(
                clasp_path,
                expected_script_id="script-123",
            )
            self.assertEqual(cfg_no_root_check["scriptId"], "script-123")

            # Valid when both scriptId and rootDir match
            with open(clasp_path, "w", encoding="utf-8") as fh:
                json.dump({"scriptId": "script-123", "rootDir": "gas_outreach"}, fh)
            cfg_valid = clasp_deploy_utils.validate_clasp_config(
                clasp_path,
                expected_script_id="script-123",
                expected_root_dir="gas_outreach",
                project_label="Outreach",
            )
            self.assertEqual(cfg_valid, {"scriptId": "script-123", "rootDir": "gas_outreach"})

    def test_validate_appsscript_manifest_checks_missing_invalid_and_scopes(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            missing_path = os.path.join(tmpdir, "appsscript.json")
            with self.assertRaises(RuntimeError) as cm_missing:
                clasp_deploy_utils.validate_appsscript_manifest(
                    missing_path,
                    required_oauth_scopes=("https://www.googleapis.com/auth/spreadsheets",),
                    missing_label="gas/appsscript.json",
                )
            self.assertIn("gas/appsscript.json missing", str(cm_missing.exception))

            bad_type_path = os.path.join(tmpdir, "bad_type.json")
            with open(bad_type_path, "w", encoding="utf-8") as fh:
                json.dump(["not", "a", "dict"], fh)
            with self.assertRaises(RuntimeError) as cm_bad_type:
                clasp_deploy_utils.validate_appsscript_manifest(bad_type_path)
            self.assertIn("Invalid manifest structure", str(cm_bad_type.exception))

            no_scopes_path = os.path.join(tmpdir, "no_scopes.json")
            with open(no_scopes_path, "w", encoding="utf-8") as fh:
                json.dump({"timeZone": "UTC"}, fh)
            with self.assertRaises(RuntimeError) as cm_no_scopes:
                clasp_deploy_utils.validate_appsscript_manifest(
                    no_scopes_path,
                    required_oauth_scopes=("https://www.googleapis.com/auth/spreadsheets",),
                )
            self.assertIn("Missing oauthScopes list", str(cm_no_scopes.exception))

            missing_scope_path = os.path.join(tmpdir, "missing_scope.json")
            with open(missing_scope_path, "w", encoding="utf-8") as fh:
                json.dump(
                    {"oauthScopes": ["https://www.googleapis.com/auth/spreadsheets"]},
                    fh,
                )
            with self.assertRaises(RuntimeError) as cm_missing_scope:
                clasp_deploy_utils.validate_appsscript_manifest(
                    missing_scope_path,
                    required_oauth_scopes=(
                        "https://www.googleapis.com/auth/spreadsheets",
                        "https://www.googleapis.com/auth/script.scriptapp",
                    ),
                )
            self.assertIn("script.scriptapp", str(cm_missing_scope.exception))

            valid_path = os.path.join(tmpdir, "valid.json")
            with open(valid_path, "w", encoding="utf-8") as fh:
                json.dump(
                    {
                        "timeZone": "UTC",
                        "oauthScopes": [
                            "https://www.googleapis.com/auth/spreadsheets",
                            "https://www.googleapis.com/auth/script.scriptapp",
                        ],
                    },
                    fh,
                )
            manifest = clasp_deploy_utils.validate_appsscript_manifest(
                valid_path,
                required_oauth_scopes=(
                    "https://www.googleapis.com/auth/spreadsheets",
                    "https://www.googleapis.com/auth/script.scriptapp",
                ),
            )
            self.assertEqual(manifest["timeZone"], "UTC")

    def test_parse_clasp_versions_and_deployments(self):
        self.assertEqual(
            clasp_deploy_utils.parse_clasp_versions("No Versions.\n"),
            {"count": 0, "versions": [], "latest_version": None},
        )
        versions_out = "\x1b[32m~ 3 Versions ~\x1b[0m\n1 - Initial\n2 - Fix\n3 - Release\n"
        self.assertEqual(
            clasp_deploy_utils.parse_clasp_versions(versions_out),
            {"count": 3, "versions": [1, 2, 3], "latest_version": 3},
        )

        deployments_out = (
            "3 Deployments.\n"
            "- AKfycbHEAD @HEAD\n"
            "- AKfycbPINNED @42 - CI deploy abc1234\n"
            "- AKfycbSTALE @19\n"
        )
        self.assertEqual(
            clasp_deploy_utils.parse_clasp_deployments(deployments_out),
            [
                {
                    "deployment_id": "AKfycbHEAD",
                    "version": None,
                    "is_head": True,
                    "description": "",
                },
                {
                    "deployment_id": "AKfycbPINNED",
                    "version": 42,
                    "is_head": False,
                    "description": "CI deploy abc1234",
                },
                {
                    "deployment_id": "AKfycbSTALE",
                    "version": 19,
                    "is_head": False,
                    "description": "",
                },
            ],
        )

    def test_inspect_clasp_project_warns_at_175_blocks_at_195_and_supports_override(self):
        dep_out = subprocess.CompletedProcess(
            args=["clasp", "deployments"],
            returncode=0,
            stdout="2 Deployments.\n- AKfycbHEAD @HEAD\n- AKfycbPINNED @175 - Latest\n",
            stderr="",
        )
        versions_175 = subprocess.CompletedProcess(
            args=["clasp", "versions"],
            returncode=0,
            stdout="~ 175 Versions ~\n175 - Latest\n",
            stderr="",
        )
        buf_warn = io.StringIO()
        with (
            mock.patch(
                "scripts.clasp_deploy_utils.subprocess.run",
                side_effect=[versions_175, dep_out],
            ),
            redirect_stdout(buf_warn),
        ):
            info = clasp_deploy_utils.inspect_clasp_project(
                cwd="/tmp/gas", deployment_id="AKfycbPINNED"
            )
        self.assertEqual(info["version_count"], 175)
        self.assertEqual(info["prior_version"], 175)
        self.assertIn("::warning::", buf_warn.getvalue())
        self.assertIn("175/200", buf_warn.getvalue())

        versions_195 = subprocess.CompletedProcess(
            args=["clasp", "versions"],
            returncode=0,
            stdout="~ 195 Versions ~\n195 - Near cap\n",
            stderr="",
        )
        buf_block = io.StringIO()
        with (
            mock.patch(
                "scripts.clasp_deploy_utils.subprocess.run",
                side_effect=[versions_195],
            ),
            redirect_stdout(buf_block),
        ):
            with self.assertRaises(RuntimeError) as cm:
                clasp_deploy_utils.inspect_clasp_project(
                    cwd="/tmp/gas", deployment_id="AKfycbPINNED"
                )
        self.assertIn("195/200", str(cm.exception))
        self.assertIn("::error::", buf_block.getvalue())

        buf_override = io.StringIO()
        with (
            mock.patch(
                "scripts.clasp_deploy_utils.subprocess.run",
                side_effect=[versions_195, dep_out],
            ),
            redirect_stdout(buf_override),
        ):
            override_info = clasp_deploy_utils.inspect_clasp_project(
                cwd="/tmp/gas",
                deployment_id="AKfycbPINNED",
                allow_version_limit_override=True,
            )
        self.assertEqual(override_info["version_count"], 195)
        self.assertIn("override active", buf_override.getvalue())

    def test_prune_stale_deployments_protects_head_and_pinned_deployment(self):
        deployments = [
            {"deployment_id": "AKfycbHEAD", "version": None, "is_head": True, "description": ""},
            {
                "deployment_id": "AKfycbPINNED",
                "version": 42,
                "is_head": False,
                "description": "Prod",
            },
            {
                "deployment_id": "AKfycbOLD1",
                "version": 12,
                "is_head": False,
                "description": "Old 1",
            },
            {
                "deployment_id": "AKfycbOLD2",
                "version": 15,
                "is_head": False,
                "description": "Old 2",
            },
        ]
        ok_res = subprocess.CompletedProcess(
            args=["clasp"], returncode=0, stdout="Undeployed.", stderr=""
        )
        fail_res = subprocess.CompletedProcess(
            args=["clasp"], returncode=1, stdout="", stderr="not found"
        )
        buf = io.StringIO()
        with (
            mock.patch(
                "scripts.clasp_deploy_utils.subprocess.run",
                side_effect=[ok_res, fail_res],
            ) as mock_run,
            redirect_stdout(buf),
        ):
            pruned = clasp_deploy_utils.prune_stale_deployments(
                cwd="/tmp/gas",
                pinned_deployment_id="AKfycbPINNED",
                deployments=deployments,
            )
        self.assertEqual(pruned, ["AKfycbOLD1"])
        self.assertEqual(mock_run.call_count, 2)
        called_args = [call.args[0][-2:] for call in mock_run.call_args_list]
        self.assertEqual(called_args, [["undeploy", "AKfycbOLD1"], ["undeploy", "AKfycbOLD2"]])
        self.assertNotIn("AKfycbHEAD", str(called_args))
        self.assertNotIn("AKfycbPINNED", str(called_args))
        self.assertIn("Failed to prune stale deployment AKfycbOLD2", buf.getvalue())

    def test_rollback_clasp_deployment_runs_deploy_with_prior_version_and_handles_errors(self):
        ok_res = subprocess.CompletedProcess(
            args=["clasp"], returncode=0, stdout="Deployed @41.", stderr=""
        )
        buf = io.StringIO()
        with (
            mock.patch(
                "scripts.clasp_deploy_utils.subprocess.run", return_value=ok_res
            ) as mock_run,
            redirect_stdout(buf),
        ):
            ok, msg = clasp_deploy_utils.rollback_clasp_deployment(
                cwd="/tmp/gas",
                deployment_id="AKfycbPINNED",
                prior_version=41,
                reason="strict health check failed",
            )
        self.assertTrue(ok)
        self.assertIn("@41", msg)
        self.assertEqual(
            mock_run.call_args.args[0][-7:],
            [
                "deploy",
                "-i",
                "AKfycbPINNED",
                "-V",
                "41",
                "-d",
                "Rollback: strict health check failed",
            ],
        )

        fail_res = subprocess.CompletedProcess(
            args=["clasp"], returncode=1, stdout="", stderr="quota"
        )
        buf_fail = io.StringIO()
        with (
            mock.patch("scripts.clasp_deploy_utils.subprocess.run", return_value=fail_res),
            redirect_stdout(buf_fail),
        ):
            ok_fail, msg_fail = clasp_deploy_utils.rollback_clasp_deployment(
                cwd="/tmp/gas",
                deployment_id="AKfycbPINNED",
                prior_version=41,
            )
        self.assertFalse(ok_fail)
        self.assertIn("quota", msg_fail)

        buf_invalid = io.StringIO()
        with (
            mock.patch("scripts.clasp_deploy_utils.subprocess.run") as mock_invalid,
            redirect_stdout(buf_invalid),
        ):
            ok_inv, _ = clasp_deploy_utils.rollback_clasp_deployment(
                cwd="/tmp/gas",
                deployment_id="AKfycbPINNED",
                prior_version=0,
            )
        self.assertFalse(ok_inv)
        mock_invalid.assert_not_called()

    def test_run_clasp_push_and_deploy_push_failure_exits_without_deploy(self):
        versions_ok = subprocess.CompletedProcess(
            args=["clasp", "versions"],
            returncode=0,
            stdout="~ 10 Versions ~\n10 - prev\n",
            stderr="",
        )
        deployments_ok = subprocess.CompletedProcess(
            args=["clasp", "deployments"],
            returncode=0,
            stdout="2 Deployments.\n- AKfycbHEAD @HEAD\n- DEP_123 @10 - prev\n",
            stderr="",
        )
        pull_ok = subprocess.CompletedProcess(
            args=["clasp", "pull"], returncode=0, stdout="Cloned 2 files.\n", stderr=""
        )
        push_fail = subprocess.CompletedProcess(
            args=["clasp", "push", "-f"],
            returncode=2,
            stdout="stdout push detail",
            stderr="stderr push detail",
        )
        buf = io.StringIO()
        with tempfile.TemporaryDirectory() as tmpdir:
            with open(os.path.join(tmpdir, ".clasp.json"), "w", encoding="utf-8") as fh:
                json.dump({"scriptId": "SCRIPT_123", "rootDir": "."}, fh)
            with (
                mock.patch(
                    "scripts.clasp_deploy_utils.subprocess.run",
                    side_effect=[versions_ok, deployments_ok, pull_ok, push_fail],
                ) as mock_run,
                redirect_stdout(buf),
            ):
                with self.assertRaises(SystemExit) as cm:
                    clasp_deploy_utils.run_clasp_push_and_deploy(
                        cwd=tmpdir,
                        deployment_id="DEP_123",
                    )
            self.assertEqual(cm.exception.code, 2)
            self.assertEqual(mock_run.call_count, 4)
            snapshot_dir = mock_run.call_args_list[2].kwargs["cwd"]
            self.assertEqual(mock_run.call_args_list[2].args[0][-1:], ["pull"])
            self.assertEqual(mock_run.call_args_list[3].kwargs["cwd"], tmpdir)
            self.assertFalse(os.path.exists(snapshot_dir))
            self.assertIn("clasp push failed:", buf.getvalue())
            self.assertIn("stderr push detail", buf.getvalue())

    def test_run_clasp_push_and_deploy_deploy_failure_restores_head_and_falls_back_to_stdout(self):
        versions_ok = subprocess.CompletedProcess(
            args=["clasp", "versions"],
            returncode=0,
            stdout="~ 10 Versions ~\n10 - prev\n",
            stderr="",
        )
        deployments_ok = subprocess.CompletedProcess(
            args=["clasp", "deployments"],
            returncode=0,
            stdout="2 Deployments.\n- AKfycbHEAD @HEAD\n- DEP_123 @10 - prev\n",
            stderr="",
        )
        pull_ok = subprocess.CompletedProcess(
            args=["clasp", "pull"], returncode=0, stdout="Pulled @HEAD.\n", stderr=""
        )
        push_ok = subprocess.CompletedProcess(
            args=["clasp", "push", "-f"], returncode=0, stdout="Pushed 2 files.\n", stderr=""
        )
        deploy_fail = subprocess.CompletedProcess(
            args=["clasp", "deploy"], returncode=3, stdout="stdout deploy error", stderr=""
        )
        restore_ok = subprocess.CompletedProcess(
            args=["clasp", "push", "-f"], returncode=0, stdout="Restored 2 files.\n", stderr=""
        )
        buf = io.StringIO()
        with tempfile.TemporaryDirectory() as tmpdir:
            with open(os.path.join(tmpdir, ".clasp.json"), "w", encoding="utf-8") as fh:
                json.dump({"scriptId": "SCRIPT_123", "rootDir": "."}, fh)
            with (
                mock.patch(
                    "scripts.clasp_deploy_utils.subprocess.run",
                    side_effect=[
                        versions_ok,
                        deployments_ok,
                        pull_ok,
                        push_ok,
                        deploy_fail,
                        restore_ok,
                    ],
                ) as mock_run,
                redirect_stdout(buf),
            ):
                with self.assertRaises(SystemExit) as cm:
                    clasp_deploy_utils.run_clasp_push_and_deploy(
                        cwd=tmpdir,
                        deployment_id="DEP_123",
                        description="Custom release",
                    )
            self.assertEqual(cm.exception.code, 3)
            self.assertEqual(mock_run.call_count, 6)
            snapshot_dir = mock_run.call_args_list[2].kwargs["cwd"]
            self.assertEqual(mock_run.call_args_list[5].args[0][-2:], ["push", "-f"])
            self.assertEqual(mock_run.call_args_list[5].kwargs["cwd"], snapshot_dir)
            self.assertFalse(os.path.exists(snapshot_dir))
            self.assertIn("Pushed 2 files.", buf.getvalue())
            self.assertIn("clasp deploy failed:", buf.getvalue())
            self.assertIn("stdout deploy error", buf.getvalue())
            self.assertIn("Restored @HEAD", buf.getvalue())

    def test_run_clasp_push_and_deploy_default_utc_description_and_empty_stdout_skipping(self):
        empty_ok = subprocess.CompletedProcess(
            args=["clasp"], returncode=0, stdout="   \n", stderr=""
        )
        buf = io.StringIO()
        with tempfile.TemporaryDirectory() as tmpdir:
            with open(os.path.join(tmpdir, ".clasp.json"), "w", encoding="utf-8") as fh:
                json.dump({"scriptId": "SCRIPT_OUTREACH", "rootDir": "gas_outreach"}, fh)
            with (
                mock.patch(
                    "scripts.clasp_deploy_utils.subprocess.run",
                    side_effect=[empty_ok, empty_ok, empty_ok, empty_ok, empty_ok],
                ) as mock_run,
                redirect_stdout(buf),
            ):
                meta = clasp_deploy_utils.run_clasp_push_and_deploy(
                    cwd=tmpdir,
                    deployment_id="DEP_UTC",
                    description="   ",
                    default_description_prefix="Automated outreach deployment",
                    push_label="Running clasp push -f from repository root...",
                    deploy_label="outreach deployment",
                )
            try:
                desc = meta["description"]
                self.assertRegex(
                    desc, r"^Automated outreach deployment: \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC$"
                )
                self.assertIsNone(meta["prior_version"])
                self.assertEqual(meta["version_count"], 0)
                self.assertTrue(os.path.isdir(meta["head_snapshot_dir"]))
                self.assertEqual(mock_run.call_count, 5)
                _, _, pull_call, push_call, deploy_call = mock_run.call_args_list
                self.assertEqual(pull_call.args[0][-1:], ["pull"])
                self.assertEqual(pull_call.kwargs["cwd"], meta["head_snapshot_dir"])
                self.assertEqual(push_call.args[0][-2:], ["push", "-f"])
                self.assertEqual(deploy_call.args[0][-5:], ["deploy", "-i", "DEP_UTC", "-d", desc])
                self.assertEqual(deploy_call.kwargs["cwd"], tmpdir)
                lines = buf.getvalue().splitlines()
                self.assertEqual(
                    lines,
                    [
                        "📸 Snapshotting remote @HEAD for outreach deployment before push...",
                        "📤 Running clasp push -f from repository root...",
                        f"📦 Redeploying outreach deployment DEP_UTC with description: '{desc}'...",
                    ],
                )
            finally:
                clasp_deploy_utils.cleanup_head_snapshot(meta.get("head_snapshot_dir"))

    def test_run_clasp_push_and_deploy_custom_description_and_stdout_printing(self):
        versions_ok = subprocess.CompletedProcess(
            args=["clasp"], returncode=0, stdout="~ 41 Versions ~\n41 - Previous\n", stderr=""
        )
        deployments_ok = subprocess.CompletedProcess(
            args=["clasp"],
            returncode=0,
            stdout="2 Deployments.\n- AKfycbHEAD @HEAD\n- DEP_CUSTOM @41 - Previous\n",
            stderr="",
        )
        pull_ok = subprocess.CompletedProcess(
            args=["clasp"], returncode=0, stdout="Pulled files.\n", stderr=""
        )
        push_ok = subprocess.CompletedProcess(
            args=["clasp"], returncode=0, stdout="  Pushed files.  \n", stderr=""
        )
        deploy_ok = subprocess.CompletedProcess(
            args=["clasp"], returncode=0, stdout="  Deployed @42.  \n", stderr=""
        )
        buf = io.StringIO()
        with tempfile.TemporaryDirectory() as tmpdir:
            with open(os.path.join(tmpdir, ".clasp.json"), "w", encoding="utf-8") as fh:
                json.dump({"scriptId": "SCRIPT_BACKEND", "rootDir": "."}, fh)
            with (
                mock.patch(
                    "scripts.clasp_deploy_utils.subprocess.run",
                    side_effect=[versions_ok, deployments_ok, pull_ok, push_ok, deploy_ok],
                ) as mock_run,
                redirect_stdout(buf),
            ):
                meta = clasp_deploy_utils.run_clasp_push_and_deploy(
                    cwd=tmpdir,
                    deployment_id="DEP_CUSTOM",
                    description="  CI deploy abc1234  ",
                )
            try:
                self.assertEqual(meta["description"], "CI deploy abc1234")
                self.assertEqual(meta["prior_version"], 41)
                self.assertEqual(meta["version_count"], 41)
                self.assertEqual(mock_run.call_count, 5)
                deploy_call = mock_run.call_args_list[4]
                self.assertEqual(
                    deploy_call.args[0][-5:],
                    ["deploy", "-i", "DEP_CUSTOM", "-d", "CI deploy abc1234"],
                )
                self.assertEqual(
                    buf.getvalue().splitlines(),
                    [
                        "📸 Snapshotting remote @HEAD for deployment before push...",
                        "📤 Running clasp push...",
                        "Pushed files.",
                        "📦 Redeploying deployment DEP_CUSTOM with description: 'CI deploy abc1234'...",
                        "Deployed @42.",
                    ],
                )
            finally:
                clasp_deploy_utils.cleanup_head_snapshot(meta.get("head_snapshot_dir"))

    def test_run_clasp_push_and_deploy_auto_prunes_stale_deployments_at_warn_threshold(self):
        versions_180 = subprocess.CompletedProcess(
            args=["clasp"], returncode=0, stdout="~ 180 Versions ~\n180 - Latest\n", stderr=""
        )
        deployments_with_stale = subprocess.CompletedProcess(
            args=["clasp"],
            returncode=0,
            stdout=(
                "3 Deployments.\n"
                "- AKfycbHEAD @HEAD\n"
                "- DEP_PINNED @180 - Prod\n"
                "- DEP_STALE @90 - Old\n"
            ),
            stderr="",
        )
        ok = subprocess.CompletedProcess(args=["clasp"], returncode=0, stdout="OK", stderr="")
        buf = io.StringIO()
        with tempfile.TemporaryDirectory() as tmpdir:
            with open(os.path.join(tmpdir, ".clasp.json"), "w", encoding="utf-8") as fh:
                json.dump({"scriptId": "SCRIPT_BACKEND", "rootDir": "."}, fh)
            with (
                mock.patch(
                    "scripts.clasp_deploy_utils.subprocess.run",
                    side_effect=[versions_180, deployments_with_stale, ok, ok, ok, ok],
                ) as mock_run,
                redirect_stdout(buf),
            ):
                meta = clasp_deploy_utils.run_clasp_push_and_deploy(
                    cwd=tmpdir,
                    deployment_id="DEP_PINNED",
                    description="Release 181",
                )
            try:
                self.assertEqual(meta["prior_version"], 180)
                self.assertEqual(meta["pruned_deployments"], ["DEP_STALE"])
                self.assertEqual(mock_run.call_count, 6)
                self.assertEqual(mock_run.call_args_list[2].args[0][-2:], ["undeploy", "DEP_STALE"])
                self.assertEqual(mock_run.call_args_list[3].args[0][-1:], ["pull"])
                self.assertIn("::warning::", buf.getvalue())
            finally:
                clasp_deploy_utils.cleanup_head_snapshot(meta.get("head_snapshot_dir"))

    def test_snapshot_clasp_head_normalizes_root_dir_copies_claspignore_and_aborts_on_pull_failure(
        self,
    ):
        with tempfile.TemporaryDirectory() as tmpdir:
            with open(os.path.join(tmpdir, ".clasp.json"), "w", encoding="utf-8") as fh:
                json.dump(
                    {
                        "scriptId": "SCRIPT_OUTREACH",
                        "rootDir": "gas_outreach",
                        "parentId": "SHEET_123",
                    },
                    fh,
                )
            with open(os.path.join(tmpdir, ".claspignore"), "w", encoding="utf-8") as fh:
                fh.write("**/*.md\n")

            def fake_pull_ok(cmd, cwd=None, capture_output=True, text=True):
                with open(os.path.join(cwd, "Code.js"), "w", encoding="utf-8") as fh:
                    fh.write("// live @HEAD\n")
                return subprocess.CompletedProcess(
                    args=cmd, returncode=0, stdout="Pulled", stderr=""
                )

            with mock.patch(
                "scripts.clasp_deploy_utils.subprocess.run", side_effect=fake_pull_ok
            ) as mock_run:
                snap_dir = clasp_deploy_utils.snapshot_clasp_head(cwd=tmpdir)
            try:
                self.assertEqual(mock_run.call_args.args[0][-1:], ["pull"])
                self.assertEqual(mock_run.call_args.kwargs["cwd"], snap_dir)
                with open(os.path.join(snap_dir, ".clasp.json"), encoding="utf-8") as fh:
                    snap_cfg = json.load(fh)
                self.assertEqual(snap_cfg["scriptId"], "SCRIPT_OUTREACH")
                self.assertEqual(snap_cfg["rootDir"], ".")
                self.assertTrue(os.path.isfile(os.path.join(snap_dir, ".claspignore")))
                self.assertTrue(os.path.isfile(os.path.join(snap_dir, "Code.js")))
            finally:
                clasp_deploy_utils.cleanup_head_snapshot(snap_dir)
            self.assertFalse(os.path.exists(snap_dir))

            # Pull failure cleans up temp snapshot dir and aborts before clasp push -f
            versions_ok = subprocess.CompletedProcess(
                args=["clasp"], returncode=0, stdout="~ 10 Versions ~\n10 - prev\n", stderr=""
            )
            deployments_ok = subprocess.CompletedProcess(
                args=["clasp"],
                returncode=0,
                stdout="2 Deployments.\n- AKfycbHEAD @HEAD\n- DEP_123 @10 - prev\n",
                stderr="",
            )
            pull_fail = subprocess.CompletedProcess(
                args=["clasp", "pull"], returncode=1, stdout="", stderr="network error on pull"
            )
            buf = io.StringIO()
            with (
                mock.patch(
                    "scripts.clasp_deploy_utils.subprocess.run",
                    side_effect=[versions_ok, deployments_ok, pull_fail],
                ) as mock_run_fail,
                redirect_stdout(buf),
            ):
                with self.assertRaises(SystemExit) as cm:
                    clasp_deploy_utils.run_clasp_push_and_deploy(
                        cwd=tmpdir,
                        deployment_id="DEP_123",
                    )
            self.assertEqual(cm.exception.code, 1)
            self.assertEqual(mock_run_fail.call_count, 3)
            failed_snap_dir = mock_run_fail.call_args_list[2].kwargs["cwd"]
            self.assertFalse(os.path.exists(failed_snap_dir))
            self.assertIn("aborting before clasp push", buf.getvalue())

    def test_rollback_clasp_deployment_restores_head_and_reports_partial_failures(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            snap_dir = os.path.join(tmpdir, "snap")
            os.makedirs(snap_dir)
            with open(os.path.join(snap_dir, ".clasp.json"), "w", encoding="utf-8") as fh:
                json.dump({"scriptId": "SCRIPT_1", "rootDir": "."}, fh)

            ok_push = subprocess.CompletedProcess(
                args=["clasp", "push", "-f"], returncode=0, stdout="Pushed @HEAD", stderr=""
            )
            ok_deploy = subprocess.CompletedProcess(
                args=["clasp", "deploy"], returncode=0, stdout="Deployed @41", stderr=""
            )
            fail_push = subprocess.CompletedProcess(
                args=["clasp", "push", "-f"], returncode=1, stdout="", stderr="head push error"
            )
            fail_deploy = subprocess.CompletedProcess(
                args=["clasp", "deploy"], returncode=1, stdout="", stderr="deploy rollback error"
            )

            # Both @HEAD and pinned deployment succeed
            buf_ok = io.StringIO()
            with (
                mock.patch(
                    "scripts.clasp_deploy_utils.subprocess.run",
                    side_effect=[ok_push, ok_deploy],
                ) as mock_both,
                redirect_stdout(buf_ok),
            ):
                ok, msg = clasp_deploy_utils.rollback_clasp_deployment(
                    cwd=tmpdir,
                    deployment_id="DEP_PINNED",
                    prior_version=41,
                    reason="health check failed",
                    head_snapshot_dir=snap_dir,
                )
            self.assertTrue(ok)
            self.assertEqual(mock_both.call_count, 2)
            self.assertEqual(mock_both.call_args_list[0].args[0][-2:], ["push", "-f"])
            self.assertEqual(mock_both.call_args_list[0].kwargs["cwd"], snap_dir)
            self.assertEqual(
                mock_both.call_args_list[1].args[0][-7:],
                ["deploy", "-i", "DEP_PINNED", "-V", "41", "-d", "Rollback: health check failed"],
            )
            self.assertIn("Restored @HEAD", msg)
            self.assertIn("@41", msg)

            # @HEAD restore fails, pinned deploy still executes -> partial failure with CRITICAL log
            buf_head_fail = io.StringIO()
            with (
                mock.patch(
                    "scripts.clasp_deploy_utils.subprocess.run",
                    side_effect=[fail_push, ok_deploy],
                ) as mock_partial1,
                redirect_stdout(buf_head_fail),
            ):
                ok_p1, msg_p1 = clasp_deploy_utils.rollback_clasp_deployment(
                    cwd=tmpdir,
                    deployment_id="DEP_PINNED",
                    prior_version=41,
                    head_snapshot_dir=snap_dir,
                )
            self.assertFalse(ok_p1)
            self.assertEqual(mock_partial1.call_count, 2)
            self.assertIn("CRITICAL", msg_p1)
            self.assertIn("head push error", msg_p1)
            self.assertIn("::error::", buf_head_fail.getvalue())

            # @HEAD restore succeeds, pinned deploy fails -> partial failure with CRITICAL log
            buf_dep_fail = io.StringIO()
            with (
                mock.patch(
                    "scripts.clasp_deploy_utils.subprocess.run",
                    side_effect=[ok_push, fail_deploy],
                ) as mock_partial2,
                redirect_stdout(buf_dep_fail),
            ):
                ok_p2, msg_p2 = clasp_deploy_utils.rollback_clasp_deployment(
                    cwd=tmpdir,
                    deployment_id="DEP_PINNED",
                    prior_version=41,
                    head_snapshot_dir=snap_dir,
                )
            self.assertFalse(ok_p2)
            self.assertEqual(mock_partial2.call_count, 2)
            self.assertIn("CRITICAL", msg_p2)
            self.assertIn("deploy rollback error", msg_p2)
            self.assertIn("::error::", buf_dep_fail.getvalue())

    def test_expanded_watched_paths_trigger_change_detection_for_both_targets(self):
        with tempfile.TemporaryDirectory() as tmpdir:

            def git(*args: str) -> str:
                return subprocess.check_output(["git", *args], cwd=tmpdir, text=True).strip()

            git("init")
            git("config", "user.email", "test@example.com")
            git("config", "user.name", "Test")

            for rel_dir in ("gas", "gas_outreach", "scripts", ".github/actions/deploy-clasp"):
                os.makedirs(os.path.join(tmpdir, rel_dir), exist_ok=True)
            for rel, body in (
                ("scripts/clasp_deploy_utils.py", "v1"),
                (".github/actions/deploy-clasp/action.yml", "v1"),
                ("gas/.claspignore", "v1"),
                (".claspignore", "v1"),
            ):
                with open(os.path.join(tmpdir, rel), "w", encoding="utf-8") as fh:
                    fh.write(body)
            git("add", ".")
            git("commit", "-m", "base")
            sha_base = git("rev-parse", "HEAD")

            for rel, expect_backend, expect_outreach in (
                ("scripts/clasp_deploy_utils.py", True, True),
                (".github/actions/deploy-clasp/action.yml", True, True),
                ("gas/.claspignore", True, False),
                (".claspignore", False, True),
            ):
                with open(os.path.join(tmpdir, rel), "w", encoding="utf-8") as fh:
                    fh.write("v2")
                git("add", rel)
                git("commit", "-m", f"update {rel}")
                sha_cur = git("rev-parse", "HEAD")

                should_gas, changed_gas, _ = deploy_gas.detect_gas_changes(
                    event_name="push",
                    current_sha=sha_cur,
                    before_sha=sha_base,
                    repo_dir=tmpdir,
                )
                should_outreach, changed_outreach, _ = deploy_gas_outreach.detect_outreach_changes(
                    event_name="push",
                    current_sha=sha_cur,
                    before_sha=sha_base,
                    repo_dir=tmpdir,
                )
                self.assertEqual(should_gas, expect_backend, msg=f"backend check failed for {rel}")
                self.assertEqual(
                    should_outreach, expect_outreach, msg=f"outreach check failed for {rel}"
                )
                if expect_backend:
                    self.assertIn(rel, changed_gas)
                if expect_outreach:
                    self.assertIn(rel, changed_outreach)
                sha_base = sha_cur

    def test_find_last_successful_deploy_sha_reports_lookup_statuses(self):
        marker_step = deploy_gas_outreach.MISSING_SECRETS_MARKER_STEP

        # Empty repo -> not_found
        self.assertEqual(
            clasp_deploy_utils._find_last_successful_deploy_sha(repo=""),
            (None, "not_found"),
        )

        # Runs API HTTP/network error -> api_error
        with (
            mock.patch(
                "scripts.clasp_deploy_utils.urllib.request.urlopen",
                return_value=_FakeResponse(503, "unavailable"),
            ),
            redirect_stdout(io.StringIO()),
        ):
            self.assertEqual(
                clasp_deploy_utils._find_last_successful_deploy_sha(
                    repo="shahakz11/FootyArcade",
                    job_name=deploy_gas.DEPLOY_JOB_NAME,
                ),
                (None, "api_error"),
            )

        # Jobs API error -> api_error
        def fake_jobs_error(req, timeout=15):
            if "/jobs" in req.full_url:
                raise urllib.error.URLError("timeout")
            return _FakeResponse(
                200,
                json.dumps(
                    {
                        "workflow_runs": [
                            {"id": 2001, "event": "push", "conclusion": "success", "head_sha": "a1"}
                        ]
                    }
                ),
            )

        with (
            mock.patch(
                "scripts.clasp_deploy_utils.urllib.request.urlopen", side_effect=fake_jobs_error
            ),
            redirect_stdout(io.StringIO()),
        ):
            self.assertEqual(
                clasp_deploy_utils._find_last_successful_deploy_sha(
                    repo="shahakz11/FootyArcade",
                    job_name=deploy_gas.DEPLOY_JOB_NAME,
                ),
                (None, "api_error"),
            )

        # Empty workflow_runs -> not_found
        with mock.patch(
            "scripts.clasp_deploy_utils.urllib.request.urlopen",
            side_effect=_make_actions_api_urlopen([], {}),
        ):
            self.assertEqual(
                clasp_deploy_utils._find_last_successful_deploy_sha(
                    repo="shahakz11/FootyArcade",
                    job_name=deploy_gas.DEPLOY_JOB_NAME,
                ),
                (None, "not_found"),
            )

        # Lookback exhausted after MAX_WORKFLOW_RUNS_TO_INSPECT successful runs without a valid watermark -> lookback_exhausted
        exhausted_runs = [
            {"id": 3000 - i, "event": "push", "conclusion": "success", "head_sha": f"sha_{i}"}
            for i in range(12)
        ]
        exhausted_jobs = {
            3000 - i: [
                {
                    "name": deploy_gas.DEPLOY_JOB_NAME,
                    "conclusion": "success" if i == 11 else "failure",
                }
            ]
            for i in range(12)
        }
        recorded_urls: list[str] = []
        with mock.patch(
            "scripts.clasp_deploy_utils.urllib.request.urlopen",
            side_effect=_make_actions_api_urlopen(exhausted_runs, exhausted_jobs, recorded_urls),
        ):
            self.assertEqual(
                clasp_deploy_utils._find_last_successful_deploy_sha(
                    repo="shahakz11/FootyArcade",
                    job_name=deploy_gas.DEPLOY_JOB_NAME,
                ),
                (None, "lookback_exhausted"),
            )
        self.assertEqual(
            len([u for u in recorded_urls if "/jobs" in u]),
            clasp_deploy_utils.MAX_WORKFLOW_RUNS_TO_INSPECT,
        )

        # Fewer than 10 runs with blocked skip and no prior valid deploy -> blocked_without_watermark
        blocked_runs = [
            {"id": 4002, "event": "push", "conclusion": "success", "head_sha": "sha_b2"},
            {"id": 4001, "event": "push", "conclusion": "success", "head_sha": "sha_b1"},
        ]
        blocked_jobs = {
            run["id"]: [
                {
                    "name": clasp_deploy_utils.DETECT_CHANGES_JOB_NAME,
                    "conclusion": "success",
                    "steps": [{"name": marker_step, "conclusion": "success"}],
                },
                {"name": deploy_gas_outreach.DEPLOY_JOB_NAME, "conclusion": "skipped"},
            ]
            for run in blocked_runs
        }
        with mock.patch(
            "scripts.clasp_deploy_utils.urllib.request.urlopen",
            side_effect=_make_actions_api_urlopen(blocked_runs, blocked_jobs),
        ):
            self.assertEqual(
                clasp_deploy_utils._find_last_successful_deploy_sha(
                    repo="shahakz11/FootyArcade",
                    job_name=deploy_gas_outreach.DEPLOY_JOB_NAME,
                    blocked_skip_step_name=marker_step,
                ),
                (None, "blocked_without_watermark"),
            )

    def test_fail_closed_when_lookback_exhausted_or_blocked_without_watermark(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            sha_initial, sha_backend, sha_outreach, sha_frontend = _init_combined_repo(tmpdir)
            marker_step = deploy_gas_outreach.MISSING_SECRETS_MARKER_STEP

            # 10 consecutive successful runs without a valid backend watermark -> resolve_push_base_sha & detect_target_changes fail closed
            failed_runs = [
                {"id": 5000 - i, "event": "push", "conclusion": "success", "head_sha": sha_outreach}
                for i in range(clasp_deploy_utils.MAX_WORKFLOW_RUNS_TO_INSPECT)
            ]
            failed_jobs = {
                run["id"]: [{"name": deploy_gas.DEPLOY_JOB_NAME, "conclusion": "failure"}]
                for run in failed_runs
            }
            for event_name, auto_detect in (
                ("push", ""),
                ("schedule", ""),
                ("workflow_dispatch", "true"),
            ):
                with (
                    mock.patch(
                        "scripts.clasp_deploy_utils.urllib.request.urlopen",
                        side_effect=_make_actions_api_urlopen(failed_runs, failed_jobs),
                    ),
                    redirect_stdout(io.StringIO()),
                ):
                    should_deploy, changed, source = clasp_deploy_utils.detect_target_changes(
                        event_name=event_name,
                        watched_paths=deploy_gas.GAS_WATCHED_PATHS,
                        current_sha=sha_frontend,
                        before_sha=sha_outreach,
                        dispatch_flag="false",
                        auto_detect_gas=auto_detect,
                        repo="shahakz11/FootyArcade",
                        token="ghs_test",
                        repo_dir=tmpdir,
                        job_name=deploy_gas.DEPLOY_JOB_NAME,
                    )
                self.assertTrue(should_deploy, msg=f"Expected fail-closed for {event_name}")
                self.assertEqual(changed, [])
                self.assertEqual(source, "watermark_lookback_exhausted")

            # Fewer than 10 runs with blocked skip and no prior deploy -> fail closed
            blocked_runs = [
                {"id": 5102, "event": "push", "conclusion": "success", "head_sha": sha_outreach},
                {"id": 5101, "event": "push", "conclusion": "success", "head_sha": sha_backend},
            ]
            blocked_jobs = {
                run["id"]: [
                    {
                        "name": clasp_deploy_utils.DETECT_CHANGES_JOB_NAME,
                        "conclusion": "success",
                        "steps": [{"name": marker_step, "conclusion": "success"}],
                    },
                    {"name": deploy_gas_outreach.DEPLOY_JOB_NAME, "conclusion": "skipped"},
                ]
                for run in blocked_runs
            }
            with (
                mock.patch(
                    "scripts.clasp_deploy_utils.urllib.request.urlopen",
                    side_effect=_make_actions_api_urlopen(blocked_runs, blocked_jobs),
                ),
                redirect_stdout(io.StringIO()),
            ):
                base_sha, base_source = clasp_deploy_utils.resolve_push_base_sha(
                    current_sha=sha_frontend,
                    before_sha=sha_outreach,
                    repo="shahakz11/FootyArcade",
                    token="ghs_test",
                    repo_dir=tmpdir,
                    job_name=deploy_gas_outreach.DEPLOY_JOB_NAME,
                    blocked_skip_step_name=marker_step,
                )
            self.assertIsNone(base_sha)
            self.assertEqual(base_source, "watermark_lookback_exhausted")

            # not_found (0 runs) still falls back to event_before
            with mock.patch(
                "scripts.clasp_deploy_utils.urllib.request.urlopen",
                side_effect=_make_actions_api_urlopen([], {}),
            ):
                should_nf, changed_nf, source_nf = clasp_deploy_utils.detect_target_changes(
                    event_name="push",
                    watched_paths=deploy_gas_outreach.OUTREACH_WATCHED_PATHS,
                    current_sha=sha_frontend,
                    before_sha=sha_outreach,
                    repo="shahakz11/FootyArcade",
                    token="ghs_test",
                    repo_dir=tmpdir,
                    job_name=deploy_gas_outreach.DEPLOY_JOB_NAME,
                    blocked_skip_step_name=marker_step,
                )
            self.assertFalse(should_nf)
            self.assertEqual(changed_nf, [])
            self.assertEqual(source_nf, "event_before")

            # Recovery once a deploy succeeds -> normal diffing resumes
            recovered_runs = [
                {"id": 5200, "event": "push", "conclusion": "success", "head_sha": sha_outreach},
                *blocked_runs,
            ]
            recovered_jobs = {
                5200: [
                    {
                        "name": clasp_deploy_utils.DETECT_CHANGES_JOB_NAME,
                        "conclusion": "success",
                        "steps": [{"name": marker_step, "conclusion": "skipped"}],
                    },
                    {"name": deploy_gas_outreach.DEPLOY_JOB_NAME, "conclusion": "success"},
                ],
                **blocked_jobs,
            }
            with mock.patch(
                "scripts.clasp_deploy_utils.urllib.request.urlopen",
                side_effect=_make_actions_api_urlopen(recovered_runs, recovered_jobs),
            ):
                should_rec, changed_rec, source_rec = clasp_deploy_utils.detect_target_changes(
                    event_name="push",
                    watched_paths=deploy_gas_outreach.OUTREACH_WATCHED_PATHS,
                    current_sha=sha_frontend,
                    before_sha=sha_outreach,
                    repo="shahakz11/FootyArcade",
                    token="ghs_test",
                    repo_dir=tmpdir,
                    job_name=deploy_gas_outreach.DEPLOY_JOB_NAME,
                    blocked_skip_step_name=marker_step,
                )
            self.assertFalse(should_rec)
            self.assertEqual(changed_rec, [])
            self.assertEqual(source_rec, "last_successful_deploy")

    def test_twenty_six_cancelled_and_failed_runs_ahead_of_success_resolves_watermark(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            _, _, sha_outreach, sha_frontend = _init_combined_repo(tmpdir)
            streak_runs = [
                {
                    "id": 6100 - i,
                    "event": "push",
                    "conclusion": "cancelled" if i % 2 == 0 else "failure",
                    "head_sha": sha_frontend,
                }
                for i in range(26)
            ]
            green_run = {
                "id": 6000,
                "event": "push",
                "conclusion": "success",
                "head_sha": sha_outreach,
            }
            runs = [*streak_runs, green_run]
            jobs_by_run = {
                6000: [
                    {"name": deploy_gas.DEPLOY_JOB_NAME, "conclusion": "success"},
                    {"name": deploy_gas_outreach.DEPLOY_JOB_NAME, "conclusion": "success"},
                ],
            }

            backend_urls: list[str] = []
            with mock.patch(
                "scripts.clasp_deploy_utils.urllib.request.urlopen",
                side_effect=_make_actions_api_urlopen(runs, jobs_by_run, backend_urls),
            ):
                should_gas, changed_gas, source_gas = deploy_gas.detect_gas_changes(
                    event_name="push",
                    current_sha=sha_frontend,
                    before_sha=sha_outreach,
                    repo="shahakz11/FootyArcade",
                    token="ghs_test",
                    branch="main",
                    current_run_id="6200",
                    repo_dir=tmpdir,
                )
            self.assertFalse(should_gas)
            self.assertEqual(changed_gas, [])
            self.assertEqual(source_gas, "last_successful_deploy")
            self.assertIn("status=success", backend_urls[0])
            backend_jobs_calls = [u for u in backend_urls if "/jobs" in u]
            self.assertEqual(
                backend_jobs_calls,
                [
                    "https://api.github.com/repos/shahakz11/FootyArcade/actions/runs/6000/jobs?per_page=100"
                ],
            )

            outreach_urls: list[str] = []
            with mock.patch(
                "scripts.clasp_deploy_utils.urllib.request.urlopen",
                side_effect=_make_actions_api_urlopen(runs, jobs_by_run, outreach_urls),
            ):
                should_outreach, changed_outreach, source_outreach = (
                    deploy_gas_outreach.detect_outreach_changes(
                        event_name="push",
                        current_sha=sha_frontend,
                        before_sha=sha_outreach,
                        repo="shahakz11/FootyArcade",
                        token="ghs_test",
                        branch="main",
                        current_run_id="6200",
                        repo_dir=tmpdir,
                    )
                )
            self.assertFalse(should_outreach)
            self.assertEqual(changed_outreach, [])
            self.assertEqual(source_outreach, "last_successful_deploy")
            self.assertIn("status=success", outreach_urls[0])
            outreach_jobs_calls = [u for u in outreach_urls if "/jobs" in u]
            self.assertEqual(
                outreach_jobs_calls,
                [
                    "https://api.github.com/repos/shahakz11/FootyArcade/actions/runs/6000/jobs?per_page=100"
                ],
            )

    def test_pagination_resolves_deploy_watermark_beyond_first_page_of_disallowed_events(self):
        per_page = clasp_deploy_utils.WORKFLOW_RUNS_PER_PAGE
        page1_runs = [
            {
                "id": 7100 - i,
                "event": "pull_request",
                "conclusion": "success",
                "head_sha": f"sha_pr_{i}",
            }
            for i in range(per_page)
        ]
        page2_runs = [
            {
                "id": 7000,
                "event": "push",
                "conclusion": "success",
                "head_sha": "sha_page2_deploy",
            }
        ]
        runs = [*page1_runs, *page2_runs]
        jobs_by_run = {
            7000: [{"name": deploy_gas.DEPLOY_JOB_NAME, "conclusion": "success"}],
        }

        recorded_urls: list[str] = []
        with mock.patch(
            "scripts.clasp_deploy_utils.urllib.request.urlopen",
            side_effect=_make_actions_api_urlopen(runs, jobs_by_run, recorded_urls),
        ):
            sha = clasp_deploy_utils.fetch_last_successful_deploy_sha(
                repo="shahakz11/FootyArcade",
                token="ghs_test",
                job_name=deploy_gas.DEPLOY_JOB_NAME,
            )
        self.assertEqual(sha, "sha_page2_deploy")
        list_calls = [u for u in recorded_urls if "/workflows/" in u]
        jobs_calls = [u for u in recorded_urls if "/jobs" in u]
        self.assertEqual(len(list_calls), 2)
        self.assertIn("page=1", list_calls[0])
        self.assertIn("page=2", list_calls[1])
        self.assertEqual(len(jobs_calls), 1)
        self.assertIn("/actions/runs/7000/jobs", jobs_calls[0])

        # Workflow-level lookup (no job_name) also paginates past disallowed events
        wf_urls: list[str] = []
        with mock.patch(
            "scripts.clasp_deploy_utils.urllib.request.urlopen",
            side_effect=_make_actions_api_urlopen(runs, jobs_by_run, wf_urls),
        ):
            wf_sha = clasp_deploy_utils.fetch_last_successful_deploy_sha(
                repo="shahakz11/FootyArcade",
                token="ghs_test",
            )
        self.assertEqual(wf_sha, "sha_page2_deploy")
        self.assertEqual(len(wf_urls), 2)

    def test_pagination_stops_at_max_workflow_run_pages_on_disallowed_events(self):
        per_page = clasp_deploy_utils.WORKFLOW_RUNS_PER_PAGE
        max_pages = clasp_deploy_utils.MAX_WORKFLOW_RUN_PAGES
        total_pr_runs = per_page * (max_pages + 2)
        runs = [
            {
                "id": 9000 - i,
                "event": "pull_request",
                "conclusion": "success",
                "head_sha": f"sha_pr_{i}",
            }
            for i in range(total_pr_runs)
        ]
        runs.append(
            {
                "id": 1,
                "event": "push",
                "conclusion": "success",
                "head_sha": "sha_beyond_cap",
            }
        )
        jobs_by_run = {1: [{"name": deploy_gas.DEPLOY_JOB_NAME, "conclusion": "success"}]}

        recorded_urls: list[str] = []
        with mock.patch(
            "scripts.clasp_deploy_utils.urllib.request.urlopen",
            side_effect=_make_actions_api_urlopen(runs, jobs_by_run, recorded_urls),
        ):
            sha, status = clasp_deploy_utils._find_last_successful_deploy_sha(
                repo="shahakz11/FootyArcade",
                token="ghs_test",
                job_name=deploy_gas.DEPLOY_JOB_NAME,
                max_pages=99,
            )
        self.assertIsNone(sha)
        self.assertEqual(status, "not_found")
        list_calls = [u for u in recorded_urls if "/workflows/" in u]
        jobs_calls = [u for u in recorded_urls if "/jobs" in u]
        self.assertEqual(len(list_calls), max_pages)
        self.assertEqual(jobs_calls, [])

    def test_pagination_exhaustion_across_pages_fails_closed(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            _, _, sha_outreach, sha_frontend = _init_combined_repo(tmpdir)
            marker_step = deploy_gas_outreach.MISSING_SECRETS_MARKER_STEP
            per_page = clasp_deploy_utils.WORKFLOW_RUNS_PER_PAGE
            # Page 1: 25 pull_request runs + 5 blocked outreach runs
            page1_pr = [
                {
                    "id": 8500 - i,
                    "event": "pull_request",
                    "conclusion": "success",
                    "head_sha": sha_frontend,
                }
                for i in range(per_page - 5)
            ]
            page1_blocked = [
                {
                    "id": 8400 - i,
                    "event": "push",
                    "conclusion": "success",
                    "head_sha": sha_frontend,
                }
                for i in range(5)
            ]
            # Page 2: 5 more blocked outreach runs + 1 valid deploy run (11th eligible run)
            page2_blocked = [
                {
                    "id": 8300 - i,
                    "event": "push",
                    "conclusion": "success",
                    "head_sha": sha_frontend,
                }
                for i in range(5)
            ]
            page2_valid = [
                {
                    "id": 8200,
                    "event": "push",
                    "conclusion": "success",
                    "head_sha": sha_outreach,
                }
            ]
            runs = [*page1_pr, *page1_blocked, *page2_blocked, *page2_valid]
            jobs_by_run = {
                run["id"]: [
                    {
                        "name": clasp_deploy_utils.DETECT_CHANGES_JOB_NAME,
                        "conclusion": "success",
                        "steps": [{"name": marker_step, "conclusion": "success"}],
                    },
                    {"name": deploy_gas_outreach.DEPLOY_JOB_NAME, "conclusion": "skipped"},
                ]
                for run in (*page1_blocked, *page2_blocked)
            }
            jobs_by_run[8200] = [
                {
                    "name": clasp_deploy_utils.DETECT_CHANGES_JOB_NAME,
                    "conclusion": "success",
                    "steps": [{"name": marker_step, "conclusion": "skipped"}],
                },
                {"name": deploy_gas_outreach.DEPLOY_JOB_NAME, "conclusion": "success"},
            ]

            recorded_urls: list[str] = []
            with (
                mock.patch(
                    "scripts.clasp_deploy_utils.urllib.request.urlopen",
                    side_effect=_make_actions_api_urlopen(runs, jobs_by_run, recorded_urls),
                ),
                redirect_stdout(io.StringIO()),
            ):
                should_deploy, changed, source = deploy_gas_outreach.detect_outreach_changes(
                    event_name="push",
                    current_sha=sha_frontend,
                    before_sha=sha_outreach,
                    repo="shahakz11/FootyArcade",
                    token="ghs_test",
                    branch="main",
                    repo_dir=tmpdir,
                )
            self.assertTrue(should_deploy)
            self.assertEqual(changed, [])
            self.assertEqual(source, "watermark_lookback_exhausted")
            jobs_calls = [u for u in recorded_urls if "/jobs" in u]
            self.assertEqual(len(jobs_calls), clasp_deploy_utils.MAX_WORKFLOW_RUNS_TO_INSPECT)
            self.assertNotIn("/actions/runs/8200/jobs", jobs_calls)


if __name__ == "__main__":
    unittest.main()
