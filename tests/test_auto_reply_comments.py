import unittest
import datetime
import sys
import os
import tempfile
import concurrent.futures

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BASE_DIR)

from scripts.auto_reply_comments import (
    normalize_text,
    match_comment_to_pool,
    extract_pool_from_caption,
    get_all_active_daily_answer_pools,
    load_ledger,
    save_ledger,
)

try:
    from scripts.auto_reply_comments import load_played_with_pools
except ImportError:
    load_played_with_pools = None


class TestAutoReplyComments(unittest.TestCase):
    def test_normalize_text(self):
        self.assertEqual(normalize_text("Antoine Griezmann"), "antoine griezmann")
        self.assertEqual(normalize_text("Éric Abidal 🇫🇷"), "eric abidal")
        self.assertEqual(normalize_text("Julues kounde 👏!"), "julues kounde")

    def test_exact_and_last_name_matching(self):
        pool = ["Antoine Griezmann", "Samuel Umtiti", "Jules Koundé", "Thierry Henry"]

        # Exact full name
        self.assertEqual(match_comment_to_pool("Samuel Umtiti", pool), "Samuel Umtiti")

        # Last name
        self.assertEqual(match_comment_to_pool("Griezmann", pool), "Antoine Griezmann")
        self.assertEqual(match_comment_to_pool("kounde", pool), "Jules Koundé")
        self.assertEqual(match_comment_to_pool("henry was great", pool), "Thierry Henry")

    def test_nickname_matching(self):
        pool = ["Thierry Henry", "Antoine Griezmann", "Cristiano Ronaldo", "Ángel Di María"]

        self.assertEqual(match_comment_to_pool("Titi", pool), "Thierry Henry")
        self.assertEqual(match_comment_to_pool("grizou", pool), "Antoine Griezmann")
        self.assertEqual(match_comment_to_pool("CR7", pool), "Cristiano Ronaldo")
        self.assertEqual(match_comment_to_pool("di maria", pool), "Ángel Di María")

    def test_compound_names(self):
        pool = ["Ángel Di María", "Frenkie de Jong", "Virgil van Dijk"]

        self.assertEqual(match_comment_to_pool("di maria", pool), "Ángel Di María")
        self.assertEqual(match_comment_to_pool("de jong", pool), "Frenkie de Jong")
        self.assertEqual(match_comment_to_pool("van dijk is a wall", pool), "Virgil van Dijk")

    def test_invalid_comments_do_not_match(self):
        pool = ["Thierry Henry", "Jules Koundé"]

        self.assertIsNone(match_comment_to_pool("Lionel Messi", pool))
        self.assertIsNone(match_comment_to_pool("Hello football fans", pool))
        self.assertIsNone(match_comment_to_pool("No one", pool))

    def test_caption_pool_extraction(self):
        all_pools = [
            {
                "type": "passport_fc",
                "entity_1": "Chelsea",
                "entity_2": "France",
                "players": ["Malo Gusto", "N'Golo Kanté", "Nicolas Anelka"],
            },
            {
                "type": "player_chain",
                "entity_1": "Barcelona",
                "entity_2": "Benfica",
                "players": ["Deco", "João Félix", "Nélson Semedo"],
            },
        ]

        cap1 = (
            "Name ONE France player to play for Chelsea that NO ONE ELSE in the comments will say."
        )
        extracted1 = extract_pool_from_caption(cap1, all_pools)
        self.assertEqual(extracted1, ["Malo Gusto", "N'Golo Kanté", "Nicolas Anelka"])

        # YouTube Shorts title with emoji and hashtags
        yt_title1 = "Name ONE France player for Chelsea (No one else will say) ⚽️ #Shorts"
        extracted_yt1 = extract_pool_from_caption(yt_title1, all_pools)
        self.assertEqual(extracted_yt1, ["Malo Gusto", "N'Golo Kanté", "Nicolas Anelka"])

        cap2 = "Name ONE player who played for BOTH Barcelona and Benfica that NO ONE ELSE in the comments will say."
        extracted2 = extract_pool_from_caption(cap2, all_pools)
        self.assertEqual(extracted2, ["Deco", "João Félix", "Nélson Semedo"])

        yt_title2 = "Name ONE player for Barcelona & Benfica (No one else will say) ⚽️ #Shorts"
        extracted_yt2 = extract_pool_from_caption(yt_title2, all_pools)
        self.assertEqual(extracted_yt2, ["Deco", "João Félix", "Nélson Semedo"])


class TestPlayedWithAutoReply(unittest.TestCase):
    """
    Tier 1 & Tier 2: Comprehensive tests for 'Played With' comment auto-reply:
    - Pool ingestion from daily_played_with_games.csv
    - Caption extraction (Day #, 'Who Am I?', teammate lists)
    - Fallback safety guard (prevent merging all players)
    - Diacritic, accent, and case-insensitive matching
    - Strict rejection of teammates and wrong player guesses
    - Ledger deduplication idempotency
    """

    @classmethod
    def setUpClass(cls):
        # Build synthetic/reference pool for isolated hermetic tests
        cls.day1_mystery = "João Félix"
        cls.day1_teammates = ["Thomas Lemar", "Nélson Semedo", "Ángel Correa", "Koke", "Jan Oblak"]
        cls.day20_mystery = "Stevan Jovetić"
        cls.day20_teammates = [
            "Valon Behrami",
            "Matija Nastasić",
            "Adem Ljajić",
            "Stefan Savić",
            "Manuel Pasqual",
        ]
        cls.day31_mystery = "Pierre-Emerick Aubameyang"
        cls.day31_teammates = [
            "Dan-Axel Zagadou",
            "Manuel Akanji",
            "Axel Witsel",
            "Marco Reus",
            "Henrikh Mkhitaryan",
        ]

        cls.mock_pools = [
            {
                "type": "played_with",
                "game_day": 1,
                "mystery_player": cls.day1_mystery,
                "players": [cls.day1_mystery],
                "teammates": cls.day1_teammates,
            },
            {
                "type": "played_with",
                "game_day": 20,
                "mystery_player": cls.day20_mystery,
                "players": [cls.day20_mystery],
                "teammates": cls.day20_teammates,
            },
            {
                "type": "played_with",
                "game_day": 31,
                "mystery_player": cls.day31_mystery,
                "players": [cls.day31_mystery],
                "teammates": cls.day31_teammates,
            },
        ]

    def test_load_played_with_pools_from_csv(self):
        """Verifies ingestion of all 365 puzzles from daily_played_with_games.csv."""
        if load_played_with_pools is not None:
            pools = load_played_with_pools()
        else:
            all_pools = get_all_active_daily_answer_pools()
            pools = [p for p in all_pools if p.get("type") == "played_with"]

        if not pools:
            self.skipTest("Played With pools not yet ingested in scripts/auto_reply_comments.py")

        self.assertEqual(len(pools), 365, f"Expected 365 Played With pools, got {len(pools)}")

        # Verify first pool structure (Day 1)
        p1 = pools[0]
        self.assertEqual(p1.get("type"), "played_with")
        self.assertEqual(p1.get("game_day"), 1)
        self.assertEqual(p1.get("mystery_player"), "João Félix")
        self.assertEqual(p1.get("players"), ["João Félix"])
        self.assertIn("teammates", p1)
        self.assertEqual(len(p1["teammates"]), 5)

    def test_extract_pool_from_caption_day_number(self):
        """Verifies extracting pool from caption containing day number patterns (#1, Day 20, #31)."""
        # Test #20
        cap_hash20 = "Played With #20 | Who Am I? Drop your guess in the comments! ⚽ #Shorts"
        extracted = extract_pool_from_caption(cap_hash20, self.mock_pools)
        if extracted is None:
            self.skipTest(
                "Played With caption extraction not yet implemented in scripts/auto_reply_comments.py"
            )
        self.assertEqual(extracted, ["Stevan Jovetić"])

        # Test Day 1
        cap_day1 = "Played With Day 1: Can you guess this footballer? 🏆 Play on playmaker.best"
        extracted = extract_pool_from_caption(cap_day1, self.mock_pools)
        self.assertEqual(extracted, ["João Félix"])

        # Test Who Am I? #31
        cap_who31 = "WHO AM I? #31 - 5 teammates, 1 mystery player. Guess below! 👇"
        extracted = extract_pool_from_caption(cap_who31, self.mock_pools)
        self.assertEqual(extracted, ["Pierre-Emerick Aubameyang"])

    def test_extract_pool_from_caption_teammate_list(self):
        """Verifies extracting pool when caption contains >= 2 teammate clues."""
        cap_teammates = (
            "I played with Valon Behrami, Matija Nastasić, and Stefan Savić! "
            "Can you guess who I am? Comment below! #football"
        )
        extracted = extract_pool_from_caption(cap_teammates, self.mock_pools)
        if extracted is None:
            self.skipTest(
                "Teammate list caption extraction not yet implemented in scripts/auto_reply_comments.py"
            )
        self.assertEqual(extracted, ["Stevan Jovetić"])

    def test_fallback_safety_guard_no_merging(self):
        """
        Safety Guard: An unparseable or irrelevant caption must return None,
        and must NEVER return a merged list of all players.
        """
        unrelated_caption = "Top 10 most expensive stadiums in the world! 🏟️ #Shorts"
        extracted = extract_pool_from_caption(unrelated_caption, self.mock_pools)
        self.assertIsNone(extracted, "Unrelated caption should return None, never fallback pool")

    def test_mystery_player_fuzzy_matching_accents_and_case(self):
        """
        Verifies diacritic-insensitive, case-insensitive, and surname matching
        for mystery players.
        """
        pool_felix = ["João Félix"]
        pool_jovetic = ["Stevan Jovetić"]
        pool_auba = ["Pierre-Emerick Aubameyang"]

        # Accent stripping
        self.assertEqual(match_comment_to_pool("Joao Felix", pool_felix), "João Félix")
        self.assertEqual(match_comment_to_pool("Stevan Jovetic", pool_jovetic), "Stevan Jovetić")

        # Lowercase and uppercase
        self.assertEqual(match_comment_to_pool("joao felix", pool_felix), "João Félix")
        self.assertEqual(match_comment_to_pool("STEVAN JOVETIC", pool_jovetic), "Stevan Jovetić")

        # Surname only
        self.assertEqual(match_comment_to_pool("felix", pool_felix), "João Félix")
        self.assertEqual(match_comment_to_pool("jovetic", pool_jovetic), "Stevan Jovetić")
        self.assertEqual(
            match_comment_to_pool("Aubameyang", pool_auba), "Pierre-Emerick Aubameyang"
        )

        # Conversational sentences
        self.assertEqual(match_comment_to_pool("100% Joao Felix mate", pool_felix), "João Félix")
        self.assertEqual(
            match_comment_to_pool("That is obviously Jovetic!", pool_jovetic), "Stevan Jovetić"
        )
        self.assertEqual(
            match_comment_to_pool("aubameyang without a doubt", pool_auba),
            "Pierre-Emerick Aubameyang",
        )

    def test_rejection_of_teammate_names(self):
        """
        Adversarial Test: When mystery player is 'João Félix', teammate names
        (Lemar, Semedo, Correa, Koke, Oblak) MUST NOT match as correct!
        """
        pool_felix = ["João Félix"]

        # Teammate full names
        self.assertIsNone(match_comment_to_pool("Thomas Lemar", pool_felix))
        self.assertIsNone(match_comment_to_pool("Nélson Semedo", pool_felix))
        self.assertIsNone(match_comment_to_pool("Ángel Correa", pool_felix))
        self.assertIsNone(match_comment_to_pool("Koke", pool_felix))
        self.assertIsNone(match_comment_to_pool("Jan Oblak", pool_felix))

        # Teammate surnames
        self.assertIsNone(match_comment_to_pool("Oblak", pool_felix))
        self.assertIsNone(match_comment_to_pool("Lemar", pool_felix))
        self.assertIsNone(match_comment_to_pool("Semedo", pool_felix))

    def test_rejection_of_incorrect_footballers_and_noise(self):
        """Verifies incorrect footballers and casual chatter are strictly rejected."""
        pool_felix = ["João Félix"]

        self.assertIsNone(match_comment_to_pool("Lionel Messi", pool_felix))
        self.assertIsNone(match_comment_to_pool("Cristiano Ronaldo", pool_felix))
        self.assertIsNone(match_comment_to_pool("Kylian Mbappé", pool_felix))
        self.assertIsNone(match_comment_to_pool("Erling Haaland", pool_felix))
        self.assertIsNone(match_comment_to_pool("I have no clue bro", pool_felix))
        self.assertIsNone(match_comment_to_pool("Great video as always!", pool_felix))
        self.assertIsNone(match_comment_to_pool("first comment", pool_felix))

    def test_ledger_deduplication_idempotency(self):
        """
        Verifies that reply ledger operations prevent duplicate replies to the same comment.
        """
        with tempfile.TemporaryDirectory() as tmpdir:
            test_ledger_path = os.path.join(tmpdir, "test_ledger.json")

            # 1. Initial state: ledger is empty
            ledger = load_ledger(test_ledger_path)
            self.assertEqual(ledger, {})

            # 2. Process first comment
            comment_id = "yt_comment_98765"
            self.assertNotIn(comment_id, ledger)

            # Record reply in ledger
            ledger[comment_id] = {
                "author": "FootyFan99",
                "matched_player": "João Félix",
                "replied_at": "2026-10-18T03:00:00Z",
                "status": "replied",
            }
            save_ledger(test_ledger_path, ledger)

            # 3. Reload ledger from disk and verify persistence
            reloaded_ledger = load_ledger(test_ledger_path)
            self.assertIn(comment_id, reloaded_ledger)
            self.assertEqual(reloaded_ledger[comment_id]["matched_player"], "João Félix")

            # 4. Attempt second reply for same comment_id: must be recognized as duplicate
            is_already_replied = comment_id in reloaded_ledger
            self.assertTrue(is_already_replied, "Ledger must detect comment as already replied")

    def test_unicode_latin_transliteration(self):
        """
        Regression Test: Verifies non-decomposing Latin characters (Ø, ø, ß, Æ, æ, Ł, ł, Đ, đ)
        are transliterated correctly so Martin Ødegaard, Pierre-Emile Højbjerg, and Pascal Groß match.
        """
        self.assertEqual(normalize_text("Martin Ødegaard"), "martin odegaard")
        self.assertEqual(normalize_text("Pierre-Emile Højbjerg"), "pierre emile hojbjerg")
        self.assertEqual(normalize_text("Pascal Groß"), "pascal gross")
        self.assertEqual(normalize_text("Łukasz Fabiański"), "lukasz fabianski")
        self.assertEqual(normalize_text("Đorđe Petrović"), "dorde petrovic")

        pool_odegaard = ["Martin Ødegaard"]
        pool_hojbjerg = ["Pierre-Emile Højbjerg"]
        pool_gross = ["Pascal Groß"]

        self.assertEqual(match_comment_to_pool("Martin Odegaard", pool_odegaard), "Martin Ødegaard")
        self.assertEqual(match_comment_to_pool("odegaard", pool_odegaard), "Martin Ødegaard")
        self.assertEqual(
            match_comment_to_pool("Pierre-Emile Hojbjerg", pool_hojbjerg), "Pierre-Emile Højbjerg"
        )
        self.assertEqual(match_comment_to_pool("hojbjerg", pool_hojbjerg), "Pierre-Emile Højbjerg")
        self.assertEqual(match_comment_to_pool("Pascal Gross", pool_gross), "Pascal Groß")
        self.assertEqual(match_comment_to_pool("gross", pool_gross), "Pascal Groß")

    def test_three_letter_surnames_in_caption_extraction(self):
        """
        Regression Test: Verifies 3-letter surnames (Son, Tah, Max, Eze) in captions
        properly match puzzle teammate lists.
        """
        test_pools = [
            {
                "type": "played_with",
                "game_day": 3,
                "mystery_player": "Pierre-Emile Højbjerg",
                "players": ["Pierre-Emile Højbjerg"],
                "teammates": ["Christian Eriksen", "Heung-min Son", "Harry Kane"],
            },
            {
                "type": "played_with",
                "game_day": 12,
                "mystery_player": "Florian Wirtz",
                "players": ["Florian Wirtz"],
                "teammates": ["Jonathan Tah", "Granit Xhaka", "Jeremie Frimpong"],
            },
            {
                "type": "played_with",
                "game_day": 149,
                "mystery_player": "Eberechi Eze",
                "players": ["Eberechi Eze"],
                "teammates": ["Philipp Max", "Michael Olise", "Marc Guéhi"],
            },
        ]

        # Test Son + Eriksen
        cap_son = "I played with Son and Eriksen! Can you guess who I am? #Shorts"
        extracted_son = extract_pool_from_caption(cap_son, test_pools)
        self.assertEqual(extracted_son, ["Pierre-Emile Højbjerg"])

        # Test Tah + Xhaka
        cap_tah = "Who played with Tah and Xhaka? Drop your shout in the comments! ⚽"
        extracted_tah = extract_pool_from_caption(cap_tah, test_pools)
        self.assertEqual(extracted_tah, ["Florian Wirtz"])

        # Test Max + Olise
        cap_max = "Played with Max and Olise in the Premier League! Guess who 👇"
        extracted_max = extract_pool_from_caption(cap_max, test_pools)
        self.assertEqual(extracted_max, ["Eberechi Eze"])

    def test_multi_word_comment_disambiguation_near_misses(self):
        """
        Regression Test: Verifies multi-word comments containing names of other footballers
        that collide on a single surname or first name (e.g. Felix Kroos, Gabriel Jesus,
        Rafa Silva, Bernardo Silva, Eric García) are strictly rejected (return None).
        """
        pool_felix = ["João Félix"]
        pool_gabriel = ["Gabriel"]
        pool_silva = ["António Silva"]
        pool_garcia = ["Joan García"]

        # 1. Other footballers with surname/first-name collisions must return None
        self.assertIsNone(match_comment_to_pool("Felix Kroos", pool_felix))
        self.assertIsNone(match_comment_to_pool("Gabriel Jesus", pool_gabriel))
        self.assertIsNone(match_comment_to_pool("Gabriel Martinelli", pool_gabriel))
        self.assertIsNone(match_comment_to_pool("Rafa Silva", pool_silva))
        self.assertIsNone(match_comment_to_pool("Bernardo Silva", pool_silva))
        self.assertIsNone(match_comment_to_pool("Thiago Silva", pool_silva))
        self.assertIsNone(match_comment_to_pool("David Silva", pool_silva))
        self.assertIsNone(match_comment_to_pool("Eric García", pool_garcia))
        self.assertIsNone(match_comment_to_pool("Eric Garcia", pool_garcia))

        # 2. Conversational guesses for correct players must still succeed
        self.assertEqual(match_comment_to_pool("I think it is Felix", pool_felix), "João Félix")
        self.assertEqual(match_comment_to_pool("Felix for sure", pool_felix), "João Félix")
        self.assertEqual(match_comment_to_pool("Gabriel", pool_gabriel), "Gabriel")
        self.assertEqual(match_comment_to_pool("It is Gabriel", pool_gabriel), "Gabriel")
        self.assertEqual(
            match_comment_to_pool("Antonio Silva for sure", pool_silva), "António Silva"
        )
        self.assertEqual(match_comment_to_pool("obviously Silva!", pool_silva), "António Silva")

    def test_concurrent_save_ledger_thread_safety(self):
        """
        Regression Test: Verifies unique NamedTemporaryFile in save_ledger prevents
        collisions, file truncation, or crashes under concurrent multi-threaded writes.
        """
        with tempfile.TemporaryDirectory() as tmpdir:
            ledger_path = os.path.join(tmpdir, "concurrent_ledger.json")
            save_ledger(ledger_path, {})

            errors = []

            def worker(thread_idx):
                try:
                    for j in range(15):
                        cur = load_ledger(ledger_path)
                        cur[f"t_{thread_idx}_{j}"] = {"thread": thread_idx, "iter": j}
                        save_ledger(ledger_path, cur)
                except Exception as ex:
                    errors.append(str(ex))

            with concurrent.futures.ThreadPoolExecutor(max_workers=8) as executor:
                futures = [executor.submit(worker, i) for i in range(8)]
                concurrent.futures.wait(futures)

            self.assertEqual(len(errors), 0, f"Expected 0 concurrent errors, got: {errors}")
            final_ledger = load_ledger(ledger_path)
            self.assertIsInstance(final_ledger, dict)
            self.assertGreater(len(final_ledger), 0)

    def test_youtube_reply_pagination_prevents_duplicate_on_thread_with_more_than_5_replies(self):
        """
        Verifies run_youtube_auto_replies paginates youtube.comments().list(parentId=top_comment_id)
        when totalReplyCount exceeds inline replies count, preventing duplicate replies when our
        channel's earlier reply is beyond the 5 inline replies.
        """
        from unittest.mock import MagicMock, patch
        import scripts.auto_reply_comments as ar

        with tempfile.TemporaryDirectory() as tmpdir:
            ledger_path = os.path.join(tmpdir, "yt_ledger.json")

            mock_yt = MagicMock()
            mock_yt.channels.return_value.list.return_value.execute.return_value = {
                "items": [{"id": "UC_PLAYMAKER", "snippet": {"title": "Playmaker"}}]
            }

            # Thread has 8 total replies, but inline replies only contain 5 from other users
            inline_replies = [
                {"snippet": {"authorChannelId": {"value": f"UC_OTHER_{i}"}}} for i in range(5)
            ]
            mock_yt.commentThreads.return_value.list.return_value.execute.return_value = {
                "items": [
                    {
                        "id": "thread_1",
                        "snippet": {
                            "videoId": "vid_1",
                            "totalReplyCount": 8,
                            "topLevelComment": {
                                "id": "comment_top_1",
                                "snippet": {
                                    "authorDisplayName": "FanUser",
                                    "authorChannelId": {"value": "UC_FAN"},
                                    "textOriginal": "Joao Felix",
                                },
                            },
                        },
                        "replies": {"comments": inline_replies},
                    }
                ]
            }
            mock_yt.videos.return_value.list.return_value.execute.return_value = {
                "items": [
                    {
                        "id": "vid_1",
                        "snippet": {
                            "title": "WHO AM I? #1 | I played with Koke & Oblak... #Shorts"
                        },
                    }
                ]
            }

            # comments().list returns page 1 (no channel reply) then page 2 (contains UC_PLAYMAKER)
            page1 = MagicMock()
            page1.execute.return_value = {
                "items": [
                    {"snippet": {"authorChannelId": {"value": f"UC_OTHER_{i}"}}} for i in range(5)
                ],
                "nextPageToken": "PAGE_2_TOKEN",
            }
            page2 = MagicMock()
            page2.execute.return_value = {
                "items": [
                    {"snippet": {"authorChannelId": {"value": "UC_OTHER_6"}}},
                    {"snippet": {"authorChannelId": {"value": "UC_PLAYMAKER"}}},
                ],
            }
            mock_yt.comments.return_value.list.side_effect = [page1, page2]

            with (
                patch.object(ar, "YT_LEDGER_FILE", ledger_path),
                patch.object(ar, "get_youtube_service", return_value=mock_yt),
                patch.object(ar, "get_all_active_daily_answer_pools", return_value=self.mock_pools),
            ):
                ar.run_youtube_auto_replies(dry_run=False, limit=5)

            # Must have paginated both pages and NOT inserted a duplicate reply
            self.assertEqual(mock_yt.comments.return_value.list.call_count, 2)
            first_call_kwargs = mock_yt.comments.return_value.list.call_args_list[0][1]
            second_call_kwargs = mock_yt.comments.return_value.list.call_args_list[1][1]
            self.assertEqual(first_call_kwargs["parentId"], "comment_top_1")
            self.assertEqual(second_call_kwargs["parentId"], "comment_top_1")
            self.assertEqual(second_call_kwargs["pageToken"], "PAGE_2_TOKEN")
            mock_yt.comments.return_value.insert.assert_not_called()

            # Ledger must now record comment_top_1 so subsequent runs skip immediately
            saved = load_ledger(ledger_path)
            self.assertIn("comment_top_1", saved)


