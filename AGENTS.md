# AGENTS.md — Playmaker / FootyArcade

Guidance for developers and coding agents working in this repository.

## Firebase Hosting Staging & Verification

Firebase Hosting serves exclusively from the staged `dist/` directory (`"public": "dist"` in `firebase.json`), built from an explicit allowlist of public files and directories. Internal scripts, Apps Script sources (`gas/`, `gas_outreach/`), `video_engine/`, CI workflows, and any newly added top-level directories are excluded by default.

Before deploying or opening a pull request that changes public web assets, routes, `sitemap.xml`, `sw.js`, or `firebase.json`, run the exact staging and verification command used in CI:

```bash
python3 scripts/stage_hosting_dist.py
```

You can also run this via npm:

```bash
npm run stage:hosting
```

What this command checks:
- Cleans and rebuilds `dist/` using only the allowlisted public root files (`index.html`, `404.html`, `about.html`, `contact.html`, `report-bug.html`, `offline.html`, `privacy.html`, `terms.html`, `marketing.html`, `games.json`, `manifest.json`, `sw.js`, `favicon.ico`, `robots.txt`, `sitemap.xml`, `llms.txt`), public directories (`games/`, `es/`, `leagues/`, `guides/`, `trivia/`, `answers/`), and allowlisted web assets (`assets/badges/`, `assets/marketing/`, and root image files in `assets/` — excluding `assets/preview_short.mp4` and non-web subdirectories such as `assets/broll/`, `assets/avatar_clips/`, `assets/audio/`, `assets/players/`, `assets/fonts/`, `assets/map/`, and `assets/portraits/`).
- Verifies every required public file, every active game page in `games.json`, every route in `sitemap.xml`, and every local asset in `sw.js` `PRECACHE_ASSETS` exists in `dist/`.
- Fails non-zero if any forbidden extension (`.py`, `.pyc`, `.ipynb`, `.csv`, `.md`, `.pkl`, `.command`, `.yml`, `.bak`, `.mp4`, `.mov`, `.webm`, `.mp3`, `.wav`, `.m4a`, `.aac`, `.ogg`, `.ttf`, `.otf`), dotfile, OS metadata file, or non-allowlisted `assets/` entry appears in `dist/`, or if total staged size exceeds the byte-size ceiling (`MAX_DIST_BYTES`).
- `dist/` is gitignored and must not be committed.

If you intentionally add a new public root file, public top-level directory, or web asset subdirectory, add it to `ALLOWED_ROOT_FILES`, `ALLOWED_PUBLIC_DIRS`, or `ALLOWED_ASSET_SUBDIRS` in `scripts/stage_hosting_dist.py`.

## Local Development

- Preview locally from the repository root using `./StartServer.command` or `python3 -m http.server 8000`. Source files remain at the repository root so local preview works without a build step.
- Deploy hosting manually with `npm run deploy:hosting` (or `npm run deploy` for Apps Script + Hosting), which automatically runs `python3 scripts/stage_hosting_dist.py` first.

## Running Tests

Run the hosting staging tests and CI test suites:

```bash
python3 -m unittest tests/test_stage_hosting_dist.py
python3 -m unittest tests/test_geo_parity.py tests/test_seo_robots_sitemap.py tests/test_game_suggestions.py tests/test_spanish_localization.py
python3 -m unittest tests/test_puzzle_verifier.py tests/test_var_mechanism.py
python3 -m unittest tests/test_material_symbols_subset.py tests/test_icon_accessibility.py
```
