// Shop Owner dashboard: Robux via Plus (spreadsheet-style package grid) and In-Game Gifting (supported games + gifting items).
// Every call goes to an endpoint that already exists in src/roblox-gifting/ (see phase2-routes.ts). The Worker stays the only authority:
// the checks below mirror its rules so mistakes are caught before sending, but every limit (50 Robux amounts, 30 Free / 250 Premium games) is enforced there.
import { h, money, toast, empty, form, nodesOnly } from "./core.js";
import { request, clean, rbx } from "./services-api.js";

const MAX_PRICE_MINOR = 100_000_000;     // PHP 1,000,000.00 (same ceiling as products)
const MAX_ROBUX_AMOUNT = 100_000_000;
const MAX_STOCK = 1_000_000;
const MAX_GIFT_ROBUX_PRICE = 10_000_000;
const MAX_RATE_MINOR = 100_000_000;

const wholeNumber = (v, min, max) => {
  const s = String(v ?? "").replace(/[,\s]/g, "");
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) && n >= min && n <= max ? n : null;
};
const pesoToMinor = v => {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(v ?? "").replace(/[,\s₱]/g, ""));
  if (!m) return null;
  const minor = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0") || 0);
  return Number.isSafeInteger(minor) && minor <= MAX_PRICE_MINOR ? minor : null;
};
// In-Game Gifting rate. The owner works in pesos per 1 Robux (for example 0.45). The Worker stores it, unchanged, as whole centavos per 1,000 Robux
// (rateMinorPer1000Robux) and prices an item as ceil(robuxPrice × rate / 1000) centavos, which is robuxPrice × the per-Robux rate rounded up to the next centavo.
// pesos per Robux × 100,000 = centavos per 1,000 Robux, so up to 5 decimal places convert exactly.
// Two decimals (0.45) are what shops normally use and the screen recommends them; the lowest rate is ₱0.01 per Robux.
const RATE_SCALE = 100_000;
const MIN_RATE_STORED = 1_000;   // the lowest rate a shop can set: ₱0.01 per Robux
const perRobuxToStored = v => {
  const m = /^(\d*)(?:\.(\d{1,5}))?$/.exec(String(v ?? "").replace(/[,\s₱]/g, ""));
  if (!m || (!m[1] && !m[2])) return null;
  const n = Number(m[1] || 0) * RATE_SCALE + Number((m[2] ?? "").padEnd(5, "0") || 0);
  return Number.isSafeInteger(n) && n <= MAX_RATE_MINOR ? n : null;
};
const storedToPerRobux = n => {
  if (!n || n < 1) return "";
  const frac = String(n % RATE_SCALE).padStart(5, "0").replace(/0+$/, "").padEnd(2, "0");
  return `${Math.floor(n / RATE_SCALE)}.${frac}`;
};
const giftEstimate = (robux, stored) => (stored >= 1 ? Math.ceil((robux * stored) / 1000) : null);
const fill = (el, ...kids) => el.replaceChildren(...nodesOnly(kids));   // never prints null / false as text
const badge = (text, tone = "") => h("span", { class: "badge" + (tone ? " " + tone : "") }, text);
const guard = (shop) => { if (shop.status !== "active") throw new Error("This shop is suspended. You can view it but not change it."); };

/* ===================================================================== Robux via Plus ===================================================================== */

/** The same rules as POST/PATCH .../services/robux-plus/tiers: label 1-80, whole Robux amount, price in pesos (above zero), stock empty = unlimited. Tiers carry no description. */
function tierBody(r) {
  const label = clean(r.label);
  if (label.length < 1 || label.length > 80) return { error: "Enter a package name (1–80 characters)." };
  const robuxAmount = wholeNumber(r.robux, 1, MAX_ROBUX_AMOUNT);
  if (robuxAmount === null) return { error: "The Robux amount must be a whole number from 1 to 100,000,000." };
  const priceMinor = pesoToMinor(r.price);
  if (priceMinor === null) return { error: "Enter the price in pesos, for example 49.50 (up to ₱1,000,000.00)." };
  if (priceMinor < 1) return { error: "The price must be more than ₱0.00." };
  const stockText = String(r.stock ?? "").trim();
  let stock = null;
  if (stockText !== "") {
    stock = wholeNumber(stockText, 0, MAX_STOCK);
    if (stock === null) return { error: "Stock must be a whole number, or empty for unlimited." };
  }
  return { body: { label, robuxAmount, priceMinor, stock } };
}

const DEFAULT_ROWS = 10, ROW_STEP = 5, DEFAULT_PACKAGE = "Robux via Plus";
const glyph = kind => h("span", { class: "rvp-glyph " + kind, "aria-hidden": "true" });
/** A collapsible card; the summary is the card header. */
const card = (title, { icon, sub, open = true, extra } = {}, ...body) => h("details", { class: "rvp-card", open },
  h("summary", {}, icon && glyph(icon), h("span", { class: "rvp-title" }, h("h2", {}, title), sub && h("span", { class: "muted small" }, sub)), extra, h("span", { class: "rvp-chev", "aria-hidden": "true" }, "▾")),
  h("div", { class: "rvp-body" }, body));

