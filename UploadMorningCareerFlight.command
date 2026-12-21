#!/bin/bash
# ==============================================================================
# UploadMorningCareerFlight.command
# Double-clickable macOS launcher: Renders & uploads 3D Career Flight Map Short
# Scheduled daily for 10:00 AM local (07:00 UTC) with n-2 transfer destination
# ==============================================================================

DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR" || exit 1

export PATH="/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin:$PATH"
if [ -f "$HOME/.zshrc" ]; then
    # shellcheck source=/dev/null
    source "$HOME/.zshrc" > /dev/null 2>&1
fi

echo "=========================================================="
echo "   ✈️🌍  PLAYMAKER — MORNING CAREER FLIGHT MAP SHORT"
echo "=========================================================="
echo "1. Checks YouTube Channel & Instagram Business Account"
echo "2. Resolves n-2 Transfer Destination in chronological sequence"
echo "3. Renders 3D Globe Flight Animation (great-circle arcs, badges, SFX)"
echo "4. Uploads LIVE to YouTube Shorts & Instagram Reels with rich SEO"
echo "=========================================================="
echo ""

# 1. Verify YouTube authentication
echo "🔍 Checking YouTube authentication..."
python3 scripts/youtube_uploader.py --channel
YT_STATUS=$?

if [ $YT_STATUS -ne 0 ]; then
    echo "⚠️ Setup required: Browser will open once for YouTube authentication."
fi

echo ""

# 2. Verify Instagram authentication
echo "🔍 Checking Instagram authentication..."
python3 scripts/instagram_uploader.py --check
IG_STATUS=$?

if [ $IG_STATUS -ne 0 ]; then
    echo "⚠️ Instagram check failed. Please check private/instagram_config.json."
fi

echo ""
read -r -p "Press [Enter] to render & upload Career Flight Short LIVE now (or Ctrl+C to cancel)..."
echo ""

python3 scripts/upload_daily_shorts.py --mode career_flight

echo ""
echo "Finished! Press any key to close this window..."
read -n 1 -s -r