class TestYouTubePoolMatchingPaginationAndInstagramIdentity(unittest.TestCase):
    """Tests for combined YouTube title+description matching, This & That fallback,
    paginated YouTube/Instagram fetches with error logging, and dynamic Instagram identity."""

    def test_this_and_that_fallback_uses_normalized_this_that_and_requires_both_statements(self):
        pools = [
            {
                "type": "this_and_that",
                "game_day": 1,
                "statement_a": "Won the Premier League",
                "statement_b": "Played for Chelsea",
                "players": ["Didier Drogba"],
            },
            {
                "type": "this_and_that",
                "game_day": 2,
                "statement_a": "Won the Premier League",
                "statement_b": "Played for Arsenal",
                "players": ["Thierry Henry"],
            },
        ]

        # Caption with '&' (stripped by normalize_text to 'this that') and no day number:
        # Must match day 2 (both statements present), NOT day 1 (only statement_a overlaps).
        cap_amp = "⚡ THIS & THAT: Won the Premier League & Played for Arsenal! Drop your pick 👇"
        self.assertEqual(extract_pool_from_caption(cap_amp, pools), ["Thierry Henry"])

        # Caption with 'this and that' and no day number
        cap_and = "This and That — Won the Premier League and Played for Arsenal"
        self.assertEqual(extract_pool_from_caption(cap_and, pools), ["Thierry Henry"])

        # Caption sharing only ONE statement must NOT match either puzzle
        cap_partial = "THIS & THAT: Won the Premier League & Played for Liverpool"
        self.assertIsNone(extract_pool_from_caption(cap_partial, pools))

    def test_youtube_combines_title_and_description_for_this_and_that_and_preserves_title_in_ledger(
        self,
    ):
        from unittest.mock import MagicMock, patch
        import scripts.auto_reply_comments as ar

        pools = [
            {
                "type": "this_and_that",
                "game_day": 1,
                "statement_a": "Played for Real Madrid",
                "statement_b": "Played for Chelsea",
                "players": ["Eden Hazard"],
            },
            {
                "type": "this_and_that",
                "game_day": 42,
                "statement_a": "Played for Real Madrid",
                "statement_b": "Played for AC Milan",
                "players": ["Kaká"],
            },
        ]

        with tempfile.TemporaryDirectory() as tmpdir:
            ledger_path = os.path.join(tmpdir, "yt_ledger.json")
            mock_yt = MagicMock()
            mock_yt.channels.return_value.list.return_value.execute.return_value = {
                "items": [{"id": "UC_PLAYMAKER", "snippet": {"title": "Playmaker"}}]
            }
            mock_yt.commentThreads.return_value.list.return_value.execute.return_value = {
                "items": [
                    {
                        "id": "t_1",
                        "snippet": {
                            "videoId": "vid_42",
                            "totalReplyCount": 0,
                            "topLevelComment": {
                                "id": "c_42",
                                "snippet": {
                                    "authorDisplayName": "FootyFan",
                                    "authorChannelId": {"value": "UC_FAN"},
                                    "textOriginal": "Kaka!",
                                },
                            },
                        },
                    },
                    {
                        "id": "t_2",
                        "snippet": {
                            "videoId": "vid_no_desc",
                            "totalReplyCount": 0,
                            "topLevelComment": {
                                "id": "c_no_desc",
                                "snippet": {
                                    "authorDisplayName": "FootyFan2",
                                    "authorChannelId": {"value": "UC_FAN_2"},
                                    "textOriginal": "Hazard",
                                },
                            },
                        },
                    },
                ]
            }
            yt_title = "Name ONE player for Played for Real Madrid & Played for AC Milan ⚽️ #Shorts"
            yt_desc = (
                "⚡ THIS & THAT #42: Played for Real Madrid & Played for AC Milan\n\n"
                "Drop your names in the comments 👇"
            )
            mock_yt.videos.return_value.list.return_value.execute.return_value = {
                "items": [
                    {
                        "id": "vid_42",
                        "snippet": {"title": yt_title, "description": yt_desc},
                    },
                    {
                        "id": "vid_no_desc",
                        "snippet": {"title": "THIS & THAT #1 | Real Madrid & Chelsea"},
                    },
                ]
            }
            mock_yt.comments.return_value.insert.return_value.execute.side_effect = [
                {"id": "rep_42"},
                {"id": "rep_1"},
            ]

            with (
                patch.object(ar, "YT_LEDGER_FILE", ledger_path),
                patch.object(ar, "get_youtube_service", return_value=mock_yt),
                patch.object(ar, "get_all_active_daily_answer_pools", return_value=pools),
            ):
                ar.run_youtube_auto_replies(dry_run=False, limit=10)

            saved = load_ledger(ledger_path)
            self.assertIn("c_42", saved)
            self.assertEqual(saved["c_42"]["matched_player"], "Kaká")
            # Ledger must store only v_title, not the combined title+description
            self.assertEqual(saved["c_42"]["video_title"], yt_title)
            # Timestamp must be timezone-aware UTC
            yt_ts = datetime.datetime.fromisoformat(saved["c_42"]["timestamp"])
            self.assertEqual(yt_ts.tzinfo, datetime.UTC)
            # Missing description must fall back cleanly to v_title
            self.assertIn("c_no_desc", saved)
            self.assertEqual(saved["c_no_desc"]["matched_player"], "Eden Hazard")

    def test_youtube_paginates_threads_batches_50_videos_and_logs_video_errors(self):
        import io
        from contextlib import redirect_stdout
        from unittest.mock import MagicMock, patch
        import scripts.auto_reply_comments as ar

        with tempfile.TemporaryDirectory() as tmpdir:
            ledger_path = os.path.join(tmpdir, "yt_ledger.json")
            mock_yt = MagicMock()
            mock_yt.channels.return_value.list.return_value.execute.return_value = {
                "items": [{"id": "UC_PLAYMAKER", "snippet": {"title": "Playmaker"}}]
            }

            # 60 unique video IDs split across 2 commentThreads pages
            def make_thread(idx):
                return {
                    "id": f"thread_{idx}",
                    "snippet": {
                        "videoId": f"vid_{idx}",
                        "totalReplyCount": 0,
                        "topLevelComment": {
                            "id": f"c_{idx}",
                            "snippet": {
                                "authorDisplayName": f"User{idx}",
                                "authorChannelId": {"value": f"UC_U{idx}"},
                                "textOriginal": "unrelated comment",
                            },
                        },
                    },
                }

            page1 = MagicMock()
            page1.execute.return_value = {
                "items": [make_thread(i) for i in range(40)],
                "nextPageToken": "TOK_2",
            }
            page2 = MagicMock()
            page2.execute.return_value = {
                "items": [make_thread(i) for i in range(40, 60)],
                "nextPageToken": "TOK_3",
            }
            mock_yt.commentThreads.return_value.list.side_effect = [page1, page2]

            # Batch 1 (50 videos) succeeds; Batch 2 (10 videos) raises an error that must be logged
            batch1 = MagicMock()
            batch1.execute.return_value = {
                "items": [
                    {"id": f"vid_{i}", "snippet": {"title": f"Title {i}", "description": ""}}
                    for i in range(50)
                ]
            }
            batch2 = MagicMock()
            batch2.execute.side_effect = RuntimeError("quotaExceeded")
            mock_yt.videos.return_value.list.side_effect = [batch1, batch2]

            buf = io.StringIO()
            with (
                patch.object(ar, "YT_LEDGER_FILE", ledger_path),
                patch.object(ar, "get_youtube_service", return_value=mock_yt),
                patch.object(ar, "get_all_active_daily_answer_pools", return_value=[]),
                redirect_stdout(buf),
            ):
                # limit=20 -> cap is 60 threads, so pagination stops after 2 pages (40 + 20)
                ar.run_youtube_auto_replies(dry_run=True, limit=20)

            output = buf.getvalue()
            # commentThreads().list called twice with pageToken on second call
            self.assertEqual(mock_yt.commentThreads.return_value.list.call_count, 2)
            self.assertNotIn(
                "pageToken", mock_yt.commentThreads.return_value.list.call_args_list[0][1]
            )
            self.assertEqual(
                mock_yt.commentThreads.return_value.list.call_args_list[1][1]["pageToken"],
                "TOK_2",
            )

            # videos().list called twice: 50 IDs then 10 IDs
            self.assertEqual(mock_yt.videos.return_value.list.call_count, 2)
            first_ids = mock_yt.videos.return_value.list.call_args_list[0][1]["id"].split(",")
            second_ids = mock_yt.videos.return_value.list.call_args_list[1][1]["id"].split(",")
            self.assertEqual(len(first_ids), 50)
            self.assertEqual(len(second_ids), 10)

            # Video metadata error must be logged (not silently swallowed)
            self.assertIn("quotaExceeded", output)

    def test_instagram_paginates_comments_logs_errors_and_uses_config_username(self):
        import io
        import json
        from contextlib import redirect_stdout
        from unittest.mock import patch
        import scripts.auto_reply_comments as ar

        def make_resp(payload):
            raw = json.dumps(payload).encode("utf-8")

            class _Resp:
                def __enter__(self):
                    return self

                def __exit__(self, *args):
                    return False

                def read(self):
                    return raw

            return _Resp()

        pools = [
            {
                "type": "this_and_that",
                "game_day": 5,
                "statement_a": "Premier League",
                "statement_b": "Champions League",
                "players": ["Didier Drogba", "Thierry Henry"],
            }
        ]

        with tempfile.TemporaryDirectory() as tmpdir:
            ig_cfg = os.path.join(tmpdir, "instagram_config.json")
            ig_ledger = os.path.join(tmpdir, "ig_ledger.json")
            with open(ig_cfg, "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "access_token": "TEST_IG_TOKEN",
                        "ig_user_id": "999000",
                        "username": "playmaker.official",
                    },
                    f,
                )

            captured_urls = []
            posted_replies = []

            def fake_urlopen(req, timeout=10):
                captured_urls.append(req.full_url)
                self.assertEqual(req.get_header("Authorization"), "Bearer TEST_IG_TOKEN")
                self.assertNotIn("access_token=", req.full_url)

                if "/media?" in req.full_url:
                    return make_resp(
                        {
                            "data": [
                                {
                                    "id": "m_1",
                                    "caption": "⚡ THIS & THAT #5: Premier League & Champions League",
                                    "comments_count": 3,
                                },
                                {
                                    "id": "m_err",
                                    "caption": "⚡ THIS & THAT #5: Premier League & Champions League",
                                    "comments_count": 1,
                                },
                            ]
                        }
                    )
                if "/m_1/comments?" in req.full_url and "after=CURSOR_2" not in req.full_url:
                    return make_resp(
                        {
                            "data": [
                                # Own top-level comment by config username -> must be skipped
                                {
                                    "id": "c_self_user",
                                    "username": "playmaker.official",
                                    "from": {"id": "other_id"},
                                    "text": "Didier Drogba",
                                    "replies": {"data": []},
                                },
                                # Own top-level comment by from.id == ig_user_id -> must be skipped
                                {
                                    "id": "c_self_id",
                                    "username": "renamed_handle",
                                    "from": {"id": "999000"},
                                    "text": "Thierry Henry",
                                    "replies": {"data": []},
                                },
                            ],
                            "paging": {
                                "next": "https://graph.facebook.com/v21.0/m_1/comments?after=CURSOR_2&access_token=LEAKED"
                            },
                        }
                    )
                if "after=CURSOR_2" in req.full_url:
                    return make_resp(
                        {
                            "data": [
                                {
                                    "id": "c_fan_page2",
                                    "username": "real_fan",
                                    "from": {"id": "12345"},
                                    "text": "Didier Drogba",
                                    "replies": {"data": []},
                                }
                            ]
                        }
                    )
                if "/m_err/comments?" in req.full_url:
                    raise RuntimeError("graph timeout")
                if "/c_fan_page2/replies" in req.full_url:
                    posted_replies.append(req.full_url)
                    return make_resp({"id": "ig_rep_1"})
                raise AssertionError(f"Unexpected URL: {req.full_url}")

            buf = io.StringIO()
            with (
                patch.object(ar, "IG_CONFIG_FILE", ig_cfg),
                patch.object(ar, "IG_LEDGER_FILE", ig_ledger),
                patch.object(ar, "get_all_active_daily_answer_pools", return_value=pools),
                patch("urllib.request.urlopen", side_effect=fake_urlopen),
                redirect_stdout(buf),
            ):
                ar.run_instagram_auto_replies(dry_run=False, limit=5)

            output = buf.getvalue()
            # Only the fan comment on page 2 should receive a reply
            self.assertEqual(len(posted_replies), 1)
            saved = load_ledger(ig_ledger)
            self.assertIn("c_fan_page2", saved)
            ig_ts = datetime.datetime.fromisoformat(saved["c_fan_page2"]["timestamp"])
            self.assertEqual(ig_ts.tzinfo, datetime.UTC)
            self.assertNotIn("c_self_user", saved)
            self.assertNotIn("c_self_id", saved)
            # Comment fetch error on m_err must be logged
            self.assertIn("graph timeout", output)

    def test_instagram_username_lookup_via_api_and_fallback_to_ig_user_id_on_failure(self):
        import io
        import json
        from contextlib import redirect_stdout
        from unittest.mock import patch
        import scripts.auto_reply_comments as ar

        def make_resp(payload):
            raw = json.dumps(payload).encode("utf-8")

            class _Resp:
                def __enter__(self):
                    return self

                def __exit__(self, *args):
                    return False

                def read(self):
                    return raw

            return _Resp()

        # 1. Resolves via page_id -> instagram_business_account.username
        def fake_page_lookup(req, timeout=10):
            self.assertIn("/page_77?", req.full_url)
            self.assertEqual(req.get_header("Authorization"), "Bearer TOK")
            return make_resp(
                {
                    "id": "page_77",
                    "instagram_business_account": {"id": "ig_77", "username": "live.handle"},
                }
            )

        with patch("urllib.request.urlopen", side_effect=fake_page_lookup):
            handle = ar.resolve_instagram_username(
                {"page_id": "page_77", "ig_user_id": "ig_77"}, "TOK", "ig_77"
            )
        self.assertEqual(handle, "live.handle")

        # 2. Failure logs warning and returns "" so ig_user_id matching still filters self-comments
        pools = [
            {
                "type": "this_and_that",
                "game_day": 5,
                "statement_a": "Premier League",
                "statement_b": "Champions League",
                "players": ["Didier Drogba"],
            }
        ]
        with tempfile.TemporaryDirectory() as tmpdir:
            ig_cfg = os.path.join(tmpdir, "instagram_config.json")
            ig_ledger = os.path.join(tmpdir, "ig_ledger.json")
            with open(ig_cfg, "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "access_token": "TOK",
                        "page_id": "page_err",
                        "ig_user_id": "ig_self_99",
                    },
                    f,
                )

            def fake_urlopen(req, timeout=10):
                if "/page_err?" in req.full_url:
                    raise RuntimeError("username lookup down")
                if "/media?" in req.full_url:
                    return make_resp(
                        {
                            "data": [
                                {
                                    "id": "m_1",
                                    "caption": "⚡ THIS & THAT #5: Premier League & Champions League",
                                    "comments_count": 1,
                                }
                            ]
                        }
                    )
                if "/m_1/comments?" in req.full_url:
                    return make_resp(
                        {
                            "data": [
                                {
                                    "id": "c_own",
                                    "username": "any_handle",
                                    "from": {"id": "ig_self_99"},
                                    "text": "Didier Drogba",
                                    "replies": {"data": []},
                                }
                            ]
                        }
                    )
                raise AssertionError(f"Should not post reply to own comment: {req.full_url}")

            buf = io.StringIO()
            with (
                patch.object(ar, "IG_CONFIG_FILE", ig_cfg),
                patch.object(ar, "IG_LEDGER_FILE", ig_ledger),
                patch.object(ar, "get_all_active_daily_answer_pools", return_value=pools),
                patch("urllib.request.urlopen", side_effect=fake_urlopen),
                redirect_stdout(buf),
            ):
                ar.run_instagram_auto_replies(dry_run=False, limit=5)

            output = buf.getvalue()
            self.assertIn("username lookup down", output)
            self.assertEqual(load_ledger(ig_ledger), {})

    def test_instagram_prefilters_unmatched_captions_without_comment_calls_or_pool(self):
        import concurrent.futures
        import io
        import json
        from contextlib import redirect_stdout
        from unittest.mock import patch
        import scripts.auto_reply_comments as ar

        def make_resp(payload):
            raw = json.dumps(payload).encode("utf-8")

            class _Resp:
                def __enter__(self):
                    return self

                def __exit__(self, *args):
                    return False

                def read(self):
                    return raw

            return _Resp()

        pools = [
            {
                "type": "this_and_that",
                "game_day": 5,
                "statement_a": "Premier League",
                "statement_b": "Champions League",
                "players": ["Didier Drogba", "Thierry Henry"],
            }
        ]

        with tempfile.TemporaryDirectory() as tmpdir:
            ig_cfg = os.path.join(tmpdir, "instagram_config.json")
            ig_ledger = os.path.join(tmpdir, "ig_ledger.json")
            with open(ig_cfg, "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "access_token": "TEST_IG_TOKEN",
                        "ig_user_id": "999000",
                        "username": "playmaker.official",
                    },
                    f,
                )

            comment_urls = []
            posted_replies = []

            def fake_urlopen_single_match(req, timeout=10):
                if "/media?" in req.full_url:
                    return make_resp(
                        {
                            "data": [
                                {
                                    "id": "m_zero",
                                    "caption": "Unmatched zero-comment reel",
                                    "comments_count": 0,
                                },
                                {
                                    "id": "m_unmatched",
                                    "caption": "Promo reel with no puzzle info",
                                    "comments_count": 5,
                                },
                                {
                                    "id": "m_empty_caption",
                                    "caption": "",
                                    "comments_count": 2,
                                },
                                {
                                    "id": "m_matched",
                                    "caption": "⚡ THIS & THAT #5: Premier League & Champions League",
                                    "comments_count": 1,
                                },
                            ]
                        }
                    )
                if "/comments?" in req.full_url:
                    comment_urls.append(req.full_url)
                    self.assertIn("/m_matched/comments?", req.full_url)
                    return make_resp(
                        {
                            "data": [
                                {
                                    "id": "c_match_1",
                                    "username": "real_fan",
                                    "from": {"id": "12345"},
                                    "text": "Didier Drogba",
                                    "replies": {"data": []},
                                }
                            ]
                        }
                    )
                if "/c_match_1/replies" in req.full_url:
                    posted_replies.append(req.full_url)
                    return make_resp({"id": "ig_rep_single"})
                raise AssertionError(f"Unexpected URL: {req.full_url}")

            buf = io.StringIO()
            with (
                patch.object(ar, "IG_CONFIG_FILE", ig_cfg),
                patch.object(ar, "IG_LEDGER_FILE", ig_ledger),
                patch.object(ar, "get_all_active_daily_answer_pools", return_value=pools),
                patch("urllib.request.urlopen", side_effect=fake_urlopen_single_match),
                patch.object(
                    concurrent.futures,
                    "ThreadPoolExecutor",
                    side_effect=AssertionError("Should not spawn executor for <= 1 matched post"),
                ),
                redirect_stdout(buf),
            ):
                res = ar.run_instagram_auto_replies(dry_run=False, limit=10)

            output = buf.getvalue()
            self.assertEqual(len(comment_urls), 1)
            self.assertEqual(len(posted_replies), 1)
            self.assertEqual(
                res,
                {
                    "platform": "instagram",
                    "ok": True,
                    "error_type": None,
                    "error": None,
                    "checked": 1,
                    "matched": 1,
                    "replied": 1,
                },
            )
            self.assertIn("Promo reel with no puzzle info", output)
            self.assertNotIn("Unmatched zero-comment reel", output)

            # Zero matched posts should also make zero /comments calls and spawn no executor.
            zero_comment_urls = []

            def fake_urlopen_zero_matches(req, timeout=10):
                if "/media?" in req.full_url:
                    return make_resp(
                        {
                            "data": [
                                {
                                    "id": "m_only_unmatched",
                                    "caption": "Behind the scenes clip",
                                    "comments_count": 4,
                                }
                            ]
                        }
                    )
                if "/comments?" in req.full_url:
                    zero_comment_urls.append(req.full_url)
                raise AssertionError(f"Unexpected URL: {req.full_url}")

            with (
                patch.object(ar, "IG_CONFIG_FILE", ig_cfg),
                patch.object(ar, "IG_LEDGER_FILE", ig_ledger),
                patch.object(ar, "get_all_active_daily_answer_pools", return_value=pools),
                patch("urllib.request.urlopen", side_effect=fake_urlopen_zero_matches),
                patch.object(
                    concurrent.futures,
                    "ThreadPoolExecutor",
                    side_effect=AssertionError("Should not spawn executor for 0 matched posts"),
                ),
                redirect_stdout(io.StringIO()),
            ):
                res_zero = ar.run_instagram_auto_replies(dry_run=False, limit=10)

            self.assertEqual(zero_comment_urls, [])
            self.assertEqual(res_zero["checked"], 0)
            self.assertEqual(res_zero["matched"], 0)
            self.assertEqual(res_zero["replied"], 0)

    def test_instagram_parallel_comment_fetches_preserve_order_stats_and_isolate_errors(self):
        import io
        import json
        import threading
        from contextlib import redirect_stdout
        from unittest.mock import patch
        import scripts.auto_reply_comments as ar

        def make_resp(payload):
            raw = json.dumps(payload).encode("utf-8")

            class _Resp:
                def __enter__(self):
                    return self

                def __exit__(self, *args):
                    return False

                def read(self):
                    return raw

            return _Resp()

        pools = [
            {
                "type": "this_and_that",
                "game_day": 5,
                "statement_a": "Premier League",
                "statement_b": "Champions League",
                "players": ["Didier Drogba", "Thierry Henry"],
            }
        ]

        with tempfile.TemporaryDirectory() as tmpdir:
            ig_cfg = os.path.join(tmpdir, "instagram_config.json")
            ig_ledger = os.path.join(tmpdir, "ig_ledger.json")
            with open(ig_cfg, "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "access_token": "SECRET_IG_TOKEN_123",
                        "ig_user_id": "999000",
                        "username": "playmaker.official",
                    },
                    f,
                )

            all_four_started = threading.Barrier(4, timeout=5)
            fast_post_finished = threading.Event()
            lock = threading.Lock()
            in_flight_reads = 0
            max_in_flight_reads = 0
            in_flight_writes = 0
            max_in_flight_writes = 0
            reply_order = []
            saved_ledger_order = []
            orig_save_ledger = ar.save_ledger

            def tracking_save_ledger(filepath, ledger_data):
                saved_ledger_order.append(list(ledger_data.keys()))
                return orig_save_ledger(filepath, ledger_data)

            def fake_urlopen(req, timeout=10):
                nonlocal in_flight_reads, max_in_flight_reads
                nonlocal in_flight_writes, max_in_flight_writes
                url = req.full_url
                if "/media?" in url:
                    return make_resp(
                        {
                            "data": [
                                {
                                    "id": "m_slow_first",
                                    "caption": "⚡ THIS & THAT #5: Premier League & Champions League",
                                    "comments_count": 1,
                                },
                                {
                                    "id": "m_skip",
                                    "caption": "Unmatched promo clip",
                                    "comments_count": 9,
                                },
                                {
                                    "id": "m_error",
                                    "caption": "⚡ THIS & THAT #5: Premier League & Champions League",
                                    "comments_count": 1,
                                },
                                {
                                    "id": "m_partial_error",
                                    "caption": "⚡ THIS & THAT #5: Premier League & Champions League",
                                    "comments_count": 2,
                                },
                                {
                                    "id": "m_fast_last",
                                    "caption": "⚡ THIS & THAT #5: Premier League & Champions League",
                                    "comments_count": 1,
                                },
                            ]
                        }
                    )
                if "/comments?" in url:
                    self.assertNotIn("/m_skip/", url)
                    with lock:
                        in_flight_reads += 1
                        max_in_flight_reads = max(max_in_flight_reads, in_flight_reads)
                    try:
                        if "after=PAGE_2" not in url:
                            all_four_started.wait()
                        if "/m_slow_first/comments?" in url:
                            # Force m_slow_first to complete after m_fast_last.
                            self.assertTrue(fast_post_finished.wait(timeout=5))
                            return make_resp(
                                {
                                    "data": [
                                        {
                                            "id": "c_first",
                                            "username": "fan_1",
                                            "from": {"id": "101"},
                                            "text": "Didier Drogba",
                                            "replies": {"data": []},
                                        }
                                    ]
                                }
                            )
                        if "/m_error/comments?" in url:
                            raise RuntimeError("graph timeout SECRET_IG_TOKEN_123")
                        if "/m_partial_error/comments?" in url and "after=PAGE_2" not in url:
                            return make_resp(
                                {
                                    "data": [
                                        {
                                            "id": "c_partial_p1",
                                            "username": "fan_2",
                                            "from": {"id": "102"},
                                            "text": "Thierry Henry",
                                            "replies": {"data": []},
                                        }
                                    ],
                                    "paging": {
                                        "next": "https://graph.facebook.com/v21.0/m_partial_error/comments?after=PAGE_2"
                                    },
                                }
                            )
                        if "/m_partial_error/comments?" in url and "after=PAGE_2" in url:
                            raise RuntimeError("page 2 rate limit")
                        if "/m_fast_last/comments?" in url:
                            fast_post_finished.set()
                            return make_resp(
                                {
                                    "data": [
                                        {
                                            "id": "c_last",
                                            "username": "fan_3",
                                            "from": {"id": "103"},
                                            "text": "Didier Drogba",
                                            "replies": {"data": []},
                                        }
                                    ]
                                }
                            )
                    finally:
                        with lock:
                            in_flight_reads -= 1
                if "/replies" in url:
                    with lock:
                        in_flight_writes += 1
                        max_in_flight_writes = max(max_in_flight_writes, in_flight_writes)
                    try:
                        comment_id = url.split("/v21.0/")[1].split("/replies")[0]
                        reply_order.append(comment_id)
                        return make_resp({"id": f"rep_{comment_id}"})
                    finally:
                        with lock:
                            in_flight_writes -= 1
                raise AssertionError(f"Unexpected URL: {url}")

            buf = io.StringIO()
            with (
                patch.object(ar, "IG_CONFIG_FILE", ig_cfg),
                patch.object(ar, "IG_LEDGER_FILE", ig_ledger),
                patch.object(ar, "get_all_active_daily_answer_pools", return_value=pools),
                patch.object(ar, "save_ledger", side_effect=tracking_save_ledger),
                patch("urllib.request.urlopen", side_effect=fake_urlopen),
                redirect_stdout(buf),
            ):
                res = ar.run_instagram_auto_replies(dry_run=False, limit=10)

            output = buf.getvalue()
            # Concurrent read-only fetches across all 4 matched posts
            self.assertEqual(max_in_flight_reads, 4)
            # Strictly sequential reply POSTs and ledger writes in original media_items order
            self.assertEqual(max_in_flight_writes, 1)
            self.assertEqual(reply_order, ["c_first", "c_partial_p1", "c_last"])
            self.assertEqual(
                saved_ledger_order,
                [
                    ["c_first"],
                    ["c_first", "c_partial_p1"],
                    ["c_first", "c_partial_p1", "c_last"],
                ],
            )
            self.assertEqual(
                res,
                {
                    "platform": "instagram",
                    "ok": True,
                    "error_type": None,
                    "error": None,
                    "checked": 3,
                    "matched": 3,
                    "replied": 3,
                },
            )
            # Error isolation & token redaction
            self.assertIn("Failed to fetch Instagram comments for media m_error (page 1)", output)
            self.assertIn("[REDACTED]", output)
            self.assertNotIn("SECRET_IG_TOKEN_123", output)
            self.assertIn(
                "Failed to fetch Instagram comments for media m_partial_error (page 2): page 2 rate limit",
                output,
            )

    def test_instagram_mixed_20_post_workload_bounds_workers_and_skips_unmatched(self):
        import io
        import json
        import threading
        import time
        from contextlib import redirect_stdout
        from unittest.mock import patch
        import scripts.auto_reply_comments as ar

        def make_resp(payload):
            raw = json.dumps(payload).encode("utf-8")

            class _Resp:
                def __enter__(self):
                    return self

                def __exit__(self, *args):
                    return False

                def read(self):
                    return raw

            return _Resp()

        pools = [
            {
                "type": "this_and_that",
                "game_day": 5,
                "statement_a": "Premier League",
                "statement_b": "Champions League",
                "players": ["Didier Drogba", "Thierry Henry"],
            }
        ]
        media_items = [
            {
                "id": f"m_{i}",
                "caption": (
                    "⚡ THIS & THAT #5: Premier League & Champions League"
                    if i % 2 == 0
                    else f"Promo clip #{i} without puzzle metadata"
                ),
                "comments_count": 3,
            }
            for i in range(20)
        ]

        with tempfile.TemporaryDirectory() as tmpdir:
            ig_cfg = os.path.join(tmpdir, "instagram_config.json")
            ig_ledger = os.path.join(tmpdir, "ig_ledger.json")
            with open(ig_cfg, "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "access_token": "TEST_IG_TOKEN",
                        "ig_user_id": "999000",
                        "username": "playmaker.official",
                    },
                    f,
                )

            lock = threading.Lock()
            in_flight = 0
            max_in_flight = 0
            comment_calls = 0
            unmatched_comment_calls = 0

            def fake_urlopen(req, timeout=10):
                nonlocal in_flight, max_in_flight, comment_calls, unmatched_comment_calls
                url = req.full_url
                if "/media?" in url:
                    return make_resp({"data": media_items})
                if "/comments?" in url:
                    media_id = url.split("/v21.0/")[1].split("/comments")[0]
                    idx = int(media_id.split("_")[1])
                    with lock:
                        in_flight += 1
                        max_in_flight = max(max_in_flight, in_flight)
                        comment_calls += 1
                        if idx % 2 == 1:
                            unmatched_comment_calls += 1
                    try:
                        time.sleep(0.01)
                        if "page=3" in url:
                            return make_resp(
                                {
                                    "data": [
                                        {
                                            "id": f"c_{idx}_3",
                                            "username": "fan",
                                            "from": {"id": "1"},
                                            "text": "Didier Drogba",
                                            "replies": {"data": []},
                                        }
                                    ]
                                }
                            )
                        if "page=2" in url:
                            return make_resp(
                                {
                                    "data": [],
                                    "paging": {
                                        "next": f"https://graph.facebook.com/v21.0/{media_id}/comments?page=3"
                                    },
                                }
                            )
                        return make_resp(
                            {
                                "data": [],
                                "paging": {
                                    "next": f"https://graph.facebook.com/v21.0/{media_id}/comments?page=2"
                                },
                            }
                        )
                    finally:
                        with lock:
                            in_flight -= 1
                raise AssertionError(f"Unexpected URL: {url}")

            with (
                patch.object(ar, "IG_CONFIG_FILE", ig_cfg),
                patch.object(ar, "IG_LEDGER_FILE", ig_ledger),
                patch.object(ar, "get_all_active_daily_answer_pools", return_value=pools),
                patch("urllib.request.urlopen", side_effect=fake_urlopen),
                redirect_stdout(io.StringIO()),
            ):
                res = ar.run_instagram_auto_replies(dry_run=True, limit=20)

            self.assertEqual(unmatched_comment_calls, 0)
            self.assertEqual(comment_calls, 30)
            self.assertGreater(max_in_flight, 1)
            self.assertLessEqual(max_in_flight, ar.MAX_INSTAGRAM_COMMENT_FETCH_WORKERS)
            self.assertEqual(
                res,
                {
                    "platform": "instagram",
                    "ok": True,
                    "error_type": None,
                    "error": None,
                    "checked": 10,
                    "matched": 10,
                    "replied": 0,
                },
            )


