# 📢 Playmaker — Brand Identity & Marketing Kit

This document provides the official **Editorial Emerald** brand design tokens, typography specifications, trilingual EN/ES/PT-BR marketing asset catalog, and press kit links for **Playmaker** (`https://playmaker.best`).

Single source of truth for dark-surface video/carousel tokens: [`brand_tokens.json`](brand_tokens.json) (mirrored by `scripts/brand_tokens.py`, `video_engine/src/theme.ts`, `marketing.html`, `es/marketing.html`, and `pt/marketing.html`).

---

## 🎨 Brand Design Tokens (Editorial Emerald)

| Token | Spanish Label | Hex | Role | Usage |
|---|---|---|---|---|
| **Editorial Emerald** | Esmeralda Editorial | `#059669` | Primary Brand Accent (Light Mode) | Primary CTAs, editorial highlights, web accents |
| **Dark Emerald** | Esmeralda Oscuro | `#10B981` | Primary Accent (Dark / Video Surfaces) | Dark-surface buttons, glows, score accents, winner states |
| **Editorial Paper** / **Text Crisp** | Papel Editorial | `#F8FAFC` | Light Canvas / Dark Primary Text | Light-mode page background; crisp headlines and primary text on dark video surfaces |
| **Deep Slate** | Pizarra Profunda | `#0F172A` | Dark Canvas / Light Primary Ink | Root dark-surface canvas (`video_engine`, Python shorts, carousels) & light-mode ink |
| **Slate Card** | Tarjeta Pizarra | `#1E293B` | Dark Surface Containers | Cards, HUD panels, modal backdrops on dark video & carousel surfaces |
| **Muted Slate** | Pizarra Suave | `#94A3B8` | Supporting Text | Subtitles, metadata, helper text, timestamps on dark surfaces |
| **CTA Ink** | Tinta CTA | `#020617` | Text on Dark Emerald CTAs | High-contrast ink on `#10B981` buttons and winner pills |

### Typography
- **Display Headlines**: `Barlow Condensed` (Bold `700`, ExtraBold `800`, Italic `700`/`800` — uppercase editorial sports display)
- **UI Labels, Body & Tabular Data**: `Plus Jakarta Sans` (Regular `400`, SemiBold `600`, Bold `700` with `tabular-nums` for scores and stats)
- **Offline Video / Remotion Bundled OFL Fonts**: Bundled in `assets/fonts/` and `video_engine/public/fonts/` (`BarlowCondensed-Bold.ttf`, `BarlowCondensed-ExtraBold.ttf`, `BarlowCondensed-BoldItalic.ttf`, `BarlowCondensed-ExtraBoldItalic.ttf`, `PlusJakartaSans-Regular.ttf`, `PlusJakartaSans-SemiBold.ttf`, `PlusJakartaSans-Bold.ttf`).

---

## 🖼️ Asset Catalog & Specifications

### 1. Gameplay Screenshots (1280 × 720 px)
Live browser captures ready for articles, partner reviews, and video thumbnails:
- **English (`marketing.html`)**:
  - `assets/marketing/gameplay_lobby.png` — Daily Lobby & 2P Filter (`1280 x 720 px`)
  - `assets/marketing/gameplay_linem_up.png` — Lin'em Up Tactical XI (`1280 x 720 px`)
  - `assets/marketing/gameplay_top_transfers.png` — Top Transfers & Pass & Play (`1280 x 720 px`)
- **Spanish (`es/marketing.html`)**:
  - `assets/marketing/gameplay_lobby_es.png` — Lobby Diario y Filtro 2P (`1280 x 720 px`)
  - `assets/marketing/gameplay_linem_up_es.png` — Once Inicial Táctico (`1280 x 720 px`)
  - `assets/marketing/gameplay_top_transfers_es.png` — Top Fichajes y Pasar y Jugar (`1280 x 720 px`)

