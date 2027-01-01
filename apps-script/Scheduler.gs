/**
 * MASTER HOUSEHOLD BUDGET & LEDGER AUTOMATION ENGINE (Scheduler.gs v3)
 * --------------------------------------------------------------------
 * Single-Source-of-Truth Architecture (Merged: Original Scheduler.gs + v3 Security & Debt Forecast):
 * - Reads & writes 'Expenses & Incomes' starting at Row 2 (Cols A:G -> Date, Envelope, Account, Payee, Notes, Amount, Pending?).
 * - Stages future-dated web app entries in 'Scheduled Future' until Date <= Today.
 * - Computes true Average Daily Balance (ADB) interest for Chase (18th), AMEX (25th), USAA CC (6th), and VWCU (30th).
 * - Automatically splits monthly USAA Debt Loan payment into daily-accrued interest + principal reduction.
 * - Scans Gmail paperless bills daily to keep 'Monthly Bills by Account' amounts current.
 * - Sends monthly wrap-up email with 1 / 3 / 5-year pace projections, rolls over forecast links, and resets bill checkboxes.
 *
 * v3 Upgrades:
 * - Token-gated doGet/doPost via Script Property AEGIS_API_TOKEN (constant-time compare).
 * - LockService.getScriptLock() on doPost and scheduled writes to prevent race conditions.
 * - Consistent { ok: true/false } JSON responses matching the Aegis Budget PWA (simple CORS text/plain POST).
 * - Fixed leaked 'MONTHLY BUDGET CATEGORIES' header row in envelopes and raw Date string in targetPayoffLabel.
 * - Added annualSubs, debtAccounts, and debtTimeline payloads for the new Debt Payoff Forecast & dynamic Bills UI.
 * - Email recipient read from Script Property AEGIS_REPORT_EMAIL (falls back to Session.getActiveUser().getEmail()).
 *
 * Required Script Properties (Project Settings -> Script Properties):
 *   AEGIS_API_TOKEN    = <strong random passphrase>
 * Optional Script Properties:
 *   AEGIS_REPORT_EMAIL = <email for monthly summary report>
 */

// 1. CELL-MAPPED RECURRING SCHEDULE (Amounts read live from 'Monthly Bills by Account')
var SCHEDULED_MONTHLY = [
  // Paychecks (USAA Checking — Cells L10:L12)
  { day: 1,  payee: "Air Force Pay",     envelope: "Income",                  account: "USAA Checking",            amountCell: "L10", paidCell: null,  sign:  1, notes: "1st of Month AF Payroll" },
  { day: 15, payee: "Air Force Pay",     envelope: "Income",                  account: "USAA Checking",            amountCell: "L11", paidCell: null,  sign:  1, notes: "Mid-Month AF Payroll" },
  { day: 20, payee: "Warrensburg Pay",   envelope: "Income",                  account: "USAA Checking",            amountCell: "L12", paidCell: null,  sign:  1, notes: "WSD Payroll Deposit" },

  // USAA Checking Direct ACH Auto-Debits (Cells E32:E35, Paid? in F32:F35 — USAA Debt Loan handled separately via split engine)
  { day: 1,  payee: "Rent + HOA",        envelope: "Rent",                    account: "USAA Checking",            amountCell: "E32", paidCell: "F32", sign: -1, notes: "Integrity Rentals Auto-Debit" },
  { day: 15, payee: "USAA Insurances",   envelope: "Insurance",               account: "USAA Checking",            amountCell: "E34", paidCell: "F34", sign: -1, notes: "USAA Auto & Renters Auto-Draft" },
  { day: 19, payee: "AMEX Payment",      envelope: "Transfer",                account: "USAA Checking",            amountCell: "E35", paidCell: "F35", sign: -1, notes: "AMEX Payment Plan Outflow" },
  { day: 19, payee: "AMEX Payment",      envelope: "Transfer",                account: "American Express",         amountCell: "E35", paidCell: null,  sign:  1, notes: "AMEX Payment Plan Credit" },

  // Chase Card AutoPay (Cells E11, E12, E14:E18, E20 — Chase Interest on 18th handled by ADB engine)
  { day: 3,  payee: "Apple TV",          envelope: "Streaming/Subscriptions", account: "Chase",                    amountCell: "E11", paidCell: "F11", sign: -1, notes: "Apple TV AutoPay" },
  { day: 5,  payee: "Nintendo Online",   envelope: "Streaming/Subscriptions", account: "Chase",                    amountCell: "E12", paidCell: "F12", sign: -1, notes: "Nintendo Online AutoPay" },
  { day: 7,  payee: "Canva Pro",         envelope: "Streaming/Subscriptions", account: "Chase",                    amountCell: "E14", paidCell: "F14", sign: -1, notes: "Canva Pro AutoPay" },
  { day: 11, payee: "SiriusXM",          envelope: "Streaming/Subscriptions", account: "Chase",                    amountCell: "E15", paidCell: "F15", sign: -1, notes: "SiriusXM AutoPay" },
  { day: 13, payee: "Disney+",           envelope: "Streaming/Subscriptions", account: "Chase",                    amountCell: "E16", paidCell: "F16", sign: -1, notes: "Disney+ AutoPay" },
  { day: 13, payee: "NY Times",          envelope: "Streaming/Subscriptions", account: "Chase",                    amountCell: "E17", paidCell: "F17", sign: -1, notes: "NY Times AutoPay" },
  { day: 16, payee: "Max",               envelope: "Streaming/Subscriptions", account: "Chase",                    amountCell: "E18", paidCell: "F18", sign: -1, notes: "Max AutoPay" },
  { day: 20, payee: "La Roche Posay",    envelope: "Beauty/Clothes",          account: "Chase",                    amountCell: "E20", paidCell: "F20", sign: -1, notes: "La Roche AutoPay" },

  // USAA Credit Card AutoPay (Cells E24, E26, E28:E30 — USAA Interest on 6th handled by ADB engine)
  { day: 4,  payee: "Amazon Prime",      envelope: "Streaming/Subscriptions", account: "USAA Credit Card",         amountCell: "E24", paidCell: "F24", sign: -1, notes: "Amazon Prime AutoPay" },
  { day: 6,  payee: "Storage Unit",      envelope: "House",                   account: "USAA Credit Card",         amountCell: "E26", paidCell: "F26", sign: -1, notes: "U-Stor-All AutoPay" },
  { day: 15, payee: "Peacock",           envelope: "Streaming/Subscriptions", account: "USAA Credit Card",         amountCell: "E28", paidCell: "F28", sign: -1, notes: "Peacock AutoPay" },
  { day: 22, payee: "Netflix",           envelope: "Streaming/Subscriptions", account: "USAA Credit Card",         amountCell: "E29", paidCell: "F29", sign: -1, notes: "Netflix AutoPay" },
  { day: 28, payee: "Google Fi",         envelope: "Phones",                  account: "USAA Credit Card",         amountCell: "E30", paidCell: "F30", sign: -1, notes: "Google Fi AutoPay" },

  // Discover AutoPay (AMEX Interest on 25th & VWCU Interest on 30th handled by ADB engine)
  { day: 28, payee: "Spotify",           envelope: "Streaming/Subscriptions", account: "Discover",                 amountCell: "E37", paidCell: "F37", sign: -1, notes: "Spotify AutoPay" }
];

// Credit Card ADB Configurations
var ADB_CARD_CONFIGS = [
  { account: "USAA Credit Card",         payee: "USAA Interest",  closeDay: 6,  dashBalCell: "K13", aprCell: "D4", amountCell: "E27", paidCell: "F27" },
  { account: "Chase",                    payee: "Chase Interest", closeDay: 18, dashBalCell: "K12", aprCell: "B4", amountCell: "E19", paidCell: "F19" },
  { account: "American Express",         payee: "AMEX Interest",  closeDay: 25, dashBalCell: "K14", aprCell: "C4", amountCell: "E38", paidCell: "F38" },
  { account: "Vantage West Credit Card", payee: "VWCU Interest",  closeDay: 30, dashBalCell: "K16", aprCell: "E4", amountCell: "E39", paidCell: "F39" }
];

/* ============================== AUTH & HELPERS ============================== */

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
  var diff = 0;
  for (var i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function isAuthorized_(providedToken) {
  var expected = getConfiguredToken_();
  if (!expected) {
    return { ok: false, error: "AEGIS_API_TOKEN is not set in Script Properties." };
  }
  if (!timingSafeEqual_(providedToken, expected)) {
    return { ok: false, error: "Unauthorized: invalid or missing access token." };
  }
  return { ok: true };
}

function parseBoolPending_(val) {
  if (val === true || val === 1) return true;
  var s = String(val || "").trim().toLowerCase();
  return s === "true" || s === "1" || s === "yes" || s === "pending";
}

function formatMonthYear_(val, tz) {
  if (!val) return "";
  if (val instanceof Date && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, tz, "MMM yyyy");
  }
  var s = String(val).trim();
  var monYear = s.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(?:(\d{1,2})\s+)?(\d{4})\b/i);
  if (monYear) {
    var mon = monYear[1].slice(0, 3);
    return mon.charAt(0).toUpperCase() + mon.slice(1).toLowerCase() + " " + monYear[3];
  }
  var d = new Date(s);
  if (!isNaN(d.getTime())) {
    return Utilities.formatDate(d, tz, "MMM yyyy");
  }
  return s.replace(/\s+/g, " ");
}

