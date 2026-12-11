import { trustBadge, trustName } from "./partner/badges.js";
// RoShop StoreFront — shared helpers. All text is inserted with textContent (never innerHTML).
export const state = { me: null, render: null };

export async function api(path, { method = "GET", body, headers = {}, form } = {}) {
  const opts = { method, credentials: "same-origin", headers: { ...headers } };
  if (form) opts.body = form;
  else if (body !== undefined) { opts.body = JSON.stringify(body); opts.headers["content-type"] = "application/json"; }
  let res;
  try { res = await fetch(path, opts); } catch { throw new Error("Network problem. Check your connection and try again."); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || "Something went wrong."); e.status = res.status; e.data = data; throw e; }
  return data;
}

/** Username rule shared by register, login, recover (must match src/security.ts): 6-24 letters, digits, "_" or "-", any capitalization. */
export const USERNAME_PATTERN = "[A-Za-z0-9_-]{6,24}";
export const USERNAME_HINT = "6–24 characters: letters, numbers, underscores (_) or hyphens (-)";
export const USERNAME_RE = /^[A-Za-z0-9_-]{6,24}$/;
export function checkUsername(v) { if (!USERNAME_RE.test(String(v ?? ""))) throw new Error("Usernames are 6-24 characters: letters, numbers, underscores (_) or hyphens (-)."); return v; }

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value" || k === "checked" || k === "disabled" || k === "selected") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat(Infinity)) { if (kid == null || kid === false) continue; el.append(kid.nodeType ? kid : document.createTextNode(String(kid))); }
  return el;
}

/** Only real nodes/strings belong in the DOM: null, undefined and false (from `cond && node`) must never render as text. */
export const nodesOnly = list => list.flat(Infinity).filter(n => n != null && n !== false && n !== true);

/** The two offerings the marketplace filters by (must match OFFERINGS in src/shops.ts). */
export const OFFERINGS = ["Robux via Plus", "In-Game Gifting"];
/** Stored for a shop that sells both offerings; it shows up under either offering filter. */
export const OFFERING_BOTH = "Both";
/** Every offering a shop or application may choose (must match CATEGORIES in src/shops.ts). */
export const OFFERING_CHOICES = [...OFFERINGS, OFFERING_BOTH];
/** Readable name for a stored offering value ("Both" reads as "Robux via Plus & In-Game Gifting"). */
export const offeringLabel = c => c === OFFERING_BOTH ? OFFERINGS.join(" & ") : String(c ?? "");
const offerPill = c => h("span", { class: "badge " + (c === OFFERINGS[0] ? "offer-robux" : "offer-gift") }, c);
export const offeringBadge = c => c === OFFERING_BOTH ? h("span", { class: "offer-pair", title: offeringLabel(c) }, OFFERINGS.map(offerPill))
  : c && OFFERINGS.includes(c) ? offerPill(c) : null;

export const money = n => "₱" + (n / 100).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Whole-peso amounts (In-Game Gifting gamepasses) show without centavos, e.g. ₱180; anything with centavos (a promo or loyalty saving) keeps two decimals. */
export const moneyWhole = n => n % 100 === 0 ? "₱" + (n / 100).toLocaleString("en-PH", { maximumFractionDigits: 0 }) : money(n);
/* ---------- discount breakdown (shared by checkout, the sticky bar's order review and the order session) ----------
   The Worker stores every saving as { type: "discount" | "loyalty" | "promo", scope?, code?, label, amountMinor }.
   Orders placed before scope/code existed still render: a promo without a scope is simply called "Promo Code". */
