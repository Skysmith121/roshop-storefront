// RoShop StoreFront — Premium: public page, secured checkout session, Orders > Premium Activation,
// and the Platform Owner's payment-method settings + activation review. All text is inserted with textContent (never innerHTML).
// Rules this file follows:
//  - Payment instructions and QR codes are fetched ONLY inside a checkout session the signed-in account owns. The public page never requests them.
//  - The only thing kept in a cookie is a tiny UI hint (session id, chosen method, whether the QR zoom was open). Never image data. Session cookie.
//  - No background polling. The one refresh loop (watchTickets) runs only while the tab is visible AND an open request is on screen, and stops itself otherwise.
//  - Inline styles are never used (the site's CSP blocks style attributes); images come from our own origin.
import { state, api, h, money, toast, loading, empty, errorPanel, go, nodesOnly, say } from "./core.js";
import { qrView, qrFilename, openQrLightbox } from "./qr.js";

const PLANS = [["1_month", "1 month"], ["12_months", "12 months"], ["lifetime", "Lifetime"]];
const PROOF_MAX = 3 * 1024 * 1024;
const dt = s => s ? new Date(s.replace(" ", "T") + "Z").toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "";
const TICKET = { submitted: ["Submitted", "warn"], under_review: ["Under Review", "warn"], approved: ["Approved", "ok"], rejected: ["Rejected", "bad"] };
export const ticketBadge = s => h("span", { class: "badge " + (TICKET[s]?.[1] ?? "") }, TICKET[s]?.[0] ?? s);
const isActive = s => s === "submitted" || s === "under_review";
const line = (k, v) => v ? h("div", { class: "small" }, h("b", {}, k + ": "), v) : null;
const proofLink = t => h("a", { class: "button sm ghost", href: `/api/premium/tickets/${encodeURIComponent(t.id)}/proof`, target: "_blank", rel: "noopener" }, t.proofMime === "application/pdf" ? "Download proof (PDF)" : "View proof");
const noindex = () => { if (!document.querySelector('meta[name="robots"]')) document.head.append(h("meta", { name: "robots", content: "noindex, nofollow, noarchive" })); };

/* ---------- session UI state (cookie "sf_prem_ui"): { s: sessionId, m: methodId | null, z: 1 when the QR zoom was open } ---------- */
const UI = "sf_prem_ui", SID_RE = /^pcs_[a-f0-9]{32}$/, MID_RE = /^(ppm_[a-f0-9]{32}|ppm_legacy)$/;
const cookieFlags = () => "; Path=/; SameSite=Strict" + (location.protocol === "https:" ? "; Secure" : "");
function readUi(sid) {
  const raw = document.cookie.split(";").map(x => x.trim()).find(x => x.startsWith(UI + "="));
  if (!raw) return null;
  try { const v = JSON.parse(decodeURIComponent(raw.slice(UI.length + 1))); return v && v.s === sid && SID_RE.test(v.s) && (v.m === null || MID_RE.test(v.m)) ? { m: v.m, z: v.z === 1 } : null; } catch { return null; }
}
const writeUi = ({ s, m, z }) => { document.cookie = UI + "=" + encodeURIComponent(JSON.stringify({ s, m: m || null, z: z ? 1 : 0 })) + cookieFlags(); };
const clearUi = () => { document.cookie = UI + "=" + cookieFlags() + "; Max-Age=0"; };

/** Starting a checkout is the "next payment action": the previous session's UI hint is dropped first. */
export async function startCheckout(shopId, duration) {
  clearUi();
  return api("/api/premium/checkout-sessions", { method: "POST", body: { shopId, duration } });
}

/* ---------- Orders switch: Shop Orders | Premium Activation ---------- */
export const ordersSwitch = current => h("nav", { class: "seg", "aria-label": "Order type" },
  h("a", { href: "/orders", "aria-current": current === "orders" ? "page" : null }, "Shop Orders"),
  h("a", { href: "/orders?view=premium", "aria-current": current === "premium" ? "page" : null }, "Premium Activation"));

