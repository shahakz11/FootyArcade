#!/usr/bin/env python3
"""
scripts/league_mode_expansion_data.py — Wave 1 & Wave 2 League-Mode Expansion
==============================================================================
Provides Transfermarkt-grounded record tables, localized tactics, unique FAQs,
HowTo steps, verified factoids, and the automated anti-thin-page quality gate
for the 42 newly promoted League x Mode packs across all 7 competitions:

  Wave 1 (21 EN + 21 ES):
    - transfer_destination  (EN: transfer-destination / ES: destino-de-fichaje)
    - played_with           (EN: played-with          / ES: jugo-con)
    - teammates             (EN: teammates            / ES: companeros)

  Wave 2 (21 EN + 21 ES):
    - passport_fc           (EN: passport-fc          / ES: pasaporte-fc)
    - anyone_but            (EN: anyone-but           / ES: cualquiera-menos)
    - more_or_less          (EN: more-or-less         / ES: mas-o-menos)
"""

from __future__ import annotations

from collections import Counter
import re

from scripts.i18n_es import (
    localize_anyone_but_label_es,
    translate_nationality_es,
)
from scripts.i18n_locale import (
    get_glossary_maps,
    localize_anyone_but_label,
    normalize_locale_code,
    translate_nationality,
    translate_position,
)

WAVE_1_MODES: tuple[str, ...] = (
    "transfer_destination",
    "played_with",
    "teammates",
)

WAVE_2_MODES: tuple[str, ...] = (
    "passport_fc",
    "anyone_but",
    "more_or_less",
)

EXPANSION_MODES: tuple[str, ...] = WAVE_1_MODES + WAVE_2_MODES

# Minimum verified Transfermarkt puzzle counts enforced by the automated build gate.
# Wave 1 & Wave 2 promoted packs strictly require >= 30 verified puzzles.
MIN_WAVE_PUZZLE_COUNT: int = 30
MIN_CORE_PUZZLE_COUNT: int = 7
CONMEBOL_LEAGUES: tuple[str, ...] = ("brasileirao", "copa-libertadores")
MIN_CONMEBOL_PUZZLE_COUNT: int = 3

EXPANSION_PROMOTED_MODES: tuple[dict, ...] = (
    {
        "game_id": "transfer_destination",
        "slug_en": "transfer-destination",
        "slug_es": "destino-de-fichaje",
        "slug_pt": "destino-da-transferencia",
        "name_en": "Transfer Destination",
        "name_es": "Destino de Fichaje",
        "name_pt": "Destino da Transferência",
        "short_en": "Transfer Dest.",
        "short_es": "Destino Fichaje",
        "short_pt": "Destino Transf.",
        "guide_en": "/guides/transfer-destination-strategy/",
        "guide_es": "/es/guias/estrategia-destino-de-fichaje/",
        "guide_pt": "/pt/guias/como-jogar/",
        "unit_en": "career transfer timelines",
        "unit_es": "trayectorias de fichajes",
        "unit_pt": "trajetórias de transferências",
        "wave": 1,
    },
    {
        "game_id": "played_with",
        "slug_en": "played-with",
        "slug_es": "jugo-con",
        "slug_pt": "jogou-com",
        "name_en": "Played With",
        "name_es": "Jugó Con",
        "name_pt": "Jogou Com",
        "short_en": "Played With",
        "short_es": "Jugó Con",
        "short_pt": "Jogou Com",
        "guide_en": "/guides/played-with-strategy/",
        "guide_es": "/es/guias/estrategia-jugo-con/",
        "guide_pt": "/pt/guias/como-jogar/",
        "unit_en": "teammate deduction boards",
        "unit_es": "retos de compañeros clave",
        "unit_pt": "desafios de companheiros",
        "wave": 1,
    },
    {
        "game_id": "teammates",
        "slug_en": "teammates",
        "slug_es": "companeros",
        "slug_pt": "companheiros",
        "name_en": "Teammates",
        "name_es": "Compañeros",
        "name_pt": "Companheiros",
        "short_en": "Teammates",
        "short_es": "Compañeros",
        "short_pt": "Companheiros",
        "guide_en": "/guides/teammates-strategy/",
        "guide_es": "/es/guias/estrategia-companeros/",
        "guide_pt": "/pt/guias/como-jogar/",
        "unit_en": "10-teammate squad ladders",
        "unit_es": "escaleras de 10 compañeros",
        "unit_pt": "escadas de 10 companheiros",
        "wave": 1,
    },
    {
        "game_id": "passport_fc",
        "slug_en": "passport-fc",
        "slug_es": "pasaporte-fc",
        "slug_pt": "passaporte-fc",
        "name_en": "Passport FC",
        "name_es": "Pasaporte FC",
        "name_pt": "Passaporte FC",
        "short_en": "Passport FC",
        "short_es": "Pasaporte FC",
        "short_pt": "Passaporte FC",
        "guide_en": "/guides/passport-fc-strategy/",
        "guide_es": "/es/guias/estrategia-pasaporte-fc/",
        "guide_pt": "/pt/guias/como-jogar/",
        "unit_en": "club nationality ladders",
        "unit_es": "retos de nacionalidades",
        "unit_pt": "desafios de nacionalidades",
        "wave": 2,
    },
    {
        "game_id": "anyone_but",
        "slug_en": "anyone-but",
        "slug_es": "cualquiera-menos",
        "slug_pt": "qualquer-um-menos",
        "name_en": "Anyone But",
        "name_es": "Cualquiera Menos",
        "name_pt": "Qualquer Um Menos",
        "short_en": "Anyone But",
        "short_es": "Cualquiera Menos",
        "short_pt": "Qualquer Um Menos",
        "guide_en": "/guides/anyone-but-strategy/",
        "guide_es": "/es/guias/estrategia-cualquiera-menos/",
        "guide_pt": "/pt/guias/como-jogar/",
        "unit_en": "exclusion trivia boards",
        "unit_es": "tableros de exclusión",
        "unit_pt": "tabuleiros de exclusão",
        "wave": 2,
    },
    {
        "game_id": "more_or_less",
        "slug_en": "more-or-less",
        "slug_es": "mas-o-menos",
        "slug_pt": "mais-ou-menos",
        "name_en": "More or Less",
        "name_es": "Más o Menos",
        "name_pt": "Mais ou Menos",
        "short_en": "More or Less",
        "short_es": "Más o Menos",
        "short_pt": "Mais ou Menos",
        "guide_en": "/guides/more-or-less-strategy/",
        "guide_es": "/es/guias/estrategia-mas-o-menos/",
        "guide_pt": "/pt/guias/como-jogar/",
        "unit_en": "10-round stat chains",
        "unit_es": "cadenas de 10 rondas",
        "unit_pt": "cadeias de 10 rodadas",
        "wave": 2,
    },
)


def _fmt_eur(val) -> str:
    try:
        num = float(val or 0)
    except (TypeError, ValueError):
        return "—"
    if num >= 1_000_000:
        return f"€{num / 1_000_000:.1f}M"
    if num >= 1_000:
        return f"€{num / 1_000:.0f}K"
    if num > 0:
        return f"€{num:.0f}"
    return "—"


_STAT_KEY_LABELS_EN = {
    "club.appearances": "Club Appearances",
    "club.goals": "Club Goals",
    "club.assists": "Club Assists",
    "club.yellow_cards": "Yellow Cards",
    "club.red_cards": "Red Cards",
    "club.minutes": "Minutes Played",
    "ucl.appearances": "UCL Appearances",
    "ucl.goals": "UCL Goals",
    "transfers.total_fees": "Cumulative Fees",
    "transfers.count": "Paid Transfers",
    "international.caps": "International Caps",
    "international.goals": "International Goals",
    "overall.total_appearances": "Overall Total Appearances",
    "overall.total_goals": "Overall Total Goals",
}

_STAT_KEY_LABELS_ES = {
    "club.appearances": "Partidos de Club",
    "club.goals": "Goles de Club",
    "club.assists": "Asistencias de Club",
    "club.yellow_cards": "Tarjetas Amarillas",
    "club.red_cards": "Tarjetas Rojas",
    "club.minutes": "Minutos Jugados",
    "ucl.appearances": "Partidos UCL",
    "ucl.goals": "Goles UCL",
    "transfers.total_fees": "Coste Acumulado",
    "transfers.count": "Traspasos Pagados",
    "international.caps": "Partidos Internacionales",
    "international.goals": "Goles Internacionales",
    "overall.total_appearances": "Partidos Totales",
    "overall.total_goals": "Goles Totales",
}


_STAT_KEY_LABELS_PT = {
    "club.appearances": "Jogos por Clubes",
    "club.goals": "Gols por Clubes",
    "club.assists": "Assistências por Clubes",
    "club.yellow_cards": "Cartões Amarelos",
    "club.red_cards": "Cartões Vermelhos",
    "club.minutes": "Minutos Jogados",
    "ucl.appearances": "Jogos na UCL",
    "ucl.goals": "Gols na UCL",
    "transfers.total_fees": "Valores Acumulados",
    "transfers.count": "Transferências Pagas",
    "international.caps": "Jogos pela Seleção",
    "international.goals": "Gols pela Seleção",
    "overall.total_appearances": "Total de Jogos",
    "overall.total_goals": "Total de Gols",
}


def _stat_label(stat_key: str, lang: str = "en") -> str:
    code = normalize_locale_code(lang)
    table = (
        _STAT_KEY_LABELS_PT
        if code == "pt"
        else (_STAT_KEY_LABELS_ES if code == "es" else _STAT_KEY_LABELS_EN)
    )
    if stat_key in table:
        return table[stat_key]
    return stat_key.replace(".", " ").replace("_", " ").title()


