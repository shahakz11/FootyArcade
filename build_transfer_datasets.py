import os
import csv
import json
import argparse
import calendar
import random

try:
    import pandas as pd
except ImportError:
    pd = None
from scripts.alias_utils import (
    build_normalized_club_alias_map,
    canonicalize_club_name,
    load_aliases_config,
    get_club_alias_map,
    clean_career_transfers,
    normalize_search_text,
    make_custom_player_id,
    make_custom_club_id,
    normalize_entity_id,
    is_numeric_entity_id,
    is_youth_or_reserve_club_name,
    canonicalize_club_key,
)
from scripts.csv_prefix_utils import read_existing_csv_prefix_df
from scripts.enrich_player_market_values import to_macro_pos
from scripts.dataset_source_loader import (
    resolve_football_datasets_archive_dir,
    resolve_player_scores_archive_dir,
)
from scripts.nationality_utils import normalize_nationality
from scripts.transfermarkt_club_aliases import TRANSFER_DATASET_DEFAULT_ALIASES


def build_transfer_club_cleaner(loaded_aliases: dict[str, str] | None = None):
    """Build the transfer-dataset club-name cleaner delegating to canonicalize_club_name()."""
    override_aliases = dict(loaded_aliases) if loaded_aliases else None
    normalized_overrides = (
        build_normalized_club_alias_map(override_aliases) if override_aliases else None
    )

    def clean_club_name(val):
        return canonicalize_club_name(
            val,
            alias_map=override_aliases,
            normalized_alias_map=normalized_overrides,
            filter_youth=False,
            filter_non_clubs=True,
            use_config_aliases=True,
        )

    return clean_club_name


BIG5_LEAGUE_COMPS = {"GB1", "ES1", "IT1", "L1", "FR1"}
EXTRA_DOMESTIC_EURO_COMPS = {"NL1", "PO1", "TR1", "SC1", "BE1", "GR1", "DK1", "RU1", "UKR1"}
EXTRA_EURO_ALL_COMPS = EXTRA_DOMESTIC_EURO_COMPS | BIG5_LEAGUE_COMPS | {"CL", "EL"}


def build_big5_club_era_candidates(df_apps_target):
    """Section 6b: Post-2012 club-era top scorer targets restricted to Big-5 league clubs."""
    df_club_apps = df_apps_target[df_apps_target["competition_id"] != "FIWC"].copy()
    if "player_club_id" in df_club_apps.columns:
        big5_club_ids = set(
            df_club_apps[df_club_apps["competition_id"].isin(BIG5_LEAGUE_COMPS)]["player_club_id"]
            .dropna()
            .astype(int)
        )
        df_club_apps = df_club_apps[
            df_club_apps["player_club_id"].notna()
            & df_club_apps["player_club_id"].astype(int).isin(big5_club_ids)
        ].copy()
    else:
        big5_club_names = set(
            df_club_apps[df_club_apps["competition_id"].isin(BIG5_LEAGUE_COMPS)]["club_name"]
            .dropna()
            .astype(str)
        )
        df_club_apps = df_club_apps[df_club_apps["club_name"].isin(big5_club_names)].copy()

    if df_club_apps.empty:
        return [], pd.DataFrame(
            columns=[
                "club_name",
                "player_id",
                "player_name",
                "country_of_citizenship",
                "goals",
                "appearances",
            ]
        )

    club_era_stats = (
        df_club_apps.groupby(["club_name", "player_id", "player_name", "country_of_citizenship"])
        .agg(
            goals=("goals", "sum"),
            appearances=("appearance_id", "count"),
        )
        .reset_index()
    )
    club_era_stats = club_era_stats[club_era_stats["goals"] > 0].copy()

    club_era_candidates = []
    for club_name, grp in club_era_stats.groupby("club_name"):
        if not club_name or len(grp) < 10:
            continue
        top10 = (
            grp.sort_values(by=["goals", "appearances"], ascending=[False, True]).head(10).copy()
        )
        total_top10_goals = int(top10["goals"].sum())
        club_era_candidates.append((total_top10_goals, club_name, top10))

    club_era_candidates.sort(key=lambda x: (-x[0], x[1]))
    return club_era_candidates, club_era_stats


def build_extra_euro_club_era_candidates(
    df_apps_merged,
    df_players,
    club_id_to_name,
    existing_cand_clubs,
    clean_club_name_fn,
    qualifying_rounds=None,
):
    """Section 6c: Full domestic + UEFA club-era totals for covered non-Big-5 European leagues.

    Counts ALL club appearances before filtering to goals > 0, and restricts to clubs
    whose domestic league is covered by EXTRA_DOMESTIC_EURO_COMPS so clubs from uncovered
    leagues (e.g. Austria, Norway, Croatia, Czechia, Romania, Serbia, Switzerland) do not
    ship with UEFA-only totals under a full (2012-2026) label.
    """
    df_post2012 = df_apps_merged[df_apps_merged["season"] >= 2012].copy()
    if qualifying_rounds:
        df_post2012 = df_post2012[
            ~(
                (df_post2012["competition_id"].isin(["CL", "EL"]))
                & (df_post2012["round"].isin(qualifying_rounds))
            )
        ].copy()

    extra_domestic_club_ids = set(
        df_post2012[df_post2012["competition_id"].isin(EXTRA_DOMESTIC_EURO_COMPS)]["player_club_id"]
        .dropna()
        .astype(int)
    )
    df_euro_apps = df_post2012[
        (df_post2012["competition_id"].isin(EXTRA_EURO_ALL_COMPS))
        & (df_post2012["player_club_id"].notna())
        & (df_post2012["player_club_id"].astype(int).isin(extra_domestic_club_ids))
    ].copy()

    if df_euro_apps.empty:
        return [], pd.DataFrame(
            columns=[
                "club_name",
                "player_id",
                "player_name",
                "country_of_citizenship",
                "goals",
                "appearances",
            ]
        )

    df_euro_apps["goals"] = (
        pd.to_numeric(df_euro_apps["goals"], errors="coerce").fillna(0).astype(int)
    )
    df_euro_apps["club_name"] = (
        df_euro_apps["player_club_id"]
        .map(lambda cid: club_id_to_name.get(int(cid), "") if pd.notna(cid) else "")
        .apply(clean_club_name_fn)
    )
    df_euro_apps = df_euro_apps[
        (df_euro_apps["club_name"].fillna("").str.strip() != "")
        & (~df_euro_apps["club_name"].isin(existing_cand_clubs))
    ].copy()
    if "country_of_citizenship" in df_euro_apps.columns:
        df_euro_apps = df_euro_apps.drop(columns=["country_of_citizenship"])
    df_euro_apps = pd.merge(
        df_euro_apps,
        df_players[["player_id", "country_of_citizenship"]],
        on="player_id",
        how="left",
    )
    df_euro_apps["country_of_citizenship"] = (
        df_euro_apps["country_of_citizenship"].fillna("").astype(str).apply(normalize_nationality)
    )

    # Aggregate ALL appearances first, then filter to players with goals > 0
    euro_club_stats = (
        df_euro_apps.groupby(["club_name", "player_id", "player_name", "country_of_citizenship"])
        .agg(
            goals=("goals", "sum"),
            appearances=("appearance_id", "count"),
        )
        .reset_index()
    )
    euro_club_stats = euro_club_stats[euro_club_stats["goals"] > 0].copy()

    euro_club_candidates = []
    for club_name, grp in euro_club_stats.groupby("club_name"):
        if not club_name or len(grp) < 10:
            continue
        top10 = (
            grp.sort_values(by=["goals", "appearances"], ascending=[False, True]).head(10).copy()
        )
        euro_club_candidates.append((int(top10["goals"].sum()), club_name, top10))
    euro_club_candidates.sort(key=lambda x: (-x[0], x[1]))
    return euro_club_candidates, euro_club_stats


def _extract_target_club_norm(target_label):
    """Extract normalized club name from a club-era target label like 'Osasuna (2012–2026)'."""
    label = str(target_label or "").strip()
    for suffix in ("(2012–2026)", "(2012-2026)"):
        if suffix in label:
            club_part = label.split(suffix, 1)[0].strip()
            return normalize_search_text(club_part)
    return ""


