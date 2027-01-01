/**
 * Aegis Budget — Google Apps Script Backend (v3)
 *
 * Setup:
 * 1. Paste into Extensions -> Apps Script in your "Household Budget & Master Operating Ledger" Sheet.
 * 2. In Project Settings -> Script Properties, add:
 *      AEGIS_API_TOKEN = <a strong random passphrase>
 * 3. Deploy -> Manage deployments -> Edit -> New version -> Web app
 *      Execute as: Me
 *      Who has access: Anyone  (required for fetch from GitHub Pages; protected by AEGIS_API_TOKEN)
 * 4. Copy the Web App URL + your AEGIS_API_TOKEN into Aegis Budget -> Settings.
 */

const SHEETS = {
  DASHBOARD: "Interactive Dashboard",
  FUTURE: "Scheduled Future",
  LEDGER: "Expenses & Incomes",
  BILLS: "Monthly Bills by Account",
  DEBT: "Debt Payoff & Forecast"
};

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const INITIAL_MONTHS = 3;

/* ============================== AUTH & RESPONSE HELPERS ============================== */

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getConfiguredToken_() {
  return (PropertiesService.getScriptProperties().getProperty("AEGIS_API_TOKEN") || "").trim();
}

function timingSafeEqual_(a, b) {
  a = String(a || "");
  b = String(b || "");
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function isAuthorized_(providedToken) {
  const expected = getConfiguredToken_();
  if (!expected) {
    // Fail closed if the user hasn't set AEGIS_API_TOKEN yet? Return helpful message from caller.
    return { ok: false, reason: "AEGIS_API_TOKEN is not set in Script Properties." };
  }
  if (!timingSafeEqual_(providedToken, expected)) {
    return { ok: false, reason: "Unauthorized: invalid or missing access token." };
  }
  return { ok: true };
}

function toIso_(val, tz) {
  if (!val) return "";
  if (val instanceof Date && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, tz, "yyyy-MM-dd");
  }
  const s = String(val).trim();
  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return isoMatch[0];
  const parsed = new Date(s);
  if (!isNaN(parsed.getTime())) {
    return Utilities.formatDate(parsed, tz, "yyyy-MM-dd");
  }
  return s;
}

function toNum_(val) {
  if (typeof val === "number") return isFinite(val) ? val : 0;
  const cleaned = String(val || "").replace(/[$,%\s,]/g, "");
  const n = parseFloat(cleaned);
  return isFinite(n) ? n : 0;
}

function parseDayNumber_(text) {
  const m = String(text || "").match(/(\d{1,2})/);
  return m ? parseInt(m[1], 10) : 1;
}

function parseBoolPending_(val) {
  if (val === true || val === 1) return true;
  const s = String(val || "").trim().toLowerCase();
  return s === "1" || s === "true" || s === "yes" || s === "pending";
}

function formatMonthYear_(val, tz) {
  if (!val) return "";
  if (val instanceof Date && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, tz, "MMM yyyy");
  }
  const s = String(val).trim();
  // Handle strings like "Chase\nNov 2028" or "Fri Aug 31 2029 ..."
  const monYear = s.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(?:(\d{1,2})\s+)?(\d{4})\b/i);
  if (monYear) {
    const mon = monYear[1].slice(0, 3);
    const monCap = mon.charAt(0).toUpperCase() + mon.slice(1).toLowerCase();
    return monCap + " " + monYear[3];
  }
  const d = new Date(s);
  if (!isNaN(d.getTime())) {
    return Utilities.formatDate(d, tz, "MMM yyyy");
  }
  return s.replace(/\s+/g, " ");
}

/* ============================== HTTP HANDLERS ============================== */

