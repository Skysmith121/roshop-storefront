import type { AuthUser, Env } from "../types";
import { json, error, id, audit, rateLimit, activeBucket } from "../security";
import { proofType } from "../images";
import { canActForShop, loadOrder, viewerRole } from "./order-access";
import { SESSION_TTL_MS, deleteDeliveryProofs } from "../order-session";

/**
 * Delivery proof: a screenshot or PDF a staff member attaches to show an order was delivered. Private R2 objects in the same bucket as
 * payment proofs, deleted together with them the moment the order closes (order-proof-purge.ts).
 *
 *   POST /api/orders/:id/delivery-proof   multipart "file"   shop owner / staff with orders_update; only while the order is processing; up to 3, 3 MB each
 *   GET  /api/delivery-proofs/:proofId                       the buyer, the owner, staff with orders_view
 *
 * A delivery proof is valid for 1 hour after upload. The order's live-session Durable Object deletes it on its 1-hour alarm, and every read
 * here enforces the same limit: at or past created_at + 1 hour it is treated as removed and cleaned up from R2 and D1 on the spot.
 */
const MAX_BYTES = 3 * 1024 * 1024, MAX_PER_ORDER = 3;

export async function uploadDeliveryProof(request: Request, env: Env, user: AuthUser, orderId: string): Promise<Response> {
  const o = await loadOrder(env, orderId);
  if (!o || !await canActForShop(env, user, o, "orders_update")) return error("Order not found.", 404);
  const bucket = await activeBucket(env, "proofs");
  if (!bucket) return error("Proof uploads are not available yet.", 503);
  if (o.status !== "processing") return error("Delivery proof can only be added while the order is being processed.", 409);
  if (!await rateLimit(env, "delivery-proof:" + user.id, 30, 3600)) return error("Too many uploads. Try again later.", 429);
  let form: FormData; try { form = await request.formData(); } catch { return error("Invalid upload."); }
  const file = form.get("file");
  if (!(file instanceof File) || file.size < 1 || file.size > MAX_BYTES) return error("Invalid file or file exceeds 3 MB.");
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM order_delivery_proofs WHERE order_id=?").bind(orderId).first<{ n: number }>();
  if ((count?.n ?? 0) >= MAX_PER_ORDER) return error(`You can attach up to ${MAX_PER_ORDER} delivery proofs per order.`, 409);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = proofType(bytes);                                    // decided from the file content, not the declared type
  if (!mime) return error("Only JPEG, PNG, WebP or PDF files are accepted.");
  const key = `delivery-proofs/${orderId}/${crypto.randomUUID()}`;
  await bucket.put(key, bytes, { httpMetadata: { contentType: mime } });
  const proofId = id("dlv_");
  try {
    // The insert only happens while the order is still processing, so a proof can never attach to an order that closed a moment ago.
    const ins = await env.DB.prepare("INSERT INTO order_delivery_proofs(id,order_id,uploaded_by_account_id,object_key,mime_type,size_bytes) SELECT ?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM orders WHERE id=? AND status='processing')")
      .bind(proofId, orderId, user.id, key, mime, bytes.length, orderId).run();
    if (!ins.meta.changes) { await bucket.delete(key).catch(() => {}); return error("Delivery proof can only be added while the order is being processed.", 409); }
  } catch { await bucket.delete(key).catch(() => {}); return error("Could not save the proof. Please try again.", 500); }
  await audit(env, user.id, "delivery_proof.submit", "order", orderId, "success", { proofId });
  return json({ ok: true, proofId }, 201);
}

export async function viewDeliveryProof(env: Env, user: AuthUser, proofId: string): Promise<Response> {
  if (!env.PAYMENT_PROOFS) return error("Proof storage unavailable.", 503);
  const p = typeof proofId === "string" && proofId.length <= 64
    ? await env.DB.prepare("SELECT object_key,mime_type,order_id,created_at FROM order_delivery_proofs WHERE id=?").bind(proofId).first<any>() : null;
  const o = p ? await loadOrder(env, p.order_id) : null;
  if (!p || !o || !await viewerRole(env, user, o)) return error("Proof not found.", 404);
  const created = Date.parse(String(p.created_at || "").replace(" ", "T") + (/[zZ]$/.test(String(p.created_at || "")) ? "" : "Z"));
  if (!Number.isFinite(created) || Date.now() >= created + SESSION_TTL_MS) {
    await deleteDeliveryProofs(env, p.order_id, false);
    return error("This delivery proof has expired and was removed.", 410);
  }
  const obj = await env.PAYMENT_PROOFS.get(p.object_key);
  if (!obj) return error("Proof not found.", 404);
  return new Response(obj.body, { headers: { "content-type": p.mime_type, "cache-control": "private, no-store", "x-content-type-options": "nosniff", "content-disposition": "inline", "content-security-policy": "default-src 'none'; sandbox" } });
}
