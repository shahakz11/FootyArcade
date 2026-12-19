#!/usr/bin/env python3
"""Shared build helper for inlining minified games/footy-consent-init.js into <head>.

Reads the canonical readable source at games/footy-consent-init.js, minifies it
deterministically into a single-line JavaScript payload using only the Python
standard library, and renders/injects a synchronous `<script data-footy-consent-init>`
tag directly before gtag.js.
"""

from __future__ import annotations

import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
CONSENT_INIT_REL_PATH = Path("games") / "footy-consent-init.js"
INLINE_ATTR = "data-footy-consent-init"

_EXTERNAL_CONSENT_TAG_RE = re.compile(
    r"<script\b[^>]*\bsrc=[\"'][^\"']*games/footy-consent-init\.js(?:\?v=[^\"']*)?[\"'][^>]*></script>",
    re.IGNORECASE,
)
_INLINE_CONSENT_TAG_RE = re.compile(
    r"<script\b[^>]*\bdata-footy-consent-init\b[^>]*>.*?</script>",
    re.IGNORECASE | re.DOTALL,
)


def _is_ident_char(ch: str) -> bool:
    return ch.isalnum() or ch in ("_", "$")


def minify_consent_js(source: str) -> str:
    """Deterministically minify games/footy-consent-init.js into a single-line JS string.

    Preserves string literals verbatim, strips /* ... */ block comments and // line
    comments, and removes unnecessary whitespace while preserving required separators
    between adjacent identifier/keyword/number tokens (and +/- pairs).
    """
    out: list[str] = []
    i = 0
    n = len(source)
    pending_space = False

    while i < n:
        ch = source[i]

        # String literals (single or double quoted)
        if ch in ("'", '"'):
            quote = ch
            if pending_space and out and _is_ident_char(out[-1]):
                out.append(" ")
            pending_space = False
            start = i
            i += 1
            while i < n:
                if source[i] == "\\" and i + 1 < n:
                    i += 2
                    continue
                if source[i] == quote:
                    i += 1
                    break
                i += 1
            out.append(source[start:i])
            continue

        # Block comments /* ... */
        if ch == "/" and i + 1 < n and source[i + 1] == "*":
            end = source.find("*/", i + 2)
            i = n if end == -1 else end + 2
            pending_space = True
            continue

        # Single-line comments // ...
        if ch == "/" and i + 1 < n and source[i + 1] == "/":
            nl = source.find("\n", i + 2)
            i = n if nl == -1 else nl + 1
            pending_space = True
            continue

        # Whitespace
        if ch.isspace():
            pending_space = True
            i += 1
            continue

        # Non-whitespace token character
        if pending_space and out:
            prev = out[-1][-1]
            if (_is_ident_char(prev) and _is_ident_char(ch)) or (prev in ("+", "-") and ch == prev):
                out.append(" ")
        pending_space = False
        out.append(ch)
        i += 1

    minified = "".join(out).strip()
    if "</script" in minified.lower():
        raise ValueError("Minified consent bootstrap must not contain '</script'")
    return minified


def render_inline_consent_tag(root_dir: Path | str = REPO_ROOT) -> str:
    """Read games/footy-consent-init.js and return a single-line inline <script> tag."""
    consent_path = Path(root_dir) / CONSENT_INIT_REL_PATH
    source = consent_path.read_text(encoding="utf-8")
    minified = minify_consent_js(source)
    return f"<script {INLINE_ATTR}>{minified}</script>"


def inject_inline_consent(html_text: str, root_dir: Path | str = REPO_ROOT) -> str:
    """Replace external or prior inline consent bootstrap tag with the latest inline tag."""
    inline_tag = render_inline_consent_tag(root_dir)
    if _INLINE_CONSENT_TAG_RE.search(html_text):
        return _INLINE_CONSENT_TAG_RE.sub(lambda _m: inline_tag, html_text, count=1)
    if _EXTERNAL_CONSENT_TAG_RE.search(html_text):
        return _EXTERNAL_CONSENT_TAG_RE.sub(lambda _m: inline_tag, html_text, count=1)
    return html_text
