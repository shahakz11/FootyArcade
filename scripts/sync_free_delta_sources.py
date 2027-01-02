#!/usr/bin/env python3
"""
scripts/sync_free_delta_sources.py — Free Wikidata CC0 + football-data.org Delta Sync
=====================================================================================
Fetches post-2026-07-01 incremental football deltas using strictly $0, license-compatible
sources (zero paid APIs, zero Transfermarkt scraping, zero kagglehub calls):

1. Wikidata CC0 1.0 SPARQL (https://query.wikidata.org/sparql):
   - Sequential rate-safe batches (respecting the 60s query timeout and <=5 parallel cap)
     with a descriptive User-Agent header.
   - Post-2026-07-01 ``P54`` club & national-team stints (``P580`` start date, ``P582``
     end date, ``P1350`` appearances, ``P1351`` goals) -> ``data/delta/club_stints_delta.json``.
   - ``P18`` Wikimedia Commons portrait filenames -> ``data/delta/portraits_delta.json``.

2. football-data.org Free Tier (https://api.football-data.org/v4):
   - Enforces a minimum 6.5-second sleep between requests (10 calls/minute cap).
   - Fetches current-season teams/squads and top scorers for ``PL``, ``PD``, ``SA``,
     ``BL1``, ``FL1``, and ``CL`` when ``FOOTBALL_DATA_API_KEY`` is configured.
   - Runs cleanly with zero API keys (preserving existing cached delta records or writing
     schema-valid empty competition buckets without failing).
   - Outputs ``data/delta/squads_delta.json`` and ``data/delta/scorers_delta.json``.

Zero third-party dependencies (Python stdlib only).
"""

from __future__ import annotations

import argparse
import datetime
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

from scripts.alias_utils import (
    is_national_team_country_name,
    is_womens_club_name,
    is_youth_or_reserve_club_name,
    load_aliases_config,
)
from scripts.sync_entity_crosswalk import (
    ARCHIVE_CUTOFF_DATE,
    DEFAULT_OUTPUT_PATH as DEFAULT_CROSSWALK_PATH,
    build_club_lookup_indices,
    build_player_lookup_indices,
    extract_qid,
    resolve_club_candidate,
    resolve_player_candidate,
    run_sparql_query,
)

USER_AGENT = (
    "FootyArcadeFreeDeltaSync/1.0 (https://github.com/shahakz11/FootyArcade; CC0 open data)"
)
FOOTBALL_DATA_API_BASE = "https://api.football-data.org/v4"
FOOTBALL_DATA_COMPETITIONS: tuple[str, ...] = ("PL", "PD", "SA", "BL1", "FL1", "CL")
MIN_FOOTBALL_DATA_INTERVAL_SECONDS = 6.5
WIKIDATA_MAX_QUERY_TIMEOUT_SECONDS = 55
DEFAULT_DELTA_DIR = os.path.join(PROJECT_ROOT, "data", "delta")


def build_wikimedia_commons_filepath_url(filename: str, *, width: int = 300) -> str:
    """Build a canonical Wikimedia Commons Special:FilePath thumbnail URL from a P18 filename."""
    raw = str(filename or "").strip()
    if not raw:
        return ""
    if "Special:FilePath/" in raw:
        raw = raw.split("Special:FilePath/", 1)[1]
    elif "/" in raw and raw.startswith("http"):
        raw = raw.rsplit("/", 1)[-1]
    decoded = urllib.parse.unquote(raw).split("?", 1)[0].strip()
    if decoded.lower().startswith("file:"):
        decoded = decoded[5:].strip()
    if not decoded:
        return ""
    encoded = urllib.parse.quote(decoded.replace(" ", "_"), safe="()!$'*,;:@&=+")
    if width and width > 0:
        return f"https://commons.wikimedia.org/wiki/Special:FilePath/{encoded}?width={int(width)}"
    return f"https://commons.wikimedia.org/wiki/Special:FilePath/{encoded}"


def extract_commons_filename(p18_value: str) -> str:
    """Extract normalized Wikimedia Commons filename from a Wikidata P18 binding value."""
    raw = str(p18_value or "").strip()
    if not raw:
        return ""
    if "Special:FilePath/" in raw:
        raw = raw.split("Special:FilePath/", 1)[1]
    elif "/" in raw and raw.startswith("http"):
        raw = raw.rsplit("/", 1)[-1]
    decoded = urllib.parse.unquote(raw).split("?", 1)[0].strip()
    if decoded.lower().startswith("file:"):
        decoded = decoded[5:].strip()
    return decoded.replace(" ", "_")


