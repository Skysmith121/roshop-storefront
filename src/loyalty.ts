import type { Env, AuthUser } from "./types";
import { json, error, id, audit, premiumSql, readJson, cleanText } from "./security";

export const FREE_TIER_LIMIT = 4;
export const ICONS = ["store", "bag", "game", "gift", "food", "tech", "style", "art", "book", "music", "tools", "star"];
export const COLORS = ["#9cc5ff", "#f9a8d4", "#fcd34d", "#86efac", "#fdba74", "#c4b5fd", "#67e8f9", "#fca5a5"];
const TIER_COLOR = /^#[0-9a-fA-F]{6}$/;

export interface Tier { id: string; name: string; threshold_orders: number; threshold_spend_minor: number; color: string; icon: string; benefit_percent: number; position: number; }
export interface LoyaltySettings { enabled: boolean; mode: "orders" | "spending" | "both"; }

export async function getSettings(env: Env, shopId: string): Promise<LoyaltySettings> {
  const r = await env.DB.prepare("SELECT enabled,progression_mode FROM shop_loyalty_settings WHERE shop_id=?").bind(shopId).first<any>();
  return { enabled: !!r?.enabled, mode: r?.progression_mode ?? "orders" };
}
export async function isPremium(env: Env, shopId: string) {
  return !!await env.DB.prepare(`SELECT 1 AS x FROM shops s WHERE s.id=? AND ${premiumSql("s")}`).bind(shopId).first();
}
/** All stored tiers in creation order. */
export async function allTiers(env: Env, shopId: string) {
  return (await env.DB.prepare("SELECT id,name,threshold_orders,threshold_spend_minor,color,icon,benefit_percent,position FROM loyalty_tiers WHERE shop_id=? ORDER BY position,rowid").bind(shopId).all<Tier>()).results;
}
/** Free shops use their first four tiers; any extras stay stored but dormant until Premium returns. */
export async function effectiveTiers(env: Env, shopId: string, premium: boolean) {
  const t = await allTiers(env, shopId);
  return premium ? t : t.slice(0, FREE_TIER_LIMIT);
}
export function qualifies(t: Tier, mode: LoyaltySettings["mode"], orders: number, spend: number) {
  const o = orders >= t.threshold_orders, s = spend >= t.threshold_spend_minor;
  return mode === "orders" ? o : mode === "spending" ? s : o && s;
}
/** Highest qualifying tier (ranked by thresholds). "both" means both thresholds must be met. */
export function tierFor(tiers: Tier[], mode: LoyaltySettings["mode"], orders: number, spend: number): Tier | null {
  const ranked = [...tiers].sort((a, b) => a.threshold_orders - b.threshold_orders || a.threshold_spend_minor - b.threshold_spend_minor);
  let best: Tier | null = null;
  for (const t of ranked) if (qualifies(t, mode, orders, spend)) best = t;
  return best;
}
/** Only COMPLETED orders count. Cancelled, rejected and refunded orders never contribute. */
export async function standing(env: Env, shopId: string, customerId: string) {
  const r = await env.DB.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(total_minor),0) AS s FROM orders WHERE shop_id=? AND customer_account_id=? AND status='completed'").bind(shopId, customerId).first<any>();
  return { orders: r?.n ?? 0, spend: r?.s ?? 0 };
}
export async function recomputeLoyalty(env: Env, shopId: string, customerId: string) {
  const s = await standing(env, shopId, customerId);
  await env.DB.prepare(`INSERT INTO customer_loyalty(shop_id,customer_account_id,completed_orders,cumulative_spend_minor,updated_at) VALUES(?,?,?,?,datetime('now'))
    ON CONFLICT(shop_id,customer_account_id) DO UPDATE SET completed_orders=excluded.completed_orders,cumulative_spend_minor=excluded.cumulative_spend_minor,updated_at=datetime('now')`)
    .bind(shopId, customerId, s.orders, s.spend).run();
}
export async function currentTier(env: Env, shopId: string, customerId: string, premium?: boolean) {
  const settings = await getSettings(env, shopId);
  if (!settings.enabled) return { tier: null as Tier | null, next: null as Tier | null, settings, ...await standing(env, shopId, customerId) };
  const tiers = await effectiveTiers(env, shopId, premium ?? await isPremium(env, shopId));
  const st = await standing(env, shopId, customerId);
  const tier = tierFor(tiers, settings.mode, st.orders, st.spend);
  const ranked = [...tiers].sort((a, b) => a.threshold_orders - b.threshold_orders || a.threshold_spend_minor - b.threshold_spend_minor);
  const next = ranked.find(t => !qualifies(t, settings.mode, st.orders, st.spend)) ?? null;
  return { tier, next, settings, ...st };
}

