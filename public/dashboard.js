import { trustBadge } from "./partner/badges.js";
import { state, api, h, money, pesosToMinor, date, label, ICON, toast, loading, empty, errorPanel, go, verifiedBadge, premiumBadge, statusBadge, form, say, copyText, OFFERING_BOTH, offeringLabel } from "./core.js";
import { shopPromos, staffManager } from "./shoptools.js";
import { ownerQrPanel } from "./qr.js";
import { checkoutLauncher, shopTickets, paymentMethodsManager, ownerActivations } from "./premium.js";
import { robuxPlusPage, giftingPage } from "./services-owner.js";
import { openAgentChat } from "./live-chat.js";
import { sessionBanner } from "./support-session.js";

const act = (fn, ok) => async () => { try { await fn(); if (ok) toast(ok); state.render(); } catch (e) { toast(e.message, true); } };
const dtLocal = s => (s ? s.slice(0, 16).replace(" ", "T") : "");

/* ===================== Shop owner dashboard ===================== */
/* Same sidebar shell as the Owner panel (see workspaceShell below). Every route, API call and permission rule is unchanged: this is layout and presentation only. */
const SHOP_INFO = {
  overview: ["Overview", "How your shop is doing and what needs your attention."],
  orders: ["Orders", "Review payments, confirm orders and keep customers moving."],
  customers: ["Customers", "People who have ordered from this shop."],
  products: ["Products", "The listings customers can add to their cart."],
  robuxplus: ["Robux via Plus", "Configure your Robux packages."],
  gifting: ["In-Game Gifting", "Your supported games and the items and gamepasses you gift in them."],
  discounts: ["Discounts", "Automatic offers shown on your shop page."],
  promos: ["Promo Codes", "Codes customers type at checkout."],
  loyalty: ["Loyalty Tiers", "Reward repeat customers with tiers and discounts."],
  staff: ["Staff", "Invite people to help run this shop and choose what each can do."],
  profile: ["Shop Profile", "Your public name, description, logo and branding."],
  settings: ["Settings", "Shop visibility, order acceptance, payment instructions and proof rules."],
  upgrade: ["Upgrade Plan", "Premium features for this shop."]
};
const SHOP_GROUPS = [
  ["Operations", [["overview", "home"], ["orders", "orders"], ["customers", "customers"]]],
  ["Shop offerings", [["products", "box"], ["robuxplus", "coins"], ["gifting", "gift"], ["discounts", "tag"], ["promos", "receipt"], ["loyalty", "star"]]],
  ["Team", [["staff", "team"]]],
  ["Configuration", [["profile", "shops"], ["settings", "settings"], ["upgrade", "premium"]]],
  ["Updates", [["notifications", "bell", "/notifications", "Notifications"]]]
];
const OPEN_STATUSES = ["awaiting_payment", "pending", "payment_review", "processing"];

/* ---- Close & hide: reuses the shop profile's visibility ('hidden' = off the public marketplace) and the order switch. ---- */
const isHidden = shop => shop.visibility != null && shop.visibility !== "public";
async function setShopHidden(shop, hidden) {
  if (hidden && !confirm("Close and hide this shop? It disappears from the marketplace and search, its page shows “unavailable” and no new orders can be placed. You can still manage products, settings and existing orders, and reopen any time.")) return;
  try {
    await api(`/api/shops/${shop.id}/visibility`, { method: "PUT", body: { hidden } });
    toast(hidden ? "Shop closed and hidden from the marketplace." : "Shop reopened and visible on the marketplace.");
    state.render();
  } catch (e) { toast(e.message, true); }
}
function visibilityCard(shop) {
  const hidden = isHidden(shop), active = shop.status === "active";
  return h("section", { class: "ws-card", "aria-labelledby": "vis-h" },
    h("div", { class: "row between" }, h("h2", { id: "vis-h" }, "Shop visibility"), h("span", { class: "badge " + (hidden ? "warn" : "ok") }, hidden ? "Closed & hidden" : "Open & listed")),
    h("p", { class: "muted small" }, hidden
      ? "Your shop is hidden from the marketplace, High-Rated shelf, offering filters and search. Its public page shows “unavailable” and no new orders can be placed. Existing orders, products and settings still work here."
      : "Out of stock or restocking? Close and hide the shop so buyers do not land on an empty store. You keep full access to your dashboard and existing orders, and can reopen any time."),
    h("div", { class: "row" }, hidden
      ? h("button", { class: "button", type: "button", disabled: !active, onclick: () => setShopHidden(shop, false) }, "Reopen shop")
      : h("button", { class: "button danger", type: "button", disabled: !active, onclick: () => setShopHidden(shop, true) }, "Close & hide shop"),
      h("a", { class: "button ghost", href: `/shop/${shop.uid}` }, hidden ? "Preview shop page" : "View shop page")));
}

export async function dashboardPage(show, shopId, section) {
  const gate = t => show(h("div", { class: "section stack narrow" }, h("h1", {}, t.title), h("p", { class: "muted" }, t.text), t.a));
  if (!state.me) return gate({ title: "Please log in", text: "Log in to manage your shops.", a: h("a", { class: "button", href: "/login?next=/dashboard" }, "Log in") });
  if (state.me.role === "platform_owner") return gate({ title: "Owner account", text: "The Platform Owner manages the marketplace from the Owner panel.", a: h("a", { class: "button", href: "/owner" }, "Open Owner panel") });
  const meta = await api("/api/shops/mine");
  if (!meta.shops.length) return gate({ title: "Sell on RoShop StoreFront", text: "You do not own a shop yet. Apply and the Platform Owner will review your application.", a: h("a", { class: "button", href: "/apply" }, "Apply for a shop") });
  const shop = meta.shops.find(s => s.id === shopId);
  if (!shop || !section) return go(`/dashboard/${(shop || meta.shops[0]).id}/${section || "overview"}`, true);
  const base = `/dashboard/${shop.id}`, body = h("div", { class: "stack" }, loading()), pages = { ...SHOP_INFO, upgrade: [shop.premium ? (shop.premium_lifetime ? "Your Plan" : "Extend Plan") : "Upgrade Plan", SHOP_INFO.upgrade[1]] }, info = pages[section];
  const picker = meta.shops.length > 1 && h("select", { "aria-label": "Choose shop", onchange: e => go(`/dashboard/${e.target.value}/${section}`) }, meta.shops.map(s => h("option", { value: s.id, selected: s.id === shop.id }, s.name)));
  const shell = workspaceShell({
    id: "shop", base, current: section, labels: Object.fromEntries(Object.entries(pages).map(([k, v]) => [k, v[0]])), groups: SHOP_GROUPS,
    title: "Shop dashboard", ariaLabel: "Shop dashboard", eyebrow: `${shop.name} · Shop dashboard`, heading: info ? info[0] : "Dashboard", sub: info && info[1],
    sideContext: h("div", { class: "side-context" }, h("b", {}, shop.name), h("span", {}, shop.uid)),
    chips: [statusBadge(shop.status), isHidden(shop) ? h("span", { class: "badge warn" }, "Hidden") : null, shop.verified ? verifiedBadge() : null, shop.is_official_partner ? trustBadge("partner") : null, shop.premium ? premiumBadge() : h("span", { class: "badge" }, "Free plan")],
    actions: [picker, shop.status === "active" && h("a", { class: "button sm ghost", href: `/shop/${shop.uid}` }, icon("external"), "Visit shop")],
    notices: [shop.status !== "active" && h("div", { class: "notice err" }, "This shop is suspended. You can view it but not change it."),
      shop.status === "active" && isHidden(shop) && h("div", { class: "notice warn row between", role: "status" }, h("span", {}, h("b", {}, "Shop closed & hidden. "), "Buyers cannot find it or place new orders. Your dashboard and existing orders still work."),
        h("button", { class: "button sm", type: "button", onclick: () => setShopHidden(shop, false) }, "Reopen shop"))]
  }, body);
  show(shell);
  // One cheap counts request, shared by the sidebar badge and the Overview page.
  meta.ov = api(`/api/shops/${shop.id}/overview`);
  meta.ov.then(o => shell.setBadge("orders", o.openOrders)).catch(() => {});
  const fn = { overview, products, robuxplus: s => robuxPlusPage(s, dataTable), gifting: s => giftingPage(s), orders, customers, loyalty, profile, discounts, promos: shopPromos, staff: staffManager, settings, upgrade }[section];
  if (!fn) return body.replaceChildren(empty("Unknown section."));
  try { body.replaceChildren(await fn(shop, meta, base)); } catch (e) { body.replaceChildren(errorPanel(e, () => state.render())); }
}

async function overview(shop, meta, base) {
  const [o, { orders: list }] = await Promise.all([meta.ov || api(`/api/shops/${shop.id}/overview`), api(`/api/shops/${shop.id}/orders`)]);
  const n = (...s) => list.filter(x => s.includes(x.status)).length;
  const attn = (status, count, text, tone) => h("a", { class: "attn" + (count && tone === "warn" ? " hot" : ""), href: `${base}/orders?status=${status}` }, h("b", {}, count), h("span", {}, text));
  const steps = [
    [o.products > 0, "Add your first product", `${base}/products`],
    [!!(shop.payment_instructions || "").trim(), "Add payment instructions", `${base}/settings`],
    [meta.categories.includes(shop.category), "Choose your offering", `${base}/profile`],
    [!!shop.accepting_orders, "Turn on order acceptance", `${base}/settings`]
  ];
  const done = steps.filter(s => s[0]).length;
  const until = shop.premium_lifetime ? "Lifetime" : shop.premium_until ? "until " + date(shop.premium_until) : "";
  const recent = list.slice(0, 5).map(x => ({ cells: [h("b", {}, x.reference), x.customer_username, date(x.created_at), money(x.total_minor), statusBadge(x.status)] }));
  return h("div", { class: "stack" },
    h("div", { class: "stats" }, statCard(o.openOrders, "Open orders", "orders", "warn"), statCard(o.completedOrders, "Completed orders", "check", "ok"), statCard(money(o.revenueMinor), "Revenue (completed)", "coins", "accent"),
      statCard(o.products, "Active products", "box", "robux"), statCard(o.customers, "Customers", "customers", "gift"), statCard(o.activeDiscounts, "Active discounts", "tag", "accent-strong")),
    h("section", { class: "stack" }, h("h2", {}, "Needs attention"), h("div", { class: "attn-grid" },
      attn("payment_review", n("payment_review"), "Payment proofs to review", "warn"), attn("awaiting_payment", n("awaiting_payment", "pending"), "Waiting for payment", "info"), attn("processing", n("processing"), "Paid, ready to complete", "warn"))),
    h("div", { class: "ws-cols" },
      h("section", { class: "stack" }, h("div", { class: "row between" }, h("h2", {}, "Recent orders"), h("a", { class: "button sm ghost", href: `${base}/orders` }, "View all orders")),
        dataTable(["Order", "Customer", "Placed", "Total", "Status"], recent, "No orders yet. Share your shop link to get your first one.")),
      h("div", { class: "stack" },
        done < steps.length && h("section", { class: "ws-card" }, h("h2", {}, "Finish setting up"), h("progress", { class: "ws-progress", max: String(steps.length), value: String(done), "aria-label": "Setup progress" }), h("p", { class: "muted small" }, `${done} of ${steps.length} done`),
          h("ul", { class: "checklist" }, steps.map(([ok, text, href]) => h("li", {}, ok ? h("span", { class: "done" }, h("span", { class: "tick", "aria-hidden": "true" }, icon("check")), text) : h("a", { href }, h("span", { class: "tick todo", "aria-hidden": "true" }), text))))),
        h("section", { class: "ws-card" }, h("h2", {}, "Quick actions"), h("div", { class: "row" }, h("a", { class: "button sm", href: `${base}/products` }, "Add a product"), h("a", { class: "button sm ghost", href: `${base}/promos` }, "Create promo code"), h("a", { class: "button sm ghost", href: `${base}/staff` }, "Invite staff"), h("a", { class: "button sm ghost", href: `${base}/profile` }, "Edit shop profile"))),
        h("section", { class: "ws-card" }, h("h2", {}, "Plan"), h("div", { class: "row" }, shop.premium ? premiumBadge() : h("span", { class: "badge" }, "Free plan"), shop.premium && until && h("span", { class: "muted small" }, until)),
          !shop.premium && h("a", { class: "button sm ghost", href: `${base}/upgrade` }, "See Premium")))));
}

async function products(shop) {
  const { products } = await api(`/api/shops/${shop.id}/products`);
  const fields = (p = {}) => [{ name: "name", label: "Name", required: true, value: p.name, attrs: { maxlength: "100" } }, { name: "description", label: "Description", type: "textarea", value: p.description, attrs: { maxlength: "500" } },
    { name: "price", label: "Price (₱)", type: "number", required: true, value: p.price_minor != null ? (p.price_minor / 100).toFixed(2) : "", attrs: { min: "0", step: "0.01", inputmode: "decimal" } },
    { name: "stock", label: "Stock", type: "number", value: p.stock ?? "", hint: "Leave empty for unlimited", attrs: { min: "0", step: "1" } }];
  const body = d => ({ name: d.name, description: d.description, priceMinor: pesosToMinor(d.price), stock: d.stock === "" ? null : Number(d.stock) });
  const edit = p => form([...fields(p), { name: "active", label: "Visible in shop", type: "checkbox", value: p.active }], "Save changes", async d => { await api(`/api/shops/${shop.id}/products/${p.id}`, { method: "PATCH", body: { ...body(d), active: d.active } }); toast("Saved."); state.render(); }, { class: "stack" });
  const rows = products.map(p => ({
    cells: [h("div", {}, h("b", {}, p.name), p.description && h("div", { class: "muted small clamp" }, p.description)), money(p.price_minor), p.stock === null ? "Unlimited" : String(p.stock),
      h("span", { class: "row" }, p.moderated ? h("span", { class: "badge bad" }, "Hidden by moderation") : p.active ? h("span", { class: "badge ok" }, "Visible") : h("span", { class: "badge" }, "Hidden"), p.stock === 0 && h("span", { class: "badge bad" }, "Out of stock"))],
    detail: () => edit(p), detailLabel: "Edit"
  }));
  return h("div", { class: "stack" }, h("details", { open: !products.length }, h("summary", {}, "＋ Add product"), form(fields(), "Add product", async d => { await api(`/api/shops/${shop.id}/products`, { method: "POST", body: body(d) }); toast("Product added."); state.render(); })),
    dataTable(["Product", "Price", "Stock", "Status"], rows, "No products yet."));
}

