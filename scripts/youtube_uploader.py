#!/usr/bin/env python3
import os
import re
import sys
import time
import glob
import json
import pickle
import argparse
import datetime
import google_auth_oauthlib.flow
import googleapiclient.discovery
import googleapiclient.errors
from googleapiclient.http import MediaFileUpload
from google.auth.transport.requests import Request

try:
    from scripts.alias_utils import normalize_text
    from scripts.social_uploader_utils import (
        GAME_DEDUP_PATTERNS,
        PLAYMAKER_TZ,
        build_matchday_youtube_title,
        fit_youtube_title,
        load_matchday_context_for_date,
        normalize_lang as _normalize_lang,
        to_playmaker_date_str as _to_playmaker_date_str,
    )
except ImportError:
    from alias_utils import normalize_text
    from social_uploader_utils import (
        GAME_DEDUP_PATTERNS,
        PLAYMAKER_TZ,
        build_matchday_youtube_title,
        fit_youtube_title,
        load_matchday_context_for_date,
        normalize_lang as _normalize_lang,
        to_playmaker_date_str as _to_playmaker_date_str,
    )

try:
    from scripts.social_config import build_utm_url
except ImportError:
    from social_config import build_utm_url

# Scopes required for uploading YouTube videos, managing metadata, and reading analytics
SCOPES = [
    "https://www.googleapis.com/auth/youtube.upload",
    "https://www.googleapis.com/auth/youtube.force-ssl",
    "https://www.googleapis.com/auth/yt-analytics.readonly",
    "https://www.googleapis.com/auth/youtube.readonly",
]

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PRIVATE_DIR = os.path.join(BASE_DIR, "private")
TOKEN_FILE = os.path.join(PRIVATE_DIR, "youtube_token.pickle")
TOKEN_JSON_FILE = os.path.join(PRIVATE_DIR, "youtube_token.json")


def find_client_secrets():
    """Finds client_secrets.json in Football or Manualz directory."""
    env_secret = os.getenv("YOUTUBE_CLIENT_SECRETS")
    if env_secret and os.path.exists(env_secret):
        return env_secret

    # Check Football/private or root
    candidates = glob.glob(os.path.join(PRIVATE_DIR, "client_secret*.json")) + glob.glob(
        os.path.join(BASE_DIR, "client_secret*.json")
    )
    if candidates:
        return candidates[0]
    return None


def get_authenticated_service():
    """Authenticates with YouTube API and returns a service object."""
    os.makedirs(PRIVATE_DIR, exist_ok=True)
    credentials = None

    if os.path.exists(TOKEN_JSON_FILE):
        try:
            with open(TOKEN_JSON_FILE, encoding="utf-8") as f:
                from google.oauth2.credentials import Credentials

                credentials = Credentials.from_authorized_user_info(json.load(f))
        except Exception as e:
            print(f"⚠️ Could not load youtube_token.json ({e}). Falling back to pickle...")

    if not credentials and os.path.exists(TOKEN_FILE):
        try:
            with open(TOKEN_FILE, "rb") as token:
                credentials = pickle.load(token)
        except Exception as e:
            print(f"⚠️ Could not load token pickle ({e}). Re-authenticating...")

    if not credentials or not credentials.valid:
        refreshed = False
        if credentials and credentials.expired and credentials.refresh_token:
            try:
                credentials.refresh(Request())
                refreshed = True
            except Exception as e:
                print(f"⚠️ Token refresh failed ({e}). Re-authenticating...")
                credentials = None

        if not refreshed:
            if os.environ.get("CI") == "true" or not sys.stdin.isatty():
                raise RuntimeError(
                    "❌ YouTube OAuth credentials expired or invalid in non-interactive / CI environment. "
                    "Please re-authenticate locally and update the GitHub YOUTUBE_TOKEN_JSON repository secret."
                )

            client_secrets = find_client_secrets()
            if not client_secrets:
                raise FileNotFoundError(
                    "❌ No client_secrets*.json found!\n"
                    "Please place your Google Cloud OAuth client secret in `private/client_secret.json`."
                )

            print(f"🔑 Using OAuth Client Secret: {client_secrets}")
            flow = google_auth_oauthlib.flow.InstalledAppFlow.from_client_secrets_file(
                client_secrets, SCOPES
            )
            credentials = flow.run_local_server(port=0)

        with open(TOKEN_FILE, "wb") as token:
            pickle.dump(credentials, token)
        try:
            with open(TOKEN_JSON_FILE, "w", encoding="utf-8") as f:
                f.write(credentials.to_json())
        except Exception:
            pass
        print(f"✅ Credentials saved to {TOKEN_FILE}")

        try:
            from scripts.sync_secrets_to_github import sync_secrets

            sync_secrets()
        except Exception:
            pass

    return googleapiclient.discovery.build("youtube", "v3", credentials=credentials)


