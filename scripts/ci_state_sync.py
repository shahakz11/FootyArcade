#!/usr/bin/env python3
"""
scripts/ci_state_sync.py

Persists non-secret automation state JSON files to a dedicated orphan Git branch
(`automation-state`) and syncs rotated TikTok OAuth tokens to the `TIKTOK_CONFIG`
GitHub Actions repository secret without leaking credential values.

Allowlisted state files (ONLY these files may ever enter `automation-state`):
  - tiktok_ledger.json
  - instagram_ledger.json
  - youtube_replies_ledger.json
  - instagram_replies_ledger.json
  - tiktok_replies_ledger.json
  - broll_history.json
  - audio_history.json
  - shorts_slot_ledger.json
"""

from __future__ import annotations

import argparse
import base64
import datetime
import hashlib
import json
import os
import random
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.parse

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_BRANCH = "automation-state"
DEFAULT_REMOTE = "origin"
BASELINE_FILENAME = ".ci_state_baseline.json"

ALLOWED_STATE_FILES: tuple[str, ...] = (
    "tiktok_ledger.json",
    "instagram_ledger.json",
    "youtube_replies_ledger.json",
    "instagram_replies_ledger.json",
    "tiktok_replies_ledger.json",
    "broll_history.json",
    "audio_history.json",
    "shorts_slot_ledger.json",
)

SLOT_LEDGER_FILENAME = "shorts_slot_ledger.json"
SLOT_PLATFORMS: tuple[str, ...] = ("youtube", "instagram", "tiktok")
RETRYABLE_SKIP_REASONS: frozenset[str] = frozenset(
    {"audit_required", "tiktok_inbox_full", "tiktok_draft_cap"}
)
_PLATFORM_STATUS_RANK: dict[str, int] = {
    "completed": 4,
    "draft_only": 3,
    "failed": 2,
    "skipped": 1,
    "dry_run": 0,
}


def _platform_requires_retry(p_val: object) -> bool:
    """Returns True if a platform entry failed or was skipped for a retryable TikTok blocker."""
    if not isinstance(p_val, dict):
        return False
    status = str(p_val.get("status") or "").strip().lower()
    if status == "failed":
        return True
    reason = str(p_val.get("reason") or p_val.get("classification") or "").strip().lower()
    return status == "skipped" and reason in RETRYABLE_SKIP_REASONS


FORBIDDEN_CREDENTIAL_FILES: frozenset[str] = frozenset(
    {
        "youtube_token.json",
        "youtube_token.pickle",
        "instagram_config.json",
        "tiktok_config.json",
        "tiktok_business_config.json",
    }
)

HISTORY_STATE_FILES: frozenset[str] = frozenset({"broll_history.json", "audio_history.json"})


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _sha256_file(path: str) -> str | None:
    if not os.path.isfile(path) or os.path.islink(path):
        return None
    with open(path, "rb") as f:
        return _sha256_bytes(f.read())


def _encode_github_basic_auth(token: str) -> str:
    return base64.b64encode(f"x-access-token:{token}".encode()).decode("ascii")


def _redact_token(text: str, token: str | None = None) -> str:
    if not text:
        return text
    resolved = token if token is not None else os.environ.get("GITHUB_TOKEN", "")
    resolved = resolved.strip()
    if not resolved:
        return text
    redacted = text.replace(resolved, "[REDACTED]")
    encoded = _encode_github_basic_auth(resolved)
    return redacted.replace(encoded, "[REDACTED]")


def _is_https_github_remote(remote_url: str) -> bool:
    parsed = urllib.parse.urlparse(remote_url.strip())
    return (
        parsed.scheme.lower() == "https"
        and (parsed.hostname or "").lower() == "github.com"
        and parsed.port in (None, 443)
    )


def _get_remote_url(repo_dir: str, remote: str) -> str:
    if _is_https_github_remote(remote):
        return remote.strip()
    res = _run_git(["remote", "get-url", remote], cwd=repo_dir, check=False)
    if res.returncode != 0:
        return ""
    return res.stdout.strip()


def _build_remote_git_env(repo_dir: str, remote: str) -> dict[str, str] | None:
    """
    Returns a transient environment mapping injecting `http.https://github.com/.extraheader`
    when `GITHUB_TOKEN` is set and the target remote is an HTTPS GitHub URL.
    Returns None otherwise (e.g., local bare remotes or unauthenticated public fetches).
    """
    token = os.environ.get("GITHUB_TOKEN", "").strip()
    if not token:
        return None
    remote_url = _get_remote_url(repo_dir, remote)
    if not _is_https_github_remote(remote_url):
        return None

    env = os.environ.copy()
    try:
        existing_count = int(env.get("GIT_CONFIG_COUNT", "0"))
    except ValueError:
        existing_count = 0
    if existing_count < 0:
        existing_count = 0

    env["GIT_CONFIG_COUNT"] = str(existing_count + 1)
    env[f"GIT_CONFIG_KEY_{existing_count}"] = "http.https://github.com/.extraheader"
    env[f"GIT_CONFIG_VALUE_{existing_count}"] = (
        f"AUTHORIZATION: basic {_encode_github_basic_auth(token)}"
    )
    return env


def _run_git(
    args: list[str],
    cwd: str,
    check: bool = True,
    env: dict[str, str] | None = None,
) -> subprocess.CompletedProcess[str]:
    token = (env or os.environ).get("GITHUB_TOKEN", "").strip()
    try:
        res = subprocess.run(
            ["git", *args],
            cwd=cwd,
            text=True,
            capture_output=True,
            check=check,
            env=env,
        )
    except subprocess.CalledProcessError as exc:
        if token:
            exc.output = _redact_token(exc.output or "", token) if exc.output is not None else None
            exc.stderr = _redact_token(exc.stderr or "", token) if exc.stderr is not None else None
        raise
    if token:
        res.stdout = _redact_token(res.stdout or "", token)
        res.stderr = _redact_token(res.stderr or "", token)
    return res


def _remote_branch_exists(
    repo_dir: str,
    remote: str,
    branch: str,
    git_env: dict[str, str] | None = None,
) -> bool:
    extra_kwargs = {"env": git_env} if git_env is not None else {}
    res = _run_git(
        ["ls-remote", "--heads", remote, f"refs/heads/{branch}"],
        cwd=repo_dir,
        check=False,
        **extra_kwargs,
    )
    return res.returncode == 0 and bool(res.stdout.strip())


def _fetch_state_branch(
    repo_dir: str,
    remote: str,
    branch: str,
    git_env: dict[str, str] | None = None,
) -> bool:
    """Fetches remote state branch into refs/remotes/<remote>/<branch>. Returns True if it exists."""
    if not _remote_branch_exists(repo_dir, remote, branch, git_env=git_env):
        return False
    extra_kwargs = {"env": git_env} if git_env is not None else {}
    res = _run_git(
        [
            "fetch",
            "--no-tags",
            remote,
            f"+refs/heads/{branch}:refs/remotes/{remote}/{branch}",
        ],
        cwd=repo_dir,
        check=False,
        **extra_kwargs,
    )
    return res.returncode == 0


