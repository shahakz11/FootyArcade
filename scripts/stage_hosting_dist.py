#!/usr/bin/env python3
"""Stage allowlisted public web assets into dist/ for Firebase Hosting.

Removes any prior dist/ directory, copies only explicitly allowlisted public
root files and asset directories (excluding dotfiles and OS metadata), and
runs a verification pass to ensure all required public routes exist and no
internal or forbidden files leak into the deployment bundle.

Uses only the Python 3.10+ standard library.
"""

from __future__ import annotations

import argparse
from datetime import date, datetime, UTC
import hashlib
from html.parser import HTMLParser
import json
import os
import re
import shutil
import struct
import sys
import xml.etree.ElementTree as ET
from pathlib import Path
from collections.abc import Iterable
from urllib.parse import urljoin, urlparse

REPO_ROOT = Path(__file__).resolve().parent.parent

# Explicit allowlist of public root files served from Firebase Hosting.
# Includes the 12 core root files plus about.html, contact.html (sitemap.xml)
# and offline.html (sw.js precache fallback).
ALLOWED_ROOT_FILES: tuple[str, ...] = (
    "index.html",
    "404.html",
    "about.html",
    "contact.html",
    "report-bug.html",
    "offline.html",
    "privacy.html",
    "terms.html",
    "marketing.html",
    "games.json",
    "manifest.json",
    "sw.js",
    "favicon.ico",
    "robots.txt",
    "sitemap.xml",
    "sitemap-core.xml",
    "sitemap-archive.xml",
    "llms.txt",
    "llms-full.txt",
)

# Explicit allowlist of public top-level directories served from Firebase Hosting.
# Includes games/, es/, and assets/ plus leagues/, guides/, trivia/, and answers/ (sitemap.xml & robots.txt).
ALLOWED_PUBLIC_DIRS: tuple[str, ...] = (
    "games",
    "es",
    "pt",
    "assets",
    "leagues",
    "guides",
    "trivia",
    "answers",
    "clubs",
    "nations",
    "awards",
    "play",
)

# Explicit allowlist of public subdirectories inside assets/ served from Firebase Hosting.
# Excludes non-web media directories such as assets/broll/, assets/avatar_clips/,
# assets/audio/, assets/players/, assets/fonts/, assets/map/, and assets/portraits/.
ALLOWED_ASSET_SUBDIRS: tuple[str, ...] = (
    "badges",
    "marketing",
    "og",
    "pwa",
)

# Explicit allowlist of root image file extensions inside assets/.
# Excludes non-web media files such as assets/preview_short.mp4.
ALLOWED_ASSET_ROOT_EXTENSIONS: frozenset[str] = frozenset(
    {
        ".png",
        ".jpg",
        ".jpeg",
        ".webp",
        ".svg",
        ".ico",
        ".gif",
        ".avif",
    }
)

# Explicit allowlist of compressed web image extensions inside assets/marketing/.
# Prevents uncompressed social/source PNGs from inflating Firebase Hosting deploys.
ALLOWED_MARKETING_ASSET_EXTENSIONS: frozenset[str] = frozenset(
    {
        ".webp",
        ".avif",
        ".svg",
    }
)

# Default byte-size ceiling for the staged dist/ directory (120 MiB, accounting for
# rolling _d1..d7.html pages, 90-day answer archives, 109 trilingual league-mode packs
# including 42 CONMEBOL Brasileirão & Copa Libertadores pages, 116 entity hubs, 154 OG cards,
# PT-BR localized pages & homepage GEO parity, and EN/ES/PT PWA screenshots).
MAX_DIST_BYTES: int = 120 * 1024 * 1024
# Non-blocking early warning thresholds for staged dist/ utilization against MAX_DIST_BYTES.
WARN_DIST_RATIO: float = 0.85
HIGH_DIST_RATIO: float = 0.90

# Explicit allowlist of runtime keys preserved when staging dist/games.json.
# Strips build-only SEO, FAQ, how-to, and compiler metadata from the public payload.
ALLOWED_RUNTIME_GAMES_JSON_KEYS: frozenset[str] = frozenset(
    {
        # Active lobby & shared UI runtime keys
        "id",
        "category",
        "name",
        "name_es",
        "name_pt",
        "description",
        "description_es",
        "description_pt",
        "link",
        "link_es",
        "link_pt",
        "icon",
        "accentHex",
        "initialLives",
        "livesLabel",
        "livesLabel_es",
        "livesLabel_pt",
        "launchDate",
        "cycleDays",
        # Optional runtime & staging flags
        "active",
        "status",
        "isNew",
        "puzzleNum",
        "supportsPassAndPlay",
    }
)

# Byte-size ceiling for the staged runtime dist/games.json catalog (16 KiB).
MAX_STAGED_GAMES_JSON_BYTES: int = 16 * 1024

# Explicitly allowlisted subdirectory inside games/ for published puzzle JSON archives.
PUZZLES_ARCHIVE_SUBDIR: str = "games/puzzles"
# Rolling retention window (in days) for staged games/puzzles/{gameId}/p{N}.json files,
# matching DATED_ARCHIVE_RETENTION_DAYS (90) for dated answer hubs.
PUZZLE_ARCHIVE_RETENTION_DAYS: int = 90
# Explicitly allowlisted subdirectory inside games/ for static League Mode JSON packs.
LEAGUE_PACKS_SUBDIR: str = "games/league-packs"
EXPECTED_LEAGUE_PACK_COUNT: int = 115
# Byte-size and file-count budgets for staged games/league-packs/ (chunked packs + shared pools).
MAX_LEAGUE_PACKS_BYTES: int = 17_500_000
MAX_LEAGUE_PACKS_FILES: int = 1000
DEFAULT_LAUNCH_DATE: str = "2026-07-27"

# Extensions that must never appear in the staged hosting bundle.
FORBIDDEN_EXTENSIONS: frozenset[str] = frozenset(
    {
        ".py",
        ".pyc",
        ".ipynb",
        ".csv",
        ".md",
        ".pkl",
        ".command",
        ".yml",
        ".bak",
        ".mp4",
        ".mov",
        ".webm",
        ".mp3",
        ".wav",
        ".m4a",
        ".aac",
        ".ogg",
        ".ttf",
        ".otf",
    }
)

# OS metadata and cache names to skip while copying and reject during verification.
IGNORED_METADATA_NAMES: frozenset[str] = frozenset(
    {
        ".DS_Store",
        "Thumbs.db",
        "Desktop.ini",
        "__pycache__",
    }
)


# Unminified shared runtime source files kept in games/ for tests & Tailwind scanning
# but excluded from Firebase Hosting dist/ in favor of their .min.{js,css} siblings.
EXCLUDED_GAMES_SOURCE_FILES: frozenset[str] = frozenset(
    {
        "footy-ui.js",
        "footy-shell.js",
        "footy-i18n.js",
        "footy-ui.css",
        "footy-lobby-critical.css",
        "footy-ui-deferred.css",
        "footy-lobby-deferred.css",
        "footy-gameplay-deferred.css",
        "footy-lobby.js",
        "footy-permalink.js",
        "footy-league-mode.js",
        "footy-league-hub.js",
        "footy-engine-kit.js",
        "footy-top10-engine.js",
        "footy-consent-init.js",
        "footy-route-prefetch.js",
        "footy-pass-and-play.js",
        "footy-sfx.js",
    }
)


_PROTECTED_HTML_BLOCKS_RE = re.compile(
    r"(<script\b[^>]*>.*?</script>|<style\b[^>]*>.*?</style>|<pre\b[^>]*>.*?</pre>|<textarea\b[^>]*>.*?</textarea>)",
    re.IGNORECASE | re.DOTALL,
)
_NAME_POOL_ID_RE = re.compile(r"\b(pc_names_[A-Za-z0-9_-]+)\b")


def _is_hidden_or_metadata(name: str) -> bool:
    return name.startswith(".") or name in IGNORED_METADATA_NAMES


def _compact_html_whitespace(html_text: str) -> str:
    """Remove leading indentation and blank lines outside <script>, <style>, <pre>, and <textarea>."""
    parts = _PROTECTED_HTML_BLOCKS_RE.split(html_text)
    out: list[str] = []
    last_idx = len(parts) - 1
    for idx, part in enumerate(parts):
        if idx % 2 == 1:
            out.append(part)
            continue
        if not part:
            continue
        leading_nl = "\n" if idx > 0 and part.lstrip(" \t").startswith(("\n", "\r")) else ""
        trailing_nl = "\n" if idx < last_idx and part.rstrip(" \t").endswith(("\n", "\r")) else ""
        compacted_lines = [
            stripped
            for raw_line in part.splitlines()
            if (stripped := raw_line.lstrip(" \t")) and stripped.strip()
        ]
        if compacted_lines:
            out.append(f"{leading_nl}{'\n'.join(compacted_lines)}{trailing_nl}")
        elif leading_nl or trailing_nl:
            out.append("\n")
    return "".join(out)


def _stage_copy_file(src: str | Path, dst: str | Path) -> str:
    """Copy a file into dist/, compacting safe HTML whitespace for .html files."""
    src_path = Path(src)
    dst_path = Path(dst)
    if src_path.suffix.lower() == ".html":
        html_text = src_path.read_text(encoding="utf-8")
        dst_path.write_text(_compact_html_whitespace(html_text), encoding="utf-8")
        return str(dst_path)
    return str(shutil.copy2(src_path, dst_path))


_PUZZLE_JSON_FILE_RE = re.compile(r"p(\d+)\.json")


def _compute_puzzle_retention_min(
    today_puzzle_num: int,
    retention_days: int | None = PUZZLE_ARCHIVE_RETENTION_DAYS,
) -> int:
    """Return the minimum retained 1-based puzzle number for a game's rolling archive window."""
    if today_puzzle_num < 1 or retention_days is None or retention_days <= 0:
        return 1
    return max(1, today_puzzle_num - retention_days)


def _load_puzzle_retention_bounds(
    repo_root: Path,
    *,
    today_date: date | None = None,
    retention_days: int | None = PUZZLE_ARCHIVE_RETENTION_DAYS,
) -> dict[str, int]:
    """Compute per-game minimum retained puzzle numbers from repo_root/games.json."""
    if retention_days is None or retention_days <= 0:
        return {}
    games_json_path = repo_root / "games.json"
    if not games_json_path.is_file():
        return {}
    try:
        games_data = json.loads(games_json_path.read_text(encoding="utf-8"))
    except (OSError, ValueError, json.JSONDecodeError):
        return {}
    if not isinstance(games_data, list):
        return {}

    bounds: dict[str, int] = {}
    for entry in games_data:
        if not isinstance(entry, dict) or not entry.get("id"):
            continue
        today_num = _compute_live_today_puzzle_num(entry, today_date=today_date)
        min_retained = _compute_puzzle_retention_min(today_num, retention_days=retention_days)
        if min_retained > 1:
            bounds[str(entry["id"])] = min_retained
    return bounds


def _make_copy_ignore(
    games_root: Path,
    puzzle_retention_mins: dict[str, int] | None = None,
):
    pools_root = (games_root / "pools").resolve()
    puzzles_root = (games_root / "puzzles").resolve()
    retention_mins = puzzle_retention_mins or {}

    def _copy_ignore(directory: str, names: list[str]) -> set[str]:
        ignored = {name for name in names if _is_hidden_or_metadata(name)}
        resolved_dir = Path(directory).resolve()
        if resolved_dir == games_root:
            ignored.update(name for name in names if name in EXCLUDED_GAMES_SOURCE_FILES)
        elif resolved_dir == pools_root:
            ignored.update(
                name
                for name in names
                if name.startswith("pc_names_") and name.lower().endswith(".json")
            )
        elif resolved_dir.parent == puzzles_root and resolved_dir.name in retention_mins:
            min_retained = retention_mins[resolved_dir.name]
            for name in names:
                m = _PUZZLE_JSON_FILE_RE.fullmatch(name)
                if m and int(m.group(1)) < min_retained:
                    ignored.add(name)
        return ignored

    return _copy_ignore


def _collect_referenced_name_pools(dist_dir: Path) -> dict[str, set[str]]:
    """Collect all pc_names_* pool IDs referenced by staged puzzles, league packs, or compiled game HTML."""
    referenced: dict[str, set[str]] = {}

    def _scan_file(file_path: Path) -> None:
        try:
            text = file_path.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            return
        if "pc_names_" not in text:
            return
        rel = file_path.relative_to(dist_dir).as_posix()
        for pool_id in set(_NAME_POOL_ID_RE.findall(text)):
            referenced.setdefault(pool_id, set()).add(rel)

    for json_root in (dist_dir / PUZZLES_ARCHIVE_SUBDIR, dist_dir / LEAGUE_PACKS_SUBDIR):
        if json_root.is_dir():
            for json_file in sorted(json_root.rglob("*.json")):
                if json_file.is_file():
                    _scan_file(json_file)

    game_html_dirs: list[Path] = []
    if (dist_dir / "games").is_dir():
        game_html_dirs.append(dist_dir / "games")
    for entry in sorted(dist_dir.iterdir(), key=lambda p: p.name):
        if entry.is_dir() and entry.name != "games":
            nested_games = entry / "games"
            if nested_games.is_dir():
                game_html_dirs.append(nested_games)

    for html_dir in game_html_dirs:
        for html_file in sorted(html_dir.glob("*.html")):
            if html_file.is_file():
                _scan_file(html_file)

    return referenced


def _stage_referenced_name_pools(repo_root: Path, target_dir: Path) -> None:
    """Copy only pc_names_*.json pool files referenced by staged puzzles, league packs, or game HTML."""
    src_pools_dir = repo_root / "games" / "pools"
    if not src_pools_dir.is_dir():
        return

    referenced = _collect_referenced_name_pools(target_dir)
    dst_pools_dir = target_dir / "games" / "pools"
    if referenced:
        dst_pools_dir.mkdir(parents=True, exist_ok=True)
        for pool_id in sorted(referenced):
            src_pool = src_pools_dir / f"{pool_id}.json"
            if src_pool.is_file():
                shutil.copy2(src_pool, dst_pools_dir / src_pool.name)
    elif dst_pools_dir.is_dir() and not any(dst_pools_dir.iterdir()):
        dst_pools_dir.rmdir()


def _verify_games_pools_dir(dist_dir: Path) -> tuple[list[str], int]:
    """Verify every referenced pc_names_*.json pool exists in dist/games/pools/ and zero orphans are staged."""
    errors: list[str] = []
    referenced = _collect_referenced_name_pools(dist_dir)
    pools_dir = dist_dir / "games" / "pools"

    for pool_id in sorted(referenced):
        pool_path = pools_dir / f"{pool_id}.json"
        if not pool_path.is_file():
            sample_refs = ", ".join(sorted(referenced[pool_id])[:3])
            errors.append(
                f"Missing referenced name pool 'games/pools/{pool_id}.json' (referenced by {sample_refs})"
            )

    staged_pools = 0
    if pools_dir.is_dir():
        for pool_file in sorted(pools_dir.iterdir(), key=lambda p: p.name):
            if _is_hidden_or_metadata(pool_file.name):
                continue
            if (
                pool_file.is_file()
                and pool_file.name.startswith("pc_names_")
                and pool_file.suffix.lower() == ".json"
            ):
                staged_pools += 1
                if pool_file.stem not in referenced:
                    errors.append(
                        f"Unreferenced orphan name pool staged in dist/: games/pools/{pool_file.name}"
                    )

    return errors, staged_pools