/** Also used by the Staff workspace: `perms` (a Set) limits which action buttons show. The Worker enforces the same rules. Owners pass nothing.
 *  `_meta.ordersP` may carry an already-started orders request so a page does not fetch the same list twice. */
const ORDER_FILTERS = [
  ["all", "All", () => true],
  ["action", "Needs action", o => o.status === "payment_review" || o.status === "processing"],
  ["payment_review", "Payment review", o => o.status === "payment_review"],
  ["awaiting_payment", "Awaiting payment", o => o.status === "awaiting_payment" || o.status === "pending"],
  ["processing", "Processing", o => o.status === "processing"],
  ["completed", "Completed", o => o.status === "completed"],
  ["closed", "Cancelled & refunded", o => ["cancelled", "rejected", "refunded"].includes(o.status)]
];
export async function orders(shop, _meta, _base, perms) {
  const { orders: list } = await (_meta?.ordersP || api(`/api/shops/${shop.id}/orders`));
  const may = s => !perms || (shop.status === "active" && (s === "refunded" ? perms.has("orders_refund") : perms.has("orders_update")));
  // "Completed / Delivered" only records that the shop delivered; the order closes when the buyer confirms receipt in the order session.
  const set = (id, status, ask) => h("button", { class: "button sm" + (["cancelled", "rejected", "refunded"].includes(status) ? " danger" : ""), onclick: act(async () => { if (ask && !confirm(ask)) throw new Error("Cancelled."); await api(`/api/orders/${id}/status`, { method: "POST", body: { status } }); }, status === "completed" ? "Marked delivered. Waiting for the buyer." : "Order updated.") },
    status === "processing" ? "Confirm payment" : status === "completed" ? "Completed / Delivered" : label(status));
  const delivered = o => o.status === "processing" && !!o.completed_at;
  const buttons = o => [h("a", { class: "button sm ghost", href: `/orders/${o.id}` }, ["completed", "cancelled", "rejected", "refunded"].includes(o.status) ? "View" : "Open session"),
    ...({ awaiting_payment: ["processing", "rejected", "cancelled"], pending: ["processing", "rejected", "cancelled"], payment_review: ["processing", "rejected", "cancelled"], processing: delivered(o) ? ["cancelled"] : ["completed", "cancelled"], completed: ["refunded"] }[o.status] || []).filter(may)
      .map(s => set(o.id, s, ["cancelled", "rejected", "refunded"].includes(s) ? `Mark this order as ${s}?` : s === "completed" ? "Mark this order as delivered? The buyer will be asked to confirm receipt." : null))];
  const badgeFor = o => delivered(o) ? h("span", { class: "badge warn" }, "Delivered, awaiting buyer") : statusBadge(o.status);
  if (!list.length) return empty("No orders yet.", "New orders from customers will show up here.");
  const want = new URLSearchParams(location.search).get("status");
  let cur = ORDER_FILTERS.some(f => f[0] === want) ? want : "all", q = "";
  const results = h("div", {});
  const countOf = test => list.filter(test).length;
  const filter = orderFilterMenu(ORDER_FILTERS.map(([k, t, test]) => ({ key: k, text: t, count: () => countOf(test) })), () => cur, k => { cur = k; draw(); });
  const draw = () => {
    filter.refresh();
    const test = ORDER_FILTERS.find(f => f[0] === cur)[2], needle = q.trim().toLowerCase();
    const rows = list.filter(test).filter(o => !needle || o.reference.toLowerCase().includes(needle) || String(o.customer_username || "").toLowerCase().includes(needle))
      .map(o => ({ cells: [h("b", {}, o.reference), o.customer_username, date(o.created_at), h("b", {}, money(o.total_minor)), badgeFor(o)], actions: buttons(o), detail: () => orderDetail(o), detailLabel: "Details" }));
    results.replaceChildren(dataTable(["Order", "Customer", "Placed", "Total", "Status"], rows, "No orders match this filter."));
  };
  draw();
  return h("div", { class: "stack" }, perms && !perms.has("orders_update") && h("div", { class: "notice small" }, "You can view orders but not change them."),
    h("div", { class: "toolbar order-toolbar" }, h("input", { type: "search", placeholder: "Search by order or customer", "aria-label": "Search orders", maxlength: "60", oninput: e => { q = e.target.value; draw(); } }), filter.el), results);
}

let orderFilterSeq = 0;
/** One button + menu for the order status filter, identical on every device.
 *  Opens on click/tap or ArrowDown/Up/Enter/Space (never on hover); closes on selection, Escape, Tab, or a click/tap/focus outside.
 *  The menu is position:fixed and placed from the button's on-screen box, flipped and clamped so it always stays inside the viewport.
 *  options: [{ key, text, count() }]; getCur() returns the active key; onPick(key) applies it. */
function orderFilterMenu(options, getCur, onPick) {
  const id = `order-filter-${++orderFilterSeq}`;
  const labelEl = h("span", { class: "of-label" });
  const btn = h("button", { class: "of-btn", type: "button", id: `${id}-btn`, "aria-haspopup": "menu", "aria-expanded": "false", "aria-controls": `${id}-menu` },
    labelEl, h("span", { class: "of-caret", "aria-hidden": "true" }, "▾"));
  const items = options.map(o => {
    const name = h("span", { class: "of-name" }, o.text), num = h("span", { class: "of-count" });
    const el = h("button", { class: "of-item", type: "button", role: "menuitemradio", tabindex: "-1", "aria-checked": "false", "data-key": o.key }, name, num);
    el.addEventListener("click", () => pick(o.key));
    return { o, el, num };
  });
  const menu = h("div", { class: "of-menu", id: `${id}-menu`, role: "menu", "aria-labelledby": `${id}-btn`, hidden: true }, items.map(i => i.el));
  const el = h("div", { class: "order-filter" }, btn, menu);
  let open = false;

  const refresh = () => {
    const cur = getCur(), active = options.find(o => o.key === cur) || options[0];
    const text = `Filter: ${active.text} (${active.count()})`;
    labelEl.textContent = text;
    btn.setAttribute("aria-label", `${text}. Choose an order status filter`);
    btn.dataset.active = String(active.key !== options[0].key);
    for (const i of items) {
      const n = i.o.count();
      i.num.textContent = String(n);
      i.el.setAttribute("aria-checked", String(i.o.key === cur));
      i.el.setAttribute("aria-label", `${i.o.text}, ${n} ${n === 1 ? "order" : "orders"}`);
    }
  };

  const place = () => {
    if (!open) return;
    if (!btn.isConnected) { close(false); return; }
    const root = document.documentElement, rem = parseFloat(getComputedStyle(root).fontSize) || 16;
    const edge = rem * 0.5, gap = rem * 0.35;
    const vw = root.clientWidth || window.innerWidth, vh = root.clientHeight || window.innerHeight;
    const r = btn.getBoundingClientRect();
    menu.style.minWidth = `${Math.min(r.width, vw - edge * 2)}px`;
    menu.style.maxHeight = "";
    const w = menu.offsetWidth, natural = menu.scrollHeight;
    let left = r.left;
    if (left + w > vw - edge) left = r.right - w;          // align to the button's right edge when there is no room on the right
    left = Math.max(edge, Math.min(left, vw - edge - w));   // never past either side of the screen
    const below = vh - r.bottom - gap - edge, above = r.top - gap - edge;
    const up = natural > below && above > below;
    const room = Math.max(rem * 6, up ? above : below);
    const height = Math.min(natural, room);
    menu.style.left = `${left}px`;
    menu.style.top = `${up ? r.top - gap - height : r.bottom + gap}px`;
    menu.style.maxHeight = `${room}px`;
    menu.dataset.side = up ? "top" : "bottom";
  };

  const focusItem = n => { const list = items.map(i => i.el); const k = (n + list.length) % list.length; list[k].focus({ preventScroll: true }); list[k].scrollIntoView({ block: "nearest" }); };
  const curIndex = () => Math.max(0, items.findIndex(i => i.o.key === getCur()));

  const onDocPointer = e => { if (!el.contains(e.target)) close(false); };
  const onDocFocus = e => { if (!el.contains(e.target)) close(false); };
  const onReflow = () => place();

  function show(focusAt) {
    if (open) return;
    open = true;
    refresh();
    menu.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    place();
    document.addEventListener("pointerdown", onDocPointer, true);
    document.addEventListener("focusin", onDocFocus, true);
    window.addEventListener("resize", onReflow);
    window.addEventListener("scroll", onReflow, { capture: true, passive: true });
    window.visualViewport?.addEventListener("resize", onReflow);
    if (focusAt != null) focusItem(focusAt);
  }
  function close(returnFocus) {
    if (!open) return;
    open = false;
    menu.hidden = true;
    btn.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", onDocPointer, true);
    document.removeEventListener("focusin", onDocFocus, true);
    window.removeEventListener("resize", onReflow);
    window.removeEventListener("scroll", onReflow, { capture: true });
    window.visualViewport?.removeEventListener("resize", onReflow);
    if (returnFocus && btn.isConnected) btn.focus({ preventScroll: true });
  }
  function pick(key) {
    close(true);
    if (key !== getCur()) onPick(key); else refresh();
  }

  btn.addEventListener("click", () => open ? close(true) : show(curIndex()));
  btn.addEventListener("keydown", e => {
    if (e.key === "ArrowDown") { e.preventDefault(); open ? focusItem(curIndex()) : show(curIndex()); }
    else if (e.key === "ArrowUp") { e.preventDefault(); open ? focusItem(items.length - 1) : show(items.length - 1); }
    else if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); close(true); }
  });
  menu.addEventListener("keydown", e => {
    const at = items.findIndex(i => i.el === document.activeElement);
    if (e.key === "ArrowDown") { e.preventDefault(); focusItem(at + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); focusItem(at - 1); }
    else if (e.key === "Home") { e.preventDefault(); focusItem(0); }
    else if (e.key === "End") { e.preventDefault(); focusItem(items.length - 1); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (e.key === "Tab") close(false);
    else if (e.key.length === 1 && /\S/.test(e.key)) {          // type-ahead: jump to the next option starting with that letter
      const ch = e.key.toLowerCase(), n = items.length;
      for (let s = 1; s <= n; s++) { const k = (at + s + n) % n; if (items[k].o.text.toLowerCase().startsWith(ch)) { focusItem(k); break; } }
    }
  });

  refresh();
  return { el, refresh };
}

async function orderDetail(o) {
  // Proofs load alongside the items; a failed proof lookup (null) must never block the order details themselves.
  const proofsReq = o.status === "payment_review" ? api(`/api/orders/${o.id}/proofs`).then(r => r.proofs || []).catch(() => null) : Promise.resolve(undefined);
  const [{ items }, proofs] = await Promise.all([api(`/api/orders/${o.id}/items`), proofsReq]);
  return h("div", { class: "stack order-detail" }, h("div", { class: "stack" }, items.map(x => h("div", { class: "row between small" }, h("span", {}, `${x.quantity} × ${x.name}`), h("span", {}, money(x.line_total_minor))))),
    o.discount_minor ? h("div", { class: "row between small muted" }, h("span", {}, "Discounts applied"), h("span", {}, "−" + money(o.discount_minor))) : null,
    h("div", { class: "row between" }, h("b", {}, "Total"), h("b", {}, money(o.total_minor))), proofs !== undefined && proofBox(proofs));
}

/* ---------- payment proof preview (order details) ---------- */
// Proofs are private and served only by GET /api/payment-proofs/<id> to the signed-in buyer, owner, permitted staff or Platform Owner.
// The <img> loads that same-origin URL directly (the session cookie goes with it), which the page's img-src 'self' policy allows.
const proofSrc = id => `/api/payment-proofs/${encodeURIComponent(id)}`;

/** proofs: array from /api/orders/:id/proofs, or null when that lookup failed. */
function proofBox(proofs) {
  if (proofs === null) return h("div", { class: "notice small" }, "The payment proof could not be loaded. Close and reopen Details to try again.");
  if (!proofs.length) return h("div", { class: "notice small" }, "No payment proof on file for this order.");
  return h("div", { class: "proof-box stack" }, h("b", {}, proofs.length > 1 ? `${proofs.length} payment proofs submitted` : "Payment proof submitted"),
    h("div", { class: "proof-grid" }, proofs.map((p, i) => proofItem(p, i + 1))));
}

function proofItem(p, n) {
  const src = proofSrc(p.id), name = `Payment proof ${n}`, holder = h("figure", { class: "proof-item" });
  if (p.mime_type === "application/pdf") {          // a PDF cannot be previewed as an image: offer it as a download
    holder.append(h("p", { class: "muted small" }, `${name} is a PDF.`), h("a", { class: "button sm", href: src, download: `payment-proof-${n}.pdf` }, "Download PDF"));
    return holder;
  }
  const img = h("img", { class: "proof-img", src, alt: name, loading: "lazy", decoding: "async" });
  img.addEventListener("error", () => holder.replaceChildren(h("p", { class: "muted small" }, `${name} could not be loaded.`), h("a", { class: "button sm ghost", href: src, target: "_blank", rel: "noopener" }, "Open proof")));
  holder.append(h("button", { class: "proof-thumb", type: "button", "aria-label": `Enlarge ${name}`, onclick: () => openProofViewer({ src, name }) }, img), h("figcaption", { class: "muted small" }, "Tap the image to enlarge"));
  return holder;
}

