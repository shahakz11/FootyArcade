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

## Google Apps Script Deployment & Release Commands

Production releases deploy the Google Apps Script backend **before** Firebase Hosting so client and backend contracts never skew:

| Command | Purpose |
| --- | --- |
| `npm run predeploy:gas` | Syncs `google-apps-script.js` → `gas/Code.js` and validates `gas/.clasp.json` & `gas/appsscript.json` (`python3 scripts/deploy_gas.py --dry-run`). |
| `npm run deploy:gas` | Pushes `gas/` via pinned `@google/clasp`, redeploys the fixed Playmaker Web App deployment, and runs the health check (`python3 scripts/deploy_gas.py`). Add `-- --strict` to fail non-zero if the HTTP health check fails. |
| `npm run stage:hosting` | Builds and validates the staged `dist/` directory (`python3 scripts/stage_hosting_dist.py`). |
| `npm run deploy:hosting` | Stages `dist/` and deploys Firebase Hosting only. |
| `npm run deploy` | Full-stack release: runs `scripts/deploy_gas.py` first, then stages and deploys Firebase Hosting. |
| `npm test` | Runs the Python unittest discovery suite (`python3 -m unittest discover tests`). |
| `npm run test:js` | Runs all JavaScript test suites (`tests/test_*.js`) via `node scripts/run_js_tests.js`. |

### Dual `.clasp.json` Configurations (Important)

This repository contains **two separate** clasp configurations:
- **`gas/.clasp.json` (Playmaker production backend)**: Targets Script ID `1spPqr-OJaBXN_Mf8wUsep5u-acjvt_eUTIe-bptdNZvGsN9e29Xd0cq7` and Web App Deployment ID `AKfycbxEG3jA0QduSlh3ZmMR-98lTK1i4AbO-FgmFpymlJTof_8DZpZdmODSto0Q4NTyX7_7OA`. `scripts/deploy_gas.py` always runs from `gas/` and enforces this `scriptId`.
- **Root `.clasp.json` (`gas_outreach` project)**: Targets Script ID `1QgXgt2vedJ9zB_KXszSSKlRtM9qiOp9o-K9zqgZ3bGh05Jpw0x6lFlJt` (`rootDir: "gas_outreach"`). Never run `clasp push` from the repository root when deploying Playmaker.

### CI `CLASPRC_JSON` Secret Setup & Stateful Push Detection

`.github/workflows/deploy.yml` automatically deploys Apps Script ahead of Firebase Hosting whenever a `push` to `main` or a `workflow_dispatch` run with `auto_detect_gas: true` (sent by the `cron-job.org` 00:00 UTC midnight deploy job) detects changes to `google-apps-script.js`, `gas/**`, or `scripts/deploy_gas.py` since the last successful deploy commit, or when triggered manually via `workflow_dispatch` with `deploy_gas: true` (default manual dispatches leave `auto_detect_gas`, `deploy_gas`, and `deploy_gas_outreach` set to `false`; `pull_request` runs always evaluate `deploy_gas=false`).

How `detect_changes` stays resilient across rapid merges, cancelled push runs, and unprovisioned outreach secrets:
- Checks out full git history (`fetch-depth: 0`) with job-scoped read-only `actions: read` alongside `contents: read` (top-level workflow permissions remain `contents: read`).
- Invokes `python3 scripts/deploy_gas.py --detect-changes` (job watermark `Deploy Google Apps Script Backend`) and `python3 scripts/deploy_gas_outreach.py --detect-changes` (job watermark `Deploy Google Apps Script Outreach`). Each target independently queries recent completed `push` runs of `deploy.yml` on `main` (bounded to at most 10 runs) and inspects their jobs via the GitHub Actions Jobs API to resolve the latest `head_sha` where its target job concluded `success` (or where the overall run concluded `success` and the target job was `skipped`). When rapid consecutive merges cancel an intermediate queued push run, or when one target fails independently, the other target's watermark still advances accurately.
- Falls back to `github.event.before` if the GitHub Actions API is unavailable or returns an unreachable commit, and falls back to `git diff-tree --no-commit-id --name-only -r -m --root` if neither base commit is reachable locally (e.g., shallow clone or force push).
- Checks outreach secret presence (`OUTREACH_API_TOKEN` plus either `OUTREACH_DEPLOYMENT_ID` or `OUTREACH_WEBAPP_URL`) via step `env:` and emits a boolean `outreach_secrets_configured` output without printing any secret values. On automated `push` runs and `workflow_dispatch` runs using `auto_detect_gas: true`, `deploy_gas_outreach` requires `outreach_secrets_configured == 'true'` and `detect_changes` emits a `::warning::` annotation if outreach changes are skipped due to missing secrets. Explicit manual `workflow_dispatch` runs with `deploy_gas_outreach: true` bypass the skip gate so missing outreach secrets still fail fast in `scripts/deploy_gas_outreach.py`.

To verify Apps Script sync, change detection, and CI workflow parity locally:

```bash
npm run predeploy:gas
python3 scripts/run_unittest.py --fail-on-skip tests/test_deploy_gas.py tests/test_deploy_gas_outreach.py tests/test_ci_parity.py
```

To configure or rotate the `CLASPRC_JSON` GitHub Actions repository secret:
1. Run `npx @google/clasp login` locally with the Google account that owns the Playmaker Apps Script project.
2. Copy the full JSON contents of `~/.clasprc.json`.
3. Store it in GitHub → **Settings → Secrets and variables → Actions → `CLASPRC_JSON`**.
4. In CI, `deploy_gas` writes `$HOME/.clasprc.json` with `chmod 600`, fails fast if `CLASPRC_JSON` is empty, executes `python3 scripts/deploy_gas.py --strict`, and removes `$HOME/.clasprc.json` in an `if: always()` cleanup step.

## Local Development

- Preview locally from the repository root using `./StartServer.command` or `python3 -m http.server 8000`. Source files remain at the repository root so local preview works without a build step.
- Deploy hosting manually with `npm run deploy:hosting` (or `npm run deploy` for Apps Script + Hosting), which automatically runs `python3 scripts/stage_hosting_dist.py` first.

## Pre-Commit, Linting, Formatting & Typechecking