def evaluate_dist_utilization(
    total_bytes: int,
    max_dist_bytes: int | None = MAX_DIST_BYTES,
    *,
    warn_ratio: float = WARN_DIST_RATIO,
    high_ratio: float = HIGH_DIST_RATIO,
) -> tuple[str | None, str | None]:
    """Evaluate staged dist/ utilization against non-blocking warning thresholds."""
    if max_dist_bytes is None or max_dist_bytes <= 0:
        return None, None
    ratio = total_bytes / max_dist_bytes
    pct = ratio * 100.0
    actual_mib = total_bytes / (1024 * 1024)
    limit_mib = max_dist_bytes / (1024 * 1024)
    headroom_mib = (max_dist_bytes - total_bytes) / (1024 * 1024)
    if ratio >= high_ratio:
        return (
            "HIGH",
            f"[stage_hosting_dist] WARNING (HIGH >= {high_ratio * 100:.0f}%): "
            f"staged dist/ utilization is {pct:.2f}% ({actual_mib:.2f} / {limit_mib:.2f} MiB; "
            f"{headroom_mib:.2f} MiB headroom remaining)",
        )
    if ratio >= warn_ratio:
        return (
            "WARN",
            f"[stage_hosting_dist] WARNING (>= {warn_ratio * 100:.0f}%): "
            f"staged dist/ utilization is {pct:.2f}% ({actual_mib:.2f} / {limit_mib:.2f} MiB; "
            f"{headroom_mib:.2f} MiB headroom remaining)",
        )
    return None, None


def format_dist_dir_breakdown(
    dir_bytes: dict[str, int],
    total_bytes: int,
    max_dist_bytes: int | None = MAX_DIST_BYTES,
) -> str:
    """Format a sorted per-directory byte breakdown summary for staged dist/."""
    total_mib = total_bytes / (1024 * 1024)
    if max_dist_bytes is not None and max_dist_bytes > 0:
        limit_mib = max_dist_bytes / (1024 * 1024)
        pct = (total_bytes / max_dist_bytes) * 100.0
        header = (
            f"[stage_hosting_dist] Directory breakdown "
            f"({total_mib:.2f} MiB / {limit_mib:.2f} MiB = {pct:.2f}%):"
        )
    else:
        header = f"[stage_hosting_dist] Directory breakdown ({total_mib:.2f} MiB):"

    lines = [header]
    for label, size in sorted(dir_bytes.items(), key=lambda item: (-item[1], item[0])):
        size_mib = size / (1024 * 1024)
        share_pct = (size / total_bytes * 100.0) if total_bytes > 0 else 0.0
        lines.append(f"  - {label}: {size_mib:.2f} MiB ({size:,} bytes, {share_pct:.1f}%)")
    return "\n".join(lines)


def _stage_assets_dir(
    src_assets: Path,
    dst_assets: Path,
    copy_ignore,
    allowed_asset_subdirs: Iterable[str] = ALLOWED_ASSET_SUBDIRS,
    allowed_asset_root_extensions: frozenset[str] = ALLOWED_ASSET_ROOT_EXTENSIONS,
    allowed_marketing_extensions: frozenset[str] = ALLOWED_MARKETING_ASSET_EXTENSIONS,
) -> list[str]:
    """Copy only allowlisted root image files and subdirectories from assets/."""
    dst_assets.mkdir(parents=True, exist_ok=True)
    missing: list[str] = []

    for entry in sorted(src_assets.iterdir(), key=lambda p: p.name):
        if _is_hidden_or_metadata(entry.name):
            continue
        if entry.is_file() and entry.suffix.lower() in allowed_asset_root_extensions:
            shutil.copy2(entry, dst_assets / entry.name)

    def _marketing_copy_ignore(directory: str, names: list[str]) -> set[str]:
        ignored = set(copy_ignore(directory, names))
        dir_path = Path(directory)
        for name in names:
            if name in ignored:
                continue
            candidate = dir_path / name
            if candidate.is_file() and candidate.suffix.lower() not in allowed_marketing_extensions:
                ignored.add(name)
        return ignored

    for subdir in allowed_asset_subdirs:
        src_sub = src_assets / subdir
        if not src_sub.is_dir():
            missing.append(f"assets/{subdir}/")
            continue
        subdir_ignore = _marketing_copy_ignore if subdir == "marketing" else copy_ignore
        shutil.copytree(src_sub, dst_assets / subdir, ignore=subdir_ignore)

    return missing


def _stage_games_json(
    src_path: Path,
    dst_path: Path,
    allowed_keys: frozenset[str] = ALLOWED_RUNTIME_GAMES_JSON_KEYS,
) -> None:
    """Filter source games.json to allowlisted runtime keys and write minified UTF-8 JSON."""
    data = json.loads(src_path.read_text(encoding="utf-8"))
    if not isinstance(data, list):
        raise ValueError("games.json must contain a JSON array")

    filtered: list[dict] = []
    for idx, entry in enumerate(data):
        if not isinstance(entry, dict):
            raise ValueError(f"games.json entry at index {idx} must be a JSON object")
        filtered.append({key: value for key, value in entry.items() if key in allowed_keys})

    dst_path.write_text(
        json.dumps(filtered, separators=(",", ":"), ensure_ascii=False),
        encoding="utf-8",
    )


def stage_hosting_dist(
    repo_root: Path = REPO_ROOT,
    dist_dir: Path | None = None,
    *,
    today_date: date | None = None,
    puzzle_archive_retention_days: int | None = PUZZLE_ARCHIVE_RETENTION_DAYS,
) -> Path:
    """Clean and populate dist_dir with only allowlisted public assets."""
    repo_root = Path(repo_root).resolve()
    target_dir = Path(dist_dir).resolve() if dist_dir is not None else repo_root / "dist"

    if target_dir == repo_root:
        raise ValueError("dist_dir must not be the repository root")

    if target_dir.exists():
        shutil.rmtree(target_dir)
    target_dir.mkdir(parents=True, exist_ok=True)

    missing_sources: list[str] = []

    for filename in ALLOWED_ROOT_FILES:
        src = repo_root / filename
        if not src.is_file():
            missing_sources.append(filename)
            continue
        if filename == "games.json":
            _stage_games_json(src, target_dir / filename)
        else:
            _stage_copy_file(src, target_dir / filename)

    puzzle_retention_mins = _load_puzzle_retention_bounds(
        repo_root,
        today_date=today_date,
        retention_days=puzzle_archive_retention_days,
    )
    copy_ignore = _make_copy_ignore(
        (repo_root / "games").resolve(),
        puzzle_retention_mins=puzzle_retention_mins,
    )
    for dirname in ALLOWED_PUBLIC_DIRS:
        src_dir = repo_root / dirname
        if not src_dir.is_dir():
            missing_sources.append(f"{dirname}/")
            continue
        if dirname == "assets":
            missing_sources.extend(_stage_assets_dir(src_dir, target_dir / dirname, copy_ignore))
        else:
            shutil.copytree(
                src_dir,
                target_dir / dirname,
                ignore=copy_ignore,
                copy_function=_stage_copy_file,
            )

    if missing_sources:
        raise FileNotFoundError(
            "Missing required public source path(s): " + ", ".join(sorted(missing_sources))
        )

    _stage_referenced_name_pools(repo_root, target_dir)

    return target_dir


def _extract_sitemap_paths(sitemap_path: Path) -> list[str]:
    tree = ET.parse(sitemap_path)
    root = tree.getroot()
    ns = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}
    paths: list[str] = []
    if root.tag.endswith("sitemapindex"):
        for loc in root.findall("sm:sitemap/sm:loc", ns):
            if not loc.text:
                continue
            parsed = urlparse(loc.text.strip())
            rel = parsed.path.lstrip("/")
            if not rel:
                continue
            paths.append(rel)
            child_path = sitemap_path.parent / rel
            if child_path.is_file():
                paths.extend(_extract_sitemap_paths(child_path))
        return paths
    for loc in root.findall(".//sm:loc", ns):
        if not loc.text:
            continue
        parsed = urlparse(loc.text.strip())
        rel = parsed.path.lstrip("/")
        if not rel or rel.endswith("/"):
            rel = f"{rel}index.html"
        paths.append(rel)
    return paths


def _extract_sw_precache_paths(sw_path: Path) -> list[str]:
    content = sw_path.read_text(encoding="utf-8")
    match = re.search(r"PRECACHE_ASSETS\s*=\s*\[(.*?)\];", content, re.DOTALL)
    if not match:
        return []
    raw_entries = re.findall(r"['\"]([^'\"]+)['\"]", match.group(1))
    paths: list[str] = []
    for entry in raw_entries:
        cleaned = entry.split("?", 1)[0].split("#", 1)[0].strip()
        if cleaned.startswith("http://") or cleaned.startswith("https://"):
            continue
        rel = cleaned.lstrip("./").lstrip("/")
        if not rel or rel.endswith("/"):
            rel = f"{rel}index.html"
        paths.append(rel)
    return paths


def _extract_active_game_paths(games_json_path: Path) -> list[str]:
    data = json.loads(games_json_path.read_text(encoding="utf-8"))
    if not isinstance(data, list):
        raise ValueError("games.json must contain a JSON array")
    paths: list[str] = []
    for entry in data:
        if not isinstance(entry, dict) or entry.get("active") is False:
            continue
        for key in ("link", "link_es", "link_pt"):
            raw = entry.get(key)
            if isinstance(raw, str) and raw.strip():
                rel = raw.strip().lstrip("./").lstrip("/")
                if rel:
                    paths.append(rel)
    return paths


def _compute_live_today_puzzle_num(game_entry: dict, today_date: date | None = None) -> int:
    """Compute today's live monotonic 1-based puzzle number matching schedule_resolver.py and registry.js."""
    if str(REPO_ROOT) not in sys.path:
        sys.path.insert(0, str(REPO_ROOT))
    from scripts.schedule_resolver import resolve_puzzle_ids

    launch_str = str(game_entry.get("launchDate") or DEFAULT_LAUNCH_DATE)
    try:
        launch_dt = date.fromisoformat(launch_str)
    except ValueError:
        launch_dt = date.fromisoformat(DEFAULT_LAUNCH_DATE)
    ref_date = today_date if today_date is not None else datetime.now(UTC).date()
    chrono_pnum, _ = resolve_puzzle_ids(
        ref_date,
        launch_date_str=launch_dt,
        game_id=str(game_entry.get("id") or ""),
        cycle_days=game_entry.get("cycleDays"),
    )
    if chrono_pnum is None:
        return 0
    return chrono_pnum


def _is_active_game_entry(game_entry: dict) -> bool:
    """Return True when a games.json entry represents a live active game (not inactive or coming_soon)."""
    return game_entry.get("active") is not False and game_entry.get("status") != "coming_soon"


def _verify_puzzle_archive_dir(
    dist_dir: Path,
    games_json_path: Path,
    today_date: date | None = None,
    require_puzzle_archive: bool = True,
    retention_days: int | None = PUZZLE_ARCHIVE_RETENTION_DAYS,
) -> tuple[list[str], int]:
    """Verify staged games/puzzles/{gameId}/p{N}.json files are complete within the rolling retention window and contain no future or expired puzzles."""
    puzzles_dir = dist_dir / PUZZLES_ARCHIVE_SUBDIR
    if not puzzles_dir.is_dir():
        if require_puzzle_archive and _has_dated_answer_hub_permalinks(dist_dir):
            return [
                f"Missing required puzzle archive directory in dist/: {PUZZLES_ARCHIVE_SUBDIR}/ "
                "(dated answer hubs link to _p{N}.html permalinks)"
            ], 0
        return [], 0

    errors: list[str] = []
    puzzle_files_checked = 0

    games_by_id: dict[str, dict] = {}
    if games_json_path.is_file():
        try:
            games_data = json.loads(games_json_path.read_text(encoding="utf-8"))
            if isinstance(games_data, list):
                for entry in games_data:
                    if isinstance(entry, dict) and entry.get("id"):
                        games_by_id[str(entry["id"])] = entry
        except (ValueError, json.JSONDecodeError) as exc:
            return [
                f"Cannot validate {PUZZLES_ARCHIVE_SUBDIR}/ due to invalid games.json: {exc}"
            ], 0

    discovered_game_dirs: set[str] = set()
    for entry in sorted(puzzles_dir.iterdir(), key=lambda p: p.name):
        if _is_hidden_or_metadata(entry.name):
            continue
        if not entry.is_dir():
            errors.append(
                f"Unexpected file directly in dist/{PUZZLES_ARCHIVE_SUBDIR}/: {entry.name}"
            )
            continue
        game_id = entry.name
        game_cfg = games_by_id.get(game_id)
        if game_cfg is None:
            errors.append(f"Unknown game directory in dist/{PUZZLES_ARCHIVE_SUBDIR}/: {game_id}/")
            continue

        discovered_game_dirs.add(game_id)
        today_puzzle_num = _compute_live_today_puzzle_num(game_cfg, today_date=today_date)
        min_retained = _compute_puzzle_retention_min(
            today_puzzle_num, retention_days=retention_days
        )
        staged_puzzle_nums: set[int] = set()
        for pfile in sorted(entry.iterdir(), key=lambda p: p.name):
            if _is_hidden_or_metadata(pfile.name):
                continue
            rel = pfile.relative_to(dist_dir).as_posix()
            match = re.fullmatch(r"p(\d+)\.json", pfile.name)
            if not match:
                errors.append(f"Unexpected file in dist/{PUZZLES_ARCHIVE_SUBDIR}/{game_id}/: {rel}")
                continue
            puzzle_num = int(match.group(1))
            puzzle_files_checked += 1
            if puzzle_num < 1:
                errors.append(f"Invalid puzzle number (<1) in staged archive: {rel}")
                continue
            if puzzle_num > today_puzzle_num:
                errors.append(
                    f"Future/unpublished puzzle JSON staged in dist/: {rel} "
                    f"(puzzle #{puzzle_num} > live today puzzle #{today_puzzle_num} for {game_id})"
                )
                continue
            if today_puzzle_num >= 1 and puzzle_num < min_retained:
                errors.append(
                    f"Expired puzzle JSON outside {retention_days}-day retention window staged in dist/: {rel} "
                    f"(puzzle #{puzzle_num} < retention cutoff #{min_retained} for {game_id})"
                )
                continue
            staged_puzzle_nums.add(puzzle_num)
            try:
                payload = json.loads(pfile.read_text(encoding="utf-8"))
            except (ValueError, json.JSONDecodeError) as exc:
                errors.append(f"Invalid JSON in staged puzzle archive {rel}: {exc}")
                continue
            if not isinstance(payload, dict) or "data" not in payload:
                errors.append(f"Malformed puzzle payload (missing 'data') in {rel}")
                continue
            if payload.get("puzzleNum") is not None and int(payload["puzzleNum"]) != puzzle_num:
                errors.append(
                    f"Mismatched puzzleNum in {rel}: payload has {payload.get('puzzleNum')}, filename has {puzzle_num}"
                )

        if _is_active_game_entry(game_cfg) and today_puzzle_num >= 1:
            if today_puzzle_num not in staged_puzzle_nums:
                errors.append(
                    f"Missing today's live puzzle JSON in staged archive: "
                    f"{PUZZLES_ARCHIVE_SUBDIR}/{game_id}/p{today_puzzle_num}.json "
                    f"(live today puzzle #{today_puzzle_num} for {game_id})"
                )
            missing_historical = [
                n for n in range(min_retained, today_puzzle_num) if n not in staged_puzzle_nums
            ]
            if missing_historical:
                sample_paths = ", ".join(
                    f"{PUZZLES_ARCHIVE_SUBDIR}/{game_id}/p{n}.json" for n in missing_historical[:5]
                )
                suffix = ", ..." if len(missing_historical) > 5 else ""
                errors.append(
                    f"Missing {len(missing_historical)} historical puzzle JSON(s) in staged archive "
                    f"for {game_id} (expected contiguous p{min_retained}.json..p{today_puzzle_num}.json): "
                    f"{sample_paths}{suffix}"
                )

    for game_id, game_cfg in sorted(games_by_id.items()):
        if not _is_active_game_entry(game_cfg):
            continue
        today_puzzle_num = _compute_live_today_puzzle_num(game_cfg, today_date=today_date)
        if today_puzzle_num >= 1 and game_id not in discovered_game_dirs:
            min_retained = _compute_puzzle_retention_min(
                today_puzzle_num, retention_days=retention_days
            )
            errors.append(
                f"Missing puzzle archive directory for active game in dist/: "
                f"{PUZZLES_ARCHIVE_SUBDIR}/{game_id}/ "
                f"(expected p{min_retained}.json..p{today_puzzle_num}.json for {game_id})"
            )

    return errors, puzzle_files_checked


