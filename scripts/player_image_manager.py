"""
scripts/player_image_manager.py

Automated Player Image Resolver and Local Cache Manager.
Resolves Wikimedia Commons P18 portraits first from data/delta/portraits_delta.json,
with Wikipedia / Wikimedia PageImages API fallback, and caches thumbnails locally
in assets/players/{player_slug}.jpg.

Strictly prohibits downloading or emitting Transfermarkt CDN hotlinks
(img.a.transfermarkt.technology).
"""

from __future__ import annotations

import json
import os
import re
import urllib.parse
import urllib.request

try:
    from scripts.alias_utils import normalize_search_text
except ImportError:
    from alias_utils import normalize_search_text

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS_PLAYERS_DIR = os.path.join(BASE_DIR, "assets", "players")
PORTRAITS_DELTA_PATH = os.path.join(BASE_DIR, "data", "delta", "portraits_delta.json")
CROSSWALK_PATH = os.path.join(BASE_DIR, "data", "entity_crosswalk.json")
TRANSFERMARKT_CDN_HOST = "img.a.transfermarkt.technology"

_PORTRAITS_CACHE: tuple[dict[str, str], dict[str, str]] | None = None


def is_transfermarkt_hotlink(url: str | None) -> bool:
    """Return True if the URL points to the prohibited Transfermarkt CDN."""
    return TRANSFERMARKT_CDN_HOST in str(url or "").lower()


def sanitize_filename(name: str) -> str:
    """Sanitizes player name into safe ascii filesystem filename."""
    norm = normalize_search_text(str(name).strip())
    return re.sub(r"[-\s]+", "_", norm)


def load_portraits_delta_maps(
    portraits_path: str = PORTRAITS_DELTA_PATH,
    crosswalk_path: str = CROSSWALK_PATH,
) -> tuple[dict[str, str], dict[str, str]]:
    """Load Wikimedia Commons P18 portrait URL maps keyed by player_id and normalized name."""
    by_id: dict[str, str] = {}
    by_norm_name: dict[str, str] = {}

    if os.path.exists(portraits_path):
        try:
            with open(portraits_path, encoding="utf-8") as f:
                data = json.load(f)
            for pid, rec in (data.get("portraits") or {}).items():
                if not isinstance(rec, dict):
                    continue
                img_url = str(rec.get("image_url") or "").strip()
                if img_url and not is_transfermarkt_hotlink(img_url):
                    by_id[str(pid).strip()] = img_url
        except (OSError, json.JSONDecodeError):
            pass

    if by_id and os.path.exists(crosswalk_path):
        try:
            with open(crosswalk_path, encoding="utf-8") as f:
                cw = json.load(f)
            for pid, rec in (cw.get("players") or {}).items():
                if str(pid) in by_id and isinstance(rec, dict):
                    nm = normalize_search_text(str(rec.get("name") or ""))
                    if nm and nm not in by_norm_name:
                        by_norm_name[nm] = by_id[str(pid)]
        except (OSError, json.JSONDecodeError):
            pass

    return by_id, by_norm_name


def get_wikimedia_portrait_url(
    *,
    player_id: str | int | None = None,
    player_name: str | None = None,
    portraits_path: str = PORTRAITS_DELTA_PATH,
    crosswalk_path: str = CROSSWALK_PATH,
) -> str | None:
    """Resolve a Wikimedia Commons P18 portrait URL from data/delta/portraits_delta.json."""
    global _PORTRAITS_CACHE
    if portraits_path == PORTRAITS_DELTA_PATH and crosswalk_path == CROSSWALK_PATH:
        if _PORTRAITS_CACHE is None:
            _PORTRAITS_CACHE = load_portraits_delta_maps(portraits_path, crosswalk_path)
        by_id, by_norm_name = _PORTRAITS_CACHE
    else:
        by_id, by_norm_name = load_portraits_delta_maps(portraits_path, crosswalk_path)

    if player_id is not None:
        pid_key = str(player_id).strip()
        if pid_key in by_id:
            return by_id[pid_key]
    if player_name:
        norm = normalize_search_text(player_name)
        if norm in by_norm_name:
            return by_norm_name[norm]
    return None


