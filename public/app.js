import { trustRow } from "./partner/badges.js";
import { state, api, h, money, moneyWhole, date, label, ICON, nodesOnly, offeringBadge, offeringLabel, OFFERING_BOTH, toast, loading, empty, errorPanel, go, USERNAME_PATTERN, USERNAME_HINT, checkUsername, officialBadge, statusBadge, logoEl, bannerEl, shopCard, form, say, secretPanel } from "./core.js";
import { dashboardPage, ownerPage } from "./dashboard.js";
import { staffPage } from "./staff.js";
import { startAnnouncements } from "./announcement.js";
import { notificationsPage } from "./notifications.js";
import { cart, buildGroup, cartPage } from "./checkout.js";
import { secureCheckoutPage } from "./secure-checkout.js";
import { qrPanel, clearPayUi, prunePayUi } from "./qr.js";
import { premiumPage, checkoutPage, premiumOrdersView, ordersSwitch } from "./premium.js";
import { mountWidget } from "./assistant/core/index.js";
import { helpPage } from "./help-hub.js";
import { officialContact } from "./official-contact/contact.js";
import { STEPS, CATS as ASSIST_CATS, validateAnswer, showAnswer } from "./assistant/applications/steps.js";
import { setChildren } from "./dom-safe.js";
import { readSnapshot, writeSnapshot } from "./marketplace-cache.js";
import { legalPage } from "./legal.js";
import { robloxUsernamePanel } from "./roblox-username.js";
import { loadShopServices } from "./services-shop.js";
import { orderSessionPage, stopOrderSession } from "./order-session.js";
import { supportSessionPage, stopSupportSession } from "./support-session.js";
import { buildAccountMenu, buildAccountPill, buildBell, buildPillNav } from "./nav.js";

const app = document.querySelector("#app");
// Single source of truth for offerings: the same list the application assistant uses (Robux via Plus, In-Game Gifting).
// A shop that chose "Both" is returned by the server under either filter, so the chips stay as these two plus All offerings.
const CATS = ASSIST_CATS;
// nodesOnly drops null / undefined / false, which replaceChildren would otherwise print as the literal words "null" and "false".
// setChildren names the missing selector ("#app") instead of throwing a raw null error.
const show = (...nodes) => { setChildren("#app", nodes); };
const nextParam = () => new URLSearchParams(location.search).get("next");
const safeNext = p => (p && /^\/[^/\\]/.test(p) ? p : "/");
/* Floating controls (Help, toasts) clear a sticky bottom bar. Its overlap with the bottom of the screen is published as --dock (see styles.css),
   measured live: the bar is pinned to the screen bottom while scrolling and sits mid-screen once the page is short or scrolled to the end. */
const syncDock = () => {
  const c = document.querySelector(".cart:not([hidden])");
  let d = 0;
  if (c) { const r = c.getBoundingClientRect(), zone = 6 * parseFloat(getComputedStyle(document.documentElement).fontSize); if (r.bottom > innerHeight - zone && r.top < innerHeight) d = Math.round(innerHeight - r.top); }
  document.documentElement.style.setProperty("--dock", d + "px");
};
let dockFrame = 0;
const queueDock = () => { if (!dockFrame) dockFrame = requestAnimationFrame(() => { dockFrame = 0; syncDock(); }); };
window.addEventListener("scroll", queueDock, { passive: true });
window.addEventListener("resize", queueDock);
const dockObserver = typeof ResizeObserver === "function" ? new ResizeObserver(syncDock) : null;

/* ---------- nav ---------- */
/* Header: brand, search, bell and account pill in the top bar; Home / Shop / Support / More in the pill bar; the account dropdown (#nav) groups
   Customer data, then Shop / Marketplace, then Miscellaneous with Log Out last. The builders live in nav.js. */
const logout = async () => { await api("/api/auth/logout", { method: "POST", body: {} }); state.me = null; state.staff = null; state.platformStaff = null; go("/"); };
// "Shop" jumps to the shop directory: on the landing page it scrolls there, from anywhere else it opens the landing page and then scrolls (see home()).
const goShop = e => {
  e.preventDefault();
  if (location.pathname === "/") { const t = document.getElementById("shops-h"); if (t) { t.scrollIntoView(); t.focus({ preventScroll: true }); } return; }
  state.pendingShops = true; go("/");
};
function renderNav() {
  const me = state.me, ctx = { me, path: location.pathname, unread: state.unread || 0, cartCount: cart.count(), staff: state.staff, platformStaff: state.platformStaff, onLogout: logout, onShop: goShop };
  document.querySelector("#nav").replaceChildren(...buildAccountMenu(ctx));
  document.querySelector("#nav").classList.remove("open");
  const btn = document.querySelector("#menu-btn");
  btn.replaceChildren(...buildAccountPill(ctx)); btn.setAttribute("aria-expanded", "false");
  btn.setAttribute("aria-label", me ? `Account menu for ${me.username}` : "Menu");
  const bell = document.querySelector("#bell-btn");
  bell.hidden = !me; bell.replaceChildren(...buildBell(ctx));
  bell.setAttribute("aria-label", ctx.unread ? `Notifications, ${ctx.unread} unread` : "Notifications");
  document.querySelector("#pillnav").replaceChildren(...buildPillNav(ctx));
}
const closeMore = () => { const pop = document.querySelector("#more-pop"); if (!pop || pop.hidden) return; pop.hidden = true; document.querySelector(".more-btn")?.setAttribute("aria-expanded", "false"); };
document.querySelector("#menu-btn").addEventListener("click", e => { closeMore(); const open = document.querySelector("#nav").classList.toggle("open"); e.currentTarget.setAttribute("aria-expanded", String(open)); });
/* Top-bar search: sends the words to the marketplace, which searches shops by name and description (same search box as on the landing page). */
const topSearch = document.querySelector("#top-search");
topSearch?.addEventListener("submit", e => {
  e.preventDefault();
  const v = topSearch.elements.q.value.trim().slice(0, 60);
  topSearch.elements.q.blur();
  go(v ? "/?q=" + encodeURIComponent(v) : "/");
});
/* Both menus (account dropdown, More) close on Escape, when the page behind them is tapped, and when a link inside them is chosen. */
const closeMenu = (refocus = false) => {
  closeMore();
  const nav = document.querySelector("#nav"), btn = document.querySelector("#menu-btn"); if (!nav.classList.contains("open")) return;
  nav.classList.remove("open"); btn.setAttribute("aria-expanded", "false"); if (refocus) btn.focus();
};
document.addEventListener("keydown", e => { if (e.key === "Escape") closeMenu(true); });
document.addEventListener("click", e => {
  if (e.target.closest("#nav a, .more-pop a")) { closeMenu(); return; }
  if (!e.target.closest("#nav, #menu-btn, .more-wrap")) closeMenu();
});
document.addEventListener("click", e => {
  const a = e.target.closest("a"); if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || a.target) return;
  const u = new URL(a.href, location.href);
  if (u.origin !== location.origin || /^\/(api|media)\//.test(u.pathname)) return;
  e.preventDefault(); go(u.pathname + u.search);
});
window.addEventListener("popstate", () => state.render());
window.addEventListener("cartchange", () => renderNav());

/** Keeps the unread badge in the nav fresh without blocking page loads. */
async function refreshUnread() {
  let n = 0;
  if (state.me) { try { n = (await api("/api/notifications/unread-count")).count; } catch { return; } }
  if (n !== state.unread) { state.unread = n; renderNav(); }
}
state.refreshUnread = refreshUnread;

async function loadMe() { try { const r = await api("/api/auth/me"); state.me = r.user; state.staff = r.staff || null; state.platformStaff = r.platformStaff || null; } catch { state.me = null; state.staff = null; state.platformStaff = null; } }
state.refreshMe = async () => { await loadMe(); renderNav(); };

