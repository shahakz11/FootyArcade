"""
scripts/llm_verify_utils.py

Shared LLM (Google Gemini REST), JSON extraction, player catalog loading,
and Anyone But CSV update utilities used by verify_anyone_but_llm.py,
verify_this_and_that_llm.py, and verify_daily_puzzles.py.
"""

import argparse
import csv
import glob
import json
import logging
import os
import re
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from collections import Counter
from contextlib import nullcontext
from datetime import UTC, datetime

logger = logging.getLogger(__name__)

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

try:
    from scripts.alias_utils import normalize_text, normalize_verifier_text
except ImportError:
    from alias_utils import normalize_text, normalize_verifier_text

try:
    from scripts.player_catalog_cache import (
        load_cached_derived_stat_view,
        load_raw_all_players,
    )
except ImportError:
    from player_catalog_cache import (
        load_cached_derived_stat_view,
        load_raw_all_players,
    )

DEFAULT_GEMINI_MODELS = (
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-3-flash-preview",
    "gemini-3.8-flash",
    "gemini-3.6-flash",
    "gemini-helium",
    "gemini-4-hydrogen",
)
GEMINI_AUDIT_MODELS_ENV_VAR = "GEMINI_AUDIT_MODELS"
GEMINI_MIN_INTERVAL_ENV_VAR = "GEMINI_MIN_INTERVAL_SEC"
GEMINI_API_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models"
DEFAULT_PROVIDER_MIN_INTERVAL_SEC = 6.5
_MAX_HTTP_ERROR_DETAIL_LEN = 800
_GEMINI_THINKING_LEVEL_RE = re.compile(
    r"^gemini-(?:helium|4(?:\.|-[a-z])|3(?:\.|-[a-z]))",
    re.IGNORECASE,
)
_DAILY_QUOTA_ERROR_RE = re.compile(
    r"(?:per[\s_-]*day|\bdaily\b|\brpd\b|requests_per_day|day_per_project|day_per_model|quota[\s\S]*?\blimit\s*:\s*0(?![\d.])|\blimit\s*:\s*0(?![\d.]))",
    re.IGNORECASE,
)
_RPM_QUOTA_ERROR_RE = re.compile(
    r"(?:per[\s_-]*minute|\brpm\b|requests_per_minute|minute_per_project|minute_per_model)",
    re.IGNORECASE,
)
_PLAN_BILLING_QUOTA_RE = re.compile(
    r"plan\s+and\s+billing\s+details",
    re.IGNORECASE,
)
_RETRY_IN_SECONDS_RE = re.compile(
    r"(?:please\s+retry\s+in|retryDelay[\"']?\s*:\s*[\"']?)\s*(\d+(?:\.\d+)?)s",
    re.IGNORECASE,
)


def get_gemini_models(env_var=GEMINI_AUDIT_MODELS_ENV_VAR, default_models=None):
    """Returns ordered Gemini model IDs from env_var (comma-separated) or default_models."""
    fallback = tuple(default_models) if default_models is not None else DEFAULT_GEMINI_MODELS
    raw = os.environ.get(env_var, "") if env_var else ""
    if not raw or not isinstance(raw, str):
        return fallback
    parsed = []
    seen = set()
    for token in raw.split(","):
        model_name = token.strip()
        if model_name and model_name not in seen:
            seen.add(model_name)
            parsed.append(model_name)
    return tuple(parsed) if parsed else fallback


def get_provider_min_interval_sec(
    env_var=GEMINI_MIN_INTERVAL_ENV_VAR, default=DEFAULT_PROVIDER_MIN_INTERVAL_SEC
):
    """Returns minimum spacing (seconds) between requests from env_var or default."""
    raw = os.environ.get(env_var, "") if env_var else ""
    if isinstance(raw, str) and raw.strip():
        try:
            return max(0.0, float(raw.strip()))
        except ValueError:
            pass
    return max(0.0, float(default))


def supports_gemini_thinking_level(model_name):
    """Returns True for Gemini 3.x, 4.x, and Helium models supporting thinkingConfig.thinkingLevel."""
    return bool(_GEMINI_THINKING_LEVEL_RE.match(str(model_name or "").strip()))


class ProviderRateLimiter:
    """Thread-safe per-provider minimum-spacing rate limiter with 429 backoff support."""

    def __init__(self, min_interval_sec=None):
        resolved = (
            get_provider_min_interval_sec() if min_interval_sec is None else float(min_interval_sec)
        )
        self.min_interval_sec = max(0.0, resolved)
        self._lock = threading.Lock()
        self._next_allowed = {}

    def acquire(self, provider):
        if not provider:
            return
        with self._lock:
            now = time.monotonic()
            scheduled = max(now, self._next_allowed.get(provider, 0.0))
            if self.min_interval_sec > 0.0:
                self._next_allowed[provider] = scheduled + self.min_interval_sec
            wait_sec = scheduled - now
        if wait_sec > 0.0:
            time.sleep(wait_sec)

    def backoff(self, provider, delay_sec):
        if not provider or delay_sec <= 0.0:
            return
        with self._lock:
            now = time.monotonic()
            target = now + float(delay_sec)
            if target > self._next_allowed.get(provider, 0.0):
                self._next_allowed[provider] = target

    def release(self, provider):
        """Clears pending minimum-spacing delay for provider after a non-retryable or daily-quota error."""
        if not provider:
            return
        with self._lock:
            self._next_allowed.pop(provider, None)

    def reset(self):
        with self._lock:
            self._next_allowed.clear()


NON_RETRYABLE_HTTP_CODES = frozenset({400, 401, 402, 403, 404})
PROVIDER_OUTAGE_HTTP_CODES = frozenset({401, 402})


class ModelHealthTracker:
    """Thread-safe per-run tracker that skips models or providers returning non-retryable or exhausted HTTP errors."""

    def __init__(self, max_consecutive_429=2):
        self._lock = threading.Lock()
        self._unhealthy = {}
        self._unhealthy_providers = {}
        self._consecutive_429 = {}
        self._healthy_models = set()
        self.max_consecutive_429 = max(1, int(max_consecutive_429))

    def is_provider_unhealthy(self, provider):
        with self._lock:
            return provider in self._unhealthy_providers

    def mark_provider_unhealthy(self, provider, status_code, reason=""):
        with self._lock:
            self._unhealthy_providers[provider] = {
                "code": status_code,
                "reason": reason,
            }

    def mark_provider_unhealthy_if_all_models_unhealthy(
        self, provider, models, status_code=429, reason=""
    ):
        """Marks provider unhealthy once all configured models are unhealthy and no healthy model remains."""
        normalized = [m for m in (models or ()) if m]
        if not normalized:
            return False
        with self._lock:
            if provider in self._unhealthy_providers:
                return True
            if any(p == provider for p, _ in self._healthy_models):
                return False
            if not all((provider, m) in self._unhealthy for m in normalized):
                return False
            self._unhealthy_providers[provider] = {
                "code": status_code,
                "reason": reason
                or f"All {len(normalized)} configured {provider} models marked unhealthy",
            }
            return True

    def get_provider_unhealthy(self, provider):
        with self._lock:
            info = self._unhealthy_providers.get(provider)
            return dict(info) if info is not None else None

    def is_unhealthy(self, provider, model):
        with self._lock:
            return provider in self._unhealthy_providers or (provider, model) in self._unhealthy

    def mark_unhealthy(self, provider, model, status_code, reason=""):
        with self._lock:
            self._healthy_models.discard((provider, model))
            self._unhealthy[(provider, model)] = {
                "code": status_code,
                "reason": reason,
            }

    def record_429(self, provider, model, reason="", threshold=None):
        """Record a transient HTTP 429; mark unhealthy once repeated 429s reach threshold."""
        limit = max(1, int(threshold)) if threshold is not None else self.max_consecutive_429
        key = (provider, model)
        with self._lock:
            count = self._consecutive_429.get(key, 0) + 1
            self._consecutive_429[key] = count
            if count >= limit:
                self._healthy_models.discard(key)
                self._unhealthy[key] = {
                    "code": 429,
                    "reason": reason or f"Repeated HTTP 429 ({count} consecutive)",
                }
                return True
            return False

    def record_success(self, provider, model):
        """Clear any consecutive HTTP 429 streak after a successful response."""
        with self._lock:
            self._consecutive_429.pop((provider, model), None)
            self._healthy_models.add((provider, model))

    def get_unhealthy(self):
        with self._lock:
            return dict(self._unhealthy)

    def reset(self):
        with self._lock:
            self._unhealthy.clear()
            self._unhealthy_providers.clear()
            self._consecutive_429.clear()
            self._healthy_models.clear()


def _read_http_error_body(http_error):
    """Safely reads and decodes a urllib.error.HTTPError body without raising."""
    if http_error is None:
        return ""
    try:
        raw = http_error.read()
    except Exception:
        return ""
    if not raw:
        return ""
    if isinstance(raw, bytes):
        return raw.decode("utf-8", errors="replace")
    return str(raw)


