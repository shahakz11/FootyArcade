#!/usr/bin/env python3
"""
Playmaker "This & That" 3D Animated Video Generator (Production V5).
- Loads bundled Editorial Emerald OFL fonts (Barlow Condensed, Plus Jakarta Sans) via <base href>
- Single-pass rawvideo (rgb24) FFmpeg pipe with CRF 18, yuv420p, +faststart, AAC 192k, loudnorm
- Bilingual EN/ES UI copy with background music and procedural SFX
- 1080x1920 vertical social safe-zone compliant header and footer CTA
- 3 pairs drop in (0.10s, 0.45s, 0.80s) with whoosh SFX, synced 3-2-1 countdown (1.2s-4.2s),
  and 1-2 teaser answer reveals (4.2s, 5.4s) with pulsing mystery slots through 9.0s
"""

from __future__ import annotations

import asyncio
import base64
import io
import json
import math
import os
from pathlib import Path
import sys
import tempfile

import pandas as pd
from PIL import Image

try:
    from playwright.async_api import async_playwright
except ModuleNotFoundError:  # pragma: no cover - optional in non-browser pipeline tests
    async_playwright = None

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, BASE_DIR)

from audio_sfx import build_audio_track
from scripts.alias_utils import normalize_text
from scripts.audio_manager import select_audio_track
from scripts.brand_tokens import FRAME_HEIGHT, FRAME_WIDTH
from scripts.i18n_es import translate_nationality_es
from scripts.video_copy_i18n import get_this_and_that_footer_btn_text, normalize_lang
from scripts.render_helpers import (
    FFMPEG_EXE,
    build_rawvideo_pipe_cmd,
    open_rawvideo_ffmpeg_pipe,
)

WIDTH = FRAME_WIDTH
HEIGHT = FRAME_HEIGHT
FPS = 30
DURATION_SEC = 9.0
TOTAL_FRAMES = int(DURATION_SEC * FPS)

DROP_START_SEC = 0.10
DROP_INTERVAL_SEC = 0.35
DROP_ANIM_DUR_SEC = 0.30

COUNTDOWN_START_SEC = 1.2
COUNTDOWN_END_SEC = 4.2
COUNTDOWN_STEPS = 30

REVEAL_TIMES: tuple[float, float] = (4.2, 5.4)
REVEAL_FLIP_DUR_SEC = 0.25

PULSE_FREQ_HZ = 1.25
PULSE_PHASE_BINS = 8

EXPECTED_BRAND_FONT_FACES: tuple[tuple[str, str], ...] = (
    ("Barlow Condensed", "700"),
    ("Barlow Condensed", "800"),
    ("Plus Jakarta Sans", "400"),
    ("Plus Jakarta Sans", "600"),
    ("Plus Jakarta Sans", "700"),
)

REVEAL_PILL_LABELS: dict[str, str] = {
    "en": "REVEAL",
    "es": "SOLUCIÓN",
    "pt": "RESPOSTA",
}

LOCKED_BADGE_LABELS: dict[str, dict[str, str]] = {
    "en": {"pos": "🔒 POS", "nat": "🔒 NAT"},
    "es": {"pos": "🔒 POS", "nat": "🔒 PAÍS"},
    "pt": {"pos": "🔒 POS", "nat": "🔒 PAÍS"},
}

UI_COPY: dict[str, dict[str, str]] = {
    "en": {
        "header_prompt": "CAN YOU NAME THE PLAYERS WHO MATCH BOTH?",
        "footer_cta_text": "💬 DROP THE NAMES IN THE COMMENTS 👇",
        "footer_btn_text": get_this_and_that_footer_btn_text("en"),
    },
    "es": {
        "header_prompt": "¿PUEDES NOMBRAR A LOS JUGADORES QUE CUMPLEN AMBAS?",
        "footer_cta_text": "💬 DEJA LOS NOMBRES EN COMENTARIOS 👇",
        "footer_btn_text": get_this_and_that_footer_btn_text("es"),
    },
    "pt": {
        "header_prompt": "CONSEGUE CITAR OS JOGADORES QUE CUMPREM AS DUAS?",
        "footer_cta_text": "💬 DEIXE OS NOMES NOS COMENTÁRIOS 👇",
        "footer_btn_text": get_this_and_that_footer_btn_text("pt"),
    },
}

CRITERIA_SUB_LABELS: dict[str, dict[str, str]] = {
    "en": {
        "club": "PLAYED FOR",
        "nation": "REPRESENTED",
        "trophy": "WON THE",
        "league": "PLAYED IN",
        "custom": "CRITERIA",
    },
    "es": {
        "club": "JUGÓ EN",
        "nation": "SELECCIÓN",
        "trophy": "GANÓ",
        "league": "JUGÓ EN",
        "custom": "CRITERIO",
    },
    "pt": {
        "club": "JOGOU NO",
        "nation": "SELEÇÃO",
        "trophy": "VENCEU",
        "league": "JOGOU NA",
        "custom": "CRITÉRIO",
    },
}

