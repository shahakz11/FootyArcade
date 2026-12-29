# Playmaker Outreach Google Apps Script (`gas_outreach/`)

Container-bound Google Apps Script project powering tri-locale (`Outreach - Spanish`, `Outreach - English`, and `Outreach - Portuguese`) partner outreach, idempotent sheet synchronization, resumable batch email dispatch, and Gmail bounce detection.

## Project Identifiers & Isolation

This project is **completely separate** from the Playmaker backend Web App script in `gas/`:

| Project | Clasp Config | `rootDir` | Script ID | Deploy Script |
| --- | --- | --- | --- | --- |
| **Outreach (this directory)** | Root `.clasp.json` | `gas_outreach` | `1QgXgt2vedJ9zB_KXszSSKlRtM9qiOp9o-K9zqgZ3bGh05Jpw0x6lFlJt` | `scripts/deploy_gas_outreach.py` |
| **Playmaker Backend** | `gas/.clasp.json` | `.` (inside `gas/`) | `1spPqr-OJaBXN_Mf8wUsep5u-acjvt_eUTIe-bptdNZvGsN9e29Xd0cq7` | `scripts/deploy_gas.py` |

- **Bound Spreadsheet ID**: `1ZNJ57i7kVUYrdW4q4S3lRe4NqYUM7-lL4RQtSzX0_8Q`
- Both deploy scripts strictly validate `scriptId` (and `rootDir` for outreach) so cross-project pushes are rejected automatically.

## Local Validation & Manual `clasp push`

Always run outreach pushes from the **repository root** via `scripts/deploy_gas_outreach.py`:

```bash
# Validate root .clasp.json and gas_outreach/appsscript.json without pushing
python3 scripts/deploy_gas_outreach.py --dry-run

# Push gas_outreach/ to Google Apps Script (requires local ~/.clasprc.json)
python3 scripts/deploy_gas_outreach.py
```

If you have not authenticated `clasp` locally yet:

```bash
npx @google/clasp@3.4.1 login
```

## Automated CI Deployment & `CLASPRC_JSON` Setup

`.github/workflows/deploy.yml` runs the `deploy_gas_outreach` job automatically on every push to `main` that modifies any of:

- `gas_outreach/**`
- `.clasp.json`
- `scripts/deploy_gas_outreach.py`

You can also trigger an on-demand push via **Actions → Deploy Playmaker to Firebase Hosting → Run workflow** with `deploy_gas_outreach: true`.

The `deploy_gas_outreach` job is intentionally independent of the Firebase Hosting `deploy` job so outreach credential rotation or OAuth re-authorization never blocks production website deploys.

### Configuring or Rotating `CLASPRC_JSON`

1. Authenticate locally with the Google account that owns the outreach Apps Script project:
   ```bash
   npx @google/clasp@3.4.1 login
   ```
2. Copy the full JSON contents of `~/.clasprc.json`.
3. Save it in GitHub → **Settings → Secrets and variables → Actions → `CLASPRC_JSON`**.
4. In CI, `deploy_gas_outreach` writes `$HOME/.clasprc.json` with `umask 077` and `chmod 600`, executes `python3 scripts/deploy_gas_outreach.py`, and deletes `$HOME/.clasprc.json` in an `if: always()` cleanup step.

## One-Time Manual OAuth Re-Authorization (After Scope Changes)

`gas_outreach/appsscript.json` declares `https://www.googleapis.com/auth/script.scriptapp` (for deduplicated `ScriptApp` triggers) and `https://www.googleapis.com/auth/userinfo.email` (so `Session.getEffectiveUser().getEmail()` works in time-driven trigger runs and skips self-sent messages during reply/opt-out scanning).

Whenever a new OAuth scope is added to `appsscript.json`, Google Apps Script requires a **one-time manual re-authorization** by the script owner:

1. Open the bound Google Spreadsheet (`1ZNJ57i7kVUYrdW4q4S3lRe4NqYUM7-lL4RQtSzX0_8Q`).
2. Navigate to **Extensions → Apps Script**.
3. Run any function from the editor (or click an item in the **⚽ Playmaker Outreach** Sheets menu).
4. Complete the Google OAuth consent prompt to grant the updated `script.scriptapp` and `userinfo.email` permissions.

Until this one-time authorization is completed, batch sends still deliver emails and flush `SENT` rows safely, logging a non-fatal warning if trigger creation is denied.

## Script Properties Reference

Configure these in **Apps Script → Project Settings → Script Properties**:

