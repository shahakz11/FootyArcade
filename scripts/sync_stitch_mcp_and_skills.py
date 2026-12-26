#!/usr/bin/env python3
"""Sync Playmaker's YouTube & Instagram remote MCP servers and skills to Stitch Loop.

Reads workspace ID from ``.stitch.json`` (or ``--workspace``), registers the
``youtube-video-intel`` and ``instagram-video-intel`` remote MCP connections via
``stitch create connection``, and upserts all Markdown skills in
``.stitch/skills/*.md`` via ``stitch create skill``.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STITCH_JSON_PATH = ROOT / ".stitch.json"
SKILLS_DIR = ROOT / ".stitch" / "skills"

FRONTMATTER_RE = re.compile(r"\A---\s*\n(.*?)\n---\s*\n(.*)\Z", re.DOTALL)


def load_workspace_id(explicit: str | None = None) -> str:
    """Resolve Stitch workspace ID from CLI arg, env var, or .stitch.json."""
    if explicit and explicit.strip():
        return explicit.strip()
    env_ws = os.getenv("STITCH_WORKSPACE", "").strip()
    if env_ws:
        return env_ws
    if STITCH_JSON_PATH.exists():
        data = json.loads(STITCH_JSON_PATH.read_text(encoding="utf-8"))
        ws = str(data.get("workspace") or "").strip()
        if ws:
            return ws
    raise ValueError(
        "Could not determine Stitch workspace ID. Pass --workspace, set STITCH_WORKSPACE, "
        "or configure .stitch.json."
    )


def parse_skill_markdown(path: Path) -> dict[str, str]:
    """Parse YAML frontmatter (id, description) and body content from a skill Markdown file."""
    raw = path.read_text(encoding="utf-8").strip()
    match = FRONTMATTER_RE.match(raw)
    if not match:
        raise ValueError(f"Skill file {path} is missing YAML frontmatter (--- ... ---).")

    frontmatter_block, body = match.group(1), match.group(2).strip()
    meta: dict[str, str] = {}
    for line in frontmatter_block.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or ":" not in stripped:
            continue
        key, value = stripped.split(":", 1)
        meta[key.strip()] = value.strip().strip('"').strip("'")

    skill_id = meta.get("id") or path.stem
    description = meta.get("description", "")
    if not body:
        raise ValueError(f"Skill file {path} has empty markdown content.")

    payload: dict[str, str] = {"id": skill_id, "content": body}
    if description:
        payload["description"] = description
    return payload


def build_mcp_connection_payloads(
    service_url: str,
    auth_token: str | None = None,
) -> list[dict]:
    """Build Stitch Loop `stitch create connection` payloads for YouTube & Instagram MCPs."""
    base = service_url.strip().rstrip("/")
    if not base.startswith(("https://", "http://")):
        raise ValueError(f"service_url must start with https:// or http:// (got {service_url!r})")

    token = (auth_token or "").strip()
    auth_fields: dict = {}
    if token:
        auth_fields = {
            "authType": "API_KEY",
            "authHeaders": [
                {
                    "key": "Authorization",
                    "value": f"Bearer {token}",
                    "purpose": "AUTH_HEADER_PURPOSE_CREDENTIAL",
                }
            ],
        }
    else:
        auth_fields = {"authType": "NONE"}

    return [
        {
            "providerId": "youtube-video-intel",
            "displayName": "Playmaker YouTube Video Intelligence MCP",
            "type": "MCP_REMOTE",
            "category": "MARKETING",
            "serverUri": f"{base}/youtube/mcp",
            **auth_fields,
        },
        {
            "providerId": "instagram-video-intel",
            "displayName": "Playmaker Instagram Reels Intelligence MCP",
            "type": "MCP_REMOTE",
            "category": "MARKETING",
            "serverUri": f"{base}/instagram/mcp",
            **auth_fields,
        },
    ]


def resolve_stitch_cmd(stitch_bin: str = "stitch") -> list[str]:
    """Resolve the stitch CLI command, falling back to npx -y @google/stitch."""
    if shutil.which(stitch_bin):
        return [stitch_bin]
    if stitch_bin == "stitch" and shutil.which("npx"):
        return ["npx", "-y", "@google/stitch"]
    return [stitch_bin]


def run_stitch_create(
    resource: str,
    payload: dict,
    *,
    workspace: str,
    dry_run: bool = False,
    stitch_bin: str = "stitch",
) -> tuple[int, str]:
    """Invoke `stitch create <resource> --json ...` and return (returncode, output)."""
    cmd = [
        *resolve_stitch_cmd(stitch_bin),
        "create",
        resource,
        "--workspace",
        workspace,
        "--json",
        json.dumps(payload),
    ]
    if dry_run:
        cmd.append("--dry-run")
    proc = subprocess.run(cmd, capture_output=True, text=True, cwd=str(ROOT))
    output = ((proc.stdout or "") + "\n" + (proc.stderr or "")).strip()
    return proc.returncode, output


def load_all_skills(skills_dir: Path = SKILLS_DIR) -> list[dict[str, str]]:
    """Load and parse all skill Markdown files in .stitch/skills/."""
    if not skills_dir.exists():
        return []
    return [parse_skill_markdown(p) for p in sorted(skills_dir.glob("*.md"))]


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Sync YouTube & Instagram MCP connections and Stitch Loop skills."
    )
    parser.add_argument(
        "--workspace",
        default=None,
        help="Stitch Loop workspace ID (defaults to STITCH_WORKSPACE or .stitch.json).",
    )
    parser.add_argument(
        "--service-url",
        default=os.getenv("PLAYMAKER_SOCIAL_MCP_URL", ""),
        help="Base HTTPS URL of the deployed playmaker-social-mcp Cloud Run service.",
    )
    parser.add_argument(
        "--auth-token",
        default=os.getenv("MCP_AUTH_TOKEN", ""),
        help="Bearer token configured as MCP_AUTH_TOKEN on the Cloud Run service.",
    )
    parser.add_argument(
        "--only-mcps",
        action="store_true",
        help="Only sync the YouTube and Instagram MCP connections.",
    )
    parser.add_argument(
        "--only-skills",
        action="store_true",
        help="Only sync the .stitch/skills/*.md workspace skills.",
    )
    parser.add_argument(
        "--stitch-bin",
        default=os.getenv("STITCH_BIN", "stitch"),
        help="Path to the stitch CLI executable (default: stitch).",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Validate payloads with --dry-run without mutating Stitch Loop.",
    )
    args = parser.parse_args()

    workspace = load_workspace_id(args.workspace)
    sync_mcps = not args.only_skills
    sync_skills = not args.only_mcps
    exit_code = 0

    if sync_mcps:
        if not args.service_url:
            print(
                "ERROR: --service-url (or PLAYMAKER_SOCIAL_MCP_URL) is required to sync MCPs. "
                "Pass --only-skills to sync skills without updating MCP connections.",
                file=sys.stderr,
            )
            return 2
        for conn in build_mcp_connection_payloads(args.service_url, args.auth_token):
            rc, out = run_stitch_create(
                "connection",
                conn,
                workspace=workspace,
                dry_run=args.dry_run,
                stitch_bin=args.stitch_bin,
            )
            status = "OK" if rc == 0 else f"FAILED (rc={rc})"
            print(f"[{status}] connection:{conn['providerId']} -> {conn['serverUri']}")
            if out:
                print(f"  {out}")
            if rc != 0:
                exit_code = rc

    if sync_skills:
        skills = load_all_skills()
        if not skills:
            print(f"WARNING: No skill files found in {SKILLS_DIR}")
        for skill in skills:
            rc, out = run_stitch_create(
                "skill",
                skill,
                workspace=workspace,
                dry_run=args.dry_run,
                stitch_bin=args.stitch_bin,
            )
            status = "OK" if rc == 0 else f"FAILED (rc={rc})"
            print(f"[{status}] skill:{skill['id']}")
            if out:
                print(f"  {out}")
            if rc != 0:
                exit_code = rc

    return exit_code


if __name__ == "__main__":
    sys.exit(main())