def _merge_cycle_meta(remote_cycle: dict, local_cycle: dict) -> dict:
    """Merges _cycle metadata from two concurrent broll_history.json runs."""
    r_num = int(remote_cycle.get("cycle_number", 1) or 1)
    l_num = int(local_cycle.get("cycle_number", 1) or 1)
    r_used = [x for x in (remote_cycle.get("used") or []) if isinstance(x, str)]
    l_used = [x for x in (local_cycle.get("used") or []) if isinstance(x, str)]

    if r_num > l_num:
        cycle_number = r_num
        merged_used = list(dict.fromkeys(r_used))
    elif l_num > r_num:
        cycle_number = l_num
        merged_used = list(dict.fromkeys(l_used))
    else:
        cycle_number = max(1, r_num)
        merged_used = list(dict.fromkeys(r_used + l_used))

    r_at = str(remote_cycle.get("last_selected_at", "") or "")
    l_at = str(local_cycle.get("last_selected_at", "") or "")
    if l_at >= r_at and local_cycle.get("last_selected"):
        last_selected = local_cycle.get("last_selected")
        last_selected_at = l_at
    else:
        last_selected = remote_cycle.get("last_selected") or local_cycle.get("last_selected")
        last_selected_at = r_at or l_at

    merged_cycle: dict = {
        "cycle_number": cycle_number,
        "used": merged_used,
    }
    if last_selected:
        merged_cycle["last_selected"] = last_selected
    if last_selected_at:
        merged_cycle["last_selected_at"] = last_selected_at
    return merged_cycle


def _merge_history_dicts(remote_obj: dict, local_obj: dict) -> dict:
    """Merges broll_history.json or audio_history.json entries from two concurrent runs."""
    merged = dict(remote_obj)
    for asset_name, local_entry in local_obj.items():
        if asset_name == "_cycle":
            remote_cycle = merged.get("_cycle")
            if isinstance(remote_cycle, dict) and isinstance(local_entry, dict):
                merged["_cycle"] = _merge_cycle_meta(remote_cycle, local_entry)
            elif isinstance(local_entry, dict):
                merged["_cycle"] = dict(local_entry)
            continue

        if asset_name not in merged or not isinstance(merged[asset_name], dict):
            merged[asset_name] = local_entry
            continue
        if not isinstance(local_entry, dict):
            merged[asset_name] = local_entry
            continue

        remote_entry = dict(merged[asset_name])
        combined = dict(remote_entry)

        # Merge history lists (broll_history.json) without losing entries
        merged_hist_len = 0
        if isinstance(remote_entry.get("history"), list) or isinstance(
            local_entry.get("history"), list
        ):
            r_hist = remote_entry.get("history") or []
            l_hist = local_entry.get("history") or []
            seen = {json.dumps(item, sort_keys=True) for item in r_hist}
            merged_hist = list(r_hist)
            for item in l_hist:
                key = json.dumps(item, sort_keys=True)
                if key not in seen:
                    seen.add(key)
                    merged_hist.append(item)
            combined["history"] = merged_hist
            merged_hist_len = len(merged_hist)

        # Merge usage counters (broll uses "use_count", audio uses "count")
        for count_key in ("use_count", "count"):
            if count_key in remote_entry or count_key in local_entry:
                best = max(
                    int(remote_entry.get(count_key, 0) or 0),
                    int(local_entry.get(count_key, 0) or 0),
                )
                if count_key == "use_count":
                    best = max(best, merged_hist_len)
                combined[count_key] = best

        # Keep the latest timestamp and corresponding last_game
        r_last = str(remote_entry.get("last_used", ""))
        l_last = str(local_entry.get("last_used", ""))
        if l_last >= r_last:
            if "last_used" in local_entry:
                combined["last_used"] = local_entry["last_used"]
            if "last_game" in local_entry:
                combined["last_game"] = local_entry["last_game"]

        merged[asset_name] = combined
    return merged


def _platform_entry_sort_key(entry: object) -> tuple[int, str, str]:
    """Deterministic, monotonic ordering key for a single platform entry in shorts_slot_ledger.json."""
    if not isinstance(entry, dict):
        return (0, "", json.dumps(entry, sort_keys=True, ensure_ascii=False))
    status = str(entry.get("status") or "").strip().lower()
    rank = _PLATFORM_STATUS_RANK.get(status, 0)
    ts = str(entry.get("completed_at") or entry.get("updated_at") or "")
    canonical = json.dumps(entry, sort_keys=True, ensure_ascii=False)
    return (rank, ts, canonical)


def _extract_platform_map(entry: object) -> dict[str, dict]:
    """
    Extracts normalized per-platform status entries from a slot ledger entry.
    Legacy binary `"status": "completed"` entries without `"platforms"` are treated as
    having all SLOT_PLATFORMS completed.
    """
    if not isinstance(entry, dict):
        return {}
    raw_platforms = entry.get("platforms")
    if isinstance(raw_platforms, dict):
        result: dict[str, dict] = {}
        for platform, p_val in raw_platforms.items():
            if isinstance(p_val, dict):
                result[str(platform).strip().lower()] = dict(p_val)
        return result
    if entry.get("status") == "completed":
        completed_at = str(entry.get("completed_at") or "")
        run_id = str(entry.get("run_id") or "")
        synthesized: dict[str, dict] = {}
        for platform in SLOT_PLATFORMS:
            p_entry: dict[str, str] = {"status": "completed"}
            if completed_at:
                p_entry["completed_at"] = completed_at
            if run_id:
                p_entry["run_id"] = run_id
            synthesized[platform] = p_entry
        return synthesized
    return {}


def _slot_entry_sort_key(entry: object) -> tuple[int, int, str, str]:
    """Deterministic ordering key for concurrent shorts_slot_ledger.json entries."""
    if not isinstance(entry, dict):
        return (0, 0, "", json.dumps(entry, sort_keys=True, ensure_ascii=False))
    is_completed = 1 if entry.get("status") == "completed" else 0
    platforms = _extract_platform_map(entry)
    completed_count = sum(1 for p_val in platforms.values() if p_val.get("status") == "completed")
    timestamp = str(entry.get("completed_at") or entry.get("updated_at") or "")
    canonical = json.dumps(entry, sort_keys=True, ensure_ascii=False)
    return (is_completed, completed_count, timestamp, canonical)