/* ---------- router ---------- */
const routes = [
  [/^\/$/, home], [/^\/shop\/(RS[A-Z0-9]{10})$/, shopPage], [/^\/shop\/(RS[A-Z0-9]{10})\/secure_checkout$/, uid => secureCheckoutPage(show, uid)], [/^\/profile\/(.+)$/, profilePage],
  [/^\/login$/, loginPage], [/^\/register$/, registerPage], [/^\/recover$/, recoverPage], [/^\/account$/, accountPage],
  [/^\/apply(?:\/(APP-[A-Z0-9]+))?$/, applyPage], [/^\/orders$/, ordersPage], [/^\/orders\/(ord_[A-Za-z0-9]{8,64})$/, id => orderSessionPage(show, id)], [/^\/premium$/, () => premiumPage(show)], [/^\/premium\/checkout\/(pcs_[a-f0-9]{32})$/, sid => checkoutPage(show, sid)], [/^\/notifications$/, () => state.me ? notificationsPage(show) : needLogin()], [/^\/cart$/, () => cartPage(show)], [/^\/help$/, () => helpPage(show)], [/^\/support\/session\/(lcs_[a-f0-9]{32})$/, sid => supportSessionPage(show, sid)], [/^\/setup$/, setupPage],
  // Documentation, Terms of Use and Privacy Policy (content in legal-docs.js, legal-terms.js, legal-privacy.js; the longer names are accepted too).
  [/^\/(?:docs|documentation)$/, () => legalPage(show, "docs")], [/^\/(?:terms|terms-of-use)$/, () => legalPage(show, "terms")], [/^\/(?:privacy|privacy-policy)$/, () => legalPage(show, "privacy")],
  [/^\/dashboard(?:\/([^/]+))?(?:\/([a-z]+))?$/, (a, b) => dashboardPage(show, a, b)], [/^\/owner(?:\/([a-z]+))?$/, a => ownerPage(show, a)], [/^\/staff(?:\/([^/]+))?(?:\/([a-z]+))?$/, (a, b) => staffPage(show, a, b)]
];
state.render = async () => {
  stopOrderSession();   // leaving an order session closes its live connection and timers
  stopSupportSession(); // leaving the secured support session view closes its connection (the chat itself stays open on the server)
  renderNav(); refreshUnread(); show(loading()); syncDock(); window.scrollTo(0, 0); document.title = "RoShop StoreFront";
  const path = location.pathname.replace(/\/+$/, "") || "/";
  for (const [re, fn] of routes) {
    const m = re.exec(path); if (!m) continue;
    try { await fn(...m.slice(1)); } catch (e) { show(errorPanel(e, () => state.render())); }
    app.focus({ preventScroll: true }); return;
  }
  show(h("div", { class: "section stack" }, h("h1", {}, "Page not found"), h("p", { class: "muted" }, "That page does not exist."), h("a", { class: "button", href: "/" }, "Back to marketplace")));
};
function needLogin() {
  show(h("div", { class: "section stack narrow" }, h("h1", {}, "Please log in"), h("p", { class: "muted" }, "You need an account to continue."),
    h("div", { class: "row" }, h("a", { class: "button", href: "/login?next=" + encodeURIComponent(location.pathname) }, "Log in"), h("a", { class: "button ghost", href: "/register" }, "Create account"))));
}

/* ---------- marketplace ---------- */
/* Landing-page icons: small stroke icons built with createElementNS (no innerHTML), coloured by the surrounding text colour so every theme works. */
const SVG_NS = "http://www.w3.org/2000/svg";
const ICONS = {
  bag: ["M6 8h12l1 12H5L6 8z", "M9 8V7a3 3 0 0 1 6 0v1"],
  shield: ["M12 3l7 3v5c0 5-3.2 8.3-7 10-3.8-1.7-7-5-7-10V6l7-3z", "M9 12l2 2 4-4"],
  bolt: ["M13 2L5 14h6l-1 8 8-12h-6l1-8z"],
  crown: ["M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5L3 8z"],
  headset: ["M4 14v-2a8 8 0 0 1 16 0v2", "M4 14h3v5H5a1 1 0 0 1-1-1v-4z", "M20 14h-3v5h2a1 1 0 0 0 1-1v-4z", "M18 19c0 1.5-2 2-5 2"],
  gift: ["M4 11h16v9H4z", "M3 8h18v3H3z", "M12 8v12", "M12 8C10 4 6.5 4.5 7.3 6.6c.4 1 2.4 1.4 4.7 1.4z", "M12 8c2-4 5.5-3.5 4.7-1.4-.4 1-2.4 1.4-4.7 1.4z"],
  grid: ["M4 4h6v6H4z", "M14 4h6v6h-6z", "M4 14h6v6H4z", "M14 14h6v6h-6z"],
  arrow: ["M5 12h14", "M13 6l6 6-6 6"],
  star: ["M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9L12 3z"],
  check: ["M5 12.5l4.2 4.2L19 7"],
  cart: ["M3 4h2.2l2 11h10.6l2-8H6.2", "M9 18.9a.9.9 0 1 0 0 1.8.9.9 0 0 0 0-1.8z", "M17 18.9a.9.9 0 1 0 0 1.8.9.9 0 0 0 0-1.8z"],
  flag: ["M5 21V4", "M5 4h11l-2 4 2 4H5"],
  user: ["M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M4 21a8 8 0 0 1 16 0"],
  settings: ["M4 7h10", "M18 7h2", "M4 17h2", "M10 17h10", "M16 5v4", "M8 15v4"]
};
function icon(name, cls = "lp-i") {
  const s = document.createElementNS(SVG_NS, "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", focusable: "false", class: cls })) s.setAttribute(k, v);
  for (const d of ICONS[name] || []) { const p = document.createElementNS(SVG_NS, "path"); p.setAttribute("d", d); s.append(p); }
  return s;
}

const MARKET_COOLDOWN_MS = 5 * 60 * 1000; // a returning tab / re-mounted marketplace re-checks at most this often
let marketLastCheck = 0;

