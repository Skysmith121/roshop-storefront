import type { Env, AuthUser } from "./types";
import { json, error, id, makeRef, audit, readJson, rateLimit, activeBucket } from "./security";
import { proofType } from "./images";
import { computeQuote, recomputeLoyalty } from "./loyalty";
import { shopAccess, hasPermission, isStaffOf } from "./staff";
import * as Promos from "./promos";
import { qrInfo, qrInfoByShopUid, type QrInfo } from "./paymentQr";
import { pushOrderSession } from "./order-session";

/** Applies an optional promo code AFTER the existing shop discount and loyalty benefit (neither is recalculated). Returns the adjusted quote plus the promo outcome. */
async function withPromo<Q extends { subtotal: number; discount: number; total: number; breakdown: { type: string; label: string; amountMinor: number; scope?: string; code?: string }[] }>(env: Env, shopId: string, customerId: string, q: Q, rawCode: unknown): Promise<{ q: Q; promo: Promos.PromoResult | null }> {
  if (typeof rawCode !== "string" || !rawCode.trim()) return { q, promo: null };
  const r = await Promos.evaluate(env, { shopId, customerId, rawCode, subtotal: q.subtotal, remaining: q.total });
  if (!r.ok) return { q, promo: r };
  const adjusted = { ...q, discount: q.discount + r.saving, total: q.total - r.saving, breakdown: [...q.breakdown, { type: "promo", scope: r.scope, code: r.code, label: `Code ${r.code}`, amountMinor: r.saving }] };
  return { q: adjusted as Q, promo: r };
}

/** Allowed order status transitions. Completed orders can only be refunded; closed orders never reopen. */
const NEXT: Record<string, string[]> = {
  pending: ["processing", "cancelled", "rejected"],
  awaiting_payment: ["processing", "cancelled", "rejected"],
  payment_review: ["processing", "cancelled", "rejected"],
  processing: ["completed", "cancelled", "rejected"],
  completed: ["refunded"],
  cancelled: [], rejected: [], refunded: []
};
const CUSTOMER_CANCELLABLE = ["pending", "awaiting_payment", "payment_review"];
const PRE_COMPLETION = ["pending", "awaiting_payment", "payment_review", "processing"];

async function loadShopForOrder(env: Env, shopId: unknown) {
  if (typeof shopId !== "string") return null;
  // A shop closed and hidden by its owner takes no orders, even from a stale cart or a direct API call.
  return env.DB.prepare("SELECT s.id,s.owner_account_id,s.accepting_orders,s.payment_instructions FROM shops s JOIN profiles p ON p.uid=s.uid WHERE s.id=? AND s.status='active' AND p.visibility='public'").bind(shopId).first<any>();
}

export async function previewOrder(request: Request, env: Env, user: AuthUser) {
  const b = await readJson(request);
  const shop = await loadShopForOrder(env, b?.shopId);
  if (!shop) return error("Shop unavailable.", 404);
  const base = await computeQuote(env, shop.id, user.id, b.items);
  if ("error" in base) return error(base.error as string, 409);
  const { q, promo } = await withPromo(env, shop.id, user.id, base, b.promoCode);
  return json({ subtotalMinor: q.subtotal, discountMinor: q.discount, totalMinor: q.total, breakdown: q.breakdown, currency: "PHP", acceptingOrders: !!shop.accepting_orders,
    ...(promo ? { promo: promo.ok ? { valid: true, code: promo.code, scope: promo.scope, label: promo.label, savingMinor: promo.saving } : { valid: false, message: promo.message } } : {}) });
}

const KEY = /^[A-Za-z0-9_-]{8,80}$/;
function orderOut(o: any, paymentInstructions: string, replayed = false, paymentQr: QrInfo | null = null) {
  return { ok: true, replayed, orderId: o.id, reference: o.reference, subtotalMinor: o.subtotal_minor, discountMinor: o.discount_minor, totalMinor: o.total_minor, breakdown: JSON.parse(o.discount_breakdown || "[]"), currency: "PHP", status: o.status, paymentInstructions, paymentQr };
}