FLAG_EMOJIS = {
    "England": "🏴󠁧󠁢󠁥󠁮󠁧󠁿",
    "France": "🇫🇷",
    "Argentina": "🇦🇷",
    "Portugal": "🇵🇹",
    "Brazil": "🇧🇷",
    "Germany": "🇩🇪",
    "Spain": "🇪🇸",
    "Italy": "🇮🇹",
    "Netherlands": "🇳🇱",
    "Belgium": "🇧🇪",
    "Uruguay": "🇺🇾",
    "Nigeria": "🇳🇬",
    "Switzerland": "🇨🇭",
    "Ireland": "🇮🇪",
    "Sweden": "🇸🇪",
    "Mexico": "🇲🇽",
    "Norway": "🇳🇴",
    "Poland": "🇵🇱",
    "Colombia": "🇨🇴",
    "Chile": "🇨🇱",
    "Denmark": "🇩🇰",
    "Serbia": "🇷🇸",
    "Wales": "🏴󠁧󠁢󠁷󠁬󠁳󠁿",
    "Croatia": "🇭🇷",
    "Scotland": "🏴󠁧󠁢󠁳󠁣󠁴󠁿",
    "Morocco": "🇲🇦",
    "Senegal": "🇸🇳",
    "Egypt": "🇪🇬",
    "Japan": "🇯🇵",
    "South Korea": "🇰🇷",
    "United States": "🇺🇸",
    "Algeria": "🇩🇿",
    "Cameroon": "🇨🇲",
    "Ghana": "🇬🇭",
    "Ivory Coast": "🇨🇮",
    "Turkey": "🇹🇷",
    "Austria": "🇦🇹",
    "Czech Republic": "🇨🇿",
    "Ukraine": "🇺🇦",
    "Peru": "🇵🇪",
    "Ecuador": "🇪🇨",
}

SPANISH_NATION_TO_EN = {
    "Inglaterra": "England",
    "Francia": "France",
    "Argentina": "Argentina",
    "Portugal": "Portugal",
    "Brasil": "Brazil",
    "Alemania": "Germany",
    "España": "Spain",
    "Italia": "Italy",
    "Países Bajos": "Netherlands",
    "Holanda": "Netherlands",
    "Bélgica": "Belgium",
    "Uruguay": "Uruguay",
    "Nigeria": "Nigeria",
    "Suiza": "Switzerland",
    "Irlanda": "Ireland",
    "Suecia": "Sweden",
    "México": "Mexico",
    "Noruega": "Norway",
    "Polonia": "Poland",
    "Colombia": "Colombia",
    "Chile": "Chile",
    "Dinamarca": "Denmark",
    "Serbia": "Serbia",
    "Gales": "Wales",
    "Croacia": "Croatia",
    "Escocia": "Scotland",
    "Marruecos": "Morocco",
    "Senegal": "Senegal",
    "Egipto": "Egypt",
    "Japón": "Japan",
    "Corea del Sur": "South Korea",
    "Estados Unidos": "United States",
    "Argelia": "Algeria",
    "Camerún": "Cameroon",
    "Ghana": "Ghana",
    "Costa de Marfil": "Ivory Coast",
    "Turquía": "Turkey",
    "Austria": "Austria",
    "República Checa": "Czech Republic",
    "Ucrania": "Ukraine",
    "Perú": "Peru",
    "Ecuador": "Ecuador",
}

SPECIAL_BADGE_MAP = {
    "inter": "inter_milan.png",
    "inter milan": "inter_milan.png",
    "ac milan": "ac_milan.png",
    "manchester united": "manchester_united.png",
    "manchester city": "manchester_city.png",
    "man utd": "manchester_united.png",
    "man city": "manchester_city.png",
    "west ham united": "west_ham_united.png",
    "west ham": "west_ham_united.png",
    "sporting cp": "sporting_cp.png",
    "sporting": "sporting_cp.png",
    "paris saint-germain": "paris_saint_germain.png",
    "psg": "paris_saint_germain.png",
    "borussia dortmund": "borussia_dortmund.png",
    "rb leipzig": "rb_leipzig.png",
    "atletico madrid": "atletico_madrid.png",
    "real madrid": "real_madrid.png",
    "bayern munich": "bayern_munich.png",
    "tottenham hotspur": "tottenham.png",
    "tottenham": "tottenham.png",
    "fenerbahce": "fenerbahce.png",
    "fenerbahçe": "fenerbahce.png",
    "celtic": "celtic.png",
    "feyenoord": "feyenoord.png",
}

DEFAULT_SOUND_EVENTS = [
    ("whoosh", 0.10),
    ("whoosh", 0.45),
    ("whoosh", 0.80),
    ("tick_3", 1.2),
    ("tick_2", 2.2),
    ("tick_1", 3.2),
    ("tick_go", 4.2),
    ("correct", 4.2),
    ("correct", 5.4),
]


def get_reveal_schedule(player_count: int) -> dict[int, float]:
    """Returns slot_idx -> reveal_time_sec (max 2 teaser reveals; 1 when player_count < 3)."""
    if player_count <= 0:
        return {}
    if player_count < 3:
        return {0: REVEAL_TIMES[0]}
    return {0: REVEAL_TIMES[0], 1: REVEAL_TIMES[1]}


