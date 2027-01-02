import contextlib
import io
import json
import os
import pathlib
import re
import subprocess
import tempfile
import unittest
import urllib.error
from contextlib import redirect_stdout
from unittest import mock

import scripts.deploy_gas_outreach as deploy_gas_outreach
import scripts.reconcile_outreach_sheets as reconcile_outreach_sheets

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WORKFLOW_PATH = os.path.join(ROOT_DIR, ".github", "workflows", "deploy.yml")
OUTREACH_README_PATH = os.path.join(ROOT_DIR, "gas_outreach", "README.md")
OUTREACH_MANIFEST_PATH = os.path.join(ROOT_DIR, "gas_outreach", "appsscript.json")


class _FakeResponse:
    def __init__(self, status, body):
        self.status = status
        self._body = body.encode("utf-8")

    def read(self):
        return self._body

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False


def _make_actions_api_urlopen(runs, jobs_by_run_id):
    def _fake_urlopen(req, timeout=15):
        url = req.full_url
        if "/actions/runs/" in url and "/jobs" in url:
            run_id = int(url.split("/actions/runs/", 1)[1].split("/jobs", 1)[0])
            return _FakeResponse(200, json.dumps({"jobs": jobs_by_run_id.get(run_id, [])}))
        return _FakeResponse(200, json.dumps({"workflow_runs": runs}))

    return _fake_urlopen