const PROMO_TITLE = { shop: "Shop Promo", platform: "Platform Promo" };
export function discountLines(breakdown, discountMinor = 0) {
  const out = (Array.isArray(breakdown) ? breakdown : []).filter(b => b && Number.isFinite(b.amountMinor) && b.amountMinor > 0).map(b => {
    if (b.type === "promo") return { type: "promo", title: PROMO_TITLE[b.scope] || "Promo Code", detail: b.code || String(b.label || "").replace(/^Code\s+/i, ""), amountMinor: b.amountMinor };
    if (b.type === "loyalty") return { type: "loyalty", title: "Loyalty Tier Discount", detail: String(b.label || ""), amountMinor: b.amountMinor };
    return { type: "discount", title: "Shop Discount", detail: String(b.label || ""), amountMinor: b.amountMinor };
  });
  return !out.length && discountMinor > 0 ? [{ type: "savings", title: "Savings", detail: "", amountMinor: discountMinor }] : out;
}
/** Subtotal + one line per saving. Returns [] for an order with no savings unless `always` is set (the checkout card always shows its Subtotal). */
export function priceLines({ subtotalMinor, discountMinor = 0, breakdown }, { always = false } = {}) {
  const lines = discountLines(breakdown, discountMinor);
  if (!lines.length && !always) return [];
  return [h("div", { class: "row between pl" }, h("span", { class: "pl-title muted" }, "Subtotal"), h("span", { class: "pl-amt" }, money(subtotalMinor))),
    ...lines.map(l => h("div", { class: "row between pl pl-" + l.type }, h("span", { class: "pl-title muted" }, l.title, l.detail && h("small", { class: "pl-detail" }, l.detail)), h("span", { class: "pl-amt" }, "−" + money(l.amountMinor))))];
}
export const pesosToMinor = v => Math.round(parseFloat(v) * 100);
export const date = s => s ? new Date(s.replace(" ", "T") + "Z").toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "";
export const label = s => String(s).replace(/_/g, " ").replace(/^\w/, c => c.toUpperCase());

export const ICON = { store: "🏪", bag: "🛍️", game: "🎮", gift: "🎁", food: "🍜", tech: "💻", style: "👗", art: "🎨", book: "📚", music: "🎵", tools: "🛠️", star: "⭐" };

export function toast(text, err = false) {
  const box = document.querySelector("#toast"), t = h("div", { class: err ? "err" : "" }, text);
  box.append(t); setTimeout(() => t.remove(), 4500);
}
export const loading = () => h("div", { class: "loading" }, h("span", { class: "spinner" }), "Loading…");
export const empty = text => h("div", { class: "empty" }, text);
export function errorPanel(e, retry) {
  return h("div", { class: "notice err", role: "alert" }, h("p", {}, e.message || "Something went wrong."), retry && h("button", { class: "button ghost sm", onclick: retry }, "Try again"));
}
export function go(path, replace = false) {
  history[replace ? "replaceState" : "pushState"]({}, "", path);
  state.render();
}

/* ---- badges ---- */
export const verifiedBadge = () => trustBadge("verified");
export const premiumBadge = () => trustBadge("premium");
export const officialBadge = () => h("span", { class: "badge trust owner", title: "RoShop platform owner" }, h("img", { class: "trust-icon", src: "/partner/owner.svg", alt: "" }), "Official");
const TONE = { approved: "ok", completed: "ok", active: "ok", processing: "warn", pending_approval: "warn", under_review: "warn", requires_changes: "warn", awaiting_payment: "warn", payment_review: "warn", pending: "warn", rejected: "bad", cancelled: "bad", refunded: "bad", withdrawn: "", suspended: "bad", unused: "warn", redeemed: "ok", activated: "ok", expired: "bad", revoked: "bad", failed: "bad" };
export const statusBadge = s => h("span", { class: "badge " + (TONE[s] ?? "") }, label(s));

/* ---- shop visuals (built-in logo/colors for Free, uploads for Premium) ---- */
export function logoEl(shop) {
  const el = h("div", { class: "logo", "aria-hidden": "true" });
  el.style.setProperty("--accent", shop.accent);
  if (shop.logo) el.append(h("img", { src: shop.logo, alt: "", loading: "lazy" })); else el.append(ICON[shop.icon] || ICON.store);
  return el;
}
export function bannerEl(shop) {
  const el = h("div", { class: "banner", "aria-hidden": "true" });
  el.style.setProperty("--accent", shop.accent);
  if (shop.banner) el.style.backgroundImage = `url("${shop.banner}")`;
  return el;
}

export function shopCard(s) {
  const n = s.completedOrders, p = s.productCount;
  return h("article", { class: "card" }, bannerEl(s), h("div", { class: "body" }, logoEl(s),
    trustName(s, h("a", { href: `/shop/${s.uid}` }, s.name)),
    h("div", { class: "row" }, offeringBadge(s.category)),
    h("p", {}, s.description),
    h("p", { class: "meta" }, h("span", {}, `${n} completed order${n === 1 ? "" : "s"}`), h("span", {}, `${p} product${p === 1 ? "" : "s"}`)),
    h("span", { class: "visit", "aria-hidden": "true" }, "View shop")));
}