# ── Competition-Specific Tactics (42 EN + 42 ES) ────────────────────────────
EXPANSION_TACTICS_EN: dict[str, dict[str, str]] = {
    "premier-league": {
        "transfer_destination": (
            "English top-flight career paths run in reverse chronological order across paid permanent "
            "Transfermarkt moves, omitting loans and free transfers. Anchor on big-six switches between "
            "London, Manchester, and Merseyside, then trace earlier €10M–€35M steps from Southampton, "
            "Brighton, Leicester, or Championship academies before spending a hint."
        ),
        "played_with": (
            "Premier League teammate clues climb from the 20th-most-frequent partner up to #1. "
            "When clues reveal a mix of Manchester City, Chelsea, Liverpool, or Arsenal regulars, "
            "pinpoint the exact title-race window (2014–2018 vs 2019–2025) and separate club-only "
            "bonds from England national-team overlaps."
        ),
        "teammates": (
            "Each English squad ladder ranks ten verified teammates from highest shared appearances "
            "down to trickier fringe partners. Clear long-serving goalkeepers, centre-backs, and "
            "midfield anchors from the featured star's peak Premier League spell first, then scan "
            "earlier Championship or overseas clubs for slots #7–#10."
        ),
        "passport_fc": (
            "Premier League Passport FC boards move from abundant English, French, and Brazilian "
            "pools down to single-player unicorns who logged senior minutes since 1990. Check the "
            "club's Wenger, Ferguson, Mourinho, or Guardiola recruitment waves to recall rare "
            "African, Caribbean, and Eastern European one-cap stamps. When Tier 3 narrows to "
            "two or three candidates at Arsenal, Chelsea, Liverpool, or Manchester United, scan "
            "short-term January signings, backup goalkeepers, and late-1990s continental pioneers "
            "before touching a hint. Every valid stamp counts only official senior league, FA Cup, "
            "League Cup, or UEFA outings recorded under the player's primary Transfermarkt nationality, "
            "so youth-team trialists and unused bench appearances never unlock the final unicorn rung."
        ),
        "anyone_but": (
            "English exclusion grids reward dodging the headline superstar banned at the top of the "
            "board. On Arsenal-plus-Chelsea or Manchester United-plus-City prompts, lean on veteran "
            "goalkeepers, squad full-backs, and mid-2000s signings rather than risking the single "
            "excluded name. Because every Anyone But board chains three separate prompts across "
            "overlapping Big Six rosters, €40M+ market-value tiers, and England or European "
            "nationalities, keep a mental shortlist of reliable utility players who switched between "
            "London, Manchester, and Merseyside. Clearing all three grids without burning a life "
            "hinges on picking verified squad stalwarts instead of chasing the single most famous "
            "headline scorer."
        ),
        "more_or_less": (
            "Premier League stat chains compare verified Transfermarkt club appearances, goals, "
            "assists, and cards across ten sliding rounds. Watch for high-volume domestic veterans "
            "with 400+ senior outings beating flashier modern wingers whose totals sit below 250."
        ),
    },
    "la-liga": {
        "transfer_destination": (
            "Spanish Primera División transfer timelines trace paid permanent moves in reverse order, "
            "highlighting release-clause jumps into Real Madrid, Barcelona, and Atlético Madrid plus "
            "smart stepping-stone deals through Sevilla, Valencia, Villarreal, and Real Sociedad. "
            "Watch Euro fees closely to separate 2010s bargains from post-2017 mega-fees."
        ),
        "played_with": (
            "La Liga Played With boards reward recognizing iconic Spanish dressing-room cores: "
            "Barcelona's midfield triangles, Real Madrid's Champions League three-peat veterans, and "
            "Sevilla or Atlético workhorses. Use clues #1 and #2 to check whether the mystery player "
            "stayed in Spain or crossed into Italy or England."
        ),
        "teammates": (
            "Ten-teammate ladders in Spain blend club icons with South American and Iberian squad "
            "partners who shared Liga, Copa del Rey, and European minutes. Lock in multi-season "
            "club captains and goalkeepers on the upper rungs before hunting for short-spell "
            "winter arrivals on the toughest bottom portraits."
        ),
        "passport_fc": (
            "La Liga Passport FC stretches from deep Spanish, Argentine, and Brazilian pools down "
            "to single-player unicorns at Real Madrid, Barcelona, Sevilla, and Valencia. Recall "
            "historic CONCACAF, Asian, and Balkan pioneers who registered official senior Primera "
            "appearances after 1990. Pay close attention to non-EU squad quota rules that pushed "
            "Spanish clubs toward dual-passport South Americans while leaving countries such as "
            "Japan, South Korea, Egypt, or Costa Rica with only one or two verified legends per club. "
            "Checking whether a player appeared in Primera División, Copa del Rey, or Supercopa "
            "keeps your unicorn guess safe from reserve-team B-squad traps. Scanning brief winter "
            "arrivals at Villarreal, Real Betis, Athletic Club, and Real Sociedad often uncovers "
            "one-cap international passports that even seasoned La Liga fans overlook."
        ),
        "anyone_but": (
            "Spanish exclusion prompts forbid one famous Clásico or derby name while leaving dozens "
            "of verified Iberian and South American teammates eligible. Think of reliable Liga "
            "midfielders and defenders who crossed between Sevilla, Valencia, Atlético, and Madrid "
            "without grabbing the main headline. Across the three sequential boards, prompts often "
            "pair two rival Spanish badges with peak Transfermarkt market-value floors or shared "
            "La Roja and Copa América nationalities. Prioritizing multi-club Liga veterans from the "
            "2008–2024 eras avoids the forbidden superstar trap while locking in high-confidence "
            "verified entries on every single row."
        ),
        "more_or_less": (
            "La Liga More or Less chains pit prolific Pichichi forwards against long-serving "
            "Spanish midfielders and defenders across ten consecutive Transfermarkt comparisons. "
            "Remember that senior club totals span every official domestic and continental match, "
            "giving 15-year Liga lifers huge appearance cushions."
        ),
    },
    "champions-league": {
        "transfer_destination": (
            "UEFA Champions League career timelines link Europe's elite cross-border corridors: "
            "Ajax, Porto, and Benfica feeding Real Madrid, Bayern Munich, PSG, Inter, and Premier "
            "League contenders. Read each reverse-order Euro fee and selling club to narrow the "
            "continent-hopping star before burning a life."
        ),
        "played_with": (
            "Champions League Played With clues combine domestic league mates with unforgettable "
            "European knockout partnerships across England, Spain, Italy, Germany, and France. "
            "When two teammates never shared a domestic league, the overlap points straight to a "
            "shared UCL giant or international tournament squad."
        ),
        "teammates": (
            "Continental Teammates ladders pull ten verified partners from a star's multi-club "
            "European career. Knock out the obvious Champions League final starters first, then "
            "examine peak market values and nationality flags to pinpoint former Ajax, Dortmund, "
            "Monaco, or Porto running mates."
        ),
        "passport_fc": (
            "Champions League Passport FC spans 36+ European powerhouse clubs from Bayern Munich "
            "and Juventus to PSG, Porto, and Ajax. Climbing from Easy domestic stamps to The "
            "Unicorn rewards knowing which rare African, Central American, or Nordic internationals "
            "made senior European appearances since 1990. Remember that Portuguese and Dutch clubs "
            "host deep South American and African pipelines, whereas Italian and German giants often "
            "yield one-player unicorns from Asia, Canada, or Eastern Europe. Verifying a footballer's "
            "primary Transfermarkt flag—rather than birthplace or second passport—prevents costly "
            "life losses on the toughest Tier 4 stamp. Keeping track of qualifying-round squads "
            "and group-stage rotation players at Porto, Benfica, Ajax, and Inter frequently opens "
            "clean unicorn solutions without spending a single hint."
        ),
        "anyone_but": (
            "European exclusion boards ban one iconic UCL superstar per puzzle across three prompts "
            "mixing cross-border club pairs and €50M+ market-value thresholds. Serial continental "
            "nomads who represented AC Milan, Inter, Juventus, PSG, and Chelsea unlock safe answers "
            "without tripping the excluded trap. Whenever a prompt links a Spanish giant with an "
            "English or Italian contender, think beyond the Ballon d'Or headliner to the holding "
            "midfielders, centre-backs, and Champions League winning full-backs who shared both "
            "dressing rooms. Reviewing each club's knockout squads from 2010 through 2025 supplies "
            "plenty of verified substitutes for every banned icon."
        ),
        "more_or_less": (
            "Champions League More or Less compares verified career counts across Europe's heaviest "
            "hitters—from 600-appearance continental veterans to explosive modern attackers. Keep "
            "an eye on metric switches between goals, assists, cards, and appearances so an elite "
            "playmaker does not catch you off guard."
        ),
    },
    "europa-league": {
        "transfer_destination": (
            "UEFA Europa League career timelines connect Europe's sharpest recruiting clubs—Sevilla, "
            "Villarreal, Eintracht Frankfurt, Roma, Benfica, Porto, Ajax, and Sporting CP—with top-five "
            "league heavyweights. Read each reverse-order Euro fee and selling club to narrow the "
            "featured player before burning a life."
        ),
        "played_with": (
            "UEFA Europa League Played With clues unite domestic teammates with deep Thursday-night "
            "knockout squads across Spain, Italy, Germany, England, France, Portugal, and the Netherlands. "
            "When two teammates never shared a domestic division, check their overlapping Europa League "
            "or continental club spells."
        ),
        "teammates": (
            "Europa League Teammates ladders pull ten verified partners from a star's continental club "
            "career. Knock out the obvious knockout-stage starters from Sevilla, Roma, Villarreal, "
            "Marseille, or Leverkusen first, then use market-value and nationality clues for the lower rungs."
        ),
        "passport_fc": (
            "UEFA Europa League Passport FC spans Europe's most cosmopolitan squads—from Sevilla, "
            "Roma, and Eintracht Frankfurt to Ajax, Benfica, Porto, and Sporting CP. Climbing from "
            "Tier 1 common nations to Tier 4 unicorns rewards knowing which rare African, Nordic, "
            "Balkan, or South American internationals logged senior minutes since 1990. Portuguese "
            "and Dutch contenders host deep global pipelines, while Spanish and German UEL regulars "
            "often yield one-player unicorns from Asia, North America, or Eastern Europe. Always verify "
            "a player's primary Transfermarkt FIFA flag before committing on Tier 4."
        ),
        "anyone_but": (
            "UEFA Europa League exclusion boards ban one headline continental star per puzzle across "
            "three Transfermarkt prompts mixing club pairs and market-value thresholds. Multi-league "
            "veterans who represented Sevilla, Roma, Lazio, Marseille, Villarreal, and Porto unlock "
            "clean answers without tripping the excluded trap. Look past the biggest striker to the "
            "dependable midfielders, centre-backs, and full-backs from 2012–2026 knockout runs."
        ),
        "more_or_less": (
            "UEFA Europa League More or Less compares verified Transfermarkt career totals across "
            "continental workhorses and prolific forwards. Watch carefully when the active metric "
            "switches between appearances, goals, assists, and cards so a veteran defender or creator "
            "does not break your 10-round chain."
        ),
    },
    "world-cup": {
        "transfer_destination": (
            "World Cup Transfer Destination traces the paid club moves of international tournament "
            "stars from South American, African, and European debut clubs into global giants. "
            "Notice how post-World Cup summer windows spike fees in 2014, 2018, and 2022—those "
            "exact dates and selling clubs reveal the featured international quickly."
        ),
        "played_with": (
            "World Cup Played With blends club dressing-room partners with national-team tournament "
            "teammates from Brazil, Argentina, France, Spain, Germany, England, and beyond. If the "
            "shared clubs column looks sparse, check whether both players anchored the same FIFA "
            "World Cup campaign."
        ),
        "teammates": (
            "International Teammates ladders feature ten verified partners of iconic World Cup "
            "stars across both their European clubs and national squads. Start with headline club "
            "captains and fellow countrymen from deep knockout runs, then use market-value clues "
            "for the lower rungs."
        ),
        "passport_fc": (
            "World Cup Passport FC tests your geographic command of club squads linked to major "
            "international football nations. Progress cleanly from Tier 1 powerhouses to Tier 4 "
            "unicorns by matching each player's primary FIFA nationality recorded in Transfermarkt "
            "rather than dual-passport rumors. Tournament breakouts frequently trigger summer moves "
            "for players from Morocco, Japan, Costa Rica, Ecuador, Senegal, and Croatia into elite "
            "European dressing rooms, creating memorable one-player club stamps. Thinking chronologically "
            "through 1998, 2006, 2014, 2018, and 2022 World Cup squads helps surface rare international "
            "unicorns when only one verified answer exists. Separating CONMEBOL, CAF, AFC, and "
            "CONCACAF internationals by their exact European destination clubs gives you a reliable "
            "roadmap across all four difficulty tiers."
        ),
        "anyone_but": (
            "World Cup exclusion boards ban one legendary international name while asking for "
            "fellow verified stars who share the same elite clubs or nationality bridges. Swap "
            "headline Ballon d'Or winners for dependable World Cup squad midfielders and defenders "
            "to clear all three tables smoothly. Because international prompts combine confederation "
            "flags with European club tenures and peak market-value cutoffs, remembering starting XIs "
            "from Argentina, Brazil, France, Spain, Germany, and England gives you deep fallback "
            "options. Skipping the banned captain immediately preserves all three lives for the "
            "trickiest third-stage market-value prompt."
        ),
        "more_or_less": (
            "World Cup More or Less lines up ten consecutive Transfermarkt stat duels featuring "
            "stars from every major football confederation. Compare total senior club appearances, "
            "goals, and assists carefully—long-tenured European club regulars often outscore "
            "younger World Cup breakout sensations."
        ),
    },
    "serie-a": {
        "transfer_destination": (
            "Calcio Transfer Destination follows paid permanent moves across Juventus, Inter, "
            "AC Milan, Napoli, Roma, Lazio, Fiorentina, and Atalanta. Remember that Italian "
            "loan-with-obligation deals register in the year the buyout activates, and domestic "
            "steps from Udinese, Sassuolo, or Genoa are prime era clues."
        ),
        "played_with": (
            "Serie A Played With spotlights Italy's famously intertwined dressing rooms across "
            "Turin, Milan, Rome, and Naples. Because Calcio legends frequently cross between "
            "Juventus, Inter, and AC Milan, compare the exact shared club badges on Clues #1 and "
            "#2 to lock down the mystery veteran."
        ),
        "teammates": (
            "Italian Teammates ladders rank ten partners from Scudetto winners and European "
            "contenders. Sweep familiar Italian, Argentine, and Balkan core starters at the top "
            "of the ladder, then tap into earlier Serie A stepping-stone spells at Palermo, "
            "Sampdoria, or Udinese for the final slots."
        ),
        "passport_fc": (
            "Serie A Passport FC moves from deep Italian, Argentine, and Brazilian cohorts down "
            "to rare one-player unicorns at Juventus, Inter, AC Milan, Roma, and Napoli. Recall "
            "single-player Asian, African, and Nordic arrivals who logged official Calcio minutes "
            "since 1990. Italy's iconic late-1990s and 2000s recruitment waves brought trailblazing "
            "Japanese, Korean, Georgian, Liberian, and Eastern European internationals to San Siro, "
            "Turin, and the Stadio Olimpico. Distinguishing players who actually made senior Serie A "
            "or Coppa Italia appearances from Primavera youth signings guarantees clean Tier 4 stamps. "
            "Checking Udinese, Parma, Fiorentina, and Atalanta scouting pipelines from the 2000s "
            "onward also unlocks rare single-player international stamps across Italy's top flight."
        ),
        "anyone_but": (
            "Calcio exclusion boards shine because dozens of stars wore two or three rival Italian "
            "shirts. When a headline icon is banned, pivot to versatile Italian full-backs, "
            "midfield metronomes, and Argentine forwards who bridged Milan, Turin, and Rome "
            "across the 2000s and 2010s. Serie A's unique history of direct swaps between Juventus, "
            "Inter, and AC Milan means every club-overlap table holds a deep bench of verified "
            "alternatives beyond the excluded superstar. Checking both Scudetto squads and Europa "
            "League contenders like Napoli, Roma, and Lazio keeps your streak alive across all three rounds."
        ),
        "more_or_less": (
            "Serie A More or Less tests whether you respect Calcio longevity. Veteran Italian "
            "defenders, goalkeepers, and Capocannoniere poachers accumulate massive career "
            "appearance and card counts that frequently top younger high-value transfers."
        ),
    },
    "bundesliga": {
        "transfer_destination": (
            "Bundesliga Transfer Destination traces disciplined German recruitment ladders from "
            "Hoffenheim, Freiburg, Mainz, Stuttgart, and Salzburg up to Bayern Munich, Borussia "
            "Dortmund, RB Leipzig, and Bayer Leverkusen—and onward to the Premier League. Watch "
            "exact Euro fees to distinguish Dortmund's export class from Bayern's domestic buys."
        ),
        "played_with": (
            "German Played With boards reflect tight Bundesliga cores: Bayern's decade-long spine, "
            "Klopp and Tuchel's Dortmund squads, and Leipzig's pressing generation. Look at the "
            "shared clubs column to see whether a mystery star also moved abroad to England or Spain."
        ),
        "teammates": (
            "Bundesliga Teammates ladders pair headline German, Polish, French, and Austrian "
            "stars with ten verified dressing-room partners. Clear long-standing Bayern or "
            "Dortmund teammates first, then think of early-career spells at Schalke, Gladbach, "
            "or Leverkusen for slots #8–#10."
        ),
        "passport_fc": (
            "Bundesliga Passport FC spans Bayern Munich, Dortmund, Leverkusen, Leipzig, Frankfurt, "
            "and Wolfsburg from Easy German and Austrian stamps down to rare single-player "
            "unicorns. Remember Bundesliga clubs' strong scouting pipelines in Japan, South Korea, "
            "the USA, and West Africa. Unlike leagues restricted by tight non-EU quotas, German clubs "
            "regularly handed senior debuts to international trailblazers from Canada, Australia, "
            "Iran, Bosnia, and Peru. Filtering your memory by Bayern's treble squads, Klopp's "
            "Dortmund rebuilds, and Leverkusen's South American scouting network unlocks the toughest "
            "Tier 3 and Tier 4 passports. Always check official Bundesliga, DFB-Pokal, and UEFA "
            "appearances under each player's primary Transfermarkt flag so reserve-team outings never "
            "cost you a precious life on the final unicorn rung."
        ),
        "anyone_but": (
            "German exclusion puzzles ban one headline Bayern or Dortmund star per board. Use "
            "well-traveled Bundesliga regulars who linked Bayern, Dortmund, Leverkusen, Schalke, "
            "or Wolfsburg—especially German internationals and versatile midfielders—to sweep all "
            "three tables. Because top German talents frequently move upward within the Bundesliga "
            "before heading abroad, checking central defenders, holding midfielders, and goalkeepers "
            "gives you safe verified options that bypass the forbidden icon. Combine domestic Der "
            "Klassiker crossovers with Premier League exports whenever a board asks for a high "
            "market-value floor. Squad regulars from RB Leipzig, Eintracht Frankfurt, and Borussia "
            "Mönchengladbach provide additional safe answers across all three Bundesliga exclusion tables."
        ),
        "more_or_less": (
            "Bundesliga More or Less thrives on Germany's high-scoring attacking tempo. Compare "
            "senior club goals, assists, and appearances carefully: prolific 10-year Bundesliga "
            "forwards and playmakers often dwarf the totals of newer €70M Premier League recruits."
        ),
    },
    "ligue-1": {
        "transfer_destination": (
            "Ligue 1 Transfer Destination maps football's premier talent-export corridor: Lyon, "
            "Monaco, Lille, Rennes, and Marseille developing stars before paid moves to PSG or "
            "abroad to England, Spain, and Italy. Reverse-chronological Euro fees make Monaco's "
            "2017 title squad and Lille's 2021 champions easy to spot."
        ),
        "played_with": (
            "French Played With puzzles weave together PSG's superstar eras, Lyon's seven-title "
            "dynasty, and Monaco or Marseille breakout squads. Use the first two teammate clues "
            "to establish whether the mystery player stayed in France or launched a Premier League "
            "or La Liga career."
        ),
        "teammates": (
            "Ligue 1 Teammates ladders assemble ten verified partners across PSG, Marseille, Lyon, "
            "Monaco, and Lille. Clear the flagship French and Brazilian dressing-room anchors "
            "early, then check nationality flags to spot West African and North African Ligue 1 "
            "teammates on the deeper rungs."
        ),
        "passport_fc": (
            "Ligue 1 Passport FC starts with deep French, Brazilian, and Francophone African "
            "pools before narrowing to rare one-player unicorns at PSG, Lyon, Marseille, Monaco, "
            "and Lille. Recall South American, Asian, and Eastern European internationals who "
            "logged official Ligue 1 appearances since 1990. Monaco's cosmopolitan recruitment and "
            "PSG's post-2011 global signings produced memorable one-player stamps from Costa Rica, "
            "South Korea, Ecuador, and Scandinavia alongside classic Marseille and Lyon pioneers. "
            "Confirming senior Ligue 1 or Coupe de France minutes avoids youth-academy false leads."
        ),
        "anyone_but": (
            "French exclusion boards forbid one superstar—often a PSG or Lyon icon—across three "
            "club-overlap and market-value prompts. Dependable French internationals and Ligue 1 "
            "veterans who crossed between Marseille, Lyon, Monaco, Lille, and PSG provide clean "
            "answers. Because Ligue 1 acts as Europe's premier stepping stone into England, Spain, "
            "and Italy, players who won titles in Paris or Monaco before starring in the Premier "
            "League or Serie A satisfy tough cross-border filters effortlessly. Bypassing the banned "
            "headliner early lets you clear all three exclusion prompts with full lives intact."
        ),
        "more_or_less": (
            "Ligue 1 More or Less pits teenage French breakout stars against seasoned European "
            "veterans who spent a decade in Paris, Lyon, or Marseille. Always verify the active "
            "Transfermarkt stat key before clicking Higher or Lower on cards, assists, or caps."
        ),
    },
    "brasileirao": {
        "transfer_destination": (
            "Brasileirão Série A Transfer Destination traces South American stars in reverse "
            "chronological order using verified permanent Euro fees from Transfermarkt (excluding "
            "loans and free transfers). Anchor on headline moves involving Flamengo, Palmeiras, "
            "Botafogo, Santos, and São Paulo alongside Brazil-to-Europe bridges into La Liga, the "
            "Premier League, and Ligue 1."
        ),
        "teammates": (
            "Brasileirão Série A Teammates ladders assemble ten verified squad partners across "
            "Brazil's top flight and international clubs. Lock in recurring Brazilian national-team "
            "and Flamengo, Palmeiras, or Santos dressing-room anchors first, then use nationality "
            "and position clues to spot Uruguayan, Argentine, and Colombian teammates on lower rungs."
        ),
        "anyone_but": (
            "Brasileirão Série A Anyone But forbids one marquee Brazilian or Série A headliner "
            "across three club-overlap and market-value prompts. Dependable South American "
            "internationals who featured for Flamengo, Palmeiras, Botafogo, Atlético-MG, Fluminense, "
            "or Santos before moving to Europe clear all three exclusion boards cleanly."
        ),
        "more_or_less": (
            "Brasileirão Série A More or Less pits modern Brazilian breakout signings against "
            "high-mileage veterans with 500+ senior appearances across South America and Europe. "
            "Check the active Transfermarkt stat key—goals, appearances, caps, or cumulative fees—"
            "before locking in Higher or Lower on each of the ten rounds."
        ),
    },
    "copa-libertadores": {
        "transfer_destination": (
            "Copa Libertadores Transfer Destination maps verified permanent Euro moves across "
            "CONMEBOL powerhouses and Europe's top five leagues in reverse chronological order. "
            "Use landmark transfers involving Flamengo, Palmeiras, Botafogo, River Plate, Boca "
            "Juniors, and Santos to pinpoint the exact club-to-club trajectory before using a hint."
        ),
        "teammates": (
            "Copa Libertadores Teammates ladders challenge you to name ten verified teammates of "
            "South American continental stars across CONMEBOL and European dressing rooms. Clear "
            "the headline Brazilian, Argentine, and Uruguayan partners early, then cross-check "
            "nationality flags and positions to complete the final slots without losing lives."
        ),
        "anyone_but": (
            "Copa Libertadores Anyone But bans one continental superstar across three club-history "
            "and Transfermarkt value prompts. Rely on multi-club CONMEBOL veterans who lifted or "
            "contested the Libertadores with Flamengo, Palmeiras, River Plate, Boca Juniors, or "
            "Peñarol alongside European spells to sweep every board safely."
        ),
        "more_or_less": (
            "Copa Libertadores More or Less compares verified Transfermarkt career totals across "
            "Brazil, Argentina, Uruguay, and Colombia's top exports. Always confirm whether the "
            "active round tests club goals, overall appearances, international caps, or total fees "
            "before committing to Higher or Lower across all ten matchups."
        ),
    },
}