/* =====================================================================
   Public Premium page  (/premium)
   ===================================================================== */
const BENEFITS = ["Premium Subscriber badge on your shop", "Custom uploaded logo", "Custom shop banner", "Unlimited loyalty tiers", "More features over time"];

/** Plan picker + "Continue to secure checkout". Used by the public page and by Upgrade Plan. */
export function checkoutLauncher({ shops, prices, available, shopId }) {
  const offered = PLANS.filter(([k]) => prices[k]);
  const msg = h("p", { class: "form-msg", role: "status", "aria-live": "polite" });
  const q = new URLSearchParams(location.search), wantShop = shopId || q.get("shop"), preset = offered.some(([k]) => k === q.get("plan")) ? q.get("plan") : offered[0]?.[0];
  const shopSel = !shopId && shops.length > 1 ? h("select", { "aria-label": "Shop" }, shops.map(s => h("option", { value: s.id, selected: s.id === wantShop }, s.name))) : null;
  const plans = h("div", { class: "choices", role: "radiogroup", "aria-label": "Plan" }, offered.map(([k, t]) =>
    h("label", { class: "choice" }, h("input", { type: "radio", name: "plan", value: k, checked: k === preset }), h("span", {}, `${t} — ${money(prices[k])}`))));
  const btn = h("button", { class: "button lg", type: "button", disabled: !available }, "Continue to secure checkout");
  btn.addEventListener("click", async () => {
    const duration = plans.querySelector("input:checked")?.value, shop = shopId || shopSel?.value || shops[0]?.id;
    if (!duration || !shop) return say(msg, "Choose a plan.", false);
    btn.disabled = true; msg.className = "form-msg"; msg.textContent = "Creating your private checkout…";
    try { const r = await startCheckout(shop, duration); go(`/premium/checkout/${r.sessionId}`); }
    catch (e) { say(msg, e.message, false); btn.disabled = !available; }
  });
  return h("div", { class: "stack" },
    !available && h("div", { class: "notice err small" }, "Premium checkout is temporarily unavailable. Please check back soon."),
    shopSel && h("label", { class: "field" }, "Shop", shopSel),
    plans, btn, msg);
}

export async function premiumPage(show) {
  const info = await api("/api/premium/info");
  const offered = PLANS.filter(([k]) => info.prices[k]), open = info.salesEnabled && offered.length > 0;
  const cta = h("div", { class: "stack" });
  show(h("div", { class: "section stack narrow" },
    h("h1", {}, "RoShop Premium"),
    h("p", { class: "muted" }, "Premium belongs to one shop at a time. It is optional: free shops stay fully usable, and Premium never changes marketplace ranking or grants Verified status."),
    h("div", { class: "panel" }, h("h2", {}, "What you get"), h("ul", { class: "plain" }, BENEFITS.map(t => h("li", {}, t)))),
    open && h("div", { class: "price-grid" }, offered.map(([k, t]) => h("div", { class: "panel price-card" }, h("h3", {}, t), h("p", { class: "price" }, money(info.prices[k]))))),
    h("div", { class: "notice small" }, "Payment verification is required before activation. After you pay, you upload your proof and reference number, the Platform Owner checks it, and Premium starts when your payment is approved."),
    cta));
  if (!open) return cta.replaceChildren(h("div", { class: "notice" }, "Premium purchases are not open right now. Please check back soon."));
  const me = state.me;
  if (!me) return cta.replaceChildren(h("div", { class: "row" }, h("a", { class: "button lg", href: "/login?next=/premium" }, "Log in to buy Premium"), h("a", { class: "button ghost lg", href: "/register" }, "Create account")),
    h("p", { class: "muted small" }, "You need an account and an approved shop to buy Premium."));
  if (me.role === "platform_owner") return cta.replaceChildren(h("div", { class: "notice" }, "Platform Owner accounts do not buy Premium."));
  let shops;
  try { shops = (await api("/api/shops/mine")).shops.filter(s => s.status === "active"); } catch (e) { return cta.replaceChildren(errorPanel(e)); }
  if (!shops.length) return cta.replaceChildren(h("div", { class: "notice" }, "Premium belongs to a shop, and you do not have an approved shop yet. ", h("a", { href: "/apply" }, "Apply for a shop")));
  cta.replaceChildren(h("h2", {}, "Buy Premium"), checkoutLauncher({ shops, prices: info.prices, available: info.checkoutAvailable }));
}