function doGet(e) {
  const params = (e && e.parameter) || {};
  const auth = isAuthorized_(params.token || "");
  if (!auth.ok) {
    return jsonResponse_({ ok: false, error: auth.reason });
  }

  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const tz = ss.getSpreadsheetTimeZone() || "America/Chicago";
    const mode = String(params.mode || "default").toLowerCase();

    if (mode === "chunk") {
      const before = String(params.before || toIso_(new Date(), tz));
      const months = Math.max(1, Math.min(24, parseInt(params.months || "3", 10) || 3));
      return jsonResponse_(Object.assign({ ok: true }, readTransactionsWindow_(ss, tz, before, months, false)));
    }

    if (mode === "archive") {
      return jsonResponse_(Object.assign({ ok: true }, readTransactionsWindow_(ss, tz, "", 0, true)));
    }

    if (mode === "trends") {
      const start = String(params.start || "2021-01-01");
      const end = String(params.end || toIso_(new Date(), tz));
      const focus = String(params.focus || "OVERALL");
      return jsonResponse_(Object.assign({ ok: true }, computeTrends_(ss, tz, start, end, focus)));
    }

    if (mode === "ping") {
      return jsonResponse_({ ok: true, name: ss.getName(), timestamp: new Date().toISOString() });
    }

    // Default full dashboard payload
    const envelopes = readEnvelopes_(ss);
    const accounts = readAccounts_(ss);
    const billsData = readBillsAndSchedules_(ss, tz);
    const debtData = readDebtForecast_(ss, tz);
    const futureTransactions = readFutureTransactions_(ss, tz);
    const txWindow = readTransactionsWindow_(ss, tz, "", INITIAL_MONTHS, false);

    return jsonResponse_({
      ok: true,
      generatedAt: new Date().toISOString(),
      envelopes: envelopes,
      accounts: accounts,
      paychecks: billsData.paychecks,
      bills: billsData.bills,
      annualSubs: billsData.annualSubs,
      futureTransactions: futureTransactions,
      debtSummary: debtData.debtSummary,
      debtAccounts: debtData.debtAccounts,
      debtTimeline: debtData.debtTimeline,
      transactions: txWindow.transactions,
      hasMore: txWindow.hasMore,
      oldestLoadedDate: txWindow.oldestLoadedDate
    });
  } catch (err) {
    return jsonResponse_({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const rawBody = (e && e.postData && e.postData.contents) ? e.postData.contents : "{}";
    const payload = JSON.parse(rawBody);

    const auth = isAuthorized_(payload.token || "");
    if (!auth.ok) {
      return jsonResponse_({ ok: false, error: auth.reason });
    }

    if (!lock.tryLock(10000)) {
      return jsonResponse_({ ok: false, error: "Spreadsheet is busy. Please retry in a moment." });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const tz = ss.getSpreadsheetTimeZone() || "America/Chicago";
    const action = String(payload.action || "add");

    if (action === "deleteFuture") {
      return jsonResponse_(handleDeleteFuture_(ss, payload));
    }
    if (action === "togglePending") {
      return jsonResponse_(handleTogglePending_(ss, payload));
    }
    if (action === "edit") {
      return jsonResponse_(handleEditTransaction_(ss, payload));
    }
    if (action === "delete") {
      return jsonResponse_(handleDeleteTransaction_(ss, payload));
    }
    return jsonResponse_(handleAddTransaction_(ss, tz, payload));
  } catch (err) {
    return jsonResponse_({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

/* ============================== READERS ============================== */

function readEnvelopes_(ss) {
  const sh = ss.getSheetByName(SHEETS.DASHBOARD);
  if (!sh) return [];
  const rows = sh.getRange("A8:G28").getValues();
  const skip = {
    "monthly budget categories": true,
    "category": true,
    "total": true,
    "spending status & daily target": true
  };
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    const cat = String(rows[i][0] || "").trim();
    if (!cat || skip[cat.toLowerCase()]) continue;
    out.push({
      category: cat,
      target: Math.round(toNum_(rows[i][1]) * 100) / 100,
      spent: Math.round(toNum_(rows[i][2]) * 100) / 100,
      remaining: Math.round(toNum_(rows[i][3]) * 100) / 100,
      pctLeft: String(rows[i][4] || "").trim(),
      dailySpend: Math.round(toNum_(rows[i][6]) * 100) / 100
    });
  }
  return out;
}

function readAccounts_(ss) {
  const sh = ss.getSheetByName(SHEETS.DASHBOARD);
  if (!sh) return [];
  const vals = sh.getRange("I5:L23").getValues();
  const out = [];
  const skipPrefixes = ["total ", "account name", "revolving credit", "fixed installment", "cash & checking"];
  for (let i = 0; i < vals.length; i++) {
    const name = String(vals[i][0] || "").trim();
    if (!name) continue;
    const low = name.toLowerCase();
    if (skipPrefixes.some(p => low.startsWith(p))) continue;
    const type = String(vals[i][1] || "").trim();
    if (!type && vals[i][2] === "") continue;
    out.push({
      name: name,
      type: type,
      balance: Math.round(toNum_(vals[i][2]) * 100) / 100,
      notes: String(vals[i][3] || "").trim()
    });
  }
  return out;
}

function readBillsAndSchedules_(ss, tz) {
  const sh = ss.getSheetByName(SHEETS.BILLS);
  if (!sh) return { paychecks: [], bills: [], annualSubs: [] };

  const left = sh.getRange("A10:F40").getValues();
  const right = sh.getRange("H10:L48").getValues();

  const bills = [];
  let currentSection = "Other Accounts";
  let currentAccount = "Other Accounts";

  for (let i = 0; i < left.length; i++) {
    const colA = String(left[i][0] || "").trim();
    const colB = String(left[i][1] || "").trim();
    if (!colA && !colB) continue;
    const lowA = colA.toLowerCase();

    if (lowA.startsWith("total fixed")) break;
    if (!colB) {
      if (lowA.includes("chase")) {
        currentSection = "Chase";
        currentAccount = "Chase";
      } else if (lowA.includes("usaa credit")) {
        currentSection = "USAA Credit Card";
        currentAccount = "USAA Credit Card";
      } else if (lowA.includes("usaa checking")) {
        currentSection = "USAA Checking";
        currentAccount = "USAA Checking";
      } else {
        currentSection = "Other Accounts";
        currentAccount = "Other Accounts";
      }
      continue;
    }

    const modeStr = String(left[i][3] || "").toLowerCase();
    const isAuto = modeStr.includes("auto");
    let acct = currentAccount;
    const lowB = colB.toLowerCase();
    if (currentSection === "Other Accounts") {
      if (lowB.includes("discover")) acct = "Discover";
      else if (lowB.includes("amex")) acct = "American Express";
      else if (lowB.includes("vwcu") || lowB.includes("vantage")) acct = "Vantage West Credit Card";
    }

    bills.push({
      day: parseDayNumber_(colA),
      payee: colB,
      envelope: String(left[i][2] || "").trim(),
      account: acct,
      section: currentSection,
      amount: Math.round(Math.abs(toNum_(left[i][4])) * 100) / 100,
      auto: isAuto,
      paid: parseBoolPending_(left[i][5])
    });
  }

  // Paychecks (H10:L15 until "Total")
  const paychecks = [];
  for (let i = 0; i < 6 && i < right.length; i++) {
    const hStr = String(right[i][0] || "").trim();
    const employer = String(right[i][1] || "").trim();
    if (!hStr || hStr.toLowerCase().startsWith("total")) break;
    if (!employer) continue;
    paychecks.push({
      day: parseDayNumber_(hStr),
      payee: employer,
      account: String(right[i][2] || "").trim(),
      amount: Math.round(Math.abs(toNum_(right[i][4])) * 100) / 100,
      isIncome: true
    });
  }

  // Annual subscriptions: find "Renewal Date" header row dynamically in col H
  const annualSubs = [];
  let annStart = -1;
  for (let i = 0; i < right.length; i++) {
    if (String(right[i][0] || "").trim().toLowerCase() === "renewal date") {
      annStart = i + 1;
      break;
    }
  }
  if (annStart >= 0) {
    for (let i = annStart; i < right.length; i++) {
      const hVal = right[i][0];
      const hStr = String(hVal || "").trim();
      const payee = String(right[i][1] || "").trim();
      if (!hStr || hStr.toLowerCase().startsWith("total")) break;
      if (!payee) continue;
      let month = 1, day = 1;
      if (hVal instanceof Date && !isNaN(hVal.getTime())) {
        month = parseInt(Utilities.formatDate(hVal, tz, "M"), 10);
        day = parseInt(Utilities.formatDate(hVal, tz, "d"), 10);
      } else {
        const iso = toIso_(hVal, tz);
        const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (m) {
          month = parseInt(m[2], 10);
          day = parseInt(m[3], 10);
        }
      }
      annualSubs.push({
        month: month,
        day: day,
        payee: payee,
        envelope: String(right[i][2] || "").trim(),
        account: String(right[i][3] || "").trim(),
        cost: Math.round(Math.abs(toNum_(right[i][4])) * 100) / 100
      });
    }
  }

  return { paychecks: paychecks, bills: bills, annualSubs: annualSubs };
}

function readDebtForecast_(ss, tz) {
  const sh = ss.getSheetByName(SHEETS.DEBT);
  if (!sh) return { debtSummary: null, debtAccounts: [], debtTimeline: [] };

  const lastRow = Math.min(sh.getLastRow(), 120);
  const grid = sh.getRange(1, 1, lastRow, 10).getValues();
  // Row indices (0-based): R2=1 (target payoff), R4=3 (APR), R5=4 (monthly charges), R6=5 (base payment), R8=7 (headers), R9=8 (first date)
  const targetRow = grid[1] || [];
  const aprRow = grid[3] || [];
  const chargesRow = grid[4] || [];
  const paymentRow = grid[5] || [];
  const headerRow = grid[7] || [];

  const todayYm = Utilities.formatDate(new Date(), tz, "yyyy-MM");
  let currentIdx = 8;
  for (let r = 8; r < grid.length; r++) {
    const iso = toIso_(grid[r][0], tz);
    if (iso && iso.slice(0, 7) <= todayYm) {
      currentIdx = r;
    }
  }
  const currentRow = grid[currentIdx] || [];

  // Columns B(1)=Chase, C(2)=Amex, D(3)=USAA CC, E(4)=VWCU, G(6)=USAA Loan  (F(5)=Savings)
  const debtCols = [1, 2, 3, 4, 6];
  const debtAccounts = [];
  let latestPayoffIso = "";
  let latestPayoffLabel = "";
  let loanApr = 0;

  debtCols.forEach(c => {
    const name = String(headerRow[c] || "").trim();
    if (!name) return;
    const apr = toNum_(aprRow[c]);
    if (name.toLowerCase().includes("loan")) loanApr = apr;
    const rawTarget = String(targetRow[c] || "");
    const payoffLabel = formatMonthYear_(rawTarget, tz);

    // Derive payoff date chronologically for sorting
    const parsedTarget = payoffLabel ? new Date("1 " + payoffLabel) : null;
    if (parsedTarget && !isNaN(parsedTarget.getTime())) {
      const pIso = Utilities.formatDate(parsedTarget, tz, "yyyy-MM");
      if (!latestPayoffIso || pIso > latestPayoffIso) {
        latestPayoffIso = pIso;
        latestPayoffLabel = payoffLabel;
      }
    }

    debtAccounts.push({
      name: name,
      apr: Math.round(apr * 10000) / 10000,
      monthlyCharges: Math.round(toNum_(chargesRow[c]) * 100) / 100,
      basePayment: Math.round(toNum_(paymentRow[c]) * 100) / 100,
      currentBalance: Math.round(Math.max(0, toNum_(currentRow[c])) * 100) / 100,
      payoffLabel: payoffLabel
    });
  });

  const totalDebt = debtAccounts.reduce((s, a) => s + a.currentBalance, 0);
  const retirementLabel = formatMonthYear_(targetRow[5] || "", tz);

  // Build monthly forecast timeline (from current month forward, max 60 months)
  const debtTimeline = [];
  for (let r = currentIdx; r < grid.length && debtTimeline.length < 60; r++) {
    const iso = toIso_(grid[r][0], tz);
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) continue;
    const rowDebt = Math.round(Math.max(0, toNum_(grid[r][9])) * 100) / 100;
    const rowCc = Math.round(Math.max(0, toNum_(grid[r][7])) * 100) / 100;
    const rowSavings = Math.round(Math.max(0, toNum_(grid[r][5])) * 100) / 100;
    const balances = {};
    debtCols.forEach(c => {
      const nm = String(headerRow[c] || "").trim();
      if (nm) balances[nm] = Math.round(Math.max(0, toNum_(grid[r][c])) * 100) / 100;
    });
    debtTimeline.push({
      month: iso.slice(0, 7),
      totalDebt: rowDebt || debtCols.reduce((s, c) => s + Math.max(0, toNum_(grid[r][c])), 0),
      totalCc: rowCc,
      savings: rowSavings,
      balances: balances
    });
  }

  return {
    debtSummary: {
      totalDebt: Math.round(totalDebt * 100) / 100,
      targetPayoffLabel: latestPayoffLabel,
      retirementLabel: retirementLabel,
      loanApr: loanApr
    },
    debtAccounts: debtAccounts,
    debtTimeline: debtTimeline
  };
}

function readFutureTransactions_(ss, tz) {
  const sh = ss.getSheetByName(SHEETS.FUTURE);
  if (!sh || sh.getLastRow() < 2) return [];
  const rows = sh.getRange(2, 1, sh.getLastRow() - 1, 8).getValues();
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r[0] && !r[3]) continue;
    out.push({
      futureRowNum: i + 2,
      date: toIso_(r[0], tz),
      envelope: String(r[1] || "").trim(),
      account: String(r[2] || "").trim(),
      payee: String(r[3] || "").trim(),
      notes: String(r[4] || "").trim(),
      amount: Math.round(toNum_(r[5]) * 100) / 100,
      pending: parseBoolPending_(r[6]),
      transferTo: String(r[7] || "").trim()
    });
  }
  return out;
}

function readTransactionsWindow_(ss, tz, beforeIso, months, loadAll) {
  const sh = ss.getSheetByName(SHEETS.LEDGER);
  if (!sh || sh.getLastRow() < 2) {
    return { transactions: [], hasMore: false, oldestLoadedDate: "" };
  }
  const lastRow = sh.getLastRow();
  const rows = sh.getRange(2, 1, lastRow - 1, 7).getValues();

  let upperBound = beforeIso || "9999-12-31";
  let lowerBound = "0000-01-01";
  if (!loadAll && months > 0) {
    const anchor = beforeIso ? new Date(beforeIso + "T12:00:00") : new Date();
    const start = new Date(anchor.getFullYear(), anchor.getMonth() - months, 1);
    lowerBound = Utilities.formatDate(start, tz, "yyyy-MM-dd");
  }

  const out = [];
  let hasMore = false;
  let oldest = "";

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const dateStr = toIso_(r[0], tz);
    if (!dateStr) continue;
    if (beforeIso && dateStr >= upperBound) continue;
    if (!loadAll && dateStr < lowerBound) {
      hasMore = true;
      continue;
    }
    if (!oldest || dateStr < oldest) oldest = dateStr;
    out.push({
      rowNum: i + 2,
      date: dateStr,
      envelope: String(r[1] || "").trim(),
      account: String(r[2] || "").trim(),
      payee: String(r[3] || "").trim(),
      notes: String(r[4] || "").trim(),
      amount: Math.round(toNum_(r[5]) * 100) / 100,
      pending: parseBoolPending_(r[6])
    });
  }

  return {
    transactions: out,
    hasMore: hasMore,
    oldestLoadedDate: oldest
  };
}

function computeTrends_(ss, tz, startStr, endStr, focus) {
  const sh = ss.getSheetByName(SHEETS.LEDGER);
  if (!sh || sh.getLastRow() < 2) return { useWeekly: false, series: [] };

  const startDate = new Date(startStr + "T00:00:00");
  const endDate = new Date(endStr + "T23:59:59");
  const diffDays = Math.max(1, Math.round((endDate - startDate) / (1000 * 60 * 60 * 24)));
  const useWeekly = diffDays <= 105;

  const focusLow = String(focus || "OVERALL").toLowerCase();
  const isOverall = ["overall", "spend_only", "income_only"].indexOf(focusLow) !== -1;

  const rows = sh.getRange(2, 1, sh.getLastRow() - 1, 6).getValues();
  const buckets = {};

  function bucketKey_(dateStr) {
    if (!useWeekly) return dateStr.slice(0, 7);
    const d = new Date(dateStr + "T12:00:00");
    const day = d.getDay();
    d.setDate(d.getDate() - day);
    return Utilities.formatDate(d, tz, "yyyy-MM-dd");
  }

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const dateStr = toIso_(r[0], tz);
    if (!dateStr || dateStr < startStr || dateStr > endStr) continue;
    const env = String(r[1] || "").trim();
    const envLow = env.toLowerCase();
    if (envLow === "transfer") continue;
    if (!isOverall && envLow !== focusLow) continue;

    const amt = toNum_(r[5]);
    const key = bucketKey_(dateStr);
    if (!buckets[key]) buckets[key] = { key: key, spend: 0, income: 0 };
    if (amt < 0) buckets[key].spend += Math.abs(amt);
    else if (amt > 0) buckets[key].income += amt;
  }

  const series = Object.keys(buckets).sort().map(k => ({
    key: k,
    spend: Math.round(buckets[k].spend * 100) / 100,
    income: Math.round(buckets[k].income * 100) / 100
  }));

  return { useWeekly: useWeekly, series: series };
}