EXPANSION_TACTICS_ES: dict[str, dict[str, str]] = {
    "premier-league": {
        "transfer_destination": (
            "Las trayectorias inglesas de Destino de Fichaje avanzan en orden cronológico inverso "
            "solo con traspasos permanentes pagados en Transfermarkt (sin cesiones ni libres). "
            "Apóyate en saltos del Big Six entre Londres, Mánchester y Liverpool y en clubes "
            "puente como Southampton, Brighton o Leicester antes de pedir pista."
        ),
        "played_with": (
            "Jugó Con en la Premier League escala desde el 20.º compañero más frecuente hasta el #1. "
            "Cuando las pistas mezclen jugadores de Manchester City, Chelsea, Arsenal o Liverpool, "
            "ubica la ventana exacta de temporada y separa las sociedades de club de las de la "
            "selección inglesa. Cruzar etapas en Everton, Tottenham, Newcastle o Aston Villa con "
            "el periodo de Guardiola, Klopp o Ferguson acota al instante qué vestuario compartieron."
        ),
        "teammates": (
            "Cada escalera inglesa de Compañeros ordena diez socios verificados desde los más "
            "habituales hasta los más exigentes. Despeja primero a porteros, centrales y capitanes "
            "de la etapa principal en Inglaterra y revisa banderas para los puestos #7 a #10. "
            "Distinguir pasos breves por Southampton, West Ham o Leicester frente a titulares fijos "
            "del Big Six evita gastar pistas en los retratos finales."
        ),
        "passport_fc": (
            "Pasaporte FC de la Premier League pasa de colonias amplias como Inglaterra, Francia y "
            "Brasil hasta unicornios de un solo jugador desde 1990. Repasa las eras de Wenger, "
            "Ferguson, Mourinho y Guardiola para recordar pasaportes únicos africanos o americanos. "
            "Cuando el Nivel 3 se reduce a dos o tres nombres en Arsenal, Chelsea, Liverpool o "
            "Manchester United, piensa en fichajes de invierno, porteros suplentes y pioneros de "
            "finales de los noventa antes de gastar pista. Solo cuentan partidos oficiales con el "
            "primer equipo bajo la nacionalidad FIFA primaria registrada en Transfermarkt, dejando "
            "fuera canteranos sin debut sénior."
        ),
        "anyone_but": (
            "Cualquiera Menos en Inglaterra te obliga a esquivar a la estrella vetada en cabeza "
            "del tablero. En cruces de Arsenal con Chelsea o Manchester United con City, recurre "
            "a porteros, laterales y veteranos de los 2000 en lugar de arriesgar el nombre prohibido. "
            "Cada reto encadena tres tableros independientes que combinan vestuarios del Big Six, "
            "umbrales de valor de mercado y selecciones europeas o sudamericanas. Tener a mano "
            "comodines fiables que vistieron varias camisetas entre Londres, Mánchester y Liverpool "
            "te permite superar las tres pantallas sin perder ninguna vida."
        ),
        "more_or_less": (
            "Más o Menos de la Premier League encadena diez duelos verificados de partidos, goles, "
            "asistencias y tarjetas de Transfermarkt. Vigila a veteranos ingleses con más de 400 "
            "partidos sénior que superan fácilmente a extremos modernos más mediáticos."
        ),
    },
    "la-liga": {
        "transfer_destination": (
            "Destino de Fichaje en LaLiga recorre traspasos definitivos con coste en orden inverso, "
            "conectando cláusulas de Real Madrid, Barcelona y Atlético con escalas en Sevilla, "
            "Valencia, Villarreal y Real Sociedad. Compara los importes en euros (€) para separar "
            "gangas de los 2010 de fichajes millonarios recientes."
        ),
        "played_with": (
            "Jugó Con de LaLiga premia reconocer vestuarios míticos de Primera División: el centro "
            "del campo azulgrana, la columna blanca de Champions y bloques clásicos de Sevilla o "
            "Atlético. Usa las dos primeras pistas para detectar si el jugador salió después a otra liga. "
            "Recordar traspasos internos entre Valencia, Villarreal, Betis y Real Sociedad ayuda a "
            "encajar socios menos obvios sin agotar vidas."
        ),
        "teammates": (
            "Las escaleras españolas de Compañeros combinan ídolos de club con socios sudamericanos "
            "e ibéricos en Liga, Copa y Europa. Asegura primero a los titulares indiscutibles de "
            "varias campañas antes de buscar fichajes breves en los últimos retratos. "
            "Fijarte en canteranos de La Masia, Valdebebas, Lezama o Zubieta desbloquea con rapidez "
            "los escalones intermedios de cada plantilla."
        ),
        "passport_fc": (
            "Pasaporte FC en LaLiga viaja desde grandes grupos españoles, argentinos y brasileños "
            "hasta unicornios únicos en Real Madrid, Barcelona, Sevilla o Valencia. Recuerda "
            "pioneros de CONCACAF, Asia y los Balcanes con partidos oficiales desde 1990. Las "
            "normas de extracomunitarios en España impulsaron el doble pasaporte sudamericano, "
            "dejando países como Japón, Corea del Sur, Egipto o Costa Rica con apenas uno o dos "
            "representantes históricos por club. Comprobar si disputaron minutos en Primera División "
            "o Copa del Rey evita confundir debutantes reales con jugadores que solo pasaron por el filial. "
            "Repasar además fichajes breves de invierno en Villarreal, Betis, Athletic y Real Sociedad "
            "desbloquea sellos exóticos que muy pocos aficionados españoles recuerdan de memoria."
        ),
        "anyone_but": (
            "Cualquiera Menos en España veta a una figura del Clásico o del derbi mientras deja "
            "decenas de alternativas verificadas. Piensa en centrocampistas y defensas que pasaron "
            "por Sevilla, Valencia, Atlético y Madrid sin acaparar el foco principal. Las tres "
            "pantallas del desafío suelen mezclar escudos rivales españoles con picos de valor de "
            "Transfermarkt o convocatorias con La Roja y selecciones sudamericanas. Priorizar "
            "veteranos con varias temporadas en Primera entre 2008 y 2024 te mantiene a salvo del "
            "nombre prohibido en cada fila. Repasar también pasos por Villarreal, Betis, Athletic y "
            "Real Sociedad amplía tu repertorio de respuestas verificadas en los tres tableros."
        ),
        "more_or_less": (
            "Más o Menos de LaLiga enfrenta a ganadores del Pichichi con futbolistas históricos de "
            "largo recorrido en diez rondas seguidas. Ten en cuenta que los totales de club suman "
            "todas las competiciones oficiales, dando ventaja a veteranos de quince temporadas."
        ),
    },
    "champions-league": {
        "transfer_destination": (
            "Destino de Fichaje en la Champions League sigue los grandes corredores europeos: "
            "Ajax, Oporto y Benfica enviando talento hacia Real Madrid, Bayern Munich, PSG, Inter "
            "y clubes ingleses. Cada año e importe en euros delimita de inmediato la trayectoria."
        ),
        "played_with": (
            "Jugó Con de la Champions League combina compañeros domésticos con sociedades de "
            "noches europeas entre España, Inglaterra, Italia, Alemania y Francia. Cuando dos "
            "pistas no coinciden en liga local, el vínculo apunta directo a un gigante UEFA. "
            "Separar las etapas de fase de grupos en Oporto, Benfica o Ajax de las eliminatorias "
            "en Madrid, Múnich o Milán acierta el puente exacto."
        ),
        "teammates": (
            "Compañeros de la Champions reúne diez socios verificados de estrellas que recorrieron "
            "varios campeonatos europeos. Completa primero los titulares de finales continentales "
            "y analiza el valor pico y la bandera para destapar socios de Ajax, Dortmund o Mónaco. "
            "Tener presentes rotaciones de porteros y laterales en octavos o cuartos resuelve sin "
            "tropiezos los últimos retratos de la escalera."
        ),
        "passport_fc": (
            "Pasaporte FC en la Champions abarca más de 36 gigantes continentales desde Bayern y "
            "Juventus hasta PSG, Oporto y Ajax. Llegar a El Unicornio exige recordar internacionales "
            "poco comunes de África, Centroamérica o el norte de Europa desde 1990. Ten presente "
            "que clubes portugueses y neerlandeses concentran amplias redes sudamericanas y africanas, "
            "mientras que gigantes italianos y alemanes suelen esconder unicornios únicos de Asia, "
            "Canadá o Europa del Este. Revisar la bandera FIFA principal del jugador en Transfermarkt "
            "evita errores en el exigente Nivel 4."
        ),
        "anyone_but": (
            "Cualquiera Menos en Champions prohíbe un crack europeo por tablero mientras exige "
            "cruces de clubes y umbrales de €50M de valor de mercado. Los trotamundos que vistieron "
            "AC Milan, Inter, Juventus, PSG y Chelsea abren soluciones seguras. Cuando un filtro "
            "combine un grande español con un rival inglés o italiano, mira más allá de los ganadores "
            "del Balón de Oro hacia pivotes, centrales y laterales campeones de Europa que compartieron "
            "ambos vestuarios entre 2010 y 2025 para resolver las tres fases con solvencia."
        ),
        "more_or_less": (
            "Más o Menos de la Champions compara récords verificados de Transfermarkt entre "
            "leyendas de más de 600 partidos y estrellas modernas. Revisa siempre si la métrica "
            "activa mide goles, asistencias, tarjetas o apariciones antes de responder."
        ),
    },
    "europa-league": {
        "transfer_destination": (
            "Destino de Fichaje de la UEFA Europa League conecta a grandes clubes vendedores y "
            "compradores europeos —Sevilla, Villarreal, Eintracht Frankfurt, Roma, Benfica, Oporto, "
            "Ajax y Sporting CP— con las cinco grandes ligas. Cada año e importe en euros delimita "
            "de inmediato al futbolista. Fíjate en los trampolines de julio y agosto tras las finales "
            "de Gdansk, Sevilla, Budapest, Dublín y Bilbao, cuando atacantes y carrileros de torneos "
            "de jueves dan el salto a proyectos de Champions por cifras entre 20 y 60 millones."
        ),
        "played_with": (
            "Jugó Con de la UEFA Europa League une compañeros de liga doméstica con sociedades de "
            "eliminatorias europeas entre España, Italia, Alemania, Inglaterra, Francia, Portugal y "
            "Países Bajos. Si dos pistas no coinciden en liga local, busca el vestuario compartido en "
            "Europa. Los ciclos ganadores de Unai Emery, José Luis Mendilibar, Oliver Glasner y Gian "
            "Piero Gasperini mezclan veteranos sudamericanos con canteranos ibéricos y centrales "
            "balcánicos que raramente se cruzan en otra competición."
        ),
        "teammates": (
            "Compañeros de la UEFA Europa League reúne diez socios verificados de figuras que "
            "brillaron en torneos continentales. Resuelve primero a los titulares más reconocibles de "
            "Sevilla, Roma, Villarreal o Leverkusen y apóyate en banderas y valor pico para el resto. "
            "Recordar las rotaciones de jueves —porteros de copa, extremos revulsivos y laterales "
            "llegadores en eliminatorias a doble partido— te permite completar la décima casilla sin "
            "agotar pistas."
        ),
        "passport_fc": (
            "Pasaporte FC de la UEFA Europa League recorre plantillas muy internacionales como Sevilla, "
            "Roma, Eintracht Frankfurt, Ajax, Benfica, Oporto y Sporting CP. Superar el salto hacia "
            "El Unicornio exige recordar internacionales poco habituales de África, los Balcanes, "
            "Sudamérica o el norte de Europa desde 1990. Verifica siempre la bandera FIFA principal "
            "en Transfermarkt antes de arriesgar vidas en el Nivel 4."
        ),
        "anyone_but": (
            "Cualquiera Menos de la UEFA Europa League veta a una estrella continental por tablero "
            "mientras exige cruces de clubes y umbrales de valor en Transfermarkt. Los veteranos que "
            "pasaron por Sevilla, Roma, Lazio, Marsella, Villarreal u Oporto ofrecen respuestas seguras "
            "sin caer en la trampa del jugador excluido. Mira más allá del goleador principal hacia "
            "mediocentros y defensas clave de las eliminatorias 2012–2026."
        ),
        "more_or_less": (
            "Más o Menos de la UEFA Europa League compara totales verificados de carrera en "
            "Transfermarkt entre veteranos europeos y delanteros en racha. Presta atención al cambio "
            "entre partidos, goles, asistencias y tarjetas para completar las 10 rondas. Los "
            "especialistas del segundo torneo UEFA acumulan trayectorias largas en Portugal, Bélgica, "
            "Países Bajos y España que a menudo superan en encuentros oficiales a estrellas más "
            "mediáticas con menos temporadas en la élite."
        ),
    },
    "world-cup": {
        "transfer_destination": (
            "Destino de Fichaje del Mundial sigue los traspasos pagados de estrellas mundialistas "
            "desde sus clubes de formación en Sudamérica, África o Europa hasta las grandes ligas. "
            "Los veranos posteriores a 2014, 2018 y 2022 disparan importes que delatan al protagonista."
        ),
        "played_with": (
            "Jugó Con del Mundial enlaza socios de vestuario en clubes europeos con compañeros de "
            "selección de Brasil, Argentina, Francia, España, Alemania o Inglaterra. Fíjate en los "
            "clubes compartidos y en el pico de valor para encuadrar la generación exacta. "
            "Distinguir a campeones de 2010, 2014, 2018 o 2022 que también coincidieron en Europa "
            "permite resolver el misterio en los primeros intentos."
        ),
        "teammates": (
            "Compañeros del Mundial presenta diez socios verificados de figuras internacionales en "
            "su carrera de clubes y torneos. Empieza por los referentes de sus equipos principales "
            "y usa las banderas para acertar los escalones más exigentes. "
            "Repasar convocatorias de CONMEBOL, UEFA y CAF entre 2006 y 2022 ayuda a identificar "
            "socios puntuales que compartieron pocas campañas."
        ),
        "passport_fc": (
            "Pasaporte FC del Mundial pone a prueba tu geografía futbolística sobre plantillas "
            "ligadas a grandes selecciones. Avanza de potencias de Nivel 1 a El Unicornio "
            "recordando siempre la nacionalidad FIFA primaria registrada en Transfermarkt. Las "
            "grandes actuaciones mundialistas disparan fichajes de verano para jugadores de Marruecos, "
            "Japón, Costa Rica, Ecuador, Senegal o Croacia rumbo a gigantes europeos, dejando sellos "
            "únicos memorables. Repasar mentalmente las listas de 1998, 2006, 2014, 2018 y 2022 te "
            "ayuda a desbloquear el último unicornio cuando solo existe una respuesta válida. "
            "Separar a los internacionales de CONMEBOL, CAF, AFC y CONCACAF por club europeo "
            "garantiza respuestas verificadas en las cuatro rondas del tablero."
        ),
        "anyone_but": (
            "Cualquiera Menos del Mundial excluye a una leyenda internacional por reto en tres "
            "tablas de clubes y selecciones. Cambia a los ganadores del Balón de Oro por medios "
            "y defensas habituales en Copas del Mundo para resolver las tres listas sin fallos. "
            "Como las preguntas mezclan banderas de todas las confederaciones con trayectorias "
            "europeas y picos de valor de mercado, apoyarte en titulares clásicos de Argentina, "
            "Brasil, Francia, España, Alemania e Inglaterra garantiza respuestas verificadas sin "
            "caer en la trampa del capitán vetado."
        ),
        "more_or_less": (
            "Más o Menos del Mundial encadena diez comparaciones de Transfermarkt entre figuras "
            "de todas las confederaciones. Evalúa goles, asistencias y partidos sénior con calma: "
            "los veteranos europeos suelen superar a revelaciones jóvenes de un solo torneo."
        ),
    },
    "serie-a": {
        "transfer_destination": (
            "Destino de Fichaje en la Serie A recorre traspasos definitivos entre Juventus, Inter, "
            "AC Milan, Napoli, Roma, Lazio, Fiorentina y Atalanta. Las cesiones con obligación "
            "aparecen en el año de compra definitiva y los pasos por Udinese o Sassuolo son claves."
        ),
        "played_with": (
            "Jugó Con de la Serie A refleja los vestuarios cruzados entre Turín, Milán, Roma y "
            "Nápoles. Como tantas leyendas del Calcio pasaron por dos o tres rivales italianos, "
            "cruza las etiquetas de clubes compartidos en las primeras pistas para acertar pronto. "
            "Detectar escalas intermedias en Fiorentina, Atalanta, Lazio o Torino aclara enseguida "
            "qué década del campeonato italiano conecta a los cinco compañeros."
        ),
        "teammates": (
            "Compañeros de la Serie A clasifica diez socios de campeones del Scudetto y referentes "
            "italianos. Asegura primero la columna vertebral italiana, argentina y balcánica y "
            "recuerda etapas anteriores en Palermo, Sampdoria o Udinese para cerrar el tablero. "
            "Separar la hegemonía bianconera de los ciclos recientes de Inter, Milan y Napoli "
            "simplifica los retratos más exigentes."
        ),
        "passport_fc": (
            "Pasaporte FC del Calcio avanza desde amplios bloques italianos, argentinos y "
            "brasileños hasta unicornios únicos en Juventus, Inter, AC Milan, Roma y Napoli. "
            "Recuerda fichajes singulares de Asia, África y Escandinavia desde 1990. Las grandes "
            "oleadas de fichajes de finales de los noventa y los 2000 llevaron pioneros japoneses, "
            "coreanos, georgianos, liberianos y balcánicos a San Siro, Turín y el Olímpico de Roma. "
            "Distinguir a quienes sumaron minutos reales en Serie A o Coppa Italia de promesas "
            "Primavera asegura el sello final sin tropiezos."
        ),
        "anyone_but": (
            "Cualquiera Menos en la Serie A aprovecha la enorme lista de futbolistas que jugaron "
            "en Juventus, Inter y AC Milan. Al quedar vetada la figura principal, apóyate en "
            "laterales italianos y delanteros argentinos de los 2000 y 2010. La tradición de "
            "traspasos directos entre los tres gigantes del Calcio garantiza decenas de alternativas "
            "verificadas más allá del ídolo prohibido. Repasar además plantillas campeonas o "
            "europeas de Napoli, Roma y Lazio te permite completar las tres tablas de exclusión "
            "conservando intactas tus vidas."
        ),
        "more_or_less": (
            "Más o Menos de la Serie A premia valorar la longevidad en el Calcio. Defensas, "
            "porteros y capocannonieri italianos acumulan cifras enormes de partidos y tarjetas "
            "que superan a estrellas jóvenes de gran valor de mercado."
        ),
    },
    "bundesliga": {
        "transfer_destination": (
            "Destino de Fichaje en la Bundesliga traza el escalafón alemán desde Hoffenheim, "
            "Friburgo, Mainz, Stuttgart y Salzburgo hacia Bayern Munich, Borussia Dortmund, RB "
            "Leipzig y Leverkusen, así como sus saltos posteriores a la Premier League."
        ),
        "played_with": (
            "Jugó Con de la Bundesliga gira en torno a núcleos muy reconocibles: la columna del "
            "Bayern, el Dortmund de Klopp y Tuchel y la hornada de Leipzig. Revisa si los clubes "
            "compartidos incluyen salidas hacia Inglaterra o España. "
            "Identificar etapas formativas en Hoffenheim, Stuttgart, Friburgo o Eintracht Frankfurt "
            "descarta homónimos y acelera la deducción."
        ),
        "teammates": (
            "Compañeros de la Bundesliga reúne diez socios verificados de figuras alemanas, "
            "polacas, francesas y austriacas. Empieza por los fijos de Bayern o Dortmund y busca "
            "etapas juveniles en Schalke, Gladbach o Leverkusen en las casillas inferiores. "
            "Recordar extremos rápidos y centrales llegados desde Austria o Suiza completa los "
            "últimos huecos de la escalera."
        ),
        "passport_fc": (
            "Pasaporte FC alemán cubre Bayern, Dortmund, Leverkusen, Leipzig, Frankfurt y "
            "Wolfsburgo desde sellos alemanes y austriacos hasta unicornios únicos. Aprovecha el "
            "fuerte vínculo de la Bundesliga con Japón, Corea del Sur, Estados Unidos y África. "
            "Al no sufrir cupos extracomunitarios tan rígidos, los clubes alemanes dieron debuts "
            "sénior a pioneros de Canadá, Australia, Irán, Bosnia y Perú. Filtrar tu memoria por "
            "el Bayern del triplete, el Dortmund de Klopp y la red sudamericana del Leverkusen "
            "resuelve los sellos más difíciles de Nivel 3 y Nivel 4."
        ),
        "anyone_but": (
            "Cualquiera Menos en Alemania veta a una gran figura de Bayern o Dortmund en cada reto. "
            "Los internacionales alemanes que pasaron por varios clubes de la Bundesliga resuelven "
            "con seguridad los tres listados de exclusión. Como el talento alemán suele escalar "
            "entre clubes locales antes de dar el salto al extranjero, mirar hacia centrales, "
            "mediocentros y porteros con paso por Leverkusen, Schalke o Wolfsburgo evita el nombre "
            "prohibido y cubre con facilidad los filtros de valor de mercado."
        ),
        "more_or_less": (
            "Más o Menos de la Bundesliga refleja el ritmo ofensivo del fútbol alemán. Compara "
            "goles, asistencias y apariciones con precisión: los veteranos de diez campañas en "
            "Alemania suelen imponerse a fichajes recientes más mediáticos."
        ),
    },
    "ligue-1": {
        "transfer_destination": (
            "Destino de Fichaje en la Ligue 1 mapea la mayor cantera exportadora de Europa: Lyon, "
            "Mónaco, Lille, Rennes y Marsella formando talentos antes de fichar por el PSG o dar "
            "el salto a Inglaterra, España e Italia con importes verificados en euros (€)."
        ),
        "played_with": (
            "Jugó Con de la Ligue 1 entrelaza las eras estelares del PSG, el Lyon heptacampeón y "
            "los bloques campeones de Mónaco y Lille. Las dos primeras pistas revelan enseguida "
            "si la carrera siguió en Francia o emigró a otra gran liga. "
            "Rastrear canteranos de Rennes, Niza, Lens o Nantes que luego coincidieron en París "
            "afina la pista decisiva antes del último intento."
        ),
        "teammates": (
            "Compañeros de la Ligue 1 ordena diez socios verificados entre PSG, Marsella, Lyon, "
            "Mónaco y Lille. Asegura primero a los referentes franceses y brasileños y fíjate en "
            "las nacionalidades africanas francófonas para completar los últimos puestos. "
            "Separar la generación dorada de Mónaco 2017 y Lille 2021 de los ciclos parisinos "
            "aclara enseguida las posiciones finales."
        ),
        "passport_fc": (
            "Pasaporte FC de Francia arranca con amplias colonias francesas, brasileñas y "
            "africanas hasta llegar a unicornios de un jugador en PSG, Lyon, Marsella, Mónaco y "
            "Lille con apariciones oficiales desde 1990. El perfil cosmopolita del Mónaco y los "
            "fichajes globales del PSG desde 2011 dejaron pasaportes únicos inolvidables de Costa "
            "Rica, Corea del Sur, Ecuador y Escandinavia junto a pioneros de Lyon y Marsella. "
            "Confirmar minutos reales en Ligue 1 o Copa de Francia evita errores con canteranos."
        ),
        "anyone_but": (
            "Cualquiera Menos en la Ligue 1 prohíbe una estrella del PSG o del Lyon en tres "
            "preguntas de cruces y valor de mercado. Los internacionales franceses con recorrido "
            "entre Marsella, Lyon, Mónaco, Lille y París ofrecen respuestas limpias. Al ser Francia "
            "el gran trampolín hacia Inglaterra, España e Italia, los futbolistas que brillaron en "
            "París o Mónaco antes de triunfar en Premier League o Serie A superan los filtros "
            "internacionales sin arriesgar jamás el nombre vetado."
        ),
        "more_or_less": (
            "Más o Menos de la Ligue 1 enfrenta a jóvenes promesas francesas con veteranos de "
            "larga trayectoria en París, Lyon o Marsella. Comprueba siempre la métrica activa "
            "de Transfermarkt antes de elegir Más o Menos en cada ronda."
        ),
    },
    "brasileirao": {
        "transfer_destination": (
            "Destino de Fichaje del Brasileirão Série A recorre en orden cronológico inverso "
            "traspasos definitivos verificados en euros (€) de Transfermarkt (sin cesiones ni "
            "libres). Apóyate en saltos de Flamengo, Palmeiras, Botafogo, Santos y São Paulo "
            "hacia la Premier League, La Liga o la Ligue 1 antes de usar una pista."
        ),
        "teammates": (
            "Compañeros del Brasileirão Série A reúne diez socios verificados entre la élite "
            "brasileña y clubes europeos. Asegura primero a los referentes de Flamengo, Palmeiras "
            "y la selección brasileña, y usa las banderas de Uruguay, Argentina y Colombia para "
            "cerrar los últimos escalones sin perder vidas."
        ),
        "anyone_but": (
            "Cualquiera Menos del Brasileirão Série A prohíbe una figura destacada en tres "
            "preguntas de cruces de clubes y valor de mercado. Internacionales sudamericanos que "
            "pasaron por Flamengo, Palmeiras, Botafogo, Atlético-MG, Fluminense o Santos antes de "
            "dar el salto a Europa superan cada filtro con seguridad."
        ),
        "more_or_less": (
            "Más o Menos del Brasileirão Série A enfrenta a fichajes recientes del mercado "
            "brasileño con veteranos de más de 500 partidos entre Sudamérica y Europa. Revisa "
            "siempre la estadística activa de Transfermarkt antes de elegir Más o Menos en cada ronda."
        ),
    },
    "copa-libertadores": {
        "transfer_destination": (
            "Destino de Fichaje de la Copa Libertadores ordena en sentido inverso traspasos "
            "permanentes verificados en euros (€) entre potencias de la CONMEBOL y las cinco "
            "grandes ligas europeas. Usa los movimientos de Flamengo, Palmeiras, Botafogo, River "
            "Plate y Boca Juniors como referencia antes de pedir pista."
        ),
        "teammates": (
            "Compañeros de la Copa Libertadores exige acertar diez socios verificados de estrellas "
            "sudamericanas en vestuarios de la CONMEBOL y Europa. Completa primero a los socios "
            "brasileños, argentinos y uruguayos más habituales y apóyate en la nacionalidad y la "
            "posición para rematar los puestos finales."
        ),
        "anyone_but": (
            "Cualquiera Menos de la Copa Libertadores veta a una superestrella continental en tres "
            "retos de trayectorias y valor en Transfermarkt. Los referentes sudamericanos que "
            "disputaron la Libertadores con Flamengo, Palmeiras, River Plate, Boca Juniors o Peñarol "
            "y jugaron en Europa resuelven cada tabla con margen."
        ),
        "more_or_less": (
            "Más o Menos de la Copa Libertadores compara registros verificados de Transfermarkt "
            "entre figuras de Brasil, Argentina, Uruguay y Colombia. Comprueba si la ronda evalúa "
            "goles, partidos totales, internacionalidades o traspasos acumulados antes de elegir."
        ),
    },
}


