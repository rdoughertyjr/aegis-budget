import { toIsoDate, showToast, exportTransactionsCsv } from "./utils.js";
import {
  hasConnectionConfig,
  consumeSetupHash,
  loadLocalSnapshot,
  getSavedTheme,
  applyTheme,
  saveSplitPreset
} from "./storage.js";
import { apiGet, apiPost, flushOfflineQueue } from "./api.js";
import {
  state,
  markAllTabsDirty,
  applyPayloadToState,
  persistCurrentSnapshot,
  buildDemoPayload
} from "./state.js";
import { drawTrendsChart, computeLocalTrendsSeries } from "./charts.js";
import {
  showConfirmModal,
  resolveConfirmModal,
  openEditTxModal,
  closeEditTxModal,
  getEditingTxTarget,
  openMoveMoneyModal,
  closeMoveMoneyModal,
  openReconcileModal,
  closeReconcileModal,
  renderReconcileItems,
  openSettingsModal,
  closeSettingsModal,
  bindSettingsModalEvents
} from "./ui-modals.js";
import {
  syncDynamicDropdowns,
  renderUpcomingTiles,
  renderDashboard,
  renderAccounts,
  refreshDebtSimulatorUI,
  renderBillsChecklist,
  renderNetWorthSection,
  renderHistory,
  renderEnvelopeTransactions,
  renderDynamicChips,
  renderMerchantInsight,
  renderPayeeAutocomplete,
  renderOfflineBanner,
  showDemoWriteToast
} from "./views.js";

function setSyncBadge(mode, label) {
  const pill = document.getElementById("live-sync-pill");
  const dot = document.getElementById("sync-dot");
  const status = document.getElementById("sync-status");
  if (!pill || !dot || !status) return;
  pill.className = "live-sync" + (mode === "demo" ? " demo" : mode === "offline" || mode === "setup" ? " warning" : "");
  dot.className = "live-dot" + (mode === "syncing" ? " syncing" : mode === "offline" ? " offline" : mode === "demo" ? " demo" : "");
  status.innerText = label;
}

function updateSetupVisibility() {
  const setupCard = document.getElementById("setup-hero");
  const hasData = state.rawEnvelopes.length > 0 || state.rawAccounts.length > 0 || state.demoMode;
  if (setupCard) setupCard.style.display = (!hasConnectionConfig() && !state.demoMode && !hasData) ? "block" : "none";
  renderOfflineBanner();
  const bannerBtn = document.getElementById("banner-action-btn");
  if (bannerBtn) {
    bannerBtn.onclick = () => { if (state.demoMode) openSettingsModal(); else fetchSheetData(); };
  }
}

function renderActiveViewIfDirty() {
  if (!state.dirtyTabs[state.activeView]) return;
  if (state.activeView === "dashboard") {
    renderUpcomingTiles();
    renderDashboard(openEnvelopeDetail, openMoveMoneyModal);
  } else if (state.activeView === "transactions") {
    renderHistory(historyHandlers);
  } else if (state.activeView === "accounts") {
    renderAccounts(filterHistoryByAccount);
  } else if (state.activeView === "bills") {
    renderBillsChecklist(payManualBill);
  } else if (state.activeView === "trends") {
    fetchAndRenderTrends();
    renderNetWorthSection();
  } else if (state.activeView === "log") {
    renderDynamicChips(setPayee, loadSplitPreset);
  }
  state.dirtyTabs[state.activeView] = false;
}

function switchNav(viewId) {
  state.activeView = viewId;
  document.querySelectorAll(".view-panel").forEach((v) => { v.style.display = "none"; });
  document.querySelectorAll(".nav-item").forEach((n) => n.classList.remove("active"));
  document.getElementById(`view-${viewId}`).style.display = "block";
  document.getElementById(`nav-${viewId}`)?.classList.add("active");
  closePayeeAutocomplete();
  window.scrollTo({ top: 0, behavior: "auto" });
  renderActiveViewIfDirty();
}

function openEnvelopeDetail(catName, target, spent, remaining) {
  document.querySelectorAll(".view-panel").forEach((v) => { v.style.display = "none"; });
  document.getElementById("view-detail").style.display = "block";
  document.getElementById("detail-env-title").innerText = catName;
  document.getElementById("detail-target").innerText = `$${target.toFixed(2)}`;
  document.getElementById("detail-spent").innerText = `-$${spent.toFixed(2)}`;
  const remEl = document.getElementById("detail-remaining");
  remEl.innerText = `${remaining < 0 ? "-" : ""}$${Math.abs(remaining).toFixed(2)}`;
  remEl.style.color = remaining < 0 ? "var(--negative)" : "var(--accent)";
  renderEnvelopeTransactions(catName);
}

function closeEnvelopeDetail() {
  document.querySelectorAll(".view-panel").forEach((v) => { v.style.display = "none"; });
  document.getElementById("view-dashboard").style.display = "block";
}