/* ============================== MUTATIONS ============================== */

function handleAddTransaction_(ss, tz, payload) {
  const dateStr = String(payload.date || toIso_(new Date(), tz)).trim();
  const todayStr = toIso_(new Date(), tz);
  const envelope = String(payload.envelope || "Miscellaneous").trim();
  const account = String(payload.account || "").trim();
  const payee = String(payload.payee || "").trim();
  const notes = String(payload.notes || "").trim();
  const amount = Math.round(toNum_(payload.amount) * 100) / 100;
  const pending = payload.pending ? 1 : 0;
  const transferTo = String(payload.transferTo || "").trim();

  if (!payee || !account || amount === 0) {
    return { ok: false, error: "Missing required fields (payee, account, or non-zero amount)." };
  }

  const parsedDate = new Date(dateStr + "T12:00:00");
  if (dateStr > todayStr) {
    const fsh = ss.getSheetByName(SHEETS.FUTURE);
    if (!fsh) return { ok: false, error: "Scheduled Future sheet not found." };
    fsh.appendRow([parsedDate, envelope, account, payee, notes, amount, pending, transferTo]);
    return { ok: true, staged: true, futureRowNum: fsh.getLastRow() };
  }

  const sh = ss.getSheetByName(SHEETS.LEDGER);
  if (!sh) return { ok: false, error: "Expenses & Incomes sheet not found." };
  sh.insertRowBefore(2);
  sh.getRange(2, 1, 1, 7).setValues([[parsedDate, envelope, account, payee, notes, amount, pending]]);
  return { ok: true, staged: false, rowNum: 2 };
}

