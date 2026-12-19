"""Shared utility helpers for Playmaker's daily social uploader scripts."""

import datetime
import json
import os
import re
from zoneinfo import ZoneInfo

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PLAYMAKER_TZ = ZoneInfo("Asia/Jerusalem")

_UNSET = object()


def to_playmaker_date_str(iso_timestamp):
    """Converts a UTC ISO 8601 timestamp string into an Asia/Jerusalem YYYY-MM-DD date string."""
    if not iso_timestamp:
        return ""
    raw = str(iso_timestamp).strip()
    try:
        normalized = raw[:-1] + "+00:00" if raw.endswith("Z") else raw
        normalized = re.sub(r"([+-]\d{2})(\d{2})$", r"\1:\2", normalized)
        dt = datetime.datetime.fromisoformat(normalized)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=datetime.UTC)
        return dt.astimezone(PLAYMAKER_TZ).strftime("%Y-%m-%d")
    except Exception:
        return raw[:10]


def load_matchday_context_for_date(date_str=None, base_dir=None):
    """Loads matchday context for the given date (default today) from the schedule ledger."""
    if not date_str:
        date_str = datetime.date.today().strftime("%Y-%m-%d")
    root_dir = BASE_DIR if base_dir is None else base_dir
    ledger_path = os.path.join(root_dir, "data", "puzzle_schedule_ledger.json")
    if os.path.exists(ledger_path):
        try:
            with open(ledger_path, "r", encoding="utf-8") as f:
                ledger = json.load(f)
                return ledger.get(date_str, {}).get("matchday_context")
        except Exception:
            pass
    return None


def load_json_file(path, default=_UNSET):
    """Loads a JSON file, returning a fallback default when missing or unreadable."""
    if os.path.exists(path):
        try:
            with open(path, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            return {} if default is _UNSET else default
    return {} if default is _UNSET else default


def save_json_file(path, data, parent_dir=None):
    """Writes JSON data with 2-space indentation, ensuring the parent directory exists."""
    target_dir = os.path.dirname(os.path.abspath(path)) if parent_dir is None else parent_dir
    if target_dir:
        os.makedirs(target_dir, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2)


def load_json_config(config_path, missing_message=None):
    """Loads a required JSON config file or raises FileNotFoundError with missing_message."""
    if not os.path.exists(config_path):
        raise FileNotFoundError(missing_message or f"Configuration not found at {config_path}!")
    with open(config_path, "r", encoding="utf-8") as f:
        return json.load(f)


def log_uploader_message(msg, log_file, log_dir=None):
    """Logs a timestamped message to stdout and appends it to log_file."""
    timestamp = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    formatted = f"[{timestamp}] {msg}"
    print(formatted)
    try:
        target_dir = os.path.dirname(os.path.abspath(log_file)) if log_dir is None else log_dir
        if target_dir:
            os.makedirs(target_dir, exist_ok=True)
        with open(log_file, "a", encoding="utf-8") as f:
            f.write(formatted + "\n")
    except Exception:
        pass