def _parse_optional_int(raw: Any) -> int | None:
    if raw is None or raw == "":
        return None
    try:
        return int(float(str(raw).strip()))
    except (TypeError, ValueError):
        return None


def _parse_iso_date_prefix(raw: Any) -> str | None:
    s = str(raw or "").strip()
    if len(s) >= 10 and s[4] == "-" and s[7] == "-":
        return s[:10]
    return None


def is_excluded_club_stint_name(club_name: str) -> bool:
    """Return True if a club label represents a national, youth, reserve, or women's team."""
    raw = str(club_name or "").strip()
    if not raw:
        return True
    lowered = raw.lower()
    if (
        "national football team" in lowered
        or "national soccer team" in lowered
        or "national team" in lowered
        or "olympic football team" in lowered
        or " men's national " in lowered
        or " women's national " in lowered
        or lowered.endswith(" national")
    ):
        return True
    if is_national_team_country_name(raw):
        return True
    if is_youth_or_reserve_club_name(raw):
        return True
    if is_womens_club_name(raw):
        return True
    return False


def _extract_corroborated_squad_pairs(
    squads_by_comp: dict[str, Any] | None,
) -> set[tuple[str, str]]:
    """Extract (player_id_str, club_id_str) pairs corroborated by active squad records."""
    pairs: set[tuple[str, str]] = set()
    if not isinstance(squads_by_comp, dict):
        return pairs
    for comp_data in squads_by_comp.values():
        if not isinstance(comp_data, dict):
            continue
        for team in comp_data.get("teams") or []:
            if not isinstance(team, dict):
                continue
            cid = team.get("club_id")
            if cid is None:
                continue
            cid_str = str(cid).strip()
            if not cid_str:
                continue
            for member in team.get("squad") or []:
                if not isinstance(member, dict):
                    continue
                if member.get("resolution_status") != "matched":
                    continue
                pid = member.get("player_id")
                if pid is not None:
                    pid_str = str(pid).strip()
                    if pid_str:
                        pairs.add((pid_str, cid_str))
    return pairs


