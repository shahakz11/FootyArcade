"""
test_spanish_localization.py — Verification Suite for Task #25
===============================================================
Validates:
1. footy-i18n.js existence and dictionary integrity.
2. footy-ui.js integration with FootyI18n.
3. Dual-locale compilation across all 6 live game modes in games/ and es/games/.
4. Spanish Hub (es/index.html) metadata, hreflang tags, and localized copy.
5. HTML asset depth, canonical URLs, and language switcher active states.
"""

import os
import sys
import json
import re
import html
import unittest
import subprocess

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

import fetch_daily


class TestSpanishLocalization(unittest.TestCase):
    def setUp(self):
        self.root_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        self.games_json_path = os.path.join(self.root_dir, "games.json")
        with open(self.games_json_path, encoding="utf-8") as f:
            self.games = json.load(f)
        self.live_games = [g for g in self.games if g.get("status") != "coming_soon"]

    def test_i18n_dictionary_completeness(self):
        """Verify footy-i18n.js contains matching keys between 'en' and 'es'."""
        i18n_path = os.path.join(self.root_dir, "games", "footy-i18n.js")
        self.assertTrue(os.path.exists(i18n_path), "games/footy-i18n.js must exist")

        # Run node script to test dictionary keys
        node_script = """
        const fs = require('fs');
        const path = require('path');
        const code = fs.readFileSync('games/footy-i18n.js', 'utf8');
        eval(code);
        const enKeys = Object.keys(FootyI18n.TRANSLATIONS.en);
        const esKeys = Object.keys(FootyI18n.TRANSLATIONS.es);

        const missingInEs = enKeys.filter(k => !(k in FootyI18n.TRANSLATIONS.es));
        const missingInEn = esKeys.filter(k => !(k in FootyI18n.TRANSLATIONS.en));

        console.log(JSON.stringify({
            enCount: enKeys.length,
            esCount: esKeys.length,
            missingInEs,
            missingInEn,
            sampleEs: FootyI18n.t('game_top_transfers', {}, 'es'),
            sampleEn: FootyI18n.t('game_top_transfers', {}, 'en')
        }));
        """
        res = subprocess.run(
            ["node", "-e", node_script], cwd=self.root_dir, capture_output=True, text=True
        )
        self.assertEqual(res.returncode, 0, f"Node i18n test failed: {res.stderr}")
        data = json.loads(res.stdout.strip())
        self.assertEqual(
            len(data["missingInEs"]), 0, f"Missing keys in ES dictionary: {data['missingInEs']}"
        )
        self.assertEqual(
            len(data["missingInEn"]), 0, f"Missing keys in EN dictionary: {data['missingInEn']}"
        )
        self.assertEqual(data["sampleEs"], "Top Fichajes")
        self.assertEqual(data["sampleEn"], "Top Transfers")

    def test_i18n_no_unused_translation_keys(self):
        """Verify every translation key in games/footy-i18n.js is referenced in repo files or matches the dynamic-prefix allowlist."""
        # Dynamic keys constructed at runtime in src/footy-ui/js/registry.js:
        #   g.nameKey = `game_${g.id}`;
        #   g.taglineKey = `tagline_${g.id}`;
        dynamic_key_prefixes = ("game_", "tagline_", "lobby_cat_", "backup_error_")

        node_script = """
        const fs = require('fs');
        const code = fs.readFileSync('games/footy-i18n.js', 'utf8');
        eval(code);
        const allKeys = Array.from(new Set([
            ...Object.keys(FootyI18n.TRANSLATIONS.en),
            ...Object.keys(FootyI18n.TRANSLATIONS.es),
        ])).sort();
        console.log(JSON.stringify(allKeys));
        """
        res = subprocess.run(
            ["node", "-e", node_script], cwd=self.root_dir, capture_output=True, text=True
        )
        self.assertEqual(res.returncode, 0, f"Node i18n dead-key loader failed: {res.stderr}")
        all_keys = json.loads(res.stdout.strip())

        unreferenced = {k for k in all_keys if not k.startswith(dynamic_key_prefixes)}

        excluded_dirs = {
            ".git",
            "node_modules",
            "dist",
            "__pycache__",
            "assets",
            "data",
            "reports",
        }
        excluded_files = {
            "games/footy-i18n.js",
            "games/footy-i18n.en.min.js",
            "games/footy-i18n.es.min.js",
        }
        scanned_extensions = {
            ".js",
            ".mjs",
            ".cjs",
            ".ts",
            ".tsx",
            ".jsx",
            ".html",
            ".htm",
            ".py",
        }

        for dirpath, dirnames, filenames in os.walk(self.root_dir):
            dirnames[:] = [d for d in dirnames if d not in excluded_dirs]
            if not unreferenced:
                break
            for fname in filenames:
                if not unreferenced:
                    break
                _, ext = os.path.splitext(fname)
                if ext.lower() not in scanned_extensions:
                    continue
                abs_path = os.path.join(dirpath, fname)
                rel_path = os.path.relpath(abs_path, self.root_dir).replace(os.sep, "/")
                if rel_path in excluded_files:
                    continue
                with open(abs_path, encoding="utf-8", errors="ignore") as fh:
                    content = fh.read()
                found = {k for k in unreferenced if k in content}
                if found:
                    unreferenced -= found

        # Singular pluralization keys (`<base>_one`) are resolved dynamically by
        # FootyI18n.trPlural(baseKey, count, ...); treat `<base>_one` as used
        # whenever `<base>` exists in the i18n catalog and is itself referenced.
        all_keys_set = set(all_keys)
        unreferenced = {
            k
            for k in unreferenced
            if not (k.endswith("_one") and k[:-4] in all_keys_set and k[:-4] not in unreferenced)
        }

        if unreferenced:
            unused_list = "\n".join(f"  - {key}" for key in sorted(unreferenced))
            self.fail(
                "Found unreferenced i18n translation key(s) in games/footy-i18n.js:\n"
                f"{unused_list}\n"
                "Remove unused entries from both 'en' and 'es' in games/footy-i18n.js "
                "(then run `npm run build:runtime`), or add the new dynamic prefix to "
                "`dynamic_key_prefixes` in test_i18n_no_unused_translation_keys if these keys "
                "are constructed dynamically."
            )

    def test_spanish_hub_index_html(self):
        """Verify es/index.html is valid Spanish landing page with SEO tags."""
        es_index = os.path.join(self.root_dir, "es", "index.html")
        self.assertTrue(os.path.exists(es_index), "es/index.html must exist")

        with open(es_index, encoding="utf-8") as f:
            content = f.read()

        self.assertIn('lang="es"', content)
        self.assertIn('<link rel="canonical" href="https://playmaker.best/es/"', content)
        self.assertIn('<link rel="alternate" hreflang="en" href="https://playmaker.best/"', content)
        self.assertIn(
            '<link rel="alternate" hreflang="es" href="https://playmaker.best/es/"', content
        )
        self.assertIn(
            '<link rel="alternate" hreflang="x-default" href="https://playmaker.best/"', content
        )
        self.assertIn("TRIVIA DE FÚTBOL", content)
        self.assertIn("SELECCIONA UN RETO", content)
        self.assertIn("TABLA DE POSICIONES", content)
        self.assertIn("footy-i18n.es.min.js", content)
        self.assertNotIn("footy-i18n.en.min.js", content)
        self.assertIn("footy-shell.min.js", content)

    def test_english_hub_hreflang_tags(self):
        """Verify index.html contains bidirectional hreflang links."""
        en_index = os.path.join(self.root_dir, "index.html")
        with open(en_index, encoding="utf-8") as f:
            content = f.read()

        self.assertIn('<link rel="alternate" hreflang="en" href="https://playmaker.best/"', content)
        self.assertIn(
            '<link rel="alternate" hreflang="es" href="https://playmaker.best/es/"', content
        )
        self.assertIn(
            '<link rel="alternate" hreflang="x-default" href="https://playmaker.best/"', content
        )
        self.assertIn('id="lang-switcher"', content)

    def test_all_live_games_dual_compilation(self):
        """Verify every live game exists in both games/ and es/games/ with matching puzzle IDs."""
        for game in self.live_games:
            gid = game["id"]
            en_file = os.path.join(self.root_dir, "games", f"{gid}.html")
            es_file = os.path.join(self.root_dir, "es", "games", f"{gid}.html")

            self.assertTrue(os.path.exists(en_file), f"English game file must exist: {en_file}")
            self.assertTrue(os.path.exists(es_file), f"Spanish game file must exist: {es_file}")

            with open(en_file, encoding="utf-8") as f:
                en_content = f.read()
            with open(es_file, encoding="utf-8") as f:
                es_content = f.read()

            # Verify HTML language tag
            self.assertIn('lang="en"', en_content, f"{en_file} must have lang=en")
            self.assertIn('lang="es"', es_content, f"{es_file} must have lang=es")

            # Verify canonical and alternate hreflang
            self.assertIn(
                f'<link rel="canonical" href="https://playmaker.best/games/{gid}.html"', en_content
            )
            self.assertIn(
                f'<link rel="canonical" href="https://playmaker.best/es/games/{gid}.html"',
                es_content,
            )
            self.assertIn(
                f'<link rel="alternate" hreflang="es" href="https://playmaker.best/es/games/{gid}.html"',
                en_content,
            )
            self.assertIn(
                f'<link rel="alternate" hreflang="es" href="https://playmaker.best/es/games/{gid}.html"',
                es_content,
            )

            # Verify relative asset depth in Spanish file (../../)
            self.assertIn('href="../../assets/', es_content)
            self.assertIn('src="../../assets/', es_content)
            self.assertIn('src="../games/footy-i18n.en.min.js', en_content)
            self.assertNotIn("footy-i18n.es.min.js", en_content)
            self.assertIn('href="../../games/footy-ui.min.css', es_content)
            self.assertIn('src="../../games/footy-i18n.es.min.js', es_content)
            self.assertNotIn("footy-i18n.en.min.js", es_content)
            self.assertIn('src="../../games/footy-ui.min.js', es_content)

            # Verify language switcher element
            self.assertIn('id="lang-switcher"', en_content)
            self.assertIn('id="lang-switcher"', es_content)

    def test_spanish_game_titles_and_branding(self):
        """Verify localized game titles in Spanish files."""
        title_map = {
            "top_transfers": "TOP FICHAJES",
            "transfer_destination": "DESTINO DE FICHAJE",
            "top_scorers": "MÁXIMOS GOLEADORES",
            "club_connect": "CONEXIÓN DE CLUBES",
            "player_chain": "CADENA DE JUGADORES",
            "passport_fc": "PASAPORTE FC",
            "linem_up": "ONCE INICIAL",
        }
        for gid, expected_title in title_map.items():
            es_file = os.path.join(self.root_dir, "es", "games", f"{gid}.html")
            with open(es_file, encoding="utf-8") as f:
                content = f.read()
            self.assertIn(
                f">{expected_title}<", content, f"{gid} must have Spanish title {expected_title}"
            )
            self.assertIn("FootyI18n.setLang('es')", content)

    def test_spanish_ui_elements_and_tables(self):
        """Verify comprehensive Spanish UI elements, table headers, and bottom sections."""
        # Check top_transfers
        tt_es = os.path.join(self.root_dir, "es", "games", "top_transfers.html")
        with open(tt_es, encoding="utf-8") as f:
            tt_content = f.read()
        self.assertIn(">Jugador<", tt_content)
        self.assertIn(">Coste<", tt_content)
        self.assertIn(">Acciones<", tt_content)
        self.assertIn("Vidas:", tt_content)
        self.assertIn("Adivinados:", tt_content)
        self.assertIn(">ADIVINAR<", tt_content)
        self.assertIn(">CÓMO JUGAR<", tt_content)
        self.assertIn('id="fa-game-suggestions"', tt_content)

        self.assertIn("Adivina los 10 fichajes récord", tt_content)
        self.assertIn("COMPARTIR", tt_content)
        self.assertIn("CERRAR", tt_content)

        # Check transfer_destination
        td_es = os.path.join(self.root_dir, "es", "games", "transfer_destination.html")
        with open(td_es, encoding="utf-8") as f:
            td_content = f.read()
        self.assertIn(">Reto de Trayectoria Deportiva<", td_content)
        self.assertIn("Jugador del Día", td_content)
        self.assertIn("Progreso:", td_content)
        self.assertIn(">ENVIAR<", td_content)
        self.assertIn("Escribe y selecciona el club...", td_content)
        self.assertIn(">CÓMO JUGAR<", td_content)
        self.assertIn('id="fa-game-suggestions"', td_content)
        self.assertIn("COMPARTIR", td_content)
        self.assertIn("CERRAR", td_content)

        # Check top_scorers
        ts_es = os.path.join(self.root_dir, "es", "games", "top_scorers.html")
        with open(ts_es, encoding="utf-8") as f:
            ts_content = f.read()
        self.assertIn(">Goles<", ts_content)
        self.assertIn(">Partidos<", ts_content)
        self.assertIn(">Nacionalidad<", ts_content)
        self.assertIn("top 10 de goleadores entre 2012/13 y 2025/26", ts_content)
        self.assertIn('id="fa-game-suggestions"', ts_content)

        # Check club_connect
        cc_es = os.path.join(self.root_dir, "es", "games", "club_connect.html")
        with open(cc_es, encoding="utf-8") as f:
            cc_content = f.read()
        self.assertIn("¿Qué Club Fichó a los 5 Jugadores?", cc_content)
        self.assertIn("Escribe el nombre del club...", cc_content)
        self.assertIn("EL CLUB MISTERIOSO", cc_content)
        self.assertIn("¡CONECTADO!", cc_content)
        self.assertIn('id="fa-game-suggestions"', cc_content)

        # Check player_chain
        pc_es = os.path.join(self.root_dir, "es", "games", "player_chain.html")
        with open(pc_es, encoding="utf-8") as f:
            pc_content = f.read()
        self.assertIn(">CADENA DE JUGADORES<", pc_content)
        self.assertIn("Jugador Misterioso del Día", pc_content)
        self.assertIn("Pista: Nacionalidad", pc_content)
        self.assertIn("Pista: Posición", pc_content)
        self.assertIn("Victoria Directa:", pc_content)
        self.assertIn("EL JUGADOR MISTERIOSO ERA", pc_content)
        self.assertIn("JUGADOR MISTERIOSO DEL DÍA", pc_content)
        self.assertIn("COMPLETADO", pc_content)
        self.assertIn("engines/player_chain.min.js?v=", pc_content)
        with open(
            os.path.join(self.root_dir, "src", "engines", "player_chain.js"), encoding="utf-8"
        ) as f:
            pc_engine = f.read()
        self.assertIn("pc_step_locked", pc_engine)
        self.assertIn("pc_your_pick", pc_engine)
        self.assertIn("pc_played_for", pc_engine)
        self.assertIn("pc_show_valid", pc_engine)
        with open(os.path.join(self.root_dir, "data", "i18n", "es.json"), encoding="utf-8") as f:
            es_runtime = json.load(f).get("runtime", {})
        self.assertIn("Tu elección:", es_runtime.get("pc_your_pick", ""))
        self.assertIn("Jugó en:", es_runtime.get("pc_played_for", ""))
        self.assertEqual(
            es_runtime.get("pc_show_valid"),
            "Mostrar los {count} futbolistas válidos",
        )
        self.assertIn('id="fa-game-suggestions"', pc_content)

        # Check passport_fc
        pfc_es = os.path.join(self.root_dir, "es", "games", "passport_fc.html")
        with open(pfc_es, encoding="utf-8") as f:
            pfc_content = f.read()
        self.assertIn(">PASAPORTE FC<", pfc_content)
        self.assertIn("Sella el Pasaporte del Club", pfc_content)
        self.assertIn("PASAPORTE DEL CLUB DE HOY", pfc_content)
        self.assertIn("engines/passport_fc.min.js?v=", pfc_content)
        with open(
            os.path.join(self.root_dir, "src", "engines", "passport_fc.js"), encoding="utf-8"
        ) as f:
            pfc_engine = f.read()
        self.assertIn("pf_stamp_title", pfc_engine)
        self.assertIn("passport_eligible_players", pfc_engine)
        self.assertIn("¿Qué es Pasaporte FC?", pfc_content)
        self.assertIn("Cobertura de la Base de Datos:", pfc_content)
        self.assertIn("Verificación VAR:", pfc_content)
        self.assertIn('id="fa-game-suggestions"', pfc_content)
        self.assertIn("Política de Privacidad", pfc_content)
        self.assertIn("Términos y Condiciones", pfc_content)
        self.assertIn("ADIVINAR", pfc_content)

    def test_i18n_accessible_attribute_keys_and_switcher(self):
        """Verify FootyI18n accessible-attribute keys and Spanish renderLanguageSwitcher output."""
        node_script = """
        const fs = require('fs');
        const code = fs.readFileSync('games/footy-i18n.js', 'utf8');
        eval(code);
        FootyI18n.setLang('es');
        const switcherEs = FootyI18n.renderLanguageSwitcher();
        console.log(JSON.stringify({
            feedback_email_placeholder: FootyI18n.t('feedback_email_placeholder', {}, 'es'),
            var_replay_alt: FootyI18n.t('var_replay_alt', {}, 'es'),
            pwa_close_label: FootyI18n.t('pwa_close_label', {}, 'es'),
            pwa_icon_alt: FootyI18n.t('pwa_icon_alt', {}, 'es'),
            pwa_install_label: FootyI18n.t('pwa_install_label', {}, 'es'),
            pwa_dismiss_label: FootyI18n.t('pwa_dismiss_label', {}, 'es'),
            switch_to_en_title: FootyI18n.t('switch_to_en_title', {}, 'es'),
            switch_to_es_title: FootyI18n.t('switch_to_es_title', {}, 'es'),
            card_hint_title: FootyI18n.t('card_hint_title', {}, 'es'),
            card_hint_aria: FootyI18n.t('card_hint_aria', { num: 3 }, 'es'),
            card_reveal_title: FootyI18n.t('card_reveal_title', {}, 'es'),
            card_reveal_aria: FootyI18n.t('card_reveal_aria', { num: 3 }, 'es'),
            slot_hint_title: FootyI18n.t('slot_hint_title', {}, 'es'),
            slot_hint_aria: FootyI18n.t('slot_hint_aria', {}, 'es'),
            switcherEs
        }));
        """
        res = subprocess.run(
            ["node", "-e", node_script], cwd=self.root_dir, capture_output=True, text=True
        )
        self.assertEqual(res.returncode, 0, f"Node accessible i18n test failed: {res.stderr}")
        data = json.loads(res.stdout.strip())

        self.assertEqual(data["feedback_email_placeholder"], "tu@correo.com")
        self.assertEqual(data["var_replay_alt"], "Repetición del VAR")
        self.assertEqual(data["pwa_close_label"], "Cerrar")
        self.assertEqual(data["pwa_icon_alt"], "Icono de Playmaker")
        self.assertEqual(data["pwa_install_label"], "Instalar aplicación")
        self.assertEqual(data["pwa_dismiss_label"], "Descartar aviso")
        self.assertEqual(data["switch_to_en_title"], "Cambiar a Inglés")
        self.assertEqual(data["switch_to_es_title"], "Cambiar a Español")
        self.assertIn("#3", data["card_hint_aria"])
        self.assertNotIn("Reveal", data["card_hint_aria"])
        self.assertIn("#3", data["card_reveal_aria"])
        self.assertNotIn("Reveal", data["card_reveal_aria"])
        self.assertIn('title="Cambiar a Inglés"', data["switcherEs"])
        self.assertIn('hreflang="en"', data["switcherEs"])
        self.assertIn('lang="en"', data["switcherEs"])

    def test_spanish_pages_zero_untranslated_accessible_attributes(self):
        """Verify all compiled es/**/*.html pages have zero untranslated English accessible attributes and Teammates runtime alt/title are localized."""
        forbidden_attributes = [
            'aria-label="PLAYMAKER Home"',
            'aria-label="Breadcrumb"',
            'aria-label="10-round progress"',
            'alt="Featured player portrait"',
            'alt="Mystery teammate portrait"',
            'aria-label="Back to game lobby"',
            'aria-label="Game Guide and More Challenges"',
            'aria-label="Playmaker on Instagram"',
            'aria-label="Playmaker on TikTok"',
            'aria-label="Playmaker on YouTube"',
            'aria-label="Close how to play"',
            'aria-label="Revealed player cards"',
            'aria-label="Teammate Clue Cards"',
            'aria-label="This &amp; That Answers Board"',
            'aria-label="This & That Answers Board"',
            'title="Switch to English"',
            'title="Play previous puzzle"',
            'title="Play newer puzzle"',
            'title="Reveal nationality & position hint"',
            'title="Reveal hint for this slot"',
            'alt="Giphy GIF"',
            'alt="Player celebration GIF"',
        ]

        es_root = os.path.join(self.root_dir, "es")
        pages = []
        for dirpath, _dirnames, filenames in os.walk(es_root):
            for fname in sorted(filenames):
                if fname.endswith(".html"):
                    pages.append(os.path.join(dirpath, fname))
        pages.sort()

        self.assertGreaterEqual(
            len(pages),
            102,
            f"Expected at least 102 compiled Spanish HTML pages under es/, found {len(pages)}",
        )

        expected_hub_pages = {
            os.path.join("es", "guias", "index.html"),
            os.path.join("es", "guias", "como-jugar", "index.html"),
            os.path.join("es", "guias", "juegos-wordle-futbol", "index.html"),
            os.path.join("es", "guias", "verificacion-datos-fichajes", "index.html"),
            os.path.join("es", "ligas", "bundesliga", "index.html"),
            os.path.join("es", "ligas", "champions-league", "index.html"),
            os.path.join("es", "ligas", "la-liga", "index.html"),
            os.path.join("es", "ligas", "ligue-1", "index.html"),
            os.path.join("es", "ligas", "mundial", "index.html"),
            os.path.join("es", "ligas", "premier-league", "index.html"),
            os.path.join("es", "ligas", "serie-a", "index.html"),
            os.path.join("es", "trivia", "index.html"),
            os.path.join("es", "respuestas", "index.html"),
        }
        expected_teammates_pages = {
            os.path.join("es", "games", "teammates.html"),
            os.path.join("es", "games", "teammates_d1.html"),
            os.path.join("es", "games", "teammates_d2.html"),
        }

        rel_pages = set()
        for page_path in pages:
            with open(page_path, encoding="utf-8") as f:
                content = f.read()

            rel_path = os.path.relpath(page_path, self.root_dir)
            rel_pages.add(rel_path)

            for forbidden in forbidden_attributes:
                self.assertNotIn(
                    forbidden,
                    content,
                    f"{rel_path} still contains untranslated attribute: {forbidden}",
                )

            if rel_path != os.path.join("es", "offline.html"):
                self.assertIn(
                    'title="Cambiar a Inglés"',
                    content,
                    f"{rel_path} must localize English switcher tooltip",
                )
                self.assertIn(
                    'lang="en"',
                    content,
                    f"{rel_path} must mark English switcher text with lang='en'",
                )

            if rel_path in expected_hub_pages:
                self.assertIn(
                    'aria-label="Inicio de PLAYMAKER"',
                    content,
                    f"{rel_path} must localize header home aria-label",
                )
                self.assertIn(
                    'aria-label="Ruta de navegación"',
                    content,
                    f"{rel_path} must localize breadcrumb nav aria-label",
                )

            if rel_path in expected_teammates_pages:
                self.assertIn(
                    'alt="Retrato del jugador destacado"',
                    content,
                    f"{rel_path} must localize featured player portrait alt",
                )
                self.assertIn(
                    'aria-label="Progreso de 10 rondas"',
                    content,
                    f"{rel_path} must localize 10-round progress aria-label",
                )
                self.assertIn(
                    'alt="Retrato del compañero misterioso"',
                    content,
                    f"{rel_path} must localize mystery teammate portrait alt",
                )

        self.assertTrue(
            expected_hub_pages.issubset(rel_pages),
            f"Missing expected Spanish hub/guide/trivia/answers pages: {expected_hub_pages - rel_pages}",
        )
        self.assertTrue(
            expected_teammates_pages.issubset(rel_pages),
            f"Missing expected Spanish Teammates pages: {expected_teammates_pages - rel_pages}",
        )

        # Verify Teammates runtime JS assigns localized Spanish alt and progress titles in Node
        node_script = r"""
        const fs = require('fs');
        const vm = require('vm');

        function extractFn(src, fnName) {
            const marker = `function ${fnName}(`;
            const start = src.indexOf(marker);
            if (start === -1) throw new Error(`Missing ${marker}`);
            const openBrace = src.indexOf('{', start);
            let depth = 0;
            for (let i = openBrace; i < src.length; i++) {
                if (src[i] === '{') depth++;
                else if (src[i] === '}') {
                    depth--;
                    if (depth === 0) return src.slice(start, i + 1);
                }
            }
            throw new Error(`Unterminated ${marker}`);
        }

        function runCase(htmlPath, lang, pathname, withI18n) {
            const html = fs.readFileSync(htmlPath, 'utf8');
            if (!html.includes('engines/teammates.min.js?v=')) {
                throw new Error(`Missing versioned engines/teammates.min.js in ${htmlPath}`);
            }
            const engineSrc = fs.readFileSync('src/engines/teammates.js', 'utf8');
            const trMatch = engineSrc.match(/const tr = [\s\S]*?^\};/m);
            if (!trMatch) throw new Error('Missing const tr helper in src/engines/teammates.js');
            const fns = [
                trMatch[0],
                ...[
                    'formatPeakMillions',
                    'setPortraitWithFallback',
                    'renderProgressBar',
                    'renderState',
                ].map((name) => extractFn(engineSrc, name)),
            ].join('\n');

            const makeEl = (id) => ({
                id,
                alt: '',
                src: '',
                title: '',
                textContent: '',
                innerHTML: '',
                className: '',
                children: [],
                attrs: {},
                classList: { add() {}, remove() {} },
                appendChild(child) { this.children.push(child); },
                removeAttribute(k) { delete this.attrs[k]; this[k] = ''; },
                setAttribute(k, v) { this.attrs[k] = v; },
            });

            const elements = {};
            [
                'main-player-img',
                'main-player-img-fallback',
                'teammate-img',
                'teammate-img-fallback',
                'round-progress-bar',
                'current-round-num',
                'current-score-num',
                'active-round-card',
                'inline-summary-card',
                'round-tier-badge',
                'teammate-peak-badge',
                'hint-btn',
                'hint-panel',
                'hint-nat-btn',
                'teammate-nat-badge',
                'guess-input',
                'autocomplete-dropdown',
                'submit-guess-btn',
                'skip-round-btn',
                'round-feedback',
                'error-message',
            ].forEach((id) => { elements[id] = makeEl(id); });

            const sandbox = {
                console,
                document: {
                    documentElement: { lang },
                    getElementById: (id) => elements[id] || null,
                    createElement: () => makeEl('seg'),
                },
                location: { pathname },
                window: {},
                FootyUI: {
                    isSpanishLocale: () =>
                        (withI18n && lang === 'es') ||
                        lang === 'es' ||
                        pathname.includes('/es/'),
                },
                TOTAL_ROUNDS: 10,
                roundResults: [],
                savedResult: null,
                gameOver: false,
                currentRoundIdx: 0,
                newlySolvedRoundIdx: null,
                shouldAnimateActiveCard: false,
                activeCardRevealTimer: null,
                activeCardRevealHandler: null,
                currentRoundHintRevealed: false,
                currentRoundNatHintRevealed: false,
                activeGameData: {
                    teammates: Array.from({ length: 10 }, (_, idx) => ({
                        name: `Player ${idx + 1}`,
                        image_url: `https://example.com/p${idx + 1}.jpg`,
                        peak_value_eur: 50000000,
                        nationality: 'Spain',
                    })),
                },
                renderHintPanel() {},
                renderInlineSummary() {},
                renderRoundWrongGuesses() {},
                formatNationality: (n) => n,
            };
            sandbox.window = sandbox;
            vm.createContext(sandbox);

            const i18nCode = fs.readFileSync('games/footy-i18n.js', 'utf8');
            vm.runInContext(i18nCode, sandbox);
            sandbox.FootyI18n.setLang(lang);
            if (!withI18n) {
                sandbox.FootyI18n.TRANSLATIONS.en = {};
                sandbox.FootyI18n.TRANSLATIONS.es = {};
            }

            vm.runInContext(fns, sandbox);

            sandbox.setPortraitWithFallback('main-player-img', 'main-player-img-fallback', 'https://example.com/star.jpg', '');
            const fallbackAlt = elements['main-player-img'].alt;

            sandbox.currentRoundIdx = 0;
            sandbox.renderState();
            const round1Alt = elements['teammate-img'].alt;
            const round1Title = elements['round-progress-bar'].children[0].title;

            sandbox.currentRoundIdx = 2;
            sandbox.renderState();
            const round3Alt = elements['teammate-img'].alt;
            const round3Title = elements['round-progress-bar'].children[2].title;

            return { fallbackAlt, round1Alt, round3Alt, round1Title, round3Title };
        }

        console.log(JSON.stringify({
            esWithI18n: runCase('es/games/teammates.html', 'es', '/es/games/teammates.html', true),
            enWithI18n: runCase('games/teammates.html', 'en', '/games/teammates.html', true),
        }));
        """
        res = subprocess.run(
            ["node", "-e", node_script], cwd=self.root_dir, capture_output=True, text=True
        )
        self.assertEqual(res.returncode, 0, f"Node Teammates runtime alt test failed: {res.stderr}")
        runtime = json.loads(res.stdout.strip())

        self.assertEqual(runtime["esWithI18n"]["fallbackAlt"], "Retrato del jugador")
        self.assertEqual(runtime["esWithI18n"]["round1Alt"], "Compañero #1")
        self.assertEqual(runtime["esWithI18n"]["round3Alt"], "Compañero #3")
        self.assertEqual(runtime["esWithI18n"]["round1Title"], "Ronda 1")
        self.assertEqual(runtime["esWithI18n"]["round3Title"], "Ronda 3")

        self.assertEqual(runtime["enWithI18n"]["fallbackAlt"], "Player portrait")
        self.assertEqual(runtime["enWithI18n"]["round1Alt"], "Teammate #1")
        self.assertEqual(runtime["enWithI18n"]["round3Alt"], "Teammate #3")
        self.assertEqual(runtime["enWithI18n"]["round1Title"], "Round 1")
        self.assertEqual(runtime["enWithI18n"]["round3Title"], "Round 3")

    def test_spanish_legal_links_point_to_localized_pages(self):
        """Verify about.html, privacy.html, and terms.html links on Spanish pages point to localized Spanish pages without English-only cues."""
        pages = [os.path.join(self.root_dir, "es", "index.html")] + [
            os.path.join(self.root_dir, "es", "games", f"{g['id']}.html") for g in self.live_games
        ]

        legal_link_re = re.compile(
            r'<a\b[^>]*href="([^"]*(?:about|privacy|terms)\.html)"[^>]*>.*?</a>',
            re.IGNORECASE | re.DOTALL,
        )

        checked_links = 0
        for page_path in pages:
            with open(page_path, encoding="utf-8") as f:
                content = f.read()
            rel_path = os.path.relpath(page_path, self.root_dir)
            matches = list(legal_link_re.finditer(content))
            if rel_path == os.path.join("es", "index.html"):
                self.assertGreaterEqual(
                    len(matches), 3, "es/index.html must include about, privacy, and terms links"
                )
            for m in matches:
                anchor_html = m.group(0)
                href = m.group(1)
                checked_links += 1
                self.assertNotIn(
                    'hreflang="en"',
                    anchor_html,
                    f"{rel_path} Spanish legal link should not declare hreflang='en': {anchor_html}",
                )
                self.assertNotIn(
                    "(en inglés)",
                    anchor_html,
                    f"{rel_path} Spanish legal link should not include '(en inglés)' cue: {anchor_html}",
                )
                if rel_path == os.path.join("es", "index.html"):
                    self.assertFalse(
                        href.startswith("../"),
                        f"{rel_path} legal link should resolve inside /es/: {href}",
                    )
                else:
                    self.assertTrue(
                        href.startswith("../") and not href.startswith("../../"),
                        f"{rel_path} legal link should resolve to /es/: {href}",
                    )

        self.assertGreaterEqual(
            checked_links,
            33,
            "Expected about, privacy, and terms links on es/index.html and Spanish game footers",
        )

    def test_games_json_requires_non_empty_title_es(self):
        """Verify every live game in games.json defines a non-empty title_es string."""
        self.assertEqual(len(self.live_games), 13, "Expected 13 live games in games.json")
        for game in self.live_games:
            gid = game["id"]
            self.assertIn(
                "title_es", game, f"games.json entry '{gid}' is missing required 'title_es'"
            )
            self.assertIsInstance(
                game["title_es"], str, f"games.json entry '{gid}' title_es must be a string"
            )
            self.assertTrue(
                game["title_es"].strip(), f"games.json entry '{gid}' title_es must be non-empty"
            )

    def test_all_spanish_game_pages_and_archives_have_localized_titles(self):
        """Verify all es/games/*.html pages (today + _d1.._d7) match daily title_es or archive-prefixed title_es in title, og:title, and twitter:title."""
        title_re = re.compile(r"<title\b[^>]*>(.*?)</title>", re.IGNORECASE | re.DOTALL)
        meta_tag_re = re.compile(r"<meta\b[^>]*>", re.IGNORECASE)
        content_attr_re = re.compile(r'\bcontent\s*=\s*(["\'])(.*?)\1', re.IGNORECASE | re.DOTALL)
        puzzle_num_re = re.compile(r"\bconst\s+PUZZLE_NUMBER\s*=\s*(\d+)\s*;")

        checked_files = 0
        for game in self.live_games:
            gid = game["id"]
            base_title_es = game["title_es"].strip()
            max_back_days = game.get("maxBackDays", 7)

            # Extract the English template title to ensure it never leaks into Spanish builds
            template_path = os.path.join(
                self.root_dir, "templates", game.get("templateFile", f"{gid}_template.html")
            )
            with open(template_path, encoding="utf-8") as tf:
                template_html = tf.read()
            en_title_match = title_re.search(template_html)
            self.assertIsNotNone(en_title_match, f"Template {template_path} must contain <title>")
            en_template_title = html.unescape(en_title_match.group(1)).strip()

            for day_offset in range(max_back_days + 1):
                fname = f"{gid}.html" if day_offset == 0 else f"{gid}_d{day_offset}.html"
                es_path = os.path.join(self.root_dir, "es", "games", fname)
                if day_offset > 0 and not os.path.exists(es_path):
                    continue
                self.assertTrue(os.path.exists(es_path), f"Missing Spanish page: {es_path}")

                with open(es_path, encoding="utf-8") as f:
                    es_html = f.read()

                rel_path = os.path.relpath(es_path, self.root_dir)
                self.assertRegex(
                    es_html, r'<html\b[^>]*\blang="es"', f"{rel_path} must declare <html lang='es'>"
                )

                if day_offset == 0:
                    expected_title = base_title_es
                else:
                    pnum_match = puzzle_num_re.search(es_html)
                    self.assertIsNotNone(
                        pnum_match, f"{rel_path} is missing PUZZLE_NUMBER constant"
                    )
                    puzzle_num = int(pnum_match.group(1))
                    expected_title = f"Archivo #{puzzle_num} | {base_title_es}"

                title_match = title_re.search(es_html)
                self.assertIsNotNone(title_match, f"{rel_path} is missing <title>")
                actual_title = html.unescape(title_match.group(1)).strip()
                self.assertEqual(
                    actual_title,
                    expected_title,
                    f"{rel_path} <title> mismatch: got {actual_title!r}, expected {expected_title!r}",
                )
                self.assertNotEqual(
                    actual_title,
                    en_template_title,
                    f"{rel_path} <title> still matches untranslated English template title",
                )
                if day_offset > 0:
                    self.assertNotEqual(
                        actual_title,
                        base_title_es,
                        f"{rel_path} archive <title> must not duplicate today's daily title",
                    )

                og_title = None
                twitter_title = None
                for tag in meta_tag_re.findall(es_html):
                    if re.search(r'\bproperty\s*=\s*(["\'])og:title\1', tag, re.IGNORECASE):
                        cm = content_attr_re.search(tag)
                        if cm:
                            og_title = html.unescape(cm.group(2)).strip()
                    if re.search(r'\bname\s*=\s*(["\'])twitter:title\1', tag, re.IGNORECASE):
                        cm = content_attr_re.search(tag)
                        if cm:
                            twitter_title = html.unescape(cm.group(2)).strip()

                self.assertEqual(
                    og_title,
                    expected_title,
                    f"{rel_path} og:title mismatch: got {og_title!r}, expected {expected_title!r}",
                )
                self.assertEqual(
                    twitter_title,
                    expected_title,
                    f"{rel_path} twitter:title mismatch: got {twitter_title!r}, expected {expected_title!r}",
                )
                checked_files += 1

        self.assertGreaterEqual(
            checked_files,
            81,
            "Expected to verify at least 81 Spanish game pages (11 today + >=70 archives)",
        )

    def test_localize_for_spanish_title_rewriting_and_fail_fast(self):
        """Verify structural title rewriting handles drift/entities/escaping, archive prefixes, and fails fast on missing title_es or <title>."""
        sample_html = (
            '<!DOCTYPE html><html lang="en"><head>'
            "<title>Drifted &amp; Arbitrary English Title | Playmaker</title>"
            '<meta property="og:title" content="Totally Different OG &amp; Title"/>'
            '<meta content="Reversed Attr Twitter Title" name="twitter:title" />'
            "</head><body></body></html>"
        )
        cfg = {
            "id": "this_and_that",
            "title_es": 'Esto & Aquello — "Quiz" <Diario> | Playmaker',
            "note_es": "Nota",
        }
        result = fetch_daily.localize_for_spanish(
            sample_html, cfg, puzzle_num=1, is_back_in_time=False
        )
        self.assertIn(
            '<title>Esto &amp; Aquello — "Quiz" &lt;Diario&gt; | Playmaker</title>',
            result,
        )
        self.assertIn(
            'content="Esto &amp; Aquello — &quot;Quiz&quot; &lt;Diario&gt; | Playmaker"',
            result,
        )
        self.assertNotIn("Drifted", result)
        self.assertNotIn("Totally Different OG", result)
        self.assertNotIn("Reversed Attr Twitter Title", result)

        # Spanish archive page must prepend Archivo #<N> | with proper escaping
        es_archive_result = fetch_daily.localize_for_spanish(
            sample_html, cfg, puzzle_num=42, is_back_in_time=True
        )
        self.assertIn(
            '<title>Archivo #42 | Esto &amp; Aquello — "Quiz" &lt;Diario&gt; | Playmaker</title>',
            es_archive_result,
        )
        self.assertIn(
            'property="og:title" content="Archivo #42 | Esto &amp; Aquello — &quot;Quiz&quot; &lt;Diario&gt; | Playmaker"',
            es_archive_result,
        )
        self.assertIn(
            'content="Archivo #42 | Esto &amp; Aquello — &quot;Quiz&quot; &lt;Diario&gt; | Playmaker" name="twitter:title"',
            es_archive_result,
        )

        # English archive page via render_head_metadata_and_jsonld must prepend Archive #<N> |
        en_daily = fetch_daily.render_head_metadata_and_jsonld(
            sample_html,
            "this_and_that",
            lang="en",
            puzzle_num=42,
            day_offset=0,
            is_back_in_time=False,
        )
        self.assertIn(
            "<title>Football Grid Trivia Quiz - This &amp; That | Playmaker</title>",
            en_daily,
        )
        en_archive = fetch_daily.render_head_metadata_and_jsonld(
            sample_html,
            "this_and_that",
            lang="en",
            puzzle_num=42,
            day_offset=3,
            is_back_in_time=True,
        )
        self.assertIn(
            "<title>Archive #42 | Football Grid Trivia Quiz - This &amp; That | Playmaker</title>",
            en_archive,
        )
        self.assertIn(
            'property="og:title" content="Archive #42 | Football Grid Trivia Quiz - This &amp; That | Playmaker"',
            en_archive,
        )
        self.assertIn(
            'content="Archive #42 | Football Grid Trivia Quiz - This &amp; That | Playmaker" name="twitter:title"',
            en_archive,
        )

        # Direct helper checks
        self.assertEqual(
            fetch_daily.format_archive_title(
                "Base Title | Playmaker", lang="en", puzzle_num=7, day_offset=0
            ),
            "Base Title | Playmaker",
        )
        self.assertEqual(
            fetch_daily.format_archive_title(
                "Base Title | Playmaker", lang="en", puzzle_num=7, day_offset=2
            ),
            "Archive #7 | Base Title | Playmaker",
        )
        self.assertEqual(
            fetch_daily.format_archive_title(
                "Título Base | Playmaker", lang="es", puzzle_num=7, is_back_in_time=True
            ),
            "Archivo #7 | Título Base | Playmaker",
        )

        # Missing title_es must fail fast
        with self.assertRaises(ValueError):
            fetch_daily.localize_for_spanish(
                sample_html, {"id": "broken_game"}, puzzle_num=1, is_back_in_time=False
            )

        # Empty/whitespace title_es must fail fast
        with self.assertRaises(ValueError):
            fetch_daily.localize_for_spanish(
                sample_html,
                {"id": "broken_game", "title_es": "   "},
                puzzle_num=1,
                is_back_in_time=False,
            )

        # Missing <title> element must fail fast
        no_title_html = '<!DOCTYPE html><html lang="en"><head></head><body></body></html>'
        with self.assertRaises(ValueError):
            fetch_daily.localize_for_spanish(
                no_title_html,
                {"id": "this_and_that", "title_es": "Esto y Aquello | Playmaker"},
                puzzle_num=1,
                is_back_in_time=False,
            )

    def test_root_relative_sw_and_pwa_icon_paths(self):
        """Verify footy-ui.js registers /sw.js and loads /assets/favicon-192.png root-relatively."""
        ui_path = os.path.join(self.root_dir, "games", "footy-ui.js")
        with open(ui_path, encoding="utf-8") as f:
            content = f.read()

        self.assertIn("const swUrl = '/sw.js';", content)
        self.assertNotIn("../sw.js", content)
        self.assertNotIn("./sw.js", content)
        self.assertIn("const iconPath = '/assets/favicon-192.png';", content)
        self.assertNotIn("isGamesSubdir ? '../assets/favicon.png' : 'assets/favicon.png'", content)

    def test_detect_lang_is_url_authoritative_and_ignores_localstorage(self):
        """Verify FootyI18n.detectLang() derives language strictly from pathname and ignores localStorage."""
        node_script = """
        const fs = require('fs');
        const vm = require('vm');
        const code = fs.readFileSync('games/footy-i18n.js', 'utf8');

        function evalAtPath(pathname, storedLang) {
            const sandbox = {
                window: { location: { pathname, search: '', hash: '' } },
                localStorage: {
                    getItem: (k) => (k === 'playmaker_lang' ? storedLang : null),
                    setItem: () => {}
                }
            };
            sandbox.globalThis = sandbox;
            vm.runInNewContext(code, sandbox);
            return {
                lang: sandbox.window.FootyI18n.getLang(),
                gk: sandbox.window.FootyI18n.translateZone('GK'),
                def: sandbox.window.FootyI18n.translateZone('DEF'),
                mid: sandbox.window.FootyI18n.translateZone('MID'),
                fwd: sandbox.window.FootyI18n.translateZone('FWD'),
            };
        }

        console.log(JSON.stringify({
            enGameWithEsStorage: evalAtPath('/games/linem_up.html', 'es'),
            enRootWithEsStorage: evalAtPath('/', 'es'),
            esRootWithEnStorage: evalAtPath('/es/', 'en'),
            esBareWithEnStorage: evalAtPath('/es', 'en'),
            esGameWithEnStorage: evalAtPath('/es/games/linem_up.html', 'en'),
        }));
        """
        res = subprocess.run(
            ["node", "-e", node_script], cwd=self.root_dir, capture_output=True, text=True
        )
        self.assertEqual(res.returncode, 0, f"Node detectLang test failed: {res.stderr}")
        data = json.loads(res.stdout.strip())

        self.assertEqual(data["enGameWithEsStorage"]["lang"], "en")
        self.assertEqual(data["enRootWithEsStorage"]["lang"], "en")
        self.assertEqual(data["enGameWithEsStorage"]["gk"], "GK")
        self.assertEqual(data["enGameWithEsStorage"]["mid"], "MID")
        self.assertEqual(data["enGameWithEsStorage"]["fwd"], "FWD")

        self.assertEqual(data["esRootWithEnStorage"]["lang"], "es")
        self.assertEqual(data["esBareWithEnStorage"]["lang"], "es")
        self.assertEqual(data["esGameWithEnStorage"]["lang"], "es")
        self.assertEqual(data["esGameWithEnStorage"]["gk"], "POR")
        self.assertEqual(data["esGameWithEnStorage"]["def"], "DEF")
        self.assertEqual(data["esGameWithEnStorage"]["mid"], "MED")
        self.assertEqual(data["esGameWithEnStorage"]["fwd"], "DEL")

    def test_var_and_pwa_use_footy_i18n_keys(self):
        """Verify VAR modals and PWA install UI use FootyI18n.t() keys in games/footy-ui.js."""
        ui_path = os.path.join(self.root_dir, "games", "footy-ui.js")
        with open(ui_path, encoding="utf-8") as f:
            content = f.read()

        expected_keys = [
            "var_check_btn",
            "var_left_badge",
            "var_official_review",
            "var_check_in_progress",
            "var_status_connecting",
            "var_status_analyzing",
            "var_status_archive",
            "var_status_pending",
            "var_overruled_title",
            "var_unavailable_title",
            "var_decision_stands_title",
            "pwa_ios_title",
            "pwa_ios_desc",
            "pwa_ios_done",
            "pwa_banner_desc",
            "pwa_install_btn",
            "pwa_fallback_guidance",
        ]
        for key in expected_keys:
            self.assertIn(f"'{key}'", content, f"games/footy-ui.js must look up i18n key '{key}'")

    def test_spanish_confirm_prompts_localized(self):
        """Verify all Spanish games pass Spanish copy to FootyUI.confirm()."""
        forbidden_confirm_strings = [
            "Are you sure you want to give up and reveal all answers?",
            "Are you sure you want to give up and reveal the full career path?",
            "title: 'REVEAL STEP?'",
            "Are you sure you want to reveal the previous club for this step?",
            "Are you sure you want to give up and reveal the answer?",
            "cancelText:  'KEEP PLAYING'",
            "Are you sure you want to give up? The mystery player and full chain will be revealed.",
            "Are you sure you want to give up? The full ladder answers will be revealed.",
            "title: 'SKIP THIS STAMP?'",
            "Skip this nationality stamp and proceed to the next country?",
            "confirmText: 'SKIP STAMP'",
            "cancelText: 'KEEP TRYING'",
        ]
        target_games = [
            "top_scorers",
            "top_transfers",
            "transfer_destination",
            "club_connect",
            "player_chain",
            "passport_fc",
        ]
        for gid in target_games:
            es_path = os.path.join(self.root_dir, "es", "games", f"{gid}.html")
            with open(es_path, encoding="utf-8") as f:
                content = f.read()
            for forbidden in forbidden_confirm_strings:
                self.assertNotIn(
                    forbidden,
                    content,
                    f"es/games/{gid}.html still contains untranslated FootyUI.confirm() copy: {forbidden}",
                )

    def test_spanish_share_urls_point_to_es_games(self):
        """Verify Spanish games share https://playmaker.best/es/games/<id>.html URLs."""
        for gid in ["anyone_but", "passport_fc", "played_with", "player_chain"]:
            es_path = os.path.join(self.root_dir, "es", "games", f"{gid}.html")
            with open(es_path, encoding="utf-8") as f:
                content = f.read()
            self.assertIn(
                f"https://playmaker.best/es/games/{gid}.html",
                content,
                f"es/games/{gid}.html must include Spanish share URL",
            )
            # Ensure no non-hreflang English game URL remains in script body
            script_start = content.find("<script")
            self.assertNotEqual(script_start, -1)
            script_body = content[script_start:]
            self.assertNotIn(
                f"https://playmaker.best/games/{gid}.html",
                script_body,
                f"es/games/{gid}.html script still hardcodes English share URL",
            )

    def test_linem_up_and_this_and_that_spanish_wiring(self):
        """Verify es/games/linem_up.html and es/games/this_and_that.html localize controls, zones, and metadata."""
        lu_path = os.path.join(self.root_dir, "es", "games", "linem_up.html")
        with open(lu_path, encoding="utf-8") as f:
            lu_content = f.read()
        self.assertIn(">VIDAS</span>", lu_content)
        self.assertNotIn(">LIVES</span>", lu_content)
        self.assertIn("engines/linem_up.min.js?v=", lu_content)
        with open(
            os.path.join(self.root_dir, "src", "engines", "linem_up.js"), encoding="utf-8"
        ) as f:
            lu_engine = f.read()
        self.assertIn("FootyI18n.translateZone", lu_engine)
        self.assertIn("FootyI18n.translatePosition", lu_engine)
        self.assertIn("FootyI18n.translateNationality", lu_engine)
        self.assertIn("outcome_lineups_completed", lu_engine)

        footy_ui_path = os.path.join(self.root_dir, "games", "footy-ui.js")
        with open(footy_ui_path, encoding="utf-8") as f:
            footy_ui_content = f.read()
        self.assertIn("titulares acertados", footy_ui_content)

        tat_path = os.path.join(self.root_dir, "es", "games", "this_and_that.html")
        with open(tat_path, encoding="utf-8") as f:
            tat_content = f.read()
        self.assertIn("engines/this_and_that.min.js?v=", tat_content)
        with open(
            os.path.join(self.root_dir, "src", "engines", "this_and_that.js"), encoding="utf-8"
        ) as f:
            tat_engine = f.read()
        self.assertIn("eng_puzzle_past", tat_engine)
        with open(os.path.join(self.root_dir, "data", "i18n", "es.json"), encoding="utf-8") as f:
            es_runtime = json.load(f).get("runtime", {})
        self.assertIn("— ANTERIOR", es_runtime.get("eng_puzzle_past", ""))
        self.assertIn("FootyI18n.translateNationality", tat_engine)
        self.assertIn("FootyI18n.translatePosition", tat_engine)

    @staticmethod
    def _parse_head_meta_tags(html_content):
        head = re.split(r"</head>", html_content, maxsplit=1, flags=re.IGNORECASE)[0]
        title_match = re.search(
            r"<title\b[^>]*>(.*?)</title>", head, flags=re.IGNORECASE | re.DOTALL
        )
        title = html.unescape(title_match.group(1)).strip() if title_match else None

        meta_map = {}
        for tag in re.findall(r"<meta\b[^>]*>", head, flags=re.IGNORECASE):
            key_match = re.search(
                r'\b(?:name|property)\s*=\s*(["\'])(.*?)\1', tag, flags=re.IGNORECASE
            )
            val_match = re.search(
                r'\bcontent\s*=\s*(["\'])(.*?)\1', tag, flags=re.IGNORECASE | re.DOTALL
            )
            if key_match and val_match:
                meta_map[key_match.group(2).lower()] = html.unescape(val_match.group(2)).strip()

        ld_blocks = re.findall(
            r'<script\s+type=["\']application/ld\+json["\'][^>]*>([\s\S]*?)</script>',
            head,
            flags=re.IGNORECASE,
        )
        return title, meta_map, ld_blocks

    def test_seo_metadata_registry_completeness(self):
        """Verify data/seo_metadata.json defines complete en and es metadata and JSON-LD for all 10 live games."""
        registry_path = os.path.join(self.root_dir, "data", "seo_metadata.json")
        self.assertTrue(os.path.exists(registry_path), "data/seo_metadata.json must exist")
        with open(registry_path, encoding="utf-8") as f:
            registry = json.load(f)

        required_meta_keys = [
            "title",
            "description",
            "og_title",
            "og_description",
            "og_url",
            "og_locale",
            "og_locale_alternate",
            "og_image_alt",
            "twitter_title",
            "twitter_description",
            "twitter_image",
            "jsonld",
        ]
        required_jsonld_keys = [
            "video_game_name",
            "video_game_description",
            "genre",
            "breadcrumb_home",
            "breadcrumb_home_url",
            "breadcrumb_game",
            "howto_name",
            "howto_description",
            "howto_steps",
            "faqs",
        ]

        for game in self.live_games:
            gid = game["id"]
            self.assertIn(gid, registry, f"data/seo_metadata.json missing game '{gid}'")
            for lang in ("en", "es"):
                self.assertIn(
                    lang, registry[gid], f"data/seo_metadata.json '{gid}' missing '{lang}'"
                )
                entry = registry[gid][lang]
                for key in required_meta_keys:
                    self.assertIn(
                        key, entry, f"data/seo_metadata.json '{gid}.{lang}' missing '{key}'"
                    )
                ld = entry["jsonld"]
                for key in required_jsonld_keys:
                    self.assertIn(
                        key, ld, f"data/seo_metadata.json '{gid}.{lang}.jsonld' missing '{key}'"
                    )
                self.assertEqual(
                    len(ld["howto_steps"]), 3, f"{gid}.{lang} must define 3 HowTo steps"
                )
                expected_faq_count = 4 if game.get("supportsPassAndPlay") else 3
                self.assertEqual(
                    len(ld["faqs"]),
                    expected_faq_count,
                    f"{gid}.{lang} must define {expected_faq_count} FAQ entries",
                )

    def test_bilingual_head_metadata_and_jsonld_all_games_and_archives(self):
        """Verify all 10 EN and 10 ES game pages plus 7-day archives match data/seo_metadata.json with zero ES English bleed."""
        registry_path = os.path.join(self.root_dir, "data", "seo_metadata.json")
        with open(registry_path, encoding="utf-8") as f:
            registry = json.load(f)

        es_english_bleed_patterns = [
            r"\bDaily Football\b",
            r"\bFree daily\b",
            r"\bPlay free\b",
            r"\bEvery correct guess\b",
            r"\bSolve the full board\b",
            r"\bGuess the\b",
            r"\bHow to Play\b",
            r"\bWhat is\b",
            r"\bPlayers receive\b",
        ]

        puzzle_num_re = re.compile(r"\bconst\s+PUZZLE_NUMBER\s*=\s*(\d+)\s*;")
        checked_files = 0
        for game in self.live_games:
            gid = game["id"]
            max_back_days = game.get("maxBackDays", 7)
            for lang, base_dir in (
                ("en", os.path.join("games")),
                ("es", os.path.join("es", "games")),
            ):
                expected = registry[gid][lang]
                for day_offset in range(max_back_days + 1):
                    fname = f"{gid}.html" if day_offset == 0 else f"{gid}_d{day_offset}.html"
                    fpath = os.path.join(self.root_dir, base_dir, fname)
                    if day_offset > 0 and not os.path.exists(fpath):
                        continue
                    self.assertTrue(os.path.exists(fpath), f"Missing compiled page: {fpath}")
                    with open(fpath, encoding="utf-8") as f:
                        content = f.read()

                    rel_path = os.path.relpath(fpath, self.root_dir)
                    title, meta, ld_blocks = self._parse_head_meta_tags(content)

                    if day_offset == 0:
                        expected_title = expected["title"]
                        expected_og_title = expected["og_title"]
                        expected_twitter_title = expected["twitter_title"]
                    else:
                        pnum_match = puzzle_num_re.search(content)
                        self.assertIsNotNone(
                            pnum_match, f"{rel_path} is missing PUZZLE_NUMBER constant"
                        )
                        puzzle_num = int(pnum_match.group(1))
                        expected_title = fetch_daily.format_archive_title(
                            expected["title"],
                            lang=lang,
                            puzzle_num=puzzle_num,
                            day_offset=day_offset,
                        )
                        expected_og_title = fetch_daily.format_archive_title(
                            expected["og_title"],
                            lang=lang,
                            puzzle_num=puzzle_num,
                            day_offset=day_offset,
                        )
                        expected_twitter_title = fetch_daily.format_archive_title(
                            expected["twitter_title"],
                            lang=lang,
                            puzzle_num=puzzle_num,
                            day_offset=day_offset,
                        )
                        self.assertNotEqual(
                            title,
                            expected["title"],
                            f"{rel_path} archive <title> duplicates daily title",
                        )
                        self.assertNotEqual(
                            meta.get("og:title"),
                            expected["og_title"],
                            f"{rel_path} archive og:title duplicates daily title",
                        )
                        self.assertNotEqual(
                            meta.get("twitter:title"),
                            expected["twitter_title"],
                            f"{rel_path} archive twitter:title duplicates daily title",
                        )

                    self.assertEqual(title, expected_title, f"{rel_path} <title> mismatch")
                    self.assertEqual(
                        meta.get("description"),
                        expected["description"],
                        f"{rel_path} description mismatch",
                    )
                    self.assertEqual(
                        meta.get("og:title"), expected_og_title, f"{rel_path} og:title mismatch"
                    )
                    self.assertEqual(
                        meta.get("og:description"),
                        expected["og_description"],
                        f"{rel_path} og:description mismatch",
                    )
                    self.assertEqual(
                        meta.get("og:url"), expected["og_url"], f"{rel_path} og:url mismatch"
                    )
                    self.assertEqual(
                        meta.get("og:locale"),
                        expected["og_locale"],
                        f"{rel_path} og:locale mismatch",
                    )
                    alt_locales = re.findall(
                        r'<meta\s+property="og:locale:alternate"\s+content="([^"]+)"',
                        content,
                    )
                    expected_alts = (
                        [expected["og_locale_alternate"]]
                        if isinstance(expected["og_locale_alternate"], str)
                        else list(expected["og_locale_alternate"])
                    )
                    self.assertEqual(
                        alt_locales,
                        expected_alts,
                        f"{rel_path} og:locale:alternate mismatch",
                    )
                    self.assertEqual(
                        meta.get("og:image:alt"),
                        expected["og_image_alt"],
                        f"{rel_path} og:image:alt mismatch",
                    )
                    self.assertEqual(
                        meta.get("twitter:title"),
                        expected_twitter_title,
                        f"{rel_path} twitter:title mismatch",
                    )
                    self.assertEqual(
                        meta.get("twitter:description"),
                        expected["twitter_description"],
                        f"{rel_path} twitter:description mismatch",
                    )
                    self.assertEqual(
                        meta.get("twitter:image"),
                        expected["twitter_image"],
                        f"{rel_path} twitter:image mismatch",
                    )

                    self.assertEqual(
                        len(ld_blocks), 1, f"{rel_path} must have 1 JSON-LD script in <head>"
                    )
                    ld_data = json.loads(ld_blocks[0])
                    graph = ld_data.get("@graph", [])
                    by_type = {node.get("@type"): node for node in graph}
                    self.assertEqual(
                        set(by_type.keys()),
                        {
                            "Organization",
                            "WebSite",
                            "VideoGame",
                            "BreadcrumbList",
                            "HowTo",
                            "FAQPage",
                        },
                        f"{rel_path} JSON-LD @graph types mismatch",
                    )

                    vg = by_type["VideoGame"]
                    self.assertEqual(
                        vg.get("inLanguage"), lang, f"{rel_path} VideoGame.inLanguage mismatch"
                    )
                    self.assertEqual(
                        vg.get("url"), expected["og_url"], f"{rel_path} VideoGame.url mismatch"
                    )
                    self.assertEqual(
                        vg.get("genre"),
                        expected["jsonld"]["genre"],
                        f"{rel_path} VideoGame.genre mismatch",
                    )
                    self.assertTrue(
                        vg.get("isAccessibleForFree"),
                        f"{rel_path} VideoGame.isAccessibleForFree must be True",
                    )

                    bc = by_type["BreadcrumbList"]["itemListElement"]
                    self.assertEqual(
                        bc[0]["name"],
                        expected["jsonld"]["breadcrumb_home"],
                        f"{rel_path} Breadcrumb home mismatch",
                    )
                    self.assertEqual(
                        bc[1]["name"],
                        expected["jsonld"]["breadcrumb_game"],
                        f"{rel_path} Breadcrumb game mismatch",
                    )

                    self.assertEqual(
                        len(by_type["HowTo"].get("step", [])),
                        3,
                        f"{rel_path} HowTo must have 3 steps",
                    )
                    expected_faq_count = len(expected["jsonld"]["faqs"])
                    self.assertEqual(
                        len(by_type["FAQPage"].get("mainEntity", [])),
                        expected_faq_count,
                        f"{rel_path} FAQPage must have {expected_faq_count} FAQs",
                    )

                    if lang == "es":
                        es_head_text = "\n".join(
                            [
                                title or "",
                                meta.get("description", ""),
                                meta.get("og:title", ""),
                                meta.get("og:description", ""),
                                meta.get("og:image:alt", ""),
                                meta.get("twitter:title", ""),
                                meta.get("twitter:description", ""),
                                ld_blocks[0],
                            ]
                        )
                        for pat in es_english_bleed_patterns:
                            self.assertIsNone(
                                re.search(pat, es_head_text, flags=re.IGNORECASE),
                                f"{rel_path} Spanish head/JSON-LD matched English bleed pattern {pat!r}",
                            )

                    checked_files += 1

        self.assertGreaterEqual(
            checked_files,
            162,
            "Expected to verify at least 162 compiled EN/ES game and archive pages",
        )

    def test_static_pages_og_locale_and_social_tags(self):
        """Verify index.html, es/index.html, marketing.html, privacy.html, and terms.html declare og:locale and social tags."""
        expected_static = [
            ("index.html", "en_US", ["es_ES", "pt_BR"], True, "en"),
            (os.path.join("es", "index.html"), "es_ES", ["en_US", "pt_BR"], True, "es"),
            ("marketing.html", "en_US", ["es_ES", "pt_BR"], True, None),
            ("privacy.html", "en_US", ["es_ES", "pt_BR"], True, None),
            ("terms.html", "en_US", ["es_ES", "pt_BR"], True, None),
            (os.path.join("es", "about.html"), "es_ES", ["en_US", "pt_BR"], True, None),
            (os.path.join("es", "contact.html"), "es_ES", ["en_US", "pt_BR"], True, None),
            (os.path.join("es", "privacy.html"), "es_ES", ["en_US", "pt_BR"], True, None),
            (os.path.join("es", "report-bug.html"), "es_ES", ["en_US", "pt_BR"], True, None),
            (os.path.join("es", "terms.html"), "es_ES", ["en_US", "pt_BR"], True, None),
        ]
        for (
            rel_path,
            expected_locale,
            expected_alt,
            require_twitter_img,
            expected_ld_lang,
        ) in expected_static:
            fpath = os.path.join(self.root_dir, rel_path)
            with open(fpath, encoding="utf-8") as f:
                content = f.read()
            _, meta, ld_blocks = self._parse_head_meta_tags(content)
            self.assertEqual(
                meta.get("og:locale"), expected_locale, f"{rel_path} og:locale mismatch"
            )
            if expected_alt is not None:
                alt_locales = re.findall(
                    r'<meta\s+property="og:locale:alternate"\s+content="([^"]+)"',
                    content,
                )
                expected_list = (
                    [expected_alt] if isinstance(expected_alt, str) else list(expected_alt)
                )
                for req_alt in expected_list:
                    self.assertIn(
                        req_alt,
                        alt_locales,
                        f"{rel_path} og:locale:alternate missing {req_alt}: {alt_locales}",
                    )
            if require_twitter_img:
                expected_img = (
                    "https://playmaker.best/assets/og/default-es.png"
                    if expected_locale == "es_ES"
                    else "https://playmaker.best/assets/og/default-en.png"
                )
                self.assertEqual(
                    meta.get("twitter:image"),
                    expected_img,
                    f"{rel_path} missing or invalid twitter:image",
                )
            if expected_ld_lang is not None:
                self.assertEqual(len(ld_blocks), 1, f"{rel_path} must contain 1 JSON-LD script")
                ld_data = json.loads(ld_blocks[0])
                website = next(n for n in ld_data["@graph"] if n.get("@type") == "WebSite")
                self.assertEqual(
                    website.get("inLanguage"),
                    expected_ld_lang,
                    f"{rel_path} WebSite.inLanguage mismatch",
                )

    def test_body_replacements_do_not_corrupt_head_metadata(self):
        """Verify build-time {{t.key}} template rendering in localize_for_spanish localizes <body> without corrupting <head>."""
        sample_html = (
            '<!DOCTYPE html><html lang="en"><head>'
            "<title>This &amp; That — Daily Football Intersection Quiz | Playmaker</title>"
            '<meta name="description" content="Name all footballers who match BOTH statements simultaneously! Every correct guess reveals verified career records."/>'
            '<meta property="og:title" content="This &amp; That"/>'
            '<meta property="og:description" content="Name all footballers who match BOTH statements simultaneously! Play now!"/>'
            '<meta property="og:url" content="https://playmaker.best/games/this_and_that.html"/>'
            '<meta property="og:type" content="website"/>'
            '<meta property="og:image:alt" content="Playmaker — Daily Football Trivia"/>'
            '<meta name="twitter:title" content="This &amp; That"/>'
            '<meta name="twitter:description" content="Name all footballers who match BOTH statements simultaneously!"/>'
            '<meta name="twitter:image" content="https://playmaker.best/assets/social_share.png"/>'
            "</head><body><p>{{t.tpl_name_all_footballers_who_match_both_statem}}</p></body></html>"
        )
        result = fetch_daily.localize_for_spanish(
            sample_html, {"id": "this_and_that"}, puzzle_num=1, is_back_in_time=False
        )
        title, meta, _ = self._parse_head_meta_tags(result)
        self.assertEqual(title, "Quiz Cuadrícula de Fútbol - Esto y Aquello | Playmaker")
        self.assertEqual(
            meta.get("description"),
            "Juega gratis a nuestra Cuadrícula de Fútbol diaria. Nombra a todos los futbolistas que cumplen ambas condiciones con datos de Transfermarkt.",
        )
        self.assertNotIn("Every correct guess", meta.get("description", ""))
        self.assertIn(
            "¡Nombra a todos los futbolistas que cumplen AMBAS condiciones simultáneamente!",
            result.split("</head>")[1],
        )

    def test_zero_linem_up_leaks_on_spanish_pages(self):
        """Verify es/index.html and all 10 es/games/*.html localize linem_up as Once Inicial with zero Lin'em Up leaks."""
        es_pages = [os.path.join(self.root_dir, "es", "index.html")] + [
            os.path.join(self.root_dir, "es", "games", f"{g['id']}.html") for g in self.live_games
        ]
        for fpath in es_pages:
            rel = os.path.relpath(fpath, self.root_dir)
            with open(fpath, encoding="utf-8") as f:
                content = f.read()
            self.assertNotRegex(
                content,
                re.compile(r"lin'em up", re.IGNORECASE),
                f"{rel} must not contain untranslated 'Lin'em Up' string",
            )

        lu_es = os.path.join(self.root_dir, "es", "games", "linem_up.html")
        with open(lu_es, encoding="utf-8") as f:
            lu_content = f.read()
        self.assertIn("Once Inicial", lu_content)
        self.assertIn(">ONCE INICIAL<", lu_content)
        self.assertIn("Quiz Diario de Alineaciones Históricas de Fútbol", lu_content)

    def test_all_spanish_game_pages_zero_untranslated_ui_strings_and_localized_footer(self):
        """Verify all compiled es/games/*.html pages localize the footer and contain zero targeted English UI strings."""
        es_games_dir = os.path.join(self.root_dir, "es", "games")
        es_pages = sorted(
            os.path.join(es_games_dir, fname)
            for fname in os.listdir(es_games_dir)
            if fname.endswith(".html")
        )
        self.assertGreaterEqual(
            len(es_pages), 81, "Expected at least 81 compiled Spanish game pages"
        )

        forbidden_patterns = [
            (r"ALL RIGHTS RESERVED\.", "ALL RIGHTS RESERVED."),
            (r">\s*MATCH\s+COMPLETED\s*<", "MATCH COMPLETED heading"),
            (r">\s*THE\s+MYSTERY\s+PLAYER\s+WAS\s*<", "THE MYSTERY PLAYER WAS"),
            (r">\s*THE\s+PLAYER\s+WAS\s*<", "THE PLAYER WAS"),
            (r">\s*PUZZLE\s+COMPLETE!\s*<", "PUZZLE COMPLETE!"),
            (r">\s*CONNECTED!\s*<", "CONNECTED!"),
            (r">\s*LIVES\s*<", ">LIVES<"),
            (r'Solved:\s*<span id="found-count">', 'Solved: <span id="found-count">'),
            (r">\s*Solved\s*</span>", ">Solved</span>"),
            (r">\s*[0-3]/3\s+FOUND\s*<", "0/3..3/3 FOUND"),
            (r">\s*[0-3]\s+MISSING\s*<", "0..3 MISSING"),
            (r"Eligible Players", "Passport FC Eligible Players"),
            (
                r"View all \$\{canonicalPool\.length\} qualifying players",
                "Passport FC View all qualifying players",
            ),
            (
                r"Explore all eligible footballers who played for the anchor club for each nation\.",
                "Passport FC explore paragraph",
            ),
            (
                r"Explore the complete club chain and all eligible footballers for each step\.",
                "Player Chain explore paragraph",
            ),
            (r"Please select a valid footballer from the list\.", "Anyone But dropdown alert"),
            (r"Please select a footballer from the dropdown list\.", "Lin'em Up dropdown alert"),
            (
                r"Review all 22 starters from this historic clash below\.",
                "Lin'em Up review paragraph",
            ),
            (r"LINEUPS COMPLETED!", "LINEUPS COMPLETED!"),
            (r"MATCH COMPLETED", "MATCH COMPLETED"),
            (r">\s*TODAY'S STAR\s*<", "TODAY'S STAR"),
            (r"Difficulty: Easiest → Hardest", "Difficulty: Easiest -> Hardest"),
            (r">\s*Round 1/10\s*<", "Round 1/10"),
            (r">\s*Who is this teammate\?\s*<", "Who is this teammate?"),
            (r'placeholder="Type teammate\'s name\.\.\."', "Type teammate's name..."),
            (r'title="Skip this round"', "Skip this round"),
            (r">\s*ROUND BREAKDOWN\s*<", "ROUND BREAKDOWN"),
        ]
        compiled_patterns = [(re.compile(pat), label) for pat, label in forbidden_patterns]

        for page_path in es_pages:
            rel_path = os.path.relpath(page_path, self.root_dir)
            with open(page_path, encoding="utf-8") as f:
                content = f.read()

            self.assertIn(
                "PLAYMAKER &copy; 2026. TODOS LOS DERECHOS RESERVADOS.",
                content,
                f"{rel_path} must include localized Spanish copyright footer",
            )
            for rx, label in compiled_patterns:
                self.assertIsNone(
                    rx.search(content),
                    f"{rel_path} still contains untranslated English UI string ({label})",
                )

    def test_english_core_pages_es_switcher_declares_lang_es(self):
        """Verify index.html and all live English daily game pages declare lang='es' on the ES switcher anchor (WCAG H58)."""
        en_core_pages = [os.path.join(self.root_dir, "index.html")] + [
            os.path.join(self.root_dir, "games", f"{g['id']}.html") for g in self.live_games
        ]
        self.assertGreaterEqual(
            len(en_core_pages), 11, "Expected index.html plus all live English game pages"
        )

        switcher_re = re.compile(r'<div\b[^>]*id="lang-switcher"[^>]*>.*?</div>', re.DOTALL)
        es_anchor_re = re.compile(
            r'<a\b[^>]*href="/es/[^"]*"[^>]*\blang="es"[^>]*>ES</a>|<a\b[^>]*\blang="es"[^>]*href="/es/[^"]*"[^>]*>ES</a>',
            re.DOTALL,
        )

        for page_path in en_core_pages:
            rel_path = os.path.relpath(page_path, self.root_dir)
            with open(page_path, encoding="utf-8") as f:
                content = f.read()
            sw_match = switcher_re.search(content)
            self.assertIsNotNone(sw_match, f"{rel_path} is missing #lang-switcher")
            switcher_html = sw_match.group(0)
            self.assertIsNotNone(
                es_anchor_re.search(switcher_html),
                f"{rel_path} ES switcher link must declare lang='es': {switcher_html}",
            )

    def test_linem_up_runtime_outcome_i18n_keys(self):
        """Verify FootyI18n defines Lin'em Up outcome keys in EN/ES and linem_up_template.html uses FootyI18n.t()."""
        node_script = """
        const fs = require('fs');
        const code = fs.readFileSync('games/footy-i18n.js', 'utf8');
        eval(code);
        console.log(JSON.stringify({
            en_win: FootyI18n.t('outcome_lineups_completed', {}, 'en'),
            es_win: FootyI18n.t('outcome_lineups_completed', {}, 'es'),
            en_done: FootyI18n.t('outcome_match_completed', {}, 'en'),
            es_done: FootyI18n.t('outcome_match_completed', {}, 'es'),
            en_partial: FootyI18n.t('outcome_solid_effort', {}, 'en'),
            es_partial: FootyI18n.t('outcome_solid_effort', {}, 'es'),
        }));
        """
        res = subprocess.run(
            ["node", "-e", node_script], cwd=self.root_dir, capture_output=True, text=True
        )
        self.assertEqual(res.returncode, 0, f"Node i18n outcome keys test failed: {res.stderr}")
        data = json.loads(res.stdout.strip())
        self.assertEqual(data["en_win"], "LINEUPS COMPLETED!")
        self.assertEqual(data["es_win"], "¡LÍNEAS COMPLETAS!")
        self.assertEqual(data["en_done"], "MATCH COMPLETED")
        self.assertEqual(data["es_done"], "PARTIDO FINALIZADO")
        self.assertEqual(data["en_partial"], "SOLID EFFORT!")
        self.assertEqual(data["es_partial"], "¡BUEN INTENTO!")

        tpl_path = os.path.join(self.root_dir, "src", "engines", "linem_up.js")
        with open(tpl_path, encoding="utf-8") as f:
            tpl = f.read()
        self.assertIn("FootyI18n.t('outcome_lineups_completed')", tpl)
        self.assertIn("FootyI18n.t('outcome_match_completed')", tpl)

    def test_cookie_consent_banner_root_absolute_legal_links_across_nested_spanish_hubs_and_guides(
        self,
    ):
        """Execute FootyConsent.showBanner across /es/, /es/games/, all six nested Spanish league/guide hubs, and English routes."""
        node_script = r"""
        const fs = require('fs');
        const vm = require('vm');
        const i18nCode = fs.readFileSync('games/footy-i18n.js', 'utf8');
        const uiCode = fs.readFileSync('games/footy-ui.js', 'utf8');

        function createEl(tag, id = '') {
            return {
                tagName: tag.toUpperCase(),
                id,
                className: '',
                innerHTML: '',
                style: {},
                dataset: {},
                attributes: {},
                children: [],
                classList: { add() {}, remove() {}, contains() { return false; } },
                appendChild(c) { this.children.push(c); return c; },
                getAttribute(n) { return this.attributes[n] || null; },
                setAttribute(n, v) { this.attributes[n] = v; },
                querySelector() { return createEl('div'); },
                querySelectorAll() { return []; },
                addEventListener() {},
                removeEventListener() {},
                remove() {},
                focus() {},
                scrollIntoView() {},
                getBoundingClientRect() { return { height: 64 }; },
            };
        }

        function renderBanner(pathname) {
            const bodyChildren = [];
            const mockDoc = {
                readyState: 'complete',
                documentElement: {
                    lang: (pathname === '/es' || pathname.startsWith('/es/')) ? 'es' : 'en',
                    style: { setProperty() {} },
                },
                head: { appendChild() {} },
                body: {
                    children: bodyChildren,
                    classList: { add() {}, remove() {} },
                    appendChild(el) { bodyChildren.push(el); return el; },
                },
                createElement: (tag) => createEl(tag),
                getElementById: (id) => bodyChildren.find(el => el.id === id) || null,
                querySelector: () => null,
                querySelectorAll: () => [],
                addEventListener: () => {},
            };
            const mockWin = {
                location: { pathname, hostname: 'playmaker.best', href: `https://playmaker.best${pathname}`, search: '', hash: '' },
                document: mockDoc,
                addEventListener: () => {},
                removeEventListener: () => {},
                gtag: () => {},
                fetch: () => Promise.resolve({ ok: true, text: () => Promise.resolve('{}'), json: () => Promise.resolve({}) }),
            };
            const sandbox = {
                window: mockWin,
                document: mockDoc,
                localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
                sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
                navigator: { language: 'es-ES', userAgent: 'node-test' },
                dataLayer: [],
                gtag: () => {},
                fetch: mockWin.fetch,
                console,
                setTimeout,
                clearTimeout,
            };
            sandbox.globalThis = sandbox;
            sandbox.self = mockWin;
            vm.runInNewContext(i18nCode, sandbox);
            sandbox.FootyI18n = mockWin.FootyI18n;
            vm.runInNewContext(uiCode, sandbox);
            mockWin.FootyUI.FootyConsent.showBanner();
            const banner = mockDoc.getElementById('fa-cookie-consent-banner');
            return banner ? banner.innerHTML : '';
        }

        const routes = [
            '/es/',
            '/es/games/linem_up.html',
            '/es/ligas/champions-league/',
            '/es/ligas/la-liga/',
            '/es/ligas/premier-league/',
            '/es/ligas/serie-a/',
            '/es/guias/como-jugar/',
            '/es/guias/juegos-wordle-futbol/',
            '/',
            '/games/linem_up.html',
            '/leagues/la-liga/',
            '/guides/how-to-play/',
        ];
        const out = {};
        for (const r of routes) {
            out[r] = renderBanner(r);
        }
        console.log(JSON.stringify(out));
        """
        res = subprocess.run(
            ["node", "-e", node_script], cwd=self.root_dir, capture_output=True, text=True
        )
        self.assertEqual(
            res.returncode, 0, f"Node FootyConsent.showBanner test failed: {res.stderr}"
        )
        rendered = json.loads(res.stdout.strip())

        es_routes = [
            "/es/",
            "/es/games/linem_up.html",
            "/es/ligas/champions-league/",
            "/es/ligas/la-liga/",
            "/es/ligas/premier-league/",
            "/es/ligas/serie-a/",
            "/es/guias/como-jugar/",
            "/es/guias/juegos-wordle-futbol/",
        ]
        en_routes = [
            "/",
            "/games/linem_up.html",
            "/leagues/la-liga/",
            "/guides/how-to-play/",
        ]
        for route in es_routes:
            html_out = rendered[route]
            self.assertIn(
                'href="/es/privacy.html"', html_out, f"{route} banner must link to /es/privacy.html"
            )
            self.assertIn(
                'href="/es/terms.html"', html_out, f"{route} banner must link to /es/terms.html"
            )
            self.assertNotIn(
                'href="../', html_out, f"{route} banner must not emit relative parent legal paths"
            )

        for route in en_routes:
            html_out = rendered[route]
            self.assertIn(
                'href="/privacy.html"', html_out, f"{route} banner must link to /privacy.html"
            )
            self.assertIn(
                'href="/terms.html"', html_out, f"{route} banner must link to /terms.html"
            )
            self.assertNotIn(
                'href="../', html_out, f"{route} banner must not emit relative parent legal paths"
            )

    def test_passport_fc_summary_breakdown_i18n_keys(self):
        """Verify FootyI18n defines EN/ES keys for Passport FC summary breakdown cards and difficulty tiers."""
        node_script = """
        const fs = require('fs');
        const code = fs.readFileSync('games/footy-i18n.js', 'utf8');
        eval(code);
        const keys = [
            ['passport_eligible_players', { count: 12 }],
            ['passport_solved_player', { player: 'Pedri' }],
            ['passport_skipped', {}],
            ['passport_unfinished', {}],
            ['passport_view_all_qualifying', { count: 12 }],
            ['passport_difficulty_easy', {}],
            ['passport_difficulty_medium', {}],
            ['passport_difficulty_hard', {}],
            ['passport_difficulty_unicorn', {}],
        ];
        const out = { en: {}, es: {} };
        for (const [k, params] of keys) {
            out.en[k] = FootyI18n.t(k, params, 'en');
            out.es[k] = FootyI18n.t(k, params, 'es');
        }
        console.log(JSON.stringify(out));
        """
        res = subprocess.run(
            ["node", "-e", node_script], cwd=self.root_dir, capture_output=True, text=True
        )
        self.assertEqual(res.returncode, 0, f"Node Passport FC i18n test failed: {res.stderr}")
        data = json.loads(res.stdout.strip())
        self.assertEqual(data["en"]["passport_eligible_players"], "12 Eligible Players")
        self.assertEqual(data["es"]["passport_eligible_players"], "12 Jugadores Válidos")
        self.assertEqual(data["en"]["passport_solved_player"], "Solved: Pedri")
        self.assertEqual(data["es"]["passport_solved_player"], "Acertado: Pedri")
        self.assertEqual(data["en"]["passport_skipped"], "Skipped")
        self.assertEqual(data["es"]["passport_skipped"], "Saltado")
        self.assertEqual(data["en"]["passport_unfinished"], "Unfinished")
        self.assertEqual(data["es"]["passport_unfinished"], "Sin completar")
        self.assertEqual(
            data["en"]["passport_view_all_qualifying"], "View all 12 qualifying players"
        )
        self.assertEqual(data["es"]["passport_view_all_qualifying"], "Ver los 12 jugadores válidos")
        self.assertEqual(data["en"]["passport_difficulty_easy"], "Easy")
        self.assertEqual(data["es"]["passport_difficulty_easy"], "Fácil")
        self.assertEqual(data["en"]["passport_difficulty_medium"], "Medium")
        self.assertEqual(data["es"]["passport_difficulty_medium"], "Medio")
        self.assertEqual(data["en"]["passport_difficulty_hard"], "Hard")
        self.assertEqual(data["es"]["passport_difficulty_hard"], "Difícil")
        self.assertEqual(data["en"]["passport_difficulty_unicorn"], "The Unicorn")
        self.assertEqual(data["es"]["passport_difficulty_unicorn"], "El Unicornio")

        tpl_path = os.path.join(self.root_dir, "src", "engines", "passport_fc.js")
        with open(tpl_path, encoding="utf-8") as f:
            tpl = f.read()
        for key in [
            "passport_eligible_players",
            "passport_solved_player",
            "passport_skipped",
            "passport_unfinished",
            "passport_view_all_qualifying",
            "passport_difficulty_easy",
            "passport_difficulty_unicorn",
        ]:
            self.assertIn(key, tpl, f"src/engines/passport_fc.js must reference {key}")

    def test_localize_for_spanish_does_not_corrupt_script_identifiers(self):
        """Verify build-time {{t.key}} template rendering in localize_for_spanish never mutates JavaScript keys inside <script> blocks."""
        sample_html = (
            '<!DOCTYPE html><html lang="en"><head>'
            "<title>Transfer Destination | Playmaker</title>"
            "</head><body>"
            "<div>{{t.tpl_lives}}5</div>"
            "<div>{{t.tpl_step}} 1</div>"
            "<script>"
            "const state = { activeStep: activeStep, initialLives: INITIAL_LIVES, Step: 1, Lives: 5 };"
            "const label = `PUZZLE #${puzzleNum} — PAST`;"
            "</script>"
            "</body></html>"
        )
        cfg = {
            "id": "transfer_destination",
            "title_es": "Destino de Fichaje | Playmaker",
            "note_es": "Nota",
        }
        result = fetch_daily.localize_for_spanish(
            sample_html, cfg, puzzle_num=1, is_back_in_time=False
        )
        body = result.split("</head>", 1)[1]
        script_match = re.search(r"<script\b[^>]*>([\s\S]*?)</script>", body, flags=re.IGNORECASE)
        self.assertIsNotNone(script_match, "Expected <script> block in localized output")
        script_text = script_match.group(1)
        non_script_html = re.sub(r"<script\b[^>]*>[\s\S]*?</script>", "", body, flags=re.IGNORECASE)

        # HTML template tokens are rendered outside <script>
        self.assertIn("<div>Vidas:&nbsp;5</div>", non_script_html)
        self.assertIn("<div>Paso: 1</div>", non_script_html)

        # JS object keys remain intact inside <script>
        self.assertIn("activeStep: activeStep", script_text)
        self.assertIn("initialLives: INITIAL_LIVES", script_text)
        self.assertIn("Step: 1", script_text)
        self.assertIn("Lives: 5", script_text)
        self.assertNotIn("activePaso:", script_text)
        self.assertNotIn("initialVidas:", script_text)

        # <script> blocks are never mutated by localize_for_spanish (runtime i18n uses FootyI18n.t)
        self.assertEqual(
            script_text,
            "const state = { activeStep: activeStep, initialLives: INITIAL_LIVES, Step: 1, Lives: 5 };"
            "const label = `PUZZLE #${puzzleNum} — PAST`;",
        )

    def test_compiled_spanish_scripts_zero_corrupted_keys_or_leaked_modal_toast_copy(self):
        """Verify all compiled es/games/*.html <script> blocks have zero corrupted JS keys and zero leaked English modal/toast strings."""
        es_games_dir = os.path.join(self.root_dir, "es", "games")
        es_pages = sorted(
            os.path.join(es_games_dir, fname)
            for fname in os.listdir(es_games_dir)
            if fname.endswith(".html")
        )
        self.assertGreaterEqual(
            len(es_pages), 81, "Expected at least 81 compiled Spanish game pages"
        )

        script_re = re.compile(r"<script\b[^>]*>([\s\S]*?)</script>", re.IGNORECASE)
        corrupted_key_re = re.compile(
            r"\b[A-Za-z_][A-Za-z0-9_]*(?:Paso|Vidas|Adivinados|Progreso|Sello)\s*:"
        )
        forbidden_script_strings = [
            "activePaso:",
            "initialVidas:",
            "'MASTERMIND'",
            "'GOLDEN BOOT'",
            "'GAME OVER'",
            "'CAREER SOLVED!'",
            "'CAREER SURVIVED!'",
            "'You have already completed this puzzle.'",
            "You already played this puzzle. Final score:",
            "out of ${total} record transfers.",
            "out of ${total} top scorers.",
            "title: 'STEP SOLVED!'",
            "title: 'WRONG GUESS'",
            "VAR Overruled: Step",
            "Skipped Step ${currStep.step_number}",
            "Could not verify player — connection issue",
            "Could not verify club — connection issue",
        ]

        td_pages_checked = 0
        for page_path in es_pages:
            rel_path = os.path.relpath(page_path, self.root_dir)
            with open(page_path, encoding="utf-8") as f:
                content = f.read()

            scripts = script_re.findall(content)
            joined_scripts = "\n".join(scripts)

            bad_key = corrupted_key_re.search(joined_scripts)
            self.assertIsNone(
                bad_key,
                f"{rel_path} contains corrupted localized JS object key: {bad_key.group(0) if bad_key else ''}",
            )

            for needle in forbidden_script_strings:
                self.assertNotIn(
                    needle,
                    joined_scripts,
                    f"{rel_path} <script> still contains untranslated/corrupted string: {needle}",
                )

            fname = os.path.basename(page_path)
            if fname == "transfer_destination.html" or re.fullmatch(
                r"transfer_destination_d\d+\.html", fname
            ):
                self.assertIn(
                    f"engines/transfer_destination.min.js?v={fetch_daily.ASSET_VERSION}",
                    content,
                    f"{rel_path} must load versioned engines/transfer_destination.min.js",
                )
                td_pages_checked += 1

        with open(
            os.path.join(self.root_dir, "src", "engines", "transfer_destination.js"),
            encoding="utf-8",
        ) as f:
            td_engine = f.read()
        self.assertIn(
            "activeStep: activeStep",
            td_engine,
            "src/engines/transfer_destination.js must preserve activeStep: activeStep in saveCurrentProgress()",
        )

        self.assertGreaterEqual(
            td_pages_checked,
            8,
            "Expected to verify transfer_destination.html and all 7 archive pages",
        )

    def test_all_nine_player_search_modes_use_localized_spanish_badges(self):
        """Verify all 9 player-search modes use FootyUI's localized player badge formatter and render Spanish labels via FootyI18n."""
        player_engines = [
            os.path.join(self.root_dir, "games", "footy-top10-engine.js"),
            os.path.join(self.root_dir, "src", "engines", "played_with.js"),
            os.path.join(self.root_dir, "src", "engines", "teammates.js"),
            os.path.join(self.root_dir, "src", "engines", "player_chain.js"),
            os.path.join(self.root_dir, "src", "engines", "this_and_that.js"),
            os.path.join(self.root_dir, "src", "engines", "anyone_but.js"),
            os.path.join(self.root_dir, "src", "engines", "linem_up.js"),
            os.path.join(self.root_dir, "src", "engines", "passport_fc.js"),
        ]
        for engine_path in player_engines:
            with open(engine_path, encoding="utf-8") as f:
                code = f.read()
            dd_idx = code.find("new FootyUI.FootyDropdown(")
            self.assertGreater(dd_idx, -1, f"{engine_path} must instantiate FootyUI.FootyDropdown")
            snippet = code[dd_idx : dd_idx + 600]
            self.assertIn(
                "catalogType: 'players'",
                snippet,
                f"{engine_path} must set catalogType: 'players' on FootyDropdown",
            )
            self.assertNotIn(
                "badgeFn:",
                snippet,
                f"{engine_path} should rely on FootyUI's shared localized player badge formatter instead of an inline badgeFn",
            )

        # Verify runtime FootyUI.formatPlayerBadge translates mapped nationalities and positions in Spanish
        node_script = """
        const fs = require('fs');
        const vm = require('vm');
        const assert = require('assert');
        const sandbox = {
          window: {
            location: { href: 'https://playmaker.best/es/games/top_scorers.html', pathname: '/es/games/top_scorers.html', hostname: 'playmaker.best', search: '' },
            addEventListener() {},
            removeEventListener() {},
            matchMedia: () => ({ matches: false }),
          },
          document: {
            readyState: 'loading',
            documentElement: { lang: 'es', style: { setProperty() {} } },
            body: { appendChild() {}, classList: { add() {}, remove() {} } },
            scripts: [],
            getElementById: () => null,
            querySelector: () => null,
            querySelectorAll: () => [],
            addEventListener() {},
            removeEventListener() {},
          },
          localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
          sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
          console,
          setTimeout,
          clearTimeout,
        };
        sandbox.location = sandbox.window.location;
        sandbox.window.document = sandbox.document;
        sandbox.window.localStorage = sandbox.localStorage;
        sandbox.window.sessionStorage = sandbox.sessionStorage;
        vm.createContext(sandbox);
        vm.runInContext(fs.readFileSync('games/footy-i18n.js', 'utf8'), sandbox);
        sandbox.FootyI18n = sandbox.window.FootyI18n;
        sandbox.FootyI18n.setLang('es');
        vm.runInContext(fs.readFileSync('games/footy-ui.js', 'utf8'), sandbox);
        const fmt = sandbox.window.FootyUI.formatPlayerBadge;
        assert.strictEqual(fmt({ Name: 'Rodri', Nationality: 'Spain', Position: 'Midfield' }), 'España · Centrocampista');
        assert.strictEqual(fmt({ Name: 'Luis Suárez', Nationality: 'Uruguay', Position: 'Attack' }), 'Uruguay · Delantero');
        assert.strictEqual(fmt({ Name: 'Virgil van Dijk', Nationality: 'Netherlands', Position: 'Defender' }), 'Países Bajos · Defensa');
        assert.strictEqual(fmt({ Name: 'Manuel Neuer', Nationality: 'Germany', Position: 'Goalkeeper' }), 'Alemania · Portero');
        assert.strictEqual(fmt({ Name: 'Rodri (all)', Nationality: 'Spain', Position: 'Midfield' }), '');
        console.log('OK');
        """
        res = subprocess.run(
            ["node", "-e", node_script], cwd=self.root_dir, capture_output=True, text=True
        )
        self.assertEqual(res.returncode, 0, f"Spanish badge formatter check failed: {res.stderr}")
        self.assertIn("OK", res.stdout)

    def test_spanish_static_templates_no_english_leaks(self):
        """Verify compiled Spanish pages for Transfer Destination and Lin'em Up contain no static English leaks."""
        td_files = sorted(
            f
            for f in os.listdir(os.path.join(self.root_dir, "es", "games"))
            if f.startswith("transfer_destination") and f.endswith(".html")
        )
        self.assertTrue(td_files, "Expected compiled es/games/transfer_destination*.html files")
        for fname in td_files:
            path = os.path.join(self.root_dir, "es", "games", fname)
            with open(path, encoding="utf-8") as fh:
                content = fh.read()
            non_script = "".join(fetch_daily._split_script_segments(content)[0::2])
            self.assertNotRegex(
                non_script,
                r">\s*GUESS DESTINATION FOR STEP 1\s*<",
                f"{fname} leaked untranslated 'GUESS DESTINATION FOR STEP 1'",
            )
            self.assertNotRegex(
                non_script,
                r">\s*Loading\.\.\.\s*<",
                f"{fname} leaked untranslated 'Loading...'",
            )
            self.assertIn(
                "ADIVINA EL DESTINO DEL PASO 1", non_script, f"{fname} missing ES step prompt"
            )
            self.assertIn("Cargando...", non_script, f"{fname} missing ES loading placeholder")

        lu_files = sorted(
            f
            for f in os.listdir(os.path.join(self.root_dir, "es", "games"))
            if f.startswith("linem_up") and f.endswith(".html")
        )
        self.assertTrue(lu_files, "Expected compiled es/games/linem_up*.html files")
        for fname in lu_files:
            path = os.path.join(self.root_dir, "es", "games", fname)
            with open(path, encoding="utf-8") as fh:
                content = fh.read()
            non_script = "".join(fetch_daily._split_script_segments(content)[0::2])
            self.assertNotRegex(
                non_script,
                r">\s*FT\s*</span>",
                f"{fname} leaked untranslated 'FT' full-time badge",
            )
            self.assertIn(">FIN</span>", non_script, f"{fname} missing ES 'FIN' full-time badge")

    def test_i18n_match_round_and_formation_helpers(self):
        """Verify FootyI18n.translateMatchRound and translateFormation localize Spanish rounds/formations while preserving English."""
        node_script = """
        const fs = require('fs');
        const assert = require('assert');
        eval(fs.readFileSync('games/footy-i18n.js', 'utf8'));

        // Spanish round translations
        assert.strictEqual(FootyI18n.translateMatchRound('1. Matchday', 'es'), 'Jornada 1');
        assert.strictEqual(FootyI18n.translateMatchRound('38. Matchday', 'es'), 'Jornada 38');
        assert.strictEqual(FootyI18n.translateMatchRound('Group A', 'es'), 'Grupo A');
        assert.strictEqual(FootyI18n.translateMatchRound('Group Stage', 'es'), 'Fase de Grupos');
        assert.strictEqual(FootyI18n.translateMatchRound('last 16 1st leg', 'es'), 'Octavos de Final (Ida)');
        assert.strictEqual(FootyI18n.translateMatchRound('Last 16 2nd Leg', 'es'), 'Octavos de Final (Vuelta)');
        assert.strictEqual(FootyI18n.translateMatchRound('Quarter-Finals', 'es'), 'Cuartos de Final');
        assert.strictEqual(FootyI18n.translateMatchRound('Quarter-Finals 1st leg', 'es'), 'Cuartos de Final (Ida)');
        assert.strictEqual(FootyI18n.translateMatchRound('Semi-Finals 2nd Leg', 'es'), 'Semifinales (Vuelta)');
        assert.strictEqual(FootyI18n.translateMatchRound('Final', 'es'), 'Final');
        assert.strictEqual(FootyI18n.translateMatchRound('intermediate stage 1st leg', 'es'), 'Ronda Intermedia (Ida)');
        assert.strictEqual(FootyI18n.translateMatchRound('Classic', 'es'), 'Clásico');

        // English rounds stay unchanged
        assert.strictEqual(FootyI18n.translateMatchRound('last 16 1st leg', 'en'), 'last 16 1st leg');
        assert.strictEqual(FootyI18n.translateMatchRound('12. Matchday', 'en'), '12. Matchday');

        // Spanish formation modifier translations
        assert.strictEqual(FootyI18n.translateFormation('4-4-2 double 6', 'es'), '4-4-2 doble pivote');
        assert.strictEqual(FootyI18n.translateFormation('4-4-2 Diamond', 'es'), '4-4-2 Rombo');
        assert.strictEqual(FootyI18n.translateFormation('4-3-3 Attacking', 'es'), '4-3-3 Ofensivo');
        assert.strictEqual(FootyI18n.translateFormation('4-3-3 Defending', 'es'), '4-3-3 Defensivo');
        assert.strictEqual(FootyI18n.translateFormation('3-5-2 flat', 'es'), '3-5-2 en línea');
        assert.strictEqual(FootyI18n.translateFormation('4-3-3', 'es'), '4-3-3');

        // English formations stay unchanged
        assert.strictEqual(FootyI18n.translateFormation('4-4-2 double 6', 'en'), '4-4-2 double 6');
        assert.strictEqual(FootyI18n.translateFormation('4-4-2 Diamond', 'en'), '4-4-2 Diamond');

        // New bilingual keys for Passport FC & Transfer Destination
        assert.strictEqual(FootyI18n.t('pf_stamp_skipped', {}, 'es'), 'Sello saltado.');
        assert.strictEqual(FootyI18n.t('pf_stamp_skipped', {}, 'en'), 'Stamp skipped.');
        assert.strictEqual(FootyI18n.t('pf_share_step', { num: 2 }, 'es'), 'Paso 2');
        assert.strictEqual(FootyI18n.t('pf_share_step', { num: 2 }, 'en'), 'Step 2');
        assert.strictEqual(FootyI18n.t('td_from_label', {}, 'es'), 'DESDE');
        assert.strictEqual(FootyI18n.t('td_to_label', {}, 'es'), 'HACIA');
        assert.strictEqual(FootyI18n.t('td_initial_step_label', {}, 'es'), 'ADIVINA EL DESTINO DEL PASO 1');
        console.log('OK');
        """
        res = subprocess.run(
            ["node", "-e", node_script], cwd=self.root_dir, capture_output=True, text=True
        )
        self.assertEqual(res.returncode, 0, f"FootyI18n helper test failed: {res.stderr}")
        self.assertIn("OK", res.stdout)

    def test_five_engines_runtime_spanish_localization(self):
        """Verify all five engines route runtime board, badge, toast, and share-card labels through FootyI18n."""
        # 1. Source-level guardrail checks across the 5 engines
        engine_expectations = {
            "src/engines/top_scorers.js": {
                "must_contain": ["FootyI18n.translateNationality(scorer.nationality)"],
                "must_not_contain": ["natSpan.textContent = scorer.nationality || ''"],
            },
            "src/engines/transfer_destination.js": {
                "must_contain": [
                    "FootyI18n.translatePosition(activeGameData.position)",
                    "FootyI18n.translateNationality(activeGameData.nationality)",
                    "FootyI18n.t('td_from_label'",
                    "FootyI18n.t('td_to_label'",
                    "FootyI18n.t(\n          'td_initial_step_label'",
                ],
                "must_not_contain": [
                    ">FROM</span>",
                    ">TO</span>",
                    "document.getElementById('player-position-badge').textContent = activeGameData.position;",
                    "document.getElementById('player-nat-badge').textContent = activeGameData.nationality;",
                ],
            },
            "src/engines/passport_fc.js": {
                "must_contain": [
                    "FootyI18n.translateNationality",
                    "FootyI18n.t('pf_stamp_skipped'",
                    "FootyI18n.t('pf_share_step'",
                    "localizeNationality(st.nationality)",
                ],
                "must_not_contain": [
                    "FootyUI.toast('Stamp skipped.', 'info')",
                    "🟩 Step ${idx + 1}:",
                    "🟥 Step ${idx + 1}:",
                    "natSpan.textContent = st.nationality || ''",
                ],
            },
            "src/engines/anyone_but.js": {
                "must_contain": [
                    "'puzzle_badge_past'",
                    "'puzzle_badge_current'",
                    "FootyI18n.t('outcome_missed'",
                    "FootyI18n.t('hint'",
                ],
                "must_not_contain": [
                    "missedSpan.textContent = 'Missed';",
                    "labelSpan.textContent = 'Hint';",
                ],
            },
            "src/engines/linem_up.js": {
                "must_contain": [
                    "FootyI18n.translateMatchRound",
                    "FootyI18n.translateFormation",
                ],
                "must_not_contain": [
                    "homeForm.textContent = puzzleData.home_club_formation || '4-3-3';",
                    "awayForm.textContent = puzzleData.away_club_formation || '4-3-3';",
                ],
            },
        }
        for rel_path, rules in engine_expectations.items():
            with open(os.path.join(self.root_dir, rel_path), encoding="utf-8") as fh:
                src = fh.read()
            for needle in rules["must_contain"]:
                self.assertIn(needle, src, f"{rel_path} must contain {needle!r}")
            for forbidden in rules["must_not_contain"]:
                self.assertNotIn(forbidden, src, f"{rel_path} must not contain {forbidden!r}")

        # 2. Runtime Node VM check for Passport FC share grid in ES vs EN
        node_script = """
        const fs = require('fs');
        const assert = require('assert');
        eval(fs.readFileSync('games/footy-i18n.js', 'utf8'));
        const passportSrc = fs.readFileSync('src/engines/passport_fc.js', 'utf8');
        const fnMatch = passportSrc.match(/function generateEmojiGrid[\\s\\S]*?\\n    \\}/);
        const natMatch = passportSrc.match(/function localizeNationality[\\s\\S]*?\\n    \\}/);
        assert.ok(fnMatch && natMatch, 'Expected generateEmojiGrid and localizeNationality in passport_fc.js');

        const activeGameData = {
          steps: [
            { nationality: 'Portugal' },
            { nationality: 'Netherlands' },
            { nationality: 'Belgium' },
            { nationality: 'North Macedonia' },
          ],
        };
        const stepRecords = [{ won: true }, { won: true }, { won: false }, { won: false }];
        const getFlag = () => '🏳️';

        const runGrid = new Function(
          'FootyI18n',
          'activeGameData',
          'stepRecords',
          'getFlag',
          natMatch[0] + '\\n' + fnMatch[0] + '\\nreturn generateEmojiGrid(false, 2, 4);'
        );

        FootyI18n.setLang('es');
        const esGrid = runGrid(FootyI18n, activeGameData, stepRecords, getFlag);
        assert.ok(esGrid.includes('Paso 1: 🏳️ Portugal'), esGrid);
        assert.ok(esGrid.includes('Paso 2: 🏳️ Países Bajos'), esGrid);
        assert.ok(esGrid.includes('Paso 3: 🏳️ Bélgica'), esGrid);
        assert.ok(esGrid.includes('Paso 4: 🏳️ Macedonia del Norte'), esGrid);
        assert.ok(!esGrid.includes('Step '), 'Spanish share grid leaked English Step prefix: ' + esGrid);
        assert.ok(!esGrid.includes('Netherlands'), 'Spanish share grid leaked Netherlands: ' + esGrid);

        FootyI18n.setLang('en');
        const enGrid = runGrid(FootyI18n, activeGameData, stepRecords, getFlag);
        assert.ok(enGrid.includes('Step 2: 🏳️ Netherlands'), enGrid);
        assert.ok(enGrid.includes('Step 4: 🏳️ North Macedonia'), enGrid);
        console.log('OK');
        """
        res = subprocess.run(
            ["node", "-e", node_script], cwd=self.root_dir, capture_output=True, text=True
        )
        self.assertEqual(
            res.returncode, 0, f"Passport FC runtime share grid check failed: {res.stderr}"
        )
        self.assertIn("OK", res.stdout)

    def test_spanish_all_12_modes_modals_and_htp_no_english_leaks(self):
        """Assert zero English leaks in end-game modals and How-To-Play rules across all 12 Spanish modes."""
        es_games_dir = os.path.join(self.root_dir, "es", "games")
        all_html = sorted(f for f in os.listdir(es_games_dir) if f.endswith(".html"))
        self.assertTrue(all_html, "Expected compiled es/games/*.html files")

        # Verify all 12 daily modes exist
        daily_modes = [
            "anyone_but.html",
            "club_connect.html",
            "linem_up.html",
            "more_or_less.html",
            "passport_fc.html",
            "played_with.html",
            "player_chain.html",
            "teammates.html",
            "this_and_that.html",
            "top_scorers.html",
            "top_transfers.html",
            "transfer_destination.html",
        ]
        for mode_file in daily_modes:
            self.assertIn(mode_file, all_html, f"Missing compiled Spanish mode: {mode_file}")

        forbidden_modal_patterns = [
            r"4\.\s*Lives\s*&amp;\s*Penalties:",
            r"You start with 3 lives\.",
            r"4\.\s*Per-Round Hints:",
            r"to reveal the teammate's country and flag",
            r">\s*Guessed In\s*<",
            r">\s*ANCHOR CLUB\s*<",
            r">\s*Found\s*</span>",
            r">\s*FINAL SCORE\s*<",
        ]

        for fname in all_html:
            path = os.path.join(es_games_dir, fname)
            with open(path, encoding="utf-8") as fh:
                content = fh.read()
            non_script = "".join(fetch_daily._split_script_segments(content)[0::2])
            for pat in forbidden_modal_patterns:
                self.assertNotRegex(
                    non_script,
                    pat,
                    f"{fname} leaked untranslated English pattern {pat!r}",
                )

            if fname.startswith("club_connect"):
                self.assertIn(
                    "4. Vidas y Penalizaciones:</strong> Empiezas con 3 vidas.",
                    non_script,
                    f"{fname} missing translated Club Connect Rule 4",
                )
                self.assertIn(">Adivinado en<", non_script, f"{fname} missing 'Adivinado en'")
            elif fname.startswith("teammates"):
                self.assertIn(
                    "4. Pistas por Ronda:</strong> Pulsa <em>Pista: Clubes en Común</em>",
                    non_script,
                    f"{fname} missing translated Teammates Rule 4",
                )
            elif fname.startswith("passport_fc"):
                self.assertIn(">CLUB ANCLA<", non_script, f"{fname} missing 'CLUB ANCLA'")
            elif fname.startswith("linem_up"):
                self.assertIn(">Encontrados</span>", non_script, f"{fname} missing 'Encontrados'")

    def test_played_with_metadata_localization_live_and_restored(self):
        """Verify played_with.js localizes nationality and position in both live and restored end-game paths."""
        pw_path = os.path.join(self.root_dir, "src", "engines", "played_with.js")
        with open(pw_path, encoding="utf-8") as fh:
            src = fh.read()

        self.assertNotIn(
            "${pNat} · ${pPos}",
            src,
            "played_with.js must not interpolate raw pNat/pPos in metadata strings",
        )
        self.assertEqual(
            src.count("`${natVal} · ${posVal} · ${peakStr}`"),
            2,
            "Expected localized natVal/posVal metadata in both hero and modal inside revealMysteryPlayerAndModalSummary",
        )
        self.assertEqual(
            len(re.findall(r"=\s*revealMysteryPlayerAndModalSummary\(stats\b", src)),
            2,
            "Expected both live (endGame) and restored (onAlreadyPlayed) paths to call revealMysteryPlayerAndModalSummary",
        )

        node_script = """
        const fs = require('fs');
        const assert = require('assert');
        eval(fs.readFileSync('games/footy-i18n.js', 'utf8'));

        const formatMeta = (pNat, pPos, pVal, lang) => {
          FootyI18n.setLang(lang);
          const natVal = FootyI18n.translateNationality(pNat);
          const posVal = FootyI18n.translatePosition(pPos);
          const peakStr = FootyI18n.t('teammates_peak_value', { val: Math.round(pVal / 1000000) });
          return `${natVal} · ${posVal} · ${peakStr}`;
        };

        assert.strictEqual(
          formatMeta('Brazil', 'Defender', 40000000, 'es'),
          'Brasil · Defensa · Máx: €40M'
        );
        assert.strictEqual(
          formatMeta('Portugal', 'Midfield', 100000000, 'es'),
          'Portugal · Centrocampista · Máx: €100M'
        );
        assert.strictEqual(
          formatMeta('Brazil', 'Defender', 40000000, 'en'),
          'Brazil · Defender · Peak: €40M'
        );
        console.log('OK');
        """
        res = subprocess.run(
            ["node", "-e", node_script], cwd=self.root_dir, capture_output=True, text=True
        )
        self.assertEqual(res.returncode, 0, f"Played With metadata test failed: {res.stderr}")
        self.assertIn("OK", res.stdout)

    def test_python_translate_match_round_parity_with_js(self):
        """Verify Python translate_match_round matches FootyI18n.translateMatchRound across all round formats."""
        from scripts.build_content_hubs import translate_match_round

        samples = [
            "1. Matchday",
            "33. Matchday",
            "Matchday 12",
            "Group A",
            "Group Stage",
            "Last 16 1st Leg",
            "last 16 2nd leg",
            "Round of 16",
            "Round of 32",
            "Quarter-Finals",
            "Quarter-Finals 1st leg",
            "Quarter-Finals 2nd Leg",
            "Semi-Finals 1st Leg",
            "Semi-Finals 2nd Leg",
            "Final",
            "3rd Place",
            "intermediate stage 1st leg",
            "Play-Offs",
            "Classic",
            "",
        ]
        node_script = (
            "const fs = require('fs');\n"
            "eval(fs.readFileSync('games/footy-i18n.js', 'utf8'));\n"
            f"const samples = {json.dumps(samples)};\n"
            "const out = {};\n"
            "for (const s of samples) {\n"
            "  out[s] = {\n"
            "    es: FootyI18n.translateMatchRound(s, 'es'),\n"
            "    en: FootyI18n.translateMatchRound(s, 'en'),\n"
            "  };\n"
            "}\n"
            "console.log(JSON.stringify(out));\n"
        )
        res = subprocess.run(
            ["node", "-e", node_script], cwd=self.root_dir, capture_output=True, text=True
        )
        self.assertEqual(res.returncode, 0, f"JS translateMatchRound failed: {res.stderr}")
        js_results = json.loads(res.stdout)
        for sample in samples:
            self.assertEqual(
                translate_match_round(sample, "es"),
                js_results[sample]["es"],
                f"ES mismatch for round {sample!r}",
            )
            self.assertEqual(
                translate_match_round(sample, "en"),
                js_results[sample]["en"],
                f"EN mismatch for round {sample!r}",
            )

    def test_spanish_league_hubs_and_trivia_no_english_match_rounds(self):
        """Verify es/ligas/*/index.html and es/trivia/index.html render Spanish match-round labels with zero English leaks."""
        ligas_dir = os.path.join(self.root_dir, "es", "ligas")
        hub_files = []
        for entry in sorted(os.listdir(ligas_dir)):
            idx = os.path.join(ligas_dir, entry, "index.html")
            if os.path.isfile(idx):
                hub_files.append(idx)
        self.assertTrue(hub_files, "Expected compiled es/ligas/*/index.html files")

        english_round_patterns = [
            r"\b\d+\.\s*Matchday\b",
            r"\bMatchday\s*\d+\b",
            r"\b1st\s+[Ll]eg\b",
            r"\b2nd\s+[Ll]eg\b",
            r"\bSemi-Finals?\b",
            r"\bQuarter-Finals?\b",
            r"\bLast\s+16\b",
            r"\bGroup\s+Stage\b",
        ]

        for path in hub_files:
            with open(path, encoding="utf-8") as fh:
                content = fh.read()
            non_script = "".join(fetch_daily._split_script_segments(content)[0::2])
            rel = os.path.relpath(path, self.root_dir)
            for pat in english_round_patterns:
                self.assertNotRegex(
                    non_script,
                    pat,
                    f"{rel} leaked untranslated English match-round pattern {pat!r}",
                )

        # Spot-check expected Spanish labels in Premier League & Champions League hubs
        with open(os.path.join(ligas_dir, "premier-league", "index.html"), encoding="utf-8") as fh:
            pl_html = fh.read()
        self.assertIn("Jornada 33", pl_html)

        with open(
            os.path.join(ligas_dir, "champions-league", "index.html"), encoding="utf-8"
        ) as fh:
            ucl_html = fh.read()
        self.assertIn("Semifinales (Ida)", ucl_html)
        self.assertIn("Cuartos de Final (Vuelta)", ucl_html)
        self.assertIn("Octavos de Final (Vuelta)", ucl_html)

        # Check Spanish trivia hub as well
        trivia_es_path = os.path.join(self.root_dir, "es", "trivia", "index.html")
        with open(trivia_es_path, encoding="utf-8") as fh:
            trivia_es_html = fh.read()
        trivia_non_script = "".join(fetch_daily._split_script_segments(trivia_es_html)[0::2])
        for pat in english_round_patterns:
            self.assertNotRegex(
                trivia_non_script,
                pat,
                f"es/trivia/index.html leaked untranslated English match-round pattern {pat!r}",
            )

    def test_spanish_league_mode_pages_no_english_bleed_in_tables_and_faqs(self):
        """Scan all 91 es/ligas/**/*.html files (visible HTML + FAQPage/Quiz JSON-LD) for untranslated English leaks."""
        import glob as glob_mod

        from scripts.i18n_es import NATIONALITIES_ES, POSITIONS_ES
        from scripts.league_mode_expansion_data import (
            _STAT_KEY_LABELS_EN,
            _STAT_KEY_LABELS_ES,
        )

        # 1. Fail fast if any more_or_less league pack introduces an unmapped stat_key
        pack_stat_keys: set[str] = set()
        for pack_path in glob_mod.glob(
            os.path.join(self.root_dir, "games", "league-packs", "*", "more_or_less", "c*.json")
        ):
            with open(pack_path, encoding="utf-8") as fh:
                payload = json.load(fh)
            puzzles = payload.get("puzzles", payload) if isinstance(payload, dict) else payload
            for item in puzzles:
                for step in item.get("data", {}).get("chain") or []:
                    sk = step.get("stat_key")
                    if sk:
                        pack_stat_keys.add(sk)
        self.assertTrue(pack_stat_keys, "Expected stat_keys in more_or_less league packs")
        missing_es = sorted(pack_stat_keys - set(_STAT_KEY_LABELS_ES.keys()))
        missing_en = sorted(pack_stat_keys - set(_STAT_KEY_LABELS_EN.keys()))
        self.assertEqual(
            missing_es,
            [],
            f"more_or_less stat_keys missing from _STAT_KEY_LABELS_ES: {missing_es}",
        )
        self.assertEqual(
            missing_en,
            [],
            f"more_or_less stat_keys missing from _STAT_KEY_LABELS_EN: {missing_en}",
        )

        # 2. Scan all 91 compiled es/ligas/**/*.html files
        ligas_glob = os.path.join(self.root_dir, "es", "ligas", "**", "*.html")
        es_ligas_files = sorted(glob_mod.glob(ligas_glob, recursive=True))
        self.assertGreaterEqual(
            len(es_ligas_files),
            91,
            f"Expected at least 91 compiled es/ligas HTML pages, found {len(es_ligas_files)}",
        )

        # Ambiguous proper-noun tokens that legitimately appear in club names (AS Monaco)
        # or player first names (Jordan Henderson / Jordan Pickford).
        ambiguous_proper_nouns = {"Monaco", "Jordan"}
        english_nationalities = sorted(
            k
            for k, v in NATIONALITIES_ES.items()
            if k != v and len(k) > 3 and k not in ambiguous_proper_nouns
        )
        english_positions = sorted(k for k, v in POSITIONS_ES.items() if k != v)
        english_stat_labels = sorted(_STAT_KEY_LABELS_EN.values())
        english_anyone_but_phrases = [
            "Played for BOTH",
            "who played for",
            "career goals",
            "peak market value",
            "peak ≥",
        ]
        english_misc_phrases = ["FIFA World Cup"]

        all_forbidden = (
            [("stat_label", s) for s in english_stat_labels]
            + [("anyone_but", s) for s in english_anyone_but_phrases]
            + [("competition", s) for s in english_misc_phrases]
            + [("position", s) for s in english_positions]
            + [("nationality", s) for s in english_nationalities]
        )
        compiled_patterns = [
            (
                cat,
                term,
                re.compile(r"(?<![A-Za-zÀ-ÿ])" + re.escape(term) + r"(?![A-Za-zÀ-ÿ])"),
            )
            for cat, term in all_forbidden
        ]

        leaks: list[str] = []
        jsonld_re = re.compile(r'<script[^>]*type="application/ld\+json"[^>]*>(.*?)</script>', re.S)
        tag_re = re.compile(r"<[^>]+>")

        for path in es_ligas_files:
            with open(path, encoding="utf-8") as fh:
                html_doc = fh.read()
            non_script = "".join(fetch_daily._split_script_segments(html_doc)[0::2])
            visible_text = tag_re.sub(" ", non_script)

            ld_chunks: list[str] = []
            for raw_ld in jsonld_re.findall(html_doc):
                try:
                    parsed = json.loads(raw_ld)
                except json.JSONDecodeError:
                    continue
                nodes = (
                    parsed.get("@graph", [parsed])
                    if isinstance(parsed, dict)
                    else (parsed if isinstance(parsed, list) else [])
                )
                for node in nodes:
                    if isinstance(node, dict) and node.get("@type") in ("FAQPage", "Quiz"):
                        ld_chunks.append(json.dumps(node, ensure_ascii=False))

            combined = visible_text + "\n" + "\n".join(ld_chunks)
            rel = os.path.relpath(path, self.root_dir)
            for cat, term, pat in compiled_patterns:
                if pat.search(combined):
                    leaks.append(f"{rel} [{cat}]: {term!r}")

        self.assertEqual(
            leaks,
            [],
            f"Found untranslated English leaks in es/ligas/ pages ({len(leaks)} total):\n"
            + "\n".join(leaks[:30]),
        )

    def test_top_scorers_mobile_goal_label_localized_without_hardcoded_english(self):
        """Verify Top Scorers mobile goal suffix uses FootyI18n.tr('top_scorers_mob_goals') and renders Spanish 'goles'."""
        engine_path = os.path.join(self.root_dir, "src", "engines", "top_scorers.js")
        with open(engine_path, encoding="utf-8") as fh:
            engine_src = fh.read()

        self.assertIn("top_scorers_mob_goals", engine_src)
        self.assertNotIn(
            "mobGoalsSpan.textContent = `(${scorer.goals} goals)`;",
            engine_src,
            "src/engines/top_scorers.js must not hardcode English '(N goals)' on mobile rows",
        )

        node_script = """
        const fs = require('fs');
        const vm = require('vm');
        function runBundle(bundlePath, pathname) {
            const sb = {
                window: {},
                document: { readyState: 'complete', addEventListener() {}, querySelectorAll: () => [] },
                location: { pathname, origin: 'https://playmaker.best', href: 'https://playmaker.best' + pathname },
                localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
            };
            sb.window = sb;
            vm.createContext(sb);
            vm.runInContext(fs.readFileSync(bundlePath, 'utf8'), sb);
            return sb.window.FootyI18n.tr('top_scorers_mob_goals', '(149 goals)', { goals: 149 });
        }
        console.log(JSON.stringify({
            es: runBundle('games/footy-i18n.es.min.js', '/es/games/top_scorers.html'),
            en: runBundle('games/footy-i18n.en.min.js', '/games/top_scorers.html'),
        }));
        """
        res = subprocess.run(
            ["node", "-e", node_script], cwd=self.root_dir, capture_output=True, text=True
        )
        self.assertEqual(res.returncode, 0, f"Node top_scorers_mob_goals test failed: {res.stderr}")
        out = json.loads(res.stdout.strip())
        self.assertEqual(out["es"], "(149 goles)")
        self.assertEqual(out["en"], "(149 goals)")

    def test_canonical_es_glossary_parity_between_python_and_js_runtime(self):
        """Verify data/i18n/es.json glossary is the single source of truth for scripts/i18n_es.py and JS runtime bundles."""
        from scripts import i18n_es

        catalog_path = os.path.join(self.root_dir, "data", "i18n", "es.json")
        self.assertTrue(os.path.isfile(catalog_path), "data/i18n/es.json must exist")
        with open(catalog_path, encoding="utf-8") as fh:
            glossary = json.load(fh)["glossary"]

        self.assertEqual(i18n_es.POSITIONS_ES, glossary["positions"])
        self.assertEqual(i18n_es.CORE_NATIONALITIES_ES, glossary["nationalities"])
        self.assertEqual(i18n_es.DEMONYMS_BY_COUNTRY_ES, glossary["demonyms_by_country"])
        self.assertEqual(i18n_es.DEMONYM_EN_TO_ES, glossary["demonyms_en_to_es"])
        self.assertEqual(i18n_es.CLUE_TIERS_ES, glossary["clue_tiers"])
        self.assertEqual(i18n_es.PASSPORT_TIERS_ES, glossary["passport_tiers"])
        self.assertEqual(i18n_es.MATCH_ROUNDS_ES, glossary["match_rounds"])

        node_script = """
        const fs = require('fs');
        const vm = require('vm');
        function loadMaps(bundlePath, pathname) {
            const sb = {
                window: {},
                document: { readyState: 'complete', addEventListener() {}, querySelectorAll: () => [] },
                location: { pathname, origin: 'https://playmaker.best', href: 'https://playmaker.best' + pathname },
                localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
            };
            sb.window = sb;
            vm.createContext(sb);
            vm.runInContext(fs.readFileSync(bundlePath, 'utf8'), sb);
            const i = sb.window.FootyI18n;
            return {
                positions: i.POSITIONS_ES,
                nationalities: i.NATIONALITIES_ES,
                demonyms_by_country: i.DEMONYMS_ES,
                zones: i.ZONES_ES,
            };
        }
        console.log(JSON.stringify({
            src: loadMaps('games/footy-i18n.js', '/es/'),
            esMin: loadMaps('games/footy-i18n.es.min.js', '/es/'),
            enMin: loadMaps('games/footy-i18n.en.min.js', '/'),
        }));
        """
        res = subprocess.run(
            ["node", "-e", node_script], cwd=self.root_dir, capture_output=True, text=True
        )
        self.assertEqual(res.returncode, 0, f"Node glossary parity test failed: {res.stderr}")
        maps = json.loads(res.stdout.strip())

        for target_name in ("src", "esMin"):
            self.assertEqual(maps[target_name]["positions"], glossary["positions"])
            self.assertEqual(maps[target_name]["nationalities"], i18n_es.NATIONALITIES_ES)
            self.assertEqual(
                maps[target_name]["demonyms_by_country"], glossary["demonyms_by_country"]
            )
            self.assertEqual(maps[target_name]["zones"], glossary["zones"])

        self.assertEqual(maps["enMin"]["positions"], {})
        self.assertEqual(maps["enMin"]["demonyms_by_country"], {})
        self.assertEqual(maps["enMin"]["zones"], {})
        self.assertEqual(
            sorted(maps["enMin"]["nationalities"].keys()),
            sorted(i18n_es.NATIONALITIES_ES.keys()),
        )

    def test_spanish_videogame_jsonld_genres_localized(self):
        """Verify zero Spanish VideoGame JSON-LD nodes emit English genre terms."""
        import glob

        forbidden_en_genres = {
            "football trivia",
            "soccer quiz",
            "browser puzzle game",
            "sports",
        }
        es_pages = sorted(
            glob.glob(os.path.join(self.root_dir, "es", "games", "*.html"))
            + glob.glob(os.path.join(self.root_dir, "es", "ligas", "*", "*", "index.html"))
        )
        es_pages = [p for p in es_pages if not re.search(r"_d[1-7]\.html$", p)]
        self.assertGreaterEqual(
            len(es_pages), 24, "Expected at least 12 ES games + 12 ES league-mode pages"
        )

        checked_vg = 0
        for abs_path in es_pages:
            rel_path = os.path.relpath(abs_path, self.root_dir)
            with open(abs_path, encoding="utf-8") as f:
                content = f.read()
            blocks = re.findall(
                r'<script\s+type="application/ld\+json">([\s\S]*?)</script>',
                content,
                flags=re.IGNORECASE,
            )
            for raw in blocks:
                data = json.loads(raw)
                nodes = data.get("@graph", [data]) if isinstance(data, dict) else []
                for node in nodes:
                    if not isinstance(node, dict) or node.get("@type") != "VideoGame":
                        continue
                    checked_vg += 1
                    self.assertEqual(
                        node.get("inLanguage"),
                        "es",
                        f"{rel_path} VideoGame must have inLanguage='es'",
                    )
                    genres = node.get("genre", [])
                    if isinstance(genres, str):
                        genres = [genres]
                    self.assertTrue(genres, f"{rel_path} VideoGame missing genre")
                    for g in genres:
                        self.assertNotIn(
                            g.strip().lower(),
                            forbidden_en_genres,
                            f"{rel_path} Spanish VideoGame emits English genre '{g}'",
                        )
        self.assertGreaterEqual(checked_vg, 24)

    def test_spanish_targeted_pages_have_zero_untranslated_puzzles(self):
        """Verify zero untranslated English 'puzzles' appear on targeted Spanish pages."""
        for rel_path in (
            "es/guias/estrategia-conexion-de-clubes/index.html",
            "es/guias/estrategia-maximos-goleadores/index.html",
            "es/report-bug.html",
        ):
            abs_path = os.path.join(self.root_dir, *rel_path.split("/"))
            with open(abs_path, encoding="utf-8") as f:
                content = f.read()
            matches = re.findall(r"\bpuzzles\b", content, flags=re.IGNORECASE)
            self.assertEqual(
                matches,
                [],
                f"{rel_path} still contains untranslated English 'puzzles': {matches}",
            )

    def test_played_with_and_teammates_have_distinct_h1_subtitles(self):
        """Verify played_with and teammates use distinct H1 subtitles in both EN and ES."""
        for lang_prefix in ("games", os.path.join("es", "games")):
            pw_path = os.path.join(self.root_dir, lang_prefix, "played_with.html")
            tm_path = os.path.join(self.root_dir, lang_prefix, "teammates.html")
            with open(pw_path, encoding="utf-8") as f:
                pw_html = f.read()
            with open(tm_path, encoding="utf-8") as f:
                tm_html = f.read()
            pw_mod = re.search(r'<span\s+class="fa-h1-mod">([^<]+)</span>', pw_html)
            tm_mod = re.search(r'<span\s+class="fa-h1-mod">([^<]+)</span>', tm_html)
            self.assertIsNotNone(pw_mod, f"{pw_path} missing .fa-h1-mod")
            self.assertIsNotNone(tm_mod, f"{tm_path} missing .fa-h1-mod")
            self.assertNotEqual(
                pw_mod.group(1).strip(),
                tm_mod.group(1).strip(),
                f"played_with and teammates share identical H1 subtitle in {lang_prefix}: {pw_mod.group(1)}",
            )

    def test_all_live_modes_have_static_day_nav_anchors(self):
        """Verify all 12 live modes emit static #nav-back-btn and #nav-front-btn anchors in EN and ES."""
        self.assertGreaterEqual(len(self.live_games), 12)
        for game in self.live_games:
            gid = game["id"]
            for lang_dir in ("games", os.path.join("es", "games")):
                for offset in range(0, 8):
                    fname = f"{gid}.html" if offset == 0 else f"{gid}_d{offset}.html"
                    fpath = os.path.join(self.root_dir, lang_dir, fname)
                    if not os.path.exists(fpath):
                        if offset == 0 or gid == "this_and_that":
                            self.fail(f"Expected compiled game file to exist: {fpath}")
                        continue

                    with open(fpath, encoding="utf-8") as f:
                        content = f.read()

                    back_m = re.search(
                        r'<a\b[^>]*\bid=["\']nav-back-btn["\'][^>]*>', content, flags=re.IGNORECASE
                    )
                    front_m = re.search(
                        r'<a\b[^>]*\bid=["\']nav-front-btn["\'][^>]*>', content, flags=re.IGNORECASE
                    )
                    self.assertIsNotNone(back_m, f"{fpath} missing static <a id='nav-back-btn'>")
                    self.assertIsNotNone(front_m, f"{fpath} missing static <a id='nav-front-btn'>")

                    back_tag = back_m.group(0)
                    front_tag = front_m.group(0)

                    # Detect puzzle number to verify boundary disabling when puzzle_num <= 1
                    pnum_m = re.search(r"\bPUZZLE_NUM(?:BER)?\s*=\s*(\d+)\b", content)
                    pnum = int(pnum_m.group(1)) if pnum_m else 0

                    if offset == 0:
                        self.assertIn(
                            'aria-disabled="true"', front_tag, f"{fpath} d0 front must be disabled"
                        )
                        self.assertIn(
                            'tabindex="-1"', front_tag, f"{fpath} d0 front must have tabindex=-1"
                        )
                        self.assertNotIn("href=", front_tag, f"{fpath} d0 front must omit href")
                    else:
                        expected_front = (
                            f"{gid}.html" if offset == 1 else f"{gid}_d{offset - 1}.html"
                        )
                        self.assertIn(
                            f'href="{expected_front}"',
                            front_tag,
                            f"{fpath} front anchor must link to {expected_front}",
                        )

                    if (pnum > 0 and pnum <= 1) or (offset >= 7 and pnum <= 1):
                        self.assertIn(
                            'aria-disabled="true"',
                            back_tag,
                            f"{fpath} boundary back anchor must be disabled",
                        )
                        self.assertIn(
                            'tabindex="-1"',
                            back_tag,
                            f"{fpath} boundary back anchor must have tabindex=-1",
                        )
                        self.assertNotIn("href=", back_tag, f"{fpath} boundary back must omit href")
                    elif offset >= 7 and pnum > 1:
                        expected_back = f"{gid}_p{pnum - 1}.html"
                        self.assertIn(
                            f'href="{expected_back}"',
                            back_tag,
                            f"{fpath} d7 back anchor must bridge to {expected_back}",
                        )
                    else:
                        expected_back = f"{gid}_d{offset + 1}.html"
                        self.assertIn(
                            f'href="{expected_back}"',
                            back_tag,
                            f"{fpath} back anchor must link to {expected_back}",
                        )

    def test_spanish_more_or_less_ssr_placeholders_localized(self):
        """Verify all Spanish more_or_less pages localize multiline SSR placeholder labels."""
        es_mol_files = [
            os.path.join(self.root_dir, "es", "games", "more_or_less.html"),
            *[
                os.path.join(self.root_dir, "es", "games", f"more_or_less_d{d}.html")
                for d in range(1, 5)
            ],
        ]
        for fpath in es_mol_files:
            self.assertTrue(os.path.exists(fpath), f"Missing {fpath}")
            with open(fpath, encoding="utf-8") as f:
                content = f.read()

            self.assertRegex(
                content,
                r'id="anchor-role-badge"[^>]*>\s*BASE\s*<',
                f"{fpath} #anchor-role-badge must be localized to BASE",
            )
            self.assertRegex(
                content,
                r'id="challenger-role-badge"[^>]*>\s*RETADOR\s*<',
                f"{fpath} #challenger-role-badge must be localized to RETADOR",
            )
            self.assertRegex(
                content,
                r'id="anchor-stat-label"[^>]*>\s*Goles en Clubes\s*<',
                f"{fpath} #anchor-stat-label must be localized to Goles en Clubes",
            )
            self.assertRegex(
                content,
                r'id="challenger-stat-label"[^>]*>\s*Partidos Internacionales\s*<',
                f"{fpath} #challenger-stat-label must be localized to Partidos Internacionales",
            )
            for english_label in ("ANCHOR", "CHALLENGER", "Club Goals", "International Caps"):
                self.assertNotRegex(
                    content,
                    rf">\s*{re.escape(english_label)}\s*<",
                    f"{fpath} still contains untranslated SSR label '{english_label}'",
                )

    def test_spanish_player_chain_ssr_placeholders_localized(self):
        """Verify all Spanish player_chain pages localize revealed target placeholders without mutating scripts."""
        es_pc_files = [
            os.path.join(self.root_dir, "es", "games", "player_chain.html"),
            *[
                os.path.join(self.root_dir, "es", "games", f"player_chain_d{d}.html")
                for d in range(1, 8)
            ],
        ]
        for fpath in es_pc_files:
            self.assertTrue(os.path.exists(fpath), f"Missing {fpath}")
            with open(fpath, encoding="utf-8") as f:
                content = f.read()

            self.assertRegex(
                content,
                r'<strong\b[^>]*\bid="revealed-target-nat"[^>]*>\s*Italia\s*</strong>',
                f"{fpath} #revealed-target-nat must be localized to Italia",
            )
            self.assertRegex(
                content,
                r'<strong\b[^>]*\bid="revealed-target-pos"[^>]*>\s*Delantero - Segundo Delantero\s*</strong>',
                f"{fpath} #revealed-target-pos must be localized to Delantero - Segundo Delantero",
            )

        # Confirm script blocks containing Italy / Attack - Second Striker are never mutated
        pc_cfg = next(g for g in self.live_games if g["id"] == "player_chain")
        sample_html = (
            '<!DOCTYPE html><html lang="en"><head><title>Player Chain</title></head><body>'
            '{{t.tpl_nationality_strong_id_revealed_target_nat}} class="font-bold">{{t.tpl_revealed_target_nat_placeholder}}</strong></span>'
            '{{t.tpl_position_strong_id_revealed_target_pos}} class="font-bold">{{t.tpl_revealed_target_pos_placeholder}}</strong></span>'
            "<p>Italy</p>"
            '<script>const sample = { nat: "Italy", pos: "Attack - Second Striker" };</script>'
            "</body></html>"
        )
        localized = fetch_daily.localize_for_spanish(
            sample_html, pc_cfg, puzzle_num=104, is_back_in_time=False, all_games=self.games
        )
        self.assertIn(
            '<span>Nacionalidad: <strong id="revealed-target-nat" class="font-bold">Italia</strong></span>',
            localized,
        )
        self.assertIn(
            '<span>Posición: <strong id="revealed-target-pos" class="font-bold">Delantero - Segundo Delantero</strong></span>',
            localized,
        )
        self.assertIn("<p>Italy</p>", localized)
        self.assertIn(
            '<script>const sample = { nat: "Italy", pos: "Attack - Second Striker" };</script>',
            localized,
        )

    def test_localize_for_spanish_forwards_day_offset(self):
        """Verify localize_for_spanish forwards day_offset to render_head_metadata_and_jsonld."""
        from unittest import mock

        tt_cfg = next(g for g in self.live_games if g["id"] == "this_and_that")
        sample_html = '<!DOCTYPE html><html lang="en"><head><title>This &amp; That</title></head><body></body></html>'
        with mock.patch.object(
            fetch_daily,
            "render_head_metadata_and_jsonld",
            wraps=fetch_daily.render_head_metadata_and_jsonld,
        ) as spy:
            fetch_daily.localize_for_spanish(
                sample_html,
                tt_cfg,
                puzzle_num=49,
                is_back_in_time=True,
                all_games=self.games,
                day_offset=3,
            )
            spy.assert_called_once()
            self.assertEqual(spy.call_args.kwargs.get("day_offset"), 3)
            self.assertEqual(spy.call_args.kwargs.get("puzzle_num"), 49)
            self.assertTrue(spy.call_args.kwargs.get("is_back_in_time"))

    def test_additional_nationalities_translate_via_shared_glossary(self):
        """Verify Zimbabwe, Togo, and Bosnia & Herzegovina resolve through scripts/i18n_es.py."""
        from scripts.i18n_es import translate_nationality_es
        from scripts.video_copy_i18n import normalize_lang

        self.assertEqual(translate_nationality_es("Zimbabwe"), "Zimbabue")
        self.assertEqual(translate_nationality_es("Togo"), "Togo")
        self.assertEqual(translate_nationality_es("Bosnia & Herzegovina"), "Bosnia y Herzegovina")
        self.assertEqual(normalize_lang(), "en")
        self.assertEqual(normalize_lang("es"), "es")

    @staticmethod
    def _find_inline_es_glossary_dict_violations(
        source: str,
        rel_path: str,
        nationalities_es: dict[str, str],
        passport_tiers_es: dict[str, str],
    ) -> list[str]:
        """Return violations for ast.Dict literals duplicating EN->ES nationality or passport-tier maps."""
        import ast

        tree = ast.parse(source, filename=rel_path)
        violations: list[str] = []
        for node in ast.walk(tree):
            if not isinstance(node, ast.Dict):
                continue
            nat_matches = 0
            passport_matches = 0
            for key_node, val_node in zip(node.keys, node.values):
                if (
                    isinstance(key_node, ast.Constant)
                    and isinstance(key_node.value, str)
                    and isinstance(val_node, ast.Constant)
                    and isinstance(val_node.value, str)
                ):
                    key = key_node.value
                    val = val_node.value
                    if key == val:
                        continue
                    if nationalities_es.get(key) == val:
                        nat_matches += 1
                    if passport_tiers_es.get(key) == val:
                        passport_matches += 1
            if nat_matches >= 2:
                violations.append(
                    f"{rel_path}:{node.lineno} defines an inline EN->ES nationality dictionary "
                    f"({nat_matches} glossary matches); use translate_nationality_es from scripts/i18n_es.py"
                )
            if passport_matches >= 2:
                violations.append(
                    f"{rel_path}:{node.lineno} defines an inline EN->ES passport-tier dictionary "
                    f"({passport_matches} glossary matches); use translate_passport_tier_es from scripts/i18n_es.py"
                )
        return violations

    def test_no_inline_spanish_glossary_dicts_in_production_python(self):
        """Static AST guard: ban hardcoded EN->ES nationality or passport-tier dicts outside scripts/i18n_es.py."""
        catalog_path = os.path.join(self.root_dir, "data", "i18n", "es.json")
        with open(catalog_path, encoding="utf-8") as fh:
            glossary = json.load(fh)["glossary"]
        nationalities_es = {
            **glossary["nationalities"],
            **glossary.get("additional_nationalities", {}),
        }
        passport_tiers_es = dict(glossary["passport_tiers"])

        skip_dirs = {
            ".git",
            ".venv",
            "venv",
            "__pycache__",
            "node_modules",
            "dist",
            "video_engine",
            "tests",
        }
        canonical_module = os.path.normpath(os.path.join("scripts", "i18n_es.py"))
        violations: list[str] = []
        scanned_files = 0

        for dirpath, dirnames, filenames in os.walk(self.root_dir):
            dirnames[:] = sorted(d for d in dirnames if d not in skip_dirs)
            for fname in sorted(filenames):
                if not fname.endswith(".py"):
                    continue
                abs_path = os.path.join(dirpath, fname)
                rel_path = os.path.normpath(os.path.relpath(abs_path, self.root_dir))
                if rel_path == canonical_module:
                    continue
                scanned_files += 1
                with open(abs_path, encoding="utf-8") as fh:
                    source = fh.read()
                violations.extend(
                    self._find_inline_es_glossary_dict_violations(
                        source, rel_path, nationalities_es, passport_tiers_es
                    )
                )

        self.assertGreater(scanned_files, 10, "Expected to scan production Python scripts")
        self.assertEqual(
            violations,
            [],
            "Found inline Spanish glossary dictionaries in production Python files:\n"
            + "\n".join(violations),
        )

    def test_inline_spanish_glossary_dict_guard_rejects_duplicates_and_allows_reverse_maps(self):
        """Verify the AST guard rejects synthetic EN->ES dicts and ignores ES->EN reverse lookups."""
        catalog_path = os.path.join(self.root_dir, "data", "i18n", "es.json")
        with open(catalog_path, encoding="utf-8") as fh:
            glossary = json.load(fh)["glossary"]
        nationalities_es = {
            **glossary["nationalities"],
            **glossary.get("additional_nationalities", {}),
        }
        passport_tiers_es = dict(glossary["passport_tiers"])

        synthetic_nat = (
            "INLINE_NATIONS = {\n"
            '    "Brazil": "Brasil",\n'
            '    "Germany": "Alemania",\n'
            '    "Spain": "España",\n'
            "}\n"
        )
        nat_violations = self._find_inline_es_glossary_dict_violations(
            synthetic_nat, "synthetic_nat.py", nationalities_es, passport_tiers_es
        )
        self.assertEqual(len(nat_violations), 1)
        self.assertIn("scripts/i18n_es.py", nat_violations[0])

        synthetic_passport = 'INLINE_TIERS = {\n    "Easy": "Fácil",\n    "Hard": "Difícil",\n}\n'
        passport_violations = self._find_inline_es_glossary_dict_violations(
            synthetic_passport, "synthetic_passport.py", nationalities_es, passport_tiers_es
        )
        self.assertEqual(len(passport_violations), 1)
        self.assertIn("scripts/i18n_es.py", passport_violations[0])

        reverse_map = (
            "SPANISH_NATION_TO_EN = {\n"
            '    "Inglaterra": "England",\n'
            '    "Brasil": "Brazil",\n'
            '    "Argentina": "Argentina",\n'
            '    "Portugal": "Portugal",\n'
            "}\n"
        )
        reverse_violations = self._find_inline_es_glossary_dict_violations(
            reverse_map, "reverse_map.py", nationalities_es, passport_tiers_es
        )
        self.assertEqual(reverse_violations, [])


if __name__ == "__main__":
    unittest.main()