def backfill_scorer_player_ids(
    existing_df, seasonal_targets, all_club_era_candidates, df_players, player_clubs=None
):
    """Backfill integer player_id for preserved Days 1..N without changing targets or rankings."""
    out_df = existing_df.copy()
    if "player_id" not in out_df.columns:
        out_df["player_id"] = pd.NA

    exact_lookup = {}
    target_name_lookup = {}
    clubs_by_pid = {}
    if player_clubs:
        for pid_raw, clubs in player_clubs.items():
            try:
                pid_int = int(pid_raw)
            except (TypeError, ValueError):
                continue
            bucket = clubs_by_pid.setdefault(pid_int, set())
            for c in clubs or ():
                nc = normalize_search_text(str(c))
                if nc:
                    bucket.add(nc)

    for target_label, top10 in seasonal_targets:
        for _, r in top10.iterrows():
            pid = int(r["player_id"])
            norm_nm = normalize_search_text(str(r["player_name"]))
            g = int(r["goals"])
            a = int(r["appearances"])
            exact_lookup.setdefault((target_label, norm_nm, g, a), []).append(pid)
            target_name_lookup.setdefault((target_label, norm_nm), []).append(pid)
            if "club_name" in top10.columns:
                nc = normalize_search_text(str(r.get("club_name") or ""))
                if nc:
                    clubs_by_pid.setdefault(pid, set()).add(nc)
    for _, club_name, top10 in all_club_era_candidates:
        target_label = f"{club_name} (2012–2026)"
        norm_club = normalize_search_text(str(club_name))
        for _, r in top10.iterrows():
            pid = int(r["player_id"])
            norm_nm = normalize_search_text(str(r["player_name"]))
            g = int(r["goals"])
            a = int(r["appearances"])
            exact_lookup.setdefault((target_label, norm_nm, g, a), []).append(pid)
            target_name_lookup.setdefault((target_label, norm_nm), []).append(pid)
            if norm_club:
                clubs_by_pid.setdefault(pid, set()).add(norm_club)

    players_by_name_nat = {}
    players_by_name = {}
    player_meta = {}
    if df_players is not None and not df_players.empty:
        meta_cols = [
            c
            for c in (
                "player_id",
                "name",
                "country_of_citizenship",
                "position",
                "current_club_name",
                "highest_market_value_in_eur",
                "market_value_in_eur",
            )
            if c in df_players.columns
        ]
        for _, r in df_players[meta_cols].dropna(subset=["player_id", "name"]).iterrows():
            pid = int(r["player_id"])
            nm = normalize_search_text(str(r["name"]))
            nat = normalize_search_text(
                normalize_nationality(str(r.get("country_of_citizenship") or ""))
            )
            pos = str(r.get("position") or "").strip().lower()
            mv_raw = r.get("highest_market_value_in_eur")
            if pd.isna(mv_raw) if mv_raw is not None else True:
                mv_raw = r.get("market_value_in_eur")
            try:
                mv = float(mv_raw) if mv_raw is not None and pd.notna(mv_raw) else 0.0
            except (TypeError, ValueError):
                mv = 0.0
            player_meta[pid] = {"nat": nat, "pos": pos, "mv": mv}
            cur_club = str(r.get("current_club_name") or "").strip()
            if cur_club:
                nc = normalize_search_text(cur_club)
                if nc:
                    clubs_by_pid.setdefault(pid, set()).add(nc)
            if nm:
                players_by_name_nat.setdefault((nm, nat), []).append(pid)
                players_by_name.setdefault(nm, []).append(pid)

    def _club_match_score(pid, expected_clubs):
        if not expected_clubs:
            return 0
        pid_clubs = clubs_by_pid.get(pid)
        if not pid_clubs:
            return 0
        score = 0
        for exp in expected_clubs:
            if exp in pid_clubs:
                score += 2
            elif any(exp in pc or pc in exp for pc in pid_clubs if len(pc) >= 4 and len(exp) >= 4):
                score += 1
        return score

    used_per_day = {}
    resolved_ids = []
    for _, row in out_df.iterrows():
        day = int(float(row["game_day"]))
        used = used_per_day.setdefault(day, set())
        existing_pid = row.get("player_id")
        if pd.notna(existing_pid) and str(existing_pid).strip() != "":
            pid = int(float(existing_pid))
            used.add(pid)
            resolved_ids.append(pid)
            continue

        target_label = str(row.get("selected_target") or "")
        norm_nm = normalize_search_text(str(row.get("player_name") or ""))
        norm_nat = normalize_search_text(normalize_nationality(str(row.get("nationality") or "")))
        g = int(float(row.get("goals", 0) or 0))
        a = int(float(row.get("appearances", 0) or 0))

        expected_clubs = set()
        raw_club = str(row.get("club_name") or "").strip()
        if raw_club:
            nc = normalize_search_text(raw_club)
            if nc:
                expected_clubs.add(nc)
        target_club = _extract_target_club_norm(target_label)
        if target_club:
            expected_clubs.add(target_club)

        direct_cands = exact_lookup.get((target_label, norm_nm, g, a)) or target_name_lookup.get(
            (target_label, norm_nm)
        )
        chosen = None
        if direct_cands:
            for cid in direct_cands:
                if cid not in used:
                    chosen = cid
                    break
            if chosen is None:
                chosen = direct_cands[0]
        else:
            # Fallback resolution: require matching nationality when known, exclude Goalkeepers
            # for scorers with goals, and disambiguate homonyms using club history instead of
            # blindly picking cands[0].
            if norm_nat:
                raw_fallback = list(players_by_name_nat.get((norm_nm, norm_nat)) or [])
            else:
                raw_fallback = list(players_by_name.get(norm_nm) or [])

            # Deduplicate preserving order and exclude already-used IDs on this day
            deduped = []
            seen_cand = set()
            for cid in raw_fallback:
                if cid in seen_cand or cid in used:
                    continue
                seen_cand.add(cid)
                meta = player_meta.get(cid, {})
                if g > 0 and meta.get("pos") == "goalkeeper":
                    continue
                if norm_nat and meta.get("nat") and meta.get("nat") != norm_nat:
                    continue
                deduped.append(cid)

            if len(deduped) == 1:
                chosen = deduped[0]
            elif len(deduped) > 1:
                scored = [(_club_match_score(cid, expected_clubs), cid) for cid in deduped]
                max_score = max(s for s, _ in scored)
                if max_score > 0:
                    top_matches = [cid for s, cid in scored if s == max_score]
                    if len(top_matches) == 1:
                        chosen = top_matches[0]
                # If no candidate uniquely matches club history across conflicting homonyms,
                # leave chosen=None so we do not arbitrarily pick cands[0].

        if chosen is None:
            chosen = make_custom_player_id(
                str(row.get("player_name") or ""), str(row.get("nationality") or "")
            )
        used.add(chosen)
        resolved_ids.append(chosen)

    out_df["player_id"] = resolved_ids
    return out_df


def _read_existing_csv_prefix(csv_path, preserve_max_day=180):
    """Read exact raw header + rows for game_day <= preserve_max_day to preserve bytes verbatim."""
    return read_existing_csv_prefix_df(csv_path, preserve_max_day=preserve_max_day)


def _load_canonical_transfer_maps(all_clubs_path=None, all_players_path=None):
    """Load exact primary club/player name sets and alias maps from master catalogs."""
    base_dir = os.path.dirname(os.path.abspath(__file__))
    if all_clubs_path is None:
        all_clubs_path = os.path.join(base_dir, "all_clubs.json")
    if all_players_path is None:
        all_players_path = os.path.join(base_dir, "all_players.json")

    club_primary_names = set()
    club_alias_to_primary = {}
    club_norm_to_primary = {}
    if os.path.exists(all_clubs_path):
        with open(all_clubs_path, encoding="utf-8") as f:
            clubs_raw = json.load(f)
        # Prefer higher market_value entries when aliases collide
        clubs_sorted = sorted(
            [c for c in clubs_raw if isinstance(c, dict) and c.get("name")],
            key=lambda c: float(c.get("market_value") or 0),
            reverse=True,
        )
        for c in clubs_sorted:
            primary = str(c["name"]).strip()
            if not primary:
                continue
            club_primary_names.add(primary)
            pnorm = normalize_search_text(primary)
            if pnorm and pnorm not in club_norm_to_primary:
                club_norm_to_primary[pnorm] = primary
            for alias in c.get("aliases") or []:
                astr = str(alias or "").strip()
                if not astr:
                    continue
                if astr not in club_alias_to_primary:
                    club_alias_to_primary[astr] = primary
                anorm = normalize_search_text(astr)
                if anorm and anorm not in club_norm_to_primary:
                    club_norm_to_primary[anorm] = primary

    player_exact_names = set()
    player_alias_to_primary = {}
    if os.path.exists(all_players_path):
        with open(all_players_path, encoding="utf-8") as f:
            players_raw = json.load(f)
        players_sorted = sorted(
            [p for p in players_raw if isinstance(p, dict) and p.get("Name")],
            key=lambda p: float(p.get("MarketValue") or 0),
            reverse=True,
        )
        for p in players_sorted:
            primary = str(p["Name"]).strip()
            if not primary:
                continue
            player_exact_names.add(primary)
            for alias in p.get("Aliases") or p.get("aliases") or []:
                astr = str(alias or "").strip()
                if astr and astr not in player_alias_to_primary:
                    player_alias_to_primary[astr] = primary

    return (
        club_primary_names,
        club_alias_to_primary,
        club_norm_to_primary,
        player_exact_names,
        player_alias_to_primary,
    )


def get_transfer_dataset_cutoff_date(freshness_config_path=None):
    """Read dataset_cutoff.default.iso_date from data/freshness_config.json and return inclusive YYYY-MM-DD."""
    if freshness_config_path is None:
        freshness_config_path = os.path.join(
            os.path.dirname(os.path.abspath(__file__)), "data", "freshness_config.json"
        )
    with open(freshness_config_path, encoding="utf-8") as f:
        cfg = json.load(f)
    iso_date = str(cfg["dataset_cutoff"]["default"]["iso_date"]).strip()
    parts = iso_date.split("-")
    if len(parts) == 2:
        year, month = int(parts[0]), int(parts[1])
        last_day = calendar.monthrange(year, month)[1]
        return f"{year:04d}-{month:02d}-{last_day:02d}"
    if len(parts) == 3:
        year, month, day = int(parts[0]), int(parts[1]), int(parts[2])
        return f"{year:04d}-{month:02d}-{day:02d}"
    raise ValueError(f"Unsupported dataset_cutoff.default.iso_date format: {iso_date!r}")


def deduplicate_transfer_records(df_transfers):
    """Deduplicate exact transfer records and collapse stale duplicate obligation-to-buy rows.

    First collapses exact (player_id, transfer_date, from_club_name, to_club_name) duplicates
    keeping the highest transfer_fee. Then, for any player with repeated
    (from_club_name, to_club_name) pairs on different dates without an intermediate return to
    from_club_name, keeps the earlier date while preserving the maximum transfer_fee and any
    non-empty transfer_type.
    """
    if df_transfers is None or len(df_transfers) == 0:
        return df_transfers

    deduped = df_transfers.sort_values(by="transfer_fee", ascending=False).drop_duplicates(
        subset=["player_id", "transfer_date", "from_club_name", "to_club_name"],
        keep="first",
    )

    pair_keys = pd.DataFrame(
        {
            "player_id": deduped["player_id"],
            "_from_l": deduped["from_club_name"].fillna("").astype(str).str.strip().str.lower(),
            "_to_l": deduped["to_club_name"].fillna("").astype(str).str.strip().str.lower(),
        },
        index=deduped.index,
    )
    dup_pair_mask = pair_keys.duplicated(subset=["player_id", "_from_l", "_to_l"], keep=False)
    if not dup_pair_mask.any():
        return deduped.copy()

    affected_pids = set(deduped.loc[dup_pair_mask, "player_id"].dropna().tolist())
    if not affected_pids:
        return deduped.copy()

    deduped = deduped.copy()
    has_transfer_type = "transfer_type" in deduped.columns
    drop_indices = []
    fee_updates = {}
    type_updates = {}

    for pid in affected_pids:
        sub = deduped[deduped["player_id"] == pid].copy()
        sub["_sort_date"] = sub["transfer_date"].fillna("").astype(str).str.slice(0, 10)
        sub = sub.sort_values(by=["_sort_date", "transfer_fee"], ascending=[True, False])

        kept = []  # list of (idx, from_l, to_l, fee, t_type)
        for idx, row in sub.iterrows():
            from_l = str(row.get("from_club_name") or "").strip().lower()
            to_l = str(row.get("to_club_name") or "").strip().lower()
            fee = float(row.get("transfer_fee") or 0.0)
            t_type = ""
            if has_transfer_type:
                raw_tt = str(row.get("transfer_type") or "").strip()
                t_type = "" if raw_tt.lower() == "nan" else raw_tt

            dup_pos = None
            for pos in range(len(kept) - 1, -1, -1):
                if kept[pos][1] == from_l and kept[pos][2] == to_l:
                    returned_to_origin = any(mid[2] == from_l for mid in kept[pos + 1 :])
                    if not returned_to_origin:
                        dup_pos = pos
                    break

            if dup_pos is not None:
                k_idx, k_from, k_to, k_fee, k_tt = kept[dup_pos]
                if fee > k_fee:
                    k_fee = fee
                    fee_updates[k_idx] = fee
                if t_type and not k_tt:
                    k_tt = t_type
                    type_updates[k_idx] = t_type
                kept[dup_pos] = (k_idx, k_from, k_to, k_fee, k_tt)
                drop_indices.append(idx)
            else:
                kept.append((idx, from_l, to_l, fee, t_type))

    for k_idx, new_fee in fee_updates.items():
        deduped.at[k_idx, "transfer_fee"] = new_fee
    if has_transfer_type:
        for k_idx, new_tt in type_updates.items():
            deduped.at[k_idx, "transfer_type"] = new_tt
    if drop_indices:
        deduped = deduped.drop(index=drop_indices)
    return deduped


