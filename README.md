# ⚽ Playmaker - Top Transfers Guessing Game

An entirely free, serverless, and autonomous football player transfer guessing game based on the Kaggle `davidcariboo/player-scores` dataset.

---

## 🛠️ Project Structure

- `index.html`: The main landing page pointing to active challenges.
- `games.json`: Configuration defining available games (now streamlined to Top Transfers).
- `build_transfer_datasets.py`: Preprocessing script that reads the local cached `player-scores` dataset (from `KAGGLEHUB_CACHE` or `~/.cache/kagglehub`), generates daily challenge CSVs, and exports `all_players.json` for autocomplete suggestions.
- `fetch_daily.py`: The build script that compiles `templates/top_transfers_template.html` to `games/top_transfers.html` with today's target club/nationality and player list.
- `templates/top_transfers_template.html`: The game UI template.

---

## 🚀 Quick Start

### 1. Install Dependencies
Ensure you have the required Python libraries installed:
```bash
pip install pandas
```

### 2. Build Preprocessed Files from Local Cached Dataset
Run the preprocessor script against your local cached `davidcariboo/player-scores` archive (resolved via `KAGGLEHUB_CACHE` or `~/.cache/kagglehub`) to generate the database:
```bash
python3 build_transfer_datasets.py
```
This produces:
- `daily_transfer_games.csv`
- `daily_nationality_transfer_games.csv`
- `all_players.json`

### 3. Compile the Daily Puzzle
Execute the fetch script to inject the daily game data and player lists into the final HTML:
```bash
python3 fetch_daily.py
```
Options available:
- `--offset N`: Offset today's date by `N` days to preview future puzzles.
- `--puzzle N`: Force compile a specific puzzle index (1-180).
- `--random`: Compile a random puzzle index.

### 4. Preview the Game Locally
Start a lightweight local server to play:
```bash
python3 -m http.server 8000
```
Open [http://localhost:8000](http://localhost:8000) in your web browser.

### 5. Local Lint, Format, Typecheck & Pre-Commit Hooks
See [`AGENTS.md`](AGENTS.md) for installing `pre-commit` hooks and running the local Ruff, ESLint, Prettier, and TypeScript (`tsc --noEmit`) checks (`npm run check:all`).

---

## 🚢 Deployment & Release Commands

Playmaker deploys the Google Apps Script backend **before** Firebase Hosting so frontend releases never outpace backend endpoints.

### Local Commands
- `npm run predeploy:gas` — Syncs `google-apps-script.js` to `gas/Code.js` and validates `gas/.clasp.json` and `gas/appsscript.json` (`python3 scripts/deploy_gas.py --dry-run`).
- `npm run deploy:gas` — Pushes and redeploys the Playmaker Google Apps Script Web App via pinned `@google/clasp` (`python3 scripts/deploy_gas.py`). Pass `-- --strict` to exit non-zero if the post-deploy HTTP health check fails.
- `npm run deploy` — Runs Apps Script deployment first, then stages `dist/` and deploys Firebase Hosting.
- `npm test` — Runs the unittest suite (`python3 -m unittest discover tests`).

### `gas/.clasp.json` vs Root `.clasp.json`
- **`gas/.clasp.json`** targets the Playmaker production Apps Script backend (`1spPqr-OJaBXN_Mf8wUsep5u-acjvt_eUTIe-bptdNZvGsN9e29Xd0cq7`). `scripts/deploy_gas.py` is pinned to this config and deployment ID.
- **Root `.clasp.json`** targets the separate `gas_outreach` project (`1QgXgt2vedJ9zB_KXszSSKlRtM9qiOp9o-K9zqgZ3bGh05Jpw0x6lFlJt`) and is not used for Playmaker deployments.

### GitHub Actions (`CLASPRC_JSON`) Setup
`.github/workflows/deploy.yml` runs `scripts/deploy_gas.py --dry-run` on every run and deploys Apps Script with `--strict` before Firebase Hosting whenever `google-apps-script.js`, `gas/**`, or `scripts/deploy_gas.py` changes on `main`, or when manually dispatched with `deploy_gas: true`.

To enable automated Apps Script deploys in CI:
1. Authenticate locally with `npx @google/clasp login`.
2. Copy the contents of `~/.clasprc.json` into the GitHub repository secret **`CLASPRC_JSON`**.
3. CI writes `$HOME/.clasprc.json` with `chmod 600` for the `deploy_gas` job and deletes it in an `if: always()` cleanup step.

See `AGENTS.md` for full staging, verification, and testing instructions.
