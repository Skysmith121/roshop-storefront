// /shop/<uid>/secure_checkout: review a selection and place it. Uses the existing endpoints only:
//   services  POST /api/orders/service/preview  and  POST /api/orders/service   (Robux via Plus, In-Game Gifting)
//   products  POST /api/orders/preview          and  POST /api/orders
// The Worker decides every price and discount. Each service (and the product cart) is its own order, with at most one promo code.
import { state, api, h, money, moneyWhole, toast, loading, errorPanel, go, nodesOnly, discountLines, logoEl } from "./core.js";
import { request, newKey } from "./services-api.js";
import { loadCheckoutSelection, clearSelection } from "./services-shop.js";
import { cart, buildGroup } from "./checkout.js";
import { clearPayUi } from "./qr.js";

const KINDS = {
  robux: { name: "Robux via Plus", subtitle: "Robux sent through Roblox Plus." },
  gifting: { name: "In-Game Gifting", subtitle: "Gamepasses and items gifted to your account." },
  products: { name: "Shop products", subtitle: "Items sold by this shop." },
};
const ICONS = {
  cart: ["M3 4h2l2.4 11h10.2L20 7H6.2", "M9 20h.01", "M17 20h.01"],
  percent: ["M19 5L5 19", "M7.5 8.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z", "M16.5 18.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z"],
  store: ["M4 10v10h16V10", "M3 10l2-6h14l2 6H3z", "M9 20v-5h6v5"],
  star: ["M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"],
  tag: ["M3 12V4h8l10 10-8 8z", "M7.5 8h.01"],
  info: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M12 11v6", "M12 7.5h.01"],
  user: ["M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M4.5 21a7.5 7.5 0 0 1 15 0"],
  shield: ["M12 3l7 3v5c0 5-3.2 8.3-7 10-3.8-1.7-7-5-7-10V6z", "M9 12l2 2 4-4"],
  bolt: ["M13 2L5 14h6l-1 8 8-12h-6z"],
  list: ["M6 3h12v18H6z", "M9 8h6", "M9 12h6", "M9 16h4"],
  check: ["M5 12.5l4.2 4.2L19 7"],
  gift: ["M4 11h16v9H4z", "M3 8h18v3H3z", "M12 8v12", "M12 8C10 4 6.5 4.5 7.3 6.6c.4 1 2.4 1.4 4.7 1.4z", "M12 8c2-4 5.5-3.5 4.7-1.4-.4 1-2.4 1.4-4.7 1.4z"],
  chevron: ["M6 15l6-6 6 6"],
  back: ["M19 12H5", "M11 6l-6 6 6 6"],
  next: ["M5 12h14", "M13 6l6 6-6 6"],
};
function icon(name, cls = "") {
  const NS = "http://www.w3.org/2000/svg", s = document.createElementNS(NS, "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", focusable: "false", class: "co-i " + cls })) s.setAttribute(k, v);
  for (const d of ICONS[name]) { const p = document.createElementNS(NS, "path"); p.setAttribute("d", d); s.append(p); }
  return s;
}
const fill = (el, ...kids) => el.replaceChildren(...nodesOnly(kids));
const keys = new Map();   // one idempotency key per distinct selection, so a retry replays the same order
const keyFor = (sig, make) => keys.get(sig) ?? keys.set(sig, make()).get(sig);
const productKey = () => "k" + crypto.randomUUID().replaceAll("-", "").slice(0, 24);