def _extract_quota_violations(payload):
    """Extracts QuotaFailure violation dicts from a parsed Google API error JSON payload."""
    if not isinstance(payload, dict):
        return []
    err = payload.get("error")
    if not isinstance(err, dict):
        return []
    details = err.get("details")
    if not isinstance(details, list):
        return []
    violations = []
    for entry in details:
        if not isinstance(entry, dict):
            continue
        entry_violations = entry.get("violations")
        if not isinstance(entry_violations, list):
            continue
        for violation in entry_violations:
            if isinstance(violation, dict):
                violations.append(violation)
    return violations


def _is_zero_quota_value(value):
    """Returns True when a structured QuotaFailure quotaValue represents zero."""
    if isinstance(value, bool):
        return False
    if isinstance(value, (int, float)):
        return value == 0
    if isinstance(value, str):
        return value.strip() == "0"
    return False


def _extract_http_error_detail(http_error, body_text=""):
    """Extracts a diagnostic message from an HTTPError and its optional body, preserving quota metrics."""
    if body_text:
        try:
            payload = json.loads(body_text)
            if isinstance(payload, dict):
                err = payload.get("error")
                if isinstance(err, dict):
                    parts = []
                    status = err.get("status")
                    message = err.get("message")
                    if status:
                        parts.append(str(status))
                    if message:
                        parts.append(" ".join(str(message).split())[:_MAX_HTTP_ERROR_DETAIL_LEN])

                    violation_summaries = []
                    seen_violations = set()
                    for violation in _extract_quota_violations(payload):
                        fields = []
                        for field_name in ("quotaMetric", "quotaId", "quotaValue"):
                            val = violation.get(field_name)
                            if val is not None and str(val).strip() != "":
                                fields.append(f"{field_name}={val}")
                        if fields:
                            summary = ", ".join(fields)
                            if summary not in seen_violations:
                                seen_violations.add(summary)
                                violation_summaries.append(summary)

                    base = ": ".join(parts)
                    if violation_summaries:
                        quota_text = f"quotaViolations=[{'; '.join(violation_summaries)}]"
                        return f"{base} | {quota_text}" if base else quota_text
                    if base:
                        return base
        except Exception:
            pass
        snippet = " ".join(body_text.split())[:_MAX_HTTP_ERROR_DETAIL_LEN]
        if snippet:
            return snippet
    reason = getattr(http_error, "reason", None)
    if reason:
        return str(reason)
    return str(http_error)


def is_rpm_rate_limit(http_error, body_text=""):
    """Returns True when an HTTP 429 response indicates a transient per-minute (RPM) rate limit."""
    if getattr(http_error, "code", None) != 429:
        return False
    combined_parts = [body_text or "", getattr(http_error, "reason", "") or ""]
    if body_text:
        try:
            payload = json.loads(body_text)
            if isinstance(payload, dict):
                for violation in _extract_quota_violations(payload):
                    if _is_zero_quota_value(violation.get("quotaValue")):
                        return False
                    for field_name in ("quotaId", "quotaMetric"):
                        field_val = violation.get(field_name)
                        if isinstance(field_val, str) and _DAILY_QUOTA_ERROR_RE.search(field_val):
                            return False
                        if isinstance(field_val, str) and _RPM_QUOTA_ERROR_RE.search(field_val):
                            return True
                err = payload.get("error")
                if isinstance(err, dict):
                    msg = err.get("message")
                    if isinstance(msg, str):
                        if _DAILY_QUOTA_ERROR_RE.search(msg):
                            return False
                        if _RPM_QUOTA_ERROR_RE.search(msg):
                            return True
        except Exception:
            pass
    combined = " ".join(combined_parts)
    if _DAILY_QUOTA_ERROR_RE.search(combined):
        return False
    return bool(_RPM_QUOTA_ERROR_RE.search(combined))


def extract_retry_delay_sec(body_text="", max_delay=60.0):
    """Extracts a retry delay in seconds from a Gemini HTTP 429 error body, or None."""
    if not body_text or not isinstance(body_text, str):
        return None
    match = _RETRY_IN_SECONDS_RE.search(body_text)
    if not match:
        return None
    try:
        parsed = float(match.group(1))
        return max(0.0, min(parsed, max_delay))
    except ValueError:
        return None


def is_daily_quota_exhausted(http_error, body_text=""):
    """Returns True when an HTTP 429 response indicates daily (RPD), zero-limit, or plan-excluded quota exhaustion."""
    if getattr(http_error, "code", None) != 429:
        return False
    if body_text:
        try:
            payload = json.loads(body_text)
            if isinstance(payload, dict):
                for violation in _extract_quota_violations(payload):
                    if _is_zero_quota_value(violation.get("quotaValue")):
                        return True
                    for field_name in ("quotaId", "quotaMetric"):
                        field_val = violation.get(field_name)
                        if isinstance(field_val, str) and _DAILY_QUOTA_ERROR_RE.search(field_val):
                            return True
                err = payload.get("error")
                if isinstance(err, dict):
                    msg = err.get("message")
                    if isinstance(msg, str) and _DAILY_QUOTA_ERROR_RE.search(msg):
                        return True
        except Exception:
            pass
    combined = f"{body_text or ''} {getattr(http_error, 'reason', '') or ''}"
    if _DAILY_QUOTA_ERROR_RE.search(combined):
        return True
    if not is_rpm_rate_limit(http_error, body_text) and _PLAN_BILLING_QUOTA_RE.search(combined):
        return True
    return False


def get_gemini_api_key(config_paths=None):
    """Checks os.environ['GEMINI_API_KEY'] and then searches config.json paths."""
    key = os.environ.get("GEMINI_API_KEY", "")
    if key:
        return key
    paths = (
        config_paths
        if config_paths is not None
        else ["config.json", os.path.join(PROJECT_ROOT, "config.json")]
    )
    for cp in paths:
        if cp and os.path.exists(cp):
            try:
                with open(cp, encoding="utf-8") as f:
                    cfg = json.load(f)
                if isinstance(cfg, dict):
                    key = cfg.get("GEMINI_API_KEY") or cfg.get("gemini_api_key", "")
                    if key:
                        return key
            except Exception:
                pass
    return ""


def parse_json_response(text, allow_list=True):
    """Parses clean JSON, markdown-fenced JSON, embedded {...}, or optional [...] arrays."""
    if not text or not isinstance(text, str):
        return None
    text = text.strip()
    try:
        return json.loads(text)
    except Exception:
        pass

    if "```" in text:
        m = re.search(r"```(?:json)?\s*([\s\S]*?)\s*```", text, flags=re.IGNORECASE)
        if m:
            clean = m.group(1).strip()
            try:
                return json.loads(clean)
            except Exception:
                text = clean

    for open_ch, close_ch in (("{", "}"), ("[", "]")) if allow_list else (("{", "}"),):
        s, e = text.find(open_ch), text.rfind(close_ch)
        if s != -1 and e > s:
            try:
                return json.loads(text[s : e + 1])
            except Exception:
                pass
    return None


