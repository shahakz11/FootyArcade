#!/usr/bin/env python3
"""
scripts/reconcile_outreach_sheets.py — Post-Deploy Live Outreach Sheet Reconciliation
=====================================================================================
Invokes the authenticated ``reconcile_live_outreach_sheets`` action on the deployed
Outreach Google Apps Script Web App via ``post_gas_json`` with bounded retries for
transient network, HTTP 429/5xx, and Apps Script ``locked`` / ``busy`` errors.

Usage:
  python3 scripts/reconcile_outreach_sheets.py
  python3 scripts/reconcile_outreach_sheets.py --dry-run
  python3 scripts/reconcile_outreach_sheets.py --breaker-status-only
  python3 scripts/reconcile_outreach_sheets.py --reset-bounce-breaker [--lang all|en|es|pt]
  python3 scripts/reconcile_outreach_sheets.py --reset-only [--lang all|en|es|pt]
"""

from __future__ import annotations

import argparse
import json
import os
import pathlib
import sys
from typing import Any

try:
    from scripts.deploy_gas_outreach import (
        API_TOKEN_ENV,
        DEPLOYMENT_ID_ENV,
        WEBAPP_URL_ENV,
        resolve_deployment_id,
        resolve_webapp_url,
    )
    from scripts.gas_http_client import (
        GasHttpError,
        post_gas_json,
        redact_secrets,
    )
except ImportError:
    from deploy_gas_outreach import (
        API_TOKEN_ENV,
        DEPLOYMENT_ID_ENV,
        WEBAPP_URL_ENV,
        resolve_deployment_id,
        resolve_webapp_url,
    )
    from gas_http_client import (
        GasHttpError,
        post_gas_json,
        redact_secrets,
    )

DEFAULT_RECONCILE_TIMEOUT_SECONDS = 120.0
DEFAULT_RECONCILE_MAX_RETRIES = 5
DEFAULT_RECONCILE_INITIAL_BACKOFF_SECONDS = 2.0
DEFAULT_RECONCILE_MAX_BACKOFF_SECONDS = 15.0
DEFAULT_RECONCILE_MAX_TOTAL_BACKOFF_SECONDS = 45.0

_BUSY_ERROR_CODES = frozenset({"locked", "busy", "lock_timeout", "lock_contention"})
_LANG_TO_TAB = {
    "en": "Outreach - English",
    "es": "Outreach - Spanish",
    "pt": "Outreach - Portuguese",
}
_TAB_TO_LANG = {v.lower(): k for k, v in _LANG_TO_TAB.items()}


def normalize_target_lang(lang: str = "", tab: str = "") -> str:
    """Normalizes optional --lang / --tab selector to 'all', 'en', 'es', or 'pt'."""
    raw = (tab or lang or "all").strip()
    if not raw or raw.lower() == "all":
        return "all"
    lower = raw.lower()
    if lower in _LANG_TO_TAB:
        return lower
    if lower in _TAB_TO_LANG:
        return _TAB_TO_LANG[lower]
    raise ValueError(
        f"Unsupported outreach language/tab target {raw!r}. Expected one of: all, en, es, pt."
    )


def _is_target_cleared(breaker: dict[str, Any] | None, target_lang: str) -> bool:
    """Returns True when the targeted breaker scope ('all' or 'en'/'es'/'pt') is no longer tripped."""
    if not isinstance(breaker, dict):
        return False
    if target_lang == "all":
        return breaker.get("tripped") is False
    by_lang = breaker.get("byLang")
    if isinstance(by_lang, dict) and isinstance(by_lang.get(target_lang), dict):
        return by_lang[target_lang].get("tripped") is False
    tab_name = _LANG_TO_TAB.get(target_lang, "")
    by_tab = breaker.get("byTab")
    if tab_name and isinstance(by_tab, dict) and isinstance(by_tab.get(tab_name), dict):
        return by_tab[tab_name].get("tripped") is False
    return breaker.get("tripped") is False


def is_busy_or_locked_error(exc: GasHttpError) -> bool:
    """Returns True when a GasHttpError reflects lock/lease/busy contention."""
    code = str(getattr(exc, "code", "") or "").strip().lower()
    if code in _BUSY_ERROR_CODES:
        return True
    resp = getattr(exc, "response_data", None)
    if isinstance(resp, dict):
        resp_status = str(resp.get("status") or "").strip().lower()
        resp_code = str(resp.get("code") or resp.get("reason") or "").strip().lower()
        if resp_status in _BUSY_ERROR_CODES or resp_code in _BUSY_ERROR_CODES:
            return True
    return False


def format_deferred_reconciliation_summary(
    reason: str,
    message: str,
    *,
    dry_run: bool = False,
    attempts: int = 1,
    reset_requested: bool = False,
) -> str:
    """Formats a deferred reconciliation notice for GitHub Actions step summary."""
    mode_label = "Dry-Run Preview" if dry_run else "Deferred (Active Send Batch)"
    lines = [
        f"### Outreach Sheet Reconciliation ({mode_label})",
        "",
        (
            f"- **Status:** Deferred (`{reason}`) after `{int(attempts)}` attempt(s) because "
            "an active outreach send batch currently holds `OUTREACH_SEND_LEASE`."
        ),
        f"- **Detail:** {message}",
    ]
    if reset_requested:
        lines.append(
            "- **Bounce Circuit Breaker Reset:** Skipped because reconciliation was deferred "
            "(never resets while `OUTREACH_SEND_LEASE` is active)."
        )
    lines.extend(
        [
            (
                "- **Next action:** Zero sheet writes were performed. Re-run reconciliation via "
                "`workflow_dispatch` (`reconcile_outreach_sheets=true`) or on the next deploy once "
                "the active send batch finishes."
            ),
            "",
        ]
    )
    return "\n".join(lines)