async function home() {
  let q = "", category = "", sort = "popular", page = 1, bestOnly = false, verifiedOnly = false, trustedOnly = false, token = 0;
  let bestUids = null; // uids of the best-selling shops, loaded once when the Best Seller filter is first used
  const grid = h("div", { class: "shops" }), more = h("button", { class: "button ghost", type: "button", hidden: true }, "Show more shops"), status = h("div", { "aria-live": "polite" });
  const chips = h("div", { class: "chips", role: "group", "aria-label": "Shop filters" });
  const stats = h("p", { class: "stats-line" });
  const heading = h("h2", { id: "shops-h", tabindex: "-1" }, "Shops");
  const scrollToEl = el => { el.scrollIntoView(); el.focus({ preventScroll: true }); };
  const toShops = () => scrollToEl(heading);
  const flagged = () => bestOnly || verifiedOnly || trustedOnly;
  // The marketplace API has no badge filters, so Best Seller / Verified Shop / Trusted Shop filter the shops it returns.
  // Trusted Shop = Verified or Official Partner (the same rule the shop page uses). Missing or false fields simply do not match.
  const keep = s => (!bestOnly || (bestUids && bestUids.has(s.uid))) && (!verifiedOnly || s.verified === true) && (!trustedOnly || s.verified === true || s.officialPartner === true);
  const flagNames = () => [bestOnly && "Best Seller", verifiedOnly && "Verified", trustedOnly && "Trusted"].filter(Boolean).join(" and ");
  async function load(reset) {
    const mine = ++token; // a newer search/filter click makes any older response stale
    if (reset) { page = 1; grid.replaceChildren(); }
    status.replaceChildren(loading()); more.hidden = true;
    try {
      if (bestOnly && !bestUids) {
        const top = await api("/api/marketplace/shops?sort=popular&page=1");
        if (mine !== token) return;
        bestUids = new Set(top.shops.filter(s => s.completedOrders > 0).slice(0, 4).map(s => s.uid));
      }
      let added = 0, hasMore = false;
      // With a badge filter on, keep fetching pages (up to 10) until a screenful of matches is found, so a sparse filter never looks empty while more shops exist.
      for (let tries = 0; tries < 10; tries++) {
        const p = new URLSearchParams({ sort, page }); if (q) p.set("q", q); if (category) p.set("category", category);
        const r = await api("/api/marketplace/shops?" + p);
        if (mine !== token) return;
        const list = flagged() ? r.shops.filter(keep) : r.shops;
        grid.append(...list.map(shopCard)); added += list.length; hasMore = !!r.hasMore;
        if (!flagged() || !hasMore || added >= 12) break;
        page++;
      }
      status.replaceChildren();
      if (!grid.children.length) status.replaceChildren(flagged() ? empty("No " + flagNames() + " shops match yet.", "Turn off a filter, or try different words.") : q || category ? empty("No shops match yet.", "Try different words or another offering.") : empty("No shops are open yet.", "Check back soon."));
      more.hidden = !hasMore;
    } catch (e) { if (mine === token) status.replaceChildren(errorPanel(e, () => load(false))); }
  }
  // One chip row: All Stores, the two offerings, then the badge toggles. "All Stores" clears every filter.
  const drawChips = () => {
    const pick = (text, on, set, ico) => h("button", { class: "chip", type: "button", "aria-pressed": String(on), onclick: () => { set(); drawChips(); load(true); } }, ico && icon(ico), text);
    chips.replaceChildren(
      pick("All Stores", !category && !flagged(), () => { category = ""; bestOnly = verifiedOnly = trustedOnly = false; }),
      ...CATS.map(c => pick(c, category === c, () => { category = category === c ? "" : c; }, c === CATS[0] ? "bag" : "gift")),
      pick("Best Seller", bestOnly, () => { bestOnly = !bestOnly; }, "star"),
      pick("Verified Shop", verifiedOnly, () => { verifiedOnly = !verifiedOnly; }, "shield"),
      pick("Trusted Shop", trustedOnly, () => { trustedOnly = !trustedOnly; }, "check"));
  };
  drawChips(); more.onclick = () => { page++; load(false); };
  const q0 = (new URLSearchParams(location.search).get("q") || "").trim().slice(0, 60);   // from the top-bar search
  const search = h("form", { class: "search", role: "search", onsubmit: e => { e.preventDefault(); q = e.currentTarget.q.value.trim(); load(true); } },
    h("input", { name: "q", type: "search", placeholder: "Search shops...", "aria-label": "Search shops", maxlength: "60", class: "grow" }),
    h("select", { "aria-label": "Sort shops", onchange: e => { sort = e.target.value; load(true); } }, h("option", { value: "popular" }, "Most Completed Sales"), h("option", { value: "new" }, "Newest")),
    h("button", { class: "button", type: "submit" }, "Search"));
  const trust = (ico, title, text) => h("li", {}, h("span", { class: "lp-ti" }, icon(ico, "lp-i lg")), h("div", {}, h("b", {}, title), h("span", {}, text)));
  const logoImg = h("img", { class: "lp-art-logo", src: "/roshop-logo.png", alt: "", loading: "eager", decoding: "async" });
  logoImg.addEventListener("error", () => logoImg.remove());
  const viewAll = h("button", { class: "button ghost", type: "button", onclick: () => { q = ""; search.q.value = ""; category = ""; bestOnly = verifiedOnly = trustedOnly = false; sort = "popular"; search.querySelector("select").value = "popular"; drawChips(); load(true); toShops(); } }, "View All Shops →");
  const refreshBtn = h("button", { class: "button ghost sm", type: "button", onclick: () => refresh() }, "Refresh");
  show(h("section", { class: "lp-hero", "aria-labelledby": "hero-h" }, h("div", { class: "lp-hero-in" },
      h("div", { class: "lp-copy" },
        h("span", { class: "lp-kicker" }, icon("bolt"), "Welcome to RoShop"),
        h("h1", { id: "hero-h" }, "Your One Stop Shop for ", h("span", { class: "lp-accent" }, "Roblox")),
        h("p", { class: "lead" }, "Get premium items, gamepasses and more with a safe, reliable and seamless experience."),
        h("div", { class: "hero-actions" },
          h("a", { class: "button lg", href: "#shops", onclick: e => { e.preventDefault(); toShops(); } }, icon("bag"), "Browse Shops →"),
          h("a", { class: "button ghost lg", href: "/premium" }, icon("crown"), "Get Premium +")),
        stats),
      h("div", { class: "lp-art", "aria-hidden": "true" }, h("span", { class: "lp-art-glow" }), logoImg))),
    h("ul", { class: "lp-trust", "aria-label": "Why RoShop" },
      trust("shield", "Secure & Reliable", "Your account and data are always protected."),
      trust("bolt", "Fast Delivery", "Get your items quickly and hassle-free."),
      trust("headset", "Dedicated Support", "We’re here to help, anytime.")),
    h("section", { class: "section lp-section", id: "shops", "aria-labelledby": "shops-h" },
      h("div", { class: "lp-head" }, h("div", { class: "lp-head-main" }, h("span", { class: "lp-hico" }, icon("bag", "lp-i lg")), heading),
        h("div", { class: "row" }, refreshBtn, viewAll)),
      h("div", { class: "lp-filterbox" }, h("div", { class: "filters" }, search, chips)),
      grid, status, h("div", { class: "row" }, more)));
  if (state.pendingShops) { state.pendingShops = false; requestAnimationFrame(() => toShops()); }   // arrived from the header's Shop pill
  /* ---- cache-first data (stale-while-revalidate, no polling) ----
     1. Paint the cached public snapshot from IndexedDB immediately (first visit: calm in-place loading state).
     2. One check against the API: stats + first page of shops. Only when the result differs from the cache is IndexedDB rewritten and the page redrawn.
     3. Later checks happen only when the tab becomes visible again after a cooldown, or on the Refresh button. No timers; a hidden tab makes no requests. */
  if (q0) { q = q0; search.q.value = q0; load(true); requestAnimationFrame(() => toShops()); }
  let cachedSig = null, painted = false, checking = false;
  const defaultView = () => !q && !category && sort === "popular" && !flagged();
  const paintStats = st => { stats.textContent = `${st.shops} open shop${st.shops === 1 ? "" : "s"} · ${st.completedOrders} completed order${st.completedOrders === 1 ? "" : "s"}`; };
  const paintGrid = d => {
    token++; page = 1; // any older in-flight search response is now stale
    grid.replaceChildren(...d.shops.map(shopCard)); status.replaceChildren(); more.hidden = !d.hasMore;
    if (!d.shops.length) status.replaceChildren(empty("No shops are open yet.", "Check back soon."));
  };
  // Stats always follow fresh data; the directory grid is only redrawn while the person is on the default view
  // and has not loaded further pages, so a background update never disturbs a search, a filter or a "Show more" in progress.
  const apply = d => { paintStats(d.stats); if (defaultView() && page === 1) paintGrid(d); painted = true; };
  const fetchSnapshot = async () => {
    const [st, r] = await Promise.all([api("/api/marketplace/stats"), api("/api/marketplace/shops?sort=popular&page=1")]);
    return { stats: { shops: st.shops, completedOrders: st.completedOrders }, shops: r.shops, hasMore: !!r.hasMore };
  };
  // Resolves "changed" | "same" | "skipped" | "error".
  async function check({ force = false } = {}) {
    if (document.hidden || checking || !grid.isConnected) return "skipped";
    if (!force && Date.now() - marketLastCheck < MARKET_COOLDOWN_MS) return "skipped";
    checking = true;
    try {
      const data = await fetchSnapshot(); marketLastCheck = Date.now();
      const sig = JSON.stringify(data);
      if (sig === cachedSig) return "same";
      cachedSig = sig; apply(data); await writeSnapshot(data, sig); // overwrite IndexedDB only when the data actually changed
      return "changed";
    } catch (e) {
      if (!painted) status.replaceChildren(errorPanel(e, retry)); // with a cached page on screen a failed check stays silent
      return "error";
    } finally { checking = false; }
  }
  // "Try again": clear the error, show a clean loading state, run a fresh check.
  function retry() { status.replaceChildren(loading()); check({ force: true }); }
  async function refresh() {
    refreshBtn.disabled = true;
    try {
      if (!defaultView()) load(true);
      const r = await check({ force: true });
      if (r === "same") toast("Marketplace is up to date."); else if (r === "changed") toast("Marketplace updated."); else if (r === "error") toast("Could not refresh. Check your connection and try again.", true);
    } finally { refreshBtn.disabled = false; }
  }
  const onVisible = () => { if (!grid.isConnected) { document.removeEventListener("visibilitychange", onVisible); return; } if (!document.hidden) check(); };
  document.addEventListener("visibilitychange", onVisible);
  const snap = await readSnapshot();
  if (snap) { cachedSig = snap.sig; apply(snap.data); } else status.replaceChildren(loading());
  check(); // one lightweight check on mount (deferred by the visibility handler if the tab opened in the background)
}

