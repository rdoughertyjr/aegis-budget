import {
  MONTH_SHORT,
  MONTH_LONG,
  escapeHtml,
  toIsoDate,
  formatMoney,
  formatSignedCurrency,
  isLiabilityAccount,
  formatPayoffLabel,
  showToast
} from "./utils.js";
import { state, ENVELOPE_TONES } from "./state.js";
import { drawDebtTimelineChart } from "./charts.js";

function populateSelectOptions(selectEl, values, { includeAll = false, allLabel = "All", preserve = true, extras = [] } = {}) {
  if (!selectEl) return;
  const prev = selectEl.value;
  selectEl.innerHTML = "";
  if (includeAll) {
    const opt = document.createElement("option");
    opt.value = "ALL";
    opt.text = allLabel;
    selectEl.add(opt);
  }
  const seen = new Set();
  [...values, ...extras].forEach((v) => {
    const clean = String(v || "").trim();
    if (!clean || seen.has(clean.toLowerCase())) return;
    seen.add(clean.toLowerCase());
    const opt = document.createElement("option");
    opt.value = clean;
    opt.text = clean;
    selectEl.add(opt);
  });
  if (preserve && prev && [...selectEl.options].some((o) => o.value === prev)) {
    selectEl.value = prev;
  }
}

export function syncDynamicDropdowns() {
  const envNames = state.rawEnvelopes.map((e) => e.category).filter(Boolean);
  const acctNames = state.rawAccounts.map((a) => a.name).filter(Boolean);

  // Also include envelopes/accounts seen only in transactions (e.g., Income, Transfer)
  const txEnvs = state.rawTransactions.map((t) => t.envelope).filter((e) => e && e !== "Income" && e !== "Transfer");
  const allEnvs = [...envNames, ...txEnvs];

  populateSelectOptions(document.getElementById("filter-envelope"), allEnvs, {
    includeAll: true, allLabel: "All Envelopes", extras: ["Income", "Transfer"]
  });
  populateSelectOptions(document.getElementById("filter-account"), acctNames, {
    includeAll: true, allLabel: "All Accounts"
  });
  populateSelectOptions(document.getElementById("tx-envelope"), allEnvs);
  populateSelectOptions(document.getElementById("split-env-1"), allEnvs);
  populateSelectOptions(document.getElementById("split-env-2"), allEnvs);
  populateSelectOptions(document.getElementById("edit-new-envelope"), allEnvs, { extras: ["Income", "Transfer"] });

  populateSelectOptions(document.getElementById("tx-account"), acctNames);
  populateSelectOptions(document.getElementById("inc-account"), acctNames);
  populateSelectOptions(document.getElementById("tr-from"), acctNames);
  populateSelectOptions(document.getElementById("tr-to"), acctNames);

  const trendsFocus = document.getElementById("trends-focus");
  if (trendsFocus) {
    const prev = trendsFocus.value || "OVERALL";
    const envGroup = document.getElementById("trends-env-optgroup");
    if (envGroup) {
      envGroup.innerHTML = "";
      const seen = new Set();
      allEnvs.forEach((name) => {
        const clean = String(name || "").trim();
        if (!clean || seen.has(clean.toLowerCase())) return;
        seen.add(clean.toLowerCase());
        const opt = document.createElement("option");
        opt.value = clean;
        opt.text = clean;
        envGroup.appendChild(opt);
      });
    }
    if ([...trendsFocus.options].some((o) => o.value === prev)) {
      trendsFocus.value = prev;
    }
  }
}