/* =====================================================================
   Secured checkout session  (/premium/checkout/<session id>)
   ===================================================================== */
export async function checkoutPage(show, sid) {
  noindex();
  const wrap = h("div", { class: "section stack narrow" });
  show(wrap);
  const closed = (title, text) => wrap.replaceChildren(h("h1", {}, title), h("p", { class: "muted" }, text), h("a", { class: "button", href: "/premium" }, "Back to Premium"));
  if (!state.me) return wrap.replaceChildren(h("h1", {}, "Please log in"), h("p", { class: "muted" }, "Log in with the account that started this checkout."), h("a", { class: "button", href: "/login?next=" + encodeURIComponent(location.pathname) }, "Log in"));
  wrap.replaceChildren(loading());
  let d;
  try { d = await api(`/api/premium/checkout-sessions/${encodeURIComponent(sid)}`); }
  catch (e) { clearUi(); return closed(e.status === 410 ? "Checkout closed" : "Checkout not available", e.message); }
  if (d.status === "submitted") { clearUi(); return go("/orders?view=premium", true); }

  const s = d.session, methods = d.methods, saved = readUi(sid);
  let selected = methods.find(m => m.id === saved?.m) ?? (methods.length === 1 ? methods[0] : null);
  const detail = h("div", { class: "stack" });
  const qrBase = m => `/api/premium/checkout-sessions/${encodeURIComponent(sid)}/methods/${encodeURIComponent(m.id)}/qr?v=${encodeURIComponent(m.qr.v)}`;
  const qrArgs = (m, onClose) => ({ src: qrBase(m), downloadSrc: qrBase(m) + "&download=1", filename: qrFilename(m.label, m.qr.mime), alt: `Payment QR code for ${m.label}`, onClose });
  const paint = (restoreZoom = false) => {
    if (!selected) return detail.replaceChildren(h("p", { class: "muted" }, "Choose a payment method to see how to pay."));
    const m = selected;
    detail.replaceChildren(...nodesOnly([h("h3", {}, m.label), h("p", { class: "pm-text" }, m.instructions),
      // The QR image is requested only now, for the method the customer picked (never for every method up front).
      m.qr && qrView({ ...qrArgs(m), onZoom: open => writeUi({ s: sid, m: m.id, z: open }) })]));
    if (restoreZoom && m.qr) openQrLightbox(qrArgs(m, () => writeUi({ s: sid, m: m.id, z: false })));
  };
  const picker = methods.length > 1 && h("div", { class: "choices", role: "radiogroup", "aria-label": "Payment method" }, methods.map(m =>
    h("label", { class: "choice" }, h("input", { type: "radio", name: "pm", value: m.id, checked: selected?.id === m.id, onchange: () => { selected = m; writeUi({ s: sid, m: m.id, z: false }); paint(); } }), h("span", {}, m.label))));

  const msg = h("p", { class: "form-msg", role: "status", "aria-live": "polite" });
  const reference = h("input", { type: "text", name: "reference", required: true, maxlength: "40", autocomplete: "off", placeholder: "e.g. the number on your receipt" });
  const file = h("input", { type: "file", name: "file", required: true, accept: "image/jpeg,image/png,image/webp,application/pdf" });
  const submit = h("button", { class: "button lg", type: "submit" }, "Submit payment proof");
  const proofForm = h("form", { class: "stack", onsubmit: async e => {
    e.preventDefault();
    if (!selected) return say(msg, "Choose the payment method you used.", false);
    const f = file.files[0], ref = reference.value.trim();
    if (ref.length < 4) return say(msg, "Enter the transaction reference number from your receipt.", false);
    if (!f) return say(msg, "Attach your payment proof.", false);
    if (f.size > PROOF_MAX) return say(msg, "The proof file must be 3 MB or smaller.", false);
    const fd = new FormData(); fd.append("methodId", selected.id); fd.append("reference", ref); fd.append("file", f);
    submit.disabled = true; msg.className = "form-msg"; msg.textContent = "Submitting…";
    try {
      const r = await api(`/api/premium/checkout-sessions/${encodeURIComponent(sid)}/submit`, { method: "POST", form: fd });
      clearUi(); toast(`Request ${r.ticket.requestId} submitted.`); go("/orders?view=premium");
    } catch (err) {
      if (err.status === 410 || err.status === 404) { clearUi(); return closed("Checkout closed", err.message); }
      say(msg, err.message, false); submit.disabled = false;
    }
  } },
    h("label", { class: "field" }, "Payment proof (screenshot, photo or PDF)", file, h("small", { class: "muted" }, "JPEG, PNG, WebP or PDF, up to 3 MB. Private: only you and the Platform Owner can see it.")),
    h("label", { class: "field" }, "Transaction reference number", reference),
    submit, msg);

  wrap.replaceChildren(...nodesOnly([
    h("h1", {}, "Secure Premium checkout"),
    h("div", { class: "panel" }, h("div", { class: "row between" }, h("span", { class: "muted" }, "Shop"), h("b", {}, s.shopName)), h("div", { class: "row between" }, h("span", { class: "muted" }, "Plan"), h("b", {}, s.durationLabel)),
      h("div", { class: "row between" }, h("span", { class: "muted" }, "Amount to pay"), h("b", {}, money(s.amountMinor))),
      h("p", { class: "muted small" }, `This private checkout is only for your account and closes at ${dt(s.expiresAt)}.`)),
    !d.submissionAvailable
      ? h("div", { class: "notice err", role: "alert" }, d.unavailableMessage || "Premium payments are unavailable right now. Please try again later.")
      : h("div", { class: "stack" },
        h("div", { class: "panel" }, h("h2", {}, "1. Pay"), picker, detail),
        h("div", { class: "panel" }, h("h2", {}, "2. Send your proof"), proofForm),
        h("div", { class: "notice small" }, "Premium is not active until the Platform Owner verifies your payment. You can follow the request under Orders > Premium Activation.")),
    h("div", { class: "row" }, h("button", { class: "button ghost sm", type: "button", onclick: async () => { try { await api(`/api/premium/checkout-sessions/${encodeURIComponent(sid)}/cancel`, { method: "POST", body: {} }); } catch { /* already closed */ } clearUi(); go("/premium"); } }, "Cancel this checkout"))]));
  if (d.submissionAvailable) paint(!!saved?.z);
}

