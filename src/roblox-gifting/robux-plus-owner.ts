import type { AuthUser, Env } from "../types";
import { json, error, id, audit, readJson } from "../security";
import { ownedShop, shopNotFound } from "./shop-owner-gate";
import { readShowStock, writeShowStock } from "./robux-plus-stock-display";
import { MAX_PRICE_MINOR, MAX_ROBUX_AMOUNT, MAX_SORT_ORDER, anyInvalid, boolField, buildPatch, intField, looksLikeId, noteField, stockField, textField } from "./service-input";

/**
 * Robux via Plus: owner side. Tiers (amount, price, note, stock) and the service switch.
 * Customers never use this file; see robux-plus-public.ts.
 */
export const MAX_ROBUX_TIERS = 50;

export interface OwnerRobuxTier {
  id: string; label: string; robuxAmount: number; priceMinor: number; currency: string; note: string;
  stock: number | null; active: boolean; sortOrder: number; createdAt: string; updatedAt: string;
}
const tier = (r: any): OwnerRobuxTier => ({
  id: r.id, label: r.label, robuxAmount: r.robux_amount, priceMinor: r.price_minor, currency: r.currency, note: r.note,
  stock: r.stock ?? null, active: !!r.active, sortOrder: r.sort_order, createdAt: r.created_at, updatedAt: r.updated_at,
});
const COLS = "id,label,robux_amount,price_minor,currency,note,stock,active,sort_order,created_at,updated_at";

async function settingsRow(env: Env, shopId: string) {
  const r = await env.DB.prepare("SELECT enabled,note FROM shop_robux_plus_settings WHERE shop_id=?").bind(shopId).first<{ enabled: number; note: string }>();
  return { enabled: !!r?.enabled, note: r?.note ?? "" };
}
const tierById = async (env: Env, shopId: string, tierId: string) => {
  const r = await env.DB.prepare(`SELECT ${COLS} FROM shop_robux_plus_tiers WHERE id=? AND shop_id=?`).bind(tierId, shopId).first<any>();
  return r ? tier(r) : null;
};

/** GET /api/shops/:shopId/services/robux-plus */
export async function ownerGetRobuxPlus(env: Env, user: AuthUser, shopId: string): Promise<Response> {
  if (!await ownedShop(env, user, shopId, false)) return shopNotFound();
  const rows = await env.DB.prepare(`SELECT ${COLS} FROM shop_robux_plus_tiers WHERE shop_id=? ORDER BY sort_order,created_at,id`).bind(shopId).all<any>();
  return json({ ...await settingsRow(env, shopId), showStock: await readShowStock(env, shopId), maxTiers: MAX_ROBUX_TIERS, tiers: rows.results.map(tier) });
}

/** PUT /api/shops/:shopId/services/robux-plus   body: any of { enabled, note, showStock } */
export async function ownerSetRobuxPlusSettings(request: Request, env: Env, user: AuthUser, shopId: string): Promise<Response> {
  if (!await ownedShop(env, user, shopId, true)) return shopNotFound();
  const b = await readJson(request);
  const enabled = boolField(b, "enabled"), note = noteField(b, "note", 600), showStock = boolField(b, "showStock");
  if (!b || anyInvalid(enabled, note, showStock) || (enabled === undefined && note === undefined && showStock === undefined)) return error("Check the service settings.");
  const cur = await settingsRow(env, shopId);
  const next = { enabled: enabled ?? cur.enabled, note: note ?? cur.note };
  if (enabled !== undefined || note !== undefined) {
    await env.DB.prepare(`INSERT INTO shop_robux_plus_settings(shop_id,enabled,note) VALUES(?,?,?)
      ON CONFLICT(shop_id) DO UPDATE SET enabled=excluded.enabled,note=excluded.note,updated_at=datetime('now')`).bind(shopId, next.enabled ? 1 : 0, next.note).run();
  }
  if (typeof showStock === "boolean") await writeShowStock(env, user.id, shopId, showStock);
  await audit(env, user.id, "service.robux_plus_settings", "shop", shopId, "success", { enabled: next.enabled, ...(showStock === undefined ? {} : { showStock }) });
  return json({ ok: true, ...next, showStock: showStock ?? await readShowStock(env, shopId) });
}

