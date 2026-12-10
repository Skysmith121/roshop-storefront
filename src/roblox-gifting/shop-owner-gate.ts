import type { AuthUser, Env } from "../types";
import { error } from "../security";

/**
 * The single owner gate for everything in Phase 2 that changes a shop's catalog.
 * Same rule as the existing dashboard: the shop must belong to the signed-in account, and changes need an ACTIVE shop.
 * Staff members have no access here (experiences and services are owner-only). Anything else answers "not found",
 * so the existence of another shop is never revealed.
 */
export interface OwnedShop { id: string; uid: string; status: string; }

export async function ownedShop(env: Env, user: AuthUser, shopId: unknown, write: boolean): Promise<OwnedShop | null> {
  if (typeof shopId !== "string" || shopId.length > 64) return null;
  const s = await env.DB.prepare("SELECT id,uid,status FROM shops WHERE id=? AND owner_account_id=?").bind(shopId, user.id).first<OwnedShop>();
  if (!s || (write && s.status !== "active")) return null;
  return s;
}

export const shopNotFound = () => error("Shop not found.", 404);

/** A shop customers may see: approved (active) and its profile public. Resolved by the public shop UID. */
export async function publicShopByUid(env: Env, uid: unknown): Promise<{ id: string; uid: string; acceptingOrders: boolean } | null> {
  if (typeof uid !== "string" || !/^RS[A-Z0-9]{10}$/.test(uid)) return null;
  const r = await env.DB.prepare(`SELECT s.id,s.uid,s.accepting_orders FROM shops s JOIN profiles p ON p.uid=s.uid WHERE s.uid=? AND s.status='active' AND p.visibility='public'`)
    .bind(uid).first<{ id: string; uid: string; accepting_orders: number }>();
  return r ? { id: r.id, uid: r.uid, acceptingOrders: !!r.accepting_orders } : null;
}
