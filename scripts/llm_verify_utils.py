"""
scripts/llm_verify_utils.py

Shared LLM (Google Gemini REST), JSON extraction, player catalog loading,
and Anyone But CSV update utilities used by verify_anyone_but_llm.py,
verify_this_and_that_llm.py, and verify_daily_puzzles.py.
"""

import csv
import json
import os
import re
import sys
import tempfile
import time
import urllib.error
import urllib.request
from contextlib import nullcontext

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

try:
    from scripts.alias_utils import normalize_text
except ImportError:
    from alias_utils import normalize_text

DEFAULT_GEMINI_MODELS = ("gemini-2.5-flash", "gemini-2.5-flash-lite")
GEMINI_API_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models"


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
                with open(cp, "r", encoding="utf-8") as f:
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
        model_steps = [(m, use_search) for m in DEFAULT_GEMINI_MODELS]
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
    combined = f"SYSTEM INSTRUCTIONS: {system_prompt}\n\nUSER PROMPT: {user_prompt}"

    for model, search_enabled in model_steps:
        if not model or (
            health_tracker is not None and health_tracker.is_unhealthy("gemini", model)
        ):
            continue

        url = f"{GEMINI_API_BASE_URL}/{model}:generateContent"
        body = {
            "contents": [{"role": "user", "parts": [{"text": combined}]}],
            "generationConfig": {"temperature": 0.0},
        }
        if search_enabled:
            body["tools"] = [{"googleSearch": {}}]
        else:
            body["generationConfig"]["responseMimeType"] = "application/json"
        req_data = json.dumps(body).encode("utf-8")

        for attempt in range(attempts_per_model):
            req = urllib.request.Request(
                url,
                data=req_data,
                headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
            )
            try:
                with sem_ctx:
                    if rate_limiter is not None:
                        rate_limiter.acquire("gemini")
                    with urllib.request.urlopen(req, timeout=timeout) as resp:
                        if resp.status == 200:
                            data = json.loads(resp.read().decode("utf-8"))
                            parts = (
                                data.get("candidates", [{}])[0].get("content", {}).get("parts", [])
                            )
                            txt = "".join(p.get("text", "") for p in parts if "text" in p)
                            parsed = parse_json_response(txt, allow_list=allow_list)
                            model_label = f"{model}{model_used_suffix}"
                            if isinstance(parsed, dict) and (parsed or allow_list):
                                parsed["model_used"] = model_label
                                return parsed
                            if allow_list and isinstance(parsed, list):
                                return {wrap_list_key: parsed, "model_used": model_label}
            except urllib.error.HTTPError as e:
                if e.code == 429:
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
                if (
                    health_tracker is not None
                    and non_retryable_codes is not None
                    and e.code in non_retryable_codes
                ):
                    health_tracker.mark_unhealthy("gemini", model, e.code, str(e))
                break
            except Exception:
                break

    return {"status": "error", "reason": exhausted_reason}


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
            with open(path, "r", encoding="utf-8") as f:
                if path.endswith(".json"):
                    data = json.load(f)
                elif path.endswith(".js"):
                    content = f.read().strip()
                    if content.startswith("var ALL_PLAYERS ="):
                        content = content[len("var ALL_PLAYERS =") :].rstrip("; ")
                    data = json.loads(content)
                else:
                    continue
            catalog = {}
            for item in data:
                if isinstance(item, dict) and "Name" in item:
                    catalog[normalize_name(item["Name"])] = item
                    if include_aliases:
                        for alias in item.get("Aliases", []):
                            catalog[normalize_name(alias)] = item
            return catalog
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


def update_anyone_but_csv_pools(updates, csv_path="daily_anyone_but_games.csv", write_fn=None):
    """Applies (puzzle_num, table_num, additions) updates to daily_anyone_but_games.csv."""
    if not updates or not os.path.exists(csv_path):
        return False

    updates_by_key = {}
    for puzzle_num, table_num, additions in updates:
        if additions:
            updates_by_key.setdefault((int(puzzle_num), int(table_num)), []).extend(additions)
    if not updates_by_key:
        return False

    from fetch_daily import _dedupe_canonical_names

    rows = []
    updated = False
    with open(csv_path, "r", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        fieldnames = reader.fieldnames
        for r in reader:
            try:
                key = (int(r.get("game_day", 0)), int(r.get("table_number", 0)))
            except (TypeError, ValueError):
                key = None
            if key in updates_by_key:
                combined = _dedupe_canonical_names(
                    json.loads(r.get("answers", "[]")) + updates_by_key[key]
                )
                r["answers"] = json.dumps(combined, ensure_ascii=False)
                r["answer_count"] = str(len(combined))
                updated = True
            rows.append(r)

    if updated:
        (write_fn or atomic_write_csv)(csv_path, fieldnames, rows)
        return True
    return False


def update_anyone_but_csv_pool(
    puzzle_num, table_num, additions, csv_path="daily_anyone_but_games.csv", write_fn=None
):
    """Updates a single Anyone But puzzle table in daily_anyone_but_games.csv."""
    if not additions:
        return False
    return update_anyone_but_csv_pools(
        [(puzzle_num, table_num, additions)], csv_path=csv_path, write_fn=write_fn
    )
