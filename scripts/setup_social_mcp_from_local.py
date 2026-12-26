#!/usr/bin/env python3
"""One-command setup for Playmaker's YouTube & Instagram Stitch Loop MCPs.

Reads your existing local credentials from ``private/youtube_token.json``,
``private/instagram_config.json``, and optional ``.env`` (no manual copying of
API keys required), updates the Cloud Run ``playmaker-social-mcp`` service,
and registers both remote MCP servers + all 3 skills in Stitch Loop.
"""

from __future__ import annotations

import argparse
import json
import os
import secrets
import subprocess
import sys
import tempfile
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PRIVATE_DIR = ROOT / "private"
YOUTUBE_TOKEN_PATH = PRIVATE_DIR / "youtube_token.json"
INSTAGRAM_CONFIG_PATH = PRIVATE_DIR / "instagram_config.json"
MCP_AUTH_CACHE_PATH = PRIVATE_DIR / "social_mcp_auth.json"
ENV_FILE_PATH = ROOT / ".env"

DEFAULT_GCP_PROJECT = "famous-continuum-5c43l"
DEFAULT_GCP_REGION = "europe-west3"
DEFAULT_SERVICE_NAME = "playmaker-social-mcp"
DEFAULT_SERVICE_URL = "https://playmaker-social-mcp-676781615755.europe-west3.run.app"


def load_dotenv_value(key: str, env_path: Path = ENV_FILE_PATH) -> str:
    """Read a key from the process environment or local .env file."""
    val = os.getenv(key, "").strip()
    if val:
        return val
    if not env_path.exists():
        return ""
    for line in env_path.read_text(encoding="utf-8", errors="ignore").splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or "=" not in stripped:
            continue
        k, v = stripped.split("=", 1)
        if k.strip() == key:
            return v.strip().strip('"').strip("'")
    return ""


def load_or_create_mcp_auth_token(cache_path: Path = MCP_AUTH_CACHE_PATH) -> str:
    """Load an existing local MCP_AUTH_TOKEN or generate and persist a new random one."""
    env_tok = os.getenv("MCP_AUTH_TOKEN", "").strip()
    if env_tok:
        return env_tok
    if cache_path.exists():
        try:
            data = json.loads(cache_path.read_text(encoding="utf-8"))
            tok = str(data.get("mcp_auth_token") or "").strip()
            if tok:
                return tok
        except Exception:
            pass
    tok = secrets.token_urlsafe(32)
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    cache_path.write_text(json.dumps({"mcp_auth_token": tok}, indent=2) + "\n", encoding="utf-8")
    os.chmod(cache_path, 0o600)
    return tok


def resolve_ig_user_id_from_page(access_token: str, page_id: str) -> str:
    """Resolve instagram_business_account.id from a Facebook page_id via Meta Graph API."""
    query = urllib.parse.urlencode({"fields": "instagram_business_account{id}"})
    url = f"https://graph.facebook.com/v21.0/{urllib.parse.quote(str(page_id), safe='')}?{query}"
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {access_token}"})
    with urllib.request.urlopen(req, timeout=15) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    return str((data.get("instagram_business_account") or {}).get("id") or "").strip()