def build_expansion_record_table(puzzles, league_slug, lmeta, game_id, lang="en"):
    """Build a unique Transfermarkt-grounded record table (up to 20 rows) for Wave 1 & Wave 2 modes."""
    code = normalize_locale_code(lang)
    is_es = code == "es"
    is_pt = code == "pt"
    lname = lmeta["name_pt"] if is_pt else (lmeta["name_es"] if is_es else lmeta["name_en"])
    prep_es = lmeta["prep_es"]
    prep_pt = lmeta["prep_pt"]
    rows = []

    if game_id == "transfer_destination":
        title = (
            f"Trajetórias de Transferências Verificadas {prep_pt} {lname} (Transfermarkt)"
            if is_pt
            else (
                f"Trayectorias de Fichajes Verificadas {prep_es} {lname} (Transfermarkt)"
                if is_es
                else f"Verified {lname} Transfer Destination Timelines (Transfermarkt)"
            )
        )
        headers = (
            ("Jogador", "País · Pos.", "Transferências", "Transferência Destaque (€)")
            if is_pt
            else (
                ("Jugador", "País · Pos.", "Fichajes", "Traspaso Destacado (€)")
                if is_es
                else ("Player", "Nation · Pos.", "Moves", "Headline Paid Transfer (€)")
            )
        )
        seen = set()
        for p in puzzles:
            d = p.get("data", {})
            name = d.get("player_name", "")
            if not name or name in seen:
                continue
            seen.add(name)
            nat = d.get("nationality", "")
            pos = d.get("position", "")
            if is_es or is_pt:
                nat = translate_nationality(nat, code)
                pos = translate_position(pos, code)
            transfers = d.get("transfers") or []
            if not transfers:
                continue
            top_move = max(transfers, key=lambda t: float(t.get("transfer_fee") or 0))
            yr = str(top_move.get("transfer_date") or "")[:4] or "—"
            move_str = (
                f"{top_move.get('from_club_name', '')} → {top_move.get('to_club_name', '')} "
                f"({_fmt_eur(top_move.get('transfer_fee'))}, {yr})"
            )
            rows.append(
                (
                    name,
                    f"{nat} · {pos}" if nat and pos else (nat or pos or "—"),
                    str(len(transfers)),
                    move_str,
                )
            )
            if len(rows) >= 20:
                break
        return title, headers, rows

    if game_id == "played_with":
        title = (
            f"Desafios de Companheiros Verificados {prep_pt} {lname} (Transfermarkt)"
            if is_pt
            else (
                f"Retos de Compañeros Clave Verificados {prep_es} {lname} (Transfermarkt)"
                if is_es
                else f"Verified {lname} Played With Teammate Profiles (Transfermarkt)"
            )
        )
        headers = (
            ("Jogador Misterioso", "País · Pos.", "Valor Máximo", "Companheiros Frequentes")
            if is_pt
            else (
                ("Jugador Misterioso", "País · Pos.", "Valor Pico", "Compañeros Frecuentes")
                if is_es
                else ("Mystery Player", "Nation · Pos.", "Peak Value", "Frequent Teammates")
            )
        )
        seen = set()
        for p in puzzles:
            d = p.get("data", {})
            name = d.get("mystery_player", "")
            if not name or name in seen:
                continue
            seen.add(name)
            nat = d.get("mystery_nationality", "")
            pos = d.get("mystery_position", "")
            if is_es or is_pt:
                nat = translate_nationality(nat, code)
                pos = translate_position(pos, code)
            peak = _fmt_eur(d.get("mystery_peak_value"))
            steps = d.get("steps") or []
            mates = [s.get("teammate_name", "") for s in steps[-3:] if s.get("teammate_name")]
            rows.append(
                (
                    name,
                    f"{nat} · {pos}" if nat and pos else (nat or pos or "—"),
                    peak,
                    ", ".join(mates) or "—",
                )
            )
            if len(rows) >= 20:
                break
        return title, headers, rows

    if game_id == "teammates":
        title = (
            f"Escadas de 10 Companheiros Verificadas {prep_pt} {lname} (Transfermarkt)"
            if is_pt
            else (
                f"Escaleras de 10 Compañeros Verificadas {prep_es} {lname} (Transfermarkt)"
                if is_es
                else f"Verified {lname} Teammates Squad Ladders (Transfermarkt)"
            )
        )
        headers = (
            ("Destaque Principal", "País · Pos.", "Valor Máximo", "Principais Companheiros")
            if is_pt
            else (
                ("Figura Principal", "País · Pos.", "Valor Pico", "Socios Destacados")
                if is_es
                else ("Featured Star", "Nation · Pos.", "Peak Value", "Top Shared Teammates")
            )
        )
        seen = set()
        for p in puzzles:
            d = p.get("data", {})
            mp = d.get("main_player") or {}
            name = mp.get("name", "")
            if not name or name in seen:
                continue
            seen.add(name)
            nat = mp.get("nationality", "")
            pos = mp.get("position", "")
            if is_es or is_pt:
                nat = translate_nationality(nat, code)
                pos = translate_position(pos, code)
            peak = _fmt_eur(mp.get("peak_value_eur"))
            mates = [
                f"{t.get('name', '')} ({t.get('matches_together', 0)})"
                for t in (d.get("teammates") or [])[:3]
                if t.get("name")
            ]
            rows.append(
                (
                    name,
                    f"{nat} · {pos}" if nat and pos else (nat or pos or "—"),
                    peak,
                    ", ".join(mates) or "—",
                )
            )
            if len(rows) >= 20:
                break
        if len(rows) < 7:
            seen_pairs = set()
            for p in puzzles:
                d = p.get("data", {})
                mp = d.get("main_player") or {}
                mp_name = mp.get("name", "")
                if not mp_name:
                    continue
                for t in d.get("teammates") or []:
                    t_name = t.get("name", "")
                    if not t_name or (mp_name, t_name) in seen_pairs:
                        continue
                    seen_pairs.add((mp_name, t_name))
                    t_nat = t.get("nationality", "")
                    t_pos = t.get("position", "")
                    if is_es or is_pt:
                        t_nat = translate_nationality(t_nat, code)
                        t_pos = translate_position(t_pos, code)
                    t_peak = _fmt_eur(t.get("peak_value_eur") or mp.get("peak_value_eur"))
                    matches_together = int(t.get("matches_together") or 0)
                    match_lbl = (
                        f"{matches_together} jogos juntos"
                        if is_pt
                        else (
                            f"{matches_together} partidos juntos"
                            if is_es
                            else f"{matches_together} matches together"
                        )
                    )
                    rows.append(
                        (
                            f"{mp_name} + {t_name}",
                            f"{t_nat} · {t_pos}" if t_nat and t_pos else (t_nat or t_pos or "—"),
                            t_peak,
                            match_lbl,
                        )
                    )
                    if len(rows) >= 10:
                        break
                if len(rows) >= 10:
                    break
        return title, headers, rows

    if game_id == "passport_fc":
        title = (
            f"Carimbos de Nacionalidade em Passaporte FC {prep_pt} {lname} (Transfermarkt)"
            if is_pt
            else (
                f"Sellos de Nacionalidad en Pasaporte FC {prep_es} {lname} (Transfermarkt)"
                if is_es
                else f"Verified {lname} Passport FC Nationality Stamps (Transfermarkt)"
            )
        )
        headers = (
            ("Clube", "Carimbo Fácil", "Médio · Difícil", "O Unicórnio (1 Jogador)")
            if is_pt
            else (
                ("Club", "Sello Fácil", "Medio · Difícil", "El Unicornio (1 Jugador)")
                if is_es
                else ("Club", "Easy Stamp", "Medium · Hard", "The Unicorn (1 Player)")
            )
        )
        seen = set()
        for p in puzzles:
            d = p.get("data", {})
            club = d.get("club", "")
            steps = d.get("steps") or []
            if not club or len(steps) < 4:
                continue
            unicorn = steps[-1].get("nationality", "")
            key = (club, unicorn)
            if key in seen:
                continue
            seen.add(key)
            n0 = steps[0].get("nationality", "")
            n1 = steps[1].get("nationality", "")
            n2 = steps[2].get("nationality", "")
            n_uni = unicorn
            if is_es or is_pt:
                n0 = translate_nationality(n0, code)
                n1 = translate_nationality(n1, code)
                n2 = translate_nationality(n2, code)
                n_uni = translate_nationality(n_uni, code)
            easy_s = f"{n0} ({steps[0].get('pool_size', 0)})"
            mid_hard = f"{n1} · {n2}"
            rows.append((club, easy_s, mid_hard, n_uni))
            if len(rows) >= 20:
                break
        return title, headers, rows

    if game_id == "anyone_but":
        title = (
            f"Tabuleiros de Exclusão Verificados {prep_pt} {lname} (Transfermarkt)"
            if is_pt
            else (
                f"Tableros de Exclusión Verificados {prep_es} {lname} (Transfermarkt)"
                if is_es
                else f"Verified {lname} Anyone But Exclusion Prompts (Transfermarkt)"
            )
        )
        headers = (
            ("Jogador Excluído", "Tabuleiros", "Critério Destaque", "Respostas Válidas")
            if is_pt
            else (
                ("Jugador Excluido", "Tablas", "Criterio Destacado", "Respuestas Válidas")
                if is_es
                else ("Excluded Star", "Tables", "Featured Prompt", "Valid Answers")
            )
        )
        seen = set()
        for p in puzzles:
            d = p.get("data", {})
            excl = d.get("excluded_player", "")
            tables = d.get("tables") or []
            if not excl or not tables or excl in seen:
                continue
            seen.add(excl)
            t0 = tables[0]
            raw_label = str(t0.get("label", ""))
            if is_pt:
                prompt_label = str(t0.get("label_pt") or "") or localize_anyone_but_label(
                    raw_label, "pt"
                )
            elif is_es:
                prompt_label = localize_anyone_but_label(raw_label, "es")
            else:
                prompt_label = raw_label
            rows.append(
                (
                    excl,
                    str(len(tables)),
                    prompt_label[:72],
                    str(t0.get("answer_count", len(t0.get("answers") or []))),
                )
            )
            if len(rows) >= 20:
                break
        return title, headers, rows

    # more_or_less
    title = (
        f"Cadeias Estatísticas Verificadas {prep_pt} {lname} (Transfermarkt)"
        if is_pt
        else (
            f"Cadenas Estadísticas Verificadas {prep_es} {lname} (Transfermarkt)"
            if is_es
            else f"Verified {lname} More or Less Stat Chains (Transfermarkt)"
        )
    )
    headers = (
        ("Âncora Inicial", "País · Pos.", "Métrica · Valor", "Próximo Duelo")
        if is_pt
        else (
            ("Ancla Inicial", "País · Pos.", "Métrica · Valor", "Rival de Cadena")
            if is_es
            else ("Chain Anchor", "Nation · Pos.", "Metric · Value", "Next Chain Matchup")
        )
    )
    seen = set()
    for p in puzzles:
        d = p.get("data", {})
        chain = d.get("chain") or []
        if len(chain) < 2:
            continue
        c0, c1 = chain[0], chain[1]
        name0 = c0.get("name", "")
        if not name0 or name0 in seen:
            continue
        seen.add(name0)
        nat = c0.get("nationality", "")
        pos = c0.get("position", "")
        if is_es or is_pt:
            nat = translate_nationality(nat, code)
            pos = translate_position(pos, code)
        stat_str = f"{_stat_label(c0.get('stat_key', ''), code)}: {c0.get('stat_value', 0)}"
        next_str = f"{c1.get('name', '')} ({_stat_label(c1.get('stat_key', ''), code)}: {c1.get('stat_value', 0)})"
        rows.append(
            (
                name0,
                f"{nat} · {pos}" if nat and pos else (nat or pos or "—"),
                stat_str,
                next_str,
            )
        )
        if len(rows) >= 20:
            break
    return title, headers, rows