export function getNextRotationEvents() {
  const now = new Date();
  const todayZero = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const nextMonthMaxDay = new Date(now.getFullYear(), now.getMonth() + 2, 0).getDate();
  const horizonDate = new Date(now.getFullYear(), now.getMonth() + 1, Math.min(now.getDate(), nextMonthMaxDay));

  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();

  const postedThisMonth = {};
  state.rawTransactions.forEach((t) => {
    if (!t.date) return;
    const parts = t.date.split("-");
    if (parts.length === 3 && parseInt(parts[0], 10) === currentYear && parseInt(parts[1], 10) - 1 === currentMonth) {
      postedThisMonth[(t.payee || "").toLowerCase().trim()] = true;
    }
  });

  const combinedEvents = state.rawPaychecks.map((p) => ({
    day: p.day,
    payee: p.payee,
    envelope: p.envelope || "Income",
    account: p.account,
    amount: Math.abs(parseFloat(p.amount) || 0),
    isIncome: true,
    paidThisMonth: false
  }));

  state.rawBills.forEach((b) => {
    const cleanPayee = String(b.payee || "").replace(/\([^)]*\)/g, "").trim();
    const amt = Math.abs(parseFloat(b.amount) || 0);
    combinedEvents.push({
      day: b.day,
      payee: cleanPayee,
      envelope: b.envelope || "Utilities",
      account: b.account,
      amount: -amt,
      isIncome: false,
      paidThisMonth: Boolean(b.paid)
    });
  });

  const candidates = [];
  const seenKeys = {};

  for (let mOffset = 0; mOffset <= 1; mOffset++) {
    const target = new Date(currentYear, currentMonth + mOffset, 1);
    const yr = target.getFullYear();
    const mo = target.getMonth();
    const maxDay = new Date(yr, mo + 1, 0).getDate();

    combinedEvents.forEach((ev) => {
      const clampedDay = Math.min(ev.day || 1, maxDay);
      const evDate = new Date(yr, mo, clampedDay);
      if (evDate < todayZero || evDate > horizonDate) return;

      if (mOffset === 0 && clampedDay <= now.getDate()) {
        const pLow = (ev.payee || "").toLowerCase();
        if (ev.paidThisMonth || postedThisMonth[pLow]) return;
      }

      const key = `${(ev.payee || "").toLowerCase()}|${(ev.account || "").toLowerCase()}|${ev.day}`;
      if (seenKeys[key]) return;
      seenKeys[key] = true;

      const diffDays = Math.round((evDate - todayZero) / (1000 * 60 * 60 * 24));
      candidates.push({
        dateObj: evDate,
        date: toIsoDate(evDate),
        dateLabel: `${MONTH_SHORT[mo]} ${clampedDay}`,
        countdown: diffDays === 0 ? "Today" : diffDays === 1 ? "Tomorrow" : `In ${diffDays}d`,
        payee: ev.payee,
        envelope: ev.envelope,
        account: ev.account,
        amount: ev.amount,
        isIncome: ev.isIncome,
        isManualFuture: false
      });
    });
  }

  state.rawFutureTransactions.forEach((ft) => {
    if (!ft.date) return;
    const parts = ft.date.split("-");
    if (parts.length !== 3) return;
    const fDate = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
    if (isNaN(fDate.getTime())) return;
    const diffDays = Math.round((fDate - todayZero) / (1000 * 60 * 60 * 24));
    const amt = parseFloat(ft.amount) || 0;

    candidates.push({
      futureRowNum: ft.futureRowNum,
      dateObj: fDate,
      date: ft.date,
      dateLabel: `${MONTH_SHORT[fDate.getMonth()]} ${fDate.getDate()}`,
      countdown: diffDays <= 0 ? "Today" : diffDays === 1 ? "Tomorrow" : `In ${diffDays}d`,
      payee: ft.payee,
      envelope: ft.envelope,
      account: ft.account,
      amount: amt,
      isIncome: amt > 0,
      isManualFuture: true
    });

    if (ft.transferTo) {
      candidates.push({
        futureRowNum: ft.futureRowNum,
        dateObj: fDate,
        date: ft.date,
        dateLabel: `${MONTH_SHORT[fDate.getMonth()]} ${fDate.getDate()}`,
        countdown: diffDays <= 0 ? "Today" : diffDays === 1 ? "Tomorrow" : `In ${diffDays}d`,
        payee: `Transfer from ${ft.account}`,
        envelope: "Transfer",
        account: ft.transferTo,
        amount: Math.abs(amt),
        isIncome: true,
        isManualFuture: true
      });
    }
  });

  candidates.sort((a, b) => {
    if (a.dateObj.getTime() !== b.dateObj.getTime()) return a.dateObj - b.dateObj;
    return (b.isIncome ? 1 : 0) - (a.isIncome ? 1 : 0);
  });
  return candidates;
}

export function renderUpcomingTiles() {
  const container = document.getElementById("upcoming-tiles-container");
  if (!container) return;

  const nextFour = getNextRotationEvents().slice(0, 4);
  container.innerHTML = "";
  if (nextFour.length === 0) {
    container.innerHTML = `<div class="upcoming-tile" style="grid-column: 1 / -1;"><span class="upcoming-date">No scheduled items loaded yet.</span></div>`;
    return;
  }

  nextFour.forEach((item) => {
    const tile = document.createElement("div");
    tile.className = `upcoming-tile ${item.isIncome ? "income-tile" : ""}`;
    const sign = item.isIncome ? "+" : "-";
    const amtColor = item.isIncome ? "var(--positive)" : "var(--text)";
    tile.innerHTML = `
      <div class="upcoming-date">
        <span>${escapeHtml(item.dateLabel)}</span>
        <span style="color:${item.isIncome ? "var(--positive)" : "var(--accent)"};">${escapeHtml(item.countdown)}</span>
      </div>
      <div class="upcoming-payee" title="${escapeHtml(item.payee)}">${escapeHtml(item.payee)}</div>
      <div class="upcoming-footer">
        <span class="upcoming-acct">${escapeHtml(item.account)}</span>
        <span class="upcoming-amt" style="color:${amtColor};">${sign}${formatMoney(item.amount)}</span>
      </div>
    `;
    container.appendChild(tile);
  });
}