def call_gemini(
    system_prompt,
    user_prompt,
    use_search=True,
    api_key=None,
    models=None,
    max_attempts=1,
    retry_429_sleep=1.5,
    timeout=25,
    wrap_list_key=None,
    missing_key_status="error",
    missing_key_reason="GEMINI_API_KEY not configured",
    exhausted_reason="All Gemini models exhausted",
    model_used_suffix="",
    health_tracker=None,
    rate_limiter=None,
    concurrency_semaphore=None,
    non_retryable_codes=None,
    retry_after_fn=None,
    sleep_fn=None,
):
    """Queries Google Gemini generateContent REST API with configurable retries and grounding."""
    api_key = api_key or get_gemini_api_key()
    if not api_key:
        return {"status": missing_key_status, "reason": missing_key_reason}

    if models is None:
        model_steps = [(m, use_search) for m in get_gemini_models()]
    else:
        model_steps = [
            (entry[0], bool(entry[1]))
            if isinstance(entry, tuple) and len(entry) >= 2
            else (entry.get("model", ""), bool(entry.get("use_search", use_search)))
            if isinstance(entry, dict)
            else (entry, use_search)
            for entry in models
            if isinstance(entry, (tuple, dict, str))
        ]

    sleeper = sleep_fn if sleep_fn is not None else time.sleep
    sem_ctx = concurrency_semaphore if concurrency_semaphore is not None else nullcontext()
    attempts_per_model = max(1, int(max_attempts))
    allow_list = wrap_list_key is not None
    json_only_suffix = (
        "\nReturn ONLY raw valid JSON matching the requested schema. "
        "Do NOT include any prose, apology, or markdown outside the JSON object."
    )

    last_error = None
    last_http_status = None
    skipped_unhealthy_models = []

    if (
        health_tracker is not None
        and hasattr(health_tracker, "is_provider_unhealthy")
        and health_tracker.is_provider_unhealthy("gemini")
    ):
        provider_info = (
            health_tracker.get_provider_unhealthy("gemini")
            if hasattr(health_tracker, "get_provider_unhealthy")
            else None
        )
        provider_reason = (
            provider_info.get("reason")
            if isinstance(provider_info, dict) and provider_info.get("reason")
            else "Gemini provider marked unhealthy"
        )
        return {
            "status": "error",
            "reason": f"{exhausted_reason} (provider unhealthy: {provider_reason})",
        }

    provider_outage = False
    for model, search_enabled in model_steps:
        if not model:
            continue
        if health_tracker is not None and health_tracker.is_unhealthy("gemini", model):
            skipped_unhealthy_models.append(model)
            continue

        url = f"{GEMINI_API_BASE_URL}/{model}:generateContent"
        generation_config = {"temperature": 0.0}
        if supports_gemini_thinking_level(model):
            generation_config["thinkingConfig"] = {"thinkingLevel": "LOW"}
        step_sys_text = (
            f"{system_prompt}{json_only_suffix}" if search_enabled else str(system_prompt)
        )
        body = {
            "systemInstruction": {"parts": [{"text": step_sys_text}]},
            "contents": [{"role": "user", "parts": [{"text": str(user_prompt)}]}],
            "generationConfig": generation_config,
        }
        if search_enabled:
            body["tools"] = [{"googleSearch": {}}]
        else:
            body["generationConfig"]["responseMimeType"] = "application/json"
        req_data = json.dumps(body).encode("utf-8")

        for attempt in range(attempts_per_model):
            if health_tracker is not None and health_tracker.is_unhealthy("gemini", model):
                if model not in skipped_unhealthy_models:
                    skipped_unhealthy_models.append(model)
                break
            req = urllib.request.Request(
                url,
                data=req_data,
                headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
            )
            try:
                if rate_limiter is not None:
                    rate_limiter.acquire("gemini")
                if (
                    health_tracker is not None
                    and hasattr(health_tracker, "is_provider_unhealthy")
                    and health_tracker.is_provider_unhealthy("gemini")
                ):
                    provider_info = (
                        health_tracker.get_provider_unhealthy("gemini")
                        if hasattr(health_tracker, "get_provider_unhealthy")
                        else None
                    )
                    if (
                        not last_error
                        and isinstance(provider_info, dict)
                        and provider_info.get("reason")
                    ):
                        last_error = f"provider unhealthy: {provider_info['reason']}"
                    provider_outage = True
                    break
                if health_tracker is not None and health_tracker.is_unhealthy("gemini", model):
                    if model not in skipped_unhealthy_models:
                        skipped_unhealthy_models.append(model)
                    break
                with sem_ctx:
                    with urllib.request.urlopen(req, timeout=timeout) as resp:
                        if resp.status != 200:
                            last_error = f"{model}: unexpected HTTP {resp.status}"
                            logger.warning("Gemini request failed: %s", last_error)
                            break
                        data = json.loads(resp.read().decode("utf-8"))
                        candidates = (
                            (data.get("candidates") or []) if isinstance(data, dict) else []
                        )
                        if not candidates:
                            prompt_feedback = (
                                data.get("promptFeedback") if isinstance(data, dict) else None
                            )
                            if prompt_feedback:
                                last_error = (
                                    f"{model}: empty candidates "
                                    f"(promptFeedback={json.dumps(prompt_feedback, sort_keys=True)})"
                                )
                            else:
                                last_error = f"{model}: empty candidates"
                            logger.warning("Gemini returned no candidates: %s", last_error)
                            break

                        first_candidate = candidates[0] if isinstance(candidates[0], dict) else {}
                        finish_reason = first_candidate.get("finishReason")
                        content = first_candidate.get("content")
                        parts = content.get("parts") if isinstance(content, dict) else None
                        parts = parts if isinstance(parts, list) else []
                        txt = "".join(
                            p.get("text", "")
                            for p in parts
                            if isinstance(p, dict)
                            and p.get("thought") is not True
                            and isinstance(p.get("text"), str)
                        )
                        parsed = parse_json_response(txt, allow_list=allow_list)
                        model_label = f"{model}{model_used_suffix}"
                        if isinstance(parsed, dict) and (parsed or allow_list):
                            if health_tracker is not None and hasattr(
                                health_tracker, "record_success"
                            ):
                                health_tracker.record_success("gemini", model)
                            parsed["model_used"] = model_label
                            return parsed
                        if allow_list and isinstance(parsed, list):
                            if health_tracker is not None and hasattr(
                                health_tracker, "record_success"
                            ):
                                health_tracker.record_success("gemini", model)
                            return {wrap_list_key: parsed, "model_used": model_label}

                        diag_parts = []
                        if finish_reason:
                            diag_parts.append(f"finishReason={finish_reason}")
                        prompt_feedback = (
                            data.get("promptFeedback") if isinstance(data, dict) else None
                        )
                        if prompt_feedback:
                            diag_parts.append(
                                f"promptFeedback={json.dumps(prompt_feedback, sort_keys=True)}"
                            )
                        suffix = f" ({', '.join(diag_parts)})" if diag_parts else ""
                        last_error = f"{model}: empty or unparseable JSON response{suffix}"
                        logger.warning("Gemini response unusable: %s", last_error)
                        break
            except urllib.error.HTTPError as e:
                error_body = _read_http_error_body(e)
                detail = _extract_http_error_detail(e, error_body)
                last_http_status = e.code
                last_error = f"{model}: HTTP {e.code} {detail}"
                logger.warning("Gemini HTTP error: %s", last_error)
                if e.code == 429:
                    if is_daily_quota_exhausted(e, error_body):
                        if rate_limiter is not None and hasattr(rate_limiter, "release"):
                            rate_limiter.release("gemini")
                        if health_tracker is not None:
                            health_tracker.mark_unhealthy("gemini", model, e.code, last_error)
                        break
                    if is_rpm_rate_limit(e, error_body):
                        header_delay = (
                            retry_after_fn(e, default_delay=0.0) if retry_after_fn else 0.0
                        )
                        body_delay = extract_retry_delay_sec(error_body)
                        candidates = [
                            d for d in (header_delay, body_delay) if d is not None and d > 0.0
                        ]
                        delay = max(candidates) if candidates else retry_429_sleep
                        if rate_limiter is not None:
                            rate_limiter.backoff("gemini", delay)
                        if attempts_per_model > 1 and attempt < attempts_per_model - 1:
                            if delay > 0.0:
                                sleeper(delay)
                            continue
                        if attempts_per_model <= 1 and delay > 0.0:
                            sleeper(delay)
                        break
                    tripped_429 = False
                    if health_tracker is not None:
                        if hasattr(health_tracker, "record_429"):
                            tripped_429 = bool(
                                health_tracker.record_429("gemini", model, reason=last_error)
                            )
                        elif attempts_per_model > 1 and attempt >= attempts_per_model - 1:
                            health_tracker.mark_unhealthy("gemini", model, e.code, last_error)
                            tripped_429 = True
                    if tripped_429:
                        break
                    if attempts_per_model > 1:
                        if attempt < attempts_per_model - 1:
                            delay = (
                                retry_after_fn(e, default_delay=retry_429_sleep)
                                if retry_after_fn
                                else retry_429_sleep
                            )
                            if rate_limiter is not None:
                                rate_limiter.backoff("gemini", delay)
                            if delay > 0.0:
                                sleeper(delay)
                            continue
                    else:
                        if retry_429_sleep > 0.0:
                            sleeper(retry_429_sleep)
                        break
                if e.code in PROVIDER_OUTAGE_HTTP_CODES:
                    if health_tracker is not None:
                        if hasattr(health_tracker, "mark_provider_unhealthy"):
                            health_tracker.mark_provider_unhealthy("gemini", e.code, last_error)
                        health_tracker.mark_unhealthy("gemini", model, e.code, last_error)
                    provider_outage = True
                    break
                is_non_retryable_404 = e.code == 404 and (
                    non_retryable_codes is None or e.code in non_retryable_codes
                )
                if (
                    is_non_retryable_404
                    and rate_limiter is not None
                    and hasattr(rate_limiter, "release")
                ):
                    rate_limiter.release("gemini")
                if health_tracker is not None and (
                    is_non_retryable_404
                    or (non_retryable_codes is not None and e.code in non_retryable_codes)
                ):
                    health_tracker.mark_unhealthy("gemini", model, e.code, last_error)
                break
            except Exception as exc:
                last_error = f"{model}: {type(exc).__name__}: {exc}"
                logger.warning("Gemini call error: %s", last_error)
                break

        if provider_outage:
            break

    configured_models = [m for m, _ in model_steps if m]
    if (
        not provider_outage
        and health_tracker is not None
        and configured_models
        and hasattr(health_tracker, "mark_provider_unhealthy_if_all_models_unhealthy")
    ):
        health_tracker.mark_provider_unhealthy_if_all_models_unhealthy(
            "gemini",
            configured_models,
            status_code=last_http_status or 429,
            reason=last_error or "All configured Gemini models marked unhealthy",
        )

    if not last_error and skipped_unhealthy_models:
        last_error = f"skipped unhealthy models: {', '.join(skipped_unhealthy_models)}"
    reason = f"{exhausted_reason} ({last_error})" if last_error else exhausted_reason
    return {"status": "error", "reason": reason}