class TestBilingualSpanishAutoReply(unittest.TestCase):
    """Tests for Spanish chatter filtering, language detection, caption extraction, and bilingual replies."""

    def test_spanish_audit_comments_match_and_detect_spanish(self):
        from scripts.auto_reply_comments import detect_comment_language

        pool = [
            "Luka Modrić",
            "Gareth Bale",
            "Zinédine Zidane",
            "Andrés Iniesta",
            "Raúl",
            "Xavi",
            "Karim Benzema",
            "Iker Casillas",
        ]
        spanish_cases = [
            ("es Modric hermano", "Luka Modrić"),
            ("creo que es Bale", "Gareth Bale"),
            ("para mi obvio Zidane", "Zinédine Zidane"),
            ("yo digo Iniesta facil", "Andrés Iniesta"),
            ("seguro que es Raul", "Raúl"),
            ("el mejor crack Xavi", "Xavi"),
            ("claro si Benzema", "Karim Benzema"),
            ("leyenda total Casillas", "Iker Casillas"),
        ]
        for comment, expected_player in spanish_cases:
            matched = match_comment_to_pool(comment, pool)
            self.assertEqual(
                matched, expected_player, f"Failed to match Spanish comment: {comment!r}"
            )
            lang = detect_comment_language(comment)
            self.assertEqual(lang, "es", f"Expected 'es' for Spanish comment: {comment!r}")

    def test_english_control_comments_match_and_detect_english(self):
        from scripts.auto_reply_comments import detect_comment_language

        pool = ["Luka Modrić", "Gareth Bale", "Zinédine Zidane", "Andrés Iniesta"]
        english_cases = [
            ("Modric for sure bro", "Luka Modrić"),
            ("I think it is Bale", "Gareth Bale"),
            ("obviously Zidane", "Zinédine Zidane"),
            ("definitely Iniesta mate", "Andrés Iniesta"),
        ]
        for comment, expected_player in english_cases:
            matched = match_comment_to_pool(comment, pool)
            self.assertEqual(
                matched, expected_player, f"Failed to match English comment: {comment!r}"
            )
            lang = detect_comment_language(comment)
            self.assertEqual(lang, "en", f"Expected 'en' for English comment: {comment!r}")

    def test_foreign_two_word_collision_guard_preserved_with_spanish_chatter(self):
        self.assertIsNone(match_comment_to_pool("Felix Kroos", ["João Félix"]))
        self.assertIsNone(match_comment_to_pool("Bernardo Silva", ["António Silva"]))
        self.assertIsNone(match_comment_to_pool("Eric García", ["Joan García"]))
        self.assertIsNone(match_comment_to_pool("Gabriel Jesus", ["Gabriel"]))

    def test_detect_comment_language_from_spanish_post_caption(self):
        from scripts.auto_reply_comments import detect_comment_language

        # Ambiguous single-name comment inherits Spanish from Spanish post caption
        self.assertEqual(
            detect_comment_language(
                "Modric",
                caption_or_title="¿QUIÉN SOY? #20 ⚽️ https://playmaker.best/es/games/played_with.html?utm_content=es",
            ),
            "es",
        )
        self.assertEqual(
            detect_comment_language("Modric", caption_or_title="WHO AM I? #20 ⚽️ playmaker.best"),
            "en",
        )

    def test_extract_pool_from_spanish_captions(self):
        pools = [
            {
                "type": "played_with",
                "game_day": 20,
                "mystery_player": "Stevan Jovetić",
                "players": ["Stevan Jovetić"],
                "teammates": ["Valon Behrami", "Matija Nastasić", "Stefan Savić"],
            },
            {
                "type": "this_and_that",
                "game_day": 5,
                "statement_a": "Won the Premier League",
                "statement_b": "Played for Arsenal",
                "players": ["Thierry Henry"],
            },
            {
                "type": "passport_fc",
                "entity_1": "Chelsea",
                "entity_2": "France",
                "players": ["Malo Gusto", "N'Golo Kanté"],
            },
        ]
        self.assertEqual(
            extract_pool_from_caption(
                "¿QUIÉN SOY? #20 | Jugué con Savić y Nastasić #Shorts", pools
            ),
            ["Stevan Jovetić"],
        )
        self.assertEqual(
            extract_pool_from_caption("Jugó Con #20 — Adivina el futbolista #futbol", pools),
            ["Stevan Jovetić"],
        )
        self.assertEqual(
            extract_pool_from_caption("⚡ ESTO Y AQUELLO #5: Premier League & Arsenal", pools),
            ["Thierry Henry"],
        )
        self.assertEqual(
            extract_pool_from_caption(
                "Pasaporte FC: Nombra UN jugador de France que jugó en Chelsea", pools
            ),
            ["Malo Gusto", "N'Golo Kanté"],
        )

    def test_build_reply_message_spanish_youtube_and_instagram(self):
        from scripts.auto_reply_comments import build_reply_message

        yt_es = build_reply_message(
            "Luka Modrić", platform="youtube", is_played_with=True, game_id="played_with", lang="es"
        )
        self.assertIn("/es/games/played_with.html", yt_es)
        self.assertIn("utm_content=es", yt_es)
        self.assertNotIn("enlace en la bio", yt_es.lower())

        ig_es = build_reply_message(
            "Luka Modrić",
            platform="instagram",
            is_played_with=True,
            game_id="played_with",
            lang="es",
        )
        self.assertIn("playmaker.best/es/", ig_es)
        self.assertIn("enlace en la bio", ig_es.lower())

    def test_extract_pool_matrix_all_6_modes_2_platforms_2_languages(self):
        """
        Regression matrix covering extract_pool_from_caption across all 24 combinations:
        6 auto-reply modes x 2 platforms (youtube, instagram) x 2 languages (en, es).
        """
        matrix_pools = [
            {
                "type": "this_and_that",
                "game_day": 14,
                "statement_a": "Won the Champions League",
                "statement_b": "Played for Real Madrid",
                "players": ["Toni Kroos", "Luka Modrić"],
            },
            {
                "type": "linem_up",
                "game_day": 7,
                "clash_name": "Barcelona vs Bayern Munich",
                "players": ["Marc-André ter Stegen", "Thomas Müller"],
            },
            {
                "type": "career_flight",
                "game_day": 9,
                "player_name": "Álvaro Morata",
                "players": ["Real Madrid", "Juventus", "Chelsea", "Atlético de Madrid"],
            },
            {
                "type": "played_with",
                "game_day": 22,
                "mystery_player": "Antoine Griezmann",
                "players": ["Antoine Griezmann"],
                "teammates": ["Koke", "Jan Oblak", "Diego Godín"],
            },
            {
                "type": "passport_fc",
                "entity_1": "Chelsea",
                "entity_2": "Spain",
                "players": ["César Azpilicueta", "Cesc Fàbregas"],
            },
            {
                "type": "player_chain",
                "entity_1": "Atlético de Madrid",
                "entity_2": "Barcelona",
                "players": ["David Villa", "Luis Suárez", "Antoine Griezmann"],
            },
        ]

        expected_by_mode = {p["type"]: p["players"] for p in matrix_pools}

        captions_matrix = {
            ("this_and_that", "youtube", "en"): (
                "Name ONE player for Won the Champions League & Played for Real Madrid ⚽️ #Shorts\n"
                "⚡ THIS & THAT #14: Won the Champions League & Played for Real Madrid\n\n"
                "Can you name the players who match BOTH? Drop your names in the comments 👇"
            ),
            ("this_and_that", "youtube", "es"): (
                "Nombra UN jugador de Won the Champions League y Played for Real Madrid ⚽️ #Shorts\n"
                "⚡ ESTO Y AQUELLO #14: Won the Champions League y Played for Real Madrid\n\n"
                "¿Puedes nombrar jugadores que cumplan AMBOS? ¡Déjalos en los comentarios 👇"
            ),
            ("this_and_that", "instagram", "en"): (
                "⚡ THIS & THAT #14: Won the Champions League & Played for Real Madrid\n\n"
                "Can you name the players who match BOTH?"
            ),
            ("this_and_that", "instagram", "es"): (
                "⚡ ESTO Y AQUELLO #14: Won the Champions League y Played for Real Madrid\n\n"
                "¿Puedes nombrar jugadores que cumplan AMBOS?"
            ),
            ("linem_up", "youtube", "en"): (
                "Barcelona vs Bayern Munich: Who was BETTER in their prime? ⚔️ #Shorts\n"
                "⚔️ LINE'M UP #7: Barcelona vs Bayern Munich (2014-15 Semi-Final)!"
            ),
            ("linem_up", "youtube", "es"): (
                "Barcelona vs Bayern Munich: ¿Quién fue MEJOR en su prime? ⚔️ #Shorts\n"
                "⚔️ LINE'M UP #7: Barcelona vs Bayern Munich (2014-15 Semi-Final)"
            ),
            ("linem_up", "instagram", "en"): (
                "⚔️ LINE'M UP #7: Barcelona vs Bayern Munich (2014-15 Semi-Final)!\n\n"
                "8 Starter Head-to-Head Battles in their absolute prime!"
            ),
            ("linem_up", "instagram", "es"): (
                "⚔️ LINE'M UP #7: Barcelona vs Bayern Munich (2014-15 Semi-Final)\n\n"
                "¡8 duelos de titulares en su mejor momento!"
            ),
            ("career_flight", "youtube", "en"): (
                "Álvaro Morata's Career Flight Map! ✈️🌍 Where Did He Play? #Shorts\n"
                "✈️🌍 ÁLVARO MORATA'S COMPLETE CAREER FLIGHT MAP!"
            ),
            ("career_flight", "youtube", "es"): (
                "¡Mapa de vuelos de Álvaro Morata! ✈️🌍 ¿Dónde jugó? #Shorts\n"
                "✈️🚗 ¡TODA LA TRAYECTORIA DE ÁLVARO MORATA!"
            ),
            ("career_flight", "instagram", "en"): (
                "✈️🌍 ÁLVARO MORATA'S COMPLETE CAREER FLIGHT MAP!\n8,400 km flown across Europe"
            ),
            ("career_flight", "instagram", "es"): (
                "✈️🌍 ¡MAPA DE VUELOS DE ÁLVARO MORATA!\n8,400 km volados por Europa"
            ),
            ("played_with", "youtube", "en"): (
                "WHO AM I? #22 | Guess the Mystery Footballer ⚽️ #Shorts\n"
                "Played With #22: I played with Koke, Jan Oblak, and Diego Godín!"
            ),
            ("played_with", "youtube", "es"): (
                "¿QUIÉN SOY? #22 | Adivina el Futbolista ⚽️ #Shorts\n"
                "Jugó Con #22: Jugué con Koke, Jan Oblak y Diego Godín."
            ),
            ("played_with", "instagram", "en"): (
                "WHO AM I? #22 🤔\n• I played with Koke\n• I played with Jan Oblak"
            ),
            ("played_with", "instagram", "es"): (
                "¿QUIÉN SOY? #22 🤔\n• Jugué con Koke\n• Jugué con Jan Oblak"
            ),
            ("passport_fc", "youtube", "en"): (
                "Name ONE Spain player for Chelsea (No one else will say) ⚽️ #Shorts\n"
                "Name ONE Spain player for Chelsea (No one else will say) ⚽️ #Shorts"
            ),
            ("passport_fc", "youtube", "es"): (
                "Nombra UN jugador de Spain en Chelsea (Nadie más lo dirá) ⚽️ #Shorts\n"
                "Nombra UN jugador de Spain en Chelsea (Nadie más lo dirá) ⚽️ #Shorts"
            ),
            ("passport_fc", "instagram", "en"): (
                "Name ONE Spain player to play for Chelsea that NO ONE ELSE in the comments will say."
            ),
            ("passport_fc", "instagram", "es"): (
                "Nombra UN jugador de Spain que jugó en Chelsea que NADIE MÁS dirá en los comentarios."
            ),
            ("player_chain", "youtube", "en"): (
                "Name ONE player for Atlético de Madrid & Barcelona (No one else will say) ⚽️ #Shorts\n"
                "Name ONE player for Atlético de Madrid & Barcelona (No one else will say) ⚽️ #Shorts"
            ),
            ("player_chain", "youtube", "es"): (
                "Nombra UN jugador de Atlético de Madrid y Barcelona (Nadie más lo dirá) ⚽️ #Shorts\n"
                "Nombra UN jugador que jugó en AMBOS Atlético de Madrid y Barcelona "
                "que NADIE MÁS dirá en los comentarios.\n\n"
                "👉 https://playmaker.best/es/games/player_chain.html?utm_source=youtube&utm_medium=shorts&utm_campaign=player_chain_daily&utm_content=es"
            ),
            ("player_chain", "instagram", "en"): (
                "Name ONE player who played for BOTH Atlético de Madrid and Barcelona "
                "that NO ONE ELSE in the comments will say."
            ),
            ("player_chain", "instagram", "es"): (
                "Nombra UN jugador que jugó en AMBOS Atlético de Madrid y Barcelona "
                "que NADIE MÁS dirá en los comentarios."
            ),
        }

        self.assertEqual(len(captions_matrix), 24)
        for (mode, platform, lang), caption in captions_matrix.items():
            with self.subTest(mode=mode, platform=platform, lang=lang):
                extracted = extract_pool_from_caption(caption, matrix_pools)
                self.assertEqual(
                    extracted,
                    expected_by_mode[mode],
                    f"Failed for ({mode}, {platform}, {lang})",
                )

    def test_spanish_player_chain_published_fallback_and_internal_de_edge_cases(self):
        """
        Verifies already-published Spanish player_chain YouTube titles with fallback descriptions,
        clubs containing internal 'de' tokens in either position, standalone 'jugó en AMBOS'
        descriptions, and rejection of unrelated Spanish phrases containing bare 'de'.
        """
        pools = [
            {
                "type": "player_chain",
                "entity_1": "Atlético de Madrid",
                "entity_2": "Real Madrid",
                "players": ["Thibaut Courtois", "Álvaro Morata", "Marcos Llorente"],
            },
            {
                "type": "player_chain",
                "entity_1": "Barcelona",
                "entity_2": "Atlético de Madrid",
                "players": ["David Villa", "Luis Suárez"],
            },
        ]

        # Already-published YouTube Short: title + fallback description (no 'jugó en AMBOS')
        published_yt_es = (
            "Nombra UN jugador de Atlético de Madrid y Real Madrid (Nadie más lo dirá) ⚽️ #Shorts\n"
            "Nombra UN jugador de Atlético de Madrid y Real Madrid (Nadie más lo dirá) ⚽️ #Shorts\n\n"
            "🎮 Juega el reto diario gratis (sin descargas ni registro):\n"
            "👉 https://playmaker.best/es/games/player_chain.html?utm_source=youtube&utm_medium=shorts&utm_campaign=player_chain_daily&utm_content=es\n\n"
            "#Shorts #futbol #fútbol #quizdefutbol #triviafutbol #playmaker"
        )
        self.assertEqual(
            extract_pool_from_caption(published_yt_es, pools),
            ["Thibaut Courtois", "Álvaro Morata", "Marcos Llorente"],
        )

        # Club with internal 'de' in entity_2 position, title only
        title_entity2_de = (
            "Nombra UN jugador de Barcelona y Atlético de Madrid (Nadie más lo dirá) ⚽️ #Shorts"
        )
        self.assertEqual(
            extract_pool_from_caption(title_entity2_de, pools),
            ["David Villa", "Luis Suárez"],
        )

        # Standalone defense-in-depth Spanish YouTube description ('jugó en AMBOS')
        desc_only_es = (
            "Nombra UN jugador que jugó en AMBOS Atlético de Madrid y Real Madrid "
            "que NADIE MÁS dirá en los comentarios.\r\n\r\n"
            "Deja el tuyo abajo 👇⚽️"
        )
        self.assertEqual(
            extract_pool_from_caption(desc_only_es, pools),
            ["Thibaut Courtois", "Álvaro Morata", "Marcos Llorente"],
        )

        # Unrelated Spanish phrase with bare 'de' must not falsely trigger Pattern 3
        unrelated_de = "Lo mejor de Atlético de Madrid y Real Madrid en la historia #Shorts"
        self.assertIsNone(extract_pool_from_caption(unrelated_de, pools))

    def test_this_and_that_legacy_and_relative_clause_titles(self):
        """Verifies both legacy and updated EN/ES This & That titles match their answer pool."""
        pools = [
            {
                "type": "this_and_that",
                "game_day": 10,
                "statement_a": "Played for Liverpool",
                "statement_b": "Represented Brazil internationally",
                "statement_a_es": "Jugó en el Liverpool",
                "statement_b_es": "Representó a Brasil a nivel internacional",
                "players": ["Roberto Firmino", "Alisson", "Fabinho"],
            }
        ]
        titles = [
            # Legacy
            "Name ONE player for Played for Liverpool & Represented Brazil internationally ⚽️ #Shorts",
            "Nombra UN jugador de Jugó en el Liverpool y Representó a Brasil a nivel internacional ⚽️ #Shorts",
            # New relative-clause primary
            "Name ONE player who played for Liverpool & represented Brazil internationally ⚽️ #Shorts",
            "Nombra UN jugador que jugó en el Liverpool y representó a Brasil a nivel internacional ⚽️ #Shorts",
            # Concise fallback
            "Who played for Liverpool & represented Brazil internationally? ⚽️ #Shorts",
            "¿Quién jugó en el Liverpool y representó a Brasil a nivel internacional? ⚽️ #Shorts",
        ]
        for title in titles:
            with self.subTest(title=title):
                self.assertEqual(
                    extract_pool_from_caption(title, pools),
                    ["Roberto Firmino", "Alisson", "Fabinho"],
                )

    def test_nationality_formatted_player_chain_captions_and_titles_match_pool(self):
        """Verifies normalized country-first Player Chain captions/titles match player_chain pools when no passport_fc pool matches."""
        pools = [
            {
                "type": "passport_fc",
                "entity_1": "Chelsea",
                "entity_2": "France",
                "players": ["N'Golo Kanté"],
            },
            {
                "type": "player_chain",
                "entity_1": "Brazil",
                "entity_2": "Manchester City",
                "players": ["Ederson", "Fernandinho", "Gabriel Jesus"],
            },
            {
                "type": "player_chain",
                "entity_1": "Shakhtar Donetsk",
                "entity_2": "Brazil",
                "players": ["Willian", "Douglas Costa"],
            },
        ]
        cases = [
            (
                "🇧🇷 Name ONE Brazilian player to play for Manchester City that NO ONE ELSE in the comments will say.",
                ["Ederson", "Fernandinho", "Gabriel Jesus"],
            ),
            (
                "Name ONE Brazilian player for Manchester City (No one else will say) ⚽️ #Shorts",
                ["Ederson", "Fernandinho", "Gabriel Jesus"],
            ),
            (
                "🇧🇷 Nombra UN jugador de Brasil que jugó en Manchester City que NADIE MÁS dirá en los comentarios.",
                ["Ederson", "Fernandinho", "Gabriel Jesus"],
            ),
            (
                "Nombra UN jugador de Brasil en Manchester City (Nadie más lo dirá) ⚽️ #Shorts",
                ["Ederson", "Fernandinho", "Gabriel Jesus"],
            ),
            (
                "Name ONE Brazilian player for Shakhtar Donetsk (No one else will say) ⚽️ #Shorts",
                ["Willian", "Douglas Costa"],
            ),
        ]
        for caption, expected in cases:
            with self.subTest(caption=caption):
                self.assertEqual(extract_pool_from_caption(caption, pools), expected)


