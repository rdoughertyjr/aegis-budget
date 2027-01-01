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
import { getSplitPresets, deleteSplitPreset, getSavingsGoal, saveSavingsGoal } from "./storage.js";
import { state, ENVELOPE_TONES } from "./state.js";
import {
  drawDebtTimelineChart,
  simulateDebtPayoff,
  drawCheckingForecastChart,
  drawNetWorthChart
} from "./charts.js";

function populateSelectOptions(selectEl, values, { includeAll = false, allLabel = "All", preserve = true, extras = [] } = {}) {
  if (!selectEl) return;
  const prev = selectEl.value;
  selectEl.innerHTML = "";
  if (includeAll) {
    const opt = document.createElement("option");
    opt.value = "ALL"; opt.text = allLabel;
    selectEl.add(opt);
  }
  const seen = new Set();
  [...values, ...extras].forEach((v) => {
    const clean = String(v || "").trim();
    if (!clean || seen.has(clean.toLowerCase())) return;
    seen.add(clean.toLowerCase());
    const opt = document.createElement("option");
    opt.value = clean; opt.text = clean;
    selectEl.add(opt);
  });
  if (preserve && prev && [...selectEl.options].some((o) => o.value === prev)) selectEl.value = prev;
}

export function syncDynamicDropdowns() {
  const envNames = state.rawEnvelopes.map((e) => e.category).filter(Boolean);
  const acctNames = state.rawAccounts.map((a) => a.name).filter(Boolean);
  const txEnvs = state.rawTransactions.map((t) => t.envelope).filter((e) => e && e !== "Income" && e !== "Transfer");
  const allEnvs = [...envNames, ...txEnvs];

  populateSelectOptions(document.getElementById("filter-envelope"), allEnvs, { includeAll: true, allLabel: "All Envelopes", extras: ["Income", "Transfer"] });
  populateSelectOptions(document.getElementById("filter-account"), acctNames, { includeAll: true, allLabel: "All Accounts" });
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
        opt.value = clean; opt.text = clean;
        envGroup.appendChild(opt);
      });
    }
    if ([...trendsFocus.options].some((o) => o.value === prev)) trendsFocus.value = prev;
  }
}

export function getNextRotationEvents() {
  const now = new Date();
  const todayZero = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const nextMonthMaxDay = new Date(now.getFullYear(), now.getMonth() + 2, 0).getDate();
  const horizonDate = new Date(now.getFullYear(), now.getMonth() + 1, Math.min(now.getDate(), nextMonthMaxDay));
  const currentYear = now.getFullYear(), currentMonth = now.getMonth();

  const postedThisMonth = {};
  state.rawTransactions.forEach((t) => {
    if (!t.date) return;
    const parts = t.date.split("-");
    if (parts.length === 3 && parseInt(parts[0], 10) === currentYear && parseInt(parts[1], 10) - 1 === currentMonth) {
      postedThisMonth[(t.payee || "").toLowerCase().trim()] = true;
    }
  });

  const combinedEvents = state.rawPaychecks.map((p) => ({
    day: p.day, payee: p.payee, envelope: p.envelope || "Income", account: p.account,
    amount: Math.abs(parseFloat(p.amount) || 0), isIncome: true, paidThisMonth: false
  }));
  state.rawBills.forEach((b) => {
    const cleanPayee = String(b.payee || "").replace(/\([^)]*\)/g, "").trim();
    combinedEvents.push({
      day: b.day, payee: cleanPayee, envelope: b.envelope || "Utilities", account: b.account,
      amount: -Math.abs(parseFloat(b.amount) || 0), isIncome: false, paidThisMonth: Boolean(b.paid)
    });
  });

  const candidates = [];
  const seenKeys = {};
  for (let mOffset = 0; mOffset <= 1; mOffset++) {
    const target = new Date(currentYear, currentMonth + mOffset, 1);
    const yr = target.getFullYear(), mo = target.getMonth();
    const maxDay = new Date(yr, mo + 1, 0).getDate();
    combinedEvents.forEach((ev) => {
      const clampedDay = Math.min(ev.day || 1, maxDay);
      const evDate = new Date(yr, mo, clampedDay);
      if (evDate < todayZero || evDate > horizonDate) return;
      if (mOffset === 0 && clampedDay <= now.getDate()) {
        if (ev.paidThisMonth || postedThisMonth[(ev.payee || "").toLowerCase()]) return;
      }
      const key = `${(ev.payee || "").toLowerCase()}|${(ev.account || "").toLowerCase()}|${ev.day}`;
      if (seenKeys[key]) return;
      seenKeys[key] = true;
      const diffDays = Math.round((evDate - todayZero) / 86400000);
      candidates.push({
        dateObj: evDate, date: toIsoDate(evDate), dateLabel: `${MONTH_SHORT[mo]} ${clampedDay}`,
        countdown: diffDays === 0 ? "Today" : diffDays === 1 ? "Tomorrow" : `In ${diffDays}d`,
        payee: ev.payee, envelope: ev.envelope, account: ev.account, amount: ev.amount,
        isIncome: ev.isIncome, isManualFuture: false
      });
    });
  }

  state.rawFutureTransactions.forEach((ft) => {
    if (!ft.date) return;
    const parts = ft.date.split("-");
    if (parts.length !== 3) return;
    const fDate = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
    if (isNaN(fDate.getTime())) return;
    const diffDays = Math.round((fDate - todayZero) / 86400000);
    const amt = parseFloat(ft.amount) || 0;
    candidates.push({
      futureRowNum: ft.futureRowNum, dateObj: fDate, date: ft.date,
      dateLabel: `${MONTH_SHORT[fDate.getMonth()]} ${fDate.getDate()}`,
      countdown: diffDays <= 0 ? "Today" : diffDays === 1 ? "Tomorrow" : `In ${diffDays}d`,
      payee: ft.payee, envelope: ft.envelope, account: ft.account, amount: amt,
      isIncome: amt > 0, isManualFuture: true
    });
    if (ft.transferTo) {
      candidates.push({
        futureRowNum: ft.futureRowNum, dateObj: fDate, date: ft.date,
        dateLabel: `${MONTH_SHORT[fDate.getMonth()]} ${fDate.getDate()}`,
        countdown: diffDays <= 0 ? "Today" : diffDays === 1 ? "Tomorrow" : `In ${diffDays}d`,
        payee: `Transfer from ${ft.account}`, envelope: "Transfer", account: ft.transferTo,
        amount: Math.abs(amt), isIncome: true, isManualFuture: true
      });
    }
  });

  candidates.sort((a, b) => (a.dateObj - b.dateObj) || ((b.isIncome ? 1 : 0) - (a.isIncome ? 1 : 0)));
  return candidates;
}