def normalize_name(s):
    """Normalizes a string for accent-insensitive and case-insensitive comparison."""
    if not s or not isinstance(s, str):
        return ""
    return normalize_text(
        s,
        strip_invisible=False,
        latin_map=None,
        unicode_form="NFKD",
        ascii_only=False,
        lowercase=True,
        punctuation_mode="preserve",
        collapse_whitespace=False,
    )


_normalize_pool_key = normalize_verifier_text


def _ensure_csv_field_size_limit():
    """Raise CSV field size limit so large pool CSVs (e.g. player_chain) never fail to parse."""
    try:
        csv.field_size_limit(sys.maxsize)
    except OverflowError:
        csv.field_size_limit(2**31 - 1)


def _player_record_rank(item, is_canonical_name=False):
    """Ranks candidate catalog records on homonym collisions (prefers canonical Name, valid player_id, higher MarketValue)."""
    if not isinstance(item, dict):
        return (1 if is_canonical_name else 0, 0, -1.0)
    has_pid = 1 if item.get("player_id") not in (None, "") else 0
    raw_mv = item.get("MarketValue") or item.get("market_value") or 0
    try:
        mv_val = float(raw_mv)
    except (TypeError, ValueError):
        mv_val = 0.0
    return (1 if is_canonical_name else 0, has_pid, mv_val)


def build_player_catalog_lookup(catalog=None, include_aliases=True):
    """
    Normalizes a player catalog (None -> all_players.json, dict, or iterable of dicts/strings)
    into a lookup mapping normalize_verifier_text(name/alias) -> player record.
    """
    if catalog is None:
        return load_all_players_catalog(include_aliases=include_aliases, fallback_js=False)
    raw_catalog = catalog

    lookup = {}
    ranks = {}

    def _register(raw_key, record, is_canonical_name=False):
        norm_key = normalize_verifier_text(raw_key)
        if not norm_key:
            return
        new_rank = _player_record_rank(record, is_canonical_name=is_canonical_name)
        prev_rank = ranks.get(norm_key)
        if prev_rank is None or new_rank > prev_rank:
            lookup[norm_key] = record
            ranks[norm_key] = new_rank

    if isinstance(raw_catalog, dict):
        for k, v in raw_catalog.items():
            if isinstance(v, dict):
                name = (v.get("Name") or "").strip()
                if name:
                    _register(name, v, is_canonical_name=True)
                if include_aliases:
                    for alias in v.get("Aliases") or v.get("aliases") or []:
                        if isinstance(alias, str) and alias.strip():
                            _register(alias, v, is_canonical_name=False)
                if isinstance(k, str) and k.strip():
                    _register(
                        k,
                        v,
                        is_canonical_name=(
                            normalize_verifier_text(k) == normalize_verifier_text(name)
                        ),
                    )
            elif isinstance(v, str) and v.strip():
                _register(k, v, is_canonical_name=False)
                _register(v, v, is_canonical_name=True)
    elif isinstance(raw_catalog, (list, set, tuple)):
        for item in raw_catalog:
            if isinstance(item, dict):
                name = (item.get("Name") or "").strip()
                if name:
                    _register(name, item, is_canonical_name=True)
                if include_aliases:
                    for alias in item.get("Aliases") or item.get("aliases") or []:
                        if isinstance(alias, str) and alias.strip():
                            _register(alias, item, is_canonical_name=False)
            elif isinstance(item, str) and item.strip():
                _register(item, item, is_canonical_name=True)

    return lookup


def expand_player_aliases(names, catalog_lookup):
    """
    Returns a set of normalized keys for all given names plus their canonical Name
    and Aliases from catalog_lookup.
    """
    expanded = set()
    if not names:
        return expanded
    lookup = catalog_lookup if isinstance(catalog_lookup, dict) else {}
    for raw_name in names:
        if not raw_name or not isinstance(raw_name, str):
            continue
        norm = normalize_verifier_text(raw_name)
        if not norm:
            continue
        expanded.add(norm)
        rec = lookup.get(norm)
        if isinstance(rec, dict):
            if rec.get("Name"):
                cn = normalize_verifier_text(rec["Name"])
                if cn:
                    expanded.add(cn)
            for alias in rec.get("Aliases") or rec.get("aliases") or []:
                if isinstance(alias, str) and alias.strip():
                    an = normalize_verifier_text(alias)
                    if an:
                        expanded.add(an)
        elif isinstance(rec, str):
            rn = normalize_verifier_text(rec)
            if rn:
                expanded.add(rn)
    return expanded


def load_all_players_catalog(catalog_path=None, include_aliases=True, fallback_js=True):
    """Loads all_players.json (with optional games/footy-players.js fallback) into a normalized dict."""
    if catalog_path:
        search_paths = [catalog_path]
    else:
        search_paths = ["all_players.json", os.path.join(PROJECT_ROOT, "all_players.json")]
        if fallback_js:
            search_paths.extend(
                ["games/footy-players.js", os.path.join(PROJECT_ROOT, "games/footy-players.js")]
            )

    for path in search_paths:
        if not path or not os.path.exists(path):
            continue
        try:
            if path.endswith(".json"):
                view_name = (
                    "llm_player_catalog_lookup_with_aliases"
                    if include_aliases
                    else "llm_player_catalog_lookup_no_aliases"
                )
                cached_lookup = load_cached_derived_stat_view(
                    view_name,
                    path,
                    lambda abs_p, _inc=include_aliases: build_player_catalog_lookup(
                        load_raw_all_players(abs_p),
                        include_aliases=_inc,
                    ),
                )
                return dict(cached_lookup)
            if path.endswith(".js"):
                with open(path, encoding="utf-8") as f:
                    content = f.read().strip()
                if content.startswith("var ALL_PLAYERS ="):
                    content = content[len("var ALL_PLAYERS =") :].rstrip("; ")
                data = json.loads(content)
                return build_player_catalog_lookup(data, include_aliases=include_aliases)
        except Exception:
            pass
    return {}


def atomic_write_csv(csv_path, fieldnames, rows):
    """Atomically writes CSV rows via a same-directory temporary file and os.replace."""
    abs_path = os.path.abspath(csv_path)
    parent_dir = os.path.dirname(abs_path) or "."
    fd, tmp_path = tempfile.mkstemp(prefix=".tmp_puzzle_", suffix=".csv", dir=parent_dir)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as tmp_f:
            writer = csv.DictWriter(tmp_f, fieldnames=fieldnames)
            writer.writeheader()
            writer.writerows(rows)
            tmp_f.flush()
            os.fsync(tmp_f.fileno())
        os.replace(tmp_path, abs_path)
    except Exception:
        if os.path.exists(tmp_path):
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
        raise


def _resolve_catalog_entry(name, catalog_lookup):
    """Looks up a player name or alias in catalog_lookup using both pool-key and legacy normalize_name."""
    if not name or not isinstance(name, str) or not isinstance(catalog_lookup, dict):
        return None
    rec = catalog_lookup.get(normalize_verifier_text(name))
    if rec is None:
        rec = catalog_lookup.get(normalize_name(name))
    return rec