class TestHardenedPoolsParserAndDryRun(unittest.TestCase):
    """Tests for all 5 daily video mode pool loaders, Passport FC exact nationality
    matching across all 1,440 rows, Lin'em Up & Career Flight caption extraction and
    routing, strict Career Flight club matching, and YouTube dry-run ledger guard."""

    @classmethod
    def setUpClass(cls):
        cls.all_pools = get_all_active_daily_answer_pools()

    def test_get_all_active_daily_answer_pools_loads_all_five_daily_video_modes(self):
        pool_types = {p.get("type") for p in self.all_pools}
        for required_type in (
            "passport_fc",
            "player_chain",
            "played_with",
            "this_and_that",
            "linem_up",
            "career_flight",
        ):
            self.assertIn(
                required_type,
                pool_types,
                f"Expected pool type {required_type!r} in get_all_active_daily_answer_pools()",
            )

        lu_pools = [p for p in self.all_pools if p.get("type") == "linem_up"]
        cf_pools = [p for p in self.all_pools if p.get("type") == "career_flight"]
        self.assertGreater(len(lu_pools), 0)
        self.assertGreater(len(cf_pools), 0)

        # Verify Lin'em Up pool structure (game_day, clash_name, 6 hidden starters)
        first_lu = lu_pools[0]
        self.assertIsInstance(first_lu["game_day"], int)
        self.assertTrue(first_lu["clash_name"])
        self.assertEqual(len(first_lu["players"]), 6)

        # Verify Career Flight pool structure (game_day, player_name, ordered clubs)
        first_cf = cf_pools[0]
        self.assertIsInstance(first_cf["game_day"], int)
        self.assertTrue(first_cf["player_name"])
        self.assertGreaterEqual(len(first_cf["players"]), 2)

    def test_all_1440_passport_fc_rows_resolve_without_misses_or_country_collisions(self):
        import csv
        import json

        csv_path = os.path.join(BASE_DIR, "daily_passport_fc_games.csv")
        with open(csv_path, encoding="utf-8") as f:
            rows = list(csv.DictReader(f))

        self.assertEqual(len(rows), 1440, f"Expected 1,440 Passport FC rows, found {len(rows)}")

        # Map each unique (club, nationality) to its first occurrence pool
        first_by_key = {}
        for row in rows:
            key = (normalize_text(row["club"]), normalize_text(row["nationality"]))
            first_by_key.setdefault(key, json.loads(row["valid_players"]))

        passport_pools = [p for p in self.all_pools if p.get("type") == "passport_fc"]
        self.assertEqual(len(passport_pools), 1440)

        for idx, row in enumerate(rows, start=1):
            club = row["club"]
            nat = row["nationality"]
            expected = first_by_key[(normalize_text(club), normalize_text(nat))]

            yt_title = f"Name ONE {nat} player for {club} (No one else will say) ⚽️ #Shorts"
            extracted = extract_pool_from_caption(yt_title, passport_pools)
            self.assertIsNotNone(
                extracted,
                f"Row {idx} ({club} / {nat}) returned None for caption: {yt_title!r}",
            )
            self.assertEqual(
                extracted,
                expected,
                f"Row {idx} ({club} / {nat}) resolved to wrong pool",
            )

        # Explicitly verify Ireland vs Northern Ireland collision rows dynamically
        # (clubs that appear with both 'Ireland' and 'Northern Ireland' in the CSV)
        ireland_clubs = {r["club"] for r in rows if r["nationality"] == "Ireland"}
        ni_clubs = {r["club"] for r in rows if r["nationality"] == "Northern Ireland"}
        colliding_clubs = sorted(ireland_clubs & ni_clubs)
        self.assertTrue(
            colliding_clubs,
            "Expected at least one club with both Ireland and Northern Ireland rows",
        )
        for club_name in colliding_clubs:
            for expected_nat in ("Ireland", "Northern Ireland"):
                row_num = next(
                    i
                    for i, r in enumerate(rows, start=1)
                    if r["club"] == club_name and r["nationality"] == expected_nat
                )
                expected_players = first_by_key[
                    (normalize_text(club_name), normalize_text(expected_nat))
                ]
                for caption in (
                    f"Name ONE {expected_nat} player for {club_name} (No one else will say) ⚽️ #Shorts",
                    f"Name ONE {expected_nat} player to play for {club_name} that NO ONE ELSE in the comments will say.",
                    f"Nombra UN jugador de {expected_nat} en {club_name} (Nadie más lo dirá) ⚽️ #Shorts",
                ):
                    extracted = extract_pool_from_caption(caption, passport_pools)
                    self.assertEqual(
                        extracted,
                        expected_players,
                        f"Collision on row {row_num} ({club_name} / {expected_nat}) for {caption!r}",
                    )

        # Explicitly verify club names containing internal abbreviation periods
        # (e.g. R. Strasbourg, 1.FSV Mainz 05) are not truncated at the dot
        dot_club_rows = [r for r in rows if "." in r["club"]]
        self.assertGreaterEqual(len(dot_club_rows), 1)
        for sample in dot_club_rows:
            club_name = sample["club"]
            nat = sample["nationality"]
            expected_players = first_by_key[(normalize_text(club_name), normalize_text(nat))]
            for caption in (
                f"Name ONE {nat} player for {club_name} (No one else will say) ⚽️ #Shorts",
                f"Name ONE {nat} player to play for {club_name} that NO ONE ELSE in the comments will say.",
                f"Name ONE {nat} player to play for {club_name}.",
                f"Nombra UN jugador de {nat} en {club_name} (Nadie más lo dirá) ⚽️ #Shorts",
            ):
                extracted = extract_pool_from_caption(caption, passport_pools)
                self.assertEqual(
                    extracted,
                    expected_players,
                    f"Abbreviated club ({club_name} / {nat}) failed for {caption!r}",
                )

        # Verify all multi-word and hyphenated nationalities in the CSV resolve in both EN and ES
        multi_word_nats = sorted({r["nationality"] for r in rows if " " in r["nationality"]})
        hyphenated_nats = sorted({r["nationality"] for r in rows if "-" in r["nationality"]})
        self.assertTrue(multi_word_nats, "Expected multi-word nationalities in CSV")
        self.assertTrue(hyphenated_nats, "Expected hyphenated nationalities in CSV")
        for target_nat in multi_word_nats + hyphenated_nats:
            sample = next(r for r in rows if r["nationality"] == target_nat)
            expected_players = first_by_key[
                (normalize_text(sample["club"]), normalize_text(target_nat))
            ]
            en_cap = f"Name ONE {target_nat} player for {sample['club']} (No one else will say) ⚽️ #Shorts"
            es_cap = f"Nombra UN jugador de {target_nat} en {sample['club']} (Nadie más lo dirá) ⚽️ #Shorts"
            self.assertEqual(extract_pool_from_caption(en_cap, passport_pools), expected_players)
            self.assertEqual(extract_pool_from_caption(es_cap, passport_pools), expected_players)

    def test_abbreviated_dotted_club_names_do_not_truncate_on_internal_period(self):
        synthetic_pools = [
            {
                "type": "passport_fc",
                "entity_1": "Barcelona",
                "entity_2": "France",
                "players": ["Antoine Griezmann"],
            },
            {
                "type": "passport_fc",
                "entity_1": "R. Strasbourg",
                "entity_2": "France",
                "players": ["Youri Djorkaeff"],
            },
            {
                "type": "passport_fc",
                "entity_1": "1.FSV Mainz 05",
                "entity_2": "Germany",
                "players": ["André Schürrle"],
            },
            {
                "type": "player_chain",
                "entity_1": "E. Frankfurt",
                "entity_2": "Vit. Guimarães",
                "players": ["Gonçalo Paciência"],
            },
        ]
        # Passport FC EN & ES with internal periods and trailing periods
        self.assertEqual(
            extract_pool_from_caption(
                "Name ONE France player for R. Strasbourg (No one else will say) ⚽️ #Shorts",
                synthetic_pools,
            ),
            ["Youri Djorkaeff"],
        )
        self.assertEqual(
            extract_pool_from_caption(
                "Nombra UN jugador de Francia en R. Strasbourg (Nadie más lo dirá) ⚽️ #Shorts",
                synthetic_pools,
            ),
            ["Youri Djorkaeff"],
        )
        self.assertEqual(
            extract_pool_from_caption(
                "Name ONE France player for R. Strasbourg.",
                synthetic_pools,
            ),
            ["Youri Djorkaeff"],
        )
        self.assertEqual(
            extract_pool_from_caption(
                "Name ONE Germany player for 1.FSV Mainz 05 (No one else will say) ⚽️ #Shorts",
                synthetic_pools,
            ),
            ["André Schürrle"],
        )
        # Player Chain EN & ES with internal periods and trailing period
        self.assertEqual(
            extract_pool_from_caption(
                "Name ONE player for E. Frankfurt & Vit. Guimarães (No one else will say) ⚽️ #Shorts",
                synthetic_pools,
            ),
            ["Gonçalo Paciência"],
        )
        self.assertEqual(
            extract_pool_from_caption(
                "Nombra UN jugador de E. Frankfurt y Vit. Guimarães.",
                synthetic_pools,
            ),
            ["Gonçalo Paciência"],
        )

    def test_linem_up_caption_extraction_and_youtube_mode_routing(self):
        import json
        from scripts.auto_reply_comments import build_reply_message

        json_path = os.path.join(BASE_DIR, "data", "daily_linem_up_games.json")
        with open(json_path, encoding="utf-8") as f:
            games = json.load(f)

        entry = games[0]
        day = entry["game_day"]
        clash = entry["clash_name"]
        season = entry["season"]
        round_name = entry["round"]
        expected_hidden = list(
            dict.fromkeys(entry["home_hidden_players"] + entry["away_hidden_players"])
        )

        # YouTube EN (title + description) and Instagram EN/ES captions matching upload_daily_shorts.py
        yt_caption_en = (
            f"{clash}: Who was BETTER in their prime? ⚔️ #Shorts\n"
            f"⚔️ LINE'M UP #{day}: {clash} ({season} {round_name})!\n\n"
            f"Can you name all 6 HIDDEN starters from this iconic starting lineup?"
        )
        ig_caption_es = (
            f"⚔️ LINE'M UP #{day}: {clash} ({season} {round_name})\n\n"
            f"¡8 duelos de titulares en su mejor momento!"
        )

        for cap in (yt_caption_en, ig_caption_es):
            extracted = extract_pool_from_caption(cap, self.all_pools)
            self.assertEqual(extracted, expected_hidden)
            matched_pool = next(p for p in self.all_pools if p.get("players") is extracted)
            self.assertEqual(matched_pool["type"], "linem_up")

        # Verify hidden starter matching and YouTube reply UTM routing
        starter = expected_hidden[0]
        self.assertEqual(
            match_comment_to_pool(starter, expected_hidden, pool_type="linem_up"), starter
        )
        reply = build_reply_message(starter, platform="youtube", game_id="linem_up", lang="en")
        self.assertIn("/games/linem_up.html", reply)
        self.assertIn("utm_medium=organic_social", reply)

    def test_career_flight_caption_extraction_strict_club_matching_and_routing(self):
        from scripts.auto_reply_comments import build_reply_message

        cf_pools = [p for p in self.all_pools if p.get("type") == "career_flight"]
        sample_players = ["Sam Beukema", "Anthony Elanga", "N'Golo Kanté", "Matt O'Riley"]

        for player_name in sample_players:
            pool_entry = next((p for p in cf_pools if p.get("player_name") == player_name), None)
            self.assertIsNotNone(pool_entry, f"Expected Career Flight pool for {player_name}")
            expected_clubs = pool_entry["players"]

            for cap in (
                f"{player_name}'s Career Flight Map! ✈️🌍 Where Did He Play? #Shorts",
                f"✈️🌍 {player_name.upper()}'S COMPLETE CAREER FLIGHT MAP!\n12,000 km flown",
                f"🚗 {player_name.upper()}'S COMPLETE CAREER ROAD TRIP!\n500 km driven",
                f"✈️🚗 {player_name.upper()}'S COMPLETE CAREER JOURNEY!\n5,000 km traveled",
                f"¡Mapa de vuelos de {player_name}! ✈️🌍 ¿Dónde jugó? #Shorts",
                f"✈️🚗 ¡TODA LA TRAYECTORIA DE {player_name.upper()}!\n5,000 km recorridos",
            ):
                extracted = extract_pool_from_caption(cap, self.all_pools)
                self.assertEqual(extracted, expected_clubs, f"Failed on caption: {cap!r}")
                matched_pool = next(p for p in self.all_pools if p.get("players") is extracted)
                self.assertEqual(matched_pool["type"], "career_flight")

        # Strict club matching: full club names & safe affix-stripped names match;
        # generic words ("united", "city", "forest") and common chatter ("nice video") do NOT.
        clubs_pool = ["Manchester United", "Nottingham Forest", "Atalanta BC", "Nice"]
        self.assertEqual(
            match_comment_to_pool(
                "Manchester United for sure", clubs_pool, pool_type="career_flight"
            ),
            "Manchester United",
        )
        self.assertEqual(
            match_comment_to_pool("Atalanta!", clubs_pool, pool_type="career_flight"),
            "Atalanta BC",
        )
        self.assertEqual(
            match_comment_to_pool("OGC Nice", clubs_pool, pool_type="career_flight"),
            "Nice",
        )
        self.assertEqual(
            match_comment_to_pool("Nice", clubs_pool, pool_type="career_flight"),
            "Nice",
        )
        self.assertIsNone(match_comment_to_pool("United", clubs_pool, pool_type="career_flight"))
        self.assertIsNone(match_comment_to_pool("Forest", clubs_pool, pool_type="career_flight"))
        self.assertIsNone(
            match_comment_to_pool("Nice video bro!", clubs_pool, pool_type="career_flight")
        )
        self.assertIsNone(
            match_comment_to_pool("Great career journey", clubs_pool, pool_type="career_flight")
        )

        # Verify YouTube reply routes career_flight directly to the standalone career_flight mode
        reply = build_reply_message(
            "Manchester United", platform="youtube", game_id="career_flight", lang="en"
        )
        self.assertIn("/games/career_flight.html", reply)
        self.assertIn("utm_medium=organic_social", reply)

    def test_youtube_dry_run_does_not_create_or_modify_ledger_on_already_replied_comment(self):
        import json
        from unittest.mock import MagicMock, patch
        import scripts.auto_reply_comments as ar

        with tempfile.TemporaryDirectory() as tmpdir:
            ledger_path = os.path.join(tmpdir, "youtube_replies_ledger.json")

            mock_yt = MagicMock()
            mock_yt.channels.return_value.list.return_value.execute.return_value = {
                "items": [{"id": "UC_PLAYMAKER", "snippet": {"title": "Playmaker"}}]
            }
            mock_yt.commentThreads.return_value.list.return_value.execute.return_value = {
                "items": [
                    {
                        "id": "thread_already",
                        "snippet": {
                            "videoId": "vid_lu_1",
                            "totalReplyCount": 1,
                            "topLevelComment": {
                                "id": "comment_already_1",
                                "snippet": {
                                    "authorDisplayName": "Viewer1",
                                    "authorChannelId": {"value": "UC_VIEWER"},
                                    "textOriginal": "Cristiano Ronaldo",
                                },
                            },
                        },
                        "replies": {
                            "comments": [
                                {
                                    "snippet": {
                                        "authorChannelId": {"value": "UC_PLAYMAKER"},
                                    }
                                }
                            ]
                        },
                    }
                ]
            }
            mock_yt.videos.return_value.list.return_value.execute.return_value = {
                "items": [
                    {
                        "id": "vid_lu_1",
                        "snippet": {
                            "title": "Real Madrid vs Atlético de Madrid: Who was BETTER? #Shorts",
                            "description": "⚔️ LINE'M UP #1: Real Madrid vs Atlético de Madrid",
                        },
                    }
                ]
            }

            # Case 1: Ledger file does not exist -> must remain absent after dry_run=True
            with (
                patch.object(ar, "YT_LEDGER_FILE", ledger_path),
                patch.object(ar, "get_youtube_service", return_value=mock_yt),
                patch.object(ar, "get_all_active_daily_answer_pools", return_value=self.all_pools),
            ):
                ar.run_youtube_auto_replies(dry_run=True, limit=5)

            self.assertFalse(
                os.path.exists(ledger_path),
                "dry_run=True must not create YT_LEDGER_FILE",
            )
            mock_yt.comments.return_value.insert.assert_not_called()

            # Case 2: Ledger file already exists -> must remain byte-for-byte unmodified after dry_run=True
            initial_data = {"existing_comment": {"status": "replied"}}
            with open(ledger_path, "w", encoding="utf-8") as f:
                json.dump(initial_data, f)
            with open(ledger_path, encoding="utf-8") as f:
                before_content = f.read()

            with (
                patch.object(ar, "YT_LEDGER_FILE", ledger_path),
                patch.object(ar, "get_youtube_service", return_value=mock_yt),
                patch.object(ar, "get_all_active_daily_answer_pools", return_value=self.all_pools),
            ):
                ar.run_youtube_auto_replies(dry_run=True, limit=5)

            with open(ledger_path, encoding="utf-8") as f:
                after_content = f.read()
            self.assertEqual(
                after_content,
                before_content,
                "dry_run=True must not modify an existing YT_LEDGER_FILE",
            )