All Python, JavaScript, TypeScript, CSS source files, shell scripts (`.command`/`.sh`), and GitHub Actions workflow files (plus structural YAML/JSON/AST/merge-conflict/whitespace hygiene) are checked locally via `pre-commit` and enforced in strict mode on every pull request by `.github/workflows/lint.yml` (`python`, `javascript`, `typescript`, and `repo-hygiene` jobs), and on every push to `main`, scheduled deploy, and manual deploy via the `lint_gate` reusable workflow call inside `.github/workflows/deploy.yml`.

### One-Time Setup

```bash
npm ci
npm --prefix video_engine ci
pip install ruff pre-commit
pre-commit install
```

### Verification Commands (Parity with `.github/workflows/lint.yml`)

Run the full polyglot check suite (Python, JavaScript, TypeScript, and `repo-hygiene` checks) in one command:

```bash
npm run check:all
```

Or run individual checks (these match the exact commands executed by `.github/workflows/lint.yml`):

| Command | Scope | Config |
| --- | --- | --- |
| `ruff check .` | Python lint check across root, `scripts/`, and `tests/` | `pyproject.toml` (`py313`) |
| `ruff format --check .` | Python formatting check | `pyproject.toml` |
| `npm run lint:js` | JavaScript & TypeScript lint check enforcing zero warnings (`--max-warnings=0`) across browser, GAS, Node tests/configs, and `video_engine/` `.ts`/`.tsx` | `eslint.config.mjs` |
| `npm run format:check` | JavaScript, JSX, TypeScript, CSS, & unignored JSON formatting check (including `src/footy-ui/css/*.css`, `src/tailwind.css`, `video_engine/src/style.css`, and unignored JSON manifests/configs; excludes generated `games/footy-ui.css`, `*.min.css`, and `.prettierignore` JSON data/lockfiles) | `.prettierrc.json`, `.prettierignore` |
| `npm --prefix video_engine run typecheck` | TypeScript strict typecheck (`tsc --noEmit`) | `video_engine/tsconfig.json` |
| `npm run lint` | Runs `npm run lint:js && ruff check .` | `eslint.config.mjs`, `pyproject.toml` |
| `npm run typecheck` | Alias for `npm --prefix video_engine run typecheck` | `video_engine/tsconfig.json` |
| `npm run check:hygiene` | Runs `actionlint`, `bash -n` on tracked `*.command`/`*.sh`, and all 8 `repo-hygiene` `pre-commit` hooks (`check-yaml`, `check-json`, `check-ast`, `check-merge-conflict`, `trailing-whitespace`, `end-of-file-fixer`, `lint-composite-actions`, and `shellcheck`) with `--all-files` (chained in `npm run check:all`) | `.github/workflows/lint.yml`, `.pre-commit-config.yaml` |
| `actionlint` | GitHub Actions workflow syntax & expression check across `.github/workflows/*.{yml,yaml}` (`repo-hygiene` CI job) | `.github/workflows/*.{yml,yaml}` |
| `bash -n` & `pre-commit run shellcheck --all-files` | Strict shell syntax and pinned `shellcheck-py` static analysis on tracked `*.command` / `*.sh` (`repo-hygiene` CI job; run `for f in $(git ls-files '*.command' '*.sh'); do bash -n "$f"; done && pre-commit run shellcheck --all-files`) | `.github/workflows/lint.yml`, `.pre-commit-config.yaml` |
| `pre-commit run lint-composite-actions --all-files` (or `python3 scripts/lint_composite_actions.py`) | Local composite action structure, `uses:` SHA pinning, `${{ ... }}` interpolation, `sh`/`bash`/`dash -n`, and pinned `shellcheck-py==0.12.0.1` check (`repo-hygiene` CI job & `lint-composite-actions` pre-commit hook) | `.github/actions/**/action.y{ml,aml}`, `.pre-commit-config.yaml` |
| `pre-commit run --all-files` | Runs all pre-commit hooks (six structural hooks plus pinned `shellcheck` and `lint-composite-actions` enforced in the `repo-hygiene` CI job: `check-yaml`, `check-json`, `check-ast`, `check-merge-conflict`, `trailing-whitespace`, `end-of-file-fixer` covering `.css`, `.sh`, and `.command`, `shellcheck`, and `lint-composite-actions`; plus `actionlint`, `bash-syntax`, Ruff, ESLint & Prettier on JS/JSX/TS/TSX/CSS/JSON, `tsc --noEmit`) | `.pre-commit-config.yaml` |

Auto-formatting helpers (run before committing when format checks fail):

```bash
ruff format .
npx prettier --write .
```

Notes:
- `.pre-commit-config.yaml` is the single source of truth for both Ruff (`astral-sh/ruff-pre-commit`) and `actionlint` (`rhysd/actionlint`) versions across local `pre-commit` hooks and `.github/workflows/lint.yml` (`python` and `repo-hygiene` jobs resolve those versions directly from `.pre-commit-config.yaml` at runtime). When bumping `rhysd/actionlint` in `.pre-commit-config.yaml`, also update `ACTIONLINT_SHA256` in `.github/workflows/lint.yml` to the SHA-256 digest of `actionlint_<version>_linux_amd64.tar.gz` from the GitHub release (e.g., `curl -fsSL "https://github.com/rhysd/actionlint/releases/download/v<version>/actionlint_<version>_linux_amd64.tar.gz" | sha256sum`); otherwise `sha256sum -c -` in `repo-hygiene` fails fast.
- `google-apps-script.js` is the single tracked Apps Script source file; `gas/Code.js` is a gitignored staging copy generated by `scripts/deploy_gas.py` (`npm run predeploy:gas` / `npm run deploy:gas`). Always deploy through `npm run deploy:gas` or `python3 scripts/deploy_gas.py` rather than running `clasp push` directly inside `gas/`.
- After formatting or editing `src/footy-ui/` (`src/footy-ui/js/**`, `src/footy-ui/css/**`), `src/league-shared/**`, `src/footy-league-mode.js`, `src/footy-league-hub.js`, `src/footy-league-hub.css`, `src/footy-pass-and-play.js`, `src/footy-custom-studio.js`, `src/footy-custom-studio.css`, `src/engines/*.js`, `src/hub-cards.css`, `src/tailwind.css`, or standalone runtime sources (`games/footy-consent-init.js`, `games/footy-route-prefetch.js`, `games/footy-i18n.js`, `games/footy-lobby.js`, `games/footy-permalink.js`, `games/footy-engine-kit.js`, `games/footy-top10-engine.js`, `games/footy-sfx.js`, `src/footy-ui/js/scorecard-image.js`, `src/footy-ui/js/custom-puzzle-codec.js`), run `npm run build:runtime` and `npm run build:css` to refresh `games/footy-ui.{js,min.js,css,min.css}`, `games/footy-shell.{js,min.js}`, `games/footy-league-mode.{js,min.js}`, `games/footy-league-hub.{js,min.js,min.css}`, `games/footy-pass-and-play.{js,min.js}`, `games/footy-custom-codec.min.js`, `games/footy-custom-studio.min.{js,css}`, `games/tailwind.min.css`, `games/hub-cards.min.css`, `games/engines/*.min.js`, and the minified runtime assets (`npm run build:runtime:check` verifies runtime bundles are in sync).

