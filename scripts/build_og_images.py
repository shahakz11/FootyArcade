#!/usr/bin/env python3
"""
scripts/build_og_images.py — Deterministic Bilingual Open Graph Card Generator
==============================================================================
Generates 34 localized 1200x630 PNG social preview cards under assets/og/:
  - default-en.png, default-es.png
  - game-{mode_id}-en.png, game-{mode_id}-es.png (all 12 live modes)
  - hub-leagues-{en,es}.png
  - hub-guides-{en,es}.png
  - hub-trivia-{en,es}.png
  - hub-answers-{en,es}.png

Committed directly to assets/og/ so .github/workflows/deploy.yml can stage and
serve them without installing Pillow in the stdlib-only compile_and_stage job.
Target file size: < 150 KB per PNG.
"""

from __future__ import annotations

import json
import textwrap
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT_DIR = Path(__file__).resolve().parent.parent
ASSETS_DIR = ROOT_DIR / "assets"
WIDTH = 1200
HEIGHT = 630

BG_HEX = "#070b0f"
SURFACE_HEX = "#0e151d"
WHITE = (245, 248, 252)
MUTED = (182, 194, 208)
DARK_TEXT = (7, 11, 15)


def _hex_to_rgb(hex_color: str) -> tuple[int, int, int]:
    cleaned = hex_color.lstrip("#")
    return tuple(int(cleaned[i : i + 2], 16) for i in (0, 2, 4))


def _blend(
    c1: tuple[int, int, int], c2: tuple[int, int, int], alpha: float
) -> tuple[int, int, int]:
    return tuple(int(c1[i] * (1.0 - alpha) + c2[i] * alpha) for i in range(3))


def _load_font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = (
        [
            ASSETS_DIR / "fonts" / "Arial-Bold.ttf",
            Path("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"),
            Path("/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"),
        ]
        if bold
        else [
            ASSETS_DIR / "fonts" / "Arial.ttf",
            Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"),
            Path("/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"),
        ]
    )
    for path in candidates:
        if path.exists():
            return ImageFont.truetype(str(path), size=size)
    return ImageFont.load_default()


def _load_header_logo() -> Image.Image | None:
    logo_path = ASSETS_DIR / "playmaker_header_logo.png"
    if not logo_path.exists():
        return None
    logo = Image.open(logo_path).convert("RGBA")
    target_h = 54
    target_w = int(round(logo.width * (target_h / logo.height)))
    return logo.resize((target_w, target_h), Image.Resampling.LANCZOS)


def _draw_background(accent_rgb: tuple[int, int, int]) -> Image.Image:
    bg_rgb = _hex_to_rgb(BG_HEX)
    img = Image.new("RGB", (WIDTH, HEIGHT), bg_rgb)
    draw = ImageDraw.Draw(img)

    # Subtle pitch grid lines
    grid_color = _blend(bg_rgb, accent_rgb, 0.06)
    for x in range(0, WIDTH, 48):
        draw.line([(x, 0), (x, HEIGHT)], fill=grid_color, width=1)
    for y in range(0, HEIGHT, 48):
        draw.line([(0, y), (WIDTH, y)], fill=grid_color, width=1)

    # Subtle radial stadium glow in top-right and bottom-left
    glow_layer = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    glow_draw = ImageDraw.Draw(glow_layer)
    for radius in range(420, 40, -35):
        alpha = int(18 * (1.0 - radius / 440.0))
        glow_draw.ellipse(
            [WIDTH - 240 - radius, 120 - radius, WIDTH - 240 + radius, 120 + radius],
            fill=(*accent_rgb, max(2, alpha)),
        )
    for radius in range(320, 40, -40):
        alpha = int(12 * (1.0 - radius / 340.0))
        glow_draw.ellipse(
            [180 - radius, HEIGHT - 80 - radius, 180 + radius, HEIGHT - 80 + radius],
            fill=(*accent_rgb, max(2, alpha)),
        )

    # Pitch center circle motif on right side
    circle_color = (*accent_rgb, 34)
    glow_draw.ellipse([WIDTH - 340, 145, WIDTH + 20, 505], outline=circle_color, width=3)
    glow_draw.ellipse([WIDTH - 172, 313, WIDTH - 148, 337], fill=(*accent_rgb, 55))
    glow_draw.line([(WIDTH - 160, 44), (WIDTH - 160, HEIGHT - 44)], fill=(*accent_rgb, 26), width=2)

    img = Image.alpha_composite(img.convert("RGBA"), glow_layer).convert("RGB")
    draw = ImageDraw.Draw(img)

    # Outer neon HUD frame
    frame_dim = _blend(bg_rgb, accent_rgb, 0.42)
    draw.rounded_rectangle(
        [24, 24, WIDTH - 24, HEIGHT - 24],
        radius=22,
        outline=frame_dim,
        width=2,
    )

    # Bright corner accent brackets
    bracket = 42
    for x0, y0, dx, dy in (
        (24, 24, 1, 1),
        (WIDTH - 24, 24, -1, 1),
        (24, HEIGHT - 24, 1, -1),
        (WIDTH - 24, HEIGHT - 24, -1, -1),
    ):
        draw.line([(x0, y0 + dy * 18), (x0, y0 + dy * (18 + bracket))], fill=accent_rgb, width=4)
        draw.line([(x0 + dx * 18, y0), (x0 + dx * (18 + bracket), y0)], fill=accent_rgb, width=4)

    # Bottom accent bar
    draw.rectangle([68, HEIGHT - 32, 320, HEIGHT - 24], fill=accent_rgb)
    return img


