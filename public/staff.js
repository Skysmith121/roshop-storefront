// Staff workspace (/staff): the shop(s) a person works for, their granted permissions, and only the tools those permissions allow.
// The Worker re-checks every permission on every request; hiding a tab here is convenience, not security.
import { state, api, h, money, toast, loading, empty, errorPanel, go, statusBadge } from "./core.js";
import { orders, customers } from "./dashboard.js";
import { shopPromos, permChips, PERM_LABEL } from "./shoptools.js";

const tabsEl = (base, list, current) => h("nav", { class: "tabs", "aria-label": "Sections" }, list.map(([k, t]) => h("a", { href: `${base}/${k}`, "aria-current": k === current ? "page" : null }, t)));
const gate = (show, title, text, a) => show(h("div", { class: "section stack narrow" }, h("h1", {}, title), h("p", { class: "muted" }, text), a));
const respond = (id, accept) => async () => { try { await api(`/api/staff/${id}/respond`, { method: "POST", body: { accept } }); toast(accept ? "You joined the team." : "Invitation declined."); await state.refreshMe?.(); state.render(); } catch (e) { toast(e.message, true); } };

export async function staffPage(show, shopId, section) {
  if (!state.me) return gate(show, "Please log in", "Log in to open your staff workspace.", h("a", { class: "button", href: "/login?next=/staff" }, "Log in"));
  const m = await api("/api/staff/mine");
  const invites = m.invitations.length && h("section", { class: "stack tools" }, h("h2", {}, "Invitations"), m.invitations.map(i => h("article", { class: "item" },
    h("div", { class: "row between" }, h("b", {}, i.shopName), h("span", { class: "badge warn" }, "Invited")),
    h("p", { class: "muted small" }, `${i.ownerUsername} invited you to help run this shop. If you accept you will get only these permissions:`), permChips(i.permissions),
    h("div", { class: "row" }, h("button", { class: "button", onclick: respond(i.id, true) }, "Accept"), h("button", { class: "button ghost", onclick: respond(i.id, false) }, "Decline")))));
  if (!m.shops.length) return show(h("div", { class: "section stack" }, h("h1", {}, "Staff workspace"), invites || h("div", { class: "empty" }, "You are not staff for any shop. A shop owner can invite you by your username.")));

  const mem = m.shops.find(s => s.shopId === shopId);
  if (!mem) return go(`/staff/${m.shops[0].shopId}/overview`, true);
  const perms = new Set(mem.permissions), base = `/staff/${mem.shopId}`;
  const shop = { id: mem.shopId, uid: mem.shopUid, name: mem.shopName, status: mem.shopStatus };
  const tabs = [["overview", "Overview"], perms.has("orders_view") && ["orders", "Orders"], perms.has("customers_view") && ["customers", "Customers"], perms.has("promos_manage") && ["promos", "Promo Codes"]].filter(Boolean);
  if (!section || !tabs.some(t => t[0] === section)) return go(`${base}/overview`, true);

  const body = h("div", { class: "stack" }, loading());
  const picker = m.shops.length > 1 && h("select", { "aria-label": "Choose shop", onchange: e => go(`/staff/${e.target.value}/overview`) }, m.shops.map(s => h("option", { value: s.shopId, selected: s.shopId === mem.shopId }, s.shopName)));
  show(h("div", { class: "section stack tools" }, invites,
    h("div", { class: "staff-head" }, h("div", { class: "row between" }, h("div", {}, h("p", { class: "muted small" }, "Staff workspace"), h("h1", {}, mem.shopName), h("div", { class: "row" }, statusBadge(mem.shopStatus), h("span", { class: "badge" }, "Staff"))), picker)),
    mem.shopStatus !== "active" && h("div", { class: "notice err" }, "This shop is suspended. You can look, but changes are blocked."),
    tabsEl(base, tabs, section), body));
  try { body.replaceChildren(await ({ overview, orders: () => orders(shop, null, null, perms), customers: () => customers(shop, null, null, perms), promos: () => shopPromos(shop) }[section])(mem, perms, m)); }
  catch (e) { body.replaceChildren(errorPanel(e, () => state.render())); }
}

async function overview(mem, perms) {
  let work = null;
  if (perms.has("orders_view")) {
    try {
      const { orders: list } = await api(`/api/shops/${mem.shopId}/orders`);
      const n = s => list.filter(o => s.includes(o.status)).length;
      work = { review: n(["payment_review"]), awaiting: n(["awaiting_payment", "pending"]), processing: n(["processing"]) };
    } catch { /* the Orders tab shows the real error */ }
  }
  const st = (n, t) => h("div", { class: "stat" }, h("b", {}, n), h("span", {}, t));
  return h("div", { class: "stack" },
    h("section", { class: "panel" }, h("h2", {}, "Your access"), h("p", { class: "muted small" }, `You work for ${mem.shopName} (owner: ${mem.ownerUsername}). You can only see and do the following:`), permChips(mem.permissions),
      h("div", { class: "row" }, h("button", { class: "button sm ghost", onclick: async () => { if (!confirm(`Leave ${mem.shopName}? You will lose access until the owner invites you again.`)) return; try { await api(`/api/staff/${mem.id}/leave`, { method: "POST", body: {} }); toast("You left the team."); await state.refreshMe?.(); go("/staff", true); } catch (e) { toast(e.message, true); } } }, "Leave this shop"))),
    work && h("section", { class: "stack" }, h("h2", {}, "Orders needing attention"), h("div", { class: "stats" }, st(work.review, "Payment proof to review"), st(work.awaiting, "Awaiting payment"), st(work.processing, "Being processed"))),
    h("p", { class: "muted small" }, "New invitations and order messages also appear under ", h("a", { href: "/notifications" }, "Notifications"), "."));
}
