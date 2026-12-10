import type { AuthUser, Env } from "../types";
import { error } from "../security";
import { hasPermission } from "../staff";
import { updateOrderStatus } from "../orders";
import { isClosedState, purgeOrderProofs } from "./order-proof-purge";
import { releaseOrderTierStock } from "./service-stock";

/**
 * POST /api/orders/:id/status, wrapped. The existing updateOrderStatus in orders.ts still does ALL the real work (who may do what, the
 * allowed transitions, returning product stock, loyalty, promo codes, audit). This wrapper adds three things around it:
 *
 *  1. Before: an In-Game Gifting order that needs a staff-confirmed price cannot be approved for processing or completed until the price is set.
 *  2. After a close (completed, cancelled, rejected): every payment proof and delivery proof is purged from R2 and D1 right away.
 *  3. After a cancel / reject: the unit of Robux via Plus stock the order took is given back, once.
 *
 * The cleanup runs after the status change has been saved and can never undo or fail it. It also runs when the call answers "already
 * changed" for an order that is closed, so a retry heals anything a first attempt missed. Everything it does is safe to repeat.
 */
const CAP = 20_000;

export async function updateOrderStatusWithHooks(request: Request, env: Env, user: AuthUser, orderId: string): Promise<Response> {
  const text = await request.text();
  let target: unknown = null;
  if (text.length <= CAP) { try { target = JSON.parse(text)?.status; } catch { target = null; } }

  if (target === "processing" || target === "completed") {
    const g = await env.DB.prepare(`SELECT o.confirmed_final_price,o.customer_account_id,o.shop_id,s.owner_account_id
      FROM orders o JOIN order_service_details d ON d.order_id=o.id AND d.requires_price_confirmation=1 JOIN shops s ON s.id=o.shop_id WHERE o.id=?`).bind(orderId).first<any>();
    if (g && g.confirmed_final_price === null && g.customer_account_id !== user.id
      && (g.owner_account_id === user.id || await hasPermission(env, user.id, g.shop_id, "orders_update")))
      return error("Set the final price before approving payment or completing this order.", 409);
  }

  const res = await updateOrderStatus(new Request(request.url, { method: "POST", headers: request.headers, body: text }), env, user, orderId);
  if (res.status !== 200 && res.status !== 409) return res;     // not allowed / not found / bad request: nothing was changed, nothing to clean

  try {
    const o = await env.DB.prepare("SELECT status FROM orders WHERE id=?").bind(orderId).first<{ status: string }>();
    if (o && isClosedState(o.status)) {
      await purgeOrderProofs(env, orderId);
      if (o.status === "cancelled" || o.status === "rejected") await releaseOrderTierStock(env, orderId);
    }
  } catch (e) {
    console.error("Order close cleanup deferred", String(e).slice(0, 200));   // the scheduled sweep finishes it
  }
  return res;
}