def _merge_slot_ledger_entry(r_val: object, l_val: object) -> object:
    """
    Deterministically and monotonically merges two concurrent entries for the same slot key.
    Guarantees commutativity and never overwrites a completed platform with an incomplete one.
    """
    if not isinstance(r_val, dict) or not isinstance(l_val, dict):
        return l_val if _slot_entry_sort_key(l_val) >= _slot_entry_sort_key(r_val) else r_val

    r_has_platforms = isinstance(r_val.get("platforms"), dict) and bool(r_val.get("platforms"))
    l_has_platforms = isinstance(l_val.get("platforms"), dict) and bool(l_val.get("platforms"))
    if not r_has_platforms and not l_has_platforms:
        return l_val if _slot_entry_sort_key(l_val) >= _slot_entry_sort_key(r_val) else r_val

    r_platforms = _extract_platform_map(r_val)
    l_platforms = _extract_platform_map(l_val)
    merged_platforms: dict[str, dict] = {}
    for platform in sorted(set(r_platforms) | set(l_platforms)):
        in_r = platform in r_platforms
        in_l = platform in l_platforms
        if in_r and not in_l:
            merged_platforms[platform] = dict(r_platforms[platform])
        elif in_l and not in_r:
            merged_platforms[platform] = dict(l_platforms[platform])
        else:
            if _platform_entry_sort_key(l_platforms[platform]) >= _platform_entry_sort_key(
                r_platforms[platform]
            ):
                merged_platforms[platform] = dict(l_platforms[platform])
            else:
                merged_platforms[platform] = dict(r_platforms[platform])

    base = dict(l_val if _slot_entry_sort_key(l_val) >= _slot_entry_sort_key(r_val) else r_val)
    any_retryable = any(_platform_requires_retry(p_val) for p_val in merged_platforms.values())
    any_draft_only = any(p_val.get("status") == "draft_only" for p_val in merged_platforms.values())
    any_completed = any(p_val.get("status") == "completed" for p_val in merged_platforms.values())
    either_completed = r_val.get("status") == "completed" or l_val.get("status") == "completed"

    if any_retryable:
        merged_status = "partial"
    elif any_draft_only:
        merged_status = "draft_only"
    elif either_completed or any_completed:
        merged_status = "completed"
    else:
        merged_status = "partial"

    timestamps = [
        str(r_val.get("completed_at") or ""),
        str(r_val.get("updated_at") or ""),
        str(l_val.get("completed_at") or ""),
        str(l_val.get("updated_at") or ""),
    ]
    for p_val in merged_platforms.values():
        timestamps.append(str(p_val.get("completed_at") or ""))
        timestamps.append(str(p_val.get("updated_at") or ""))
    latest_ts = max(timestamps) if timestamps else ""

    base["status"] = merged_status
    base["platforms"] = merged_platforms
    if latest_ts:
        base["updated_at"] = latest_ts
    if merged_status == "completed":
        completed_ts = max(
            str(r_val.get("completed_at") or ""),
            str(l_val.get("completed_at") or ""),
            latest_ts,
        )
        if completed_ts:
            base["completed_at"] = completed_ts
    else:
        base.pop("completed_at", None)
    return base


def _merge_slot_ledger_dicts(remote_obj: dict, local_obj: dict) -> dict:
    """Deterministically merges concurrent updates to shorts_slot_ledger.json."""
    merged: dict = {}
    for slot_key in sorted(set(remote_obj) | set(local_obj)):
        in_remote = slot_key in remote_obj
        in_local = slot_key in local_obj
        if in_remote and not in_local:
            merged[slot_key] = remote_obj[slot_key]
        elif in_local and not in_remote:
            merged[slot_key] = local_obj[slot_key]
        else:
            merged[slot_key] = _merge_slot_ledger_entry(remote_obj[slot_key], local_obj[slot_key])
    return merged


def _merge_json_state(filename: str, remote_bytes: bytes, local_bytes: bytes) -> bytes:
    """Merges concurrent updates to an allowlisted JSON state file."""
    try:
        remote_data = json.loads(remote_bytes.decode("utf-8"))
        local_data = json.loads(local_bytes.decode("utf-8"))
    except Exception:
        return local_bytes

    if isinstance(remote_data, dict) and isinstance(local_data, dict):
        if filename in HISTORY_STATE_FILES:
            merged = _merge_history_dicts(remote_data, local_data)
        elif filename == SLOT_LEDGER_FILENAME:
            merged = _merge_slot_ledger_dicts(remote_data, local_data)
            return (json.dumps(merged, indent=2, sort_keys=True, ensure_ascii=False) + "\n").encode(
                "utf-8"
            )
        else:
            merged = {**remote_data, **local_data}
        return (json.dumps(merged, indent=2, ensure_ascii=False) + "\n").encode("utf-8")

    return local_bytes


def restore_state(
    repo_dir: str = BASE_DIR,
    private_dir: str | None = None,
    remote: str = DEFAULT_REMOTE,
    branch: str = DEFAULT_BRANCH,
) -> list[str]:
    """
    Restores allowlisted JSON state files from `<remote>/<branch>` into `private/`.
    Records a baseline SHA-256 manifest so `save_state` can detect local modifications.
    """
    if private_dir is None:
        private_dir = os.path.join(repo_dir, "private")
    os.makedirs(private_dir, exist_ok=True)

    baseline: dict[str, str] = {}
    restored: list[str] = []

    git_env = _build_remote_git_env(repo_dir, remote)
    if not _fetch_state_branch(repo_dir, remote, branch, git_env=git_env):
        print(f"ℹ️ Remote state branch '{branch}' not found yet; starting with fresh state.")
        _write_baseline(private_dir, baseline)
        return restored

    ref = f"refs/remotes/{remote}/{branch}"
    for filename in ALLOWED_STATE_FILES:
        res = _run_git(["show", f"{ref}:{filename}"], cwd=repo_dir, check=False)
        if res.returncode != 0:
            continue
        raw_bytes = res.stdout.encode("utf-8")
        try:
            json.loads(res.stdout)
        except json.JSONDecodeError:
            print(f"⚠️ Skipping invalid JSON in remote state branch: {filename}")
            continue

        dest = os.path.join(private_dir, filename)
        with open(dest, "wb") as f:
            f.write(raw_bytes)
        baseline[filename] = _sha256_bytes(raw_bytes)
        restored.append(filename)

    _write_baseline(private_dir, baseline)
    print(
        f"✅ Restored {len(restored)} state file(s) from '{branch}': {', '.join(restored) or 'none'}"
    )
    return restored


def _write_baseline(private_dir: str, baseline: dict[str, str]) -> None:
    baseline_path = os.path.join(private_dir, BASELINE_FILENAME)
    with open(baseline_path, "w", encoding="utf-8") as f:
        json.dump(baseline, f, indent=2, sort_keys=True)


def _load_baseline(private_dir: str) -> dict[str, str]:
    baseline_path = os.path.join(private_dir, BASELINE_FILENAME)
    if not os.path.isfile(baseline_path):
        return {}
    try:
        with open(baseline_path, encoding="utf-8") as f:
            data = json.load(f)
            return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _audit_worktree_allowlist(worktree_dir: str) -> None:
    """Raises RuntimeError if any non-allowlisted or credential file exists in the worktree."""
    allowed_set = set(ALLOWED_STATE_FILES)
    for root, dirs, files in os.walk(worktree_dir):
        if ".git" in dirs:
            dirs.remove(".git")
        for name in files:
            if name == ".git":
                continue
            rel = os.path.relpath(os.path.join(root, name), worktree_dir)
            if rel in FORBIDDEN_CREDENTIAL_FILES or name in FORBIDDEN_CREDENTIAL_FILES:
                raise RuntimeError(
                    f"SECURITY GUARD: Credential file '{rel}' must never enter state branch!"
                )
            if rel not in allowed_set:
                raise RuntimeError(
                    f"SECURITY GUARD: Non-allowlisted file '{rel}' found in state worktree!"
                )


