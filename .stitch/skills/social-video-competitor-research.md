---
id: social-video-competitor-research
description: Discover, watch, and tear down high-performing competitor YouTube Shorts and Instagram Reels in football trivia/quizzes using the YouTube and Instagram MCP servers, then convert winning patterns into Playmaker PRs.
---

# Social Video Competitor Research (YouTube Shorts & Instagram Reels)

Use this skill whenever a Stitch Loop is optimizing **video views, watch-time retention, social-to-site CTR, or viral content formats** for Playmaker (`https://playmaker.best`).

## Connected MCP Servers

- **`youtube-video-intel`**: `search_youtube_videos`, `get_youtube_channel_videos`, `get_youtube_video_details`, `get_youtube_transcript`, `watch_youtube_video`
- **`instagram-video-intel`**: `inspect_competitor_instagram`, `list_tracked_instagram_competitors`, `watch_instagram_reel`

## Research Workflow

### 1. Discover Breakout Competitor Videos
- **YouTube**: Call `search_youtube_videos` across high-intent football quiz niches (`"guess the footballer shorts"`, `"football career path quiz"`, `"football trivia shorts"`, `"adivina el futbolista"` for ES) with `video_duration: "short"`, `order: "viewCount"`, and a recent `published_after` window (last 30–60 days).
- Also call `get_youtube_channel_videos` on specific high-performing football trivia channels discovered in search results (`order: "viewCount"`, `shorts_only: true`) to separate repeatable formats from one-off flukes.
- **Instagram**: Call `list_tracked_instagram_competitors` (or `inspect_competitor_instagram` for specific public Business/Creator football quiz handles) to rank Reels by `engagement_per_1k_followers` and comment velocity.

### 2. Inspect Comments & Spoken Hooks
- For the top 3–5 competitor outliers, call `get_youtube_video_details` (`include_comments: true`) and `get_youtube_transcript` to see:
  - What viewers are guessing, debating, or complaining about in comments.
  - Whether intentional "easy-to-spot" or "controversial" clues drive comment volume.
  - Exact spoken hook phrasing in the first 3 seconds.

### 3. Visually Watch the Winning Videos
- Do **not** rely on titles/captions alone. Call `watch_youtube_video` (for YouTube Shorts) and `watch_instagram_reel` (passing the fresh `media_url` from `inspect_competitor_instagram` when available) on the top 2–3 videos.
- Ask specifically about:
  - **0:00–0:03 Hook**: First frame composition, bold headline text, motion, and hook question.
  - **Clue Reveal Pacing**: Seconds per clue, countdown timer placement, progress bar, and answer reveal timing (or cliffhanger / "comment your guess").
  - **Visual Hierarchy**: Font weight, color contrast, safe zones (avoiding bottom caption / right action bar overlays), player silhouettes/badges/flags.
  - **Audio & SFX**: Buzzer/ding cues, tension music, voiceover vs. pure visual text.
  - **CTA**: How they convert viewers to comments, follows, or playing the daily game.

### 4. Benchmark Against Playmaker & Propose Concrete PRs
- Compare the winning competitor patterns against our current renderers and copy (`video-insight-to-pr` skill).
- Ground every Stitch Loop **Insight** and **Solution** in concrete evidence:
  - Cite competitor video URLs, view/engagement counts, and timestamped observations from `watch_youtube_video` / `watch_instagram_reel`.
  - Propose **one focused, measurable change per PR** (e.g., tightening the 0–2s hook card in `video_engine/src/`, adding a countdown bar in `render_career_flight_short.py`, improving bilingual hooks in `scripts/video_copy_i18n.py`, or tuning comment-bait prompts in `scripts/social_config.py`).
  - Never copy a competitor's branding, watermarks, or copyrighted footage; adapt the *structural/UX pattern* into Playmaker's Pitch Neon (`#39FF14`) / Pitch Black (`#0E0E0E`) design system (`MARKETING.md`).