def _fit_title_font(draw: ImageDraw.ImageDraw, title: str, max_width: int) -> ImageFont.ImageFont:
    for size in (74, 68, 62, 56, 50, 44):
        font = _load_font(size, bold=True)
        bbox = draw.textbbox((0, 0), title, font=font)
        if (bbox[2] - bbox[0]) <= max_width:
            return font
    return _load_font(42, bold=True)


def render_og_card(
    *,
    title: str,
    subtitle: str,
    badge: str,
    chips: list[str],
    cta: str,
    accent_hex: str,
    domain_label: str,
    out_path: Path,
    logo: Image.Image | None = None,
) -> Path:
    accent_rgb = _hex_to_rgb(accent_hex)
    bg_rgb = _hex_to_rgb(BG_HEX)
    surface_rgb = _hex_to_rgb(SURFACE_HEX)

    img = _draw_background(accent_rgb)
    draw = ImageDraw.Draw(img)

    # Top header bar: Playmaker logo (left) + badge pill (right)
    if logo is not None:
        img.paste(logo, (68, 58), logo)
    else:
        brand_font = _load_font(36, bold=True)
        draw.text((68, 64), "PLAYMAKER", fill=accent_rgb, font=brand_font)

    badge_font = _load_font(20, bold=True)
    badge_text = badge.upper()
    b_box = draw.textbbox((0, 0), badge_text, font=badge_font)
    b_w = b_box[2] - b_box[0]
    b_h = b_box[3] - b_box[1]
    pill_x1 = WIDTH - 68
    pill_x0 = pill_x1 - (b_w + 40)
    pill_y0 = 64
    pill_y1 = pill_y0 + b_h + 22
    draw.rounded_rectangle(
        [pill_x0, pill_y0, pill_x1, pill_y1],
        radius=20,
        fill=_blend(surface_rgb, accent_rgb, 0.16),
        outline=_blend(bg_rgb, accent_rgb, 0.65),
        width=2,
    )
    draw.text((pill_x0 + 20, pill_y0 + 9), badge_text, fill=accent_rgb, font=badge_font)

    # Subtle divider line
    draw.line([(68, 140), (WIDTH - 68, 140)], fill=_blend(bg_rgb, WHITE, 0.10), width=1)

    # Main content block with left neon bar
    bar_top = 182
    draw.rounded_rectangle([68, bar_top, 78, bar_top + 218], radius=5, fill=accent_rgb)

    title_upper = title.upper()
    title_font = _fit_title_font(draw, title_upper, max_width=980)
    draw.text((104, bar_top - 4), title_upper, fill=WHITE, font=title_font)

    # Subtitle wrapped cleanly to max 2 lines (wider measure so full taglines fit)
    sub_font = _load_font(27, bold=False)
    wrapped = textwrap.wrap(subtitle, width=66)[:2]
    sub_y = bar_top + 98
    for line in wrapped:
        draw.text((104, sub_y), line, fill=MUTED, font=sub_font)
        sub_y += 40

    # Feature chips row
    chip_font = _load_font(19, bold=True)
    chip_x = 104
    chip_y = 436
    for chip in chips:
        c_box = draw.textbbox((0, 0), chip, font=chip_font)
        c_w = c_box[2] - c_box[0]
        c_h = c_box[3] - c_box[1]
        draw.rounded_rectangle(
            [chip_x, chip_y, chip_x + c_w + 28, chip_y + c_h + 18],
            radius=12,
            fill=_blend(surface_rgb, WHITE, 0.05),
            outline=_blend(bg_rgb, WHITE, 0.18),
            width=1,
        )
        draw.text((chip_x + 14, chip_y + 7), chip, fill=WHITE, font=chip_font)
        chip_x += c_w + 42

    # Bottom footer row: domain (left) + CTA button (right)
    domain_font = _load_font(22, bold=True)
    draw.text((68, 532), domain_label, fill=_blend(bg_rgb, WHITE, 0.65), font=domain_font)

    cta_font = _load_font(24, bold=True)
    cta_text = cta.upper()
    cta_box = draw.textbbox((0, 0), cta_text, font=cta_font)
    cta_w = cta_box[2] - cta_box[0]
    cta_h = cta_box[3] - cta_box[1]
    btn_x1 = WIDTH - 68
    btn_x0 = btn_x1 - (cta_w + 56)
    btn_y0 = 514
    btn_y1 = btn_y0 + cta_h + 28
    draw.rounded_rectangle(
        [btn_x0, btn_y0, btn_x1, btn_y1],
        radius=16,
        fill=accent_rgb,
    )
    draw.text((btn_x0 + 28, btn_y0 + 12), cta_text, fill=DARK_TEXT, font=cta_font)

    # Quantize to compact 48-color adaptive palette (no dither) for crisp dark-UI typography under 150 KB
    quantized = img.quantize(colors=48, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    quantized.save(out_path, format="PNG", optimize=True, compress_level=9)
    return out_path


_DANGLING_WORDS = {
    "a",
    "an",
    "and",
    "by",
    "con",
    "de",
    "del",
    "el",
    "en",
    "for",
    "from",
    "in",
    "la",
    "las",
    "los",
    "o",
    "of",
    "on",
    "or",
    "para",
    "por",
    "the",
    "to",
    "with",
    "y",
}


def _clean_tagline(text: str, max_len: int = 126) -> str:
    cleaned = " ".join(str(text).split())
    if len(cleaned) <= max_len:
        return cleaned
    trimmed = cleaned[: max_len - 1].rsplit(" ", 1)[0].rstrip(",;:-")
    words = trimmed.split()
    while words and words[-1].lower().strip(",;:-") in _DANGLING_WORDS:
        words.pop()
    result = " ".join(words).rstrip(",;:-.")
    return f"{result}."


def generate_all_og_images(root_dir: Path = ROOT_DIR) -> list[Path]:
    games_path = root_dir / "games.json"
    with open(games_path, encoding="utf-8") as f:
        all_games = json.load(f)
    live_games = [g for g in all_games if g.get("status") != "coming_soon"]
    mode_count = len(live_games)

    og_dir = root_dir / "assets" / "og"
    logo = _load_header_logo()
    written: list[Path] = []

    en_chips = ["FREE · NO SIGN-UP", "RESETS 00:00 UTC", "TRANSFERMARKT DATA"]
    es_chips = ["GRATIS · SIN REGISTRO", "REINICIO 00:00 UTC", "DATOS TRANSFERMARKT"]
    pt_chips = ["GRÁTIS · SEM CADASTRO", "REINICIA 00:00 UTC", "DADOS TRANSFERMARKT"]

    # 1. Default EN, ES & PT cards (homepages & trust/legal pages)
    written.append(
        render_og_card(
            title="Daily Football Trivia",
            subtitle=f"{mode_count} free daily browser football puzzles: transfers, careers, teammates, lineups & top scorers.",
            badge="DAILY ARCADE · EN",
            chips=en_chips,
            cta="PLAY NOW →",
            accent_hex="#39ff14",
            domain_label="playmaker.best",
            out_path=og_dir / "default-en.png",
            logo=logo,
        )
    )
    written.append(
        render_og_card(
            title="Trivia Diaria de Fútbol",
            subtitle=f"{mode_count} juegos diarios gratis de fútbol: fichajes, trayectorias, compañeros, onces y goleadores.",
            badge="ARCADE DIARIO · ES",
            chips=es_chips,
            cta="JUGAR AHORA →",
            accent_hex="#39ff14",
            domain_label="playmaker.best/es/",
            out_path=og_dir / "default-es.png",
            logo=logo,
        )
    )
    written.append(
        render_og_card(
            title="Trivia Diária de Futebol",
            subtitle=f"{mode_count} jogos diários grátis de futebol em português: transferências, carreiras, artilheiros, escalações e Passaporte FC.",
            badge="ARCADE DIÁRIO · PT-BR",
            chips=pt_chips,
            cta="JOGAR AGORA →",
            accent_hex="#39ff14",
            domain_label="playmaker.best/pt/",
            out_path=og_dir / "default-pt.png",
            logo=logo,
        )
    )

    pt_pilot_games = {
        "top_transfers": (
            "Top Transferências",
            "Adivinhe as 10 contratações mais caras da história de um clube ou seleção com dados do Transfermarkt.",
        ),
        "transfer_destination": (
            "Destino da Transferência",
            "Acerte a trajetória completa de um craque clube a clube em ordem cronológica inversa.",
        ),
        "top_scorers": (
            "Artilheiros",
            "Adivinhe os 10 maiores artilheiros das principais ligas e torneios desde 2012.",
        ),
        "club_connect": (
            "Conexão de Clubes",
            "Cinco jogadores contratados pelo mesmo clube misterioso. Adivinhe o clube antes das 5 pistas.",
        ),
        "player_chain": (
            "Cadeia de Jogadores",
            "Adivinhe o Jogador Misterioso do Dia conectando uma cadeia progressiva de clubes de carreira.",
        ),
        "played_with": (
            "Jogou Com",
            "Cinco companheiros revelados por jogos juntos do 20º ao #1. Descubra o craque misterioso.",
        ),
        "passport_fc": (
            "Passaporte FC",
            "Complete 4 níveis de nacionalidades verificadas por um clube gigante do futebol mundial.",
        ),
        "this_and_that": (
            "Isso e Aquilo",
            "Nomeie todos os jogadores que cumprem ambas as condições na grade diária de futebol.",
        ),
        "anyone_but": (
            "Qualquer Um Menos",
            "Trivia inversa: preencha 3 tabelas de critérios evitando sempre o craque excluído do dia.",
        ),
        "linem_up": (
            "Escalação",
            "Monte os 11 titulares de partidas clássicas da Liga dos Campeões, Copas e grandes ligas.",
        ),
        "teammates": (
            "Companheiros",
            "Identifique 10 companheiros do craque do dia por retratos oficiais e clubes compartilhados.",
        ),
        "more_or_less": (
            "Mais ou Menos",
            "Compare valores de transferência, gols e marcas de carreira no desafio diário de futebol.",
        ),
        "footy_grid": (
            "Grade Futebol",
            "Complete a grade 3x3 de futebol em 9 palpites com jogadores únicos ou jogue 3 em linha.",
        ),
        "career_flight": (
            "Voo de Carreira",
            "Siga a rota de voo no mapa-múndi e adivinhe o jogador misterioso em 5 vidas.",
        ),
    }

    # 2. All 12 live game modes in EN, ES & PT-BR
    for g in live_games:
        gid = g["id"]
        accent = g.get("accentHex") or "#39ff14"
        written.append(
            render_og_card(
                title=g["name"],
                subtitle=_clean_tagline(g.get("description") or g.get("geoSummary") or ""),
                badge="DAILY GAME MODE · EN",
                chips=en_chips,
                cta="PLAY TODAY →",
                accent_hex=accent,
                domain_label=f"playmaker.best/games/{gid}.html",
                out_path=og_dir / f"game-{gid}-en.png",
                logo=logo,
            )
        )
        written.append(
            render_og_card(
                title=g["name_es"],
                subtitle=_clean_tagline(g.get("description_es") or g.get("geoSummary_es") or ""),
                badge="MODO DIARIO · ES",
                chips=es_chips,
                cta="JUGAR HOY →",
                accent_hex=accent,
                domain_label=f"playmaker.best/es/games/{gid}.html",
                out_path=og_dir / f"game-{gid}-es.png",
                logo=logo,
            )
        )
        if gid in pt_pilot_games:
            pt_title, pt_sub = pt_pilot_games[gid]
            written.append(
                render_og_card(
                    title=pt_title,
                    subtitle=_clean_tagline(pt_sub),
                    badge="MODO DIÁRIO · PT-BR",
                    chips=pt_chips,
                    cta="JOGAR HOJE →",
                    accent_hex=accent,
                    domain_label=f"playmaker.best/pt/games/{gid}.html",
                    out_path=og_dir / f"game-{gid}-pt.png",
                    logo=logo,
                )
            )

    # 3. Hub category cards (leagues, guides, trivia, answers) in EN & ES
    hub_specs = [
        (
            "leagues",
            "#00f0ff",
            "League Trivia Hubs",
            "Premier League, La Liga, Champions League, Serie A, Bundesliga, Ligue 1 & World Cup quizzes.",
            "LEAGUE HUBS · EN",
            "EXPLORE HUBS →",
            "playmaker.best/leagues/",
            "Hubs de Ligas de Fútbol",
            "Quizzes diarios de Premier League, LaLiga, Champions League, Serie A, Bundesliga, Ligue 1 y Mundial.",
            "HUBS DE LIGAS · ES",
            "VER LIGAS →",
            "playmaker.best/es/ligas/",
        ),
        (
            "guides",
            "#a3e635",
            "Strategy Guides & Rules",
            f"How-to-play playbooks, transfer fact-checks, and winning strategies across all {mode_count} daily modes.",
            "PLAYMAKER GUIDES · EN",
            "READ GUIDES →",
            "playmaker.best/guides/",
            "Guías y Estrategias",
            f"Reglas, verificación de fichajes y estrategias ganadoras para los {mode_count} modos diarios.",
            "GUÍAS PLAYMAKER · ES",
            "LEER GUÍAS →",
            "playmaker.best/es/guias/",
        ),
        (
            "trivia",
            "#f59e0b",
            "Football Trivia Bank",
            "60+ verified football trivia questions and answers across Easy, Medium, and Hard tiers.",
            "TRIVIA BANK · EN",
            "TEST YOUR IQ →",
            "playmaker.best/trivia/",
            "Banco de Trivia de Fútbol",
            "Más de 60 preguntas y respuestas verificadas de fútbol divididas en niveles Fácil, Medio y Difícil.",
            "BANCO DE TRIVIA · ES",
            "PONTE A PRUEBA →",
            "playmaker.best/es/trivia/",
        ),
        (
            "answers",
            "#c084fc",
            "Yesterday's Answers",
            "Spoiler-safe solutions for yesterday's daily puzzles plus a playable 7-day back-in-time archive.",
            "DAILY ANSWERS · EN",
            "VIEW ANSWERS →",
            "playmaker.best/answers/",
            "Respuestas de Ayer",
            "Soluciones sin spoilers de los retos de ayer y archivo jugable de los últimos 7 días.",
            "RESPUESTAS · ES",
            "VER RESPUESTAS →",
            "playmaker.best/es/respuestas/",
        ),
        (
            "clubs",
            "#f59e0b",
            "16 Club Football Trivia Hubs",
            "16 verified club hubs with Transfermarkt record transfers, Passport FC stamps & classic lineups.",
            "CLUB DIRECTORY · EN",
            "BROWSE CLUBS →",
            "playmaker.best/clubs/",
            "16 Hubs de Clubes de Fútbol",
            "16 hubs de clubes con fichajes récord de Transfermarkt, Pasaporte FC y onces históricos.",
            "DIRECTORIO CLUBES · ES",
            "VER CLUBES →",
            "playmaker.best/es/clubes/",
        ),
        (
            "nations",
            "#39ff14",
            "16 World Cup Nation Hubs",
            "All 8 FIFA World Cup champions plus 8 World Cup 2026 contenders backed by Transfermarkt.",
            "NATION DIRECTORY · EN",
            "BROWSE NATIONS →",
            "playmaker.best/nations/",
            "16 Selecciones del Mundial",
            "Las 8 campeonas del Mundial más 8 potencias rumbo al Mundial 2026 con datos Transfermarkt.",
            "SELECCIONES · ES",
            "VER SELECCIONES →",
            "playmaker.best/es/selecciones/",
        ),
        (
            "awards",
            "#f59e0b",
            "Awards & Honours Hubs",
            "Verified Ballon d'Or, UEFA Champions League (521) & FIFA World Cup (206) winner registries.",
            "HONOURS DIRECTORY · EN",
            "BROWSE HONOURS →",
            "playmaker.best/awards/",
            "Premios y Honores de Fútbol",
            "Registros verificados de Balón de Oro, Champions League (521) y Campeones del Mundial (206).",
            "PREMIOS · ES",
            "VER PREMIOS →",
            "playmaker.best/es/premios/",
        ),
    ]

    for (
        slug,
        accent,
        en_title,
        en_sub,
        en_badge,
        en_cta,
        en_domain,
        es_title,
        es_sub,
        es_badge,
        es_cta,
        es_domain,
    ) in hub_specs:
        written.append(
            render_og_card(
                title=en_title,
                subtitle=en_sub,
                badge=en_badge,
                chips=en_chips,
                cta=en_cta,
                accent_hex=accent,
                domain_label=en_domain,
                out_path=og_dir / f"hub-{slug}-en.png",
                logo=logo,
            )
        )
        written.append(
            render_og_card(
                title=es_title,
                subtitle=es_sub,
                badge=es_badge,
                chips=es_chips,
                cta=es_cta,
                accent_hex=accent,
                domain_label=es_domain,
                out_path=og_dir / f"hub-{slug}-es.png",
                logo=logo,
            )
        )

    # 4. Curated club, nation, Europa League & Ballon d'Or entity hub cards
    import sys

    if str(ROOT_DIR) not in sys.path:
        sys.path.insert(0, str(ROOT_DIR))
    from scripts.build_content_hubs import LATAM_LEAGUE_CONFIGS
    from scripts.build_entity_hubs import (
        CLUB_HUB_CONFIGS,
        NATION_HUB_CONFIGS,
        PT_ENTITY_COPY,
        SPECIAL_ENTITY_HUB_CONFIGS,
    )

    for club in CLUB_HUB_CONFIGS:
        slug = club["slug"]
        accent = club["accent"]
        written.append(
            render_og_card(
                title=f"{club['name_en']} Trivia Hub",
                subtitle=_clean_tagline(club["blurb_en"]),
                badge=f"CLUB HUB · {club['league_en'].upper()}",
                chips=[club["league_en"], "Transfermarkt EUR", "Lineups & Legends"],
                cta="EXPLORE CLUB →",
                accent_hex=accent,
                domain_label=f"playmaker.best{club['en_path']}",
                out_path=og_dir / f"club-{slug}-en.png",
                logo=logo,
            )
        )
        written.append(
            render_og_card(
                title=f"Hub de {club['name_es']}",
                subtitle=_clean_tagline(club["blurb_es"]),
                badge=f"HUB DE CLUB · {club['league_es'].upper()}",
                chips=[club["league_es"], "Transfermarkt EUR", "Onces y Leyendas"],
                cta="VER CLUB →",
                accent_hex=accent,
                domain_label=f"playmaker.best{club['es_path']}",
                out_path=og_dir / f"club-{slug}-es.png",
                logo=logo,
            )
        )

    for nation in NATION_HUB_CONFIGS:
        slug = nation["slug"]
        accent = nation["accent"]
        titles = nation["titles_count"]
        en_badge = f"WORLD CUP CHAMPION · {titles}★" if titles > 0 else "WORLD CUP 2026 CONTENDER"
        en_chip0 = f"{titles} World Cups" if titles > 0 else "World Cup 2026"
        es_badge = f"CAMPEONA MUNDIAL · {titles}★" if titles > 0 else "SELECCIÓN MUNDIALISTA · 2026"
        es_chip0 = f"{titles} Mundiales" if titles > 0 else "Mundial 2026"
        written.append(
            render_og_card(
                title=f"{nation['name_en']} World Cup Hub",
                subtitle=_clean_tagline(nation["blurb_en"]),
                badge=en_badge,
                chips=[en_chip0, "Transfermarkt EUR", "Verified Legends"],
                cta="EXPLORE NATION →",
                accent_hex=accent,
                domain_label=f"playmaker.best{nation['en_path']}",
                out_path=og_dir / f"nation-{slug}-en.png",
                logo=logo,
            )
        )
        written.append(
            render_og_card(
                title=f"Selección de {nation['name_es']}",
                subtitle=_clean_tagline(nation["blurb_es"]),
                badge=es_badge,
                chips=[es_chip0, "Transfermarkt EUR", "Leyendas"],
                cta="VER SELECCIÓN →",
                accent_hex=accent,
                domain_label=f"playmaker.best{nation['es_path']}",
                out_path=og_dir / f"nation-{slug}-es.png",
                logo=logo,
            )
        )

    for special in SPECIAL_ENTITY_HUB_CONFIGS:
        slug = special["slug"]
        accent = special["accent"]
        if slug == "europa-league":
            en_title = "UEFA Europa League Hub"
            es_title = "Hub de UEFA Europa League"
            en_badge = "EUROPEAN COMPETITION · 14 SEASONS"
            es_badge = "COMPETICIÓN EUROPEA · 14 TEMPORADAS"
            en_chips = ["140 Verified Scorers", "2012/13–2025/26", "Transfermarkt"]
            es_chips = ["140 Goleadores", "2012/13–2025/26", "Transfermarkt"]
            en_cta = "EXPLORE HUB →"
            es_cta = "VER HUB →"
            file_prefix = "league-europa-league"
        elif slug == "champions-league-winners":
            en_title = "Champions League Winners"
            es_title = "Ganadores de Champions"
            en_badge = "HONOURS REGISTRY · 521 WINNERS"
            es_badge = "PALMARÉS · 521 CAMPEONES"
            en_chips = ["521 UCL Winners", "Inline Quiz", "Wikidata & Transfermarkt"]
            es_chips = ["521 Campeones", "Reto Instantáneo", "Wikidata y Transfermarkt"]
            en_cta = "EXPLORE WINNERS →"
            es_cta = "VER PALMARÉS →"
            file_prefix = f"award-{slug}"
        elif slug == "world-cup-winners":
            en_title = "FIFA World Cup Winners"
            es_title = "Campeones del Mundial"
            en_badge = "HONOURS REGISTRY · 206 WINNERS"
            es_badge = "PALMARÉS · 206 CAMPEONES"
            en_chips = ["206 World Champions", "Inline Quiz", "Wikidata & Transfermarkt"]
            es_chips = ["206 Campeones", "Reto Instantáneo", "Wikidata y Transfermarkt"]
            en_cta = "EXPLORE WINNERS →"
            es_cta = "VER PALMARÉS →"
            file_prefix = f"award-{slug}"
        else:
            en_title = "Ballon d'Or Winners Hub"
            es_title = "Ganadores del Balón de Oro"
            en_badge = "HONOURS REGISTRY · 1956–2025"
            es_badge = "PALMARÉS · 1956–2025"
            en_chips = ["47 Resolved Legends", "1956–2025", "Wikidata & Transfermarkt"]
            es_chips = ["47 Leyendas", "1956–2025", "Wikidata y Transfermarkt"]
            en_cta = "EXPLORE WINNERS →"
            es_cta = "VER PALMARÉS →"
            file_prefix = f"award-{slug}"
        written.append(
            render_og_card(
                title=en_title,
                subtitle=_clean_tagline(special["blurb_en"]),
                badge=en_badge,
                chips=en_chips,
                cta=en_cta,
                accent_hex=accent,
                domain_label=f"playmaker.best{special['en_path']}",
                out_path=og_dir / f"{file_prefix}-en.png",
                logo=logo,
            )
        )
        written.append(
            render_og_card(
                title=es_title,
                subtitle=_clean_tagline(special["blurb_es"]),
                badge=es_badge,
                chips=es_chips,
                cta=es_cta,
                accent_hex=accent,
                domain_label=f"playmaker.best{special['es_path']}",
                out_path=og_dir / f"{file_prefix}-es.png",
                logo=logo,
            )
        )

    # 5. Lusophone PT-BR entity directory & hub cards (2 directory indexes + 5 clubs + 2 nations)
    written.append(
        render_og_card(
            title="Clubes de Futebol PT-BR",
            subtitle="Flamengo, Palmeiras, Benfica, FC Porto e Sporting CP com dados do Transfermarkt.",
            badge="DIRETÓRIO DE CLUBES · PT-BR",
            chips=["5 Clubes Verificados", "Transfermarkt EUR", "Passaporte FC"],
            cta="EXPLORAR CLUBES →",
            accent_hex="#f59e0b",
            domain_label="playmaker.best/pt/clubes/",
            out_path=og_dir / "hub-clubs-pt.png",
            logo=logo,
        )
    )
    written.append(
        render_og_card(
            title="Seleções em Português",
            subtitle="Seleção Brasileira (5★) e Seleção de Portugal com transferências recordes e lendas.",
            badge="SELEÇÕES · PT-BR",
            chips=["Brasil & Portugal", "Transfermarkt EUR", "Copa 2026"],
            cta="EXPLORAR SELEÇÕES →",
            accent_hex="#39ff14",
            domain_label="playmaker.best/pt/selecoes/",
            out_path=og_dir / "hub-nations-pt.png",
            logo=logo,
        )
    )

    for club in CLUB_HUB_CONFIGS:
        slug = club["slug"]
        if slug not in PT_ENTITY_COPY:
            continue
        pt_copy = PT_ENTITY_COPY[slug]
        written.append(
            render_og_card(
                title=f"Trivia do {pt_copy['name_pt']}",
                subtitle=_clean_tagline(pt_copy["blurb_pt"]),
                badge=f"HUB DE CLUBE · {pt_copy['league_pt'].upper()}",
                chips=[pt_copy["league_pt"], "Transfermarkt EUR", "Lendas & Passaporte FC"],
                cta="EXPLORAR CLUBE →",
                accent_hex=club["accent"],
                domain_label=f"playmaker.best{pt_copy['pt_path']}",
                out_path=og_dir / f"club-{slug}-pt.png",
                logo=logo,
            )
        )

    for nation in NATION_HUB_CONFIGS:
        slug = nation["slug"]
        if slug not in PT_ENTITY_COPY:
            continue
        pt_copy = PT_ENTITY_COPY[slug]
        titles = nation["titles_count"]
        pt_badge = f"CAMPEÃ MUNDIAL · {titles}★" if titles > 0 else "SELEÇÃO LUSÓFONA · 2026"
        pt_chip0 = f"{titles} Copas do Mundo" if titles > 0 else "Copa 2026"
        written.append(
            render_og_card(
                title=f"Seleção de {pt_copy['name_pt']}",
                subtitle=_clean_tagline(pt_copy["blurb_pt"]),
                badge=pt_badge,
                chips=[pt_chip0, "Transfermarkt EUR", "Lendas Verificadas"],
                cta="EXPLORAR SELEÇÃO →",
                accent_hex=nation["accent"],
                domain_label=f"playmaker.best{pt_copy['pt_path']}",
                out_path=og_dir / f"nation-{slug}-pt.png",
                logo=logo,
            )
        )

    # 6. Trilingual LatAm competition hub cards (Brasileirão Série A & Copa Libertadores)
    for cfg in LATAM_LEAGUE_CONFIGS:
        slug = cfg["slug"]
        accent = cfg.get("accent_hex") or cfg.get("accent") or "#39ff14"
        for lc, title_val, sub_val, badge_val, chips_val, cta_val, path_key in (
            (
                "en",
                f"{cfg['name_en']} Trivia Hub",
                cfg["hero_sub_en"],
                "SOUTH AMERICA HUB · EN",
                ["Transfermarkt EUR", "Verified Clubs", "Free Daily Modes"],
                "EXPLORE HUB →",
                "en_path",
            ),
            (
                "es",
                f"Hub de {cfg['name_es']}",
                cfg["hero_sub_es"],
                "HUB SUDAMÉRICA · ES",
                ["Transfermarkt EUR", "Clubes Verificados", "Modos Diarios"],
                "VER HUB →",
                "es_path",
            ),
            (
                "pt",
                f"Trivia {cfg['name_pt']}",
                cfg["hero_sub_pt"],
                "HUB AMÉRICA DO SUL · PT-BR",
                ["Transfermarkt EUR", "Clubes Verificados", "Jogos Diários"],
                "EXPLORAR HUB →",
                "pt_path",
            ),
        ):
            written.append(
                render_og_card(
                    title=title_val,
                    subtitle=_clean_tagline(sub_val),
                    badge=badge_val,
                    chips=chips_val,
                    cta=cta_val,
                    accent_hex=accent,
                    domain_label=f"playmaker.best{cfg[path_key]}",
                    out_path=og_dir / f"league-{slug}-{lc}.png",
                    logo=logo,
                )
            )

    return written


def main() -> None:
    written = generate_all_og_images(ROOT_DIR)
    max_kb = max(p.stat().st_size for p in written) / 1024.0
    total_kb = sum(p.stat().st_size for p in written) / 1024.0
    print(
        f"✓ Generated {len(written)} bilingual 1200x630 OG cards in assets/og/ "
        f"(max={max_kb:.1f} KB, total={total_kb:.1f} KB)"
    )


if __name__ == "__main__":
    main()