def _resolve_outreach_connection(
    *,
    webapp_url: str = "",
    deployment_id: str = "",
    api_token: str = "",
) -> tuple[str, str]:
    """Resolves the Outreach Web App URL and API token using shared deploy helpers."""
    raw_webapp_url = webapp_url or os.environ.get(WEBAPP_URL_ENV, "")
    raw_deployment_id = deployment_id or os.environ.get(DEPLOYMENT_ID_ENV, "")
    token = (api_token or os.environ.get(API_TOKEN_ENV, "")).strip()

    resolved_dep_id = resolve_deployment_id(raw_deployment_id, raw_webapp_url)
    target_url = resolve_webapp_url(raw_webapp_url, resolved_dep_id)

    if not target_url:
        raise RuntimeError(
            f"Missing Outreach Web App URL ({WEBAPP_URL_ENV}) or deployment ID ({DEPLOYMENT_ID_ENV})."
        )
    if not token:
        raise RuntimeError(f"Missing Outreach API token ({API_TOKEN_ENV}).")
    return target_url, token


def run_outreach_reconciliation(
    *,
    dry_run: bool = False,
    webapp_url: str = "",
    deployment_id: str = "",
    api_token: str = "",
    timeout: float = DEFAULT_RECONCILE_TIMEOUT_SECONDS,
    max_retries: int = DEFAULT_RECONCILE_MAX_RETRIES,
    initial_backoff_seconds: float = DEFAULT_RECONCILE_INITIAL_BACKOFF_SECONDS,
    max_backoff_seconds: float = DEFAULT_RECONCILE_MAX_BACKOFF_SECONDS,
    max_total_backoff_seconds: float = DEFAULT_RECONCILE_MAX_TOTAL_BACKOFF_SECONDS,
) -> dict[str, Any]:
    """Calls ``reconcile_live_outreach_sheets`` on the Outreach Web App with lock-busy retries."""
    target_url, token = _resolve_outreach_connection(
        webapp_url=webapp_url,
        deployment_id=deployment_id,
        api_token=api_token,
    )

    payload: dict[str, Any] = {
        "action": "reconcile_live_outreach_sheets",
        "token": token,
        "dryRun": bool(dry_run),
    }

    return post_gas_json(
        target_url,
        payload,
        expected_statuses=("ok",),
        timeout=timeout,
        headers={"User-Agent": "PlaymakerOutreachReconciler/1.0"},
        max_retries=max_retries,
        initial_backoff_seconds=initial_backoff_seconds,
        max_backoff_seconds=max_backoff_seconds,
        max_total_backoff_seconds=max_total_backoff_seconds,
        context_label="Outreach sheet reconciliation",
    )


def fetch_bounce_circuit_breaker_status(
    *,
    webapp_url: str = "",
    deployment_id: str = "",
    api_token: str = "",
    timeout: float = DEFAULT_RECONCILE_TIMEOUT_SECONDS,
    max_retries: int = DEFAULT_RECONCILE_MAX_RETRIES,
    initial_backoff_seconds: float = DEFAULT_RECONCILE_INITIAL_BACKOFF_SECONDS,
    max_backoff_seconds: float = DEFAULT_RECONCILE_MAX_BACKOFF_SECONDS,
    max_total_backoff_seconds: float = DEFAULT_RECONCILE_MAX_TOTAL_BACKOFF_SECONDS,
) -> dict[str, Any]:
    """Calls read-only ``bounce_circuit_breaker_status`` on the Outreach Web App."""
    target_url, token = _resolve_outreach_connection(
        webapp_url=webapp_url,
        deployment_id=deployment_id,
        api_token=api_token,
    )

    payload: dict[str, Any] = {
        "action": "bounce_circuit_breaker_status",
        "token": token,
    }

    return post_gas_json(
        target_url,
        payload,
        expected_statuses=("ok",),
        timeout=timeout,
        headers={"User-Agent": "PlaymakerOutreachReconciler/1.0"},
        max_retries=max_retries,
        initial_backoff_seconds=initial_backoff_seconds,
        max_backoff_seconds=max_backoff_seconds,
        max_total_backoff_seconds=max_total_backoff_seconds,
        context_label="Outreach bounce circuit breaker status",
    )


def clear_bounce_circuit_breaker(
    *,
    lang: str = "",
    tab: str = "",
    webapp_url: str = "",
    deployment_id: str = "",
    api_token: str = "",
    timeout: float = DEFAULT_RECONCILE_TIMEOUT_SECONDS,
    max_retries: int = DEFAULT_RECONCILE_MAX_RETRIES,
    initial_backoff_seconds: float = DEFAULT_RECONCILE_INITIAL_BACKOFF_SECONDS,
    max_backoff_seconds: float = DEFAULT_RECONCILE_MAX_BACKOFF_SECONDS,
    max_total_backoff_seconds: float = DEFAULT_RECONCILE_MAX_TOTAL_BACKOFF_SECONDS,
) -> dict[str, Any]:
    """Calls ``clear_bounce_circuit_breaker`` on the Outreach Web App."""
    target_url, token = _resolve_outreach_connection(
        webapp_url=webapp_url,
        deployment_id=deployment_id,
        api_token=api_token,
    )

    payload: dict[str, Any] = {
        "action": "clear_bounce_circuit_breaker",
        "token": token,
    }
    normalized_tab = str(tab or "").strip()
    normalized_lang = str(lang or "").strip().lower()
    if normalized_tab:
        payload["tab"] = normalized_tab
    elif normalized_lang and normalized_lang != "all":
        payload["lang"] = normalized_lang

    return post_gas_json(
        target_url,
        payload,
        expected_statuses=("ok",),
        timeout=timeout,
        headers={"User-Agent": "PlaymakerOutreachReconciler/1.0"},
        max_retries=max_retries,
        initial_backoff_seconds=initial_backoff_seconds,
        max_backoff_seconds=max_backoff_seconds,
        max_total_backoff_seconds=max_total_backoff_seconds,
        context_label="Outreach bounce circuit breaker reset",
    )