/**
 * One shop per order. A multi-shop cart is split by the client into one call per shop (sharing a checkoutGroup).
 * Safeguards: the Worker recomputes everything; a client total that differs is rejected with the new quote (reconfirmation);
 * an idempotency key makes retries and double-clicks return the same order instead of creating another.
 */
export async function createOrder(request: Request, env: Env, user: AuthUser) {
  const b = await readJson(request);
  const shop = await loadShopForOrder(env, b?.shopId);
  if (!shop) return error("Shop unavailable.", 404);
  const key = typeof b.idempotencyKey === "string" && KEY.test(b.idempotencyKey) ? b.idempotencyKey : null;
  const group = typeof b.checkoutGroup === "string" && KEY.test(b.checkoutGroup) ? b.checkoutGroup : null;
  if (!key) return error("Missing checkout key. Please refresh and try again.");
  const prior = await env.DB.prepare("SELECT * FROM orders WHERE customer_account_id=? AND idempotency_key=?").bind(user.id, key).first<any>();
  if (prior) return prior.shop_id === shop.id ? json(orderOut(prior, shop.payment_instructions, true, await qrInfo(env, shop.id))) : error("This checkout key was already used.", 409);
  if (!shop.accepting_orders) return error("This shop is not accepting orders right now.", 409);
  if (shop.owner_account_id === user.id) return error("You cannot place orders in your own shop.", 403);
  if (await isStaffOf(env, user.id, shop.id)) return error("You cannot place orders in a shop you work for.", 403);
  if (!await rateLimit(env, "order:" + user.id, 30, 3600)) return error("Too many orders. Try again later.", 429);
  const base = await computeQuote(env, shop.id, user.id, b.items);
  if ("error" in base) return error(base.error as string, 409);
  const { q, promo } = await withPromo(env, shop.id, user.id, base, b.promoCode);
  if (promo && !promo.ok) return json({ error: promo.message, code: "PROMO_INVALID" }, 409);
  if (Number.isSafeInteger(b.expectedTotalMinor) && b.expectedTotalMinor !== q.total)
    return json({ error: "The price changed. Please review the updated total and confirm again.", code: "TOTAL_CHANGED", quote: { subtotalMinor: q.subtotal, discountMinor: q.discount, totalMinor: q.total, breakdown: q.breakdown } }, 409);
  const lines = q.lines!;

  // Reserve stock with conditional updates so two buyers can never oversell the last unit.
  const reserved: { productId: string; qty: number }[] = [];
  const release = () => env.DB.batch(reserved.map(r => env.DB.prepare("UPDATE products SET stock=stock+? WHERE id=? AND stock IS NOT NULL").bind(r.qty, r.productId)));
  for (const l of lines) {
    if (l.stock === null) continue;
    const r = await env.DB.prepare("UPDATE products SET stock=stock-? WHERE id=? AND shop_id=? AND stock IS NOT NULL AND stock>=?").bind(l.quantity, l.productId, shop.id, l.quantity).run();
    if (!r.meta.changes) { if (reserved.length) await release(); return error(`Not enough stock for ${l.name}.`, 409); }
    reserved.push({ productId: l.productId, qty: l.quantity });
  }
  const orderId = id("ord_"), ref = makeRef("SF-");
  // The code's limits are re-checked atomically here; if another buyer just used the last redemption, nothing is created and stock is returned.
  if (promo?.ok) {
    let promoReserved: boolean;
    try {
      promoReserved = await Promos.reserveRedemption(env, { promoId: promo.promoId, orderId, customerId: user.id, shopId: shop.id, saving: promo.saving });
    } catch (e) {
      if (reserved.length) await release();
      throw e;
    }
    if (!promoReserved) {
      if (reserved.length) await release();
      return json({ error: "That promo code is no longer available.", code: "PROMO_INVALID" }, 409);
    }
  }
  try {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO orders(id,reference,shop_id,customer_account_id,status,subtotal_minor,discount_minor,total_minor,discount_breakdown,idempotency_key,checkout_group,loyalty_tier_snapshot) VALUES(?,?,?,?,'awaiting_payment',?,?,?,?,?,?,?)")
        .bind(orderId, ref, shop.id, user.id, q.subtotal, q.discount, q.total, JSON.stringify(q.breakdown), key, group, q.tierName),
      ...lines.map(l => env.DB.prepare("INSERT INTO order_items(id,order_id,product_id,product_name_snapshot,unit_price_minor,quantity,line_total_minor) VALUES(?,?,?,?,?,?,?)").bind(id("itm_"), orderId, l.productId, l.name, l.unitPrice, l.quantity, l.lineTotal))
    ]);
  } catch {
    if (reserved.length) await release();
    if (promo?.ok) await Promos.releaseRedemption(env, orderId);
    const raced = await env.DB.prepare("SELECT * FROM orders WHERE customer_account_id=? AND idempotency_key=?").bind(user.id, key).first<any>();
    if (raced) return json(orderOut(raced, shop.payment_instructions, true, await qrInfo(env, shop.id)));
    return error("Could not place the order. Please try again.", 500);
  }
  await audit(env, user.id, "order.create", "order", orderId, "success", { reference: ref });
  const created = await env.DB.prepare("SELECT * FROM orders WHERE id=?").bind(orderId).first<any>();
  return json(orderOut(created, shop.payment_instructions, false, await qrInfo(env, shop.id)), 201);
}

