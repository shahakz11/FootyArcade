# Generative Engine Optimization (GEO) Audit Report
**Target Platform:** [Playmaker](https://playmaker.best) (`playmaker.best`)  
**Audit Date:** December 31, 2026
**Architecture:** 14-Mode Trilingual Daily Football Trivia Arcade (English `/`, Spanish `/es/`, & Portuguese `/pt/`)
**Framework:** GEO Standard (Google AI Overviews, ChatGPT Search, Perplexity, Bing Copilot)

---

## 1. Executive Summary & GEO Readiness Score

```
============================================================
              OVERALL GEO READINESS SCORE: 91/100
============================================================
 [■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■□□□□□] 91%
 Status: VERY HIGH READINESS (Production-Verified GEO Stack)
============================================================
```

Playmaker operates a single-source-of-truth multilingual architecture across **14 live daily game modes** (24 compiled EN/ES game pages, including **2-Player Pass & Play** on all 12 modes — Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin'em Up, Teammates, and More or Less — with `playMode: ["SinglePlayer", "MultiPlayer"]` and `numberOfPlayers` JSON-LD, optional turn shot clock `Off`/`15s`/`30s`/`45s`, deterministic tie-breakers by more lives left then fewer hints used, cumulative session series counter, Turn-by-Turn timeline recap, and result-modal cross-game switcher), **2 bilingual league directory indexes** (`/leagues/`, `/es/ligas/`), **8 bilingual leagues (16 league trivia hubs)** (Premier League, La Liga, Champions League, Europa League, Serie A, Bundesliga, Ligue 1, and World Cup in EN and ES, plus Brasileirão and Copa Libertadores LatAm hubs), **190 curated playable league × mode pages** (95 EN + 95 ES, with matching `playMode` and `numberOfPlayers` JSON-LD), **4 entity directory indexes** (`/clubs/`, `/es/clubes/`, `/nations/`, `/es/selecciones/`), **56 curated club & World Cup nation hub pairs (112 hubs)** plus **2 Ballon d'Or award hubs** (`/awards/ballon-dor/`, `/es/premios/balon-de-oro/`), **6 playable modifier hubs** (Pass & Play, Online Challenge, and Practice & World Cup packs in EN and ES), **38 bilingual guide URLs** (2 guide index hubs + 36 evergreen editorial, multiplayer & strategy guides across 18 bilingual guide pairs including `/guides/2-player-football-trivia/` and `/es/guias/trivia-futbol-2-jugadores/`), **4 bilingual trivia & spoiler-safe answer hubs** (`/trivia/`, `/es/trivia/`, `/answers/`, `/es/respuestas/`), **270 dated answer archives** (90 EN + 90 ES + 90 PT-BR in `sitemap-archive.xml`), **144 graduated PT-BR core pages** (`/pt/`, 12 daily games, 10 league hubs, 95 playable league × mode pages, 3 play modifier hubs, 6 guides, `/pt/respostas/`, 9 Lusophone entity hubs & directories, and 6 trust/press pages), and **14 bilingual homepage, About/Methodology, Press, and trust/legal pages** (**836 canonical URLs** in `sitemap.xml`: 566 core pages in `sitemap-core.xml` + 270 dated answer archives in `sitemap-archive.xml`). All public metadata, JSON-LD graphs (including locale-scoped `#website` `@id`s, localized EN/ES `Organization.contactPoint.url`, `VideoGame.publisher`, `playMode`, `numberOfPlayers`, and `Dataset` provenance nodes linked to `https://playmaker.best/#organization` and hub/guide/archive `dateModified` synchronized with `sitemap.xml` `<lastmod>`), a concise `< 10 KB` `/llms.txt` directory manifest covering all 36 exact canonical EN/ES/PT-BR game URLs with zero brace globs, and `/llms-full.txt` (covering Global Daily & Weekly Leaderboard with 14-mode normalized scoring up to 1,400 points, Daily Community Benchmarks with community win rate, average score, and `Top X%` percentile, zero-sign-up **Private Friend Leagues** with 6-character join codes, `?league=CODE` invite links, and daily/weekly standings, **Live Per-Slot Pick Rarity** percentage badges and rarity score tiers, **18 Milestone Badges** across 5 categories in the browser-saved **Trophy Shelf**, Pass & Play across all 12 modes with shot clock, tie-breakers, series counter, Turn-by-Turn timeline, and cross-game switcher, Open Challenge up to 200 entries, `.ics` reminders, and PNG scorecards), below-the-fold quick-facts `<table>` summaries on all 24 game pages, and 134–167 word `<article>` answer blocks are deterministically generated from `games.json` and Transfermarkt datasets updated to **June 2026** across all 12 modes, guarded by automated CI parity test suites (`tests/test_geo_parity.py`, `tests/test_dataset_claims_parity.py`, `tests/test_content_hubs_and_guides.py`, `tests/test_trivia_and_answer_hubs.py`, and `tests/test_seo_robots_sitemap.py`).

Remaining score headroom (9 points) is concentrated in off-site authority signals (Wikidata/Wikipedia entity creation, Reddit/community mentions) and optional `VideoObject` schema embeds for the Shorts/Reels pipeline.

---

## 2. Platform Breakdown

| AI Search Platform | Readiness Score | Primary Citation Drivers | Status & Assessment |
|---|:---:|---|---|
| **Google AI Overviews** | **93 / 100** | Unified JSON-LD `@graph` (`Organization`, `WebSite`, `WebApplication`, `ItemList`, `VideoGame`, `HowTo`, `FAQPage`, `CollectionPage`), 1:1 HTML↔JSON-LD FAQ parity, bilingual `hreflang` | **Excellent**: Zero duplicate microdata, no dead `SearchAction`, localized EN/ES `Organization.description`, verified CSV-grounded copy across all 12 modes and 16 league hubs (8 bilingual leagues). |
| **ChatGPT (SearchGPT / GPTBot)** | **91 / 100** | Explicit `GPTBot`, `OAI-SearchBot`, and `ChatGPT-User` allowance in `robots.txt`; trilingual `/llms.txt` covering all 36 canonical EN/ES/PT-BR game URLs and hubs | **Excellent**: Deterministic definitional passages (134–167 words) on every EN and ES game page with Transfermarkt attribution. |
| **Perplexity AI** | **89 / 100** | Explicit `PerplexityBot` allowance, tabular 12-mode overviews on `index.html`, `es/index.html`, and `/llms.txt`, verified Transfermarkt records | **Very Strong**: Direct-answer tables and CSV-verified league hub stats; can grow further via off-site football community citations. |
| **Bing Copilot** | **91 / 100** | Complete OpenGraph/Twitter metadata, automated 836-URL `sitemap.xml` (`566` core + `270` dated archives) synced with JSON-LD `dateModified`, fast static HTML delivery, clean EN/ES/PT canonical hierarchy | **Excellent**: Non-indexable 7-day playable archive pages (`*_d1.html`–`*_d7.html`) protect crawl budget while canonical routes stay clean. |

---

## 3. Evaluation by GEO Criteria

```
┌─────────────────────────────────────────────────────────────┐
│ Category                     Weight   Score   Status        │
├─────────────────────────────────────────────────────────────┤
│ 1. Citability Score           25%     24/25   Excellent     │
│ 2. Structural Readability     20%     19/20   Excellent     │
│ 3. Multi-Modal Content        15%     12/15   Strong        │
│ 4. Authority & Brand Signals  20%     17/20   Very Strong   │
│ 5. Technical Accessibility    20%     19/20   Excellent     │
├─────────────────────────────────────────────────────────────┤
│ TOTAL GEO SCORE              100%     91/100  Grade: A      │
└─────────────────────────────────────────────────────────────┘
```

### 3.1 Citability Score (24/25)
- **Optimal Passage Length (134–167 words across all 24 game pages):**
  - `scripts/build_geo_surfaces.py` injects a static, Transfermarkt-grounded `<article>` block into every compiled EN and ES game page, enforced within the 134–167 word window by `tests/test_geo_parity.py`.
- **CSV-to-Copy Factual Parity:**
  - `tests/test_dataset_claims_parity.py` and `tests/test_geo_parity.py` verify that public copy matches `daily_scorers_games.csv` (360 targets spanning `2012/13–2025/26` across Europe's top 5 domestic leagues, UEFA Champions League, UEFA Europa League, and post-2012 club-era leaderboards), `daily_destination_games.csv`, and `daily_linem_up_games.csv` (including singular verified Serie A derby wording for the 2020 Inter Milan vs AC Milan match).
- **Unified Data Freshness & Attribution:**
  - Every EN and ES surface consistently cites **Transfermarkt** (plus official UEFA, FIFA, and domestic league match sheets for Lin'em Up / Once Inicial) updated to **June 2026** (`junio de 2026`).

### 3.2 Structural Readability (19/20)
- **12-Mode Comparative & Per-Game Quick-Facts Tables:** Both `index.html` and `es/index.html` render semantic 12-mode overview tables alongside `/llms.txt` Markdown tables, and all 24 compiled EN and ES game pages render a below-the-fold 5-row static HTML quick-facts `<table>` (Format, Lives, Data Source, Daily Reset, 7-Day Archive) with exact `initialLives` parity (6 lives in Top Scorers, 3 lives in Club Connect, `Unlimited (10 rounds)` / `Sin límite (10 rondas)` for `initialLives: 0` in Teammates / Compañeros, and 5 lives across the other 9 modes).
- **1:1 Synchronized FAQs:** Visible `<details>`/`<summary>` FAQ accordions match JSON-LD `FAQPage` entities 1:1 on homepages, all 24 game pages, all 16 league hubs (8 bilingual leagues), all 18 bilingual editorial/strategy guides, and all 4 trivia/answers hubs with zero duplicate HTML microdata.

### 3.3 Multi-Modal Content (12/15)
- **Visual & Brand Assets:** Optimized SVG/raster brand logos, `social_share.png` OpenGraph previews, and subsetted Material Symbols icons verified by `tests/test_material_symbols_subset.py`.
- **Opportunity:** Embed `VideoObject` JSON-LD and short preview clips from the automated Shorts/Reels pipeline (`video_engine/`) where appropriate without blocking above-the-fold gameplay.

### 3.4 Authority & Brand Signals (17/20)
- **Entity Linking:** `Organization` JSON-LD includes localized English and Spanish descriptions, `sameAs` links to Instagram (`@playmaker.best1`), TikTok (`@playmaker.best`), YouTube (`@best.playmaker`), and GitHub (`shahakz11/FootyArcade`), plus bilingual About & Methodology pages (`/about.html`, `/es/about.html`), and all 24 EN/ES `VideoGame` JSON-LD nodes link `"publisher": {"@id": "https://playmaker.best/#organization"}`.
- **VAR Verification Mechanism:** Real-time automated Video Assistant Referee (VAR) appeals provide transparent, user-verifiable trust signals.
- **Opportunity:** Expand off-site entity footprint (Wikidata entry, football trivia community threads, and external editorial citations).

### 3.5 Technical Accessibility (19/20)
- **Unobstructed Above-the-Fold Gameplay:** Interactive game boards render immediately above the fold on all `/` and `/es/` routes; crawlable `<article>` context and cross-game links sit cleanly below the board.
- **Explicit AI Crawler Directives (`robots.txt`):** Explicitly allows `GPTBot`, `OAI-SearchBot`, `ChatGPT-User`, `ClaudeBot`, `PerplexityBot`, and `Applebot-Extended` for `/` and `/llms.txt`, while disallowing internal build directories (`/templates/`, `/data/`, `/scripts/`, `*.csv`, `*.py`) and bulk training scrapers (`CCBot`, `anthropic-ai`, `Bytespider`).
- **Trilingual Index Hygiene:** 836 canonical URLs in `sitemap.xml` (566 core pages in `sitemap-core.xml` + 270 dated answer archives in `sitemap-archive.xml`) with mutual `en` / `es` / `pt-BR` / `x-default` `hreflang` links, content-hash-pinned `lastmod` / `dateModified` across non-daily hubs, guides, and trust pages, and immutable archive-date timestamps on all 270 dated answer archives; 7-day playable archive pages (`*_d1.html`–`*_d7.html`) remain `noindex`.

---

## 4. Current 14-Mode Bilingual Inventory

| # | English Mode | Spanish Mode | Lives | Canonical EN / ES URLs |
|---:|---|---|:---:|---|
| 1 | **Top Transfers** | **Top Fichajes** | 5 | `/games/top_transfers.html` · `/es/games/top_transfers.html` |
| 2 | **Transfer Destination** | **Destino de Fichaje** | 5 | `/games/transfer_destination.html` · `/es/games/transfer_destination.html` |
| 3 | **Top Scorers** | **Máximos Goleadores** | 6 | `/games/top_scorers.html` · `/es/games/top_scorers.html` |
| 4 | **Club Connect** | **Conexión de Clubes** | 3 | `/games/club_connect.html` · `/es/games/club_connect.html` |
| 5 | **Player Chain** | **Cadena de Jugadores** | 5 | `/games/player_chain.html` · `/es/games/player_chain.html` |
| 6 | **Played With** | **Jugó Con** | 5 | `/games/played_with.html` · `/es/games/played_with.html` |
| 7 | **Passport FC** | **Pasaporte FC** | 5 | `/games/passport_fc.html` · `/es/games/passport_fc.html` |
| 8 | **This & That** | **Esto y Aquello** | 5 | `/games/this_and_that.html` · `/es/games/this_and_that.html` |
| 9 | **Anyone But** | **Cualquiera Menos** | 5 | `/games/anyone_but.html` · `/es/games/anyone_but.html` |
| 10 | **Lin'em Up** | **Once Inicial** | 5 | `/games/linem_up.html` · `/es/games/linem_up.html` |
| 11 | **Teammates** | **Compañeros** | 0 (10 rounds) | `/games/teammates.html` · `/es/games/teammates.html` |
| 12 | **More or Less** | **Más o Menos** | 5 | `/games/more_or_less.html` · `/es/games/more_or_less.html` |
| 13 | **Footy Grid** | **Cuadrícula Fútbol** | 9 | `/games/footy_grid.html` · `/es/games/footy_grid.html` |
| 14 | **Career Flight** | **Vuelo de Carrera** | 5 | `/games/career_flight.html` · `/es/games/career_flight.html` |

---

## 5. Bilingual Hubs, Guides & `/llms.txt` Surfaces

- **Homepages:** `https://playmaker.best/` · `https://playmaker.best/es/`
- **About & Methodology:** `https://playmaker.best/about.html` · `https://playmaker.best/es/about.html`
- **Premier League Hub:** `https://playmaker.best/leagues/premier-league/` · `https://playmaker.best/es/ligas/premier-league/`
- **La Liga Hub:** `https://playmaker.best/leagues/la-liga/` · `https://playmaker.best/es/ligas/la-liga/`
- **Champions League Hub:** `https://playmaker.best/leagues/champions-league/` · `https://playmaker.best/es/ligas/champions-league/`
- **Europa League Hub:** `https://playmaker.best/leagues/europa-league/` · `https://playmaker.best/es/ligas/europa-league/`
- **Serie A Hub:** `https://playmaker.best/leagues/serie-a/` · `https://playmaker.best/es/ligas/serie-a/`
- **Bundesliga Hub:** `https://playmaker.best/leagues/bundesliga/` · `https://playmaker.best/es/ligas/bundesliga/`
- **Ligue 1 Hub:** `https://playmaker.best/leagues/ligue-1/` · `https://playmaker.best/es/ligas/ligue-1/`
- **World Cup Hub:** `https://playmaker.best/leagues/world-cup/` · `https://playmaker.best/es/ligas/mundial/`
- **Ballon d'Or Winners Hubs:** `https://playmaker.best/awards/ballon-dor/` · `https://playmaker.best/es/premios/balon-de-oro/`
- **Guides Index:** `https://playmaker.best/guides/` · `https://playmaker.best/es/guias/`
- **Football Wordle Guide:** `https://playmaker.best/guides/football-wordle-games/` · `https://playmaker.best/es/guias/juegos-wordle-futbol/`
- **How to Play All 12 Modes Guide:** `https://playmaker.best/guides/how-to-play/` · `https://playmaker.best/es/guias/como-jugar/`
- **Transfer Trivia Fact-Check Guide:** `https://playmaker.best/guides/transfer-trivia-fact-check/` · `https://playmaker.best/es/guias/verificacion-datos-fichajes/`
- **2-Player Football Trivia Guide:** `https://playmaker.best/guides/2-player-football-trivia/` · `https://playmaker.best/es/guias/trivia-futbol-2-jugadores/`
- **Curated Football Trivia Bank:** `https://playmaker.best/trivia/` · `https://playmaker.best/es/trivia/`
- **Spoiler-Safe Yesterday's Answers:** `https://playmaker.best/answers/` · `https://playmaker.best/es/respuestas/`
- **LLM Manifest:** `https://playmaker.best/llms.txt` (generated deterministically by `scripts/build_geo_surfaces.py`; `< 10 KB` concise manifest listing all 36 exact canonical EN/ES/PT-BR game URLs, locale prefix matrix, and hub pointers with zero brace globs)

---

## 6. Automated CI Verification Guardrails

| Test Suite | Enforced Invariants |
|---|---|
| `tests/test_geo_parity.py` | `games.json` registry completeness, `/llms.txt` 36-URL trilingual canonical coverage, zero-brace-glob & lives parity, dynamic live mode count parity across all sitemap pages, `VideoGame.publisher` (`#organization`) linkage, below-the-fold quick-facts `<table>` parity across all 24 EN/ES game pages, localized Spanish `Organization.description`, zero `Lin'em Up` bleed on Spanish pages, `answers` `CollectionPage.description` vs `ItemList.numberOfItems` alignment, homepage JSON-LD `@graph` & 1:1 FAQ parity, 134–167 word `<article>` bounds. |
| `tests/test_dataset_claims_parity.py` | Direct CSV-to-copy parity across `daily_scorers_games.csv`, `daily_destination_games.csv`, and `daily_linem_up_games.csv` (Top Scorers `2012/13–2025/26` scope, Transfer Destination fee wording, Serie A singular derby lineup wording, and `GEO-ANALYSIS.md` 12-mode currency). |
| `tests/test_content_hubs_and_guides.py` | Bilingual league hubs & guides schema (`CollectionPage`, `Article`, `Dataset`, `ItemList`, `BreadcrumbList`, `FAQPage`), `Teammates` / `Compañeros` card & `ItemList` coverage across all 16 league hubs (8 bilingual leagues), `diversity_3` Material Symbols subsetting, >=600-word hub articles, canonical/hreflang symmetry, 836-URL sitemap parity (`566` core + `270` dated archives). |
| `tests/test_seo_robots_sitemap.py` | `robots.txt` AI crawler rules, `sitemap.xml` completeness, JSON-LD `dateModified` ↔ `sitemap.xml` `<lastmod>` synchronization across all 26 hub, guide, trivia, and answer URLs, and non-indexable archive guardrails. |

---

## 7. Next-Phase Opportunities

1. **Off-Site Entity Authority:** Establish Wikidata item linking and organic community discussions around daily football trivia streaks.
2. **VideoObject Schema:** Optionally pair daily Shorts/Reels recaps with structured `VideoObject` metadata on editorial guides.
3. **Ongoing Dataset Parity:** Keep `scripts/build_geo_surfaces.py`, `scripts/build_content_hubs.py`, `scripts/build_trivia_and_answers.py`, and CI parity tests in lockstep whenever `games.json` or Transfermarkt datasets expand.