function handleTogglePending_(ss, payload) {
  const sh = ss.getSheetByName(SHEETS.LEDGER);
  const rowNum = parseInt(payload.rowNum, 10);
  if (!sh || !rowNum || rowNum < 2 || rowNum > sh.getLastRow()) {
    return { ok: false, error: "Invalid rowNum." };
  }
  const actualPayee = String(sh.getRange(rowNum, 4).getValue() || "").trim();
  if (payload.payee && actualPayee.toLowerCase() !== String(payload.payee).trim().toLowerCase()) {
    return { ok: false, error: "Row shifted since last sync. Please refresh and try again." };
  }
  sh.getRange(rowNum, 7).setValue(payload.pending ? 1 : 0);
  return { ok: true, rowNum: rowNum, pending: Boolean(payload.pending) };
}

function handleEditTransaction_(ss, payload) {
  const sh = ss.getSheetByName(SHEETS.LEDGER);
  const rowNum = parseInt(payload.rowNum, 10);
  if (!sh || !rowNum || rowNum < 2 || rowNum > sh.getLastRow()) {
    return { ok: false, error: "Invalid rowNum." };
  }
  const actualPayee = String(sh.getRange(rowNum, 4).getValue() || "").trim();
  if (payload.payee && actualPayee.toLowerCase() !== String(payload.payee).trim().toLowerCase()) {
    return { ok: false, error: "Row shifted since last sync. Please refresh and try again." };
  }
  if (payload.newEnvelope) {
    sh.getRange(rowNum, 2).setValue(String(payload.newEnvelope).trim());
  }
  if (payload.newAmount !== undefined) {
    sh.getRange(rowNum, 6).setValue(Math.round(toNum_(payload.newAmount) * 100) / 100);
  }
  return { ok: true, rowNum: rowNum };
}

