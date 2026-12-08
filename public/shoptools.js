// Shop-level tools shared by the owner dashboard and the Staff workspace: promo codes, and (owner only) staff management.
// Every permission is enforced by the Worker; what is hidden here is only for convenience.
import { state, api, h, money, pesosToMinor, label, toast, empty, form, statusBadge } from "./core.js";

const act = (fn, ok) => async () => { try { await fn(); if (ok) toast(ok); state.render(); } catch (e) { toast(e.message, true); } };
const utc = s => (s ? s.slice(0, 16) + " UTC" : "");

export const PERM_LABEL = {
  orders_view: "View orders and payment proofs",
  orders_update: "Update order status (confirm payment, complete, cancel, reject)",
  orders_refund: "Mark completed orders as refunded",
  customers_view: "View customers",
  promos_manage: "Manage this shop’s promo codes"
};
export const permChips = perms => h("div", { class: "perm-chips" }, perms.map(p => h("span", { class: "badge" }, PERM_LABEL[p] || label(p))));

/* ===================== Shop promo codes ===================== */
const STATE = { live: ["ok", "Live"], scheduled: ["warn", "Starts later"], exhausted: ["warn", "Fully redeemed"], expired: ["bad", "Expired"], disabled: ["", "Disabled"] };
const discountText = c => `${c.kind === "percent" ? c.amount + "% off" : money(c.amount) + " off"}${c.minPurchaseMinor ? " · min " + money(c.minPurchaseMinor) : ""}`;

export async function shopPromos(shop) {
  const { codes, plan } = await api(`/api/shops/${shop.id}/promo-codes`);
  const writable = shop.status === "active";
  const amountOf = d => (d.kind === "percent" ? Math.round(Number(d.amount)) : pesosToMinor(d.amount));
  const optInt = v => (v === "" || v == null ? undefined : Number(v));
  const fields = (c = {}) => [
    ...(c.id ? [] : [{ name: "code", label: "Code customers type", required: true, hint: "3–24 letters, numbers, hyphens or underscores. Not case sensitive.", attrs: { maxlength: "24", autocomplete: "off", autocapitalize: "characters" } }]),
    { name: "label", label: "Label (optional, for your records)", value: c.label, attrs: { maxlength: "40" } },
    { name: "kind", label: "Type", type: "select", value: c.kind, options: [["percent", "Percent off"], ["fixed", "Fixed amount off (₱)"]] },
    { name: "amount", label: "Amount (% or ₱)", type: "number", required: true, value: c.id ? (c.kind === "percent" ? c.amount : (c.amount / 100).toFixed(2)) : "", attrs: { min: "0.01", step: "0.01", inputmode: "decimal" } },
    { name: "minPurchase", label: "Minimum purchase (₱, optional)", type: "number", value: c.minPurchaseMinor ? (c.minPurchaseMinor / 100).toFixed(2) : "", attrs: { min: "0", step: "0.01", inputmode: "decimal" } },
    { name: "validityDays", label: `Valid for (days, 1–${plan.maxDays})`, type: "number", required: true, value: c.id ? Math.max(1, Math.round((Date.parse(c.expiresAt.replace(" ", "T") + "Z") - Date.parse(c.startsAt.replace(" ", "T") + "Z")) / 86400000)) : "", attrs: { min: "1", max: String(plan.maxDays), step: "1", inputmode: "numeric" } },
    ...(c.id ? [] : [{ name: "startsAt", label: "Starts (optional, UTC time; default now)", type: "datetime-local" }]),
    { name: "maxRedemptions", label: "Total uses allowed (optional)", type: "number", value: c.maxRedemptions ?? "", hint: "Leave empty for no overall limit.", attrs: { min: "1", step: "1", inputmode: "numeric" } },
    { name: "perCustomerLimit", label: "Uses per customer", type: "number", value: c.perCustomerLimit ?? 1, attrs: { min: "1", step: "1", inputmode: "numeric" } }
  ];
  const body = d => ({ ...(d.code ? { code: d.code } : {}), label: d.label, kind: d.kind, amount: amountOf(d), minPurchaseMinor: d.minPurchase ? pesosToMinor(d.minPurchase) : 0,
    validityDays: Number(d.validityDays), ...(d.startsAt ? { startsAt: d.startsAt } : {}), maxRedemptions: d.maxRedemptions === "" ? null : Number(d.maxRedemptions), perCustomerLimit: optInt(d.perCustomerLimit) ?? 1 });
  const row = c => {
    const [tone, text] = STATE[c.state] || ["", label(c.state)];
    return h("article", { class: "item" },
      h("div", { class: "row between" }, h("b", { class: "promo-code" }, c.code), h("span", { class: "badge " + tone }, text)),
      h("div", { class: "muted small" }, [discountText(c), c.label, `valid ${utc(c.startsAt)} to ${utc(c.expiresAt)}`, `${c.redeemed}${c.maxRedemptions ? " of " + c.maxRedemptions : ""} use${c.redeemed === 1 ? "" : "s"}`, c.discountedMinor ? money(c.discountedMinor) + " taken off orders" : null, `${c.perCustomerLimit} per customer`].filter(Boolean).join(" · ")),
      writable && h("div", { class: "row tools" },
        h("button", { class: "button sm ghost", onclick: act(() => api(`/api/shops/${shop.id}/promo-codes/${c.id}`, { method: "PATCH", body: { active: !c.active } }), c.active ? "Code disabled." : "Code enabled.") }, c.active ? "Disable" : "Enable")),
      writable && h("details", {}, h("summary", {}, "Edit"), form(fields(c), "Save changes", async d => { await api(`/api/shops/${shop.id}/promo-codes/${c.id}`, { method: "PATCH", body: (({ code, startsAt, ...rest }) => rest)(body(d)) }); toast("Code updated."); state.render(); })));
  };
  const full = plan.activeNow >= plan.maxActive;
  return h("div", { class: "stack tools" },
    h("div", { class: "notice small" }, `${plan.premium ? "Premium" : "Standard"} plan: up to ${plan.maxActive} active promo code${plan.maxActive === 1 ? "" : "s"} at a time, each valid for up to ${plan.maxDays} days. You have ${plan.activeNow} active now. `,
      "Customers type a code at checkout. It comes off after your automatic discount and any loyalty tier benefit, and can never push an order below ₱0."),
    writable ? h("details", { open: !codes.length && !full }, h("summary", {}, "＋ Create a promo code"),
      full && h("div", { class: "notice err small" }, `You already have ${plan.maxActive} active code${plan.maxActive === 1 ? "" : "s"}. Disable one (or wait for it to expire) before creating another.`),
      form(fields(), "Create promo code", async d => { await api(`/api/shops/${shop.id}/promo-codes`, { method: "POST", body: body(d) }); toast("Promo code created."); state.render(); })) : h("div", { class: "notice err" }, "This shop is not active, so codes cannot be changed."),
    codes.length ? codes.map(row) : empty("No promo codes yet."));
}

