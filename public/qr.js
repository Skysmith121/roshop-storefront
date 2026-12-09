// RoShop StoreFront — optional shop payment QR: customer view, click-to-zoom lightbox, "Download QR", owner settings panel.
// Rules this file follows:
//  - The QR image is requested only when the person opens it (button click) or when the view that shows it is rendered by the owner. No timers, no polling.
//  - The only thing kept in a cookie is a tiny UI hint (which order's QR panel / zoom view was last opened). Never image data. Session cookie (gone when the browser closes).
//  - Inline styles are set through the CSS object model only (the site's CSP blocks style attributes); images come from our own origin.
import { api, h, nodesOnly, toast, loading, errorPanel, say } from "./core.js";

/* ---------- session UI state (cookie "sf_pay_ui") ---------- */
const COOKIE = "sf_pay_ui", ORDER_RE = /^ord_[A-Za-z0-9]{8,64}$/;
const flags = () => "; Path=/; SameSite=Strict" + (location.protocol === "https:" ? "; Secure" : "");
/** Last explicitly opened QR view: { o: orderId, v: "p" (panel open) | "z" (zoom open) }, or null. Malformed values are ignored. */
export function readPayUi() {
  const raw = document.cookie.split(";").map(x => x.trim()).find(x => x.startsWith(COOKIE + "="));
  if (!raw) return null;
  try { const v = JSON.parse(decodeURIComponent(raw.slice(COOKIE.length + 1))); return v && ORDER_RE.test(v.o) && (v.v === "p" || v.v === "z") ? { o: v.o, v: v.v } : null; } catch { return null; }
}
export function writePayUi(state) {
  if (!state) return clearPayUi();
  document.cookie = COOKIE + "=" + encodeURIComponent(JSON.stringify({ o: state.o, v: state.v })) + flags();
}
export function clearPayUi() { document.cookie = COOKIE + "=" + flags() + "; Max-Age=0"; }
/** Drops the saved state when its order is no longer waiting for payment. */
export function prunePayUi(openOrderIds) { const s = readPayUi(); if (s && !openOrderIds.includes(s.o)) clearPayUi(); }

/* ---------- filenames ---------- */
const EXT = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
export const qrFilename = (shopName, mime) => (String(shopName || "shop").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "shop") + "-payment-qr." + (EXT[mime] || "png");

