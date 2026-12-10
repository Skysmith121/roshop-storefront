import type { AuthUser, Env } from "../types";
import { json, error } from "../security";
import { loadOrder, parseJson, viewerRole } from "./order-access";

/**
 * GET /api/orders/:id/service  (signed in; the buyer and the shop's owner / staff with orders_view only)
 * The frozen recipient (avatar, display name, profile link), the frozen experience, what was chosen, and the pricing state.
 * It reads only the order's own snapshot columns, so it shows what was true at checkout even if the shop or the Roblox profile changed since.
 * Nothing in here is ever returned by a public or marketplace endpoint.
 */
export async function orderServiceView(env: Env, user: AuthUser, orderId: string): Promise<Response> {
  const base = await loadOrder(env, orderId);
  if (!base || !await viewerRole(env, user, base)) return error("Order not found.", 404);
  const o = await env.DB.prepare(`SELECT o.id,o.reference,o.status,o.currency,o.total_minor,o.estimated_price,o.confirmed_final_price,
      o.recipient_username,o.recipient_roblox_id,o.recipient_display_name,o.recipient_avatar_url,o.recipient_profile_url,o.experience_snapshot,
      d.service_type,d.selection_snapshot,d.requires_price_confirmation,d.recipient_verification,d.price_confirmed_at
    FROM orders o JOIN order_service_details d ON d.order_id=o.id WHERE o.id=?`).bind(orderId).first<any>();
  if (!o) return error("Order not found.", 404);
  const proofs = (await env.DB.prepare("SELECT id,mime_type,size_bytes,created_at FROM order_delivery_proofs WHERE order_id=? ORDER BY created_at").bind(orderId).all<any>()).results;
  return json({
    orderId: o.id, reference: o.reference, status: o.status, service: o.service_type,
    recipient: {
      username: o.recipient_username, robloxId: o.recipient_roblox_id, displayName: o.recipient_display_name,
      avatarUrl: o.recipient_avatar_url, profileUrl: o.recipient_profile_url, verification: o.recipient_verification,
    },
    experience: parseJson(o.experience_snapshot),
    selection: parseJson(o.selection_snapshot),
    pricing: {
      currency: o.currency, totalMinor: o.total_minor, estimatedMinor: o.estimated_price, confirmedFinalMinor: o.confirmed_final_price,
      requiresStaffConfirmation: !!o.requires_price_confirmation, awaitingConfirmation: !!o.requires_price_confirmation && o.confirmed_final_price === null,
      confirmedAt: o.price_confirmed_at,
    },
    deliveryProofs: proofs.map(p => ({ id: p.id, mimeType: p.mime_type, sizeBytes: p.size_bytes, createdAt: p.created_at })),
  });
}