function toNum_(val) {
  if (typeof val === "number") return isFinite(val) ? val : 0;
  var n = parseFloat(String(val || "").replace(/[$,%\s,]/g, ""));
  return isFinite(n) ? n : 0;
}

function fastFormatYMD(d) {
  var yyyy = d.getFullYear();
  var mm = d.getMonth() + 1;
  var dd = d.getDate();
  return yyyy + "-" + (mm < 10 ? "0" + mm : mm) + "-" + (dd < 10 ? "0" + dd : dd);
}

function ensurePendingCheckboxColumn(expSheet) {
  var headerVal = (expSheet.getRange("G1").getValue() || "").toString().trim();
  if (headerVal !== "Pending?") {
    expSheet.getRange("G1").setValue("Pending?");
  }
}

function getOrCreateFutureSheet(ss) {
  var sheet = ss.getSheetByName("Scheduled Future");
  if (!sheet) {
    sheet = ss.insertSheet("Scheduled Future");
    sheet.getRange(1, 1, 1, 8).setValues([[
      "Date", "Envelope", "Account", "Payee", "Notes", "Amount", "Pending?", "TransferTo"
    ]]);
    sheet.getRange("A1:H1").setFontWeight("bold");
  }
  return sheet;
}

// HELPER: Compute True Average Daily Balance (ADB) Interest for a Credit Card
function computeCardAdbInterest(ss, cfg, refDate) {
  var dashSheet = ss.getSheetByName("Interactive Dashboard");
  var debtSheet = ss.getSheetByName("Debt Payoff & Forecast");
  var expSheet = ss.getSheetByName("Expenses & Incomes");
  if (!dashSheet || !debtSheet || !expSheet) return 0;

  var currentDebt = Math.max(0, parseFloat(dashSheet.getRange(cfg.dashBalCell).getValue()) || 0);
  var apr = parseFloat(debtSheet.getRange(cfg.aprCell).getValue()) || 0;
  if (apr > 1) apr = apr / 100;
  if (apr <= 0) return 0;

  var todayZero = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate());
  var curYear = todayZero.getFullYear();
  var curMonth = todayZero.getMonth();

  var maxDayThisMonth = new Date(curYear, curMonth + 1, 0).getDate();
  var thisCloseDay = Math.min(cfg.closeDay, maxDayThisMonth);
  var cycleEnd, cycleStart;

  if (todayZero.getDate() <= thisCloseDay) {
    cycleEnd = new Date(curYear, curMonth, thisCloseDay);
    var prevMax = new Date(curYear, curMonth, 0).getDate();
    cycleStart = new Date(curYear, curMonth - 1, Math.min(cfg.closeDay, prevMax) + 1);
  } else {
    var nextMax = new Date(curYear, curMonth + 2, 0).getDate();
    cycleEnd = new Date(curYear, curMonth + 1, Math.min(cfg.closeDay, nextMax));
    cycleStart = new Date(curYear, curMonth, thisCloseDay + 1);
  }

  var cycleStartStr = fastFormatYMD(cycleStart);
  var acctLower = cfg.account.toLowerCase();

  var dailyNetByDate = {};
  var lastRow = expSheet.getLastRow();
  if (lastRow >= 2) {
    var checkRows = Math.min(lastRow - 1, 600);
    var rows = expSheet.getRange(2, 1, checkRows, 6).getValues();
    for (var i = 0; i < rows.length; i++) {
      var rAcct = (rows[i][2] || "").toString().trim().toLowerCase();
      if (rAcct !== acctLower) continue;

      var rawD = rows[i][0];
      if (!rawD) continue;
      var dObj = rawD instanceof Date ? rawD : new Date(rawD);
      if (isNaN(dObj.getTime())) continue;
      var dStr = fastFormatYMD(dObj);
      if (dStr < cycleStartStr) continue;

      var rPayee = (rows[i][3] || "").toString().trim().toLowerCase();
      if (rPayee === cfg.payee.toLowerCase() && dStr >= cycleStartStr) continue;

      var amt = parseFloat(rows[i][5]) || 0;
      dailyNetByDate[dStr] = (dailyNetByDate[dStr] || 0) + amt;
    }
  }

  var totalDays = Math.max(1, Math.round((cycleEnd - cycleStart) / (1000 * 60 * 60 * 24)) + 1);
  var cursorBal = currentDebt;
  var sumDailyBalances = 0;
  var countedDays = 0;

  var cursorDate = new Date(todayZero.getTime());
  while (cursorDate >= cycleStart) {
    var cStr = fastFormatYMD(cursorDate);
    sumDailyBalances += Math.max(0, cursorBal);
    countedDays++;
    var dayNet = dailyNetByDate[cStr] || 0;
    cursorBal = cursorBal + dayNet;
    cursorDate = new Date(cursorDate.getFullYear(), cursorDate.getMonth(), cursorDate.getDate() - 1);
  }

  // Grace period check: if carried balance entering the cycle was $0.00, no interest accrues
  if (cursorBal <= 0.01) return 0;

  var remainingDays = Math.max(0, Math.round((cycleEnd - todayZero) / (1000 * 60 * 60 * 24)));
  sumDailyBalances += Math.max(0, currentDebt) * remainingDays;
  var fullCycleDays = countedDays + remainingDays;

  var adb = fullCycleDays > 0 ? (sumDailyBalances / fullCycleDays) : currentDebt;
  var interest = adb * (apr / 365) * totalDays;
  return Math.round(interest * 100) / 100;
}