def update_pool_csv_rows(
    csv_path,
    updates,
    pool_col,
    key_col=None,
    id_col=None,
    count_col=None,
    details_col=None,
    max_pool_size=None,
    catalog=None,
    dry_run=False,
    write_fn=None,
):
    """
    Shared ID-safe pool CSV updater used across Player Chain, Passport FC, Anyone But,
    and This & That. Reads the CSV once, appends deduplicated players (preserving existing
    row player_ids and resolving newly added players via alias-aware catalog lookup),
    synchronizes id_col, count_col, and optional details_col (including player_id),
    and performs a single atomic CSV write.

    `updates` entries are:
    - `(puzzle_num, sub_num, new_players)` when `key_col` is provided
    - `(puzzle_num, new_players)` when `key_col` is None

    Returns `(updated: bool, added_by_key: dict)`.
    """
    if not updates or not os.path.exists(csv_path):
        return False, {}

    updates_by_key = {}
    for item in updates:
        if key_col is not None:
            puzzle_num, sub_num, new_players = item
            if not new_players:
                continue
            key = (int(puzzle_num), int(sub_num))
        else:
            puzzle_num, new_players = item
            if not new_players:
                continue
            key = int(puzzle_num)
        updates_by_key.setdefault(key, []).extend(new_players)

    if not updates_by_key:
        return False, {}

    _ensure_csv_field_size_limit()
    catalog_lookup = build_player_catalog_lookup(catalog)

    rows = []
    fieldnames = None
    updated = False
    added_by_key = {}

    with open(csv_path, encoding="utf-8") as f:
        reader = csv.DictReader(f)
        fieldnames = reader.fieldnames
        for r in reader:
            try:
                if key_col is not None:
                    row_key = (int(r.get("game_day", 0)), int(r.get(key_col, 0)))
                else:
                    row_key = int(r.get("game_day", 0))
            except (TypeError, ValueError):
                row_key = None

            if row_key in updates_by_key:
                try:
                    cur_names = json.loads(r.get(pool_col, "[]") or "[]")
                    if not isinstance(cur_names, list):
                        cur_names = []
                except Exception:
                    cur_names = []

                has_id_col = bool(id_col and fieldnames and id_col in fieldnames)
                if has_id_col:
                    try:
                        cur_ids = json.loads(r.get(id_col, "[]") or "[]")
                        if not isinstance(cur_ids, list):
                            cur_ids = []
                    except Exception:
                        cur_ids = []
                else:
                    cur_ids = []

                has_details_col = bool(details_col and fieldnames and details_col in fieldnames)
                if has_details_col:
                    try:
                        cur_details = json.loads(r.get(details_col, "[]") or "[]")
                        if not isinstance(cur_details, list):
                            cur_details = []
                    except Exception:
                        cur_details = []
                else:
                    cur_details = []

                # Map existing names -> their existing IDs (preserving homonym-specific IDs)
                existing_name_to_id = {}
                for idx, existing_name in enumerate(cur_names):
                    if idx < len(cur_ids) and cur_ids[idx] not in (None, ""):
                        ek = normalize_verifier_text(str(existing_name))
                        if ek:
                            existing_name_to_id.setdefault(ek, cur_ids[idx])

                existing_norms = expand_player_aliases(cur_names, catalog_lookup)
                row_max_pool_size = max_pool_size(r) if callable(max_pool_size) else max_pool_size
                slots = (
                    max(0, int(row_max_pool_size) - len(cur_names))
                    if row_max_pool_size is not None
                    else None
                )

                row_added = []
                new_names = list(cur_names)
                for raw_candidate in updates_by_key[row_key]:
                    if slots is not None and slots <= 0:
                        break
                    if not raw_candidate or not isinstance(raw_candidate, str):
                        continue
                    cand_norm = normalize_verifier_text(raw_candidate)
                    if not cand_norm or cand_norm in existing_norms:
                        continue

                    rec = _resolve_catalog_entry(raw_candidate, catalog_lookup)
                    if isinstance(rec, dict) and rec.get("Name"):
                        display_name = re.sub(r"\s*\(All\)$", "", str(rec["Name"])).strip()
                    elif isinstance(rec, str) and rec.strip():
                        display_name = re.sub(r"\s*\(All\)$", "", rec).strip()
                    else:
                        display_name = raw_candidate.strip()

                    disp_norm = normalize_verifier_text(display_name)
                    if not disp_norm or disp_norm in existing_norms:
                        continue

                    existing_norms.add(cand_norm)
                    existing_norms.add(disp_norm)
                    existing_norms.update(expand_player_aliases([display_name], catalog_lookup))

                    new_names.append(display_name)
                    row_added.append(display_name)
                    if slots is not None:
                        slots -= 1

                    if has_details_col:
                        p_entry = rec if isinstance(rec, dict) else {}
                        detail = {
                            "name": display_name,
                            "nationality": p_entry.get("Nationality", ""),
                            "position": p_entry.get("Position", ""),
                            "market_value": p_entry.get("MarketValue", 0),
                            "detail_a": r.get("statement_a", ""),
                            "detail_b": r.get("statement_b", ""),
                            "detail_a_es": r.get("statement_a_es", ""),
                            "detail_b_es": r.get("statement_b_es", ""),
                        }
                        pid = p_entry.get("player_id")
                        if pid not in (None, ""):
                            detail["player_id"] = pid
                        cur_details.append(detail)

                if row_added:
                    r[pool_col] = json.dumps(new_names, ensure_ascii=False)
                    if count_col and fieldnames and count_col in fieldnames:
                        r[count_col] = str(len(new_names))
                    if has_id_col:
                        synced_ids = []
                        for idx, name in enumerate(new_names):
                            if (
                                idx < len(cur_ids)
                                and idx < len(cur_names)
                                and cur_ids[idx] not in (None, "")
                            ):
                                synced_ids.append(cur_ids[idx])
                                continue
                            nk = normalize_verifier_text(str(name))
                            pid = existing_name_to_id.get(nk)
                            if pid is None:
                                rec = _resolve_catalog_entry(str(name), catalog_lookup)
                                if isinstance(rec, dict):
                                    pid = rec.get("player_id")
                            synced_ids.append(pid)
                        r[id_col] = json.dumps(synced_ids, ensure_ascii=False)
                    if has_details_col:
                        r[details_col] = json.dumps(cur_details, ensure_ascii=False)
                    added_by_key[row_key] = row_added
                    updated = True

            rows.append(r)

    if updated and not dry_run:
        (write_fn or atomic_write_csv)(csv_path, fieldnames, rows)

    return updated, added_by_key


def update_anyone_but_csv_pools(
    updates, csv_path="daily_anyone_but_games.csv", write_fn=None, catalog=None, dry_run=False
):
    """Applies (puzzle_num, table_num, additions) updates to daily_anyone_but_games.csv with synced answer_player_ids."""
    updated, _ = update_pool_csv_rows(
        csv_path=csv_path,
        updates=updates,
        pool_col="answers",
        key_col="table_number",
        id_col="answer_player_ids",
        count_col="answer_count",
        catalog=catalog,
        dry_run=dry_run,
        write_fn=write_fn,
    )
    return updated


def update_anyone_but_csv_pool(
    puzzle_num,
    table_num,
    additions,
    csv_path="daily_anyone_but_games.csv",
    write_fn=None,
    catalog=None,
    dry_run=False,
):
    """Updates a single Anyone But puzzle table in daily_anyone_but_games.csv with synced answer_player_ids."""
    if not additions:
        return False
    return update_anyone_but_csv_pools(
        [(puzzle_num, table_num, additions)],
        csv_path=csv_path,
        write_fn=write_fn,
        catalog=catalog,
        dry_run=dry_run,
    )


THIS_AND_THAT_MIN_ANSWERS = 4
THIS_AND_THAT_MAX_ANSWERS = 9
THIS_AND_THAT_TROPHY_CLUB_MAX_ANSWERS = 11
THIS_AND_THAT_CLUB_NATION_MAX_ANSWERS = 10
THIS_AND_THAT_CLUB_CLUB_MAX_ANSWERS = 11


def max_answers_for_category(category=""):
    """Return the maximum allowed answer pool size for a This & That category."""
    if category == "trophy_club":
        return THIS_AND_THAT_TROPHY_CLUB_MAX_ANSWERS
    if category == "club_nation":
        return THIS_AND_THAT_CLUB_NATION_MAX_ANSWERS
    if category == "club_club":
        return THIS_AND_THAT_CLUB_CLUB_MAX_ANSWERS
    return THIS_AND_THAT_MAX_ANSWERS


def _this_and_that_row_max_pool_size(row):
    return max_answers_for_category((row or {}).get("category", ""))


def update_this_and_that_csv_pools(
    updates,
    csv_path="daily_this_and_that_games.csv",
    catalog=None,
    dry_run=False,
    write_fn=None,
):
    """
    Applies (puzzle_num, new_players) updates to daily_this_and_that_games.csv,
    enforcing category-aware pool caps via max_answers_for_category and synchronizing
    valid_player_ids and answer_details[].player_id.
    Returns (updated: bool, added_by_day: dict).
    """
    return update_pool_csv_rows(
        csv_path=csv_path,
        updates=updates,
        pool_col="answer_names",
        key_col=None,
        id_col="valid_player_ids",
        count_col="total_answers",
        details_col="answer_details",
        max_pool_size=_this_and_that_row_max_pool_size,
        catalog=catalog,
        dry_run=dry_run,
        write_fn=write_fn,
    )


_ANYONE_BUT_PEAK_VALUE_RE = re.compile(
    r"peak(?:\s+market\s+value)?\s*(?:≥|>=|>)\s*€?\s*(\d+(?:\.\d+)?)\s*M\b",
    re.IGNORECASE,
)
_ANYONE_BUT_CAREER_GOALS_RE = re.compile(
    r"(?:(?:≥|>=)\s*(\d+)\s*career\s+goals|\b(\d+)\+\s*career\s+goals|career\s+goals\s*(?:≥|>=)\s*(\d+))",
    re.IGNORECASE,
)


def parse_anyone_but_numeric_cutoffs(criteria_text):
    """
    Extracts numeric cutoffs from an Anyone But table label or criteria description.
    Returns {'min_market_value': int, 'min_career_goals': int}.
    """
    text = str(criteria_text or "")
    min_val = 0
    val_m = _ANYONE_BUT_PEAK_VALUE_RE.search(text)
    if val_m:
        try:
            min_val = int(round(float(val_m.group(1)) * 1_000_000))
        except (TypeError, ValueError):
            min_val = 0

    min_goals = 0
    goals_m = _ANYONE_BUT_CAREER_GOALS_RE.search(text)
    if goals_m:
        raw_g = next((g for g in goals_m.groups() if g is not None), None)
        if raw_g is not None:
            try:
                min_goals = int(raw_g)
            except (TypeError, ValueError):
                min_goals = 0

    return {"min_market_value": min_val, "min_career_goals": min_goals}


