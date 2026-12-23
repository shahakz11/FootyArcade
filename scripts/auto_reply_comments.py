#!/usr/bin/env python3
"""
scripts/auto_reply_comments.py

Unified Social Media Comment Auto-Reply Engine for Playmaker / FootyArcade.
Supports YouTube Shorts, Instagram Reels, and gated TikTok Business API comments.
Monitors recent videos, verifies if comments contain a valid player name from that puzzle's
answer pool (supporting nicknames, full names, surnames, and typos), and posts an engaging,
personalized reply driving traffic to playmaker.best.

Usage:
  python3 scripts/auto_reply_comments.py            # Runs YouTube, Instagram & gated TikTok
  python3 scripts/auto_reply_comments.py --dry-run  # Previews matches without posting
  python3 scripts/auto_reply_comments.py --youtube  # YouTube only
  python3 scripts/auto_reply_comments.py --instagram# Instagram only
  python3 scripts/auto_reply_comments.py --tiktok   # TikTok Business API only
  python3 scripts/auto_reply_comments.py --daemon   # Runs continuously in background loop
"""

import os
import sys
import re
import time
import json
import random
import argparse
import urllib.request
import urllib.parse
import urllib.error
import datetime
import tempfile
import threading

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BASE_DIR)

try:
    from scripts.alias_utils import normalize_text as _shared_normalize_text
except ImportError:
    from alias_utils import normalize_text as _shared_normalize_text

try:
    from scripts.social_config import get_comment_reply_templates, get_game_name
except ImportError:
    from social_config import get_comment_reply_templates, get_game_name

try:
    from scripts.i18n_es import NATIONALITIES_ES
except ImportError:
    from i18n_es import NATIONALITIES_ES

_NATIONALITY_ES_TO_EN_NORM: dict[str, set[str]] = {}
for _en_nat, _es_nat in NATIONALITIES_ES.items():
    _norm_es_nat = _shared_normalize_text(_es_nat)
    _norm_en_nat = _shared_normalize_text(_en_nat)
    if _norm_es_nat and _norm_en_nat:
        _NATIONALITY_ES_TO_EN_NORM.setdefault(_norm_es_nat, set()).add(_norm_en_nat)

PRIVATE_DIR = os.path.join(BASE_DIR, "private")
IG_CONFIG_FILE = os.path.join(PRIVATE_DIR, "instagram_config.json")
IG_LEDGER_FILE = os.path.join(PRIVATE_DIR, "instagram_replies_ledger.json")

YT_TOKEN_JSON_FILE = os.path.join(PRIVATE_DIR, "youtube_token.json")
YT_TOKEN_PICKLE_FILE = os.path.join(PRIVATE_DIR, "youtube_token.pickle")
YT_LEDGER_FILE = os.path.join(PRIVATE_DIR, "youtube_replies_ledger.json")

TIKTOK_BUSINESS_CONFIG_FILE = os.path.join(PRIVATE_DIR, "tiktok_business_config.json")
TIKTOK_LEDGER_FILE = os.path.join(PRIVATE_DIR, "tiktok_replies_ledger.json")
TIKTOK_BUSINESS_API_BASE_URL = "https://business-api.tiktok.com/open_api/v1.3"

MAX_YOUTUBE_COMMENT_PAGES = 10
MAX_INSTAGRAM_COMMENT_PAGES = 10
MAX_TIKTOK_COMMENT_PAGES = 10

# ── Nickname, Typo & Alias Dictionary ─────────────────────────────────────────
NICKNAMES = {
    # French players
    "titi": "Thierry Henry",
    "henry": "Thierry Henry",
    "grizou": "Antoine Griezmann",
    "griezmann": "Antoine Griezmann",
    "kounde": "Jules Koundé",
    "koundé": "Jules Koundé",
    "umtiti": "Samuel Umtiti",
    "dembele": "Ousmane Dembélé",
    "dembélé": "Ousmane Dembélé",
    "abidal": "Éric Abidal",
    "thuram": "Lilian Thuram",
    "gusto": "Malo Gusto",
    "malo gusto": "Malo Gusto",
    "kante": "N'Golo Kanté",
    "kanta": "N'Golo Kanté",
    "ngolo kante": "N'Golo Kanté",
    "ngolo ngolo kante": "N'Golo Kanté",
    "giroud": "Olivier Giroud",
    "oliver giroud": "Olivier Giroud",
    "anelka": "Nicolas Anelka",
    "malouda": "Florent Malouda",
    "desailly": "Marcel Desailly",
    "desaily": "Marcel Desailly",
    "leboeuf": "Frank Leboeuf",
    "zouma": "Kurt Zouma",
    "nkunku": "Christopher Nkunku",
    "mbappe": "Kylian Mbappé",
    "benzema": "Karim Benzema",
    "kb9": "Karim Benzema",
    "zidane": "Zinedine Zidane",
    "zizou": "Zinedine Zidane",
    # Superstars & Multi-Club Legends
    "cr7": "Cristiano Ronaldo",
    "cristiano": "Cristiano Ronaldo",
    "el fideo": "Ángel Di María",
    "di maria": "Ángel Di María",
    "dimaria": "Ángel Di María",
    "fenomeno": "Ronaldo",
    "r9": "Ronaldo",
    "la pulga": "Lionel Messi",
    "messi": "Lionel Messi",
    "el pipita": "Gonzalo Higuaín",
    "pipita": "Gonzalo Higuaín",
    "higuain": "Gonzalo Higuaín",
    "kun": "Sergio Agüero",
    "aguero": "Sergio Agüero",
    "kaka": "Kaká",
    "morata": "Álvaro Morata",
    "cannavaro": "Fabio Cannavaro",
    "seedorf": "Clarence Seedorf",
    "davids": "Edgar Davids",
    "ibrahimovic": "Zlatan Ibrahimović",
    "zlatan": "Zlatan Ibrahimović",
    "valencia": "Antonio Valencia",
    "antonio valencia": "Antonio Valencia",
    "remy": "Loïc Rémy",
    "loic remy": "Loïc Rémy",
    "conde": "Jules Koundé",
    "cristanval": "Philippe Christanval",
    "philipe cristanval": "Philippe Christanval",
    "philippe cristanval": "Philippe Christanval",
    # Portugal / Benfica / Croatia / Other
    "felix": "João Félix",
    "joao felix": "João Félix",
    "semedo": "Nélson Semedo",
    "grimaldo": "Alejandro Grimaldo",
    "koeman": "Ronald Koeman",
    "modric": "Luka Modrić",
    "mandzukic": "Mario Mandžukić",
    "mario mandzukic": "Mario Mandžukić",
    "rebic": "Ante Rebić",
    "boban": "Zvonimir Boban",
    "simic": "Dario Šimić",
    "pasalic": "Mario Pašalić",
    "bellingham": "Jude Bellingham",
    "haaland": "Erling Haaland",
    # Modern Stars, Nicknames & Common Aliases
    "vini": "Vinicius Junior",
    "vini jr": "Vinicius Junior",
    "vinicius": "Vinicius Junior",
    "vinicius jr": "Vinicius Junior",
    "kdb": "Kevin De Bruyne",
    "debruyne": "Kevin De Bruyne",
    "de bruyne": "Kevin De Bruyne",
    "vvd": "Virgil van Dijk",
    "van dijk": "Virgil van Dijk",
    "taa": "Trent Alexander-Arnold",
    "starboy": "Bukayo Saka",
    "saka": "Bukayo Saka",
    "foden": "Phil Foden",
    "lewa": "Robert Lewandowski",
    "lewandowski": "Robert Lewandowski",
    "sonny": "Heung-min Son",
    "son": "Heung-min Son",
    "bambi": "Jamal Musiala",
    "musiala": "Jamal Musiala",
    "wirtz": "Florian Wirtz",
    "pedri": "Pedri",
    "gavi": "Gavi",
    "rodri": "Rodri",
    "spider": "Julián Álvarez",
    "la arana": "Julián Álvarez",
    "julian alvarez": "Julián Álvarez",
    "alvarez": "Julián Álvarez",
    "valverde": "Federico Valverde",
    "el pajarito": "Federico Valverde",
    "camavinga": "Eduardo Camavinga",
    "cama": "Eduardo Camavinga",
    "tchouameni": "Aurélien Tchouaméni",
    "arda": "Arda Güler",
    "guler": "Arda Güler",
    "lamine": "Lamine Yamal",
    "yamal": "Lamine Yamal",
    "minjae": "Min-jae Kim",
    "min jae": "Min-jae Kim",
    "eze": "Eberechi Eze",
    "emre can": "Emre Can",
    "nico paz": "Nico Paz",
    "auba": "Pierre-Emerick Aubameyang",
    "aubameyang": "Pierre-Emerick Aubameyang",
    "choupo": "Eric Maxim Choupo-Moting",
    "choupo moting": "Eric Maxim Choupo-Moting",
}

# ── Dynamic Platform-Specific Rotating Reply Templates ───────────────────────
INSTAGRAM_REPLY_TEMPLATES = get_comment_reply_templates(platform="instagram", is_played_with=False)
INSTAGRAM_PLAYED_WITH_REPLY_TEMPLATES = get_comment_reply_templates(
    platform="instagram", is_played_with=True
)


def build_reply_message(
    matched_player,
    platform="instagram",
    is_played_with=False,
    game_id=None,
    lang="en",
):
    """Build a platform-appropriate reply message with live mode count and UTM link."""
    templates = get_comment_reply_templates(
        platform=platform,
        is_played_with=is_played_with,
        game_id=game_id,
        lang=lang,
    )
    return random.choice(templates).format(player=matched_player)


def normalize_text(text):
    """Strips diacritics, lowercases, and removes punctuation."""
    return _shared_normalize_text(
        text,
        strip_invisible=False,
        latin_map="auto_reply",
        unicode_form="NFKD",
        ascii_only=True,
        lowercase=True,
        punctuation_mode="non_word",
        collapse_whitespace=True,
    )