// 2. DAILY LEDGER AUTO-POSTER (Runs at 6:00 AM — Promotes Future Entries, Splits Loan, Posts ADB Interest & Fixed Bills)
function postScheduledTransactions() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return;
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var expSheet = ss.getSheetByName("Expenses & Incomes");
    var billsSheet = ss.getSheetByName("Monthly Bills by Account");
    var dashSheet = ss.getSheetByName("Interactive Dashboard");
    var debtSheet = ss.getSheetByName("Debt Payoff & Forecast");
    if (!expSheet || !billsSheet) return;

    ensurePendingCheckboxColumn(expSheet);

    var now = new Date();
    var todayDay = now.getDate();
    var curYear = now.getFullYear();
    var curMonth = now.getMonth();
    var dateStr = fastFormatYMD(now);

    // STEP A: Promote any due rows from 'Scheduled Future' (Date <= Today) into 'Expenses & Incomes'
    var futSheet = ss.getSheetByName("Scheduled Future");
    if (futSheet && futSheet.getLastRow() >= 2) {
      var futLast = futSheet.getLastRow();
      var futData = futSheet.getRange(2, 1, futLast - 1, 8).getValues();
      for (var f = futData.length - 1; f >= 0; f--) {
        var fRawDate = futData[f][0];
        if (!fRawDate) continue;
        var fDateObj = fRawDate instanceof Date ? fRawDate : new Date(fRawDate);
        if (isNaN(fDateObj.getTime())) continue;
        var fDateStr = fastFormatYMD(fDateObj);

        if (fDateStr <= dateStr) {
          var fEnv = (futData[f][1] || "Miscellaneous").toString().trim();
          var fAcct = (futData[f][2] || "Chase").toString().trim();
          var fPayee = (futData[f][3] || "Scheduled Entry").toString().trim();
          var fNotes = (futData[f][4] || "Promoted from Scheduled Future").toString().trim();
          var fAmt = parseFloat(futData[f][5]) || 0;
          var fPend = parseBoolPending_(futData[f][6]);
          var fTransferTo = (futData[f][7] || "").toString().trim();

          expSheet.insertRowBefore(2);
          expSheet.getRange(2, 1, 1, 7).setValues([[
            fDateStr, fEnv, fAcct, fPayee, fNotes, fAmt, fPend
          ]]);
          expSheet.getRange("G2").insertCheckboxes();

          if (fTransferTo) {
            expSheet.insertRowBefore(2);
            expSheet.getRange(2, 1, 1, 7).setValues([[
              fDateStr, "Transfer", fTransferTo, "Transfer from " + fAcct, fNotes, Math.abs(fAmt), fPend
            ]]);
            expSheet.getRange("G2").insertCheckboxes();
          }

          futSheet.deleteRow(f + 2);
        }
      }
    }

    // Deduplication map of current month's already-posted entries
    var lastRow = expSheet.getLastRow();
    var existingKeys = {};
    var lastLoanPaymentDate = null;
    if (lastRow >= 2) {
      var checkRows = Math.min(lastRow - 1, 450);
      var recent = expSheet.getRange(2, 1, checkRows, 6).getValues();
      for (var i = 0; i < recent.length; i++) {
        var d = recent[i][0] instanceof Date ? recent[i][0] : new Date(recent[i][0]);
        if (isNaN(d.getTime())) continue;
        var p = (recent[i][3] || "").toString().trim().toLowerCase();
        var a = (recent[i][2] || "").toString().trim().toLowerCase();

        if (d.getFullYear() === curYear && d.getMonth() === curMonth) {
          existingKeys[p + "|" + a] = true;
        }
        if (!lastLoanPaymentDate && p.indexOf("usaa debt loan") !== -1 && a === "usaa checking") {
          lastLoanPaymentDate = d;
        }
      }
    }

    // STEP B: Recalculate ADB Interest for all 4 Credit Cards (updates bill cells daily; posts on closeDay)
    for (var c = 0; c < ADB_CARD_CONFIGS.length; c++) {
      var cfg = ADB_CARD_CONFIGS[c];
      var estInterest = computeCardAdbInterest(ss, cfg, now);
      if (estInterest > 0) {
        billsSheet.getRange(cfg.amountCell).setValue(estInterest);
      }

      var maxDayCurMonth = new Date(curYear, curMonth + 1, 0).getDate();
      var effectiveCloseDay = Math.min(cfg.closeDay, maxDayCurMonth);

      if (todayDay === effectiveCloseDay && estInterest > 0) {
        var intKey = cfg.payee.toLowerCase() + "|" + cfg.account.toLowerCase();
        if (!existingKeys[intKey]) {
          expSheet.insertRowBefore(2);
          expSheet.getRange(2, 1, 1, 7).setValues([[
            dateStr,
            "Interest Charge",
            cfg.account,
            cfg.payee,
            cfg.payee + " (ADB Cycle Close)",
            -Math.abs(estInterest),
            true
          ]]);
          expSheet.getRange("G2").insertCheckboxes();
          if (cfg.paidCell) billsSheet.getRange(cfg.paidCell).setValue(true);
          existingKeys[intKey] = true;
        }
      }
    }

    // STEP C: On the 1st of the Month, Auto-Split USAA Debt Loan Payment (Interest + Principal Reduction)
    if (todayDay === 1 && dashSheet && debtSheet) {
      var loanKey = "usaa debt loan|usaa checking";
      if (!existingKeys[loanKey]) {
        var totalLoanDraft = Math.abs(parseFloat(billsSheet.getRange("E33").getValue()) || 835.19);
        var loanBalance = Math.max(0, parseFloat(dashSheet.getRange("K21").getValue()) || 0);
        var loanApr = parseFloat(debtSheet.getRange("G4").getValue()) || 0.1793;
        if (loanApr > 1) loanApr = loanApr / 100;

        var elapsedDays = 30;
        if (lastLoanPaymentDate) {
          var diff = Math.round((now - lastLoanPaymentDate) / (1000 * 60 * 60 * 24));
          if (diff >= 25 && diff <= 35) elapsedDays = diff;
        }

        var loanInterest = Math.round((loanBalance * (loanApr / 365) * elapsedDays) * 100) / 100;
        if (loanInterest >= totalLoanDraft) loanInterest = Math.round((totalLoanDraft * 0.5) * 100) / 100;
        var loanPrincipal = Math.round((totalLoanDraft - loanInterest) * 100) / 100;

        expSheet.insertRowBefore(2);
        expSheet.getRange(2, 1, 1, 7).setValues([[
          dateStr, "Interest Charge", "USAA Checking", "USAA Debt Loan Interest",
          "Monthly loan interest (" + elapsedDays + "d @ " + (loanApr * 100).toFixed(2) + "%)",
          -loanInterest, false
        ]]);
        expSheet.getRange("G2").insertCheckboxes();

        expSheet.insertRowBefore(2);
        expSheet.getRange(2, 1, 1, 7).setValues([[
          dateStr, "USAA Debt Loan", "USAA Checking", "USAA Debt Loan",
          "Monthly loan principal payment",
          -loanPrincipal, false
        ]]);
        expSheet.getRange("G2").insertCheckboxes();

        expSheet.insertRowBefore(2);
        expSheet.getRange(2, 1, 1, 7).setValues([[
          dateStr, "Transfer", "USAA Debt Loan", "USAA Debt Loan Principal",
          "Principal reduction from USAA Checking payment",
          loanPrincipal, false
        ]]);
        expSheet.getRange("G2").insertCheckboxes();

        billsSheet.getRange("F33").setValue(true);
        existingKeys[loanKey] = true;
      }
    }

    // STEP D: Post Standard Recurring Bills & Paychecks
    for (var j = 0; j < SCHEDULED_MONTHLY.length; j++) {
      var item = SCHEDULED_MONTHLY[j];
      if (item.day !== todayDay) continue;

      var key = item.payee.toLowerCase() + "|" + item.account.toLowerCase();
      if (existingKeys[key]) continue;

      var rawCellVal = parseFloat(billsSheet.getRange(item.amountCell).getValue());
      if (isNaN(rawCellVal) || rawCellVal <= 0) continue;

      var postAmt = item.sign * Math.abs(rawCellVal);

      expSheet.insertRowBefore(2);
      expSheet.getRange(2, 1, 1, 7).setValues([[
        dateStr, item.envelope, item.account, item.payee, item.notes, postAmt, false
      ]]);
      expSheet.getRange("G2").insertCheckboxes();

      if (item.paidCell) billsSheet.getRange(item.paidCell).setValue(true);
      existingKeys[key] = true;
    }
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

// 3. UNIVERSAL PAPERLESS BILL SCANNER (Scans Gmail & Updates Cells E11:E39 on 'Monthly Bills by Account')
function syncPaperlessBillsFromGmail() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var billsSheet = ss.getSheetByName("Monthly Bills by Account");
  if (!billsSheet) return;

  var customQueries = {
    "usaa insurances": '("USAA" AND ("insurance" OR "policy" OR "auto" OR "renters")) ("amount due" OR "total due" OR "statement" OR "payment" OR "bill") newer_than:10d',
    "warrensburg sewer": '("Warrensburg" AND ("Sewer" OR "utility")) ("amount due" OR "total due" OR "statement" OR "bill") newer_than:10d',
    "nintendo online": '"Nintendo" ("receipt" OR "renewal" OR "subscription" OR "charged") newer_than:10d',
    "rent + hoa": '("Integrity" OR "Rent") ("statement" OR "invoice" OR "payment" OR "due") newer_than:10d'
  };

  var skipKeywords = ["interest", "usaa debt loan", "amex payment", "storage unit"];

  var startRow = 10;
  var endRow = 39;
  var data = billsSheet.getRange(startRow, 1, endRow - startRow + 1, 6).getValues();

  for (var r = 0; r < data.length; r++) {
    var dueTiming = (data[r][0] || "").toString().trim();
    var rawPayee = (data[r][1] || "").toString().trim();
    var currentAmt = parseFloat(data[r][4]);

    if (!dueTiming || !rawPayee || isNaN(currentAmt) || currentAmt <= 0) continue;

    var payeeLower = rawPayee.toLowerCase();
    var shouldSkip = skipKeywords.some(function(kw) { return payeeLower.indexOf(kw) !== -1; });
    if (shouldSkip) continue;

    var cleanName = rawPayee.replace(/\([^)]*\)/g, "").trim();
    var query = customQueries[payeeLower] ||
      ('"' + cleanName + '" ("amount due" OR "total due" OR "balance due" OR "current charges" OR "statement" OR "invoice" OR "bill" OR "receipt" OR "charged") newer_than:10d');

    var threads = GmailApp.search(query, 0, 1);
    if (!threads || threads.length === 0) continue;

    var messages = threads[0].getMessages();
    var body = messages[messages.length - 1].getPlainBody();

    var dueMatch = body.match(/(?:amount\s*due|total\s*due|balance\s*due|current\s*charges|total\s*amount|new\s*balance|payment\s*amount|amount\s*charged|total)[^\d$]{0,30}\$?\s*([0-9,]+\.\d{2})/i)
      || body.match(/\$\s*([0-9,]+\.\d{2})/);
    if (!dueMatch) continue;

    var extractedAmt = parseFloat(dueMatch[1].replace(/,/g, ""));
    if (isNaN(extractedAmt) || extractedAmt <= 0) continue;

    if (extractedAmt > currentAmt * 3 || extractedAmt < currentAmt * 0.2) {
      Logger.log("Skipped outlier for " + rawPayee + ": $" + extractedAmt + " vs typical $" + currentAmt);
      continue;
    }

    if (Math.abs(currentAmt - extractedAmt) >= 0.01) {
      var targetRow = r + startRow;
      billsSheet.getRange("E" + targetRow).setValue(extractedAmt);
      Logger.log("Updated " + rawPayee + " (E" + targetRow + "): $" + currentAmt.toFixed(2) + " -> $" + extractedAmt.toFixed(2));
    }
  }
}

