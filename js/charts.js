import { MONTH_SHORT } from "./utils.js";
import { state } from "./state.js";

let trendsChartInstance = null;
let debtChartInstance = null;

function getChartThemeColors() {
  const dark = document.documentElement.getAttribute("data-theme") === "dark";
  return {
    text: dark ? "#cbd5e1" : "#475569",
    tick: dark ? "#94a3b8" : "#64748b",
    grid: dark ? "rgba(148,163,184,0.14)" : "rgba(100,116,139,0.11)",
    tooltipBg: dark ? "#171e29" : "#ffffff",
    tooltipTitle: dark ? "#f1f5f9" : "#1e293b",
    tooltipBody: dark ? "#cbd5e1" : "#334155",
    tooltipBorder: dark ? "#3b5673" : "#9db9d4"
  };
}

export function drawTrendsChart(series, useWeekly, focus) {
  const canvas = document.getElementById("trends-canvas");
  if (!canvas || typeof Chart === "undefined") return;

  function formatBucketLabel(key) {
    const parts = String(key || "").split("-");
    if (parts.length < 2) return key;
    const m = MONTH_SHORT[(parseInt(parts[1], 10) || 1) - 1] || parts[1];
    if (!useWeekly) return `${m} '${parts[0].slice(2)}`;
    return `${m} ${parseInt(parts[2] || "1", 10)}`;
  }

  const labels = series.map((s) => formatBucketLabel(s.key));
  const spendSeries = series.map((s) => s.spend || 0);
  const incomeSeries = series.map((s) => s.income || 0);
  const countBuckets = Math.max(1, series.length);

  const setKpi = (idx, label, value, color) => {
    const l = document.getElementById(`trend-kpi-${idx}-label`);
    const v = document.getElementById(`trend-kpi-${idx}-val`);
    if (l) l.innerText = label;
    if (v) {
      v.innerText = value;
      v.style.color = color;
    }
  };
  const fmt = (n) => `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  if (focus === "OVERALL") {
    const totalIn = incomeSeries.reduce((a, b) => a + b, 0);
    const totalOut = spendSeries.reduce((a, b) => a + b, 0);
    const net = totalIn - totalOut;
    setKpi(1, "Total Money Out", fmt(totalOut), "var(--accent)");
    setKpi(2, "Total Money In", fmt(totalIn), "var(--positive)");
    setKpi(3, "Leftover Cash", `${net < 0 ? "-" : "+"}${fmt(Math.abs(net))}`, net >= 0 ? "var(--positive)" : "var(--negative)");
  } else if (focus === "INCOME_ONLY") {
    const totalIn = incomeSeries.reduce((a, b) => a + b, 0);
    const peakIn = incomeSeries.length ? Math.max(...incomeSeries) : 0;
    setKpi(1, "Total Money In", fmt(totalIn), "var(--positive)");
    setKpi(2, useWeekly ? "Weekly Avg" : "Monthly Avg", fmt(totalIn / countBuckets), "var(--text)");
    setKpi(3, "Peak Period", fmt(peakIn), "var(--positive)");
  } else {
    const totalOut = spendSeries.reduce((a, b) => a + b, 0);
    const peakOut = spendSeries.length ? Math.max(...spendSeries) : 0;
    setKpi(1, focus === "SPEND_ONLY" ? "Total Money Out" : `${focus} Total`, fmt(totalOut), "var(--accent)");
    setKpi(2, useWeekly ? "Weekly Avg" : "Monthly Avg", fmt(totalOut / countBuckets), "var(--text)");
    setKpi(3, "Peak Period", fmt(peakOut), "var(--warning)");
  }

  const datasets = [];
  if (focus === "OVERALL") {
    datasets.push({
      label: "Money In",
      data: incomeSeries,
      backgroundColor: "rgba(107, 158, 120, 0.85)",
      borderColor: "#6b9e78",
      borderWidth: 1,
      borderRadius: 6
    });
    datasets.push({
      label: "Money Out",
      data: spendSeries,
      backgroundColor: "rgba(91, 130, 168, 0.85)",
      borderColor: "#5b82a8",
      borderWidth: 1,
      borderRadius: 6
    });
  } else if (focus === "INCOME_ONLY") {
    datasets.push({
      label: "Money In",
      data: incomeSeries,
      backgroundColor: "rgba(107, 158, 120, 0.85)",
      borderColor: "#6b9e78",
      borderWidth: 1,
      borderRadius: 6
    });
  } else {
    datasets.push({
      label: focus === "SPEND_ONLY" ? "Money Out" : focus,
      data: spendSeries,
      backgroundColor: "rgba(91, 130, 168, 0.85)",
      borderColor: "#5b82a8",
      borderWidth: 1,
      borderRadius: 6
    });

    if (focus !== "SPEND_ONLY" && !useWeekly) {
      const envObj = state.rawEnvelopes.find((e) => (e.category || "").toLowerCase() === focus.toLowerCase());
      const targetAmt = envObj ? parseFloat(envObj.target) || 0 : 0;
      if (targetAmt > 0) {
        datasets.push({
          type: "line",
          label: `Monthly Target ($${targetAmt.toFixed(0)})`,
          data: series.map(() => targetAmt),
          borderColor: "#c9974c",
          borderWidth: 2,
          borderDash: [5, 5],
          pointRadius: 0,
          fill: false
        });
      }
    }
  }

  const tc = getChartThemeColors();
  if (trendsChartInstance) trendsChartInstance.destroy();
  trendsChartInstance = new Chart(canvas.getContext("2d"), {
    type: "bar",
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { labels: { color: tc.text, font: { size: 11 } } },
        tooltip: {
          backgroundColor: tc.tooltipBg,
          titleColor: tc.tooltipTitle,
          bodyColor: tc.tooltipBody,
          borderColor: tc.tooltipBorder,
          borderWidth: 1.5,
          callbacks: {
            label: (ctx) => `${ctx.dataset.label}: $${(ctx.parsed.y || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
          }
        }
      },
      scales: {
        x: { ticks: { color: tc.tick, font: { size: 10 }, maxRotation: 45 }, grid: { color: tc.grid } },
        y: { beginAtZero: true, ticks: { color: tc.tick, font: { size: 10 }, callback: (v) => "$" + v.toLocaleString() }, grid: { color: tc.grid } }
      }
    }
  });
}

