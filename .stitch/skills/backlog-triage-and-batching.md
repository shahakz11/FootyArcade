---
id: backlog-triage-and-batching
description: Triage Stitch Loop backlogs near the 12-task cap, retire completed/superseded tasks, batch P2/P3 work, and use canonical GA4 property 545336808 and Wave 1-3 observability sources.
---

# Backlog Triage, Task-Cap Discipline & Telemetry Sources (Stitch Loop Skill)

Use this skill whenever triaging priorities, refreshing workspace snapshots, or opening new tasks on Playmaker (`shahakz11/FootyArcade` / `playmaker.best`).

## 1. Canonical Analytics & Observability Sources (Always Use Current IDs)

- **GA4 Active Property ID:** **`545336808`**
  - **NEVER** query legacy disabled GA4 property `400986784`.
- **Live Production Health & Telemetry Endpoints:**
  - **Playmaker Site & Canary:** `Live Production Canary` (`.github/workflows/live_prod_canary.yml`) runs automatically after every Hosting deploy and daily at `01:30 UTC`.
  - **GAS Backend Health:** `GET https://script.google.com/macros/s/AKfycbxEG3jA0QduSlh3ZmMR-98lTK1i4AbO-FgmFpymlJTof_8DZpZdmODSto0Q4NTyX7_7OA/exec?action=health` (returns `cacheHealthy` and `varKeyOutageCached`).
  - **GAS Deep Diagnostics (Admin Token):** `POST type: "diagnostics"` (sheet row/col counts, installed triggers) and `POST type: "run_maintenance"` (`dryRun: true|false`).
  - **Outreach Health (Outreach Token):** `POST action: "get_outreach_health"` (MailApp remaining quota, bounce circuit breaker state, per-tab counts).
  - **Edge Observability & Cron Worker:** `https://ops.playmaker.best/health`, `POST https://ops.playmaker.best/api/obs/csp` (wired via `firebase.json` `report-uri` / `Reporting-Endpoints`), `POST https://ops.playmaker.best/api/obs/rum`, and Bearer-protected `GET https://ops.playmaker.best/api/obs/summary`.
  - **Push Worker Health:** `GET https://push.playmaker.best/api/push/health` (enforced strictly by `Live Production Canary`).
  - **Automated CI / PR Alerts:** Open GitHub Issues labeled `ops-watchdog` (managed by `.github/workflows/ops_watchdog.yml` & `scripts/ops_issue_sync.py`, including `Live Production Canary`, `Data Freshness SLA Audit`, and `Deploy Ops Cron Worker (Cloudflare)`).
  - **Dataset Freshness:** Weekly `Data Freshness SLA Audit` (`.github/workflows/data_freshness_sla.yml` & `scripts/check_data_freshness.py`).
  - **Ignore Unused Standalone GCP MCPs:** Playmaker does not use Firestore (it runs on static Firebase Hosting + GAS + Cloudflare D1), and GA4 `545336808` + GSC already work through the Playmaker growth integration. Do not file tasks for `401`/`403` errors on standalone `gcp-logging-mcp`, `gcp-firestore-mcp`, `google-analytics-data-mcp`, or `google-search-console-mcp`.

## 2. Clearing the 12-Task Cap Bottleneck

When a priority loop reaches **10+ active tasks** (approaching the 12-task cap):
1. **Audit & close completed/superseded tasks first:** Check recent merged PRs on `main` and close any task whose fix has already shipped (e.g., pre-consent replay `#1353`, PT-BR slug map `#1363`, free-tier Gemini resilience `#1332`, Cloudflare `ops-cron` `#1382`, client `localStorage`/SW guards `#1392`).
2. **Batch related P2/P3 tasks:** Merge 2–3 closely related low-priority micro-tasks in the same subsystem (e.g., CSS tweaks or copy polish) into a single batched task rather than holding separate slots.
3. **Never bury P0/P1 findings in "deferred leads" notes:** If a P0/P1 outage or data-integrity defect is discovered on a capped loop, immediately demote/merge a P3 task so the P0/P1 defect gets a tracked task slot.

## 3. $0 Free-Tier Operating Constraint

- **Gemini API:** Keep on the **$0 free tier** (no paid billing upgrades). CI audits use `AUDIT_GEMINI_API_KEY` (2nd free GCP project) and live AI VAR uses `GEMINI_API_KEY` / `VAR_GEMINI_API_KEY`, both preferring `gemini-2.5-flash-lite` first.
- **Cron & Observability:** Use Cloudflare Free Tier (`workers/ops-cron/` and `workers/push-reminders/`) + GitHub Actions instead of paid APM or external cron services.