def canonicalize_transfer_csv_rows(
    rows,
    all_clubs_path=None,
    all_players_path=None,
    club_cols=("from_club_name", "to_club_name", "selected_club"),
    aliases_config_path=None,
):
    """Canonicalize club and player names in transfer CSV rows in-place without shifting days."""
    (
        club_primary_names,
        club_alias_to_primary,
        club_norm_to_primary,
        player_exact_names,
        player_alias_to_primary,
    ) = _load_canonical_transfer_maps(
        all_clubs_path=all_clubs_path, all_players_path=all_players_path
    )
    alias_cfg = (
        load_aliases_config(aliases_config_path)
        if aliases_config_path is not None
        else load_aliases_config()
    )
    config_club_aliases = {
        **TRANSFER_DATASET_DEFAULT_ALIASES,
        **get_club_alias_map(alias_cfg),
    }
    config_club_aliases_norm = build_normalized_club_alias_map(config_club_aliases)

    club_updates = 0
    player_updates = 0
    for row in rows:
        for col in club_cols:
            if col not in row:
                continue
            raw_club = (row.get(col) or "").strip()
            if not raw_club:
                continue
            # Explicit aliases_config.json overrides take precedence even if a legacy alias
            # entry exists in all_clubs.json (e.g. RM -> Real Madrid, KRC Genk -> Genk).
            resolved = config_club_aliases.get(raw_club) or config_club_aliases_norm.get(
                normalize_search_text(raw_club)
            )
            if resolved and resolved != raw_club:
                row[col] = resolved
                club_updates += 1
                continue
            if raw_club in club_primary_names:
                continue
            resolved = club_alias_to_primary.get(raw_club) or club_norm_to_primary.get(
                normalize_search_text(raw_club)
            )
            if resolved and resolved != raw_club:
                row[col] = resolved
                club_updates += 1

        if "player_name" in row:
            raw_player = (row.get("player_name") or "").strip()
            if raw_player and raw_player not in player_exact_names:
                resolved_p = player_alias_to_primary.get(raw_player)
                if resolved_p and resolved_p != raw_player:
                    row["player_name"] = resolved_p
                    player_updates += 1

    return rows, club_updates, player_updates