def format_nameplate_text(full_name: str, max_chars: int = 18) -> str:
    """Formats and size-fits a revealed player name so it never overflows .nameplate."""
    cleaned = " ".join(str(full_name or "").strip().split())
    if not cleaned:
        return "???"
    if len(cleaned) <= max_chars:
        return cleaned.upper()
    parts = cleaned.split(" ")
    if len(parts) >= 2:
        initial = parts[0][0]
        short_multi = f"{initial}. {' '.join(parts[1:])}"
        if len(short_multi) <= max_chars:
            return short_multi.upper()
        short_last = f"{initial}. {parts[-1]}"
        if len(short_last) <= max_chars:
            return short_last.upper()
        cleaned = short_last
    return cleaned[: max(1, max_chars - 1)].rstrip().upper() + "…"


def format_footer_cta_text(remaining_count: int, lang: str = "en") -> str:
    """Returns a localized comment CTA showing how many mystery players remain."""
    norm_lang = normalize_lang(lang)
    if remaining_count <= 0:
        return UI_COPY[norm_lang]["footer_cta_text"]
    if norm_lang == "es":
        if remaining_count == 1:
            return "💬 ¿QUIÉN ES EL ÚLTIMO JUGADOR? COMENTA 👇"
        return f"💬 ¿NOMBRAS A LOS {remaining_count} QUE FALTAN? COMENTA 👇"
    if norm_lang == "pt":
        if remaining_count == 1:
            return "💬 QUEM É O ÚLTIMO JOGADOR? COMENTE 👇"
        return f"💬 CITA OS OUTROS {remaining_count}? COMENTE 👇"
    if remaining_count == 1:
        return "💬 CAN YOU NAME THE LAST MYSTERY PLAYER? 👇"
    return f"💬 CAN YOU NAME THE OTHER {remaining_count}? COMMENT 👇"


def format_position_pill(position: str | None, lang: str = "en") -> str:
    """Returns localized 3-letter position pill (FWD/MID/DEF for EN, DEL/MED/DEF for ES, ATA/MEI/DEF for PT)."""
    norm_lang = normalize_lang(lang)
    pos = str(position or "").strip()
    if norm_lang == "es":
        if pos == "Attack":
            return "DEL"
        if pos == "Midfield":
            return "MED"
        return "DEF"
    if norm_lang == "pt":
        if pos == "Attack":
            return "ATA"
        if pos == "Midfield":
            return "MEI"
        return "DEF"
    if pos == "Attack":
        return "FWD"
    if pos == "Midfield":
        return "MID"
    return "DEF"


def _resolve_club_badge_path(club: str) -> str | None:
    """Resolves a club name to a local crest PNG path under assets/badges/."""
    badges_dir = os.path.join(BASE_DIR, "assets", "badges")
    available_badges = set(os.listdir(badges_dir)) if os.path.exists(badges_dir) else set()
    clean = normalize_text(
        club,
        strip_invisible=False,
        latin_map=None,
        unicode_form="NFKD",
        ascii_only=True,
        lowercase=True,
        punctuation_mode="preserve",
        collapse_whitespace=False,
    )
    badge_file = SPECIAL_BADGE_MAP.get(clean) or SPECIAL_BADGE_MAP.get(club.lower())
    if not badge_file:
        slug = clean.replace(" ", "_").replace("-", "_") + ".png"
        if slug in available_badges:
            badge_file = slug
        else:
            for f in available_badges:
                if clean.replace(" ", "_") in f:
                    badge_file = f
                    break
    return os.path.join(badges_dir, badge_file) if badge_file else None


def resolve_criteria_info(statement: str, lang: str = "en") -> dict:
    """Parses an English or Spanish criteria statement into display metadata and badge/emoji."""
    s = str(statement or "").strip()
    norm_lang = normalize_lang(lang)
    labels = CRITERIA_SUB_LABELS[norm_lang]

    if s.startswith("Played for "):
        club = s.replace("Played for ", "", 1).strip()
        return {
            "type": "club",
            "sub": labels["club"],
            "main": club,
            "badge_path": _resolve_club_badge_path(club),
            "emoji": None,
        }
    if s.startswith("Jugó en el "):
        club = s.replace("Jugó en el ", "", 1).strip()
        return {
            "type": "club",
            "sub": labels["club"],
            "main": club,
            "badge_path": _resolve_club_badge_path(club),
            "emoji": None,
        }
    if s.startswith("Jugó en la "):
        league = s.replace("Jugó en la ", "", 1).strip()
        return {
            "type": "league",
            "sub": labels["league"],
            "main": league,
            "badge_path": None,
            "emoji": "⚽",
        }
    if s.startswith("Represented ") and "internationally" in s:
        nat = s.replace("Represented ", "", 1).replace(" internationally", "").strip()
        flag = FLAG_EMOJIS.get(nat, "🌍")
        if norm_lang == "es":
            display_nat = translate_nationality_es(nat)
        elif norm_lang == "pt":
            from scripts.video_copy_i18n import localize_country_name

            display_nat = localize_country_name(nat, lang="pt")
        else:
            display_nat = nat
        return {
            "type": "nation",
            "sub": labels["nation"],
            "main": display_nat,
            "badge_path": None,
            "emoji": flag,
        }
    if s.startswith("Representó a ") and "a nivel internacional" in s:
        nat = s.replace("Representó a ", "", 1).replace(" a nivel internacional", "").strip()
        en_nat = SPANISH_NATION_TO_EN.get(nat, nat)
        flag = FLAG_EMOJIS.get(en_nat, "🌍")
        return {
            "type": "nation",
            "sub": labels["nation"],
            "main": nat,
            "badge_path": None,
            "emoji": flag,
        }
    if s.startswith("Won the "):
        trophy = s.replace("Won the ", "", 1).strip()
        return {
            "type": "trophy",
            "sub": labels["trophy"],
            "main": trophy,
            "badge_path": None,
            "emoji": "🏆",
        }
    if s.startswith("Ganó la ") or s.startswith("Ganó el ") or s.startswith("Ganó "):
        for prefix in ("Ganó la ", "Ganó el ", "Ganó "):
            if s.startswith(prefix):
                trophy = s.replace(prefix, "", 1).strip()
                break
        return {
            "type": "trophy",
            "sub": labels["trophy"],
            "main": trophy,
            "badge_path": None,
            "emoji": "🏆",
        }
    if s.startswith("Played in "):
        league = s.replace("Played in ", "", 1).replace("the ", "", 1).strip()
        return {
            "type": "league",
            "sub": labels["league"],
            "main": league,
            "badge_path": None,
            "emoji": "⚽",
        }
    return {
        "type": "custom",
        "sub": labels["custom"],
        "main": s,
        "badge_path": None,
        "emoji": "⭐",
    }


