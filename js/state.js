import { saveLocalSnapshot } from "./storage.js";
import { toIsoDate } from "./utils.js";

export const ENVELOPE_TONES = [
  { cls: "env-tone-sage", bar: "#6b9e78" },
  { cls: "env-tone-coral", bar: "#d99172" },
  { cls: "env-tone-slate", bar: "#5b82a8" },
  { cls: "env-tone-rose", bar: "#c96f7b" },
  { cls: "env-tone-teal", bar: "#579692" },
  { cls: "env-tone-amber", bar: "#c9974c" }
];

export const state = {
  demoMode: false,
  rawEnvelopes: [],
  rawAccounts: [],
  rawPaychecks: [],
  rawBills: [],
  rawAnnualSubs: [],
  rawBillAlerts: [],
  rawFutureTransactions: [],
  rawDebtSummary: null,
  rawDebtAccounts: [],
  rawDebtTimeline: [],
  rawNetWorthHistory: [],
  rawTransactions: [],
  hasMoreHistory: false,
  oldestLoadedDate: "",
  isLoadingChunk: false,
  payeeDictionary: [],
  envelopeAccountRouting: {},
  isSplitMode: false,
  pendingOnlyFilter: false,
  historyQuickFilter: "NONE",
  debtSimExtra: 0,
  debtSimStrategy: "avalanche",
  activeView: "dashboard",
  lastSyncAt: null,
  dirtyTabs: {
    dashboard: true,
    transactions: true,
    accounts: true,
    bills: true,
    trends: true,
    log: true
  }
};

export function markAllTabsDirty() {
  Object.keys(state.dirtyTabs).forEach((k) => {
    state.dirtyTabs[k] = true;
  });
}

export function persistCurrentSnapshot() {
  if (state.demoMode) return;
  saveLocalSnapshot({
    envelopes: state.rawEnvelopes,
    accounts: state.rawAccounts,
    paychecks: state.rawPaychecks,
    bills: state.rawBills,
    annualSubs: state.rawAnnualSubs,
    billAlerts: state.rawBillAlerts,
    futureTransactions: state.rawFutureTransactions,
    debtSummary: state.rawDebtSummary,
    debtAccounts: state.rawDebtAccounts,
    debtTimeline: state.rawDebtTimeline,
    netWorthHistory: state.rawNetWorthHistory,
    transactions: state.rawTransactions,
    hasMore: state.hasMoreHistory,
    oldestLoadedDate: state.oldestLoadedDate
  });
}

function parseLimitFromType(typeStr) {
  const m = String(typeStr || "").match(/\$\s*([0-9,]+(?:\.\d{1,2})?)\s*limit/i);
  return m ? parseFloat(m[1].replace(/,/g, "")) : 0;
}

export function applyPayloadToState(data, { isDemo = false } = {}) {
  if (!data) return;
  state.demoMode = isDemo;
  state.rawEnvelopes = (data.envelopes || []).filter((e) => {
    const low = String(e.category || "").toLowerCase().trim();
    return low && low !== "total" && low !== "category" && !low.includes("monthly budget") && !low.includes("spending status");
  });
  state.rawAccounts = (data.accounts || []).map((a) => ({
    ...a,
    limit: parseFloat(a.limit) || parseLimitFromType(a.type) || 0
  }));
  state.rawPaychecks = data.paychecks || [];
  state.rawBills = data.bills || [];
  state.rawAnnualSubs = data.annualSubs || [];
  state.rawBillAlerts = data.billAlerts || [];
  state.rawFutureTransactions = data.futureTransactions || [];
  state.rawDebtSummary = data.debtSummary || null;
  state.rawDebtAccounts = data.debtAccounts || [];
  state.rawDebtTimeline = data.debtTimeline || [];
  state.rawNetWorthHistory = data.netWorthHistory || [];
  state.rawTransactions = data.transactions || [];
  state.hasMoreHistory = Boolean(data.hasMore);
  state.oldestLoadedDate = data.oldestLoadedDate || "";
  state.lastSyncAt = data.generatedAt || new Date().toISOString();

  buildPayeeDictionaryAndRouting();
  markAllTabsDirty();
}

