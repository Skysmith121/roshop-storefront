// Shop Owner dashboard: Robux via Plus (batch multi-row input) and In-Game Gifting (supported games + gifting items).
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

/** The same rules as POST/PATCH .../services/robux-plus/tiers: label 1-80, whole Robux amount, price in pesos (above zero), stock empty = unlimited, note up to 300. */
function tierBody(r) {
  const label = clean(r.label);
  if (label.length < 1 || label.length > 80) return { error: "Enter a package label (1–80 characters)." };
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
  const note = clean(r.note);
  if (note.length > 300) return { error: "The note can be up to 300 characters." };
  return { body: { label, robuxAmount, priceMinor, stock, note, active: !!r.active } };
}

export async function robuxPlusPage(shop, dataTable) {
  const base = `/api/shops/${shop.id}/services/robux-plus`, writable = shop.status === "active";
  let data = await request(base);
  const settingsBox = h("div"), listBox = h("div", { class: "stack" });

  const run = async (fn, ok) => { try { await fn(); if (ok) toast(ok); await refresh(); } catch (e) { toast(e.message, true); } };

  /* ---- service switch + note ---- */
  settingsBox.append(h("section", { class: "ws-card stack" }, h("h2", {}, "Service settings"),
    h("p", { class: "muted small" }, "Customers only see Robux via Plus while the service is on and at least one amount is visible."),
    form([
      { name: "enabled", label: "Show Robux via Plus on my shop page", type: "checkbox", value: data.enabled },
      { name: "note", label: "Note for customers (optional)", value: data.note, attrs: { maxlength: "600" }, hint: "Shown above your Robux amounts." }
    ], "Save settings", async d => {
      guard(shop);
      const note = clean(d.note);
      if (note.length > 600) throw new Error("The note can be up to 600 characters.");
      await request(base, { method: "PUT", body: { enabled: !!d.enabled, note } });
      data.enabled = !!d.enabled; data.note = note; toast("Settings saved.");
    }, { class: "stack" })));

  /* ---- existing amounts ---- */
  const editForm = t => form([
    { name: "label", label: "Package label", required: true, value: t.label, attrs: { maxlength: "80" } },
    { name: "robux", label: "Robux amount", type: "number", required: true, value: t.robuxAmount, attrs: { min: "1", step: "1", inputmode: "numeric" } },
    { name: "price", label: "Price (₱)", type: "number", required: true, value: (t.priceMinor / 100).toFixed(2), attrs: { min: "0.01", step: "0.01", inputmode: "decimal" } },
    { name: "stock", label: "Stock", type: "number", value: t.stock ?? "", hint: "Leave empty for unlimited", attrs: { min: "0", step: "1", inputmode: "numeric" } },
    { name: "note", label: "Note (optional)", value: t.note, attrs: { maxlength: "300" } },
    { name: "active", label: "Visible in shop", type: "checkbox", value: t.active }
  ], "Save changes", async d => {
    guard(shop);
    const v = tierBody({ label: d.label, robux: d.robux, price: d.price, stock: d.stock, note: d.note, active: d.active });
    if (v.error) throw new Error(v.error);
    await request(`${base}/tiers/${t.id}`, { method: "PATCH", body: v.body });
    toast("Saved."); await refresh();
  }, { class: "stack" });

  function drawList() {
    const rows = data.tiers.map(t => ({
      cells: [
        h("div", {}, h("b", {}, t.label), t.note && h("div", { class: "muted small clamp" }, t.note)),
        rbx(t.robuxAmount), money(t.priceMinor), t.stock === null ? "Unlimited" : String(t.stock),
        h("span", { class: "row" }, t.active ? badge("Visible", "ok") : badge("Hidden"), t.stock === 0 && badge("Out of stock", "bad"))
      ],
      actions: [
        h("button", { class: "button sm ghost", type: "button", disabled: !writable, onclick: () => run(() => request(`${base}/tiers/${t.id}`, { method: "PATCH", body: { active: !t.active } }), t.active ? "Hidden from your shop." : "Now visible.") }, t.active ? "Hide" : "Show"),
        h("button", { class: "button sm danger", type: "button", disabled: !writable, onclick: () => { if (!confirm(`Delete “${t.label}”?`)) return; run(() => request(`${base}/tiers/${t.id}`, { method: "DELETE" }), "Deleted."); } }, "Delete")
      ],
      detail: () => editForm(t), detailLabel: "Edit"
    }));
    fill(listBox, h("div", { class: "row between" }, h("h2", {}, "Your Robux amounts"), h("span", { class: "muted small" }, `${data.tiers.length} of ${data.maxTiers} used`)),
      dataTable(["Package", "Robux", "Price", "Stock", "Status"], rows, "No Robux amounts yet. Add some above."));
  }

  /* ---- batch editor: a table of rows; every row becomes one ordinary tier through POST .../tiers ---- */
  const rows = []; let nextKey = 1, busy = false;
  const blank = () => ({ key: nextKey++, label: "", robux: "", price: "", stock: "", note: "", active: true, error: "" });
  rows.push(blank());
  const wrap = h("section", { class: "ws-card stack", "aria-labelledby": "batch-h" });
  const msg = h("p", { class: "form-msg", role: "status", "aria-live": "polite" });
  const remaining = () => Math.max(0, data.maxTiers - data.tiers.length);
  const maxRows = () => Math.max(1, remaining());
  const isBlank = r => !clean(r.label) && !String(r.robux).trim() && !String(r.price).trim() && !String(r.stock).trim() && !clean(r.note);
  const say = (text, bad) => { msg.className = "form-msg" + (bad ? " err" : text ? " good" : ""); msg.textContent = text; };

  function rowEl(r, i) {
    const field = (name, text, attrs = {}, type = "text") => {
      const id = `br${r.key}_${name}`;
      return h("label", { class: "field", for: id }, text, h("input", { id, type, value: r[name], ...attrs, oninput: e => { r[name] = e.target.value; } }));
    };
    return h("li", { class: "brow" + (r.error ? " bad" : "") },
      h("div", { class: "row between" }, h("b", {}, `Row ${i + 1}`),
        h("button", { class: "button sm ghost", type: "button", "aria-label": `Remove row ${i + 1}`, disabled: rows.length <= 1 || busy, onclick: () => { rows.splice(i, 1); say(""); draw(); } }, "Remove")),
      h("div", { class: "brow-fields" },
        field("label", "Package label", { maxlength: "80", placeholder: "e.g. 1,000 Robux", autocomplete: "off" }),
        field("robux", "Robux amount", { min: "1", step: "1", inputmode: "numeric", placeholder: "1000" }, "number"),
        field("price", "Price (₱)", { min: "0.01", step: "0.01", inputmode: "decimal", placeholder: "0.00" }, "number"),
        field("stock", "Stock", { min: "0", step: "1", inputmode: "numeric", placeholder: "Unlimited" }, "number"),
        h("div", { class: "brow-wide" }, field("note", "Note (optional)", { maxlength: "300", autocomplete: "off" })),
        h("label", { class: "check" }, h("input", { type: "checkbox", checked: r.active, onchange: e => { r.active = e.target.checked; } }), "Visible")),
      r.error && h("p", { class: "form-msg err", role: "alert" }, r.error));
  }

  function draw() {
    const full = remaining() === 0;
    fill(wrap, 
      h("h2", { id: "batch-h" }, "Add several Robux amounts at once"),
      h("p", { class: "muted small" }, `Fill in one row per amount. Each row becomes its own Robux amount, exactly like adding them one at a time. Leave Stock empty for unlimited. You can add ${remaining()} more (up to ${data.maxTiers}).`),
      full && h("div", { class: "notice warn", role: "status" }, `You have reached the limit of ${data.maxTiers} Robux amounts. Delete one to add another.`),
      h("ol", { class: "brows" }, rows.map(rowEl)),
      h("div", { class: "row" },
        h("button", { class: "button ghost", type: "button", disabled: busy || !writable || rows.length >= maxRows(), onclick: () => { const r = blank(); rows.push(r); say(""); draw(); wrap.querySelector(`#br${r.key}_label`)?.focus(); } }, "+ Add row"),
        h("button", { class: "button", type: "button", disabled: busy || !writable || full, onclick: submit }, busy ? "Adding…" : "Add amounts")),
      msg);
  }

  async function refreshList() { try { data = await request(base); } catch (e) { toast(e.message, true); } drawList(); }

  async function submit() {
    if (busy) return;
    try { guard(shop); } catch (e) { return say(e.message, true); }
    const work = rows.filter(r => !isBlank(r));
    if (!work.length) return say("Fill in at least one row.", true);
    if (work.length > remaining()) return say(`You can add ${remaining()} more Robux amount${remaining() === 1 ? "" : "s"} (limit ${data.maxTiers}). Remove ${work.length - remaining()} row${work.length - remaining() === 1 ? "" : "s"} and try again.`, true);
    const ready = [];
    for (const r of work) { const v = tierBody(r); r.error = v.error || ""; if (v.body) ready.push([r, v.body]); }
    busy = true; draw();
    let added = 0;
    for (const [r, body] of ready) {
      say(`Adding ${added + 1} of ${ready.length}…`);
      try { await request(`${base}/tiers`, { method: "POST", body }); added++; rows.splice(rows.indexOf(r), 1); r.error = ""; }
      catch (e) { r.error = e.message; }
    }
    busy = false;
    const left = rows.filter(r => !isBlank(r) || r.error);
    rows.length = 0; rows.push(...left); if (!rows.length) rows.push(blank());
    await refreshList(); draw();
    const failed = rows.filter(r => r.error).length;
    if (added) toast(`${added} Robux amount${added === 1 ? "" : "s"} added.`);
    say(`${added} added.${failed ? ` ${failed} row${failed === 1 ? "" : "s"} still need${failed === 1 ? "s" : ""} fixing; see the messages below. Your other entries were kept.` : ""}`, failed > 0);
  }

  async function refresh() { data = await request(base); drawList(); draw(); }

  drawList(); draw();
  return h("div", { class: "stack" }, settingsBox, wrap, listBox);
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