function filterHistoryByAccount(accountName) {
  const acctSelect = document.getElementById("filter-account");
  document.getElementById("filter-envelope").value = "ALL";
  document.getElementById("filter-payee").value = "";
  if (![...acctSelect.options].some((o) => o.value === accountName)) {
    const opt = document.createElement("option");
    opt.value = accountName; opt.text = accountName;
    acctSelect.add(opt);
  }
  acctSelect.value = accountName;
  state.dirtyTabs.transactions = true;
  switchNav("transactions");
}

function initDates() {
  const todayStr = toIsoDate(new Date());
  ["tx-date", "inc-date", "tr-date"].forEach((id) => {
    const el = document.getElementById(id);
    if (el && !el.value) el.value = todayStr;
  });
  const startEl = document.getElementById("trends-start");
  const endEl = document.getElementById("trends-end");
  if (startEl && !startEl.value) {
    const d = new Date();
    startEl.value = toIsoDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 180));
  }
  if (endEl && !endEl.value) endEl.value = todayStr;
}

function closePayeeAutocomplete() {
  document.getElementById("payee-autocomplete-list")?.classList.remove("open");
}

function onEnvelopeSelected(envName) {
  const preferred = state.envelopeAccountRouting[envName];
  const sel = document.getElementById("tx-account");
  if (preferred && sel && [...sel.options].some((o) => o.value === preferred)) sel.value = preferred;
}

function setPayee(payee, env, acct) {
  document.getElementById("tx-payee").value = payee;
  if (env) {
    const envSel = document.getElementById("tx-envelope");
    if ([...envSel.options].some((o) => o.value === env)) { envSel.value = env; onEnvelopeSelected(env); }
  }
  if (acct) {
    const acctSel = document.getElementById("tx-account");
    if ([...acctSel.options].some((o) => o.value === acct)) acctSel.value = acct;
  }
  renderMerchantInsight(payee);
  closePayeeAutocomplete();
}

function loadSplitPreset(preset) {
  if (!state.isSplitMode) toggleSplitMode();
  if (preset.payee) document.getElementById("tx-payee").value = preset.payee;
  if (preset.env1) document.getElementById("split-env-1").value = preset.env1;
  if (preset.env2) document.getElementById("split-env-2").value = preset.env2;
  if (preset.account) {
    const sel = document.getElementById("tx-account");
    if ([...sel.options].some((o) => o.value === preset.account)) sel.value = preset.account;
  }
  showToast(`Loaded split preset: ${preset.name}`);
}

function setEntryMode(mode) {
  document.getElementById("expense-mode-section").style.display = mode === "expense" ? "block" : "none";
  document.getElementById("income-mode-section").style.display = mode === "income" ? "block" : "none";
  document.getElementById("transfer-mode-section").style.display = mode === "transfer" ? "block" : "none";
  document.getElementById("mode-expense-btn").className = mode === "expense" ? "mode-btn active" : "mode-btn";
  document.getElementById("mode-income-btn").className = mode === "income" ? "mode-btn income-active" : "mode-btn";
  document.getElementById("mode-transfer-btn").className = mode === "transfer" ? "mode-btn active" : "mode-btn";
  document.getElementById("entry-panel-title").innerText = {
    expense: "Fast Expense Entry",
    income: "Log Money In (Account Deposit)",
    transfer: "Account Transfer / Card Payment"
  }[mode] || "Fast Expense Entry";
  closePayeeAutocomplete();
}

function toggleSplitMode() {
  state.isSplitMode = !state.isSplitMode;
  document.getElementById("split-fields").style.display = state.isSplitMode ? "block" : "none";
  document.getElementById("split-toggle-text").innerText = state.isSplitMode ? "✕ Cancel Split" : "+ Split Between 2 Envelopes";
  document.getElementById("split-arrow").innerText = state.isSplitMode ? "▲" : "▼";
  if (!state.isSplitMode) document.getElementById("tx-amount").readOnly = false;
}

function updateTotalFromSplit() {
  const a1 = parseFloat(document.getElementById("split-amt-1").value) || 0;
  const a2 = parseFloat(document.getElementById("split-amt-2").value) || 0;
  if (a1 + a2 > 0) {
    document.getElementById("tx-amount").value = (a1 + a2).toFixed(2);
    document.getElementById("tx-amount").readOnly = true;
  }
}

function findDuplicateTransaction(dateStr, payeeStr, absAmount) {
  const targetPayee = (payeeStr || "").toLowerCase().trim();
  const targetAmt = Math.round(Math.abs(parseFloat(absAmount) || 0) * 100);
  if (!dateStr || !targetPayee || targetAmt === 0) return null;
  return state.rawTransactions.find((t) =>
    t.date === dateStr && (t.payee || "").toLowerCase().trim() === targetPayee &&
    Math.round(Math.abs(parseFloat(t.amount) || 0) * 100) === targetAmt
  ) || null;
}

function confirmDuplicate(match) {
  return showConfirmModal({
    badge: "Possible Duplicate",
    title: "Already in Your Ledger",
    body: "A transaction with the same name, date, and amount already exists. Log anyway?",
    match, yesText: "Yes, Log Anyway", isDanger: false
  });
}

/* ============================== SYNC & MUTATIONS ============================== */

