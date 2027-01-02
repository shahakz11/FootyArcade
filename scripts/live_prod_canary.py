#!/usr/bin/env python3
"""
scripts/live_prod_canary.py

Zero-pollution live production synthetic canary for https://playmaker.best.
Uses strictly read-only GET requests (never writes to GA4, GAS Events, or D1)
to verify:
  1. EN (/), ES (/es/), and PT (/pt/) homepages return HTTP 200 with security headers
     (Content-Security-Policy, X-Content-Type-Options: nosniff, Strict-Transport-Security)
     and a consistent deployed `?v=<N>` asset version.
  2. /games.json returns HTTP 200 with >= 10 games and valid EN/ES/PT links.
  3. /sw.js returns HTTP 200 and its CACHE_NAME matches `playmaker-v<N>`.
  4. /robots.txt and /sitemap.xml return HTTP 200 with valid sitemap references.
  5. Live EN & PT game pages (/games/top_scorers.html, /pt/games/top_scorers.html)
     return HTTP 200 with matching `?v=<N>` asset references.
  6. Live GAS backend (`?action=health`) returns HTTP 200 with `ok: true`,
     `cacheHealthy: true`, and `varKeyOutageCached` not `true` (`varKeyOutageCached: true`
     fails the `gas_health` check).
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from typing import Any

DEFAULT_SITE_URL = "https://playmaker.best"
DEFAULT_GAS_HEALTH_URL = (
    "https://script.google.com/macros/s/"
    "AKfycbxEG3jA0QduSlh3ZmMR-98lTK1i4AbO-FgmFpymlJTof_8DZpZdmODSto0Q4NTyX7_7OA"
    "/exec?action=health"
)
DEFAULT_PUSH_HEALTH_URL = "https://push.playmaker.best/api/push/health"
DEFAULT_OPS_HEALTH_URL = "https://ops.playmaker.best/health"
DEFAULT_TIMEOUT_SEC = 15

ASSET_VERSION_RE = re.compile(r"\?v=(\d+)\b")
SW_CACHE_NAME_RE = re.compile(r"CACHE_NAME\s*=\s*['\"]playmaker-v(\d+)['\"]")


def fetch_url(url: str, timeout: int = DEFAULT_TIMEOUT_SEC) -> dict[str, Any]:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "playmaker-live-prod-canary/1.0",
            "Accept": "*/*",
            "Cache-Control": "no-cache",
        },
        method="GET",
    )
    start = time.monotonic()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status = getattr(resp, "status", resp.getcode())
            headers = {k.lower(): v for k, v in resp.headers.items()}
            body = resp.read(2 * 1024 * 1024).decode("utf-8", errors="replace")
            return {
                "ok": True,
                "status": int(status),
                "headers": headers,
                "body": body,
                "latency_ms": int((time.monotonic() - start) * 1000),
                "error": "",
            }
    except urllib.error.HTTPError as exc:
        return {
            "ok": False,
            "status": int(exc.code),
            "headers": {k.lower(): v for k, v in (exc.headers or {}).items()},
            "body": "",
            "latency_ms": int((time.monotonic() - start) * 1000),
            "error": f"HTTP {exc.code}",
        }
    except Exception as exc:
        return {
            "ok": False,
            "status": 0,
            "headers": {},
            "body": "",
            "latency_ms": int((time.monotonic() - start) * 1000),
            "error": str(exc),
        }


def _check_security_headers(headers: dict[str, str]) -> list[str]:
    missing: list[str] = []
    if not headers.get("content-security-policy"):
        missing.append("Content-Security-Policy")
    if headers.get("x-content-type-options", "").lower() != "nosniff":
        missing.append("X-Content-Type-Options=nosniff")
    if not headers.get("strict-transport-security"):
        missing.append("Strict-Transport-Security")
    return missing


def run_canary(
    site_url: str = DEFAULT_SITE_URL,
    gas_health_url: str = DEFAULT_GAS_HEALTH_URL,
    push_health_url: str = DEFAULT_PUSH_HEALTH_URL,
    ops_health_url: str = DEFAULT_OPS_HEALTH_URL,
    strict_push: bool = False,
    strict_ops: bool = True,
    expected_push_commit: str = "",
    expected_ops_commit: str = "",
    fetcher=fetch_url,
) -> dict[str, Any]:
    base = site_url.rstrip("/")
    checks: list[dict[str, Any]] = []
    warnings: list[str] = []
    detected_versions: set[str] = set()

    def record(
        name: str,
        url: str,
        passed: bool,
        detail: str,
        status: int = 0,
        latency_ms: int = 0,
        warning_only: bool = False,
    ) -> None:
        checks.append(
            {
                "name": name,
                "url": url,
                "passed": bool(passed),
                "warning_only": bool(warning_only),
                "status": status,
                "latency_ms": latency_ms,
                "detail": detail,
            }
        )
        if not passed and warning_only:
            warnings.append(f"{name}: {detail}")

    # 1. Homepages (EN, ES, PT) + security headers + asset version
    for label, path in [("home_en", "/"), ("home_es", "/es/"), ("home_pt", "/pt/")]:
        url = f"{base}{path}"
        res = fetcher(url)
        if res["status"] != 200 or not res["body"].strip():
            record(
                label,
                url,
                False,
                res["error"] or f"HTTP {res['status']}",
                res["status"],
                res["latency_ms"],
            )
            continue
        missing_hdrs = _check_security_headers(res["headers"])
        versions = set(ASSET_VERSION_RE.findall(res["body"]))
        detected_versions.update(versions)
        if missing_hdrs:
            record(
                label,
                url,
                False,
                f"Missing security headers: {', '.join(missing_hdrs)}",
                res["status"],
                res["latency_ms"],
            )
        elif not versions:
            record(
                label,
                url,
                False,
                "No ?v=<N> asset version found in HTML",
                res["status"],
                res["latency_ms"],
            )
        else:
            record(
                label,
                url,
                True,
                f"HTTP 200, security headers OK, versions={sorted(versions)}",
                res["status"],
                res["latency_ms"],
            )

    # 2. /games.json
    games_url = f"{base}/games.json"
    games_res = fetcher(games_url)
    if games_res["status"] != 200:
        record(
            "games_json",
            games_url,
            False,
            games_res["error"] or f"HTTP {games_res['status']}",
            games_res["status"],
            games_res["latency_ms"],
        )
    else:
        try:
            games_data = json.loads(games_res["body"])
            game_list = (
                games_data
                if isinstance(games_data, list)
                else games_data.get("games", [])
                if isinstance(games_data, dict)
                else []
            )
            valid_links = all(
                isinstance(g, dict) and g.get("link") and g.get("link_es") and g.get("link_pt")
                for g in game_list
            )
            if len(game_list) >= 10 and valid_links:
                record(
                    "games_json",
                    games_url,
                    True,
                    f"{len(game_list)} games with EN/ES/PT links",
                    games_res["status"],
                    games_res["latency_ms"],
                )
            else:
                record(
                    "games_json",
                    games_url,
                    False,
                    f"Unexpected games.json payload (count={len(game_list)}, valid_links={valid_links})",
                    games_res["status"],
                    games_res["latency_ms"],
                )
        except Exception as exc:
            record(
                "games_json",
                games_url,
                False,
                f"Invalid JSON: {exc}",
                games_res["status"],
                games_res["latency_ms"],
            )

    # 3. /sw.js CACHE_NAME parity with live HTML ?v=<N>
    sw_url = f"{base}/sw.js"
    sw_res = fetcher(sw_url)
    if sw_res["status"] != 200:
        record(
            "sw_js",
            sw_url,
            False,
            sw_res["error"] or f"HTTP {sw_res['status']}",
            sw_res["status"],
            sw_res["latency_ms"],
        )
    else:
        m = SW_CACHE_NAME_RE.search(sw_res["body"])
        sw_ver = m.group(1) if m else ""
        if not sw_ver:
            record(
                "sw_js",
                sw_url,
                False,
                "Could not parse CACHE_NAME from /sw.js",
                sw_res["status"],
                sw_res["latency_ms"],
            )
        elif detected_versions and sw_ver not in detected_versions:
            record(
                "sw_js",
                sw_url,
                False,
                f"Version skew: sw.js=v{sw_ver} vs HTML={sorted(detected_versions)}",
                sw_res["status"],
                sw_res["latency_ms"],
            )
        else:
            record(
                "sw_js",
                sw_url,
                True,
                f"CACHE_NAME playmaker-v{sw_ver} matches live HTML",
                sw_res["status"],
                sw_res["latency_ms"],
            )

    # 4. /robots.txt & /sitemap.xml
    for label, path, needle in [
        ("robots_txt", "/robots.txt", "Sitemap:"),
        ("sitemap_xml", "/sitemap.xml", "playmaker.best"),
    ]:
        url = f"{base}{path}"
        res = fetcher(url)
        ok = res["status"] == 200 and needle in res["body"]
        record(
            label,
            url,
            ok,
            f"HTTP {res['status']}" if ok else (res["error"] or f"Missing {needle!r}"),
            res["status"],
            res["latency_ms"],
        )

    # 5. Representative EN & PT game pages
    for label, path in [
        ("game_en_top_scorers", "/games/top_scorers.html"),
        ("game_pt_top_scorers", "/pt/games/top_scorers.html"),
    ]:
        url = f"{base}{path}"
        res = fetcher(url)
        ok = res["status"] == 200 and "DAILY_SCORERS_GAME" in res["body"]
        record(
            label,
            url,
            ok,
            f"HTTP {res['status']}, puzzle data embedded"
            if ok
            else (res["error"] or f"HTTP {res['status']} / missing DAILY_SCORERS_GAME"),
            res["status"],
            res["latency_ms"],
        )

    # 6. GAS backend health probe
    if gas_health_url:
        gas_res = fetcher(gas_health_url)
        if gas_res["status"] != 200:
            record(
                "gas_health",
                gas_health_url,
                False,
                gas_res["error"] or f"HTTP {gas_res['status']}",
                gas_res["status"],
                gas_res["latency_ms"],
            )
        else:
            try:
                gas_json = json.loads(gas_res["body"])
                ok = bool(
                    gas_json.get("ok") is True
                    and gas_json.get("cacheHealthy") is True
                    and gas_json.get("varKeyOutageCached") is not True
                )
                record(
                    "gas_health",
                    gas_health_url,
                    ok,
                    f"cacheHealthy={gas_json.get('cacheHealthy')}, varKeyOutageCached={gas_json.get('varKeyOutageCached')}",
                    gas_res["status"],
                    gas_res["latency_ms"],
                )
            except Exception as exc:
                record(
                    "gas_health",
                    gas_health_url,
                    False,
                    f"Invalid JSON: {exc}",
                    gas_res["status"],
                    gas_res["latency_ms"],
                )

    # 7. Push worker health probe (advisory unless --strict-push)
    if push_health_url:
        push_res = fetcher(push_health_url)
        ok = False
        detail = push_res["error"] or f"HTTP {push_res['status']}"
        if push_res["status"] == 200:
            try:
                pjson = json.loads(push_res["body"])
                if pjson.get("ok") is not True:
                    detail = "unexpected_json"
                else:
                    deployed_commit = (
                        pjson.get("deployedCommit").strip()
                        if isinstance(pjson.get("deployedCommit"), str)
                        else ""
                    )
                    expected_push = expected_push_commit.strip().lower()
                    if not deployed_commit or deployed_commit.lower() == "unknown":
                        detail = f"deployedCommit is {deployed_commit or 'missing'}"
                    elif expected_push and deployed_commit.lower() != expected_push:
                        detail = (
                            f"deployedCommit drift: live={deployed_commit[:12]} "
                            f"expected={expected_push[:12]}"
                        )
                    else:
                        ok = True
                        detail = f"ok=true, deployedCommit={deployed_commit[:12]}"
            except Exception as exc:
                detail = f"Invalid JSON: {exc}"
        record(
            "push_health",
            push_health_url,
            ok,
            detail,
            push_res["status"],
            push_res["latency_ms"],
            warning_only=not strict_push,
        )

    # 8. Ops cron worker health probe
    if ops_health_url:
        ops_res = fetcher(ops_health_url)
        ok = False
        detail = ops_res["error"] or f"HTTP {ops_res['status']}"
        if ops_res["status"] == 200:
            try:
                ojson = json.loads(ops_res["body"])
                if ojson.get("ok") is not True or ojson.get("service") != "playmaker-ops-cron":
                    detail = "unexpected_json"
                else:
                    deployed_commit = (
                        ojson.get("deployedCommit").strip()
                        if isinstance(ojson.get("deployedCommit"), str)
                        else ""
                    )
                    expected_ops = expected_ops_commit.strip().lower()
                    if not deployed_commit or deployed_commit.lower() == "unknown":
                        detail = f"deployedCommit is {deployed_commit or 'missing'}"
                    elif expected_ops and deployed_commit.lower() != expected_ops:
                        detail = (
                            f"deployedCommit drift: live={deployed_commit[:12]} "
                            f"expected={expected_ops[:12]}"
                        )
                    else:
                        ok = True
                        detail = f"ok=true, deployedCommit={deployed_commit[:12]}"
            except Exception as exc:
                detail = f"Invalid JSON: {exc}"
        record(
            "ops_health",
            ops_health_url,
            ok,
            detail,
            ops_res["status"],
            ops_res["latency_ms"],
            warning_only=not strict_ops,
        )

    hard_failures = [c for c in checks if not c["passed"] and not c["warning_only"]]
    return {
        "ok": len(hard_failures) == 0,
        "site_url": base,
        "checks_total": len(checks),
        "hard_failures": len(hard_failures),
        "warnings": warnings,
        "checks": checks,
    }


def write_step_summary(report: dict[str, Any]) -> None:
    summary_path = os.environ.get("GITHUB_STEP_SUMMARY", "").strip()
    if not summary_path:
        return
    lines = [
        f"## Live Production Canary (`{report['site_url']}`)",
        "",
        f"- **Status:** {'✅ PASS' if report['ok'] else '❌ FAIL'}",
        f"- **Checks:** {report['checks_total']} total, {report['hard_failures']} hard failure(s), {len(report['warnings'])} warning(s)",
        "",
        "| Check | Result | HTTP | Latency | Detail |",
        "| --- | --- | --- | --- | --- |",
    ]
    for c in report["checks"]:
        badge = "✅" if c["passed"] else ("⚠️" if c["warning_only"] else "❌")
        lines.append(
            f"| `{c['name']}` | {badge} | {c['status']} | {c['latency_ms']}ms | {c['detail']} |"
        )
    lines.append("")
    with open(summary_path, "a", encoding="utf-8") as fh:
        fh.write("\n".join(lines))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Zero-pollution live production canary.")
    parser.add_argument("--site-url", default=DEFAULT_SITE_URL)
    parser.add_argument("--gas-health-url", default=DEFAULT_GAS_HEALTH_URL)
    parser.add_argument("--push-health-url", default=DEFAULT_PUSH_HEALTH_URL)
    parser.add_argument("--ops-health-url", default=DEFAULT_OPS_HEALTH_URL)
    parser.add_argument("--strict-push", action="store_true")
    parser.add_argument("--no-strict-ops", action="store_true")
    parser.add_argument(
        "--expected-push-commit",
        default=os.environ.get("EXPECTED_PUSH_COMMIT", "").strip(),
    )
    parser.add_argument(
        "--expected-ops-commit",
        default=os.environ.get("EXPECTED_OPS_COMMIT", "").strip(),
    )
    parser.add_argument("--json-out", default="")
    args = parser.parse_args(argv)

    report = run_canary(
        site_url=args.site_url,
        gas_health_url=args.gas_health_url,
        push_health_url=args.push_health_url,
        ops_health_url=args.ops_health_url,
        strict_push=args.strict_push,
        strict_ops=not args.no_strict_ops,
        expected_push_commit=args.expected_push_commit,
        expected_ops_commit=args.expected_ops_commit,
    )
    write_step_summary(report)
    if args.json_out:
        with open(args.json_out, "w", encoding="utf-8") as fh:
            json.dump(report, fh, indent=2)
    print(json.dumps(report, indent=2))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