export async function robuxPlusPage(shop, dataTable) {
  const base = `/api/shops/${shop.id}/services/robux-plus`, writable = shop.status === "active";
  let data = await request(base);

  /* ---- shared package name (saved as every tier's label) ---- */
  const commonName = () => { const names = new Set(data.tiers.map(t => t.label)); return names.size === 1 ? [...names][0] : DEFAULT_PACKAGE; };
  let initialName = commonName(), nameTouched = false, busy = false;
  const nameInput = h("input", { id: "rvp-name", type: "text", maxlength: "80", autocomplete: "off", value: initialName, disabled: !writable, "aria-describedby": "rvp-name-help",
    oninput: () => { nameTouched = true; } });
  const nameHelp = h("p", { class: "muted small", id: "rvp-name-help", hidden: true }, "One name for all your packages. If you change it and press Save Changes, your saved amounts are renamed too.");
  const infoBtn = h("button", { type: "button", class: "rvp-info", "aria-label": "About the package name", "aria-expanded": "false", "aria-controls": "rvp-name-help",
    onclick: () => { nameHelp.hidden = !nameHelp.hidden; infoBtn.setAttribute("aria-expanded", String(!nameHelp.hidden)); } }, "i");
  const nameCard = h("div", { class: "rvp-card rvp-body rvp-name" },
    h("div", { class: "row" }, h("label", { for: "rvp-name" }, "Package Name"), infoBtn), nameInput, nameHelp);

  /* ---- stock display: saved as soon as it is switched ---- */
  const stockSwitch = h("button", { type: "button", class: "rvp-switch", role: "switch", "aria-label": "Show stock to customers", "aria-describedby": "rvp-stock-note", onclick: toggleStock });
  const drawSwitch = () => { const on = data.showStock !== false; stockSwitch.setAttribute("aria-checked", String(on)); stockSwitch.textContent = on ? "ON" : "OFF"; };
  async function toggleStock() {
    const next = data.showStock === false;
    stockSwitch.disabled = true;
    try {
      guard(shop);
      await request(base, { method: "PUT", body: { showStock: next } });
      data.showStock = next; toast(next ? "Stock status is now shown." : "Stock status is now hidden.");
    } catch (e) { toast(e.message, true); }
    stockSwitch.disabled = !writable; drawSwitch();
  }
  stockSwitch.disabled = !writable; drawSwitch();
  const stockCard = card("Stock Display", { icon: "cube" },
    h("div", { class: "rvp-toggle" },
      h("div", {}, h("b", {}, "Show stock to customers"), h("p", { class: "muted small" }, "Display stock status beside Robux packages.")),
      stockSwitch),
    h("p", { class: "rvp-note muted small", id: "rvp-stock-note" }, "When off, In stock and Low stock are hidden. Sold-out packages still say Out of stock. You can still manage stock here."));

  /* ---- service switch + customer note ---- */
  const offNotice = h("div", { class: "notice warn row between", role: "status" });
  const settingsCard = card("Service settings", { open: !data.enabled },
    form([
      { name: "enabled", label: "Show Robux via Plus on my shop page", type: "checkbox", value: data.enabled },
      { name: "note", label: "Note for customers (optional)", value: data.note, attrs: { maxlength: "600" }, hint: "Shown above your price list." }
    ], "Save settings", async d => {
      guard(shop);
      const note = clean(d.note);
      if (note.length > 600) throw new Error("The note can be up to 600 characters.");
      await request(base, { method: "PUT", body: { enabled: !!d.enabled, note } });
      data.enabled = !!d.enabled; data.note = note; drawOff(); toast("Settings saved.");
    }, { class: "stack" }));
  function drawOff() {
    offNotice.hidden = !!data.enabled;
    fill(offNotice, h("span", {}, "Robux via Plus is off, so customers can’t see your packages."),
      h("button", { type: "button", class: "button sm ghost", onclick: () => { settingsCard.open = true; settingsCard.scrollIntoView({ behavior: "smooth", block: "start" }); } }, "Open settings"));
  }

  /* ---- existing amounts ---- */
  const run = async (fn, ok) => { try { guard(shop); await fn(); if (ok) toast(ok); await refresh(); } catch (e) { toast(e.message, true); } };
  const editForm = t => form([
    { name: "label", label: "Package name", required: true, value: t.label, attrs: { maxlength: "80" } },
    { name: "robux", label: "Robux amount", type: "number", required: true, value: t.robuxAmount, attrs: { min: "1", step: "1", inputmode: "numeric" } },
    { name: "price", label: "Price (₱)", type: "number", required: true, value: (t.priceMinor / 100).toFixed(2), attrs: { min: "0.01", step: "0.01", inputmode: "decimal" } },
    { name: "stock", label: "Stock", type: "number", value: t.stock ?? "", hint: "Leave empty for unlimited", attrs: { min: "0", step: "1", inputmode: "numeric" } },
    { name: "active", label: "Visible in shop", type: "checkbox", value: t.active }
  ], "Save changes", async d => {
    guard(shop);
    const v = tierBody(d);
    if (v.error) throw new Error(v.error);
    await request(`${base}/tiers/${t.id}`, { method: "PATCH", body: { ...v.body, note: "", active: !!d.active } });
    toast("Saved."); await refresh();
  }, { class: "stack" });

  const listBox = h("div", { class: "stack" }), usedText = h("span", { class: "muted small" });
  const listCard = card("Your Robux amounts", { extra: usedText }, listBox);
  function drawList() {
    const rows = data.tiers.map(t => ({
      cells: [
        h("b", {}, t.label), rbx(t.robuxAmount), money(t.priceMinor), t.stock === null ? "Unlimited" : String(t.stock),
        h("span", { class: "row" }, t.active ? badge("Visible", "ok") : badge("Hidden"), t.stock === 0 && badge("Out of stock", "bad"))
      ],
      actions: [
        h("button", { class: "button sm ghost", type: "button", disabled: !writable, onclick: () => run(() => request(`${base}/tiers/${t.id}`, { method: "PATCH", body: { active: !t.active } }), t.active ? "Hidden from your shop." : "Now visible.") }, t.active ? "Hide" : "Show"),
        h("button", { class: "button sm danger", type: "button", disabled: !writable, onclick: () => { if (!confirm(`Delete ${rbx(t.robuxAmount)} Robux (${money(t.priceMinor)})?`)) return; run(() => request(`${base}/tiers/${t.id}`, { method: "DELETE" }), "Deleted."); } }, "Delete")
      ],
      detail: () => editForm(t), detailLabel: "Edit"
    }));
    usedText.textContent = `${data.tiers.length} of ${data.maxTiers} used`;
    fill(listBox, dataTable(["Package", "Robux", "Price", "Stock", "Status"], rows, "No Robux amounts yet. Fill in the table above."));
  }

  /* ---- package grid: every filled row becomes one ordinary tier through POST .../tiers ---- */
  const rows = []; let nextKey = 1;
  const blank = () => ({ key: nextKey++, robux: "", price: "", stock: "", error: "" });
  const isBlank = r => !String(r.robux).trim() && !String(r.price).trim() && !String(r.stock).trim();
  const remaining = () => Math.max(0, data.maxTiers - data.tiers.length);
  /** Ten rows by default, never more empty rows than the shop can still save, and never drops something typed. */
  function fitRows() {
    let last = -1;
    rows.forEach((r, i) => { if (!isBlank(r) || r.error) last = i; });
    const length = Math.max(Math.min(Math.max(rows.length, DEFAULT_ROWS), remaining()), last + 1);
    if (rows.length > length) rows.length = length;
    while (rows.length < length) rows.push(blank());
  }

  const gridBox = h("div", { class: "rvp-gridbox" });
  const gridCard = card("Robux Packages", { icon: "grid", sub: "Set the amount of Robux and its price. You’ll get 10 rows by default." }, gridBox);
  const msg = h("p", { class: "form-msg", role: "status", "aria-live": "polite" });
  const say = (text, bad) => { msg.className = "form-msg" + (bad ? " err" : text ? " good" : ""); msg.textContent = text; };
  const resetBtn = h("button", { type: "button", class: "button ghost lg", onclick: reset }, "↻ Reset");
  const saveBtn = h("button", { type: "button", class: "button lg", onclick: save }, "Save Changes");

  function rowEl(r, i) {
    const input = (name, label, placeholder, inputmode) => h("input", { type: "text", id: `rvp${r.key}_${name}`, value: r[name], placeholder, inputmode, autocomplete: "off",
      "aria-label": `${label}, row ${i + 1}`, "aria-invalid": r.error ? "true" : null, disabled: busy || !writable, oninput: e => { r[name] = e.target.value; } });
    return h("li", { class: "rvp-row" + (r.error ? " bad" : "") },
      h("span", { class: "rvp-num", "aria-hidden": "true" }, i + 1),
      input("robux", "Robux amount", "Amount", "numeric"),
      input("price", "Price in pesos", "Price", "decimal"),
      input("stock", "Stock, empty means unlimited", "∞", "numeric"),
      r.error && h("p", { class: "form-msg err", role: "alert" }, r.error));
  }

  function draw() {
    const full = remaining() === 0;
    fill(gridBox,
      full && h("div", { class: "notice warn", role: "status" }, `You have reached the limit of ${data.maxTiers} Robux amounts. Delete one to add another.`),
      rows.length > 0 && h("div", { class: "rvp-grid" },
        h("div", { class: "rvp-row rvp-head", "aria-hidden": "true" }, h("span", {}, "#"), h("span", {}, "Robux Amount (Robux)"), h("span", {}, "Price (₱)"), h("span", {}, "Stock")),
        h("ol", {}, rows.map(rowEl))),
      h("div", { class: "row between" },
        h("span", { class: "muted small" }, `${rows.length} row${rows.length === 1 ? "" : "s"} · Empty stock means unlimited · ${remaining()} of ${data.maxTiers} slots free`),
        h("button", { type: "button", class: "button ghost rvp-add", disabled: busy || !writable || rows.length >= remaining(),
          onclick: () => {
            const first = rows.length, n = Math.min(ROW_STEP, remaining() - rows.length);
            for (let k = 0; k < n; k++) rows.push(blank());
            say(""); draw(); gridBox.querySelector(`#rvp${rows[first]?.key}_robux`)?.focus();
          } }, "+ Add more rows")));
    nameInput.disabled = busy || !writable;
    resetBtn.disabled = busy || !writable;
    saveBtn.disabled = busy || !writable;
    saveBtn.textContent = busy ? "Saving…" : "Save Changes";
  }

  function reset() {
    if ((rows.some(r => !isBlank(r)) || nameTouched) && !confirm("Clear everything you typed here? Saved amounts are not affected.")) return;
    rows.length = 0; fitRows();
    nameTouched = false; nameInput.value = initialName = commonName();
    say(""); draw();
  }

  async function save() {
    if (busy) return;
    try { guard(shop); } catch (e) { return say(e.message, true); }
    const name = clean(nameInput.value);
    if (name.length < 1 || name.length > 80) { say("Enter a package name (1–80 characters).", true); return nameInput.focus(); }
    const work = rows.filter(r => !isBlank(r));
    const renames = nameTouched ? data.tiers.filter(t => t.label !== name) : [];
    if (!work.length && !renames.length) return say("Enter a Robux amount and a price in at least one row.", true);
    const ready = [];
    for (const r of rows) {
      r.error = "";
      if (isBlank(r)) continue;
      const v = tierBody({ ...r, label: name });
      if (v.body) ready.push([r, v.body]); else r.error = v.error;
    }
    busy = true; gridCard.open = true; draw();
    let added = 0, renamed = 0, renameError = "";
    for (const [r, body] of ready) {
      say(`Saving ${added + 1} of ${ready.length}…`);
      try { await request(`${base}/tiers`, { method: "POST", body }); added++; Object.assign(r, { robux: "", price: "", stock: "" }); }
      catch (e) { r.error = e.message; }
    }
    for (const t of renames) {
      say(`Renaming ${renamed + 1} of ${renames.length}…`);
      try { await request(`${base}/tiers/${t.id}`, { method: "PATCH", body: { label: name, note: "" } }); renamed++; }
      catch (e) { renameError = e.message; break; }
    }
    busy = false;
    await refresh();
    const failed = rows.filter(r => r.error).length;
    const done = [added && `${added} amount${added === 1 ? "" : "s"} added`, renamed && `${renamed} renamed`].filter(Boolean).join(", ");
    if (done) toast(done + ".");
    say([done ? done + "." : "Nothing was saved.",
      failed && `${failed} row${failed === 1 ? " needs" : "s need"} fixing. Your entries were kept.`,
      renameError && `Renaming stopped: ${renameError} Press Save Changes to try again.`].filter(Boolean).join(" "), !!(failed || renameError));
  }

  async function refresh() {
    try { data = await request(base); } catch (e) { toast(e.message, true); }
    initialName = commonName();
    if (data.tiers.every(t => t.label === clean(nameInput.value))) nameTouched = false;
    if (!nameTouched) nameInput.value = initialName;
    fitRows(); drawList(); draw();
  }

  fitRows(); drawOff(); drawList(); draw();
  return h("div", { class: "rvp" }, offNotice, nameCard, stockCard, gridCard,
    h("div", { class: "rvp-actions" }, resetBtn, saveBtn), msg, listCard, settingsCard);
}