/* ---------- server-authoritative pricing ---------- */
export interface QuoteLine { productId: string; name: string; unitPrice: number; quantity: number; lineTotal: number; stock: number | null; }
export async function computeQuote(env: Env, shopId: string, customerId: string, rawItems: any[]) {
  if (!Array.isArray(rawItems) || rawItems.length < 1 || rawItems.length > 50) return { error: "Your cart is empty or invalid." };
  const merged = new Map<string, number>();
  for (const it of rawItems) {
    if (!it || typeof it.productId !== "string" || !Number.isInteger(it.quantity) || it.quantity < 1 || it.quantity > 100) return { error: "Invalid cart item." };
    merged.set(it.productId, (merged.get(it.productId) ?? 0) + it.quantity);
  }
  const lines: QuoteLine[] = [];
  let subtotal = 0;
  for (const [productId, quantity] of merged) {
    if (quantity > 100) return { error: "Maximum quantity per product is 100." };
    const p = await env.DB.prepare("SELECT id,name,price_minor,stock FROM products WHERE id=? AND shop_id=? AND active=1 AND moderated=0").bind(productId, shopId).first<any>();
    if (!p) return { error: "A product in your cart is no longer available." };
    if (p.stock !== null && p.stock < quantity) return { error: `Not enough stock for ${p.name}.` };
    const lineTotal = p.price_minor * quantity;
    if (!Number.isSafeInteger(lineTotal) || !Number.isSafeInteger(subtotal + lineTotal)) return { error: "Cart total is invalid." };
    subtotal += lineTotal;
    lines.push({ productId: p.id, name: p.name, unitPrice: p.price_minor, quantity, lineTotal, stock: p.stock });
  }
  // 1) Best single shop discount (product-specific or shop-wide).
  const ds = (await env.DB.prepare(`SELECT id,product_id,kind,amount,min_purchase_minor,label FROM discounts WHERE shop_id=? AND active=1
    AND (starts_at IS NULL OR starts_at <= datetime('now')) AND (ends_at IS NULL OR ends_at > datetime('now'))`).bind(shopId).all<any>()).results;
  let best = { saving: 0, label: "" };
  for (const d of ds) {
    if (subtotal < d.min_purchase_minor) continue;
    const base = d.product_id ? lines.filter(l => l.productId === d.product_id).reduce((a, l) => a + l.lineTotal, 0) : subtotal;
    if (base <= 0) continue;
    const saving = d.kind === "percent" ? Math.floor(base * d.amount / 100) : Math.min(d.amount, base);
    if (saving > best.saving) best = { saving, label: d.label || (d.kind === "percent" ? `${d.amount}% off` : "Discount") };
  }
  // 2) Loyalty tier benefit, applied to what is left after the shop discount.
  const breakdown: { type: string; label: string; amountMinor: number }[] = [];
  if (best.saving > 0) breakdown.push({ type: "discount", label: best.label, amountMinor: best.saving });
  const ct = await currentTier(env, shopId, customerId);
  let loyaltySaving = 0;
  if (ct.tier && ct.tier.benefit_percent > 0) {
    loyaltySaving = Math.floor((subtotal - best.saving) * ct.tier.benefit_percent / 100);
    if (loyaltySaving > 0) breakdown.push({ type: "loyalty", label: `${ct.tier.name} tier ${ct.tier.benefit_percent}%`, amountMinor: loyaltySaving });
  }
  const discount = Math.min(subtotal, best.saving + loyaltySaving);
  return { lines, subtotal, discount, total: subtotal - discount, breakdown, tierName: ct.tier?.name ?? "" };
}

