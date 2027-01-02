#!/usr/bin/env python3
"""Shared Cloudflare Worker commit-stamp and drift-detection helpers.

Uses only the Python standard library so it runs in $0 free-tier CI jobs
(deploy_ops_cron_worker.yml, deploy_push_worker.yml, live_prod_canary.yml,
and ops_watchdog.yml) without extra dependencies.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import time
import urllib.error
import urllib.request
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
COMMIT_SHA_RE = re.compile(r"^[0-9a-f]{40}$")
DEFAULT_TIMEOUT_SEC = 15

WORKER_SPECS: dict[str, dict[str, Any]] = {
    "ops-cron": {
        "slug": "ops-cron",
        "name": "Ops Cron Worker (ops.playmaker.best)",
        "service": "playmaker-ops-cron",
        "health_url": "https://ops.playmaker.best/health",
        "watched_paths": (
            "workers/ops-cron",
            "tests/test_ops_cron_worker.js",
            ".github/workflows/deploy_ops_cron_worker.yml",
        ),
        "workflow_name": "Deploy Ops Cron Worker (Cloudflare)",
        "workflow_file": ".github/workflows/deploy_ops_cron_worker.yml",
        "domain": "domain:hosting-edge",
        "severity": "sev:p1-degraded",
    },
    "push-reminders": {
        "slug": "push-reminders",
        "name": "Push Reminders Worker (push.playmaker.best)",
        "service": "playmaker-push-reminders",
        "health_url": "https://push.playmaker.best/api/push/health",
        "watched_paths": (
            "workers/push-reminders",
            "scripts/verify_push_config.js",
            "scripts/lint_push_migrations.js",
            "tests/test_web_push_reminders.js",
            ".github/workflows/deploy_push_worker.yml",
        ),
        "workflow_name": "Deploy Push Reminders Worker (Cloudflare D1)",
        "workflow_file": ".github/workflows/deploy_push_worker.yml",
        "domain": "domain:push-worker",
        "severity": "sev:p1-degraded",
    },
}


def get_latest_commit_for_paths(
    paths: Sequence[str],
    *,
    repo_root: Path = REPO_ROOT,
) -> str:
    """Return the latest 40-char git commit SHA touching any of `paths`."""
    if not paths:
        raise ValueError("paths must be a non-empty sequence")
    cmd = ["git", "log", "-n", "1", "--format=%H", "--", *paths]
    result = subprocess.run(
        cmd,
        cwd=str(repo_root),
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode != 0:
        err = (result.stderr or result.stdout or "").strip()
        raise RuntimeError(f"git log failed (exit {result.returncode}): {err}")
    sha = result.stdout.strip().lower()
    if not COMMIT_SHA_RE.fullmatch(sha):
        raise RuntimeError(f"Could not resolve a valid 40-char git commit SHA for {list(paths)!r}")
    return sha


def fetch_worker_health(url: str, timeout: int = DEFAULT_TIMEOUT_SEC) -> dict[str, Any]:
    """Perform a read-only GET request to a Cloudflare Worker health endpoint."""
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "playmaker-worker-drift-check/1.0",
            "Accept": "application/json",
            "Cache-Control": "no-cache",
        },
        method="GET",
    )
    start = time.monotonic()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status = int(getattr(resp, "status", resp.getcode()))
            body = resp.read(256 * 1024).decode("utf-8", errors="replace")
            latency_ms = int((time.monotonic() - start) * 1000)
            try:
                parsed = json.loads(body)
            except json.JSONDecodeError as exc:
                return {
                    "ok": False,
                    "status": status,
                    "json": None,
                    "latency_ms": latency_ms,
                    "error": f"Invalid JSON: {exc}",
                }
            return {
                "ok": status == 200 and isinstance(parsed, dict) and parsed.get("ok") is True,
                "status": status,
                "json": parsed if isinstance(parsed, dict) else None,
                "latency_ms": latency_ms,
                "error": "" if status == 200 else f"HTTP {status}",
            }
    except urllib.error.HTTPError as exc:
        return {
            "ok": False,
            "status": int(exc.code),
            "json": None,
            "latency_ms": int((time.monotonic() - start) * 1000),
            "error": f"HTTP {exc.code}",
        }
    except Exception as exc:
        return {
            "ok": False,
            "status": 0,
            "json": None,
            "latency_ms": int((time.monotonic() - start) * 1000),
            "error": str(exc),
        }


def evaluate_worker_drift(
    worker_slug: str,
    *,
    health_url: str | None = None,
    expected_commit: str | None = None,
    repo_root: Path = REPO_ROOT,
    git_commit_fn: Callable[[Sequence[str]], str] | None = None,
    health_fetcher: Callable[[str], dict[str, Any]] = fetch_worker_health,
) -> dict[str, Any]:
    """Compare a live Worker's `deployedCommit` against the latest commit touching its paths."""
    if worker_slug not in WORKER_SPECS:
        raise ValueError(
            f"Unknown worker slug {worker_slug!r}; expected one of {sorted(WORKER_SPECS)}"
        )
    spec = WORKER_SPECS[worker_slug]
    resolved_url = (health_url or "").strip() or str(spec["health_url"])
    if expected_commit is not None and expected_commit.strip():
        target_commit = expected_commit.strip().lower()
    else:
        commit_resolver = git_commit_fn or (
            lambda paths: get_latest_commit_for_paths(paths, repo_root=repo_root)
        )
        target_commit = commit_resolver(spec["watched_paths"]).strip().lower()

    probe = health_fetcher(resolved_url)
    payload = probe.get("json") if isinstance(probe.get("json"), dict) else None
    raw_commit = payload.get("deployedCommit") if isinstance(payload, dict) else None
    live_commit = str(raw_commit).strip() if isinstance(raw_commit, str) else ""
    live_commit_norm = live_commit.lower()

    if int(probe.get("status") or 0) != 200 or not payload or payload.get("ok") is not True:
        reason = str(probe.get("error") or f"HTTP {probe.get('status') or 0} / ok!=true")
        return {
            "worker": worker_slug,
            "name": spec["name"],
            "health_url": resolved_url,
            "expected_commit": target_commit,
            "live_commit": live_commit or "unreachable",
            "status": int(probe.get("status") or 0),
            "latency_ms": int(probe.get("latency_ms") or 0),
            "drifted": True,
            "should_deploy": True,
            "reason": f"health_probe_failed ({reason})",
        }

    if not live_commit_norm or live_commit_norm == "unknown":
        return {
            "worker": worker_slug,
            "name": spec["name"],
            "health_url": resolved_url,
            "expected_commit": target_commit,
            "live_commit": live_commit or "missing",
            "status": int(probe.get("status") or 200),
            "latency_ms": int(probe.get("latency_ms") or 0),
            "drifted": True,
            "should_deploy": True,
            "reason": f"deployedCommit is {live_commit or 'missing'} (expected {target_commit[:12]})",
        }

    if live_commit_norm != target_commit:
        return {
            "worker": worker_slug,
            "name": spec["name"],
            "health_url": resolved_url,
            "expected_commit": target_commit,
            "live_commit": live_commit,
            "status": int(probe.get("status") or 200),
            "latency_ms": int(probe.get("latency_ms") or 0),
            "drifted": True,
            "should_deploy": True,
            "reason": f"commit_mismatch (live={live_commit[:12]} expected={target_commit[:12]})",
        }

    return {
        "worker": worker_slug,
        "name": spec["name"],
        "health_url": resolved_url,
        "expected_commit": target_commit,
        "live_commit": live_commit,
        "status": int(probe.get("status") or 200),
        "latency_ms": int(probe.get("latency_ms") or 0),
        "drifted": False,
        "should_deploy": False,
        "reason": f"up_to_date ({live_commit[:12]})",
    }