## Running Tests

### Deploy-Gate CI Suite (`.github/workflows/deploy.yml`)

Requires **Python 3.13** (pinned in `.python-version`, standard library only for deploy checks) and **Node.js 22** on `PATH` (matching `.github/workflows/deploy.yml`).

#### Unified Release Gate Architecture

`.github/workflows/deploy.yml` acts as the single atomic release gate on `main` by invoking `.github/workflows/ci.yml` (`ci_gate`) and `.github/workflows/lint.yml` (`lint_gate`) as reusable workflows (`workflow_call`):

- **`push` to `main` & manual `workflow_dispatch`**: `deploy.yml` runs `ci_gate` and `lint_gate` in parallel with `detect_changes`, `compile_and_stage`, `attest_site`, `verify_daily_puzzles`, and `verify_puzzle_integrity`. Production release jobs (`deploy_gas`, `deploy_gas_outreach`, and `deploy`) require both `needs.ci_gate.result == 'success'` and `needs.lint_gate.result == 'success'` (in addition to `!cancelled()` and all internal stage gates), blocking any failing or cancelled commit from shipping to Firebase Hosting or Google Apps Script. Manual dispatches default `auto_detect_gas`, `deploy_gas`, and `deploy_gas_outreach` to `false` so Hosting deploys run without unexpected Apps Script pushes unless explicitly enabled. Because `ci.yml` and `lint.yml` no longer declare a standalone `push` trigger, each push to `main` executes the full CI and lint suites once inside the unified deploy graph.
- **Split pre-deploy verification & serialized production deploy concurrency**:
  - **Workflow-level concurrency (`deploy.yml`)**: `cancel-in-progress` is restricted strictly to `pull_request` (`group: ${{ github.workflow }}-pr-<head_ref>`), while `push` and `workflow_dispatch` runs use unique per-run groups (`...-run-<run_id>`) so incoming pushes to `main` never cancel active production deploys or `workflow_dispatch` rollouts.
  - **Pre-deploy verification jobs & reusable gates (`detect_changes`, `compile_and_stage`, `attest_site`, `verify_daily_puzzles`, `verify_puzzle_integrity`, `ci.yml`, `lint.yml`)**: Each pre-deploy job declares its own distinct job-level concurrency group (`deploy-pre-<job>-...`) and reusable gates keep their workflow-specific prefixes (`ci-` and `lint-`). Superseded `push` runs cancel in-progress verification runs (`cancel-in-progress: ${{ github.event_name == 'push' }}` / `pull_request || push`), while `workflow_dispatch` runs isolate themselves via `github.run_id` so incoming pushes cannot cancel manual rollouts or the `00:00 UTC` daily rollover.
  - **Serialized production publishing jobs (`cancel-in-progress: false`)**: Production publishing jobs never cancel mid-flight and instead queue cleanly per target: `deploy_gas` uses `deploy-prod-gas-${{ github.ref }}`, `deploy` uses `deploy-prod-hosting-${{ github.ref }}`, and mutually exclusive Outreach mutators `deploy_gas_outreach` and `reconcile_outreach_sheets` share `deploy-prod-outreach-${{ github.ref }}`.
  - **Pre-publish Firebase Hosting commit freshness guard (`scripts/check_deploy_freshness.py`)**: Before `deploy` downloads artifacts or publishes to Firebase Hosting, `deploy` checks whether a newer commit has already been published to Firebase Hosting for `push` events (`git merge-base --is-ancestor`). If an older queued `push` commit waited behind `deploy_gas` while a newer commit already shipped, `deploy` skips publishing so Firebase Hosting never regresses; `workflow_dispatch` runs always publish even on the same `HEAD` commit so `00:00 UTC` daily rollovers refresh daily puzzles.
- **Scheduled daily rollover (`cron-job.org` at `00:00 UTC` via `workflow_dispatch`)**: `scripts/setup_cronjob_org.py` (`"⚽ Playmaker 3: Midnight Firebase Deploy"`, synced automatically by `.github/workflows/sync_cronjob_org.yml`) is the sole midnight deploy trigger and dispatches `deploy.yml` with `{"ref": "main", "inputs": {"auto_detect_gas": "true"}}` (there is no duplicate GitHub Actions `schedule` trigger in `deploy.yml`). It executes `ci_gate`, `lint_gate`, `compile_and_stage`, `attest_site`, `verify_daily_puzzles`, `verify_puzzle_integrity`, and stateful Apps Script change detection (`detect_changes` with `auto_detect_gas=true`, diffing against the last successful deploy commit). Production release jobs (`deploy_gas`, `deploy_gas_outreach`, and `deploy`) strictly require both `needs.ci_gate.result == 'success'` and `needs.lint_gate.result == 'success'` (with no skipped-gate bypass), shipping any pending Apps Script changes ahead of Firebase Hosting only when `main` is green.
- **Pull requests targeting `main` (`pull_request`)**: `.github/workflows/ci.yml`, `.github/workflows/lint.yml`, and the dry-run verification jobs in `.github/workflows/deploy.yml` run independently in parallel with all existing check names unchanged; `ci_gate`, `lint_gate`, `attest_site`, `deploy_gas`, `deploy_gas_outreach`, and `deploy` do not execute on PRs.