/* ---------- owner endpoints ---------- */
async function owned(env: Env, user: AuthUser, shopId: string) {
  return env.DB.prepare("SELECT id,status FROM shops WHERE id=? AND owner_account_id=?").bind(shopId, user.id).first<{ id: string; status: string }>();
}
export async function getLoyalty(env: Env, user: AuthUser, shopId: string) {
  if (!await owned(env, user, shopId)) return error("Shop not found.", 404);
  const premium = await isPremium(env, shopId);
  const tiers = await allTiers(env, shopId);
  const settings = await getSettings(env, shopId);
  return json({ settings, premium, limit: premium ? null : FREE_TIER_LIMIT, activeCount: premium ? tiers.length : Math.min(tiers.length, FREE_TIER_LIMIT), tiers });
}
export async function setLoyaltySettings(request: Request, env: Env, user: AuthUser, shopId: string) {
  const s = await owned(env, user, shopId);
  if (!s || s.status !== "active") return error("Shop not found.", 404);
  const b = await readJson(request);
  if (!b || typeof b.enabled !== "boolean" || !["orders", "spending", "both"].includes(b.mode)) return error("Invalid loyalty settings.");
  await env.DB.prepare(`INSERT INTO shop_loyalty_settings(shop_id,enabled,progression_mode) VALUES(?,?,?) ON CONFLICT(shop_id) DO UPDATE SET enabled=excluded.enabled,progression_mode=excluded.progression_mode`)
    .bind(shopId, b.enabled ? 1 : 0, b.mode).run();
  await audit(env, user.id, "loyalty.settings", "shop", shopId, "success", { enabled: b.enabled, mode: b.mode });
  return json({ ok: true });
}
function parseTier(b: any) {
  const name = cleanText(b?.name, 1, 30);
  const orders = Number(b?.thresholdOrders ?? 0), spend = Number(b?.thresholdSpendMinor ?? 0), pct = Number(b?.benefitPercent ?? 0);
  if (!name || !Number.isInteger(orders) || orders < 0 || orders > 100000 || !Number.isSafeInteger(spend) || spend < 0 || !Number.isInteger(pct) || pct < 0 || pct > 50) return null;
  const color = typeof b.color === "string" && TIER_COLOR.test(b.color) ? b.color : "#64748b";
  const icon = ICONS.includes(b.icon) ? b.icon : "star";
  return { name, orders, spend, pct, color, icon };
}
export async function createTier(request: Request, env: Env, user: AuthUser, shopId: string) {
  const s = await owned(env, user, shopId);
  if (!s || s.status !== "active") return error("Shop not found.", 404);
  const t = parseTier(await readJson(request));
  if (!t) return error("Check the tier details. Benefit discount can be 0-50%.");
  const premium = await isPremium(env, shopId);
  const existing = await allTiers(env, shopId);
  if (!premium && existing.length >= FREE_TIER_LIMIT) return error(`Free shops can have up to ${FREE_TIER_LIMIT} loyalty tiers. Upgrade to Premium for unlimited tiers.`, 403);
  const tierId = id("tier_");
  const position = existing.length ? Math.max(...existing.map(x => x.position)) + 1 : 0;
  await env.DB.prepare("INSERT INTO loyalty_tiers(id,shop_id,name,threshold_orders,threshold_spend_minor,color,icon,benefit_percent,position) VALUES(?,?,?,?,?,?,?,?,?)")
    .bind(tierId, shopId, t.name, t.orders, t.spend, t.color, t.icon, t.pct, position).run();
  await audit(env, user.id, "loyalty.tier_create", "shop", shopId, "success", { tierId });
  return json({ ok: true, tierId }, 201);
}
export async function updateTier(request: Request, env: Env, user: AuthUser, shopId: string, tierId: string) {
  const s = await owned(env, user, shopId);
  if (!s || s.status !== "active") return error("Shop not found.", 404);
  const t = parseTier(await readJson(request));
  if (!t) return error("Check the tier details. Benefit discount can be 0-50%.");
  const r = await env.DB.prepare("UPDATE loyalty_tiers SET name=?,threshold_orders=?,threshold_spend_minor=?,color=?,icon=?,benefit_percent=? WHERE id=? AND shop_id=?")
    .bind(t.name, t.orders, t.spend, t.color, t.icon, t.pct, tierId, shopId).run();
  if (!r.meta.changes) return error("Tier not found.", 404);
  await audit(env, user.id, "loyalty.tier_update", "shop", shopId, "success", { tierId });
  return json({ ok: true });
}
export async function deleteTier(env: Env, user: AuthUser, shopId: string, tierId: string) {
  const s = await owned(env, user, shopId);
  if (!s || s.status !== "active") return error("Shop not found.", 404);
  const r = await env.DB.prepare("DELETE FROM loyalty_tiers WHERE id=? AND shop_id=?").bind(tierId, shopId).run();
  if (!r.meta.changes) return error("Tier not found.", 404);
  await audit(env, user.id, "loyalty.tier_delete", "shop", shopId, "success", { tierId });
  return json({ ok: true });
}
