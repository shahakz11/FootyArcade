import os
import re
import json
import subprocess
import unittest

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

ALL_12_MODES = (
    "anyone_but",
    "career_flight",
    "club_connect",
    "footy_grid",
    "linem_up",
    "more_or_less",
    "passport_fc",
    "played_with",
    "player_chain",
    "teammates",
    "this_and_that",
    "top_scorers",
    "top_transfers",
    "transfer_destination",
)

HINT_AND_GIVE_UP_EXCLUDED_MODES = ("footy_grid", "more_or_less")

SKIP_TRACKED_MODES = (
    "passport_fc",
    "played_with",
    "player_chain",
    "teammates",
)

TOP10_ENGINE_MODES = (
    "top_scorers",
    "top_transfers",
)

TRACK_CALL_RE = re.compile(r"FootyUI\.(track[A-Za-z]+)\s*\(")


def _extract_balanced_call_args(content, open_paren_index):
    """Extract the raw argument substring inside (...) starting at open_paren_index."""
    depth = 0
    in_single = False
    in_double = False
    in_template = False
    in_line_comment = False
    in_block_comment = False
    i = open_paren_index
    n = len(content)
    while i < n:
        ch = content[i]
        nxt = content[i + 1] if i + 1 < n else ""
        if in_line_comment:
            if ch == "\n":
                in_line_comment = False
        elif in_block_comment:
            if ch == "*" and nxt == "/":
                in_block_comment = False
                i += 1
        elif in_single:
            if ch == "\\":
                i += 1
            elif ch == "'":
                in_single = False
        elif in_double:
            if ch == "\\":
                i += 1
            elif ch == '"':
                in_double = False
        elif in_template:
            if ch == "\\":
                i += 1
            elif ch == "`":
                in_template = False
        else:
            if ch == "/" and nxt == "/":
                in_line_comment = True
                i += 1
            elif ch == "/" and nxt == "*":
                in_block_comment = True
                i += 1
            elif ch == "'":
                in_single = True
            elif ch == '"':
                in_double = True
            elif ch == "`":
                in_template = True
            elif ch == "(":
                depth += 1
            elif ch == ")":
                depth -= 1
                if depth == 0:
                    return content[open_paren_index + 1 : i]
        i += 1
    return None


def _split_top_level_args(arg_str):
    """Split a JS argument string by top-level commas, respecting quotes, comments, and nesting."""
    args = []
    buf = []
    paren_depth = 0
    brace_depth = 0
    bracket_depth = 0
    in_single = False
    in_double = False
    in_template = False
    in_line_comment = False
    in_block_comment = False
    i = 0
    n = len(arg_str)
    while i < n:
        ch = arg_str[i]
        nxt = arg_str[i + 1] if i + 1 < n else ""
        if in_line_comment:
            buf.append(ch)
            if ch == "\n":
                in_line_comment = False
        elif in_block_comment:
            buf.append(ch)
            if ch == "*" and nxt == "/":
                buf.append(nxt)
                in_block_comment = False
                i += 1
        elif in_single:
            buf.append(ch)
            if ch == "\\" and i + 1 < n:
                buf.append(nxt)
                i += 1
            elif ch == "'":
                in_single = False
        elif in_double:
            buf.append(ch)
            if ch == "\\" and i + 1 < n:
                buf.append(nxt)
                i += 1
            elif ch == '"':
                in_double = False
        elif in_template:
            buf.append(ch)
            if ch == "\\" and i + 1 < n:
                buf.append(nxt)
                i += 1
            elif ch == "`":
                in_template = False
        else:
            if ch == "/" and nxt == "/":
                buf.append(ch)
                buf.append(nxt)
                in_line_comment = True
                i += 1
            elif ch == "/" and nxt == "*":
                buf.append(ch)
                buf.append(nxt)
                in_block_comment = True
                i += 1
            elif ch == "'":
                in_single = True
                buf.append(ch)
            elif ch == '"':
                in_double = True
                buf.append(ch)
            elif ch == "`":
                in_template = True
                buf.append(ch)
            elif ch == "(":
                paren_depth += 1
                buf.append(ch)
            elif ch == ")":
                paren_depth -= 1
                buf.append(ch)
            elif ch == "{":
                brace_depth += 1
                buf.append(ch)
            elif ch == "}":
                brace_depth -= 1
                buf.append(ch)
            elif ch == "[":
                bracket_depth += 1
                buf.append(ch)
            elif ch == "]":
                bracket_depth -= 1
                buf.append(ch)
            elif ch == "," and paren_depth == 0 and brace_depth == 0 and bracket_depth == 0:
                args.append("".join(buf).strip())
                buf = []
            else:
                buf.append(ch)
        i += 1
    tail = "".join(buf).strip()
    if tail:
        args.append(tail)
    return args


def _iter_track_calls(content):
    """Yield (method_name, line_number, raw_args) for every FootyUI.track*(...) call."""
    for match in TRACK_CALL_RE.finditer(content):
        method = match.group(1)
        open_idx = match.end() - 1
        line_no = content.count("\n", 0, match.start()) + 1
        raw_args = _extract_balanced_call_args(content, open_idx)
        yield method, line_no, raw_args


