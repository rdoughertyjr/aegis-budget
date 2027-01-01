import {
  getConnectionConfig,
  getOfflineQueue,
  saveOfflineQueue,
  enqueueOfflineItem
} from "./storage.js";
import { showToast } from "./utils.js";

function withTokenUrl(baseUrl, params = {}) {
  const cfg = getConnectionConfig();
  const u = new URL(baseUrl);
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== "") {
      u.searchParams.set(k, String(v));
    }
  });
  if (cfg.token) u.searchParams.set("token", cfg.token);
  return u.toString();
}

export async function apiGet(params = {}) {
  const cfg = getConnectionConfig();
  if (!cfg.scriptUrl) throw new Error("Not connected to a Google Sheet yet.");
  const res = await fetch(withTokenUrl(cfg.scriptUrl, params), { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (data && data.ok === false) {
    throw new Error(data.error || "Apps Script returned an error.");
  }
  return data;
}

/**
 * Sends a CORS "simple request" (text/plain) so Google Apps Script can respond
 * with readable JSON (no preflight OPTIONS request, no blind no-cors writes).
 */
export async function apiPost(payload, { allowQueue = true } = {}) {
  const cfg = getConnectionConfig();
  if (!cfg.scriptUrl) throw new Error("Not connected to a Google Sheet yet.");

  if (!navigator.onLine) {
    if (!allowQueue) throw new Error("Offline — cannot reach Google Sheet.");
    const count = enqueueOfflineItem(payload);
    showToast(`Saved offline (${count} queued)`);
    return { ok: true, queued: true };
  }

  try {
    const res = await fetch(cfg.scriptUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ ...payload, token: cfg.token })
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const text = await res.text();
    let data = { ok: true };
    if (text && text.trim().startsWith("{")) {
      data = JSON.parse(text);
    }
    if (data && data.ok === false) {
      throw new Error(data.error || "Write rejected by Apps Script.");
    }
    return data;
  } catch (err) {
    // Only queue on network failures, never silently swallow auth/validation errors
    const msg = String(err && err.message ? err.message : err);
    const isAppError = /unauthorized|invalid|shifted|missing|busy|not set/i.test(msg);
    if (!isAppError && allowQueue) {
      const count = enqueueOfflineItem(payload);
      showToast(`Network issue — saved offline (${count} queued)`, true);
      return { ok: true, queued: true };
    }
    throw err;
  }
}

export async function flushOfflineQueue() {
  const q = getOfflineQueue();
  const cfg = getConnectionConfig();
  if (q.length === 0 || !navigator.onLine || !cfg.scriptUrl) {
    return { flushed: 0, remaining: q.length };
  }

  let flushed = 0;
  const remaining = [];
  for (let i = 0; i < q.length; i++) {
    const item = q[i];
    try {
      await apiPost(item, { allowQueue: false });
      flushed++;
    } catch {
      remaining.push(...q.slice(i));
      break;
    }
  }
  saveOfflineQueue(remaining);
  if (flushed > 0) {
    showToast(`Synced ${flushed} queued entr${flushed === 1 ? "y" : "ies"}`);
  }
  return { flushed, remaining: remaining.length };
}

export async function testConnection({ scriptUrl, token }) {
  const u = new URL(scriptUrl.trim());
  u.searchParams.set("mode", "ping");
  if (token) u.searchParams.set("token", token.trim());
  const res = await fetch(u.toString(), { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (data && data.ok === false) {
    throw new Error(data.error || "Connection rejected.");
  }
  return data;
}