CLUB_ALIASES = {
    "manchester united": ["man utd", "manchester utd", "man united", "united"],
    "manchester city": ["man city", "mancity", "city"],
    "barcelona": ["fc barcelona", "barca", "barça"],
    "real madrid": ["real", "real madrid cf", "los blancos"],
    "tottenham hotspur": ["tottenham", "spurs"],
    "bayern munich": ["bayern", "fc bayern", "bayern münchen", "bayern munchen"],
    "paris saint-germain": ["psg", "paris sg", "paris saint germain"],
    "inter": ["inter milan", "internazionale", "fc inter", "fc internazionale"],
    "ac milan": ["milan", "acmilan"],
    "atletico madrid": ["atleti", "atlético madrid", "atletico"],
    "borussia dortmund": ["dortmund", "bvb"],
    "arsenal": ["the gunners"],
    "chelsea": ["the blues"],
    "liverpool": ["the reds"],
    "juventus": ["juve"],
    "roma": ["as roma"],
    "lazio": ["ss lazio"],
    "newcastle united": ["newcastle"],
    "aston villa": ["villa"],
    "west ham united": ["west ham"],
    "wolverhampton wanderers": ["wolves"],
}


def _normalize_name(name):
    """Normalizes club or team names for fuzzy alias comparison."""
    return normalize_text(
        name,
        strip_invisible=False,
        latin_map=None,
        unicode_form="NFKD",
        ascii_only=True,
        lowercase=True,
        punctuation_mode="non_alnum",
        collapse_whitespace=True,
    )


def _club_names_match(name1, name2):
    """Returns True if two club names match directly or through known aliases."""
    norm1 = _normalize_name(name1)
    norm2 = _normalize_name(name2)
    if not norm1 or not norm2:
        return False
    if norm1 == norm2:
        return True

    # Check known aliases
    for canon, aliases in CLUB_ALIASES.items():
        norm_canon = _normalize_name(canon)
        norm_aliases = [_normalize_name(a) for a in aliases]
        all_variants = {norm_canon} | set(norm_aliases)
        if norm1 in all_variants and norm2 in all_variants:
            return True

    # Word boundary containment for extended names (e.g. "barcelona" vs "fc barcelona")
    if (len(norm1) >= 4 and norm1 in norm2) or (len(norm2) >= 4 and norm2 in norm1):
        return True

    return False


def _normalize_date_str(value):
    """Normalizes a date, datetime, or ISO string into a YYYY-MM-DD string."""
    if value is None:
        return ""
    if isinstance(value, datetime.datetime):
        return value.date().isoformat()
    if isinstance(value, datetime.date):
        return value.isoformat()
    return str(value).strip()[:10]


def _is_explicit_day_scheduled_for_context(game_id, explicit_day, context_date):
    """Returns True only when explicit_day matches the scheduled matchday puzzle for (game_id, context_date)."""
    if explicit_day is None or not context_date:
        return False
    try:
        day_int = int(explicit_day)
    except (TypeError, ValueError):
        return False
    ctx_date_str = _normalize_date_str(context_date)
    if not ctx_date_str:
        return False
    try:
        from scripts.schedule_resolver import resolve_game_puzzle_ids
    except ImportError:
        try:
            from schedule_resolver import resolve_game_puzzle_ids
        except ImportError:
            return False
    try:
        chrono_pnum, content_id = resolve_game_puzzle_ids(game_id, target_date=ctx_date_str)
    except Exception:
        return False
    return day_int in {p for p in (chrono_pnum, content_id) if p is not None}


