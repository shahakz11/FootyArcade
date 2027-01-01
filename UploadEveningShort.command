#!/bin/bash
# ==============================================================================
# UploadEveningShort.command
# Double-clickable macOS launcher: Renders & immediately uploads Transfer Destination
# ==============================================================================

DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR" || exit 1

exec "$DIR/scripts/upload_launcher_common.sh" \
    --title "   ⚽  PLAYMAKER — EVENING SHORT UPLOAD (TRANSFER DESTINATION)" \
    --banner-line "1. Checks YouTube Channel & Instagram Account" \
    --banner-line "2. Renders 9:16 vertical video with commentary & SFX" \
    --banner-line "3. Uploads LIVE IMMEDIATELY to YouTube Shorts & Instagram Reels" \
    --prompt "Press [Enter] to render & upload Transfer Destination LIVE now (or Ctrl+C to cancel)..." \
    -- --evening
