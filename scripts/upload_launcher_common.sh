#!/bin/bash
# ==============================================================================
# scripts/upload_launcher_common.sh
# Shared macOS upload launcher bootstrap, auth checks, prompt, and runner.
# Compatible with macOS /bin/bash 3.2+.
# ==============================================================================

TITLE=""
PROMPT_TEXT=""
SYNC_SECRETS=0
BANNER_LINES=()
UPLOADER_ARGS=()

while [ "$#" -gt 0 ]; do
    case "$1" in
        --title)
            if [ "$#" -lt 2 ]; then
                echo "Error: --title requires a value." >&2
                exit 2
            fi
            TITLE="$2"
            shift 2
            ;;
        --banner-line)
            if [ "$#" -lt 2 ]; then
                echo "Error: --banner-line requires a value." >&2
                exit 2
            fi
            BANNER_LINES+=("$2")
            shift 2
            ;;
        --prompt)
            if [ "$#" -lt 2 ]; then
                echo "Error: --prompt requires a value." >&2
                exit 2
            fi
            PROMPT_TEXT="$2"
            shift 2
            ;;
        --sync-secrets)
            SYNC_SECRETS=1
            shift
            ;;
        --)
            shift
            if [ "$#" -gt 0 ]; then
                UPLOADER_ARGS=("$@")
            fi
            break
            ;;
        *)
            echo "Error: Unknown argument: $1" >&2
            exit 2
            ;;
    esac
done

if [ -z "$TITLE" ] || [ -z "$PROMPT_TEXT" ]; then
    echo "Usage: $0 --title <text> [--banner-line <text>]... --prompt <text> [--sync-secrets] [-- <uploader-args>...]" >&2
    exit 2
fi

export PATH="/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin:$PATH"
if [ -f "$HOME/.zshrc" ]; then
    # shellcheck source=/dev/null
    source "$HOME/.zshrc" > /dev/null 2>&1
fi

echo "=========================================================="
echo "$TITLE"
echo "=========================================================="
if [ "${#BANNER_LINES[@]}" -gt 0 ]; then
    for line in "${BANNER_LINES[@]}"; do
        echo "$line"
    done
fi
echo "=========================================================="
echo ""

# 1. Verify YouTube authentication
echo "🔍 Checking YouTube authentication..."
if ! python3 scripts/youtube_uploader.py --channel; then
    echo "⚠️ Setup required: Browser will open once for YouTube authentication."
fi

echo ""

# 2. Verify Instagram authentication
echo "🔍 Checking Instagram authentication..."
if ! python3 scripts/instagram_uploader.py --check; then
    echo "⚠️ Instagram check failed. Please check private/instagram_config.json."
fi

if [ "$SYNC_SECRETS" -eq 1 ]; then
    # 3. Auto-sync valid tokens to GitHub Secrets
    python3 scripts/sync_secrets_to_github.py > /dev/null 2>&1
fi

echo ""
read -r -p "$PROMPT_TEXT"
echo ""

if [ "${#UPLOADER_ARGS[@]}" -gt 0 ]; then
    python3 scripts/upload_daily_shorts.py "${UPLOADER_ARGS[@]}"
else
    python3 scripts/upload_daily_shorts.py
fi

echo ""
echo "Finished! Press any key to close this window..."
read -n 1 -s -r
