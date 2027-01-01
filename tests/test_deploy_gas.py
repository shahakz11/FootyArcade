import io
import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest
import urllib.error
from contextlib import redirect_stdout
from unittest import mock

import scripts.deploy_gas as deploy_gas

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WORKFLOW_PATH = os.path.join(ROOT_DIR, ".github", "workflows", "deploy.yml")
PACKAGE_JSON_PATH = os.path.join(ROOT_DIR, "package.json")
AGENTS_MD_PATH = os.path.join(ROOT_DIR, "AGENTS.md")
README_MD_PATH = os.path.join(ROOT_DIR, "README.md")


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


class TestDeployGasScript(unittest.TestCase):
    def test_build_clasp_cmd_prefers_local_bin(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            bin_dir = os.path.join(tmpdir, "node_modules", ".bin")
            os.makedirs(bin_dir)
            bin_name = "clasp.cmd" if os.name == "nt" else "clasp"
            bin_path = os.path.join(bin_dir, bin_name)
            with open(bin_path, "w", encoding="utf-8") as fh:
                fh.write("#!/bin/sh\n")

            cmd = deploy_gas.build_clasp_cmd(["push", "-f"], root_dir=tmpdir)
            self.assertEqual(cmd, [bin_path, "push", "-f"])

    def test_build_clasp_cmd_falls_back_to_pinned_npx(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            cmd = deploy_gas.build_clasp_cmd(["deploy", "-i", "ID"], root_dir=tmpdir)
            self.assertEqual(
                cmd,
                ["npx", "--yes", f"@google/clasp@{deploy_gas.CLASP_VERSION}", "deploy", "-i", "ID"],
            )
            self.assertNotIn("@google/clasp", [cmd[1]])

    def test_package_json_pins_exact_clasp_version(self):
        with open(PACKAGE_JSON_PATH, encoding="utf-8") as fh:
            pkg = json.load(fh)
        dev_deps = pkg.get("devDependencies", {})
        self.assertIn("@google/clasp", dev_deps)
        self.assertEqual(dev_deps["@google/clasp"], deploy_gas.CLASP_VERSION)
        self.assertFalse(dev_deps["@google/clasp"].startswith(("^", "~")))

    def test_validate_clasp_config_accepts_playmaker_script_id(self):
        clasp_path = os.path.join(ROOT_DIR, "gas", ".clasp.json")
        cfg = deploy_gas.validate_clasp_config(clasp_path)
        self.assertEqual(cfg["scriptId"], deploy_gas.EXPECTED_SCRIPT_ID)

    def test_validate_clasp_config_rejects_outreach_script_id(self):
        root_clasp_path = os.path.join(ROOT_DIR, ".clasp.json")
        with self.assertRaises(RuntimeError):
            deploy_gas.validate_clasp_config(root_clasp_path)

    def test_validate_clasp_config_rejects_wrong_root_dir(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            bad_clasp = os.path.join(tmpdir, ".clasp.json")
            with open(bad_clasp, "w", encoding="utf-8") as fh:
                json.dump(
                    {
                        "scriptId": deploy_gas.EXPECTED_SCRIPT_ID,
                        "rootDir": "gas_outreach",
                    },
                    fh,
                )
            with self.assertRaises(RuntimeError) as cm:
                deploy_gas.validate_clasp_config(bad_clasp)
            self.assertIn("Unexpected rootDir", str(cm.exception))

    def test_validate_appsscript_manifest_accepts_backend_manifest_and_rejects_missing_scopes(self):
        manifest = deploy_gas.validate_appsscript_manifest(deploy_gas.APPSSCRIPT_JSON)
        for scope in deploy_gas.REQUIRED_OAUTH_SCOPES:
            self.assertIn(scope, manifest["oauthScopes"])

        with tempfile.TemporaryDirectory() as tmpdir:
            bad_manifest = os.path.join(tmpdir, "appsscript.json")
            with open(bad_manifest, "w", encoding="utf-8") as fh:
                json.dump({"oauthScopes": ["https://www.googleapis.com/auth/spreadsheets"]}, fh)
            with self.assertRaises(RuntimeError) as cm:
                deploy_gas.validate_appsscript_manifest(bad_manifest)
            self.assertIn("script.external_request", str(cm.exception))

    def test_dry_run_exits_zero_without_running_clasp_and_cleans_up_staged_code_js(self):
        with mock.patch("scripts.clasp_deploy_utils.subprocess.run") as mock_run:
            buf = io.StringIO()
            with redirect_stdout(buf):
                with self.assertRaises(SystemExit) as cm:
                    deploy_gas.main(["--dry-run"])
            self.assertEqual(cm.exception.code, 0)
            mock_run.assert_not_called()
            self.assertFalse(os.path.exists(deploy_gas.DEST_JS))

    def test_validation_error_and_push_failure_leave_no_stale_gas_code_js(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            fake_gas_dir = os.path.join(tmpdir, "gas")
            os.makedirs(fake_gas_dir, exist_ok=True)
            fake_dest_js = os.path.join(fake_gas_dir, "Code.js")
            with open(os.path.join(fake_gas_dir, ".clasp.json"), "w", encoding="utf-8") as fh:
                json.dump({"scriptId": "wrong-id", "rootDir": "."}, fh)

            buf = io.StringIO()
            with (
                mock.patch.object(deploy_gas, "GAS_DIR", fake_gas_dir),
                mock.patch.object(deploy_gas, "DEST_JS", fake_dest_js),
                redirect_stdout(buf),
            ):
                with self.assertRaises(SystemExit) as cm:
                    deploy_gas.main(["--dry-run"])
            self.assertEqual(cm.exception.code, 1)
            self.assertFalse(os.path.exists(fake_dest_js))

        # Push failure cleans up gas/Code.js
        versions_ok = subprocess.CompletedProcess(
            args=["clasp"], returncode=0, stdout="~ 10 Versions ~\n10 - prev\n", stderr=""
        )
        deployments_ok = subprocess.CompletedProcess(
            args=["clasp"],
            returncode=0,
            stdout=f"2 Deployments.\n- AKfycbHEAD @HEAD\n- {deploy_gas.DEPLOYMENT_ID} @10 - prev\n",
            stderr="",
        )
        pull_ok = subprocess.CompletedProcess(
            args=["clasp", "pull"], returncode=0, stdout="Pulled", stderr=""
        )
        push_fail = subprocess.CompletedProcess(
            args=["clasp"], returncode=2, stdout="", stderr="push boom"
        )
        buf_fail = io.StringIO()
        with (
            mock.patch(
                "scripts.clasp_deploy_utils.subprocess.run",
                side_effect=[versions_ok, deployments_ok, pull_ok, push_fail],
            ),
            redirect_stdout(buf_fail),
        ):
            with self.assertRaises(SystemExit) as cm_fail:
                deploy_gas.main([])
        self.assertEqual(cm_fail.exception.code, 2)
        self.assertFalse(os.path.exists(deploy_gas.DEST_JS))

    def test_claspignore_files_exist_and_exclude_non_source_files(self):
        gas_ignore = os.path.join(ROOT_DIR, "gas", ".claspignore")
        self.assertTrue(os.path.isfile(gas_ignore))
        with open(gas_ignore, encoding="utf-8") as fh:
            content = fh.read()
        for pattern in ("README.md", "**/*.md", "**/*.bak", "**/*.tmp", "**/.*"):
            self.assertIn(pattern, content)

    def test_verify_web_app_health_success(self):
        with mock.patch(
            "scripts.deploy_gas.urllib.request.urlopen",
            return_value=_FakeResponse(
                200, "<h3>FootyArcade Analytics & VAR Webhook is active!</h3>"
            ),
        ):
            ok, msg = deploy_gas.verify_web_app_health("https://example.invalid/exec")
        self.assertTrue(ok)
        self.assertIn("200", msg)

    def test_verify_web_app_health_unexpected_body(self):
        with (
            mock.patch(
                "scripts.deploy_gas.urllib.request.urlopen",
                return_value=_FakeResponse(200, "<html>Google Sign In</html>"),
            ) as mock_open,
            mock.patch("scripts.gas_http_client.time.sleep") as mock_sleep,
        ):
            ok, msg = deploy_gas.verify_web_app_health("https://example.invalid/exec")
        self.assertFalse(ok)
        self.assertIn("200", msg)
        self.assertEqual(mock_open.call_count, 4)
        self.assertEqual(mock_sleep.call_count, 3)

    def test_verify_web_app_health_non_200(self):
        with (
            mock.patch(
                "scripts.deploy_gas.urllib.request.urlopen",
                return_value=_FakeResponse(503, "FootyArcade unavailable"),
            ) as mock_open,
            mock.patch("scripts.gas_http_client.time.sleep") as mock_sleep,
        ):
            ok, msg = deploy_gas.verify_web_app_health("https://example.invalid/exec")
        self.assertFalse(ok)
        self.assertIn("503", msg)
        self.assertEqual(mock_open.call_count, 4)
        self.assertEqual(mock_sleep.call_count, 3)

    def test_verify_web_app_health_network_error(self):
        with (
            mock.patch(
                "scripts.deploy_gas.urllib.request.urlopen",
                side_effect=urllib.error.URLError("timed out"),
            ) as mock_open,
            mock.patch("scripts.gas_http_client.time.sleep") as mock_sleep,
        ):
            ok, msg = deploy_gas.verify_web_app_health("https://example.invalid/exec")
        self.assertFalse(ok)
        self.assertIn("timed out", msg)
        self.assertEqual(mock_open.call_count, 4)
        self.assertEqual(mock_sleep.call_count, 3)

    def test_verify_web_app_health_retries_transient_blip_and_fails_fast_on_403(self):
        transient_sequence = [
            urllib.error.HTTPError(
                "https://example.invalid/exec", 429, "Too Many Requests", {}, io.BytesIO(b"")
            ),
            _FakeResponse(200, "<html>Temporary Google Error</html>"),
            _FakeResponse(200, "<h3>FootyArcade Analytics & VAR Webhook is active!</h3>"),
        ]
        with (
            mock.patch(
                "scripts.deploy_gas.urllib.request.urlopen", side_effect=transient_sequence
            ) as mock_open,
            mock.patch("scripts.gas_http_client.time.sleep") as mock_sleep,
        ):
            ok, msg = deploy_gas.verify_web_app_health("https://example.invalid/exec")
        self.assertTrue(ok)
        self.assertIn("200", msg)
        self.assertEqual(mock_open.call_count, 3)
        self.assertEqual(mock_sleep.call_count, 2)

        with (
            mock.patch(
                "scripts.deploy_gas.urllib.request.urlopen",
                side_effect=urllib.error.HTTPError(
                    "https://example.invalid/exec", 403, "Forbidden", {}, io.BytesIO(b"")
                ),
            ) as mock_403,
            mock.patch("scripts.gas_http_client.time.sleep") as mock_sleep_403,
        ):
            ok_403, msg_403 = deploy_gas.verify_web_app_health("https://example.invalid/exec")
        self.assertFalse(ok_403)
        self.assertIn("403", msg_403)
        self.assertEqual(mock_403.call_count, 1)
        mock_sleep_403.assert_not_called()

    def test_strict_mode_rolls_back_and_exits_nonzero_on_failed_health_check(self):
        versions_ok = subprocess.CompletedProcess(
            args=["clasp"], returncode=0, stdout="~ 41 Versions ~\n41 - Previous\n", stderr=""
        )
        deployments_ok = subprocess.CompletedProcess(
            args=["clasp"],
            returncode=0,
            stdout=f"2 Deployments.\n- AKfycbHEAD @HEAD\n- {deploy_gas.DEPLOYMENT_ID} @41 - Prev\n",
            stderr="",
        )
        fake_ok = subprocess.CompletedProcess(args=["clasp"], returncode=0, stdout="ok", stderr="")
        with (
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
                "scripts.deploy_gas.urllib.request.urlopen",
                return_value=_FakeResponse(200, "unexpected body"),
            ),
            mock.patch("scripts.gas_http_client.time.sleep"),
        ):
            buf = io.StringIO()
            with redirect_stdout(buf):
                with self.assertRaises(SystemExit) as cm:
                    deploy_gas.main(["--strict", "--description", "CI deploy abc1234"])
            self.assertEqual(cm.exception.code, 1)
            self.assertFalse(os.path.exists(deploy_gas.DEST_JS))
            self.assertEqual(mock_run.call_count, 7)
            snapshot_dir = mock_run.call_args_list[2].kwargs["cwd"]
            self.assertEqual(mock_run.call_args_list[2].args[0][-1:], ["pull"])
            deploy_call_cmd = mock_run.call_args_list[4].args[0]
            self.assertIn(deploy_gas.DEPLOYMENT_ID, deploy_call_cmd)
            self.assertIn("CI deploy abc1234", deploy_call_cmd)
            restore_head_call = mock_run.call_args_list[5]
            self.assertEqual(restore_head_call.args[0][-2:], ["push", "-f"])
            self.assertEqual(restore_head_call.kwargs["cwd"], snapshot_dir)
            rollback_call_cmd = mock_run.call_args_list[6].args[0]
            self.assertEqual(
                rollback_call_cmd[-7:],
                [
                    "deploy",
                    "-i",
                    deploy_gas.DEPLOYMENT_ID,
                    "-V",
                    "41",
                    "-d",
                    "Rollback: backend strict health check failed",
                ],
            )
            self.assertFalse(os.path.exists(snapshot_dir))
            self.assertIn("Restored @HEAD", buf.getvalue())
            self.assertIn("Rolled back", buf.getvalue())

    def test_strict_mode_exits_nonzero_on_network_error(self):
        fake_ok = subprocess.CompletedProcess(args=["clasp"], returncode=0, stdout="ok", stderr="")
        with (
            mock.patch(
                "scripts.clasp_deploy_utils.subprocess.run", return_value=fake_ok
            ) as mock_run,
            mock.patch(
                "scripts.deploy_gas.urllib.request.urlopen",
                side_effect=urllib.error.URLError("connection refused"),
            ),
            mock.patch("scripts.gas_http_client.time.sleep"),
        ):
            buf = io.StringIO()
            with redirect_stdout(buf):
                with self.assertRaises(SystemExit) as cm:
                    deploy_gas.main(["--strict"])
            self.assertEqual(cm.exception.code, 1)
            self.assertIn("Skipping automatic rollback", buf.getvalue())
            snapshot_dir = mock_run.call_args_list[2].kwargs["cwd"]
            self.assertFalse(os.path.exists(snapshot_dir))

    def test_version_cap_blocks_deploy_at_195_without_pushing(self):
        versions_195 = subprocess.CompletedProcess(
            args=["clasp"], returncode=0, stdout="~ 195 Versions ~\n195 - Cap\n", stderr=""
        )
        buf = io.StringIO()
        with (
            mock.patch(
                "scripts.clasp_deploy_utils.subprocess.run", side_effect=[versions_195]
            ) as mock_run,
            redirect_stdout(buf),
        ):
            with self.assertRaises(SystemExit) as cm:
                deploy_gas.main([])
        self.assertEqual(cm.exception.code, 1)
        self.assertEqual(mock_run.call_count, 1)
        self.assertIn("195/200", buf.getvalue())
        self.assertFalse(os.path.exists(deploy_gas.DEST_JS))

    def test_non_strict_mode_warns_and_succeeds_on_health_check_failure(self):
        fake_ok = subprocess.CompletedProcess(args=["clasp"], returncode=0, stdout="ok", stderr="")
        with (
            mock.patch(
                "scripts.clasp_deploy_utils.subprocess.run", return_value=fake_ok
            ) as mock_run,
            mock.patch(
                "scripts.deploy_gas.urllib.request.urlopen",
                side_effect=urllib.error.URLError("temporary outage"),
            ),
            mock.patch("scripts.gas_http_client.time.sleep"),
        ):
            buf = io.StringIO()
            with redirect_stdout(buf):
                deploy_gas.main(["--description", "Local test"])
            self.assertIn("non-fatal", buf.getvalue())
            self.assertFalse(os.path.exists(deploy_gas.DEST_JS))
            snapshot_dir = mock_run.call_args_list[2].kwargs["cwd"]
            self.assertFalse(os.path.exists(snapshot_dir))


class TestDeployWorkflowContract(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with open(WORKFLOW_PATH, encoding="utf-8") as fh:
            cls.workflow_text = fh.read()

    def test_workflow_yaml_parses_cleanly(self):
        ruby = shutil.which("ruby")
        if ruby:
            res = subprocess.run(
                [ruby, "-ryaml", "-e", f'YAML.load_file("{WORKFLOW_PATH}")'],
                capture_output=True,
                text=True,
            )
            self.assertEqual(res.returncode, 0, msg=res.stderr)

    def test_permissions_and_concurrency_declared(self):
        self.assertRegex(self.workflow_text, r"(?m)^permissions:\n  contents: read$")
        self.assertRegex(self.workflow_text, r"(?m)^concurrency:\n  group:")
        self.assertRegex(self.workflow_text, r"(?m)^  cancel-in-progress:")

    def test_workflow_dispatch_deploy_gas_input_defaults_false(self):
        self.assertRegex(
            self.workflow_text,
            r"workflow_dispatch:\n    inputs:\n      deploy_gas:\n(?:        .*\n)*?        type: boolean\n        required: false\n        default: false",
        )

    def test_detect_changes_job_runs_dry_run_and_outputs_deploy_gas(self):
        self.assertIn("detect_changes:", self.workflow_text)
        self.assertIn("python3 scripts/deploy_gas.py --dry-run", self.workflow_text)
        self.assertIn("python3 scripts/deploy_gas.py --detect-changes", self.workflow_text)
        self.assertIn("deploy_gas: ${{ steps.changes.outputs.deploy_gas }}", self.workflow_text)
        self.assertEqual(
            deploy_gas.GAS_WATCHED_PATHS,
            (
                "google-apps-script.js",
                "gas/",
                "gas/.claspignore",
                "scripts/deploy_gas.py",
                "scripts/clasp_deploy_utils.py",
                ".github/actions/deploy-clasp/action.yml",
            ),
        )
        detect_start = self.workflow_text.index("\n  detect_changes:")
        detect_end = self.workflow_text.index("\n  deploy_gas:", detect_start)
        detect_block = self.workflow_text[detect_start:detect_end]
        self.assertRegex(detect_block, r"(?m)^\s+fetch-depth:\s*0\s*$")
        self.assertNotIn("&& 0 ||", detect_block)
        self.assertRegex(
            detect_block,
            r"permissions:\s*\n\s+contents:\s*read\s*\n\s+actions:\s*read",
        )

    def test_deploy_gas_job_security_and_strict_mode(self):
        self.assertIn("deploy_gas:", self.workflow_text)
        job_start = self.workflow_text.index("\n  deploy_gas:")
        job_end = self.workflow_text.index("\n  deploy_gas_outreach:", job_start)
        job_block = self.workflow_text[job_start:job_end]

        self.assertIn("uses: ./.github/actions/deploy-clasp", job_block)
        self.assertIn("clasprc-json: ${{ secrets.CLASPRC_JSON }}", job_block)
        self.assertIn(
            'deploy-command: python3 scripts/deploy_gas.py --strict --description "CI deploy ${GITHUB_SHA}"',
            job_block,
        )

        action_path = os.path.join(ROOT_DIR, ".github", "actions", "deploy-clasp", "action.yml")
        with open(action_path, encoding="utf-8") as fh:
            action_text = fh.read()
        self.assertIn("npm ci --no-audit --no-fund", action_text)
        self.assertIn("umask 077", action_text)
        self.assertIn('chmod 600 "$HOME/.clasprc.json"', action_text)
        self.assertIn('rm -f "$HOME/.clasprc.json"', action_text)
        self.assertRegex(
            action_text,
            r"name: Clean up clasp credentials\n      if: always\(\)\n      shell: bash\n      run: rm -f \"\$HOME/\.clasprc\.json\"",
        )

    def test_hosting_deploy_gated_on_detect_changes_and_deploy_gas(self):
        self.assertRegex(
            self.workflow_text,
            r"deploy:\n    name: Deploy to Firebase Hosting\n    needs:\n(?:      - .+\n)*      - detect_changes\n      - deploy_gas",
        )
        self.assertIn("needs.detect_changes.result == 'success'", self.workflow_text)
        self.assertIn(
            "(needs.deploy_gas.result == 'success' || needs.deploy_gas.result == 'skipped')",
            self.workflow_text,
        )

    def test_docs_cover_release_commands_and_clasp_configs(self):
        for doc_path in (AGENTS_MD_PATH, README_MD_PATH):
            with open(doc_path, encoding="utf-8") as fh:
                content = fh.read()
            for token in (
                "npm run predeploy:gas",
                "npm run deploy:gas",
                "npm run deploy",
                "npm test",
                "gas/.clasp.json",
                ".clasp.json",
                "CLASPRC_JSON",
            ):
                self.assertIn(token, content, msg=f"Missing {token!r} in {doc_path}")

    def test_detect_changes_cli_invocation_and_event_scenarios(self):
        """Verify deploy.yml invokes scripts/deploy_gas.py --detect-changes across CI events."""
        match = re.search(
            r"id: changes\n(?:        .*\n)*?        run: \|\n((?:          .*\n)+)",
            self.workflow_text,
        )
        self.assertIsNotNone(match, "Could not locate detect_changes step in deploy.yml")
        step_cmd = "\n".join(line[10:] for line in match.group(1).splitlines()).strip()
        self.assertEqual(step_cmd, "python3 scripts/deploy_gas.py --detect-changes")

        with tempfile.TemporaryDirectory() as tmpdir:

            def git(*args):
                return subprocess.check_output(["git", *args], cwd=tmpdir, text=True).strip()

            git("init")
            git("config", "user.email", "test@example.com")
            git("config", "user.name", "Test")

            os.makedirs(os.path.join(tmpdir, "gas"), exist_ok=True)
            os.makedirs(os.path.join(tmpdir, "scripts"), exist_ok=True)
            for rel, body in (
                ("index.html", "v1"),
                ("google-apps-script.js", "v1"),
                ("gas/Code.js", "v1"),
                ("scripts/deploy_gas.py", "v1"),
            ):
                with open(os.path.join(tmpdir, rel), "w", encoding="utf-8") as fh:
                    fh.write(body)
            git("add", ".")
            git("commit", "-m", "initial")
            sha_base = git("rev-parse", "HEAD")

            # Commit 1: frontend-only change
            with open(os.path.join(tmpdir, "index.html"), "w", encoding="utf-8") as fh:
                fh.write("v2")
            git("add", "index.html")
            git("commit", "-m", "frontend only")
            sha_frontend = git("rev-parse", "HEAD")

            # Commit 2: google-apps-script.js change
            with open(os.path.join(tmpdir, "google-apps-script.js"), "w", encoding="utf-8") as fh:
                fh.write("v2")
            git("add", "google-apps-script.js")
            git("commit", "-m", "backend change")
            sha_gas = git("rev-parse", "HEAD")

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
                    "DISPATCH_DEPLOY_GAS": dispatch_input,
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
                    rc = deploy_gas.run_detect_changes_cli(repo_dir=tmpdir)
                self.assertEqual(rc, 0)
                with open(gh_out, encoding="utf-8") as fh:
                    return fh.read().strip()

            self.assertEqual(run_detect("push", sha_base, sha_frontend), "deploy_gas=false")
            self.assertEqual(run_detect("push", sha_frontend, sha_gas), "deploy_gas=true")
            self.assertEqual(run_detect("workflow_dispatch", "", sha_gas, ""), "deploy_gas=false")
            self.assertEqual(
                run_detect("workflow_dispatch", "", sha_gas, "false"), "deploy_gas=false"
            )
            self.assertEqual(
                run_detect("workflow_dispatch", "", sha_gas, "true"), "deploy_gas=true"
            )
            self.assertEqual(
                run_detect("workflow_dispatch", sha_base, sha_frontend, "false", "true"),
                "deploy_gas=false",
            )
            self.assertEqual(
                run_detect("workflow_dispatch", sha_frontend, sha_gas, "false", "true"),
                "deploy_gas=true",
            )
            self.assertEqual(
                run_detect("workflow_dispatch", sha_frontend, sha_gas, "false", "false"),
                "deploy_gas=false",
            )
            self.assertEqual(
                run_detect("pull_request", sha_frontend, sha_gas, ""), "deploy_gas=false"
            )
            self.assertEqual(run_detect("schedule", sha_base, sha_frontend, ""), "deploy_gas=false")
            self.assertEqual(run_detect("schedule", sha_frontend, sha_gas, ""), "deploy_gas=true")


class TestDetectGasChanges(unittest.TestCase):
    def _init_repo_with_history(self, tmpdir):
        def git(*args, cwd=tmpdir):
            return subprocess.check_output(["git", *args], cwd=cwd, text=True).strip()

        git("init")
        git("config", "user.email", "test@example.com")
        git("config", "user.name", "Test")

        os.makedirs(os.path.join(tmpdir, "gas"), exist_ok=True)
        os.makedirs(os.path.join(tmpdir, "scripts"), exist_ok=True)
        for rel, body in (
            ("index.html", "v1"),
            ("google-apps-script.js", "v1"),
            ("gas/Code.js", "v1"),
            ("scripts/deploy_gas.py", "v1"),
        ):
            with open(os.path.join(tmpdir, rel), "w", encoding="utf-8") as fh:
                fh.write(body)
        git("add", ".")
        git("commit", "-m", "initial")
        sha_initial = git("rev-parse", "HEAD")

        # Commit 1: backend change (e.g. PR #239 whose queued push run was cancelled)
        with open(os.path.join(tmpdir, "google-apps-script.js"), "w", encoding="utf-8") as fh:
            fh.write("v2")
        git("add", "google-apps-script.js")
        git("commit", "-m", "backend change")
        sha_backend = git("rev-parse", "HEAD")

        # Commit 2: frontend-only change (surviving push run after cancelled backend push)
        with open(os.path.join(tmpdir, "index.html"), "w", encoding="utf-8") as fh:
            fh.write("v2")
        git("add", "index.html")
        git("commit", "-m", "frontend only")
        sha_frontend = git("rev-parse", "HEAD")

        return sha_initial, sha_backend, sha_frontend

    def test_single_push_with_backend_change_triggers_deploy(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            sha_initial, sha_backend, sha_frontend = self._init_repo_with_history(tmpdir)
            with mock.patch(
                "scripts.deploy_gas.urllib.request.urlopen",
                side_effect=_make_actions_api_urlopen(
                    [{"id": 100, "conclusion": "success", "head_sha": sha_initial}],
                    {100: [{"name": deploy_gas.DEPLOY_JOB_NAME, "conclusion": "success"}]},
                ),
            ):
                should_deploy, changed, source = deploy_gas.detect_gas_changes(
                    event_name="push",
                    current_sha=sha_backend,
                    before_sha=sha_initial,
                    repo="shahakz11/FootyArcade",
                    token="ghs_test",
                    branch="main",
                    repo_dir=tmpdir,
                )
            self.assertTrue(should_deploy)
            self.assertEqual(changed, ["google-apps-script.js"])
            self.assertEqual(source, "last_successful_deploy")

            # Frontend-only push when last successful deploy is sha_backend stays false
            with mock.patch(
                "scripts.deploy_gas.urllib.request.urlopen",
                side_effect=_make_actions_api_urlopen(
                    [{"id": 101, "conclusion": "success", "head_sha": sha_backend}],
                    {101: [{"name": deploy_gas.DEPLOY_JOB_NAME, "conclusion": "success"}]},
                ),
            ):
                should_deploy, changed, source = deploy_gas.detect_gas_changes(
                    event_name="push",
                    current_sha=sha_frontend,
                    before_sha=sha_backend,
                    repo="shahakz11/FootyArcade",
                    token="ghs_test",
                    branch="main",
                    repo_dir=tmpdir,
                )
            self.assertFalse(should_deploy)
            self.assertEqual(changed, [])
            self.assertEqual(source, "last_successful_deploy")

    def test_mixed_run_overall_failure_is_skipped_in_favor_of_last_successful_run(self):
        """Overall failed runs are skipped so failure streaks cannot exhaust the lookback window."""
        with tempfile.TemporaryDirectory() as tmpdir:
            sha_initial, sha_backend, sha_frontend = self._init_repo_with_history(tmpdir)
            runs = [
                {"id": 152, "conclusion": "failure", "head_sha": sha_backend},
                {"id": 151, "conclusion": "success", "head_sha": sha_initial},
            ]
            jobs_by_run = {
                152: [
                    {"name": deploy_gas.DEPLOY_JOB_NAME, "conclusion": "success"},
                    {"name": "Deploy Google Apps Script Outreach", "conclusion": "failure"},
                ],
                151: [
                    {"name": deploy_gas.DEPLOY_JOB_NAME, "conclusion": "success"},
                    {"name": "Deploy Google Apps Script Outreach", "conclusion": "success"},
                ],
            }
            with mock.patch(
                "scripts.deploy_gas.urllib.request.urlopen",
                side_effect=_make_actions_api_urlopen(runs, jobs_by_run),
            ):
                should_deploy, changed, source = deploy_gas.detect_gas_changes(
                    event_name="push",
                    current_sha=sha_frontend,
                    before_sha=sha_backend,
                    repo="shahakz11/FootyArcade",
                    token="ghs_test",
                    branch="main",
                    repo_dir=tmpdir,
                )
            self.assertTrue(should_deploy)
            self.assertEqual(changed, ["google-apps-script.js"])
            self.assertEqual(source, "last_successful_deploy")

    def test_push_after_cancelled_intermediate_backend_push_triggers_deploy(self):
        """Surviving frontend push diffs from last successful deploy and catches cancelled backend commit."""
        with tempfile.TemporaryDirectory() as tmpdir:
            sha_initial, sha_backend, sha_frontend = self._init_repo_with_history(tmpdir)
            # Last successful deploy was sha_initial; sha_backend was cancelled in queue.
            # Current push is sha_frontend with before_sha=sha_backend (frontend-only single diff).
            runs = [
                {"id": 202, "conclusion": "cancelled", "head_sha": sha_backend},
                {"id": 201, "conclusion": "success", "head_sha": sha_initial},
            ]
            jobs_by_run = {
                202: [{"name": deploy_gas.DEPLOY_JOB_NAME, "conclusion": "cancelled"}],
                201: [{"name": deploy_gas.DEPLOY_JOB_NAME, "conclusion": "success"}],
            }
            with mock.patch(
                "scripts.deploy_gas.urllib.request.urlopen",
                side_effect=_make_actions_api_urlopen(runs, jobs_by_run),
            ):
                should_deploy, changed, source = deploy_gas.detect_gas_changes(
                    event_name="push",
                    current_sha=sha_frontend,
                    before_sha=sha_backend,
                    repo="shahakz11/FootyArcade",
                    token="ghs_test",
                    branch="main",
                    current_run_id="203",
                    repo_dir=tmpdir,
                )
            self.assertTrue(should_deploy)
            self.assertEqual(changed, ["google-apps-script.js"])
            self.assertEqual(source, "last_successful_deploy")

    def test_shallow_depth_1_clone_falls_back_to_diff_tree_root(self):
        """On a shallow depth=1 clone with unreachable base commits, --root fallback detects GAS files."""
        with tempfile.TemporaryDirectory() as tmpdir:
            origin_dir = os.path.join(tmpdir, "origin")
            shallow_dir = os.path.join(tmpdir, "shallow")
            os.makedirs(origin_dir)
            sha_initial, sha_backend, sha_frontend = self._init_repo_with_history(origin_dir)

            subprocess.check_call(
                ["git", "clone", "--depth", "1", f"file://{origin_dir}", shallow_dir],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )

            # Neither sha_initial nor sha_backend exists in the depth=1 clone.
            self.assertFalse(deploy_gas.is_commit_reachable(sha_initial, repo_dir=shallow_dir))
            self.assertFalse(deploy_gas.is_commit_reachable(sha_backend, repo_dir=shallow_dir))

            buf = io.StringIO()
            with (
                mock.patch(
                    "scripts.deploy_gas.urllib.request.urlopen",
                    side_effect=_make_actions_api_urlopen(
                        [{"id": 301, "conclusion": "success", "head_sha": sha_initial}],
                        {301: [{"name": deploy_gas.DEPLOY_JOB_NAME, "conclusion": "success"}]},
                    ),
                ),
                redirect_stdout(buf),
            ):
                should_deploy, changed, source = deploy_gas.detect_gas_changes(
                    event_name="push",
                    current_sha=sha_frontend,
                    before_sha=sha_backend,
                    repo="shahakz11/FootyArcade",
                    token="ghs_test",
                    branch="main",
                    repo_dir=shallow_dir,
                )
            self.assertTrue(should_deploy)
            self.assertEqual(source, "diff_tree_root_fallback")
            self.assertIn("google-apps-script.js", changed)
            self.assertIn("scripts/deploy_gas.py", changed)

    def test_api_failure_falls_back_to_before_sha_when_reachable(self):
        """When GitHub Actions API fails, fall back to github.event.before if reachable locally."""
        with tempfile.TemporaryDirectory() as tmpdir:
            sha_initial, sha_backend, sha_frontend = self._init_repo_with_history(tmpdir)

            buf = io.StringIO()
            with (
                mock.patch(
                    "scripts.deploy_gas.urllib.request.urlopen",
                    side_effect=urllib.error.URLError("API unavailable"),
                ),
                redirect_stdout(buf),
            ):
                should_deploy, changed, source = deploy_gas.detect_gas_changes(
                    event_name="push",
                    current_sha=sha_backend,
                    before_sha=sha_initial,
                    repo="shahakz11/FootyArcade",
                    token="ghs_test",
                    branch="main",
                    repo_dir=tmpdir,
                )
            self.assertTrue(should_deploy)
            self.assertEqual(changed, ["google-apps-script.js"])
            self.assertEqual(source, "event_before")
            self.assertIn("API unavailable", buf.getvalue())

            # Frontend-only single push still evaluates false under event_before fallback
            buf2 = io.StringIO()
            with (
                mock.patch(
                    "scripts.deploy_gas.urllib.request.urlopen",
                    side_effect=urllib.error.URLError("API unavailable"),
                ),
                redirect_stdout(buf2),
            ):
                should_deploy, changed, source = deploy_gas.detect_gas_changes(
                    event_name="push",
                    current_sha=sha_frontend,
                    before_sha=sha_backend,
                    repo="shahakz11/FootyArcade",
                    token="ghs_test",
                    branch="main",
                    repo_dir=tmpdir,
                )
            self.assertFalse(should_deploy)
            self.assertEqual(changed, [])
            self.assertEqual(source, "event_before")

    def test_schedule_detects_pending_and_unchanged_backend_commits_via_api(self):
        """Scheduled runs resolve last successful deploy via API and deploy pending GAS changes."""
        with tempfile.TemporaryDirectory() as tmpdir:
            sha_initial, sha_backend, sha_frontend = self._init_repo_with_history(tmpdir)

            # Pending backend change since last successful deploy sha_initial
            with mock.patch(
                "scripts.deploy_gas.urllib.request.urlopen",
                side_effect=_make_actions_api_urlopen(
                    [{"id": 601, "conclusion": "success", "head_sha": sha_initial}],
                    {601: [{"name": deploy_gas.DEPLOY_JOB_NAME, "conclusion": "success"}]},
                ),
            ):
                should_deploy, changed, source = deploy_gas.detect_gas_changes(
                    event_name="schedule",
                    current_sha=sha_frontend,
                    before_sha="",
                    repo="shahakz11/FootyArcade",
                    token="ghs_test",
                    branch="main",
                    repo_dir=tmpdir,
                )
            self.assertTrue(should_deploy)
            self.assertEqual(changed, ["google-apps-script.js"])
            self.assertEqual(source, "last_successful_deploy")

            # No backend change since last successful deploy sha_backend
            with mock.patch(
                "scripts.deploy_gas.urllib.request.urlopen",
                side_effect=_make_actions_api_urlopen(
                    [{"id": 602, "conclusion": "success", "head_sha": sha_backend}],
                    {602: [{"name": deploy_gas.DEPLOY_JOB_NAME, "conclusion": "success"}]},
                ),
            ):
                should_deploy, changed, source = deploy_gas.detect_gas_changes(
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
        """workflow_dispatch with auto_detect_gas='true' runs stateful detection; 'false' skips it."""
        with tempfile.TemporaryDirectory() as tmpdir:
            sha_initial, sha_backend, sha_frontend = self._init_repo_with_history(tmpdir)

            # auto_detect_gas="true" with pending backend change since sha_initial -> True
            with mock.patch(
                "scripts.deploy_gas.urllib.request.urlopen",
                side_effect=_make_actions_api_urlopen(
                    [{"id": 611, "conclusion": "success", "head_sha": sha_initial}],
                    {611: [{"name": deploy_gas.DEPLOY_JOB_NAME, "conclusion": "success"}]},
                ),
            ):
                should_deploy, changed, source = deploy_gas.detect_gas_changes(
                    event_name="workflow_dispatch",
                    current_sha=sha_frontend,
                    before_sha="",
                    dispatch_deploy_gas="false",
                    auto_detect_gas="true",
                    repo="shahakz11/FootyArcade",
                    token="ghs_test",
                    branch="main",
                    repo_dir=tmpdir,
                )
            self.assertTrue(should_deploy)
            self.assertEqual(changed, ["google-apps-script.js"])
            self.assertEqual(source, "last_successful_deploy")

            # auto_detect_gas="true" with no backend change since sha_backend -> False
            with mock.patch(
                "scripts.deploy_gas.urllib.request.urlopen",
                side_effect=_make_actions_api_urlopen(
                    [{"id": 612, "conclusion": "success", "head_sha": sha_backend}],
                    {612: [{"name": deploy_gas.DEPLOY_JOB_NAME, "conclusion": "success"}]},
                ),
            ):
                should_deploy, changed, source = deploy_gas.detect_gas_changes(
                    event_name="workflow_dispatch",
                    current_sha=sha_frontend,
                    before_sha="",
                    dispatch_deploy_gas="false",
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
            with mock.patch("scripts.deploy_gas.urllib.request.urlopen") as mock_urlopen:
                should_deploy, changed, source = deploy_gas.detect_gas_changes(
                    event_name="workflow_dispatch",
                    current_sha=sha_frontend,
                    before_sha="",
                    dispatch_deploy_gas="false",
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


class TestHostingDeployFreshnessGuard(unittest.TestCase):
    def test_deploy_job_wires_freshness_guard_and_serialized_concurrency(self):
        with open(WORKFLOW_PATH, encoding="utf-8") as fh:
            workflow_text = fh.read()

        deploy_start = workflow_text.index("\n  deploy:")
        deploy_block = workflow_text[deploy_start:]

        self.assertIn("group: deploy-prod-hosting-${{ github.ref }}", deploy_block)
        self.assertIn("cancel-in-progress: false", deploy_block)
        self.assertRegex(
            deploy_block,
            r"permissions:\s*\n\s+contents:\s*read\s*\n\s+actions:\s*read",
        )
        self.assertRegex(deploy_block, r"(?m)^\s+fetch-depth:\s*0\s*$")
        self.assertIn("python3 scripts/check_deploy_freshness.py", deploy_block)
        self.assertEqual(
            deploy_block.count("if: steps.freshness.outputs.should_deploy == 'true'"),
            3,
            "deploy job must gate artifact download, staging verification, and Firebase Hosting publish on freshness output",
        )

    def test_freshness_guard_skips_stale_push_and_allows_newer_or_dispatch(self):
        from scripts import check_deploy_freshness

        with tempfile.TemporaryDirectory() as tmpdir:

            def git(*args):
                return subprocess.check_output(["git", *args], cwd=tmpdir, text=True).strip()

            git("init")
            git("config", "user.email", "test@example.com")
            git("config", "user.name", "Test")

            for name, content in (("index.html", "v1"),):
                with open(os.path.join(tmpdir, name), "w", encoding="utf-8") as fh:
                    fh.write(content)
            git("add", ".")
            git("commit", "-m", "commit A")
            sha_a = git("rev-parse", "HEAD")

            with open(os.path.join(tmpdir, "index.html"), "w", encoding="utf-8") as fh:
                fh.write("v2")
            git("add", "index.html")
            git("commit", "-m", "commit B")
            sha_b = git("rev-parse", "HEAD")

            with open(os.path.join(tmpdir, "index.html"), "w", encoding="utf-8") as fh:
                fh.write("v3")
            git("add", "index.html")
            git("commit", "-m", "commit C")
            sha_c = git("rev-parse", "HEAD")

            # 1. Older push (sha_a) must skip when newer commit (sha_b) already published
            runs = [
                {
                    "id": 902,
                    "event": "push",
                    "conclusion": "success",
                    "head_sha": sha_b,
                },
            ]
            jobs_by_run = {
                902: [
                    {
                        "name": "Deploy to Firebase Hosting",
                        "conclusion": "success",
                        "steps": [
                            {"name": "Deploy to Firebase Hosting", "conclusion": "success"},
                        ],
                    }
                ],
            }
            with mock.patch(
                "scripts.clasp_deploy_utils.urllib.request.urlopen",
                side_effect=_make_actions_api_urlopen(runs, jobs_by_run),
            ):
                should_deploy, reason, newer_sha = (
                    check_deploy_freshness.check_hosting_deploy_freshness(
                        event_name="push",
                        current_sha=sha_a,
                        repo="shahakz11/FootyArcade",
                        token="ghs_test",
                        branch="main",
                        current_run_id="901",
                        repo_dir=tmpdir,
                    )
                )
            self.assertFalse(should_deploy)
            self.assertEqual(reason, "superseded_by_newer_deploy")
            self.assertEqual(newer_sha, sha_b)

            # 2. Newer push (sha_c) deploys even after sha_b published
            with mock.patch(
                "scripts.clasp_deploy_utils.urllib.request.urlopen",
                side_effect=_make_actions_api_urlopen(runs, jobs_by_run),
            ):
                should_deploy, reason, newer_sha = (
                    check_deploy_freshness.check_hosting_deploy_freshness(
                        event_name="push",
                        current_sha=sha_c,
                        repo="shahakz11/FootyArcade",
                        token="ghs_test",
                        branch="main",
                        current_run_id="903",
                        repo_dir=tmpdir,
                    )
                )
            self.assertTrue(should_deploy)
            self.assertEqual(reason, "fresh_commit")
            self.assertEqual(newer_sha, "")

            # 3. workflow_dispatch ALWAYS deploys even on the exact same HEAD (00:00 UTC rollover)
            with mock.patch("scripts.clasp_deploy_utils.urllib.request.urlopen") as mock_urlopen:
                should_deploy, reason, newer_sha = (
                    check_deploy_freshness.check_hosting_deploy_freshness(
                        event_name="workflow_dispatch",
                        current_sha=sha_b,
                        repo="shahakz11/FootyArcade",
                        token="ghs_test",
                        branch="main",
                        current_run_id="904",
                        repo_dir=tmpdir,
                    )
                )
            self.assertTrue(should_deploy)
            self.assertEqual(reason, "event_always_deploys")
            self.assertEqual(newer_sha, "")
            mock_urlopen.assert_not_called()

            # 4. A run whose Deploy to Firebase Hosting step was skipped must not mask sha_b
            runs_with_skipped = [
                {
                    "id": 905,
                    "event": "push",
                    "conclusion": "success",
                    "head_sha": sha_a,
                },
                {
                    "id": 902,
                    "event": "push",
                    "conclusion": "success",
                    "head_sha": sha_b,
                },
            ]
            jobs_with_skipped = {
                905: [
                    {
                        "name": "Deploy to Firebase Hosting",
                        "conclusion": "success",
                        "steps": [
                            {"name": "Deploy to Firebase Hosting", "conclusion": "skipped"},
                        ],
                    }
                ],
                902: jobs_by_run[902],
            }
            with mock.patch(
                "scripts.clasp_deploy_utils.urllib.request.urlopen",
                side_effect=_make_actions_api_urlopen(runs_with_skipped, jobs_with_skipped),
            ):
                should_deploy, reason, newer_sha = (
                    check_deploy_freshness.check_hosting_deploy_freshness(
                        event_name="push",
                        current_sha=sha_a,
                        repo="shahakz11/FootyArcade",
                        token="ghs_test",
                        branch="main",
                        current_run_id="906",
                        repo_dir=tmpdir,
                    )
                )
            self.assertFalse(should_deploy)
            self.assertEqual(reason, "superseded_by_newer_deploy")
            self.assertEqual(newer_sha, sha_b)

            # 5. API failure fails open so transient outages never block production deploys
            with mock.patch(
                "scripts.clasp_deploy_utils.urllib.request.urlopen",
                side_effect=OSError("network down"),
            ):
                should_deploy, reason, newer_sha = (
                    check_deploy_freshness.check_hosting_deploy_freshness(
                        event_name="push",
                        current_sha=sha_a,
                        repo="shahakz11/FootyArcade",
                        token="ghs_test",
                        branch="main",
                        current_run_id="907",
                        repo_dir=tmpdir,
                    )
                )
            self.assertTrue(should_deploy)
            self.assertEqual(reason, "api_error_fail_open")
            self.assertEqual(newer_sha, "")


if __name__ == "__main__":
    unittest.main()
