import type { Env } from "../types";

/**
 * Robux via Plus tier stock. A tier with stock NULL is unlimited and is never touched.
 * Same rule products use: a conditional UPDATE takes one unit only while some is left, so two buyers can never oversell the last one.
 */
export async function reserveTierUnit(env: Env, shopId: string, tierId: string): Promise<boolean> {
  const r = await env.DB.prepare("UPDATE shop_robux_plus_tiers SET stock=stock-1,updated_at=datetime('now') WHERE id=? AND shop_id=? AND active=1 AND stock IS NOT NULL AND stock>=1").bind(tierId, shopId).run();
  return !!r.meta.changes;
}

/** Gives one unit back after a failed checkout (the order row was never created). */
export async function returnTierUnit(env: Env, tierId: string): Promise<void> {
  await env.DB.prepare("UPDATE shop_robux_plus_tiers SET stock=stock+1,updated_at=datetime('now') WHERE id=? AND stock IS NOT NULL").bind(tierId).run();
}

/**
 * Gives back the unit an order took, exactly once, when the order is cancelled or rejected.
 * order_service_details.stock_released is claimed first, so repeated calls (retries, the hook running twice) can never add stock twice.
 * If the tier was deleted or became unlimited in the meantime there is nothing to give back. Never throws.
 */
export async function releaseOrderTierStock(env: Env, orderId: string): Promise<boolean> {
  try {
    const claim = await env.DB.prepare("UPDATE order_service_details SET stock_released=1 WHERE order_id=? AND stock_reserved=1 AND stock_released=0").bind(orderId).run();
    if (!claim.meta.changes) return false;
    try {
      const d = await env.DB.prepare("SELECT tier_id FROM order_service_details WHERE order_id=?").bind(orderId).first<{ tier_id: string | null }>();
      if (d?.tier_id) await returnTierUnit(env, d.tier_id);
      return true;
    } catch (e) {
      await env.DB.prepare("UPDATE order_service_details SET stock_released=0 WHERE order_id=?").bind(orderId).run();   // let the next call try again
      throw e;
    }
  } catch (e) {
    console.error("Tier stock release deferred", String(e).slice(0, 200));
    return false;
  }
}
