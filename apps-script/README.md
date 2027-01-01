# Deploying `Code.gs` (2 Minutes)

Because Google Apps Script is bound to your Google Sheet, it must be updated from inside the Sheet's editor:

1. Open your **Household Budget & Master Operating Ledger** Google Sheet.
2. Go to **Extensions → Apps Script**.
3. Replace the contents of `Code.gs` with [`Code.gs`](./Code.gs).
4. Open **Project Settings** (gear icon) → **Script Properties** → **Add script property**:
   - **Property**: `AEGIS_API_TOKEN`
   - **Value**: a strong random passphrase (e.g., 24+ random characters).
5. Click **Deploy → Manage deployments → Edit (pencil icon)**:
   - **Version**: **New version**
   - **Execute as**: **Me**
   - **Who has access**: **Anyone** (required so the GitHub Pages frontend can reach it; access is gated by `AEGIS_API_TOKEN`)
   - Click **Deploy** and copy the Web App URL ending in `/exec`.
6. *(Optional)* In **Triggers** (clock icon), add a daily time-driven trigger for `promoteDueFutureTransactions` (e.g., 6:00 AM–7:00 AM) to automatically post due rows from `Scheduled Future`.
7. Open your Aegis Budget web app → **Settings** (gear icon) and paste your Web App URL + `AEGIS_API_TOKEN`.
   - Tip: Click **Copy Quick-Setup Link** to open on your phone in 1 tap (the `#setup=...` hash fragment is never sent to GitHub and is cleared immediately from the address bar).

## Security Note
Never commit your Web App URL or `AEGIS_API_TOKEN` to a public repository. Both are stored solely in your browser's `localStorage` and Apps Script's Script Properties.