/* ---- forms ----
 field: {name,label,type,required,options:[[value,label]],attrs,hint,value}
 Every form carries a honeypot and elapsed-time field for the lightweight anti-bot check. */
function fieldEl(f) {
  const attrs = { name: f.name, id: "f_" + f.name + Math.random().toString(36).slice(2, 6), ...(f.required ? { required: true } : {}), ...(f.attrs || {}) };
  let input;
  if (f.type === "textarea") input = h("textarea", { ...attrs }, f.value ?? "");
  else if (f.type === "select") input = h("select", attrs, (f.options || []).map(([v, l]) => h("option", { value: v, selected: String(v) === String(f.value) }, l)));
  else if (f.type === "icons") return h("fieldset", { class: "field" }, h("legend", {}, f.label), h("div", { class: "icons" }, f.options.map(([v]) => h("label", { title: v }, ICON[v], h("input", { type: "radio", name: f.name, value: v, checked: v === f.value, "aria-label": v })))));
  else if (f.type === "colors") return h("fieldset", { class: "field" }, h("legend", {}, f.label), h("div", { class: "swatches" }, f.options.map(([v]) => { const l = h("label", { title: v }, h("input", { type: "radio", name: f.name, value: v, checked: v === f.value, "aria-label": "Color " + v })); l.style.background = v; return l; })));
  else if (f.type === "checkbox") return h("label", { class: "check" }, h("input", { type: "checkbox", name: f.name, checked: !!f.value }), f.label);
  else input = h("input", { type: f.type || "text", value: f.value ?? "", ...attrs });
  return h("label", { class: "field", for: attrs.id }, f.label, input, f.hint && h("small", { class: "muted" }, f.hint));
}
export function form(fields, submitLabel, onSubmit, opts = {}) {
  const t0 = Date.now();
  const msg = h("p", { class: "form-msg", role: "status", "aria-live": "polite" });
  const btn = h("button", { class: "button", type: "submit" }, submitLabel);
  const hp = h("div", { class: "hp", "aria-hidden": "true" }, h("label", {}, "Leave this empty", h("input", { name: "website", tabindex: "-1", autocomplete: "off" })));
  const f = h("form", { class: opts.class ?? "panel" }, fields.map(fieldEl), hp, btn, msg);
  f.addEventListener("submit", async e => {
    e.preventDefault();
    const data = { website: f.elements.website.value, elapsed: Date.now() - (opts.startedAt ?? t0) };
    for (const fl of fields) {
      if (fl.type === "icons" || fl.type === "colors") { data[fl.name] = f.querySelector(`input[name="${fl.name}"]:checked`)?.value; continue; }
      const el = f.elements[fl.name]; if (!el) continue;
      data[fl.name] = fl.type === "checkbox" ? el.checked : el.value;
    }
    msg.className = "form-msg"; msg.textContent = ""; btn.disabled = true;
    try { await onSubmit(data, msg, f); } catch (err) { msg.className = "form-msg err"; msg.textContent = err.message; }
    finally { btn.disabled = false; }
  });
  return f;
}
export const say = (msg, text, good = true) => { msg.className = "form-msg " + (good ? "good" : "err"); msg.textContent = text; };

export async function copyText(text) { try { await navigator.clipboard.writeText(text); toast("Copied."); } catch { toast("Select the text and copy it manually.", true); } }

/** Panel that shows a one-time secret (recovery PIN or activation key) and makes the user acknowledge it. */
export function secretPanel(title, secret, note, onDone) {
  const done = h("button", { class: "button", disabled: true, onclick: onDone }, "Continue");
  const ack = h("input", { type: "checkbox", onchange: e => { done.disabled = !e.target.checked; } });
  return h("div", { class: "panel narrow" }, h("h2", {}, title), h("div", { class: "pin" }, secret), h("p", { class: "muted" }, note),
    h("button", { class: "button ghost", onclick: () => copyText(secret) }, "Copy"), h("label", { class: "check" }, ack, "I have saved it somewhere safe"), done);
}
