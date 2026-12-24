"""Shared helpers for Transfermarkt ``davidcariboo/player-scores`` dataset builders.

Provides:
  - Pinned dataset version and path resolution (via ``scripts.kaggle_cache``)
  - Club-name cleaning patterns, canonical aliases, and ``clean_club_name``
  - Guarded ``all_players.json`` nationality fallback loading

Zero third-party dependencies (Python stdlib only).
"""

from __future__ import annotations

import json
import os
import re

from scripts.kaggle_cache import resolve_or_download_kaggle_dataset

_DEFAULT_ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

PINNED_PLAYER_SCORES_VERSION = "679"

# Club name cleaning patterns
CLUB_PREFIX_PATTERN = re.compile(
    r"^(1\.\s*FC|1\.\s*FSV|1\.\s*Fußballclub|1\.\s*Fussballclub|1\.\s*|Fußballclub|Fussballclub|Футбольный\s+клуб|Societ[àa]\s+Sportiva|Associazione\s+Sportiva|A\.G\.S\.?|APS|PFK|RFK|AO|FC|CF|AC|AS|SS|SV|SC|SD|CD|UD|RC|RCD|FK|SK|BK|IF|IFK|OGC|US|USM|GC|AFC|SAD|CA|CE|CS|CP|VfB|VfL|TSG|BSC|FSV|SSV|SpVgg|Club(?!\s+(?:de|du)\b))\s+",
    re.I,
)
CLUB_SUFFIX_PATTERN = re.compile(
    r"\s+(Football Club|Association Football Club|Club de Fútbol|Club de Futbol|Fútbol Club|Futbol Club|Soccer Club|Sports Club|Sport Club|Athletic Club|Club|FC|CF|SC|CSC|S\.p\.A\.?|S\.A\.D\.|R\.C\.D\.|C\.D\.|F\.C\.|C\.F\.|AF|FK|SK|BK|SV|EV|e\.V\.|eV|AC|SD|UD|RC|SAD|Res|Reserves|Youth|Yth|Academy|Junioren|Castilla|II|B|U-?\d+|Sub-?\d+|Sub\s*\d+|Under-?\d+|Under\s*\d+)\.?$",
    re.I,
)
YOUTH_CLUB_NAME_RE = re.compile(
    r"(?:"
    r"\bU\s?(?:1[2-9]|2[0-3])\b"
    r"|\bUnder[- ]?(?:1[2-9]|2[0-3])\b"
    r"|\bSub[- ]?(?:1[2-9]|2[0-3])\b"
    r"|\bPrimavera\b"
    r"|\bReserves?\b"
    r"|\bCastilla\b"
    r"|\bYouth\b"
    r"|\bJuvenil\b"
    r"|\bJong\s+"
    r"|\bNext Gen\b"
    r"|\bEDS\b"
    r"|\bAcademy\b"
    r"|\bBerretti\b"
    r"|\bAllievi\b"
    r"|\bJuniores\b"
    r"|\bInfantil\b"
    r"|\bCadete\b"
    r"|\bPromesas\b"
    r"|\bMestalla\b"
    r"|\bVetusta\b"
    r"|\bFabril\b"
    r"|\bSanse\b"
    r"|\bMirandilla\b"
    r"|\bB[- ]Team\b"
    r"|\bAtlètic\b"
    r"|\bFC\s+Barcelona\s+Atletic\b"
    r"|\bPolvorín\b"
    r"|\b(?:II|III|IV|B|C)\s*(?:\([^)]*\))?\s*$"
    r"|\s2\s*$"
    r"|\bChertanovo\s+2\b"
    r")",
    re.IGNORECASE,
)