def save_state(
    repo_dir: str = BASE_DIR,
    private_dir: str | None = None,
    remote: str = DEFAULT_REMOTE,
    branch: str = DEFAULT_BRANCH,
    workflow: str = "ci",
    max_retries: int = 5,
    base_backoff: float = 1.0,
) -> bool:
    """
    Saves modified allowlisted JSON state files from `private/` to the orphan `automation-state`
    branch using a temporary git worktree and a push retry loop to prevent parallel workflow
    overwrites. Returns True if a new commit was pushed, False if there were no changes.
    """
    if private_dir is None:
        private_dir = os.path.join(repo_dir, "private")

    if not os.path.isdir(private_dir):
        print("ℹ️ No private/ directory found; skipping state save.")
        return False

    baseline = _load_baseline(private_dir)

    # Collect valid local allowlisted JSON files
    local_files: dict[str, bytes] = {}
    for filename in ALLOWED_STATE_FILES:
        src = os.path.join(private_dir, filename)
        if not os.path.isfile(src) or os.path.islink(src):
            continue
        with open(src, "rb") as f:
            raw = f.read()
        try:
            json.loads(raw.decode("utf-8"))
        except Exception:
            print(f"⚠️ Skipping invalid JSON in local private/{filename}")
            continue
        local_files[filename] = raw

    if not local_files:
        print("ℹ️ No allowlisted state files present in private/; nothing to save.")
        return False

    git_env = _build_remote_git_env(repo_dir, remote)
    push_env_kwargs = {"env": git_env} if git_env is not None else {}
    last_error = ""
    for attempt in range(1, max_retries + 1):
        worktree_dir = tempfile.mkdtemp(prefix="ci_state_worktree_")
        temp_orphan_branch: str | None = None
        try:
            branch_exists = _fetch_state_branch(repo_dir, remote, branch, git_env=git_env)
            if branch_exists:
                ref = f"refs/remotes/{remote}/{branch}"
                _run_git(["worktree", "add", "--detach", worktree_dir, ref], cwd=repo_dir)
            else:
                _run_git(["worktree", "add", "--detach", worktree_dir, "HEAD"], cwd=repo_dir)
                temp_orphan_branch = f"_tmp_orphan_{os.getpid()}_{attempt}"
                _run_git(["checkout", "--orphan", temp_orphan_branch], cwd=worktree_dir)
                _run_git(["rm", "-rf", "--ignore-unmatch", "."], cwd=worktree_dir)
                # Remove any untracked directories/files left over in the worktree except .git
                for entry in os.listdir(worktree_dir):
                    if entry == ".git":
                        continue
                    full_path = os.path.join(worktree_dir, entry)
                    if os.path.isdir(full_path) and not os.path.islink(full_path):
                        shutil.rmtree(full_path)
                    else:
                        os.unlink(full_path)

            # Remove any unexpected files from existing branch (defensive cleanup)
            for entry in os.listdir(worktree_dir):
                if entry == ".git":
                    continue
                if entry not in ALLOWED_STATE_FILES:
                    full_path = os.path.join(worktree_dir, entry)
                    if os.path.isdir(full_path) and not os.path.islink(full_path):
                        shutil.rmtree(full_path)
                    else:
                        os.unlink(full_path)

            # Apply allowlisted files, preserving concurrent remote updates
            for filename, local_bytes in local_files.items():
                local_hash = _sha256_bytes(local_bytes)
                baseline_hash = baseline.get(filename)
                dest = os.path.join(worktree_dir, filename)
                remote_exists = os.path.isfile(dest)

                if remote_exists:
                    with open(dest, "rb") as f:
                        remote_bytes = f.read()
                    remote_hash = _sha256_bytes(remote_bytes)

                    # If this run did not modify the file, keep remote's version
                    if baseline_hash is not None and local_hash == baseline_hash:
                        continue

                    # If remote also changed since our restore, merge JSON dicts
                    if remote_hash != baseline_hash:
                        final_bytes = _merge_json_state(filename, remote_bytes, local_bytes)
                    else:
                        final_bytes = local_bytes
                else:
                    final_bytes = local_bytes

                with open(dest, "wb") as f:
                    f.write(final_bytes)

            _audit_worktree_allowlist(worktree_dir)

            # Stage ONLY allowlisted files (and any removals)
            _run_git(["add", "-A"], cwd=worktree_dir)

            staged = _run_git(["ls-files"], cwd=worktree_dir).stdout.splitlines()
            for staged_path in staged:
                if (
                    staged_path not in ALLOWED_STATE_FILES
                    or staged_path in FORBIDDEN_CREDENTIAL_FILES
                ):
                    raise RuntimeError(
                        f"SECURITY GUARD: Staged file '{staged_path}' is not in allowlist!"
                    )

            status = _run_git(["status", "--porcelain"], cwd=worktree_dir).stdout.strip()
            if not status:
                print(f"ℹ️ No state changes to persist to '{branch}'.")
                return False

            ts = datetime.datetime.now(datetime.UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
            commit_msg = f"chore(ci-state): update automation state from {workflow} ({ts})"
            _run_git(
                [
                    "-c",
                    "user.name=github-actions[bot]",
                    "-c",
                    "user.email=41898282+github-actions[bot]@users.noreply.github.com",
                    "commit",
                    "-m",
                    commit_msg,
                ],
                cwd=worktree_dir,
            )

            push_res = _run_git(
                ["push", remote, f"HEAD:refs/heads/{branch}"],
                cwd=worktree_dir,
                check=False,
                **push_env_kwargs,
            )
            if push_res.returncode == 0:
                print(
                    f"✅ Persisted automation state to '{branch}' (attempt {attempt}/{max_retries})."
                )
                return True

            last_error = _redact_token((push_res.stderr or push_res.stdout).strip())
            print(f"⚠️ Push to '{branch}' rejected on attempt {attempt}/{max_retries}; retrying...")
            if attempt < max_retries and base_backoff > 0:
                delay = base_backoff * (2 ** (attempt - 1)) + random.uniform(0.0, 0.5)
                time.sleep(delay)
        finally:
            _run_git(["worktree", "remove", "--force", worktree_dir], cwd=repo_dir, check=False)
            if os.path.exists(worktree_dir):
                shutil.rmtree(worktree_dir, ignore_errors=True)
            if temp_orphan_branch:
                _run_git(["branch", "-D", temp_orphan_branch], cwd=repo_dir, check=False)

    raise RuntimeError(
        f"Failed to push automation state to '{branch}' after {max_retries} attempts: {last_error}"
    )


def record_tiktok_hash(
    hash_file: str,
    config_path: str | None = None,
    repo_dir: str = BASE_DIR,
) -> str | None:
    """Records the SHA-256 hash of private/tiktok_config.json without logging secret values."""
    if config_path is None:
        config_path = os.path.join(repo_dir, "private", "tiktok_config.json")

    digest = _sha256_file(config_path)
    parent = os.path.dirname(os.path.abspath(hash_file))
    if parent:
        os.makedirs(parent, exist_ok=True)
    with open(hash_file, "w", encoding="utf-8") as f:
        f.write(digest or "")

    if digest:
        print("🔐 Recorded baseline fingerprint for private/tiktok_config.json.")
    else:
        print("ℹ️ No private/tiktok_config.json present; baseline fingerprint empty.")
    return digest


def sync_tiktok_secret(
    hash_file: str,
    config_path: str | None = None,
    repo_dir: str = BASE_DIR,
    secret_name: str = "TIKTOK_CONFIG",
    repo: str | None = None,
    token: str | None = None,
) -> bool:
    """
    Detects changes to private/tiktok_config.json and updates the TIKTOK_CONFIG repository
    secret via `gh secret set` using SECRETS_WRITE_TOKEN. Never logs any secret values.
    Returns True if the secret was updated, False otherwise.
    """
    if config_path is None:
        config_path = os.path.join(repo_dir, "private", "tiktok_config.json")

    if not os.path.isfile(config_path) or os.path.islink(config_path):
        print("ℹ️ private/tiktok_config.json not found; skipping TikTok secret sync.")
        return False

    previous_hash = ""
    if os.path.isfile(hash_file):
        with open(hash_file, encoding="utf-8") as f:
            previous_hash = f.read().strip()

    with open(config_path, "rb") as f:
        raw_bytes = f.read()

    current_hash = _sha256_bytes(raw_bytes)
    if previous_hash and current_hash == previous_hash:
        print("ℹ️ TikTok OAuth config unchanged; no secret update needed.")
        return False

    # Validate JSON structure before overwriting the repository secret
    try:
        parsed = json.loads(raw_bytes.decode("utf-8"))
    except Exception:
        print("⚠️ private/tiktok_config.json is not valid JSON; refusing to overwrite secret.")
        return False

    if (
        not isinstance(parsed, dict)
        or not parsed.get("access_token")
        or not parsed.get("refresh_token")
    ):
        print(
            "⚠️ private/tiktok_config.json is missing access_token or refresh_token; refusing to overwrite secret."
        )
        return False

    write_token = token if token is not None else os.environ.get("SECRETS_WRITE_TOKEN", "")
    if not write_token.strip():
        raise RuntimeError(
            f"TikTok OAuth tokens rotated, but SECRETS_WRITE_TOKEN is not configured; "
            f"cannot update '{secret_name}' repository secret."
        )

    target_repo = repo or os.environ.get("GITHUB_REPOSITORY", "shahakz11/FootyArcade")

    env = os.environ.copy()
    env["GH_TOKEN"] = write_token

    res = subprocess.run(
        ["gh", "secret", "set", secret_name, "--repo", target_repo],
        input=raw_bytes.decode("utf-8"),
        text=True,
        capture_output=True,
        env=env,
        check=False,
    )
    if res.returncode != 0:
        raise RuntimeError(
            f"Failed to update repository secret '{secret_name}' (gh exit code {res.returncode})."
        )

    print(f"✅ Updated repository secret '{secret_name}' after TikTok OAuth token rotation.")
    return True


_SENSITIVE_ENV_VARS: tuple[str, ...] = (
    "GITHUB_TOKEN",
    "SECRETS_WRITE_TOKEN",
    "YOUTUBE_TOKEN_JSON",
    "YOUTUBE_TOKEN_BASE64",
    "YOUTUBE_TOKEN_JSON_ES",
    "YOUTUBE_TOKEN_BASE64_ES",
    "INSTAGRAM_CONFIG",
    "INSTAGRAM_CONFIG_ES",
    "TIKTOK_CONFIG",
    "TIKTOK_CONFIG_ES",
)

_SENSITIVE_JSON_KEYS: frozenset[str] = frozenset(
    {
        "access_token",
        "refresh_token",
        "client_secret",
        "app_secret",
        "token",
    }
)

_REDACTION_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"(Bearer\s+)[A-Za-z0-9._~+/=-]{6,}", re.IGNORECASE), r"\1[REDACTED]"),
    (re.compile(r"(Basic\s+)[A-Za-z0-9+/=]{8,}", re.IGNORECASE), r"\1[REDACTED]"),
    (
        re.compile(
            r'("(?:access_token|refresh_token|client_secret|app_secret|token)"\s*:\s*")[^"]+(")',
            re.IGNORECASE,
        ),
        r"\1[REDACTED]\2",
    ),
    (
        re.compile(
            r"((?:access_token|refresh_token|client_secret|app_secret)=)[^&\s'\"]+",
            re.IGNORECASE,
        ),
        r"\1[REDACTED]",
    ),
    (re.compile(r"\b(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{10,}\b"), "[REDACTED]"),
)