export function renderUpcomingTiles() {
  const container = document.getElementById("upcoming-tiles-container");
  if (!container) return;
  const nextFour = getNextRotationEvents().slice(0, 4);
  container.innerHTML = "";
  if (nextFour.length === 0) {
    container.innerHTML = `<div class="upcoming-tile" style="grid-column:1/-1;"><span class="upcoming-date">No scheduled items loaded yet.</span></div>`;
    return;
  }
  nextFour.forEach((item) => {
    const tile = document.createElement("div");
    tile.className = `upcoming-tile ${item.isIncome ? "income-tile" : ""}`;
    tile.innerHTML = `
      <div class="upcoming-date"><span>${escapeHtml(item.dateLabel)}</span><span style="color:${item.isIncome ? "var(--positive)" : "var(--accent)"};">${escapeHtml(item.countdown)}</span></div>
      <div class="upcoming-payee" title="${escapeHtml(item.payee)}">${escapeHtml(item.payee)}</div>
      <div class="upcoming-footer"><span class="upcoming-acct">${escapeHtml(item.account)}</span><span class="upcoming-amt" style="color:${item.isIncome ? "var(--positive)" : "var(--text)"};">${item.isIncome ? "+" : "-"}${formatMoney(item.amount)}</span></div>
    `;
    container.appendChild(tile);
  });
}

export function renderDashboard(onOpenEnvelope, onMoveMoney) {
  const container = document.getElementById("envelopes-container");
  const fixedContainer = document.getElementById("fixed-envelopes-container");
  const fixedDetails = document.getElementById("fixed-envelopes-details");
  const fixedSummary = document.getElementById("fixed-envelopes-summary");
  const statusLine = document.getElementById("calm-status-line");
  if (!container) return;
  container.innerHTML = "";
  if (fixedContainer) fixedContainer.innerHTML = "";

  const now = new Date();
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const daysLeft = Math.max(1, daysInMonth - now.getDate());
  const monthElapsedPct = Math.round((now.getDate() / daysInMonth) * 100);
  document.getElementById("kpi-days").innerText = `${daysLeft} days left`;

  const fixedEnvelopes = new Set(state.rawBills.map((b) => String(b.envelope || "").toLowerCase().trim()).filter(Boolean));
  const fixedExtraNames = new Set(["rent", "insurance", "phones", "utilities", "streaming/subscriptions", "usaa debt loan", "interest charge", "housing", "streaming"]);
  let totalVarRemaining = 0;
  let overCount = 0;
  let fastCount = 0;
  let firstOverName = "";
  let firstFastName = "";
  let fixedCount = 0;
  let toneIdx = 0;

  if (state.rawEnvelopes.length === 0) {
    container.innerHTML = `<p class="empty-state">No categories loaded yet. Connect your Google Sheet or try Demo Mode from Settings.</p>`;
    if (fixedDetails) fixedDetails.style.display = "none";
    if (statusLine) {
      statusLine.className = "calm-status-line";
      statusLine.innerText = "Connect your Google Sheet (or try Demo Mode) to see how your month is going.";
    }
    return;
  }

  function buildCard(env, isFixed) {
    const cat = String(env.category || "").trim();
    const spent = Math.abs(parseFloat(env.spent) || 0);
    const target = parseFloat(env.target) || 0;
    const remaining = target - spent;
    const spentPct = target > 0 ? Math.round((spent / target) * 100) : 0;
    const rawPctLeft = target > 0 ? Math.round((remaining / target) * 100) : 0;
    const barPct = Math.max(0, Math.min(100, rawPctLeft));
    const dailyBurn = remaining > 0 ? (remaining / daysLeft).toFixed(2) : "0.00";
    const isOver = remaining < 0;

    if (!isFixed && target > 0) {
      totalVarRemaining += Math.max(0, remaining);
      if (isOver) { overCount++; if (!firstOverName) firstOverName = cat; }
      else if (spentPct > monthElapsedPct + 12) { fastCount++; if (!firstFastName) firstFastName = cat; }
    }

    const tone = ENVELOPE_TONES[toneIdx % ENVELOPE_TONES.length];
    toneIdx++;
    const barColor = isOver ? "#c96f7b" : rawPctLeft < 20 ? "#c9974c" : tone.bar;
    const paceLeftPct = Math.max(2, Math.min(98, 100 - monthElapsedPct));
    const paceNote = isOver ? "Over budget" : (spentPct > monthElapsedPct + 12 ? "Spending a bit fast" : `$${dailyBurn}/day left`);

    const div = document.createElement("div");
    div.className = `envelope-row ${isOver ? "env-tone-rose" : tone.cls}`;
    div.onclick = () => onOpenEnvelope(cat, target, spent, remaining);
    div.innerHTML = `
      <div class="env-meta">
        <span class="env-title">${escapeHtml(cat)}</span>
        <span class="env-numbers" style="color:${isOver ? "var(--negative)" : "var(--text-muted)"}">
          <strong style="color:var(--text);">${formatMoney(spent)}</strong> of ${formatMoney(target)} (${remaining < 0 ? "-" : ""}${formatMoney(remaining)} left)
        </span>
      </div>
      <div class="track" title="Line shows ${100 - monthElapsedPct}% typical left on day ${now.getDate()}">
        <div class="fill" style="width:${barPct}%; background:${barColor};"></div>
        <div class="pace-marker" style="left:${paceLeftPct}%;"></div>
      </div>
      <div class="env-card-footer">
        <span style="font-size:0.72rem; color:${isOver ? "var(--negative)" : "var(--text-muted)"}; font-weight:600;">${isOver ? `${rawPctLeft}%` : `${rawPctLeft}% left`} • <span style="font-weight:500;">${escapeHtml(paceNote)}</span></span>
      </div>
    `;
    if (isOver || (remaining > 0 && target > 0)) {
      const mvBtn = document.createElement("button");
      mvBtn.type = "button";
      mvBtn.className = "btn-move-inline";
      mvBtn.innerText = isOver ? "Cover" : "Move";
      mvBtn.onclick = (ev) => { ev.stopPropagation(); onMoveMoney(cat); };
      div.querySelector(".env-card-footer").appendChild(mvBtn);
    }
    return div;
  }

  state.rawEnvelopes.forEach((env) => {
    const cat = String(env.category || "").trim();
    if (!cat) return;
    const low = cat.toLowerCase();
    const isFixed = fixedEnvelopes.has(low) || fixedExtraNames.has(low);
    const card = buildCard(env, isFixed);
    if (isFixed && fixedContainer) {
      fixedContainer.appendChild(card);
      fixedCount++;
    } else {
      container.appendChild(card);
    }
  });

  if (fixedDetails && fixedSummary) {
    fixedDetails.style.display = fixedCount > 0 ? "block" : "none";
    fixedSummary.innerText = `${fixedCount} ${fixedCount === 1 ? "category" : "categories"} — tap to view`;
  }

  const dailySafe = totalVarRemaining / daysLeft;
  document.getElementById("kpi-remaining").innerText = formatMoney(totalVarRemaining);
  document.getElementById("kpi-daily").innerHTML = `${formatMoney(dailySafe)}<span style="font-size:0.72rem; font-weight:500; color:var(--text-muted);">/day</span>`;

  if (statusLine) {
    if (overCount > 0) {
      statusLine.className = "calm-status-line alert";
      statusLine.innerText = `${overCount === 1 ? `${firstOverName} is` : `${overCount} categories are`} over budget — tap Cover to balance it with money from another category.`;
    } else if (fastCount > 0) {
      statusLine.className = "calm-status-line caution";
      statusLine.innerText = `Mostly on track — ${firstFastName} is spending a bit fast. You still have ${formatMoney(dailySafe)}/day for everyday spending.`;
    } else {
      statusLine.className = "calm-status-line";
      statusLine.innerText = `You're on track — ${formatMoney(dailySafe)}/day left across your everyday categories.`;
    }
  }
}