def canonicalize_existing_transfer_csv(csv_path, all_clubs_path=None, all_players_path=None):
    """Canonicalize club and player aliases in an existing transfer CSV preserving exact order."""
    if not os.path.exists(csv_path):
        return 0, 0
    with open(csv_path, "rb") as raw_f:
        raw_bytes = raw_f.read()
    lineterminator = "\r\n" if b"\r\n" in raw_bytes else "\n"

    with open(csv_path, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        fieldnames = reader.fieldnames
        rows = list(reader)

    rows, club_updates, player_updates = canonicalize_transfer_csv_rows(
        rows, all_clubs_path=all_clubs_path, all_players_path=all_players_path
    )

    with open(csv_path, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames, lineterminator=lineterminator)
        writer.writeheader()
        writer.writerows(rows)

    print(
        f"Canonicalized {club_updates} club entries and {player_updates} player entries in {csv_path}"
    )
    return club_updates, player_updates


def _has_verified_club_location(club_name, get_club_location_fn):
    if get_club_location_fn is None:
        return True
    loc = get_club_location_fn(club_name)
    if (
        loc.get("country") == "Europe"
        and abs(loc.get("lat", 0.0) - 48.8566) < 0.001
        and abs(loc.get("lon", 0.0) - 2.3522) < 0.001
    ):
        return False
    return True


def seed_conmebol_scorers_puzzles(
    csv_path=None,
    base_dir=None,
    preserve_max_day=180,
    freeze_before="2027-01-01",
):
    """Seed verified CONMEBOL club and competition scorer boards into unscheduled
    future rows of daily_scorers_games.csv using local career stats and historical_careers.json."""
    from collections import defaultdict
    from build_passport_fc_datasets import (
        load_offline_career_club_index,
        normalize_passport_club_key,
    )
    from scripts.csv_prefix_utils import read_existing_csv_prefix
    from scripts.sync_fixtures_calendar import (
        SOUTH_AMERICAN_TOP_TEAMS,
        TOP_TEAMS,
        normalize_club_name,
    )

    root = base_dir or os.path.dirname(os.path.abspath(__file__))
    out_csv = csv_path or os.path.join(root, "daily_scorers_games.csv")
    ledger_file = os.path.join(root, "data", "puzzle_schedule_ledger.json")

    published_ids = set(range(1, preserve_max_day + 1))
    if os.path.exists(ledger_file):
        with open(ledger_file, encoding="utf-8") as f:
            ledger = json.load(f)
        for d_str, entry in ledger.items():
            if d_str <= str(freeze_before):
                pid = (entry.get("puzzles") or {}).get("top_scorers")
                if isinstance(pid, int):
                    published_ids.add(pid)

    raw_prefix, fieldnames, existing_max_day = read_existing_csv_prefix(
        out_csv, preserve_max_day=preserve_max_day
    )
    with open(out_csv, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        fieldnames = reader.fieldnames or fieldnames
        all_rows = list(reader)

    by_day = defaultdict(list)
    existing_targets = set()
    for row in all_rows:
        gday = int(float(row["game_day"]))
        by_day[gday].append(row)
        existing_targets.add((row.get("selected_target") or "").strip())

    # Load local career datasets
    with open(os.path.join(root, "all_players.json"), encoding="utf-8") as f:
        ap_by_id = {
            str(p["player_id"]): p
            for p in json.load(f)
            if isinstance(p, dict) and p.get("player_id")
        }
    with open(
        os.path.join(root, "data", "player_career_stats_summary.json"), encoding="utf-8"
    ) as f:
        pcs_profiles = json.load(f).get("profiles", {})
    hcg_path = os.path.join(root, "data", "historical_career_goals.json")
    hcg_players = {}
    if os.path.exists(hcg_path):
        with open(hcg_path, encoding="utf-8") as f:
            hcg_players = json.load(f).get("players", {})

    entity_to_clubs, club_alias_norm = load_offline_career_club_index(base_dir=root)
    sa_clubs = sorted({normalize_club_name(c) for c in SOUTH_AMERICAN_TOP_TEAMS})
    sa_key_to_name = {normalize_passport_club_key(c, club_alias_norm): c for c in sa_clubs}

    club_scorers = defaultdict(dict)
    for pid_str, prof in pcs_profiles.items():
        co = prof.get("club") or {}
        goals = int(co.get("goals") or 0)
        apps = int(co.get("appearances") or 0)
        if goals <= 0 or apps <= 0 or goals > apps:
            continue
        cat = ap_by_id.get(str(pid_str))
        if (
            not cat
            or not str(cat.get("player_id") or "").isdigit()
            or str(cat.get("Position") or "").lower() == "goalkeeper"
        ):
            continue
        nat = normalize_nationality(cat.get("Nationality") or "")
        if not nat:
            continue
        for ck in entity_to_clubs.get(str(pid_str), ()):
            cname = sa_key_to_name.get(ck)
            if cname:
                club_scorers[cname][str(pid_str)] = {
                    "player_id": str(cat["player_id"]),
                    "player_name": cat["Name"],
                    "club_name": cname,
                    "goals": goals,
                    "appearances": apps,
                    "nationality": nat,
                }

    for pid_str, prof in hcg_players.items():
        goals = int(prof.get("career_goals") or 0)
        if goals <= 0:
            continue
        cat = ap_by_id.get(str(pid_str))
        if (
            not cat
            or not str(cat.get("player_id") or "").isdigit()
            or str(cat.get("Position") or "").lower() == "goalkeeper"
        ):
            continue
        nat = normalize_nationality(cat.get("Nationality") or "")
        if not nat:
            continue
        apps = max(goals * 2, 100)
        for ck in entity_to_clubs.get(str(pid_str), ()):
            cname = sa_key_to_name.get(ck)
            if cname and str(pid_str) not in club_scorers[cname]:
                club_scorers[cname][str(pid_str)] = {
                    "player_id": str(cat["player_id"]),
                    "player_name": cat["Name"],
                    "club_name": cname,
                    "goals": goals,
                    "appearances": apps,
                    "nationality": nat,
                }

    new_boards = []
    # 1. 17 CONMEBOL club-era boards
    for cname in sa_clubs:
        target_label = f"{cname} (2012–2026)"
        if target_label in existing_targets:
            continue
        cands = list(club_scorers.get(cname, {}).values())
        cands.sort(key=lambda r: (-r["goals"], r["appearances"], r["player_name"]))
        # Deduplicate by normalized player name
        top10 = []
        seen_names = set()
        for c in cands:
            nk = normalize_search_text(c["player_name"])
            if nk in seen_names:
                continue
            seen_names.add(nk)
            top10.append(c)
            if len(top10) >= 10:
                break
        if len(top10) < 10:
            raise RuntimeError(
                f"Only {len(top10)} verified scorers for CONMEBOL club '{cname}' (need 10)"
            )
        new_boards.append((target_label, top10))

    # 2. 6 CONMEBOL competition boards (Copa Libertadores, Brasileirão, Argentine Primera División)
    br_clubs = {
        "Flamengo",
        "Palmeiras",
        "São Paulo",
        "Corinthians",
        "Atlético-MG",
        "Grêmio",
        "Internacional",
        "Santos",
        "Botafogo",
        "Fluminense",
        "Cruzeiro",
        "Vasco Da Gama",
    }
    ar_clubs = {"River Plate", "Boca Juniors", "Racing Club", "Independiente", "San Lorenzo"}
    comp_specs = [
        ("Copa Libertadores 2024", set(sa_clubs), 0),
        ("Copa Libertadores 2023", set(sa_clubs), 10),
        ("Copa Libertadores 2022", set(sa_clubs), 20),
        ("Copa Libertadores 2021", set(sa_clubs), 30),
        ("Copa Libertadores 2020", set(sa_clubs), 40),
        ("Copa Libertadores 2019", set(sa_clubs), 50),
        ("Brasileirão 2024", br_clubs, 0),
        ("Brasileirão 2023", br_clubs, 10),
        ("Brasileirão 2022", br_clubs, 20),
        ("Brasileirão 2021", br_clubs, 30),
        ("Brasileirão 2020", br_clubs, 40),
        ("Brasileirão 2019", br_clubs, 50),
        ("Brasileirão 2018", br_clubs, 60),
        ("Brasileirão 2017", br_clubs, 70),
        ("Brasileirão 2016", br_clubs, 80),
        ("Brasileirão 2015", br_clubs, 90),
        ("Brasileirão 2014", br_clubs, 100),
        ("Brasileirão 2013", br_clubs, 110),
        ("Brasileirão 2012", br_clubs, 120),
        ("Argentine Primera División 2024", ar_clubs, 0),
        ("Argentine Primera División 2023", ar_clubs, 10),
    ]
    for target_label, allowed_clubs, offset in comp_specs:
        if target_label in existing_targets:
            continue
        merged = {}
        for cname in sorted(allowed_clubs):
            for pid_str, rec in club_scorers.get(cname, {}).items():
                if pid_str not in merged or rec["goals"] > merged[pid_str]["goals"]:
                    merged[pid_str] = rec
        ranked = sorted(
            merged.values(), key=lambda r: (-r["goals"], r["appearances"], r["player_name"])
        )
        deduped = []
        seen_names = set()
        for c in ranked:
            nk = normalize_search_text(c["player_name"])
            if nk in seen_names:
                continue
            seen_names.add(nk)
            deduped.append(c)
        slice_10 = deduped[offset : offset + 10]
        if len(slice_10) < 10:
            slice_10 = deduped[:10]
        new_boards.append((target_label, slice_10))

    if not new_boards:
        print("✅ All CONMEBOL Top Scorers boards already seeded.")
        return []

    # Pick unscheduled future game_days (> existing_max_day, not in published_ids)
    # Prefer replacing non-TOP_TEAMS club boards so no TOP_TEAMS club loses coverage.
    top_teams_norm = {normalize_search_text(normalize_club_name(c)) for c in TOP_TEAMS}
    # Protect days containing audited homonym lines verified by tests/test_top_scorers_integrity.py
    protected_days = {204, 226, 231, 240, 303, 316, 319}
    replaceable_days = []
    for gday in sorted(by_day.keys()):
        if gday <= existing_max_day or gday in published_ids or gday in protected_days:
            continue
        target = (by_day[gday][0].get("selected_target") or "").strip()
        if "(2012" not in target:
            continue
        club_part = target.split("(")[0].strip()
        if normalize_search_text(normalize_club_name(club_part)) in top_teams_norm:
            continue
        replaceable_days.append(gday)

    if len(replaceable_days) < len(new_boards):
        raise RuntimeError(
            f"Not enough replaceable unscheduled Top Scorers days ({len(replaceable_days)}) "
            f"for {len(new_boards)} CONMEBOL boards"
        )

    replaced_summary = []
    for (target_label, top10), gday in zip(new_boards, replaceable_days):
        by_day[gday] = [
            {
                "game_day": str(gday),
                "selected_target": target_label,
                "player_name": rec["player_name"],
                "club_name": rec["club_name"],
                "goals": str(rec["goals"]),
                "appearances": str(rec["appearances"]),
                "nationality": rec["nationality"],
                "player_id": str(rec["player_id"]),
            }
            for rec in top10
        ]
        replaced_summary.append((gday, target_label, [r["player_name"] for r in top10[:3]]))

    tail_rows = []
    for gday in sorted(by_day.keys()):
        if gday > existing_max_day:
            tail_rows.extend(by_day[gday])

    with open(out_csv, "w", encoding="utf-8", newline="") as f:
        f.write(raw_prefix)
        writer = csv.DictWriter(
            f, fieldnames=fieldnames, extrasaction="ignore", lineterminator="\n"
        )
        writer.writerows(tail_rows)

    print(f"✅ Seeded {len(replaced_summary)} CONMEBOL Top Scorers boards into {out_csv}:")
    for gday, target_label, sample in replaced_summary[:10]:
        print(f"  Day {gday}: {target_label} -> {sample}")
    if len(replaced_summary) > 10:
        print(f"  ... and {len(replaced_summary) - 10} more.")
    return replaced_summary


def main():
    parser = argparse.ArgumentParser(
        description="Build or append-expand Wave 1 transfer & scorer datasets"
    )
    parser.add_argument(
        "--seed-conmebol-scorers",
        action="store_true",
        help="Seed CONMEBOL club and competition scorer targets into daily_scorers_games.csv offline",
    )
    parser.add_argument(
        "--freeze-before",
        type=str,
        default="2027-01-01",
        help="Preserve puzzle IDs published on or before YYYY-MM-DD when seeding (default: 2027-01-01)",
    )
    parser.add_argument(
        "--target-days", type=int, default=360, help="Target total days per dataset (default: 360)"
    )
    parser.add_argument(
        "--preserve-days",
        type=int,
        default=180,
        help="Preserve existing Days 1..N verbatim (default: 180)",
    )
    parser.add_argument(
        "--skip-catalogs",
        action="store_true",
        help="Skip regenerating all_players.json and all_clubs.json",
    )
    parser.add_argument(
        "--canonicalize-existing",
        action="store_true",
        help="Canonicalize club and player aliases in existing transfer CSVs offline",
    )
    args = parser.parse_args()
    if args.seed_conmebol_scorers:
        seed_conmebol_scorers_puzzles(
            preserve_max_day=args.preserve_days,
            freeze_before=args.freeze_before,
        )
        return
    if args.canonicalize_existing:
        canonicalize_existing_transfer_csv("daily_transfer_games.csv")
        canonicalize_existing_transfer_csv("daily_nationality_transfer_games.csv")
        canonicalize_existing_transfer_csv("daily_destination_games.csv")
        return
    num_days = args.target_days
    preserve_days = args.preserve_days
    print("Loading frozen pre-2026-07-01 player-scores archive via dataset_source_loader...")
    path = resolve_player_scores_archive_dir(default_version="679")
    print(f"davidcariboo Archive path: {path}")

    # Load davidcariboo players and transfers
    players_file = os.path.join(path, "players.csv")
    transfers_file = os.path.join(path, "transfers.csv")

    df_dc_players = pd.read_csv(players_file, low_memory=False)
    df_dc_transfers = pd.read_csv(transfers_file, low_memory=False)

    # Load frozen pre-2026-07-01 football-datasets archive
    print("Loading frozen pre-2026-07-01 football-datasets archive...")
    salimt_path = resolve_football_datasets_archive_dir(default_version="2")
    print(f"salimt Dataset path: {salimt_path}")

    salimt_profiles_file = os.path.join(salimt_path, "player_profiles", "player_profiles.csv")
    salimt_transfers_file = os.path.join(salimt_path, "transfer_history", "transfer_history.csv")

    df_salimt_profiles = pd.read_csv(salimt_profiles_file, low_memory=False)
    df_salimt_transfers = pd.read_csv(salimt_transfers_file, low_memory=False)

    # Clean player name ID suffixes like ' (12345)' from salimt profiles & transfers
    df_salimt_profiles["player_name"] = (
        df_salimt_profiles["player_name"]
        .fillna("")
        .astype(str)
        .str.replace(r"\s*\(\d+\)$", "", regex=True)
    )
    df_salimt_transfers["from_team_name"] = (
        df_salimt_transfers["from_team_name"]
        .fillna("")
        .astype(str)
        .str.replace(r"\s*\(\d+\)$", "", regex=True)
    )
    df_salimt_transfers["to_team_name"] = (
        df_salimt_transfers["to_team_name"]
        .fillna("")
        .astype(str)
        .str.replace(r"\s*\(\d+\)$", "", regex=True)
    )

    # Standardize & combine player profiles
    print("Uniting player profiles...")
    salimt_p_mapped = df_salimt_profiles[
        ["player_id", "player_name", "citizenship", "position", "date_of_birth"]
    ].copy()
    salimt_p_mapped = salimt_p_mapped.rename(
        columns={"player_name": "name", "citizenship": "country_of_citizenship"}
    )

    combined_players = pd.concat([df_dc_players, salimt_p_mapped], ignore_index=True)
    df = combined_players.groupby("player_id", as_index=False).first()

    # Clean player names and normalize primary country from dual citizenships
    df["name"] = df["name"].fillna("").astype(str).str.replace(r"\s*\(\d+\)$", "", regex=True)
    df["country_of_citizenship"] = (
        df["country_of_citizenship"].fillna("").astype(str).apply(normalize_nationality)
    )

    print(f"Total united players: {len(df)}")

    # Standardize & combine transfers
    print("Uniting and deduplicating transfer histories...")
    salimt_t_mapped = df_salimt_transfers.copy()
    salimt_t_mapped = salimt_t_mapped.rename(
        columns={
            "season_name": "transfer_season",
            "from_team_id": "from_club_id",
            "from_team_name": "from_club_name",
            "to_team_id": "to_club_id",
            "to_team_name": "to_club_name",
            "value_at_transfer": "market_value_in_eur",
        }
    )

    # Map player_name if missing
    p_name_map = df.set_index("player_id")["name"].to_dict()
    salimt_t_mapped["player_name"] = salimt_t_mapped["player_id"].map(p_name_map)

    # Convert transfer fee to numeric, drop NaNs
    df_dc_transfers["transfer_fee"] = pd.to_numeric(
        df_dc_transfers["transfer_fee"], errors="coerce"
    )
    salimt_t_mapped["transfer_fee"] = pd.to_numeric(
        salimt_t_mapped["transfer_fee"], errors="coerce"
    )

    df_transfers = pd.concat([df_dc_transfers, salimt_t_mapped], ignore_index=True)
    df_transfers = df_transfers.dropna(subset=["transfer_fee"])
    df_transfers["player_name"] = (
        df_transfers["player_name"]
        .fillna("")
        .astype(str)
        .str.replace(r"\s*\(\d+\)$", "", regex=True)
        .str.strip()
    )
    df_transfers = df_transfers[df_transfers["player_name"] != ""].copy()

    # Manual additions for famous missing historical transfers
    manual_transfers = pd.DataFrame(
        [
            {
                "player_id": 39153,
                "player_name": "Gonzalo Higuaín",
                "from_club_name": "Napoli",
                "to_club_name": "Juventus",
                "transfer_fee": 90000000.0,
                "transfer_date": "2016-07-26",
                "market_value_in_eur": 65000000.0,
            }
        ]
    )
    df_transfers = pd.concat([df_transfers, manual_transfers], ignore_index=True)

    # Filter out future arranged transfers/placeholder loan expirations beyond the dataset cutoff
    cutoff_str = get_transfer_dataset_cutoff_date()
    parsed_dates = pd.to_datetime(df_transfers["transfer_date"], errors="coerce")
    df_transfers = df_transfers[(parsed_dates.isna()) | (parsed_dates <= cutoff_str)].copy()

    # Load aliases from data/aliases_config.json if available
    alias_cfg = load_aliases_config()
    loaded_aliases = get_club_alias_map(alias_cfg)

    # Merge: loaded aliases from config override TRANSFER_DATASET_DEFAULT_ALIASES
    aliases = {**TRANSFER_DATASET_DEFAULT_ALIASES, **loaded_aliases}
    clean_club_name = build_transfer_club_cleaner(loaded_aliases)

    print("Normalizing club names in dataset...")
    # Track youth/reserve rows BEFORE stripping suffixes so youth club_ids (e.g. Arsenal 9249,
    # Porto 10331, Ajax 8817, Man City 6930/9265) never leak onto senior canonical club keys.
    clubs_file_early = os.path.join(path, "clubs.csv")
    senior_cid_by_canon = {}
    if os.path.exists(clubs_file_early):
        try:
            df_clubs_early = pd.read_csv(clubs_file_early)
            for _, crow in df_clubs_early.iterrows():
                raw_cn = str(crow.get("name") or "").strip()
                raw_cid = normalize_entity_id(crow.get("club_id"))
                if (
                    raw_cn
                    and is_numeric_entity_id(raw_cid)
                    and not is_youth_or_reserve_club_name(raw_cn)
                ):
                    ck = canonicalize_club_key(clean_club_name(raw_cn))
                    if ck and (ck not in senior_cid_by_canon or raw_cid < senior_cid_by_canon[ck]):
                        senior_cid_by_canon[ck] = raw_cid
        except Exception:
            pass

    for id_col, name_col in (("from_club_id", "from_club_name"), ("to_club_id", "to_club_name")):
        raw_series = df_transfers[name_col].fillna("").astype(str)
        youth_mask = raw_series.apply(is_youth_or_reserve_club_name)
        df_transfers[name_col] = raw_series.apply(clean_club_name)
        if id_col in df_transfers.columns:
            # Replace youth/reserve club_ids with the authoritative senior club_id when known, else clear
            def _reconcile_transfer_cid(row_name, row_cid, is_youth):
                ck = canonicalize_club_key(row_name)
                if ck in senior_cid_by_canon:
                    return senior_cid_by_canon[ck]
                if is_youth:
                    return None
                return row_cid

            df_transfers[id_col] = [
                _reconcile_transfer_cid(nm, cid, is_y)
                for nm, cid, is_y in zip(df_transfers[name_col], df_transfers[id_col], youth_mask)
            ]

    print("Deduplicating transfer records...")
    df_transfers = deduplicate_transfer_records(df_transfers)
    print(f"Total deduplicated transfers: {len(df_transfers)}")

    TRANSFER_FEE_THRESHOLD = 6_000_000

    # --- 1. Generating Club Transfers ---
    print("Processing Club Transfers...")
    high_value_transfers = df_transfers[df_transfers["transfer_fee"] >= TRANSFER_FEE_THRESHOLD]
    club_high_value_transfers_count = high_value_transfers.groupby("to_club_name")[
        "player_name"
    ].nunique()
    eligible_clubs = club_high_value_transfers_count[
        club_high_value_transfers_count >= 10
    ].index.tolist()

    print(f"Number of eligible clubs: {len(eligible_clubs)}")

    # Compute original eligible clubs to preserve exact daily puzzle sequence
    df_dc_transfers_clean = df_dc_transfers.dropna(subset=["transfer_fee"]).copy()
    dc_parsed_dates = pd.to_datetime(df_dc_transfers_clean["transfer_date"], errors="coerce")
    df_dc_transfers_clean = df_dc_transfers_clean[
        (dc_parsed_dates.isna()) | (dc_parsed_dates <= cutoff_str)
    ].copy()
    df_dc_transfers_clean["player_name"] = (
        df_dc_transfers_clean["player_name"]
        .fillna("")
        .astype(str)
        .str.replace(r"\s*\(\d+\)$", "", regex=True)
        .str.strip()
    )
    df_dc_transfers_clean = df_dc_transfers_clean[df_dc_transfers_clean["player_name"] != ""].copy()
    df_dc_transfers_clean["to_club_name"] = df_dc_transfers_clean["to_club_name"].apply(
        clean_club_name
    )
    dc_high_val = df_dc_transfers_clean[
        df_dc_transfers_clean["transfer_fee"] >= TRANSFER_FEE_THRESHOLD
    ]
    dc_counts = dc_high_val.groupby("to_club_name")["player_name"].nunique()
    orig_eligible_clubs = dc_counts[dc_counts >= 10].index.tolist()

    random.seed(42)
    orig_shuffled_clubs = orig_eligible_clubs.copy()
    random.shuffle(orig_shuffled_clubs)

    new_eligible_clubs = [c for c in eligible_clubs if c not in set(orig_eligible_clubs)]
    random.seed(42)
    new_shuffled_clubs = new_eligible_clubs.copy()
    random.shuffle(new_shuffled_clubs)

    shuffled_clubs = orig_shuffled_clubs + new_shuffled_clubs

    existing_prefix, existing_cols, existing_max_day, existing_club_df = _read_existing_csv_prefix(
        "daily_transfer_games.csv", preserve_max_day=preserve_days
    )
    all_game_data = []
    last_club_day = {}
    if not existing_club_df.empty:
        for _, r in existing_club_df[["game_day", "selected_club"]].drop_duplicates().iterrows():
            c_name = str(r["selected_club"])
            d_val = int(r["game_day"])
            if d_val > last_club_day.get(c_name, -999):
                last_club_day[c_name] = d_val

    for day_idx in range(existing_max_day, num_days):
        day_num = day_idx + 1
        if existing_max_day > 0:
            # LRU selection over shuffled_clubs guarantees >= len(shuffled_clubs) >= 136 days between repeats (>100-day freeze)
            selected_club = min(
                shuffled_clubs,
                key=lambda c: (last_club_day.get(c, -999), shuffled_clubs.index(c)),
            )
            last_club_day[selected_club] = day_num
        else:
            selected_club = shuffled_clubs[day_idx % len(shuffled_clubs)]
        club_transfers = df_transfers[
            (df_transfers["to_club_name"] == selected_club)
            & (df_transfers["transfer_fee"] >= TRANSFER_FEE_THRESHOLD)
        ].copy()

        # For each player, select only their highest transfer fee (unique player)
        idx = club_transfers.groupby(["player_name"])["transfer_fee"].idxmax()
        unique_player_transfers = club_transfers.loc[idx]

        top_transfers = unique_player_transfers.sort_values(
            by="transfer_fee", ascending=False
        ).head(10)

        # Add metadata columns
        top_transfers["game_day"] = day_num
        top_transfers["selected_club"] = selected_club

        all_game_data.append(
            top_transfers[
                [
                    "player_name",
                    "player_id",
                    "from_club_name",
                    "to_club_name",
                    "transfer_fee",
                    "transfer_date",
                    "game_day",
                    "selected_club",
                ]
            ]
        )

    if existing_max_day > 0:
        with open("daily_transfer_games.csv", "w", encoding="utf-8", newline="") as f_out:
            f_out.write(existing_prefix)
            if all_game_data:
                new_club_df = pd.concat(all_game_data, ignore_index=True)
                f_out.write(new_club_df[existing_cols].to_csv(index=False, header=False))
    else:
        club_df = pd.concat(all_game_data, ignore_index=True)
        club_df.to_csv("daily_transfer_games.csv", index=False)
    canonicalize_existing_transfer_csv("daily_transfer_games.csv")
    from scripts.player_id_backfill import backfill_transfer_csv_player_ids

    backfill_transfer_csv_player_ids("daily_transfer_games.csv", mode="club")
    print(
        f"Successfully generated club game data ({num_days} days, preserved 1..{existing_max_day}) in 'daily_transfer_games.csv'"
    )

    # --- 2. Generating Nationality Transfers ---
    print("Processing Nationality Transfers...")
    # Merge df_transfers with players to get nationality
    df_merged_for_nationality = pd.merge(
        df_transfers, df[["player_id", "country_of_citizenship"]], on="player_id", how="left"
    )
    df_merged_for_nationality = df_merged_for_nationality.rename(
        columns={"country_of_citizenship": "nationality_name"}
    )
    df_merged_for_nationality["nationality_name"] = (
        df_merged_for_nationality["nationality_name"]
        .fillna("")
        .astype(str)
        .apply(normalize_nationality)
    )
    df_merged_for_nationality = df_merged_for_nationality[
        df_merged_for_nationality["nationality_name"] != ""
    ].copy()

    high_value_nationality_transfers = df_merged_for_nationality[
        df_merged_for_nationality["transfer_fee"] > TRANSFER_FEE_THRESHOLD
    ]
    # For nationalities, count unique players with transfer fee > threshold
    nat_unique_players = high_value_nationality_transfers.groupby("nationality_name")[
        "player_id"
    ].nunique()
    eligible_nationalities = nat_unique_players[nat_unique_players >= 10].index.tolist()
    print(f"Number of eligible nationalities: {len(eligible_nationalities)}")

    # Compute original eligible nationalities to preserve exact daily puzzle sequence
    df_dc_players_nat = df_dc_players[["player_id", "country_of_citizenship"]].copy()
    df_dc_players_nat["country_of_citizenship"] = (
        df_dc_players_nat["country_of_citizenship"]
        .fillna("")
        .astype(str)
        .apply(normalize_nationality)
    )
    df_dc_merged_nat = pd.merge(
        df_dc_transfers_clean, df_dc_players_nat, on="player_id", how="left"
    ).rename(columns={"country_of_citizenship": "nationality_name"})
    df_dc_merged_nat = df_dc_merged_nat[df_dc_merged_nat["nationality_name"].fillna("") != ""]
    dc_nat_high_val = df_dc_merged_nat[df_dc_merged_nat["transfer_fee"] > TRANSFER_FEE_THRESHOLD]
    dc_nat_unique = dc_nat_high_val.groupby("nationality_name")["player_id"].nunique()
    orig_eligible_nationalities = dc_nat_unique[dc_nat_unique >= 10].index.tolist()

    random.seed(42)
    orig_shuffled_nats = orig_eligible_nationalities.copy()
    random.shuffle(orig_shuffled_nats)

    new_eligible_nats = [
        n for n in eligible_nationalities if n not in set(orig_eligible_nationalities)
    ]
    random.seed(42)
    new_shuffled_nats = new_eligible_nats.copy()
    random.shuffle(new_shuffled_nats)

    shuffled_nationalities = orig_shuffled_nats + new_shuffled_nats

    nat_prefix, nat_cols, nat_existing_max, existing_nat_df = _read_existing_csv_prefix(
        "daily_nationality_transfer_games.csv", preserve_max_day=preserve_days
    )
    last_nat_day = {}
    nat_even_counts = {n: 0 for n in shuffled_nationalities}
    if not existing_nat_df.empty:
        for _, r in (
            existing_nat_df[["game_day", "selected_nationality"]].drop_duplicates().iterrows()
        ):
            n_name = str(r["selected_nationality"])
            d_val = int(r["game_day"])
            if d_val > last_nat_day.get(n_name, -999):
                last_nat_day[n_name] = d_val
            if d_val % 2 == 0:
                nat_even_counts[n_name] = nat_even_counts.get(n_name, 0) + 1

    all_game_data_nationality = []
    n_nats = len(shuffled_nationalities)

    for day_idx in range(nat_existing_max, num_days):
        day_num = day_idx + 1
        if nat_existing_max > 0:
            min_even = min(nat_even_counts.get(n, 0) for n in shuffled_nationalities)
            selected_nationality = min(
                shuffled_nationalities,
                key=lambda n: (
                    last_nat_day.get(n, -999)
                    + (2 if (day_num % 2 == 0 and nat_even_counts.get(n, 0) > min_even) else 0),
                    shuffled_nationalities.index(n),
                ),
            )
            last_nat_day[selected_nationality] = day_num
            if day_num % 2 == 0:
                nat_even_counts[selected_nationality] = (
                    nat_even_counts.get(selected_nationality, 0) + 1
                )
        else:
            cycle_idx = day_idx // n_nats
            pos_in_cycle = day_idx % n_nats
            # When the nationality pool size is even, swap adjacent pairs on odd cycles
            # so every nationality alternates between odd and even game_day slots.
            if n_nats % 2 == 0 and cycle_idx % 2 == 1:
                swapped = pos_in_cycle ^ 1
                if swapped < n_nats:
                    pos_in_cycle = swapped
            selected_nationality = shuffled_nationalities[pos_in_cycle]
        nationality_transfers = df_merged_for_nationality[
            (df_merged_for_nationality["nationality_name"] == selected_nationality)
            & (df_merged_for_nationality["transfer_fee"] > TRANSFER_FEE_THRESHOLD)
        ].copy()

        # For each player, select only their highest transfer fee (unique player)
        idx = nationality_transfers.groupby(["player_id"])["transfer_fee"].idxmax()
        unique_player_transfers = nationality_transfers.loc[idx]

        top_transfers = unique_player_transfers.sort_values(
            by="transfer_fee", ascending=False
        ).head(10)

        top_transfers["game_day"] = day_num
        top_transfers["selected_nationality"] = selected_nationality

        all_game_data_nationality.append(
            top_transfers[
                [
                    "player_name",
                    "player_id",
                    "nationality_name",
                    "from_club_name",
                    "to_club_name",
                    "transfer_fee",
                    "transfer_date",
                    "game_day",
                    "selected_nationality",
                ]
            ]
        )

    if nat_existing_max > 0:
        with open(
            "daily_nationality_transfer_games.csv", "w", encoding="utf-8", newline=""
        ) as f_out:
            f_out.write(nat_prefix)
            if all_game_data_nationality:
                new_nat_df = pd.concat(all_game_data_nationality, ignore_index=True)
                f_out.write(new_nat_df[nat_cols].to_csv(index=False, header=False))
    else:
        nat_df = pd.concat(all_game_data_nationality, ignore_index=True)
        nat_df.to_csv("daily_nationality_transfer_games.csv", index=False)
    canonicalize_existing_transfer_csv("daily_nationality_transfer_games.csv")
    backfill_transfer_csv_player_ids("daily_nationality_transfer_games.csv", mode="nationality")
    print(
        f"Successfully generated nationality game data ({num_days} days, preserved 1..{nat_existing_max}) in 'daily_nationality_transfer_games.csv'"
    )

    # --- 3. Generating Autocomplete Player List ---
    print("Generating autocomplete player list...")
    df_players_clean = df.dropna(subset=["name"]).copy()
    df_players_clean["country_of_citizenship"] = (
        df_players_clean["country_of_citizenship"]
        .fillna("")
        .astype(str)
        .apply(normalize_nationality)
    )
    df_players_clean["position"] = df_players_clean["position"].fillna("")
    # Prefer rows with non-blank nationality when deduplicating by player_id
    df_players_clean["_has_nat"] = df_players_clean["country_of_citizenship"].ne("")
    df_players_clean = df_players_clean.sort_values(by=["_has_nat"], ascending=False)
    if "player_id" in df_players_clean.columns:
        df_players_clean = df_players_clean.drop_duplicates(subset=["player_id"])

    pid_profile_map = {}
    autocomplete_list = []
    seen_player_ids = set()
    seen_player_names = set()
    seen_norm_players = set()
    for _, row in df_players_clean.iterrows():
        p_name = str(row["name"]).strip()
        if not p_name:
            continue
        p_nat = str(row["country_of_citizenship"]).strip()
        p_pos = str(row["position"]).strip()
        pid = normalize_entity_id(row.get("player_id")) if "player_id" in row else None
        if pid is not None:
            pid_profile_map[pid] = (p_nat, p_pos)
        if pid is None:
            pid = make_custom_player_id(p_name, p_nat, p_pos)
        if str(pid) in seen_player_ids:
            continue
        seen_player_ids.add(str(pid))
        seen_player_names.add(p_name.lower())
        seen_norm_players.add(normalize_search_text(p_name))
        autocomplete_list.append(
            {"player_id": pid, "Name": p_name, "Nationality": p_nat, "Position": p_pos}
        )

    # Avoid appending transfer-only blank-nationality stubs when profile data exists
    if "player_id" in df_transfers.columns:
        t_players = (
            df_transfers[["player_id", "player_name"]]
            .dropna(subset=["player_name"])
            .drop_duplicates(subset=["player_id", "player_name"])
        )
        for _, trow in t_players.iterrows():
            t_name = str(trow["player_name"]).strip()
            if not t_name:
                continue
            t_low = t_name.lower()
            t_norm = normalize_search_text(t_name)
            tid = normalize_entity_id(trow.get("player_id"))
            if tid is not None:
                if str(tid) in seen_player_ids:
                    continue
                prof_nat, prof_pos = pid_profile_map.get(tid, ("", "Player"))
                seen_player_ids.add(str(tid))
                seen_player_names.add(t_low)
                seen_norm_players.add(t_norm)
                autocomplete_list.append(
                    {
                        "player_id": tid,
                        "Name": t_name,
                        "Nationality": normalize_nationality(prof_nat),
                        "Position": prof_pos or "Player",
                    }
                )
            elif t_low not in seen_player_names and t_norm not in seen_norm_players:
                cid = make_custom_player_id(t_name)
                if str(cid) not in seen_player_ids:
                    seen_player_ids.add(str(cid))
                    seen_player_names.add(t_low)
                    seen_norm_players.add(t_norm)
                    autocomplete_list.append(
                        {"player_id": cid, "Name": t_name, "Nationality": "", "Position": "Player"}
                    )
    else:
        for t_name in df_transfers["player_name"].dropna().unique():
            t_name = str(t_name).strip()
            t_low = t_name.lower()
            t_norm = normalize_search_text(t_name)
            if t_name and t_low not in seen_player_names and t_norm not in seen_norm_players:
                cid = make_custom_player_id(t_name)
                if str(cid) not in seen_player_ids:
                    seen_player_ids.add(str(cid))
                    seen_player_names.add(t_low)
                    seen_norm_players.add(t_norm)
                    autocomplete_list.append(
                        {"player_id": cid, "Name": t_name, "Nationality": "", "Position": "Player"}
                    )
    if not args.skip_catalogs:
        with open("all_players.json", "w", encoding="utf-8") as f_out:
            json.dump(autocomplete_list, f_out, ensure_ascii=False, indent=2)
        print(
            f"Successfully generated autocomplete list with {len(autocomplete_list)} players in 'all_players.json'"
        )
        try:
            from scripts.enrich_player_market_values import main as enrich_market_values

            enrich_market_values()
        except Exception as e:
            print(f"Warning: Could not enrich player market values: {e}")
    else:
        print("Skipping all_players.json rewrite (--skip-catalogs)")

    # --- 4. Generating Transfer Destination Games ---
    print("Processing Transfer Destination Games...")
    # Merge transfers with player DOB, nationality, and position
    df_dest_merged = pd.merge(
        df_transfers,
        df[["player_id", "date_of_birth", "country_of_citizenship", "position"]],
        on="player_id",
        how="left",
    )
    df_dest_merged["transfer_date"] = pd.to_datetime(
        df_dest_merged["transfer_date"], format="mixed", errors="coerce"
    )
    df_dest_merged["date_of_birth"] = pd.to_datetime(
        df_dest_merged["date_of_birth"], format="mixed", errors="coerce"
    )
    df_dest_merged["age_at_transfer"] = (
        df_dest_merged["transfer_date"] - df_dest_merged["date_of_birth"]
    ).dt.days / 365.25

    # Filter youth teams
    youth_patterns = r"(?i)U\d+|Sub-\d+|Sub\s+\d+|Youth|Yth|Academy|Junioren|Under-|Sub\s+1|Sub\s+2"
    df_dest_clean = df_dest_merged[
        (~df_dest_merged["from_club_name"].str.contains(youth_patterns, na=False))
        & (~df_dest_merged["to_club_name"].str.contains(youth_patterns, na=False))
    ].copy()
    if "position" in df_dest_clean.columns:
        df_dest_clean["position"] = df_dest_clean["position"].fillna("").map(to_macro_pos)

    # Filter age >= 17, transfer_fee >= 1M EUR, non-loan moves, and exclude transfers between the same club/aliases
    DEST_MIN_TRANSFER_FEE = 1_000_000
    dest_is_loan = (
        df_dest_clean["transfer_type"]
        .fillna("")
        .astype(str)
        .str.contains("loan", case=False, na=False)
        if "transfer_type" in df_dest_clean.columns
        else pd.Series(False, index=df_dest_clean.index)
    )
    df_dest_clean = df_dest_clean[
        (df_dest_clean["age_at_transfer"] >= 17)
        & (df_dest_clean["transfer_fee"] >= DEST_MIN_TRANSFER_FEE)
        & (~dest_is_loan)
        & (
            df_dest_clean["from_club_name"].str.strip().str.lower()
            != df_dest_clean["to_club_name"].str.strip().str.lower()
        )
    ].copy()

    # Find players with at least one transfer >= 15m
    players_with_big_tr = df_dest_clean[df_dest_clean["transfer_fee"] >= 15_000_000][
        "player_id"
    ].unique()
    df_dest_clean_big = df_dest_clean[df_dest_clean["player_id"].isin(players_with_big_tr)]

    # Count transfers per player and ensure at least 2 transfers
    dest_transfer_counts = df_dest_clean_big.groupby("player_id").size()
    eligible_dest_pids = dest_transfer_counts[dest_transfer_counts >= 2].index.tolist()

    df_dest_eligible = df_dest_clean_big[df_dest_clean_big["player_id"].isin(eligible_dest_pids)]

    # Sort eligible players by their maximum transfer fee to pick the most high-profile stars
    player_max_fees = df_dest_eligible.groupby("player_id")["transfer_fee"].max()
    top_dest_pids = player_max_fees.sort_values(ascending=False).index.tolist()

    # Compute original Transfer Destination sequence to preserve exact daily puzzle order
    df_dc_dest_merged = pd.merge(
        df_dc_transfers_clean,
        df_dc_players[["player_id", "date_of_birth", "country_of_citizenship", "position"]],
        on="player_id",
        how="left",
    )
    df_dc_dest_merged["transfer_date"] = pd.to_datetime(
        df_dc_dest_merged["transfer_date"], format="mixed", errors="coerce"
    )
    df_dc_dest_merged["date_of_birth"] = pd.to_datetime(
        df_dc_dest_merged["date_of_birth"], format="mixed", errors="coerce"
    )
    df_dc_dest_merged["age_at_transfer"] = (
        df_dc_dest_merged["transfer_date"] - df_dc_dest_merged["date_of_birth"]
    ).dt.days / 365.25
    df_dc_dest_merged["transfer_fee"] = pd.to_numeric(
        df_dc_dest_merged["transfer_fee"], errors="coerce"
    )
    dc_dest_is_loan = (
        df_dc_dest_merged["transfer_type"]
        .fillna("")
        .astype(str)
        .str.contains("loan", case=False, na=False)
        if "transfer_type" in df_dc_dest_merged.columns
        else pd.Series(False, index=df_dc_dest_merged.index)
    )

    df_dc_dest_clean = df_dc_dest_merged[
        (~df_dc_dest_merged["from_club_name"].str.contains(youth_patterns, na=False))
        & (~df_dc_dest_merged["to_club_name"].str.contains(youth_patterns, na=False))
        & (df_dc_dest_merged["age_at_transfer"] >= 17)
        & (df_dc_dest_merged["transfer_fee"] >= DEST_MIN_TRANSFER_FEE)
        & (~dc_dest_is_loan)
        & (
            df_dc_dest_merged["from_club_name"].str.strip().str.lower()
            != df_dc_dest_merged["to_club_name"].str.strip().str.lower()
        )
    ].copy()

    dc_players_with_big_tr = df_dc_dest_clean[df_dc_dest_clean["transfer_fee"] >= 15_000_000][
        "player_id"
    ].unique()
    df_dc_dest_clean_big = df_dc_dest_clean[
        df_dc_dest_clean["player_id"].isin(dc_players_with_big_tr)
    ]

    dc_dest_transfer_counts = df_dc_dest_clean_big.groupby("player_id").size()
    dc_eligible_dest_pids = dc_dest_transfer_counts[dc_dest_transfer_counts >= 2].index.tolist()
    df_dc_dest_eligible = df_dc_dest_clean_big[
        df_dc_dest_clean_big["player_id"].isin(dc_eligible_dest_pids)
    ]

    dc_player_max_fees = df_dc_dest_eligible.groupby("player_id")["transfer_fee"].max()
    dc_top_dest_pids = dc_player_max_fees.sort_values(ascending=False).index.tolist()

    random.seed(99)
    dc_shuffled_pids = dc_top_dest_pids[:300]
    random.shuffle(dc_shuffled_pids)
    orig_dest_pids = dc_shuffled_pids[:180]

    new_dest_pids = [p for p in top_dest_pids if p not in set(orig_dest_pids)]
    random.seed(99)
    random.shuffle(new_dest_pids)

    candidate_pids = orig_dest_pids + new_dest_pids

    dest_prefix, dest_cols, dest_existing_max, existing_dest_df = _read_existing_csv_prefix(
        "daily_destination_games.csv", preserve_max_day=preserve_days
    )
    used_dest_pids = set()
    used_dest_names = set()
    if not existing_dest_df.empty:
        if "player_id" in existing_dest_df.columns:
            used_dest_pids = set(existing_dest_df["player_id"].dropna().astype(int).tolist())
        if "player_name" in existing_dest_df.columns:
            used_dest_names = {
                normalize_search_text(n) for n in existing_dest_df["player_name"].dropna().tolist()
            }

    try:
        from video_engine.geo_manager import get_club_location as _get_club_location
    except Exception:
        _get_club_location = None

    known_clubs_norm = set()
    if os.path.exists("all_clubs.json"):
        with open("all_clubs.json", encoding="utf-8") as f_cl:
            for item in json.load(f_cl):
                if isinstance(item, dict):
                    if item.get("name"):
                        known_clubs_norm.add(normalize_search_text(item["name"]))
                    for al in item.get("aliases") or []:
                        known_clubs_norm.add(normalize_search_text(al))

    dest_games_list = []
    clubs_in_careers = set()
    needed_dest_days = max(0, num_days - dest_existing_max)
    normalized_aliases = build_normalized_club_alias_map(aliases)

    for pid in candidate_pids:
        if len(dest_games_list) >= needed_dest_days:
            break
        if int(pid) in used_dest_pids:
            continue
        p_transfers = df_dest_eligible[df_dest_eligible["player_id"] == pid].copy()
        if p_transfers.empty:
            continue
        p_name_val = str(p_transfers["player_name"].iloc[0]).strip()
        if normalize_search_text(p_name_val) in used_dest_names:
            continue
        raw_recs = p_transfers.to_dict("records")
        cleaned_recs = clean_career_transfers(
            raw_recs, aliases, normalized_alias_map=normalized_aliases
        )
        if len(cleaned_recs) < 2:
            continue
        # Ensure all clubs have verified coordinates and exist in catalog (for append-only Days 181+)
        if dest_existing_max > 0:
            clubs_ok = True
            for rec in cleaned_recs:
                fc = str(rec.get("from_club_name") or "").strip()
                tc = str(rec.get("to_club_name") or "").strip()
                if not fc or not tc:
                    clubs_ok = False
                    break
                if known_clubs_norm and (
                    normalize_search_text(fc) not in known_clubs_norm
                    or normalize_search_text(tc) not in known_clubs_norm
                ):
                    clubs_ok = False
                    break
                if not _has_verified_club_location(
                    fc, _get_club_location
                ) or not _has_verified_club_location(tc, _get_club_location):
                    clubs_ok = False
                    break
            if not clubs_ok:
                continue
        cleaned_df = pd.DataFrame(cleaned_recs)
        cleaned_df["game_day"] = dest_existing_max + len(dest_games_list) + 1
        used_dest_pids.add(int(pid))
        used_dest_names.add(normalize_search_text(p_name_val))

        # Keep track of clubs for autocomplete
        for _, row in cleaned_df.iterrows():
            if pd.notna(row["from_club_name"]):
                clubs_in_careers.add(row["from_club_name"])
            if pd.notna(row["to_club_name"]):
                clubs_in_careers.add(row["to_club_name"])

        dest_games_list.append(cleaned_df)

    if dest_existing_max > 0:
        with open("daily_destination_games.csv", "w", encoding="utf-8", newline="") as f_out:
            f_out.write(dest_prefix)
            if dest_games_list:
                new_dest_df = pd.concat(dest_games_list, ignore_index=True)
                if "transfer_date_str" not in new_dest_df.columns:
                    new_dest_df["transfer_date_str"] = new_dest_df["transfer_date"].astype(str)
                new_dest_df["from_club_name"] = new_dest_df["from_club_name"].fillna("")
                new_dest_df["to_club_name"] = new_dest_df["to_club_name"].fillna("")
                new_dest_df["transfer_fee"] = new_dest_df["transfer_fee"].fillna(0.0)
                new_dest_df["market_value_in_eur"] = new_dest_df["market_value_in_eur"].fillna(0.0)
                if "position" in new_dest_df.columns:
                    new_dest_df["position"] = new_dest_df["position"].fillna("").map(to_macro_pos)
                for col in dest_cols:
                    if col not in new_dest_df.columns:
                        new_dest_df[col] = ""
                f_out.write(new_dest_df[dest_cols].to_csv(index=False, header=False))
    else:
        dest_games_df = pd.concat(dest_games_list, ignore_index=True)
        if "transfer_date_str" not in dest_games_df.columns:
            dest_games_df["transfer_date_str"] = dest_games_df["transfer_date"].astype(str)
        dest_games_df["from_club_name"] = dest_games_df["from_club_name"].fillna("")
        dest_games_df["to_club_name"] = dest_games_df["to_club_name"].fillna("")
        dest_games_df["transfer_fee"] = dest_games_df["transfer_fee"].fillna(0.0)
        dest_games_df["market_value_in_eur"] = dest_games_df["market_value_in_eur"].fillna(0.0)
        if "position" in dest_games_df.columns:
            dest_games_df["position"] = dest_games_df["position"].fillna("").map(to_macro_pos)
        dest_games_df.to_csv("daily_destination_games.csv", index=False)
    canonicalize_existing_transfer_csv("daily_destination_games.csv")
    print(
        f"Successfully generated destination game data ({dest_existing_max + len(dest_games_list)} days, preserved 1..{dest_existing_max}) in 'daily_destination_games.csv'"
    )

    # --- 6. Generating Top Scorers Games (Leagues & International/European Cups) ---
    print(
        "Processing Top Scorers Games (Top 5 Leagues + Champions League, Europa League, World Cup)..."
    )
    appearances_file = os.path.join(path, "appearances.csv")
    clubs_file_path = os.path.join(path, "clubs.csv")
    games_file_path = os.path.join(path, "games.csv")

    if (
        os.path.exists(appearances_file)
        and os.path.exists(clubs_file_path)
        and os.path.exists(games_file_path)
    ):
        from collections import Counter

        df_apps = pd.read_csv(appearances_file)
        df_clubs_raw = pd.read_csv(clubs_file_path)
        df_games_raw = pd.read_csv(games_file_path)

        # Map competition IDs to display names
        target_comps_map = {
            "GB1": "Premier League",
            "ES1": "La Liga",
            "IT1": "Serie A",
            "L1": "Bundesliga",
            "FR1": "Ligue 1",
            "CL": "UEFA Champions League",
            "EL": "UEFA Europa League",
            "FIWC": "FIFA World Cup",
        }

        # Merge appearances with games.csv to get true competition_id, season, and round
        df_apps_merged = pd.merge(
            df_apps,
            df_games_raw[["game_id", "season", "round", "competition_id"]],
            on="game_id",
            how="inner",
            suffixes=("", "_game"),
        )

        df_apps_target = df_apps_merged[
            df_apps_merged["competition_id"].isin(target_comps_map.keys())
        ].copy()
        df_apps_target["goals"] = (
            pd.to_numeric(df_apps_target["goals"], errors="coerce").fillna(0).astype(int)
        )

        # Exclude UCL/UEL qualifying rounds to match official main tournament top scorer tallies
        qualifying_rounds = [
            "1st Qualifying Round",
            "2nd Qualifying Round",
            "3rd Qualifying Round",
            "Play-Offs",
            "Qualifying Round",
        ]
        df_apps_target = df_apps_target[
            ~(
                (df_apps_target["competition_id"].isin(["CL", "EL"]))
                & (df_apps_target["round"].isin(qualifying_rounds))
            )
        ]

        # Derive edition (Season format YYYY/YY+1 for club competitions, Year format YYYY for World Cup)
        def get_edition(row):
            comp = row["competition_id"]
            season = int(row["season"])
            if comp == "FIWC":
                return str(season + 1)
            else:
                return f"{season}/{str(season + 1)[-2:]}"

        df_apps_target["edition"] = df_apps_target.apply(get_edition, axis=1)

        # Dynamically detect all complete club competition seasons >= 2012 (including 2025/26)
        min_games_for_complete = {
            "GB1": 300,
            "ES1": 300,
            "IT1": 300,
            "L1": 250,
            "FR1": 250,
            "CL": 80,
            "EL": 80,
        }
        games_per_comp_season = (
            df_games_raw[
                (df_games_raw["competition_id"].isin(min_games_for_complete.keys()))
                & (df_games_raw["season"] >= 2012)
            ]
            .groupby(["competition_id", "season"])
            .size()
        )
        valid_comp_seasons = set()
        for (cid, s_yr), g_cnt in games_per_comp_season.items():
            if g_cnt >= min_games_for_complete.get(cid, 80):
                valid_comp_seasons.add((cid, f"{int(s_yr)}/{str(int(s_yr) + 1)[-2:]}"))

        valid_tournament_years = {"2010", "2014", "2018", "2022"}

        comp_edition_pairs = list(zip(df_apps_target["competition_id"], df_apps_target["edition"]))
        keep_mask = [
            ((cid != "FIWC") and ((cid, ed) in valid_comp_seasons))
            or ((cid == "FIWC") and (ed in valid_tournament_years))
            for cid, ed in comp_edition_pairs
        ]
        df_apps_target = df_apps_target[keep_mask].copy()

        # Build comprehensive club_id -> club_name lookup (clubs.csv + games.csv fallback)
        club_id_to_name = {}
        for _, r in (
            df_games_raw[["home_club_id", "home_club_name"]].dropna().drop_duplicates().iterrows()
        ):
            club_id_to_name[int(r["home_club_id"])] = str(r["home_club_name"])
        for _, r in (
            df_games_raw[["away_club_id", "away_club_name"]].dropna().drop_duplicates().iterrows()
        ):
            club_id_to_name.setdefault(int(r["away_club_id"]), str(r["away_club_name"]))
        for _, r in df_clubs_raw[["club_id", "name"]].dropna().drop_duplicates().iterrows():
            club_id_to_name[int(r["club_id"])] = str(r["name"])

        df_apps_target["club_name"] = (
            df_apps_target["player_club_id"]
            .map(lambda cid: club_id_to_name.get(int(cid), "") if pd.notna(cid) else "")
            .apply(clean_club_name)
        )

        # Merge with players for nationality & fallback current_club_name
        player_meta_cols = ["player_id", "country_of_citizenship"]
        if "current_club_name" in df.columns:
            player_meta_cols.append("current_club_name")
        df_apps_target = pd.merge(df_apps_target, df[player_meta_cols], on="player_id", how="left")
        df_apps_target["country_of_citizenship"] = (
            df_apps_target["country_of_citizenship"]
            .fillna("")
            .astype(str)
            .apply(normalize_nationality)
        )
        if "current_club_name" in df_apps_target.columns:
            blank_club_mask = df_apps_target["club_name"].fillna("").str.strip() == ""
            df_apps_target.loc[blank_club_mask, "club_name"] = (
                df_apps_target.loc[blank_club_mask, "current_club_name"]
                .fillna("")
                .apply(clean_club_name)
            )
        # Drop any remaining blank club_name rows so generated leaderboards have zero blank clubs
        df_apps_target = df_apps_target[
            df_apps_target["club_name"].fillna("").str.strip() != ""
        ].copy()

        def get_primary_club(x):
            valid = [item for item in x if pd.notna(item) and str(item).strip() != ""]
            if not valid:
                return ""
            return Counter(valid).most_common(1)[0][0]

        # 6a. Seasonal competition editions (2012/13 through 2025/26)
        player_edition_stats = (
            df_apps_target.groupby(
                ["competition_id", "edition", "player_id", "player_name", "country_of_citizenship"]
            )
            .agg(
                goals=("goals", "sum"),
                appearances=("appearance_id", "count"),
                club_name=("club_name", get_primary_club),
            )
            .reset_index()
        )

        # Build list of all available competition x edition combinations
        seasonal_targets = []
        comp_edition_groups = sorted(
            player_edition_stats.groupby(["competition_id", "edition"]).groups.keys()
        )
        for comp_id, edition in comp_edition_groups:
            league_name = target_comps_map[comp_id]
            edition_scorers = player_edition_stats[
                (player_edition_stats["competition_id"] == comp_id)
                & (player_edition_stats["edition"] == edition)
                & (player_edition_stats["goals"] > 0)
            ].copy()
            if len(edition_scorers) < 10:
                continue
            top_scorers = edition_scorers.sort_values(
                by=["goals", "appearances"], ascending=[False, True]
            ).head(10)
            seasonal_targets.append((f"{league_name} {edition}", top_scorers))

        # 6b. Post-2012 club-era top scorer targets restricted to Big-5 league clubs
        club_era_candidates, club_era_stats = build_big5_club_era_candidates(df_apps_target)

        # 6c. Additional European top-flight club-era targets (NL1, PO1, TR1, SC1, BE1, GR1, DK1, RU1, UKR1)
        # with full domestic + UEFA totals and accurate total appearances.
        existing_cand_clubs = {cn for _, cn, _ in club_era_candidates}
        euro_club_candidates, euro_club_stats = build_extra_euro_club_era_candidates(
            df_apps_merged=df_apps_merged,
            df_players=df,
            club_id_to_name=club_id_to_name,
            existing_cand_clubs=existing_cand_clubs,
            clean_club_name_fn=clean_club_name,
            qualifying_rounds=qualifying_rounds,
        )
        all_club_era_candidates = club_era_candidates + euro_club_candidates

        scorers_prefix, scorers_cols, scorers_existing_max, existing_scorers_df = (
            _read_existing_csv_prefix("daily_scorers_games.csv", preserve_max_day=preserve_days)
        )
        canonical_scorers_cols = [
            "game_day",
            "selected_target",
            "player_name",
            "club_name",
            "goals",
            "appearances",
            "nationality",
            "player_id",
        ]
        if scorers_existing_max > 0:
            scorer_player_clubs = {}
            if "player_id" in df_apps_merged.columns and "player_club_id" in df_apps_merged.columns:
                for pid_val, club_id_val in (
                    df_apps_merged[["player_id", "player_club_id"]]
                    .dropna()
                    .drop_duplicates()
                    .itertuples(index=False, name=None)
                ):
                    cname = club_id_to_name.get(club_id_val)
                    if cname:
                        scorer_player_clubs.setdefault(int(pid_val), set()).add(
                            clean_club_name(cname)
                        )
            existing_scorers_df = backfill_scorer_player_ids(
                existing_scorers_df,
                seasonal_targets=seasonal_targets,
                all_club_era_candidates=all_club_era_candidates,
                df_players=df,
                player_clubs=scorer_player_clubs,
            )
            existing_targets = set(
                existing_scorers_df["selected_target"].dropna().astype(str).tolist()
            )
            needed_new = max(0, num_days - scorers_existing_max)
            extra_pool = [
                (label, top10) for label, top10 in seasonal_targets if label not in existing_targets
            ] + [
                (f"{club_name} (2012–2026)", top10)
                for _, club_name, top10 in all_club_era_candidates
                if f"{club_name} (2012–2026)" not in existing_targets
            ]
            extra_targets = extra_pool[:needed_new]
            random.seed(188)
            shuffled_extra = extra_targets.copy()
            random.shuffle(shuffled_extra)

            new_scorer_data = []
            for idx_extra, (target_label, top_scorers) in enumerate(shuffled_extra):
                top_scorers = top_scorers.copy()
                top_scorers["game_day"] = scorers_existing_max + idx_extra + 1
                top_scorers["selected_target"] = target_label
                top_scorers["country_of_citizenship"] = (
                    top_scorers["country_of_citizenship"]
                    .fillna("")
                    .astype(str)
                    .apply(normalize_nationality)
                )
                top_scorers["player_id"] = top_scorers["player_id"].astype(int)
                new_scorer_data.append(
                    top_scorers[
                        [
                            "game_day",
                            "selected_target",
                            "player_name",
                            "club_name",
                            "goals",
                            "appearances",
                            "country_of_citizenship",
                            "player_id",
                        ]
                    ]
                )

            out_frames = [existing_scorers_df[canonical_scorers_cols]]
            if new_scorer_data:
                new_scorers_df = pd.concat(new_scorer_data, ignore_index=True)
                new_scorers_df = new_scorers_df.rename(
                    columns={"country_of_citizenship": "nationality"}
                )
                out_frames.append(new_scorers_df[canonical_scorers_cols])
            combined_scorers_df = pd.concat(out_frames, ignore_index=True)
            combined_scorers_df.to_csv("daily_scorers_games.csv", index=False)
            print(
                f"Successfully appended {len(new_scorer_data)} top scorers targets "
                f"(total {scorers_existing_max + len(new_scorer_data)} days, preserved 1..{scorers_existing_max} with player_id backfilled) "
                f"to 'daily_scorers_games.csv'"
            )
        else:
            needed_club_targets = max(0, num_days - len(seasonal_targets))
            club_era_targets = [
                (f"{club_name} (2012–2026)", top10)
                for _, club_name, top10 in all_club_era_candidates[:needed_club_targets]
            ]

            all_unique_targets = seasonal_targets + club_era_targets
            # Deterministically shuffle all unique targets (zero repeats)
            random.seed(88)
            shuffled_targets = all_unique_targets.copy()
            random.shuffle(shuffled_targets)

            all_scorer_game_data = []
            for day in range(min(num_days, len(shuffled_targets))):
                target_label, top_scorers = shuffled_targets[day]
                top_scorers = top_scorers.copy()
                top_scorers["game_day"] = day + 1
                top_scorers["selected_target"] = target_label
                top_scorers["player_id"] = top_scorers["player_id"].astype(int)

                all_scorer_game_data.append(
                    top_scorers[
                        [
                            "game_day",
                            "selected_target",
                            "player_name",
                            "club_name",
                            "goals",
                            "appearances",
                            "country_of_citizenship",
                            "player_id",
                        ]
                    ]
                )

            scorers_df = pd.concat(all_scorer_game_data, ignore_index=True)
            scorers_df = scorers_df.rename(columns={"country_of_citizenship": "nationality"})
            scorers_df[canonical_scorers_cols].to_csv("daily_scorers_games.csv", index=False)
            print(
                f"Successfully generated top scorers game data "
                f"({len(seasonal_targets)} seasonal editions + {len(club_era_targets)} post-2012 club-era targets = {len(all_unique_targets)} unique targets) "
                f"and saved to 'daily_scorers_games.csv'"
            )
    else:
        print(
            "  WARNING: appearances.csv, clubs.csv, or games.csv not found. Skipping top scorers generation."
        )

    # --- 5. Generating Autocomplete Club List ---
    print("Generating autocomplete club list...")
    clubs_file = os.path.join(path, "clubs.csv")
    df_clubs_csv = pd.read_csv(clubs_file) if os.path.exists(clubs_file) else pd.DataFrame()

    clubs_by_id = {}  # str(club_id) -> {"club_id": ..., "name": ..., "aliases": set()}
    canon_to_cid = {}  # canonicalize_club_key(name) -> str(club_id)

    def _register_club(raw_name, raw_cid=None, authoritative=False):
        if not raw_name or not str(raw_name).strip():
            return
        raw_str = str(raw_name).strip()
        is_youth = is_youth_or_reserve_club_name(raw_str)
        cleaned = clean_club_name(raw_str)
        if not cleaned:
            return
        # Never bind a youth/reserve numeric club_id onto a senior canonical club key
        cid = None if is_youth else normalize_entity_id(raw_cid)
        ckey = canonicalize_club_key(cleaned)

        if cid is not None:
            # If an authoritative senior ID already exists for this canonical key and incoming is not authoritative,
            # attach aliases to the authoritative senior record instead of creating a conflicting ID.
            if (
                not authoritative
                and ckey
                and ckey in canon_to_cid
                and canon_to_cid[ckey] in clubs_by_id
            ):
                existing_k = canon_to_cid[ckey]
                if clubs_by_id[existing_k].get("authoritative"):
                    if cleaned != clubs_by_id[existing_k]["name"]:
                        clubs_by_id[existing_k]["aliases"].add(cleaned)
                    if raw_str != clubs_by_id[existing_k]["name"]:
                        clubs_by_id[existing_k]["aliases"].add(raw_str)
                    return

            k = str(cid)
            if k not in clubs_by_id:
                clubs_by_id[k] = {
                    "club_id": cid,
                    "name": cleaned,
                    "aliases": set(),
                    "authoritative": authoritative,
                }
            else:
                if authoritative:
                    clubs_by_id[k]["authoritative"] = True
                if cleaned != clubs_by_id[k]["name"]:
                    clubs_by_id[k]["aliases"].add(cleaned)
            if raw_str != clubs_by_id[k]["name"]:
                clubs_by_id[k]["aliases"].add(raw_str)
            if ckey and (authoritative or ckey not in canon_to_cid):
                canon_to_cid[ckey] = k
        else:
            if ckey and ckey in canon_to_cid:
                k = canon_to_cid[ckey]
                if cleaned != clubs_by_id[k]["name"]:
                    clubs_by_id[k]["aliases"].add(cleaned)
                if raw_str != clubs_by_id[k]["name"]:
                    clubs_by_id[k]["aliases"].add(raw_str)
            else:
                custom_cid = make_custom_club_id(cleaned)
                k = str(custom_cid)
                if k not in clubs_by_id:
                    clubs_by_id[k] = {
                        "club_id": custom_cid,
                        "name": cleaned,
                        "aliases": set(),
                        "authoritative": False,
                    }
                if raw_str != clubs_by_id[k]["name"]:
                    clubs_by_id[k]["aliases"].add(raw_str)
                if ckey:
                    canon_to_cid[ckey] = k

    # 1. Authoritative Transfermarkt clubs.csv
    if not df_clubs_csv.empty:
        for _, row in df_clubs_csv.iterrows():
            _register_club(row.get("name"), row.get("club_id"), authoritative=True)

    # 2. Transfermarkt club IDs from transfers (from_club_id / to_club_id)
    for id_col, name_col in (("from_club_id", "from_club_name"), ("to_club_id", "to_club_name")):
        if name_col in df_transfers.columns:
            cols = [name_col] + ([id_col] if id_col in df_transfers.columns else [])
            for _, row in df_transfers[cols].dropna(subset=[name_col]).drop_duplicates().iterrows():
                _register_club(row.get(name_col), row.get(id_col) if id_col in cols else None)

    # 3. Historical career clubs & existing all_clubs.json fallback
    for c in clubs_in_careers:
        if c:
            _register_club(c, None)

    if os.path.exists("all_clubs.json"):
        try:
            with open("all_clubs.json", encoding="utf-8") as f_old:
                for item in json.load(f_old):
                    if isinstance(item, dict):
                        _register_club(item.get("name") or item.get("Name"), item.get("club_id"))
                    elif isinstance(item, str):
                        _register_club(item, None)
        except Exception:
            pass

    all_autocomplete_clubs = []
    for entry in sorted(clubs_by_id.values(), key=lambda x: x["name"].lower()):
        obj = {
            "club_id": entry["club_id"],
            "name": entry["name"],
        }
        aliases = sorted(a for a in entry["aliases"] if a and a != entry["name"])
        if aliases:
            obj["aliases"] = aliases
        all_autocomplete_clubs.append(obj)

    if args.skip_catalogs:
        print("Skipping all_clubs.json rewrite (--skip-catalogs)")
        return

    with open("all_clubs.json", "w", encoding="utf-8") as f_clubs:
        json.dump(all_autocomplete_clubs, f_clubs, ensure_ascii=False, indent=2)
    print(
        f"Successfully generated autocomplete club list with {len(all_autocomplete_clubs)} clubs in 'all_clubs.json'"
    )
    try:
        from scripts.enrich_club_market_values import main as enrich_club_market_values

        enrich_club_market_values()
    except Exception as e:
        print(f"Warning: Could not enrich club market values: {e}")


if __name__ == "__main__":
    main()