let proofViewerOpen = false;
/** Full-screen proof view (reuses the .qr-lightbox shell): tap the image or use −/Reset/+ to zoom, scroll or drag to pan, Esc or Close to leave. */
function openProofViewer({ src, name }) {
  if (proofViewerOpen) return;
  proofViewerOpen = true;
  const opener = document.activeElement;
  let zoom = 1;
  const img = h("img", { class: "proof-zoom-img", src, alt: name, draggable: "false" });
  const msg = h("p", { class: "qr-zoom-msg", role: "status" });
  const stage = h("div", { class: "proof-stage" }, img);
  const setZoom = z => {
    zoom = Math.min(5, Math.max(1, z));
    img.style.width = zoom > 1 ? `${zoom * 100}%` : "";
    img.style.maxWidth = zoom > 1 ? "none" : "";
    img.style.maxHeight = zoom > 1 ? "none" : "";
    img.style.cursor = zoom > 1 ? "zoom-out" : "";
  };
  img.addEventListener("click", () => setZoom(zoom > 1 ? 1 : 2.5));
  img.addEventListener("error", () => { msg.textContent = "This proof could not be loaded."; });
  const btn = (text, label, fn) => h("button", { class: "qr-btn", type: "button", "aria-label": label, onclick: fn }, text);
  const closeBtn = btn("✕ Close", "Close the proof view", () => close());
  const box = h("div", { class: "qr-lightbox", role: "dialog", "aria-modal": "true", "aria-label": name },
    h("div", { class: "qr-bar" }, h("b", {}, name), closeBtn), stage, msg,
    h("div", { class: "qr-tools" }, btn("−", "Zoom out", () => setZoom(zoom / 1.5)), btn("Reset", "Reset zoom", () => setZoom(1)), btn("+", "Zoom in", () => setZoom(zoom * 1.5)),
      h("a", { class: "qr-btn primary", href: src, target: "_blank", rel: "noopener" }, "Open in new tab")),
    h("p", { class: "qr-zoom-hint" }, "Tap the image to zoom. Scroll or drag to move around when zoomed in."));
  const onKey = e => {
    if (e.key === "Escape") { e.preventDefault(); close(); }
    else if (e.key === "+" || e.key === "=") setZoom(zoom * 1.25);
    else if (e.key === "-") setZoom(zoom / 1.25);
    else if (e.key === "0") setZoom(1);
    else if (e.key === "Tab") {
      const f = [...box.querySelectorAll("button, a[href]")], first = f[0], last = f[f.length - 1];
      if (!box.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  };
  function close() {
    if (!proofViewerOpen) return;
    proofViewerOpen = false;
    document.removeEventListener("keydown", onKey, true); window.removeEventListener("popstate", close);
    document.documentElement.classList.remove("qr-lock"); box.remove();
    try { opener?.focus?.({ preventScroll: true }); } catch { /* element gone */ }
  }
  document.addEventListener("keydown", onKey, true); window.addEventListener("popstate", close);
  document.documentElement.classList.add("qr-lock"); document.body.append(box); closeBtn.focus({ preventScroll: true });
}

export async function customers(shop, _meta, _base, perms) {
  const r = await api(`/api/shops/${shop.id}/customers`);
  const notice = !r.loyaltyEnabled && !perms && h("div", { class: "notice small" }, "Loyalty progression is off, so tiers are not shown. You can enable it under Loyalty Tiers.");
  if (!r.customers.length) return h("div", { class: "stack" }, notice, empty("Customers appear here after they place an order."));
  let q = "";
  const results = h("div", {});
  const draw = () => {
    const needle = q.trim().toLowerCase();
    const rows = r.customers.filter(c => !needle || c.username.toLowerCase().includes(needle)).map(c => ({ cells: [h("b", {}, c.username), c.tier ? h("span", { class: "badge" }, (ICON[c.tier.icon] || "⭐") + " " + c.tier.name) : h("span", { class: "muted" }, "—"),
      `${c.completed} completed of ${c.ordersTotal}`, money(c.spendMinor), date(c.lastOrder) || "—"] }));
    results.replaceChildren(dataTable(["Customer", "Tier", "Orders", "Spent", "Last order"], rows, "No customers match."));
  };
  draw();
  return h("div", { class: "stack" }, notice, h("div", { class: "toolbar" }, h("input", { type: "search", placeholder: "Search customers", "aria-label": "Search customers", maxlength: "30", oninput: e => { q = e.target.value; draw(); } })), results);
}

async function loyalty(shop, meta) {
  const r = await api(`/api/shops/${shop.id}/loyalty`);
  const mode = r.settings.mode;
  const tierFields = (t = {}) => [{ name: "name", label: "Tier name", required: true, value: t.name, attrs: { maxlength: "30" } },
    { name: "thresholdOrders", label: "Completed orders needed", type: "number", value: t.threshold_orders ?? 0, attrs: { min: "0", step: "1" } },
    { name: "thresholdSpend", label: "Total spending needed (₱)", type: "number", value: t.threshold_spend_minor != null ? (t.threshold_spend_minor / 100).toFixed(2) : "0", attrs: { min: "0", step: "0.01" } },
    { name: "benefitPercent", label: "Discount for members (%)", type: "number", value: t.benefit_percent ?? 0, hint: "0 to 50. Optional.", attrs: { min: "0", max: "50", step: "1" } },
    { name: "icon", label: "Badge icon", type: "icons", options: meta.icons.map(i => [i]), value: t.icon || "star" }, { name: "color", label: "Badge color", type: "colors", options: meta.colors.map(c => [c]), value: meta.colors.includes(t.color) ? t.color : meta.colors[0] }];
  const tb = d => ({ name: d.name, thresholdOrders: Number(d.thresholdOrders), thresholdSpendMinor: pesosToMinor(d.thresholdSpend || 0), benefitPercent: Number(d.benefitPercent), icon: d.icon, color: d.color });
  const atLimit = r.limit !== null && r.tiers.length >= r.limit;
  return h("div", { class: "stack" }, h("div", { class: "notice small" }, "Loyalty progression is OFF by default. Only completed orders count; cancelled, rejected and refunded orders never do. ", r.premium ? "Premium: unlimited tiers." : `Free plan: up to ${r.limit} tiers.`),
    form([{ name: "enabled", label: "Enable loyalty progression for this shop", type: "checkbox", value: r.settings.enabled }, { name: "mode", label: "Progression is based on", type: "select", value: mode, options: [["orders", "Completed order count"], ["spending", "Cumulative spending"], ["both", "Both (customer must meet both)"]] }], "Save loyalty settings",
      async d => { await api(`/api/shops/${shop.id}/loyalty`, { method: "PUT", body: { enabled: d.enabled, mode: d.mode } }); toast("Saved."); state.render(); }),
    r.tiers.map((t, i) => h("div", { class: "item" }, h("div", { class: "row between" }, h("b", {}, (ICON[t.icon] || "⭐") + " " + t.name), !r.premium && i >= r.limit ? h("span", { class: "badge warn" }, "Inactive on Free plan") : h("span", { class: "badge ok" }, "Active")),
      h("div", { class: "muted small" }, `${t.threshold_orders} orders · ${money(t.threshold_spend_minor)} spent · ${t.benefit_percent}% off`),
      h("details", {}, h("summary", {}, "Edit"), form(tierFields(t), "Save tier", async d => { await api(`/api/shops/${shop.id}/loyalty/tiers/${t.id}`, { method: "PATCH", body: tb(d) }); toast("Saved."); state.render(); }, { class: "stack" })),
      h("button", { class: "button sm danger", onclick: act(async () => { if (!confirm("Delete this tier?")) throw new Error("Cancelled."); await api(`/api/shops/${shop.id}/loyalty/tiers/${t.id}`, { method: "DELETE" }); }, "Tier deleted.") }, "Delete"))),
    atLimit ? h("div", { class: "notice" }, `You have reached the Free plan limit of ${r.limit} tiers. `, h("a", { href: `/dashboard/${shop.id}/upgrade` }, "Upgrade to Premium"), " for unlimited tiers.")
      : h("details", {}, h("summary", {}, "＋ Add tier"), form(tierFields(), "Add tier", async d => { await api(`/api/shops/${shop.id}/loyalty/tiers`, { method: "POST", body: tb(d) }); toast("Tier added."); state.render(); })));
}

async function profile(shop, meta) {
  const media = async (kind, file) => { const fd = new FormData(); fd.append("file", file); await api(`/api/shops/${shop.id}/media/${kind}`, { method: "POST", form: fd }); toast("Uploaded."); state.render(); };
  const mediaBox = (kind, has) => h("div", { class: "item" }, h("b", {}, kind === "logo" ? "Custom logo (PNG/JPEG/WebP, 64–1024 px, max 150 KB)" : "Custom banner (600–2400 × 120–1200 px, max 500 KB)"), h("input", { type: "file", accept: "image/png,image/jpeg,image/webp", "aria-label": "Upload " + kind, onchange: e => e.target.files[0] && media(kind, e.target.files[0]).catch(err => toast(err.message, true)) }),
    !!has && h("button", { class: "button sm danger", onclick: act(() => api(`/api/shops/${shop.id}/media/${kind}`, { method: "DELETE" }), "Removed.") }, "Remove " + kind));
  return h("div", { class: "stack" }, form([{ name: "name", label: "Shop name", required: true, value: shop.name, attrs: { maxlength: "60" } }, { name: "category", label: "Offering", type: "select", value: meta.categories.includes(shop.category) ? shop.category : "", required: true, hint: meta.categories.includes(shop.category) ? null : "Your shop was set up before offerings were limited. Choose Robux via Plus, In-Game Gifting or Both, then save.", options: [...(meta.categories.includes(shop.category) ? [] : [["", "Choose an offering…"]]), ...meta.categories.map(c => [c, c === OFFERING_BOTH ? `Both (${offeringLabel(c)})` : c])] },
    { name: "description", label: "Description", type: "textarea", required: true, value: shop.description, attrs: { maxlength: "1500" } }, { name: "contactDetails", label: "Contact details (optional)", value: shop.contact_details, attrs: { maxlength: "200" } },
    { name: "icon", label: "Built-in logo", type: "icons", options: meta.icons.map(i => [i]), value: shop.icon }, { name: "accent", label: "Brand color", type: "colors", options: meta.colors.map(c => [c]), value: shop.accent }], "Save profile",
    async d => { await api(`/api/shops/${shop.id}/profile`, { method: "PUT", body: { name: d.name, category: d.category, description: d.description, contactDetails: d.contactDetails, icon: d.icon, accent: d.accent } }); toast("Profile saved."); state.render(); }),
    h("h2", {}, "Custom branding"), shop.premium ? h("div", { class: "stack" }, !meta.r2 && h("div", { class: "notice" }, "Custom uploads become available when the Platform Owner enables file storage (R2). Your built-in logo and colors keep working until then."), !!meta.r2 && mediaBox("logo", shop.has_logo), !!meta.r2 && mediaBox("banner", shop.has_banner)) : h("div", { class: "notice" }, "Custom logo and banner uploads are a Premium feature. Free shops use the built-in logos and colors above. ", h("a", { href: `/dashboard/${shop.id}/upgrade` }, "See Premium")));
}

async function discounts(shop) {
  const [{ discounts }, { products }] = await Promise.all([api(`/api/shops/${shop.id}/discounts`), api(`/api/shops/${shop.id}/products`)]);
  const rule = d => `${d.kind === "percent" ? d.amount + "% off" : money(d.amount) + " off"}${d.min_purchase_minor ? " · min " + money(d.min_purchase_minor) : ""}`;
  const when = d => [d.starts_at && "from " + date(d.starts_at), d.ends_at && "until " + date(d.ends_at)].filter(Boolean).join(" · ") || "Always on";
  const rows = discounts.map(d => ({
    cells: [h("b", {}, d.label), rule(d), d.product_name ? "Only " + d.product_name : "Whole order", when(d), d.active ? h("span", { class: "badge ok" }, "Active") : h("span", { class: "badge" }, "Paused")],
    actions: [h("button", { class: "button sm ghost", onclick: act(() => api(`/api/shops/${shop.id}/discounts/${d.id}`, { method: "PATCH", body: { active: !d.active } })) }, d.active ? "Pause" : "Resume"),
      h("button", { class: "button sm danger", onclick: act(async () => { if (!confirm("Delete this discount?")) throw new Error("Cancelled."); await api(`/api/shops/${shop.id}/discounts/${d.id}`, { method: "DELETE" }); }, "Deleted.") }, "Delete")]
  }));
  return h("div", { class: "stack" }, h("div", { class: "notice small" }, "When several discounts apply, the customer gets the single best one. Loyalty tier discounts are applied on top. A fixed discount comes off once per order (or once off the chosen product's total)."),
    h("details", { open: !discounts.length }, h("summary", {}, "＋ Add discount"), form([{ name: "label", label: "Label shown to customers", required: true, attrs: { maxlength: "40" } }, { name: "kind", label: "Type", type: "select", options: [["percent", "Percent off"], ["fixed", "Fixed amount off (₱)"]] },
      { name: "amount", label: "Amount (% or ₱)", type: "number", required: true, attrs: { min: "0.01", step: "0.01" } }, { name: "minPurchase", label: "Minimum purchase (₱, optional)", type: "number", attrs: { min: "0", step: "0.01" } },
      { name: "productId", label: "Applies to", type: "select", options: [["", "Whole order"], ...products.map(p => [p.id, p.name])] }, { name: "startsAt", label: "Starts (optional, UTC time)", type: "datetime-local" }, { name: "endsAt", label: "Ends (optional, UTC time)", type: "datetime-local" }], "Create discount",
      async d => { const pct = d.kind === "percent"; await api(`/api/shops/${shop.id}/discounts`, { method: "POST", body: { label: d.label, kind: d.kind, amount: pct ? Math.round(Number(d.amount)) : pesosToMinor(d.amount), minPurchaseMinor: d.minPurchase ? pesosToMinor(d.minPurchase) : 0, productId: d.productId || undefined, startsAt: d.startsAt || undefined, endsAt: d.endsAt || undefined } }); toast("Discount created."); state.render(); })),
    dataTable(["Offer", "Discount", "Applies to", "Schedule", "Status"], rows, "No discounts yet."));
}

/** Owner-only data export: orders or a customer summary as CSV or JSON, generated on demand by the Worker. Payment proofs and payment details are never part of it. */
function exportPanel(shop) {
  const msg = h("div", { class: "notice small", role: "status", hidden: true });
  const buttons = [];
  const show = (text, tone) => { msg.hidden = false; msg.className = "notice small" + (tone ? " " + tone : ""); msg.textContent = text; };
  const run = async (type, format) => {
    buttons.forEach(b => { b.disabled = true; });
    show("Preparing your export…");
    try {
      let res;
      try { res = await fetch(`/api/shops/${shop.id}/export?type=${type}&format=${format}`, { credentials: "same-origin" }); } catch { throw new Error("Network problem. Check your connection and try again."); }
      if (!res.ok) { const d = await res.json().catch(() => ({})); throw Object.assign(new Error(d.error || "Could not create the export."), { status: res.status }); }
      const blob = await res.blob(), name = (/filename="([^"]+)"/.exec(res.headers.get("content-disposition") || "") || [])[1] || `shop-${type}.${format}`;
      const url = URL.createObjectURL(blob), a = h("a", { href: url, download: name });
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000);
      show(res.headers.get("x-export-truncated") ? "Export downloaded. It holds the 5,000 most recent records; older ones are not included." : "Export downloaded.", "good");
    } catch (e) { show(e.message, e.status === 409 ? "warn" : "err"); }
    finally { buttons.forEach(b => { b.disabled = false; }); }
  };
  const btn = (text, type, format) => { const b = h("button", { class: "button sm ghost", type: "button", onclick: () => run(type, format) }, text); buttons.push(b); return b; };
  return h("section", { class: "panel stack" }, h("h2", {}, "Export shop data"),
    h("p", { class: "muted small" }, "Download your shop’s records, created when you ask and not stored anywhere. Orders include reference, status, customer username, items, amounts and dates. The customer summary lists each customer’s username, order counts and spend. Payment proofs, payment instructions and QR codes are never included."),
    h("div", { class: "row" }, btn("Orders (CSV)", "orders", "csv"), btn("Orders (JSON)", "orders", "json"), btn("Customers (CSV)", "customers", "csv"), btn("Customers (JSON)", "customers", "json")), msg);
}

