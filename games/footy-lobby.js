/**
 * footy-lobby.js — Playmaker Shared Lobby Module
 *
 * Powers both the English (index.html) and Spanish (es/index.html) lobby pages.
 * Handles game catalog loading with bilingual fallback, status priority sorting,
 * new-game boosting, localized card rendering, and global stats aggregation.
 */

(function (global) {
    'use strict';

    const DEFAULT_LAUNCH_DATE = '2026-07-27';
    const DEFAULT_CYCLE_DAYS = 180;

    // ── Fallback game list (matches games.json) ──────────────────
    const FALLBACK_GAMES = [
        {
            id: 'top_transfers',
            name: 'Top Transfers',
            name_es: 'Top Fichajes',
            description: 'Guess the top record signings for a specific club and nationality before your lives run out.',
            description_es: 'Adivina los fichajes récord para un club o nacionalidad antes de quedarte sin vidas.',
            link: 'games/top_transfers.html',
            link_es: 'es/games/top_transfers.html',
            icon: 'payments',
            accentHex: '#00f0ff',
            launchDate: '2026-07-27',
            cycleDays: 360
        },
        {
            id: 'transfer_destination',
            name: 'Transfer Destination',
            name_es: 'Destino de Fichaje',
            description: 'Guess the career path of a star player step-by-step. Predict their previous clubs in reverse chronological order.',
            description_es: 'Adivina la trayectoria de un futbolista paso a paso en orden cronológico inverso.',
            link: 'games/transfer_destination.html',
            link_es: 'es/games/transfer_destination.html',
            icon: 'alt_route',
            accentHex: '#39ff14',
            launchDate: '2026-07-27',
            cycleDays: 360
        },
        {
            id: 'top_scorers',
            name: 'Top Scorers',
            name_es: 'Máximos Goleadores',
            description: 'Guess the top 10 single-season scorers in Europe\'s top five leagues and UEFA competitions (2012/13–2024/25) before your lives run out.',
            description_es: 'Adivina los 10 máximos goleadores de una temporada en las cinco grandes ligas europeas y competiciones UEFA (2012/13–2024/25).',
            link: 'games/top_scorers.html',
            link_es: 'es/games/top_scorers.html',
            icon: 'sports_soccer',
            accentHex: '#f59e0b',
            launchDate: '2026-07-27',
            cycleDays: 360
        },
        {
            id: 'club_connect',
            name: 'Club Connect',
            name_es: 'Conexión de Clubes',
            description: '5 players. 1 club signed them all. Guess the club before all players are revealed.',
            description_es: '5 jugadores. 1 club los fichó a todos. Adivina el club antes de revelar a todos los futbolistas.',
            link: 'games/club_connect.html',
            link_es: 'es/games/club_connect.html',
            icon: 'hub',
            accentHex: '#e879f9',
            launchDate: '2026-07-31',
            cycleDays: 360
        },
        {
            id: 'player_chain',
            name: 'Player Chain',
            name_es: 'Cadena de Jugadores',
            description: 'Guess the Mystery Player of the Day by naming players who match an expanding chain of career clubs.',
            description_es: 'Adivina al Jugador Misterioso del Día nombrando futbolistas que conecten la cadena de clubes.',
            link: 'games/player_chain.html',
            link_es: 'es/games/player_chain.html',
            icon: 'link',
            accentHex: '#38bdf8',
            launchDate: '2026-09-11',
            cycleDays: 360
        },
        {
            id: 'played_with',
            name: 'Played With',
            name_es: 'Jugó Con',
            description: '5 teammates revealed by appearances together from least to most frequent. Guess the mystery player!',
            description_es: '5 compañeros revelados por partidos juntos de menor a mayor. ¡Adivina el jugador misterioso!',
            link: 'games/played_with.html',
            link_es: 'es/games/played_with.html',
            icon: 'group',
            accentHex: '#f97316',
            launchDate: '2026-09-27',
            cycleDays: 365
        },
        {
            id: 'passport_fc',
            name: 'Passport FC',
            name_es: 'Pasaporte FC',
            description: "Complete today's club passport by unlocking 4 progressive nationality stamps — from massive pools to rare 1-player unicorns.",
            description_es: 'Completa el pasaporte del club desbloqueando 4 sellos progresivos de nacionalidades.',
            link: 'games/passport_fc.html',
            link_es: 'es/games/passport_fc.html',
            icon: 'public',
            accentHex: '#10b981',
            launchDate: '2026-09-14',
            cycleDays: 360
        },
        {
            id: 'this_and_that',
            name: 'This & That',
            name_es: 'Esto y Aquello',
            description: 'Name all players who match BOTH statements — e.g. played for Barcelona AND Argentina, or scored 50+ PL & La Liga goals.',
            description_es: 'Nombra todos los jugadores que cumplen AMBAS condiciones simultáneamente.',
            link: 'games/this_and_that.html',
            link_es: 'es/games/this_and_that.html',
            icon: 'join_inner',
            accentHex: '#c084fc',
            launchDate: '2026-11-02',
            cycleDays: 360
        },
        {
            id: 'anyone_but',
            name: 'Anyone But',
            name_es: 'Cualquiera Menos',
            description: 'Guess all players who fit 3 specific criteria EXCEPT for the key player. Solve 3 tables of criteria simultaneously.',
            description_es: 'Adivina futbolistas que cumplen los criterios excepto para el jugador clave.',
            link: 'games/anyone_but.html',
            link_es: 'es/games/anyone_but.html',
            icon: 'person_off',
            accentHex: '#ff0055',
            launchDate: '2026-10-31',
            cycleDays: 360
        },
        {
            id: 'linem_up',
            name: "Lin'em Up",
            name_es: 'Once Inicial',
            description: 'Guess the 6 missing starters (3 per team) from iconic historic football matches.',
            description_es: 'Adivina los 6 titulares faltantes (3 por equipo) de partidos históricos legendarios.',
            link: 'games/linem_up.html',
            link_es: 'es/games/linem_up.html',
            icon: 'scoreboard',
            accentHex: '#a3e635',
            launchDate: '2026-11-23',
            cycleDays: 360
        },
        {
            id: 'teammates',
            name: 'Teammates',
            name_es: 'Compañeros',
            description: "Identify 10 teammates of today's star player from their photos and shared clubs — from easiest to hardest.",
            description_es: 'Identifica a 10 compañeros de la estrella de hoy a partir de sus fotos y clubes compartidos, de más fácil a más difícil.',
            link: 'games/teammates.html',
            link_es: 'es/games/teammates.html',
            icon: 'diversity_3',
            accentHex: '#06b6d4',
            launchDate: '2026-12-16',
            cycleDays: 365
        }
    ];

    const LOCALE_STRINGS = {
        en: {
            fallbackLog: 'Using fallback game list:',
            renderErrorLog: 'Error rendering games grid:',
            newBadge: 'New',
            playCta: 'PLAY CHALLENGE',
            comingSoonBadge: 'Coming Soon',
            comingSoonCta: 'IN DEVELOPMENT',
            comingSoonTitle: 'Coming soon — stay tuned!',
            solvedBadge: 'Solved',
            partialBadge: 'Partial',
            missedBadge: 'Missed',
            inProgressBadge: 'In Progress',
            viewResultCta: 'VIEW RESULT',
            continueCta: 'CONTINUE',
            streakText: (n) => `🔥 ${n} streak`
        },
        es: {
            fallbackLog: 'Using fallback Spanish games:',
            renderErrorLog: 'Error rendering Spanish games grid:',
            newBadge: 'Nuevo',
            playCta: 'JUGAR RETO',
            comingSoonBadge: 'Próximamente',
            comingSoonCta: 'EN DESARROLLO',
            comingSoonTitle: 'Próximamente disponible',
            solvedBadge: 'Completado',
            partialBadge: 'Parcial',
            missedBadge: 'No superado',
            inProgressBadge: 'En curso',
            viewResultCta: 'VER RESULTADO',
            continueCta: 'CONTINUAR',
            streakText: (n) => `🔥 racha de ${n}`
        }
    };

    const STATUS_PRIORITY = {
        'unplayed': 1,
        'in_progress': 2,
        'won': 3,
        'partial': 4,
        'loss': 5
    };

    function localizeGame(game, lang) {
        if (lang !== 'es') return game;
        return {
            ...game,
            name: game.name_es || game.name,
            description: game.description_es || game.description,
            link: game.link_es ? game.link_es.replace(/^es\//, '') : game.link
        };
    }

    function getLaunchDaysDiff(launchStr, targetDate) {
        if (!launchStr) return null;
        const parts = String(launchStr).split('-').map(Number);
        if (parts.length !== 3 || parts.some(isNaN)) return null;
        const launchUtc = Date.UTC(parts[0], parts[1] - 1, parts[2]);

        let targetUtc;
        if (targetDate instanceof Date) {
            targetUtc = Date.UTC(targetDate.getUTCFullYear(), targetDate.getUTCMonth(), targetDate.getUTCDate());
        } else if (typeof targetDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
            const tParts = targetDate.split('-').map(Number);
            targetUtc = Date.UTC(tParts[0], tParts[1] - 1, tParts[2]);
        } else {
            const now = new Date();
            targetUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
        }
        return Math.floor((targetUtc - launchUtc) / (86400 * 1000));
    }

    function resolveCycleDays(game) {
        const rawCycle = game && game.cycleDays !== undefined ? parseInt(game.cycleDays, 10) : NaN;
        if (Number.isFinite(rawCycle) && rawCycle > 0) return rawCycle;
        if (game && game.id) {
            const fallbackEntry = FALLBACK_GAMES.find(g => g.id === game.id);
            const fallbackCycle = fallbackEntry && fallbackEntry.cycleDays !== undefined ? parseInt(fallbackEntry.cycleDays, 10) : NaN;
            if (Number.isFinite(fallbackCycle) && fallbackCycle > 0) return fallbackCycle;
        }
        return DEFAULT_CYCLE_DAYS;
    }

    function isNewGameFn(game, targetDate) {
        try {
            if (typeof FootyUI !== 'undefined' && typeof FootyUI.isNewGame === 'function') {
                return targetDate !== undefined ? FootyUI.isNewGame(game, targetDate) : FootyUI.isNewGame(game);
            }
        } catch (_) {}
        if (!game) return false;
        if (typeof game === 'string') {
            const found = FALLBACK_GAMES.find(g => g.id === game);
            return found ? isNewGameFn(found, targetDate) : false;
        }
        if (game.status === 'coming_soon') return false;
        if (typeof game.isNew === 'boolean') return game.isNew;
        if (!game.launchDate && typeof game.puzzleNum === 'number' && game.puzzleNum > 0) {
            return game.puzzleNum >= 1 && game.puzzleNum <= 30;
        }
        const launchStr = game.launchDate || DEFAULT_LAUNCH_DATE;
        const daysDiff = getLaunchDaysDiff(launchStr, targetDate);
        return daysDiff !== null && daysDiff >= 0 && daysDiff < 30;
    }

    function getPuzzleNumFn(g, targetDate) {
        try {
            if (typeof FootyUI !== 'undefined' && typeof FootyUI.getGamePuzzleNum === 'function') {
                return targetDate !== undefined ? FootyUI.getGamePuzzleNum(g, targetDate) : FootyUI.getGamePuzzleNum(g);
            }
        } catch (_) {}
        if (!g) return 0;
        if (typeof g === 'string') {
            const found = FALLBACK_GAMES.find(item => item.id === g);
            return found ? getPuzzleNumFn(found, targetDate) : 0;
        }
        if (typeof g.puzzleNum === 'number' && g.puzzleNum > 0) return g.puzzleNum;
        const launchStr = g.launchDate || DEFAULT_LAUNCH_DATE;
        const daysDiff = getLaunchDaysDiff(launchStr, targetDate);
        if (daysDiff === null || daysDiff < 0) return 0;
        const effectiveCycle = resolveCycleDays(g);
        return (daysDiff % effectiveCycle) + 1;
    }

    let stopDailyStripCountdown = null;

    function renderDailyProgressStrip(opts) {
        const cfg = opts || {};
        const lang = cfg.lang === 'es' ? 'es' : 'en';
        const strip = typeof document !== 'undefined' ? document.getElementById('fa-daily-progress-strip') : null;
        if (!strip) return null;

        if (typeof stopDailyStripCountdown === 'function') {
            try {
                stopDailyStripCountdown();
            } catch (_) {}
            stopDailyStripCountdown = null;
        }

        const progressApi = (typeof FootyUI !== 'undefined' && FootyUI.FootyDailyProgress)
            ? FootyUI.FootyDailyProgress
            : null;
        if (!progressApi || typeof progressApi.getSnapshot !== 'function') {
            return null;
        }

        const t = (k, paramsOrFallback, fb) => {
            if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function') {
                const hasParams = paramsOrFallback && typeof paramsOrFallback === 'object';
                const res = hasParams
                    ? FootyI18n.t(k, paramsOrFallback, lang)
                    : FootyI18n.t(k, {}, lang);
                if (res && res !== k) return res;
            }
            return typeof paramsOrFallback === 'string' ? paramsOrFallback : (fb || k);
        };

        const snapshot = progressApi.getSnapshot({
            games: Array.isArray(cfg.games) && cfg.games.length ? cfg.games : undefined,
            context: 'hub',
            lang
        });

        const playedLabel = snapshot.allCompleted
            ? t('daily_progress_completed', { completed: snapshot.completed, total: snapshot.total }, `${snapshot.completed} / ${snapshot.total} COMPLETED`)
            : t('daily_progress_played', { completed: snapshot.completed, total: snapshot.total }, `${snapshot.completed} / ${snapshot.total} PLAYED TODAY`);
        const resetLabel = t('daily_reset_in', lang === 'es' ? 'REINICIO EN' : 'NEXT RESET IN');
        const initialCountdown = progressApi.formatUtcCountdown();

        const segmentsHtml = snapshot.games.map((g) => {
            const segStatus = g.status || 'unplayed';
            return `<span class="fa-daily-strip-seg fa-daily-strip-seg--${segStatus}" title="${g.title}"></span>`;
        }).join('');

        let actionHtml = '';
        if (!snapshot.allCompleted && snapshot.nextGame) {
            const nextGame = snapshot.nextGame;
            const playNextText = t('play_next_game', { game: nextGame.title }, `${lang === 'es' ? 'SIGUIENTE' : 'PLAY NEXT'}: ${nextGame.title}`);
            const leftText = snapshot.remaining === 1
                ? t('daily_left_one', lang === 'es' ? '1 RESTANTE' : '1 LEFT')
                : t('daily_left_count', { count: snapshot.remaining }, lang === 'es' ? `${snapshot.remaining} RESTANTES` : `${snapshot.remaining} LEFT`);
            actionHtml = `
                <a id="fa-hub-next-game-cta" href="${nextGame.url}" class="fa-daily-strip-cta" data-game-id="${nextGame.id}">
                    <span class="fa-daily-strip-cta-title">${playNextText}</span>
                    <span class="fa-daily-strip-cta-pill">
                        <span>${leftText}</span>
                        <span class="material-symbols-outlined fa-daily-strip-cta-arrow" aria-hidden="true">arrow_forward</span>
                    </span>
                </a>
            `;
        } else {
            const allDoneBadge = t('daily_all_done_badge', { total: snapshot.total }, lang === 'es' ? `TODOS LOS ${snapshot.total} COMPLETADOS` : `ALL ${snapshot.total} COMPLETED`);
            actionHtml = `
                <div id="fa-hub-all-done-badge" class="fa-daily-strip-done-badge">
                    <span class="material-symbols-outlined" style="font-size:16px" aria-hidden="true">check_circle</span>
                    <span>${allDoneBadge}</span>
                </div>
            `;
        }

        strip.innerHTML = `
            <div class="fa-daily-strip-main">
                <div class="fa-daily-strip-meta">
                    <span class="fa-daily-strip-count">${playedLabel}</span>
                    <span class="fa-daily-strip-reset">
                        <span class="material-symbols-outlined fa-daily-strip-clock" aria-hidden="true">schedule</span>
                        <span>${resetLabel}</span>
                        <span id="fa-hub-reset-timer" class="fa-daily-strip-timer">${initialCountdown}</span>
                    </span>
                </div>
                <div class="fa-daily-strip-segments" role="progressbar" aria-label="${playedLabel}" aria-valuemin="0" aria-valuemax="${snapshot.total}" aria-valuenow="${snapshot.completed}">
                    ${segmentsHtml}
                </div>
            </div>
            <div class="fa-daily-strip-action">
                ${actionHtml}
            </div>
        `;

        if (strip.classList && typeof strip.classList.remove === 'function') {
            strip.classList.remove('hidden');
        }

        const timerEl = (typeof strip.querySelector === 'function' ? strip.querySelector('#fa-hub-reset-timer') : null) ||
            document.getElementById('fa-hub-reset-timer');
        if (timerEl && typeof progressApi.startUtcCountdown === 'function') {
            stopDailyStripCountdown = progressApi.startUtcCountdown((formatted) => {
                timerEl.textContent = formatted;
            });
        }

        const nextCtaEl = (typeof strip.querySelector === 'function' ? strip.querySelector('#fa-hub-next-game-cta') : null) ||
            document.getElementById('fa-hub-next-game-cta');
        if (nextCtaEl && typeof nextCtaEl.addEventListener === 'function' && snapshot.nextGame) {
            nextCtaEl.addEventListener('click', () => {
                if (typeof FootyUI !== 'undefined' && typeof FootyUI.trackEvent === 'function') {
                    FootyUI.trackEvent('next_game_cta_click', {
                        from_game: 'lobby',
                        to_game: snapshot.nextGame.id,
                        daily_completed: snapshot.completed,
                        locale: lang
                    });
                }
            });
        }

        return snapshot;
    }

    async function loadGames(config) {
        const opts = config || {};
        const lang = opts.lang === 'es' ? 'es' : 'en';
        const gamesJsonUrl = opts.gamesJsonUrl || (lang === 'es' ? '../games.json' : 'games.json');
        const copy = LOCALE_STRINGS[lang] || LOCALE_STRINGS.en;

        const grid = document.getElementById('games-grid');
        if (!grid) return;

        let games = FALLBACK_GAMES.map(g => localizeGame(g, lang));

        try {
            const separator = gamesJsonUrl.includes('?') ? '&' : '?';
            const res = await fetch(gamesJsonUrl + separator + 't=' + Date.now());
            if (res.ok) {
                const rawGames = await res.json();
                games = rawGames.map(g => localizeGame(g, lang));
            }
        } catch (e) {
            console.log(copy.fallbackLog, e);
        }

        try {
            // Separate live vs coming-soon for ordering (live first, sorted by status)
            const rawLiveGames = games.filter(g => g.status !== 'coming_soon');
            const futureGames  = games.filter(g => g.status === 'coming_soon');

            try {
                renderDailyProgressStrip({ lang, games: rawLiveGames });
            } catch (_) {}

            const liveGames = rawLiveGames.map((game, originalIndex) => {
                let todayStatus = { status: 'unplayed' };
                try {
                    if (typeof FootyUI !== 'undefined' && typeof FootyUI.FootyStorage === 'function') {
                        const storage = new FootyUI.FootyStorage(game.id);
                        todayStatus = storage.getTodayStatus();
                    }
                } catch (_) {}
                const rank = STATUS_PRIORITY[todayStatus.status] || 1;
                const isNew = isNewGameFn(game);
                const puzzleNum = getPuzzleNumFn(game);
                return {
                    ...game,
                    todayStatus,
                    rank,
                    isNew,
                    puzzleNum,
                    originalIndex
                };
            });

            // Boost new games (puzzles #1 to #30) so they appear first during that time.
            liveGames.sort((a, b) => {
                const newA = a.isNew ? 0 : 1;
                const newB = b.isNew ? 0 : 1;
                if (newA !== newB) return newA - newB;
                if (a.isNew && b.isNew && a.rank === b.rank && a.puzzleNum !== b.puzzleNum) {
                    return a.puzzleNum - b.puzzleNum;
                }
                return (a.rank - b.rank) || (a.originalIndex - b.originalIndex);
            });
            const orderedGames = [...liveGames, ...futureGames];

            grid.innerHTML = '';
            orderedGames.forEach(game => {
                // Derive Tailwind-like inline styles from accentHex
                const hex = game.accentHex || '#39ff14';
                const r   = parseInt(hex.slice(1, 3), 16);
                const g   = parseInt(hex.slice(3, 5), 16);
                const b   = parseInt(hex.slice(5, 7), 16);
                const rgb = `${r},${g},${b}`;

                const isComingSoon = game.status === 'coming_soon';

                // Check puzzle status today (via FootyUI.FootyStorage or precomputed)
                let todayStatus = { status: 'unplayed' };
                let stats = { streak: 0 };
                try {
                    if (!isComingSoon && typeof FootyUI !== 'undefined' && typeof FootyUI.FootyStorage === 'function') {
                        const storage = new FootyUI.FootyStorage(game.id);
                        todayStatus = game.todayStatus || storage.getTodayStatus();
                        stats = storage.getStats();
                    } else if (game.todayStatus) {
                        todayStatus = game.todayStatus;
                    }
                } catch (_) {}

                const isNew = !isComingSoon && isNewGameFn(game);

                const newBadgeHtml = isNew ? `
                        <span class="fa-new-game-tag font-mono text-[10px] font-bold bg-[#00f0ff]/15 border border-[#00f0ff]/40 text-[#00f0ff] px-2.5 py-1 rounded-full uppercase tracking-wider flex items-center gap-1 shadow-sm shadow-[#00f0ff]/10">
                            <span class="material-symbols-outlined text-[#00f0ff]" style="font-size:11px" aria-hidden="true">auto_awesome</span> ${copy.newBadge}
                        </span>` : '';

                let badgeHtml = '';
                let ctaText = copy.playCta;
                let ctaStyle = `color:rgb(${rgb});`;

                if (isComingSoon) {
                    badgeHtml = `
                            <span class="font-mono text-[10px] font-bold bg-white/5 border border-white/10 text-on-surface-variant/60 px-3 py-1 rounded-full uppercase tracking-wider flex items-center gap-1">
                                <span class="material-symbols-outlined" style="font-size:11px" aria-hidden="true">schedule</span> ${copy.comingSoonBadge}
                            </span>`;
                    ctaText = copy.comingSoonCta;
                } else if (todayStatus.status === 'won') {
                    const scoreStr = (todayStatus.score !== undefined && todayStatus.maxScore !== undefined) ? ` (${todayStatus.score}/${todayStatus.maxScore})` : '';
                    badgeHtml = `
                            <span class="font-mono text-[10px] font-bold bg-[#39ff14]/15 border border-[#39ff14]/30 text-[#39ff14] px-3 py-1 rounded-full uppercase tracking-wider flex items-center gap-1 shadow-sm">
                                <span class="material-symbols-outlined text-[#39ff14]" style="font-size:11px" aria-hidden="true">check_circle</span> ${copy.solvedBadge}${scoreStr}
                            </span>`;
                    ctaText = copy.viewResultCta;
                } else if (todayStatus.status === 'partial') {
                    const scoreStr = (todayStatus.score !== undefined && todayStatus.maxScore !== undefined) ? ` (${todayStatus.score}/${todayStatus.maxScore})` : '';
                    badgeHtml = `
                            <span class="font-mono text-[10px] font-bold bg-amber-500/15 border border-amber-500/30 text-amber-400 px-3 py-1 rounded-full uppercase tracking-wider flex items-center gap-1 shadow-sm">
                                <span class="material-symbols-outlined text-amber-400" style="font-size:11px" aria-hidden="true">military_tech</span> ${copy.partialBadge}${scoreStr}
                            </span>`;
                    ctaText = copy.viewResultCta;
                } else if (todayStatus.status === 'loss') {
                    badgeHtml = `
                            <span class="font-mono text-[10px] font-bold bg-[#ff4d4d]/15 border border-[#ff4d4d]/30 text-[#ff4d4d] px-3 py-1 rounded-full uppercase tracking-wider flex items-center gap-1 shadow-sm">
                                <span class="material-symbols-outlined text-[#ff4d4d]" style="font-size:11px" aria-hidden="true">dangerous</span> ${copy.missedBadge}
                            </span>`;
                    ctaText = copy.viewResultCta;
                } else if (todayStatus.status === 'in_progress') {
                    badgeHtml = `
                            <span class="font-mono text-[10px] font-bold bg-orange-500/15 border border-orange-500/35 text-orange-400 px-3 py-1 rounded-full uppercase tracking-wider flex items-center gap-1 shadow-sm animate-pulse">
                                <span class="material-symbols-outlined text-orange-400" style="font-size:11px" aria-hidden="true">timelapse</span> ${copy.inProgressBadge}
                            </span>`;
                    ctaText = copy.continueCta;
                    ctaStyle = 'color:#fb923c;';
                }

                const card = document.createElement(isComingSoon ? 'div' : 'a');
                if (!isComingSoon) {
                    card.href = game.link;
                    if (typeof card.setAttribute === 'function') {
                        card.setAttribute('data-game-id', game.id);
                        card.setAttribute('data-card-status', todayStatus.status || 'unplayed');
                    }
                }
                card.className = `glass-card rounded-2xl p-6 flex flex-col justify-between min-h-[220px] ${isComingSoon ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer group'} block`;
                card.style.cssText = `--fa-accent-rgb:${rgb};`;
                if (isComingSoon) card.title = copy.comingSoonTitle;

                card.innerHTML = `
                        <div class="space-y-4">
                            <div class="flex items-center justify-between">
                                <span class="material-symbols-outlined text-4xl p-2 bg-black/30 rounded-xl" style="color:rgb(${rgb})" aria-hidden="true">${game.icon}</span>
                                <div class="flex items-center gap-2 flex-wrap justify-end">
                                    ${newBadgeHtml}
                                    ${badgeHtml}
                                </div>
                            </div>
                            <div class="space-y-1">
                                <h4 class="font-headline text-2xl uppercase italic tracking-wide ${isComingSoon ? '' : 'group-hover:transition-colors'}" style="color:rgb(${rgb})">${game.name}</h4>
                                <p class="text-on-surface-variant text-sm fa-wrap-card-copy">${game.description}</p>
                            </div>
                        </div>
                        <div class="flex items-center justify-between border-t border-white/5 pt-4 mt-4">
                            <div class="flex items-center gap-3">
                                <span class="text-xs font-mono uppercase tracking-wider font-bold" style="${ctaStyle}">${ctaText}</span>
                                ${stats.streak > 0 ? `<span class="text-[10px] font-mono text-on-surface-variant">${copy.streakText(stats.streak)}</span>` : ''}
                            </div>
                            <span class="material-symbols-outlined text-on-surface-variant ${isComingSoon ? '' : 'group-hover:translate-x-1 transition-transform'}" aria-hidden="true">${isComingSoon ? 'lock' : 'arrow_forward'}</span>
                        </div>
                    `;
                grid.appendChild(card);
            });
        } catch (renderError) {
            console.error(copy.renderErrorLog, renderError);
            grid.innerHTML = '';
            FALLBACK_GAMES.forEach(rawGame => {
                const game = localizeGame(rawGame, lang);
                const card = document.createElement('a');
                card.href = game.link;
                if (typeof card.setAttribute === 'function') {
                    card.setAttribute('data-game-id', game.id);
                    card.setAttribute('data-card-status', 'unplayed');
                }
                card.className = 'glass-card rounded-2xl p-6 flex flex-col justify-between min-h-[220px] cursor-pointer group block';
                card.innerHTML = `
                        <div class="space-y-4">
                            <span class="material-symbols-outlined text-4xl p-2 bg-black/30 rounded-xl text-accent" aria-hidden="true">${game.icon}</span>
                            <div>
                                <h4 class="font-headline text-2xl uppercase italic text-accent">${game.name}</h4>
                                <p class="text-on-surface-variant text-sm fa-wrap-card-copy">${game.description}</p>
                            </div>
                        </div>
                    `;
                grid.appendChild(card);
            });
        }

        // Delegated click listener for lobby game cards (consent-gated via FootyUI.trackEvent)
        grid._faLobbyLang = lang;
        if (!grid._faLobbyClickBound && typeof grid.addEventListener === 'function') {
            grid._faLobbyClickBound = true;
            grid.addEventListener('click', (event) => {
                let card = null;
                if (event && event.target) {
                    if (typeof event.target.closest === 'function') {
                        card = event.target.closest('a[data-game-id]');
                    } else if (
                        typeof event.target.getAttribute === 'function' &&
                        event.target.getAttribute('data-game-id') &&
                        String(event.target.tagName || '').toUpperCase() === 'A'
                    ) {
                        card = event.target;
                    }
                }
                if (!card || typeof card.getAttribute !== 'function') return;
                const toGame = card.getAttribute('data-game-id');
                if (!toGame) return;
                const cardStatus = card.getAttribute('data-card-status') || 'unplayed';
                if (typeof FootyUI !== 'undefined' && typeof FootyUI.trackEvent === 'function') {
                    FootyUI.trackEvent('lobby_game_click', {
                        to_game: toGame,
                        card_status: cardStatus,
                        locale: grid._faLobbyLang || lang
                    });
                }
            });
        }
    }

    function calculateGlobalStats() {
        let totalPlayed = 0, totalWins = 0, bestStreak = 0;

        // Scan all footy_v2_* keys in localStorage
        try {
            for (let i = 0; i < localStorage.length; i++) {
                const key = localStorage.key(i);
                if (!key?.startsWith('footy_v2_')) continue;
                const data = JSON.parse(localStorage.getItem(key) || '{}');
                totalPlayed += data.played    || 0;
                totalWins   += data.won       || 0;
                bestStreak   = Math.max(bestStreak, data.bestStreak || 0);
            }
        } catch (e) {
            console.error('Stats error:', e);
        }

        const playedEl = document.getElementById('global-played');
        const winsEl   = document.getElementById('global-wins');
        const streakEl = document.getElementById('global-streak');
        if (playedEl) playedEl.textContent = totalPlayed;
        if (winsEl)   winsEl.textContent   = totalWins;
        if (streakEl) streakEl.textContent = bestStreak;
    }

    function init(config) {
        const opts = config || {};
        const lang = opts.lang === 'es' ? 'es' : 'en';
        const gamesJsonUrl = opts.gamesJsonUrl || (lang === 'es' ? '../games.json' : 'games.json');
        const accentColor = opts.accentColor || '#39ff14';

        if (lang === 'es' && typeof FootyI18n !== 'undefined' && typeof FootyI18n.setLang === 'function') {
            FootyI18n.setLang('es');
        }
        if (typeof FootyUI !== 'undefined' && typeof FootyUI.initAccentColor === 'function') {
            FootyUI.initAccentColor(accentColor);
        }

        const startApp = async () => {
            await loadGames({ lang, gamesJsonUrl });
            calculateGlobalStats();
        };

        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', startApp);
        } else {
            startApp();
        }
    }

    global.FootyLobby = {
        init,
        loadGames,
        calculateGlobalStats,
        renderDailyProgressStrip,
        isNewGame: isNewGameFn,
        getPuzzleNum: getPuzzleNumFn,
        FALLBACK_GAMES,
        LOCALE_STRINGS
    };
})(typeof window !== 'undefined' ? window : globalThis);