// 4. END-OF-MONTH SUMMARY EMAIL + 1/3/5-YEAR PACE PROJECTION + DEBT ROLLOVER (Runs 1st of Month at 1:00 AM)
function runMonthlyRolloverAndSummary() {
  sendEndOfMonthSummaryEmail();
  rolloverDebtForecastMonth();
  resetMonthlyBillCheckboxes();
}

function resetMonthlyBillCheckboxes() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var billsSheet = ss.getSheetByName("Monthly Bills by Account");
  if (!billsSheet) return;

  var checkboxRows = [
    11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21,
    23, 24, 25, 26, 27, 28, 29, 30,
    32, 33, 34, 35,
    37, 38, 39
  ];
  for (var i = 0; i < checkboxRows.length; i++) {
    billsSheet.getRange("F" + checkboxRows[i]).setValue(false);
  }
}

function sendEndOfMonthSummaryEmail() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var expSheet = ss.getSheetByName("Expenses & Incomes");
  var dashSheet = ss.getSheetByName("Interactive Dashboard");
  var debtSheet = ss.getSheetByName("Debt Payoff & Forecast");
  if (!expSheet || !dashSheet) return;

  var recipient = (PropertiesService.getScriptProperties().getProperty("AEGIS_REPORT_EMAIL") || Session.getActiveUser().getEmail() || "").trim();
  if (!recipient) {
    Logger.log("No AEGIS_REPORT_EMAIL configured; skipping monthly summary email.");
    return;
  }

  var today = new Date();
  var endedMonthDate = new Date(today.getFullYear(), today.getMonth() - 1, 15);
  var targetYear = endedMonthDate.getFullYear();
  var targetMonth = endedMonthDate.getMonth();
  var monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  var monthLabel = monthNames[targetMonth] + " " + targetYear;

  var moneyIn = 0;
  var moneyOut = 0;
  var envSpend = {};
  var merchantStats = {};

  var fixedEnvelopes = {
    "transfer": true, "income": true, "interest charge": true,
    "rent": true, "usaa debt loan": true, "insurance": true,
    "phones": true, "streaming/subscriptions": true
  };

  var lastRow = expSheet.getLastRow();
  if (lastRow >= 2) {
    var rows = expSheet.getRange(2, 1, Math.min(lastRow - 1, 1200), 6).getValues();
    for (var i = 0; i < rows.length; i++) {
      var d = rows[i][0] instanceof Date ? rows[i][0] : new Date(rows[i][0]);
      if (isNaN(d.getTime())) continue;
      if (d.getFullYear() !== targetYear || d.getMonth() !== targetMonth) continue;

      var env = (rows[i][1] || "").toString().trim();
      var envLower = env.toLowerCase();
      var payee = (rows[i][3] || "").toString().trim();
      var amt = parseFloat(rows[i][5]) || 0;

      if (envLower === "transfer" || payee.toLowerCase().indexOf("baseline reconciliation") !== -1) continue;

      if (amt > 0) {
        moneyIn += amt;
      } else if (amt < 0) {
        var absAmt = Math.abs(amt);
        moneyOut += absAmt;
        envSpend[envLower] = (envSpend[envLower] || 0) + absAmt;

        if (!fixedEnvelopes[envLower] && payee) {
          var key = payee.toLowerCase().replace(/[^a-z0-9]/g, "");
          if (key) {
            if (!merchantStats[key]) merchantStats[key] = { name: payee, visits: 0, total: 0 };
            merchantStats[key].visits += 1;
            merchantStats[key].total += absAmt;
          }
        }
      }
    }
  }

  var leftoverCash = moneyIn - moneyOut;

  var dashData = dashSheet.getRange("A8:B28").getValues();
  var leftoverList = [];
  var overList = [];

  for (var c = 0; c < dashData.length; c++) {
    var cat = (dashData[c][0] || "").toString().trim();
    var catLower = cat.toLowerCase();
    var target = parseFloat(dashData[c][1]) || 0;
    if (!cat || target <= 0 || catLower === "total" || catLower === "internet" || catLower.indexOf("category") !== -1 || catLower.indexOf("monthly budget") !== -1) continue;

    var actual = envSpend[catLower] || 0;
    var diff = target - actual;
    if (diff >= 0.01) leftoverList.push({ name: cat, diff: diff, actual: actual, target: target });
    else if (diff <= -0.01) overList.push({ name: cat, overBy: Math.abs(diff), actual: actual, target: target });
  }

  leftoverList.sort(function(a, b) { return b.diff - a.diff; });
  overList.sort(function(a, b) { return b.overBy - a.overBy; });
  var top3Leftover = leftoverList.slice(0, 3);

  var topMerchants = Object.keys(merchantStats).map(function(k) { return merchantStats[k]; });
  topMerchants.sort(function(a, b) { return b.total - a.total; });
  var top3Spots = topMerchants.slice(0, 3);

  function fmtMoney(val) {
    return "$" + Math.abs(val).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }

  var debtDeltaHtml = "";
  if (debtSheet && debtSheet.getLastRow() >= 9) {
    var dRows = debtSheet.getRange(8, 1, debtSheet.getLastRow() - 7, 7).getValues();
    for (var r = 1; r < dRows.length; r++) {
      var rowDate = dRows[r][0] instanceof Date ? dRows[r][0] : new Date(dRows[r][0]);
      if (isNaN(rowDate.getTime())) continue;
      if (rowDate.getFullYear() === targetYear && rowDate.getMonth() === targetMonth) {
        var prev = dRows[r - 1];
        var curr = dRows[r];
        var prevDebt = (parseFloat(prev[1])||0) + (parseFloat(prev[2])||0) + (parseFloat(prev[3])||0) + (parseFloat(prev[4])||0) + (parseFloat(prev[6])||0);
        var currDebt = (parseFloat(curr[1])||0) + (parseFloat(curr[2])||0) + (parseFloat(curr[3])||0) + (parseFloat(curr[4])||0) + (parseFloat(curr[6])||0);
        var debtChange = currDebt - prevDebt;
        var prevSav = parseFloat(prev[5]) || 0;
        var currSav = parseFloat(curr[5]) || 0;
        var savChange = currSav - prevSav;

        var debtColor = debtChange <= 0 ? "#10b981" : "#ef4444";
        var debtSign = debtChange <= 0 ? "-" : "+";
        var savColor = savChange >= 0 ? "#10b981" : "#ef4444";
        var savSign = savChange >= 0 ? "+" : "-";

        var horizons = [
          { label: "1 Year (12 mo)", months: 12 },
          { label: "3 Years (36 mo)", months: 36 },
          { label: "5 Years (60 mo)", months: 60 }
        ];
        var paceRowsHtml = "";
        for (var h = 0; h < horizons.length; h++) {
          var mCount = horizons[h].months;
          var projDebt = Math.max(0, currDebt + (debtChange * mCount));
          var projSav = Math.max(0, currSav + (savChange * mCount));
          var debtCellStr = projDebt <= 0.01
            ? '<span style="color:#10b981;font-weight:700;">$0.00 (Debt-Free!)</span>'
            : fmtMoney(projDebt);

          paceRowsHtml +=
            '<tr>' +
              '<td style="padding:5px 6px;border-top:1px solid #e2e8f0;font-size:13px;"><strong>' + horizons[h].label + '</strong></td>' +
              '<td style="padding:5px 6px;border-top:1px solid #e2e8f0;font-size:13px;text-align:right;">' + debtCellStr + '</td>' +
              '<td style="padding:5px 6px;border-top:1px solid #e2e8f0;font-size:13px;text-align:right;color:#10b981;font-weight:600;">' + fmtMoney(projSav) + '</td>' +
            '</tr>';
        }

        var payoffNote = "";
        if (debtChange < -0.01) {
          var monthsToZero = Math.ceil(currDebt / Math.abs(debtChange));
          payoffNote = '<div style="font-size:12px;color:#0f172a;margin-top:8px;">At ' + monthLabel + '\'s debt payoff pace (' + fmtMoney(Math.abs(debtChange)) + '/mo), you will be <strong>100% debt-free in ~' + monthsToZero + ' months</strong>.</div>';
        }

        debtDeltaHtml =
          '<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:14px;margin-bottom:16px;">' +
            '<div style="font-size:12px;font-weight:700;text-transform:uppercase;color:#64748b;margin-bottom:8px;">Debt &amp; Savings Snapshot</div>' +
            '<div style="font-size:14px;margin-bottom:4px;"><strong>Total Debt:</strong> ' + fmtMoney(currDebt) +
              ' (<span style="color:' + debtColor + ';font-weight:700;">' + debtSign + fmtMoney(debtChange) + '</span>)</div>' +
            '<div style="font-size:14px;margin-bottom:12px;"><strong>USAA Savings:</strong> ' + fmtMoney(currSav) +
              ' (<span style="color:' + savColor + ';font-weight:700;">' + savSign + fmtMoney(savChange) + '</span>)</div>' +
            '<div style="font-size:12px;font-weight:700;text-transform:uppercase;color:#3b82f6;margin-bottom:6px;">If Every Month Were Like ' + monthLabel + '...</div>' +
            '<table style="width:100%;border-collapse:collapse;background:#ffffff;border:1px solid #e2e8f0;border-radius:6px;">' +
              '<thead><tr style="background:#f1f5f9;">' +
                '<th style="padding:5px 6px;font-size:11px;text-align:left;color:#64748b;text-transform:uppercase;">Horizon</th>' +
                '<th style="padding:5px 6px;font-size:11px;text-align:right;color:#64748b;text-transform:uppercase;">Projected Debt</th>' +
                '<th style="padding:5px 6px;font-size:11px;text-align:right;color:#64748b;text-transform:uppercase;">Projected Savings</th>' +
              '</tr></thead><tbody>' + paceRowsHtml + '</tbody>' +
            '</table>' + payoffNote +
          '</div>';
        break;
      }
    }
  }

  var leftoverColor = leftoverCash >= 0 ? "#10b981" : "#ef4444";
  var leftoverSign = leftoverCash >= 0 ? "+" : "-";

  var html =
    '<div style="font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Arial,sans-serif;max-width:560px;margin:0 auto;color:#0f172a;line-height:1.5;">' +
      '<h2 style="margin:0 0 4px 0;font-size:20px;">' + monthLabel + ' Money Wrap-Up</h2>' +
      '<p style="margin:0 0 16px 0;font-size:13px;color:#64748b;">Automated monthly debrief from Aegis Budget</p>' +
      '<table style="width:100%;border-collapse:collapse;margin-bottom:16px;"><tr>' +
        '<td style="width:33%;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;">' +
          '<div style="font-size:11px;text-transform:uppercase;color:#64748b;font-weight:700;">Money In</div>' +
          '<div style="font-size:17px;font-weight:700;color:#10b981;">' + fmtMoney(moneyIn) + '</div></td>' +
        '<td style="width:33%;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;">' +
          '<div style="font-size:11px;text-transform:uppercase;color:#64748b;font-weight:700;">Money Out</div>' +
          '<div style="font-size:17px;font-weight:700;color:#0f172a;">' + fmtMoney(moneyOut) + '</div></td>' +
        '<td style="width:33%;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;">' +
          '<div style="font-size:11px;text-transform:uppercase;color:#64748b;font-weight:700;">Leftover Cash</div>' +
          '<div style="font-size:17px;font-weight:700;color:' + leftoverColor + ';">' + leftoverSign + fmtMoney(leftoverCash) + '</div></td>' +
      '</tr></table>' +
      debtDeltaHtml +
      '<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:14px;margin-bottom:16px;">' +
        '<div style="font-size:12px;font-weight:700;text-transform:uppercase;color:#64748b;margin-bottom:8px;">Envelope Wins (Most Leftover Cash)</div>';

  if (top3Leftover.length > 0) {
    for (var w = 0; w < top3Leftover.length; w++) {
      html += '<div style="font-size:14px;margin-bottom:4px;">• <strong>' + top3Leftover[w].name + ':</strong> <span style="color:#10b981;font-weight:600;">$' + top3Leftover[w].diff.toFixed(2) + ' left</span> ($' + top3Leftover[w].actual.toFixed(2) + ' of $' + top3Leftover[w].target.toFixed(2) + ')</div>';
    }
  } else {
    html += '<div style="font-size:13px;color:#64748b;">No envelopes ended with unspent balance.</div>';
  }

  html += '<div style="font-size:12px;font-weight:700;text-transform:uppercase;color:#64748b;margin:12px 0 8px 0;">Envelopes Over Target</div>';
  if (overList.length > 0) {
    for (var o = 0; o < overList.length; o++) {
      html += '<div style="font-size:14px;margin-bottom:4px;">• <strong>' + overList[o].name + ':</strong> <span style="color:#ef4444;font-weight:600;">+$' + overList[o].overBy.toFixed(2) + ' over</span> ($' + overList[o].actual.toFixed(2) + ' of $' + overList[o].target.toFixed(2) + ')</div>';
    }
  } else {
    html += '<div style="font-size:13px;color:#10b981;font-weight:600;">All envelopes stayed within target.</div>';
  }
  html += '</div><div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:14px;">' +
    '<div style="font-size:12px;font-weight:700;text-transform:uppercase;color:#64748b;margin-bottom:8px;">Top 3 Discretionary Spots</div>';
  if (top3Spots.length > 0) {
    for (var s = 0; s < top3Spots.length; s++) {
      html += '<div style="font-size:14px;margin-bottom:4px;">' + (s + 1) + '. <strong>' + top3Spots[s].name + '</strong> — $' + top3Spots[s].total.toFixed(2) + ' (' + top3Spots[s].visits + ' visit' + (top3Spots[s].visits === 1 ? '' : 's') + ')</div>';
    }
  } else {
    html += '<div style="font-size:13px;color:#64748b;">No discretionary purchases logged.</div>';
  }
  html += '</div></div>';

  MailApp.sendEmail({
    to: recipient,
    subject: "Aegis Budget: " + monthLabel + " Wrap-Up (" + leftoverSign + "$" + Math.abs(leftoverCash).toFixed(0) + ")",
    htmlBody: html
  });
}