/* ---------- shop page + cart + checkout ---------- */
/** Clean state for a shop that is closed and hidden by its owner, suspended, or does not exist (the server answers all three the same way). */
function shopUnavailable() {
  document.title = "Shop unavailable — RoShop StoreFront";
  show(h("div", { class: "section stack narrow" }, h("a", { href: "/" }, "← All shops"),
    h("div", { class: "panel stack" }, h("h1", {}, "This shop is unavailable"),
      h("p", { class: "muted" }, "It may be closed for restocking or no longer open. Please check back later, or browse other shops on the marketplace."),
      h("div", { class: "row" }, h("a", { class: "button", href: "/" }, "Browse shops"), state.me && h("a", { class: "button ghost", href: "/orders" }, "My orders")))));
}

async function shopPage(uid) {
  let r;
  try { r = await api("/api/marketplace/shops/" + uid); } catch (e) { if (e.status === 404) return shopUnavailable(); throw e; }
  const s = r.shop;
  document.title = `${s.name} — RoShop StoreFront`;
  // Robux via Plus and In-Game Gifting live beside the products: they keep their own selection and add to the same sticky bar (see services-shop.js).
  let svc = { node: null, hasAny: false, count: () => 0, subtotalMinor: () => 0, isEstimate: () => false, hasSelection: () => false };
  try { svc = await loadShopServices({ uid, acceptingOrders: s.acceptingOrders, isOwner: !!r.isOwner, onChange: () => drawCart() }); } catch { /* the product shop still works without the services */ }
  const byId = Object.fromEntries(r.products.map(p => [p.id, p]));
  const getItems = () => { const e = cart.get()[uid]; if (!e) return {}; for (const id of Object.keys(e.items)) if (!byId[id]) delete e.items[id]; return e.items; };
  let items = getItems();
  const persist = () => { const c = cart.get(); if (Object.keys(items).length) c[uid] = { shopId: r.shopId, name: s.name, items }; else delete c[uid]; cart.set(c); };
  const cartBar = h("div", { class: "cart sh-cart", hidden: true });
  dockObserver?.observe(cartBar);
  const subtotal = () => Object.entries(items).reduce((a, [id, q]) => a + byId[id].priceMinor * q, 0) + svc.subtotalMinor(), count = () => Object.values(items).reduce((a, q) => a + q, 0) + svc.count();
  const MAX_QTY = 100;   // same ceiling bump() has always applied; the Worker still re-validates price, stock and limits at checkout
  const ctl = {};        // product id -> { q, minus, plus } for the view on screen; rebuilt every time the list is drawn
  const syncCtl = id => {
    const c = ctl[id], n = items[id] || 0;
    if (!c) return;
    c.q.textContent = n;
    c.minus.setAttribute("aria-disabled", String(n <= 0));
    c.plus.setAttribute("aria-disabled", String(n >= MAX_QTY));
  };
  // Sticky bottom bar: "<N> items • ₱<Total>" and Proceed to Checkout. It stays in view on any shop that sells something; the button is off until something is selected.
  function drawBar() {
    const n = count(), total = subtotal();
    cartBar.hidden = !(r.products.length || svc.hasAny);
    cartBar.replaceChildren(
      h("span", { class: "sh-cart-ico", "aria-hidden": "true" }, icon("cart", "sh-i lg")),
      h("div", { class: "sh-cart-sum", role: "status" }, h("b", {}, `${n} item${n === 1 ? "" : "s"}`), " • ", h("span", { class: "sh-cart-total" }, (svc.hasGifting() ? moneyWhole : money)(total)), svc.isEstimate() ? h("small", { class: "muted" }, " (estimate)") : null),
      h("button", { class: "button sh-checkout", type: "button", disabled: !n, onclick: () => { if (count()) review(); } }, "Proceed to Checkout", icon("arrow", "sh-i")));
  }
  function drawCart() {
    drawBar();
    for (const id of Object.keys(ctl)) syncCtl(id);
    syncDock();
  }
  const bump = (id, d) => { const n = Math.max(0, Math.min(MAX_QTY, (items[id] || 0) + d)); n ? items[id] = n : delete items[id]; persist(); drawCart(); };
  // Checkout lives on its own page; the selection is already saved for this tab (product cart and service selection).
  const review = () => go(`/shop/${uid}/secure_checkout`);
  const canOrder = p => p.inStock && r.shop.acceptingOrders;
  // One quantity control for both views, so the cart, the sticky bar and the limits behave identically in Cards and Table.
  const qtyControl = p => {
    const q = h("span", { "aria-live": "polite" }, 0);
    const minus = h("button", { type: "button", "aria-label": "Remove one " + p.name, onclick: () => bump(p.id, -1) }, "−");
    const plus = h("button", { type: "button", "aria-label": "Add one " + p.name, onclick: () => bump(p.id, 1) }, "+");
    ctl[p.id] = { q, minus, plus };
    return h("div", { class: "qty", role: "group", "aria-label": "Quantity of " + p.name }, minus, q, plus);
  };
  const prod = p => h("article", { class: "product" }, h("h3", {}, p.name), p.description && h("p", { class: "muted small" }, p.description),
    h("div", { class: "row between" }, h("span", { class: "price" }, money(p.priceMinor)), p.inStock ? (canOrder(p) ? qtyControl(p) : null) : h("span", { class: "badge bad" }, "Out of stock")),
    p.lowStock && h("span", { class: "badge warn" }, "Low stock"),
    state.me && !r.isOwner && h("a", { class: "small muted", href: `/help?report=product:${p.id}` }, "Report this product"));
  const prow = p => h("li", { class: "prow" },
    h("div", { class: "pname" }, h("b", {}, p.name), state.me && !r.isOwner && h("a", { class: "small muted", href: `/help?report=product:${p.id}`, "aria-label": "Report " + p.name }, "Report")),
    h("div", { class: "pmeta" }, h("span", { class: "price" }, money(p.priceMinor)),
      !p.inStock ? h("span", { class: "badge bad" }, "Out of stock") : p.lowStock ? h("span", { class: "badge warn" }, "Low stock") : h("span", { class: "badge ok" }, "In stock")),
    canOrder(p) ? qtyControl(p) : null);
  // Products carry no offering tag of their own, so they are grouped under the offering the shop sells (a "Both" shop shows both).
  const offer = s.category === OFFERING_BOTH || CATS.includes(s.category) ? s.category : "";
  let view = "cards";   // Cards stays the default
  const listBox = h("div", { class: "stack" }), viewBtns = {};
  function drawList() {
    for (const id of Object.keys(ctl)) delete ctl[id];
    const body = view === "table" ? h("ul", { class: "plist", "aria-label": (offer ? offeringLabel(offer) + " " : "") + "products" }, r.products.map(prow)) : h("div", { class: "products" }, r.products.map(prod));
    listBox.replaceChildren(...nodesOnly([offer && h("h3", { class: "offer-head" }, offeringBadge(offer)), body]));
    for (const [k, b] of Object.entries(viewBtns)) b.setAttribute("aria-pressed", String(k === view));
    drawCart();
  }
  const viewToggle = r.products.length ? h("div", { class: "viewtoggle", role: "group", "aria-label": "Product view" },
    ["cards", "table"].map(k => viewBtns[k] = h("button", { type: "button", class: "vbtn", "aria-pressed": String(k === view), onclick: () => { if (view !== k) { view = k; drawList(); } } }, k === "cards" ? "Cards" : "Table"))) : null;
  const loy = r.loyalty;
  const partner = !!(s.officialPartner || s.is_official_partner);
  const tagline = s.description || (offer ? offeringLabel(offer) + " from an independent shop." : "Welcome to our shop.");
  const hero = h("section", { class: "sh-hero", "aria-labelledby": "sh-title" },
    h("div", { class: "sh-hero-mark" }, logoEl(s)),
    h("div", { class: "sh-hero-main" },
      s.premium && h("span", { class: "sh-premium", title: "Premium Subscriber" }, icon("crown", "sh-i"), "Premium"),
      h("h1", { id: "sh-title", class: "sh-title" }, h("span", { class: "sh-name" }, s.name),
        s.verified && h("img", { class: "trust-icon sh-ver", src: "/partner/verified.svg", alt: "Verified shop" }),
        partner && h("img", { class: "trust-icon sh-ver", src: "/partner/partner.svg", alt: "Official Partner" })),
      h("p", { class: "sh-tag" }, tagline)),
    h("p", { class: "sh-promo", "aria-hidden": "true" }, "Get more", h("br"), "with less!"));
  hero.style.setProperty("--sh-accent", s.accent || "var(--accent)");
  if (s.banner) hero.style.setProperty("--sh-banner", `url("${s.banner}")`);
  const pill = (ico, text, cls = "") => h("li", { class: "sh-pill " + cls }, icon(ico, "sh-i"), text);
  const pillLink = (ico, text, href, cls = "") => h("li", {}, h("a", { class: "sh-pill " + cls, href }, icon(ico, "sh-i"), text));
  const nDone = s.completedOrders;
  const pills = h("ul", { class: "sh-pills", "aria-label": "Shop highlights and actions" },
    (s.verified || partner) && pill("shield", "Trusted Shop"),
    s.acceptingOrders && pill("bolt", "Fast Delivery"),
    pill("star", `${nDone} Completed Order${nDone === 1 ? "" : "s"}`),
    offeringBadge(s.category) && h("li", { class: "sh-offer" }, offeringBadge(s.category)),
    pillLink("user", "Profile " + s.uid, `/profile/${s.uid}`),
    r.isOwner && pillLink("settings", "Manage this shop", "/dashboard"),
    state.me && !r.isOwner && pillLink("flag", "Report Shop", `/help?report=shop:${s.uid}`, "end"));
  show(h("a", { href: "/" }, "← All shops"),
    h("div", { class: "sh-top" }, hero, pills),
    s.hidden ? h("div", { class: "notice warn section", role: "status" }, h("b", {}, "Closed and hidden from the public. "), "Only the shop owner, its staff and the platform can see this preview; customers see “unavailable” and cannot order.", r.isOwner ? h("span", {}, " ", h("a", { href: `/dashboard/${r.shopId}/settings` }, "Reopen in Settings")) : null)
      : !s.acceptingOrders && h("div", { class: "notice section" }, "This shop is not accepting orders right now."),
    r.discounts.length ? h("section", { class: "section" }, h("h2", {}, "Offers"), h("div", { class: "row" }, r.discounts.map(d => h("span", { class: "badge ok" }, `${d.label}: ${d.kind === "percent" ? d.amount + "% off" : money(d.amount) + " off"}${d.minPurchaseMinor ? ` (min ${money(d.minPurchaseMinor)})` : ""}`)))) : null,
    loy.enabled && loy.tiers.length ? h("section", { class: "section" }, h("h2", {}, "Loyalty rewards"), h("p", { class: "muted small" }, loy.mode === "orders" ? "Tiers are earned by completed orders." : loy.mode === "spending" ? "Tiers are earned by total spending on completed orders." : "Tiers need both enough completed orders and enough spending."),
      loy.mine && h("div", { class: "notice good" }, loy.mine.tier ? `Your tier: ${loy.mine.tier.name}${loy.mine.tier.benefitPercent ? ` (${loy.mine.tier.benefitPercent}% off)` : ""}` : "You have no tier yet.", loy.mine.next ? ` · Next: ${loy.mine.next.name}` : ""),
      h("div", { class: "stack" }, loy.tiers.map(t => { const d = h("span", { class: "dot", "aria-hidden": "true" }, ICON[t.icon] || "⭐"); d.style.background = t.color; return h("div", { class: "tier" }, d, h("div", {}, h("b", {}, t.name), h("div", { class: "muted small" }, [loy.mode !== "spending" ? `${t.thresholdOrders} orders` : null, loy.mode !== "orders" ? money(t.thresholdSpendMinor) + " spent" : null].filter(Boolean).join(" · "), t.benefitPercent ? ` · ${t.benefitPercent}% off` : ""))); }))) : null,
    svc.node && h("div", { class: "section" }, svc.node),
    r.products.length || !svc.hasAny ? h("section", { class: "section stack" }, h("div", { class: "row between" }, h("h2", {}, "Products"), viewToggle), r.products.length ? listBox : empty("This shop has not listed any products yet.", "Please check back later.")) : null,
    cartBar);
  drawList();
}