def load_career_stats_profiles_lookup(stats_path=None, historical_goals_path=None):
    """
    Loads data/player_career_stats_summary.json and data/historical_career_goals.json
    into {'by_id': {...}, 'by_name': {...}} for fast Anyone But career-goal cutoff enforcement.
    """
    path = stats_path or os.path.join(PROJECT_ROOT, "data", "player_career_stats_summary.json")
    hist_path = (
        historical_goals_path
        if historical_goals_path is not None
        else (
            os.path.join(PROJECT_ROOT, "data", "historical_career_goals.json")
            if stats_path is None
            else None
        )
    )

    def _load_json(file_path):
        if not file_path or not os.path.exists(file_path):
            return None
        try:
            try:
                from scripts.player_catalog_cache import load_json_cached

                return load_json_cached(file_path)
            except ImportError:
                with open(file_path, encoding="utf-8") as f:
                    return json.load(f)
        except Exception:
            return None

    def _profile_goals(prof):
        if not isinstance(prof, dict):
            return 0
        overall_g = int((prof.get("overall") or {}).get("total_goals") or 0)
        club_g = int((prof.get("club") or {}).get("goals") or 0)
        return max(overall_g, club_g)

    by_id = {}
    by_name = {}

    payload = _load_json(path)
    profiles = payload.get("profiles") if isinstance(payload, dict) else None
    if isinstance(profiles, dict):
        for pid_key, prof in profiles.items():
            if not isinstance(prof, dict):
                continue
            pid_str = str(prof.get("player_id", pid_key)).strip()
            if pid_str:
                by_id[pid_str] = prof
            norm_name = _normalize_pool_key(prof.get("name", ""))
            if norm_name:
                prev = by_name.get(norm_name)
                if prev is None or _profile_goals(prof) > _profile_goals(prev):
                    by_name[norm_name] = prof

    hist_payload = _load_json(hist_path)
    hist_players = hist_payload.get("players") if isinstance(hist_payload, dict) else None
    if isinstance(hist_players, dict):
        for pid_key, rec in hist_players.items():
            if not isinstance(rec, dict):
                continue
            pid_str = str(rec.get("player_id", pid_key)).strip()
            hist_goals = rec.get("career_goals")
            if hist_goals is None:
                continue
            try:
                hist_goals_int = int(hist_goals)
            except (TypeError, ValueError):
                continue
            hist_prof = {
                "player_id": rec.get("player_id", pid_key),
                "name": rec.get("name", ""),
                "nationality": rec.get("nationality", ""),
                "overall": {"total_goals": hist_goals_int},
            }
            if pid_str:
                prev_id = by_id.get(pid_str)
                if prev_id is None or hist_goals_int > _profile_goals(prev_id):
                    by_id[pid_str] = hist_prof
            norm_name = _normalize_pool_key(rec.get("name", ""))
            if norm_name:
                prev_name = by_name.get(norm_name)
                if prev_name is None or hist_goals_int > _profile_goals(prev_name):
                    by_name[norm_name] = hist_prof

    return {"by_id": by_id, "by_name": by_name}


def _lookup_career_stats_profile(catalog_entry, canonical_name="", career_stats_lookup=None):
    """Resolves a player's verified career stats profile strictly by player_id (or non-conflicting name)."""
    lookup = (
        career_stats_lookup
        if isinstance(career_stats_lookup, dict)
        else load_career_stats_profiles_lookup()
    )
    by_id = lookup.get("by_id") if isinstance(lookup.get("by_id"), dict) else {}
    by_name = lookup.get("by_name") if isinstance(lookup.get("by_name"), dict) else {}

    prof = None
    cand_pid_str = ""
    if isinstance(catalog_entry, dict):
        raw_pid = catalog_entry.get("player_id")
        if raw_pid is None:
            raw_pid = catalog_entry.get("id")
        if raw_pid is not None and str(raw_pid).strip():
            cand_pid_str = str(raw_pid).strip()
            prof = by_id.get(cand_pid_str)

    if prof is None:
        lookup_name = canonical_name or (
            catalog_entry.get("Name", "") if isinstance(catalog_entry, dict) else ""
        )
        norm_name = _normalize_pool_key(lookup_name)
        if norm_name:
            name_prof = by_name.get(norm_name)
            if isinstance(name_prof, dict):
                prof_pid = name_prof.get("player_id")
                if not cand_pid_str or prof_pid is None or str(prof_pid).strip() == cand_pid_str:
                    prof = name_prof
    return prof


def evaluate_anyone_but_numeric_cutoffs(
    criteria_text,
    catalog_entry,
    canonical_name="",
    career_stats_lookup=None,
):
    """
    Shared numeric cutoff filter for Anyone But tables.
    Enforces:
      - verified peak_market_value >= min_market_value (from data/player_career_stats_summary.json
        or catalog_entry['peak_market_value']; never synthetic catalog MarketValue / autocomplete_weight)
      - overall.total_goals >= min_career_goals (from data/player_career_stats_summary.json)

    Returns (decision, reason) where decision is:
      - 'pass': candidate satisfies all detected numeric cutoffs
      - 'reject': candidate violates a numeric cutoff (must NOT be appended or routed)
      - 'review': candidate lacks a verified peak_market_value or career-goals profile in
                  data/player_career_stats_summary.json and must be routed to human review
    """
    cutoffs = parse_anyone_but_numeric_cutoffs(criteria_text)
    min_val = cutoffs["min_market_value"]
    min_goals = cutoffs["min_career_goals"]

    prof = None
    if min_val > 0 or min_goals > 0:
        prof = _lookup_career_stats_profile(
            catalog_entry,
            canonical_name=canonical_name,
            career_stats_lookup=career_stats_lookup,
        )

    if min_val > 0:
        verified_pmv = None
        if isinstance(prof, dict) and prof.get("peak_market_value") is not None:
            try:
                val = float(prof.get("peak_market_value"))
                if val > 0:
                    verified_pmv = val
            except (TypeError, ValueError):
                verified_pmv = None
        if (
            verified_pmv is None
            and isinstance(catalog_entry, dict)
            and catalog_entry.get("peak_market_value") is not None
        ):
            try:
                val = float(catalog_entry.get("peak_market_value"))
                if val > 0:
                    verified_pmv = val
            except (TypeError, ValueError):
                verified_pmv = None

        if verified_pmv is None:
            return (
                "review",
                f"Candidate lacks a verified peak_market_value profile in "
                f"data/player_career_stats_summary.json — cannot verify "
                f"€{min_val / 1_000_000:g}M cutoff automatically; requires human review.",
            )
        if verified_pmv < min_val:
            return (
                "reject",
                f"Verified peak market value €{verified_pmv / 1_000_000:.2f}M is below required "
                f"€{min_val / 1_000_000:g}M cutoff",
            )

    if min_goals > 0:
        if not isinstance(prof, dict):
            return (
                "review",
                f"Candidate absent from data/player_career_stats_summary.json — cannot verify "
                f"{min_goals}+ career goals cutoff automatically; requires human review.",
            )

        overall = prof.get("overall") if isinstance(prof.get("overall"), dict) else {}
        raw_goals = overall.get("total_goals")
        if raw_goals is None:
            return (
                "review",
                f"Candidate lacks overall.total_goals in data/player_career_stats_summary.json — "
                f"cannot verify {min_goals}+ career goals cutoff automatically; requires human review.",
            )
        try:
            total_goals = int(raw_goals)
        except (TypeError, ValueError):
            return (
                "review",
                f"Candidate has non-numeric overall.total_goals ({raw_goals!r}) in "
                f"data/player_career_stats_summary.json; requires human review.",
            )
        if total_goals < min_goals:
            completeness = prof.get("club_stats_completeness")
            if completeness is not None and completeness != "complete":
                return (
                    "review",
                    f"Career goals ({total_goals}) is below required {min_goals}+ career goals "
                    f"cutoff, but profile has incomplete club stats "
                    f"(club_stats_completeness={completeness!r}) — requires human review.",
                )
            return (
                "reject",
                f"Career goals ({total_goals}) is below required {min_goals}+ career goals cutoff",
            )

    return "pass", ""


DEFAULT_REVIEW_QUEUE_PATH = os.path.join("reports", "review_queue.jsonl")


