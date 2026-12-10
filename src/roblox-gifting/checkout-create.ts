import type { AuthUser, Env } from "../types";
import { json, error, id, makeRef, audit, readJson, rateLimit } from "../security";
import { isStaffOf } from "../staff";
import { qrInfo } from "../paymentQr";
import { robloxProfileUrl } from "./roblox-parse";
import { publicShopByUid } from "./shop-owner-gate";
import { parseCheckoutInput } from "./checkout-input";
import { resolveRecipient } from "./checkout-recipient";
import { prepareRobuxPlus } from "./checkout-robux-plus";
import { prepareGifting } from "./checkout-gifting";
import { serviceQuote } from "./service-discounts";
import * as Promos from "../promos";
import { reserveTierUnit, returnTierUnit } from "./service-stock";
import { fail, type Failure } from "./checkout-types";

const failure = (f: Failure) => json({ error: f.message, ...(f.code ? { code: f.code } : {}), ...(f.extra ?? {}) }, f.status);

/** What the buyer gets back for a Robux via Plus / In-Game Gifting order (also used when a retried checkout replays the same order). */
async function orderResponse(env: Env, orderId: string, shop: { id: string; payment_instructions: string }, replayed: boolean, notice?: string, status = 200) {
  const o = await env.DB.prepare(`SELECT o.id,o.reference,o.status,o.currency,o.total_minor,o.estimated_price,o.confirmed_final_price,
      o.recipient_username,o.recipient_display_name,o.recipient_avatar_url,o.recipient_profile_url,
      d.service_type,d.requires_price_confirmation,d.recipient_verification
    FROM orders o JOIN order_service_details d ON d.order_id=o.id WHERE o.id=?`).bind(orderId).first<any>();
  if (!o) return error("Order not found.", 404);
  // Until staff set the final price, the customer is told to wait and is not shown how to pay.
  const waiting = !!o.requires_price_confirmation && o.confirmed_final_price === null;
  return json({
    ok: true, replayed, orderId: o.id, reference: o.reference, service: o.service_type, status: o.status, currency: o.currency,
    totalMinor: o.total_minor, estimatedPriceMinor: o.estimated_price, confirmedFinalPriceMinor: o.confirmed_final_price,
    awaitingPriceConfirmation: waiting,
    paymentInstructions: waiting ? "" : shop.payment_instructions, paymentQr: waiting ? null : await qrInfo(env, shop.id),
    recipient: { username: o.recipient_username, displayName: o.recipient_display_name, avatarUrl: o.recipient_avatar_url, profileUrl: o.recipient_profile_url, verification: o.recipient_verification },
    ...(notice ? { notice } : {}),
  }, status);
}

/**
 * POST /api/orders/service
 * Same safeguards as the product checkout in orders.ts: the Worker decides every price, a changed price is sent back for reconfirmation,
 * an idempotency key makes retries and double-clicks return the same order, owners and staff cannot buy from their own shop,
 * and stock is taken with a conditional update and returned if anything after it fails.
 */
