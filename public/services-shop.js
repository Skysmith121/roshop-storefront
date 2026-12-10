// Public shop page: Robux via Plus amounts, In-Game Gifting games as collapsible sections, and the service checkout.
// Reads the existing public endpoints (GET /api/marketplace/shops/:uid/services/robux-plus and .../in-game-gifting) and places orders with
// POST /api/orders/service. The Worker decides every price and checks stock, so what is shown here is only what the customer saw.
// Product carts are not touched: the shop page asks this module for its count and total and adds them to the sticky bar.
import { h, money, toast, offeringBadge, nodesOnly, go } from "./core.js";
import { request, newKey, rbx } from "./services-api.js";
import { qrPanel, clearPayUi } from "./qr.js";

const MAX_QTY = 99;            // same limits as the Worker (checkout-input.ts)
const MAX_LINES = 10;
const STORE = "sf_svc_v1";     // this browser tab only, one entry per shop

const fill = (el, ...kids) => el.replaceChildren(...nodesOnly(kids));   // never prints null / false as text
const readStore = () => { try { return JSON.parse(sessionStorage.getItem(STORE) || "{}"); } catch { return {}; } };
const writeStore = v => { try { sessionStorage.setItem(STORE, JSON.stringify(v)); } catch { /* private mode: the selection just won't survive a reload */ } };

/**
 * Loads both service catalogs for a shop and returns a controller for the shop page.
 *   node            the sections to place on the page (null when the shop offers neither service)
 *   count()         number of selected units (one Robux amount counts as 1)
 *   subtotalMinor() sum of the selected prices (gifting prices are the shop's estimates)
 *   isEstimate()    true while the total includes a price staff will still confirm
 *   mountPanels(el) puts the checkout panels for the current selection into el and keeps them in step with later changes
 */