def img_to_base64(path: str) -> str:
    if not path or not os.path.exists(path):
        return ""
    with open(path, "rb") as f:
        ext = os.path.splitext(path)[1].replace(".", "").lower()
        mime = f"image/{ext}" if ext in ["png", "jpg", "jpeg", "webp"] else "image/png"
        return f"data:{mime};base64," + base64.b64encode(f.read()).decode("utf-8")


def get_slot_layouts(count: int) -> list[dict[str, int]]:
    if count == 1:
        return [{"top": 50, "left": 50}]
    elif count == 2:
        return [{"top": 35, "left": 50}, {"top": 65, "left": 50}]
    elif count == 3:
        return [{"top": 25, "left": 50}, {"top": 52, "left": 35}, {"top": 75, "left": 65}]
    elif count == 4:
        return [
            {"top": 28, "left": 30},
            {"top": 28, "left": 70},
            {"top": 70, "left": 30},
            {"top": 70, "left": 70},
        ]
    elif count == 5:
        return [
            {"top": 22, "left": 30},
            {"top": 22, "left": 70},
            {"top": 50, "left": 50},
            {"top": 78, "left": 30},
            {"top": 78, "left": 70},
        ]
    else:
        return [
            {"top": 20, "left": 26},
            {"top": 20, "left": 74},
            {"top": 50, "left": 25},
            {"top": 50, "left": 75},
            {"top": 80, "left": 26},
            {"top": 80, "left": 74},
        ]


def compute_frame_visual_state(
    frame_idx: int, prepared_players: list[dict], fps: int = FPS
) -> tuple:
    """Computes the deterministic visual state for frame_idx matching window.setFrameState."""
    time_sec = frame_idx / fps
    fallback_schedule = get_reveal_schedule(len(prepared_players))

    drop_states = []
    reveal_states = []
    for i, p in enumerate(prepared_players):
        drop_time = DROP_START_SEC + p["pair_group"] * DROP_INTERVAL_SEC
        if time_sec < drop_time:
            drop_states.append(("0", "0.1"))
        else:
            anim_progress = min(1.0, (time_sec - drop_time) / DROP_ANIM_DUR_SEC)
            scale = 0.1 + 0.9 * math.sin(anim_progress * math.pi / 2)
            drop_states.append(("1", f"{scale:.3f}"))

        reveal_time = (
            p["reveal_time"] if "reveal_time" in p else fallback_schedule.get(p.get("idx", i))
        )
        if reveal_time is None or time_sec + 1e-6 < reveal_time:
            reveal_states.append("hidden")
        elif time_sec + 1e-6 < reveal_time + REVEAL_FLIP_DUR_SEC:
            flip_bin = int(round((max(0.0, time_sec - reveal_time) / REVEAL_FLIP_DUR_SEC) * 7))
            reveal_states.append(f"flip:{flip_bin}")
        else:
            reveal_states.append("revealed")

    if time_sec + 1e-6 < COUNTDOWN_START_SEC:
        countdown_state = ("hidden", 0)
    elif time_sec + 1e-6 < COUNTDOWN_END_SEC:
        elapsed = max(0.0, time_sec - COUNTDOWN_START_SEC)
        ratio = max(0.0, 1.0 - elapsed / (COUNTDOWN_END_SEC - COUNTDOWN_START_SEC))
        step = int(round(ratio * COUNTDOWN_STEPS))
        pill = "3" if elapsed + 1e-6 < 1.0 else ("2" if elapsed + 1e-6 < 2.0 else "1")
        countdown_state = (pill, step)
    else:
        countdown_state = ("reveal", 0)

    if time_sec + 1e-6 < COUNTDOWN_END_SEC:
        pulse_phase = -1
    else:
        pulse_phase = (
            int(max(0.0, time_sec - COUNTDOWN_END_SEC) * PULSE_FREQ_HZ * PULSE_PHASE_BINS)
            % PULSE_PHASE_BINS
        )

    return (tuple(drop_states), countdown_state, tuple(reveal_states), pulse_phase)