function rolloverDebtForecastMonth() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var debtSheet = ss.getSheetByName("Debt Payoff & Forecast");
  if (!debtSheet) return;

  var today = new Date();
  var curYear = today.getFullYear();
  var curMonth = today.getMonth();

  var lastRow = debtSheet.getLastRow();
  if (lastRow < 8) return;
  var dates = debtSheet.getRange(8, 1, lastRow - 7, 1).getValues();

  var liveLinks = [[
    "='Interactive Dashboard'!$K$12", // Chase
    "='Interactive Dashboard'!$K$14", // Amex
    "='Interactive Dashboard'!$K$13", // USAA Credit Card
    "='Interactive Dashboard'!$K$16", // Vantage West
    "='Interactive Dashboard'!$K$6",  // Savings
    "='Interactive Dashboard'!$K$21"  // USAA Loan
  ]];

  for (var i = 0; i < dates.length; i++) {
    var d = dates[i][0] instanceof Date ? dates[i][0] : new Date(dates[i][0]);
    if (isNaN(d.getTime())) continue;
    var rowNum = i + 8;

    if (d.getFullYear() < curYear || (d.getFullYear() === curYear && d.getMonth() < curMonth)) {
      var formulas = debtSheet.getRange(rowNum, 2, 1, 6).getFormulas()[0];
      if (formulas.join("").indexOf("Interactive Dashboard") !== -1) {
        var vals = debtSheet.getRange(rowNum, 2, 1, 6).getValues();
        debtSheet.getRange(rowNum, 2, 1, 6).setValues(vals);
      }
    }
    if (d.getFullYear() === curYear && d.getMonth() === curMonth) {
      debtSheet.getRange(rowNum, 2, 1, 6).setFormulas(liveLinks);
    }
  }
}

// 5. ONE-CLICK TRIGGER INSTALLER
function installAllTriggers() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    ScriptApp.deleteTrigger(triggers[i]);
  }
  ScriptApp.newTrigger("postScheduledTransactions").timeBased().everyDays(1).atHour(6).create();
  ScriptApp.newTrigger("syncPaperlessBillsFromGmail").timeBased().everyDays(1).atHour(7).create();
  ScriptApp.newTrigger("runMonthlyRolloverAndSummary").timeBased().onMonthDay(1).atHour(1).create();
}

// 6. HELPER: READ ANNUAL SUBSCRIPTIONS & FULL DEBT PAYOFF FORECAST
function readAnnualSubs_(billsSheet, tz) {
  var annualSubs = [];
  if (!billsSheet) return annualSubs;
  var right = billsSheet.getRange("H34:L50").getValues();
  var annStart = -1;
  for (var i = 0; i < right.length; i++) {
    if (String(right[i][0] || "").trim().toLowerCase() === "renewal date") {
      annStart = i + 1;
      break;
    }
  }
  if (annStart < 0) return annualSubs;
  for (var j = annStart; j < right.length; j++) {
    var hVal = right[j][0];
    var hStr = String(hVal || "").trim();
    var payee = String(right[j][1] || "").trim();
    if (!hStr || hStr.toLowerCase().indexOf("total") === 0 || !payee) break;
    var month = 1, day = 1;
    if (hVal instanceof Date && !isNaN(hVal.getTime())) {
      month = parseInt(Utilities.formatDate(hVal, tz, "M"), 10);
      day = parseInt(Utilities.formatDate(hVal, tz, "d"), 10);
    } else {
      var dParsed = new Date(hVal);
      if (!isNaN(dParsed.getTime())) {
        month = dParsed.getMonth() + 1;
        day = dParsed.getDate();
      }
    }
    annualSubs.push({
      month: month,
      day: day,
      payee: payee,
      envelope: String(right[j][2] || "").trim(),
      account: String(right[j][3] || "").trim(),
      cost: Math.round(Math.abs(toNum_(right[j][4])) * 100) / 100
    });
  }
  return annualSubs;
}