def is_puzzle_context_matched(
    game_id,
    target_name="",
    matchday_context=None,
    puzzle_date=None,
    context_date=None,
    explicit_day=None,
):
    """
    Determines whether a specific puzzle/game matches the active matchday context.
    Prevents attaching irrelevant matchday clash hooks or rival hashtags to unrelated puzzles,
    N-2 delayed puzzles, or unverified --day overrides.
    """
    if not matchday_context or not isinstance(matchday_context, dict):
        return False

    if puzzle_date is not None and context_date is not None:
        if _normalize_date_str(puzzle_date) != _normalize_date_str(context_date):
            return False

    # 1. Ledger-backed authority: when context_matched_games is present as a list,
    #    treat it as the authoritative gate (still enforcing explicit_day verification).
    explicit_games = matchday_context.get("context_matched_games")
    if isinstance(explicit_games, list):
        if game_id not in explicit_games:
            return False
        if explicit_day is not None and not _is_explicit_day_scheduled_for_context(
            game_id, explicit_day, context_date
        ):
            return False
        return True

    # 2. Legacy pre-ledger fallback heuristics (when context_matched_games is absent or not a list)
    target = (target_name or "").strip()

    home = matchday_context.get("home_club", "")
    away = matchday_context.get("away_club", "")
    featured = matchday_context.get("featured_club", "")
    comp = matchday_context.get("competition", "")

    # Top Transfers & Club Connect: Target club/nation must match one of the clash teams
    if game_id in ["top_transfers", "club_connect"]:
        if not target:
            return False
        clash_teams = [c for c in [featured, home, away] if c]
        for team in clash_teams:
            if _club_names_match(target, team):
                return True
        return False

    # Top Scorers: Target matches either matchday competition OR one of the clash clubs
    if game_id == "top_scorers":
        if not target:
            return False
        clash_teams = [c for c in [featured, home, away] if c]
        # Strip trailing season/era suffixes like " (2012-2026)" or " 2012/13-2025/26" for club matching
        club_target = re.sub(
            r"\s*(?:\([^)]*\)|\b\d{4}(?:[/–-]\d{2,4})?(?:\s*[–-]\s*\d{4}(?:/\d{2,4})?)?)\s*$",
            "",
            target,
        ).strip()
        for team in clash_teams:
            if _club_names_match(target, team) or (
                club_target and _club_names_match(club_target, team)
            ):
                return True
        if not comp:
            return False
        norm_target = _normalize_name(target)
        norm_comp = _normalize_name(comp)
        if norm_comp in norm_target:
            return True
        # Handle Champions League abbreviations (UCL) / Europa League
        if "champions league" in norm_comp and (
            "champions league" in norm_target or "ucl" in norm_target
        ):
            return True
        if "europa league" in norm_comp and (
            "europa league" in norm_target or "uel" in norm_target
        ):
            return True
        if "premier league" in norm_comp and (
            "premier league" in norm_target or "epl" in norm_target
        ):
            return True
        return False

    return False


def _detect_youtube_video_lang(title="", description=""):
    combined = f"{title or ''}\n{description or ''}".lower()
    pt_markers = (
        "/pt/",
        "utm_content=pt",
        "playmaker.best/pt",
        "adivinhe ",
        "quem sou eu?",
        "consegue adivinhar",
        "trivia diária de futebol",
        "futebol brasileiro",
        "#futebol",
        "#brasileirao",
    )
    if any(marker in combined for marker in pt_markers):
        return "pt"
    es_markers = (
        "/es/",
        "utm_content=es",
        "¿quién",
        "¿quien",
        "¿puedes",
        "¿adivinas",
        "¿a qué",
        "¿dónde jugó",
        "adivina ",
        "trivia diaria de fútbol",
        "#quizdefutbol",
        "#triviafutbol",
        "#futbol",
    )
    if any(marker in combined for marker in es_markers):
        return "es"
    return "en"


