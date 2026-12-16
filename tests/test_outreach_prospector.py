import json
import os
import pathlib
import sys
import unittest
from unittest import mock

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "scripts"))

import outreach_prospector  # noqa: E402


class FakeHTTPResponse:
    def __init__(self, body_dict):
        self._raw = json.dumps(body_dict).encode("utf-8")

    def read(self):
        return self._raw

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False


class TestOutreachProspector(unittest.TestCase):
    def test_no_hardcoded_webapp_url_in_source(self):
        src = (REPO_ROOT / "scripts" / "outreach_prospector.py").read_text(encoding="utf-8")
        self.assertNotIn("DEPLOYED_WEBAPP_URL", src)
        self.assertNotIn("script.google.com/macros/s/", src)

    def test_push_fails_closed_when_env_vars_missing(self):
        with mock.patch.dict(os.environ, {}, clear=True):
            with mock.patch("urllib.request.urlopen") as mock_urlopen:
                ok = outreach_prospector.push_to_google_sheet("fotmob.com", is_spanish=False)
                self.assertFalse(ok)
                mock_urlopen.assert_not_called()

    def test_push_fails_closed_when_token_missing(self):
        with mock.patch.dict(
            os.environ,
            {"OUTREACH_WEBAPP_URL": "https://script.google.com/macros/s/test/exec"},
            clear=True,
        ):
            with mock.patch("urllib.request.urlopen") as mock_urlopen:
                ok = outreach_prospector.push_to_google_sheet("fotmob.com", is_spanish=False)
                self.assertFalse(ok)
                mock_urlopen.assert_not_called()

    def test_push_sends_token_and_payload_from_env(self):
        captured = {}

        def fake_urlopen(req, timeout=15):
            captured["url"] = req.full_url
            captured["headers"] = dict(req.header_items())
            captured["body"] = json.loads(req.data.decode("utf-8"))
            captured["timeout"] = timeout
            return FakeHTTPResponse({"status": "ok"})

        with mock.patch.dict(
            os.environ,
            {
                "OUTREACH_WEBAPP_URL": "https://script.google.com/macros/s/env-deploy/exec",
                "OUTREACH_API_TOKEN": "super-secret-env-token",
            },
            clear=True,
        ):
            with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen):
                ok = outreach_prospector.push_to_google_sheet("fotmob.com", is_spanish=False)

        self.assertTrue(ok)
        self.assertEqual(captured["url"], "https://script.google.com/macros/s/env-deploy/exec")
        self.assertEqual(
            captured["body"],
            {
                "action": "prospect_domain",
                "domain": "fotmob.com",
                "isSpanish": False,
                "token": "super-secret-env-token",
            },
        )


if __name__ == "__main__":
    unittest.main()