Run the full blocking deploy-gate pull-request verification suite locally:

```bash
npm run verify:ci
```

To also validate Google Apps Script sync and clasp configuration (run in the `detect_changes` CI job):

```bash
npm run predeploy:gas
python3 scripts/run_unittest.py --fail-on-skip tests/test_deploy_gas.py tests/test_deploy_gas_outreach.py
```

Or run individual deploy-gate CI stages via `scripts/verify_ci.py`:

```bash
python3 scripts/verify_ci.py --stage compile_and_stage
python3 scripts/verify_ci.py --stage verify_daily_puzzles
python3 scripts/verify_ci.py --stage verify_puzzle_integrity
```

The `deploy.yml` stages execute `fetch_daily.py --max-back-days 7`, `scripts/stage_hosting_dist.py`, `scripts/verify_daily_puzzles.py --all-days --strict-league-data`, and all stdlib Python deployment guardrails via `scripts/run_unittest.py --fail-on-skip` (`test_analytics_event_tracking.py`, `test_pwa_manifest_and_metadata.py`, `test_stage_hosting_dist.py`, `test_web_image_budgets.py`, `test_var_mechanism.py`, `test_dataset_claims_parity.py`, `test_lives_counter_parity.py`, `test_geo_parity.py`, `tests.test_content_hubs_and_guides.TestContentHubsAndGuides`, `tests.test_seo_robots_sitemap.TestSeoRobotsAndSitemap`, `test_game_suggestions.py`, `test_spanish_localization.py`, `test_utc_cron_and_archive_bugs.py`, `test_material_symbols_subset.py`, `test_icon_accessibility.py`, `test_canonical_entity_ids.py`, `test_repo_hygiene.py`, `test_ci_parity.py`, `test_puzzle_verifier.py`, `test_this_and_that_integrity.py`, `test_league_mode_packs.py`, plus `test_deploy_gas.py` and `test_deploy_gas_outreach.py` in `detect_changes`). All JavaScript contract suites (`tests/test_*.js`) run once via `npm run test:js` in `.github/workflows/ci.yml` rather than being duplicated in `scripts/verify_ci.py`.

Notes:
- Running `npm run verify:ci` (or `--stage compile_and_stage`) executes `fetch_daily.py --max-back-days 7` and `scripts/stage_hosting_dist.py`, which refreshes generated puzzle outputs in the working tree and rebuilds the gitignored `dist/` directory. Review `git status` before committing so unintended generated diffs are not included.
- If you edit shared runtime assets (`src/footy-ui/**`, `src/league-shared/**`, `src/footy-league-mode.js`, `src/footy-league-hub.js`, `src/footy-league-hub.css`, `src/footy-pass-and-play.js`, `src/footy-custom-studio.js`, `src/footy-custom-studio.css`, `src/engines/*.js`, `src/hub-cards.css`, `games/footy-consent-init.js`, `games/footy-route-prefetch.js`, `games/footy-i18n.js`, `games/footy-lobby.js`, `games/footy-permalink.js`, `games/footy-engine-kit.js`, `games/footy-top10-engine.js`, `games/footy-sfx.js`, `src/footy-ui/js/scorecard-image.js`, or `src/footy-ui/js/custom-puzzle-codec.js`), run `npm run build:runtime` beforehand to refresh `games/footy-ui.{js,min.js,css,min.css}`, `games/footy-shell.{js,min.js}`, `games/footy-league-mode.{js,min.js}`, `games/footy-league-hub.{js,min.js,min.css}`, `games/footy-pass-and-play.{js,min.js}`, `games/footy-custom-codec.min.js`, `games/footy-custom-studio.min.{js,css}`, `games/hub-cards.min.css`, `games/engines/*.min.js`, and minified runtime bundles (as CI verifies via `npm run build:runtime:check` in `css-build-check`).

### Parallel Test & Build CI Suite (`.github/workflows/ci.yml`)

`.github/workflows/ci.yml` runs on every `pull_request` to `main`, via manual `workflow_dispatch`, and as the `ci_gate` reusable workflow (`workflow_call`) inside `.github/workflows/deploy.yml` on `push` to `main`, scheduled deploys, and manual deploys:

1. **JavaScript Tests (`js-tests`)** — Node.js 22, zero dependencies:
   ```bash
   npm run test:js
   ```
   Runs every `tests/test_*.js` suite via `scripts/run_js_tests.js` and fails non-zero if any suite fails.

2. **CSS Build Check (`css-build-check`)** — Node.js 22 + root `npm ci`:
   ```bash
   npm run build:css
   git diff --exit-code games/tailwind.min.css
   npm run build:runtime:check
   ```
   Verifies `games/tailwind.min.css`, modular FootyUI/shell bundles (`games/footy-ui.*`, `games/footy-shell.*`), and minified runtime assets compile cleanly and match the committed bundles.

3. **Video Engine TypeScript & Remotion Build (`video-engine-build`)** — Node.js 22 + `video_engine/package-lock.json` + Python 3.13 (`.python-version`) + `pip install -c requirements.txt numpy Pillow`, zero-skip enforced:
   ```bash
   cd video_engine && npm ci --no-audit --no-fund && npm run build
   cd .. && python3 scripts/run_unittest.py --fail-on-skip tests/test_remotion_composition.py
   ```
   (Ensure `video_engine/public/assets` and `video_engine/public/data` symlinks exist pointing to `../../assets` and `../../data`.)

4. **Python Stdlib Tests (`python-stdlib-tests`)** — Python 3.13 (`.python-version`), standard library only, zero-skip enforced:
   Runs all non-deploy stdlib Python unit test suites in `tests/` via `python3 scripts/run_unittest.py --fail-on-skip` (dataset, frontend, verifier, security headers, Apps Script feedback, outreach, TikTok uploader, trivia/answer hubs, etc.). Playwright browser suites run in `playwright-e2e-shard` (aggregated directly by `ci-gate`) and Pillow-dependent suites run in `python-pipeline-tests` / `video-engine-build`. See the `python-stdlib-tests` job in `.github/workflows/ci.yml` for the full explicit list.

