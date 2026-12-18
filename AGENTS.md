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

### Dual `.clasp.json` Configurations (Important)

This repository contains **two separate** clasp configurations:
- **`gas/.clasp.json` (Playmaker production backend)**: Targets Script ID `1spPqr-OJaBXN_Mf8wUsep5u-acjvt_eUTIe-bptdNZvGsN9e29Xd0cq7` and Web App Deployment ID `AKfycbxEG3jA0QduSlh3ZmMR-98lTK1i4AbO-FgmFpymlJTof_8DZpZdmODSto0Q4NTyX7_7OA`. `scripts/deploy_gas.py` always runs from `gas/` and enforces this `scriptId`.
- **Root `.clasp.json` (`gas_outreach` project)**: Targets Script ID `1QgXgt2vedJ9zB_KXszSSKlRtM9qiOp9o-K9zqgZ3bGh05Jpw0x6lFlJt` (`rootDir: "gas_outreach"`). Never run `clasp push` from the repository root when deploying Playmaker.

### CI `CLASPRC_JSON` Secret Setup

`.github/workflows/deploy.yml` automatically deploys Apps Script ahead of Firebase Hosting whenever a push to `main` modifies `google-apps-script.js`, `gas/**`, or `scripts/deploy_gas.py`, or when triggered manually via `workflow_dispatch` with `deploy_gas: true` (midnight cronjob dispatches omit inputs, so `deploy_gas` defaults to `false`).

To configure or rotate the `CLASPRC_JSON` GitHub Actions repository secret:
1. Run `npx @google/clasp login` locally with the Google account that owns the Playmaker Apps Script project.
2. Copy the full JSON contents of `~/.clasprc.json`.
3. Store it in GitHub → **Settings → Secrets and variables → Actions → `CLASPRC_JSON`**.
4. In CI, `deploy_gas` writes `$HOME/.clasprc.json` with `chmod 600`, fails fast if `CLASPRC_JSON` is empty, executes `python3 scripts/deploy_gas.py --strict`, and removes `$HOME/.clasprc.json` in an `if: always()` cleanup step.

## Local Development

- Preview locally from the repository root using `./StartServer.command` or `python3 -m http.server 8000`. Source files remain at the repository root so local preview works without a build step.
- Deploy hosting manually with `npm run deploy:hosting` (or `npm run deploy` for Apps Script + Hosting), which automatically runs `python3 scripts/stage_hosting_dist.py` first.

## Pre-Commit, Linting, Formatting & Typechecking

All Python, JavaScript, and TypeScript code is checked locally via `pre-commit` and enforced in strict mode on every pull request and push to `main` by `.github/workflows/lint.yml`.

### One-Time Setup

```bash
npm ci
npm --prefix video_engine ci
pip install ruff pre-commit
pre-commit install
```

### Verification Commands (Parity with `.github/workflows/lint.yml`)

Run the full polyglot check suite in one command:

```bash
npm run check:all
```

Or run individual checks (these match the exact commands executed by `.github/workflows/lint.yml`):

| Command | Scope | Config |
| --- | --- | --- |
| `ruff check .` | Python lint check across root, `scripts/`, and `tests/` | `pyproject.toml` (`py310`) |
| `ruff format --check .` | Python formatting check | `pyproject.toml` |
| `npm run lint:js` | JavaScript lint check (browser, GAS, Node tests/configs) | `eslint.config.mjs` |
| `npm run format:check` | JavaScript formatting check | `.prettierrc.json`, `.prettierignore` |
| `npm --prefix video_engine run typecheck` | TypeScript strict typecheck (`tsc --noEmit`) | `video_engine/tsconfig.json` |
| `npm run lint` | Runs `npm run lint:js && ruff check .` | `eslint.config.mjs`, `pyproject.toml` |
| `npm run typecheck` | Alias for `npm --prefix video_engine run typecheck` | `video_engine/tsconfig.json` |
| `pre-commit run --all-files` | Runs all pre-commit hooks (YAML/JSON/AST/merge-conflict/whitespace, Ruff, ESLint, Prettier, `tsc --noEmit`) | `.pre-commit-config.yaml` |

Auto-formatting helpers (run before committing when format checks fail):

```bash
ruff format .
npx prettier --write .
```

Notes:
- `google-apps-script.js` is the single tracked Apps Script source file; `gas/Code.js` is a gitignored staging copy generated by `scripts/deploy_gas.py` (`npm run predeploy:gas` / `npm run deploy:gas`). Always deploy through `npm run deploy:gas` or `python3 scripts/deploy_gas.py` rather than running `clasp push` directly inside `gas/`.
- After formatting or editing `games/footy-ui.js`, `games/footy-i18n.js`, or `games/footy-lobby.js`, run `npm run build:runtime` to refresh the minified assets.

## Running Tests

Requires **Python 3.13** (pinned in `.python-version`, standard library only for deploy checks) and **Node.js 22** on `PATH` (matching `.github/workflows/deploy.yml`).

Run the full blocking pull-request CI verification suite locally:

```bash
npm run verify:ci
```

To also validate Google Apps Script sync and clasp configuration (run in the `detect_changes` CI job):

```bash
npm run predeploy:gas
python3 -m unittest tests/test_deploy_gas.py
```

Or run individual CI stages via `scripts/verify_ci.py`:

```bash
python3 scripts/verify_ci.py --stage compile_and_stage
python3 scripts/verify_ci.py --stage verify_daily_puzzles
python3 scripts/verify_ci.py --stage verify_puzzle_integrity
```

Notes:
- Running `npm run verify:ci` (or `--stage compile_and_stage`) executes `fetch_daily.py --max-back-days 7` and `scripts/stage_hosting_dist.py`, which refreshes generated puzzle outputs in the working tree and rebuilds the gitignored `dist/` directory. Review `git status` before committing so unintended generated diffs are not included.
- If you edit shared runtime assets (`games/footy-ui.js`, `games/footy-i18n.js`, `games/footy-lobby.js`, or `games/footy-ui.css`), run `npm run build:runtime` beforehand (as CI does in `compile_and_stage`).

## Python Dependencies & Workflow Validation

- **Python version**: `.python-version` (`3.13`) is the single source of truth for all GitHub Actions workflows (`.github/workflows/deploy.yml`, `.github/workflows/daily_shorts_reels.yml`, `.github/workflows/auto_reply_comments.yml`, and `.github/workflows/lint.yml`).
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

- **Validating GitHub Actions workflow YAML locally**:

```bash
actionlint .github/workflows/*.yml
```

If `actionlint` is not installed locally, you can also verify basic YAML syntax with:

```bash
python3 -c "import glob, yaml; [yaml.safe_load(open(p)) for p in glob.glob('.github/workflows/*.yml')]; print('YAML OK')"
```