def collect_cloud_run_env_vars(*, skip_ig_lookup: bool = False) -> dict[str, str]:
    """Collect YouTube, Instagram, and optional Gemini credentials from local private/ files."""
    env_vars: dict[str, str] = {"MCP_AUTH_TOKEN": load_or_create_mcp_auth_token()}

    if YOUTUBE_TOKEN_PATH.exists():
        yt_raw = YOUTUBE_TOKEN_PATH.read_text(encoding="utf-8").strip()
        # Validate JSON and minify so it fits cleanly in an env var
        env_vars["YOUTUBE_TOKEN_JSON"] = json.dumps(json.loads(yt_raw), separators=(",", ":"))
        print("✅ Found private/youtube_token.json (YouTube OAuth auto-refresh enabled)")
    else:
        yt_key = load_dotenv_value("YOUTUBE_API_KEY")
        if yt_key:
            env_vars["YOUTUBE_API_KEY"] = yt_key
            print("✅ Found YOUTUBE_API_KEY in environment/.env")
        else:
            print(
                "⚠️  private/youtube_token.json not found — YouTube tools will wait for credentials"
            )

    yt_channel = load_dotenv_value("YOUTUBE_CHANNEL_ID")
    if yt_channel:
        env_vars["YOUTUBE_CHANNEL_ID"] = yt_channel

    if INSTAGRAM_CONFIG_PATH.exists():
        ig_cfg = json.loads(INSTAGRAM_CONFIG_PATH.read_text(encoding="utf-8"))
        access_token = str(ig_cfg.get("access_token") or "").strip()
        ig_user_id = str(ig_cfg.get("ig_user_id") or "").strip()
        page_id = str(ig_cfg.get("page_id") or "").strip()
        if access_token and not ig_user_id and page_id and not skip_ig_lookup:
            try:
                ig_user_id = resolve_ig_user_id_from_page(access_token, page_id)
            except Exception as exc:
                print(f"⚠️  Could not auto-resolve ig_user_id from page_id: {exc}")
        if access_token:
            env_vars["INSTAGRAM_ACCESS_TOKEN"] = access_token
        if ig_user_id:
            env_vars["INSTAGRAM_USER_ID"] = ig_user_id
        print(
            "✅ Found private/instagram_config.json "
            f"(ig_user_id={'set' if ig_user_id else 'missing'})"
        )
    else:
        print(
            "⚠️  private/instagram_config.json not found — Instagram tools will wait for credentials"
        )

    gemini_key = load_dotenv_value("GEMINI_API_KEY")
    if gemini_key:
        env_vars["GEMINI_API_KEY"] = gemini_key
        print("✅ Found GEMINI_API_KEY (multimodal video watching enabled)")
    else:
        print(
            "ℹ️  No GEMINI_API_KEY found (optional — metadata/transcript/insights tools still work)"
        )

    competitors = load_dotenv_value("INSTAGRAM_COMPETITOR_HANDLES")
    if competitors:
        env_vars["INSTAGRAM_COMPETITOR_HANDLES"] = competitors

    return env_vars


def write_env_yaml(env_vars: dict[str, str], path: Path) -> None:
    """Write a safe YAML mapping suitable for `gcloud run services update --env-vars-file`."""
    lines = [f"{k}: {json.dumps(v)}" for k, v in env_vars.items()]
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    os.chmod(path, 0o600)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Configure playmaker-social-mcp on Cloud Run from local private/ files and sync Stitch Loop."
    )
    parser.add_argument("--project", default=DEFAULT_GCP_PROJECT, help="GCP project ID.")
    parser.add_argument("--region", default=DEFAULT_GCP_REGION, help="Cloud Run region.")
    parser.add_argument("--service", default=DEFAULT_SERVICE_NAME, help="Cloud Run service name.")
    parser.add_argument("--service-url", default=DEFAULT_SERVICE_URL, help="Cloud Run HTTPS URL.")
    parser.add_argument(
        "--skip-cloud-run", action="store_true", help="Skip gcloud Cloud Run update."
    )
    parser.add_argument("--skip-stitch", action="store_true", help="Skip Stitch Loop sync.")
    parser.add_argument("--dry-run", action="store_true", help="Preview actions without mutating.")
    args = parser.parse_args()

    env_vars = collect_cloud_run_env_vars(skip_ig_lookup=args.dry_run)
    auth_token = env_vars["MCP_AUTH_TOKEN"]

    if not args.skip_cloud_run:
        if args.dry_run:
            print(
                f"[dry-run] Would update Cloud Run {args.service} ({args.project}/{args.region}) "
                f"with keys: {', '.join(sorted(env_vars))}"
            )
        else:
            with tempfile.TemporaryDirectory() as tmpdir:
                env_yaml = Path(tmpdir) / "env.yaml"
                write_env_yaml(env_vars, env_yaml)
                cmd = [
                    "gcloud",
                    "run",
                    "services",
                    "update",
                    args.service,
                    f"--project={args.project}",
                    f"--region={args.region}",
                    f"--env-vars-file={env_yaml}",
                    "--quiet",
                ]
                print(f"🚀 Updating Cloud Run service {args.service} in {args.project}...")
                res = subprocess.run(cmd, cwd=str(ROOT))
                if res.returncode != 0:
                    print(
                        "❌ gcloud update failed. Make sure gcloud is signed in as "
                        "shahakzukerman@gmail.com (`gcloud auth login`).",
                        file=sys.stderr,
                    )
                    return res.returncode

    if not args.skip_stitch:
        sync_cmd = [
            sys.executable,
            str(ROOT / "scripts" / "sync_stitch_mcp_and_skills.py"),
            "--service-url",
            args.service_url,
            "--auth-token",
            auth_token,
        ]
        if args.dry_run:
            sync_cmd.append("--dry-run")
        print("🔗 Registering YouTube & Instagram MCPs and 3 skills in Stitch Loop...")
        res = subprocess.run(sync_cmd, cwd=str(ROOT))
        if res.returncode != 0:
            return res.returncode

    print(
        "\n🎉 Done! Your Stitch Loops can now use youtube-video-intel, instagram-video-intel, and all 3 video skills."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