export function renderDashboard(onOpenEnvelope) {
  const container = document.getElementById("envelopes-container");
  if (!container) return;
  container.innerHTML = "";

  const now = new Date();
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const daysLeft = Math.max(1, daysInMonth - now.getDate());
  document.getElementById("kpi-days").innerText = `${daysLeft} days left`;

  const fixedEnvelopes = new Set(
    state.rawBills.map((b) => String(b.envelope || "").toLowerCase().trim()).filter(Boolean)
  );

  let totalVarRemaining = 0;
  let toneIdx = 0;

  if (state.rawEnvelopes.length === 0) {
    container.innerHTML = `<p class="empty-state">No envelopes loaded yet. Connect your Google Sheet or try Demo Mode from Settings.</p>`;
  }

  state.rawEnvelopes.forEach((env) => {
    const cat = String(env.category || "").trim();
    if (!cat) return;
    const spent = Math.abs(parseFloat(env.spent) || 0);
    const target = parseFloat(env.target) || 0;
    const remaining = target - spent;
    const rawPct = target > 0 ? Math.round((remaining / target) * 100) : 0;
    const barPct = Math.max(0, Math.min(100, rawPct));
    const dailyBurn = remaining > 0 ? (remaining / daysLeft).toFixed(2) : "0.00";

    // Sum variable (non-fixed-bill) remaining envelopes for Safe Daily Spend
    if (!fixedEnvelopes.has(cat.toLowerCase()) && target > 0) {
      totalVarRemaining += Math.max(0, remaining);
    }

    const isOver = remaining < 0;
    const tone = ENVELOPE_TONES[toneIdx % ENVELOPE_TONES.length];
    toneIdx++;
    const cardCls = isOver ? "env-tone-rose" : tone.cls;
    const barColor = isOver ? "#c96f7b" : rawPct < 20 ? "#c9974c" : tone.bar;
    const pctLabel = isOver ? `${rawPct}%` : `${rawPct}% Left`;

    const div = document.createElement("div");
    div.className = `envelope-row ${cardCls}`;
    div.onclick = () => onOpenEnvelope(cat, target, spent, remaining);
    div.innerHTML = `
      <div class="env-meta">
        <span class="env-title">${escapeHtml(cat)}</span>
        <span class="env-numbers" style="color:${isOver ? "var(--negative)" : "var(--text-muted)"}">
          <strong style="color:var(--text);">${formatMoney(spent)}</strong> of ${formatMoney(target)} (${remaining < 0 ? "-" : ""}${formatMoney(remaining)} left)
        </span>
      </div>
      <div class="track"><div class="fill" style="width:${barPct}%; background:${barColor};"></div></div>
      <div class="env-sub-row">
        <span style="color:${isOver ? "var(--negative)" : "var(--text-muted)"}; font-weight:600;">${escapeHtml(pctLabel)}</span>
        <span style="color:${isOver ? "var(--negative)" : "var(--text-muted)"}; font-weight:500;">${remaining > 0 ? `$${dailyBurn}/day target` : isOver ? "Limit reached" : "Allocated"}</span>
      </div>
    `;
    container.appendChild(div);
  });

  document.getElementById("kpi-remaining").innerText = formatMoney(totalVarRemaining);
  document.getElementById("kpi-daily").innerHTML = `${formatMoney(totalVarRemaining / daysLeft)}<span style="font-size:0.72rem; font-weight:500; color:var(--text-muted);">/day</span>`;
}

