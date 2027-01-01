#!/bin/bash
# ==============================================================================
# UploadTodayShorts.command
# Double-clickable macOS launcher: Renders & schedules today's Shorts & Reels
# ==============================================================================

DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR" || exit 1

exec "$DIR/scripts/upload_launcher_common.sh" \
    --title "    ⚽  PLAYMAKER — DAILY SHORTS & REELS LIVE PIPELINE" \
    --banner-line "1. Checks YouTube Channel & Instagram Business Account" \
    --banner-line "2. Renders 9:16 vertical videos with high-energy audio" \
    --banner-line "3. Uploads LIVE IMMEDIATELY (no queue delays / no sample pool starvation)" \
    --banner-line "   • Midday: Top Transfers" \
    --banner-line "   • Evening: Transfer Destination" \
    --sync-secrets \
    --prompt "Press [Enter] to start batch render & upload (or Ctrl+C to cancel)..."