def build_expansion_title_and_desc(league_slug, lmeta, mode, pack_total, is_es):
    """Build SEO-bounded title (<=60 chars) and unique meta description (100-160 chars)."""
    lname = lmeta["name_es"] if is_es else lmeta["name_en"]
    lshort = lmeta["short_es"] if is_es else lmeta["short_en"]
    mname = mode["name_es"] if is_es else mode["name_en"]
    mshort = mode["short_es"] if is_es else mode["short_en"]
    prep_es = lmeta["prep_es"]
    gid = mode["game_id"]

    if is_es:
        candidates = [
            f"{lname} {mname} – Quiz de Fútbol | Playmaker",
            f"{lshort} {mname} – Trivia Fútbol | Playmaker",
            f"{lshort} {mname} | Playmaker",
            f"{lshort} {mshort} | Playmaker",
        ]
        title = next((c for c in candidates if len(c) <= 60), candidates[-1][:60])
        desc_map = {
            "transfer_destination": (
                f"Juega gratis a Destino de Fichaje {prep_es} {lname}: {pack_total} trayectorias "
                "de traspasos pagados verificadas en Transfermarkt. Sin registro."
            ),
            "played_with": (
                f"Juega gratis a Jugó Con {prep_es} {lname}: {pack_total} retos verificados en "
                "Transfermarkt para adivinar el futbolista con 5 compañeros clave."
            ),
            "teammates": (
                f"Juega gratis a Compañeros {prep_es} {lname}: {pack_total} escaleras de 10 "
                "compañeros verificados en Transfermarkt con intentos ilimitados."
            ),
            "passport_fc": (
                f"Juega gratis a Pasaporte FC {prep_es} {lname}: {pack_total} retos de sellos "
                "FIFA verificados en Transfermarkt hasta llegar a El Unicornio."
            ),
            "anyone_but": (
                f"Juega gratis a Cualquiera Menos {prep_es} {lname}: {pack_total} tableros de "
                "exclusión verificados en Transfermarkt con 3 listas y Revisar VAR."
            ),
            "more_or_less": (
                f"Juega gratis a Más o Menos {prep_es} {lname}: {pack_total} cadenas de 10 rondas "
                "con estadísticas verificadas de Transfermarkt y 5 vidas. Sin registro."
            ),
        }
        desc = desc_map[gid]
    else:
        candidates = [
            f"{lname} {mname} – Football Quiz | Playmaker",
            f"{lshort} {mname} Quiz | Playmaker",
            f"{lshort} {mname} | Playmaker",
            f"{lshort} {mshort} | Playmaker",
        ]
        title = next((c for c in candidates if len(c) <= 60), candidates[-1][:60])
        desc_map = {
            "transfer_destination": (
                f"Play {lname} Transfer Destination free: {pack_total} verified Transfermarkt "
                "career transfer timelines in reverse chronological order. Zero sign-up."
            ),
            "played_with": (
                f"Play {lname} Played With free: {pack_total} Transfermarkt puzzles where 5 "
                "ranked career teammates reveal one mystery football star. Instant play."
            ),
            "teammates": (
                f"Play {lname} Teammates free: {pack_total} verified 10-teammate squad ladders "
                "backed by Transfermarkt appearance records with unlimited guesses."
            ),
            "passport_fc": (
                f"Play {lname} Passport FC free: {pack_total} club nationality ladders from Easy "
                "pools to 1-player Transfermarkt Unicorns with live Check VAR."
            ),
            "anyone_but": (
                f"Play {lname} Anyone But free: {pack_total} exclusion football trivia boards "
                "across 3 verified Transfermarkt prompts with Check VAR. Zero sign-up."
            ),
            "more_or_less": (
                f"Play {lname} More or Less free: {pack_total} 10-round Transfermarkt stat "
                "chains comparing club goals, assists, cards, and appearances. 5 lives."
            ),
        }
        desc = desc_map[gid]

    return title, desc


_LEAGUE_FLAVOR_EN = {
    "premier-league": (
        "England's top flight",
        "Big Six and mid-table English clubs",
        "British Pound headlines converted to Euros (€)",
    ),
    "la-liga": (
        "Spain's Primera División",
        "Real Madrid, Barcelona, Atlético, and Sevilla",
        "Spanish release-clause and permanent Euro fees",
    ),
    "champions-league": (
        "Europe's UEFA Champions League",
        "continental giants across top-five leagues",
        "cross-border European knockout transfers and appearances",
    ),
    "europa-league": (
        "Europe's UEFA Europa League",
        "continental contenders like Sevilla, Villarreal, Roma, Frankfurt, Benfica, and Ajax",
        "Thursday-night European knockout transfers and appearances",
    ),
    "world-cup": (
        "FIFA World Cup history",
        "national-team stars across every confederation",
        "primary FIFA nationality records in Transfermarkt",
    ),
    "serie-a": (
        "Italy's Calcio top division",
        "Juventus, Inter, AC Milan, Napoli, and Roma",
        "Italian domestic obligation-to-buy and rivalry crossings",
    ),
    "bundesliga": (
        "Germany's 50+1 Bundesliga",
        "Bayern Munich, Dortmund, Leipzig, and Leverkusen",
        "German youth-pipeline moves and high-scoring seasons",
    ),
    "ligue-1": (
        "France's Ligue 1 export hub",
        "PSG, Lyon, Marseille, Monaco, and Lille",
        "French academy pathways into Europe's top five leagues",
    ),
    "brasileirao": (
        "Brazil's Brasileirão Série A",
        "Flamengo, Palmeiras, Botafogo, São Paulo, and Santos",
        "South American permanent signings normalized to Euros (€)",
    ),
    "copa-libertadores": (
        "South America's Copa Libertadores",
        "Flamengo, Palmeiras, Botafogo, River Plate, and Boca Juniors",
        "CONMEBOL continental rivalries and Europe-bound transfer paths",
    ),
}

