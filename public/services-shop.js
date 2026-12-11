// Public shop page: Robux via Plus package tables (card grid) and In-Game Gifting (game selector + gamepass/item grid), browse and select only.
// The selection is kept per shop for this browser tab; /shop/<uid>/secure_checkout (secure-checkout.js) reads it back through
// loadCheckoutSelection() and places the orders. The Worker decides every price and checks stock.
// Product carts are not touched: the shop page asks this module for its count and total and adds them to the sticky bar.
import { h, money, moneyWhole, toast, nodesOnly } from "./core.js";
import { request, rbx } from "./services-api.js";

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
 */
export async function loadShopServices({ uid, acceptingOrders, isOwner, onChange }) {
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
  const quotes = {};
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
  const sigOf = k => JSON.stringify([selectionBody(k), rawOf(k)]);
  const pending = {};
  async function refreshQuote(k) {
    if (!canOrder() || !rawOf(k)) return;
    const sig = sigOf(k);
    if (pending[k] === sig) return;
    pending[k] = sig;
    try {
      const r = await request("/api/orders/service/preview", { method: "POST", body: selectionBody(k) });
      if (sig !== sigOf(k)) return;
      quotes[k] = { ...r, sig };
    } catch { /* signed out or offline: the bar keeps the list price; checkout shows the reason */ }
    finally { if (pending[k] === sig) delete pending[k]; }
    onChange?.();
  }
  const isEstimate = () => giftCount() > 0 && gift?.pricingMode === "staff_confirmed";

  const changed = () => { refreshQuote("robux"); refreshQuote("gifting"); persist(); syncAll(); onChange?.(); };

  /* ---- small inline icons (createElementNS only, coloured by the surrounding text colour) ---- */
  const SVG_NS = "http://www.w3.org/2000/svg";
  const ICO = {
    hex: ["M12 2.6l8 4.6v9.6l-8 4.6-8-4.6V7.2z", "M12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6z"],
    cart: ["M3 4h2.2l2 11h10.6l2-8H6.2", "M9 18.9a.9.9 0 1 0 0 1.8.9.9 0 0 0 0-1.8z", "M17 18.9a.9.9 0 1 0 0 1.8.9.9 0 0 0 0-1.8z"],
    gift: ["M4 11h16v9H4z", "M3 8h18v3H3z", "M12 8v12", "M12 8C10 4 6.5 4.5 7.3 6.6c.4 1 2.4 1.4 4.7 1.4z", "M12 8c2-4 5.5-3.5 4.7-1.4-.4 1-2.4 1.4-4.7 1.4z"],
    info: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M12 11v5", "M12 8v.01"],
    game: ["M7 8h10a4 4 0 0 1 4 4v1a3 3 0 0 1-5.2 2L14.5 14h-5l-1.3 1A3 3 0 0 1 3 13v-1a4 4 0 0 1 4-4z", "M8 10.5v3", "M6.5 12h3", "M16 11.5v.01", "M18 13v.01"],
    tag: ["M3 12V4h8l10 10-8 8L3 12z", "M7.5 8.5v.01"],
  };
  const ico = (name, cls = "svc-i") => {
    const s = document.createElementNS(SVG_NS, "svg");
    for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", focusable: "false", class: cls })) s.setAttribute(k, v);
    for (const d of ICO[name] || []) { const p = document.createElementNS(SVG_NS, "path"); p.setAttribute("d", d); s.append(p); }
    return s;
  };
  const thumbEl = (url, fallback, cls = "svc-thumb") => url ? h("img", { class: cls, src: url, alt: "", loading: "lazy" }) : h("span", { class: cls + " svc-thumb-ph", "aria-hidden": "true" }, ico(fallback, "svc-i lg"));
  // "Learn more" opens a short explanation panel in place (no external navigation).
  const learnMore = (panel, id) => h("button", { type: "button", class: "svc-learn", "aria-expanded": "false", "aria-controls": id,
    onclick: e => { const open = panel.hidden; panel.hidden = !open; e.currentTarget.setAttribute("aria-expanded", String(open)); } }, "Learn more", ico("info"));

  /* ---- Robux via Plus: package tables of responsive cards ---- */
  // Tiers that share a label form one package table. When every tier has its own label (or all share one), the list is simply split into pages of nine.
  const PAGE_SIZE = 9;
  const tablesOf = () => {
    const order = [], by = new Map();
    for (const t of robux.tiers) { const k = t.label || ""; if (!by.has(k)) { by.set(k, []); order.push(k); } by.get(k).push(t); }
    if (order.length > 1 && order.length < robux.tiers.length) return order.map((k, i) => ({ name: k || `Package Table ${i + 1}`, tiers: by.get(k) }));
    const pages = [];
    for (let i = 0; i < robux.tiers.length; i += PAGE_SIZE) pages.push({ name: `Package Table ${pages.length + 1}`, tiers: robux.tiers.slice(i, i + PAGE_SIZE) });
    return pages;
  };
  let tables = [], tableIdx = 0;
  const tierCtl = {};      // tier id -> { card, add, qtyBox, q, minus, plus }
  const stockText = t => t.inStock && robux.showStock === false ? null : !t.inStock ? h("span", { class: "svc-stock bad" }, "Out of stock") : t.lowStock ? h("span", { class: "svc-stock warn" }, "Low stock") : h("span", { class: "svc-stock ok" }, "In stock");
  const syncTier = id => {
    const c = tierCtl[id]; if (!c) return;
    const on = sel.tierId === id, can = canOrder() && !!tierOf(id)?.inStock;
    c.q.textContent = on ? 1 : 0;
    c.card.classList.toggle("on", on);
    c.add.hidden = on; c.qtyBox.hidden = !on;
    c.add.disabled = !can;
    c.minus.setAttribute("aria-disabled", String(!on));
    c.plus.setAttribute("aria-disabled", String(on || !can));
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
  function tierCard(t) {
    const what = rbx(t.robuxAmount) + " Robux";
    const q = h("span", { "aria-live": "polite" }, 0);
    const minus = h("button", { type: "button", "aria-label": "Remove " + what, onclick: () => { bumpTier(t.id, -1); add.focus(); } }, "−");   // the qty control hides at 0, so focus returns to Add to Cart
    const plus = h("button", { type: "button", "aria-label": "Add one " + what, onclick: () => bumpTier(t.id, 1) }, "+");
    const qtyBox = h("div", { class: "qty svc-qty", role: "group", "aria-label": "Quantity of " + what }, minus, q, plus);
    const add = h("button", { type: "button", class: "button svc-add", "aria-label": "Add " + what + " to cart", onclick: () => bumpTier(t.id, 1) }, ico("cart"), !t.inStock ? "Out of stock" : canOrder() ? "Add to Cart" : "Unavailable");
    const card = h("li", { class: "svc-card" },
      h("div", { class: "svc-card-head" }, h("span", { class: "svc-card-ico", "aria-hidden": "true" }, ico("hex", "svc-i xl")), stockText(t), h("b", { class: "svc-card-title" }, what), h("span", { class: "svc-card-price" }, money(t.priceMinor))),
      h("div", { class: "svc-actions" }, add, qtyBox));
    tierCtl[t.id] = { card, add, qtyBox, q, minus, plus };
    return card;
  }
  function robuxSection() {
    tables = tablesOf();
    tableIdx = Math.max(0, Math.min(tableIdx, tables.length - 1));
    const at = tables.findIndex(tb => tb.tiers.some(t => t.id === sel.tierId)); if (at >= 0) tableIdx = at;
    const grid = h("ul", { class: "svc-grid svc-tiers" });
    const ind = tables.length > 1 ? h("span", { class: "badge ok svc-pageind", "aria-live": "polite" }) : null;
    const pick = tables.length > 1 ? h("select", { "aria-label": "Package table", onchange: e => { tableIdx = Number(e.target.value); drawTiers(); } }, tables.map((tb, i) => h("option", { value: String(i), selected: i === tableIdx }, tb.name))) : null;
    function drawTiers() {
      for (const k of Object.keys(tierCtl)) delete tierCtl[k];
      grid.replaceChildren(...tables[tableIdx].tiers.map(tierCard));
      if (ind) ind.textContent = `${tableIdx + 1} of ${tables.length}`;
      if (pick) pick.value = String(tableIdx);
      syncAll();
    }
    const info = h("div", { class: "svc-info", id: "svc-rbx-info", hidden: true }, h("p", {}, "Pick one Robux package per order. Stock labels are a guide; the shop checks availability again at checkout and shows the final price before you pay."));
    const section = h("section", { class: "svc-block svc-box robux", "aria-labelledby": "svc-rbx-h" },
      h("header", { class: "svc-sec-head" },
        h("span", { class: "svc-sec-ico", "aria-hidden": "true" }, ico("hex", "svc-i xl")),
        h("div", { class: "svc-sec-titles" }, h("h2", { id: "svc-rbx-h" }, "Robux via Plus"), h("p", { class: "muted" }, "Get Robux directly through Roblox Plus.")),
        h("div", { class: "svc-sec-tools" }, pick && h("label", { class: "svc-table" }, pick), ind, learnMore(info, "svc-rbx-info"))),
      info, robux.note && h("p", { class: "muted" }, robux.note), grid, h("p", { class: "muted small" }, "One package per order."));
    drawTiers();
    return section;
  }

  /* ---- In-Game Gifting: game selector + grid of the chosen game's gamepasses and items ---- */
  const ctl = {};          // item id -> { card, add, qtyBox, q, minus, plus }
  const optEls = {};       // game id -> <option>
  let shownId = null, curCount = null;
  const syncCtl = id => {
    const c = ctl[id]; if (!c) return;
    const n = sel.items[id] || 0, f = itemOf(id), blocked = !canOrder() || !f || !orderable(f.it);
    c.q.textContent = n;
    c.card.classList.toggle("on", n > 0);
    c.add.hidden = n > 0; c.qtyBox.hidden = n <= 0;
    c.add.disabled = blocked;
    c.minus.setAttribute("aria-disabled", String(n <= 0));
    c.plus.setAttribute("aria-disabled", String(blocked || n >= (f?.it.live ? 1 : MAX_QTY)));
  };
  const syncHeads = () => {
    for (const e of gift?.experiences ?? []) {
      const n = itemsOf(e).reduce((a, i) => a + (sel.items[i.id] || 0), 0), o = optEls[e.id];
      if (o) o.textContent = n ? `${e.title} (${n} selected)` : e.title;
      if (e.id === shownId && curCount) { curCount.textContent = n ? `${n} selected` : ""; curCount.hidden = !n; }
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
  const priceText = it => it.estimatedPriceMinor == null ? "No price yet" : (gift.pricingMode === "staff_confirmed" ? "≈ " : "") + (it.kind === "gamepass" ? moneyWhole : money)(it.estimatedPriceMinor);
  function itemCard(it, exp) {
    const q = h("span", { "aria-live": "polite" }, 0);
    const minus = h("button", { type: "button", "aria-label": "Remove one " + it.name, onclick: () => { bump(it, exp, -1); add.focus(); } }, "−");
    const plus = h("button", { type: "button", "aria-label": "Add one " + it.name, onclick: () => bump(it, exp, 1) }, "+");
    const qtyBox = h("div", { class: "qty svc-qty", role: "group", "aria-label": "Quantity of " + it.name }, minus, q, plus);
    const can = orderable(it) && canOrder();
    const add = h("button", { type: "button", class: "button svc-add", "aria-label": `Add ${it.name} to cart`, onclick: () => bump(it, exp, 1) }, can ? [ico("cart"), "Add to Cart"] : orderable(it) ? "Not available" : "No price yet");
    const card = h("li", { class: "svc-card svc-gift-card" },
      h("div", { class: "svc-card-head" }, thumbEl(it.iconUrl, "tag"), h("b", { class: "svc-card-title" }, it.name),
        h("span", { class: "svc-card-meta" }, h("span", { class: "badge" }, it.kind === "gamepass" ? "Gamepass" : "Item"), h("span", { class: "svc-robux" }, `R$ ${rbx(it.robuxPrice)}`)),
        h("span", { class: "svc-card-price" }, priceText(it))),
      it.description && h("p", { class: "muted small svc-card-desc" }, it.description),
      h("div", { class: "svc-actions" }, add, qtyBox));
    ctl[it.id] = { card, add, qtyBox, q, minus, plus };
    return card;
  }
  function giftSection() {
    for (const k of Object.keys(ctl)) delete ctl[k];
    for (const k of Object.keys(optEls)) delete optEls[k];
    shownId = expOf(sel.expId)?.id ?? expOf(shownId)?.id ?? gift.experiences[0].id;
    const exp = () => expOf(shownId);
    const panel = h("div", { class: "svc-gifts", role: "region", "aria-label": "Gamepasses and items" });
    const curIcon = h("span", { class: "svc-cur-ico" }), curTitle = h("b", {});
    curCount = h("span", { class: "badge ok", hidden: true });
    const select = h("select", { onchange: e => { shownId = e.target.value; showGame(); } }, gift.experiences.map(e => { const o = h("option", { value: e.id, selected: e.id === shownId }, e.title); optEls[e.id] = o; return o; }));
    function paintItems() {
      const e = exp(), p = passes[e.id], list = itemsOf(e);
      for (const k of Object.keys(ctl)) delete ctl[k];
      fill(panel, list.length && h("ul", { class: "svc-grid svc-gifts-grid" }, list.map(it => itemCard(it, e))),
        p?.loading && h("p", { class: "muted small", role: "status" }, "Loading gamepasses…"),
        p?.error && h("div", { class: "notice warn" }, p.error),
        !list.length && p && !p.loading && !p.error && h("p", { class: "muted small" }, "No gamepasses are on sale for this game."),
        h("button", { type: "button", class: "button sm ghost svc-reload", disabled: p?.loading, onclick: () => { loadPasses(e.id, true).then(() => { if (shownId === e.id) paintItems(); }); paintItems(); } }, "Reload gamepasses"));
      syncAll();
    }
    function showGame() {
      const e = exp();
      curTitle.textContent = e.title;
      curIcon.replaceChildren(thumbEl(e.iconUrl, "game", "svc-thumb"));
      select.value = shownId;
      loadPasses(e.id).then(() => { if (shownId === e.id) paintItems(); });
      paintItems();
    }
    const info = h("div", { class: "svc-info", id: "svc-gift-info", hidden: true }, h("p", {}, `Choose a game, then add the gamepasses or items you want to gift. You can gift up to ${MAX_LINES} different items from one game per order.`));
    const section = h("section", { class: "svc-block svc-box gift", "aria-labelledby": "svc-gift-h" },
      h("header", { class: "svc-sec-head" },
        h("span", { class: "svc-sec-ico", "aria-hidden": "true" }, ico("gift", "svc-i xl")),
        h("div", { class: "svc-sec-titles" }, h("div", { class: "svc-sec-row" }, h("h2", { id: "svc-gift-h" }, "In-Game Gifting"), h("span", { class: "svc-tag" }, "Service")), h("p", { class: "muted" }, "Gift Gamepasses and items in your favorite Roblox game.")),
        h("div", { class: "svc-sec-tools" }, learnMore(info, "svc-gift-info"))),
      info, gift.note && h("p", { class: "muted" }, gift.note),
      h("p", { class: "muted small" }, gift.pricingMode === "staff_confirmed" ? "Prices are estimates; the shop confirms the final price after you place the order and before you pay." : "You can order from one game at a time."),
      gift.showRegionalPricingDisclaimer && h("p", { class: "muted small" }, "Roblox prices can differ by region, so amounts may differ slightly."),
      h("div", { class: "svc-pick" },
        h("label", { class: "svc-select" }, h("span", { class: "svc-thumb svc-thumb-ph", "aria-hidden": "true" }, ico("game", "svc-i lg")), h("span", { class: "svc-pick-text" }, h("b", {}, "Select a Game"), h("span", { class: "muted small" }, "Choose a game to browse its Gamepasses.")), select),
        h("div", { class: "svc-current", "aria-live": "polite" }, curIcon, h("span", { class: "svc-pick-text" }, curTitle, h("span", { class: "muted small" }, "Browse gamepasses and items.")), curCount)),
      panel);
    showGame();
    return section;
  }

  refreshQuote("robux"); refreshQuote("gifting");
  const node = robux || gift ? h("div", { class: "stack svc-wrap" }) : null;
  const drawNode = () => {
    if (!node) return;
    node.replaceChildren(...nodesOnly([isOwner && h("div", { class: "notice small", role: "status" }, "This is your own shop, so ordering is turned off here. Customers see the controls."), robux && robuxSection(), gift && giftSection()]));
    syncAll();
  };
  drawNode();

  return { node, count, subtotalMinor, isEstimate, hasGifting: () => giftCount() > 0, hasAny: !!node, hasSelection: () => count() > 0 };
}

/* ---------- checkout page: the saved selection, priced from a fresh catalog ---------- */
/**
 * Reads this tab's selection for a shop and matches it against the live catalog. Network errors are thrown (so a bad connection
 * never silently empties the selection); anything the shop no longer offers is removed and reported through `dropped`.
 */
export async function loadCheckoutSelection(uid) {
  const all = readStore(), saved = all[uid], out = { robux: null, gifting: null, dropped: false, acceptingOrders: true };
  if (!saved) return out;
  const get = path => request(path).catch(e => { if (e.status === 404) return null; throw e; });
  const wantItems = Object.entries(saved.items || {}).filter(([, q]) => Number.isSafeInteger(q) && q > 0);
  const [rr, gr] = await Promise.all([
    saved.tierId ? get(`/api/marketplace/shops/${uid}/services/robux-plus`) : null,
    wantItems.length ? get(`/api/marketplace/shops/${uid}/services/in-game-gifting`) : null,
  ]);
  out.acceptingOrders = (rr?.acceptingOrders ?? gr?.acceptingOrders ?? true) !== false;
  const next = { tierId: null, expId: null, items: {} };

  if (saved.tierId) {
    const t = rr?.enabled ? rr.tiers?.find(x => x.id === saved.tierId && x.inStock) : null;
    if (!t) out.dropped = true;
    else {
      next.tierId = t.id;
      out.robux = {
        body: { service: "robux_plus", tierId: t.id }, extra: { expectedRobuxAmount: t.robuxAmount }, totalMinor: t.priceMinor,
        lines: [{ name: `Robux via Plus (R$ ${rbx(t.robuxAmount)})`, detail: t.label, totalMinor: t.priceMinor }],
      };
    }
  }

  if (wantItems.length) {
    const exp = gr?.enabled ? gr.experiences?.find(e => e.id === saved.expId) : null;
    let list = exp ? [...exp.items] : [];
    if (exp && wantItems.some(([id]) => id.startsWith("gp:"))) list = list.concat((await request(`/api/marketplace/shops/${uid}/experiences/${exp.id}/gamepasses`)).items);
    const lines = [], items = [];
    for (const [id, q] of wantItems) {
      const it = list.find(i => i.id === id);
      if (!it || !(it.estimatedPriceMinor > 0)) { out.dropped = true; continue; }
      const quantity = it.live ? 1 : Math.min(q, MAX_QTY);
      next.items[id] = quantity; next.expId = exp.id;
      items.push({ itemId: id, quantity });
      lines.push({ name: quantity > 1 ? `${quantity} × ${it.name}` : it.name, detail: `${it.kind === "gamepass" ? "Gamepass" : "Item"} · ${exp.title}`, iconUrl: it.iconUrl || exp.iconUrl, totalMinor: it.estimatedPriceMinor * quantity });
    }
    if (items.length) out.gifting = {
      body: { service: "in_game_gifting", items }, extra: {}, lines, gameTitle: exp.title, estimate: gr.pricingMode === "staff_confirmed",
      totalMinor: lines.reduce((a, l) => a + l.totalMinor, 0),
    };
  }

  if (next.tierId || next.expId) all[uid] = next; else delete all[uid];
  writeStore(all);
  return out;
}

/** Forgets one service of a shop's selection ("robux" or "gifting") once its order is placed. */
export function clearSelection(uid, kind) {
  const all = readStore(), s = all[uid];
  if (!s) return;
  if (kind === "robux") s.tierId = null; else { s.items = {}; s.expId = null; }
  if (!s.tierId && !Object.keys(s.items || {}).length) delete all[uid];
  writeStore(all);
}
