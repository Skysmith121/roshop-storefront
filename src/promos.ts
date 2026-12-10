import type { Env, AuthUser } from "./types";
import { json, error, id, audit, readJson, cleanText, premiumSql } from "./security";
import { shopAccess, staffMeta } from "./staff";

/**
 * Promo codes.
 *  - scope 'shop': belongs to one shop; managed by that shop's owner, or staff the owner gave `promos_manage`.
 *  - scope 'platform': managed ONLY by the Platform Owner (routes are guarded in index.ts); works in the shops the owner picked.
 * They are separate from the automatic shop discounts and from Loyalty Tiers. The redemption rules below are shared, the authority is not.
 * A code is applied LAST, to what is left after the shop discount and the loyalty benefit, so loyalty maths is never touched.
 */
export const SHOP_PLAN = { standard: { maxActive: 1, maxDays: 7 }, premium: { maxActive: 10, maxDays: 30 } } as const;
const DAY = 86400;
const CODE_RE = /^[A-Z0-9][A-Z0-9_-]{2,23}$/;
export const normalizeCode = (v: unknown) => (typeof v === "string" && CODE_RE.test(v.trim().toUpperCase()) ? v.trim().toUpperCase() : null);

/* ---------- time helpers (all UTC, stored as 'YYYY-MM-DD HH:MM:SS' like the rest of the app) ---------- */
const sqlTime = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");
const parseSql = (s: string) => Date.parse(s.replace(" ", "T") + "Z");
const DT = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?$/;
function parseInstant(v: unknown): number | null {
  if (typeof v !== "string" || !DT.test(v.trim())) return null;
  const t = Date.parse(v.trim().replace(" ", "T") + (v.trim().length === 16 ? ":00Z" : "Z"));
  return Number.isFinite(t) ? t : null;
}
const nowSql = () => sqlTime(Date.now());

/* ---------- shared field parsing ---------- */
interface Fields { label: string; kind: "percent" | "fixed"; amount: number; min: number; maxRedemptions: number | null; perCustomer: number; }
function parseFields(b: any): Fields | null {
  const label = b?.label === undefined || b?.label === "" ? "" : cleanText(b.label, 0, 40);
  const amount = b?.amount, min = b?.minPurchaseMinor ?? 0;
  const maxR = b?.maxRedemptions === undefined || b?.maxRedemptions === null || b?.maxRedemptions === "" ? null : b.maxRedemptions;
  const per = b?.perCustomerLimit ?? 1;
  if (label === null || !["percent", "fixed"].includes(b?.kind) || !Number.isSafeInteger(amount) || amount < 1 || (b.kind === "percent" && amount > 100) || amount > 100_000_000) return null;
  if (!Number.isSafeInteger(min) || min < 0 || min > 100_000_000) return null;
  if (maxR !== null && (!Number.isSafeInteger(maxR) || maxR < 1 || maxR > 10_000_000)) return null;
  if (!Number.isSafeInteger(per) || per < 1 || per > 1000) return null;
  return { label, kind: b.kind, amount, min, maxRedemptions: maxR, perCustomer: per };
}
const codeTaken = (env: Env, code: string, exceptId?: string) =>
  env.DB.prepare("SELECT 1 AS x FROM promo_codes WHERE code=? COLLATE NOCASE AND id<>?").bind(code, exceptId ?? "").first();
const isUniqueViolation = (e: unknown) => e instanceof Error && e.message.includes("UNIQUE constraint failed");

const PUBLIC_COLS = `p.id,p.code,p.scope,p.label,p.kind,p.amount,p.min_purchase_minor,p.starts_at,p.expires_at,p.max_redemptions,p.per_customer_limit,p.all_shops,p.active,p.created_at,
  (SELECT COUNT(*) FROM promo_redemptions r WHERE r.promo_id=p.id AND r.released_at IS NULL) AS redeemed,
  (SELECT COALESCE(SUM(r.amount_minor),0) FROM promo_redemptions r WHERE r.promo_id=p.id AND r.released_at IS NULL) AS discounted_minor`;