/* ---------- profiles ---------- */
async function profilePage(rest) {
  const p = await api("/api/profiles/" + rest);
  if (p.official) return show(h("div", { class: "section stack narrow" }, h("div", { class: "panel" }, h("h1", {}, p.displayName || "RoShop", " ", officialBadge()), h("div", { class: "row" }, h("span", { class: "badge" }, "Official"), h("span", { class: "badge" }, "RoShop_Official")), h("p", { class: "muted" }, p.description)), officialContact()));
  show(h("div", { class: "section stack narrow" }, h("div", { class: "panel" }, h("h1", {}, p.displayName), h("div", { class: "row" }, trustRow(p), h("span", { class: "badge" }, p.uid)),
    p.description && h("p", { class: "muted" }, p.description), p.shop && h("a", { class: "button", href: p.shop.shopUrl }, "Visit shop"))));
}

/* ---------- auth ---------- */
async function loginPage() {
  if (state.me) return go("/account", true);
  show(h("div", { class: "section stack narrow" }, h("h1", {}, "Log in"), h("p", { class: "muted" }, "Welcome back. Enter your username and password."),
    form([{ name: "username", label: "Username", required: true, attrs: { autocomplete: "username", autocapitalize: "none", autocorrect: "off", spellcheck: "false", maxlength: "24" } }, { name: "password", label: "Password", type: "password", required: true, attrs: { autocomplete: "current-password" } }], "Log in",
      async (d, msg) => { checkUsername(d.username); await api("/api/auth/login", { method: "POST", body: d }); await loadMe(); go(safeNext(nextParam()), true); }),
    h("p", { class: "muted" }, h("a", { href: "/recover" }, "Forgot your password?"), " · ", h("a", { href: "/register" }, "Create an account"))));
}
async function registerPage() {
  if (state.me) return go("/account", true);
  const f = form([{ name: "username", label: "Username", required: true, hint: USERNAME_HINT, attrs: { autocomplete: "username", maxlength: "24", minlength: "6", pattern: USERNAME_PATTERN, title: USERNAME_HINT, autocapitalize: "none", autocorrect: "off", spellcheck: "false" } },
    { name: "password", label: "Password", type: "password", required: true, hint: "At least 8 characters", attrs: { autocomplete: "new-password", minlength: "8" } }], "Create account",
    async d => {
      checkUsername(d.username);
      const r = await api("/api/auth/register", { method: "POST", body: d }); await loadMe(); renderNav();
      show(h("div", { class: "section stack" }, secretPanel("Your recovery PIN", r.recoveryPin, `Write this PIN down now. It is the only way to reset your password and it will never be shown again. Your public profile ID is ${r.uid}.`, () => go(safeNext(nextParam()), true))));
    });
  show(h("div", { class: "section stack narrow" }, h("h1", {}, "Create your account"), h("p", { class: "muted" }, "Order from shops, follow your orders and apply to open a shop."), f, h("p", { class: "muted" }, "Already registered? ", h("a", { href: "/login" }, "Log in"))));
}
async function recoverPage() {
  const f = form([{ name: "username", label: "Username", required: true, attrs: { autocomplete: "username", autocapitalize: "none", autocorrect: "off", spellcheck: "false", maxlength: "24" } }, { name: "recoveryPin", label: "Recovery PIN", required: true, attrs: { inputmode: "numeric", placeholder: "XXXX-XXXX", maxlength: "9", autocomplete: "off" } },
    { name: "newPassword", label: "New password", type: "password", required: true, hint: "At least 8 characters", attrs: { autocomplete: "new-password", minlength: "8" } }], "Reset password",
    async d => { checkUsername(d.username); const r = await api("/api/auth/recover", { method: "POST", body: d }); show(h("div", { class: "section stack" }, secretPanel("Password reset — save your new PIN", r.recoveryPin, "Your old PIN no longer works. Store this new one safely; it will not be shown again.", () => go("/login", true)))); });
  show(h("div", { class: "section stack narrow" }, h("h1", {}, "Reset password"), h("p", { class: "muted" }, "Enter your username, the recovery PIN you saved at sign-up and a new password."), f));
}
async function setupPage() {
  const st = await api("/api/setup/status");
  if (!st.configured || st.ownerExists) return show(h("div", { class: "section stack narrow" }, h("h1", {}, "Setup"), h("div", { class: "notice" }, st.ownerExists ? "The Platform Owner account has already been created." : "Setup is not enabled. Add a BOOTSTRAP_SECRET to the Worker first.")));
  show(h("div", { class: "section stack narrow" }, h("h1", {}, "First-time setup"), h("p", { class: "muted" }, "Create the official RoShop Platform Owner account (username RoShop_Official). Enter the BOOTSTRAP_SECRET you saved in Cloudflare to authorize it. The secret is only used for this one-time setup and is never a login password."),
    form([{ name: "secret", label: "Setup secret", type: "password", required: true, attrs: { autocomplete: "off" } }], "Create official account",
      async d => { const r = await api("/api/bootstrap/owner", { method: "POST", body: { website: d.website, elapsed: d.elapsed }, headers: { "x-bootstrap-secret": d.secret } }); await loadMe(); renderNav();
        show(h("div", { class: "section stack" }, secretPanel("Owner recovery PIN", r.recoveryPin, `Your official username is ${r.username}. Save this PIN: it is how you set your password. Open “Reset password”, enter ${r.username}, this PIN and a new password. Afterwards delete BOOTSTRAP_SECRET from your Worker settings.`, () => go("/recover", true)))); })));
}

