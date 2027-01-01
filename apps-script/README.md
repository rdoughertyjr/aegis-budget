# Deploying `Scheduler.gs` (2 Minutes)

This unified [`Scheduler.gs`](./Scheduler.gs) preserves **100% of your existing automation** (ADB credit card interest, USAA Debt Loan auto-split, Gmail paperless bill scanner, monthly wrap-up email with 1/3/5-year pace projections, debt forecast rollover, and checkbox resets) while adding v3 security and API upgrades.

1. Open your **Household Budget & Master Operating Ledger** Google Sheet.
2. Go to **Extensions → Apps Script**.
3. Replace the contents of `Scheduler.gs` with [`Scheduler.gs`](./Scheduler.gs).
4. Open **Project Settings** (gear icon) → **Script Properties** → add:
   - **`AEGIS_API_TOKEN`** *(required)*: a strong random passphrase (24+ characters).
   - **`AEGIS_REPORT_EMAIL`** *(optional)*: email address for the monthly wrap-up email (falls back to your signed-in Google account email if omitted).
5. Click **Deploy → Manage deployments → Edit (pencil icon)**:
   - **Version**: **New version**
   - **Execute as**: **Me**
   - **Who has access**: **Anyone** (required so GitHub Pages can reach it; access is protected by `AEGIS_API_TOKEN`)
   - Click **Deploy** and copy the Web App URL ending in `/exec`.
6. Your existing time-driven triggers stay intact (or run `installAllTriggers()` once if you need to recreate them: 6 AM daily poster, 7 AM Gmail scanner, 1st-of-month 1 AM wrap-up & rollover).
7. Open Aegis Budget → **Settings** (gear icon), paste your Web App URL + `AEGIS_API_TOKEN`, test, and save. Use **Copy Setup Link** to configure your phone in one tap.

> **Security note**: Never commit your Web App URL, `AEGIS_API_TOKEN`, or `AEGIS_REPORT_EMAIL` to a public repo.