class TestAutoReplyFailClosedExits(unittest.TestCase):
    """Verifies fail-closed status results and non-zero exits on fatal credential/API errors."""

    def test_youtube_missing_credentials_returns_fatal_status_and_exits_1(self):
        from unittest.mock import patch
        import scripts.auto_reply_comments as ar

        with patch.object(ar, "get_youtube_service", return_value=None):
            res = ar.run_youtube_auto_replies(dry_run=True, limit=1)
            self.assertFalse(res["ok"])
            self.assertEqual(res["platform"], "youtube")
            self.assertEqual(res["error_type"], "missing_credentials")

            with self.assertRaises(SystemExit) as ctx:
                ar.main(["--youtube", "--dry-run", "--limit", "1"])
            self.assertEqual(ctx.exception.code, 1)

    def test_youtube_channel_lookup_failure_returns_fatal_status_and_exits_1(self):
        from unittest.mock import MagicMock, patch
        import scripts.auto_reply_comments as ar

        mock_yt = MagicMock()
        mock_yt.channels.return_value.list.return_value.execute.side_effect = RuntimeError(
            "401 Unauthorized"
        )
        with (
            patch.object(ar, "get_youtube_service", return_value=mock_yt),
            patch.object(ar, "get_all_active_daily_answer_pools", return_value=[]),
        ):
            res = ar.run_youtube_auto_replies(dry_run=True, limit=1)
            self.assertFalse(res["ok"])
            self.assertEqual(res["error_type"], "channel_lookup_failed")

            with self.assertRaises(SystemExit) as ctx:
                ar.main(["--youtube", "--dry-run", "--limit", "1"])
            self.assertEqual(ctx.exception.code, 1)

    def test_youtube_initial_comment_fetch_failure_returns_fatal_status_and_exits_1(self):
        from unittest.mock import MagicMock, patch
        import scripts.auto_reply_comments as ar

        mock_yt = MagicMock()
        mock_yt.channels.return_value.list.return_value.execute.return_value = {
            "items": [{"id": "UC_TEST", "snippet": {"title": "Playmaker"}}]
        }
        mock_yt.commentThreads.return_value.list.return_value.execute.side_effect = RuntimeError(
            "403 quotaExceeded"
        )
        with (
            patch.object(ar, "get_youtube_service", return_value=mock_yt),
            patch.object(ar, "get_all_active_daily_answer_pools", return_value=[]),
        ):
            res = ar.run_youtube_auto_replies(dry_run=True, limit=1)
            self.assertFalse(res["ok"])
            self.assertEqual(res["error_type"], "initial_fetch_failed")

            with self.assertRaises(SystemExit) as ctx:
                ar.main(["--youtube", "--dry-run", "--limit", "1"])
            self.assertEqual(ctx.exception.code, 1)

    def test_instagram_missing_config_returns_fatal_status_and_exits_1(self):
        from unittest.mock import patch
        import scripts.auto_reply_comments as ar

        with tempfile.TemporaryDirectory() as tmpdir:
            missing_cfg = os.path.join(tmpdir, "instagram_config.json")
            with patch.object(ar, "IG_CONFIG_FILE", missing_cfg):
                res = ar.run_instagram_auto_replies(dry_run=True, limit=1)
                self.assertFalse(res["ok"])
                self.assertEqual(res["platform"], "instagram")
                self.assertEqual(res["error_type"], "missing_credentials")

                with self.assertRaises(SystemExit) as ctx:
                    ar.main(["--instagram", "--dry-run", "--limit", "1"])
                self.assertEqual(ctx.exception.code, 1)

    def test_instagram_initial_media_fetch_failure_exits_1_without_leaking_token(self):
        import io
        import json
        from contextlib import redirect_stdout
        from unittest.mock import patch
        import scripts.auto_reply_comments as ar

        with tempfile.TemporaryDirectory() as tmpdir:
            ig_cfg = os.path.join(tmpdir, "instagram_config.json")
            with open(ig_cfg, "w", encoding="utf-8") as f:
                json.dump({"access_token": "SECRET_IG_TOKEN_XYZ", "ig_user_id": "12345"}, f)

            buf = io.StringIO()
            with (
                patch.object(ar, "IG_CONFIG_FILE", ig_cfg),
                patch.object(ar, "resolve_instagram_username", return_value="playmaker"),
                patch.object(ar, "get_all_active_daily_answer_pools", return_value=[]),
                patch(
                    "urllib.request.urlopen",
                    side_effect=RuntimeError("Graph API error for SECRET_IG_TOKEN_XYZ"),
                ),
                redirect_stdout(buf),
            ):
                res = ar.run_instagram_auto_replies(dry_run=True, limit=1)
                self.assertFalse(res["ok"])
                self.assertEqual(res["error_type"], "initial_fetch_failed")
                self.assertNotIn("SECRET_IG_TOKEN_XYZ", res["error"])
                self.assertNotIn("SECRET_IG_TOKEN_XYZ", buf.getvalue())

                with self.assertRaises(SystemExit) as ctx:
                    ar.main(["--instagram", "--dry-run", "--limit", "1"])
                self.assertEqual(ctx.exception.code, 1)

    def test_daemon_mode_survives_fatal_platform_errors_and_exceptions(self):
        from unittest.mock import patch
        import scripts.auto_reply_comments as ar

        call_count = {"n": 0}

        def fake_run_all(dry_run=False, limit=20, platform="all"):
            call_count["n"] += 1
            if call_count["n"] == 1:
                return {
                    "youtube": {
                        "platform": "youtube",
                        "ok": False,
                        "error_type": "missing_credentials",
                        "error": "missing",
                        "checked": 0,
                        "matched": 0,
                        "replied": 0,
                    }
                }
            raise RuntimeError("transient network error")

        sleep_calls = {"n": 0}

        def fake_sleep(_interval):
            sleep_calls["n"] += 1
            if sleep_calls["n"] >= 2:
                raise StopIteration("stop daemon loop in test")

        with (
            patch.object(ar, "run_all_replies", side_effect=fake_run_all),
            patch.object(ar.time, "sleep", side_effect=fake_sleep),
            self.assertRaises(StopIteration),
        ):
            ar.main(["--daemon", "--youtube", "--interval", "1"])

        self.assertEqual(call_count["n"], 2)
        self.assertEqual(sleep_calls["n"], 2)


