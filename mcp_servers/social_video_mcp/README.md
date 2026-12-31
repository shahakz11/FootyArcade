# Playmaker Social Video MCP Server (YouTube + Instagram + Gemini)

Remote Streamable HTTP MCP service built for **Stitch Loop** (`MCP_REMOTE`), exposing two dedicated MCP endpoints on a single Google Cloud Run service:

- **`/youtube/mcp`** (`youtube-video-intel`): Search competitor YouTube Shorts, inspect competitor channels, list Playmaker's own videos, fetch comments & transcripts, and **visually watch** any YouTube video via Gemini (`gemini-helium`).
- **`/instagram/mcp`** (`instagram-video-intel`): List Playmaker's own Reels with Meta Graph API insights (`views`/`plays`, `reach`, `saved`, `shares`, avg watch time), read Reel comments, inspect public competitor Business/Creator accounts via Meta Business Discovery, and **visually watch** Reels via Gemini (`gemini-helium`).
- **`/health`**: Unauthenticated liveness health check (`{"ok": true}`).

## Environment Variables

| Variable | Required For | Description |
| --- | --- | --- |
| `MCP_AUTH_TOKEN` | **Required** | Shared Bearer / `X-API-Key` token required on `/youtube/mcp` and `/instagram/mcp`. Server fails closed on startup and requests if unset unless `ALLOW_INSECURE_LOCAL_DEV=true` with `HOST=127.0.0.1` or `::1`. |
| `MCP_MAX_BODY_BYTES` | Optional | Maximum JSON-RPC POST body size in bytes (default `1048576` / 1 MiB, clamped between 1 KiB and 5 MiB). Oversized requests fail with HTTP `413`. |
| `HOST` | Optional | Bind host for the HTTP server (default `0.0.0.0`). |
| `ALLOW_INSECURE_LOCAL_DEV` | Local dev only | Set to `true` together with loopback `HOST=127.0.0.1` or `::1` to explicitly allow starting without `MCP_AUTH_TOKEN`. |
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
MCP_AUTH_TOKEN="local-dev-token" npm start
```

## Sync Connections & Skills to Stitch Loop

Once deployed to Cloud Run, register both remote MCP servers and upload the three Stitch Loop skills in `.stitch/skills/` to your Stitch workspace (`.stitch.json`):

```bash
python3 scripts/sync_stitch_mcp_and_skills.py \
  --service-url https://<your-cloud-run-url> \
  --auth-token "$MCP_AUTH_TOKEN"
```
