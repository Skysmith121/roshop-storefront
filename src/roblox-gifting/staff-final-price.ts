import type { AuthUser, Env } from "../types";
import { json, error, id, audit, readJson, rateLimit } from "../security";
import { MAX_PRICE_MINOR } from "./service-input";
import { canActForShop, loadOrder, parseJson } from "./order-access";

/**
 * POST /api/orders/:id/final-price   body { finalPriceMinor }   (the shop's owner, or staff holding orders_update)
 * Sets the confirmed final price of an In-Game Gifting order whose shop uses staff-confirmed pricing.
 *  - Only once: the database refuses any later change (Phase 1 trigger), and the guard below refuses it first with a clear message.
 *  - Only before the order is finished: while it is pending, awaiting payment, in payment review or processing.
 *  - estimated_price and the recipient / experience snapshots are never written, and the database would refuse it if they were.
 *  - The order's total becomes the confirmed price so payment, loyalty and reports use it. The customer is told in their inbox.
 * Payment cannot be approved (status "processing") nor the order completed until this has been done; see order-close-hook.ts.
 */
const OPEN = ["pending", "awaiting_payment", "payment_review", "processing"];
const money = (minor: number, currency: string) => `${currency} ${(minor / 100).toFixed(2)}`;

export async function confirmFinalPrice(request: Request, env: Env, user: AuthUser, orderId: string): Promise<Response> {
  const o = await loadOrder(env, orderId);
  if (!o || !await canActForShop(env, user, o, "orders_update")) return error("Order not found.", 404);
  const b = await readJson(request);
  const price = b?.finalPriceMinor;
  if (!Number.isSafeInteger(price) || price < 1 || price > MAX_PRICE_MINOR) return error("Enter a final price between 0.01 and 1,000,000.00 (in centavos, as a whole number).");
  if (!await rateLimit(env, "final-price:" + user.id, 120, 3600)) return error("Too many price changes. Try again later.", 429);

  const d = await env.DB.prepare(`SELECT d.service_type,d.requires_price_confirmation,o.confirmed_final_price,o.estimated_price,o.experience_snapshot,o.discount_minor
    FROM order_service_details d JOIN orders o ON o.id=d.order_id WHERE d.order_id=?`).bind(orderId).first<any>();
  if (!d || d.service_type !== "in_game_gifting" || !d.requires_price_confirmation) return error("This order's price does not need staff confirmation.", 409);
  if (d.confirmed_final_price !== null) return error("The final price for this order was already confirmed and cannot be changed.", 409);
  if (!OPEN.includes(o.status)) return error(`An order that is ${o.status.replace("_", " ")} can no longer be priced.`, 409);

  // The entered price is before discounts; the discount locked at checkout still comes off.
  const discount = Math.min(price, d.discount_minor ?? 0), total = price - discount;

  // Guarded write: only while still unconfirmed and still open. A second staff member clicking at the same moment gets the 409 below.
  const set = await env.DB.prepare(`UPDATE orders SET confirmed_final_price=?1,subtotal_minor=?1,total_minor=?3,discount_minor=?4,updated_at=datetime('now')
    WHERE id=?2 AND confirmed_final_price IS NULL AND status IN ('pending','awaiting_payment','payment_review','processing')`).bind(price, orderId, total, discount).run();
  if (!set.meta.changes) return error("This order was just updated. Refresh and try again.", 409);

  const exp = parseJson(d.experience_snapshot) as { title?: string } | null;
  await env.DB.batch([
    env.DB.prepare("UPDATE order_service_details SET price_confirmed_by=?,price_confirmed_at=datetime('now') WHERE order_id=?").bind(user.id, orderId),
    // The order's line becomes one line at the confirmed price, so the order lists add up. What was chosen stays in the service details.
    env.DB.prepare("DELETE FROM order_items WHERE order_id=?").bind(orderId),
    env.DB.prepare("INSERT INTO order_items(id,order_id,product_id,product_name_snapshot,unit_price_minor,quantity,line_total_minor) VALUES(?,?,NULL,?,?,1,?)")
      .bind(id("itm_"), orderId, `In-Game Gifting${exp?.title ? `: ${exp.title}` : ""} (final price confirmed by the shop)`, price, price),
    env.DB.prepare("INSERT INTO notifications(id,account_id,title,body) VALUES(?,?,?,?)")
      .bind(id("ntf_"), o.customer_account_id, "Final price confirmed",
        `The shop confirmed the final price for order ${o.reference}: ${money(total, o.currency)} to pay (price before discounts ${money(price, o.currency)}; estimate was ${money(d.estimated_price ?? 0, o.currency)}). You can now pay.`),
  ]);
  await audit(env, user.id, "order.final_price_confirm", "order", orderId, "success", o.owner_account_id === user.id
    ? { estimatedMinor: d.estimated_price, finalMinor: price } : { estimatedMinor: d.estimated_price, finalMinor: price, shopId: o.shop_id, staff: 1 });
  return json({ ok: true, orderId, estimatedPriceMinor: d.estimated_price, confirmedFinalPriceMinor: price, totalMinor: total });
}