def _collect_secret_values(private_dir: str | None = None) -> list[str]:
    """Collects known secret values from environment and local credential files for redaction."""
    secrets: set[str] = set()
    for env_name in _SENSITIVE_ENV_VARS:
        val = os.environ.get(env_name, "").strip()
        if len(val) >= 6:
            secrets.add(val)
            secrets.add(_encode_github_basic_auth(val))

    if private_dir and os.path.isdir(private_dir):
        for cred_name in FORBIDDEN_CREDENTIAL_FILES:
            if not cred_name.endswith(".json"):
                continue
            cred_path = os.path.join(private_dir, cred_name)
            if not os.path.isfile(cred_path) or os.path.islink(cred_path):
                continue
            try:
                with open(cred_path, encoding="utf-8") as f:
                    data = json.load(f)
            except Exception:
                continue
            if isinstance(data, dict):
                for key, val in data.items():
                    if key in _SENSITIVE_JSON_KEYS and isinstance(val, str):
                        stripped = val.strip()
                        if len(stripped) >= 6:
                            secrets.add(stripped)

    return sorted(secrets, key=len, reverse=True)


def sanitize_log_text(text: str, extra_secrets: list[str] | None = None) -> str:
    """Redacts OAuth tokens, PATs, Bearer/Basic headers, and credential values from log text."""
    if not text:
        return text
    sanitized = text
    for secret in extra_secrets or ():
        if secret:
            sanitized = sanitized.replace(secret, "[REDACTED]")
    for pattern, replacement in _REDACTION_PATTERNS:
        sanitized = pattern.sub(replacement, sanitized)
    return sanitized


def sanitize_failure_logs(
    output_dir: str,
    private_dir: str | None = None,
    diag_dir: str | None = None,
    repo_dir: str = BASE_DIR,
) -> list[str]:
    """
    Copies private/*.log and step diagnostic logs into `output_dir` after redacting secrets.
    Never copies credential files (JSON/pickle) or symlinks.
    Returns the list of sanitized output file paths written.
    """
    if private_dir is None:
        private_dir = os.path.join(repo_dir, "private")

    os.makedirs(output_dir, exist_ok=True)
    secret_values = _collect_secret_values(private_dir)
    written: list[str] = []

    def _copy_sanitized(src_path: str, dest_name: str) -> None:
        if not os.path.isfile(src_path) or os.path.islink(src_path):
            return
        with open(src_path, encoding="utf-8", errors="replace") as f:
            raw_text = f.read()
        clean_text = sanitize_log_text(raw_text, extra_secrets=secret_values)
        dest_path = os.path.join(output_dir, dest_name)
        with open(dest_path, "w", encoding="utf-8") as f:
            f.write(clean_text)
        written.append(dest_path)

    if os.path.isdir(private_dir):
        for name in sorted(os.listdir(private_dir)):
            if name in FORBIDDEN_CREDENTIAL_FILES or not name.endswith(".log"):
                continue
            _copy_sanitized(os.path.join(private_dir, name), f"private_{name}")

    if diag_dir and os.path.isdir(diag_dir):
        for name in sorted(os.listdir(diag_dir)):
            if name in FORBIDDEN_CREDENTIAL_FILES:
                continue
            if not name.endswith((".log", ".txt", ".md")):
                continue
            _copy_sanitized(os.path.join(diag_dir, name), f"diag_{name}")

    print(f"🧹 Prepared {len(written)} sanitized failure log file(s) in '{output_dir}'.")
    return written