def fetch_wiki_player_image(player_name: str) -> str | None:
    """Queries Wikipedia / Wikimedia API for high-resolution player image."""
    try:
        query = urllib.parse.quote(player_name)
        url = (
            f"https://en.wikipedia.org/w/api.php?action=query&titles={query}"
            "&prop=pageimages&format=json&pithumbsize=1000"
        )
        req = urllib.request.Request(
            url, headers={"User-Agent": "PlaymakerArcade/1.0 (contact@playmaker.best)"}
        )
        with urllib.request.urlopen(req, timeout=8) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            pages = data.get("query", {}).get("pages", {})
            for _, page in pages.items():
                if "thumbnail" in page and "source" in page["thumbnail"]:
                    return page["thumbnail"]["source"]
    except Exception:
        pass
    return None


def download_and_cache_image(image_url: str, dest_path: str) -> bool:
    """Downloads image from a license-compatible remote URL to local destination."""
    if not image_url or is_transfermarkt_hotlink(image_url):
        return False
    try:
        os.makedirs(os.path.dirname(dest_path), exist_ok=True)
        req = urllib.request.Request(
            image_url,
            headers={
                "User-Agent": "PlaymakerArcade/1.0 (https://github.com/shahakz11/FootyArcade; contact@playmaker.best)"
            },
        )
        with urllib.request.urlopen(req, timeout=12) as resp:
            if resp.status == 200:
                with open(dest_path, "wb") as f:
                    f.write(resp.read())
                return True
    except Exception:
        pass
    return False


def resolve_player_image_path(
    player_name: str,
    dataset_image_url: str | None = None,
    force_download: bool = False,
    *,
    player_id: str | int | None = None,
    assets_dir: str = ASSETS_PLAYERS_DIR,
    portraits_path: str = PORTRAITS_DELTA_PATH,
    crosswalk_path: str = CROSSWALK_PATH,
) -> str:
    """Returns absolute local path to cached player portrait in assets/players/.

    Resolution priority:
      1. Existing local cached thumbnail in ``assets/players/{slug}.jpg``
      2. Wikimedia Commons ``P18`` portrait from ``data/delta/portraits_delta.json``
      3. Wikipedia PageImages API fallback
      4. Non-Transfermarkt ``dataset_image_url`` (never hotlinks Transfermarkt CDN)
    """
    os.makedirs(assets_dir, exist_ok=True)
    slug = sanitize_filename(player_name)
    local_path = os.path.join(assets_dir, f"{slug}.jpg")

    if os.path.exists(local_path) and os.path.getsize(local_path) > 1000 and not force_download:
        return local_path

    # 1. Resolve Wikimedia Commons P18 image first from data/delta/portraits_delta.json
    p18_url = get_wikimedia_portrait_url(
        player_id=player_id,
        player_name=player_name,
        portraits_path=portraits_path,
        crosswalk_path=crosswalk_path,
    )
    if p18_url and download_and_cache_image(p18_url, local_path):
        return local_path

    # 2. Fall back to Wikipedia / Wikimedia PageImages API
    wiki_url = fetch_wiki_player_image(player_name)
    if wiki_url and download_and_cache_image(wiki_url, local_path):
        return local_path

    # 3. Allow non-Transfermarkt dataset URLs (e.g. Wikimedia URL passed explicitly)
    if (
        dataset_image_url
        and "default.jpg" not in dataset_image_url
        and dataset_image_url.startswith("http")
        and not is_transfermarkt_hotlink(dataset_image_url)
    ):
        if download_and_cache_image(dataset_image_url, local_path):
            return local_path

    return local_path