/* ===================== Staff management (shop owner only) ===================== */
const permFields = (perms, selected = []) => perms.map(p => ({ name: "p_" + p, label: PERM_LABEL[p] || label(p), type: "checkbox", value: selected.includes(p) }));
const pickPerms = (perms, d) => perms.filter(p => d["p_" + p]);

export async function staffManager(shop) {
  const { staff, permissions } = await api(`/api/shops/${shop.id}/staff`);
  const writable = shop.status === "active";
  const invite = form([{ name: "username", label: "Username of the person to invite", required: true, hint: "They must already have a StoreFront account. They choose whether to accept.", attrs: { maxlength: "24", autocomplete: "off", autocapitalize: "off" } }, ...permFields(permissions)],
    "Send invitation", async d => {
      const perms = pickPerms(permissions, d);
      if (!perms.length) throw new Error("Choose at least one permission.");
      await api(`/api/shops/${shop.id}/staff`, { method: "POST", body: { username: d.username, permissions: perms } }); toast("Invitation sent."); state.render();
    });
  const row = m => h("article", { class: "item" },
    h("div", { class: "row between" }, h("b", {}, m.username), statusBadge(m.status === "invited" ? "pending" : m.status)),
    m.status === "declined" ? h("div", { class: "muted small" }, "Declined the invitation.") : permChips(m.permissions),
    m.status !== "declined" && h("details", {}, h("summary", {}, "Change permissions"), form(permFields(permissions, m.permissions), "Save permissions", async d => {
      const perms = pickPerms(permissions, d);
      if (!perms.length) throw new Error("Choose at least one permission, or remove the staff member.");
      await api(`/api/shops/${shop.id}/staff/${m.id}`, { method: "PATCH", body: { permissions: perms } }); toast("Permissions updated."); state.render();
    })),
    h("div", { class: "row tools" }, h("button", { class: "button sm danger", onclick: act(async () => { if (!confirm(m.status === "active" ? `Remove ${m.username}? They lose all access to this shop immediately.` : `Cancel the invitation for ${m.username}?`)) throw new Error("Cancelled."); await api(`/api/shops/${shop.id}/staff/${m.id}`, { method: "DELETE" }); }, "Removed.") }, m.status === "active" ? "Remove access" : "Remove")));
  const activity = h("div", { class: "stack" });
  const log = h("details", { ontoggle: async e => {
    if (!e.target.open || activity.children.length) return;
    try { const r = await api(`/api/shops/${shop.id}/staff-activity`); activity.replaceChildren(...(r.activity.length ? r.activity.map(a => h("div", { class: "item small" }, h("b", {}, label(a.action.replace(/\./g, " "))), h("span", { class: "muted" }, `${a.username} · ${a.targetType} · ${a.at}`))) : [empty("No staff activity yet.")])); }
    catch (err) { activity.replaceChildren(h("div", { class: "notice err" }, err.message)); } } }, h("summary", {}, "Recent staff activity"), activity);
  return h("div", { class: "stack tools" },
    h("div", { class: "notice small" }, "Staff only ever see this shop, and only what you allow below. Permissions are checked on the server for every request. Update order status includes viewing orders, and refunds include updating them."),
    writable ? h("details", { open: !staff.length }, h("summary", {}, "＋ Invite staff"), invite) : h("div", { class: "notice err" }, "This shop is not active, so new staff cannot be invited."),
    staff.length ? staff.map(row) : empty("No staff yet."),
    log);
}