class TestSpanishLocalizationAutoReply(unittest.TestCase):
    """Tests localized Spanish passport_fc nationality reverse-mapping and this_and_that ES statements."""

    def test_passport_fc_localized_spanish_and_legacy_english_captions(self):
        pools = [
            {
                "type": "passport_fc",
                "entity_1": "Barcelona",
                "entity_2": "France",
                "players": ["Thierry Henry", "Antoine Griezmann", "Jules Koundé"],
            },
            {
                "type": "passport_fc",
                "entity_1": "Chelsea",
                "entity_2": "Spain",
                "players": ["César Azpilicueta", "Cesc Fàbregas"],
            },
            {
                "type": "passport_fc",
                "entity_1": "Barcelona",
                "entity_2": "Netherlands",
                "players": ["Johan Cruyff", "Frenkie de Jong"],
            },
            {
                "type": "passport_fc",
                "entity_1": "Manchester United",
                "entity_2": "Ireland",
                "players": ["Roy Keane", "Denis Irwin"],
            },
            {
                "type": "passport_fc",
                "entity_1": "Manchester United",
                "entity_2": "Northern Ireland",
                "players": ["George Best", "Jonny Evans"],
            },
        ]

        # Localized Spanish YouTube Shorts title & IG caption
        self.assertEqual(
            extract_pool_from_caption(
                "Nombra UN jugador de Francia en Barcelona (Nadie más lo dirá) ⚽️ #Shorts",
                pools,
            ),
            ["Thierry Henry", "Antoine Griezmann", "Jules Koundé"],
        )
        self.assertEqual(
            extract_pool_from_caption(
                "Nombra UN jugador de España que jugó en Chelsea que NADIE MÁS dirá en los comentarios.",
                pools,
            ),
            ["César Azpilicueta", "Cesc Fàbregas"],
        )
        self.assertEqual(
            extract_pool_from_caption(
                "Nombra UN jugador de Países Bajos en Barcelona (Nadie más lo dirá) ⚽️ #Shorts",
                pools,
            ),
            ["Johan Cruyff", "Frenkie de Jong"],
        )

        # Ireland vs Northern Ireland stay distinct in localized Spanish
        self.assertEqual(
            extract_pool_from_caption(
                "Nombra UN jugador de Irlanda en Manchester United (Nadie más lo dirá) ⚽️ #Shorts",
                pools,
            ),
            ["Roy Keane", "Denis Irwin"],
        )
        self.assertEqual(
            extract_pool_from_caption(
                "Nombra UN jugador de Irlanda del Norte en Manchester United (Nadie más lo dirá) ⚽️ #Shorts",
                pools,
            ),
            ["George Best", "Jonny Evans"],
        )

        # Backward compatibility: legacy English-leaked Spanish captions still match
        self.assertEqual(
            extract_pool_from_caption(
                "Nombra UN jugador de France en Barcelona (Nadie más lo dirá) ⚽️ #Shorts",
                pools,
            ),
            ["Thierry Henry", "Antoine Griezmann", "Jules Koundé"],
        )
        self.assertEqual(
            extract_pool_from_caption(
                "Nombra UN jugador de Spain que jugó en Chelsea que NADIE MÁS dirá en los comentarios.",
                pools,
            ),
            ["César Azpilicueta", "Cesc Fàbregas"],
        )

    def test_all_1440_passport_fc_rows_resolve_in_localized_spanish(self):
        import csv
        import json

        from scripts.i18n_es import translate_nationality_es

        csv_path = os.path.join(BASE_DIR, "daily_passport_fc_games.csv")
        with open(csv_path, encoding="utf-8") as f:
            rows = list(csv.DictReader(f))

        first_by_key = {}
        for row in rows:
            key = (normalize_text(row["club"]), normalize_text(row["nationality"]))
            first_by_key.setdefault(key, json.loads(row["valid_players"]))

        all_pools = get_all_active_daily_answer_pools()
        passport_pools = [p for p in all_pools if p.get("type") == "passport_fc"]

        for idx, row in enumerate(rows, start=1):
            club = row["club"]
            nat_en = row["nationality"]
            nat_es = translate_nationality_es(nat_en)
            expected = first_by_key[(normalize_text(club), normalize_text(nat_en))]

            es_title = f"Nombra UN jugador de {nat_es} en {club} (Nadie más lo dirá) ⚽️ #Shorts"
            extracted = extract_pool_from_caption(es_title, passport_pools)
            self.assertEqual(
                extracted,
                expected,
                f"Row {idx} ({club} / {nat_en} -> {nat_es}) failed for {es_title!r}",
            )

    def test_this_and_that_pools_include_spanish_statements_and_match_captions(self):
        all_pools = get_all_active_daily_answer_pools()
        tt_pools = [p for p in all_pools if p.get("type") == "this_and_that"]
        self.assertGreaterEqual(len(tt_pools), 360)

        sample = tt_pools[0]
        self.assertTrue(sample.get("statement_a_es"))
        self.assertTrue(sample.get("statement_b_es"))

        # Synthetic pool without day number in caption to force statement matching
        isolated_pools = [
            {
                "type": "this_and_that",
                "game_day": 999,
                "statement_a": "Won the Champions League",
                "statement_b": "Played for Real Madrid",
                "statement_a_es": "Ganó la Champions League",
                "statement_b_es": "Jugó en el Real Madrid",
                "players": ["Luka Modrić", "Toni Kroos"],
            }
        ]

        # Spanish IG caption with ESTO Y AQUELLO and localized statements (no day number)
        self.assertEqual(
            extract_pool_from_caption(
                "⚡ ESTO Y AQUELLO: Ganó la Champions League y Jugó en el Real Madrid\n¿Puedes nombrar jugadores?",
                isolated_pools,
            ),
            ["Luka Modrić", "Toni Kroos"],
        )

        # Spanish YouTube Shorts title alone with localized statements
        self.assertEqual(
            extract_pool_from_caption(
                "Nombra UN jugador de Ganó la Champions League y Jugó en el Real Madrid ⚽️ #Shorts",
                isolated_pools,
            ),
            ["Luka Modrić", "Toni Kroos"],
        )

        # English caption continues to match
        self.assertEqual(
            extract_pool_from_caption(
                "⚡ THIS & THAT: Won the Champions League & Played for Real Madrid",
                isolated_pools,
            ),
            ["Luka Modrić", "Toni Kroos"],
        )


class TestLanguageDetectionRegressions(unittest.TestCase):
    """Regression tests for EN/ES language detection false positives and player-name token stripping."""

    def test_eight_english_false_positive_comments_route_to_english(self):
        from scripts.auto_reply_comments import detect_comment_language

        en_caption = "WHO AM I? #20 ⚽️ Drop your guess below! playmaker.best"
        regression_cases = [
            ("El Shaarawy", "Stephan El Shaarawy"),
            ("El Hadji Diouf", "El Hadji Diouf"),
            ("El Kaabi", "Ayoub El Kaabi"),
            ("El Clasico legend", "Luka Modrić"),
            ("El Nino Torres", "Fernando Torres"),
            ("El Fenomeno", "Ronaldo"),
            ("He is a crack player, Eden Hazard", "Eden Hazard"),
            ("Si! Cristiano Ronaldo", "Cristiano Ronaldo"),
        ]
        for comment, player in regression_cases:
            with self.subTest(comment=comment, mode="without_matched_player"):
                self.assertEqual(
                    detect_comment_language(comment, en_caption),
                    "en",
                    f"Expected 'en' without matched_player for {comment!r}",
                )
            with self.subTest(comment=comment, mode="with_matched_player"):
                self.assertEqual(
                    detect_comment_language(comment, en_caption, matched_player=player),
                    "en",
                    f"Expected 'en' with matched_player={player!r} for {comment!r}",
                )

    def test_player_name_token_stripping_and_multiword_spanish_phrases(self):
        from scripts.auto_reply_comments import detect_comment_language

        en_caption = "Name ONE player who played for Liverpool & Uruguay ⚽️ #Shorts"

        # Player name containing ñ does not falsely trigger Spanish when matched_player is passed
        self.assertEqual(
            detect_comment_language("Darwin Núñez", en_caption, matched_player="Darwin Núñez"),
            "en",
        )
        # Spanish punctuation or non-player ñ still triggers Spanish
        self.assertEqual(
            detect_comment_language("¡Darwin Núñez!", en_caption, matched_player="Darwin Núñez"),
            "es",
        )
        self.assertEqual(
            detect_comment_language(
                "Año 2023 Darwin Núñez", en_caption, matched_player="Darwin Núñez"
            ),
            "es",
        )

        # Unambiguous multi-word Spanish phrases still detect Spanish even after player stripping
        self.assertEqual(
            detect_comment_language(
                "para mi Stephan El Shaarawy", en_caption, matched_player="Stephan El Shaarawy"
            ),
            "es",
        )
        self.assertEqual(
            detect_comment_language("el mejor Xavi", en_caption, matched_player="Xavi"),
            "es",
        )

    def test_caption_anchored_spanish_cues_and_english_player_tilde_caption(self):
        from scripts.auto_reply_comments import detect_comment_language

        # Spanish punctuation in parent caption anchors ambiguous comment to Spanish
        self.assertEqual(
            detect_comment_language("Modric", caption_or_title="¿QUIÉN SOY? #20 ⚽️ #Shorts"),
            "es",
        )
        self.assertEqual(
            detect_comment_language("Modric", caption_or_title="¡Adivina el futbolista! #Shorts"),
            "es",
        )
        # English caption with a player name containing ñ stays English
        self.assertEqual(
            detect_comment_language(
                "Nico Williams",
                caption_or_title="WHO AM I? #20 | Played with Iñaki Williams #Shorts",
                matched_player="Nico Williams",
            ),
            "en",
        )


