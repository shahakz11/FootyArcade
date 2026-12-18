import unittest
from unittest.mock import patch
import json
from scripts.verify_anyone_but_llm import parse_json_response, verify_puzzle_table


class TestAnyoneButVerifier(unittest.TestCase):
    def test_parse_json_response_clean(self):
        txt = '{"qualifying_players": ["Ederson", "Ruben Dias"], "confidence": 0.95}'
        parsed = parse_json_response(txt)
        self.assertIsNotNone(parsed)
        self.assertEqual(len(parsed["qualifying_players"]), 2)

    def test_parse_json_response_markdown_fenced(self):
        txt = '```json\n{"qualifying_players": ["Ederson"], "confidence": 1.0}\n```'
        parsed = parse_json_response(txt)
        self.assertIsNotNone(parsed)
        self.assertEqual(parsed["qualifying_players"], ["Ederson"])

    def test_parse_json_response_noisy(self):
        txt = 'Here is the result:\n{"qualifying_players": ["Javi Garcia"]}\nHope that helps!'
        parsed = parse_json_response(txt)
        self.assertIsNotNone(parsed)
        self.assertEqual(parsed["qualifying_players"], ["Javi Garcia"])

    @patch("scripts.verify_anyone_but_llm.call_gemini")
    def test_verify_puzzle_table_detects_missing(self, mock_gemini):
        mock_gemini.return_value = {
            "qualifying_players": ["Ederson", "Ruben Dias", "Claudio Bravo"],
            "model_used": "gemini-2.5-flash",
        }
        existing = ["Ederson", "Ruben Dias"]
        status, missing, model = verify_puzzle_table(
            "Bernardo Silva", "Played for Manchester City", existing
        )
        self.assertEqual(status, "ok")
        self.assertIn("Claudio Bravo", missing)
        self.assertNotIn("Ederson", missing)
        self.assertNotIn("Bernardo Silva", missing)

    @patch("scripts.verify_anyone_but_llm.call_gemini")
    def test_verify_puzzle_table_excludes_excluded_star(self, mock_gemini):
        # Ensure that even if Gemini accidentally returns the excluded star, it is filtered out
        mock_gemini.return_value = {
            "qualifying_players": ["Bernardo Silva", "Ederson"],
            "model_used": "gemini-2.5-flash",
        }
        existing = ["Ederson"]
        status, missing, model = verify_puzzle_table(
            "Bernardo Silva", "Played for Benfica", existing
        )
        self.assertEqual(status, "ok")
        self.assertEqual(missing, [])

    @patch("scripts.verify_anyone_but_llm.call_gemini")
    def test_verify_puzzle_table_enforces_peak_value_cutoff(self, mock_gemini):
        # Test that candidate below threshold is filtered out by programmatic guard
        mock_gemini.return_value = {
            "qualifying_players": ["Axel Witsel", "Angel Di Maria"],
            "model_used": "gemini-2.5-flash",
        }
        existing = []
        mock_catalog = {
            "axel witsel": {"Name": "Axel Witsel", "MarketValue": 40_000_000},
            "angel di maria": {"Name": "Ángel Di María", "MarketValue": 80_000_000},
        }
        status, missing, model = verify_puzzle_table(
            "Bernardo Silva",
            "Played for Benfica (peak market value ≥ €80M)",
            existing,
            catalog=mock_catalog,
        )
        self.assertEqual(status, "ok")
        self.assertIn("Angel Di Maria", missing)
        self.assertNotIn("Axel Witsel", missing)

    def test_call_gemini_sends_key_in_header_not_query_string(self):
        from scripts.verify_anyone_but_llm import call_gemini

        captured = []

        class FakeResp:
            status = 200

            def read(self):
                return json.dumps(
                    {
                        "candidates": [
                            {
                                "content": {
                                    "parts": [{"text": '{"qualifying_players": ["Ederson"]}'}]
                                }
                            }
                        ]
                    }
                ).encode("utf-8")

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        def fake_urlopen(req, timeout=25):
            captured.append(req)
            return FakeResp()

        with patch("urllib.request.urlopen", side_effect=fake_urlopen):
            res = call_gemini("sys", "usr", use_search=True, api_key="INERT_TEST_GEMINI_KEY")

        self.assertEqual(len(captured), 1)
        req = captured[0]
        self.assertTrue(
            req.full_url.startswith("https://generativelanguage.googleapis.com/v1beta/models/")
        )
        self.assertTrue(req.full_url.endswith(":generateContent"))
        self.assertNotIn("key=", req.full_url)
        headers = {k.lower(): v for k, v in req.header_items()}
        self.assertEqual(headers.get("x-goog-api-key"), "INERT_TEST_GEMINI_KEY")
        self.assertEqual(res.get("qualifying_players"), ["Ederson"])


if __name__ == "__main__":
    unittest.main()
