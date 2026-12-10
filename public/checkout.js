// Checkout: instant browser estimate (Pyodide, with a plain-JS fallback) + Worker verification + reconfirmation.
// The Worker is the only authority on prices, stock, discounts and totals; the estimate is for responsiveness only.
import { state, api, h, money, toast, loading, errorPanel, go, priceLines } from "./core.js";
import { clearPayUi } from "./qr.js";

/* ---------- global cart (one entry per shop) ---------- */
const KEY = "sf_cart_v2";
export const cart = {
  get() { try { return JSON.parse(sessionStorage.getItem(KEY) || "{}"); } catch { return {}; } },
  set(c) { try { sessionStorage.setItem(KEY, JSON.stringify(c)); } catch { /* private mode */ } window.dispatchEvent(new Event("cartchange")); },
  count() { return Object.values(this.get()).reduce((a, s) => a + Object.values(s.items).reduce((x, q) => x + q, 0), 0); },
  clearShop(uid) { const c = this.get(); delete c[uid]; this.set(c); }
};

/* ---------- estimate engine ---------- */
const PYODIDE = "https://cdn.jsdelivr.net/pyodide/v0.26.4/full/";
const PY = `
import json
def estimate(payload):
    d = json.loads(payload)
    lines = d["lines"]
    sub = sum(l["price"] * l["qty"] for l in lines)
    best, label = 0, ""
    for x in d["discounts"]:
        if sub < x.get("minPurchaseMinor", 0):
            continue
        base = sum(l["price"] * l["qty"] for l in lines if l["productId"] == x.get("productId")) if x.get("productId") else sub
        if base <= 0:
            continue
        s = (base * x["amount"]) // 100 if x["kind"] == "percent" else min(x["amount"], base)
        if s > best:
            best, label = s, x.get("label") or "Discount"
    pct = d.get("loyaltyPercent", 0)
    loy = ((sub - best) * pct) // 100 if pct else 0
    disc = min(sub, best + loy)
    out = []
    if best > 0: out.append({"type": "discount", "label": label, "amountMinor": best})
    if loy > 0: out.append({"type": "loyalty", "label": d.get("tierName", "Loyalty") + " tier " + str(pct) + "%", "amountMinor": loy})
    return json.dumps({"subtotal": sub, "discount": disc, "total": sub - disc, "breakdown": out})
`;
export function jsEstimate(d) {   // identical rules, used when Pyodide cannot load
  const sub = d.lines.reduce((a, l) => a + l.price * l.qty, 0); let best = 0, label = "";
  for (const x of d.discounts) {
    if (sub < (x.minPurchaseMinor || 0)) continue;
    const base = x.productId ? d.lines.filter(l => l.productId === x.productId).reduce((a, l) => a + l.price * l.qty, 0) : sub;
    if (base <= 0) continue;
    const s = x.kind === "percent" ? Math.floor(base * x.amount / 100) : Math.min(x.amount, base);
    if (s > best) { best = s; label = x.label || "Discount"; }
  }
  const pct = d.loyaltyPercent || 0, loy = pct ? Math.floor((sub - best) * pct / 100) : 0, disc = Math.min(sub, best + loy), out = [];
  if (best > 0) out.push({ type: "discount", label, amountMinor: best });
  if (loy > 0) out.push({ type: "loyalty", label: `${d.tierName || "Loyalty"} tier ${pct}%`, amountMinor: loy });
  return { subtotal: sub, discount: disc, total: sub - disc, breakdown: out };
}
let pyReady = null;
function loadPyodide() {
  return pyReady ??= new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("Pyodide timed out")), 12000);
    const s = document.createElement("script"); s.src = PYODIDE + "pyodide.js"; s.crossOrigin = "anonymous";
    s.onload = async () => { try { const py = await window.loadPyodide({ indexURL: PYODIDE }); py.runPython(PY); clearTimeout(t); resolve(py); } catch (e) { reject(e); } };
    s.onerror = () => reject(new Error("Pyodide failed to load")); document.head.append(s);
  });
}
export async function estimate(input) {
  try { const py = await loadPyodide(); return { ...JSON.parse(py.globals.get("estimate")(JSON.stringify(input))), engine: "Python (Pyodide)" }; }
  catch { return { ...jsEstimate(input), engine: "your browser" }; }
}