5. **Python Pipeline Tests (`python-pipeline-tests`)** — Python 3.13 (`.python-version`) + `pip install -r requirements.txt` (excluding `playwright`/`greenlet` in CI) + `ffmpeg`, zero-skip enforced. Suites are sharded across 2 parallel matrix runners (`fail-fast: false`) with `--shard-tests` enabled and aggregated directly under `CI Gate (All Tests & Builds)` (`ci-gate`):
   ```bash
   # Shard 1 (scheduler-suite)
   python3 scripts/run_unittest.py --fail-on-skip --shard-tests \
     tests/test_contextual_scheduler.py

   # Shard 2 (pipeline-suite)
   python3 scripts/run_unittest.py --fail-on-skip --shard-tests \
     tests/test_alias_portal.py \
     tests/test_arcade_video_pipeline.py \
     tests/test_avatar_assets.py \
     tests/test_career_flight_short.py \
     tests/test_end_to_end_pipeline.py \
     tests/test_extract_linem_up_video_payload.py \
     tests/test_h2h_carousel_pipeline.py \
     tests/test_instagram_deduplication.py \
     tests/test_optimize_web_images.py \
     tests/test_played_with_e2e_pipeline.py \
     tests/test_played_with_short.py \
     tests/test_player_chain_phases.py \
     tests/test_player_stats_aggregator.py \
     tests/test_render_helpers.py \
     tests/test_render_linemup_short.py \
     tests/test_render_performance_and_cleanup.py \
     tests/test_short_form_safe_zone_and_brand.py \
     tests/test_short_video_timing.py \
     tests/test_shorts_pipeline_reliability.py \
     tests/test_shorts_schedule_parity.py \
     tests/test_teammates_dataset.py \
     tests/test_teammates_short.py \
     tests/test_this_and_that_renderer.py \
     tests/test_top_scorers_integrity.py \
     tests/test_transfer_destination_filtering.py \
     tests/test_upload_daily_shorts.py \
     tests/test_upload_scheduling.py \
     tests.test_csv_prefix_utils.TestReadExistingCsvPrefixRealPandas \
     tests.test_seo_robots_sitemap.TestSocialSharePngHelper \
     tests.test_single_pass_and_broll_gating.TestAudioSfxStreamCopyMux \
     tests.test_single_pass_and_broll_gating.TestThisAndThatDeduplication \
     tests.test_single_pass_and_broll_gating.TestPilFallbackAspectPreservation \
     tests.test_single_pass_and_broll_gating.TestSinglePassRendererContracts
   ```

6. **Playwright E2E Tests (`playwright-e2e-shard`)** — Python 3.13 (`.python-version`) + `pip install -c requirements.txt playwright` + Chromium (`python3 -m playwright install --with-deps chromium`; on cache hit, `ldd` verifies cached Chromium shared libraries and skips redundant `install-deps`), zero-skip enforced. Suites are sharded across 4 parallel matrix runners (`fail-fast: false`) and aggregated directly under `CI Gate (All Tests & Builds)` (`ci-gate`, which uses `if: ${{ !cancelled() }}` so superseded pull request runs report as cancelled rather than failed). Shard 3 (`gameplay-e2e`) includes `tests/test_visual_rubric_and_density.py` and uploads the visual rubric screenshots and report artifact (`retention-days: 2`) only on failure or when a pull request carries the `visual-artifacts` label (to capture screenshots locally on a developer machine, run `VISUAL_RUBRIC_ARTIFACT_DIR=/tmp/visual-rubric python3 scripts/run_unittest.py --fail-on-skip tests/test_visual_rubric_and_density.py`). Node.js 22 and `npm ci --no-audit --no-fund` (for pinned `axe-core` at `node_modules/axe-core/axe.min.js`) are only required for the contrast/axe shards (`contrast-a11y-1`, `contrast-a11y-2`, and `focus-layout-e2e`):
   ```bash
   # Required only for Shard 1 (contrast-a11y-1), Shard 2 (contrast-a11y-2), and Shard 4 (focus-layout-e2e)
   npm ci --no-audit --no-fund

   # Shard 1 (contrast-a11y-1)
   AXE_CORE_PATH=node_modules/axe-core/axe.min.js python3 scripts/run_unittest.py --fail-on-skip --shard-tests \
     tests.test_contrast_accessibility.TestContrastAccessibilityCore \
     tests/test_open_challenge_e2e.py \
     tests/test_daily_leaderboard_e2e.py

   # Shard 2 (contrast-a11y-2)
   AXE_CORE_PATH=node_modules/axe-core/axe.min.js python3 scripts/run_unittest.py --fail-on-skip --shard-tests \
     tests.test_contrast_accessibility.TestContrastAccessibilityThemesAndOverlays \
     tests/test_interactive_ui_flows_e2e.py \
     tests/test_challenge_links_e2e.py

   # Shard 3 (gameplay-e2e — no npm ci / axe-core required; uploads visual rubric PNG artifacts on failure or visual-artifacts PR label in CI)
   python3 scripts/run_unittest.py --fail-on-skip --shard-tests \
     tests/test_all_arcade_modes_e2e.py \
     tests/test_played_with_e2e.py \
     tests/test_milestone_badges_e2e.py \
     tests/test_teammates_e2e.py \
     tests/test_reveal_animations_e2e.py \
     tests/test_passport_fc_initial_load.py \
     tests/test_permalinks_e2e.py \
     tests/test_custom_puzzle_studio_e2e.py \
     tests/test_league_mode_e2e.py \
     tests/test_league_quiz_e2e.py \
     tests/test_entity_micro_trivia_e2e.py \
     tests/test_utc_rollover_e2e.py \
     tests/test_visual_rubric_and_density.py \
     tests.test_content_hubs_and_guides.TestLeagueHubPlaywrightKeyboardScroll

   # Shard 4 (focus-layout-e2e)
   AXE_CORE_PATH=node_modules/axe-core/axe.min.js python3 scripts/run_unittest.py --fail-on-skip --shard-tests \
     tests/test_hint_focus_preservation.py \
     tests/test_footy_grid_accessibility.py \
     tests/test_custom_studio_accessibility.py \
     tests/test_text_spacing.py \
     tests/test_responsive_reflow.py \
     tests/test_focus_indicator_accessibility.py \
     tests/test_offline_recovery_e2e.py \
     tests/test_lobby_and_i18n_e2e.py \
     tests/test_pwa_offline_and_installability_e2e.py \
     tests/test_pwa_install_ux_e2e.py \
     tests/test_this_and_that_fonts_e2e.py \
     tests/test_pass_and_play_e2e.py \
     tests/test_live_1v1_rooms_e2e.py
   ```

