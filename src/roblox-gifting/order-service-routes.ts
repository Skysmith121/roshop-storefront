import type { AuthUser, Env } from "../types";
import { error } from "../security";
import { previewServiceOrder } from "./service-discounts";
import { createServiceOrder } from "./checkout-create";
import { orderServiceView } from "./order-private-view";
import { confirmFinalPrice } from "./staff-final-price";
import { updateOrderStatusWithHooks } from "./order-close-hook";
import { uploadPaymentProofWithGate } from "./payment-proof-gate";
import { uploadDeliveryProof, viewDeliveryProof } from "./order-delivery-proof";

/**
 * Phase 3 router. Same style as the Phase 1 and 2 routers: returns null when the request is not one of its routes, so the existing router carries on.
 * All routes need a signed-in user; the same-origin check for POST already runs in route() before authed() is reached.
 *
 *   POST /api/orders/service                 checkout for Robux via Plus / In-Game Gifting (recipient check, price lock, stock, immutable snapshot)
 *   GET  /api/orders/:id/service             private order detail: frozen recipient avatar / name / profile link, experience, selection, pricing (buyer + shop staff only)
 *   POST /api/orders/:id/final-price         staff set the confirmed final price of an In-Game Gifting order (once)
 *   POST /api/orders/:id/status              the existing status change, now with the price gate and the immediate proof purge on completed / cancelled / rejected
 *   POST /api/orders/:id/delivery-proof      staff attach a delivery proof
 *   GET  /api/delivery-proofs/:proofId       view a delivery proof
 *   POST /api/payment-proofs                 the existing upload, now refused while the shop's final price is still pending
 *
 * SWITCHING IT ON (nothing is reachable until these are done, in this order):
 *   1. Run phase3-delta.sql once in Cloudflare > D1 > storefront-db > Console.
 *   2. In src/index.ts add the import
 *        import { handleOrderServiceRoute } from "./roblox-gifting/order-service-routes";
 *        import { sweepClosedOrderProofs } from "./roblox-gifting/order-proof-purge";
 *   3. In authed(), right after the line that calls handleCustomerRobloxRoute, add (this must sit ABOVE the "/* orders *\/" block so it answers first)
 *        { const r = await handleOrderServiceRoute(request, env, user, method, seg); if (r) return r; }
 *   4. In scheduled(), add sweepClosedOrderProofs(env) to the Promise.all([...]) list.
 *   Phase 2's two router lines (handleShopServicesPublicRoute / handleShopServicesOwnerRoute) must also be in, so customers can see the services.
 */
export async function handleOrderServiceRoute(request: Request, env: Env, user: AuthUser, method: string, seg: string[]): Promise<Response | null> {
  if (seg[0] !== "api") return null;
  const n = seg.length;

  if (seg[1] === "orders") {
    if (n === 3 && seg[2] === "service") return method === "POST" ? createServiceOrder(request, env, user) : error("Method not allowed.", 405);
    if (n === 4 && seg[2] === "service" && seg[3] === "preview") return method === "POST" ? previewServiceOrder(request, env, user) : error("Method not allowed.", 405);
    if (n === 4 && seg[3] === "service") return method === "GET" ? orderServiceView(env, user, seg[2]) : error("Method not allowed.", 405);
    if (n === 4 && seg[3] === "final-price") return method === "POST" ? confirmFinalPrice(request, env, user, seg[2]) : error("Method not allowed.", 405);
    if (n === 4 && seg[3] === "delivery-proof") return method === "POST" ? uploadDeliveryProof(request, env, user, seg[2]) : error("Method not allowed.", 405);
    if (n === 4 && seg[3] === "status" && method === "POST") return updateOrderStatusWithHooks(request, env, user, seg[2]);
    return null;
  }
  if (seg[1] === "delivery-proofs" && n === 3) return method === "GET" ? viewDeliveryProof(env, user, seg[2]) : error("Method not allowed.", 405);
  if (seg[1] === "payment-proofs" && n === 2 && method === "POST") return uploadPaymentProofWithGate(request, env, user);
  return null;
}