### 2. Downloadable Canvas 2D PNG Scorecards (1080 × 1080 px)
Spoiler-free social result cards exported directly from Playmaker's Canvas 2D renderer:
- **English (`marketing.html`)**:
  - `assets/marketing/scorecard_h2h_en.png` — H2H Pass & Play Scorecard (`1080 x 1080 px`)
  - `assets/marketing/scorecard_open_challenge_en.png` — Open Challenge Scorecard (`1080 x 1080 px`)
- **Spanish (`es/marketing.html`)**:
  - `assets/marketing/scorecard_h2h_es.png` — Tarjeta H2H Pasar y Jugar (`1080 x 1080 px`)
  - `assets/marketing/scorecard_open_challenge_es.png` — Tarjeta Reto Abierto (`1080 x 1080 px`)

### 3. Social Sharing, OpenGraph & WhatsApp Preview Cards
- **Default OpenGraph Cards (`1200 x 630 px`)**:
  - **English**: `assets/og/default-en.png`
  - **Spanish**: `assets/og/default-es.png`
  - **Brazilian Portuguese**: `assets/og/default-pt.png` (generated dynamically via `scripts/build_og_images.py` with active 12-mode count)
- **Fallback Social Banner**: `assets/social_share.png` (`1200 x 630 px`, `< 300 KB` limit enforced for instant WhatsApp card rendering)
- **Usage**: Used in `og:image` and `twitter:image` across game templates, lobby pages, and press kits.

### 4. High-Resolution Banner Ad (16:9)
- **English**: `assets/marketing/banner_ad_16_9.png` (`1376 x 768 px`)
- **Spanish**: `assets/marketing/banner_ad_16_9_es.png` (`1376 x 768 px`)
- **Usage**: Display advertising, web promo banners, landscape campaign headers, WhatsApp cards.

### 5. Square Social Card (1:1)
- **English**: `assets/marketing/social_card_1_1.png`, `assets/social_share_square.png` (`1024 x 1024 px`)
- **Spanish**: `assets/marketing/social_card_1_1_es.png` (`1024 x 1024 px`)
- **Usage**: Instagram posts, X/Twitter feed cards, Discord rich embeds, avatars.

### 6. Email Header Banner (16:9)
- **File**: `assets/marketing/email_header_banner.png`
- **Dimensions**: `1376 x 768 px`
- **Usage**: Newsletter banners, transactional email headers, marketing emails.

### 7. Brand Logos & Icons
- **Refined Logo**: `assets/logo.png`, `assets/playmaker_logo.png` (`1024 x 1024 px`)
- **Favicon (Master)**: `assets/favicon.png` (`512 x 512 px`)
- **PWA Icons**: `assets/favicon-192.png` (`192 x 192 px`), `assets/favicon-32.png` (`32 x 32 px`)
- **Favicon Multi-Resolution**: `favicon.ico` (`16x16`, `32x32`, `48x48`)
- **Apple Touch Icon**: `assets/apple-touch-icon.png` (`180 x 180 px`)

---

## 🛠️ Automated Asset Sync Script

To re-sync or regenerate optimized assets from the Stitch Google Cloud CDN at any time:
```bash
python3 scripts/sync_stitch_marketing_assets.py
```

To recompile all daily game HTML files with updated metadata:
```bash
python3 fetch_daily.py
```

---

## 🌐 Trilingual Press & Marketing Showcase Pages

- **English Press Kit**: `marketing.html` (`https://playmaker.best/marketing.html`)
- **Spanish Press Kit**: `es/marketing.html` (`https://playmaker.best/es/marketing.html`)
- **Brazilian Portuguese Press Kit**: `pt/marketing.html` (`https://playmaker.best/pt/marketing.html`)

All three pages provide a complete visual showcase of the Editorial Emerald brand identity, all 12 daily football trivia modes, reciprocal `hreflang` links (`en`, `es`, `pt-BR`, `x-default`), and direct one-click downloads for localized EN, ES, and PT-BR marketing assets.
