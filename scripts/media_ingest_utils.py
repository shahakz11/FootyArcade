#!/usr/bin/env python3
"""
Shared stdlib-only media ingestion utilities for Playmaker Shorts pipelines.

Centralizes commercial license validation, HTML tag stripping, common secret
redaction, stdlib urllib HTTP helpers, and Wikimedia Commons `imageinfo`
query/extmetadata parsing without introducing video, FFmpeg, or third-party
dependencies.
"""

from __future__ import annotations

import json
import re
import shutil
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable, Sequence
from typing import Any

WIKIMEDIA_COMMONS_API_URL = "https://commons.wikimedia.org/w/api.php"
DEFAULT_MEDIA_USER_AGENT = "PlaymakerMediaIngest/1.0"

_SENSITIVE_KEY_PARAM_RE = re.compile(r"([?&](?:key|api_key|token)=)[^&\s]+", re.IGNORECASE)
_SENSITIVE_HEADER_RE = re.compile(
    r"((?:set-)?cookie|authorization|x-goog-authuser|x-api-key)\s*[:=]\s*[^\r\n]+",
    re.IGNORECASE,
)


def strip_html_tags(raw: str) -> str:
    """Strips HTML tags from Wikimedia/API metadata strings and trims whitespace."""
    return re.sub(r"<[^>]+>", "", str(raw or "")).strip()


def is_allowed_wikimedia_license(license_short: str, license_url: str = "") -> tuple[bool, str]:
    """
    Validates that a media asset carries a CC0 / Public Domain or commercial-safe
    CC-BY license (rejecting NC, ND, or unknown licenses).
    """
    combined = f"{license_short} {license_url}".strip().lower()
    if not combined:
        return (False, "missing license metadata")
    if any(
        bad in combined for bad in ("-nc", "nc-", "noncommercial", "non-commercial", "-nd", "nd-")
    ):
        return (False, f"non-commercial or no-derivatives license ({license_short})")
    if any(ok in combined for ok in ("cc0", "public domain", "pd-", "cc-zero", "pdm")):
        return (True, "CC0/Public Domain")
    if re.search(r"\bcc[\s_-]*by\b", combined):
        return (True, license_short or "CC-BY")
    return (False, f"unsupported license ({license_short})")


def redact_common_secrets(text: str, *, secrets: Sequence[str] = ()) -> str:
    """Redacts explicit secret values, query-string API keys, and credential headers."""
    if not text:
        return ""
    sanitized = str(text)
    cleaned_secrets = sorted(
        {str(secret).strip() for secret in secrets if secret and len(str(secret).strip()) >= 4},
        key=len,
        reverse=True,
    )
    for secret_val in cleaned_secrets:
        sanitized = sanitized.replace(secret_val, "[REDACTED_KEY]")
    sanitized = _SENSITIVE_KEY_PARAM_RE.sub(r"\1[REDACTED_KEY]", sanitized)
    sanitized = _SENSITIVE_HEADER_RE.sub(r"\1: [REDACTED]", sanitized)
    return sanitized


def fetch_json(
    url: str,
    *,
    headers: dict[str, str] | None = None,
    timeout: float = 20.0,
    user_agent: str = DEFAULT_MEDIA_USER_AGENT,
) -> Any:
    """Fetches and parses a UTF-8 JSON payload from url using stdlib urllib."""
    req_headers = {"User-Agent": user_agent}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, headers=req_headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def download_http_stream(
    url: str,
    dest_path: str,
    *,
    headers: dict[str, str] | None = None,
    timeout: float = 60.0,
    user_agent: str = DEFAULT_MEDIA_USER_AGENT,
) -> None:
    """Downloads a direct media URL to dest_path using stdlib urllib."""
    req_headers = {"User-Agent": user_agent}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, headers=req_headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp, open(dest_path, "wb") as out_fh:
        shutil.copyfileobj(resp, out_fh)


def _extract_extmeta_value(extmeta: dict[str, Any], key: str) -> str:
    entry = extmeta.get(key)
    if not isinstance(entry, dict):
        return ""
    return strip_html_tags(entry.get("value", ""))


def search_wikimedia_commons_items(
    gsrsearch: str,
    *,
    limit: int = 8,
    fetch_json_fn: Callable[[str], Any] = fetch_json,
    error_prefix: str = "wikimedia search failed",
    redact_fn: Callable[[str], str] = redact_common_secrets,
    errors: list[str] | None = None,
) -> list[dict[str, Any]]:
    """
    Queries Wikimedia Commons `action=query` `imageinfo` search results, strips HTML
    from `extmetadata` fields, and filters out non-commercial or unsupported licenses.
    """
    params = urllib.parse.urlencode(
        {
            "action": "query",
            "format": "json",
            "generator": "search",
            "gsrnamespace": "6",
            "gsrlimit": str(max(limit * 3, 12)),
            "gsrsearch": gsrsearch,
            "prop": "imageinfo",
            "iiprop": "url|size|mime|extmetadata",
        }
    )
    url = f"{WIKIMEDIA_COMMONS_API_URL}?{params}"
    try:
        payload = fetch_json_fn(url)
    except (urllib.error.URLError, TimeoutError, ValueError, OSError) as exc:
        if errors is not None:
            errors.append(f"{error_prefix}: {redact_fn(str(exc))}")
        return []

    pages = (payload.get("query") or {}).get("pages") if isinstance(payload, dict) else {}
    if not isinstance(pages, dict):
        return []

    items: list[dict[str, Any]] = []
    for page in pages.values():
        if not isinstance(page, dict):
            continue
        title = str(page.get("title") or "")
        ii_list = page.get("imageinfo") or []
        if not ii_list or not isinstance(ii_list[0], dict):
            continue
        info = ii_list[0]
        download_url = str(info.get("url") or "").strip()
        if not download_url:
            continue

        extmeta = info.get("extmetadata")
        if not isinstance(extmeta, dict):
            extmeta = {}
        lic_short = _extract_extmeta_value(extmeta, "LicenseShortName")
        lic_url = _extract_extmeta_value(extmeta, "LicenseUrl")
        ok_lic, _ = is_allowed_wikimedia_license(lic_short, lic_url)
        if not ok_lic:
            continue

        items.append(
            {
                "title": title,
                "clean_title": re.sub(r"^File:", "", title, flags=re.IGNORECASE),
                "mime": str(info.get("mime") or "").lower(),
                "download_url": download_url,
                "description_url": str(info.get("descriptionurl") or download_url),
                "width": info.get("width"),
                "height": info.get("height"),
                "license_short": lic_short,
                "license_url": lic_url,
                "artist": _extract_extmeta_value(extmeta, "Artist"),
                "credit": _extract_extmeta_value(extmeta, "Credit"),
                "description": _extract_extmeta_value(extmeta, "ImageDescription"),
                "info": info,
            }
        )
    return items