def _verify_league_packs_dir(
    dist_dir: Path,
    expected_pack_count: int | None = EXPECTED_LEAGUE_PACK_COUNT,
    max_bytes: int | None = MAX_LEAGUE_PACKS_BYTES,
    max_files: int | None = MAX_LEAGUE_PACKS_FILES,
) -> tuple[list[str], int]:
    """Verify staged games/league-packs/{league}/{gameId}/ manifests, chunks, and _pools/."""
    packs_dir = dist_dir / LEAGUE_PACKS_SUBDIR
    if not packs_dir.is_dir():
        if (dist_dir / "games" / "footy-league-mode.min.js").is_file():
            return [f"Missing required league packs directory in dist/: {LEAGUE_PACKS_SUBDIR}/"], 0
        return [], 0

    errors: list[str] = []
    pack_dirs_checked = 0
    total_pack_bytes = 0
    total_pack_files = 0
    available_pools: set[str] = set()
    referenced_pools: list[tuple[str, str]] = []

    pools_dir = packs_dir / "_pools"
    if pools_dir.is_dir():
        for pool_file in sorted(pools_dir.iterdir(), key=lambda p: p.name):
            if _is_hidden_or_metadata(pool_file.name):
                continue
            rel = pool_file.relative_to(dist_dir).as_posix()
            if not pool_file.is_file() or pool_file.suffix.lower() != ".json":
                errors.append(f"Unexpected entry in dist/{LEAGUE_PACKS_SUBDIR}/_pools/: {rel}")
                continue
            total_pack_files += 1
            total_pack_bytes += pool_file.stat().st_size
            try:
                pool_payload = json.loads(pool_file.read_text(encoding="utf-8"))
            except (ValueError, json.JSONDecodeError) as exc:
                errors.append(f"Invalid JSON in staged league pool {rel}: {exc}")
                continue
            if isinstance(pool_payload, list):
                valid_pool = len(pool_payload) > 0
            elif isinstance(pool_payload, dict):
                vp = pool_payload.get("valid_players")
                vp_ids = pool_payload.get("valid_player_ids")
                deltas = pool_payload.get("valid_id_deltas")
                custom_ids = pool_payload.get("valid_custom_ids")
                no_id_names = pool_payload.get("valid_names_no_id")
                is_legacy_pool = (
                    isinstance(vp, list)
                    and len(vp) > 0
                    and (vp_ids is None or isinstance(vp_ids, list))
                )
                is_compact_pool = (
                    isinstance(deltas, list)
                    and (custom_ids is None or isinstance(custom_ids, list))
                    and (no_id_names is None or isinstance(no_id_names, list))
                    and (
                        len(deltas)
                        + (len(custom_ids) if isinstance(custom_ids, list) else 0)
                        + (len(no_id_names) if isinstance(no_id_names, list) else 0)
                    )
                    > 0
                )
                valid_pool = is_legacy_pool or is_compact_pool
                if is_compact_pool:
                    names_ref = pool_payload.get("valid_names_pool")
                    if isinstance(names_ref, dict) and names_ref.get("id"):
                        names_pool_path = dist_dir / "games" / "pools" / f"{names_ref['id']}.json"
                        if not names_pool_path.is_file():
                            errors.append(
                                f"Missing lazy name pool 'games/pools/{names_ref['id']}.json' referenced by {rel}"
                            )
            else:
                valid_pool = False
            if not valid_pool:
                errors.append(
                    f"Empty or malformed league pool (expected non-empty array, valid_players object, or compact delta-ID object) in {rel}"
                )
                continue
            available_pools.add(pool_file.stem)

    for league_entry in sorted(packs_dir.iterdir(), key=lambda p: p.name):
        if _is_hidden_or_metadata(league_entry.name) or league_entry.name == "_pools":
            continue
        if not league_entry.is_dir():
            errors.append(
                f"Unexpected file directly in dist/{LEAGUE_PACKS_SUBDIR}/: {league_entry.name}"
            )
            continue
        for mode_entry in sorted(league_entry.iterdir(), key=lambda p: p.name):
            if _is_hidden_or_metadata(mode_entry.name):
                continue
            rel_mode = mode_entry.relative_to(dist_dir).as_posix()
            if not mode_entry.is_dir():
                errors.append(f"Unexpected entry in dist/{LEAGUE_PACKS_SUBDIR}/: {rel_mode}")
                continue

            pack_dirs_checked += 1
            manifest_path = mode_entry / "index.json"
            if not manifest_path.is_file():
                errors.append(f"Missing index.json manifest in staged league pack {rel_mode}/")
                continue

            total_pack_files += 1
            total_pack_bytes += manifest_path.stat().st_size
            try:
                manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            except (ValueError, json.JSONDecodeError) as exc:
                errors.append(
                    f"Invalid JSON in staged league pack manifest {rel_mode}/index.json: {exc}"
                )
                continue
            if not isinstance(manifest, dict):
                errors.append(
                    f"Malformed league pack manifest (expected JSON object) in {rel_mode}/index.json"
                )
                continue

            count = manifest.get("count")
            chunk_size = manifest.get("chunk_size")
            chunks = manifest.get("chunks")
            version = manifest.get("version")
            if not isinstance(count, int) or count <= 0:
                errors.append(
                    f"Empty or missing 'count' in staged league pack manifest {rel_mode}/index.json"
                )
                continue
            if not isinstance(chunk_size, int) or chunk_size <= 0:
                errors.append(
                    f"Invalid 'chunk_size' in staged league pack manifest {rel_mode}/index.json"
                )
                continue
            if not isinstance(version, str) or not version:
                errors.append(
                    f"Missing 'version' in staged league pack manifest {rel_mode}/index.json"
                )
            expected_chunks = (count + chunk_size - 1) // chunk_size
            if not isinstance(chunks, list) or len(chunks) != expected_chunks:
                errors.append(
                    f"Mismatched 'chunks' metadata in {rel_mode}/index.json: "
                    f"expected {expected_chunks}, got {len(chunks) if isinstance(chunks, list) else type(chunks).__name__}"
                )
                continue
            if manifest.get("game_id") == "linem_up":
                match_ids = manifest.get("match_ids")
                if not isinstance(match_ids, list) or len(match_ids) != count:
                    errors.append(f"Missing or mismatched 'match_ids' in {rel_mode}/index.json")

            expected_chunk_names = {f"c{i}.json" for i in range(expected_chunks)}
            actual_entries = {
                p.name for p in mode_entry.iterdir() if not _is_hidden_or_metadata(p.name)
            }
            unexpected_files = sorted(actual_entries - expected_chunk_names - {"index.json"})
            if unexpected_files:
                errors.append(
                    f"Unexpected files in staged league pack {rel_mode}/: {', '.join(unexpected_files)}"
                )

            puzzles_counted = 0
            for chunk_idx in range(expected_chunks):
                chunk_path = mode_entry / f"c{chunk_idx}.json"
                rel_chunk = f"{rel_mode}/c{chunk_idx}.json"
                if not chunk_path.is_file():
                    errors.append(f"Missing chunk file in staged league pack: {rel_chunk}")
                    continue
                total_pack_files += 1
                total_pack_bytes += chunk_path.stat().st_size
                try:
                    chunk_payload = json.loads(chunk_path.read_text(encoding="utf-8"))
                except (ValueError, json.JSONDecodeError) as exc:
                    errors.append(f"Invalid JSON in staged league pack chunk {rel_chunk}: {exc}")
                    continue
                puzzles = chunk_payload.get("puzzles") if isinstance(chunk_payload, dict) else None
                if not isinstance(puzzles, list) or len(puzzles) == 0:
                    errors.append(
                        f"Empty or missing 'puzzles' array in staged league pack chunk {rel_chunk}"
                    )
                    continue
                puzzles_counted += len(puzzles)
                for entry in puzzles:
                    data = entry.get("data") if isinstance(entry, dict) else None
                    steps = data.get("steps") if isinstance(data, dict) else None
                    if isinstance(steps, list) and steps and isinstance(steps[0], dict):
                        pool_ref = steps[0].get("valid_players_pool")
                        if isinstance(pool_ref, dict) and pool_ref.get("id"):
                            referenced_pools.append((rel_chunk, str(pool_ref["id"])))

            if puzzles_counted != count:
                errors.append(
                    f"Staged league pack {rel_mode}/ puzzle total ({puzzles_counted}) "
                    f"does not match manifest count ({count})"
                )

    for rel_chunk, pool_id in referenced_pools:
        if pool_id not in available_pools:
            errors.append(f"Missing shared pool '_pools/{pool_id}.json' referenced by {rel_chunk}")

    if expected_pack_count is not None and pack_dirs_checked != expected_pack_count:
        errors.append(
            f"Staged dist/{LEAGUE_PACKS_SUBDIR}/ pack count ({pack_dirs_checked}) "
            f"does not match expected ({expected_pack_count})"
        )

    if max_files is not None and total_pack_files >= max_files:
        errors.append(
            f"Staged dist/{LEAGUE_PACKS_SUBDIR}/ file count ({total_pack_files}) "
            f"must stay below ceiling ({max_files})"
        )

    if max_bytes is not None and total_pack_bytes > max_bytes:
        actual_mib = total_pack_bytes / (1024 * 1024)
        limit_mib = max_bytes / (1024 * 1024)
        errors.append(
            f"Staged dist/{LEAGUE_PACKS_SUBDIR}/ size ({actual_mib:.2f} MiB / {total_pack_bytes} bytes) "
            f"exceeds ceiling ({limit_mib:.2f} MiB / {max_bytes} bytes)"
        )

    return errors, pack_dirs_checked


def _verify_staged_games_json(
    games_json_path: Path,
    allowed_keys: frozenset[str] = ALLOWED_RUNTIME_GAMES_JSON_KEYS,
    max_bytes: int | None = MAX_STAGED_GAMES_JSON_BYTES,
) -> list[str]:
    """Verify staged dist/games.json contains only allowlisted runtime keys and stays compact."""
    errors: list[str] = []
    size_bytes = games_json_path.stat().st_size
    if max_bytes is not None and size_bytes > max_bytes:
        errors.append(
            f"Staged dist/games.json size ({size_bytes} bytes) exceeds ceiling ({max_bytes} bytes)"
        )

    data = json.loads(games_json_path.read_text(encoding="utf-8"))
    if not isinstance(data, list):
        raise ValueError("games.json must contain a JSON array")

    for idx, entry in enumerate(data):
        if not isinstance(entry, dict):
            errors.append(f"Invalid entry at index {idx} in dist/games.json: expected JSON object")
            continue
        disallowed = sorted(set(entry.keys()) - allowed_keys)
        if disallowed:
            entry_label = entry.get("id") or f"index {idx}"
            errors.append(
                f"Disallowed key(s) in dist/games.json entry '{entry_label}': "
                + ", ".join(disallowed)
            )

    return errors


_LINK_TAG_RE = re.compile(r"<link\b[^>]*>", re.IGNORECASE)
_META_TAG_RE = re.compile(r"<meta\b[^>]*>", re.IGNORECASE)
_ATTR_RE = re.compile(r"""(\b[a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)')""")


def _parse_html_tag_attrs(tag: str) -> dict[str, str]:
    attrs: dict[str, str] = {}
    for match in _ATTR_RE.finditer(tag):
        key = match.group(1).lower()
        val = match.group(2) if match.group(2) is not None else match.group(3)
        attrs[key] = val.strip()
    return attrs


_PWA_BUFFER_EXEMPT_HTML = frozenset({"offline.html", "es/offline.html", "pt/offline.html"})


def _verify_staged_html_pwa_metadata(dist_dir: Path) -> tuple[list[str], int]:
    """Verify every staged .html file in dist/ exposes locale-matched manifest, valid apple-touch-icon, matching theme-color, and __faPwaBuffer."""
    errors: list[str] = []
    checked = 0
    dist_resolved = dist_dir.resolve()
    en_manifest = (dist_dir / "manifest.json").resolve()
    es_manifest = (dist_dir / "es" / "manifest.json").resolve()
    pt_manifest = (dist_dir / "pt" / "manifest.json").resolve()
    valid_manifests = {en_manifest, es_manifest, pt_manifest}

    expected_theme_color: str | None = None
    manifest_json_path = dist_dir / "manifest.json"
    if manifest_json_path.is_file():
        try:
            manifest_data = json.loads(manifest_json_path.read_text(encoding="utf-8"))
            if isinstance(manifest_data, dict):
                raw_tc = manifest_data.get("theme_color")
                if isinstance(raw_tc, str) and raw_tc.strip():
                    expected_theme_color = raw_tc.strip().lower()
        except (OSError, ValueError, json.JSONDecodeError):
            pass
    if expected_theme_color is None:
        errors.append("Staged manifest.json missing valid theme_color")

    for locale_rel, locale_path in (
        ("es/manifest.json", dist_dir / "es" / "manifest.json"),
        ("pt/manifest.json", dist_dir / "pt" / "manifest.json"),
    ):
        if not locale_path.is_file():
            continue
        locale_tc: str | None = None
        try:
            locale_data = json.loads(locale_path.read_text(encoding="utf-8"))
            if isinstance(locale_data, dict):
                raw_locale_tc = locale_data.get("theme_color")
                if isinstance(raw_locale_tc, str) and raw_locale_tc.strip():
                    locale_tc = raw_locale_tc.strip().lower()
        except (OSError, ValueError, json.JSONDecodeError):
            pass
        if locale_tc is None:
            errors.append(f"Staged {locale_rel} missing valid theme_color")
        elif expected_theme_color is not None and locale_tc != expected_theme_color:
            errors.append(
                f'Staged {locale_rel} theme_color "{locale_tc}" does not match manifest.json theme_color "{expected_theme_color}"'
            )

    for html_path in sorted(dist_dir.rglob("*.html")):
        checked += 1
        rel_path = html_path.relative_to(dist_dir).as_posix()
        is_es_page = rel_path.startswith("es/")
        is_pt_page = rel_path.startswith("pt/")
        if is_pt_page:
            expected_manifest = pt_manifest
            expected_manifest_label = "/pt/manifest.json"
        elif is_es_page:
            expected_manifest = es_manifest
            expected_manifest_label = "/es/manifest.json"
        else:
            expected_manifest = en_manifest
            expected_manifest_label = "/manifest.json"
        text = html_path.read_text(encoding="utf-8", errors="ignore")

        manifest_href: str | None = None
        apple_touch_icon_hrefs: list[str] = []
        for tag_match in _LINK_TAG_RE.finditer(text):
            attrs = _parse_html_tag_attrs(tag_match.group(0))
            rel_tokens = set(attrs.get("rel", "").lower().split())
            if "manifest" in rel_tokens and manifest_href is None:
                manifest_href = attrs.get("href", "")
            if "apple-touch-icon" in rel_tokens:
                apple_touch_icon_hrefs.append(attrs.get("href", ""))

        theme_color_content: str | None = None
        for tag_match in _META_TAG_RE.finditer(text):
            attrs = _parse_html_tag_attrs(tag_match.group(0))
            if attrs.get("name", "").lower() == "theme-color":
                theme_color_content = attrs.get("content", "")
                break

        if manifest_href is None:
            errors.append(f'Staged HTML missing <link rel="manifest">: {rel_path}')
        else:
            clean_href = manifest_href.split("?", 1)[0].split("#", 1)[0].strip()
            if not clean_href or clean_href.startswith(("http://", "https://", "//")):
                errors.append(
                    f"Staged HTML has invalid manifest href '{manifest_href}': {rel_path}"
                )
            else:
                if clean_href.startswith("/"):
                    resolved = (dist_dir / clean_href.lstrip("/")).resolve()
                else:
                    resolved = (html_path.parent / clean_href).resolve()
                if resolved not in valid_manifests or not resolved.is_file():
                    errors.append(
                        f"Staged HTML manifest href '{manifest_href}' does not resolve to a staged manifest.json: {rel_path}"
                    )
                elif resolved != expected_manifest:
                    errors.append(
                        f"Staged HTML manifest href '{manifest_href}' does not match locale manifest {expected_manifest_label}: {rel_path}"
                    )

        if not theme_color_content:
            errors.append(f'Staged HTML missing <meta name="theme-color">: {rel_path}')
        elif (
            expected_theme_color is not None
            and theme_color_content.strip().lower() != expected_theme_color
        ):
            errors.append(
                f'Staged HTML <meta name="theme-color"> "{theme_color_content}" does not match manifest theme_color "{expected_theme_color}": {rel_path}'
            )

        if not apple_touch_icon_hrefs:
            errors.append(f'Staged HTML missing <link rel="apple-touch-icon">: {rel_path}')
        else:
            for icon_href in apple_touch_icon_hrefs:
                clean_icon_href = icon_href.split("?", 1)[0].split("#", 1)[0].strip()
                if not clean_icon_href or clean_icon_href.startswith(("http://", "https://", "//")):
                    errors.append(
                        f"Staged HTML has invalid apple-touch-icon href '{icon_href}': {rel_path}"
                    )
                else:
                    if clean_icon_href.startswith("/"):
                        resolved_icon = (dist_dir / clean_icon_href.lstrip("/")).resolve()
                    else:
                        resolved_icon = (html_path.parent / clean_icon_href).resolve()
                    if (
                        not resolved_icon.is_relative_to(dist_resolved)
                        or not resolved_icon.is_file()
                    ):
                        errors.append(
                            f"Staged HTML apple-touch-icon href '{icon_href}' does not resolve to a staged file: {rel_path}"
                        )

        if rel_path not in _PWA_BUFFER_EXEMPT_HTML and "__faPwaBuffer" not in text:
            errors.append(f"Staged HTML missing __faPwaBuffer install-prompt buffer: {rel_path}")

    return errors, checked