/* =====================================================================
   Orders > Premium Activation (the signed-in customer's own tickets)
   ===================================================================== */
/** Visibility-aware refresh: while the tab is visible and a request is still open, ask for just those statuses every 30 s. Stops by itself when nothing is open or the view is gone. */
function watchTickets(root, tickets, refresh) {
  const watching = tickets.filter(t => isActive(t.status));
  if (!watching.length) return;
  const known = new Map(watching.map(t => [t.id, t.status + "|" + t.statusUpdatedAt]));
  let timer = 0, busy = false, stopped = false;
  const stop = () => { stopped = true; clearTimeout(timer); document.removeEventListener("visibilitychange", onVis); };
  const schedule = () => { clearTimeout(timer); if (!stopped && document.visibilityState === "visible") timer = setTimeout(tick, 30000); };
  async function tick() {
    if (stopped) return;
    if (!root.isConnected) return stop();
    if (document.visibilityState !== "visible" || busy) return;
    busy = true;
    try {
      const r = await api(`/api/premium/tickets/status?ids=${[...known.keys()].join(",")}`);
      if (!root.isConnected) return stop();
      if (r.tickets.some(t => known.get(t.id) !== t.status + "|" + t.statusUpdatedAt)) { stop(); refresh(); return; }
    } catch (e) { if (e.status === 401) return stop(); }
    finally { busy = false; }
    schedule();
  }
  function onVis() { if (document.visibilityState === "visible") tick(); else clearTimeout(timer); }
  document.addEventListener("visibilitychange", onVis);
  schedule();
}