export function drawDebtTimelineChart(timeline) {
  const canvas = document.getElementById("debt-canvas");
  if (!canvas || typeof Chart === "undefined" || !timeline || timeline.length === 0) return;

  const labels = timeline.map((pt) => {
    const parts = String(pt.month || "").split("-");
    if (parts.length !== 2) return pt.month;
    return `${MONTH_SHORT[(parseInt(parts[1], 10) || 1) - 1]} '${parts[0].slice(2)}`;
  });

  const tc = getChartThemeColors();
  if (debtChartInstance) debtChartInstance.destroy();
  debtChartInstance = new Chart(canvas.getContext("2d"), {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          label: "Total Debt",
          data: timeline.map((p) => p.totalDebt || 0),
          borderColor: "#c96f7b",
          backgroundColor: "rgba(201, 111, 123, 0.14)",
          borderWidth: 2.5,
          fill: true,
          tension: 0.28,
          pointRadius: 0
        },
        {
          label: "Credit Cards",
          data: timeline.map((p) => p.totalCc || 0),
          borderColor: "#d99172",
          borderWidth: 1.8,
          borderDash: [4, 4],
          fill: false,
          tension: 0.28,
          pointRadius: 0
        },
        {
          label: "Projected Savings",
          data: timeline.map((p) => p.savings || 0),
          borderColor: "#6b9e78",
          backgroundColor: "rgba(107, 158, 120, 0.10)",
          borderWidth: 2.2,
          fill: true,
          tension: 0.28,
          pointRadius: 0
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { labels: { color: tc.text, font: { size: 11 } } },
        tooltip: {
          backgroundColor: tc.tooltipBg,
          titleColor: tc.tooltipTitle,
          bodyColor: tc.tooltipBody,
          borderColor: tc.tooltipBorder,
          borderWidth: 1.5,
          callbacks: {
            label: (ctx) => `${ctx.dataset.label}: $${(ctx.parsed.y || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`
          }
        }
      },
      scales: {
        x: { ticks: { color: tc.tick, font: { size: 10 }, maxTicksLimit: 8 }, grid: { color: tc.grid } },
        y: { beginAtZero: true, ticks: { color: tc.tick, font: { size: 10 }, callback: (v) => "$" + v.toLocaleString() }, grid: { color: tc.grid } }
      }
    }
  });
}

export function computeLocalTrendsSeries(startStr, endStr, focus) {
  const startDate = new Date(`${startStr}T00:00:00`);
  const endDate = new Date(`${endStr}T23:59:59`);
  const diffDays = Math.max(1, Math.round((endDate - startDate) / (1000 * 60 * 60 * 24)));
  const useWeekly = diffDays <= 105;
  const focusLow = String(focus || "OVERALL").toLowerCase();
  const isOverall = ["overall", "spend_only", "income_only"].includes(focusLow);

  const buckets = {};
  state.rawTransactions.forEach((t) => {
    if (!t.date || t.date < startStr || t.date > endStr) return;
    const envLow = (t.envelope || "").toLowerCase();
    if (envLow === "transfer") return;
    if (!isOverall && envLow !== focusLow) return;

    let key = t.date.slice(0, 7);
    if (useWeekly) {
      const d = new Date(`${t.date}T12:00:00`);
      d.setDate(d.getDate() - d.getDay());
      key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    }
    if (!buckets[key]) buckets[key] = { key, spend: 0, income: 0 };
    const amt = parseFloat(t.amount) || 0;
    if (amt < 0) buckets[key].spend += Math.abs(amt);
    else if (amt > 0) buckets[key].income += amt;
  });

  const series = Object.keys(buckets).sort().map((k) => ({
    key: k,
    spend: Math.round(buckets[k].spend * 100) / 100,
    income: Math.round(buckets[k].income * 100) / 100
  }));
  return { useWeekly, series };
}