/* ---------- account ---------- */
async function accountPage() {
  if (!state.me) return needLogin();
  const [apps, shops] = await Promise.all([api("/api/applications/mine"), api("/api/shops/mine")]);
  const appItem = a => h("div", { class: "item" }, h("div", { class: "row between" }, h("b", {}, a.shop_name), statusBadge(a.status)), h("div", { class: "muted small" }, `Tracking reference ${a.tracking_ref} · ${date(a.created_at)}`),
    a.review_note && h("div", { class: "notice small" }, "Reviewer note: " + a.review_note),
    h("div", { class: "row" }, a.status === "requires_changes" && h("a", { class: "button sm", href: "/apply/" + a.tracking_ref }, "Update and resubmit"),
      ["pending_approval", "under_review", "requires_changes"].includes(a.status) && h("button", { class: "button sm danger", onclick: async () => { if (!confirm("Withdraw this application?")) return; try { await api(`/api/applications/${a.tracking_ref}/withdraw`, { method: "POST", body: {} }); toast("Application withdrawn."); state.render(); } catch (e) { toast(e.message, true); } } }, "Withdraw")));
  show(h("div", { class: "section stack" }, h("h1", {}, "Your account"),
    h("div", { class: "panel" }, h("div", { class: "row between" }, h("b", {}, state.me.username), h("span", { class: "badge" }, label(state.me.role))), h("div", { class: "muted small" }, "Public profile ID: ", h("a", { href: "/profile/" + state.me.uid }, state.me.uid))),
    robloxUsernamePanel(),
    shops.shops.length ? h("section", { class: "stack" }, h("h2", {}, "Your shops"), shops.shops.map(s => h("div", { class: "item row between" }, h("span", {}, s.name, " ", statusBadge(s.status)), h("a", { class: "button sm", href: `/dashboard/${s.id}` }, "Open dashboard")))) : null,
    h("section", { class: "stack" }, h("h2", {}, "Shop applications"), apps.applications.length ? apps.applications.map(appItem) : empty("You have not applied for a shop yet."), h("a", { class: "button ghost", href: "/apply" }, "Start a new application")),
    h("button", { class: "button ghost", onclick: async () => { await api("/api/auth/logout", { method: "POST", body: {} }); state.me = null; state.staff = null; state.platformStaff = null; go("/"); } }, "Log out")));
}

/* ---------- /apply: seller onboarding page (visual layer only; the questions, validation and API calls are unchanged) ---------- */
const APPLY_HINTS = {
  shopName: "e.g. Nova Robux Hub",
  category: "",
  description: "Tell buyers who you are, how you work and what makes your shop reliable…",
  productsOverview: "e.g. Robux via Plus and In-Game Gifting for popular experiences",
  contactDetails: "Discord or email, or type “skip”"
};
const applyBadge = () => h("span", { class: "apply-badge" }, icon("bag"), "Seller Application");
function applyGate() {
  const next = encodeURIComponent(location.pathname);
  const point = (ico, title, text) => h("li", {}, h("span", { class: "lp-ti" }, icon(ico, "lp-i lg")), h("div", {}, h("b", {}, title), h("span", {}, text)));
  show(h("div", { class: "section apply-gate-wrap" }, h("section", { class: "apply-gate", "aria-labelledby": "gate-h" },
    applyBadge(),
    h("h1", { id: "gate-h" }, "Log in to apply for a shop"),
    h("p", { class: "lead muted" }, "You need a RoShop StoreFront account to apply for a shop and manage it afterwards. Log in or create an account and you’ll come straight back here."),
    h("ul", { class: "apply-points", "aria-label": "Selling on RoShop" },
      point("bag", "Robux via Plus & In-Game Gifting", "Sell the two offerings buyers look for."),
      point("shield", "Platform-reviewed applications", "Every shop is checked before it goes public."),
      point("settings", "Built-in order tracking & storefront tools", "Manage orders and your shop from one dashboard.")),
    h("div", { class: "apply-actions" },
      h("a", { class: "button lg", href: "/login?next=" + next }, "Log in"),
      h("a", { class: "button ghost lg", href: "/register?next=" + next }, "Create account")))));
}