def build_default_metadata(
    game_id="top_transfers",
    target_name="",
    matchday_context=None,
    date_str=None,
    lang="en",
    puzzle_date=None,
    context_date=None,
    explicit_day=None,
):
    """Generates high-converting title, description, and tags for Shorts, gating matchday context on relevance."""
    norm_lang = _normalize_lang(lang)
    if matchday_context is None:
        matchday_context = load_matchday_context_for_date(date_str)

    effective_context_date = context_date if context_date is not None else date_str
    is_matched = is_puzzle_context_matched(
        game_id,
        target_name,
        matchday_context,
        puzzle_date=puzzle_date,
        context_date=effective_context_date,
        explicit_day=explicit_day,
    )

    extra_desc = ""
    extra_tags = []

    if is_matched and matchday_context:
        clash_name = matchday_context.get("clash_name", "")
        comp = matchday_context.get("competition", "")
        if norm_lang == "es":
            extra_desc = f"⚔️ Especial de Jornada: {clash_name} ({comp})\n\n"
        elif norm_lang == "pt":
            extra_desc = f"⚔️ Especial de Rodada: {clash_name} ({comp})\n\n"
        else:
            extra_desc = f"⚔️ Today's Matchday Special: {clash_name} ({comp})\n\n"
        for tag in matchday_context.get("hashtags", []):
            clean_tag = tag.lstrip("#")
            if clean_tag not in extra_tags:
                extra_tags.append(clean_tag)
        for club in [matchday_context.get("home_club"), matchday_context.get("away_club")]:
            if club and club not in extra_tags:
                extra_tags.append(club)

    play_url = build_utm_url(
        source="youtube",
        medium="organic_video",
        campaign=f"{game_id}_daily",
        game_id=game_id,
        lang=norm_lang,
        content=norm_lang if norm_lang in ("es", "pt") else None,
    )

    if norm_lang == "pt":
        game_titles_pt = {
            "top_transfers": f"Adivinhe as maiores contratações de {target_name or 'este clube'}! ⚽ #Shorts",
            "transfer_destination": "Adivinhe a carreira do jogador misterioso ao contrário! ⚽ #Shorts",
            "career_flight": f"Mapa de voos de {target_name or 'este craque'}! ✈️🌍 Onde jogou? #Shorts",
            "player_chain": "Consegue completar esta corrente de companheiros? ⚽ #Shorts",
            "club_connect": "Para qual clube todos esses jogadores foram? ⚽ #Shorts",
            "top_scorers": f"Quem fez mais gols em {target_name or 'esta temporada'}? ⚽ #Shorts",
            "passport_fc": f"Consegue completar o passaporte de clubes de {target_name or 'hoje'}? ✈️ #Shorts",
            "linem_up": f"{target_name or 'Jogo Icônico'}: Quem foi MELHOR no auge? ⚔️ #Shorts",
            "played_with": "Quem sou eu? 5 companheiros de equipe ⚽ #Shorts",
            "this_and_that": "Adivinhe qual jogador jogou nos DOIS clubes! ⚽ #Shorts",
        }
        base_title = game_titles_pt.get(
            game_id, "Quiz diário de futebol! Quantos você acerta? ⚽ #Shorts"
        )
        title = (
            build_matchday_youtube_title(
                base_title, matchday_context=matchday_context, lang=norm_lang, max_len=100
            )
            if is_matched and matchday_context
            else fit_youtube_title(base_title, max_len=100)
        )
        description = (
            f"{extra_desc}"
            f"⚽ Playmaker — Trivia Diária de Futebol\n\n"
            f"Consegue vencer o desafio de hoje? Comente sua pontuação abaixo! 👇\n\n"
            f"🎮 Jogue o desafio diário grátis (sem download, sem cadastro):\n"
            f"👉 {play_url}\n\n"
            f"#Shorts #futebol #quizdefutebol #triviafutebol #brasileirao #premierleague #championsleague #playmaker"
        )
        tags = [
            "Shorts",
            "futebol",
            "quiz de futebol",
            "trivia futebol",
            "transferencias",
            "brasileirao",
            "champions league",
            "playmaker",
            "jogo de futebol",
        ]
        if extra_tags:
            tags = extra_tags + tags
        return title, description, tags

    if norm_lang == "es":
        game_titles_es = {
            "top_transfers": f"¿Adivinas los fichajes récord de {target_name or 'este club'}? ⚽ #Shorts",
            "transfer_destination": "¡Adivina la carrera del jugador misterioso al revés! ⚽ #Shorts",
            "career_flight": f"¡Mapa de vuelos de {target_name or 'esta estrella'}! ✈️🌍 ¿Dónde jugó? #Shorts",
            "player_chain": "¿Puedes completar esta cadena de compañeros? ⚽ #Shorts",
            "club_connect": "¿A qué equipo ficharon todos estos jugadores? ⚽ #Shorts",
            "top_scorers": f"¿Quién marcó más goles en {target_name or 'esta temporada'}? ⚽ #Shorts",
            "passport_fc": f"¿Puedes completar el pasaporte de clubes de {target_name or 'hoy'}? ✈️ #Shorts",
            "linem_up": f"{target_name or 'Partido Icónico'}: ¿Quién fue MEJOR en su prime? ⚔️ #Shorts",
            "played_with": "¿Quién soy? 5 compañeros de equipo ⚽ #Shorts",
            "this_and_that": "¿Adivinas qué jugador jugó en AMBOS clubes? ⚽ #Shorts",
        }
        base_title = game_titles_es.get(
            game_id, "¡Quiz diario de fútbol! ¿Cuántos aciertas? ⚽ #Shorts"
        )
        title = (
            build_matchday_youtube_title(
                base_title, matchday_context=matchday_context, lang=norm_lang, max_len=100
            )
            if is_matched and matchday_context
            else fit_youtube_title(base_title, max_len=100)
        )
        description = (
            f"{extra_desc}"
            f"⚽ Playmaker — Trivia Diaria de Fútbol\n\n"
            f"¿Puedes superar el reto de hoy? ¡Comenta tu puntuación abajo! 👇\n\n"
            f"🎮 Juega el reto diario gratis (sin descargas ni registro):\n"
            f"👉 {play_url}\n\n"
            f"#Shorts #futbol #fútbol #quizdefutbol #triviafutbol #laliga #realmadrid #championsleague #playmaker"
        )
        tags = [
            "Shorts",
            "futbol",
            "fútbol",
            "quiz de futbol",
            "trivia futbol",
            "fichajes",
            "la liga",
            "champions league",
            "playmaker",
            "juego de futbol",
        ]
        if extra_tags:
            tags = extra_tags + tags
        return title, description, tags

    game_titles = {
        "top_transfers": f"Can you guess {target_name or 'the club'}'s record transfers? ⚽ #Shorts",
        "transfer_destination": "Guess the mystery player's career path backwards! ⚽ #Shorts",
        "career_flight": f"{target_name or 'Superstar'}'s Career Flight Map! ✈️🌍 Where Did He Play? #Shorts",
        "player_chain": "Can you complete this teammate chain? ⚽ #Shorts",
        "club_connect": "Can you guess which team all of these players transferred to? ⚽ #Shorts",
        "top_scorers": f"Who scored the most goals in {target_name or 'this season'}? ⚽ #Shorts",
        "passport_fc": f"Can you complete {target_name or 'today'}'s club passport? ✈️ #Shorts",
        "linem_up": f"{target_name or 'Iconic Match'}: Who was BETTER in their prime? ⚔️ #Shorts",
    }

    base_title = game_titles.get(game_id, "Daily Football Quiz Challenge! ⚽ #Shorts")
    title = (
        build_matchday_youtube_title(
            base_title, matchday_context=matchday_context, lang=norm_lang, max_len=100
        )
        if is_matched and matchday_context
        else fit_youtube_title(base_title, max_len=100)
    )

    description = (
        f"{extra_desc}"
        f"⚽ Playmaker — Daily Football Trivia\n\n"
        f"Can you beat today's challenge? Comment your score below! 👇\n\n"
        f"🎮 Play today's free daily puzzle (no download, no sign up):\n"
        f"👉 {play_url}\n\n"
        f"#Shorts #football #soccer #footballquiz #soccerquiz #premierleague #realmadrid #championsleague #footballtrivia #playmaker"
    )

    tags = [
        "Shorts",
        "football",
        "soccer",
        "football quiz",
        "soccer quiz",
        "football trivia",
        "transfer quiz",
        "premier league",
        "champions league",
        "playmaker",
        "footy arcade",
        "trivia game",
    ]
    if extra_tags:
        tags = extra_tags + tags

    return title, description, tags