_ANSWERS_HUB_DATE_DIR_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_LIVE_PUZZLE_NUMBER_RE = re.compile(r"\bconst\s+PUZZLE_NUMBER\s*=\s*(\d+)\b")
_HTML_INTERNAL_HREF_RE = re.compile(r'href="(/[^"]*)"')
_PERMALINK_HREF_RE = re.compile(r"^/((?:es|pt)/)?games/([a-z0-9_]+)_p(\d+)\.html$")
_DAY_ARCHIVE_HREF_RE = re.compile(r"^/((?:es|pt)/)?games/([a-z0-9_]+)_d(\d+)\.html$")
_STATIC_DAY_ARCHIVE_HTML_RE = re.compile(r"_d\d+\.html$")
_CARD_ARTICLE_RE = re.compile(r'<article\b[^>]*class="fa-acard"[^>]*>.*?</article>', flags=re.S)
_CARD_LIVE_GAME_RE = re.compile(r'href="/(?:(?:es|pt)/)?games/([a-z0-9_]+)\.html"')
_CARD_PUZZLE_NUM_RE = re.compile(r"\b(?:PUZZLE|RETO|DESAFIO)\s+#(\d+)\b")


def _extract_live_puzzle_numbers(dist_dir: Path) -> dict[str, int]:
    """Read live PUZZLE_NUMBER values from staged dist/games/{gid}.html pages."""
    live_pnums: dict[str, int] = {}
    games_dir = dist_dir / "games"
    if not games_dir.is_dir():
        return live_pnums

    candidate_gids: list[str] = []
    games_json_path = dist_dir / "games.json"
    if games_json_path.is_file():
        try:
            games = json.loads(games_json_path.read_text(encoding="utf-8"))
            if isinstance(games, list):
                for entry in games:
                    if (
                        isinstance(entry, dict)
                        and entry.get("status") != "coming_soon"
                        and entry.get("id")
                    ):
                        candidate_gids.append(str(entry["id"]))
        except (OSError, ValueError, json.JSONDecodeError):
            pass

    if not candidate_gids:
        for html_file in sorted(games_dir.glob("*.html")):
            stem = html_file.stem
            if not re.search(r"_d[1-7]$", stem):
                candidate_gids.append(stem)

    for gid in candidate_gids:
        game_path = games_dir / f"{gid}.html"
        if not game_path.is_file():
            continue
        try:
            html = game_path.read_text(encoding="utf-8")
        except OSError:
            continue
        m = _LIVE_PUZZLE_NUMBER_RE.search(html)
        if m:
            live_pnums[gid] = int(m.group(1))
    return live_pnums


def _resolve_internal_dist_target(dist_dir: Path, raw_href: str) -> Path | None:
    """Resolve a root-relative href (e.g. '/games/foo_d1.html' or '/answers/') inside dist_dir."""
    if raw_href.startswith("//"):
        return None
    clean_path = raw_href.split("#", 1)[0].split("?", 1)[0]
    if not clean_path.startswith("/"):
        return None
    if clean_path == "/":
        return dist_dir / "index.html"
    rel = clean_path.lstrip("/")
    if clean_path.endswith("/"):
        return dist_dir / rel / "index.html"
    candidate = dist_dir / rel
    if candidate.is_dir():
        return candidate / "index.html"
    return candidate


def _has_dated_answer_hub_permalinks(dist_dir: Path) -> bool:
    """Return True if any staged dated answer hub links to a _p{N}.html permalink."""
    for base_rel in ("answers", "es/respuestas", "pt/respostas"):
        base_dir = dist_dir / base_rel
        if not base_dir.is_dir():
            continue
        for entry in sorted(base_dir.iterdir(), key=lambda p: p.name):
            if not (entry.is_dir() and _ANSWERS_HUB_DATE_DIR_RE.match(entry.name)):
                continue
            idx_file = entry / "index.html"
            if not idx_file.is_file():
                continue
            try:
                html = idx_file.read_text(encoding="utf-8")
            except OSError:
                continue
            for raw_href in _HTML_INTERNAL_HREF_RE.findall(html):
                clean_href = raw_href.split("#", 1)[0].split("?", 1)[0]
                if _PERMALINK_HREF_RE.fullmatch(clean_href) is not None:
                    return True
    return False


def _verify_answers_hubs(dist_dir: Path, require_puzzle_archive: bool = True) -> list[str]:
    """Verify internal links and live-puzzle spoiler safety across staged answers hub pages."""
    errors: list[str] = []
    live_pnums = _extract_live_puzzle_numbers(dist_dir)

    hub_pages: list[Path] = []
    for rel_hub in ("answers/index.html", "es/respuestas/index.html", "pt/respostas/index.html"):
        hub_path = dist_dir / rel_hub
        if hub_path.is_file():
            hub_pages.append(hub_path)

    for base_rel in ("answers", "es/respuestas", "pt/respostas"):
        base_dir = dist_dir / base_rel
        if not base_dir.is_dir():
            continue
        for entry in sorted(base_dir.iterdir(), key=lambda p: p.name):
            if entry.is_dir() and _ANSWERS_HUB_DATE_DIR_RE.match(entry.name):
                idx_file = entry / "index.html"
                if idx_file.is_file():
                    hub_pages.append(idx_file)

    for hub_path in hub_pages:
        rel_hub = hub_path.relative_to(dist_dir).as_posix()
        try:
            html = hub_path.read_text(encoding="utf-8")
        except OSError as exc:
            errors.append(f"Unable to read answers hub {rel_hub}: {exc}")
            continue

        # 1. Verify every root-relative internal link resolves to an existing file in dist/
        # (or, for Firebase Hosting _p{N}.html permalink rewrites, its shell HTML and staged JSON).
        seen_hrefs: set[str] = set()
        for raw_href in _HTML_INTERNAL_HREF_RE.findall(html):
            if raw_href in seen_hrefs:
                continue
            seen_hrefs.add(raw_href)
            clean_href = raw_href.split("#", 1)[0].split("?", 1)[0]
            perm_match = _PERMALINK_HREF_RE.fullmatch(clean_href)
            if perm_match is not None:
                es_prefix = perm_match.group(1) or ""
                gid = perm_match.group(2)
                pnum = int(perm_match.group(3))
                shell_rel = f"{es_prefix}games/{gid}.html"
                shell_target = dist_dir / shell_rel
                if not shell_target.is_file():
                    errors.append(
                        f"Broken internal link in {rel_hub}: {raw_href} "
                        f"(missing permalink shell {shell_rel} in dist/)"
                    )
                    continue
                if pnum < 1:
                    errors.append(
                        f"Broken internal link in {rel_hub}: {raw_href} "
                        f"(invalid puzzle number {pnum})"
                    )
                    continue
                if require_puzzle_archive:
                    puzzle_json_rel = f"{PUZZLES_ARCHIVE_SUBDIR}/{gid}/p{pnum}.json"
                    if not (dist_dir / puzzle_json_rel).is_file():
                        errors.append(
                            f"Broken internal link in {rel_hub}: {raw_href} "
                            f"(missing {puzzle_json_rel} in dist/)"
                        )
                continue
            day_match = _DAY_ARCHIVE_HREF_RE.fullmatch(clean_href)
            if day_match is not None:
                locale_prefix = day_match.group(1) or ""
                gid = day_match.group(2)
                day_offset = int(day_match.group(3))
                shell_rel = f"{locale_prefix}games/{gid}.html"
                shell_target = dist_dir / shell_rel
                if not shell_target.is_file():
                    errors.append(
                        f"Broken internal link in {rel_hub}: {raw_href} "
                        f"(missing daily shell {shell_rel} in dist/)"
                    )
                    continue
                if day_offset < 1:
                    errors.append(
                        f"Broken internal link in {rel_hub}: {raw_href} "
                        f"(invalid day offset {day_offset})"
                    )
                    continue
                if require_puzzle_archive and gid in live_pnums:
                    target_pnum = live_pnums[gid] - day_offset
                    if target_pnum < 1:
                        errors.append(
                            f"Broken internal link in {rel_hub}: {raw_href} "
                            f"(resolved puzzle number {target_pnum} < 1)"
                        )
                        continue
                    puzzle_json_rel = f"{PUZZLES_ARCHIVE_SUBDIR}/{gid}/p{target_pnum}.json"
                    if not (dist_dir / puzzle_json_rel).is_file():
                        errors.append(
                            f"Broken internal link in {rel_hub}: {raw_href} "
                            f"(missing {puzzle_json_rel} in dist/)"
                        )
                continue
            target = _resolve_internal_dist_target(dist_dir, raw_href)
            if target is None:
                continue
            if not target.is_file():
                try:
                    missing_rel = target.relative_to(dist_dir).as_posix()
                except ValueError:
                    missing_rel = str(target)
                errors.append(
                    f"Broken internal link in {rel_hub}: {raw_href} "
                    f"(missing {missing_rel} in dist/)"
                )

        # 2. Verify no yesterday/archive card publishes a live game's PUZZLE_NUMBER.
        if live_pnums:
            for card_html in _CARD_ARTICLE_RE.findall(html):
                m_gid = _CARD_LIVE_GAME_RE.search(card_html)
                m_pnum = _CARD_PUZZLE_NUM_RE.search(card_html)
                if not m_gid or not m_pnum:
                    continue
                gid = m_gid.group(1)
                card_pnum = int(m_pnum.group(1))
                live_pnum = live_pnums.get(gid)
                if live_pnum is not None and card_pnum == live_pnum:
                    errors.append(
                        f"Live puzzle spoiler in {rel_hub}: {gid} card publishes "
                        f"live PUZZLE_NUMBER #{live_pnum}"
                    )

    return errors


def _verify_curated_league_mode_pages(dist_dir: Path) -> list[str]:
    """Verify all curated League x Mode canonical pages exist with metadata, parity, and valid game links."""
    if not (dist_dir / "leagues" / "premier-league" / "club-connect").is_dir():
        return []

    if str(REPO_ROOT) not in sys.path:
        sys.path.insert(0, str(REPO_ROOT))
    from scripts.jsonld_graph import (
        CURATED_LEAGUE_MODE_PT_BY_EN,
        CURATED_LEAGUE_MODE_ROUTES,
        SITE_URL,
    )

    bare_relative_html_re = re.compile(
        r'href=(["\'])(?!https?://|/|#|mailto:|tel:|javascript:|\.\./)([^"\']*\.html)(?:[?#][^"\']*)?\1',
        re.IGNORECASE,
    )
    game_internal_href_re = re.compile(
        r'href=(["\'])(/(?:(?:es|pt)/)?games/[^"\'#?]+\.html)(?:[?#][^"\']*)?\1',
        re.IGNORECASE,
    )

    def _check_league_mode_game_links(rel_path: str, html_text: str) -> None:
        bare_hrefs = [m.group(2) for m in bare_relative_html_re.finditer(html_text)]
        if bare_hrefs:
            sample = ", ".join(sorted(set(bare_hrefs))[:5])
            errors.append(
                f"Broken bare relative HTML href(s) in curated League x Mode page {rel_path}: {sample}"
            )
        seen_game_hrefs: set[str] = set()
        for m in game_internal_href_re.finditer(html_text):
            raw_href = m.group(2)
            if raw_href in seen_game_hrefs:
                continue
            seen_game_hrefs.add(raw_href)
            day_match = _DAY_ARCHIVE_HREF_RE.fullmatch(raw_href)
            if day_match is not None:
                locale_prefix = day_match.group(1) or ""
                gid = day_match.group(2)
                shell_rel = f"{locale_prefix}games/{gid}.html"
                if not (dist_dir / shell_rel).is_file():
                    errors.append(
                        f"Broken internal game archive link in {rel_path}: {raw_href} "
                        f"(missing {shell_rel} in dist/)"
                    )
                continue
            perm_match = _PERMALINK_HREF_RE.fullmatch(raw_href)
            if perm_match is not None:
                locale_prefix = perm_match.group(1) or ""
                gid = perm_match.group(2)
                shell_rel = f"{locale_prefix}games/{gid}.html"
                if not (dist_dir / shell_rel).is_file():
                    errors.append(
                        f"Broken internal game permalink in {rel_path}: {raw_href} "
                        f"(missing {shell_rel} in dist/)"
                    )
                continue
            target = _resolve_internal_dist_target(dist_dir, raw_href)
            if target is not None and not target.is_file():
                try:
                    missing_rel = target.relative_to(dist_dir).as_posix()
                except ValueError:
                    missing_rel = str(target)
                errors.append(
                    f"Broken internal game link in {rel_path}: {raw_href} "
                    f"(missing {missing_rel} in dist/)"
                )

    errors: list[str] = []
    core_sitemap_path = dist_dir / "sitemap-core.xml"
    sitemap_path = core_sitemap_path if core_sitemap_path.is_file() else (dist_dir / "sitemap.xml")
    sitemap_text = sitemap_path.read_text(encoding="utf-8") if sitemap_path.is_file() else ""
    llms_path = dist_dir / "llms.txt"
    llms_text = llms_path.read_text(encoding="utf-8") if llms_path.is_file() else ""
    llms_full_path = dist_dir / "llms-full.txt"
    llms_full_text = llms_full_path.read_text(encoding="utf-8") if llms_full_path.is_file() else ""

    if llms_path.is_file():
        llms_bytes = llms_path.stat().st_size
        if llms_bytes >= 10240:
            errors.append(
                f"dist/llms.txt exceeds 10,240-byte concise manifest budget: {llms_bytes} bytes"
            )
        for required_ptr in (
            f"{SITE_URL}/leagues/",
            f"{SITE_URL}/es/ligas/",
            f"{SITE_URL}/llms-full.txt",
        ):
            if required_ptr not in llms_text:
                errors.append(f"dist/llms.txt missing directory pointer: {required_ptr}")

    for _, en_path, es_path in CURATED_LEAGUE_MODE_ROUTES:
        en_url = f"{SITE_URL}{en_path}"
        es_url = f"{SITE_URL}{es_path}"
        for rel_path, expected_canon in ((en_path, en_url), (es_path, es_url)):
            page_file = dist_dir / rel_path.lstrip("/") / "index.html"
            if not page_file.is_file():
                errors.append(
                    f"Missing curated League x Mode page in dist/: {rel_path.lstrip('/')}index.html"
                )
                continue
            try:
                html_text = page_file.read_text(encoding="utf-8")
            except OSError as exc:
                errors.append(f"Unable to read curated League x Mode page {rel_path}: {exc}")
                continue

            if f'<link rel="canonical" href="{expected_canon}"' not in html_text:
                errors.append(
                    f"Curated League x Mode page missing self-canonical {expected_canon}: {rel_path}"
                )
            for hreflang, target_url in (
                ("en", en_url),
                ("es", es_url),
                ("x-default", en_url),
            ):
                if (
                    f'<link rel="alternate" hreflang="{hreflang}" href="{target_url}"'
                    not in html_text
                ):
                    errors.append(
                        f"Curated League x Mode page missing hreflang={hreflang} -> {target_url}: {rel_path}"
                    )
            if sitemap_text and f"<loc>{expected_canon}</loc>" not in sitemap_text:
                errors.append(
                    f"Curated League x Mode URL missing from dist/sitemap.xml: {expected_canon}"
                )
            if llms_full_text and expected_canon not in llms_full_text:
                errors.append(
                    f"Curated League x Mode URL missing from dist/llms-full.txt: {expected_canon}"
                )
            _check_league_mode_game_links(rel_path, html_text)

        pt_path = CURATED_LEAGUE_MODE_PT_BY_EN.get(en_path)
        if pt_path:
            pt_page_file = dist_dir / pt_path.lstrip("/") / "index.html"
            if pt_page_file.is_file():
                try:
                    pt_html_text = pt_page_file.read_text(encoding="utf-8")
                except OSError as exc:
                    errors.append(f"Unable to read curated League x Mode page {pt_path}: {exc}")
                else:
                    _check_league_mode_game_links(pt_path, pt_html_text)

    return errors


