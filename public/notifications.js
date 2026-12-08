// RoShop StoreFront — customer notification inbox. All text is inserted with textContent (never innerHTML).
import { state, api, h, label, toast, loading, empty, errorPanel, statusBadge } from "./core.js";

const PLAN = { "1_month": "1 month", "12_months": "12 months", lifetime: "Lifetime" };
const when = s => s ? new Date(s.replace(" ", "T") + "Z").toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "";
const STATE_TEXT = {
  pending: "Ready to activate", activated: "Premium activated",
  expired: "Expired: ask the platform for a new activation", revoked: "Cancelled by the platform"
};

function premiumCard(n, reload) {
  const p = n.premium, msg = h("p", { class: "form-msg", role: "status", "aria-live": "polite" });
  const btn = h("button", { class: "button lg", type: "button", disabled: p.state !== "pending" }, p.state === "activated" ? "Premium activated" : "Activate Premium");
  btn.addEventListener("click", async () => {
    btn.disabled = true; msg.className = "form-msg"; msg.textContent = "Activating…";
    try { await api(`/api/notifications/${n.id}/activate`, { method: "POST", body: {} }); toast("Premium activated!"); reload(); }
    catch (e) {
      // Show the failure, then re-read the real state from the server (it may now be used, expired or revoked).
      msg.className = "form-msg err"; msg.textContent = "Activation failed: " + e.message; btn.disabled = false;
      if (e.status && e.status !== 500 && e.status !== 429) setTimeout(reload, 2500);
    }
  });
  return h("div", { class: "notif-premium" },
    h("div", { class: "row" }, h("span", { class: "badge premium" }, "★ " + (PLAN[p.plan] || label(p.plan))), p.shopName && h("span", { class: "badge" }, p.shopName), statusBadge(p.state)),
    p.state === "pending" && h("p", { class: "notif-deadline" }, "Activate before ", h("b", {}, when(p.expiresAt))),
    p.state === "activated" && h("p", { class: "muted small" }, "Activated " + when(p.redeemedAt)),
    p.state !== "pending" && p.state !== "activated" && h("p", { class: "muted small" }, STATE_TEXT[p.state]),
    p.state !== "revoked" && h("div", { class: "row" }, btn), msg);
}

export async function notificationsPage(show) {
  const body = h("div", { class: "stack" }, loading());
  show(h("div", { class: "section stack narrow" }, h("h1", {}, "Notifications"), body));
  const reload = () => { state.render(); };
  try {
    const { notifications } = await api("/api/notifications");
    body.replaceChildren(...(notifications.length ? notifications.map(n => h("article", { class: "item notif" + (n.read ? "" : " unread") },
      h("div", { class: "row between" }, h("b", {}, n.title), !n.read && h("span", { class: "badge ok" }, "New")),
      h("div", { class: "muted small" }, when(n.createdAt)),
      h("p", {}, n.body),
      n.premium ? premiumCard(n, reload) : null,
      !n.read && !n.premium && h("div", { class: "row" }, h("button", { class: "button sm ghost", onclick: async () => { try { await api(`/api/notifications/${n.id}/read`, { method: "POST", body: {} }); reload(); } catch (e) { toast(e.message, true); } } }, "Mark as read"))
    )) : [empty("No notifications yet. Premium approvals and other updates will appear here.")]));
  } catch (e) { body.replaceChildren(errorPanel(e, () => state.render())); }
}
