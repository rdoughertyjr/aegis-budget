import { escapeHtml, formatMoney, showToast, exportTransactionsCsv } from "./utils.js";
import {
  getConnectionConfig,
  saveConnectionConfig,
  clearConnectionConfig,
  buildSetupLink,
  getOfflineQueue,
  saveOfflineQueue,
  applyTheme,
  getSavedTheme
} from "./storage.js";
import { testConnection, flushOfflineQueue } from "./api.js";
import { state } from "./state.js";

let confirmResolveFn = null;
let editingTxTarget = null;

export function showConfirmModal({ badge, title, body, match, yesText, isDanger }) {
  return new Promise((resolve) => {
    confirmResolveFn = resolve;
    const badgeEl = document.getElementById("modal-badge");
    const yesBtn = document.getElementById("modal-yes-btn");
    badgeEl.innerText = badge;
    badgeEl.className = isDanger ? "modal-badge danger" : "modal-badge";
    yesBtn.innerText = yesText;
    yesBtn.className = isDanger ? "btn-modal-yes danger" : "btn-modal-yes";
    document.getElementById("modal-title").innerText = title;
    document.getElementById("modal-body").innerText = body;

    const amtVal = parseFloat(match?.amount) || 0;
    document.getElementById("modal-match-details").innerHTML = `
      <div class="modal-match-row"><span style="color:var(--text-muted);">Payee:</span><strong>${escapeHtml(match?.payee || "")}</strong></div>
      <div class="modal-match-row"><span style="color:var(--text-muted);">Date:</span><span>${escapeHtml(match?.date || "")}</span></div>
      <div class="modal-match-row"><span style="color:var(--text-muted);">Amount:</span><strong>${amtVal < 0 ? "-" : "+"}${formatMoney(amtVal)}</strong></div>
      <div class="modal-match-row"><span style="color:var(--text-muted);">Account / Env:</span><span>${escapeHtml(match?.account || "N/A")} • ${escapeHtml(match?.envelope || "N/A")}</span></div>
    `;
    document.getElementById("confirm-modal").classList.add("open");
  });
}

export function resolveConfirmModal(proceed) {
  document.getElementById("confirm-modal").classList.remove("open");
  if (confirmResolveFn) {
    const fn = confirmResolveFn;
    confirmResolveFn = null;
    fn(proceed);
  }
}

export function openEditTxModal(rowNum, onMissing) {
  const tx = state.rawTransactions.find((t) => t.rowNum === rowNum);
  if (!tx) {
    if (onMissing) onMissing();
    return;
  }
  editingTxTarget = tx;
  document.getElementById("edit-modal-details").innerHTML = `
    <div class="modal-match-row"><span style="color:var(--text-muted);">Payee:</span><strong>${escapeHtml(tx.payee)}</strong></div>
    <div class="modal-match-row"><span style="color:var(--text-muted);">Date / Account:</span><span>${escapeHtml(tx.date)} • ${escapeHtml(tx.account || "N/A")}</span></div>
  `;

  const envSelect = document.getElementById("edit-new-envelope");
  let matched = false;
  for (let i = 0; i < envSelect.options.length; i++) {
    if (envSelect.options[i].value.toLowerCase() === (tx.envelope || "").toLowerCase()) {
      envSelect.selectedIndex = i;
      matched = true;
      break;
    }
  }
  if (!matched && tx.envelope) {
    const opt = document.createElement("option");
    opt.value = tx.envelope;
    opt.text = tx.envelope;
    envSelect.add(opt);
    envSelect.value = tx.envelope;
  }
  document.getElementById("edit-new-amount").value = Math.abs(parseFloat(tx.amount) || 0).toFixed(2);
  document.getElementById("edit-tx-modal").classList.add("open");
}

export function closeEditTxModal() {
  document.getElementById("edit-tx-modal").classList.remove("open");
  editingTxTarget = null;
}

export function getEditingTxTarget() {
  return editingTxTarget;
}