const state = (r: any) => { const n = nowSql(); return !r.active ? "disabled" : r.expires_at <= n ? "expired" : r.starts_at > n ? "scheduled" : r.max_redemptions !== null && r.redeemed >= r.max_redemptions ? "exhausted" : "live"; };
const rowOut = (r: any) => ({ id: r.id, code: r.code, label: r.label, kind: r.kind, amount: r.amount, minPurchaseMinor: r.min_purchase_minor, startsAt: r.starts_at, expiresAt: r.expires_at,
  maxRedemptions: r.max_redemptions, perCustomerLimit: r.per_customer_limit, allShops: !!r.all_shops, active: !!r.active, redeemed: r.redeemed, discountedMinor: r.discounted_minor, state: state(r), shopIds: r.shop_ids ?? undefined });

/* ================= Shop promo codes (owner, or staff with promos_manage) ================= */
async function planFor(env: Env, shopId: string) {
  const p = !!await env.DB.prepare(`SELECT 1 AS x FROM shops s WHERE s.id=? AND ${premiumSql("s")}`).bind(shopId).first();
  return { premium: p, ...(p ? SHOP_PLAN.premium : SHOP_PLAN.standard) };
}
const countActive = async (env: Env, shopId: string, exceptId = "") =>
  (await env.DB.prepare("SELECT COUNT(*) AS n FROM promo_codes WHERE shop_id=? AND scope='shop' AND active=1 AND expires_at>datetime('now') AND id<>?").bind(shopId, exceptId).first<{ n: number }>())?.n ?? 0;

export async function listShopPromos(env: Env, user: AuthUser, shopId: string) {
  const acc = await shopAccess(env, user, shopId, "promos_manage"); if (!acc) return error("Shop not found.", 404);
  const rows = (await env.DB.prepare(`SELECT ${PUBLIC_COLS} FROM promo_codes p WHERE p.shop_id=? AND p.scope='shop' ORDER BY p.created_at DESC LIMIT 200`).bind(shopId).all<any>()).results;
  const plan = await planFor(env, shopId);
  return json({ codes: rows.map(rowOut), plan: { premium: plan.premium, maxActive: plan.maxActive, maxDays: plan.maxDays, activeNow: await countActive(env, shopId) } });
}

type Timing = { err: string } | { startsAt: string; expiresAt: string };
function shopTiming(b: any, plan: { maxDays: number; premium: boolean }, existingStart?: string): Timing {
  const days = b?.validityDays;
  if (!Number.isSafeInteger(days) || days < 1) return { err: "Choose how many days the code stays valid." };
  if (days > plan.maxDays) return { err: `${plan.premium ? "Premium" : "Standard"} shops can set a code valid for up to ${plan.maxDays} days.${plan.premium ? "" : " Premium shops can go up to 30 days."}` };
  let start = existingStart ? parseSql(existingStart) : Date.now();
  if (!existingStart && b.startsAt) { const s = parseInstant(b.startsAt); if (s === null) return { err: "Check the start time." }; start = s; }
  if (!existingStart && start < Date.now() - 60_000) return { err: "The start time cannot be in the past." };
  return { startsAt: sqlTime(start), expiresAt: sqlTime(start + days * DAY * 1000) };
}

