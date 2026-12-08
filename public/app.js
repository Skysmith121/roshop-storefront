import { state, api, h, money, date, label, ICON, toast, loading, empty, errorPanel, go, verifiedBadge, premiumBadge, officialBadge, statusBadge, logoEl, bannerEl, shopBadges, shopCard, form, say, secretPanel } from "./core.js";
import { dashboardPage, ownerPage } from "./dashboard.js";
import { cart, mountCheckout, buildGroup, cartPage } from "./checkout.js";
import { mountWidget, helpPage } from "./assistant/core/index.js";
import { STEPS, CATS as ASSIST_CATS, validateAnswer } from "./assistant/applications/steps.js";

const app = document.querySelector("#app");
const CATS = ["Gaming", "Digital Goods", "Fashion", "Food & Drinks", "Electronics", "Services", "Art & Collectibles", "Home & Living", "Other"];
const show = (...nodes) => { app.replaceChildren(...nodes); };
const nextParam = () => new URLSearchParams(location.search).get("next");
const safeNext = p => (p && /^\/[^/\\]/.test(p) ? p : "/");

/* ---------- nav ---------- */
function renderNav() {
  const nav = document.querySelector("#nav"), me = state.me, path = location.pathname;
  const link = (href, text) => h("a", { href, "aria-current": path === href || (href !== "/" && path.startsWith(href)) ? "page" : null }, text);
  nav.replaceChildren(link("/", "Marketplace"),
    me && me.role !== "platform_owner" && link("/dashboard", me.role === "shop_owner" ? "My shops" : "Sell on StoreFront"),
    !me && link("/apply", "Sell on StoreFront"),
    me && link("/orders", "My orders"),
    link("/cart", cart.count() ? `Cart (${cart.count()})` : "Cart"),
    link("/help", "Help"),
    me?.role === "platform_owner" && link("/owner", "Owner panel"),
    me ? link("/account", me.username) : link("/login", "Log in"),
    !me && h("a", { href: "/register" }, "Sign up"));
  nav.classList.remove("open"); document.querySelector("#menu-btn").setAttribute("aria-expanded", "false");
}
document.querySelector("#menu-btn").addEventListener("click", e => { const open = document.querySelector("#nav").classList.toggle("open"); e.currentTarget.setAttribute("aria-expanded", String(open)); });
document.addEventListener("click", e => {
  const a = e.target.closest("a"); if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || a.target) return;
  const u = new URL(a.href, location.href);
  if (u.origin !== location.origin || /^\/(api|media)\//.test(u.pathname)) return;
  e.preventDefault(); go(u.pathname + u.search);
});
window.addEventListener("popstate", () => state.render());
window.addEventListener("cartchange", () => renderNav());

async function loadMe() { try { state.me = (await api("/api/auth/me")).user; } catch { state.me = null; } }