def select_puzzle_row(df, game_day: int):
    """Selects a puzzle row by 1-indexed game_day, wrapping past the end of the CSV."""
    if df is None or len(df) == 0:
        raise ValueError("daily_this_and_that_games.csv is empty; cannot select a puzzle.")
    if isinstance(game_day, bool) or not isinstance(game_day, int) or game_day <= 0:
        raise ValueError(f"game_day must be a positive integer, got {game_day!r}")
    wrapped_day = ((game_day - 1) % len(df)) + 1
    matches = df[df["game_day"] == wrapped_day]
    if len(matches) > 0:
        return matches.iloc[0]
    return df.iloc[(game_day - 1) % len(df)]


def inject_base_href(html: str, base_dir: str = BASE_DIR) -> str:
    """Injects a <base href="file://.../"> tag into <head> so relative font/asset URLs resolve."""
    base_uri = Path(os.path.abspath(base_dir)).as_uri().rstrip("/") + "/"
    base_tag = f'<base href="{base_uri}">'
    if "<base " in html.lower():
        return html
    if "<head>" in html:
        return html.replace("<head>", f"<head>\n{base_tag}", 1)
    return base_tag + "\n" + html


def prepare_stadium_html(
    template_html: str,
    *,
    card_icon_a: str,
    card_icon_b: str,
    crit_a: dict,
    crit_b: dict,
    prepared_players: list[dict],
    sil_b64: str,
    lang: str = "en",
    base_dir: str = BASE_DIR,
) -> str:
    """Populates tight_header_stadium.html with localized copy, <base href>, and player script."""
    norm_lang = normalize_lang(lang)
    copy = UI_COPY[norm_lang]

    player_count = len(prepared_players)
    reveal_schedule = get_reveal_schedule(player_count)
    final_remaining = max(0, player_count - len(reveal_schedule))
    initial_cta = copy["footer_cta_text"]
    cta_by_remaining = {
        rem: format_footer_cta_text(rem, lang=norm_lang) for rem in range(0, player_count + 1)
    }
    reveal_label = REVEAL_PILL_LABELS[norm_lang]
    locked_labels = LOCKED_BADGE_LABELS[norm_lang]
    locked_pos_label = locked_labels["pos"]
    locked_nat_label = locked_labels["nat"]

    html = inject_base_href(template_html, base_dir=base_dir)
    html = html.replace("{html_lang}", "pt-BR" if norm_lang == "pt" else norm_lang)
    html = html.replace(
        '<html lang="en">', f'<html lang="{"pt-BR" if norm_lang == "pt" else norm_lang}">', 1
    )
    html = html.replace("{header_prompt}", copy["header_prompt"])
    html = html.replace(
        "{connector_and}", "Y" if norm_lang == "es" else ("E" if norm_lang == "pt" else "&")
    )
    html = html.replace(
        "{footer_cta_text}",
        format_footer_cta_text(final_remaining, lang=norm_lang)
        if player_count > 0
        else initial_cta,
    )
    html = html.replace("{footer_btn_text}", copy["footer_btn_text"])
    html = html.replace("{playmaker_pill_btn}", copy["footer_btn_text"])
    html = html.replace("{card_icon_a}", card_icon_a)
    html = html.replace("{card_icon_b}", card_icon_b)
    html = html.replace("{crit_sub_a}", crit_a["sub"])
    html = html.replace("{crit_sub_b}", crit_b["sub"])
    html = html.replace("{crit_main_a}", crit_a["main"])
    html = html.replace("{crit_main_b}", crit_b["main"])

    script = f"""
    <script>
      const playersData = {json.dumps(prepared_players)};
      const silB64 = "{sil_b64}";
      const initialFooterCta = {json.dumps(initial_cta)};
      const ctaByRemaining = {json.dumps(cta_by_remaining)};
      const revealLabel = {json.dumps(reveal_label)};
      const lockedPosLabel = {json.dumps(locked_pos_label)};
      const lockedNatLabel = {json.dumps(locked_nat_label)};
      const pitch = document.querySelector('.pitch-turf');
      const countdownHud = document.getElementById('countdown-hud');
      const countdownFill = document.getElementById('countdown-fill');
      const countdownPill = document.getElementById('countdown-pill');
      const footerCtaEl = document.getElementById('footer-cta-text');

      // Clear static slots
      document.querySelectorAll('.player-slot').forEach(el => el.remove());

      playersData.forEach(p => {{
        const slot = document.createElement('div');
        slot.className = 'player-slot';
        slot.id = 'slot-' + p.idx;
        slot.style.top = p.top + '%';
        slot.style.left = p.left + '%';

        let leftBadge = (p.mode === 'pos_only' || p.mode === 'both')
          ? `<span class="badge-pill badge-pos">${{p.pos}}</span>`
          : `<span class="badge-pill badge-locked">${{lockedPosLabel}}</span>`;

        let rightBadge = (p.mode === 'nat_only' || p.mode === 'both')
          ? `<span class="badge-pill badge-flag">${{p.flag}}</span>`
          : `<span class="badge-pill badge-locked">${{lockedNatLabel}}</span>`;

        slot.innerHTML = `
          <img class="sil-img" src="${{silB64}}" alt="Sil">
          <div class="clue-row">
            ${{leftBadge}}
            ${{rightBadge}}
          </div>
          <div class="nameplate" id="nameplate-${{p.idx}}">???</div>
        `;
        pitch.appendChild(slot);
      }});

      window.setFrameState = function(frameIdx) {{
        const fps = {FPS};
        const timeSec = frameIdx / fps;
        const dropStart = {DROP_START_SEC};
        const dropInterval = {DROP_INTERVAL_SEC};
        const dropDur = {DROP_ANIM_DUR_SEC};
        const cdStart = {COUNTDOWN_START_SEC};
        const cdEnd = {COUNTDOWN_END_SEC};
        const cdSteps = {COUNTDOWN_STEPS};
        const revealFlipDur = {REVEAL_FLIP_DUR_SEC};
        const pulseFreq = {PULSE_FREQ_HZ};
        const pulseBins = {PULSE_PHASE_BINS};

        if (countdownHud && countdownFill && countdownPill) {{
          if (timeSec + 1e-6 < cdStart) {{
            countdownHud.style.opacity = '0';
          }} else if (timeSec + 1e-6 < cdEnd) {{
            const elapsed = Math.max(0.0, timeSec - cdStart);
            const ratio = Math.max(0.0, 1.0 - elapsed / (cdEnd - cdStart));
            const step = Math.round(ratio * cdSteps);
            const pct = (step / cdSteps) * 100.0;
            const pillText = elapsed + 1e-6 < 1.0 ? '3' : (elapsed + 1e-6 < 2.0 ? '2' : '1');
            countdownHud.style.opacity = '1';
            countdownFill.style.width = pct.toFixed(1) + '%';
            countdownPill.textContent = pillText;
            countdownPill.classList.remove('is-reveal');
            countdownPill.classList.remove('is-go');
          }} else {{
            countdownHud.style.opacity = '1';
            countdownFill.style.width = '0%';
            countdownPill.textContent = revealLabel;
            countdownPill.classList.add('is-reveal');
          }}
        }}

        const pulsePhase = timeSec + 1e-6 < cdEnd
          ? -1
          : Math.floor(Math.max(0.0, timeSec - cdEnd) * pulseFreq * pulseBins) % pulseBins;
        const pulseWave = pulsePhase >= 0
          ? 0.5 - 0.5 * Math.cos((pulsePhase / pulseBins) * 2 * Math.PI)
          : 0.0;

        let revealedCount = 0;

        playersData.forEach(p => {{
          const slot = document.getElementById('slot-' + p.idx);
          const nameplate = document.getElementById('nameplate-' + p.idx);
          if (!slot) return;
          const dropTime = dropStart + p.pair_group * dropInterval;

          if (timeSec < dropTime) {{
            slot.style.opacity = '0';
            slot.style.transform = 'translate(-50%, -50%) scale(0.1)';
          }} else {{
            const animProgress = Math.min(1.0, (timeSec - dropTime) / dropDur);
            const scale = 0.1 + 0.9 * Math.sin(animProgress * Math.PI / 2);
            slot.style.opacity = '1';
            slot.style.transform = 'translate(-50%, -50%) scale(' + scale.toFixed(3) + ')';
          }}

          if (!nameplate) return;
          const hasReveal = p.reveal_time !== null && p.reveal_time !== undefined;
          if (hasReveal && timeSec + 1e-6 >= p.reveal_time) {{
            revealedCount += 1;
            const flipElapsed = Math.max(0.0, timeSec - p.reveal_time);
            const flipBin = flipElapsed < revealFlipDur
              ? Math.round((flipElapsed / revealFlipDur) * 7)
              : 7;
            const flipProgress = flipBin / 7.0;
            const scaleX = Math.max(0.08, Math.abs(Math.cos((1.0 - flipProgress) * Math.PI / 2)));
            nameplate.textContent = p.display_name || p.name || '???';
            nameplate.classList.add('revealed');
            nameplate.classList.remove('pulsing');
            nameplate.style.transform = flipBin < 7 ? 'scaleX(' + scaleX.toFixed(3) + ')' : 'scale(1)';
            nameplate.style.boxShadow = '';
          }} else {{
            nameplate.textContent = '???';
            nameplate.classList.remove('revealed');
            if (pulsePhase >= 0) {{
              nameplate.classList.add('pulsing');
              const pScale = 1.0 + 0.08 * pulseWave;
              const glowAlpha = (0.35 + 0.55 * pulseWave).toFixed(2);
              nameplate.style.transform = 'scale(' + pScale.toFixed(3) + ')';
              nameplate.style.boxShadow = '0 0 ' + Math.round(12 + 16 * pulseWave) + 'px rgba(16,185,129,' + glowAlpha + '), 0 6px 18px rgba(2,6,23,0.8)';
            }} else {{
              nameplate.classList.remove('pulsing');
              nameplate.style.transform = 'scale(1)';
              nameplate.style.boxShadow = '';
            }}
          }}
        }});

        if (footerCtaEl) {{
          if (revealedCount > 0) {{
            const remaining = Math.max(0, playersData.length - revealedCount);
            footerCtaEl.textContent = ctaByRemaining[String(remaining)] || initialFooterCta;
          }} else {{
            footerCtaEl.textContent = initialFooterCta;
          }}
        }}
      }};
    </script>
    """
    return html.replace("</body>", script + "</body>")