export function buildPayeeDictionaryAndRouting() {
  const payeeMap = {};
  const envAcctCounts = {};
  const nowYm = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}`;

  state.rawTransactions.forEach((t) => {
    const env = (t.envelope || "").trim();
    const acct = (t.account || "").trim();
    if (env && acct && env !== "Transfer" && env !== "Income") {
      if (!envAcctCounts[env]) envAcctCounts[env] = {};
      envAcctCounts[env][acct] = (envAcctCounts[env][acct] || 0) + 1;
    }

    const name = (t.payee || "").trim();
    if (!name) return;
    const lower = name.toLowerCase();
    if (lower.startsWith("transfer ") || lower.includes("baseline reconciliation")) return;
    const key = lower.replace(/[^a-z0-9]/g, "");
    if (!key) return;
    if (!payeeMap[key]) {
      payeeMap[key] = { name, count: 0, totalSpent: 0, monthVisits: 0, envCounts: {}, acctCounts: {} };
    }
    const item = payeeMap[key];
    item.count += 1;
    const amt = parseFloat(t.amount) || 0;
    if (amt < 0) item.totalSpent += Math.abs(amt);
    if ((t.date || "").startsWith(nowYm)) item.monthVisits += 1;
    if (env && env !== "Transfer" && env !== "Income") {
      item.envCounts[env] = (item.envCounts[env] || 0) + 1;
    }
    if (acct) {
      item.acctCounts[acct] = (item.acctCounts[acct] || 0) + 1;
    }
  });

  const learnedRouting = {};
  Object.entries(envAcctCounts).forEach(([env, counts]) => {
    const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    if (best) learnedRouting[env] = best[0];
  });
  state.envelopeAccountRouting = learnedRouting;

  state.payeeDictionary = Object.values(payeeMap)
    .map((item) => {
      const bestEnv = Object.entries(item.envCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || "";
      const bestAcct = Object.entries(item.acctCounts).sort((a, b) => b[1] - a[1])[0]?.[0]
        || (bestEnv ? learnedRouting[bestEnv] : "")
        || "";
      return {
        name: item.name,
        count: item.count,
        avgVisit: item.count > 0 ? item.totalSpent / item.count : 0,
        monthVisits: item.monthVisits,
        envelope: bestEnv,
        account: bestAcct
      };
    })
    .sort((a, b) => b.count - a.count);
}

export function buildDemoPayload() {
  const now = new Date();
  const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const pym = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}`;
  const dayIso = (offset) => toIsoDate(new Date(now.getFullYear(), now.getMonth(), Math.max(1, Math.min(28, now.getDate() + offset))));
  const futureIso = toIsoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 5));

  const timeline = [];
  for (let i = 0; i < 18; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
    const m = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const cardA = Math.max(0, 6200 - i * 380);
    const cardB = Math.max(0, 2800 - i * 190);
    const loan = Math.max(0, 12400 - i * 420);
    timeline.push({
      month: m,
      totalDebt: Math.round(cardA + cardB + loan),
      totalCc: Math.round(cardA + cardB),
      savings: Math.round(4500 + i * 310),
      balances: { "Primary Card": cardA, "Rewards Card": cardB, "Personal Loan": loan }
    });
  }

  const nwHistory = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const m = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const cash = 6600 + (5 - i) * 260;
    const debt = 25800 - (5 - i) * 880;
    nwHistory.push({ month: m, cash, totalDebt: debt, netWorth: cash - debt, runwayMonths: Math.round((cash / 1900) * 10) / 10 });
  }

  return {
    generatedAt: new Date().toISOString(),
    envelopes: [
      { category: "Groceries", target: 800, spent: 420.5, remaining: 379.5 },
      { category: "Dining", target: 250, spent: 148.2, remaining: 101.8 },
      { category: "Auto & Gas", target: 220, spent: 92.0, remaining: 128.0 },
      { category: "Utilities", target: 260, spent: 142.8, remaining: 117.2 },
      { category: "Streaming", target: 85, spent: 64.97, remaining: 20.03 },
      { category: "Household", target: 180, spent: 76.4, remaining: 103.6 },
      { category: "Entertainment", target: 120, spent: 132.0, remaining: -12.0 },
      { category: "Housing", target: 1650, spent: 1650, remaining: 0 }
    ],
    accounts: [
      { name: "Main Checking", type: "Primary Checking", balance: 3420.15, limit: 0 },
      { name: "Emergency Savings", type: "High-Yield Savings", balance: 4500.0, limit: 0 },
      { name: "Primary Card", type: "Credit Card - $12,000 Limit", balance: 6200.0, limit: 12000 },
      { name: "Rewards Card", type: "Credit Card - $10,000 Limit", balance: 2800.0, limit: 10000 },
      { name: "Personal Loan", type: "Installment Loan", balance: 12400.0, limit: 0 }
    ],
    paychecks: [
      { day: 1, payee: "Primary Payroll", account: "Main Checking", amount: 2850.0, isIncome: true },
      { day: 15, payee: "Primary Payroll", account: "Main Checking", amount: 2850.0, isIncome: true }
    ],
    bills: [
      { day: 1, payee: "Rent", envelope: "Housing", account: "Main Checking", section: "Checking", amount: 1650.0, auto: true, paid: true },
      { day: 6, payee: "Electric Utility", envelope: "Utilities", account: "Primary Card", section: "Primary Card", amount: 142.8, auto: false, paid: false },
      { day: 12, payee: "Cloud Stream", envelope: "Streaming", account: "Primary Card", section: "Primary Card", amount: 18.99, auto: true, paid: false },
      { day: 18, payee: "Mobile Service", envelope: "Utilities", account: "Rewards Card", section: "Rewards Card", amount: 85.0, auto: true, paid: false }
    ],
    billAlerts: [
      { date: dayIso(-3), payee: "Cloud Stream", oldAmt: 14.99, newAmt: 18.99, delta: 4.0, pct: 26.7 }
    ],
    annualSubs: [
      { month: 2, day: 10, payee: "Warehouse Club", envelope: "Groceries", account: "Rewards Card", cost: 65.0, daysUntilRenewal: 40, monthlyReserve: 5.42, fundedSoFar: 57.88 },
      { month: 9, day: 1, payee: "Cloud Backup", envelope: "Streaming", account: "Primary Card", cost: 99.0, daysUntilRenewal: 243, monthlyReserve: 8.25, fundedSoFar: 33.0 },
      { month: 11, day: 20, payee: "Password Manager", envelope: "Streaming", account: "Primary Card", cost: 36.0, daysUntilRenewal: 323, monthlyReserve: 3.0, fundedSoFar: 4.15 }
    ],
    futureTransactions: [
      { futureRowNum: 2, date: futureIso, envelope: "Transfer", account: "Main Checking", payee: "Transfer to Primary Card", notes: "Scheduled demo payment", amount: -450.0, pending: true, transferTo: "Primary Card" }
    ],
    debtSummary: {
      totalDebt: 21400,
      targetPayoffLabel: "Jul 2028",
      retirementLabel: "May 2031",
      loanApr: 0.089,
      adbInterestThisCycle: 148.62
    },
    debtAccounts: [
      { name: "Primary Card", apr: 0.2199, monthlyCharges: 450, basePayment: 830, currentBalance: 6200, payoffLabel: "Jun 2028" },
      { name: "Rewards Card", apr: 0.1499, monthlyCharges: 220, basePayment: 410, currentBalance: 2800, payoffLabel: "Apr 2028" },
      { name: "Personal Loan", apr: 0.089, monthlyCharges: 0, basePayment: 490, currentBalance: 12400, payoffLabel: "Jul 2028" }
    ],
    debtTimeline: timeline,
    netWorthHistory: nwHistory,
    transactions: [
      { rowNum: 2, date: dayIso(-1), envelope: "Groceries", account: "Rewards Card", payee: "Corner Market", notes: "Weekly produce", amount: -112.4, pending: true },
      { rowNum: 3, date: dayIso(-2), envelope: "Dining", account: "Primary Card", payee: "Neighborhood Cafe", notes: "Lunch", amount: -28.5, pending: false },
      { rowNum: 4, date: `${ym}-01`, envelope: "Housing", account: "Main Checking", payee: "Rent", notes: "Auto ACH", amount: -1650.0, pending: false },
      { rowNum: 5, date: `${ym}-01`, envelope: "Income", account: "Main Checking", payee: "Primary Payroll", notes: "Direct deposit", amount: 2850.0, pending: false },
      { rowNum: 6, date: `${pym}-22`, envelope: "Groceries", account: "Rewards Card", payee: "Corner Market", notes: "Stock-up", amount: -164.2, pending: false },
      { rowNum: 7, date: `${pym}-18`, envelope: "Auto & Gas", account: "Primary Card", payee: "City Fuel", notes: "Full tank", amount: -46.0, pending: false },
      { rowNum: 8, date: `${pym}-15`, envelope: "Entertainment", account: "Primary Card", payee: "Local Cinema", notes: "Movie night", amount: -42.0, pending: false }
    ],
    hasMore: false,
    oldestLoadedDate: `${pym}-15`
  };
}