_LEAGUE_FLAVOR_ES = {
    "premier-league": (
        "la élite inglesa",
        "el Big Six y clubes de media tabla en Inglaterra",
        "traspasos ingleses convertidos a euros (€)",
    ),
    "la-liga": (
        "la Primera División española",
        "Real Madrid, Barcelona, Atlético y Sevilla",
        "cláusulas españolas y traspasos permanentes en euros",
    ),
    "champions-league": (
        "la UEFA Champions League",
        "gigantes continentales de las cinco grandes ligas",
        "cruces europeos entre fases de grupos y eliminatorias",
    ),
    "europa-league": (
        "el torneo continental de los jueves",
        "clubes históricos del segundo torneo UEFA como Sevilla, Villarreal, Roma, Eintracht, Benfica y Ajax",
        "noches eliminatorias, fichajes puentes y campañas europeas",
    ),
    "world-cup": (
        "la historia de la Copa del Mundo",
        "estrellas internacionales de todas las confederaciones",
        "nacionalidades FIFA primarias registradas en Transfermarkt",
    ),
    "serie-a": (
        "el Calcio italiano",
        "Juventus, Inter, AC Milan, Napoli y Roma",
        "operaciones internas con obligación de compra en Italia",
    ),
    "bundesliga": (
        "la Bundesliga alemana",
        "Bayern Munich, Dortmund, Leipzig y Leverkusen",
        "traspasos de formación alemana y campañas muy goleadoras",
    ),
    "ligue-1": (
        "la Ligue 1 francesa",
        "PSG, Lyon, Marsella, Mónaco y Lille",
        "canteras francesas exportando talento a toda Europa",
    ),
    "brasileirao": (
        "el Brasileirão Série A de Brasil",
        "Flamengo, Palmeiras, Botafogo, São Paulo y Santos",
        "fichajes definitivos brasileños normalizados en euros (€)",
    ),
    "copa-libertadores": (
        "la Copa Libertadores de la CONMEBOL",
        "Flamengo, Palmeiras, Botafogo, River Plate y Boca Juniors",
        "rivalidades continentales sudamericanas y saltos hacia Europa",
    ),
}


_LEAGUE_VOICE_EN = {
    "premier-league": {
        "free_tag": "with zero registration in your browser",
        "streak_note": "completely separate from your daily global Playmaker streak",
        "var_note": "live Check VAR appeals confirm any disputed English top-flight spell",
        "data_note": "Transfermarkt English domestic and European match archives through 2026",
        "window_tip": "Match the transfer window against English Big Six title cycles",
    },
    "la-liga": {
        "free_tag": "directly in any mobile or desktop browser at no cost",
        "streak_note": "tracked locally so your main daily global streak stays untouched",
        "var_note": "instant Check VAR verification covers every Primera División edge case",
        "data_note": "verified Spanish Primera División and Copa del Rey records up to 2026",
        "window_tip": "Cross-check Spanish release-clause eras and Clásico squad windows",
    },
    "champions-league": {
        "free_tag": "immediately without creating a Playmaker profile",
        "streak_note": "saved independently per competition without touching 00:00 UTC daily stats",
        "var_note": "real-time Check VAR review backs every continental knockout record",
        "data_note": "official UEFA Champions League and European club datasets through 2026",
        "window_tip": "Anchor on cross-border UCL knockout runs from 2010 onward",
    },
    "europa-league": {
        "free_tag": "instantly in your browser with zero account required",
        "streak_note": "isolated in its own Europa League storage bucket apart from global daily stats",
        "var_note": "live Check VAR review verifies every UEFA Europa League club and scorer record",
        "data_note": "verified UEFA Europa League and European club Transfermarkt datasets through 2026",
        "window_tip": "Anchor on Sevilla, Villarreal, Roma, and Frankfurt knockout cycles from 2012 onward",
    },
    "world-cup": {
        "free_tag": "instantly on phone or laptop with no sign-up barrier",
        "streak_note": "stored in its own World Cup progress bucket apart from global dailies",
        "var_note": "built-in Check VAR handles dual-heritage FIFA nationality disputes",
        "data_note": "international FIFA World Cup and club Transfermarkt logs through 2026",
        "window_tip": "Link post-tournament summer windows in 2014, 2018, and 2022",
    },
    "serie-a": {
        "free_tag": "free on demand with instant search autocomplete",
        "streak_note": "isolated in browser storage so daily global scores remain separate",
        "var_note": "Check VAR validates Italian obligation-to-buy and co-ownership eras",
        "data_note": "Calcio Serie A, Coppa Italia, and UEFA Transfermarkt tables through 2026",
        "window_tip": "Trace Turin, Milan, and Rome rivalry switches across each decade",
    },
    "bundesliga": {
        "free_tag": "without paywalls or login screens on any device",
        "streak_note": "kept separate from your daily arcade run for stress-free drilling",
        "var_note": "Check VAR checks official Bundesliga and DFB-Pokal senior appearances",
        "data_note": "German Bundesliga and DFB-Pokal Transfermarkt records through 2026",
        "window_tip": "Follow German academy stepping stones into Munich and Dortmund",
    },
    "ligue-1": {
        "free_tag": "straight from this page with zero account friction",
        "streak_note": "recorded independently of the global daily ladder in local storage",
        "var_note": "Check VAR resolves French Ligue 1 and Coupe de France edge cases",
        "data_note": "Ligue 1, Coupe de France, and European Transfermarkt logs through 2026",
        "window_tip": "Spot Monaco, Lyon, and Lille breakout export windows first",
    },
    "brasileirao": {
        "free_tag": "instantly in your browser with zero sign-up required",
        "streak_note": "tracked separately from your 00:00 UTC global daily Playmaker streak",
        "var_note": "Check VAR verifies Brazilian Série A and CONMEBOL senior club spells",
        "data_note": "verified Transfermarkt BRA1 club, player, and transfer records through June 2026",
        "window_tip": "Anchor on Flamengo, Palmeiras, and Botafogo permanent Euro transfers first",
    },
    "copa-libertadores": {
        "free_tag": "directly in any mobile or desktop browser with no account needed",
        "streak_note": "saved independently of your global daily streak in browser storage",
        "var_note": "Check VAR audits CONMEBOL club histories and South American nationalities",
        "data_note": "verified Transfermarkt CLI continental club and career logs through June 2026",
        "window_tip": "Link Libertadores winners from Brazil and Argentina to their European moves",
    },
}

_LEAGUE_VOICE_ES = {
    "premier-league": {
        "free_tag": "sin registro y directo en el navegador",
        "streak_note": "totalmente independiente de tu racha diaria global en Playmaker",
        "var_note": "Revisar VAR valida al instante cualquier etapa dudosa en Inglaterra",
        "data_note": "archivos ingleses y europeos de Transfermarkt actualizados en 2026",
        "window_tip": "Cruza cada ventana con las pugnas por el título del Big Six",
    },
    "la-liga": {
        "free_tag": "gratis desde móvil u ordenador sin crear cuenta",
        "streak_note": "guardado aparte en tu dispositivo sin tocar la racha diaria principal",
        "var_note": "Revisar VAR comprueba cada caso límite de Primera División y Copa",
        "data_note": "registros oficiales españoles de Primera División en Transfermarkt 2026",
        "window_tip": "Relaciona las cláusulas de rescisión con las plantillas del Clásico",
    },
    "champions-league": {
        "free_tag": "al momento sin formularios ni muros de pago",
        "streak_note": "separado por competición para entrenar sin arriesgar tu serie diaria",
        "var_note": "Revisar VAR respalda cada eliminatoria continental en directo",
        "data_note": "bases europeas de la UEFA Champions League en Transfermarkt 2026",
        "window_tip": "Ubica las grandes eliminatorias europeas desde 2010 en adelante",
    },
    "europa-league": {
        "free_tag": "al instante desde el navegador, totalmente abierto y sin registro",
        "streak_note": "almacenado por separado en el casillero europeo sin tocar tu racha global",
        "var_note": "el botón de VAR audita en vivo plantillas, cruces y artilleros de cada edición",
        "data_note": "registros contrastados del certamen continental UEFA hasta 2026",
        "window_tip": "Sitúa las campañas triunfales de Sevilla, Villarreal, Roma y Eintracht desde 2012",
    },
    "world-cup": {
        "free_tag": "sin barreras de registro en cualquier pantalla",
        "streak_note": "almacenado en su propio historial mundialista aparte del reto diario",
        "var_note": "Revisar VAR aclara dudas de doble nacionalidad FIFA al instante",
        "data_note": "datos mundialistas y de clubes de Transfermarkt verificados en 2026",
        "window_tip": "Asocia los mercados de verano tras los Mundiales de 2014, 2018 y 2022",
    },
    "serie-a": {
        "free_tag": "con autocompletado instantáneo y acceso libre",
        "streak_note": "aislado en tu navegador para practicar Calcio sin alterar rachas",
        "var_note": "Revisar VAR cubre cesiones con compra obligatoria del fútbol italiano",
        "data_note": "tablas del Calcio, Coppa Italia y torneos UEFA en Transfermarkt 2026",
        "window_tip": "Sigue los cruces directos entre Turín, Milán, Roma y Nápoles",
    },
    "bundesliga": {
        "free_tag": "sin pagos ni cuentas obligatorias en móvil o PC",
        "streak_note": "gestionado en paralelo al modo diario para ensayar con calma",
        "var_note": "Revisar VAR verifica apariciones sénior en Bundesliga y DFB-Pokal",
        "data_note": "estadísticas alemanas de Bundesliga y DFB-Pokal en Transfermarkt 2026",
        "window_tip": "Rastrea los saltos desde canteras alemanas hacia Múnich y Dortmund",
    },
    "ligue-1": {
        "free_tag": "desde esta misma página sin trámites de alta",
        "streak_note": "registrado aparte de la clasificación diaria global en memoria local",
        "var_note": "Revisar VAR resuelve casos particulares de Ligue 1 y Copa de Francia",
        "data_note": "historiales franceses de Ligue 1 y Europa en Transfermarkt 2026",
        "window_tip": "Identifica primero las hornadas exportadoras de Mónaco, Lyon y Lille",
    },
    "brasileirao": {
        "free_tag": "al instante en tu navegador sin crear cuenta",
        "streak_note": "guardado aparte sin alterar tu racha diaria global de las 00:00 UTC",
        "var_note": "Revisar VAR comprueba cualquier etapa oficial en clubes de la Série A brasileña",
        "data_note": "registros verificados BRA1 de Transfermarkt actualizados hasta junio de 2026",
        "window_tip": "Sitúa primero los fichajes definitivos en euros de Flamengo, Palmeiras y Botafogo",
    },
    "copa-libertadores": {
        "free_tag": "gratis desde móvil u ordenador sin registro",
        "streak_note": "almacenado en su propio historial continental aparte del reto diario global",
        "var_note": "Revisar VAR audita historiales de clubes de la CONMEBOL y selecciones sudamericanas",
        "data_note": "registros verificados CLI de Transfermarkt actualizados hasta junio de 2026",
        "window_tip": "Conecta los ciclos campeones de Brasil y Argentina con sus saltos a Europa",
    },
}