/* ---------- add a shop's detail into a checkout group ---------- */
export function buildGroup(detail, items) {
  const byId = Object.fromEntries(detail.products.map(p => [p.id, p]));
  const lines = Object.entries(items).filter(([id]) => byId[id]).map(([productId, qty]) => ({ productId, name: byId[productId].name, price: byId[productId].priceMinor, qty }));
  const mine = detail.loyalty?.mine?.tier;
  return { shopId: detail.shopId, uid: detail.shop.uid, name: detail.shop.name, acceptingOrders: detail.shop.acceptingOrders, lines, discounts: detail.discounts, loyaltyPercent: mine?.benefitPercent || 0, tierName: mine?.name || "" };
}

/* ---------- the checkout panel ---------- */
// Discount rules, exactly as the Worker applies them (orders.ts withPromo / loyalty.ts computeQuote / promos.ts evaluate):
//  1. the best single automatic shop discount, then 2. the customer's loyalty tier % on what is left, then 3. ONE promo code on what is left after both.
//  A promo code is a single field: the Worker finds out by itself whether it is a shop code or a platform code, so there is one input.
//  Only one code can apply to an order (shop and platform codes never stack). The browser can estimate steps 1-2; step 3 always comes from the Worker's preview.
const norm = q => ({ subtotalMinor: q.subtotal ?? q.subtotalMinor ?? 0, discountMinor: q.discount ?? q.discountMinor ?? 0, totalMinor: q.total ?? q.totalMinor ?? 0, breakdown: q.breakdown || [] });
const PROMO_KIND = { shop: "Shop promo", platform: "Platform promo" };

/** What the customer could still unlock: the nearest automatic discount whose minimum spend has not been reached yet. */
function nextUnlock(g, subtotal) {
  let best = null;
  for (const d of g.discounts || []) {
    const min = d.minPurchaseMinor || 0;
    if (min <= subtotal) continue;
    if (d.productId && !g.lines.some(l => l.productId === d.productId)) continue;
    if (!best || min < best.min) best = { min, label: d.label || (d.kind === "percent" ? `${d.amount}% off` : "a discount") };
  }
  return best && { gap: best.min - subtotal, label: best.label };
}