export async function secureCheckoutPage(show, uid) {
  const path = location.pathname, here = () => location.pathname === path;
  let r;
  try { r = await api("/api/marketplace/shops/" + uid); } catch (e) { if (e.status === 404) { go(`/shop/${uid}`, true); return; } throw e; }
  let services = await loadCheckoutSelection(uid);
  if (!here()) return;
  const shop = r.shop;
  document.title = `Checkout — ${shop.name}`;

  const orders = {};
  const productOrder = () => {
    const entry = cart.get()[uid];
    if (!entry) return null;
    const g = buildGroup(r, entry.items);
    if (!g.lines.length) return null;
    return {
      body: { shopId: g.shopId, items: g.lines.map(l => ({ productId: l.productId, quantity: l.qty })) },
      lines: g.lines.map(l => ({ name: l.qty > 1 ? `${l.qty} × ${l.name}` : l.name, detail: "Product", totalMinor: l.price * l.qty })),
      totalMinor: g.lines.reduce((a, l) => a + l.price * l.qty, 0),
    };
  };
  const adopt = () => {
    for (const [kind, data] of Object.entries({ robux: services.robux, gifting: services.gifting, products: productOrder() })) {
      if (!data) { delete orders[kind]; continue; }
      const old = orders[kind];
      orders[kind] = { code: null, scope: null, drafts: {}, msg: {}, ...old, kind, data, quote: null, quoteErr: "", err: "", busy: false };
    }
  };
  adopt();
  if (!Object.keys(orders).length) {
    if (services.dropped) toast("Your selection is no longer available. Please choose again.", true);
    go(`/shop/${uid}`, true); return;   // nothing to check out
  }

  const back = () => h("a", { class: "co-back", href: `/shop/${uid}` }, icon("back"), "Back");
  const shopMark = () => h("div", { class: "co-shop" }, logoEl(shop), h("div", {}, h("b", {}, shop.name, shop.verified && h("img", { class: "trust-icon", src: "/partner/verified.svg", alt: " (Verified)" })), h("span", {}, shop.verified ? "Verified shop" : "RoShop shop")));
  const header = () => h("header", { class: "co-card co-top" }, icon("cart", "co-top-icon"), h("div", { class: "co-top-text" }, h("h1", {}, "Checkout"), h("p", {}, "Review your order and complete the purchase")), shopMark());

  if (!state.me) {
    return show(h("div", { class: "co" }, header(), h("div", { class: "co-card" }, h("h2", {}, "Log in to place your order"), h("p", { class: "muted" }, "Your selection is saved in this tab."),
      h("div", { class: "row" }, h("a", { class: "button", href: "/login?next=" + encodeURIComponent(path) }, "Log in"), h("a", { class: "button ghost", href: "/register?next=" + encodeURIComponent(path) }, "Create account"))), back()));
  }

  let active = Object.keys(orders)[0], open = true, placing = false;
  const rcp = { mode: "saved", typed: "", saved: undefined, err: "" };   // saved: undefined = loading, null = none
  const tabs = h("div", { class: "co-tabs" }), context = h("div"), promos = h("div"), account = h("div"), summary = h("div"), thanks = h("div"), action = h("div", { class: "co-action" });
  const cur = () => orders[active];
  const blocked = () => r.isOwner ? "You cannot place orders in your own shop." : !shop.acceptingOrders || !services.acceptingOrders ? "This shop is not accepting orders right now." : "";
  const needsRecipient = () => active !== "products";

  /* ---- quotes ---- */
  const preview = (o, code, scope) => o.kind === "products"
    ? api("/api/orders/preview", { method: "POST", body: { ...o.data.body, ...(code ? { promoCode: code } : {}) } })
        .then(q => ({ ...q, promoError: q.promo && !q.promo.valid ? q.promo.message : q.promo && scope && q.promo.scope !== scope ? `That is a ${q.promo.scope} promo code. Enter it under ${q.promo.scope === "shop" ? "Shop" : "RoShop Platform"} Promo Code.` : null }))
    : request("/api/orders/service/preview", { method: "POST", body: { shopUid: uid, ...o.data.body, promoCode: code || undefined, promoScope: scope || undefined } });

  /** Re-reads the Worker's quote with the applied code; a code that stopped being valid is dropped with the Worker's reason. */
  async function verify(o) {
    o.quote = null; o.quoteErr = ""; draw();
    try {
      let q = await preview(o, o.code, o.scope);
      if (o.code && q.promoError) {
        o.msg = { [o.scope]: { err: true, text: `${q.promoError} The code was removed.` } };
        o.code = o.scope = null;
        q = await preview(o);
      }
      o.quote = q;
    } catch (e) { o.quoteErr = e.message; }
    draw();
  }

  async function apply(o, scope) {
    if (o.busy || placing || (!o.quote && !o.quoteErr)) return;
    const code = String(o.drafts[scope] || "").trim().toUpperCase();
    if (!code) { o.msg = { [scope]: { err: true, text: "Enter a promo code first." } }; return drawPromos(); }
    o.busy = true; o.msg = {}; draw();
    const prev = o.code;
    try {
      const q = await preview(o, code, scope);
      if (q.promoError) o.msg = { [scope]: { err: true, text: q.promoError + (prev ? ` ${prev} is still applied.` : "") } };
      else if (!q.breakdown.some(b => b.type === "promo")) o.msg = { [scope]: { err: true, text: "That promo code does not reduce this order." } };
      else {
        o.code = code; o.scope = scope; o.quote = q; o.quoteErr = ""; o.drafts = {};
        o.msg = { [scope]: { text: prev && prev !== code ? `${code} applied. It replaced ${prev}.` : `${code} applied.` } };
      }
    } catch (e) { o.msg = { [scope]: { err: true, text: e.message } }; }
    o.busy = false; draw();
  }
  function remove(o) {
    const gone = o.code, scope = o.scope;
    o.code = o.scope = null; o.msg = { [scope]: { text: `${gone} removed.` } };
    verify(o);
  }

  /* ---- placing ---- */
  async function place() {
    const o = cur(), q = o.quote;
    if (placing || !q || o.busy || blocked()) return;
    rcp.err = ""; o.err = "";
    let name = "";
    if (needsRecipient()) {
      if (rcp.mode === "typed") {
        name = rcp.typed.trim();
        if (!/^[A-Za-z0-9_]{1,45}$/.test(name)) { rcp.err = "Enter up to 45 letters, numbers or underscores."; drawAccount(); account.querySelector(".co-typed")?.focus(); return; }
      } else if (!rcp.saved) { rcp.err = "Choose the Roblox account that will receive this purchase."; return drawAccount(); }
    }
    placing = true; draw();
    try {
      const sig = JSON.stringify([uid, o.data.body, o.data.totalMinor]);
      let res;
      if (o.kind === "products") {
        res = await api("/api/orders", { method: "POST", body: { ...o.data.body, ...(o.code ? { promoCode: o.code } : {}), idempotencyKey: keyFor(sig, productKey), checkoutGroup: keyFor(sig + "g", productKey), expectedTotalMinor: q.totalMinor } });
        cart.clearShop(uid);
      } else {
        res = await request("/api/orders/service", { method: "POST", body: { shopUid: uid, ...o.data.body, ...o.data.extra, idempotencyKey: keyFor(sig, newKey), expectedPriceMinor: o.data.totalMinor, expectedTotalMinor: q.totalMinor,
          ...(name ? { recipientUsername: name } : {}), ...(o.code ? { promoCode: o.code, promoScope: o.scope } : {}) } });
        clearSelection(uid, o.kind);
      }
      keys.delete(sig); keys.delete(sig + "g"); clearPayUi();
      if (res.notice) toast(res.notice);
      go(`/orders/${res.orderId}`);   // payment, chat and delivery continue on the existing order session page
      return;
    } catch (e) {
      const changed = e.status === 409 && (["TIER_CHANGED", "TOTAL_CHANGED", "TIER_UNAVAILABLE", "ITEM_UNAVAILABLE", "OUT_OF_STOCK", "EXPERIENCE_UNAVAILABLE", "PROMO_INVALID"].includes(e.data?.code) || /price changed|promo code|stock|available/i.test(e.message));
      if (!changed) o.err = e.message;
      else {
        toast(e.message, true);
        try {
          // Re-read the shop and catalog, then price again. The buyer confirms the new total with a second press.
          r = await api("/api/marketplace/shops/" + uid);
          services = await loadCheckoutSelection(uid);
          if (!here()) return;
          adopt();
          if (!Object.keys(orders).length) return go(`/shop/${uid}`, true);
          if (!orders[active]) active = Object.keys(orders)[0];
          orders[active].err = `${e.message} Please check the order and confirm again.`;
          await Promise.all(Object.values(orders).map(verify));
        } catch (err) { o.err = err.message; }
      }
    } finally { placing = false; if (here()) draw(); }
  }

  /* ---- sections ---- */
  function drawTabs() {
    const kinds = Object.keys(orders);
    fill(tabs, kinds.length > 1 && h("p", { class: "muted small" }, `Your selection makes ${kinds.length} separate orders. Review and place each one.`),
      kinds.length > 1 && h("div", { class: "co-tablist", role: "group", "aria-label": "Order to review" }, kinds.map(k =>
        h("button", { type: "button", class: "co-tab", "aria-pressed": String(k === active), disabled: placing, onclick: () => { active = k; draw(); tabs.querySelector("[aria-pressed=true]")?.focus(); } }, KINDS[k].name))));
  }
  function drawContext() {
    const k = KINDS[active], o = cur();
    fill(context, h("section", { class: "co-card co-context" }, logoEl(shop), h("div", {},
      h("span", { class: "co-pill" }, `Roblox • ${k.name}`), h("h2", {}, shop.name),
      h("p", { class: "muted" }, o.data.gameTitle ? `Gifting in ${o.data.gameTitle}` : k.subtitle))));
  }
  function promoPanel(o, scope, title, sub, glyph, placeholder) {
    const on = o.scope === scope, msg = o.msg[scope], id = "co-code-" + scope;
    return h("div", { class: "co-promo " + scope + (on ? " on" : "") },
      h("div", { class: "co-head" }, icon(glyph, "co-promo-icon"), h("div", {}, h("h3", {}, h("label", { for: id }, title)), h("p", {}, sub))),
      h("div", { class: "co-code" },
        h("div", { class: "co-input" }, icon("tag"), h("input", { id, value: on ? o.code : o.drafts[scope] ?? "", disabled: on || o.busy, placeholder, maxlength: "24", autocomplete: "off", autocapitalize: "characters", spellcheck: "false",
          oninput: e => { o.drafts[scope] = e.target.value; }, onkeydown: e => { if (e.key === "Enter") { e.preventDefault(); apply(o, scope); } } })),
        h("button", { type: "button", class: "co-apply", disabled: o.busy || placing || (!o.quote && !o.quoteErr), onclick: () => on ? remove(o) : apply(o, scope) }, on ? "Remove" : "Apply")),
      msg && h("p", { class: "co-msg " + (msg.err ? "err" : "good"), role: "status" }, msg.text));
  }
  function drawPromos() {
    const o = cur();
    fill(promos, h("section", { class: "co-card" },
      h("button", { type: "button", class: "co-head co-toggle", "aria-expanded": String(open), "aria-controls": "co-promos", onclick: () => { open = !open; drawPromos(); promos.querySelector(".co-toggle").focus(); } },
        icon("percent", "co-badge"), h("span", {}, h("b", {}, "Discounts & Promotions"), h("small", {}, "Have a code? Apply it here to get a discount.")), icon("chevron", "co-chev")),
      h("div", { id: "co-promos", class: "co-stack", hidden: !open },
        promoPanel(o, "shop", "Shop Promo Code", "A code from this shop.", "store", "Enter shop promo code..."),
        promoPanel(o, "platform", "RoShop Platform Promo Code", "A code from RoShop campaigns, partners or giveaways.", "star", "Enter platform promo code..."),
        h("p", { class: "co-info" }, icon("info"), "Only one promo code can be active per order. Applying another will replace the previous one."))));
  }
  function drawAccount() {
    account.hidden = !needsRecipient();
    const u = rcp.saved, avatar = url => url ? h("img", { class: "co-avatar", src: url, alt: "", referrerpolicy: "no-referrer" }) : h("span", { class: "co-avatar" }, icon("user"));
    const option = (mode, disabled, ...kids) => h("label", { class: "co-option" + (rcp.mode === mode ? " on" : "") },
      h("input", { type: "radio", id: "co-rcp-" + mode, name: "co-rcp", value: mode, checked: rcp.mode === mode, disabled, onchange: () => { rcp.mode = mode; rcp.err = ""; drawAccount(); account.querySelector(mode === "typed" ? ".co-typed" : "input[value=saved]")?.focus(); } }), ...kids);
    fill(account, h("section", { class: "co-card" },
      h("div", { class: "co-head" }, icon("user", "co-head-icon"), h("div", {}, h("h2", {}, "Account Selection"), h("p", {}, "Choose which Roblox account will receive this purchase."))),
      option("saved", !u, avatar(u?.profile?.avatarUrl), h("span", { class: "co-who" }, h("small", {}, "My saved username:"), h("b", {}, u === undefined ? "Checking your account…" : u ? u.username : "No saved username yet")),
        u && h("span", { class: "co-pill" + (u.status === "not_found" ? " warn" : "") }, u.status === "not_found" ? "Not found on Roblox" : "Saved Account ✓")),
      u === null && h("p", { class: "muted small" }, h("a", { href: "/account" }, "Save your Roblox username in your account"), " or enter one below."),
      option("typed", false, avatar(null), h("span", { class: "co-who" }, h("b", {}, "Another Roblox username"), h("span", {}, "Enter a different username if needed."))),
      rcp.mode === "typed" && h("div", { class: "field" }, h("input", { id: "co-typed", class: "co-typed", value: rcp.typed, maxlength: "45", autocomplete: "off", autocapitalize: "none", autocorrect: "off", spellcheck: "false", placeholder: "RobloxUsername", "aria-label": "Recipient Roblox username", oninput: e => { rcp.typed = e.target.value; } }),
        h("small", { class: "muted" }, "We look this name up on Roblox when you place the order.")),
      rcp.err && h("p", { class: "co-msg err", role: "alert" }, rcp.err)));
  }
  function drawSummary() {
    const o = cur(), q = o.quote, subtotal = q?.subtotalMinor ?? o.data.totalMinor;
    const fmt = o.kind === "gifting" ? moneyWhole : money;   // gamepass prices are whole pesos
    const saving = q ? subtotal - q.totalMinor : 0;
    const off = discountLines(q?.breakdown, saving).map(l => {
      const title = l.type === "promo" ? (l.title === "Platform Promo" ? "Platform Discount" : "Shop Discount") : l.title;
      return h("div", { class: "co-row co-off" }, h("span", {}, title, l.detail && h("small", {}, `(${l.detail})`)), h("b", {}, "-" + fmt(l.amountMinor)));
    });
    fill(summary, h("section", { class: "co-card" },
      h("div", { class: "co-head co-rule" }, icon("list", "co-head-icon"), h("h2", {}, "Order Summary")),
      h("ul", { class: "co-lines co-rule" }, o.data.lines.map(l => h("li", {},
        l.iconUrl ? h("img", { class: "co-thumb", src: l.iconUrl, alt: "" }) : logoEl(shop),
        h("div", {}, h("b", {}, l.name), h("span", {}, l.detail)), h("b", { class: "co-price" }, fmt(l.totalMinor))))),
      h("div", { class: "co-stack co-rule" }, h("div", { class: "co-row" }, h("span", {}, "Subtotal"), h("b", {}, fmt(subtotal))), ...off),
      h("div", { class: "co-row co-total", "aria-live": "polite" }, h("span", {}, o.data.estimate ? "Estimated total" : "Total"), h("b", {}, q ? fmt(q.totalMinor) : "…")),
      !q && !o.quoteErr && loading(),
      o.quoteErr && h("div", { class: "notice err", role: "alert" }, o.quoteErr, " ", h("button", { type: "button", class: "button sm ghost", onclick: () => verify(o) }, "Try again")),
      o.data.estimate && h("p", { class: "muted small" }, "The shop confirms your final price after you place the order. You will not be asked to pay before that."),
      saving > 0 && h("div", { class: "co-saving", role: "status" }, icon("check"), h("p", {}, o.code ? `You're saving ${fmt(saving)} with your promo code!` : `You're saving ${fmt(saving)} on this order!`))));
  }
  function drawAction() {
    const o = cur(), why = blocked();
    fill(action, why && h("div", { class: "notice err" }, why), services.dropped && h("div", { class: "notice warn" }, "Something you picked is no longer available and was removed."),
      o.err && h("div", { class: "notice err", role: "alert" }, o.err),
      h("button", { type: "button", class: "co-cta", disabled: placing || o.busy || !o.quote || !!why || (needsRecipient() && rcp.mode === "saved" && rcp.saved === undefined), onclick: place }, icon("cart"), placing ? "Placing order…" : "Confirm and Place Order", !placing && icon("next")));
  }
  /* A quote can arrive while the buyer is typing: keep the focused field and its cursor across the redraw. */
  function keepFocus(fn) {
    const a = document.activeElement, id = a?.id, from = a?.selectionStart, to = a?.selectionEnd;
    fn();
    const next = id && !a.isConnected && document.getElementById(id);
    if (next && !next.disabled) { next.focus({ preventScroll: true }); if (from != null && next.type === "text") next.setSelectionRange(from, to); }
  }
  function draw() { if (here()) keepFocus(() => { drawTabs(); drawContext(); drawPromos(); drawAccount(); drawSummary(); drawAction(); }); }

  fill(thanks, h("section", { class: "co-card co-thanks" }, icon("gift"), h("p", {}, h("b", {}, `Thanks for shopping at ${shop.name}!`)), h("p", { class: "muted small" }, "Enjoy your purchase!")));
  const trust = (glyph, title, text) => h("div", { class: "co-trust-item " + glyph }, icon(glyph), h("div", {}, h("b", {}, title), h("span", {}, text)));
  show(h("div", { class: "co" }, header(), tabs,
    h("div", { class: "co-grid" },
      h("div", { class: "co-main co-stack" }, context, promos, account),
      h("div", { class: "co-side co-stack" }, summary, thanks, action),
      h("div", { class: "co-foot co-stack" }, h("div", { class: "co-card co-trust" }, trust("shield", "Secure & Safe", "We never ask for your Roblox password."), trust("bolt", "Fast Delivery", "The shop is notified as soon as you order.")), back()))));
  draw();

  api("/api/account/roblox").then(x => { rcp.saved = x.username ?? null; }, () => { rcp.saved = null; })
    .then(() => { if (!rcp.saved && rcp.mode === "saved") rcp.mode = "typed"; if (here()) keepFocus(() => { drawAccount(); drawAction(); }); });
  Object.values(orders).forEach(verify);
}