def _parse_bool_flag(value: str | bool | None) -> bool:
    if isinstance(value, bool):
        return value
    return str(value or "").strip().lower() in {"1", "true", "yes", "on"}


def _normalize_slot_lang(lang: str | None) -> str:
    raw = str(lang or "en").strip().lower().replace("_", "-")
    if raw == "es" or raw.startswith("es-"):
        return "es"
    if raw == "pt" or raw.startswith("pt-"):
        return "pt"
    return raw or "en"


def _format_slot_key(utc_date: str, mode: str, lang: str, game: str | None = None) -> str:
    norm_date = str(utc_date or "").strip()
    norm_mode = str(mode or "auto").strip().lower() or "auto"
    norm_lang = _normalize_slot_lang(lang)
    norm_game = str(game or "").strip().lower()
    if norm_game:
        return f"{norm_date}|{norm_mode}|{norm_lang}|{norm_game}"
    return f"{norm_date}|{norm_mode}|{norm_lang}"


def _format_slot_label(utc_date: str, mode: str, lang: str, game: str | None = None) -> str:
    norm_game = str(game or "").strip().lower()
    if norm_game:
        return f"({utc_date}, {mode}, {lang}, {norm_game})"
    return f"({utc_date}, {mode}, {lang})"


def _load_slot_ledger(private_dir: str) -> dict:
    ledger_path = os.path.join(private_dir, SLOT_LEDGER_FILENAME)
    if not os.path.isfile(ledger_path) or os.path.islink(ledger_path):
        return {}
    try:
        with open(ledger_path, encoding="utf-8") as f:
            data = json.load(f)
            return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def check_slot_ledger(
    mode: str,
    lang: str = "en",
    *,
    game: str | None = None,
    utc_date: str | None = None,
    force: bool | str = False,
    dry_run: bool | str = False,
    private_dir: str | None = None,
    repo_dir: str = BASE_DIR,
    github_output: str | None = None,
    step_summary: str | None = None,
) -> dict[str, str | bool]:
    """
    Checks whether `(utc_date, mode, lang[, game])` already succeeded (fully or partially) today
    in `shorts_slot_ledger.json`.
    Returns a dict with `skip`, `skip_youtube`, `skip_instagram`, `skip_tiktok`,
    `utc_date`, `slot_key`, and `already_completed`.
    """
    if private_dir is None:
        private_dir = os.path.join(repo_dir, "private")

    resolved_date = (
        str(utc_date).strip()
        if utc_date and str(utc_date).strip()
        else datetime.datetime.now(datetime.UTC).strftime("%Y-%m-%d")
    )
    norm_mode = str(mode or "auto").strip().lower() or "auto"
    norm_lang = _normalize_slot_lang(lang)
    norm_game = str(game or "").strip().lower()
    slot_key = _format_slot_key(resolved_date, norm_mode, norm_lang, norm_game)
    slot_label = _format_slot_label(resolved_date, norm_mode, norm_lang, norm_game)
    force_flag = _parse_bool_flag(force)
    dry_run_flag = _parse_bool_flag(dry_run)

    ledger = _load_slot_ledger(private_dir)
    existing = ledger.get(slot_key)
    existing_status = (
        str(existing.get("status") or "").strip().lower() if isinstance(existing, dict) else ""
    )
    existing_platforms = _extract_platform_map(existing)

    all_platforms_completed = bool(existing_platforms) and all(
        existing_platforms.get(p, {}).get("status") == "completed" for p in SLOT_PLATFORMS
    )
    already_completed = isinstance(existing, dict) and (
        existing_status == "completed" or all_platforms_completed
    )
    is_draft_only = (
        isinstance(existing, dict) and existing_status == "draft_only" and not already_completed
    )
    is_partial = (
        isinstance(existing, dict) and existing_status == "partial" and not already_completed
    )

    skip = (already_completed or is_draft_only) and not force_flag and not dry_run_flag
    skip_platforms: dict[str, bool] = {p: False for p in SLOT_PLATFORMS}
    if skip:
        skip_platforms = {p: True for p in SLOT_PLATFORMS}
    elif is_partial and not force_flag and not dry_run_flag:
        for p in SLOT_PLATFORMS:
            skip_platforms[p] = existing_platforms.get(p, {}).get("status") == "completed"

    if skip and is_draft_only:
        updated_at = str(existing.get("updated_at") or "earlier today")
        print(
            f"⏭️ Slot {slot_label} already delivered (TikTok draft-only) at "
            f"{updated_at}; skipping duplicate run (pass force=true to override)."
        )
        if step_summary and str(step_summary).strip():
            with open(step_summary, "a", encoding="utf-8") as f:
                f.write(
                    "### Publishing Slot Deduplication (TikTok Draft-Only)\n\n"
                    f"- **Status:** Skipped (already delivered today; TikTok landed in Creator Inbox draft)\n"
                    f"- **Slot:** `{slot_label}`\n"
                    f"- **Previous delivery:** `{updated_at}`\n"
                    "- **Override:** Trigger `workflow_dispatch` with `force: true` to re-render and re-publish.\n\n"
                )
    elif skip:
        completed_at = str(
            existing.get("completed_at") or existing.get("updated_at") or "earlier today"
        )
        print(
            f"⏭️ Slot {slot_label} already completed at "
            f"{completed_at}; skipping render and publish (pass force=true to override)."
        )
        if step_summary and str(step_summary).strip():
            with open(step_summary, "a", encoding="utf-8") as f:
                f.write(
                    "### Publishing Slot Deduplication\n\n"
                    f"- **Status:** Skipped (already completed today)\n"
                    f"- **Slot:** `{slot_label}`\n"
                    f"- **Previous completion:** `{completed_at}`\n"
                    "- **Override:** Trigger `workflow_dispatch` with `force: true` to re-render and re-publish.\n\n"
                )
    elif already_completed and force_flag:
        print(
            f"⚡ Slot {slot_label} already completed today, "
            "but force=true was requested; proceeding with publish."
        )
    elif already_completed and dry_run_flag:
        print(
            f"🧪 Slot {slot_label} already completed today, "
            "but dry_run=true was requested; proceeding with dry run."
        )
    elif is_partial and not force_flag and not dry_run_flag:
        skipped_names = [p for p in SLOT_PLATFORMS if skip_platforms[p]]
        retry_names = [p for p in SLOT_PLATFORMS if not skip_platforms[p]]
        print(
            f"🔁 Slot {slot_label} is partial; "
            f"skipping completed platforms {skipped_names or '[]'}, retrying {retry_names}."
        )
        if step_summary and str(step_summary).strip():
            with open(step_summary, "a", encoding="utf-8") as f:
                f.write(
                    "### Publishing Slot Partial Retry\n\n"
                    f"- **Status:** Partial retry\n"
                    f"- **Slot:** `{slot_label}`\n"
                    f"- **Skipping completed platforms:** `{', '.join(skipped_names) or 'none'}`\n"
                    f"- **Retrying platforms:** `{', '.join(retry_names) or 'none'}`\n\n"
                )
    elif is_partial and force_flag:
        print(
            f"⚡ Slot {slot_label} is partial, "
            "but force=true was requested; clearing per-platform skips and running all platforms."
        )
    else:
        print(f"✅ Slot {slot_label} not yet completed; proceeding.")

    if github_output and str(github_output).strip():
        with open(github_output, "a", encoding="utf-8") as f:
            f.write(f"skip={'true' if skip else 'false'}\n")
            for p in SLOT_PLATFORMS:
                f.write(f"skip_{p}={'true' if skip_platforms[p] else 'false'}\n")
            f.write(f"utc_date={resolved_date}\n")
            f.write(f"slot_key={slot_key}\n")

    return {
        "skip": skip,
        "skip_youtube": skip_platforms["youtube"],
        "skip_instagram": skip_platforms["instagram"],
        "skip_tiktok": skip_platforms["tiktok"],
        "utc_date": resolved_date,
        "slot_key": slot_key,
        "already_completed": already_completed,
    }