async def verify_brand_fonts_loaded(page) -> list[dict]:
    """Waits for document.fonts.ready and verifies all Pitch Neon font faces loaded cleanly."""
    fonts_status = await page.evaluate(
        """async () => {
            const faces = Array.from(document.fonts);
            await Promise.all(faces.map(f => f.load().catch(() => null)));
            await document.fonts.ready;
            return Array.from(document.fonts).map(f => ({
                family: String(f.family || '').replace(/^["']|["']$/g, ''),
                weight: String(f.weight || ''),
                status: String(f.status || ''),
            }));
        }"""
    )
    if not isinstance(fonts_status, list):
        raise RuntimeError(f"Unexpected document.fonts response: {fonts_status!r}")

    failed = [f for f in fonts_status if f.get("status") == "error"]
    if failed:
        raise RuntimeError(f"Bundled brand fonts failed to load in Chromium: {failed}")

    loaded_pairs = {
        (f.get("family"), f.get("weight")) for f in fonts_status if f.get("status") == "loaded"
    }
    missing = [pair for pair in EXPECTED_BRAND_FONT_FACES if pair not in loaded_pairs]
    if missing:
        raise RuntimeError(
            f"Missing loaded Pitch Neon font faces in Chromium: {missing} (observed: {fonts_status})"
        )
    return fonts_status


