// RoShop StoreFront — header navigation builders (account dropdown, top-bar pill, secondary pill bar).
// Pure DOM construction: every label is inserted as text and every icon is built with createElementNS (never innerHTML).
// Routes, API calls and cart/checkout behaviour live elsewhere; this file only decides what the header shows and in what order.
import { h, nodesOnly } from "./core.js";

const NS = "http://www.w3.org/2000/svg";
const PATHS = {
  home: ["M3 11l9-7 9 7", "M5 10v10h14V10", "M10 20v-6h4v6"],
  shop: ["M4 9l1.5-5h13L20 9", "M4 9a2.7 2.7 0 005.3 0 2.7 2.7 0 005.4 0A2.7 2.7 0 0020 9", "M5 12v8h14v-8", "M10 20v-4h4v4"],
  headset: ["M4 15v-3a8 8 0 0116 0v3", "M4 15a2 2 0 002 2h1v-5H6a2 2 0 00-2 2z", "M20 15a2 2 0 01-2 2h-1v-5h1a2 2 0 012 2z", "M17 19c0 1.2-1.5 2-5 2"],
  grid: ["M4 4h6v6H4z", "M14 4h6v6h-6z", "M4 14h6v6H4z", "M14 14h6v6h-6z"],
  cart: ["M3 4h2.5l2 11h10l2-8H7", "M9 20h.01", "M17 20h.01"],
  bell: ["M6 16v-5a6 6 0 0112 0v5l1.5 2h-15z", "M10 21h4"],
  gear: ["M12 9a3 3 0 100 6 3 3 0 000-6z", "M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"],
  help: ["M12 21a9 9 0 100-18 9 9 0 000 18z", "M9.5 9.5a2.5 2.5 0 114 2c-.9.6-1.5 1-1.5 2", "M12 17h.01"],
  crown: ["M4 19h16", "M4 17L3 7l5 4 4-6 4 6 5-4-1 10z"],
  external: ["M14 4h6v6", "M20 4l-9 9", "M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5"],
  logout: ["M9 4H5a1 1 0 00-1 1v14a1 1 0 001 1h4", "M16 8l4 4-4 4", "M20 12H9"],
  login: ["M15 4h4a1 1 0 011 1v14a1 1 0 01-1 1h-4", "M10 8l-4 4 4 4", "M6 12h11"],
  user: ["M12 12a4 4 0 100-8 4 4 0 000 8z", "M4 21a8 8 0 0116 0"],
  chev: ["M9 6l6 6-6 6"],
  down: ["M6 9l6 6 6-6"],
  doc: ["M7 3h7l4 4v14H7z", "M14 3v4h4", "M10 12h5", "M10 16h5"],
  shield: ["M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z", "M9 12l2 2 4-4"],
  badge: ["M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.3 6.8 19.1l1-5.8L3.5 9.2l5.9-.9z"]
};

/** A small stroke icon coloured by the surrounding text colour, so every theme works. */
export function icon(name, cls = "") {
  const s = document.createElementNS(NS, "svg");
  s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("fill", "none"); s.setAttribute("stroke", "currentColor");
  s.setAttribute("stroke-width", "1.8"); s.setAttribute("stroke-linecap", "round"); s.setAttribute("stroke-linejoin", "round");
  s.setAttribute("aria-hidden", "true"); s.setAttribute("focusable", "false"); s.setAttribute("class", ("ni " + cls).trim());
  for (const d of PATHS[name] || []) { const p = document.createElementNS(NS, "path"); p.setAttribute("d", d); s.append(p); }
  return s;
}

const ROLE = { customer: "Customer", shop_owner: "Shop Owner", platform_owner: "Platform Owner" };
export const roleName = r => ROLE[r] || "Customer";
/** What the account pill and dropdown header show: the staff designation sent by /api/auth/me, otherwise the account role. Display only. */
const accountLabel = (me, platformStaff) => platformStaff?.label || roleName(me.role);
const countText = n => n > 99 ? "99+" : String(n);
const current = (path, href) => path === href || (href !== "/" && path.startsWith(href));
const avatar = (me, big) => h("span", { class: "avatar" + (big ? " lg" : ""), "aria-hidden": "true" }, String(me?.username || "?").charAt(0).toUpperCase());

/** One row of the account dropdown: icon, label, optional count badge, optional trailing chevron or external-link mark. */
function item(path, href, ico, text, { badge = 0, trail = "chev", cls = "", title } = {}) {
  return h("a", { href, title, class: cls || null, "aria-current": current(path, href) ? "page" : null },
    icon(ico), h("span", { class: "nav-label" }, text),
    badge > 0 && h("span", { class: "nav-badge", "aria-label": badge + " unread" }, countText(badge)),
    trail && icon(trail === "ext" ? "external" : "chev", "nav-trail"));
}

