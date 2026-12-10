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

export async function giftingPage(shop) {
  const gBase = `/api/shops/${shop.id}/services/in-game-gifting`, eBase = `/api/shops/${shop.id}/experiences`, writable = shop.status === "active";
  let [gift, exps] = await Promise.all([request(gBase), request(eBase)]);
  const settingsBox = h("div"), gamesBox = h("div", { class: "stack" }), itemsBox = h("div", { class: "stack" });
  const openGames = new Set();
  let manual = null;   // { input } while Roblox could not be reached and the owner is asked to type the title by hand

  const run = async (fn, ok, after) => { try { await fn(); if (ok) toast(ok); await (after || reloadAll)(); } catch (e) { toast(e.message, true); } };
  const reloadAll = async () => { [gift, exps] = await Promise.all([request(gBase), request(eBase)]); drawGames(); drawItems(); };
  const reloadItems = async () => { gift = await request(gBase); drawItems(); };

  /* ---- 1. settings ---- */
  const s = gift.settings;
  const preview = h("p", { class: "muted small", role: "status", "aria-live": "polite" });
  const showPreview = v => {
    const raw = String(v ?? "").trim(), stored = raw === "" ? 0 : perRobuxToStored(raw);
    preview.textContent = stored === null ? "Enter your rate in pesos per Robux, for example 0.45."
      : stored === 0 ? "Enter your rate to see example prices."
      : stored < MIN_RATE_STORED ? "The lowest rate is ₱0.01 per Robux."
      : `For example: a 100 Robux item costs ${money(giftEstimate(100, stored))} and a 1,000 Robux item costs ${money(giftEstimate(1000, stored))}.` + (stored % MIN_RATE_STORED ? " Two decimals are recommended." : "");
  };
  showPreview(storedToPerRobux(s.rateMinorPer1000Robux));
  settingsBox.append(h("section", { class: "ws-card stack" }, h("h2", {}, "Gifting settings"),
    h("p", { class: "muted small" }, "Your price is worked out from one rate: how much you charge for 1 Robux. Each item’s price is its Robux price × that rate (for example 0.45), rounded up to the next centavo."),
    form([
      { name: "enabled", label: "Show In-Game Gifting on my shop page", type: "checkbox", value: s.enabled },
      { name: "rate", label: "Your rate: ₱ per Robux", type: "number", value: storedToPerRobux(s.rateMinorPer1000Robux), hint: "Two decimals are recommended, for example 0.45 means ₱0.45 for every Robux. The lowest rate is 0.01. Set this before turning the service on.", attrs: { min: "0.01", step: "any", inputmode: "decimal", oninput: e => showPreview(e.target.value) } },
      { name: "mode", label: "How the final price is set", type: "select", value: s.pricingMode, options: [["staff_confirmed", "Staff confirm the final price after the order is placed"], ["estimated", "The estimate is the final price"]] },
      { name: "disclaimer", label: "Show a note that prices can differ by region", type: "checkbox", value: s.showRegionalPricingDisclaimer },
      { name: "note", label: "Note for customers (optional)", value: s.note, attrs: { maxlength: "600" } }
    ], "Save settings", async d => {
      guard(shop);
      const raw = String(d.rate ?? "").trim(), rate = raw === "" ? 0 : perRobuxToStored(raw);
      if (rate === null) throw new Error("Enter your rate in pesos per Robux, for example 0.45.");
      if (raw !== "" && rate < MIN_RATE_STORED) throw new Error("The lowest rate is ₱0.01 per Robux.");
      if (d.enabled && rate < 1) throw new Error("Set your rate (₱ per Robux) before turning In-Game Gifting on.");
      const note = clean(d.note);
      if (note.length > 600) throw new Error("The note can be up to 600 characters.");
      await request(gBase, { method: "PUT", body: { enabled: !!d.enabled, rateMinorPer1000Robux: rate, pricingMode: d.mode, showRegionalPricingDisclaimer: !!d.disclaimer, note } });
      toast("Settings saved."); await reloadItems();
    }, { class: "stack" }), preview));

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
      h("div", { class: "row between" }, h("h2", {}, "Supported games"), h("span", { class: "muted small" }, `${exps.savedCount} of ${exps.limit} saved · ${exps.liveCount} shown to customers`), exps.premium ? badge("Premium", "premium") : badge("Free plan")),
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
    if (!exps.experiences.length) return fill(itemsBox, h("h2", {}, "Items and gamepasses"), empty("Add a game above, then add the items and gamepasses you gift in it."));
    fill(itemsBox, h("h2", {}, "Items and gamepasses"),
      h("p", { class: "muted small" }, "Each item or gamepass is its own listing under its game, and customers order them one by one. Games are shown to customers in the order above."),
      exps.experiences.map(e => {
        const n = gift.items.filter(i => i.experienceId === e.id).length;
        const d = h("details", { open: openGames.has(e.id) }, h("summary", {}, `${e.title} · ${n} item${n === 1 ? "" : "s"}`), h("div", { class: "stack" }, gameItems(e)));
        d.addEventListener("toggle", () => { d.open ? openGames.add(e.id) : openGames.delete(e.id); });
        return d;
      }));
  }

  drawGames(); drawItems();
  return h("div", { class: "stack" }, settingsBox, gamesBox, itemsBox);
}