function readDebtDetails_(dashSheet, debtSheet, tz) {
  if (!dashSheet || !debtSheet) {
    return { debtSummary: null, debtAccounts: [], debtTimeline: [] };
  }
  var chaseB = Math.max(0, toNum_(dashSheet.getRange("K12").getValue()));
  var usaaCcB = Math.max(0, toNum_(dashSheet.getRange("K13").getValue()));
  var amexB = Math.max(0, toNum_(dashSheet.getRange("K14").getValue()));
  var vwcuB = Math.max(0, toNum_(dashSheet.getRange("K16").getValue()));
  var loanB = Math.max(0, toNum_(dashSheet.getRange("K21").getValue()));

  var rawQ7 = debtSheet.getRange("Q7").getValue();
  var payoffLabel = formatMonthYear_(rawQ7, tz) || "Nov 2029";
  var retirementLabel = formatMonthYear_(debtSheet.getRange("F2").getValue(), tz);

  var lastRow = Math.min(debtSheet.getLastRow(), 120);
  var grid = debtSheet.getRange(1, 1, lastRow, 10).getValues();
  var targetRow = grid[1] || [];
  var aprRow = grid[3] || [];
  var chargesRow = grid[4] || [];
  var paymentRow = grid[5] || [];
  var headerRow = grid[7] || [];

  var todayYm = Utilities.formatDate(new Date(), tz, "yyyy-MM");
  var currentIdx = 8;
  for (var r = 8; r < grid.length; r++) {
    var rd = grid[r][0];
    if (!rd) continue;
    var rdObj = rd instanceof Date ? rd : new Date(rd);
    if (isNaN(rdObj.getTime())) continue;
    if (Utilities.formatDate(rdObj, tz, "yyyy-MM") <= todayYm) currentIdx = r;
  }

  var debtCols = [1, 2, 3, 4, 6]; // B=Chase, C=Amex, D=USAA CC, E=VWCU, G=USAA Loan
  var liveBalMap = { 1: chaseB, 2: amexB, 3: usaaCcB, 4: vwcuB, 6: loanB };
  var debtAccounts = [];
  for (var k = 0; k < debtCols.length; k++) {
    var col = debtCols[k];
    var nm = String(headerRow[col] || "").trim();
    if (!nm) continue;
    var apr = toNum_(aprRow[col]);
    if (apr > 1) apr = apr / 100;
    debtAccounts.push({
      name: nm,
      apr: Math.round(apr * 10000) / 10000,
      monthlyCharges: Math.round(toNum_(chargesRow[col]) * 100) / 100,
      basePayment: Math.round(toNum_(paymentRow[col]) * 100) / 100,
      currentBalance: Math.round(liveBalMap[col] * 100) / 100,
      payoffLabel: formatMonthYear_(targetRow[col], tz)
    });
  }

  var debtTimeline = [];
  for (var ti = currentIdx; ti < grid.length && debtTimeline.length < 60; ti++) {
    var td = grid[ti][0];
    if (!td) continue;
    var tdObj = td instanceof Date ? td : new Date(td);
    if (isNaN(tdObj.getTime())) continue;
    var rowDebt = Math.round(Math.max(0, toNum_(grid[ti][9])) * 100) / 100;
    var rowCc = Math.round(Math.max(0, toNum_(grid[ti][7])) * 100) / 100;
    var rowSavings = Math.round(Math.max(0, toNum_(grid[ti][5])) * 100) / 100;
    var balances = {};
    for (var bc = 0; bc < debtCols.length; bc++) {
      var ci = debtCols[bc];
      var bn = String(headerRow[ci] || "").trim();
      if (bn) balances[bn] = Math.round(Math.max(0, toNum_(grid[ti][ci])) * 100) / 100;
    }
    debtTimeline.push({
      month: Utilities.formatDate(tdObj, tz, "yyyy-MM"),
      totalDebt: rowDebt,
      totalCc: rowCc,
      savings: rowSavings,
      balances: balances
    });
  }

  var loanApr = toNum_(debtSheet.getRange("G4").getValue()) || 0.1793;
  if (loanApr > 1) loanApr = loanApr / 100;

  return {
    debtSummary: {
      totalDebt: Math.round((chaseB + usaaCcB + amexB + vwcuB + loanB) * 100) / 100,
      targetPayoffLabel: payoffLabel,
      retirementLabel: retirementLabel,
      loanApr: loanApr
    },
    debtAccounts: debtAccounts,
    debtTimeline: debtTimeline
  };
}