export async function createShopPromo(request: Request, env: Env, user: AuthUser, shopId: string) {
  const acc = await shopAccess(env, user, shopId, "promos_manage");
  if (!acc || acc.status !== "active") return error("Shop not found.", 404);
  const b = await readJson(request);
  const code = normalizeCode(b?.code), f = parseFields(b);
  if (!code) return error("Codes are 3-24 characters: letters, numbers, hyphens or underscores.");
  if (!f) return error("Check the discount details.");
  const plan = await planFor(env, shopId);
  const t = shopTiming(b, plan); if ("err" in t) return error(t.err);
  if (await codeTaken(env, code)) return error("That code is not available. Choose another.", 409);
  const promoId = id("prm_");
  // The active-code limit is checked inside the INSERT so two simultaneous requests cannot both slip under it.
  let r;
  try {
    r = await env.DB.prepare(`INSERT INTO promo_codes(id,scope,shop_id,code,label,kind,amount,min_purchase_minor,starts_at,expires_at,max_redemptions,per_customer_limit,all_shops,active,created_by)
      SELECT ?,'shop',?,?,?,?,?,?,?,?,?,?,0,1,? WHERE (SELECT COUNT(*) FROM promo_codes WHERE shop_id=? AND scope='shop' AND active=1 AND expires_at>datetime('now')) < ?`)
      .bind(promoId, shopId, code, f.label, f.kind, f.amount, f.min, t.startsAt, t.expiresAt, f.maxRedemptions, f.perCustomer, user.id, shopId, plan.maxActive).run();
  } catch (e) {
    if (isUniqueViolation(e)) return error("That code is not available. Choose another.", 409);
    throw e;
  }
  if (!r.meta.changes) return error(`${plan.premium ? "Premium" : "Standard"} shops can have ${plan.maxActive} active promo code${plan.maxActive === 1 ? "" : "s"} at a time. Disable or wait for one to expire first.${plan.premium ? "" : " Premium shops can have up to 10."}`, 409);
  await audit(env, user.id, "promo.shop_create", "promo", promoId, "success", staffMeta(acc, { shopId, code }));
  return json({ ok: true, promoId }, 201);
}

export async function updateShopPromo(request: Request, env: Env, user: AuthUser, shopId: string, promoId: string) {
  const acc = await shopAccess(env, user, shopId, "promos_manage");
  if (!acc || acc.status !== "active") return error("Shop not found.", 404);
  const cur = await env.DB.prepare("SELECT * FROM promo_codes WHERE id=? AND shop_id=? AND scope='shop'").bind(promoId, shopId).first<any>();
  if (!cur) return error("Promo code not found.", 404);
  const b = await readJson(request);
  if (!b) return error("Invalid request.");
  const plan = await planFor(env, shopId);
  let f: Fields | null = { label: cur.label, kind: cur.kind, amount: cur.amount, min: cur.min_purchase_minor, maxRedemptions: cur.max_redemptions, perCustomer: cur.per_customer_limit };
  if (b.kind !== undefined || b.amount !== undefined || b.label !== undefined || b.minPurchaseMinor !== undefined || b.maxRedemptions !== undefined || b.perCustomerLimit !== undefined) {
    f = parseFields({ label: cur.label, kind: cur.kind, amount: cur.amount, minPurchaseMinor: cur.min_purchase_minor, maxRedemptions: cur.max_redemptions, perCustomerLimit: cur.per_customer_limit, ...b });
    if (!f) return error("Check the discount details.");
  }
  let expiresAt = cur.expires_at as string;
  if (b.validityDays !== undefined) { const t = shopTiming({ validityDays: b.validityDays }, plan, cur.starts_at); if ("err" in t) return error(t.err); expiresAt = t.expiresAt; }
  const active = b.active === undefined ? !!cur.active : b.active === true;
  if (b.active !== undefined && typeof b.active !== "boolean") return error("Invalid request.");
  // A code that is (or becomes) active must fit the plan: validity length, and the limit on active codes (checked inside the UPDATE).
  const lengthDays = (parseSql(expiresAt) - parseSql(cur.starts_at)) / (DAY * 1000);
  if (active && lengthDays > plan.maxDays) return error(`This code is valid for more than ${plan.maxDays} days, which your plan does not allow. Shorten it first.`, 409);
  if (active && expiresAt <= nowSql() && b.active === true) return error("This code has expired. Create a new one or give it a later end date.", 409);
  const r = await env.DB.prepare(`UPDATE promo_codes SET label=?,kind=?,amount=?,min_purchase_minor=?,max_redemptions=?,per_customer_limit=?,expires_at=?,active=?,updated_at=datetime('now')
    WHERE id=? AND shop_id=? AND (?=0 OR ?<=datetime('now') OR (SELECT COUNT(*) FROM promo_codes WHERE shop_id=? AND scope='shop' AND active=1 AND expires_at>datetime('now') AND id<>?) < ?)`)
    .bind(f.label, f.kind, f.amount, f.min, f.maxRedemptions, f.perCustomer, expiresAt, active ? 1 : 0, promoId, shopId, active ? 1 : 0, expiresAt, shopId, promoId, plan.maxActive).run();
  if (!r.meta.changes) return error(`${plan.premium ? "Premium" : "Standard"} shops can have ${plan.maxActive} active promo code${plan.maxActive === 1 ? "" : "s"} at a time. Disable another first.`, 409);
  await audit(env, user.id, active === !!cur.active ? "promo.shop_update" : active ? "promo.shop_enable" : "promo.shop_disable", "promo", promoId, "success", staffMeta(acc, { shopId }));
  return json({ ok: true });
}