def _extract_circuit_breaker(response: dict[str, Any] | None) -> dict[str, Any] | None:
    """Extracts the circuitBreaker dictionary from a Web App JSON response."""
    if not isinstance(response, dict):
        return None
    cb = response.get("circuitBreaker")
    if isinstance(cb, dict):
        return cb
    res = response.get("result")
    if isinstance(res, dict) and "tripped" in res:
        return res
    return None


def format_circuit_breaker_summary(
    circuit_breaker: dict[str, Any] | None,
    *,
    reset_result: dict[str, Any] | None = None,
    heading: str = "#### Bounce Circuit Breaker Status",
) -> str:
    """Formats Bounce Circuit Breaker status (and optional reset details) as Markdown."""
    lines = [heading, ""]
    if not isinstance(circuit_breaker, dict):
        lines.append("- **Status:** Unavailable (not returned by Outreach Web App).")
        lines.append("")
        return "\n".join(lines)

    tripped = bool(circuit_breaker.get("tripped"))
    reason = str(circuit_breaker.get("reason") or ("tripped" if tripped else "ok"))
    bounce_rate_pct = circuit_breaker.get("bounceRatePct", 0)
    bounced_count = int(circuit_breaker.get("bouncedCount", 0) or 0)
    total_dispatched = int(circuit_breaker.get("totalDispatched", 0) or 0)
    max_bounce_rate_pct = circuit_breaker.get("maxBounceRatePct")
    window_floor_iso = circuit_breaker.get("windowFloorIso") or "none"
    cooldown_until = circuit_breaker.get("cooldownUntil") or "none"

    if tripped:
        lines.append(
            f"> ⚠️ **WARNING: Bounce circuit breaker is TRIPPED (`{reason}`)** — "
            "clean bounced leads and trigger `.github/workflows/outreach_ops.yml` "
            "with `action=reset_only` or `action=reconcile_and_reset` (`lang=all|en|es|pt`) to resume."
        )
    else:
        lines.append(f"✅ **Healthy (`{reason}`)** — cold outreach sends are allowed.")

    rate_display = (
        f"`{bounce_rate_pct}%` (threshold `{max_bounce_rate_pct}%`)"
        if max_bounce_rate_pct is not None
        else f"`{bounce_rate_pct}%`"
    )

    lines.extend(
        [
            "",
            "| Field | Value |",
            "| --- | --- |",
            f"| `tripped` | `{tripped}` (`{reason}`) |",
            f"| `bounceRatePct` | {rate_display} |",
            f"| `bouncedCount` | `{bounced_count}` |",
            f"| `totalDispatched` | `{total_dispatched}` |",
            f"| `windowFloorIso` | `{window_floor_iso}` |",
            f"| `cooldownUntil` | `{cooldown_until}` |",
            "",
        ]
    )

    by_tab = circuit_breaker.get("byTab")
    if isinstance(by_tab, dict) and by_tab:
        lines.extend(
            [
                "| Tab | State | Reason | Bounce Rate | Bounced / Dispatched | Canary Today | READY | Last Sent |",
                "| --- | --- | --- | --- | --- | --- | --- | --- |",
            ]
        )
        for tab_name in ("Outreach - English", "Outreach - Spanish", "Outreach - Portuguese"):
            tb = by_tab.get(tab_name)
            if not isinstance(tb, dict):
                continue
            tb_state = str(tb.get("state") or ("PAUSED" if tb.get("tripped") else "ACTIVE"))
            tb_reason = str(tb.get("reason") or "ok")
            tb_rate = tb.get("bounceRatePct", 0)
            tb_bounced = int(tb.get("bouncedCount", 0) or 0)
            tb_dispatched = int(tb.get("totalDispatched", 0) or 0)
            tb_canary = int(tb.get("canarySentToday", 0) or 0)
            tb_ready = int(tb.get("readyCount", 0) or 0)
            tb_last_sent = str(tb.get("lastSentTimestamp") or "none")
            lines.append(
                f"| `{tab_name}` | `{tb_state}` | `{tb_reason}` | `{tb_rate}%` | "
                f"`{tb_bounced}/{tb_dispatched}` | `{tb_canary}` | `{tb_ready}` | `{tb_last_sent}` |"
            )
        lines.append("")

    if isinstance(reset_result, dict):
        prev_floor = reset_result.get("previousWindowFloorIso") or "none"
        new_floor = reset_result.get("windowFloorIso") or "none"
        prev_cooldown = reset_result.get("previousCooldownUntil") or "none"
        scope = reset_result.get("scope") or "all"
        cleared = bool(reset_result.get("cleared"))
        lines.extend(
            [
                "#### Bounce Circuit Breaker Reset",
                "",
                f"- **Cleared:** `{cleared}` (scope: `{scope}`)",
                f"- **Previous watermark (`previousWindowFloorIso`):** `{prev_floor}`",
                f"- **New watermark (`windowFloorIso`):** `{new_floor}`",
                f"- **Previous cooldown (`previousCooldownUntil`):** `{prev_cooldown}`",
                f"- **Post-reset verification (`tripped`):** `{tripped}`",
                "",
            ]
        )

    return "\n".join(lines)


