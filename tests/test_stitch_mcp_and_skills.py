"""Tests for Stitch Loop skills and YouTube/Instagram MCP sync script."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(ROOT / "scripts"))

import sync_stitch_mcp_and_skills as sync_mod  # noqa: E402


class TestStitchMcpAndSkills(unittest.TestCase):
    def test_workspace_id_loads_from_stitch_json(self) -> None:
        ws = sync_mod.load_workspace_id()
        self.assertTrue(len(ws) > 10)

    def test_all_stitch_skills_parse_cleanly(self) -> None:
        skills = sync_mod.load_all_skills()
        ids = [s["id"] for s in skills]
        self.assertEqual(len(ids), len(set(ids)), "Duplicate Stitch skill IDs found")
        for expected in (
            "social-video-competitor-research",
            "own-video-performance-audit",
            "video-insight-to-pr",
        ):
            self.assertIn(expected, ids)
        for skill in skills:
            self.assertTrue(skill.get("description"), f"Skill {skill['id']} missing description")
            self.assertGreater(len(skill["content"]), 200)

    def test_build_mcp_connection_payloads_with_bearer_auth(self) -> None:
        conns = sync_mod.build_mcp_connection_payloads(
            "https://playmaker-social-mcp.run.app/",
            auth_token="secret-token-123",
        )
        self.assertEqual(len(conns), 2)
        by_id = {c["providerId"]: c for c in conns}
        self.assertIn("youtube-video-intel", by_id)
        self.assertIn("instagram-video-intel", by_id)

        yt = by_id["youtube-video-intel"]
        self.assertEqual(yt["type"], "MCP_REMOTE")
        self.assertEqual(yt["serverUri"], "https://playmaker-social-mcp.run.app/youtube/mcp")
        self.assertEqual(yt["authType"], "API_KEY")
        self.assertEqual(yt["authHeaders"][0]["key"], "Authorization")
        self.assertEqual(yt["authHeaders"][0]["value"], "Bearer secret-token-123")

        ig = by_id["instagram-video-intel"]
        self.assertEqual(ig["serverUri"], "https://playmaker-social-mcp.run.app/instagram/mcp")

    def test_build_mcp_connection_payloads_without_auth_token(self) -> None:
        conns = sync_mod.build_mcp_connection_payloads("https://example.run.app")
        self.assertTrue(all(c["authType"] == "NONE" for c in conns))
        self.assertTrue(all("authHeaders" not in c for c in conns))

    def test_build_mcp_connection_payloads_rejects_invalid_url(self) -> None:
        with self.assertRaises(ValueError):
            sync_mod.build_mcp_connection_payloads("not-a-url")


if __name__ == "__main__":
    unittest.main()
