# Playmaker Social Video MCP Server (YouTube + Instagram + Gemini)

Remote Streamable HTTP MCP service built for **Stitch Loop** (`MCP_REMOTE`), exposing two dedicated MCP endpoints on a single Google Cloud Run service:

- **`/youtube/mcp`** (`youtube-video-intel`): Search competitor YouTube Shorts, inspect competitor channels, list Playmaker's own videos, fetch comments & transcripts, and **visually watch** any YouTube video via Gemini (`gemini-helium`).
- **`/instagram/mcp`** (`instagram-video-intel`): List Playmaker's own Reels with Meta Graph API insights (`views`/`plays`, `reach`, `saved`, `shares`, avg watch time), read Reel comments, inspect public competitor Business/Creator accounts via Meta Business Discovery, and **visually watch** Reels via Gemini (`gemini-helium`).
- **`/health`**: Unauthenticated health & configuration status check (never exposes secrets).

## Environment Variables

| Variable | Required For | Description |
| --- | --- | --- |
| `MCP_AUTH_TOKEN` | Security (recommended) | Shared Bearer / `X-API-Key` token required on `/youtube/mcp` and `/instagram/mcp`. |
| `GEMINI_API_KEY` | Multimodal video watching | Google AI Studio / Gemini API key for `watch_youtube_video` and `watch_instagram_reel` (`gemini-helium`). |
| `YOUTUBE_API_KEY` | YouTube MCP | YouTube Data API v3 key (search, channels, video stats, comments). |
| `YOUTUBE_CHANNEL_ID` | `list_my_youtube_videos` | Playmaker's YouTube channel ID (`UC...`) or `@handle`. |
| `INSTAGRAM_ACCESS_TOKEN` | Instagram MCP | Meta Graph API long-lived token for Playmaker's Instagram Business/Creator account. |
| `INSTAGRAM_USER_ID` | Instagram MCP | Playmaker's Instagram Business Account ID (`1784...`). |
| `INSTAGRAM_COMPETITOR_HANDLES` | Optional | Comma-separated default competitor Instagram Business/Creator handles (e.g. `433,brfootball,espnfc`). |

## Local Development & Testing

```bash
cd mcp_servers/social_video_mcp
npm install
node --test test_mcp_server.mjs
npm start
```

## Sync Connections & Skills to Stitch Loop

Once deployed to Cloud Run, register both remote MCP servers and upload the three Stitch Loop skills in `.stitch/skills/` to your Stitch workspace (`.stitch.json`):

```bash
python3 scripts/sync_stitch_mcp_and_skills.py \
  --service-url https://<your-cloud-run-url> \
  --auth-token "$MCP_AUTH_TOKEN"
```