#### Zero-Skip CI Guardrail & Dependency Parity
- All CI, deploy, and scheduled workflow Python `unittest` entrypoints (`python-stdlib-tests`, `python-pipeline-tests`, `video-engine-build`, `playwright-e2e-shard`, `compile_and_stage`, `verify_puzzle_integrity`, `detect_changes`, and `sync-fixtures-and-ledger`) execute `unittest` targets through `scripts/run_unittest.py --fail-on-skip` (also enabled when `FAIL_ON_SKIP=1` or `CI=true` is set in the environment), failing non-zero if any test unexpectedly skips. `tests/test_ci_parity.py` scans every `.github/workflows/*.yml` file and every `scripts/verify_ci.py` stage to ban raw `-m unittest` invocations and enforce `--fail-on-skip`.
- Running `npm test` (`python3 -m unittest discover tests`) locally without `FAIL_ON_SKIP=1` preserves existing `skipTest` / `skipUnless` fallbacks in minimal environments without Playwright, Pillow, or `axe-core`.
- `tests/test_ci_parity.py` statically inspects Python test imports with `ast` to ensure every test target importing `playwright` runs in `playwright-e2e-shard` (aggregated directly by `ci-gate`) and every test target importing `PIL` runs in a Pillow-installed job (`python-pipeline-tests` or `video-engine-build`), failing immediately if a dependency test is placed in a zero-dependency job.

### Push Reminders Worker (`workers/push-reminders`) Validation (`.github/workflows/deploy_push_worker.yml`)

`.github/workflows/deploy_push_worker.yml` runs a non-privileged `validate` job on `pull_request` (and before every `push` to `main` or `workflow_dispatch` deploy) using the lockfile-pinned `wrangler` in `workers/push-reminders/package.json` (`workers/push-reminders/package-lock.json`). Default deploys route to `workers.dev` (`workers_dev = true`), while optional custom-domain deploys to `push.playmaker.best` use `--env custom_domain` (enabled via repository variable `PUSH_WORKER_USE_CUSTOM_DOMAIN=true` once `playmaker.best` is onboarded to Cloudflare DNS).

Run the exact push worker validation and dry-run commands locally:

```bash
node tests/test_web_push_reminders.js
cd workers/push-reminders
npm ci --no-audit --no-fund
npm run check:deploy
npm run lint:migrations
npm run migrate:local
npm run dry-run
./node_modules/.bin/wrangler deploy --dry-run --env custom_domain
```

### Ops Cron Worker (`workers/ops-cron`) Validation (`.github/workflows/deploy_ops_cron_worker.yml`)

`.github/workflows/deploy_ops_cron_worker.yml` runs a non-privileged `validate` job on `pull_request` (and before every `push` to `main` or `workflow_dispatch` deploy) using the lockfile-pinned `wrangler` in `workers/ops-cron/package.json` (`workers/ops-cron/package-lock.json`), and verifies `GET https://ops.playmaker.best/health` after syncing runtime secrets.

Run the exact Ops Cron Worker validation and dry-run commands locally:

```bash
node tests/test_ops_cron_worker.js
cd workers/ops-cron
npm ci --no-audit --no-fund
npm run dry-run
```

### Ops Watchdog & Scheduled Workflow Parity (`.github/workflows/ops_watchdog.yml`)

Every scheduled GitHub Actions workflow (`on.schedule`) in `.github/workflows/*.{yml,yaml}` must be registered by its exact top-level `name:` in both:
- `MONITORED_WORKFLOWS` in `scripts/ops_issue_sync.py` (with `slug`, `domain`, `severity`, and workflow-specific `remediation`; keep `DEFAULT_LABELS` synchronized with all `domain` and `severity` labels), and
- `on.workflow_run.workflows` in `.github/workflows/ops_watchdog.yml`.

If a scheduled workflow is intentionally excluded from Ops Watchdog (such as `ops_watchdog.yml` itself), add its filename and rationale to `UNMONITORED_SCHEDULED_WORKFLOWS` in `scripts/ops_issue_sync.py`. Whenever you add or rename a scheduled workflow, verify two-way parity locally before pushing (enforced in the `python-stdlib-tests` CI job):

```bash
python3 scripts/run_unittest.py --fail-on-skip tests/test_ops_issue_sync.py
```

## Python Dependencies & Workflow Validation

- **Python version**: `.python-version` (`3.13`) is the single source of truth for all GitHub Actions workflows (`.github/workflows/ci.yml`, `.github/workflows/deploy.yml`, `.github/workflows/deploy_ops_cron_worker.yml`, `.github/workflows/deploy_push_worker.yml`, `.github/workflows/daily_puzzle_ai_audit.yml`, `.github/workflows/league_pack_ai_audit.yml`, `.github/workflows/daily_shorts_reels.yml`, `.github/workflows/auto_reply_comments.yml`, `.github/workflows/lint.yml`, `.github/workflows/weekly_fixtures_sync.yml`, `.github/workflows/sync_approved_overrides.yml`, `.github/workflows/sync_branch_protection.yml`, `.github/workflows/sync_cronjob_org.yml`, `.github/workflows/weekly_outreach_discovery.yml`, `.github/workflows/daily_outreach_attribution_rollup.yml`, `.github/workflows/outreach_ops.yml`, `.github/workflows/fetch_footballer_broll.yml`, `.github/workflows/ops_watchdog.yml`, `.github/workflows/data_freshness_sla.yml`, `.github/workflows/live_prod_canary.yml`, and `.github/workflows/sync_free_football_data.yml`).
- **Dependency manifests**:
  - `requirements.in` is the human-editable list of direct Python dependencies.
  - `requirements.txt` is the fully pinned lockfile generated by `pip-compile` (from `pip-tools`). Do not hand-edit `requirements.txt`.
- **Installing dependencies locally**:

```bash
python3 -m pip install -r requirements.txt
```

