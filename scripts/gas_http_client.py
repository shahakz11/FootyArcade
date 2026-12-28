#!/usr/bin/env python3
"""Zero-dependency shared HTTP client for Google Apps Script webhook calls.

Provides strict JSON and status validation, HTTP 200 HTML error-page rejection,
secret redaction, and bounded exponential backoff retries for transient network,
HTTP 429/5xx, invalid JSON, and Apps Script lock-timeout errors.
"""

from __future__ import annotations

import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

DEFAULT_TIMEOUT_SECONDS = 15.0
DEFAULT_MAX_RETRIES = 3
DEFAULT_INITIAL_BACKOFF_SECONDS = 1.0
DEFAULT_MAX_BACKOFF_SECONDS = 8.0
DEFAULT_MAX_TOTAL_BACKOFF_SECONDS = 15.0

_LOCK_CONTENTION_MESSAGE_RE = re.compile(
    r"\b(?:busy|locked|lock\s+timeout|lock\s+contention|could\s+not\s+acquire.*lock|server\s+busy)\b",
    re.IGNORECASE,
)
_SECRET_QUERY_PARAM_RE = re.compile(
    r"([?&](?:api_?key|key|adminToken|token)=)[^&#\s\"'<>]+",
    re.IGNORECASE,
)


class GasHttpError(RuntimeError):
    """Structured error raised when a Google Apps Script HTTP call fails."""

    def __init__(
        self,
        message: str,
        *,
        code: str = "gas_http_error",
        retryable: bool = False,
        status_code: int | None = None,
        response_data: dict[str, Any] | None = None,
        attempts: int = 1,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.retryable = retryable
        self.status_code = status_code
        self.response_data = response_data
        self.attempts = attempts


def _extract_payload_secrets(payload: dict[str, Any] | None) -> list[str]:
    """Extracts credential token strings from an outgoing payload for redaction."""
    if not isinstance(payload, dict):
        return []
    secrets: list[str] = []
    for key in ("adminToken", "token", "apiToken", "secret"):
        val = payload.get(key)
        if isinstance(val, str) and val.strip():
            secrets.append(val.strip())
    return secrets


def redact_secrets(text: str, secrets: list[str] | None = None) -> str:
    """Strips secret token strings and credential query params from error messages."""
    sanitized = _SECRET_QUERY_PARAM_RE.sub(r"\1[REDACTED]", str(text or ""))
    if secrets:
        for secret in secrets:
            if not secret:
                continue
            sanitized = sanitized.replace(secret, "[REDACTED]")
            encoded = urllib.parse.quote(secret, safe="")
            if encoded and encoded != secret:
                sanitized = sanitized.replace(encoded, "[REDACTED]")
    return sanitized


def _is_retryable_http_status(status_code: int) -> bool:
    return status_code == 429 or 500 <= status_code < 600


def is_retryable_gas_payload(res_json: Any) -> bool:
    """Returns True when a decoded Apps Script JSON response indicates a retryable error."""
    if not isinstance(res_json, dict):
        return False

    status = str(res_json.get("status") or "").strip().lower()
    if status == "unauthorized":
        return False

    code = str(res_json.get("code") or res_json.get("reason") or "").strip().lower()
    if code == "unauthorized":
        return False

    if res_json.get("retryable") is True:
        return True
    if res_json.get("retryable") is False:
        return False

    if status in ("busy", "locked"):
        return True
    if code in ("busy", "locked", "lock_timeout", "lock_contention"):
        return True

    message = str(res_json.get("message") or res_json.get("error") or "").strip()
    return bool(message and _LOCK_CONTENTION_MESSAGE_RE.search(message))


def _snippet(raw_text: str, max_len: int = 160) -> str:
    compact = " ".join(str(raw_text or "").split())
    if len(compact) > max_len:
        return compact[:max_len] + "..."
    return compact


def _consume_retry_backoff(
    attempt: int,
    *,
    effective_max_retries: int,
    effective_initial_backoff: float,
    effective_max_backoff: float,
    effective_max_total_backoff: float,
    budget: dict[str, float],
) -> bool:
    """Sleeps for bounded exponential backoff if budget permits; returns True to retry."""
    if attempt >= effective_max_retries:
        return False
    remaining_budget = effective_max_total_backoff - budget["spent"]
    if remaining_budget > 0:
        backoff = min(
            effective_initial_backoff * (2**attempt),
            effective_max_backoff,
            remaining_budget,
        )
        if backoff > 0:
            time.sleep(backoff)
            budget["spent"] += backoff
        return True
    return effective_initial_backoff == 0.0


def _read_response_status_and_text(resp: Any) -> tuple[int | None, str]:
    http_status = getattr(resp, "status", None)
    if http_status is None and hasattr(resp, "getcode"):
        http_status = resp.getcode()
    raw_bytes = resp.read()
    raw_text = (
        raw_bytes.decode("utf-8", errors="replace")
        if isinstance(raw_bytes, (bytes, bytearray))
        else str(raw_bytes)
    )
    return http_status if isinstance(http_status, int) else None, raw_text


def _is_unauthorized_json_text(raw_text: str) -> bool:
    stripped = raw_text.lstrip()
    if not stripped.startswith("{"):
        return False
    try:
        parsed = json.loads(raw_text)
    except (json.JSONDecodeError, ValueError):
        return False
    if not isinstance(parsed, dict):
        return False
    status = str(parsed.get("status") or "").strip().lower()
    code = str(parsed.get("code") or parsed.get("reason") or "").strip().lower()
    return status == "unauthorized" or code == "unauthorized"


def get_gas_health(
    url: str,
    *,
    expected_markers: tuple[str, ...] = (),
    timeout: float = DEFAULT_TIMEOUT_SECONDS,
    headers: dict[str, str] | None = None,
    max_retries: int = DEFAULT_MAX_RETRIES,
    initial_backoff_seconds: float = DEFAULT_INITIAL_BACKOFF_SECONDS,
    max_backoff_seconds: float = DEFAULT_MAX_BACKOFF_SECONDS,
    max_total_backoff_seconds: float = DEFAULT_MAX_TOTAL_BACKOFF_SECONDS,
    backoff_budget: dict[str, float] | None = None,
    context_label: str = "GAS health check",
    secrets: list[str] | None = None,
) -> tuple[int, str]:
    """Performs a GET health check against a GAS Web App with bounded exponential backoff.

    Retries transient transport errors, HTTP 429/5xx responses, and unexpected or
    HTML error pages. Fails fast on non-retryable HTTP 4xx errors (400/401/403/404)
    and ``unauthorized`` JSON payloads. Always redacts credential query parameters
    and any provided ``secrets`` from raised errors.
    """
    req_headers = dict(headers) if headers else {}

    effective_max_retries = max(0, int(max_retries))
    effective_initial_backoff = max(0.0, float(initial_backoff_seconds))
    effective_max_backoff = max(0.0, float(max_backoff_seconds))
    effective_max_total_backoff = max(0.0, float(max_total_backoff_seconds))
    budget = backoff_budget if backoff_budget is not None else {"spent": 0.0}
    budget.setdefault("spent", 0.0)

    last_error: GasHttpError | None = None

    for attempt in range(effective_max_retries + 1):
        attempt_num = attempt + 1
        retryable = False
        try:
            req = urllib.request.Request(
                url,
                headers=req_headers,
                method="GET",
            )
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                http_status, raw_text = _read_response_status_and_text(resp)
        except urllib.error.HTTPError as exc:
            http_status = getattr(exc, "code", None)
            retryable = isinstance(http_status, int) and _is_retryable_http_status(http_status)
            err_msg = redact_secrets(f"{context_label} HTTP {http_status}: {exc.reason}", secrets)
            last_error = GasHttpError(
                err_msg,
                code=f"http_{http_status}" if http_status is not None else "http_error",
                retryable=retryable,
                status_code=http_status,
                attempts=attempt_num,
            )
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            retryable = True
            err_msg = redact_secrets(f"{context_label} network error: {exc}", secrets)
            last_error = GasHttpError(
                err_msg,
                code="network_error",
                retryable=True,
                attempts=attempt_num,
            )
        else:
            effective_status = http_status if http_status is not None else 200
            if effective_status != 200:
                retryable = _is_retryable_http_status(effective_status)
                preview = redact_secrets(_snippet(raw_text), secrets)
                last_error = GasHttpError(
                    f"{context_label} returned HTTP {effective_status}: {preview}",
                    code=f"http_{effective_status}",
                    retryable=retryable,
                    status_code=effective_status,
                    attempts=attempt_num,
                )
            elif expected_markers:
                if any(marker in raw_text for marker in expected_markers):
                    return effective_status, raw_text
                if _is_unauthorized_json_text(raw_text):
                    preview = redact_secrets(_snippet(raw_text), secrets)
                    last_error = GasHttpError(
                        f"{context_label} returned unauthorized payload (HTTP {effective_status}): {preview}",
                        code="unauthorized",
                        retryable=False,
                        status_code=effective_status,
                        attempts=attempt_num,
                    )
                else:
                    is_html = raw_text.lstrip().startswith("<")
                    err_code = "html_response" if is_html else "unexpected_body"
                    preview = redact_secrets(_snippet(raw_text), secrets)
                    err_msg = (
                        f"{context_label} returned unexpected HTML error response "
                        f"(HTTP {effective_status}): {preview}"
                        if is_html
                        else f"{context_label} returned unexpected body "
                        f"(HTTP {effective_status}): {preview}"
                    )
                    retryable = True
                    last_error = GasHttpError(
                        err_msg,
                        code=err_code,
                        retryable=True,
                        status_code=effective_status,
                        attempts=attempt_num,
                    )
            else:
                if _is_unauthorized_json_text(raw_text):
                    preview = redact_secrets(_snippet(raw_text), secrets)
                    last_error = GasHttpError(
                        f"{context_label} returned unauthorized payload (HTTP {effective_status}): {preview}",
                        code="unauthorized",
                        retryable=False,
                        status_code=effective_status,
                        attempts=attempt_num,
                    )
                elif raw_text.lstrip().startswith("<"):
                    preview = redact_secrets(_snippet(raw_text), secrets)
                    retryable = True
                    last_error = GasHttpError(
                        f"{context_label} returned HTML error response (HTTP {effective_status}): {preview}",
                        code="html_response",
                        retryable=True,
                        status_code=effective_status,
                        attempts=attempt_num,
                    )
                else:
                    return effective_status, raw_text

        if retryable and _consume_retry_backoff(
            attempt,
            effective_max_retries=effective_max_retries,
            effective_initial_backoff=effective_initial_backoff,
            effective_max_backoff=effective_max_backoff,
            effective_max_total_backoff=effective_max_total_backoff,
            budget=budget,
        ):
            continue

        assert last_error is not None
        raise last_error

    assert last_error is not None
    raise last_error


def post_gas_json(
    url: str,
    payload: dict[str, Any],
    *,
    expected_statuses: tuple[str, ...] = ("success",),
    timeout: float = DEFAULT_TIMEOUT_SECONDS,
    headers: dict[str, str] | None = None,
    max_retries: int = DEFAULT_MAX_RETRIES,
    initial_backoff_seconds: float = DEFAULT_INITIAL_BACKOFF_SECONDS,
    max_backoff_seconds: float = DEFAULT_MAX_BACKOFF_SECONDS,
    max_total_backoff_seconds: float = DEFAULT_MAX_TOTAL_BACKOFF_SECONDS,
    backoff_budget: dict[str, float] | None = None,
    context_label: str = "GAS webhook",
) -> dict[str, Any]:
    """POSTs JSON to a Google Apps Script Web App with strict validation and bounded retries.

    Rejects non-JSON / HTML responses (even on HTTP 200), validates that the JSON
    object's ``status`` field matches ``expected_statuses``, and retries transient
    network errors, HTTP 429/5xx, invalid JSON/HTML responses, and retryable GAS
    error envelopes (such as ``lock_timeout``) with bounded exponential backoff.
    """
    secrets = _extract_payload_secrets(payload)
    req_headers = {"Content-Type": "application/json"}
    if headers:
        req_headers.update(headers)
    encoded_body = json.dumps(payload).encode("utf-8")

    effective_max_retries = max(0, int(max_retries))
    effective_initial_backoff = max(0.0, float(initial_backoff_seconds))
    effective_max_backoff = max(0.0, float(max_backoff_seconds))
    effective_max_total_backoff = max(0.0, float(max_total_backoff_seconds))
    budget = backoff_budget if backoff_budget is not None else {"spent": 0.0}
    budget.setdefault("spent", 0.0)

    last_error: GasHttpError | None = None

    for attempt in range(effective_max_retries + 1):
        attempt_num = attempt + 1
        retryable = False
        try:
            req = urllib.request.Request(
                url,
                data=encoded_body,
                headers=req_headers,
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                http_status, raw_text = _read_response_status_and_text(resp)
        except urllib.error.HTTPError as exc:
            http_status = getattr(exc, "code", None)
            retryable = isinstance(http_status, int) and _is_retryable_http_status(http_status)
            err_msg = redact_secrets(f"{context_label} HTTP {http_status}: {exc.reason}", secrets)
            last_error = GasHttpError(
                err_msg,
                code=f"http_{http_status}" if http_status is not None else "http_error",
                retryable=retryable,
                status_code=http_status,
                attempts=attempt_num,
            )
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            retryable = True
            err_msg = redact_secrets(f"{context_label} network error: {exc}", secrets)
            last_error = GasHttpError(
                err_msg,
                code="network_error",
                retryable=True,
                attempts=attempt_num,
            )
        else:
            effective_status = http_status if http_status is not None else 200
            if effective_status != 200:
                retryable = _is_retryable_http_status(effective_status)
                preview = redact_secrets(_snippet(raw_text), secrets)
                last_error = GasHttpError(
                    f"{context_label} returned HTTP {effective_status}: {preview}",
                    code=f"http_{effective_status}",
                    retryable=retryable,
                    status_code=effective_status,
                    attempts=attempt_num,
                )
            else:
                try:
                    parsed = json.loads(raw_text)
                except (json.JSONDecodeError, ValueError) as exc:
                    stripped = raw_text.lstrip()
                    is_html = stripped.startswith("<")
                    err_code = "html_response" if is_html else "invalid_json"
                    preview = redact_secrets(_snippet(raw_text), secrets)
                    err_msg = (
                        f"{context_label} returned non-JSON HTML response "
                        f"(HTTP {effective_status}): {preview}"
                        if is_html
                        else f"{context_label} returned invalid JSON (HTTP {effective_status}): {exc}"
                    )
                    retryable = True
                    last_error = GasHttpError(
                        redact_secrets(err_msg, secrets),
                        code=err_code,
                        retryable=True,
                        status_code=effective_status,
                        attempts=attempt_num,
                    )
                else:
                    if not isinstance(parsed, dict):
                        retryable = True
                        last_error = GasHttpError(
                            f"{context_label} returned unexpected JSON type: {type(parsed).__name__}",
                            code="invalid_json",
                            retryable=True,
                            status_code=effective_status,
                            attempts=attempt_num,
                        )
                    else:
                        resp_status = str(parsed.get("status") or "").strip()
                        if resp_status in expected_statuses:
                            return parsed

                        retryable = is_retryable_gas_payload(parsed)
                        resp_code = str(
                            parsed.get("code") or parsed.get("reason") or resp_status or "error"
                        ).strip()
                        resp_msg = str(
                            parsed.get("message")
                            or parsed.get("error")
                            or f"unexpected status '{resp_status}'"
                        ).strip()
                        last_error = GasHttpError(
                            redact_secrets(
                                f"{context_label} returned error ({resp_code}): {resp_msg}",
                                secrets,
                            ),
                            code=resp_code,
                            retryable=retryable,
                            status_code=effective_status,
                            response_data=parsed,
                            attempts=attempt_num,
                        )

        if retryable and _consume_retry_backoff(
            attempt,
            effective_max_retries=effective_max_retries,
            effective_initial_backoff=effective_initial_backoff,
            effective_max_backoff=effective_max_backoff,
            effective_max_total_backoff=effective_max_total_backoff,
            budget=budget,
        ):
            continue

        assert last_error is not None
        raise last_error

    assert last_error is not None
    raise last_error
