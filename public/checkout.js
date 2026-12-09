// Checkout: instant browser estimate (Pyodide, with a plain-JS fallback) + Worker verification + reconfirmation.
// The Worker is the only authority on prices, stock, discounts and totals; the estimate is for responsiveness only.
import { state, api, h, money, toast, loading, errorPanel } from "./core.js";
import { qrPanel, clearPayUi } from "./qr.js";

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
    if best > 0: out.append({"label": label, "amountMinor": best})
    if loy > 0: out.append({"label": d.get("tierName", "Loyalty") + " tier " + str(pct) + "%", "amountMinor": loy})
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
  if (best > 0) out.push({ label, amountMinor: best });
  if (loy > 0) out.push({ label: `${d.tierName || "Loyalty"} tier ${pct}%`, amountMinor: loy });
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
export function mountCheckout(container, groups, onChange) {
  const group = "g" + crypto.randomUUID().replaceAll("-", "").slice(0, 20);
  const S = groups.map(g => ({ g, key: "k" + crypto.randomUUID().replaceAll("-", "").slice(0, 24), est: null, verified: null, changed: false, result: null, err: "", promo: "", promoMsg: "", promoOk: false }));
  const body = h("div", { class: "stack" });
  const needsReconfirm = () => S.some(s => s.changed);
  const allVerified = () => S.every(s => s.result || s.verified);

  function draw() {
    const open = S.filter(s => !s.result);
    body.replaceChildren(...S.map(s => {
      const q = s.verified || s.est, g = s.g;
      if (s.result) return h("div", { class: "panel" }, h("h2", {}, `${g.name} — order placed ✔`), h("p", {}, "Reference: ", h("b", {}, s.result.reference), s.result.replayed ? " (already placed)" : ""), h("p", {}, "Total: ", h("b", {}, money(s.result.totalMinor))),
        h("div", { class: "notice" }, h("b", {}, "How to pay"), h("p", { class: "small" }, s.result.paymentInstructions || "This shop has not added payment instructions yet. Contact the shop using the details on its profile.")),
        s.result.paymentQr && (s.qr ??= qrPanel({ orderId: s.result.orderId, qr: s.result.paymentQr, shopName: g.name })));   // built once and reused on redraw, so an opened QR stays open
      return h("div", { class: "panel" }, h("h2", {}, g.name),
        ...g.lines.map(l => h("div", { class: "row between" }, h("span", {}, `${l.qty} × ${l.name}`), h("span", {}, money(l.price * l.qty)))),
        q ? [h("div", { class: "row between" }, h("span", { class: "muted" }, "Subtotal"), h("span", {}, money(q.subtotal ?? q.subtotalMinor))),
          ...(q.breakdown || []).map(b => h("div", { class: "row between" }, h("span", { class: "muted" }, b.label), h("span", {}, "−" + money(b.amountMinor)))),
          h("div", { class: "row between" }, h("b", {}, s.verified ? "Verified total" : "Estimated total"), h("b", {}, money(q.total ?? q.totalMinor)))] : loading(),
        !s.result && h("form", { class: "promo-apply", onsubmit: async e => { e.preventDefault(); s.promo = e.currentTarget.promo.value.trim(); s.verified = null; draw(); await verify(s); draw(); } },
          h("input", { name: "promo", value: s.promo, placeholder: "Promo code (optional)", "aria-label": `Promo code for ${g.name}`, maxlength: "24", autocomplete: "off" }), h("button", { class: "button ghost sm", type: "submit" }, "Apply"),
          s.promoMsg && h("small", { class: s.promoOk ? "form-msg good" : "form-msg err", role: "status" }, s.promoMsg)),
        s.est && !s.verified && h("p", { class: "muted small" }, `Estimated instantly by ${s.est.engine}. Verifying with the shop…`),
        s.verified && s.changed && h("div", { class: "notice err", role: "alert" }, "The verified price is different from your estimate. Please check the updated total and confirm again."),
        !g.acceptingOrders && h("div", { class: "notice err" }, "This shop is not accepting orders right now."),
        s.err && h("div", { class: "notice err", role: "alert" }, s.err));
    }),
    open.length ? h("div", { class: "row" }, h("button", { class: "button", disabled: !allVerified() || open.some(s => !s.g.acceptingOrders) || undefined, onclick: place }, needsReconfirm() ? "Confirm updated total" : open.length > 1 ? `Confirm and place ${open.length} orders` : "Confirm and place order"),
      open.length > 1 && h("span", { class: "muted small" }, "Items from different shops become separate orders.")) : h("a", { class: "button", href: "/orders" }, "View my orders"));
  }

  async function verify(s) {
    const items = s.g.lines.map(l => ({ productId: l.productId, quantity: l.qty }));
    try {
      const q = await api("/api/orders/preview", { method: "POST", body: { shopId: s.g.shopId, items, ...(s.promo ? { promoCode: s.promo } : {}) } });
      s.promoOk = !!q.promo?.valid; s.promoMsg = q.promo ? (q.promo.valid ? `Code ${q.promo.code} applied.` : q.promo.message) : "";
      s.changed = !!s.est && !s.promoOk && q.totalMinor !== s.est.total; s.verified = q; s.err = "";
    } catch (e) { s.err = e.message; }
  }
  async function place(ev) {
    ev.target.disabled = true; let changedNow = false;
    for (const s of S.filter(x => !x.result)) {
      const items = s.g.lines.map(l => ({ productId: l.productId, quantity: l.qty }));
      try {
        const r = await api("/api/orders", { method: "POST", body: { shopId: s.g.shopId, items, ...(s.promoOk ? { promoCode: s.promo } : {}), idempotencyKey: s.key, checkoutGroup: group, expectedTotalMinor: s.verified.totalMinor ?? s.verified.total } });
        s.result = r; s.err = ""; cart.clearShop(s.g.uid); clearPayUi();   // a new order starts a fresh payment: forget the last opened QR view
      } catch (e) {
        if (e.status === 409 && e.message.includes("price changed")) { await verify(s); s.changed = true; changedNow = true; s.err = ""; }
        else if (e.status === 409 && /promo code/i.test(e.message)) { s.promoOk = false; s.promo = ""; s.promoMsg = e.message; await verify(s); s.changed = true; changedNow = true; s.err = ""; }
        else s.err = e.message;
      }
    }
    draw(); onChange?.(S);
    if (changedNow) toast("A price changed. Please review the updated total and confirm again.", true);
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
