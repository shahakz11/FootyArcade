---
id: video-insight-to-pr
description: Translate YouTube and Instagram video insights into safe, well-tested pull requests across Playmaker's Remotion video engine, Python Short renderers, bilingual social copy, and comment auto-reply scripts.
---

# Video Insight to Playmaker PR Playbook

Use this skill whenever implementing an insight from `social-video-competitor-research` or `own-video-performance-audit` as a GitHub PR in `shahakz11/FootyArcade`.

## Codebase Map for Video & Social Changes

| Area | Primary Files |
| --- | --- |
| Remotion video engine (TypeScript/React) | `video_engine/src/` |
| Career Flight Short renderer | `render_career_flight_short.py` |
| Played With Short renderer | `render_played_with_short.py` |
| Teammates Short renderer | `render_teammates_short.py` |
| Arcade / UI Short renderers | `render_arcade_short.py`, `record_real_ui_short.py`, `render_this_and_that_final_video.py`, `render_ugc_short.py`, `scripts/render_linemup_short.py` |
| Shared rendering helpers & tokens | `scripts/render_helpers.py`, `scripts/brand_tokens.py`, `scripts/audio_manager.py`, `scripts/broll_manager.py` |
| Bilingual EN/ES video hooks & captions | `scripts/video_copy_i18n.py` |
| Social CTA URLs, UTM tags & reply templates | `scripts/social_config.py`, `scripts/auto_reply_comments.py` |
| Daily upload orchestration | `scripts/upload_daily_shorts.py`, `scripts/youtube_uploader.py`, `scripts/instagram_uploader.py` |
| Daily Shorts/Reels CI workflow | `.github/workflows/daily_shorts_reels.yml` |

## Brand & Platform Guardrails

1. **Brand Tokens (`MARKETING.md`)**: Preserve Playmaker's palette (`#39FF14` Pitch Neon, `#0E0E0E` Pitch Black, `#131313` Deep Charcoal, `#E5E2E1` Text Crisp) and typography (`Anton` headlines, `Space Grotesk` HUD/UI, `Archivo Narrow` data).
2. **Platform CTA Rules (`scripts/social_config.py`)**:
   - **YouTube**: Clickable UTM-tagged URLs (`https://playmaker.best/...`) — never say "link in bio".
   - **Instagram / TikTok**: Clean non-clickable display domain (`playmaker.best` or `playmaker.best/es/`) — never put raw UTM query strings in IG captions/replies.
3. **Bilingual Parity**: Whenever you improve a hook, overlay title, CTA, or caption template in English, update the matching Spanish (`es`) copy in `scripts/video_copy_i18n.py` or `scripts/social_config.py`.
4. **Hosting & Repo Hygiene**: Never commit rendered `.mp4` files outside allowlisted `assets/broll/` or `assets/avatar_clips/`, and never commit secrets or `private/` files.

## Required Verification Before Opening a PR

Run the matching checks for any files you touch:
- Python lint & format: `ruff check .` and `ruff format --check .`
- Python tests: `python3 scripts/run_unittest.py --fail-on-skip tests/test_social_uploader_utils.py` (plus any relevant renderer/copy test files)
- Remotion / TypeScript (if touching `video_engine/`): `npm --prefix video_engine run typecheck` and `npm --prefix video_engine run build`
- Full check suite: `npm run check:all`

## PR Description Checklist

Include in every PR body:
- **Evidence**: Links to the analyzed Playmaker and/or competitor YouTube Shorts & Instagram Reels + key metrics and timestamped visual findings.
- **Hypothesis**: Which metric this change targets (e.g., 3-second hold rate, avg watch time, comment rate, or YouTube description CTR).
- **Change Summary**: Exact files updated and how to preview/verify.
- **Reflect Criteria**: What metric change Stitch Loop should check after 7–14 days of live uploads.