def get_channel_info(youtube=None):
    """Retrieves authenticated YouTube channel title and ID."""
    if youtube is None:
        youtube = get_authenticated_service()
    try:
        res = youtube.channels().list(mine=True, part="snippet").execute()
        items = res.get("items", [])
        if items:
            title = items[0]["snippet"]["title"]
            cid = items[0]["id"]
            return title, cid
        else:
            return None, None
    except Exception as e:
        print(f"⚠️ Could not fetch channel info: {e}")
        return None, None


def is_youtube_already_uploaded(game_id, target_name="", date_str=None, youtube=None, lang="en"):
    """
    Checks YouTube channel recent uploads via API.
    Returns (already_uploaded: bool, url_or_msg: str).
    """
    norm_lang = _normalize_lang(lang)
    if not date_str:
        date_str = datetime.datetime.now(PLAYMAKER_TZ).strftime("%Y-%m-%d")

    if norm_lang == "en":
        expected_title, _, _ = build_default_metadata(game_id, target_name, date_str=date_str)
    else:
        expected_title, _, _ = build_default_metadata(
            game_id, target_name, date_str=date_str, lang=norm_lang
        )
    clean_expected = expected_title.replace("#Shorts", "").replace("#shorts", "").strip().lower()

    if youtube is None:
        try:
            youtube = get_authenticated_service()
        except Exception:
            return False, ""

    try:
        res = youtube.channels().list(mine=True, part="contentDetails").execute()
        items = res.get("items", [])
        if not items:
            return False, ""
        uploads_id = items[0]["contentDetails"]["relatedPlaylists"]["uploads"]
        vids = (
            youtube.playlistItems()
            .list(playlistId=uploads_id, part="snippet", maxResults=20)
            .execute()
            .get("items", [])
        )

        # Game generic title prefixes for matching even if target name varies
        patterns = GAME_DEDUP_PATTERNS.get(game_id, ())

        for v in vids:
            pub_date = _to_playmaker_date_str(v["snippet"].get("publishedAt", ""))
            vtitle = v["snippet"].get("title", "")
            vdesc = (v["snippet"].get("description") or "").lower()
            clean_vtitle = vtitle.replace("#Shorts", "").replace("#shorts", "").strip().lower()
            vid_id = v["snippet"]["resourceId"]["videoId"]
            shorts_url = f"https://youtube.com/shorts/{vid_id}"

            # Scope deduplication by language so EN and ES uploads on the same day never block each other
            if _detect_youtube_video_lang(vtitle, vdesc) != norm_lang:
                continue

            # If published on target date
            if pub_date == date_str:
                # 1. Exact or near match
                if clean_vtitle == clean_expected:
                    return True, shorts_url

                # 2. Target name matching
                if target_name and target_name.strip():
                    target_matches = False
                    if " & " in target_name:
                        parts = [p.strip().lower() for p in target_name.split(" & ")]
                        if parts and all(p in clean_vtitle for p in parts if len(p) > 2):
                            target_matches = True
                    elif (
                        len(target_name.strip()) > 2 and target_name.strip().lower() in clean_vtitle
                    ):
                        target_matches = True

                    if target_matches:
                        return True, shorts_url

                # 3. Fallback to game pattern match when target_name is absent or did not match
                if any(p in clean_vtitle or p in vdesc for p in patterns):
                    return True, shorts_url
    except Exception as e:
        print(f"⚠️ YouTube deduplication check warning: {e}")

    return False, ""


