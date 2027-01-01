const CONFIG_KEY = "aegis_connection_v1";
const CACHE_KEY = "aegis_snapshot_v5";
const QUEUE_KEY = "aegis_offline_queue";
const THEME_KEY = "aegis_theme";

export function getConnectionConfig() {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return { scriptUrl: "", token: "" };
    const cfg = JSON.parse(raw);
    return {
      scriptUrl: String(cfg.scriptUrl || "").trim(),
      token: String(cfg.token || "").trim()
    };
  } catch {
    return { scriptUrl: "", token: "" };
  }
}

export function saveConnectionConfig({ scriptUrl, token }) {
  localStorage.setItem(CONFIG_KEY, JSON.stringify({
    scriptUrl: String(scriptUrl || "").trim(),
    token: String(token || "").trim()
  }));
}

export function clearConnectionConfig() {
  localStorage.removeItem(CONFIG_KEY);
  localStorage.removeItem(CACHE_KEY);
}

export function hasConnectionConfig() {
  const { scriptUrl } = getConnectionConfig();
  return Boolean(scriptUrl && scriptUrl.startsWith("https://"));
}

export function buildSetupLink() {
  const cfg = getConnectionConfig();
  if (!cfg.scriptUrl) return "";
  const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(cfg))))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return `${window.location.origin}${window.location.pathname}#setup=${encoded}`;
}

export function consumeSetupHash() {
  const hash = window.location.hash || "";
  if (!hash.startsWith("#setup=")) return false;
  try {
    let b64 = hash.slice("#setup=".length).replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    const decoded = JSON.parse(decodeURIComponent(escape(atob(b64))));
    if (decoded && decoded.scriptUrl && String(decoded.scriptUrl).startsWith("https://")) {
      saveConnectionConfig({ scriptUrl: decoded.scriptUrl, token: decoded.token || "" });
      window.history.replaceState({}, document.title, window.location.pathname + window.location.search);
      return true;
    }
  } catch {
    // Ignore malformed hash
  }
  return false;
}

export function saveLocalSnapshot(snapshot) {
  try {
    const trimmed = {
      ...snapshot,
      transactions: (snapshot.transactions || []).slice(0, 350),
      savedAt: Date.now()
    };
    localStorage.setItem(CACHE_KEY, JSON.stringify(trimmed));
  } catch {
    // Storage quota exceeded — ignore gracefully
  }
}

export function loadLocalSnapshot() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const snap = JSON.parse(raw);
    return snap && Array.isArray(snap.envelopes) ? snap : null;
  } catch {
    return null;
  }
}

export function getOfflineQueue() {
  try {
    const raw = JSON.parse(localStorage.getItem(QUEUE_KEY) || "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function saveOfflineQueue(queue) {
  localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
}

export function enqueueOfflineItem(payload) {
  const q = getOfflineQueue();
  // Never store auth token in the offline queue; attach live token when flushing
  const { token, ...clean } = payload;
  q.push({ ...clean, queuedAt: Date.now() });
  saveOfflineQueue(q);
  return q.length;
}

export function getSavedTheme() {
  return localStorage.getItem(THEME_KEY) || "light";
}

export function applyTheme(theme) {
  const next = theme === "dark" ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", next);
  localStorage.setItem(THEME_KEY, next);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", next === "dark" ? "#0f141c" : "#f4f6f9");
  return next;
}

const SPLIT_PRESETS_KEY = "aegis_split_presets_v1";

export function getSplitPresets() {
  try {
    const raw = JSON.parse(localStorage.getItem(SPLIT_PRESETS_KEY) || "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function saveSplitPreset(preset) {
  const list = getSplitPresets().filter((p) => p.name.toLowerCase() !== preset.name.toLowerCase());
  list.unshift(preset);
  localStorage.setItem(SPLIT_PRESETS_KEY, JSON.stringify(list.slice(0, 8)));
  return list;
}

export function deleteSplitPreset(name) {
  const list = getSplitPresets().filter((p) => p.name.toLowerCase() !== String(name || "").toLowerCase());
  localStorage.setItem(SPLIT_PRESETS_KEY, JSON.stringify(list));
  return list;
}

const SAVINGS_GOAL_KEY = "aegis_savings_goal_v1";

export function getSavingsGoal() {
  try {
    const raw = JSON.parse(localStorage.getItem(SAVINGS_GOAL_KEY) || "null");
    if (raw && raw.target > 0) return { label: String(raw.label || "Emergency Fund"), target: parseFloat(raw.target) };
  } catch {}
  return { label: "Emergency Fund", target: 10000 };
}

export function saveSavingsGoal({ label, target }) {
  const clean = { label: String(label || "Emergency Fund").trim() || "Emergency Fund", target: Math.max(1, parseFloat(target) || 10000) };
  localStorage.setItem(SAVINGS_GOAL_KEY, JSON.stringify(clean));
  return clean;
}
