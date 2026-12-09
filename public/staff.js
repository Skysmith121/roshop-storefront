// Staff workspace (/staff): the shop(s) a person works for, their granted permissions, and only the tools those permissions allow.
// The Worker re-checks every permission on every request; hiding a link or button here is convenience, not security.
// Staff never receive owner-only data (revenue, products, settings, staff list, billing) or anything from the platform: this page only calls
// /api/staff/mine plus the shop endpoints the Worker already gates by permission (orders, customers, promo codes) for the shop they are assigned to.
import { state, api, h, money, date, toast, loading, errorPanel, go, statusBadge } from "./core.js";
import { orders, customers, workspaceShell, dataTable } from "./dashboard.js";
import { shopPromos, permChips } from "./shoptools.js";

const INFO = {
  overview: ["Overview", "Your work queue for this shop."],
  orders: ["Orders", "Handle the orders you are allowed to see and update."],
  customers: ["Customers", "Customers of this shop."],
  promos: ["Promo Codes", "Create and manage this shop’s promo codes."],
  access: ["My access", "What you can do in this shop."]
};
const OPEN_STATUSES = ["awaiting_payment", "pending", "payment_review", "processing"];
const gate = (show, title, text, a) => show(h("div", { class: "section stack narrow" }, h("h1", {}, title), h("p", { class: "muted" }, text), a));
const respond = (id, accept) => async () => { try { await api(`/api/staff/${id}/respond`, { method: "POST", body: { accept } }); toast(accept ? "You joined the team." : "Invitation declined."); await state.refreshMe?.(); state.render(); } catch (e) { toast(e.message, true); } };

export async function staffPage(show, shopId, section) {
  if (!state.me) return gate(show, "Please log in", "Log in to open your staff workspace.", h("a", { class: "button", href: "/login?next=/staff" }, "Log in"));
  const m = await api("/api/staff/mine");
  const invites = m.invitations.length ? h("section", { class: "ws-card tools" }, h("h2", {}, "Invitations"), m.invitations.map(i => h("article", { class: "item" },
    h("div", { class: "row between" }, h("b", {}, i.shopName), h("span", { class: "badge warn" }, "Invited")),
    h("p", { class: "muted small" }, `${i.ownerUsername} invited you to help run this shop. If you accept you will get only these permissions:`), permChips(i.permissions),
    h("div", { class: "row" }, h("button", { class: "button", onclick: respond(i.id, true) }, "Accept"), h("button", { class: "button ghost", onclick: respond(i.id, false) }, "Decline"))))) : null;
  if (!m.shops.length) return show(h("div", { class: "section stack" }, h("h1", {}, "Staff workspace"), invites, !invites && h("div", { class: "empty" }, "You are not staff for any shop. A shop owner can invite you by your username.")));

  const mem = m.shops.find(s => s.shopId === shopId);
  if (!mem) return go(`/staff/${m.shops[0].shopId}/overview`, true);
  const perms = new Set(mem.permissions), base = `/staff/${mem.shopId}`;
  const shop = { id: mem.shopId, uid: mem.shopUid, name: mem.shopName, status: mem.shopStatus };
  // Only what the assigned permissions allow; "access" (own permissions, leave shop) is always there.
  const work = [["overview", "home"], perms.has("orders_view") && ["orders", "orders"], perms.has("customers_view") && ["customers", "customers"]].filter(Boolean);
  const tools = [perms.has("promos_manage") && ["promos", "receipt"]].filter(Boolean);
  const groups = [["Work", work], tools.length && ["Tools", tools], ["Account", [["access", "lock"], ["notifications", "bell", "/notifications", "Notifications"]]]].filter(Boolean);
  const allowed = [...work, ...tools, ["access"]].map(x => x[0]);
  if (!section || !allowed.includes(section)) return go(`${base}/overview`, true);

  const info = INFO[section], body = h("div", { class: "stack" }, loading());
  const picker = m.shops.length > 1 && h("select", { "aria-label": "Choose shop", onchange: e => go(`/staff/${e.target.value}/overview`) }, m.shops.map(s => h("option", { value: s.shopId, selected: s.shopId === mem.shopId }, s.shopName)));
  const canUpdate = perms.has("orders_update");
  const shell = workspaceShell({
    id: "staff", base, current: section, labels: Object.fromEntries(Object.entries(INFO).map(([k, v]) => [k, v[0]])), groups,
    title: "Staff workspace", ariaLabel: "Staff workspace", eyebrow: `${mem.shopName} · Staff workspace`, heading: info[0], sub: info[1],
    sideContext: h("div", { class: "side-context" }, h("b", {}, mem.shopName), h("span", {}, `Owner: ${mem.ownerUsername}`)),
    chips: [statusBadge(mem.shopStatus), h("span", { class: "badge" }, "Staff"), perms.has("orders_view") && !canUpdate && h("span", { class: "badge warn" }, "Orders: view only")],
    actions: [picker],
    notices: [invites, mem.shopStatus !== "active" && h("div", { class: "notice err" }, "This shop is suspended. You can look, but changes are blocked.")]
  }, body);
  show(shell);

  // One orders request, shared by the sidebar badge, Overview and Orders (only when the permission allows it).
  const ordersP = perms.has("orders_view") ? api(`/api/shops/${mem.shopId}/orders`) : null;
  if (ordersP) { ordersP.then(r => shell.setBadge("orders", r.orders.filter(o => OPEN_STATUSES.includes(o.status)).length)).catch(() => {}); ordersP.catch(() => {}); }
  const pages = {
    overview: () => overview(mem, perms, base, ordersP),
    orders: () => orders(shop, { ordersP }, null, perms),
    customers: () => customers(shop, null, null, perms),
    promos: () => shopPromos(shop),
    access: () => access(mem, perms)
  };
  try { body.replaceChildren(await pages[section]()); }
  catch (e) { body.replaceChildren(errorPanel(e, () => state.render())); }
}