def upload_short(
    video_path,
    title=None,
    description=None,
    tags=None,
    category="17",
    privacy_status="public",
    publish_at=None,
    lang="en",
):
    """
    Uploads a vertical Short to YouTube.
    Category 17 = Sports.
    publish_at: ISO 8601 UTC formatted datetime string (e.g. '2026-09-10T15:00:00Z')
    Note: privacyStatus MUST be 'private' if publishAt is set.
    """
    if not os.path.exists(video_path):
        raise FileNotFoundError(f"Video file not found: {video_path}")

    youtube = get_authenticated_service()
    channel_title, channel_id = get_channel_info(youtube)
    if not channel_id:
        raise RuntimeError(
            "No YouTube channel has been created for this Google Account yet! (Error: youtubeSignupRequired)\n\n"
            "👉 QUICK FIX:\n"
            "1. Open https://www.youtube.com/create_channel in your browser while signed in as Playmaker.\n"
            "2. Click 'Create Channel'.\n"
            "3. Delete the cached token: rm private/youtube_token.pickle\n"
            "4. Re-run UploadTodayShorts.command.\n"
        )

    print(f"📺 Channel: {channel_title} (ID: {channel_id})")

    clean_title = (
        (title or "Daily Football Quiz ⚽ #Shorts").replace("<", "").replace(">", "").strip()
    )
    clean_title = fit_youtube_title(clean_title, max_len=100)

    clean_description = (description or "").replace("<", "").replace(">", "")
    if len(clean_description) > 5000:
        clean_description = clean_description[:4990].rstrip() + "\n..."

    norm_lang = _normalize_lang(lang)
    effective_privacy = "private" if publish_at else privacy_status
    default_tags = (
        ["Shorts", "futbol", "fútbol"]
        if norm_lang == "es"
        else (
            ["Shorts", "futebol", "quiz de futebol"]
            if norm_lang == "pt"
            else ["Shorts", "football", "soccer"]
        )
    )
    snippet = {
        "title": clean_title,
        "description": clean_description,
        "tags": tags or default_tags,
        "categoryId": category,
    }
    if norm_lang == "es":
        snippet["defaultLanguage"] = "es"
        snippet["defaultAudioLanguage"] = "es"
    elif norm_lang == "pt":
        snippet["defaultLanguage"] = "pt-BR"
        snippet["defaultAudioLanguage"] = "pt-BR"

    body = {
        "snippet": snippet,
        "status": {"privacyStatus": effective_privacy, "selfDeclaredMadeForKids": False},
    }
    if publish_at:
        body["status"]["publishAt"] = publish_at

    print("\n🚀 Uploading Short to YouTube...")
    print(f"🎬 Title: {clean_title}")
    if publish_at:
        print(f"⏰ Scheduled for: {publish_at} (Status: {effective_privacy})")
    else:
        print(f"🔒 Privacy: {effective_privacy}")

    media = MediaFileUpload(video_path, chunksize=1024 * 1024 * 2, resumable=True)
    request = youtube.videos().insert(part="snippet,status", body=body, media_body=media)

    retryable_statuses = {500, 502, 503, 504}
    max_chunk_retries = 3
    chunk_retries = 0
    response = None
    while response is None:
        try:
            status, response = request.next_chunk()
            chunk_retries = 0
        except googleapiclient.errors.HttpError as e:
            raw_status = getattr(getattr(e, "resp", None), "status", None)
            try:
                status_code = int(raw_status) if raw_status is not None else None
            except (TypeError, ValueError):
                status_code = None
            if status_code in retryable_statuses and chunk_retries < max_chunk_retries:
                chunk_retries += 1
                backoff = 2 ** (chunk_retries - 1)
                print(
                    f"⚠️ YouTube upload chunk error (HTTP {status_code}), "
                    f"retrying in {backoff}s ({chunk_retries}/{max_chunk_retries})..."
                )
                time.sleep(backoff)
                continue
            raise
        if status:
            pct = int(status.progress() * 100)
            print(f"⏳ Upload progress: {pct}%")

    video_id = response.get("id")
    shorts_url = f"https://youtube.com/shorts/{video_id}"
    print("\n🎉 Success! Video uploaded successfully!")
    print(f"🔗 YouTube Short URL: {shorts_url}\n")
    return video_id, shorts_url


