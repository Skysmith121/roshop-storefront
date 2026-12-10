import type { AuthUser, Env } from "../types";
import { hasPermission, type Permission } from "../staff";

/**
 * Who may see or act on one order. Same rules orders.ts uses, kept in one place for the Phase 3 modules.
 *  - The buyer sees their own order.
 *  - The shop's owner, and active staff holding the right permission, see and act for the shop.
 *  - Nobody else. Not even the Platform Owner: recipient and delivery details of an order are for the buyer and the shop only.
 * Anyone else gets the same "not found" as a missing order.
 */
export interface OrderRow { id: string; reference: string; status: string; shop_id: string; customer_account_id: string; owner_account_id: string; shop_status: string; currency: string; }
export type OrderRole = "buyer" | "shop";

export async function loadOrder(env: Env, orderId: unknown): Promise<OrderRow | null> {
  if (typeof orderId !== "string" || orderId.length > 64) return null;
  return env.DB.prepare("SELECT o.id,o.reference,o.status,o.shop_id,o.customer_account_id,o.currency,s.owner_account_id,s.status AS shop_status FROM orders o JOIN shops s ON s.id=o.shop_id WHERE o.id=?").bind(orderId).first<OrderRow>();
}

/** Read access: the buyer, the owner, or staff with orders_view. */
export async function viewerRole(env: Env, user: AuthUser, o: OrderRow): Promise<OrderRole | null> {
  if (o.customer_account_id === user.id) return "buyer";
  if (o.owner_account_id === user.id) return "shop";
  return o.shop_status === "active" && await hasPermission(env, user.id, o.shop_id, "orders_view") ? "shop" : null;
}

/** Shop-side action: the owner, or active staff holding `needed`. The buyer never qualifies, even if they were somehow also staff. */
export async function canActForShop(env: Env, user: AuthUser, o: OrderRow, needed: Permission): Promise<boolean> {
  if (o.customer_account_id === user.id) return false;
  if (o.owner_account_id === user.id) return true;
  return o.shop_status === "active" && await hasPermission(env, user.id, o.shop_id, needed);
}

export function parseJson(text: string | null | undefined): unknown {
  if (!text) return null;
  try { return JSON.parse(text); } catch { return null; }
}
