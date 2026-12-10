import type { AuthUser, Env } from "../types";
import { json, error, id, audit, readJson } from "../security";
import { ownedShop, shopNotFound } from "./shop-owner-gate";
import { MAX_GIFT_ROBUX_PRICE, MAX_SORT_ORDER, anyInvalid, boolField, buildPatch, enumField, intField, isUniqueViolation, looksLikeId, noteField, textField } from "./service-input";
import { estimateGiftPriceMinor, readGiftingSettings } from "./gifting-pricing";

/**
 * In-Game Gifting: the items and gamepasses attached to the shop's experiences (owner side).
 * Items on a switched-off or over-the-cap experience are kept and shown to the owner with availableToCustomers = false.
 */
export const MAX_ITEMS_PER_EXPERIENCE = 100;
export const MAX_ITEMS_PER_SHOP = 1000;
export const GIFT_KINDS = ["item", "gamepass"] as const;

export interface OwnerGiftingItem {
  id: string; experienceId: string; experienceTitle: string; experienceStatus: "live" | "capped" | "inactive";
  kind: "item" | "gamepass"; name: string; description: string; robuxPrice: number; estimatedPriceMinor: number | null;
  active: boolean; availableToCustomers: boolean; sortOrder: number; createdAt: string; updatedAt: string;
}

const SELECT = `SELECT i.id,i.experience_id,i.kind,i.name,i.description,i.robux_price,i.active,i.sort_order,i.created_at,i.updated_at,e.title AS experience_title,e.active AS exp_active,u.id AS usable_id
  FROM shop_gifting_items i JOIN shop_experiences e ON e.id=i.experience_id LEFT JOIN shop_experiences_usable u ON u.id=e.id`;

const item = (r: any, rate: number): OwnerGiftingItem => {
  const status = !r.exp_active ? "inactive" : r.usable_id ? "live" : "capped";
  return {
    id: r.id, experienceId: r.experience_id, experienceTitle: r.experience_title, experienceStatus: status, kind: r.kind, name: r.name, description: r.description,
    robuxPrice: r.robux_price, estimatedPriceMinor: estimateGiftPriceMinor(r.robux_price, rate), active: !!r.active,
    availableToCustomers: !!r.active && status === "live", sortOrder: r.sort_order, createdAt: r.created_at, updatedAt: r.updated_at,
  };
};

export async function ownerGiftingItems(env: Env, shopId: string) {
  const rate = (await readGiftingSettings(env, shopId)).rateMinorPer1000Robux;
  const rows = await env.DB.prepare(`${SELECT} WHERE i.shop_id=? ORDER BY e.sort_order,e.id,i.sort_order,i.created_at,i.id`).bind(shopId).all<any>();
  return { limits: { perExperience: MAX_ITEMS_PER_EXPERIENCE, perShop: MAX_ITEMS_PER_SHOP }, items: rows.results.map(r => item(r, rate)) };
}
async function itemById(env: Env, shopId: string, itemId: string) {
  const rate = (await readGiftingSettings(env, shopId)).rateMinorPer1000Robux;
  const r = await env.DB.prepare(`${SELECT} WHERE i.shop_id=? AND i.id=?`).bind(shopId, itemId).first<any>();
  return r ? item(r, rate) : null;
}