export function renderAccounts(onFilterByAccount) {
  const container = document.getElementById("accounts-container");
  const bannerEl = document.getElementById("debt-payoff-banner");
  const debtPanel = document.getElementById("debt-waterfall-panel");
  const debtGrid = document.getElementById("debt-accounts-grid");
  if (!container) return;
  container.innerHTML = "";

  const ds = state.rawDebtSummary;
  if (bannerEl && ds && ds.totalDebt > 0) {
    bannerEl.style.display = "flex";
    const payoffClean = formatPayoffLabel(ds.targetPayoffLabel) || "—";
    const retireClean = formatPayoffLabel(ds.retirementLabel);
    bannerEl.innerHTML = `
      <div>
        <span style="color:var(--text-muted); font-size:0.68rem; text-transform:uppercase; font-weight:700; display:block;">Total Debt Balance</span>
        <strong style="font-size:1.0rem; color:var(--negative);">-${formatMoney(ds.totalDebt)}</strong>
      </div>
      <div style="text-align:center;">
        <span style="color:var(--text-muted); font-size:0.68rem; text-transform:uppercase; font-weight:700; display:block;">Debt-Free Target</span>
        <strong style="font-size:0.94rem; color:var(--accent);">${escapeHtml(payoffClean)}</strong>
      </div>
      ${retireClean ? `<div style="text-align:right;">
        <span style="color:var(--text-muted); font-size:0.68rem; text-transform:uppercase; font-weight:700; display:block;">Horizon</span>
        <strong style="font-size:0.94rem; color:var(--positive);">${escapeHtml(retireClean)}</strong>
      </div>` : ""}
    `;
  } else if (bannerEl) {
    bannerEl.style.display = "none";
  }

  if (state.rawAccounts.length === 0) {
    container.innerHTML = `<p class="empty-state">No accounts loaded. Tap Sync above to refresh.</p>`;
  } else {
    const pendingByAcct = {};
    state.rawTransactions.forEach((t) => {
      if (!t.pending) return;
      const key = (t.account || "").toLowerCase().trim();
      if (!key) return;
      pendingByAcct[key] = (pendingByAcct[key] || 0) + (parseFloat(t.amount) || 0);
    });

    state.rawAccounts.forEach((acct) => {
      const budgetBal = parseFloat(acct.balance) || 0;
      const isCreditOrLoan = isLiabilityAccount(acct);
      const isNeg = isCreditOrLoan || budgetBal < 0;
      const pendingSigned = pendingByAcct[(acct.name || "").toLowerCase().trim()] || 0;
      const hasPending = Math.abs(pendingSigned) >= 0.005;

      let clearedBal = budgetBal;
      if (hasPending) {
        clearedBal = isCreditOrLoan && budgetBal >= 0 ? budgetBal + pendingSigned : budgetBal - pendingSigned;
      }

      const subLineHtml = hasPending
        ? `<span class="acct-cleared-line">Bank Cleared: ${isNeg ? "-" : ""}${formatMoney(clearedBal)} • <span class="acct-pending-pill">${formatMoney(pendingSigned)} pending</span></span>`
        : `<span class="acct-cleared-line" style="color:var(--text-dim);">Bank Cleared: matches budget</span>`;

      const div = document.createElement("div");
      div.className = `acct-card ${isNeg ? "liability-card" : "asset-card"}`;
      div.onclick = () => onFilterByAccount(acct.name);
      div.innerHTML = `
        <div class="acct-meta">
          <span class="acct-title">${escapeHtml(acct.name)}</span>
          <span class="acct-type">${escapeHtml(acct.type || "Account")}</span>
        </div>
        <div class="acct-balances">
          <span class="acct-amt" style="color:${isNeg ? "var(--text)" : "var(--positive)"}">${isNeg ? "-" : ""}${formatMoney(budgetBal)}</span>
          ${subLineHtml}
        </div>
      `;
      container.appendChild(div);
    });
  }

  // Debt Payoff Waterfall panel
  if (debtPanel && debtGrid) {
    const hasDebtData = state.rawDebtAccounts.length > 0 || state.rawDebtTimeline.length > 0;
    debtPanel.style.display = hasDebtData ? "block" : "none";
    if (hasDebtData) {
      debtGrid.innerHTML = "";
      state.rawDebtAccounts.forEach((d) => {
        const card = document.createElement("div");
        card.className = "debt-card";
        card.innerHTML = `
          <div class="debt-card-top">
            <span class="debt-card-name">${escapeHtml(d.name)}</span>
            <span class="debt-card-apr">${(Number(d.apr || 0) * 100).toFixed(2)}% APR</span>
          </div>
          <div class="debt-card-bal">-${formatMoney(d.currentBalance)}</div>
          <div class="debt-card-meta">
            <span>Payoff: <strong>${escapeHtml(formatPayoffLabel(d.payoffLabel) || "—")}</strong></span>
            <span>Pmt: ${formatMoney(d.basePayment)}/mo</span>
          </div>
        `;
        debtGrid.appendChild(card);
      });
      drawDebtTimelineChart(state.rawDebtTimeline);
    }
  }
}

