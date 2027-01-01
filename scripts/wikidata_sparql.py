#!/usr/bin/env python3
"""
scripts/wikidata_sparql.py — Shared Stdlib Wikidata SPARQL Transport Helper
===========================================================================
Leaf module providing a single parameterized ``run_sparql_query`` transport
and retry loop for the free CC0 Wikidata Query Service
(https://query.wikidata.org/sparql).

Zero third-party dependencies (Python standard library only) and zero imports
from other ``scripts/`` modules to prevent circular imports.
"""

from __future__ import annotations

import json
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

WIKIDATA_SPARQL_ENDPOINT = "https://query.wikidata.org/sparql"


def run_sparql_query(
    query: str,
    *,
    user_agent: str,
    method: str = "POST",
    retries: int = 3,
    timeout: int = 55,
    backoff_base: float = 2.5,
    handle_429_retry_after: bool = True,
    retry_after_min: float = 5.0,
    retry_after_default: float = 30.0,
    retry_after_max: float = 90.0,
    retry_exceptions: tuple[type[BaseException], ...] = (Exception,),
    sleep_on_final_attempt: bool = False,
    error_prefix: str = "Wikidata SPARQL query",
    endpoint: str | None = None,
) -> list[dict[str, Any]]:
    """Execute a SPARQL query against Wikidata Query Service with configurable retries."""
    normalized_method = method.upper()
    if normalized_method not in {"POST", "GET"}:
        raise ValueError(f"Unsupported HTTP method for Wikidata SPARQL query: {method!r}")

    target_endpoint = endpoint or WIKIDATA_SPARQL_ENDPOINT
    encoded_params = urllib.parse.urlencode({"query": query, "format": "json"})
    headers = {
        "User-Agent": user_agent,
        "Accept": "application/sparql-results+json",
    }

    if normalized_method == "POST":
        headers["Content-Type"] = "application/x-www-form-urlencoded; charset=UTF-8"
        req = urllib.request.Request(
            target_endpoint,
            data=encoded_params.encode("utf-8"),
            headers=headers,
            method="POST",
        )
    else:
        url = f"{target_endpoint}?{encoded_params}"
        req = urllib.request.Request(url, headers=headers, method="GET")

    last_err: BaseException | None = None
    for attempt in range(retries):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                return data.get("results", {}).get("bindings", [])
        except urllib.error.HTTPError as exc:
            if not handle_429_retry_after and not isinstance(exc, retry_exceptions):
                raise
            last_err = exc
            if attempt < retries - 1 or sleep_on_final_attempt:
                if handle_429_retry_after and exc.code == 429:
                    retry_after = exc.headers.get("Retry-After") if exc.headers else None
                    try:
                        wait_s = (
                            max(float(retry_after), retry_after_min)
                            if retry_after
                            else retry_after_default
                        )
                    except ValueError:
                        wait_s = retry_after_default
                    time.sleep(min(wait_s, retry_after_max))
                else:
                    time.sleep(backoff_base * (attempt + 1))
        except retry_exceptions as exc:
            last_err = exc
            if attempt < retries - 1 or sleep_on_final_attempt:
                time.sleep(backoff_base * (attempt + 1))

    raise RuntimeError(f"{error_prefix} failed after {retries} attempts: {last_err}")