/* ===================================================================== In-Game Gifting ===================================================================== */
// Six collapsible cards (Main Settings, Pricing Method, Pricing Configuration, Gamepass Listings, Supported Games, Pricing Tips) and one action bar.
// Everything the owner types lives in `draft`, not in the DOM, so collapsing a card, switching the pricing method, filtering, sorting or paging never loses it.
// Save Changes sends it with the existing PUT .../services/in-game-gifting (plus pricingMethod and customGamepassPrices, see gifting-owner-settings.ts).

const minorToPeso = n => (n % 100 === 0 ? String(n / 100) : (n / 100).toFixed(2));
const pesos = n => "₱" + Number(n).toLocaleString("en-PH");
const PAGE_SIZES = [5, 10, 25];
const RATE_PAGE_SIZE = 10;

/** A dark-navy accordion card: icon, title, subtitle and a right-aligned chevron. Open or closed never touches the content inside. */
function gcard({ icon, title, sub, open = true }, ...body) {
  const chev = h("span", { class: "gft-chev", "aria-hidden": "true" }, open ? "▴" : "▾");
  const d = h("details", { class: "gft-card", open },
    h("summary", {}, h("span", { class: "gft-icon", "aria-hidden": "true" }, icon), h("span", { class: "gft-title" }, h("h2", {}, title), sub && h("span", { class: "gft-sub" }, sub)), chev),
    h("div", { class: "gft-body" }, body));
  d.addEventListener("toggle", () => { chev.textContent = d.open ? "▴" : "▾"; });
  return d;
}