async function settings(shop, meta) {
  return h("div", { class: "stack" }, visibilityCard(shop), form([{ name: "acceptingOrders", label: isHidden(shop) ? "Accept new orders (paused while the shop is closed & hidden; reopen above)" : "Accept new orders", type: "checkbox", value: !!shop.accepting_orders },
    { name: "proofRequired", label: meta.r2 ? "Require customers to submit payment proof" : "Require payment proof (unavailable until the platform enables file storage)", type: "checkbox", value: !!shop.proof_required && meta.r2, ...(meta.r2 ? {} : { attrs: { disabled: true } }) }, { name: "paymentInstructions", label: "Payment instructions shown to customers after ordering", type: "textarea", value: shop.payment_instructions, hint: "For example: GCash 09XX XXX XXXX, name, and what to put in the message. Never include passwords.", attrs: { maxlength: "600" } }], "Save settings",
    async d => { await api(`/api/shops/${shop.id}/settings`, { method: "PUT", body: { acceptingOrders: d.acceptingOrders, proofRequired: !!d.proofRequired && meta.r2, paymentInstructions: d.paymentInstructions } }); toast("Settings saved."); state.render(); }), ownerQrPanel(shop), exportPanel(shop));
}

async function upgrade(shop) {
  const [info, mine, tickets] = await Promise.all([api("/api/premium/info"), api("/api/premium/requests"), shopTickets(shop.id)]);
  const plans = [["1_month", "1 month"], ["12_months", "12 months"], ["lifetime", "Lifetime"]].filter(([k]) => info.prices[k]);
  const until = shop.premium_lifetime ? "Lifetime" : shop.premium_until ? "until " + date(shop.premium_until) : "";
  return h("div", { class: "stack" }, h("div", { class: "compare" },
    h("div", { class: "panel" }, h("h2", {}, "Free"), h("ul", { class: "plain" }, ["Shop, product and order management", "Basic discounts", "Customer loyalty (up to 4 tiers)", "Built-in logos and colors"].map(t => h("li", {}, t)))),
    h("div", { class: "panel" }, h("h2", {}, "Premium Shop ", premiumBadge()), h("ul", { class: "plain" }, ["Premium Subscriber badge", "Custom uploaded logo", "Custom shop banner", "Unlimited loyalty tiers", "More features over time"].map(t => h("li", {}, t))))),
    h("div", { class: "notice" }, shop.premium ? `This shop has Premium (${until}).` : shop.premium_suspended ? "Premium is suspended for this shop. Contact the platform." : "This shop is on the Free plan. Free shops stay fully usable; Premium is optional and belongs to this shop only.", " Premium does not grant Verified status."),
    info.salesEnabled && plans.length ? h("div", { class: "stack" }, h("h2", {}, "Buy Premium"),
      h("p", { class: "muted small" }, "You pay inside a private checkout (open for 30 minutes), upload your proof, and Premium starts when the Platform Owner approves your payment."),
      checkoutLauncher({ shops: [shop], shopId: shop.id, prices: info.prices, available: info.checkoutAvailable }))
      : h("div", { class: "notice" }, "Premium purchases are not open right now, or no plan is currently offered."),
    tickets,
    mine.requests.filter(r => r.target_id === shop.id).map(r => h("div", { class: "item" }, h("div", { class: "row between" }, h("b", {}, r.reference), statusBadge(r.status)), h("div", { class: "muted small" }, `${label(r.duration_code)} · ${money(r.amount_minor)} · ${date(r.created_at)}`), r.review_note && h("div", { class: "small" }, r.review_note))),
    mine.requests.some(r => r.target_id === shop.id) && h("div", { class: "notice small" }, "Older approved purchases are activated from your ", h("a", { href: "/notifications" }, "notifications"), " with one tap. No key to copy or type."),
    h("h2", {}, "Have a giveaway key?"), form([{ name: "key", label: "Giveaway key", required: true, attrs: { autocomplete: "off", placeholder: "RS-PREM-…" } }], "Activate Premium for this shop", async d => { await api("/api/premium/redeem", { method: "POST", body: { key: d.key, shopId: shop.id } }); toast("Premium activated!"); state.render(); }));
}