export function renderBillsChecklist(onPayManualBill) {
  const container = document.getElementById("bills-dynamic-container");
  if (!container) return;
  container.innerHTML = "";

  const now = new Date();
  const yr = now.getFullYear();
  const mo = now.getMonth();
  document.getElementById("bills-month-tag").innerText = `${MONTH_LONG[mo]} ${yr} Cycle`;

  const clearedKeys = {};
  state.rawTransactions.forEach((t) => {
    if (!t.date) return;
    const parts = t.date.split("-");
    if (parts.length === 3 && parseInt(parts[0], 10) === yr && parseInt(parts[1], 10) - 1 === mo) {
      const pKey = (t.payee || "").toLowerCase().trim();
      const aKey = (t.account || "").toLowerCase().trim();
      clearedKeys[`${pKey}|${aKey}`] = true;
      clearedKeys[pKey] = true;
    }
  });

  // Dynamically group by section preserving order of appearance
  const sections = [];
  const seenSec = new Set();
  state.rawBills.forEach((b) => {
    const sec = b.section || b.account || "Other Accounts";
    if (!seenSec.has(sec)) {
      seenSec.add(sec);
      sections.push(sec);
    }
  });

  let totalCommitted = 0, totalCleared = 0, totalPending = 0;

  sections.forEach((sec) => {
    const items = state.rawBills.filter((b) => (b.section || b.account || "Other Accounts") === sec);
    if (items.length === 0) return;

    const grpTotal = items.reduce((s, it) => s + (parseFloat(it.amount) || 0), 0);
    const groupDiv = document.createElement("div");
    groupDiv.className = "bill-group";
    groupDiv.innerHTML = `<div class="bill-group-header"><span>${escapeHtml(sec)}</span><span>${formatMoney(grpTotal)}/mo</span></div>`;

    items.forEach((item) => {
      const amt = parseFloat(item.amount) || 0;
      totalCommitted += amt;
      const cleanPayee = String(item.payee || "").replace(/\([^)]*\)/g, "").trim();
      const pLow = cleanPayee.toLowerCase();
      const aLow = (item.account || "").toLowerCase().trim();
      const isCleared = Boolean(item.paid) || clearedKeys[`${pLow}|${aLow}`] || clearedKeys[pLow];
      if (isCleared) totalCleared += amt;
      else totalPending += amt;

      const itemDiv = document.createElement("div");
      itemDiv.className = `bill-item ${isCleared ? "cleared" : ""}`;
      const left = document.createElement("div");
      left.innerHTML = `
        <strong>${escapeHtml(item.payee)}</strong>
        <div style="font-size:0.7rem;color:var(--text-muted);display:flex;align-items:center;gap:4px;margin-top:3px;">
          ${item.auto ? '<span class="tag-auto">AutoPay</span>' : '<span class="tag-manual">Manual Pay</span>'}
          ${isCleared ? '<span class="tag-status-cleared">✓ Cleared</span>' : `<span class="tag-status-pending">Due Day ${escapeHtml(item.day)}</span>`}
        </div>
      `;
      const right = document.createElement("div");
      right.className = "bill-right";
      if (!item.auto && !isCleared) {
        const payBtn = document.createElement("button");
        payBtn.type = "button";
        payBtn.className = "btn-manual-pay";
        payBtn.innerText = "Post to Sheet";
        payBtn.onclick = () => onPayManualBill(cleanPayee, item.envelope, item.account, amt);
        right.appendChild(payBtn);
      }
      const amtSpan = document.createElement("span");
      amtSpan.style.fontWeight = "700";
      amtSpan.style.fontVariantNumeric = "tabular-nums";
      amtSpan.innerText = formatMoney(amt);
      right.appendChild(amtSpan);

      itemDiv.appendChild(left);
      itemDiv.appendChild(right);
      groupDiv.appendChild(itemDiv);
    });
    container.appendChild(groupDiv);
  });

  if (state.rawAnnualSubs.length > 0) {
    const annTotal = state.rawAnnualSubs.reduce((s, a) => s + (parseFloat(a.cost) || 0), 0);
    const annDiv = document.createElement("div");
    annDiv.className = "bill-group";
    annDiv.innerHTML = `<div class="bill-group-header"><span>Annual Subscriptions</span><span>${formatMoney(annTotal)}/yr (~${formatMoney(annTotal / 12)}/mo)</span></div>`;
    state.rawAnnualSubs.forEach((ann) => {
      const mLabel = MONTH_LONG[(parseInt(ann.month, 10) || 1) - 1] || "";
      const itemDiv = document.createElement("div");
      itemDiv.className = "bill-item";
      itemDiv.innerHTML = `
        <div><strong>${escapeHtml(ann.payee)}</strong><div style="font-size:0.7rem;color:var(--text-muted);">${escapeHtml(mLabel)} ${escapeHtml(ann.day)}${ann.account ? ` • ${escapeHtml(ann.account)}` : ""}</div></div>
        <span style="font-weight:700; font-variant-numeric:tabular-nums;">${formatMoney(ann.cost)}</span>
      `;
      annDiv.appendChild(itemDiv);
    });
    container.appendChild(annDiv);
  } else if (sections.length === 0) {
    container.innerHTML = `<p class="empty-state">No recurring bills loaded yet.</p>`;
  }

  document.getElementById("bills-kpi-cleared").innerText = formatMoney(totalCleared);
  document.getElementById("bills-kpi-pending").innerText = formatMoney(totalPending);
  document.getElementById("bills-kpi-total").innerText = formatMoney(totalCommitted);
}

