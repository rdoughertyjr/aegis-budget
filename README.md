# Aegis Budget

A zero-build, mobile-first household budgeting PWA powered by **Google Sheets + Google Apps Script** and hosted for free on **GitHub Pages**.

## Privacy Model (Free Public GitHub Pages)
- **Zero personal financial data in this repository**: No `snapshot.json`, no hardcoded Apps Script URL, no hardcoded bills/paychecks/account names, and no GitHub Actions committing your ledger publicly.
- **Token-gated backend**: [`apps-script/Scheduler.gs`](apps-script/Scheduler.gs) checks `AEGIS_API_TOKEN` (stored in Apps Script **Script Properties**) on every `GET` and `POST` request.
- **Browser-local config**: Your Web App URL and access token live solely in `localStorage`. Use **Settings → Copy Setup Link** to configure another device via a URL `#setup=...` hash fragment (never sent to GitHub servers and immediately wiped from the address bar).
- **Safe public preview**: Visitors without a connection configured see a **Connect My Google Sheet** prompt and a synthetic **Demo Mode**.

## Features
- **Envelopes Dashboard**: Next 4 scheduled rotation items, Safe Daily Spend KPI, progress bars, and envelope drilldown history.
- **Accounts & Debt Payoff Forecast**: Budget vs. bank-cleared two-balance tracking, plus a **Debt Payoff & Savings Forecast** Chart.js curve and per-account APR/payoff cards read straight from the `Debt Payoff & Forecast` sheet tab.
- **Monthly Bills & Annual Subscriptions**: Auto/manual bill checklist with one-tap posting and dynamically synced annual subscriptions + monthly sinking fund reserve.
- **History & Reconciliation**: Search, envelope/account filters, **Pending Only** toggle, running balances, inline pending checkmarks, edit/delete modals, paginated older history loading, and **CSV export**.
- **Spending & Income Trends**: Weekly/monthly bar charts with envelope target overlays and offline local fallback.
- **Fast Logging & Offline Queue**: Expense (with 2-envelope split), Income, and 2-sided Transfers; future dates auto-stage; real CORS JSON error reporting (no silent `no-cors` failures); offline write queue with retry/clear UI.
- **PWA Polish**: Matching light/dark theme toggle, local SVG/PNG shield icons, Android Share Target, and home-screen shortcuts.

## Structure
```
index.html             Semantic app shell
css/styles.css         Light + dark theme stylesheet
js/
  app.js               Bootstrap, navigation, events, URL hash import
  api.js               Token-authenticated GET/POST (text/plain simple CORS)
  charts.js            Trends + Debt Payoff waterfall charts (Chart.js)
  state.js             Shared state, learned payee routing, synthetic demo data
  storage.js           localStorage config, cache, offline queue, theme
  ui-modals.js         Confirm, Edit, and Settings modals
  utils.js             escapeHtml, currency/date helpers, CSV export, toast
  views.js             All tab renderers
apps-script/
  Scheduler.gs              Drop-in Google Apps Script backend (v3)
  README.md            2-minute deployment & security setup guide
icons/                 Local SVG and PNG PWA icons
manifest.json          PWA manifest & shortcuts
sw.js                  Service worker (v3)
```

## Quick Setup
Follow [`apps-script/README.md`](apps-script/README.md) to paste `Scheduler.gs`, set `AEGIS_API_TOKEN`, deploy as a Web App, and connect from **Settings** in the app.