- **Updating or adding a Python dependency**:
  1. Edit `requirements.in` with the direct package name (or constraint).
  2. Using Python 3.13 with `pip-tools` installed (`python3 -m pip install pip-tools`), regenerate `requirements.txt`:

```bash
pip-compile --output-file=requirements.txt requirements.in
```

  3. Commit both `requirements.in` and `requirements.txt`. GitHub Actions automatically invalidates both the `pip` cache and the Playwright browser cache (keyed on the pinned `playwright==...` version in `requirements.txt`) when versions change.

- **Automated dependency updates (`.github/dependabot.yml`)**:
  - Dependabot monitors seven ecosystems/directories on a weekly schedule (`open-pull-requests-limit: 5` per entry):
    - `github-actions` at `/` (GitHub Actions workflow pins)
    - `npm` at `/` (`package.json` and `package-lock.json`)
    - `npm` at `/video_engine` (`video_engine/package.json` and `video_engine/package-lock.json`)
    - `npm` at `/workers/push-reminders` (`workers/push-reminders/package.json` and `workers/push-reminders/package-lock.json`)
    - `npm` at `/workers/ops-cron` (`workers/ops-cron/package.json` and `workers/ops-cron/package-lock.json`)
    - `pip` at `/` (`requirements.in` and the `pip-compile` lockfile `requirements.txt`)
    - `pre-commit` at `/` (`.pre-commit-config.yaml` remote hook repositories)
  - All `npm`, `pip`, and `pre-commit` entries group `minor` and `patch` updates (`patterns: ["*"]`, `update-types: ["minor", "patch"]`) into weekly PRs while keeping `major` updates separate for review. `tests/test_ci_parity.py` enforces that all seven ecosystem/directory entries remain configured.

- **Validating GitHub Actions workflow, Dependabot YAML, and repo hygiene locally** (enforced on every PR and push to `main` by the `repo-hygiene` job in `.github/workflows/lint.yml`):

```bash
actionlint
npm run check:hygiene
pre-commit run --all-files
```

If `actionlint` is not installed locally, `pre-commit run actionlint --all-files` runs pinned `actionlint` automatically, or you can verify basic YAML syntax (including `.github/dependabot.yml`) with:

```bash
python3 -c "import glob, yaml; [yaml.safe_load(open(p)) for p in glob.glob('.github/workflows/*.yml') + glob.glob('.github/workflows/*.yaml') + ['.github/dependabot.yml']]; print('YAML OK')"
```

## PR Auto-Update & Auto-Merge Workflow

Standard merge workflow on `main`: GitHub blocks manual merge while any required aggregator check is pending or failing. `.github/rulesets/main-branch-protection.json` enforces `strict_required_status_checks_policy: false`, so conflict-free PRs targeting `main` do not require branch updates before merge. `.github/workflows/auto-merge-prs.yml` enables native **GitHub Auto-Merge** using `PR_AUTO_UPDATE_TOKEN` (falling back to `GITHUB_TOKEN`, with job-scoped `contents: write` and `pull-requests: write`) so that auto-merged PRs trigger downstream `on: push` production deployment workflows on `main` (`deploy.yml`, `deploy_ops_cron_worker.yml`, `deploy_push_worker.yml`), and GitHub merges the PR automatically once `CI Gate (All Tests & Builds)`, `Lint Gate (All Checks)`, and `Deploy PR Verification Gate` all pass.

`.github/workflows/auto-update-prs.yml` runs on manual `workflow_dispatch` only (automated `push`, `workflow_run`, `schedule`, and `pull_request` triggers are disabled while `strict_required_status_checks_policy` is `false` so PR bursts do not queue no-op runs):
- Maintainers can invoke **Actions → Auto-Update Open PRs → Run workflow** (`workflow_dispatch`) with an optional `max_updates` input (default `2`, or repository variable `AUTO_UPDATE_MAX_PRS_PER_RUN`) to sync eligible open, non-draft, `behind` PRs targeting `main` using `PR_AUTO_UPDATE_TOKEN` while capping updates at `MAX_UPDATES_PER_RUN` and using `cancel-in-progress: false`.
- Eligible candidates are prioritized with `auto_merge` PRs ahead of `auto-update` labeled PRs. Among `auto_merge` PRs, those whose three required checks (`CI Gate (All Tests & Builds)`, `Lint Gate (All Checks)`, and `Deploy PR Verification Gate`) have already concluded with `success` via `checks.listForRef` sort ahead of failing or pending PRs, ordered by oldest update first. If `checks.listForRef` returns HTTP 403 or another non-401 error, the workflow emits a warning and falls back cleanly to the `auto_merge` + oldest-updated sort order.
- HTTP 401 errors fail fast, while HTTP 403 errors (including PRs modifying `.github/workflows/*` without `workflow` scope) emit a warning and skip cleanly without aborting remaining PRs.

Validate auto-update, auto-merge, and branch protection parity locally:

```bash
actionlint
npm run check:hygiene
node tests/test_auto_update_prs.js
node tests/test_auto_merge_prs.js
npm run test:js
python3 scripts/sync_branch_protection.py --validate
python3 scripts/run_unittest.py --fail-on-skip tests/test_sync_branch_protection.py tests/test_ci_parity.py
```

