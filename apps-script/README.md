# Deploying `Scheduler.gs` v4 (2 Minutes)

This unified [`Scheduler.gs`](./Scheduler.gs) preserves **100% of your existing automation** (ADB credit card interest, USAA Debt Loan auto-split, Gmail paperless bill scanner, monthly wrap-up email with 1/3/5-year pace projections, debt forecast rollover, and checkbox resets) and adds the full v4 suite:

- **Security**: `AEGIS_API_TOKEN` authentication on every `GET`/`POST` + `LockService` write locking.
- **Auto-created helper tabs** (no manual setup required):
  - `Audit Log` — records automated posts, ADB interest, Gmail updates, outlier skips, mobile edits/deletes & `moveMoney`.
  - `Bill History` — tracks every recurring bill change + instant email alert on price hikes (`>5%` and `>$5`).
  - `Net Worth Log` — monthly snapshots of Cash, Credit Cards, Loans, Total Debt, Liquid Runway, and Net Worth.
  - `Merchant Aliases` *(optional, create yourself with columns `Raw Pattern | Canonical Name`)* — normalizes duplicate payee names (e.g. `WM SUPERCENTER` → `Walmart`).
- **New emails**: Sunday **Weekly Digest** (`sendWeeklyDigestEmail`) + **Jan 1 Year-in-Review** (`sendYearInReviewEmail` inside `runMonthlyRolloverAndSummary()`).
- **New API fields**: `limit` on credit cards, `adbInterestThisCycle`, `annualSubs` sinking-fund progress (`fundedSoFar`, `daysUntilRenewal`, `monthlyReserve`), `billAlerts`, `netWorthHistory`, and `action: "moveMoney"`.

## Setup Steps
1. Open your **Household Budget & Master Operating Ledger** Google Sheet → **Extensions → Apps Script**.
2. Replace `Scheduler.gs` with [`Scheduler.gs`](./Scheduler.gs).
3. In **Project Settings → Script Properties**, add:
   - **`AEGIS_API_TOKEN`** *(required)*: strong random passphrase (24+ chars).
   - **`AEGIS_REPORT_EMAIL`** *(optional)*: email for alerts, Sunday digest, monthly wrap-up, and Jan 1 Year-in-Review (defaults to your signed-in Google email).
4. **Deploy → Manage deployments → Edit → New version → Web app**:
   - **Execute as**: `Me`
   - **Who has access**: `Anyone` (gated by `AEGIS_API_TOKEN`)
5. Run **`installAllTriggers()`** once to register the 4 triggers:
   - Daily 6 AM: `postScheduledTransactions`
   - Daily 7 AM: `syncPaperlessBillsFromGmail`
   - Weekly Sunday 5 PM: `sendWeeklyDigestEmail`
   - Monthly 1st 1 AM: `runMonthlyRolloverAndSummary`
6. Open Aegis Budget → **Settings** (gear icon) → paste your Web App URL + `AEGIS_API_TOKEN` → **Test Connection → Save & Sync**.