export function renderAccounts(onFilterByAccount) {
  const container = document.getElementById("accounts-container");
  const bannerEl = document.getElementById("debt-payoff-banner");
  const debtPanel = document.getElementById("debt-waterfall-panel");
  const debtGrid = document.getElementById("debt-accounts-grid");
  const cfPanel = document.getElementById("checking-forecast-panel");
  const troughEl = document.getElementById("checking-trough-pill");
  if (!container) return;
  container.innerHTML = "";

  const ds = state.rawDebtSummary;
  if (bannerEl && ds && ds.totalDebt > 0) {
    bannerEl.style.display = "flex";
    const payoffClean = formatPayoffLabel(ds.targetPayoffLabel) || "—";
    const retireClean = formatPayoffLabel(ds.retirementLabel);
    bannerEl.innerHTML = `
      <div><span style="color:var(--text-muted); font-size:0.66rem; text-transform:uppercase; font-weight:700; display:block;">Total Debt</span><strong style="font-size:1rem; color:var(--negative);">-${formatMoney(ds.totalDebt)}</strong></div>
      <div><span style="color:var(--text-muted); font-size:0.66rem; text-transform:uppercase; font-weight:700; display:block;">Debt-Free Target</span><strong style="font-size:0.94rem; color:var(--accent);">${escapeHtml(payoffClean)}</strong></div>
      ${ds.adbInterestThisCycle > 0 ? `<div><span style="color:var(--text-muted); font-size:0.66rem; text-transform:uppercase; font-weight:700; display:block;">Est. Interest</span><strong style="font-size:0.94rem; color:var(--warning);">${formatMoney(ds.adbInterestThisCycle)}</strong></div>` : ""}
      ${retireClean ? `<div><span style="color:var(--text-muted); font-size:0.66rem; text-transform:uppercase; font-weight:700; display:block;">Horizon</span><strong style="font-size:0.94rem; color:var(--positive);">${escapeHtml(retireClean)}</strong></div>` : ""}
    `;
  } else if (bannerEl) {
    bannerEl.style.display = "none";
  }

  let totalCcBal = 0, totalCcLimit = 0;

  if (state.rawAccounts.length === 0) {
    container.innerHTML = `<p class="empty-state">No accounts loaded. Tap Sync above to refresh.</p>`;
  } else {
    const pendingByAcct = {};
    state.rawTransactions.forEach((t) => {
      if (!t.pending) return;
      const key = (t.account || "").toLowerCase().trim();
      if (key) pendingByAcct[key] = (pendingByAcct[key] || 0) + (parseFloat(t.amount) || 0);
    });

    state.rawAccounts.forEach((acct) => {
      const budgetBal = parseFloat(acct.balance) || 0;
      const isLiab = isLiabilityAccount(acct);
      const isNeg = isLiab || budgetBal < 0;
      const pendingSigned = pendingByAcct[(acct.name || "").toLowerCase().trim()] || 0;
      const hasPending = Math.abs(pendingSigned) >= 0.005;
      const clearedBal = hasPending ? (isLiab && budgetBal >= 0 ? budgetBal + pendingSigned : budgetBal - pendingSigned) : budgetBal;

      let utilHtml = "";
      if (isLiab && acct.limit > 0) {
        totalCcBal += Math.max(0, budgetBal);
        totalCcLimit += acct.limit;
        const pct = Math.min(100, Math.round((Math.max(0, budgetBal) / acct.limit) * 100));
        const uColor = pct >= 30 ? "#c96f7b" : pct >= 10 ? "#c9974c" : "#6b9e78";
        utilHtml = `
          <div class="util-wrap">
            <div class="util-meta"><span>Card Space Used: <strong>${pct}%</strong></span><span>Limit: ${formatMoney(acct.limit)}</span></div>
            <div class="util-track"><div class="util-fill" style="width:${pct}%; background:${uColor};"></div></div>
          </div>`;
      }

      const div = document.createElement("div");
      div.className = `acct-card ${isNeg ? "liability-card" : "asset-card"}`;
      div.style.flexDirection = "column";
      div.style.alignItems = "stretch";
      div.onclick = () => onFilterByAccount(acct.name);
      div.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; width:100%;">
          <div class="acct-meta">
            <span class="acct-title">${escapeHtml(acct.name)}</span>
            <span class="acct-type">${escapeHtml(acct.type || "Account")}</span>
          </div>
          <div class="acct-balances">
            <span class="acct-amt" style="color:${isNeg ? "var(--text)" : "var(--positive)"}">${isNeg ? "-" : ""}${formatMoney(budgetBal)}</span>
            ${hasPending
              ? `<span class="acct-cleared-line">Posted at Bank: ${isNeg ? "-" : ""}${formatMoney(clearedBal)} • <span class="acct-pending-pill">${formatMoney(pendingSigned)} pending</span></span>`
              : `<span class="acct-cleared-line" style="color:var(--text-dim);">Posted at bank: matches</span>`}
          </div>
        </div>
        ${utilHtml}
      `;
      container.appendChild(div);
    });

    if (totalCcLimit > 0) {
      const totPct = Math.round((totalCcBal / totalCcLimit) * 100);
      const uBar = document.createElement("div");
      uBar.className = "util-wrap";
      uBar.style.marginTop = "4px";
      uBar.innerHTML = `
        <div class="util-meta"><span><strong>Credit Card Space Used:</strong> ${totPct}%</span><span>${formatMoney(totalCcBal)} / ${formatMoney(totalCcLimit)}</span></div>
        <div class="util-track"><div class="util-fill" style="width:${Math.min(100, totPct)}%; background:${totPct >= 30 ? "#c96f7b" : totPct >= 10 ? "#c9974c" : "#6b9e78"};"></div></div>
      `;
      container.appendChild(uBar);
    }
  }

  // Personal Savings Goal mini-bar
  const goalBox = document.getElementById("savings-goal-container");
  if (goalBox) {
    const savAcct = state.rawAccounts.find((a) => (a.type || "").toLowerCase().includes("saving") || (a.name || "").toLowerCase().includes("saving"));
    if (savAcct) {
      const goal = getSavingsGoal();
      const bal = Math.max(0, parseFloat(savAcct.balance) || 0);
      const pct = Math.min(100, Math.round((bal / goal.target) * 100));
      goalBox.innerHTML = `
        <div class="goal-card" id="btn-edit-savings-goal" title="Tap to edit savings goal">
          <div class="goal-top"><strong>${escapeHtml(goal.label)}</strong><span style="color:var(--positive); font-weight:700;">${pct}% there</span></div>
          <div class="track"><div class="fill" style="width:${pct}%; background:#6b9e78;"></div></div>
          <div class="goal-sub"><span>${formatMoney(bal)} saved</span><span>Goal: ${formatMoney(goal.target)} (tap to edit)</span></div>
        </div>
      `;
      goalBox.querySelector("#btn-edit-savings-goal")?.addEventListener("click", () => {
        const nextLabel = window.prompt("Savings goal name:", goal.label);
        if (nextLabel === null) return;
        const nextTarget = parseFloat(window.prompt("Goal target amount ($):", String(goal.target)));
        if (isNaN(nextTarget) || nextTarget <= 0) return;
        saveSavingsGoal({ label: nextLabel, target: nextTarget });
        renderAccounts(onFilterByAccount);
      });
    } else {
      goalBox.innerHTML = "";
    }
  }

  // Next 30 Days Checking Balance (collapsible)
  const checkingAcct = state.rawAccounts.find((a) => (a.type || "").toLowerCase().includes("checking"));
  if (cfPanel && checkingAcct) {
    cfPanel.style.display = "block";
    const startBal = parseFloat(checkingAcct.balance) || 0;
    const events = getNextRotationEvents().filter((ev) => (ev.account || "").toLowerCase() === checkingAcct.name.toLowerCase());
    const now = new Date();
    const todayZero = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    let bal = startBal;
    let minBal = startBal, minLabel = "Today";
    const points = [{ label: "Today", balance: Math.round(bal * 100) / 100 }];

    for (let d = 1; d <= 30; d++) {
      const dayDate = new Date(todayZero.getFullYear(), todayZero.getMonth(), todayZero.getDate() + d);
      const iso = toIsoDate(dayDate);
      events.forEach((ev) => { if (ev.date === iso) bal += parseFloat(ev.amount) || 0; });
      const lbl = `${MONTH_SHORT[dayDate.getMonth()]} ${dayDate.getDate()}`;
      points.push({ label: lbl, balance: Math.round(bal * 100) / 100 });
      if (bal < minBal) { minBal = bal; minLabel = lbl; }
    }
    if (troughEl) {
      troughEl.className = minBal < 250 ? "trough-pill warn" : "trough-pill";
      troughEl.innerText = `Lowest: ${formatMoney(minBal)} on ${minLabel}`;
    }
    state._lastCheckingPoints = points;
    if (cfPanel.open) drawCheckingForecastChart(points);
  } else if (cfPanel) {
    cfPanel.style.display = "none";
  }

  // Debt Payoff Calculator (collapsible)
  if (debtPanel && debtGrid) {
    const hasDebtData = state.rawDebtAccounts.length > 0 || state.rawDebtTimeline.length > 0;
    debtPanel.style.display = hasDebtData ? "block" : "none";
    const sumEl = document.getElementById("debt-panel-summary");
    if (sumEl && ds) {
      sumEl.innerText = `${formatPayoffLabel(ds.targetPayoffLabel) || "Debt plan"} — tap to test extra payments`;
    }
    if (hasDebtData) {
      refreshDebtSimulatorUI();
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
    }
  }
}

export function refreshDebtSimulatorUI() {
  const simResult = state.rawDebtAccounts.length > 0
    ? simulateDebtPayoff(state.rawDebtAccounts, state.debtSimExtra, state.debtSimStrategy)
    : null;
  const extraLbl = document.getElementById("sim-extra-label");
  if (extraLbl) extraLbl.innerText = `+$${state.debtSimExtra}/mo`;
  const mEl = document.getElementById("sim-months-saved");
  const iEl = document.getElementById("sim-interest-saved");
  const tEl = document.getElementById("sim-payoff-months");
  if (simResult) {
    if (mEl) mEl.innerText = `${simResult.monthsSaved} mo`;
    if (iEl) iEl.innerText = formatMoney(simResult.interestSaved);
    if (tEl) tEl.innerText = `${simResult.sim.months} mo`;
  }
  drawDebtTimelineChart(state.rawDebtTimeline, simResult ? simResult.sim : null);
}

export function renderBillsChecklist(onPayManualBill) {
  const container = document.getElementById("bills-dynamic-container");
  const alertBox = document.getElementById("bill-alerts-banner");
  if (!container) return;
  container.innerHTML = "";

  if (alertBox) {
    if (state.rawBillAlerts.length > 0) {
      alertBox.style.display = "block";
      const first = state.rawBillAlerts[0];
      alertBox.innerHTML = `<strong>Price Change Alert:</strong> ${escapeHtml(first.payee)} increased ${formatMoney(first.oldAmt)} → ${formatMoney(first.newAmt)} (+${first.pct}%)${state.rawBillAlerts.length > 1 ? ` • +${state.rawBillAlerts.length - 1} more in Bill History` : ""}`;
    } else {
      alertBox.style.display = "none";
    }
  }

  const now = new Date();
  document.getElementById("bills-month-tag").innerText = `${MONTH_LONG[now.getMonth()]} ${now.getFullYear()} Cycle`;
  const clearedKeys = {};
  state.rawTransactions.forEach((t) => {
    if (!t.date) return;
    const p = t.date.split("-");
    if (p.length === 3 && parseInt(p[0], 10) === now.getFullYear() && parseInt(p[1], 10) - 1 === now.getMonth()) {
      const pk = (t.payee || "").toLowerCase().trim();
      clearedKeys[`${pk}|${(t.account || "").toLowerCase().trim()}`] = true;
      clearedKeys[pk] = true;
    }
  });

  const sections = [];
  const seen = new Set();
  state.rawBills.forEach((b) => {
    const s = b.section || b.account || "Other Accounts";
    if (!seen.has(s)) { seen.add(s); sections.push(s); }
  });

  let totalCommitted = 0, totalCleared = 0, totalPending = 0;
  sections.forEach((sec) => {
    const items = state.rawBills.filter((b) => (b.section || b.account || "Other Accounts") === sec);
    if (!items.length) return;
    const grpTotal = items.reduce((s, it) => s + (parseFloat(it.amount) || 0), 0);
    const groupDiv = document.createElement("div");
    groupDiv.className = "bill-group";
    groupDiv.innerHTML = `<div class="bill-group-header"><span>${escapeHtml(sec)}</span><span>${formatMoney(grpTotal)}/mo</span></div>`;
    items.forEach((item) => {
      const amt = parseFloat(item.amount) || 0;
      totalCommitted += amt;
      const cleanPayee = String(item.payee || "").replace(/\([^)]*\)/g, "").trim();
      const pLow = cleanPayee.toLowerCase();
      const isCleared = Boolean(item.paid) || clearedKeys[`${pLow}|${(item.account || "").toLowerCase().trim()}`] || clearedKeys[pLow];
      if (isCleared) totalCleared += amt; else totalPending += amt;

      const itemDiv = document.createElement("div");
      itemDiv.className = `bill-item ${isCleared ? "cleared" : ""}`;
      const left = document.createElement("div");
      left.innerHTML = `<strong>${escapeHtml(item.payee)}</strong><div style="font-size:0.7rem;color:var(--text-muted);display:flex;align-items:center;gap:4px;margin-top:3px;">${item.auto ? '<span class="tag-auto">AutoPay</span>' : '<span class="tag-manual">Manual Pay</span>'}${isCleared ? '<span class="tag-status-cleared">✓ Cleared</span>' : `<span class="tag-status-pending">Due Day ${escapeHtml(item.day)}</span>`}</div>`;
      const right = document.createElement("div");
      right.className = "bill-right";
      if (!item.auto && !isCleared) {
        const payBtn = document.createElement("button");
        payBtn.type = "button"; payBtn.className = "btn-manual-pay"; payBtn.innerText = "Post to Sheet";
        payBtn.onclick = () => onPayManualBill(cleanPayee, item.envelope, item.account, amt);
        right.appendChild(payBtn);
      }
      const amtSpan = document.createElement("span");
      amtSpan.style.fontWeight = "700"; amtSpan.style.fontVariantNumeric = "tabular-nums";
      amtSpan.innerText = formatMoney(amt);
      right.appendChild(amtSpan);
      itemDiv.appendChild(left); itemDiv.appendChild(right);
      groupDiv.appendChild(itemDiv);
    });
    container.appendChild(groupDiv);
  });

  let monthlySinking = 0;
  if (state.rawAnnualSubs.length > 0) {
    const annTotal = state.rawAnnualSubs.reduce((s, a) => s + (parseFloat(a.cost) || 0), 0);
    monthlySinking = annTotal / 12;
    const totalFunded = state.rawAnnualSubs.reduce((s, a) => s + (parseFloat(a.fundedSoFar) || 0), 0);
    const annDiv = document.createElement("div");
    annDiv.className = "bill-group";
    annDiv.innerHTML = `<div class="bill-group-header"><span>Yearly Bills Set-Aside</span><span>${formatMoney(annTotal)}/yr (~${formatMoney(monthlySinking)}/mo)</span></div>`;
    state.rawAnnualSubs.forEach((ann) => {
      const mLabel = MONTH_LONG[(parseInt(ann.month, 10) || 1) - 1] || "";
      const funded = parseFloat(ann.fundedSoFar) || 0;
      const pct = ann.cost > 0 ? Math.min(100, Math.round((funded / ann.cost) * 100)) : 0;
      const soonBadge = (typeof ann.daysUntilRenewal === "number" && ann.daysUntilRenewal <= 60)
        ? `<span class="sub-due-badge">Due in ${ann.daysUntilRenewal}d</span>` : "";
      const itemDiv = document.createElement("div");
      itemDiv.className = "bill-item";
      itemDiv.style.flexDirection = "column";
      itemDiv.style.alignItems = "stretch";
      itemDiv.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <div><strong>${escapeHtml(ann.payee)}</strong>${soonBadge}<div style="font-size:0.7rem;color:var(--text-muted);">${escapeHtml(mLabel)} ${escapeHtml(ann.day)}${ann.account ? ` • ${escapeHtml(ann.account)}` : ""}</div></div>
          <span style="font-weight:700; font-variant-numeric:tabular-nums;">${formatMoney(ann.cost)}</span>
        </div>
        ${funded > 0 ? `<div class="util-wrap"><div class="util-meta"><span>Set aside so far: ${formatMoney(funded)}</span><span>${pct}% saved</span></div><div class="util-track"><div class="util-fill" style="width:${pct}%; background:#579692;"></div></div></div>` : ""}
      `;
      annDiv.appendChild(itemDiv);
    });
    if (totalFunded > 0) {
      const sumDiv = document.createElement("div");
      sumDiv.className = "bill-item";
      sumDiv.style.background = "var(--teal-soft)";
      sumDiv.innerHTML = `<span><strong>Total Set Aside for Yearly Bills</strong></span><strong>${formatMoney(totalFunded)}</strong>`;
      annDiv.appendChild(sumDiv);
    }
    container.appendChild(annDiv);
  } else if (sections.length === 0) {
    container.innerHTML = `<p class="empty-state">No recurring bills loaded yet.</p>`;
  }

  document.getElementById("bills-kpi-cleared").innerText = formatMoney(totalCleared);
  document.getElementById("bills-kpi-pending").innerText = formatMoney(totalPending);
  document.getElementById("bills-kpi-total").innerText = formatMoney(totalCommitted + monthlySinking);
}