/* ================= Platform-wide promo codes (Platform Owner only; the route is guarded in index.ts) ================= */
function platformTiming(b: any, existing?: { starts_at: string }): Timing {
  const end = parseInstant(b?.expiresAt);
  const start = b?.startsAt ? parseInstant(b.startsAt) : existing ? parseSql(existing.starts_at) : Date.now();
  if (end === null || start === null) return { err: "Set when the code stops working, and check the start time." };
  if (end <= start) return { err: "The end time must be after the start time." };
  if (end <= Date.now()) return { err: "The end time must be in the future." };
  if (end - start > 3660 * DAY * 1000) return { err: "A code cannot be valid for more than 10 years." };
  return { startsAt: sqlTime(start), expiresAt: sqlTime(end) };
}
async function validShopIds(env: Env, raw: unknown): Promise<string[] | null> {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 500 || raw.some(x => typeof x !== "string")) return null;
  const ids = [...new Set(raw as string[])];
  const found = (await env.DB.prepare(`SELECT id FROM shops WHERE id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all<{ id: string }>()).results;
  return found.length === ids.length ? ids : null;
}

export async function listPlatformPromos(env: Env) {
  const rows = (await env.DB.prepare(`SELECT ${PUBLIC_COLS},(SELECT group_concat(shop_id) FROM promo_code_shops x WHERE x.promo_id=p.id) AS shop_ids FROM promo_codes p WHERE p.scope='platform' ORDER BY p.created_at DESC LIMIT 200`).all<any>()).results;
  return json({ codes: rows.map(r => ({ ...rowOut(r), shopIds: r.shop_ids ? String(r.shop_ids).split(",") : [] })) });
}

export async function createPlatformPromo(request: Request, env: Env, user: AuthUser) {
  const b = await readJson(request);
  const code = normalizeCode(b?.code), f = parseFields(b);
  if (!code) return error("Codes are 3-24 characters: letters, numbers, hyphens or underscores.");
  if (!f) return error("Check the discount details.");
  const t = platformTiming(b); if ("err" in t) return error(t.err);
  const allShops = b.allShops !== false;
  const shopIds = allShops ? [] : await validShopIds(env, b.shopIds);
  if (!allShops && !shopIds) return error("Choose at least one eligible shop, or make the code available to every shop.");
  if (await codeTaken(env, code)) return error("That code is already in use.", 409);
  const promoId = id("prm_");
  try {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO promo_codes(id,scope,shop_id,code,label,kind,amount,min_purchase_minor,starts_at,expires_at,max_redemptions,per_customer_limit,all_shops,active,created_by) VALUES(?,'platform',NULL,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(promoId, code, f.label, f.kind, f.amount, f.min, t.startsAt, t.expiresAt, f.maxRedemptions, f.perCustomer, allShops ? 1 : 0, b.active === false ? 0 : 1, user.id),
      ...(shopIds ?? []).map(s => env.DB.prepare("INSERT INTO promo_code_shops(promo_id,shop_id) VALUES(?,?)").bind(promoId, s))
    ]);
  } catch (e) {
    if (isUniqueViolation(e)) return error("That code is already in use.", 409);
    throw e;
  }
  await audit(env, user.id, "promo.platform_create", "promo", promoId, "success", { code, allShops });
  return json({ ok: true, promoId }, 201);
}

export async function updatePlatformPromo(request: Request, env: Env, user: AuthUser, promoId: string) {
  const cur = await env.DB.prepare("SELECT * FROM promo_codes WHERE id=? AND scope='platform'").bind(promoId).first<any>();
  if (!cur) return error("Promo code not found.", 404);
  const b = await readJson(request);
  if (!b) return error("Invalid request.");
  if (b.active !== undefined && typeof b.active !== "boolean") return error("Invalid request.");
  const merged = { label: cur.label, kind: cur.kind, amount: cur.amount, minPurchaseMinor: cur.min_purchase_minor, maxRedemptions: cur.max_redemptions, perCustomerLimit: cur.per_customer_limit, ...b };
  const f = parseFields(merged); if (!f) return error("Check the discount details.");
  let startsAt = cur.starts_at as string, expiresAt = cur.expires_at as string;
  if (b.expiresAt !== undefined || b.startsAt !== undefined) {
    const t = platformTiming({ startsAt: b.startsAt, expiresAt: b.expiresAt ?? cur.expires_at.replace(" ", "T").slice(0, 16) }, cur); if ("err" in t) return error(t.err);
    startsAt = t.startsAt; expiresAt = t.expiresAt;
  }
  const allShops = b.allShops === undefined ? !!cur.all_shops : b.allShops === true;
  let shopIds: string[] | null = null;
  if (!allShops && (b.shopIds !== undefined || cur.all_shops)) { shopIds = await validShopIds(env, b.shopIds); if (!shopIds) return error("Choose at least one eligible shop, or make the code available to every shop."); }
  const active = b.active === undefined ? !!cur.active : b.active;
  if (b.active === true && expiresAt <= nowSql()) return error("This code has expired. Give it a later end time before activating it.", 409);
  await env.DB.batch([
    env.DB.prepare("UPDATE promo_codes SET label=?,kind=?,amount=?,min_purchase_minor=?,max_redemptions=?,per_customer_limit=?,starts_at=?,expires_at=?,all_shops=?,active=?,updated_at=datetime('now') WHERE id=? AND scope='platform'")
      .bind(f.label, f.kind, f.amount, f.min, f.maxRedemptions, f.perCustomer, startsAt, expiresAt, allShops ? 1 : 0, active ? 1 : 0, promoId),
    ...(allShops || shopIds ? [env.DB.prepare("DELETE FROM promo_code_shops WHERE promo_id=?").bind(promoId)] : []),
    ...(shopIds ?? []).map(s => env.DB.prepare("INSERT INTO promo_code_shops(promo_id,shop_id) VALUES(?,?)").bind(promoId, s))
  ]);
  await audit(env, user.id, b.active === undefined ? "promo.platform_update" : b.active ? "promo.platform_activate" : "promo.platform_deactivate", "promo", promoId);
  return json({ ok: true });
}

/* ================= Customer side: evaluate and redeem ================= */
export type PromoResult = { ok: true; promoId: string; code: string; label: string; saving: number; scope: "shop" | "platform" } | { ok: false; message: string };
const NOT_VALID = "That promo code is not valid for this order.";

/** Read-only check used for previews and before an order is created. The authoritative check is reserveRedemption. */
export async function evaluate(env: Env, o: { shopId: string; customerId: string; rawCode: unknown; subtotal: number; remaining: number }): Promise<PromoResult> {
  const code = normalizeCode(o.rawCode);
  if (!code) return { ok: false, message: NOT_VALID };
  const p = await env.DB.prepare(`SELECT p.*,
      (SELECT COUNT(*) FROM promo_redemptions r WHERE r.promo_id=p.id AND r.released_at IS NULL) AS redeemed,
      (SELECT COUNT(*) FROM promo_redemptions r WHERE r.promo_id=p.id AND r.account_id=? AND r.released_at IS NULL) AS mine
    FROM promo_codes p WHERE p.code=? COLLATE NOCASE`).bind(o.customerId, code).first<any>();
  if (!p) return { ok: false, message: NOT_VALID };
  // Scope and eligibility. Another shop's code, or a platform code this shop was not chosen for, looks the same as an unknown code.
  if (p.scope === "shop" && p.shop_id !== o.shopId) return { ok: false, message: NOT_VALID };
  if (p.scope === "platform" && !p.all_shops && !await env.DB.prepare("SELECT 1 AS x FROM promo_code_shops WHERE promo_id=? AND shop_id=?").bind(p.id, o.shopId).first()) return { ok: false, message: NOT_VALID };
  if (!p.active) return { ok: false, message: NOT_VALID };
  const n = nowSql();
  if (p.expires_at <= n) return { ok: false, message: "That promo code has expired." };
  if (p.starts_at > n) return { ok: false, message: "That promo code is not active yet." };
  if (p.scope === "shop") {
    // Plan limits are enforced when a code is USED too, so a lapsed Premium plan cannot keep extra or long-lived codes working.
    const plan = await planFor(env, o.shopId);
    if ((parseSql(p.expires_at) - parseSql(p.starts_at)) / (DAY * 1000) > plan.maxDays) return { ok: false, message: NOT_VALID };
    const live = (await env.DB.prepare("SELECT id FROM promo_codes WHERE shop_id=? AND scope='shop' AND active=1 AND expires_at>datetime('now') ORDER BY created_at,rowid LIMIT ?").bind(o.shopId, plan.maxActive).all<{ id: string }>()).results;
    if (!live.some(x => x.id === p.id)) return { ok: false, message: NOT_VALID };
  }
  if (p.max_redemptions !== null && p.redeemed >= p.max_redemptions) return { ok: false, message: "That promo code has been fully redeemed." };
  if (p.mine >= p.per_customer_limit) return { ok: false, message: "You have already used that promo code." };
  if (o.subtotal < p.min_purchase_minor) return { ok: false, message: `Spend at least ₱${(p.min_purchase_minor / 100).toFixed(2)} to use that promo code.` };
  const saving = p.kind === "percent" ? Math.floor(o.remaining * p.amount / 100) : Math.min(p.amount, o.remaining);
  if (!(saving > 0)) return { ok: false, message: "That promo code does not reduce this order." };
  return { ok: true, promoId: p.id, code: p.code, label: p.label, saving, scope: p.scope === "platform" ? "platform" : "shop" };
}

/** Atomic: the insert only happens if the code is still active, in date, under its overall limit and under this customer's limit. */
export async function reserveRedemption(env: Env, o: { promoId: string; orderId: string; customerId: string; shopId: string; saving: number }) {
  try {
    const r = await env.DB.prepare(`INSERT INTO promo_redemptions(id,promo_id,order_id,account_id,shop_id,amount_minor)
      SELECT ?1,p.id,?2,?3,?4,?5 FROM promo_codes p WHERE p.id=?6 AND p.active=1 AND p.starts_at<=datetime('now') AND p.expires_at>datetime('now')
        AND (p.max_redemptions IS NULL OR (SELECT COUNT(*) FROM promo_redemptions x WHERE x.promo_id=p.id AND x.released_at IS NULL) < p.max_redemptions)
        AND (SELECT COUNT(*) FROM promo_redemptions x WHERE x.promo_id=p.id AND x.account_id=?3 AND x.released_at IS NULL) < p.per_customer_limit`)
      .bind(id("red_"), o.orderId, o.customerId, o.shopId, o.saving, o.promoId).run();
    return !!r.meta.changes;
  } catch (e) {
    if (isUniqueViolation(e)) return false;
    throw e;
  }
}
/** Cancelled or rejected orders give the use back. Completed and refunded orders keep it counted. */
export async function releaseRedemption(env: Env, orderId: string) {
  await env.DB.prepare("UPDATE promo_redemptions SET released_at=datetime('now') WHERE order_id=? AND released_at IS NULL").bind(orderId).run();
}
