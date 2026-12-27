/**
 * footy-i18n.js — Playmaker Internationalization (i18n) Engine
 *
 * Provides bilingual support (English & Spanish) for UI copy, game names,
 * toasts, end-game modals, share cards, and navigation.
 */

(function (global) {
  'use strict';

  const TRANSLATIONS = {
    en: {
      switch_to: 'Español',

      // Brand & Navigation
      skip_to_main: 'Skip to main content',
      nav_primary_aria: 'Primary navigation',
      all_games: 'All Games',
      home: 'Home',
      prev: 'Prev',
      next: 'Next',
      puzzle: 'PUZZLE',
      back_in_time: 'Play Past Puzzles',
      played: 'Played',
      wins: 'Wins',
      win_pct: 'Win %',
      streak: 'Streak',
      best_streak: 'Best Win Streak',
      win_streak: 'Win Streak',
      best_win_streak: 'Best Win Streak',
      played_streak: 'Played Streak',
      best_played_streak: 'Best Played Streak',
      best_short: 'Best',
      streak_freezes_label: 'Freezes',
      streak_freeze_used: 'Freeze applied',
      streak_freeze_earned: '+1 Freeze earned',
      streak_repaired_msg: 'Yesterday repaired',
      streak_risk_title: 'Your {count}-day Played Streak is at risk!',
      streak_risk_desc: 'Complete 1 game today before {resetTime}.',
      streak_risk_play_cta: 'Play {game}',
      streak_risk_play_fallback: 'Play Next Game',
      streak_risk_cta: 'Remind Me',
      streak_risk_dismiss_aria: 'Dismiss streak alert',
      streak_risk_freeze_note: '{count} freeze ready',
      streak_pill_freeze_ready: 'FREEZE READY',
      streak_pill_frozen_grace: 'PROTECTED',
      streak_pill_repairable: 'REPAIRABLE',
      streak_tag_freeze_ready: 'Freeze Ready',
      streak_tag_frozen_grace: 'Protected',
      streak_tag_repairable: 'Repairable',
      streak_comeback_freeze_title: 'Your {count}-day Played Streak is protected!',
      streak_comeback_freeze_desc:
        'Play 1 game today before {resetTime} to apply your Streak Freeze and keep it alive.',
      streak_comeback_frozen_desc:
        'Yesterday is covered by a Streak Freeze. Complete 1 game today before {resetTime} to extend your streak.',
      streak_comeback_play_cta: 'Play Today to Save',
      streak_comeback_repair_title: 'Your {count}-day Played Streak can be repaired!',
      streak_comeback_repair_desc:
        'Complete 1 yesterday archive puzzle before {resetTime} to restore your streak.',
      streak_comeback_repair_cta: "Repair Yesterday's Puzzle",
      streak_modal_repair_prompt: 'Restore your {count}-day streak',
      streak_modal_repair_cta: 'Repair Yesterday',
      rem_desc_local: 'Choose when to get reminded before the {resetTime} reset',
      backup_section_title: 'BACKUP & RESTORE',
      backup_desc: 'Save or move your game history and streaks across devices with no account.',
      backup_copy_code: 'Copy Backup Code',
      backup_copied: 'Backup code copied to clipboard!',
      backup_export_json: 'Export JSON',
      backup_exported_json: 'Backup downloaded ({filename}).',
      backup_import_file: 'Import JSON',
      backup_import_file_aria: 'Import JSON backup file',
      backup_paste_placeholder: 'Paste PM1... backup code or JSON here',
      backup_mode_merge: 'Merge by date',
      backup_mode_replace: 'Replace all',
      backup_restore_btn: 'Restore Data',
      backup_confirm_replace: 'Click "Restore Data" again to confirm replacing all local data.',
      backup_success: 'Data restored ({count} records)!',
      backup_error_empty: 'Paste a backup code or import a JSON file first.',
      stats_backup_btn: 'Backup / Restore',
      stats_title: 'Statistics',
      stats_btn_aria: 'View statistics',
      stats_close_aria: 'Close statistics',
      stats_score_distribution: 'Score Distribution',
      stats_clue_distribution: 'Clue Distribution',
      stats_empty_state: "Complete today's puzzle to see your score distribution.",
      stats_missed: 'Missed',
      b_t: "Today's Community",
      b_p: '{count} players',
      b_wr: 'Community Win Rate',
      b_as: 'Avg Score',
      b_rk: 'Your Rank',
      b_ca: 'Community Avg',
      b_ls: 'Community stats unlock after {min} daily plays.',
      settings_title: 'Settings',
      settings_subtitle: 'DISPLAY PREFERENCES',
      settings_btn_aria: 'Display settings',
      settings_close_aria: 'Close settings',
      settings_dark_theme_label: 'Dark Theme',
      settings_dark_theme_desc: 'Use a dark stadium surface. Turn off for Light Mode.',
      settings_high_contrast_label: 'High Contrast Mode',
      settings_high_contrast_desc:
        'For improved color vision. Uses orange and sky blue for states and shared grids.',
      settings_dark_theme_on_announce: 'Dark theme enabled.',
      settings_dark_theme_off_announce: 'Light mode enabled.',
      settings_high_contrast_on_announce: 'High contrast mode enabled.',
      settings_high_contrast_off_announce: 'High contrast mode disabled.',
      sfx_label: 'Sound Effects',
      sfx_desc: 'Audio cues & haptics.',
      sfx_on: 'Sound on.',
      sfx_off: 'Sound off.',
      rem_sub: 'DAILY REMINDERS',
      rem_lbl: 'Daily Reminder Time',
      rem_desc: 'Choose when to get reminded before the 00:00 UTC reset',
      rem_ics: 'Download .ics',
      rem_cap: 'Works with Apple Calendar, Google Calendar, and Outlook. No account needed.',
      rem_cta: 'Set Daily Reminder',
      feedback: 'Feedback',
      share: 'Share',
      copy_btn: 'COPY',
      img_btn: 'IMAGE',
      img_wait: 'CREATING...',
      img_saved: 'SAVED!',
      img_ok: 'PNG saved!',
      img_err: 'PNG error.',
      load_err: 'Could not load. Check your connection.',
      copied_toast: 'Result copied to clipboard! 📋',
      copy_failed_toast: 'Could not copy automatically. Copy your result below.',
      manual_copy_prompt: 'Copy your result manually:',
      share_card_permalink: 'YOUR SHARE CARD · #{num} PERMALINK',
      share_card_league_permalink: '{league} · #{num} PERMALINK',
      puzzle_pill: 'Puzzle #{num}',

      // Game Names
      game_top_transfers: 'Top Transfers',
      game_transfer_destination: 'Transfer Destination',
      game_top_scorers: 'Top Scorers',
      game_club_connect: 'Club Connect',
      game_player_chain: 'Player Chain',
      game_played_with: 'Played With',
      game_passport_fc: 'Passport FC',
      game_this_and_that: 'This & That',
      game_anyone_but: 'Anyone But',
      game_linem_up: "Lin'em Up",
      game_teammates: 'Teammates',
      game_more_or_less: 'More or Less',

      // More Daily Challenges suggestions
      more_daily_challenges: 'MORE DAILY CHALLENGES',
      tagline_top_transfers: 'Guess the record signings',
      tagline_transfer_destination: "Guess a player's career path",
      tagline_top_scorers: 'Name the top goalscorers',
      tagline_club_connect: '5 players, 1 club signed them all',
      tagline_player_chain: 'Connect consecutive clubs through shared teammates',
      tagline_played_with: '5 teammates revealed by appearances together',
      tagline_passport_fc: 'Collect nationality stamps for a mystery club',
      tagline_this_and_that: 'Name footballers who match BOTH statements',
      tagline_anyone_but: 'Inverse trivia: guess anyone except the star',
      tagline_linem_up: 'Guess the missing starters from historic matches',
      tagline_teammates: "Name 10 teammates of today's star from photos",
      tagline_more_or_less: 'Compare career stats across a sliding chain of stars',
      badge_new: 'NEW ✨',
      badge_solved: 'SOLVED ✅',
      badge_partial: 'PARTIAL ⚡',
      badge_failed: 'MISSED ❌',
      badge_in_progress: 'IN PROGRESS ⏳',
      back_to_playmaker: '← Back to Playmaker',

      // Common Gameplay
      lives: 'Lives',
      guessed: 'Guessed',
      guess: 'GUESS',
      submit: 'SUBMIT',
      give_up: 'Give Up',
      give_up_confirm:
        'Are you sure you want to give up this match? Your current score will be recorded.',
      skip: 'Skip',
      hint: 'Hint',
      hints: 'Hints',
      var_review: 'VAR Check',
      label_guess_player: 'Guess player',
      label_guess_club: 'Guess club',
      clear_search_aria: 'Clear search',
      listbox_matching_players: 'Matching players',
      listbox_matching_clubs: 'Matching clubs',
      results_available_one: '1 result available',
      results_available_many: '{count} results available',
      no_matches: 'No matching players found',
      no_matches_club: 'No matching clubs found',
      badge_already_used: 'Already Used',
      catalog_error_players: 'Could not load player list. Check your connection.',
      catalog_error_clubs: 'Could not load club list. Check your connection.',
      catalog_retry: 'Retry',
      catalog_partial_offline: 'Offline — showing cached results.',
      catalog_submit_error_players:
        'Could not verify player — connection issue. Check your connection and try again.',
      catalog_submit_error_clubs:
        'Could not verify club — connection issue. Check your connection and try again.',

      // Toasts & Messages
      toast_already_guessed: '"{name}" was already guessed!',
      toast_invalid_selection: 'Please select an option from the dropdown list.',
      toast_life_added: '+1 Life! ❤️',
      toast_hint_revealed: 'Hint revealed! 💡',

      // Top-10 Shared Engine & Mode Labels
      puzzle_badge_current: 'PUZZLE #{num}',
      puzzle_badge_past: 'PUZZLE #{num} — PAST',
      top10_give_up_title: 'GIVE UP?',
      top10_give_up_msg: 'Are you sure you want to give up and reveal all answers?',
      top10_give_up_confirm: 'GIVE UP',
      top10_give_up_cancel: 'KEEP PLAYING',
      top10_reveal_player_title: 'REVEAL PLAYER?',
      top10_reveal_player_msg: 'Are you sure you want to reveal this player?',
      top10_reveal_player_confirm: 'REVEAL',
      top10_reveal_player_cancel: 'CANCEL',
      top10_correct_title: 'CORRECT!',
      top10_correct_msg: '{name} is on the list!',
      top10_incorrect_title: 'INCORRECT!',
      top10_incorrect_msg: '{name} is not on the list. Lost 1 life.',
      top10_var_overruled_msg: 'VAR Overruled: {player} inserted at #{rank}!',
      top10_var_dropped_suffix: ' ({dropped} moved off top {max})',
      top10_completed_title: 'COMPLETED',
      top10_solid_effort_title: 'SOLID EFFORT!',
      top10_game_over_title: 'GAME OVER',
      top10_already_completed_msg: 'You have already completed this puzzle.',
      top10_already_played_msg: 'You already played this puzzle. Final score: {score} / {total}.',
      top_transfers_club_title: 'Club Record Signings',
      top_transfers_club_label: 'RECORD SIGNINGS FOR',
      top_transfers_nat_title: 'Nationality Transfer Records',
      top_transfers_nat_label: 'MOST EXPENSIVE TRANSFERS FOR',
      top_transfers_th_transfer: 'Transfer',

      // Modal & Outcomes
      outcome_win_title: 'COMPLETED!',
      outcome_perfect_title: 'MASTERMIND!',
      outcome_partial_title: 'GRITTY FINISH!',
      outcome_loss_title: 'GAME OVER',
      outcome_lineups_completed: 'LINEUPS COMPLETED!',
      outcome_match_completed: 'MATCH COMPLETED',
      outcome_solid_effort: 'SOLID EFFORT!',
      outcome_partial_default_msg:
        'You reached the final whistle! Score: {score}/{maxScore}. Not a clean sheet, but a resilient shift.',
      outcome_loss_default_msg: 'Out of lives! Better luck tomorrow.',
      outcome_solved: 'Solved',
      outcome_missed: 'Missed',
      outcome_revealed: 'Revealed',
      next_puzzle_in: 'Next puzzle in',
      score: 'Score',
      post_game_completed: 'Game Completed',
      view_results_share: 'View Results & Share',
      daily_progress_played: '{completed} / {total} PLAYED TODAY',
      daily_progress_completed: '{completed} / {total} COMPLETED',
      daily_reset_in: 'NEXT RESET IN',
      play_next_game: 'PLAY NEXT: {game}',
      resume_next_game: 'RESUME: {game}',
      daily_left_count: '{count} LEFT',
      daily_left_one: '1 LEFT',
      daily_all_done_cta: 'ALL DONE — BACK TO HUB',
      modal_share_daily_scorecard_btn: 'SHARE DAILY SCORECARD',
      modal_back_to_hub_cta: 'BACK TO HUB',
      league_pack_progress_played: '{league} · {completed} / {total} PLAYED',
      league_pack_progress_label: 'PACK PROGRESS',
      league_pack_complete: '{league} · PACK COMPLETE',
      league_play_next: 'PLAY NEXT: {league} #{num}',
      league_back_to_hub: 'BACK TO {league} HUB',
      league_play_daily_puzzle: 'PLAY DAILY PUZZLE',
      daily_streak_pill: '{count}-DAY STREAK',
      daily_streak_pill_one: '1-DAY STREAK',
      daily_share_scorecard_btn: 'SHARE SCORECARD',
      daily_scorecard_title: 'Playmaker Daily Scorecard',
      daily_scorecard_completed: '{completed}/{total} Completed',
      daily_scorecard_streak: '{count}-day Arcade Streak',
      daily_scorecard_streak_one: '1-day Arcade Streak',
      daily_scorecard_copied: 'Daily scorecard copied to clipboard! 📋',

      // Lobby Filters & Format Cues
      lobby_filter_categories_aria: 'Challenge categories',
      lobby_cat_all: 'All',
      lobby_cat_transfers: 'Transfers',
      lobby_cat_connections: 'Connections',
      lobby_cat_records: 'Stats & Lineups',
      lobby_cat_logic: 'Criteria & Logic',
      lobby_cat_two_player: '2-Player',
      lobby_cat_open_challenge: 'Open Challenge',
      lobby_unplayed_only: 'Unplayed only',
      lobby_showing_count: 'Showing {shown} of {total}',
      lobby_empty_title: 'No challenges match these filters.',
      lobby_empty_subtitle: "You've completed all challenges in this view.",
      lobby_reset_filters: 'Reset filters',
      lobby_lives_many: '{count} lives',
      lobby_lives_one: '1 life',

      // Share Card Titles & Descriptions
      share_challenge: 'Can you beat my score?',
      challenge_banner_aria: 'Friend challenge',
      challenge_dismiss_aria: 'Dismiss challenge',
      challenge_banner_named: '{name} challenged you · {stats}',
      challenge_banner_anon: 'Friend Challenge · {stats}',
      ch_beat: 'Beat {stats}',
      ch_miss_cta: 'Missed — solve to win',
      ch_clues: '{score}/{maxScore} clues',
      ch_inv_aria: 'Invalid challenge link',
      ch_inv_msg: 'This challenge link is invalid or expired — play today’s puzzle solo!',
      challenge_h2h_win: 'YOU WON THE CHALLENGE!',
      challenge_h2h_win_named: 'YOU BEAT {name}!',
      challenge_h2h_tie: "IT'S A TIE!",
      challenge_h2h_loss: 'CHALLENGER WINS!',
      challenge_h2h_loss_named: '{name} WINS!',
      challenge_you: 'You',
      challenge_friend: 'Friend',
      challenge_back_btn: 'Challenge Back',
      challenge_h2h_image_btn: 'Share Image',
      oc_share_image: 'Share Image',
      oc_rematch_coalesced_same_puzzle:
        'A friend already started Round 2 — joined their leaderboard!',
      oc_rematch_coalesced_other_puzzle: 'A friend started Round 2 on another puzzle — opening it!',
      oc_next_round_not_found: 'Next round challenge is no longer available.',
      oc_next_round_network_error:
        "Couldn't load the next round. Check your connection and try again.",
      challenge_name_label: 'Your name',
      challenge_name_placeholder: 'Optional (max 16)',

      // Teammates Game
      teammates_title: 'TEAMMATES',
      teammates_subtitle: "Name 10 Teammates of Today's Star",
      teammates_who_is: 'Who is this teammate?',
      teammates_round_of: 'Round {round}/10',
      teammates_peak_value: 'Peak: €{val}M',
      teammates_hint_btn: 'Hint: Shared Clubs',
      teammates_hint_nat_btn: 'Hint: Nationality',
      teammates_nat_hint_toast: 'Nationality: {nat} 💡',
      teammates_shared_clubs: 'Shared Club(s)',
      teammates_matches_together: '{count} matches together',
      teammates_name_btn: 'SUBMIT',
      teammates_skip_btn: 'SKIP',
      teammates_guessed_badge: 'Guessed',
      teammates_skipped_badge: 'Skipped',
      teammates_breakdown_title: 'ROUND BREAKDOWN',
      teammates_wrong_guess: 'Not {name} — try again or use a hint!',
      teammates_skipped_toast: 'Skipped — it was {name}',
      teammates_correct_toast: 'Correct! It is {name} ⚽',
      teammates_player_portrait_alt: 'Player portrait',
      teammates_teammate_num_alt: 'Teammate #{num}',
      teammates_round_title: 'Round {round}',

      // More or Less Game
      mol_title: 'MORE OR LESS',
      mol_subtitle: 'Compare Verified Career Stats Across 10 Rounds',
      mol_anchor_badge: 'ANCHOR',
      mol_challenger_badge: 'CHALLENGER',
      mol_more_btn: 'MORE',
      mol_less_btn: 'LESS',
      mol_round_of: 'Round {round}/{total}',
      mol_score_of: 'Score: {score}/{total}',
      mol_prompt:
        'Does {challenger} have MORE or LESS {challengerStat} than {anchor} has {anchorStat} ({anchorVal})?',
      mol_kbd_hint: 'Keyboard: ↑ / M for More · ↓ / L for Less',
      mol_correct_toast: 'Correct! {name} has {val} {stat} ✅',
      mol_wrong_toast: 'Wrong! {name} has {val} {stat} — lost 1 life',
      mol_win_msg: 'You conquered the {total}-round chain with {lives} lives left!',
      mol_partial_msg: 'You completed all {total} rounds with {score}/{total} right!',
      mol_loss_msg: 'Out of lives on Round {round}! Final score: {score}/{total}.',
      mol_surrender_title: 'GAVE UP',
      mol_surrender_msg: 'You ended the run early. Final score: {score}/{total}.',
      mol_surrender_zero_msg: 'You gave up before making a guess. Final score: 0/{total}.',
      mol_breakdown_title: 'ROUND BREAKDOWN',
      mol_stat_club_goals: 'Club Goals',
      mol_stat_club_appearances: 'Club Appearances',
      mol_stat_club_assists: 'Club Assists',
      mol_stat_international_caps: 'International Caps',
      mol_stat_international_goals: 'International Goals',
      mol_stat_overall_total_appearances: 'Career Appearances',
      mol_stat_overall_total_goals: 'Career Goals',

      // Passport FC Summary Breakdown & Difficulty Tiers
      passport_eligible_players: '{count} Eligible Players',
      passport_solved_player: 'Solved: {player}',
      passport_skipped: 'Skipped',
      passport_unfinished: 'Unfinished',
      passport_view_all_qualifying: 'View all {count} qualifying players',
      passport_difficulty_easy: 'Easy',
      passport_difficulty_medium: 'Medium',
      passport_difficulty_hard: 'Hard',
      passport_difficulty_unicorn: 'The Unicorn',
      passport_modal_win_title: 'LADDER CONQUERED!',
      passport_modal_partial_title: 'LADDER SURVIVED!',
      passport_modal_loss_title: 'OUT OF LIVES!',
      passport_modal_surrender_title: 'GAVE UP',
      passport_modal_win_msg: 'Outstanding! You mastered the nationality ladder for {club}.',
      passport_modal_partial_msg:
        'Ladder survived! You completed {score} of {total} passport steps for {club}.',
      passport_modal_loss_msg: 'Tough break! You completed {score} of {total} steps for {club}.',
      passport_modal_surrender_msg:
        'You ended the ladder early with {score} of {total} steps for {club}.',

      // Cookie Consent & Privacy
      cookie_consent_title: 'COOKIE PREFERENCES',
      cookie_consent_msg: 'We use cookies for gameplay analytics.',
      cookie_consent_accept: 'ACCEPT ALL',
      cookie_consent_decline: 'DECLINE',
      cookie_privacy_link: 'Privacy Policy',
      cookie_terms_link: 'Terms',
      toast_consent_saved: 'Cookie preferences saved! 🍪',

      // Accessible Attributes & Tooltips
      feedback_email_placeholder: 'your@email.com',
      feedback_modal_title_puzzle: 'REPORT PUZZLE ISSUE',
      feedback_modal_title_general: 'SEND FEEDBACK',
      feedback_modal_subtitle: 'Have a bug report or a suggestion? Let us know!',
      feedback_category_label: 'Category',
      feedback_cat_wrong_answer: 'Wrong / Missing Answer',
      feedback_cat_data_error: 'Player / Transfer Data Error',
      feedback_cat_bug_report: 'Bug Report',
      feedback_cat_suggestion: 'Suggestion',
      feedback_cat_general_contact: 'General Contact',
      feedback_message_label: 'Your Message',
      feedback_message_placeholder: 'Describe the missing player, wrong club, or bug...',
      feedback_email_label: 'Email (Optional)',
      feedback_submit_btn: 'SUBMIT REPORT',
      feedback_submitting_btn: 'SUBMITTING...',
      feedback_report_issue_link: 'Report Issue',
      feedback_report_bug_link: 'Report a Bug',
      feedback_contact_link: 'Contact Us',
      feedback_preview_notice:
        'Preview mode: reports are only sent to the live sheet from playmaker.best.',
      feedback_archive_badge: 'Archive',
      feedback_guess_label: 'Guess',
      var_replay_alt: 'VAR Replay',
      pwa_close_label: 'Close',
      pwa_icon_alt: 'Playmaker Icon',
      pwa_install_label: 'Install App',
      pwa_dismiss_label: 'Dismiss banner',
      switch_to_en_title: 'Switch to English',
      switch_to_es_title: 'Switch to Spanish',
      card_hint_title: 'Reveal nationality & position hint',
      card_hint_aria: 'Reveal hint for card #{num}',
      card_reveal_title: 'Reveal this player',
      card_reveal_aria: 'Reveal player #{num}',
      slot_hint_title: 'Reveal hint for this slot',
      slot_hint_aria: 'Reveal hint for {label} slot #{num}',
      feedback_close_aria: 'Close feedback',
      modal_close_aria: 'Close result modal',
      row_hint_aria: 'Reveal all hints for row #{num}',
      row_reveal_aria: 'Reveal player for row #{num}',
      step_reveal_aria: 'Reveal this step (costs 1 life)',
      starter_hint_aria: 'Hint for {team} {zone} #{num}',
      starter_hint_aria_no_num: 'Hint for {team} {zone} starter {index}',
      club_connect_hint_aria: 'Hint for {name} (Player #{num})',
      club_connect_hint_aria_locked: 'Hint for Player #{num}',
      reveal_matches_btn: 'Reveal Matches',
      reveal_matches_aria: 'Reveal Matches for {name} (Clue #{num})',

      // Screen-Reader Live-Region Announcements (WCAG 2.2 4.1.3)
      a11y_lives_remaining_one: '1 life remaining',
      a11y_lives_remaining_many: '{count} lives remaining',
      a11y_lives_none: 'No lives remaining',
      a11y_var_available: 'VAR appeal button available.',
      a11y_var_final: 'Final life. Check VAR or End Match.',
      a11y_var_started: 'VAR review started for {guess}.',
      a11y_var_accepted: 'VAR overruled: appeal upheld. {reason}',
      a11y_var_rejected: 'VAR confirmed: decision stands. {reason}',
      a11y_var_error: 'VAR unavailable. {reason}',
      a11y_modal_score: 'Final score {score} out of {maxScore}.',
      a11y_hint_revealed: 'Hint revealed: {details}',
      a11y_player_revealed: 'Player revealed: {name}',
      a11y_step_revealed: 'Step revealed: {name}',

      // VAR Review Modal & Feedback
      var_check_btn: 'Check VAR',
      var_end_btn: 'End Match',
      var_check_for_aria: 'Check VAR for {guess}',
      var_left_badge: '{count} left',
      var_in_review_badge: '1 in review',
      var_already_reviewed: '"{guess}" was already reviewed by VAR!',
      var_no_checks_left: 'No VAR checks remaining for this match!',
      var_official_review: 'OFFICIAL VAR REVIEW',
      var_check_in_progress: 'VAR CHECK IN PROGRESS',
      var_appealing: 'Appealing:',
      var_room_live: 'VAR ROOM / LIVE',
      var_loading_replay: 'LOADING REPLAY...',
      var_status_connecting: 'CONNECTING TO MATCH OFFICIALS...',
      var_status_analyzing: 'ANALYZING MULTI-ANGLE REPLAY...',
      var_status_archive: 'REVIEWING OFFICIAL COMPETITION ARCHIVE...',
      var_status_pending: 'DECISION PENDING...',
      var_continue_match: 'CONTINUE MATCH',
      var_close_btn: 'CLOSE',
      var_retry_btn: 'RETRY VAR',
      var_overruled_title: 'DECISION OVERRULED! ⚽',
      var_appeal_upheld: 'APPEAL UPHELD — DECISION OVERRULED',
      var_criteria_met: 'Criteria met according to official records.',
      var_token_refunded: '✓ TOKEN REFUNDED (1 VAR AVAILABLE • {used}/{max} USED)',
      var_max_reviews_reached: '✓ MAX 3 VAR REVIEWS REACHED (0 LEFT)',
      var_unavailable_title: 'VAR UNAVAILABLE',
      var_paused_replay: 'PAUSED • REPLAY',
      var_signal_interrupted: 'SIGNAL INTERRUPTED',
      var_technical_error: 'TECHNICAL ERROR — TOKEN RESTORED',
      var_rate_limit_title: 'VAR ROOM BUSY',
      var_rate_limit_heading: 'RATE LIMIT REACHED — TOKEN RESTORED',
      var_daily_limit_heading: 'DAILY LIMIT REACHED',
      var_rate_limit_window_reason:
        'Too many VAR appeals right now. Please wait a moment and try again.',
      var_rate_limit_daily_reason: 'Daily VAR review limit reached. Please try again tomorrow.',
      var_retry_countdown_btn: 'RETRY IN {sec}s',
      var_token_preserved: '1 VAR TOKEN PRESERVED FOR RETRY',
      var_invalid_response: 'VAR service returned an invalid response. Token restored for retry.',
      var_timeout_error: 'VAR review server timed out. Token restored for retry.',
      var_timeout_default: 'VAR review server timed out. Your token has been restored.',
      var_connection_error:
        'Unable to reach VAR review server. Please check connection. Token restored.',
      var_decision_stands_title: 'DECISION STANDS ❌',
      var_challenge_failed: 'VAR CHALLENGE FAILED',
      var_challenge_failed_default: 'The VAR challenge failed and the decision stands.',

      // PWA Install Banner & iOS Sheet
      pwa_ios_title: 'Install Playmaker',
      pwa_ios_desc:
        'Install this app on your iPhone or iPad for the best fullscreen arcade experience:',
      pwa_ios_step1_pre: 'Tap the',
      pwa_ios_step1_share: 'Share',
      pwa_ios_step1_post: "button {icon} in Safari's toolbar",
      pwa_ios_step1_post_chrome: "button {icon} in Chrome's address bar",
      pwa_ios_step1_post_firefox: "button {icon} in Firefox's toolbar",
      pwa_ios_step2_pre: 'Scroll down and tap',
      pwa_ios_step2_add: 'Add to Home Screen',
      pwa_ios_done: 'Got It!',
      pwa_badge_app: 'App',
      pwa_banner_desc: 'Install for instant daily quizzes & streak tracking!',
      pwa_install_btn: 'Install',
      pwa_fallback_guidance:
        'Tap your browser settings menu (⋮) and select "Install App" or "Add to Home Screen".',
      settings_install_app_label: 'Install App',
      settings_install_app_desc: 'Add Playmaker to your home screen for offline play.',
      settings_install_app_installed_badge: 'Installed',
      settings_install_app_installed_desc: 'Installed on your home screen.',
      settings_install_app_installed_announce: 'Playmaker installed.',
      rem_active_badge: 'Active · {time}',
      lobby_reminder_chip: 'Remind',
      lobby_reminder_chip_aria: 'Remind me daily',

      // Extracted Game Engine Dynamic Copy
      top_transfers_win_title: 'MASTERMIND',
      top_transfers_win_msg: 'Incredible! You solved the transfer grid flawlessly.',
      top_transfers_partial_msg:
        'Hard-fought shift! You cleared the board and found {score} out of {total} record transfers.',
      top_transfers_loss_msg: 'You found {score} out of {total} record transfers.',
      top_scorers_win_title: 'GOLDEN BOOT',
      top_scorers_win_msg: 'Incredible! You solved the scorers grid flawlessly.',
      top_scorers_partial_msg:
        'Full time whistle! You cleared the board and found {score} out of {total} top scorers.',
      top_scorers_loss_msg: 'You found {score} out of {total} top scorers.',
      top_scorers_mob_goals: '({goals} goals)',
      this_and_that_locked_player: 'Locked Player',

      td_give_up_msg: 'Are you sure you want to give up and reveal the full career path?',
      td_reveal_step_title: 'REVEAL STEP?',
      td_reveal_step_msg:
        'Are you sure you want to reveal the previous club for this step? It will count as unsolved/incorrect.',
      td_career_solved_title: 'CAREER SOLVED!',
      td_career_survived_title: 'CAREER SURVIVED!',
      td_season_label: 'Season: {year}',
      td_from_label: 'FROM',
      td_to_label: 'TO',
      td_initial_step_label: 'GUESS DESTINATION FOR STEP 1',
      td_guess_club_before: 'GUESS CLUB BEFORE {club}',
      td_correct_club_msg: '{club} is correct!',
      td_incorrect_club_msg: '{club} is not the previous club. Lost 1 life.',
      td_win_msg: 'Brilliant! You predicted the complete transfer trajectory.',
      td_partial_msg:
        'Resilient finish! You navigated the full career timeline, scoring {score} of {total} clubs.',
      td_loss_msg: "You couldn't predict the entire career path.",

      cc_give_up_msg: 'Are you sure you want to give up and reveal the answer?',
      cc_wrong_club_title: 'WRONG CLUB!',
      cc_wrong_club_msg: "Not {club}. Here's another player hint.",
      cc_mystery_club_label: 'THE MYSTERY CLUB',
      cc_mystery_club_was_label: 'THE MYSTERY CLUB WAS',
      cc_one_card: '1 card',
      cc_many_cards: '{count} cards',
      cc_connected_title: 'CONNECTED!',
      cc_win_first_msg: 'Unbelievable! You spotted {club} from just one player!',
      cc_win_final_msg: 'Clutch! You connected all players to {club} on the final reveal!',
      cc_win_reveals_msg: 'Brilliant! You connected all players to {club} after {score} reveals!',
      cc_loss_msg: "Today's mystery club was {club}. Better luck tomorrow!",
      cc_loss_msg_league: 'The mystery club was {club}. Ready for the next puzzle!',

      pc_give_up_msg:
        'Are you sure you want to give up? The mystery player and full chain will be revealed.',
      pc_instant_win_title: 'INSTANT WIN!',
      pc_instant_win_toast_title: '⭐️ INSTANT WIN! ⭐️',
      pc_instant_win_toast_msg: 'You guessed the Player of the Day ({player}) directly!',
      pc_step_solved_title: 'STEP SOLVED!',
      pc_step_solved_msg: '{player} meets all active constraints!',
      pc_wrong_guess_title: 'WRONG GUESS',
      pc_wrong_guess_msg: '{player} did not play for {clubs}. Lost 1 life.',
      pc_var_overruled_msg: 'VAR Overruled: Step {step} solved with "{player}"!',
      pc_skipped_step_toast: 'Skipped Step {step}. Next constraint unlocked!',
      pc_current_step: 'CURRENT STEP {step}',
      pc_active_badge: 'ACTIVE',
      pc_must_have_played: 'Must have played for all {count} clubs / teams:',
      pc_badge_solved: 'SOLVED',
      pc_badge_instant_win: 'INSTANT WIN ⭐️',
      pc_badge_skipped: 'SKIPPED',
      pc_step_club: 'Step {step}: + {club}',
      pc_clubs_label: 'Clubs:',
      pc_step_locked: 'Step {step} — Locked',
      pc_complete_prev_step: 'Complete Step {step} to reveal next constraint',
      pc_step_criteria_label: 'STEP {step} CRITERIA — NAME ANY PLAYER WHO PLAYED FOR:',
      pc_chain_completed_title: 'CHAIN COMPLETED!',
      pc_chain_survived_title: 'CHAIN SURVIVED!',
      pc_instant_win_modal_msg:
        'Incredible football IQ! You identified {player} directly and cracked the chain.',
      pc_win_modal_msg: 'Masterclass! You connected every club in the chain to reveal {player}.',
      pc_partial_modal_msg:
        'You navigated the teammate chain to {player}! Solved {score} of {total} links.',
      pc_loss_modal_msg:
        "Tough luck! Today's mystery player was {player}. Review the full chain below!",
      pc_loss_modal_msg_league:
        'Tough luck! The mystery player was {player}. Review the full chain below!',

      pf_give_up_msg: 'Are you sure you want to give up? The full ladder answers will be revealed.',
      pf_stamp_upper: 'STAMP #{num}',
      pf_stamp_title: 'Stamp #{num}',
      pf_unicorn_stamp: 'The Unicorn Stamp',
      pf_locked_upper: 'LOCKED',
      pf_locked_label: 'Locked',
      pf_complete_prev_stamp: 'Complete Stamp #{num} to reveal destination',
      pf_only_one_unicorn: 'Only 1 Qualifying Unicorn!',
      pf_qualifying_players: '{count} Qualifying Players',
      pf_in_progress: 'In Progress',
      pf_total_qualifying: '{count} total qualifying',
      pf_your_answer: 'Your answer:',
      pf_valid_label: 'Valid:',
      pf_player_not_recognized: 'Player not recognized. Please pick from the dropdown.',
      pf_already_guessed_player: 'You already guessed {player}!',
      pf_incorrect_guess_title: 'INCORRECT GUESS',
      pf_stamp_collected_title: 'STAMP COLLECTED!',
      pf_stamp_collected_msg: '{player} played for {club} & {nat}!',
      pf_incorrect_guess_msg: '{player} did not represent {club} with {nat}. Lost 1 life.',
      pf_var_overruled_msg: 'VAR Overruled: {nat} stamp unlocked with "{player}"!',
      pf_skip_stamp_title: 'SKIP THIS STAMP?',
      pf_skip_stamp_msg: 'Skip this nationality stamp and proceed to the next country?',
      pf_skip_stamp_confirm: 'SKIP STAMP',
      pf_keep_trying: 'KEEP TRYING',
      pf_stamp_skipped: 'Stamp skipped.',
      pf_share_step: 'Step {num}',

      pw_give_up_msg: 'Are you sure you want to give up? The mystery player will be revealed.',
      pw_matches_together_toast: '💡 {name} played {count} matches together!',
      pw_clue_1: 'CLUE 1 · 20TH MOST FREQUENT 🔥',
      pw_clue_2: 'CLUE 2 · 10TH MOST FREQUENT 🧠',
      pw_clue_3: 'CLUE 3 · 5TH MOST FREQUENT ⚡',
      pw_clue_4: 'CLUE 4 · 2ND MOST FREQUENT 🎯',
      pw_clue_5: 'CLUE 5 · #1 MOST FREQUENT 🎁',
      pw_clue_fallback: 'CLUE {num}',
      pw_matches_label: 'Matches',
      pw_reveal_matches_title: 'Reveal matches together',
      pw_reveals_after: 'Reveals after incorrect guess or skip',
      pw_already_guessed_err: 'You already guessed this player!',
      pw_brilliant_title: 'BRILLIANT!',
      pw_mystery_player_match: "{player} is today's mystery player!",
      pw_not_mystery_player: '{player} is not the mystery player of the day!',
      pw_all_clues_revealed: 'All 5 teammate clues are already revealed!',
      pw_skip_clue_title: 'SKIP CLUE?',
      pw_skip_clue_msg: 'Are you sure you want to reveal Clue {num} without submitting a guess?',
      pw_skip_clue_confirm: 'SKIP CLUE',
      pw_keep_guessing: 'KEEP GUESSING',
      pw_clue_revealed_toast: 'Clue {num} revealed!',
      pw_magnificent_title: 'MAGNIFICENT!',
      pw_deduced_in_clues: 'You deduced {player} in {count} clue(s)!',
      pw_loss_tomorrow: 'The mystery player was {player}. Better luck tomorrow!',
      pw_loss_league: 'The mystery player was {player}. Ready for the next puzzle!',
      pw_deduced_restore: 'You deduced {player}!',
      pw_loss_restore: 'The mystery player was {player}.',

      // Rarity Scoring
      rarity_score: 'Rarity Score',
      rarity_rarest_pick: 'Rarest Pick',
      rarity_tooltip: 'Lower is rarer (1–99 per pick, +100 per missed slot)',
      rarity_tooltip_live:
        'Lower is rarer (1%–99% of today’s players per pick, +100 per missed slot)',
      rarity_status_live: 'Live community picks · {count} players',
      rarity_status_live_generic: 'Live community picks',
      rarity_status_estimated: 'Estimated · Live picks unlock at 20 plays',
      rarity_est: 'Estimated rarity',
      rarity_share_line: '💎 Rarity Score: {score} ({tier})',
      rarity_tier_unicorn: 'Unicorn',
      rarity_tier_deep_cut: 'Deep Cut',
      rarity_tier_cult_hero: 'Cult Hero',
      rarity_tier_crowd_fav: 'Crowd Favorite',
      rarity_tier_household: 'Household Name',
      rarity_badge_pick_sr: 'Rarity score {weight}, lower is rarer',
      rarity_badge_popular_sr: 'Most popular rarity score {weight}',
      rarity_badge_rarest_sr: 'Rarest possible rarity score {weight}',
      rarity_badge_pick_live_sr: 'Picked by {weight}% of players today, lower is rarer',
      rarity_badge_popular_live_sr: 'Most popular pick today, {weight}% of players',
      rarity_badge_rarest_live_sr: 'Rarest pick, {weight}% of players',
      rarity_badge_missed_sr: 'Missed slot penalty {weight}',
      rarity_breakdown_region: 'Per-pick rarity breakdown',
      rarity_breakdown_toggle: 'View pick breakdown',
      rarity_breakdown_caption:
        'Per-pick rarity comparison against most popular and rarest possible answers',
      rarity_col_pick: 'Your Pick',
      rarity_col_popular: 'Most Pop.',
      rarity_col_rarest: 'Rarest',
      rarity_missed_label: 'Missed',
    },
    es: {
      switch_to: 'English',

      // Brand & Navigation
      skip_to_main: 'Saltar al contenido principal',
      nav_primary_aria: 'Navegación principal',
      all_games: 'Todos los Juegos',
      home: 'Inicio',
      prev: 'Anterior',
      next: 'Siguiente',
      puzzle: 'PUZZLE',
      back_in_time: 'Puzzles Anteriores',
      played: 'Jugadas',
      wins: 'Victorias',
      win_pct: '% Victoria',
      streak: 'Racha',
      best_streak: 'Mejor Racha Ganada',
      win_streak: 'Racha Ganada',
      best_win_streak: 'Mejor Racha Ganada',
      played_streak: 'Racha Jugada',
      best_played_streak: 'Mejor Racha Jugada',
      best_short: 'Mejor',
      streak_freezes_label: 'Escudos',
      streak_freeze_used: 'Escudo aplicado',
      streak_freeze_earned: '+1 Escudo ganado',
      streak_repaired_msg: 'Ayer reparado',
      streak_risk_title: '¡Tu Racha Jugada de {count} días está en riesgo!',
      streak_risk_desc: 'Completa 1 juego hoy antes de {resetTime}.',
      streak_risk_play_cta: 'Jugar {game}',
      streak_risk_play_fallback: 'Jugar Siguiente',
      streak_risk_cta: 'Recordatorio',
      streak_risk_dismiss_aria: 'Ocultar aviso de racha',
      streak_risk_freeze_note: '{count} escudo listo',
      streak_pill_freeze_ready: 'ESCUDO LISTO',
      streak_pill_frozen_grace: 'PROTEGIDA',
      streak_pill_repairable: 'REPARABLE',
      streak_tag_freeze_ready: 'Escudo Listo',
      streak_tag_frozen_grace: 'Protegida',
      streak_tag_repairable: 'Reparable',
      streak_comeback_freeze_title: '¡Tu Racha Jugada de {count} días está protegida!',
      streak_comeback_freeze_desc:
        'Juega 1 partida hoy antes de {resetTime} para aplicar tu Escudo de Racha y mantenerla viva.',
      streak_comeback_frozen_desc:
        'Ayer está cubierto por un Escudo de Racha. Completa 1 juego hoy antes de {resetTime} para extender tu racha.',
      streak_comeback_play_cta: 'Jugar hoy para salvar',
      streak_comeback_repair_title: '¡Tu Racha Jugada de {count} días se puede reparar!',
      streak_comeback_repair_desc:
        'Completa 1 puzzle del archivo de ayer antes de {resetTime} para restaurar tu racha.',
      streak_comeback_repair_cta: 'Reparar puzzle de ayer',
      streak_modal_repair_prompt: 'Restaura tu racha de {count} días',
      streak_modal_repair_cta: 'Reparar ayer',
      rem_desc_local: 'Elige cuándo recibir aviso antes del reinicio {resetTime}',
      backup_section_title: 'COPIA DE SEGURIDAD Y RESTAURACIÓN',
      backup_desc: 'Guarda o mueve tu historial y rachas entre dispositivos sin crear cuenta.',
      backup_copy_code: 'Copiar Código',
      backup_copied: '¡Código de copia de seguridad copiado!',
      backup_export_json: 'Exportar JSON',
      backup_exported_json: 'Copia descargada ({filename}).',
      backup_import_file: 'Importar JSON',
      backup_import_file_aria: 'Importar archivo JSON de copia de seguridad',
      backup_paste_placeholder: 'Pega aquí tu código PM1... o JSON de copia',
      backup_mode_merge: 'Combinar por fecha',
      backup_mode_replace: 'Reemplazar todo',
      backup_restore_btn: 'Restaurar Datos',
      backup_confirm_replace: 'Pulsa "Restaurar Datos" de nuevo para confirmar el reemplazo total.',
      backup_success: '¡Datos restaurados ({count} registros)!',
      backup_error_empty: 'Pega un código de copia o selecciona un archivo JSON.',
      stats_backup_btn: 'Copia / Restaurar',
      stats_title: 'Estadísticas',
      stats_btn_aria: 'Ver estadísticas',
      stats_close_aria: 'Cerrar estadísticas',
      stats_score_distribution: 'Distribución de Puntuación',
      stats_clue_distribution: 'Distribución de Pistas',
      stats_empty_state: 'Completa el puzzle de hoy para ver tu distribución de puntuaciones.',
      stats_missed: 'Fallado',
      b_t: 'Comunidad de Hoy',
      b_p: '{count} jugadores',
      b_wr: '% Victoria Global',
      b_as: 'Media',
      b_rk: 'Tu Posición',
      b_ca: 'Media Global',
      b_ls: 'Las estadísticas globales se activan tras {min} partidas hoy.',
      settings_title: 'Ajustes',
      settings_subtitle: 'PREFERENCIAS DE PANTALLA',
      settings_btn_aria: 'Ajustes de pantalla',
      settings_close_aria: 'Cerrar ajustes',
      settings_dark_theme_label: 'Tema Oscuro',
      settings_dark_theme_desc: 'Usa una superficie oscura. Desactívalo para el Modo Claro.',
      settings_high_contrast_label: 'Modo Alto Contraste',
      settings_high_contrast_desc:
        'Para mejor visión del color. Usa naranja y azul cielo en estados y resultados.',
      settings_dark_theme_on_announce: 'Tema oscuro activado.',
      settings_dark_theme_off_announce: 'Modo claro activado.',
      settings_high_contrast_on_announce: 'Modo de alto contraste activado.',
      settings_high_contrast_off_announce: 'Modo de alto contraste desactivado.',
      sfx_label: 'Efectos de Sonido',
      sfx_desc: 'Sonidos y háptica al jugar.',
      sfx_on: 'Sonido activado.',
      sfx_off: 'Sonido desactivado.',
      rem_sub: 'RECORDATORIOS DIARIOS',
      rem_lbl: 'Hora del Recordatorio Diario',
      rem_desc: 'Elige la hora antes del reinicio 00:00 UTC',
      rem_ics: 'Descargar .ics',
      rem_cap: 'Compatible con Apple, Google Calendar y Outlook. Sin cuenta.',
      rem_cta: 'Recordatorio Diario',
      feedback: 'Comentarios',
      share: 'Compartir',
      copy_btn: 'COPIAR',
      img_btn: 'IMAGEN',
      img_wait: 'CREANDO...',
      img_saved: '¡LISTO!',
      img_ok: '¡PNG listo!',
      img_err: 'Error PNG.',
      load_err: 'No se pudo cargar. Comprueba tu conexión.',
      copied_toast: '¡Resultado copiado al portapapeles! 📋',
      copy_failed_toast: 'No se pudo copiar automáticamente. Copia tu resultado abajo.',
      manual_copy_prompt: 'Copia tu resultado manualmente:',
      share_card_permalink: 'TU TARJETA · #{num} ENLACE',
      share_card_league_permalink: '{league} · #{num} ENLACE',
      puzzle_pill: 'Puzzle #{num}',

      // Game Names
      game_top_transfers: 'Top Fichajes',
      game_transfer_destination: 'Destino de Fichaje',
      game_top_scorers: 'Máximos Goleadores',
      game_club_connect: 'Conexión de Clubes',
      game_player_chain: 'Cadena de Jugadores',
      game_played_with: 'Jugó Con',
      game_passport_fc: 'Pasaporte FC',
      game_this_and_that: 'Esto y Aquello',
      game_anyone_but: 'Cualquiera Menos',
      game_linem_up: 'Once Inicial',
      game_teammates: 'Compañeros',
      game_more_or_less: 'Más o Menos',

      // More Daily Challenges suggestions
      more_daily_challenges: 'MÁS DESAFÍOS DIARIOS',
      tagline_top_transfers: 'Adivina los fichajes récord',
      tagline_transfer_destination: 'Adivina la trayectoria de un jugador',
      tagline_top_scorers: 'Nombra a los máximos goleadores',
      tagline_club_connect: '5 jugadores, 1 club los fichó a todos',
      tagline_player_chain: 'Conecta clubes consecutivos mediante compañeros',
      tagline_played_with: '5 compañeros revelados por partidos juntos',
      tagline_passport_fc: 'Colecciona sellos de nacionalidad para un club',
      tagline_this_and_that: 'Nombra futbolistas que cumplen AMBAS condiciones',
      tagline_anyone_but: 'Trivia inversa: adivina a todos excepto a la estrella',
      tagline_linem_up: 'Adivina los titulares faltantes de partidos históricos',
      tagline_teammates: 'Nombra a 10 compañeros de la estrella de hoy por su foto',
      tagline_more_or_less: 'Compara estadísticas verificadas en una cadena deslizante',
      badge_new: 'NUEVO ✨',
      badge_solved: 'RESUELTO ✅',
      badge_partial: 'PARCIAL ⚡',
      badge_failed: 'NO SUPERADO ❌',
      badge_in_progress: 'EN CURSO ⏳',
      back_to_playmaker: '← Volver a Playmaker',

      // Common Gameplay
      lives: 'Vidas',
      guessed: 'Adivinados',
      guess: 'ADIVINAR',
      submit: 'ENVIAR',
      give_up: 'Rendirse',
      give_up_confirm: '¿Estás seguro de que quieres rendirte? Se guardará tu puntuación actual.',
      skip: 'Saltar',
      hint: 'Pista',
      hints: 'Pistas',
      var_review: 'Revisión VAR',
      label_guess_player: 'Adivinar jugador',
      label_guess_club: 'Adivinar club',
      clear_search_aria: 'Borrar búsqueda',
      listbox_matching_players: 'Jugadores coincidentes',
      listbox_matching_clubs: 'Clubes coincidentes',
      results_available_one: '1 resultado disponible',
      results_available_many: '{count} resultados disponibles',
      no_matches: 'No se encontraron jugadores coincidentes',
      no_matches_club: 'No se encontraron clubes coincidentes',
      badge_already_used: 'Ya usado',
      catalog_error_players: 'No se pudo cargar la lista de jugadores. Comprueba tu conexión.',
      catalog_error_clubs: 'No se pudo cargar la lista de clubes. Comprueba tu conexión.',
      catalog_retry: 'Reintentar',
      catalog_partial_offline: 'Sin conexión — mostrando resultados en caché.',
      catalog_submit_error_players:
        'No se pudo verificar el jugador — problema de conexión. Comprueba tu conexión e inténtalo de nuevo.',
      catalog_submit_error_clubs:
        'No se pudo verificar el club — problema de conexión. Comprueba tu conexión e inténtalo de nuevo.',

      // Toasts & Messages
      toast_already_guessed: '¡"{name}" ya fue adivinado!',
      toast_invalid_selection: 'Por favor selecciona una opción de la lista desplegable.',
      toast_life_added: '¡+1 Vida! ❤️',
      toast_hint_revealed: '¡Pista revelada! 💡',

      // Top-10 Shared Engine & Mode Labels
      puzzle_badge_current: 'PUZZLE #{num}',
      puzzle_badge_past: 'PUZZLE #{num} — ANTERIOR',
      top10_give_up_title: '¿RENDIRSE?',
      top10_give_up_msg: '¿Estás seguro de que quieres rendirte y revelar todas las respuestas?',
      top10_give_up_confirm: 'RENDIRSE',
      top10_give_up_cancel: 'SEGUIR JUGANDO',
      top10_reveal_player_title: '¿REVELAR JUGADOR?',
      top10_reveal_player_msg: '¿Estás seguro de que quieres revelar este jugador?',
      top10_reveal_player_confirm: 'REVELAR',
      top10_reveal_player_cancel: 'CANCELAR',
      top10_correct_title: '¡CORRECTO!',
      top10_correct_msg: '{name} está en la lista!',
      top10_incorrect_title: '¡INCORRECTO!',
      top10_incorrect_msg: '{name} no está en la lista. Pierdes 1 vida.',
      top10_var_overruled_msg: 'VAR Corrige: ¡{player} insertado en el #{rank}!',
      top10_var_dropped_suffix: ' ({dropped} salió del top {max})',
      top10_completed_title: '¡COMPLETADO!',
      top10_solid_effort_title: '¡BUEN INTENTO!',
      top10_game_over_title: 'FIN DE LA PARTIDA',
      top10_already_completed_msg: 'Ya has completado este puzzle.',
      top10_already_played_msg: 'Ya jugaste este puzzle. Puntuación final: {score} / {total}.',
      top_transfers_club_title: 'Fichajes Récord del Club',
      top_transfers_club_label: 'FICHAJES RÉCORD DE',
      top_transfers_nat_title: 'Récords de Fichajes por Nacionalidad',
      top_transfers_nat_label: 'LOS FICHAJES MÁS CAROS DE',
      top_transfers_th_transfer: 'Fichaje',

      // Modal & Outcomes
      outcome_win_title: '¡COMPLETADO!',
      outcome_perfect_title: '¡GENIO TOTAL!',
      outcome_partial_title: '¡GRAN ESFUERZO!',
      outcome_loss_title: 'FIN DEL JUEGO',
      outcome_lineups_completed: '¡LÍNEAS COMPLETAS!',
      outcome_match_completed: 'PARTIDO FINALIZADO',
      outcome_solid_effort: '¡BUEN INTENTO!',
      outcome_partial_default_msg:
        '¡Llegaste al pitido final! Puntuación: {score}/{maxScore}. ¡Gran esfuerzo y resistencia!',
      outcome_loss_default_msg: '¡Te quedaste sin vidas! Mejor suerte mañana.',
      outcome_solved: 'Resuelto',
      outcome_missed: 'Fallado',
      outcome_revealed: 'Revelado',
      next_puzzle_in: 'Siguiente puzzle en',
      score: 'Puntuación',
      post_game_completed: 'Juego Completado',
      view_results_share: 'Ver Resultados y Compartir',
      daily_progress_played: '{completed} / {total} JUGADOS HOY',
      daily_progress_completed: '{completed} / {total} COMPLETADOS',
      daily_reset_in: 'REINICIO EN',
      play_next_game: 'SIGUIENTE: {game}',
      resume_next_game: 'REANUDAR: {game}',
      daily_left_count: '{count} RESTANTES',
      daily_left_one: '1 RESTANTE',
      daily_all_done_cta: 'TODO COMPLETADO — IR AL INICIO',
      modal_share_daily_scorecard_btn: 'COMPARTIR RESUMEN DIARIO',
      modal_back_to_hub_cta: 'IR AL INICIO',
      league_pack_progress_played: '{league} · {completed} / {total} JUGADOS',
      league_pack_progress_label: 'PROGRESO DEL PACK',
      league_pack_complete: '{league} · PACK COMPLETADO',
      league_play_next: 'SIGUIENTE: {league} #{num}',
      league_back_to_hub: 'VOLVER AL HUB DE {league}',
      league_play_daily_puzzle: 'JUGAR RETO DIARIO',
      daily_streak_pill: 'RACHA DE {count} DÍAS',
      daily_streak_pill_one: 'RACHA DE 1 DÍA',
      daily_share_scorecard_btn: 'COMPARTIR RESUMEN',
      daily_scorecard_title: 'Resumen Diario de Playmaker',
      daily_scorecard_completed: '{completed}/{total} Completados',
      daily_scorecard_streak: 'Racha Arcade de {count} días',
      daily_scorecard_streak_one: 'Racha Arcade de 1 día',
      daily_scorecard_copied: '¡Resumen diario copiado al portapapeles! 📋',

      // Lobby Filters & Format Cues
      lobby_filter_categories_aria: 'Categorías de retos',
      lobby_cat_all: 'Todos',
      lobby_cat_transfers: 'Fichajes',
      lobby_cat_connections: 'Conexiones',
      lobby_cat_records: 'Estadísticas y Onces',
      lobby_cat_logic: 'Criterios y Lógica',
      lobby_cat_two_player: '2 Jugadores',
      lobby_cat_open_challenge: 'Reto Abierto',
      lobby_unplayed_only: 'Solo sin jugar',
      lobby_showing_count: 'Mostrando {shown} de {total}',
      lobby_empty_title: 'No hay retos que coincidan con estos filtros.',
      lobby_empty_subtitle: 'Ya completaste todos los retos de esta vista.',
      lobby_reset_filters: 'Restablecer filtros',
      lobby_lives_many: '{count} vidas',
      lobby_lives_one: '1 vida',

      // Share Card Titles & Descriptions
      share_challenge: '¿Puedes superar mi puntuación?',
      challenge_banner_aria: 'Reto de un amigo',
      challenge_dismiss_aria: 'Ocultar reto',
      challenge_banner_named: '{name} te retó · {stats}',
      challenge_banner_anon: 'Reto de amigo · {stats}',
      ch_beat: 'Supera {stats}',
      ch_miss_cta: 'Fallado — resuelve para ganar',
      ch_clues: '{score}/{maxScore} pistas',
      ch_inv_aria: 'Enlace de reto no válido',
      ch_inv_msg: 'Este enlace de reto no es válido o caducó — ¡juega el reto de hoy en solitario!',
      challenge_h2h_win: '¡GANASTE EL RETO!',
      challenge_h2h_win_named: '¡SUPERASTE A {name}!',
      challenge_h2h_tie: '¡EMPATE!',
      challenge_h2h_loss: '¡TE SUPERARON!',
      challenge_h2h_loss_named: '¡GANA {name}!',
      challenge_you: 'Tú',
      challenge_friend: 'Amigo',
      challenge_back_btn: 'Retar de Vuelta',
      challenge_h2h_image_btn: 'Compartir Imagen',
      oc_share_image: 'Compartir Imagen',
      oc_rematch_coalesced_same_puzzle: 'Ronda 2 ya iniciada — ¡te uniste a su tabla!',
      oc_rematch_coalesced_other_puzzle: 'Ronda 2 en otro reto — ¡abriéndolo!',
      oc_next_round_not_found: 'La siguiente ronda ya no está disponible.',
      oc_next_round_network_error: 'Error al cargar. Comprueba tu conexión.',
      challenge_name_label: 'Tu nombre',
      challenge_name_placeholder: 'Opcional (máx. 16)',

      // Teammates Game
      teammates_title: 'COMPAÑEROS',
      teammates_subtitle: 'Nombra a 10 Compañeros de la Estrella',
      teammates_who_is: '¿Quién es este compañero?',
      teammates_round_of: 'Ronda {round}/10',
      teammates_peak_value: 'Máx: €{val}M',
      teammates_hint_btn: 'Pista: Clubes en Común',
      teammates_hint_nat_btn: 'Pista: Nacionalidad',
      teammates_nat_hint_toast: 'Nacionalidad: {nat} 💡',
      teammates_shared_clubs: 'Club(es) en Común',
      teammates_matches_together: '{count} partidos juntos',
      teammates_name_btn: 'ENVIAR',
      teammates_skip_btn: 'SALTAR',
      teammates_guessed_badge: 'Acertado',
      teammates_skipped_badge: 'Saltado',
      teammates_breakdown_title: 'RESUMEN POR RONDA',
      teammates_wrong_guess: 'No es {name} — ¡intenta de nuevo o usa una pista!',
      teammates_skipped_toast: 'Saltado — era {name}',
      teammates_correct_toast: '¡Correcto! Es {name} ⚽',
      teammates_player_portrait_alt: 'Retrato del jugador',
      teammates_teammate_num_alt: 'Compañero #{num}',
      teammates_round_title: 'Ronda {round}',

      // More or Less Game
      mol_title: 'MÁS O MENOS',
      mol_subtitle: 'Compara Estadísticas Verificadas en 10 Rondas',
      mol_anchor_badge: 'BASE',
      mol_challenger_badge: 'RETADOR',
      mol_more_btn: 'MÁS',
      mol_less_btn: 'MENOS',
      mol_round_of: 'Ronda {round}/{total}',
      mol_score_of: 'Puntos: {score}/{total}',
      mol_prompt:
        '¿Tiene {challenger} MÁS o MENOS {challengerStat} que {anchor} en {anchorStat} ({anchorVal})?',
      mol_kbd_hint: 'Teclado: ↑ / M para Más · ↓ / L para Menos',
      mol_correct_toast: '¡Correcto! {name} tiene {val} en {stat} ✅',
      mol_wrong_toast: '¡Incorrecto! {name} tiene {val} en {stat} — pierdes 1 vida',
      mol_win_msg: '¡Completaste la cadena de {total} rondas con {lives} vidas restantes!',
      mol_partial_msg: '¡Completaste las {total} rondas con {score}/{total} aciertos!',
      mol_loss_msg: '¡Sin vidas en la Ronda {round}! Puntuación final: {score}/{total}.',
      mol_surrender_title: 'TE RENDISTE',
      mol_surrender_msg:
        'Terminaste la partida antes de tiempo. Puntuación final: {score}/{total}.',
      mol_surrender_zero_msg: 'Te rendiste antes de hacer un intento. Puntuación final: 0/{total}.',
      mol_breakdown_title: 'RESUMEN POR RONDA',
      mol_stat_club_goals: 'Goles en Clubes',
      mol_stat_club_appearances: 'Partidos en Clubes',
      mol_stat_club_assists: 'Asistencias en Clubes',
      mol_stat_international_caps: 'Partidos Internacionales',
      mol_stat_international_goals: 'Goles Internacionales',
      mol_stat_overall_total_appearances: 'Partidos Totales',
      mol_stat_overall_total_goals: 'Goles Totales',

      // Passport FC Summary Breakdown & Difficulty Tiers
      passport_eligible_players: '{count} Jugadores Válidos',
      passport_solved_player: 'Acertado: {player}',
      passport_skipped: 'Saltado',
      passport_unfinished: 'Sin completar',
      passport_view_all_qualifying: 'Ver los {count} jugadores válidos',
      passport_difficulty_easy: 'Fácil',
      passport_difficulty_medium: 'Medio',
      passport_difficulty_hard: 'Difícil',
      passport_difficulty_unicorn: 'El Unicornio',
      passport_modal_win_title: '¡ESCALERA CONQUISTADA!',
      passport_modal_partial_title: '¡ESCALERA SUPERADA!',
      passport_modal_loss_title: '¡SIN VIDAS!',
      passport_modal_surrender_title: 'TE RENDISTE',
      passport_modal_win_msg: '¡Impresionante! Dominaste la escalera de nacionalidades de {club}.',
      passport_modal_partial_msg:
        '¡Escalera superada! Completaste {score} de {total} sellos del pasaporte de {club}.',
      passport_modal_loss_msg: '¡Lástima! Completaste {score} de {total} pasos para {club}.',
      passport_modal_surrender_msg:
        'Terminaste la escalera antes de tiempo con {score} de {total} pasos para {club}.',

      // Cookie Consent & Privacy
      cookie_consent_title: 'PREFERENCIAS DE COOKIES',
      cookie_consent_msg: 'Usamos cookies para analizar el juego.',
      cookie_consent_accept: 'ACEPTAR TODO',
      cookie_consent_decline: 'RECHAZAR',
      cookie_privacy_link: 'Privacidad',
      cookie_terms_link: 'Términos',
      toast_consent_saved: '¡Preferencias de cookies guardadas! 🍪',

      // Accessible Attributes & Tooltips
      feedback_email_placeholder: 'tu@correo.com',
      feedback_modal_title_puzzle: 'REPORTAR PROBLEMA DEL PUZZLE',
      feedback_modal_title_general: 'ENVIAR COMENTARIOS',
      feedback_modal_subtitle: '¿Tienes una sugerencia o encontraste un error? ¡Cuéntanos!',
      feedback_category_label: 'Categoría',
      feedback_cat_wrong_answer: 'Respuesta Incorrecta / Faltante',
      feedback_cat_data_error: 'Error de Datos de Jugador / Fichaje',
      feedback_cat_bug_report: 'Reporte de Error',
      feedback_cat_suggestion: 'Sugerencia',
      feedback_cat_general_contact: 'Contacto General',
      feedback_message_label: 'Tu Mensaje',
      feedback_message_placeholder: 'Describe el jugador faltante, club incorrecto o error...',
      feedback_email_label: 'Correo Electrónico (Opcional)',
      feedback_submit_btn: 'ENVIAR REPORTE',
      feedback_submitting_btn: 'ENVIANDO...',
      feedback_report_issue_link: 'Reportar problema',
      feedback_report_bug_link: 'Reportar un error',
      feedback_contact_link: 'Contacto',
      feedback_preview_notice:
        'Modo vista previa: los reportes solo se envían desde playmaker.best.',
      feedback_archive_badge: 'Archivo',
      feedback_guess_label: 'Respuesta',
      var_replay_alt: 'Repetición del VAR',
      pwa_close_label: 'Cerrar',
      pwa_icon_alt: 'Icono de Playmaker',
      pwa_install_label: 'Instalar aplicación',
      pwa_dismiss_label: 'Descartar aviso',
      switch_to_en_title: 'Cambiar a Inglés',
      switch_to_es_title: 'Cambiar a Español',
      card_hint_title: 'Revelar pista de nacionalidad y posición',
      card_hint_aria: 'Revelar pista para la tarjeta #{num}',
      card_reveal_title: 'Revelar este jugador',
      card_reveal_aria: 'Revelar jugador #{num}',
      slot_hint_title: 'Revelar pista para esta casilla',
      slot_hint_aria: 'Revelar pista para {label} casilla #{num}',
      feedback_close_aria: 'Cerrar comentarios',
      modal_close_aria: 'Cerrar ventana de resultados',
      row_hint_aria: 'Revelar todas las pistas de la fila #{num}',
      row_reveal_aria: 'Revelar jugador de la fila #{num}',
      step_reveal_aria: 'Revelar este paso (cuesta 1 vida)',
      starter_hint_aria: 'Pista para {team} {zone} #{num}',
      starter_hint_aria_no_num: 'Pista para {team} {zone} titular {index}',
      club_connect_hint_aria: 'Pista para {name} (Jugador #{num})',
      club_connect_hint_aria_locked: 'Pista para Jugador #{num}',
      reveal_matches_btn: 'Revelar Partidos',
      reveal_matches_aria: 'Revelar Partidos de {name} (Pista #{num})',

      // Screen-Reader Live-Region Announcements (WCAG 2.2 4.1.3)
      a11y_lives_remaining_one: 'Queda 1 vida',
      a11y_lives_remaining_many: 'Quedan {count} vidas',
      a11y_lives_none: 'No quedan vidas',
      a11y_var_available: 'Botón de apelación al VAR disponible.',
      a11y_var_final: 'Última vida. Revisar VAR o Terminar partido.',
      a11y_var_started: 'Revisión del VAR iniciada para {guess}.',
      a11y_var_accepted: 'VAR corrige: apelación aceptada. {reason}',
      a11y_var_rejected: 'VAR confirma: se mantiene la decisión. {reason}',
      a11y_var_error: 'VAR no disponible. {reason}',
      a11y_modal_score: 'Puntuación final {score} de {maxScore}.',
      a11y_hint_revealed: 'Pista revelada: {details}',
      a11y_player_revealed: 'Jugador revelado: {name}',
      a11y_step_revealed: 'Paso revelado: {name}',

      // VAR Review Modal & Feedback
      var_check_btn: 'Revisar VAR',
      var_end_btn: 'Terminar partido',
      var_check_for_aria: 'Revisar VAR para {guess}',
      var_left_badge: '{count} disp.',
      var_in_review_badge: '1 en revisión',
      var_already_reviewed: '¡"{guess}" ya fue revisado por el VAR!',
      var_no_checks_left: '¡No quedan revisiones del VAR en este partido!',
      var_official_review: 'REVISIÓN OFICIAL DEL VAR',
      var_check_in_progress: 'REVISIÓN DEL VAR EN CURSO',
      var_appealing: 'Apelando:',
      var_room_live: 'SALA VAR / EN DIRECTO',
      var_loading_replay: 'CARGANDO REPETICIÓN...',
      var_status_connecting: 'CONECTANDO CON LOS ÁRBITROS...',
      var_status_analyzing: 'ANALIZANDO REPETICIÓN MULTIÁNGULO...',
      var_status_archive: 'REVISANDO ARCHIVO OFICIAL DE COMPETICIÓN...',
      var_status_pending: 'DECISIÓN PENDIENTE...',
      var_continue_match: 'CONTINUAR PARTIDO',
      var_close_btn: 'CERRAR',
      var_retry_btn: 'REINTENTAR VAR',
      var_overruled_title: '¡DECISIÓN CORREGIDA! ⚽',
      var_appeal_upheld: 'APELACIÓN ACEPTADA — DECISIÓN CORREGIDA',
      var_criteria_met: 'Criterio cumplido según los registros oficiales.',
      var_token_refunded: '✓ FICHA DEVUELTA (1 VAR DISPONIBLE • {used}/{max} USADAS)',
      var_max_reviews_reached: '✓ MÁXIMO DE 3 REVISIONES VAR ALCANZADO (0 DISP.)',
      var_unavailable_title: 'VAR NO DISPONIBLE',
      var_paused_replay: 'EN PAUSA • REPETICIÓN',
      var_signal_interrupted: 'SEÑAL INTERRUMPIDA',
      var_technical_error: 'ERROR TÉCNICO — FICHA RESTAURADA',
      var_rate_limit_title: 'SALA VAR OCUPADA',
      var_rate_limit_heading: 'LÍMITE ALCANZADO — FICHA RESTAURADA',
      var_daily_limit_heading: 'LÍMITE DIARIO ALCANZADO',
      var_rate_limit_window_reason:
        'Demasiadas apelaciones al VAR en este momento. Espera un momento y vuelve a intentarlo.',
      var_rate_limit_daily_reason:
        'Se alcanzó el límite diario de revisiones del VAR. Vuelve a intentarlo mañana.',
      var_retry_countdown_btn: 'REINTENTAR EN {sec}s',
      var_token_preserved: '1 FICHA DE VAR CONSERVADA PARA REINTENTAR',
      var_invalid_response:
        'El servicio del VAR devolvió una respuesta no válida. Ficha restaurada para reintentar.',
      var_timeout_error:
        'El servidor de revisión del VAR agotó el tiempo de espera. Ficha restaurada para reintentar.',
      var_timeout_default:
        'El servidor de revisión del VAR agotó el tiempo de espera. Tu ficha ha sido restaurada.',
      var_connection_error:
        'No se pudo conectar con el servidor del VAR. Comprueba tu conexión. Ficha restaurada.',
      var_decision_stands_title: 'SE MANTIENE LA DECISIÓN ❌',
      var_challenge_failed: 'APELACIÓN AL VAR RECHAZADA',
      var_challenge_failed_default: 'La apelación al VAR fue rechazada y se mantiene la decisión.',

      // PWA Install Banner & iOS Sheet
      pwa_ios_title: 'Instalar Playmaker',
      pwa_ios_desc:
        'Instala esta app en tu iPhone o iPad para disfrutar del arcade a pantalla completa:',
      pwa_ios_step1_pre: 'Pulsa el botón',
      pwa_ios_step1_share: 'Compartir',
      pwa_ios_step1_post: '{icon} en la barra de Safari',
      pwa_ios_step1_post_chrome: '{icon} en la barra de Chrome',
      pwa_ios_step1_post_firefox: '{icon} en la barra de Firefox',
      pwa_ios_step2_pre: 'Desliza hacia abajo y pulsa',
      pwa_ios_step2_add: 'Añadir a pantalla de inicio',
      pwa_ios_done: '¡Entendido!',
      pwa_badge_app: 'App',
      pwa_banner_desc: '¡Instálala para jugar los retos diarios al instante y seguir tu racha!',
      pwa_install_btn: 'Instalar',
      pwa_fallback_guidance:
        'Abre el menú del navegador (⋮) y pulsa "Instalar app" o "Añadir a inicio".',
      settings_install_app_label: 'Instalar App',
      settings_install_app_desc: 'Añade Playmaker a tu pantalla de inicio.',
      settings_install_app_installed_badge: 'Instalada',
      settings_install_app_installed_desc: 'Instalada en tu pantalla de inicio.',
      settings_install_app_installed_announce: 'Playmaker instalada.',
      rem_active_badge: 'Activo · {time}',
      lobby_reminder_chip: 'Aviso',
      lobby_reminder_chip_aria: 'Aviso diario',

      // Extracted Game Engine Dynamic Copy
      top_transfers_win_title: '¡GENIO TOTAL!',
      top_transfers_win_msg: '¡Increíble! Resolviste la tabla de fichajes sin fallos.',
      top_transfers_partial_msg:
        '¡Gran esfuerzo! Completaste el tablero y acertaste {score} de {total} fichajes récord.',
      top_transfers_loss_msg: 'Acertaste {score} de {total} fichajes récord.',
      top_scorers_win_title: '¡BOTA DE ORO!',
      top_scorers_win_msg: '¡Increíble! Resolviste la tabla de goleadores sin fallos.',
      top_scorers_partial_msg:
        '¡Pitido final! Completaste el tablero y acertaste {score} de {total} máximos goleadores.',
      top_scorers_loss_msg: 'Acertaste {score} de {total} máximos goleadores.',
      top_scorers_mob_goals: '({goals} goles)',
      this_and_that_locked_player: 'Jugador Bloqueado',

      td_give_up_msg: '¿Estás seguro de que quieres rendirte y revelar toda la trayectoria?',
      td_reveal_step_title: '¿REVELAR PASO?',
      td_reveal_step_msg:
        '¿Estás seguro de que quieres revelar el club anterior de este paso? Contará como fallo.',
      td_career_solved_title: '¡TRAYECTORIA COMPLETADA!',
      td_career_survived_title: '¡TRAYECTORIA SUPERADA!',
      td_season_label: 'Temporada: {year}',
      td_from_label: 'DESDE',
      td_to_label: 'HACIA',
      td_initial_step_label: 'ADIVINA EL DESTINO DEL PASO 1',
      td_guess_club_before: 'ADIVINA EL CLUB ANTES DE {club}',
      td_correct_club_msg: '{club} es correcto!',
      td_incorrect_club_msg: '{club} no es el club anterior. Pierdes 1 vida.',
      td_win_msg: '¡Excelente! Has acertado toda la trayectoria de fichajes.',
      td_partial_msg:
        '¡Gran resistencia! Completaste la trayectoria con {score} de {total} clubes.',
      td_loss_msg: 'No pudiste predecir toda la trayectoria deportiva.',

      cc_give_up_msg: '¿Estás seguro de que quieres rendirte y revelar la respuesta?',
      cc_wrong_club_title: '¡CLUB INCORRECTO!',
      cc_wrong_club_msg: 'No es el {club}. Aquí tienes otra pista.',
      cc_mystery_club_label: 'EL CLUB MISTERIOSO',
      cc_mystery_club_was_label: 'EL CLUB MISTERIOSO ERA',
      cc_one_card: '1 pista',
      cc_many_cards: '{count} pistas',
      cc_connected_title: '¡CONECTADO!',
      cc_win_first_msg: '¡Increíble! ¡Descubriste al {club} con un solo jugador!',
      cc_win_final_msg:
        '¡En el último momento! Conectaste a todos los jugadores con el {club} en la última pista.',
      cc_win_reveals_msg:
        '¡Excelente! Conectaste a todos los jugadores con el {club} tras {score} pistas.',
      cc_loss_msg: 'El club misterioso de hoy era el {club}. ¡Mejor suerte mañana!',
      cc_loss_msg_league: 'El club misterioso era el {club}. ¡Listo para el siguiente puzzle!',

      pc_give_up_msg:
        '¿Estás seguro de que quieres rendirte? Se revelará el jugador misterioso y la cadena completa.',
      pc_instant_win_title: '¡VICTORIA DIRECTA!',
      pc_instant_win_toast_title: '⭐️ ¡VICTORIA DIRECTA! ⭐️',
      pc_instant_win_toast_msg: '¡Adivinaste directamente al Jugador del Día ({player})!',
      pc_step_solved_title: '¡PASO SUPERADO!',
      pc_step_solved_msg: '¡{player} cumple con todos los criterios activos!',
      pc_wrong_guess_title: 'INTENTO INCORRECTO',
      pc_wrong_guess_msg: '{player} no jugó en {clubs}. Pierdes 1 vida.',
      pc_var_overruled_msg: 'VAR Corrige: ¡Paso {step} resuelto con "{player}"!',
      pc_skipped_step_toast: 'Paso {step} saltado. ¡Siguiente criterio desbloqueado!',
      pc_current_step: 'PASO ACTUAL {step}',
      pc_active_badge: 'ACTIVO',
      pc_must_have_played: 'Debe haber jugado en los {count} clubes / selecciones:',
      pc_badge_solved: 'COMPLETADO',
      pc_badge_instant_win: 'VICTORIA DIRECTA ⭐️',
      pc_badge_skipped: 'SALTADO',
      pc_step_club: 'Paso {step}: + {club}',
      pc_clubs_label: 'Clubes:',
      pc_step_locked: 'Paso {step} — Bloqueado',
      pc_complete_prev_step: 'Completa el Paso {step} para desbloquear la siguiente pista',
      pc_step_criteria_label: 'CRITERIO PASO {step} — NOMBRA A UN JUGADOR QUE HAYA JUGADO EN:',
      pc_chain_completed_title: '¡CADENA COMPLETADA!',
      pc_chain_survived_title: '¡CADENA SUPERADA!',
      pc_instant_win_modal_msg:
        '¡Increíble IQ futbolístico! Identificaste a {player} directamente y completaste la cadena.',
      pc_win_modal_msg:
        '¡Magistral! Conectaste todos los clubes de la cadena para descubrir a {player}.',
      pc_partial_modal_msg:
        '¡Superaste la cadena de compañeros hasta {player}! Acertaste {score} de {total} enlaces.',
      pc_loss_modal_msg:
        '¡Mala suerte! El jugador misterioso de hoy era {player}. ¡Revisa la cadena completa abajo!',
      pc_loss_modal_msg_league:
        '¡Mala suerte! El jugador misterioso era {player}. ¡Revisa la cadena completa abajo!',

      pf_give_up_msg:
        '¿Estás seguro de que quieres rendirte? Se revelarán todas las respuestas del pasaporte.',
      pf_stamp_upper: 'SELLO #{num}',
      pf_stamp_title: 'Sello #{num}',
      pf_unicorn_stamp: 'El Sello Unicornio',
      pf_locked_upper: 'BLOQUEADO',
      pf_locked_label: 'Bloqueado',
      pf_complete_prev_stamp: 'Completa el Sello #{num} para revelar el destino',
      pf_only_one_unicorn: '¡Solo 1 Unicornio Elegible!',
      pf_qualifying_players: '{count} Futbolistas Elegibles',
      pf_in_progress: 'En Curso',
      pf_total_qualifying: '{count} total elegibles',
      pf_your_answer: 'Tu respuesta:',
      pf_valid_label: 'Válidos:',
      pf_player_not_recognized: 'Jugador no reconocido. Por favor elige de la lista desplegable.',
      pf_already_guessed_player: '¡Ya habías intentado con {player}!',
      pf_incorrect_guess_title: '¡INTENTO INCORRECTO!',
      pf_stamp_collected_title: '¡SELLO CONSEGUIDO!',
      pf_stamp_collected_msg: '¡{player} jugó en {club} y representó a {nat}!',
      pf_incorrect_guess_msg: '{player} no representó a {club} con {nat}. Pierdes 1 vida.',
      pf_var_overruled_msg: 'VAR Corrige: ¡Sello de {nat} desbloqueado con "{player}"!',
      pf_skip_stamp_title: '¿SALTAR ESTE SELLO?',
      pf_skip_stamp_msg: '¿Saltar este sello de nacionalidad y pasar al siguiente país?',
      pf_skip_stamp_confirm: 'SALTAR SELLO',
      pf_keep_trying: 'SEGUIR INTENTANDO',
      pf_stamp_skipped: 'Sello saltado.',
      pf_share_step: 'Paso {num}',

      pw_give_up_msg: '¿Estás seguro de que quieres rendirte? Se revelará el jugador misterioso.',
      pw_matches_together_toast: '💡 ¡{name} jugó {count} partidos juntos!',
      pw_clue_1: 'PISTA 1 · 20º MÁS FRECUENTE 🔥',
      pw_clue_2: 'PISTA 2 · 10º MÁS FRECUENTE 🧠',
      pw_clue_3: 'PISTA 3 · 5º MÁS FRECUENTE ⚡',
      pw_clue_4: 'PISTA 4 · 2º MÁS FRECUENTE 🎯',
      pw_clue_5: 'PISTA 5 · #1 MÁS FRECUENTE 🎁',
      pw_clue_fallback: 'PISTA {num}',
      pw_matches_label: 'Partidos',
      pw_reveal_matches_title: 'Revelar partidos jugados juntos',
      pw_reveals_after: 'Se desbloquea tras un fallo o al saltar',
      pw_already_guessed_err: '¡Ya habías intentado con este jugador!',
      pw_brilliant_title: '¡MAGNÍFICO!',
      pw_mystery_player_match: '¡{player} es el jugador misterioso de hoy!',
      pw_not_mystery_player: '¡{player} no es el jugador misterioso de hoy!',
      pw_all_clues_revealed: '¡Las 5 pistas de compañeros ya están reveladas!',
      pw_skip_clue_title: '¿SALTAR PISTA?',
      pw_skip_clue_msg:
        '¿Estás seguro de que quieres revelar la Pista {num} sin enviar un intento?',
      pw_skip_clue_confirm: 'SALTAR PISTA',
      pw_keep_guessing: 'SEGUIR JUGANDO',
      pw_clue_revealed_toast: '¡Pista {num} revelada!',
      pw_magnificent_title: '¡MAGNÍFICO!',
      pw_deduced_in_clues: '¡Dedujiste a {player} en {count} pista(s)!',
      pw_loss_tomorrow: 'El jugador misterioso era {player}. ¡Mejor suerte mañana!',
      pw_loss_league: 'El jugador misterioso era {player}. ¡Listo para el siguiente puzzle!',
      pw_deduced_restore: '¡Dedujiste a {player}!',
      pw_loss_restore: 'El jugador misterioso era {player}.',

      // Rarity Scoring
      rarity_score: 'Puntuación de Rareza',
      rarity_rarest_pick: 'Elección más rara',
      rarity_tooltip: 'Menor es más raro (1–99 por acierto, +100 por casilla fallada)',
      rarity_tooltip_live:
        'Menor es más raro (1%–99% de los jugadores de hoy por acierto, +100 por casilla fallada)',
      rarity_status_live: 'Elecciones en vivo · {count} jugadores',
      rarity_status_live_generic: 'Elecciones en vivo',
      rarity_status_estimated: 'Estimado · Datos en vivo tras 20 partidas',
      rarity_est: 'Rareza estimada',
      rarity_share_line: '💎 Rareza: {score} ({tier})',
      rarity_tier_unicorn: 'Unicornio',
      rarity_tier_deep_cut: 'Joya Oculta',
      rarity_tier_cult_hero: 'Héroe de Culto',
      rarity_tier_crowd_fav: 'Favorito',
      rarity_tier_household: 'Clásico',
      rarity_badge_pick_sr: 'Puntuación de rareza {weight}, menor es más raro',
      rarity_badge_popular_sr: 'Puntuación de rareza más popular {weight}',
      rarity_badge_rarest_sr: 'Puntuación de rareza más rara posible {weight}',
      rarity_badge_pick_live_sr: 'Elegido por el {weight}% de los jugadores hoy, menor es más raro',
      rarity_badge_popular_live_sr: 'Elección más popular hoy, {weight}% de los jugadores',
      rarity_badge_rarest_live_sr: 'Elección más rara, {weight}% de los jugadores',
      rarity_badge_missed_sr: 'Penalización por casilla fallada {weight}',
      rarity_breakdown_region: 'Desglose de rareza por elección',
      rarity_breakdown_toggle: 'Ver desglose de elecciones',
      rarity_breakdown_caption:
        'Comparación de rareza por elección frente a las respuestas más populares y más raras posibles',
      rarity_col_pick: 'Tu Elección',
      rarity_col_popular: 'Más Pop.',
      rarity_col_rarest: 'Más Raro',
      rarity_missed_label: 'Fallado',
    },
  };

  const _win = typeof window !== 'undefined' ? window : null;
  const _doc = typeof document !== 'undefined' ? document : null;
  const _path = () => _win?.location?.pathname || '';
  const _isEs = (p) => p === '/es' || p.startsWith('/es/');

  let currentLang = _isEs(_path()) ? 'es' : 'en';
  const getLang = () => currentLang;

  function isSpanish() {
    const p = _path();
    return (
      getLang() === 'es' ||
      _doc?.documentElement?.lang === 'es' ||
      p === '/es' ||
      p.includes('/es/')
    );
  }

  function setLang(lang) {
    currentLang = lang === 'es' ? 'es' : 'en';
    try {
      localStorage.setItem('playmaker_lang', currentLang);
    } catch {}
  }

  const ATTR_ESC = { '&': '&amp;', '"': '&quot;', "'": '&#39;', '<': '&lt;', '>': '&gt;' };
  const escapeAttr = (val) =>
    val == null ? '' : String(val).replace(/[&"'<>]/g, (c) => ATTR_ESC[c]);

  function tr(key, fallback, params, langOverride) {
    const dict = TRANSLATIONS[langOverride || getLang()] || TRANSLATIONS.en;
    let str = String(dict[key] ?? TRANSLATIONS.en[key] ?? fallback ?? key);
    if (params && typeof params === 'object') {
      for (const k of Object.keys(params)) str = str.replaceAll(`{${k}}`, params[k]);
    }
    return str;
  }

  const t = (key, params, langOverride) =>
    tr(key, typeof params === 'string' ? params : key, params, langOverride);

  const R_EN = {};
  const R_ES = {};
  const addRoute = (e, s) => {
    R_EN[e] = s;
    R_ES[s] = e;
  };
  const _each = (s, fn) => s.split('\n').forEach((r, i) => fn(...r.split(';'), i));
  _each(
    '/leagues/world-cup/;/es/ligas/mundial/\n' +
      '/guides/;/es/guias/\n' +
      '/clubs/;/es/clubes/\n' +
      '/nations/;/es/selecciones/\n' +
      '/trivia/;/es/trivia/\n' +
      '/answers/;/es/respuestas/',
    addRoute
  );
  _each(
    'football-wordle-games;juegos-wordle-futbol\n' +
      'how-to-play;como-jugar\n' +
      'transfer-trivia-fact-check;verificacion-datos-fichajes\n' +
      'daily-football-trivia-alternatives;alternativas-trivia-futbol-diaria\n' +
      '2-player-football-trivia;trivia-futbol-2-jugadores\n' +
      'football-trivia-mistakes;errores-trivia-futbol',
    (e, s) => addRoute(`/guides/${e}/`, `/es/guias/${s}/`)
  );
  'ac-milan,arsenal,barcelona,bayern-munich,juventus,liverpool,manchester-united,real-madrid'
    .split(',')
    .forEach((slug) => addRoute(`/clubs/${slug}/`, `/es/clubes/${slug}/`));
  _each(
    'argentina;\n' +
      'brazil;brasil\n' +
      'england;inglaterra\n' +
      'france;francia\n' +
      'germany;alemania\n' +
      'italy;italia\n' +
      'spain;espana\n' +
      'uruguay;',
    (e, s) => addRoute(`/nations/${e}/`, `/es/selecciones/${s || e}/`)
  );
  _each(
    'linem-up;once-inicial\n' +
      'top-transfers;top-fichajes\n' +
      'club-connect;conexion-de-clubes\n' +
      'top-scorers;maximos-goleadores\n' +
      'player-chain;cadena-de-jugadores\n' +
      'this-and-that;esto-y-aquello\n' +
      'more-or-less;mas-o-menos\n' +
      'transfer-destination;destino-de-fichaje\n' +
      'teammates;companeros\n' +
      'played-with;jugo-con\n' +
      'passport-fc;pasaporte-fc\n' +
      'anyone-but;cualquiera-menos',
    (e, s) => {
      addRoute(`/guides/${e}-strategy/`, `/es/guias/estrategia-${s}/`);
      'premier-league,la-liga,champions-league,europa-league,serie-a,bundesliga,ligue-1,world-cup'
        .split(',')
        .forEach((l) => {
          if (
            (l !== 'world-cup' || e !== 'club-connect') &&
            (l !== 'europa-league' || e !== 'linem-up')
          )
            addRoute(`/leagues/${l}/${e}/`, `/es/ligas/${l === 'world-cup' ? 'mundial' : l}/${s}/`);
        });
    }
  );

  const CANONICAL_ORIGIN = 'https://playmaker.best';
  function getHreflangCounterpart(lang) {
    try {
      const o = _win.location.origin;
      const href = _doc
        .querySelector(`link[rel="alternate"][hreflang="${lang}"]`)
        ?.getAttribute('href');
      const u = href && new URL(href, o);
      return u && u.origin !== 'null' && (u.origin === o || u.origin === CANONICAL_ORIGIN)
        ? u.pathname
        : null;
    } catch {
      return null;
    }
  }

  function getCounterpartUrl(targetLang) {
    const loc = _win?.location;
    if (!loc) return '/';
    const path = loc.pathname || '/';
    const suffix = (loc.search || '') + (loc.hash || '');
    let norm = path.replace(/\/index\.html$/i, '/');
    if (norm[0] !== '/') norm = '/' + norm;
    if (!norm.endsWith('/') && !/\.[a-z0-9]+$/i.test(norm)) norm += '/';
    const isEsPath = _isEs(path);
    const dest =
      targetLang === 'es'
        ? R_EN[norm] ||
          (isEsPath
            ? path
            : norm === '/'
              ? '/es/'
              : /^\/(?:games\/|(?:about|contact|privacy|terms)\.html$)/.test(path)
                ? '/es' + path
                : getHreflangCounterpart('es') ||
                  (norm.startsWith('/leagues/') ? '/es/ligas/' + norm.slice(9) : '/es/'))
        : R_ES[norm] ||
          (!isEsPath
            ? path
            : path.startsWith('/es/games/')
              ? path.slice(3)
              : getHreflangCounterpart('en') ||
                (norm.startsWith('/es/ligas/')
                  ? '/leagues/' + norm.slice(10)
                  : '/' + path.replace(/^\/es\/?/, '')));
    return dest + suffix;
  }

  function switchLanguage(targetLang) {
    const newLang = targetLang || (currentLang === 'es' ? 'en' : 'es');
    setLang(newLang);
    if (_win?.location) {
      _win.location.href = getCounterpartUrl(newLang);
    }
  }

  /**
   * Renders language toggle button HTML into any target container or generates snippet.
   */
  const POSITIONS_ES = {};
  const _fill = (t, s) =>
    _each(s, (k, v) => {
      k.split('|').forEach((n) => {
        t[n] = v;
      });
    });
  _fill(
    POSITIONS_ES,
    'Forward|Attack|Attacker;Delantero\n' +
      'Midfield|Midfielder;Centrocampista\n' +
      'Defender|Defence|Defense;Defensa\n' +
      'Goalkeeper|Keeper;Portero\n' +
      'Centre-Back|Center-Back;Defensa Central\n' +
      'Left-Back;Lateral Izquierdo\n' +
      'Right-Back;Lateral Derecho\n' +
      'Central Midfield;Mediocentro\n' +
      'Attacking Midfield;Mediapunta\n' +
      'Defensive Midfield;Pivote\n' +
      'Left Winger;Extremo Izquierdo\n' +
      'Right Winger;Extremo Derecho\n' +
      'Second Striker;Segundo Delantero\n' +
      'Centre-Forward;Delantero Centro'
  );

  const NATIONALITIES_ES = {};
  const DEMONYMS_ES = {};
  _each(
    'Albania;;albanés\n' +
      'Algeria;Argelia;argelino\n' +
      'Argentina;;argentino\n' +
      'Armenia;;armenio\n' +
      'Australia;;australiano\n' +
      'Austria;;austriaco\n' +
      'Belgium;Bélgica;belga\n' +
      'Bolivia;;boliviano\n' +
      'Bosnia & Herzegovina;-;bosnio\n' +
      'Bosnia-Herzegovina|Bosnia and Herzegovina;Bosnia y Herzegovina;bosnio\n' +
      'Brazil;Brasil;brasileño\n' +
      'Bulgaria;;búlgaro\n' +
      'Cameroon;Camerún;camerunés\n' +
      'Canada;Canadá;canadiense\n' +
      'Chile;;chileno\n' +
      'Colombia;;colombiano\n' +
      'Costa Rica;;costarricense\n' +
      'Croatia;Croacia;croata\n' +
      'Czech Republic|Czechia;República Checa;checo\n' +
      'DR Congo|Democratic Republic of the Congo;RD Congo;congoleño\n' +
      'Denmark;Dinamarca;danés\n' +
      'Ecuador;;ecuatoriano\n' +
      'Egypt;Egipto;egipcio\n' +
      'England;Inglaterra;inglés\n' +
      'Finland;Finlandia;finlandés\n' +
      'France;Francia;francés\n' +
      'Gabon;Gabón;gabonés\n' +
      'Georgia;;georgiano\n' +
      'Germany;Alemania;alemán\n' +
      'Ghana;;ghanés\n' +
      'Greece;Grecia;griego\n' +
      'Guinea-Bissau;-;bisauguineano\n' +
      'Guinea;;guineano\n' +
      'Honduras;;hondureño\n' +
      'Hungary;Hungría;húngaro\n' +
      'Iceland;Islandia;islandés\n' +
      'Iran;Irán;iraní\n' +
      'Israel;;israelí\n' +
      'Italy;Italia;italiano\n' +
      "Ivory Coast|Côte d'Ivoire;Costa de Marfil;marfileño\n" +
      'Jamaica;;jamaicano\n' +
      'Japan;Japón;japonés\n' +
      'Kosovo;;kosovar\n' +
      'Mali;Malí;maliense\n' +
      'Mexico;México;mexicano\n' +
      'Montenegro;;montenegrino\n' +
      'Morocco;Marruecos;marroquí\n' +
      'Netherlands;Países Bajos;holandés\n' +
      'New Zealand;Nueva Zelanda;neozelandés\n' +
      'Nigeria;;nigeriano\n' +
      'North Macedonia;Macedonia del Norte;macedonio\n' +
      'Northern Ireland;Irlanda del Norte;norirlandés\n' +
      'Norway;Noruega;noruego\n' +
      'Panama;Panamá;panameño\n' +
      'Paraguay;;paraguayo\n' +
      'Peru;Perú;peruano\n' +
      'Poland;Polonia;polaco\n' +
      'Portugal;;portugués\n' +
      'Qatar;Catar;catarí\n' +
      'Republic of Ireland|Ireland;Irlanda;irlandés\n' +
      'Romania;Rumanía;rumano\n' +
      'Saudi Arabia;Arabia Saudí;saudí\n' +
      'Scotland;Escocia;escocés\n' +
      'Senegal;;senegalés\n' +
      'Serbia;;serbio\n' +
      'Slovakia;Eslovaquia;eslovaco\n' +
      'Slovenia;Eslovenia;esloveno\n' +
      'South Africa;Sudáfrica;sudafricano\n' +
      'South Korea|Korea, South;Corea del Sur;surcoreano\n' +
      'Spain;España;español\n' +
      'Sweden;Suecia;sueco\n' +
      'Switzerland;Suiza;suizo\n' +
      'Trinidad and Tobago;Trinidad y Tobago;trinitense\n' +
      'Tunisia;Túnez;tunecino\n' +
      'Turkey;Turquía;turco\n' +
      'Türkiye;-;turco\n' +
      'USA|United States;Estados Unidos;estadounidense\n' +
      'Ukraine;Ucrania;ucraniano\n' +
      'Uruguay;;uruguayo\n' +
      'Venezuela;;venezolano\n' +
      'Wales;Gales;galés',
    (keys, nat, dem) => {
      keys.split('|').forEach((k) => {
        if (nat !== '-') NATIONALITIES_ES[k] = nat || k;
        DEMONYMS_ES[k] = dem;
      });
    }
  );

  const ZONES_ES = {
    GK: 'POR',
    DEF: 'DEF',
    MID: 'MED',
    FWD: 'DEL',
  };

  const _tx = (map, val, lang, upper) => {
    if (!val) return '';
    return (lang || getLang()) === 'es'
      ? map[upper ? String(val).trim().toUpperCase() : val] || val
      : val;
  };
  const translateZone = (z, l) => _tx(ZONES_ES, z, l, true);
  const translatePosition = (p, l) => _tx(POSITIONS_ES, p, l);
  const translateNationality = (n, l) => _tx(NATIONALITIES_ES, n, l);
  const translateDemonym = (n, l) => _tx(DEMONYMS_ES, n, l);

  const MATCH_ROUNDS_ES = {};
  _fill(
    MATCH_ROUNDS_ES,
    'group stage;Fase de Grupos\n' +
      'last 16|round of 16;Octavos de Final\n' +
      'round of 32;Dieciseisavos de Final\n' +
      'quarter-finals|quarter-final;Cuartos de Final\n' +
      'semi-finals|semi-final;Semifinales\n' +
      'final;Final\n' +
      'third place|3rd place;Tercer Puesto\n' +
      'intermediate stage;Ronda Intermedia\n' +
      'play-offs|playoffs;Play-Offs\n' +
      'classic;Clásico'
  );

  function translateMatchRound(round, lang) {
    if (!round) return '';
    const raw = String(round).trim();
    if ((lang || getLang()) !== 'es') return raw;
    const m = raw.match(/^(?:(\d+)\.\s*matchday|matchday\s*(\d+))$/i);
    if (m) return 'Jornada ' + (m[1] || m[2]);
    const leg = raw.match(/\s+(1st|2nd)\s+leg$/i);
    const base = leg ? raw.slice(0, leg.index).trim() : raw;
    const tx = MATCH_ROUNDS_ES[base.toLowerCase()];
    if (tx) return tx + (leg ? (leg[1][0] === '1' ? ' (Ida)' : ' (Vuelta)') : '');
    const g = raw.match(/^group\s+([a-z0-9]+)$/i);
    return g ? 'Grupo ' + g[1].toUpperCase() : raw;
  }

  const FORM_MODS_ES = {
    'double 6': 'doble pivote',
    diamond: 'Rombo',
    attacking: 'Ofensivo',
    defending: 'Defensivo',
    flat: 'en línea',
  };

  function translateFormation(formation, lang) {
    if (!formation) return '';
    const raw = String(formation).trim();
    return (lang || getLang()) === 'es'
      ? raw.replace(
          /\b(double\s+6|diamond|attacking|defending|flat)\b/gi,
          (m) => FORM_MODS_ES[m.toLowerCase().replace(/\s+/, ' ')] || m
        )
      : raw;
  }

  function renderLanguageSwitcher() {
    const isEs = getLang() === 'es';
    const mk = (code, up, active) =>
      `<a href="${getCounterpartUrl(code)}" onclick="FootyI18n.setLang('${code}')" class="px-2 py-0.5 rounded transition-all ${active ? 'bg-accent/20 text-accent font-bold shadow-sm' : 'text-on-surface-variant hover:text-white'}" title="${t('switch_to_' + code + '_title')}" hreflang="${code}">${active ? up : `<span lang="${code}">${up}</span>`}</a>`;
    return `<div class="flex items-center bg-white/5 border border-white/10 rounded-lg p-0.5 font-mono text-xs select-none">${mk('en', 'EN', !isEs)}<span class="text-white/20 text-[10px]">|</span>${mk('es', 'ES', isEs)}</div>`;
  }

  function applyTranslations(root) {
    const scope = root || _doc;
    if (!scope?.querySelectorAll) return;
    const dict = TRANSLATIONS[getLang()] || TRANSLATIONS.en;
    scope.querySelectorAll('[data-i18n]').forEach((el) => {
      const v = dict[el.getAttribute('data-i18n')];
      if (v !== undefined) el.textContent = v;
    });
  }

  if (_doc?.addEventListener) {
    if (_doc.readyState === 'loading') {
      _doc.addEventListener('DOMContentLoaded', () => applyTranslations());
    } else {
      applyTranslations();
    }
  }

  global.FootyI18n = {
    getLang,
    setLang,
    isSpanish,
    t,
    tr,
    escapeAttr,
    applyTranslations,
    getCounterpartUrl,
    switchLanguage,
    renderLanguageSwitcher,
    translateZone,
    translatePosition,
    translateNationality,
    translateDemonym,
    translateMatchRound,
    translateFormation,
    ZONES_ES,
    POSITIONS_ES,
    NATIONALITIES_ES,
    DEMONYMS_ES,
    TRANSLATIONS,
  };
})(typeof window !== 'undefined' ? window : this);