export function renderHistory({ onTogglePending, onEditTx, onDeleteTx, onDeleteFuture }) {
  const container = document.getElementById("master-tx-container");
  const summaryTag = document.getElementById("tx-summary-tag");
  const footerBox = document.getElementById("history-chunk-footer");
  if (!container) return;
  container.innerHTML = "";

  const envFilter = document.getElementById("filter-envelope").value || "ALL";
  const acctFilter = document.getElementById("filter-account").value || "ALL";
  const payeeSearch = document.getElementById("filter-payee").value.trim().toLowerCase();

  const runningBalByRow = {};
  let acctObj = null;
  let isCreditOrLoan = false;
  if (acctFilter !== "ALL") {
    acctObj = state.rawAccounts.find((a) => (a.name || "").toLowerCase() === acctFilter.toLowerCase());
    if (acctObj) {
      isCreditOrLoan = isLiabilityAccount(acctObj);
      let cursor = parseFloat(acctObj.balance) || 0;
      state.rawTransactions.forEach((t) => {
        if (!t.account || t.account.toLowerCase() !== acctFilter.toLowerCase()) return;
        runningBalByRow[t.rowNum] = cursor;
        const signed = parseFloat(t.amount) || 0;
        cursor = isCreditOrLoan && cursor >= 0 ? cursor + signed : cursor - signed;
      });
    }
  }

  let upcoming = state.pendingOnlyFilter ? [] : getNextRotationEvents().filter((ev) => {
    const okEnv = envFilter === "ALL" || (ev.envelope || "").toLowerCase() === envFilter.toLowerCase();
    const okAcct = acctFilter === "ALL" || (ev.account || "").toLowerCase() === acctFilter.toLowerCase();
    const okPayee = !payeeSearch || (ev.payee || "").toLowerCase().includes(payeeSearch);
    return okEnv && okAcct && okPayee;
  });

  if (acctFilter !== "ALL" && acctObj) {
    let proj = parseFloat(acctObj.balance) || 0;
    upcoming.forEach((ev) => {
      const signed = parseFloat(ev.amount) || 0;
      proj = isCreditOrLoan && proj >= 0 ? proj - signed : proj + signed;
      ev.projectedBalance = proj;
    });
  }
  upcoming = [...upcoming].reverse();

  if (upcoming.length > 0) {
    const upH = document.createElement("div");
    upH.className = "month-header";
    upH.innerHTML = `<span>Next Scheduled Rotation (${upcoming.length})</span>`;
    container.appendChild(upH);

    upcoming.forEach((ev) => {
      const amt = parseFloat(ev.amount) || 0;
      const isNeg = amt < 0;
      const div = document.createElement("div");
      div.className = "tx-item scheduled-tx";
      div.innerHTML = `
        <div class="tx-left">
          <span class="tx-payee">${escapeHtml(ev.payee)} <span class="tag-scheduled-pill">${escapeHtml(ev.countdown)}</span>${ev.isManualFuture ? '<span class="tag-staged-pill">Staged</span>' : ""}</span>
          <span class="tx-sub">${escapeHtml(ev.date)} • ${escapeHtml(ev.envelope)} • ${escapeHtml(ev.account)}</span>
        </div>
        <div class="tx-right">
          <div class="tx-amt-stack">
            <span class="tx-amt" style="color:${isNeg ? "var(--text)" : "var(--positive)"}">${isNeg ? "-" : "+"}${formatMoney(amt)}</span>
            ${acctFilter !== "ALL" && typeof ev.projectedBalance === "number" ? `<span class="tx-running-bal projected">Proj: ${formatSignedCurrency(ev.projectedBalance, isCreditOrLoan)}</span>` : ""}
          </div>
        </div>
      `;
      if (ev.isManualFuture && ev.futureRowNum) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn-tx-action del";
        btn.title = "Cancel Scheduled Entry";
        btn.innerText = "✕";
        btn.onclick = () => onDeleteFuture(ev.futureRowNum, ev.payee);
        div.querySelector(".tx-right").appendChild(btn);
      }
      container.appendChild(div);
    });
  }

  const filtered = state.rawTransactions.filter((t) => {
    if (state.pendingOnlyFilter && !t.pending) return false;
    const okEnv = envFilter === "ALL" || (t.envelope || "").toLowerCase() === envFilter.toLowerCase();
    const okAcct = acctFilter === "ALL" || (t.account || "").toLowerCase() === acctFilter.toLowerCase();
    const okPayee = !payeeSearch
      || (t.payee || "").toLowerCase().includes(payeeSearch)
      || (t.notes || "").toLowerCase().includes(payeeSearch);
    return okEnv && okAcct && okPayee;
  });

  const matchSum = filtered.reduce((s, t) => s + (parseFloat(t.amount) || 0), 0);
  if (summaryTag) {
    summaryTag.innerText = `(${filtered.length} items • ${matchSum < 0 ? "-" : ""}${formatMoney(matchSum)})`;
  }

  if (filtered.length === 0 && upcoming.length === 0) {
    container.innerHTML = `<p class="empty-state">No matching transactions in loaded months.</p>`;
  } else {
    const groups = {};
    filtered.forEach((item) => {
      const ym = item.date ? item.date.slice(0, 7) : "Other";
      if (!groups[ym]) groups[ym] = [];
      groups[ym].push(item);
    });

    Object.keys(groups).sort().reverse().forEach((ym) => {
      const list = groups[ym];
      const h = document.createElement("div");
      h.className = "month-header";
      h.innerText = `${ym} (${list.length} Items)`;
      container.appendChild(h);

      list.forEach((item) => {
        const isPending = Boolean(item.pending);
        const amt = parseFloat(item.amount) || 0;
        const isNeg = amt < 0;
        const runBal = runningBalByRow[item.rowNum];

        const div = document.createElement("div");
        div.className = `tx-item ${isPending ? "pending-tx" : "cleared-tx"}`;
        div.innerHTML = `
          <div class="tx-left">
            <span class="tx-payee">${escapeHtml(item.payee)}</span>
            <span class="tx-sub">${escapeHtml(item.date)} • ${escapeHtml(item.envelope || "Uncategorized")} • ${escapeHtml(item.account)}${item.notes ? " • " + escapeHtml(item.notes) : ""}</span>
          </div>
          <div class="tx-right">
            <div class="tx-amt-stack">
              <span class="tx-amt" style="color:${isNeg ? "var(--text)" : "var(--positive)"}">${isNeg ? "-" : "+"}${formatMoney(amt)}</span>
              ${acctFilter !== "ALL" && typeof runBal === "number" ? `<span class="tx-running-bal">Bal: ${formatSignedCurrency(runBal, isCreditOrLoan)}</span>` : ""}
            </div>
          </div>
        `;
        const right = div.querySelector(".tx-right");
        if (item.rowNum) {
          const lbl = document.createElement("label");
          lbl.className = "pending-check-wrap";
          lbl.title = isPending ? "Pending (tap to clear)" : "Cleared (tap to mark pending)";
          const cb = document.createElement("input");
          cb.type = "checkbox";
          cb.className = "pending-checkbox";
          cb.checked = isPending;
          cb.onchange = () => onTogglePending(item.rowNum, cb.checked);
          lbl.appendChild(cb);
          right.appendChild(lbl);

          const editBtn = document.createElement("button");
          editBtn.type = "button";
          editBtn.className = "btn-tx-action edit";
          editBtn.title = "Edit";
          editBtn.innerText = "✎";
          editBtn.onclick = () => onEditTx(item.rowNum);
          right.appendChild(editBtn);

          const delBtn = document.createElement("button");
          delBtn.type = "button";
          delBtn.className = "btn-tx-action del";
          delBtn.title = "Delete";
          delBtn.innerText = "✕";
          delBtn.onclick = () => onDeleteTx(item.rowNum);
          right.appendChild(delBtn);
        }
        container.appendChild(div);
      });
    });
  }

  if (footerBox) footerBox.style.display = state.hasMoreHistory ? "flex" : "none";
}

