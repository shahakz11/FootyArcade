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
      streak_risk_title_one: 'Your {count}-day Played Streak is at risk!',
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
      streak_comeback_freeze_title_one: 'Your {count}-day Played Streak is protected!',
      streak_comeback_freeze_desc:
        'Play 1 game today before {resetTime} to apply your Streak Freeze and keep it alive.',
      streak_comeback_frozen_desc:
        'Yesterday is covered by a Streak Freeze. Complete 1 game today before {resetTime} to extend your streak.',
      streak_comeback_play_cta: 'Play Today to Save',
      streak_comeback_repair_title: 'Your {count}-day Played Streak can be repaired!',
      streak_comeback_repair_title_one: 'Your {count}-day Played Streak can be repaired!',
      streak_comeback_repair_desc:
        'Complete 1 yesterday archive puzzle before {resetTime} to restore your streak.',
      streak_comeback_repair_cta: "Repair Yesterday's Puzzle",
      streak_modal_repair_prompt: 'Restore your {count}-day streak',
      streak_modal_repair_prompt_one: 'Restore your {count}-day streak',
      streak_modal_repair_cta: 'Repair Yesterday',
      rem_desc_local: 'Choose when to get reminded before the {resetTime} reset',
      backup_section_title: 'BACKUP & RESTORE',
      backup_desc:
        'Save or move your history, streaks, milestones, and private leagues across devices with no account.',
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
      backup_error_too_large: 'This backup is too large to import. Try copying a fresh code.',
      backup_error_invalid_code:
        'That backup code looks incomplete or damaged. Copy the full code and try again.',
      backup_error_invalid_json:
        'Could not read that backup. Check that you pasted the full code or chose a Playmaker file.',
      backup_error_invalid_type:
        'Unsupported backup format. Paste a Playmaker code or choose a backup file.',
      backup_error_invalid_schema:
        'This does not look like a Playmaker backup. Copy a fresh code from Settings.',
      backup_error_unsupported_version:
        'This backup was made with a newer version of Playmaker. Refresh the page and try again.',
      backup_error_invalid_app:
        'This file is not a Playmaker backup. Choose a backup exported from Playmaker.',
      backup_error_invalid_keys:
        'This backup is missing your saved progress. Export a fresh backup and try again.',
      backup_error_too_many_keys:
        'This backup has too many entries to restore. Export a fresh backup and try again.',
      backup_error_disallowed_key:
        'This backup contains unrecognized data and cannot be restored. Export a fresh backup.',
      backup_error_invalid_value:
        'Some saved progress in this backup is damaged. Export a fresh backup and try again.',
      backup_error_storage_unavailable:
        'Browser storage is unavailable. Allow site data or exit private browsing and try again.',
      backup_error_storage_write_failed:
        'Could not save restored progress. Free up browser storage space and try again.',
      backup_error_export_code: 'Could not create your backup code right now. Please try again.',
      backup_error_export_json: 'Could not download your backup file right now. Please try again.',
      backup_error_file_read:
        'Could not read the selected file. Please choose your backup file again.',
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
      rem_cta: 'Set Daily Reminder',
      rem_push_lbl: 'Push Notifications',
      rem_cal_or: 'Or add to calendar:',
      rem_push_active_short: 'Push · {time}',
      rem_push_saving: 'Saving {time}...',
      rem_push_retry: 'Retry',
      rem_push_err_offline: 'Offline. Reconnect and retry.',
      rem_push_err_api: 'Server could not save reminder. Retry.',
      rem_push_err_network: 'Connection failed. Retry.',
      rem_push_err_missing_sub: 'Subscription expired. Retry or re-enable push.',
      rem_push_err_generic: 'Could not save push reminder. Retry.',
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
      rollover_title: "Today's new puzzle is live!",
      rollover_desc: "Refresh to play today's daily puzzle.",
      rollover_cta: "Play Today's Puzzle",
      rollover_dismiss: 'Dismiss',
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
      oc_title: 'Open Challenge',
      oc_share_image: 'Share Image',
      png_preview_open_aria: 'PNG Card Ready: Open scorecard preview',
      png_preview_title: 'YOUR SHARE CARD',
      png_preview_loading: 'Rendering PNG scorecard…',
      png_save_btn: 'SAVE PNG',
      png_share_btn: 'SHARE IMAGE',
      png_preview_close: 'Close PNG preview',
      lb_share_copied: 'Rank copied! Share it with friends.',
      lb_invite_copied: 'Invite link copied! Send it to friends.',
      lb_share_error: 'Could not copy right now. Please try again.',
      lb_png_error: 'Could not create PNG card right now.',
      lb_png_saved: 'Rank PNG saved!',
      lb_png_creating: 'Creating...',
      lb_share_rank: 'Share My Rank',
      lb_share_wa_aria: 'WhatsApp: Share your rank',
      lb_share_png: 'PNG Card',
      lb_share_png_aria: 'Download or share 1080x1080 rank image',
      lb_invite_friends: 'Invite Friends',
      lb_share_group_aria: 'Share and invite actions',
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
      teammates_matches_together_one: '{count} match together',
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
      switch_to_pt_title: 'Switch to Portuguese',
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
      pwa_ios_step2_pre: 'Scroll down and tap',
      pwa_ios_step2_add: 'Add to Home Screen',
      pwa_ios_done: 'Got It!',
      pwa_badge_app: 'App',
      pwa_banner_desc: 'Install for instant daily quizzes & streak tracking!',
      pwa_install_btn: 'Install',
      pwa_fallback_guidance:
        'Tap your browser settings menu (⋮) and select "Install App" or "Add to Home Screen".',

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
      mystery_player_label: 'THE MYSTERY PLAYER',
      mystery_player_was_label: 'THE MYSTERY PLAYER WAS',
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
      pw_matches_together_toast_one: '💡 {name} played {count} match together!',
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
      bit_today: "Today's Puzzle",
      bit_yest: 'Yesterday',
      bit_days: '{d} days ago',
      bit_days_one: '{d} day ago',
      fee_loan: 'Loan',
      fee_ret: 'Loan Return',
      fee_free: 'Free Transfer',
      fee_fl: 'Free / Loan',
      ho_more: 'More options',
      ho_data: 'Data info',
      ho_puz: 'Puzzle',
      ho_past: 'Past',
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
      streak_risk_title_one: '¡Tu Racha Jugada de {count} día está en riesgo!',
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
      streak_comeback_freeze_title_one: '¡Tu Racha Jugada de {count} día está protegida!',
      streak_comeback_freeze_desc:
        'Juega 1 partida hoy antes de {resetTime} para aplicar tu Escudo de Racha y mantenerla viva.',
      streak_comeback_frozen_desc:
        'Ayer está cubierto por un Escudo de Racha. Completa 1 juego hoy antes de {resetTime} para extender tu racha.',
      streak_comeback_play_cta: 'Jugar hoy para salvar',
      streak_comeback_repair_title: '¡Tu Racha Jugada de {count} días se puede reparar!',
      streak_comeback_repair_title_one: '¡Tu Racha Jugada de {count} día se puede reparar!',
      streak_comeback_repair_desc:
        'Completa 1 puzzle del archivo de ayer antes de {resetTime} para restaurar tu racha.',
      streak_comeback_repair_cta: 'Reparar puzzle de ayer',
      streak_modal_repair_prompt: 'Restaura tu racha de {count} días',
      streak_modal_repair_prompt_one: 'Restaura tu racha de {count} día',
      streak_modal_repair_cta: 'Reparar ayer',
      rem_desc_local: 'Elige cuándo recibir aviso antes del reinicio {resetTime}',
      backup_section_title: 'COPIA DE SEGURIDAD Y RESTAURACIÓN',
      backup_desc:
        'Guarda o mueve tu historial, rachas, logros y ligas privadas entre dispositivos sin crear cuenta.',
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
      backup_error_too_large: 'Esta copia es demasiado grande. Intenta copiar un código nuevo.',
      backup_error_invalid_code:
        'Ese código parece incompleto o dañado. Copia el código completo e inténtalo de nuevo.',
      backup_error_invalid_json:
        'No pudimos leer esa copia. Comprueba que pegaste el código completo o elegiste un archivo de Playmaker.',
      backup_error_invalid_type:
        'Este formato de copia no es compatible. Pega un código de Playmaker o elige un archivo de copia.',
      backup_error_invalid_schema:
        'Esto no parece una copia de Playmaker. Copia un código nuevo desde Ajustes.',
      backup_error_unsupported_version:
        'Esta copia se creó con una versión más reciente de Playmaker. Recarga la página e inténtalo de nuevo.',
      backup_error_invalid_app:
        'Este archivo no es una copia de Playmaker. Elige una copia exportada desde Playmaker.',
      backup_error_invalid_keys:
        'A esta copia le falta tu progreso guardado. Exporta una copia nueva e inténtalo de nuevo.',
      backup_error_too_many_keys:
        'Esta copia tiene demasiados registros para restaurar. Exporta una copia nueva e inténtalo de nuevo.',
      backup_error_disallowed_key:
        'Esta copia contiene datos no reconocidos y no se puede restaurar. Exporta una copia nueva.',
      backup_error_invalid_value:
        'Algunos datos guardados en esta copia están dañados. Exporta una copia nueva e inténtalo de nuevo.',
      backup_error_storage_unavailable:
        'El almacenamiento del navegador no está disponible. Permite datos del sitio o sal del modo privado e inténtalo de nuevo.',
      backup_error_storage_write_failed:
        'No se pudo guardar el progreso restaurado. Libera espacio en el navegador e inténtalo de nuevo.',
      backup_error_export_code:
        'No se pudo crear tu código de copia ahora mismo. Inténtalo de nuevo.',
      backup_error_export_json:
        'No se pudo descargar tu archivo de copia ahora mismo. Inténtalo de nuevo.',
      backup_error_file_read:
        'No se pudo leer el archivo seleccionado. Vuelve a elegir tu archivo de copia.',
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
      rem_cta: 'Recordatorio Diario',
      rem_push_lbl: 'Notificaciones Push',
      rem_cal_or: 'O añade al calendario:',
      rem_push_active_short: 'Push · {time}',
      rem_push_saving: 'Guardando {time}...',
      rem_push_retry: 'Reintentar',
      rem_push_err_offline: 'Sin conexión. Reconecta y reintenta.',
      rem_push_err_api: 'Error del servidor. Reintenta.',
      rem_push_err_network: 'Error de conexión. Reintenta.',
      rem_push_err_missing_sub: 'Suscripción caducada. Reintenta.',
      rem_push_err_generic: 'No se pudo guardar. Reintenta.',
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
      rollover_title: '¡El nuevo reto de hoy está activo!',
      rollover_desc: 'Actualiza para jugar el reto diario de hoy.',
      rollover_cta: 'Jugar el de Hoy',
      rollover_dismiss: 'Cerrar',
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
      oc_title: 'Reto Abierto',
      oc_share_image: 'Compartir Imagen',
      png_preview_open_aria: 'Tarjeta PNG Lista: Abrir vista previa',
      png_preview_title: 'TU TARJETA PARA COMPARTIR',
      png_preview_loading: 'Generando tarjeta PNG…',
      png_save_btn: 'GUARDAR PNG',
      png_share_btn: 'COMPARTIR IMAGEN',
      png_preview_close: 'Cerrar vista previa PNG',
      lb_share_copied: '¡Puesto copiado! Compártelo con tus amigos.',
      lb_invite_copied: '¡Enlace de invitación copiado! Compártelo con tus amigos.',
      lb_share_error: 'No se pudo copiar ahora mismo. Inténtalo de nuevo.',
      lb_png_error: 'No se pudo crear la tarjeta PNG ahora mismo.',
      lb_png_saved: '¡Tarjeta PNG guardada!',
      lb_png_creating: 'Creando...',
      lb_share_rank: 'Compartir Puesto',
      lb_share_wa_aria: 'WhatsApp: Compartir tu puesto',
      lb_share_png: 'Tarjeta PNG',
      lb_share_png_aria: 'Descargar o compartir imagen 1080x1080 de tu puesto',
      lb_invite_friends: 'Invitar Amigos',
      lb_share_group_aria: 'Acciones de compartir e invitar',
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
      teammates_matches_together_one: '{count} partido juntos',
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
      switch_to_pt_title: 'Cambiar a Portugués',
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
      pwa_ios_step2_pre: 'Desliza hacia abajo y pulsa',
      pwa_ios_step2_add: 'Añadir a pantalla de inicio',
      pwa_ios_done: '¡Entendido!',
      pwa_badge_app: 'App',
      pwa_banner_desc: '¡Instálala para jugar los retos diarios al instante y seguir tu racha!',
      pwa_install_btn: 'Instalar',
      pwa_fallback_guidance:
        'Abre el menú del navegador (⋮) y selecciona "Instalar aplicación" o "Añadir a pantalla de inicio".',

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
      mystery_player_label: 'EL JUGADOR MISTERIOSO',
      mystery_player_was_label: 'EL JUGADOR MISTERIOSO ERA',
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
      pw_matches_together_toast_one: '💡 ¡{name} jugó {count} partido juntos!',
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
      bit_today: 'Puzzle de Hoy',
      bit_yest: 'Ayer',
      bit_days: 'Hace {d} días',
      bit_days_one: 'Hace {d} día',
      fee_loan: 'Cesión',
      fee_ret: 'Fin de Cesión',
      fee_free: 'Traspaso Libre',
      fee_fl: 'Libre / Cesión',
      ho_more: 'Más opciones',
      ho_data: 'Info de datos',
      ho_puz: 'Reto',
      ho_past: 'Anterior',
    },
    pt: {
      switch_to: 'English',

      // Brand & Navigation
      skip_to_main: 'Pular para o conteúdo principal',
      nav_primary_aria: 'Navegação principal',
      all_games: 'Todos os Jogos',
      home: 'Início',
      prev: 'Ant.',
      next: 'Próx.',
      puzzle: 'DESAFIO',
      back_in_time: 'Jogar Desafios Anteriores',
      played: 'Jogados',
      wins: 'Vitórias',
      win_pct: '% Vitórias',
      streak: 'Sequência',
      best_streak: 'Melhor Sequência de Vitórias',
      win_streak: 'Sequência de Vitórias',
      best_win_streak: 'Melhor Sequência de Vitórias',
      played_streak: 'Sequência Jogada',
      best_played_streak: 'Melhor Sequência Jogada',
      best_short: 'Recorde',
      streak_freezes_label: 'Proteções',
      streak_freeze_used: 'Proteção aplicada',
      streak_freeze_earned: '+1 Proteção ganha',
      streak_repaired_msg: 'Ontem recuperado',
      streak_risk_title: 'Sua sequência de {count} dias está em risco!',
      streak_risk_title_one: 'Sua sequência de {count} dia está em risco!',
      streak_risk_desc: 'Complete 1 jogo hoje antes de {resetTime}.',
      streak_risk_play_cta: 'Jogar {game}',
      streak_risk_play_fallback: 'Jogar Próximo Jogo',
      streak_risk_cta: 'Lembrar',
      streak_risk_dismiss_aria: 'Dispensar alerta de sequência',
      streak_risk_freeze_note: '{count} proteção pronta',
      streak_pill_freeze_ready: 'PROTEÇÃO PRONTA',
      streak_pill_frozen_grace: 'PROTEGIDA',
      streak_pill_repairable: 'RECUPERÁVEL',
      streak_tag_freeze_ready: 'Proteção Pronta',
      streak_tag_frozen_grace: 'Protegida',
      streak_tag_repairable: 'Recuperável',
      streak_comeback_freeze_title: 'Sua sequência de {count} dias está protegida!',
      streak_comeback_freeze_title_one: 'Sua sequência de {count} dia está protegida!',
      streak_comeback_freeze_desc:
        'Jogue 1 partida hoje antes de {resetTime} para aplicar sua Proteção de Sequência e mantê-la ativa.',
      streak_comeback_frozen_desc:
        'Ontem foi coberto por uma Proteção de Sequência. Complete 1 jogo hoje antes de {resetTime} para estender sua sequência.',
      streak_comeback_play_cta: 'Jogar Hoje para Salvar',
      streak_comeback_repair_title: 'Sua sequência de {count} dias pode ser recuperada!',
      streak_comeback_repair_title_one: 'Sua sequência de {count} dia pode ser recuperada!',
      streak_comeback_repair_desc:
        'Complete 1 desafio de ontem no arquivo antes de {resetTime} para restaurar sua sequência.',
      streak_comeback_repair_cta: 'Recuperar Desafio de Ontem',
      streak_modal_repair_prompt: 'Restaure sua sequência de {count} dias',
      streak_modal_repair_prompt_one: 'Restaure sua sequência de {count} dia',
      streak_modal_repair_cta: 'Reparar ontem',
      rem_desc_local: 'Escolha quando receber lembrete antes do reinício às {resetTime}',
      backup_section_title: 'BACKUP E RESTAURAÇÃO',
      backup_desc:
        'Salve ou transfira seu histórico, sequências, conquistas e ligas privadas entre dispositivos sem criar conta.',
      backup_copy_code: 'Copiar Código de Backup',
      backup_copied: 'Código de backup copiado!',
      backup_export_json: 'Exportar JSON',
      backup_exported_json: 'Backup baixado ({filename}).',
      backup_import_file: 'Importar JSON',
      backup_import_file_aria: 'Importar arquivo de backup JSON',
      backup_paste_placeholder: 'Cole o código PM1... ou JSON aqui',
      backup_mode_merge: 'Mesclar por data',
      backup_mode_replace: 'Substituir tudo',
      backup_restore_btn: 'Restaurar Dados',
      backup_confirm_replace:
        'Clique em "Restaurar Dados" novamente para confirmar a substituição de todos os dados locais.',
      backup_success: 'Dados restaurados ({count} registros)!',
      backup_error_empty: 'Cole um código de backup ou importe um arquivo JSON primeiro.',
      backup_error_too_large: 'Este backup é grande demais. Tente copiar um novo código.',
      backup_error_invalid_code:
        'Esse código parece incompleto ou danificado. Copie o código completo e tente novamente.',
      backup_error_invalid_json:
        'Não foi possível ler esse backup. Confira se colou o código completo ou escolheu um arquivo do Playmaker.',
      backup_error_invalid_type:
        'Formato de backup não compatível. Cole um código do Playmaker ou escolha um arquivo de backup.',
      backup_error_invalid_schema:
        'Isso não parece um backup do Playmaker. Copie um novo código nas Configurações.',
      backup_error_unsupported_version:
        'Este backup foi feito em uma versão mais recente do Playmaker. Recarregue a página e tente novamente.',
      backup_error_invalid_app:
        'Este arquivo não é um backup do Playmaker. Escolha um backup exportado do Playmaker.',
      backup_error_invalid_keys:
        'Este backup está sem o seu progresso salvo. Exporte um novo backup e tente novamente.',
      backup_error_too_many_keys:
        'Este backup tem registros demais para restaurar. Exporte um novo backup e tente novamente.',
      backup_error_disallowed_key:
        'Este backup contém dados não reconhecidos e não pode ser restaurado. Exporte um novo backup.',
      backup_error_invalid_value:
        'Alguns dados salvos neste backup estão danificados. Exporte um novo backup e tente novamente.',
      backup_error_storage_unavailable:
        'O armazenamento do navegador não está disponível. Permita dados do site ou saia do modo privado e tente novamente.',
      backup_error_storage_write_failed:
        'Não foi possível salvar o progresso restaurado. Libere espaço no navegador e tente novamente.',
      backup_error_export_code:
        'Não foi possível criar seu código de backup agora. Tente novamente.',
      backup_error_export_json:
        'Não foi possível baixar seu arquivo de backup agora. Tente novamente.',
      backup_error_file_read:
        'Não foi possível ler o arquivo selecionado. Escolha seu arquivo de backup novamente.',
      stats_backup_btn: 'Backup / Restaurar',
      stats_title: 'Estatísticas',
      stats_btn_aria: 'Ver estatísticas',
      stats_close_aria: 'Fechar estatísticas',
      stats_score_distribution: 'Distribuição de Pontuação',
      stats_clue_distribution: 'Distribuição de Dicas',
      stats_empty_state: 'Complete o desafio de hoje para ver sua distribuição de pontuação.',
      stats_missed: 'Errados',
      b_t: 'Comunidade Hoje',
      b_p: '{count} jogadores',
      b_wr: 'Taxa de Vitória',
      b_as: 'Média',
      b_rk: 'Sua Posição',
      b_ca: 'Média da Comunidade',
      b_ls: 'Estatísticas da comunidade liberadas após {min} partidas diárias.',
      settings_title: 'Configurações',
      settings_subtitle: 'PREFERÊNCIAS DE EXIBIÇÃO',
      settings_btn_aria: 'Configurações de exibição',
      settings_close_aria: 'Fechar configurações',
      settings_dark_theme_label: 'Tema Escuro',
      settings_dark_theme_desc: 'Usar visual de estádio escuro. Desative para Modo Claro.',
      settings_high_contrast_label: 'Modo Alto Contraste',
      settings_high_contrast_desc:
        'Para melhor percepção de cores. Usa laranja e azul celeste para estados e grades compartilhadas.',
      settings_dark_theme_on_announce: 'Tema escuro ativado.',
      settings_dark_theme_off_announce: 'Modo claro ativado.',
      settings_high_contrast_on_announce: 'Modo alto contraste ativado.',
      settings_high_contrast_off_announce: 'Modo alto contraste desativado.',
      sfx_label: 'Efeitos Sonoros',
      sfx_desc: 'Sons e vibração.',
      sfx_on: 'Som ativado.',
      sfx_off: 'Som desativado.',
      rem_sub: 'LEMBRETES DIÁRIOS',
      rem_lbl: 'Horário do Lembrete Diário',
      rem_desc: 'Escolha quando receber lembrete antes do reinício às 00:00 UTC',
      rem_ics: 'Baixar .ics',
      rem_cta: 'Definir Lembrete Diário',
      rem_push_lbl: 'Notificações Push',
      rem_cal_or: 'Ou adicione à agenda:',
      rem_push_active_short: 'Push · {time}',
      rem_push_saving: 'Salvando {time}...',
      rem_push_retry: 'Tentar novamente',
      rem_push_err_offline: 'Offline. Reconecte e tente novamente.',
      rem_push_err_api: 'O servidor não salvou o horário. Tente novamente.',
      rem_push_err_network: 'Falha na conexão. Tente novamente.',
      rem_push_err_missing_sub: 'Inscrição expirada. Tente novamente ou reative o push.',
      rem_push_err_generic: 'Não foi possível salvar o alerta push. Tente novamente.',
      feedback: 'Feedback',
      share: 'Compartilhar',
      copy_btn: 'COPIAR',
      img_btn: 'IMAGEM',
      img_wait: 'CRIANDO...',
      img_saved: 'SALVO!',
      img_ok: 'PNG salvo!',
      img_err: 'Erro ao gerar PNG.',
      load_err: 'Não foi possível carregar. Verifique sua conexão.',
      copied_toast: 'Resultado copiado para a área de transferência! 📋',
      copy_failed_toast: 'Não foi possível copiar automaticamente. Copie abaixo.',
      manual_copy_prompt: 'Copie seu resultado manualmente:',
      share_card_permalink: 'SEU CARD · #{num} LINK FIXO',
      share_card_league_permalink: '{league} · #{num} LINK FIXO',
      puzzle_pill: 'Desafio #{num}',

      // Game Names
      game_top_transfers: 'Top Transferências',
      game_transfer_destination: 'Destino da Transferência',
      game_top_scorers: 'Artilheiros',
      game_club_connect: 'Conexão de Clubes',
      game_player_chain: 'Cadeia de Jogadores',
      game_played_with: 'Jogou Com',
      game_passport_fc: 'Passaporte FC',
      game_this_and_that: 'Isso e Aquilo',
      game_anyone_but: 'Qualquer Um Menos',
      game_linem_up: 'Escalação Histórica',
      game_teammates: 'Companheiros',
      game_more_or_less: 'Mais ou Menos',

      // More Daily Challenges suggestions
      more_daily_challenges: 'MAIS DESAFIOS DIÁRIOS',
      tagline_top_transfers: 'Adivinhe as contratações recordes',
      tagline_transfer_destination: 'Adivinhe a trajetória de um jogador',
      tagline_top_scorers: 'Nomeie os maiores artilheiros',
      tagline_club_connect: '5 jogadores, 1 clube contratou todos',
      tagline_player_chain: 'Conecte clubes consecutivos via companheiros',
      tagline_played_with: '5 companheiros revelados por jogos juntos',
      tagline_passport_fc: 'Colecione carimbos de nacionalidade para um clube',
      tagline_this_and_that: 'Nomeie jogadores que cumprem AMBAS as regras',
      tagline_anyone_but: 'Trivia inversa: chute qualquer um menos o craque',
      tagline_linem_up: 'Adivinhe os titulares ocultos de jogos históricos',
      tagline_teammates: 'Nomeie 10 companheiros do craque do dia por fotos',
      tagline_more_or_less: 'Compare estatísticas de carreira em 10 rodadas',
      badge_new: 'NOVO ✨',
      badge_solved: 'RESOLVIDO ✅',
      badge_partial: 'PARCIAL ⚡',
      badge_failed: 'PERDIDO ❌',
      badge_in_progress: 'EM ANDAMENTO ⏳',
      back_to_playmaker: '← Voltar ao Playmaker',

      // Common Gameplay
      lives: 'Vidas',
      guessed: 'Acertos',
      guess: 'CHUTAR',
      submit: 'ENVIAR',
      give_up: 'Desistir',
      give_up_confirm:
        'Tem certeza de que deseja desistir desta partida? Sua pontuação atual será registrada.',
      skip: 'Pular',
      hint: 'Dica',
      hints: 'Dicas',
      var_review: 'Revisar VAR',
      label_guess_player: 'Adivinhar jogador',
      label_guess_club: 'Adivinhar clube',
      clear_search_aria: 'Limpar busca',
      listbox_matching_players: 'Jogadores correspondentes',
      listbox_matching_clubs: 'Clubes correspondentes',
      results_available_one: '1 resultado disponível',
      results_available_many: '{count} resultados disponíveis',
      no_matches: 'Nenhum jogador encontrado',
      no_matches_club: 'Nenhum clube encontrado',
      badge_already_used: 'Já Usado',
      catalog_error_players: 'Não foi possível carregar os jogadores. Verifique sua conexão.',
      catalog_error_clubs: 'Não foi possível carregar os clubes. Verifique sua conexão.',
      catalog_retry: 'Tentar novamente',
      catalog_partial_offline: 'Offline — mostrando resultados em cache.',
      catalog_submit_error_players:
        'Não foi possível verificar o jogador — problema de conexão. Tente novamente.',
      catalog_submit_error_clubs:
        'Não foi possível verificar o clube — problema de conexão. Tente novamente.',

      // Toasts & Messages
      toast_already_guessed: '"{name}" já foi escolhido!',
      toast_invalid_selection: 'Selecione uma opção da lista suspensa.',
      toast_life_added: '+1 Vida! ❤️',
      toast_hint_revealed: 'Dica revelada! 💡',

      // Top-10 Shared Engine & Mode Labels
      puzzle_badge_current: 'DESAFIO #{num}',
      puzzle_badge_past: 'DESAFIO #{num} — ANTERIOR',
      top10_give_up_title: 'DESISTIR?',
      top10_give_up_msg: 'Tem certeza de que deseja desistir e revelar todas as respostas?',
      top10_give_up_confirm: 'DESISTIR',
      top10_give_up_cancel: 'CONTINUAR JOGANDO',
      top10_reveal_player_title: 'REVELAR JOGADOR?',
      top10_reveal_player_msg: 'Tem certeza de que deseja revelar este jogador?',
      top10_reveal_player_confirm: 'REVELAR',
      top10_reveal_player_cancel: 'CANCELAR',
      top10_correct_title: 'ACERTOU!',
      top10_correct_msg: '{name} está na lista!',
      top10_incorrect_title: 'ERROU!',
      top10_incorrect_msg: '{name} não está na lista. Perdeu 1 vida.',
      top10_var_overruled_msg: 'VAR corrigiu: {player} inserido em #{rank}!',
      top10_var_dropped_suffix: ' ({dropped} saiu do top {max})',
      top10_completed_title: 'COMPLETOU',
      top10_solid_effort_title: 'BOM DESEMPENHO!',
      top10_game_over_title: 'FIM DE JOGO',
      top10_already_completed_msg: 'Você já completou este desafio.',
      top10_already_played_msg: 'Você já jogou este desafio. Placar final: {score} / {total}.',
      top_transfers_club_title: 'Contratações Recordes do Clube',
      top_transfers_club_label: 'CONTRATAÇÕES RECORDES DE',
      top_transfers_nat_title: 'Transferências Recordes por Nacionalidade',
      top_transfers_nat_label: 'TRANSFERÊNCIAS MAIS CARAS DE',
      top_transfers_th_transfer: 'Transferência',

      // Modal & Outcomes
      outcome_win_title: 'COMPLETOU!',
      outcome_perfect_title: 'CRAQUE!',
      outcome_partial_title: 'NA RAÇA!',
      outcome_loss_title: 'FIM DE JOGO',
      outcome_lineups_completed: 'ESCALAÇÕES COMPLETAS!',
      outcome_match_completed: 'PARTIDA ENCERRADA',
      outcome_solid_effort: 'BOM DESEMPENHO!',
      outcome_partial_default_msg:
        'Você chegou ao apito final! Placar: {score}/{maxScore}. Excelente persistência.',
      outcome_loss_default_msg: 'Sem vidas! Mais sorte amanhã.',
      outcome_solved: 'Acertos',
      outcome_missed: 'Erros',
      outcome_revealed: 'Revelados',
      next_puzzle_in: 'Próximo desafio em',
      score: 'Placar',
      post_game_completed: 'Jogo Concluído',
      view_results_share: 'Ver Resultado e Compartilhar',
      daily_progress_played: '{completed} / {total} JOGADOS HOJE',
      daily_progress_completed: '{completed} / {total} CONCLUÍDOS',
      daily_reset_in: 'PRÓXIMO REINÍCIO EM',
      rollover_title: 'O novo desafio de hoje está no ar!',
      rollover_desc: 'Atualize para jogar o desafio diário de hoje.',
      rollover_cta: 'Jogar o de Hoje',
      rollover_dismiss: 'Fechar',
      play_next_game: 'PRÓXIMO: {game}',
      resume_next_game: 'CONTINUAR: {game}',
      daily_left_count: 'FALTAM {count}',
      daily_left_one: 'FALTA 1',
      daily_all_done_cta: 'TUDO PRONTO — VOLTAR AO HUB',
      modal_share_daily_scorecard_btn: 'COMPARTILHAR PLACAR DIÁRIO',
      modal_back_to_hub_cta: 'VOLTAR AO HUB',
      league_pack_progress_played: '{league} · {completed} / {total} JOGADOS',
      league_pack_progress_label: 'PROGRESSO DO PACOTE',
      league_pack_complete: '{league} · PACOTE COMPLETO',
      league_play_next: 'PRÓXIMO: {league} #{num}',
      league_back_to_hub: 'VOLTAR AO HUB {league}',
      league_play_daily_puzzle: 'JOGAR DESAFIO DIÁRIO',
      daily_streak_pill: 'SEQUÊNCIA DE {count} DIAS',
      daily_streak_pill_one: 'SEQUÊNCIA DE 1 DIA',
      daily_share_scorecard_btn: 'COMPARTILHAR PLACAR',
      daily_scorecard_title: 'Placar Diário Playmaker',
      daily_scorecard_completed: '{completed}/{total} Concluídos',
      daily_scorecard_streak: 'Sequência de {count} dias no Arcade',
      daily_scorecard_streak_one: 'Sequência de 1 dia no Arcade',
      daily_scorecard_copied: 'Placar diário copiado! 📋',

      // Lobby Filters & Format Cues
      lobby_filter_categories_aria: 'Categorias de desafios',
      lobby_cat_all: 'Todos',
      lobby_cat_transfers: 'Transferências',
      lobby_cat_connections: 'Conexões',
      lobby_cat_records: 'Stats e Escalações',
      lobby_cat_logic: 'Critérios e Lógica',
      lobby_cat_two_player: '2 Jogadores',
      lobby_cat_open_challenge: 'Desafio Aberto',
      lobby_unplayed_only: 'Só não jogados',
      lobby_showing_count: 'Mostrando {shown} de {total}',
      lobby_empty_title: 'Nenhum desafio corresponde a estes filtros.',
      lobby_empty_subtitle: 'Você completou todos os desafios desta seleção.',
      lobby_reset_filters: 'Limpar filtros',
      lobby_lives_many: '{count} vidas',
      lobby_lives_one: '1 vida',

      // Share Card Titles & Descriptions
      share_challenge: 'Consegue bater minha pontuação?',
      challenge_banner_aria: 'Desafio de amigo',
      challenge_dismiss_aria: 'Dispensar desafio',
      challenge_banner_named: '{name} desafiou você · {stats}',
      challenge_banner_anon: 'Desafio de Amigo · {stats}',
      ch_beat: 'Supere {stats}',
      ch_miss_cta: 'Errou — acerte para vencer',
      ch_clues: '{score}/{maxScore} dicas',
      ch_inv_aria: 'Link de desafio inválido',
      ch_inv_msg: 'Este link de desafio é inválido ou expirou — jogue o desafio de hoje solo!',
      challenge_h2h_win: 'VOCÊ VENCEU O DESAFIO!',
      challenge_h2h_win_named: 'VOCÊ VENCEU {name}!',
      challenge_h2h_tie: 'EMPATE!',
      challenge_h2h_loss: 'O DESAFIANTE VENCEU!',
      challenge_h2h_loss_named: '{name} VENCEU!',
      challenge_you: 'Você',
      challenge_friend: 'Amigo',
      challenge_back_btn: 'Desafiar de Volta',
      challenge_h2h_image_btn: 'Compartilhar Imagem',
      oc_title: 'Desafio Aberto',
      oc_share_image: 'Compartilhar Imagem',
      png_preview_open_aria: 'Cartão PNG Pronto: Abrir pré-visualização',
      png_preview_title: 'SEU CARTÃO PARA COMPARTILHAR',
      png_preview_loading: 'Gerando cartão PNG…',
      png_save_btn: 'SALVAR PNG',
      png_share_btn: 'COMPARTILHAR IMAGEM',
      png_preview_close: 'Fechar pré-visualização PNG',
      lb_share_copied: 'Posição copiada! Compartilhe com amigos.',
      lb_invite_copied: 'Link de convite copiado! Envie para seus amigos.',
      lb_share_error: 'Não foi possível copiar agora. Tente novamente.',
      lb_png_error: 'Não foi possível criar o cartão PNG agora.',
      lb_png_saved: 'Cartão PNG salvo!',
      lb_png_creating: 'Criando...',
      lb_share_rank: 'Compartilhar Posição',
      lb_share_wa_aria: 'WhatsApp: Compartilhar sua posição',
      lb_share_png: 'Cartão PNG',
      lb_share_png_aria: 'Baixar ou compartilhar imagem 1080x1080 da sua posição',
      lb_invite_friends: 'Convidar Amigos',
      lb_share_group_aria: 'Ações de compartilhamento e convite',
      lb_title_daily: 'CLASSIFICAÇÃO DIÁRIA',
      lb_title_weekly: 'CLASSIFICAÇÃO SEMANAL',
      lb_subtitle_daily: 'Pontuação normalizada combinada nos 12 jogos diários (máx. 1.200 pts)',
      lb_subtitle_weekly: 'Pontuação normalizada acumulada dos últimos 7 dias',
      lb_scope_switcher_aria: 'Seletor de liga',
      lb_add_league_btn: '+ Liga',
      lb_loading: 'Carregando classificação...',
      lb_offline_error: 'Não foi possível carregar a classificação global agora.',
      lb_retry_btn: 'Tentar novamente',
      lb_join_cta: 'Entrar na Classificação',
      lb_view_full: 'Ver Classificação',
      lb_join_prompt: 'Escolha um apelido para publicar sua pontuação global sem cadastro.',
      lb_deeplink_modal_title: 'CONVITE PARA LIGA',
      lb_deeplink_heading: 'Entrar na Liga Privada',
      lb_confirm_join_btn: 'Entrar na Liga',
      oc_rematch_coalesced_same_puzzle: 'Rodada 2 já iniciada — você entrou no placar!',
      oc_rematch_coalesced_other_puzzle: 'Rodada 2 em outro desafio — abrindo!',
      oc_next_round_not_found: 'A próxima rodada não está mais disponível.',
      oc_next_round_network_error: 'Não foi possível carregar. Verifique sua conexão.',
      challenge_name_label: 'Seu nome',
      challenge_name_placeholder: 'Opcional (máx. 16)',

      // Teammates Game
      teammates_title: 'COMPANHEIROS',
      teammates_subtitle: 'Nomeie 10 Companheiros do Craque do Dia',
      teammates_who_is: 'Quem é este companheiro?',
      teammates_round_of: 'Rodada {round}/10',
      teammates_peak_value: 'Pico: €{val}M',
      teammates_hint_btn: 'Dica: Clubes em Comum',
      teammates_hint_nat_btn: 'Dica: Nacionalidade',
      teammates_nat_hint_toast: 'Nacionalidade: {nat} 💡',
      teammates_shared_clubs: 'Clube(s) em Comum',
      teammates_matches_together: '{count} jogos juntos',
      teammates_matches_together_one: '{count} jogo juntos',
      teammates_name_btn: 'ENVIAR',
      teammates_skip_btn: 'PULAR',
      teammates_guessed_badge: 'Acertou',
      teammates_skipped_badge: 'Pulou',
      teammates_breakdown_title: 'RESUMO DAS RODADAS',
      teammates_wrong_guess: 'Não é {name} — tente novamente ou use uma dica!',
      teammates_skipped_toast: 'Pulou — era {name}',
      teammates_correct_toast: 'Acertou! É {name} ⚽',
      teammates_player_portrait_alt: 'Foto do jogador',
      teammates_teammate_num_alt: 'Companheiro #{num}',
      teammates_round_title: 'Rodada {round}',

      // More or Less Game
      mol_title: 'MAIS OU MENOS',
      mol_subtitle: 'Compare Estatísticas Verificadas em 10 Rodadas',
      mol_anchor_badge: 'REFERÊNCIA',
      mol_challenger_badge: 'DESAFIANTE',
      mol_more_btn: 'MAIS',
      mol_less_btn: 'MENOS',
      mol_round_of: 'Rodada {round}/{total}',
      mol_score_of: 'Placar: {score}/{total}',
      mol_prompt:
        '{challenger} tem MAIS ou MENOS {challengerStat} do que {anchor} tem de {anchorStat} ({anchorVal})?',
      mol_kbd_hint: 'Teclado: ↑ / M para Mais · ↓ / L para Menos',
      mol_correct_toast: 'Acertou! {name} tem {val} {stat} ✅',
      mol_wrong_toast: 'Errou! {name} tem {val} {stat} — perdeu 1 vida',
      mol_win_msg: 'Você venceu a sequência de {total} rodadas com {lives} vidas restantes!',
      mol_partial_msg: 'Você completou as {total} rodadas com {score}/{total} acertos!',
      mol_loss_msg: 'Sem vidas na Rodada {round}! Placar final: {score}/{total}.',
      mol_surrender_title: 'DESISTIU',
      mol_surrender_msg: 'Você encerrou antes do fim. Placar final: {score}/{total}.',
      mol_surrender_zero_msg: 'Você desistiu antes de chutar. Placar final: 0/{total}.',
      mol_breakdown_title: 'RESUMO DAS RODADAS',
      mol_stat_club_goals: 'Gols por Clubes',
      mol_stat_club_appearances: 'Jogos por Clubes',
      mol_stat_club_assists: 'Assistências por Clubes',
      mol_stat_international_caps: 'Jogos pela Seleção',
      mol_stat_international_goals: 'Gols pela Seleção',
      mol_stat_overall_total_appearances: 'Jogos na Carreira',
      mol_stat_overall_total_goals: 'Gols na Carreira',

      // Passport FC Summary Breakdown & Difficulty Tiers
      passport_eligible_players: '{count} Jogadores Válidos',
      passport_solved_player: 'Acertou: {player}',
      passport_skipped: 'Pulado',
      passport_unfinished: 'Incompleto',
      passport_view_all_qualifying: 'Ver todos os {count} jogadores válidos',
      passport_difficulty_easy: 'Fácil',
      passport_difficulty_medium: 'Médio',
      passport_difficulty_hard: 'Difícil',
      passport_difficulty_unicorn: 'O Unicórnio',
      passport_modal_win_title: 'PASSAPORTE COMPLETO!',
      passport_modal_partial_title: 'PASSAPORTE SUPERADO!',
      passport_modal_loss_title: 'SEM VIDAS!',
      passport_modal_surrender_title: 'DESISTIU',
      passport_modal_win_msg: 'Espetacular! Você dominou a escada de nacionalidades de {club}.',
      passport_modal_partial_msg:
        'Passaporte superado! Você completou {score} de {total} carimbos de {club}.',
      passport_modal_loss_msg: 'Quase! Você completou {score} de {total} etapas de {club}.',
      passport_modal_surrender_msg: 'Você encerrou cedo com {score} de {total} etapas de {club}.',

      // Cookie Consent & Privacy
      cookie_consent_title: 'PREFERÊNCIAS DE COOKIES',
      cookie_consent_msg: 'Usamos cookies para estatísticas de jogo.',
      cookie_consent_accept: 'ACEITAR TODOS',
      cookie_consent_decline: 'RECUSAR',
      cookie_privacy_link: 'Política de Privacidade',
      cookie_terms_link: 'Termos',
      toast_consent_saved: 'Preferências de cookies salvas! 🍪',

      // Accessible Attributes & Tooltips
      feedback_email_placeholder: 'seu@email.com',
      feedback_modal_title_puzzle: 'REPORTAR PROBLEMA DO DESAFIO',
      feedback_modal_title_general: 'ENVIAR FEEDBACK',
      feedback_modal_subtitle: 'Encontrou um erro ou tem uma sugestão? Conte para nós!',
      feedback_category_label: 'Categoria',
      feedback_cat_wrong_answer: 'Resposta Errada / Faltando',
      feedback_cat_data_error: 'Erro de Dados de Jogador / Transferência',
      feedback_cat_bug_report: 'Relatar Bug',
      feedback_cat_suggestion: 'Sugestão',
      feedback_cat_general_contact: 'Contato Geral',
      feedback_message_label: 'Sua Mensagem',
      feedback_message_placeholder: 'Descreva o jogador faltando, clube incorreto ou bug...',
      feedback_email_label: 'E-mail (Opcional)',
      feedback_submit_btn: 'ENVIAR RELATO',
      feedback_submitting_btn: 'ENVIANDO...',
      feedback_report_issue_link: 'Reportar Problema',
      feedback_report_bug_link: 'Relatar um Bug',
      feedback_contact_link: 'Fale Conosco',
      feedback_preview_notice:
        'Modo prévia: os relatos só são enviados à planilha oficial em playmaker.best.',
      feedback_archive_badge: 'Arquivo',
      feedback_guess_label: 'Palpite',
      var_replay_alt: 'Replay do VAR',
      pwa_close_label: 'Fechar',
      pwa_icon_alt: 'Ícone do Playmaker',
      pwa_install_label: 'Instalar App',
      pwa_dismiss_label: 'Dispensar aviso',
      switch_to_en_title: 'Mudar para Inglês',
      switch_to_es_title: 'Mudar para Espanhol',
      switch_to_pt_title: 'Mudar para Português',
      card_hint_title: 'Revelar dica de nacionalidade e posição',
      card_hint_aria: 'Revelar dica do card #{num}',
      card_reveal_title: 'Revelar este jogador',
      card_reveal_aria: 'Revelar jogador #{num}',
      slot_hint_title: 'Revelar dica para esta vaga',
      slot_hint_aria: 'Revelar dica para {label} vaga #{num}',
      feedback_close_aria: 'Fechar feedback',
      modal_close_aria: 'Fechar janela de resultado',
      row_hint_aria: 'Revelar todas as dicas da linha #{num}',
      row_reveal_aria: 'Revelar jogador da linha #{num}',
      step_reveal_aria: 'Revelar esta etapa (custa 1 vida)',
      starter_hint_aria: 'Dica para {team} {zone} #{num}',
      starter_hint_aria_no_num: 'Dica para {team} {zone} titular {index}',
      club_connect_hint_aria: 'Dica para {name} (Jogador #{num})',
      club_connect_hint_aria_locked: 'Dica para Jogador #{num}',
      reveal_matches_btn: 'Revelar Jogos',
      reveal_matches_aria: 'Revelar jogos de {name} (Dica #{num})',

      // Screen-Reader Live-Region Announcements (WCAG 2.2 4.1.3)
      a11y_lives_remaining_one: '1 vida restante',
      a11y_lives_remaining_many: '{count} vidas restantes',
      a11y_lives_none: 'Nenhuma vida restante',
      a11y_var_available: 'Botão de apelação ao VAR disponível.',
      a11y_var_final: 'Última vida. Revisar VAR ou Encerrar partida.',
      a11y_var_started: 'Revisão do VAR iniciada para {guess}.',
      a11y_var_accepted: 'VAR corrigiu: apelação aceita. {reason}',
      a11y_var_rejected: 'VAR confirmou: decisão mantida. {reason}',
      a11y_var_error: 'VAR indisponível. {reason}',
      a11y_modal_score: 'Placar final {score} de {maxScore}.',
      a11y_hint_revealed: 'Dica revelada: {details}',
      a11y_player_revealed: 'Jogador revelado: {name}',
      a11y_step_revealed: 'Etapa revelada: {name}',

      // VAR Review Modal & Feedback
      var_check_btn: 'Revisar VAR',
      var_end_btn: 'Encerrar Partida',
      var_check_for_aria: 'Revisar VAR para {guess}',
      var_left_badge: '{count} restantes',
      var_in_review_badge: '1 em revisão',
      var_already_reviewed: '"{guess}" já foi revisado pelo VAR!',
      var_no_checks_left: 'Sem revisões do VAR restantes nesta partida!',
      var_official_review: 'REVISÃO OFICIAL DO VAR',
      var_check_in_progress: 'REVISÃO DO VAR EM ANDAMENTO',
      var_appealing: 'Apelando:',
      var_room_live: 'CABINE DO VAR / AO VIVO',
      var_loading_replay: 'CARREGANDO REPLAY...',
      var_status_connecting: 'CONECTANDO COM A ARBITRAGEM...',
      var_status_analyzing: 'ANALISANDO REPLAY MULTIÂNGULO...',
      var_status_archive: 'CONSULTANDO ARQUIVO OFICIAL...',
      var_status_pending: 'DECISÃO PENDENTE...',
      var_continue_match: 'CONTINUAR PARTIDA',
      var_close_btn: 'FECHAR',
      var_retry_btn: 'TENTAR VAR NOVAMENTE',
      var_overruled_title: 'DECISÃO REVERTIDA! ⚽',
      var_appeal_upheld: 'APELAÇÃO ACEITA — DECISÃO REVERTIDA',
      var_criteria_met: 'Critérios confirmados nos registros oficiais.',
      var_token_refunded: '✓ FICHA DEVOLVIDA (1 VAR DISPONÍVEL • {used}/{max} USADOS)',
      var_max_reviews_reached: '✓ LIMITE DE 3 REVISÕES VAR ATINGIDO (0 RESTANTES)',
      var_unavailable_title: 'VAR INDISPONÍVEL',
      var_paused_replay: 'PAUSADO • REPLAY',
      var_signal_interrupted: 'SINAL INTERROMPIDO',
      var_technical_error: 'ERRO TÉCNICO — FICHA RESTAURADA',
      var_rate_limit_title: 'CABINE DO VAR OCUPADA',
      var_rate_limit_heading: 'LIMITE ATINGIDO — FICHA RESTAURADA',
      var_daily_limit_heading: 'LIMITE DIÁRIO ATINGIDO',
      var_rate_limit_window_reason:
        'Muitas apelações ao VAR no momento. Aguarde um instante e tente novamente.',
      var_rate_limit_daily_reason: 'Limite diário do VAR atingido. Tente novamente amanhã.',
      var_retry_countdown_btn: 'TENTAR EM {sec}s',
      var_token_preserved: '1 FICHA DE VAR PRESERVADA PARA NOVA TENTATIVA',
      var_invalid_response: 'O serviço do VAR retornou resposta inválida. Ficha restaurada.',
      var_timeout_error: 'Tempo esgotado no servidor do VAR. Ficha restaurada.',
      var_timeout_default: 'Tempo esgotado no servidor do VAR. Sua ficha foi restaurada.',
      var_connection_error: 'Sem conexão com o servidor do VAR. Ficha restaurada.',
      var_decision_stands_title: 'DECISÃO MANTIDA ❌',
      var_challenge_failed: 'APELAÇÃO AO VAR REJEITADA',
      var_challenge_failed_default: 'A apelação ao VAR falhou e a decisão foi mantida.',

      // PWA Install Banner & iOS Sheet
      pwa_ios_title: 'Instalar Playmaker',
      pwa_ios_desc: 'Instale este app no seu iPhone ou iPad para jogar em tela cheia:',
      pwa_ios_step1_pre: 'Toque no botão',
      pwa_ios_step1_share: 'Compartilhar',
      pwa_ios_step1_post: '{icon} na barra do Safari',
      pwa_ios_step2_pre: 'Role para baixo e toque em',
      pwa_ios_step2_add: 'Adicionar à Tela de Início',
      pwa_ios_done: 'Entendi!',
      pwa_badge_app: 'App',
      pwa_banner_desc: 'Instale para quizzes diários instantâneos e sequências!',
      pwa_install_btn: 'Instalar',
      pwa_fallback_guidance:
        'Toque no menu do navegador (⋮) e selecione "Instalar aplicativo" ou "Adicionar à tela inicial".',

      // Extracted Game Engine Dynamic Copy
      top_transfers_win_title: 'CRAQUE DAS TRANSFERÊNCIAS',
      top_transfers_win_msg: 'Incrível! Você completou o ranking de transferências sem erro.',
      top_transfers_partial_msg:
        'Belo esforço! Você completou o quadro e acertou {score} de {total} transferências recordes.',
      top_transfers_loss_msg: 'Você acertou {score} de {total} transferências recordes.',
      top_scorers_win_title: 'CHUTEIRA DE OURO',
      top_scorers_win_msg: 'Incrível! Você completou a tabela de artilheiros perfeitamente.',
      top_scorers_partial_msg:
        'Fim de jogo! Você completou o quadro e acertou {score} de {total} artilheiros.',
      top_scorers_loss_msg: 'Você acertou {score} de {total} artilheiros.',
      top_scorers_mob_goals: '({goals} gols)',
      this_and_that_locked_player: 'Jogador Bloqueado',

      td_give_up_msg: 'Tem certeza de que deseja desistir e revelar toda a trajetória?',
      td_reveal_step_title: 'REVELAR ETAPA?',
      td_reveal_step_msg:
        'Tem certeza de que deseja revelar o clube anterior desta etapa? Contará como erro.',
      td_career_solved_title: 'TRAJETÓRIA COMPLETA!',
      td_career_survived_title: 'TRAJETÓRIA SUPERADA!',
      td_season_label: 'Temporada: {year}',
      td_from_label: 'DE',
      td_to_label: 'PARA',
      td_initial_step_label: 'ADIVINHE O DESTINO DA ETAPA 1',
      td_guess_club_before: 'ADIVINHE O CLUBE ANTES DE {club}',
      td_correct_club_msg: '{club} está correto!',
      td_incorrect_club_msg: '{club} não é o clube anterior. Perdeu 1 vida.',
      td_win_msg: 'Brilhante! Você acertou toda a trajetória de transferências.',
      td_partial_msg:
        'Bom desempenho! Você percorreu toda a carreira com {score} de {total} clubes.',
      td_loss_msg: 'Você não conseguiu acertar toda a trajetória.',

      cc_give_up_msg: 'Tem certeza de que deseja desistir e revelar a resposta?',
      cc_wrong_club_title: 'CLUBE ERRADO!',
      cc_wrong_club_msg: 'Não é {club}. Aqui está mais um jogador de dica.',
      cc_mystery_club_label: 'O CLUBE MISTERIOSO',
      cc_mystery_club_was_label: 'O CLUBE MISTERIOSO ERA',
      mystery_player_label: 'O JOGADOR MISTERIOSO',
      mystery_player_was_label: 'O JOGADOR MISTERIOSO ERA',
      cc_one_card: '1 carta',
      cc_many_cards: '{count} cartas',
      cc_connected_title: 'CONECTADO!',
      cc_win_first_msg: 'Inacreditável! Você descobriu {club} com apenas um jogador!',
      cc_win_final_msg: 'No último lance! Você conectou todos os jogadores ao {club}!',
      cc_win_reveals_msg: 'Brilhante! Você conectou todos ao {club} após {score} revelações!',
      cc_loss_msg: 'O clube misterioso de hoje era {club}. Mais sorte amanhã!',
      cc_loss_msg_league: 'O clube misterioso era {club}. Pronto para o próximo desafio!',

      pc_give_up_msg:
        'Tem certeza de que deseja desistir? O jogador misterioso e a cadeia completa serão revelados.',
      pc_instant_win_title: 'VITÓRIA INSTANTÂNEA!',
      pc_instant_win_toast_title: '⭐️ VITÓRIA INSTANTÂNEA! ⭐️',
      pc_instant_win_toast_msg: 'Você acertou o Jogador do Dia ({player}) de primeira!',
      pc_step_solved_title: 'ETAPA RESOLVIDA!',
      pc_step_solved_msg: '{player} cumpre todos os critérios ativos!',
      pc_wrong_guess_title: 'PALPITE ERRADO',
      pc_wrong_guess_msg: '{player} não jogou por {clubs}. Perdeu 1 vida.',
      pc_var_overruled_msg: 'VAR corrigiu: Etapa {step} resolvida com "{player}"!',
      pc_skipped_step_toast: 'Etapa {step} pulada. Próximo critério desbloqueado!',
      pc_current_step: 'ETAPA ATUAL {step}',
      pc_active_badge: 'ATIVA',
      pc_must_have_played: 'Deve ter jogado por todos os {count} clubes / seleções:',
      pc_badge_solved: 'RESOLVIDA',
      pc_badge_instant_win: 'VITÓRIA INSTANTÂNEA ⭐️',
      pc_badge_skipped: 'PULADA',
      pc_step_club: 'Etapa {step}: + {club}',
      pc_clubs_label: 'Clubes:',
      pc_step_locked: 'Etapa {step} — Bloqueada',
      pc_complete_prev_step: 'Complete a Etapa {step} para revelar o próximo critério',
      pc_step_criteria_label: 'CRITÉRIO DA ETAPA {step} — NOMEIE QUEM JOGOU POR:',
      pc_chain_completed_title: 'CADEIA COMPLETA!',
      pc_chain_survived_title: 'CADEIA SUPERADA!',
      pc_instant_win_modal_msg:
        'Conhecimento absurdo! Você identificou {player} diretamente e quebrou a cadeia.',
      pc_win_modal_msg: 'Aula! Você conectou cada clube da cadeia para revelar {player}.',
      pc_partial_modal_msg: 'Você chegou até {player}! Resolveu {score} de {total} elos da cadeia.',
      pc_loss_modal_msg:
        'Que pena! O jogador misterioso de hoje era {player}. Confira a cadeia completa abaixo!',
      pc_loss_modal_msg_league:
        'Que pena! O jogador misterioso era {player}. Confira a cadeia completa abaixo!',

      pf_give_up_msg: 'Tem certeza de que deseja desistir? Todas as respostas serão reveladas.',
      pf_stamp_upper: 'CARIMBO #{num}',
      pf_stamp_title: 'Carimbo #{num}',
      pf_unicorn_stamp: 'O Carimbo Unicórnio',
      pf_locked_upper: 'BLOQUEADO',
      pf_locked_label: 'Bloqueado',
      pf_complete_prev_stamp: 'Complete o Carimbo #{num} para revelar o destino',
      pf_only_one_unicorn: 'Apenas 1 Unicórnio Válido!',
      pf_qualifying_players: '{count} Jogadores Válidos',
      pf_in_progress: 'Em Andamento',
      pf_total_qualifying: '{count} válidos no total',
      pf_your_answer: 'Sua resposta:',
      pf_valid_label: 'Válido:',
      pf_player_not_recognized: 'Jogador não reconhecido. Selecione na lista.',
      pf_already_guessed_player: 'Você já escolheu {player}!',
      pf_incorrect_guess_title: 'PALPITE ERRADO',
      pf_stamp_collected_title: 'CARIMBO COLETADO!',
      pf_stamp_collected_msg: '{player} jogou por {club} e {nat}!',
      pf_incorrect_guess_msg: '{player} não representou {club} com {nat}. Perdeu 1 vida.',
      pf_var_overruled_msg: 'VAR corrigiu: carimbo de {nat} desbloqueado com "{player}"!',
      pf_skip_stamp_title: 'PULAR ESTE CARIMBO?',
      pf_skip_stamp_msg: 'Pular este carimbo de nacionalidade e avançar ao próximo país?',
      pf_skip_stamp_confirm: 'PULAR CARIMBO',
      pf_keep_trying: 'CONTINUAR TENTANDO',
      pf_stamp_skipped: 'Carimbo pulado.',
      pf_share_step: 'Etapa {num}',

      pw_give_up_msg: 'Tem certeza de que deseja desistir? O jogador misterioso será revelado.',
      pw_matches_together_toast: '💡 {name} jogou {count} partidas junto!',
      pw_matches_together_toast_one: '💡 {name} jogou {count} partida junto!',
      pw_clue_1: 'DICA 1 · 20º MAIS FREQUENTE 🔥',
      pw_clue_2: 'DICA 2 · 10º MAIS FREQUENTE 🧠',
      pw_clue_3: 'DICA 3 · 5º MAIS FREQUENTE ⚡',
      pw_clue_4: 'DICA 4 · 2º MAIS FREQUENTE 🎯',
      pw_clue_5: 'DICA 5 · #1 MAIS FREQUENTE 🎁',
      pw_clue_fallback: 'DICA {num}',
      pw_matches_label: 'Jogos',
      pw_reveal_matches_title: 'Revelar jogos juntos',
      pw_reveals_after: 'Revela após erro ou pulo',
      pw_already_guessed_err: 'Você já chutou este jogador!',
      pw_brilliant_title: 'BRILHANTE!',
      pw_mystery_player_match: '{player} é o jogador misterioso de hoje!',
      pw_not_mystery_player: '{player} não é o jogador misterioso do dia!',
      pw_all_clues_revealed: 'Todas as 5 dicas de companheiros já foram reveladas!',
      pw_skip_clue_title: 'PULAR DICA?',
      pw_skip_clue_msg: 'Deseja revelar a Dica {num} sem enviar um palpite?',
      pw_skip_clue_confirm: 'PULAR DICA',
      pw_keep_guessing: 'CONTINUAR CHUTANDO',
      pw_clue_revealed_toast: 'Dica {num} revelada!',
      pw_magnificent_title: 'MAGNÍFICO!',
      pw_deduced_in_clues: 'Você descobriu {player} em {count} dica(s)!',
      pw_loss_tomorrow: 'O jogador misterioso era {player}. Mais sorte amanhã!',
      pw_loss_league: 'O jogador misterioso era {player}. Pronto para o próximo desafio!',
      pw_deduced_restore: 'Você descobriu {player}!',
      pw_loss_restore: 'O jogador misterioso era {player}.',

      // Rarity Scoring
      rarity_score: 'Raridade',
      rarity_rarest_pick: 'Escolha Mais Rara',
      rarity_tooltip: 'Menor é mais raro (1–99 por acerto, +100 por vaga perdida)',
      rarity_tooltip_live:
        'Menor é mais raro (1%–99% dos jogadores de hoje por acerto, +100 por vaga perdida)',
      rarity_status_live: 'Escolhas ao vivo · {count} jogadores',
      rarity_status_live_generic: 'Escolhas ao vivo',
      rarity_status_estimated: 'Estimado · Dados ao vivo após 20 partidas',
      rarity_est: 'Raridade estimada',
      rarity_share_line: '💎 Raridade: {score} ({tier})',
      rarity_tier_unicorn: 'Unicórnio',
      rarity_tier_deep_cut: 'Joia Oculta',
      rarity_tier_cult_hero: 'Ídolo Cult',
      rarity_tier_crowd_fav: 'Favorito',
      rarity_tier_household: 'Clássico',
      rarity_badge_pick_sr: 'Pontuação de raridade {weight}, menor é mais raro',
      rarity_badge_popular_sr: 'Pontuação de raridade mais popular {weight}',
      rarity_badge_rarest_sr: 'Pontuação de raridade mais rara possível {weight}',
      rarity_badge_pick_live_sr: 'Escolhido por {weight}% dos jogadores hoje, menor é mais raro',
      rarity_badge_popular_live_sr: 'Escolha mais popular hoje, {weight}% dos jogadores',
      rarity_badge_rarest_live_sr: 'Escolha mais rara, {weight}% dos jogadores',
      rarity_badge_missed_sr: 'Penalidade por vaga perdida {weight}',
      rarity_breakdown_region: 'Detalhes de raridade por escolha',
      rarity_breakdown_toggle: 'Ver detalhes das escolhas',
      rarity_breakdown_caption:
        'Comparação de raridade por escolha frente às respostas mais populares e mais raras possíveis',
      rarity_col_pick: 'Sua Escolha',
      rarity_col_popular: 'Mais Pop.',
      rarity_col_rarest: 'Mais Raro',
      rarity_missed_label: 'Perdido',
      bit_today: 'Desafio de Hoje',
      bit_yest: 'Ontem',
      bit_days: 'Há {d} dias',
      bit_days_one: 'Há {d} dia',
      fee_loan: 'Empréstimo',
      fee_ret: 'Fim de Empréstimo',
      fee_free: 'Transferência Livre',
      fee_fl: 'Livre / Empréstimo',
      ho_more: 'Mais opções',
      ho_data: 'Info de dados',
      ho_puz: 'Desafio',
      ho_past: 'Anterior',
    },
  };

  const _win = typeof window !== 'undefined' ? window : null;
  const _doc = typeof document !== 'undefined' ? document : null;
  const _path = () => _win?.location?.pathname || '';
  const _pfxRe = /^\/([a-z]{2})(?=\/|$)/i;
  const _pl = (p) => (p.match(_pfxRe)?.[1] || '').toLowerCase();
  const _isEs = (p) => _pl(p) === 'es';
  const _isPt = (p) => _pl(p) === 'pt';

  const SUPPORTED_LOCALES = ['en', 'es', 'pt'];
  const LOCALE_META = {
    en: { code: 'en', prefix: '', domain: 'playmaker.best', intlLocale: 'en-US' },
    es: { code: 'es', prefix: '/es', domain: 'playmaker.best/es', intlLocale: 'es-ES' },
    pt: { code: 'pt', prefix: '/pt', domain: 'playmaker.best/pt', intlLocale: 'pt-BR' },
  };

  let currentLang = _isPt(_path()) ? 'pt' : _isEs(_path()) ? 'es' : 'en';
  const getLang = () => currentLang;
  const normalizeLocale = (l) => {
    if (l === undefined || l === null || l === '') return currentLang;
    const c = String(l).trim().toLowerCase().slice(0, 2);
    return LOCALE_META[c] ? c : 'en';
  };
  const getLocaleMeta = (l) => LOCALE_META[normalizeLocale(l)] || LOCALE_META.en;
  const pickLocale = (map, l) => {
    if (!map || typeof map !== 'object') return '';
    const code = normalizeLocale(l);
    return map[code] ?? map.en ?? '';
  };
  const formatNumber = (val, l) => {
    const n = Number(val) || 0;
    try {
      return n.toLocaleString(getLocaleMeta(l).intlLocale);
    } catch {
      return String(n);
    }
  };
  const getLocalePrefix = (l) => getLocaleMeta(l).prefix;
  const stripLocalePrefix = (p) => (p ? String(p).replace(_pfxRe, '') || '/' : '');
  const _isLang = (c) => {
    const p = _path();
    return (
      currentLang === c ||
      (_doc?.documentElement?.lang || '').slice(0, 2).toLowerCase() === c ||
      _pl(p) === c ||
      p.includes('/' + c + '/')
    );
  };
  const isSpanish = () => _isLang('es');
  const isPortuguese = () => _isLang('pt');

  function setLang(lang) {
    currentLang = /^pt/i.test(lang) ? 'pt' : lang === 'es' ? 'es' : 'en';
    try {
      localStorage.setItem('playmaker_lang', currentLang);
    } catch {}
  }

  const ATTR_ESC = { '&': '&amp;', '"': '&quot;', "'": '&#39;', '<': '&lt;', '>': '&gt;' };
  const escapeAttr = (val) =>
    val == null ? '' : String(val).replace(/[&"'<>]/g, (c) => ATTR_ESC[c]);

  function tr(key, fallback, params, langOverride) {
    const dict = TRANSLATIONS[langOverride || currentLang] || TRANSLATIONS.en;
    let str = String(dict[key] ?? TRANSLATIONS.en[key] ?? fallback ?? key);
    if (params && typeof params === 'object') {
      for (const k in params) str = str.replaceAll(`{${k}}`, params[k]);
    }
    return str;
  }

  const t = (key, params, langOverride) =>
    tr(key, typeof params === 'string' ? params : key, params, langOverride);

  function trPlural(key, count, fallback, params, langOverride) {
    const isOne = Number(count) === 1;
    const oneKey = `${key}_one`;
    const dict = TRANSLATIONS[langOverride || currentLang] || TRANSLATIONS.en;
    const resolvedKey =
      isOne && (dict[oneKey] !== undefined || TRANSLATIONS.en[oneKey] !== undefined) ? oneKey : key;
    const fb =
      fallback && typeof fallback === 'object'
        ? isOne
          ? (fallback.one ?? fallback.other)
          : (fallback.other ?? fallback.one)
        : fallback;
    return tr(resolvedKey, fb, params, langOverride);
  }

  const R_EN = {};
  const R_ES = {};
  const R_PT = {};
  const addRoute = (e, s, p) => {
    R_EN[e] = s;
    R_ES[s] = e;
    if (p) {
      R_PT[e] = R_PT[s] = p;
      R_EN[p] = s;
      R_ES[p] = e;
    }
  };
  const _each = (s, fn) => s.split('\n').forEach((r, i) => fn(...r.split(';'), i));
  _each(
    '/;/es/;/pt/\n' +
      '/leagues/world-cup/;/es/ligas/mundial/\n' +
      '/guides/;/es/guias/\n' +
      '/clubs/;/es/clubes/\n' +
      '/nations/;/es/selecciones/\n' +
      '/trivia/;/es/trivia/\n' +
      '/answers/;/es/respuestas/',
    addRoute
  );
  _each(
    'leagues/;ligas/;brasileirao,copa-libertadores;/\n' +
      'clubs/;clubes/;flamengo,palmeiras,benfica,porto,sporting-cp;/\n' +
      ';;about,contact,privacy,terms,report-bug;.html',
    (e, p, l, x) =>
      l.split(',').forEach((k) => addRoute(`/${e}${k}${x}`, `/es/${p}${k}${x}`, `/pt/${p}${k}${x}`))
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
  _each(
    'argentina;\n' +
      'brazil;brasil;brasil\n' +
      'england;inglaterra\n' +
      'france;francia\n' +
      'germany;alemania\n' +
      'italy;italia\n' +
      'portugal;;portugal\n' +
      'spain;espana\n' +
      'uruguay;',
    (e, s, p) =>
      addRoute(
        `/nations/${e}/`,
        `/es/selecciones/${s || e}/`,
        typeof p === 'string' && p ? `/pt/selecoes/${p}/` : 0
      )
  );
  _each(
    'linem-up;once-inicial;1\n' +
      'top-transfers;top-fichajes;1\n' +
      'club-connect;conexion-de-clubes;1\n' +
      'top-scorers;maximos-goleadores;1\n' +
      'player-chain;cadena-de-jugadores;1\n' +
      'this-and-that;esto-y-aquello;1\n' +
      'more-or-less;mas-o-menos;1\n' +
      'transfer-destination;destino-de-fichaje;1\n' +
      'teammates;companeros;1\n' +
      'played-with;jugo-con;1\n' +
      'passport-fc;pasaporte-fc;1\n' +
      'anyone-but;cualquiera-menos;1',
    (e, s, pt) => {
      if (pt === '1') {
        const g = e.replaceAll('-', '_') + '.html';
        addRoute(`/games/${g}`, `/es/games/${g}`, `/pt/games/${g}`);
      }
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
      const h = _doc
        .querySelector(`link[rel="alternate"][hreflang="${lang}"]`)
        ?.getAttribute('href');
      const u = h && new URL(h, o);
      return u && u.origin !== 'null' && (u.origin === o || u.origin === CANONICAL_ORIGIN)
        ? u.pathname
        : null;
    } catch {
      return null;
    }
  }

  const _norm = (p) => {
    let n = (p || '/').replace(/\/index\.html$/i, '/');
    if (n[0] !== '/') n = '/' + n;
    return !n.endsWith('/') && !/\.[a-z0-9]+$/i.test(n) ? n + '/' : n;
  };
  const _ptOf = (p, n) =>
    _isPt(p)
      ? p
      : R_PT[n] ||
        (R_PT[stripLocalePrefix(p).replace(/_d[1-7](?=\.html$)/, '')]
          ? '/pt' + stripLocalePrefix(p)
          : getHreflangCounterpart('pt-BR'));

  const hasPortugueseCounterpart = () => {
    const p = _path() || '/';
    return Boolean(_ptOf(p, _norm(p)));
  };

  function getCounterpartUrl(targetLang) {
    const loc = _win?.location;
    if (!loc) return '/';
    const p = loc.pathname || '/';
    const suf = (loc.search || '') + (loc.hash || '');
    const n = _norm(p);
    const isEs = _isEs(p);
    const isPt = _isPt(p);
    const s = stripLocalePrefix(p);
    const dest =
      targetLang === 'pt' || targetLang === 'pt-BR'
        ? _ptOf(p, n) || '/pt/'
        : targetLang === 'es'
          ? R_EN[n] ||
            (isEs
              ? p
              : /^\/(?:games\/|(?:about|contact|privacy|terms)\.html$)/.test(s)
                ? '/es' + s
                : getHreflangCounterpart('es') ||
                  (n.startsWith('/leagues/')
                    ? '/es/ligas/' + n.slice(9)
                    : n.startsWith('/clubs/')
                      ? '/es/clubes/' + n.slice(7)
                      : '/es/'))
          : R_ES[n] ||
            (!isEs && !isPt
              ? p
              : /^\/games\//.test(s)
                ? s
                : getHreflangCounterpart('en') ||
                  (n.startsWith('/es/ligas/')
                    ? '/leagues/' + n.slice(10)
                    : n.startsWith('/es/clubes/')
                      ? '/clubs/' + n.slice(11)
                      : isPt
                        ? '/'
                        : s));
    return dest + suf;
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
      'Azerbaijan;Azerbaiyán;\n' +
      'Belarus;Bielorrusia;\n' +
      'Belgium;Bélgica;belga\n' +
      'Benin;Benín;\n' +
      'Bolivia;;boliviano\n' +
      'Bosnia-Herzegovina|Bosnia and Herzegovina|Bosnia & Herzegovina;Bosnia y Herzegovina;bosnio\n' +
      'Brazil;Brasil;brasileño\n' +
      'Bulgaria;;búlgaro\n' +
      'Cameroon;Camerún;camerunés\n' +
      'Canada;Canadá;canadiense\n' +
      'Cape Verde;Cabo Verde;\n' +
      'Central African Republic;República Centroafricana;\n' +
      'Chile;;chileno\n' +
      'China|Togo;;\n' +
      'Colombia;;colombiano\n' +
      'Comoros;Comoras;\n' +
      'Costa Rica;;costarricense\n' +
      'Croatia;Croacia;croata\n' +
      'Curacao;Curazao;\n' +
      'Cyprus;Chipre;\n' +
      'Czech Republic|Czechia;República Checa;checo\n' +
      'DR Congo|Democratic Republic of the Congo;RD Congo;congoleño\n' +
      'Denmark;Dinamarca;danés\n' +
      'Dominican Republic;República Dominicana;\n' +
      'Ecuador;;ecuatoriano\n' +
      'Egypt;Egipto;egipcio\n' +
      'England;Inglaterra;inglés\n' +
      'Equatorial Guinea;Guinea Ecuatorial;\n' +
      'Europe;Europa;\n' +
      'Faroe Islands;Islas Feroe;\n' +
      'Finland;Finlandia;finlandés\n' +
      'France;Francia;francés\n' +
      'French Guiana;Guayana Francesa;\n' +
      'Gabon;Gabón;gabonés\n' +
      'Georgia;;georgiano\n' +
      'Germany;Alemania;alemán\n' +
      'Ghana;;ghanés\n' +
      'Greece;Grecia;griego\n' +
      'Grenada;Granada;\n' +
      'Guadeloupe;Guadalupe;\n' +
      'Guinea-Bissau;Guinea-Bisáu;bisauguineano\n' +
      'Guinea;;guineano\n' +
      'Haiti;Haití;\n' +
      'Honduras;;hondureño\n' +
      'Hungary;Hungría;húngaro\n' +
      'Iceland;Islandia;islandés\n' +
      'Iran;Irán;iraní\n' +
      'Israel;;israelí\n' +
      'Italy;Italia;italiano\n' +
      "Ivory Coast|Côte d'Ivoire;Costa de Marfil;marfileño\n" +
      'Jamaica;;jamaicano\n' +
      'Japan;Japón;japonés\n' +
      'Jordan;Jordania;\n' +
      'Kenya;Kenia;\n' +
      'Kosovo;;kosovar\n' +
      'Latvia;Letonia;\n' +
      'Libya;Libia;\n' +
      'Lithuania;Lituania;\n' +
      'Luxembourg;Luxemburgo;\n' +
      'Malaysia;Malasia;\n' +
      'Mali;Malí;maliense\n' +
      'Mauritius;Mauricio;\n' +
      'Mexico;México;mexicano\n' +
      'Monaco;Mónaco;\n' +
      'Montenegro;;montenegrino\n' +
      'Morocco;Marruecos;marroquí\n' +
      'Netherlands;Países Bajos;holandés\n' +
      'New Caledonia;Nueva Caledonia;\n' +
      'New Zealand;Nueva Zelanda;neozelandés\n' +
      'Nigeria;;nigeriano\n' +
      'North Macedonia;Macedonia del Norte;macedonio\n' +
      'Northern Ireland;Irlanda del Norte;norirlandés\n' +
      'Norway;Noruega;noruego\n' +
      'Panama;Panamá;panameño\n' +
      'Paraguay;;paraguayo\n' +
      'Peru;Perú;peruano\n' +
      'Philippines;Filipinas;\n' +
      'Poland;Polonia;polaco\n' +
      'Portugal;;portugués\n' +
      'Qatar;Catar;catarí\n' +
      'Republic of Ireland|Ireland;Irlanda;irlandés\n' +
      'Romania;Rumanía;rumano\n' +
      'Russia;Rusia;\n' +
      'Sao Tome and Principe;Santo Tomé y Príncipe;\n' +
      'Saudi Arabia;Arabia Saudí;saudí\n' +
      'Scotland;Escocia;escocés\n' +
      'Senegal;;senegalés\n' +
      'Serbia;;serbio\n' +
      'Sierra Leone;Sierra Leona;\n' +
      'Slovakia;Eslovaquia;eslovaco\n' +
      'Slovenia;Eslovenia;esloveno\n' +
      'South Africa;Sudáfrica;sudafricano\n' +
      'South Korea|Korea, South;Corea del Sur;surcoreano\n' +
      'Spain;España;español\n' +
      'Suriname;Surinam;\n' +
      'Sweden;Suecia;sueco\n' +
      'Switzerland;Suiza;suizo\n' +
      'Syria;Siria;\n' +
      'The Gambia;Gambia;\n' +
      'Trinidad and Tobago;Trinidad y Tobago;trinitense\n' +
      'Tunisia;Túnez;tunecino\n' +
      'Turkey;Turquía;turco\n' +
      'Türkiye;-;turco\n' +
      'USA|United States;Estados Unidos;estadounidense\n' +
      'Ukraine;Ucrania;ucraniano\n' +
      'United Arab Emirates;Emiratos Árabes Unidos;\n' +
      'United Kingdom;Reino Unido;\n' +
      'Uruguay;;uruguayo\n' +
      'Uzbekistan;Uzbekistán;\n' +
      'Venezuela;;venezolano\n' +
      'Wales;Gales;galés\n' +
      'Zimbabwe;Zimbabue;',
    (keys, nat, dem) => {
      keys.split('|').forEach((k) => {
        if (nat !== '-') NATIONALITIES_ES[k] = nat || k;
        if (dem) DEMONYMS_ES[k] = dem;
      });
    }
  );

  const ZONES_ES = {
    GK: 'POR',
    DEF: 'DEF',
    MID: 'MED',
    FWD: 'DEL',
  };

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

  const FORM_MODS_ES = {
    'double 6': 'doble pivote',
    diamond: 'Rombo',
    attacking: 'Ofensivo',
    defending: 'Defensivo',
    flat: 'en línea',
  };

  const POSITIONS_PT = {};
  _fill(
    POSITIONS_PT,
    'Forward|Attack|Attacker;Atacante\n' +
      'Midfield|Midfielder;Meio-campista\n' +
      'Defender|Defence|Defense;Defensor\n' +
      'Goalkeeper|Keeper;Goleiro\n' +
      'Centre-Back|Center-Back;Zagueiro\n' +
      'Left-Back;Lateral Esquerdo\n' +
      'Right-Back;Lateral Direito\n' +
      'Central Midfield;Meia Central\n' +
      'Attacking Midfield;Meia-Atacante\n' +
      'Defensive Midfield;Volante\n' +
      'Left Winger;Ponta Esquerda\n' +
      'Right Winger;Ponta Direita\n' +
      'Second Striker;Segundo Atacante\n' +
      'Centre-Forward;Centroavante'
  );

  const NATIONALITIES_PT = {};
  const DEMONYMS_PT = {};
  _each(
    'Albania;Albânia;albanês\n' +
      'Algeria;Argélia;argelino\n' +
      'Argentina;;argentino\n' +
      'Armenia;Armênia;armênio\n' +
      'Australia;Austrália;australiano\n' +
      'Austria;Áustria;austríaco\n' +
      'Azerbaijan;Azerbaijão;\n' +
      'Belarus;Bielorrússia;\n' +
      'Belgium;Bélgica;belga\n' +
      'Benin;Benim;\n' +
      'Bolivia;Bolívia;boliviano\n' +
      'Bosnia-Herzegovina|Bosnia and Herzegovina|Bosnia & Herzegovina;Bósnia e Herzegovina;bósnio\n' +
      'Brazil;Brasil;brasileiro\n' +
      'Bulgaria;Bulgária;búlgaro\n' +
      'Cameroon;Camarões;camaronês\n' +
      'Canada;Canadá;canadense\n' +
      'Cape Verde;Cabo Verde;\n' +
      'Central African Republic;República Centro-Africana;\n' +
      'Chile;;chileno\n' +
      'China|Haiti|Suriname|Togo;;\n' +
      'Colombia;Colômbia;colombiano\n' +
      'Comoros;Comores;\n' +
      'Costa Rica;;costarriquenho\n' +
      'Croatia;Croácia;croata\n' +
      'Curacao;Curaçao;\n' +
      'Cyprus;Chipre;\n' +
      'Czech Republic|Czechia;República Tcheca;tcheco\n' +
      'DR Congo|Democratic Republic of the Congo;RD Congo;congolês\n' +
      'Denmark;Dinamarca;dinamarquês\n' +
      'Dominican Republic;República Dominicana;\n' +
      'Ecuador;Equador;equatoriano\n' +
      'Egypt;Egito;egípcio\n' +
      'England;Inglaterra;inglês\n' +
      'Equatorial Guinea;Guiné Equatorial;\n' +
      'Europe;Europa;\n' +
      'Faroe Islands;Ilhas Faroé;\n' +
      'Finland;Finlândia;finlandês\n' +
      'France;França;francês\n' +
      'French Guiana;Guiana Francesa;\n' +
      'Gabon;Gabão;gabonês\n' +
      'Georgia;Geórgia;georgiano\n' +
      'Germany;Alemanha;alemão\n' +
      'Ghana;Gana;ganês\n' +
      'Greece;Grécia;grego\n' +
      'Grenada;Granada;\n' +
      'Guadeloupe;Guadalupe;\n' +
      'Guinea-Bissau;Guiné-Bissau;guineense\n' +
      'Guinea;Guiné;guineense\n' +
      'Honduras;;hondurenho\n' +
      'Hungary;Hungria;húngaro\n' +
      'Iceland;Islândia;islandês\n' +
      'Iran;Irã;iraniano\n' +
      'Israel;;israelense\n' +
      'Italy;Itália;italiano\n' +
      "Ivory Coast|Côte d'Ivoire;Costa do Marfim;marfinense\n" +
      'Jamaica;;jamaicano\n' +
      'Japan;Japão;japonês\n' +
      'Jordan;Jordânia;\n' +
      'Kenya;Quênia;\n' +
      'Kosovo;;kosovar\n' +
      'Latvia;Letônia;\n' +
      'Libya;Líbia;\n' +
      'Lithuania;Lituânia;\n' +
      'Luxembourg;Luxemburgo;\n' +
      'Malaysia;Malásia;\n' +
      'Mali;;malinês\n' +
      'Mauritius;Maurício;\n' +
      'Mexico;México;mexicano\n' +
      'Monaco;Mônaco;\n' +
      'Montenegro;;montenegrino\n' +
      'Morocco;Marrocos;marroquino\n' +
      'Netherlands;Países Baixos;holandês\n' +
      'New Caledonia;Nova Caledônia;\n' +
      'New Zealand;Nova Zelândia;neozelandês\n' +
      'Nigeria;Nigéria;nigeriano\n' +
      'North Macedonia;Macedônia do Norte;macedônio\n' +
      'Northern Ireland;Irlanda do Norte;norte-irlandês\n' +
      'Norway;Noruega;norueguês\n' +
      'Panama;Panamá;panamenho\n' +
      'Paraguay;Paraguai;paraguaio\n' +
      'Peru;;peruano\n' +
      'Philippines;Filipinas;\n' +
      'Poland;Polônia;polonês\n' +
      'Portugal;;português\n' +
      'Qatar;Catar;catariano\n' +
      'Republic of Ireland|Ireland;Irlanda;irlandês\n' +
      'Romania;Romênia;romeno\n' +
      'Russia;Rússia;\n' +
      'Sao Tome and Principe;São Tomé e Príncipe;\n' +
      'Saudi Arabia;Arábia Saudita;saudita\n' +
      'Scotland;Escócia;escocês\n' +
      'Senegal;;senegalês\n' +
      'Serbia;Sérvia;sérvio\n' +
      'Sierra Leone;Serra Leoa;\n' +
      'Slovakia;Eslováquia;eslovaco\n' +
      'Slovenia;Eslovênia;esloveno\n' +
      'South Africa;África do Sul;sul-africano\n' +
      'South Korea|Korea, South;Coreia do Sul;sul-coreano\n' +
      'Spain;Espanha;espanhol\n' +
      'Sweden;Suécia;sueco\n' +
      'Switzerland;Suíça;suíço\n' +
      'Syria;Síria;\n' +
      'The Gambia;Gâmbia;\n' +
      'Trinidad and Tobago;Trinidad e Tobago;trinitário\n' +
      'Tunisia;Tunísia;tunisiano\n' +
      'Turkey;Turquia;turco\n' +
      'Türkiye;-;turco\n' +
      'USA|United States;Estados Unidos;norte-americano\n' +
      'Ukraine;Ucrânia;ucraniano\n' +
      'United Arab Emirates;Emirados Árabes Unidos;\n' +
      'United Kingdom;Reino Unido;\n' +
      'Uruguay;Uruguai;uruguaio\n' +
      'Uzbekistan;Uzbequistão;\n' +
      'Venezuela;;venezuelano\n' +
      'Wales;País de Gales;galês\n' +
      'Zimbabwe;Zimbábue;',
    (keys, nat, dem) => {
      keys.split('|').forEach((k) => {
        if (nat !== '-') NATIONALITIES_PT[k] = nat || k;
        if (dem) DEMONYMS_PT[k] = dem;
      });
    }
  );

  const ZONES_PT = {
    GK: 'GOL',
    DEF: 'DEF',
    MID: 'MEI',
    FWD: 'ATA',
  };

  const MATCH_ROUNDS_PT = {};
  _fill(
    MATCH_ROUNDS_PT,
    'group stage;Fase de Grupos\n' +
      'last 16|round of 16;Oitavas de Final\n' +
      'round of 32;Segunda Fase\n' +
      'quarter-finals|quarter-final;Quartas de Final\n' +
      'semi-finals;Semifinais\n' +
      'semi-final;Semifinal\n' +
      'final;Final\n' +
      'third place|3rd place;Terceiro Lugar\n' +
      'intermediate stage;Fase Intermediária\n' +
      'play-offs|playoffs;Playoffs\n' +
      'classic;Clássico'
  );

  const FORM_MODS_PT = {
    'double 6': 'dois volantes',
    diamond: 'losango',
    attacking: 'ofensivo',
    defending: 'defensivo',
    flat: 'em linha',
  };

  const _tx = (maps, val, lang, upper) => {
    if (!val) return '';
    const map = maps[lang || getLang()];
    return map ? map[upper ? String(val).trim().toUpperCase() : val] || val : val;
  };
  const translateZone = (z, l) => _tx({ es: ZONES_ES, pt: ZONES_PT }, z, l, true);
  const translatePosition = (p, l) => _tx({ es: POSITIONS_ES, pt: POSITIONS_PT }, p, l);
  const translateNationality = (n, l) => _tx({ es: NATIONALITIES_ES, pt: NATIONALITIES_PT }, n, l);
  const translateDemonym = (n, l) => _tx({ es: DEMONYMS_ES, pt: DEMONYMS_PT }, n, l);

  function translateMatchRound(round, lang) {
    if (!round) return '';
    const raw = String(round).trim();
    const active = lang || getLang();
    if (active !== 'es' && active !== 'pt') return raw;
    const isPt = active === 'pt';
    const rounds = isPt ? MATCH_ROUNDS_PT : MATCH_ROUNDS_ES;
    const m = raw.match(/^(?:(\d+)\.\s*matchday|matchday\s*(\d+))$/i);
    if (m) return isPt ? (m[1] || m[2]) + 'ª Rodada' : 'Jornada ' + (m[1] || m[2]);
    const leg = raw.match(/\s+(1st|2nd)\s+leg$/i);
    const base = leg ? raw.slice(0, leg.index).trim() : raw;
    const tx = rounds[base.toLowerCase()];
    if (tx)
      return tx + (leg ? (leg[1][0] === '1' ? ' (Ida)' : isPt ? ' (Volta)' : ' (Vuelta)') : '');
    const g = raw.match(/^group\s+([a-z0-9]+)$/i);
    return g ? 'Grupo ' + g[1].toUpperCase() : raw;
  }

  function translateFormation(formation, lang) {
    if (!formation) return '';
    const raw = String(formation).trim();
    const active = lang || getLang();
    const mods = active === 'pt' ? FORM_MODS_PT : active === 'es' ? FORM_MODS_ES : null;
    return mods
      ? raw.replace(
          /\b(double\s+6|diamond|attacking|defending|flat)\b/gi,
          (m) => mods[m.toLowerCase().replace(/\s+/, ' ')] || m
        )
      : raw;
  }

  function renderLanguageSwitcher() {
    const mk = (c) => {
      const a = currentLang === c,
        u = c.toUpperCase();
      return `<a href="${getCounterpartUrl(c)}" onclick="FootyI18n.setLang('${c}')" class="px-2 py-0.5 rounded transition-all ${a ? 'bg-accent/20 text-accent font-bold shadow-sm' : 'text-on-surface-variant hover:text-white'}" title="${t('switch_to_' + c + '_title')}" hreflang="${c === 'pt' ? 'pt-BR' : c}">${a ? u : `<span lang="${c}">${u}</span>`}</a>`;
    };
    const sep = '<span class="text-white/20 text-[10px]">|</span>';
    return `<div class="flex items-center bg-white/5 border border-white/10 rounded-lg p-0.5 font-mono text-xs select-none">${mk('en')}${sep}${mk('es')}${hasPortugueseCounterpart() ? sep + mk('pt') : ''}</div>`;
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
    SUPPORTED_LOCALES,
    LOCALE_META,
    getLang,
    normalizeLocale,
    getLocaleMeta,
    pickLocale,
    formatNumber,
    getLocalePrefix,
    stripLocalePrefix,
    setLang,
    isSpanish,
    isPortuguese,
    hasPortugueseCounterpart,
    t,
    tr,
    trPlural,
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