_RAW_COMPETITION_SLUG_TD_RE = re.compile(
    r"<td\b[^>]*>\s*(?:bundesliga|laliga|premier-league|serie-a|ligue-1|fa-cup|uefa-champions-league|uefa-europa-league|copa-del-rey)\s*</td>"
)
_UNTRANSLATED_ES_POSITION_TD_RE = re.compile(
    r"<td\b[^>]*>\s*(?:Attack|Midfield|Defender|Goalkeeper)\s*</td>"
)
_EMPTY_TBODY_RE = re.compile(r"<tbody\b[^>]*>\s*</tbody>", re.IGNORECASE)
_JSONLD_SCRIPT_RE = re.compile(
    r'<script\s+type="application/ld\+json"\s*>(.*?)</script>', re.DOTALL | re.IGNORECASE
)
_DETAILS_SUMMARY_RE = re.compile(
    r"<details([^>]*)>.*?<summary\b[^>]*>(.*?)</summary>", re.DOTALL | re.IGNORECASE
)


def _verify_entity_hubs(dist_dir: Path) -> list[str]:
    """Verify all entity hub & directory index pages exist with canonical, hreflang, sitemap, llms.txt, OG image parity, JSON-LD/FAQ parity, zero empty tables, and clean copy."""
    if str(REPO_ROOT) not in sys.path:
        sys.path.insert(0, str(REPO_ROOT))
    import html as _html

    from scripts.build_entity_hubs import (
        ALL_ENTITY_ROUTES,
        CLUB_HUB_CONFIGS,
        ENTITY_HUB_ROUTES,
        compute_club_records,
        evaluate_club_hub_gate,
        load_entity_datasets,
    )
    from scripts.jsonld_graph import SITE_URL

    if not any(
        (dist_dir / rel.lstrip("/")).is_dir()
        for en_path, es_path in ENTITY_HUB_ROUTES
        for rel in (en_path, es_path)
    ):
        return []

    errors: list[str] = []
    if (REPO_ROOT / "daily_transfer_games.csv").is_file() and (
        REPO_ROOT / "historical_careers.json"
    ).is_file():
        datasets = load_entity_datasets(str(REPO_ROOT))
        for club in CLUB_HUB_CONFIGS:
            rec = compute_club_records(club, datasets)
            passed, reasons = evaluate_club_hub_gate(club, rec, datasets)
            if not passed:
                errors.append(
                    f"Club hub '{club['slug']}' failed verified-data quality gate: {'; '.join(reasons)}"
                )
    sitemap_core_path = dist_dir / "sitemap-core.xml"
    sitemap_path = sitemap_core_path if sitemap_core_path.is_file() else (dist_dir / "sitemap.xml")
    sitemap_text = sitemap_path.read_text(encoding="utf-8") if sitemap_path.is_file() else ""
    llms_path = dist_dir / "llms.txt"
    llms_text = llms_path.read_text(encoding="utf-8") if llms_path.is_file() else ""
    llms_full_path = dist_dir / "llms-full.txt"
    llms_full_text = llms_full_path.read_text(encoding="utf-8") if llms_full_path.is_file() else ""
    if llms_text:
        for required_dir in (
            f"{SITE_URL}/clubs/",
            f"{SITE_URL}/es/clubes/",
            f"{SITE_URL}/nations/",
            f"{SITE_URL}/es/selecciones/",
            f"{SITE_URL}/awards/",
            f"{SITE_URL}/es/premios/",
        ):
            if required_dir not in llms_text:
                errors.append(
                    f"Entity directory pointer missing from dist/llms.txt: {required_dir}"
                )
    og_image_re = re.compile(r'<meta\s+property="og:image"\s+content="([^"]+)"')
    max_og_bytes = 150 * 1024

    for en_path, es_path in ALL_ENTITY_ROUTES:
        en_url = f"{SITE_URL}{en_path}"
        es_url = f"{SITE_URL}{es_path}"
        for rel_path, expected_canon in ((en_path, en_url), (es_path, es_url)):
            page_file = dist_dir / rel_path.lstrip("/") / "index.html"
            if not page_file.is_file():
                errors.append(f"Missing entity hub page in dist/: {rel_path.lstrip('/')}index.html")
                continue
            try:
                html_text = page_file.read_text(encoding="utf-8")
            except OSError as exc:
                errors.append(f"Unable to read entity hub page {rel_path}: {exc}")
                continue

            if f'<link rel="canonical" href="{expected_canon}"' not in html_text:
                errors.append(
                    f"Entity hub page missing self-canonical {expected_canon}: {rel_path}"
                )
            for hreflang, target_url in (
                ("en", en_url),
                ("es", es_url),
                ("x-default", en_url),
            ):
                if (
                    f'<link rel="alternate" hreflang="{hreflang}" href="{target_url}"'
                    not in html_text
                ):
                    errors.append(
                        f"Entity hub page missing hreflang={hreflang} -> {target_url}: {rel_path}"
                    )
            if sitemap_text and f"<loc>{expected_canon}</loc>" not in sitemap_text:
                errors.append(f"Entity hub URL missing from dist/sitemap.xml: {expected_canon}")
            if llms_full_text and expected_canon not in llms_full_text:
                errors.append(f"Entity hub URL missing from dist/llms-full.txt: {expected_canon}")

            og_match = og_image_re.search(html_text)
            if not og_match:
                errors.append(f"Entity hub page missing og:image meta tag: {rel_path}")
            else:
                og_url = og_match.group(1)
                prefix = f"{SITE_URL}/assets/og/"
                if not og_url.startswith(prefix) or og_url.endswith(
                    ("/default-en.png", "/default-es.png")
                ):
                    errors.append(
                        f"Entity hub page must use dedicated OG image (not default): {rel_path} -> {og_url}"
                    )
                else:
                    og_rel = og_url.removeprefix(f"{SITE_URL}/")
                    og_file = dist_dir / og_rel
                    if not og_file.is_file():
                        errors.append(f"Entity hub og:image missing in dist/: {og_rel}")
                    elif og_file.stat().st_size >= max_og_bytes:
                        errors.append(
                            f"Entity hub og:image exceeds 150 KB budget ({og_file.stat().st_size} bytes): {og_rel}"
                        )
            if "[&quot;" in html_text:
                errors.append(
                    f"Entity hub page contains raw JSON array artifact '[&quot;': {rel_path}"
                )
            if _EMPTY_TBODY_RE.search(html_text):
                errors.append(f"Entity hub page contains empty <tbody> table: {rel_path}")
            jsonld_match = _JSONLD_SCRIPT_RE.search(html_text)
            if not jsonld_match:
                errors.append(f"Entity hub page missing JSON-LD script block: {rel_path}")
            else:
                try:
                    ld_obj = json.loads(jsonld_match.group(1))
                    graph = ld_obj.get("@graph", []) if isinstance(ld_obj, dict) else []
                    faq_nodes = [
                        n for n in graph if isinstance(n, dict) and n.get("@type") == "FAQPage"
                    ]
                    if faq_nodes:
                        ld_qs = [
                            str(item.get("name", "")).strip()
                            for item in faq_nodes[0].get("mainEntity", [])
                            if isinstance(item, dict)
                        ]
                        visible_qs = [
                            _html.unescape(re.sub(r"<[^>]+>", "", m.group(2))).strip()
                            for m in _DETAILS_SUMMARY_RE.finditer(html_text)
                            if "data-quiz-crawlable" not in m.group(1)
                        ]
                        if len(ld_qs) != len(visible_qs) or ld_qs != visible_qs:
                            errors.append(
                                f"Entity hub FAQPage JSON-LD mismatch with visible <summary> questions ({len(ld_qs)} vs {len(visible_qs)}): {rel_path}"
                            )
                except (json.JSONDecodeError, ValueError) as exc:
                    errors.append(f"Entity hub page has invalid JSON-LD ({exc}): {rel_path}")
            slug_match = _RAW_COMPETITION_SLUG_TD_RE.search(html_text)
            if slug_match:
                errors.append(
                    f"Entity hub page contains raw competition slug in <td> cell ({slug_match.group(0)}): {rel_path}"
                )
            if rel_path.startswith(
                ("/es/selecciones/", "/es/clubes/", "/es/ligas/europa-league/", "/es/premios/")
            ):
                pos_match = _UNTRANSLATED_ES_POSITION_TD_RE.search(html_text)
                if pos_match:
                    errors.append(
                        f"Spanish entity hub contains untranslated English position ({pos_match.group(0)}): {rel_path}"
                    )

    return errors


_PT_BANNED_ENGLISH_CHROME_RE = re.compile(
    r"\b("
    r"How to Play|HOW TO PLAY|Give Up|GIVE UP|GOT IT|Play Past Puzzles|"
    r"INCORRECT GUESSES|RECORD SIGNINGS|TOP 10 SCORERS|GUESS ANY MISSING|"
    r"CHUTAR ANY MISSING|CHUTAR THE MYSTERY|MATCH COMPLETED|GAME CONCLUÍDO|"
    r"LINEUPS SOLVED|THE PLAYER WAS|ANCHOR CLUB|ROUND BREAKDOWN|FINAL SCORE|"
    r"Daily Football Clube Quiz|Daily Guess the Football|Daily Guess the Jogador|"
    r"Guess the Mystery Jogador|Mystery Jogador of the Day|Which Club Signed All 5 Players|"
    r"Jogadors are revealed|Sequential Clues|Guessing the Clube|Instant Win|"
    r"Per-Round Hints|The Nacionalidade Ladder|Pular this step if stuck|"
    r"Full Career Path & Answers|Top Modern Era Signings|Top Scorers per League|"
    r"Hint: Nacionalidade|Hint: Posição|Hint: Shared Clubes|Shared Clube\(s\)|"
    r"Lives:|Revealed:|PUZZLE #|TOP TRANSFERS|TRANSFER DESTINATION|TOP SCORERS|"
    r"LIN'EM UP|PASSPORT FC|MORE OR LESS|Prev|Next"
    r")\b"
)
_PT_BANNED_EXACT_BUTTONS = frozenset({"GUESS", "SUBMIT", "SHARE", "SUMMARY", "Prev", "Next"})


class _PtBodyChromeScanner(HTMLParser):
    """Extracts visible body text nodes and user-facing attributes outside scripts/styles."""

    def __init__(self) -> None:
        super().__init__()
        self.in_body = False
        self.skip_stack: list[str] = []
        self.texts: list[str] = []
        self.attrs: list[tuple[str, str]] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        if t == "body":
            self.in_body = True
        if t in ("script", "style", "svg", "noscript"):
            self.skip_stack.append(t)
            return
        if not self.in_body or self.skip_stack:
            return
        for k, v in attrs:
            if k in ("placeholder", "aria-label", "title", "alt") and v and v.strip():
                self.attrs.append((k, v.strip()))

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if self.skip_stack and self.skip_stack[-1] == t:
            self.skip_stack.pop()

    def handle_data(self, data: str) -> None:
        if not self.in_body or self.skip_stack:
            return
        cleaned = re.sub(r"\s+", " ", data).strip()
        if cleaned:
            self.texts.append(cleaned)


def _find_pt_english_chrome_leaks(html_text: str) -> list[str]:
    """Return a list of leaked English UI chrome matches in a PT-BR HTML document."""
    scanner = _PtBodyChromeScanner()
    scanner.feed(html_text)
    leaks: list[str] = []
    for text in scanner.texts:
        if text in _PT_BANNED_EXACT_BUTTONS:
            leaks.append(text)
            continue
        m = _PT_BANNED_ENGLISH_CHROME_RE.search(text)
        if m:
            leaks.append(m.group(0))
    for _attr, val in scanner.attrs:
        m = _PT_BANNED_ENGLISH_CHROME_RE.search(val)
        if m:
            leaks.append(m.group(0))
    return leaks


PT_SUPPORT_CLEAN_URL_SLUGS = (
    "about",
    "contact",
    "privacy",
    "terms",
    "report-bug",
    "marketing",
)
PT_SUPPORT_PAGE_FILES = (
    "pt/about.html",
    "pt/contact.html",
    "pt/privacy.html",
    "pt/terms.html",
    "pt/report-bug.html",
    "pt/marketing.html",
    "pt/offline.html",
)