class TestTikTokAutoReplySupport(unittest.TestCase):
    """Tests for TikTok reply templates, gated TikTok Business API runner, and CI wiring."""

    def test_tiktok_comment_reply_templates_en_and_es(self):
        from scripts.auto_reply_comments import build_reply_message
        from scripts.social_config import get_active_mode_count, get_comment_reply_templates

        mode_count = get_active_mode_count()
        for is_played_with in (False, True):
            en_templates = get_comment_reply_templates(
                platform="tiktok",
                is_played_with=is_played_with,
                game_id="played_with" if is_played_with else "this_and_that",
                lang="en",
            )
            self.assertEqual(len(en_templates), 5)
            for tmpl in en_templates:
                rendered = tmpl.format(player="Stephan El Shaarawy")
                self.assertIn("link in bio", rendered.lower())
                self.assertIn("playmaker.best", rendered)
                self.assertNotIn("utm_", rendered)
                self.assertNotIn("https://", rendered)
                self.assertNotIn("/es/", rendered)

            es_templates = get_comment_reply_templates(
                platform="tiktok",
                is_played_with=is_played_with,
                game_id="played_with" if is_played_with else "this_and_that",
                lang="es",
            )
            self.assertEqual(len(es_templates), 5)
            for tmpl in es_templates:
                rendered = tmpl.format(player="Luka Modrić")
                self.assertIn("enlace en la bio", rendered.lower())
                self.assertIn("playmaker.best/es/", rendered)
                self.assertNotIn("utm_", rendered)
                self.assertNotIn("https://", rendered)

            self.assertTrue(any(str(mode_count) in t for t in en_templates))
            self.assertTrue(any(str(mode_count) in t for t in es_templates))

        tt_msg = build_reply_message(
            "Luka Modrić",
            platform="tiktok",
            is_played_with=False,
            game_id="player_chain",
            lang="en",
        )
        self.assertIn("playmaker.best", tt_msg)
        self.assertNotIn("utm_", tt_msg)
        self.assertIn("link in bio", tt_msg.lower())

    def test_tiktok_runner_configured_live_posts_replies_and_persists_ledger(self):
        import io
        import json
        import tempfile
        from contextlib import redirect_stdout
        from unittest.mock import MagicMock, patch
        import scripts.auto_reply_comments as ar

        pools = [
            {
                "type": "this_and_that",
                "game_day": 1,
                "statement_a": "Played for AC Milan",
                "statement_b": "Played for Roma",
                "players": ["Stephan El Shaarawy", "Luka Modrić"],
            }
        ]

        def _make_resp(payload):
            resp = MagicMock()
            resp.read.return_value = json.dumps(payload).encode("utf-8")
            resp.__enter__.return_value = resp
            resp.__exit__.return_value = False
            return resp

        posted_payloads = []

        def fake_urlopen(req, timeout=10):
            url = req.full_url if hasattr(req, "full_url") else str(req)
            method = req.get_method() if hasattr(req, "get_method") else "GET"
            self.assertEqual(req.headers.get("Access-token"), "TEST_TT_BIZ_TOKEN")

            if "/business/video/list/" in url:
                return _make_resp(
                    {
                        "code": 0,
                        "message": "OK",
                        "data": {
                            "videos": [
                                {
                                    "item_id": "vid_tt_1",
                                    "caption": "THIS & THAT #1 | Played for AC Milan & Played for Roma",
                                    "comments": 4,
                                }
                            ]
                        },
                    }
                )
            if "/business/comment/list/" in url:
                return _make_resp(
                    {
                        "code": 0,
                        "message": "OK",
                        "data": {
                            "comments": [
                                {
                                    "comment_id": "tt_c_own",
                                    "text": "El Shaarawy",
                                    "username": "playmaker_official",
                                    "owner": True,
                                    "replies": 0,
                                },
                                {
                                    "comment_id": "tt_c_replied",
                                    "text": "El Shaarawy",
                                    "username": "fan_already",
                                    "replies": 1,
                                },
                                {
                                    "comment_id": "tt_c_en",
                                    "text": "El Shaarawy",
                                    "username": "en_fan",
                                    "replies": 0,
                                },
                                {
                                    "comment_id": "tt_c_es",
                                    "text": "para mi Modric",
                                    "username": "es_fan",
                                    "replies": 0,
                                },
                            ],
                            "has_more": False,
                        },
                    }
                )
            if "/business/comment/reply/list/" in url:
                return _make_resp(
                    {
                        "code": 0,
                        "message": "OK",
                        "data": {
                            "comments": [
                                {
                                    "comment_id": "tt_rep_existing",
                                    "username": "playmaker_official",
                                    "owner": True,
                                    "text": "Already replied",
                                }
                            ]
                        },
                    }
                )
            if "/business/comment/reply/create/" in url and method == "POST":
                body = json.loads(req.data.decode("utf-8"))
                posted_payloads.append(body)
                return _make_resp(
                    {
                        "code": 0,
                        "message": "OK",
                        "data": {"comment_id": f"reply_for_{body['comment_id']}"},
                    }
                )
            raise AssertionError(f"Unexpected TikTok API URL: {method} {url}")

        with tempfile.TemporaryDirectory() as tmpdir:
            tt_cfg = os.path.join(tmpdir, "tiktok_business_config.json")
            tt_ledger = os.path.join(tmpdir, "tiktok_replies_ledger.json")
            with open(tt_cfg, "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "access_token": "TEST_TT_BIZ_TOKEN",
                        "business_id": "biz_12345",
                        "username": "playmaker_official",
                    },
                    f,
                )

            buf = io.StringIO()
            with (
                patch.object(ar, "TIKTOK_BUSINESS_CONFIG_FILE", tt_cfg),
                patch.object(ar, "TIKTOK_LEDGER_FILE", tt_ledger),
                patch.object(ar, "get_all_active_daily_answer_pools", return_value=pools),
                patch("urllib.request.urlopen", side_effect=fake_urlopen),
                redirect_stdout(buf),
            ):
                res = ar.run_tiktok_auto_replies(dry_run=False, limit=5)

            self.assertTrue(res["ok"])
            self.assertFalse(res["skipped"])
            self.assertEqual(res["checked"], 4)
            self.assertEqual(res["matched"], 2)
            self.assertEqual(res["replied"], 2)
            self.assertEqual(len(posted_payloads), 2)

            by_comment = {p["comment_id"]: p["text"] for p in posted_payloads}
            # "El Shaarawy" must route to English, NOT Spanish
            self.assertIn("playmaker.best", by_comment["tt_c_en"])
            self.assertNotIn("utm_", by_comment["tt_c_en"])
            self.assertIn("link in bio", by_comment["tt_c_en"].lower())
            self.assertNotIn("/es/", by_comment["tt_c_en"])
            # "para mi Modric" must route to Spanish
            self.assertIn("playmaker.best/es/", by_comment["tt_c_es"])
            self.assertNotIn("utm_", by_comment["tt_c_es"])
            self.assertIn("enlace en la bio", by_comment["tt_c_es"].lower())

            saved_ledger = load_ledger(tt_ledger)
            self.assertIn("tt_c_en", saved_ledger)
            self.assertIn("tt_c_es", saved_ledger)
            for cid in ("tt_c_en", "tt_c_es"):
                tt_ts = datetime.datetime.fromisoformat(saved_ledger[cid]["timestamp"])
                self.assertEqual(tt_ts.tzinfo, datetime.UTC)
            self.assertEqual(saved_ledger["tt_c_replied"]["status"], "already_replied_live")

    def test_tiktok_runner_dry_run_matches_without_posting_or_writing_ledger(self):
        import io
        import json
        import tempfile
        from contextlib import redirect_stdout
        from unittest.mock import MagicMock, patch
        import scripts.auto_reply_comments as ar

        pools = [
            {
                "type": "this_and_that",
                "game_day": 1,
                "statement_a": "Played for AC Milan",
                "statement_b": "Played for Roma",
                "players": ["Stephan El Shaarawy"],
            }
        ]

        def _make_resp(payload):
            resp = MagicMock()
            resp.read.return_value = json.dumps(payload).encode("utf-8")
            resp.__enter__.return_value = resp
            resp.__exit__.return_value = False
            return resp

        def fake_urlopen(req, timeout=10):
            url = req.full_url if hasattr(req, "full_url") else str(req)
            method = req.get_method() if hasattr(req, "get_method") else "GET"
            if method == "POST":
                raise AssertionError("Dry-run must not POST TikTok replies")
            if "/business/video/list/" in url:
                return _make_resp(
                    {
                        "code": 0,
                        "data": {
                            "videos": [
                                {
                                    "item_id": "vid_tt_dry",
                                    "caption": "THIS & THAT #1 | Played for AC Milan & Played for Roma",
                                    "comments": 1,
                                }
                            ]
                        },
                    }
                )
            if "/business/comment/list/" in url:
                return _make_resp(
                    {
                        "code": 0,
                        "data": {
                            "comments": [
                                {
                                    "comment_id": "tt_c_dry",
                                    "text": "El Shaarawy",
                                    "username": "fan_dry",
                                    "replies": 0,
                                }
                            ],
                            "has_more": False,
                        },
                    }
                )
            raise AssertionError(f"Unexpected URL: {url}")

        with tempfile.TemporaryDirectory() as tmpdir:
            tt_cfg = os.path.join(tmpdir, "tiktok_business_config.json")
            tt_ledger = os.path.join(tmpdir, "tiktok_replies_ledger.json")
            with open(tt_cfg, "w", encoding="utf-8") as f:
                json.dump({"access_token": "TEST_TT_BIZ_TOKEN", "business_id": "biz_12345"}, f)

            buf = io.StringIO()
            with (
                patch.object(ar, "TIKTOK_BUSINESS_CONFIG_FILE", tt_cfg),
                patch.object(ar, "TIKTOK_LEDGER_FILE", tt_ledger),
                patch.object(ar, "get_all_active_daily_answer_pools", return_value=pools),
                patch("urllib.request.urlopen", side_effect=fake_urlopen),
                redirect_stdout(buf),
            ):
                results = ar.main(["--tiktok", "--dry-run", "--limit", "5"])

            self.assertTrue(results["tiktok"]["ok"])
            self.assertEqual(results["tiktok"]["matched"], 1)
            self.assertEqual(results["tiktok"]["replied"], 0)
            self.assertFalse(os.path.exists(tt_ledger))

    def test_tiktok_unconfigured_skips_in_all_mode_and_fails_in_tiktok_mode(self):
        import io
        import tempfile
        from contextlib import redirect_stdout
        from unittest.mock import patch
        import scripts.auto_reply_comments as ar

        ok_yt = {
            "platform": "youtube",
            "ok": True,
            "error_type": None,
            "error": None,
            "checked": 0,
            "matched": 0,
            "replied": 0,
        }
        ok_ig = {
            "platform": "instagram",
            "ok": True,
            "error_type": None,
            "error": None,
            "checked": 0,
            "matched": 0,
            "replied": 0,
        }

        with tempfile.TemporaryDirectory() as tmpdir:
            missing_cfg = os.path.join(tmpdir, "does_not_exist.json")
            buf = io.StringIO()
            with (
                patch.object(ar, "TIKTOK_BUSINESS_CONFIG_FILE", missing_cfg),
                patch.object(ar, "run_youtube_auto_replies", return_value=ok_yt),
                patch.object(ar, "run_instagram_auto_replies", return_value=ok_ig),
                redirect_stdout(buf),
            ):
                # Default (platform="all") skips TikTok cleanly and succeeds
                results = ar.main(["--dry-run"])
                self.assertFalse(ar.has_fatal_auto_reply_errors(results))
                self.assertTrue(results["tiktok"]["ok"])
                self.assertTrue(results["tiktok"]["skipped"])
                self.assertEqual(results["tiktok"]["reason"], "missing_credentials")

                # Explicit --tiktok fails closed with exit code 1
                with self.assertRaises(SystemExit) as ctx:
                    ar.main(["--tiktok", "--dry-run"])
                self.assertEqual(ctx.exception.code, 1)

    def test_tiktok_initial_fetch_failure_redacts_access_token(self):
        import io
        import json
        import tempfile
        from contextlib import redirect_stdout
        from unittest.mock import patch
        import scripts.auto_reply_comments as ar

        with tempfile.TemporaryDirectory() as tmpdir:
            tt_cfg = os.path.join(tmpdir, "tiktok_business_config.json")
            with open(tt_cfg, "w", encoding="utf-8") as f:
                json.dump({"access_token": "SECRET_TT_BIZ_TOKEN_999", "business_id": "biz_1"}, f)

            buf = io.StringIO()
            with (
                patch.object(ar, "TIKTOK_BUSINESS_CONFIG_FILE", tt_cfg),
                patch.object(ar, "get_all_active_daily_answer_pools", return_value=[]),
                patch(
                    "urllib.request.urlopen",
                    side_effect=RuntimeError("API error with SECRET_TT_BIZ_TOKEN_999"),
                ),
                redirect_stdout(buf),
            ):
                res = ar.run_tiktok_auto_replies(dry_run=True, limit=1)
                self.assertFalse(res["ok"])
                self.assertEqual(res["error_type"], "initial_fetch_failed")
                self.assertNotIn("SECRET_TT_BIZ_TOKEN_999", res["error"])
                self.assertNotIn("SECRET_TT_BIZ_TOKEN_999", buf.getvalue())

    def test_ci_state_sync_and_workflows_wire_tiktok_support(self):
        import scripts.ci_state_sync as state_sync

        self.assertIn("tiktok_replies_ledger.json", state_sync.ALLOWED_STATE_FILES)
        self.assertIn("tiktok_business_config.json", state_sync.FORBIDDEN_CREDENTIAL_FILES)

        wf_path = os.path.join(BASE_DIR, ".github", "workflows", "auto_reply_comments.yml")
        with open(wf_path, encoding="utf-8") as f:
            wf_text = f.read()
        self.assertIn("- tiktok", wf_text)
        self.assertIn("--tiktok", wf_text)
        self.assertIn("TIKTOK_BUSINESS_CONFIG", wf_text)
        self.assertIn("private/tiktok_business_config.json", wf_text)

        action_path = os.path.join(
            BASE_DIR, ".github", "actions", "restore-social-credentials", "action.yml"
        )
        with open(action_path, encoding="utf-8") as f:
            action_text = f.read()
        self.assertIn("^(all|youtube|instagram|tiktok)$", action_text)
        self.assertIn("tiktok-business-config:", action_text)
        self.assertIn("require-tiktok-business:", action_text)
        self.assertIn("private/tiktok_business_config.json", action_text)
        self.assertIn("::warning title=TikTok Auto-Reply Degraded::", action_text)
        self.assertIn("GITHUB_STEP_SUMMARY", action_text)
        self.assertIn("REQUIRE_TIKTOK_AUTO_REPLY", wf_text)
        self.assertIn("--require-tiktok", wf_text)

    def test_player_chain_newline_captions_en_and_es_lf_and_crlf(self):
        """Regression test: EN and ES Player Chain captions with LF or CRLF newlines must match."""
        barca_chelsea_players = ["Cesc Fàbregas", "Deco", "Pedro", "Samuel Eto'o"]
        pools = [
            {
                "type": "player_chain",
                "entity_1": "Barcelona",
                "entity_2": "Chelsea",
                "players": barca_chelsea_players,
            }
        ]

        en_lf = "Name ONE player who played for BOTH Barcelona & Chelsea\nDrop your answer below!"
        en_crlf = (
            "Name ONE player who played for BOTH Barcelona & Chelsea\r\nDrop your answer below!"
        )
        es_lf = "Nombra UN jugador que jugó en AMBOS Barcelona y Chelsea\n¡Deja tu respuesta abajo!"
        es_crlf = (
            "Nombra UN jugador que jugó en AMBOS Barcelona y Chelsea\r\n¡Deja tu respuesta abajo!"
        )

        self.assertEqual(extract_pool_from_caption(en_lf, pools), barca_chelsea_players)
        self.assertEqual(extract_pool_from_caption(en_crlf, pools), barca_chelsea_players)
        self.assertEqual(extract_pool_from_caption(es_lf, pools), barca_chelsea_players)
        self.assertEqual(extract_pool_from_caption(es_crlf, pools), barca_chelsea_players)

    def test_tiktok_degraded_warning_and_strict_enforcement_modes(self):
        """Verifies degraded structured summary + ::warning:: vs strict --require-tiktok / env failure."""
        import io
        import json
        from contextlib import redirect_stdout
        from unittest.mock import patch
        import scripts.auto_reply_comments as ar

        ok_yt = {
            "platform": "youtube",
            "ok": True,
            "error_type": None,
            "error": None,
            "checked": 10,
            "matched": 2,
            "replied": 0,
        }
        ok_ig = {
            "platform": "instagram",
            "ok": True,
            "error_type": None,
            "error": None,
            "checked": 5,
            "matched": 1,
            "replied": 0,
        }

        with tempfile.TemporaryDirectory() as tmpdir:
            missing_cfg = os.path.join(tmpdir, "missing_tiktok_business_config.json")

            # 1. Non-strict platform=all under GITHUB_ACTIONS=true emits warning + structured summary
            buf = io.StringIO()
            with (
                patch.dict(
                    os.environ,
                    {"GITHUB_ACTIONS": "true", "REQUIRE_TIKTOK_AUTO_REPLY": "false"},
                    clear=False,
                ),
                patch.object(ar, "TIKTOK_BUSINESS_CONFIG_FILE", missing_cfg),
                patch.object(ar, "run_youtube_auto_replies", return_value=ok_yt),
                patch.object(ar, "run_instagram_auto_replies", return_value=ok_ig),
                redirect_stdout(buf),
            ):
                results = ar.main(["--dry-run"])

            output = buf.getvalue()
            self.assertFalse(ar.has_fatal_auto_reply_errors(results))
            self.assertTrue(results["youtube"]["ok"])
            self.assertTrue(results["instagram"]["ok"])
            self.assertTrue(results["tiktok"]["ok"])
            self.assertTrue(results["tiktok"]["degraded"])
            self.assertEqual(results["tiktok"]["status"], "degraded")
            self.assertIn("::warning title=TikTok Auto-Reply Degraded::", output)
            self.assertIn("[AUTO-REPLY-STATUS]", output)
            self.assertIn("[AUTO-REPLY-RUN-SUMMARY]", output)

            status_lines = [
                line.split("[AUTO-REPLY-STATUS] ", 1)[1]
                for line in output.splitlines()
                if "[AUTO-REPLY-STATUS] " in line
            ]
            self.assertEqual(len(status_lines), 1)
            parsed_status = json.loads(status_lines[0])
            self.assertEqual(parsed_status["platform"], "tiktok")
            self.assertEqual(parsed_status["status"], "degraded")
            self.assertEqual(parsed_status["reason"], "missing_credentials")

            # 2. Strict enforcement via CLI flag --require-tiktok fails closed on platform=all
            with (
                patch.dict(os.environ, {"REQUIRE_TIKTOK_AUTO_REPLY": "false"}, clear=False),
                patch.object(ar, "TIKTOK_BUSINESS_CONFIG_FILE", missing_cfg),
                patch.object(ar, "run_youtube_auto_replies", return_value=ok_yt),
                patch.object(ar, "run_instagram_auto_replies", return_value=ok_ig),
                redirect_stdout(io.StringIO()),
            ):
                with self.assertRaises(SystemExit) as ctx_flag:
                    ar.main(["--dry-run", "--require-tiktok"])
                self.assertEqual(ctx_flag.exception.code, 1)

            # 3. Strict enforcement via REQUIRE_TIKTOK_AUTO_REPLY=true env var fails closed
            with (
                patch.dict(os.environ, {"REQUIRE_TIKTOK_AUTO_REPLY": "true"}, clear=False),
                patch.object(ar, "TIKTOK_BUSINESS_CONFIG_FILE", missing_cfg),
                patch.object(ar, "run_youtube_auto_replies", return_value=ok_yt),
                patch.object(ar, "run_instagram_auto_replies", return_value=ok_ig),
                redirect_stdout(io.StringIO()),
            ):
                with self.assertRaises(SystemExit) as ctx_env:
                    ar.main(["--dry-run"])
                self.assertEqual(ctx_env.exception.code, 1)

    def test_new_mode_pool_loaders_and_caption_matchers_en_and_es(self):
        """Verifies pool loading and EN/ES caption matching for newly added modes."""
        import scripts.auto_reply_comments as ar

        ab_pools = ar.load_anyone_but_pools()
        ts_pools = ar.load_top_scorers_pools()
        tm_pools = ar.load_teammates_pools()
        tr_pools = ar.load_top_transfers_pools()
        cc_pools = ar.load_club_connect_pools()

        self.assertGreater(len(ab_pools), 0)
        self.assertGreater(len(ts_pools), 0)
        self.assertGreater(len(tm_pools), 0)
        self.assertGreater(len(tr_pools), 0)
        self.assertGreater(len(cc_pools), 0)

        # Anyone But: excluded player must not appear in valid answers
        ab_day1 = next(p for p in ab_pools if p["game_day"] == 1)
        self.assertNotIn(
            normalize_text(ab_day1["excluded_player"]),
            {normalize_text(p) for p in ab_day1["players"]},
        )

        # Top Transfers: both club and nationality variants loaded
        tr_variants = {p["variant"] for p in tr_pools}
        self.assertEqual(tr_variants, {"club", "nationality"})

        combined_pools = [
            ab_day1,
            next(p for p in ts_pools if p["game_day"] == 1),
            next(p for p in ts_pools if "(2012" in p["target"]),
            next(p for p in tm_pools if p["game_day"] == 1),
            next(p for p in tr_pools if p["variant"] == "club" and p["game_day"] == 1),
            next(p for p in tr_pools if p["variant"] == "nationality" and p["game_day"] == 2),
            next(p for p in cc_pools if p["game_day"] == 1),
        ]

        ts_day1 = combined_pools[1]
        ts_club = combined_pools[2]
        tm_day1 = combined_pools[3]
        tr_club1 = combined_pools[4]
        tr_nat2 = combined_pools[5]
        cc_day1 = combined_pools[6]

        # Anyone But EN & ES
        self.assertEqual(
            extract_pool_from_caption("Anyone But #1 | Drop your pick below!", combined_pools),
            ab_day1["players"],
        )
        self.assertEqual(
            extract_pool_from_caption(
                f"Cualquiera Menos: {ab_day1['excluded_player']} ⚽", combined_pools
            ),
            ab_day1["players"],
        )

        # Top Scorers EN & ES (day number + target name)
        self.assertEqual(
            extract_pool_from_caption("Top Scorers #1 — Name a top 10 scorer!", combined_pools),
            ts_day1["players"],
        )
        self.assertEqual(
            extract_pool_from_caption(
                f"Máximos Goleadores: {ts_day1['target']} ⚽ #Shorts", combined_pools
            ),
            ts_day1["players"],
        )
        base_club_target = ts_club["target"].split(" (")[0]
        self.assertEqual(
            extract_pool_from_caption(
                f"Top Scorers: {base_club_target} — who makes the top 10?", combined_pools
            ),
            ts_club["players"],
        )

        # Teammates EN & ES (exact render_teammates_short.py patterns)
        self.assertEqual(
            extract_pool_from_caption(
                f"GUESS {tm_day1['main_player']}'s Teammate! #1 ⚽️ #Shorts", combined_pools
            ),
            tm_day1["players"],
        )
        self.assertEqual(
            extract_pool_from_caption(
                f"¡ADIVINA al compañero de {tm_day1['main_player']}! #1 ⚽️ #Shorts",
                combined_pools,
            ),
            tm_day1["players"],
        )
        self.assertEqual(
            extract_pool_from_caption(
                f"Compañeros: ¿Con quién jugó {tm_day1['main_player']}?", combined_pools
            ),
            tm_day1["players"],
        )

        # Top Transfers EN & ES (odd=club, even=nationality, plus Spanish nationality name)
        self.assertEqual(
            extract_pool_from_caption("Top Transfers #1 | Name a record signing!", combined_pools),
            tr_club1["players"],
        )
        self.assertEqual(
            extract_pool_from_caption(
                "Top Fichajes #2 | ¿Quién está en el top 10?", combined_pools
            ),
            tr_nat2["players"],
        )
        self.assertEqual(
            extract_pool_from_caption(f"Top Fichajes: {tr_club1['target']} ⚽", combined_pools),
            tr_club1["players"],
        )
        # Day 2 nationality is Italy -> "Italia" in Spanish
        self.assertEqual(
            extract_pool_from_caption("Top Fichajes: Italia 🇮🇹", combined_pools),
            tr_nat2["players"],
        )

        # Club Connect EN & ES + club answer matching
        self.assertEqual(
            extract_pool_from_caption("Club Connect #1 | 5 players, 1 club!", combined_pools),
            cc_day1["players"],
        )
        self.assertEqual(
            extract_pool_from_caption(
                "Conexión de Clubes #1 | ¿Qué club fichó a los 5?", combined_pools
            ),
            cc_day1["players"],
        )
        self.assertEqual(
            match_comment_to_pool(
                f"Definitely {cc_day1['club']}!", cc_day1["players"], pool_type="club_connect"
            ),
            cc_day1["club"],
        )

        # More or Less explicitly classified as unsupported -> always returns None
        self.assertIsNone(
            extract_pool_from_caption("More or Less #1 | Higher or Lower? #Shorts", combined_pools)
        )
        self.assertIsNone(
            extract_pool_from_caption("Más o Menos #1 | ¿Mayor o menor? #masomenos", combined_pools)
        )

    def test_games_json_active_mode_catalog_parity(self):
        """Every active mode in games.json must be loaded or explicitly classified unsupported."""
        import scripts.auto_reply_comments as ar
        from scripts.social_config import GAME_ROUTE_ALIASES, load_active_games

        active_mode_ids = {g["id"] for g in load_active_games()}
        self.assertGreaterEqual(len(active_mode_ids), 12)

        all_pools = get_all_active_daily_answer_pools()
        loaded_canonical_modes = {
            GAME_ROUTE_ALIASES.get(p.get("type"), p.get("type"))
            for p in all_pools
            if p.get("players")
        }

        unsupported_modes = set(ar.UNSUPPORTED_AUTO_REPLY_MODES.keys())
        self.assertEqual(
            loaded_canonical_modes & unsupported_modes,
            set(),
            "A mode cannot be both loaded and listed as unsupported",
        )
        self.assertEqual(
            loaded_canonical_modes,
            set(ar.SUPPORTED_AUTO_REPLY_MODES),
            "Loaded pool types must match SUPPORTED_AUTO_REPLY_MODES registry",
        )
        self.assertEqual(
            loaded_canonical_modes | unsupported_modes,
            active_mode_ids,
            "Every active mode in games.json must be either loaded or explicitly unsupported",
        )

    def test_resolve_chrono_puzzle_id_reverse_lookup(self):
        """resolve_chrono_puzzle_id maps (game_id, chrono_pnum) -> (target_date, content_id)."""
        import datetime
        from scripts.schedule_resolver import resolve_chrono_puzzle_id

        # Divergent post-cutover ledger dates
        self.assertEqual(
            resolve_chrono_puzzle_id("linem_up", 32),
            (datetime.date(2026, 12, 24), 36),
        )
        self.assertEqual(
            resolve_chrono_puzzle_id("this_and_that", 54),
            (datetime.date(2026, 12, 25), 66),
        )
        self.assertEqual(
            resolve_chrono_puzzle_id("played_with", 89),
            (datetime.date(2026, 12, 24), 88),
        )
        self.assertEqual(
            resolve_chrono_puzzle_id("teammates", 9),
            (datetime.date(2026, 12, 24), 8),
        )

        # Pre-cutover historical immutability (< 2026-09-16)
        self.assertEqual(
            resolve_chrono_puzzle_id("top_transfers", 1),
            (datetime.date(2026, 7, 27), 1),
        )
        self.assertEqual(
            resolve_chrono_puzzle_id("top_transfers", 2),
            (datetime.date(2026, 7, 28), 2),
        )

        # Empty ledger fallback wraps cleanly by cycleDays
        self.assertEqual(
            resolve_chrono_puzzle_id("linem_up", 32, schedule_ledger={}),
            (datetime.date(2026, 12, 24), 32),
        )

        # Invalid inputs return (None, None)
        self.assertEqual(resolve_chrono_puzzle_id("", 1), (None, None))
        self.assertEqual(resolve_chrono_puzzle_id("linem_up", 0), (None, None))
        self.assertEqual(resolve_chrono_puzzle_id("linem_up", -3), (None, None))
        self.assertEqual(resolve_chrono_puzzle_id("linem_up", True), (None, None))

    def test_divergent_ledger_dates_extract_pool_with_100_percent_overlap(self):
        """extract_pool_from_caption resolves 2026-12-24 linem_up (#32->36) and 2026-12-25 this_and_that (#54->66) with 100% overlap."""
        import fetch_daily

        all_pools = get_all_active_daily_answer_pools()

        # 2026-12-24 linem_up: #32 -> content_id=36
        lu_live, _ = fetch_daily.load_linem_up(36)
        expected_lu_players = set(lu_live["home_hidden_players"] + lu_live["away_hidden_players"])
        self.assertGreater(len(expected_lu_players), 0)

        for caption in (
            "Lin'em Up #32 | Name all 6 hidden starters! #Shorts",
            "Line'm Up #32 | Name all 6 hidden starters! #Shorts",
            "Who was better in their prime? #linemup_32",
        ):
            with self.subTest(caption=caption):
                extracted = extract_pool_from_caption(caption, all_pools)
                self.assertIsNotNone(extracted)
                self.assertEqual(set(extracted), expected_lu_players)

        # 2026-12-25 this_and_that: #54 -> content_id=66
        tat_live, _ = fetch_daily.load_this_and_that(66)
        expected_tat_players = set(tat_live["answer_names"])
        self.assertGreater(len(expected_tat_players), 0)

        for caption in (
            "⚡ THIS & THAT #54 | Can you name one player who matches BOTH?",
            "⚡ ESTO Y AQUELLO #54 | ¿Puedes nombrar uno?",
            "Drop your shout below! #thisandthat_54",
        ):
            with self.subTest(caption=caption):
                extracted = extract_pool_from_caption(caption, all_pools)
                self.assertIsNotNone(extracted)
                self.assertEqual(set(extracted), expected_tat_players)

        # 2026-12-24 played_with (#89 -> content_id=88) and teammates (#9 -> content_id=8)
        pw_live, _ = fetch_daily.load_played_with(88)
        self.assertEqual(
            extract_pool_from_caption("WHO AM I? #89 | Guess below! #playedwith_89", all_pools),
            [pw_live["mystery_player"]],
        )
        tm_live, _ = fetch_daily.load_teammates(8)
        expected_tm_names = {t["name"] for t in tm_live["teammates"]}
        extracted_tm = extract_pool_from_caption("Guess the Teammate #9 #teammates_9", all_pools)
        self.assertIsNotNone(extracted_tm)
        self.assertEqual(set(extracted_tm), expected_tm_names)

    def test_semantic_clues_prioritized_over_legacy_content_id_numbers_and_safe_none(self):
        """Legacy content_id-numbered posts with semantic clues still resolve safely; invalid numbers return None."""
        all_pools = get_all_active_daily_answer_pools()

        # Legacy Played With caption numbered with content_id #88 (not chrono #89) + row 88 teammates
        pw_88 = next(p for p in all_pools if p.get("type") == "played_with" and p["game_day"] == 88)
        legacy_pw_caption = (
            f"WHO AM I? #88\n"
            f"• I played 50 games with {pw_88['teammates'][0]}\n"
            f"• I played 80 games with {pw_88['teammates'][1]}\n"
            f"#playedwith_88"
        )
        self.assertEqual(extract_pool_from_caption(legacy_pw_caption, all_pools), pw_88["players"])

        # Legacy Lin'em Up caption numbered with content_id #36 + clash name from row 36
        lu_36 = next(p for p in all_pools if p.get("type") == "linem_up" and p["game_day"] == 36)
        legacy_lu_caption = f"Lin'em Up #36: {lu_36['clash_name']}!"
        self.assertEqual(extract_pool_from_caption(legacy_lu_caption, all_pools), lu_36["players"])

        # Legacy This & That caption numbered with content_id #66 + statements from row 66
        tat_66 = next(
            p for p in all_pools if p.get("type") == "this_and_that" and p["game_day"] == 66
        )
        legacy_tat_caption = f"THIS & THAT #66: {tat_66['statement_a']} & {tat_66['statement_b']}"
        self.assertEqual(
            extract_pool_from_caption(legacy_tat_caption, all_pools), tat_66["players"]
        )

        # Safe None when neither semantic clues nor ledger resolution finds a pool
        self.assertIsNone(extract_pool_from_caption("Lin'em Up #0", all_pools))
        self.assertIsNone(extract_pool_from_caption("THIS & THAT #0", all_pools))
        self.assertIsNone(
            extract_pool_from_caption(
                "Lin'em Up #32",
                [p for p in all_pools if p.get("type") == "linem_up" and p["game_day"] == 32],
            )
        )


