#!/usr/bin/env python3
"""
Playmaker "This & That" 3D Animated Video Generator (Production V5).
- Loads bundled Pitch Neon OFL fonts (Anton, Space Grotesk, Archivo Narrow) via <base href>
- Single-pass rawvideo (rgb24) FFmpeg pipe with CRF 18, yuv420p, +faststart, AAC 192k, loudnorm
- Bilingual EN/ES UI copy, narration TTS with dynamic ducking, and burned-in safe-zone captions
- 1080x1920 vertical social safe-zone compliant header, caption pill, and footer CTA
- 3 pairs drop in (1.2s, 2.6s, 4.0s) with whoosh SFX and tension ticking countdown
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
from narration_tts import (
    DEFAULT_MIN_CUE_GAP_SEC,
    generate_narration_audio_track_from_cues,
    get_game_voice_script,
    pre_synthesize_voice_script,
    schedule_cue_placements,
)
from scripts.alias_utils import normalize_text
from scripts.audio_manager import select_audio_track
from scripts.brand_tokens import (
    FRAME_HEIGHT,
    FRAME_WIDTH,
    SAFE_BOTTOM,
    SAFE_LEFT,
    SAFE_RIGHT,
    SAFE_TOP,
)
from scripts.render_helpers import (
    DEFAULT_CAPTION_SAFE_X,
    FFMPEG_EXE,
    build_rawvideo_pipe_cmd,
    draw_caption_overlay,
    get_active_caption_text,
    open_rawvideo_ffmpeg_pipe,
)

WIDTH = FRAME_WIDTH
HEIGHT = FRAME_HEIGHT
FPS = 30
DURATION_SEC = 9.0
TOTAL_FRAMES = int(DURATION_SEC * FPS)
OUTRO_TAIL_BUFFER_SEC = 0.6

# Positioned cleanly above .broadcast-footer (y ~ 1384..1500) and strictly inside SAFE_TOP..SAFE_BOTTOM
CAPTION_SAFE_Y: tuple[int, int] = (1220, 1368)
assert SAFE_TOP <= CAPTION_SAFE_Y[0] < CAPTION_SAFE_Y[1] <= SAFE_BOTTOM
assert SAFE_LEFT <= DEFAULT_CAPTION_SAFE_X[0] < DEFAULT_CAPTION_SAFE_X[1] <= SAFE_RIGHT

EXPECTED_BRAND_FONT_FACES: tuple[tuple[str, str], ...] = (
    ("Anton", "400"),
    ("Space Grotesk", "400"),
    ("Space Grotesk", "700"),
    ("Archivo Narrow", "400"),
    ("Archivo Narrow", "700"),
)

UI_COPY: dict[str, dict[str, str]] = {
    "en": {
        "header_prompt": "CAN YOU NAME THE PLAYERS WHO MATCH BOTH?",
        "footer_cta_text": "💬 DROP THE NAMES IN THE COMMENTS 👇",
        "footer_btn_text": "PLAY FULL PUZZLE AT PLAYMAKER.BEST ⚽",
    },
    "es": {
        "header_prompt": "¿PUEDES NOMBRAR A LOS JUGADORES QUE CUMPLEN AMBAS?",
        "footer_cta_text": "💬 DEJA LOS NOMBRES EN COMENTARIOS 👇",
        "footer_btn_text": "JUEGA EL RETO EN PLAYMAKER.BEST ⚽",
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
    ("whoosh", 1.2),
    ("whoosh", 2.6),
    ("whoosh", 4.0),
    ("tick_3", 5.0),
    ("tick_2", 6.0),
    ("tick_1", 7.0),
    ("tick_go", 8.0),
]

NATION_ES_NAMES = {
    "England": "Inglaterra",
    "France": "Francia",
    "Argentina": "Argentina",
    "Portugal": "Portugal",
    "Brazil": "Brasil",
    "Germany": "Alemania",
    "Spain": "España",
    "Italy": "Italia",
    "Netherlands": "Países Bajos",
    "Belgium": "Bélgica",
    "Uruguay": "Uruguay",
    "Nigeria": "Nigeria",
    "Switzerland": "Suiza",
    "Ireland": "Irlanda",
    "Sweden": "Suecia",
    "Mexico": "México",
    "Norway": "Noruega",
    "Poland": "Polonia",
    "Colombia": "Colombia",
    "Chile": "Chile",
    "Denmark": "Dinamarca",
    "Serbia": "Serbia",
    "Wales": "Gales",
    "Croatia": "Croacia",
    "Scotland": "Escocia",
    "Morocco": "Marruecos",
    "Senegal": "Senegal",
    "Egypt": "Egipto",
    "Japan": "Japón",
    "South Korea": "Corea del Sur",
    "United States": "Estados Unidos",
    "Algeria": "Argelia",
    "Cameroon": "Camerún",
    "Ghana": "Ghana",
    "Ivory Coast": "Costa de Marfil",
    "Turkey": "Turquía",
    "Austria": "Austria",
    "Czech Republic": "República Checa",
    "Ukraine": "Ucrania",
    "Peru": "Perú",
    "Ecuador": "Ecuador",
}


def normalize_lang(lang: str | None = "en") -> str:
    """Normalizes requested language code to 'en' or 'es'."""
    return "es" if str(lang or "en").strip().lower() == "es" else "en"


def format_position_pill(position: str | None, lang: str = "en") -> str:
    """Returns localized 3-letter position pill (FWD/MID/DEF for EN, DEL/MED/DEF for ES)."""
    norm_lang = normalize_lang(lang)
    pos = str(position or "").strip()
    if norm_lang == "es":
        if pos == "Attack":
            return "DEL"
        if pos == "Midfield":
            return "MED"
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
        display_nat = NATION_ES_NAMES.get(nat, nat) if norm_lang == "es" else nat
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
            {"top": 22, "left": 30},
            {"top": 22, "left": 70},
            {"top": 49, "left": 25},
            {"top": 49, "left": 75},
            {"top": 78, "left": 28},
            {"top": 78, "left": 72},
        ]


def compute_frame_visual_state(
    frame_idx: int, prepared_players: list[dict], fps: int = FPS
) -> tuple:
    """Computes the deterministic visual state for frame_idx matching window.setFrameState."""
    time_sec = frame_idx / fps
    state = []
    for p in prepared_players:
        drop_time = 1.2 + p["pair_group"] * 1.4
        if time_sec < drop_time:
            state.append(("0", "0.1"))
        else:
            anim_progress = min(1.0, (time_sec - drop_time) / 0.35)
            scale = 0.1 + 0.9 * math.sin(anim_progress * math.pi / 2)
            state.append(("1", f"{scale:.3f}"))
    return tuple(state)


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

    html = inject_base_href(template_html, base_dir=base_dir)
    html = html.replace("{html_lang}", norm_lang)
    html = html.replace('<html lang="en">', f'<html lang="{norm_lang}">', 1)
    html = html.replace("{header_prompt}", copy["header_prompt"])
    html = html.replace("{connector_and}", "Y" if norm_lang == "es" else "&")
    html = html.replace("{footer_cta_text}", copy["footer_cta_text"])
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
      const pitch = document.querySelector('.pitch-turf');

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
          : `<span class="badge-pill badge-locked">🔒</span>`;

        let rightBadge = (p.mode === 'nat_only' || p.mode === 'both')
          ? `<span class="badge-pill badge-flag">${{p.flag}}</span>`
          : `<span class="badge-pill badge-locked">🔒</span>`;

        slot.innerHTML = `
          <img class="sil-img" src="${{silB64}}" alt="Sil">
          <div class="clue-row">
            ${{leftBadge}}
            ${{rightBadge}}
          </div>
          <div class="nameplate">???</div>
        `;
        pitch.appendChild(slot);
      }});

      window.setFrameState = function(frameIdx) {{
        const fps = {FPS};
        const timeSec = frameIdx / fps;

        playersData.forEach(p => {{
          const slot = document.getElementById('slot-' + p.idx);
          if (!slot) return;
          const dropTime = 1.2 + p.pair_group * 1.4;

          if (timeSec < dropTime) {{
            slot.style.opacity = '0';
            slot.style.transform = 'translate(-50%, -50%) scale(0.1)';
          }} else {{
            const animProgress = Math.min(1.0, (timeSec - dropTime) / 0.35);
            const scale = 0.1 + 0.9 * Math.sin(animProgress * Math.PI / 2);
            slot.style.opacity = '1';
            slot.style.transform = 'translate(-50%, -50%) scale(' + scale.toFixed(3) + ')';
          }}
        }});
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
    cues: dict | None,
    min_gap_sec: float = DEFAULT_MIN_CUE_GAP_SEC,
    tail_buffer_sec: float = OUTRO_TAIL_BUFFER_SEC,
) -> tuple[list[tuple[str, float]], list[tuple[str, float]], list[dict], float]:
    """
    Schedules voice cues without overlap and dynamically extends total_duration so the
    outro cue finishes cleanly before video end.
    Returns (cue_timeline, sfx_timeline, resolved_schedule, total_duration).
    """
    cues_map = cues or {}
    requested_cues = []

    def _add_cue(key: str, requested_start: float) -> None:
        info = cues_map.get(key)
        if not info:
            return
        dur = float(info.get("duration", 0.0))
        if dur <= 0:
            dur = 2.0
        requested_cues.append(
            {
                "key": key,
                "text": info.get("text", ""),
                "wav_path": info.get("wav_path"),
                "requested_start": float(requested_start),
                "duration": dur,
            }
        )

    _add_cue("intro", 0.2)
    _add_cue("clue_1", 1.3)
    _add_cue("clue_2", 2.8)
    _add_cue("cliffhanger", 4.8)
    _add_cue("outro", 7.4)

    resolved_schedule = schedule_cue_placements(requested_cues, min_gap_sec=min_gap_sec)
    max_cue_end = max((entry["end"] for entry in resolved_schedule), default=0.0)
    tail_buf = max(0.2, float(tail_buffer_sec))
    total_duration = max(
        DURATION_SEC,
        math.ceil((max_cue_end + tail_buf) * 10.0) / 10.0,
    )
    cue_timeline = [
        (entry["wav_path"], entry["start"]) for entry in resolved_schedule if entry.get("wav_path")
    ]
    sfx_timeline = list(DEFAULT_SOUND_EVENTS)
    return cue_timeline, sfx_timeline, resolved_schedule, total_duration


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
    prepared_players = []
    for i, p in enumerate(players):
        mode = modes[i % len(modes)]
        nat = p.get("nationality", "Unknown")
        flag = FLAG_EMOJIS.get(nat, "🌍")
        pos_short = format_position_pill(p.get("position", "Attack"), lang=norm_lang)

        prepared_players.append(
            {
                "idx": i,
                "top": layouts[i]["top"],
                "left": layouts[i]["left"],
                "mode": mode,
                "flag": flag,
                "pos": pos_short,
                "pair_group": i // 2,
            }
        )

    lang_suffix = "_es" if norm_lang == "es" else ""
    final_out = output_mp4 or f"output_this_and_that_day_{game_day}{lang_suffix}.mp4"
    out_dir = os.path.dirname(os.path.abspath(final_out))
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)

    connector_word = "y" if norm_lang == "es" else "and"
    voice_script = get_game_voice_script(
        "this_and_that",
        target_name=f"{stmt_a} {connector_word} {stmt_b}",
        extra_data={"statement_a": stmt_a, "statement_b": stmt_b},
        lang=norm_lang,
    )

    with tempfile.TemporaryDirectory(prefix="this_and_that_render_") as temp_dir:
        print("🎙️ Pre-synthesizing voice cues...")
        try:
            cues = await pre_synthesize_voice_script(voice_script, temp_dir, lang=norm_lang)
        except Exception as exc:
            print(f"⚠️ Voiceover TTS unavailable ({exc}); continuing with SFX-only render.")
            cues = {}

        cue_timeline, sfx_timeline, resolved_schedule, total_duration = (
            build_this_and_that_timeline(cues)
        )
        total_frames = int(math.ceil(total_duration * FPS))

        voice_wav = None
        if cue_timeline:
            voice_wav_path = os.path.join(temp_dir, "master_voice.wav")
            try:
                voice_wav = generate_narration_audio_track_from_cues(
                    cue_timeline, total_duration, voice_wav_path
                )
            except Exception as exc:
                print(f"⚠️ Failed to assemble narration WAV ({exc}); falling back to SFX-only.")
                voice_wav = None

        music_bed = audio_path if (audio_path and os.path.exists(audio_path)) else None
        if music_bed is None:
            music_bed = select_audio_track(game_id="this_and_that")

        master_audio_wav = os.path.join(temp_dir, "master_audio.wav")
        print(f"🔊 Synthesizing audio track ({total_duration:.1f}s)...")
        build_audio_track(
            sfx_timeline,
            total_duration,
            master_audio_wav,
            voice_wav_path=voice_wav,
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
                caption_cache: dict = {}
                frame_bytes_cache: dict[tuple, bytes] = {}

                with open_rawvideo_ffmpeg_pipe(cmd) as pipe_stdin:
                    for f_idx in range(total_frames):
                        t_sec = f_idx / FPS
                        state = compute_frame_visual_state(f_idx, prepared_players, fps=FPS)
                        if state != prev_state or last_base_frame is None:
                            await page.evaluate(f"window.setFrameState({f_idx})")
                            png_bytes = await page.screenshot(type="png")
                            last_base_frame = _decode_png_to_rgba(png_bytes)
                            prev_state = state
                            screenshots_taken += 1

                        active_caption = get_active_caption_text(resolved_schedule, t_sec)
                        cache_key = (state, active_caption)
                        frame_bytes = frame_bytes_cache.get(cache_key)
                        if frame_bytes is None:
                            if active_caption:
                                composed = draw_caption_overlay(
                                    last_base_frame.copy(),
                                    active_caption,
                                    cache=caption_cache,
                                    safe_x=DEFAULT_CAPTION_SAFE_X,
                                    safe_y=CAPTION_SAFE_Y,
                                    base_dir=BASE_DIR,
                                )
                                frame_bytes = composed.convert("RGB").tobytes()
                            else:
                                frame_bytes = last_base_frame.convert("RGB").tobytes()
                            frame_bytes_cache[cache_key] = frame_bytes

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
    parser.add_argument("--lang", type=str, choices=["en", "es"], default="en")
    parser.add_argument("--audio", type=str, default=None, help="Path to custom music WAV bed")
    args = parser.parse_args()

    asyncio.run(
        render_video(
            game_day=args.day, output_mp4=args.output, lang=args.lang, audio_path=args.audio
        )
    )