def format_send_readiness_diagnostics(
    diagnostics: dict[str, Any] | None,
    *,
    heading: str = "#### Send Readiness Diagnostics",
) -> str:
    """Formats read-only send-readiness diagnostics as Markdown with warning banners."""
    lines = [heading, ""]
    if not isinstance(diagnostics, dict):
        lines.append("- **Status:** Unavailable (not returned by Outreach Web App).")
        lines.append("")
        return "\n".join(lines)

    auto_send_enabled = bool(diagnostics.get("autoSendEnabled"))
    followup_enabled = bool(diagnostics.get("followupEnabled"))
    pipeline_installed = bool(diagnostics.get("dailyPipelineTriggerInstalled"))
    monitor_installed = bool(diagnostics.get("dailyMonitorTriggerInstalled"))
    raw_quota = diagnostics.get("remainingDailyQuota")
    quota_display = f"`{raw_quota}`" if raw_quota is not None else "`unavailable`"
    raw_handlers = diagnostics.get("triggerHandlers")
    handlers = [str(h) for h in raw_handlers if h] if isinstance(raw_handlers, list) else []
    handlers_display = ", ".join(f"`{h}`" for h in handlers) if handlers else "`none`"

    blockers: list[str] = []
    if not auto_send_enabled:
        blockers.append("`OUTREACH_AUTO_SEND_ENABLED` is `false` (auto-send kill-switch disabled)")
    if not pipeline_installed:
        blockers.append("`runDailyOutreachPipeline` daily trigger is missing")

    if blockers:
        lines.append(
            f"> ⚠️ **WARNING: Automated cold outreach will NOT send** — {'; '.join(blockers)}."
        )
    elif not monitor_installed:
        lines.append(
            "> ⚠️ **Note:** `runDailyOutreachMonitor` daily trigger is missing "
            "(reply/bounce monitoring paused), while auto-send and daily pipeline trigger are ready."
        )
    else:
        lines.append(
            "✅ **Ready** — `OUTREACH_AUTO_SEND_ENABLED` is `true` and daily pipeline/monitor "
            "triggers are installed."
        )

    lines.extend(
        [
            "",
            "| Check | Value |",
            "| --- | --- |",
            f"| `OUTREACH_AUTO_SEND_ENABLED` (`autoSendEnabled`) | `{auto_send_enabled}` |",
            f"| `OUTREACH_FOLLOWUP_ENABLED` (`followupEnabled`) | `{followup_enabled}` |",
            f"| `runDailyOutreachPipeline` trigger (`dailyPipelineTriggerInstalled`) | `{pipeline_installed}` |",
            f"| `runDailyOutreachMonitor` trigger (`dailyMonitorTriggerInstalled`) | `{monitor_installed}` |",
            f"| `remainingDailyQuota` | {quota_display} |",
            f"| `triggerHandlers` | {handlers_display} |",
            "",
        ]
    )
    return "\n".join(lines)


