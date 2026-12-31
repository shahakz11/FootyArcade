"""Shared utility helpers for Playmaker's daily social uploader scripts."""

import datetime
import json
import os
import re
from zoneinfo import ZoneInfo

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PLAYMAKER_TZ = ZoneInfo("UTC")

GAME_DEDUP_PATTERNS = {
    "top_transfers": (
        "record transfers",
        "top transfers",
        "fichaje #1",
        "fichajes récord",
        "fichajes record",
        "top transferências",
        "contratação #1",
        "contratações recordes",
    ),
    "transfer_destination": (
        "career path backwards",
        "transfer destination",
        "carrera de",
        "carrera del jugador misterioso",
        "destino da transferência",
        "carreira do jogador misterioso",
    ),
    "career_flight": (
        "career flight",
        "flight path",
        "career journey",
        "flight map",
        "where did he play",
        "ruta de vuelos",
        "mapa de vuelos",
        "¿dónde jugó?",
        "rota de voos",
        "mapa de voos",
        "onde ele jogou?",
    ),
    "player_chain": (
        "player chain",
        "teammate chain",
        "cadena de compañeros",
        "cadena de jugadores",
        "cadeia de jogadores",
        "cadeia de companheiros",
    ),
    "club_connect": (
        "club connect",
        "which team all of these players transferred to",
        "a qué equipo ficharon",
        "conexão de clubes",
        "para qual time todos esses jogadores foram",
    ),
    "top_scorers": (
        "scored the most goals",
        "top scorers",
        "marcó más goles",
        "marcou mais gols",
        "artilheiros",
    ),
    "passport_fc": (
        "passport fc",
        "club passport",
        "pasaporte fc",
        "pasaporte de clubes",
        "passaporte fc",
        "passaporte de clubes",
    ),
    "h2h_carousel": (
        "prime vs prime",
        "who had the better career",
        "career numbers",
        "head to head",
        "quem teve a melhor carreira",
    ),
    "played_with": (
        "who am i?",
        "i played with",
        "guess this footballer from 5 teammates",
        "#playedwith",
        "¿quién soy?",
        "jugué con",
        "jugó con",
        "#jugocon",
        "quem sou eu?",
        "joguei com",
        "jogou com",
        "#jogoucom",
    ),
    "this_and_that": (
        "this & that",
        "this and that",
        "who match both",
        "#thisandthat",
        "esto y aquello",
        "jugó en ambos",
        "#estoyaquello",
        "isso e aquilo",
        "jogou nos dois",
        "#issoeaquilo",
    ),
    "linem_up": (
        "line'm up",
        "lin'em up",
        "linem up",
        "who was better in their prime",
        "#linemup",
        "¿quién fue mejor en su prime",
        "quem foi melhor no auge",
        "#escalacao",
    ),
}

_UNSET = object()


def get_operational_date(date_override=None):
    """
    Returns the operational date in UTC, aligned with Playmaker's 00:02 UTC daily puzzle deploy
    rollover and `fetch_daily.py` / `schedule_resolver.py`.
    """
    if date_override:
        if isinstance(date_override, datetime.datetime):
            return date_override.date()
        if isinstance(date_override, datetime.date):
            return date_override
        return datetime.date.fromisoformat(str(date_override))
    try:
        return datetime.datetime.now(PLAYMAKER_TZ).date()
    except Exception:
        return datetime.datetime.now(datetime.UTC).date()


def to_playmaker_date_str(iso_timestamp):
    """Converts an ISO 8601 timestamp string into a UTC YYYY-MM-DD date string."""
    if not iso_timestamp:
        return ""
    raw = str(iso_timestamp).strip()
    try:
        dt = datetime.datetime.fromisoformat(raw)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=datetime.UTC)
        return dt.astimezone(PLAYMAKER_TZ).strftime("%Y-%m-%d")
    except Exception:
        return raw[:10]