export async function createServiceOrder(request: Request, env: Env, user: AuthUser): Promise<Response> {
  const body: any = await readJson(request);
  const parsed = parseCheckoutInput(body);
  if (!parsed.ok) return failure(parsed);
  const input = parsed.value;

  const pub = await publicShopByUid(env, input.shopUid);
  const shop = pub ? await env.DB.prepare("SELECT id,owner_account_id,accepting_orders,payment_instructions FROM shops WHERE id=? AND status='active'").bind(pub.id).first<any>() : null;
  if (!shop) return error("Shop unavailable.", 404);

  const prior = await env.DB.prepare("SELECT o.id,o.shop_id,(SELECT 1 FROM order_service_details d WHERE d.order_id=o.id) AS is_service FROM orders o WHERE o.customer_account_id=? AND o.idempotency_key=?").bind(user.id, input.idempotencyKey).first<any>();
  if (prior) return prior.shop_id === shop.id && prior.is_service ? orderResponse(env, prior.id, shop, true) : error("This checkout key was already used.", 409);

  if (!shop.accepting_orders) return error("This shop is not accepting orders right now.", 409);
  if (shop.owner_account_id === user.id) return error("You cannot place orders in your own shop.", 403);
  if (await isStaffOf(env, user.id, shop.id)) return error("You cannot place orders in a shop you work for.", 403);
  if (!await rateLimit(env, "svc-order:" + user.id, 30, 3600)) return error("Too many orders. Try again later.", 429);

  // 1. Recipient (one lightweight Roblox check, with a graceful fallback), then 2. the service itself. Nothing is reserved until both pass.
  const recipient = await resolveRecipient(env, user.id, input.recipientUsername);
  if (!recipient.ok) return failure(recipient);
  const prepared = input.service === "robux_plus" ? await prepareRobuxPlus(env, shop.id, input) : await prepareGifting(env, shop.id, input);
  if (!prepared.ok) return failure(prepared);
  const p = prepared.value, r = recipient.value;
  const selectionJson = JSON.stringify(p.selectionSnapshot);
  if (selectionJson.length > 8000) return failure(fail(400, "This order is too large. Remove some items.", "ORDER_TOO_LARGE"));

  const q = await serviceQuote(env, shop.id, user.id, p.totalMinor, body.promoCode, body.promoScope);
  if (q.promo && !q.promo.ok) return failure(fail(409, q.promo.message, "PROMO_INVALID"));
  if (Number.isSafeInteger(body.expectedTotalMinor) && body.expectedTotalMinor !== q.total) return failure(fail(409, "The total changed. Please review it and confirm again.", "TOTAL_CHANGED"));

  // 3. Take one unit of tier stock (finite stock only).
  if (p.reserveTierStock && p.tierId && !await reserveTierUnit(env, shop.id, p.tierId)) return failure(fail(409, "That Robux amount just went out of stock.", "OUT_OF_STOCK"));
  const giveBack = async () => { if (p.reserveTierStock && p.tierId) await returnTierUnit(env, p.tierId); };

  // 4. One atomic write: the order with its frozen snapshots, its line(s) and its service details.
  const orderId = id("ord_"), ref = makeRef("SF-");
  const profileUrl = r.snapshot.robloxId ? robloxProfileUrl(r.snapshot.robloxId) : null;
  if (q.promo?.ok) {
    const held = await Promos.reserveRedemption(env, { promoId: q.promo.promoId, orderId, customerId: user.id, shopId: shop.id, saving: q.promo.saving }).catch(() => false);
    if (!held) { await giveBack(); return failure(fail(409, "That promo code is no longer available.", "PROMO_INVALID")); }
  }
  try {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO orders(id,reference,shop_id,customer_account_id,status,subtotal_minor,discount_minor,total_minor,currency,discount_breakdown,idempotency_key,checkout_group,loyalty_tier_snapshot,
          recipient_username,recipient_roblox_id,recipient_display_name,recipient_avatar_url,recipient_profile_url,experience_snapshot,estimated_price,confirmed_final_price)
        VALUES(?,?,?,?,'awaiting_payment',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL)`)
        .bind(orderId, ref, shop.id, user.id, q.subtotal, q.discount, q.total, p.currency, JSON.stringify(q.breakdown), input.idempotencyKey, input.checkoutGroup, q.tierName,
          r.snapshot.username, r.snapshot.robloxId, r.snapshot.displayName, r.snapshot.avatarUrl, profileUrl,
          p.experienceSnapshot ? JSON.stringify(p.experienceSnapshot) : null, p.estimatedPriceMinor),
      ...p.lines.map(l => env.DB.prepare("INSERT INTO order_items(id,order_id,product_id,product_name_snapshot,unit_price_minor,quantity,line_total_minor) VALUES(?,?,NULL,?,?,?,?)").bind(id("itm_"), orderId, l.name, l.unitPriceMinor, l.quantity, l.lineTotalMinor)),
      env.DB.prepare("INSERT INTO order_service_details(order_id,service_type,selection_snapshot,requires_price_confirmation,recipient_verification,tier_id,stock_reserved) VALUES(?,?,?,?,?,?,?)")
        .bind(orderId, p.service, selectionJson, p.requiresPriceConfirmation ? 1 : 0, r.verification, p.tierId, p.reserveTierStock ? 1 : 0),
    ]);
  } catch {
    await giveBack();
    if (q.promo?.ok) await Promos.releaseRedemption(env, orderId);
    const raced = await env.DB.prepare("SELECT id FROM orders WHERE customer_account_id=? AND idempotency_key=?").bind(user.id, input.idempotencyKey).first<{ id: string }>();
    if (raced) return orderResponse(env, raced.id, shop, true);
    return error("Could not place the order. Please try again.", 500);
  }
  await audit(env, user.id, "order.create_service", "order", orderId, "success", { reference: ref, service: p.service, verification: r.verification });   // never the username
  return orderResponse(env, orderId, shop, false, r.notice, 201);
}