def main():
    parser = argparse.ArgumentParser(description="Upload Daily Playmaker Video to YouTube Shorts")
    parser.add_argument("--file", help="Path to video file to upload")
    parser.add_argument("--game", default="top_transfers", help="Game ID for auto metadata")
    parser.add_argument("--target", default="", help="Target club, player, or season name")
    parser.add_argument("--title", help="Custom video title (will append #Shorts if omitted)")
    parser.add_argument("--privacy", default="public", choices=["public", "private", "unlisted"])
    parser.add_argument(
        "--publish-at",
        help="Scheduled publish time in ISO 8601 UTC format (e.g. 2026-09-10T16:00:00Z)",
    )
    parser.add_argument(
        "--auth-only", action="store_true", help="Authorize OAuth credentials and exit"
    )
    parser.add_argument(
        "--lang",
        default="en",
        choices=["en", "es"],
        help="Content language for metadata and YouTube language tags (en or es)",
    )
    parser.add_argument(
        "--channel",
        action="store_true",
        help="Show currently authenticated YouTube channel info and exit",
    )

    args = parser.parse_args()

    if args.auth_only or args.channel:
        title, cid = get_channel_info()
        if not title or not cid:
            print("❌ Failed to verify YouTube channel credentials (no channel info returned).")
            sys.exit(1)
        print(f"✅ Connected to YouTube Channel: {title} (ID: {cid})")
        return

    if not args.file:
        print("Error: --file argument is required unless using --auth-only or --channel.")
        sys.exit(1)

    default_title, default_desc, default_tags = build_default_metadata(
        args.game, args.target, lang=args.lang
    )
    title = args.title or default_title
    upload_short(
        video_path=args.file,
        title=title,
        description=default_desc,
        tags=default_tags,
        privacy_status=args.privacy,
        publish_at=args.publish_at,
        lang=args.lang,
    )


if __name__ == "__main__":
    main()