def emit_review_candidates(
    records,
    review_queue_path=DEFAULT_REVIEW_QUEUE_PATH,
    report_sheet=False,
    dry_run=False,
    webhook_fn=None,
    target_date=None,
    games_audited=None,
):
    """
    Appends review candidate records to a JSONL review queue (default: reports/review_queue.jsonl)
    and optionally posts them to Google Sheets via send_webhook_report when report_sheet=True.
    Dry-run mode never creates or modifies files or sends network requests.
    """
    if dry_run or not records:
        return {"written": 0, "sheet_posted": False}

    now_iso = datetime.now(UTC).isoformat()
    normalized = []
    for rec in records:
        if not isinstance(rec, dict):
            continue
        entry = {
            "timestamp": rec.get("timestamp") or now_iso,
            "source": str(rec.get("source") or "standalone_verifier"),
            "game_id": str(rec.get("game_id") or ""),
            "puzzle_num": int(rec.get("puzzle_num") or 0),
            "field": str(rec.get("field") or ""),
            "current": str(rec.get("current") or ""),
            "correct": str(rec.get("correct") or ""),
            "reason": str(rec.get("reason") or ""),
            "category": str(rec.get("category") or "review"),
        }
        normalized.append(entry)

    if not normalized:
        return {"written": 0, "sheet_posted": False}

    written = 0
    if review_queue_path:
        parent_dir = os.path.dirname(os.path.abspath(review_queue_path))
        if parent_dir:
            os.makedirs(parent_dir, exist_ok=True)
        with open(review_queue_path, "a", encoding="utf-8") as f:
            for entry in normalized:
                f.write(json.dumps(entry, ensure_ascii=False) + "\n")
                written += 1

    sheet_posted = False
    if report_sheet:
        if webhook_fn is None:
            from scripts.verify_daily_puzzles import send_webhook_report

            webhook_fn = send_webhook_report
        flagged_reviews = [
            {
                "game_id": e["game_id"],
                "puzzle_num": e["puzzle_num"],
                "field": e["field"],
                "current": e["current"],
                "correct": e["correct"],
                "reason": e["reason"],
            }
            for e in normalized
        ]
        gids = sorted({e["game_id"] for e in normalized if e["game_id"]})
        sample_pnum = normalized[0]["puzzle_num"]
        date_str = target_date or datetime.now(UTC).strftime("%Y-%m-%d")
        sheet_posted = bool(
            webhook_fn(
                target_date=date_str,
                puzzle_num=sample_pnum,
                status="REVIEW_QUEUED",
                games_audited=games_audited or ", ".join(gids),
                issues_count=len(flagged_reviews),
                fixes_count=0,
                exec_time=0.0,
                summary=f"Queued {len(flagged_reviews)} standalone verifier candidate(s) for review.",
                flagged_reviews=flagged_reviews,
            )
        )

    return {"written": written, "sheet_posted": sheet_posted}


def _restore_file_bytes(file_path, original_bytes):
    """Restores exact original bytes to file_path atomically when possible."""
    dir_name = os.path.dirname(os.path.abspath(file_path)) or "."
    fd, tmp_path = tempfile.mkstemp(prefix=".rollback_", suffix=".tmp", dir=dir_name)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(original_bytes)
        os.replace(tmp_path, file_path)
    except Exception:
        if os.path.exists(tmp_path):
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
        with open(file_path, "wb") as f:
            f.write(original_bytes)


def _run_tier1_deterministic_errors(game_id, puzzle_num, csv_path):
    """Runs PuzzleVerifier.run_deterministic_audit for (game_id, puzzle_num) against csv_path."""
    import fetch_daily
    import scripts.verify_daily_puzzles as vdp

    cache = getattr(fetch_daily, "_CSV_ROW_INDEX_CACHE", None)
    if isinstance(cache, dict):
        cache.clear()

    orig_ab = getattr(vdp, "load_anyone_but", None)
    orig_tat = getattr(vdp, "load_this_and_that", None)
    try:
        if game_id == "anyone_but":
            vdp.load_anyone_but = lambda pnum, _cp=csv_path: fetch_daily.load_anyone_but(
                pnum, csv_path=_cp
            )
        elif game_id == "this_and_that":
            vdp.load_this_and_that = lambda pnum, _cp=csv_path: fetch_daily.load_this_and_that(
                pnum, csv_path=_cp
            )
        verifier = vdp.PuzzleVerifier(fix_mode=False, dry_run=True)
        verifier.run_deterministic_audit(game_id, int(puzzle_num))
        return [
            i.get("message", "")
            for i in getattr(verifier, "issues", [])
            if isinstance(i, dict) and i.get("severity") == "ERROR"
        ]
    finally:
        if orig_ab is not None:
            vdp.load_anyone_but = orig_ab
        if orig_tat is not None:
            vdp.load_this_and_that = orig_tat


def apply_csv_update_with_tier1_rollback(
    csv_path,
    game_id,
    puzzle_num,
    apply_fn,
    dry_run=False,
    audit_fn=None,
):
    """
    Snapshot-and-rollback guard for standalone --fix CSV writes.
    Snapshots exact original CSV bytes, runs Tier 1 deterministic audit before and after
    calling apply_fn(), and restores exact pre-edit bytes if any new Tier 1 ERROR appears.
    Returns (committed: bool, apply_result, new_errors: list[str]).
    """
    if dry_run:
        return False, apply_fn(), []
    if not csv_path or not os.path.exists(csv_path):
        return False, apply_fn(), []

    with open(csv_path, "rb") as f:
        original_bytes = f.read()

    runner = audit_fn if audit_fn is not None else _run_tier1_deterministic_errors
    baseline_errors = Counter(runner(game_id, int(puzzle_num), csv_path) or [])

    result = apply_fn()

    with open(csv_path, "rb") as f:
        after_bytes = f.read()
    if after_bytes == original_bytes:
        return False, result, []

    try:
        post_errors = Counter(runner(game_id, int(puzzle_num), csv_path) or [])
        diff = post_errors - baseline_errors
        new_errors = list(diff.elements())
    except Exception as exc:
        _restore_file_bytes(csv_path, original_bytes)
        return False, result, [f"Tier 1 deterministic audit raised an exception: {exc}"]

    if new_errors:
        _restore_file_bytes(csv_path, original_bytes)
        return False, result, new_errors

    return True, result, []


_DEFAULT_VERIFIER_RATE_LIMITER = ProviderRateLimiter()
_DEFAULT_VERIFIER_MODEL_HEALTH = ModelHealthTracker()


def cross_examine_pool_with_ai(*args, **kwargs):
    """Lazily forwards to scripts.verify_daily_puzzles.cross_examine_pool_with_ai."""
    from scripts.verify_daily_puzzles import cross_examine_pool_with_ai as _cross_examine

    return _cross_examine(*args, **kwargs)


def call_gemini_with_defaults(
    system_prompt,
    user_prompt,
    use_search=True,
    api_key=None,
    rate_limiter=None,
    health_tracker=None,
    non_retryable_codes=None,
    models=None,
    *,
    call_fn=None,
    wrap_list_key=None,
):
    """Calls Gemini with shared verifier rate-limiter, health-tracker, and retry defaults."""
    fn = call_gemini if call_fn is None else call_fn
    kwargs = {
        "use_search": use_search,
        "api_key": api_key,
        "models": models,
        "rate_limiter": _DEFAULT_VERIFIER_RATE_LIMITER if rate_limiter is None else rate_limiter,
        "health_tracker": (
            _DEFAULT_VERIFIER_MODEL_HEALTH if health_tracker is None else health_tracker
        ),
        "non_retryable_codes": (
            NON_RETRYABLE_HTTP_CODES if non_retryable_codes is None else non_retryable_codes
        ),
    }
    if wrap_list_key is not None:
        kwargs["wrap_list_key"] = wrap_list_key
    return fn(system_prompt, user_prompt, **kwargs)


def build_catalog_lookup(catalog, load_catalog_fn=None):
    """Normalizes a catalog dict/list into a ranked lookup, loading defaults when None."""
    if catalog is None:
        return (load_all_players_catalog if load_catalog_fn is None else load_catalog_fn)()
    return build_player_catalog_lookup(catalog)


def apply_verified_csv_fix(
    csv_path,
    game_id,
    puzzle_num,
    update_fn,
    *,
    dry_run=False,
    audit_fn=None,
    target_label=None,
    items=None,
    committed_prefix="🔧 Auto-fixed! Added",
    target_prep="to",
    unchanged_msg=None,
):
    """Coordinates dry-run simulation or Tier 1 rollback-guarded CSV updates."""
    label = target_label or f"puzzle #{puzzle_num}"
    if dry_run:
        res = update_fn(True)
        updated = res[0] if isinstance(res, tuple) and res else bool(res)
        added = res[1] if isinstance(res, tuple) and len(res) > 1 else items
        if updated:
            print(f"  [DRY-RUN] Would add {added} {target_prep} {label} in {csv_path}")
        return False, res, []

    committed, apply_res, rollback_errors = apply_csv_update_with_tier1_rollback(
        csv_path,
        game_id,
        int(puzzle_num),
        lambda: update_fn(False),
        dry_run=False,
        audit_fn=audit_fn,
    )
    if rollback_errors:
        print(
            f"  ↩️  Rolled back CSV update for {label} due to Tier 1 validation error(s): "
            f"{rollback_errors}"
        )
    elif committed:
        added = apply_res[1] if isinstance(apply_res, tuple) and len(apply_res) > 1 else items
        print(f"  {committed_prefix} {added} {target_prep} {label} in {csv_path}")
    elif unchanged_msg:
        print(f"  {unchanged_msg}")
    return committed, apply_res, rollback_errors