const ORDER_COLS = "o.id,o.reference,o.status,o.payment_status,o.subtotal_minor,o.discount_minor,o.total_minor,o.currency,o.discount_breakdown,o.created_at,o.completed_at";
export async function myOrders(env: Env, user: AuthUser) {
  const rows = await env.DB.prepare(`SELECT ${ORDER_COLS},s.name AS shop_name,s.uid AS shop_uid,s.payment_instructions,s.proof_required FROM orders o JOIN shops s ON s.id=o.shop_id WHERE o.customer_account_id=? ORDER BY o.created_at DESC LIMIT 100`).bind(user.id).all();
  // Orders still waiting for payment carry the shop's optional QR info (version + type only; the image is fetched only when the customer opens it).
  const list = rows.results as any[], qr = await qrInfoByShopUid(env, [...new Set(list.filter(o => ["pending", "awaiting_payment", "payment_review"].includes(o.status)).map(o => o.shop_uid as string))]);
  return json({ orders: list.map(o => ({ ...o, payment_qr: qr[o.shop_uid] ?? null })), proofsEnabled: !!await activeBucket(env, "proofs") });
}
export async function shopOrders(env: Env, user: AuthUser, shopId: string) {
  if (!await shopAccess(env, user, shopId, "orders_view")) return error("Shop not found.", 404);
  const rows = await env.DB.prepare(`SELECT ${ORDER_COLS},a.username AS customer_username FROM orders o JOIN accounts a ON a.id=o.customer_account_id WHERE o.shop_id=? ORDER BY o.created_at DESC LIMIT 200`).bind(shopId).all();
  return json({ orders: rows.results });
}
/* ---------- shop owner data export (generated on demand from existing rows; nothing is stored or logged) ---------- */
const EXPORT_MAX = 5000;
/** CSV cell: quoted when needed, and text that a spreadsheet could run as a formula is neutralised with a leading apostrophe. */
function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  let t = String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(t)) t = "'" + t;
  return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
}
const peso = (minor: unknown) => ((Number(minor) || 0) / 100).toFixed(2);
/**
 * GET /api/shops/:id/export?type=orders|customers&format=csv|json
 * Owner of THIS shop only (staff are not included: a bulk export is an owner decision).
 * Operational fields only: no payment proofs or their links, no payment instructions, no QR, no customer contact or account details beyond the username the owner already sees.
 */