function ticketItem(t) {
  const again = async e => {
    e.target.disabled = true;
    try { const r = await startCheckout(t.shopId, t.duration); go(`/premium/checkout/${r.sessionId}`); } catch (err) { toast(err.message, true); e.target.disabled = false; }
  };
  return h("article", { class: "item" },
    h("div", { class: "row between" }, h("b", {}, t.requestId), ticketBadge(t.status)),
    h("div", { class: "muted small" }, `${t.shopName} · ${t.durationLabel} · ${money(t.amountMinor)}`),
    line("Reference number", t.referenceNumber), line("Payment method", t.methodLabel), line("Submitted", dt(t.submittedAt)), line("Last update", dt(t.statusUpdatedAt)),
    isActive(t.status) && h("p", { class: "muted small" }, "Payment verification is in progress. Premium starts when the Platform Owner approves your payment."),
    t.status === "approved" && h("div", { class: "notice good small" }, t.premiumEndsAt ? `Premium is active until ${dt(t.premiumEndsAt)} (started ${dt(t.premiumStartsAt)}).` : "Lifetime Premium is active for this shop."),
    t.status === "rejected" && h("div", { class: "notice err small" }, h("b", {}, "Rejected: "), t.rejectionReason || "No reason was given.", h("div", { class: "muted small" }, "This request and its reason stay here for your records.")),
    h("div", { class: "row" }, proofLink(t), t.status === "rejected" && h("button", { class: "button sm", type: "button", onclick: again }, "Start a new checkout")));
}

export async function premiumOrdersView(show) {
  const root = h("div", { class: "section stack" });
  show(root);
  const frame = (...kids) => root.replaceChildren(h("h1", {}, "My orders"), ordersSwitch("premium"), ...nodesOnly(kids));
  async function load(quiet) {
    if (!quiet) frame(loading());
    let d;
    try { d = await api("/api/premium/tickets"); } catch (e) { return frame(errorPanel(e, () => load())); }
    frame(
      d.sessions.map(s => h("article", { class: "item" }, h("div", { class: "row between" }, h("b", {}, "Checkout in progress"), h("span", { class: "badge warn" }, "Awaiting payment proof")),
        h("div", { class: "muted small" }, `${s.shopName} · ${s.durationLabel} · ${money(s.amountMinor)} · closes ${dt(s.expiresAt)}`),
        h("div", { class: "row" }, h("a", { class: "button sm", href: `/premium/checkout/${s.id}` }, "Continue checkout")))),
      d.tickets.length ? d.tickets.map(ticketItem) : (d.sessions.length ? null : empty("You have no Premium activation requests yet.", "Choose a plan on the Premium page to start one.")),
      h("div", { class: "row" }, h("a", { class: "button ghost sm", href: "/premium" }, "Buy Premium")));
    watchTickets(root, d.tickets, () => load(true));
  }
  await load();
}

/** Compact list for one shop on its Upgrade Plan page. */
export async function shopTickets(shopId) {
  const d = await api("/api/premium/tickets");
  const mine = d.tickets.filter(t => t.shopId === shopId);
  return h("div", { class: "stack" }, mine.length ? mine.map(ticketItem) : null,
    h("div", { class: "row" }, h("a", { class: "button ghost sm", href: "/orders?view=premium" }, "Open Orders > Premium Activation")));
}

/* =====================================================================
   Platform Owner: activation review (Owner panel > Orders > Premium Activation)
   ===================================================================== */