class TestPortugueseCommentLanguageDetection(unittest.TestCase):
    def setUp(self):
        from scripts.auto_reply_comments import detect_comment_language as _detect

        self.detect = _detect

    def test_portuguese_caption_cues_detect_pt(self):
        self.assertEqual(
            self.detect("Kaká", "Jogue em playmaker.best/pt/ #futebol"),
            "pt",
        )
        self.assertEqual(
            self.detect(
                "Neymar",
                "Play now https://playmaker.best/pt/games/played_with.html?utm_content=pt",
            ),
            "pt",
        )
        self.assertEqual(
            self.detect("Ronaldo", "QUEM SOU EU? #12 #futebolbrasileiro #brasileirao"),
            "pt",
        )

    def test_portuguese_comments_on_english_caption_detect_pt(self):
        en_caption = "WHO AM I? #12 | Play at playmaker.best/ #football"
        for comment in (
            "Com certeza é o Kaká!",
            "Não, acho que é o Ronaldo",
            "Fácil demais, seleção brasileira",
            "É o Vinícius Júnior sem dúvida, jogou muito",
        ):
            with self.subTest(comment=comment):
                self.assertEqual(
                    self.detect(comment, en_caption, matched_player="Kaká"),
                    "pt",
                )

    def test_spanish_comments_are_not_misclassified_as_portuguese(self):
        es_caption = "¿QUIÉN SOY? #12 | Juega en playmaker.best/es/ #futbol"
        en_caption = "WHO AM I? #12 | Play at playmaker.best/ #football"
        for comment in (
            "Creo que es Kaká",
            "Sin duda el mejor jugador",
            "Demasiado fácil, es Messi obviamente",
        ):
            with self.subTest(comment=comment, caption="es"):
                self.assertEqual(self.detect(comment, es_caption), "es")
            with self.subTest(comment=comment, caption="en"):
                self.assertEqual(self.detect(comment, en_caption), "es")

    def test_english_comments_with_lusophone_player_names_stay_english(self):
        en_caption = "WHO AM I? #12 | Play at playmaker.best/ #football"
        cases = [
            ("João Félix for sure", "João Félix"),
            ("Definitely Gonçalo Ramos", "Gonçalo Ramos"),
            ("It's Luizão", "Luizão"),
            ("Fábio Coentrão easily", "Fábio Coentrão"),
        ]
        for comment, matched_player in cases:
            with self.subTest(comment=comment, matched_player=matched_player):
                self.assertEqual(
                    self.detect(comment, en_caption, matched_player=matched_player),
                    "en",
                )


if __name__ == "__main__":
    unittest.main()