class TestAnalyticsEventTracking(unittest.TestCase):
    def _assert_track_calls_contract(self, rel_path, content):
        """Assert every FootyUI.track* call uses an object payload and never duplicates FootyLives.add / modal.show."""
        calls = list(_iter_track_calls(content))
        self.assertGreater(len(calls), 0, f"{rel_path} has no FootyUI.track* calls")

        for method, line_no, raw_args in calls:
            self.assertIsNotNone(
                raw_args,
                f"{rel_path}:{line_no} has unbalanced parentheses in FootyUI.{method}(...)",
            )
            args = _split_top_level_args(raw_args)
            if method == "trackEvent":
                self.assertGreaterEqual(
                    len(args),
                    1,
                    f"{rel_path}:{line_no} FootyUI.trackEvent() must pass eventName",
                )
                self.assertLessEqual(
                    len(args),
                    2,
                    f"{rel_path}:{line_no} FootyUI.trackEvent() accepts at most 2 arguments",
                )
                if len(args) == 2:
                    self.assertTrue(
                        args[1].startswith("{") and args[1].endswith("}"),
                        f"{rel_path}:{line_no} FootyUI.trackEvent params must be an object literal, got: {args[1]!r}",
                    )
            else:
                self.assertEqual(
                    len(args),
                    1,
                    f"{rel_path}:{line_no} FootyUI.{method}() must take exactly 1 object argument, got {len(args)}: {raw_args!r}",
                )
                self.assertTrue(
                    args[0].startswith("{") and args[0].endswith("}"),
                    f"{rel_path}:{line_no} FootyUI.{method}() must pass an object literal {{...}}, got: {args[0]!r}",
                )

        uses_footy_lives_add = bool(re.search(r"new\s+FootyUI\.FootyLives\s*\(", content)) and bool(
            re.search(r"\b\w+\.add\s*\(", content)
        )
        if uses_footy_lives_add:
            self.assertNotIn(
                "FootyUI.trackExtraLife(",
                content,
                f"{rel_path} calls FootyUI.trackExtraLife() alongside FootyLives.add(), which double-fires extra_life",
            )

        uses_modal_show = bool(re.search(r"\bmodal\.show\s*\(", content))
        if uses_modal_show:
            self.assertNotIn(
                "FootyUI.trackGameEnd(",
                content,
                f"{rel_path} calls FootyUI.trackGameEnd() alongside modal.show(), which double-fires game_end",
            )
            self.assertNotRegex(
                content,
                r"FootyUI\.trackEvent\s*\(\s*['\"]game_complete['\"]",
                f"{rel_path} emits orphan game_complete alongside modal.show()",
            )

    def test_google_apps_script_event_headers(self):
        """Verify google-apps-script.js includes all required Events headers and dynamic mapper logic."""
        expected_headers = [
            "Timestamp",
            "Event Name",
            "Game ID",
            "Puzzle Number",
            "Puzzle ID",
            "Score",
            "Max Score",
            "Lives Left",
            "Won",
            "Outcome",
            "Locale",
            "Is Back In Time",
            "Is Correct",
            "Guess",
            "Step",
            "Target",
            "Extra Details",
            "URL",
            "Visitor ID",
            "Session ID",
            "URL Source",
            "Consent Status",
            "From Game",
            "To Game",
            "Daily Completed",
            "Target Status",
            "Sort Rank",
            "Card Status",
            "Days Ago",
            "Streak",
            "Is Returning Player",
            "UTM Medium",
            "UTM Campaign",
            "Share Method",
            "Share Channel",
            "Share Surface",
            "Share URL",
            "Source Locale",
            "Target Locale",
            "Challenge Result",
            "League ID",
            "Is Auto Open",
            "Duration Ms",
            "Setting",
            "Value",
            "UTM Content",
            "UTM Term",
            "Rarity Score",
            "Rarity Tier",
            "Rarest Pick",
            "Display Mode",
            "League Pack",
            "Lives Per Player",
            "Winner",
            "P1 Score",
            "P2 Score",
            "Reason",
            "Round Number",
            "Solve Time Sec",
            "Challenger Solve Time Sec",
            "Is Replay",
            "Tie Breaker",
            "Challenger Rarity",
            "Outcome Reason",
            "Platform",
            "Install Method",
            "Cached Game Count",
            "Challenge ID",
            "Entry Source",
            "Shot Clock Seconds",
            "First Visit Date",
            "Days Since Last Visit",
            "Is Returning Day",
            "Arcade Streak",
            "Session Games Completed",
            "Slot Picks",
            "Streak Freezes Remaining",
            "Backup Source",
        ]

        gas_rel = "google-apps-script.js"
        gas_path = os.path.join(REPO_ROOT, gas_rel)
        with open(gas_path, encoding="utf-8") as f:
            gas_content = f.read()

        for header in expected_headers:
            self.assertTrue(
                f"'{header}'" in gas_content or f'"{header}"' in gas_content,
                f"Missing header '{header}' in {gas_rel}",
            )

        self.assertIn("sheet_headers_v17_events", gas_content)
        self.assertIn("payload.display_mode", gas_content)
        self.assertIn("ensureEventsHeaders", gas_content)
        self.assertIn("buildEventsRow", gas_content)
        self.assertTrue("payload.puzzleId" in gas_content or "payload.puzzleNum" in gas_content)
        self.assertIn("payload.outcome", gas_content)
        self.assertIn("payload.locale", gas_content)
        self.assertIn("payload.isBackInTime", gas_content)
        self.assertTrue("payload.isCorrect" in gas_content or "payload.correct" in gas_content)
        self.assertIn("payload.guess", gas_content)
        self.assertTrue("payload.step" in gas_content or "payload.slot" in gas_content)
        self.assertIn("payload.target", gas_content)
        for payload_key in (
            "payload.consent_status",
            "payload.from_game",
            "payload.to_game",
            "payload.daily_completed",
            "payload.target_status",
            "payload.sort_rank",
            "payload.card_status",
            "payload.days_ago",
            "payload.streak",
            "payload.is_returning_player",
            "payload.first_visit_date",
            "payload.days_since_last_visit",
            "payload.is_returning_day",
            "payload.arcade_streak",
            "payload.session_games_completed",
            "payload.share_surface",
            "payload.source_locale",
            "payload.target_locale",
            "payload.challenge_result",
            "payload.league_id",
            "payload.is_auto_open",
            "payload.duration_ms",
            "payload.setting",
            "payload.value",
            "payload.utmContent",
            "payload.utmTerm",
            "payload.rarity_score",
            "payload.rarity_tier",
            "payload.rarest_pick",
            "payload.league_pack",
            "payload.lives_per_player",
            "payload.winner",
            "payload.p1_score",
            "payload.p2_score",
            "payload.reason",
            "payload.round_number",
            "payload.solve_time_sec",
            "payload.challenger_solve_time_sec",
            "payload.is_replay",
            "payload.tie_breaker",
            "payload.challenger_rarity",
            "payload.outcome_reason",
            "payload.platform",
            "payload.install_method",
            "payload.cached_game_count",
            "payload.challenge_id",
            "payload.entry_source",
            "payload.shot_clock_seconds",
            "payload.streak_freezes_remaining",
            "payload.backup_source",
        ):
            self.assertIn(payload_key, gas_content, f"Missing {payload_key} in {gas_rel}")

    def test_footy_ui_tracking_exports_and_helpers(self):
        """Verify games/footy-ui.js exports semantic event helper functions and handles event payloads."""
        footy_ui_path = os.path.join(REPO_ROOT, "games", "footy-ui.js")
        with open(footy_ui_path, encoding="utf-8") as f:
            ui_content = f.read()

        self.assertIn("puzzleId", ui_content)
        self.assertIn("PUZZLE_ID", ui_content)

        required_helpers = [
            "trackEvent",
            "trackGuess",
            "trackHint",
            "trackSkip",
            "trackGiveUp",
            "trackExtraLife",
            "trackVarAppeal",
            "trackVarDecision",
            "trackGameEnd",
        ]

        for helper in required_helpers:
            self.assertIn(helper, ui_content, f"Missing '{helper}' in games/footy-ui.js")

        # Verify FootyModal handles isRestore and prevents duplicate game_end refires
        self.assertIn("isRestore", ui_content)
        self.assertIn("hasTrackedGameEnd", ui_content)
        # Verify FootyVAR triggers var_appeal and var_decision
        self.assertTrue("'var_appeal'" in ui_content or '"var_appeal"' in ui_content)
        self.assertTrue("'var_decision'" in ui_content or '"var_decision"' in ui_content)
        # Verify FootyLives triggers extra_life
        self.assertTrue("'extra_life'" in ui_content or '"extra_life"' in ui_content)

    def test_all_12_mode_templates_analytics_contract(self):
        """Parameterized contract test covering all 12 Arcade mode templates."""
        with open(os.path.join(REPO_ROOT, "games.json"), encoding="utf-8") as f:
            games = json.load(f)
        registry_modes = tuple(sorted(g["id"] for g in games))
        self.assertEqual(
            registry_modes,
            ALL_12_MODES,
            "ALL_12_MODES must stay in sync with every game mode in games.json",
        )

        for mode in ALL_12_MODES:
            rel_path = f"templates/{mode}_template.html"
            mode_engine_rel = f"src/engines/{mode}.js"
            with self.subTest(mode=mode):
                full_path = os.path.join(REPO_ROOT, rel_path)
                self.assertTrue(os.path.exists(full_path), f"Missing template {rel_path}")
                with open(full_path, encoding="utf-8") as f:
                    content = f.read()
                self.assertIn(
                    f"engines/{mode}.min.js?v=",
                    content,
                    f"{rel_path} missing versioned engines/{mode}.min.js include",
                )
                with open(os.path.join(REPO_ROOT, mode_engine_rel), encoding="utf-8") as mef:
                    mode_engine_content = mef.read()

                if mode in TOP10_ENGINE_MODES:
                    self.assertIn(
                        "footy-top10-engine.min.js",
                        content,
                        f"{rel_path} missing footy-top10-engine.min.js include",
                    )
                    self.assertIn(
                        "FootyTop10.init(",
                        mode_engine_content,
                        f"{mode_engine_rel} missing FootyTop10.init call",
                    )
                    engine_rel = "games/footy-top10-engine.js"
                    with open(os.path.join(REPO_ROOT, engine_rel), encoding="utf-8") as ef:
                        engine_content = ef.read()
                    track_target_path = engine_rel
                    track_target_content = engine_content
                else:
                    track_target_path = mode_engine_rel
                    track_target_content = mode_engine_content

                self.assertIn(
                    "FootyUI.trackGuess(",
                    track_target_content,
                    f"{track_target_path} missing FootyUI.trackGuess",
                )
                if mode not in HINT_AND_GIVE_UP_EXCLUDED_MODES:
                    self.assertIn(
                        "FootyUI.trackHint(",
                        track_target_content,
                        f"{track_target_path} missing FootyUI.trackHint",
                    )
                    self.assertIn(
                        "FootyUI.trackGiveUp(",
                        track_target_content,
                        f"{track_target_path} missing FootyUI.trackGiveUp",
                    )
                if mode in SKIP_TRACKED_MODES:
                    self.assertIn(
                        "FootyUI.trackSkip(",
                        mode_engine_content,
                        f"{mode_engine_rel} missing FootyUI.trackSkip",
                    )

                self.assertIn('id="fa-guess-panel"', content, f"{rel_path} missing #fa-guess-panel")
                self.assertTrue(
                    'id="puzzle-badge"' in content or "window.PUZZLE_NUMBER" in mode_engine_content,
                    f"{rel_path} missing #puzzle-badge / window.PUZZLE_NUMBER metadata",
                )
                if mode in TOP10_ENGINE_MODES:
                    self.assertIn(
                        "function checkAlreadyPlayed",
                        track_target_content,
                        f"{track_target_path} missing checkAlreadyPlayed",
                    )
                elif mode == "footy_grid":
                    self.assertIn(
                        "persistence.hydrate",
                        track_target_content,
                        f"{track_target_path} missing persistence.hydrate",
                    )
                else:
                    self.assertIn(
                        "persistence.hydrate()",
                        track_target_content,
                        f"{track_target_path} missing persistence.hydrate()",
                    )
                    self.assertIn(
                        "onAlreadyPlayed:",
                        track_target_content,
                        f"{track_target_path} missing onAlreadyPlayed handler",
                    )
                self.assertIn(
                    "isRestore",
                    track_target_content,
                    f"{track_target_path} missing isRestore restore guard",
                )

                self._assert_track_calls_contract(track_target_path, track_target_content)

    def test_passport_fc_template_feedback_toasts(self):
        """Verify src/engines/passport_fc.js retains success and failure feedback toasts."""
        path = os.path.join(REPO_ROOT, "src", "engines", "passport_fc.js")
        with open(path, encoding="utf-8") as f:
            content = f.read()

        # Verify success feedback toast on right answer (Task #35)
        self.assertIn("STAMP COLLECTED!", content)
        # Verify incorrect guess feedback and VAR remain intact
        self.assertIn("INCORRECT GUESS", content)

    def test_anyone_but_this_and_that_and_teammates_duplicate_guess_tracking(self):
        """Verify anyone_but, this_and_that, and teammates track duplicate guesses and expected metadata."""
        for mode in ("anyone_but", "this_and_that", "teammates"):
            tmpl_rel = f"templates/{mode}_template.html"
            engine_rel = f"src/engines/{mode}.js"
            with self.subTest(mode=mode):
                with open(os.path.join(REPO_ROOT, tmpl_rel), encoding="utf-8") as f:
                    tmpl_content = f.read()
                with open(os.path.join(REPO_ROOT, engine_rel), encoding="utf-8") as f:
                    content = f.read()
                self.assertGreaterEqual(content.count("FootyUI.trackGuess("), 3)
                self.assertIn("isDuplicate: true", content)
                if mode == "this_and_that":
                    self.assertIn("window.PUZZLE_NUMBER", content)
                if mode == "teammates":
                    self.assertNotIn("footy-ui.js?v=9", tmpl_content)
                    self.assertIn("footy-ui.min.js?v=", tmpl_content)

    def test_all_24_compiled_daily_mode_pages_have_full_funnel_coverage(self):
        """Verify 100% core gameplay funnel coverage and call-signature contracts across all 24 EN and ES daily mode pages."""
        with open(os.path.join(REPO_ROOT, "games.json"), encoding="utf-8") as f:
            games = json.load(f)

        self.assertEqual(len(games), 14, f"Expected 14 games in games.json, found {len(games)}")

        checked = 0
        for g in games:
            game_id = g["id"]
            mode_engine_rel = f"src/engines/{game_id}.js"
            with open(os.path.join(REPO_ROOT, mode_engine_rel), encoding="utf-8") as mef:
                mode_engine_content = mef.read()
            for rel_path in (f"games/{game_id}.html", f"es/games/{game_id}.html"):
                with self.subTest(page=rel_path):
                    full_path = os.path.join(REPO_ROOT, rel_path)
                    self.assertTrue(os.path.exists(full_path), f"Missing compiled page {rel_path}")
                    with open(full_path, encoding="utf-8") as f:
                        content = f.read()
                    self.assertIn(
                        f"engines/{game_id}.min.js?v=",
                        content,
                        f"{rel_path} missing versioned engines/{game_id}.min.js include",
                    )

                    if game_id in TOP10_ENGINE_MODES:
                        self.assertIn(
                            "footy-top10-engine.min.js",
                            content,
                            f"{rel_path} missing footy-top10-engine.min.js include",
                        )
                        self.assertIn(
                            "FootyTop10.init(",
                            mode_engine_content,
                            f"{mode_engine_rel} missing FootyTop10.init call",
                        )
                        engine_rel = "games/footy-top10-engine.js"
                        with open(os.path.join(REPO_ROOT, engine_rel), encoding="utf-8") as ef:
                            track_target_content = ef.read()
                        track_target_path = engine_rel
                    else:
                        track_target_path = mode_engine_rel
                        track_target_content = mode_engine_content

                    self.assertIn(
                        "FootyUI.trackGuess(",
                        track_target_content,
                        f"{track_target_path} missing FootyUI.trackGuess",
                    )
                    if game_id not in HINT_AND_GIVE_UP_EXCLUDED_MODES:
                        self.assertIn(
                            "FootyUI.trackHint(",
                            track_target_content,
                            f"{track_target_path} missing FootyUI.trackHint",
                        )
                        self.assertIn(
                            "FootyUI.trackGiveUp(",
                            track_target_content,
                            f"{track_target_path} missing FootyUI.trackGiveUp",
                        )
                    self.assertIn(
                        'id="fa-guess-panel"', content, f"{rel_path} missing #fa-guess-panel"
                    )
                    self.assertTrue(
                        'id="puzzle-badge"' in content
                        or "window.PUZZLE_NUMBER" in mode_engine_content,
                        f"{rel_path} missing #puzzle-badge / window.PUZZLE_NUMBER metadata",
                    )
                    self._assert_track_calls_contract(track_target_path, track_target_content)
                    checked += 1

        self.assertEqual(checked, 28)

    def test_puzzle_id_injection_and_template_definitions(self):
        """Verify fetch_daily.py compiles PUZZLE_ID and game engines define puzzleId / PUZZLE_ID."""
        fetch_daily_path = os.path.join(REPO_ROOT, "fetch_daily.py")
        with open(fetch_daily_path, encoding="utf-8") as f:
            fetch_content = f.read()
        self.assertIn("const PUZZLE_ID", fetch_content)
        self.assertIn("PUZZLE_ID", fetch_content)

        engines_to_check = [
            "src/engines/top_transfers.js",
            "src/engines/top_scorers.js",
            "src/engines/transfer_destination.js",
            "src/engines/club_connect.js",
            "src/engines/player_chain.js",
            "src/engines/passport_fc.js",
        ]

        for eng_rel in engines_to_check:
            full_path = os.path.join(REPO_ROOT, eng_rel)
            with open(full_path, encoding="utf-8") as f:
                content = f.read()
            self.assertIn("puzzleId", content, f"Missing puzzleId definition in {eng_rel}")

    def test_traffic_source_collection_and_mapping(self):
        """Verify getUrlSource collects google, instagram, tiktok, youtube, etc. and GAS maps it to Events sheet."""
        footy_ui_path = os.path.join(REPO_ROOT, "games", "footy-ui.js")
        with open(footy_ui_path, encoding="utf-8") as f:
            ui_content = f.read()

        # Check that getUrlSource checks utm_source, referrer, and key platforms
        self.assertIn("getUrlSource", ui_content)
        self.assertIn("utm_source", ui_content)
        self.assertIn("google", ui_content)
        self.assertIn("tiktok", ui_content)
        self.assertIn("youtube", ui_content)
        self.assertIn("instagram", ui_content)
        self.assertIn("twitter", ui_content)

        # Check GAS mapping
        gas_path = os.path.join(REPO_ROOT, "google-apps-script.js")
        with open(gas_path, encoding="utf-8") as f:
            gas_content = f.read()

        self.assertIn("URL Source", gas_content)
        self.assertIn("payload.urlSource", gas_content)

    def test_all_templates_use_object_payloads_for_footy_ui_tracking(self):
        """Reject non-object positional arguments in FootyUI.track* calls across all game engines."""
        engines_dir = os.path.join(REPO_ROOT, "src", "engines")
        track_call_re = re.compile(
            r"FootyUI\.track(?:Guess|Hint|Skip|GiveUp|ExtraLife|VarAppeal|VarDecision|GameEnd)\s*\(\s*([^)]*?)\)"
        )

        for fname in sorted(os.listdir(engines_dir)):
            if not fname.endswith(".js"):
                continue
            full_path = os.path.join(engines_dir, fname)
            with open(full_path, encoding="utf-8") as f:
                content = f.read()

            for match in track_call_re.finditer(content):
                arg_text = match.group(1).strip()
                self.assertTrue(
                    arg_text.startswith("{"),
                    f"{fname} has non-object tracking call: {match.group(0)}",
                )

    def test_no_duplicate_track_game_end_or_track_extra_life_in_templates(self):
        """Reject duplicate FootyUI.trackGameEnd (when modal.show tracks game_end) and FootyUI.trackExtraLife (when FootyLives.add tracks extra_life)."""
        engines_dir = os.path.join(REPO_ROOT, "src", "engines")

        for fname in sorted(os.listdir(engines_dir)):
            if not fname.endswith(".js"):
                continue
            full_path = os.path.join(engines_dir, fname)
            with open(full_path, encoding="utf-8") as f:
                content = f.read()

            if "modal.show(" in content:
                self.assertNotIn(
                    "FootyUI.trackGameEnd(",
                    content,
                    f"{fname} calls FootyUI.trackGameEnd() alongside modal.show(), causing duplicate game_end events",
                )

            if ".add(" in content and "FootyLives" in content:
                self.assertNotIn(
                    "FootyUI.trackExtraLife(",
                    content,
                    f"{fname} calls FootyUI.trackExtraLife() alongside FootyLives.add(), causing duplicate extra_life events",
                )

    def test_linem_up_and_played_with_compiled_en_es_tracking_regression(self):
        """Verify compiled EN/ES Lin'em Up and Played With pages (daily + archive) load external engines with schema-compliant tracking without duplicates."""
        track_call_re = re.compile(
            r"FootyUI\.track(?:Guess|Hint|Skip|GiveUp|ExtraLife|VarAppeal|VarDecision|GameEnd)\s*\(\s*([^)]*?)\)"
        )
        suffixes = [""]

        with open(os.path.join(REPO_ROOT, "src", "engines", "linem_up.js"), encoding="utf-8") as f:
            linem_engine = f.read()
        with open(
            os.path.join(REPO_ROOT, "src", "engines", "played_with.js"), encoding="utf-8"
        ) as f:
            pw_engine = f.read()

        self.assertNotIn("FootyUI.trackGameEnd(", linem_engine)
        self.assertNotIn("FootyUI.trackExtraLife(", linem_engine)
        self.assertIn("isRestore:", linem_engine)
        for match in track_call_re.finditer(linem_engine):
            self.assertTrue(
                match.group(1).strip().startswith("{"),
                f"linem_up.js has non-object tracking call: {match.group(0)}",
            )
        self.assertIn("isCorrect: true", linem_engine)
        self.assertIn("isCorrect: false", linem_engine)

        self.assertNotIn("FootyUI.trackExtraLife(", pw_engine)
        for match in track_call_re.finditer(pw_engine):
            self.assertTrue(
                match.group(1).strip().startswith("{"),
                f"played_with.js has non-object tracking call: {match.group(0)}",
            )

        for prefix in ("games", os.path.join("es", "games")):
            for suffix in suffixes:
                linem_rel = os.path.join(prefix, f"linem_up{suffix}.html")
                with open(os.path.join(REPO_ROOT, linem_rel), encoding="utf-8") as f:
                    linem_html = f.read()
                self.assertIn(
                    "engines/linem_up.min.js?v=",
                    linem_html,
                    f"{linem_rel} missing versioned engines/linem_up.min.js",
                )

                pw_rel = os.path.join(prefix, f"played_with{suffix}.html")
                with open(os.path.join(REPO_ROOT, pw_rel), encoding="utf-8") as f:
                    pw_html = f.read()
                self.assertIn(
                    "engines/played_with.min.js?v=",
                    pw_html,
                    f"{pw_rel} missing versioned engines/played_with.min.js",
                )

    def test_compile_game_emits_live_day_permalink_check_and_preserves_robots(self):
        """Verify compile_game emits PUZZLE_DATE and dynamic UTC IS_BACK_IN_TIME on _p{N}.html pages while keeping live and _d{N}.html behavior unchanged."""
        import tempfile
        import fetch_daily

        with open(os.path.join(REPO_ROOT, "games.json"), encoding="utf-8") as f:
            all_games = json.load(f)
        top_transfers_cfg = next(g for g in all_games if g["id"] == "top_transfers")

        orig_out_dir = fetch_daily.OUTPUT_DIR
        orig_es_dir = fetch_daily.ES_OUTPUT_DIR
        try:
            with tempfile.TemporaryDirectory() as tmpdir:
                fetch_daily.OUTPUT_DIR = os.path.join(tmpdir, "games")
                fetch_daily.ES_OUTPUT_DIR = os.path.join(tmpdir, "es", "games")

                ok_live = fetch_daily.compile_game(
                    top_transfers_cfg,
                    146,
                    day_offset=0,
                    max_back_days=7,
                    content_puzzle_id=146,
                    all_games=all_games,
                    puzzle_date="2026-12-19",
                )
                ok_d1 = fetch_daily.compile_game(
                    top_transfers_cfg,
                    145,
                    day_offset=1,
                    max_back_days=7,
                    content_puzzle_id=145,
                    all_games=all_games,
                    puzzle_date="2026-12-18",
                )
                self.assertTrue(ok_live and ok_d1)

                with open(
                    os.path.join(fetch_daily.OUTPUT_DIR, "top_transfers.html"),
                    encoding="utf-8",
                ) as f:
                    live_en = f.read()
                with open(
                    os.path.join(fetch_daily.ES_OUTPUT_DIR, "top_transfers.html"),
                    encoding="utf-8",
                ) as f:
                    live_es = f.read()
                with open(
                    os.path.join(fetch_daily.OUTPUT_DIR, "top_transfers_d1.html"),
                    encoding="utf-8",
                ) as f:
                    d1_en = f.read()

                # Static _p{N}.html files are no longer emitted; Firebase rewrites serve live shells
                self.assertFalse(
                    os.path.exists(os.path.join(fetch_daily.OUTPUT_DIR, "top_transfers_p146.html"))
                )
                self.assertFalse(
                    os.path.exists(
                        os.path.join(fetch_daily.ES_OUTPUT_DIR, "top_transfers_p146.html")
                    )
                )

                # Live daily page remains static false; rolling _d1 remains static true with noindex
                self.assertIn("const IS_BACK_IN_TIME  = false;", live_en)
                self.assertIn("const IS_BACK_IN_TIME  = true;", d1_en)
                self.assertIn('<meta name="robots" content="noindex, follow"/>', d1_en)

                # EN & ES shells load external engine (which boots via FootyUI.bootGamePermalink) and keep canonical live URLs
                with open(
                    os.path.join(REPO_ROOT, "src", "engines", "top_transfers.js"),
                    encoding="utf-8",
                ) as ef:
                    tt_engine = ef.read()
                self.assertIn(
                    "FootyUI.bootGamePermalink",
                    tt_engine,
                    "top_transfers engine must wire FootyUI.bootGamePermalink for _p{N}.html routes",
                )
                for label, html_doc in (("EN", live_en), ("ES", live_es)):
                    self.assertIn(
                        "engines/top_transfers.min.js?v=",
                        html_doc,
                        f"{label} shell must load versioned engines/top_transfers.min.js",
                    )
                self.assertIn(
                    'href="https://playmaker.best/games/top_transfers.html"',
                    live_en,
                    "EN shell must keep canonical live URL",
                )
                self.assertIn(
                    'href="https://playmaker.best/es/games/top_transfers.html"',
                    live_es,
                    "ES shell must keep canonical live URL",
                )
        finally:
            fetch_daily.OUTPUT_DIR = orig_out_dir
            fetch_daily.ES_OUTPUT_DIR = orig_es_dir

    def test_wrong_guess_tracks_before_life_depletion_across_affected_modes(self):
        """Verify all affected modes emit trackGuess with post-decrement lives before livesCtrl.lose and persist after."""
        affected_specs = [
            ("games/footy-top10-engine.js", "saveCurrentProgress()"),
            ("src/engines/anyone_but.js", "persistence.save()"),
            ("src/engines/club_connect.js", "persistence.save()"),
            ("src/engines/linem_up.js", "persistence.save()"),
            ("src/engines/passport_fc.js", "persistence.save()"),
            ("src/engines/played_with.js", "persistence.save()"),
            ("src/engines/player_chain.js", "persistence.save()"),
            ("src/engines/this_and_that.js", "persistence.save()"),
            ("src/engines/transfer_destination.js", "persistence.save()"),
        ]

        wrong_track_re = re.compile(
            r"FootyUI\.trackGuess\(\s*\{[^}]*isCorrect:\s*false[^}]*\}\s*\)",
            re.DOTALL,
        )

        for rel_path, save_call in affected_specs:
            with open(os.path.join(REPO_ROOT, rel_path), encoding="utf-8") as f:
                content = f.read()

            matches = [
                m for m in wrong_track_re.finditer(content) if "isDuplicate: true" not in m.group(0)
            ]
            self.assertTrue(
                matches, f"{rel_path} missing non-duplicate wrong-guess FootyUI.trackGuess call"
            )
            match = matches[-1]
            track_call_text = match.group(0)
            track_start = match.start()
            track_end = match.end()

            # Must not pass pre-decrement livesCtrl.get() directly inside trackGuess
            self.assertNotIn(
                "livesCtrl.get()",
                track_call_text,
                f"{rel_path} wrong-guess trackGuess must pass post-decrement remaining lives, not livesCtrl.get()",
            )

            # Preceding context must compute post-decrement lives and must NOT call livesCtrl.lose() first
            before_window = content[max(0, track_start - 800) : track_start]
            self.assertIn(
                "Math.max(0, livesCtrl.get() - 1)",
                before_window,
                f"{rel_path} must compute Math.max(0, livesCtrl.get() - 1) before wrong-guess trackGuess",
            )
            # Ensure no livesCtrl.lose() appears in the same wrong-guess block before trackGuess
            else_idx = before_window.rfind("} else {")
            block_before = before_window[else_idx:] if else_idx != -1 else before_window[-400:]
            self.assertNotIn(
                "livesCtrl.lose(",
                block_before,
                f"{rel_path} must not call livesCtrl.lose() before wrong-guess FootyUI.trackGuess()",
            )

            # Following context must call livesCtrl.lose(...) and then saveCurrentProgress/saveGameProgress
            after_window = content[track_end : track_end + 1200]
            lose_idx = after_window.find("livesCtrl.lose(")
            self.assertNotEqual(
                lose_idx,
                -1,
                f"{rel_path} must call livesCtrl.lose() after wrong-guess FootyUI.trackGuess()",
            )
            save_idx = after_window.find(save_call, lose_idx)
            self.assertNotEqual(
                save_idx,
                -1,
                f"{rel_path} must call {save_call} after livesCtrl.lose()",
            )

        # Played With specific guards: wrongGuessesList & revealedClues before trackGuess, and endGame gameOver guard
        with open(
            os.path.join(REPO_ROOT, "src", "engines", "played_with.js"),
            encoding="utf-8",
        ) as f:
            pw_content = f.read()

        pw_wrong_matches = [
            m for m in wrong_track_re.finditer(pw_content) if "isDuplicate: true" not in m.group(0)
        ]
        self.assertTrue(
            pw_wrong_matches,
            "src/engines/played_with.js missing non-duplicate wrong-guess FootyUI.trackGuess call",
        )
        pw_track = pw_wrong_matches[-1]
        pw_before = pw_content[max(0, pw_track.start() - 800) : pw_track.start()]
        self.assertIn(
            "wrongGuessesList.push(",
            pw_before,
            "src/engines/played_with.js must update wrongGuessesList before wrong-guess trackGuess",
        )
        self.assertIn(
            "revealedClues.push(",
            pw_before,
            "src/engines/played_with.js must update revealedClues before wrong-guess trackGuess",
        )
        end_game_match = re.search(
            r"function\s+endGame\s*\([^)]*\)\s*\{\s*if\s*\(\s*gameOver\s*\)\s*return;\s*gameOver\s*=\s*true;",
            pw_content,
        )
        self.assertIsNotNone(
            end_game_match,
            "src/engines/played_with.js endGame() must guard with 'if (gameOver) return;' before setting gameOver = true",
        )

        # Defensive fallback: GAME_START_TRIGGER_EVENTS in analytics.js includes 'game_end'
        with open(
            os.path.join(REPO_ROOT, "src", "footy-ui", "js", "analytics.js"),
            encoding="utf-8",
        ) as f:
            analytics_src = f.read()

        trigger_match = re.search(
            r"const\s+GAME_START_TRIGGER_EVENTS\s*=\s*new\s+Set\(\[([^\]]+)\]\)",
            analytics_src,
            re.DOTALL,
        )
        self.assertIsNotNone(
            trigger_match, "src/footy-ui/js/analytics.js missing GAME_START_TRIGGER_EVENTS"
        )
        self.assertIn(
            "'game_end'",
            trigger_match.group(1),
            "GAME_START_TRIGGER_EVENTS must include 'game_end'",
        )

    def _assert_mode_pages_load_external_engine(self, mode):
        """Verify a mode's template and compiled EN/ES/PT daily shells load its versioned external engine."""
        pages = [f"templates/{mode}_template.html"]
        for prefix in ("games", os.path.join("es", "games"), os.path.join("pt", "games")):
            pages.append(os.path.join(prefix, f"{mode}.html"))

        for rel_path in pages:
            with self.subTest(page=rel_path):
                with open(os.path.join(REPO_ROOT, rel_path), encoding="utf-8") as f:
                    html = f.read()
                self.assertIn(
                    f"engines/{mode}.min.js?v=",
                    html,
                    f"{rel_path} missing versioned engines/{mode}.min.js include",
                )
        self.assertEqual(len(pages), 4)

    def test_played_with_telemetry_payload_contract(self):
        """Verify Played With captures clueStep before mutating revealedClues and tracks duplicate guesses in its engine and minified bundle."""
        engine_rel = "src/engines/played_with.js"
        min_rel = "games/engines/played_with.min.js"
        with open(os.path.join(REPO_ROOT, engine_rel), encoding="utf-8") as f:
            content = f.read()

        submit_guess_idx = content.find("async function submitGuess()")
        self.assertNotEqual(
            submit_guess_idx,
            -1,
            f"{engine_rel} missing async function submitGuess()",
        )
        submit_guess_body = content[submit_guess_idx:]

        clue_step_idx = submit_guess_body.find("const clueStep = revealedClues.length")
        win_mutate_idx = submit_guess_body.find("revealedClues = [0, 1, 2, 3, 4]")
        wrong_mutate_idx = submit_guess_body.find("revealedClues.push(nextClue)")
        self.assertNotEqual(
            clue_step_idx,
            -1,
            f"{engine_rel} must capture const clueStep = revealedClues.length before mutating revealedClues",
        )
        self.assertNotEqual(win_mutate_idx, -1, f"{engine_rel} missing win revealedClues mutation")
        self.assertNotEqual(
            wrong_mutate_idx, -1, f"{engine_rel} missing wrong revealedClues mutation"
        )
        self.assertLess(
            clue_step_idx,
            win_mutate_idx,
            f"{engine_rel} must capture clueStep before winning revealedClues mutation",
        )
        self.assertLess(
            clue_step_idx,
            wrong_mutate_idx,
            f"{engine_rel} must capture clueStep before wrong-guess revealedClues mutation",
        )

        guess_calls = [
            raw_args for method, _, raw_args in _iter_track_calls(content) if method == "trackGuess"
        ]
        self.assertGreaterEqual(
            len(guess_calls),
            3,
            f"{engine_rel} must have duplicate, win, and wrong FootyUI.trackGuess calls",
        )

        dup_calls = [c for c in guess_calls if "isDuplicate: true" in c]
        win_calls = [c for c in guess_calls if "isCorrect: true" in c]
        wrong_calls = [
            c for c in guess_calls if "isCorrect: false" in c and "isDuplicate: true" not in c
        ]

        self.assertEqual(
            len(dup_calls),
            1,
            f"{engine_rel} must have 1 duplicate-guess FootyUI.trackGuess call",
        )
        self.assertEqual(len(win_calls), 1, f"{engine_rel} must have 1 winning trackGuess call")
        self.assertEqual(len(wrong_calls), 1, f"{engine_rel} must have 1 wrong trackGuess call")

        for required_field in (
            "isCorrect: false",
            "isDuplicate: true",
            "step: revealedClues.length",
            "target: targetMystery",
            "lives: livesCtrl.get()",
            "score: 0",
            "maxScore: 5",
        ):
            self.assertIn(
                required_field,
                dup_calls[0],
                f"{engine_rel} duplicate trackGuess missing {required_field}",
            )

        self.assertIn(
            "step: clueStep",
            win_calls[0],
            f"{engine_rel} winning trackGuess must pass step: clueStep",
        )
        self.assertNotIn(
            "step: revealedClues.length",
            win_calls[0],
            f"{engine_rel} winning trackGuess must not pass mutated revealedClues.length",
        )
        self.assertIn(
            "step: clueStep",
            wrong_calls[0],
            f"{engine_rel} wrong trackGuess must pass step: clueStep",
        )
        self.assertNotIn(
            "step: revealedClues.length",
            wrong_calls[0],
            f"{engine_rel} wrong trackGuess must not pass mutated revealedClues.length",
        )

        with open(os.path.join(REPO_ROOT, min_rel), encoding="utf-8") as f:
            min_content = f.read()
        self.assertIn(
            "isDuplicate:!0",
            min_content,
            f"{min_rel} must include duplicate-guess tracking",
        )
        self._assert_mode_pages_load_external_engine("played_with")

    def test_linem_up_telemetry_payload_contract(self):
        """Verify Line'm Up emits canonical outcomes, preserves surrender UX/trackGiveUp, and tracks all 3 duplicate-guess branches."""
        engine_rel = "src/engines/linem_up.js"
        min_rel = "games/engines/linem_up.min.js"
        with open(os.path.join(REPO_ROOT, engine_rel), encoding="utf-8") as f:
            content = f.read()

        self.assertNotIn(
            "'giveup'",
            content,
            f"{engine_rel} must not emit non-canonical 'giveup' outcome",
        )
        self.assertNotIn(
            '"giveup"',
            content,
            f'{engine_rel} must not emit non-canonical "giveup" outcome',
        )
        self.assertIn(
            "FootyUI.trackGiveUp(",
            content,
            f"{engine_rel} must preserve FootyUI.trackGiveUp on surrender",
        )
        self.assertIn(
            "endGame(false, true)",
            content,
            f"{engine_rel} surrender handler must pass boolean isSurrender=true to endGame",
        )
        self.assertIn(
            "function endGame(won, isSurrender = false)",
            content,
            f"{engine_rel} endGame must accept boolean isSurrender flag",
        )
        self.assertIsNotNone(
            re.search(
                r"const\s+finalOutcome\s*=\s*isFullWin\s*\?\s*'win'\s*:\s*\(?\s*isPartial\s*\?\s*'partial'\s*:\s*'loss'\s*\)?;",
                content,
            ),
            f"{engine_rel} endGame must compute canonical finalOutcome ('win' | 'partial' | 'loss')",
        )
        self.assertIsNotNone(
            re.search(
                r"storage\.recordResult\(\s*puzzleNum,\s*isFullWin,\s*score,\s*maxScore,\s*isBackInTime,\s*finalOutcome(?:\s*,|\s*\))",
                content,
            ),
            f"{engine_rel} must persist canonical finalOutcome via storage.recordResult",
        )
        self.assertIsNotNone(
            re.search(
                r"isSurrender\s*\?\s*tr\(\s*'eng_surrendered_title'\s*,\s*'SURRENDERED'\s*\)",
                content,
            ),
            f"{engine_rel} must preserve SURRENDERED modal title via isSurrender and eng_surrendered_title",
        )
        for locale, expected_title in (
            ("en", "SURRENDERED"),
            ("es", "RENDIDO"),
            ("pt", "DESISTIU"),
        ):
            catalog_path = os.path.join(REPO_ROOT, "data", "i18n", f"{locale}.json")
            with open(catalog_path, encoding="utf-8") as fh:
                catalog = json.load(fh)
            self.assertEqual(
                catalog.get("runtime", {}).get("eng_surrendered_title"),
                expected_title,
                f"data/i18n/{locale}.json must define runtime.eng_surrendered_title={expected_title!r}",
            )

        guess_calls = [
            raw_args for method, _, raw_args in _iter_track_calls(content) if method == "trackGuess"
        ]
        dup_calls = [c for c in guess_calls if "isDuplicate: true" in c and "isCorrect: false" in c]
        self.assertGreaterEqual(
            len(dup_calls),
            3,
            f"{engine_rel} must emit FootyUI.trackGuess with isCorrect: false and isDuplicate: true in all 3 duplicate branches",
        )

        with open(os.path.join(REPO_ROOT, min_rel), encoding="utf-8") as f:
            min_content = f.read()
        self.assertNotIn("'giveup'", min_content, f"{min_rel} must not contain 'giveup'")
        self.assertNotIn('"giveup"', min_content, f'{min_rel} must not contain "giveup"')
        self.assertGreaterEqual(
            min_content.count("isDuplicate:!0"),
            3,
            f"{min_rel} must include all 3 duplicate-guess trackGuess calls",
        )
        self._assert_mode_pages_load_external_engine("linem_up")

    def test_this_and_that_telemetry_payload_contract(self):
        """Verify This and That uses canonical trackHint keys and tracks duplicate guesses in its engine and minified bundle."""
        engine_rel = "src/engines/this_and_that.js"
        min_rel = "games/engines/this_and_that.min.js"
        with open(os.path.join(REPO_ROOT, engine_rel), encoding="utf-8") as f:
            content = f.read()

        hint_calls = [
            raw_args for method, _, raw_args in _iter_track_calls(content) if method == "trackHint"
        ]
        self.assertEqual(
            len(hint_calls),
            2,
            f"{engine_rel} must have exactly 2 FootyUI.trackHint calls (card_hint and manual_reveal)",
        )

        seen_hint_types = set()
        for raw_args in hint_calls:
            m = re.search(r"hintType:\s*['\"]([^'\"]+)['\"]", raw_args)
            hint_type = m.group(1) if m else ""
            expected_lives = (
                "lives: remainingLives"
                if hint_type == "manual_reveal"
                else "lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES"
            )
            for canonical_key in (
                "step: index + 1",
                "target: name",
                expected_lives,
                "hintType:",
            ):
                self.assertIn(
                    canonical_key,
                    raw_args,
                    f"{engine_rel} FootyUI.trackHint missing canonical key {canonical_key!r}: {raw_args!r}",
                )
            self.assertIsNone(
                re.search(r"\b(?:index\s*(?:,|:|\})|player\s*:|type\s*:)", raw_args),
                f"{engine_rel} FootyUI.trackHint must not pass legacy index/player/type keys: {raw_args!r}",
            )
            if hint_type:
                seen_hint_types.add(hint_type)

        self.assertEqual(
            seen_hint_types,
            {"card_hint", "manual_reveal"},
            f"{engine_rel} must emit both card_hint and manual_reveal hintType values",
        )

        dup_guess_calls = [
            raw_args
            for method, _, raw_args in _iter_track_calls(content)
            if method == "trackGuess"
            and "isDuplicate: true" in raw_args
            and "isCorrect: false" in raw_args
        ]
        self.assertGreaterEqual(
            len(dup_guess_calls),
            1,
            f"{engine_rel} must emit FootyUI.trackGuess with isDuplicate: true and isCorrect: false",
        )

        with open(os.path.join(REPO_ROOT, min_rel), encoding="utf-8") as f:
            min_content = f.read()
        self.assertIn("card_hint", min_content, f"{min_rel} missing card_hint hintType")
        self.assertIn("manual_reveal", min_content, f"{min_rel} missing manual_reveal hintType")
        self.assertIn("isDuplicate:!0", min_content, f"{min_rel} missing duplicate-guess tracking")
        self._assert_mode_pages_load_external_engine("this_and_that")

    def test_telemetry_callers_hint_var_and_skip_contracts(self):
        """Verify this_and_that trackHint keys, handleVarApproved 'var' reason, and trackSkip puzzleNum."""
        # 1. src/engines/this_and_that.js: both trackHint calls pass step, target, hintType, hintText
        tat_path = os.path.join(REPO_ROOT, "src", "engines", "this_and_that.js")
        with open(tat_path, encoding="utf-8") as f:
            tat_content = f.read()

        tat_hint_calls = [
            (line_no, raw_args)
            for method, line_no, raw_args in _iter_track_calls(tat_content)
            if method == "trackHint"
        ]
        self.assertEqual(
            len(tat_hint_calls),
            2,
            f"Expected 2 FootyUI.trackHint calls in src/engines/this_and_that.js, found {len(tat_hint_calls)}",
        )
        hint_types = set()
        for line_no, raw_args in tat_hint_calls:
            self.assertIn("step: index + 1", raw_args, f"this_and_that:{line_no} missing step")
            self.assertIn("target: name", raw_args, f"this_and_that:{line_no} missing target")
            self.assertIn("hintText: name", raw_args, f"this_and_that:{line_no} missing hintText")
            self.assertIn("hintType:", raw_args, f"this_and_that:{line_no} missing hintType")
            self.assertNotRegex(
                raw_args,
                r"\b(?:index|player|type)\s*[:,}]",
                f"this_and_that:{line_no} still passes dropped key in trackHint: {raw_args}",
            )
            m = re.search(r"hintType:\s*['\"]([^'\"]+)['\"]", raw_args)
            self.assertIsNotNone(m, f"this_and_that:{line_no} hintType must be a string literal")
            hint_types.add(m.group(1))
        self.assertEqual(hint_types, {"card_hint", "manual_reveal"})

        # 2. All handleVarApproved handlers across src/engines/ and games/footy-top10-engine.js pass 'var'
        var_handler_files = [
            "src/engines/anyone_but.js",
            "src/engines/this_and_that.js",
            "src/engines/passport_fc.js",
            "src/engines/player_chain.js",
            "games/footy-top10-engine.js",
        ]
        var_fn_re = re.compile(r"function\s+handleVarApproved\s*\([^)]*\)\s*\{")
        for rel_path in var_handler_files:
            with open(os.path.join(REPO_ROOT, rel_path), encoding="utf-8") as f:
                content = f.read()
            match = var_fn_re.search(content)
            self.assertIsNotNone(match, f"{rel_path} missing handleVarApproved function")
            brace_start = match.end() - 1
            depth = 0
            fn_body = None
            for idx in range(brace_start, len(content)):
                ch = content[idx]
                if ch == "{":
                    depth += 1
                elif ch == "}":
                    depth -= 1
                    if depth == 0:
                        fn_body = content[brace_start : idx + 1]
                        break
            self.assertIsNotNone(fn_body, f"{rel_path} handleVarApproved has unbalanced braces")
            self.assertIn(
                "livesCtrl.add(1, 'var')",
                fn_body,
                f"{rel_path} handleVarApproved must call livesCtrl.add(1, 'var')",
            )

        # 3. played_with and teammates trackSkip pass puzzleNum, not puzzle: puzzleNum
        for rel_path in (
            "src/engines/played_with.js",
            "src/engines/teammates.js",
        ):
            with open(os.path.join(REPO_ROOT, rel_path), encoding="utf-8") as f:
                content = f.read()
            skip_calls = [
                (line_no, raw_args)
                for method, line_no, raw_args in _iter_track_calls(content)
                if method == "trackSkip"
            ]
            self.assertGreaterEqual(len(skip_calls), 1, f"{rel_path} missing FootyUI.trackSkip")
            for line_no, raw_args in skip_calls:
                self.assertNotIn(
                    "puzzle:",
                    raw_args,
                    f"{rel_path}:{line_no} trackSkip must not pass dropped 'puzzle:' key",
                )
                self.assertIn(
                    "puzzleNum",
                    raw_args,
                    f"{rel_path}:{line_no} trackSkip must pass puzzleNum",
                )

    def test_more_or_less_runtime_and_analytics_contract(self):
        """Verify src/engines/more_or_less.js aligns with FootyStorage, FootyModal, FootyUI.share, and FootyUI.trackGuess."""
        rel_path = "src/engines/more_or_less.js"
        with open(os.path.join(REPO_ROOT, rel_path), encoding="utf-8") as f:
            content = f.read()

        # No orphan game_complete or missing FootyUI.FootyShare namespace
        self.assertNotIn("game_complete", content)
        self.assertNotIn("FootyShare", content)

        # Partial finishes must not be stored as won: survived
        self.assertIn("const won = outcome === 'win';", content)
        self.assertIn("const isPartial = outcome === 'partial';", content)
        self.assertIn("storage.recordResult(puzzleNum, won,", content)
        self.assertNotIn("storage.recordResult(puzzleNum, survived,", content)
        self.assertNotIn("won: survived", content)

        # trackGuess must run after livesCtrl.loseLife() and roundResults.push(...) with full fields
        lose_idx = content.index("livesCtrl.loseLife();")
        push_idx = content.index("roundResults.push({")
        track_idx = content.index("FootyUI.trackGuess({")
        self.assertGreater(
            track_idx,
            lose_idx,
            "FootyUI.trackGuess must run after livesCtrl.loseLife()",
        )
        self.assertGreater(
            track_idx,
            push_idx,
            "FootyUI.trackGuess must run after roundResults.push(...)",
        )
        guess_calls = [
            (line_no, raw_args)
            for method, line_no, raw_args in _iter_track_calls(content)
            if method == "trackGuess"
        ]
        self.assertEqual(len(guess_calls), 1)
        _, guess_args = guess_calls[0]
        for expected_key in (
            "guess:",
            "isCorrect",
            "step:",
            "target:",
            "lives:",
            "score:",
            "maxScore:",
            "puzzleNum",
        ):
            self.assertIn(
                expected_key,
                guess_args,
                f"{rel_path} trackGuess payload missing {expected_key}",
            )

        # Shared buildShareOpts, Back-in-Time links, and FootyUI.share inline surface
        self.assertIn("function buildShareOpts()", content)
        self.assertIn("customEmojiGrid", content)
        self.assertIn("initialLives: INITIAL_LIVES", content)
        self.assertIn(
            "FootyUI.buildBackInTimeLinks(GAME_ID, maxBackDays, storage, puzzleNum)", content
        )
        self.assertIn("backInTimeLinks,", content)
        self.assertNotIn("shareText:", content)
        self.assertIn(
            "FootyUI.share({ ...buildShareOpts(), shareSurface: 'inline_summary' })",
            content,
        )

    def test_modal_game_end_daily_completed_and_cross_game_returning_player(self):
        """Verify modal.js emits daily_completed and cross-game is_returning_player on game_end."""
        for rel_path in ("src/footy-ui/js/modal.js", "games/footy-ui.js"):
            with open(os.path.join(REPO_ROOT, rel_path), encoding="utf-8") as f:
                content = f.read()

            match = re.search(
                r"if\s*\(\s*!isRestore\s*&&\s*!hasTrackedGameEnd\s*\)\s*\{([\s\S]*?)trackEvent\(\s*'game_end'\s*,\s*\{([\s\S]*?)\}\s*\);",
                content,
            )
            self.assertIsNotNone(match, f"{rel_path} missing game_end tracking block")
            pre_block, payload_block = match.group(1), match.group(2)

            self.assertIn(
                "FootyDailyProgress.getSnapshot",
                pre_block,
                f"{rel_path} must compute FootyDailyProgress.getSnapshot before game_end",
            )
            self.assertIn(
                "GAMES_REGISTRY",
                pre_block,
                f"{rel_path} must sum plays across live GAMES_REGISTRY entries for is_returning_player",
            )
            self.assertIn(
                "new FootyStorage(",
                pre_block,
                f"{rel_path} must read FootyStorage per live game",
            )
            self.assertIn(
                "daily_completed:",
                payload_block,
                f"{rel_path} game_end payload missing daily_completed",
            )
            self.assertIn(
                "is_returning_player:",
                payload_block,
                f"{rel_path} game_end payload missing is_returning_player",
            )
            for key in (
                "first_visit_date:",
                "days_since_last_visit:",
                "is_returning_day:",
                "arcade_streak:",
                "session_games_completed:",
            ):
                self.assertIn(
                    key,
                    payload_block,
                    f"{rel_path} game_end payload missing {key}",
                )
            for storage_key in (
                "footy_v2_first_visit_date",
                "footy_v2_last_visit_date",
                "fa_session_games_completed",
            ):
                self.assertIn(
                    storage_key,
                    pre_block,
                    f"{rel_path} game_end block missing retention storage key {storage_key}",
                )

    def test_more_or_less_game_start_preconsent_session_storage_and_archive_day0_guard(self):
        """Verify detectGameStart uses #btn-more/#btn-less, preConsentQueue persists in sessionStorage, and days_ago<=0 skips archive_replay_click."""
        for rel_path in ("src/footy-ui/js/gameplay-boot.js", "games/footy-ui.js"):
            with open(os.path.join(REPO_ROOT, rel_path), encoding="utf-8") as f:
                content = f.read()

            self.assertIn(
                "#btn-more, #btn-less",
                content,
                f"{rel_path} detectGameStart must trigger on #btn-more, #btn-less clicks",
            )
            self.assertNotIn(
                'button[onclick*="reveal"]',
                content,
                f'{rel_path} must remove dead button[onclick*="reveal"] selector',
            )

        for rel_path in ("src/footy-ui/js/analytics.js", "games/footy-ui.js"):
            with open(os.path.join(REPO_ROOT, rel_path), encoding="utf-8") as f:
                content = f.read()

            self.assertNotIn(
                'button[onclick*="reveal"]',
                content,
                f'{rel_path} must remove dead button[onclick*="reveal"] selector',
            )
            self.assertIn(
                "fa_pre_consent_queue",
                content,
                f"{rel_path} must persist preConsentQueue in sessionStorage",
            )

        for rel_path in ("src/footy-ui/js/delegated-analytics.js", "games/footy-ui.js"):
            with open(os.path.join(REPO_ROOT, rel_path), encoding="utf-8") as f:
                content = f.read()

            self.assertRegex(
                content,
                r"if\s*\(\s*daysAgo\s*<=\s*0\s*\)\s*return;",
                f"{rel_path} must skip archive_replay_click when resolveHeaderArchiveDaysAgo returns 0",
            )

    def test_var_decision_logged_after_on_var_accepted(self):
        """Verify var.js holds side-effect events during opts.onVarAccepted, emits var_decision before flushing them, and emits var_error on technical errors."""
        for rel_path in ("src/footy-ui/js/var.js", "games/footy-ui.js"):
            with open(os.path.join(REPO_ROOT, rel_path), encoding="utf-8") as f:
                content = f.read()

            start_idx = content.index("function startVarReview(")
            render_idx = content.index("function renderDecision(", start_idx)
            error_idx = content.index("trackEvent('var_error'", render_idx)
            decision_idx = content.index("trackEvent('var_decision'", start_idx)
            hold_idx = content.index("withEventHold(", render_idx)
            callback_idx = content.index("opts.onVarAccepted(result)", hold_idx)

            self.assertLess(
                hold_idx,
                callback_idx,
                f"{rel_path} must wrap opts.onVarAccepted(result) in withEventHold()",
            )
            self.assertGreater(
                error_idx,
                render_idx,
                f"{rel_path} must emit var_error for technical errors and rate limits",
            )
            # Ensure no second premature trackEvent('var_decision' exists inside startVarReview
            next_decision_idx = content.find("trackEvent('var_decision'", decision_idx + 1)
            end_of_var_fn = content.find("\nexport function ", start_idx + 1)
            if end_of_var_fn == -1:
                end_of_var_fn = content.find("function FootyWrongGuesses(", start_idx + 1)
            if next_decision_idx != -1 and end_of_var_fn != -1:
                self.assertGreater(
                    next_decision_idx,
                    end_of_var_fn,
                    f"{rel_path} must not emit duplicate var_decision calls inside startVarReview",
                )

            decision_slice = content[max(render_idx, decision_idx - 500) : decision_idx + 200]
            self.assertIn(
                "isCorrect: clientAccepted",
                decision_slice,
                f"{rel_path} var_decision must pass isCorrect: clientAccepted",
            )
            self.assertIn(
                "rejectedByClient",
                decision_slice,
                f"{rel_path} var_decision must include client rejection context when rejectedByClient is true",
            )

    def test_engine_manual_reveal_lives_and_more_or_less_give_up_target(self):
        """Verify this_and_that manual_reveal logs post-decrement lives and more_or_less give_up includes challenger target."""
        # 1. this_and_that.js manual_reveal post-decrement lives before livesCtrl.lose()
        with open(
            os.path.join(REPO_ROOT, "src", "engines", "this_and_that.js"), encoding="utf-8"
        ) as f:
            tat = f.read()
        hint_match = re.search(
            r"FootyUI\.trackHint\(\s*\{[^}]*hintType:\s*['\"]manual_reveal['\"][^}]*\}\s*\)",
            tat,
            re.DOTALL,
        )
        self.assertIsNotNone(hint_match, "this_and_that.js missing manual_reveal trackHint call")
        self.assertNotIn(
            "livesCtrl.get()",
            hint_match.group(0),
            "this_and_that.js manual_reveal trackHint must not pass pre-decrement livesCtrl.get()",
        )
        tat_before = tat[max(0, hint_match.start() - 300) : hint_match.start()]
        self.assertIn(
            "Math.max(0, livesCtrl.get() - 1)",
            tat_before,
            "this_and_that.js must compute post-decrement lives before manual_reveal trackHint",
        )
        tat_after = tat[hint_match.end() : hint_match.end() + 250]
        self.assertIn(
            "livesCtrl.lose()",
            tat_after,
            "this_and_that.js must call livesCtrl.lose() after manual_reveal trackHint",
        )

        # 2. more_or_less.js trackGiveUp includes current challenger target
        with open(
            os.path.join(REPO_ROOT, "src", "engines", "more_or_less.js"), encoding="utf-8"
        ) as f:
            mol = f.read()
        mol_giveups = [raw for m, _, raw in _iter_track_calls(mol) if m == "trackGiveUp"]
        self.assertEqual(len(mol_giveups), 1, "more_or_less.js should have 1 trackGiveUp call")
        self.assertIn(
            "target:",
            mol_giveups[0],
            "more_or_less.js trackGiveUp must include target for active challenger",
        )
        self.assertIn(
            "chain[currentRoundIdx + 1]?.name",
            mol_giveups[0],
            "more_or_less.js trackGiveUp target must match current round challenger",
        )

    def test_four_engines_standardized_telemetry_fields(self):
        """Verify linem_up, played_with, teammates, and footy-top10-engine populate standardized telemetry fields."""
        # 1. src/engines/linem_up.js
        with open(os.path.join(REPO_ROOT, "src/engines/linem_up.js"), encoding="utf-8") as f:
            lu = f.read()
        lu_hints = [raw for m, _, raw in _iter_track_calls(lu) if m == "trackHint"]
        self.assertEqual(len(lu_hints), 1)
        for key in ("hintType:", "hintText:", "step:"):
            self.assertIn(key, lu_hints[0], f"linem_up trackHint missing {key}")

        lu_giveups = [raw for m, _, raw in _iter_track_calls(lu) if m == "trackGiveUp"]
        self.assertEqual(len(lu_giveups), 1)
        for key in ("step:", "target:"):
            self.assertIn(key, lu_giveups[0], f"linem_up trackGiveUp missing {key}")

        lu_guesses = [raw for m, _, raw in _iter_track_calls(lu) if m == "trackGuess"]
        self.assertEqual(len(lu_guesses), 5)
        for idx, raw in enumerate(lu_guesses, 1):
            self.assertIn("step:", raw, f"linem_up trackGuess #{idx} missing step:")
        for dup_reason in ("'already_solved'", "'already_visible'", "'already_wrong'"):
            self.assertTrue(
                any(dup_reason in raw and "extraDetails:" in raw for raw in lu_guesses),
                f"linem_up duplicate trackGuess missing extraDetails {dup_reason}",
            )

        with open(os.path.join(REPO_ROOT, "games/engines/linem_up.min.js"), encoding="utf-8") as f:
            lu_min = f.read()
        for token in ("slot_hint", "already_solved", "already_visible", "already_wrong"):
            self.assertIn(token, lu_min, f"linem_up.min.js missing {token}")

        # 2. src/engines/played_with.js
        with open(os.path.join(REPO_ROOT, "src/engines/played_with.js"), encoding="utf-8") as f:
            pw = f.read()
        pw_hints = [raw for m, _, raw in _iter_track_calls(pw) if m == "trackHint"]
        matches_hint = [raw for raw in pw_hints if "matches_together" in raw]
        self.assertEqual(len(matches_hint), 1, "played_with missing matches_together trackHint")
        for key in ("hintType: 'matches_together'", "hintText:", "lives:"):
            self.assertIn(key, matches_hint[0], f"played_with matches_together hint missing {key}")

        pw_skips = [raw for m, _, raw in _iter_track_calls(pw) if m == "trackSkip"]
        self.assertEqual(len(pw_skips), 1)
        for key in ("target:", "score:", "lives:"):
            self.assertIn(key, pw_skips[0], f"played_with trackSkip missing {key}")

        with open(
            os.path.join(REPO_ROOT, "games/engines/played_with.min.js"), encoding="utf-8"
        ) as f:
            pw_min = f.read()
        self.assertIn("matches_together", pw_min, "played_with.min.js missing matches_together")

        # 3. src/engines/teammates.js
        with open(os.path.join(REPO_ROOT, "src/engines/teammates.js"), encoding="utf-8") as f:
            tm = f.read()
        tm_hints = [raw for m, _, raw in _iter_track_calls(tm) if m == "trackHint"]
        self.assertEqual(len(tm_hints), 2)
        for raw in tm_hints:
            self.assertIn("hintText:", raw, f"teammates trackHint missing hintText: {raw}")

        # 4. games/footy-top10-engine.js
        with open(os.path.join(REPO_ROOT, "games/footy-top10-engine.js"), encoding="utf-8") as f:
            t10 = f.read()
        t10_guesses = [raw for m, _, raw in _iter_track_calls(t10) if m == "trackGuess"]
        self.assertEqual(len(t10_guesses), 3)
        for idx, raw in enumerate(t10_guesses, 1):
            for key in ("step:", "target:"):
                self.assertIn(key, raw, f"footy-top10-engine trackGuess #{idx} missing {key}")

        t10_giveups = [raw for m, _, raw in _iter_track_calls(t10) if m == "trackGiveUp"]
        self.assertEqual(len(t10_giveups), 1)
        for key in ("step:", "target:"):
            self.assertIn(key, t10_giveups[0], f"footy-top10-engine trackGiveUp missing {key}")

    def test_cross_layer_analytics_schema_parity(self):
        """Assert every trackEvent key emitted in src/footy-ui/js/*.js, games/footy-lobby.js, games/footy-league-mode.js, and games/footy-pass-and-play.js is forwarded by analytics.js and handled by google-apps-script.js."""
        ui_js_dir = os.path.join(REPO_ROOT, "src", "footy-ui", "js")
        emitter_sources = {}
        for fname in sorted(os.listdir(ui_js_dir)):
            if not fname.endswith(".js"):
                continue
            with open(os.path.join(ui_js_dir, fname), encoding="utf-8") as f:
                emitter_sources[f"src/footy-ui/js/{fname}"] = f.read()

        for extra_rel in (
            "games/footy-lobby.js",
            "games/footy-league-mode.js",
            "games/footy-pass-and-play.js",
        ):
            with open(os.path.join(REPO_ROOT, extra_rel), encoding="utf-8") as f:
                emitter_sources[extra_rel] = f.read()

        analytics_source = emitter_sources["src/footy-ui/js/analytics.js"]
        with open(os.path.join(REPO_ROOT, "google-apps-script.js"), encoding="utf-8") as f:
            gas_source = f.read()

        emitted_keys, missing_in_analytics, missing_in_gas = _check_analytics_schema_parity(
            emitter_sources, analytics_source, gas_source
        )

        # Sanity-check that key recently fixed fields (including lobby optional-chained calls) were discovered
        for expected_emitted in (
            "setting",
            "value",
            "entry_source",
            "puzzleNum",
            "is_auto_open",
            "duration_ms",
            "league_id",
            "challenge_result",
            "sort_rank",
            "share_surface",
            "shareChannel",
            "shareUrl",
            "daily_completed",
            "streak",
        ):
            self.assertIn(
                expected_emitted,
                emitted_keys,
                f"Parity scanner failed to detect emitted key {expected_emitted!r}",
            )

        for expected_lobby_key in (
            "sort_rank",
            "card_status",
            "to_game",
            "setting",
            "value",
            "daily_completed",
        ):
            self.assertIn(
                "games/footy-lobby.js",
                emitted_keys.get(expected_lobby_key, set()),
                f"Parity scanner failed to detect {expected_lobby_key!r} from games/footy-lobby.js",
            )

        for expected_scorecard_key in (
            "share_surface",
            "shareChannel",
            "shareUrl",
            "daily_completed",
            "streak",
        ):
            self.assertIn(
                "src/footy-ui/js/daily-scorecard-share.js",
                emitted_keys.get(expected_scorecard_key, set()),
                f"Parity scanner failed to detect {expected_scorecard_key!r} from src/footy-ui/js/daily-scorecard-share.js",
            )

        for expected_league_key in ("league_id", "method", "to_game", "extraDetails"):
            self.assertIn(
                "games/footy-league-mode.js",
                emitted_keys.get(expected_league_key, set()),
                f"Parity scanner failed to detect {expected_league_key!r} from games/footy-league-mode.js",
            )

        for expected_pnp_key in (
            "game_id",
            "league_pack",
            "lives_per_player",
            "winner",
            "p1_score",
            "p2_score",
            "reason",
            "round_number",
            "puzzle_num",
            "shot_clock_seconds",
            "tie_breaker",
            "from_game",
            "to_game",
            "lives",
        ):
            self.assertIn(
                "games/footy-pass-and-play.js",
                emitted_keys.get(expected_pnp_key, set()),
                f"Parity scanner failed to detect {expected_pnp_key!r} from games/footy-pass-and-play.js",
            )

        self.assertEqual(
            GA4_ONLY_CLIENT_EVENT_KEYS,
            frozenset(),
            f"GA4_ONLY_CLIENT_EVENT_KEYS must have zero exempted EXTRA_EVENT_KEYS: {GA4_ONLY_CLIENT_EVENT_KEYS}",
        )
        self.assertEqual(
            missing_in_analytics,
            {},
            f"Emitted event keys missing from src/footy-ui/js/analytics.js: {missing_in_analytics}",
        )
        self.assertEqual(
            missing_in_gas,
            {},
            f"Emitted event keys missing from google-apps-script.js buildEventsRow: {missing_in_gas}",
        )

        # Assert every EXTRA_EVENT_KEYS entry maps in both buildEventsRow and ensureEventsHeaders
        extra_keys_match = re.search(
            r"const\s+EXTRA_EVENT_KEYS\s*=\s*['\"]([^'\"]+)['\"]\.split\(\s*['\"],['\"]\s*\)",
            analytics_source,
        )
        self.assertIsNotNone(extra_keys_match, "Could not locate EXTRA_EVENT_KEYS in analytics.js")
        extra_event_keys = [k.strip() for k in extra_keys_match.group(1).split(",") if k.strip()]
        gas_handled_keys = _extract_gas_handled_keys(gas_source)
        ensure_match = re.search(r"\bfunction\s+ensureEventsHeaders\s*\([^)]*\)\s*\{", gas_source)
        self.assertIsNotNone(
            ensure_match, "Could not locate ensureEventsHeaders in google-apps-script.js"
        )
        ensure_body = _extract_balanced_brace_block(gas_source, ensure_match.end() - 1) or ""
        missing_extra_in_row = [k for k in extra_event_keys if k not in gas_handled_keys]
        missing_extra_in_headers = [
            k
            for k in extra_event_keys
            if f"'{k}'" not in ensure_body and f"'{k.replace('_', ' ')}'" not in ensure_body
        ]
        self.assertEqual(
            missing_extra_in_row,
            [],
            f"EXTRA_EVENT_KEYS entries missing from buildEventsRow: {missing_extra_in_row}",
        )
        self.assertEqual(
            missing_extra_in_headers,
            [],
            f"EXTRA_EVENT_KEYS entries missing from ensureEventsHeaders: {missing_extra_in_headers}",
        )

        # Negative / mutation verification: a simulated emitter key (including optional-chained calls)
        # missing from analytics.js or GAS must fail parity
        simulated_sources = {
            "src/footy-ui/js/simulated_emitter.js": (
                "export function fire() {\n"
                "  trackEvent('simulated_event', { unmapped_metric: 42, useBeacon: true, keepalive: true });\n"
                "}\n"
            ),
            "games/simulated_lobby.js": (
                "function share() {\n"
                "  FootyUI.trackEvent?.('daily_scorecard_share', { unmapped_optional_metric: 3 });\n"
                "}\n"
            ),
        }
        _, sim_missing_analytics, sim_missing_gas = _check_analytics_schema_parity(
            simulated_sources, analytics_source, gas_source
        )
        self.assertIn(
            "unmapped_metric",
            sim_missing_analytics,
            "Parity check must flag simulated emitter key missing from analytics.js",
        )
        self.assertIn(
            "unmapped_metric",
            sim_missing_gas,
            "Parity check must flag simulated emitter key missing from google-apps-script.js",
        )
        self.assertIn(
            "unmapped_optional_metric",
            sim_missing_analytics,
            "Parity check must flag optional-chained stripped key missing from analytics.js",
        )
        self.assertIn(
            "unmapped_optional_metric",
            sim_missing_gas,
            "Parity check must flag optional-chained stripped key missing from google-apps-script.js",
        )
        self.assertNotIn("useBeacon", sim_missing_analytics)
        self.assertNotIn("keepalive", sim_missing_analytics)
        self.assertNotIn("useBeacon", sim_missing_gas)
        self.assertNotIn("keepalive", sim_missing_gas)

    def test_league_mode_metadata_deferred_page_view_onboarding_and_delegated_ctas(self):
        """Regression tests for EN/ES League x Mode metadata, deferred page_view, auto-HTP, canonical hub CTAs, and suggestion dedup."""
        node_script = r"""
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = process.env.REPO_ROOT;
const FOOTY_UI_SRC = fs.readFileSync(path.join(ROOT, 'games/footy-ui.js'), 'utf8');
const FOOTY_SHELL_SRC = fs.readFileSync(path.join(ROOT, 'games/footy-shell.js'), 'utf8');
const FOOTY_LEAGUE_SRC = fs.readFileSync(path.join(ROOT, 'games/footy-league-mode.js'), 'utf8');

function makeClassList(initial = []) {
  const set = new Set(initial);
  return {
    add: (...cs) => cs.forEach((c) => set.add(c)),
    remove: (...cs) => cs.forEach((c) => set.delete(c)),
    contains: (c) => set.has(c),
    toggle: (c, force) => {
      if (force === undefined) return set.has(c) ? (set.delete(c), false) : (set.add(c), true);
      if (force) set.add(c); else set.delete(c);
      return Boolean(force);
    },
  };
}

function makeEl(tag, opts = {}) {
  const attrs = Object.assign({}, opts.attrs || {});
  const listeners = {};
  const el = {
    tagName: tag.toUpperCase(),
    id: opts.id || '',
    className: opts.className || '',
    classList: makeClassList(opts.classes || (opts.className ? opts.className.split(/\s+/).filter(Boolean) : [])),
    dataset: Object.assign({}, opts.dataset || {}),
    children: [],
    parentNode: null,
    nextSibling: null,
    style: { setProperty() {} },
    innerHTML: '',
    textContent: opts.textContent || '',
    firstElementChild: null,
    getAttribute: (k) => (Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null),
    setAttribute: (k, v) => { attrs[k] = String(v); },
    hasAttribute: (k) => Object.prototype.hasOwnProperty.call(attrs, k),
    removeAttribute: (k) => { delete attrs[k]; },
    addEventListener: (ev, fn) => { (listeners[ev] ||= []).push(fn); },
    removeEventListener: (ev, fn) => {
      if (!listeners[ev]) return;
      listeners[ev] = listeners[ev].filter((f) => f !== fn);
    },
    dispatchEvent: (ev, evtObj = {}) => {
      (listeners[ev] || []).forEach((fn) => fn(Object.assign({ type: ev, target: el }, evtObj)));
    },
    appendChild(child) {
      child.parentNode = this;
      if (this.children.length) this.children[this.children.length - 1].nextSibling = child;
      this.children.push(child);
      if (!this.firstElementChild) this.firstElementChild = child;
      return child;
    },
    insertBefore(newNode, refNode) {
      newNode.parentNode = this;
      const idx = refNode ? this.children.indexOf(refNode) : -1;
      if (idx === -1) return this.appendChild(newNode);
      this.children.splice(idx, 0, newNode);
      newNode.nextSibling = refNode;
      if (idx > 0) this.children[idx - 1].nextSibling = newNode;
      return newNode;
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    closest(sel) {
      if (sel === 'a[href]' && this.tagName === 'A' && (this.getAttribute('href') || this.href)) return this;
      return null;
    },
    matches(sel) {
      if (sel === '.fa-suggestion-card') return this.classList.contains('fa-suggestion-card');
      return false;
    },
    focus() {},
  };
  if (opts.href) el.href = opts.href;
  return el;
}

function createEnv({ url, bodyAttrs = {}, loadLeagueMode = false, useShell = false, withHeaderAndModal = false }) {
  const u = new URL(url);
  const store = new Map([['playmaker_cookie_consent', 'granted']]);
  const sess = new Map();
  const makeStorage = (m) => ({
    get length() { return m.size; },
    key: (i) => Array.from(m.keys())[i] || null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  });

  const elementsById = new Map([['fa-feedback-modal', makeEl('div', { id: 'fa-feedback-modal' })]]);
  const body = makeEl('body', { attrs: bodyAttrs });
  const docListeners = {};
  const rafQueue = [];

  if (withHeaderAndModal) {
    const header = makeEl('header');
    const controls = makeEl('div');
    const htpBtn = makeEl('button', { id: 'how-to-play-btn' });
    controls.appendChild(htpBtn);
    header.appendChild(controls);
    body.appendChild(header);
    elementsById.set('how-to-play-btn', htpBtn);

    const htpModal = makeEl('div', { id: 'how-to-play-modal', classes: ['hidden'] });
    const card = makeEl('div');
    const title = makeEl('h2', { id: 'how-to-play-title' });
    const cta = makeEl('button', { id: 'close-how-to-play-btn2' });
    card.appendChild(title);
    card.appendChild(cta);
    card.querySelector = (s) => (s === '#close-how-to-play-btn2' ? cta : s === '#how-to-play-title' ? title : null);
    htpModal.appendChild(card);
    const guessPanel = makeEl('div', { id: 'fa-guess-panel' });
    body.appendChild(guessPanel);
    elementsById.set('fa-guess-panel', guessPanel);
    body.appendChild(htpModal);
    elementsById.set('how-to-play-modal', htpModal);
    elementsById.set('close-how-to-play-btn2', cta);
  }

  const document = {
    readyState: 'loading',
    documentElement: { lang: u.pathname.startsWith('/es/') ? 'es' : 'en', style: { setProperty() {} }, classList: makeClassList(), setAttribute() {} },
    body,
    head: makeEl('head'),
    referrer: '',
    getElementById: (id) => {
      if (elementsById.has(id)) return elementsById.get(id);
      const find = (node) => {
        for (const ch of node.children || []) {
          if (ch.id === id) return ch;
          const r = find(ch);
          if (r) return r;
        }
        return null;
      };
      return find(body);
    },
    createElement: (tag) => makeEl(tag),
    querySelector: (sel) => (sel === 'header' ? body.children.find((c) => c.tagName === 'HEADER') || null : null),
    querySelectorAll: () => [],
    addEventListener: (ev, fn) => { (docListeners[ev] ||= []).push(fn); },
    removeEventListener: (ev, fn) => {
      if (!docListeners[ev]) return;
      docListeners[ev] = docListeners[ev].filter((f) => f !== fn);
    },
  };

  const fetchCalls = [];
  const beaconCalls = [];
  const gtagCalls = [];

  const sandbox = {
    URL,
    URLSearchParams,
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    WeakMap,
    RegExp,
    Error,
    Promise,
    parseInt,
    parseFloat,
    isNaN,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout: (fn, ms) => {
      if (ms === 5000 && typeof fn === 'function') {
        fn();
        return null;
      }
      return setTimeout(fn, ms);
    },
    clearTimeout,
    console: { log() {}, warn() {}, error() {}, debug() {} },
    localStorage: makeStorage(store),
    sessionStorage: makeStorage(sess),
    navigator: {
      sendBeacon: (targetUrl, bodyStr) => {
        const parsed = JSON.parse(bodyStr);
        if (parsed && parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
          parsed.events.forEach((ev) => beaconCalls.push({ url: targetUrl, body: ev }));
        } else {
          beaconCalls.push({ url: targetUrl, body: parsed });
        }
        return true;
      },
    },
    fetch: (targetUrl, opts) => {
      if (opts && opts.body) {
        const parsed = JSON.parse(opts.body);
        if (parsed && parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
          parsed.events.forEach((ev) => fetchCalls.push({ url: targetUrl, body: ev }));
        } else {
          fetchCalls.push({ url: targetUrl, body: parsed });
        }
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    },
    location: {
      href: u.href,
      origin: u.origin,
      hostname: u.hostname,
      pathname: u.pathname,
      search: u.search,
      hash: u.hash,
      replace() {},
    },
    history: { state: null, replaceState() {} },
    document,
    PUZZLE_NUMBER: 999,
    PUZZLE_ID: 999,
    requestAnimationFrame: (cb) => { rafQueue.push(cb); return rafQueue.length; },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {},
    gtag: (...args) => gtagCalls.push(args),
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  vm.createContext(sandbox);

  if (loadLeagueMode) vm.runInContext(FOOTY_LEAGUE_SRC, sandbox);
  vm.runInContext(useShell ? FOOTY_SHELL_SRC : FOOTY_UI_SRC, sandbox);

  const fireDomReady = () => {
    document.readyState = 'complete';
    (docListeners.DOMContentLoaded || []).forEach((fn) => fn());
  };
  const flushRaf = () => {
    while (rafQueue.length) rafQueue.shift()();
  };

  return { sandbox, document, body, fetchCalls, beaconCalls, gtagCalls, fireDomReady, flushRaf };
}

// 1. EN & ES League x Mode metadata before FootyLeagueMode.active initializes
for (const [routePath, mode, slug, expectedLocale] of [
  ['/leagues/premier-league/top-scorers/', 'top_scorers', 'premier-league', 'en'],
  ['/es/ligas/premier-league/maximos-goleadores/', 'top_scorers', 'premier-league', 'es'],
  ['/leagues/la-liga/top-transfers/', 'top_transfers', 'la-liga', 'en'],
  ['/es/ligas/la-liga/top-fichajes/', 'top_transfers', 'la-liga', 'es'],
  ['/leagues/champions-league/linem-up/', 'linem_up', 'champions-league', 'en'],
  ['/es/ligas/champions-league/once-inicial/', 'linem_up', 'champions-league', 'es'],
  ['/leagues/premier-league/club-connect/', 'club_connect', 'premier-league', 'en'],
  ['/es/ligas/premier-league/conexion-de-clubes/', 'club_connect', 'premier-league', 'es'],
]) {
  const env = createEnv({
    url: `https://playmaker.best${routePath}`,
    bodyAttrs: { 'data-league-mode': mode, 'data-league-slug': slug },
  });
  const meta = env.sandbox.FootyUI.getActiveGameMetadata();
  assert.strictEqual(meta.gameId, mode, `Expected gameId=${mode} for ${routePath}`);
  assert.strictEqual(meta.league_id, slug, `Expected league_id=${slug} for ${routePath}`);
  assert.strictEqual(meta.locale, expectedLocale, `Expected locale=${expectedLocale} for ${routePath}`);
}

// Invalid data-league-mode or data-league-slug must fall back to 'leagues'
{
  const envBadMode = createEnv({
    url: 'https://playmaker.best/leagues/premier-league/unknown/',
    bodyAttrs: { 'data-league-mode': 'not_a_game', 'data-league-slug': 'premier-league' },
  });
  assert.strictEqual(envBadMode.sandbox.FootyUI.getActiveGameMetadata().gameId, 'leagues');
  assert.strictEqual(envBadMode.sandbox.FootyUI.getActiveGameMetadata().league_id, 'premier-league');

  const envHub = createEnv({ url: 'https://playmaker.best/leagues/premier-league/' });
  assert.strictEqual(envHub.sandbox.FootyUI.getActiveGameMetadata().gameId, 'leagues');
  assert.strictEqual(envHub.sandbox.FootyUI.getActiveGameMetadata().league_id, 'premier-league');

  const envIdx = createEnv({ url: 'https://playmaker.best/es/ligas/' });
  assert.strictEqual(envIdx.sandbox.FootyUI.getActiveGameMetadata().gameId, 'leagues');
  assert.strictEqual(envIdx.sandbox.FootyUI.getActiveGameMetadata().league_id, '');
}

// 2. Deferred page_view + authoritative league pack page_view + Stats button + Auto-How-to-Play
for (const [routePath, expectedLocale] of [
  ['/leagues/premier-league/top-scorers/', 'en'],
  ['/es/ligas/premier-league/maximos-goleadores/', 'es'],
]) {
  const env = createEnv({
    url: `https://playmaker.best${routePath}`,
    bodyAttrs: { 'data-league-mode': 'top_scorers', 'data-league-slug': 'premier-league' },
    loadLeagueMode: true,
    withHeaderAndModal: true,
  });
  env.fireDomReady();
  env.flushRaf();

  assert.strictEqual(env.sandbox.FootyLeagueMode.pendingLoad, true, `pendingLoad must be true on ${routePath}`);
  const prematurePv = env.fetchCalls.filter((c) => c.body.eventName === 'page_view');
  assert.strictEqual(prematurePv.length, 0, `Zero premature daily page_view expected on ${routePath}`);
  assert.ok(env.document.getElementById('stats-btn'), `Stats button must mount on ${routePath}`);
  assert.strictEqual(env.sandbox.FootyUI.resolveOnboardingGameId(), 'top_scorers');
  assert.strictEqual(
    env.document.getElementById('how-to-play-modal').classList.contains('hidden'),
    true,
    'HTP modal must wait until league pack finishes loading'
  );

  // Simulate footy-league-mode.js finishing league pack boot
  env.sandbox.PUZZLE_NUMBER = 1;
  env.sandbox.PUZZLE_ID = 'premier-league-2025-26';
  env.sandbox.FootyLeagueMode.active = {
    slug: 'premier-league',
    gameId: 'top_scorers',
    puzzleNum: 1,
    puzzleId: 'premier-league-2025-26',
  };
  env.sandbox.FootyUI.trackEvent('page_view', {
    puzzleNum: 1,
    puzzleId: 'premier-league-2025-26',
    league_id: 'premier-league',
  });
  env.sandbox.FootyUI.initHowToPlay();
  env.flushRaf();

  const pvs = env.fetchCalls.filter((c) => c.body.eventName === 'page_view');
  assert.strictEqual(pvs.length, 1, `Exactly one page_view expected on ${routePath}`);
  assert.strictEqual(pvs[0].body.gameId, 'top_scorers');
  assert.strictEqual(pvs[0].body.puzzleNum, 1);
  assert.strictEqual(pvs[0].body.puzzleId, 'premier-league-2025-26');
  assert.strictEqual(pvs[0].body.league_id, 'premier-league');
  assert.strictEqual(pvs[0].body.locale, expectedLocale);

  assert.strictEqual(
    env.document.getElementById('how-to-play-modal').classList.contains('hidden'),
    true,
    `Blocking HTP modal must stay hidden on first visit for ${routePath}`
  );
  assert.strictEqual(
    env.document.getElementById('fa-inline-rule-strip'),
    null,
    `Inline rule strip must not mount on first visit for ${routePath}`
  );
  assert.strictEqual(
    env.fetchCalls.filter((c) => c.body.eventName === 'how_to_play_auto_open').length,
    0,
    `how_to_play_auto_open must not fire on ${routePath}`
  );
  env.sandbox.FootyUI.openHowToPlay(null, 'header_btn');
  const manualHtp = env.fetchCalls.find((c) => c.body.eventName === 'how_to_play_open');
  assert.ok(manualHtp, `Manual how_to_play_open must fire on ${routePath}`);
  assert.strictEqual(manualHtp.body.gameId, 'top_scorers');
  assert.strictEqual(manualHtp.body.league_id, 'premier-league');
}

// 3. Canonical flagship hub CTA clicks (single-league hubs & index hubs, EN & ES)
const hubClickCases = [
  // Single-league hub flagship cards (with data-game-id & data-league-slug)
  ['https://playmaker.best/leagues/premier-league/', '/leagues/premier-league/top-scorers/', { 'data-league-slug': 'premier-league', 'data-game-id': 'top_scorers' }, 'top_scorers', 'premier-league'],
  ['https://playmaker.best/es/ligas/premier-league/', '/es/ligas/premier-league/maximos-goleadores/', { 'data-league-slug': 'premier-league', 'data-game-id': 'top_scorers' }, 'top_scorers', 'premier-league'],
  ['https://playmaker.best/leagues/la-liga/', '/leagues/la-liga/linem-up/', { 'data-league-slug': 'la-liga', 'data-game-id': 'linem_up' }, 'linem_up', 'la-liga'],
  ['https://playmaker.best/es/ligas/champions-league/', '/es/ligas/champions-league/conexion-de-clubes/', { 'data-league-slug': 'champions-league', 'data-game-id': 'club_connect' }, 'club_connect', 'champions-league'],
  // League index hub CTAs (no data attributes -> slug map fallback)
  ['https://playmaker.best/leagues/', '/leagues/premier-league/club-connect/', {}, 'club_connect', 'premier-league'],
  ['https://playmaker.best/leagues/', '/leagues/la-liga/top-transfers/', {}, 'top_transfers', 'la-liga'],
  ['https://playmaker.best/leagues/', '/leagues/champions-league/top-scorers/', {}, 'top_scorers', 'champions-league'],
  ['https://playmaker.best/leagues/', '/leagues/champions-league/linem-up/', {}, 'linem_up', 'champions-league'],
  ['https://playmaker.best/es/ligas/', '/es/ligas/premier-league/conexion-de-clubes/', {}, 'club_connect', 'premier-league'],
  ['https://playmaker.best/es/ligas/', '/es/ligas/la-liga/top-fichajes/', {}, 'top_transfers', 'la-liga'],
  ['https://playmaker.best/es/ligas/', '/es/ligas/champions-league/maximos-goleadores/', {}, 'top_scorers', 'champions-league'],
  ['https://playmaker.best/es/ligas/', '/es/ligas/champions-league/once-inicial/', {}, 'linem_up', 'champions-league'],
  // Query-param links still work
  ['https://playmaker.best/leagues/premier-league/', '/games/transfer_destination.html?league=premier-league', {}, 'transfer_destination', 'premier-league'],
];

for (const [pageUrl, href, attrs, expectedGame, expectedLeague] of hubClickCases) {
  const env = createEnv({ url: pageUrl, useShell: true });
  env.fireDomReady();
  env.beaconCalls.length = 0;
  const anchor = makeEl('a', { href, attrs: Object.assign({ href }, attrs) });
  env.body.dispatchEvent('click', { target: anchor });
  assert.strictEqual(env.beaconCalls.length, 1, `Expected 1 beacon click for ${href} on ${pageUrl}`);
  assert.strictEqual(env.beaconCalls[0].body.eventName, 'league_hub_game_click');
  assert.strictEqual(env.beaconCalls[0].body.from_game, 'leagues');
  assert.strictEqual(env.beaconCalls[0].body.to_game, expectedGame);
  assert.strictEqual(env.beaconCalls[0].body.league_id, expectedLeague);
}

// Single-league hub links (/leagues/premier-league/) must NOT fire league_hub_game_click
{
  const env = createEnv({ url: 'https://playmaker.best/leagues/', useShell: true });
  env.fireDomReady();
  env.beaconCalls.length = 0;
  const hubLink = makeEl('a', { href: '/leagues/premier-league/', attrs: { href: '/leagues/premier-league/' } });
  env.body.dispatchEvent('click', { target: hubLink });
  assert.strictEqual(env.beaconCalls.length, 0, 'Hub link must not fire league_hub_game_click');
}

// 4. .fa-suggestion-card clicks must NOT fire league_hub_game_click or content_cta_click
for (const [pageUrl, bodyAttrs] of [
  ['https://playmaker.best/leagues/premier-league/top-scorers/', { 'data-league-mode': 'top_scorers', 'data-league-slug': 'premier-league' }],
  ['https://playmaker.best/leagues/premier-league/', {}],
]) {
  const env = createEnv({ url: pageUrl, bodyAttrs });
  env.fireDomReady();
  env.beaconCalls.length = 0;
  env.fetchCalls.length = 0;
  const card = makeEl('a', {
    href: '/games/top_transfers.html?league=premier-league',
    className: 'fa-suggestion-card',
    attrs: {
      href: '/games/top_transfers.html?league=premier-league',
      'data-game-id': 'top_transfers',
      'data-status': 'unplayed',
    },
  });
  env.body.dispatchEvent('click', { target: card });
  const dupHubClicks = env.beaconCalls.filter((c) => c.body.eventName === 'league_hub_game_click' || c.body.eventName === 'content_cta_click');
  assert.strictEqual(dupHubClicks.length, 0, `.fa-suggestion-card must not fire duplicate hub/content CTA clicks on ${pageUrl}`);
}

console.log('ALL_LEAGUE_MODE_REGRESSION_CHECKS_PASSED');
"""
        env = dict(os.environ, REPO_ROOT=REPO_ROOT)
        proc = subprocess.run(
            ["node", "-e", node_script],
            cwd=REPO_ROOT,
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(
            proc.returncode,
            0,
            f"League x Mode regression script failed:\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}",
        )
        self.assertIn("ALL_LEAGUE_MODE_REGRESSION_CHECKS_PASSED", proc.stdout)

    def test_hub_and_archive_delegated_tracking_in_footy_shell(self):
        """Verify footy-shell.js tracks spoiler_reveal, archive_date, answers_archive, archive_date_nav, and lobby_hero CTAs."""
        node_script = r"""
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = process.env.REPO_ROOT;
const SHELL_SRC = fs.readFileSync(path.join(ROOT, 'games/footy-shell.js'), 'utf8');

function makeNode(tag, { className = '', attrs = {}, open = false } = {}) {
  const classes = new Set(className.split(/\s+/).filter(Boolean));
  const attrMap = Object.assign({}, attrs);
  const listeners = {};
  const node = {
    tagName: tag.toUpperCase(),
    className,
    classList: {
      contains: (c) => classes.has(c),
      add: (...cs) => cs.forEach((c) => classes.add(c)),
      remove: (...cs) => cs.forEach((c) => classes.delete(c)),
      toggle: (c, f) => (f === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : f ? classes.add(c) : classes.delete(c)),
    },
    open,
    innerHTML: '',
    textContent: '',
    parentNode: null,
    parentElement: null,
    children: [],
    style: { setProperty() {} },
    getAttribute: (k) => (Object.prototype.hasOwnProperty.call(attrMap, k) ? attrMap[k] : null),
    setAttribute: (k, v) => { attrMap[k] = String(v); },
    removeAttribute: (k) => { delete attrMap[k]; },
    hasAttribute: (k) => Object.prototype.hasOwnProperty.call(attrMap, k),
    querySelector: () => null,
    addEventListener: (ev, fn) => { (listeners[ev] ||= []).push(fn); },
    removeEventListener: (ev, fn) => {
      if (listeners[ev]) listeners[ev] = listeners[ev].filter((f) => f !== fn);
    },
    dispatchEvent: (ev, obj = {}) => {
      (listeners[ev] || []).forEach((fn) => fn(Object.assign({ type: ev, target: node }, obj)));
    },
    appendChild(child) {
      child.parentNode = this;
      child.parentElement = this;
      this.children.push(child);
      return child;
    },
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const ch of n.children || []) {
          if (sel === 'a[href]' && ch.tagName === 'A' && (ch.getAttribute('href') || ch.href)) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    },
  };
  if (attrs.href) node.href = attrs.href;
  return node;
}

function bootShell(url) {
  const u = new URL(url);
  const store = new Map([['playmaker_cookie_consent', 'granted']]);
  const sess = new Map();
  const makeStorage = (m) => ({
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  });
  const body = makeNode('body');
  const fetchCalls = [];
  const beaconCalls = [];
  const doc = {
    readyState: 'complete',
    referrer: '',
    documentElement: { lang: u.pathname.startsWith('/es/') ? 'es' : 'en', style: { setProperty() {} } },
    head: makeNode('head'),
    body,
    getElementById: (id) => (id === 'fa-feedback-modal' ? makeNode('div') : null),
    createElement: (t) => makeNode(t),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  };
  const sb = {
    URL, URLSearchParams, Date, Math, JSON, Number, String, Boolean, Array, Object, Set, Map, RegExp, Promise,
    parseInt, parseFloat, isNaN, encodeURIComponent, decodeURIComponent,
    setTimeout: (fn, ms) => {
      if (ms === 5000 && typeof fn === 'function') {
        fn();
        return null;
      }
      return 0;
    },
    clearTimeout() {},
    console: { log() {}, warn() {}, error() {} },
    localStorage: makeStorage(store),
    sessionStorage: makeStorage(sess),
    navigator: {
      sendBeacon: (targetUrl, bodyStr) => {
        const parsed = JSON.parse(bodyStr);
        if (parsed && parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
          parsed.events.forEach((ev) => beaconCalls.push(ev));
        } else {
          beaconCalls.push(parsed);
        }
        return true;
      },
    },
    fetch: (targetUrl, opts) => {
      if (opts && opts.body) {
        const parsed = JSON.parse(opts.body);
        if (parsed && parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
          parsed.events.forEach((ev) => fetchCalls.push(ev));
        } else {
          fetchCalls.push(parsed);
        }
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    },
    location: { href: u.href, origin: u.origin, hostname: u.hostname, pathname: u.pathname, search: u.search, hash: u.hash },
    document: doc,
    addEventListener() {},
    removeEventListener() {},
    gtag() {},
  };
  sb.window = sb;
  sb.self = sb;
  vm.runInContext(SHELL_SRC, vm.createContext(sb));
  return { body, fetchCalls, beaconCalls };
}

// 1. Dated archive (/answers/2026-12-20/): spoiler_reveal + archive_replay_click + archive_date_nav
{
  const { body, fetchCalls, beaconCalls } = bootShell('https://playmaker.best/answers/2026-12-20/');
  const card = makeNode('article', { className: 'fa-acard' });
  const det = makeNode('details', { className: 'fa-adetails', open: true });
  card.appendChild(det);
  card.appendChild(makeNode('a', { attrs: { href: '/games/top_transfers.html' } }));
  const replay = makeNode('a', { attrs: { href: '/games/top_transfers_d2.html' } });
  card.appendChild(replay);

  fetchCalls.length = 0;
  body.dispatchEvent('toggle', { target: det });
  assert.strictEqual(fetchCalls.length, 1);
  assert.strictEqual(fetchCalls[0].eventName, 'spoiler_reveal');
  assert.strictEqual(fetchCalls[0].to_game, 'top_transfers');
  assert.ok(fetchCalls[0].extraDetails.includes('surface: answers_archive'));
  assert.ok(fetchCalls[0].extraDetails.includes('archive_date: 2026-12-20'));

  beaconCalls.length = 0;
  body.dispatchEvent('click', { target: replay });
  assert.strictEqual(beaconCalls.length, 1);
  assert.strictEqual(beaconCalls[0].eventName, 'archive_replay_click');
  assert.ok(beaconCalls[0].extraDetails.includes('surface: answers_archive'));
  assert.ok(beaconCalls[0].extraDetails.includes('archive_date: 2026-12-20'));

  beaconCalls.length = 0;
  body.dispatchEvent('click', { target: makeNode('a', { attrs: { href: '/answers/2026-12-19/' } }) });
  assert.strictEqual(beaconCalls.length, 1);
  assert.strictEqual(beaconCalls[0].eventName, 'content_cta_click');
  assert.strictEqual(beaconCalls[0].target, '2026-12-19');
  assert.strictEqual(beaconCalls[0].method, 'archive_date_nav');
}

// 2. Guide hero CTA inside <main> vs excluded breadcrumb/header
{
  const { body, beaconCalls } = bootShell('https://playmaker.best/guides/daily-football-trivia-alternatives/');
  const main = makeNode('main');
  const crumb = makeNode('nav', { attrs: { 'aria-label': 'Breadcrumb' } });
  const crumbHome = makeNode('a', { attrs: { href: '/' } });
  crumb.appendChild(crumbHome);
  main.appendChild(crumb);
  const hero = makeNode('a', { attrs: { href: '/' } });
  main.appendChild(hero);

  body.dispatchEvent('click', { target: crumbHome });
  assert.strictEqual(beaconCalls.length, 0);

  body.dispatchEvent('click', { target: hero });
  assert.strictEqual(beaconCalls.length, 1);
  assert.strictEqual(beaconCalls[0].eventName, 'content_cta_click');
  assert.strictEqual(beaconCalls[0].to_game, 'lobby');
  assert.ok(beaconCalls[0].extraDetails.includes('guide: daily-football-trivia-alternatives'));
}

// 3. Trivia hub Q&A reveal
{
  const { body, fetchCalls } = bootShell('https://playmaker.best/es/trivia/');
  const qcard = makeNode('article', { className: 'fa-qcard' });
  const qdet = makeNode('details', { open: true });
  qcard.appendChild(makeNode('a', { attrs: { href: '/es/games/teammates.html' } }));
  qcard.appendChild(qdet);

  fetchCalls.length = 0;
  body.dispatchEvent('toggle', { target: qdet });
  assert.strictEqual(fetchCalls.length, 1);
  assert.strictEqual(fetchCalls[0].eventName, 'spoiler_reveal');
  assert.strictEqual(fetchCalls[0].from_game, 'trivia');
  assert.strictEqual(fetchCalls[0].to_game, 'teammates');
  assert.ok(fetchCalls[0].extraDetails.includes('surface: trivia_hub'));
}

console.log('SHELL_HUB_ARCHIVE_TRACKING_OK');
"""
        env = dict(os.environ, REPO_ROOT=REPO_ROOT)
        proc = subprocess.run(
            ["node", "-e", node_script],
            cwd=REPO_ROOT,
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(
            proc.returncode,
            0,
            f"footy-shell hub/archive tracking test failed:\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}",
        )
        self.assertIn("SHELL_HUB_ARCHIVE_TRACKING_OK", proc.stdout)

    def test_bilingual_hub_taxonomy_entity_explore_es_modes_and_marketing_controls(self):
        """Verify 124 bilingual hub routes, hub CTAs, #explore-entities/#explora-entidades, 12 ES mode slugs, and marketing controls."""
        hub_dirs = [
            ("clubs", "clubs"),
            (os.path.join("es", "clubes"), "clubs"),
            ("nations", "nations"),
            (os.path.join("es", "selecciones"), "nations"),
            ("play", "play"),
            (os.path.join("es", "jugar"), "play"),
        ]
        hub_routes = []
        for rel_dir, expected_game_id in hub_dirs:
            full_dir = os.path.join(REPO_ROOT, rel_dir)
            for root_dir, _dirs, files in os.walk(full_dir):
                for fname in sorted(files):
                    if not fname.endswith(".html"):
                        continue
                    rel_path = os.path.relpath(os.path.join(root_dir, fname), REPO_ROOT).replace(
                        os.sep, "/"
                    )
                    route_path = "/" + re.sub(r"(?:^|/)index\.html$", "/", rel_path).lstrip("/")
                    hub_routes.append([route_path, expected_game_id])
        hub_routes.sort()
        self.assertEqual(
            len(hub_routes),
            124,
            f"Expected 124 bilingual club/nation/play hub pages, found {len(hub_routes)}",
        )

        def _extract_section_hrefs(html_rel_path, section_id):
            with open(os.path.join(REPO_ROOT, html_rel_path), encoding="utf-8") as fh:
                html = fh.read()
            m = re.search(
                rf'<section[^>]+id="{re.escape(section_id)}"[^>]*>(.*?)</section>',
                html,
                flags=re.S,
            )
            self.assertIsNotNone(m, f"Missing #{section_id} in {html_rel_path}")
            return re.findall(r'<a[^>]+href="([^"]+)"', m.group(1))

        en_entity_hrefs = _extract_section_hrefs("index.html", "explore-entities")
        es_entity_hrefs = _extract_section_hrefs("es/index.html", "explora-entidades")
        self.assertEqual(len(en_entity_hrefs), 18, "Expected 18 links in #explore-entities")
        self.assertEqual(len(es_entity_hrefs), 18, "Expected 18 links in #explora-entidades")

        node_script = r"""
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = process.env.REPO_ROOT;
const SHELL_SRC = fs.readFileSync(path.join(ROOT, 'games/footy-shell.js'), 'utf8');
const HUB_ROUTES = JSON.parse(process.env.HUB_ROUTES_JSON);
const EN_ENTITY_HREFS = JSON.parse(process.env.EN_ENTITY_HREFS_JSON);
const ES_ENTITY_HREFS = JSON.parse(process.env.ES_ENTITY_HREFS_JSON);

function makeNode(tag, { id = '', className = '', attrs = {} } = {}) {
  const classes = new Set(className.split(/\s+/).filter(Boolean));
  const attrMap = Object.assign({}, attrs);
  const listeners = {};
  const node = {
    tagName: tag.toUpperCase(),
    id,
    className,
    classList: {
      contains: (c) => classes.has(c),
      add: (...cs) => cs.forEach((c) => classes.add(c)),
      remove: (...cs) => cs.forEach((c) => classes.delete(c)),
      toggle: (c, f) =>
        f === undefined
          ? classes.has(c)
            ? classes.delete(c)
            : classes.add(c)
          : f
            ? classes.add(c)
            : classes.delete(c),
    },
    innerHTML: '',
    textContent: '',
    parentNode: null,
    parentElement: null,
    children: [],
    style: { setProperty() {} },
    getAttribute: (k) => (Object.prototype.hasOwnProperty.call(attrMap, k) ? attrMap[k] : null),
    setAttribute: (k, v) => {
      attrMap[k] = String(v);
    },
    removeAttribute: (k) => {
      delete attrMap[k];
    },
    hasAttribute: (k) => Object.prototype.hasOwnProperty.call(attrMap, k),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: (ev, fn) => {
      (listeners[ev] ||= []).push(fn);
    },
    removeEventListener: (ev, fn) => {
      if (listeners[ev]) listeners[ev] = listeners[ev].filter((f) => f !== fn);
    },
    dispatchEvent: (ev, obj = {}) => {
      (listeners[ev] || []).forEach((fn) => fn(Object.assign({ type: ev, target: node }, obj)));
    },
    appendChild(child) {
      child.parentNode = this;
      child.parentElement = this;
      this.children.push(child);
      return child;
    },
  };
  if (attrs.href) node.href = attrs.href;
  return node;
}

function bootShell(url, consent = 'granted') {
  const u = new URL(url);
  const store = new Map(consent === null ? [] : [['playmaker_cookie_consent', consent]]);
  const sess = new Map();
  const makeStorage = (m) => ({
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  });
  const body = makeNode('body');
  const fetchCalls = [];
  const beaconCalls = [];
  const doc = {
    readyState: 'complete',
    referrer: '',
    documentElement: { lang: u.pathname.startsWith('/es/') ? 'es' : 'en', style: { setProperty() {} } },
    head: makeNode('head'),
    body,
    getElementById: (id) => (id === 'fa-feedback-modal' ? makeNode('div') : null),
    createElement: (t) => makeNode(t),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  };
  const sb = {
    URL,
    URLSearchParams,
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    RegExp,
    Promise,
    parseInt,
    parseFloat,
    isNaN,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout: (fn, ms) => {
      if (ms === 5000 && typeof fn === 'function') {
        fn();
        return null;
      }
      return 0;
    },
    clearTimeout() {},
    console: { log() {}, warn() {}, error() {} },
    localStorage: makeStorage(store),
    sessionStorage: makeStorage(sess),
    navigator: {
      sendBeacon: (_targetUrl, bodyStr) => {
        const parsed = JSON.parse(bodyStr);
        if (parsed && parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
          parsed.events.forEach((ev) => beaconCalls.push(ev));
        } else {
          beaconCalls.push(parsed);
        }
        return true;
      },
    },
    fetch: (_targetUrl, opts) => {
      if (opts && opts.body) {
        const parsed = JSON.parse(opts.body);
        if (parsed && parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
          parsed.events.forEach((ev) => fetchCalls.push(ev));
        } else {
          fetchCalls.push(parsed);
        }
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    },
    location: {
      href: u.href,
      origin: u.origin,
      hostname: u.hostname,
      pathname: u.pathname,
      search: u.search,
      hash: u.hash,
    },
    document: doc,
    addEventListener() {},
    removeEventListener() {},
    gtag() {},
  };
  sb.window = sb;
  sb.self = sb;
  vm.runInContext(SHELL_SRC, vm.createContext(sb));
  return { sb, body, fetchCalls, beaconCalls };
}

// 1. All 122 bilingual club, nation, and play hub routes classify cleanly (never lobby), while / and /es/ stay lobby
for (const [routePath, expectedGameId] of HUB_ROUTES) {
  const { sb } = bootShell(`https://playmaker.best${routePath}`);
  const meta = sb.FootyUI.getActiveGameMetadata();
  assert.strictEqual(
    meta.gameId,
    expectedGameId,
    `Expected ${routePath} to classify as ${expectedGameId}, got ${meta.gameId}`
  );
  assert.notStrictEqual(meta.gameId, 'lobby', `${routePath} must never fall through to lobby`);
}
for (const lobbyPath of ['/', '/index.html', '/es', '/es/', '/es/index.html']) {
  const { sb } = bootShell(`https://playmaker.best${lobbyPath}`);
  assert.strictEqual(sb.FootyUI.getActiveGameMetadata().gameId, 'lobby', `${lobbyPath} must remain lobby`);
}

// 2. Outbound daily game CTAs, league-mode CTAs, main lobby CTAs, and breadcrumb/suggestion exclusions on clubs/nations/play
const hubCtaCases = [
  ['https://playmaker.best/clubs/real-madrid/', 'clubs', '/games/passport_fc.html', 'passport_fc', undefined],
  ['https://playmaker.best/es/clubes/real-madrid/', 'clubs', '/es/ligas/la-liga/esto-y-aquello/', 'this_and_that', 'la-liga'],
  ['https://playmaker.best/nations/brazil/', 'nations', '/games/passport_fc.html', 'passport_fc', undefined],
  ['https://playmaker.best/es/selecciones/brasil/', 'nations', '/es/ligas/mundial/cadena-de-jugadores/', 'player_chain', 'world-cup'],
  ['https://playmaker.best/play/online-challenge/', 'play', '/games/top_transfers.html?mode=open-challenge', 'top_transfers', undefined],
  ['https://playmaker.best/es/jugar/reto-online/', 'play', '/es/games/more_or_less.html?mode=open-challenge', 'more_or_less', undefined],
];
for (const [pageUrl, expectedFrom, href, expectedTo, expectedLeague] of hubCtaCases) {
  const { body, beaconCalls } = bootShell(pageUrl);
  const main = makeNode('main');
  const gameLink = makeNode('a', { attrs: { href } });
  main.appendChild(gameLink);
  const lobbyCta = makeNode('a', { attrs: { href: pageUrl.includes('/es/') ? '/es/' : '/' } });
  main.appendChild(lobbyCta);
  const crumbNav = makeNode('nav', {
    attrs: { 'aria-label': pageUrl.includes('/es/') ? 'Ruta de navegación' : 'Breadcrumb' },
  });
  const crumbHome = makeNode('a', { attrs: { href: pageUrl.includes('/es/') ? '/es/' : '/' } });
  crumbNav.appendChild(crumbHome);
  main.appendChild(crumbNav);
  const suggestionCard = makeNode('a', {
    className: 'fa-suggestion-card',
    attrs: { href: '/games/top_scorers.html' },
  });
  main.appendChild(suggestionCard);

  beaconCalls.length = 0;
  body.dispatchEvent('click', { target: gameLink });
  assert.strictEqual(beaconCalls.length, 1, `Game CTA ${href} on ${pageUrl} must emit 1 event`);
  assert.strictEqual(beaconCalls[0].eventName, 'content_cta_click');
  assert.strictEqual(beaconCalls[0].from_game, expectedFrom);
  assert.strictEqual(beaconCalls[0].to_game, expectedTo);
  assert.strictEqual(beaconCalls[0].target, expectedTo);
  if (expectedLeague) {
    assert.strictEqual(beaconCalls[0].league_id, expectedLeague);
  }

  beaconCalls.length = 0;
  body.dispatchEvent('click', { target: lobbyCta });
  assert.strictEqual(beaconCalls.length, 1, `Main lobby CTA on ${pageUrl} must emit 1 event`);
  assert.strictEqual(beaconCalls[0].eventName, 'content_cta_click');
  assert.strictEqual(beaconCalls[0].from_game, expectedFrom);
  assert.strictEqual(beaconCalls[0].to_game, 'lobby');
  assert.ok(beaconCalls[0].extraDetails.includes('cta: lobby_hero'));

  beaconCalls.length = 0;
  body.dispatchEvent('click', { target: crumbHome });
  body.dispatchEvent('click', { target: suggestionCard });
  assert.strictEqual(beaconCalls.length, 0, `Breadcrumb and suggestion card must not emit content_cta_click on ${pageUrl}`);
}

// 3. All 18 links in #explore-entities (EN) and #explora-entidades (ES) emit lobby_explore_grid with normalized target
const expectedNormalizedTargets = [
  'clubs',
  'nations',
  'real-madrid',
  'barcelona',
  'arsenal',
  'manchester-united',
  'liverpool',
  'bayern-munich',
  'ac-milan',
  'juventus',
  'brazil',
  'france',
  'england',
  'germany',
  'argentina',
  'uruguay',
  'spain',
  'italy',
];
for (const [pageUrl, sectionId, hrefs] of [
  ['https://playmaker.best/', 'explore-entities', EN_ENTITY_HREFS],
  ['https://playmaker.best/es/', 'explora-entidades', ES_ENTITY_HREFS],
]) {
  const { body, beaconCalls } = bootShell(pageUrl);
  assert.strictEqual(hrefs.length, expectedNormalizedTargets.length);
  hrefs.forEach((href, idx) => {
    const section = makeNode('section', { id: sectionId });
    const a = makeNode('a', { attrs: { href } });
    const span = makeNode('span');
    a.appendChild(span);
    section.appendChild(a);
    beaconCalls.length = 0;
    body.dispatchEvent('click', { target: span });
    assert.strictEqual(beaconCalls.length, 1, `Entity explore link ${href} in #${sectionId} must emit 1 event`);
    assert.strictEqual(beaconCalls[0].eventName, 'content_cta_click');
    assert.strictEqual(beaconCalls[0].from_game, 'lobby');
    assert.strictEqual(beaconCalls[0].method, 'lobby_explore_grid');
    assert.strictEqual(beaconCalls[0].target, expectedNormalizedTargets[idx]);
    assert.ok(beaconCalls[0].extraDetails.includes('surface: lobby_explore'));
  });
}

// 4. All 12 Spanish league-mode slugs resolve in ES_MODE_SLUGS without data-game-id
const esModeSlugCases = [
  ['cadena-de-jugadores', 'player_chain'],
  ['companeros', 'teammates'],
  ['conexion-de-clubes', 'club_connect'],
  ['cualquiera-menos', 'anyone_but'],
  ['destino-de-fichaje', 'transfer_destination'],
  ['esto-y-aquello', 'this_and_that'],
  ['jugo-con', 'played_with'],
  ['mas-o-menos', 'more_or_less'],
  ['maximos-goleadores', 'top_scorers'],
  ['once-inicial', 'linem_up'],
  ['pasaporte-fc', 'passport_fc'],
  ['top-fichajes', 'top_transfers'],
];
{
  const { body, beaconCalls } = bootShell('https://playmaker.best/es/ligas/');
  for (const [esSlug, expectedGameId] of esModeSlugCases) {
    const href = `/es/ligas/premier-league/${esSlug}/`;
    const anchor = makeNode('a', { attrs: { href } });
    beaconCalls.length = 0;
    body.dispatchEvent('click', { target: anchor });
    assert.strictEqual(beaconCalls.length, 1, `ES league mode link ${href} must emit 1 league_hub_game_click`);
    assert.strictEqual(beaconCalls[0].eventName, 'league_hub_game_click');
    assert.strictEqual(beaconCalls[0].from_game, 'leagues');
    assert.strictEqual(beaconCalls[0].to_game, expectedGameId);
    assert.strictEqual(beaconCalls[0].league_id, 'premier-league');
  }
}

// 4b. All 12 PT-BR league-mode slugs resolve in PT_MODE_SLUGS without data-game-id
const ptModeSlugCases = [
  ['top-transferencias', 'top_transfers'],
  ['destino-da-transferencia', 'transfer_destination'],
  ['artilheiros', 'top_scorers'],
  ['conexao-de-clubes', 'club_connect'],
  ['cadeia-de-jogadores', 'player_chain'],
  ['jogou-com', 'played_with'],
  ['passaporte-fc', 'passport_fc'],
  ['isso-e-aquilo', 'this_and_that'],
  ['qualquer-um-menos', 'anyone_but'],
  ['escalacao', 'linem_up'],
  ['companheiros', 'teammates'],
  ['mais-ou-menos', 'more_or_less'],
];
{
  const { body, beaconCalls } = bootShell('https://playmaker.best/pt/ligas/');
  for (const [ptSlug, expectedGameId] of ptModeSlugCases) {
    const href = `/pt/ligas/premier-league/${ptSlug}/`;
    const anchor = makeNode('a', { attrs: { href } });
    beaconCalls.length = 0;
    body.dispatchEvent('click', { target: anchor });
    assert.strictEqual(beaconCalls.length, 1, `PT league mode link ${href} must emit 1 league_hub_game_click`);
    assert.strictEqual(beaconCalls[0].eventName, 'league_hub_game_click');
    assert.strictEqual(beaconCalls[0].from_game, 'leagues');
    assert.strictEqual(beaconCalls[0].to_game, expectedGameId);
    assert.strictEqual(beaconCalls[0].league_id, 'premier-league');
  }
}
{
  const { body, beaconCalls } = bootShell('https://playmaker.best/pt/jogar/pratica/');
  const main = makeNode('main');
  body.appendChild(main);
  for (const [ptSlug, expectedGameId] of ptModeSlugCases) {
    const href = `/pt/ligas/copa-do-mundo/${ptSlug}/`;
    const anchor = makeNode('a', { attrs: { href } });
    main.appendChild(anchor);
    beaconCalls.length = 0;
    body.dispatchEvent('click', { target: anchor });
    assert.strictEqual(beaconCalls.length, 1, `PT practice league mode link ${href} must emit 1 content_cta_click`);
    assert.strictEqual(beaconCalls[0].eventName, 'content_cta_click');
    assert.strictEqual(beaconCalls[0].from_game, 'play');
    assert.strictEqual(beaconCalls[0].to_game, expectedGameId);
    assert.strictEqual(beaconCalls[0].league_id, 'world-cup');
  }
}

// 5. Marketing press hub hero CTA and [data-copy-target] buttons (EN & ES, granted & denied consent)
const marketingCases = [
  [
    'https://playmaker.best/marketing.html',
    'play/online-challenge/',
    [
      'backlink-html-en',
      'backlink-md-en',
      'backlink-leagues-html-en',
      'backlink-leagues-md-en',
      'backlink-clubs-html-en',
      'backlink-clubs-md-en',
      'boilerplate-short-en',
      'boilerplate-long-en',
    ],
  ],
  [
    'https://playmaker.best/es/marketing.html',
    'jugar/reto-online/',
    [
      'backlink-html-es',
      'backlink-md-es',
      'backlink-leagues-html-es',
      'backlink-leagues-md-es',
      'backlink-clubs-html-es',
      'backlink-clubs-md-es',
      'boilerplate-short-es',
      'boilerplate-long-es',
    ],
  ],
];
for (const [pageUrl, heroHref, copyIds] of marketingCases) {
  const { body, beaconCalls, fetchCalls } = bootShell(pageUrl, 'granted');
  let prevented = false;
  const heroAnchor = makeNode('a', { attrs: { href: heroHref } });
  beaconCalls.length = 0;
  body.dispatchEvent('click', {
    target: heroAnchor,
    preventDefault: () => {
      prevented = true;
    },
  });
  assert.strictEqual(prevented, false, 'Marketing hero CTA tracking must not prevent navigation');
  assert.strictEqual(beaconCalls.length, 1, `Hero CTA ${heroHref} on ${pageUrl} must emit 1 beacon event`);
  assert.strictEqual(beaconCalls[0].eventName, 'content_cta_click');
  assert.strictEqual(beaconCalls[0].from_game, 'marketing');
  assert.strictEqual(beaconCalls[0].to_game, 'play');
  assert.strictEqual(beaconCalls[0].target, 'open_challenge');
  assert.strictEqual(beaconCalls[0].method, 'marketing_hero_cta');

  for (const copyId of copyIds) {
    const btn = makeNode('button', { attrs: { 'data-copy-target': copyId } });
    const label = makeNode('span', { className: 'copy-label' });
    btn.appendChild(label);
    fetchCalls.length = 0;
    let copyPrevented = false;
    body.dispatchEvent('click', {
      target: label,
      preventDefault: () => {
        copyPrevented = true;
      },
    });
    assert.strictEqual(copyPrevented, false, `Copy button ${copyId} tracking must not prevent default`);
    assert.strictEqual(fetchCalls.length, 1, `Copy button ${copyId} on ${pageUrl} must emit 1 event`);
    assert.strictEqual(fetchCalls[0].eventName, 'press_snippet_copy');
    assert.strictEqual(fetchCalls[0].from_game, 'marketing');
    assert.strictEqual(fetchCalls[0].target, copyId);
    assert.strictEqual(fetchCalls[0].method, 'copy_button');
    assert.ok(fetchCalls[0].extraDetails.includes(`snippet: ${copyId}`));
  }

  // Consent denied: zero events dispatched and no exceptions thrown
  const denied = bootShell(pageUrl, 'denied');
  denied.fetchCalls.length = 0;
  denied.beaconCalls.length = 0;
  denied.body.dispatchEvent('click', { target: makeNode('a', { attrs: { href: heroHref } }) });
  denied.body.dispatchEvent('click', {
    target: makeNode('button', { attrs: { 'data-copy-target': copyIds[0] } }),
  });
  assert.strictEqual(denied.beaconCalls.length, 0);
  assert.strictEqual(denied.fetchCalls.length, 0);
}

console.log('BILINGUAL_HUB_ENTITY_ES_MODES_MARKETING_OK');
"""
        env = dict(
            os.environ,
            REPO_ROOT=REPO_ROOT,
            HUB_ROUTES_JSON=json.dumps(hub_routes),
            EN_ENTITY_HREFS_JSON=json.dumps(en_entity_hrefs),
            ES_ENTITY_HREFS_JSON=json.dumps(es_entity_hrefs),
        )
        proc = subprocess.run(
            ["node", "-e", node_script],
            cwd=REPO_ROOT,
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(
            proc.returncode,
            0,
            f"Bilingual hub/entity/ES-mode/marketing analytics test failed:\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}",
        )
        self.assertIn("BILINGUAL_HUB_ENTITY_ES_MODES_MARKETING_OK", proc.stdout)

    def test_awards_and_premios_hub_route_classification_and_ctas(self):
        """Verify /awards/ and /es/premios/ hubs classify as awards, emit content_cta_click for <main> CTAs, and preserve trivia."""
        awards_routes = []
        for rel_dir in ("awards", os.path.join("es", "premios")):
            full_dir = os.path.join(REPO_ROOT, rel_dir)
            for root_dir, _dirs, files in os.walk(full_dir):
                for fname in sorted(files):
                    if not fname.endswith(".html"):
                        continue
                    rel_path = os.path.relpath(os.path.join(root_dir, fname), REPO_ROOT).replace(
                        os.sep, "/"
                    )
                    route_path = "/" + re.sub(r"(?:^|/)index\.html$", "/", rel_path).lstrip("/")
                    awards_routes.append(route_path)
        awards_routes.sort()
        self.assertIn("/awards/ballon-dor/", awards_routes)
        self.assertIn("/es/premios/balon-de-oro/", awards_routes)

        node_script = r"""
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = process.env.REPO_ROOT;
const SHELL_SRC = fs.readFileSync(path.join(ROOT, 'games/footy-shell.js'), 'utf8');
const AWARDS_ROUTES = JSON.parse(process.env.AWARDS_ROUTES_JSON);

function makeNode(tag, { id = '', className = '', attrs = {} } = {}) {
  const classes = new Set(className.split(/\s+/).filter(Boolean));
  const attrMap = Object.assign({}, attrs);
  const listeners = {};
  const node = {
    tagName: tag.toUpperCase(),
    id,
    className,
    classList: {
      contains: (c) => classes.has(c),
      add: (...cs) => cs.forEach((c) => classes.add(c)),
      remove: (...cs) => cs.forEach((c) => classes.delete(c)),
    },
    innerHTML: '',
    textContent: '',
    parentNode: null,
    parentElement: null,
    children: [],
    style: { setProperty() {} },
    getAttribute: (k) => (Object.prototype.hasOwnProperty.call(attrMap, k) ? attrMap[k] : null),
    setAttribute: (k, v) => {
      attrMap[k] = String(v);
    },
    removeAttribute: (k) => {
      delete attrMap[k];
    },
    hasAttribute: (k) => Object.prototype.hasOwnProperty.call(attrMap, k),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: (ev, fn) => {
      (listeners[ev] ||= []).push(fn);
    },
    removeEventListener: (ev, fn) => {
      if (listeners[ev]) listeners[ev] = listeners[ev].filter((f) => f !== fn);
    },
    dispatchEvent: (ev, obj = {}) => {
      (listeners[ev] || []).forEach((fn) => fn(Object.assign({ type: ev, target: node }, obj)));
    },
    appendChild(child) {
      child.parentNode = this;
      child.parentElement = this;
      this.children.push(child);
      return child;
    },
  };
  if (attrs.href) node.href = attrs.href;
  return node;
}

function bootShell(url) {
  const u = new URL(url);
  const store = new Map([['playmaker_cookie_consent', 'granted']]);
  const sess = new Map();
  const makeStorage = (m) => ({
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  });
  const body = makeNode('body');
  const beaconCalls = [];
  const doc = {
    readyState: 'complete',
    referrer: '',
    documentElement: { lang: u.pathname.startsWith('/es/') ? 'es' : 'en', style: { setProperty() {} } },
    head: makeNode('head'),
    body,
    getElementById: (id) => (id === 'fa-feedback-modal' ? makeNode('div') : null),
    createElement: (t) => makeNode(t),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  };
  const sb = {
    URL,
    URLSearchParams,
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    RegExp,
    Promise,
    parseInt,
    parseFloat,
    isNaN,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout: (fn, ms) => {
      if (ms === 5000 && typeof fn === 'function') {
        fn();
        return null;
      }
      return 0;
    },
    clearTimeout() {},
    console: { log() {}, warn() {}, error() {} },
    localStorage: makeStorage(store),
    sessionStorage: makeStorage(sess),
    navigator: {
      sendBeacon: (_targetUrl, bodyStr) => {
        const parsed = JSON.parse(bodyStr);
        if (parsed && parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
          parsed.events.forEach((ev) => beaconCalls.push(ev));
        } else {
          beaconCalls.push(parsed);
        }
        return true;
      },
    },
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }),
    location: {
      href: u.href,
      origin: u.origin,
      hostname: u.hostname,
      pathname: u.pathname,
      search: u.search,
      hash: u.hash,
    },
    document: doc,
    addEventListener() {},
    removeEventListener() {},
    gtag() {},
  };
  sb.window = sb;
  sb.self = sb;
  vm.runInContext(SHELL_SRC, vm.createContext(sb));
  return { sb, body, beaconCalls };
}

// 1. All /awards/ and /es/premios/ routes classify as awards (never lobby or trivia)
for (const routePath of AWARDS_ROUTES) {
  const { sb } = bootShell(`https://playmaker.best${routePath}`);
  const meta = sb.FootyUI.getActiveGameMetadata();
  assert.strictEqual(
    meta.gameId,
    'awards',
    `Expected ${routePath} to classify as awards, got ${meta.gameId}`
  );
}

// 2. /trivia/ and /es/trivia/ remain classified as trivia
for (const triviaPath of ['/trivia/', '/es/trivia/', '/trivia/ballon-dor/', '/es/trivia/balon-de-oro/']) {
  const { sb } = bootShell(`https://playmaker.best${triviaPath}`);
  const meta = sb.FootyUI.getActiveGameMetadata();
  assert.strictEqual(
    meta.gameId,
    'trivia',
    `Expected ${triviaPath} to remain trivia, got ${meta.gameId}`
  );
}

// 3. <main> daily game, league hub, and lobby CTAs on EN & ES Ballon d'Or hubs emit content_cta_click,
//    while breadcrumbs and .fa-suggestion-card remain excluded.
const ballonDorCases = [
  {
    pageUrl: 'https://playmaker.best/awards/ballon-dor/',
    gameHref: '/games/this_and_that.html',
    leagueHubHref: '/leagues/europa-league/',
    lobbyHref: '/',
    crumbLabel: 'Breadcrumb',
  },
  {
    pageUrl: 'https://playmaker.best/es/premios/balon-de-oro/',
    gameHref: '/es/games/this_and_that.html',
    leagueHubHref: '/es/ligas/europa-league/',
    lobbyHref: '/es/',
    crumbLabel: 'Ruta de navegación',
  },
];

for (const c of ballonDorCases) {
  const { body, beaconCalls } = bootShell(c.pageUrl);
  const main = makeNode('main');
  const gameLink = makeNode('a', { attrs: { href: c.gameHref } });
  const leagueHubLink = makeNode('a', { attrs: { href: c.leagueHubHref } });
  const lobbyLink = makeNode('a', { attrs: { href: c.lobbyHref } });
  const crumbNav = makeNode('nav', { attrs: { 'aria-label': c.crumbLabel } });
  const crumbHome = makeNode('a', { attrs: { href: c.lobbyHref } });
  const crumbLeague = makeNode('a', { attrs: { href: c.leagueHubHref } });
  crumbNav.appendChild(crumbHome);
  crumbNav.appendChild(crumbLeague);
  const suggestionCard = makeNode('a', {
    className: 'fa-suggestion-card',
    attrs: { href: '/games/top_scorers.html' },
  });
  main.appendChild(gameLink);
  main.appendChild(leagueHubLink);
  main.appendChild(lobbyLink);
  main.appendChild(crumbNav);
  main.appendChild(suggestionCard);

  beaconCalls.length = 0;
  body.dispatchEvent('click', { target: gameLink });
  assert.strictEqual(beaconCalls.length, 1, `Game CTA on ${c.pageUrl} must emit 1 event`);
  assert.strictEqual(beaconCalls[0].eventName, 'content_cta_click');
  assert.strictEqual(beaconCalls[0].from_game, 'awards');
  assert.strictEqual(beaconCalls[0].to_game, 'this_and_that');
  assert.strictEqual(beaconCalls[0].target, 'this_and_that');
  assert.ok(beaconCalls[0].extraDetails.includes('surface: awards_cta'));

  beaconCalls.length = 0;
  body.dispatchEvent('click', { target: leagueHubLink });
  assert.strictEqual(beaconCalls.length, 1, `League hub CTA on ${c.pageUrl} must emit 1 event`);
  assert.strictEqual(beaconCalls[0].eventName, 'content_cta_click');
  assert.strictEqual(beaconCalls[0].from_game, 'awards');
  assert.strictEqual(beaconCalls[0].to_game, 'leagues');
  assert.strictEqual(beaconCalls[0].target, 'europa-league');
  assert.strictEqual(beaconCalls[0].league_id, 'europa-league');
  assert.ok(beaconCalls[0].extraDetails.includes('surface: awards_cta | cta: league_hub'));

  beaconCalls.length = 0;
  body.dispatchEvent('click', { target: lobbyLink });
  assert.strictEqual(beaconCalls.length, 1, `Lobby CTA on ${c.pageUrl} must emit 1 event`);
  assert.strictEqual(beaconCalls[0].eventName, 'content_cta_click');
  assert.strictEqual(beaconCalls[0].from_game, 'awards');
  assert.strictEqual(beaconCalls[0].to_game, 'lobby');
  assert.strictEqual(beaconCalls[0].target, 'lobby');
  assert.ok(beaconCalls[0].extraDetails.includes('surface: awards_cta | cta: lobby_hero'));

  beaconCalls.length = 0;
  body.dispatchEvent('click', { target: crumbHome });
  body.dispatchEvent('click', { target: crumbLeague });
  body.dispatchEvent('click', { target: suggestionCard });
  assert.strictEqual(
    beaconCalls.length,
    0,
    `Breadcrumbs and .fa-suggestion-card must emit 0 content_cta_click events on ${c.pageUrl}`
  );
}

console.log('AWARDS_PREMIOS_ANALYTICS_OK');
"""
        env = dict(
            os.environ,
            REPO_ROOT=REPO_ROOT,
            AWARDS_ROUTES_JSON=json.dumps(awards_routes),
        )
        proc = subprocess.run(
            ["node", "-e", node_script],
            cwd=REPO_ROOT,
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(
            proc.returncode,
            0,
            f"Awards/premios analytics test failed:\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}",
        )
        self.assertIn("AWARDS_PREMIOS_ANALYTICS_OK", proc.stdout)

    def test_slot_picks_ingestion_and_live_rarity_attribution(self):
        """Regression test for Slot Picks & Is Live Rarity buildEventsRow mapping, header guards, and client attribution."""
        node_script = r"""
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = process.env.REPO_ROOT;
const gasCode = fs.readFileSync(path.join(root, 'google-apps-script.js'), 'utf8');
const gasCtx = {
  console,
  Date,
  Math,
  JSON,
  Object,
  Array,
  String,
  Number,
  Boolean,
  RegExp,
  Set,
  Map,
  Error,
  TypeError,
  RangeError,
  encodeURIComponent,
  decodeURIComponent,
  Utilities: {
    base64Encode: (s) => Buffer.from(String(s)).toString('base64'),
    formatDate: (d) => new Date(d).toISOString().slice(0, 10),
  },
  CacheService: {
    getScriptCache: () => ({ get: () => null, put: () => {} }),
  },
};
vm.createContext(gasCtx);
vm.runInContext(gasCode, gasCtx, { filename: 'google-apps-script.js' });

const headerConfig = gasCtx.getEventsSheetHeaderConfig_();
const headers = headerConfig.defaultHeaders;
const slotPicksIdx = headers.indexOf('Slot Picks');
const stepIdx = headers.indexOf('Step');
const livesIdx = headers.indexOf('Lives Left');
const isLiveRarityIdx = headers.indexOf('Is Live Rarity');

assert.ok(slotPicksIdx >= 0, 'defaultHeaders must include Slot Picks');
assert.ok(stepIdx >= 0, 'defaultHeaders must include Step');
assert.ok(livesIdx >= 0, 'defaultHeaders must include Lives Left');
assert.ok(isLiveRarityIdx >= 0, 'defaultHeaders must include Is Live Rarity');

const ts = '2026-12-26T12:00:00.000Z';
const picksObj = { 0: 'Kieran Tierney', 1: 'John McGinn' };
const rowTrue = gasCtx.buildEventsRow(
  headers,
  {
    eventName: 'game_end',
    gameId: 'passport_fc',
    puzzleNum: 101,
    lives: 3,
    step: 'slot_2',
    slot_picks: picksObj,
    is_live_rarity: true,
  },
  ts
);
assert.strictEqual(rowTrue[slotPicksIdx], JSON.stringify(picksObj), 'Slot Picks must store serialized JSON');
assert.strictEqual(rowTrue[stepIdx], 'slot_2', 'Step column must still store step');
assert.strictEqual(rowTrue[livesIdx], 3, 'Lives Left must still store lives');
assert.strictEqual(rowTrue[isLiveRarityIdx], true, 'Is Live Rarity must store boolean true');

const rowFalse = gasCtx.buildEventsRow(
  headers,
  {
    eventName: 'share',
    gameId: 'passport_fc',
    puzzleNum: 101,
    lives: 2,
    is_live_rarity: false,
  },
  ts
);
assert.strictEqual(rowFalse[slotPicksIdx], '', 'Absent slot_picks must store empty string');
assert.strictEqual(rowFalse[livesIdx], 2, 'Lives Left must remain 2');
assert.strictEqual(rowFalse[isLiveRarityIdx], false, 'Is Live Rarity must preserve boolean false');

const circular = {};
circular.self = circular;
const rowCircular = gasCtx.buildEventsRow(
  headers,
  {
    eventName: 'game_end',
    slot_picks: circular,
    isLiveRarity: false,
  },
  ts
);
assert.strictEqual(rowCircular[slotPicksIdx], '', 'Unserializable slot_picks must store empty string');
assert.strictEqual(rowCircular[isLiveRarityIdx], false, 'isLiveRarity camelCase false must be preserved');

// Verify ensureEventsHeaders excludeExact guards on Step and URL Source
const stepSpec = headerConfig.expectedCols.find((c) => c.name === 'Step');
const urlSourceSpec = headerConfig.expectedCols.find((c) => c.name === 'URL Source');
const isLiveRaritySpec = headerConfig.expectedCols.find((c) => c.name === 'Is Live Rarity');
assert.ok(stepSpec && Array.isArray(stepSpec.excludeExact));
assert.ok(stepSpec.excludeExact.includes('slot picks') && stepSpec.excludeExact.includes('slot_picks'));
assert.ok(urlSourceSpec && Array.isArray(urlSourceSpec.excludeExact));
assert.ok(
  urlSourceSpec.excludeExact.includes('trigger source') &&
    urlSourceSpec.excludeExact.includes('trigger_source')
);
assert.ok(isLiveRaritySpec && isLiveRaritySpec.exact.includes('is_live_rarity'));

assert.strictEqual(
  gasCtx.matchesHeaderSpec_('slot picks', stepSpec),
  false,
  'Step spec must not match Slot Picks header'
);
assert.strictEqual(
  gasCtx.matchesHeaderSpec_('trigger source', urlSourceSpec),
  false,
  'URL Source spec must not match Trigger Source header'
);

console.log('SLOT_PICKS_AND_LIVE_RARITY_OK');
"""
        proc = subprocess.run(
            ["node", "-e", node_script],
            cwd=REPO_ROOT,
            env=dict(os.environ, REPO_ROOT=REPO_ROOT),
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(
            proc.returncode,
            0,
            f"Slot picks & live rarity regression test failed:\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}",
        )
        self.assertIn("SLOT_PICKS_AND_LIVE_RARITY_OK", proc.stdout)

    def test_server_url_scrubbing_and_pre_consent_event_protection(self):
        """Regression test for GAS URL scrubbing parity (europa-league, c=, hashes) and 8 newly protected pre-consent events."""
        node_script = r"""
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = process.env.REPO_ROOT;
const gasCode = fs.readFileSync(path.join(root, 'google-apps-script.js'), 'utf8');
const analyticsSrc = fs.readFileSync(path.join(root, 'src', 'footy-ui', 'js', 'analytics.js'), 'utf8');
const footyUiCode = fs.readFileSync(path.join(root, 'games', 'footy-ui.js'), 'utf8');

// 1. Verify PUBLIC_EVENT_URL_LEAGUE_SLUGS_ matches all LEAGUE_SLUGS in analytics.js plus mundial
const gasCtx = {
  console,
  Date,
  Math,
  JSON,
  Object,
  Array,
  String,
  Number,
  Boolean,
  RegExp,
  Set,
  Map,
  Error,
  TypeError,
  RangeError,
  encodeURIComponent,
  decodeURIComponent,
  Utilities: {
    base64Encode: (s) => Buffer.from(String(s)).toString('base64'),
    formatDate: (d) => new Date(d).toISOString().slice(0, 10),
  },
  CacheService: {
    getScriptCache: () => ({ get: () => null, put: () => {} }),
  },
};
vm.createContext(gasCtx);
vm.runInContext(
  gasCode + '\nthis.__PUBLIC_EVENT_URL_LEAGUE_SLUGS_ = PUBLIC_EVENT_URL_LEAGUE_SLUGS_;',
  gasCtx,
  { filename: 'google-apps-script.js' }
);

const leagueMatch = analyticsSrc.match(
  /const\s+LEAGUE_SLUGS\s*=\s*new\s+Set\(\s*csv\(\s*'([^']+)'\s*\)\s*\)/
);
assert.ok(leagueMatch, 'Could not parse LEAGUE_SLUGS from src/footy-ui/js/analytics.js');
const clientLeagueSlugs = leagueMatch[1].split(',').map((s) => s.trim()).filter(Boolean);
assert.ok(clientLeagueSlugs.includes('europa-league'), 'Client LEAGUE_SLUGS must include europa-league');
assert.ok(clientLeagueSlugs.includes('brasileirao'), 'Client LEAGUE_SLUGS must include brasileirao');
assert.ok(clientLeagueSlugs.includes('copa-libertadores'), 'Client LEAGUE_SLUGS must include copa-libertadores');

const serverLeagueSlugs = gasCtx.__PUBLIC_EVENT_URL_LEAGUE_SLUGS_;
for (const slug of clientLeagueSlugs) {
  assert.strictEqual(
    serverLeagueSlugs[slug],
    true,
    `PUBLIC_EVENT_URL_LEAGUE_SLUGS_ must include client LEAGUE_SLUGS entry: ${slug}`
  );
}
assert.strictEqual(serverLeagueSlugs.mundial, true, 'PUBLIC_EVENT_URL_LEAGUE_SLUGS_ must include mundial');
assert.strictEqual(serverLeagueSlugs.brasileirao, true, 'PUBLIC_EVENT_URL_LEAGUE_SLUGS_ must include brasileirao');
assert.strictEqual(
  serverLeagueSlugs['copa-libertadores'],
  true,
  'PUBLIC_EVENT_URL_LEAGUE_SLUGS_ must include copa-libertadores'
);

// 2. Verify scrubEventUrl_() behavior across europa-league, brasileirao, copa-libertadores, unknown leagues, c= queries/hashes, and edge cases
assert.strictEqual(
  gasCtx.scrubEventUrl_('https://playmaker.best/games/linem_up.html?league=brasileirao'),
  'https://playmaker.best/games/linem_up.html?league=brasileirao'
);
assert.strictEqual(
  gasCtx.scrubEventUrl_('https://playmaker.best/pt/games/top_transfers.html?league=copa-libertadores&utm_source=ig'),
  'https://playmaker.best/pt/games/top_transfers.html?league=copa-libertadores&utm_source=ig'
);
assert.strictEqual(
  gasCtx.scrubEventUrl_('https://playmaker.best/games/linem_up.html?league=europa-league'),
  'https://playmaker.best/games/linem_up.html?league=europa-league'
);
assert.strictEqual(
  gasCtx.scrubEventUrl_('https://playmaker.best/pt/games/linem_up.html?league=brasileirao&utm_source=ig'),
  'https://playmaker.best/pt/games/linem_up.html?league=brasileirao&utm_source=ig'
);
assert.strictEqual(
  gasCtx.scrubEventUrl_('https://playmaker.best/pt/games/linem_up.html?league=copa-libertadores&league=AB12CD&fbclid=123'),
  'https://playmaker.best/pt/games/linem_up.html?league=copa-libertadores'
);
assert.strictEqual(
  gasCtx.scrubEventUrl_('https://playmaker.best/games/linem_up.html?league=Europa-League&utm_source=ig'),
  'https://playmaker.best/games/linem_up.html?league=Europa-League&utm_source=ig'
);
assert.strictEqual(
  gasCtx.scrubEventUrl_('https://playmaker.best/games/linem_up.html?league=AB12CD&utm_source=whatsapp'),
  'https://playmaker.best/games/linem_up.html?utm_source=whatsapp'
);
assert.strictEqual(
  gasCtx.scrubEventUrl_('https://playmaker.best/games/linem_up.html?league=unknown-league'),
  'https://playmaker.best/games/linem_up.html'
);
assert.strictEqual(
  gasCtx.scrubEventUrl_('https://playmaker.best/games/linem_up.html?c=eyJzIjoxfQ&utm_source=share'),
  'https://playmaker.best/games/linem_up.html?utm_source=share'
);
assert.strictEqual(
  gasCtx.scrubEventUrl_('https://playmaker.best/games/linem_up.html?c&C=abc&%63=def&league=europa-league'),
  'https://playmaker.best/games/linem_up.html?league=europa-league'
);
assert.strictEqual(
  gasCtx.scrubEventUrl_('https://playmaker.best/games/linem_up.html#c=eyJzIjoxfQ'),
  'https://playmaker.best/games/linem_up.html'
);
assert.strictEqual(
  gasCtx.scrubEventUrl_('https://playmaker.best/games/linem_up.html#c'),
  'https://playmaker.best/games/linem_up.html'
);
assert.strictEqual(
  gasCtx.scrubEventUrl_('https://playmaker.best/games/linem_up.html#%63=eyJzIjoxfQ'),
  'https://playmaker.best/games/linem_up.html'
);
assert.strictEqual(
  gasCtx.scrubEventUrl_('https://playmaker.best/games/linem_up.html?league=europa-league#foo=1&c=eyJzIjoxfQ'),
  'https://playmaker.best/games/linem_up.html?league=europa-league'
);
assert.strictEqual(
  gasCtx.scrubEventUrl_('https://playmaker.best/games/linem_up.html?league=mundial#section'),
  'https://playmaker.best/games/linem_up.html?league=mundial#section'
);
assert.strictEqual(
  gasCtx.scrubEventUrl_('https://playmaker.best/games/linem_up.html#league=AB12CD&%6Ceague=XY98ZW'),
  'https://playmaker.best/games/linem_up.html'
);
assert.strictEqual(
  gasCtx.scrubEventUrl_('https://playmaker.best/games/linem_up.html?league=%E0%A4%A&%E0%A4%A=1#%E0%A4%A=1'),
  'https://playmaker.best/games/linem_up.html?%E0%A4%A=1#%E0%A4%A=1'
);

// 3. Verify all 8 newly protected events survive pre-consent queue overflow (PRE_CONSENT_QUEUE_MAX = 20)
const makeStorage = () => {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
};

const fetchCalls = [];
const localStorage = makeStorage();
const sessionStorage = makeStorage();
const docListeners = {};
const winListeners = {};
const document = {
  documentElement: { lang: 'en', getAttribute: () => null, setAttribute: () => {} },
  body: {
    getAttribute: () => null,
    dataset: {},
    classList: { add: () => {}, remove: () => {}, contains: () => false },
    appendChild: () => {},
  },
  referrer: '',
  readyState: 'loading',
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  createElement: () => ({
    style: {},
    setAttribute: () => {},
    getAttribute: () => null,
    appendChild: () => {},
    querySelector: () => null,
    querySelectorAll: () => [],
    classList: { add: () => {}, remove: () => {}, toggle: () => {}, contains: () => false },
    addEventListener: () => {},
  }),
  addEventListener: (ev, fn) => {
    (docListeners[ev] = docListeners[ev] || []).push(fn);
  },
  removeEventListener: () => {},
};
const windowObj = {
  location: new URL('https://playmaker.best/games/linem_up.html?league=europa-league'),
  document,
  localStorage,
  sessionStorage,
  navigator: { onLine: true, language: 'en-US', userAgent: 'node-test' },
  matchMedia: () => ({ matches: false, addEventListener: () => {} }),
  addEventListener: (ev, fn) => {
    (winListeners[ev] = winListeners[ev] || []).push(fn);
  },
  removeEventListener: () => {},
  setTimeout: () => 1,
  clearTimeout: () => {},
  fetch: (url, opts) => {
    const body = opts && opts.body ? JSON.parse(opts.body) : null;
    if (body && body.type === 'analytics_batch' && Array.isArray(body.events)) {
      for (const ev of body.events) fetchCalls.push(ev);
    } else if (body) {
      fetchCalls.push(body);
    }
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ status: 'ok' }) });
  },
};
windowObj.window = windowObj;
windowObj.self = windowObj;
windowObj.globalThis = windowObj;

const uiCtx = vm.createContext({
  window: windowObj,
  self: windowObj,
  globalThis: windowObj,
  document,
  localStorage,
  sessionStorage,
  navigator: windowObj.navigator,
  location: windowObj.location,
  fetch: windowObj.fetch,
  URL,
  URLSearchParams,
  console,
  Date,
  Math,
  JSON,
  Object,
  Array,
  String,
  Number,
  Boolean,
  RegExp,
  Set,
  Map,
  Promise,
  Error,
  setTimeout: windowObj.setTimeout,
  clearTimeout: windowObj.clearTimeout,
  CustomEvent: function CustomEvent(type, init) {
    this.type = type;
    this.detail = init && init.detail;
  },
});
vm.runInContext(footyUiCode, uiCtx, { filename: 'games/footy-ui.js' });

const FootyUI = windowObj.FootyUI;
const FootyConsent = windowObj.FootyConsent;
assert.ok(FootyUI && typeof FootyUI.trackEvent === 'function', 'FootyUI.trackEvent must be available');
assert.ok(FootyConsent && typeof FootyConsent.setConsent === 'function', 'FootyConsent.setConsent must be available');
assert.strictEqual(FootyConsent.getConsent(), null, 'Initial consent must be null');

// Fill preConsentQueue to PRE_CONSENT_QUEUE_MAX (20) with unprotected events
for (let i = 0; i < 20; i++) {
  FootyUI.trackEvent('guess', { guess: `unprotected_${i}` });
}

const newlyProtectedEvents = [
  'streak_freeze_used',
  'streak_freeze_earned',
  'streak_repaired',
  'backup_export_error',
  'backup_restore_error',
  'reminder_cta_click',
  'pwa_installed_success',
  'offline_pack_ready',
];
for (const evName of newlyProtectedEvents) {
  FootyUI.trackEvent(evName, { source: 'regression_test' });
}

// Additional unprotected events must be dropped and must not evict protected events
for (let i = 0; i < 5; i++) {
  FootyUI.trackEvent('hint', { hintType: `overflow_${i}` });
}
assert.strictEqual(fetchCalls.length, 0, 'Pre-consent events must not flush before consent grant');

FootyConsent.setConsent('granted');
const flushedNames = fetchCalls.map((e) => e && e.eventName);
for (const evName of newlyProtectedEvents) {
  assert.ok(
    flushedNames.includes(evName),
    `Newly protected event ${evName} must survive pre-consent queue overflow; got: ${JSON.stringify(flushedNames)}`
  );
}
assert.ok(
  !flushedNames.includes('hint'),
  `Unprotected overflow events must be dropped when queue is full; got: ${JSON.stringify(flushedNames)}`
);
assert.strictEqual(
  flushedNames.filter((n) => n === 'guess').length,
  12,
  'Exactly 8 unprotected guess events should have been evicted to make room for the 8 protected events'
);

console.log('URL_SCRUBBING_AND_PRE_CONSENT_PROTECTION_OK');
"""
        proc = subprocess.run(
            ["node", "-e", node_script],
            cwd=REPO_ROOT,
            env=dict(os.environ, REPO_ROOT=REPO_ROOT),
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(
            proc.returncode,
            0,
            f"URL scrubbing & pre-consent protection test failed:\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}",
        )
        self.assertIn("URL_SCRUBBING_AND_PRE_CONSENT_PROTECTION_OK", proc.stdout)

    def test_league_and_locale_analytics_allowlist_parity(self):
        """CI parity gate: shipped league hubs, analytics.js, footy-consent-init.js, GAS, core.js, delegated-analytics.js, and data/locales.json must stay in sync."""

        def _read_rel(rel_path):
            with open(os.path.join(REPO_ROOT, rel_path), encoding="utf-8") as fh:
                return fh.read()

        locales_data = json.loads(_read_rel("data/locales.json"))
        registry_locales = [entry["code"] for entry in locales_data["locales"]]
        self.assertGreaterEqual(len(registry_locales), 3)
        self.assertIn("pt", registry_locales)

        # 1. Discover every shipped league hub directory across EN, ES, and PT
        shipped_league_dirs = set()
        for rel_dir in ("leagues", os.path.join("es", "ligas"), os.path.join("pt", "ligas")):
            full_dir = os.path.join(REPO_ROOT, rel_dir)
            if not os.path.isdir(full_dir):
                continue
            for entry in os.listdir(full_dir):
                if os.path.isdir(os.path.join(full_dir, entry)):
                    shipped_league_dirs.add(
                        "world-cup" if entry in {"mundial", "copa-do-mundo"} else entry
                    )

        self.assertIn("brasileirao", shipped_league_dirs)
        self.assertIn("copa-libertadores", shipped_league_dirs)
        self.assertEqual(len(shipped_league_dirs), 10)

        # 2. Verify src/footy-ui/js/analytics.js LEAGUE_SLUGS matches all shipped league hubs
        analytics_src = _read_rel("src/footy-ui/js/analytics.js")
        league_match = re.search(
            r"const\s+LEAGUE_SLUGS\s*=\s*new\s+Set\(\s*csv\(\s*'([^']+)'\s*\)\s*\)",
            analytics_src,
        )
        self.assertIsNotNone(league_match, "Could not parse LEAGUE_SLUGS in analytics.js")
        client_leagues = {s.strip() for s in league_match.group(1).split(",") if s.strip()}
        self.assertEqual(
            client_leagues,
            shipped_league_dirs,
            "src/footy-ui/js/analytics.js LEAGUE_SLUGS drifted from shipped league hub directories",
        )

        # 3. Verify google-apps-script.js PUBLIC_EVENT_URL_LEAGUE_SLUGS_ matches LEAGUE_SLUGS + mundial
        gas_src = _read_rel("google-apps-script.js")
        gas_block_match = re.search(
            r"const\s+PUBLIC_EVENT_URL_LEAGUE_SLUGS_\s*=\s*\{([^}]+)\}",
            gas_src,
            re.S,
        )
        self.assertIsNotNone(
            gas_block_match,
            "Could not parse PUBLIC_EVENT_URL_LEAGUE_SLUGS_ in google-apps-script.js",
        )
        gas_leagues = set(
            re.findall(
                r"(?:['\"]([a-z0-9-]+)['\"]|([a-z0-9-]+))\s*:\s*true", gas_block_match.group(1)
            )
        )
        gas_league_set = {a or b for a, b in gas_leagues}
        expected_url_leagues = client_leagues | {"mundial", "copa-do-mundo"}
        self.assertEqual(
            gas_league_set,
            expected_url_leagues,
            "google-apps-script.js PUBLIC_EVENT_URL_LEAGUE_SLUGS_ drifted from LEAGUE_SLUGS + mundial + copa-do-mundo",
        )

        # 4. Verify games/footy-consent-init.js pre-gtag sanitizer accepts every public league slug and rejects private/unknown codes
        consent_src = _read_rel("games/footy-consent-init.js")
        pub_match = re.search(r"const\s+pub\s*=\s*(/[^;]+/[a-z]*);", consent_src)
        self.assertIsNotNone(pub_match, "Could not parse pub regex in games/footy-consent-init.js")
        node_parity = f"""
const assert = require('assert');
const pub = {pub_match.group(1)};
const expected = {json.dumps(sorted(expected_url_leagues))};
for (const slug of expected) {{
  assert.strictEqual(pub.test(slug), true, `footy-consent-init.js pub regex must accept ${{slug}}`);
}}
for (const bad of ['AB12CD', 'unknown-league', 'xyz987', '']) {{
  assert.strictEqual(pub.test(bad), false, `footy-consent-init.js pub regex must reject ${{bad}}`);
}}
console.log('CONSENT_PUB_PARITY_OK');
"""
        proc = subprocess.run(
            ["node", "-e", node_parity],
            cwd=REPO_ROOT,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(
            proc.returncode,
            0,
            f"footy-consent-init.js parity check failed:\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}",
        )
        self.assertIn("CONSENT_PUB_PARITY_OK", proc.stdout)

        # 5. Verify locale registry parity across data/locales.json, core.js, footy-i18n.js, and delegated-analytics.js
        core_src = _read_rel("src/footy-ui/js/core.js")
        core_meta_match = re.search(r"const\s+_LOCALE_META\s*=\s*\{(.*?)\n\};", core_src, re.S)
        self.assertIsNotNone(core_meta_match, "Could not parse _LOCALE_META in core.js")
        core_locales = re.findall(r"^\s*([a-z]{2})\s*:\s*\{", core_meta_match.group(1), re.M)
        self.assertEqual(
            set(core_locales),
            set(registry_locales),
            "src/footy-ui/js/core.js _LOCALE_META drifted from data/locales.json",
        )

        i18n_src = _read_rel("games/footy-i18n.js")
        i18n_match = re.search(r"const\s+SUPPORTED_LOCALES\s*=\s*\[([^\]]+)\]", i18n_src)
        self.assertIsNotNone(i18n_match, "Could not parse SUPPORTED_LOCALES in games/footy-i18n.js")
        i18n_locales = re.findall(r"['\"]([a-z]{2})['\"]", i18n_match.group(1))
        self.assertEqual(
            set(i18n_locales),
            set(registry_locales),
            "games/footy-i18n.js SUPPORTED_LOCALES drifted from data/locales.json",
        )

        delegated_src = _read_rel("src/footy-ui/js/delegated-analytics.js")
        self.assertIn(
            "isSupportedLocale",
            delegated_src,
            "delegated-analytics.js must reuse isSupportedLocale from core.js",
        )
        self.assertNotIn(
            "v === 'en' || v === 'es'",
            delegated_src,
            "delegated-analytics.js must not hardcode binary en/es locale allowlist",
        )
        self.assertNotIn(
            "LOBBY_HREF_RE = /^\\/(?:es\\/?)?$/i",
            delegated_src,
            "delegated-analytics.js must not hardcode ES-only LOBBY_HREF_RE",
        )

    def test_pt_br_slugs_breadcrumbs_and_cross_locale_html_parity(self):
        """Cross-locale CI parity: every EN/ES/PT league-mode slug resolves, every breadcrumb <nav> is excluded by isBc, and non-breadcrumb <nav> elements are preserved."""
        from scripts.jsonld_graph import _CURATED_MODE_PT_SLUGS, _CURATED_MODE_SPECS

        expected_slug_to_game = {}
        for gid, _m_en, _m_es, slug_en, slug_es in _CURATED_MODE_SPECS:
            expected_slug_to_game[slug_en] = gid
            expected_slug_to_game[slug_es] = gid
        for gid, slug_pt in _CURATED_MODE_PT_SLUGS.items():
            expected_slug_to_game[slug_pt] = gid
        self.assertEqual(len(_CURATED_MODE_PT_SLUGS), 12)

        league_mode_href_re = re.compile(
            r'href="(/(?:(?:es|pt)/)?(?:leagues|ligas)/([a-z0-9-]+)/([a-z0-9-]+)/?)"',
            re.I,
        )

        def _extract_league_mode_hrefs(rel_path):
            with open(os.path.join(REPO_ROOT, rel_path), encoding="utf-8") as fh:
                html = fh.read()
            return [m.group(1) for m in league_mode_href_re.finditer(html)]

        pt_ligas_hrefs = _extract_league_mode_hrefs("pt/ligas/index.html")
        pt_pratica_hrefs = _extract_league_mode_hrefs("pt/jogar/pratica/index.html")
        self.assertEqual(
            len(pt_ligas_hrefs),
            109,
            f"Expected 109 PT-BR league-mode links on pt/ligas/index.html, found {len(pt_ligas_hrefs)}",
        )
        self.assertEqual(
            len(pt_pratica_hrefs),
            8,
            f"Expected 8 PT-BR league-mode links on pt/jogar/pratica/index.html, found {len(pt_pratica_hrefs)}",
        )

        hub_mode_links_by_page = {
            "https://playmaker.best/leagues/": _extract_league_mode_hrefs("leagues/index.html"),
            "https://playmaker.best/es/ligas/": _extract_league_mode_hrefs("es/ligas/index.html"),
            "https://playmaker.best/pt/ligas/": pt_ligas_hrefs,
            "https://playmaker.best/play/practice/": _extract_league_mode_hrefs(
                "play/practice/index.html"
            ),
            "https://playmaker.best/es/jugar/practica/": _extract_league_mode_hrefs(
                "es/jugar/practica/index.html"
            ),
            "https://playmaker.best/pt/jogar/pratica/": pt_pratica_hrefs,
        }

        non_breadcrumb_labels = {
            "Date navigation",
            "Navegación por fecha",
            "Navegação por data",
            "Selector de liga",
            "Seletor de liga",
            "League selector",
        }
        generated_hub_roots = (
            "leagues",
            "guides",
            "clubs",
            "nations",
            "play",
            "trivia",
            "answers",
            "awards",
            os.path.join("es", "ligas"),
            os.path.join("es", "guias"),
            os.path.join("es", "clubes"),
            os.path.join("es", "selecciones"),
            os.path.join("es", "jugar"),
            os.path.join("es", "trivia"),
            os.path.join("es", "respuestas"),
            os.path.join("es", "premios"),
            os.path.join("pt", "ligas"),
            os.path.join("pt", "guias"),
            os.path.join("pt", "clubes"),
            os.path.join("pt", "selecoes"),
            os.path.join("pt", "jogar"),
            os.path.join("pt", "respostas"),
        )
        scan_roots = (
            "leagues",
            "guides",
            "clubs",
            "nations",
            "play",
            "trivia",
            "answers",
            "awards",
            "es",
            "pt",
        )
        main_re = re.compile(r"<main\b[^>]*>(.*?)</main>", re.S | re.I)
        nav_re = re.compile(r"<nav\b([^>]*)>", re.I)
        aria_re = re.compile(r'aria-label="([^"]*)"', re.I)

        breadcrumb_nav_variants = set()
        non_breadcrumb_nav_variants = set()
        missing_marker_pages = []
        misflagged_non_bc_pages = []

        for root_rel in scan_roots:
            full_root = os.path.join(REPO_ROOT, root_rel)
            if not os.path.isdir(full_root):
                continue
            for dirpath, _dirnames, filenames in os.walk(full_root):
                for fname in sorted(filenames):
                    if not fname.endswith(".html"):
                        continue
                    abs_path = os.path.join(dirpath, fname)
                    rel_path = os.path.relpath(abs_path, REPO_ROOT)
                    with open(abs_path, encoding="utf-8") as fh:
                        html = fh.read()
                    main_match = main_re.search(html)
                    if not main_match:
                        continue
                    is_generated_hub = any(
                        rel_path == g or rel_path.startswith(g + os.sep)
                        for g in generated_hub_roots
                    )
                    for nav_match in nav_re.finditer(main_match.group(1)):
                        attrs = nav_match.group(1)
                        aria_match = aria_re.search(attrs)
                        aria_label = aria_match.group(1) if aria_match else ""
                        has_data_bc = 'data-breadcrumb="true"' in attrs
                        if aria_label in non_breadcrumb_labels:
                            non_breadcrumb_nav_variants.add(aria_label)
                            if has_data_bc:
                                misflagged_non_bc_pages.append((rel_path, aria_label))
                        else:
                            breadcrumb_nav_variants.add((aria_label, has_data_bc))
                            if is_generated_hub and not has_data_bc:
                                missing_marker_pages.append((rel_path, aria_label))

        self.assertEqual(
            missing_marker_pages,
            [],
            f"Generated hub breadcrumb <nav> elements missing data-breadcrumb='true': {missing_marker_pages[:10]}",
        )
        self.assertEqual(
            misflagged_non_bc_pages,
            [],
            f"Non-breadcrumb <nav> elements must not have data-breadcrumb='true': {misflagged_non_bc_pages[:10]}",
        )
        self.assertIn("Navegação por data", non_breadcrumb_nav_variants)
        self.assertIn("Seletor de liga", non_breadcrumb_nav_variants)

        node_script = r"""
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const repoRoot = process.env.REPO_ROOT;
const shellSrc = fs.readFileSync(path.join(repoRoot, 'games', 'footy-shell.js'), 'utf8');
const expectedSlugMap = JSON.parse(process.env.EXPECTED_SLUG_MAP_JSON);
const hubModeLinksByPage = JSON.parse(process.env.HUB_MODE_LINKS_JSON);
const breadcrumbVariants = JSON.parse(process.env.BREADCRUMB_VARIANTS_JSON);
const nonBreadcrumbLabels = JSON.parse(process.env.NON_BREADCRUMB_LABELS_JSON);

function makeNode(tagName, opts = {}) {
  const attrs = Object.assign({}, opts.attrs || {});
  const node = {
    tagName: String(tagName || 'div').toUpperCase(),
    id: opts.id || attrs.id || '',
    className: opts.className || '',
    href: opts.href || attrs.href || '',
    textContent: opts.textContent || '',
    parentElement: null,
    parentNode: null,
    children: [],
    dataset: Object.assign({}, opts.dataset || {}),
    attributes: attrs,
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attributes, name)
        ? this.attributes[name]
        : null;
    },
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    },
    hasAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attributes, name);
    },
    appendChild(child) {
      child.parentElement = this;
      child.parentNode = this;
      this.children.push(child);
      return child;
    },
    matches() {
      return false;
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
  };
  return node;
}

function bootShell(urlStr) {
  const u = new URL(urlStr);
  const beaconCalls = [];
  const fetchCalls = [];
  const listeners = {};
  const body = makeNode('body');
  body.addEventListener = (type, fn) => {
    (listeners[type] = listeners[type] || []).push(fn);
  };
  body.dispatchEvent = (type, ev) => {
    for (const fn of listeners[type] || []) fn(ev);
  };
  const doc = {
    body,
    head: makeNode('head'),
    documentElement: {
      lang: u.pathname.startsWith('/pt/') ? 'pt-BR' : u.pathname.startsWith('/es/') ? 'es' : 'en',
      style: { setProperty() {} },
    },
    readyState: 'complete',
    visibilityState: 'visible',
    addEventListener() {},
    removeEventListener() {},
    createElement(t) { return makeNode(t); },
    getElementById(id) { return id === 'fa-feedback-modal' ? makeNode('div') : null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  const storage = new Map([['playmaker_cookie_consent', 'granted']]);
  const ls = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
  };
  const pushPayload = (arr, raw) => {
    const parsed = JSON.parse(String(raw || '{}'));
    if (parsed && parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
      parsed.events.forEach((ev) => arr.push(ev));
    } else {
      arr.push(parsed);
    }
  };
  const win = {
    location: {
      href: u.href,
      origin: u.origin,
      pathname: u.pathname,
      search: u.search,
      hash: u.hash,
      hostname: u.hostname,
    },
    document: doc,
    localStorage: ls,
    sessionStorage: ls,
    navigator: {
      onLine: true,
      sendBeacon(url, payload) {
        pushPayload(beaconCalls, payload);
        return true;
      },
    },
    fetch(url, init) {
      if (init?.body) pushPayload(fetchCalls, init.body);
      return Promise.resolve({ ok: true });
    },
    addEventListener() {},
    URL,
    URLSearchParams,
    console,
    setTimeout: (fn, ms) => {
      if (ms === 5000 && typeof fn === 'function') {
        fn();
        return null;
      }
      return 0;
    },
    clearTimeout() {},
  };
  win.window = win;
  win.self = win;
  win.globalThis = win;
  const ctx = vm.createContext(win);
  vm.runInContext(shellSrc, ctx);
  return { body, beaconCalls, fetchCalls };
}

// 1. Every EN/ES/PT mode slug from scripts/jsonld_graph.py resolves cleanly without data-game-id
{
  const { body, beaconCalls } = bootShell('https://playmaker.best/pt/ligas/');
  for (const [slug, expectedGameId] of Object.entries(expectedSlugMap)) {
    const href = `/pt/ligas/premier-league/${slug}/`;
    const anchor = makeNode('a', { attrs: { href } });
    beaconCalls.length = 0;
    body.dispatchEvent('click', { target: anchor });
    assert.strictEqual(beaconCalls.length, 1, `Slug ${slug} (${href}) must emit league_hub_game_click`);
    assert.strictEqual(beaconCalls[0].eventName, 'league_hub_game_click');
    assert.strictEqual(beaconCalls[0].to_game, expectedGameId, `Slug ${slug} resolved to ${beaconCalls[0].to_game} instead of ${expectedGameId}`);
    assert.strictEqual(beaconCalls[0].league_id, 'premier-league');
  }
}

// 2. Every live league-mode link on compiled EN/ES/PT /ligas/, /leagues/, and practice hubs emits expected event
for (const [pageUrl, hrefs] of Object.entries(hubModeLinksByPage)) {
  const isLeaguesHub = /\/(?:leagues|ligas)\/$/.test(pageUrl);
  const { body, beaconCalls } = bootShell(pageUrl);
  const main = makeNode('main');
  body.appendChild(main);
  for (const href of hrefs) {
    const parts = href.replace(/^\/+|\/+$/g, '').split('/');
    const modeSlug = parts[parts.length - 1];
    const rawLeague = parts[parts.length - 2];
    const expectedLeague = rawLeague === 'mundial' || rawLeague === 'copa-do-mundo' ? 'world-cup' : rawLeague;
    const expectedGameId = expectedSlugMap[modeSlug];
    assert.ok(expectedGameId, `Compiled link ${href} on ${pageUrl} has unknown mode slug ${modeSlug}`);
    const anchor = makeNode('a', { attrs: { href } });
    main.appendChild(anchor);
    beaconCalls.length = 0;
    body.dispatchEvent('click', { target: anchor });
    assert.strictEqual(beaconCalls.length, 1, `Live link ${href} on ${pageUrl} must emit 1 event`);
    assert.strictEqual(
      beaconCalls[0].eventName,
      isLeaguesHub ? 'league_hub_game_click' : 'content_cta_click',
      `Unexpected eventName for ${href} on ${pageUrl}`
    );
    assert.strictEqual(beaconCalls[0].to_game, expectedGameId, `Wrong to_game for ${href} on ${pageUrl}`);
    assert.strictEqual(beaconCalls[0].league_id, expectedLeague, `Wrong league_id for ${href} on ${pageUrl}`);
    if (pageUrl.endsWith('/pt/jogar/pratica/')) {
      assert.strictEqual(beaconCalls[0].to_game, 'top_transfers');
    }
  }
}

// 3. Every breadcrumb <nav> variant (with data-breadcrumb="true" AND legacy aria-label fallback) emits 0 content_cta_click
{
  const { body, beaconCalls, fetchCalls } = bootShell('https://playmaker.best/pt/ligas/premier-league/');
  const main = makeNode('main');
  body.appendChild(main);

  for (const [ariaLabel, hasDataBc] of breadcrumbVariants) {
    // Test with actual compiled attributes
    const navAttrs = { 'aria-label': ariaLabel };
    if (hasDataBc) navAttrs['data-breadcrumb'] = 'true';
    const nav = makeNode('nav', { attrs: navAttrs });
    const homeLink = makeNode('a', { attrs: { href: '/pt/' } });
    const hubLink = makeNode('a', { attrs: { href: '/pt/ligas/premier-league/' } });
    nav.appendChild(homeLink);
    nav.appendChild(hubLink);
    main.appendChild(nav);

    beaconCalls.length = 0;
    fetchCalls.length = 0;
    body.dispatchEvent('click', { target: homeLink });
    body.dispatchEvent('click', { target: hubLink });
    assert.strictEqual(
      beaconCalls.length + fetchCalls.length,
      0,
      `Breadcrumb nav aria-label="${ariaLabel}" data-breadcrumb=${hasDataBc} must emit 0 events`
    );

    // Also test legacy cached HTML (no data-breadcrumb) for every discovered breadcrumb aria-label
    if (ariaLabel) {
      const legacyNav = makeNode('nav', { attrs: { 'aria-label': ariaLabel } });
      const legacyHome = makeNode('a', { attrs: { href: '/pt/' } });
      legacyNav.appendChild(legacyHome);
      main.appendChild(legacyNav);
      beaconCalls.length = 0;
      fetchCalls.length = 0;
      body.dispatchEvent('click', { target: legacyHome });
      assert.strictEqual(
        beaconCalls.length + fetchCalls.length,
        0,
        `Legacy cached breadcrumb nav aria-label="${ariaLabel}" must emit 0 events`
      );
    }
  }

  // Test data-breadcrumb="true" precedence even with an unrecognized aria-label
  const customNav = makeNode('nav', {
    attrs: { 'data-breadcrumb': 'true', 'aria-label': 'Custom Localized Label' },
  });
  const customHome = makeNode('a', { attrs: { href: '/pt/' } });
  customNav.appendChild(customHome);
  main.appendChild(customNav);
  beaconCalls.length = 0;
  fetchCalls.length = 0;
  body.dispatchEvent('click', { target: customHome });
  assert.strictEqual(
    beaconCalls.length + fetchCalls.length,
    0,
    'nav[data-breadcrumb="true"] must suppress content_cta_click regardless of aria-label'
  );
}

// 4. Non-breadcrumb <nav> elements (e.g. Navegação por data, Seletor de liga) are NOT matched by isBc
{
  const { body, beaconCalls } = bootShell('https://playmaker.best/pt/guias/');
  const main = makeNode('main');
  body.appendChild(main);
  for (const nonBcLabel of nonBreadcrumbLabels) {
    const nav = makeNode('nav', { attrs: { 'aria-label': nonBcLabel } });
    const lobbyLink = makeNode('a', { attrs: { href: '/pt/' } });
    nav.appendChild(lobbyLink);
    main.appendChild(nav);
    beaconCalls.length = 0;
    body.dispatchEvent('click', { target: lobbyLink });
    assert.strictEqual(
      beaconCalls.length,
      1,
      `Non-breadcrumb nav aria-label="${nonBcLabel}" must NOT be excluded by isBc`
    );
    assert.strictEqual(beaconCalls[0].eventName, 'content_cta_click');
    assert.strictEqual(beaconCalls[0].to_game, 'lobby');
  }
}
{
  // Verify archive date nav inside <nav aria-label="Navegação por data"> keeps archive_date_nav tracking
  const { body, beaconCalls } = bootShell('https://playmaker.best/pt/respostas/2026-12-29/');
  const main = makeNode('main');
  const dateNav = makeNode('nav', { attrs: { 'aria-label': 'Navegação por data' } });
  const prevDate = makeNode('a', { attrs: { href: '/pt/respostas/2026-12-28/' } });
  dateNav.appendChild(prevDate);
  main.appendChild(dateNav);
  body.appendChild(main);
  beaconCalls.length = 0;
  body.dispatchEvent('click', { target: prevDate });
  assert.strictEqual(beaconCalls.length, 1, 'Navegação por data link must still emit content_cta_click');
  assert.strictEqual(beaconCalls[0].eventName, 'content_cta_click');
  assert.strictEqual(beaconCalls[0].method, 'archive_date_nav');
  assert.strictEqual(beaconCalls[0].target, '2026-12-28');
}

// 5. PT-BR marketing open-challenge hero CTA parity
{
  const { body, beaconCalls } = bootShell('https://playmaker.best/pt/marketing.html');
  const heroAnchor = makeNode('a', { attrs: { href: 'jogar/desafio-online/' } });
  beaconCalls.length = 0;
  body.dispatchEvent('click', { target: heroAnchor });
  assert.strictEqual(beaconCalls.length, 1, 'PT marketing open_challenge CTA must emit 1 event');
  assert.strictEqual(beaconCalls[0].eventName, 'content_cta_click');
  assert.strictEqual(beaconCalls[0].from_game, 'marketing');
  assert.strictEqual(beaconCalls[0].target, 'open_challenge');
  assert.strictEqual(beaconCalls[0].to_game, 'play');
  assert.strictEqual(beaconCalls[0].method, 'marketing_hero_cta');
}

console.log('CROSS_LOCALE_PT_BR_ANALYTICS_PARITY_OK');
"""
        env = dict(
            os.environ,
            REPO_ROOT=REPO_ROOT,
            EXPECTED_SLUG_MAP_JSON=json.dumps(expected_slug_to_game),
            HUB_MODE_LINKS_JSON=json.dumps(hub_mode_links_by_page),
            BREADCRUMB_VARIANTS_JSON=json.dumps(sorted(breadcrumb_nav_variants)),
            NON_BREADCRUMB_LABELS_JSON=json.dumps(sorted(non_breadcrumb_nav_variants)),
        )
        proc = subprocess.run(
            ["node", "-e", node_script],
            cwd=REPO_ROOT,
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(
            proc.returncode,
            0,
            f"Cross-locale PT-BR analytics parity test failed:\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}",
        )
        self.assertIn("CROSS_LOCALE_PT_BR_ANALYTICS_PARITY_OK", proc.stdout)

    def test_archive_browser_analytics_serialization_and_contract(self):
        """Verify Archive Browser events pass real analytics.js serialization without UTM source overwrite."""
        permalink_path = os.path.join(REPO_ROOT, "games", "footy-permalink.js")
        with open(permalink_path, encoding="utf-8") as f:
            permalink_src = f.read()

        # Static contract checks on games/footy-permalink.js
        open_match = re.search(
            r"trackEvent\?\.\(\s*['\"]archive_browser_open['\"]\s*,\s*\{([^}]+)\}",
            permalink_src,
        )
        self.assertIsNotNone(open_match, "archive_browser_open trackEvent call not found")
        self.assertIn("entry_source:", open_match.group(1))
        self.assertNotRegex(open_match.group(1), r"(?<!entry_)source\s*:")
        self.assertIn("'archive_browser_filter'", permalink_src)
        self.assertIn("'archive_browser_jump_error'", permalink_src)

        node_script = r"""
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = process.env.REPO_ROOT;
const i18nCode = fs.readFileSync(path.join(root, 'games', 'footy-i18n.js'), 'utf8');
const uiCode = fs.readFileSync(path.join(root, 'games', 'footy-ui.js'), 'utf8');
const permalinkCode = fs.readFileSync(path.join(root, 'games', 'footy-permalink.js'), 'utf8');

function createEl(tagName = 'DIV', id = '') {
  const attrs = {};
  const listeners = {};
  const el = {
    tagName: String(tagName).toUpperCase(),
    id,
    value: '',
    disabled: false,
    hidden: false,
    style: {},
    textContent: '',
    innerHTML: '',
    children: [],
    classList: { add() {}, remove() {}, contains: () => false },
    setAttribute(k, v) { attrs[k] = String(v); if (k === 'id') el.id = String(v); },
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null; },
    appendChild(c) { el.children.push(c); return c; },
    remove() {},
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    removeEventListener() {},
    dispatch(type, ev = {}) {
      const event = { target: el, preventDefault() {}, stopPropagation() {}, ...ev };
      (listeners[type] || []).forEach((fn) => fn(event));
    },
    focus() {},
    contains: () => false,
    closest: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  return el;
}

const webhookEvents = [];
const gtagCalls = [];
const pushPayload = (raw) => {
  const parsed = JSON.parse(String(raw || '{}'));
  if (parsed && parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
    parsed.events.forEach((ev) => webhookEvents.push(ev));
  } else {
    webhookEvents.push(parsed);
  }
};

const lsMap = { playmaker_cookie_consent: 'granted' };
let jumpForm = null;
let jumpInput = null;
const doc = {
  readyState: 'loading',
  visibilityState: 'visible',
  activeElement: null,
  referrer: '',
  documentElement: { lang: 'en', style: { setProperty() {} } },
  head: createEl('HEAD', 'head'),
  body: createEl('BODY', 'body'),
  scripts: [],
  currentScript: null,
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  createElement(tag) {
    const el = createEl(tag);
    if (tag === 'div') {
      const origSet = el.setAttribute;
      el.setAttribute = (k, v) => {
        origSet(k, v);
        if (k === 'role' && v === 'dialog' && !jumpForm) {
          jumpForm = createEl('FORM');
          jumpInput = createEl('INPUT', 'fa-ab-jump-input');
          el.querySelector = (sel) => {
            if (sel === '[data-ab-jump-form]') return jumpForm;
            if (sel === '#fa-ab-jump-input') return jumpInput;
            return null;
          };
        }
      };
    }
    return el;
  },
  addEventListener() {},
  removeEventListener() {},
};

const sandbox = {
  console,
  Date,
  Math,
  JSON,
  Set,
  Map,
  Promise,
  URL,
  URLSearchParams,
  encodeURIComponent,
  decodeURIComponent,
  setTimeout: (fn, ms) => { if (ms === 5000 && typeof fn === 'function') fn(); return 0; },
  clearTimeout() {},
  document: doc,
  localStorage: {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(lsMap, k) ? lsMap[k] : null),
    setItem: (k, v) => { lsMap[k] = String(v); },
    removeItem: (k) => { delete lsMap[k]; },
  },
  sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  navigator: {
    userAgent: 'Mozilla/5.0',
    onLine: true,
    sendBeacon(_url, payload) { pushPayload(payload); return true; },
  },
  fetch(_url, init) { if (init?.body) pushPayload(init.body); return Promise.resolve({ ok: true }); },
  gtag(...args) { gtagCalls.push(args); },
  location: {
    origin: 'https://playmaker.best',
    hostname: 'playmaker.best',
    pathname: '/games/club_connect.html',
    search: '?utm_source=twitter',
    hash: '',
    href: 'https://playmaker.best/games/club_connect.html?utm_source=twitter',
  },
  matchMedia: () => ({ matches: false, addEventListener() {} }),
  addEventListener() {},
  removeEventListener() {},
  GAME_ID: 'club_connect',
};
sandbox.window = sandbox;
sandbox.self = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(i18nCode, sandbox);
vm.runInContext(uiCode, sandbox);
vm.runInContext(permalinkCode, sandbox);

const { FootyUI } = sandbox;
const todayNum = FootyUI.getGamePuzzleNum('club_connect');
const modal = FootyUI.openArchiveBrowser('club_connect', { source: 'header_badge' });

const filterBtn = createEl('BUTTON');
filterBtn.setAttribute('data-ab-filter', 'unplayed');
filterBtn.closest = (s) => (s === '[data-ab-filter]' ? filterBtn : null);
modal.element.dispatch('click', { target: filterBtn });

jumpInput.value = 'abc';
jumpForm.dispatch('submit');

const pastLink = createEl('A');
pastLink.setAttribute('data-ab-pnum', String(todayNum - 1));
pastLink.closest = (s) => (s === 'a[data-ab-pnum]' ? pastLink : null);
modal.element.dispatch('click', { target: pastLink });

const modal2 = FootyUI.openArchiveBrowser('club_connect', { source: 'lobby_card' });
const todayLink = createEl('A');
todayLink.setAttribute('data-ab-pnum', String(todayNum));
todayLink.closest = (s) => (s === 'a[data-ab-pnum]' ? todayLink : null);
modal2.element.dispatch('click', { target: todayLink });

FootyUI.flushAnalytics?.();

const openEv = webhookEvents.find((e) => e.eventName === 'archive_browser_open' && e.entry_source === 'header_badge');
assert.ok(openEv, 'archive_browser_open must preserve entry_source through real analytics.js');
assert.strictEqual(openEv.source, 'twitter', 'payload.source must preserve UTM utm_source');
assert.ok(
  gtagCalls.some((c) => c[0] === 'event' && c[1] === 'archive_browser_open' && c[2]?.entry_source === 'header_badge'),
  'GA4 gtag must receive entry_source on archive_browser_open'
);

const filterEv = webhookEvents.find((e) => e.eventName === 'archive_browser_filter');
assert.ok(filterEv && filterEv.setting === 'status' && filterEv.value === 'unplayed');

const jumpErrEv = webhookEvents.find((e) => e.eventName === 'archive_browser_jump_error');
assert.ok(jumpErrEv && jumpErrEv.reason === 'not_a_number');

const replayEv = webhookEvents.find((e) => e.eventName === 'archive_replay_click');
assert.ok(replayEv && replayEv.surface === 'archive_browser' && replayEv.source === 'twitter');

const dailyEv = webhookEvents.find((e) => e.eventName === 'daily_return_click');
assert.ok(dailyEv && dailyEv.surface === 'archive_browser' && dailyEv.source === 'twitter');

console.log('ARCHIVE_BROWSER_ANALYTICS_SERIALIZATION_OK');
"""
        proc = subprocess.run(
            ["node", "-e", node_script],
            cwd=REPO_ROOT,
            env=dict(os.environ, REPO_ROOT=REPO_ROOT),
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(
            proc.returncode,
            0,
            f"Archive browser analytics serialization test failed:\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}",
        )
        self.assertIn("ARCHIVE_BROWSER_ANALYTICS_SERIALIZATION_OK", proc.stdout)


INTERNAL_ANALYTICS_CONTROL_FLAGS = frozenset({"useBeacon", "keepalive"})
GA4_ONLY_CLIENT_EVENT_KEYS = frozenset()

ANALYTICS_TO_GAS_KEY_ALIASES = {
    "game_id": "gameId",
    "puzzle_num": "puzzleNum",
    "contentPuzzleId": "puzzleId",
    "livesLeft": "lives",
    "correct": "isCorrect",
    "slot": "step",
    "share_channel": "shareChannel",
    "share_url": "shareUrl",
    "shareSurface": "share_surface",
    "leagueId": "league_id",
}


def _extract_balanced_brace_block(content, open_brace_index):
    """Extract a balanced {...} substring starting at open_brace_index."""
    depth = 0
    in_single = False
    in_double = False
    in_template = False
    in_line_comment = False
    in_block_comment = False
    i = open_brace_index
    n = len(content)
    while i < n:
        ch = content[i]
        nxt = content[i + 1] if i + 1 < n else ""
        if in_line_comment:
            if ch == "\n":
                in_line_comment = False
        elif in_block_comment:
            if ch == "*" and nxt == "/":
                in_block_comment = False
                i += 1
        elif in_single:
            if ch == "\\":
                i += 1
            elif ch == "'":
                in_single = False
        elif in_double:
            if ch == "\\":
                i += 1
            elif ch == '"':
                in_double = False
        elif in_template:
            if ch == "\\":
                i += 1
            elif ch == "`":
                in_template = False
        else:
            if ch == "/" and nxt == "/":
                in_line_comment = True
                i += 1
            elif ch == "/" and nxt == "*":
                in_block_comment = True
                i += 1
            elif ch == "'":
                in_single = True
            elif ch == '"':
                in_double = True
            elif ch == "`":
                in_template = True
            elif ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0:
                    return content[open_brace_index : i + 1]
        i += 1
    return None


def _extract_object_literal_keys(obj_literal):
    """Return (explicit_keys, spread_identifiers) from a JS object literal '{ ... }'."""
    s = obj_literal.strip()
    if s.startswith("{") and s.endswith("}"):
        s = s[1:-1]
    keys = set()
    spreads = set()
    for part in _split_top_level_args(s):
        cleaned = re.sub(r"//[^\n]*", "", part)
        cleaned = re.sub(r"/\*.*?\*/", "", cleaned, flags=re.S).strip()
        if not cleaned:
            continue
        if cleaned.startswith("..."):
            spread_match = re.match(r"^\.\.\.\s*([A-Za-z_$][A-Za-z0-9_$]*)", cleaned)
            if spread_match:
                spreads.add(spread_match.group(1))
            continue
        key_match = re.match(
            r"^(?:['\"]([A-Za-z0-9_$]+)['\"]|([A-Za-z_$][A-Za-z0-9_$]*))\s*(?::|$)", cleaned
        )
        if key_match:
            keys.add(key_match.group(1) or key_match.group(2))
    return keys, spreads


def _extract_local_object_keys_before(content, var_name, call_start_idx):
    """Resolve keys defined on a local payload object variable prior to a trackEvent() call."""
    prefix = content[:call_start_idx]
    decl_matches = list(
        re.finditer(rf"\b(?:const|let|var)\s+{re.escape(var_name)}\s*=\s*\{{", prefix)
    )
    if not decl_matches:
        return set()
    last_decl = decl_matches[-1]
    obj_block = _extract_balanced_brace_block(prefix, last_decl.end() - 1)
    keys = set()
    if obj_block:
        lit_keys, spreads = _extract_object_literal_keys(obj_block)
        keys |= lit_keys
        for sp in spreads:
            keys |= _extract_local_object_keys_before(prefix, sp, last_decl.start())
    tail = prefix[last_decl.end() :]
    for assign_match in re.finditer(
        rf"\b{re.escape(var_name)}\.([A-Za-z_$][A-Za-z0-9_$]*)\s*=", tail
    ):
        keys.add(assign_match.group(1))
    return keys


def _extract_emitted_track_event_keys(emitter_sources):
    """Scan JS emitter files for all keys passed to trackEvent(eventName, params) and local FootyUI.trackEvent wrappers/aliases."""
    emitted = {}
    for rel_path, content in emitter_sources.items():
        skip_ranges = []
        # Skip the trackEvent function declaration itself in analytics.js when scanning callers
        decl_match = re.search(r"\bexport\s+function\s+trackEvent\s*\([^)]*\)\s*\{", content)
        if decl_match:
            fn_block = _extract_balanced_brace_block(content, decl_match.end() - 1)
            if fn_block:
                skip_ranges.append((decl_match.start(), decl_match.end() - 1 + len(fn_block)))

        # Detect local wrapper functions and variable aliases that delegate to FootyUI.trackEvent
        local_track_aliases = set()
        for fn_match in re.finditer(
            r"\bfunction\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*,\s*([A-Za-z_$][A-Za-z0-9_$]*)[^)]*\)\s*\{",
            content,
        ):
            fn_name, ev_param, params_param = (
                fn_match.group(1),
                fn_match.group(2),
                fn_match.group(3),
            )
            if fn_name == "trackEvent":
                continue
            fn_block = _extract_balanced_brace_block(content, fn_match.end() - 1)
            if fn_block and re.search(
                rf"\bFootyUI(?:\?\.)?\.trackEvent(?:\?\.)?\s*\(\s*{re.escape(ev_param)}\s*,\s*[^)]*\b{re.escape(params_param)}\b",
                fn_block,
            ):
                local_track_aliases.add(fn_name)
                skip_ranges.append((fn_match.start(), fn_match.end() - 1 + len(fn_block)))

        for alias_match in re.finditer(
            r"\b(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*[^;]*\bFootyUI(?:\?\.)?\.trackEvent\b",
            content,
        ):
            alias_name = alias_match.group(1)
            if alias_name != "trackEvent":
                local_track_aliases.add(alias_name)

        call_patterns = [r"(?<!function\s)\btrackEvent(?:\?\.)?\s*\("]
        for alias_name in sorted(local_track_aliases):
            call_patterns.append(
                rf"(?<!function\s)(?<![.\w$])\b{re.escape(alias_name)}(?:\?\.)?\s*\("
            )
        combined_pattern = "|".join(call_patterns)

        for match in re.finditer(combined_pattern, content):
            if any(start <= match.start() < end for start, end in skip_ranges):
                continue
            raw_args = _extract_balanced_call_args(content, match.end() - 1)
            if not raw_args:
                continue
            args = _split_top_level_args(raw_args)
            if len(args) < 2:
                continue
            param_expr = args[1].strip()
            found_keys = set()
            if param_expr.startswith("{") and param_expr.endswith("}"):
                lit_keys, spreads = _extract_object_literal_keys(param_expr)
                found_keys |= lit_keys
                for sp in spreads:
                    found_keys |= _extract_local_object_keys_before(content, sp, match.start())
            elif re.match(r"^[A-Za-z_$][A-Za-z0-9_$]*$", param_expr):
                found_keys |= _extract_local_object_keys_before(content, param_expr, match.start())
            else:
                for brace_match in re.finditer(r"\{", param_expr):
                    sub_obj = _extract_balanced_brace_block(param_expr, brace_match.start())
                    if sub_obj:
                        lit_keys, _ = _extract_object_literal_keys(sub_obj)
                        found_keys |= lit_keys
            for key in found_keys:
                emitted.setdefault(key, set()).add(rel_path)
    return emitted


def _extract_analytics_forwarded_keys(analytics_source):
    """Extract all event parameter keys forwarded by trackEvent() in src/footy-ui/js/analytics.js."""
    decl_match = re.search(r"\bexport\s+function\s+trackEvent\s*\([^)]*\)\s*\{", analytics_source)
    if not decl_match:
        return set()
    fn_body = _extract_balanced_brace_block(analytics_source, decl_match.end() - 1) or ""
    forwarded = set(re.findall(r"\bparams\.([A-Za-z_$][A-Za-z0-9_$]*)", fn_body))
    extra_match = re.search(
        r"const\s+EXTRA_EVENT_KEYS\s*=\s*['\"]([^'\"]+)['\"]\.split\(\s*['\"],['\"]\s*\)",
        fn_body,
    )
    if extra_match:
        forwarded.update(k.strip() for k in extra_match.group(1).split(",") if k.strip())
    if "getActiveLocale(params)" in fn_body:
        forwarded.add("locale")
    return forwarded


def _extract_gas_handled_keys(gas_source):
    """Extract all payload keys handled by buildEventsRow() in google-apps-script.js."""
    decl_match = re.search(r"\bfunction\s+buildEventsRow\s*\([^)]*\)\s*\{", gas_source)
    if not decl_match:
        return set()
    fn_body = _extract_balanced_brace_block(gas_source, decl_match.end() - 1) or ""
    return set(re.findall(r"\bpayload\.([A-Za-z_$][A-Za-z0-9_$]*)", fn_body))


def _check_analytics_schema_parity(emitter_sources, analytics_source, gas_source):
    """Return (emitted_keys, missing_in_analytics, missing_in_gas) across emitter, analytics.js, and GAS."""
    emitted = _extract_emitted_track_event_keys(emitter_sources)
    forwarded = _extract_analytics_forwarded_keys(analytics_source)
    gas_handled = _extract_gas_handled_keys(gas_source)

    missing_in_analytics = {}
    missing_in_gas = {}
    for key, files in sorted(emitted.items()):
        if key in INTERNAL_ANALYTICS_CONTROL_FLAGS:
            continue
        if key not in forwarded:
            missing_in_analytics[key] = sorted(files)
        if key in GA4_ONLY_CLIENT_EVENT_KEYS:
            continue
        canonical_gas_key = ANALYTICS_TO_GAS_KEY_ALIASES.get(key, key)
        if canonical_gas_key not in gas_handled:
            missing_in_gas[key] = sorted(files)
    return emitted, missing_in_analytics, missing_in_gas


if __name__ == "__main__":
    unittest.main()
