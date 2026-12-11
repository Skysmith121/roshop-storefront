// Public shop page: Robux via Plus amounts and In-Game Gifting games as collapsible sections (browse and select only).
// The selection is kept per shop for this browser tab; /shop/<uid>/secure_checkout (secure-checkout.js) reads it back through
// loadCheckoutSelection() and places the orders. The Worker decides every price and checks stock.
// Product carts are not touched: the shop page asks this module for its count and total and adds them to the sticky bar.
import { h, money, toast, offeringBadge, nodesOnly } from "./core.js";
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

  return { node, count, subtotalMinor, isEstimate, hasAny: !!node, hasSelection: () => count() > 0 };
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
