import type { Env } from "../types";
import { json, error } from "../security";
import { publicShopByUid } from "./shop-owner-gate";
import { stockFlags } from "./service-input";
import { readShowStock } from "./robux-plus-stock-display";

/**
 * Robux via Plus: customer side. Read-only. Exact stock is never sent, only in-stock / low-stock (same as products).
 * A shop with the service off, or no settings yet, shows nothing.
 */
export interface CustomerRobuxTier { id: string; label: string; robuxAmount: number; priceMinor: number; currency: string; note: string; inStock: boolean; lowStock: boolean; }

const out = (r: any): CustomerRobuxTier => ({ id: r.id, label: r.label, robuxAmount: r.robux_amount, priceMinor: r.price_minor, currency: r.currency, note: r.note, ...stockFlags(r.stock ?? null) });
const COLS = "t.id,t.label,t.robux_amount,t.price_minor,t.currency,t.note,t.stock";

/** Active tiers for a shop whose Robux via Plus service is switched on. Shared by the storefront endpoint and by checkout. */
export async function listCustomerRobuxTiers(env: Env, shopId: string): Promise<{ enabled: boolean; note: string; showStock: boolean; tiers: CustomerRobuxTier[] }> {
  const s = await env.DB.prepare("SELECT enabled,note FROM shop_robux_plus_settings WHERE shop_id=?").bind(shopId).first<{ enabled: number; note: string }>();
  if (!s?.enabled) return { enabled: false, note: "", showStock: true, tiers: [] };
  const rows = await env.DB.prepare(`SELECT ${COLS} FROM shop_robux_plus_tiers t WHERE t.shop_id=? AND t.active=1 ORDER BY t.sort_order,t.created_at,t.id`).bind(shopId).all<any>();
  const showStock = await readShowStock(env, shopId);
  // Hidden stock: no low-stock hint leaves the server. inStock stays, because a sold-out package cannot be ordered.
  return { enabled: true, note: s.note, showStock, tiers: rows.results.map(r => showStock ? out(r) : { ...out(r), lowStock: false }) };
}

/** Checkout validation: one tier, only if it is active, in a shop whose service is on. Includes the live stock so the order can reserve it. */
export async function getCustomerRobuxTier(env: Env, shopId: string, tierId: unknown): Promise<(CustomerRobuxTier & { stock: number | null }) | null> {
  if (typeof tierId !== "string" || tierId.length > 64) return null;
  const r = await env.DB.prepare(`SELECT ${COLS} FROM shop_robux_plus_tiers t JOIN shop_robux_plus_settings s ON s.shop_id=t.shop_id AND s.enabled=1
    WHERE t.id=? AND t.shop_id=? AND t.active=1`).bind(tierId, shopId).first<any>();
  return r ? { ...out(r), stock: r.stock ?? null } : null;
}

/** GET /api/marketplace/shops/:uid/services/robux-plus */
export async function publicRobuxPlus(env: Env, shopUid: string): Promise<Response> {
  const shop = await publicShopByUid(env, shopUid);
  if (!shop) return error("Shop not found.", 404);
  return json({ shopUid: shop.uid, acceptingOrders: shop.acceptingOrders, ...await listCustomerRobuxTiers(env, shop.id) });
}