| Property | Default | Purpose |
| --- | --- | --- |
| `OUTREACH_API_TOKEN` | *(unset — fails closed)* | Shared secret required in JSON body (`token`) for `doPost()` web app requests. `doGet()` always fails closed. |
| `OUTREACH_SENDER_NAME` | *(required — blocks send if empty)* | Named human sender displayed in the `From` header (passed as `name` to `GmailApp.sendEmail()` and dynamic signatures). |
| `OUTREACH_REPLY_TO` | *(required — blocks send if empty/invalid)* | Valid reply-to email address passed as `replyTo` to `GmailApp.sendEmail()` and recognized as a self-sent address in thread scanning. |
| `OUTREACH_POSTAL_ADDRESS` | *(optional — omitted if empty)* | Optional physical mailing address; when configured, injected into outbound emails and dynamic templates without hardcoding personal addresses in source control. When unset or empty, the `Mailing address:` / `Dirección postal:` line is omitted cleanly. |
| `OUTREACH_BATCH_SEND_CAP` | `25` | Maximum emails sent per single execution of `batchSendActiveTabOutreach()`. |
| `OUTREACH_QUOTA_RESERVE` | `15` | Minimum `MailApp.getRemainingDailyQuota()` buffer preserved; sending halts at or below this threshold. |
| `OUTREACH_AUTO_RESUME_ENABLED` | `true` | When `true`, schedules a deduplicated one-shot trigger (`resumeBatchSendOutreach`) 2 minutes later if a batch stops on `time_limit` (270s execution budget). Set to `false` to disable automatic time-limit resumes. |
| `OUTREACH_AUTO_RESUME_BATCH_CAP` | `false` | When `true`, schedules a deduplicated one-shot trigger (`resumeBatchSendOutreach`) for the next 24-hour window if a batch stops on `batch_cap`. Keep `false` for manual operator pacing. |
| `OUTREACH_RESUME_TAB` | *(managed automatically)* | Stores the target tab name (`Outreach - Spanish`, `Outreach - English`, or `Outreach - Portuguese`) for headless `resumeBatchSendOutreach` trigger invocations; cleared automatically on completion. |
| `OUTREACH_BOUNCE_WINDOW_FLOOR_ISO` | *(managed automatically)* | Optional ISO timestamp watermark written by `clearBounceCircuitBreakerCooldown()` (Playmaker Outreach menu item 13 or authenticated `doPost` action `clear_bounce_circuit_breaker`). Rolling bounce-rate evaluation counts only emails sent at or after the later of the 14-day cutoff and this watermark, ignoring older untimestamped rows. |

### Optional Bulk-Volume `List-Unsubscribe` Headers

Standard `GmailApp.sendEmail()` supports `name` and `replyTo` (both configured above) plus localized body opt-out and GDPR privacy disclosures, but does not expose arbitrary custom MIME headers such as `List-Unsubscribe` / `List-Unsubscribe-Post`. If outbound volume scales to bulk thresholds requiring RFC 8058 one-click `List-Unsubscribe` headers, enable the **Gmail Advanced Service** (`Gmail` v1) in Apps Script and dispatch raw RFC 2822 MIME payloads via `Gmail.Users.Messages.send()`.

## Operator Workflow in Google Sheets

1. **Sync Leads (Idempotent)**: Click **1. Inicializar pestaña 'Outreach - Spanish'**, **2. Inicializar pestaña 'Outreach - English'**, or **2b. Inicializar pestaña 'Outreach - Portuguese'** in the **⚽ Playmaker Outreach** menu.
   - Missing leads are appended in a single batched write.
   - Templates (`Category`, `Fallback Channel`, `Fallback URL / Handle`, `Subject`, `Email Body`) are refreshed **only** on `READY` and `PENDING_REVIEW` rows.
   - Terminal and non-refreshable rows (`SENT`, `BOUNCED`, `UNSUBSCRIBED`, `FALLBACK_SENT`, `SKIP`, `NEEDS_FALLBACK`, `ERROR`) are preserved untouched.
   - A summary alert reports exact `added`, `updated`, and `preserved` counts.
2. **Send Batch**: Click **4. Enviar correos pendientes (Pestaña Activa)**.
   - Blank subjects or bodies are blocked before calling `GmailApp.sendEmail()` and marked `ERROR`.
   - Every `SENT`, `SKIP`, and `ERROR` status update is flushed immediately via `SpreadsheetApp.flush()`.
   - A concise summary dialog is displayed via `ui.alert()` when invoked interactively.
   - If stopped early on `time_limit` (or `batch_cap` when `OUTREACH_AUTO_RESUME_BATCH_CAP=true`), any prior pending resume trigger is deleted before creating a single one-shot `ScriptApp` trigger.
3. **Monitor Bounces & Retry Errors**: Use menu items **5** (`detectAndMarkBounces`) and **6** (`resetErrorsToReady`).
