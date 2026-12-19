"""
scripts/csv_prefix_utils.py

Shared helpers for reading preserved raw CSV prefixes (game_day <= preserve_max_day)
byte-for-byte across daily puzzle dataset builders.
"""

from __future__ import annotations

import csv
import os
from collections.abc import Callable


def read_existing_csv_prefix(
    csv_path: str,
    preserve_max_day: int = 180,
    on_row: Callable[[list[str], dict[str, int]], None] | None = None,
) -> tuple[str, list[str] | None, int]:
    """Read exact raw header and matching rows for game_day <= preserve_max_day.

    Returns ``(raw_prefix, header, max_day)`` or ``("", None, 0)`` when the file
    does not exist, is empty, or ``preserve_max_day <= 0``.
    """
    if not os.path.exists(csv_path) or preserve_max_day <= 0:
        return "", None, 0
    with open(csv_path, encoding="utf-8", newline="") as f:
        raw_lines = f.readlines()
    if not raw_lines:
        return "", None, 0

    header = next(csv.reader([raw_lines[0]]))
    gday_idx = header.index("game_day")
    header_index_map: dict[str, int] = {}
    for idx, col in enumerate(header):
        header_index_map.setdefault(col, idx)

    kept_lines = [raw_lines[0]]
    max_day = 0
    for line in raw_lines[1:]:
        if not line.strip():
            continue
        row = next(csv.reader([line]))
        day = int(float(row[gday_idx]))
        if day <= preserve_max_day:
            kept_lines.append(line)
            if day > max_day:
                max_day = day
            if on_row is not None:
                on_row(row, header_index_map)

    raw_prefix = "".join(kept_lines)
    if raw_prefix and not raw_prefix.endswith("\n"):
        raw_prefix += "\n"
    return raw_prefix, header, max_day


def read_existing_csv_prefix_df(csv_path: str, preserve_max_day: int = 180):
    """Read raw CSV prefix and a filtered pandas DataFrame for game_day <= preserve_max_day.

    Lazily imports ``pandas`` so callers of :func:`read_existing_csv_prefix` stay stdlib-only.
    Returns ``(raw_prefix, header, max_day, existing_df)``.
    """
    raw_prefix, header, max_day = read_existing_csv_prefix(
        csv_path, preserve_max_day=preserve_max_day
    )
    import pandas as pd

    if header is None:
        return "", None, 0, pd.DataFrame()
    existing_df = pd.read_csv(csv_path)
    existing_df = existing_df[existing_df["game_day"] <= preserve_max_day].copy()
    return raw_prefix, header, max_day, existing_df
