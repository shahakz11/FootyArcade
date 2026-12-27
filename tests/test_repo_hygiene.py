"""Repository hygiene and dead-file regression tests.

Ensures deleted mockups, Firebase cache artifacts, root preview JPEGs, dead root
scratch files, and unreferenced assets do not reappear in the repository or git
index, and verifies gitignore and preview output guardrails remain intact.

Uses only the Python standard library so it runs in lightweight CI jobs.
"""

from __future__ import annotations

import ast
import subprocess
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent

PIPELINE_CLI_FLAG_GUARDS: dict[str, tuple[str, ...]] = {
    "build_transfer_datasets.py": ("--only-top-scorers",),
    "render_played_with_short.py": ("--exclude-bg",),
    "scripts/generate_h2h_carousel.py": ("--dry-run",),
}


def _resolve_argparse_dest(call: ast.Call) -> tuple[list[str], str] | None:
    """Return (option_strings, dest_attr) for a parser.add_argument(...) call."""
    option_strings = [
        arg.value
        for arg in call.args
        if isinstance(arg, ast.Constant) and isinstance(arg.value, str)
    ]
    if not option_strings:
        return None

    for kw in call.keywords:
        if (
            kw.arg == "dest"
            and isinstance(kw.value, ast.Constant)
            and isinstance(kw.value.value, str)
        ):
            return option_strings, kw.value.value

    long_opts = [opt for opt in option_strings if opt.startswith("--")]
    if long_opts:
        return option_strings, long_opts[0].lstrip("-").replace("-", "_")
    short_opts = [opt for opt in option_strings if opt.startswith("-")]
    if short_opts:
        return option_strings, short_opts[0].lstrip("-").replace("-", "_")
    return option_strings, option_strings[0].replace("-", "_")


def _inspect_argparse_usage(script_path: Path) -> tuple[dict[str, list[str]], set[str]]:
    """Inspect a script's AST for parser.add_argument declarations and post-parse_args reads."""
    tree = ast.parse(script_path.read_text(encoding="utf-8"), filename=str(script_path))
    parent_map = {
        child: parent for parent in ast.walk(tree) for child in ast.iter_child_nodes(parent)
    }

    parse_assign: ast.Assign | None = None
    parser_name: str | None = None
    args_name: str | None = None

    for node in ast.walk(tree):
        if (
            isinstance(node, ast.Assign)
            and len(node.targets) == 1
            and isinstance(node.targets[0], ast.Name)
            and isinstance(node.value, ast.Call)
            and isinstance(node.value.func, ast.Attribute)
            and node.value.func.attr == "parse_args"
            and isinstance(node.value.func.value, ast.Name)
        ):
            parse_assign = node
            args_name = node.targets[0].id
            parser_name = node.value.func.value.id
            break

    if parse_assign is None or parser_name is None or args_name is None:
        raise AssertionError(f"Could not locate `args = parser.parse_args()` in {script_path}")

    scope: ast.AST = parse_assign
    while scope in parent_map:
        scope = parent_map[scope]
        if isinstance(scope, (ast.FunctionDef, ast.AsyncFunctionDef, ast.If, ast.Module)):
            break

    declared: dict[str, list[str]] = {}
    read_attrs: set[str] = set()

    for node in ast.walk(scope):
        if (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Attribute)
            and node.func.attr == "add_argument"
            and isinstance(node.func.value, ast.Name)
            and node.func.value.id == parser_name
        ):
            resolved = _resolve_argparse_dest(node)
            if resolved is not None:
                opt_strings, dest = resolved
                declared[dest] = opt_strings
        elif (
            isinstance(node, ast.Attribute)
            and isinstance(node.ctx, ast.Load)
            and isinstance(node.value, ast.Name)
            and node.value.id == args_name
            and node.lineno > parse_assign.lineno
        ):
            read_attrs.add(node.attr)

    return declared, read_attrs


BLOCKED_PATHS: tuple[str, ...] = (
    ".firebase/hosting..cache",
    "mockups",
    "appsscript.json",
    "Copy of Welcome To Colab.ipynb",
    "test_players.csv",
    "test_sheet.csv",
    "assets/playmaker_full_logo.png",
    "assets/playmaker_logo_transparent.png",
    "assets/camp_nou_aerial.jpg",
    "assets/camp_nou_full.jpg",
    "assets/map/earth_lights_2048.png",
    "supabase/.temp/linked-project.json",
)