/* ===================== Platform Owner panel ===================== */
const OWNER_TABS = [["overview", "Overview"], ["applications", "Shop Applications"], ["shops", "Registered Shops"], ["customers", "Customers"], ["owners", "Shop Owners"], ["orders", "Orders"], ["promos", "Platform Promo Codes"], ["entitlements", "Premium Management"], ["premium", "Purchase Requests"], ["announcement", "Announcement Banner"], ["reports", "Reports & Moderation"], ["support", "Support Requests"], ["staff", "Staff Management"], ["settings", "Platform Settings"], ["audit", "Audit Logs"]];
/* ---- Owner sidebar (visual navigation only; every destination below already exists) ---- */
const SVG_NS = "http://www.w3.org/2000/svg";
const PATHS = {
  home: ["M3 11l9-8 9 8", "M5 10v10h5v-6h4v6h5V10"],
  applications: ["M6 3h9l4 4v14H6z", "M14 3v5h5", "M9 13h6M9 17h6"],
  shops: ["M5 8h14l-1 12H6z", "M9 8V6a3 3 0 0 1 6 0v2"],
  customers: ["M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z", "M2.5 20c0-3.3 2.9-5.5 6.5-5.5s6.5 2.2 6.5 5.5", "M16 4.5a3.5 3.5 0 0 1 0 6.5", "M18 14.8c2 .6 3.5 2.3 3.5 5.2"],
  owners: ["M12 3l8 3v6c0 4.5-3.2 7.8-8 9-4.8-1.2-8-4.5-8-9V6z", "M9 12l2 2 4-4"],
  orders: ["M3 4h2l2.4 11h10.2L20 7H6.2", "M9 20a1 1 0 1 0 0-.01M17 20a1 1 0 1 0 0-.01"],
  premium: ["M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z"],
  receipt: ["M6 3h12v18l-3-2-3 2-3-2-3 2z", "M9 8h6M9 12h6"],
  bell: ["M6 17v-6a6 6 0 0 1 12 0v6l1.5 2h-15z", "M10 21h4"],
  support: ["M4 13v-1a8 8 0 0 1 16 0v1", "M4 13h3v5H5a1 1 0 0 1-1-1z", "M20 13h-3v5h2a1 1 0 0 0 1-1z", "M18 18c0 2-2 3-5 3"],
  flag: ["M5 21V4", "M5 4h12l-2 4 2 4H5"],
  settings: ["M4 7h10M18 7h2M4 17h2M10 17h10", "M16 7m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0", "M8 17m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0"],
  audit: ["M9 4h6v3H9z", "M7 5.5H5v15h14v-15h-2", "M9 12h6M9 16h6"],
  chev: ["M6 9l6 6 6-6"], dbl: ["M11 6l-6 6 6 6M18 6l-6 6 6 6"], menu: ["M4 7h16M4 12h16M4 17h16"], close: ["M6 6l12 12M18 6L6 18"],
  box: ["M3.5 7.5L12 3l8.5 4.5v9L12 21l-8.5-4.5z", "M3.5 7.5L12 12l8.5-4.5", "M12 12v9"],
  tag: ["M3 12V4h8l10 10-8 8z", "M7.5 8.5h.01"],
  star: ["M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"],
  team: ["M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z", "M2.5 20c0-3.3 2.9-5.5 6.5-5.5s6.5 2.2 6.5 5.5", "M16 4.5a3.5 3.5 0 0 1 0 6.5", "M18 14.8c2 .6 3.5 2.3 3.5 5.2"],
  external: ["M14 4h6v6", "M20 4l-9 9", "M18 14v5H5V6h5"],
  check: ["M5 12.5l4.5 4.5L19 7.5"],
  gift: ["M4 9h16v4H4z", "M12 9v12", "M5 13v7h14v-7", "M12 9c-2.5 0-4-1-4-2.5S9 4 10.5 4C12 4 12 7 12 9z", "M12 9c2.5 0 4-1 4-2.5S15 4 13.5 4C12 4 12 7 12 9z"],
  coins: ["M12 5c-4.4 0-8 1.1-8 2.5S7.6 10 12 10s8-1.1 8-2.5S16.4 5 12 5z", "M4 7.5v4C4 13 7.6 14 12 14s8-1 8-2.5v-4", "M4 11.5v4C4 17 7.6 18 12 18s8-1 8-2.5v-4"],
  lock: ["M6 11h12v9H6z", "M8.5 11V8a3.5 3.5 0 0 1 7 0v3"]
};
export function icon(name, cls = "ico") {
  const s = document.createElementNS(SVG_NS, "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", focusable: "false", class: cls })) s.setAttribute(k, v);
  for (const d of PATHS[name] || []) { const p = document.createElementNS(SVG_NS, "path"); p.setAttribute("d", d); s.append(p); }
  return s;
}
const store = { get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable: state just won't persist */ } } };

/* ---- Shared workspace pieces: used by the Shop Owner dashboard and the Staff workspace (the Owner panel keeps its own shell above/below, untouched). ---- */
export const statCard = (n, t, ic, tone) => h("div", { class: "stat with-icon" }, h("span", { class: "stat-ico", style: `--tone:var(--${tone})`, "aria-hidden": "true" }, icon(ic)), h("div", {}, h("b", {}, n), h("span", {}, t)));

/** Responsive table: a real table on wide screens, stacked cards on phones (cells carry data-label).
 *  rows: [{ cells: [Node|string], actions?: Node[], detail?: () => Node|Promise<Node>, detailLabel? }]. An Actions column appears only when some row has actions or a detail. */
export function dataTable(cols, rows, emptyText) {
  if (!rows.length) return empty(emptyText || "Nothing to show.");
  const hasActions = rows.some(r => (r.actions && r.actions.length) || r.detail);
  const group = r => {
    const tb = h("tbody", {}), cells = r.cells.map((c, i) => h("td", { "data-label": cols[i] }, c));
    let detailRow = null;
    if (hasActions) {
      let toggle = null;
      if (r.detail) {
        const box = h("td", { colspan: String(cols.length + 1) });
        detailRow = h("tr", { class: "detail-row", hidden: true }, box);
        let loaded = false;
        toggle = h("button", { class: "button sm ghost", type: "button", "aria-expanded": "false", onclick: async () => {
          const open = detailRow.hidden; detailRow.hidden = !open; toggle.setAttribute("aria-expanded", String(open));
          if (!open || loaded) return;
          box.replaceChildren(loading());
          try { box.replaceChildren(await r.detail()); loaded = true; } catch (e) { box.replaceChildren(errorPanel(e)); }
        } }, r.detailLabel || "Details");
      }
      cells.push(h("td", { class: "cell-actions", "data-label": "" }, h("div", { class: "row" }, r.actions || [], toggle)));
    }
    tb.append(h("tr", {}, cells)); if (detailRow) tb.append(detailRow);
    return tb;
  };
  return h("div", { class: "table-wrap" }, h("table", { class: "data-table" }, h("thead", {}, h("tr", {}, [...cols, ...(hasActions ? ["Actions"] : [])].map(c => h("th", { scope: "col" }, c)))), rows.map(group)));
}

/** Sidebar layout shared with the Owner panel (same classes, so the collapse, groups and mobile drawer look and behave the same).
 *  cfg: { id, base, current, labels, groups: [[name, [[key, icon, href?, text?]]]], title, ariaLabel, eyebrow, heading, sub?, sideContext?, chips?, actions?, notices? }
 *  Returns the shell; shell.setBadge(key, n) puts a count on a sidebar link. Collapsed/open-group choices are remembered per workspace id. */
export function workspaceShell(cfg, body) {
  const sk = `rs_${cfg.id}_side`, gk = `rs_${cfg.id}_groups`, sid = `${cfg.id}-side`;
  const side = { collapsed: store.get(sk, false) === true, groups: store.get(gk, {}) };
  const shell = h("div", { class: "owner-shell ws-shell", "data-collapsed": String(side.collapsed), "data-drawer": "closed" });
  const toggle = h("button", { class: "side-toggle", type: "button", "aria-controls": sid }, icon("dbl"));
  const syncToggle = () => { const t = side.collapsed ? "Expand sidebar" : "Collapse sidebar"; toggle.setAttribute("aria-label", t); toggle.title = t; toggle.setAttribute("aria-expanded", String(!side.collapsed)); };
  syncToggle();
  toggle.addEventListener("click", () => { side.collapsed = !side.collapsed; shell.dataset.collapsed = String(side.collapsed); store.set(sk, side.collapsed); syncToggle(); });
  const closeBtn = h("button", { class: "side-close", type: "button", "aria-label": "Close menu" }, icon("close"));
  const menuBtn = h("button", { class: "icon-btn owner-menu", type: "button", "aria-expanded": "false", "aria-controls": sid }, icon("menu"), h("span", {}, "Menu"));
  const setDrawer = (open, refocus) => { shell.dataset.drawer = open ? "open" : "closed"; menuBtn.setAttribute("aria-expanded", String(open)); if (open) closeBtn.focus(); else if (refocus) menuBtn.focus(); };
  menuBtn.addEventListener("click", () => setDrawer(shell.dataset.drawer !== "open"));
  closeBtn.addEventListener("click", () => setDrawer(false, true));
  const backdrop = h("div", { class: "side-backdrop", onclick: () => setDrawer(false, true) });
  const link = ([key, ic, href, text]) => {
    const t = text || cfg.labels[key], cur = !href && key === cfg.current;
    return h("li", {}, h("a", { class: "side-link", "data-key": key, href: href || `${cfg.base}/${key}`, title: t, "aria-current": cur ? "page" : null }, icon(ic), h("span", { class: "side-label" }, t),
      href === "/notifications" && state.unread ? h("span", { class: "side-badge" }, String(state.unread)) : null));
  };
  const groups = cfg.groups.map(([name, items], i) => {
    const open = items.some(([k, , href]) => !href && k === cfg.current) || side.groups[name] !== false, gid = `${cfg.id}-g${i}`;
    const grp = h("div", { class: "side-group", "data-open": String(open) });
    const btn = h("button", { class: "side-group-btn", type: "button", "aria-expanded": String(open), "aria-controls": gid }, h("span", {}, name), icon("chev", "ico chev"));
    btn.addEventListener("click", () => { const o = grp.dataset.open !== "true"; grp.dataset.open = String(o); btn.setAttribute("aria-expanded", String(o)); side.groups[name] = o; store.set(gk, side.groups); });
    grp.append(btn, h("div", { class: "side-group-body" }, h("ul", { class: "side-list", id: gid }, items.map(link))));
    return grp;
  });
  const nav = h("nav", { class: "owner-side", id: sid, "aria-label": cfg.ariaLabel }, h("div", { class: "side-head" }, h("span", { class: "side-title" }, cfg.title), toggle, closeBtn), cfg.sideContext, groups);
  nav.addEventListener("click", e => { if (e.target.closest("a")) setDrawer(false); });
  nav.addEventListener("keydown", e => { if (e.key === "Escape" && shell.dataset.drawer === "open") { e.preventDefault(); setDrawer(false, true); } });
  shell.append(nav, backdrop, h("div", { class: "owner-main" }, h("div", { class: "owner-bar" }, menuBtn),
    h("header", { class: "owner-head ws-head" }, h("div", { class: "ws-head-main" }, h("p", { class: "eyebrow" }, cfg.eyebrow), h("h1", {}, cfg.heading), cfg.sub && h("p", { class: "muted ws-sub" }, cfg.sub), cfg.chips && h("div", { class: "row ws-chips" }, cfg.chips)),
      cfg.actions && h("div", { class: "ws-actions" }, cfg.actions)),
    cfg.notices, body));
  shell.setBadge = (key, n) => {
    const a = shell.querySelector(`.side-link[data-key="${key}"]`); if (!a) return;
    a.querySelector(".side-badge")?.remove();
    if (n) a.append(h("span", { class: "side-badge", "aria-label": `${n} open` }, n > 99 ? "99+" : String(n)));
  };
  return shell;
}

const TAB_LABEL = Object.fromEntries(OWNER_TABS);
/* [section key, icon, optional href, optional label]. Same destinations as the old tab bar, plus the existing Notifications page from the main nav. */
const SIDE_GROUPS = [
  ["General", [["overview", "home"], ["applications", "applications"], ["shops", "shops"], ["customers", "customers"], ["owners", "owners"], ["orders", "orders"], ["promos", "receipt"]]],
  ["Premium", [["entitlements", "premium"], ["premium", "receipt"]]],
  ["Communications", [["notifications", "bell", "/notifications", "Notifications"], ["announcement", "bell"], ["support", "support"]]],
  ["System", [["reports", "flag"], ["staff", "team"], ["settings", "settings"], ["audit", "audit"]]]
];
function ownerShell(section, body, view = { groups: SIDE_GROUPS, title: "Owner panel", labels: TAB_LABEL }) {
  const side = { collapsed: store.get("rs_owner_side", false) === true, groups: store.get("rs_owner_groups", {}) };
  const shell = h("div", { class: "owner-shell", "data-collapsed": String(side.collapsed), "data-drawer": "closed" });
  const toggle = h("button", { class: "side-toggle", type: "button", "aria-controls": "owner-side" }, icon("dbl"));
  const syncToggle = () => { const t = side.collapsed ? "Expand sidebar" : "Collapse sidebar"; toggle.setAttribute("aria-label", t); toggle.title = t; toggle.setAttribute("aria-expanded", String(!side.collapsed)); };
  syncToggle();
  toggle.addEventListener("click", () => { side.collapsed = !side.collapsed; shell.dataset.collapsed = String(side.collapsed); store.set("rs_owner_side", side.collapsed); syncToggle(); });
  const closeBtn = h("button", { class: "side-close", type: "button", "aria-label": "Close menu" }, icon("close"));
  const menuBtn = h("button", { class: "icon-btn owner-menu", type: "button", "aria-expanded": "false", "aria-controls": "owner-side" }, icon("menu"), h("span", {}, "Menu"));
  const setDrawer = (open, refocus) => { shell.dataset.drawer = open ? "open" : "closed"; menuBtn.setAttribute("aria-expanded", String(open)); if (open) closeBtn.focus(); else if (refocus) menuBtn.focus(); };
  menuBtn.addEventListener("click", () => setDrawer(shell.dataset.drawer !== "open"));
  closeBtn.addEventListener("click", () => setDrawer(false, true));
  const backdrop = h("div", { class: "side-backdrop", onclick: () => setDrawer(false, true) });
  const link = ([key, ic, href, text]) => {
    const t = text || view.labels[key] || TAB_LABEL[key], cur = !href && key === section;
    return h("li", {}, h("a", { class: "side-link", href: href || `/owner/${key}`, title: t, "aria-current": cur ? "page" : null }, icon(ic), h("span", { class: "side-label" }, t),
      href === "/notifications" && state.unread ? h("span", { class: "side-badge" }, String(state.unread)) : null));
  };
  const groups = view.groups.map(([name, items], i) => {
    const open = items.some(([k, , href]) => !href && k === section) || side.groups[name] !== false, gid = "side-g" + i;
    const grp = h("div", { class: "side-group", "data-open": String(open) });
    const btn = h("button", { class: "side-group-btn", type: "button", "aria-expanded": String(open), "aria-controls": gid }, h("span", {}, name), icon("chev", "ico chev"));
    btn.addEventListener("click", () => { const o = grp.dataset.open !== "true"; grp.dataset.open = String(o); btn.setAttribute("aria-expanded", String(o)); side.groups[name] = o; store.set("rs_owner_groups", side.groups); });
    grp.append(btn, h("div", { class: "side-group-body" }, h("ul", { class: "side-list", id: gid }, items.map(link))));
    return grp;
  });
  const nav = h("nav", { class: "owner-side", id: "owner-side", "aria-label": view.title }, h("div", { class: "side-head" }, h("span", { class: "side-title" }, view.title), toggle, closeBtn), groups);
  nav.addEventListener("click", e => { if (e.target.closest("a")) setDrawer(false); });
  nav.addEventListener("keydown", e => { if (e.key === "Escape" && shell.dataset.drawer === "open") { e.preventDefault(); setDrawer(false, true); } });
  const title = view.labels[section] || TAB_LABEL[section] || view.title;
  shell.append(nav, backdrop, h("div", { class: "owner-main" },
    h("div", { class: "owner-bar" }, menuBtn),
    h("header", { class: "owner-head" }, h("p", { class: "eyebrow" }, view.title), h("h1", {}, title)),
    body));
  return shell;
}
/* What each staff designation sees. The Worker enforces the same limits; this only decides which links to draw. */
const STAFF_VIEWS = {
  moderator: { title: "Moderator panel", sections: ["reports", "support"], labels: { support: "Disputes" }, notice: "You can review reports, moderate products and handle order disputes. Everything else is reserved for the Platform Owner." },
  customer_support: { title: "Support panel", sections: ["support"], labels: { support: "Support Requests" }, notice: "You can answer support requests and appeals and take live support chats. Everything else is reserved for the Platform Owner." }
};
export async function ownerPage(show, section = "overview") {
  const isOwner = state.me?.role === "platform_owner", ps = state.platformStaff, sv = !isOwner && ps ? STAFF_VIEWS[ps.designation] : null;
  if (!isOwner && !sv) return show(h("div", { class: "section stack narrow" }, h("h1", {}, "Not available"), h("p", { class: "muted" }, "This area is only for the Platform Owner and RoShop staff."), h("a", { class: "button", href: "/" }, "Back to marketplace")));
  if (sv && !sv.sections.includes(section)) return go(`/owner/${sv.sections[0]}`, true);
  const view = sv ? { title: sv.title, labels: sv.labels, groups: [[ps.label, sv.sections.map(k => [k, k === "reports" ? "flag" : "support"])]] } : undefined;
  const body = h("div", { class: "stack" }, loading());
  show(ownerShell(section, body, view));
  const fn = { overview: oOverview, applications: oApplications, shops: oShops, customers: () => oUsers("customer"), owners: () => oUsers("shop_owner"), orders: oOrders, promos: oPromos, announcement: oAnnouncement, entitlements: oEntitlements, premium: oPremium, reports: oReports, support: oSupport, staff: oStaff, settings: oSettings, audit: oAudit }[section];
  if (!fn || (sv && !sv.sections.includes(section))) return body.replaceChildren(empty("Unknown section."));
  const lead = sv ? [h("div", { class: "notice small" }, sv.notice)] : [];
  try { body.replaceChildren(...lead, await fn()); } catch (e) { body.replaceChildren(errorPanel(e, () => state.render())); }
}
async function oOverview() {
  const o = await api("/api/admin/overview");
  const st = (n, t, ic, tone) => h("div", { class: "stat with-icon" }, h("span", { class: "stat-ico", style: `--tone:var(--${tone})`, "aria-hidden": "true" }, icon(ic)), h("div", {}, h("b", {}, n), h("span", {}, t)));
  return h("div", { class: "stats" }, st(o.shops, "Active shops", "shops", "accent"), st(o.customers, "Customers", "customers", "gift"), st(o.shopOwners, "Shop owners", "owners", "robux"), st(o.orders, "Orders", "orders", "ok"), st(o.pendingApplications, "Applications to review", "applications", "warn"), st(o.pendingPremiumRequests, "Premium requests", "premium", "warn"), st(o.openReports, "Open reports", "flag", "bad"), st(o.openSupport, "Open support requests", "support", "accent-strong"));
}
async function oApplications() {
  const { applications } = await api("/api/admin/applications");
  const review = (a, status, needNote) => h("button", { class: "button sm" + (status === "rejected" ? " danger" : status === "approved" ? "" : " ghost"), onclick: act(async () => {
    let note = ""; if (needNote) { note = prompt("Note for the applicant (required):") || ""; if (!note.trim()) throw new Error("A note is required."); }
    await api(`/api/admin/applications/${a.id}/review`, { method: "POST", body: { status, note } });
  }, "Application updated.") }, { approved: "Approve", rejected: "Reject", requires_changes: "Request changes", under_review: "Mark under review" }[status]);
  return h("div", { class: "stack" }, applications.length ? applications.map(a => { const open = ["pending_approval", "under_review", "requires_changes"].includes(a.status);
    return h("article", { class: "item" }, h("div", { class: "row between" }, h("b", {}, a.shop_name), statusBadge(a.status)), h("div", { class: "muted small" }, `${a.tracking_ref} · by ${a.applicant_username} · ${offeringLabel(a.category)} · ${date(a.created_at)}`), h("p", {}, a.description), h("p", { class: "muted small" }, "Sells: " + a.products_overview), a.contact_details && h("p", { class: "muted small" }, "Contact: " + a.contact_details), a.review_note && h("div", { class: "notice small" }, a.review_note),
      open && h("div", { class: "row" }, review(a, "under_review"), review(a, "requires_changes", true), review(a, "rejected", true), review(a, "approved"))); }) : empty("No applications yet."));
}
async function oShops() {
  const { shops } = await api("/api/admin/shops"), post = (id, path, body) => act(() => api(`/api/admin/shops/${id}/${path}`, { method: "POST", body }), "Updated.");
  return h("div", { class: "stack" }, shops.length ? shops.map(s => h("article", { class: "item" }, h("div", { class: "row between" }, h("b", {}, s.name), h("span", { class: "row" }, statusBadge(s.status), s.visibility && s.visibility !== "public" ? h("span", { class: "badge warn" }, "Hidden by owner") : null, s.verified ? verifiedBadge() : null, s.premium ? premiumBadge() : null)), h("div", { class: "muted small" }, `${s.uid} · owner ${s.owner_username} · ${offeringLabel(s.category)}`),
    h("div", { class: "row" }, h("button", { class: "button sm ghost", onclick: post(s.id, "verified", { verified: !s.verified }) }, s.verified ? "Remove Verified" : "Grant Verified"),
      h("button", { class: "button sm ghost", onclick: act(() => api(`/api/partner/shops/${s.id}`, { method: "POST", body: { partner: !s.is_official_partner } }), "Updated.") }, s.is_official_partner ? "Revoke Official Partner" : "Make Official Partner"),
      h("button", { class: "button sm ghost", onclick: post(s.id, "premium-suspended", { suspended: !s.premium_suspended }) }, s.premium_suspended ? "Restore Premium" : "Suspend Premium"),
      h("button", { class: "button sm danger", onclick: post(s.id, "status", { status: s.status === "active" ? "suspended" : "active" }) }, s.status === "active" ? "Suspend shop" : "Reactivate shop")),
    productsBox(s.id))) : empty("No shops yet."));
}
async function oPremium() {
  const { requests } = await api("/api/admin/premium-requests"), keyBox = h("div", {});
  const rev = (r, status) => h("button", { class: "button sm" + (status === "rejected" ? " danger" : status === "approved" ? "" : " ghost"), onclick: async () => {
    try { const note = status === "rejected" ? prompt("Reason (shown to the shop owner):") || "" : "";
      const res = await api(`/api/admin/premium-requests/${r.id}/review`, { method: "POST", body: { status, note } });
      toast(res.message || "Updated."); state.render();
    } catch (e) { toast(e.message, true); } } }, { approved: "Approve & send to buyer", rejected: "Reject", under_review: "Mark under review" }[status]);
  const keyLive = r => r.key_status === "unused" || r.key_status === "redeemed";
  const delivery = r => r.key_status && h("span", { class: "badge " + ({ unused: "warn", redeemed: "ok" }[r.key_status] || "bad") }, ({ unused: "Delivered · awaiting activation", redeemed: "Premium activated", expired: "Activation expired", revoked: "Activation revoked" })[r.key_status] || label(r.key_status));
  const reqs = requests.length ? requests.map(r => h("article", { class: "item" }, h("div", { class: "row between" }, h("b", {}, `${r.reference} — ${r.shop_name || "shop"}`), h("span", { class: "row" }, delivery(r), statusBadge(r.status))), h("div", { class: "muted small" }, `${r.username} · ${label(r.duration_code)} · ${money(r.amount_minor)} · ${r.payment_method}${r.transaction_reference ? " · ref " + r.transaction_reference : ""} · ${date(r.created_at)}${r.key_status === "unused" && r.key_expires_at ? " · activate by " + r.key_expires_at.slice(0, 16) + " UTC" : ""}`), r.proof_note && h("p", { class: "small" }, r.proof_note),
    ["pending", "under_review"].includes(r.status) ? h("div", { class: "row" }, r.status === "pending" && rev(r, "under_review"), rev(r, "rejected"), rev(r, "approved")) : r.status === "approved" && h("div", { class: "row" },
      !keyLive(r) && h("button", { class: "button sm ghost", onclick: act(async () => { const res = await api(`/api/admin/premium-requests/${r.id}/reissue-key`, { method: "POST", body: {} }); toast(res.message); }, null) }, "Send a new activation"),
      r.key_status === "unused" && h("button", { class: "button sm danger", onclick: act(async () => { if (!confirm("Revoke the unused activation for this request?")) throw new Error("Cancelled."); await api(`/api/admin/premium-requests/${r.id}/revoke-key`, { method: "POST", body: {} }); }, "Unused activation revoked.") }, "Revoke unused activation")))) : empty("No Premium requests.");
  return h("div", { class: "stack" }, keyBox, h("h2", {}, "Purchase requests"), reqs, h("h2", {}, "Giveaway & promo keys"), await oKeys(keyBox));
}
/** Platform Owner: generate giveaway keys (shown once) and review every key's history and status. */
async function oKeys(keyBox) {
  const { keys } = await api("/api/admin/premium-keys");
  const gen = form([
    { name: "plan", label: "Plan type", type: "select", options: [["months", "Timed: a number of months"], ["lifetime", "Lifetime"]] },
    { name: "months", label: "Number of months (whole number, 1 or more)", type: "number", value: "1", hint: "Any whole number: 2, 3, 6, 9, 12, 18, 24 … The time starts when the customer activates the key. Ignored for Lifetime.", attrs: { min: "1", step: "1", inputmode: "numeric" } },
    { name: "count", label: "How many keys (1–50)", type: "number", value: "1", attrs: { min: "1", max: "50", inputmode: "numeric" } },
    { name: "label", label: "Internal label (optional)", hint: "For your records only, e.g. “December giveaway”.", attrs: { maxlength: "120" } },
    { name: "recipientUsername", label: "Bind to a username (optional)", hint: "Leave empty for keys anyone can redeem.", attrs: { maxlength: "24", autocomplete: "off" } },
    { name: "transferable", label: "Transferable: anyone holding the key may redeem it", type: "checkbox" },
    { name: "validityHours", label: "Valid for (hours, default 48)", type: "number", attrs: { min: "1", max: "720", placeholder: "48", inputmode: "numeric" } }
  ], "Generate keys", async d => {
    // Whole months only (1 or more); the Worker validates again and is the real authority.
    const months = d.plan === "lifetime" ? null : (() => { const m = Number(d.months); if (d.months === "" || !Number.isInteger(m) || m < 1) throw new Error("Enter a whole number of months, 1 or more."); return m; })();
    const res = await api("/api/admin/premium-keys", { method: "POST", body: { ...(months === null ? { duration: "lifetime" } : { durationMonths: months }), count: d.count, label: d.label, recipientUsername: d.recipientUsername, transferable: d.transferable, validityHours: d.validityHours } });
    const durationText = months === null ? "Lifetime" : `${months} month${months === 1 ? "" : "s"}`;
    const text = res.keys.join("\n");
    keyBox.replaceChildren(h("div", { class: "panel stack" }, h("h2", {}, `${res.keys.length} key${res.keys.length === 1 ? "" : "s"} generated`), h("div", { class: "keylist" }, res.keys.map(k => h("code", {}, k))), h("p", {}, h("b", {}, "Duration: "), durationText, months === null ? " (never expires once activated)" : " (counted from the day each key is activated)"), h("p", { class: "muted" }, res.message, res.expiresAt ? ` Valid until ${res.expiresAt.slice(0, 16)} UTC.` : ""), h("div", { class: "row" }, h("button", { class: "button", type: "button", onclick: () => copyText(text) }, res.keys.length === 1 ? "Copy key" : "Copy all"), h("button", { class: "button ghost", type: "button", onclick: () => state.render() }, "I copied them: refresh history"))));
    keyBox.scrollIntoView();
  });
  /* Live readout of the selected duration. Display only: the Worker re-validates the real value. */
  const planEl = gen.elements.plan, monthsEl = gen.elements.months, picked = h("p", { class: "duration-pick", role: "status", "aria-live": "polite" });
  monthsEl.closest("label").after(picked);
  const span = n => { const y = Math.floor(n / 12), m = n % 12; return [y && `${y.toLocaleString()} year${y === 1 ? "" : "s"}`, m && `${m} month${m === 1 ? "" : "s"}`].filter(Boolean).join(" "); };
  const syncDuration = () => {
    const life = planEl.value === "lifetime", v = monthsEl.value.trim(), n = Number(v);
    monthsEl.disabled = life; picked.className = "duration-pick";
    if (life) { picked.textContent = "Selected: Lifetime. Premium never expires once activated."; return; }
    if (!v || !Number.isInteger(n) || n < 1) { picked.classList.add("err"); picked.textContent = "Enter a whole number of months, 1 or more."; return; }
    if (n > 12000) { picked.classList.add("err"); picked.textContent = "The longest timed key is 12,000 months. Use Lifetime for anything longer."; return; }
    picked.textContent = `Selected: ${n} month${n === 1 ? "" : "s"}${n >= 12 ? ` (${span(n)})` : ""}. Counted from the day the key is activated, and added after any Premium time the shop still has.`;
  };
  planEl.addEventListener("change", syncDuration); monthsEl.addEventListener("input", syncDuration); syncDuration();
  const rows = keys.length ? keys.map(k => h("article", { class: "item" }, h("div", { class: "row between" }, h("b", {}, k.label || (k.kind === "purchase" ? "Purchase " + (k.purchase_reference || "") : "Giveaway key")), h("span", { class: "row" }, h("span", { class: "badge" }, k.kind === "purchase" ? "Purchase" : "Giveaway"), statusBadge(k.status))),
    h("div", { class: "muted small" }, [label(k.duration_code), k.recipient_username && "for " + k.recipient_username, k.kind === "giveaway" && (k.transferable ? "transferable" : "bound"), k.shop_name && "shop " + k.shop_name, "issued " + date(k.created_at), k.status === "unused" && k.expires_at && "expires " + k.expires_at.slice(0, 16) + " UTC", k.status === "expired" && k.expires_at && "expired " + k.expires_at.slice(0, 16) + " UTC", k.redeemed_at && `activated ${date(k.redeemed_at)}${k.redeemed_by_username ? " by " + k.redeemed_by_username : ""}`, k.revoked_at && "revoked " + date(k.revoked_at)].filter(Boolean).join(" · ")),
    k.status === "unused" && h("div", { class: "row" }, h("button", { class: "button sm danger", onclick: act(async () => { if (!confirm("Revoke this unused key?")) throw new Error("Cancelled."); await api(`/api/admin/premium-keys/${k.id}/revoke`, { method: "POST", body: {} }); }, "Key revoked.") }, "Revoke")))) : [empty("No Premium keys yet.")];
  return h("div", { class: "stack" }, h("div", { class: "notice small" }, "Keys are stored as hashes. Generating a key never activates Premium; Premium starts when the key is used. Purchased keys go straight to the buyer's inbox and are never shown."), gen, h("h2", {}, "Key history"), ...rows);
}
async function oSettings() {
  const [{ settings: s }, r2] = await Promise.all([api("/api/admin/settings"), api("/api/admin/r2")]), save = (key, value) => api("/api/admin/settings", { method: "POST", body: { key, value } });
  const price = (k, t) => ({ name: k, label: t + " price (₱)", type: "number", value: s[k] ? (Number(s[k]) / 100).toFixed(2) : "", attrs: { min: "0", step: "0.01" } });
  const bound = r2.proofsBucketBound || r2.mediaBucketBound;
  return h("div", { class: "stack" }, h("div", { class: bound ? "notice small" : "notice err small" }, `R2 file storage is ${r2.enabled ? "ENABLED" : "OFF"}. Buckets bound to the Worker: proofs ${r2.proofsBucketBound ? "yes" : "no"}, shop images ${r2.mediaBucketBound ? "yes" : "no"}. ${bound ? "" : "Add the R2 bindings in Cloudflare before turning it on."} While it is off, no files are uploaded or stored and custom logos/banners are unavailable.`),
    h("div", { class: "notice small" }, "Premium purchases stay closed until you set at least one price, turn sales on, add at least one active payment method (below) and enable R2 file storage for proof uploads."),
    form([{ name: "r2_enabled", label: "Enable R2 file storage (payment proofs, Premium logos and banners)", type: "checkbox", value: s.r2_enabled === "true" },
      { name: "premium_available_1_month", label: "Offer the 1 month plan", type: "checkbox", value: s.premium_available_1_month !== "false" }, { name: "premium_available_12_months", label: "Offer the 12 months plan", type: "checkbox", value: s.premium_available_12_months !== "false" }, { name: "premium_available_lifetime", label: "Offer the Lifetime plan", type: "checkbox", value: s.premium_available_lifetime !== "false" },
      { name: "premium_sales_enabled", label: "Open Premium Shop sales", type: "checkbox", value: s.premium_sales_enabled === "true" }, { name: "shop_premium_enabled", label: "Premium Shop feature enabled", type: "checkbox", value: s.shop_premium_enabled === "true" },
      { name: "custom_logo_uploads_enabled", label: "Allow custom logo uploads", type: "checkbox", value: s.custom_logo_uploads_enabled === "true" }, { name: "custom_banner_uploads_enabled", label: "Allow custom banner uploads", type: "checkbox", value: s.custom_banner_uploads_enabled === "true" },
      price("premium_price_1_month", "1 month"), price("premium_price_12_months", "12 months"), price("premium_price_lifetime", "Lifetime")], "Save settings",
      async d => { for (const k of ["r2_enabled", "premium_available_1_month", "premium_available_12_months", "premium_available_lifetime", "premium_sales_enabled", "shop_premium_enabled", "custom_logo_uploads_enabled", "custom_banner_uploads_enabled"]) await save(k, String(d[k]));
        for (const k of ["premium_price_1_month", "premium_price_12_months", "premium_price_lifetime"]) if (d[k] !== "") await save(k, String(pesosToMinor(d[k])));
        toast("Settings saved."); }),
    await paymentMethodsManager());
}
/** Platform Owner: platform-wide promo codes (separate from every shop's own codes). */
async function oPromos() {
  const [{ codes }, { shops }] = await Promise.all([api("/api/admin/promo-codes"), api("/api/admin/shops")]);
  const eligible = shops.filter(s => s.status === "active");
  const picker = (selected = []) => h("details", {}, h("summary", {}, "Choose the eligible shops"), h("div", { class: "perm-grid shop-list" }, eligible.map(s => h("label", { class: "check" }, h("input", { type: "checkbox", "data-shop": s.id, checked: selected.includes(s.id) }), s.name))));
  const chosen = f => [...f.querySelectorAll("input[data-shop]:checked")].map(i => i.dataset.shop);
  const fields = (c = {}) => [
    ...(c.id ? [] : [{ name: "code", label: "Code customers type", required: true, hint: "3–24 letters, numbers, hyphens or underscores. Not case sensitive.", attrs: { maxlength: "24", autocomplete: "off", autocapitalize: "characters" } }]),
    { name: "label", label: "Label (optional)", value: c.label, attrs: { maxlength: "40" } },
    { name: "kind", label: "Type", type: "select", value: c.kind, options: [["percent", "Percent off"], ["fixed", "Fixed amount off (₱)"]] },
    { name: "amount", label: "Amount (% or ₱)", type: "number", required: true, value: c.id ? (c.kind === "percent" ? c.amount : (c.amount / 100).toFixed(2)) : "", attrs: { min: "0.01", step: "0.01", inputmode: "decimal" } },
    { name: "minPurchase", label: "Minimum purchase (₱, optional)", type: "number", value: c.minPurchaseMinor ? (c.minPurchaseMinor / 100).toFixed(2) : "", attrs: { min: "0", step: "0.01", inputmode: "decimal" } },
    { name: "startsAt", label: "Starts (UTC time; empty = now)", type: "datetime-local", value: c.id ? dtLocal(c.startsAt) : "" },
    { name: "expiresAt", label: "Ends (UTC time)", type: "datetime-local", required: true, value: c.id ? dtLocal(c.expiresAt) : "" },
    { name: "maxRedemptions", label: "Total uses allowed across all shops (optional)", type: "number", value: c.maxRedemptions ?? "", attrs: { min: "1", step: "1", inputmode: "numeric" } },
    { name: "perCustomerLimit", label: "Uses per customer", type: "number", value: c.perCustomerLimit ?? 1, attrs: { min: "1", step: "1", inputmode: "numeric" } },
    { name: "allShops", label: "Available in every shop", type: "checkbox", value: c.id ? c.allShops : true }
  ];
  const body = (d, f) => ({ ...(d.code ? { code: d.code } : {}), label: d.label, kind: d.kind, amount: d.kind === "percent" ? Math.round(Number(d.amount)) : pesosToMinor(d.amount), minPurchaseMinor: d.minPurchase ? pesosToMinor(d.minPurchase) : 0,
    ...(d.startsAt ? { startsAt: d.startsAt } : {}), expiresAt: d.expiresAt, maxRedemptions: d.maxRedemptions === "" ? null : Number(d.maxRedemptions), perCustomerLimit: Number(d.perCustomerLimit) || 1, allShops: !!d.allShops, ...(d.allShops ? {} : { shopIds: chosen(f) }) });
  const withPicker = (c, submit, text) => { const f = form(fields(c ?? {}), text, async (d, m, fm) => submit(body(d, fm))); f.insertBefore(picker(c?.shopIds || []), f.querySelector(".hp")); return f; };
  const TONE = { live: ["ok", "Live"], scheduled: ["warn", "Starts later"], exhausted: ["warn", "Fully redeemed"], expired: ["bad", "Expired"], disabled: ["", "Deactivated"] };
  const row = c => { const [tone, text] = TONE[c.state] || ["", label(c.state)]; return h("article", { class: "item" },
    h("div", { class: "row between" }, h("b", { class: "promo-code" }, c.code), h("span", { class: "badge " + tone }, text)),
    h("div", { class: "muted small" }, [c.kind === "percent" ? c.amount + "% off" : money(c.amount) + " off", c.minPurchaseMinor && "min " + money(c.minPurchaseMinor), c.label, `${c.startsAt.slice(0, 16)} to ${c.expiresAt.slice(0, 16)} UTC`, c.allShops ? "every shop" : `${c.shopIds.length} shop${c.shopIds.length === 1 ? "" : "s"}`, `${c.redeemed}${c.maxRedemptions ? " of " + c.maxRedemptions : ""} used`, c.discountedMinor && money(c.discountedMinor) + " discounted"].filter(Boolean).join(" · ")),
    h("div", { class: "row tools" }, h("button", { class: "button sm ghost", onclick: act(() => api(`/api/admin/promo-codes/${c.id}`, { method: "PATCH", body: { active: !c.active } }), c.active ? "Code deactivated." : "Code activated.") }, c.active ? "Deactivate" : "Activate")),
    h("details", {}, h("summary", {}, "Edit"), withPicker(c, async b => { await api(`/api/admin/promo-codes/${c.id}`, { method: "PATCH", body: (({ code, ...r }) => r)(b) }); toast("Code updated."); state.render(); }, "Save changes"))); };
  return h("div", { class: "stack tools" }, h("div", { class: "notice small" }, "Platform codes are yours alone: shop owners and staff cannot create or change them. A code works only in the shops you choose, only inside its dates and limits, and comes off after the shop’s own discount and any loyalty benefit. Shop promo codes are managed by each shop and are separate."),
    h("details", { open: !codes.length }, h("summary", {}, "＋ Create a platform promo code"), withPicker(null, async b => { await api("/api/admin/promo-codes", { method: "POST", body: b }); toast("Promo code created."); state.render(); }, "Create promo code")),
    codes.length ? codes.map(row) : empty("No platform promo codes yet."));
}
/** Platform Owner: the global announcement banner shown across the public pages. */
async function oAnnouncement() {
  const { announcement: a, limits } = await api("/api/admin/announcement");
  const UNITS = [["seconds", "Seconds", 1], ["minutes", "Minutes", 60], ["hours", "Hours", 3600], ["days", "Days", 86400]];
  const nice = s => { for (const [, name, m] of [...UNITS].reverse()) if (s % m === 0 && s >= m) return `${s / m} ${name.toLowerCase().replace(/s$/, s / m === 1 ? "" : "s")}`; return `${s} seconds`; };
  const utc = ms => new Date(ms).toISOString().slice(0, 19).replace("T", " ") + " UTC";
  const TONE = { active: "ok", inactive: "", expired: "bad" };
  const f = form([
    { name: "text", label: "Announcement text (plain text)", type: "textarea", required: true, value: a?.text || "", attrs: { maxlength: String(limits.maxText), rows: "3" } },
    { name: "amount", label: "Show it for", type: "number", required: true, value: a ? (a.durationSeconds % 86400 === 0 ? a.durationSeconds / 86400 : a.durationSeconds % 3600 === 0 ? a.durationSeconds / 3600 : a.durationSeconds % 60 === 0 ? a.durationSeconds / 60 : a.durationSeconds) : 30, attrs: { min: "1", step: "1", inputmode: "numeric" } },
    { name: "unit", label: "Unit", type: "select", value: a ? (a.durationSeconds % 86400 === 0 ? "days" : a.durationSeconds % 3600 === 0 ? "hours" : a.durationSeconds % 60 === 0 ? "minutes" : "seconds") : "seconds", options: UNITS.map(([v, l]) => [v, l]) }
  ], a ? "Publish replacement" : "Publish announcement", async d => {
    const secs = Number(d.amount) * UNITS.find(u => u[0] === d.unit)[2];
    if (!Number.isInteger(secs) || secs < limits.minSeconds || secs > limits.maxSeconds) throw new Error("Choose a duration from 5 seconds up to 30 days.");
    if (!confirm("Publish this announcement on every public page?")) throw new Error("Cancelled.");
    await api("/api/admin/announcement", { method: "POST", body: { text: d.text, durationSeconds: secs } }); toast("Published. Visitors see it within about 5 seconds."); state.render();
  });
  return h("div", { class: "stack tools" },
    h("div", { class: "notice small" }, "The banner appears at the top of every public StoreFront page. It is plain text, lasts 30 seconds unless you choose longer (up to 30 days) and disappears by itself. Publishing, replacing or clearing takes about 5 seconds to reach visitors who already have a page open."),
    h("section", { class: "panel" }, h("h2", {}, "Current announcement"),
      a ? [h("div", { class: "row" }, h("span", { class: "badge " + (TONE[a.status] || "") }, label(a.status))),
        h("p", { class: "announce-preview" }, a.text),
        h("div", { class: "muted small" }, `Duration: ${nice(a.durationSeconds)} · Published ${utc(a.publishedAt)} · ${a.status === "expired" ? "Expired" : a.status === "inactive" ? "Was due to end" : "Ends"} ${utc(a.expiresAt)}`),
        h("div", { class: "row" }, a.status === "active" && h("button", { class: "button ghost", onclick: act(async () => { if (!confirm("Stop showing this announcement now?")) throw new Error("Cancelled."); await api("/api/admin/announcement/deactivate", { method: "POST", body: {} }); }, "Announcement deactivated.") }, "Deactivate now"),
          h("button", { class: "button danger", onclick: act(async () => { if (!confirm("Clear this announcement completely?")) throw new Error("Cancelled."); await api("/api/admin/announcement", { method: "DELETE" }); }, "Announcement cleared.") }, "Clear"))]
        : h("p", { class: "muted" }, "No announcement is set.")),
    h("h2", {}, a ? "Update or replace" : "Publish a new announcement"), f);
}
async function oAudit() {
  const { logs } = await api("/api/admin/audit");
  return h("div", { class: "stack" }, logs.map(l => h("div", { class: "item small" }, h("b", {}, l.action), h("span", { class: "muted" }, `${l.actor || "system"} · ${l.target_type} ${l.target_id} · ${l.result} · ${l.created_at}`))));
}

function productsBox(shopId) {
  const box = h("div", { class: "stack" });
  return h("details", { ontoggle: async e => { if (!e.target.open || box.children.length) return; try { const { products } = await api(`/api/admin/shops/${shopId}/products`);
    box.replaceChildren(products.length ? products.map(p => h("div", { class: "row between small" }, h("span", {}, p.name, " ", p.moderated ? h("span", { class: "badge bad" }, "Hidden by moderation") : null),
      h("button", { class: "button sm ghost", onclick: act(() => api(`/api/admin/products/${p.id}/moderate`, { method: "POST", body: { hidden: !p.moderated } }), "Updated.") }, p.moderated ? "Restore" : "Hide")) ) : "No products."); } catch (err) { box.replaceChildren(errorPanel(err)); } } }, h("summary", {}, "Products (moderation)"), box);
}
async function oUsers(role) {
  const { users } = await api("/api/admin/users?role=" + role);
  return h("div", { class: "stack" }, h("div", { class: "notice small" }, "Suspending an account blocks login only. It never changes the account's shops, Premium or Verified status; those are separate actions."),
    users.length ? users.map(u => h("div", { class: "item" }, h("div", { class: "row between" }, h("b", {}, u.username), statusBadge(u.status)), h("div", { class: "muted small" }, `${u.uid} · joined ${date(u.created_at)} · ${u.orders} orders · ${u.shops} shops`),
      h("button", { class: "button sm " + (u.status === "active" ? "danger" : "ghost"), onclick: act(async () => { const note = u.status === "active" ? prompt("Reason (kept in the audit log):") : ""; if (u.status === "active" && !note) throw new Error("A reason is required."); await api(`/api/admin/users/${u.id}/status`, { method: "POST", body: { status: u.status === "active" ? "suspended" : "active", note } }); }, "Updated.") }, u.status === "active" ? "Suspend account" : "Restore account"))) : empty("No accounts."));
}
async function oOrders() {
  const holder = h("div", { class: "stack" }), seg = h("div", { class: "seg", role: "group", "aria-label": "Order type" });
  let cur = "shop";
  const shopOrders = async () => {
    const { orders } = await api("/api/admin/orders");
    return h("div", { class: "stack" }, orders.length ? orders.map(o => h("div", { class: "item" }, h("div", { class: "row between" }, h("b", {}, o.reference), statusBadge(o.status)), h("div", { class: "muted small" }, `${o.shop_name} · ${o.customer_username} · ${money(o.total_minor)} · ${date(o.created_at)}`), o.open_disputes ? h("span", { class: "badge warn" }, "Open dispute") : null)) : empty("No orders yet."));
  };
  const draw = async () => {
    seg.replaceChildren(...[["shop", "Shop Orders"], ["premium", "Premium Activation"]].map(([k, t]) => h("button", { type: "button", class: "seg-btn", "aria-pressed": String(cur === k), onclick: () => { if (cur !== k) { cur = k; draw(); } } }, t)));
    holder.replaceChildren(loading());
    try { holder.replaceChildren(cur === "shop" ? await shopOrders() : await ownerActivations()); } catch (e) { holder.replaceChildren(errorPanel(e, draw)); }
  };
  await draw();
  return h("div", { class: "stack" }, seg, holder);
}
async function oEntitlements() {
  const { entitlements } = await api("/api/admin/entitlements");
  return h("div", { class: "stack" }, h("div", { class: "notice small" }, "Suspending Premium only removes Premium features for that shop. The shop, its products, orders, customer access and Verified status are untouched."),
    entitlements.length ? entitlements.map(e => h("div", { class: "item" }, h("div", { class: "row between" }, h("b", {}, e.name), h("span", { class: "row" }, statusBadge(e.status), e.premium_suspended ? h("span", { class: "badge bad" }, "Premium suspended") : null)), h("div", { class: "muted small" }, `${e.uid} · owner ${e.owner_username} · ${e.premium_lifetime ? "Lifetime" : e.premium_until ? "until " + date(e.premium_until) : "no active plan"} · ${e.unused_keys} unused key(s)`),
      h("button", { class: "button sm ghost", onclick: act(() => api(`/api/admin/shops/${e.id}/premium-suspended`, { method: "POST", body: { suspended: !e.premium_suspended } }), "Updated.") }, e.premium_suspended ? "Restore Premium" : "Suspend Premium"))) : empty("No Premium entitlements yet."));
}
async function oReports() {
  const { reports } = await api("/api/admin/reports");
  const rv = (r, status) => h("button", { class: "button sm ghost", onclick: act(async () => { const note = status === "under_review" ? "" : prompt("Internal note:") || ""; await api(`/api/admin/reports/${r.id}/review`, { method: "POST", body: { status, note } }); }, "Report updated.") }, label(status));
  return h("div", { class: "stack" }, h("div", { class: "notice small" }, "Reports never suspend anything automatically. Use Registered Shops or Shop Owners to act, then close the report here."),
    reports.length ? reports.map(r => h("article", { class: "item" }, h("div", { class: "row between" }, h("b", {}, `${r.reference} — ${r.target_type}: ${r.target_name || "removed"}`), statusBadge(r.status)), h("div", { class: "muted small" }, `${label(r.category)} · by ${r.reporter} · ${date(r.created_at)}`), h("p", {}, r.description), r.internal_note && h("div", { class: "notice small" }, r.internal_note),
      ["submitted", "under_review"].includes(r.status) && h("div", { class: "row" }, r.status === "submitted" && rv(r, "under_review"), rv(r, "actioned"), rv(r, "dismissed")))) : empty("No reports."));
}
/* ---- Staff Management (Platform Owner only). The Worker re-checks the owner role on every call; nothing here grants access. ---- */
const PERM_TEXT = { reports: "review reports", moderation: "hide or restore products", disputes: "handle order disputes", support_requests: "answer support requests and appeals", live_support: "take live support chats" };
async function oStaff() {
  if (state.me?.role !== "platform_owner") return empty("Only the Platform Owner can manage staff.");
  const { staff, designations } = await api("/api/admin/staff");
  const info = Object.fromEntries(designations.map(d => [d.key, d]));
  /* Runs one change: disables the row's controls so a double tap cannot send it twice, then refreshes. */
  const run = (controls, fn, ok) => async () => {
    if (controls.some(c => c.disabled)) return;
    controls.forEach(c => { c.disabled = true; });
    try { await fn(); toast(ok); state.render(); }
    catch (e) { toast(e.message, true); controls.forEach(c => { c.disabled = false; }); }
  };
  const addForm = form([
    { name: "username", label: "Account username", required: true, hint: "The exact username of an existing account. They are notified and can use the Staff panel right away.", attrs: { autocomplete: "off", autocapitalize: "none", autocorrect: "off", spellcheck: "false", maxlength: "24", minlength: "6", pattern: "[A-Za-z0-9_-]{6,24}" } },
    { name: "designation", label: "Designation", type: "select", value: "customer_support", options: designations.map(d => [d.key, d.label]) }
  ], "Add to staff", async (d, msg, f) => {
    const username = String(d.username || "").trim();
    if (!/^[A-Za-z0-9_-]{6,24}$/.test(username)) throw new Error("Usernames are 6-24 characters: letters, numbers, underscores (_) or hyphens (-).");
    await api("/api/admin/staff", { method: "POST", body: { username, designation: d.designation } });
    toast(`${username} was added as ${info[d.designation]?.label || "staff"}.`); state.render();
  }, { class: "panel stack" });
  const row = m => {
    const pick = h("select", { "aria-label": `Designation for ${m.username}` }, designations.map(d => h("option", { value: d.key, selected: d.key === m.designation }, d.label)));
    const toggle = h("button", { class: "button sm ghost", type: "button" }, m.status === "active" ? "Disable" : "Enable");
    const del = h("button", { class: "button sm danger", type: "button" }, "Remove");
    const all = [pick, toggle, del];
    pick.addEventListener("change", () => {
      if (pick.value === m.designation) return;
      if (!confirm(`Change ${m.username} to ${info[pick.value].label}? Their access changes immediately.`)) { pick.value = m.designation; return; }
      run(all, () => api(`/api/admin/staff/${m.id}`, { method: "PATCH", body: { designation: pick.value } }), "Designation updated.")();
    });
    toggle.addEventListener("click", run(all, () => api(`/api/admin/staff/${m.id}`, { method: "PATCH", body: { status: m.status === "active" ? "disabled" : "active" } }), m.status === "active" ? "Access disabled." : "Access enabled."));
    del.addEventListener("click", () => {
      if (!confirm(`Remove ${m.username} from staff? They lose all staff access immediately. Their account stays as it is.`)) return;
      run(all, () => api(`/api/admin/staff/${m.id}`, { method: "DELETE" }), "Staff access removed.")();
    });
    return { cells: [h("div", {}, h("b", {}, m.username), h("div", { class: "muted small" }, m.uid)),
      h("div", { class: "stack" }, h("span", { class: "badge " + (m.designation === "moderator" ? "warn" : "ok") }, info[m.designation]?.label || m.designation), pick),
      h("span", { class: "row" }, statusBadge(m.status), m.accountStatus !== "active" ? h("span", { class: "badge bad" }, "Account " + m.accountStatus) : null),
      h("div", { class: "small" }, `Added ${date(m.assignedAt)}${m.assignedBy ? " by " + m.assignedBy : ""}`, h("div", { class: "muted" }, `Updated ${date(m.updatedAt)}`))],
      actions: [toggle, del] };
  };
  return h("div", { class: "stack" },
    h("div", { class: "notice small" }, "You are the Platform Owner: you keep full access and are the only person who can add, change, disable or remove staff. Staff can never manage other staff."),
    h("div", { class: "stats" }, ...designations.map(d => h("div", { class: "stat" }, h("div", {}, h("b", {}, String(staff.filter(s => s.designation === d.key && s.status === "active").length)), h("span", {}, `Active · ${d.label}`))))),
    h("section", { class: "ws-card stack" }, h("h2", {}, "Designations"),
      ...designations.map(d => h("p", { class: "small" }, h("b", {}, d.label + ": "), d.permissions.map(p => PERM_TEXT[p] || p).join(", ") + "."))),
    h("section", { class: "ws-card stack" }, h("h2", {}, "Add staff"), addForm),
    h("section", { class: "ws-card stack" }, h("h2", {}, `Staff roster (${staff.length})`),
      dataTable(["Staff", "Designation", "Status", "Assigned"], staff.map(row), "No staff yet. Add an account above to give it the Moderator or Customer Support designation.")));
}
/* ---- Live support: waiting chats (Platform Owner and Customer Support) and availability settings (Platform Owner only). ---- */
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
async function liveSupportPanel() {
  const owner = state.me?.role === "platform_owner";
  if (!owner && !state.platformStaff?.permissions?.includes("live_support")) return null;
  const queueBox = h("div", { class: "stack" }), card = h("section", { class: "ws-card ls-card" }, h("div", { class: "row between" }, h("h2", {}, "Live chats")));
  const refresh = h("button", { class: "button sm ghost", type: "button" }, "Refresh");
  card.firstChild.append(refresh); card.append(queueBox);
  const since = t => { const m = Math.max(0, Math.round((Date.now() - t) / 60000)); return m < 1 ? "just now" : m + " min ago"; };
  async function loadQueue() {
    try {
      const { chats, liveAvailable } = await api("/api/admin/support-live/queue");
      const view = !liveAvailable ? empty("Live chat is not available on this deployment.") : chats.length ? chats.map(c => h("div", { class: "ls-row" },
        h("div", {}, h("b", {}, c.customer || "Customer"), h("div", { class: "muted small" }, `Started ${since(c.createdAt)}${c.agent ? " · " + c.agent : ""}`)),
        h("span", { class: "row" }, statusBadge(c.status === "active" ? "processing" : "pending"), h("button", { class: "button sm", type: "button", onclick: () => openAgentChat(c.id, c.customer) }, c.mine ? "Return to Session" : c.status === "active" ? "Open" : "Join chat")))) : empty("No one is waiting right now.");
      // A chat this agent is handling stays open while they browse the panel: say so, with a way straight back into the full-size session view.
      const mine = liveAvailable ? chats.find(c => c.mine && c.status === "active") : null;
      queueBox.replaceChildren(...[mine ? sessionBanner(mine.id, "agent", mine.customer) : null, view].flat().filter(Boolean));   // one node or a list of rows; a bare array would be rendered as text
    } catch (e) { queueBox.replaceChildren(h("div", { class: "notice err" }, e.message)); }
  }
  refresh.addEventListener("click", loadQueue); await loadQueue();
  const timer = setInterval(() => { if (!card.isConnected) clearInterval(timer); else loadQueue(); }, 10000);
  if (!owner) return card;

  let s; try { s = await api("/api/admin/support-settings"); } catch (e) { return h("div", { class: "stack" }, card, h("div", { class: "notice err" }, e.message)); }
  const cfg = s.config;
  const live = h("input", { type: "checkbox", checked: cfg.liveEnabled }), away = h("input", { type: "checkbox", checked: cfg.requestsWhileAway });
  const override = h("select", { "aria-label": "Availability" }, [["auto", "Follow the schedule"], ["available", "Always available"], ["away", "Always away"]].map(([v, l]) => h("option", { value: v, selected: v === cfg.override }, l)));
  const msg = h("textarea", { maxlength: "500", rows: "3", "aria-label": "Away message" }, cfg.awayMessage);
  const days = cfg.days.map(d => ({ on: h("input", { type: "checkbox", checked: d.on }), from: h("input", { type: "time", value: d.from, required: true }), to: h("input", { type: "time", value: d.to, required: true }) }));
  const save = h("button", { class: "button", type: "submit" }, "Save support settings"), out = h("p", { class: "form-msg", role: "status" });
  const f = h("form", { class: "stack", onsubmit: async e => {
    e.preventDefault(); if (save.disabled) return; save.disabled = true; out.className = "form-msg"; out.textContent = "";
    try {
      await api("/api/admin/support-settings", { method: "PUT", body: { liveEnabled: live.checked, requestsWhileAway: away.checked, override: override.value, awayMessage: msg.value.trim(),
        tzOffsetMin: -new Date().getTimezoneOffset(), days: days.map(d => ({ on: d.on.checked, from: d.from.value, to: d.to.value })) } });
      out.className = "form-msg good"; out.textContent = "Saved."; toast("Support settings saved.");
    } catch (er) { out.className = "form-msg err"; out.textContent = er.message; }
    finally { save.disabled = false; }
  } },
    h("label", { class: "check" }, live, "Enable Live Support (customers can start a live chat while you are available)"),
    h("label", { class: "field" }, "Availability", override),
    h("label", { class: "check" }, away, "Allow Support Requests While Away"),
    h("label", { class: "field" }, "Away message", msg),
    h("fieldset", { class: "field" }, h("legend", {}, "Weekly schedule (your local time)"), h("div", { class: "ls-days" }, days.map((d, i) => h("div", { class: "ls-day" }, h("label", {}, d.on, DAY_NAMES[i]), d.from, d.to)))),
    save, out);
  const settings = h("section", { class: "ws-card ls-card" }, h("h2", {}, "Live support settings"), h("p", { class: "muted small" }, `Right now: ${s.onlineNow ? "Online" : "Away"}${s.liveAvailable ? "" : " · live chat is not available on this deployment"}.`), f);
  return h("div", { class: "stack" }, card, settings);
}
async function oSupport() {
  const { requests } = await api("/api/admin/support");
  const rv = (q, status) => h("button", { class: "button sm ghost", onclick: act(async () => { const note = status === "in_review" ? "" : prompt("Message to the user (they can see this):") || ""; await api(`/api/admin/support/${q.id}/respond`, { method: "POST", body: { status, note } }); }, "Updated.") }, label(status));
  return h("div", { class: "stack" }, await liveSupportPanel(), requests.length ? requests.map(q => h("article", { class: "item" }, h("div", { class: "row between" }, h("b", {}, `${q.reference} — ${label(q.kind)}`), statusBadge(q.status)), h("div", { class: "muted small" }, `${q.username}${q.order_reference ? " · order " + q.order_reference : ""}${q.shop_name ? " · shop " + q.shop_name : ""} · ${date(q.created_at)}`), h("b", {}, q.subject), h("p", {}, q.message), q.staff_note && h("div", { class: "notice small" }, q.staff_note),
    ["open", "in_review"].includes(q.status) && h("div", { class: "row" }, q.status === "open" && rv(q, "in_review"), rv(q, "resolved"), rv(q, "closed")))) : empty("No support requests."));
}