/* ---------- router ---------- */
const routes = [
  [/^\/$/, home], [/^\/shop\/(RS[A-Z0-9]{10})$/, shopPage], [/^\/profile\/(.+)$/, profilePage],
  [/^\/login$/, loginPage], [/^\/register$/, registerPage], [/^\/recover$/, recoverPage], [/^\/account$/, accountPage],
  [/^\/apply(?:\/(APP-[A-Z0-9]+))?$/, applyPage], [/^\/orders$/, ordersPage], [/^\/cart$/, () => cartPage(show)], [/^\/help$/, () => helpPage(show)], [/^\/setup$/, setupPage],
  [/^\/dashboard(?:\/([^/]+))?(?:\/([a-z]+))?$/, (a, b) => dashboardPage(show, a, b)], [/^\/owner(?:\/([a-z]+))?$/, a => ownerPage(show, a)]
];
state.render = async () => {
  renderNav(); show(loading()); window.scrollTo(0, 0);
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
async function home() {
  let q = "", category = "", sort = "popular", page = 1;
  const grid = h("div", { class: "shops" }), more = h("button", { class: "button ghost", hidden: true }, "Show more shops"), status = h("div", { "aria-live": "polite" });
  const chips = h("div", { class: "chips", role: "group", "aria-label": "Categories" });
  const stats = h("p", { class: "muted" });
  async function load(reset) {
    if (reset) { page = 1; grid.replaceChildren(); }
    status.replaceChildren(loading()); more.hidden = true;
    try {
      const p = new URLSearchParams({ sort, page }); if (q) p.set("q", q); if (category) p.set("category", category);
      const r = await api("/api/marketplace/shops?" + p);
      status.replaceChildren();
      grid.append(...r.shops.map(shopCard));
      if (!grid.children.length) status.replaceChildren(empty(q || category ? "No shops match your search. Try different words or another category." : "No shops are open yet. Check back soon."));
      more.hidden = !r.hasMore;
    } catch (e) { status.replaceChildren(errorPanel(e, () => load(false))); }
  }
  const drawChips = () => chips.replaceChildren(...["", ...CATS].map(c => h("button", { class: "chip", type: "button", "aria-pressed": String(category === c), onclick: () => { category = c; drawChips(); load(true); } }, c || "All")));
  drawChips(); more.onclick = () => { page++; load(false); };
  const search = h("form", { class: "row", role: "search", onsubmit: e => { e.preventDefault(); q = e.currentTarget.q.value.trim(); load(true); } },
    h("input", { name: "q", type: "search", placeholder: "Search shops", "aria-label": "Search shops", maxlength: "60", class: "grow" }),
    h("select", { "aria-label": "Sort shops", onchange: e => { sort = e.target.value; load(true); } }, h("option", { value: "popular" }, "Most completed orders"), h("option", { value: "new" }, "Newest")),
    h("button", { class: "button", type: "submit" }, "Search"));
  show(h("section", { class: "hero" }, h("p", { class: "eyebrow" }, "The independent marketplace"), h("h1", {}, "Discover independent shops."), h("p", { class: "muted" }, "Browse shops run by real sellers. Each shop has its own products, prices and rewards."), stats),
    h("section", { "aria-labelledby": "mk" }, h("h2", { id: "mk" }, "Shops"), h("div", { class: "filters" }, search, chips), grid, status, h("div", { class: "row" }, more)));
  api("/api/marketplace/stats").then(s => { stats.textContent = `${s.shops} open shop${s.shops === 1 ? "" : "s"} · ${s.completedOrders} completed orders`; }).catch(() => {});
  await load(true);
}

/* ---------- shop page + cart + checkout ---------- */
async function shopPage(uid) {
  const r = await api("/api/marketplace/shops/" + uid), s = r.shop;
  document.title = `${s.name} — RoShop StoreFront`;
  const byId = Object.fromEntries(r.products.map(p => [p.id, p]));
  const getItems = () => { const e = cart.get()[uid]; if (!e) return {}; for (const id of Object.keys(e.items)) if (!byId[id]) delete e.items[id]; return e.items; };
  let items = getItems();
  const persist = () => { const c = cart.get(); if (Object.keys(items).length) c[uid] = { shopId: r.shopId, name: s.name, items }; else delete c[uid]; cart.set(c); };
  const cartBar = h("div", { class: "cart", hidden: true }), checkout = h("div", { class: "stack" });
  const subtotal = () => Object.entries(items).reduce((a, [id, q]) => a + byId[id].priceMinor * q, 0), count = () => Object.values(items).reduce((a, q) => a + q, 0);
  const qtyEls = {};
  function drawCart() {
    cartBar.hidden = !count();
    cartBar.replaceChildren(h("div", {}, h("b", {}, `${count()} item${count() === 1 ? "" : "s"}`), " · ", money(subtotal())), h("button", { class: "button", onclick: review }, "Review order"));
    for (const [id, el] of Object.entries(qtyEls)) el.textContent = items[id] || 0;
  }
  const bump = (id, d) => { const n = Math.max(0, Math.min(100, (items[id] || 0) + d)); n ? items[id] = n : delete items[id]; persist(); drawCart(); };
  function review() {
    if (!state.me) { checkout.replaceChildren(h("div", { class: "notice" }, "Log in to place your order. ", h("a", { href: "/login?next=" + encodeURIComponent(location.pathname) }, "Log in"), " or ", h("a", { href: "/register" }, "create an account"), ".")); checkout.scrollIntoView(); return; }
    mountCheckout(checkout, [buildGroup(r, items)], st => { if (st.every(x => x.result)) { items = {}; drawCart(); } });
    checkout.scrollIntoView({ behavior: "smooth" });
  }
  const prod = p => h("article", { class: "product" }, h("h3", {}, p.name), p.description && h("p", { class: "muted small" }, p.description),
    h("div", { class: "row between" }, h("span", { class: "price" }, money(p.priceMinor)), p.inStock ? (r.shop.acceptingOrders ? h("div", { class: "qty" }, h("button", { "aria-label": "Remove one " + p.name, onclick: () => bump(p.id, -1) }, "−"), (qtyEls[p.id] = h("span", { "aria-live": "polite" }, 0)), h("button", { "aria-label": "Add one " + p.name, onclick: () => bump(p.id, 1) }, "+")) : null) : h("span", { class: "badge bad" }, "Out of stock")),
    p.lowStock && h("span", { class: "badge warn" }, "Low stock"),
    state.me && !r.isOwner && h("a", { class: "small muted", href: `/help?report=product:${p.id}` }, "Report this product"));
  const loy = r.loyalty;
  show(h("a", { href: "/" }, "← All shops"),
    h("div", { class: "hdr" }, bannerEl(s), h("div", { class: "body" }, logoEl(s), h("h1", {}, s.name), h("div", { class: "row" }, h("span", { class: "badge" }, s.category), shopBadges(s), h("a", { class: "badge", href: `/profile/${s.uid}` }, "Profile " + s.uid), state.me && !r.isOwner && h("a", { class: "badge", href: `/help?report=shop:${s.uid}` }, "Report shop")), h("p", { class: "muted" }, s.description),
      h("p", { class: "meta" }, `${s.completedOrders} completed orders`), r.isOwner && h("a", { class: "button sm ghost", href: "/dashboard" }, "Manage this shop"))),
    !s.acceptingOrders && h("div", { class: "notice section" }, "This shop is not accepting orders right now."),
    r.discounts.length ? h("section", { class: "section" }, h("h2", {}, "Offers"), h("div", { class: "row" }, r.discounts.map(d => h("span", { class: "badge ok" }, `${d.label}: ${d.kind === "percent" ? d.amount + "% off" : money(d.amount) + " off"}${d.minPurchaseMinor ? ` (min ${money(d.minPurchaseMinor)})` : ""}`)))) : null,
    loy.enabled && loy.tiers.length ? h("section", { class: "section" }, h("h2", {}, "Loyalty rewards"), h("p", { class: "muted small" }, loy.mode === "orders" ? "Tiers are earned by completed orders." : loy.mode === "spending" ? "Tiers are earned by total spending on completed orders." : "Tiers need both enough completed orders and enough spending."),
      loy.mine && h("div", { class: "notice good" }, loy.mine.tier ? `Your tier: ${loy.mine.tier.name}${loy.mine.tier.benefitPercent ? ` (${loy.mine.tier.benefitPercent}% off)` : ""}` : "You have no tier yet.", loy.mine.next ? ` · Next: ${loy.mine.next.name}` : ""),
      h("div", { class: "stack" }, loy.tiers.map(t => { const d = h("span", { class: "dot", "aria-hidden": "true" }, ICON[t.icon] || "⭐"); d.style.background = t.color; return h("div", { class: "tier" }, d, h("div", {}, h("b", {}, t.name), h("div", { class: "muted small" }, [loy.mode !== "spending" ? `${t.thresholdOrders} orders` : null, loy.mode !== "orders" ? money(t.thresholdSpendMinor) + " spent" : null].filter(Boolean).join(" · "), t.benefitPercent ? ` · ${t.benefitPercent}% off` : ""))); }))) : null,
    h("section", { class: "section" }, h("h2", {}, "Products"), r.products.length ? h("div", { class: "products" }, r.products.map(prod)) : empty("This shop has not listed any products yet.")),
    checkout, cartBar);
  drawCart();
}


/* ---------- profiles ---------- */
async function profilePage(rest) {
  const p = await api("/api/profiles/" + rest);
  if (p.official) return show(h("div", { class: "section stack narrow" }, h("div", { class: "panel" }, h("div", { class: "logo" }, "RS"), h("h1", {}, "RoShop ", officialBadge()), h("p", { class: "muted" }, p.description))));
  show(h("div", { class: "section stack narrow" }, h("div", { class: "panel" }, h("h1", {}, p.displayName), h("div", { class: "row" }, p.verified && verifiedBadge(), p.premium && premiumBadge(), h("span", { class: "badge" }, p.uid)),
    p.description && h("p", { class: "muted" }, p.description), p.shop && h("a", { class: "button", href: p.shop.shopUrl }, "Visit shop"))));
}

/* ---------- auth ---------- */
async function loginPage() {
  if (state.me) return go("/account", true);
  show(h("div", { class: "section stack narrow" }, h("h1", {}, "Log in"),
    form([{ name: "username", label: "Username", required: true, attrs: { autocomplete: "username", autocapitalize: "none" } }, { name: "password", label: "Password", type: "password", required: true, attrs: { autocomplete: "current-password" } }], "Log in",
      async (d, msg) => { await api("/api/auth/login", { method: "POST", body: d }); await loadMe(); go(safeNext(nextParam()), true); }),
    h("p", { class: "muted" }, h("a", { href: "/recover" }, "Forgot your password?"), " · ", h("a", { href: "/register" }, "Create an account"))));
}
async function registerPage() {
  if (state.me) return go("/account", true);
  const f = form([{ name: "username", label: "Username", required: true, hint: "3–24 letters, numbers or underscores", attrs: { autocomplete: "username", maxlength: "24", pattern: "[A-Za-z0-9_]{3,24}", autocapitalize: "none" } },
    { name: "password", label: "Password", type: "password", required: true, hint: "At least 8 characters", attrs: { autocomplete: "new-password", minlength: "8" } }], "Create account",
    async d => {
      const r = await api("/api/auth/register", { method: "POST", body: d }); await loadMe(); renderNav();
      show(h("div", { class: "section stack" }, secretPanel("Your recovery PIN", r.recoveryPin, `Write this PIN down now. It is the only way to reset your password and it will never be shown again. Your public profile ID is ${r.uid}.`, () => go(safeNext(nextParam()), true))));
    });
  show(h("div", { class: "section stack narrow" }, h("h1", {}, "Create your account"), f, h("p", { class: "muted" }, "Already registered? ", h("a", { href: "/login" }, "Log in"))));
}
async function recoverPage() {
  const f = form([{ name: "username", label: "Username", required: true }, { name: "recoveryPin", label: "Recovery PIN", required: true, attrs: { inputmode: "numeric", placeholder: "XXXX-XXXX", maxlength: "9", autocomplete: "off" } },
    { name: "newPassword", label: "New password", type: "password", required: true, hint: "At least 8 characters", attrs: { autocomplete: "new-password", minlength: "8" } }], "Reset password",
    async d => { const r = await api("/api/auth/recover", { method: "POST", body: d }); show(h("div", { class: "section stack" }, secretPanel("Password reset — save your new PIN", r.recoveryPin, "Your old PIN no longer works. Store this new one safely; it will not be shown again.", () => go("/login", true)))); });
  show(h("div", { class: "section stack narrow" }, h("h1", {}, "Reset password"), f));
}
async function setupPage() {
  const st = await api("/api/setup/status");
  if (!st.configured || st.ownerExists) return show(h("div", { class: "section stack narrow" }, h("h1", {}, "Setup"), h("div", { class: "notice" }, st.ownerExists ? "The Platform Owner account has already been created." : "Setup is not enabled. Add a BOOTSTRAP_SECRET to the Worker first.")));
  show(h("div", { class: "section stack narrow" }, h("h1", {}, "First-time setup"), h("p", { class: "muted" }, "Create the Platform Owner account. You need the BOOTSTRAP_SECRET you saved in Cloudflare."),
    form([{ name: "secret", label: "Setup secret", type: "password", required: true, attrs: { autocomplete: "off" } }, { name: "username", label: "Owner username", required: true, attrs: { autocomplete: "username" } }, { name: "password", label: "Password (12+ characters)", type: "password", required: true, attrs: { minlength: "12", autocomplete: "new-password" } }], "Create Platform Owner",
      async d => { const { secret, ...body } = d; const r = await api("/api/bootstrap/owner", { method: "POST", body, headers: { "x-bootstrap-secret": secret } }); await loadMe(); show(h("div", { class: "section stack" }, secretPanel("Owner recovery PIN", r.recoveryPin, "Save this PIN. Then delete BOOTSTRAP_SECRET from your Worker settings.", () => go("/owner", true)))); })));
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
    shops.shops.length ? h("section", { class: "stack" }, h("h2", {}, "Your shops"), shops.shops.map(s => h("div", { class: "item row between" }, h("span", {}, s.name, " ", statusBadge(s.status)), h("a", { class: "button sm", href: `/dashboard/${s.id}` }, "Open dashboard")))) : null,
    h("section", { class: "stack" }, h("h2", {}, "Shop applications"), apps.applications.length ? apps.applications.map(appItem) : empty("You have not applied for a shop yet."), h("a", { class: "button ghost", href: "/apply" }, "Start a new application")),
    h("button", { class: "button ghost", onclick: async () => { await api("/api/auth/logout", { method: "POST", body: {} }); state.me = null; go("/"); } }, "Log out")));
}