def load_matchday_context_for_date(date_str=None, base_dir=None):
    """Loads matchday context for the given date (default operational today) from the schedule ledger."""
    if not date_str:
        date_str = get_operational_date().strftime("%Y-%m-%d")
    root_dir = BASE_DIR if base_dir is None else base_dir
    ledger_path = os.path.join(root_dir, "data", "puzzle_schedule_ledger.json")
    if os.path.exists(ledger_path):
        try:
            with open(ledger_path, encoding="utf-8") as f:
                ledger = json.load(f)
                return ledger.get(date_str, {}).get("matchday_context")
        except Exception:
            pass
    return None


def normalize_lang(lang="en"):
    """Normalizes a language code to 'en', 'es', or 'pt' (defaulting to 'en')."""
    raw = str(lang or "").strip().replace("_", "-").lower()
    if raw == "es" or raw.startswith("es-"):
        return "es"
    if raw == "pt" or raw.startswith("pt-"):
        return "pt"
    return "en"


def build_ledger_key(date_str, game_id, lang="en"):
    """Builds a language-scoped deduplication ledger key for a date and game_id."""
    norm_lang = normalize_lang(lang)
    if norm_lang == "en":
        return f"{date_str}_{game_id}"
    return f"{date_str}_{game_id}_{norm_lang}"


def record_posted_ledger_entry(
    load_ledger_fn,
    save_ledger_fn,
    game_id,
    date_str,
    extra_fields,
    lang="en",
):
    """Records a posted entry in a social ledger using caller-provided load/save callbacks."""
    norm_lang = normalize_lang(lang)
    ledger = load_ledger_fn()
    key = build_ledger_key(date_str, game_id, norm_lang)
    entry = {
        "game_id": game_id,
        "date": date_str,
        "lang": norm_lang,
        "posted_at": datetime.datetime.now(datetime.UTC).isoformat(),
    }
    if extra_fields:
        entry.update(extra_fields)
    ledger[key] = entry
    save_ledger_fn(ledger)
    return entry


def load_json_file(path, default=_UNSET):
    """Loads a JSON file, returning a fallback default when missing or unreadable."""
    if os.path.exists(path):
        try:
            with open(path, encoding="utf-8") as f:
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
    with open(config_path, encoding="utf-8") as f:
        return json.load(f)


def log_uploader_message(msg, log_file, log_dir=None):
    """Logs a timestamped message to stdout and appends it to log_file."""
    timestamp = datetime.datetime.now(datetime.UTC).strftime("%Y-%m-%d %H:%M:%S")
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


_TRAILING_DANGLING_RE = re.compile(r"[\s&:\-(\[—–,;/|+¿¡]+$")


def _truncate_at_word_boundary(text, max_base):
    """Truncates text to <= max_base chars without cutting mid-word or leaving dangling connectors."""
    clean = (text or "").strip()
    if max_base <= 0:
        return ""
    if len(clean) <= max_base:
        return clean

    candidate = clean[:max_base]
    if not clean[max_base].isspace():
        ws_matches = list(re.finditer(r"\s+", candidate))
        if ws_matches:
            candidate = candidate[: ws_matches[-1].start()]

    candidate = _TRAILING_DANGLING_RE.sub("", candidate).rstrip()
    if not candidate:
        candidate = (
            _TRAILING_DANGLING_RE.sub("", clean[:max_base]).rstrip() or clean[:max_base].rstrip()
        )
    return candidate