async function overview(mem, perms, base, ordersP) {
  const tasks = [
    perms.has("orders_view") && [`${base}/orders`, "orders", perms.has("orders_update") ? "Handle orders" : "View orders"],
    perms.has("customers_view") && [`${base}/customers`, "customers", "View customers"],
    perms.has("promos_manage") && [`${base}/promos`, "receipt", "Manage promo codes"]
  ].filter(Boolean);
  let queue = null;
  if (ordersP) {
    try {
      const { orders: list } = await ordersP;
      const n = (...s) => list.filter(o => s.includes(o.status)).length;
      const tile = (status, count, text, hot) => h("a", { class: "attn" + (hot && count ? " hot" : ""), href: `${base}/orders?status=${status}` }, h("b", {}, count), h("span", {}, text));
      const next = list.filter(o => o.status === "payment_review" || o.status === "processing").slice(0, 6)
        .map(o => ({ cells: [h("b", {}, o.reference), o.customer_username, date(o.created_at), money(o.total_minor), statusBadge(o.status)] }));
      queue = h("div", { class: "stack" },
        h("section", { class: "stack" }, h("h2", {}, "Orders needing attention"), h("div", { class: "attn-grid" },
          tile("payment_review", n("payment_review"), "Payment proof to review", true), tile("awaiting_payment", n("awaiting_payment", "pending"), "Awaiting payment", false), tile("processing", n("processing"), "Being processed", true))),
        h("section", { class: "stack" }, h("div", { class: "row between" }, h("h2", {}, "Next up"), h("a", { class: "button sm ghost", href: `${base}/orders?status=action` }, "Open orders")),
          dataTable(["Order", "Customer", "Placed", "Total", "Status"], next, "Nothing is waiting on you right now.")));
    } catch { queue = h("div", { class: "notice small" }, "Your orders could not be loaded here. Open the Orders page to see the details."); }
  }
  return h("div", { class: "stack" },
    queue || h("div", { class: "notice" }, "Your role does not include viewing orders. Use the tools below, or ask the shop owner if you need more access."),
    tasks.length ? h("section", { class: "ws-card" }, h("h2", {}, "Your tasks"), h("div", { class: "row tools" }, tasks.map(([href, , text], i) => h("a", { class: "button" + (i ? " ghost" : ""), href }, text)))) : null,
    h("p", { class: "muted small" }, "New invitations and order messages also appear under ", h("a", { href: "/notifications" }, "Notifications"), ". See ", h("a", { href: `${base}/access` }, "My access"), " for exactly what you can do here."));
}

async function access(mem, perms) {
  const leave = async () => {
    if (!confirm(`Leave ${mem.shopName}? You will lose access until the owner invites you again.`)) return;
    try { await api(`/api/staff/${mem.id}/leave`, { method: "POST", body: {} }); toast("You left the team."); await state.refreshMe?.(); go("/staff", true); } catch (e) { toast(e.message, true); }
  };
  return h("div", { class: "stack" },
    h("section", { class: "ws-card" }, h("h2", {}, "Your permissions"), h("p", { class: "muted small" }, `You work for ${mem.shopName} (owner: ${mem.ownerUsername}${mem.since ? `, since ${date(mem.since)}` : ""}). You can only see and do the following:`), permChips(mem.permissions),
      h("p", { class: "muted small" }, "Shop settings, products, staff and billing are managed by the shop owner.")),
    h("section", { class: "ws-card" }, h("h2", {}, "Leave this shop"), h("p", { class: "muted small" }, "You will lose access immediately. The owner can invite you again later."),
      h("div", { class: "row" }, h("button", { class: "button sm danger", onclick: leave }, "Leave this shop"))));
}