def record_slot_completion(
    mode: str,
    lang: str = "en",
    *,
    game: str | None = None,
    utc_date: str | None = None,
    run_id: str | None = None,
    event_name: str | None = None,
    trigger_source: str | None = None,
    outcome_json: str | None = None,
    force: bool | str = False,
    private_dir: str | None = None,
    repo_dir: str = BASE_DIR,
    github_output: str | None = None,
) -> dict:
    """
    Records a completed or partial `(utc_date, mode, lang[, game])` publishing slot in
    `private/shorts_slot_ledger.json`. Never stores tokens or secrets.
    """
    if private_dir is None:
        private_dir = os.path.join(repo_dir, "private")
    os.makedirs(private_dir, exist_ok=True)

    resolved_date = (
        str(utc_date).strip()
        if utc_date and str(utc_date).strip()
        else datetime.datetime.now(datetime.UTC).strftime("%Y-%m-%d")
    )
    norm_mode = str(mode or "auto").strip().lower() or "auto"
    norm_lang = _normalize_slot_lang(lang)
    norm_game = str(game or "").strip().lower()
    slot_key = _format_slot_key(resolved_date, norm_mode, norm_lang, norm_game)
    slot_label = _format_slot_label(resolved_date, norm_mode, norm_lang, norm_game)
    now_iso = datetime.datetime.now(datetime.UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    force_flag = _parse_bool_flag(force)
    norm_trigger_source = str(trigger_source or "").strip().lower()

    ledger = _load_slot_ledger(private_dir)
    existing = ledger.get(slot_key)

    # Legacy binary completion mode when --outcome-json is not provided
    if not outcome_json or not str(outcome_json).strip():
        entry: dict = {
            "utc_date": resolved_date,
            "mode": norm_mode,
            "lang": norm_lang,
            "status": "completed",
            "completed_at": now_iso,
        }
        if norm_game:
            entry["game"] = norm_game
        if run_id and str(run_id).strip():
            entry["run_id"] = str(run_id).strip()
        if event_name and str(event_name).strip():
            entry["event_name"] = str(event_name).strip()
        if norm_trigger_source:
            entry["trigger_source"] = norm_trigger_source

        ledger[slot_key] = entry
        ledger_path = os.path.join(private_dir, SLOT_LEDGER_FILENAME)
        with open(ledger_path, "w", encoding="utf-8") as f:
            json.dump(ledger, f, indent=2, sort_keys=True, ensure_ascii=False)
            f.write("\n")

        print(f"📝 Recorded completed slot {slot_label} in {SLOT_LEDGER_FILENAME}.")
        if github_output and str(github_output).strip():
            with open(github_output, "a", encoding="utf-8") as f:
                f.write("slot_status=completed\n")
                f.write("instagram_succeeded=true\n")
        return entry

    outcome_path = str(outcome_json).strip()
    if not os.path.isfile(outcome_path) or os.path.islink(outcome_path):
        print(
            f"⚠️ Publisher outcome JSON not found at '{outcome_path}'; "
            f"skipping slot ledger update for {slot_label}.",
            file=sys.stderr,
        )
        if github_output and str(github_output).strip():
            with open(github_output, "a", encoding="utf-8") as f:
                f.write("slot_status=\n")
                f.write("instagram_succeeded=false\n")
        return dict(existing) if isinstance(existing, dict) else {}

    try:
        with open(outcome_path, encoding="utf-8") as f:
            outcome_data = json.load(f)
    except Exception as exc:
        print(
            f"⚠️ Failed to parse publisher outcome JSON at '{outcome_path}': {exc}; "
            f"skipping slot ledger update.",
            file=sys.stderr,
        )
        if github_output and str(github_output).strip():
            with open(github_output, "a", encoding="utf-8") as f:
                f.write("slot_status=\n")
                f.write("instagram_succeeded=false\n")
        return dict(existing) if isinstance(existing, dict) else {}

    if not isinstance(outcome_data, dict):
        if github_output and str(github_output).strip():
            with open(github_output, "a", encoding="utf-8") as f:
                f.write("slot_status=\n")
                f.write("instagram_succeeded=false\n")
        return dict(existing) if isinstance(existing, dict) else {}

    raw_platforms = outcome_data.get("platforms")
    if not isinstance(raw_platforms, dict):
        raw_platforms = {}
    has_failures = bool(outcome_data.get("has_failures", False))

    incoming_platforms: dict[str, dict[str, str]] = {}
    for platform in SLOT_PLATFORMS:
        p_raw = raw_platforms.get(platform)
        if not isinstance(p_raw, dict):
            continue
        p_status = str(p_raw.get("status") or "").strip().lower()
        if p_status not in _PLATFORM_STATUS_RANK:
            continue
        p_entry: dict[str, str] = {"status": p_status}
        if p_status == "completed":
            p_entry["completed_at"] = now_iso
        else:
            p_entry["updated_at"] = now_iso
            p_reason = str(p_raw.get("reason") or p_raw.get("classification") or "").strip().lower()
            if (
                p_status in ("skipped", "failed", "draft_only")
                and p_reason
                and re.fullmatch(r"[a-z0-9_]{1,64}", p_reason)
            ):
                p_entry["reason"] = p_reason
        if run_id and str(run_id).strip():
            p_entry["run_id"] = str(run_id).strip()
        incoming_platforms[platform] = p_entry

    if force_flag or not isinstance(existing, dict):
        final_platforms: dict[str, dict] = incoming_platforms
    else:
        prior_platforms = _extract_platform_map(existing)
        final_platforms = {}
        for platform in sorted(set(prior_platforms) | set(incoming_platforms)):
            in_prior = platform in prior_platforms
            in_incoming = platform in incoming_platforms
            if in_prior and not in_incoming:
                final_platforms[platform] = dict(prior_platforms[platform])
            elif in_incoming and not in_prior:
                final_platforms[platform] = dict(incoming_platforms[platform])
            else:
                prior_p = prior_platforms[platform]
                inc_p = incoming_platforms[platform]
                if _platform_entry_sort_key(inc_p) >= _platform_entry_sort_key(prior_p):
                    final_platforms[platform] = dict(inc_p)
                else:
                    final_platforms[platform] = dict(prior_p)

    any_retryable = any(_platform_requires_retry(p_val) for p_val in final_platforms.values())
    any_draft_only = any(p_val.get("status") == "draft_only" for p_val in final_platforms.values())
    if has_failures or any_retryable:
        slot_status = "partial"
    elif any_draft_only:
        slot_status = "draft_only"
    else:
        slot_status = "completed"

    entry = {
        "utc_date": resolved_date,
        "mode": norm_mode,
        "lang": norm_lang,
        "status": slot_status,
        "updated_at": now_iso,
        "platforms": final_platforms,
    }
    if norm_game:
        entry["game"] = norm_game
    if slot_status == "completed":
        entry["completed_at"] = now_iso
    if run_id and str(run_id).strip():
        entry["run_id"] = str(run_id).strip()
    if event_name and str(event_name).strip():
        entry["event_name"] = str(event_name).strip()
    if norm_trigger_source:
        entry["trigger_source"] = norm_trigger_source

    ledger[slot_key] = entry
    ledger_path = os.path.join(private_dir, SLOT_LEDGER_FILENAME)
    with open(ledger_path, "w", encoding="utf-8") as f:
        json.dump(ledger, f, indent=2, sort_keys=True, ensure_ascii=False)
        f.write("\n")

    print(f"📝 Recorded {slot_status} slot {slot_label} in {SLOT_LEDGER_FILENAME}.")
    if github_output and str(github_output).strip():
        ig_succeeded = final_platforms.get("instagram", {}).get("status") == "completed"
        with open(github_output, "a", encoding="utf-8") as f:
            f.write(f"slot_status={slot_status}\n")
            f.write(f"instagram_succeeded={'true' if ig_succeeded else 'false'}\n")
    return entry


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="CI automation state & TikTok secret sync tool.")
    subparsers = parser.add_subparsers(dest="command", required=True)

    restore_p = subparsers.add_parser(
        "restore", help="Restore allowlisted state files from branch."
    )
    restore_p.add_argument("--repo-dir", default=BASE_DIR)
    restore_p.add_argument("--private-dir", default=None)
    restore_p.add_argument("--remote", default=DEFAULT_REMOTE)
    restore_p.add_argument("--branch", default=DEFAULT_BRANCH)

    save_p = subparsers.add_parser("save", help="Save allowlisted state files to orphan branch.")
    save_p.add_argument("--repo-dir", default=BASE_DIR)
    save_p.add_argument("--private-dir", default=None)
    save_p.add_argument("--remote", default=DEFAULT_REMOTE)
    save_p.add_argument("--branch", default=DEFAULT_BRANCH)
    save_p.add_argument("--workflow", default="ci")
    save_p.add_argument("--max-retries", type=int, default=5)

    hash_p = subparsers.add_parser(
        "record-tiktok-hash", help="Record baseline SHA-256 fingerprint of tiktok_config.json."
    )
    hash_p.add_argument("--hash-file", required=True)
    hash_p.add_argument("--config-path", default=None)
    hash_p.add_argument("--repo-dir", default=BASE_DIR)

    sync_p = subparsers.add_parser(
        "sync-tiktok-secret", help="Update TIKTOK_CONFIG secret if tiktok_config.json changed."
    )
    sync_p.add_argument("--hash-file", required=True)
    sync_p.add_argument("--config-path", default=None)
    sync_p.add_argument("--repo-dir", default=BASE_DIR)
    sync_p.add_argument("--secret-name", default="TIKTOK_CONFIG")
    sync_p.add_argument("--repo", default=None)

    logs_p = subparsers.add_parser(
        "sanitize-logs",
        help="Copy and redact private/*.log and diagnostic logs for CI artifact upload.",
    )
    logs_p.add_argument("--output-dir", required=True)
    logs_p.add_argument("--private-dir", default=None)
    logs_p.add_argument("--diag-dir", default=None)
    logs_p.add_argument("--repo-dir", default=BASE_DIR)

    check_slot_p = subparsers.add_parser(
        "check-slot",
        help="Check whether (utc_date, mode, lang[, game]) already succeeded in shorts_slot_ledger.json.",
    )
    check_slot_p.add_argument("--mode", required=True)
    check_slot_p.add_argument("--lang", default="en")
    check_slot_p.add_argument("--game", default="")
    check_slot_p.add_argument("--utc-date", default=None)
    check_slot_p.add_argument("--force", default="false")
    check_slot_p.add_argument("--dry-run", default="false")
    check_slot_p.add_argument("--private-dir", default=None)
    check_slot_p.add_argument("--repo-dir", default=BASE_DIR)
    check_slot_p.add_argument("--github-output", default=None)
    check_slot_p.add_argument("--step-summary", default=None)

    record_slot_p = subparsers.add_parser(
        "record-slot",
        help="Record a completed or partial (utc_date, mode, lang[, game]) slot in shorts_slot_ledger.json.",
    )
    record_slot_p.add_argument("--mode", required=True)
    record_slot_p.add_argument("--lang", default="en")
    record_slot_p.add_argument("--game", default="")
    record_slot_p.add_argument("--utc-date", default=None)
    record_slot_p.add_argument("--run-id", default=None)
    record_slot_p.add_argument("--event-name", default=None)
    record_slot_p.add_argument("--trigger-source", default=None)
    record_slot_p.add_argument("--outcome-json", default=None)
    record_slot_p.add_argument("--force", default="false")
    record_slot_p.add_argument("--private-dir", default=None)
    record_slot_p.add_argument("--repo-dir", default=BASE_DIR)
    record_slot_p.add_argument("--github-output", default=None)

    args = parser.parse_args(argv)

    if args.command == "restore":
        restore_state(
            repo_dir=args.repo_dir,
            private_dir=args.private_dir,
            remote=args.remote,
            branch=args.branch,
        )
        return 0
    if args.command == "save":
        save_state(
            repo_dir=args.repo_dir,
            private_dir=args.private_dir,
            remote=args.remote,
            branch=args.branch,
            workflow=args.workflow,
            max_retries=args.max_retries,
        )
        return 0
    if args.command == "record-tiktok-hash":
        record_tiktok_hash(
            hash_file=args.hash_file,
            config_path=args.config_path,
            repo_dir=args.repo_dir,
        )
        return 0
    if args.command == "sync-tiktok-secret":
        sync_tiktok_secret(
            hash_file=args.hash_file,
            config_path=args.config_path,
            repo_dir=args.repo_dir,
            secret_name=args.secret_name,
            repo=args.repo,
        )
        return 0
    if args.command == "sanitize-logs":
        sanitize_failure_logs(
            output_dir=args.output_dir,
            private_dir=args.private_dir,
            diag_dir=args.diag_dir,
            repo_dir=args.repo_dir,
        )
        return 0
    if args.command == "check-slot":
        check_slot_ledger(
            mode=args.mode,
            lang=args.lang,
            game=args.game,
            utc_date=args.utc_date,
            force=args.force,
            dry_run=args.dry_run,
            private_dir=args.private_dir,
            repo_dir=args.repo_dir,
            github_output=args.github_output,
            step_summary=args.step_summary,
        )
        return 0
    if args.command == "record-slot":
        record_slot_completion(
            mode=args.mode,
            lang=args.lang,
            game=args.game,
            utc_date=args.utc_date,
            run_id=args.run_id,
            event_name=args.event_name,
            trigger_source=args.trigger_source,
            outcome_json=args.outcome_json,
            force=args.force,
            private_dir=args.private_dir,
            repo_dir=args.repo_dir,
            github_output=args.github_output,
        )
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(main())