/** POST /api/shops/:shopId/services/robux-plus/tiers   body { label, robuxAmount, priceMinor, stock?, note?, active? } */
export async function ownerCreateRobuxTier(request: Request, env: Env, user: AuthUser, shopId: string): Promise<Response> {
  if (!await ownedShop(env, user, shopId, true)) return shopNotFound();
  const b = await readJson(request);
  const label = textField(b, "label", 1, 80), robux = intField(b, "robuxAmount", 1, MAX_ROBUX_AMOUNT), price = intField(b, "priceMinor", 0, MAX_PRICE_MINOR);
  const stock = stockField(b, "stock"), note = noteField(b, "note", 300), active = boolField(b, "active");
  if (!b || !label || !robux || price == null || anyInvalid(stock, note, active)) return error("Check the tier details (label, Robux amount, price and stock).");
  const tierId = id("rbx_");
  {
    // One statement: the tier is inserted only while the shop is under its tier cap.
    const res = await env.DB.prepare(`INSERT INTO shop_robux_plus_tiers(id,shop_id,label,robux_amount,price_minor,stock,active,sort_order,note)
      SELECT ?1,s.id,?2,?3,?4,?5,?6,COALESCE((SELECT MAX(t.sort_order) FROM shop_robux_plus_tiers t WHERE t.shop_id=s.id),0)+10,?7
      FROM shops s WHERE s.id=?8 AND (SELECT COUNT(*) FROM shop_robux_plus_tiers t WHERE t.shop_id=s.id) < ?9`)
      .bind(tierId, label, robux, price, stock === undefined || stock === "unlimited" ? null : stock, active === false ? 0 : 1, note ?? "", shopId, MAX_ROBUX_TIERS).run();
    if (!res.meta.changes) return error(`A shop can have up to ${MAX_ROBUX_TIERS} Robux tiers.`, 409);
  }
  await audit(env, user.id, "service.robux_tier_create", "shop", shopId, "success", { tierId });
  return json({ ok: true, tier: await tierById(env, shopId, tierId) }, 201);
}

/** PATCH /api/shops/:shopId/services/robux-plus/tiers/:tierId   body: any of { label, robuxAmount, priceMinor, stock, note, active, sortOrder } */
export async function ownerUpdateRobuxTier(request: Request, env: Env, user: AuthUser, shopId: string, tierId: string): Promise<Response> {
  if (!await ownedShop(env, user, shopId, true) || !looksLikeId(tierId, "rbx_")) return shopNotFound();
  const b = await readJson(request);
  const label = textField(b, "label", 1, 80), robux = intField(b, "robuxAmount", 1, MAX_ROBUX_AMOUNT), price = intField(b, "priceMinor", 0, MAX_PRICE_MINOR);
  const stock = stockField(b, "stock"), note = noteField(b, "note", 300), active = boolField(b, "active"), sortOrder = intField(b, "sortOrder", 0, MAX_SORT_ORDER);
  if (!b || anyInvalid(label, robux, price, stock, note, active, sortOrder)) return error("Check the tier details.");
  const patch = buildPatch([
    ["label", label], ["robux_amount", robux], ["price_minor", price], ["stock", stock === undefined ? undefined : stock === "unlimited" ? null : stock],
    ["note", note], ["active", active === undefined ? undefined : active ? 1 : 0], ["sort_order", sortOrder],
  ]);
  if (!patch.sets.length) return error("Nothing to change.");
  const res = await env.DB.prepare(`UPDATE shop_robux_plus_tiers SET ${patch.sets.join(",")},updated_at=datetime('now') WHERE id=? AND shop_id=?`).bind(...patch.binds, tierId, shopId).run();
  if (!res.meta.changes) return error("Tier not found.", 404);
  await audit(env, user.id, "service.robux_tier_update", "shop", shopId, "success", { tierId });
  return json({ ok: true, tier: await tierById(env, shopId, tierId) });
}

/** DELETE /api/shops/:shopId/services/robux-plus/tiers/:tierId */
export async function ownerDeleteRobuxTier(env: Env, user: AuthUser, shopId: string, tierId: string): Promise<Response> {
  if (!await ownedShop(env, user, shopId, true) || !looksLikeId(tierId, "rbx_")) return shopNotFound();
  const res = await env.DB.prepare("DELETE FROM shop_robux_plus_tiers WHERE id=? AND shop_id=?").bind(tierId, shopId).run();
  if (!res.meta.changes) return error("Tier not found.", 404);
  await audit(env, user.id, "service.robux_tier_delete", "shop", shopId, "success", { tierId });
  return json({ ok: true });
}