def _write_github_output(path: str, values: dict[str, str]) -> None:
    with open(path, "a", encoding="utf-8") as fh:
        for key, value in values.items():
            clean = str(value).replace("\r", " ").replace("\n", " ")
            fh.write(f"{key}={clean}\n")


def _write_step_summary(result: dict[str, Any]) -> None:
    summary_path = os.environ.get("GITHUB_STEP_SUMMARY", "").strip()
    if not summary_path:
        return
    status_badge = (
        "🔄 Drift detected — deploying"
        if result["should_deploy"]
        else "✅ Up to date — skipping deploy"
    )
    lines = [
        f"### Worker Drift Check: {result['name']}",
        "",
        f"- **Decision:** {status_badge}",
        f"- **Health URL:** `{result['health_url']}`",
        f"- **Expected `main` commit:** `{result['expected_commit']}`",
        f"- **Live `deployedCommit`:** `{result['live_commit']}`",
        f"- **Detail:** {result['reason']}",
        "",
    ]
    with open(summary_path, "a", encoding="utf-8") as fh:
        fh.write("\n".join(lines))


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Compute watched-path commit SHA and check Cloudflare Worker drift."
    )
    parser.add_argument(
        "--worker",
        required=True,
        choices=sorted(WORKER_SPECS),
        help="Target Worker slug",
    )
    parser.add_argument(
        "--health-url",
        default="",
        help="Optional override for the Worker health URL",
    )
    parser.add_argument(
        "--expected-commit",
        default="",
        help="Optional override for the expected 40-char commit SHA",
    )
    parser.add_argument(
        "--print-expected-commit",
        action="store_true",
        help="Print only the latest 40-char commit SHA touching the Worker's watched paths",
    )
    parser.add_argument(
        "--github-output",
        default="",
        help="Optional GITHUB_OUTPUT file path to write target_commit, live_commit, should_deploy, and reason",
    )
    parser.add_argument(
        "--fail-on-drift",
        action="store_true",
        help="Exit non-zero if live Worker drift is detected",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    spec = WORKER_SPECS[args.worker]
    if args.print_expected_commit:
        sha = (
            args.expected_commit.strip().lower()
            if args.expected_commit.strip()
            else get_latest_commit_for_paths(spec["watched_paths"])
        )
        print(sha)
        return 0

    result = evaluate_worker_drift(
        args.worker,
        health_url=args.health_url or None,
        expected_commit=args.expected_commit or None,
    )
    if args.github_output:
        _write_github_output(
            args.github_output,
            {
                "target_commit": result["expected_commit"],
                "live_commit": result["live_commit"],
                "should_deploy": "true" if result["should_deploy"] else "false",
                "reason": result["reason"],
            },
        )
    _write_step_summary(result)
    print(json.dumps(result, indent=2))
    if args.fail_on_drift and result["drifted"]:
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