export function mountCheckout(container, groups, onChange, onQuote) {
  const group = "g" + crypto.randomUUID().replaceAll("-", "").slice(0, 20);
  const S = groups.map(g => ({ g, key: "k" + crypto.randomUUID().replaceAll("-", "").slice(0, 24), est: null, verified: null, changed: false, result: null, err: "",
    promo: "", promoInfo: null, promoMsg: "", promoTone: "", draft: "", applying: false }));
  const body = h("div", { class: "stack" });
  const needsReconfirm = () => S.some(s => s.changed);
  const allVerified = () => S.every(s => s.result || s.verified);
  const busy = () => S.some(s => s.applying);

  function promoBox(s) {
    const info = s.promoInfo;
    return h("div", { class: "promo-box" },
      info && h("div", { class: "promo-applied", role: "group", "aria-label": "Applied promo code" },
        h("div", { class: "info" }, h("div", { class: "row" }, h("span", { class: "badge ok" }, PROMO_KIND[info.scope] || "Promo code"), h("b", { class: "promo-code" }, info.code)),
          h("small", { class: "muted" }, `You save ${money(info.savingMinor)}${info.label ? " · " + info.label : ""}`)),
        h("button", { class: "button ghost sm", type: "button", disabled: s.applying || undefined, "aria-label": `Remove promo code ${info.code}`, onclick: () => removePromo(s) }, "Remove")),
      h("form", { class: "promo-apply", onsubmit: e => { e.preventDefault(); applyPromo(s, s.draft); } },
        h("input", { name: "promo", value: s.draft, placeholder: info ? "Use a different code" : "Shop or platform promo code", "aria-label": `Promo code for ${s.g.name}`, maxlength: "24", autocomplete: "off", autocapitalize: "characters", spellcheck: "false", oninput: e => { s.draft = e.target.value; } }),
        h("button", { class: "button ghost sm", type: "submit", disabled: s.applying || undefined }, s.applying ? "Checking…" : info ? "Replace" : "Apply")),
      s.promoMsg && h("small", { class: "form-msg " + (s.promoTone === "good" ? "good" : s.promoTone === "err" ? "err" : ""), role: "status" }, s.promoMsg),
      h("small", { class: "muted" }, "One promo code per order: a shop code and a platform code cannot be combined. It comes off last, after shop and loyalty discounts."));
  }

  function draw() {
    const open = S.filter(s => !s.result);
    body.replaceChildren(...S.map(s => {
      const q = s.verified || s.est, g = s.g;
      // Payment details live on the order's own session page (/orders/<id>), never inline here.
      if (s.result) return h("div", { class: "panel" }, h("h2", {}, `${g.name} — order placed ✔`), h("p", {}, "Reference: ", h("b", {}, s.result.reference), s.result.replayed ? " (already placed)" : ""),
        ...priceLines({ subtotalMinor: s.result.subtotalMinor, discountMinor: s.result.discountMinor, breakdown: s.result.breakdown }),
        h("div", { class: "row between" }, h("b", {}, "Total"), h("b", {}, money(s.result.totalMinor))),
        h("a", { class: "button", href: `/orders/${s.result.orderId}` }, "Open order and pay"));
      const n = q && norm(q), unlock = n && nextUnlock(g, n.subtotalMinor);
      return h("div", { class: "panel" }, h("h2", {}, g.name),
        ...g.lines.map(l => h("div", { class: "row between" }, h("span", {}, `${l.qty} × ${l.name}`), h("span", {}, money(l.price * l.qty)))),
        g.tierName && g.loyaltyPercent > 0 && h("p", { class: "perk good" }, `Loyalty tier ${g.tierName}: ${g.loyaltyPercent}% off is applied automatically.`),
        unlock && h("p", { class: "perk" }, `Spend ${money(unlock.gap)} more to unlock ${unlock.label}.`),
        promoBox(s),
        n ? [...priceLines(n, { always: true }),
          h("div", { class: "row between" }, h("b", {}, s.verified ? "Verified total" : "Estimated total"), h("b", { class: "checkout-total" }, money(n.totalMinor)))] : loading(),
        s.est && !s.verified && h("p", { class: "muted small" }, `Estimated instantly by ${s.est.engine} (promo codes are confirmed by the shop's server). Verifying with the shop…`),
        s.verified && s.changed && h("div", { class: "notice err", role: "alert" }, "The verified price is different from your estimate. Please check the updated total and confirm again."),
        !g.acceptingOrders && h("div", { class: "notice err" }, "This shop is not accepting orders right now."),
        s.err && h("div", { class: "notice err", role: "alert" }, s.err));
    }),
    open.length ? h("div", { class: "row" }, h("button", { class: "button", disabled: !allVerified() || busy() || open.some(s => !s.g.acceptingOrders) || undefined, onclick: place }, needsReconfirm() ? "Confirm updated total" : open.length > 1 ? `Confirm and place ${open.length} orders` : "Confirm and place order"),
      open.length > 1 && h("span", { class: "muted small" }, "Items from different shops become separate orders.")) : h("a", { class: "button", href: "/orders" }, "View my orders"));
    onQuote?.(S);   // keeps the sticky "Review order" bar's total in step with what is shown here
  }

  const preview = (s, code) => api("/api/orders/preview", { method: "POST", body: { shopId: s.g.shopId, items: s.g.lines.map(l => ({ productId: l.productId, quantity: l.qty })), ...(code ? { promoCode: code } : {}) } });
  const setPromo = (s, p) => { s.promo = p.code; s.promoInfo = { code: p.code, scope: p.scope, label: p.label || "", savingMinor: p.savingMinor ?? 0 }; };
  const clearPromo = s => { s.promo = ""; s.promoInfo = null; };

  async function applyPromo(s, raw) {
    const code = String(raw || "").trim().toUpperCase();
    if (!code) { s.promoMsg = "Enter a promo code first."; s.promoTone = "err"; return draw(); }
    if (s.promoInfo && s.promoInfo.code === code) { s.promoMsg = `${code} is already applied.`; s.promoTone = ""; s.draft = ""; return draw(); }
    s.applying = true; s.promoMsg = ""; draw();
    try {
      const q = await preview(s, code), prev = s.promoInfo;
      if (q.promo?.valid) {
        setPromo(s, q.promo); s.verified = q; s.err = ""; s.draft = "";
        s.promoTone = "good";
        s.promoMsg = prev ? `${PROMO_KIND[q.promo.scope] || "Promo code"} ${q.promo.code} replaced ${prev.code}. Only one promo code can be used per order.` : `${PROMO_KIND[q.promo.scope] || "Promo code"} ${q.promo.code} applied. You save ${money(q.promo.savingMinor ?? 0)}.`;
      } else {
        // An invalid code never disturbs a code that already works: the earlier verified quote stays on screen.
        s.promoTone = "err"; s.promoMsg = q.promo?.message || "That promo code is not valid for this order.";
        if (prev) s.promoMsg += ` ${prev.code} is still applied.`; else s.verified = q;
      }
    } catch (e) { s.promoTone = "err"; s.promoMsg = e.message; }
    s.applying = false; draw();
  }
  async function removePromo(s) {
    const gone = s.promo; clearPromo(s); s.applying = true; s.promoMsg = ""; draw();
    await verify(s); s.applying = false;
    if (!s.err) { s.promoTone = ""; s.promoMsg = `Promo code ${gone} removed.`; }
    draw();
  }
  /** Re-reads the Worker's quote for the current cart and promo code. A code that stopped being valid is dropped with the Worker's own reason. */
  async function verify(s) {
    try {
      const q = await preview(s, s.promo);
      if (s.promo && q.promo && !q.promo.valid) { s.promoTone = "err"; s.promoMsg = `${q.promo.message} The code was removed.`; clearPromo(s); }
      else if (q.promo?.valid) setPromo(s, q.promo);
      s.changed = !!s.est && !s.promo && q.totalMinor !== s.est.total; s.verified = q; s.err = "";
    } catch (e) { s.err = e.message; }
  }
  async function place(ev) {
    ev.target.disabled = true; let changedNow = false;
    for (const s of S.filter(x => !x.result)) {
      const items = s.g.lines.map(l => ({ productId: l.productId, quantity: l.qty }));
      try {
        const r = await api("/api/orders", { method: "POST", body: { shopId: s.g.shopId, items, ...(s.promo ? { promoCode: s.promo } : {}), idempotencyKey: s.key, checkoutGroup: group, expectedTotalMinor: s.verified.totalMinor ?? s.verified.total } });
        s.result = r; s.err = ""; cart.clearShop(s.g.uid); clearPayUi();   // a new order starts a fresh payment: forget the last opened QR view
      } catch (e) {
        if (e.status === 409 && (e.data?.code === "PROMO_INVALID" || /promo code/i.test(e.message))) { clearPromo(s); s.promoTone = "err"; s.promoMsg = e.message; await verify(s); s.changed = true; changedNow = true; s.err = ""; }
        else if (e.status === 409 && (e.data?.code === "TOTAL_CHANGED" || e.message.includes("price changed"))) { await verify(s); s.changed = true; changedNow = true; s.err = ""; }
        else s.err = e.message;
      }
    }
    draw(); onChange?.(S);
    if (changedNow) toast("A price changed. Please review the updated total and confirm again.", true);
    // A single placed order opens its dedicated order session right away; several orders (multi-shop cart) each link to theirs above.
    else if (S.length === 1 && S[0].result?.orderId) go(`/orders/${S[0].result.orderId}`);
  }

  container.replaceChildren(body); draw();
  (async () => {
    for (const s of S) { s.est = await estimate({ lines: s.g.lines, discounts: s.g.discounts, loyaltyPercent: s.g.loyaltyPercent, tierName: s.g.tierName }); }
    draw();
    await Promise.all(S.map(verify)); draw();
  })();
}