class TestDeployGasOutreachScript(unittest.TestCase):
    def test_validate_clasp_config_accepts_root_outreach_config(self):
        root_clasp = os.path.join(ROOT_DIR, ".clasp.json")
        cfg = deploy_gas_outreach.validate_clasp_config(root_clasp)
        self.assertEqual(cfg["scriptId"], deploy_gas_outreach.EXPECTED_SCRIPT_ID)
        self.assertEqual(cfg["rootDir"], deploy_gas_outreach.EXPECTED_ROOT_DIR)

    def test_validate_clasp_config_rejects_backend_script_id(self):
        backend_clasp = os.path.join(ROOT_DIR, "gas", ".clasp.json")
        with self.assertRaises(RuntimeError) as cm:
            deploy_gas_outreach.validate_clasp_config(backend_clasp)
        self.assertIn("Unexpected scriptId", str(cm.exception))

    def test_validate_clasp_config_rejects_wrong_root_dir(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            bad_clasp = os.path.join(tmpdir, ".clasp.json")
            with open(bad_clasp, "w", encoding="utf-8") as fh:
                json.dump(
                    {
                        "scriptId": deploy_gas_outreach.EXPECTED_SCRIPT_ID,
                        "rootDir": "gas",
                    },
                    fh,
                )
            with self.assertRaises(RuntimeError) as cm:
                deploy_gas_outreach.validate_clasp_config(bad_clasp)
            self.assertIn("Unexpected rootDir", str(cm.exception))

    def test_validate_appsscript_manifest_accepts_current_manifest_with_all_nine_scopes(self):
        manifest = deploy_gas_outreach.validate_appsscript_manifest(OUTREACH_MANIFEST_PATH)
        self.assertEqual(len(deploy_gas_outreach.REQUIRED_OAUTH_SCOPES), 9)
        for scope in deploy_gas_outreach.REQUIRED_OAUTH_SCOPES:
            self.assertIn(scope, manifest["oauthScopes"])

    def test_validate_appsscript_manifest_rejects_missing_each_required_scope(self):
        with open(OUTREACH_MANIFEST_PATH, encoding="utf-8") as fh:
            full_manifest = json.load(fh)
        full_scopes = list(full_manifest["oauthScopes"])
        self.assertEqual(set(full_scopes), set(deploy_gas_outreach.REQUIRED_OAUTH_SCOPES))

        for omitted_scope in deploy_gas_outreach.REQUIRED_OAUTH_SCOPES:
            with self.subTest(omitted_scope=omitted_scope):
                with tempfile.TemporaryDirectory() as tmpdir:
                    bad_manifest = os.path.join(tmpdir, "appsscript.json")
                    with open(bad_manifest, "w", encoding="utf-8") as fh:
                        json.dump(
                            {"oauthScopes": [s for s in full_scopes if s != omitted_scope]},
                            fh,
                        )
                    with self.assertRaises(RuntimeError) as cm:
                        deploy_gas_outreach.validate_appsscript_manifest(bad_manifest)
                    self.assertIn(omitted_scope, str(cm.exception))

    def test_dry_run_fails_fast_when_newly_required_oauth_scope_is_missing(self):
        with open(OUTREACH_MANIFEST_PATH, encoding="utf-8") as fh:
            full_manifest = json.load(fh)
        with tempfile.TemporaryDirectory() as tmpdir:
            bad_manifest = os.path.join(tmpdir, "appsscript.json")
            with open(bad_manifest, "w", encoding="utf-8") as fh:
                json.dump(
                    {
                        "oauthScopes": [
                            s
                            for s in full_manifest["oauthScopes"]
                            if s != "https://www.googleapis.com/auth/gmail.compose"
                        ]
                    },
                    fh,
                )
            buf = io.StringIO()
            with (
                mock.patch.object(deploy_gas_outreach, "APPSSCRIPT_JSON", bad_manifest),
                mock.patch("scripts.clasp_deploy_utils.subprocess.run") as mock_run,
                redirect_stdout(buf),
            ):
                with self.assertRaises(SystemExit) as cm:
                    deploy_gas_outreach.main(["--dry-run"])
            self.assertEqual(cm.exception.code, 1)
            self.assertIn("gmail.compose", buf.getvalue())
            mock_run.assert_not_called()

    def test_verify_outreach_webapp_retries_transient_errors_and_fails_fast_on_unauthorized(self):
        transient_sequence = [
            urllib.error.HTTPError(
                "https://example.invalid/exec", 429, "Too Many Requests", {}, io.BytesIO(b"")
            ),
            urllib.error.URLError("connection reset"),
            _FakeResponse(200, "<!DOCTYPE html><html><body>Temporary Google Error</body></html>"),
            _FakeResponse(
                200,
                json.dumps(
                    {
                        "status": "ok",
                        "domains": ["fotmob.com"],
                        "emails": ["press@fotmob.com"],
                    }
                ),
            ),
        ]
        with (
            mock.patch(
                "scripts.deploy_gas_outreach.urllib.request.urlopen",
                side_effect=transient_sequence,
            ) as mock_open,
            mock.patch("scripts.gas_http_client.time.sleep") as mock_sleep,
        ):
            ok, msg = deploy_gas_outreach.verify_outreach_webapp(
                "https://example.invalid/exec",
                "secret-outreach-token",
            )
        self.assertTrue(ok)
        self.assertIn("domains=1", msg)
        self.assertEqual(mock_open.call_count, 4)
        self.assertEqual(mock_sleep.call_count, 3)

        # Non-retryable unauthorized payload and HTTP 401/403 fail fast without sleeping
        for case in (
            _FakeResponse(200, json.dumps({"status": "unauthorized", "message": "Bad token"})),
            urllib.error.HTTPError(
                "https://example.invalid/exec", 401, "Unauthorized", {}, io.BytesIO(b"")
            ),
            urllib.error.HTTPError(
                "https://example.invalid/exec", 403, "Forbidden", {}, io.BytesIO(b"")
            ),
        ):
            with self.subTest(case=case):
                with (
                    mock.patch(
                        "scripts.deploy_gas_outreach.urllib.request.urlopen",
                        side_effect=[case],
                    ) as mock_perm,
                    mock.patch("scripts.gas_http_client.time.sleep") as mock_sleep_perm,
                ):
                    ok_perm, msg_perm = deploy_gas_outreach.verify_outreach_webapp(
                        "https://example.invalid/exec",
                        "secret-outreach-token",
                    )
                self.assertFalse(ok_perm)
                self.assertNotIn("secret-outreach-token", msg_perm)
                self.assertEqual(mock_perm.call_count, 1)
                mock_sleep_perm.assert_not_called()

    def test_dry_run_exits_zero_without_running_clasp(self):
        with mock.patch("scripts.clasp_deploy_utils.subprocess.run") as mock_run:
            buf = io.StringIO()
            with redirect_stdout(buf):
                with self.assertRaises(SystemExit) as cm:
                    deploy_gas_outreach.main(["--dry-run"])
            self.assertEqual(cm.exception.code, 0)
            self.assertIn("Dry Run", buf.getvalue())
            mock_run.assert_not_called()

    def test_live_deploy_runs_push_deploy_and_smoke_test(self):
        versions_ok = subprocess.CompletedProcess(
            args=["clasp"], returncode=0, stdout="~ 12 Versions ~\n12 - Prev\n", stderr=""
        )
        deployments_ok = subprocess.CompletedProcess(
            args=["clasp"],
            returncode=0,
            stdout="2 Deployments.\n- AKfycbHEAD @HEAD\n- AKfycbOutreachDeploy123 @12 - Prev\n",
            stderr="",
        )
        fake_ok = subprocess.CompletedProcess(
            args=["clasp"], returncode=0, stdout="Deployed successfully.", stderr=""
        )
        captured_req = {}

        def fake_urlopen(req, timeout=20):
            captured_req["url"] = req.full_url
            captured_req["body"] = json.loads(req.data.decode("utf-8"))
            captured_req["timeout"] = timeout
            return _FakeResponse(
                200,
                json.dumps(
                    {
                        "status": "ok",
                        "action": "list_existing_domains",
                        "domains": ["fotmob.com"],
                        "emails": ["press@fotmob.com"],
                    }
                ),
            )

        env = {
            "OUTREACH_DEPLOYMENT_ID": "AKfycbOutreachDeploy123",
            "OUTREACH_WEBAPP_URL": "https://script.google.com/macros/s/AKfycbOutreachDeploy123/exec",
            "OUTREACH_API_TOKEN": "super-secret-outreach-token",
        }
        with (
            mock.patch.dict(os.environ, env, clear=False),
            mock.patch(
                "scripts.clasp_deploy_utils.subprocess.run",
                side_effect=[versions_ok, deployments_ok, fake_ok, fake_ok, fake_ok],
            ) as mock_run,
            mock.patch(
                "scripts.deploy_gas_outreach.urllib.request.urlopen", side_effect=fake_urlopen
            ),
        ):
            buf = io.StringIO()
            with redirect_stdout(buf):
                deploy_gas_outreach.main(["--description", "CI deploy abc123"])

        self.assertEqual(mock_run.call_count, 5)
        _, _, pull_call, push_call, deploy_call = mock_run.call_args_list
        self.assertEqual(pull_call.args[0][-1:], ["pull"])
        self.assertFalse(os.path.exists(pull_call.kwargs["cwd"]))
        self.assertEqual(push_call.args[0][-2:], ["push", "-f"])
        self.assertEqual(push_call.kwargs["cwd"], deploy_gas_outreach.ROOT_DIR)
        self.assertEqual(
            deploy_call.args[0][-5:],
            ["deploy", "-i", "AKfycbOutreachDeploy123", "-d", "CI deploy abc123"],
        )
        self.assertEqual(deploy_call.kwargs["cwd"], deploy_gas_outreach.ROOT_DIR)
        self.assertEqual(
            captured_req["url"],
            "https://script.google.com/macros/s/AKfycbOutreachDeploy123/exec",
        )
        self.assertEqual(
            captured_req["body"],
            {"action": "list_existing_domains", "token": "super-secret-outreach-token"},
        )
        self.assertNotIn("super-secret-outreach-token", buf.getvalue())

    def test_live_deploy_rolls_back_and_exits_nonzero_when_smoke_test_fails(self):
        versions_ok = subprocess.CompletedProcess(
            args=["clasp"], returncode=0, stdout="~ 18 Versions ~\n18 - Prev\n", stderr=""
        )
        deployments_ok = subprocess.CompletedProcess(
            args=["clasp"],
            returncode=0,
            stdout="2 Deployments.\n- AKfycbHEAD @HEAD\n- AKfycbOutreachDeploy123 @18 - Prev\n",
            stderr="",
        )
        fake_ok = subprocess.CompletedProcess(args=["clasp"], returncode=0, stdout="OK", stderr="")
        env = {
            "OUTREACH_DEPLOYMENT_ID": "AKfycbOutreachDeploy123",
            "OUTREACH_WEBAPP_URL": "https://script.google.com/macros/s/AKfycbOutreachDeploy123/exec",
            "OUTREACH_API_TOKEN": "secret-token-should-not-leak",
        }
        with (
            mock.patch.dict(os.environ, env, clear=False),
            mock.patch(
                "scripts.clasp_deploy_utils.subprocess.run",
                side_effect=[
                    versions_ok,
                    deployments_ok,
                    fake_ok,
                    fake_ok,
                    fake_ok,
                    fake_ok,
                    fake_ok,
                ],
            ) as mock_run,
            mock.patch(
                "scripts.deploy_gas_outreach.urllib.request.urlopen",
                return_value=_FakeResponse(200, json.dumps({"status": "unauthorized"})),
            ),
        ):
            buf = io.StringIO()
            with redirect_stdout(buf):
                with self.assertRaises(SystemExit) as cm:
                    deploy_gas_outreach.main([])
            self.assertEqual(cm.exception.code, 1)
            self.assertEqual(mock_run.call_count, 7)
            snapshot_dir = mock_run.call_args_list[2].kwargs["cwd"]
            self.assertEqual(mock_run.call_args_list[2].args[0][-1:], ["pull"])
            restore_head_call = mock_run.call_args_list[5]
            self.assertEqual(restore_head_call.args[0][-2:], ["push", "-f"])
            self.assertEqual(restore_head_call.kwargs["cwd"], snapshot_dir)
            rollback_cmd = mock_run.call_args_list[6].args[0]
            self.assertEqual(
                rollback_cmd[-7:],
                [
                    "deploy",
                    "-i",
                    "AKfycbOutreachDeploy123",
                    "-V",
                    "18",
                    "-d",
                    "Rollback: outreach smoke test failed",
                ],
            )
            self.assertFalse(os.path.exists(snapshot_dir))
            self.assertIn("smoke test failed", buf.getvalue())
            self.assertIn("Restored @HEAD", buf.getvalue())
            self.assertIn("Rolled back", buf.getvalue())
            self.assertNotIn("secret-token-should-not-leak", buf.getvalue())
            self.assertNotIn("secret-token-should-not-leak", str(rollback_cmd))

    def test_version_cap_blocks_outreach_deploy_at_195_and_supports_override(self):
        versions_195 = subprocess.CompletedProcess(
            args=["clasp"], returncode=0, stdout="~ 195 Versions ~\n195 - Cap\n", stderr=""
        )
        env = {
            "OUTREACH_DEPLOYMENT_ID": "AKfycbOutreachDeploy123",
            "OUTREACH_WEBAPP_URL": "https://script.google.com/macros/s/AKfycbOutreachDeploy123/exec",
            "OUTREACH_API_TOKEN": "secret-token",
        }
        buf = io.StringIO()
        with (
            mock.patch.dict(os.environ, env, clear=False),
            mock.patch(
                "scripts.clasp_deploy_utils.subprocess.run", side_effect=[versions_195]
            ) as mock_run,
            redirect_stdout(buf),
        ):
            with self.assertRaises(SystemExit) as cm:
                deploy_gas_outreach.main([])
        self.assertEqual(cm.exception.code, 1)
        self.assertEqual(mock_run.call_count, 1)
        self.assertIn("195/200", buf.getvalue())

    def test_root_claspignore_and_expanded_outreach_watched_paths(self):
        root_ignore = os.path.join(ROOT_DIR, ".claspignore")
        self.assertTrue(os.path.isfile(root_ignore))
        with open(root_ignore, encoding="utf-8") as fh:
            content = fh.read()
        for pattern in ("README.md", "**/*.md", "**/*.bak", "**/*.tmp", "**/.*"):
            self.assertIn(pattern, content)

        self.assertEqual(
            deploy_gas_outreach.OUTREACH_WATCHED_PATHS,
            (
                "gas_outreach/",
                ".clasp.json",
                ".claspignore",
                "scripts/deploy_gas_outreach.py",
                "scripts/reconcile_outreach_sheets.py",
                "scripts/clasp_deploy_utils.py",
                ".github/actions/deploy-clasp/action.yml",
                "outreach_english_leads.csv",
                "outreach_spanish_leads.csv",
                "outreach_portuguese_leads.csv",
            ),
        )

    def test_live_deploy_exits_nonzero_when_deployment_id_or_token_missing(self):
        with (
            mock.patch.dict(
                os.environ,
                {
                    "OUTREACH_DEPLOYMENT_ID": "",
                    "OUTREACH_WEBAPP_URL": "",
                    "OUTREACH_API_TOKEN": "",
                },
                clear=False,
            ),
            mock.patch("scripts.clasp_deploy_utils.subprocess.run") as mock_run,
        ):
            buf = io.StringIO()
            with redirect_stdout(buf):
                with self.assertRaises(SystemExit) as cm:
                    deploy_gas_outreach.main([])
            self.assertEqual(cm.exception.code, 1)
            mock_run.assert_not_called()

    def test_resolve_deployment_id_falls_back_to_webapp_url(self):
        self.assertEqual(
            deploy_gas_outreach.resolve_deployment_id(
                "", "https://script.google.com/macros/s/AKfycbFallbackId/exec"
            ),
            "AKfycbFallbackId",
        )
        self.assertEqual(
            deploy_gas_outreach.resolve_webapp_url("", "AKfycbOnlyId"),
            "https://script.google.com/macros/s/AKfycbOnlyId/exec",
        )

    def test_build_clasp_cmd_prefers_local_bin_and_falls_back_to_pinned_npx(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            fallback_cmd = deploy_gas_outreach.build_clasp_cmd(["push", "-f"], root_dir=tmpdir)
            self.assertEqual(
                fallback_cmd,
                [
                    "npx",
                    "--yes",
                    f"@google/clasp@{deploy_gas_outreach.CLASP_VERSION}",
                    "push",
                    "-f",
                ],
            )

            bin_dir = os.path.join(tmpdir, "node_modules", ".bin")
            os.makedirs(bin_dir)
            bin_name = "clasp.cmd" if os.name == "nt" else "clasp"
            bin_path = os.path.join(bin_dir, bin_name)
            with open(bin_path, "w", encoding="utf-8") as fh:
                fh.write("#!/bin/sh\n")

            local_cmd = deploy_gas_outreach.build_clasp_cmd(["push", "-f"], root_dir=tmpdir)
            self.assertEqual(local_cmd, [bin_path, "push", "-f"])


class TestDetectOutreachChanges(unittest.TestCase):
    def _init_repo_with_history(self, tmpdir):
        def git(*args):
            return subprocess.check_output(["git", *args], cwd=tmpdir, text=True).strip()

        git("init")
        git("config", "user.email", "test@example.com")
        git("config", "user.name", "Test")

        os.makedirs(os.path.join(tmpdir, "gas_outreach"), exist_ok=True)
        os.makedirs(os.path.join(tmpdir, "gas"), exist_ok=True)
        os.makedirs(os.path.join(tmpdir, "scripts"), exist_ok=True)
        for rel, body in (
            ("index.html", "v1"),
            ("gas/Code.js", "v1"),
            ("gas_outreach/Code.js", "v1"),
            (".clasp.json", '{"scriptId":"1"}'),
            ("scripts/deploy_gas_outreach.py", "v1"),
        ):
            with open(os.path.join(tmpdir, rel), "w", encoding="utf-8") as fh:
                fh.write(body)
        git("add", ".")
        git("commit", "-m", "initial")
        sha_initial = git("rev-parse", "HEAD")

        # Commit 1: backend-only gas/ change (must NOT trigger outreach deploy)
        with open(os.path.join(tmpdir, "gas/Code.js"), "w", encoding="utf-8") as fh:
            fh.write("v2")
        git("add", "gas/Code.js")
        git("commit", "-m", "backend gas change")
        sha_backend_gas = git("rev-parse", "HEAD")

        # Commit 2: gas_outreach/Code.js change (MUST trigger outreach deploy)
        with open(os.path.join(tmpdir, "gas_outreach/Code.js"), "w", encoding="utf-8") as fh:
            fh.write("v2")
        git("add", "gas_outreach/Code.js")
        git("commit", "-m", "outreach change")
        sha_outreach = git("rev-parse", "HEAD")

        # Commit 3: frontend-only change
        with open(os.path.join(tmpdir, "index.html"), "w", encoding="utf-8") as fh:
            fh.write("v2")
        git("add", "index.html")
        git("commit", "-m", "frontend change")
        sha_frontend = git("rev-parse", "HEAD")

        return sha_initial, sha_backend_gas, sha_outreach, sha_frontend

    def test_detect_changes_events_and_path_isolation(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            sha_initial, sha_backend_gas, sha_outreach, sha_frontend = self._init_repo_with_history(
                tmpdir
            )

            def run_detect(
                event_name,
                before_sha="",
                current_sha="",
                dispatch_input="",
                auto_detect_input="",
            ):
                gh_out = os.path.join(tmpdir, "github_output.txt")
                if os.path.exists(gh_out):
                    os.remove(gh_out)
                env_overrides = {
                    "EVENT_NAME": event_name,
                    "BEFORE_SHA": before_sha,
                    "CURRENT_SHA": current_sha,
                    "DISPATCH_DEPLOY_GAS_OUTREACH": dispatch_input,
                    "DISPATCH_AUTO_DETECT_GAS": auto_detect_input,
                    "GITHUB_REPOSITORY": "",
                    "GITHUB_TOKEN": "",
                    "GITHUB_REF_NAME": "main",
                    "GITHUB_RUN_ID": "",
                    "GITHUB_OUTPUT": gh_out,
                }
                buf = io.StringIO()
                with (
                    mock.patch.dict(os.environ, env_overrides, clear=False),
                    redirect_stdout(buf),
                ):
                    rc = deploy_gas_outreach.run_detect_changes_cli(repo_dir=tmpdir)
                self.assertEqual(rc, 0)
                with open(gh_out, encoding="utf-8") as fh:
                    return fh.read().strip()

            self.assertEqual(
                run_detect("push", sha_initial, sha_backend_gas), "deploy_gas_outreach=false"
            )
            self.assertEqual(
                run_detect("push", sha_backend_gas, sha_outreach), "deploy_gas_outreach=true"
            )
            self.assertEqual(
                run_detect("push", sha_outreach, sha_frontend), "deploy_gas_outreach=false"
            )
            self.assertEqual(
                run_detect("workflow_dispatch", "", sha_frontend, "true"),
                "deploy_gas_outreach=true",
            )
            self.assertEqual(
                run_detect("workflow_dispatch", "", sha_outreach, "false"),
                "deploy_gas_outreach=false",
            )
            self.assertEqual(
                run_detect("workflow_dispatch", sha_backend_gas, sha_outreach, "false", "true"),
                "deploy_gas_outreach=true",
            )
            self.assertEqual(
                run_detect("workflow_dispatch", sha_outreach, sha_frontend, "false", "true"),
                "deploy_gas_outreach=false",
            )
            self.assertEqual(
                run_detect("workflow_dispatch", sha_backend_gas, sha_outreach, "false", "false"),
                "deploy_gas_outreach=false",
            )
            self.assertEqual(
                run_detect("pull_request", sha_backend_gas, sha_outreach, ""),
                "deploy_gas_outreach=false",
            )
            self.assertEqual(
                run_detect("schedule", sha_outreach, sha_frontend, ""),
                "deploy_gas_outreach=false",
            )
            self.assertEqual(
                run_detect("schedule", sha_backend_gas, sha_outreach, ""),
                "deploy_gas_outreach=true",
            )

    def test_cancelled_intermediate_outreach_push_recovered_via_api(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            sha_initial, sha_backend_gas, sha_outreach, sha_frontend = self._init_repo_with_history(
                tmpdir
            )
            runs = [
                {"id": 502, "conclusion": "cancelled", "head_sha": sha_outreach},
                {"id": 501, "conclusion": "success", "head_sha": sha_backend_gas},
            ]
            jobs_by_run = {
                502: [{"name": deploy_gas_outreach.DEPLOY_JOB_NAME, "conclusion": "cancelled"}],
                501: [{"name": deploy_gas_outreach.DEPLOY_JOB_NAME, "conclusion": "success"}],
            }
            with mock.patch(
                "scripts.deploy_gas_outreach.urllib.request.urlopen",
                side_effect=_make_actions_api_urlopen(runs, jobs_by_run),
            ):
                should_deploy, changed, source = deploy_gas_outreach.detect_outreach_changes(
                    event_name="push",
                    current_sha=sha_frontend,
                    before_sha=sha_outreach,
                    repo="shahakz11/FootyArcade",
                    token="ghs_test",
                    branch="main",
                    current_run_id="503",
                    repo_dir=tmpdir,
                )
            self.assertTrue(should_deploy)
            self.assertEqual(changed, ["gas_outreach/Code.js"])
            self.assertEqual(source, "last_successful_deploy")

    def test_mixed_run_outreach_failure_does_not_advance_outreach_watermark(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            sha_initial, sha_backend_gas, sha_outreach, sha_frontend = self._init_repo_with_history(
                tmpdir
            )
            runs = [
                {"id": 602, "conclusion": "failure", "head_sha": sha_outreach},
                {"id": 601, "conclusion": "success", "head_sha": sha_backend_gas},
            ]
            jobs_by_run = {
                602: [
                    {"name": "Deploy Google Apps Script Backend", "conclusion": "success"},
                    {"name": deploy_gas_outreach.DEPLOY_JOB_NAME, "conclusion": "failure"},
                ],
                601: [
                    {"name": "Deploy Google Apps Script Backend", "conclusion": "success"},
                    {"name": deploy_gas_outreach.DEPLOY_JOB_NAME, "conclusion": "success"},
                ],
            }
            with mock.patch(
                "scripts.deploy_gas_outreach.urllib.request.urlopen",
                side_effect=_make_actions_api_urlopen(runs, jobs_by_run),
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
            self.assertEqual(changed, ["gas_outreach/Code.js"])
            self.assertEqual(source, "last_successful_deploy")

    def test_schedule_detects_pending_and_unchanged_outreach_commits_via_api(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            sha_initial, sha_backend_gas, sha_outreach, sha_frontend = self._init_repo_with_history(
                tmpdir
            )

            with mock.patch(
                "scripts.deploy_gas_outreach.urllib.request.urlopen",
                side_effect=_make_actions_api_urlopen(
                    [{"id": 701, "conclusion": "success", "head_sha": sha_backend_gas}],
                    {701: [{"name": deploy_gas_outreach.DEPLOY_JOB_NAME, "conclusion": "success"}]},
                ),
            ):
                should_deploy, changed, source = deploy_gas_outreach.detect_outreach_changes(
                    event_name="schedule",
                    current_sha=sha_frontend,
                    before_sha="",
                    repo="shahakz11/FootyArcade",
                    token="ghs_test",
                    branch="main",
                    repo_dir=tmpdir,
                )
            self.assertTrue(should_deploy)
            self.assertEqual(changed, ["gas_outreach/Code.js"])
            self.assertEqual(source, "last_successful_deploy")

            with mock.patch(
                "scripts.deploy_gas_outreach.urllib.request.urlopen",
                side_effect=_make_actions_api_urlopen(
                    [{"id": 702, "conclusion": "success", "head_sha": sha_outreach}],
                    {702: [{"name": deploy_gas_outreach.DEPLOY_JOB_NAME, "conclusion": "success"}]},
                ),
            ):
                should_deploy, changed, source = deploy_gas_outreach.detect_outreach_changes(
                    event_name="schedule",
                    current_sha=sha_frontend,
                    before_sha="",
                    repo="shahakz11/FootyArcade",
                    token="ghs_test",
                    branch="main",
                    repo_dir=tmpdir,
                )
            self.assertFalse(should_deploy)
            self.assertEqual(changed, [])
            self.assertEqual(source, "last_successful_deploy")

    def test_workflow_dispatch_auto_detect_gas_true_and_false_via_api(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            sha_initial, sha_backend_gas, sha_outreach, sha_frontend = self._init_repo_with_history(
                tmpdir
            )

            # auto_detect_gas="true" with pending outreach change since sha_backend_gas -> True
            with mock.patch(
                "scripts.deploy_gas_outreach.urllib.request.urlopen",
                side_effect=_make_actions_api_urlopen(
                    [{"id": 711, "conclusion": "success", "head_sha": sha_backend_gas}],
                    {711: [{"name": deploy_gas_outreach.DEPLOY_JOB_NAME, "conclusion": "success"}]},
                ),
            ):
                should_deploy, changed, source = deploy_gas_outreach.detect_outreach_changes(
                    event_name="workflow_dispatch",
                    current_sha=sha_frontend,
                    before_sha="",
                    dispatch_deploy_outreach="false",
                    auto_detect_gas="true",
                    repo="shahakz11/FootyArcade",
                    token="ghs_test",
                    branch="main",
                    repo_dir=tmpdir,
                )
            self.assertTrue(should_deploy)
            self.assertEqual(changed, ["gas_outreach/Code.js"])
            self.assertEqual(source, "last_successful_deploy")

            # auto_detect_gas="true" with no outreach change since sha_outreach -> False
            with mock.patch(
                "scripts.deploy_gas_outreach.urllib.request.urlopen",
                side_effect=_make_actions_api_urlopen(
                    [{"id": 712, "conclusion": "success", "head_sha": sha_outreach}],
                    {712: [{"name": deploy_gas_outreach.DEPLOY_JOB_NAME, "conclusion": "success"}]},
                ),
            ):
                should_deploy, changed, source = deploy_gas_outreach.detect_outreach_changes(
                    event_name="workflow_dispatch",
                    current_sha=sha_frontend,
                    before_sha="",
                    dispatch_deploy_outreach="false",
                    auto_detect_gas="true",
                    repo="shahakz11/FootyArcade",
                    token="ghs_test",
                    branch="main",
                    repo_dir=tmpdir,
                )
            self.assertFalse(should_deploy)
            self.assertEqual(changed, [])
            self.assertEqual(source, "last_successful_deploy")

            # auto_detect_gas="false" keeps manual workflow_dispatch off without querying API
            with mock.patch("scripts.deploy_gas_outreach.urllib.request.urlopen") as mock_urlopen:
                should_deploy, changed, source = deploy_gas_outreach.detect_outreach_changes(
                    event_name="workflow_dispatch",
                    current_sha=sha_frontend,
                    before_sha="",
                    dispatch_deploy_outreach="false",
                    auto_detect_gas="false",
                    repo="shahakz11/FootyArcade",
                    token="ghs_test",
                    branch="main",
                    repo_dir=tmpdir,
                )
            self.assertFalse(should_deploy)
            self.assertEqual(changed, [])
            self.assertEqual(source, "workflow_dispatch")
            mock_urlopen.assert_not_called()

    def test_secret_gated_skipped_outreach_run_does_not_advance_watermark(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            sha_initial, sha_backend_gas, sha_outreach, sha_frontend = self._init_repo_with_history(
                tmpdir
            )
            marker_step = deploy_gas_outreach.MISSING_SECRETS_MARKER_STEP
            runs = [
                {"id": 802, "event": "push", "conclusion": "success", "head_sha": sha_outreach},
                {"id": 801, "event": "push", "conclusion": "success", "head_sha": sha_backend_gas},
            ]
            jobs_by_run = {
                802: [
                    {
                        "name": "Detect Apps Script Changes & Validate GAS Config",
                        "conclusion": "success",
                        "steps": [{"name": marker_step, "conclusion": "success"}],
                    },
                    {"name": "Deploy Google Apps Script Backend", "conclusion": "skipped"},
                    {"name": deploy_gas_outreach.DEPLOY_JOB_NAME, "conclusion": "skipped"},
                ],
                801: [
                    {
                        "name": "Detect Apps Script Changes & Validate GAS Config",
                        "conclusion": "success",
                        "steps": [{"name": marker_step, "conclusion": "skipped"}],
                    },
                    {"name": "Deploy Google Apps Script Backend", "conclusion": "success"},
                    {"name": deploy_gas_outreach.DEPLOY_JOB_NAME, "conclusion": "success"},
                ],
            }
            with mock.patch(
                "scripts.deploy_gas_outreach.urllib.request.urlopen",
                side_effect=_make_actions_api_urlopen(runs, jobs_by_run),
            ):
                watermark = deploy_gas_outreach.fetch_last_successful_deploy_sha(
                    repo="shahakz11/FootyArcade",
                    token="ghs_test",
                    branch="main",
                )
            self.assertEqual(watermark, sha_backend_gas)

            with mock.patch(
                "scripts.deploy_gas_outreach.urllib.request.urlopen",
                side_effect=_make_actions_api_urlopen(runs, jobs_by_run),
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
            self.assertEqual(changed, ["gas_outreach/Code.js"])
            self.assertEqual(source, "last_successful_deploy")

            # When only a secret-gated skipped outreach run exists, watermark lookup returns None
            with mock.patch(
                "scripts.deploy_gas_outreach.urllib.request.urlopen",
                side_effect=_make_actions_api_urlopen(
                    [
                        {
                            "id": 803,
                            "event": "push",
                            "conclusion": "success",
                            "head_sha": sha_outreach,
                        }
                    ],
                    {
                        803: [
                            {
                                "name": "Detect Apps Script Changes & Validate GAS Config",
                                "conclusion": "success",
                                "steps": [{"name": marker_step, "conclusion": "success"}],
                            },
                            {"name": deploy_gas_outreach.DEPLOY_JOB_NAME, "conclusion": "skipped"},
                        ]
                    },
                ),
            ):
                self.assertIsNone(
                    deploy_gas_outreach.fetch_last_successful_deploy_sha(
                        repo="shahakz11/FootyArcade",
                        token="ghs_test",
                        branch="main",
                    )
                )

            # Normal no-op green run (marker step skipped) DOES advance outreach watermark
            with mock.patch(
                "scripts.deploy_gas_outreach.urllib.request.urlopen",
                side_effect=_make_actions_api_urlopen(
                    [
                        {
                            "id": 804,
                            "event": "push",
                            "conclusion": "success",
                            "head_sha": sha_frontend,
                        }
                    ],
                    {
                        804: [
                            {
                                "name": "Detect Apps Script Changes & Validate GAS Config",
                                "conclusion": "success",
                                "steps": [{"name": marker_step, "conclusion": "skipped"}],
                            },
                            {"name": deploy_gas_outreach.DEPLOY_JOB_NAME, "conclusion": "skipped"},
                        ]
                    },
                ),
            ):
                self.assertEqual(
                    deploy_gas_outreach.fetch_last_successful_deploy_sha(
                        repo="shahakz11/FootyArcade",
                        token="ghs_test",
                        branch="main",
                    ),
                    sha_frontend,
                )

    def test_run_detect_changes_cli_passes_blocked_skip_step_name(self):
        with mock.patch(
            "scripts.deploy_gas_outreach._run_detect_changes_cli", return_value=0
        ) as mock_cli:
            rc = deploy_gas_outreach.run_detect_changes_cli(repo_dir=ROOT_DIR)
        self.assertEqual(rc, 0)
        self.assertEqual(
            mock_cli.call_args.kwargs["blocked_skip_step_name"],
            deploy_gas_outreach.MISSING_SECRETS_MARKER_STEP,
        )

    def test_eleven_blocked_pushes_fail_closed_and_keep_deploy_gas_outreach_true(self):
        with tempfile.TemporaryDirectory() as tmpdir:

            def git(*args):
                return subprocess.check_output(["git", *args], cwd=tmpdir, text=True).strip()

            git("init")
            git("config", "user.email", "test@example.com")
            git("config", "user.name", "Test")

            os.makedirs(os.path.join(tmpdir, "gas_outreach"), exist_ok=True)
            for rel, body in (
                ("index.html", "v0"),
                ("gas_outreach/Code.js", "v0"),
                (".clasp.json", '{"scriptId":"1"}'),
            ):
                with open(os.path.join(tmpdir, rel), "w", encoding="utf-8") as fh:
                    fh.write(body)
            git("add", ".")
            git("commit", "-m", "initial")
            sha_initial = git("rev-parse", "HEAD")

            # Push 1 modifies gas_outreach/Code.js; pushes 2..11 modify only index.html
            push_shas: list[str] = []
            with open(os.path.join(tmpdir, "gas_outreach/Code.js"), "w", encoding="utf-8") as fh:
                fh.write("v1-pending-outreach")
            git("add", "gas_outreach/Code.js")
            git("commit", "-m", "push 1 outreach change")
            push_shas.append(git("rev-parse", "HEAD"))

            for idx in range(2, 12):
                with open(os.path.join(tmpdir, "index.html"), "w", encoding="utf-8") as fh:
                    fh.write(f"v{idx}")
                git("add", "index.html")
                git("commit", "-m", f"push {idx} frontend only")
                push_shas.append(git("rev-parse", "HEAD"))

            marker_step = deploy_gas_outreach.MISSING_SECRETS_MARKER_STEP
            # Runs for pushes 10..1 all had missing-secrets blocked skips; run 900 was prior deploy at sha_initial
            runs = [
                {
                    "id": 900 + idx,
                    "event": "push",
                    "conclusion": "success",
                    "head_sha": push_shas[idx - 1],
                }
                for idx in range(10, 0, -1)
            ] + [
                {
                    "id": 900,
                    "event": "push",
                    "conclusion": "success",
                    "head_sha": sha_initial,
                }
            ]
            jobs_by_run = {
                900 + idx: [
                    {
                        "name": "Detect Apps Script Changes & Validate GAS Config",
                        "conclusion": "success",
                        "steps": [{"name": marker_step, "conclusion": "success"}],
                    },
                    {"name": deploy_gas_outreach.DEPLOY_JOB_NAME, "conclusion": "skipped"},
                ]
                for idx in range(1, 11)
            }
            jobs_by_run[900] = [
                {
                    "name": "Detect Apps Script Changes & Validate GAS Config",
                    "conclusion": "success",
                    "steps": [{"name": marker_step, "conclusion": "skipped"}],
                },
                {"name": deploy_gas_outreach.DEPLOY_JOB_NAME, "conclusion": "success"},
            ]

            # Push 11 modifies only index.html (before_sha=push_10, current_sha=push_11)
            with (
                mock.patch(
                    "scripts.clasp_deploy_utils.urllib.request.urlopen",
                    side_effect=_make_actions_api_urlopen(runs, jobs_by_run),
                ),
                redirect_stdout(io.StringIO()),
            ):
                should_deploy, changed, source = deploy_gas_outreach.detect_outreach_changes(
                    event_name="push",
                    current_sha=push_shas[10],
                    before_sha=push_shas[9],
                    repo="shahakz11/FootyArcade",
                    token="ghs_test",
                    branch="main",
                    current_run_id="911",
                    repo_dir=tmpdir,
                )
            self.assertTrue(should_deploy)
            self.assertEqual(changed, [])
            self.assertEqual(source, "watermark_lookback_exhausted")

            # Also verify CLI writes deploy_gas_outreach=true to GITHUB_OUTPUT
            gh_out = os.path.join(tmpdir, "github_output.txt")
            env = {
                "EVENT_NAME": "push",
                "BEFORE_SHA": push_shas[9],
                "CURRENT_SHA": push_shas[10],
                "DISPATCH_DEPLOY_GAS_OUTREACH": "",
                "DISPATCH_AUTO_DETECT_GAS": "",
                "GITHUB_REPOSITORY": "shahakz11/FootyArcade",
                "GITHUB_TOKEN": "ghs_test",
                "GITHUB_REF_NAME": "main",
                "GITHUB_RUN_ID": "911",
                "GITHUB_OUTPUT": gh_out,
            }
            buf = io.StringIO()
            with (
                mock.patch.dict(os.environ, env, clear=False),
                mock.patch(
                    "scripts.clasp_deploy_utils.urllib.request.urlopen",
                    side_effect=_make_actions_api_urlopen(runs, jobs_by_run),
                ),
                redirect_stdout(buf),
            ):
                rc = deploy_gas_outreach.run_detect_changes_cli(repo_dir=tmpdir)
            self.assertEqual(rc, 0)
            with open(gh_out, encoding="utf-8") as fh:
                self.assertEqual(fh.read().strip(), "deploy_gas_outreach=true")
            self.assertIn("source=watermark_lookback_exhausted", buf.getvalue())

    def test_fewer_than_ten_blocked_runs_without_prior_deploy_fails_closed_then_recovers(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            _, sha_backend_gas, sha_outreach, sha_frontend = self._init_repo_with_history(tmpdir)
            marker_step = deploy_gas_outreach.MISSING_SECRETS_MARKER_STEP

            # Only 2 completed runs exist, both blocked due to missing secrets, no prior valid deploy
            blocked_runs = [
                {"id": 952, "event": "push", "conclusion": "success", "head_sha": sha_outreach},
                {"id": 951, "event": "push", "conclusion": "success", "head_sha": sha_backend_gas},
            ]
            blocked_jobs = {
                run["id"]: [
                    {
                        "name": "Detect Apps Script Changes & Validate GAS Config",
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
                should_deploy, changed, source = deploy_gas_outreach.detect_outreach_changes(
                    event_name="push",
                    current_sha=sha_frontend,
                    before_sha=sha_outreach,
                    repo="shahakz11/FootyArcade",
                    token="ghs_test",
                    branch="main",
                    current_run_id="953",
                    repo_dir=tmpdir,
                )
            self.assertTrue(should_deploy)
            self.assertEqual(changed, [])
            self.assertEqual(source, "watermark_lookback_exhausted")

            # Once secrets are configured and deploy_gas_outreach succeeds on sha_outreach,
            # subsequent frontend-only push returns to normal diffing (deploy_gas_outreach=false).
            recovered_runs = [
                {"id": 953, "event": "push", "conclusion": "success", "head_sha": sha_outreach},
                *blocked_runs,
            ]
            recovered_jobs = {
                953: [
                    {
                        "name": "Detect Apps Script Changes & Validate GAS Config",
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
                should_rec, changed_rec, source_rec = deploy_gas_outreach.detect_outreach_changes(
                    event_name="push",
                    current_sha=sha_frontend,
                    before_sha=sha_outreach,
                    repo="shahakz11/FootyArcade",
                    token="ghs_test",
                    branch="main",
                    current_run_id="954",
                    repo_dir=tmpdir,
                )
            self.assertFalse(should_rec)
            self.assertEqual(changed_rec, [])
            self.assertEqual(source_rec, "last_successful_deploy")

    def test_detect_outreach_changes_triggers_on_lead_csv_updates(self):
        for csv_name in (
            "outreach_english_leads.csv",
            "outreach_spanish_leads.csv",
            "outreach_portuguese_leads.csv",
        ):
            with self.subTest(csv_name=csv_name):
                with tempfile.TemporaryDirectory() as tmpdir:
                    _, _, _, sha_before = self._init_repo_with_history(tmpdir)

                    def git(*args):
                        return subprocess.check_output(
                            ["git", *args], cwd=tmpdir, text=True
                        ).strip()

                    with open(os.path.join(tmpdir, csv_name), "w", encoding="utf-8") as fh:
                        fh.write("Status,Company / Entity\nREADY,New Lead\n")
                    git("add", csv_name)
                    git("commit", "-m", f"update {csv_name}")
                    sha_after = git("rev-parse", "HEAD")

                    should_deploy, changed, source = deploy_gas_outreach.detect_outreach_changes(
                        event_name="push",
                        current_sha=sha_after,
                        before_sha=sha_before,
                        repo_dir=tmpdir,
                    )
                    self.assertTrue(should_deploy)
                    self.assertEqual(changed, [csv_name])
                    self.assertEqual(source, "event_before")


class TestReconcileOutreachSheetsRunner(unittest.TestCase):
    @staticmethod
    def _sample_circuit_breaker(*, tripped: bool = True) -> dict:
        if tripped:
            return {
                "tripped": True,
                "rateTripped": True,
                "burstTripped": False,
                "reason": "bounce_rate_exceeded",
                "bouncedCount": 15,
                "totalDispatched": 46,
                "bounceRatePct": 32.6,
                "maxBounceRatePct": 10,
                "minSample": 10,
                "windowDays": 14,
                "windowMode": "rolling_days",
                "windowFloorIso": "2026-12-20T00:00:00.000Z",
                "effectiveCutoffIso": "2026-12-20T00:00:00.000Z",
                "persistedCooldownActive": False,
                "cooldownUntil": "2027-01-10T11:46:59.000Z",
            }
        return {
            "tripped": False,
            "rateTripped": False,
            "burstTripped": False,
            "reason": "ok",
            "bouncedCount": 0,
            "totalDispatched": 0,
            "bounceRatePct": 0,
            "maxBounceRatePct": 10,
            "minSample": 10,
            "windowDays": 14,
            "windowMode": "rolling_days",
            "windowFloorIso": "2026-12-31T12:00:00.000Z",
            "effectiveCutoffIso": "2026-12-31T12:00:00.000Z",
            "persistedCooldownActive": False,
            "cooldownUntil": None,
        }

    @classmethod
    def _sample_response(
        cls,
        *,
        dry_run: bool = False,
        tripped: bool = True,
        diagnostics: dict | None = None,
    ) -> dict:
        if diagnostics is None:
            diagnostics = {
                "autoSendEnabled": True,
                "followupEnabled": False,
                "remainingDailyQuota": 95,
                "triggerHandlers": ["runDailyOutreachPipeline", "runDailyOutreachMonitor"],
                "dailyPipelineTriggerInstalled": True,
                "dailyMonitorTriggerInstalled": True,
            }
        return {
            "status": "ok",
            "action": "reconcile_live_outreach_sheets",
            "dryRun": dry_run,
            "stepOrder": [
                "spanishRepair",
                "englishSetup",
                "spanishSetup",
                "portugueseSetup",
                "dirtyProspectCleanup",
                "fallbackQueueRefresh",
                "statusTabRefresh",
            ],
            "steps": {
                "spanishRepair": {
                    "tabName": "Outreach - Spanish",
                    "found": True,
                    "headerMigrated": True,
                    "shiftedRows": 71,
                    "untouchedRows": 10,
                    "reconciledDuplicates": 4,
                    "totalMutations": 76,
                },
                "dirtyProspectCleanup": {
                    "scannedRows": 200,
                    "protectedSkipped": 45,
                    "repaired": 5,
                    "reclassified": 0,
                    "removed": 0,
                    "unchanged": 150,
                },
                "englishSetup": {
                    "tabName": "Outreach - English",
                    "tabCreated": False,
                    "totalLeads": 66,
                    "added": 0,
                    "updated": 2,
                    "preserved": 64,
                },
                "spanishSetup": {
                    "tabName": "Outreach - Spanish",
                    "tabCreated": False,
                    "totalLeads": 70,
                    "added": 0,
                    "updated": 2,
                    "preserved": 68,
                },
                "portugueseSetup": {
                    "tabName": "Outreach - Portuguese",
                    "tabCreated": True,
                    "totalLeads": 15,
                    "added": 15,
                    "updated": 0,
                    "preserved": 0,
                },
                "fallbackQueueRefresh": {
                    "tabName": "Fallback Queue",
                    "written": not dry_run,
                    "total": 12,
                    "bouncedCount": 3,
                    "needsFallbackCount": 9,
                    "byTab": {
                        "Outreach - English": 5,
                        "Outreach - Spanish": 4,
                        "Outreach - Portuguese": 3,
                    },
                },
                "statusTabRefresh": {
                    "sheetName": "Outreach Status",
                    "written": not dry_run,
                    "rowCount": 20,
                },
            },
            "circuitBreaker": cls._sample_circuit_breaker(tripped=tripped),
            "diagnostics": diagnostics,
        }

    def test_reconcile_runner_dry_run_preview_and_step_summary(self):
        captured = {}

        def fake_urlopen(req, timeout=120):
            captured["url"] = req.full_url
            captured["body"] = json.loads(req.data.decode("utf-8"))
            captured["timeout"] = timeout
            return _FakeResponse(200, json.dumps(self._sample_response(dry_run=True)))

        with tempfile.TemporaryDirectory() as tmpdir:
            summary_path = os.path.join(tmpdir, "summary.md")
            json_out_path = os.path.join(tmpdir, "report.json")
            env = {
                "OUTREACH_DEPLOYMENT_ID": "AKfycbReconcileDeployId",
                "OUTREACH_WEBAPP_URL": "",
                "OUTREACH_API_TOKEN": "top-secret-reconcile-token",
                "GITHUB_STEP_SUMMARY": summary_path,
            }
            buf = io.StringIO()
            with (
                mock.patch.dict(os.environ, env, clear=False),
                mock.patch(
                    "scripts.gas_http_client.urllib.request.urlopen", side_effect=fake_urlopen
                ),
                redirect_stdout(buf),
            ):
                rc = reconcile_outreach_sheets.main(["--dry-run", "--json-out", json_out_path])

            self.assertEqual(rc, 0)
            self.assertEqual(
                captured["url"],
                "https://script.google.com/macros/s/AKfycbReconcileDeployId/exec",
            )
            self.assertEqual(
                captured["body"],
                {
                    "action": "reconcile_live_outreach_sheets",
                    "token": "top-secret-reconcile-token",
                    "dryRun": True,
                },
            )
            self.assertNotIn("top-secret-reconcile-token", buf.getvalue())

            with open(summary_path, encoding="utf-8") as fh:
                summary_text = fh.read()
            self.assertIn("Dry-Run Preview (0 writes)", summary_text)
            self.assertIn("shiftedRows=`71`", summary_text)
            self.assertIn("reconciledDuplicates=`4`", summary_text)
            self.assertIn("repaired=`5`", summary_text)
            self.assertIn("added=`15`", summary_text)
            self.assertIn("written=`False`", summary_text)
            self.assertIn("Bounce Circuit Breaker Status", summary_text)
            self.assertIn("WARNING: Bounce circuit breaker is TRIPPED", summary_text)
            self.assertIn("`32.6%`", summary_text)
            self.assertIn("| `bouncedCount` | `15` |", summary_text)
            self.assertIn("| `totalDispatched` | `46` |", summary_text)
            self.assertIn("2026-12-20T00:00:00.000Z", summary_text)
            self.assertIn("2027-01-10T11:46:59.000Z", summary_text)
            self.assertNotIn("top-secret-reconcile-token", summary_text)

            with open(json_out_path, encoding="utf-8") as fh:
                saved_json = json.load(fh)
            self.assertTrue(saved_json["dryRun"])
            self.assertEqual(saved_json["steps"]["spanishRepair"]["shiftedRows"], 71)

    def test_reconcile_runner_retries_locked_and_busy_errors(self):
        responses = [
            _FakeResponse(
                200,
                json.dumps(
                    {
                        "status": "error",
                        "code": "locked",
                        "retryable": True,
                        "message": "Could not acquire script lock for reconcile live outreach sheets",
                    }
                ),
            ),
            _FakeResponse(
                200,
                json.dumps(
                    {
                        "status": "busy",
                        "message": "Server busy, retry shortly",
                    }
                ),
            ),
            _FakeResponse(200, json.dumps(self._sample_response(dry_run=False))),
        ]
        with (
            mock.patch(
                "scripts.gas_http_client.urllib.request.urlopen",
                side_effect=responses,
            ) as mock_open,
            mock.patch("scripts.gas_http_client.time.sleep") as mock_sleep,
        ):
            result = reconcile_outreach_sheets.run_outreach_reconciliation(
                dry_run=False,
                webapp_url="https://example.invalid/exec",
                api_token="secret-reconcile-token",
                max_retries=4,
                initial_backoff_seconds=1.0,
            )
        self.assertEqual(result["status"], "ok")
        self.assertFalse(result["dryRun"])
        self.assertEqual(mock_open.call_count, 3)
        self.assertEqual(mock_sleep.call_count, 2)

    def test_reconcile_runner_fails_fast_on_unauthorized_and_missing_secrets(self):
        with (
            mock.patch(
                "scripts.gas_http_client.urllib.request.urlopen",
                side_effect=[
                    _FakeResponse(
                        200, json.dumps({"status": "unauthorized", "message": "Bad token"})
                    )
                ],
            ) as mock_open,
            mock.patch("scripts.gas_http_client.time.sleep") as mock_sleep,
        ):
            stderr_buf = io.StringIO()
            with mock.patch("sys.stderr", stderr_buf):
                rc = reconcile_outreach_sheets.main(
                    [
                        "--webapp-url",
                        "https://example.invalid/exec",
                        "--api-token",
                        "do-not-leak-token-123",
                    ]
                )
        self.assertEqual(rc, 1)
        self.assertEqual(mock_open.call_count, 1)
        mock_sleep.assert_not_called()
        self.assertNotIn("do-not-leak-token-123", stderr_buf.getvalue())

        # Missing credentials fail cleanly without network calls
        with (
            mock.patch.dict(
                os.environ,
                {"OUTREACH_WEBAPP_URL": "", "OUTREACH_DEPLOYMENT_ID": "", "OUTREACH_API_TOKEN": ""},
                clear=False,
            ),
            mock.patch("scripts.gas_http_client.urllib.request.urlopen") as mock_open_missing,
        ):
            stderr_missing = io.StringIO()
            with mock.patch("sys.stderr", stderr_missing):
                rc_missing = reconcile_outreach_sheets.main([])
        self.assertEqual(rc_missing, 1)
        mock_open_missing.assert_not_called()

    def test_reconcile_runner_defer_on_busy_and_configurable_retry_budget(self):
        locked_response = _FakeResponse(
            200,
            json.dumps(
                {
                    "status": "error",
                    "code": "locked",
                    "retryable": True,
                    "message": "Could not acquire OUTREACH_SEND_LEASE for reconcile live outreach sheets",
                }
            ),
        )
        with tempfile.TemporaryDirectory() as tmpdir:
            summary_path = os.path.join(tmpdir, "deferred_summary.md")
            json_out_path = os.path.join(tmpdir, "deferred.json")
            stdout_buf = io.StringIO()
            with (
                mock.patch(
                    "scripts.gas_http_client.urllib.request.urlopen",
                    side_effect=[locked_response, locked_response, locked_response],
                ) as mock_open,
                mock.patch("scripts.gas_http_client.time.sleep") as mock_sleep,
                redirect_stdout(stdout_buf),
            ):
                rc = reconcile_outreach_sheets.main(
                    [
                        "--webapp-url",
                        "https://example.invalid/exec",
                        "--api-token",
                        "super-secret-defer-token",
                        "--max-retries",
                        "2",
                        "--initial-backoff-seconds",
                        "3.0",
                        "--max-backoff-seconds",
                        "10.0",
                        "--max-total-backoff-seconds",
                        "12.0",
                        "--defer-on-busy",
                        "--step-summary-path",
                        summary_path,
                        "--json-out",
                        json_out_path,
                    ]
                )

            self.assertEqual(rc, 0)
            self.assertEqual(mock_open.call_count, 3)
            self.assertEqual([call.args[0] for call in mock_sleep.call_args_list], [3.0, 6.0])
            self.assertNotIn("super-secret-defer-token", stdout_buf.getvalue())
            self.assertIn("deferred", stdout_buf.getvalue().lower())

            with open(summary_path, encoding="utf-8") as fh:
                summary_md = fh.read()
            self.assertIn("Deferred (Active Send Batch)", summary_md)
            self.assertIn("OUTREACH_SEND_LEASE", summary_md)
            self.assertNotIn("super-secret-defer-token", summary_md)

            with open(json_out_path, encoding="utf-8") as fh:
                deferred_json = json.load(fh)
            self.assertEqual(deferred_json["status"], "deferred")
            self.assertEqual(deferred_json["reason"], "locked")
            self.assertTrue(deferred_json["retryable"])
            self.assertEqual(deferred_json["attempts"], 3)

        # Without --defer-on-busy, sustained locked contention still exits 1
        with (
            mock.patch(
                "scripts.gas_http_client.urllib.request.urlopen",
                side_effect=[locked_response, locked_response],
            ),
            mock.patch("scripts.gas_http_client.time.sleep"),
        ):
            stderr_buf = io.StringIO()
            with mock.patch("sys.stderr", stderr_buf):
                rc_strict = reconcile_outreach_sheets.main(
                    [
                        "--webapp-url",
                        "https://example.invalid/exec",
                        "--api-token",
                        "super-secret-strict-token",
                        "--max-retries",
                        "1",
                        "--initial-backoff-seconds",
                        "0.0",
                    ]
                )
        self.assertEqual(rc_strict, 1)
        self.assertNotIn("super-secret-strict-token", stderr_buf.getvalue())

        # Even with --defer-on-busy, unauthorized errors must fail fast with exit 1
        with (
            mock.patch(
                "scripts.gas_http_client.urllib.request.urlopen",
                side_effect=[
                    _FakeResponse(
                        200, json.dumps({"status": "unauthorized", "message": "Invalid token"})
                    )
                ],
            ) as mock_unauth_open,
            mock.patch("scripts.gas_http_client.time.sleep") as mock_unauth_sleep,
        ):
            stderr_unauth = io.StringIO()
            with mock.patch("sys.stderr", stderr_unauth):
                rc_unauth = reconcile_outreach_sheets.main(
                    [
                        "--webapp-url",
                        "https://example.invalid/exec",
                        "--api-token",
                        "bad-secret-token-xyz",
                        "--defer-on-busy",
                    ]
                )
        self.assertEqual(rc_unauth, 1)
        self.assertEqual(mock_unauth_open.call_count, 1)
        mock_unauth_sleep.assert_not_called()
        self.assertNotIn("bad-secret-token-xyz", stderr_unauth.getvalue())

    def test_format_reconciliation_summary_tripped_and_healthy_states(self):
        tripped_md = reconcile_outreach_sheets.format_reconciliation_summary(
            self._sample_response(dry_run=True, tripped=True)
        )
        self.assertIn("Bounce Circuit Breaker Status", tripped_md)
        self.assertIn("WARNING: Bounce circuit breaker is TRIPPED", tripped_md)
        self.assertIn("`tripped` | `True` (`bounce_rate_exceeded`)", tripped_md)
        self.assertIn("`32.6%`", tripped_md)
        self.assertIn("| `bouncedCount` | `15` |", tripped_md)
        self.assertIn("| `totalDispatched` | `46` |", tripped_md)
        self.assertIn("`2026-12-20T00:00:00.000Z`", tripped_md)
        self.assertIn("`2027-01-10T11:46:59.000Z`", tripped_md)

        healthy_md = reconcile_outreach_sheets.format_reconciliation_summary(
            self._sample_response(dry_run=False, tripped=False)
        )
        self.assertIn("Bounce Circuit Breaker Status", healthy_md)
        self.assertIn("Healthy (`ok`)", healthy_md)
        self.assertNotIn("WARNING: Bounce circuit breaker is TRIPPED", healthy_md)
        self.assertIn("`tripped` | `False` (`ok`)", healthy_md)
        self.assertIn("| `cooldownUntil` | `none` |", healthy_md)
        self.assertIn("7. Outreach Status Refresh (`Outreach Status`)", healthy_md)
        self.assertIn("written=`True`, rowCount=`20`", healthy_md)
        self.assertIn("Send Readiness Diagnostics", healthy_md)
        self.assertIn("✅ **Ready**", healthy_md)

    def test_format_reconciliation_summary_send_readiness_warnings_and_last_sent(self):
        # Both autoSendEnabled=False and missing daily pipeline trigger
        disabled_resp = self._sample_response(
            dry_run=True,
            tripped=False,
            diagnostics={
                "autoSendEnabled": False,
                "followupEnabled": False,
                "remainingDailyQuota": None,
                "triggerHandlers": [],
                "dailyPipelineTriggerInstalled": False,
                "dailyMonitorTriggerInstalled": False,
            },
        )
        disabled_resp["circuitBreaker"]["byTab"] = {
            "Outreach - English": {
                "state": "ACTIVE",
                "reason": "ok",
                "bounceRatePct": 0,
                "bouncedCount": 0,
                "totalDispatched": 10,
                "canarySentToday": 0,
                "readyCount": 36,
                "lastSentTimestamp": "2026-12-27T11:46:00.000Z",
            }
        }
        disabled_md = reconcile_outreach_sheets.format_reconciliation_summary(disabled_resp)
        self.assertIn("7. Outreach Status Refresh (`Outreach Status`)", disabled_md)
        self.assertIn("written=`False`, rowCount=`20`", disabled_md)
        self.assertIn("#### Send Readiness Diagnostics", disabled_md)
        self.assertIn("WARNING: Automated cold outreach will NOT send", disabled_md)
        self.assertIn("`OUTREACH_AUTO_SEND_ENABLED` is `false`", disabled_md)
        self.assertIn("`runDailyOutreachPipeline` daily trigger is missing", disabled_md)
        self.assertIn("| `remainingDailyQuota` | `unavailable` |", disabled_md)
        self.assertIn("| `triggerHandlers` | `none` |", disabled_md)
        self.assertIn("| Last Sent |", disabled_md)
        self.assertIn("`2026-12-27T11:46:00.000Z`", disabled_md)

        # Missing pipeline trigger only (autoSendEnabled=True)
        missing_trigger_md = reconcile_outreach_sheets.format_reconciliation_summary(
            self._sample_response(
                dry_run=False,
                tripped=False,
                diagnostics={
                    "autoSendEnabled": True,
                    "followupEnabled": True,
                    "remainingDailyQuota": 80,
                    "triggerHandlers": ["runDailyOutreachMonitor"],
                    "dailyPipelineTriggerInstalled": False,
                    "dailyMonitorTriggerInstalled": True,
                },
            )
        )
        self.assertIn("WARNING: Automated cold outreach will NOT send", missing_trigger_md)
        self.assertIn("`runDailyOutreachPipeline` daily trigger is missing", missing_trigger_md)
        self.assertNotIn("`OUTREACH_AUTO_SEND_ENABLED` is `false`", missing_trigger_md)
        self.assertIn("| `remainingDailyQuota` | `80` |", missing_trigger_md)
        self.assertIn("`runDailyOutreachMonitor`", missing_trigger_md)

        # Auto-send enabled + pipeline trigger installed, but monitor trigger missing
        missing_monitor_md = reconcile_outreach_sheets.format_reconciliation_summary(
            self._sample_response(
                dry_run=False,
                tripped=False,
                diagnostics={
                    "autoSendEnabled": True,
                    "followupEnabled": False,
                    "remainingDailyQuota": 100,
                    "triggerHandlers": ["runDailyOutreachPipeline"],
                    "dailyPipelineTriggerInstalled": True,
                    "dailyMonitorTriggerInstalled": False,
                },
            )
        )
        self.assertNotIn("WARNING: Automated cold outreach will NOT send", missing_monitor_md)
        self.assertIn("`runDailyOutreachMonitor` daily trigger is missing", missing_monitor_md)

    def test_dry_run_rejects_reset_bounce_breaker_with_zero_network_calls(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            summary_path = os.path.join(tmpdir, "refusal.md")
            stderr_buf = io.StringIO()
            with (
                mock.patch("scripts.gas_http_client.urllib.request.urlopen") as mock_open,
                mock.patch("sys.stderr", stderr_buf),
            ):
                rc = reconcile_outreach_sheets.main(
                    [
                        "--dry-run",
                        "--reset-bounce-breaker",
                        "--webapp-url",
                        "https://example.invalid/exec",
                        "--api-token",
                        "secret-dry-run-reset-token",
                        "--step-summary-path",
                        summary_path,
                    ]
                )
            self.assertNotEqual(rc, 0)
            mock_open.assert_not_called()
            self.assertIn("Refusing to call clear_bounce_circuit_breaker", stderr_buf.getvalue())
            self.assertNotIn("secret-dry-run-reset-token", stderr_buf.getvalue())
            with open(summary_path, encoding="utf-8") as fh:
                summary_text = fh.read()
            self.assertIn("Refused to reset bounce circuit breaker", summary_text)
            self.assertIn("Zero writes", summary_text)
            self.assertNotIn("secret-dry-run-reset-token", summary_text)

    def test_breaker_status_only_queries_read_only_action(self):
        captured_actions = []

        def fake_urlopen(req, timeout=120):
            body = json.loads(req.data.decode("utf-8"))
            captured_actions.append(body["action"])
            return _FakeResponse(
                200,
                json.dumps(
                    {
                        "status": "ok",
                        "action": "bounce_circuit_breaker_status",
                        "circuitBreaker": self._sample_circuit_breaker(tripped=True),
                        "result": self._sample_circuit_breaker(tripped=True),
                    }
                ),
            )

        with tempfile.TemporaryDirectory() as tmpdir:
            summary_path = os.path.join(tmpdir, "breaker_only.md")
            json_out_path = os.path.join(tmpdir, "breaker_only.json")
            stdout_buf = io.StringIO()
            with (
                mock.patch(
                    "scripts.gas_http_client.urllib.request.urlopen", side_effect=fake_urlopen
                ),
                redirect_stdout(stdout_buf),
            ):
                rc = reconcile_outreach_sheets.main(
                    [
                        "--breaker-status-only",
                        "--webapp-url",
                        "https://example.invalid/exec",
                        "--api-token",
                        "secret-status-token",
                        "--step-summary-path",
                        summary_path,
                        "--json-out",
                        json_out_path,
                    ]
                )
            self.assertEqual(rc, 0)
            self.assertEqual(captured_actions, ["bounce_circuit_breaker_status"])
            self.assertNotIn("secret-status-token", stdout_buf.getvalue())
            with open(summary_path, encoding="utf-8") as fh:
                summary_md = fh.read()
            self.assertIn("Bounce Circuit Breaker Status", summary_md)
            self.assertIn("WARNING: Bounce circuit breaker is TRIPPED", summary_md)
            self.assertIn("`32.6%`", summary_md)
            with open(json_out_path, encoding="utf-8") as fh:
                saved = json.load(fh)
            self.assertEqual(saved["action"], "bounce_circuit_breaker_status")
            self.assertTrue(saved["circuitBreaker"]["tripped"])

    def test_defer_on_busy_skips_breaker_reset(self):
        captured_actions = []

        def fake_urlopen(req, timeout=120):
            body = json.loads(req.data.decode("utf-8"))
            captured_actions.append(body["action"])
            return _FakeResponse(
                200,
                json.dumps(
                    {
                        "status": "error",
                        "code": "locked",
                        "retryable": True,
                        "message": "Could not acquire OUTREACH_SEND_LEASE",
                    }
                ),
            )

        with tempfile.TemporaryDirectory() as tmpdir:
            summary_path = os.path.join(tmpdir, "deferred_reset.md")
            json_out_path = os.path.join(tmpdir, "deferred_reset.json")
            stdout_buf = io.StringIO()
            with (
                mock.patch(
                    "scripts.gas_http_client.urllib.request.urlopen", side_effect=fake_urlopen
                ),
                mock.patch("scripts.gas_http_client.time.sleep"),
                redirect_stdout(stdout_buf),
            ):
                rc = reconcile_outreach_sheets.main(
                    [
                        "--reset-bounce-breaker",
                        "--defer-on-busy",
                        "--max-retries",
                        "1",
                        "--initial-backoff-seconds",
                        "0.0",
                        "--webapp-url",
                        "https://example.invalid/exec",
                        "--api-token",
                        "secret-defer-reset-token",
                        "--step-summary-path",
                        summary_path,
                        "--json-out",
                        json_out_path,
                    ]
                )
            self.assertEqual(rc, 0)
            self.assertEqual(
                captured_actions,
                ["reconcile_live_outreach_sheets", "reconcile_live_outreach_sheets"],
            )
            self.assertNotIn("clear_bounce_circuit_breaker", captured_actions)
            self.assertNotIn("secret-defer-reset-token", stdout_buf.getvalue())
            with open(summary_path, encoding="utf-8") as fh:
                summary_md = fh.read()
            self.assertIn("Bounce Circuit Breaker Reset:** Skipped", summary_md)
            with open(json_out_path, encoding="utf-8") as fh:
                saved = json.load(fh)
            self.assertEqual(saved["status"], "deferred")
            self.assertTrue(saved["breakerResetSkipped"])

    def test_reset_bounce_breaker_end_to_end_and_post_reset_verification(self):
        captured_actions = []

        def fake_urlopen(req, timeout=120):
            body = json.loads(req.data.decode("utf-8"))
            action = body["action"]
            captured_actions.append(action)
            if action == "reconcile_live_outreach_sheets":
                return _FakeResponse(
                    200, json.dumps(self._sample_response(dry_run=False, tripped=True))
                )
            if action == "clear_bounce_circuit_breaker":
                return _FakeResponse(
                    200,
                    json.dumps(
                        {
                            "status": "ok",
                            "action": "clear_bounce_circuit_breaker",
                            "result": {
                                "cleared": True,
                                "previousCooldownUntil": "2027-01-10T11:46:59.000Z",
                                "previousWindowFloorIso": "2026-12-20T00:00:00.000Z",
                                "windowFloorIso": "2026-12-31T12:00:00.000Z",
                            },
                        }
                    ),
                )
            if action == "bounce_circuit_breaker_status":
                healthy = self._sample_circuit_breaker(tripped=False)
                return _FakeResponse(
                    200,
                    json.dumps(
                        {
                            "status": "ok",
                            "action": "bounce_circuit_breaker_status",
                            "circuitBreaker": healthy,
                            "result": healthy,
                        }
                    ),
                )
            raise AssertionError(f"Unexpected action: {action}")

        with tempfile.TemporaryDirectory() as tmpdir:
            summary_path = os.path.join(tmpdir, "reset_ok.md")
            json_out_path = os.path.join(tmpdir, "reset_ok.json")
            stdout_buf = io.StringIO()
            with (
                mock.patch(
                    "scripts.gas_http_client.urllib.request.urlopen", side_effect=fake_urlopen
                ),
                redirect_stdout(stdout_buf),
            ):
                rc = reconcile_outreach_sheets.main(
                    [
                        "--reset-bounce-breaker",
                        "--webapp-url",
                        "https://example.invalid/exec",
                        "--api-token",
                        "secret-e2e-reset-token",
                        "--step-summary-path",
                        summary_path,
                        "--json-out",
                        json_out_path,
                    ]
                )
            self.assertEqual(rc, 0)
            self.assertEqual(
                captured_actions,
                [
                    "reconcile_live_outreach_sheets",
                    "clear_bounce_circuit_breaker",
                    "bounce_circuit_breaker_status",
                ],
            )
            stdout_text = stdout_buf.getvalue()
            self.assertIn("previousWindowFloorIso=2026-12-20T00:00:00.000Z", stdout_text)
            self.assertIn("windowFloorIso=2026-12-31T12:00:00.000Z", stdout_text)
            self.assertNotIn("secret-e2e-reset-token", stdout_text)

            with open(summary_path, encoding="utf-8") as fh:
                summary_md = fh.read()
            self.assertIn("Bounce Circuit Breaker Reset", summary_md)
            self.assertIn("`2026-12-20T00:00:00.000Z`", summary_md)
            self.assertIn("`2026-12-31T12:00:00.000Z`", summary_md)
            self.assertIn("Post-reset verification (`tripped`):** `False`", summary_md)
            self.assertNotIn("secret-e2e-reset-token", summary_md)

            with open(json_out_path, encoding="utf-8") as fh:
                saved = json.load(fh)
            self.assertEqual(
                saved["circuitBreakerReset"]["windowFloorIso"], "2026-12-31T12:00:00.000Z"
            )
            self.assertFalse(saved["postResetCircuitBreaker"]["tripped"])

        # Post-reset verification failure: if tripped stays True, exit non-zero
        def fake_still_tripped(req, timeout=120):
            body = json.loads(req.data.decode("utf-8"))
            action = body["action"]
            if action == "reconcile_live_outreach_sheets":
                return _FakeResponse(
                    200, json.dumps(self._sample_response(dry_run=False, tripped=True))
                )
            if action == "clear_bounce_circuit_breaker":
                return _FakeResponse(
                    200,
                    json.dumps(
                        {
                            "status": "ok",
                            "action": "clear_bounce_circuit_breaker",
                            "result": {
                                "cleared": True,
                                "previousCooldownUntil": None,
                                "previousWindowFloorIso": None,
                                "windowFloorIso": "2026-12-31T12:00:00.000Z",
                            },
                        }
                    ),
                )
            still_tripped = self._sample_circuit_breaker(tripped=True)
            return _FakeResponse(
                200,
                json.dumps(
                    {
                        "status": "ok",
                        "action": "bounce_circuit_breaker_status",
                        "circuitBreaker": still_tripped,
                        "result": still_tripped,
                    }
                ),
            )

        stderr_buf = io.StringIO()
        stdout_buf2 = io.StringIO()
        with (
            mock.patch(
                "scripts.gas_http_client.urllib.request.urlopen", side_effect=fake_still_tripped
            ),
            mock.patch("sys.stderr", stderr_buf),
            redirect_stdout(stdout_buf2),
        ):
            rc_fail = reconcile_outreach_sheets.main(
                [
                    "--reset-bounce-breaker",
                    "--webapp-url",
                    "https://example.invalid/exec",
                    "--api-token",
                    "secret-still-tripped-token",
                ]
            )
        self.assertEqual(rc_fail, 1)
        self.assertIn("still tripped after reset", stderr_buf.getvalue())
        self.assertNotIn("secret-still-tripped-token", stderr_buf.getvalue())


class TestOutreachWorkflowAndRunbookContract(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with open(WORKFLOW_PATH, encoding="utf-8") as fh:
            cls.workflow_text = fh.read()

    def test_deploy_workflow_wires_outreach_detection_and_independent_job(self):
        self.assertIn("deploy_gas_outreach:", self.workflow_text)
        self.assertIn("python3 scripts/deploy_gas_outreach.py --dry-run", self.workflow_text)
        self.assertIn("python3 scripts/deploy_gas_outreach.py --detect-changes", self.workflow_text)
        self.assertIn(
            "deploy_gas_outreach: ${{ steps.outreach_changes.outputs.deploy_gas_outreach }}",
            self.workflow_text,
        )

        job_start = self.workflow_text.index("\n  deploy_gas_outreach:")
        job_end = self.workflow_text.index("\n  compile_and_stage:", job_start)
        job_block = self.workflow_text[job_start:job_end]

        self.assertIn(
            "github.event_name != 'pull_request' && needs.detect_changes.outputs.deploy_gas_outreach == 'true'",
            job_block,
        )
        self.assertIn("uses: ./.github/actions/deploy-clasp", job_block)
        self.assertIn("clasprc-json: ${{ secrets.CLASPRC_JSON }}", job_block)
        self.assertIn("OUTREACH_DEPLOYMENT_ID: ${{ secrets.OUTREACH_DEPLOYMENT_ID }}", job_block)
        self.assertIn("OUTREACH_WEBAPP_URL: ${{ secrets.OUTREACH_WEBAPP_URL }}", job_block)
        self.assertIn("OUTREACH_API_TOKEN: ${{ secrets.OUTREACH_API_TOKEN }}", job_block)
        self.assertIn("python3 scripts/deploy_gas_outreach.py", job_block)

        action_path = os.path.join(ROOT_DIR, ".github", "actions", "deploy-clasp", "action.yml")
        with open(action_path, encoding="utf-8") as fh:
            action_text = fh.read()
        self.assertIn("npm ci --no-audit --no-fund", action_text)
        self.assertIn("umask 077", action_text)
        self.assertIn('chmod 600 "$HOME/.clasprc.json"', action_text)
        self.assertRegex(
            action_text,
            r"name: Clean up clasp credentials\n      if: always\(\)\n      shell: bash\n      run: rm -f \"\$HOME/\.clasprc\.json\"",
        )

        # Hosting deploy job must stay independent of deploy_gas_outreach
        deploy_start = self.workflow_text.index("\n  deploy:\n")
        next_job_match = re.search(
            r"(?m)^  [a-zA-Z0-9_-]+:", self.workflow_text[deploy_start + 10 :]
        )
        deploy_end = (
            deploy_start + 10 + next_job_match.start()
            if next_job_match
            else len(self.workflow_text)
        )
        deploy_block = self.workflow_text[deploy_start:deploy_end]
        self.assertNotIn("deploy_gas_outreach", deploy_block)

    def test_deploy_workflow_gates_outreach_on_secret_presence_and_preserves_dispatch_fail_fast(
        self,
    ):
        detect_start = self.workflow_text.index("\n  detect_changes:")
        detect_end = self.workflow_text.index("\n  deploy_gas:", detect_start)
        detect_block = self.workflow_text[detect_start:detect_end]

        self.assertIn(
            "outreach_secrets_configured: ${{ steps.outreach_secrets.outputs.outreach_secrets_configured }}",
            detect_block,
        )
        self.assertIn("OUTREACH_DEPLOYMENT_ID: ${{ secrets.OUTREACH_DEPLOYMENT_ID }}", detect_block)
        self.assertIn("OUTREACH_WEBAPP_URL: ${{ secrets.OUTREACH_WEBAPP_URL }}", detect_block)
        self.assertIn("OUTREACH_API_TOKEN: ${{ secrets.OUTREACH_API_TOKEN }}", detect_block)
        self.assertIn(
            f"- name: {deploy_gas_outreach.MISSING_SECRETS_MARKER_STEP}",
            detect_block,
        )
        self.assertIn("id: outreach_missing_secrets_marker", detect_block)
        self.assertIn(
            "steps.outreach_changes.outputs.deploy_gas_outreach == 'true'",
            detect_block,
        )
        self.assertIn(
            "steps.outreach_secrets.outputs.outreach_secrets_configured != 'true'",
            detect_block,
        )

        job_start = self.workflow_text.index("\n  deploy_gas_outreach:")
        job_end = self.workflow_text.index("\n  compile_and_stage:", job_start)
        job_block = self.workflow_text[job_start:job_end]
        self.assertIn(
            "((github.event_name == 'workflow_dispatch' && inputs.deploy_gas_outreach == true) || needs.detect_changes.outputs.outreach_secrets_configured == 'true')",
            job_block,
        )

        # Execute the exact outreach_secrets step shell block to verify behavior and non-leakage
        step_match = re.search(
            r"id: outreach_secrets\n(?:        .*\n)*?        run: \|\n((?:          .*\n)+)",
            detect_block,
        )
        self.assertIsNotNone(step_match, "Could not locate outreach_secrets step in deploy.yml")
        assert step_match is not None
        step_script = "\n".join(line[10:] for line in step_match.group(1).splitlines())

        with tempfile.TemporaryDirectory() as tmpdir:

            def run_secret_check(env_vars):
                gh_out = os.path.join(tmpdir, "github_output.txt")
                if os.path.exists(gh_out):
                    os.remove(gh_out)
                env = {
                    "PATH": os.environ.get("PATH", ""),
                    "GITHUB_OUTPUT": gh_out,
                    "EVENT_NAME": "push",
                    "DEPLOY_GAS_OUTREACH": "true",
                    "OUTREACH_DEPLOYMENT_ID": "",
                    "OUTREACH_WEBAPP_URL": "",
                    "OUTREACH_API_TOKEN": "",
                    **env_vars,
                }
                res = subprocess.run(
                    ["bash", "-euo", "pipefail", "-c", step_script],
                    env=env,
                    capture_output=True,
                    text=True,
                    check=True,
                )
                with open(gh_out, encoding="utf-8") as fh:
                    out_content = fh.read().strip()
                return out_content, res.stdout

            # Push with outreach changes and missing secrets -> false + ::warning::
            out_missing, stdout_missing = run_secret_check(
                {"EVENT_NAME": "push", "DEPLOY_GAS_OUTREACH": "true"}
            )
            self.assertEqual(out_missing, "outreach_secrets_configured=false")
            self.assertIn("::warning::", stdout_missing)

            # Explicit manual workflow_dispatch with deploy_gas_outreach=true -> false, no skip warning (fails fast)
            out_dispatch, stdout_dispatch = run_secret_check(
                {
                    "EVENT_NAME": "workflow_dispatch",
                    "DEPLOY_GAS_OUTREACH": "true",
                    "DISPATCH_DEPLOY_GAS_OUTREACH": "true",
                }
            )
            self.assertEqual(out_dispatch, "outreach_secrets_configured=false")
            self.assertNotIn("::warning::", stdout_dispatch)

            # Automated workflow_dispatch (auto_detect_gas=true, deploy_gas_outreach=false) -> false + ::warning:: (skips cleanly)
            out_auto_dispatch, stdout_auto_dispatch = run_secret_check(
                {
                    "EVENT_NAME": "workflow_dispatch",
                    "DEPLOY_GAS_OUTREACH": "true",
                    "DISPATCH_DEPLOY_GAS_OUTREACH": "false",
                }
            )
            self.assertEqual(out_auto_dispatch, "outreach_secrets_configured=false")
            self.assertIn("::warning::", stdout_auto_dispatch)

            # Configured with token + deployment ID -> true, never leaks secret values
            out_id, stdout_id = run_secret_check(
                {
                    "OUTREACH_API_TOKEN": "top-secret-token-value",
                    "OUTREACH_DEPLOYMENT_ID": "AKfycbSecretDeployId",
                }
            )
            self.assertEqual(out_id, "outreach_secrets_configured=true")
            self.assertNotIn("top-secret-token-value", stdout_id)
            self.assertNotIn("AKfycbSecretDeployId", stdout_id)
            self.assertNotIn("top-secret-token-value", out_id)

            # Configured with token + webapp URL -> true, never leaks secret values
            out_url, stdout_url = run_secret_check(
                {
                    "OUTREACH_API_TOKEN": "top-secret-token-value",
                    "OUTREACH_WEBAPP_URL": "https://script.google.com/macros/s/AKfycbSecretUrl/exec",
                }
            )
            self.assertEqual(out_url, "outreach_secrets_configured=true")
            self.assertNotIn("top-secret-token-value", stdout_url)
            self.assertNotIn("AKfycbSecretUrl", stdout_url)

            # Missing API token even when deployment ID is present -> false
            out_no_token, stdout_no_token = run_secret_check(
                {"OUTREACH_DEPLOYMENT_ID": "AKfycbOnlyId"}
            )
            self.assertEqual(out_no_token, "outreach_secrets_configured=false")
            self.assertIn("::warning::", stdout_no_token)

    def test_outreach_readme_documents_deploy_oauth_and_script_properties(self):
        self.assertTrue(os.path.isfile(OUTREACH_README_PATH))
        with open(OUTREACH_README_PATH, encoding="utf-8") as fh:
            readme = fh.read()
        for required_token in (
            "scripts/deploy_gas_outreach.py",
            "CLASPRC_JSON",
            "script.scriptapp",
            "OUTREACH_API_TOKEN",
            "OUTREACH_BATCH_SEND_CAP",
            "OUTREACH_QUOTA_RESERVE",
            "OUTREACH_AUTO_RESUME_ENABLED",
            "OUTREACH_AUTO_RESUME_BATCH_CAP",
        ):
            self.assertIn(
                required_token, readme, msg=f"Missing {required_token!r} in gas_outreach/README.md"
            )

    def test_deploy_workflow_wires_post_deploy_reconciliation_and_dispatch_inputs(self):
        # workflow_dispatch exposes reconciliation and breaker reset boolean inputs defaulting to false
        self.assertIn("reconcile_outreach_sheets:", self.workflow_text)
        self.assertIn("reconcile_outreach_dry_run:", self.workflow_text)
        self.assertIn("reset_bounce_circuit_breaker:", self.workflow_text)

        # deploy_gas_outreach invokes reconcile_outreach_sheets.py right after clasp deploy
        job_start = self.workflow_text.index("\n  deploy_gas_outreach:")
        reconcile_job_start = self.workflow_text.index("\n  reconcile_outreach_sheets:", job_start)
        deploy_outreach_block = self.workflow_text[job_start:reconcile_job_start]

        clasp_idx = deploy_outreach_block.index(
            "Deploy Outreach Apps Script via clasp with live smoke test"
        )
        reconcile_idx = deploy_outreach_block.index("Reconcile live Outreach sheets")
        self.assertGreater(
            reconcile_idx,
            clasp_idx,
            "Reconciliation step must run immediately after clasp deploy + live smoke test",
        )
        self.assertIn(
            "python3 scripts/reconcile_outreach_sheets.py --defer-on-busy", deploy_outreach_block
        )
        self.assertIn(
            "python3 scripts/reconcile_outreach_sheets.py --defer-on-busy --reset-bounce-breaker",
            deploy_outreach_block,
        )
        self.assertIn(
            "python3 scripts/reconcile_outreach_sheets.py --dry-run", deploy_outreach_block
        )
        self.assertIn(
            "RESET_BOUNCE_BREAKER: ${{ github.event_name == 'workflow_dispatch' && inputs.reset_bounce_circuit_breaker == true && inputs.reconcile_outreach_dry_run != true }}",
            deploy_outreach_block,
        )

        # Standalone workflow_dispatch reconciliation job runs when reconcile_outreach_sheets=true
        # or reset_bounce_circuit_breaker=true and deploy_gas_outreach is not already running
        compile_start = self.workflow_text.index("\n  compile_and_stage:", reconcile_job_start)
        reconcile_job_block = self.workflow_text[reconcile_job_start:compile_start]
        self.assertIn("github.event_name != 'pull_request'", reconcile_job_block)
        self.assertIn("github.event_name == 'workflow_dispatch'", reconcile_job_block)
        self.assertIn("inputs.reconcile_outreach_sheets == true", reconcile_job_block)
        self.assertIn("inputs.reset_bounce_circuit_breaker == true", reconcile_job_block)
        self.assertIn(
            "needs.detect_changes.outputs.deploy_gas_outreach != 'true'",
            reconcile_job_block,
        )
        self.assertIn(
            "RESET_BOUNCE_BREAKER: ${{ github.event_name == 'workflow_dispatch' && inputs.reset_bounce_circuit_breaker == true && inputs.reconcile_outreach_dry_run != true }}",
            reconcile_job_block,
        )
        self.assertIn("python3 scripts/reconcile_outreach_sheets.py --dry-run", reconcile_job_block)
        self.assertIn(
            "python3 scripts/reconcile_outreach_sheets.py --reset-bounce-breaker",
            reconcile_job_block,
        )
        self.assertIn("python3 scripts/reconcile_outreach_sheets.py", reconcile_job_block)

    def test_reconcile_cli_reset_only_verifies_lease_and_clears_scope(self):
        secret_token = "super-secret-ops-token-999"
        secret_url = "https://script.google.com/macros/s/AKfycbVerySecretOpsUrl/exec"
        calls: list[dict] = []

        def fake_post(url, payload, **kwargs):
            calls.append({"url": url, "payload": dict(payload)})
            action = payload.get("action")
            if action == "bounce_circuit_breaker_status":
                if len(calls) == 1:
                    return {
                        "status": "ok",
                        "sendLeaseActive": False,
                        "circuitBreaker": {
                            "tripped": True,
                            "reason": "bounce_rate_exceeded",
                            "bounceRatePct": 20.5,
                            "bouncedCount": 15,
                            "totalDispatched": 73,
                        },
                    }
                return {
                    "status": "ok",
                    "sendLeaseActive": False,
                    "circuitBreaker": {
                        "tripped": False,
                        "reason": "ok",
                        "bounceRatePct": 0,
                        "bouncedCount": 0,
                        "totalDispatched": 0,
                        "byLang": {
                            "en": {"tripped": False, "state": "ACTIVE", "reason": "ok"},
                            "es": {
                                "tripped": True,
                                "state": "CANARY",
                                "reason": "bounce_rate_canary",
                            },
                            "pt": {"tripped": False, "state": "ACTIVE", "reason": "ok"},
                        },
                        "byTab": {
                            "Outreach - English": {
                                "state": "ACTIVE",
                                "tripped": False,
                                "reason": "ok",
                                "bounceRatePct": 0,
                                "bouncedCount": 0,
                                "totalDispatched": 0,
                                "canarySentToday": 0,
                                "readyCount": 36,
                            },
                            "Outreach - Spanish": {
                                "state": "CANARY",
                                "tripped": True,
                                "reason": "bounce_rate_canary",
                                "bounceRatePct": 40,
                                "bouncedCount": 10,
                                "totalDispatched": 25,
                                "canarySentToday": 0,
                                "readyCount": 37,
                            },
                            "Outreach - Portuguese": {
                                "state": "ACTIVE",
                                "tripped": False,
                                "reason": "ok",
                                "bounceRatePct": 0,
                                "bouncedCount": 0,
                                "totalDispatched": 0,
                                "canarySentToday": 0,
                                "readyCount": 30,
                            },
                        },
                    },
                }
            if action == "clear_bounce_circuit_breaker":
                return {
                    "status": "ok",
                    "result": {
                        "cleared": True,
                        "scope": payload.get("lang") or "all",
                        "previousWindowFloorIso": None,
                        "windowFloorIso": "2027-01-01T12:00:00.000Z",
                        "previousCooldownUntil": None,
                    },
                }
            raise AssertionError(f"Unexpected action: {action}")

        with tempfile.TemporaryDirectory() as tmpdir:
            summary_path = os.path.join(tmpdir, "summary.md")
            json_path = os.path.join(tmpdir, "result.json")
            stdout_buf = io.StringIO()
            stderr_buf = io.StringIO()
            with (
                mock.patch.object(
                    reconcile_outreach_sheets, "post_gas_json", side_effect=fake_post
                ),
                contextlib.redirect_stdout(stdout_buf),
                contextlib.redirect_stderr(stderr_buf),
            ):
                rc = reconcile_outreach_sheets.main(
                    [
                        "--reset-only",
                        "--lang",
                        "en",
                        "--webapp-url",
                        secret_url,
                        "--api-token",
                        secret_token,
                        "--step-summary-path",
                        summary_path,
                        "--json-out",
                        json_path,
                    ]
                )
            self.assertEqual(rc, 0, msg=stderr_buf.getvalue())
            self.assertEqual(
                [c["payload"]["action"] for c in calls],
                [
                    "bounce_circuit_breaker_status",
                    "clear_bounce_circuit_breaker",
                    "bounce_circuit_breaker_status",
                ],
            )
            self.assertEqual(calls[1]["payload"].get("lang"), "en")
            summary_text = pathlib.Path(summary_path).read_text(encoding="utf-8")
            self.assertIn("Outreach - English", summary_text)
            self.assertIn("ACTIVE", summary_text)
            self.assertNotIn(secret_token, summary_text)
            self.assertNotIn(secret_url, summary_text)
            self.assertNotIn(secret_token, stdout_buf.getvalue())
            self.assertNotIn(secret_url, stdout_buf.getvalue())
            json_data = json.loads(pathlib.Path(json_path).read_text(encoding="utf-8"))
            self.assertEqual(json_data["action"], "reset_only")
            self.assertEqual(json_data["scope"], "en")

    def test_reconcile_cli_reset_only_blocks_when_send_lease_active_and_rejects_bad_flags(self):
        calls: list[str] = []

        def fake_post_locked(url, payload, **kwargs):
            calls.append(payload.get("action"))
            return {
                "status": "ok",
                "sendLeaseActive": True,
                "circuitBreaker": {"tripped": True, "reason": "bounce_rate_exceeded"},
            }

        with (
            mock.patch.object(
                reconcile_outreach_sheets, "post_gas_json", side_effect=fake_post_locked
            ),
            contextlib.redirect_stdout(io.StringIO()),
            contextlib.redirect_stderr(io.StringIO()) as err_buf,
        ):
            rc_fail = reconcile_outreach_sheets.main(
                [
                    "--reset-only",
                    "--deployment-id",
                    "AKfycbLeaseTest",
                    "--api-token",
                    "tok-123",
                ]
            )
        self.assertEqual(rc_fail, 1)
        self.assertIn("OUTREACH_SEND_LEASE", err_buf.getvalue())
        self.assertEqual(
            calls,
            ["bounce_circuit_breaker_status"],
            "Must never call clear_bounce_circuit_breaker when sendLeaseActive is True",
        )

        # Incompatible flags rejected without network calls
        for bad_args in (
            ["--reset-only", "--dry-run"],
            ["--reset-only", "--breaker-status-only"],
            ["--reset-only", "--reset-bounce-breaker"],
        ):
            with (
                mock.patch.object(reconcile_outreach_sheets, "post_gas_json") as mock_post,
                contextlib.redirect_stderr(io.StringIO()),
            ):
                rc_bad = reconcile_outreach_sheets.main(bad_args)
            self.assertEqual(rc_bad, 1)
            mock_post.assert_not_called()

    def test_standalone_outreach_ops_workflow_is_decoupled_from_site_deploy(self):
        ops_workflow_path = os.path.join(ROOT_DIR, ".github", "workflows", "outreach_ops.yml")
        self.assertTrue(os.path.isfile(ops_workflow_path))
        ops_text = pathlib.Path(ops_workflow_path).read_text(encoding="utf-8")

        self.assertIn("workflow_dispatch:", ops_text)
        for expected_action in (
            "status",
            "reconcile_dry_run",
            "reconcile",
            "reconcile_and_reset",
            "reset_only",
        ):
            self.assertIn(expected_action, ops_text)
        for expected_lang in ("all", "en", "es", "pt"):
            self.assertIn(f"- {expected_lang}", ops_text)

        self.assertIn("scripts/reconcile_outreach_sheets.py --breaker-status-only", ops_text)
        self.assertIn("scripts/reconcile_outreach_sheets.py --dry-run", ops_text)
        self.assertIn("scripts/reconcile_outreach_sheets.py --reset-bounce-breaker", ops_text)
        self.assertIn("scripts/reconcile_outreach_sheets.py --reset-only", ops_text)
        self.assertIn("timeout-minutes:", ops_text)
        self.assertIn("persist-credentials: false", ops_text)

        # Must never couple to site build, lint, or Firebase Hosting deploy jobs
        for forbidden in ("ci_gate", "lint_gate", "compile_and_stage", "firebase", "npm "):
            self.assertNotIn(
                forbidden,
                ops_text.lower(),
                msg=f"outreach_ops.yml must stay decoupled from {forbidden!r}",
            )


if __name__ == "__main__":
    unittest.main()