/** The account dropdown (#nav). Order, top to bottom: Customer data, Shop / Marketplace, Miscellaneous (Log Out last). */
export function buildAccountMenu({ me, path, unread, cartCount, staff, platformStaff, onLogout }) {
  const cartText = cartCount ? `Cart (${cartCount})` : "Cart";
  const customer = me
    ? [item(path, "/orders", "cart", "My Orders"), item(path, "/notifications", "bell", "Notifications", { badge: unread }), item(path, "/account", "gear", "Settings"), item(path, "/cart", "cart", cartText)]
    : [item(path, "/cart", "cart", cartText)];
  const shop = nodesOnly([
    item(path, "/", "shop", "Marketplace"),
    me && me.role !== "platform_owner" && item(path, "/dashboard", "badge", me.role === "shop_owner" ? "My shops" : "Sell on StoreFront"),
    !me && item(path, "/apply", "badge", "Sell on StoreFront"),
    me && !!(staff?.active || staff?.invited) && item(path, "/staff", "shield", staff.invited ? `Staff (${staff.invited} new)` : "Staff"),
    me && me.role !== "platform_owner" && platformStaff && item(path, "/owner", "shield", platformStaff.label + " Panel"),
    me?.role === "platform_owner" && item(path, "/owner", "crown", "Owner Panel", { cls: "is-owner" })]);
  const misc = [item(path, "/help", "help", "Help"), item(path, "/profile/RoShop_Official", "badge", "RoShop Official", { trail: "ext", title: "The official RoShop profile" })];
  const foot = me
    ? h("button", { type: "button", class: "nav-logout", onclick: onLogout }, icon("logout"), "Log Out")
    : [h("a", { href: "/login", class: "nav-login" }, icon("login"), "Log in"), h("a", { href: "/register", class: "cta" }, h("span", { class: "nav-label" }, "Sign up"))];
  return nodesOnly([
    me && h("div", { class: "nav-head" }, avatar(me, true),
      h("div", { class: "nav-who" }, h("b", { class: "nav-name" }, me.username), h("span", { class: "role-chip" }, icon("user"), accountLabel(me, platformStaff)))),
    h("div", { class: "nav-group", role: "group", "aria-label": "Customer" }, customer),
    h("div", { class: "nav-group", role: "group", "aria-label": "Shop and marketplace" }, shop),
    h("div", { class: "nav-group", role: "group", "aria-label": "More" }, misc),
    h("div", { class: "nav-foot" }, foot)]);
}

/** Contents of the account pill button (#menu-btn): avatar, name, role, then the CSS chevron. */
export function buildAccountPill({ me, platformStaff }) {
  if (!me) return [icon("user", "pill-ico"), h("span", { class: "pill-text" }, h("b", { class: "pill-name" }, "Menu"))];
  return [avatar(me, false), h("span", { class: "pill-text" }, h("b", { class: "pill-name" }, me.username), h("span", { class: "pill-role" }, accountLabel(me, platformStaff)))];
}

/** Bell button contents: icon plus the unread badge when there is something unread. */
export function buildBell({ unread }) {
  return nodesOnly([icon("bell"), unread > 0 && h("span", { class: "badge-count", "aria-hidden": "true" }, countText(unread))]);
}

/** Secondary pill bar (#pillnav): Home, Shop, Support and a More menu. Existing routes stay reachable from More and the account menu. */
export function buildPillNav({ me, path, cartCount, staff, onShop }) {
  const MORE = ([
    ["/premium", "badge", "Get Premium"],
    ["/cart", "cart", cartCount ? `Cart (${cartCount})` : "Cart"],
    me && me.role !== "platform_owner" ? ["/dashboard", "shop", me.role === "shop_owner" ? "My shops" : "Sell on StoreFront"] : null,
    !me ? ["/apply", "shop", "Sell on StoreFront"] : null,
    ["/docs", "doc", "Documentation"], ["/terms", "doc", "Terms of Use"], ["/privacy", "doc", "Privacy Policy"]].filter(Boolean));
  const moreActive = MORE.some(([href]) => current(path, href)) || /^\/(?:documentation|terms-of-use|privacy-policy)/.test(path);
  const pop = h("div", { class: "more-pop", id: "more-pop", hidden: true }, MORE.map(([href, ico, text]) =>
    h("a", { href, "aria-current": current(path, href) ? "page" : null }, icon(ico), h("span", { class: "nav-label" }, text))));
  const btn = h("button", { type: "button", class: "more-btn" + (moreActive ? " active" : ""), "aria-expanded": "false", "aria-controls": "more-pop", "aria-haspopup": "true" },
    icon("grid"), h("span", {}, "More"), icon("down", "chev"));
  btn.addEventListener("click", () => {
    const open = pop.hidden; pop.hidden = !open; btn.setAttribute("aria-expanded", String(open));
    if (open) { document.querySelector("#nav")?.classList.remove("open"); document.querySelector("#menu-btn")?.setAttribute("aria-expanded", "false"); }
  });
  const pill = (href, ico, text, active, extra = {}) => h("a", { href, "aria-current": active ? "page" : null, ...extra }, icon(ico), h("span", {}, text));
  return [
    pill("/", "home", "Home", path === "/"),
    pill("/", "shop", "Shop", /^\/(?:shop|profile)\//.test(path), { onclick: onShop }),
    pill("/help", "headset", "Support", current(path, "/help")),
    h("div", { class: "more-wrap" }, btn, pop),
    me?.role !== "platform_owner" && pill("/apply", "badge", "Apply to Sell", current(path, "/apply"), { class: "apply-pill" })].filter(Boolean);
}