/* ---------- built-in rule-based application assistant (no external AI) ---------- */
async function applyPage(ref) {
  if (!state.me) return applyGate();
  const startedAt = Date.now();
  const steps = STEPS;
  const ans = {}; let i = 0, editing = null, existing = null;
  if (ref) {
    existing = (await api("/api/applications/mine")).applications.find(a => a.tracking_ref === ref && a.status === "requires_changes");
    if (!existing) return show(h("div", { class: "section stack narrow" }, h("div", { class: "notice" }, "That application cannot be edited."), h("a", { class: "button", href: "/account" }, "Back to account")));
    Object.assign(ans, { shopName: existing.shop_name, category: existing.category, description: existing.description, productsOverview: existing.products_overview, contactDetails: existing.contact_details }); i = steps.length;
  }
  const log = h("div", { class: "chat", role: "log", "aria-live": "polite", "aria-label": "Application conversation" }), input = h("div", { class: "stack" });
  let submitted = false;
  const progLabel = h("span", { class: "apply-prog-label" }), progBar = h("ol", { class: "apply-prog-bar", "aria-hidden": "true" }, steps.map(() => h("li", {})));
  const progress = h("div", { class: "apply-prog" }, progLabel, progBar);
  const restartBtn = h("button", { class: "button ghost sm", type: "button", onclick: () => restart() }, "Restart");
  // Progress follows the existing step index: "Step n of N" while answering, then Review, then Submitted.
  function sync() {
    const n = steps.length, reviewing = i >= n;
    progLabel.textContent = submitted ? "Submitted" : reviewing ? "Review & submit" : `Step ${i + 1} of ${n} · ${steps[i].name}`;
    [...progBar.children].forEach((li, k) => { li.className = submitted || reviewing || k < i ? "done" : k === i ? "current" : ""; });
    restartBtn.hidden = submitted;
  }
  function restart() {
    if (existing) { state.render(); return; }   // a resubmission reloads the saved application
    for (const k of Object.keys(ans)) delete ans[k];
    i = 0; editing = null; log.replaceChildren(); ask();
  }
  const bot = t => { log.append(h("div", { class: "bubble bot" }, t)); log.scrollTop = log.scrollHeight; };
  const me = t => { log.append(h("div", { class: "bubble me" }, t)); log.scrollTop = log.scrollHeight; };
  const validate = validateAnswer;
  function ask() {
    if (i >= steps.length) return review();
    const st = steps[i]; bot(st.ask); input.replaceChildren(); sync();
    if (st.type === "choice") return input.append(h("div", { class: "chips choice", role: "group", "aria-label": st.name }, st.options.map(c => h("button", { class: "chip", type: "button", title: st.display ? st.display(c) : null, "aria-pressed": editing ? String(ans[st.key] === c) : null, onclick: () => answer(c) }, c))));
    const hint = APPLY_HINTS[st.key] || "";
    const ctl = st.type === "long" ? h("textarea", { "aria-label": st.name, maxlength: st.max, placeholder: hint, rows: "4" }) : h("input", { "aria-label": st.name, maxlength: st.max, autocomplete: "off", placeholder: hint, enterkeyhint: "send" });
    // Enter sends (Shift+Enter adds a new line in the longer answers); a text input already submits its form on Enter.
    if (st.type === "long") ctl.addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); answer(ctl.value); } });
    if (ans[st.key] && editing) ctl.value = ans[st.key];
    input.append(h("form", { class: "stack", onsubmit: e => { e.preventDefault(); answer(ctl.value); } }, ctl, h("button", { class: "button", type: "submit" }, "Send")));
    ctl.focus({ preventScroll: true });
  }
  function answer(text) {
    const st = steps[i], r = validate(st, text);
    me(text.trim() || "(skipped)"); if (r.err) { bot(r.err); return; }
    ans[st.key] = r.v;
    if (editing) { editing = null; i = steps.length; } else i++;
    ask();
  }
  function review() {
    sync();
    bot(existing ? `Here is your updated application. The reviewer asked: “${existing.review_note}”. Check everything, then resubmit.` : "That's everything! Please review your application. Nothing is sent until you confirm.");
    const msg = h("p", { class: "form-msg", role: "status", "aria-live": "polite" });
    const submit = h("button", { class: "button", onclick: async e => {
      e.target.disabled = true;
      try {
        const body = { ...ans, website: "", elapsed: Date.now() - startedAt };
        const r = await api(existing ? `/api/applications/${ref}/resubmit` : "/api/applications", { method: "POST", body });
        input.replaceChildren(h("div", { class: "notice good" }, h("b", {}, "Application saved ✔"), h("p", {}, "Your tracking reference is ", h("b", {}, r.trackingReference), ". Status: Pending Approval. The Platform Owner will review it; check progress anytime in your account."), h("a", { class: "button", href: "/account" }, "View my applications")));
        bot("Done! Good luck with your shop."); submitted = true; sync();
      } catch (err) { msg.className = "form-msg err"; msg.textContent = err.message; e.target.disabled = false; }
    } }, existing ? "Resubmit application" : "Confirm and submit");
    input.replaceChildren(h("div", { class: "summary panel" }, steps.map(st => h("div", {}, h("b", {}, st.name), h("span", {}, showAnswer(st, ans[st.key]) || "—"), h("button", { class: "button sm ghost", onclick: () => { editing = true; i = steps.indexOf(st); ask(); } }, "Edit")))), submit, msg);
  }
  const next = (n, title, text) => h("li", {}, h("span", { class: "apply-n", "aria-hidden": "true" }, String(n)), h("div", {}, h("b", {}, title), h("span", {}, text)));
  show(h("div", { class: "section apply" },
    h("header", { class: "apply-head" }, applyBadge(),
      h("h1", {}, existing ? "Update your application" : "Open a shop"),
      h("p", { class: "lead muted" }, "Our assistant will guide you. Applications are reviewed by the platform before a shop goes public.")),
    h("div", { class: "apply-grid" },
      h("section", { class: "apply-card", "aria-label": "Shop application assistant" },
        h("div", { class: "apply-card-head" },
          h("div", { class: "apply-id" }, h("span", { class: "apply-avatar", "aria-hidden": "true" }, icon("bolt")), h("div", {}, h("b", {}, "RoShop Assistant"), h("span", { class: "apply-sub" }, "Guided shop application"))),
          restartBtn),
        progress, log, input),
      h("aside", { class: "apply-next", "aria-labelledby": "next-h" }, h("h2", { id: "next-h" }, "What happens next"),
        h("ol", {},
          next(1, "Answer quick shop details", "Name, offering, description and contact."),
          next(2, "Platform review before going public", "The Platform Owner checks every application."),
          next(3, "Configure offerings & open your shop", "Set up your storefront once approved."))))));
  ask();
}

/* ---------- customer orders ---------- */
/* Order card helpers (My orders): readable payment steps, copy buttons and a friendlier proof upload. Frontend only. */
const PAYING = ["awaiting_payment", "pending", "payment_review"];

function copyButton(text, what, label = "Copy") {
  return h("button", { class: "button sm ghost copy-btn", type: "button", "aria-label": `Copy ${what}`, onclick: async e => {
    const btn = e.currentTarget;
    try { await navigator.clipboard.writeText(String(text)); btn.textContent = "Copied ✓"; toast(`${what[0].toUpperCase()}${what.slice(1)} copied.`); setTimeout(() => { btn.textContent = label; }, 1800); }
    catch { toast("Could not copy. Select and copy it manually.", true); }
  } }, label);
}

/** Splits "1. … 2. … 3. …" run-on instructions into steps. Only a 1, 2, 3… sequence counts, so amounts and other numbers are never split. */
function parsePaySteps(raw) {
  const text = String(raw || "").replace(/\r/g, "").trim();
  const marks = []; let expect = 1, m;
  const re = /(^|\s)(\d{1,2})[.)]\s+(?=\S)/g;
  while ((m = re.exec(text))) if (Number(m[2]) === expect) { marks.push({ at: m.index + m[1].length, end: re.lastIndex }); expect++; }
  if (marks.length < 2) return { intro: text, steps: [] };
  const steps = marks.map((mk, i) => text.slice(mk.end, i + 1 < marks.length ? marks[i + 1].at : undefined).trim()).filter(Boolean);
  let intro = text.slice(0, marks[0].at).trim();
  if (/^how to pay\b[^\n.:]*[.:]?$/i.test(intro)) intro = "";   // the card already has its own "How to pay" heading
  return { intro, steps };
}

function howToPay(o) {
  const { intro, steps } = parsePaySteps(o.payment_instructions || "Contact the shop for payment instructions.");
  return h("details", { class: "pay-how", open: o.status !== "payment_review" },
    h("summary", {}, "How to pay"),
    h("div", { class: "stack" },
      intro && h("p", { class: "small" }, intro),
      steps.length ? h("ol", { class: "pay-steps" }, steps.map(t => h("li", {}, t))) : null));
}