export async function giftingPage(shop) {
  const gBase = `/api/shops/${shop.id}/services/in-game-gifting`, eBase = `/api/shops/${shop.id}/experiences`, writable = shop.status === "active";
  let [gift, exps] = await Promise.all([request(gBase), request(eBase)]);
  const gamesBox = h("div", { class: "stack" }), itemsBox = h("div", { class: "stack" });
  const openGames = new Set();
  let manual = null;   // { input } while Roblox could not be reached and the owner is asked to type the title by hand

  const run = async (fn, ok, after) => { try { await fn(); if (ok) toast(ok); await (after || reloadAll)(); } catch (e) { toast(e.message, true); } };
  const reloadAll = async () => { [gift, exps] = await Promise.all([request(gBase), request(eBase)]); drawGames(); drawItems(); };
  const reloadItems = async () => { gift = await request(gBase); drawItems(); drawRows(); };

  /* ---- what is saved, and what the owner is typing right now ---- */
  const savedPrices = () => gift.pricing?.prices ?? {};
  const fromSaved = () => ({
    enabled: !!gift.settings.enabled, method: gift.pricing?.method === "custom" ? "custom" : "rate", rate: storedToPerRobux(gift.settings.rateMinorPer1000Robux),
    mode: gift.settings.pricingMode, disclaimer: !!gift.settings.showRegionalPricingDisclaimer, note: gift.settings.note ?? "",
    prices: {}   // gamepass ID -> text typed in the price box; only boxes the owner touched
  });
  let draft = fromSaved();
  const rateStored = () => { const raw = String(draft.rate ?? "").trim(), n = raw === "" ? null : perRobuxToStored(raw); return n !== null && n >= MIN_RATE_STORED ? n : null; };
  /** Rate-based price of one gamepass: the same whole-peso rounding the Worker uses (nearest peso, never below ₱1). */
  const ratePeso = robux => { const st = rateStored(); return st === null ? null : Math.max(1, Math.round((robux * st) / 1000 / 100)); };
  const customText = id => draft.prices[id] ?? (savedPrices()[id] != null ? minorToPeso(savedPrices()[id]) : "");
  const msg = h("p", { class: "form-msg", role: "status", "aria-live": "polite" });
  const say = (text, bad) => { msg.className = "form-msg" + (bad ? " err" : text ? " good" : ""); msg.textContent = text; };

  /* ---- 1. Main Settings ---- */
  const enabledBox = h("input", { type: "checkbox", checked: draft.enabled, disabled: !writable, onchange: e => { draft.enabled = e.target.checked; } });
  const modeSel = h("select", { disabled: !writable, onchange: e => { draft.mode = e.target.value; } },
    [["staff_confirmed", "Staff confirm the final price after the order is placed"], ["estimated", "The estimate is the final price"]].map(([v, l]) => h("option", { value: v, selected: v === draft.mode }, l)));
  const discBox = h("input", { type: "checkbox", checked: draft.disclaimer, disabled: !writable, onchange: e => { draft.disclaimer = e.target.checked; } });
  const noteInput = h("input", { type: "text", maxlength: "600", value: draft.note, disabled: !writable, oninput: e => { draft.note = e.target.value; } });
  const mainCard = gcard({ icon: "⚙️", title: "Main Settings", sub: "Configure how your In-Game Gifting service works." },
    h("label", { class: "check" }, enabledBox, "Show In-Game Gifting on my shop page"),
    h("label", { class: "field" }, "How the final price is set", modeSel),
    h("label", { class: "check" }, discBox, "Show a note that prices can differ by region"),
    h("label", { class: "field" }, "Note for customers (optional)", noteInput));

  /* ---- 2. Pricing Method ---- */
  const methodDefs = [
    { id: "custom", icon: "🏷️", title: "Custom Item Pricing", text: "Set individual prices for each gamepass." },
    { id: "rate", icon: "📈", title: "Rate-Based Pricing", text: "Automatically calculate prices using your configured rate per Robux." }
  ];
  const methodBtns = methodDefs.map(m => {
    const tag = h("span", { class: "gft-tag" });
    const b = h("button", { type: "button", class: "gft-method", role: "radio", disabled: !writable, onclick: () => setMethod(m.id) },
      h("span", { class: "gft-radio", "aria-hidden": "true" }), h("span", { class: "gft-micon", "aria-hidden": "true" }, m.icon),
      h("span", { class: "gft-mtext" }, h("b", {}, m.title), h("span", { class: "gft-sub" }, m.text)), tag);
    return { m, b, tag };
  });
  const methodCard = gcard({ icon: "💱", title: "Pricing Method", sub: "Choose how you want to handle pricing for your gamepasses." },
    h("div", { class: "gft-methods", role: "radiogroup", "aria-label": "Pricing method" }, methodBtns.map(x => x.b)));

  /* ---- 3. Pricing Configuration (Rate-Based Pricing only) ---- */
  const rateInput = h("input", { type: "text", inputmode: "decimal", autocomplete: "off", placeholder: "0.45", "aria-label": "Price per 1 Robux in pesos", value: draft.rate, disabled: !writable,
    oninput: e => { draft.rate = e.target.value; drawPreview(); drawRows(); } });
  const rateHint = h("small", { class: "muted" });
  const prevMain = h("b", { class: "gft-prev-main" }), prevEx = h("span", { class: "muted" });
  const rateCard = gcard({ icon: "🧮", title: "Pricing Configuration", sub: "Set your price per Robux to determine the estimated price for gifts." },
    h("div", { class: "gft-config" },
      h("div", { class: "field" }, h("label", {}, "Price per 1 Robux", h("span", { class: "gft-money" }, h("span", { "aria-hidden": "true" }, "₱"), rateInput)), rateHint),
      h("div", { class: "gft-preview", role: "status", "aria-live": "polite" }, h("span", { class: "gft-prev-label" }, "Estimated price"), prevMain, prevEx)));
  function drawPreview() {
    const raw = String(draft.rate ?? "").trim(), st = raw === "" ? 0 : perRobuxToStored(raw);
    rateHint.textContent = st === null ? "Enter your rate in pesos per Robux, for example 0.45."
      : st === 0 ? "Enter your rate to see example prices."
      : st < MIN_RATE_STORED ? "The lowest rate is ₱0.01 per Robux."
      : "Two decimals are recommended, for example 0.45 means ₱0.45 for every Robux.";
    const ok = rateStored();
    prevMain.textContent = ok === null ? "≈ ₱— per Robux" : `≈ ₱${storedToPerRobux(ok)} per Robux`;
    prevEx.textContent = ok === null ? "Example: 100 Robux ≈ ₱—" : `Example: 100 Robux ≈ ₱${Math.round(100 * (ok / RATE_SCALE))}`;
  }

  /* ---- 4. Gamepass Listings ---- */
  const L = { expId: null, filter: "all", sort: "default", search: "", page: 0, pageSize: 10, loading: false, error: "" };
  const passCache = new Map();   // game id -> { items, truncated }
  const toolbar = h("div", { class: "gft-toolbar" }), rowsBox = h("div", { class: "gft-rows" }), pager = h("div", { class: "gft-pager" });
  const listSub = h("span", { class: "gft-sub" });
  const listCard = gcard({ icon: "🎟️", title: "Gamepass Listings", sub: "" }, toolbar, rowsBox, pager);
  listCard.querySelector("summary .gft-title").append(listSub);
  const liveGames = () => exps.experiences.filter(e => e.status === "live");

  function refreshGameSelect() {
    const live = liveGames();
    if (!live.some(e => e.id === L.expId)) { L.expId = live[0]?.id ?? null; L.page = 0; }
    drawToolbar();
    if (L.expId) loadPasses(L.expId); else drawRows();
  }
  async function loadPasses(expId, fresh = false) {
    if (!fresh && passCache.has(expId)) { drawRows(); return; }
    L.loading = true; L.error = ""; drawRows();
    try {
      if (fresh) await request(`${eBase}/${expId}/gamepasses`, { method: "POST" });
      passCache.set(expId, await request(`${eBase}/${expId}/gamepasses`));
    } catch (e) { L.error = e.message; }
    L.loading = false;
    if (L.expId === expId) drawRows();
  }

  const option = (v, l, cur) => h("option", { value: v, selected: String(v) === String(cur) }, l);
  function filterOptions() {
    const base = [["all", "All gamepasses"], ["lt100", "Under R$100"], ["100-499", "R$100 – R$499"], ["500+", "R$500 and up"]];
    return draft.method === "custom" ? [base[0], ["priced", "Price set"], ["unpriced", "No price yet"], ...base.slice(1)] : base;
  }
  const SORTS = [["default", "Roblox order"], ["robux-asc", "Robux: low to high"], ["robux-desc", "Robux: high to low"], ["name-asc", "Name: A to Z"]];
  function drawToolbar() {
    const custom = draft.method === "custom", live = liveGames();
    if (!filterOptions().some(([v]) => v === L.filter)) L.filter = "all";
    const sel = (label, opts, cur, on) => h("label", { class: "gft-ctl" }, h("span", {}, label), h("select", { onchange: e => on(e.target.value) }, opts.map(([v, l]) => option(v, l, cur))));
    fill(toolbar,
      live.length > 1 && sel("Game", live.map(e => [e.id, e.title]), L.expId, v => { L.expId = v; L.page = 0; loadPasses(v); }),
      custom && h("label", { class: "gft-ctl gft-search" }, h("span", {}, "Search"), h("input", { type: "search", placeholder: "Search gamepass...", "aria-label": "Search gamepass", value: L.search, autocomplete: "off",
        oninput: e => { L.search = e.target.value; L.page = 0; drawRows(); } })),
      sel("Filter", filterOptions(), L.filter, v => { L.filter = v; L.page = 0; drawRows(); }),
      sel("Sort", SORTS, L.sort, v => { L.sort = v; L.page = 0; drawRows(); }),
      custom && sel("Show", PAGE_SIZES.map(n => [n, String(n)]), L.pageSize, v => { L.pageSize = Number(v); L.page = 0; drawRows(); }),
      h("button", { type: "button", class: "button sm ghost", disabled: !writable || !L.expId || L.loading, onclick: () => loadPasses(L.expId, true) }, "↻ Refresh from Roblox"));
  }

  function visiblePasses() {
    let list = (passCache.get(L.expId)?.items ?? []).slice();
    const q = L.search.trim().toLowerCase(), custom = draft.method === "custom";
    if (custom && q) list = list.filter(p => p.name.toLowerCase().includes(q));
    list = list.filter(p => {
      if (L.filter === "lt100") return p.robuxPrice < 100;
      if (L.filter === "100-499") return p.robuxPrice >= 100 && p.robuxPrice < 500;
      if (L.filter === "500+") return p.robuxPrice >= 500;
      if (L.filter === "priced") return String(customText(p.passId)).trim() !== "";
      if (L.filter === "unpriced") return String(customText(p.passId)).trim() === "";
      return true;
    });
    if (L.sort === "robux-asc") list.sort((a, b) => a.robuxPrice - b.robuxPrice);
    else if (L.sort === "robux-desc") list.sort((a, b) => b.robuxPrice - a.robuxPrice);
    else if (L.sort === "name-asc") list.sort((a, b) => a.name.localeCompare(b.name));
    return list;
  }

  function passRow(p, custom) {
    const icon = p.iconUrl ? h("img", { class: "svc-icon", src: p.iconUrl, alt: "", loading: "lazy" }) : h("span", { class: "svc-icon svc-icon-ph", "aria-hidden": "true" }, "🎟️");
    const price = custom
      ? h("label", { class: "gft-money" }, h("span", { "aria-hidden": "true" }, "₱"), h("input", { type: "text", inputmode: "decimal", autocomplete: "off", placeholder: "Price (PHP)", "aria-label": `Price in PHP for ${p.name}`, value: customText(p.passId), disabled: !writable,
        oninput: e => { draft.prices[p.passId] = e.target.value; } }))
      : h("span", { class: "gft-calc" }, ratePeso(p.robuxPrice) === null ? "Set your rate" : `≈ ${pesos(ratePeso(p.robuxPrice))}`);
    return h("li", { class: "gft-row" }, icon, h("span", { class: "gft-name" }, p.name), h("span", { class: "gft-robux" }, `R$ ${rbx(p.robuxPrice)}`), price);
  }

  function drawRows() {
    const custom = draft.method === "custom";
    const head = h("div", { class: "gft-row gft-head", "aria-hidden": "true" }, h("span", {}), h("span", {}, "Gamepass"), h("span", {}, "Robux"), h("span", {}, custom ? "Price (PHP)" : "Estimated price"));
    if (!liveGames().length) { fill(rowsBox, empty("Add a game and turn it on in Supported Games to see its gamepasses.")); fill(pager); return; }
    if (L.loading) { fill(rowsBox, h("p", { class: "muted small", role: "status" }, "Loading gamepasses…")); fill(pager); return; }
    if (L.error) { fill(rowsBox, h("div", { class: "notice warn", role: "status" }, L.error)); fill(pager); return; }
    const all = visiblePasses(), size = custom ? L.pageSize : RATE_PAGE_SIZE, pages = Math.max(1, Math.ceil(all.length / size));
    L.page = Math.min(L.page, pages - 1);
    const from = L.page * size, slice = all.slice(from, from + size);
    fill(rowsBox, all.length ? [h("div", { class: "gft-grid" }, head, h("ol", {}, slice.map(p => passRow(p, custom))))] : empty(passCache.get(L.expId)?.items.length ? "No gamepasses match." : "No gamepasses are on sale for this game."));
    fill(pager,
      h("span", { class: "muted small", role: "status" }, all.length ? `Showing ${from + 1}–${from + slice.length} of ${all.length} items` : "Showing 0 of 0 items"),
      passCache.get(L.expId)?.truncated && h("span", { class: "muted small" }, "Roblox returned only part of the list."),
      h("span", { class: "row" },
        h("button", { type: "button", class: "button sm ghost", "aria-label": "Previous page", disabled: L.page === 0, onclick: () => { L.page--; drawRows(); } }, "‹ Prev"),
        h("button", { type: "button", class: "button sm ghost", "aria-label": "Next page", disabled: L.page >= pages - 1, onclick: () => { L.page++; drawRows(); } }, "Next ›")));
  }

  /* ---- switching the pricing method: changes what is shown, never what was typed ---- */
  function setMethod(m) {
    draft.method = m;
    methodBtns.forEach(({ m: def, b, tag }) => {
      const on = def.id === m;
      b.setAttribute("aria-checked", on ? "true" : "false"); b.classList.toggle("on", on); b.tabIndex = on ? 0 : -1;
      tag.textContent = on ? "Selected" : def.id === "rate" ? "Recommended" : ""; tag.hidden = !tag.textContent; tag.classList.toggle("on", on);
    });
    rateCard.hidden = m !== "rate";
    listSub.textContent = m === "custom" ? "Set custom prices for each gamepass. Leave empty if you want to set later." : "Your gamepass items. Prices will be calculated using your rate per Robux.";
    L.page = 0; drawToolbar(); drawRows();
  }

  /* ---- 5. Supported Games (the games and manual items below keep working exactly as before) ---- */
  /* ---- 2. supported games ---- */
  const statusBadge = e => e.status === "live" ? badge("Live", "ok") : e.status === "capped" ? badge("Over your limit, not shown", "warn") : badge("Hidden");
  const move = async (i, d) => {
    const order = exps.experiences.map(e => e.id), j = i + d;
    if (j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    await run(() => request(`${eBase}/reorder`, { method: "POST", body: { order } }), null, async () => { exps = await request(eBase); drawGames(); drawItems(); });
  };
  const gameEdit = e => form([
    { name: "title", label: "Game title", required: true, value: e.title, attrs: { maxlength: "80" }, hint: "Editing the title or icon marks it as not verified by Roblox." },
    { name: "icon", label: "Icon link (optional, https)", type: "url", value: e.iconUrl ?? "", attrs: { maxlength: "500", placeholder: "https://…" } }
  ], "Save game", async d => {
    guard(shop);
    const title = clean(d.title), icon = clean(d.icon);
    if (title.length < 1 || title.length > 80) throw new Error("The title must be 1–80 characters.");
    await request(`${eBase}/${e.id}`, { method: "PATCH", body: { title, iconUrl: icon || null } });
    toast("Saved."); await reloadAll();
  }, { class: "stack" });

  function addGameForm() {
    const fields = [{ name: "input", label: "Roblox Place ID or game link", required: true, value: manual?.input ?? "", hint: "Paste the number from the game’s URL, or the full roblox.com/games link.", attrs: { autocomplete: "off", autocapitalize: "none", spellcheck: "false", maxlength: "300" } }];
    if (manual) fields.push({ name: "title", label: "Game title", required: true, attrs: { maxlength: "80" } }, { name: "icon", label: "Icon link (optional, https)", type: "url", attrs: { maxlength: "500", placeholder: "https://…" } });
    return form(fields, manual ? "Add with this title" : "Add game", async d => {
      guard(shop);
      const body = { input: clean(d.input) };
      if (manual) { body.title = clean(d.title); if (clean(d.icon)) body.iconUrl = clean(d.icon); }
      try {
        const r = await request(eBase, { method: "POST", body });
        manual = null; toast(r.usedManualFallback ? "Game added (not verified by Roblox)." : "Game added."); await reloadAll();
      } catch (e) {
        if (e.status === 422 && e.data?.code === "manual_required") { manual = { input: body.input }; drawGames(); toast(e.message, true); return; }
        throw e;
      }
    }, { class: "stack" });
  }

  function drawGames() {
    refreshGameSelect();
    const atLimit = exps.savedCount >= exps.limit;
    const list = exps.experiences.map((e, i) => h("div", { class: "item" },
      h("div", { class: "svc-owner-game" },
        e.iconUrl ? h("img", { class: "svc-icon", src: e.iconUrl, alt: "", loading: "lazy" }) : h("span", { class: "svc-icon svc-icon-ph", "aria-hidden": "true" }, "🎮"),
        h("div", { class: "svc-owner-title" }, h("b", {}, e.title), h("div", { class: "row" }, statusBadge(e), e.verified ? badge("Verified by Roblox", "ok") : badge("Not verified"), h("a", { class: "small", href: e.gameUrl, target: "_blank", rel: "noopener noreferrer" }, "Place " + e.placeId)))),
      h("div", { class: "row" },
        h("button", { class: "button sm ghost", type: "button", "aria-label": `Move ${e.title} up`, disabled: !writable || i === 0, onclick: () => move(i, -1) }, "↑ Up"),
        h("button", { class: "button sm ghost", type: "button", disabled: !writable, onclick: async () => { try { const r = await request(`${eBase}/${e.id}/gamepasses`, { method: "POST" }); toast(`${r.count} on-sale gamepasses found.`); } catch (x) { toast(x.message, true); } } }, "Refresh gamepasses"),
        h("button", { class: "button sm ghost", type: "button", "aria-label": `Move ${e.title} down`, disabled: !writable || i === exps.experiences.length - 1, onclick: () => move(i, 1) }, "↓ Down"),
        h("button", { class: "button sm ghost", type: "button", disabled: !writable, onclick: () => run(() => request(`${eBase}/${e.id}`, { method: "PATCH", body: { active: !e.active } }), e.active ? "Game hidden." : "Game shown.") }, e.active ? "Hide" : "Show"),
        h("button", { class: "button sm danger", type: "button", disabled: !writable, onclick: () => { if (!confirm(`Delete “${e.title}” and every gifting item under it? Past orders keep their own details.`)) return; run(() => request(`${eBase}/${e.id}`, { method: "DELETE" }), "Game deleted."); } }, "Delete")),
      h("details", {}, h("summary", {}, "Edit title or icon"), gameEdit(e))));
    fill(gamesBox,
      h("div", { class: "row between" }, h("span", { class: "muted small" }, `${exps.savedCount} of ${exps.limit} saved · ${exps.liveCount} shown to customers`), exps.premium ? badge("Premium", "premium") : badge("Free plan")),
      exps.cappedCount > 0 && h("div", { class: "notice warn", role: "status" }, `${exps.cappedCount} saved game${exps.cappedCount === 1 ? " is" : "s are"} over your plan’s limit of ${exps.limit} and not shown to customers. Nothing was deleted. Move games up, or hide others, to choose which ones stay live.`),
      atLimit ? h("div", { class: "notice", role: "status" }, `You have saved the maximum of ${exps.limit} games for your plan. `, !exps.premium && h("a", { href: `/dashboard/${shop.id}/upgrade` }, "Upgrade to Premium"), !exps.premium && " for more.")
        : h("details", { open: !exps.experiences.length || !!manual }, h("summary", {}, "＋ Add a game"), manual && h("div", { class: "notice warn", role: "status" }, "Roblox could not be reached right now. Type the game’s title to add it by hand."), addGameForm()),
      exps.experiences.length ? list : empty("No games yet. Add the games you gift items in."));
  }

  /* ---- 3. gifting items, grouped by game ---- */
  const itemFields = (it = {}) => [
    { name: "kind", label: "Type", type: "select", value: it.kind ?? "gamepass", options: [["gamepass", "Gamepass"], ["item", "In-game item"]] },
    { name: "name", label: "Name", required: true, value: it.name, attrs: { maxlength: "80" } },
    { name: "robux", label: "Robux price", type: "number", required: true, value: it.robuxPrice ?? "", attrs: { min: "1", step: "1", inputmode: "numeric" } },
    { name: "description", label: "Description (optional)", value: it.description ?? "", attrs: { maxlength: "300" } },
    { name: "active", label: "Visible in shop", type: "checkbox", value: it.active ?? true }
  ];
  const itemBody = d => {
    const name = clean(d.name), description = clean(d.description), robuxPrice = wholeNumber(d.robux, 1, MAX_GIFT_ROBUX_PRICE);
    if (name.length < 1 || name.length > 80) throw new Error("The name must be 1–80 characters.");
    if (robuxPrice === null) throw new Error("The Robux price must be a whole number from 1 to 10,000,000.");
    if (description.length > 300) throw new Error("The description can be up to 300 characters.");
    return { kind: d.kind, name, robuxPrice, description, active: !!d.active };
  };

  function gameItems(e) {
    const mine = gift.items.filter(i => i.experienceId === e.id);
    const itemRow = it => h("div", { class: "item" },
      h("div", { class: "row between" }, h("div", {}, h("b", {}, it.name), " ", badge(it.kind === "gamepass" ? "Gamepass" : "Item"),
        it.description && h("div", { class: "muted small clamp" }, it.description)),
        h("div", { class: "svc-owner-price" }, h("b", {}, `R$ ${rbx(it.robuxPrice)}`), h("div", { class: "muted small" }, it.estimatedPriceMinor === null ? "Set your rate to see a price" : "≈ " + money(it.estimatedPriceMinor)))),
      h("div", { class: "row" }, it.active ? badge("Visible", "ok") : badge("Hidden"), !it.availableToCustomers && it.active && badge("Not shown: its game is hidden or over your limit", "warn")),
      h("div", { class: "row" },
        h("button", { class: "button sm ghost", type: "button", disabled: !writable, onclick: () => run(() => request(`${gBase}/items/${it.id}`, { method: "PATCH", body: { active: !it.active } }), it.active ? "Item hidden." : "Item shown.", reloadItems) }, it.active ? "Hide" : "Show"),
        h("button", { class: "button sm danger", type: "button", disabled: !writable, onclick: () => { if (!confirm(`Delete “${it.name}”?`)) return; run(() => request(`${gBase}/items/${it.id}`, { method: "DELETE" }), "Item deleted.", reloadItems); } }, "Delete")),
      h("details", {}, h("summary", {}, "Edit"), form(itemFields(it), "Save item", async d => {
        guard(shop);
        await request(`${gBase}/items/${it.id}`, { method: "PATCH", body: itemBody(d) });
        toast("Saved."); await reloadItems();
      }, { class: "stack" })));
    return [
      mine.length ? mine.map(itemRow) : empty("No items for this game yet."),
      h("details", { open: !mine.length }, h("summary", {}, "＋ Add item or gamepass"), form(itemFields(), "Add", async d => {
        guard(shop);
        await request(`${gBase}/items`, { method: "POST", body: { experienceId: e.id, ...itemBody(d) } });
        toast("Added."); openGames.add(e.id); await reloadItems();
      }, { class: "stack" }))
    ];
  }

  function drawItems() {
    if (!exps.experiences.length) return fill(itemsBox, h("h3", {}, "Items and gamepasses"), empty("Add a game above, then add the items and gamepasses you gift in it."));
    fill(itemsBox, h("h3", {}, "Items and gamepasses"),
      h("p", { class: "muted small" }, "Each item or gamepass is its own listing under its game, and customers order them one by one. Games are shown to customers in the order above."),
      exps.experiences.map(e => {
        const n = gift.items.filter(i => i.experienceId === e.id).length;
        const d = h("details", { open: openGames.has(e.id) }, h("summary", {}, `${e.title} · ${n} item${n === 1 ? "" : "s"}`), h("div", { class: "stack" }, gameItems(e)));
        d.addEventListener("toggle", () => { d.open ? openGames.add(e.id) : openGames.delete(e.id); });
        return d;
      }));
  }

  const supportedCard = gcard({ icon: "🎮", title: "Supported Games", sub: "Manage your game selection and gamepass listings." }, gamesBox, itemsBox);

  /* ---- 6. Pricing Tips ---- */
  const tipsCard = gcard({ icon: "💡", title: "Pricing Tips", sub: "Learn how to set fair prices that match your shop’s value.", open: false },
    h("ul", { class: "gft-tips" },
      h("li", {}, "Rate-Based Pricing is the quickest way to stay consistent: one rate prices every gamepass, rounded to the nearest peso (never below ₱1)."),
      h("li", {}, "Compare your rate with the Robux prices other shops charge, and remember to cover Roblox’s cut when a gamepass is bought for a customer."),
      h("li", {}, "Use Custom Item Pricing when a few gamepasses need their own price. A gamepass with no custom price yet cannot be ordered until you set one."),
      h("li", {}, "Prices can differ by region, so keep the regional note on in Main Settings and let staff confirm the final price when you are unsure.")));

  /* ---- bottom action bar ---- */
  function syncInputs() {
    enabledBox.checked = draft.enabled; modeSel.value = draft.mode; discBox.checked = draft.disclaimer; noteInput.value = draft.note; rateInput.value = draft.rate;
  }
  function reset() {
    if (!confirm("Reset to your last saved settings? Anything you changed and have not saved will be lost.")) return;
    draft = fromSaved(); L.filter = "all"; L.sort = "default"; L.search = ""; L.page = 0;
    syncInputs(); drawPreview(); setMethod(draft.method); say("");
  }
  async function save() {
    try {
      guard(shop);
      const raw = String(draft.rate ?? "").trim(), rate = raw === "" ? 0 : perRobuxToStored(raw), rated = draft.method === "rate";
      if (rated && rate === null) throw new Error("Enter your rate in pesos per Robux, for example 0.45.");
      if (rated && raw !== "" && rate < MIN_RATE_STORED) throw new Error("The lowest rate is ₱0.01 per Robux.");
      if (draft.enabled && rated && !(rate >= 1)) throw new Error("Set your rate (₱ per Robux) before turning In-Game Gifting on.");
      const note = clean(draft.note);
      if (note.length > 600) throw new Error("The note can be up to 600 characters.");
      const changes = {}, names = new Map();
      for (const c of passCache.values()) for (const p of c.items) names.set(p.passId, p.name);
      for (const [id, text] of Object.entries(draft.prices)) {
        const had = savedPrices()[id] ?? null, t = String(text ?? "").trim();
        if (t === "") { if (had !== null) changes[id] = null; continue; }
        const minor = pesoToMinor(t);
        if (minor === null) throw new Error(`Enter the price of “${names.get(id) ?? "that gamepass"}” in pesos, for example 49.50 (up to ₱1,000,000.00).`);
        if (minor < 1) throw new Error(`The price of “${names.get(id) ?? "that gamepass"}” must be more than ₱0.00.`);
        if (minor !== had) changes[id] = minor;
      }
      const body = { enabled: draft.enabled, pricingMode: draft.mode, showRegionalPricingDisclaimer: draft.disclaimer, note, pricingMethod: draft.method };
      if (rate !== null && (rated || rate >= MIN_RATE_STORED)) body.rateMinorPer1000Robux = rate;
      if (Object.keys(changes).length) body.customGamepassPrices = changes;
      saveBtn.disabled = true; say("Saving…");
      await request(gBase, { method: "PUT", body });
      gift = await request(gBase);
      draft.prices = {}; draft.note = note;
      syncInputs(); drawRows(); drawItems(); say("Changes saved."); toast("Changes saved.");
    } catch (e) { say(e.message, true); toast(e.message, true); }
    finally { saveBtn.disabled = !writable; }
  }
  const resetBtn = h("button", { type: "button", class: "button ghost lg", disabled: !writable, onclick: reset }, "↻ Reset to Default");
  const saveBtn = h("button", { type: "button", class: "button lg", disabled: !writable, onclick: save }, "Save Changes");

  drawGames(); drawItems(); drawPreview(); setMethod(draft.method);
  return h("div", { class: "gft" }, mainCard, methodCard, rateCard, listCard, supportedCard, tipsCard,
    h("div", { class: "gft-actions" }, resetBtn, saveBtn), msg);
}