def build_expansion_faqs(league_slug, lmeta, mode, table_rows, pack_total, lives_label, is_es):
    """Build 4 unique, competition-grounded FAQs per (league_slug, mode, lang)."""
    lname = lmeta["name_es"] if is_es else lmeta["name_en"]
    prep_es = lmeta["prep_es"]
    gid = mode["game_id"]

    def _r(idx):
        row = (
            table_rows[idx]
            if idx < len(table_rows)
            else (table_rows[0] if table_rows else ("—", "—", "—", "—"))
        )
        return tuple(row) + ("—",) * max(0, 4 - len(row))

    r0, r1, r2, r3 = _r(0), _r(1), _r(2), _r(min(3, max(0, len(table_rows) - 1)))
    r4 = _r(min(4, max(0, len(table_rows) - 1)))

    if not is_es:
        arena, clubs_phrase, nuance = _LEAGUE_FLAVOR_EN[league_slug]
        v = _LEAGUE_VOICE_EN[league_slug]
        if gid == "transfer_destination":
            return [
                (
                    f"How many {lname} Transfer Destination paths can I play here?",
                    f"This {arena} collection packs {pack_total} career timelines—featuring {r0[0]} ({r0[3]}), {r1[0]} ({r1[3]}), and {r2[0]} ({r2[3]})—playable {v['free_tag']}.",
                ),
                (
                    f"Why are loans and free signings excluded from {lname} Transfer Destination?",
                    f"Only paid permanent senior transfers built from {nuance} appear in reverse order, keeping {v['data_note']} sharp and unambiguous.",
                ),
                (
                    f"What helps solve tough {lname} transfer chains within {lives_label}?",
                    f"{v['window_tip']}: reading {r3[0]} ({r3[3]}) alongside {clubs_phrase} narrows the era fast before spending a hint on {r4[0]}.",
                ),
                (
                    f"Will drilling {lname} Transfer Destination change my daily streak?",
                    f"No—your progress across all {pack_total} {lname} timelines stays {v['streak_note']}.",
                ),
            ]
        if gid == "played_with":
            return [
                (
                    f"How are the 5 teammate clues ordered in {lname} Played With?",
                    f"Inside these {pack_total} {arena} boards—including {r0[0]} ({r0[3]}) and {r1[0]} ({r1[3]})—clues climb from the 20th-most-shared partner up to the #1 teammate.",
                ),
                (
                    f"Which {lname} eras and clubs shape the Played With dataset?",
                    f"Rosters focus on {clubs_phrase} plus international teammates, powered by {v['data_note']} ({nuance}).",
                ),
                (
                    f"How do I crack {lname} Played With boards inside {lives_label}?",
                    f"{v['window_tip']}; matching {r2[0]} ({r2[1]}) or {r3[0]} ({r3[2]} peak value) against shared club badges solves most puzzles early.",
                ),
                (
                    f"Is {lname} Played With free to play without an account?",
                    f"Yes—all {pack_total} {lname} teammate mysteries launch {v['free_tag']} and stay {v['streak_note']}.",
                ),
            ]
        if gid == "teammates":
            return [
                (
                    f"How many 10-teammate ladders come in {lname} Teammates?",
                    f"You get {pack_total} {arena} squad ladders headlined by {r0[0]} ({r0[3]}), {r1[0]} ({r1[3]}), and {r2[0]}, playable {v['free_tag']}.",
                ),
                (
                    f"Why does {lname} Teammates give {lives_label}?",
                    f"Ten partners per board are ranked by verified shared outings across {clubs_phrase}, so you can hunt deep cuts like {r4[0]} without sudden elimination.",
                ),
                (
                    f"How do portraits and flags help solve {lname} Teammates?",
                    f"{v['window_tip']}: combining {r3[0]} ({r3[1]}) with {nuance} separates brief squad partners from decade-long club regulars.",
                ),
                (
                    f"Are {lname} Teammates totals backed by official match logs?",
                    f"Yes—every shared-appearance count draws from {v['data_note']} and stays {v['streak_note']}.",
                ),
            ]
        if gid == "passport_fc":
            return [
                (
                    f"How does the 4-tier ladder work in {lname} Passport FC?",
                    f"Across {pack_total} {arena} club boards—such as {r0[0]} (Unicorn: {r0[3]}) and {r1[0]} (Unicorn: {r1[3]})—you progress from Easy pools down to a 1-player Unicorn.",
                ),
                (
                    f"How are dual nationalities verified in {lname} Passport FC?",
                    f"Boards follow primary FIFA nationalities from {v['data_note']} ({nuance}), and {v['var_note']}.",
                ),
                (
                    f"Which teams feature in {lname} Passport FC?",
                    f"Challenges highlight {clubs_phrase}—including {r2[0]} ({r2[1]}) and {r3[0]} ({r3[2]})—for post-1990 senior appearances.",
                ),
                (
                    f"How many lives do I have in {lname} Passport FC?",
                    f"Each of the {pack_total} {lname} boards grants {lives_label} plus position hints, playable {v['free_tag']}.",
                ),
            ]
        if gid == "anyone_but":
            return [
                (
                    f"How do the 3 exclusion tables work in {lname} Anyone But?",
                    f"Every board across {pack_total} {arena} puzzles bans one icon—like {r0[0]} ({r0[2]}, {r0[3]} options) or {r1[0]}—and accepts any other verified match.",
                ),
                (
                    f"What happens if I enter the banned name in {lname} Anyone But?",
                    f"Typing the excluded star costs one of your {lives_label}; instead, lean on depth across {clubs_phrase} ({r2[0]} has {r2[3]} Table 1 answers).",
                ),
                (
                    f"Does {lname} Anyone But include Check VAR?",
                    f"Yes—prompts draw from {v['data_note']} ({nuance}), and {v['var_note']}.",
                ),
                (
                    f"Can I practice {lname} Anyone But without risking my daily streak?",
                    f"Yes—all {pack_total} {lname} exclusion boards run {v['free_tag']} and stay {v['streak_note']}.",
                ),
            ]
        # more_or_less
        return [
            (
                f"Which stats appear in {lname} More or Less?",
                f"All {pack_total} 10-round {arena} chains compare senior appearances, goals, assists, and cards from {v['data_note']}, starting with {r0[0]} ({r0[2]}) and {r1[0]} ({r1[2]}).",
            ),
            (
                f"How does the 10-round sliding chain work in {lname} More or Less?",
                f"Each step keeps the previous star on screen while asking whether the next {lname} challenger—such as {r2[0]} vs {r2[3]}—posts a higher or lower tally within {lives_label}.",
            ),
            (
                f"Why do {lname} stat duels produce upsets?",
                f"{v['window_tip']}: full senior club logs across {clubs_phrase} ({nuance}) mean ten-year veterans like {r3[0]} ({r3[2]}) frequently outpace younger headlines.",
            ),
            (
                f"Can I replay all {pack_total} {lname} More or Less chains free?",
                f"Yes—every chain launches {v['free_tag']} and stays {v['streak_note']}.",
            ),
        ]

    # Spanish FAQs
    arena_es, clubs_es, nuance_es = _LEAGUE_FLAVOR_ES[league_slug]
    vs = _LEAGUE_VOICE_ES[league_slug]
    if gid == "transfer_destination":
        return [
            (
                f"¿Cuántos recorridos incluye Destino de Fichaje {prep_es} {lname}?",
                f"Esta colección de {arena_es} agrupa {pack_total} trayectorias —con {r0[0]} ({r0[3]}), {r1[0]} ({r1[3]}) y {r2[0]} ({r2[3]})— accesibles {vs['free_tag']}.",
            ),
            (
                f"¿Por qué no cuentan cesiones ni libres en Destino de Fichaje {prep_es} {lname}?",
                f"Solo figuran traspasos definitivos pagados ({nuance_es}) en orden inverso, apoyados en {vs['data_note']}.",
            ),
            (
                f"¿Cómo resolver trayectorias difíciles {prep_es} {lname} en {lives_label}?",
                f"{vs['window_tip']}: situar a {r3[0]} ({r3[3]}) junto a {clubs_es} encuadra la generación antes de pedir pista con {r4[0]}.",
            ),
            (
                f"¿Altera este paquete {prep_es} {lname} mi racha diaria global?",
                f"No: tu avance en los {pack_total} retos de {lname} queda {vs['streak_note']}.",
            ),
        ]
    if gid == "played_with":
        return [
            (
                f"¿Cómo se ordenan las 5 pistas en Jugó Con {prep_es} {lname}?",
                f"En los {pack_total} tableros de {arena_es} —como {r0[0]} ({r0[3]}) y {r1[0]} ({r1[3]})— las pistas suben del 20.º socio más habitual hasta el #1.",
            ),
            (
                f"¿Qué clubes y datos nutren Jugó Con {prep_es} {lname}?",
                f"Las plantillas giran en torno a {clubs_es} y {vs['data_note']} ({nuance_es}).",
            ),
            (
                f"¿Qué táctica funciona mejor en Jugó Con {prep_es} {lname} con {lives_label}?",
                f"{vs['window_tip']}; cruzar a {r2[0]} ({r2[1]}) o {r3[0]} ({r3[2]}) con los clubes compartidos destapa al protagonista pronto.",
            ),
            (
                f"¿Puedo jugar Jugó Con {prep_es} {lname} gratis sin cuenta?",
                f"Sí: los {pack_total} desafíos de {lname} funcionan {vs['free_tag']} y quedan {vs['streak_note']}.",
            ),
        ]
    if gid == "teammates":
        return [
            (
                f"¿Cuántas escaleras trae Compañeros {prep_es} {lname}?",
                f"Dispone de {pack_total} escaleras de {arena_es} encabezadas por {r0[0]} ({r0[3]}), {r1[0]} ({r1[3]}) y {r2[0]}, jugables {vs['free_tag']}.",
            ),
            (
                f"¿Por qué Compañeros {prep_es} {lname} ofrece {lives_label}?",
                f"Los diez socios se ordenan por partidos compartidos en {clubs_es}, dejándote rastrear nombres como {r4[0]} sin cortes bruscos.",
            ),
            (
                f"¿Cómo aprovechar retratos y banderas en Compañeros {prep_es} {lname}?",
                f"{vs['window_tip']}: combinar a {r3[0]} ({r3[1]}) con {nuance_es} distingue a titulares históricos de socios puntuales.",
            ),
            (
                f"¿Son oficiales las cifras de Compañeros {prep_es} {lname}?",
                f"Sí: todos los recuentos proceden de {vs['data_note']} y permanecen {vs['streak_note']}.",
            ),
        ]
    if gid == "passport_fc":
        return [
            (
                f"¿Cómo avanza la escalera de Pasaporte FC {prep_es} {lname}?",
                f"En los {pack_total} retos de {arena_es} —como {r0[0]} (Unicornio: {r0[3]}) y {r1[0]} (Unicornio: {r1[3]})— pasas de Fácil hasta una nacionalidad única.",
            ),
            (
                f"¿Cómo se verifican las dobles nacionalidades en Pasaporte FC {prep_es} {lname}?",
                f"Se usa la bandera FIFA principal de {vs['data_note']} ({nuance_es}), y {vs['var_note']}.",
            ),
            (
                f"¿Qué equipos protagonizan Pasaporte FC {prep_es} {lname}?",
                f"El paquete reúne a {clubs_es} —incluidos {r2[0]} ({r2[1]}) y {r3[0]} ({r3[2]})— con debutantes oficiales desde 1990.",
            ),
            (
                f"¿Cuántas vidas incluye Pasaporte FC {prep_es} {lname}?",
                f"Cada uno de los {pack_total} tableros ofrece {lives_label} y pistas de demarcación, accesible {vs['free_tag']}.",
            ),
        ]
    if gid == "anyone_but":
        return [
            (
                f"¿Cómo funcionan las 3 listas de Cualquiera Menos {prep_es} {lname}?",
                f"Cada reto entre los {pack_total} de {arena_es} veta a un referente —como {r0[0]} ({r0[2]}, {r0[3]} opciones) o {r1[0]}— y acepta cualquier alternativa válida.",
            ),
            (
                f"¿Qué ocurre si elijo al jugador vetado en Cualquiera Menos {prep_es} {lname}?",
                f"Enviar el nombre prohibido resta una de tus {lives_label}; apóyate en {clubs_es} ({r2[0]} ofrece {r2[3]} respuestas en la Tabla 1).",
            ),
            (
                f"¿Está activo Revisar VAR en Cualquiera Menos {prep_es} {lname}?",
                f"Sí: cada criterio parte de {vs['data_note']} ({nuance_es}), y {vs['var_note']}.",
            ),
            (
                f"¿Puedo entrenar Cualquiera Menos {prep_es} {lname} sin riesgo para mi racha?",
                f"Sí: los {pack_total} tableros de {lname} funcionan {vs['free_tag']} y quedan {vs['streak_note']}.",
            ),
        ]
    # more_or_less
    return [
        (
            f"¿Qué métricas mide Más o Menos {prep_es} {lname}?",
            f"Las {pack_total} cadenas de 10 rondas de {arena_es} comparan partidos, goles, asistencias y tarjetas de {vs['data_note']}, arrancando con {r0[0]} ({r0[2]}) y {r1[0]} ({r1[2]}).",
        ),
        (
            f"¿Cómo funciona la cadena de 10 duelos en Más o Menos {prep_es} {lname}?",
            f"Cada paso mantiene en pantalla al jugador previo para decidir si el siguiente —como {r2[0]} ante {r2[3]}— suma más o menos dentro de tus {lives_label}.",
        ),
        (
            f"¿Por qué hay sorpresas en Más o Menos {prep_es} {lname}?",
            f"{vs['window_tip']}: las carreras completas en {clubs_es} ({nuance_es}) hacen que veteranos como {r3[0]} ({r3[2]}) superen a fichajes recientes.",
        ),
        (
            f"¿Es gratis repetir las {pack_total} cadenas de Más o Menos {prep_es} {lname}?",
            f"Sí: todas las cadenas se abren {vs['free_tag']} y permanecen {vs['streak_note']}.",
        ),
    ]


def build_expansion_howto(league_slug, lmeta, mode, pack_total, lives_label, is_es):
    """Build 3 distinct competition-tailored HowTo steps for Wave 1 & Wave 2 modes."""
    lname = lmeta["name_es"] if is_es else lmeta["name_en"]
    mname = mode["name_es"] if is_es else mode["name_en"]
    prep_es = lmeta["prep_es"]
    unit = mode["unit_es"] if is_es else mode["unit_en"]
    gid = mode["game_id"]

    if is_es:
        arena_es, clubs_es, _ = _LEAGUE_FLAVOR_ES[league_slug]
        name = f"Cómo jugar a {mname} {prep_es} {lname}"
        desc = f"Guía rápida para completar los {pack_total} {unit} de {mname} {prep_es} {lname} en Playmaker."
        steps_map = {
            "transfer_destination": [
                (
                    f"Analiza el destino más reciente en {lname}",
                    f"Observa el último club comprador, el año y el coste en euros (€) entre los {pack_total} recorridos de {arena_es}.",
                ),
                (
                    "Deduce al futbolista paso a paso",
                    f"Usa el autocompletado para identificar a la estrella de {clubs_es} antes de agotar tus {lives_label}.",
                ),
                (
                    "Desbloquea traspasos previos si dudas",
                    "Cada pista o fallo revela una escala anterior verificada en Transfermarkt hasta completar la trayectoria.",
                ),
            ],
            "played_with": [
                (
                    f"Revisa la primera pista de {lname}",
                    f"Estudia al 20.º compañero más frecuente y los clubes compartidos dentro de los {pack_total} retos de {arena_es}.",
                ),
                (
                    f"Acota la era en {clubs_es}",
                    f"Cruza nacionalidades y valores pico en el buscador para adivinar al jugador misterioso con {lives_label}.",
                ),
                (
                    "Escala hasta el compañero #1",
                    "Si fallas, se revela un socio con más partidos compartidos hasta identificar al protagonista.",
                ),
            ],
            "teammates": [
                (
                    f"Ubica al protagonista de {lname}",
                    f"Comprueba el perfil y valor pico de la estrella principal en cualquiera de los {pack_total} retos de {arena_es}.",
                ),
                (
                    "Completa primero los socios clave",
                    f"Acierta los compañeros con más partidos compartidos en {clubs_es} usando tus {lives_label}.",
                ),
                (
                    "Resuelve los retratos difíciles",
                    "Apóyate en la bandera y la etapa de carrera para cerrar los diez escalones del tablero.",
                ),
            ],
            "passport_fc": [
                (
                    f"Identifica el club de {lname}",
                    f"Revisa el club asignado entre los {pack_total} tableros de {arena_es} y su primer sello de nacionalidad.",
                ),
                (
                    "Sube de Fácil a Difícil",
                    f"Nombra futbolistas con partidos sénior desde 1990 en {clubs_es} protegiendo tus {lives_label}.",
                ),
                (
                    "Conquista El Unicornio",
                    "Resuelve el sello final de 1 solo jugador o apela cualquier caso límite con Revisar VAR.",
                ),
            ],
            "anyone_but": [
                (
                    f"Memoriza al jugador excluido en {lname}",
                    f"Fíjate bien en la estrella vetada al inicio de cada uno de los {pack_total} retos de {arena_es}.",
                ),
                (
                    "Supera las 3 tablas sin repetir al vetado",
                    f"Introduce alternativas verificadas de {clubs_es} en las tres listas manteniendo tus {lives_label}.",
                ),
                (
                    "Valida casos límite con VAR",
                    "Si tu respuesta cumple el criterio en Transfermarkt, Revisar VAR confirma el acierto al momento.",
                ),
            ],
            "more_or_less": [
                (
                    f"Lee la métrica activa de {lname}",
                    f"Comprueba el valor verificado de Transfermarkt del jugador ancla en las {pack_total} cadenas de {arena_es}.",
                ),
                (
                    "Elige Más o Menos en 10 rondas",
                    f"Compara goles, asistencias, tarjetas o apariciones entre estrellas de {clubs_es} con {lives_label}.",
                ),
                (
                    "Encadena las diez comparaciones",
                    "Cada acierto desliza el tablero al siguiente duelo hasta coronar la cadena completa.",
                ),
            ],
        }
        return {
            "name": name,
            "description": desc,
            "steps": [{"name": s[0], "text": s[1]} for s in steps_map[gid]],
        }

    arena, clubs_phrase, _ = _LEAGUE_FLAVOR_EN[league_slug]
    name = f"How to Play {lname} {mname}"
    desc = f"Step-by-step guide to mastering all {pack_total} {lname} {unit} on Playmaker."
    steps_map = {
        "transfer_destination": [
            (
                f"Read the latest {lname} move",
                f"Inspect the most recent paid club transfer, Euro (€) fee, and year across {pack_total} {arena} timelines.",
            ),
            (
                f"Name the footballer in {lives_label}",
                f"Use autocomplete to lock in the star linking {clubs_phrase} before running out of lives.",
            ),
            (
                "Reveal earlier career stops",
                "Each clue unlocks the next reverse-chronological Transfermarkt move until the full path clicks.",
            ),
        ],
        "played_with": [
            (
                f"Study Clue #1 in {lname}",
                f"Check the 20th-most-frequent teammate and shared clubs across {pack_total} verified {arena} boards.",
            ),
            (
                f"Narrow the {clubs_phrase} window",
                f"Combine nationality and peak value cues to identify the mystery player within {lives_label}.",
            ),
            (
                "Climb toward the #1 teammate",
                "Each reveal introduces a closer career partner until you pinpoint the exact star.",
            ),
        ],
        "teammates": [
            (
                f"Scan the featured {lname} star",
                f"Review the main player's club era and peak value across {pack_total} {arena} squad ladders.",
            ),
            (
                "Clear the top shared-appearance rungs",
                f"Name core partners from {clubs_phrase} first with {lives_label} available.",
            ),
            (
                "Unlock the trickiest bottom portraits",
                "Use nationality flags and club history to complete all ten verified teammates.",
            ),
        ],
        "passport_fc": [
            (
                f"Check the featured {lname} club",
                f"Start on the Easy nationality stamp inside any of the {pack_total} {arena} club ladders.",
            ),
            (
                "Climb Medium and Hard tiers",
                f"Name verified post-1990 senior players for {clubs_phrase} while protecting your {lives_label}.",
            ),
            (
                "Crack The Unicorn stamp",
                "Pinpoint the 1-player nationality or tap Check VAR to verify any disputed senior spell.",
            ),
        ],
        "anyone_but": [
            (
                f"Spot the banned {lname} star",
                f"Note the excluded player locked at the top of each of the {pack_total} {arena} boards.",
            ),
            (
                "Clear all 3 verified prompts",
                f"Submit eligible alternatives from {clubs_phrase} across every table within {lives_label}.",
            ),
            (
                "Use live Check VAR when needed",
                "Every Transfermarkt appearance and value prompt supports instant VAR verification.",
            ),
        ],
        "more_or_less": [
            (
                f"Check the active {lname} stat key",
                f"Note the anchor player's verified Transfermarkt count across {pack_total} {arena} chains.",
            ),
            (
                "Pick More or Less for 10 rounds",
                f"Judge whether the next star from {clubs_phrase} sits higher or lower within {lives_label}.",
            ),
            (
                "Complete the 10-round chain",
                "Each correct call slides the challenger into the anchor slot until all ten rounds clear.",
            ),
        ],
    }
    return {
        "name": name,
        "description": desc,
        "steps": [{"name": s[0], "text": s[1]} for s in steps_map[gid]],
    }