function proofBox(o) {
  const MAX = 3 * 1024 * 1024, OK = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
  const kb = n => n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
  let file = null, previewUrl = null;
  const msg = h("p", { class: "form-msg", role: "status", "aria-live": "polite" });
  const thumb = h("img", { class: "proof-thumb", alt: "", hidden: true });
  const nameEl = h("span", { class: "proof-name" });
  const chosen = h("div", { class: "proof-chosen", hidden: true }, thumb, nameEl);
  const send = h("button", { class: "button sm", type: "button", disabled: true }, "Upload proof");
  const clear = h("button", { class: "button sm ghost", type: "button", hidden: true }, "Remove");
  const input = h("input", { type: "file", class: "proof-input", accept: OK.join(","), "aria-label": "Upload payment proof for " + o.reference });
  const zone = h("label", { class: "proof-zone" }, h("span", { class: "proof-zone-icon", "aria-hidden": "true" }, "⬆"),
    h("b", {}, o.status === "payment_review" ? "Replace your proof" : "Choose a file or drop it here"), h("small", { class: "muted" }, "JPEG, PNG, WebP or PDF · up to 3 MB"), input);

  const reset = () => {
    file = null; input.value = ""; if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null; }
    thumb.hidden = true; thumb.removeAttribute("src"); chosen.hidden = true; clear.hidden = true; send.disabled = true;
  };
  const fail = text => { reset(); msg.className = "form-msg err"; msg.textContent = text; };
  const pick = f => {
    if (!f) return;
    if (!OK.includes(f.type)) return fail("That file type is not accepted. Use a JPEG, PNG, WebP or PDF.");
    if (f.size > MAX) return fail(`That file is ${kb(f.size)}. The limit is 3 MB.`);
    reset(); file = f; msg.className = "form-msg"; msg.textContent = "";
    nameEl.textContent = `${f.name} · ${kb(f.size)}`;
    if (f.type.startsWith("image/")) { previewUrl = URL.createObjectURL(f); thumb.src = previewUrl; thumb.hidden = false; }
    chosen.hidden = false; clear.hidden = false; send.disabled = false;
  };
  input.addEventListener("change", () => pick(input.files[0]));
  clear.addEventListener("click", () => { reset(); msg.textContent = ""; });
  ["dragenter", "dragover"].forEach(ev => zone.addEventListener(ev, e => { e.preventDefault(); zone.classList.add("drag"); }));
  ["dragleave", "drop"].forEach(ev => zone.addEventListener(ev, e => { e.preventDefault(); zone.classList.remove("drag"); }));
  zone.addEventListener("drop", e => pick(e.dataTransfer?.files?.[0]));
  send.addEventListener("click", async () => {
    if (!file) return;
    send.disabled = true; clear.disabled = true; msg.className = "form-msg"; msg.textContent = "Uploading…";
    const fd = new FormData(); fd.append("orderId", o.id); fd.append("file", file);
    try { await api("/api/payment-proofs", { method: "POST", form: fd }); clearPayUi(); toast("Proof submitted. The shop will review it."); state.render(); }
    catch (err) { clear.disabled = false; send.disabled = false; msg.className = "form-msg err"; msg.textContent = err.message; }
  });

  const review = o.status === "payment_review";
  return h("section", { class: "proof-box" },
    h("div", { class: "row between" }, h("b", {}, review ? "Proof submitted" : o.proof_required ? "Payment proof required" : "Payment proof (optional)"),
      h("span", { class: "badge " + (review ? "ok" : o.proof_required ? "warn" : "") }, review ? "Waiting for shop review" : o.proof_required ? "Needed to continue" : "Speeds up verification")),
    zone, chosen, h("div", { class: "row" }, send, clear), msg,
    h("small", { class: "muted" }, "Private. Deleted when the order completes."));
}

async function ordersPage() {
  if (!state.me) return needLogin();
  if (new URLSearchParams(location.search).get("view") === "premium") return premiumOrdersView(show);   // Orders > Premium Activation (public/premium.js)
  const { orders, proofsEnabled } = await api("/api/orders/mine");
  prunePayUi(orders.filter(o => ["awaiting_payment", "pending", "payment_review"].includes(o.status)).map(o => o.id));   // forget a saved QR view whose order is no longer waiting for payment
  const item = o => {
    const det = h("div", { class: "stack" });
    const paying = PAYING.includes(o.status);
    const canProof = proofsEnabled && ["awaiting_payment", "payment_review"].includes(o.status);
    return h("article", { class: "item order-card" },
      h("div", { class: "row between" }, h("div", { class: "row" }, h("b", {}, o.reference), paying && copyButton(o.reference, "order reference")), statusBadge(o.status)),
      h("div", { class: "muted small" }, `${o.shop_name} · ${date(o.created_at)}`),
      h("div", { class: "order-total" }, h("span", {}, paying ? "Total due" : "Total"), h("div", { class: "row" }, h("b", { class: "order-amount" }, money(o.total_minor)), paying && copyButton((o.total_minor / 100).toFixed(2), "exact amount", "Copy amount"))),
      o.discount_minor ? h("div", { class: "muted small" }, `Includes ${money(o.discount_minor)} in savings`) : null,
      h("details", { class: "order-items", ontoggle: async e => { if (!e.target.open || det.children.length) return; det.append(loading()); try { const r = await api(`/api/orders/${o.id}/items`); det.replaceChildren(...r.items.map(x => h("div", { class: "row between small" }, h("span", {}, `${x.quantity} × ${x.name}`), h("span", {}, money(x.line_total_minor))))); } catch (err) { det.replaceChildren(errorPanel(err)); } } }, h("summary", {}, "View items"), det),
      paying && h("div", { class: "pay-now" },
        h("h3", {}, "Pay now"),
        howToPay(o),
        o.payment_qr && qrPanel({ orderId: o.id, qr: o.payment_qr, shopName: o.shop_name }),
        canProof && proofBox(o)),
      o.status === "processing" && o.completed_at && h("div", { class: "notice warn small", role: "status" }, h("b", {}, "Delivered — waiting for your confirmation. "), "Open the order to confirm you received it."),
      h("div", { class: "row" }, h("a", { class: "button sm", href: `/orders/${o.id}` }, ["completed", "cancelled", "rejected", "refunded"].includes(o.status) ? "View order" : "Open order session"),
        h("a", { class: "button sm ghost", href: "/help?order=" + o.reference }, "Get help"), h("a", { class: "button sm ghost", href: "/help?topic=payments" }, "Payment help")),
      paying && h("div", { class: "order-cancel" }, h("button", { class: "button sm danger", onclick: async () => { if (!confirm("Cancel this order?")) return; try { await api(`/api/orders/${o.id}/status`, { method: "POST", body: { status: "cancelled" } }); toast("Order cancelled."); state.render(); } catch (e) { toast(e.message, true); } } }, "Cancel order")));
  };
  show(h("div", { class: "section stack" }, h("h1", {}, "My orders"), ordersSwitch("orders"), orders.length ? orders.map(item) : empty("You have not placed any orders yet.", "Orders you place will show up here.")));
}

/* ---------- display settings: text size (Small / Default / Large / Extra Large) and theme, with reset ---------- */
function mountA11y() {
  const slot = document.querySelector("#a11y"); if (!slot || !window.rsPrefs) return;
  const SIZES = [["small", "Small"], ["default", "Default"], ["large", "Large"], ["xlarge", "Extra large"]];
  const THEMES = [["system", "Match device"], ["dark", "Dark"], ["light", "Light"], ["contrast", "High contrast"]];
  const live = h("p", { class: "muted small", role: "status", "aria-live": "polite" });
  const group = (legend, name, list, current, onPick) => h("fieldset", {}, h("legend", {}, legend),
    list.map(([v, t]) => h("label", {}, h("input", { type: "radio", name, value: v, checked: current === v, onchange: () => { onPick(v); live.textContent = legend + " set to " + t + "."; } }), t)));
  const sizes = group("Text size", "text-size", SIZES, window.rsPrefs.get(), v => window.rsPrefs.set(v));
  const themes = group("Theme", "theme", THEMES, window.rsPrefs.getTheme(), v => window.rsPrefs.setTheme(v));
  const sync = () => { sizes.querySelectorAll("input").forEach(i => { i.checked = i.value === window.rsPrefs.get(); }); themes.querySelectorAll("input").forEach(i => { i.checked = i.value === window.rsPrefs.getTheme(); }); };
  const panel = h("div", { class: "a11y-panel", id: "a11y-panel", role: "group", "aria-label": "Display settings", hidden: true }, themes, sizes,
    h("button", { class: "button ghost sm", type: "button", onclick: () => { window.rsPrefs.reset(); sync(); live.textContent = "Text size and theme reset to default."; } }, "Reset to default"), live);
  const btn = h("button", { class: "a11y-btn", type: "button", "aria-label": "Display settings: theme and text size", "aria-expanded": "false", "aria-controls": "a11y-panel" }, h("span", { "aria-hidden": "true" }, "Aa"));
  const setOpen = open => { panel.hidden = !open; btn.setAttribute("aria-expanded", String(open)); if (!open) live.textContent = ""; };
  btn.addEventListener("click", () => setOpen(panel.hidden));
  slot.addEventListener("keydown", e => { if (e.key === "Escape" && !panel.hidden) { setOpen(false); btn.focus(); } });
  document.addEventListener("click", e => { if (!panel.hidden && !slot.contains(e.target)) setOpen(false); });
  slot.append(btn, panel);
}

/* ---------- boot ---------- */
mountA11y();
await loadMe();
startAnnouncements();
mountWidget();
state.render();