function handleDeleteTransaction_(ss, payload) {
  const sh = ss.getSheetByName(SHEETS.LEDGER);
  const rowNum = parseInt(payload.rowNum, 10);
  if (!sh || !rowNum || rowNum < 2 || rowNum > sh.getLastRow()) {
    return { ok: false, error: "Invalid rowNum." };
  }
  const actualPayee = String(sh.getRange(rowNum, 4).getValue() || "").trim();
  if (payload.payee && actualPayee.toLowerCase() !== String(payload.payee).trim().toLowerCase()) {
    return { ok: false, error: "Row shifted since last sync. Please refresh and try again." };
  }
  sh.deleteRow(rowNum);
  return { ok: true, deletedRowNum: rowNum };
}

function handleDeleteFuture_(ss, payload) {
  const fsh = ss.getSheetByName(SHEETS.FUTURE);
  const rowNum = parseInt(payload.futureRowNum, 10);
  if (!fsh || !rowNum || rowNum < 2 || rowNum > fsh.getLastRow()) {
    return { ok: false, error: "Invalid futureRowNum." };
  }
  const actualPayee = String(fsh.getRange(rowNum, 4).getValue() || "").trim();
  if (payload.payee && actualPayee.toLowerCase() !== String(payload.payee).trim().toLowerCase()) {
    return { ok: false, error: "Scheduled row shifted since last sync. Please refresh." };
  }
  fsh.deleteRow(rowNum);
  return { ok: true, deletedFutureRowNum: rowNum };
}