/** POST /api/shops/:shopId/services/in-game-gifting/items   body { experienceId, kind, name, robuxPrice, description?, active? } */
export async function ownerCreateGiftingItem(request: Request, env: Env, user: AuthUser, shopId: string): Promise<Response> {
  if (!await ownedShop(env, user, shopId, true)) return shopNotFound();
  const b = await readJson(request);
  const kind = enumField(b, "kind", GIFT_KINDS), name = textField(b, "name", 1, 80), robux = intField(b, "robuxPrice", 1, MAX_GIFT_ROBUX_PRICE);
  const description = noteField(b, "description", 300), active = boolField(b, "active");
  if (!b || !looksLikeId(b.experienceId, "exp_") || !kind || !name || !robux || anyInvalid(description, active)) return error("Check the item details (experience, type, name and Robux price).");
  const exp = await env.DB.prepare("SELECT 1 AS x FROM shop_experiences WHERE id=? AND shop_id=?").bind(b.experienceId, shopId).first();
  if (!exp) return error("Experience not found.", 404);

  const itemId = id("gft_");
  try {
    // One statement: inserted only while both the per-experience and per-shop limits have room.
    const res = await env.DB.prepare(`INSERT INTO shop_gifting_items(id,shop_id,experience_id,kind,name,description,robux_price,active,sort_order)
      SELECT ?1,e.shop_id,e.id,?2,?3,?4,?5,?6,COALESCE((SELECT MAX(i.sort_order) FROM shop_gifting_items i WHERE i.experience_id=e.id),0)+10
      FROM shop_experiences e WHERE e.id=?7 AND e.shop_id=?8
        AND (SELECT COUNT(*) FROM shop_gifting_items i WHERE i.experience_id=e.id) < ?9
        AND (SELECT COUNT(*) FROM shop_gifting_items i WHERE i.shop_id=e.shop_id) < ?10`)
      .bind(itemId, kind, name, description ?? "", robux, active === false ? 0 : 1, b.experienceId, shopId, MAX_ITEMS_PER_EXPERIENCE, MAX_ITEMS_PER_SHOP).run();
    if (!res.meta.changes) return error(`Limit reached: up to ${MAX_ITEMS_PER_EXPERIENCE} items per experience and ${MAX_ITEMS_PER_SHOP} per shop.`, 409);
  } catch (e) {
    if (isUniqueViolation(e)) return error("This experience already has an item or gamepass with that name.", 409);
    throw e;
  }
  await audit(env, user.id, "service.gifting_item_create", "shop", shopId, "success", { itemId, experienceId: b.experienceId });
  return json({ ok: true, item: await itemById(env, shopId, itemId) }, 201);
}

/** PATCH /api/shops/:shopId/services/in-game-gifting/items/:itemId   body: any of { kind, name, description, robuxPrice, active, sortOrder } */
export async function ownerUpdateGiftingItem(request: Request, env: Env, user: AuthUser, shopId: string, itemId: string): Promise<Response> {
  if (!await ownedShop(env, user, shopId, true) || !looksLikeId(itemId, "gft_")) return shopNotFound();
  const b = await readJson(request);
  const kind = enumField(b, "kind", GIFT_KINDS), name = textField(b, "name", 1, 80), robux = intField(b, "robuxPrice", 1, MAX_GIFT_ROBUX_PRICE);
  const description = noteField(b, "description", 300), active = boolField(b, "active"), sortOrder = intField(b, "sortOrder", 0, MAX_SORT_ORDER);
  if (!b || anyInvalid(kind, name, robux, description, active, sortOrder)) return error("Check the item details.");
  const patch = buildPatch([["kind", kind], ["name", name], ["robux_price", robux], ["description", description], ["active", active === undefined ? undefined : active ? 1 : 0], ["sort_order", sortOrder]]);
  if (!patch.sets.length) return error("Nothing to change.");
  try {
    const res = await env.DB.prepare(`UPDATE shop_gifting_items SET ${patch.sets.join(",")},updated_at=datetime('now') WHERE id=? AND shop_id=?`).bind(...patch.binds, itemId, shopId).run();
    if (!res.meta.changes) return error("Item not found.", 404);
  } catch (e) {
    if (isUniqueViolation(e)) return error("This experience already has an item or gamepass with that name.", 409);
    throw e;
  }
  await audit(env, user.id, "service.gifting_item_update", "shop", shopId, "success", { itemId });
  return json({ ok: true, item: await itemById(env, shopId, itemId) });
}

/** DELETE /api/shops/:shopId/services/in-game-gifting/items/:itemId */
export async function ownerDeleteGiftingItem(env: Env, user: AuthUser, shopId: string, itemId: string): Promise<Response> {
  if (!await ownedShop(env, user, shopId, true) || !looksLikeId(itemId, "gft_")) return shopNotFound();
  const res = await env.DB.prepare("DELETE FROM shop_gifting_items WHERE id=? AND shop_id=?").bind(itemId, shopId).run();
  if (!res.meta.changes) return error("Item not found.", 404);
  await audit(env, user.id, "service.gifting_item_delete", "shop", shopId, "success", { itemId });
  return json({ ok: true });
}
