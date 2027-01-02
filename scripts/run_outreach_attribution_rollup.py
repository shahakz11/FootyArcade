#!/usr/bin/env python3
"""Run the daily outreach attribution rollup against the Playmaker Analytics Apps Script webhook."""

from __future__ import annotations

import os
import pathlib
import random
import sys
import time

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from scripts.fetch_analytics import DEFAULT_ANALYTICS_WEBHOOK_URL
from scripts.gas_http_client import GasHttpError, post_gas_json, redact_secrets


def is_retryable_http_status(code: object) -> bool:
    return isinstance(code, int) and (code == 429 or 500 <= code < 600)


def compute_retry_delay(
    attempt_idx: int,
    remaining_budget: float,
    *,
    initial_backoff_seconds: float,
    max_backoff_seconds: float,
) -> float:
    if remaining_budget <= 0:
        return 0.0
    base_delay = min(initial_backoff_seconds * (2**attempt_idx), max_backoff_seconds)
    jittered = base_delay * (0.5 + random.random() * 0.5)
    return min(jittered, max_backoff_seconds, remaining_budget)


def _format_rollup_summary(rollup: dict, sync: dict, totals: dict) -> str:
    return (
        "Rollup completed: "
        f"partners={rollup.get('partnerCount', 0)}, "
        f"segments={rollup.get('segmentCount', 0)}, "
        f"landings={totals.get('cookieless_landings', 0)}, "
        f"visits={totals.get('consented_visits', 0)}, "
        f"starts={totals.get('game_starts', 0)}, "
        f"press_kit={totals.get('press_kit_downloads', 0)}, "
        f"synced={sync.get('synced', False)}"
    )