def fit_youtube_title(title, max_len=100):
    """Enforces YouTube's max title length at word boundaries while preserving the #Shorts suffix."""
    clean_title = (title or "").strip()
    if not clean_title:
        return ""
    shorts_suffix = " #Shorts"
    if "#shorts" not in clean_title.lower():
        if len(clean_title) + len(shorts_suffix) <= max_len:
            return f"{clean_title}{shorts_suffix}"
        max_base = max(0, max_len - len(f"...{shorts_suffix}"))
        truncated = _truncate_at_word_boundary(clean_title, max_base)
        return f"{truncated}...{shorts_suffix}" if truncated else shorts_suffix.strip()
    if len(clean_title) <= max_len:
        return clean_title
    base_title = re.sub(r"(?i)\s*#shorts\b", "", clean_title).strip()
    if len(base_title) + len(shorts_suffix) <= max_len:
        return f"{base_title}{shorts_suffix}"
    max_base = max(0, max_len - len(f"...{shorts_suffix}"))
    truncated = _truncate_at_word_boundary(base_title, max_base)
    return f"{truncated}...{shorts_suffix}" if truncated else shorts_suffix.strip()


def merge_unique_tags(extra_tags, base_tags):
    """Merges tag lists with case-insensitive deduplication, preserving order."""
    merged = []
    seen = set()
    for tag in list(extra_tags or []) + list(base_tags or []):
        clean = str(tag or "").lstrip("#").strip()
        if not clean:
            continue
        key = clean.lower()
        if key not in seen:
            seen.add(key)
            merged.append(clean)
    return merged


def append_unique_hashtags(text, hashtags):
    """Appends hashtags not already present in text (case-insensitive deduplication)."""
    if not text or not hashtags:
        return text
    existing_lower = {m.lower() for m in re.findall(r"#\w+", text)}
    to_add = []
    seen_new = set()
    for raw_tag in hashtags:
        clean = str(raw_tag or "").strip()
        if not clean:
            continue
        normalized = clean if clean.startswith("#") else f"#{clean}"
        key = normalized.lower()
        if key not in existing_lower and key not in seen_new:
            seen_new.add(key)
            to_add.append(normalized)
    if not to_add:
        return text
    trimmed = text.rstrip()
    last_line = trimmed.splitlines()[-1].strip() if trimmed else ""
    sep = " " if last_line.startswith("#") else "\n\n"
    return f"{trimmed}{sep}{' '.join(to_add)}"


def resolve_matchday_hook(matchday_context, lang="en"):
    """Returns the localized matchday hook badge, falling back cleanly when missing or blank."""
    norm_lang = normalize_lang(lang)
    if norm_lang == "es":
        default_hook = "⚔️ ¡ESPECIAL DE JORNADA!"
    elif norm_lang == "pt":
        default_hook = "⚔️ ESPECIAL DE RODADA!"
    else:
        default_hook = "⚔️ MATCHDAY SPECIAL!"
    if not isinstance(matchday_context, dict):
        return default_hook
    if norm_lang == "es":
        raw_hook = matchday_context.get("hook_es")
    elif norm_lang == "pt":
        raw_hook = matchday_context.get("hook_pt")
    else:
        raw_hook = matchday_context.get("hook")
    hook = str(raw_hook or "").strip()
    return hook or default_hook


def resolve_compact_matchday_badge(lang="en"):
    """Returns the compact localized matchday badge used when the full hook overflows YouTube's title limit."""
    norm_lang = normalize_lang(lang)
    if norm_lang == "es":
        return "⚔️ JORNADA:"
    if norm_lang == "pt":
        return "⚔️ RODADA:"
    return "⚔️ MATCHDAY:"