// 7. WEBHOOK GET (Token-Gated — Serves Ping, Init, Chunks, Archive, Trends, Annual Subs & Debt Forecast)
function doGet(e) {
  var params = (e && e.parameter) ? e.parameter : {};
  var auth = isAuthorized_(params.token || "");
  if (!auth.ok) {
    return jsonResponse_({ ok: false, status: "error", error: auth.error });
  }

  try {
    var mode = (params.mode || "init").toString().toLowerCase();
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var tz = ss.getSpreadsheetTimeZone() || "America/Chicago";
    var expSheet = ss.getSheetByName("Expenses & Incomes");

    if (mode === "ping") {
      return jsonResponse_({ ok: true, status: "ok", name: ss.getName(), timestamp: new Date().toISOString() });
    }

    // MODE A: ON-DEMAND SERVER-SIDE TRENDS AGGREGATION
    if (mode === "trends") {
      var startStr = params.start || "2020-01-01";
      var endStr = params.end || fastFormatYMD(new Date());
      var focus = (params.focus || "OVERALL").toString();
      var focusLower = focus.toLowerCase();

      var startDate = new Date(startStr + "T00:00:00");
      var endDate = new Date(endStr + "T23:59:59");
      var spanDays = Math.max(1, Math.round((endDate - startDate) / (1000 * 60 * 60 * 24)));
      var useWeekly = spanDays <= 95;

      var buckets = {};
      var bucketOrder = [];

      function getBucketKey(dObj, dateYMD) {
        if (!useWeekly) return dateYMD.substring(0, 7);
        var day = dObj.getDay();
        var mondayOffset = day === 0 ? -6 : 1 - day;
        var mon = new Date(dObj.getFullYear(), dObj.getMonth(), dObj.getDate() + mondayOffset);
        return fastFormatYMD(mon);
      }

      if (!useWeekly) {
        var cursor = new Date(startDate.getFullYear(), startDate.getMonth(), 1);
        var endMonth = new Date(endDate.getFullYear(), endDate.getMonth(), 1);
        while (cursor <= endMonth && bucketOrder.length < 150) {
          var k = fastFormatYMD(cursor).substring(0, 7);
          buckets[k] = { spend: 0, income: 0 };
          bucketOrder.push(k);
          cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
        }
      } else {
        var wCursor = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
        while (wCursor <= endDate && bucketOrder.length < 30) {
          var wk = getBucketKey(wCursor, fastFormatYMD(wCursor));
          if (!buckets[wk]) {
            buckets[wk] = { spend: 0, income: 0 };
            bucketOrder.push(wk);
          }
          wCursor = new Date(wCursor.getFullYear(), wCursor.getMonth(), wCursor.getDate() + 7);
        }
      }

      if (expSheet && expSheet.getLastRow() >= 2) {
        var tRows = expSheet.getRange(2, 1, expSheet.getLastRow() - 1, 6).getValues();
        for (var t = 0; t < tRows.length; t++) {
          var rawD = tRows[t][0];
          if (!rawD) continue;
          var dObj = rawD instanceof Date ? rawD : new Date(rawD);
          if (isNaN(dObj.getTime())) continue;
          var dStr = fastFormatYMD(dObj);
          if (dStr < startStr || dStr > endStr) continue;

          var envLow = (tRows[t][1] || "").toString().trim().toLowerCase();
          var payLow = (tRows[t][3] || "").toString().trim().toLowerCase();
          if (envLow === "transfer" || payLow.indexOf("baseline reconciliation") !== -1) continue;

          var amt = parseFloat(tRows[t][5]) || 0;
          if (amt === 0) continue;

          var bKey = getBucketKey(dObj, dStr);
          if (!buckets[bKey]) {
            buckets[bKey] = { spend: 0, income: 0 };
            bucketOrder.push(bKey);
          }

          if (focus === "OVERALL" || focus === "SPEND_ONLY" || focus === "INCOME_ONLY") {
            if (amt > 0) buckets[bKey].income += amt;
            else buckets[bKey].spend += Math.abs(amt);
          } else if (envLow === focusLower) {
            if (amt < 0) buckets[bKey].spend += Math.abs(amt);
            else buckets[bKey].spend = Math.max(0, buckets[bKey].spend - amt);
          }
        }
      }

      bucketOrder.sort();
      var series = bucketOrder.map(function(k) {
        return {
          key: k,
          spend: Math.round(buckets[k].spend * 100) / 100,
          income: Math.round(buckets[k].income * 100) / 100
        };
      });

      return jsonResponse_({ ok: true, status: "ok", useWeekly: useWeekly, series: series });
    }

    // MODE B: INCREMENTAL 3-MONTH CHUNK OR FULL ARCHIVE
    if (mode === "chunk" || mode === "archive") {
      var beforeStr = params.before || "9999-12-31";
      var monthsBack = parseInt(params.months, 10) || 3;
      var lowerBoundStr = "0000-01-01";
      if (mode === "chunk" && beforeStr !== "9999-12-31") {
        var bDate = new Date(beforeStr + "T00:00:00");
        var lDate = new Date(bDate.getFullYear(), bDate.getMonth() - monthsBack, bDate.getDate());
        lowerBoundStr = fastFormatYMD(lDate);
      }

      var chunkTxs = [];
      var hasMoreOlder = false;
      var oldestDateOut = beforeStr;

      if (expSheet && expSheet.getLastRow() >= 2) {
        var cRows = expSheet.getRange(2, 1, expSheet.getLastRow() - 1, 7).getValues();
        for (var c = 0; c < cRows.length; c++) {
          var rDate = cRows[c][0];
          if (!rDate) continue;
          var dt = rDate instanceof Date ? rDate : new Date(rDate);
          if (isNaN(dt.getTime())) continue;
          var fDate = fastFormatYMD(dt);
          if (mode === "chunk") {
            if (fDate >= beforeStr) continue;
            if (fDate < lowerBoundStr) { hasMoreOlder = true; continue; }
          }
          if (fDate < oldestDateOut) oldestDateOut = fDate;
          chunkTxs.push({
            rowNum: c + 2,
            date: fDate,
            envelope: (cRows[c][1] || "").toString().trim(),
            account: (cRows[c][2] || "").toString().trim(),
            payee: (cRows[c][3] || "").toString().trim(),
            notes: (cRows[c][4] || "").toString().trim(),
            amount: parseFloat(cRows[c][5]) || 0,
            pending: parseBoolPending_(cRows[c][6])
          });
        }
      }

      return jsonResponse_({
        ok: true,
        status: "ok",
        transactions: chunkTxs,
        hasMore: hasMoreOlder,
        oldestLoadedDate: oldestDateOut
      });
    }

    // MODE C: DEFAULT INITIAL STARTUP
    var dashSheet = ss.getSheetByName("Interactive Dashboard");
    var billsSheet = ss.getSheetByName("Monthly Bills by Account");
    var debtSheet = ss.getSheetByName("Debt Payoff & Forecast");

    var envelopes = [];
    var accounts = [];
    var bills = [];
    var paychecks = [];
    var futureTransactions = [];

    if (dashSheet) {
      var dashData = dashSheet.getRange("A8:G28").getValues();
      var seenCats = {};
      for (var i = 0; i < dashData.length; i++) {
        var cat = dashData[i][0] ? dashData[i][0].toString().trim() : "";
        var catLower = cat.toLowerCase();
        if (
          cat !== "" &&
          catLower !== "internet" &&
          catLower.indexOf("total") === -1 &&
          catLower.indexOf("category") === -1 &&
          catLower.indexOf("monthly budget") === -1 &&
          catLower.indexOf("status") === -1 &&
          !seenCats[catLower]
        ) {
          seenCats[catLower] = true;
          envelopes.push({
            category: cat,
            target: parseFloat(dashData[i][1]) || 0,
            spent: parseFloat(dashData[i][2]) || 0,
            remaining: parseFloat(dashData[i][3]) || 0,
            pctLeft: dashData[i][4] ? dashData[i][4].toString() : "",
            dailySpend: parseFloat(dashData[i][6]) || 0
          });
        }
      }

      var balData = dashSheet.getRange("I3:L25").getValues();
      var seenAccts = {};
      for (var b = 0; b < balData.length; b++) {
        var name = balData[b][0] ? balData[b][0].toString().trim() : "";
        var type = balData[b][1] ? balData[b][1].toString().trim() : "";
        var balVal = parseFloat(balData[b][2]);
        var nameLower = name.toLowerCase();
        if (
          name !== "" &&
          nameLower.indexOf("total") === -1 &&
          nameLower.indexOf("subtotal") === -1 &&
          nameLower.indexOf("position") === -1 &&
          nameLower.indexOf("account name") === -1 &&
          nameLower.indexOf("accounts") === -1 &&
          nameLower.indexOf("obligations") === -1 &&
          nameLower.indexOf("liabilities") === -1 &&
          nameLower.indexOf("summary") === -1 &&
          nameLower.indexOf("projection") === -1 &&
          nameLower.indexOf("overview") === -1 &&
          !isNaN(balVal) &&
          !seenAccts[nameLower]
        ) {
          seenAccts[nameLower] = true;
          accounts.push({ name: name, type: type, balance: balVal });
        }
      }
    }

    if (billsSheet) {
      var payRows = billsSheet.getRange("H10:L12").getValues();
      for (var p = 0; p < payRows.length; p++) {
        var pDay = parseInt((payRows[p][0] || "").toString().replace(/\D/g, ""), 10);
        var pSource = (payRows[p][1] || "").toString().trim();
        var pAcct = (payRows[p][2] || "USAA Checking").toString().trim();
        var pAmt = parseFloat(payRows[p][4]);
        if (!isNaN(pDay) && pSource && !isNaN(pAmt) && pAmt > 0) {
          paychecks.push({ day: pDay, payee: pSource + " Pay", account: pAcct, amount: pAmt, isIncome: true });
        }
      }

      var bRows = billsSheet.getRange("A10:F39").getValues();
      var currentSectionAccount = "Other Accounts";
      for (var r = 0; r < bRows.length; r++) {
        var colA = (bRows[r][0] || "").toString().trim();
        var colB = (bRows[r][1] || "").toString().trim();
        var colC = (bRows[r][2] || "").toString().trim();
        var colD = (bRows[r][3] || "").toString().trim();
        var colE = parseFloat(bRows[r][4]);
        var colF = bRows[r][5];

        if (colA !== "" && colB === "") {
          if (colA.toLowerCase().indexOf("chase") !== -1) currentSectionAccount = "Chase";
          else if (colA.toLowerCase().indexOf("usaa credit") !== -1) currentSectionAccount = "USAA Credit Card";
          else if (colA.toLowerCase().indexOf("usaa checking") !== -1) currentSectionAccount = "USAA Checking";
          else currentSectionAccount = "Other Accounts";
          continue;
        }

        var dayNum = parseInt(colA.replace(/\D/g, ""), 10);
        if (!isNaN(dayNum) && colB !== "" && !isNaN(colE) && colE > 0) {
          var acctName = currentSectionAccount;
          if (colB.toLowerCase().indexOf("spotify") !== -1) acctName = "Discover";
          else if (colB.toLowerCase().indexOf("amex interest") !== -1) acctName = "American Express";
          else if (colB.toLowerCase().indexOf("vwcu") !== -1) acctName = "Vantage West Credit Card";

          bills.push({
            day: dayNum,
            payee: colB,
            envelope: colC,
            account: acctName,
            section: currentSectionAccount,
            amount: colE,
            auto: colD.toLowerCase().indexOf("manual") === -1,
            paid: parseBoolPending_(colF)
          });
        }
      }
    }

    var annualSubs = readAnnualSubs_(billsSheet, tz);
    var debtData = readDebtDetails_(dashSheet, debtSheet, tz);

    var futSheet = ss.getSheetByName("Scheduled Future");
    if (futSheet && futSheet.getLastRow() >= 2) {
      var fRows = futSheet.getRange(2, 1, futSheet.getLastRow() - 1, 8).getValues();
      for (var fi = 0; fi < fRows.length; fi++) {
        var fd = fRows[fi][0];
        if (!fd) continue;
        var fdObj = fd instanceof Date ? fd : new Date(fd);
        if (isNaN(fdObj.getTime())) continue;
        futureTransactions.push({
          futureRowNum: fi + 2,
          date: fastFormatYMD(fdObj),
          envelope: (fRows[fi][1] || "Miscellaneous").toString().trim(),
          account: (fRows[fi][2] || "Chase").toString().trim(),
          payee: (fRows[fi][3] || "Scheduled").toString().trim(),
          notes: (fRows[fi][4] || "").toString().trim(),
          amount: parseFloat(fRows[fi][5]) || 0,
          pending: parseBoolPending_(fRows[fi][6]),
          transferTo: (fRows[fi][7] || "").toString().trim()
        });
      }
    }

    var transactions = [];
    var hasMoreOlder = false;
    var nowObj = new Date();
    var cutoffStr = fastFormatYMD(new Date(nowObj.getFullYear(), nowObj.getMonth() - 3, nowObj.getDate()));
    var oldestLoaded = cutoffStr;

    if (expSheet && expSheet.getLastRow() >= 2) {
      var expData = expSheet.getRange(2, 1, expSheet.getLastRow() - 1, 7).getValues();
      for (var j = 0; j < expData.length; j++) {
        var rawDate = expData[j][0];
        if (!rawDate) continue;
        var txDate = rawDate instanceof Date ? rawDate : new Date(rawDate);
        if (isNaN(txDate.getTime())) continue;
        var formattedDate = fastFormatYMD(txDate);
        if (formattedDate < cutoffStr) { hasMoreOlder = true; continue; }
        if (formattedDate < oldestLoaded) oldestLoaded = formattedDate;

        transactions.push({
          rowNum: j + 2,
          date: formattedDate,
          envelope: (expData[j][1] || "").toString().trim(),
          account: (expData[j][2] || "").toString().trim(),
          payee: (expData[j][3] || "").toString().trim(),
          notes: (expData[j][4] || "").toString().trim(),
          amount: parseFloat(expData[j][5]) || 0,
          pending: parseBoolPending_(expData[j][6])
        });
      }
    }

    return jsonResponse_({
      ok: true,
      generatedAt: new Date().toISOString(),
      envelopes: envelopes,
      accounts: accounts,
      paychecks: paychecks,
      bills: bills,
      annualSubs: annualSubs,
      futureTransactions: futureTransactions,
      debtSummary: debtData.debtSummary,
      debtAccounts: debtData.debtAccounts,
      debtTimeline: debtData.debtTimeline,
      transactions: transactions,
      hasMore: hasMoreOlder,
      oldestLoadedDate: oldestLoaded
    });
  } catch (err) {
    return jsonResponse_({ ok: false, status: "error", error: err.toString() });
  }
}