export function openSettingsModal() {
  const cfg = getConnectionConfig();
  document.getElementById("cfg-script-url").value = cfg.scriptUrl;
  document.getElementById("cfg-api-token").value = cfg.token;
  document.getElementById("cfg-test-status").innerText = "";
  const themeBtn = document.getElementById("btn-toggle-theme");
  if (themeBtn) {
    themeBtn.innerText = getSavedTheme() === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode";
  }
  renderQueueSummaryInSettings();
  document.getElementById("settings-modal").classList.add("open");
}

export function closeSettingsModal() {
  document.getElementById("settings-modal").classList.remove("open");
}

export function renderQueueSummaryInSettings() {
  const box = document.getElementById("cfg-queue-summary");
  if (!box) return;
  const q = getOfflineQueue();
  box.innerText = q.length === 0
    ? "No pending offline writes."
    : `${q.length} offline write${q.length === 1 ? "" : "s"} waiting to sync.`;
}

export function bindSettingsModalEvents({ onConnected, onDemoMode, onDisconnected, onThemeChanged }) {
  document.getElementById("btn-cfg-test")?.addEventListener("click", async () => {
    const scriptUrl = document.getElementById("cfg-script-url").value.trim();
    const token = document.getElementById("cfg-api-token").value.trim();
    const statusEl = document.getElementById("cfg-test-status");
    if (!scriptUrl.startsWith("https://")) {
      statusEl.innerText = "Please enter a valid https:// Apps Script URL.";
      statusEl.style.color = "var(--negative)";
      return;
    }
    statusEl.innerText = "Testing connection...";
    statusEl.style.color = "var(--text-muted)";
    try {
      const res = await testConnection({ scriptUrl, token });
      statusEl.innerText = `Connected${res.name ? ` to "${res.name}"` : ""}!`;
      statusEl.style.color = "var(--positive)";
    } catch (err) {
      statusEl.innerText = `Failed: ${err.message}`;
      statusEl.style.color = "var(--negative)";
    }
  });

  document.getElementById("settings-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const scriptUrl = document.getElementById("cfg-script-url").value.trim();
    const token = document.getElementById("cfg-api-token").value.trim();
    if (!scriptUrl.startsWith("https://")) {
      showToast("Enter a valid https:// Apps Script URL", true);
      return;
    }
    saveConnectionConfig({ scriptUrl, token });
    closeSettingsModal();
    showToast("Saved connection settings");
    if (onConnected) await onConnected();
  });

  document.getElementById("btn-copy-setup-link")?.addEventListener("click", async () => {
    const link = buildSetupLink();
    if (!link) {
      showToast("Save your connection first", true);
      return;
    }
    try {
      await navigator.clipboard.writeText(link);
      showToast("Copied private #setup link!");
    } catch {
      window.prompt("Copy this private setup link:", link);
    }
  });

  document.getElementById("btn-toggle-theme")?.addEventListener("click", () => {
    const next = applyTheme(getSavedTheme() === "dark" ? "light" : "dark");
    document.getElementById("btn-toggle-theme").innerText = next === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode";
    if (onThemeChanged) onThemeChanged(next);
  });

  document.getElementById("btn-cfg-demo")?.addEventListener("click", () => {
    closeSettingsModal();
    if (onDemoMode) onDemoMode();
  });

  document.getElementById("btn-cfg-export-csv")?.addEventListener("click", () => {
    exportTransactionsCsv(state.rawTransactions, "aegis-loaded-transactions.csv");
    showToast(`Exported ${state.rawTransactions.length} rows to CSV`);
  });

  document.getElementById("btn-cfg-retry-queue")?.addEventListener("click", async () => {
    const res = await flushOfflineQueue();
    renderQueueSummaryInSettings();
    if (res.flushed > 0 && onConnected) await onConnected();
  });

  document.getElementById("btn-cfg-clear-queue")?.addEventListener("click", () => {
    saveOfflineQueue([]);
    renderQueueSummaryInSettings();
    showToast("Cleared offline queue");
  });

  document.getElementById("btn-cfg-disconnect")?.addEventListener("click", () => {
    if (!window.confirm("Remove your saved Sheet URL, access token, and local cache from this browser?")) return;
    clearConnectionConfig();
    closeSettingsModal();
    if (onDisconnected) onDisconnected();
  });
}
