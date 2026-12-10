import type { AuthUser, Env } from "../types";
import { error } from "../security";
import { uploadPaymentProof } from "../orders";

/**
 * POST /api/payment-proofs, wrapped. While an In-Game Gifting order is still waiting for the shop's final price, the customer cannot submit
 * payment proof yet (they would be paying an amount that may change). Every other upload goes straight to the existing uploadPaymentProof.
 */
export async function uploadPaymentProofWithGate(request: Request, env: Env, user: AuthUser): Promise<Response> {
  let orderId = "";
  try { orderId = String((await request.clone().formData()).get("orderId") || ""); } catch { /* the existing handler answers "Invalid upload." */ }
  if (orderId) {
    const waiting = await env.DB.prepare(`SELECT 1 AS x FROM orders o JOIN order_service_details d ON d.order_id=o.id
      WHERE o.id=? AND o.customer_account_id=? AND d.requires_price_confirmation=1 AND o.confirmed_final_price IS NULL`).bind(orderId, user.id).first();
    if (waiting) return error("The shop has not confirmed the final price yet. You can send your payment proof once it has.", 409);
  }
  return uploadPaymentProof(request, env, user);
}