def main() -> int:
    MAX_RETRIES = max(0, int(os.environ.get("ROLLUP_MAX_RETRIES", "4") or "4"))
    INITIAL_BACKOFF_SECONDS = max(
        0.0, float(os.environ.get("ROLLUP_INITIAL_BACKOFF_SECONDS", "2.0") or "2.0")
    )
    MAX_BACKOFF_SECONDS = max(
        0.0, float(os.environ.get("ROLLUP_MAX_BACKOFF_SECONDS", "30.0") or "30.0")
    )
    MAX_TOTAL_BACKOFF_SECONDS = max(
        0.0, float(os.environ.get("ROLLUP_MAX_TOTAL_BACKOFF_SECONDS", "60.0") or "60.0")
    )
    HTTP_TIMEOUT_SECONDS = max(
        1.0, float(os.environ.get("ROLLUP_HTTP_TIMEOUT_SECONDS", "180.0") or "180.0")
    )

    event_name = os.environ.get("GITHUB_EVENT_NAME", "").strip()
    dry_run = os.environ.get("INPUT_DRY_RUN", "").strip().lower() == "true"
    webhook_url = (
        os.environ.get("PLAYMAKER_ANALYTICS_WEBHOOK_URL") or DEFAULT_ANALYTICS_WEBHOOK_URL
    ).strip()
    admin_token = os.environ.get("ADMIN_API_TOKEN", "").strip()
    outreach_webapp_url = os.environ.get("OUTREACH_WEBAPP_URL", "").strip()
    outreach_api_token = os.environ.get("OUTREACH_API_TOKEN", "").strip()

    if dry_run:
        print("Dry-run mode enabled; skipping live run_outreach_attribution_rollup request.")
        return 0

    if not admin_token:
        if event_name == "schedule":
            print(
                "::error::ADMIN_API_TOKEN must be configured for scheduled daily outreach "
                "attribution rollup runs.",
                file=sys.stderr,
            )
            return 1
        print(
            "::warning::ADMIN_API_TOKEN is not configured; skipping live outreach "
            "attribution rollup (dry-run)."
        )
        return 0

    if not outreach_webapp_url or not outreach_api_token:
        print(
            "::warning::OUTREACH_WEBAPP_URL or OUTREACH_API_TOKEN is not set in GitHub Actions "
            "secrets; relying on Apps Script Script Properties (OUTREACH_WEBHOOK_URL and "
            "OUTREACH_API_TOKEN) for sheet sync."
        )

    request_payload = {
        "type": "run_outreach_attribution_rollup",
        "adminToken": admin_token,
    }
    secrets_to_redact = [admin_token, outreach_api_token, outreach_webapp_url]

    total_backoff_spent = 0.0

    for attempt in range(MAX_RETRIES + 1):
        retry_reason = ""
        payload = None

        try:
            payload = post_gas_json(
                webhook_url,
                request_payload,
                expected_statuses=("success",),
                timeout=HTTP_TIMEOUT_SECONDS,
                max_retries=0,
                context_label="Analytics webhook",
            )
        except GasHttpError as err:
            response_data = err.response_data if isinstance(err.response_data, dict) else {}
            rollup_obj = (
                response_data.get("rollup") if isinstance(response_data.get("rollup"), dict) else {}
            )
            rollup_reason = str(rollup_obj.get("reason") or "").strip().lower()
            safe_err = redact_secrets(str(err), secrets_to_redact)
            if err.retryable or rollup_reason == "lock_timeout":
                retry_reason = safe_err
            else:
                print(f"::error::{safe_err}", file=sys.stderr)
                return 1
        except Exception as err:
            safe_err = redact_secrets(str(err), secrets_to_redact)
            print(f"::error::Failed to reach analytics webhook: {safe_err}", file=sys.stderr)
            return 1

        if not retry_reason:
            rollup = payload.get("rollup") or {}
            sync = rollup.get("sync") or {}
            totals = rollup.get("totals") or {}

            if sync.get("synced"):
                print(_format_rollup_summary(rollup, sync, totals))
                return 0

            if sync.get("reason") == "not_configured":
                print(_format_rollup_summary(rollup, sync, totals))
                if event_name == "schedule":
                    print(
                        "::error::OUTREACH_WEBHOOK_URL or OUTREACH_API_TOKEN is not configured "
                        "in Apps Script Script Properties (GitHub Actions secret name: "
                        "OUTREACH_WEBAPP_URL); scheduled rollup requires live sheet sync.",
                        file=sys.stderr,
                    )
                    return 1
                print(
                    "::warning::OUTREACH_WEBHOOK_URL or OUTREACH_API_TOKEN is not configured "
                    "in Apps Script Script Properties (GitHub Actions secret name: "
                    "OUTREACH_WEBAPP_URL); rollup tab updated without sheet sync."
                )
                return 0

            sync_code = str(sync.get("code") or "").strip().lower()
            sync_reason = str(sync.get("reason") or "").strip().lower()
            sync_status_code = sync.get("statusCode")
            is_non_retryable_sync_http = sync_status_code in (400, 401, 403)
            is_retryable_sync = not is_non_retryable_sync_http and (
                sync.get("retryable") is True
                or sync_code in ("locked", "busy", "lock_timeout")
                or sync_reason == "lock_timeout"
                or is_retryable_http_status(sync_status_code)
            )
            sync_err = redact_secrets(
                str(
                    sync.get("error")
                    or sync.get("responseStatus")
                    or sync.get("reason")
                    or "unknown"
                ),
                secrets_to_redact,
            )
            if is_retryable_sync:
                retry_reason = (
                    "Outreach sheet attribution sync transient failure "
                    f"(statusCode={sync_status_code}, code={sync_code or sync_reason}): {sync_err}"
                )
            else:
                print(_format_rollup_summary(rollup, sync, totals))
                print(
                    "::error::Outreach sheet attribution sync failed "
                    f"(statusCode={sync_status_code}): {sync_err}",
                    file=sys.stderr,
                )
                return 1

        safe_retry_reason = redact_secrets(retry_reason, secrets_to_redact)
        remaining_budget = MAX_TOTAL_BACKOFF_SECONDS - total_backoff_spent
        if attempt < MAX_RETRIES and remaining_budget > 0:
            delay = compute_retry_delay(
                attempt,
                remaining_budget,
                initial_backoff_seconds=INITIAL_BACKOFF_SECONDS,
                max_backoff_seconds=MAX_BACKOFF_SECONDS,
            )
            if delay > 0:
                total_backoff_spent += delay
                print(
                    f"::warning::Transient outreach rollup failure "
                    f"(attempt {attempt + 1}/{MAX_RETRIES + 1}): {safe_retry_reason}. "
                    f"Retrying in {delay:.2f}s..."
                )
                time.sleep(delay)
                continue

        print(
            f"::error::Daily outreach attribution rollup failed after {attempt + 1} "
            f"attempt(s): {safe_retry_reason}",
            file=sys.stderr,
        )
        return 1

    return 1


if __name__ == "__main__":
    raise SystemExit(main())