/* ---------- built-in rule-based application assistant (no external AI) ---------- */
async function applyPage(ref) {
  if (!state.me) return needLogin();
  const startedAt = Date.now();
  const steps = STEPS;
  const ans = {}; let i = 0, editing = null, existing = null;
  if (ref) {
    existing = (await api("/api/applications/mine")).applications.find(a => a.tracking_ref === ref && a.status === "requires_changes");
    if (!existing) return show(h("div", { class: "section stack narrow" }, h("div", { class: "notice" }, "That application cannot be edited."), h("a", { class: "button", href: "/account" }, "Back to account")));
    Object.assign(ans, { shopName: existing.shop_name, category: existing.category, description: existing.description, productsOverview: existing.products_overview, contactDetails: existing.contact_details }); i = steps.length;
  }
  const log = h("div", { class: "chat", role: "log", "aria-live": "polite" }), input = h("div", { class: "stack" });
  const bot = t => { log.append(h("div", { class: "bubble bot" }, t)); log.scrollTop = log.scrollHeight; };
  const me = t => { log.append(h("div", { class: "bubble me" }, t)); log.scrollTop = log.scrollHeight; };
  const validate = validateAnswer;
  function ask() {
    if (i >= steps.length) return review();
    const st = steps[i]; bot(st.ask); input.replaceChildren();
    if (st.type === "choice") return input.append(h("div", { class: "chips" }, st.options.map(c => h("button", { class: "chip", type: "button", onclick: () => answer(c) }, c))));
    const ctl = st.type === "long" ? h("textarea", { "aria-label": st.name, maxlength: st.max }) : h("input", { "aria-label": st.name, maxlength: st.max, autocomplete: "off" });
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
    bot(existing ? `Here is your updated application. The reviewer asked: “${existing.review_note}”. Check everything, then resubmit.` : "That's everything! Please review your application. Nothing is sent until you confirm.");
    const msg = h("p", { class: "form-msg", role: "status", "aria-live": "polite" });
    const submit = h("button", { class: "button", onclick: async e => {
      e.target.disabled = true;
      try {
        const body = { ...ans, website: "", elapsed: Date.now() - startedAt };
        const r = await api(existing ? `/api/applications/${ref}/resubmit` : "/api/applications", { method: "POST", body });
        input.replaceChildren(h("div", { class: "notice good" }, h("b", {}, "Application saved ✔"), h("p", {}, "Your tracking reference is ", h("b", {}, r.trackingReference), ". Status: Pending Approval. The Platform Owner will review it; check progress anytime in your account."), h("a", { class: "button", href: "/account" }, "View my applications")));
        bot("Done! Good luck with your shop.");
      } catch (err) { msg.className = "form-msg err"; msg.textContent = err.message; e.target.disabled = false; }
    } }, existing ? "Resubmit application" : "Confirm and submit");
    input.replaceChildren(h("div", { class: "summary panel" }, steps.map(st => h("div", {}, h("b", {}, st.name), h("span", {}, ans[st.key] || "—"), h("button", { class: "button sm ghost", onclick: () => { editing = true; i = steps.indexOf(st); ask(); } }, "Edit")))), submit, msg);
  }
  show(h("div", { class: "section stack narrow" }, h("h1", {}, existing ? "Update your application" : "Open a shop"), h("p", { class: "muted" }, "Our assistant will guide you. Applications are reviewed by the platform before a shop goes public."), h("div", { class: "panel" }, log, input)));
  ask();
}