export async function exportShopData(env: Env, user: AuthUser, shopId: string, url: URL) {
  const access = await shopAccess(env, user, shopId);
  if (!access || !access.isOwner) return error("Shop not found.", 404);
  const type = url.searchParams.get("type"), format = url.searchParams.get("format") ?? "csv";
  if (type !== "orders" && type !== "customers") return error("Choose what to export: orders or customers.");
  if (format !== "csv" && format !== "json") return error("Choose a format: CSV or JSON.");
  if (!await rateLimit(env, "export:" + user.id, 10, 3600)) return error("Too many exports. Try again later.", 429);

  let columns: string[], rows: Record<string, unknown>[], truncated: boolean;
  if (type === "orders") {
    const res = (await env.DB.prepare(`SELECT o.reference,o.status,o.payment_status,o.subtotal_minor,o.discount_minor,o.total_minor,o.currency,o.created_at,o.completed_at,a.username AS customer_username,
        (SELECT GROUP_CONCAT(i.product_name_snapshot || ' x' || i.quantity, '; ') FROM order_items i WHERE i.order_id=o.id) AS items
      FROM orders o JOIN accounts a ON a.id=o.customer_account_id WHERE o.shop_id=? ORDER BY o.created_at DESC LIMIT ?`).bind(shopId, EXPORT_MAX + 1).all<any>()).results;
    columns = ["reference", "status", "payment_status", "customer_username", "items", "subtotal", "discount", "total", "currency", "placed_at", "completed_at"];
    rows = res.slice(0, EXPORT_MAX).map(o => ({ reference: o.reference, status: o.status, payment_status: o.payment_status, customer_username: o.customer_username, items: o.items ?? "",
      subtotal: peso(o.subtotal_minor), discount: peso(o.discount_minor), total: peso(o.total_minor), currency: o.currency, placed_at: o.created_at, completed_at: o.completed_at ?? "" }));
    truncated = res.length > EXPORT_MAX;
  } else {
    const res = (await env.DB.prepare(`SELECT a.username,COUNT(*) AS orders_total,SUM(CASE WHEN o.status='completed' THEN 1 ELSE 0 END) AS completed,
        COALESCE(SUM(CASE WHEN o.status='completed' THEN o.total_minor ELSE 0 END),0) AS spend,MIN(o.created_at) AS first_order,MAX(o.created_at) AS last_order
      FROM orders o JOIN accounts a ON a.id=o.customer_account_id WHERE o.shop_id=? GROUP BY a.id ORDER BY last_order DESC LIMIT ?`).bind(shopId, EXPORT_MAX + 1).all<any>()).results;
    columns = ["username", "orders_total", "orders_completed", "completed_spend", "first_order_at", "last_order_at"];
    rows = res.slice(0, EXPORT_MAX).map(c => ({ username: c.username, orders_total: c.orders_total, orders_completed: c.completed, completed_spend: peso(c.spend), first_order_at: c.first_order, last_order_at: c.last_order }));
    truncated = res.length > EXPORT_MAX;
  }
  if (!rows.length) return error(type === "orders" ? "There are no orders to export yet." : "There are no customers to export yet.", 409);

  const day = new Date().toISOString().slice(0, 10), name = `roshop-${access.uid}-${type}-${day}.${format}`;
  const headers: Record<string, string> = { "cache-control": "no-store", "content-disposition": `attachment; filename="${name}"`, "x-content-type-options": "nosniff", "access-control-expose-headers": "x-export-truncated, content-disposition" };
  if (truncated) headers["x-export-truncated"] = "1";
  if (format === "json") return new Response(JSON.stringify({ shop: access.uid, type, exportedAt: new Date().toISOString(), count: rows.length, rows }, null, 2), { headers: { ...headers, "content-type": "application/json; charset=utf-8" } });
  const csv = "\uFEFF" + [columns.join(","), ...rows.map(r => columns.map(c => csvCell(r[c])).join(","))].join("\r\n") + "\r\n";
  return new Response(csv, { headers: { ...headers, "content-type": "text/csv; charset=utf-8" } });
}
export async function orderItems(env: Env, user: AuthUser, orderId: string) {
  const o = await env.DB.prepare("SELECT o.customer_account_id,o.shop_id,s.owner_account_id FROM orders o JOIN shops s ON s.id=o.shop_id WHERE o.id=?").bind(orderId).first<any>();
  if (!o || (o.customer_account_id !== user.id && o.owner_account_id !== user.id && !await hasPermission(env, user.id, o.shop_id, "orders_view"))) return error("Order not found.", 404);
  const rows = await env.DB.prepare("SELECT product_name_snapshot AS name,unit_price_minor,quantity,line_total_minor FROM order_items WHERE order_id=?").bind(orderId).all();
  return json({ items: rows.results });
}

