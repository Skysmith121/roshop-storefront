// Global announcement banner. Polls a tiny public endpoint; the Worker decides what is still live.
// The text is only ever inserted with textContent, so it can never run as HTML or script.
import { h } from "./core.js";

const POLL_MS = 5000;
let banner = null, timer = null, current = null, skew = 0, hideTimer = null, started = false;

function ensure() {
  if (banner) return banner;
  banner = h("div", { class: "announce", role: "status", "aria-live": "polite", hidden: true }, h("span", { class: "announce-ico", "aria-hidden": "true" }, "📣"), h("p", { class: "announce-text" }));
  document.body.prepend(banner);
  return banner;
}
function hide() { clearTimeout(hideTimer); current = null; if (banner) banner.hidden = true; }
function show(a) {
  const el = ensure();
  if (!current || current.id !== a.id) el.querySelector(".announce-text").textContent = a.text;
  current = a; el.hidden = false;
  // Also hide at the expiry time on this device, so a banner never lingers past its end while waiting for the next poll.
  clearTimeout(hideTimer);
  hideTimer = setTimeout(hide, Math.max(0, a.expiresAt - (Date.now() + skew)));
}
async function poll() {
  try {
    const res = await fetch("/api/announcement", { credentials: "same-origin", cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    if (Number.isFinite(data.now)) skew = data.now - Date.now();
    const a = data.announcement;
    if (a && typeof a.text === "string" && Number.isFinite(a.expiresAt) && a.expiresAt > Date.now() + skew) show(a); else hide();
  } catch { /* offline or a blip: keep whatever is showing until the next poll */ }
}
function schedule() { clearInterval(timer); timer = null; if (!document.hidden) timer = setInterval(poll, POLL_MS); }

/** Starts the banner once for the whole app. Polling pauses while the tab is hidden and refreshes the moment it returns. */
export function startAnnouncements() {
  if (started) return; started = true;
  poll(); schedule();
  document.addEventListener("visibilitychange", () => { schedule(); if (!document.hidden) poll(); });
}