/* ---------- customer orders ---------- */
async function ordersPage() {
  if (!state.me) return needLogin();
  const { orders, proofsEnabled } = await api("/api/orders/mine");
  const item = o => {
    const det = h("div", { class: "stack" });
    return h("article", { class: "item" }, h("div", { class: "row between" }, h("b", {}, o.reference), statusBadge(o.status)), h("div", { class: "muted small" }, `${o.shop_name} · ${date(o.created_at)}`),
      h("div", { class: "row between" }, h("span", {}, "Total"), h("b", {}, money(o.total_minor))), o.discount_minor ? h("div", { class: "muted small" }, `Includes ${money(o.discount_minor)} in savings`) : null,
      ["awaiting_payment", "pending", "payment_review"].includes(o.status) && h("div", { class: "notice small" }, h("b", {}, "How to pay: "), o.payment_instructions || "Contact the shop for payment instructions."),
      h("details", { ontoggle: async e => { if (!e.target.open || det.children.length) return; det.append(loading()); try { const r = await api(`/api/orders/${o.id}/items`); det.replaceChildren(...r.items.map(x => h("div", { class: "row between small" }, h("span", {}, `${x.quantity} × ${x.name}`), h("span", {}, money(x.line_total_minor))))); } catch (err) { det.replaceChildren(errorPanel(err)); } } }, h("summary", {}, "Items"), det),
      proofsEnabled && ["awaiting_payment", "payment_review"].includes(o.status) && h("div", { class: "item" }, h("b", {}, o.proof_required ? "Payment proof required" : "Payment proof (optional)"), h("input", { type: "file", accept: "image/jpeg,image/png,image/webp,application/pdf", "aria-label": "Upload payment proof for " + o.reference, onchange: async e => { const f = e.target.files[0]; if (!f) return; const fd = new FormData(); fd.append("orderId", o.id); fd.append("file", f); try { await api("/api/payment-proofs", { method: "POST", form: fd }); toast("Proof submitted. The shop will review it."); state.render(); } catch (err) { toast(err.message, true); e.target.value = ""; } } }), h("small", { class: "muted" }, "JPEG, PNG, WebP or PDF, up to 3 MB. Private; deleted when the order completes.")),
      h("div", { class: "row" }, h("a", { class: "button sm ghost", href: "/help?order=" + o.reference }, "Get help"), h("a", { class: "button sm ghost", href: "/help?topic=payments" }, "Payment help")),
      ["awaiting_payment", "pending", "payment_review"].includes(o.status) && h("button", { class: "button sm danger", onclick: async () => { if (!confirm("Cancel this order?")) return; try { await api(`/api/orders/${o.id}/status`, { method: "POST", body: { status: "cancelled" } }); toast("Order cancelled."); state.render(); } catch (e) { toast(e.message, true); } } }, "Cancel order"));
  };
  show(h("div", { class: "section stack" }, h("h1", {}, "My orders"), orders.length ? orders.map(item) : empty("You have not placed any orders yet.")));
}

/* ---------- boot ---------- */
await loadMe();
mountWidget();
state.render();