export async function updateOrderStatus(request: Request, env: Env, user: AuthUser, orderId: string) {
  const b = await readJson(request);
  if (!b || typeof b.status !== "string") return error("Invalid order status.");
  const order = await env.DB.prepare("SELECT o.*,s.owner_account_id,s.proof_required,s.status AS shop_status FROM orders o JOIN shops s ON s.id=o.shop_id WHERE o.id=?").bind(orderId).first<any>();
  const isOwnerOfShop = !!order && order.owner_account_id === user.id, isBuyer = !!order && order.customer_account_id === user.id;
  // Staff act for the shop only with the matching permission, never on their own purchases, and refunds need their own permission.
  const staffOk = !!order && !isOwnerOfShop && !isBuyer && order.shop_status === "active" && await hasPermission(env, user.id, order.shop_id, b.status === "refunded" ? "orders_refund" : "orders_update");
  const isShop = isOwnerOfShop || staffOk;
  if (!order || (!isShop && !isBuyer)) return error("Order not found.", 404);
  if (!(NEXT[order.status] ?? []).includes(b.status)) return error(`An order that is ${order.status.replace("_", " ")} cannot be changed to ${b.status}.`, 409);

  /* Dual confirmation. An order closes as completed only when BOTH the shop marked it delivered (ownerCompleted) and the buyer confirmed
     receipt (buyerReceived). Stored in existing columns: while the order is processing, completed_at set = the shop marked it delivered;
     status 'completed' = the buyer confirmed after that. Nothing closes it on a timer. */
  if (b.status === "completed") {
    const ownerCompleted = !!order.completed_at;
    if (isShop) {
      if (ownerCompleted) return error("Already marked delivered. Waiting for the buyer to confirm they received it.", 409);
      const mark = await env.DB.prepare("UPDATE orders SET completed_at=datetime('now'),updated_at=datetime('now') WHERE id=? AND status='processing' AND completed_at IS NULL").bind(orderId).run();
      if (!mark.meta.changes) return error("This order was just updated. Refresh and try again.", 409);
      await audit(env, user.id, "order.owner_delivered", "order", orderId, "success", staffOk ? { shopId: order.shop_id, staff: 1 } : {});
      return json({ ok: true, status: "processing", ownerCompleted: true, buyerReceived: false });
    }
    if (!ownerCompleted) return error("The shop has not marked this order delivered yet.", 409);
    // The buyer's "Order received": both confirmations are now in, so the order closes as completed below.
  } else if (!isShop && !(b.status === "cancelled" && CUSTOMER_CANCELLABLE.includes(order.status))) return error("You can only cancel an order that has not been paid.", 403);

  // When the shop requires proof (only possible while R2 is enabled), payment cannot be confirmed before a proof was submitted.
  if (b.status === "processing" && order.proof_required && order.status !== "payment_review" && await activeBucket(env, "proofs"))
    return error("This shop requires payment proof. Wait for the customer to submit it.", 409);
  const paymentStatus = b.status === "processing" ? "approved" : b.status === "refunded" ? "refunded" : b.status === "rejected" && order.payment_status !== "approved" ? "rejected" : order.payment_status;
  const upd = await env.DB.prepare(`UPDATE orders SET status=?,payment_status=?,completed_at=CASE WHEN ?1='completed' THEN datetime('now') WHEN ?1 IN ('cancelled','rejected') THEN NULL ELSE completed_at END,updated_at=datetime('now') WHERE id=? AND status=?`)
    .bind(b.status, paymentStatus, orderId, order.status).run();
  if (!upd.meta.changes) return error("This order was just updated. Refresh and try again.", 409);

  // Return reserved stock when an unfinished order is cancelled/rejected.
  if (["cancelled", "rejected"].includes(b.status) && PRE_COMPLETION.includes(order.status)) {
    const items = (await env.DB.prepare("SELECT product_id,quantity FROM order_items WHERE order_id=? AND product_id IS NOT NULL").bind(orderId).all<any>()).results;
    if (items.length) await env.DB.batch(items.map(i => env.DB.prepare("UPDATE products SET stock=stock+? WHERE id=? AND stock IS NOT NULL").bind(i.quantity, i.product_id)));
  }
  // Loyalty only counts completed orders; recompute on completion and on refund of a completed order.
  if (b.status === "completed" || b.status === "refunded") await recomputeLoyalty(env, order.shop_id, order.customer_account_id);
  await queueProofDeletion(env, orderId, b.status);
  if (b.status === "completed") await deleteProofsNow(env, orderId);
  if (["cancelled", "rejected"].includes(b.status)) await Promos.releaseRedemption(env, orderId);   // a promo code use is given back with the stock
  await audit(env, user.id, "order.status_update", "order", orderId, "success", staffOk ? { from: order.status, to: b.status, shopId: order.shop_id, staff: 1 } : { from: order.status, to: b.status });
  return json({ ok: true, status: b.status, ...(b.status === "completed" ? { ownerCompleted: true, buyerReceived: true } : {}) });
}

