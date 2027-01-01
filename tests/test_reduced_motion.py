"""
test_reduced_motion.py
======================
Verifies WCAG 2.2 SC 2.2.2 (Pause, Stop, Hide) and SC 2.3.3 (Animation from Interactions)
across Playmaker pages:
- Shared CSS rules for @media (prefers-reduced-motion: reduce) in games/footy-ui.css
- Shared JS helpers FootyUI.prefersReducedMotion() and FootyUI.scrollToElement()
- No raw scrollIntoView({ behavior: 'smooth' }) calls remaining in game templates
"""

import glob
import json
import os
import subprocess
import unittest


class TestReducedMotion(unittest.TestCase):
    def setUp(self):
        self.root_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

    def test_footy_ui_css_reduced_motion_rules(self):
        css_path = os.path.join(self.root_dir, "games", "footy-ui.css")
        with open(css_path, encoding="utf-8") as f:
            css = f.read()

        self.assertIn("@media (prefers-reduced-motion: reduce)", css)
        self.assertIn("animation-duration: 0.01ms !important", css)
        self.assertIn("animation-iteration-count: 1 !important", css)
        self.assertIn("transition-duration: 0.01ms !important", css)
        self.assertIn("scroll-behavior: auto !important", css)

        for selector in [
            ".shimmer",
            ".fa-modal-card.is-partial #modal-icon",
            ".fa-var-rec-dot",
            ".fa-var-pulse-bar-fill",
            ".animate-pulse",
            ".animate-spin",
            ".pulse-anim",
            ".star-anim",
            ".card-locked .lock-icon",
            ".card-current .card-locked",
            ".animate-shake",
            ".glass-card:hover",
            ".fa-suggestion-card:hover",
            ".fa-feedback-trigger:hover",
        ]:
            self.assertIn(selector, css, f"Missing reduced-motion coverage for {selector}")

    def test_footy_ui_deferred_css_toast_reduced_motion_rules(self):
        import re

        deferred_css_path = os.path.join(self.root_dir, "games", "footy-ui-deferred.css")
        with open(deferred_css_path, encoding="utf-8") as f:
            css = f.read()

        match = re.search(
            r"@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?)\n\}",
            css,
        )
        self.assertIsNotNone(
            match,
            "Missing @media (prefers-reduced-motion: reduce) block in games/footy-ui-deferred.css",
        )
        block = match.group(1)
        self.assertIn("#fa-toast-container", block)
        self.assertIn(".fa-toast-item", block)
        self.assertIn("animation: none !important", block)
        self.assertIn("transition: none !important", block)

    def test_gameplay_deferred_css_fa_shake_and_reduced_motion_rules(self):
        import re

        gameplay_css_path = os.path.join(self.root_dir, "games", "footy-gameplay-deferred.css")
        with open(gameplay_css_path, encoding="utf-8") as f:
            css = f.read()

        self.assertIn("@keyframes fa-shake", css)
        self.assertIn("translate3d(", css)
        shake_match = re.search(r"\.animate-shake\s*\{([^}]+)\}", css)
        self.assertIsNotNone(shake_match, "Missing .animate-shake rule in gameplay deferred CSS")
        shake_rule = shake_match.group(1)
        self.assertIn("fa-shake", shake_rule)
        self.assertNotIn("infinite", shake_rule)

        reduced_match = re.search(
            r"@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?)\n\}",
            css,
        )
        self.assertIsNotNone(
            reduced_match,
            "Missing @media (prefers-reduced-motion: reduce) block in games/footy-gameplay-deferred.css",
        )
        reduced_block = reduced_match.group(1)
        self.assertIn(".animate-shake", reduced_block)
        self.assertIn("animation: none !important", reduced_block)
        self.assertIn("border-color: var(--fa-error-hex)", reduced_block)

    def test_gameplay_deferred_css_reveal_animations_and_reduced_motion_rules(self):
        import re

        gameplay_css_path = os.path.join(self.root_dir, "games", "footy-gameplay-deferred.css")
        with open(gameplay_css_path, encoding="utf-8") as f:
            css = f.read()

        reveal_classes = [
            ".fa-reveal-slot",
            ".fa-reveal-hero",
            ".fa-reveal-stat",
            ".fa-reveal-glow",
        ]
        for cls in reveal_classes:
            rule_match = re.search(rf"{re.escape(cls)}\s*\{{([^}}]+)\}}", css)
            self.assertIsNotNone(
                rule_match,
                f"Missing {cls} rule in games/footy-gameplay-deferred.css",
            )
            self.assertNotIn(
                "infinite",
                rule_match.group(1),
                f"Reveal animation {cls} must be finite in games/footy-gameplay-deferred.css",
            )

        reduced_blocks = re.findall(
            r"@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?)\n\}",
            css,
        )
        self.assertTrue(
            reduced_blocks,
            "Missing @media (prefers-reduced-motion: reduce) blocks in games/footy-gameplay-deferred.css",
        )
        combined_reduced = "\n".join(reduced_blocks)
        for cls in reveal_classes + [".animate-slot-flip"]:
            self.assertIn(
                cls,
                combined_reduced,
                f"Missing reduced-motion coverage for {cls} in games/footy-gameplay-deferred.css",
            )
        self.assertIn("animation: none !important", combined_reduced)
        self.assertIn("transition: none !important", combined_reduced)

    def test_no_raw_smooth_scroll_in_templates(self):
        templates = sorted(glob.glob(os.path.join(self.root_dir, "templates", "*_template.html")))
        self.assertEqual(len(templates), 13, "Expected 13 game templates")
        for tpl in templates:
            with open(tpl, encoding="utf-8") as f:
                content = f.read()
            self.assertNotIn(
                "scrollIntoView({ behavior: 'smooth'",
                content,
                f"Raw smooth scrollIntoView found in {os.path.relpath(tpl, self.root_dir)}",
            )

    def test_footy_ui_js_reduced_motion_helpers(self):
        node_script = """
        const fs = require('fs');
        const vm = require('vm');
        const code = fs.readFileSync('games/footy-ui.js', 'utf8');

        function runWithReduced(reduced) {
            const sandbox = {
                window: {
                    location: { hostname: 'localhost', pathname: '/games/top_transfers.html', search: '', hash: '' },
                    matchMedia: (q) => ({ matches: reduced && q.includes('prefers-reduced-motion: reduce') }),
                    addEventListener: () => {},
                    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
                    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
                },
                document: {
                    readyState: 'loading',
                    addEventListener: () => {},
                    getElementById: () => null,
                    querySelector: () => null,
                    querySelectorAll: () => [],
                    documentElement: { lang: 'en', style: { setProperty: () => {} } },
                },
                navigator: { userAgent: 'node' },
                console,
                setTimeout,
                clearTimeout,
                URLSearchParams,
            };
            sandbox.globalThis = sandbox.window;
            vm.runInNewContext(code, sandbox);
            const ui = sandbox.window.FootyUI;
            let captured = null;
            const fakeEl = { scrollIntoView: (opts) => { captured = opts; } };
            ui.scrollToElement(fakeEl, { block: 'center' });
            return {
                prefers: ui.prefersReducedMotion(),
                captured,
            };
        }

        const reducedRes = runWithReduced(true);
        const normalRes = runWithReduced(false);
        console.log(JSON.stringify({ reducedRes, normalRes }));
        """
        res = subprocess.run(
            ["node", "-e", node_script],
            cwd=self.root_dir,
            capture_output=True,
            text=True,
        )
        self.assertEqual(res.returncode, 0, f"Node helper test failed: {res.stderr}")
        data = json.loads(res.stdout.strip())
        self.assertTrue(data["reducedRes"]["prefers"])
        self.assertEqual(data["reducedRes"]["captured"], {"block": "center", "behavior": "auto"})
        self.assertFalse(data["normalRes"]["prefers"])
        self.assertEqual(data["normalRes"]["captured"], {"block": "center", "behavior": "smooth"})

    def test_no_non_essential_infinite_animations_in_footy_ui_css(self):
        import re

        css_parts = []
        for rel in (
            "footy-ui.css",
            "footy-ui-deferred.css",
            "footy-lobby-deferred.css",
            "footy-gameplay-deferred.css",
        ):
            with open(os.path.join(self.root_dir, "games", rel), encoding="utf-8") as f:
                css_parts.append(f.read())
        for partial in sorted(
            glob.glob(os.path.join(self.root_dir, "src", "footy-ui", "css", "*.css"))
        ):
            with open(partial, encoding="utf-8") as f:
                css_parts.append(f.read())
        css = "\n".join(css_parts)

        # Verify shared ambient animations are capped to 2 iterations (<= 4s)
        self.assertIn("animation: fa-shimmer 2s 2;", css)
        self.assertIn("animation: fa-partial-icon-pulse 2s ease-in-out 2 alternate;", css)

        # Only blocking VAR loading indicators (WCAG 2.2 SC 2.2.2 Note 4) may use infinite
        allowed_infinite = {"fa-rec-blink", "fa-var-pulse"}
        for match in re.finditer(r"animation\s*:\s*([^;]+);", css):
            decl = match.group(1)
            if "infinite" in decl:
                anim_name = decl.strip().split()[0]
                self.assertIn(
                    anim_name,
                    allowed_infinite,
                    f"Unexpected infinite CSS animation in games/footy-ui.css: {decl}",
                )

    def test_no_infinite_animations_in_templates_or_compiled_games(self):
        import re

        forbidden_utility_re = re.compile(
            r"\b(?:animate-pulse|animate-spin|animate-bounce|animate-ping)\b"
        )
        infinite_anim_re = re.compile(r"animation\s*:[^;]*\binfinite\b")

        templates = sorted(glob.glob(os.path.join(self.root_dir, "templates", "*_template.html")))
        self.assertEqual(len(templates), 13, "Expected 13 game templates")

        compiled_en = sorted(glob.glob(os.path.join(self.root_dir, "games", "*.html")))
        compiled_es = sorted(glob.glob(os.path.join(self.root_dir, "es", "games", "*.html")))
        engine_js = sorted(glob.glob(os.path.join(self.root_dir, "src", "engines", "*.js")))
        shared_engine_js = [
            os.path.join(self.root_dir, "games", "footy-top10-engine.js"),
            os.path.join(self.root_dir, "games", "footy-engine-kit.js"),
        ]
        self.assertGreaterEqual(len(compiled_en), 12)
        self.assertGreaterEqual(len(compiled_es), 12)
        self.assertGreaterEqual(len(engine_js), 10)

        for path in templates + compiled_en + compiled_es + engine_js + shared_engine_js:
            with open(path, encoding="utf-8") as f:
                content = f.read()
            rel = os.path.relpath(path, self.root_dir)
            self.assertIsNone(
                infinite_anim_re.search(content),
                f"Infinite CSS animation found in {rel}",
            )
            self.assertIsNone(
                forbidden_utility_re.search(content),
                f"Infinite Tailwind animation utility found in {rel}",
            )


if __name__ == "__main__":
    unittest.main()