def build_expansion_factoids(puzzles, league_slug, lmeta, game_id, is_es):
    """Compute competition-specific Transfermarkt factoids directly from the pack's puzzles."""
    lname = lmeta["name_es"] if is_es else lmeta["name_en"]
    prep_es = lmeta["prep_es"]
    heading = (
        f"Datos Verificados del Paquete {prep_es} {lname} (Transfermarkt)"
        if is_es
        else f"Verified {lname} Pack Highlights (Transfermarkt)"
    )
    factoids = []
    if not puzzles:
        return heading, factoids

    if game_id == "transfer_destination":
        best_fee = (0.0, "", "", "", "")
        most_moves = (0, "")
        nats = Counter()
        for p in puzzles:
            d = p.get("data", {})
            pname = d.get("player_name", "")
            if d.get("nationality"):
                nats[d["nationality"]] += 1
            trs = d.get("transfers") or []
            if len(trs) > most_moves[0]:
                most_moves = (len(trs), pname)
            for t in trs:
                fee = float(t.get("transfer_fee") or 0)
                if fee > best_fee[0]:
                    best_fee = (
                        fee,
                        pname,
                        t.get("from_club_name", ""),
                        t.get("to_club_name", ""),
                        str(t.get("transfer_date") or "")[:4],
                    )
        top_nat = nats.most_common(2)
        if best_fee[0] > 0:
            factoids.append(
                f"Mayor traspaso pagado en este paquete de {lname}: {best_fee[1]} ({best_fee[2]} → {best_fee[3]}, {_fmt_eur(best_fee[0])}, {best_fee[4]})."
                if is_es
                else f"Highest verified paid transfer in {lname}: {best_fee[1]} ({best_fee[2]} → {best_fee[3]}, {_fmt_eur(best_fee[0])}, {best_fee[4]})."
            )
        if most_moves[0] > 0:
            factoids.append(
                f"Trayectoria más extensa en {lname}: {most_moves[1]} acumula {most_moves[0]} traspasos permanentes verificados."
                if is_es
                else f"Longest career timeline in {lname}: {most_moves[1]} spans {most_moves[0]} verified paid permanent moves."
            )
        if top_nat:
            nat_txt = ", ".join(
                f"{translate_nationality_es(n) if is_es else n} ({c})" for n, c in top_nat
            )
            factoids.append(
                f"Nacionalidades más representadas en {lname}: {nat_txt} sobre {len(puzzles)} trayectorias."
                if is_es
                else f"Top represented nationalities in {lname}: {nat_txt} across {len(puzzles)} verified timelines."
            )
        return heading, factoids

    if game_id == "played_with":
        top_peak = max(
            (
                (
                    float(p.get("data", {}).get("mystery_peak_value") or 0),
                    p.get("data", {}).get("mystery_player", ""),
                )
                for p in puzzles
            ),
            default=(0.0, ""),
        )
        nats = Counter(
            p.get("data", {}).get("mystery_nationality", "")
            for p in puzzles
            if p.get("data", {}).get("mystery_nationality")
        )
        top_nat = nats.most_common(2)
        if top_peak[0] > 0:
            factoids.append(
                f"Mayor valor pico de mercado en {lname}: {top_peak[1]} ({_fmt_eur(top_peak[0])}) encabeza los {len(puzzles)} retos."
                if is_es
                else f"Highest peak market value in {lname}: {top_peak[1]} ({_fmt_eur(top_peak[0])}) headlines the {len(puzzles)}-puzzle pack."
            )
        if top_nat:
            nat_txt = ", ".join(
                f"{translate_nationality_es(n) if is_es else n} ({c})" for n, c in top_nat
            )
            factoids.append(
                f"Países líderes en Jugó Con {prep_es} {lname}: {nat_txt}."
                if is_es
                else f"Most featured nations in {lname} Played With: {nat_txt}."
            )
        return heading, factoids

    if game_id == "teammates":
        best_pair = (0, "", "")
        for p in puzzles:
            d = p.get("data", {})
            mp = (d.get("main_player") or {}).get("name", "")
            for t in d.get("teammates") or []:
                mt = int(t.get("matches_together") or 0)
                if mt > best_pair[0]:
                    best_pair = (mt, mp, t.get("name", ""))
        if best_pair[0] > 0:
            factoids.append(
                f"Sociedad más frecuente en {lname}: {best_pair[1]} y {best_pair[2]} compartieron {best_pair[0]} partidos oficiales verificados."
                if is_es
                else f"Most shared partnership in {lname}: {best_pair[1]} and {best_pair[2]} logged {best_pair[0]} verified matches together."
            )
        factoids.append(
            f"Cobertura total en {lname}: {len(puzzles)} escaleras verificadas de 10 compañeros ({len(puzzles) * 10} emparejamientos)."
            if is_es
            else f"Total {lname} coverage: {len(puzzles)} verified 10-teammate ladders ({len(puzzles) * 10} teammate pairings)."
        )
        return heading, factoids

    if game_id == "passport_fc":
        clubs = Counter(
            p.get("data", {}).get("club", "") for p in puzzles if p.get("data", {}).get("club")
        )
        unicorns = {
            (p.get("data", {}).get("steps") or [{}])[-1].get("nationality", "")
            for p in puzzles
            if p.get("data", {}).get("steps")
        }
        unicorns.discard("")
        top_clubs = ", ".join(f"{c} ({n})" for c, n in clubs.most_common(3))
        if top_clubs:
            factoids.append(
                f"Clubes principales en Pasaporte FC {prep_es} {lname}: {top_clubs}."
                if is_es
                else f"Most featured clubs in {lname} Passport FC: {top_clubs}."
            )
        factoids.append(
            f"Diversidad de El Unicornio en {lname}: {len(unicorns)} nacionalidades FIFA únicas de 1 solo jugador en {len(puzzles)} tableros."
            if is_es
            else f"Unicorn diversity in {lname}: {len(unicorns)} distinct 1-player FIFA nationalities across {len(puzzles)} boards."
        )
        return heading, factoids

    if game_id == "anyone_but":
        total_tables = sum(len(p.get("data", {}).get("tables") or []) for p in puzzles)
        widest = (0, "", "")
        for p in puzzles:
            d = p.get("data", {})
            for t in d.get("tables") or []:
                cnt = int(t.get("answer_count") or len(t.get("answers") or []))
                if cnt > widest[0]:
                    widest = (cnt, d.get("excluded_player", ""), t.get("label", ""))
        factoids.append(
            f"Volumen verificado en {lname}: {len(puzzles)} tableros con {total_tables} listas de exclusión."
            if is_es
            else f"Verified {lname} volume: {len(puzzles)} exclusion boards spanning {total_tables} Transfermarkt prompt tables."
        )
        if widest[0] > 0:
            widest_label = localize_anyone_but_label_es(widest[2]) if is_es else widest[2]
            factoids.append(
                f"Lista más amplia en {lname}: {widest[0]} respuestas válidas en «{widest_label}» (sin {widest[1]})."
                if is_es
                else f"Deepest eligible pool in {lname}: {widest[0]} verified answers for '{widest_label}' (excluding {widest[1]})."
            )
        return heading, factoids

    # more_or_less
    stat_counts = Counter()
    max_stat = (0, "", "")
    for p in puzzles:
        for item in p.get("data", {}).get("chain") or []:
            sk = item.get("stat_key", "")
            if sk:
                stat_counts[sk] += 1
            sv = int(item.get("stat_value") or 0)
            if sv > max_stat[0]:
                max_stat = (sv, item.get("name", ""), sk)
    stat_lang = "es" if is_es else "en"
    top_metrics = ", ".join(_stat_label(k, stat_lang) for k, _ in stat_counts.most_common(3))
    if top_metrics:
        factoids.append(
            f"Métricas líderes en {lname}: {top_metrics} a lo largo de {len(puzzles)} cadenas de 10 rondas."
            if is_es
            else f"Headline {lname} metrics: {top_metrics} across {len(puzzles)} verified 10-round chains."
        )
    if max_stat[0] > 0:
        factoids.append(
            f"Marca más alta en {lname}: {max_stat[1]} registra {max_stat[0]} en {_stat_label(max_stat[2], stat_lang)}."
            if is_es
            else f"Highest single stat in {lname}: {max_stat[1]} posts {max_stat[0]} in {_stat_label(max_stat[2], stat_lang)}."
        )
    return heading, factoids


_EN_RECORD_TABLE_HEADERS: frozenset[str] = frozenset(
    {
        "Tournament",
        "Golden Boot Leader",
        "Nation",
        "Goals (Apps)",
        "Season",
        "Top Scorer",
        "Club",
        "Record Player",
        "Transfer Path",
        "Fee (€)",
        "Year",
        "Record Signing",
        "From Club",
        "Clue #1 (Lowest)",
        "Clue #5 (Highest)",
        "Year Span",
        "Criterion A",
        "Criterion B",
        "Valid Players",
        "Verified Examples",
        "Mystery Player",
        "Nation · Position",
        "Steps",
        "Verified Club Chain",
        "Round",
        "Fixture",
        "Score",
        "Venue",
        "Date",
        "Formations",
        "Player",
        "Nation · Pos.",
        "Moves",
        "Headline Paid Transfer (€)",
        "Peak Value",
        "Frequent Teammates",
        "Featured Star",
        "Top Shared Teammates",
        "Easy Stamp",
        "Medium · Hard",
        "The Unicorn (1 Player)",
        "Excluded Star",
        "Tables",
        "Featured Prompt",
        "Valid Answers",
        "Chain Anchor",
        "Metric · Value",
        "Next Chain Matchup",
    }
)

_EN_MATCH_ROUNDS: frozenset[str] = frozenset(
    {
        "Group Stage",
        "Last 16",
        "Round of 16",
        "Round of 32",
        "Quarter-Finals",
        "Quarter-Final",
        "Semi-Finals",
        "Semi-Final",
        "Third Place",
        "3rd Place",
        "Intermediate Stage",
    }
)

_EN_FORMATION_MOD_RE = re.compile(
    r"\b(double\s+6|diamond|attacking|defending|flat)\b",
    re.IGNORECASE,
)

_NATION_COUNT_RE = re.compile(r"^(.+?)\s*\(\d+\)$")


def detect_pt_table_english_leaks(
    table_headers: list | tuple | None,
    table_rows: list | tuple | None,
) -> list[str]:
    """Return a list of English header or cell bleed findings for a PT-BR record table."""
    leaks: list[str] = []
    if table_headers:
        for hdr in table_headers:
            h_str = str(hdr).strip()
            if h_str in _EN_RECORD_TABLE_HEADERS:
                leaks.append(f"English table header: {h_str!r}")

    if not table_rows:
        return leaks

    maps = get_glossary_maps("pt")
    en_only_nats = {en for en, pt in maps["nationalities"].items() if en != pt}
    en_only_pos = {en for en, pt in maps["positions"].items() if en != pt}
    en_stat_labels = tuple(_STAT_KEY_LABELS_EN.values())

    for row in table_rows:
        for raw_cell in row:
            cell = str(raw_cell).strip()
            if not cell:
                continue
            if cell in _EN_MATCH_ROUNDS:
                leaks.append(f"English match round: {cell!r}")
                continue
            if cell.startswith("World Cup "):
                leaks.append(f"English tournament label: {cell!r}")
                continue
            if (
                cell.startswith(("Played for ", "Represented ", "Won the "))
                or " who played for " in cell
                or " career goals" in cell
            ):
                leaks.append(f"English prompt/statement: {cell!r}")
                continue
            for st_lbl in en_stat_labels:
                if f"{st_lbl}:" in cell:
                    leaks.append(f"English stat label {st_lbl!r} in {cell!r}")
                    break
            if re.search(r"\d-\d", cell) and _EN_FORMATION_MOD_RE.search(cell):
                leaks.append(f"English formation modifier: {cell!r}")
            # Check structured segments for untranslated English nationalities / positions
            segments = [cell]
            for sep in (" · ", " → ", " vs "):
                if sep in cell:
                    segments = [part.strip() for part in cell.split(sep)]
                    break
            for seg in segments:
                m_cnt = _NATION_COUNT_RE.match(seg)
                token = m_cnt.group(1).strip() if m_cnt else seg
                if token in en_only_pos:
                    leaks.append(f"English position {token!r} in {cell!r}")
                elif token in en_only_nats:
                    leaks.append(f"English nationality {token!r} in {cell!r}")
    return leaks


def validate_league_mode_quality_gate(
    *,
    league_slug: str,
    game_id: str,
    pack_total: int,
    table_rows: list | tuple,
    tactics_en: str = "",
    tactics_es: str = "",
    tactics_pt: str | None = None,
    faqs_en: list | tuple = (),
    faqs_es: list | tuple = (),
    faqs_pt: list | tuple | None = None,
    table_headers: list | tuple | None = None,
    lang: str | None = None,
) -> list[str]:
    """
    Automated anti-thin-page build gate enforced before any League x Mode page
    is published or admitted to sitemap.xml.

    Returns a list of violation strings (empty list == PASS).
    """
    errors: list[str] = []
    if league_slug in CONMEBOL_LEAGUES:
        min_puzzles = MIN_CONMEBOL_PUZZLE_COUNT
    else:
        min_puzzles = MIN_WAVE_PUZZLE_COUNT if game_id in EXPANSION_MODES else MIN_CORE_PUZZLE_COUNT
    if pack_total < min_puzzles:
        errors.append(
            f"{league_slug}/{game_id}: pack_total={pack_total} below minimum gate ({min_puzzles})"
        )
    if not table_rows or len(table_rows) < 7:
        errors.append(
            f"{league_slug}/{game_id}: competition record table has {len(table_rows or [])} rows (need >= 7)"
        )

    is_pt_only = lang == "pt" or (
        lang is None and (tactics_pt is not None or faqs_pt is not None) and not tactics_en
    )
    if is_pt_only:
        if not isinstance(tactics_pt, str) or len(tactics_pt.strip()) < 100:
            errors.append(f"{league_slug}/{game_id}: missing or thin Portuguese tactics copy")
        if not faqs_pt or len(faqs_pt) < 4:
            errors.append(
                f"{league_slug}/{game_id} (pt): expected >= 4 FAQPage items, got {len(faqs_pt or [])}"
            )
        else:
            qs = [str(q).strip() for q, _ in faqs_pt if str(q).strip()]
            ans = [str(a).strip() for _, a in faqs_pt if str(a).strip()]
            if len(set(qs)) < 4 or len(ans) < 4:
                errors.append(
                    f"{league_slug}/{game_id} (pt): FAQPage items must contain 4 unique non-empty Q&A pairs"
                )
        for leak in detect_pt_table_english_leaks(table_headers, table_rows):
            errors.append(f"{league_slug}/{game_id} (pt): {leak}")
        return errors

    if not isinstance(tactics_en, str) or len(tactics_en.strip()) < 100:
        errors.append(f"{league_slug}/{game_id}: missing or thin English tactics copy")
    if not isinstance(tactics_es, str) or len(tactics_es.strip()) < 100:
        errors.append(f"{league_slug}/{game_id}: missing or thin Spanish tactics copy")
    faq_pairs: list[tuple[str, list | tuple]] = [("en", faqs_en), ("es", faqs_es)]
    if tactics_pt is not None:
        if not isinstance(tactics_pt, str) or len(tactics_pt.strip()) < 100:
            errors.append(f"{league_slug}/{game_id}: missing or thin Portuguese tactics copy")
    if faqs_pt is not None:
        faq_pairs.append(("pt", faqs_pt))
    for lang_lbl, faq_list in faq_pairs:
        if not faq_list or len(faq_list) < 4:
            errors.append(
                f"{league_slug}/{game_id} ({lang_lbl}): expected >= 4 FAQPage items, got {len(faq_list or [])}"
            )
        else:
            qs = [str(q).strip() for q, _ in faq_list if str(q).strip()]
            ans = [str(a).strip() for _, a in faq_list if str(a).strip()]
            if len(set(qs)) < 4 or len(ans) < 4:
                errors.append(
                    f"{league_slug}/{game_id} ({lang_lbl}): FAQPage items must contain 4 unique non-empty Q&A pairs"
                )
    return errors