// 8. WEBHOOK POST (Token-Gated, LockService-Protected)
function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    var data = JSON.parse((e && e.postData && e.postData.contents) ? e.postData.contents : "{}");
    var auth = isAuthorized_(data.token || "");
    if (!auth.ok) {
      return jsonResponse_({ ok: false, status: "error", error: auth.error });
    }

    if (!lock.tryLock(10000)) {
      return jsonResponse_({ ok: false, status: "busy", error: "Spreadsheet is busy. Please retry." });
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var expSheet = ss.getSheetByName("Expenses & Incomes");
    var billsSheet = ss.getSheetByName("Monthly Bills by Account");
    if (!expSheet) {
      return jsonResponse_({ ok: false, status: "error", error: "Expenses & Incomes sheet not found" });
    }

    // ACTION A: TOGGLE PENDING? CHECKBOX (Column G)
    if (data.action === "togglePending" && data.rowNum) {
      var pendRow = parseInt(data.rowNum, 10);
      if (pendRow >= 2 && pendRow <= expSheet.getLastRow()) {
        var pVals = expSheet.getRange(pendRow, 1, 1, 6).getValues()[0];
        var pSheetPayee = (pVals[3] || "").toString().trim().toLowerCase();
        var pSheetAmt = Math.round((parseFloat(pVals[5]) || 0) * 100);
        var pReqPayee = (data.payee || "").toString().trim().toLowerCase();
        var pReqAmt = Math.round((parseFloat(data.amount) || 0) * 100);

        if (pSheetPayee === pReqPayee && pSheetAmt === pReqAmt) {
          ensurePendingCheckboxColumn(expSheet);
          var cellG = expSheet.getRange(pendRow, 7);
          cellG.insertCheckboxes();
          cellG.setValue(Boolean(data.pending));
          return jsonResponse_({ ok: true, status: "updated", rowNum: pendRow, pending: Boolean(data.pending) });
        }
        return jsonResponse_({ ok: false, status: "mismatch", error: "Row shifted since last sync; refresh first." });
      }
      return jsonResponse_({ ok: false, status: "error", error: "Invalid rowNum." });
    }

    // ACTION B: EDIT TRANSACTION ENVELOPE (Col B) AND/OR AMOUNT (Col F)
    if (data.action === "edit" && data.rowNum) {
      var editRow = parseInt(data.rowNum, 10);
      if (editRow >= 2 && editRow <= expSheet.getLastRow()) {
        var editVals = expSheet.getRange(editRow, 1, 1, 6).getValues()[0];
        var existingPayee = (editVals[3] || "").toString().trim().toLowerCase();
        var existingAmt = Math.round((parseFloat(editVals[5]) || 0) * 100);
        var targetPayee = (data.payee || "").toString().trim().toLowerCase();
        var targetOldAmt = Math.round((parseFloat(data.oldAmount) || 0) * 100);

        if (existingPayee === targetPayee && existingAmt === targetOldAmt) {
          var newSignedAmt = parseFloat(data.newAmount);
          if (!isNaN(newSignedAmt) && newSignedAmt !== 0) {
            expSheet.getRange(editRow, 6).setValue(newSignedAmt);
          }
          if (data.newEnvelope) {
            expSheet.getRange(editRow, 2).setValue(data.newEnvelope.toString().trim());
          }
          return jsonResponse_({ ok: true, status: "updated", rowNum: editRow, amount: newSignedAmt, envelope: data.newEnvelope || editVals[1] });
        }
        return jsonResponse_({ ok: false, status: "mismatch", error: "Row shifted since last sync; refresh first." });
      }
      return jsonResponse_({ ok: false, status: "error", error: "Invalid rowNum." });
    }

    // ACTION C: DELETE ROW FROM 'Expenses & Incomes'
    if (data.action === "delete" && data.rowNum) {
      var targetRow = parseInt(data.rowNum, 10);
      if (targetRow >= 2 && targetRow <= expSheet.getLastRow()) {
        var rowVals = expSheet.getRange(targetRow, 1, 1, 6).getValues()[0];
        var sheetPayee = (rowVals[3] || "").toString().trim().toLowerCase();
        var sheetAmt = Math.round((parseFloat(rowVals[5]) || 0) * 100);
        var reqPayee = (data.payee || "").toString().trim().toLowerCase();
        var reqAmt = Math.round((parseFloat(data.amount) || 0) * 100);

        if (sheetPayee === reqPayee && sheetAmt === reqAmt) {
          expSheet.deleteRow(targetRow);
          return jsonResponse_({ ok: true, status: "deleted", rowNum: targetRow });
        }
        return jsonResponse_({ ok: false, status: "mismatch", error: "Row shifted since last sync; refresh first." });
      }
      return jsonResponse_({ ok: false, status: "error", error: "Invalid rowNum." });
    }

    // ACTION D: DELETE STAGED ROW FROM 'Scheduled Future'
    if (data.action === "deleteFuture" && data.futureRowNum) {
      var futSheet = ss.getSheetByName("Scheduled Future");
      var fRow = parseInt(data.futureRowNum, 10);
      if (futSheet && fRow >= 2 && fRow <= futSheet.getLastRow()) {
        var fVals = futSheet.getRange(fRow, 1, 1, 6).getValues()[0];
        var fSheetPayee = (fVals[3] || "").toString().trim().toLowerCase();
        var fReqPayee = (data.payee || "").toString().trim().toLowerCase();
        if (fSheetPayee === fReqPayee) {
          futSheet.deleteRow(fRow);
          return jsonResponse_({ ok: true, status: "deletedFuture", futureRowNum: fRow });
        }
        return jsonResponse_({ ok: false, status: "mismatch", error: "Scheduled row shifted; refresh first." });
      }
      return jsonResponse_({ ok: false, status: "error", error: "Invalid futureRowNum." });
    }

    // ACTION E: INSERT NEW ROW
    var todayStr = fastFormatYMD(new Date());
    var dateStr = data.date || todayStr;
    var envelope = data.envelope || "Miscellaneous";
    var account = data.account || "Chase";
    var payee = (data.payee || "").toString().trim();
    var notes = data.notes || "Via Aegis App";
    var amount = parseFloat(data.amount) || 0;
    var isPending = Boolean(data.pending);
    var transferTo = (data.transferTo || "").toString().trim();

    if (!payee || amount === 0) {
      return jsonResponse_({ ok: false, status: "error", error: "Missing required payee or non-zero amount." });
    }

    if (dateStr > todayStr) {
      var futStage = getOrCreateFutureSheet(ss);
      futStage.appendRow([dateStr, envelope, account, payee, notes, amount, isPending, transferTo]);
      return jsonResponse_({ ok: true, status: "scheduled", date: dateStr });
    }

    ensurePendingCheckboxColumn(expSheet);
    expSheet.insertRowBefore(2);
    expSheet.getRange(2, 1, 1, 7).setValues([[dateStr, envelope, account, payee, notes, amount, isPending]]);
    expSheet.getRange("G2").insertCheckboxes();

    if (billsSheet) {
      var pLower = payee.toLowerCase().trim();
      var billPayees = billsSheet.getRange("B11:B39").getValues();
      for (var b = 0; b < billPayees.length; b++) {
        var sheetBill = (billPayees[b][0] || "").toString().replace(/\([^)]*\)/g, "").trim().toLowerCase();
        if (sheetBill && (sheetBill === pLower || sheetBill.indexOf(pLower) !== -1 || pLower.indexOf(sheetBill) !== -1)) {
          billsSheet.getRange("F" + (b + 11)).setValue(true);
          break;
        }
      }
    }

    return jsonResponse_({ ok: true, status: "success" });
  } catch (err) {
    return jsonResponse_({ ok: false, status: "error", error: err.toString() });
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}