export async function ownerActivations() {
  const box = h("div", { class: "stack" });
  let filter = "";
  const FILTERS = [["", "All"], ["submitted", "Submitted"], ["under_review", "Under Review"], ["approved", "Approved"], ["rejected", "Rejected"]];
  async function load() {
    box.replaceChildren(loading());
    let d; try { d = await api("/api/admin/premium-activations" + (filter ? `?status=${filter}` : "")); } catch (e) { return box.replaceChildren(errorPanel(e, load)); }
    box.replaceChildren(
      h("div", { class: "row" }, FILTERS.map(([k, t]) => h("button", { class: "button sm" + (k === filter ? "" : " ghost"), type: "button", "aria-pressed": String(k === filter), onclick: () => { filter = k; load(); } }, t)),
        h("button", { class: "button sm ghost", type: "button", onclick: load }, "Refresh")),
      ...(d.tickets.length ? d.tickets.map(t => ownerTicket(t, load)) : [empty("No Premium activation requests.", filter ? "Try another filter." : "Requests appear here once a customer submits proof.")]));
  }
  await load();
  return box;
}

function ownerTicket(t, reload) {
  const body = h("div", { class: "stack" });
  const item = h("article", { class: "item" },
    h("div", { class: "row between" }, h("b", {}, `${t.requestId} — ${t.shopName}`), ticketBadge(t.status)),
    h("div", { class: "muted small" }, `${t.username} · ${t.durationLabel} · ${money(t.amountMinor)} · ref ${t.referenceNumber} · ${dt(t.submittedAt)}`),
    h("details", { ontoggle: e => { if (e.target.open && !body.children.length) open(); } }, h("summary", {}, "Inspect and review"), body));
  async function open() {
    body.replaceChildren(loading());
    let d; try { d = await api(`/api/admin/premium-activations/${t.id}`); } catch (e) { return body.replaceChildren(errorPanel(e, open)); }
    const x = d.ticket, msg = h("p", { class: "form-msg", role: "status", "aria-live": "polite" });
    const review = async (action, reason) => {
      try { const r = await api(`/api/admin/premium-activations/${x.id}/review`, { method: "POST", body: { action, reason } }); toast(r.message || "Updated."); reload(); }
      catch (e) { say(msg, e.message, false); }
    };
    const reason = h("textarea", { rows: "3", maxlength: "500", "aria-label": "Rejection reason", placeholder: "Reason shown to the customer" });
    const rejectBox = h("div", { class: "stack", hidden: true }, reason, h("button", { class: "button sm danger", type: "button", onclick: () => review("reject", reason.value) }, "Confirm rejection"));
    const actions = isActive(x.status) && h("div", { class: "row" },
      x.status === "submitted" && h("button", { class: "button sm ghost", type: "button", onclick: () => review("under_review") }, "Mark Under Review"),
      h("button", { class: "button sm", type: "button", onclick: () => { if (confirm(`Approve ${x.requestId} and activate Premium for ${x.shopName} starting now?`)) review("approve"); } }, "Approve"),
      h("button", { class: "button sm danger", type: "button", onclick: () => { rejectBox.hidden = !rejectBox.hidden; if (!rejectBox.hidden) reason.focus(); } }, "Reject"));
    body.replaceChildren(...nodesOnly([
      h("div", { class: "stack" }, line("Customer", x.username), line("Shop", `${x.shopName} (${x.shopUid})`), line("Plan", x.durationLabel), line("Amount", money(x.amountMinor)), line("Payment method", x.methodLabel), line("Reference number", x.referenceNumber),
        line("Submitted", dt(x.submittedAt)), line("Last update", dt(x.statusUpdatedAt)), x.status === "rejected" && line("Rejection reason", x.rejectionReason),
        x.status === "approved" && line("Approved", `${dt(x.approvedAt)}${x.approvedBy ? " by " + x.approvedBy : ""}`),
        x.status === "approved" && line("Premium window", x.premiumEndsAt ? `${dt(x.premiumStartsAt)} to ${dt(x.premiumEndsAt)}` : "Lifetime")),
      h("div", { class: "stack" }, h("b", {}, "Payment proof (private)"),
        // Requested only now that the review panel is open.
        x.proofMime === "application/pdf" ? proofLink(x)
          : h("a", { href: `/api/premium/tickets/${encodeURIComponent(x.id)}/proof`, target: "_blank", rel: "noopener" }, h("img", { class: "proof-img", src: `/api/premium/tickets/${encodeURIComponent(x.id)}/proof`, alt: `Payment proof for ${x.requestId}`, loading: "lazy" }))),
      h("div", { class: "stack" }, h("b", {}, "History"), h("ul", { class: "timeline" }, d.history.map(e => h("li", { class: "small" }, `${dt(e.at)} · ${TICKET[e.event]?.[0] ?? e.event}${e.actor ? " · " + e.actor : ""}${e.note ? " — " + e.note : ""}`)))),
      actions, rejectBox, msg]));
  }
  return item;
}