def build_verifier_arg_parser(description, default_csv, *, csv_help, fix_help):
    """Builds the shared six-flag CLI argument parser for standalone LLM puzzle verifiers."""
    parser = argparse.ArgumentParser(description=description)
    parser.add_argument(
        "--puzzle", type=int, default=None, help="Specific puzzle day to verify (e.g. 1)"
    )
    parser.add_argument("--limit", type=int, default=None, help="Limit number of puzzles to verify")
    parser.add_argument("--fix", action="store_true", help=fix_help)
    parser.add_argument(
        "--dry-run", action="store_true", help="Simulate fixes without modifying CSV or reports"
    )
    parser.add_argument("--csv", default=default_csv, help=csv_help)
    parser.add_argument(
        "--report-sheet",
        action="store_true",
        default=False,
        help="Also post queued review candidates to Google Sheets webhook",
    )
    return parser


def run_verifier_cli(
    *,
    description,
    default_csv,
    verify_fn,
    get_api_key_fn=None,
    preload_catalog_fn=None,
    csv_help="Path to puzzle games CSV",
    fix_help="Auto-populate 2-model-confirmed missing players into CSV with Tier 1 rollback guard",
    puzzle_header_fn=None,
    exit_on_false=True,
    argv=None,
):
    """Runs the shared standalone LLM puzzle verifier CLI loop and exit-code policy."""
    args = build_verifier_arg_parser(
        description, default_csv, csv_help=csv_help, fix_help=fix_help
    ).parse_args(argv)
    api_key = (get_gemini_api_key if get_api_key_fn is None else get_api_key_fn)()
    if not api_key:
        print("❌ Error: GEMINI_API_KEY is not configured in environment or config.json.")
        sys.exit(1)

    print("🔑 GEMINI_API_KEY successfully authenticated.")
    catalog = None
    if preload_catalog_fn is not None:
        print("📚 Loading player catalog whitelist...")
        catalog = preload_catalog_fn()
        print(f"✅ Loaded {len(catalog):,} entries into whitelist.")

    puzzles = [args.puzzle] if args.puzzle else list(range(1, (args.limit or 3) + 1))
    health_tracker, rate_limiter = ModelHealthTracker(), ProviderRateLimiter()
    failed, unconfirmed = [], []

    for puzzle_num in puzzles:
        if puzzle_header_fn is not None:
            puzzle_header_fn(puzzle_num)
        call_kwargs = {
            "fix": args.fix,
            "dry_run": args.dry_run,
            "api_key": api_key,
            "csv_path": args.csv,
            "report_sheet": args.report_sheet,
            "health_tracker": health_tracker,
            "rate_limiter": rate_limiter,
        }
        if preload_catalog_fn is not None:
            call_kwargs["catalog"] = catalog
        result = verify_fn(puzzle_num, **call_kwargs)
        if exit_on_false:
            if not result:
                failed.append(puzzle_num)
        else:
            status, missing, model_used = result
            if status == "error":
                failed.append(puzzle_num)
                print(f"  ⚠️  AI Verification error/skipped: {model_used}")
            elif status == "unconfirmed":
                unconfirmed.append(puzzle_num)
                print(f"  ⚠️  2-model consensus not reached ({model_used}); CSV unchanged.")
            elif not missing:
                print(f"  ✅ Perfect! Model {model_used} found 0 missing qualifying players.")
            else:
                print(
                    f"  ⚠️  Model {model_used} found {len(missing)} missing qualifying player(s): {missing}"
                )

    if failed:
        if exit_on_false:
            print(f"\n❌ Verification failed for {len(failed)}/{len(puzzles)} puzzle(s): {failed}")
        else:
            print(
                f"\n❌ AI verification failed for {len(failed)}/{len(puzzles)} puzzle(s) "
                f"(unconfirmed: {len(unconfirmed)}): {failed}"
            )
        sys.exit(1)

    if unconfirmed:
        print(
            f"\n⚠️  Verification run complete with {len(unconfirmed)} unconfirmed puzzle(s): "
            f"{unconfirmed}"
        )
    else:
        print("\n✅ Verification run complete.")


def summarize_audit_reports(
    report_glob="reports/audit_*.json",
    step_summary_path=None,
    title="AI Puzzle Audit",
    stream=None,
):
    """Reads generated audit JSON report(s), writes a Markdown summary, and warns on AI outage/degradation."""
    out = stream if stream is not None else sys.stdout
    summary_path = (
        step_summary_path
        if step_summary_path is not None
        else os.environ.get("GITHUB_STEP_SUMMARY", "")
    )
    summary_path = str(summary_path or "").strip()
    report_paths = sorted(glob.glob(report_glob))

    if not report_paths:
        message = f"### {title}\n\n- **Status**: `NO_REPORT` (no files matched `{report_glob}`)\n"
        if summary_path:
            with open(summary_path, "a", encoding="utf-8") as f:
                f.write(message)
        print(f"No audit report files matched {report_glob}.", file=out)
        return []

    summaries = []
    summary_blocks = []
    for report_path in report_paths:
        try:
            with open(report_path, encoding="utf-8") as f:
                data = json.load(f)
        except Exception as exc:
            print(f"::warning::Failed to read audit report {report_path}: {exc}", file=out)
            continue
        if not isinstance(data, dict):
            continue

        status = str(data.get("status") or "UNKNOWN")
        target_date = str(data.get("targetDate") or "")
        issues = data.get("issues") if isinstance(data.get("issues"), list) else []
        error_count = sum(
            1 for item in issues if isinstance(item, dict) and item.get("severity") == "ERROR"
        )
        warning_count = sum(
            1 for item in issues if isinstance(item, dict) and item.get("severity") == "WARNING"
        )
        ai_checks = data.get("ai_checks") if isinstance(data.get("ai_checks"), list) else []
        ai_error_count = int(data.get("aiErrorCount") or 0)
        ai_skipped_count = int(data.get("aiSkippedCount") or 0)
        exec_time_sec = data.get("execTimeSec")

        record = {
            "report_path": report_path,
            "status": status,
            "target_date": target_date,
            "error_count": error_count,
            "warning_count": warning_count,
            "ai_checks_count": len(ai_checks),
            "ai_error_count": ai_error_count,
            "ai_skipped_count": ai_skipped_count,
            "exec_time_sec": exec_time_sec,
        }
        summaries.append(record)

        lines = [
            f"### {title}",
            "",
            f"- **Status**: `{status}`",
        ]
        if target_date:
            lines.append(f"- **Target Date**: `{target_date}`")
        lines.append(
            f"- **Deterministic Issues**: {len(issues)} ({error_count} errors, {warning_count} warnings)"
        )
        lines.append(
            f"- **AI Fact-Checks**: {len(ai_checks)} ({ai_error_count} errors, {ai_skipped_count} skipped)"
        )
        if exec_time_sec is not None:
            lines.append(f"- **Execution Time**: {exec_time_sec}s")
        lines.append(f"- **Report**: `{report_path}`")
        lines.append("")
        summary_blocks.append("\n".join(lines))

        if status in {"AI_OUTAGE", "AI_DEGRADED"}:
            print(
                f"::warning::{title} completed in degraded advisory mode "
                f"(status={status}, ai_errors={ai_error_count}/{len(ai_checks)}, "
                f"ai_skipped={ai_skipped_count}, deterministic_errors={error_count}). "
                f"Tier 1 checks passed; inspect {report_path} for details.",
                file=out,
            )
        else:
            print(
                f"{title}: status={status} "
                f"(deterministic_errors={error_count}, ai_errors={ai_error_count}/{len(ai_checks)}, "
                f"report={report_path})",
                file=out,
            )

    if summary_path and summary_blocks:
        with open(summary_path, "a", encoding="utf-8") as f:
            f.write("\n".join(summary_blocks))

    return summaries


def _main(argv=None):
    parser = argparse.ArgumentParser(description="Shared LLM verification utilities.")
    parser.add_argument(
        "--summarize-audit-reports",
        type=str,
        default="",
        help="Glob pattern for generated reports/audit_*.json files to summarize.",
    )
    parser.add_argument(
        "--step-summary",
        type=str,
        default=None,
        help="Optional path to GitHub Actions step summary file (defaults to $GITHUB_STEP_SUMMARY).",
    )
    parser.add_argument(
        "--summary-title",
        type=str,
        default="AI Puzzle Audit",
        help="Heading title for the generated step summary section.",
    )
    args = parser.parse_args(argv)
    if args.summarize_audit_reports:
        summarize_audit_reports(
            report_glob=args.summarize_audit_reports,
            step_summary_path=args.step_summary,
            title=args.summary_title,
        )


if __name__ == "__main__":
    _main()