/* ---------- zoom lightbox ---------- */
let active = false;
/** Clean, high-contrast full-screen view of the QR. Pinch, wheel, tap or +/- to zoom; drag to pan; Esc, the Close button or a tap outside the QR closes it. */
export function openQrLightbox({ src, downloadSrc, filename, alt, onClose }) {
  if (active) return;
  active = true;
  const opener = document.activeElement;
  let s = 1, tx = 0, ty = 0;
  const MAX = 6;
  const img = h("img", { class: "qr-zoom-img", src, alt: alt || "Payment QR code", draggable: "false" });
  const msg = h("p", { class: "qr-zoom-msg", role: "status" });
  img.addEventListener("error", () => { msg.textContent = "The QR could not be loaded. Close this view and try again."; });
  const stage = h("div", { class: "qr-stage" }, img);
  const apply = () => { img.style.transform = `translate(${tx}px,${ty}px) scale(${s})`; };
  const clampPan = () => {
    const bx = Math.max(0, (img.offsetWidth * s - stage.clientWidth) / 2), by = Math.max(0, (img.offsetHeight * s - stage.clientHeight) / 2);
    tx = Math.min(bx, Math.max(-bx, tx)); ty = Math.min(by, Math.max(-by, ty));
  };
  const zoomTo = (next, cx, cy) => {
    next = Math.min(MAX, Math.max(1, next));
    const r = stage.getBoundingClientRect(), mx = r.left + r.width / 2, my = r.top + r.height / 2;
    const px = (cx ?? mx) - mx, py = (cy ?? my) - my;
    tx = px - (px - tx) * (next / s); ty = py - (py - ty) * (next / s); s = next;
    if (s === 1) { tx = 0; ty = 0; }
    clampPan(); apply();
  };

  const ptrs = new Map(); let pinch = null, tap = null;
  stage.addEventListener("pointerdown", e => {
    stage.setPointerCapture?.(e.pointerId);
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 1) tap = { x: e.clientX, y: e.clientY, t: Date.now(), onImg: e.target === img, moved: false };
    else { tap = null; const [a, b] = [...ptrs.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, s }; }
  });
  stage.addEventListener("pointermove", e => {
    const p = ptrs.get(e.pointerId); if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
    if (ptrs.size === 2 && pinch) { const [a, b] = [...ptrs.values()]; zoomTo(pinch.s * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.d), (a.x + b.x) / 2, (a.y + b.y) / 2); }
    else if (ptrs.size === 1) {
      if (tap && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 8) tap.moved = true;
      if (s > 1) { tx += dx; ty += dy; clampPan(); apply(); }
    }
  });
  const end = e => {
    if (!ptrs.delete(e.pointerId)) return;
    if (ptrs.size < 2) pinch = null;
    if (ptrs.size === 0) {
      if (tap && !tap.moved && Date.now() - tap.t < 400) { if (tap.onImg) zoomTo(s > 1 ? 1 : 2.5, tap.x, tap.y); else if (s === 1) close(); }   // tap the QR to zoom in/out; tap beside it to close
      tap = null;
    }
  };
  stage.addEventListener("pointerup", end);
  stage.addEventListener("pointercancel", e => { tap = null; end(e); });
  stage.addEventListener("wheel", e => { e.preventDefault(); zoomTo(s * (e.deltaY < 0 ? 1.2 : 1 / 1.2), e.clientX, e.clientY); }, { passive: false });

  const btn = (text, label, fn) => h("button", { class: "qr-btn", type: "button", "aria-label": label, onclick: fn }, text);
  const closeBtn = btn("✕ Close", "Close the QR view", () => close());
  const box = h("div", { class: "qr-lightbox", role: "dialog", "aria-modal": "true", "aria-label": "Payment QR code" },
    h("div", { class: "qr-bar" }, h("b", {}, "Payment QR"), closeBtn),
    stage, msg,
    h("div", { class: "qr-tools" }, btn("−", "Zoom out", () => zoomTo(s / 1.5)), btn("Reset", "Reset zoom", () => zoomTo(1)), btn("+", "Zoom in", () => zoomTo(s * 1.5)),
      h("a", { class: "qr-btn primary", href: downloadSrc, download: filename || "payment-qr" }, "Download QR")),
    h("p", { class: "qr-zoom-hint" }, "Pinch or tap the QR to zoom. If Download does not start in this app, press and hold the QR to save it, or take a screenshot."));

  const onKey = e => {
    if (e.key === "Escape") { e.preventDefault(); close(); }
    else if (e.key === "+" || e.key === "=") zoomTo(s * 1.25);
    else if (e.key === "-") zoomTo(s / 1.25);
    else if (e.key === "0") zoomTo(1);
    else if (e.key === "Tab") {
      const f = [...box.querySelectorAll("button, a[href]")], first = f[0], last = f[f.length - 1];
      if (!box.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  };
  function close() {
    if (!active) return;
    active = false;
    document.removeEventListener("keydown", onKey, true); window.removeEventListener("popstate", close);
    document.documentElement.classList.remove("qr-lock"); box.remove();
    try { opener?.focus?.({ preventScroll: true }); } catch { /* element gone */ }
    onClose?.();
  }
  document.addEventListener("keydown", onKey, true); window.addEventListener("popstate", close);
  document.documentElement.classList.add("qr-lock"); document.body.append(box); closeBtn.focus({ preventScroll: true });
}

/* ---------- the QR itself: tap to enlarge + Download QR ---------- */
/** { src, downloadSrc, filename, alt, onZoom(open:boolean) } -> element. Creating this element requests the image, so create it only when the QR should be shown. */
export function qrView({ src, downloadSrc, filename, alt, onZoom }) {
  const zoom = () => { onZoom?.(true); openQrLightbox({ src, downloadSrc, filename, alt, onClose: () => onZoom?.(false) }); };
  const msg = h("p", { class: "form-msg err", role: "status" });
  const img = h("img", { class: "qr-img", src, alt: alt || "Payment QR code" });
  img.addEventListener("error", () => { msg.textContent = "The QR could not be loaded. Try again later or use the text instructions."; });
  return h("div", { class: "qr-view" },
    h("button", { class: "qr-thumb", type: "button", "aria-label": "Enlarge payment QR code", onclick: zoom }, img),
    h("div", { class: "row" }, h("button", { class: "button sm ghost", type: "button", onclick: zoom }, "Enlarge"), h("a", { class: "button sm", href: downloadSrc, download: filename || "payment-qr" }, "Download QR")),
    h("small", { class: "muted" }, "Tap the QR to enlarge it. Cannot download? Open the enlarged view, then press and hold the QR to save it."), msg);
}

/* ---------- customer: collapsible panel for one order ---------- */
/** { orderId, qr: {v, mime}, shopName }. The image is requested only after the customer opens the panel; the last opened state is remembered in the session cookie until the next payment action. */
export function qrPanel({ orderId, qr, shopName }) {
  const base = `/api/orders/${encodeURIComponent(orderId)}/payment-qr?v=${encodeURIComponent(qr.v)}`;
  const view = () => qrView({ src: base, downloadSrc: base + "&download=1", filename: qrFilename(shopName, qr.mime), alt: `Payment QR code for ${shopName}`, onZoom: open => writePayUi({ o: orderId, v: open ? "z" : "p" }) });
  const body = h("div", { class: "qr-body", hidden: true });
  const toggle = h("button", { class: "button sm ghost", type: "button", "aria-expanded": "false" }, "Show payment QR");
  let loaded = false;
  const setOpen = open => {
    body.hidden = !open; toggle.setAttribute("aria-expanded", String(open)); toggle.textContent = open ? "Hide payment QR" : "Show payment QR";
    if (open && !loaded) { loaded = true; body.replaceChildren(view()); }
  };
  toggle.addEventListener("click", () => { const open = body.hidden; setOpen(open); writePayUi(open ? { o: orderId, v: "p" } : null); });   // explicit user action only
  const saved = readPayUi();
  if (saved && saved.o === orderId) {   // restore what the customer last opened for this order
    setOpen(true);
    if (saved.v === "z") openQrLightbox({ src: base, downloadSrc: base + "&download=1", filename: qrFilename(shopName, qr.mime), alt: `Payment QR code for ${shopName}`, onClose: () => writePayUi({ o: orderId, v: "p" }) });
  }
  return h("div", { class: "qr-panel stack" }, h("b", {}, "Pay with QR"), toggle, body);
}

/* ---------- shop owner: Shop Settings panel ---------- */
export function ownerQrPanel(shop) {
  const box = h("div", { class: "panel stack qr-owner" });
  const base = `/api/shops/${encodeURIComponent(shop.id)}/payment-qr`;
  const title = h("h2", {}, "Payment QR code (optional)");
  async function load() {
    box.replaceChildren(title, loading());
    try { draw(await api(base + "/info")); } catch (e) { box.replaceChildren(title, errorPanel(e, load)); }
  }
  function draw(info) {
    const msg = h("p", { class: "form-msg", role: "status", "aria-live": "polite" });
    const file = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp", "aria-label": "Choose a QR code image", disabled: !info.canUpload });
    const preview = h("div", { class: "qr-preview", hidden: true });
    const upload = h("button", { class: "button", type: "submit", disabled: true }, info.qr ? "Replace QR" : "Upload QR");
    file.addEventListener("change", () => {
      const f = file.files[0]; upload.disabled = !f; msg.textContent = ""; preview.hidden = true; preview.replaceChildren();
      if (!f) return;
      if (f.size > info.maxBytes) { say(msg, "The QR image must be under 1 MB.", false); upload.disabled = true; return; }
      const fr = new FileReader();   // data: URL preview (blob: URLs are not allowed by the site's security policy)
      fr.onload = () => { preview.replaceChildren(h("img", { class: "qr-img", src: String(fr.result), alt: "Selected QR code preview" })); preview.hidden = false; };
      fr.readAsDataURL(f);
    });
    const form = h("form", { class: "stack", onsubmit: async e => {
      e.preventDefault(); const f = file.files[0]; if (!f) return;
      const fd = new FormData(); fd.append("file", f); upload.disabled = true; msg.textContent = "";
      try { const r = await api(base, { method: "POST", form: fd }); toast(r.unchanged ? "That is the same QR already saved. Nothing was uploaded." : "Payment QR saved."); await load(); }
      catch (err) { say(msg, err.message, false); upload.disabled = false; }
    } }, h("label", { class: "field" }, info.qr ? "Replace the QR image" : "QR image", file, h("small", { class: "muted" }, "PNG, JPEG or WebP, up to 1 MB. Saving your payment instructions never changes this image, and uploading the identical image again changes nothing.")), preview, upload, msg);
    const current = info.qr && qrView({ src: `${base}?v=${encodeURIComponent(info.qr.v)}`, downloadSrc: `${base}?v=${encodeURIComponent(info.qr.v)}&download=1`, filename: qrFilename(shop.name, info.qr.mime), alt: `Your payment QR code for ${shop.name}` });
    const remove = info.qr && h("button", { class: "button sm danger", type: "button", onclick: async e => {
      if (!confirm("Remove the payment QR? Customers will only see your text instructions.")) return;
      e.target.disabled = true;
      try { await api(base, { method: "DELETE" }); toast("Payment QR removed."); await load(); } catch (err) { toast(err.message, true); e.target.disabled = false; }
    } }, "Remove QR");
    box.replaceChildren(...nodesOnly([title,
      h("p", { class: "muted small" }, "Customers see this beside your text payment instructions once they place an order. It works with any payment provider, and your text instructions keep working with or without it."),
      !info.canUpload && h("div", { class: "notice small" }, "Uploading needs file storage (R2), which the Platform Owner has not enabled yet. Text instructions still work."),
      current, remove, form]));
  }
  load();
  return box;
}
