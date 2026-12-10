import type { Env } from "../types";
import { json, error } from "../security";
import { robloxGameUrl } from "./roblox-parse";
import { publicShopByUid } from "./shop-owner-gate";

/**
 * Customer-facing experience reads. They read ONLY from shop_experiences_usable, so the Free (30) / Premium (250) cap
 * and the owner's active switch are applied by the database itself, and nothing here can show an overflow or switched-off row.
 */
export interface UsableExperience { id: string; placeId: string; title: string; iconUrl: string | null; gameUrl: string; verified: boolean; }

const out = (r: any): UsableExperience => ({ id: r.id, placeId: r.place_id, title: r.title, iconUrl: r.icon_url ?? null, gameUrl: robloxGameUrl(r.place_id), verified: !!r.verified });

/** The experiences a shop may offer right now, in the owner's order. Shared by the storefront endpoint and by checkout. */
export async function listUsableExperiences(env: Env, shopId: string): Promise<UsableExperience[]> {
  const rows = await env.DB.prepare("SELECT id,place_id,title,icon_url,verified FROM shop_experiences_usable WHERE shop_id=? ORDER BY sort_order,id").bind(shopId).all<any>();
  return rows.results.map(out);
}

/** Checkout validation: one experience, only if it is usable for that shop right now. null means "not offered" (missing, switched off, over the cap, or another shop's). */
export async function getUsableExperience(env: Env, shopId: string, experienceId: unknown): Promise<UsableExperience | null> {
  if (typeof experienceId !== "string" || experienceId.length > 64) return null;
  const r = await env.DB.prepare("SELECT id,place_id,title,icon_url,verified FROM shop_experiences_usable WHERE shop_id=? AND id=?").bind(shopId, experienceId).first<any>();
  return r ? out(r) : null;
}

/** GET /api/marketplace/shops/:uid/experiences */
export async function publicExperiences(env: Env, shopUid: string): Promise<Response> {
  const shop = await publicShopByUid(env, shopUid);
  if (!shop) return error("Shop not found.", 404);
  return json({ shopUid: shop.uid, acceptingOrders: shop.acceptingOrders, experiences: await listUsableExperiences(env, shop.id) });
}