function loadDemoMode() {
  applyPayloadToState(buildDemoPayload(), { isDemo: true });
  syncDynamicDropdowns();
  setSyncBadge("demo", "Demo Mode");
  updateSetupVisibility();
  renderActiveViewIfDirty();
}

async function fetchSheetData() {
  if (!hasConnectionConfig()) { setSyncBadge("setup", "Connect Sheet"); updateSetupVisibility(); return; }
  setSyncBadge("syncing", "Syncing...");
  try {
    await flushOfflineQueue();
    const data = await apiGet();
    applyPayloadToState(data, { isDemo: false });
    persistCurrentSnapshot();
    syncDynamicDropdowns();
    setSyncBadge("live", "Live Sync");
    document.getElementById("offline-status-indicator").innerText = "Future dates auto-stage";
    updateSetupVisibility();
    renderActiveViewIfDirty();
  } catch (err) {
    setSyncBadge("offline", "Offline / Auth Error");
    document.getElementById("offline-status-indicator").innerText = "Check Settings or connection";
    showToast(err.message || "Could not reach Google Sheet", true);
    updateSetupVisibility();
    renderActiveViewIfDirty();
  }
}

async function fetchAndRenderTrends() {
  const focus = document.getElementById("trends-focus").value || "OVERALL";
  const startStr = document.getElementById("trends-start").value || "2021-01-01";
  const endStr = document.getElementById("trends-end").value || toIsoDate(new Date());
  const tag = document.getElementById("trends-grouping-tag");
  tag.innerText = "Calculating...";
  if (state.demoMode || !hasConnectionConfig()) {
    const local = computeLocalTrendsSeries(startStr, endStr, focus);
    tag.innerText = local.useWeekly ? "Weekly (Local)" : "Monthly (Local)";
    drawTrendsChart(local.series, local.useWeekly, focus);
    return;
  }
  try {
    const data = await apiGet({ mode: "trends", start: startStr, end: endStr, focus });
    const useWeekly = Boolean(data.useWeekly);
    tag.innerText = useWeekly ? "Weekly Breakdown" : "Monthly Breakdown";
    drawTrendsChart(data.series || [], useWeekly, focus);
  } catch {
    const local = computeLocalTrendsSeries(startStr, endStr, focus);
    tag.innerText = "Offline (Local Data)";
    drawTrendsChart(local.series, local.useWeekly, focus);
  }
}

async function writeOrDemo(payload) {
  if (state.demoMode) { showDemoWriteToast(); return { ok: true, demo: true }; }
  return apiPost(payload);
}

const historyHandlers = {
  onTogglePending: async (rowNum, isNowPending, skipUndo = false) => {
    const tx = state.rawTransactions.find((t) => t.rowNum === rowNum);
    if (!tx) return;
    const prev = tx.pending;
    tx.pending = Boolean(isNowPending);
    persistCurrentSnapshot(); state.dirtyTabs.accounts = true; renderHistory(historyHandlers);
    try {
      await writeOrDemo({ action: "togglePending", rowNum: tx.rowNum, payee: tx.payee, amount: tx.amount, pending: tx.pending });
      if (!skipUndo) {
        showToast(tx.pending ? `Marked ${tx.payee} pending` : `Cleared ${tx.payee}`, false, {
          undoLabel: "Undo",
          onUndo: () => historyHandlers.onTogglePending(rowNum, prev, true)
        });
      }
    } catch (err) {
      tx.pending = prev; renderHistory(historyHandlers);
      showToast(err.message || "Failed to update pending status", true);
    }
  },
  onEditTx: (rowNum) => openEditTxModal(rowNum, fetchSheetData),
  onDeleteTx: async (rowNum) => {
    const tx = state.rawTransactions.find((t) => t.rowNum === rowNum);
    if (!tx) return;
    const snapshot = { ...tx };
    const ok = await showConfirmModal({ badge: "Delete Entry", title: "Remove Transaction?", body: "This deletes this row from your Google Sheet (you'll have 5 seconds to Undo).", match: tx, yesText: "Yes, Delete Row", isDanger: true });
    if (!ok) return;
    try {
      await writeOrDemo({ action: "delete", rowNum: tx.rowNum, payee: tx.payee, amount: tx.amount });
      state.rawTransactions = state.rawTransactions.filter((t) => t.rowNum !== rowNum);
      persistCurrentSnapshot(); markAllTabsDirty(); renderHistory(historyHandlers);
      showToast(`Removed ${snapshot.payee}`, false, {
        undoLabel: "Undo",
        onUndo: async () => {
          state.rawTransactions.unshift(snapshot);
          persistCurrentSnapshot(); markAllTabsDirty(); renderHistory(historyHandlers);
          if (!state.demoMode) {
            await writeOrDemo({
              date: snapshot.date, payee: snapshot.payee, account: snapshot.account,
              envelope: snapshot.envelope, amount: snapshot.amount,
              notes: snapshot.notes || "Restored via Undo", pending: Boolean(snapshot.pending)
            });
            fetchSheetData();
          }
          showToast(`Restored ${snapshot.payee}`);
        }
      });
      if (!state.demoMode) fetchSheetData();
    } catch (err) { showToast(err.message || "Error deleting row", true); }
  },
  onDeleteFuture: async (futureRowNum, payeeName) => {
    if (!window.confirm(`Cancel scheduled future entry "${payeeName}"?`)) return;
    try {
      await writeOrDemo({ action: "deleteFuture", futureRowNum, payee: payeeName });
      state.rawFutureTransactions = state.rawFutureTransactions.filter((f) => f.futureRowNum !== futureRowNum);
      persistCurrentSnapshot(); markAllTabsDirty(); renderHistory(historyHandlers);
      if (!state.demoMode) { showToast(`Canceled ${payeeName}`); fetchSheetData(); }
    } catch (err) { showToast(err.message || "Error canceling entry", true); }
  }
};

