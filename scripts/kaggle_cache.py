"""Shared KaggleHub cache and dataset path resolution helpers (stdlib only).

Provides consistent dataset directory and file resolution across all FootyArcade
data builders and enrichment scripts:
  - Honors the ``KAGGLEHUB_CACHE`` environment variable before ``~/.cache/kagglehub``.
  - Sorts numeric cached version directories by integer value (so ``"679"`` > ``"9"``).
  - Lazily imports ``kagglehub`` only when downloads are requested.
"""

from __future__ import annotations

import os
from collections.abc import Sequence


def get_kaggle_cache_root(home: str | None = None) -> str:
    """Return the KaggleHub cache root directory.

    Checks ``KAGGLEHUB_CACHE`` first and falls back to ``<home>/.cache/kagglehub``.
    """
    env_cache = (os.environ.get("KAGGLEHUB_CACHE") or "").strip()
    if env_cache:
        return os.path.expanduser(env_cache)
    resolved_home = os.path.expanduser("~") if home is None else home
    return os.path.join(resolved_home, ".cache", "kagglehub")


def _dataset_versions_dir(dataset_slug: str, *, home: str | None = None) -> str:
    return os.path.join(get_kaggle_cache_root(home=home), "datasets", dataset_slug, "versions")


def _iter_cached_version_dirs(
    dataset_slug: str,
    *,
    preferred_versions: Sequence[str] | None = None,
    home: str | None = None,
) -> list[str]:
    """Return existing cached version directories in priority order.

    Preferred versions are yielded first (in the order provided), followed by
    all remaining version subdirectories sorted by numeric integer value
    descending (with non-numeric directory names sorted lexicographically after
    numeric ones).
    """
    base_dir = _dataset_versions_dir(dataset_slug, home=home)
    candidates: list[str] = []
    seen: set[str] = set()

    if preferred_versions:
        for version in preferred_versions:
            candidate = os.path.join(base_dir, str(version))
            if os.path.isdir(candidate) and candidate not in seen:
                candidates.append(candidate)
                seen.add(candidate)

    if os.path.isdir(base_dir):
        version_dirs: list[tuple[tuple[int, int | str], str]] = []
        for entry in os.listdir(base_dir):
            full_path = os.path.join(base_dir, entry)
            if os.path.isdir(full_path) and full_path not in seen:
                sort_key: tuple[int, int | str] = (1, int(entry)) if entry.isdigit() else (0, entry)
                version_dirs.append((sort_key, full_path))
        version_dirs.sort(key=lambda item: item[0], reverse=True)
        for _, full_path in version_dirs:
            candidates.append(full_path)
            seen.add(full_path)

    return candidates


def resolve_kaggle_dataset_dir(
    dataset_slug: str,
    *,
    preferred_versions: Sequence[str] | None = None,
    default_version: str | None = None,
    pinned_version: str | None = None,
    home: str | None = None,
) -> str | None:
    """Resolve a local KaggleHub dataset version directory from cache.

    Args:
        dataset_slug: Dataset identifier such as ``"davidcariboo/player-scores"``.
        preferred_versions: Optional ordered list of preferred version names to
            check before scanning all cached versions.
        default_version: Optional fallback version name returned as a path when
            no cached version directory exists. If ``None``, returns ``None``
            when no cached version is found.
        pinned_version: Optional exact version name. When provided, returns the
            pinned version path directly under the cache root without scanning
            other cached versions.
        home: Optional home directory override used when ``KAGGLEHUB_CACHE`` is
            unset.
    """
    base_dir = _dataset_versions_dir(dataset_slug, home=home)
    if pinned_version is not None:
        return os.path.join(base_dir, str(pinned_version))

    candidates = _iter_cached_version_dirs(
        dataset_slug,
        preferred_versions=preferred_versions,
        home=home,
    )
    if candidates:
        return candidates[0]

    if default_version is not None:
        return os.path.join(base_dir, str(default_version))
    return None


def resolve_or_download_kaggle_dataset(
    dataset_slug: str,
    *,
    dataset_path: str | None = None,
    pinned_version: str | None = None,
    preferred_versions: Sequence[str] | None = None,
    default_version: str | None = None,
    allow_download: bool = True,
    home: str | None = None,
) -> str | None:
    """Resolve a KaggleHub dataset path, optionally downloading via ``kagglehub``.

    Returns ``dataset_path`` immediately if provided. Otherwise, when
    ``allow_download`` is ``True``, attempts a lazy ``kagglehub.dataset_download``
    call and falls back to :func:`resolve_kaggle_dataset_dir` if ``kagglehub``
    is unavailable or raises an error.
    """
    if dataset_path:
        return dataset_path

    if allow_download:
        try:
            import kagglehub
        except ImportError:
            kagglehub = None

        if kagglehub is not None:
            handle = (
                f"{dataset_slug}/versions/{pinned_version}"
                if pinned_version is not None
                else dataset_slug
            )
            try:
                return kagglehub.dataset_download(handle)
            except Exception:
                pass

    return resolve_kaggle_dataset_dir(
        dataset_slug,
        preferred_versions=preferred_versions,
        default_version=default_version,
        pinned_version=pinned_version,
        home=home,
    )


def resolve_kaggle_dataset_file(
    dataset_slug: str,
    relative_path: str,
    *,
    preferred_versions: Sequence[str] | None = None,
    pinned_version: str | None = None,
    home: str | None = None,
) -> str | None:
    """Locate a relative file inside the highest-priority cached dataset version.

    Replaces recursive ``sorted(glob.glob(..., recursive=True))[-1]`` lookups
    that sort version directories lexicographically.
    """
    if pinned_version is not None:
        pinned_dir = _dataset_versions_dir(dataset_slug, home=home)
        candidate = os.path.join(pinned_dir, str(pinned_version), relative_path)
        return candidate if os.path.isfile(candidate) else None

    for version_dir in _iter_cached_version_dirs(
        dataset_slug,
        preferred_versions=preferred_versions,
        home=home,
    ):
        candidate = os.path.join(version_dir, relative_path)
        if os.path.isfile(candidate):
            return candidate
    return None