def format_reconciliation_summary(
    response: dict[str, Any],
    *,
    reset_result: dict[str, Any] | None = None,
    post_reset_circuit_breaker: dict[str, Any] | None = None,
) -> str:
    """Formats reconciliation step counts and breaker status as a Markdown step summary."""
    dry_run = bool(response.get("dryRun"))
    steps = response.get("steps")
    if not isinstance(steps, dict):
        steps = response.get("result") if isinstance(response.get("result"), dict) else {}

    spanish = steps.get("spanishRepair") if isinstance(steps.get("spanishRepair"), dict) else {}
    cleanup = (
        steps.get("dirtyProspectCleanup")
        if isinstance(steps.get("dirtyProspectCleanup"), dict)
        else {}
    )
    en = steps.get("englishSetup") if isinstance(steps.get("englishSetup"), dict) else {}
    es = steps.get("spanishSetup") if isinstance(steps.get("spanishSetup"), dict) else {}
    pt = steps.get("portugueseSetup") if isinstance(steps.get("portugueseSetup"), dict) else {}
    fallback = (
        steps.get("fallbackQueueRefresh")
        if isinstance(steps.get("fallbackQueueRefresh"), dict)
        else {}
    )
    status_refresh = (
        steps.get("statusTabRefresh") if isinstance(steps.get("statusTabRefresh"), dict) else {}
    )

    mode_label = "Dry-Run Preview (0 writes)" if dry_run else "Applied"
    lines = [
        f"### Outreach Sheet Reconciliation ({mode_label})",
        "",
        "| Step | Summary |",
        "| --- | --- |",
        (
            "| 1. Spanish Schema Repair (`Outreach - Spanish`) | "
            f"headerMigrated=`{bool(spanish.get('headerMigrated'))}`, "
            f"shiftedRows=`{int(spanish.get('shiftedRows', 0))}`, "
            f"reconciledDuplicates=`{int(spanish.get('reconciledDuplicates', 0))}`, "
            f"totalMutations=`{int(spanish.get('totalMutations', 0))}` |"
        ),
        (
            "| 2. English Tab Setup (`Outreach - English`) | "
            f"tabCreated=`{bool(en.get('tabCreated'))}`, "
            f"added=`{int(en.get('added', 0))}`, "
            f"updated=`{int(en.get('updated', 0))}`, "
            f"preserved=`{int(en.get('preserved', 0))}`, "
            f"totalLeads=`{int(en.get('totalLeads', 0))}` |"
        ),
        (
            "| 3. Spanish Tab Setup (`Outreach - Spanish`) | "
            f"tabCreated=`{bool(es.get('tabCreated'))}`, "
            f"added=`{int(es.get('added', 0))}`, "
            f"updated=`{int(es.get('updated', 0))}`, "
            f"preserved=`{int(es.get('preserved', 0))}`, "
            f"totalLeads=`{int(es.get('totalLeads', 0))}` |"
        ),
        (
            "| 4. Portuguese Tab Setup (`Outreach - Portuguese`) | "
            f"tabCreated=`{bool(pt.get('tabCreated'))}`, "
            f"added=`{int(pt.get('added', 0))}`, "
            f"updated=`{int(pt.get('updated', 0))}`, "
            f"preserved=`{int(pt.get('preserved', 0))}`, "
            f"totalLeads=`{int(pt.get('totalLeads', 0))}` |"
        ),
        (
            "| 5. Dirty Prospect Cleanup | "
            f"scanned=`{int(cleanup.get('scannedRows', 0))}`, "
            f"protectedSkipped=`{int(cleanup.get('protectedSkipped', 0))}`, "
            f"repaired=`{int(cleanup.get('repaired', 0))}`, "
            f"reclassified=`{int(cleanup.get('reclassified', 0))}`, "
            f"removed=`{int(cleanup.get('removed', 0))}`, "
            f"unchanged=`{int(cleanup.get('unchanged', 0))}` |"
        ),
        (
            "| 6. Fallback Queue Refresh (`Fallback Queue`) | "
            f"written=`{bool(fallback.get('written'))}`, "
            f"total=`{int(fallback.get('total', 0))}`, "
            f"bounced=`{int(fallback.get('bouncedCount', 0))}`, "
            f"needsFallback=`{int(fallback.get('needsFallbackCount', 0))}` |"
        ),
        (
            "| 7. Outreach Status Refresh (`Outreach Status`) | "
            f"written=`{bool(status_refresh.get('written'))}`, "
            f"rowCount=`{int(status_refresh.get('rowCount', 0))}` |"
        ),
        "",
    ]

    diagnostics = response.get("diagnostics")
    if isinstance(diagnostics, dict):
        lines.append(
            format_send_readiness_diagnostics(
                diagnostics,
                heading="#### Send Readiness Diagnostics",
            )
        )

    breaker = (
        post_reset_circuit_breaker
        if isinstance(post_reset_circuit_breaker, dict)
        else _extract_circuit_breaker(response)
    )
    if breaker is not None or reset_result is not None:
        lines.append(
            format_circuit_breaker_summary(
                breaker,
                reset_result=reset_result,
                heading="#### Bounce Circuit Breaker Status",
            )
        )

    return "\n".join(lines)