async function submitMoveMoney(e) {
  e.preventDefault();
  const fromEnvelope = document.getElementById("move-from-env").value;
  const toEnvelope = document.getElementById("move-to-env").value;
  const amount = Math.round(Math.abs(parseFloat(document.getElementById("move-amount").value) || 0) * 100) / 100;
  if (!fromEnvelope || !toEnvelope || fromEnvelope === toEnvelope || amount <= 0) {
    showToast("Choose two different categories and a positive amount", true);
    return;
  }
  closeMoveMoneyModal();
  const applyLocalMove = (from, to, amt) => {
    const fObj = state.rawEnvelopes.find((x) => x.category === from);
    const tObj = state.rawEnvelopes.find((x) => x.category === to);
    if (fObj) fObj.target = Math.max(0, (parseFloat(fObj.target) || 0) - amt);
    if (tObj) tObj.target = (parseFloat(tObj.target) || 0) + amt;
    persistCurrentSnapshot();
    markAllTabsDirty();
    renderActiveViewIfDirty();
  };
  try {
    await writeOrDemo({ action: "moveMoney", fromEnvelope, toEnvelope, amount });
    applyLocalMove(fromEnvelope, toEnvelope, amount);
    showToast(`Moved $${amount.toFixed(2)}: ${fromEnvelope} → ${toEnvelope}`, false, {
      undoLabel: "Undo",
      onUndo: async () => {
        await writeOrDemo({ action: "moveMoney", fromEnvelope: toEnvelope, toEnvelope: fromEnvelope, amount });
        applyLocalMove(toEnvelope, fromEnvelope, amount);
        showToast("Move undone");
        if (!state.demoMode) fetchSheetData();
      }
    });
    if (!state.demoMode) fetchSheetData();
  } catch (err) {
    showToast(err.message || "Could not move money", true);
  }
}

async function applyReconcileChecked() {
  const checked = [...document.querySelectorAll("[data-rec-row]:checked")].map((el) => parseInt(el.dataset.recRow, 10));
  if (checked.length === 0) { closeReconcileModal(); return; }
  for (const rowNum of checked) {
    await historyHandlers.onTogglePending(rowNum, false);
  }
  closeReconcileModal();
  state.dirtyTabs.accounts = true;
  renderActiveViewIfDirty();
  if (!state.demoMode) showToast(`Cleared ${checked.length} item${checked.length === 1 ? "" : "s"}`);
}

async function submitEditTx() {
  const target = getEditingTxTarget();
  if (!target) return;
  const rawNew = parseFloat(document.getElementById("edit-new-amount").value);
  const newEnvelope = document.getElementById("edit-new-envelope").value;
  if (isNaN(rawNew) || rawNew <= 0) { showToast("Enter a valid dollar amount greater than $0.00", true); return; }
  const oldAmt = parseFloat(target.amount) || 0;
  const newSignedAmt = (oldAmt >= 0 ? 1 : -1) * Math.abs(rawNew);
  closeEditTxModal();
  try {
    await writeOrDemo({ action: "edit", rowNum: target.rowNum, payee: target.payee, oldAmount: oldAmt, newAmount: newSignedAmt, newEnvelope });
    const item = state.rawTransactions.find((t) => t.rowNum === target.rowNum);
    if (item) { item.amount = newSignedAmt; item.envelope = newEnvelope; }
    persistCurrentSnapshot(); markAllTabsDirty(); renderHistory(historyHandlers);
    if (!state.demoMode) { showToast(`Updated ${target.payee}`); fetchSheetData(); }
  } catch (err) { showToast(err.message || "Error updating transaction", true); }
}

async function payManualBill(payee, env, acct, amt) {
  const dateStr = toIsoDate(new Date());
  const dup = findDuplicateTransaction(dateStr, payee, amt);
  if (dup) { if (!(await confirmDuplicate(dup))) return; }
  else if (!window.confirm(`Post ${payee} ($${amt.toFixed(2)}) to Google Sheet now?`)) return;
  try {
    await writeOrDemo({ date: dateStr, payee, account: acct, envelope: env, amount: -Math.abs(amt), notes: "Manual Bill Post via Aegis App", pending: true });
    const bill = state.rawBills.find((b) => String(b.payee || "").replace(/\([^)]*\)/g, "").trim().toLowerCase() === payee.toLowerCase());
    if (bill) bill.paid = true;
    renderBillsChecklist(payManualBill);
    if (!state.demoMode) { showToast(`Logged ${payee} ($${amt.toFixed(2)})`); fetchSheetData(); }
  } catch (err) { showToast(err.message || "Error posting bill", true); }
}