export function renderNetWorthSection() {
  const panel = document.getElementById("networth-panel");
  if (!panel) return;
  if (state.rawNetWorthHistory.length > 0) {
    panel.style.display = "block";
    const latest = state.rawNetWorthHistory[state.rawNetWorthHistory.length - 1];
    const tag = document.getElementById("networth-runway-tag");
    if (tag && latest.runwayMonths > 0) tag.innerText = `Liquid Runway: ${latest.runwayMonths} mo`;
    drawNetWorthChart(state.rawNetWorthHistory);
  } else {
    panel.style.display = "none";
  }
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
  let acctObj = null, isCreditOrLoan = false;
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

  const qf = state.historyQuickFilter || "NONE";
  const weekAgo = toIsoDate(new Date(Date.now() - 7 * 86400000));

  let upcoming = (state.pendingOnlyFilter || qf !== "NONE") ? [] : getNextRotationEvents().filter((ev) => {
    const okEnv = envFilter === "ALL" || (ev.envelope || "").toLowerCase() === envFilter.toLowerCase();
    const okAcct = acctFilter === "ALL" || (ev.account || "").toLowerCase() === acctFilter.toLowerCase();
    const okPayee = !payeeSearch || (ev.payee || "").toLowerCase().includes(payeeSearch);
    return okEnv && okAcct && okPayee;
  });
  if (acctFilter !== "ALL" && acctObj) {
    let proj = parseFloat(acctObj.balance) || 0;
    upcoming.forEach((ev) => {
      proj = isCreditOrLoan && proj >= 0 ? proj - (parseFloat(ev.amount) || 0) : proj + (parseFloat(ev.amount) || 0);
      ev.projectedBalance = proj;
    });
  }
  upcoming = [...upcoming].reverse();

  if (upcoming.length > 0) {
    const upH = document.createElement("div");
    upH.className = "month-header";
    upH.innerHTML = `<span>Coming Up Next (${upcoming.length})</span>`;
    container.appendChild(upH);
    upcoming.forEach((ev) => {
      const amt = parseFloat(ev.amount) || 0;
      const div = document.createElement("div");
      div.className = "tx-item scheduled-tx";
      div.innerHTML = `
        <div class="tx-left"><span class="tx-payee">${escapeHtml(ev.payee)} <span class="tag-scheduled-pill">${escapeHtml(ev.countdown)}</span>${ev.isManualFuture ? '<span class="tag-staged-pill">Staged</span>' : ""}</span><span class="tx-sub">${escapeHtml(ev.date)} • ${escapeHtml(ev.envelope)} • ${escapeHtml(ev.account)}</span></div>
        <div class="tx-right"><div class="tx-amt-stack"><span class="tx-amt" style="color:${amt < 0 ? "var(--text)" : "var(--positive)"}">${amt < 0 ? "-" : "+"}${formatMoney(amt)}</span>${acctFilter !== "ALL" && typeof ev.projectedBalance === "number" ? `<span class="tx-running-bal projected">Proj: ${formatSignedCurrency(ev.projectedBalance, isCreditOrLoan)}</span>` : ""}</div></div>
      `;
      if (ev.isManualFuture && ev.futureRowNum) {
        const btn = document.createElement("button");
        btn.type = "button"; btn.className = "btn-tx-action del"; btn.innerText = "✕";
        btn.onclick = () => onDeleteFuture(ev.futureRowNum, ev.payee);
        div.querySelector(".tx-right").appendChild(btn);
      }
      container.appendChild(div);
    });
  }

  const filtered = state.rawTransactions.filter((t) => {
    if ((state.pendingOnlyFilter || qf === "PENDING") && !t.pending) return false;
    if (qf === "WEEK" && (!t.date || t.date < weekAgo)) return false;
    const amt = parseFloat(t.amount) || 0;
    if (qf === "BIG" && Math.abs(amt) < 100) return false;
    if (qf === "INCOME" && amt <= 0) return false;
    const okEnv = envFilter === "ALL" || (t.envelope || "").toLowerCase() === envFilter.toLowerCase();
    const okAcct = acctFilter === "ALL" || (t.account || "").toLowerCase() === acctFilter.toLowerCase();
    const okPayee = !payeeSearch || (t.payee || "").toLowerCase().includes(payeeSearch) || (t.notes || "").toLowerCase().includes(payeeSearch);
    return okEnv && okAcct && okPayee;
  });

  const matchSum = filtered.reduce((s, t) => s + (parseFloat(t.amount) || 0), 0);
  if (summaryTag) summaryTag.innerText = `(${filtered.length} items • ${matchSum < 0 ? "-" : ""}${formatMoney(matchSum)})`;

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
      h.className = "month-header"; h.innerText = `${ym} (${list.length} Items)`;
      container.appendChild(h);
      list.forEach((item) => {
        const isPending = Boolean(item.pending), amt = parseFloat(item.amount) || 0;
        const runBal = runningBalByRow[item.rowNum];
        const div = document.createElement("div");
        div.className = `tx-item ${isPending ? "pending-tx" : "cleared-tx"}`;
        div.innerHTML = `
          <div class="tx-left"><span class="tx-payee">${escapeHtml(item.payee)}</span><span class="tx-sub">${escapeHtml(item.date)} • ${escapeHtml(item.envelope || "Uncategorized")} • ${escapeHtml(item.account)}${item.notes ? " • " + escapeHtml(item.notes) : ""}</span></div>
          <div class="tx-right"><div class="tx-amt-stack"><span class="tx-amt" style="color:${amt < 0 ? "var(--text)" : "var(--positive)"}">${amt < 0 ? "-" : "+"}${formatMoney(amt)}</span>${acctFilter !== "ALL" && typeof runBal === "number" ? `<span class="tx-running-bal">Bal: ${formatSignedCurrency(runBal, isCreditOrLoan)}</span>` : ""}</div></div>
        `;
        const right = div.querySelector(".tx-right");
        if (item.rowNum) {
          const lbl = document.createElement("label");
          lbl.className = "pending-check-wrap";
          const cb = document.createElement("input");
          cb.type = "checkbox"; cb.className = "pending-checkbox"; cb.checked = isPending;
          cb.onchange = () => onTogglePending(item.rowNum, cb.checked);
          lbl.appendChild(cb); right.appendChild(lbl);

          const editBtn = document.createElement("button");
          editBtn.type = "button"; editBtn.className = "btn-tx-action edit"; editBtn.innerText = "✎";
          editBtn.onclick = () => onEditTx(item.rowNum);
          right.appendChild(editBtn);

          const delBtn = document.createElement("button");
          delBtn.type = "button"; delBtn.className = "btn-tx-action del"; delBtn.innerText = "✕";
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
  const upcomingMatches = getNextRotationEvents().filter((ev) => (ev.envelope || "").toLowerCase() === catName.toLowerCase()).reverse();
  if (upcomingMatches.length > 0) {
    const upH = document.createElement("div");
    upH.className = "month-header"; upH.innerText = `Next Scheduled Rotation (${upcomingMatches.length})`;
    container.appendChild(upH);
    upcomingMatches.forEach((ev) => {
      const amt = parseFloat(ev.amount) || 0;
      const div = document.createElement("div");
      div.className = "tx-item scheduled-tx";
      div.innerHTML = `<div class="tx-left"><span class="tx-payee">${escapeHtml(ev.payee)} <span class="tag-scheduled-pill">${escapeHtml(ev.countdown)}</span></span><span class="tx-sub">${escapeHtml(ev.date)} • ${escapeHtml(ev.account)}</span></div><span class="tx-amt" style="color:${amt < 0 ? "var(--text)" : "var(--positive)"}">${amt < 0 ? "-" : "+"}${formatMoney(amt)}</span>`;
      container.appendChild(div);
    });
  }
  const matches = state.rawTransactions.filter((t) => (t.envelope || "").toLowerCase() === catName.toLowerCase());
  if (!matches.length && !upcomingMatches.length) {
    container.innerHTML = `<p class="empty-state">No transactions recorded for ${escapeHtml(catName)} in the loaded months.</p>`;
    return;
  }
  const groups = {};
  matches.forEach((t) => { const ym = (t.date || "").slice(0, 7) || "Other"; (groups[ym] ||= []).push(t); });
  Object.keys(groups).sort().reverse().slice(0, 3).forEach((ym) => {
    const h = document.createElement("div");
    h.className = "month-header"; h.innerText = `${ym} (${groups[ym].length} Transactions)`;
    container.appendChild(h);
    groups[ym].forEach((item) => {
      const amt = parseFloat(item.amount) || 0;
      const div = document.createElement("div");
      div.className = `tx-item ${item.pending ? "pending-tx" : "cleared-tx"}`;
      div.innerHTML = `<div class="tx-left"><span class="tx-payee">${escapeHtml(item.payee)}</span><span class="tx-sub">${escapeHtml(item.date)} • ${escapeHtml(item.account)}${item.notes ? " • " + escapeHtml(item.notes) : ""}</span></div><span class="tx-amt" style="color:${amt < 0 ? "var(--text)" : "var(--positive)"}">${amt < 0 ? "-" : "+"}${formatMoney(amt)}</span>`;
      container.appendChild(div);
    });
  });
}

export function renderDynamicChips(onSelectPayee, onLoadSplitPreset) {
  const container = document.getElementById("dynamic-chips");
  if (container) {
    container.innerHTML = "";
    const fixedPayees = new Set(state.rawBills.map((b) => String(b.payee || "").replace(/\([^)]*\)/g, "").trim().toLowerCase()));
    const top = state.payeeDictionary.filter((p) => !fixedPayees.has(p.name.toLowerCase()) && p.envelope).slice(0, 7);
    if (!top.length) {
      container.innerHTML = `<span style="font-size:0.74rem; color:var(--text-dim);">Frequent payees appear automatically once synced.</span>`;
    } else {
      top.forEach((item) => {
        const chip = document.createElement("div");
        chip.className = "chip"; chip.innerText = item.name;
        chip.onclick = () => onSelectPayee(item.name, item.envelope, item.account);
        container.appendChild(chip);
      });
    }
  }

  const splitBox = document.getElementById("split-presets-row");
  if (splitBox) {
    const presets = getSplitPresets();
    splitBox.innerHTML = "";
    presets.forEach((p) => {
      const chip = document.createElement("div");
      chip.className = "chip";
      chip.style.fontSize = "0.68rem";
      chip.innerText = `${p.name} (${p.env1}/${p.env2})`;
      chip.onclick = () => onLoadSplitPreset(p);
      chip.title = "Double-click to remove";
      chip.ondblclick = () => { deleteSplitPreset(p.name); renderDynamicChips(onSelectPayee, onLoadSplitPreset); };
      splitBox.appendChild(chip);
    });
  }

  const trChips = document.getElementById("transfer-chips");
  if (trChips) {
    trChips.innerHTML = "";
    const checking = state.rawAccounts.find((a) => (a.type || "").toLowerCase().includes("checking"));
    const others = state.rawAccounts.filter((a) => a !== checking).slice(0, 6);
    if (checking && others.length) {
      others.forEach((dest) => {
        const chip = document.createElement("div");
        chip.className = "chip";
        chip.innerText = isLiabilityAccount(dest) ? `Pay ${dest.name}` : `To ${dest.name}`;
        chip.onclick = () => { document.getElementById("tr-from").value = checking.name; document.getElementById("tr-to").value = dest.name; };
        trChips.appendChild(chip);
      });
    }
  }
}

export function renderMerchantInsight(text) {
  const pill = document.getElementById("merchant-insight-pill");
  if (!pill) return;
  const q = String(text || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!q) { pill.style.display = "none"; return; }
  const match = state.payeeDictionary.find((p) => p.name.toLowerCase().replace(/[^a-z0-9]/g, "") === q);
  if (!match || match.avgVisit <= 0) { pill.style.display = "none"; return; }
  pill.style.display = "inline-block";
  pill.innerText = `Avg visit: ${formatMoney(match.avgVisit)} • ${match.monthVisits}x this month • ${match.count} total`;
}

export function renderPayeeAutocomplete(text, onSelectPayee) {
  renderMerchantInsight(text);
  const listEl = document.getElementById("payee-autocomplete-list");
  if (!listEl) return;
  const query = (text || "").trim().toLowerCase();
  if (!query || !state.payeeDictionary.length) { listEl.classList.remove("open"); listEl.innerHTML = ""; return; }
  const prefix = [], contains = [];
  state.payeeDictionary.forEach((item) => {
    const low = item.name.toLowerCase();
    if (low === query) return;
    if (low.startsWith(query)) prefix.push(item); else if (low.includes(query)) contains.push(item);
  });
  const results = [...prefix, ...contains].slice(0, 6);
  if (!results.length) { listEl.classList.remove("open"); listEl.innerHTML = ""; return; }
  listEl.innerHTML = "";
  results.forEach((item) => {
    const idx = item.name.toLowerCase().indexOf(query);
    const highlighted = idx !== -1
      ? `${escapeHtml(item.name.slice(0, idx))}<mark>${escapeHtml(item.name.slice(idx, idx + query.length))}</mark>${escapeHtml(item.name.slice(idx + query.length))}`
      : escapeHtml(item.name);
    const metaText = [item.envelope, item.account].filter(Boolean).join(" • ");
    const row = document.createElement("div");
    row.className = "autocomplete-item";
    row.innerHTML = `<span class="ac-name">${highlighted}</span>${metaText ? `<span class="ac-meta">${escapeHtml(metaText)}</span>` : ""}`;
    row.onmousedown = (e) => { e.preventDefault(); onSelectPayee(item.name, item.envelope, item.account); listEl.classList.remove("open"); };
    listEl.appendChild(row);
  });
  listEl.classList.add("open");
}

export function renderOfflineBanner() {
  const banner = document.getElementById("global-status-banner");
  if (!banner) return;
  let qCount = 0;
  try { qCount = (JSON.parse(localStorage.getItem("aegis_offline_queue") || "[]") || []).length; } catch { qCount = 0; }
  if (state.demoMode) {
    banner.style.display = "flex"; banner.className = "status-banner info";
    banner.innerHTML = `<span>Viewing synthetic <strong>Demo Mode</strong> — no real data is loaded.</span><button type="button" class="status-banner-btn" id="banner-action-btn">Connect Sheet</button>`;
  } else if (qCount > 0) {
    banner.style.display = "flex"; banner.className = "status-banner";
    banner.innerHTML = `<span>${qCount} offline write${qCount === 1 ? "" : "s"} queued to sync.</span><button type="button" class="status-banner-btn" id="banner-action-btn">Sync Now</button>`;
  } else {
    banner.style.display = "none";
  }
}

export function showDemoWriteToast() {
  showToast("Demo Mode — preview change applied locally");
}