def write_step_summary(markdown: str, summary_path: str | None = None) -> bool:
    """Appends markdown reconciliation summary to GITHUB_STEP_SUMMARY if configured."""
    target = (
        summary_path if summary_path is not None else os.environ.get("GITHUB_STEP_SUMMARY", "")
    ).strip()
    if not target:
        return False
    with open(target, "a", encoding="utf-8") as fh:
        fh.write(markdown)
        if not markdown.endswith("\n"):
            fh.write("\n")
    return True


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Run idempotent live Footy Feedback outreach sheet reconciliation."
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Preview planned sheet mutations without writing cells.",
    )
    parser.add_argument(
        "--reset-bounce-breaker",
        action="store_true",
        help=(
            "After live reconciliation succeeds, call clear_bounce_circuit_breaker and verify "
            "the breaker is no longer tripped. Rejected when --dry-run is active."
        ),
    )
    parser.add_argument(
        "--reset-only",
        action="store_true",
        help=(
            "Verify OUTREACH_SEND_LEASE is not active, call clear_bounce_circuit_breaker "
            "(without running sheet reconciliation), and verify the targeted breaker scope is cleared."
        ),
    )
    parser.add_argument(
        "--lang",
        default="all",
        choices=("all", "en", "es", "pt"),
        help="Target language scope for breaker reset ('all', 'en', 'es', or 'pt'; default: all).",
    )
    parser.add_argument(
        "--tab",
        default="",
        help="Optional outreach tab name override for breaker reset (e.g. 'Outreach - English').",
    )
    parser.add_argument(
        "--breaker-status-only",
        action="store_true",
        help="Query read-only bounce_circuit_breaker_status without running sheet reconciliation.",
    )
    parser.add_argument(
        "--deployment-id",
        default="",
        help=f"Pinned Outreach Web App deployment ID (defaults to ${DEPLOYMENT_ID_ENV})",
    )
    parser.add_argument(
        "--webapp-url",
        default="",
        help=f"Outreach Web App /exec URL (defaults to ${WEBAPP_URL_ENV})",
    )
    parser.add_argument(
        "--api-token",
        default="",
        help=f"Outreach Web App API token (defaults to ${API_TOKEN_ENV})",
    )
    parser.add_argument(
        "--timeout",
        type=float,
        default=DEFAULT_RECONCILE_TIMEOUT_SECONDS,
        help="HTTP timeout in seconds.",
    )
    parser.add_argument(
        "--max-retries",
        type=int,
        default=DEFAULT_RECONCILE_MAX_RETRIES,
        help="Maximum retry attempts on transient or locked/busy responses.",
    )
    parser.add_argument(
        "--initial-backoff-seconds",
        type=float,
        default=DEFAULT_RECONCILE_INITIAL_BACKOFF_SECONDS,
        help="Initial exponential backoff delay in seconds before retrying.",
    )
    parser.add_argument(
        "--max-backoff-seconds",
        type=float,
        default=DEFAULT_RECONCILE_MAX_BACKOFF_SECONDS,
        help="Maximum single backoff sleep interval in seconds.",
    )
    parser.add_argument(
        "--max-total-backoff-seconds",
        type=float,
        default=DEFAULT_RECONCILE_MAX_TOTAL_BACKOFF_SECONDS,
        help="Maximum cumulative backoff sleep budget in seconds across retries.",
    )
    parser.add_argument(
        "--defer-on-busy",
        action="store_true",
        help=(
            "Exit 0 with a deferred warning/summary when retries are exhausted due to "
            "Apps Script locked/busy contention (e.g., active OUTREACH_SEND_LEASE)."
        ),
    )
    parser.add_argument(
        "--step-summary-path",
        default=None,
        help="Optional path to append Markdown summary (defaults to $GITHUB_STEP_SUMMARY).",
    )
    parser.add_argument(
        "--json-out",
        default="",
        help="Optional path to write raw JSON reconciliation response.",
    )
    args = parser.parse_args(argv)

    token_for_redaction = (args.api_token or os.environ.get(API_TOKEN_ENV, "")).strip()
    webapp_url_for_redaction = (args.webapp_url or os.environ.get(WEBAPP_URL_ENV, "")).strip()
    secrets = [s for s in (token_for_redaction, webapp_url_for_redaction) if s]

    try:
        target_lang = normalize_target_lang(lang=args.lang, tab=args.tab)
    except ValueError as exc:
        print(f"❌ {exc}", file=sys.stderr)
        return 1

    if args.reset_only and (args.dry_run or args.breaker_status_only or args.reset_bounce_breaker):
        print(
            "❌ Cannot combine --reset-only with --dry-run, --breaker-status-only, or --reset-bounce-breaker.",
            file=sys.stderr,
        )
        return 1

    if args.reset_bounce_breaker and args.dry_run:
        refusal_md = "\n".join(
            [
                "### Outreach Sheet Reconciliation (Dry-Run Guardrail)",
                "",
                (
                    "- **Status:** Refused to reset bounce circuit breaker because `--dry-run` is active. "
                    "Zero writes were performed to sheets or Script Properties."
                ),
                (
                    "- **Next action:** Re-run without `--dry-run` (set `reconcile_outreach_dry_run=false`) "
                    "to apply reconciliation and reset the bounce circuit breaker."
                ),
                "",
            ]
        )
        safe_refusal_md = redact_secrets(refusal_md, secrets)
        write_step_summary(safe_refusal_md, summary_path=args.step_summary_path)
        print(
            "❌ Refusing to call clear_bounce_circuit_breaker while --dry-run is active. "
            "Zero writes were performed.",
            file=sys.stderr,
        )
        return 1

    if args.reset_bounce_breaker and args.breaker_status_only:
        print(
            "❌ Cannot combine --breaker-status-only (read-only) with --reset-bounce-breaker.",
            file=sys.stderr,
        )
        return 1

    if args.reset_only:
        print(
            f"🔍 Verifying OUTREACH_SEND_LEASE safety before bounce breaker reset (scope={target_lang})..."
        )
        try:
            pre_status_response = fetch_bounce_circuit_breaker_status(
                webapp_url=args.webapp_url,
                deployment_id=args.deployment_id,
                api_token=args.api_token,
                timeout=args.timeout,
                max_retries=args.max_retries,
                initial_backoff_seconds=args.initial_backoff_seconds,
                max_backoff_seconds=args.max_backoff_seconds,
                max_total_backoff_seconds=args.max_total_backoff_seconds,
            )
        except (GasHttpError, RuntimeError) as exc:
            safe_msg = redact_secrets(str(exc), secrets)
            print(
                f"❌ Failed to verify OUTREACH_SEND_LEASE before reset: {safe_msg}",
                file=sys.stderr,
            )
            return 1

        if pre_status_response.get("sendLeaseActive") is True:
            lease_msg = (
                "OUTREACH_SEND_LEASE is currently held by an active send batch; "
                "refusing to reset bounce circuit breaker."
            )
            deferred_md = redact_secrets(
                format_deferred_reconciliation_summary(
                    "locked",
                    lease_msg,
                    dry_run=False,
                    attempts=1,
                    reset_requested=True,
                ),
                secrets,
            )
            write_step_summary(deferred_md, summary_path=args.step_summary_path)
            if args.json_out:
                pathlib.Path(args.json_out).write_text(
                    json.dumps(
                        {
                            "status": "deferred" if args.defer_on_busy else "error",
                            "code": "locked",
                            "sendLeaseActive": True,
                            "breakerResetSkipped": True,
                            "message": lease_msg,
                        },
                        indent=2,
                        ensure_ascii=False,
                    )
                    + "\n",
                    encoding="utf-8",
                )
            if args.defer_on_busy:
                print(deferred_md)
                print(f"⏳ {lease_msg}")
                return 0
            print(f"❌ {lease_msg}", file=sys.stderr)
            return 1

        print(f"🔓 Resetting Outreach bounce circuit breaker (scope={target_lang})...")
        try:
            reset_response = clear_bounce_circuit_breaker(
                lang=target_lang,
                tab=args.tab,
                webapp_url=args.webapp_url,
                deployment_id=args.deployment_id,
                api_token=args.api_token,
                timeout=args.timeout,
                max_retries=args.max_retries,
                initial_backoff_seconds=args.initial_backoff_seconds,
                max_backoff_seconds=args.max_backoff_seconds,
                max_total_backoff_seconds=args.max_total_backoff_seconds,
            )
        except GasHttpError as exc:
            safe_msg = redact_secrets(str(exc), secrets)
            if args.defer_on_busy and is_busy_or_locked_error(exc):
                reason = str(exc.code or "locked").strip() or "locked"
                deferred_md = redact_secrets(
                    format_deferred_reconciliation_summary(
                        reason,
                        safe_msg,
                        dry_run=False,
                        attempts=exc.attempts,
                        reset_requested=True,
                    ),
                    secrets,
                )
                write_step_summary(deferred_md, summary_path=args.step_summary_path)
                print(deferred_md)
                print(f"⏳ Bounce circuit breaker reset deferred ({reason}): {safe_msg}")
                return 0
            print(f"❌ Bounce circuit breaker reset failed: {safe_msg}", file=sys.stderr)
            return 1
        except RuntimeError as exc:
            safe_msg = redact_secrets(str(exc), secrets)
            print(f"❌ Bounce circuit breaker reset failed: {safe_msg}", file=sys.stderr)
            return 1

        raw_reset_result = reset_response.get("result")
        reset_info_only = raw_reset_result if isinstance(raw_reset_result, dict) else {}
        if not reset_info_only.get("cleared"):
            print(
                "❌ Bounce circuit breaker reset returned cleared=false.",
                file=sys.stderr,
            )
            return 1

        print("🔍 Verifying post-reset bounce circuit breaker status...")
        try:
            verify_response = fetch_bounce_circuit_breaker_status(
                webapp_url=args.webapp_url,
                deployment_id=args.deployment_id,
                api_token=args.api_token,
                timeout=args.timeout,
                max_retries=args.max_retries,
                initial_backoff_seconds=args.initial_backoff_seconds,
                max_backoff_seconds=args.max_backoff_seconds,
                max_total_backoff_seconds=args.max_total_backoff_seconds,
            )
        except (GasHttpError, RuntimeError) as exc:
            safe_msg = redact_secrets(str(exc), secrets)
            print(
                f"❌ Post-reset bounce circuit breaker status verification failed: {safe_msg}",
                file=sys.stderr,
            )
            return 1

        post_reset_only = _extract_circuit_breaker(verify_response)
        summary_md = redact_secrets(
            format_circuit_breaker_summary(
                post_reset_only,
                reset_result=reset_info_only,
                heading="### Bounce Circuit Breaker Reset",
            ),
            secrets,
        )
        write_step_summary(summary_md, summary_path=args.step_summary_path)
        if not _is_target_cleared(post_reset_only, target_lang):
            print(
                f"❌ Bounce circuit breaker verification failed: target scope '{target_lang}' is still tripped after reset.",
                file=sys.stderr,
            )
            return 1

        if args.json_out:
            pathlib.Path(args.json_out).write_text(
                json.dumps(
                    {
                        "status": "ok",
                        "action": "reset_only",
                        "scope": target_lang,
                        "circuitBreakerReset": reset_info_only,
                        "postResetCircuitBreaker": post_reset_only,
                    },
                    indent=2,
                    ensure_ascii=False,
                )
                + "\n",
                encoding="utf-8",
            )
        print(summary_md)
        print(
            f"✅ Bounce circuit breaker reset (scope={target_lang}) and verification completed successfully."
        )
        return 0

    if args.breaker_status_only:
        print("🔍 Querying Outreach bounce circuit breaker status (read-only)...")
        try:
            status_response = fetch_bounce_circuit_breaker_status(
                webapp_url=args.webapp_url,
                deployment_id=args.deployment_id,
                api_token=args.api_token,
                timeout=args.timeout,
                max_retries=args.max_retries,
                initial_backoff_seconds=args.initial_backoff_seconds,
                max_backoff_seconds=args.max_backoff_seconds,
                max_total_backoff_seconds=args.max_total_backoff_seconds,
            )
        except (GasHttpError, RuntimeError) as exc:
            safe_msg = redact_secrets(str(exc), secrets)
            print(f"❌ Failed to fetch bounce circuit breaker status: {safe_msg}", file=sys.stderr)
            return 1

        breaker = _extract_circuit_breaker(status_response)
        summary_md = redact_secrets(
            format_circuit_breaker_summary(
                breaker,
                heading="### Bounce Circuit Breaker Status",
            ),
            secrets,
        )
        write_step_summary(summary_md, summary_path=args.step_summary_path)
        if args.json_out:
            pathlib.Path(args.json_out).write_text(
                json.dumps(status_response, indent=2, ensure_ascii=False) + "\n",
                encoding="utf-8",
            )
        print(summary_md)
        print("✅ Bounce circuit breaker status retrieved successfully.")
        return 0

    mode_str = "dry-run preview" if args.dry_run else "live apply"
    print(f"🔄 Running Outreach sheet reconciliation ({mode_str})...")

    try:
        response = run_outreach_reconciliation(
            dry_run=args.dry_run,
            webapp_url=args.webapp_url,
            deployment_id=args.deployment_id,
            api_token=args.api_token,
            timeout=args.timeout,
            max_retries=args.max_retries,
            initial_backoff_seconds=args.initial_backoff_seconds,
            max_backoff_seconds=args.max_backoff_seconds,
            max_total_backoff_seconds=args.max_total_backoff_seconds,
        )
    except GasHttpError as exc:
        safe_msg = redact_secrets(str(exc), secrets)
        if args.defer_on_busy and is_busy_or_locked_error(exc):
            reason = str(exc.code or "locked").strip() or "locked"
            deferred_md = redact_secrets(
                format_deferred_reconciliation_summary(
                    reason,
                    safe_msg,
                    dry_run=args.dry_run,
                    attempts=exc.attempts,
                    reset_requested=args.reset_bounce_breaker,
                ),
                secrets,
            )
            write_step_summary(deferred_md, summary_path=args.step_summary_path)
            if args.json_out:
                deferred_payload: dict[str, Any] = {
                    "status": "deferred",
                    "reason": reason,
                    "retryable": True,
                    "dryRun": bool(args.dry_run),
                    "attempts": int(exc.attempts),
                    "message": safe_msg,
                }
                if args.reset_bounce_breaker:
                    deferred_payload["breakerResetSkipped"] = True
                pathlib.Path(args.json_out).write_text(
                    json.dumps(deferred_payload, indent=2, ensure_ascii=False) + "\n",
                    encoding="utf-8",
                )
            print(deferred_md)
            print(
                f"⏳ Outreach sheet reconciliation deferred due to active send lease ({reason}): {safe_msg}"
            )
            return 0
        print(f"❌ Outreach sheet reconciliation failed: {safe_msg}", file=sys.stderr)
        return 1
    except RuntimeError as exc:
        safe_msg = redact_secrets(str(exc), secrets)
        print(f"❌ Outreach sheet reconciliation failed: {safe_msg}", file=sys.stderr)
        return 1

    reset_info: dict[str, Any] | None = None
    post_reset_breaker: dict[str, Any] | None = None

    if args.reset_bounce_breaker:
        print(f"🔓 Resetting Outreach bounce circuit breaker (scope={target_lang})...")
        try:
            reset_response = clear_bounce_circuit_breaker(
                lang=target_lang,
                tab=args.tab,
                webapp_url=args.webapp_url,
                deployment_id=args.deployment_id,
                api_token=args.api_token,
                timeout=args.timeout,
                max_retries=args.max_retries,
                initial_backoff_seconds=args.initial_backoff_seconds,
                max_backoff_seconds=args.max_backoff_seconds,
                max_total_backoff_seconds=args.max_total_backoff_seconds,
            )
        except (GasHttpError, RuntimeError) as exc:
            safe_msg = redact_secrets(str(exc), secrets)
            summary_md = redact_secrets(format_reconciliation_summary(response), secrets)
            write_step_summary(summary_md, summary_path=args.step_summary_path)
            print(f"❌ Bounce circuit breaker reset failed: {safe_msg}", file=sys.stderr)
            return 1

        raw_reset_result = reset_response.get("result")
        reset_info = raw_reset_result if isinstance(raw_reset_result, dict) else {}
        if not reset_info.get("cleared"):
            summary_md = redact_secrets(
                format_reconciliation_summary(response, reset_result=reset_info),
                secrets,
            )
            write_step_summary(summary_md, summary_path=args.step_summary_path)
            print(
                "❌ Bounce circuit breaker reset returned cleared=false.",
                file=sys.stderr,
            )
            return 1

        prev_floor = reset_info.get("previousWindowFloorIso") or "none"
        new_floor = reset_info.get("windowFloorIso") or "none"
        print(
            f"🔄 Bounce circuit breaker watermark advanced: "
            f"previousWindowFloorIso={prev_floor} -> windowFloorIso={new_floor}"
        )

        print("🔍 Verifying post-reset bounce circuit breaker status...")
        try:
            verify_response = fetch_bounce_circuit_breaker_status(
                webapp_url=args.webapp_url,
                deployment_id=args.deployment_id,
                api_token=args.api_token,
                timeout=args.timeout,
                max_retries=args.max_retries,
                initial_backoff_seconds=args.initial_backoff_seconds,
                max_backoff_seconds=args.max_backoff_seconds,
                max_total_backoff_seconds=args.max_total_backoff_seconds,
            )
        except (GasHttpError, RuntimeError) as exc:
            safe_msg = redact_secrets(str(exc), secrets)
            summary_md = redact_secrets(
                format_reconciliation_summary(response, reset_result=reset_info),
                secrets,
            )
            write_step_summary(summary_md, summary_path=args.step_summary_path)
            print(
                f"❌ Post-reset bounce circuit breaker status verification failed: {safe_msg}",
                file=sys.stderr,
            )
            return 1

        post_reset_breaker = _extract_circuit_breaker(verify_response)
        if not _is_target_cleared(post_reset_breaker, target_lang):
            summary_md = redact_secrets(
                format_reconciliation_summary(
                    response,
                    reset_result=reset_info,
                    post_reset_circuit_breaker=post_reset_breaker,
                ),
                secrets,
            )
            write_step_summary(summary_md, summary_path=args.step_summary_path)
            print(
                "❌ Bounce circuit breaker verification failed: breaker is still tripped after reset.",
                file=sys.stderr,
            )
            return 1

    summary_md = redact_secrets(
        format_reconciliation_summary(
            response,
            reset_result=reset_info,
            post_reset_circuit_breaker=post_reset_breaker,
        ),
        secrets,
    )
    write_step_summary(summary_md, summary_path=args.step_summary_path)

    if args.json_out:
        output_payload: dict[str, Any] = dict(response)
        if reset_info is not None:
            output_payload["circuitBreakerReset"] = reset_info
        if post_reset_breaker is not None:
            output_payload["postResetCircuitBreaker"] = post_reset_breaker
        pathlib.Path(args.json_out).write_text(
            json.dumps(output_payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
        )

    print(summary_md)
    if args.reset_bounce_breaker:
        print(
            "✅ Outreach sheet reconciliation and bounce circuit breaker reset completed successfully."
        )
    else:
        print("✅ Outreach sheet reconciliation completed successfully.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