async function submitExpense(e) {
  e.preventDefault();
  closePayeeAutocomplete();
  const todayStr = toIsoDate(new Date()), dateVal = document.getElementById("tx-date").value;
  const isFuture = dateVal > todayStr, payee = document.getElementById("tx-payee").value.trim();
  const account = document.getElementById("tx-account").value, baseNote = document.getElementById("tx-notes").value.trim();
  const isPending = document.getElementById("tx-pending").checked;

  const dup = state.isSplitMode
    ? findDuplicateTransaction(dateVal, payee, document.getElementById("split-amt-1").value) || findDuplicateTransaction(dateVal, payee, document.getElementById("split-amt-2").value)
    : findDuplicateTransaction(dateVal, payee, document.getElementById("tx-amount").value);
  if (dup && !(await confirmDuplicate(dup))) return;

  const btn = document.getElementById("btn-save");
  btn.disabled = true; btn.innerText = isFuture ? "Staging..." : "Posting...";
  try {
    if (state.isSplitMode) {
      const env1 = document.getElementById("split-env-1").value, amt1 = Math.abs(parseFloat(document.getElementById("split-amt-1").value) || 0);
      const env2 = document.getElementById("split-env-2").value, amt2 = Math.abs(parseFloat(document.getElementById("split-amt-2").value) || 0);
      const total = (amt1 + amt2).toFixed(2);
      await writeOrDemo({ date: dateVal, payee, account, envelope: env1, amount: -amt1, notes: `Split (1/2) of $${total} at ${payee}${baseNote ? " - " + baseNote : ""}`, pending: isPending });
      await writeOrDemo({ date: dateVal, payee, account, envelope: env2, amount: -amt2, notes: `Split (2/2) of $${total} at ${payee}${baseNote ? " - " + baseNote : ""}`, pending: isPending });
      if (!state.demoMode) showToast(isFuture ? `Staged 2 split rows for ${dateVal}` : "Logged 2 split rows");
    } else {
      const envelope = document.getElementById("tx-envelope").value;
      const amount = -Math.abs(parseFloat(document.getElementById("tx-amount").value) || 0);
      await writeOrDemo({ date: dateVal, payee, account, envelope, amount, notes: baseNote || "Via Aegis App", pending: isPending });
      if (!state.demoMode) showToast(isFuture ? `Staged ${payee} for ${dateVal}` : "Saved to Google Sheet");
    }
    document.getElementById("tx-form").reset();
    document.getElementById("tx-pending").checked = true;
    document.getElementById("merchant-insight-pill").style.display = "none";
    initDates(); if (state.isSplitMode) toggleSplitMode();
    switchNav("dashboard");
    if (!state.demoMode) fetchSheetData();
  } catch (err) { showToast(err.message || "Error posting expense", true); }
  finally { btn.disabled = false; btn.innerText = "Log Expense to Google Sheet"; }
}

async function submitIncome(e) {
  e.preventDefault();
  const todayStr = toIsoDate(new Date()), dateVal = document.getElementById("inc-date").value;
  const isFuture = dateVal > todayStr, payee = document.getElementById("inc-payee").value.trim();
  const account = document.getElementById("inc-account").value, amount = Math.abs(parseFloat(document.getElementById("inc-amount").value) || 0);
  const notes = document.getElementById("inc-notes").value.trim() || "External Money In via Aegis App";
  const isPending = document.getElementById("inc-pending").checked;
  const dup = findDuplicateTransaction(dateVal, payee, amount);
  if (dup && !(await confirmDuplicate(dup))) return;
  const btn = document.getElementById("btn-income-save");
  btn.disabled = true; btn.innerText = isFuture ? "Staging..." : "Posting...";
  try {
    await writeOrDemo({ date: dateVal, payee, account, envelope: "Income", amount, notes, pending: isPending });
    if (!state.demoMode) showToast(isFuture ? `Staged +$${amount.toFixed(2)}` : `Logged +$${amount.toFixed(2)} to ${account}`);
    document.getElementById("income-form").reset(); document.getElementById("inc-pending").checked = true;
    initDates(); setEntryMode("expense"); switchNav("accounts");
    if (!state.demoMode) fetchSheetData();
  } catch (err) { showToast(err.message || "Error posting income", true); }
  finally { btn.disabled = false; btn.innerText = "Log Money In (+)"; }
}

