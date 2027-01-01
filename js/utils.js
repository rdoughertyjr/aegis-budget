export const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const MONTH_LONG = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"
];

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function toIsoDate(d) {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export function formatMoney(val) {
  const num = parseFloat(val) || 0;
  return `$${Math.abs(num).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatSignedCurrency(val, isCreditOrLoan) {
  const num = parseFloat(val) || 0;
  const showNeg = isCreditOrLoan ? num > 0 : num < 0;
  return `${showNeg ? "-" : ""}${formatMoney(num)}`;
}

export function isLiabilityAccount(acctObj) {
  if (!acctObj) return false;
  const t = (acctObj.type || "").toLowerCase();
  const n = (acctObj.name || "").toLowerCase();
  return (
    t.includes("credit") ||
    t.includes("loan") ||
    t.includes("liabil") ||
    t.includes("payment plan") ||
    /\bcc\b/.test(t) ||
    n.includes("credit") ||
    n.includes("loan") ||
    n.includes("card") ||
    n.includes("amex") ||
    n.includes("american express") ||
    n.includes("chase") ||
    n.includes("discover")
  );
}

export function formatPayoffLabel(raw) {
  if (!raw) return "";
  const s = String(raw).trim();
  const m = s.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(?:(\d{1,2})\s+)?(\d{4})\b/i);
  if (m) {
    const mon = m[1].slice(0, 3);
    return `${mon.charAt(0).toUpperCase()}${mon.slice(1).toLowerCase()} ${m[3]}`;
  }
  return s;
}

let toastTimer = null;
export function showToast(msg, isError = false, options = {}) {
  const t = document.getElementById("toast");
  if (!t) return;
  t.innerHTML = "";
  t.className = isError ? "error" : "";

  const textSpan = document.createElement("span");
  textSpan.innerText = msg;
  t.appendChild(textSpan);

  const hasUndo = typeof options.onUndo === "function";
  if (hasUndo) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "toast-undo-btn";
    btn.innerText = options.undoLabel || "Undo";
    btn.onclick = () => {
      if (toastTimer) clearTimeout(toastTimer);
      t.style.display = "none";
      options.onUndo();
    };
    t.appendChild(btn);
  }

  t.style.display = "inline-flex";
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    t.style.display = "none";
  }, hasUndo ? 5500 : (isError ? 3600 : 2400));
}

export function exportTransactionsCsv(rows, filename = "aegis-transactions.csv") {
  const headers = ["Date", "Envelope", "Account", "Payee", "Notes", "Amount", "Pending"];
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [headers.join(",")];
  rows.forEach((r) => {
    lines.push([
      esc(r.date),
      esc(r.envelope),
      esc(r.account),
      esc(r.payee),
      esc(r.notes),
      (parseFloat(r.amount) || 0).toFixed(2),
      r.pending ? "1" : "0"
    ].join(","));
  });
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