def build_this_and_that_timeline(
    player_count: int | None = None,
) -> tuple[list[tuple[str, float]], float]:
    """
    Returns the SFX timeline and total duration for a This & That short.
    When player_count is provided, limits reveal chimes to match get_reveal_schedule(player_count).
    """
    if player_count is None:
        return list(DEFAULT_SOUND_EVENTS), DURATION_SEC
    reveal_times = set(get_reveal_schedule(player_count).values())
    events = [(ev, ts) for ev, ts in DEFAULT_SOUND_EVENTS if ev != "correct" or ts in reveal_times]
    return events, DURATION_SEC


def _decode_png_to_rgba(png_bytes: bytes) -> Image.Image:
    """Decodes in-memory Playwright PNG bytes to an RGBA Pillow image of size (WIDTH, HEIGHT)."""
    img = Image.open(io.BytesIO(png_bytes)).convert("RGBA")
    if img.size != (WIDTH, HEIGHT):
        img = img.resize((WIDTH, HEIGHT), Image.Resampling.LANCZOS)
    return img


def _build_criteria_icon_html(crit: dict, elem_id: str) -> str:
    if crit.get("badge_path") and os.path.exists(crit["badge_path"]):
        badge_b64 = img_to_base64(crit["badge_path"])
        return f'<img class="club-logo" id="{elem_id}" src="{badge_b64}">'
    emoji = crit.get("emoji") or "⚽"
    return f'<div class="crit-emoji">{emoji}</div>'


def _localized_statement(puzzle, en_col: str, es_col: str, norm_lang: str) -> str:
    en_val = str(puzzle[en_col]).strip()
    if norm_lang == "es" and es_col in puzzle.index:
        raw_es = puzzle[es_col]
        if pd.notna(raw_es) and str(raw_es).strip():
            return str(raw_es).strip()
    return en_val