def build_matchday_youtube_title(
    base_title, matchday_context=None, lang="en", max_len=100, hook=None
):
    """
    Applies tiered matchday title budgeting within YouTube's max_len limit:
    1. Full localized matchday hook when `f"{hook} {base}"` fits with `#Shorts` and zero truncation.
    2. Compact localized badge (`⚔️ MATCHDAY:` / `⚔️ JORNADA:` / `⚔️ RODADA:`) when full overflows.
    3. Omit the matchday prefix when even the compact badge would truncate `base_title`.
    """
    clean_base = (base_title or "").strip()
    if not clean_base:
        return ""

    norm_lang = normalize_lang(lang)
    resolved_hook = (
        str(hook).strip()
        if hook is not None
        else resolve_matchday_hook(matchday_context, lang=norm_lang)
    )
    compact_badge = resolve_compact_matchday_badge(lang=norm_lang)

    lower_base = clean_base.lower()
    if (resolved_hook and lower_base.startswith(resolved_hook.lower())) or (
        compact_badge and lower_base.startswith(compact_badge.lower())
    ):
        return fit_youtube_title(clean_base, max_len=max_len)

    shorts_suffix = " #Shorts"
    base_with_shorts = clean_base if "#shorts" in lower_base else f"{clean_base}{shorts_suffix}"

    if resolved_hook:
        full_candidate = f"{resolved_hook} {base_with_shorts}"
        if len(full_candidate) <= max_len:
            return full_candidate

    if compact_badge:
        compact_candidate = f"{compact_badge} {base_with_shorts}"
        if len(compact_candidate) <= max_len:
            return compact_candidate

    return fit_youtube_title(clean_base, max_len=max_len)


def apply_matchday_metadata(
    yt_title=None,
    yt_desc=None,
    yt_tags=None,
    ig_caption=None,
    tt_caption=None,
    matchday_context=None,
    is_matched=False,
    lang="en",
):
    """Decorates custom social metadata with matchday hooks, descriptions, and deduplicated tags."""
    result = {
        "yt_title": yt_title,
        "yt_desc": yt_desc,
        "yt_tags": list(yt_tags) if yt_tags is not None else None,
        "ig_caption": ig_caption,
        "tt_caption": tt_caption,
    }
    if not is_matched or not matchday_context or not isinstance(matchday_context, dict):
        return result

    norm_lang = normalize_lang(lang)
    hook = resolve_matchday_hook(matchday_context, lang=norm_lang)
    clash_name = (matchday_context.get("clash_name") or "").strip()
    comp = (matchday_context.get("competition") or "").strip()
    raw_hashtags = [t for t in (matchday_context.get("hashtags") or []) if str(t or "").strip()]

    extra_tags = [str(t).lstrip("#").strip() for t in raw_hashtags]
    for club in (matchday_context.get("home_club"), matchday_context.get("away_club")):
        if club and str(club).strip():
            extra_tags.append(str(club).strip())

    if yt_title:
        result["yt_title"] = build_matchday_youtube_title(
            yt_title,
            matchday_context=matchday_context,
            lang=norm_lang,
            max_len=100,
            hook=hook,
        )

    if yt_desc is not None:
        desc_str = yt_desc
        if clash_name:
            comp_part = f" ({comp})" if comp else ""
            if norm_lang == "es":
                banner = f"⚔️ Especial de Jornada: {clash_name}{comp_part}"
            elif norm_lang == "pt":
                banner = f"⚔️ Especial de Rodada: {clash_name}{comp_part}"
            else:
                banner = f"⚔️ Today's Matchday Special: {clash_name}{comp_part}"
        else:
            banner = hook
        if banner and banner.lower() not in desc_str.lower():
            desc_str = f"{banner}\n\n{desc_str}" if desc_str else banner
        result["yt_desc"] = append_unique_hashtags(desc_str, raw_hashtags)

    if yt_tags is not None:
        result["yt_tags"] = merge_unique_tags(extra_tags, yt_tags)

    if ig_caption is not None:
        ig_str = ig_caption
        if hook and not ig_str.lstrip().lower().startswith(hook.lower()):
            ig_str = f"{hook}\n{ig_str}" if ig_str else hook
        result["ig_caption"] = append_unique_hashtags(ig_str, raw_hashtags)

    if tt_caption is not None:
        tt_str = tt_caption
        if hook and not tt_str.lstrip().lower().startswith(hook.lower()):
            tt_str = f"{hook}\n{tt_str}" if tt_str else hook
        result["tt_caption"] = append_unique_hashtags(tt_str, raw_hashtags)

    return result