def _verify_pt_support_pages_and_redirects(
    dist_dir: Path,
    firebase_config_path: Path | None = None,
    *,
    site_url: str = "https://playmaker.best",
) -> list[str]:
    """Validate internal links, firebase.json 301 clean-URL redirects, and copy guardrails on all Portuguese support pages."""
    errors: list[str] = []
    fb_path = (
        firebase_config_path if firebase_config_path is not None else (REPO_ROOT / "firebase.json")
    )
    redirect_sources: set[str] = set()
    redirect_301_map: dict[str, str] = {}

    if not fb_path.is_file():
        errors.append(f"Missing firebase.json for PT support redirect verification: {fb_path}")
    else:
        try:
            fb_data = json.loads(fb_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            errors.append(
                f"Unable to parse firebase.json for PT support redirect verification: {exc}"
            )
            fb_data = {}
        redirects = fb_data.get("hosting", {}).get("redirects", [])
        if isinstance(redirects, list):
            for entry in redirects:
                if not isinstance(entry, dict):
                    continue
                src = entry.get("source")
                dst = entry.get("destination")
                if isinstance(src, str) and src:
                    redirect_sources.add(src)
                    if entry.get("type") == 301 and isinstance(dst, str):
                        redirect_301_map[src] = dst

        for slug in PT_SUPPORT_CLEAN_URL_SLUGS:
            expected_src = f"/pt/{slug}"
            expected_dst = f"/pt/{slug}.html"
            if redirect_301_map.get(expected_src) != expected_dst:
                errors.append(
                    f"firebase.json missing 301 clean-URL redirect {expected_src} -> {expected_dst}"
                )

    anchor_href_re = re.compile(r'<a\b[^>]*\bhref="([^"]+)"', re.IGNORECASE)

    for rel_page in PT_SUPPORT_PAGE_FILES:
        page_file = dist_dir / rel_page
        if not page_file.is_file():
            errors.append(f"Missing PT support page in dist/: {rel_page}")
            continue
        html_text = page_file.read_text(encoding="utf-8", errors="ignore")
        lower_html = html_text.lower()
        if "passar e jugar" in lower_html:
            errors.append(f'PT support page contains Portunhol "Passar e Jugar": {rel_page}')
        if "player_puzzle.html" in lower_html:
            errors.append(f"PT support page references dead player_puzzle.html: {rel_page}")

        base_url = f"{site_url}/{rel_page}"
        for raw_href in anchor_href_re.findall(html_text):
            href = raw_href.strip()
            if not href or href.startswith(
                ("http://", "https://", "mailto:", "tel:", "javascript:", "#", "data:")
            ):
                continue
            resolved_path = urlparse(urljoin(base_url, href)).path
            if not resolved_path:
                continue
            rel_target = resolved_path.lstrip("/")
            if resolved_path.endswith("/"):
                exists = (dist_dir / rel_target / "index.html").is_file()
            else:
                exists = (dist_dir / rel_target).is_file() or (
                    dist_dir / rel_target / "index.html"
                ).is_file()
            if not exists and resolved_path not in redirect_sources:
                errors.append(
                    f"Broken internal link in PT support page {rel_page}: href={raw_href!r} -> {resolved_path}"
                )

    return errors


def _verify_pt_pilot_and_latam_hubs(
    dist_dir: Path, *, firebase_config_path: Path | None = None
) -> list[str]:
    """Verify all 22 PT-BR trilingual URL groups (12 daily modes + home + 2 LatAm hubs + 7 Lusophone hubs), 3-way hreflang reciprocity, LatAm hub gates, and non-pilot isolation."""
    if not (dist_dir / "pt" / "games").is_dir():
        return []

    if str(REPO_ROOT) not in sys.path:
        sys.path.insert(0, str(REPO_ROOT))
    from scripts.build_content_hubs import (
        LATAM_LEAGUE_CONFIGS,
        LEAGUE_CONFIGS,
        compute_latam_competition_records,
        evaluate_latam_hub_gate,
        load_datasets,
    )
    from scripts.build_entity_hubs import PT_PILOT_ENTITY_ROUTES
    from scripts.i18n_pt import PT_PILOT_GAME_IDS
    from scripts.jsonld_graph import SITE_URL

    errors: list[str] = []

    def _read_staged_png_dims(png_path: Path) -> tuple[int, int] | None:
        try:
            header = png_path.read_bytes()[:24]
        except OSError:
            return None
        if len(header) < 24 or header[:8] != b"\x89PNG\r\n\x1a\n" or header[12:16] != b"IHDR":
            return None
        return struct.unpack(">II", header[16:24])

    def _resolve_staged_pt_asset(src: str) -> Path:
        resolved_path = urlparse(urljoin(f"{SITE_URL}/pt/manifest.json", src)).path.lstrip("/")
        return dist_dir / resolved_path

    pt_manifest_path = dist_dir / "pt" / "manifest.json"
    if not pt_manifest_path.is_file():
        errors.append("Missing PT-BR manifest in dist/: pt/manifest.json")
    else:
        try:
            pt_manifest = json.loads(pt_manifest_path.read_text(encoding="utf-8"))
            if not isinstance(pt_manifest, dict):
                errors.append("dist/pt/manifest.json must be a JSON object")
            else:
                if pt_manifest.get("lang") != "pt-BR":
                    errors.append("dist/pt/manifest.json must declare lang='pt-BR'")
                if pt_manifest.get("id") != "/pt/":
                    errors.append("dist/pt/manifest.json must declare id='/pt/'")
                if pt_manifest.get("scope") != "/pt/":
                    errors.append("dist/pt/manifest.json must declare scope='/pt/'")
                if pt_manifest.get("start_url") != "/pt/?utm_source=pwa&utm_medium=homescreen":
                    errors.append(
                        "dist/pt/manifest.json must declare start_url='/pt/?utm_source=pwa&utm_medium=homescreen'"
                    )

                root_manifest_path = dist_dir / "manifest.json"
                if root_manifest_path.is_file():
                    try:
                        root_manifest = json.loads(root_manifest_path.read_text(encoding="utf-8"))
                        root_tc = str(root_manifest.get("theme_color", "")).strip().lower()
                        pt_tc = str(pt_manifest.get("theme_color", "")).strip().lower()
                        if root_tc and pt_tc != root_tc:
                            errors.append(
                                f"dist/pt/manifest.json theme_color '{pt_tc}' does not match manifest.json '{root_tc}'"
                            )
                    except (OSError, ValueError, json.JSONDecodeError):
                        pass

                icons = pt_manifest.get("icons")
                if not isinstance(icons, list) or len(icons) < 5:
                    errors.append(
                        "dist/pt/manifest.json must declare at least 5 icons (including 1024x1024 logo)"
                    )
                else:
                    any_sizes: set[str] = set()
                    maskable_sizes: set[str] = set()
                    for icon in icons:
                        if not isinstance(icon, dict):
                            errors.append("dist/pt/manifest.json contains non-object icon entry")
                            continue
                        src = str(icon.get("src", ""))
                        sizes = str(icon.get("sizes", ""))
                        purpose = str(icon.get("purpose", ""))
                        if not src:
                            errors.append("dist/pt/manifest.json icon missing src")
                            continue
                        asset_path = _resolve_staged_pt_asset(src)
                        if not asset_path.is_file():
                            errors.append(f"dist/pt/manifest.json icon missing in dist/: {src}")
                            continue
                        dims = _read_staged_png_dims(asset_path)
                        if dims is None or f"{dims[0]}x{dims[1]}" != sizes:
                            errors.append(
                                f"dist/pt/manifest.json icon {src} PNG dimensions {dims} do not match sizes='{sizes}'"
                            )
                        if purpose == "any":
                            any_sizes.add(sizes)
                        elif purpose == "maskable":
                            maskable_sizes.add(sizes)
                    for req_size in ("192x192", "512x512", "1024x1024"):
                        if req_size not in any_sizes:
                            errors.append(f"dist/pt/manifest.json missing {req_size} 'any' icon")
                    for req_size in ("192x192", "512x512"):
                        if req_size not in maskable_sizes:
                            errors.append(
                                f"dist/pt/manifest.json missing {req_size} 'maskable' icon"
                            )

                screenshots = pt_manifest.get("screenshots")
                if not isinstance(screenshots, list) or len(screenshots) < 2:
                    errors.append(
                        "dist/pt/manifest.json must declare narrow and wide screenshots under assets/pwa/"
                    )
                else:
                    form_factors: set[str] = set()
                    for shot in screenshots:
                        if not isinstance(shot, dict):
                            errors.append(
                                "dist/pt/manifest.json contains non-object screenshot entry"
                            )
                            continue
                        src = str(shot.get("src", ""))
                        sizes = str(shot.get("sizes", ""))
                        ff = str(shot.get("form_factor", ""))
                        if ff in ("narrow", "wide"):
                            form_factors.add(ff)
                        asset_path = _resolve_staged_pt_asset(src)
                        rel_asset = (
                            asset_path.relative_to(dist_dir).as_posix()
                            if asset_path.is_relative_to(dist_dir)
                            else ""
                        )
                        if not rel_asset.startswith("assets/pwa/"):
                            errors.append(
                                f"dist/pt/manifest.json screenshot must live under assets/pwa/: {src}"
                            )
                        if not asset_path.is_file():
                            errors.append(
                                f"dist/pt/manifest.json screenshot missing in dist/: {src}"
                            )
                            continue
                        dims = _read_staged_png_dims(asset_path)
                        if dims is None or f"{dims[0]}x{dims[1]}" != sizes:
                            errors.append(
                                f"dist/pt/manifest.json screenshot {src} PNG dimensions {dims} do not match sizes='{sizes}'"
                            )
                    if form_factors != {"narrow", "wide"}:
                        errors.append(
                            f"dist/pt/manifest.json screenshots must include both narrow and wide form factors, got {sorted(form_factors)}"
                        )

                shortcuts = pt_manifest.get("shortcuts")
                if not isinstance(shortcuts, list) or len(shortcuts) < 3:
                    errors.append("dist/pt/manifest.json must declare at least 3 shortcuts")
                else:
                    for sc in shortcuts:
                        if not isinstance(sc, dict):
                            errors.append(
                                "dist/pt/manifest.json contains non-object shortcut entry"
                            )
                            continue
                        sc_url = str(sc.get("url", ""))
                        if not sc_url.startswith("/pt/games/"):
                            errors.append(
                                f"dist/pt/manifest.json shortcut url must start with /pt/games/: {sc_url}"
                            )
                            continue
                        sc_target = _resolve_staged_pt_asset(sc_url)
                        if not sc_target.is_file():
                            errors.append(
                                f"dist/pt/manifest.json shortcut target missing in dist/: {sc_url}"
                            )
                        sc_icons = sc.get("icons")
                        if not isinstance(sc_icons, list) or not sc_icons:
                            errors.append(f"dist/pt/manifest.json shortcut missing icons: {sc_url}")
                        else:
                            for sc_icon in sc_icons:
                                sc_icon_src = str(sc_icon.get("src", ""))
                                if not _resolve_staged_pt_asset(sc_icon_src).is_file():
                                    errors.append(
                                        f"dist/pt/manifest.json shortcut icon missing in dist/: {sc_icon_src}"
                                    )
        except (OSError, ValueError, json.JSONDecodeError) as exc:
            errors.append(f"Invalid dist/pt/manifest.json: {exc}")

    # Verify LatAm competition quality gates against the checked-in membership index.
    index_path = REPO_ROOT / "data" / "league_membership_index.json"
    if index_path.is_file() and (REPO_ROOT / "daily_transfer_games.csv").is_file():
        try:
            _, _, transfers_by_club, *_ = load_datasets(str(REPO_ROOT))
            for cfg in LATAM_LEAGUE_CONFIGS:
                recs = compute_latam_competition_records(cfg, transfers_by_club, str(REPO_ROOT))
                passed, reasons = evaluate_latam_hub_gate(recs)
                if not passed:
                    errors.append(
                        f"LatAm hub '{cfg['slug']}' failed quality gate: {'; '.join(reasons)}"
                    )
        except (OSError, ValueError, json.JSONDecodeError) as exc:
            errors.append(f"Unable to validate LatAm hub gate: {exc}")

    trilingual_groups: list[tuple[str, str, str]] = [
        ("/", "/es/", "/pt/"),
        ("/leagues/", "/es/ligas/", "/pt/ligas/"),
        ("/clubs/", "/es/clubes/", "/pt/clubes/"),
        ("/nations/", "/es/selecciones/", "/pt/selecoes/"),
        ("/awards/", "/es/premios/", "/pt/premios/"),
        ("/trivia/", "/es/trivia/", "/pt/trivia/"),
        ("/guides/", "/es/guias/", "/pt/guias/"),
        (
            "/guides/football-wordle-games/",
            "/es/guias/juegos-wordle-futbol/",
            "/pt/guias/jogos-wordle-futebol/",
        ),
        ("/guides/how-to-play/", "/es/guias/como-jugar/", "/pt/guias/como-jogar/"),
        (
            "/guides/transfer-trivia-fact-check/",
            "/es/guias/verificacion-datos-fichajes/",
            "/pt/guias/verificacao-dados-transferencias/",
        ),
        (
            "/guides/daily-football-trivia-alternatives/",
            "/es/guias/alternativas-trivia-futbol-diaria/",
            "/pt/guias/alternativas-trivia-futebol-diaria/",
        ),
        (
            "/guides/2-player-football-trivia/",
            "/es/guias/trivia-futbol-2-jugadores/",
            "/pt/guias/trivia-futebol-2-jogadores/",
        ),
        ("/play/pass-and-play/", "/es/jugar/pasa-y-juega/", "/pt/jogar/passa-e-joga/"),
        ("/play/online-challenge/", "/es/jugar/reto-online/", "/pt/jogar/desafio-online/"),
        ("/play/practice/", "/es/jugar/practica/", "/pt/jogar/pratica/"),
        ("/play/create/", "/es/jugar/crear/", "/pt/jogar/criar/"),
    ]
    for gid in PT_PILOT_GAME_IDS:
        trilingual_groups.append(
            (f"/games/{gid}.html", f"/es/games/{gid}.html", f"/pt/games/{gid}.html")
        )
    for cfg in LEAGUE_CONFIGS:
        if cfg.get("pt_path"):
            trilingual_groups.append((cfg["en_path"], cfg["es_path"], cfg["pt_path"]))
    for cfg in LATAM_LEAGUE_CONFIGS:
        trilingual_groups.append((cfg["en_path"], cfg["es_path"], cfg["pt_path"]))
    from scripts.build_entity_hubs import PT_AWARD_ROUTES

    for en_path, es_path, pt_path in PT_PILOT_ENTITY_ROUTES:
        trilingual_groups.append((en_path, es_path, pt_path))
    for en_path, es_path, pt_path in PT_AWARD_ROUTES:
        trilingual_groups.append((en_path, es_path, pt_path))
    from scripts.jsonld_graph import CURATED_LEAGUE_MODE_PT_BY_EN, CURATED_LEAGUE_MODE_ROUTES

    for _, en_path, es_path in CURATED_LEAGUE_MODE_ROUTES:
        pt_path = CURATED_LEAGUE_MODE_PT_BY_EN.get(en_path)
        if pt_path:
            trilingual_groups.append((en_path, es_path, pt_path))
    for slug in ("about", "contact", "privacy", "terms", "report-bug", "marketing"):
        trilingual_groups.append((f"/{slug}.html", f"/es/{slug}.html", f"/pt/{slug}.html"))
    if (dist_dir / "pt" / "respostas" / "index.html").is_file():
        trilingual_groups.append(("/answers/", "/es/respuestas/", "/pt/respostas/"))

    sitemap_core_path = dist_dir / "sitemap-core.xml"
    sitemap_path = sitemap_core_path if sitemap_core_path.is_file() else (dist_dir / "sitemap.xml")
    sitemap_text = sitemap_path.read_text(encoding="utf-8") if sitemap_path.is_file() else ""
    llms_path = dist_dir / "llms.txt"
    llms_text = llms_path.read_text(encoding="utf-8") if llms_path.is_file() else ""
    llms_full_path = dist_dir / "llms-full.txt"
    llms_full_text = llms_full_path.read_text(encoding="utf-8") if llms_full_path.is_file() else ""

    for required_pt_ptr in (
        f"{SITE_URL}/pt/",
        f"{SITE_URL}/pt/ligas/",
        f"{SITE_URL}/pt/clubes/",
        f"{SITE_URL}/pt/selecoes/",
        f"{SITE_URL}/pt/premios/",
        f"{SITE_URL}/pt/trivia/",
        f"{SITE_URL}/pt/guias/",
        f"{SITE_URL}/pt/ligas/brasileirao/",
        f"{SITE_URL}/pt/ligas/copa-libertadores/",
        f"{SITE_URL}/pt/ligas/copa-do-mundo/",
    ):
        if llms_text and required_pt_ptr not in llms_text:
            errors.append(f"dist/llms.txt missing PT-BR pilot pointer: {required_pt_ptr}")
        if llms_full_text and required_pt_ptr not in llms_full_text:
            errors.append(f"dist/llms-full.txt missing PT-BR pilot pointer: {required_pt_ptr}")

    def _dist_file_for_route(route: str) -> Path:
        if route == "/":
            return dist_dir / "index.html"
        if route.endswith("/"):
            return dist_dir / route.lstrip("/") / "index.html"
        return dist_dir / route.lstrip("/")

    og_image_re = re.compile(r'<meta\s+property="og:image"\s+content="([^"]+)"')
    max_og_bytes = 150 * 1024

    for en_path, es_path, pt_path in trilingual_groups:
        en_url = f"{SITE_URL}{en_path}"
        es_url = f"{SITE_URL}{es_path}"
        pt_url = f"{SITE_URL}{pt_path}"
        for lang_code, rel_path, expected_canon in (
            ("en", en_path, en_url),
            ("es", es_path, es_url),
            ("pt", pt_path, pt_url),
        ):
            page_file = _dist_file_for_route(rel_path)
            if not page_file.is_file():
                errors.append(f"Missing PT-BR pilot/LatAm page in dist/: {rel_path}")
                continue
            html_text = page_file.read_text(encoding="utf-8", errors="ignore")
            if lang_code == "pt" and '<html lang="pt-BR"' not in html_text:
                errors.append(f'PT-BR pilot page missing <html lang="pt-BR">: {rel_path}')
            if f'<link rel="canonical" href="{expected_canon}"' not in html_text:
                errors.append(
                    f"Trilingual pilot page missing self-canonical {expected_canon}: {rel_path}"
                )
            for hreflang, target_url in (
                ("en", en_url),
                ("es", es_url),
                ("pt-BR", pt_url),
                ("x-default", en_url),
            ):
                if (
                    f'<link rel="alternate" hreflang="{hreflang}" href="{target_url}"'
                    not in html_text
                ):
                    errors.append(
                        f"Trilingual pilot page missing hreflang={hreflang} -> {target_url}: {rel_path}"
                    )
            if sitemap_text and f"<loc>{expected_canon}</loc>" not in sitemap_text:
                errors.append(
                    f"Trilingual pilot URL missing from dist/sitemap-core.xml: {expected_canon}"
                )
            if lang_code == "pt":
                og_match = og_image_re.search(html_text)
                if not og_match:
                    errors.append(f"PT-BR pilot page missing og:image: {rel_path}")
                else:
                    og_url = og_match.group(1)
                    if og_url.startswith(f"{SITE_URL}/assets/og/"):
                        og_rel = og_url.removeprefix(f"{SITE_URL}/")
                        og_file = dist_dir / og_rel
                        if not og_file.is_file():
                            errors.append(f"PT-BR pilot og:image missing in dist/: {og_rel}")
                        elif og_file.stat().st_size >= max_og_bytes:
                            errors.append(
                                f"PT-BR pilot og:image exceeds 150 KB ({og_file.stat().st_size} bytes): {og_rel}"
                            )

    # Verify LatAm hubs (brasileirao, copa-libertadores across EN/ES/PT) emit >=600 article words,
    # 5 FAQs, 15-question Quiz schema, and localized ItemList.name.
    for cfg in LATAM_LEAGUE_CONFIGS:
        for lang_code, rel_path in (
            ("en", cfg["en_path"]),
            ("es", cfg["es_path"]),
            ("pt", cfg["pt_path"]),
        ):
            page_file = _dist_file_for_route(rel_path)
            if not page_file.is_file():
                continue
            html_text = page_file.read_text(encoding="utf-8", errors="ignore")
            if '<script type="application/ld+json">' not in html_text:
                continue
            arts = re.findall(r"<article\b[^>]*>(.*?)</article>", html_text, flags=re.DOTALL)
            art_words = len(re.findall(r"\S+", re.sub(r"<[^>]+>", " ", " ".join(arts))))
            if art_words < 600:
                errors.append(f"LatAm hub below 600 article words ({art_words}): {rel_path}")
            faq_count = 0
            quiz_count = 0
            itemlist_name = ""
            for block in re.findall(
                r'<script type="application/ld\+json">(.*?)</script>',
                html_text,
                flags=re.DOTALL,
            ):
                try:
                    data = json.loads(block)
                except ValueError:
                    continue
                nodes = data.get("@graph", [data]) if isinstance(data, dict) else data
                for node in nodes:
                    if not isinstance(node, dict):
                        continue
                    ntype = node.get("@type")
                    if ntype == "FAQPage":
                        faq_count = len(node.get("mainEntity", []))
                    elif ntype == "Quiz":
                        quiz_count = len(node.get("hasPart", []))
                    elif ntype == "ItemList":
                        itemlist_name = str(node.get("name", ""))
            if faq_count < 5:
                errors.append(f"LatAm hub missing 5 FAQPage entries ({faq_count}): {rel_path}")
            if quiz_count < 15:
                errors.append(
                    f"LatAm hub missing 15-question Quiz schema ({quiz_count}): {rel_path}"
                )
            if lang_code in ("es", "pt") and "Trivia Games" in itemlist_name:
                errors.append(
                    f"LatAm hub leaks English ItemList.name '{itemlist_name}': {rel_path}"
                )

    # Validate all PT-BR daily shells for existence, lang="pt-BR", zero English UI chrome leaks,
    # and matching Firebase Hosting _d*.html dynamic rewrites.
    fb_path = (
        firebase_config_path if firebase_config_path is not None else (REPO_ROOT / "firebase.json")
    )
    rewrite_map: dict[str, str] = {}
    if fb_path.is_file():
        try:
            fb_data = json.loads(fb_path.read_text(encoding="utf-8"))
            for rw in fb_data.get("hosting", {}).get("rewrites", []):
                if isinstance(rw, dict) and rw.get("source") and rw.get("destination"):
                    rewrite_map[str(rw["source"])] = str(rw["destination"])
        except (OSError, ValueError):
            rewrite_map = {}

    for gid in PT_PILOT_GAME_IDS:
        rel_route = f"/pt/games/{gid}.html"
        page_file = _dist_file_for_route(rel_route)
        if not page_file.is_file():
            errors.append(f"Missing PT-BR game shell in dist/: {rel_route}")
            continue
        html_text = page_file.read_text(encoding="utf-8", errors="ignore")
        if '<html lang="pt-BR"' not in html_text:
            errors.append(f'PT-BR game shell missing <html lang="pt-BR">: {rel_route}')
        leaks = _find_pt_english_chrome_leaks(html_text)
        if leaks:
            sample = ", ".join(dict.fromkeys(leaks[:5]))
            errors.append(f"PT-BR game shell leaks English UI chrome ({sample}): {rel_route}")
        expected_src = f"/pt/games/{gid}_d*.html"
        if rewrite_map.get(expected_src) != rel_route:
            errors.append(
                f"firebase.json missing PT-BR day-archive rewrite {expected_src} -> {rel_route}"
            )

    errors.extend(
        _verify_pt_support_pages_and_redirects(
            dist_dir,
            firebase_config_path=firebase_config_path,
            site_url=SITE_URL,
        )
    )

    allowed_pt_pilot_canonicals = {
        f"{SITE_URL}{rel_path}" for group in trilingual_groups for rel_path in group
    }
    pt_answers_dir = dist_dir / "pt" / "respostas"
    if pt_answers_dir.is_dir():
        for entry in sorted(pt_answers_dir.iterdir(), key=lambda p: p.name):
            if (
                entry.is_dir()
                and _ANSWERS_HUB_DATE_DIR_RE.match(entry.name)
                and (entry / "index.html").is_file()
            ):
                d_str = entry.name
                allowed_pt_pilot_canonicals.update(
                    (
                        f"{SITE_URL}/answers/{d_str}/",
                        f"{SITE_URL}/es/respuestas/{d_str}/",
                        f"{SITE_URL}/pt/respostas/{d_str}/",
                    )
                )
    errors.extend(
        _verify_global_hreflang_reciprocity(
            dist_dir,
            site_url=SITE_URL,
            allowed_pt_pilot_canonicals=allowed_pt_pilot_canonicals,
        )
    )

    return errors


def _verify_global_hreflang_reciprocity(
    dist_dir: Path,
    *,
    site_url: str = "https://playmaker.best",
    allowed_pt_pilot_canonicals: set[str] | None = None,
) -> list[str]:
    """Scan all staged HTML files under dist/ for global hreflang reciprocity and non-pilot PT-BR isolation."""
    errors: list[str] = []
    canon_re = re.compile(r'<link\s+rel="canonical"\s+href="([^"]+)"')
    hreflang_re = re.compile(r'<link\s+rel="alternate"\s+hreflang="([^"]+)"\s+href="([^"]+)"')
    switcher_re = re.compile(r'<div\b[^>]*\bid="lang-switcher"[^>]*>(.*?)</div>', re.DOTALL)
    pt_link_re = re.compile(r'<a\b[^>]*\bhref="/pt/[^"]*"')

    def _dist_file_for_url(url: str) -> Path | None:
        if not url.startswith(site_url):
            return None
        rel = url.removeprefix(site_url)
        if rel in ("", "/"):
            return dist_dir / "index.html"
        if rel.endswith("/"):
            return dist_dir / rel.lstrip("/") / "index.html"
        return dist_dir / rel.lstrip("/")

    pages: dict[Path, tuple[str | None, list[tuple[str, str]], str]] = {}
    for html_file in sorted(dist_dir.rglob("*.html")):
        if not html_file.is_file():
            continue
        html_text = html_file.read_text(encoding="utf-8", errors="ignore")
        canon_m = canon_re.search(html_text)
        canon_url = canon_m.group(1) if canon_m else None
        hreflangs = hreflang_re.findall(html_text)
        switcher_m = switcher_re.search(html_text)
        switcher_html = switcher_m.group(1) if switcher_m else ""
        pages[html_file] = (canon_url, hreflangs, switcher_html)

    for html_file, (canon_url, hreflangs, switcher_html) in pages.items():
        rel_display = html_file.relative_to(dist_dir).as_posix()

        if allowed_pt_pilot_canonicals is not None and canon_url not in allowed_pt_pilot_canonicals:
            if any(code == "pt-BR" for code, _ in hreflangs):
                errors.append(f"Non-pilot page must not advertise hreflang='pt-BR': {rel_display}")
            if switcher_html and pt_link_re.search(switcher_html):
                errors.append(
                    f"Non-pilot page must not include /pt/ link inside #lang-switcher: {rel_display}"
                )

        # Skip utility pages with no hreflang tags (e.g. 404.html, offline.html).
        if not hreflangs:
            continue

        if not canon_url:
            errors.append(
                f"Page declares hreflang alternates without a canonical URL: {rel_display}"
            )
            continue

        # Verify language-code self-reciprocity (ignoring x-default).
        lang_targets = {target_url for code, target_url in hreflangs if code != "x-default"}
        if canon_url not in lang_targets:
            errors.append(
                f"Page missing self-referencing hreflang for canonical {canon_url}: {rel_display}"
            )

        for code, target_url in hreflangs:
            target_file = _dist_file_for_url(target_url)
            if target_file is None or target_file not in pages:
                errors.append(
                    f"Hreflang target ({code} -> {target_url}) does not resolve to a staged HTML page: {rel_display}"
                )
                continue
            _, target_hreflangs, _ = pages[target_file]
            target_urls = {u for _, u in target_hreflangs}
            if canon_url not in target_urls:
                errors.append(
                    f"Non-reciprocal hreflang ({code} -> {target_url} does not link back to {canon_url}): {rel_display}"
                )

    return errors


def _verify_no_unminified_games_siblings(dist_dir: Path) -> list[str]:
    """Fail if any staged .js or .css file under dist/games/ has a sibling .min.js or .min.css file."""
    games_dir = dist_dir / "games"
    if not games_dir.is_dir():
        return []

    errors: list[str] = []
    for file_path in sorted(games_dir.rglob("*")):
        if not file_path.is_file() or _is_hidden_or_metadata(file_path.name):
            continue
        name = file_path.name
        lower = name.lower()
        sibling_path: Path | None = None
        if lower.endswith(".js") and not lower.endswith(".min.js"):
            sibling_path = file_path.with_name(f"{name[:-3]}.min.js")
        elif lower.endswith(".css") and not lower.endswith(".min.css"):
            sibling_path = file_path.with_name(f"{name[:-4]}.min.css")
        if sibling_path is not None and sibling_path.is_file():
            rel_path = file_path.relative_to(dist_dir).as_posix()
            sibling_rel = sibling_path.relative_to(dist_dir).as_posix()
            errors.append(
                f"Unminified file with minified sibling must not be staged in dist/: {rel_path} "
                f"(minified sibling: {sibling_rel})"
            )
    return errors


def _verify_unique_asset_hashes(dist_dir: Path) -> list[str]:
    """Fail if any byte-identical (exact SHA-256) duplicate files exist under dist/assets/."""
    assets_dir = dist_dir / "assets"
    if not assets_dir.is_dir():
        return []

    by_digest: dict[str, list[tuple[str, int]]] = {}
    for file_path in sorted(assets_dir.rglob("*")):
        if not file_path.is_file() or _is_hidden_or_metadata(file_path.name):
            continue
        raw = file_path.read_bytes()
        digest = hashlib.sha256(raw).hexdigest()
        rel_path = file_path.relative_to(dist_dir).as_posix()
        by_digest.setdefault(digest, []).append((rel_path, len(raw)))

    errors: list[str] = []
    for digest, entries in sorted(by_digest.items(), key=lambda kv: kv[1][0][0]):
        if len(entries) > 1:
            size_bytes = entries[0][1]
            paths = ", ".join(rel for rel, _ in entries)
            errors.append(
                f"Duplicate SHA-256 asset files in dist/assets/ "
                f"({size_bytes} bytes, sha256={digest[:12]}): {paths}"
            )
    return errors


def _verify_day_archive_rewrites(
    dist_dir: Path,
    games_json_path: Path,
    *,
    firebase_config_path: Path | None = None,
) -> list[str]:
    """Verify firebase.json defines _d*.html rewrites to daily shells for all active games."""
    if not games_json_path.is_file():
        return []
    if firebase_config_path is None and not (dist_dir / "es" / "games").is_dir():
        return []
    fb_path = (
        firebase_config_path if firebase_config_path is not None else (REPO_ROOT / "firebase.json")
    )
    if not fb_path.is_file():
        return [f"Missing firebase.json for day-archive rewrite verification: {fb_path}"]
    try:
        fb_data = json.loads(fb_path.read_text(encoding="utf-8"))
        games = json.loads(games_json_path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        return [f"Unable to parse firebase.json or games.json for rewrite verification: {exc}"]

    rewrite_map = {
        str(rw["source"]): str(rw["destination"])
        for rw in fb_data.get("hosting", {}).get("rewrites", [])
        if isinstance(rw, dict) and rw.get("source") and rw.get("destination")
    }
    errors: list[str] = []
    if not isinstance(games, list):
        return errors
    for entry in games:
        if not isinstance(entry, dict) or not _is_active_game_entry(entry):
            continue
        gid = entry.get("id")
        if not isinstance(gid, str) or not gid:
            continue
        for locale_prefix in ("", "es/", "pt/"):
            shell_rel = f"{locale_prefix}games/{gid}.html"
            if not (dist_dir / shell_rel).is_file():
                continue
            expected_src = f"/{locale_prefix}games/{gid}_d*.html"
            expected_dst = f"/{shell_rel}"
            if rewrite_map.get(expected_src) != expected_dst:
                errors.append(
                    f"firebase.json missing day-archive rewrite {expected_src} -> {expected_dst}"
                )
    return errors


def verify_staged_dist(
    dist_dir: Path,
    allowed_root_files: Iterable[str] = ALLOWED_ROOT_FILES,
    allowed_public_dirs: Iterable[str] = ALLOWED_PUBLIC_DIRS,
    forbidden_extensions: frozenset[str] = FORBIDDEN_EXTENSIONS,
    allowed_asset_subdirs: Iterable[str] = ALLOWED_ASSET_SUBDIRS,
    allowed_asset_root_extensions: frozenset[str] = ALLOWED_ASSET_ROOT_EXTENSIONS,
    allowed_marketing_extensions: frozenset[str] = ALLOWED_MARKETING_ASSET_EXTENSIONS,
    max_dist_bytes: int | None = MAX_DIST_BYTES,
    today_date: date | None = None,
    allowed_runtime_games_json_keys: Iterable[str] = ALLOWED_RUNTIME_GAMES_JSON_KEYS,
    max_staged_games_json_bytes: int | None = MAX_STAGED_GAMES_JSON_BYTES,
    expected_league_pack_count: int | None = EXPECTED_LEAGUE_PACK_COUNT,
    max_league_packs_bytes: int | None = MAX_LEAGUE_PACKS_BYTES,
    require_puzzle_archive: bool = True,
    puzzle_archive_retention_days: int | None = PUZZLE_ARCHIVE_RETENTION_DAYS,
    firebase_config_path: Path | None = None,
) -> tuple[list[str], dict[str, int]]:
    """Verify staged dist/ contents and return (errors, stats)."""
    dist_dir = Path(dist_dir).resolve()
    errors: list[str] = []
    allowed_files_set = set(allowed_root_files)
    allowed_dirs_set = set(allowed_public_dirs)
    allowed_asset_subdirs_set = set(allowed_asset_subdirs)

    if not dist_dir.is_dir():
        return [f"Staged dist directory does not exist: {dist_dir}"], {
            "files": 0,
            "bytes": 0,
            "sitemap_routes": 0,
            "sw_assets": 0,
            "active_games": 0,
            "league_pack_files": 0,
        }

    # 1. Verify all allowlisted root files exist.
    for filename in sorted(allowed_files_set):
        if not (dist_dir / filename).is_file():
            errors.append(f"Missing required public root file in dist/: {filename}")

    # 2. Verify all allowlisted public directories exist and are non-empty.
    for dirname in sorted(allowed_dirs_set):
        dir_path = dist_dir / dirname
        if not dir_path.is_dir():
            errors.append(f"Missing required public directory in dist/: {dirname}/")
        elif not any(dir_path.rglob("*")):
            errors.append(f"Public directory in dist/ is empty: {dirname}/")

    # 3. Verify no unexpected top-level entries exist in dist/.
    for entry in sorted(dist_dir.iterdir(), key=lambda p: p.name):
        if entry.is_dir():
            if entry.name not in allowed_dirs_set:
                errors.append(f"Unexpected top-level directory in dist/: {entry.name}/")
        else:
            if entry.name not in allowed_files_set:
                errors.append(f"Unexpected top-level file in dist/: {entry.name}")

    # 3b. Verify assets/ only contains allowlisted subdirectories and root image files.
    assets_dir = dist_dir / "assets"
    if assets_dir.is_dir():
        for subdir in sorted(allowed_asset_subdirs_set):
            sub_path = assets_dir / subdir
            if not sub_path.is_dir():
                errors.append(f"Missing required asset directory in dist/: assets/{subdir}/")
            elif not any(sub_path.rglob("*")):
                errors.append(f"Asset directory in dist/ is empty: assets/{subdir}/")

        for entry in sorted(assets_dir.iterdir(), key=lambda p: p.name):
            if entry.is_dir():
                if entry.name not in allowed_asset_subdirs_set:
                    errors.append(f"Unexpected asset directory in dist/: assets/{entry.name}/")
            else:
                if entry.suffix.lower() not in allowed_asset_root_extensions:
                    errors.append(
                        f"Unexpected non-image root file in dist/assets/: assets/{entry.name}"
                    )

        marketing_dir = assets_dir / "marketing"
        if marketing_dir.is_dir():
            for mfile in sorted(marketing_dir.rglob("*")):
                if not mfile.is_file() or _is_hidden_or_metadata(mfile.name):
                    continue
                if mfile.suffix.lower() not in allowed_marketing_extensions:
                    rel_m = mfile.relative_to(dist_dir).as_posix()
                    errors.append(
                        f"Uncompressed or non-web marketing asset must not be staged in dist/: {rel_m} "
                        f"(allowed: {', '.join(sorted(allowed_marketing_extensions))})"
                    )

        errors.extend(_verify_unique_asset_hashes(dist_dir))

    # 4. Walk every file in dist/ and reject dotfiles, OS metadata, and forbidden extensions.
    total_files = 0
    total_bytes = 0
    dir_bytes: dict[str, int] = {}
    for root, dirs, files in os.walk(dist_dir):
        rel_root = Path(root).relative_to(dist_dir)
        top_bucket = f"{rel_root.parts[0]}/" if rel_root.parts else "<root>"
        for dname in dirs:
            if _is_hidden_or_metadata(dname):
                rel = (rel_root / dname).as_posix()
                errors.append(f"Forbidden hidden/metadata directory in dist/: {rel}/")
        for fname in files:
            total_files += 1
            file_path = Path(root) / fname
            file_size = file_path.stat().st_size
            total_bytes += file_size
            dir_bytes[top_bucket] = dir_bytes.get(top_bucket, 0) + file_size
            rel_path = (rel_root / fname).as_posix()
            if _is_hidden_or_metadata(fname):
                errors.append(f"Forbidden hidden/metadata file in dist/: {rel_path}")
            ext = Path(fname).suffix.lower()
            if ext in forbidden_extensions:
                errors.append(f"Forbidden file extension ({ext}) in dist/: {rel_path}")
            if rel_root == Path("games") and fname in EXCLUDED_GAMES_SOURCE_FILES:
                errors.append(
                    f"Unminified runtime source file must not be staged in dist/: {rel_path}"
                )
            if (
                rel_root in (Path("games"), Path("es") / "games", Path("pt") / "games")
                and _STATIC_DAY_ARCHIVE_HTML_RE.search(fname) is not None
            ):
                errors.append(
                    f"Static day-archive HTML file must not be staged in dist/ "
                    f"(use firebase.json _d*.html rewrites): {rel_path}"
                )

    # 4a. Reject any unminified .js or .css file under dist/games/ that has a .min. sibling.
    errors.extend(_verify_no_unminified_games_siblings(dist_dir))

    # 4b. Enforce byte-size guard.
    if max_dist_bytes is not None and total_bytes > max_dist_bytes:
        actual_mib = total_bytes / (1024 * 1024)
        limit_mib = max_dist_bytes / (1024 * 1024)
        errors.append(
            f"Staged dist/ size ({actual_mib:.2f} MiB / {total_bytes} bytes) "
            f"exceeds ceiling ({limit_mib:.2f} MiB / {max_dist_bytes} bytes)"
        )

    # 5. Verify sitemap.xml routes exist in dist/.
    sitemap_routes = 0
    sitemap_path = dist_dir / "sitemap.xml"
    if sitemap_path.is_file():
        for rel in _extract_sitemap_paths(sitemap_path):
            sitemap_routes += 1
            if not (dist_dir / rel).is_file():
                errors.append(f"Sitemap route missing from dist/: {rel}")

    # 6. Verify sw.js PRECACHE_ASSETS exist in dist/.
    sw_assets = 0
    sw_path = dist_dir / "sw.js"
    if sw_path.is_file():
        for rel in _extract_sw_precache_paths(sw_path):
            sw_assets += 1
            if not (dist_dir / rel).is_file():
                errors.append(f"Service worker precache asset missing from dist/: {rel}")

    # 7. Verify dist/games.json runtime schema, byte ceiling, and active game pages.
    active_games = 0
    games_json_path = dist_dir / "games.json"
    if games_json_path.is_file():
        try:
            errors.extend(
                _verify_staged_games_json(
                    games_json_path,
                    allowed_keys=frozenset(allowed_runtime_games_json_keys),
                    max_bytes=max_staged_games_json_bytes,
                )
            )
            for rel in _extract_active_game_paths(games_json_path):
                active_games += 1
                if not (dist_dir / rel).is_file():
                    errors.append(f"Active game page missing from dist/: {rel}")
            errors.extend(
                _verify_day_archive_rewrites(
                    dist_dir,
                    games_json_path,
                    firebase_config_path=firebase_config_path,
                )
            )
        except (ValueError, json.JSONDecodeError) as exc:
            errors.append(f"Invalid games.json in dist/: {exc}")

    # 8. Verify games/puzzles/ archive contains only published puzzles within the rolling retention window.
    puzzle_archive_errors, puzzle_archive_files = _verify_puzzle_archive_dir(
        dist_dir,
        games_json_path,
        today_date=today_date,
        require_puzzle_archive=require_puzzle_archive,
        retention_days=puzzle_archive_retention_days,
    )
    errors.extend(puzzle_archive_errors)

    # 9. Verify games/league-packs/ contains all expected valid, non-empty league packs within budget.
    league_pack_errors, league_pack_files = _verify_league_packs_dir(
        dist_dir,
        expected_pack_count=expected_league_pack_count,
        max_bytes=max_league_packs_bytes,
    )
    errors.extend(league_pack_errors)

    # 9b. Verify games/pools/ contains every referenced pc_names_*.json pool and zero unreferenced orphans.
    name_pool_errors, name_pool_files = _verify_games_pools_dir(dist_dir)
    errors.extend(name_pool_errors)

    # 10. Verify every ESM chunk imported by dist/games/footy-ui.min.js and dist/games/footy-shell.min.js
    # exists under dist/games/chunks/, and every staged HTML page loading either bundle preloads all
    # transitive static chunks with valid chunk targets and matching relative/root prefixes.
    static_entry_re = re.compile(r"""(?:\bfrom|\bimport)\s*['"]\./chunks/([^'"]+\.js)['"]""")
    static_chunk_re = re.compile(r"""(?:\bfrom|\bimport)\s*['"]\./([^/'"]+\.js)['"]""")

    def _collect_transitive_static_chunks(entry_text: str) -> list[str]:
        visited: set[str] = set()
        queue: list[str] = []
        for cname in static_entry_re.findall(entry_text):
            if cname not in visited:
                visited.add(cname)
                queue.append(cname)
        while queue:
            current = queue.pop(0)
            cpath = dist_dir / "games" / "chunks" / current
            if not cpath.is_file():
                continue
            ctext = cpath.read_text(encoding="utf-8")
            for dep in static_chunk_re.findall(ctext):
                if dep not in visited:
                    visited.add(dep)
                    queue.append(dep)
        return sorted(visited)

    entry_static_chunks: dict[str, list[str]] = {}
    for entry_name in ("footy-ui.min.js", "footy-shell.min.js"):
        entry_min = dist_dir / "games" / entry_name
        if not entry_min.is_file():
            continue
        entry_text = entry_min.read_text(encoding="utf-8")
        chunk_refs = sorted(set(re.findall(r"""['"]\./(chunks/[^'"]+\.js)['"]""", entry_text)))
        for chunk_rel in chunk_refs:
            chunk_path = dist_dir / "games" / chunk_rel
            if not chunk_path.is_file():
                errors.append(
                    f"Missing ESM chunk referenced by games/{entry_name} in dist/: games/{chunk_rel}"
                )
        entry_static_chunks[entry_name] = _collect_transitive_static_chunks(entry_text)

    if entry_static_chunks:
        preload_re = re.compile(
            r"""<link\s+rel=["']modulepreload["']\s+href=["'](((?:\.\./|/)*)games/chunks/([^"']+\.js))["']"""
        )
        css_prefix_re = re.compile(
            r"""<link\s+rel=["']stylesheet["']\s+href=["']((?:\.\./|/)*)games/footy-ui\.min\.css(?:\?v=[^"']*)?["']"""
        )
        for html_path in sorted(dist_dir.rglob("*.html")):
            html_text = html_path.read_text(encoding="utf-8")
            matched_entry = None
            if "footy-ui.min.js" in html_text and "footy-ui.min.js" in entry_static_chunks:
                matched_entry = "footy-ui.min.js"
            elif "footy-shell.min.js" in html_text and "footy-shell.min.js" in entry_static_chunks:
                matched_entry = "footy-shell.min.js"
            if matched_entry is None:
                continue
            rel_html = html_path.relative_to(dist_dir).as_posix()
            preload_matches = list(preload_re.finditer(html_text))
            found_preloads = sorted(set(m.group(3) for m in preload_matches))
            for chunk_name in found_preloads:
                if not (dist_dir / "games" / "chunks" / chunk_name).is_file():
                    errors.append(
                        f"Missing modulepreload chunk referenced by {rel_html}: games/chunks/{chunk_name}"
                    )
            expected_static = entry_static_chunks[matched_entry]
            missing_static = [c for c in expected_static if c not in found_preloads]
            if missing_static:
                errors.append(
                    f"{rel_html} missing modulepreload for static {matched_entry} chunk(s): {', '.join(missing_static)}"
                )
            css_match = css_prefix_re.search(html_text)
            if css_match:
                expected_prefix = css_match.group(1)
                for m in preload_matches:
                    actual_prefix = m.group(2)
                    if actual_prefix != expected_prefix:
                        errors.append(
                            f"{rel_html} modulepreload href {m.group(1)!r} uses prefix {actual_prefix!r}, expected {expected_prefix!r}"
                        )

    # 11. Verify every staged HTML file includes manifest, theme-color, and apple-touch-icon.
    pwa_errors, html_pwa_checked = _verify_staged_html_pwa_metadata(dist_dir)
    errors.extend(pwa_errors)

    # 12. Verify answers hubs have zero broken internal links and zero live PUZZLE_NUMBER spoilers.
    errors.extend(_verify_answers_hubs(dist_dir, require_puzzle_archive=require_puzzle_archive))

    # 13. Verify all curated League x Mode canonical pages exist with canonical + hreflang parity.
    errors.extend(_verify_curated_league_mode_pages(dist_dir))

    # 14. Verify all 36 entity hub & parent directory pages exist with canonical, hreflang, sitemap, llms.txt, OG parity, and clean copy.
    errors.extend(_verify_entity_hubs(dist_dir))

    # 15. Verify the 16 PT-BR pilot URL groups, 3-way hreflang reciprocity, and LatAm competition hubs.
    if (dist_dir / "pt" / "games").is_dir() and (dist_dir / "pt" / "ligas").is_dir():
        errors.extend(
            _verify_pt_pilot_and_latam_hubs(dist_dir, firebase_config_path=firebase_config_path)
        )

    return errors, {
        "files": total_files,
        "bytes": total_bytes,
        "dir_bytes": dir_bytes,
        "sitemap_routes": sitemap_routes,
        "sw_assets": sw_assets,
        "active_games": active_games,
        "puzzle_archive_files": puzzle_archive_files,
        "league_pack_files": league_pack_files,
        "name_pool_files": name_pool_files,
        "html_pwa_checked": html_pwa_checked,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Stage allowlisted public web assets into dist/ for Firebase Hosting."
    )
    parser.add_argument(
        "--root",
        type=Path,
        default=REPO_ROOT,
        help="Repository root directory (defaults to parent of scripts/).",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=None,
        help="Destination dist directory (defaults to <root>/dist).",
    )
    parser.add_argument(
        "--verify-only",
        action="store_true",
        help="Skip staging and only verify the existing dist directory.",
    )
    parser.add_argument(
        "--max-bytes",
        type=int,
        default=MAX_DIST_BYTES,
        help=f"Maximum allowed staged dist size in bytes (default: {MAX_DIST_BYTES}).",
    )
    args = parser.parse_args(argv)

    repo_root = args.root.resolve()
    dist_dir = args.output.resolve() if args.output is not None else repo_root / "dist"

    if not args.verify_only:
        try:
            stage_hosting_dist(repo_root=repo_root, dist_dir=dist_dir)
        except (FileNotFoundError, ValueError) as exc:
            print(f"[stage_hosting_dist] ERROR: {exc}", file=sys.stderr)
            return 1

    errors, stats = verify_staged_dist(dist_dir, max_dist_bytes=args.max_bytes)
    dir_bytes = stats.get("dir_bytes")
    if isinstance(dir_bytes, dict) and dir_bytes:
        print(format_dist_dir_breakdown(dir_bytes, stats["bytes"], max_dist_bytes=args.max_bytes))

    _, warning_banner = evaluate_dist_utilization(stats["bytes"], max_dist_bytes=args.max_bytes)
    if warning_banner:
        print(warning_banner)

    if errors:
        print(
            f"[stage_hosting_dist] FAILED with {len(errors)} error(s):",
            file=sys.stderr,
        )
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1

    total_mib = stats["bytes"] / (1024 * 1024)
    print(
        "[stage_hosting_dist] OK: "
        f"staged {stats['files']} public files ({total_mib:.2f} MiB / {stats['bytes']} bytes) into {dist_dir} "
        f"({len(ALLOWED_ROOT_FILES)} root files, {len(ALLOWED_PUBLIC_DIRS)} public dirs, "
        f"{stats['active_games']} active game pages, {stats['sitemap_routes']} sitemap routes, "
        f"{stats['sw_assets']} SW precache assets, {stats['html_pwa_checked']} HTML PWA headers verified)."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
