// Small request helper for the Robux via Plus / In-Game Gifting screens.
// Unlike api() in core.js it keeps the Worker's full JSON answer on the error (e.status, e.data), because the service endpoints
// answer with a machine-readable `code` (for example "manual_required", "TOTAL_CHANGED") that the screens act on.
export async function request(path, { method = "GET", body } = {}) {
  const opts = { method, credentials: "same-origin", headers: {} };
  if (body !== undefined) { opts.body = JSON.stringify(body); opts.headers["content-type"] = "application/json"; }
  let res;
  try { res = await fetch(path, opts); } catch { const e = new Error("Network problem. Check your connection and try again."); e.status = 0; e.data = {}; throw e; }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || "Something went wrong."); e.status = res.status; e.data = data; throw e; }
  return data;
}

/** Checkout / idempotency key in the shape the Worker accepts: 8-80 letters, digits, "_" or "-". */
export const newKey = () => "s" + crypto.randomUUID().replaceAll("-", "").slice(0, 24);

export const rbx = n => Number(n).toLocaleString("en-PH");

const CONTROL = /[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
/** Same cleaning the Worker applies to text fields (NFC, control and invisible characters removed, trimmed). */
export const clean = v => String(v ?? "").normalize("NFC").replace(CONTROL, "").trim();