/* ---------- /cart page ---------- */
export async function cartPage(show) {
  const c = cart.get(), uids = Object.keys(c);
  if (!uids.length) return show(h("div", { class: "section stack" }, h("h1", {}, "Your cart"), h("div", { class: "empty" }, "Your cart is empty."), h("a", { class: "button", href: "/" }, "Browse shops")));
  show(loading());
  const details = await Promise.all(uids.map(u => api("/api/marketplace/shops/" + u).then(d => ({ u, d })).catch(() => ({ u, d: null }))));
  const groups = []; const next = {};
  for (const { u, d } of details) { if (!d) continue; const g = buildGroup(d, c[u].items); if (g.lines.length) { groups.push(g); next[u] = { shopId: d.shopId, name: d.shop.name, items: Object.fromEntries(g.lines.map(l => [l.productId, l.qty])) }; } }
  cart.set(next);
  const holder = h("div", {});
  const edit = h("div", { class: "stack" }, groups.map(g => h("div", { class: "row between" }, h("span", {}, g.name), h("a", { href: `/shop/${g.uid}` }, "Edit items"))));
  show(h("div", { class: "section stack" }, h("h1", {}, "Checkout"), !state.me && h("div", { class: "notice" }, h("a", { href: "/login?next=/cart" }, "Log in"), " to place your order."), edit, holder));
  if (!groups.length) return show(h("div", { class: "section stack" }, h("h1", {}, "Your cart"), h("div", { class: "empty" }, "Items in your cart are no longer available."), h("a", { class: "button", href: "/" }, "Browse shops")));
  if (!state.me) return;
  mountCheckout(holder, groups);
}