CLUB_ALIASES = {
    "FC Bayern München": "Bayern Munich",
    "FC Bayern Munich": "Bayern Munich",
    "Bayern Munich": "Bayern Munich",
    "Borussia Dortmund": "Borussia Dortmund",
    "Bayer 04 Leverkusen": "Bayer Leverkusen",
    "Bayer Leverkusen": "Bayer Leverkusen",
    "RB Leipzig": "RB Leipzig",
    "RasenBallsport Leipzig": "RB Leipzig",
    "Paris Saint-Germain": "Paris Saint-Germain",
    "Paris Saint-Germain FC": "Paris Saint-Germain",
    "Real Madrid CF": "Real Madrid",
    "Real Madrid": "Real Madrid",
    "FC Barcelona": "Barcelona",
    "Barcelona": "Barcelona",
    "Atlético de Madrid": "Atlético Madrid",
    "Atlético Madrid": "Atlético Madrid",
    "Club Atlético de Madrid": "Atlético Madrid",
    "Manchester United FC": "Manchester United",
    "Manchester United": "Manchester United",
    "Manchester City FC": "Manchester City",
    "Manchester City": "Manchester City",
    "Liverpool FC": "Liverpool",
    "Liverpool": "Liverpool",
    "Chelsea FC": "Chelsea",
    "Chelsea": "Chelsea",
    "Arsenal FC": "Arsenal",
    "Arsenal": "Arsenal",
    "Tottenham Hotspur": "Tottenham",
    "Tottenham Hotspur FC": "Tottenham",
    "Juventus FC": "Juventus",
    "Juventus": "Juventus",
    "FC Internazionale Milano": "Inter Milan",
    "Inter Milan": "Inter Milan",
    "AC Milan": "AC Milan",
    "SSC Napoli": "Napoli",
    "Napoli": "Napoli",
    "AS Roma": "AS Roma",
    "Associazione Sportiva Roma": "Roma",
    "SS Lazio": "Lazio",
    "Società Sportiva Lazio S.p.A.": "Lazio",
    "Società Sportiva Lazio S.p.A": "Lazio",
    'Футбольный клуб "Локомотив" Москва': "Lokomotiv Moscow",
    "Lokomotiv Moscow": "Lokomotiv Moscow",
    "FC Lokomotiv Moscow": "Lokomotiv Moscow",
    "Fußballclub Red Bull Salzburg": "Red Bull Salzburg",
    "Fussballclub Red Bull Salzburg": "Red Bull Salzburg",
    "Red Bull Salzburg": "Red Bull Salzburg",
    "RB Salzburg": "Red Bull Salzburg",
    "1. Fußballclub Heidenheim 1846": "Heidenheim",
    "Fußballclub Heidenheim 1846": "Heidenheim",
    "Olympiakos Syndesmos Filathlon Peiraios": "Olympiacos",
    "AO Zenit Sankt-Peterburg": "Zenit Saint Petersburg",
    "AO FK Zenit Sankt-Peterburg": "Zenit Saint Petersburg",
    "Zenit S-Pb": "Zenit Saint Petersburg",
    "A.G.S Asteras Tripolis": "Asteras Tripolis",
    "APS Atromitos Athinon": "Atromitos",
    "PFK CSKA Moskva": "CSKA Moscow",
    "RFK Akhmat Grozny": "Akhmat Grozny",
}


def clean_club_name(raw_name: str) -> str:
    """Normalize a raw Transfermarkt club name into a clean display name."""
    if not raw_name or not isinstance(raw_name, str):
        return ""
    name = raw_name.strip()
    if name in CLUB_ALIASES:
        return CLUB_ALIASES[name]
    # Strip prefixes and suffixes
    cleaned = CLUB_PREFIX_PATTERN.sub("", name)
    cleaned = CLUB_SUFFIX_PATTERN.sub("", cleaned).strip()
    if cleaned in CLUB_ALIASES:
        return CLUB_ALIASES[cleaned]
    return cleaned if len(cleaned) >= 3 else name


def resolve_player_scores_dataset_path(dataset_path: str | None = None) -> str:
    """Resolve explicit dataset path or download pinned davidcariboo/player-scores snapshot."""
    return resolve_or_download_kaggle_dataset(
        "davidcariboo/player-scores",
        dataset_path=dataset_path,
        pinned_version=PINNED_PLAYER_SCORES_VERSION,
    )


def load_all_players_nationality_maps(
    all_players_path: str | None = None,
) -> tuple[dict[str, str], dict[str, str]]:
    """Load nationality fallback maps keyed by player_id (str) and exact Name from all_players.json."""
    if all_players_path is None:
        all_players_path = os.path.join(_DEFAULT_ROOT_DIR, "all_players.json")
    nat_by_id: dict[str, str] = {}
    nat_by_name: dict[str, str] = {}
    if os.path.exists(all_players_path):
        try:
            with open(all_players_path, encoding="utf-8") as ap_file:
                data = json.load(ap_file)
            if isinstance(data, list):
                for ap_row in data:
                    if not isinstance(ap_row, dict):
                        continue
                    ap_nat = str(ap_row.get("Nationality", "") or "").strip()
                    if not ap_nat:
                        continue
                    ap_pid = ap_row.get("player_id")
                    if ap_pid is not None:
                        pid_key = str(ap_pid).strip()
                        if pid_key:
                            nat_by_id[pid_key] = ap_nat
                    ap_name = str(ap_row.get("Name", "") or "").strip()
                    if ap_name and ap_name not in nat_by_name:
                        nat_by_name[ap_name] = ap_nat
        except (OSError, json.JSONDecodeError):
            pass
    return nat_by_id, nat_by_name