export async function loadShopServices({ uid, shopName, acceptingOrders, isOwner, onChange }) {
  const get = path => request(path).catch(() => null);
  let [rbxRes, giftRes] = await Promise.all([get(`/api/marketplace/shops/${uid}/services/robux-plus`), get(`/api/marketplace/shops/${uid}/services/in-game-gifting`)]);
  let robux = null, gift = null, open = !!acceptingOrders;
  const adopt = (rr, gr) => {
    robux = rr?.enabled && rr.tiers?.length ? rr : null;
    gift = gr?.enabled && gr.experiences?.length ? gr : null;
    open = !!(rr?.acceptingOrders ?? gr?.acceptingOrders ?? acceptingOrders);
  };
  adopt(rbxRes, giftRes);

  const sel = { tierId: null, expId: null, items: {} };
  const passes = {};                                   // game id -> live gamepasses
  const codes = { robux: {}, gifting: {} }, quotes = {};
  const loadPasses = (expId, force) => {
    if (passes[expId] && !force && !passes[expId].error) return passes[expId].wait;
    const p = passes[expId] = { list: [], error: "", loading: true };
    return p.wait = request(`/api/marketplace/shops/${uid}/experiences/${expId}/gamepasses`)
      .then(r => { p.list = r.items; }, e => { p.error = e.message; }).finally(() => { p.loading = false; });
  };
  const itemsOf = e => [...e.items, ...(passes[e.id]?.list ?? [])];
  const canOrder = () => open && !isOwner;
  const tierOf = id => robux?.tiers.find(t => t.id === id) ?? null;
  const expOf = id => gift?.experiences.find(e => e.id === id) ?? null;
  const itemOf = id => { for (const e of gift?.experiences ?? []) { const it = itemsOf(e).find(i => i.id === id); if (it) return { it, exp: e }; } return null; };
  const orderable = it => it.estimatedPriceMinor != null && it.estimatedPriceMinor > 0;

  /* ---- selection (kept per shop for this tab) ---- */
  const persist = () => {
    const all = readStore();
    if (sel.tierId || Object.keys(sel.items).length) all[uid] = { tierId: sel.tierId, expId: sel.expId, items: sel.items }; else delete all[uid];
    writeStore(all);
  };
  const prune = () => {   // drop anything the shop no longer offers
    if (sel.tierId && !tierOf(sel.tierId)?.inStock) sel.tierId = null;
    const exp = expOf(sel.expId);
    for (const id of Object.keys(sel.items)) { const f = itemOf(id); if (!exp || !f || f.exp.id !== exp.id || !orderable(f.it)) delete sel.items[id]; }
    if (!Object.keys(sel.items).length) sel.expId = null;
  };
  { const saved = readStore()[uid]; if (saved) { if (Object.keys(saved.items || {}).some(k => k.startsWith("gp:"))) await loadPasses(saved.expId); sel.tierId = typeof saved.tierId === "string" ? saved.tierId : null; sel.expId = typeof saved.expId === "string" ? saved.expId : null; for (const [id, q] of Object.entries(saved.items || {})) if (Number.isSafeInteger(q) && q > 0) sel.items[id] = Math.min(q, MAX_QTY); prune(); persist(); } }

  const giftCount = () => Object.values(sel.items).reduce((a, q) => a + q, 0);
  const giftTotal = () => Object.entries(sel.items).reduce((a, [id, q]) => a + (itemOf(id)?.it.estimatedPriceMinor ?? 0) * q, 0);
  const count = () => (sel.tierId ? 1 : 0) + giftCount();
  const rawOf = k => k === "robux" ? tierOf(sel.tierId)?.priceMinor ?? 0 : giftTotal();
  const subtotalMinor = () => ["robux", "gifting"].reduce((a, k) => a + (quotes[k]?.sig === sigOf(k) ? quotes[k].totalMinor : rawOf(k)), 0);   // after discounts
  const selectionBody = k => k === "robux" ? { shopUid: uid, service: "robux_plus", tierId: sel.tierId } : { shopUid: uid, service: "in_game_gifting", items: Object.entries(sel.items).map(([itemId, quantity]) => ({ itemId, quantity })) };
  const sigOf = k => JSON.stringify([selectionBody(k), rawOf(k), codes[k].code, codes[k].scope]);
  const pending = {};
  async function refreshQuote(k) {
    if (!canOrder() || !rawOf(k)) return;
    const sig = sigOf(k);
    if (pending[k] === sig) return;
    pending[k] = sig;
    try {
      const r = await request("/api/orders/service/preview", { method: "POST", body: { ...selectionBody(k), promoCode: codes[k].code, promoScope: codes[k].scope } });
      if (sig !== sigOf(k)) return;
      codes[k].error = r.promoError || "";
      if (r.promoError) { codes[k].code = codes[k].scope = undefined; }
      quotes[k] = { ...r, sig: sigOf(k) };
    } catch (e) { codes[k].error = e.status === 401 ? "Sign in to see discounts and apply codes." : e.message; }
    finally { if (pending[k] === sig) delete pending[k]; }
    for (const p of panels) p.draw();
    onChange?.();
  }
  const isEstimate = () => giftCount() > 0 && gift?.pricingMode === "staff_confirmed";

  const panels = new Set();
  // Checkout panels follow the selection once the buyer has pressed "Review order" (see mountPanels below).
  let host = null, shown = [];   // shown: [{ kind, p }] in display order
  const wanted = kind => kind === "robux" ? !!tierOf(sel.tierId) : giftCount() > 0;
  function syncPanels() {
    if (!host) return;
    if (!host.isConnected) { host = null; shown = []; panels.clear(); return; }   // the buyer left the page
    const before = shown.map(e => e.p);
    // A panel that already placed its order stays on screen (it holds the reference and payment details); the others follow the selection.
    shown = shown.filter(e => e.p.st.result || wanted(e.kind));
    for (const kind of ["robux", "gifting"]) {
      if (wanted(kind) && !shown.some(e => e.kind === kind && !e.p.st.result)) { const p = orderPanel(kind); panels.add(p); shown.push({ kind, p }); }
    }
    for (const p of before) if (!shown.some(e => e.p === p)) panels.delete(p);
    const after = shown.map(e => e.p);
    if (after.length !== before.length || after.some((p, i) => p !== before[i])) host.replaceChildren(...after.map(p => p.el));
  }
  const changed = () => { refreshQuote("robux"); refreshQuote("gifting"); persist(); syncAll(); syncPanels(); for (const p of panels) { if (p.el.isConnected) p.draw(); else panels.delete(p); } onChange?.(); };

  /* ---- Robux via Plus ---- */
  // One unified price list. A service order holds exactly one tier (checkout-input.ts), so a line is 0 or 1 and choosing another line moves the choice.
  const tierCtl = {};      // tier id -> { li, q, minus, plus }
  const stockText = t => t.inStock && robux.showStock === false ? null : !t.inStock ? h("span", { class: "svc-stock bad" }, "Out of stock") : t.lowStock ? h("span", { class: "svc-stock warn" }, "Low stock") : h("span", { class: "svc-stock ok" }, "In stock");
  const syncTier = id => {
    const c = tierCtl[id]; if (!c) return;
    const on = sel.tierId === id;
    c.q.textContent = on ? 1 : 0;
    c.li.classList.toggle("on", on);
    c.minus.setAttribute("aria-disabled", String(!on));
    c.plus.setAttribute("aria-disabled", String(on || !canOrder() || !tierOf(id)?.inStock));
  };
  function bumpTier(id, d) {
    if (d < 0) { if (sel.tierId !== id) return; sel.tierId = null; }
    else {
      if (!canOrder() || !tierOf(id)?.inStock) return;
      if (sel.tierId === id) { toast("One Robux package per order. Place this one first to order more."); return; }
      sel.tierId = id;
    }
    changed();
  }
  function tierEl(t) {
    const stock = stockText(t);
    const what = rbx(t.robuxAmount) + " Robux";
    const q = h("span", { "aria-live": "polite" }, 0);
    const minus = h("button", { type: "button", "aria-label": "Remove " + what, onclick: () => { bumpTier(t.id, -1); plus.focus(); } }, "−");   // minus hides at 0, so focus moves to plus
    const plus = h("button", { type: "button", "aria-label": "Add " + what, onclick: () => bumpTier(t.id, 1) }, "+");
    const li = h("li", { class: "svc-line" },
      h("div", { class: "svc-pack" }, h("p", { class: "svc-amount" }, h("b", {}, rbx(t.robuxAmount)), " Robux"), stock),
      h("b", { class: "svc-price" }, money(t.priceMinor)),
      h("div", { class: "qty", role: "group", "aria-label": "Quantity of " + what }, minus, q, plus));
    tierCtl[t.id] = { li, q, minus, plus };
    return li;
  }
  function robuxSection() {
    for (const k of Object.keys(tierCtl)) delete tierCtl[k];
    const names = new Set(robux.tiers.map(t => t.label)), title = names.size === 1 ? [...names][0] : "Robux via Plus";
    return h("section", { class: "svc-block", "aria-labelledby": "svc-rbx-h" },
      robux.note && h("p", { class: "muted" }, robux.note),
      h("div", { class: "svc-pricelist" },
        h("div", { class: "svc-head" }, h("h2", { id: "svc-rbx-h" }, title), title !== "Robux via Plus" && offeringBadge("Robux via Plus")),
        h("ul", {}, robux.tiers.map(tierEl)),
        h("p", { class: "muted small" }, "One package per order.")));
  }

  /* ---- In-Game Gifting: one collapsible section per game ---- */
  const ctl = {};          // item id -> { q, minus, plus }
  const heads = {};        // game id -> { count badge element }
  const syncCtl = id => {
    const c = ctl[id]; if (!c) return;
    const n = sel.items[id] || 0, f = itemOf(id), blocked = !canOrder() || !f || !orderable(f.it);
    c.q.textContent = n;
    c.minus.setAttribute("aria-disabled", String(n <= 0));
    c.plus.setAttribute("aria-disabled", String(blocked || n >= (f?.it.live ? 1 : MAX_QTY)));
  };
  const syncHeads = () => {
    for (const e of gift?.experiences ?? []) {
      const el = heads[e.id]; if (!el) continue;
      const n = itemsOf(e).reduce((a, i) => a + (sel.items[i.id] || 0), 0);
      el.textContent = n ? `${n} selected` : ""; el.hidden = !n;
    }
  };
  const syncAll = () => {
    for (const id of Object.keys(ctl)) syncCtl(id);
    for (const id of Object.keys(tierCtl)) syncTier(id);
    syncHeads();
  };
  function bump(it, exp, d) {
    const n = sel.items[it.id] || 0;
    if (d > 0) {
      if (!canOrder() || !orderable(it)) return;
      if (sel.expId && sel.expId !== exp.id && Object.keys(sel.items).length) { toast(`Your selection is from ${expOf(sel.expId)?.title ?? "another game"}. Gift items from one game per order: place or clear that order first.`, true); return; }
      if (!n && Object.keys(sel.items).length >= MAX_LINES) { toast(`You can gift up to ${MAX_LINES} different items per order.`, true); return; }
    }
    const next = Math.max(0, Math.min(it.live ? 1 : MAX_QTY, n + d));
    if (next === n) return;
    if (next) { sel.items[it.id] = next; sel.expId = exp.id; } else { delete sel.items[it.id]; if (!Object.keys(sel.items).length) sel.expId = null; }
    changed();
  }
  const qtyControl = (it, exp) => {
    const q = h("span", { "aria-live": "polite" }, 0);
    const minus = h("button", { type: "button", "aria-label": "Remove one " + it.name, onclick: () => bump(it, exp, -1) }, "−");
    const plus = h("button", { type: "button", "aria-label": "Add one " + it.name, onclick: () => bump(it, exp, 1) }, "+");
    ctl[it.id] = { q, minus, plus };
    return h("div", { class: "qty", role: "group", "aria-label": "Quantity of " + it.name }, minus, q, plus);
  };
  const priceText = it => it.estimatedPriceMinor == null ? "No price yet" : (gift.pricingMode === "staff_confirmed" ? "≈ " : "") + money(it.estimatedPriceMinor);
  const itemEl = (it, exp) => h("li", { class: "svc-item" },
    h("div", { class: "svc-item-main" }, it.live && (it.iconUrl ? h("img", { class: "svc-icon", src: it.iconUrl, alt: "", loading: "lazy" }) : h("span", { class: "svc-icon svc-icon-ph", "aria-hidden": "true" }, "🎟")), " ", h("b", {}, it.name), " ", h("span", { class: "badge" }, it.kind === "gamepass" ? "Gamepass" : "Item"), it.description && h("div", { class: "muted small" }, it.description)),
    h("div", { class: "svc-item-meta" }, h("span", { class: "svc-robux" }, `R$ ${rbx(it.robuxPrice)}`), h("span", { class: "price" }, priceText(it))),
    orderable(it) && canOrder() ? qtyControl(it, exp) : h("span", { class: "badge" }, orderable(it) ? "Not available" : "No price yet"));

  let gameSeq = 0;
  function gameEl(exp) {
    const n = ++gameSeq, pid = `svc-game-${n}`;
    const count = h("span", { class: "badge ok", hidden: true });
    heads[exp.id] = count;
    const chev = h("span", { class: "svc-chev", "aria-hidden": "true" }, "▾");
    const icon = exp.iconUrl ? h("img", { class: "svc-icon", src: exp.iconUrl, alt: "", loading: "lazy" }) : h("span", { class: "svc-icon svc-icon-ph", "aria-hidden": "true" }, "🎮");
    const btn = h("button", { type: "button", class: "svc-trigger", "aria-expanded": "false", "aria-controls": pid },
      icon, h("span", { class: "svc-gtitle" }, h("b", {}, exp.title), h("span", { class: "muted small" }, "Browse gamepasses and items")), count, chev);
    const panel = h("div", { class: "svc-panel", id: pid, role: "region", "aria-label": exp.title + " items", hidden: true },
      );
    const paint = () => {
      const p = passes[exp.id], list = itemsOf(exp);
      fill(panel, h("ul", { class: "svc-items" }, list.map(it => itemEl(it, exp))),
        p?.loading && h("p", { class: "muted small", role: "status" }, "Loading gamepasses…"),
        p?.error && h("div", { class: "notice warn" }, p.error),
        p && !p.loading && !p.error && !p.list.length && h("p", { class: "muted small" }, "No gamepasses are on sale for this game."),
        h("button", { type: "button", class: "button sm ghost", disabled: p?.loading, onclick: () => { loadPasses(exp.id, true).then(paint); paint(); } }, "Reload gamepasses"));
      syncAll();
    };
    const el = h("article", { class: "svc-game", "data-title": exp.title.toLowerCase() }, btn, panel);
    const set = open_ => { btn.setAttribute("aria-expanded", String(open_)); panel.hidden = !open_; el.classList.toggle("open", open_); };
    btn.addEventListener("click", () => { set(panel.hidden); if (!panel.hidden) { loadPasses(exp.id).then(paint); paint(); } });
    el.addEventListener("keydown", ev => { if (ev.key === "Escape" && !panel.hidden) { ev.stopPropagation(); set(false); btn.focus(); } });
    return el;
  }
  function giftSection() {
    for (const k of Object.keys(ctl)) delete ctl[k];
    for (const k of Object.keys(heads)) delete heads[k];
    const list = h("div", { class: "svc-games" }, gift.experiences.map(gameEl));
    const filter = gift.experiences.length > 8 ? h("input", { type: "search", class: "svc-filter", placeholder: "Search games", "aria-label": "Search games", autocomplete: "off",
      oninput: e => { const q = e.target.value.trim().toLowerCase(); for (const a of list.children) a.hidden = !!q && !a.dataset.title.includes(q); } }) : null;
    return h("section", { class: "svc-block", "aria-labelledby": "svc-gift-h" },
      h("div", { class: "svc-head" }, h("h2", { id: "svc-gift-h" }, "In-Game Gifting"), offeringBadge("In-Game Gifting")),
      gift.note && h("p", { class: "muted" }, gift.note),
      h("p", { class: "muted small" }, gift.pricingMode === "staff_confirmed" ? "Open a game to choose what to gift. Prices are estimates; the shop confirms the final price after you place the order and before you pay." : "Open a game to choose what to gift. You can order from one game at a time."),
      gift.showRegionalPricingDisclaimer && h("p", { class: "muted small" }, "Roblox prices can differ by region, so amounts may differ slightly."),
      filter, list);
  }

  refreshQuote("robux"); refreshQuote("gifting");
  const node = robux || gift ? h("div", { class: "stack svc-wrap" }) : null;
  const drawNode = () => {
    if (!node) return;
    node.replaceChildren(...nodesOnly([isOwner && h("div", { class: "notice small", role: "status" }, "This is your own shop, so ordering is turned off here. Customers see the controls."), robux && robuxSection(), gift && giftSection()]));
    syncAll();
  };
  drawNode();

  async function reload() {
    [rbxRes, giftRes] = await Promise.all([get(`/api/marketplace/shops/${uid}/services/robux-plus`), get(`/api/marketplace/shops/${uid}/services/in-game-gifting`)]);
    adopt(rbxRes, giftRes); if (sel.expId && passes[sel.expId]) await loadPasses(sel.expId, true); prune(); delete quotes.robux; delete quotes.gifting; refreshQuote("robux"); refreshQuote("gifting"); persist();
    syncPanels();
    if (node) { const keep = [...node.querySelectorAll(".svc-game.open")].map(a => a.dataset.title); drawNode(); for (const a of node.querySelectorAll(".svc-game")) if (keep.includes(a.dataset.title)) a.querySelector(".svc-trigger").click(); }
    for (const p of panels) if (p.el.isConnected) p.draw();
    onChange?.();
  }

  /* ---- checkout panels ---- */
  let savedName;   // one lookup of the account's saved Roblox username, shared by both panels
  const loadSaved = () => savedName ??= request("/api/account/roblox").then(r => r.username?.username ?? "").catch(() => "");

  function orderPanel(kind) {
    const st = { mode: "saved", typed: "", saved: null, busy: false, err: "", notice: "", result: null, key: newKey(), sig: "" };
    const el = h("div", { class: "panel svc-order" });
    const title = (kind === "robux" ? "Robux via Plus" : "In-Game Gifting") + " — " + shopName;
    const lines = () => kind === "robux"
      ? (tierOf(sel.tierId) ? [{ text: `${tierOf(sel.tierId).label} (R$ ${rbx(tierOf(sel.tierId).robuxAmount)})`, total: tierOf(sel.tierId).priceMinor }] : [])
      : Object.entries(sel.items).map(([id, q]) => { const f = itemOf(id); return f ? { text: `${q} × ${f.it.name}`, total: (f.it.estimatedPriceMinor ?? 0) * q } : null; }).filter(Boolean);
    const total = () => lines().reduce((a, l) => a + l.total, 0);
    const signature = () => kind === "robux" ? "r:" + sel.tierId + ":" + total() : "g:" + JSON.stringify(Object.entries(sel.items).sort()) + ":" + total();
    const staff = () => kind === "gifting" && gift?.pricingMode === "staff_confirmed";

    async function place() {
      if (st.busy) return;
      st.notice = "";
      const sig = signature(); if (sig !== st.sig) { st.key = newKey(); st.sig = sig; }   // a changed selection is a new order; a retry of the same one replays the same order
      const body = { shopUid: uid, service: kind === "robux" ? "robux_plus" : "in_game_gifting", idempotencyKey: st.key, expectedPriceMinor: total() };
      if (kind === "robux") { body.tierId = sel.tierId; body.expectedRobuxAmount = tierOf(sel.tierId).robuxAmount; }
      else body.items = Object.entries(sel.items).map(([itemId, quantity]) => ({ itemId, quantity }));
      if (st.mode === "typed") { const name = st.typed.trim(); if (!/^[A-Za-z0-9_]{1,45}$/.test(name)) { st.err = "Enter up to 45 letters, numbers or underscores."; return draw(); } body.recipientUsername = name; }
      else if (!st.saved) { st.err = "Save your Roblox username in your account, or enter the recipient's username."; return draw(); }
      const q = quotes[kind]?.sig === sigOf(kind) ? quotes[kind] : null;
      if (q) { body.expectedTotalMinor = q.totalMinor; body.promoCode = codes[kind].code; body.promoScope = codes[kind].scope; }
      else if (codes[kind].code) { st.err = "Still checking your code. Try again in a moment."; refreshQuote(kind); return draw(); }
      st.busy = true; st.err = ""; draw();
      try {
        const r = await request("/api/orders/service", { method: "POST", body });
        st.result = r; clearPayUi();
        if (kind === "robux") sel.tierId = null; else { sel.items = {}; sel.expId = null; }
        changed();
        if (r.orderId) { go(`/orders/${r.orderId}`); return; }   // the order continues on its dedicated session page (payment, chat, delivery)
        reload();   // fresh stock and prices after the order
      } catch (e) {
        const code = e.data?.code;
        if (e.status === 409 && ["TIER_CHANGED", "TOTAL_CHANGED", "TIER_UNAVAILABLE", "ITEM_UNAVAILABLE", "OUT_OF_STOCK", "EXPERIENCE_UNAVAILABLE", "PROMO_INVALID"].includes(code)) {
          st.err = e.message; await reload(); if (code === "TIER_CHANGED" || code === "TOTAL_CHANGED") st.notice = "The price was updated. Please check the new total and confirm again.";
          toast(st.notice || e.message, true);
        } else st.err = e.message;
      } finally { st.busy = false; draw(); }
    }

    function promoBox(scope, label) {
      const c = codes[kind], on = c.code && c.scope === scope;
      const input = h("input", { value: on ? c.code : c[scope] ?? "", disabled: on, maxlength: "40", autocomplete: "off", autocapitalize: "characters", "aria-label": label, oninput: e => { c[scope] = e.target.value; } });
      const act = () => { c.error = ""; if (on) { c.code = c.scope = undefined; } else { const v = input.value.trim(); if (!v) return; c.code = v; c.scope = scope; } draw(); onChange?.(); refreshQuote(kind); };
      return h("div", { class: "field" }, h("b", { class: "small" }, label), h("div", { class: "row" }, input, h("button", { type: "button", class: "button sm ghost", disabled: !canOrder(), onclick: act }, on ? "Remove" : "Apply")));
    }
    function priceBox() {
      const c = codes[kind], q = quotes[kind]?.sig === sigOf(kind) ? quotes[kind] : null;
      const row = (a, b) => h("div", { class: "row between" }, h("span", {}, a), h("span", {}, b));
      const off = f => (q?.breakdown ?? []).filter(f).map(x => row(`${x.type === "promo" ? (x.scope === "shop" ? "Shop Promo" : "Platform Promo") : x.type === "loyalty" ? "Loyalty Tier" : "Shop Discount"}: ${x.label}`, "-" + money(x.amountMinor)));
      return h("div", { class: "stack" },
        promoBox("shop", "Shop Promo Code"),
        c.showPlatform || c.scope === "platform" ? promoBox("platform", "Platform Promo Code") : h("button", { type: "button", class: "button sm ghost", onclick: () => { c.showPlatform = true; draw(); } }, "Add Platform Promo Code"),
        h("small", { class: "muted" }, "One code per order: applying one replaces the other."),
        c.error && h("div", { class: "notice warn", role: "alert" }, c.error),
        c.code && q && h("div", { class: "notice good", role: "status" }, "Code applied."),
        row("Subtotal", money(total())), ...off(() => true),
        h("div", { class: "row between" }, h("b", {}, staff() ? "Estimated total" : "Total"), h("b", {}, money(q ? q.totalMinor : total()))));
    }

    function draw() {
      if (st.result) {
        const r = st.result;
        return fill(el, h("h2", {}, `${title} — order placed ✔`),
          h("p", {}, "Reference: ", h("b", {}, r.reference), r.replayed ? " (already placed)" : ""),
          h("p", {}, r.awaitingPriceConfirmation ? "Estimated total: " : "Total: ", h("b", {}, money(r.confirmedFinalPriceMinor ?? r.totalMinor))),
          r.notice && h("div", { class: "notice warn", role: "status" }, r.notice),
          r.awaitingPriceConfirmation ? h("div", { class: "notice" }, h("b", {}, "Waiting for the shop"), h("p", { class: "small" }, "The shop will confirm your final price first. You will get a notification, and payment details appear on your order once it is confirmed."))
            : h("div", { class: "notice" }, h("b", {}, "How to pay"), h("p", { class: "small" }, r.paymentInstructions || "This shop has not added payment instructions yet. Contact the shop using the details on its profile.")),
          !r.awaitingPriceConfirmation && r.paymentQr && (st.qr ??= qrPanel({ orderId: r.orderId, qr: r.paymentQr, shopName })),
          r.recipient?.username && h("p", { class: "muted small" }, "Delivering to: ", h("b", {}, r.recipient.displayName || r.recipient.username), r.recipient.verification === "verified" ? " (found on Roblox)" : " (not checked)"),
          h("a", { class: "button", href: "/orders" }, "View my orders"));
      }
      const ls = lines();
      if (!ls.length) return fill(el, h("p", { class: "muted" }, "Nothing selected."));
      const rows = ls.map(l => h("div", { class: "row between" }, h("span", {}, l.text), h("span", {}, money(l.total))));
      const savedLabel = st.saved === null ? "Checking your account…" : st.saved ? `My saved username: ${st.saved}` : "No saved username yet";
      const gameTitle = kind === "gifting" ? expOf(sel.expId)?.title : "";
      fill(el,
        h("h2", {}, title), gameTitle && h("p", { class: "muted" }, "Game: ", h("b", {}, gameTitle)), ...rows,
        priceBox(),
        staff() && h("p", { class: "muted small" }, "The shop confirms your final price after you place the order. You will not be asked to pay before that."),
        h("fieldset", { class: "field svc-recipient" }, h("legend", {}, "Who receives it?"),
          h("label", { class: "check" }, h("input", { type: "radio", name: "rcp-" + kind, checked: st.mode === "saved", disabled: !st.saved, onchange: () => { st.mode = "saved"; draw(); } }), savedLabel),
          !st.saved && st.saved !== null && h("small", { class: "muted" }, h("a", { href: "/account" }, "Add your Roblox username in your account"), " or enter one below."),
          h("label", { class: "check" }, h("input", { type: "radio", name: "rcp-" + kind, checked: st.mode === "typed", onchange: () => { st.mode = "typed"; draw(); el.querySelector(".svc-typed")?.focus(); } }), "Another Roblox username"),
          st.mode === "typed" && h("input", { class: "svc-typed", value: st.typed, maxlength: "45", autocomplete: "off", autocapitalize: "none", autocorrect: "off", spellcheck: "false", placeholder: "RobloxUsername", "aria-label": "Recipient Roblox username", oninput: e => { st.typed = e.target.value; } })),
        st.notice && h("div", { class: "notice warn", role: "status" }, st.notice),
        !open && h("div", { class: "notice err" }, "This shop is not accepting orders right now."),
        isOwner && h("div", { class: "notice err" }, "You cannot place orders in your own shop."),
        st.err && h("div", { class: "notice err", role: "alert" }, st.err),
        h("div", { class: "row" }, h("button", { class: "button", type: "button", disabled: st.busy || !canOrder(), onclick: place }, st.busy ? "Placing order…" : "Confirm and place order"),
          h("button", { class: "button ghost", type: "button", disabled: st.busy, onclick: () => { if (kind === "robux") sel.tierId = null; else { sel.items = {}; sel.expId = null; } changed(); } }, "Clear selection")));
    }
    loadSaved().then(name => { st.saved = name; if (!name) st.mode = "typed"; draw(); });
    draw(); refreshQuote(kind);
    return { el, draw, st };
  }

  /** Fills `el` (already on the page) with the checkout panels for the current selection and keeps them in step with it:
   *  a panel appears when something is chosen, disappears when its selection is cleared, and a changed quantity or total updates it in place. */
  function mountPanels(el) { host = el; shown = []; panels.clear(); syncPanels(); }

  return { node, count, subtotalMinor, isEstimate, mountPanels, hasAny: !!node, hasSelection: () => count() > 0 };
}
