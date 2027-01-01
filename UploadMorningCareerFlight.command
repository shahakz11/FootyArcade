#!/bin/bash
# ==============================================================================
# UploadMorningCareerFlight.command
# Double-clickable macOS launcher: Renders & uploads 3D Career Flight Map Short
# Scheduled daily for 10:00 AM local (07:00 UTC) with n-2 transfer destination
# ==============================================================================

DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR" || exit 1

exec "$DIR/scripts/upload_launcher_common.sh" \
    --title "   ✈️🌍  PLAYMAKER — MORNING CAREER FLIGHT MAP SHORT" \
    --banner-line "1. Checks YouTube Channel & Instagram Business Account" \
    --banner-line "2. Resolves n-2 Transfer Destination in chronological sequence" \
    --banner-line "3. Renders 3D Globe Flight Animation (great-circle arcs, badges, SFX)" \
    --banner-line "4. Uploads LIVE to YouTube Shorts & Instagram Reels with rich SEO" \
    --prompt "Press [Enter] to render & upload Career Flight Short LIVE now (or Ctrl+C to cancel)..." \
    -- --mode career_flight