Required GitHub repository settings (personal account, no organization transfer needed):
1. **Settings → Rules → Rulesets** (versioned specification at `.github/rulesets/main-branch-protection.json`): Enable **Require status checks to pass before merging** with **Require branches to be up to date before merging** disabled (`strict_required_status_checks_policy: false`) targeting `~DEFAULT_BRANCH` with GitHub Actions (`integration_id: 15368`) and no default administrator bypass (`bypass_actors: []`), requiring the three per-workflow aggregator checks:
   - From `.github/workflows/ci.yml` (`ci-gate`): `CI Gate (All Tests & Builds)` — aggregates `python-stdlib-tests`, `js-tests`, `css-build-check`, `video-engine-build`, `python-pipeline-tests`, and `playwright-e2e-shard`.
   - From `.github/workflows/lint.yml` (`lint-gate`): `Lint Gate (All Checks)` — aggregates `python`, `javascript`, `typescript`, and `repo-hygiene` (which runs `python3 scripts/sync_branch_protection.py --validate` on every `pull_request` so broken ruleset or aggregator edits fail before merge).
   - From `.github/workflows/deploy.yml` (`deploy-pr-gate`): `Deploy PR Verification Gate` — aggregates `detect_changes`, `compile_and_stage`, `verify_daily_puzzles`, and `verify_puzzle_integrity` on `pull_request` runs.

   Validate the versioned ruleset specification, workflow hygiene, and aggregator parity locally:

   ```bash
   actionlint
   npm run check:hygiene
   python3 scripts/sync_branch_protection.py --validate
   python3 scripts/run_unittest.py --fail-on-skip tests/test_sync_branch_protection.py tests/test_ci_parity.py
   ```

   Compare against or apply to the live GitHub repository ruleset via `gh api` (repository admin; apply only after any PR introducing new aggregator checks has merged to `main`):

   ```bash
   python3 scripts/sync_branch_protection.py --diff
   python3 scripts/sync_branch_protection.py --apply
   # Opt-in: apply ruleset, verify live diff, and retire legacy classic branch protection on main:
   python3 scripts/sync_branch_protection.py --apply --retire-classic
   # Or retire legacy classic protection standalone (refuses deletion unless active ruleset is verified in sync):
   python3 scripts/sync_branch_protection.py --retire-classic
   # Equivalent direct gh api inspection command:
   gh api -H "Accept: application/vnd.github+json" repos/shahakz11/FootyArcade/rulesets
   ```

   Automated drift audits, opt-in GitOps reconciliation, and drift alerting are handled by `.github/workflows/sync_branch_protection.yml`:
   - **Opt-in GitOps auto-reconcile on `push` to `main` (`ENABLE_RULESET_AUTO_SYNC`)**: On `push` to `main` for ruleset/script/aggregator workflow paths, if repository variable `ENABLE_RULESET_AUTO_SYNC` equals `true` and secret `ADMIN_RULESET_TOKEN` is set, the workflow runs `--validate`, applies `.github/rulesets/main-branch-protection.json` with `--apply`, and verifies zero drift with `--diff` (it never auto-retires legacy classic protection on `push`). When `ENABLE_RULESET_AUTO_SYNC` is unset/false or `ADMIN_RULESET_TOKEN` is absent, `push` runs fall back to read-only `--diff` mode.
   - **Daily read-only drift audit (`schedule` at `06:30 UTC`)**: Always runs `python3 scripts/sync_branch_protection.py --diff` (even if `ENABLE_RULESET_AUTO_SYNC=true`) so out-of-band GitHub UI edits trigger drift alerts instead of silent overwrites.
   - **Automated drift & token-expiry GitHub issue alerting (`drift-alert` job)**: Runs with job-scoped `issues: write` permission (while top-level workflow permissions remain `contents: read`) using `GITHUB_TOKEN`. Whenever a run detects missing rulesets, live drift, missing tokens, or HTTP 401/403 token errors, it opens or updates a single deduplicated tracking issue (labeled `branch-protection-drift`) with the unified diff and remediation steps. Once a clean `--diff` (or verified `--apply`) run succeeds, the job automatically posts a resolution comment and closes any open tracking issue.
   - **One-time bootstrap & opt-in apply/classic retirement via `workflow_dispatch`**: Open **Actions → Sync & Audit Branch Protection Ruleset → Run workflow**, choose `action: diff` (read-only audit, default) or `action: apply` (validates `.github/rulesets/main-branch-protection.json`, applies the ruleset using `ADMIN_RULESET_TOKEN`, and runs a mandatory post-apply `--diff` verification pass). For the initial bootstrap, run `action: apply` with `retire_classic: true` (honored only in `workflow_dispatch` with `action: apply`) to run `python3 scripts/sync_branch_protection.py --retire-classic` after post-apply `--diff` verification succeeds, then set repository variable `ENABLE_RULESET_AUTO_SYNC=true` in **Settings → Secrets and variables → Actions → Variables**.
   - **Required secret & token rotation for `action: apply`**: Store `ADMIN_RULESET_TOKEN` in **Settings → Secrets and variables → Actions** — a fine-grained Personal Access Token scoped to this repository with **Administration: Read and write** permission. Rotate the token before expiration by generating a replacement repository-scoped fine-grained PAT with **Administration: Read and write**, updating the `ADMIN_RULESET_TOKEN` secret, revoking the superseded PAT, and verifying via **Actions → Sync & Audit Branch Protection Ruleset → Run workflow** (`action: diff`).
   - **Retiring legacy classic branch protection on `main`**: `scripts/sync_branch_protection.py --diff` inspects `repos/shahakz11/FootyArcade/branches/main` and emits a warning whenever legacy classic branch protection rules remain enabled alongside the active ruleset. Once `Main Branch Protection` is active and `--diff` passes, retire the legacy classic rule via `workflow_dispatch` (`action: apply`, `retire_classic: true`), via CLI (`python3 scripts/sync_branch_protection.py --retire-classic`, which refuses deletion if the active ruleset is missing or drifted), or manually in **Settings → Branches → Branch protection rules → `main` → Delete** (`gh api -X DELETE repos/shahakz11/FootyArcade/branches/main/protection`), then confirm `gh api repos/shahakz11/FootyArcade/branches/main --jq '.protection'` reports `enabled: false`.
2. **Settings → General → Pull Requests**: Enable **Allow auto-merge**.
3. **Settings → Secrets and variables → Actions**: Add `PR_AUTO_UPDATE_TOKEN` — a fine-grained Personal Access Token scoped to this repository with **Contents: Read and write** and **Pull requests: Read and write**. A PAT is required because actions executed with the default `GITHUB_TOKEN` do not trigger downstream workflows: branch updates in `.github/workflows/auto-update-prs.yml` would not trigger `pull_request` CI workflows (`ci.yml`, `lint.yml`, `deploy.yml`), and auto-merges in `.github/workflows/auto-merge-prs.yml` would not trigger `on: push` production deployment workflows on `main` (`deploy.yml`, `deploy_ops_cron_worker.yml`, `deploy_push_worker.yml`). Also add `ADMIN_RULESET_TOKEN` (**Administration: Read and write**) to enable `action: apply` runs and set repository variable `ENABLE_RULESET_AUTO_SYNC=true` to enable GitOps auto-reconciliation on `push` to `main` in `.github/workflows/sync_branch_protection.yml`.