async def render_video(
    game_day: int = 2,
    output_mp4: str | None = None,
    lang: str = "en",
    audio_path: str | None = None,
) -> str:
    norm_lang = normalize_lang(lang)
    df = pd.read_csv(os.path.join(BASE_DIR, "daily_this_and_that_games.csv"))
    puzzle = select_puzzle_row(df, game_day)

    stmt_a_en = str(puzzle["statement_a"]).strip()
    stmt_b_en = str(puzzle["statement_b"]).strip()
    stmt_a = _localized_statement(puzzle, "statement_a", "statement_a_es", norm_lang)
    stmt_b = _localized_statement(puzzle, "statement_b", "statement_b_es", norm_lang)
    raw_details = json.loads(puzzle["answer_details"])

    players = raw_details[:6]
    player_count = len(players)
    layouts = get_slot_layouts(player_count)

    print(
        f"🎬 Rendering Video for Day {game_day} [{norm_lang.upper()}]: "
        f"{stmt_a} & {stmt_b} ({player_count} players)"
    )

    sil_b64 = img_to_base64(
        os.path.join(BASE_DIR, "assets", "players", "fifa_mystery_silhouette_cropped.png")
    )

    crit_a = resolve_criteria_info(stmt_a, lang=norm_lang)
    crit_b = resolve_criteria_info(stmt_b, lang=norm_lang)
    # Preserve English badge/emoji fallback if localized text lacked a direct match
    if norm_lang == "es":
        if not crit_a.get("badge_path") and crit_a.get("type") == "club":
            crit_a["badge_path"] = resolve_criteria_info(stmt_a_en, lang="en").get("badge_path")
        if not crit_b.get("badge_path") and crit_b.get("type") == "club":
            crit_b["badge_path"] = resolve_criteria_info(stmt_b_en, lang="en").get("badge_path")

    card_icon_a = _build_criteria_icon_html(crit_a, "crit-logo-a")
    card_icon_b = _build_criteria_icon_html(crit_b, "crit-logo-b")

    modes = ["both", "nat_only", "pos_only", "both", "nat_only", "pos_only"]
    reveal_schedule = get_reveal_schedule(player_count)
    prepared_players = []
    for i, p in enumerate(players):
        mode = modes[i % len(modes)]
        nat = p.get("nationality", "Unknown")
        flag = FLAG_EMOJIS.get(nat, "🌍")
        pos_short = format_position_pill(p.get("position", "Attack"), lang=norm_lang)
        raw_name = str(p.get("name", "")).strip()

        prepared_players.append(
            {
                "idx": i,
                "name": raw_name,
                "display_name": format_nameplate_text(raw_name),
                "top": layouts[i]["top"],
                "left": layouts[i]["left"],
                "mode": mode,
                "flag": flag,
                "pos": pos_short,
                "pair_group": i // 2,
                "reveal_time": reveal_schedule.get(i),
            }
        )

    lang_suffix = f"_{norm_lang}" if norm_lang in ("es", "pt") else ""
    final_out = output_mp4 or f"output_this_and_that_day_{game_day}{lang_suffix}.mp4"
    out_dir = os.path.dirname(os.path.abspath(final_out))
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)

    with tempfile.TemporaryDirectory(prefix="this_and_that_render_") as temp_dir:
        sfx_timeline, total_duration = build_this_and_that_timeline(player_count=player_count)
        total_frames = int(math.ceil(total_duration * FPS))

        music_bed = audio_path if (audio_path and os.path.exists(audio_path)) else None
        if music_bed is None:
            music_bed = select_audio_track(game_id="this_and_that")

        master_audio_wav = os.path.join(temp_dir, "master_audio.wav")
        print(f"🔊 Synthesizing audio track ({total_duration:.1f}s)...")
        build_audio_track(
            sfx_timeline,
            total_duration,
            master_audio_wav,
            music_bed_path=music_bed,
        )

        with open(os.path.join(BASE_DIR, "tight_header_stadium.html"), encoding="utf-8") as f:
            template_html = f.read()

        html = prepare_stadium_html(
            template_html,
            card_icon_a=card_icon_a,
            card_icon_b=card_icon_b,
            crit_a=crit_a,
            crit_b=crit_b,
            prepared_players=prepared_players,
            sil_b64=sil_b64,
            lang=norm_lang,
            base_dir=BASE_DIR,
        )

        temp_html = os.path.join(temp_dir, "index.html")
        with open(temp_html, "w", encoding="utf-8") as f:
            f.write(html)

        cmd = build_rawvideo_pipe_cmd(
            final_out,
            width=WIDTH,
            height=HEIGHT,
            fps=FPS,
            audio_input=master_audio_wav,
            input_pix_fmt="rgb24",
            loop_audio=False,
            faststart=True,
            preset="fast",
            crf=18,
            audio_bitrate="192k",
            loudnorm=True,
            ffmpeg_exe=FFMPEG_EXE,
        )

        print(
            f"🚀 Streaming {total_frames} frames ({total_duration:.1f}s @ {FPS}fps) via Playwright + rawvideo FFmpeg pipe..."
        )
        launch_kwargs: dict = {}
        custom_chrome = os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH")
        if custom_chrome:
            launch_kwargs["executable_path"] = custom_chrome
            launch_kwargs["args"] = ["--no-sandbox"]

        if async_playwright is None:
            raise ModuleNotFoundError(
                "playwright is required to render This & That video frames; install playwright to run render_video."
            )

        async with async_playwright() as p:
            browser = await p.chromium.launch(**launch_kwargs)
            try:
                page = await browser.new_page(viewport={"width": WIDTH, "height": HEIGHT})
                await page.goto(Path(temp_html).as_uri(), wait_until="networkidle")
                await verify_brand_fonts_loaded(page)

                prev_state = None
                last_base_frame: Image.Image | None = None
                screenshots_taken = 0
                frame_bytes_cache: dict[tuple, bytes] = {}

                with open_rawvideo_ffmpeg_pipe(cmd) as pipe_stdin:
                    for f_idx in range(total_frames):
                        state = compute_frame_visual_state(f_idx, prepared_players, fps=FPS)
                        if state != prev_state or last_base_frame is None:
                            await page.evaluate(f"window.setFrameState({f_idx})")
                            png_bytes = await page.screenshot(type="png")
                            last_base_frame = _decode_png_to_rgba(png_bytes)
                            prev_state = state
                            screenshots_taken += 1

                        frame_bytes = frame_bytes_cache.get(state)
                        if frame_bytes is None:
                            frame_bytes = last_base_frame.convert("RGB").tobytes()
                            frame_bytes_cache[state] = frame_bytes

                        pipe_stdin.write(frame_bytes)

                        if f_idx % 60 == 0:
                            print(
                                f"   Frame progress: {f_idx}/{total_frames} ({int(f_idx / total_frames * 100)}%)..."
                            )
            finally:
                await browser.close()

        print(
            f"✅ Streamed {total_frames} frames ({screenshots_taken} unique visual states, "
            f"{len(frame_bytes_cache)} cached composites) to: {final_out}"
        )

    return final_out


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument("--day", type=int, default=2)
    parser.add_argument("--output", type=str, default="test_animated_this_and_that_tight.mp4")
    parser.add_argument("--lang", type=str, choices=["en", "es", "pt"], default="en")
    parser.add_argument("--audio", type=str, default=None, help="Path to custom music WAV bed")
    args = parser.parse_args()

    asyncio.run(
        render_video(
            game_day=args.day, output_mp4=args.output, lang=args.lang, audio_path=args.audio
        )
    )