REQUIRED_KEPT_PATHS: tuple[str, ...] = (
    "gas/appsscript.json",
    "assets/map/earth_day_2048.jpg",
    "assets/map/airplane.png",
    "assets/map/car.png",
)


class TestRepoHygiene(unittest.TestCase):
    def test_blocked_files_and_directories_do_not_exist(self):
        for rel_path in BLOCKED_PATHS:
            target = REPO_ROOT / rel_path
            self.assertFalse(
                target.exists(),
                f"Blocked dead artifact must not exist in repository: {rel_path}",
            )

        root_previews = sorted(p.name for p in REPO_ROOT.glob("preview_career_flight_*.jpg"))
        self.assertEqual(
            root_previews,
            [],
            f"Root preview_career_flight_*.jpg files must not exist: {root_previews}",
        )

    def test_blocked_files_are_not_tracked_in_git(self):
        if not (REPO_ROOT / ".git").exists():
            self.skipTest(".git directory not present")

        patterns = [
            ".firebase/",
            "mockups/",
            "appsscript.json",
            "Copy of Welcome To Colab.ipynb",
            "test_players.csv",
            "test_sheet.csv",
            "preview_career_flight_*.jpg",
            "assets/playmaker_full_logo.png",
            "assets/playmaker_logo_transparent.png",
            "assets/camp_nou_aerial.jpg",
            "assets/camp_nou_full.jpg",
            "assets/map/earth_lights_2048.png",
            "supabase/.temp/",
        ]
        result = subprocess.run(
            ["git", "ls-files", "--", *patterns],
            cwd=REPO_ROOT,
            capture_output=True,
            text=True,
            check=True,
        )
        tracked = [line for line in result.stdout.splitlines() if line.strip()]
        self.assertEqual(
            tracked,
            [],
            f"Blocked files must not be tracked in git: {tracked}",
        )

    def test_gitignore_blocks_firebase_cache_and_preview_images(self):
        gitignore_lines = {
            line.strip()
            for line in (REPO_ROOT / ".gitignore").read_text(encoding="utf-8").splitlines()
            if line.strip() and not line.strip().startswith("#")
        }
        self.assertIn(".firebase/", gitignore_lines)
        self.assertIn("preview_career_flight_*.jpg", gitignore_lines)
        self.assertIn("supabase/.temp/", gitignore_lines)

    def test_career_flight_preview_writes_to_output_shorts(self):
        source = (REPO_ROOT / "render_career_flight_short.py").read_text(encoding="utf-8")
        self.assertIn('os.path.join(BASE_DIR, "output_shorts")', source)
        self.assertRegex(
            source,
            r'os\.path\.join\(\s*preview_dir,\s*f"preview_career_flight_\{sanitized\}\{lang_suffix\}\.jpg"\s*\)',
        )
        self.assertNotRegex(
            source,
            r'os\.path\.join\(\s*BASE_DIR,\s*f"preview_career_flight_',
        )

    def test_required_runtime_assets_remain_present(self):
        for rel_path in REQUIRED_KEPT_PATHS:
            target = REPO_ROOT / rel_path
            self.assertTrue(
                target.is_file(),
                f"Required asset must remain intact: {rel_path}",
            )

    def test_pipeline_cli_flags_are_all_consumed_and_removed_flags_absent(self):
        for rel_path, removed_flags in PIPELINE_CLI_FLAG_GUARDS.items():
            script_path = REPO_ROOT / rel_path
            declared, read_attrs = _inspect_argparse_usage(script_path)
            self.assertTrue(
                declared,
                f"Expected at least one parser.add_argument declaration in {rel_path}",
            )

            all_declared_options = {
                opt for option_strings in declared.values() for opt in option_strings
            }
            for removed_flag in removed_flags:
                self.assertNotIn(
                    removed_flag,
                    all_declared_options,
                    f"Removed unused CLI flag {removed_flag} must not reappear in {rel_path}",
                )

            unread = sorted(set(declared) - read_attrs)
            self.assertEqual(
                unread,
                [],
                f"{rel_path} declares argparse attribute(s) never read after parse_args(): {unread}",
            )


if __name__ == "__main__":
    unittest.main()