async function submitTransfer(e) {
  e.preventDefault();
  const fromAcct = document.getElementById("tr-from").value, toAcct = document.getElementById("tr-to").value;
  if (fromAcct === toAcct) { showToast("Source and destination accounts must differ", true); return; }
  const todayStr = toIsoDate(new Date()), dateVal = document.getElementById("tr-date").value;
  const isFuture = dateVal > todayStr, amount = Math.abs(parseFloat(document.getElementById("tr-amount").value) || 0);
  const outPayee = `Transfer to ${toAcct}`, isPending = document.getElementById("tr-pending").checked;
  const suffix = document.getElementById("tr-notes").value.trim() ? ` - ${document.getElementById("tr-notes").value.trim()}` : "";
  const dup = findDuplicateTransaction(dateVal, outPayee, amount);
  if (dup && !(await confirmDuplicate(dup))) return;
  const btn = document.getElementById("btn-transfer-save");
  btn.disabled = true; btn.innerText = isFuture ? "Staging Transfer..." : "Executing Transfer...";
  try {
    if (isFuture) {
      await writeOrDemo({ date: dateVal, payee: outPayee, account: fromAcct, envelope: "Transfer", amount: -amount, notes: `Account transfer (${fromAcct} -> ${toAcct})${suffix}`, pending: isPending, transferTo: toAcct });
    } else {
      await writeOrDemo({ date: dateVal, payee: outPayee, account: fromAcct, envelope: "Transfer", amount: -amount, notes: `Account transfer outflow (${fromAcct} -> ${toAcct})${suffix}`, pending: isPending });
      await writeOrDemo({ date: dateVal, payee: `Transfer from ${fromAcct}`, account: toAcct, envelope: "Transfer", amount, notes: `Account transfer inflow (${fromAcct} -> ${toAcct})${suffix}`, pending: isPending });
    }
    if (!state.demoMode) showToast(isFuture ? `Staged transfer for ${dateVal}` : `Transferred $${amount.toFixed(2)}`);
    document.getElementById("transfer-form").reset(); document.getElementById("tr-pending").checked = true;
    initDates(); setEntryMode("expense"); switchNav("accounts");
    if (!state.demoMode) fetchSheetData();
  } catch (err) { showToast(err.message || "Error executing transfer", true); }
  finally { btn.disabled = false; btn.innerText = "Execute 2-Sided Transfer"; }
}

async function loadMoreHistoryChunk() {
  if (state.isLoadingChunk || !state.hasMoreHistory || state.demoMode) return;
  state.isLoadingChunk = true;
  const btn = document.getElementById("btn-load-more-months");
  if (btn) { btn.disabled = true; btn.innerText = "Loading 3 more months..."; }
  try {
    const data = await apiGet({ mode: "chunk", before: state.oldestLoadedDate || toIsoDate(new Date()), months: 3 });
    const existing = new Set(state.rawTransactions.map((t) => t.rowNum));
    (data.transactions || []).forEach((t) => { if (!existing.has(t.rowNum)) state.rawTransactions.push(t); });
    state.rawTransactions.sort((a, b) => a.rowNum - b.rowNum);
    state.hasMoreHistory = Boolean(data.hasMore);
    if (data.oldestLoadedDate && (!state.oldestLoadedDate || data.oldestLoadedDate < state.oldestLoadedDate)) state.oldestLoadedDate = data.oldestLoadedDate;
    state.dirtyTabs.log = true; renderHistory(historyHandlers);
    showToast(`Loaded ${(data.transactions || []).length} older transactions`);
  } catch (err) { showToast(err.message || "Could not load older chunk", true); }
  finally { state.isLoadingChunk = false; if (btn) { btn.disabled = false; btn.innerText = "Show 3 More Months"; } }
}

async function loadFullArchive() {
  if (state.isLoadingChunk || state.demoMode) return;
  state.isLoadingChunk = true;
  const btn = document.getElementById("btn-load-full-archive");
  if (btn) btn.innerText = "Loading full archive...";
  try {
    const data = await apiGet({ mode: "archive" });
    state.rawTransactions = data.transactions || []; state.hasMoreHistory = false;
    if (data.oldestLoadedDate) state.oldestLoadedDate = data.oldestLoadedDate;
    state.dirtyTabs.log = true; renderHistory(historyHandlers);
    showToast(`Loaded full archive (${state.rawTransactions.length} rows)`);
  } catch (err) { showToast(err.message || "Error loading full archive", true); }
  finally { state.isLoadingChunk = false; if (btn) btn.innerText = "Search All Years"; }
}