def load_ledger(ledger_path):
    if os.path.exists(ledger_path):
        try:
            with open(ledger_path, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            return {}
    return {}


_LEDGER_LOCK = threading.Lock()


def save_ledger(ledger_path, ledger):
    """Atomically saves the reply ledger using a unique temp file and thread lock."""
    with _LEDGER_LOCK:
        dir_name = os.path.dirname(ledger_path)
        if dir_name:
            os.makedirs(dir_name, exist_ok=True)
        tf = tempfile.NamedTemporaryFile("w", dir=dir_name or None, delete=False, encoding="utf-8")
        tmp_path = tf.name
        try:
            json.dump(ledger, tf, indent=2, ensure_ascii=False)
            tf.flush()
            os.fsync(tf.fileno())
            tf.close()
            os.replace(tmp_path, ledger_path)
        except Exception:
            tf.close()
            if os.path.exists(tmp_path):
                try:
                    os.remove(tmp_path)
                except OSError:
                    pass
            raise


# ── Answer Pool Resolvers ─────────────────────────────────────────────────────


def load_played_with_pools(csv_path=None):
    """
    Ingests daily_played_with_games.csv and returns structured answer pools:
    [
        {
            "type": "played_with",
            "game_day": int,
            "mystery_player": str,
            "players": [mystery_player],
            "teammates": [str, ...]
        },
        ...
    ]
    """
    if csv_path is None:
        csv_path = os.path.join(BASE_DIR, "daily_played_with_games.csv")

    if not os.path.exists(csv_path):
        return []

    import csv
    from collections import OrderedDict

    puzzles = OrderedDict()
    try:
        with open(csv_path, "r", encoding="utf-8") as f:
            reader = csv.DictReader(f)
            for row in reader:
                try:
                    day = int(row.get("game_day", 0))
                except (ValueError, TypeError):
                    continue
                mystery = row.get("mystery_player", "").strip()
                teammate = row.get("teammate_name", "").strip()
                if day not in puzzles:
                    puzzles[day] = {"mystery": mystery, "teammates": []}
                if teammate and teammate not in puzzles[day]["teammates"]:
                    puzzles[day]["teammates"].append(teammate)

        pools = []
        for day, data in puzzles.items():
            pools.append(
                {
                    "type": "played_with",
                    "game_day": day,
                    "mystery_player": data["mystery"],
                    "players": [data["mystery"]],
                    "teammates": data["teammates"],
                }
            )
        return pools
    except Exception as e:
        print(f"⚠️ Error loading played_with games from {csv_path}: {e}")
        return []


def load_linem_up_pools(json_path=None):
    """
    Ingests data/daily_linem_up_games.json and returns structured answer pools:
    [
        {
            "type": "linem_up",
            "game_day": int,
            "clash_name": str,
            "players": [hidden_starter_1, ..., hidden_starter_6],
        },
        ...
    ]
    """
    if json_path is None:
        json_path = os.path.join(BASE_DIR, "data", "daily_linem_up_games.json")

    if not os.path.exists(json_path):
        return []

    try:
        with open(json_path, "r", encoding="utf-8") as f:
            entries = json.load(f)

        pools = []
        for entry in entries:
            if not isinstance(entry, dict):
                continue
            try:
                day = int(entry.get("game_day", 0))
            except (ValueError, TypeError):
                continue
            clash_name = str(entry.get("clash_name") or "").strip()
            home_hidden = entry.get("home_hidden_players") or []
            away_hidden = entry.get("away_hidden_players") or []
            hidden_players = list(
                dict.fromkeys(
                    p.strip()
                    for p in (*home_hidden, *away_hidden)
                    if isinstance(p, str) and p.strip()
                )
            )
            if not hidden_players:
                continue
            pools.append(
                {
                    "type": "linem_up",
                    "game_day": day,
                    "clash_name": clash_name,
                    "players": hidden_players,
                }
            )
        return pools
    except Exception as e:
        print(f"⚠️ Error loading linem_up games from {json_path}: {e}")
        return []


def load_career_flight_pools(csv_path=None):
    """
    Ingests daily_destination_games.csv, groups by (game_day, player_name),
    and returns structured answer pools containing each player's ordered clubs:
    [
        {
            "type": "career_flight",
            "game_day": int,
            "player_name": str,
            "players": [club_1, club_2, ...],
        },
        ...
    ]
    """
    if csv_path is None:
        csv_path = os.path.join(BASE_DIR, "daily_destination_games.csv")

    if not os.path.exists(csv_path):
        return []

    import csv
    from collections import OrderedDict

    puzzles = OrderedDict()
    try:
        with open(csv_path, "r", encoding="utf-8") as f:
            reader = csv.DictReader(f)
            for row in reader:
                try:
                    day = int(row.get("game_day", 0))
                except (ValueError, TypeError):
                    continue
                player_name = str(row.get("player_name") or "").strip()
                if not player_name:
                    continue
                key = (day, player_name)
                if key not in puzzles:
                    puzzles[key] = []
                for col in ("from_club_name", "to_club_name"):
                    club = str(row.get(col) or "").strip()
                    if club and club not in puzzles[key]:
                        puzzles[key].append(club)

        pools = []
        for (day, player_name), clubs in puzzles.items():
            if not clubs:
                continue
            pools.append(
                {
                    "type": "career_flight",
                    "game_day": day,
                    "player_name": player_name,
                    "players": clubs,
                }
            )
        return pools
    except Exception as e:
        print(f"⚠️ Error loading career_flight games from {csv_path}: {e}")
        return []


def get_all_active_daily_answer_pools():
    """Extracts answer pools from all daily CSVs and JSONs for broad matching."""
    import csv

    csv.field_size_limit(max(csv.field_size_limit(), 10 * 1024 * 1024))
    pools = []

    # 1. Passport FC
    p_csv = os.path.join(BASE_DIR, "daily_passport_fc_games.csv")
    if os.path.exists(p_csv):
        try:
            with open(p_csv, "r", encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    valid = json.loads(row.get("valid_players") or "[]")
                    pools.append(
                        {
                            "type": "passport_fc",
                            "entity_1": row.get("club") or "",
                            "entity_2": row.get("nationality") or "",
                            "players": valid,
                        }
                    )
        except Exception as e:
            print(f"⚠️ Error loading passport_fc games: {e}")

    # 2. Player Chain
    c_csv = os.path.join(BASE_DIR, "daily_player_chain_games.csv")
    if os.path.exists(c_csv):
        try:
            with open(c_csv, "r", encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    valid = json.loads(row.get("valid_players") or "[]")
                    clubs = json.loads(row.get("active_clubs") or "[]")
                    pools.append(
                        {
                            "type": "player_chain",
                            "entity_1": clubs[0] if len(clubs) > 0 else "",
                            "entity_2": clubs[1] if len(clubs) > 1 else "",
                            "players": valid,
                        }
                    )
        except Exception as e:
            print(f"⚠️ Error loading player_chain games: {e}")

    # 3. Played With
    try:
        pw_pools = load_played_with_pools()
        pools.extend(pw_pools)
    except Exception as e:
        print(f"⚠️ Error loading played_with games: {e}")

    # 4. This & That
    tt_csv = os.path.join(BASE_DIR, "daily_this_and_that_games.csv")
    if os.path.exists(tt_csv):
        try:
            with open(tt_csv, "r", encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    valid = json.loads(row.get("answer_names") or "[]")
                    pools.append(
                        {
                            "type": "this_and_that",
                            "game_day": int(row.get("game_day") or 1),
                            "statement_a": row.get("statement_a") or "",
                            "statement_b": row.get("statement_b") or "",
                            "statement_a_es": row.get("statement_a_es") or "",
                            "statement_b_es": row.get("statement_b_es") or "",
                            "players": valid,
                        }
                    )
        except Exception as e:
            print(f"⚠️ Error loading this_and_that games: {e}")

    # 5. Lin'em Up
    try:
        lu_pools = load_linem_up_pools()
        pools.extend(lu_pools)
    except Exception as e:
        print(f"⚠️ Error loading linem_up games: {e}")

    # 6. Career Flight (Transfer Destination)
    try:
        cf_pools = load_career_flight_pools()
        pools.extend(cf_pools)
    except Exception as e:
        print(f"⚠️ Error loading career_flight games: {e}")

    return pools


def extract_pool_from_caption(caption_or_title, all_pools=None):
    """
    Parses a video title or caption to extract the corresponding answer pool.
    Supports:
    - This & That: day number or statement pair
    - Lin'em Up: 'LINE'M UP #<day>' header or clash name
    - Career Flight: player career flight/journey/road trip headers (EN & ES)
    - Played With day numbers: e.g. 'Played With #19', 'Played With Day 19', 'Who Am I? #19'
    - Passport FC: (Country + Club) with exact normalized nationality equality
    - Player Chain: (Club A + Club B)
    - Played With teammate clue list: if >= 2 teammates match a puzzle's teammate list

    Returns list of valid answers, or None if unrecognized.
    Guards against returning all historical players.
    """
    if not caption_or_title:
        return None

    if all_pools is None:
        all_pools = get_all_active_daily_answer_pools()

    norm_text = normalize_text(caption_or_title)

    # ── Pattern 0: This & That / Esto y Aquello (Day Number or Criteria Match) ──
    tt_name_es = normalize_text(get_game_name("this_and_that", lang="es"))
    pattern_tt = r"\bthis\s+(?:&|and)\s+that\b[^\w\d\n\r]*(?:(?:day|puzzle)\b[^\w\d\n\r]*#?\s*(\d+)|#\s*(\d+))"
    pattern_tt_es = r"\besto\s+y\s+aquello\b\s*(?:(?:dia|reto|puzzle)\b\s*)?(\d+)\b"
    pattern_tt_tag = r"#(?:thisandthat|estoyaquello)_?(\d+)\b"
    m_tt = (
        re.search(pattern_tt, caption_or_title, re.IGNORECASE)
        or re.search(pattern_tt_es, norm_text, re.IGNORECASE)
        or re.search(pattern_tt_tag, caption_or_title, re.IGNORECASE)
    )
    if m_tt:
        tt_day = int(next(g for g in m_tt.groups() if g is not None))
        for pool in all_pools:
            if pool.get("type") == "this_and_that" and pool.get("game_day") == tt_day:
                return pool.get("players", [])

    if (
        "this that" in norm_text
        or "this and that" in norm_text
        or "esto y aquello" in norm_text
        or "nombra un jugador de " in norm_text
        or "name one player for " in norm_text
        or (tt_name_es and tt_name_es in norm_text)
    ):
        for pool in all_pools:
            if pool.get("type") == "this_and_that":
                sa = normalize_text(pool.get("statement_a", ""))
                sb = normalize_text(pool.get("statement_b", ""))
                if sa and sb and sa in norm_text and sb in norm_text:
                    return pool.get("players", [])
                sa_es = normalize_text(pool.get("statement_a_es", ""))
                sb_es = normalize_text(pool.get("statement_b_es", ""))
                if sa_es and sb_es and sa_es in norm_text and sb_es in norm_text:
                    return pool.get("players", [])

    # ── Pattern 0b: Lin'em Up (Day Number or Clash Name) ──
    pattern_lu = r"\bline['’]?m\s+up\b[^\w\d\n\r]*(?:(?:day|dia|puzzle|reto)\b[^\w\d\n\r]*#?\s*(\d+)|#\s*(\d+))"
    pattern_lu_tag = r"#linemup_?(\d+)\b"
    m_lu = re.search(pattern_lu, caption_or_title, re.IGNORECASE) or re.search(
        pattern_lu_tag, caption_or_title, re.IGNORECASE
    )
    if m_lu:
        lu_day = int(next(g for g in m_lu.groups() if g is not None))
        for pool in all_pools:
            if pool.get("type") == "linem_up" and pool.get("game_day") == lu_day:
                return pool.get("players", [])

    if (
        "line m up" in norm_text
        or "linem up" in norm_text
        or "linemup" in norm_text
        or "hidden starters" in norm_text
    ):
        for pool in all_pools:
            if pool.get("type") == "linem_up":
                norm_clash = normalize_text(pool.get("clash_name", ""))
                if norm_clash and norm_clash in norm_text:
                    return pool.get("players", [])

    # ── Pattern 0c: Career Flight (Player Header Match, EN & ES) ──
    cf_patterns = (
        r"([^\n!?.]+?)['’]s\s+(?:complete\s+)?career\s+(?:flight\s+map|flight\s+journey|flight\s*&\s*road\s+journey|road\s+trip|journey)\b",
        r"(?:mapa\s+de\s+vuelos|toda\s+la\s+trayectoria|trayectoria|toda\s+la\s+ruta|ruta\s+por\s+carretera|ruta)\s+de\s+([^\n!?.]+?)(?:[!?.]|$)",
        r"la\s+carrera\s+de\s+([^\n!?.]+?)(?:\s+por\s+el\s+mundo|[!?.]|$)",
    )
    cf_candidates = []
    for cf_pat in cf_patterns:
        for m_cf in re.finditer(cf_pat, caption_or_title, re.IGNORECASE):
            cand = normalize_text(m_cf.group(1))
            if cand.startswith("tracing "):
                cand = cand[len("tracing ") :].strip()
            if cand and cand not in cf_candidates:
                cf_candidates.append(cand)
    if cf_candidates:
        for cand in cf_candidates:
            for pool in all_pools:
                if pool.get("type") == "career_flight":
                    p_name = normalize_text(pool.get("player_name", ""))
                    if p_name and cand == p_name:
                        return pool.get("players", [])

    # ── Pattern 1: Played With / Who Am I / Jugó Con / ¿Quién soy? Day Number ──
    # Matches "Played With #19", "Played With Day 19", "Who Am I? #19", "Jugó Con #19", "¿Quién soy? #19", etc.
    pw_name_es = normalize_text(get_game_name("played_with", lang="es"))
    pattern_pw = (
        r"\bplayed\s+with\b[^\w\d\n\r]*(?:(?:day|puzzle)\b[^\w\d\n\r]*#?\s*(\d+)|#\s*(\d+))"
    )
    pattern_wai = (
        r"\bwho\s+am\s+i\b[^\w\d\n\r]*(?:(?:day|puzzle)\b[^\w\d\n\r]*#?\s*(\d+)|#\s*(\d+))"
    )
    pattern_pw_es = r"\bjugo\s+con\b\s*(?:(?:dia|reto|puzzle)\b\s*)?(\d+)\b"
    pattern_wai_es = r"\bquien\s+soy\b\s*(?:(?:dia|reto|puzzle)\b\s*)?(\d+)\b"
    pattern_tag = r"#(?:playedwith|jugocon)_?(\d+)\b"

    day_num = None
    for pat, source_txt in (
        (pattern_pw, caption_or_title),
        (pattern_wai, caption_or_title),
        (pattern_pw_es, norm_text),
        (pattern_wai_es, norm_text),
        (pattern_tag, caption_or_title),
    ):
        m_hit = re.search(pat, source_txt, re.IGNORECASE)
        if m_hit:
            day_num = int(next(g for g in m_hit.groups() if g is not None))
            break

    if day_num is None and pw_name_es:
        m_pw_dyn = re.search(
            r"\b" + re.escape(pw_name_es) + r"\b[^\w\d\n\r]*(?:(?:dia|reto)\b[^\w\d\n\r]*)?(\d+)",
            norm_text,
        )
        if m_pw_dyn:
            day_num = int(m_pw_dyn.group(1))

    if day_num is not None:
        for pool in all_pools:
            if pool.get("type") == "played_with" and pool.get("game_day") == day_num:
                return pool.get("players", [])

    # ── Pattern 2: Passport FC / Pasaporte FC: Country + Club ──
    # ("Name ONE France player to play for Chelsea" / "Nombra UN jugador de France que jugó en Chelsea")
    m_country = re.search(
        r"name one ([\w'-]+(?:\s+[\w'-]+)*?) player (?:to play for|for) (.+?)(?: that|\r?\n|\.|\(|$)",
        caption_or_title,
        re.IGNORECASE,
    )
    if not m_country:
        m_country = re.search(
            r"nombra (?:a )?un jugador de ([\w'-]+(?:\s+[\w'-]+)*?) (?:que jug[oó] en|que jug[oó] para|en|para) (.+?)(?: que|\r?\n|\.|\(|$)",
            caption_or_title,
            re.IGNORECASE,
        )
    if m_country:
        nat = m_country.group(1).strip()
        club = m_country.group(2).strip()
        norm_nat = normalize_text(nat)
        candidate_nats = {norm_nat} | _NATIONALITY_ES_TO_EN_NORM.get(norm_nat, set())
        norm_club = normalize_text(club)
        passport_pools = [p for p in all_pools if p.get("type") == "passport_fc"]
        # First pass: exact normalized nationality (EN or localized ES) and exact normalized club
        for pool in passport_pools:
            p_club = normalize_text(pool.get("entity_1", ""))
            p_nat = normalize_text(pool.get("entity_2", ""))
            if (
                norm_nat
                and p_nat
                and p_nat in candidate_nats
                and norm_club
                and p_club
                and norm_club == p_club
            ):
                return pool["players"]
        # Second pass: exact normalized nationality (EN or localized ES) and substring club fallback
        for pool in passport_pools:
            p_club = normalize_text(pool.get("entity_1", ""))
            p_nat = normalize_text(pool.get("entity_2", ""))
            if (
                norm_nat
                and p_nat
                and p_nat in candidate_nats
                and norm_club
                and p_club
                and (norm_club in p_club or p_club in norm_club)
            ):
                return pool["players"]

    # ── Pattern 3: Player Chain / Cadena de Jugadores: Club A + Club B ──
    # ("played for BOTH Barcelona and Benfica" / "jugó en AMBOS Barcelona y Benfica")
    m_clubs = re.search(
        r"(?:played for both|for|played for) (.+?) (?:and|&|\+) (.+?)(?: that| \n|\.|\(|$)",
        caption_or_title,
        re.IGNORECASE,
    )
    if not m_clubs:
        m_clubs = re.search(
            r"(?:jug[oó] en ambos|jug[oó] para ambos|jug[oó] en|jug[oó] para|jugador de|para) (.+?) (?:y|e|&|\+) (.+?)(?: que|\r?\n|\.|\(|$)",
            caption_or_title,
            re.IGNORECASE,
        )
    if m_clubs:
        c1 = normalize_text(m_clubs.group(1).strip())
        c2 = normalize_text(m_clubs.group(2).strip())
        for pool in all_pools:
            if pool.get("type") == "player_chain":
                p_c1 = normalize_text(pool.get("entity_1", ""))
                p_c2 = normalize_text(pool.get("entity_2", ""))
                if (c1 in p_c1 and c2 in p_c2) or (c1 in p_c2 and c2 in p_c1):
                    return pool["players"]

    # ── Pattern 4: Played With Teammate Clue List ──
    # Match if >= 2 teammates mentioned in caption match a puzzle's teammate list
    best_match = None
    max_hits = 0
    for pool in all_pools:
        if pool.get("type") == "played_with":
            teammates = pool.get("teammates", [])
            hits = 0
            for tm in teammates:
                norm_tm = normalize_text(tm)
                if not norm_tm:
                    continue
                # Full teammate name match
                if re.search(r"\b" + re.escape(norm_tm) + r"\b", norm_text):
                    hits += 1
                    continue
                # Compound last name or single last name (min 3 chars)
                parts = norm_tm.split()
                if len(parts) >= 2:
                    compound_last = " ".join(parts[-2:])
                    if len(compound_last) >= 5 and re.search(
                        r"\b" + re.escape(compound_last) + r"\b", norm_text
                    ):
                        hits += 1
                        continue
                    last = parts[-1]
                    if len(last) >= 3 and re.search(r"\b" + re.escape(last) + r"\b", norm_text):
                        hits += 1
                        continue
                elif len(norm_tm) >= 3 and re.search(r"\b" + re.escape(norm_tm) + r"\b", norm_text):
                    hits += 1
                    continue
            if hits > max_hits:
                max_hits = hits
                best_match = pool

    if max_hits >= 2 and best_match:
        return best_match.get("players", [])

    return None


CHATTER_WORDS = {
    # Pronouns & determiners
    "i",
    "me",
    "my",
    "myself",
    "mine",
    "you",
    "your",
    "yours",
    "yourself",
    "yourselves",
    "he",
    "him",
    "his",
    "himself",
    "she",
    "her",
    "hers",
    "herself",
    "it",
    "its",
    "itself",
    "we",
    "us",
    "our",
    "ours",
    "ourselves",
    "they",
    "them",
    "their",
    "theirs",
    "themselves",
    "this",
    "that",
    "these",
    "those",
    "there",
    "here",
    "what",
    "which",
    "who",
    "whom",
    "whose",
    "where",
    "when",
    "why",
    "how",
    "a",
    "an",
    "the",
    # Prepositions & conjunctions
    "in",
    "on",
    "at",
    "to",
    "for",
    "of",
    "with",
    "by",
    "from",
    "about",
    "into",
    "through",
    "during",
    "before",
    "after",
    "above",
    "below",
    "up",
    "down",
    "out",
    "off",
    "over",
    "under",
    "again",
    "further",
    "then",
    "once",
    "as",
    "until",
    "while",
    "against",
    "between",
    "and",
    "but",
    "or",
    "nor",
    "so",
    "yet",
    "if",
    "because",
    "although",
    "though",
    "since",
    "unless",
    "than",
    "whether",
    "either",
    "neither",
    "without",
    "like",
    # Verbs, auxiliaries & contractions
    "is",
    "am",
    "are",
    "was",
    "were",
    "be",
    "been",
    "being",
    "have",
    "has",
    "had",
    "having",
    "do",
    "does",
    "did",
    "doing",
    "done",
    "can",
    "could",
    "will",
    "would",
    "shall",
    "should",
    "may",
    "might",
    "must",
    "s",
    "t",
    "re",
    "ve",
    "m",
    "d",
    "ll",
    "dont",
    "doesnt",
    "didnt",
    "cant",
    "wont",
    "isnt",
    "arent",
    "wasnt",
    "werent",
    "hasnt",
    "havent",
    "hadnt",
    "couldnt",
    "wouldnt",
    "shouldnt",
    # Speech / thinking / guessing verbs
    "think",
    "thinks",
    "thought",
    "thinking",
    "guess",
    "guesses",
    "guessed",
    "guessing",
    "know",
    "knows",
    "knew",
    "known",
    "knowing",
    "say",
    "says",
    "said",
    "saying",
    "mean",
    "means",
    "meant",
    "meaning",
    "believe",
    "believes",
    "believed",
    "believing",
    "bet",
    "bets",
    "betting",
    "feel",
    "feels",
    "felt",
    "reckon",
    "reckons",
    "reckoned",
    "suppose",
    "supposes",
    "supposed",
    "hope",
    "hopes",
    "hoped",
    "swear",
    "swears",
    "swore",
    "see",
    "sees",
    "saw",
    "seen",
    "seeing",
    "look",
    "looks",
    "looked",
    "looking",
    "sound",
    "sounds",
    "sounded",
    "sounding",
    "tell",
    "tells",
    "told",
    "remember",
    "remembers",
    "remembered",
    "played",
    "plays",
    "play",
    "playing",
    "got",
    "get",
    "gets",
    "getting",
    # Adverbs, certainty & reaction words
    "yes",
    "no",
    "not",
    "yeah",
    "yep",
    "nope",
    "nah",
    "aye",
    "sure",
    "surely",
    "definitely",
    "obviously",
    "clearly",
    "probably",
    "maybe",
    "perhaps",
    "certainly",
    "actually",
    "honestly",
    "truly",
    "literally",
    "really",
    "always",
    "never",
    "ever",
    "already",
    "still",
    "just",
    "only",
    "also",
    "too",
    "even",
    "very",
    "quite",
    "well",
    "now",
    "easily",
    "simply",
    "totally",
    "absolutely",
    "correctly",
    "pretty",
    "right",
    "wrong",
    "easy",
    "hard",
    # Community, slang & footy terms
    "bro",
    "brother",
    "bruh",
    "brah",
    "mate",
    "man",
    "dude",
    "guy",
    "guys",
    "lad",
    "lads",
    "boy",
    "boys",
    "blud",
    "fam",
    "boss",
    "chief",
    "king",
    "goat",
    "legend",
    "baller",
    "beast",
    "wall",
    "monster",
    "machine",
    "star",
    "great",
    "good",
    "best",
    "fav",
    "favorite",
    "favourite",
    "worst",
    "underrated",
    "overrated",
    "elite",
    "class",
    "prime",
    "top",
    "first",
    "second",
    "third",
    "one",
    "two",
    "three",
    "shout",
    "pick",
    "answer",
    "choice",
    "name",
    "player",
    "players",
    "footballer",
    "striker",
    "midfielder",
    "defender",
    "winger",
    "keeper",
    "goalkeeper",
    "captain",
    "club",
    "team",
    "country",
    "league",
    "match",
    "game",
    "video",
    "short",
    "shorts",
    "reel",
    "reels",
    "tiktok",
    "clip",
    "love",
    "hate",
    "fire",
    "boom",
    "doubt",
    "chance",
    "way",
    "case",
    "point",
    "fact",
    "facts",
    "lol",
    "lmao",
    "haha",
    "hahaha",
    "gg",
    "wow",
    "omg",
    "pls",
    "please",
    "thanks",
    "thank",
    "thx",
    "ty",
    "cheers",
    "drop",
    "comment",
    "comments",
    "bio",
    "link",
    "arcade",
    "puzzle",
    "puzzles",
    "challenge",
    "today",
    "todays",
    "day",
    "daily",
    "percent",
    "pct",
    # Common clubs & teams
    "arsenal",
    "chelsea",
    "liverpool",
    "city",
    "united",
    "barca",
    "barcelona",
    "madrid",
    "juve",
    "juventus",
    "milan",
    "inter",
    "bayern",
    "psg",
    "benfica",
    "sporting",
    "porto",
    "dortmund",
    "atletico",
    "spurs",
    "tottenham",
}

# Normalized Spanish chatter tokens (diacritic-free ASCII lowercase matching normalize_text)
SPANISH_CHATTER_WORDS = {
    # Pronouns, articles, determiners & prepositions
    "el",
    "la",
    "los",
    "las",
    "un",
    "una",
    "unos",
    "unas",
    "de",
    "del",
    "al",
    "en",
    "con",
    "sin",
    "por",
    "para",
    "y",
    "o",
    "pero",
    "porque",
    "que",
    "como",
    "cuando",
    "donde",
    "quien",
    "cual",
    "yo",
    "tu",
    "mi",
    "mis",
    "su",
    "sus",
    "te",
    "se",
    "nos",
    "lo",
    "le",
    "les",
    "ella",
    "ellos",
    "ellas",
    "esto",
    "ese",
    "esa",
    "eso",
    "este",
    "esta",
    # Verbs & guessing phrases
    "es",
    "era",
    "fue",
    "son",
    "sera",
    "soy",
    "eres",
    "somos",
    "creo",
    "pienso",
    "digo",
    "apuesto",
    "juro",
    "parece",
    "puede",
    "ser",
    "tiene",
    "tengo",
    "sabe",
    "sabes",
    "jugo",
    "juega",
    "jugaba",
    "jugaron",
    "gano",
    "ganaron",
    "adivinar",
    "respuesta",
    "nombre",
    "duda",
    "dudas",
    "dudo",
    # Certainty, adverbs & reactions
    "si",
    "obvio",
    "obviamente",
    "seguro",
    "segurisimo",
    "claro",
    "claramente",
    "clarisimo",
    "facil",
    "total",
    "facilisimo",
    "facilito",
    "dificil",
    "demasiado",
    "muy",
    "mas",
    "menos",
    "tambien",
    "tampoco",
    "siempre",
    "nunca",
    "ya",
    "todavia",
    "solo",
    "solamente",
    "literal",
    "literalmente",
    "realmente",
    "totalmente",
    "definitivamente",
    "probablemente",
    "quizas",
    "quiza",
    "tal",
    "vez",
    "exacto",
    "correcto",
    "cierto",
    "verdad",
    "fijo",
    "cien",
    "ciento",
    "jaja",
    "jajaja",
    "jajajaja",
    "jeje",
    "buen",
    "bueno",
    "buena",
    "gran",
    "grande",
    "mejor",
    "peor",
    "puro",
    "pura",
    "tremendo",
    "brutal",
    "increible",
    "vamos",
    "hola",
    # Community, slang & football terms
    "hermano",
    "hermanito",
    "amigo",
    "amigos",
    "pana",
    "compa",
    "wey",
    "guey",
    "tio",
    "chaval",
    "crack",
    "maquina",
    "bestia",
    "fenomeno",
    "idolo",
    "leyenda",
    "jugador",
    "jugadores",
    "futbolista",
    "futbolistas",
    "delantero",
    "mediocampista",
    "centrocampista",
    "defensa",
    "extremo",
    "portero",
    "arquero",
    "capitan",
    "equipo",
    "seleccion",
    "pais",
    "liga",
    "partido",
    "juego",
    "reto",
    "desafio",
    "futbol",
    "balon",
    "cancha",
    "comentario",
    "comentarios",
    "hoy",
    "dia",
    "diario",
    "diarios",
    "gracias",
    "porfa",
    "favor",
}

# Spanish-specific tokens used for language detection (excluding ambiguous English/football words)
SPANISH_DETECTION_TOKENS = SPANISH_CHATTER_WORDS - {
    "a",
    "no",
    "me",
    "o",
    "y",
    "son",
    "ya",
    "solo",
    "literal",
    "brutal",
    "favor",
    "liga",
    "para",
    "por",
    "de",
    "al",
    "el",
    "la",
    "en",
    "con",
    "sin",
    "un",
    "mi",
    "tu",
    "su",
    "te",
    "se",
    "lo",
    "le",
    "les",
    "nos",
    "mas",
    "tal",
    "vez",
    "gran",
    "puro",
    "pura",
    "dia",
    "hoy",
    "es",
    "si",
    "crack",
    "fenomeno",
} | {
    "creo",
    "que",
    "hermano",
    "obvio",
    "seguro",
    "yo",
    "digo",
    "facil",
    "mejor",
    "claro",
    "jugador",
    "leyenda",
}

# Unambiguous multi-word Spanish phrases used for language detection
SPANISH_DETECTION_PHRASES = (
    "para mi",
    "el mejor",
    "la mejor",
    "sin duda",
    "por supuesto",
    "claro que si",
    "si o si",
    "creo que",
    "seguro que",
    "yo digo",
    "es facil",
)

CHATTER_WORDS |= SPANISH_CHATTER_WORDS


def detect_comment_language(comment_text, caption_or_title="", matched_player=None):
    """Detects whether to reply in Spanish ('es') or English ('en').

    Anchors to parent caption cues (Spanish URL markers and Spanish punctuation)
    before checking comment-level Spanish punctuation, unambiguous multi-word
    Spanish phrases, and unambiguous Spanish tokens (excluding tokens belonging
    to ``matched_player`` when provided).
    """
    raw_caption = str(caption_or_title or "")
    caption_lower = raw_caption.lower()
    if (
        "/es/" in caption_lower
        or "utm_content=es" in caption_lower
        or any(ch in raw_caption for ch in ("¿", "¡"))
    ):
        return "es"

    raw_comment = str(comment_text or "")
    if any(ch in raw_comment for ch in ("¿", "¡")):
        return "es"

    player_tokens = set(normalize_text(matched_player).split()) if matched_player else set()
    if "ñ" in raw_comment or "Ñ" in raw_comment:
        if not player_tokens:
            return "es"
        for raw_word in re.findall(r"[^\s]+", raw_comment):
            if ("ñ" in raw_word or "Ñ" in raw_word) and normalize_text(
                raw_word
            ) not in player_tokens:
                return "es"

    norm_comment = normalize_text(raw_comment)
    if norm_comment:
        words = norm_comment.split()
        if player_tokens:
            words = [w for w in words if w not in player_tokens]
        if words:
            padded = f" {' '.join(words)} "
            if any(f" {phrase} " in padded for phrase in SPANISH_DETECTION_PHRASES):
                return "es"
            if any(w in SPANISH_DETECTION_TOKENS for w in words):
                return "es"

    return "en"


def _is_valid_adjacent_word(word, player_words):
    if not word:
        return True
    if word in player_words:
        return True
    if word in CHATTER_WORDS:
        return True
    if word.isdigit():
        return True
    return False


def _find_valid_match_span(comment_words, target_words, player_words):
    """
    Finds if target_words appears as a contiguous sub-slice in comment_words
    such that words immediately before and after (if any) are valid
    (either part of the player's name, or a known chatter word, or a number).
    Also guards against 2-word foreign player names (e.g. 'Felix Kroos', 'Gabriel Jesus').
    """
    L = len(target_words)
    if L == 0 or len(comment_words) < L:
        return False

    for i in range(len(comment_words) - L + 1):
        if comment_words[i : i + L] == target_words:
            prev_w = comment_words[i - 1] if i > 0 else None
            next_w = comment_words[i + L] if (i + L) < len(comment_words) else None

            if _is_valid_adjacent_word(prev_w, player_words) and _is_valid_adjacent_word(
                next_w, player_words
            ):
                # Additional check: If comment has 2 words and neither is a chatter word,
                # both words MUST belong to the player's name.
                if len(comment_words) == 2:
                    w0, w1 = comment_words[0], comment_words[1]
                    if (w0 not in CHATTER_WORDS and not w0.isdigit()) and (
                        w1 not in CHATTER_WORDS and not w1.isdigit()
                    ):
                        if w0 not in player_words or w1 not in player_words:
                            return False
                return True
    return False


_CLUB_AFFIX_TOKENS = frozenset(
    {
        "fc",
        "cf",
        "ac",
        "bc",
        "sc",
        "as",
        "rc",
        "ss",
        "sv",
        "vfl",
        "vfb",
        "rb",
        "tsg",
        "bsc",
        "afc",
        "ogc",
        "r",
        "cd",
        "ud",
        "sd",
        "ca",
        "fk",
        "sk",
        "bk",
        "if",
    }
)
_GENERIC_CLUB_TOKENS = frozenset(
    {
        "united",
        "city",
        "town",
        "rovers",
        "wanderers",
        "athletic",
        "atletico",
        "sporting",
        "real",
        "club",
        "olympique",
        "dynamo",
        "spartak",
        "red",
        "star",
        "west",
        "east",
        "north",
        "south",
        "forest",
        "albion",
        "palace",
        "villa",
        "hotspur",
        "county",
        "saint",
        "san",
        "de",
        "la",
        "el",
        "los",
        "las",
        "le",
        "les",
    }
)
_AMBIGUOUS_SINGLE_WORD_CLUBS = frozenset({"nice"})


def _match_club_comment_to_pool(comment_words, valid_clubs):
    """
    Matches a viewer comment against a list of club names (e.g. Career Flight)
    using strict token boundaries so common words do not trigger false positives.
    """
    sorted_clubs = sorted(valid_clubs, key=lambda x: len(x), reverse=True)
    for club in sorted_clubs:
        norm_club = normalize_text(club)
        parts = norm_club.split()
        if not parts:
            continue
        club_words = set(parts)

        # Single-word clubs that are also common English words (e.g. "Nice")
        # must appear standalone or with an explicit club affix (e.g. "OGC Nice", "Nice FC").
        if len(parts) == 1 and parts[0] in _AMBIGUOUS_SINGLE_WORD_CLUBS:
            if comment_words == parts:
                return club
            for i, w in enumerate(comment_words):
                if w == parts[0]:
                    prev_w = comment_words[i - 1] if i > 0 else None
                    next_w = comment_words[i + 1] if (i + 1) < len(comment_words) else None
                    if prev_w in _CLUB_AFFIX_TOKENS or next_w in _CLUB_AFFIX_TOKENS:
                        return club
            continue

        # 1. Exact full normalized club name with strict token boundaries
        if len(norm_club) >= 3:
            if _find_valid_match_span(comment_words, parts, club_words):
                return club

        # 2. Core club name without standard club affixes (e.g. "Atalanta" for "Atalanta BC",
        #    "Strasbourg" for "R. Strasbourg") when unambiguous and >= 4 chars
        if len(parts) >= 2:
            core_parts = [w for w in parts if w not in _CLUB_AFFIX_TOKENS]
            if core_parts and core_parts != parts:
                core_str = " ".join(core_parts)
                if (
                    len(core_str) >= 4
                    and not (len(core_parts) == 1 and core_parts[0] in _GENERIC_CLUB_TOKENS)
                    and not (len(core_parts) == 1 and core_parts[0] in _AMBIGUOUS_SINGLE_WORD_CLUBS)
                ):
                    if _find_valid_match_span(comment_words, core_parts, club_words):
                        return club

    return None


def match_comment_to_pool(comment_text, valid_players, pool_type=None):
    """
    Checks if comment_text contains a valid player name, nickname, or last name
    (or a valid club name when pool_type == 'career_flight').
    Returns the canonical answer if matched, else None.
    Guards against collisions with different players sharing parts (e.g. 'Felix Kroos', 'Gabriel Jesus').
    """
    if not comment_text or not valid_players:
        return None

    norm_comment = normalize_text(comment_text)
    if not norm_comment:
        return None
    comment_words = norm_comment.split()

    if pool_type == "career_flight":
        return _match_club_comment_to_pool(comment_words, valid_players)

    # 1. Nicknames and typo dictionary check
    for nick, canonical in NICKNAMES.items():
        norm_nick = normalize_text(nick)
        if not norm_nick:
            continue
        nick_words = norm_nick.split()
        if re.search(r"\b" + re.escape(norm_nick) + r"\b", norm_comment):
            norm_canonical = normalize_text(canonical)
            canonical_words = set(norm_canonical.split()) | set(nick_words)
            for p in valid_players:
                norm_p = normalize_text(p)
                p_words = set(norm_p.split()) | canonical_words
                if norm_canonical == norm_p or re.search(
                    r"\b" + re.escape(norm_canonical) + r"\b", norm_p
                ):
                    if _find_valid_match_span(comment_words, nick_words, p_words):
                        return p

    # 2. Direct player matching - sort by descending length to prioritize full names before short surnames
    sorted_players = sorted(valid_players, key=lambda x: len(x), reverse=True)
    for p in sorted_players:
        norm_p = normalize_text(p)
        parts = norm_p.split()
        if not parts:
            continue
        player_words = set(parts)

        # A. Full name match with word boundaries
        if len(parts) >= 2:
            if _find_valid_match_span(comment_words, parts, player_words):
                return p

        # B. Multi-word parts (e.g. 'Di Maria', 'De Jong', 'Van Dijk')
        if len(parts) >= 2:
            compound_last = parts[-2:]
            if len(" ".join(compound_last)) >= 5:
                if _find_valid_match_span(comment_words, compound_last, player_words):
                    return p

        # C. Last name match (min 4 characters to avoid false positives)
        if len(parts) > 1:
            last = parts[-1]
            if len(last) >= 4:
                if _find_valid_match_span(comment_words, [last], player_words):
                    return p

        # D. Single-name superstars (e.g. 'Ronaldo', 'Neymar', 'Casemiro', 'Deco', 'Gabriel')
        elif len(parts) == 1 and len(norm_p) >= 4:
            if _find_valid_match_span(comment_words, [norm_p], player_words):
                return p

    return None


# ── YouTube Engine ────────────────────────────────────────────────────────────


def get_youtube_service():
    """Builds authenticated YouTube Data API client."""
    if not os.path.exists(YT_TOKEN_JSON_FILE) and not os.path.exists(YT_TOKEN_PICKLE_FILE):
        return None

    from google.oauth2.credentials import Credentials
    import googleapiclient.discovery

    creds = None
    if os.path.exists(YT_TOKEN_JSON_FILE):
        try:
            with open(YT_TOKEN_JSON_FILE, "r", encoding="utf-8") as f:
                creds = Credentials.from_authorized_user_info(json.load(f))
        except Exception:
            pass

    if not creds and os.path.exists(YT_TOKEN_PICKLE_FILE):
        try:
            import pickle

            with open(YT_TOKEN_PICKLE_FILE, "rb") as f:
                creds = pickle.load(f)
        except Exception:
            pass

    if not creds:
        return None

    return googleapiclient.discovery.build("youtube", "v3", credentials=creds)


def run_youtube_auto_replies(dry_run=False, limit=20):
    """Scans recent YouTube video comment threads and posts auto-replies."""
    youtube = get_youtube_service()
    if not youtube:
        msg = "YouTube credentials not found or unauthenticated."
        print(f"❌ {msg} Cannot run YouTube auto-replies.")
        return {
            "platform": "youtube",
            "ok": False,
            "error_type": "missing_credentials",
            "error": msg,
            "checked": 0,
            "matched": 0,
            "replied": 0,
        }

    ledger = load_ledger(YT_LEDGER_FILE)
    all_pools = get_all_active_daily_answer_pools()

    try:
        ch_resp = youtube.channels().list(mine=True, part="id,snippet").execute()
        channel_id = ch_resp["items"][0]["id"]
        channel_title = ch_resp["items"][0]["snippet"]["title"]
    except Exception as e:
        print(f"❌ YouTube channel lookup failed: {e}")
        return {
            "platform": "youtube",
            "ok": False,
            "error_type": "channel_lookup_failed",
            "error": str(e),
            "checked": 0,
            "matched": 0,
            "replied": 0,
        }

    print(f"\n📺 Scanning YouTube comments on channel '{channel_title}'...")

    max_threads = max(limit * 3, 0)
    threads = []
    page_token = None
    pages_fetched = 0
    while len(threads) < max_threads and pages_fetched < MAX_YOUTUBE_COMMENT_PAGES:
        remaining = max_threads - len(threads)
        req_kwargs = {
            "allThreadsRelatedToChannelId": channel_id,
            "part": "snippet,replies",
            "maxResults": min(remaining, 100),
            "order": "time",
        }
        if page_token:
            req_kwargs["pageToken"] = page_token
        try:
            ct_resp = youtube.commentThreads().list(**req_kwargs).execute()
        except Exception as e:
            if not threads:
                print(f"❌ Failed to fetch YouTube comment threads: {e}")
                return {
                    "platform": "youtube",
                    "ok": False,
                    "error_type": "initial_fetch_failed",
                    "error": str(e),
                    "checked": 0,
                    "matched": 0,
                    "replied": 0,
                }
            print(f"⚠️ Failed to fetch YouTube comment threads (page {pages_fetched + 1}): {e}")
            break

        threads.extend(ct_resp.get("items", []))
        pages_fetched += 1
        page_token = ct_resp.get("nextPageToken")
        if not page_token:
            break

    threads = threads[:max_threads]

    # Cache video titles and descriptions in batches of 50
    vid_ids = list(
        dict.fromkeys(
            t["snippet"]["videoId"] for t in threads if t.get("snippet", {}).get("videoId")
        )
    )
    vid_metadata = {}
    for i in range(0, len(vid_ids), 50):
        chunk = vid_ids[i : i + 50]
        try:
            v_resp = youtube.videos().list(id=",".join(chunk), part="snippet").execute()
            for v in v_resp.get("items", []):
                v_snippet = v.get("snippet") or {}
                vid_metadata[v["id"]] = (
                    v_snippet.get("title") or "",
                    v_snippet.get("description") or "",
                )
        except Exception as e:
            print(f"⚠️ Failed to fetch YouTube video metadata batch ({len(chunk)} videos): {e}")

    total_checked = 0
    total_matched = 0
    total_replied = 0

    for thread in threads:
        total_checked += 1
        t_id = thread["id"]
        t_snippet = thread.get("snippet", {})
        vid_id = t_snippet.get("videoId")
        v_title, v_desc = vid_metadata.get(vid_id, ("", ""))

        top_comment = t_snippet.get("topLevelComment", {}).get("snippet", {})
        c_id = thread.get("snippet", {}).get("topLevelComment", {}).get("id", t_id)
        author = top_comment.get("authorDisplayName", "Unknown")
        author_ch_id = top_comment.get("authorChannelId", {}).get("value")
        text = top_comment.get("textOriginal") or top_comment.get("textDisplay", "")

        # Ignore comments from our own channel
        if author_ch_id == channel_id or author == channel_title:
            continue

        # Ignore already replied comments
        if c_id in ledger:
            continue

        # Check if we already replied directly in the thread
        already_replied = False
        inline_replies = (
            thread.get("replies", {}).get("comments", []) if "replies" in thread else []
        )
        for rep in inline_replies:
            rep_author_id = rep.get("snippet", {}).get("authorChannelId", {}).get("value")
            if rep_author_id == channel_id:
                already_replied = True
                break

        total_reply_count = t_snippet.get("totalReplyCount", 0)
        if not already_replied and total_reply_count > len(inline_replies):
            page_token = None
            try:
                while True:
                    req_kwargs = {
                        "parentId": c_id,
                        "part": "snippet",
                        "maxResults": 100,
                    }
                    if page_token:
                        req_kwargs["pageToken"] = page_token
                    rep_resp = youtube.comments().list(**req_kwargs).execute()
                    for rep in rep_resp.get("items", []):
                        rep_author_id = (
                            rep.get("snippet", {}).get("authorChannelId", {}).get("value")
                        )
                        if rep_author_id == channel_id:
                            already_replied = True
                            break
                    if already_replied:
                        break
                    page_token = rep_resp.get("nextPageToken")
                    if not page_token:
                        break
            except Exception as e:
                print(f"⚠️ [AUTO-REPLY] Failed to paginate replies for comment {c_id}: {e}")

        if already_replied:
            if not dry_run:
                ledger[c_id] = {"status": "already_replied_manually"}
                save_ledger(YT_LEDGER_FILE, ledger)
            continue

        # Extract answer pool from combined title and description
        caption_text = f"{v_title}\n{v_desc}" if v_desc else v_title
        pool = extract_pool_from_caption(caption_text, all_pools)
        if not pool:
            # Guard against fallback to merging all historical players, preventing false-positive replies
            print(
                f"⚠️ [AUTO-REPLY] Could not resolve answer pool for '{v_title[:45]}'. Skipping reply matching."
            )
            continue

        # Check matched pool type for mode-specific YouTube UTM routing
        matched_pool = next((p for p in all_pools if p.get("players") is pool), None)
        if matched_pool is None:
            matched_pool = next((p for p in all_pools if p.get("players") == pool), None)
        matched_game_id = matched_pool.get("type") if matched_pool else None
        is_played_with = matched_game_id == "played_with"

        matched_player = match_comment_to_pool(text, pool, pool_type=matched_game_id)
        if matched_player:
            total_matched += 1
            reply_lang = detect_comment_language(text, caption_text, matched_player=matched_player)
            reply_msg = build_reply_message(
                matched_player,
                platform="youtube",
                is_played_with=is_played_with,
                game_id=matched_game_id,
                lang=reply_lang,
            )

            print("\n✨ [YOUTUBE MATCH FOUND!]")
            print(f"  • Video:    {v_title[:45]}...")
            print(f"  • User:     @{author}")
            print(f'  • Comment:  "{text}"')
            print(f"  • Answer:   ✅ {matched_player}")
            print(f'  • Reply:    "{reply_msg}"')

            if dry_run:
                print("  [DRY-RUN] Reply skipped.")
            else:
                try:
                    body = {"snippet": {"parentId": c_id, "textOriginal": reply_msg}}
                    rep_res = youtube.comments().insert(part="snippet", body=body).execute()
                    reply_id = rep_res.get("id")
                    print(f"  🚀 YouTube reply posted! (ID: {reply_id})")

                    ledger[c_id] = {
                        "video_id": vid_id,
                        "video_title": v_title,
                        "username": author,
                        "comment_text": text,
                        "matched_player": matched_player,
                        "reply_text": reply_msg,
                        "reply_id": reply_id,
                        "timestamp": datetime.datetime.now().isoformat(),
                    }
                    save_ledger(YT_LEDGER_FILE, ledger)
                    total_replied += 1
                except Exception as e:
                    print(f"  ❌ Failed to post YouTube reply: {e}")

    print("\n📊 --- [YOUTUBE AUTO-REPLY SUMMARY] ---")
    print(f"Comments Inspected: {total_checked}")
    print(f"Correct Answers:    {total_matched}")
    print(f"Replies Sent:       {total_replied} {'(Dry-run mode)' if dry_run else ''}")
    print("---------------------------------------\n")
    return {
        "platform": "youtube",
        "ok": True,
        "error_type": None,
        "error": None,
        "checked": total_checked,
        "matched": total_matched,
        "replied": total_replied,
    }


# ── Instagram Engine ──────────────────────────────────────────────────────────


def _strip_access_token_param(url):
    """Remove any access_token query parameter so auth stays strictly in Bearer headers."""
    if not url or "access_token=" not in url:
        return url
    parts = urllib.parse.urlsplit(url)
    filtered_query = [
        (k, v)
        for k, v in urllib.parse.parse_qsl(parts.query, keep_blank_values=True)
        if k != "access_token"
    ]
    return urllib.parse.urlunsplit(
        (
            parts.scheme,
            parts.netloc,
            parts.path,
            urllib.parse.urlencode(filtered_query),
            parts.fragment,
        )
    )


def resolve_instagram_username(config, access_token, ig_user_id=None):
    """Resolves the connected Instagram username from config or Meta Graph API."""
    for key in ("username", "ig_username", "my_username"):
        val = config.get(key)
        if isinstance(val, str) and val.strip():
            return val.strip().lstrip("@")

    page_id = config.get("page_id")
    if page_id:
        query = urllib.parse.urlencode(
            {"fields": "id,name,instagram_business_account{id,username}"}
        )
        url = (
            f"https://graph.facebook.com/v21.0/{urllib.parse.quote(str(page_id), safe='')}?{query}"
        )
    elif ig_user_id:
        query = urllib.parse.urlencode({"fields": "id,username"})
        url = (
            f"https://graph.facebook.com/v21.0/"
            f"{urllib.parse.quote(str(ig_user_id), safe='')}?{query}"
        )
    else:
        print(
            "⚠️ [AUTO-REPLY] Could not resolve Instagram username (missing page_id and ig_user_id). "
            "Falling back to ig_user_id matching."
        )
        return ""

    try:
        req = urllib.request.Request(
            url,
            headers={"Authorization": f"Bearer {access_token}"},
        )
        with urllib.request.urlopen(req, timeout=10) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        if page_id:
            username = (data.get("instagram_business_account") or {}).get("username")
        else:
            username = data.get("username")
        if isinstance(username, str) and username.strip():
            return username.strip().lstrip("@")
        print(
            "⚠️ [AUTO-REPLY] Meta Graph API did not return an Instagram username. "
            "Falling back to ig_user_id matching."
        )
    except Exception as e:
        print(
            f"⚠️ [AUTO-REPLY] Failed to resolve Instagram username dynamically: {e}. "
            "Falling back to ig_user_id matching."
        )
    return ""


def run_instagram_auto_replies(dry_run=False, limit=15, my_username=None):
    """Scans recent Instagram Reels and posts auto-replies."""
    if not os.path.exists(IG_CONFIG_FILE):
        msg = "private/instagram_config.json not found."
        print(f"❌ {msg} Cannot run Instagram auto-replies.")
        return {
            "platform": "instagram",
            "ok": False,
            "error_type": "missing_credentials",
            "error": msg,
            "checked": 0,
            "matched": 0,
            "replied": 0,
        }

    try:
        with open(IG_CONFIG_FILE, "r", encoding="utf-8") as f:
            config = json.load(f)
    except Exception as e:
        msg = f"Failed to parse private/instagram_config.json: {e}"
        print(f"❌ {msg}")
        return {
            "platform": "instagram",
            "ok": False,
            "error_type": "invalid_credentials",
            "error": msg,
            "checked": 0,
            "matched": 0,
            "replied": 0,
        }

    access_token = config.get("access_token") if isinstance(config, dict) else None
    ig_user_id = config.get("ig_user_id") if isinstance(config, dict) else None
    if not access_token or not ig_user_id:
        msg = "private/instagram_config.json is missing required access_token or ig_user_id."
        print(f"❌ {msg}")
        return {
            "platform": "instagram",
            "ok": False,
            "error_type": "invalid_credentials",
            "error": msg,
            "checked": 0,
            "matched": 0,
            "replied": 0,
        }

    if my_username is None:
        my_username = resolve_instagram_username(config, access_token, ig_user_id)
    elif isinstance(my_username, str):
        my_username = my_username.strip().lstrip("@")
    else:
        my_username = ""

    ledger = load_ledger(IG_LEDGER_FILE)
    all_pools = get_all_active_daily_answer_pools()

    print(f"\n📸 Scanning recent {limit} Instagram Reels for comments...")

    media_query = urllib.parse.urlencode(
        {
            "fields": "id,caption,media_product_type,comments_count,permalink,timestamp",
            "limit": limit,
        }
    )
    media_url = f"https://graph.facebook.com/v21.0/{urllib.parse.quote(str(ig_user_id), safe='')}/media?{media_query}"
    try:
        req = urllib.request.Request(
            media_url,
            headers={"Authorization": f"Bearer {access_token}"},
        )
        with urllib.request.urlopen(req, timeout=10) as resp:
            media_items = json.loads(resp.read().decode("utf-8")).get("data", [])
    except Exception as e:
        err_text = str(e).replace(str(access_token), "[REDACTED]")
        print(f"❌ Failed to fetch Instagram media list: {err_text}")
        return {
            "platform": "instagram",
            "ok": False,
            "error_type": "initial_fetch_failed",
            "error": err_text,
            "checked": 0,
            "matched": 0,
            "replied": 0,
        }

    total_checked = 0
    total_matched = 0
    total_replied = 0

    for m in media_items:
        if m.get("comments_count", 0) <= 0:
            continue

        m_id = m["id"]
        caption = m.get("caption", "")
        comm_query = urllib.parse.urlencode(
            {
                "fields": "id,text,username,timestamp,from,replies{id,username,text,from}",
                "limit": 50,
            }
        )
        comm_url = f"https://graph.facebook.com/v21.0/{urllib.parse.quote(str(m_id), safe='')}/comments?{comm_query}"
        comments = []
        next_url = comm_url
        pages_fetched = 0
        while next_url and pages_fetched < MAX_INSTAGRAM_COMMENT_PAGES:
            try:
                comm_req = urllib.request.Request(
                    _strip_access_token_param(next_url),
                    headers={"Authorization": f"Bearer {access_token}"},
                )
                with urllib.request.urlopen(comm_req, timeout=10) as comm_resp:
                    payload = json.loads(comm_resp.read().decode("utf-8"))
                comments.extend(payload.get("data", []))
                pages_fetched += 1
                next_url = (payload.get("paging") or {}).get("next")
            except Exception as e:
                print(
                    f"⚠️ [AUTO-REPLY] Failed to fetch Instagram comments for media {m_id} "
                    f"(page {pages_fetched + 1}): {e}"
                )
                break

        pool = extract_pool_from_caption(caption, all_pools)
        if not pool:
            # Guard against fallback to merging all historical players, preventing false-positive replies
            print(
                f"⚠️ [AUTO-REPLY] Could not resolve answer pool for post '{(caption or '').splitlines()[0][:45]}'. Skipping reply matching."
            )
            continue

        # Check matched pool type for mode-specific matching and routing
        matched_pool = next((p for p in all_pools if p.get("players") is pool), None)
        if matched_pool is None:
            matched_pool = next((p for p in all_pools if p.get("players") == pool), None)
        matched_game_id = matched_pool.get("type") if matched_pool else None
        is_played_with = matched_game_id == "played_with"

        for c in comments:
            total_checked += 1
            c_id = c.get("id")
            c_user = c.get("username", "")
            c_from_id = (c.get("from") or {}).get("id")
            c_text = c.get("text", "")

            if (my_username and c_user and c_user.lower() == my_username.lower()) or (
                ig_user_id and c_from_id is not None and str(c_from_id) == str(ig_user_id)
            ):
                continue

            if c_id in ledger:
                continue

            # Live API check: verify if we already replied to this comment on Instagram
            replies_data = (c.get("replies") or {}).get("data", [])
            already_replied = any(
                (my_username and (rep.get("username") or "").lower() == my_username.lower())
                or (
                    ig_user_id
                    and (rep.get("from") or {}).get("id") is not None
                    and str((rep.get("from") or {}).get("id")) == str(ig_user_id)
                )
                for rep in replies_data
            )
            if already_replied:
                if not dry_run:
                    ledger[c_id] = {"status": "already_replied_live"}
                    save_ledger(IG_LEDGER_FILE, ledger)
                continue

            matched_player = match_comment_to_pool(c_text, pool, pool_type=matched_game_id)
            if matched_player:
                total_matched += 1
                reply_lang = detect_comment_language(c_text, caption, matched_player=matched_player)
                reply_msg = build_reply_message(
                    matched_player,
                    platform="instagram",
                    is_played_with=is_played_with,
                    game_id=matched_game_id,
                    lang=reply_lang,
                )

                print("\n✨ [INSTAGRAM MATCH FOUND!]")
                print(f"  • Post:     {(caption or '').splitlines()[0][:45]}...")
                print(f"  • User:     @{c_user}")
                print(f'  • Comment:  "{c_text}"')
                print(f"  • Answer:   ✅ {matched_player}")
                print(f'  • Reply:    "{reply_msg}"')

                if dry_run:
                    print("  [DRY-RUN] Reply skipped.")
                else:
                    try:
                        url = f"https://graph.facebook.com/v21.0/{urllib.parse.quote(str(c_id), safe='')}/replies"
                        data = urllib.parse.urlencode(
                            {
                                "message": reply_msg,
                            }
                        ).encode("utf-8")
                        post_req = urllib.request.Request(
                            url,
                            data=data,
                            headers={
                                "Authorization": f"Bearer {access_token}",
                                "Content-Type": "application/x-www-form-urlencoded",
                            },
                            method="POST",
                        )
                        with urllib.request.urlopen(post_req, timeout=10) as post_resp:
                            res = json.loads(post_resp.read().decode("utf-8"))

                        reply_id = res.get("id")
                        print(f"  🚀 Instagram reply posted! (ID: {reply_id})")

                        ledger[c_id] = {
                            "media_id": m_id,
                            "username": c_user,
                            "comment_text": c_text,
                            "matched_player": matched_player,
                            "reply_text": reply_msg,
                            "reply_id": reply_id,
                            "timestamp": datetime.datetime.now().isoformat(),
                        }
                        save_ledger(IG_LEDGER_FILE, ledger)
                        total_replied += 1
                    except urllib.error.HTTPError as e:
                        print(
                            f"  ❌ Failed to post Instagram reply (HTTP {e.code}): {e.read().decode('utf-8')}"
                        )
                    except Exception as e:
                        print(f"  ❌ Error posting Instagram reply: {e}")

    print("\n📊 --- [INSTAGRAM AUTO-REPLY SUMMARY] ---")
    print(f"Comments Inspected: {total_checked}")
    print(f"Correct Answers:    {total_matched}")
    print(f"Replies Sent:       {total_replied} {'(Dry-run mode)' if dry_run else ''}")
    print("-----------------------------------------\n")
    return {
        "platform": "instagram",
        "ok": True,
        "error_type": None,
        "error": None,
        "checked": total_checked,
        "matched": total_matched,
        "replied": total_replied,
    }


# ── TikTok Business API Engine ───────────────────────────────────────────────


def _tiktok_business_request(url, access_token, method="GET", payload=None):
    """Executes an authenticated TikTok Business API request and validates its response code."""
    headers = {"Access-Token": access_token}
    data = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=10) as resp:
        body = json.loads(resp.read().decode("utf-8"))
    if isinstance(body, dict) and body.get("code", 0) != 0:
        raise RuntimeError(
            f"TikTok Business API error (code={body.get('code')}): {body.get('message', 'Unknown error')}"
        )
    return body if isinstance(body, dict) else {}


def _is_own_tiktok_author(
    author_username, author_user_id, my_username, business_id, is_owner=False
):
    if is_owner:
        return True
    if (
        my_username
        and author_username
        and author_username.strip().lstrip("@").lower() == my_username.lower()
    ):
        return True
    if business_id and author_user_id is not None and str(author_user_id) == str(business_id):
        return True
    return False


def run_tiktok_auto_replies(dry_run=False, limit=15, my_username=None, required=True):
    """Scans recent TikTok videos via TikTok Business API and posts auto-replies.

    Requires TikTok Business API credentials (``private/tiktok_business_config.json``)
    with approved ``comment.list`` and ``comment.list.manage`` scopes—separate from the
    Content Posting API v2 token in ``private/tiktok_config.json``.
    """
    if not os.path.exists(TIKTOK_BUSINESS_CONFIG_FILE):
        if not required:
            print(
                "⏭️ [AUTO-REPLY] TikTok Business API credentials not configured "
                "(private/tiktok_business_config.json not found). Skipping TikTok."
            )
            return {
                "platform": "tiktok",
                "ok": True,
                "skipped": True,
                "reason": "missing_credentials",
                "error_type": None,
                "error": None,
                "checked": 0,
                "matched": 0,
                "replied": 0,
            }
        msg = (
            "private/tiktok_business_config.json not found. TikTok comment auto-replies "
            "require TikTok Business API credentials with comment.list and comment.list.manage scopes."
        )
        print(f"❌ {msg}")
        return {
            "platform": "tiktok",
            "ok": False,
            "skipped": False,
            "error_type": "missing_credentials",
            "error": msg,
            "checked": 0,
            "matched": 0,
            "replied": 0,
        }

    try:
        with open(TIKTOK_BUSINESS_CONFIG_FILE, "r", encoding="utf-8") as f:
            config = json.load(f)
    except Exception as e:
        msg = f"Failed to parse private/tiktok_business_config.json: {e}"
        print(f"❌ {msg}")
        return {
            "platform": "tiktok",
            "ok": False,
            "skipped": False,
            "error_type": "invalid_credentials",
            "error": msg,
            "checked": 0,
            "matched": 0,
            "replied": 0,
        }

    access_token = config.get("access_token") if isinstance(config, dict) else None
    business_id = config.get("business_id") if isinstance(config, dict) else None
    if not access_token or not business_id:
        msg = "private/tiktok_business_config.json is missing required access_token or business_id."
        print(f"❌ {msg}")
        return {
            "platform": "tiktok",
            "ok": False,
            "skipped": False,
            "error_type": "invalid_credentials",
            "error": msg,
            "checked": 0,
            "matched": 0,
            "replied": 0,
        }

    if my_username is None:
        resolved = ""
        for key in ("username", "display_name", "my_username"):
            val = config.get(key)
            if isinstance(val, str) and val.strip():
                resolved = val.strip().lstrip("@")
                break
        my_username = resolved
    elif isinstance(my_username, str):
        my_username = my_username.strip().lstrip("@")
    else:
        my_username = ""

    api_base = str(config.get("api_base_url") or TIKTOK_BUSINESS_API_BASE_URL).rstrip("/")

    ledger = load_ledger(TIKTOK_LEDGER_FILE)
    all_pools = get_all_active_daily_answer_pools()

    print(f"\n🎵 Scanning recent {limit} TikTok videos for comments...")

    videos_query = urllib.parse.urlencode(
        {
            "business_id": str(business_id),
            "fields": json.dumps(["item_id", "caption", "comments"]),
            "max_count": limit,
        }
    )
    videos_url = f"{api_base}/business/video/list/?{videos_query}"
    try:
        videos_resp = _tiktok_business_request(videos_url, access_token)
        videos = (videos_resp.get("data") or {}).get("videos", [])
    except Exception as e:
        err_text = str(e).replace(str(access_token), "[REDACTED]")
        print(f"❌ Failed to fetch TikTok video list: {err_text}")
        return {
            "platform": "tiktok",
            "ok": False,
            "skipped": False,
            "error_type": "initial_fetch_failed",
            "error": err_text,
            "checked": 0,
            "matched": 0,
            "replied": 0,
        }

    total_checked = 0
    total_matched = 0
    total_replied = 0

    for video in videos:
        comment_count = video.get("comments")
        if comment_count is not None and comment_count <= 0:
            continue

        video_id = video.get("item_id") or video.get("video_id") or video.get("id")
        if not video_id:
            continue
        caption = video.get("caption") or video.get("title") or ""

        pool = extract_pool_from_caption(caption, all_pools)
        if not pool:
            print(
                f"⚠️ [AUTO-REPLY] Could not resolve answer pool for TikTok post "
                f"'{(caption or '').splitlines()[0][:45] if caption else video_id}'. Skipping reply matching."
            )
            continue

        matched_pool = next((p for p in all_pools if p.get("players") is pool), None)
        if matched_pool is None:
            matched_pool = next((p for p in all_pools if p.get("players") == pool), None)
        matched_game_id = matched_pool.get("type") if matched_pool else None
        is_played_with = matched_game_id == "played_with"

        comments = []
        cursor = None
        pages_fetched = 0
        while pages_fetched < MAX_TIKTOK_COMMENT_PAGES:
            params = {
                "business_id": str(business_id),
                "video_id": str(video_id),
                "status": "ALL",
                "count": 50,
            }
            if cursor is not None:
                params["cursor"] = str(cursor)
            comm_url = f"{api_base}/business/comment/list/?{urllib.parse.urlencode(params)}"
            try:
                payload = _tiktok_business_request(comm_url, access_token)
                data = payload.get("data") or {}
                comments.extend(data.get("comments", []))
                pages_fetched += 1
                if not data.get("has_more") or data.get("cursor") is None:
                    break
                cursor = data.get("cursor")
            except Exception as e:
                err_text = str(e).replace(str(access_token), "[REDACTED]")
                print(
                    f"⚠️ [AUTO-REPLY] Failed to fetch TikTok comments for video {video_id} "
                    f"(page {pages_fetched + 1}): {err_text}"
                )
                break

        for c in comments:
            total_checked += 1
            c_id = c.get("comment_id") or c.get("id")
            if not c_id:
                continue
            c_id = str(c_id)
            c_user = c.get("username") or c.get("display_name") or ""
            c_user_id = c.get("user_id")
            c_text = c.get("text") or ""

            if _is_own_tiktok_author(
                c_user, c_user_id, my_username, business_id, is_owner=bool(c.get("owner"))
            ):
                continue

            if c_id in ledger:
                continue

            # Live API check: verify if we already replied to this comment on TikTok
            reply_list = c.get("reply_list")
            if reply_list is None:
                reply_count = c.get("replies") or c.get("reply_count") or 0
                if reply_count > 0:
                    rep_params = urllib.parse.urlencode(
                        {
                            "business_id": str(business_id),
                            "video_id": str(video_id),
                            "comment_id": c_id,
                            "count": 50,
                        }
                    )
                    rep_url = f"{api_base}/business/comment/reply/list/?{rep_params}"
                    try:
                        rep_payload = _tiktok_business_request(rep_url, access_token)
                        reply_list = (rep_payload.get("data") or {}).get("comments", [])
                    except Exception as e:
                        err_text = str(e).replace(str(access_token), "[REDACTED]")
                        print(
                            f"⚠️ [AUTO-REPLY] Failed to fetch TikTok replies for comment {c_id}: {err_text}"
                        )
                        reply_list = []
                else:
                    reply_list = []

            already_replied = any(
                _is_own_tiktok_author(
                    rep.get("username") or rep.get("display_name") or "",
                    rep.get("user_id"),
                    my_username,
                    business_id,
                    is_owner=bool(rep.get("owner")),
                )
                for rep in (reply_list or [])
            )
            if already_replied:
                if not dry_run:
                    ledger[c_id] = {"status": "already_replied_live"}
                    save_ledger(TIKTOK_LEDGER_FILE, ledger)
                continue

            matched_player = match_comment_to_pool(c_text, pool, pool_type=matched_game_id)
            if matched_player:
                total_matched += 1
                reply_lang = detect_comment_language(c_text, caption, matched_player=matched_player)
                reply_msg = build_reply_message(
                    matched_player,
                    platform="tiktok",
                    is_played_with=is_played_with,
                    game_id=matched_game_id,
                    lang=reply_lang,
                )

                print("\n✨ [TIKTOK MATCH FOUND!]")
                print(
                    f"  • Video:    {(caption or '').splitlines()[0][:45] if caption else video_id}..."
                )
                print(f"  • User:     @{c_user}")
                print(f'  • Comment:  "{c_text}"')
                print(f"  • Answer:   ✅ {matched_player}")
                print(f'  • Reply:    "{reply_msg}"')

                if dry_run:
                    print("  [DRY-RUN] Reply skipped.")
                else:
                    try:
                        post_url = f"{api_base}/business/comment/reply/create/"
                        res = _tiktok_business_request(
                            post_url,
                            access_token,
                            method="POST",
                            payload={
                                "business_id": str(business_id),
                                "video_id": str(video_id),
                                "comment_id": c_id,
                                "text": reply_msg,
                            },
                        )
                        reply_id = (res.get("data") or {}).get("comment_id")
                        print(f"  🚀 TikTok reply posted! (ID: {reply_id})")

                        ledger[c_id] = {
                            "video_id": str(video_id),
                            "username": c_user,
                            "comment_text": c_text,
                            "matched_player": matched_player,
                            "reply_text": reply_msg,
                            "reply_id": reply_id,
                            "timestamp": datetime.datetime.now().isoformat(),
                        }
                        save_ledger(TIKTOK_LEDGER_FILE, ledger)
                        total_replied += 1
                    except urllib.error.HTTPError as e:
                        err_body = (
                            e.read()
                            .decode("utf-8", errors="replace")
                            .replace(str(access_token), "[REDACTED]")
                        )
                        print(f"  ❌ Failed to post TikTok reply (HTTP {e.code}): {err_body}")
                    except Exception as e:
                        err_text = str(e).replace(str(access_token), "[REDACTED]")
                        print(f"  ❌ Error posting TikTok reply: {err_text}")

    print("\n📊 --- [TIKTOK AUTO-REPLY SUMMARY] ---")
    print(f"Comments Inspected: {total_checked}")
    print(f"Correct Answers:    {total_matched}")
    print(f"Replies Sent:       {total_replied} {'(Dry-run mode)' if dry_run else ''}")
    print("--------------------------------------\n")
    return {
        "platform": "tiktok",
        "ok": True,
        "skipped": False,
        "error_type": None,
        "error": None,
        "checked": total_checked,
        "matched": total_matched,
        "replied": total_replied,
    }


# ── Main Entrypoint ───────────────────────────────────────────────────────────


def run_all_replies(dry_run=False, limit=20, platform="all"):
    results = {}
    if platform in ("all", "youtube"):
        results["youtube"] = run_youtube_auto_replies(dry_run=dry_run, limit=limit)
    if platform in ("all", "instagram"):
        results["instagram"] = run_instagram_auto_replies(dry_run=dry_run, limit=limit)
    if platform in ("all", "tiktok"):
        results["tiktok"] = run_tiktok_auto_replies(
            dry_run=dry_run,
            limit=limit,
            required=(platform == "tiktok"),
        )
    return results


def has_fatal_auto_reply_errors(results):
    """Returns True if any requested platform result indicates a fatal credential or API error."""
    if not results:
        return True
    return any(not (isinstance(res, dict) and res.get("ok") is True) for res in results.values())


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="Playmaker Multi-Platform Comment Auto-Reply Engine (YouTube, Instagram & TikTok)"
    )
    parser.add_argument(
        "--dry-run", action="store_true", help="Preview matches and replies without posting"
    )
    parser.add_argument("--youtube", action="store_true", help="Run on YouTube only")
    parser.add_argument("--instagram", action="store_true", help="Run on Instagram only")
    parser.add_argument("--tiktok", action="store_true", help="Run on TikTok Business API only")
    parser.add_argument(
        "--limit", type=int, default=20, help="Number of recent posts/videos to scan (default 20)"
    )
    parser.add_argument(
        "--daemon", action="store_true", help="Run continuously in background daemon loop"
    )
    parser.add_argument(
        "--interval",
        type=int,
        default=300,
        help="Interval in seconds between scans in daemon mode (default 300s / 5m)",
    )
    args = parser.parse_args(argv)

    selected_platforms = [
        name
        for name, enabled in (
            ("youtube", args.youtube),
            ("instagram", args.instagram),
            ("tiktok", args.tiktok),
        )
        if enabled
    ]
    platform = selected_platforms[0] if len(selected_platforms) == 1 else "all"

    if args.daemon:
        print(
            f"🤖 Starting Multi-Platform Auto-Reply Daemon ({platform.upper()}, Polling every {args.interval}s)..."
        )
        while True:
            try:
                results = run_all_replies(dry_run=args.dry_run, limit=args.limit, platform=platform)
                if has_fatal_auto_reply_errors(results):
                    failed = [
                        f"{name} ({(res or {}).get('error_type', 'unknown')})"
                        for name, res in results.items()
                        if not (isinstance(res, dict) and res.get("ok") is True)
                    ]
                    print(f"⚠️ Daemon cycle encountered errors for: {', '.join(failed)}")
            except Exception as e:
                print(f"⚠️ Error during scan cycle: {e}")
            time.sleep(args.interval)
    else:
        results = run_all_replies(dry_run=args.dry_run, limit=args.limit, platform=platform)
        if has_fatal_auto_reply_errors(results):
            failed = [
                f"{name}: {(res or {}).get('error_type', 'unknown')}"
                for name, res in results.items()
                if not (isinstance(res, dict) and res.get("ok") is True)
            ]
            print(f"❌ Auto-reply run failed ({', '.join(failed)}).", file=sys.stderr)
            sys.exit(1)
        return results


if __name__ == "__main__":
    main()