/* =====================================================================
   Platform Owner: payment-method settings (create, edit, order, optional QR)
   ===================================================================== */
export async function paymentMethodsManager() {
  const box = h("div", { class: "panel stack", id: "premium-payment-methods" });
  const base = "/api/admin/premium-payment-methods";
  async function load() {
    let d; try { d = await api(base); } catch (e) { return box.replaceChildren(h("h2", {}, "Premium payment methods"), errorPanel(e, load)); }
    draw(d);
  }
  const move = async (d, i, dir) => {
    const ids = d.methods.map(m => m.id); [ids[i], ids[i + dir]] = [ids[i + dir], ids[i]];
    try { await api(base + "/reorder", { method: "POST", body: { order: ids } }); await load(); } catch (e) { toast(e.message, true); }
  };
  function methodCard(m, i, d) {
    const msg = h("p", { class: "form-msg", role: "status", "aria-live": "polite" });
    const name = h("input", { type: "text", value: m.label, maxlength: "60", required: true });
    const text = h("textarea", { rows: "4", maxlength: "1000", required: true }, m.instructions);
    const active = h("input", { type: "checkbox", checked: m.active });
    const save = h("button", { class: "button sm", type: "submit" }, "Save text");
    const edit = h("form", { class: "stack", onsubmit: async e => {
      e.preventDefault(); save.disabled = true;
      try { await api(`${base}/${m.id}`, { method: "PATCH", body: { label: name.value, instructions: text.value, active: active.checked } }); toast("Saved. The QR image was not touched."); await load(); }
      catch (err) { say(msg, err.message, false); save.disabled = false; }
    } }, h("label", { class: "field" }, "Name customers see (any provider: e-wallet, bank, anything)", name), h("label", { class: "field" }, "Payment instructions", text),
      h("label", { class: "check" }, active, "Active (customers can choose it)"), save, msg);

    // Optional QR. Nothing is requested until "Show QR" is pressed; saving text above never writes to R2.
    const qrMsg = h("p", { class: "form-msg", role: "status", "aria-live": "polite" });
    const qrBox = h("div", { class: "stack", hidden: true });
    const qrBase = m.qr ? `${base}/${m.id}/qr?v=${encodeURIComponent(m.qr.v)}` : "";
    const showQr = m.qr && h("button", { class: "button sm ghost", type: "button", "aria-expanded": "false", onclick: e => {
      qrBox.hidden = !qrBox.hidden; e.target.setAttribute("aria-expanded", String(!qrBox.hidden)); e.target.textContent = qrBox.hidden ? "Show QR" : "Hide QR";
      if (!qrBox.hidden && !qrBox.children.length) qrBox.append(qrView({ src: qrBase, downloadSrc: qrBase + "&download=1", filename: qrFilename(m.label, m.qr.mime), alt: `QR code for ${m.label}` }));
    } }, "Show QR");
    const pick = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp", disabled: !d.canUpload, "aria-label": `QR image for ${m.label}` });
    const up = h("button", { class: "button sm", type: "button", disabled: true }, m.qr ? "Replace QR" : "Upload QR");
    pick.addEventListener("change", () => { const f = pick.files[0]; qrMsg.textContent = ""; up.disabled = !f; if (f && f.size > d.qrMaxBytes) { say(qrMsg, "The QR image must be under 1 MB.", false); up.disabled = true; } });
    up.addEventListener("click", async () => {
      const f = pick.files[0]; if (!f) return;
      const fd = new FormData(); fd.append("file", f); up.disabled = true;
      try { const r = await api(`${base}/${m.id}/qr`, { method: "POST", form: fd }); toast(r.unchanged ? "That is the same QR already saved. Nothing was uploaded." : "QR saved."); await load(); }
      catch (err) { say(qrMsg, err.message, false); up.disabled = false; }
    });
    const removeQr = m.qr && h("button", { class: "button sm danger", type: "button", onclick: async e => {
      if (!confirm("Remove this QR? Customers will only see the text instructions.")) return;
      e.target.disabled = true;
      try { await api(`${base}/${m.id}/qr`, { method: "DELETE" }); toast("QR removed."); await load(); } catch (err) { toast(err.message, true); e.target.disabled = false; }
    } }, "Remove QR");

    return h("article", { class: "item" },
      h("div", { class: "row between" }, h("b", {}, m.label), h("span", { class: "row" }, h("span", { class: "badge " + (m.active ? "ok" : "") }, m.active ? "Active" : "Hidden"),
        h("button", { class: "button sm ghost", type: "button", disabled: i === 0, "aria-label": `Move ${m.label} up`, onclick: () => move(d, i, -1) }, "↑"),
        h("button", { class: "button sm ghost", type: "button", disabled: i === d.methods.length - 1, "aria-label": `Move ${m.label} down`, onclick: () => move(d, i, 1) }, "↓"))),
      edit,
      h("div", { class: "stack" }, h("b", {}, "QR code (optional)"), h("div", { class: "row" }, showQr, removeQr), qrBox,
        h("label", { class: "field" }, m.qr ? "Replace the QR image" : "Add a QR image", pick, h("small", { class: "muted" }, "PNG, JPEG or WebP, up to 1 MB. Uploading the identical image again changes nothing.")), up, qrMsg),
      h("div", { class: "row" }, h("button", { class: "button sm danger", type: "button", onclick: async e => {
        if (!confirm(`Delete “${m.label}”? Past requests keep its name.`)) return;
        e.target.disabled = true;
        try { await api(`${base}/${m.id}`, { method: "DELETE" }); toast("Payment method deleted."); await load(); } catch (err) { toast(err.message, true); e.target.disabled = false; }
      } }, "Delete method")));
  }
  function draw(d) {
    const activeCount = d.methods.filter(m => m.active).length;
    const msg = h("p", { class: "form-msg", role: "status", "aria-live": "polite" });
    const name = h("input", { type: "text", maxlength: "60", required: true, placeholder: "e.g. the provider's name" });
    const text = h("textarea", { rows: "3", maxlength: "1000", required: true, placeholder: "Account name, number and what the customer should write in the message. Never include passwords." });
    const add = h("button", { class: "button", type: "submit" }, "Add payment method");
    const addForm = h("form", { class: "stack", onsubmit: async e => {
      e.preventDefault(); add.disabled = true;
      try { await api(base, { method: "POST", body: { label: name.value, instructions: text.value } }); toast("Payment method added."); await load(); }
      catch (err) { say(msg, err.message, false); add.disabled = false; }
    } }, h("h3", {}, "Add a payment method"), h("label", { class: "field" }, "Name", name), h("label", { class: "field" }, "Payment instructions", text), add, msg);
    box.replaceChildren(...nodesOnly([
      h("h2", {}, "Premium payment methods"),
      h("p", { class: "muted small" }, "Customers see these only inside their own private checkout session, after they choose a plan. Add as many as you need, in the order you want them shown. A QR image is optional for each method."),
      !activeCount && h("div", { class: "notice err small" }, "No active payment method yet, so Premium checkout is unavailable to customers."),
      !d.canUpload && h("div", { class: "notice small" }, "File storage (R2) is off. Customers cannot upload payment proof and QR images cannot be added until you enable R2 above, so Premium checkout stays unavailable."),
      ...d.methods.map((m, i) => methodCard(m, i, d)), addForm]));
  }
  await load();
  return box;
}