/* ============================== OPTIONAL DAILY TRIGGER ============================== */

/**
 * Set up a daily time-driven trigger (e.g. 6:00 AM) to automatically promote
 * due entries from "Scheduled Future" into "Expenses & Incomes".
 */
function promoteDueFutureTransactions() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return;
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const tz = ss.getSpreadsheetTimeZone() || "America/Chicago";
    const todayStr = toIso_(new Date(), tz);
    const fsh = ss.getSheetByName(SHEETS.FUTURE);
    const lsh = ss.getSheetByName(SHEETS.LEDGER);
    if (!fsh || !lsh || fsh.getLastRow() < 2) return;

    const rows = fsh.getRange(2, 1, fsh.getLastRow() - 1, 8).getValues();
    for (let i = rows.length - 1; i >= 0; i--) {
      const r = rows[i];
      const dateStr = toIso_(r[0], tz);
      if (!dateStr || dateStr > todayStr) continue;

      const parsedDate = new Date(dateStr + "T12:00:00");
      const envelope = String(r[1] || "").trim();
      const account = String(r[2] || "").trim();
      const payee = String(r[3] || "").trim();
      const notes = String(r[4] || "").trim();
      const amount = Math.round(toNum_(r[5]) * 100) / 100;
      const pending = parseBoolPending_(r[6]) ? 1 : 0;
      const transferTo = String(r[7] || "").trim();

      lsh.insertRowBefore(2);
      lsh.getRange(2, 1, 1, 7).setValues([[parsedDate, envelope, account, payee, notes, amount, pending]]);

      if (transferTo) {
        lsh.insertRowBefore(2);
        lsh.getRange(2, 1, 1, 7).setValues([[
          parsedDate,
          "Transfer",
          transferTo,
          "Transfer from " + account,
          "Account transfer inflow (" + account + " -> " + transferTo + ")",
          Math.abs(amount),
          pending
        ]]);
      }

      fsh.deleteRow(i + 2);
    }
  } finally {
    lock.releaseLock();
  }
}