export function renderEnvelopeTransactions(catName) {
  const container = document.getElementById("detail-tx-container");
  if (!container) return;
  container.innerHTML = "";

  const upcomingMatches = getNextRotationEvents()
    .filter((ev) => (ev.envelope || "").toLowerCase() === catName.toLowerCase())
    .reverse();

  if (upcomingMatches.length > 0) {
    const upH = document.createElement("div");
    upH.className = "month-header";
    upH.innerText = `Next Scheduled Rotation (${upcomingMatches.length})`;
    container.appendChild(upH);

    upcomingMatches.forEach((ev) => {
      const amt = parseFloat(ev.amount) || 0;
      const isNeg = amt < 0;
      const div = document.createElement("div");
      div.className = "tx-item scheduled-tx";
      div.innerHTML = `
        <div class="tx-left">
          <span class="tx-payee">${escapeHtml(ev.payee)} <span class="tag-scheduled-pill">${escapeHtml(ev.countdown)}</span>${ev.isManualFuture ? '<span class="tag-staged-pill">Staged</span>' : ""}</span>
          <span class="tx-sub">${escapeHtml(ev.date)} • ${escapeHtml(ev.account)}</span>
        </div>
        <span class="tx-amt" style="color:${isNeg ? "var(--text)" : "var(--positive)"}">${isNeg ? "-" : "+"}${formatMoney(amt)}</span>
      `;
      container.appendChild(div);
    });
  }

  const matches = state.rawTransactions.filter((t) => (t.envelope || "").toLowerCase() === catName.toLowerCase());
  if (matches.length === 0 && upcomingMatches.length === 0) {
    container.innerHTML = `<p class="empty-state">No transactions recorded for ${escapeHtml(catName)} in the loaded months.</p>`;
    return;
  }

  const groups = {};
  matches.forEach((t) => {
    const ym = (t.date || "").slice(0, 7) || "Other";
    if (!groups[ym]) groups[ym] = [];
    groups[ym].push(t);
  });

  Object.keys(groups).sort().reverse().slice(0, 3).forEach((ym) => {
    const list = groups[ym];
    const h = document.createElement("div");
    h.className = "month-header";
    h.innerText = `${ym} (${list.length} Transactions)`;
    container.appendChild(h);
    list.forEach((item) => {
      const amt = parseFloat(item.amount) || 0;
      const isNeg = amt < 0;
      const div = document.createElement("div");
      div.className = `tx-item ${item.pending ? "pending-tx" : "cleared-tx"}`;
      div.innerHTML = `
        <div class="tx-left">
          <span class="tx-payee">${escapeHtml(item.payee)}</span>
          <span class="tx-sub">${escapeHtml(item.date)} • ${escapeHtml(item.account)}${item.notes ? " • " + escapeHtml(item.notes) : ""}</span>
        </div>
        <span class="tx-amt" style="color:${isNeg ? "var(--text)" : "var(--positive)"}">${isNeg ? "-" : "+"}${formatMoney(amt)}</span>
      `;
      container.appendChild(div);
    });
  });
}