/**
 * Payment-proof retention policy:
 *  - Completed: delete immediately (queued; scheduled worker retries until R2 confirms).
 *  - Cancelled / Rejected / Refunded: keep 30 days for dispute and bookkeeping, then delete.
 *  - Disputed (an open dispute support request on the order): proof deletion is HELD until the dispute is resolved or closed.
 *    Completed orders are never held: the proof is deleted regardless.
 */
async function queueProofDeletion(env: Env, orderId: string, status: string) {
  const delay = status === "completed" ? "+0 seconds" : ["cancelled", "rejected", "refunded"].includes(status) ? "+30 days" : null;
  if (!delay) return;
  const proofs = (await env.DB.prepare("SELECT id,object_key FROM payment_proofs WHERE order_id=? AND deletion_status IN ('active','failed')").bind(orderId).all<any>()).results;
  if (!proofs.length) return;
  await env.DB.batch(proofs.flatMap(p => [
    env.DB.prepare("UPDATE payment_proofs SET deletion_status='pending_deletion' WHERE id=?").bind(p.id),
    env.DB.prepare("INSERT OR IGNORE INTO proof_deletion_jobs(id,proof_id,object_key,next_attempt_at) VALUES(?,?,?,datetime('now',?))").bind(id("del_"), p.id, p.object_key, delay)
  ]));
}

/** Completed orders: delete proof objects right away; anything that fails stays queued and is retried by the scheduled worker. */
async function deleteProofsNow(env: Env, orderId: string) {
  if (!env.PAYMENT_PROOFS) return;
  const proofs = (await env.DB.prepare("SELECT id,object_key FROM payment_proofs WHERE order_id=? AND deletion_status<>'deleted'").bind(orderId).all<any>()).results;
  for (const p of proofs) {
    try {
      await env.PAYMENT_PROOFS.delete(p.object_key);
      await env.DB.batch([
        env.DB.prepare("UPDATE payment_proofs SET deletion_status='deleted',deleted_at=datetime('now') WHERE id=?").bind(p.id),
        env.DB.prepare("DELETE FROM proof_deletion_jobs WHERE proof_id=?").bind(p.id)
      ]);
    } catch { /* stays queued; retried by the cron job */ }
  }
}

