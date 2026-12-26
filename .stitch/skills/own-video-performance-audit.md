---
id: own-video-performance-audit
description: Audit Playmaker's own YouTube Shorts and Instagram Reels performance, visually inspect top vs. underperforming videos via Gemini, read viewer comments, and open targeted improvement PRs.
---

# Own Video Performance Audit (Playmaker Shorts & Reels)

Use this skill whenever a Stitch Loop is auditing **Playmaker's own YouTube Shorts and Instagram Reels** to diagnose why some formats/puzzles outperform others and ship data-backed improvements.

## Connected MCP Servers

- **`youtube-video-intel`**: `list_my_youtube_videos`, `get_youtube_video_details`, `get_youtube_transcript`, `watch_youtube_video`
- **`instagram-video-intel`**: `list_my_instagram_reels`, `get_instagram_media_comments`, `watch_instagram_reel`

## Audit Workflow

### 1. Pull Playmaker's Recent & Top Videos
- Call `list_my_youtube_videos` twice:
  1. `order: "date"`, `limit: 20`, `shorts_only: true` (recent cadence and trend).
  2. `order: "viewCount"`, `limit: 10`, `shorts_only: true` (all-time / recent breakout winners).
- Call `list_my_instagram_reels` with `limit: 20`, `reels_only: true`, `include_insights: true` to inspect `views`/`plays`, `reach`, `saved`, `shares`, and `ig_reels_avg_watch_time`.
- Cross-reference with the `football-social-media-performance` and `football-gsc-ga4-performance` Stitch context streams when available.

### 2. Segment Winners vs. Underperformers
- Identify:
  - **Top 3 winners** (highest views, saves/shares, or engagement rate).
  - **Bottom 3 underperformers** (lowest views or avg watch time despite similar posting times).
  - **Mode/Language breakdown**: Compare `Career Flight` (`transfer_destination`), `Played With`, `Teammates`, `Line'm Up`, `This & That`, and EN vs. ES performance.

### 3. Visually Compare a Winner vs. an Underperformer
- Call `watch_youtube_video` on 1–2 top-performing Playmaker Shorts and 1–2 underperforming Shorts (and `watch_instagram_reel` with `own_media_id` for Instagram Reels).
- Inspect for concrete regressions or friction:
  - Slow or cluttered first 2 seconds (hook not readable before scroll).
  - Text clipped or hidden behind YouTube Shorts / Instagram Reels UI chrome (bottom 20%, right edge).
  - Clue pacing too fast (unreadable) or too slow (viewers swipe away before clue 2).
  - Missing or weak audio/visual cue on answer reveal.
  - Non-clickable URLs in Instagram captions (remember `scripts/social_config.py` enforces clean `playmaker.best` display domain on IG/TikTok and UTM links on YouTube).

### 4. Mine Viewer Comments for Product & Content Signals
- Call `get_youtube_video_details` (`include_comments: true`) and `get_instagram_media_comments` on high-comment videos.
- Look for:
  - Repeated confusion about rules or player clues -> fix visual clarity or `GAME_RULESET.md` / renderer overlays.
  - Popular player/league requests -> inform `scripts/contextual_puzzle_scheduler.py` or daily puzzle variety.
  - Comment-reply conversion opportunities -> refine `scripts/social_config.py` and `scripts/auto_reply_comments.py`.

### 5. Turn Findings into Focused PRs
- Follow the `video-insight-to-pr` skill to map every finding to exact repo files, keep changes small and reversible, and run all required checks before opening a PR.