export function renderDynamicChips(onSelectPayee) {
  const container = document.getElementById("dynamic-chips");
  if (!container) return;
  container.innerHTML = "";

  const fixedPayees = new Set(
    state.rawBills.map((b) => String(b.payee || "").replace(/\([^)]*\)/g, "").trim().toLowerCase())
  );
  const top = state.payeeDictionary
    .filter((p) => !fixedPayees.has(p.name.toLowerCase()) && p.envelope)
    .slice(0, 7);

  if (top.length === 0) {
    container.innerHTML = `<span style="font-size:0.74rem; color:var(--text-dim);">Frequent payees appear here automatically once synced.</span>`;
    return;
  }

  top.forEach((item) => {
    const chip = document.createElement("div");
    chip.className = "chip";
    chip.innerText = item.name;
    chip.onclick = () => onSelectPayee(item.name, item.envelope, item.account);
    container.appendChild(chip);
  });

  // Also refresh transfer quick presets dynamically from accounts
  const trChips = document.getElementById("transfer-chips");
  if (trChips) {
    trChips.innerHTML = "";
    const checking = state.rawAccounts.find((a) => (a.type || "").toLowerCase().includes("checking"));
    const others = state.rawAccounts.filter((a) => a !== checking).slice(0, 6);
    if (checking && others.length > 0) {
      others.forEach((dest) => {
        const chip = document.createElement("div");
        chip.className = "chip";
        chip.innerText = isLiabilityAccount(dest) ? `Pay ${dest.name}` : `To ${dest.name}`;
        chip.onclick = () => {
          document.getElementById("tr-from").value = checking.name;
          document.getElementById("tr-to").value = dest.name;
        };
        trChips.appendChild(chip);
      });
    }
  }
}

export function renderPayeeAutocomplete(text, onSelectPayee) {
  const listEl = document.getElementById("payee-autocomplete-list");
  if (!listEl) return;
  const query = (text || "").trim().toLowerCase();
  if (!query || state.payeeDictionary.length === 0) {
    listEl.classList.remove("open");
    listEl.innerHTML = "";
    return;
  }

  const prefix = [], contains = [];
  state.payeeDictionary.forEach((item) => {
    const low = item.name.toLowerCase();
    if (low === query) return;
    if (low.startsWith(query)) prefix.push(item);
    else if (low.includes(query)) contains.push(item);
  });
  const results = [...prefix, ...contains].slice(0, 6);
  if (results.length === 0) {
    listEl.classList.remove("open");
    listEl.innerHTML = "";
    return;
  }

  listEl.innerHTML = "";
  results.forEach((item) => {
    const idx = item.name.toLowerCase().indexOf(query);
    let highlighted = escapeHtml(item.name);
    if (idx !== -1) {
      highlighted = `${escapeHtml(item.name.slice(0, idx))}<mark>${escapeHtml(item.name.slice(idx, idx + query.length))}</mark>${escapeHtml(item.name.slice(idx + query.length))}`;
    }
    const metaText = [item.envelope, item.account].filter(Boolean).join(" • ");
    const row = document.createElement("div");
    row.className = "autocomplete-item";
    row.innerHTML = `<span class="ac-name">${highlighted}</span>${metaText ? `<span class="ac-meta">${escapeHtml(metaText)}</span>` : ""}`;
    row.onmousedown = (e) => {
      e.preventDefault();
      onSelectPayee(item.name, item.envelope, item.account);
      listEl.classList.remove("open");
    };
    listEl.appendChild(row);
  });
  listEl.classList.add("open");
}

export function renderOfflineBanner() {
  const banner = document.getElementById("global-status-banner");
  if (!banner) return;
  let qCount = 0;
  try {
    const q = JSON.parse(localStorage.getItem("aegis_offline_queue") || "[]");
    qCount = Array.isArray(q) ? q.length : 0;
  } catch {
    qCount = 0;
  }

  if (state.demoMode) {
    banner.style.display = "flex";
    banner.className = "status-banner info";
    banner.innerHTML = `<span>Viewing synthetic <strong>Demo Mode</strong> — no real data is loaded.</span><button type="button" class="status-banner-btn" id="banner-action-btn">Connect Sheet</button>`;
  } else if (qCount > 0) {
    banner.style.display = "flex";
    banner.className = "status-banner";
    banner.innerHTML = `<span>${qCount} offline write${qCount === 1 ? "" : "s"} queued to sync.</span><button type="button" class="status-banner-btn" id="banner-action-btn">Sync Now</button>`;
  } else {
    banner.style.display = "none";
  }
}

export function showDemoWriteToast() {
  showToast("Demo Mode — changes are local preview only");
}