/* ---------- payment proofs (private; inactive until the Platform Owner enables R2) ---------- */
export async function uploadPaymentProof(request: Request, env: Env, user: AuthUser) {
  const bucket = await activeBucket(env, "proofs");
  if (!bucket) return error("Payment-proof uploads are not available yet.", 503);
  if (!await rateLimit(env, "proof:" + user.id, 20, 3600)) return error("Too many uploads. Try again later.", 429);
  let form: FormData; try { form = await request.formData(); } catch { return error("Invalid upload."); }
  const orderId = String(form.get("orderId") || ""), file = form.get("file");
  if (!(file instanceof File) || file.size < 1 || file.size > 3 * 1024 * 1024) return error("Invalid file or file exceeds 3 MB.");
  const order = await env.DB.prepare("SELECT id,status FROM orders WHERE id=? AND customer_account_id=?").bind(orderId, user.id).first<any>();
  if (!order || !["awaiting_payment", "payment_review"].includes(order.status)) return error("Order not available for proof submission.", 404);
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM payment_proofs WHERE order_id=? AND deletion_status='active'").bind(orderId).first<{ n: number }>();
  if ((count?.n ?? 0) >= 3) return error("You can submit up to 3 proofs per order.", 409);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = proofType(bytes);                         // decided from the file content, not the declared type
  if (!mime) return error("Only JPEG, PNG, WebP or PDF files are accepted.");
  const key = `payment-proofs/${orderId}/${crypto.randomUUID()}`;   // unguessable; only reachable through the authorized endpoint
  await bucket.put(key, bytes, { httpMetadata: { contentType: mime } });
  const proofId = id("prf_");
  try {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO payment_proofs(id,order_id,uploaded_by_account_id,object_key,mime_type,size_bytes) VALUES(?,?,?,?,?,?)").bind(proofId, orderId, user.id, key, mime, bytes.length),
      env.DB.prepare("UPDATE orders SET status='payment_review',payment_status='submitted',updated_at=datetime('now') WHERE id=?").bind(orderId)
    ]);
  } catch { await bucket.delete(key).catch(() => {}); return error("Could not save the proof. Please try again.", 500); }
  await audit(env, user.id, "payment_proof.submit", "order", orderId, "success", { proofId });
  await pushOrderSession(env, orderId);   // the shop sees the new proof live in the order session
  return json({ ok: true, proofId }, 201);
}
export async function listProofs(env: Env, user: AuthUser, orderId: string) {
  const o = await env.DB.prepare("SELECT o.customer_account_id,o.shop_id,s.owner_account_id FROM orders o JOIN shops s ON s.id=o.shop_id WHERE o.id=?").bind(orderId).first<any>();
  if (!o || (o.customer_account_id !== user.id && o.owner_account_id !== user.id && user.role !== "platform_owner" && !await hasPermission(env, user.id, o.shop_id, "orders_view"))) return error("Order not found.", 404);
  const rows = await env.DB.prepare("SELECT id,mime_type,size_bytes,created_at FROM payment_proofs WHERE order_id=? AND deletion_status='active' ORDER BY created_at").bind(orderId).all();
  return json({ proofs: rows.results });
}
export async function viewPaymentProof(env: Env, user: AuthUser, proofId: string) {
  if (!env.PAYMENT_PROOFS) return error("Proof storage unavailable.", 503);
  const proof = await env.DB.prepare(`SELECT p.*,o.customer_account_id,o.shop_id,s.owner_account_id FROM payment_proofs p JOIN orders o ON o.id=p.order_id JOIN shops s ON s.id=o.shop_id WHERE p.id=?`).bind(proofId).first<any>();
  // Allowed viewers: the submitting buyer, the shop owner, active staff holding orders_view, and the Platform Owner. Everyone else gets the same 404.
  if (!proof || (proof.customer_account_id !== user.id && proof.owner_account_id !== user.id && user.role !== "platform_owner" && !await hasPermission(env, user.id, proof.shop_id, "orders_view")) || proof.deletion_status !== "active") return error("Proof not found.", 404);
  const obj = await env.PAYMENT_PROOFS.get(proof.object_key);
  if (!obj) return error("Proof not found.", 404);
  return new Response(obj.body, { headers: { "content-type": proof.mime_type, "cache-control": "private, no-store", "x-content-type-options": "nosniff", "content-disposition": "inline", "content-security-policy": "default-src 'none'; sandbox" } });
}