function handleIncomingUrlParams() {
  const params = new URLSearchParams(window.location.search);
  const tab = params.get("tab"), mode = params.get("mode");
  const shared = `${params.get("shared_title") || ""} ${params.get("shared_text") || ""}`.trim();
  if (tab === "log" || shared) {
    switchNav("log");
    if (mode === "income" || mode === "transfer" || mode === "expense") setEntryMode(mode);
  }
  if (shared) {
    setEntryMode("expense");
    const amtMatch = shared.match(/\$\s*([0-9,]+\.\d{2})/) || shared.match(/\b([0-9]+\.\d{2})\b/);
    if (amtMatch) document.getElementById("tx-amount").value = parseFloat(amtMatch[1].replace(/,/g, "")).toFixed(2);
    const merchantMatch = shared.match(/\b(?:at|to)\s+([A-Za-z0-9&'\- ]{2,30})/i);
    if (merchantMatch) document.getElementById("tx-payee").value = merchantMatch[1].trim();
    document.getElementById("tx-notes").value = shared.slice(0, 80);
    showToast("Pre-filled from Share");
  }
  if (window.location.search) window.history.replaceState({}, document.title, window.location.pathname);
}

function bindEvents() {
  document.querySelectorAll(".nav-item").forEach((btn) => btn.addEventListener("click", () => switchNav(btn.dataset.view)));
  document.getElementById("live-sync-pill")?.addEventListener("click", () => { if (!hasConnectionConfig()) openSettingsModal(); else fetchSheetData(); });
  document.getElementById("btn-open-settings")?.addEventListener("click", openSettingsModal);
  document.getElementById("btn-setup-connect")?.addEventListener("click", openSettingsModal);
  document.getElementById("btn-setup-demo")?.addEventListener("click", loadDemoMode);
  document.getElementById("btn-detail-back")?.addEventListener("click", closeEnvelopeDetail);

  document.getElementById("modal-no-btn")?.addEventListener("click", () => resolveConfirmModal(false));
  document.getElementById("modal-yes-btn")?.addEventListener("click", () => resolveConfirmModal(true));
  document.getElementById("btn-edit-cancel")?.addEventListener("click", closeEditTxModal);
  document.getElementById("btn-edit-save")?.addEventListener("click", submitEditTx);
  document.getElementById("btn-settings-close")?.addEventListener("click", closeSettingsModal);

  // Move Money modal
  document.getElementById("btn-move-cancel")?.addEventListener("click", closeMoveMoneyModal);
  document.getElementById("move-money-form")?.addEventListener("submit", submitMoveMoney);

  // Reconcile modal
  document.getElementById("btn-open-reconcile")?.addEventListener("click", openReconcileModal);
  document.getElementById("btn-rec-cancel")?.addEventListener("click", closeReconcileModal);
  document.getElementById("btn-rec-apply")?.addEventListener("click", applyReconcileChecked);
  document.getElementById("rec-account")?.addEventListener("change", renderReconcileItems);
  document.getElementById("rec-bank-balance")?.addEventListener("input", renderReconcileItems);

  // Debt What-If Simulator
  document.getElementById("sim-extra-slider")?.addEventListener("input", (e) => {
    state.debtSimExtra = parseInt(e.target.value, 10) || 0;
    refreshDebtSimulatorUI();
  });
  document.getElementById("btn-sim-avalanche")?.addEventListener("click", () => {
    state.debtSimStrategy = "avalanche";
    document.getElementById("btn-sim-avalanche").classList.add("active");
    document.getElementById("btn-sim-snowball").classList.remove("active");
    refreshDebtSimulatorUI();
  });
  document.getElementById("btn-sim-snowball")?.addEventListener("click", () => {
    state.debtSimStrategy = "snowball";
    document.getElementById("btn-sim-snowball").classList.add("active");
    document.getElementById("btn-sim-avalanche").classList.remove("active");
    refreshDebtSimulatorUI();
  });

  // History filters & CSV
  document.getElementById("filter-payee")?.addEventListener("input", () => renderHistory(historyHandlers));
  document.getElementById("filter-envelope")?.addEventListener("change", () => renderHistory(historyHandlers));
  document.getElementById("filter-account")?.addEventListener("change", () => renderHistory(historyHandlers));
  document.querySelectorAll("[data-quick-filter]").forEach((pill) => {
    pill.addEventListener("click", () => {
      const val = pill.dataset.quickFilter;
      const turningOff = state.historyQuickFilter === val;
      state.historyQuickFilter = turningOff ? "NONE" : val;
      state.pendingOnlyFilter = state.historyQuickFilter === "PENDING";
      document.querySelectorAll("[data-quick-filter]").forEach((p) => {
        p.classList.toggle("active", p.dataset.quickFilter === state.historyQuickFilter);
      });
      renderHistory(historyHandlers);
    });
  });
  document.getElementById("btn-filter-reset")?.addEventListener("click", () => {
    document.getElementById("filter-envelope").value = "ALL";
    document.getElementById("filter-account").value = "ALL";
    document.getElementById("filter-payee").value = "";
    state.pendingOnlyFilter = false;
    state.historyQuickFilter = "NONE";
    document.querySelectorAll("[data-quick-filter]").forEach((p) => p.classList.remove("active"));
    renderHistory(historyHandlers);
  });
  document.getElementById("checking-forecast-panel")?.addEventListener("toggle", (e) => {
    if (e.currentTarget.open) renderAccounts(filterHistoryByAccount);
  });
  document.getElementById("debt-waterfall-panel")?.addEventListener("toggle", (e) => {
    if (e.currentTarget.open) refreshDebtSimulatorUI();
  });
  document.getElementById("btn-export-csv")?.addEventListener("click", () => {
    exportTransactionsCsv(state.rawTransactions, "aegis-transactions.csv");
    showToast(`Exported ${state.rawTransactions.length} rows`);
  });
  document.getElementById("btn-load-more-months")?.addEventListener("click", loadMoreHistoryChunk);
  document.getElementById("btn-load-full-archive")?.addEventListener("click", loadFullArchive);

  // Trends
  document.getElementById("trends-focus")?.addEventListener("change", fetchAndRenderTrends);
  document.getElementById("trends-start")?.addEventListener("change", () => { document.querySelectorAll(".range-pill").forEach((p) => p.classList.remove("active")); fetchAndRenderTrends(); });
  document.getElementById("trends-end")?.addEventListener("change", () => { document.querySelectorAll(".range-pill").forEach((p) => p.classList.remove("active")); fetchAndRenderTrends(); });
  document.querySelectorAll(".range-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      document.querySelectorAll(".range-pill").forEach((p) => p.classList.remove("active"));
      pill.classList.add("active");
      const today = new Date();
      document.getElementById("trends-end").value = toIsoDate(today);
      document.getElementById("trends-start").value = pill.dataset.range === "ALL" ? "2021-01-01" : toIsoDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() - Number(pill.dataset.range)));
      fetchAndRenderTrends();
    });
  });

  // Fast Log
  document.getElementById("mode-expense-btn")?.addEventListener("click", () => setEntryMode("expense"));
  document.getElementById("mode-income-btn")?.addEventListener("click", () => setEntryMode("income"));
  document.getElementById("mode-transfer-btn")?.addEventListener("click", () => setEntryMode("transfer"));
  document.getElementById("split-header")?.addEventListener("click", toggleSplitMode);
  document.getElementById("split-amt-1")?.addEventListener("input", updateTotalFromSplit);
  document.getElementById("split-amt-2")?.addEventListener("input", updateTotalFromSplit);
  document.getElementById("btn-save-split-preset")?.addEventListener("click", () => {
    const name = window.prompt("Name this split preset (e.g. Big Box Store):");
    if (!name) return;
    saveSplitPreset({
      name: name.trim(),
      payee: document.getElementById("tx-payee").value.trim(),
      env1: document.getElementById("split-env-1").value,
      env2: document.getElementById("split-env-2").value,
      account: document.getElementById("tx-account").value
    });
    renderDynamicChips(setPayee, loadSplitPreset);
    showToast(`Saved preset "${name.trim()}"`);
  });

  document.querySelectorAll("[data-amt-add]").forEach((chip) => {
    chip.addEventListener("click", () => {
      const inp = document.getElementById("tx-amount");
      const val = chip.dataset.amtAdd;
      if (val === "CLEAR") { inp.value = ""; return; }
      const next = (parseFloat(inp.value) || 0) + parseFloat(val);
      inp.value = next.toFixed(2);
    });
  });

  document.getElementById("tx-envelope")?.addEventListener("change", (e) => onEnvelopeSelected(e.target.value));
  document.getElementById("tx-payee")?.addEventListener("input", (e) => renderPayeeAutocomplete(e.target.value, setPayee));
  document.getElementById("tx-payee")?.addEventListener("focus", (e) => renderPayeeAutocomplete(e.target.value, setPayee));
  document.querySelectorAll("[data-income-preset]").forEach((chip) => {
    chip.addEventListener("click", () => {
      document.getElementById("inc-payee").value = chip.dataset.incomePreset;
      document.getElementById("inc-notes").value = chip.dataset.incomeNote || "";
      document.getElementById("inc-amount").focus();
    });
  });

  document.getElementById("tx-form")?.addEventListener("submit", submitExpense);
  document.getElementById("income-form")?.addEventListener("submit", submitIncome);
  document.getElementById("transfer-form")?.addEventListener("submit", submitTransfer);
  document.addEventListener("click", (e) => {
    const group = document.getElementById("payee-field-group");
    if (group && !group.contains(e.target)) closePayeeAutocomplete();
  });

  bindSettingsModalEvents({
    onConnected: fetchSheetData,
    onDemoMode: loadDemoMode,
    onDisconnected: () => {
      applyPayloadToState({ envelopes: [], accounts: [], paychecks: [], bills: [], annualSubs: [], billAlerts: [], futureTransactions: [], netWorthHistory: [], transactions: [] }, { isDemo: false });
      syncDynamicDropdowns(); setSyncBadge("setup", "Connect Sheet"); updateSetupVisibility(); renderActiveViewIfDirty();
    },
    onThemeChanged: () => { state.dirtyTabs.accounts = true; state.dirtyTabs.trends = true; renderActiveViewIfDirty(); }
  });
  window.addEventListener("online", () => { if (hasConnectionConfig()) fetchSheetData(); });
}

window.addEventListener("DOMContentLoaded", async () => {
  applyTheme(getSavedTheme());
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});
  const importedHash = consumeSetupHash();
  initDates();
  bindEvents();
  if (hasConnectionConfig()) {
    const cached = loadLocalSnapshot();
    if (cached) { applyPayloadToState(cached, { isDemo: false }); syncDynamicDropdowns(); renderActiveViewIfDirty(); }
    if (importedHash) showToast("Connected from private setup link!");
    handleIncomingUrlParams();
    await fetchSheetData();
  } else {
    setSyncBadge("setup", "Connect Sheet"); updateSetupVisibility(); handleIncomingUrlParams();
  }
});
