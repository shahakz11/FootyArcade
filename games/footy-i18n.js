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
      a11y_hint_revealed: 'Hint revealed: {details}',
      a11y_lives_none: 'No lives remaining',
      a11y_lives_remaining_many: '{count} lives remaining',
      a11y_lives_remaining_one: '1 life remaining',
      a11y_modal_score: 'Final score {score} out of {maxScore}.',
      a11y_player_revealed: 'Player revealed: {name}',
      a11y_step_revealed: 'Step revealed: {name}',
      a11y_var_accepted: 'VAR overruled: appeal upheld. {reason}',
      a11y_var_available: 'VAR appeal button available.',
      a11y_var_error: 'VAR unavailable. {reason}',
      a11y_var_final: 'Final life. Check VAR or End Match.',
      a11y_var_rejected: 'VAR confirmed: decision stands. {reason}',
      a11y_var_started: 'VAR review started for {guess}.',
      ab_already_guessed: 'Already guessed {name}!',
      ab_correct_toast: '✅ Correct: {name}!',
      ab_excluded_toast: "🚫 That's the player of the day! (Anyone but...)",
      ab_multi_hit: '🔥 MULTI-HIT! {name} solved slots in {count} tables!',
      ab_over_msg: 'You solved {solved} of {total} qualifying slots.',
      ab_over_title: 'PUZZLE OVER!',
      ab_partial_msg: 'Solid effort! You completed over 50% of the targets ({solved}/{total})!',
      ab_partial_title: 'TABLES SURVIVED!',
      ab_var_multi: '🔥 VAR Overruled: "{name}" solved slots in {count} tables!',
      ab_var_single: '✅ VAR Overruled: "{name}" added to Table {num}!',
      ab_win_msg: 'Brilliant! You found all qualifying players!',
      ab_win_title: 'ALL TABLES CONQUERED!',
      ab_wrong_msg: "{name} doesn't fit any active table. Lost 1 life.",
      ab_wrong_title: 'INCORRECT GUESS',
      ab_wrong_toast: "{name} doesn't fit any active table.",
      all_games: 'All Games',
      b_as: 'Avg Score',
      b_ca: 'Community Avg',
      b_ls: 'Community stats unlock after {min} daily plays.',
      b_p: '{count} players',
      b_rk: 'Your Rank',
      b_t: "Today's Community",
      b_wr: 'Community Win Rate',
      back_in_time: 'Play Past Puzzles',
      back_to_playmaker: '← Back to Playmaker',
      backup_confirm_replace: 'Click "Restore Data" again to confirm replacing all local data.',
      backup_copied: 'Backup code copied to clipboard!',
      backup_copy_code: 'Copy Backup Code',
      backup_copy_fallback:
        'Could not copy automatically. Your backup code is selected below—press Ctrl/Cmd+C to copy.',
      backup_desc:
        'Save or move your history, streaks, milestones, and private leagues across devices with no account.',
      backup_error_disallowed_key:
        'This backup contains unrecognized data and cannot be restored. Export a fresh backup.',
      backup_error_empty: 'Paste a backup code or import a JSON file first.',
      backup_error_export_code: 'Could not create your backup code right now. Please try again.',
      backup_error_export_json: 'Could not download your backup file right now. Please try again.',
      backup_error_file_read:
        'Could not read the selected file. Please choose your backup file again.',
      backup_error_invalid_app:
        'This file is not a Playmaker backup. Choose a backup exported from Playmaker.',
      backup_error_invalid_code:
        'That backup code looks incomplete or damaged. Copy the full code and try again.',
      backup_error_invalid_json:
        'Could not read that backup. Check that you pasted the full code or chose a Playmaker file.',
      backup_error_invalid_keys:
        'This backup is missing your saved progress. Export a fresh backup and try again.',
      backup_error_invalid_schema:
        'This does not look like a Playmaker backup. Copy a fresh code from Settings.',
      backup_error_invalid_type:
        'Unsupported backup format. Paste a Playmaker code or choose a backup file.',
      backup_error_invalid_value:
        'Some saved progress in this backup is damaged. Export a fresh backup and try again.',
      backup_error_storage_unavailable:
        'Browser storage is unavailable. Allow site data or exit private browsing and try again.',
      backup_error_storage_write_failed:
        'Could not save restored progress. Free up browser storage space and try again.',
      backup_error_too_large: 'This backup is too large to import. Try copying a fresh code.',
      backup_error_too_many_keys:
        'This backup has too many entries to restore. Export a fresh backup and try again.',
      backup_error_unsupported_version:
        'This backup was made with a newer version of Playmaker. Refresh the page and try again.',
      backup_export_json: 'Export JSON',
      backup_exported_json: 'Backup downloaded ({filename}).',
      backup_import_file: 'Import JSON',
      backup_import_file_aria: 'Import JSON backup file',
      backup_mode_merge: 'Merge by date',
      backup_mode_replace: 'Replace all',
      backup_paste_placeholder: 'Paste PM1... backup code or JSON here',
      backup_restore_btn: 'Restore Data',
      backup_section_title: 'BACKUP & RESTORE',
      backup_success: 'Data restored ({count} records)!',
      badge_already_used: 'Already Used',
      badge_failed: 'MISSED ❌',
      badge_in_progress: 'IN PROGRESS ⏳',
      badge_new: 'NEW ✨',
      badge_partial: 'PARTIAL ⚡',
      badge_solved: 'SOLVED ✅',
      best_played_streak: 'Best Played Streak',
      best_short: 'Best',
      best_streak: 'Best Win Streak',
      best_win_streak: 'Best Win Streak',
      bit_days: '{d} days ago',
      bit_days_one: '{d} day ago',
      bit_today: "Today's Puzzle",
      bit_yest: 'Yesterday',
      card_hint_aria: 'Reveal hint for card #{num}',
      card_hint_title: 'Reveal nationality & position hint',
      card_reveal_aria: 'Reveal player #{num}',
      card_reveal_title: 'Reveal this player',
      catalog_error_clubs: 'Could not load club list. Check your connection.',
      catalog_error_players: 'Could not load player list. Check your connection.',
      catalog_partial_offline: 'Offline — showing cached results.',
      catalog_retry: 'Retry',
      catalog_submit_error_clubs:
        'Could not verify club — connection issue. Check your connection and try again.',
      catalog_submit_error_players:
        'Could not verify player — connection issue. Check your connection and try again.',
      cc_clue_num: 'Clue #{num}',
      cc_connected_title: 'CONNECTED!',
      cc_free_fee: 'Free/Undisclosed',
      cc_from_club: 'from {club}',
      cc_give_up_msg: 'Are you sure you want to give up and reveal the answer?',
      cc_loss_msg: "Today's mystery club was {club}. Better luck tomorrow!",
      cc_loss_msg_league: 'The mystery club was {club}. Ready for the next puzzle!',
      cc_many_cards: '{count} cards',
      cc_mystery_club_label: 'THE MYSTERY CLUB',
      cc_mystery_club_was_label: 'THE MYSTERY CLUB WAS',
      cc_mystery_revealed: 'Mystery club revealed.',
      cc_one_card: '1 card',
      cc_player_label: 'Player',
      cc_unlocked_clue: 'Unlocked Clue {num}: {player}.',
      cc_var_overruled: 'VAR overruled on Clue {num}.',
      cc_win_final_msg: 'Clutch! You connected all players to {club} on the final reveal!',
      cc_win_first_msg: 'Unbelievable! You spotted {club} from just one player!',
      cc_win_reveals_msg: 'Brilliant! You connected all players to {club} after {score} reveals!',
      cc_wrong_club_msg: "Not {club}. Here's another player hint.",
      cc_wrong_club_title: 'WRONG CLUB!',
      cf_already_guessed: 'You already guessed {name}!',
      cf_free_transfer: 'Free Transfer',
      cf_hint_fee_active: 'Fees Shown',
      cf_hint_fee_btn: 'Fee Hint',
      cf_hint_season_active: 'Seasons Shown',
      cf_hint_season_btn: 'Season Hint',
      cf_locked_leg: 'Next flight leg unlocks on next miss',
      cf_loss_msg: 'The mystery footballer was {player} ({km} km total career route).',
      cf_map_aria:
        'Interactive chronological career flight map showing {revealed} of {total} transfer legs',
      cf_odometer_unit: 'km',
      cf_route_legs_unit: 'legs',
      cf_select_player_error: 'Please select a footballer from the autocomplete dropdown.',
      cf_travel_drive: 'Domestic Drive',
      cf_travel_flight: 'Flight',
      cf_win_msg: 'You identified {player} across {km} km with {lives} lives left!',
      cf_win_title: 'TOUCHDOWN!',
      cf_wrong_no_more_legs: 'Not {name}! All flight legs are visible — {lives} lives left.',
      cf_wrong_unlock: 'Miss! Unlocked Leg {num}: {from} → {to} ({km} km).',
      ch_beat: 'Beat {stats}',
      ch_clues: '{score}/{maxScore} clues',
      ch_inv_aria: 'Invalid challenge link',
      ch_inv_msg: 'This challenge link is invalid or expired — play today’s puzzle solo!',
      ch_miss_cta: 'Missed — solve to win',
      challenge_back_btn: 'Challenge Back',
      challenge_banner_anon: 'Friend Challenge · {stats}',
      challenge_banner_aria: 'Friend challenge',
      challenge_banner_named: '{name} challenged you · {stats}',
      challenge_dismiss_aria: 'Dismiss challenge',
      challenge_friend: 'Friend',
      challenge_h2h_image_btn: 'Share Image',
      challenge_h2h_loss: 'CHALLENGER WINS!',
      challenge_h2h_loss_named: '{name} WINS!',
      challenge_h2h_tie: "IT'S A TIE!",
      challenge_h2h_win: 'YOU WON THE CHALLENGE!',
      challenge_h2h_win_named: 'YOU BEAT {name}!',
      challenge_name_label: 'Your name',
      challenge_name_placeholder: 'Optional (max 16)',
      challenge_you: 'You',
      clean_sheet_badge: 'CLEAN SHEET · ZERO MISTAKES',
      clear_search_aria: 'Clear search',
      club_connect_hint_aria: 'Hint for {name} (Player #{num})',
      club_connect_hint_aria_locked: 'Hint for Player #{num}',
      cookie_consent_accept: 'ACCEPT ALL',
      cookie_consent_decline: 'DECLINE',
      cookie_consent_msg: 'We use cookies for gameplay analytics.',
      cookie_consent_title: 'COOKIE PREFERENCES',
      cookie_privacy_link: 'Privacy Policy',
      cookie_terms_link: 'Terms',
      copied_btn: 'COPIED ✓',
      copied_toast: 'Result copied to clipboard! 📋',
      copy_btn: 'COPY',
      copy_failed_toast: 'Could not copy automatically. Copy your result below.',
      daily_all_done_cta: 'ALL DONE — BACK TO HUB',
      daily_left_count: '{count} LEFT',
      daily_left_one: '1 LEFT',
      daily_progress_completed: '{completed} / {total} COMPLETED',
      daily_progress_played: '{completed} / {total} PLAYED TODAY',
      daily_reset_in: 'NEXT RESET IN',
      daily_scorecard_completed: '{completed}/{total} Completed',
      daily_scorecard_copied: 'Daily scorecard copied to clipboard! 📋',
      daily_scorecard_copy_failed: 'Could not copy right now. Please try again.',
      daily_scorecard_streak: '{count}-day Arcade Streak',
      daily_scorecard_streak_one: '1-day Arcade Streak',
      daily_scorecard_title: 'Playmaker Daily Scorecard',
      daily_share_scorecard_btn: 'SHARE SCORECARD',
      daily_streak_pill: '{count}-DAY STREAK',
      daily_streak_pill_one: '1-DAY STREAK',
      eng_gave_up: 'Gave up',
      eng_hint_btn: 'HINT',
      eng_hint_label: 'Hint',
      eng_hint_revealed: 'Hint revealed',
      eng_nat_revealed_toast: 'Nationality revealed: {val} 💡',
      eng_out_of_lives: 'Out of lives.',
      eng_pos_revealed_toast: 'Position revealed: {val} 💡',
      eng_puzzle_past: 'PUZZLE #{num} — PAST',
      eng_revealed: 'Revealed',
      eng_select_dropdown: 'Please select a footballer from the dropdown list.',
      eng_solved_clue_lives: 'Solved on Clue {clue} with {lives} lives left.',
      eng_surrendered_title: 'SURRENDERED',
      fee_fl: 'Free / Loan',
      fee_free: 'Free Transfer',
      fee_loan: 'Loan',
      fee_ret: 'Loan Return',
      feedback: 'Feedback',
      feedback_archive_badge: 'Archive',
      feedback_cat_bug_report: 'Bug Report',
      feedback_cat_data_error: 'Player / Transfer Data Error',
      feedback_cat_general_contact: 'General Contact',
      feedback_cat_suggestion: 'Suggestion',
      feedback_cat_wrong_answer: 'Wrong / Missing Answer',
      feedback_category_label: 'Category',
      feedback_close_aria: 'Close feedback',
      feedback_contact_link: 'Contact Us',
      feedback_email_label: 'Email (Optional)',
      feedback_email_placeholder: 'your@email.com',
      feedback_guess_label: 'Guess',
      feedback_message_label: 'Your Message',
      feedback_message_placeholder: 'Describe the missing player, wrong club, or bug...',
      feedback_modal_subtitle: 'Have a bug report or a suggestion? Let us know!',
      feedback_modal_title_general: 'SEND FEEDBACK',
      feedback_modal_title_puzzle: 'REPORT PUZZLE ISSUE',
      feedback_preview_notice:
        'Preview mode: reports are only sent to the live sheet from playmaker.best.',
      feedback_report_bug_link: 'Report a Bug',
      feedback_report_issue_link: 'Report Issue',
      feedback_submit_btn: 'SUBMIT REPORT',
      feedback_submitting_btn: 'SUBMITTING...',
      fg_active_prompt: '{row} × {col} — Pick a footballer:',
      fg_cell_aria_empty: '{row} × {col}, empty',
      fg_cell_aria_missed: '{row} × {col}, missed, example: {name}',
      fg_cell_aria_missed_no_ex: '{row} × {col}, missed',
      fg_cell_aria_pnp_solved: '{row} × {col}, claimed by {mark}: {name}',
      fg_cell_aria_selected: '{row} × {col}, selected, empty',
      fg_cell_aria_solved: '{row} × {col}, solved: {name}, {pct}% rarity',
      fg_cell_aria_solved_no_pct: '{row} × {col}, solved: {name}',
      fg_correct_cell: '{name} locked in! ({pct}%)',
      fg_duplicate_player: '{name} is already used in another cell!',
      fg_elite_pull: 'ELITE PULL! {name} ({pct}%)',
      fg_give_up_msg: "Reveal all remaining cells and end today's Footy Grid?",
      fg_loss_msg: 'You solved {score}/9 cells. Total Rarity Score: {rarity}.',
      fg_loss_title: 'OUT OF GUESSES',
      fg_missed_label: 'Missed',
      fg_partial_msg: 'You solved {score}/9 cells. Total Rarity Score: {rarity}.',
      fg_partial_title: 'SOLID GRID!',
      fg_pick_from_dropdown: 'Please select a footballer from the dropdown.',
      fg_pnp_claimed: '{player} ({mark}) claimed {row} × {col} with {name}!',
      fg_pnp_missed: '{player} ({mark}) missed {row} × {col}!',
      fg_pnp_pick_cell: '{name} ({mark}) — Tap an open cell:',
      fg_pnp_three_in_row: '3-in-a-Row (Tiki-Taka-Toe)!',
      fg_pnp_turn_prompt: '{name} ({mark}) — {row} × {col}:',
      fg_rarity_label: 'Rarity',
      fg_select_cell: 'Tap any open cell on the 3x3 grid to enter a player',
      fg_surrender_msg: 'Grid revealed. You solved {score}/9 cells (Rarity: {rarity}).',
      fg_surrender_title: 'GRID REVEALED',
      fg_win_msg: 'Immaculate 9/9! Total Rarity Score: {rarity}.',
      fg_win_title: 'GRID COMPLETE!',
      fg_wrong_cell: '{name} does not match {row} × {col}.',
      game_anyone_but: 'Anyone But',
      game_career_flight: 'Career Flight',
      game_club_connect: 'Club Connect',
      game_footy_grid: 'Footy Grid',
      game_linem_up: "Lin'em Up",
      game_more_or_less: 'More or Less',
      game_passport_fc: 'Passport FC',
      game_played_with: 'Played With',
      game_player_chain: 'Player Chain',
      game_teammates: 'Teammates',
      game_this_and_that: 'This & That',
      game_top_scorers: 'Top Scorers',
      game_top_transfers: 'Top Transfers',
      game_transfer_destination: 'Transfer Destination',
      give_up: 'Give Up',
      give_up_confirm:
        'Are you sure you want to give up this match? Your current score will be recorded.',
      guess: 'GUESS',
      guessed: 'Guessed',
      hint: 'Hint',
      hints: 'Hints',
      ho_data: 'Data info',
      ho_match_actions: 'Match actions',
      ho_match_short: 'Match',
      ho_more: 'More options',
      ho_past: 'Past',
      ho_puz: 'Puzzle',
      home: 'Home',
      img_btn: 'IMAGE',
      img_err: 'PNG error.',
      img_ok: 'PNG saved!',
      img_saved: 'SAVED!',
      img_wait: 'CREATING...',
      label_guess_club: 'Guess club',
      label_guess_player: 'Guess player',
      lb_add_league_btn: '+ League',
      lb_back_to_standings: '← Back to standings',
      lb_cancel: 'Cancel',
      lb_close_aria: 'Close leaderboard',
      lb_code_copied: 'Invite code copied!',
      lb_col_games: 'GAMES',
      lb_col_player: 'PLAYER',
      lb_col_points: 'POINTS',
      lb_col_rank: 'RANK',
      lb_confirm_join_btn: 'Join League',
      lb_copy_code_btn: 'Copy Code',
      lb_copy_invite_link_btn: 'Copy Invite Link',
      lb_create_join_btn: '+ Create / Join',
      lb_create_league_btn: 'Create League',
      lb_create_league_desc: 'Start a private table for your group across all 14 daily games.',
      lb_create_league_error:
        'Could not create your private league right now. Check your connection and try again.',
      lb_create_league_title: 'Create a Private League',
      lb_creating: 'Creating...',
      lb_deeplink_code_only: 'Invite code {code}',
      lb_deeplink_heading: 'Join Private League',
      lb_deeplink_heading_named: 'Join "{name}"',
      lb_deeplink_members: '{count} members · Invite code {code}',
      lb_deeplink_modal_subtitle: 'Confirm your nickname to join this private friend league.',
      lb_deeplink_modal_title: 'LEAGUE INVITATION',
      lb_edit_nickname: 'Edit Nickname',
      lb_empty_all_time: 'No all-time scores posted yet. Be the first on the board!',
      lb_empty_daily: 'No scores posted yet today. Be the first on the board!',
      lb_empty_private: 'No members in this league yet. Share your invite code to compete!',
      lb_empty_weekly: 'No weekly scores posted yet. Be the first on the board!',
      lb_games_label: '{completed}/{total} games',
      lb_games_short: '{completed}/{total}',
      lb_games_uncapped: '{completed} games',
      lb_h2h_col_net_pts: 'Net Pts',
      lb_h2h_col_record: 'Record (W-D-L)',
      lb_h2h_col_rival: 'Rival',
      lb_h2h_col_shared: 'Shared',
      lb_h2h_draw: 'Draw',
      lb_h2h_empty:
        'Play the same daily puzzles as your league friends this week to build your Head-to-Head rivalry record.',
      lb_h2h_games_count: '{count} games',
      lb_h2h_games_one: '1 game',
      lb_h2h_loss: 'Loss',
      lb_h2h_no_me:
        'Save a nickname and complete a puzzle to track Head-to-Head records against your league.',
      lb_h2h_region_aria: 'Head-to-head rivalries',
      lb_h2h_rematch_btn: 'Rematch {name}',
      lb_h2h_summary: 'Your 7-Day Rivalry Record: {w}W - {d}D - {l}L across {games} shared puzzles',
      lb_h2h_win: 'Win',
      lb_h2h_you_vs: 'You {my} vs {rival}',
      lb_invalid_league_code: 'Enter a valid 6-character invite code.',
      lb_invalid_league_name: 'Enter a league name (2–24 characters).',
      lb_invite_code_heading: 'INVITE CODE',
      lb_invite_code_label: 'Invite code',
      lb_invite_code_placeholder: 'e.g. K7P9M2',
      lb_invite_copied: 'Invite link copied! Send it to friends.',
      lb_invite_friends: 'Invite Friends',
      lb_invite_wa_aria: 'Invite friends to {name} on WhatsApp',
      lb_join_cta: 'Join Daily Leaderboard',
      lb_join_inline_hint: 'Opt in to post today’s normalized score to the global standings.',
      lb_join_league_btn: 'Join League',
      lb_join_league_desc: 'Enter a 6-character code shared by a friend.',
      lb_join_league_error:
        'Could not join this league right now. Check your connection and try again.',
      lb_join_league_title: 'Join with Invite Code',
      lb_join_prompt: 'Set a nickname to post your daily score globally — no sign-up required.',
      lb_joining: 'Joining...',
      lb_jump_to_me: 'Jump to Me',
      lb_league_created_toast: 'League created! Share code {code} with friends.',
      lb_league_full: 'This league is full (50 members max).',
      lb_league_name_label: 'League name',
      lb_league_name_placeholder: 'e.g. Sunday 5-a-Side',
      lb_league_not_found: 'League not found. Check the 6-character invite code.',
      lb_leave_btn: 'Leave',
      lb_leave_confirm_btn: 'Confirm Leave',
      lb_leave_confirm_prompt: 'Leave "{name}"? You can rejoin anytime with code {code}.',
      lb_leave_league_error: 'Could not leave this league right now. Please try again.',
      lb_link_copied: 'Invite link copied!',
      lb_loading: 'Loading standings...',
      lb_manage_modal_subtitle:
        'Create a private group or join friends with a 6-character code — no sign-up required.',
      lb_manage_modal_title: 'PRIVATE FRIEND LEAGUES',
      lb_max_leagues: 'You can belong to at most 10 private leagues.',
      lb_modal_invite_hint: 'Challenge friends to climb the global board.',
      lb_modal_title: 'GLOBAL ARCADE LEADERBOARD',
      lb_nickname_invalid: 'Enter a nickname (2–16 characters).',
      lb_nickname_label: 'Leaderboard nickname',
      lb_nickname_placeholder: 'Nickname (2–16 chars)',
      lb_not_ranked_all_time: 'Play a daily game to appear on the all-time board.',
      lb_not_ranked_weekly: 'Play a daily game this week to appear on the weekly board.',
      lb_not_ranked_yet: 'Play a daily game to appear on today’s board.',
      lb_offline_error: 'Could not load global standings right now.',
      lb_png_creating: 'Creating...',
      lb_png_error: 'Could not create PNG card right now.',
      lb_png_saved: 'Rank PNG saved!',
      lb_post_game_saved_offline: 'Saved offline as {name}',
      lb_post_game_saved_offline_sub: 'Will sync to Daily Leaderboard when online.',
      lb_post_game_sync_pending: 'Saved locally as {name}',
      lb_post_game_sync_pending_sub: 'Could not sync right now — will retry automatically.',
      lb_post_game_synced: 'Synced to Daily Leaderboard as {name}',
      lb_post_game_syncing: 'Syncing to Daily Leaderboard as {name}...',
      lb_post_game_syncing_sub: 'Updating today’s standings...',
      lb_post_game_title: 'JOIN DAILY LEADERBOARD',
      lb_post_game_view: 'View Standings',
      lb_preview_league_error:
        'Could not load this league invite right now. Check your connection and try again.',
      lb_private_badge: 'Private League',
      lb_private_meta: 'Private League · {count} members',
      lb_private_standings_error: 'Could not load league standings right now.',
      lb_pts_unit: '{pts} pts',
      lb_rate_limited: 'Too many requests — please retry in {sec}s.',
      lb_remove_league_btn: 'Remove League',
      lb_retry_btn: 'Retry',
      lb_save_sync_btn: 'Save & Sync',
      lb_saved_toast: 'Leaderboard score synced!',
      lb_saving: 'Syncing...',
      lb_scope_global: 'Global',
      lb_scope_switcher_aria: 'League switcher',
      lb_search_no_results: 'No players match your search.',
      lb_search_placeholder: 'Search player...',
      lb_share_copied: 'Rank copied! Share it with friends.',
      lb_share_error: 'Could not copy right now. Please try again.',
      lb_share_group_aria: 'Share and invite actions',
      lb_share_invite_aria: 'Share invite for {name}',
      lb_share_invite_btn: 'Share Invite',
      lb_share_png: 'PNG Card',
      lb_share_png_aria: 'Download or share 1080x1080 rank image',
      lb_share_rank: 'Share My Rank',
      lb_share_wa_aria: 'WhatsApp: Share your rank',
      lb_standings_region_aria: 'Leaderboard standings',
      lb_submit_score_error:
        'Could not save your score right now. Check your connection and try again.',
      lb_subtitle_all_time: 'Cumulative normalized score across all daily games',
      lb_subtitle_daily: 'Combined normalized score across all 14 daily games (1,400 pts max)',
      lb_subtitle_h2h: 'Private League · {count} members · Rolling 7-day rivalries',
      lb_subtitle_weekly: 'Rolling 7-day normalized score across all daily games',
      lb_tab_all_time: 'All-Time',
      lb_tab_daily: 'Daily',
      lb_tab_h2h: 'Head-to-Head',
      lb_tab_weekly: 'Weekly',
      lb_timeframe_aria: 'Leaderboard timeframe',
      lb_title_all_time: 'ALL-TIME LEADERBOARD',
      lb_title_daily: 'DAILY LEADERBOARD',
      lb_title_weekly: 'WEEKLY LEADERBOARD',
      lb_total_players: '{count} players',
      lb_view_full: 'View Full Leaderboard',
      lb_you_badge: 'YOU',
      lb_you_named: 'You ({name})',
      lb_your_nickname_label: 'Your nickname',
      league_back_to_hub: 'BACK TO {league} HUB',
      league_pack_complete: '{league} · PACK COMPLETE',
      league_pack_progress_label: 'PACK PROGRESS',
      league_pack_progress_played: '{league} · {completed} / {total} PLAYED',
      league_play_daily_puzzle: 'PLAY DAILY PUZZLE',
      league_play_next: 'PLAY NEXT: {league} #{num}',
      listbox_matching_clubs: 'Matching clubs',
      listbox_matching_players: 'Matching players',
      lives: 'Lives',
      load_err: 'Could not load. Check your connection.',
      lobby_badges_count: '{count} Badges',
      lobby_cat_all: 'All',
      lobby_cat_connections: 'Connections',
      lobby_cat_logic: 'Criteria & Logic',
      lobby_cat_open_challenge: 'Open Challenge',
      lobby_cat_records: 'Stats & Lineups',
      lobby_cat_transfers: 'Transfers',
      lobby_cat_two_player: '2-Player',
      lobby_daily_sweep: 'DAILY SWEEP {completed}/{total}',
      lobby_empty_subtitle: "You've completed all challenges in this view.",
      lobby_empty_title: 'No challenges match these filters.',
      lobby_filter_categories_aria: 'Challenge categories',
      lobby_lives_many: '{count} lives',
      lobby_lives_one: '1 life',
      lobby_offline_ready: 'Offline Ready',
      lobby_offline_save: 'Save Offline',
      lobby_offline_saving: 'Saving...',
      lobby_remind_chip: 'Remind',
      lobby_remind_chip_aria: 'Remind me daily',
      lobby_reset_filters: 'Reset filters',
      lobby_reset_local_time: '00:00 UTC ({time} local)',
      lobby_saved_btn: 'SAVED!',
      lobby_showing_count: 'Showing {shown} of {total}',
      lobby_trophy_shelf: 'Trophy Shelf',
      lobby_unplayed_only: 'Unplayed only',
      lu_already_solved: '{name} was already solved!',
      lu_already_visible: '{name} is already visible in the starting lineup!',
      lu_already_wrong: 'You already guessed {name}!',
      lu_found_badge: '{found}/3 FOUND',
      lu_hint_aria_num: 'Hint for {team} {zone} #{num}',
      lu_hint_aria_slot: 'Hint for {team} {zone} starter {num}',
      lu_hint_title: 'Reveal nationality & detailed position hint',
      lu_lineups_revealed: 'Lineups revealed',
      lu_loss_msg: 'You found {score} of {max} missing starters from this classic encounter.',
      lu_missing_count: '{count} MISSING',
      lu_not_starter_ctx: 'Not in this match starting XI.',
      lu_not_starter_msg: "{name} was not in this match's starting XI.",
      lu_not_starter_title: 'NOT A STARTER',
      lu_partial_msg:
        'Solid effort! You found {score} of {max} missing starters in this classic encounter.',
      lu_solved_label: 'SOLVED',
      lu_spot_on: '⚽ Spot on! {name} unlocked! ({remaining} remaining)',
      lu_starter_hint_step: 'Starter #{num} hint',
      lu_starters_revealed: 'Missing starters revealed ({score}/{max}).',
      lu_win_msg: 'Sensational! You identified all 6 missing starters from {clash}!',
      m_eb: 'MILESTONE UNLOCKED',
      m_er: 'Earned {date}',
      m_ex: 'Mode Explorer',
      m_p: 'Precision ×{count}',
      m_s: '{count}-Day Streak',
      m_sb: 'Share Badge',
      m_sw: 'Clean Sweep',
      m_swn: 'Clean Sweep ×{count}',
      m_w: '{count} Wins',
      manual_copy_prompt: 'Copy your result manually:',
      modal_action_zone_label: 'Daily progress and next puzzle',
      modal_back_to_hub_cta: 'BACK TO HUB',
      modal_close_aria: 'Close result modal',
      modal_league_action_zone_label: 'Pack progress and next puzzle',
      modal_share_daily_scorecard_btn: 'SHARE DAILY SCORECARD',
      modal_time_label: 'Time',
      mol_anchor_badge: 'ANCHOR',
      mol_breakdown_title: 'ROUND BREAKDOWN',
      mol_challenger_badge: 'CHALLENGER',
      mol_correct_toast: 'Correct! {name} has {val} {stat} ✅',
      mol_kbd_hint: 'When focused on More/Less: ↑ / M for More · ↓ / L for Less',
      mol_less_btn: 'LESS',
      mol_loss_msg: 'Out of lives on Round {round}! Final score: {score}/{total}.',
      mol_more_btn: 'MORE',
      mol_partial_msg: 'You completed all {total} rounds with {score}/{total} right!',
      mol_prompt:
        'Does {challenger} have MORE or LESS {challengerStat} than {anchor} has {anchorStat} ({anchorVal})?',
      mol_round_of: 'Round {round}/{total}',
      mol_score_of: 'Score: {score}/{total}',
      mol_stat_club_appearances: 'Club Appearances',
      mol_stat_club_assists: 'Club Assists',
      mol_stat_club_goals: 'Club Goals',
      mol_stat_international_caps: 'International Caps',
      mol_stat_international_goals: 'International Goals',
      mol_stat_overall_total_appearances: 'Career Appearances',
      mol_stat_overall_total_goals: 'Career Goals',
      mol_subtitle: 'Compare Verified Career Stats Across 10 Rounds',
      mol_surrender_msg: 'You ended the run early. Final score: {score}/{total}.',
      mol_surrender_title: 'GAVE UP',
      mol_surrender_zero_msg: 'You gave up before making a guess. Final score: 0/{total}.',
      mol_title: 'MORE OR LESS',
      mol_win_msg: 'You conquered the {total}-round chain with {lives} lives left!',
      mol_wrong_toast: 'Wrong! {name} has {val} {stat} — lost 1 life',
      more_daily_challenges: 'MORE DAILY CHALLENGES',
      mystery_player_label: 'THE MYSTERY PLAYER',
      mystery_player_was_label: 'THE MYSTERY PLAYER WAS',
      nav_primary_aria: 'Primary navigation',
      next: 'Next',
      next_puzzle_in: 'Next puzzle in',
      no_matches: 'No matching players found',
      no_matches_club: 'No matching clubs found',
      oc_banner_active: 'Open Challenge · {creator} · {count} played',
      oc_banner_waiting: 'Open Challenge · {creator} · Waiting for scores',
      oc_btn_aria: 'Open Challenge',
      oc_close_aria: 'Close Open Challenge',
      oc_col_lives: 'Lives',
      oc_col_player: 'Player',
      oc_col_rank: '#',
      oc_col_score: 'Result',
      oc_col_time: 'Time',
      oc_copy_failed: 'Could not copy link automatically.',
      oc_copy_link: 'Copy Link',
      oc_create_cta: 'Create & Copy Link',
      oc_create_failed:
        "Couldn't create your Open Challenge right now. Check your connection and try again.",
      oc_create_heading: 'Create Open Challenge',
      oc_create_sub:
        'Share one link so any number of friends can play this exact puzzle and compare rankings live.',
      oc_created_by: 'Created by {name}',
      oc_created_toast: 'Open Challenge link copied! Share it with friends.',
      oc_creating: 'Creating...',
      oc_empty_desc:
        'Finish the puzzle or share the link so friends can join and post their scores.',
      oc_empty_title: 'Waiting for the first score',
      oc_fetch_failed: "Couldn't load this Open Challenge right now. Please try again.",
      oc_host_badge: 'HOST',
      oc_join_cta: 'Join & Play',
      oc_join_heading: 'Join Open Challenge',
      oc_join_invited_by: '{name} invited you to this Open Challenge',
      oc_join_next_round_cta: 'Join Next Round',
      oc_join_one_player: '1 player finished',
      oc_join_players_count: '{count} players finished',
      oc_join_zero_players: 'Be the first to set a score!',
      oc_leaderboard_region_aria: 'Open Challenge leaderboard',
      oc_limit_reached:
        'This Open Challenge is full — your score couldn’t be added to the leaderboard.',
      oc_link_copied: 'Challenge link copied!',
      oc_load_error_banner:
        "Couldn't load this Open Challenge right now — check your connection or play solo.",
      oc_modal_create_cta: 'Create Open Challenge',
      oc_name_label: 'Your display name',
      oc_name_placeholder: 'Enter your name (max 16)',
      oc_name_required: 'Please enter your name to continue.',
      oc_next_round_network_error:
        "Couldn't load the next round. Check your connection and try again.",
      oc_next_round_not_found: 'Next round challenge is no longer available.',
      oc_not_found: 'This Open Challenge link was not found or has expired — play solo instead!',
      oc_pending_badge: 'Pending sync',
      oc_pending_notice: 'Score saved locally — couldn’t reach the leaderboard yet.',
      oc_play_now: 'Play Puzzle',
      oc_rate_limited: 'Server is busy right now — please wait a moment and try again.',
      oc_rate_limited_load:
        'Open Challenge is busy right now — please wait a moment and try again, or play solo.',
      oc_rate_limited_load_sec:
        'Open Challenge is busy right now — please wait {sec}s and try again, or play solo.',
      oc_rate_limited_refresh:
        'Live leaderboard is busy — please wait a moment before refreshing again.',
      oc_rate_limited_refresh_sec:
        'Live leaderboard is busy — please wait {sec}s before refreshing again.',
      oc_rate_limited_sec: 'Server is busy right now — please wait {sec}s and try again.',
      oc_refresh: 'Refresh',
      oc_refresh_aria: 'Refresh leaderboard',
      oc_refresh_cached_error: "Couldn't refresh live rankings. Showing last saved standings.",
      oc_refresh_error: "Couldn't refresh live rankings right now. Please try again.",
      oc_refreshing: 'Refreshing...',
      oc_rematch_all_done_cta: 'All Done! Browse Open Challenges',
      oc_rematch_coalesced_other_puzzle: 'A friend started Round 2 on another puzzle — opening it!',
      oc_rematch_coalesced_same_puzzle:
        'A friend already started Round 2 — joined their leaderboard!',
      oc_rematch_next_cta: 'Next Puzzle Rematch: {game}',
      oc_retry_cta: 'Try Again',
      oc_retrying: 'Syncing...',
      oc_returning_notice:
        'Welcome back, {name}! Your result is already recorded on this leaderboard.',
      oc_scope_mismatch_aria: 'Different puzzle challenge',
      oc_scope_mismatch_banner: 'This Open Challenge is for {target}, not this puzzle.',
      oc_scope_mismatch_cta: 'Open Puzzle',
      oc_series_aria: 'Open Challenge series tally',
      oc_series_draws_short: '{d}D',
      oc_series_round_label: 'SERIES (ROUND {round})',
      oc_series_share_line: '🏆 Series (Round {round}): {tally}',
      oc_series_wdl_short: '{w}W-{d}D-{l}L',
      oc_share_challenge: 'Share Challenge',
      oc_share_image: 'Share Image',
      oc_share_url_aria: 'Challenge share link',
      oc_stat_best_time: 'Best Time',
      oc_stat_players: 'Players',
      oc_stat_solved: 'Solved',
      oc_submit_unsynced:
        "Score saved on this device, but couldn't sync to the live leaderboard right now.",
      oc_sync_expired: 'Your local score expired before it could be synced to the leaderboard.',
      oc_sync_not_found:
        'This Open Challenge is no longer available — your score couldn’t be synced.',
      oc_sync_retry_exhausted:
        'Couldn’t sync your score after multiple attempts. Your result remains saved on this device.',
      oc_sync_scope_mismatch:
        'This Open Challenge belongs to a different puzzle — your score wasn’t submitted.',
      oc_sync_still_pending: 'Still couldn’t sync. We’ll keep your score queued.',
      oc_sync_success: 'Score synced to the leaderboard!',
      oc_tiebreak_note: 'Ranked by: Score → Lives left → Rarity → Solve time',
      oc_tiebreak_note_lower: 'Ranked by: Win → Fewest clues → Lives → Rarity → Time',
      oc_title: 'Open Challenge',
      oc_updated_now: 'Updated just now',
      oc_view_board: 'View Leaderboard',
      oc_waiting_friends:
        'You’re on the board! Share the link to invite friends and refresh for live rankings.',
      oc_you_badge: 'YOU',
      outcome_lineups_completed: 'LINEUPS COMPLETED!',
      outcome_loss_default_msg: 'Out of lives! Better luck tomorrow.',
      outcome_loss_title: 'GAME OVER',
      outcome_match_completed: 'MATCH COMPLETED',
      outcome_missed: 'Missed',
      outcome_partial_default_msg:
        'You reached the final whistle! Score: {score}/{maxScore}. Not a clean sheet, but a resilient shift.',
      outcome_partial_title: 'GRITTY FINISH!',
      outcome_perfect_title: 'MASTERMIND!',
      outcome_revealed: 'Revealed',
      outcome_solid_effort: 'SOLID EFFORT!',
      outcome_solved: 'Solved',
      outcome_win_title: 'COMPLETED!',
      passport_difficulty_easy: 'Easy',
      passport_difficulty_hard: 'Hard',
      passport_difficulty_medium: 'Medium',
      passport_difficulty_unicorn: 'The Unicorn',
      passport_eligible_players: '{count} Eligible Players',
      passport_modal_loss_msg: 'Tough break! You completed {score} of {total} steps for {club}.',
      passport_modal_loss_title: 'OUT OF LIVES!',
      passport_modal_partial_msg:
        'Ladder survived! You completed {score} of {total} passport steps for {club}.',
      passport_modal_partial_title: 'LADDER SURVIVED!',
      passport_modal_surrender_msg:
        'You ended the ladder early with {score} of {total} steps for {club}.',
      passport_modal_surrender_title: 'GAVE UP',
      passport_modal_win_msg: 'Outstanding! You mastered the nationality ladder for {club}.',
      passport_modal_win_title: 'LADDER CONQUERED!',
      passport_skipped: 'Skipped',
      passport_solved_player: 'Solved: {player}',
      passport_unfinished: 'Unfinished',
      passport_view_all_qualifying: 'View all {count} qualifying players',
      pc_active_badge: 'ACTIVE',
      pc_badge_instant_win: 'INSTANT WIN ⭐️',
      pc_badge_skipped: 'SKIPPED',
      pc_badge_solved: 'SOLVED',
      pc_chain_completed_title: 'CHAIN COMPLETED!',
      pc_chain_survived_title: 'CHAIN SURVIVED!',
      pc_clubs_label: 'Clubs:',
      pc_complete_prev_step: 'Complete Step {step} to reveal next constraint',
      pc_current_step: 'CURRENT STEP {step}',
      pc_give_up_msg:
        'Are you sure you want to give up? The mystery player and full chain will be revealed.',
      pc_instant_win_modal_msg:
        'Incredible football IQ! You identified {player} directly and cracked the chain.',
      pc_instant_win_title: 'INSTANT WIN!',
      pc_instant_win_toast_msg: 'You guessed the Player of the Day ({player}) directly!',
      pc_instant_win_toast_title: '⭐️ INSTANT WIN! ⭐️',
      pc_load_error:
        'Could not load the full footballers list. Check your connection and reopen to try again.',
      pc_loading_valid: 'Loading valid footballers...',
      pc_loss_modal_msg:
        "Tough luck! Today's mystery player was {player}. Review the full chain below!",
      pc_loss_modal_msg_league:
        'Tough luck! The mystery player was {player}. Review the full chain below!',
      pc_must_have_played: 'Must have played for all {count} clubs / teams:',
      pc_partial_modal_msg:
        'You navigated the teammate chain to {player}! Solved {score} of {total} links.',
      pc_played_for: 'Played for: ',
      pc_show_more: 'Show more ({remaining} remaining)',
      pc_show_valid: 'Show all {count} valid footballers',
      pc_skipped: 'Skipped',
      pc_skipped_step_toast: 'Skipped Step {step}. Next constraint unlocked!',
      pc_step_club: 'Step {step}: + {club}',
      pc_step_criteria_label: 'STEP {step} CRITERIA — NAME ANY PLAYER WHO PLAYED FOR:',
      pc_step_locked: 'Step {step} — Locked',
      pc_step_meta: 'STEP {num} · {club}',
      pc_step_solved_msg: '{player} meets all active constraints!',
      pc_step_solved_title: 'STEP SOLVED!',
      pc_var_overruled_msg: 'VAR Overruled: Step {step} solved with "{player}"!',
      pc_win_modal_msg: 'Masterclass! You connected every club in the chain to reveal {player}.',
      pc_wrong_guess_msg: '{player} did not play for {clubs}. Lost 1 life.',
      pc_wrong_guess_title: 'WRONG GUESS',
      pc_your_pick: 'Your pick: ',
      pf_already_guessed_player: 'You already guessed {player}!',
      pf_complete_prev_stamp: 'Complete Stamp #{num} to reveal destination',
      pf_give_up_msg: 'Are you sure you want to give up? The full ladder answers will be revealed.',
      pf_in_progress: 'In Progress',
      pf_incorrect_guess_msg: '{player} did not represent {club} with {nat}. Lost 1 life.',
      pf_incorrect_guess_title: 'INCORRECT GUESS',
      pf_initials_label: 'Initials: {initials}',
      pf_keep_trying: 'KEEP TRYING',
      pf_locked_label: 'Locked',
      pf_locked_upper: 'LOCKED',
      pf_only_one_unicorn: 'Only 1 Qualifying Unicorn!',
      pf_player_not_recognized: 'Player not recognized. Please pick from the dropdown.',
      pf_pos_label: 'Position: {pos}',
      pf_qualifying_players: '{count} Qualifying Players',
      pf_share_step: 'Step {num}',
      pf_skip_stamp_confirm: 'SKIP STAMP',
      pf_skip_stamp_msg: 'Skip this nationality stamp and proceed to the next country?',
      pf_skip_stamp_title: 'SKIP THIS STAMP?',
      pf_stamp_collected_msg: '{player} played for {club} & {nat}!',
      pf_stamp_collected_title: 'STAMP COLLECTED!',
      pf_stamp_skipped: 'Stamp skipped.',
      pf_stamp_title: 'Stamp #{num}',
      pf_stamp_upper: 'STAMP #{num}',
      pf_step_prompt_localized: 'STEP {step} — NAME {demonym} PLAYER FOR {club}:',
      pf_total_qualifying: '{count} total qualifying',
      pf_unicorn_stamp: 'The Unicorn Stamp',
      pf_valid_label: 'Valid:',
      pf_var_overruled_msg: 'VAR Overruled: {nat} stamp unlocked with "{player}"!',
      pf_your_answer: 'Your answer:',
      pfc_input_placeholder: 'Type any {demonym} footballer who played for {club}...',
      play_next_game: 'PLAY NEXT: {game}',
      played: 'Played',
      played_streak: 'Played Streak',
      player_profile_link_aria: 'View {name} on Transfermarkt',
      png_preview_close: 'Close PNG preview',
      png_preview_loading: 'Rendering PNG scorecard…',
      png_preview_title: 'YOUR SHARE CARD',
      png_save_btn: 'SAVE PNG',
      png_share_btn: 'SHARE IMAGE',
      popup_blocked_copied_toast: 'Pop-up blocked — result copied to clipboard! 📋',
      popup_blocked_manual_toast: 'Pop-up blocked — copy your result below.',
      post_game_completed: 'Game Completed',
      prev: 'Prev',
      puzzle: 'PUZZLE',
      puzzle_badge_current: 'PUZZLE #{num}',
      puzzle_badge_past: 'PUZZLE #{num} — PAST',
      puzzle_pill: 'Puzzle #{num}',
      pw_all_clues_revealed: 'All 5 teammate clues are already revealed!',
      pw_already_guessed_err: 'You already guessed this player!',
      pw_brilliant_title: 'BRILLIANT!',
      pw_clue_1: 'CLUE 1 · 20TH MOST FREQUENT 🔥',
      pw_clue_2: 'CLUE 2 · 10TH MOST FREQUENT 🧠',
      pw_clue_3: 'CLUE 3 · 5TH MOST FREQUENT ⚡',
      pw_clue_4: 'CLUE 4 · 2ND MOST FREQUENT 🎯',
      pw_clue_5: 'CLUE 5 · #1 MOST FREQUENT 🎁',
      pw_clue_fallback: 'CLUE {num}',
      pw_clue_revealed_toast: 'Clue {num} revealed!',
      pw_deduced_in_clues: 'You deduced {player} in {count} clue(s)!',
      pw_deduced_restore: 'You deduced {player}!',
      pw_give_up_msg: 'Are you sure you want to give up? The mystery player will be revealed.',
      pw_keep_guessing: 'KEEP GUESSING',
      pw_loss_league: 'The mystery player was {player}. Ready for the next puzzle!',
      pw_loss_restore: 'The mystery player was {player}.',
      pw_loss_tomorrow: 'The mystery player was {player}. Better luck tomorrow!',
      pw_magnificent_title: 'MAGNIFICENT!',
      pw_matches_label: 'Matches',
      pw_matches_together_toast: '💡 {name} played {count} matches together!',
      pw_matches_together_toast_one: '💡 {name} played {count} match together!',
      pw_matches_with: 'Matches with {name}',
      pw_mystery_player_match: "{player} is today's mystery player!",
      pw_mystery_revealed: 'Mystery player revealed.',
      pw_nat_hint_label: 'Nationality hint',
      pw_not_mystery_player: '{player} is not the mystery player of the day!',
      pw_pos_hint_label: 'Position hint',
      pw_reveal_matches_title: 'Reveal matches together',
      pw_reveals_after: 'Reveals after incorrect guess or skip',
      pw_skip_clue_confirm: 'SKIP CLUE',
      pw_skip_clue_msg: 'Are you sure you want to reveal Clue {num} without submitting a guess?',
      pw_skip_clue_title: 'SKIP CLUE?',
      pw_skipped_to_clue: 'Skipped to Clue {num}',
      pw_unlocked_clue: 'Unlocked Clue {num}.',
      pw_unlocked_clue_clubs: 'Unlocked Clue {num}: Played with {name} at {clubs}.',
      pw_unlocked_clue_player: 'Unlocked Clue {num}: Played with {name}.',
      pwa_badge_app: 'App',
      pwa_banner_desc: 'Install for instant daily quizzes & streak tracking!',
      pwa_close_label: 'Close',
      pwa_dismiss_label: 'Dismiss banner',
      pwa_fallback_guidance:
        'Tap your browser settings menu (⋮) and select "Install App" or "Add to Home Screen".',
      pwa_icon_alt: 'Playmaker Icon',
      pwa_install_btn: 'Install',
      pwa_install_label: 'Install App',
      pwa_ios_desc:
        'Install this app on your iPhone or iPad for the best fullscreen arcade experience:',
      pwa_ios_done: 'Got It!',
      pwa_ios_step1_post: "button {icon} in Safari's toolbar",
      pwa_ios_step1_pre: 'Tap the',
      pwa_ios_step1_share: 'Share',
      pwa_ios_step2_add: 'Add to Home Screen',
      pwa_ios_step2_pre: 'Scroll down and tap',
      pwa_ios_title: 'Install Playmaker',
      rarity_badge_missed_sr: 'Missed slot penalty {weight}',
      rarity_badge_pick_live_sr: 'Picked by {weight}% of players today, lower is rarer',
      rarity_badge_pick_sr: 'Rarity score {weight}, lower is rarer',
      rarity_badge_popular_live_sr: 'Most popular pick today, {weight}% of players',
      rarity_badge_popular_sr: 'Most popular rarity score {weight}',
      rarity_badge_rarest_live_sr: 'Rarest pick, {weight}% of players',
      rarity_badge_rarest_sr: 'Rarest possible rarity score {weight}',
      rarity_breakdown_caption:
        'Per-pick rarity comparison against most popular and rarest possible answers',
      rarity_breakdown_region: 'Per-pick rarity breakdown',
      rarity_breakdown_toggle: 'View pick breakdown',
      rarity_col_pick: 'Your Pick',
      rarity_col_popular: 'Most Pop.',
      rarity_col_rarest: 'Rarest',
      rarity_est: 'Estimated rarity',
      rarity_missed_label: 'Missed',
      rarity_rarest_pick: 'Rarest Pick',
      rarity_score: 'Rarity Score',
      rarity_share_line: '💎 Rarity Score: {score} ({tier})',
      rarity_status_estimated: 'Estimated · Live picks unlock at 20 plays',
      rarity_status_live: 'Live community picks · {count} players',
      rarity_status_live_generic: 'Live community picks',
      rarity_tier_crowd_fav: 'Crowd Favorite',
      rarity_tier_cult_hero: 'Cult Hero',
      rarity_tier_deep_cut: 'Deep Cut',
      rarity_tier_household: 'Household Name',
      rarity_tier_unicorn: 'Unicorn',
      rarity_tooltip: 'Lower is rarer (1–99 per pick, +100 per missed slot)',
      rarity_tooltip_live:
        'Lower is rarer (1%–99% of today’s players per pick, +100 per missed slot)',
      rem_cal_or: 'Or add to calendar:',
      rem_cta: 'Set Daily Reminder',
      rem_desc: 'Choose when to get reminded before the 00:00 UTC reset',
      rem_desc_local: 'Choose when to get reminded before the {resetTime} reset',
      rem_ics: 'Download .ics',
      rem_lbl: 'Daily Reminder Time',
      rem_push_active_short: 'Push · {time}',
      rem_push_err_api: 'Server could not save reminder. Retry.',
      rem_push_err_generic: 'Could not save push reminder. Retry.',
      rem_push_err_missing_sub: 'Subscription expired. Retry or re-enable push.',
      rem_push_err_network: 'Connection failed. Retry.',
      rem_push_err_offline: 'Offline. Reconnect and retry.',
      rem_push_lbl: 'Push Notifications',
      rem_push_retry: 'Retry',
      rem_push_saving: 'Saving {time}...',
      rem_sub: 'DAILY REMINDERS',
      results_available_many: '{count} results available',
      results_available_one: '1 result available',
      resume_next_game: 'RESUME: {game}',
      reveal_matches_aria: 'Reveal Matches for {name} (Clue #{num})',
      reveal_matches_btn: 'Reveal Matches',
      rollover_cta: "Play Today's Puzzle",
      rollover_desc: "Refresh to play today's daily puzzle.",
      rollover_dismiss: 'Dismiss',
      rollover_title: "Today's new puzzle is live!",
      row_hint_aria: 'Reveal all hints for row #{num}',
      row_reveal_aria: 'Reveal player for row #{num}',
      score: 'Score',
      searching: 'Searching...',
      settings_btn_aria: 'Display settings',
      settings_close_aria: 'Close settings',
      settings_dark_theme_desc: 'Use a dark stadium surface. Turn off for Light Mode.',
      settings_dark_theme_label: 'Dark Theme',
      settings_dark_theme_off_announce: 'Light mode enabled.',
      settings_dark_theme_on_announce: 'Dark theme enabled.',
      settings_high_contrast_desc:
        'For improved color vision. Uses orange and sky blue for states and shared grids.',
      settings_high_contrast_label: 'High Contrast Mode',
      settings_high_contrast_off_announce: 'High contrast mode disabled.',
      settings_high_contrast_on_announce: 'High contrast mode enabled.',
      settings_subtitle: 'DISPLAY PREFERENCES',
      settings_title: 'Settings',
      sfx_desc: 'Audio cues & haptics.',
      sfx_label: 'Sound Effects',
      sfx_off: 'Sound off.',
      sfx_on: 'Sound on.',
      share: 'Share',
      share_card_league_permalink: '{league} · #{num} PERMALINK',
      share_card_permalink: 'YOUR SHARE CARD · #{num} PERMALINK',
      share_challenge: 'Can you beat my score?',
      share_success_toast: 'Result shared!',
      shortcuts_action_close: 'Close modal or list',
      shortcuts_action_focus_input: 'Focus guess input',
      shortcuts_action_hint: 'Reveal hint',
      shortcuts_action_more_or_less_less: 'Choose Less (when focused)',
      shortcuts_action_more_or_less_more: 'Choose More (when focused)',
      shortcuts_action_stats: 'Open statistics',
      shortcuts_action_submit: 'Submit autocomplete pick',
      shortcuts_action_toggle_help: 'Toggle shortcuts guide',
      shortcuts_close_aria: 'Close keyboard shortcuts',
      shortcuts_footer_aria: 'Press ? for shortcuts',
      shortcuts_footer_note: 'Shortcuts pause automatically while typing in an input.',
      shortcuts_footer_prefix: 'Press',
      shortcuts_footer_suffix: 'for shortcuts',
      shortcuts_subtitle: 'DESKTOP CONTROLS',
      shortcuts_title: 'Keyboard Shortcuts',
      skip: 'Skip',
      skip_to_main: 'Skip to main content',
      slot_hint_aria: 'Reveal hint for {label} slot #{num}',
      slot_hint_title: 'Reveal hint for this slot',
      starter_hint_aria: 'Hint for {team} {zone} #{num}',
      starter_hint_aria_no_num: 'Hint for {team} {zone} starter {index}',
      stats_backup_btn: 'Backup / Restore',
      stats_btn_aria: 'View statistics',
      stats_cal_aria: 'Monthly Streak Calendar',
      stats_cal_detail_browse_archive: 'Open 90-Day Archive',
      stats_cal_detail_frozen_note: 'A Streak Freeze protected your streak on this date.',
      stats_cal_detail_no_games: 'No daily puzzles completed on this date.',
      stats_cal_detail_play_archive: 'Play Archive',
      stats_cal_detail_play_today: 'Play Today',
      stats_cal_detail_played_heading: 'Played on this day',
      stats_cal_detail_repair_cta: "Repair Yesterday's Streak",
      stats_cal_detail_repair_note: 'Complete 1 yesterday archive puzzle to restore your streak.',
      stats_cal_detail_repaired_note: 'You repaired your streak on this date.',
      stats_cal_empty: 'No streak activity recorded this month yet.',
      stats_cal_frozen: 'Frozen',
      stats_cal_future: 'Upcoming',
      stats_cal_missed: 'Missed',
      stats_cal_next: 'Next month',
      stats_cal_played: 'Played',
      stats_cal_prev: 'Previous month',
      stats_cal_repaired: 'Repaired',
      stats_cal_today: 'Today',
      stats_close_aria: 'Close statistics',
      stats_clue_distribution: 'Clue Distribution',
      stats_empty_state: "Complete today's puzzle to see your score distribution.",
      stats_missed: 'Missed',
      stats_score_distribution: 'Score Distribution',
      stats_tab_calendar: 'Calendar',
      stats_title: 'Statistics',
      step_reveal_aria: 'Reveal this step (costs 1 life)',
      streak: 'Streak',
      streak_comeback_freeze_desc:
        'Play 1 game today before {resetTime} to apply your Streak Freeze and keep it alive.',
      streak_comeback_freeze_short_desc: '1 game today · {resetTime}',
      streak_comeback_freeze_short_title: '{count}-day streak protected',
      streak_comeback_freeze_title: 'Your {count}-day Played Streak is protected!',
      streak_comeback_freeze_title_one: 'Your {count}-day Played Streak is protected!',
      streak_comeback_frozen_desc:
        'Yesterday is covered by a Streak Freeze. Complete 1 game today before {resetTime} to extend your streak.',
      streak_comeback_play_cta: 'Play Today to Save',
      streak_comeback_play_cta_short: 'Play',
      streak_comeback_repair_cta: "Repair Yesterday's Puzzle",
      streak_comeback_repair_cta_short: 'Repair',
      streak_comeback_repair_desc:
        'Complete 1 yesterday archive puzzle before {resetTime} to restore your streak.',
      streak_comeback_repair_short_desc: '1 yesterday puzzle · {resetTime}',
      streak_comeback_repair_short_title: '{count}-day streak repairable',
      streak_comeback_repair_title: 'Your {count}-day Played Streak can be repaired!',
      streak_comeback_repair_title_one: 'Your {count}-day Played Streak can be repaired!',
      streak_day1_nudge_desc:
        'You started a 1-day streak yesterday. Complete 1 game before {resetTime} to reach Day 2.',
      streak_day1_nudge_short_desc: '1 game today · {resetTime}',
      streak_day1_nudge_short_title: 'Make it a 2-day streak!',
      streak_day1_nudge_title: 'Make it a 2-day streak today!',
      streak_freeze_earned: '+1 Freeze earned',
      streak_freeze_used: 'Freeze applied',
      streak_freezes_label: 'Freezes',
      streak_modal_repair_cta: 'Repair Yesterday',
      streak_modal_repair_prompt: 'Restore your {count}-day streak',
      streak_modal_repair_prompt_one: 'Restore your {count}-day streak',
      streak_pill_freeze_ready: 'FREEZE READY',
      streak_pill_frozen_grace: 'PROTECTED',
      streak_pill_repairable: 'REPAIRABLE',
      streak_repaired_msg: 'Yesterday repaired',
      streak_risk_cta: 'Remind Me',
      streak_risk_desc: 'Complete 1 game today before {resetTime}.',
      streak_risk_dismiss_aria: 'Dismiss streak alert',
      streak_risk_freeze_note: '{count} freeze ready',
      streak_risk_play_cta: 'Play {game}',
      streak_risk_play_cta_short: 'Play',
      streak_risk_play_fallback: 'Play Next Game',
      streak_risk_short_desc: '1 game today · {resetTime}',
      streak_risk_short_title: '{count}-day streak at risk',
      streak_risk_short_title_one: '{count}-day streak at risk',
      streak_risk_title: 'Your {count}-day Played Streak is at risk!',
      streak_risk_title_one: 'Your {count}-day Played Streak is at risk!',
      streak_tag_freeze_ready: 'Freeze Ready',
      streak_tag_frozen_grace: 'Protected',
      streak_tag_repairable: 'Repairable',
      submit: 'SUBMIT',
      switch_to: 'Español',
      switch_to_en_title: 'Switch to English',
      switch_to_es_title: 'Switch to Spanish',
      switch_to_pt_title: 'Switch to Portuguese',
      tagline_anyone_but: 'Inverse trivia: guess anyone except the star',
      tagline_career_flight: 'Deduce a mystery star from their chronological flight map',
      tagline_club_connect: '5 players, 1 club signed them all',
      tagline_footy_grid: 'Solve the 3x3 football grid in 9 guesses or duel in Pass & Play',
      tagline_linem_up: 'Guess the missing starters from historic matches',
      tagline_more_or_less: 'Compare career stats across a sliding chain of stars',
      tagline_passport_fc: 'Collect nationality stamps for a mystery club',
      tagline_played_with: '5 teammates revealed by appearances together',
      tagline_player_chain: 'Connect consecutive clubs through shared teammates',
      tagline_teammates: "Name 10 teammates of today's star from photos",
      tagline_this_and_that: 'Name footballers who match BOTH statements',
      tagline_top_scorers: 'Name the top goalscorers',
      tagline_top_transfers: 'Guess the record signings',
      tagline_transfer_destination: "Guess a player's career path",
      tat_all_found: 'All players found!',
      tat_already_completed_msg:
        'You already completed this challenge today. Final score: {score} / {total}.',
      tat_already_completed_title: 'PUZZLE ALREADY COMPLETED',
      tat_already_guessed: 'You already guessed this player!',
      tat_correct_toast: 'Correct! {name} matches both statements!',
      tat_hint_toast: 'Hint #{num}: {nat} · {pos}',
      tat_loss_msg: 'You uncovered {score} out of {total} matching players.',
      tat_loss_title: 'GAME OVER',
      tat_partial_msg: 'Great knowledge! You uncovered {score} out of {total} matching players.',
      tat_partial_title: 'SOLID EFFORT!',
      tat_players_found: '{score} / {total} players found',
      tat_reveal_cancel: 'CANCEL',
      tat_reveal_confirm: 'REVEAL',
      tat_reveal_msg: 'Are you sure you want to reveal this player? It will count as missed.',
      tat_reveal_title: 'REVEAL PLAYER?',
      tat_surrender_msg:
        'Challenge surrendered. You uncovered {score} out of {total} matching players.',
      tat_surrender_title: 'SURRENDERED',
      tat_var_approved: 'VAR Approved! {name} matches both statements.',
      tat_win_msg: 'Flawless intersection! You identified every qualifying footballer.',
      tat_win_title: 'MASTERMIND',
      tat_wrong_msg: '{name} does not match both statements! Lost 1 life.',
      tat_wrong_title: 'INCORRECT!',
      tat_wrong_toast: '{name} does not match both statements!',
      td_career_revealed: 'Career path revealed.',
      td_career_solved_title: 'CAREER SOLVED!',
      td_career_survived_title: 'CAREER SURVIVED!',
      td_correct_club_msg: '{club} is correct!',
      td_from_label: 'FROM',
      td_give_up_msg: 'Are you sure you want to give up and reveal the full career path?',
      td_guess_club_before: 'GUESS CLUB BEFORE {club}',
      td_incorrect_club_msg: '{club} is not the previous club. Lost 1 life.',
      td_initial_step_label: 'GUESS DESTINATION FOR STEP 1',
      td_loss_msg: "You couldn't predict the entire career path.",
      td_partial_msg:
        'Resilient finish! You navigated the full career timeline, scoring {score} of {total} clubs.',
      td_reveal_step_msg:
        'Are you sure you want to reveal the previous club for this step? It will count as unsolved/incorrect.',
      td_reveal_step_title: 'REVEAL STEP?',
      td_season_label: 'Season: {year}',
      td_step_num: 'Step {step}',
      td_step_ok_to: 'Step {step}: {club} → {dest}',
      td_step_revealed: 'Step {step} revealed',
      td_step_revealed_to: 'Step {step} revealed (→ {dest})',
      td_step_solved: 'Step {step} solved',
      td_step_wrong_to: 'Step {step}: transfer to {dest}',
      td_to_label: 'TO',
      td_var_approved_step: 'VAR approved · Step {step}',
      td_var_approved_step_to: 'VAR approved · Step {step} (→ {club})',
      td_win_msg: 'Brilliant! You predicted the complete transfer trajectory.',
      teammates_breakdown_title: 'ROUND BREAKDOWN',
      teammates_correct_toast: 'Correct! It is {name} ⚽',
      teammates_guessed_badge: 'Guessed',
      teammates_hint_btn: 'Hint: Shared Clubs',
      teammates_hint_nat_btn: 'Hint: Nationality',
      teammates_matches_together: '{count} matches together',
      teammates_matches_together_one: '{count} match together',
      teammates_name_btn: 'SUBMIT',
      teammates_nat_hint_toast: 'Nationality: {nat} 💡',
      teammates_peak_value: 'Peak: €{val}M',
      teammates_player_portrait_alt: 'Player portrait',
      teammates_round_of: 'Round {round}/10',
      teammates_round_title: 'Round {round}',
      teammates_shared_clubs: 'Shared Club(s)',
      teammates_skip_btn: 'SKIP',
      teammates_skipped_badge: 'Skipped',
      teammates_skipped_toast: 'Skipped — it was {name}',
      teammates_subtitle: "Name 10 Teammates of Today's Star",
      teammates_teammate_num_alt: 'Teammate #{num}',
      teammates_title: 'TEAMMATES',
      teammates_who_is: 'Who is this teammate?',
      teammates_wrong_guess: 'Not {name} — try again or use a hint!',
      this_and_that_locked_player: 'Locked Player',
      tm_hint_clubs: 'R{round}: Shared clubs',
      tm_hint_nat: 'R{round}: Nationality',
      tm_round_frac: 'Round {round}/{total}',
      tm_round_giveup_ctx: 'Round {round}/{total} ({score}/{total})',
      tm_round_skipped: 'Round {round}/{total} skipped',
      toast_already_guessed: '"{name}" was already guessed!',
      toast_consent_saved: 'Cookie preferences saved! 🍪',
      toast_hint_revealed: 'Hint revealed! 💡',
      toast_invalid_selection: 'Please select an option from the dropdown list.',
      toast_life_added: '+1 Life! ❤️',
      top10_already_completed_msg: 'You have already completed this puzzle.',
      top10_already_played_msg: 'You already played this puzzle. Final score: {score} / {total}.',
      top10_completed_title: 'COMPLETED',
      top10_correct_msg: '{name} is on the list!',
      top10_correct_title: 'CORRECT!',
      top10_game_over_title: 'GAME OVER',
      top10_give_up_cancel: 'KEEP PLAYING',
      top10_give_up_confirm: 'GIVE UP',
      top10_give_up_hint_btn: 'USE A HINT INSTEAD',
      top10_give_up_msg: 'Are you sure you want to give up and reveal all answers?',
      top10_give_up_partial_credit:
        'Your progress counts as a partial finish and keeps your streak alive.',
      top10_give_up_streak_safe: 'Your {streak}-day streak stays safe with partial credit.',
      top10_give_up_streak_warn:
        'Giving up now records a loss and resets your {streak}-day streak.',
      top10_give_up_switch_btn: 'TRY {game} INSTEAD',
      top10_give_up_title: 'GIVE UP?',
      top10_give_up_zero_warn: 'Giving up with 0 progress records a loss.',
      top10_incorrect_msg: '{name} is not on the list. Lost 1 life.',
      top10_incorrect_title: 'INCORRECT!',
      top10_reveal_player_cancel: 'CANCEL',
      top10_reveal_player_confirm: 'REVEAL',
      top10_reveal_player_msg: 'Are you sure you want to reveal this player?',
      top10_reveal_player_title: 'REVEAL PLAYER?',
      top10_solid_effort_title: 'SOLID EFFORT!',
      top10_tl_gave_up: 'Gave up',
      top10_tl_not_in_top: 'Not in top {total} ({score}/{total})',
      top10_tl_rank_progress: 'Rank {rank} ({score}/{total})',
      top10_tl_revealed_row: 'Revealed row #{num}',
      top10_tl_row: 'Row #{num}',
      top10_tl_row_hint: 'Row #{num} hint',
      top10_tl_var_approved: 'VAR approved · Rank #{rank}',
      top10_var_dropped_suffix: ' ({dropped} moved off top {max})',
      top10_var_overruled_msg: 'VAR Overruled: {player} inserted at #{rank}!',
      top_scorers_loss_msg: 'You found {score} out of {total} top scorers.',
      top_scorers_mob_goals: '({goals} goals)',
      top_scorers_partial_msg:
        'Full time whistle! You cleared the board and found {score} out of {total} top scorers.',
      top_scorers_win_msg: 'Incredible! You solved the scorers grid flawlessly.',
      top_scorers_win_title: 'GOLDEN BOOT',
      top_transfers_club_label: 'RECORD SIGNINGS FOR',
      top_transfers_club_title: 'Club Record Signings',
      top_transfers_loss_msg: 'You found {score} out of {total} record transfers.',
      top_transfers_nat_label: 'MOST EXPENSIVE TRANSFERS FOR',
      top_transfers_nat_title: 'Nationality Transfer Records',
      top_transfers_partial_msg:
        'Hard-fought shift! You cleared the board and found {score} out of {total} record transfers.',
      top_transfers_th_transfer: 'Transfer',
      top_transfers_win_msg: 'Incredible! You solved the transfer grid flawlessly.',
      top_transfers_win_title: 'MASTERMIND',
      var_already_reviewed: '"{guess}" was already reviewed by VAR!',
      var_appeal_upheld: 'APPEAL UPHELD — DECISION OVERRULED',
      var_appealing: 'Appealing:',
      var_challenge_failed: 'VAR CHALLENGE FAILED',
      var_challenge_failed_default: 'The VAR challenge failed and the decision stands.',
      var_check_btn: 'Check VAR',
      var_check_for_aria: 'Check VAR for {guess}',
      var_check_in_progress: 'VAR CHECK IN PROGRESS',
      var_close_btn: 'CLOSE',
      var_connection_error:
        'Unable to reach VAR review server. Please check connection. Token restored.',
      var_continue_match: 'CONTINUE MATCH',
      var_criteria_met: 'Criteria met according to official records.',
      var_daily_limit_heading: 'DAILY LIMIT REACHED',
      var_decision_stands_title: 'DECISION STANDS ❌',
      var_end_btn: 'End Match',
      var_in_review_badge: '1 in review',
      var_invalid_response: 'VAR service returned an invalid response. Token restored for retry.',
      var_left_badge: '{count} left',
      var_loading_replay: 'LOADING REPLAY...',
      var_max_reviews_reached: '✓ MAX 3 VAR REVIEWS REACHED (0 LEFT)',
      var_no_checks_left: 'No VAR checks remaining for this match!',
      var_official_review: 'OFFICIAL VAR REVIEW',
      var_overruled_title: 'DECISION OVERRULED! ⚽',
      var_paused_replay: 'PAUSED • REPLAY',
      var_rate_limit_daily_reason: 'Daily VAR review limit reached. Please try again tomorrow.',
      var_rate_limit_heading: 'RATE LIMIT REACHED — TOKEN RESTORED',
      var_rate_limit_title: 'VAR ROOM BUSY',
      var_rate_limit_window_reason:
        'Too many VAR appeals right now. Please wait a moment and try again.',
      var_replay_alt: 'VAR Replay',
      var_report_data_error_btn: 'Report Data Error',
      var_retry_btn: 'RETRY VAR',
      var_retry_countdown_btn: 'RETRY IN {sec}s',
      var_review: 'VAR Check',
      var_room_live: 'VAR ROOM / LIVE',
      var_signal_interrupted: 'SIGNAL INTERRUPTED',
      var_status_analyzing: 'ANALYZING MULTI-ANGLE REPLAY...',
      var_status_archive: 'REVIEWING OFFICIAL COMPETITION ARCHIVE...',
      var_status_connecting: 'CONNECTING TO MATCH OFFICIALS...',
      var_status_pending: 'DECISION PENDING...',
      var_technical_error: 'TECHNICAL ERROR — TOKEN RESTORED',
      var_timeout_default: 'VAR review server timed out. Your token has been restored.',
      var_timeout_error: 'VAR review server timed out. Token restored for retry.',
      var_token_preserved: '1 VAR TOKEN PRESERVED FOR RETRY',
      var_token_refunded: '✓ TOKEN REFUNDED (1 VAR AVAILABLE • {used}/{max} USED)',
      var_unavailable_title: 'VAR UNAVAILABLE',
      view_results_share: 'View Results & Share',
      whatsapp_opened_toast: 'Opening WhatsApp…',
      win_pct: 'Win %',
      win_streak: 'Win Streak',
      wins: 'Wins',
      x_btn: 'X',
      x_opened_toast: 'Opening X…',
    },
    es: {
      a11y_hint_revealed: 'Pista revelada: {details}',
      a11y_lives_none: 'No quedan vidas',
      a11y_lives_remaining_many: 'Quedan {count} vidas',
      a11y_lives_remaining_one: 'Queda 1 vida',
      a11y_modal_score: 'Puntuación final {score} de {maxScore}.',
      a11y_player_revealed: 'Jugador revelado: {name}',
      a11y_step_revealed: 'Paso revelado: {name}',
      a11y_var_accepted: 'VAR corrige: apelación aceptada. {reason}',
      a11y_var_available: 'Botón de apelación al VAR disponible.',
      a11y_var_error: 'VAR no disponible. {reason}',
      a11y_var_final: 'Última vida. Revisar VAR o Terminar partido.',
      a11y_var_rejected: 'VAR confirma: se mantiene la decisión. {reason}',
      a11y_var_started: 'Revisión del VAR iniciada para {guess}.',
      ab_already_guessed: '¡Ya adivinaste a {name}!',
      ab_correct_toast: '✅ ¡Correcto: {name}!',
      ab_excluded_toast: '🚫 ¡Ese es el jugador del día! (Cualquiera menos...)',
      ab_multi_hit: '🔥 ¡MULTI-ACIERTO! ¡{name} completó casillas en {count} tablas!',
      ab_over_msg: 'Completaste {solved} de {total} casillas válidas.',
      ab_over_title: '¡PARTIDA TERMINADA!',
      ab_partial_msg: '¡Gran esfuerzo! Superaste más del 50% de las casillas ({solved}/{total})!',
      ab_partial_title: '¡TABLAS SUPERADAS!',
      ab_var_multi: '🔥 VAR Aprobado: ¡"{name}" completó casillas en {count} tablas!',
      ab_var_single: '✅ VAR Aprobado: ¡"{name}" añadido a la Tabla {num}!',
      ab_win_msg: '¡Brillante! Encontraste a todos los jugadores válidos.',
      ab_win_title: '¡TABLAS CONQUISTADAS!',
      ab_wrong_msg: '{name} no encaja en las tablas activas. Perdiste 1 vida.',
      ab_wrong_title: 'JUGADOR INCORRECTO',
      ab_wrong_toast: '{name} no encaja en las tablas activas.',
      all_games: 'Todos los Juegos',
      b_as: 'Media',
      b_ca: 'Media Global',
      b_ls: 'Las estadísticas globales se activan tras {min} partidas hoy.',
      b_p: '{count} jugadores',
      b_rk: 'Tu Posición',
      b_t: 'Comunidad de Hoy',
      b_wr: '% Victoria Global',
      back_in_time: 'Puzzles Anteriores',
      back_to_playmaker: '← Volver a Playmaker',
      backup_confirm_replace: 'Pulsa "Restaurar Datos" de nuevo para confirmar el reemplazo total.',
      backup_copied: '¡Código de copia de seguridad copiado!',
      backup_copy_code: 'Copiar Código',
      backup_copy_fallback:
        'No se pudo copiar automáticamente. Tu código de copia está seleccionado abajo; pulsa Ctrl/Cmd+C para copiarlo.',
      backup_desc:
        'Guarda o mueve tu historial, rachas, logros y ligas privadas entre dispositivos sin crear cuenta.',
      backup_error_disallowed_key:
        'Esta copia contiene datos no reconocidos y no se puede restaurar. Exporta una copia nueva.',
      backup_error_empty: 'Pega un código de copia o selecciona un archivo JSON.',
      backup_error_export_code:
        'No se pudo crear tu código de copia ahora mismo. Inténtalo de nuevo.',
      backup_error_export_json:
        'No se pudo descargar tu archivo de copia ahora mismo. Inténtalo de nuevo.',
      backup_error_file_read:
        'No se pudo leer el archivo seleccionado. Vuelve a elegir tu archivo de copia.',
      backup_error_invalid_app:
        'Este archivo no es una copia de Playmaker. Elige una copia exportada desde Playmaker.',
      backup_error_invalid_code:
        'Ese código parece incompleto o dañado. Copia el código completo e inténtalo de nuevo.',
      backup_error_invalid_json:
        'No pudimos leer esa copia. Comprueba que pegaste el código completo o elegiste un archivo de Playmaker.',
      backup_error_invalid_keys:
        'A esta copia le falta tu progreso guardado. Exporta una copia nueva e inténtalo de nuevo.',
      backup_error_invalid_schema:
        'Esto no parece una copia de Playmaker. Copia un código nuevo desde Ajustes.',
      backup_error_invalid_type:
        'Este formato de copia no es compatible. Pega un código de Playmaker o elige un archivo de copia.',
      backup_error_invalid_value:
        'Algunos datos guardados en esta copia están dañados. Exporta una copia nueva e inténtalo de nuevo.',
      backup_error_storage_unavailable:
        'El almacenamiento del navegador no está disponible. Permite datos del sitio o sal del modo privado e inténtalo de nuevo.',
      backup_error_storage_write_failed:
        'No se pudo guardar el progreso restaurado. Libera espacio en el navegador e inténtalo de nuevo.',
      backup_error_too_large: 'Esta copia es demasiado grande. Intenta copiar un código nuevo.',
      backup_error_too_many_keys:
        'Esta copia tiene demasiados registros para restaurar. Exporta una copia nueva e inténtalo de nuevo.',
      backup_error_unsupported_version:
        'Esta copia se creó con una versión más reciente de Playmaker. Recarga la página e inténtalo de nuevo.',
      backup_export_json: 'Exportar JSON',
      backup_exported_json: 'Copia descargada ({filename}).',
      backup_import_file: 'Importar JSON',
      backup_import_file_aria: 'Importar archivo JSON de copia de seguridad',
      backup_mode_merge: 'Combinar por fecha',
      backup_mode_replace: 'Reemplazar todo',
      backup_paste_placeholder: 'Pega aquí tu código PM1... o JSON de copia',
      backup_restore_btn: 'Restaurar Datos',
      backup_section_title: 'COPIA DE SEGURIDAD Y RESTAURACIÓN',
      backup_success: '¡Datos restaurados ({count} registros)!',
      badge_already_used: 'Ya usado',
      badge_failed: 'NO SUPERADO ❌',
      badge_in_progress: 'EN CURSO ⏳',
      badge_new: 'NUEVO ✨',
      badge_partial: 'PARCIAL ⚡',
      badge_solved: 'RESUELTO ✅',
      best_played_streak: 'Mejor Racha Jugada',
      best_short: 'Mejor',
      best_streak: 'Mejor Racha Ganada',
      best_win_streak: 'Mejor Racha Ganada',
      bit_days: 'Hace {d} días',
      bit_days_one: 'Hace {d} día',
      bit_today: 'Puzzle de Hoy',
      bit_yest: 'Ayer',
      card_hint_aria: 'Revelar pista para la tarjeta #{num}',
      card_hint_title: 'Revelar pista de nacionalidad y posición',
      card_reveal_aria: 'Revelar jugador #{num}',
      card_reveal_title: 'Revelar este jugador',
      catalog_error_clubs: 'No se pudo cargar la lista de clubes. Comprueba tu conexión.',
      catalog_error_players: 'No se pudo cargar la lista de jugadores. Comprueba tu conexión.',
      catalog_partial_offline: 'Sin conexión — mostrando resultados en caché.',
      catalog_retry: 'Reintentar',
      catalog_submit_error_clubs:
        'No se pudo verificar el club — problema de conexión. Comprueba tu conexión e inténtalo de nuevo.',
      catalog_submit_error_players:
        'No se pudo verificar el jugador — problema de conexión. Comprueba tu conexión e inténtalo de nuevo.',
      cc_clue_num: 'Pista #{num}',
      cc_connected_title: '¡CONECTADO!',
      cc_free_fee: 'Libre / No revelado',
      cc_from_club: 'desde {club}',
      cc_give_up_msg: '¿Estás seguro de que quieres rendirte y revelar la respuesta?',
      cc_loss_msg: 'El club misterioso de hoy era el {club}. ¡Mejor suerte mañana!',
      cc_loss_msg_league: 'El club misterioso era el {club}. ¡Listo para el siguiente puzzle!',
      cc_many_cards: '{count} pistas',
      cc_mystery_club_label: 'EL CLUB MISTERIOSO',
      cc_mystery_club_was_label: 'EL CLUB MISTERIOSO ERA',
      cc_mystery_revealed: 'Club misterioso revelado.',
      cc_one_card: '1 pista',
      cc_player_label: 'Jugador',
      cc_unlocked_clue: 'Desbloqueó Pista {num}: {player}.',
      cc_var_overruled: 'VAR aprobado en la Pista {num}.',
      cc_win_final_msg:
        '¡En el último momento! Conectaste a todos los jugadores con el {club} en la última pista.',
      cc_win_first_msg: '¡Increíble! ¡Descubriste al {club} con un solo jugador!',
      cc_win_reveals_msg:
        '¡Excelente! Conectaste a todos los jugadores con el {club} tras {score} pistas.',
      cc_wrong_club_msg: 'No es el {club}. Aquí tienes otra pista.',
      cc_wrong_club_title: '¡CLUB INCORRECTO!',
      cf_already_guessed: '¡Ya probaste con {name}!',
      cf_free_transfer: 'Agente Libre',
      cf_hint_fee_active: 'Costes Visibles',
      cf_hint_fee_btn: 'Pista Coste',
      cf_hint_season_active: 'Temporadas Visibles',
      cf_hint_season_btn: 'Pista Temporada',
      cf_locked_leg: 'El siguiente tramo se desbloquea al fallar',
      cf_loss_msg: 'El futbolista misterioso era {player} ({km} km de ruta total).',
      cf_map_aria:
        'Mapa cronológico interactivo de vuelos mostrando {revealed} de {total} tramos de traspaso',
      cf_odometer_unit: 'km',
      cf_route_legs_unit: 'tramos',
      cf_select_player_error: 'Por favor, selecciona un futbolista de la lista desplegable.',
      cf_travel_drive: 'Viaje Nacional',
      cf_travel_flight: 'Vuelo',
      cf_win_msg: '¡Identificaste a {player} tras {km} km con {lives} vidas restantes!',
      cf_win_title: '¡ATERRIZAJE PERFECTO!',
      cf_wrong_no_more_legs:
        '¡No es {name}! Todos los tramos están visibles — quedan {lives} vidas.',
      cf_wrong_unlock: '¡Fallo! Tramo {num} desbloqueado: {from} → {to} ({km} km).',
      ch_beat: 'Supera {stats}',
      ch_clues: '{score}/{maxScore} pistas',
      ch_inv_aria: 'Enlace de reto no válido',
      ch_inv_msg: 'Este enlace de reto no es válido o caducó — ¡juega el reto de hoy en solitario!',
      ch_miss_cta: 'Fallado — resuelve para ganar',
      challenge_back_btn: 'Retar de Vuelta',
      challenge_banner_anon: 'Reto de amigo · {stats}',
      challenge_banner_aria: 'Reto de un amigo',
      challenge_banner_named: '{name} te retó · {stats}',
      challenge_dismiss_aria: 'Ocultar reto',
      challenge_friend: 'Amigo',
      challenge_h2h_image_btn: 'Compartir Imagen',
      challenge_h2h_loss: '¡TE SUPERARON!',
      challenge_h2h_loss_named: '¡GANA {name}!',
      challenge_h2h_tie: '¡EMPATE!',
      challenge_h2h_win: '¡GANASTE EL RETO!',
      challenge_h2h_win_named: '¡SUPERASTE A {name}!',
      challenge_name_label: 'Tu nombre',
      challenge_name_placeholder: 'Opcional (máx. 16)',
      challenge_you: 'Tú',
      clean_sheet_badge: 'PORTERÍA A CERO · SIN FALLOS',
      clear_search_aria: 'Borrar búsqueda',
      club_connect_hint_aria: 'Pista para {name} (Jugador #{num})',
      club_connect_hint_aria_locked: 'Pista para Jugador #{num}',
      cookie_consent_accept: 'ACEPTAR TODO',
      cookie_consent_decline: 'RECHAZAR',
      cookie_consent_msg: 'Usamos cookies para analizar el juego.',
      cookie_consent_title: 'PREFERENCIAS DE COOKIES',
      cookie_privacy_link: 'Privacidad',
      cookie_terms_link: 'Términos',
      copied_btn: 'COPIADO ✓',
      copied_toast: '¡Resultado copiado al portapapeles! 📋',
      copy_btn: 'COPIAR',
      copy_failed_toast: 'No se pudo copiar automáticamente. Copia tu resultado abajo.',
      daily_all_done_cta: 'TODO COMPLETADO — IR AL INICIO',
      daily_left_count: '{count} RESTANTES',
      daily_left_one: '1 RESTANTE',
      daily_progress_completed: '{completed} / {total} COMPLETADOS',
      daily_progress_played: '{completed} / {total} JUGADOS HOY',
      daily_reset_in: 'REINICIO EN',
      daily_scorecard_completed: '{completed}/{total} Completados',
      daily_scorecard_copied: '¡Resumen diario copiado al portapapeles! 📋',
      daily_scorecard_copy_failed: 'No se pudo copiar ahora mismo. Inténtalo de nuevo.',
      daily_scorecard_streak: 'Racha Arcade de {count} días',
      daily_scorecard_streak_one: 'Racha Arcade de 1 día',
      daily_scorecard_title: 'Resumen Diario de Playmaker',
      daily_share_scorecard_btn: 'COMPARTIR RESUMEN',
      daily_streak_pill: 'RACHA DE {count} DÍAS',
      daily_streak_pill_one: 'RACHA DE 1 DÍA',
      eng_gave_up: 'Rendición',
      eng_hint_btn: 'PISTA',
      eng_hint_label: 'Pista',
      eng_hint_revealed: 'Pista revelada',
      eng_nat_revealed_toast: '¡Nacionalidad revelada: {val}! 💡',
      eng_out_of_lives: 'Sin vidas restantes.',
      eng_pos_revealed_toast: '¡Posición revelada: {val}! 💡',
      eng_puzzle_past: 'PUZZLE #{num} — ANTERIOR',
      eng_revealed: 'Revelado',
      eng_select_dropdown: 'Por favor selecciona un futbolista de la lista desplegable.',
      eng_solved_clue_lives: 'Resuelto en la Pista {clue} con {lives} vidas restantes.',
      eng_surrendered_title: 'RENDIDO',
      fee_fl: 'Libre / Cesión',
      fee_free: 'Traspaso Libre',
      fee_loan: 'Cesión',
      fee_ret: 'Fin de Cesión',
      feedback: 'Comentarios',
      feedback_archive_badge: 'Archivo',
      feedback_cat_bug_report: 'Reporte de Error',
      feedback_cat_data_error: 'Error de Datos de Jugador / Fichaje',
      feedback_cat_general_contact: 'Contacto General',
      feedback_cat_suggestion: 'Sugerencia',
      feedback_cat_wrong_answer: 'Respuesta Incorrecta / Faltante',
      feedback_category_label: 'Categoría',
      feedback_close_aria: 'Cerrar comentarios',
      feedback_contact_link: 'Contacto',
      feedback_email_label: 'Correo Electrónico (Opcional)',
      feedback_email_placeholder: 'tu@correo.com',
      feedback_guess_label: 'Respuesta',
      feedback_message_label: 'Tu Mensaje',
      feedback_message_placeholder: 'Describe el jugador faltante, club incorrecto o error...',
      feedback_modal_subtitle: '¿Tienes una sugerencia o encontraste un error? ¡Cuéntanos!',
      feedback_modal_title_general: 'ENVIAR COMENTARIOS',
      feedback_modal_title_puzzle: 'REPORTAR PROBLEMA DEL PUZZLE',
      feedback_preview_notice:
        'Modo vista previa: los reportes solo se envían desde playmaker.best.',
      feedback_report_bug_link: 'Reportar un error',
      feedback_report_issue_link: 'Reportar problema',
      feedback_submit_btn: 'ENVIAR REPORTE',
      feedback_submitting_btn: 'ENVIANDO...',
      fg_active_prompt: '{row} × {col} — Elige un futbolista:',
      fg_cell_aria_empty: '{row} × {col}, vacía',
      fg_cell_aria_missed: '{row} × {col}, fallada, ejemplo: {name}',
      fg_cell_aria_missed_no_ex: '{row} × {col}, fallada',
      fg_cell_aria_pnp_solved: '{row} × {col}, ganada por {mark}: {name}',
      fg_cell_aria_selected: '{row} × {col}, seleccionada, vacía',
      fg_cell_aria_solved: '{row} × {col}, acertada: {name}, {pct}% de rareza',
      fg_cell_aria_solved_no_pct: '{row} × {col}, acertada: {name}',
      fg_correct_cell: '¡{name} acertado! ({pct}%)',
      fg_duplicate_player: '¡{name} ya está usado en otra casilla!',
      fg_elite_pull: '¡JOYA RARA! {name} ({pct}%)',
      fg_give_up_msg: '¿Revelar las casillas restantes y terminar la Cuadrícula Fútbol de hoy?',
      fg_loss_msg: 'Acertaste {score}/9 casillas. Puntuación de rareza: {rarity}.',
      fg_loss_title: 'SIN INTENTOS',
      fg_missed_label: 'Fallada',
      fg_partial_msg: 'Acertaste {score}/9 casillas. Puntuación de rareza: {rarity}.',
      fg_partial_title: '¡BUENA CUADRÍCULA!',
      fg_pick_from_dropdown: 'Selecciona un futbolista de la lista desplegable.',
      fg_pnp_claimed: '¡{player} ({mark}) ganó {row} × {col} con {name}!',
      fg_pnp_missed: '¡{player} ({mark}) falló {row} × {col}!',
      fg_pnp_pick_cell: '{name} ({mark}) — Pulsa una casilla libre:',
      fg_pnp_three_in_row: '¡3 en Raya (Tiki-Taka-Toe)!',
      fg_pnp_turn_prompt: '{name} ({mark}) — {row} × {col}:',
      fg_rarity_label: 'Rareza',
      fg_select_cell: 'Pulsa cualquier casilla libre de la cuadrícula 3x3',
      fg_surrender_msg: 'Tablero revelado. Acertaste {score}/9 casillas (Rareza: {rarity}).',
      fg_surrender_title: 'CUADRÍCULA REVELADA',
      fg_win_msg: '¡Impecable 9/9! Puntuación de rareza: {rarity}.',
      fg_win_title: '¡CUADRÍCULA COMPLETA!',
      fg_wrong_cell: '{name} no cumple {row} × {col}.',
      game_anyone_but: 'Cualquiera Menos',
      game_career_flight: 'Vuelo de Carrera',
      game_club_connect: 'Conexión de Clubes',
      game_footy_grid: 'Cuadrícula Fútbol',
      game_linem_up: 'Once Inicial',
      game_more_or_less: 'Más o Menos',
      game_passport_fc: 'Pasaporte FC',
      game_played_with: 'Jugó Con',
      game_player_chain: 'Cadena de Jugadores',
      game_teammates: 'Compañeros',
      game_this_and_that: 'Esto y Aquello',
      game_top_scorers: 'Máximos Goleadores',
      game_top_transfers: 'Top Fichajes',
      game_transfer_destination: 'Destino de Fichaje',
      give_up: 'Rendirse',
      give_up_confirm: '¿Estás seguro de que quieres rendirte? Se guardará tu puntuación actual.',
      guess: 'ADIVINAR',
      guessed: 'Adivinados',
      hint: 'Pista',
      hints: 'Pistas',
      ho_data: 'Info de datos',
      ho_match_actions: 'Acciones del partido',
      ho_match_short: 'Partido',
      ho_more: 'Más opciones',
      ho_past: 'Anterior',
      ho_puz: 'Reto',
      home: 'Inicio',
      img_btn: 'IMAGEN',
      img_err: 'Error PNG.',
      img_ok: '¡PNG listo!',
      img_saved: '¡LISTO!',
      img_wait: 'CREANDO...',
      label_guess_club: 'Adivinar club',
      label_guess_player: 'Adivinar jugador',
      lb_add_league_btn: '+ Liga',
      lb_back_to_standings: '← Volver a la clasificación',
      lb_cancel: 'Cancelar',
      lb_close_aria: 'Cerrar clasificación',
      lb_code_copied: '¡Código copiado!',
      lb_col_games: 'JUEGOS',
      lb_col_player: 'JUGADOR',
      lb_col_points: 'PUNTOS',
      lb_col_rank: 'POS',
      lb_confirm_join_btn: 'Unirse a la Liga',
      lb_copy_code_btn: 'Copiar Código',
      lb_copy_invite_link_btn: 'Copiar Enlace',
      lb_create_join_btn: '+ Crear / Unirse',
      lb_create_league_btn: 'Crear Liga',
      lb_create_league_desc: 'Crea una tabla privada para tu grupo en los 14 juegos diarios.',
      lb_create_league_error:
        'No se pudo crear tu liga privada ahora mismo. Comprueba tu conexión e inténtalo de nuevo.',
      lb_create_league_title: 'Crear una Liga Privada',
      lb_creating: 'Creando...',
      lb_deeplink_code_only: 'Código de invitación {code}',
      lb_deeplink_heading: 'Unirse a Liga Privada',
      lb_deeplink_heading_named: 'Únete a "{name}"',
      lb_deeplink_members: '{count} miembros · Código {code}',
      lb_deeplink_modal_subtitle: 'Confirma tu apodo para unirte a esta liga privada de amigos.',
      lb_deeplink_modal_title: 'INVITACIÓN A LIGA',
      lb_edit_nickname: 'Editar Apodo',
      lb_empty_all_time: 'Aún no hay puntuaciones históricas. ¡Sé el primero en subir!',
      lb_empty_daily: 'Aún no hay puntuaciones hoy. ¡Sé el primero en subir!',
      lb_empty_private: 'Aún no hay miembros en esta liga. ¡Comparte tu código para competir!',
      lb_empty_weekly: 'Aún no hay puntuaciones esta semana. ¡Sé el primero!',
      lb_games_label: '{completed}/{total} juegos',
      lb_games_short: '{completed}/{total}',
      lb_games_uncapped: '{completed} juegos',
      lb_h2h_col_net_pts: 'Pts netos',
      lb_h2h_col_record: 'Historial (V-E-D)',
      lb_h2h_col_rival: 'Rival',
      lb_h2h_col_shared: 'En común',
      lb_h2h_draw: 'Empate',
      lb_h2h_empty:
        'Juega los mismos retos diarios que tus amigos de liga esta semana para ver tu cara a cara.',
      lb_h2h_games_count: '{count} juegos',
      lb_h2h_games_one: '1 juego',
      lb_h2h_loss: 'Derrota',
      lb_h2h_no_me: 'Guarda tu apodo y completa un reto para seguir tu historial cara a cara.',
      lb_h2h_region_aria: 'Duelos cara a cara',
      lb_h2h_rematch_btn: 'Revancha vs {name}',
      lb_h2h_summary: 'Tu historial en 7 días: {w}V - {d}E - {l}D en {games} retos compartidos',
      lb_h2h_win: 'Victoria',
      lb_h2h_you_vs: 'Tú {my} vs {rival}',
      lb_invalid_league_code: 'Introduce un código de invitación válido de 6 caracteres.',
      lb_invalid_league_name: 'Introduce un nombre de liga (2–24 caracteres).',
      lb_invite_code_heading: 'CÓDIGO',
      lb_invite_code_label: 'Código de invitación',
      lb_invite_code_placeholder: 'ej. K7P9M2',
      lb_invite_copied: '¡Enlace de invitación copiado! Compártelo con tus amigos.',
      lb_invite_friends: 'Invitar Amigos',
      lb_invite_wa_aria: 'Invitar amigos a {name} por WhatsApp',
      lb_join_cta: 'Unirse a la Clasificación',
      lb_join_inline_hint: 'Activa tu apodo para subir tu puntuación diaria al ranking global.',
      lb_join_league_btn: 'Unirse a la Liga',
      lb_join_league_desc: 'Introduce un código de 6 caracteres compartido por un amigo.',
      lb_join_league_error:
        'No se pudo unir a esta liga ahora mismo. Comprueba tu conexión e inténtalo de nuevo.',
      lb_join_league_title: 'Unirse con Código',
      lb_join_prompt: 'Elige un apodo para publicar tu puntuación global sin registrarte.',
      lb_joining: 'Uniéndose...',
      lb_jump_to_me: 'Ir a mi posición',
      lb_league_created_toast: '¡Liga creada! Comparte el código {code} con tus amigos.',
      lb_league_full: 'Esta liga está llena (máximo 50 miembros).',
      lb_league_name_label: 'Nombre de la liga',
      lb_league_name_placeholder: 'ej. Fútbol Sala Domingo',
      lb_league_not_found: 'Liga no encontrada. Revisa el código de invitación de 6 caracteres.',
      lb_leave_btn: 'Salir',
      lb_leave_confirm_btn: 'Confirmar Salida',
      lb_leave_confirm_prompt: '¿Salir de "{name}"? Puedes volver a unirte con el código {code}.',
      lb_leave_league_error: 'No se pudo salir de esta liga ahora mismo. Inténtalo de nuevo.',
      lb_link_copied: '¡Enlace de invitación copiado!',
      lb_loading: 'Cargando clasificación...',
      lb_manage_modal_subtitle:
        'Crea un grupo privado o únete con un código de 6 caracteres sin registrarte.',
      lb_manage_modal_title: 'LIGAS PRIVADAS DE AMIGOS',
      lb_max_leagues: 'Puedes pertenecer a un máximo de 10 ligas privadas.',
      lb_modal_invite_hint: 'Invita a tus amigos a subir en la clasificación global.',
      lb_modal_title: 'CLASIFICACIÓN GLOBAL DEL ARCADE',
      lb_nickname_invalid: 'Introduce un apodo (2–16 caracteres).',
      lb_nickname_label: 'Apodo de clasificación',
      lb_nickname_placeholder: 'Apodo (2–16 caracteres)',
      lb_not_ranked_all_time: 'Juega un reto diario para aparecer en la tabla histórica.',
      lb_not_ranked_weekly: 'Juega un reto diario esta semana para aparecer en el ranking semanal.',
      lb_not_ranked_yet: 'Juega un reto diario para aparecer hoy en la tabla.',
      lb_offline_error: 'No se pudo cargar la clasificación global ahora mismo.',
      lb_png_creating: 'Creando...',
      lb_png_error: 'No se pudo crear la tarjeta PNG ahora mismo.',
      lb_png_saved: '¡Tarjeta PNG guardada!',
      lb_post_game_saved_offline: 'Guardado sin conexión como {name}',
      lb_post_game_saved_offline_sub:
        'Se sincronizará con la Clasificación Diaria al volver a conectarte.',
      lb_post_game_sync_pending: 'Guardado localmente como {name}',
      lb_post_game_sync_pending_sub:
        'No se pudo sincronizar ahora — se reintentará automáticamente.',
      lb_post_game_synced: 'Sincronizado en la clasificación como {name}',
      lb_post_game_syncing: 'Sincronizando en la clasificación como {name}...',
      lb_post_game_syncing_sub: 'Actualizando la clasificación de hoy...',
      lb_post_game_title: 'ÚNETE A LA CLASIFICACIÓN DIARIA',
      lb_post_game_view: 'Ver Clasificación',
      lb_preview_league_error:
        'No se pudo cargar esta invitación de liga ahora mismo. Comprueba tu conexión e inténtalo de nuevo.',
      lb_private_badge: 'Liga Privada',
      lb_private_meta: 'Liga Privada · {count} miembros',
      lb_private_standings_error: 'No se pudo cargar la clasificación de esta liga ahora mismo.',
      lb_pts_unit: '{pts} pts',
      lb_rate_limited: 'Demasiadas solicitudes — reintenta en {sec}s.',
      lb_remove_league_btn: 'Quitar Liga',
      lb_retry_btn: 'Reintentar',
      lb_save_sync_btn: 'Guardar y Sincronizar',
      lb_saved_toast: '¡Puntuación sincronizada!',
      lb_saving: 'Sincronizando...',
      lb_scope_global: 'Global',
      lb_scope_switcher_aria: 'Selector de liga',
      lb_search_no_results: 'Ningún jugador coincide con tu búsqueda.',
      lb_search_placeholder: 'Buscar jugador...',
      lb_share_copied: '¡Puesto copiado! Compártelo con tus amigos.',
      lb_share_error: 'No se pudo copiar ahora mismo. Inténtalo de nuevo.',
      lb_share_group_aria: 'Acciones de compartir e invitar',
      lb_share_invite_aria: 'Compartir invitación para {name}',
      lb_share_invite_btn: 'Compartir Invitación',
      lb_share_png: 'Tarjeta PNG',
      lb_share_png_aria: 'Descargar o compartir imagen 1080x1080 de tu puesto',
      lb_share_rank: 'Compartir Puesto',
      lb_share_wa_aria: 'WhatsApp: Compartir tu puesto',
      lb_standings_region_aria: 'Tabla de clasificación',
      lb_submit_score_error:
        'No se pudo guardar tu puntuación ahora mismo. Comprueba tu conexión e inténtalo de nuevo.',
      lb_subtitle_all_time:
        'Puntuación normalizada acumulada histórica en todos los juegos diarios',
      lb_subtitle_daily:
        'Puntuación normalizada combinada en los 14 juegos diarios (máx. 1.400 pts)',
      lb_subtitle_h2h: 'Liga privada · {count} miembros · Rivalidades de 7 días',
      lb_subtitle_weekly: 'Puntuación normalizada acumulada de los últimos 7 días',
      lb_tab_all_time: 'Histórica',
      lb_tab_daily: 'Diaria',
      lb_tab_h2h: 'Cara a cara',
      lb_tab_weekly: 'Semanal',
      lb_timeframe_aria: 'Periodo de clasificación',
      lb_title_all_time: 'CLASIFICACIÓN HISTÓRICA',
      lb_title_daily: 'CLASIFICACIÓN DIARIA',
      lb_title_weekly: 'CLASIFICACIÓN SEMANAL',
      lb_total_players: '{count} jugadores',
      lb_view_full: 'Ver Clasificación Completa',
      lb_you_badge: 'TÚ',
      lb_you_named: 'Tú ({name})',
      lb_your_nickname_label: 'Tu apodo',
      league_back_to_hub: 'VOLVER AL HUB DE {league}',
      league_pack_complete: '{league} · PACK COMPLETADO',
      league_pack_progress_label: 'PROGRESO DEL PACK',
      league_pack_progress_played: '{league} · {completed} / {total} JUGADOS',
      league_play_daily_puzzle: 'JUGAR RETO DIARIO',
      league_play_next: 'SIGUIENTE: {league} #{num}',
      listbox_matching_clubs: 'Clubes coincidentes',
      listbox_matching_players: 'Jugadores coincidentes',
      lives: 'Vidas',
      load_err: 'No se pudo cargar. Comprueba tu conexión.',
      lobby_badges_count: '{count} Logros',
      lobby_cat_all: 'Todos',
      lobby_cat_connections: 'Conexiones',
      lobby_cat_logic: 'Criterios y Lógica',
      lobby_cat_open_challenge: 'Reto Abierto',
      lobby_cat_records: 'Estadísticas y Onces',
      lobby_cat_transfers: 'Fichajes',
      lobby_cat_two_player: '2 Jugadores',
      lobby_daily_sweep: 'PLENO DIARIO {completed}/{total}',
      lobby_empty_subtitle: 'Ya completaste todos los retos de esta vista.',
      lobby_empty_title: 'No hay retos que coincidan con estos filtros.',
      lobby_filter_categories_aria: 'Categorías de retos',
      lobby_lives_many: '{count} vidas',
      lobby_lives_one: '1 vida',
      lobby_offline_ready: 'Listo Sin Conexión',
      lobby_offline_save: 'Guardar Offline',
      lobby_offline_saving: 'Guardando...',
      lobby_remind_chip: 'Aviso',
      lobby_remind_chip_aria: 'Aviso diario',
      lobby_reset_filters: 'Restablecer filtros',
      lobby_reset_local_time: '00:00 UTC ({time} hora local)',
      lobby_saved_btn: '¡LISTO!',
      lobby_showing_count: 'Mostrando {shown} de {total}',
      lobby_trophy_shelf: 'Vitrina',
      lobby_unplayed_only: 'Solo sin jugar',
      lu_already_solved: '¡{name} ya fue resuelto!',
      lu_already_visible: '¡{name} ya es visible en la alineación titular!',
      lu_already_wrong: '¡Ya habías intentado {name}!',
      lu_found_badge: '{found}/3 ENCONTRADOS',
      lu_hint_aria_num: 'Pista para {team} {zone} #{num}',
      lu_hint_aria_slot: 'Pista para {team} {zone} titular {num}',
      lu_hint_title: 'Mostrar pista de nacionalidad y posición',
      lu_lineups_revealed: 'Alineaciones reveladas',
      lu_loss_msg: 'Encontraste {score} de {max} titulares de este clásico encuentro.',
      lu_missing_count: '{count} FALTAN',
      lu_not_starter_ctx: 'No fue titular en este partido.',
      lu_not_starter_msg: '{name} no fue titular en este partido.',
      lu_not_starter_title: 'NO FUE TITULAR',
      lu_partial_msg:
        '¡Buen esfuerzo! Encontraste {score} de {max} titulares en este clásico encuentro.',
      lu_solved_label: 'ACERTADOS',
      lu_spot_on: '⚽ ¡En el clavo! ¡{name} desbloqueado! ({remaining} restantes)',
      lu_starter_hint_step: 'Pista de titular #{num}',
      lu_starters_revealed: 'Titulares faltantes revelados ({score}/{max}).',
      lu_win_msg: '¡Sensacional! ¡Identificaste los 6 titulares que faltaban de {clash}!',
      m_eb: 'HITO DESBLOQUEADO',
      m_er: 'Conseguido el {date}',
      m_ex: 'Explorador de Modos',
      m_p: 'Precisión ×{count}',
      m_s: 'Racha de {count} días',
      m_sb: 'Compartir Insignia',
      m_sw: 'Pleno Diario',
      m_swn: 'Pleno Diario ×{count}',
      m_w: '{count} Victorias',
      manual_copy_prompt: 'Copia tu resultado manualmente:',
      modal_action_zone_label: 'Progreso diario y siguiente juego',
      modal_back_to_hub_cta: 'IR AL INICIO',
      modal_close_aria: 'Cerrar ventana de resultados',
      modal_league_action_zone_label: 'Progreso de liga y siguiente juego',
      modal_share_daily_scorecard_btn: 'COMPARTIR RESUMEN DIARIO',
      modal_time_label: 'Tiempo',
      mol_anchor_badge: 'BASE',
      mol_breakdown_title: 'RESUMEN POR RONDA',
      mol_challenger_badge: 'RETADOR',
      mol_correct_toast: '¡Correcto! {name} tiene {val} en {stat} ✅',
      mol_kbd_hint: 'Con foco en Más/Menos: ↑ / M para Más · ↓ / L para Menos',
      mol_less_btn: 'MENOS',
      mol_loss_msg: '¡Sin vidas en la Ronda {round}! Puntuación final: {score}/{total}.',
      mol_more_btn: 'MÁS',
      mol_partial_msg: '¡Completaste las {total} rondas con {score}/{total} aciertos!',
      mol_prompt:
        '¿Tiene {challenger} MÁS o MENOS {challengerStat} que {anchor} en {anchorStat} ({anchorVal})?',
      mol_round_of: 'Ronda {round}/{total}',
      mol_score_of: 'Puntos: {score}/{total}',
      mol_stat_club_appearances: 'Partidos en Clubes',
      mol_stat_club_assists: 'Asistencias en Clubes',
      mol_stat_club_goals: 'Goles en Clubes',
      mol_stat_international_caps: 'Partidos Internacionales',
      mol_stat_international_goals: 'Goles Internacionales',
      mol_stat_overall_total_appearances: 'Partidos Totales',
      mol_stat_overall_total_goals: 'Goles Totales',
      mol_subtitle: 'Compara Estadísticas Verificadas en 10 Rondas',
      mol_surrender_msg:
        'Terminaste la partida antes de tiempo. Puntuación final: {score}/{total}.',
      mol_surrender_title: 'TE RENDISTE',
      mol_surrender_zero_msg: 'Te rendiste antes de hacer un intento. Puntuación final: 0/{total}.',
      mol_title: 'MÁS O MENOS',
      mol_win_msg: '¡Completaste la cadena de {total} rondas con {lives} vidas restantes!',
      mol_wrong_toast: '¡Incorrecto! {name} tiene {val} en {stat} — pierdes 1 vida',
      more_daily_challenges: 'MÁS DESAFÍOS DIARIOS',
      mystery_player_label: 'EL JUGADOR MISTERIOSO',
      mystery_player_was_label: 'EL JUGADOR MISTERIOSO ERA',
      nav_primary_aria: 'Navegación principal',
      next: 'Siguiente',
      next_puzzle_in: 'Siguiente puzzle en',
      no_matches: 'No se encontraron jugadores coincidentes',
      no_matches_club: 'No se encontraron clubes coincidentes',
      oc_banner_active: 'Reto Abierto · {creator} · {count} jugaron',
      oc_banner_waiting: 'Reto Abierto · {creator} · Esperando puntuaciones',
      oc_btn_aria: 'Reto Abierto',
      oc_close_aria: 'Cerrar Reto Abierto',
      oc_col_lives: 'Vidas',
      oc_col_player: 'Jugador',
      oc_col_rank: '#',
      oc_col_score: 'Resultado',
      oc_col_time: 'Tiempo',
      oc_copy_failed: 'No se pudo copiar el enlace automáticamente.',
      oc_copy_link: 'Copiar Enlace',
      oc_create_cta: 'Crear y Copiar Enlace',
      oc_create_failed:
        'No pudimos crear tu Reto Abierto ahora mismo. Comprueba tu conexión e inténtalo de nuevo.',
      oc_create_heading: 'Crear Reto Abierto',
      oc_create_sub:
        'Comparte un enlace para que cualquier número de amigos jueguen este mismo reto y comparen su clasificación en vivo.',
      oc_created_by: 'Creado por {name}',
      oc_created_toast: '¡Enlace de Reto Abierto copiado! Compártelo con tus amigos.',
      oc_creating: 'Creando...',
      oc_empty_desc:
        'Completa el reto o comparte el enlace para que tus amigos se unan y compitan.',
      oc_empty_title: 'Esperando la primera puntuación',
      oc_fetch_failed: 'No pudimos cargar este Reto Abierto ahora mismo. Inténtalo de nuevo.',
      oc_host_badge: 'ANFITRIÓN',
      oc_join_cta: 'Unirme y Jugar',
      oc_join_heading: 'Unirse al Reto Abierto',
      oc_join_invited_by: '{name} te invitó a este Reto Abierto',
      oc_join_next_round_cta: 'Unirme a la Siguiente Ronda',
      oc_join_one_player: '1 jugador terminó',
      oc_join_players_count: '{count} jugadores terminaron',
      oc_join_zero_players: '¡Sé el primero en registrar tu puntuación!',
      oc_leaderboard_region_aria: 'Clasificación del Reto Abierto',
      oc_limit_reached:
        'Este Reto Abierto está completo — no se pudo añadir tu puntuación a la clasificación.',
      oc_link_copied: '¡Enlace del reto copiado!',
      oc_load_error_banner:
        'No pudimos cargar este Reto Abierto ahora mismo — comprueba tu conexión o juega en solitario.',
      oc_modal_create_cta: 'Crear Reto Abierto',
      oc_name_label: 'Tu nombre',
      oc_name_placeholder: 'Escribe tu nombre (máx. 16)',
      oc_name_required: 'Escribe tu nombre para continuar.',
      oc_next_round_network_error: 'Error al cargar. Comprueba tu conexión.',
      oc_next_round_not_found: 'La siguiente ronda ya no está disponible.',
      oc_not_found: 'Este enlace de Reto Abierto no existe o caducó — ¡juega en solitario!',
      oc_pending_badge: 'Sincronización pendiente',
      oc_pending_notice:
        'Puntuación guardada localmente — aún no se pudo conectar con la clasificación.',
      oc_play_now: 'Jugar Reto',
      oc_rate_limited:
        'El servidor está ocupado ahora mismo — espera un momento e inténtalo de nuevo.',
      oc_rate_limited_load:
        'El Reto Abierto está ocupado ahora mismo — espera un momento e inténtalo de nuevo, o juega en solitario.',
      oc_rate_limited_load_sec:
        'El Reto Abierto está ocupado ahora mismo — espera {sec}s e inténtalo de nuevo, o juega en solitario.',
      oc_rate_limited_refresh:
        'La clasificación en vivo está ocupada — espera un momento antes de actualizar de nuevo.',
      oc_rate_limited_refresh_sec:
        'La clasificación en vivo está ocupada — espera {sec}s antes de actualizar de nuevo.',
      oc_rate_limited_sec:
        'El servidor está ocupado ahora mismo — espera {sec}s e inténtalo de nuevo.',
      oc_refresh: 'Actualizar',
      oc_refresh_aria: 'Actualizar clasificación',
      oc_refresh_cached_error:
        'No se pudo actualizar la clasificación en vivo. Mostrando los últimos resultados guardados.',
      oc_refresh_error:
        'No se pudo actualizar la clasificación en vivo ahora mismo. Inténtalo de nuevo.',
      oc_refreshing: 'Actualizando...',
      oc_rematch_all_done_cta: '¡Todo Completado! Ver Retos Abiertos',
      oc_rematch_coalesced_other_puzzle: 'Ronda 2 en otro reto — ¡abriéndolo!',
      oc_rematch_coalesced_same_puzzle: 'Ronda 2 ya iniciada — ¡te uniste a su tabla!',
      oc_rematch_next_cta: 'Revancha Siguiente Reto: {game}',
      oc_retry_cta: 'Reintentar',
      oc_retrying: 'Sincronizando...',
      oc_returning_notice:
        '¡Bienvenido de nuevo, {name}! Tu resultado ya está guardado en esta clasificación.',
      oc_scope_mismatch_aria: 'Reto de otro día',
      oc_scope_mismatch_banner: 'Este Reto Abierto es para {target}, no para este reto.',
      oc_scope_mismatch_cta: 'Ir al Reto',
      oc_series_aria: 'Marcador de la serie del Reto Abierto',
      oc_series_draws_short: '{d}E',
      oc_series_round_label: 'SERIE (RONDA {round})',
      oc_series_share_line: '🏆 Serie (Ronda {round}): {tally}',
      oc_series_wdl_short: '{w}V-{d}E-{l}D',
      oc_share_challenge: 'Compartir Reto',
      oc_share_image: 'Compartir Imagen',
      oc_share_url_aria: 'Enlace del reto',
      oc_stat_best_time: 'Mejor Tiempo',
      oc_stat_players: 'Jugadores',
      oc_stat_solved: 'Resueltos',
      oc_submit_unsynced:
        'Puntuación guardada en este dispositivo, pero no se pudo sincronizar con la clasificación en vivo.',
      oc_sync_expired:
        'Tu puntuación local caducó antes de poder sincronizarse con la clasificación.',
      oc_sync_not_found:
        'Este Reto Abierto ya no está disponible — no se pudo sincronizar tu puntuación.',
      oc_sync_retry_exhausted:
        'No se pudo sincronizar tu puntuación tras varios intentos. Tu resultado sigue guardado en este dispositivo.',
      oc_sync_scope_mismatch:
        'Este Reto Abierto pertenece a otro reto — no se envió tu puntuación.',
      oc_sync_still_pending: 'Aún no se pudo sincronizar. Mantendremos tu puntuación en cola.',
      oc_sync_success: '¡Puntuación sincronizada en la clasificación!',
      oc_tiebreak_note: 'Orden: Puntuación → Vidas → Rareza → Tiempo',
      oc_tiebreak_note_lower: 'Orden: Victoria → Menos pistas → Vidas → Rareza → Tiempo',
      oc_title: 'Reto Abierto',
      oc_updated_now: 'Actualizado ahora',
      oc_view_board: 'Ver Clasificación',
      oc_waiting_friends:
        '¡Ya estás en la tabla! Comparte el enlace para invitar amigos y actualiza para ver los resultados en vivo.',
      oc_you_badge: 'TÚ',
      outcome_lineups_completed: '¡LÍNEAS COMPLETAS!',
      outcome_loss_default_msg: '¡Te quedaste sin vidas! Mejor suerte mañana.',
      outcome_loss_title: 'FIN DEL JUEGO',
      outcome_match_completed: 'PARTIDO FINALIZADO',
      outcome_missed: 'Fallado',
      outcome_partial_default_msg:
        '¡Llegaste al pitido final! Puntuación: {score}/{maxScore}. ¡Gran esfuerzo y resistencia!',
      outcome_partial_title: '¡GRAN ESFUERZO!',
      outcome_perfect_title: '¡GENIO TOTAL!',
      outcome_revealed: 'Revelado',
      outcome_solid_effort: '¡BUEN INTENTO!',
      outcome_solved: 'Resuelto',
      outcome_win_title: '¡COMPLETADO!',
      passport_difficulty_easy: 'Fácil',
      passport_difficulty_hard: 'Difícil',
      passport_difficulty_medium: 'Medio',
      passport_difficulty_unicorn: 'El Unicornio',
      passport_eligible_players: '{count} Jugadores Válidos',
      passport_modal_loss_msg: '¡Lástima! Completaste {score} de {total} pasos para {club}.',
      passport_modal_loss_title: '¡SIN VIDAS!',
      passport_modal_partial_msg:
        '¡Escalera superada! Completaste {score} de {total} sellos del pasaporte de {club}.',
      passport_modal_partial_title: '¡ESCALERA SUPERADA!',
      passport_modal_surrender_msg:
        'Terminaste la escalera antes de tiempo con {score} de {total} pasos para {club}.',
      passport_modal_surrender_title: 'TE RENDISTE',
      passport_modal_win_msg: '¡Impresionante! Dominaste la escalera de nacionalidades de {club}.',
      passport_modal_win_title: '¡ESCALERA CONQUISTADA!',
      passport_skipped: 'Saltado',
      passport_solved_player: 'Acertado: {player}',
      passport_unfinished: 'Sin completar',
      passport_view_all_qualifying: 'Ver los {count} jugadores válidos',
      pc_active_badge: 'ACTIVO',
      pc_badge_instant_win: 'VICTORIA DIRECTA ⭐️',
      pc_badge_skipped: 'SALTADO',
      pc_badge_solved: 'COMPLETADO',
      pc_chain_completed_title: '¡CADENA COMPLETADA!',
      pc_chain_survived_title: '¡CADENA SUPERADA!',
      pc_clubs_label: 'Clubes:',
      pc_complete_prev_step: 'Completa el Paso {step} para desbloquear la siguiente pista',
      pc_current_step: 'PASO ACTUAL {step}',
      pc_give_up_msg:
        '¿Estás seguro de que quieres rendirte? Se revelará el jugador misterioso y la cadena completa.',
      pc_instant_win_modal_msg:
        '¡Increíble IQ futbolístico! Identificaste a {player} directamente y completaste la cadena.',
      pc_instant_win_title: '¡VICTORIA DIRECTA!',
      pc_instant_win_toast_msg: '¡Adivinaste directamente al Jugador del Día ({player})!',
      pc_instant_win_toast_title: '⭐️ ¡VICTORIA DIRECTA! ⭐️',
      pc_load_error:
        'No se pudo cargar la lista completa de futbolistas. Comprueba tu conexión y vuelve a abrir para reintentar.',
      pc_loading_valid: 'Cargando futbolistas válidos...',
      pc_loss_modal_msg:
        '¡Mala suerte! El jugador misterioso de hoy era {player}. ¡Revisa la cadena completa abajo!',
      pc_loss_modal_msg_league:
        '¡Mala suerte! El jugador misterioso era {player}. ¡Revisa la cadena completa abajo!',
      pc_must_have_played: 'Debe haber jugado en los {count} clubes / selecciones:',
      pc_partial_modal_msg:
        '¡Superaste la cadena de compañeros hasta {player}! Acertaste {score} de {total} enlaces.',
      pc_played_for: 'Jugó en: ',
      pc_show_more: 'Mostrar más ({remaining} restantes)',
      pc_show_valid: 'Mostrar los {count} futbolistas válidos',
      pc_skipped: 'Saltado',
      pc_skipped_step_toast: 'Paso {step} saltado. ¡Siguiente criterio desbloqueado!',
      pc_step_club: 'Paso {step}: + {club}',
      pc_step_criteria_label: 'CRITERIO PASO {step} — NOMBRA A UN JUGADOR QUE HAYA JUGADO EN:',
      pc_step_locked: 'Paso {step} — Bloqueado',
      pc_step_meta: 'PASO {num} · {club}',
      pc_step_solved_msg: '¡{player} cumple con todos los criterios activos!',
      pc_step_solved_title: '¡PASO SUPERADO!',
      pc_var_overruled_msg: 'VAR Corrige: ¡Paso {step} resuelto con "{player}"!',
      pc_win_modal_msg:
        '¡Magistral! Conectaste todos los clubes de la cadena para descubrir a {player}.',
      pc_wrong_guess_msg: '{player} no jugó en {clubs}. Pierdes 1 vida.',
      pc_wrong_guess_title: 'INTENTO INCORRECTO',
      pc_your_pick: 'Tu elección: ',
      pf_already_guessed_player: '¡Ya habías intentado con {player}!',
      pf_complete_prev_stamp: 'Completa el Sello #{num} para revelar el destino',
      pf_give_up_msg:
        '¿Estás seguro de que quieres rendirte? Se revelarán todas las respuestas del pasaporte.',
      pf_in_progress: 'En Curso',
      pf_incorrect_guess_msg: '{player} no representó a {club} con {nat}. Pierdes 1 vida.',
      pf_incorrect_guess_title: '¡INTENTO INCORRECTO!',
      pf_initials_label: 'Iniciales: {initials}',
      pf_keep_trying: 'SEGUIR INTENTANDO',
      pf_locked_label: 'Bloqueado',
      pf_locked_upper: 'BLOQUEADO',
      pf_only_one_unicorn: '¡Solo 1 Unicornio Elegible!',
      pf_player_not_recognized: 'Jugador no reconocido. Por favor elige de la lista desplegable.',
      pf_pos_label: 'Posición: {pos}',
      pf_qualifying_players: '{count} Futbolistas Elegibles',
      pf_share_step: 'Paso {num}',
      pf_skip_stamp_confirm: 'SALTAR SELLO',
      pf_skip_stamp_msg: '¿Saltar este sello de nacionalidad y pasar al siguiente país?',
      pf_skip_stamp_title: '¿SALTAR ESTE SELLO?',
      pf_stamp_collected_msg: '¡{player} jugó en {club} y representó a {nat}!',
      pf_stamp_collected_title: '¡SELLO CONSEGUIDO!',
      pf_stamp_skipped: 'Sello saltado.',
      pf_stamp_title: 'Sello #{num}',
      pf_stamp_upper: 'SELLO #{num}',
      pf_step_prompt_localized: 'PASO {step} — NOMBRA A UN JUGADOR {demonym} DE {club}:',
      pf_total_qualifying: '{count} total elegibles',
      pf_unicorn_stamp: 'El Sello Unicornio',
      pf_valid_label: 'Válidos:',
      pf_var_overruled_msg: 'VAR Corrige: ¡Sello de {nat} desbloqueado con "{player}"!',
      pf_your_answer: 'Tu respuesta:',
      pfc_input_placeholder: 'Escribe un futbolista {demonym} que haya jugado en {club}...',
      play_next_game: 'SIGUIENTE: {game}',
      played: 'Jugadas',
      played_streak: 'Racha Jugada',
      player_profile_link_aria: 'Ver perfil de {name} en Transfermarkt',
      png_preview_close: 'Cerrar vista previa PNG',
      png_preview_loading: 'Generando tarjeta PNG…',
      png_preview_title: 'TU TARJETA PARA COMPARTIR',
      png_save_btn: 'GUARDAR PNG',
      png_share_btn: 'COMPARTIR IMAGEN',
      popup_blocked_copied_toast: 'Ventana bloqueada — ¡resultado copiado al portapapeles! 📋',
      popup_blocked_manual_toast: 'Ventana bloqueada — copia tu resultado abajo.',
      post_game_completed: 'Juego Completado',
      prev: 'Anterior',
      puzzle: 'PUZZLE',
      puzzle_badge_current: 'PUZZLE #{num}',
      puzzle_badge_past: 'PUZZLE #{num} — ANTERIOR',
      puzzle_pill: 'Puzzle #{num}',
      pw_all_clues_revealed: '¡Las 5 pistas de compañeros ya están reveladas!',
      pw_already_guessed_err: '¡Ya habías intentado con este jugador!',
      pw_brilliant_title: '¡MAGNÍFICO!',
      pw_clue_1: 'PISTA 1 · 20º MÁS FRECUENTE 🔥',
      pw_clue_2: 'PISTA 2 · 10º MÁS FRECUENTE 🧠',
      pw_clue_3: 'PISTA 3 · 5º MÁS FRECUENTE ⚡',
      pw_clue_4: 'PISTA 4 · 2º MÁS FRECUENTE 🎯',
      pw_clue_5: 'PISTA 5 · #1 MÁS FRECUENTE 🎁',
      pw_clue_fallback: 'PISTA {num}',
      pw_clue_revealed_toast: '¡Pista {num} revelada!',
      pw_deduced_in_clues: '¡Dedujiste a {player} en {count} pista(s)!',
      pw_deduced_restore: '¡Dedujiste a {player}!',
      pw_give_up_msg: '¿Estás seguro de que quieres rendirte? Se revelará el jugador misterioso.',
      pw_keep_guessing: 'SEGUIR JUGANDO',
      pw_loss_league: 'El jugador misterioso era {player}. ¡Listo para el siguiente puzzle!',
      pw_loss_restore: 'El jugador misterioso era {player}.',
      pw_loss_tomorrow: 'El jugador misterioso era {player}. ¡Mejor suerte mañana!',
      pw_magnificent_title: '¡MAGNÍFICO!',
      pw_matches_label: 'Partidos',
      pw_matches_together_toast: '💡 ¡{name} jugó {count} partidos juntos!',
      pw_matches_together_toast_one: '💡 ¡{name} jugó {count} partido juntos!',
      pw_matches_with: 'Partidos con {name}',
      pw_mystery_player_match: '¡{player} es el jugador misterioso de hoy!',
      pw_mystery_revealed: 'Jugador misterioso revelado.',
      pw_nat_hint_label: 'Pista de nacionalidad',
      pw_not_mystery_player: '¡{player} no es el jugador misterioso de hoy!',
      pw_pos_hint_label: 'Pista de posición',
      pw_reveal_matches_title: 'Revelar partidos jugados juntos',
      pw_reveals_after: 'Se desbloquea tras un fallo o al saltar',
      pw_skip_clue_confirm: 'SALTAR PISTA',
      pw_skip_clue_msg:
        '¿Estás seguro de que quieres revelar la Pista {num} sin enviar un intento?',
      pw_skip_clue_title: '¿SALTAR PISTA?',
      pw_skipped_to_clue: 'Pista {num} saltada',
      pw_unlocked_clue: 'Desbloqueó Pista {num}.',
      pw_unlocked_clue_clubs: 'Desbloqueó Pista {num}: Jugó con {name} ({clubs}).',
      pw_unlocked_clue_player: 'Desbloqueó Pista {num}: Jugó con {name}.',
      pwa_badge_app: 'App',
      pwa_banner_desc: '¡Instálala para jugar los retos diarios al instante y seguir tu racha!',
      pwa_close_label: 'Cerrar',
      pwa_dismiss_label: 'Descartar aviso',
      pwa_fallback_guidance:
        'Abre el menú del navegador (⋮) y selecciona "Instalar aplicación" o "Añadir a pantalla de inicio".',
      pwa_icon_alt: 'Icono de Playmaker',
      pwa_install_btn: 'Instalar',
      pwa_install_label: 'Instalar aplicación',
      pwa_ios_desc:
        'Instala esta app en tu iPhone o iPad para disfrutar del arcade a pantalla completa:',
      pwa_ios_done: '¡Entendido!',
      pwa_ios_step1_post: '{icon} en la barra de Safari',
      pwa_ios_step1_pre: 'Pulsa el botón',
      pwa_ios_step1_share: 'Compartir',
      pwa_ios_step2_add: 'Añadir a pantalla de inicio',
      pwa_ios_step2_pre: 'Desliza hacia abajo y pulsa',
      pwa_ios_title: 'Instalar Playmaker',
      rarity_badge_missed_sr: 'Penalización por casilla fallada {weight}',
      rarity_badge_pick_live_sr: 'Elegido por el {weight}% de los jugadores hoy, menor es más raro',
      rarity_badge_pick_sr: 'Puntuación de rareza {weight}, menor es más raro',
      rarity_badge_popular_live_sr: 'Elección más popular hoy, {weight}% de los jugadores',
      rarity_badge_popular_sr: 'Puntuación de rareza más popular {weight}',
      rarity_badge_rarest_live_sr: 'Elección más rara, {weight}% de los jugadores',
      rarity_badge_rarest_sr: 'Puntuación de rareza más rara posible {weight}',
      rarity_breakdown_caption:
        'Comparación de rareza por elección frente a las respuestas más populares y más raras posibles',
      rarity_breakdown_region: 'Desglose de rareza por elección',
      rarity_breakdown_toggle: 'Ver desglose de elecciones',
      rarity_col_pick: 'Tu Elección',
      rarity_col_popular: 'Más Pop.',
      rarity_col_rarest: 'Más Raro',
      rarity_est: 'Rareza estimada',
      rarity_missed_label: 'Fallado',
      rarity_rarest_pick: 'Elección más rara',
      rarity_score: 'Puntuación de Rareza',
      rarity_share_line: '💎 Rareza: {score} ({tier})',
      rarity_status_estimated: 'Estimado · Datos en vivo tras 20 partidas',
      rarity_status_live: 'Elecciones en vivo · {count} jugadores',
      rarity_status_live_generic: 'Elecciones en vivo',
      rarity_tier_crowd_fav: 'Favorito',
      rarity_tier_cult_hero: 'Héroe de Culto',
      rarity_tier_deep_cut: 'Joya Oculta',
      rarity_tier_household: 'Clásico',
      rarity_tier_unicorn: 'Unicornio',
      rarity_tooltip: 'Menor es más raro (1–99 por acierto, +100 por casilla fallada)',
      rarity_tooltip_live:
        'Menor es más raro (1%–99% de los jugadores de hoy por acierto, +100 por casilla fallada)',
      rem_cal_or: 'O añade al calendario:',
      rem_cta: 'Recordatorio Diario',
      rem_desc: 'Elige la hora antes del reinicio 00:00 UTC',
      rem_desc_local: 'Elige cuándo recibir aviso antes del reinicio {resetTime}',
      rem_ics: 'Descargar .ics',
      rem_lbl: 'Hora del Recordatorio Diario',
      rem_push_active_short: 'Push · {time}',
      rem_push_err_api: 'Error del servidor. Reintenta.',
      rem_push_err_generic: 'No se pudo guardar. Reintenta.',
      rem_push_err_missing_sub: 'Suscripción caducada. Reintenta.',
      rem_push_err_network: 'Error de conexión. Reintenta.',
      rem_push_err_offline: 'Sin conexión. Reconecta y reintenta.',
      rem_push_lbl: 'Notificaciones Push',
      rem_push_retry: 'Reintentar',
      rem_push_saving: 'Guardando {time}...',
      rem_sub: 'RECORDATORIOS DIARIOS',
      results_available_many: '{count} resultados disponibles',
      results_available_one: '1 resultado disponible',
      resume_next_game: 'REANUDAR: {game}',
      reveal_matches_aria: 'Revelar Partidos de {name} (Pista #{num})',
      reveal_matches_btn: 'Revelar Partidos',
      rollover_cta: 'Jugar el de Hoy',
      rollover_desc: 'Actualiza para jugar el reto diario de hoy.',
      rollover_dismiss: 'Cerrar',
      rollover_title: '¡El nuevo reto de hoy está activo!',
      row_hint_aria: 'Revelar todas las pistas de la fila #{num}',
      row_reveal_aria: 'Revelar jugador de la fila #{num}',
      score: 'Puntuación',
      searching: 'Buscando...',
      settings_btn_aria: 'Ajustes de pantalla',
      settings_close_aria: 'Cerrar ajustes',
      settings_dark_theme_desc: 'Usa una superficie oscura. Desactívalo para el Modo Claro.',
      settings_dark_theme_label: 'Tema Oscuro',
      settings_dark_theme_off_announce: 'Modo claro activado.',
      settings_dark_theme_on_announce: 'Tema oscuro activado.',
      settings_high_contrast_desc:
        'Para mejor visión del color. Usa naranja y azul cielo en estados y resultados.',
      settings_high_contrast_label: 'Modo Alto Contraste',
      settings_high_contrast_off_announce: 'Modo de alto contraste desactivado.',
      settings_high_contrast_on_announce: 'Modo de alto contraste activado.',
      settings_subtitle: 'PREFERENCIAS DE PANTALLA',
      settings_title: 'Ajustes',
      sfx_desc: 'Sonidos y háptica al jugar.',
      sfx_label: 'Efectos de Sonido',
      sfx_off: 'Sonido desactivado.',
      sfx_on: 'Sonido activado.',
      share: 'Compartir',
      share_card_league_permalink: '{league} · #{num} ENLACE',
      share_card_permalink: 'TU TARJETA · #{num} ENLACE',
      share_challenge: '¿Puedes superar mi puntuación?',
      share_success_toast: '¡Resultado compartido!',
      shortcuts_action_close: 'Cerrar ventana o lista',
      shortcuts_action_focus_input: 'Enfocar campo de respuesta',
      shortcuts_action_hint: 'Revelar pista',
      shortcuts_action_more_or_less_less: 'Elegir Menos (con foco)',
      shortcuts_action_more_or_less_more: 'Elegir Más (con foco)',
      shortcuts_action_stats: 'Abrir estadísticas',
      shortcuts_action_submit: 'Enviar selección del autocompletado',
      shortcuts_action_toggle_help: 'Abrir o cerrar guía de atajos',
      shortcuts_close_aria: 'Cerrar atajos de teclado',
      shortcuts_footer_aria: 'Pulsa ? para ver los atajos',
      shortcuts_footer_note: 'Los atajos se pausan automáticamente al escribir en un campo.',
      shortcuts_footer_prefix: 'Pulsa',
      shortcuts_footer_suffix: 'para ver los atajos',
      shortcuts_subtitle: 'CONTROLES DE ESCRITORIO',
      shortcuts_title: 'Atajos de Teclado',
      skip: 'Saltar',
      skip_to_main: 'Saltar al contenido principal',
      slot_hint_aria: 'Revelar pista para {label} casilla #{num}',
      slot_hint_title: 'Revelar pista para esta casilla',
      starter_hint_aria: 'Pista para {team} {zone} #{num}',
      starter_hint_aria_no_num: 'Pista para {team} {zone} titular {index}',
      stats_backup_btn: 'Copia / Restaurar',
      stats_btn_aria: 'Ver estadísticas',
      stats_cal_aria: 'Calendario mensual de rachas',
      stats_cal_detail_browse_archive: 'Abrir Archivo de 90 días',
      stats_cal_detail_frozen_note: 'Un Escudo de Racha protegió tu racha en esta fecha.',
      stats_cal_detail_no_games: 'No completaste retos diarios en esta fecha.',
      stats_cal_detail_play_archive: 'Jugar Archivo',
      stats_cal_detail_play_today: 'Jugar Hoy',
      stats_cal_detail_played_heading: 'Jugado este día',
      stats_cal_detail_repair_cta: 'Reparar Racha de Ayer',
      stats_cal_detail_repair_note:
        'Completa 1 puzzle del archivo de ayer para restaurar tu racha.',
      stats_cal_detail_repaired_note: 'Reparaste tu racha en esta fecha.',
      stats_cal_empty: 'Sin actividad de racha en este mes.',
      stats_cal_frozen: 'Protegido',
      stats_cal_future: 'Próximo',
      stats_cal_missed: 'Sin jugar',
      stats_cal_next: 'Mes siguiente',
      stats_cal_played: 'Jugado',
      stats_cal_prev: 'Mes anterior',
      stats_cal_repaired: 'Reparado',
      stats_cal_today: 'Hoy',
      stats_close_aria: 'Cerrar estadísticas',
      stats_clue_distribution: 'Distribución de Pistas',
      stats_empty_state: 'Completa el puzzle de hoy para ver tu distribución de puntuaciones.',
      stats_missed: 'Fallado',
      stats_score_distribution: 'Distribución de Puntuación',
      stats_tab_calendar: 'Calendario',
      stats_title: 'Estadísticas',
      step_reveal_aria: 'Revelar este paso (cuesta 1 vida)',
      streak: 'Racha',
      streak_comeback_freeze_desc:
        'Juega 1 partida hoy antes de {resetTime} para aplicar tu Escudo de Racha y mantenerla viva.',
      streak_comeback_freeze_short_desc: '1 juego hoy · {resetTime}',
      streak_comeback_freeze_short_title: 'Racha de {count} días protegida',
      streak_comeback_freeze_title: '¡Tu Racha Jugada de {count} días está protegida!',
      streak_comeback_freeze_title_one: '¡Tu Racha Jugada de {count} día está protegida!',
      streak_comeback_frozen_desc:
        'Ayer está cubierto por un Escudo de Racha. Completa 1 juego hoy antes de {resetTime} para extender tu racha.',
      streak_comeback_play_cta: 'Jugar hoy para salvar',
      streak_comeback_play_cta_short: 'Jugar',
      streak_comeback_repair_cta: 'Reparar puzzle de ayer',
      streak_comeback_repair_cta_short: 'Reparar',
      streak_comeback_repair_desc:
        'Completa 1 puzzle del archivo de ayer antes de {resetTime} para restaurar tu racha.',
      streak_comeback_repair_short_desc: '1 puzzle de ayer · {resetTime}',
      streak_comeback_repair_short_title: 'Racha de {count} días reparable',
      streak_comeback_repair_title: '¡Tu Racha Jugada de {count} días se puede reparar!',
      streak_comeback_repair_title_one: '¡Tu Racha Jugada de {count} día se puede reparar!',
      streak_day1_nudge_desc:
        'Ayer empezaste una racha de 1 día. Completa 1 juego antes de {resetTime} para llegar al día 2.',
      streak_day1_nudge_short_desc: '1 juego hoy · {resetTime}',
      streak_day1_nudge_short_title: '¡Racha de 2 días hoy!',
      streak_day1_nudge_title: '¡Consigue hoy una racha de 2 días!',
      streak_freeze_earned: '+1 Escudo ganado',
      streak_freeze_used: 'Escudo aplicado',
      streak_freezes_label: 'Escudos',
      streak_modal_repair_cta: 'Reparar ayer',
      streak_modal_repair_prompt: 'Restaura tu racha de {count} días',
      streak_modal_repair_prompt_one: 'Restaura tu racha de {count} día',
      streak_pill_freeze_ready: 'ESCUDO LISTO',
      streak_pill_frozen_grace: 'PROTEGIDA',
      streak_pill_repairable: 'REPARABLE',
      streak_repaired_msg: 'Ayer reparado',
      streak_risk_cta: 'Recordatorio',
      streak_risk_desc: 'Completa 1 juego hoy antes de {resetTime}.',
      streak_risk_dismiss_aria: 'Ocultar aviso de racha',
      streak_risk_freeze_note: '{count} escudo listo',
      streak_risk_play_cta: 'Jugar {game}',
      streak_risk_play_cta_short: 'Jugar',
      streak_risk_play_fallback: 'Jugar Siguiente',
      streak_risk_short_desc: '1 juego hoy · {resetTime}',
      streak_risk_short_title: 'Racha de {count} días en riesgo',
      streak_risk_short_title_one: 'Racha de {count} día en riesgo',
      streak_risk_title: '¡Tu Racha Jugada de {count} días está en riesgo!',
      streak_risk_title_one: '¡Tu Racha Jugada de {count} día está en riesgo!',
      streak_tag_freeze_ready: 'Escudo Listo',
      streak_tag_frozen_grace: 'Protegida',
      streak_tag_repairable: 'Reparable',
      submit: 'ENVIAR',
      switch_to: 'English',
      switch_to_en_title: 'Cambiar a Inglés',
      switch_to_es_title: 'Cambiar a Español',
      switch_to_pt_title: 'Cambiar a Portugués',
      tagline_anyone_but: 'Trivia inversa: adivina a todos excepto a la estrella',
      tagline_career_flight: 'Deduce a una estrella oculta desde su mapa cronológico de vuelos',
      tagline_club_connect: '5 jugadores, 1 club los fichó a todos',
      tagline_footy_grid: 'Resuelve la cuadrícula 3x3 en 9 intentos o juega 3 en raya',
      tagline_linem_up: 'Adivina los titulares faltantes de partidos históricos',
      tagline_more_or_less: 'Compara estadísticas verificadas en una cadena deslizante',
      tagline_passport_fc: 'Colecciona sellos de nacionalidad para un club',
      tagline_played_with: '5 compañeros revelados por partidos juntos',
      tagline_player_chain: 'Conecta clubes consecutivos mediante compañeros',
      tagline_teammates: 'Nombra a 10 compañeros de la estrella de hoy por su foto',
      tagline_this_and_that: 'Nombra futbolistas que cumplen AMBAS condiciones',
      tagline_top_scorers: 'Nombra a los máximos goleadores',
      tagline_top_transfers: 'Adivina los fichajes récord',
      tagline_transfer_destination: 'Adivina la trayectoria de un jugador',
      tat_all_found: '¡Todos los jugadores encontrados!',
      tat_already_completed_msg:
        'Ya has jugado este desafío hoy. Puntuación final: {score} de {total}.',
      tat_already_completed_title: 'RETO YA COMPLETADO',
      tat_already_guessed: '¡Ya has propuesto a este jugador!',
      tat_correct_toast: '¡Correcto! {name} cumple ambas condiciones.',
      tat_hint_toast: 'Pista #{num}: {nat} · {pos}',
      tat_loss_msg: 'Descubriste {score} de {total} futbolistas válidos.',
      tat_loss_title: '¡FIN DEL JUEGO!',
      tat_partial_msg: '¡Gran conocimiento! Descubriste {score} de {total} futbolistas válidos.',
      tat_partial_title: '¡BUEN INTENTO!',
      tat_players_found: '{score} / {total} jugadores encontrados',
      tat_reveal_cancel: 'CANCELAR',
      tat_reveal_confirm: 'REVELAR',
      tat_reveal_msg: '¿Seguro que deseas revelar este jugador? Contará como fallo.',
      tat_reveal_title: '¿REVELAR JUGADOR?',
      tat_surrender_msg: 'Te has rendido. Descubriste {score} de {total} futbolistas válidos.',
      tat_surrender_title: '¡RETO ABANDONADO!',
      tat_var_approved: '¡VAR Aprobado! {name} es válido.',
      tat_win_msg:
        '¡Intersección impecable! Identificaste a todos los futbolistas que cumplen ambas premisas.',
      tat_win_title: '¡MAESTRO TOTAL!',
      tat_wrong_msg: '{name} no cumple ambas condiciones. Pierdes 1 vida.',
      tat_wrong_title: 'INCORRECTO',
      tat_wrong_toast: '{name} no cumple ambas condiciones.',
      td_career_revealed: 'Trayectoria revelada.',
      td_career_solved_title: '¡TRAYECTORIA COMPLETADA!',
      td_career_survived_title: '¡TRAYECTORIA SUPERADA!',
      td_correct_club_msg: '{club} es correcto!',
      td_from_label: 'DESDE',
      td_give_up_msg: '¿Estás seguro de que quieres rendirte y revelar toda la trayectoria?',
      td_guess_club_before: 'ADIVINA EL CLUB ANTES DE {club}',
      td_incorrect_club_msg: '{club} no es el club anterior. Pierdes 1 vida.',
      td_initial_step_label: 'ADIVINA EL DESTINO DEL PASO 1',
      td_loss_msg: 'No pudiste predecir toda la trayectoria deportiva.',
      td_partial_msg:
        '¡Gran resistencia! Completaste la trayectoria con {score} de {total} clubes.',
      td_reveal_step_msg:
        '¿Estás seguro de que quieres revelar el club anterior de este paso? Contará como fallo.',
      td_reveal_step_title: '¿REVELAR PASO?',
      td_season_label: 'Temporada: {year}',
      td_step_num: 'Paso {step}',
      td_step_ok_to: 'Paso {step}: {club} → {dest}',
      td_step_revealed: 'Paso {step} revelado',
      td_step_revealed_to: 'Paso {step} revelado (→ {dest})',
      td_step_solved: 'Paso {step} completado',
      td_step_wrong_to: 'Paso {step}: traspaso hacia {dest}',
      td_to_label: 'HACIA',
      td_var_approved_step: 'VAR aprobado · Paso {step}',
      td_var_approved_step_to: 'VAR aprobado · Paso {step} (→ {club})',
      td_win_msg: '¡Excelente! Has acertado toda la trayectoria de fichajes.',
      teammates_breakdown_title: 'RESUMEN POR RONDA',
      teammates_correct_toast: '¡Correcto! Es {name} ⚽',
      teammates_guessed_badge: 'Acertado',
      teammates_hint_btn: 'Pista: Clubes en Común',
      teammates_hint_nat_btn: 'Pista: Nacionalidad',
      teammates_matches_together: '{count} partidos juntos',
      teammates_matches_together_one: '{count} partido juntos',
      teammates_name_btn: 'ENVIAR',
      teammates_nat_hint_toast: 'Nacionalidad: {nat} 💡',
      teammates_peak_value: 'Máx: €{val}M',
      teammates_player_portrait_alt: 'Retrato del jugador',
      teammates_round_of: 'Ronda {round}/10',
      teammates_round_title: 'Ronda {round}',
      teammates_shared_clubs: 'Club(es) en Común',
      teammates_skip_btn: 'SALTAR',
      teammates_skipped_badge: 'Saltado',
      teammates_skipped_toast: 'Saltado — era {name}',
      teammates_subtitle: 'Nombra a 10 Compañeros de la Estrella',
      teammates_teammate_num_alt: 'Compañero #{num}',
      teammates_title: 'COMPAÑEROS',
      teammates_who_is: '¿Quién es este compañero?',
      teammates_wrong_guess: 'No es {name} — ¡intenta de nuevo o usa una pista!',
      this_and_that_locked_player: 'Jugador Bloqueado',
      tm_hint_clubs: 'R{round}: Clubes compartidos',
      tm_hint_nat: 'R{round}: Nacionalidad',
      tm_round_frac: 'Ronda {round}/{total}',
      tm_round_giveup_ctx: 'Ronda {round}/{total} ({score}/{total})',
      tm_round_skipped: 'Ronda {round}/{total} saltada',
      toast_already_guessed: '¡"{name}" ya fue adivinado!',
      toast_consent_saved: '¡Preferencias de cookies guardadas! 🍪',
      toast_hint_revealed: '¡Pista revelada! 💡',
      toast_invalid_selection: 'Por favor selecciona una opción de la lista desplegable.',
      toast_life_added: '¡+1 Vida! ❤️',
      top10_already_completed_msg: 'Ya has completado este puzzle.',
      top10_already_played_msg: 'Ya jugaste este puzzle. Puntuación final: {score} / {total}.',
      top10_completed_title: '¡COMPLETADO!',
      top10_correct_msg: '{name} está en la lista!',
      top10_correct_title: '¡CORRECTO!',
      top10_game_over_title: 'FIN DE LA PARTIDA',
      top10_give_up_cancel: 'SEGUIR JUGANDO',
      top10_give_up_confirm: 'RENDIRSE',
      top10_give_up_hint_btn: 'USAR UNA PISTA',
      top10_give_up_msg: '¿Estás seguro de que quieres rendirte y revelar todas las respuestas?',
      top10_give_up_partial_credit: 'Tu progreso cuenta como parcial y mantiene activa tu racha.',
      top10_give_up_streak_safe: 'Tu racha de {streak} días se mantiene con crédito parcial.',
      top10_give_up_streak_warn:
        'Rendirte ahora cuenta como derrota y reinicia tu racha de {streak} días.',
      top10_give_up_switch_btn: 'PROBAR {game}',
      top10_give_up_title: '¿RENDIRSE?',
      top10_give_up_zero_warn: 'Rendirte sin aciertos cuenta como derrota.',
      top10_incorrect_msg: '{name} no está en la lista. Pierdes 1 vida.',
      top10_incorrect_title: '¡INCORRECTO!',
      top10_reveal_player_cancel: 'CANCELAR',
      top10_reveal_player_confirm: 'REVELAR',
      top10_reveal_player_msg: '¿Estás seguro de que quieres revelar este jugador?',
      top10_reveal_player_title: '¿REVELAR JUGADOR?',
      top10_solid_effort_title: '¡BUEN INTENTO!',
      top10_tl_gave_up: 'Rendición',
      top10_tl_not_in_top: 'Fuera del top {total} ({score}/{total})',
      top10_tl_rank_progress: 'Puesto {rank} ({score}/{total})',
      top10_tl_revealed_row: 'Revelado fila #{num}',
      top10_tl_row: 'Fila #{num}',
      top10_tl_row_hint: 'Pista fila #{num}',
      top10_tl_var_approved: 'VAR aprobado · Puesto #{rank}',
      top10_var_dropped_suffix: ' ({dropped} salió del top {max})',
      top10_var_overruled_msg: 'VAR Corrige: ¡{player} insertado en el #{rank}!',
      top_scorers_loss_msg: 'Acertaste {score} de {total} máximos goleadores.',
      top_scorers_mob_goals: '({goals} goles)',
      top_scorers_partial_msg:
        '¡Pitido final! Completaste el tablero y acertaste {score} de {total} máximos goleadores.',
      top_scorers_win_msg: '¡Increíble! Resolviste la tabla de goleadores sin fallos.',
      top_scorers_win_title: '¡BOTA DE ORO!',
      top_transfers_club_label: 'FICHAJES RÉCORD DE',
      top_transfers_club_title: 'Fichajes Récord del Club',
      top_transfers_loss_msg: 'Acertaste {score} de {total} fichajes récord.',
      top_transfers_nat_label: 'LOS FICHAJES MÁS CAROS DE',
      top_transfers_nat_title: 'Récords de Fichajes por Nacionalidad',
      top_transfers_partial_msg:
        '¡Gran esfuerzo! Completaste el tablero y acertaste {score} de {total} fichajes récord.',
      top_transfers_th_transfer: 'Fichaje',
      top_transfers_win_msg: '¡Increíble! Resolviste la tabla de fichajes sin fallos.',
      top_transfers_win_title: '¡GENIO TOTAL!',
      var_already_reviewed: '¡"{guess}" ya fue revisado por el VAR!',
      var_appeal_upheld: 'APELACIÓN ACEPTADA — DECISIÓN CORREGIDA',
      var_appealing: 'Apelando:',
      var_challenge_failed: 'APELACIÓN AL VAR RECHAZADA',
      var_challenge_failed_default: 'La apelación al VAR fue rechazada y se mantiene la decisión.',
      var_check_btn: 'Revisar VAR',
      var_check_for_aria: 'Revisar VAR para {guess}',
      var_check_in_progress: 'REVISIÓN DEL VAR EN CURSO',
      var_close_btn: 'CERRAR',
      var_connection_error:
        'No se pudo conectar con el servidor del VAR. Comprueba tu conexión. Ficha restaurada.',
      var_continue_match: 'CONTINUAR PARTIDO',
      var_criteria_met: 'Criterio cumplido según los registros oficiales.',
      var_daily_limit_heading: 'LÍMITE DIARIO ALCANZADO',
      var_decision_stands_title: 'SE MANTIENE LA DECISIÓN ❌',
      var_end_btn: 'Terminar partido',
      var_in_review_badge: '1 en revisión',
      var_invalid_response:
        'El servicio del VAR devolvió una respuesta no válida. Ficha restaurada para reintentar.',
      var_left_badge: '{count} disp.',
      var_loading_replay: 'CARGANDO REPETICIÓN...',
      var_max_reviews_reached: '✓ MÁXIMO DE 3 REVISIONES VAR ALCANZADO (0 DISP.)',
      var_no_checks_left: '¡No quedan revisiones del VAR en este partido!',
      var_official_review: 'REVISIÓN OFICIAL DEL VAR',
      var_overruled_title: '¡DECISIÓN CORREGIDA! ⚽',
      var_paused_replay: 'EN PAUSA • REPETICIÓN',
      var_rate_limit_daily_reason:
        'Se alcanzó el límite diario de revisiones del VAR. Vuelve a intentarlo mañana.',
      var_rate_limit_heading: 'LÍMITE ALCANZADO — FICHA RESTAURADA',
      var_rate_limit_title: 'SALA VAR OCUPADA',
      var_rate_limit_window_reason:
        'Demasiadas apelaciones al VAR en este momento. Espera un momento y vuelve a intentarlo.',
      var_replay_alt: 'Repetición del VAR',
      var_report_data_error_btn: 'Reportar error de datos',
      var_retry_btn: 'REINTENTAR VAR',
      var_retry_countdown_btn: 'REINTENTAR EN {sec}s',
      var_review: 'Revisión VAR',
      var_room_live: 'SALA VAR / EN DIRECTO',
      var_signal_interrupted: 'SEÑAL INTERRUMPIDA',
      var_status_analyzing: 'ANALIZANDO REPETICIÓN MULTIÁNGULO...',
      var_status_archive: 'REVISANDO ARCHIVO OFICIAL DE COMPETICIÓN...',
      var_status_connecting: 'CONECTANDO CON LOS ÁRBITROS...',
      var_status_pending: 'DECISIÓN PENDIENTE...',
      var_technical_error: 'ERROR TÉCNICO — FICHA RESTAURADA',
      var_timeout_default:
        'El servidor de revisión del VAR agotó el tiempo de espera. Tu ficha ha sido restaurada.',
      var_timeout_error:
        'El servidor de revisión del VAR agotó el tiempo de espera. Ficha restaurada para reintentar.',
      var_token_preserved: '1 FICHA DE VAR CONSERVADA PARA REINTENTAR',
      var_token_refunded: '✓ FICHA DEVUELTA (1 VAR DISPONIBLE • {used}/{max} USADAS)',
      var_unavailable_title: 'VAR NO DISPONIBLE',
      view_results_share: 'Ver Resultados y Compartir',
      whatsapp_opened_toast: 'Abriendo WhatsApp…',
      win_pct: '% Victoria',
      win_streak: 'Racha Ganada',
      wins: 'Victorias',
      x_btn: 'X',
      x_opened_toast: 'Abriendo X…',
    },
    pt: {
      a11y_hint_revealed: 'Dica revelada: {details}',
      a11y_lives_none: 'Nenhuma vida restante',
      a11y_lives_remaining_many: '{count} vidas restantes',
      a11y_lives_remaining_one: '1 vida restante',
      a11y_modal_score: 'Placar final {score} de {maxScore}.',
      a11y_player_revealed: 'Jogador revelado: {name}',
      a11y_step_revealed: 'Etapa revelada: {name}',
      a11y_var_accepted: 'VAR corrigiu: apelação aceita. {reason}',
      a11y_var_available: 'Botão de apelação ao VAR disponível.',
      a11y_var_error: 'VAR indisponível. {reason}',
      a11y_var_final: 'Última vida. Revisar VAR ou Encerrar partida.',
      a11y_var_rejected: 'VAR confirmou: decisão mantida. {reason}',
      a11y_var_started: 'Revisão do VAR iniciada para {guess}.',
      ab_already_guessed: 'Você já deu palpite em {name}!',
      ab_correct_toast: '✅ Correto: {name}!',
      ab_excluded_toast: '🚫 Esse é o jogador do dia! (Qualquer um menos...)',
      ab_multi_hit: '🔥 MULTI-ACERTO! {name} preencheu espaços em {count} tabelas!',
      ab_over_msg: 'Você resolveu {solved} de {total} espaços válidos.',
      ab_over_title: 'FIM DE JOGO!',
      ab_partial_msg: 'Ótimo esforço! Você completou mais de 50% dos alvos ({solved}/{total})!',
      ab_partial_title: 'TABELAS SUPERADAS!',
      ab_var_multi: '🔥 VAR Aprovado: "{name}" preencheu espaços em {count} tabelas!',
      ab_var_single: '✅ VAR Aprovado: "{name}" adicionado à Tabela {num}!',
      ab_win_msg: 'Brilhante! Você encontrou todos os jogadores válidos!',
      ab_win_title: 'TODAS AS TABELAS CONQUISTADAS!',
      ab_wrong_msg: '{name} não se encaixa em nenhuma tabela ativa. Perdeu 1 vida.',
      ab_wrong_title: 'PALPITE INCORRETO',
      ab_wrong_toast: '{name} não se encaixa em nenhuma tabela ativa.',
      all_games: 'Todos os Jogos',
      b_as: 'Média',
      b_ca: 'Média da Comunidade',
      b_ls: 'Estatísticas da comunidade liberadas após {min} partidas diárias.',
      b_p: '{count} jogadores',
      b_rk: 'Sua Posição',
      b_t: 'Comunidade Hoje',
      b_wr: 'Taxa de Vitória',
      back_in_time: 'Jogar Desafios Anteriores',
      back_to_playmaker: '← Voltar ao Playmaker',
      backup_confirm_replace:
        'Clique em "Restaurar Dados" novamente para confirmar a substituição de todos os dados locais.',
      backup_copied: 'Código de backup copiado!',
      backup_copy_code: 'Copiar Código de Backup',
      backup_copy_fallback:
        'Não foi possível copiar automaticamente. Seu código de backup está selecionado abaixo—pressione Ctrl/Cmd+C para copiar.',
      backup_desc:
        'Salve ou transfira seu histórico, sequências, conquistas e ligas privadas entre dispositivos sem criar conta.',
      backup_error_disallowed_key:
        'Este backup contém dados não reconhecidos e não pode ser restaurado. Exporte um novo backup.',
      backup_error_empty: 'Cole um código de backup ou importe um arquivo JSON primeiro.',
      backup_error_export_code:
        'Não foi possível criar seu código de backup agora. Tente novamente.',
      backup_error_export_json:
        'Não foi possível baixar seu arquivo de backup agora. Tente novamente.',
      backup_error_file_read:
        'Não foi possível ler o arquivo selecionado. Escolha seu arquivo de backup novamente.',
      backup_error_invalid_app:
        'Este arquivo não é um backup do Playmaker. Escolha um backup exportado do Playmaker.',
      backup_error_invalid_code:
        'Esse código parece incompleto ou danificado. Copie o código completo e tente novamente.',
      backup_error_invalid_json:
        'Não foi possível ler esse backup. Confira se colou o código completo ou escolheu um arquivo do Playmaker.',
      backup_error_invalid_keys:
        'Este backup está sem o seu progresso salvo. Exporte um novo backup e tente novamente.',
      backup_error_invalid_schema:
        'Isso não parece um backup do Playmaker. Copie um novo código nas Configurações.',
      backup_error_invalid_type:
        'Formato de backup não compatível. Cole um código do Playmaker ou escolha um arquivo de backup.',
      backup_error_invalid_value:
        'Alguns dados salvos neste backup estão danificados. Exporte um novo backup e tente novamente.',
      backup_error_storage_unavailable:
        'O armazenamento do navegador não está disponível. Permita dados do site ou saia do modo privado e tente novamente.',
      backup_error_storage_write_failed:
        'Não foi possível salvar o progresso restaurado. Libere espaço no navegador e tente novamente.',
      backup_error_too_large: 'Este backup é grande demais. Tente copiar um novo código.',
      backup_error_too_many_keys:
        'Este backup tem registros demais para restaurar. Exporte um novo backup e tente novamente.',
      backup_error_unsupported_version:
        'Este backup foi feito em uma versão mais recente do Playmaker. Recarregue a página e tente novamente.',
      backup_export_json: 'Exportar JSON',
      backup_exported_json: 'Backup baixado ({filename}).',
      backup_import_file: 'Importar JSON',
      backup_import_file_aria: 'Importar arquivo de backup JSON',
      backup_mode_merge: 'Mesclar por data',
      backup_mode_replace: 'Substituir tudo',
      backup_paste_placeholder: 'Cole o código PM1... ou JSON aqui',
      backup_restore_btn: 'Restaurar Dados',
      backup_section_title: 'BACKUP E RESTAURAÇÃO',
      backup_success: 'Dados restaurados ({count} registros)!',
      badge_already_used: 'Já Usado',
      badge_failed: 'PERDIDO ❌',
      badge_in_progress: 'EM ANDAMENTO ⏳',
      badge_new: 'NOVO ✨',
      badge_partial: 'PARCIAL ⚡',
      badge_solved: 'RESOLVIDO ✅',
      best_played_streak: 'Melhor Sequência Jogada',
      best_short: 'Recorde',
      best_streak: 'Melhor Sequência de Vitórias',
      best_win_streak: 'Melhor Sequência de Vitórias',
      bit_days: 'Há {d} dias',
      bit_days_one: 'Há {d} dia',
      bit_today: 'Desafio de Hoje',
      bit_yest: 'Ontem',
      card_hint_aria: 'Revelar dica do card #{num}',
      card_hint_title: 'Revelar dica de nacionalidade e posição',
      card_reveal_aria: 'Revelar jogador #{num}',
      card_reveal_title: 'Revelar este jogador',
      catalog_error_clubs: 'Não foi possível carregar os clubes. Verifique sua conexão.',
      catalog_error_players: 'Não foi possível carregar os jogadores. Verifique sua conexão.',
      catalog_partial_offline: 'Offline — mostrando resultados em cache.',
      catalog_retry: 'Tentar novamente',
      catalog_submit_error_clubs:
        'Não foi possível verificar o clube — problema de conexão. Tente novamente.',
      catalog_submit_error_players:
        'Não foi possível verificar o jogador — problema de conexão. Tente novamente.',
      cc_clue_num: 'Dica #{num}',
      cc_connected_title: 'CONECTADO!',
      cc_free_fee: 'Livre / Não revelado',
      cc_from_club: 'de {club}',
      cc_give_up_msg: 'Tem certeza de que deseja desistir e revelar a resposta?',
      cc_loss_msg: 'O clube misterioso de hoje era {club}. Mais sorte amanhã!',
      cc_loss_msg_league: 'O clube misterioso era {club}. Pronto para o próximo desafio!',
      cc_many_cards: '{count} cartas',
      cc_mystery_club_label: 'O CLUBE MISTERIOSO',
      cc_mystery_club_was_label: 'O CLUBE MISTERIOSO ERA',
      cc_mystery_revealed: 'Clube misterioso revelado.',
      cc_one_card: '1 carta',
      cc_player_label: 'Jogador',
      cc_unlocked_clue: 'Desbloqueou Dica {num}: {player}.',
      cc_var_overruled: 'VAR aprovado na Dica {num}.',
      cc_win_final_msg: 'No último lance! Você conectou todos os jogadores ao {club}!',
      cc_win_first_msg: 'Inacreditável! Você descobriu {club} com apenas um jogador!',
      cc_win_reveals_msg: 'Brilhante! Você conectou todos ao {club} após {score} revelações!',
      cc_wrong_club_msg: 'Não é {club}. Aqui está mais um jogador de dica.',
      cc_wrong_club_title: 'CLUBE ERRADO!',
      cf_already_guessed: 'Você já chutou {name}!',
      cf_free_transfer: 'Sem Custos',
      cf_hint_fee_active: 'Valores Visíveis',
      cf_hint_fee_btn: 'Dica Valor',
      cf_hint_season_active: 'Temporadas Visíveis',
      cf_hint_season_btn: 'Dica Temporada',
      cf_locked_leg: 'O próximo trecho libera no próximo erro',
      cf_loss_msg: 'O jogador misterioso era {player} ({km} km de rota total).',
      cf_map_aria:
        'Mapa cronológico interativo de voos mostrando {revealed} de {total} trechos de transferência',
      cf_odometer_unit: 'km',
      cf_route_legs_unit: 'trechos',
      cf_select_player_error: 'Por favor, selecione um jogador da lista suspensa.',
      cf_travel_drive: 'Viagem Nacional',
      cf_travel_flight: 'Voo',
      cf_win_msg: 'Você identificou {player} após {km} km com {lives} vidas restantes!',
      cf_win_title: 'POUSO PERFEITO!',
      cf_wrong_no_more_legs:
        'Não é {name}! Todos os trechos estão visíveis — restam {lives} vidas.',
      cf_wrong_unlock: 'Erro! Trecho {num} liberado: {from} → {to} ({km} km).',
      ch_beat: 'Supere {stats}',
      ch_clues: '{score}/{maxScore} dicas',
      ch_inv_aria: 'Link de desafio inválido',
      ch_inv_msg: 'Este link de desafio é inválido ou expirou — jogue o desafio de hoje solo!',
      ch_miss_cta: 'Errou — acerte para vencer',
      challenge_back_btn: 'Desafiar de Volta',
      challenge_banner_anon: 'Desafio de Amigo · {stats}',
      challenge_banner_aria: 'Desafio de amigo',
      challenge_banner_named: '{name} desafiou você · {stats}',
      challenge_dismiss_aria: 'Dispensar desafio',
      challenge_friend: 'Amigo',
      challenge_h2h_image_btn: 'Compartilhar Imagem',
      challenge_h2h_loss: 'O DESAFIANTE VENCEU!',
      challenge_h2h_loss_named: '{name} VENCEU!',
      challenge_h2h_tie: 'EMPATE!',
      challenge_h2h_win: 'VOCÊ VENCEU O DESAFIO!',
      challenge_h2h_win_named: 'VOCÊ VENCEU {name}!',
      challenge_name_label: 'Seu nome',
      challenge_name_placeholder: 'Opcional (máx. 16)',
      challenge_you: 'Você',
      clean_sheet_badge: 'BALIZA A ZERO · SEM ERROS',
      clear_search_aria: 'Limpar busca',
      club_connect_hint_aria: 'Dica para {name} (Jogador #{num})',
      club_connect_hint_aria_locked: 'Dica para Jogador #{num}',
      cookie_consent_accept: 'ACEITAR TODOS',
      cookie_consent_decline: 'RECUSAR',
      cookie_consent_msg: 'Usamos cookies para estatísticas de jogo.',
      cookie_consent_title: 'PREFERÊNCIAS DE COOKIES',
      cookie_privacy_link: 'Política de Privacidade',
      cookie_terms_link: 'Termos',
      copied_btn: 'COPIADO ✓',
      copied_toast: 'Resultado copiado para a área de transferência! 📋',
      copy_btn: 'COPIAR',
      copy_failed_toast: 'Não foi possível copiar automaticamente. Copie abaixo.',
      daily_all_done_cta: 'TUDO PRONTO — VOLTAR AO HUB',
      daily_left_count: 'FALTAM {count}',
      daily_left_one: 'FALTA 1',
      daily_progress_completed: '{completed} / {total} CONCLUÍDOS',
      daily_progress_played: '{completed} / {total} JOGADOS HOJE',
      daily_reset_in: 'PRÓXIMO REINÍCIO EM',
      daily_scorecard_completed: '{completed}/{total} Concluídos',
      daily_scorecard_copied: 'Placar diário copiado! 📋',
      daily_scorecard_copy_failed: 'Não foi possível copiar agora. Tente novamente.',
      daily_scorecard_streak: 'Sequência de {count} dias no Arcade',
      daily_scorecard_streak_one: 'Sequência de 1 dia no Arcade',
      daily_scorecard_title: 'Placar Diário Playmaker',
      daily_share_scorecard_btn: 'COMPARTILHAR PLACAR',
      daily_streak_pill: 'SEQUÊNCIA DE {count} DIAS',
      daily_streak_pill_one: 'SEQUÊNCIA DE 1 DIA',
      eng_gave_up: 'Desistiu',
      eng_hint_btn: 'DICA',
      eng_hint_label: 'Dica',
      eng_hint_revealed: 'Dica revelada',
      eng_nat_revealed_toast: 'Nacionalidade revelada: {val}! 💡',
      eng_out_of_lives: 'Sem vidas restantes.',
      eng_pos_revealed_toast: 'Posição revelada: {val}! 💡',
      eng_puzzle_past: 'PUZZLE #{num} — ANTERIOR',
      eng_revealed: 'Revelado',
      eng_select_dropdown: 'Por favor, selecione um jogador da lista.',
      eng_solved_clue_lives: 'Resolvido na Dica {clue} com {lives} vidas restantes.',
      eng_surrendered_title: 'DESISTIU',
      fee_fl: 'Livre / Empréstimo',
      fee_free: 'Transferência Livre',
      fee_loan: 'Empréstimo',
      fee_ret: 'Fim de Empréstimo',
      feedback: 'Feedback',
      feedback_archive_badge: 'Arquivo',
      feedback_cat_bug_report: 'Relatar Bug',
      feedback_cat_data_error: 'Erro de Dados de Jogador / Transferência',
      feedback_cat_general_contact: 'Contato Geral',
      feedback_cat_suggestion: 'Sugestão',
      feedback_cat_wrong_answer: 'Resposta Errada / Faltando',
      feedback_category_label: 'Categoria',
      feedback_close_aria: 'Fechar feedback',
      feedback_contact_link: 'Fale Conosco',
      feedback_email_label: 'E-mail (Opcional)',
      feedback_email_placeholder: 'seu@email.com',
      feedback_guess_label: 'Palpite',
      feedback_message_label: 'Sua Mensagem',
      feedback_message_placeholder: 'Descreva o jogador faltando, clube incorreto ou bug...',
      feedback_modal_subtitle: 'Encontrou um erro ou tem uma sugestão? Conte para nós!',
      feedback_modal_title_general: 'ENVIAR FEEDBACK',
      feedback_modal_title_puzzle: 'REPORTAR PROBLEMA DO DESAFIO',
      feedback_preview_notice:
        'Modo prévia: os relatos só são enviados à planilha oficial em playmaker.best.',
      feedback_report_bug_link: 'Relatar um Bug',
      feedback_report_issue_link: 'Reportar Problema',
      feedback_submit_btn: 'ENVIAR RELATO',
      feedback_submitting_btn: 'ENVIANDO...',
      fg_active_prompt: '{row} × {col} — Escolha um jogador:',
      fg_cell_aria_empty: '{row} × {col}, vazia',
      fg_cell_aria_missed: '{row} × {col}, perdida, exemplo: {name}',
      fg_cell_aria_missed_no_ex: '{row} × {col}, perdida',
      fg_cell_aria_pnp_solved: '{row} × {col}, conquistada por {mark}: {name}',
      fg_cell_aria_selected: '{row} × {col}, selecionada, vazia',
      fg_cell_aria_solved: '{row} × {col}, acertada: {name}, {pct}% de raridade',
      fg_cell_aria_solved_no_pct: '{row} × {col}, acertada: {name}',
      fg_correct_cell: '{name} confirmado! ({pct}%)',
      fg_duplicate_player: '{name} já foi usado em outra casa!',
      fg_elite_pull: 'ESCOLHA RARA! {name} ({pct}%)',
      fg_give_up_msg: 'Revelar as casas restantes e encerrar a Grade Futebol de hoje?',
      fg_loss_msg: 'Você acertou {score}/9 casas. Pontuação de raridade: {rarity}.',
      fg_loss_title: 'FIM DOS PALPITES',
      fg_missed_label: 'Perdida',
      fg_partial_msg: 'Você acertou {score}/9 casas. Pontuação de raridade: {rarity}.',
      fg_partial_title: 'BOA GRADE!',
      fg_pick_from_dropdown: 'Selecione um jogador na lista suspensa.',
      fg_pnp_claimed: '{player} ({mark}) conquistou {row} × {col} com {name}!',
      fg_pnp_missed: '{player} ({mark}) errou {row} × {col}!',
      fg_pnp_pick_cell: '{name} ({mark}) — Toque em uma casa aberta:',
      fg_pnp_three_in_row: '3 em Linha (Tiki-Taka-Toe)!',
      fg_pnp_turn_prompt: '{name} ({mark}) — {row} × {col}:',
      fg_rarity_label: 'Raridade',
      fg_select_cell: 'Toque em qualquer casa aberta na grade 3x3',
      fg_surrender_msg: 'Grade revelada. Você acertou {score}/9 casas (Raridade: {rarity}).',
      fg_surrender_title: 'GRADE REVELADA',
      fg_win_msg: 'Impecável 9/9! Pontuação de raridade: {rarity}.',
      fg_win_title: 'GRADE COMPLETA!',
      fg_wrong_cell: '{name} não cumpre {row} × {col}.',
      game_anyone_but: 'Qualquer Um Menos',
      game_career_flight: 'Voo de Carreira',
      game_club_connect: 'Conexão de Clubes',
      game_footy_grid: 'Grade Futebol',
      game_linem_up: 'Escalação Histórica',
      game_more_or_less: 'Mais ou Menos',
      game_passport_fc: 'Passaporte FC',
      game_played_with: 'Jogou Com',
      game_player_chain: 'Cadeia de Jogadores',
      game_teammates: 'Companheiros',
      game_this_and_that: 'Isso e Aquilo',
      game_top_scorers: 'Artilheiros',
      game_top_transfers: 'Top Transferências',
      game_transfer_destination: 'Destino da Transferência',
      give_up: 'Desistir',
      give_up_confirm:
        'Tem certeza de que deseja desistir desta partida? Sua pontuação atual será registrada.',
      guess: 'CHUTAR',
      guessed: 'Acertos',
      hint: 'Dica',
      hints: 'Dicas',
      ho_data: 'Info de dados',
      ho_match_actions: 'Ações da partida',
      ho_match_short: 'Partida',
      ho_more: 'Mais opções',
      ho_past: 'Anterior',
      ho_puz: 'Desafio',
      home: 'Início',
      img_btn: 'IMAGEM',
      img_err: 'Erro ao gerar PNG.',
      img_ok: 'PNG salvo!',
      img_saved: 'SALVO!',
      img_wait: 'CRIANDO...',
      label_guess_club: 'Adivinhar clube',
      label_guess_player: 'Adivinhar jogador',
      lb_add_league_btn: '+ Liga',
      lb_back_to_standings: '← Voltar à classificação',
      lb_cancel: 'Cancelar',
      lb_close_aria: 'Fechar classificação',
      lb_code_copied: 'Código de convite copiado!',
      lb_col_games: 'JOGOS',
      lb_col_player: 'JOGADOR',
      lb_col_points: 'PONTOS',
      lb_col_rank: 'POS',
      lb_confirm_join_btn: 'Entrar na Liga',
      lb_copy_code_btn: 'Copiar Código',
      lb_copy_invite_link_btn: 'Copiar Link de Convite',
      lb_create_join_btn: '+ Criar / Entrar',
      lb_create_league_btn: 'Criar Liga',
      lb_create_league_desc: 'Crie uma tabela privada para seu grupo nos 14 jogos diários.',
      lb_create_league_error:
        'Não foi possível criar sua liga privada agora. Verifique sua conexão e tente novamente.',
      lb_create_league_title: 'Criar uma Liga Privada',
      lb_creating: 'Criando...',
      lb_deeplink_code_only: 'Código de convite {code}',
      lb_deeplink_heading: 'Entrar em Liga Privada',
      lb_deeplink_heading_named: 'Entrar em "{name}"',
      lb_deeplink_members: '{count} membros · Código {code}',
      lb_deeplink_modal_subtitle: 'Confirme seu apelido para entrar nesta liga privada de amigos.',
      lb_deeplink_modal_title: 'CONVITE DE LIGA',
      lb_edit_nickname: 'Editar Apelido',
      lb_empty_all_time: 'Ainda não há pontuações gerais. Seja o primeiro no ranking!',
      lb_empty_daily: 'Nenhuma pontuação registrada hoje. Seja o primeiro no ranking!',
      lb_empty_private: 'Ainda não há membros nesta liga. Compartilhe seu código para competir!',
      lb_empty_weekly: 'Nenhuma pontuação semanal ainda. Seja o primeiro no ranking!',
      lb_games_label: '{completed}/{total} jogos',
      lb_games_short: '{completed}/{total}',
      lb_games_uncapped: '{completed} jogos',
      lb_h2h_col_net_pts: 'Pts líq.',
      lb_h2h_col_record: 'Histórico (V-E-D)',
      lb_h2h_col_rival: 'Rival',
      lb_h2h_col_shared: 'Em comum',
      lb_h2h_draw: 'Empate',
      lb_h2h_empty:
        'Jogue os mesmos desafios diários que seus amigos da liga nesta semana para ver o confronto direto.',
      lb_h2h_games_count: '{count} jogos',
      lb_h2h_games_one: '1 jogo',
      lb_h2h_loss: 'Derrota',
      lb_h2h_no_me:
        'Salve um apelido e conclua um desafio para acompanhar seus confrontos diretos na liga.',
      lb_h2h_region_aria: 'Confrontos diretos',
      lb_h2h_rematch_btn: 'Revanche vs {name}',
      lb_h2h_summary: 'Seu histórico de 7 dias: {w}V - {d}E - {l}D em {games} jogos em comum',
      lb_h2h_win: 'Vitória',
      lb_h2h_you_vs: 'Você {my} x {rival}',
      lb_invalid_league_code: 'Digite um código de convite válido de 6 caracteres.',
      lb_invalid_league_name: 'Digite um nome de liga (2–24 caracteres).',
      lb_invite_code_heading: 'CÓDIGO DE CONVITE',
      lb_invite_code_label: 'Código de convite',
      lb_invite_code_placeholder: 'ex. K7P9M2',
      lb_invite_copied: 'Link de convite copiado! Envie para seus amigos.',
      lb_invite_friends: 'Convidar Amigos',
      lb_invite_wa_aria: 'Convidar amigos para {name} no WhatsApp',
      lb_join_cta: 'Entrar na Classificação Diária',
      lb_join_inline_hint: 'Defina seu apelido para enviar sua pontuação diária ao ranking global.',
      lb_join_league_btn: 'Entrar na Liga',
      lb_join_league_desc: 'Digite um código de 6 caracteres compartilhado por um amigo.',
      lb_join_league_error:
        'Não foi possível entrar nesta liga agora. Verifique sua conexão e tente novamente.',
      lb_join_league_title: 'Entrar com Código',
      lb_join_prompt: 'Escolha um apelido para publicar sua pontuação global — sem cadastro.',
      lb_joining: 'Entrando...',
      lb_jump_to_me: 'Ir para minha posição',
      lb_league_created_toast: 'Liga criada! Compartilhe o código {code} com seus amigos.',
      lb_league_full: 'Esta liga está cheia (máximo de 50 membros).',
      lb_league_name_label: 'Nome da liga',
      lb_league_name_placeholder: 'ex. Pelada de Domingo',
      lb_league_not_found: 'Liga não encontrada. Verifique o código de convite de 6 caracteres.',
      lb_leave_btn: 'Sair',
      lb_leave_confirm_btn: 'Confirmar Saída',
      lb_leave_confirm_prompt:
        'Sair de "{name}"? Você pode entrar novamente quando quiser com o código {code}.',
      lb_leave_league_error: 'Não foi possível sair desta liga agora. Tente novamente.',
      lb_link_copied: 'Link de convite copiado!',
      lb_loading: 'Carregando classificação...',
      lb_manage_modal_subtitle:
        'Crie um grupo privado ou entre com um código de 6 caracteres — sem cadastro.',
      lb_manage_modal_title: 'LIGAS PRIVADAS DE AMIGOS',
      lb_max_leagues: 'Você pode participar de no máximo 10 ligas privadas.',
      lb_modal_invite_hint: 'Desafie amigos para subir no ranking global.',
      lb_modal_title: 'CLASSIFICAÇÃO GLOBAL DO ARCADE',
      lb_nickname_invalid: 'Digite um apelido (2–16 caracteres).',
      lb_nickname_label: 'Apelido na classificação',
      lb_nickname_placeholder: 'Apelido (2–16 caracteres)',
      lb_not_ranked_all_time: 'Jogue um desafio diário para aparecer no ranking geral.',
      lb_not_ranked_weekly: 'Jogue um desafio diário esta semana para aparecer no ranking semanal.',
      lb_not_ranked_yet: 'Jogue um desafio diário para aparecer na tabela de hoje.',
      lb_offline_error: 'Não foi possível carregar a classificação global agora.',
      lb_png_creating: 'Criando...',
      lb_png_error: 'Não foi possível criar o cartão PNG agora.',
      lb_png_saved: 'Cartão PNG salvo!',
      lb_post_game_saved_offline: 'Salvo offline como {name}',
      lb_post_game_saved_offline_sub:
        'Será sincronizado com a Classificação Diária quando ficar online.',
      lb_post_game_sync_pending: 'Salvo localmente como {name}',
      lb_post_game_sync_pending_sub:
        'Não foi possível sincronizar agora — tentaremos novamente automaticamente.',
      lb_post_game_synced: 'Sincronizado na Classificação Diária como {name}',
      lb_post_game_syncing: 'Sincronizando na Classificação Diária como {name}...',
      lb_post_game_syncing_sub: 'Atualizando a classificação de hoje...',
      lb_post_game_title: 'ENTRE NA CLASSIFICAÇÃO DIÁRIA',
      lb_post_game_view: 'Ver Classificação',
      lb_preview_league_error:
        'Não foi possível carregar este convite de liga agora. Verifique sua conexão e tente novamente.',
      lb_private_badge: 'Liga Privada',
      lb_private_meta: 'Liga Privada · {count} membros',
      lb_private_standings_error: 'Não foi possível carregar a classificação desta liga agora.',
      lb_pts_unit: '{pts} pts',
      lb_rate_limited: 'Muitas solicitações — tente novamente em {sec}s.',
      lb_remove_league_btn: 'Remover Liga',
      lb_retry_btn: 'Tentar novamente',
      lb_save_sync_btn: 'Salvar e Sincronizar',
      lb_saved_toast: 'Pontuação sincronizada na classificação!',
      lb_saving: 'Sincronizando...',
      lb_scope_global: 'Global',
      lb_scope_switcher_aria: 'Seletor de liga',
      lb_search_no_results: 'Nenhum jogador corresponde à sua busca.',
      lb_search_placeholder: 'Buscar jogador...',
      lb_share_copied: 'Posição copiada! Compartilhe com amigos.',
      lb_share_error: 'Não foi possível copiar agora. Tente novamente.',
      lb_share_group_aria: 'Ações de compartilhamento e convite',
      lb_share_invite_aria: 'Compartilhar convite para {name}',
      lb_share_invite_btn: 'Compartilhar Convite',
      lb_share_png: 'Cartão PNG',
      lb_share_png_aria: 'Baixar ou compartilhar imagem 1080x1080 da sua posição',
      lb_share_rank: 'Compartilhar Posição',
      lb_share_wa_aria: 'WhatsApp: Compartilhar sua posição',
      lb_standings_region_aria: 'Tabela de classificação',
      lb_submit_score_error:
        'Não foi possível salvar sua pontuação agora. Verifique sua conexão e tente novamente.',
      lb_subtitle_all_time: 'Pontuação normalizada acumulada histórica em todos os jogos diários',
      lb_subtitle_daily: 'Pontuação normalizada combinada nos 14 jogos diários (máx. 1.400 pts)',
      lb_subtitle_h2h: 'Liga privada · {count} membros · Rivalidades de 7 dias',
      lb_subtitle_weekly: 'Pontuação normalizada acumulada dos últimos 7 dias',
      lb_tab_all_time: 'Geral',
      lb_tab_daily: 'Diária',
      lb_tab_h2h: 'Confronto direto',
      lb_tab_weekly: 'Semanal',
      lb_timeframe_aria: 'Período da classificação',
      lb_title_all_time: 'CLASSIFICAÇÃO GERAL',
      lb_title_daily: 'CLASSIFICAÇÃO DIÁRIA',
      lb_title_weekly: 'CLASSIFICAÇÃO SEMANAL',
      lb_total_players: '{count} jogadores',
      lb_view_full: 'Ver Classificação Completa',
      lb_you_badge: 'VOCÊ',
      lb_you_named: 'Você ({name})',
      lb_your_nickname_label: 'Seu apelido',
      league_back_to_hub: 'VOLTAR AO HUB {league}',
      league_pack_complete: '{league} · PACOTE COMPLETO',
      league_pack_progress_label: 'PROGRESSO DO PACOTE',
      league_pack_progress_played: '{league} · {completed} / {total} JOGADOS',
      league_play_daily_puzzle: 'JOGAR DESAFIO DIÁRIO',
      league_play_next: 'PRÓXIMO: {league} #{num}',
      listbox_matching_clubs: 'Clubes correspondentes',
      listbox_matching_players: 'Jogadores correspondentes',
      lives: 'Vidas',
      load_err: 'Não foi possível carregar. Verifique sua conexão.',
      lobby_badges_count: '{count} Troféus',
      lobby_cat_all: 'Todos',
      lobby_cat_connections: 'Conexões',
      lobby_cat_logic: 'Critérios e Lógica',
      lobby_cat_open_challenge: 'Desafio Aberto',
      lobby_cat_records: 'Stats e Escalações',
      lobby_cat_transfers: 'Transferências',
      lobby_cat_two_player: '2 Jogadores',
      lobby_daily_sweep: 'GABARITO DIÁRIO {completed}/{total}',
      lobby_empty_subtitle: 'Você completou todos os desafios desta seleção.',
      lobby_empty_title: 'Nenhum desafio corresponde a estes filtros.',
      lobby_filter_categories_aria: 'Categorias de desafios',
      lobby_lives_many: '{count} vidas',
      lobby_lives_one: '1 vida',
      lobby_offline_ready: 'Pronto Offline',
      lobby_offline_save: 'Salvar Offline',
      lobby_offline_saving: 'Salvando...',
      lobby_remind_chip: 'Lembrete',
      lobby_remind_chip_aria: 'Lembrete diário',
      lobby_reset_filters: 'Limpar filtros',
      lobby_reset_local_time: '00:00 UTC ({time} hora local)',
      lobby_saved_btn: 'SALVO!',
      lobby_showing_count: 'Mostrando {shown} de {total}',
      lobby_trophy_shelf: 'Troféus',
      lobby_unplayed_only: 'Só não jogados',
      lu_already_solved: '{name} já foi resolvido!',
      lu_already_visible: '{name} já está visível na escalação titular!',
      lu_already_wrong: 'Você já tentou {name}!',
      lu_found_badge: '{found}/3 ENCONTRADOS',
      lu_hint_aria_num: 'Dica para {team} {zone} #{num}',
      lu_hint_aria_slot: 'Dica para {team} {zone} titular {num}',
      lu_hint_title: 'Revelar dica de nacionalidade e posição',
      lu_lineups_revealed: 'Escalações reveladas',
      lu_loss_msg: 'Você encontrou {score} de {max} titulares deste jogo clássico.',
      lu_missing_count: '{count} FALTANDO',
      lu_not_starter_ctx: 'Não foi titular nesta partida.',
      lu_not_starter_msg: '{name} não foi titular nesta partida.',
      lu_not_starter_title: 'NÃO FOI TITULAR',
      lu_partial_msg:
        'Ótimo esforço! Você encontrou {score} de {max} titulares neste jogo clássico.',
      lu_solved_label: 'ACERTADOS',
      lu_spot_on: '⚽ Na mosca! {name} desbloqueado! ({remaining} restantes)',
      lu_starter_hint_step: 'Dica do titular #{num}',
      lu_starters_revealed: 'Titulares faltantes revelados ({score}/{max}).',
      lu_win_msg: 'Sensacional! Você identificou todos os 6 titulares que faltavam em {clash}!',
      m_eb: 'MARCO DESBLOQUEADO',
      m_er: 'Conquistado em {date}',
      m_ex: 'Explorador de Modos',
      m_p: 'Precisão ×{count}',
      m_s: 'Sequência de {count} dias',
      m_sb: 'Compartilhar Medalha',
      m_sw: 'Gabarito Diário',
      m_swn: 'Gabarito Diário ×{count}',
      m_w: '{count} Vitórias',
      manual_copy_prompt: 'Copie seu resultado manualmente:',
      modal_action_zone_label: 'Progresso diário e próximo desafio',
      modal_back_to_hub_cta: 'VOLTAR AO HUB',
      modal_close_aria: 'Fechar janela de resultado',
      modal_league_action_zone_label: 'Progresso da liga e próximo desafio',
      modal_share_daily_scorecard_btn: 'COMPARTILHAR PLACAR DIÁRIO',
      modal_time_label: 'Tempo',
      mol_anchor_badge: 'REFERÊNCIA',
      mol_breakdown_title: 'RESUMO DAS RODADAS',
      mol_challenger_badge: 'DESAFIANTE',
      mol_correct_toast: 'Acertou! {name} tem {val} {stat} ✅',
      mol_kbd_hint: 'Com foco em Mais/Menos: ↑ / M para Mais · ↓ / L para Menos',
      mol_less_btn: 'MENOS',
      mol_loss_msg: 'Sem vidas na Rodada {round}! Placar final: {score}/{total}.',
      mol_more_btn: 'MAIS',
      mol_partial_msg: 'Você completou as {total} rodadas com {score}/{total} acertos!',
      mol_prompt:
        '{challenger} tem MAIS ou MENOS {challengerStat} do que {anchor} tem de {anchorStat} ({anchorVal})?',
      mol_round_of: 'Rodada {round}/{total}',
      mol_score_of: 'Placar: {score}/{total}',
      mol_stat_club_appearances: 'Jogos por Clubes',
      mol_stat_club_assists: 'Assistências por Clubes',
      mol_stat_club_goals: 'Gols por Clubes',
      mol_stat_international_caps: 'Jogos pela Seleção',
      mol_stat_international_goals: 'Gols pela Seleção',
      mol_stat_overall_total_appearances: 'Jogos na Carreira',
      mol_stat_overall_total_goals: 'Gols na Carreira',
      mol_subtitle: 'Compare Estatísticas Verificadas em 10 Rodadas',
      mol_surrender_msg: 'Você encerrou antes do fim. Placar final: {score}/{total}.',
      mol_surrender_title: 'DESISTIU',
      mol_surrender_zero_msg: 'Você desistiu antes de chutar. Placar final: 0/{total}.',
      mol_title: 'MAIS OU MENOS',
      mol_win_msg: 'Você venceu a sequência de {total} rodadas com {lives} vidas restantes!',
      mol_wrong_toast: 'Errou! {name} tem {val} {stat} — perdeu 1 vida',
      more_daily_challenges: 'MAIS DESAFIOS DIÁRIOS',
      mystery_player_label: 'O JOGADOR MISTERIOSO',
      mystery_player_was_label: 'O JOGADOR MISTERIOSO ERA',
      nav_primary_aria: 'Navegação principal',
      next: 'Próx.',
      next_puzzle_in: 'Próximo desafio em',
      no_matches: 'Nenhum jogador encontrado',
      no_matches_club: 'Nenhum clube encontrado',
      oc_banner_active: 'Desafio Aberto · {creator} · {count} jogaram',
      oc_banner_waiting: 'Desafio Aberto · {creator} · Aguardando pontuações',
      oc_btn_aria: 'Desafio Aberto',
      oc_close_aria: 'Fechar Desafio Aberto',
      oc_col_lives: 'Vidas',
      oc_col_player: 'Jogador',
      oc_col_rank: '#',
      oc_col_score: 'Resultado',
      oc_col_time: 'Tempo',
      oc_copy_failed: 'Não foi possível copiar o link automaticamente.',
      oc_copy_link: 'Copiar Link',
      oc_create_cta: 'Criar e Copiar Link',
      oc_create_failed:
        'Não foi possível criar seu Desafio Aberto agora. Verifique sua conexão e tente novamente.',
      oc_create_heading: 'Criar Desafio Aberto',
      oc_create_sub:
        'Compartilhe um link para quantos amigos quiser jogarem este mesmo desafio e compararem o ranking ao vivo.',
      oc_created_by: 'Criado por {name}',
      oc_created_toast: 'Link do Desafio Aberto copiado! Compartilhe com amigos.',
      oc_creating: 'Criando...',
      oc_empty_desc:
        'Conclua o desafio ou compartilhe o link para seus amigos entrarem e enviarem suas pontuações.',
      oc_empty_title: 'Aguardando a primeira pontuação',
      oc_fetch_failed: 'Não foi possível carregar este Desafio Aberto agora. Tente novamente.',
      oc_host_badge: 'CRIADOR',
      oc_join_cta: 'Entrar e Jogar',
      oc_join_heading: 'Entrar no Desafio Aberto',
      oc_join_invited_by: '{name} convidou você para este Desafio Aberto',
      oc_join_next_round_cta: 'Entrar na Próxima Rodada',
      oc_join_one_player: '1 jogador concluiu',
      oc_join_players_count: '{count} jogadores concluíram',
      oc_join_zero_players: 'Seja o primeiro a registrar uma pontuação!',
      oc_leaderboard_region_aria: 'Ranking do Desafio Aberto',
      oc_limit_reached:
        'Este Desafio Aberto está lotado — não foi possível adicionar sua pontuação ao ranking.',
      oc_link_copied: 'Link do desafio copiado!',
      oc_load_error_banner:
        'Não foi possível carregar este Desafio Aberto agora — verifique sua conexão ou jogue solo.',
      oc_modal_create_cta: 'Criar Desafio Aberto',
      oc_name_label: 'Seu nome',
      oc_name_placeholder: 'Digite seu nome (máx. 16)',
      oc_name_required: 'Digite seu nome para continuar.',
      oc_next_round_network_error: 'Não foi possível carregar. Verifique sua conexão.',
      oc_next_round_not_found: 'A próxima rodada não está mais disponível.',
      oc_not_found: 'Este link de Desafio Aberto não foi encontrado ou expirou — jogue solo!',
      oc_pending_badge: 'Sincronização pendente',
      oc_pending_notice: 'Pontuação salva localmente — ainda não foi possível conectar ao ranking.',
      oc_play_now: 'Jogar Desafio',
      oc_rate_limited: 'O servidor está ocupado agora — aguarde um momento e tente novamente.',
      oc_rate_limited_load:
        'O Desafio Aberto está ocupado agora — aguarde um momento e tente novamente, ou jogue solo.',
      oc_rate_limited_load_sec:
        'O Desafio Aberto está ocupado agora — aguarde {sec}s e tente novamente, ou jogue solo.',
      oc_rate_limited_refresh:
        'O ranking ao vivo está ocupado — aguarde um momento antes de atualizar novamente.',
      oc_rate_limited_refresh_sec:
        'O ranking ao vivo está ocupado — aguarde {sec}s antes de atualizar novamente.',
      oc_rate_limited_sec: 'O servidor está ocupado agora — aguarde {sec}s e tente novamente.',
      oc_refresh: 'Atualizar',
      oc_refresh_aria: 'Atualizar ranking',
      oc_refresh_cached_error:
        'Não foi possível atualizar o ranking ao vivo. Exibindo a última classificação salva.',
      oc_refresh_error: 'Não foi possível atualizar o ranking ao vivo agora. Tente novamente.',
      oc_refreshing: 'Atualizando...',
      oc_rematch_all_done_cta: 'Tudo Concluído! Ver Desafios Abertos',
      oc_rematch_coalesced_other_puzzle: 'Rodada 2 em outro desafio — abrindo!',
      oc_rematch_coalesced_same_puzzle: 'Rodada 2 já iniciada — você entrou no placar!',
      oc_rematch_next_cta: 'Revanche no Próximo Desafio: {game}',
      oc_retry_cta: 'Tentar Novamente',
      oc_retrying: 'Sincronizando...',
      oc_returning_notice:
        'Bem-vindo de volta, {name}! Seu resultado já está registrado neste ranking.',
      oc_scope_mismatch_aria: 'Desafio de outro dia',
      oc_scope_mismatch_banner: 'Este Desafio Aberto é para {target}, não para este desafio.',
      oc_scope_mismatch_cta: 'Abrir Desafio',
      oc_series_aria: 'Placar da série do Desafio Aberto',
      oc_series_draws_short: '{d}E',
      oc_series_round_label: 'SÉRIE (RODADA {round})',
      oc_series_share_line: '🏆 Série (Rodada {round}): {tally}',
      oc_series_wdl_short: '{w}V-{d}E-{l}D',
      oc_share_challenge: 'Compartilhar Desafio',
      oc_share_image: 'Compartilhar Imagem',
      oc_share_url_aria: 'Link do desafio',
      oc_stat_best_time: 'Melhor Tempo',
      oc_stat_players: 'Jogadores',
      oc_stat_solved: 'Resolvidos',
      oc_submit_unsynced:
        'Pontuação salva neste dispositivo, mas não foi possível sincronizar com o ranking ao vivo agora.',
      oc_sync_expired: 'Sua pontuação local expirou antes de ser sincronizada com o ranking.',
      oc_sync_not_found:
        'Este Desafio Aberto não está mais disponível — não foi possível sincronizar sua pontuação.',
      oc_sync_retry_exhausted:
        'Não foi possível sincronizar sua pontuação após várias tentativas. Seu resultado continua salvo neste dispositivo.',
      oc_sync_scope_mismatch:
        'Este Desafio Aberto pertence a outro desafio — sua pontuação não foi enviada.',
      oc_sync_still_pending:
        'Ainda não foi possível sincronizar. Vamos manter sua pontuação na fila.',
      oc_sync_success: 'Pontuação sincronizada com o ranking!',
      oc_tiebreak_note: 'Critério: Pontuação → Vidas → Raridade → Tempo',
      oc_tiebreak_note_lower: 'Critério: Vitória → Menos dicas → Vidas → Raridade → Tempo',
      oc_title: 'Desafio Aberto',
      oc_updated_now: 'Atualizado agora',
      oc_view_board: 'Ver Ranking',
      oc_waiting_friends:
        'Você já está no ranking! Compartilhe o link para convidar amigos e atualize para ver as posições ao vivo.',
      oc_you_badge: 'VOCÊ',
      outcome_lineups_completed: 'ESCALAÇÕES COMPLETAS!',
      outcome_loss_default_msg: 'Sem vidas! Mais sorte amanhã.',
      outcome_loss_title: 'FIM DE JOGO',
      outcome_match_completed: 'PARTIDA ENCERRADA',
      outcome_missed: 'Erros',
      outcome_partial_default_msg:
        'Você chegou ao apito final! Placar: {score}/{maxScore}. Excelente persistência.',
      outcome_partial_title: 'NA RAÇA!',
      outcome_perfect_title: 'CRAQUE!',
      outcome_revealed: 'Revelados',
      outcome_solid_effort: 'BOM DESEMPENHO!',
      outcome_solved: 'Acertos',
      outcome_win_title: 'COMPLETOU!',
      passport_difficulty_easy: 'Fácil',
      passport_difficulty_hard: 'Difícil',
      passport_difficulty_medium: 'Médio',
      passport_difficulty_unicorn: 'O Unicórnio',
      passport_eligible_players: '{count} Jogadores Válidos',
      passport_modal_loss_msg: 'Quase! Você completou {score} de {total} etapas de {club}.',
      passport_modal_loss_title: 'SEM VIDAS!',
      passport_modal_partial_msg:
        'Passaporte superado! Você completou {score} de {total} carimbos de {club}.',
      passport_modal_partial_title: 'PASSAPORTE SUPERADO!',
      passport_modal_surrender_msg: 'Você encerrou cedo com {score} de {total} etapas de {club}.',
      passport_modal_surrender_title: 'DESISTIU',
      passport_modal_win_msg: 'Espetacular! Você dominou a escada de nacionalidades de {club}.',
      passport_modal_win_title: 'PASSAPORTE COMPLETO!',
      passport_skipped: 'Pulado',
      passport_solved_player: 'Acertou: {player}',
      passport_unfinished: 'Incompleto',
      passport_view_all_qualifying: 'Ver todos os {count} jogadores válidos',
      pc_active_badge: 'ATIVA',
      pc_badge_instant_win: 'VITÓRIA INSTANTÂNEA ⭐️',
      pc_badge_skipped: 'PULADA',
      pc_badge_solved: 'RESOLVIDA',
      pc_chain_completed_title: 'CADEIA COMPLETA!',
      pc_chain_survived_title: 'CADEIA SUPERADA!',
      pc_clubs_label: 'Clubes:',
      pc_complete_prev_step: 'Complete a Etapa {step} para revelar o próximo critério',
      pc_current_step: 'ETAPA ATUAL {step}',
      pc_give_up_msg:
        'Tem certeza de que deseja desistir? O jogador misterioso e a cadeia completa serão revelados.',
      pc_instant_win_modal_msg:
        'Conhecimento absurdo! Você identificou {player} diretamente e quebrou a cadeia.',
      pc_instant_win_title: 'VITÓRIA INSTANTÂNEA!',
      pc_instant_win_toast_msg: 'Você acertou o Jogador do Dia ({player}) de primeira!',
      pc_instant_win_toast_title: '⭐️ VITÓRIA INSTANTÂNEA! ⭐️',
      pc_load_error:
        'Não foi possível carregar a lista completa de jogadores. Verifique sua conexão e reabra para tentar novamente.',
      pc_loading_valid: 'Carregando jogadores válidos...',
      pc_loss_modal_msg:
        'Que pena! O jogador misterioso de hoje era {player}. Confira a cadeia completa abaixo!',
      pc_loss_modal_msg_league:
        'Que pena! O jogador misterioso era {player}. Confira a cadeia completa abaixo!',
      pc_must_have_played: 'Deve ter jogado por todos os {count} clubes / seleções:',
      pc_partial_modal_msg: 'Você chegou até {player}! Resolveu {score} de {total} elos da cadeia.',
      pc_played_for: 'Jogou por: ',
      pc_show_more: 'Mostrar mais ({remaining} restantes)',
      pc_show_valid: 'Mostrar todos os {count} jogadores válidos',
      pc_skipped: 'Pulado',
      pc_skipped_step_toast: 'Etapa {step} pulada. Próximo critério desbloqueado!',
      pc_step_club: 'Etapa {step}: + {club}',
      pc_step_criteria_label: 'CRITÉRIO DA ETAPA {step} — NOMEIE QUEM JOGOU POR:',
      pc_step_locked: 'Etapa {step} — Bloqueada',
      pc_step_meta: 'PASSO {num} · {club}',
      pc_step_solved_msg: '{player} cumpre todos os critérios ativos!',
      pc_step_solved_title: 'ETAPA RESOLVIDA!',
      pc_var_overruled_msg: 'VAR corrigiu: Etapa {step} resolvida com "{player}"!',
      pc_win_modal_msg: 'Aula! Você conectou cada clube da cadeia para revelar {player}.',
      pc_wrong_guess_msg: '{player} não jogou por {clubs}. Perdeu 1 vida.',
      pc_wrong_guess_title: 'PALPITE ERRADO',
      pc_your_pick: 'Sua escolha: ',
      pf_already_guessed_player: 'Você já escolheu {player}!',
      pf_complete_prev_stamp: 'Complete o Carimbo #{num} para revelar o destino',
      pf_give_up_msg: 'Tem certeza de que deseja desistir? Todas as respostas serão reveladas.',
      pf_in_progress: 'Em Andamento',
      pf_incorrect_guess_msg: '{player} não representou {club} com {nat}. Perdeu 1 vida.',
      pf_incorrect_guess_title: 'PALPITE ERRADO',
      pf_initials_label: 'Iniciais: {initials}',
      pf_keep_trying: 'CONTINUAR TENTANDO',
      pf_locked_label: 'Bloqueado',
      pf_locked_upper: 'BLOQUEADO',
      pf_only_one_unicorn: 'Apenas 1 Unicórnio Válido!',
      pf_player_not_recognized: 'Jogador não reconhecido. Selecione na lista.',
      pf_pos_label: 'Posição: {pos}',
      pf_qualifying_players: '{count} Jogadores Válidos',
      pf_share_step: 'Etapa {num}',
      pf_skip_stamp_confirm: 'PULAR CARIMBO',
      pf_skip_stamp_msg: 'Pular este carimbo de nacionalidade e avançar ao próximo país?',
      pf_skip_stamp_title: 'PULAR ESTE CARIMBO?',
      pf_stamp_collected_msg: '{player} jogou por {club} e {nat}!',
      pf_stamp_collected_title: 'CARIMBO COLETADO!',
      pf_stamp_skipped: 'Carimbo pulado.',
      pf_stamp_title: 'Carimbo #{num}',
      pf_stamp_upper: 'CARIMBO #{num}',
      pf_step_prompt_localized: 'PASSO {step} — NOMEIE UM JOGADOR {demonym} DO {club}:',
      pf_total_qualifying: '{count} válidos no total',
      pf_unicorn_stamp: 'O Carimbo Unicórnio',
      pf_valid_label: 'Válido:',
      pf_var_overruled_msg: 'VAR corrigiu: carimbo de {nat} desbloqueado com "{player}"!',
      pf_your_answer: 'Sua resposta:',
      pfc_input_placeholder: 'Digite um jogador {demonym} que jogou pelo {club}...',
      play_next_game: 'PRÓXIMO: {game}',
      played: 'Jogados',
      played_streak: 'Sequência Jogada',
      player_profile_link_aria: 'Ver perfil de {name} no Transfermarkt',
      png_preview_close: 'Fechar pré-visualização PNG',
      png_preview_loading: 'Gerando cartão PNG…',
      png_preview_title: 'SEU CARTÃO PARA COMPARTILHAR',
      png_save_btn: 'SALVAR PNG',
      png_share_btn: 'COMPARTILHAR IMAGEM',
      popup_blocked_copied_toast:
        'Pop-up bloqueado — resultado copiado para a área de transferência! 📋',
      popup_blocked_manual_toast: 'Pop-up bloqueado — copie seu resultado abaixo.',
      post_game_completed: 'Jogo Concluído',
      prev: 'Ant.',
      puzzle: 'DESAFIO',
      puzzle_badge_current: 'DESAFIO #{num}',
      puzzle_badge_past: 'DESAFIO #{num} — ANTERIOR',
      puzzle_pill: 'Desafio #{num}',
      pw_all_clues_revealed: 'Todas as 5 dicas de companheiros já foram reveladas!',
      pw_already_guessed_err: 'Você já chutou este jogador!',
      pw_brilliant_title: 'BRILHANTE!',
      pw_clue_1: 'DICA 1 · 20º MAIS FREQUENTE 🔥',
      pw_clue_2: 'DICA 2 · 10º MAIS FREQUENTE 🧠',
      pw_clue_3: 'DICA 3 · 5º MAIS FREQUENTE ⚡',
      pw_clue_4: 'DICA 4 · 2º MAIS FREQUENTE 🎯',
      pw_clue_5: 'DICA 5 · #1 MAIS FREQUENTE 🎁',
      pw_clue_fallback: 'DICA {num}',
      pw_clue_revealed_toast: 'Dica {num} revelada!',
      pw_deduced_in_clues: 'Você descobriu {player} em {count} dica(s)!',
      pw_deduced_restore: 'Você descobriu {player}!',
      pw_give_up_msg: 'Tem certeza de que deseja desistir? O jogador misterioso será revelado.',
      pw_keep_guessing: 'CONTINUAR CHUTANDO',
      pw_loss_league: 'O jogador misterioso era {player}. Pronto para o próximo desafio!',
      pw_loss_restore: 'O jogador misterioso era {player}.',
      pw_loss_tomorrow: 'O jogador misterioso era {player}. Mais sorte amanhã!',
      pw_magnificent_title: 'MAGNÍFICO!',
      pw_matches_label: 'Jogos',
      pw_matches_together_toast: '💡 {name} jogou {count} partidas junto!',
      pw_matches_together_toast_one: '💡 {name} jogou {count} partida junto!',
      pw_matches_with: 'Jogos com {name}',
      pw_mystery_player_match: '{player} é o jogador misterioso de hoje!',
      pw_mystery_revealed: 'Jogador misterioso revelado.',
      pw_nat_hint_label: 'Dica de nacionalidade',
      pw_not_mystery_player: '{player} não é o jogador misterioso do dia!',
      pw_pos_hint_label: 'Dica de posição',
      pw_reveal_matches_title: 'Revelar jogos juntos',
      pw_reveals_after: 'Revela após erro ou pulo',
      pw_skip_clue_confirm: 'PULAR DICA',
      pw_skip_clue_msg: 'Deseja revelar a Dica {num} sem enviar um palpite?',
      pw_skip_clue_title: 'PULAR DICA?',
      pw_skipped_to_clue: 'Pulou para a Dica {num}',
      pw_unlocked_clue: 'Desbloqueou Dica {num}.',
      pw_unlocked_clue_clubs: 'Desbloqueou Dica {num}: Jogou com {name} ({clubs}).',
      pw_unlocked_clue_player: 'Desbloqueou Dica {num}: Jogou com {name}.',
      pwa_badge_app: 'App',
      pwa_banner_desc: 'Instale para quizzes diários instantâneos e sequências!',
      pwa_close_label: 'Fechar',
      pwa_dismiss_label: 'Dispensar aviso',
      pwa_fallback_guidance:
        'Toque no menu do navegador (⋮) e selecione "Instalar aplicativo" ou "Adicionar à tela inicial".',
      pwa_icon_alt: 'Ícone do Playmaker',
      pwa_install_btn: 'Instalar',
      pwa_install_label: 'Instalar App',
      pwa_ios_desc: 'Instale este app no seu iPhone ou iPad para jogar em tela cheia:',
      pwa_ios_done: 'Entendi!',
      pwa_ios_step1_post: '{icon} na barra do Safari',
      pwa_ios_step1_pre: 'Toque no botão',
      pwa_ios_step1_share: 'Compartilhar',
      pwa_ios_step2_add: 'Adicionar à Tela de Início',
      pwa_ios_step2_pre: 'Role para baixo e toque em',
      pwa_ios_title: 'Instalar Playmaker',
      rarity_badge_missed_sr: 'Penalidade por vaga perdida {weight}',
      rarity_badge_pick_live_sr: 'Escolhido por {weight}% dos jogadores hoje, menor é mais raro',
      rarity_badge_pick_sr: 'Pontuação de raridade {weight}, menor é mais raro',
      rarity_badge_popular_live_sr: 'Escolha mais popular hoje, {weight}% dos jogadores',
      rarity_badge_popular_sr: 'Pontuação de raridade mais popular {weight}',
      rarity_badge_rarest_live_sr: 'Escolha mais rara, {weight}% dos jogadores',
      rarity_badge_rarest_sr: 'Pontuação de raridade mais rara possível {weight}',
      rarity_breakdown_caption:
        'Comparação de raridade por escolha frente às respostas mais populares e mais raras possíveis',
      rarity_breakdown_region: 'Detalhes de raridade por escolha',
      rarity_breakdown_toggle: 'Ver detalhes das escolhas',
      rarity_col_pick: 'Sua Escolha',
      rarity_col_popular: 'Mais Pop.',
      rarity_col_rarest: 'Mais Raro',
      rarity_est: 'Raridade estimada',
      rarity_missed_label: 'Perdido',
      rarity_rarest_pick: 'Escolha Mais Rara',
      rarity_score: 'Raridade',
      rarity_share_line: '💎 Raridade: {score} ({tier})',
      rarity_status_estimated: 'Estimado · Dados ao vivo após 20 partidas',
      rarity_status_live: 'Escolhas ao vivo · {count} jogadores',
      rarity_status_live_generic: 'Escolhas ao vivo',
      rarity_tier_crowd_fav: 'Favorito',
      rarity_tier_cult_hero: 'Ídolo Cult',
      rarity_tier_deep_cut: 'Joia Oculta',
      rarity_tier_household: 'Clássico',
      rarity_tier_unicorn: 'Unicórnio',
      rarity_tooltip: 'Menor é mais raro (1–99 por acerto, +100 por vaga perdida)',
      rarity_tooltip_live:
        'Menor é mais raro (1%–99% dos jogadores de hoje por acerto, +100 por vaga perdida)',
      rem_cal_or: 'Ou adicione à agenda:',
      rem_cta: 'Definir Lembrete Diário',
      rem_desc: 'Escolha quando receber lembrete antes do reinício às 00:00 UTC',
      rem_desc_local: 'Escolha quando receber lembrete antes do reinício às {resetTime}',
      rem_ics: 'Baixar .ics',
      rem_lbl: 'Horário do Lembrete Diário',
      rem_push_active_short: 'Push · {time}',
      rem_push_err_api: 'O servidor não salvou o horário. Tente novamente.',
      rem_push_err_generic: 'Não foi possível salvar o alerta push. Tente novamente.',
      rem_push_err_missing_sub: 'Inscrição expirada. Tente novamente ou reative o push.',
      rem_push_err_network: 'Falha na conexão. Tente novamente.',
      rem_push_err_offline: 'Offline. Reconecte e tente novamente.',
      rem_push_lbl: 'Notificações Push',
      rem_push_retry: 'Tentar novamente',
      rem_push_saving: 'Salvando {time}...',
      rem_sub: 'LEMBRETES DIÁRIOS',
      results_available_many: '{count} resultados disponíveis',
      results_available_one: '1 resultado disponível',
      resume_next_game: 'CONTINUAR: {game}',
      reveal_matches_aria: 'Revelar jogos de {name} (Dica #{num})',
      reveal_matches_btn: 'Revelar Jogos',
      rollover_cta: 'Jogar o de Hoje',
      rollover_desc: 'Atualize para jogar o desafio diário de hoje.',
      rollover_dismiss: 'Fechar',
      rollover_title: 'O novo desafio de hoje está no ar!',
      row_hint_aria: 'Revelar todas as dicas da linha #{num}',
      row_reveal_aria: 'Revelar jogador da linha #{num}',
      score: 'Placar',
      searching: 'Buscando...',
      settings_btn_aria: 'Configurações de exibição',
      settings_close_aria: 'Fechar configurações',
      settings_dark_theme_desc: 'Usar visual de estádio escuro. Desative para Modo Claro.',
      settings_dark_theme_label: 'Tema Escuro',
      settings_dark_theme_off_announce: 'Modo claro ativado.',
      settings_dark_theme_on_announce: 'Tema escuro ativado.',
      settings_high_contrast_desc:
        'Para melhor percepção de cores. Usa laranja e azul celeste para estados e grades compartilhadas.',
      settings_high_contrast_label: 'Modo Alto Contraste',
      settings_high_contrast_off_announce: 'Modo alto contraste desativado.',
      settings_high_contrast_on_announce: 'Modo alto contraste ativado.',
      settings_subtitle: 'PREFERÊNCIAS DE EXIBIÇÃO',
      settings_title: 'Configurações',
      sfx_desc: 'Sons e vibração.',
      sfx_label: 'Efeitos Sonoros',
      sfx_off: 'Som desativado.',
      sfx_on: 'Som ativado.',
      share: 'Compartilhar',
      share_card_league_permalink: '{league} · #{num} LINK FIXO',
      share_card_permalink: 'SEU CARD · #{num} LINK FIXO',
      share_challenge: 'Consegue bater minha pontuação?',
      share_success_toast: 'Resultado compartilhado!',
      shortcuts_action_close: 'Fechar janela ou lista',
      shortcuts_action_focus_input: 'Focar campo de resposta',
      shortcuts_action_hint: 'Revelar dica',
      shortcuts_action_more_or_less_less: 'Escolher Menos (com foco)',
      shortcuts_action_more_or_less_more: 'Escolher Mais (com foco)',
      shortcuts_action_stats: 'Abrir estatísticas',
      shortcuts_action_submit: 'Enviar seleção do preenchimento automático',
      shortcuts_action_toggle_help: 'Abrir ou fechar guia de atalhos',
      shortcuts_close_aria: 'Fechar atalhos de teclado',
      shortcuts_footer_aria: 'Pressione ? para atalhos',
      shortcuts_footer_note: 'Os atalhos pausam automaticamente ao digitar em um campo.',
      shortcuts_footer_prefix: 'Pressione',
      shortcuts_footer_suffix: 'para atalhos',
      shortcuts_subtitle: 'CONTROLES DE DESKTOP',
      shortcuts_title: 'Atalhos de Teclado',
      skip: 'Pular',
      skip_to_main: 'Pular para o conteúdo principal',
      slot_hint_aria: 'Revelar dica para {label} vaga #{num}',
      slot_hint_title: 'Revelar dica para esta vaga',
      starter_hint_aria: 'Dica para {team} {zone} #{num}',
      starter_hint_aria_no_num: 'Dica para {team} {zone} titular {index}',
      stats_backup_btn: 'Backup / Restaurar',
      stats_btn_aria: 'Ver estatísticas',
      stats_cal_aria: 'Calendário mensal de sequências',
      stats_cal_detail_browse_archive: 'Abrir Arquivo de 90 dias',
      stats_cal_detail_frozen_note: 'Um Escudo de Sequência protegeu sua sequência nesta data.',
      stats_cal_detail_no_games: 'Nenhum desafio diário concluído nesta data.',
      stats_cal_detail_play_archive: 'Jogar Arquivo',
      stats_cal_detail_play_today: 'Jogar Hoje',
      stats_cal_detail_played_heading: 'Jogado neste dia',
      stats_cal_detail_repair_cta: 'Reparar Sequência de Ontem',
      stats_cal_detail_repair_note:
        'Complete 1 desafio do arquivo de ontem para restaurar sua sequência.',
      stats_cal_detail_repaired_note: 'Você reparou sua sequência nesta data.',
      stats_cal_empty: 'Sem atividade de sequência neste mês.',
      stats_cal_frozen: 'Protegido',
      stats_cal_future: 'Futuro',
      stats_cal_missed: 'Perdido',
      stats_cal_next: 'Próximo mês',
      stats_cal_played: 'Jogado',
      stats_cal_prev: 'Mês anterior',
      stats_cal_repaired: 'Reparado',
      stats_cal_today: 'Hoje',
      stats_close_aria: 'Fechar estatísticas',
      stats_clue_distribution: 'Distribuição de Dicas',
      stats_empty_state: 'Complete o desafio de hoje para ver sua distribuição de pontuação.',
      stats_missed: 'Errados',
      stats_score_distribution: 'Distribuição de Pontuação',
      stats_tab_calendar: 'Calendário',
      stats_title: 'Estatísticas',
      step_reveal_aria: 'Revelar esta etapa (custa 1 vida)',
      streak: 'Sequência',
      streak_comeback_freeze_desc:
        'Jogue 1 partida hoje antes de {resetTime} para aplicar sua Proteção de Sequência e mantê-la ativa.',
      streak_comeback_freeze_short_desc: '1 jogo hoje · {resetTime}',
      streak_comeback_freeze_short_title: 'Sequência de {count} dias protegida',
      streak_comeback_freeze_title: 'Sua sequência de {count} dias está protegida!',
      streak_comeback_freeze_title_one: 'Sua sequência de {count} dia está protegida!',
      streak_comeback_frozen_desc:
        'Ontem foi coberto por uma Proteção de Sequência. Complete 1 jogo hoje antes de {resetTime} para estender sua sequência.',
      streak_comeback_play_cta: 'Jogar Hoje para Salvar',
      streak_comeback_play_cta_short: 'Jogar',
      streak_comeback_repair_cta: 'Recuperar Desafio de Ontem',
      streak_comeback_repair_cta_short: 'Reparar',
      streak_comeback_repair_desc:
        'Complete 1 desafio de ontem no arquivo antes de {resetTime} para restaurar sua sequência.',
      streak_comeback_repair_short_desc: '1 puzzle de ontem · {resetTime}',
      streak_comeback_repair_short_title: 'Sequência de {count} dias reparável',
      streak_comeback_repair_title: 'Sua sequência de {count} dias pode ser recuperada!',
      streak_comeback_repair_title_one: 'Sua sequência de {count} dia pode ser recuperada!',
      streak_day1_nudge_desc:
        'Você começou uma sequência de 1 dia ontem. Complete 1 jogo antes de {resetTime} para chegar ao dia 2.',
      streak_day1_nudge_short_desc: '1 jogo hoje · {resetTime}',
      streak_day1_nudge_short_title: 'Chegue a 2 dias hoje!',
      streak_day1_nudge_title: 'Chegue a 2 dias seguidos hoje!',
      streak_freeze_earned: '+1 Proteção ganha',
      streak_freeze_used: 'Proteção aplicada',
      streak_freezes_label: 'Proteções',
      streak_modal_repair_cta: 'Reparar ontem',
      streak_modal_repair_prompt: 'Restaure sua sequência de {count} dias',
      streak_modal_repair_prompt_one: 'Restaure sua sequência de {count} dia',
      streak_pill_freeze_ready: 'PROTEÇÃO PRONTA',
      streak_pill_frozen_grace: 'PROTEGIDA',
      streak_pill_repairable: 'RECUPERÁVEL',
      streak_repaired_msg: 'Ontem recuperado',
      streak_risk_cta: 'Lembrar',
      streak_risk_desc: 'Complete 1 jogo hoje antes de {resetTime}.',
      streak_risk_dismiss_aria: 'Dispensar alerta de sequência',
      streak_risk_freeze_note: '{count} proteção pronta',
      streak_risk_play_cta: 'Jogar {game}',
      streak_risk_play_cta_short: 'Jogar',
      streak_risk_play_fallback: 'Jogar Próximo Jogo',
      streak_risk_short_desc: '1 jogo hoje · {resetTime}',
      streak_risk_short_title: 'Sequência de {count} dias em risco',
      streak_risk_short_title_one: 'Sequência de {count} dia em risco',
      streak_risk_title: 'Sua sequência de {count} dias está em risco!',
      streak_risk_title_one: 'Sua sequência de {count} dia está em risco!',
      streak_tag_freeze_ready: 'Proteção Pronta',
      streak_tag_frozen_grace: 'Protegida',
      streak_tag_repairable: 'Recuperável',
      submit: 'ENVIAR',
      switch_to: 'English',
      switch_to_en_title: 'Mudar para Inglês',
      switch_to_es_title: 'Mudar para Espanhol',
      switch_to_pt_title: 'Mudar para Português',
      tagline_anyone_but: 'Trivia inversa: chute qualquer um menos o craque',
      tagline_career_flight: 'Deduza um craque oculto pelo mapa cronológico de voos',
      tagline_club_connect: '5 jogadores, 1 clube contratou todos',
      tagline_footy_grid: 'Resolva a grade 3x3 em 9 palpites ou duele no 3 em linha',
      tagline_linem_up: 'Adivinhe os titulares ocultos de jogos históricos',
      tagline_more_or_less: 'Compare estatísticas de carreira em 10 rodadas',
      tagline_passport_fc: 'Colecione carimbos de nacionalidade para um clube',
      tagline_played_with: '5 companheiros revelados por jogos juntos',
      tagline_player_chain: 'Conecte clubes consecutivos via companheiros',
      tagline_teammates: 'Nomeie 10 companheiros do craque do dia por fotos',
      tagline_this_and_that: 'Nomeie jogadores que cumprem AMBAS as regras',
      tagline_top_scorers: 'Nomeie os maiores artilheiros',
      tagline_top_transfers: 'Adivinhe as contratações recordes',
      tagline_transfer_destination: 'Adivinhe a trajetória de um jogador',
      tat_all_found: 'Todos os jogadores encontrados!',
      tat_already_completed_msg:
        'Você já concluiu este desafio hoje. Pontuação final: {score} de {total}.',
      tat_already_completed_title: 'DESAFIO JÁ CONCLUÍDO',
      tat_already_guessed: 'Você já deu palpite neste jogador!',
      tat_correct_toast: 'Correto! {name} cumpre ambas as condições!',
      tat_hint_toast: 'Dica #{num}: {nat} · {pos}',
      tat_loss_msg: 'Você descobriu {score} de {total} jogadores válidos.',
      tat_loss_title: 'FIM DE JOGO!',
      tat_partial_msg: 'Grande conhecimento! Você descobriu {score} de {total} jogadores válidos.',
      tat_partial_title: 'ÓTIMO ESFORÇO!',
      tat_players_found: '{score} / {total} jogadores encontrados',
      tat_reveal_cancel: 'CANCELAR',
      tat_reveal_confirm: 'REVELAR',
      tat_reveal_msg: 'Tem certeza de que deseja revelar este jogador? Isso contará como erro.',
      tat_reveal_title: 'REVELAR JOGADOR?',
      tat_surrender_msg:
        'Você desistiu do desafio. Descobriu {score} de {total} jogadores válidos.',
      tat_surrender_title: 'DESAFIO ABANDONADO!',
      tat_var_approved: 'VAR Aprovado! {name} cumpre ambas as condições.',
      tat_win_msg:
        'Interseção impecável! Você identificou todos os jogadores que cumprem ambas as condições.',
      tat_win_title: 'MESTRE ABSOLUTO!',
      tat_wrong_msg: '{name} não cumpre ambas as condições! Perdeu 1 vida.',
      tat_wrong_title: 'INCORRETO!',
      tat_wrong_toast: '{name} não cumpre ambas as condições!',
      td_career_revealed: 'Trajetória revelada.',
      td_career_solved_title: 'TRAJETÓRIA COMPLETA!',
      td_career_survived_title: 'TRAJETÓRIA SUPERADA!',
      td_correct_club_msg: '{club} está correto!',
      td_from_label: 'DE',
      td_give_up_msg: 'Tem certeza de que deseja desistir e revelar toda a trajetória?',
      td_guess_club_before: 'ADIVINHE O CLUBE ANTES DE {club}',
      td_incorrect_club_msg: '{club} não é o clube anterior. Perdeu 1 vida.',
      td_initial_step_label: 'ADIVINHE O DESTINO DA ETAPA 1',
      td_loss_msg: 'Você não conseguiu acertar toda a trajetória.',
      td_partial_msg:
        'Bom desempenho! Você percorreu toda a carreira com {score} de {total} clubes.',
      td_reveal_step_msg:
        'Tem certeza de que deseja revelar o clube anterior desta etapa? Contará como erro.',
      td_reveal_step_title: 'REVELAR ETAPA?',
      td_season_label: 'Temporada: {year}',
      td_step_num: 'Passo {step}',
      td_step_ok_to: 'Passo {step}: {club} → {dest}',
      td_step_revealed: 'Passo {step} revelado',
      td_step_revealed_to: 'Passo {step} revelado (→ {dest})',
      td_step_solved: 'Passo {step} resolvido',
      td_step_wrong_to: 'Passo {step}: transferência para {dest}',
      td_to_label: 'PARA',
      td_var_approved_step: 'VAR aprovado · Etapa {step}',
      td_var_approved_step_to: 'VAR aprovado · Etapa {step} (→ {club})',
      td_win_msg: 'Brilhante! Você acertou toda a trajetória de transferências.',
      teammates_breakdown_title: 'RESUMO DAS RODADAS',
      teammates_correct_toast: 'Acertou! É {name} ⚽',
      teammates_guessed_badge: 'Acertou',
      teammates_hint_btn: 'Dica: Clubes em Comum',
      teammates_hint_nat_btn: 'Dica: Nacionalidade',
      teammates_matches_together: '{count} jogos juntos',
      teammates_matches_together_one: '{count} jogo juntos',
      teammates_name_btn: 'ENVIAR',
      teammates_nat_hint_toast: 'Nacionalidade: {nat} 💡',
      teammates_peak_value: 'Pico: €{val}M',
      teammates_player_portrait_alt: 'Foto do jogador',
      teammates_round_of: 'Rodada {round}/10',
      teammates_round_title: 'Rodada {round}',
      teammates_shared_clubs: 'Clube(s) em Comum',
      teammates_skip_btn: 'PULAR',
      teammates_skipped_badge: 'Pulou',
      teammates_skipped_toast: 'Pulou — era {name}',
      teammates_subtitle: 'Nomeie 10 Companheiros do Craque do Dia',
      teammates_teammate_num_alt: 'Companheiro #{num}',
      teammates_title: 'COMPANHEIROS',
      teammates_who_is: 'Quem é este companheiro?',
      teammates_wrong_guess: 'Não é {name} — tente novamente ou use uma dica!',
      this_and_that_locked_player: 'Jogador Bloqueado',
      tm_hint_clubs: 'R{round}: Clubes em comum',
      tm_hint_nat: 'R{round}: Nacionalidade',
      tm_round_frac: 'Rodada {round}/{total}',
      tm_round_giveup_ctx: 'Rodada {round}/{total} ({score}/{total})',
      tm_round_skipped: 'Rodada {round}/{total} pulada',
      toast_already_guessed: '"{name}" já foi escolhido!',
      toast_consent_saved: 'Preferências de cookies salvas! 🍪',
      toast_hint_revealed: 'Dica revelada! 💡',
      toast_invalid_selection: 'Selecione uma opção da lista suspensa.',
      toast_life_added: '+1 Vida! ❤️',
      top10_already_completed_msg: 'Você já completou este desafio.',
      top10_already_played_msg: 'Você já jogou este desafio. Placar final: {score} / {total}.',
      top10_completed_title: 'COMPLETOU',
      top10_correct_msg: '{name} está na lista!',
      top10_correct_title: 'ACERTOU!',
      top10_game_over_title: 'FIM DE JOGO',
      top10_give_up_cancel: 'CONTINUAR JOGANDO',
      top10_give_up_confirm: 'DESISTIR',
      top10_give_up_hint_btn: 'USAR UMA DICA',
      top10_give_up_msg: 'Tem certeza de que deseja desistir e revelar todas as respostas?',
      top10_give_up_partial_credit:
        'Seu progresso conta como parcial e mantém sua sequência ativa.',
      top10_give_up_streak_safe:
        'Sua sequência de {streak} dias segue protegida com crédito parcial.',
      top10_give_up_streak_warn:
        'Desistir agora conta como derrota e zera sua sequência de {streak} dias.',
      top10_give_up_switch_btn: 'JOGAR {game}',
      top10_give_up_title: 'DESISTIR?',
      top10_give_up_zero_warn: 'Desistir sem acertos conta como derrota.',
      top10_incorrect_msg: '{name} não está na lista. Perdeu 1 vida.',
      top10_incorrect_title: 'ERROU!',
      top10_reveal_player_cancel: 'CANCELAR',
      top10_reveal_player_confirm: 'REVELAR',
      top10_reveal_player_msg: 'Tem certeza de que deseja revelar este jogador?',
      top10_reveal_player_title: 'REVELAR JOGADOR?',
      top10_solid_effort_title: 'BOM DESEMPENHO!',
      top10_tl_gave_up: 'Desistiu',
      top10_tl_not_in_top: 'Fora do top {total} ({score}/{total})',
      top10_tl_rank_progress: 'Posição {rank} ({score}/{total})',
      top10_tl_revealed_row: 'Revelado linha #{num}',
      top10_tl_row: 'Linha #{num}',
      top10_tl_row_hint: 'Dica linha #{num}',
      top10_tl_var_approved: 'VAR aprovado · Posição #{rank}',
      top10_var_dropped_suffix: ' ({dropped} saiu do top {max})',
      top10_var_overruled_msg: 'VAR corrigiu: {player} inserido em #{rank}!',
      top_scorers_loss_msg: 'Você acertou {score} de {total} artilheiros.',
      top_scorers_mob_goals: '({goals} gols)',
      top_scorers_partial_msg:
        'Fim de jogo! Você completou o quadro e acertou {score} de {total} artilheiros.',
      top_scorers_win_msg: 'Incrível! Você completou a tabela de artilheiros perfeitamente.',
      top_scorers_win_title: 'CHUTEIRA DE OURO',
      top_transfers_club_label: 'CONTRATAÇÕES RECORDES DE',
      top_transfers_club_title: 'Contratações Recordes do Clube',
      top_transfers_loss_msg: 'Você acertou {score} de {total} transferências recordes.',
      top_transfers_nat_label: 'TRANSFERÊNCIAS MAIS CARAS DE',
      top_transfers_nat_title: 'Transferências Recordes por Nacionalidade',
      top_transfers_partial_msg:
        'Belo esforço! Você completou o quadro e acertou {score} de {total} transferências recordes.',
      top_transfers_th_transfer: 'Transferência',
      top_transfers_win_msg: 'Incrível! Você completou o ranking de transferências sem erro.',
      top_transfers_win_title: 'CRAQUE DAS TRANSFERÊNCIAS',
      var_already_reviewed: '"{guess}" já foi revisado pelo VAR!',
      var_appeal_upheld: 'APELAÇÃO ACEITA — DECISÃO REVERTIDA',
      var_appealing: 'Apelando:',
      var_challenge_failed: 'APELAÇÃO AO VAR REJEITADA',
      var_challenge_failed_default: 'A apelação ao VAR falhou e a decisão foi mantida.',
      var_check_btn: 'Revisar VAR',
      var_check_for_aria: 'Revisar VAR para {guess}',
      var_check_in_progress: 'REVISÃO DO VAR EM ANDAMENTO',
      var_close_btn: 'FECHAR',
      var_connection_error: 'Sem conexão com o servidor do VAR. Ficha restaurada.',
      var_continue_match: 'CONTINUAR PARTIDA',
      var_criteria_met: 'Critérios confirmados nos registros oficiais.',
      var_daily_limit_heading: 'LIMITE DIÁRIO ATINGIDO',
      var_decision_stands_title: 'DECISÃO MANTIDA ❌',
      var_end_btn: 'Encerrar Partida',
      var_in_review_badge: '1 em revisão',
      var_invalid_response: 'O serviço do VAR retornou resposta inválida. Ficha restaurada.',
      var_left_badge: '{count} restantes',
      var_loading_replay: 'CARREGANDO REPLAY...',
      var_max_reviews_reached: '✓ LIMITE DE 3 REVISÕES VAR ATINGIDO (0 RESTANTES)',
      var_no_checks_left: 'Sem revisões do VAR restantes nesta partida!',
      var_official_review: 'REVISÃO OFICIAL DO VAR',
      var_overruled_title: 'DECISÃO REVERTIDA! ⚽',
      var_paused_replay: 'PAUSADO • REPLAY',
      var_rate_limit_daily_reason: 'Limite diário do VAR atingido. Tente novamente amanhã.',
      var_rate_limit_heading: 'LIMITE ATINGIDO — FICHA RESTAURADA',
      var_rate_limit_title: 'CABINE DO VAR OCUPADA',
      var_rate_limit_window_reason:
        'Muitas apelações ao VAR no momento. Aguarde um instante e tente novamente.',
      var_replay_alt: 'Replay do VAR',
      var_report_data_error_btn: 'Relatar erro de dados',
      var_retry_btn: 'TENTAR VAR NOVAMENTE',
      var_retry_countdown_btn: 'TENTAR EM {sec}s',
      var_review: 'Revisar VAR',
      var_room_live: 'CABINE DO VAR / AO VIVO',
      var_signal_interrupted: 'SINAL INTERROMPIDO',
      var_status_analyzing: 'ANALISANDO REPLAY MULTIÂNGULO...',
      var_status_archive: 'CONSULTANDO ARQUIVO OFICIAL...',
      var_status_connecting: 'CONECTANDO COM A ARBITRAGEM...',
      var_status_pending: 'DECISÃO PENDENTE...',
      var_technical_error: 'ERRO TÉCNICO — FICHA RESTAURADA',
      var_timeout_default: 'Tempo esgotado no servidor do VAR. Sua ficha foi restaurada.',
      var_timeout_error: 'Tempo esgotado no servidor do VAR. Ficha restaurada.',
      var_token_preserved: '1 FICHA DE VAR PRESERVADA PARA NOVA TENTATIVA',
      var_token_refunded: '✓ FICHA DEVOLVIDA (1 VAR DISPONÍVEL • {used}/{max} USADOS)',
      var_unavailable_title: 'VAR INDISPONÍVEL',
      view_results_share: 'Ver Resultado e Compartilhar',
      whatsapp_opened_toast: 'Abrindo WhatsApp…',
      win_pct: '% Vitórias',
      win_streak: 'Sequência de Vitórias',
      wins: 'Vitórias',
      x_btn: 'X',
      x_opened_toast: 'Abrindo X…',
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
    en: {
      code: 'en',
      prefix: '',
      domain: 'playmaker.best',
      intlLocale: 'en-US',
      hreflang: 'en',
      dir: 'ltr',
    },
    es: {
      code: 'es',
      prefix: '/es',
      domain: 'playmaker.best/es',
      intlLocale: 'es-ES',
      hreflang: 'es',
      dir: 'ltr',
    },
    pt: {
      code: 'pt',
      prefix: '/pt',
      domain: 'playmaker.best/pt',
      intlLocale: 'pt-BR',
      hreflang: 'pt-BR',
      dir: 'ltr',
    },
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
    if (_doc?.documentElement) {
      _doc.documentElement.dir = getLocaleMeta(currentLang).dir || 'ltr';
    }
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
      '/leagues/;/es/ligas/;/pt/ligas/\n' +
      '/leagues/world-cup/;/es/ligas/mundial/;/pt/ligas/copa-do-mundo/\n' +
      '/guides/;/es/guias/;/pt/guias/\n' +
      '/play/pass-and-play/;/es/jugar/pasa-y-juega/;/pt/jogar/passa-e-joga/\n' +
      '/play/online-challenge/;/es/jugar/reto-online/;/pt/jogar/desafio-online/\n' +
      '/play/practice/;/es/jugar/practica/;/pt/jogar/pratica/\n' +
      '/clubs/;/es/clubes/\n' +
      '/nations/;/es/selecciones/\n' +
      '/trivia/;/es/trivia/\n' +
      '/answers/;/es/respuestas/',
    addRoute
  );
  _each(
    'leagues/;ligas/;premier-league,la-liga,champions-league,europa-league,serie-a,bundesliga,ligue-1,brasileirao,copa-libertadores;/\n' +
      'clubs/;clubes/;flamengo,palmeiras,benfica,porto,sporting-cp;/\n' +
      ';;about,contact,privacy,terms,report-bug;.html',
    (e, p, l, x) =>
      l.split(',').forEach((k) => addRoute(`/${e}${k}${x}`, `/es/${p}${k}${x}`, `/pt/${p}${k}${x}`))
  );
  _each(
    'football-wordle-games;juegos-wordle-futbol;jogos-wordle-futebol\n' +
      'how-to-play;como-jugar;como-jogar\n' +
      'transfer-trivia-fact-check;verificacion-datos-fichajes;verificacao-dados-transferencias\n' +
      'daily-football-trivia-alternatives;alternativas-trivia-futbol-diaria;alternativas-trivia-futebol-diaria\n' +
      '2-player-football-trivia;trivia-futbol-2-jugadores;trivia-futebol-2-jogadores\n' +
      'football-trivia-mistakes;errores-trivia-futbol',
    (e, s, p) => addRoute(`/guides/${e}/`, `/es/guias/${s}/`, p ? `/pt/guias/${p}/` : 0)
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
    'linem-up;once-inicial;escalacao\n' +
      'top-transfers;top-fichajes;top-transferencias\n' +
      'club-connect;conexion-de-clubes;conexao-de-clubes\n' +
      'top-scorers;maximos-goleadores;artilheiros\n' +
      'player-chain;cadena-de-jugadores;cadeia-de-jogadores\n' +
      'this-and-that;esto-y-aquello;isso-e-aquilo\n' +
      'more-or-less;mas-o-menos;mais-ou-menos\n' +
      'transfer-destination;destino-de-fichaje;destino-da-transferencia\n' +
      'teammates;companeros;companheiros\n' +
      'played-with;jugo-con;jogou-com\n' +
      'passport-fc;pasaporte-fc;passaporte-fc\n' +
      'anyone-but;cualquiera-menos;qualquer-um-menos',
    (e, s, p) => {
      const g = e.replaceAll('-', '_') + '.html';
      addRoute(`/games/${g}`, `/es/games/${g}`, `/pt/games/${g}`);
      addRoute(`/guides/${e}-strategy/`, `/es/guias/estrategia-${s}/`);
      'premier-league,la-liga,champions-league,europa-league,serie-a,bundesliga,ligue-1,world-cup'
        .split(',')
        .forEach((l) => {
          if (l !== 'world-cup' || e !== 'club-connect')
            addRoute(
              `/leagues/${l}/${e}/`,
              `/es/ligas/${l === 'world-cup' ? 'mundial' : l}/${s}/`,
              `/pt/ligas/${l === 'world-cup' ? 'copa-do-mundo' : l}/${p}/`
            );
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
    const newLang =
      targetLang || (currentLang === 'en' ? 'es' : currentLang === 'es' ? 'pt' : 'en');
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
    'Afghanistan;Afganistán;afgano\n' +
      'Albania;;albanés\n' +
      'Algeria;Argelia;argelino\n' +
      'American Samoa;Samoa Americana;samoano americano\n' +
      'American Virgin Islands;Islas Vírgenes de los Estados Unidos;virgenense estadounidense\n' +
      'Andorra;;andorrano\n' +
      'Angola;;angoleño\n' +
      'Anguilla;Anguila;anguilense\n' +
      'Antigua and Barbuda;Antigua y Barbuda;antiguano\n' +
      'Argentina;;argentino\n' +
      'Armenia;;armenio\n' +
      'Aruba;;arubeño\n' +
      'Australia;;australiano\n' +
      'Austria;;austriaco\n' +
      'Azerbaijan;Azerbaiyán;azerbaiyano\n' +
      'Bahamas;;bahameño\n' +
      'Bahrain;Baréin;bareiní\n' +
      'Bangladesh;Bangladés;bangladesí\n' +
      'Barbados;;barbadense\n' +
      'Belarus;Bielorrusia;bielorruso\n' +
      'Belgium;Bélgica;belga\n' +
      'Belize;Belice;beliceño\n' +
      'Benin;Benín;beninés\n' +
      'Bermuda;Bermudas;bermudeño\n' +
      'Bhutan;Bután;butanés\n' +
      'Bolivia;;boliviano\n' +
      'Bonaire;;bonairense\n' +
      'Bosnia-Herzegovina|Bosnia and Herzegovina|Bosnia & Herzegovina;Bosnia y Herzegovina;bosnio\n' +
      'Botswana;Botsuana;botsuano\n' +
      'Brazil;Brasil;brasileño\n' +
      'British Virgin Islands;Islas Vírgenes Británicas;virgenense británico\n' +
      'Brunei Darussalam;Brunéi;bruneano\n' +
      'Bulgaria;;búlgaro\n' +
      'Burkina Faso;;burkinés\n' +
      'Burundi;;burundés\n' +
      'Cambodia;Camboya;camboyano\n' +
      'Cameroon;Camerún;camerunés\n' +
      'Canada;Canadá;canadiense\n' +
      'Cape Verde;Cabo Verde;caboverdiano\n' +
      'Cayman Islands;Islas Caimán;caimanés\n' +
      'Central African Republic;República Centroafricana;centroafricano\n' +
      'Chad;;chadiano\n' +
      'Chile;;chileno\n' +
      'China;;chino\n' +
      'Chinese Taipei;China Taipéi;taiwanés\n' +
      'Colombia;;colombiano\n' +
      'Comoros;Comoras;comorense\n' +
      'Congo;;congoleño\n' +
      'Cook Islands;Islas Cook;cookiano\n' +
      'Costa Rica;;costarricense\n' +
      'Croatia;Croacia;croata\n' +
      'Cuba;;cubano\n' +
      'Curacao;Curazao;curazoleño\n' +
      'Cyprus;Chipre;chipriota\n' +
      'Czech Republic|Czechia;República Checa;checo\n' +
      'DR Congo|Democratic Republic of the Congo;RD Congo;congoleño\n' +
      'Denmark;Dinamarca;danés\n' +
      'Djibouti;Yibuti;yibutiano\n' +
      'Dominica;;dominiqués\n' +
      'Dominican Republic;República Dominicana;dominicano\n' +
      'Ecuador;;ecuatoriano\n' +
      'Egypt;Egipto;egipcio\n' +
      'El Salvador;;salvadoreño\n' +
      'England;Inglaterra;inglés\n' +
      'Equatorial Guinea;Guinea Ecuatorial;ecuatoguineano\n' +
      'Eritrea;;eritreo\n' +
      'Estonia;;estonio\n' +
      'Eswatini;Esuatini;suazi\n' +
      'Ethiopia;Etiopía;etíope\n' +
      'Europe;Europa;\n' +
      'Falkland Islands;Islas Malvinas;malvinense\n' +
      'Faroe Islands;Islas Feroe;feroés\n' +
      'Fiji;Fiyi;fiyiano\n' +
      'Finland;Finlandia;finlandés\n' +
      'France;Francia;francés\n' +
      'French Guiana;Guayana Francesa;guayanés francés\n' +
      'Gabon;Gabón;gabonés\n' +
      'Georgia;;georgiano\n' +
      'Germany;Alemania;alemán\n' +
      'Ghana;;ghanés\n' +
      'Gibraltar;;gibraltareño\n' +
      'Greece;Grecia;griego\n' +
      'Grenada;Granada;granadino\n' +
      'Guadeloupe;Guadalupe;guadalupeño\n' +
      'Guam;;guameño\n' +
      'Guatemala;;guatemalteco\n' +
      'Guinea-Bissau;Guinea-Bisáu;bisauguineano\n' +
      'Guinea;;guineano\n' +
      'Guyana;;guyanés\n' +
      'Haiti;Haití;haitiano\n' +
      'Honduras;;hondureño\n' +
      'Hong Kong;;hongkonés\n' +
      'Hungary;Hungría;húngaro\n' +
      'Iceland;Islandia;islandés\n' +
      'India;;indio\n' +
      'Indonesia;;indonesio\n' +
      'Iran;Irán;iraní\n' +
      'Iraq;Irak;iraquí\n' +
      'Isle of Man;Isla de Man;manés\n' +
      'Israel;;israelí\n' +
      'Italy;Italia;italiano\n' +
      "Ivory Coast|Côte d'Ivoire;Costa de Marfil;marfileño\n" +
      'Jamaica;;jamaicano\n' +
      'Japan;Japón;japonés\n' +
      'Jersey;;jersiano\n' +
      'Jordan;Jordania;jordano\n' +
      'Kazakhstan;Kazajistán;kazajo\n' +
      'Kenya;Kenia;keniano\n' +
      'Kiribati;;kiribatiano\n' +
      'Kosovo;;kosovar\n' +
      'Kuwait;;kuwaití\n' +
      'Kyrgyzstan;Kirguistán;kirguís\n' +
      'Laos;;laosiano\n' +
      'Latvia;Letonia;letón\n' +
      'Lebanon;Líbano;libanés\n' +
      'Lesotho;Lesoto;lesotense\n' +
      'Liberia;;liberiano\n' +
      'Libya;Libia;libio\n' +
      'Liechtenstein;;liechtensteiniano\n' +
      'Lithuania;Lituania;lituano\n' +
      'Luxembourg;Luxemburgo;luxemburgués\n' +
      'Macao;;macaense\n' +
      'Madagascar;;malgache\n' +
      'Malawi;Malaui;malauí\n' +
      'Malaysia;Malasia;malasio\n' +
      'Maldives;Maldivas;maldivo\n' +
      'Mali;Malí;maliense\n' +
      'Malta;;maltés\n' +
      'Marshall Islands;Islas Marshall;marshalés\n' +
      'Martinique;Martinica;martiniqueño\n' +
      'Mauritania;;mauritano\n' +
      'Mauritius;Mauricio;mauriciano\n' +
      'Mexico;México;mexicano\n' +
      'Micronesia;;micronesio\n' +
      'Moldova;Moldavia;moldavo\n' +
      'Monaco;Mónaco;monegasco\n' +
      'Mongolia;;mongol\n' +
      'Montenegro;;montenegrino\n' +
      'Montserrat;;montserratense\n' +
      'Morocco;Marruecos;marroquí\n' +
      'Mozambique;;mozambiqueño\n' +
      'Myanmar;Birmania;birmano\n' +
      'Namibia;;namibio\n' +
      'Nauru;;nauruano\n' +
      'Nepal;;nepalí\n' +
      'Netherlands;Países Bajos;holandés\n' +
      'New Caledonia;Nueva Caledonia;neocaledonio\n' +
      'New Zealand;Nueva Zelanda;neozelandés\n' +
      'Nicaragua;;nicaragüense\n' +
      'Niger;Níger;nigerino\n' +
      'Nigeria;;nigeriano\n' +
      'North Korea;Corea del Norte;norcoreano\n' +
      'North Macedonia;Macedonia del Norte;macedonio\n' +
      'Northern Ireland;Irlanda del Norte;norirlandés\n' +
      'Norway;Noruega;noruego\n' +
      'Oman;Omán;omaní\n' +
      'Pakistan;Pakistán;pakistaní\n' +
      'Palau;Palaos;palauano\n' +
      'Palestine;Palestina;palestino\n' +
      'Panama;Panamá;panameño\n' +
      'Papua New Guinea;Papúa Nueva Guinea;papú\n' +
      'Paraguay;;paraguayo\n' +
      'Peru;Perú;peruano\n' +
      'Philippines;Filipinas;filipino\n' +
      'Poland;Polonia;polaco\n' +
      'Portugal;;portugués\n' +
      'Puerto Rico;;puertorriqueño\n' +
      'Qatar;Catar;catarí\n' +
      'Republic of Ireland|Ireland;Irlanda;irlandés\n' +
      'Romania;Rumanía;rumano\n' +
      'Russia;Rusia;ruso\n' +
      'Rwanda;Ruanda;ruandés\n' +
      'Réunion;Reunión;reunionés\n' +
      'Saint-Martin;San Martín;sanmartinense\n' +
      'Samoa;;samoano\n' +
      'San Marino;;sanmarinense\n' +
      'Sao Tome and Principe;Santo Tomé y Príncipe;santotomense\n' +
      'Saudi Arabia;Arabia Saudí;saudí\n' +
      'Scotland;Escocia;escocés\n' +
      'Senegal;;senegalés\n' +
      'Serbia;;serbio\n' +
      'Seychelles;;seychellense\n' +
      'Sierra Leone;Sierra Leona;sierraleonés\n' +
      'Singapore;Singapur;singapurense\n' +
      'Sint Maarten;;sanmartinense\n' +
      'Slovakia;Eslovaquia;eslovaco\n' +
      'Slovenia;Eslovenia;esloveno\n' +
      'Solomon Islands;Islas Salomón;salomonense\n' +
      'Somalia;;somalí\n' +
      'South Africa;Sudáfrica;sudafricano\n' +
      'South Korea|Korea, South;Corea del Sur;surcoreano\n' +
      'South Sudan;Sudán del Sur;sursudanés\n' +
      'Spain;España;español\n' +
      'Sri Lanka;;esrilanqués\n' +
      'St. Kitts & Nevis;San Cristóbal y Nieves;sancristobaleño\n' +
      'St. Lucia;Santa Lucía;santalucense\n' +
      'St. Vincent & the Grenadines;San Vicente y las Granadinas;sanvicentino\n' +
      'Sudan;Sudán;sudanés\n' +
      'Suriname;Surinam;surinamés\n' +
      'Sweden;Suecia;sueco\n' +
      'Switzerland;Suiza;suizo\n' +
      'Syria;Siria;sirio\n' +
      'Tahiti;Tahití;tahitiano\n' +
      'Tajikistan;Tayikistán;tayiko\n' +
      'Tanzania;;tanzano\n' +
      'Thailand;Tailandia;tailandés\n' +
      'The Gambia;Gambia;gambiano\n' +
      'Timor-Leste;Timor Oriental;timorense\n' +
      'Togo;;togolés\n' +
      'Tonga;;tongano\n' +
      'Trinidad and Tobago;Trinidad y Tobago;trinitense\n' +
      'Tunisia;Túnez;tunecino\n' +
      'Turkey;Turquía;turco\n' +
      'Turkmenistan;Turkmenistán;turcomano\n' +
      'Turks and Caicos Islands;Islas Turcas y Caicos;turcocaiqueño\n' +
      'Tuvalu;;tuvaluano\n' +
      'Türkiye;-;turco\n' +
      'USA|United States;Estados Unidos;estadounidense\n' +
      'Uganda;;ugandés\n' +
      'Ukraine;Ucrania;ucraniano\n' +
      'United Arab Emirates;Emiratos Árabes Unidos;emiratí\n' +
      'United Kingdom;Reino Unido;británico\n' +
      'Uruguay;;uruguayo\n' +
      'Uzbekistan;Uzbekistán;uzbeko\n' +
      'Vanuatu;;vanuatuense\n' +
      'Vatican City;Ciudad del Vaticano;vaticano\n' +
      'Venezuela;;venezolano\n' +
      'Vietnam;;vietnamita\n' +
      'Wales;Gales;galés\n' +
      'Yemen;;yemení\n' +
      'Zambia;;zambiano\n' +
      'Zimbabwe;Zimbabue;zimbabuense',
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
    'Afghanistan;Afeganistão;afegão\n' +
      'Albania;Albânia;albanês\n' +
      'Algeria;Argélia;argelino\n' +
      'American Samoa;Samoa Americana;samoano-americano\n' +
      'American Virgin Islands;Ilhas Virgens Americanas;virginense americano\n' +
      'Andorra;;andorrano\n' +
      'Angola;;angolano\n' +
      'Anguilla;Anguila;anguilano\n' +
      'Antigua and Barbuda;Antígua e Barbuda;antiguano\n' +
      'Argentina;;argentino\n' +
      'Armenia;Armênia;armênio\n' +
      'Aruba;;arubano\n' +
      'Australia;Austrália;australiano\n' +
      'Austria;Áustria;austríaco\n' +
      'Azerbaijan;Azerbaijão;azerbaijano\n' +
      'Bahamas;;baamiano\n' +
      'Bahrain;Bahrein;bareinita\n' +
      'Bangladesh;;bengali\n' +
      'Barbados;;barbadiano\n' +
      'Belarus;Bielorrússia;bielorrusso\n' +
      'Belgium;Bélgica;belga\n' +
      'Belize;;belizenho\n' +
      'Benin;Benim;beninense\n' +
      'Bermuda;Bermudas;bermudense\n' +
      'Bhutan;Butão;butanês\n' +
      'Bolivia;Bolívia;boliviano\n' +
      'Bonaire;;bonairense\n' +
      'Bosnia-Herzegovina|Bosnia and Herzegovina|Bosnia & Herzegovina;Bósnia e Herzegovina;bósnio\n' +
      'Botswana;Botsuana;botsuanense\n' +
      'Brazil;Brasil;brasileiro\n' +
      'British Virgin Islands;Ilhas Virgens Britânicas;virginense britânico\n' +
      'Brunei Darussalam;Brunei;bruneano\n' +
      'Bulgaria;Bulgária;búlgaro\n' +
      'Burkina Faso;;burquinense\n' +
      'Burundi;;burundinês\n' +
      'Cambodia;Camboja;cambojano\n' +
      'Cameroon;Camarões;camaronês\n' +
      'Canada;Canadá;canadense\n' +
      'Cape Verde;Cabo Verde;cabo-verdiano\n' +
      'Cayman Islands;Ilhas Cayman;caimanês\n' +
      'Central African Republic;República Centro-Africana;centro-africano\n' +
      'Chad;Chade;chadiano\n' +
      'Chile;;chileno\n' +
      'China;;chinês\n' +
      'Chinese Taipei;Taipé Chinesa;taiwanês\n' +
      'Colombia;Colômbia;colombiano\n' +
      'Comoros;Comores;comorense\n' +
      'Congo;;congolês\n' +
      'Cook Islands;Ilhas Cook;cookiano\n' +
      'Costa Rica;;costarriquenho\n' +
      'Croatia;Croácia;croata\n' +
      'Cuba;;cubano\n' +
      'Curacao;Curaçao;curaçauense\n' +
      'Cyprus;Chipre;cipriota\n' +
      'Czech Republic|Czechia;República Tcheca;tcheco\n' +
      'DR Congo|Democratic Republic of the Congo;RD Congo;congolês\n' +
      'Denmark;Dinamarca;dinamarquês\n' +
      'Djibouti;Djibuti;djibutiano\n' +
      'Dominica;;dominiquense\n' +
      'Dominican Republic;República Dominicana;dominicano\n' +
      'Ecuador;Equador;equatoriano\n' +
      'Egypt;Egito;egípcio\n' +
      'El Salvador;;salvadorenho\n' +
      'England;Inglaterra;inglês\n' +
      'Equatorial Guinea;Guiné Equatorial;guinéu-equatoriano\n' +
      'Eritrea;Eritreia;eritreu\n' +
      'Estonia;Estônia;estoniano\n' +
      'Eswatini;Essuatíni;suazi\n' +
      'Ethiopia;Etiópia;etíope\n' +
      'Europe;Europa;\n' +
      'Falkland Islands;Ilhas Malvinas;malvinense\n' +
      'Faroe Islands;Ilhas Faroé;feroês\n' +
      'Fiji;;fijiano\n' +
      'Finland;Finlândia;finlandês\n' +
      'France;França;francês\n' +
      'French Guiana;Guiana Francesa;guianense francês\n' +
      'Gabon;Gabão;gabonês\n' +
      'Georgia;Geórgia;georgiano\n' +
      'Germany;Alemanha;alemão\n' +
      'Ghana;Gana;ganês\n' +
      'Gibraltar;;gibraltino\n' +
      'Greece;Grécia;grego\n' +
      'Grenada;Granada;granadino\n' +
      'Guadeloupe;Guadalupe;guadalupense\n' +
      'Guam;;guamês\n' +
      'Guatemala;;guatemalteco\n' +
      'Guinea-Bissau;Guiné-Bissau;guineense\n' +
      'Guinea;Guiné;guineense\n' +
      'Guyana;Guiana;guianense\n' +
      'Haiti;;haitiano\n' +
      'Honduras;;hondurenho\n' +
      'Hong Kong;;honconguês\n' +
      'Hungary;Hungria;húngaro\n' +
      'Iceland;Islândia;islandês\n' +
      'India;Índia;indiano\n' +
      'Indonesia;Indonésia;indonésio\n' +
      'Iran;Irã;iraniano\n' +
      'Iraq;Iraque;iraquiano\n' +
      'Isle of Man;Ilha de Man;manês\n' +
      'Israel;;israelense\n' +
      'Italy;Itália;italiano\n' +
      "Ivory Coast|Côte d'Ivoire;Costa do Marfim;marfinense\n" +
      'Jamaica;;jamaicano\n' +
      'Japan;Japão;japonês\n' +
      'Jersey;;jersiano\n' +
      'Jordan;Jordânia;jordaniano\n' +
      'Kazakhstan;Cazaquistão;cazaque\n' +
      'Kenya;Quênia;queniano\n' +
      'Kiribati;;kiribatiano\n' +
      'Kosovo;;kosovar\n' +
      'Kuwait;;kuwaitiano\n' +
      'Kyrgyzstan;Quirguistão;quirguiz\n' +
      'Laos;;laosiano\n' +
      'Latvia;Letônia;letão\n' +
      'Lebanon;Líbano;libanês\n' +
      'Lesotho;Lesoto;lesotiano\n' +
      'Liberia;Libéria;liberiano\n' +
      'Libya;Líbia;líbio\n' +
      'Liechtenstein;;liechtensteinense\n' +
      'Lithuania;Lituânia;lituano\n' +
      'Luxembourg;Luxemburgo;luxemburguês\n' +
      'Macao;Macau;macaense\n' +
      'Madagascar;;malgaxe\n' +
      'Malawi;;malawiano\n' +
      'Malaysia;Malásia;malaio\n' +
      'Maldives;Maldivas;maldivo\n' +
      'Mali;;malinês\n' +
      'Malta;;maltês\n' +
      'Marshall Islands;Ilhas Marshall;marshalino\n' +
      'Martinique;Martinica;martinicano\n' +
      'Mauritania;Mauritânia;mauritano\n' +
      'Mauritius;Maurício;mauriciano\n' +
      'Mexico;México;mexicano\n' +
      'Micronesia;Micronésia;micronésio\n' +
      'Moldova;Moldávia;moldavo\n' +
      'Monaco;Mônaco;monegasco\n' +
      'Mongolia;Mongólia;mongol\n' +
      'Montenegro;;montenegrino\n' +
      'Montserrat;;montserratense\n' +
      'Morocco;Marrocos;marroquino\n' +
      'Mozambique;Moçambique;moçambicano\n' +
      'Myanmar;Mianmar;birmanês\n' +
      'Namibia;Namíbia;namibiano\n' +
      'Nauru;;nauruano\n' +
      'Nepal;;nepalês\n' +
      'Netherlands;Países Baixos;holandês\n' +
      'New Caledonia;Nova Caledônia;neocaledônio\n' +
      'New Zealand;Nova Zelândia;neozelandês\n' +
      'Nicaragua;Nicarágua;nicaraguense\n' +
      'Niger;Níger;nigerino\n' +
      'Nigeria;Nigéria;nigeriano\n' +
      'North Korea;Coreia do Norte;norte-coreano\n' +
      'North Macedonia;Macedônia do Norte;macedônio\n' +
      'Northern Ireland;Irlanda do Norte;norte-irlandês\n' +
      'Norway;Noruega;norueguês\n' +
      'Oman;Omã;omanense\n' +
      'Pakistan;Paquistão;paquistanês\n' +
      'Palau;;palauense\n' +
      'Palestine;Palestina;palestino\n' +
      'Panama;Panamá;panamenho\n' +
      'Papua New Guinea;Papua-Nova Guiné;papua\n' +
      'Paraguay;Paraguai;paraguaio\n' +
      'Peru;;peruano\n' +
      'Philippines;Filipinas;filipino\n' +
      'Poland;Polônia;polonês\n' +
      'Portugal;;português\n' +
      'Puerto Rico;Porto Rico;porto-riquenho\n' +
      'Qatar;Catar;catariano\n' +
      'Republic of Ireland|Ireland;Irlanda;irlandês\n' +
      'Romania;Romênia;romeno\n' +
      'Russia;Rússia;russo\n' +
      'Rwanda;Ruanda;ruandês\n' +
      'Réunion;Reunião;reunionense\n' +
      'Saint-Martin;São Martinho;são-martinhense\n' +
      'Samoa;;samoano\n' +
      'San Marino;;são-marinhense\n' +
      'Sao Tome and Principe;São Tomé e Príncipe;são-tomense\n' +
      'Saudi Arabia;Arábia Saudita;saudita\n' +
      'Scotland;Escócia;escocês\n' +
      'Senegal;;senegalês\n' +
      'Serbia;Sérvia;sérvio\n' +
      'Seychelles;;seichelense\n' +
      'Sierra Leone;Serra Leoa;serra-leonês\n' +
      'Singapore;Singapura;singapuriano\n' +
      'Sint Maarten;;são-martinhense\n' +
      'Slovakia;Eslováquia;eslovaco\n' +
      'Slovenia;Eslovênia;esloveno\n' +
      'Solomon Islands;Ilhas Salomão;salomônico\n' +
      'Somalia;Somália;somali\n' +
      'South Africa;África do Sul;sul-africano\n' +
      'South Korea|Korea, South;Coreia do Sul;sul-coreano\n' +
      'South Sudan;Sudão do Sul;sul-sudanês\n' +
      'Spain;Espanha;espanhol\n' +
      'Sri Lanka;;cingalês\n' +
      'St. Kitts & Nevis;São Cristóvão e Névis;são-cristovense\n' +
      'St. Lucia;Santa Lúcia;santa-lucense\n' +
      'St. Vincent & the Grenadines;São Vicente e Granadinas;são-vicentino\n' +
      'Sudan;Sudão;sudanês\n' +
      'Suriname;;surinamês\n' +
      'Sweden;Suécia;sueco\n' +
      'Switzerland;Suíça;suíço\n' +
      'Syria;Síria;sírio\n' +
      'Tahiti;Taiti;taitiano\n' +
      'Tajikistan;Tajiquistão;tajique\n' +
      'Tanzania;Tanzânia;tanzaniano\n' +
      'Thailand;Tailândia;tailandês\n' +
      'The Gambia;Gâmbia;gambiano\n' +
      'Timor-Leste;;timorense\n' +
      'Togo;;togolês\n' +
      'Tonga;;tonganês\n' +
      'Trinidad and Tobago;Trinidad e Tobago;trinitário\n' +
      'Tunisia;Tunísia;tunisiano\n' +
      'Turkey;Turquia;turco\n' +
      'Turkmenistan;Turcomenistão;turcomeno\n' +
      'Turks and Caicos Islands;Ilhas Turcas e Caicos;turco-caicense\n' +
      'Tuvalu;;tuvaluano\n' +
      'Türkiye;-;turco\n' +
      'USA|United States;Estados Unidos;norte-americano\n' +
      'Uganda;;ugandense\n' +
      'Ukraine;Ucrânia;ucraniano\n' +
      'United Arab Emirates;Emirados Árabes Unidos;emiradense\n' +
      'United Kingdom;Reino Unido;britânico\n' +
      'Uruguay;Uruguai;uruguaio\n' +
      'Uzbekistan;Uzbequistão;uzbeque\n' +
      'Vanuatu;;vanuatuense\n' +
      'Vatican City;Vaticano;vaticano\n' +
      'Venezuela;;venezuelano\n' +
      'Vietnam;Vietnã;vietnamita\n' +
      'Wales;País de Gales;galês\n' +
      'Yemen;Iêmen;iemenita\n' +
      'Zambia;Zâmbia;zambiano\n' +
      'Zimbabwe;Zimbábue;zimbabuano',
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
        u = c.toUpperCase(),
        meta = LOCALE_META[c] || LOCALE_META.en;
      return `<a href="${getCounterpartUrl(c)}" onclick="FootyI18n.setLang('${c}')" class="px-2 py-0.5 rounded transition-all ${a ? 'bg-accent/20 text-accent font-bold shadow-sm' : 'text-on-surface-variant hover:text-white'}" title="${t('switch_to_' + c + '_title')}" hreflang="${meta.hreflang || c}" dir="${meta.dir || 'ltr'}">${a ? u : `<span lang="${c}">${u}</span>`}</a>`;
    };
    const sep = '<span class="text-white/20 text-[10px]">|</span>';
    return `<div class="flex items-center bg-white/5 border border-white/10 rounded-lg p-0.5 font-mono text-xs select-none">${mk('en')}${sep}${mk('es')}${hasPortugueseCounterpart() ? sep + mk('pt') : ''}</div>`;
  }

  function applyTranslations(root) {
    const scope = root || _doc;
    if (_doc?.documentElement && !_doc.documentElement.dir) {
      _doc.documentElement.dir = getLocaleMeta(getLang()).dir || 'ltr';
    }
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