def canonicalize_and_filter_club_stints(
    stints: list[dict[str, Any]],
    *,
    all_clubs: list[dict[str, Any]],
    crosswalk: dict[str, Any] | None = None,
    alias_config: dict[str, Any] | None = None,
    squads_by_comp: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """Resolve stints to canonical all_clubs.json entries and filter invalid/unverified rows.

    Excludes:
      - National teams, youth/reserve teams, and women's teams.
      - Rows whose club cannot be deterministically resolved to a canonical all_clubs.json
        entry (including unresolved club_id: null rows).
      - Uncorroborated zero-appearance or null-appearance rows (unless corroborated by an
        active matched squad record in squads_by_comp).
    """
    club_id_to_name: dict[str, str] = {}
    for club in all_clubs or []:
        if not isinstance(club, dict):
            continue
        cid = club.get("club_id")
        cname = str(club.get("name") or "").strip()
        if cid is not None and cname:
            club_id_to_name[str(cid).strip()] = cname

    club_qid_to_id: dict[str, str] = {}
    if isinstance(crosswalk, dict):
        for cid_str, rec in (crosswalk.get("clubs") or {}).items():
            if not isinstance(rec, dict):
                continue
            qid = str(rec.get("wikidata_qid") or "").strip()
            cid_clean = str(cid_str).strip()
            if qid and cid_clean in club_id_to_name:
                club_qid_to_id[qid] = cid_clean

    club_indices = build_club_lookup_indices(all_clubs or [], alias_config or {})
    corroborated_pairs = _extract_corroborated_squad_pairs(squads_by_comp)

    deduped: dict[tuple[str, str, str], dict[str, Any]] = {}
    for stint in stints or []:
        if not isinstance(stint, dict):
            continue
        raw_pid = stint.get("player_id")
        if raw_pid is None or str(raw_pid).strip() == "":
            continue
        pid_str = str(raw_pid).strip()

        raw_name = str(stint.get("club_name") or "").strip()
        if raw_name and is_excluded_club_stint_name(raw_name):
            continue

        raw_cid = stint.get("club_id")
        raw_qid = str(stint.get("club_wikidata_qid") or "").strip()

        resolved_cid: str | None = None
        if raw_cid is not None and str(raw_cid).strip() in club_id_to_name:
            resolved_cid = str(raw_cid).strip()
        elif raw_qid and raw_qid in club_qid_to_id:
            resolved_cid = club_qid_to_id[raw_qid]
        elif raw_cid is not None and raw_name:
            status, resolved = resolve_club_candidate(
                name=raw_name,
                club_indices=club_indices,
                transfermarkt_id=str(raw_cid).strip(),
            )
            if status == "matched" and isinstance(resolved, dict):
                cand_cid = str(resolved.get("club_id") or "").strip()
                if cand_cid in club_id_to_name:
                    resolved_cid = cand_cid

        # Exclude unresolved or club_id: null rows
        if not resolved_cid or resolved_cid not in club_id_to_name:
            continue

        canonical_name = club_id_to_name[resolved_cid]
        if is_excluded_club_stint_name(canonical_name):
            continue

        apps = _parse_optional_int(stint.get("appearances"))
        is_corroborated = (pid_str, resolved_cid) in corroborated_pairs
        if (apps is None or apps <= 0) and not is_corroborated:
            continue

        start_date = _parse_iso_date_prefix(stint.get("start_date"))
        end_date = _parse_iso_date_prefix(stint.get("end_date"))
        dedupe_key = (pid_str, resolved_cid, start_date or end_date or "")

        cleaned_row = {
            "player_id": int(pid_str) if pid_str.isdigit() else pid_str,
            "player_wikidata_qid": stint.get("player_wikidata_qid"),
            "club_id": int(resolved_cid) if resolved_cid.isdigit() else resolved_cid,
            "club_wikidata_qid": raw_qid or None,
            "club_name": canonical_name,
            "start_date": start_date,
            "end_date": end_date,
            "appearances": apps,
            "goals": _parse_optional_int(stint.get("goals")),
            "source": str(stint.get("source") or "wikidata_cc0_p54"),
        }
        prev = deduped.get(dedupe_key)
        if prev is None or (apps or 0) > (prev.get("appearances") or 0):
            deduped[dedupe_key] = cleaned_row

    result = list(deduped.values())
    result.sort(
        key=lambda s: (
            str(s.get("player_id") or ""),
            str(s.get("start_date") or ""),
            str(s.get("club_id") or ""),
        )
    )
    return result


def fetch_wikidata_post_cutoff_stints(
    player_qid_to_id: dict[str, str],
    club_qid_to_id: dict[str, str],
    *,
    cutoff_date: str = ARCHIVE_CUTOFF_DATE,
    batch_size: int = 180,
    sleep_seconds: float = 0.6,
    sparql_runner=None,
) -> list[dict[str, Any]]:
    """Fetch post-cutoff P54 club & national-team stints sequentially from Wikidata SPARQL."""
    runner = sparql_runner or (
        lambda q: run_sparql_query(
            q, timeout=WIKIDATA_MAX_QUERY_TIMEOUT_SECONDS, user_agent=USER_AGENT
        )
    )
    qids = sorted(player_qid_to_id.keys())
    stints: list[dict[str, Any]] = []
    seen_keys: set[tuple[str, str, str]] = set()

    for start in range(0, len(qids), batch_size):
        batch = qids[start : start + batch_size]
        values = " ".join(f"wd:{qid}" for qid in batch)
        query = f"""
        SELECT ?player ?team ?teamLabel ?teamTmId ?start ?end ?apps ?goals WHERE {{
          VALUES ?player {{ {values} }}
          ?player p:P54 ?stmt .
          ?stmt ps:P54 ?team .
          OPTIONAL {{ ?stmt pq:P580 ?start . }}
          OPTIONAL {{ ?stmt pq:P582 ?end . }}
          OPTIONAL {{ ?stmt pq:P1350 ?apps . }}
          OPTIONAL {{ ?stmt pq:P1351 ?goals . }}
          OPTIONAL {{ ?team wdt:P7223 ?teamTmId . }}
          FILTER(
            (BOUND(?start) && ?start >= "{cutoff_date}T00:00:00Z"^^xsd:dateTime) ||
            (BOUND(?end) && ?end >= "{cutoff_date}T00:00:00Z"^^xsd:dateTime)
          )
          SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en". }}
        }}
        """
        bindings = runner(query)
        for row in bindings:
            p_qid = extract_qid((row.get("player") or {}).get("value"))
            t_qid = extract_qid((row.get("team") or {}).get("value"))
            pid_str = player_qid_to_id.get(p_qid)
            if not pid_str or not t_qid:
                continue
            start_date = _parse_iso_date_prefix((row.get("start") or {}).get("value"))
            end_date = _parse_iso_date_prefix((row.get("end") or {}).get("value"))
            team_label = str((row.get("teamLabel") or {}).get("value") or "").strip()
            team_tm_id = str((row.get("teamTmId") or {}).get("value") or "").strip() or None
            club_id = club_qid_to_id.get(t_qid) or team_tm_id
            dedupe_key = (pid_str, t_qid, start_date or end_date or "")
            if dedupe_key in seen_keys:
                continue
            seen_keys.add(dedupe_key)
            stints.append(
                {
                    "player_id": int(pid_str) if pid_str.isdigit() else pid_str,
                    "player_wikidata_qid": p_qid,
                    "club_id": int(club_id) if club_id and str(club_id).isdigit() else club_id,
                    "club_wikidata_qid": t_qid,
                    "club_name": team_label,
                    "start_date": start_date,
                    "end_date": end_date,
                    "appearances": _parse_optional_int((row.get("apps") or {}).get("value")),
                    "goals": _parse_optional_int((row.get("goals") or {}).get("value")),
                    "source": "wikidata_cc0_p54",
                }
            )
        if start + batch_size < len(qids) and sleep_seconds > 0:
            time.sleep(sleep_seconds)

    stints.sort(
        key=lambda s: (
            str(s.get("player_id") or ""),
            str(s.get("start_date") or ""),
            str(s.get("club_wikidata_qid") or ""),
        )
    )
    return stints


def fetch_wikidata_p18_portraits(
    player_qid_to_id: dict[str, str],
    *,
    batch_size: int = 220,
    sleep_seconds: float = 0.6,
    sparql_runner=None,
) -> dict[str, dict[str, Any]]:
    """Fetch P18 Wikimedia Commons portrait filenames sequentially from Wikidata SPARQL."""
    runner = sparql_runner or (
        lambda q: run_sparql_query(
            q, timeout=WIKIDATA_MAX_QUERY_TIMEOUT_SECONDS, user_agent=USER_AGENT
        )
    )
    qids = sorted(player_qid_to_id.keys())
    portraits: dict[str, dict[str, Any]] = {}

    for start in range(0, len(qids), batch_size):
        batch = qids[start : start + batch_size]
        values = " ".join(f"wd:{qid}" for qid in batch)
        query = f"""
        SELECT ?player ?image WHERE {{
          VALUES ?player {{ {values} }}
          ?player wdt:P18 ?image .
        }}
        """
        bindings = runner(query)
        for row in bindings:
            p_qid = extract_qid((row.get("player") or {}).get("value"))
            pid_str = player_qid_to_id.get(p_qid)
            raw_img = str((row.get("image") or {}).get("value") or "").strip()
            if not pid_str or not raw_img or pid_str in portraits:
                continue
            filename = extract_commons_filename(raw_img)
            if not filename:
                continue
            portraits[pid_str] = {
                "player_id": int(pid_str) if pid_str.isdigit() else pid_str,
                "wikidata_qid": p_qid,
                "commons_filename": filename,
                "image_url": build_wikimedia_commons_filepath_url(filename, width=300),
                "source": "wikimedia_commons_p18",
            }
        if start + batch_size < len(qids) and sleep_seconds > 0:
            time.sleep(sleep_seconds)

    return dict(
        sorted(portraits.items(), key=lambda kv: (0, int(kv[0])) if kv[0].isdigit() else (1, kv[0]))
    )


class RateLimitedFootballDataClient:
    """Rate-limited football-data.org Free Tier HTTP client (<=10 calls/min, >=6.5s interval)."""

    def __init__(
        self,
        api_key: str | None = None,
        *,
        min_interval_seconds: float = MIN_FOOTBALL_DATA_INTERVAL_SECONDS,
        sleep_fn=time.sleep,
        monotonic_fn=time.monotonic,
        urlopen_fn=urllib.request.urlopen,
    ):
        self.api_key = (api_key or "").strip()
        self.min_interval_seconds = max(
            float(min_interval_seconds), MIN_FOOTBALL_DATA_INTERVAL_SECONDS
        )
        self._sleep = sleep_fn
        self._monotonic = monotonic_fn
        self._urlopen = urlopen_fn
        self._last_request_ts: float | None = None

    def _wait_for_rate_limit(self) -> None:
        if self._last_request_ts is not None:
            elapsed = self._monotonic() - self._last_request_ts
            remaining = self.min_interval_seconds - elapsed
            if remaining > 0:
                self._sleep(remaining)
        self._last_request_ts = self._monotonic()

    def get_json(self, path: str, *, timeout: int = 20) -> dict[str, Any] | None:
        if not self.api_key:
            return None
        self._wait_for_rate_limit()
        url = f"{FOOTBALL_DATA_API_BASE}/{path.lstrip('/')}"
        req = urllib.request.Request(
            url,
            headers={
                "X-Auth-Token": self.api_key,
                "User-Agent": USER_AGENT,
                "Accept": "application/json",
            },
        )
        try:
            with self._urlopen(req, timeout=timeout) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            print(f"⚠️ football-data.org HTTP {exc.code} for {path}", file=sys.stderr)
            return None
        except Exception as exc:
            print(f"⚠️ football-data.org request error for {path}: {exc}", file=sys.stderr)
            return None


def normalize_football_data_squads(
    comp_code: str,
    payload: dict[str, Any],
    *,
    club_indices: dict[str, Any],
    player_indices: dict[str, Any],
    fd_club_id_to_canonical: dict[int, str],
) -> dict[str, Any]:
    """Normalize a /v4/competitions/{comp}/teams payload into canonical squad records."""
    season_obj = payload.get("season") or {}
    club_by_id = club_indices.get("by_id") or {}
    teams_out: list[dict[str, Any]] = []
    for team in payload.get("teams") or []:
        if not isinstance(team, dict):
            continue
        fd_team_id = team.get("id")
        t_name = str(team.get("name") or team.get("shortName") or "").strip()
        canonical_cid = (
            fd_club_id_to_canonical.get(fd_team_id) if isinstance(fd_team_id, int) else None
        )
        if not canonical_cid and t_name:
            status, resolved = resolve_club_candidate(name=t_name, club_indices=club_indices)
            if status == "matched" and isinstance(resolved, dict):
                canonical_cid = str(resolved["club_id"])
        if canonical_cid and str(canonical_cid) in club_by_id:
            t_name = str(club_by_id[str(canonical_cid)].get("name") or t_name).strip()

        squad_out: list[dict[str, Any]] = []
        for member in team.get("squad") or []:
            if not isinstance(member, dict):
                continue
            m_name = str(member.get("name") or "").strip()
            if not m_name:
                continue
            dob = _parse_iso_date_prefix(member.get("dateOfBirth"))
            nat = str(member.get("nationality") or "").strip()
            pos = str(member.get("position") or "").strip()
            status, resolved = resolve_player_candidate(
                name=m_name,
                player_indices=player_indices,
                date_of_birth=dob,
                nationalities=[nat] if nat else None,
                position_labels=[pos] if pos else None,
            )
            pid = (
                resolved["player_id"]
                if status == "matched" and isinstance(resolved, dict)
                else None
            )
            squad_out.append(
                {
                    "player_id": pid,
                    "football_data_player_id": member.get("id"),
                    "name": m_name,
                    "position": pos or None,
                    "date_of_birth": dob,
                    "nationality": nat or None,
                    "resolution_status": status,
                }
            )
        teams_out.append(
            {
                "club_id": int(canonical_cid)
                if canonical_cid and str(canonical_cid).isdigit()
                else canonical_cid,
                "football_data_team_id": fd_team_id,
                "name": t_name,
                "squad": squad_out,
            }
        )
    return {
        "competition": comp_code,
        "season_start": season_obj.get("startDate"),
        "season_end": season_obj.get("endDate"),
        "team_count": len(teams_out),
        "teams": teams_out,
    }


def normalize_football_data_scorers(
    comp_code: str,
    payload: dict[str, Any],
    *,
    club_indices: dict[str, Any],
    player_indices: dict[str, Any],
    fd_club_id_to_canonical: dict[int, str],
) -> dict[str, Any]:
    """Normalize a /v4/competitions/{comp}/scorers payload into canonical scorer records."""
    season_obj = payload.get("season") or {}
    club_by_id = club_indices.get("by_id") or {}
    scorers_out: list[dict[str, Any]] = []
    for entry in payload.get("scorers") or []:
        if not isinstance(entry, dict):
            continue
        player = entry.get("player") or {}
        team = entry.get("team") or {}
        p_name = str(player.get("name") or "").strip()
        if not p_name:
            continue
        dob = _parse_iso_date_prefix(player.get("dateOfBirth"))
        nat = str(player.get("nationality") or "").strip()
        pos = str(player.get("section") or player.get("position") or "").strip()
        p_status, p_resolved = resolve_player_candidate(
            name=p_name,
            player_indices=player_indices,
            date_of_birth=dob,
            nationalities=[nat] if nat else None,
            position_labels=[pos] if pos else None,
        )
        pid = (
            p_resolved["player_id"]
            if p_status == "matched" and isinstance(p_resolved, dict)
            else None
        )

        fd_tid = team.get("id")
        t_name = str(team.get("name") or team.get("shortName") or "").strip()
        cid = fd_club_id_to_canonical.get(fd_tid) if isinstance(fd_tid, int) else None
        if not cid and t_name:
            c_status, c_resolved = resolve_club_candidate(name=t_name, club_indices=club_indices)
            if c_status == "matched" and isinstance(c_resolved, dict):
                cid = str(c_resolved["club_id"])
        if cid and str(cid) in club_by_id:
            t_name = str(club_by_id[str(cid)].get("name") or t_name).strip()

        scorers_out.append(
            {
                "player_id": pid,
                "football_data_player_id": player.get("id"),
                "name": p_name,
                "nationality": nat or None,
                "club_id": int(cid) if cid and str(cid).isdigit() else cid,
                "club_name": t_name,
                "goals": _parse_optional_int(entry.get("goals")) or 0,
                "assists": _parse_optional_int(entry.get("assists")),
                "played_matches": _parse_optional_int(entry.get("playedMatches")),
                "penalties": _parse_optional_int(entry.get("penalties")),
                "resolution_status": p_status,
            }
        )
    scorers_out.sort(key=lambda r: (-int(r.get("goals") or 0), str(r.get("name") or "")))
    return {
        "competition": comp_code,
        "season_start": season_obj.get("startDate"),
        "season_end": season_obj.get("endDate"),
        "scorer_count": len(scorers_out),
        "scorers": scorers_out,
    }


def _load_existing_json(path: str) -> dict[str, Any]:
    if os.path.exists(path):
        try:
            with open(path, encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict):
                return data
        except (OSError, json.JSONDecodeError):
            pass
    return {}


def sync_all_free_deltas(
    *,
    root_dir: str = PROJECT_ROOT,
    crosswalk_path: str | None = None,
    delta_dir: str | None = None,
    football_data_api_key: str | None = None,
    skip_wikidata: bool = False,
    skip_football_data: bool = False,
    sparql_runner=None,
    fd_client: RateLimitedFootballDataClient | None = None,
) -> dict[str, Any]:
    """Run both free delta pipelines and write normalized JSON artifacts under data/delta/."""
    resolved_crosswalk_path = crosswalk_path or os.path.join(
        root_dir, "data", "entity_crosswalk.json"
    )
    resolved_delta_dir = delta_dir or os.path.join(root_dir, "data", "delta")
    os.makedirs(resolved_delta_dir, exist_ok=True)

    with open(resolved_crosswalk_path, encoding="utf-8") as f:
        crosswalk = json.load(f)

    now_iso = datetime.datetime.now(datetime.UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    today_iso = now_iso[:10]

    player_qid_to_id: dict[str, str] = {}
    for pid_str, rec in (crosswalk.get("players") or {}).items():
        if isinstance(rec, dict) and rec.get("wikidata_qid"):
            player_qid_to_id[str(rec["wikidata_qid"])] = str(pid_str)

    club_qid_to_id: dict[str, str] = {}
    fd_club_id_to_canonical: dict[int, str] = {}
    for cid_str, rec in (crosswalk.get("clubs") or {}).items():
        if not isinstance(rec, dict):
            continue
        if rec.get("wikidata_qid"):
            club_qid_to_id[str(rec["wikidata_qid"])] = str(cid_str)
        if isinstance(rec.get("football_data_id"), int):
            fd_club_id_to_canonical[int(rec["football_data_id"])] = str(cid_str)

    stints_path = os.path.join(resolved_delta_dir, "club_stints_delta.json")
    portraits_path = os.path.join(resolved_delta_dir, "portraits_delta.json")
    squads_path = os.path.join(resolved_delta_dir, "squads_delta.json")
    scorers_path = os.path.join(resolved_delta_dir, "scorers_delta.json")

    all_clubs_path = os.path.join(root_dir, "all_clubs.json")
    all_clubs: list[dict[str, Any]] = []
    if os.path.exists(all_clubs_path):
        with open(all_clubs_path, encoding="utf-8") as f:
            raw_clubs = json.load(f)
        if isinstance(raw_clubs, list):
            all_clubs = raw_clubs
    alias_cfg = load_aliases_config(root_dir)

    # 1. football-data.org Free Tier squads & top scorers (run before stint canonicalization
    #    so active squad memberships can corroborate post-cutoff stints with 0/null apps)
    api_key = (
        football_data_api_key
        if football_data_api_key is not None
        else os.environ.get("FOOTBALL_DATA_API_KEY", "")
    ).strip()
    existing_squads = _load_existing_json(squads_path)
    existing_scorers = _load_existing_json(scorers_path)
    squads_by_comp: dict[str, Any] = dict(existing_squads.get("competitions") or {})
    scorers_by_comp: dict[str, Any] = dict(existing_scorers.get("competitions") or {})
    fd_mode = "skipped"

    if not skip_football_data and api_key:
        fd_mode = "live_free_tier"
        with open(os.path.join(root_dir, "all_players.json"), encoding="utf-8") as f:
            all_players = json.load(f)
        club_indices = build_club_lookup_indices(all_clubs, alias_cfg)
        player_indices = build_player_lookup_indices(all_players, alias_cfg)

        client = fd_client or RateLimitedFootballDataClient(api_key=api_key)
        for comp in FOOTBALL_DATA_COMPETITIONS:
            teams_resp = client.get_json(f"competitions/{comp}/teams")
            if isinstance(teams_resp, dict) and teams_resp.get("teams"):
                squads_by_comp[comp] = normalize_football_data_squads(
                    comp,
                    teams_resp,
                    club_indices=club_indices,
                    player_indices=player_indices,
                    fd_club_id_to_canonical=fd_club_id_to_canonical,
                )
            scorers_resp = client.get_json(f"competitions/{comp}/scorers")
            if isinstance(scorers_resp, dict) and scorers_resp.get("scorers"):
                scorers_by_comp[comp] = normalize_football_data_scorers(
                    comp,
                    scorers_resp,
                    club_indices=club_indices,
                    player_indices=player_indices,
                    fd_club_id_to_canonical=fd_club_id_to_canonical,
                )
    elif not skip_football_data:
        fd_mode = "zero_key_cached"
        for comp in FOOTBALL_DATA_COMPETITIONS:
            squads_by_comp.setdefault(
                comp,
                {
                    "competition": comp,
                    "season_start": None,
                    "season_end": None,
                    "team_count": 0,
                    "teams": [],
                },
            )
            scorers_by_comp.setdefault(
                comp,
                {
                    "competition": comp,
                    "season_start": None,
                    "season_end": None,
                    "scorer_count": 0,
                    "scorers": [],
                },
            )

    # 2. Wikidata CC0 stints & P18 portraits
    if skip_wikidata:
        stints_payload = _load_existing_json(stints_path) or {
            "version": 1,
            "generated_at": now_iso,
            "as_of_date": today_iso,
            "cutoff_date": ARCHIVE_CUTOFF_DATE,
            "source": "wikidata_cc0_sparql",
            "license": "CC0 1.0",
            "count": 0,
            "stints": [],
        }
        if all_clubs:
            cleaned_stints = canonicalize_and_filter_club_stints(
                stints_payload.get("stints") or [],
                all_clubs=all_clubs,
                crosswalk=crosswalk,
                alias_config=alias_cfg,
                squads_by_comp=squads_by_comp,
            )
            stints_payload["stints"] = cleaned_stints
            stints_payload["count"] = len(cleaned_stints)
            stints_payload["generated_at"] = now_iso
            stints_payload["as_of_date"] = today_iso
        portraits_payload = _load_existing_json(portraits_path) or {
            "version": 1,
            "generated_at": now_iso,
            "as_of_date": today_iso,
            "source": "wikidata_cc0_p18_wikimedia_commons",
            "license": "CC0 1.0 / Wikimedia Commons",
            "count": 0,
            "portraits": {},
        }
    else:
        raw_stints = fetch_wikidata_post_cutoff_stints(
            player_qid_to_id,
            club_qid_to_id,
            cutoff_date=ARCHIVE_CUTOFF_DATE,
            sparql_runner=sparql_runner,
        )
        stints = (
            canonicalize_and_filter_club_stints(
                raw_stints,
                all_clubs=all_clubs,
                crosswalk=crosswalk,
                alias_config=alias_cfg,
                squads_by_comp=squads_by_comp,
            )
            if all_clubs
            else raw_stints
        )
        portraits = fetch_wikidata_p18_portraits(
            player_qid_to_id,
            sparql_runner=sparql_runner,
        )
        stints_payload = {
            "version": 1,
            "generated_at": now_iso,
            "as_of_date": today_iso,
            "cutoff_date": ARCHIVE_CUTOFF_DATE,
            "source": "wikidata_cc0_sparql",
            "license": "CC0 1.0",
            "count": len(stints),
            "stints": stints,
        }
        portraits_payload = {
            "version": 1,
            "generated_at": now_iso,
            "as_of_date": today_iso,
            "source": "wikidata_cc0_p18_wikimedia_commons",
            "license": "CC0 1.0 / Wikimedia Commons",
            "count": len(portraits),
            "portraits": portraits,
        }

    squads_payload = {
        "version": 1,
        "generated_at": now_iso,
        "as_of_date": today_iso,
        "source": "football-data.org_free_tier",
        "attribution": "Football data provided by the Football-Data.org API",
        "mode": fd_mode,
        "competitions": squads_by_comp,
    }
    scorers_payload = {
        "version": 1,
        "generated_at": now_iso,
        "as_of_date": today_iso,
        "source": "football-data.org_free_tier",
        "attribution": "Football data provided by the Football-Data.org API",
        "mode": fd_mode,
        "competitions": scorers_by_comp,
    }

    for path, payload in (
        (stints_path, stints_payload),
        (portraits_path, portraits_payload),
        (squads_path, squads_payload),
        (scorers_path, scorers_payload),
    ):
        with open(path, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, indent=2)
            f.write("\n")

    return {
        "stints_count": stints_payload["count"],
        "portraits_count": portraits_payload["count"],
        "football_data_mode": fd_mode,
        "squad_competitions": len(squads_payload["competitions"]),
        "scorer_competitions": len(scorers_payload["competitions"]),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Sync free Wikidata CC0 and football-data.org incremental delta datasets."
    )
    parser.add_argument(
        "--crosswalk",
        default=DEFAULT_CROSSWALK_PATH,
        help="Path to data/entity_crosswalk.json",
    )
    parser.add_argument(
        "--delta-dir",
        default=DEFAULT_DELTA_DIR,
        help="Directory for output delta JSON files (default: data/delta)",
    )
    parser.add_argument(
        "--skip-wikidata",
        action="store_true",
        help="Skip live Wikidata SPARQL queries",
    )
    parser.add_argument(
        "--skip-football-data",
        action="store_true",
        help="Skip football-data.org API queries",
    )
    args = parser.parse_args(argv)

    summary = sync_all_free_deltas(
        root_dir=PROJECT_ROOT,
        crosswalk_path=args.crosswalk,
        delta_dir=args.delta_dir,
        skip_wikidata=args.skip_wikidata,
        skip_football_data=args.skip_football_data,
    )
    print(
        f"✅ Free delta sync complete: "
        f"post-{ARCHIVE_CUTOFF_DATE} stints={summary['stints_count']}, "
        f"Wikimedia P18 portraits={summary['portraits_count']}, "
        f"football-data.org mode={summary['football_data_mode']} "
        f"({summary['squad_competitions']} comps)"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
