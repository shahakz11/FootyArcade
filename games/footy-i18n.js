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
            locale_name: 'English',
            locale_short: 'EN',
            switch_to: 'Español',

            // Brand & Navigation
            brand_tagline: "The Football Fan's Daily Arcade",
            daily_arcade: 'DAILY ARCADE',
            all_games: 'All Games',
            home: 'Home',
            prev: 'Prev',
            next: 'Next',
            puzzle: 'PUZZLE',
            back_in_time: 'Play Past Puzzles',
            arcade_standings: 'ARCADE STANDINGS',
            played: 'Played',
            wins: 'Wins',
            win_pct: 'Win %',
            streak: 'Streak',
            best_streak: 'Best Streak',
            stats_title: 'Statistics',
            stats_btn_aria: 'View statistics',
            stats_close_aria: 'Close statistics',
            stats_score_distribution: 'Score Distribution',
            stats_clue_distribution: 'Clue Distribution',
            stats_empty_state: "Complete today's puzzle to see your score distribution.",
            stats_missed: 'Missed',
            feedback: 'Feedback',
            sound_on: 'Sound On',
            sound_off: 'Sound Off',
            share: 'Share',
            share_whatsapp: 'Share via WhatsApp',
            copy_result: 'Copy Result',
            copied_toast: 'Result copied to clipboard! 📋',
            link_copied: 'Link copied to clipboard! 📋',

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
            tagline_teammates: 'Name 10 teammates of today\'s star from photos',
            badge_new: 'NEW ✨',
            badge_solved: 'SOLVED ✅',
            badge_partial: 'PARTIAL ⚡',
            badge_failed: 'MISSED ❌',
            badge_played: 'MISSED ❌',
            badge_in_progress: 'IN PROGRESS ⏳',
            back_to_playmaker: '← Back to Playmaker',

            // Common Gameplay
            lives: 'Lives',
            guessed: 'Guessed',
            guess: 'GUESS',
            submit: 'SUBMIT',
            give_up: 'Give Up',
            give_up_confirm: 'Are you sure you want to give up this match? Your current score will be recorded.',
            confirm_yes: 'Yes, End Match',
            confirm_no: 'Keep Playing',
            skip: 'Skip',
            hint: 'Hint',
            hints: 'Hints',
            free_hint: 'Free Hint',
            var_review: 'VAR Check',
            appeal_var: 'Appeal to VAR',
            var_checking: 'VAR Review in Progress...',
            var_success: 'VAR OVERRULED: Answer is Correct! +1 Life Restored 📺⚽',
            var_failed: 'VAR CONFIRMED: Ruling on Pitch Stands ❌',
            placeholder_player: 'Type and select player name...',
            placeholder_club: 'Type and select club name...',
            placeholder_general: 'Search name...',
            label_guess_player: 'Guess player',
            label_guess_club: 'Guess club',
            listbox_matching_players: 'Matching players',
            listbox_matching_clubs: 'Matching clubs',
            listbox_matching_options: 'Matching options',
            results_available_one: '1 result available',
            results_available_many: '{count} results available',
            no_matches: 'No matching players found',
            no_matches_club: 'No matching clubs found',
            catalog_error_players: 'Could not load player list. Check your connection.',
            catalog_error_clubs: 'Could not load club list. Check your connection.',
            catalog_retry: 'Retry',
            catalog_partial_offline: 'Offline — showing cached results.',
            catalog_submit_error_players: 'Could not verify player — connection issue. Check your connection and try again.',
            catalog_submit_error_clubs: 'Could not verify club — connection issue. Check your connection and try again.',

            // Toasts & Messages
            toast_already_guessed: '"{name}" was already guessed!',
            toast_already_tried: '"{name}" was already attempted!',
            toast_invalid_selection: 'Please select an option from the dropdown list.',
            toast_wrong_guess: 'Wrong guess! -1 Life',
            toast_correct_guess: 'Correct! {name}',
            toast_life_lost: '-1 Life',
            toast_life_added: '+1 Life! ❤️',
            toast_hint_revealed: 'Hint revealed! 💡',
            toast_out_of_lives: 'Out of lives! Final score recorded.',

            // Modal & Outcomes
            outcome_win_title: 'COMPLETED!',
            outcome_perfect_title: 'MASTERMIND!',
            outcome_partial_title: 'GRITTY FINISH!',
            outcome_loss_title: 'GAME OVER',
            outcome_lineups_completed: 'LINEUPS COMPLETED!',
            outcome_match_completed: 'MATCH COMPLETED',
            outcome_solid_effort: 'SOLID EFFORT!',
            outcome_partial_default_msg: 'You reached the final whistle! Score: {score}/{maxScore}. Not a clean sheet, but a resilient shift.',
            outcome_loss_default_msg: 'Out of lives! Better luck tomorrow.',
            outcome_solved: 'Solved',
            outcome_missed: 'Missed',
            outcome_revealed: 'Revealed',
            next_puzzle_in: 'Next puzzle in',
            score: 'Score',
            post_game_completed: 'Game Completed',
            view_results_share: 'View Results & Share',
            daily_progress_title: "TODAY'S PROGRESS",
            daily_progress_played: '{completed} / {total} PLAYED TODAY',
            daily_progress_completed: '{completed} / {total} COMPLETED',
            daily_reset_in: 'NEXT RESET IN',
            play_next_label: 'PLAY NEXT',
            play_next_game: 'PLAY NEXT: {game}',
            daily_left_count: '{count} LEFT',
            daily_left_one: '1 LEFT',
            daily_all_done_cta: 'ALL DONE — BACK TO HUB',
            daily_all_done_badge: 'ALL {total} COMPLETED',

            // Share Card Titles & Descriptions
            share_header: 'Playmaker',
            share_challenge: 'Can you beat my score?',
            share_all_found: '🏆 ALL {maxScore} FOUND! · ❤️ {lives} left',
            share_board_cleared: '🎖️ BOARD CLEARED! · {score}/{maxScore} found · ❤️ {lives} left',
            share_transfers_found: '🎯 {score}/{maxScore} found · ❤️ {lives} left',
            share_career_completed: '🌟 CAREER PATH COMPLETED! · ❤️ {lives} left',
            share_career_survived: '🎖️ CAREER SURVIVED! · {score}/{maxScore} clubs guessed backwards · ❤️ {lives} left',
            share_career_score: '🎯 {score}/{maxScore} clubs guessed backwards · ❤️ {lives} left',
            share_connected_in: '✨ CONNECTED IN {score} REVEAL{plural}! · ❤️ {lives} left',
            share_connected_missed: '❌ Connection Missed · 💔 Out of lives',
            share_chain_instant: '⭐️ INSTANT WIN! · 🎯 1-step direct connection!',
            share_chain_solved: '🔗 CHAIN SOLVED! · 🏆 Reached {target}! ({score}/{maxScore} steps) · ❤️ {lives} left',
            share_chain_partial: '🎖️ REACHED {target}! · {score}/{maxScore} steps · ❤️ {lives} left',
            share_chain_broke: '💔 CHAIN BROKE · {score}/{maxScore} steps before falling',
            share_passport_completed: '🛂 PASSPORT STAMPED! · 🏆 4/4 Nationalities Solved! · ❤️ {lives} left',
            share_passport_partial: '🎖️ IMMIGRATION PASSED! · {score}/4 Stamps Unlocked · ❤️ {lives} left',
            share_passport_loss: '⛔ VISA DENIED · {score}/4 Stamps Unlocked',
            share_played_with_solved: '✨ SOLVED IN {score}/5 CLUES! · ❤️ {lives} left',
            share_played_with_lost: '❌ Mystery Player Missed · 💔 Out of lives',
            share_teammates_score: '📸 TEAMMATES · {score}/10 named for {player}',

            // Teammates Game
            teammates_title: 'TEAMMATES',
            teammates_subtitle: 'Name 10 Teammates of Today\'s Star',
            teammates_desc: 'Identify 10 teammates of today\'s featured player from their portrait, ordered from highest to lowest peak market value.',
            teammates_who_is: 'Who is this teammate?',
            teammates_round_of: 'Round {round}/10',
            teammates_peak_value: 'Peak: €{val}M',
            teammates_hint_btn: 'Hint: Shared Clubs',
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
            passport_modal_win_msg: 'Outstanding! You mastered the nationality ladder for {club}.',
            passport_modal_partial_msg: 'Ladder survived! You completed {score} of {total} passport steps for {club}.',
            passport_modal_loss_msg: 'Tough break! You completed {score} of {total} steps for {club}.',

            // Cookie Consent & Privacy
            cookie_consent_title: 'COOKIE PREFERENCES',
            cookie_consent_msg: 'We use cookies for gameplay analytics.',
            cookie_consent_accept: 'ACCEPT ALL',
            cookie_consent_decline: 'DECLINE',
            cookie_privacy_link: 'Privacy Policy',
            cookie_terms_link: 'Terms',
            cookie_settings: 'Cookie Preferences',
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
            feedback_header_report_aria: 'Report puzzle issue',
            feedback_report_issue_link: 'Report Issue',
            feedback_full_form_label: 'Full form:',
            feedback_contact_label: 'Contact:',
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
            var_token_preserved: '1 VAR TOKEN PRESERVED FOR RETRY',
            var_invalid_response: 'VAR service returned an invalid response. Token restored for retry.',
            var_timeout_error: 'VAR review server timed out. Token restored for retry.',
            var_timeout_default: 'VAR review server timed out. Your token has been restored.',
            var_connection_error: 'Unable to reach VAR review server. Please check connection. Token restored.',
            var_decision_stands_title: 'DECISION STANDS ❌',
            var_challenge_failed: 'VAR CHALLENGE FAILED',
            var_challenge_failed_default: 'The VAR challenge failed and the decision stands.',

            // PWA Install Banner & iOS Sheet
            pwa_ios_title: 'Install Playmaker',
            pwa_ios_desc: 'Install this app on your iPhone or iPad for the best fullscreen arcade experience:',
            pwa_ios_step1_pre: 'Tap the',
            pwa_ios_step1_share: 'Share',
            pwa_ios_step1_post: "button {icon} in Safari's toolbar",
            pwa_ios_step2_pre: 'Scroll down and tap',
            pwa_ios_step2_add: 'Add to Home Screen',
            pwa_ios_done: 'Got It!',
            pwa_badge_app: 'App',
            pwa_banner_desc: 'Install for instant daily quizzes & streak tracking!',
            pwa_install_btn: 'Install',
            pwa_fallback_guidance: 'Tap your browser settings menu (⋮) and select "Install App" or "Add to Home Screen".',
        },
        es: {
            locale_name: 'Español',
            locale_short: 'ES',
            switch_to: 'English',

            // Brand & Navigation
            brand_tagline: 'El Arcade Diario Para Fanáticos del Fútbol',
            daily_arcade: 'ARCADE DIARIO',
            all_games: 'Todos los Juegos',
            home: 'Inicio',
            prev: 'Anterior',
            next: 'Siguiente',
            puzzle: 'PUZZLE',
            back_in_time: 'Puzzles Anteriores',
            arcade_standings: 'TABLA DE POSICIONES',
            played: 'Jugadas',
            wins: 'Victorias',
            win_pct: '% Victoria',
            streak: 'Racha',
            best_streak: 'Mejor Racha',
            stats_title: 'Estadísticas',
            stats_btn_aria: 'Ver estadísticas',
            stats_close_aria: 'Cerrar estadísticas',
            stats_score_distribution: 'Distribución de Puntuación',
            stats_clue_distribution: 'Distribución de Pistas',
            stats_empty_state: 'Completa el puzzle de hoy para ver tu distribución de puntuaciones.',
            stats_missed: 'Fallado',
            feedback: 'Comentarios',
            sound_on: 'Sonido Activado',
            sound_off: 'Sonido Desactivado',
            share: 'Compartir',
            share_whatsapp: 'Compartir por WhatsApp',
            copy_result: 'Copiar Resultado',
            copied_toast: '¡Resultado copiado al portapapeles! 📋',
            link_copied: '¡Enlace copiado al portapapeles! 📋',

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
            game_linem_up: "Lin'em Up",
            game_teammates: 'Compañeros',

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
            badge_new: 'NUEVO ✨',
            badge_solved: 'RESUELTO ✅',
            badge_partial: 'PARCIAL ⚡',
            badge_failed: 'NO SUPERADO ❌',
            badge_played: 'NO SUPERADO ❌',
            badge_in_progress: 'EN CURSO ⏳',
            back_to_playmaker: '← Volver a Playmaker',

            // Common Gameplay
            lives: 'Vidas',
            guessed: 'Adivinados',
            guess: 'ADIVINAR',
            submit: 'ENVIAR',
            give_up: 'Rendirse',
            give_up_confirm: '¿Estás seguro de que quieres rendirte? Se guardará tu puntuación actual.',
            confirm_yes: 'Sí, Terminar Partido',
            confirm_no: 'Seguir Jugando',
            skip: 'Saltar',
            hint: 'Pista',
            hints: 'Pistas',
            free_hint: 'Pista Gratis',
            var_review: 'Revisión VAR',
            appeal_var: 'Apelar al VAR',
            var_checking: 'Revisión del VAR en Progreso...',
            var_success: 'VAR CORRIGE: ¡Gol Válido! +1 Vida Restaurada 📺⚽',
            var_failed: 'VAR CONFIRMA: Se Mantiene la Decisión de Campo ❌',
            placeholder_player: 'Escribe y selecciona el nombre del jugador...',
            placeholder_club: 'Escribe y selecciona el nombre del club...',
            placeholder_general: 'Buscar nombre...',
            label_guess_player: 'Adivinar jugador',
            label_guess_club: 'Adivinar club',
            listbox_matching_players: 'Jugadores coincidentes',
            listbox_matching_clubs: 'Clubes coincidentes',
            listbox_matching_options: 'Opciones coincidentes',
            results_available_one: '1 resultado disponible',
            results_available_many: '{count} resultados disponibles',
            no_matches: 'No se encontraron jugadores coincidentes',
            no_matches_club: 'No se encontraron clubes coincidentes',
            catalog_error_players: 'No se pudo cargar la lista de jugadores. Comprueba tu conexión.',
            catalog_error_clubs: 'No se pudo cargar la lista de clubes. Comprueba tu conexión.',
            catalog_retry: 'Reintentar',
            catalog_partial_offline: 'Sin conexión — mostrando resultados en caché.',
            catalog_submit_error_players: 'No se pudo verificar el jugador — problema de conexión. Comprueba tu conexión e inténtalo de nuevo.',
            catalog_submit_error_clubs: 'No se pudo verificar el club — problema de conexión. Comprueba tu conexión e inténtalo de nuevo.',

            // Toasts & Messages
            toast_already_guessed: '¡"{name}" ya fue adivinado!',
            toast_already_tried: '¡"{name}" ya fue intentado!',
            toast_invalid_selection: 'Por favor selecciona una opción de la lista desplegable.',
            toast_wrong_guess: '¡Incorrecto! -1 Vida',
            toast_correct_guess: '¡Correcto! {name}',
            toast_life_lost: '-1 Vida',
            toast_life_added: '¡+1 Vida! ❤️',
            toast_hint_revealed: '¡Pista revelada! 💡',
            toast_out_of_lives: '¡Te quedaste sin vidas! Puntuación final guardada.',

            // Modal & Outcomes
            outcome_win_title: '¡COMPLETADO!',
            outcome_perfect_title: '¡GENIO TOTAL!',
            outcome_partial_title: '¡GRAN ESFUERZO!',
            outcome_loss_title: 'FIN DEL JUEGO',
            outcome_lineups_completed: '¡LÍNEAS COMPLETAS!',
            outcome_match_completed: 'PARTIDO FINALIZADO',
            outcome_solid_effort: '¡BUEN INTENTO!',
            outcome_partial_default_msg: '¡Llegaste al pitido final! Puntuación: {score}/{maxScore}. ¡Gran esfuerzo y resistencia!',
            outcome_loss_default_msg: '¡Te quedaste sin vidas! Mejor suerte mañana.',
            outcome_solved: 'Resuelto',
            outcome_missed: 'Fallado',
            outcome_revealed: 'Revelado',
            next_puzzle_in: 'Siguiente puzzle en',
            score: 'Puntuación',
            post_game_completed: 'Juego Completado',
            view_results_share: 'Ver Resultados y Compartir',
            daily_progress_title: 'PROGRESO DE HOY',
            daily_progress_played: '{completed} / {total} JUGADOS HOY',
            daily_progress_completed: '{completed} / {total} COMPLETADOS',
            daily_reset_in: 'REINICIO EN',
            play_next_label: 'SIGUIENTE',
            play_next_game: 'SIGUIENTE: {game}',
            daily_left_count: '{count} RESTANTES',
            daily_left_one: '1 RESTANTE',
            daily_all_done_cta: 'TODO COMPLETADO — IR AL INICIO',
            daily_all_done_badge: 'TODOS LOS {total} COMPLETADOS',

            // Share Card Titles & Descriptions
            share_header: 'Playmaker',
            share_challenge: '¿Puedes superar mi puntuación?',
            share_all_found: '🏆 ¡TODOS LOS {maxScore} FICHADOS! · ❤️ {lives} vidas restantes',
            share_board_cleared: '🎖️ ¡TABLERO COMPLETADO! · {score}/{maxScore} encontrados · ❤️ {lives} vidas',
            share_transfers_found: '🎯 {score}/{maxScore} encontrados · ❤️ {lives} vidas',
            share_career_completed: '🌟 ¡TRAYECTORIA COMPLETADA! · ❤️ {lives} vidas restantes',
            share_career_survived: '🎖️ ¡TRAYECTORIA SUPERADA! · {score}/{maxScore} clubes adivinados · ❤️ {lives} vidas',
            share_career_score: '🎯 {score}/{maxScore} clubes adivinados · ❤️ {lives} vidas',
            share_connected_in: '✨ ¡CONECTADO EN {score} PISTA{plural}! · ❤️ {lives} vidas',
            share_connected_missed: '❌ Conexión Fallida · 💔 Sin vidas',
            share_chain_instant: '⭐️ ¡VICTORIA DIRECTA! · 🎯 ¡Conexión en 1 solo paso!',
            share_chain_solved: '🔗 ¡CADENA RESUELTA! · 🏆 Llegaste a {target}! ({score}/{maxScore} pasos) · ❤️ {lives} vidas',
            share_chain_partial: '🎖️ ¡LLEGASTE A {target}! · {score}/{maxScore} pasos · ❤️ {lives} vidas',
            share_chain_broke: '💔 CADENA ROTA · {score}/{maxScore} pasos completados',
            share_passport_completed: '🛂 ¡PASAPORTE SELLADO! · 🏆 4/4 Nacionalidades Resueltas · ❤️ {lives} vidas',
            share_passport_partial: '🎖️ ¡CONTROL SUPERADO! · {score}/4 Sellos Desbloqueados · ❤️ {lives} vidas',
            share_passport_loss: '⛔ VISA DENEGADA · {score}/4 Sellos Desbloqueados',
            share_played_with_solved: '✨ ¡RESUELTO EN {score}/5 PISTAS! · ❤️ {lives} vidas',
            share_played_with_lost: '❌ Jugador Misterioso no adivinado · 💔 Sin vidas',
            share_teammates_score: '📸 COMPAÑEROS · {score}/10 acertados de {player}',

            // Teammates Game
            teammates_title: 'COMPAÑEROS',
            teammates_subtitle: 'Nombra a 10 Compañeros de la Estrella',
            teammates_desc: 'Identifica a 10 compañeros del jugador destacado de hoy por su retrato, ordenados de mayor a menor valor de mercado.',
            teammates_who_is: '¿Quién es este compañero?',
            teammates_round_of: 'Ronda {round}/10',
            teammates_peak_value: 'Máx: €{val}M',
            teammates_hint_btn: 'Pista: Clubes en Común',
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
            passport_modal_win_msg: '¡Impresionante! Dominaste la escalera de nacionalidades de {club}.',
            passport_modal_partial_msg: '¡Escalera superada! Completaste {score} de {total} sellos del pasaporte de {club}.',
            passport_modal_loss_msg: '¡Lástima! Completaste {score} de {total} pasos para {club}.',

            // Cookie Consent & Privacy
            cookie_consent_title: 'PREFERENCIAS DE COOKIES',
            cookie_consent_msg: 'Usamos cookies para analizar el juego.',
            cookie_consent_accept: 'ACEPTAR TODO',
            cookie_consent_decline: 'RECHAZAR',
            cookie_privacy_link: 'Privacidad',
            cookie_terms_link: 'Términos',
            cookie_settings: 'Preferencias de Cookies',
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
            feedback_header_report_aria: 'Reportar problema del puzzle',
            feedback_report_issue_link: 'Reportar problema',
            feedback_full_form_label: 'Formulario:',
            feedback_contact_label: 'Contacto:',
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
            var_token_preserved: '1 FICHA DE VAR CONSERVADA PARA REINTENTAR',
            var_invalid_response: 'El servicio del VAR devolvió una respuesta no válida. Ficha restaurada para reintentar.',
            var_timeout_error: 'El servidor de revisión del VAR agotó el tiempo de espera. Ficha restaurada para reintentar.',
            var_timeout_default: 'El servidor de revisión del VAR agotó el tiempo de espera. Tu ficha ha sido restaurada.',
            var_connection_error: 'No se pudo conectar con el servidor del VAR. Comprueba tu conexión. Ficha restaurada.',
            var_decision_stands_title: 'SE MANTIENE LA DECISIÓN ❌',
            var_challenge_failed: 'APELACIÓN AL VAR RECHAZADA',
            var_challenge_failed_default: 'La apelación al VAR fue rechazada y se mantiene la decisión.',

            // PWA Install Banner & iOS Sheet
            pwa_ios_title: 'Instalar Playmaker',
            pwa_ios_desc: 'Instala esta app en tu iPhone o iPad para disfrutar del arcade a pantalla completa:',
            pwa_ios_step1_pre: 'Pulsa el botón',
            pwa_ios_step1_share: 'Compartir',
            pwa_ios_step1_post: '{icon} en la barra de Safari',
            pwa_ios_step2_pre: 'Desliza hacia abajo y pulsa',
            pwa_ios_step2_add: 'Añadir a pantalla de inicio',
            pwa_ios_done: '¡Entendido!',
            pwa_badge_app: 'App',
            pwa_banner_desc: '¡Instálala para jugar los retos diarios al instante y seguir tu racha!',
            pwa_install_btn: 'Instalar',
            pwa_fallback_guidance: 'Abre el menú del navegador (⋮) y selecciona "Instalar aplicación" o "Añadir a pantalla de inicio".',
        }
    };

    /**
     * Determines current active language strictly from window.location.pathname.
     */
    function detectLang() {
        if (typeof window !== 'undefined' && window.location) {
            const path = window.location.pathname || '';
            if (path === '/es' || path.startsWith('/es/')) {
                return 'es';
            }
        }
        return 'en';
    }

    let currentLang = detectLang();

    function getLang() {
        return currentLang || 'en';
    }

    function setLang(lang) {
        if (lang !== 'es' && lang !== 'en') lang = 'en';
        currentLang = lang;
        try {
            if (typeof localStorage !== 'undefined') {
                localStorage.setItem('playmaker_lang', lang);
            }
        } catch (e) {}
    }

    /**
     * Escapes a string for safe interpolation inside double- or single-quoted HTML attributes.
     */
    function escapeAttr(val) {
        if (val === null || val === undefined) return '';
        return String(val)
            .replace(/&/g, '&amp;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
    }

    /**
     * Translates a given key with optional string interpolation params.
     */
    function t(key, params, langOverride) {
        const lang = langOverride || currentLang || 'en';
        const dict = TRANSLATIONS[lang] || TRANSLATIONS.en;
        let str = dict[key] !== undefined ? dict[key] : (TRANSLATIONS.en[key] !== undefined ? TRANSLATIONS.en[key] : (typeof params === 'string' ? params : key));

        if (params && typeof params === 'object') {
            Object.keys(params).forEach(k => {
                str = str.replace(new RegExp('\\{' + k + '\\}', 'g'), String(params[k]));
            });
        }
        return str;
    }

    /**
     * Deterministic bidirectional route map for bilingual content hubs and guides.
     */
    const COUNTERPART_ROUTES_EN_TO_ES = {
        '/leagues/premier-league/': '/es/ligas/premier-league/',
        '/leagues/la-liga/': '/es/ligas/la-liga/',
        '/leagues/champions-league/': '/es/ligas/champions-league/',
        '/leagues/serie-a/': '/es/ligas/serie-a/',
        '/leagues/bundesliga/': '/es/ligas/bundesliga/',
        '/leagues/ligue-1/': '/es/ligas/ligue-1/',
        '/leagues/world-cup/': '/es/ligas/mundial/',
        '/guides/': '/es/guias/',
        '/guides/football-wordle-games/': '/es/guias/juegos-wordle-futbol/',
        '/guides/how-to-play/': '/es/guias/como-jugar/',
        '/trivia/': '/es/trivia/',
        '/answers/': '/es/respuestas/'
    };

    const COUNTERPART_ROUTES_ES_TO_EN = Object.keys(COUNTERPART_ROUTES_EN_TO_ES).reduce(function (acc, enPath) {
        acc[COUNTERPART_ROUTES_EN_TO_ES[enPath]] = enPath;
        return acc;
    }, {});

    function normalizeDirectoryPath(rawPath) {
        if (!rawPath) return '/';
        let p = rawPath.replace(/\/index\.html$/i, '/');
        if (!p.startsWith('/')) p = '/' + p;
        if (!p.endsWith('/') && !/\.[a-z0-9]+$/i.test(p)) {
            p += '/';
        }
        return p;
    }

    function getHreflangCounterpart(targetLang) {
        if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return null;
        const link = document.querySelector('link[rel="alternate"][hreflang="' + targetLang + '"]');
        if (!link) return null;
        const href = link.getAttribute('href');
        if (!href) return null;
        try {
            const parsed = new URL(href, window.location.origin);
            return parsed.pathname;
        } catch (e) {
            return null;
        }
    }

    /**
     * Returns the counterpart URL for language toggling.
     * e.g. /games/top_transfers.html -> /es/games/top_transfers.html
     *      /leagues/premier-league/ -> /es/ligas/premier-league/
     *      /guides/football-wordle-games/ -> /es/guias/juegos-wordle-futbol/
     *      /es/guias/como-jugar/ -> /guides/how-to-play/
     */
    function getCounterpartUrl(targetLang) {
        if (typeof window === 'undefined' || !window.location) return '/';
        const path = window.location.pathname || '/';
        const search = window.location.search || '';
        const hash = window.location.hash || '';
        const normPath = normalizeDirectoryPath(path);

        if (targetLang === 'es') {
            if (COUNTERPART_ROUTES_EN_TO_ES[normPath]) {
                return COUNTERPART_ROUTES_EN_TO_ES[normPath] + search + hash;
            }
            if (normPath.startsWith('/leagues/')) {
                return normPath.replace(/^\/leagues\//, '/es/ligas/') + search + hash;
            }
            if (path.startsWith('/es/') || path === '/es') {
                return path + search + hash;
            }
            if (path === '/' || path === '/index.html') {
                return '/es/' + search + hash;
            }
            if (path.startsWith('/games/') || path === '/about.html' || path === '/contact.html' || path === '/privacy.html' || path === '/terms.html') {
                return '/es' + path + search + hash;
            }
            const altEs = getHreflangCounterpart('es');
            if (altEs) {
                return altEs + search + hash;
            }
            return '/es/' + search + hash;
        } else {
            // targetLang === 'en'
            if (COUNTERPART_ROUTES_ES_TO_EN[normPath]) {
                return COUNTERPART_ROUTES_ES_TO_EN[normPath] + search + hash;
            }
            if (normPath.startsWith('/es/ligas/')) {
                return normPath.replace(/^\/es\/ligas\//, '/leagues/') + search + hash;
            }
            if (path.startsWith('/es/games/')) {
                return path.replace('/es/games/', '/games/') + search + hash;
            }
            const altEn = getHreflangCounterpart('en');
            if (altEn && (path.startsWith('/es/') || path === '/es')) {
                return altEn + search + hash;
            }
            if (path.startsWith('/es/') || path === '/es') {
                const sub = path.replace(/^\/es\/?/, '');
                return '/' + sub + search + hash;
            }
            return path + search + hash;
        }
    }

    /**
     * Toggles language and navigates.
     */
    function switchLanguage(targetLang) {
        const newLang = targetLang || (currentLang === 'es' ? 'en' : 'es');
        setLang(newLang);
        const url = getCounterpartUrl(newLang);
        if (typeof window !== 'undefined' && window.location) {
            window.location.href = url;
        }
    }

    /**
     * Renders language toggle button HTML into any target container or generates snippet.
     */
    const POSITIONS_ES = {
        'Forward': 'Delantero',
        'Attack': 'Delantero',
        'Attacker': 'Delantero',
        'Midfield': 'Centrocampista',
        'Midfielder': 'Centrocampista',
        'Defender': 'Defensa',
        'Defence': 'Defensa',
        'Defense': 'Defensa',
        'Goalkeeper': 'Portero',
        'Keeper': 'Portero',
        'Centre-Back': 'Defensa Central',
        'Center-Back': 'Defensa Central',
        'Left-Back': 'Lateral Izquierdo',
        'Right-Back': 'Lateral Derecho',
        'Central Midfield': 'Mediocentro',
        'Attacking Midfield': 'Mediapunta',
        'Defensive Midfield': 'Pivote',
        'Left Winger': 'Extremo Izquierdo',
        'Right Winger': 'Extremo Derecho',
        'Second Striker': 'Segundo Delantero',
        'Centre-Forward': 'Delantero Centro'
    };

    const NATIONALITIES_ES = {
        'Germany': 'Alemania',
        'Spain': 'España',
        'France': 'Francia',
        'Italy': 'Italia',
        'England': 'Inglaterra',
        'Brazil': 'Brasil',
        'Argentina': 'Argentina',
        'Portugal': 'Portugal',
        'Netherlands': 'Países Bajos',
        'Belgium': 'Bélgica',
        'Croatia': 'Croacia',
        'Uruguay': 'Uruguay',
        'Colombia': 'Colombia',
        'Senegal': 'Senegal',
        'Japan': 'Japón',
        'Morocco': 'Marruecos',
        'Nigeria': 'Nigeria',
        'Cameroon': 'Camerún',
        'Ivory Coast': 'Costa de Marfil',
        "Côte d'Ivoire": 'Costa de Marfil',
        'Mexico': 'México',
        'USA': 'Estados Unidos',
        'United States': 'Estados Unidos',
        'Wales': 'Gales',
        'Scotland': 'Escocia',
        'Northern Ireland': 'Irlanda del Norte',
        'Republic of Ireland': 'Irlanda',
        'Ireland': 'Irlanda',
        'Poland': 'Polonia',
        'Denmark': 'Dinamarca',
        'Sweden': 'Suecia',
        'Switzerland': 'Suiza',
        'Austria': 'Austria',
        'Norway': 'Noruega',
        'Algeria': 'Argelia',
        'Egypt': 'Egipto',
        'Ghana': 'Ghana',
        'Turkey': 'Turquía',
        'Greece': 'Grecia',
        'Czech Republic': 'República Checa',
        'Czechia': 'República Checa',
        'Serbia': 'Serbia',
        'Ukraine': 'Ucrania',
        'Chile': 'Chile',
        'Peru': 'Perú',
        'Ecuador': 'Ecuador',
        'Paraguay': 'Paraguay',
        'Venezuela': 'Venezuela',
        'South Korea': 'Corea del Sur',
        'Korea, South': 'Corea del Sur',
        'Australia': 'Australia',
        'Canada': 'Canadá',
        'Hungary': 'Hungría',
        'Romania': 'Rumanía',
        'Bulgaria': 'Bulgaria',
        'Slovakia': 'Eslovaquia',
        'Slovenia': 'Eslovenia',
        'Bosnia-Herzegovina': 'Bosnia y Herzegovina',
        'Bosnia and Herzegovina': 'Bosnia y Herzegovina',
        'Finland': 'Finlandia',
        'Iceland': 'Islandia',
        'Albania': 'Albania',
        'Georgia': 'Georgia',
        'Mali': 'Malí',
        'Guinea': 'Guinea',
        'Gabon': 'Gabón',
        'DR Congo': 'RD Congo',
        'Democratic Republic of the Congo': 'RD Congo',
        'South Africa': 'Sudáfrica',
        'Jamaica': 'Jamaica',
        'Costa Rica': 'Costa Rica',
        'Montenegro': 'Montenegro',
        'North Macedonia': 'Macedonia del Norte',
        'Kosovo': 'Kosovo',
        'Israel': 'Israel',
        'Iran': 'Irán',
        'Saudi Arabia': 'Arabia Saudí',
        'Qatar': 'Catar',
        'Tunisia': 'Túnez',
        'Armenia': 'Armenia',
        'New Zealand': 'Nueva Zelanda',
        'Honduras': 'Honduras',
        'Panama': 'Panamá',
        'Bolivia': 'Bolivia',
        'Trinidad and Tobago': 'Trinidad y Tobago'
    };

    const DEMONYMS_ES = {
        'Germany': 'alemán',
        'Spain': 'español',
        'France': 'francés',
        'Italy': 'italiano',
        'England': 'inglés',
        'Brazil': 'brasileño',
        'Argentina': 'argentino',
        'Portugal': 'portugués',
        'Netherlands': 'holandés',
        'Belgium': 'belga',
        'Croatia': 'croata',
        'Uruguay': 'uruguayo',
        'Colombia': 'colombiano',
        'Senegal': 'senegalés',
        'Japan': 'japonés',
        'Morocco': 'marroquí',
        'Nigeria': 'nigeriano',
        'Cameroon': 'camerunés',
        'Ivory Coast': 'marfileño',
        "Côte d'Ivoire": 'marfileño',
        'Mexico': 'mexicano',
        'USA': 'estadounidense',
        'United States': 'estadounidense',
        'Wales': 'galés',
        'Scotland': 'escocés',
        'Northern Ireland': 'norirlandés',
        'Republic of Ireland': 'irlandés',
        'Ireland': 'irlandés',
        'Poland': 'polaco',
        'Denmark': 'danés',
        'Sweden': 'sueco',
        'Switzerland': 'suizo',
        'Austria': 'austriaco',
        'Norway': 'noruego',
        'Algeria': 'argelino',
        'Egypt': 'egipcio',
        'Ghana': 'ghanés',
        'Turkey': 'turco',
        'Türkiye': 'turco',
        'Greece': 'griego',
        'Czech Republic': 'checo',
        'Czechia': 'checo',
        'Serbia': 'serbio',
        'Ukraine': 'ucraniano',
        'Chile': 'chileno',
        'Peru': 'peruano',
        'Ecuador': 'ecuatoriano',
        'Paraguay': 'paraguayo',
        'Venezuela': 'venezolano',
        'South Korea': 'surcoreano',
        'Korea, South': 'surcoreano',
        'Australia': 'australiano',
        'Canada': 'canadiense',
        'Hungary': 'húngaro',
        'Romania': 'rumano',
        'Bulgaria': 'búlgaro',
        'Slovakia': 'eslovaco',
        'Slovenia': 'esloveno',
        'Bosnia-Herzegovina': 'bosnio',
        'Bosnia and Herzegovina': 'bosnio',
        'Bosnia & Herzegovina': 'bosnio',
        'Finland': 'finlandés',
        'Iceland': 'islandés',
        'Albania': 'albanés',
        'Georgia': 'georgiano',
        'Mali': 'maliense',
        'Guinea': 'guineano',
        'Guinea-Bissau': 'bisauguineano',
        'Gabon': 'gabonés',
        'DR Congo': 'congoleño',
        'Democratic Republic of the Congo': 'congoleño',
        'South Africa': 'sudafricano',
        'Jamaica': 'jamaicano',
        'Costa Rica': 'costarricense',
        'Montenegro': 'montenegrino',
        'North Macedonia': 'macedonio',
        'Kosovo': 'kosovar',
        'Israel': 'israelí',
        'Iran': 'iraní',
        'Saudi Arabia': 'saudí',
        'Qatar': 'catarí',
        'Tunisia': 'tunecino',
        'Armenia': 'armenio',
        'New Zealand': 'neozelandés',
        'Honduras': 'hondureño',
        'Panama': 'panameño',
        'Bolivia': 'boliviano',
        'Trinidad and Tobago': 'trinitense'
    };

    const ZONES_ES = {
        'GK': 'POR',
        'DEF': 'DEF',
        'MID': 'MED',
        'FWD': 'DEL'
    };

    function translateZone(zone, lang) {
        if (!zone) return '';
        const l = lang || getLang();
        if (l === 'es') {
            const key = String(zone).trim().toUpperCase();
            return ZONES_ES[key] || zone;
        }
        return zone;
    }

    function translatePosition(pos, lang) {
        if (!pos) return '';
        const l = lang || getLang();
        if (l === 'es') {
            return POSITIONS_ES[pos] || pos;
        }
        return pos;
    }

    function translateNationality(nat, lang) {
        if (!nat) return '';
        const l = lang || getLang();
        if (l === 'es') {
            return NATIONALITIES_ES[nat] || nat;
        }
        return nat;
    }

    function translateDemonym(nat, lang) {
        if (!nat) return '';
        const l = lang || getLang();
        if (l === 'es') {
            return DEMONYMS_ES[nat] || nat;
        }
        return nat;
    }

    function renderLanguageSwitcher() {
        const isEs = getLang() === 'es';
        const enTitle = t('switch_to_en_title', 'Switch to English');
        const esTitle = t('switch_to_es_title', 'Switch to Spanish');
        const enLabel = isEs ? '<span lang="en">EN</span>' : 'EN';
        const esLabel = !isEs ? '<span lang="es">ES</span>' : 'ES';
        return `
            <div class="flex items-center bg-white/5 border border-white/10 rounded-lg p-0.5 font-mono text-xs select-none">
                <a href="${getCounterpartUrl('en')}" onclick="FootyI18n.setLang('en')" class="px-2 py-0.5 rounded transition-all ${!isEs ? 'bg-accent/20 text-accent font-bold shadow-sm' : 'text-on-surface-variant hover:text-white'}" title="${enTitle}" hreflang="en">${enLabel}</a>
                <span class="text-white/20 text-[10px] select-none">|</span>
                <a href="${getCounterpartUrl('es')}" onclick="FootyI18n.setLang('es')" class="px-2 py-0.5 rounded transition-all ${isEs ? 'bg-accent/20 text-accent font-bold shadow-sm' : 'text-on-surface-variant hover:text-white'}" title="${esTitle}" hreflang="es">${esLabel}</a>
            </div>
        `;
    }

    function applyTranslations(root) {
        if (typeof document === 'undefined') return;
        const scope = root || document;
        if (typeof scope.querySelectorAll !== 'function') return;
        const lang = getLang();
        const dict = TRANSLATIONS[lang] || TRANSLATIONS.en;
        scope.querySelectorAll('[data-i18n]').forEach(el => {
            const key = el.getAttribute('data-i18n');
            if (key && dict[key] !== undefined) {
                el.textContent = dict[key];
            }
        });
    }

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', () => applyTranslations(document));
        } else {
            applyTranslations(document);
        }
    }

    global.FootyI18n = {
        getLang,
        setLang,
        t,
        escapeAttr,
        applyTranslations,
        getCounterpartUrl,
        switchLanguage,
        renderLanguageSwitcher,
        translateZone,
        translatePosition,
        translateNationality,
        translateDemonym,
        ZONES_ES,
        POSITIONS_ES,
        NATIONALITIES_ES,
        DEMONYMS_ES,
        TRANSLATIONS
    };

})(typeof window !== 'undefined' ? window : this);
