import type { Env, AuthUser } from "./types";
import { json, error, id, audit, rateLimit, activeBucket } from "./security";
import { imageInfo } from "./images";

/* ================= Optional shop payment QR =================
   One image per shop, stored in the existing PAYMENT_PROOFS R2 bucket under payment-qr/<shopId>/<uuid>; D1 (shop_payment_qr) holds the key and a SHA-256.
   R2 discipline:
   - Upload writes to R2 ONLY when the image bytes actually changed (same SHA-256 => no R2 write and no D1 write).
   - Saving payment instructions / settings never touches the QR (separate endpoint, explicit button).
   - Reads use ETag + private caching, so a repeat view is answered with a 304 and no R2 read at all.
   - Nothing here polls or runs on a schedule. Orphaned objects reuse the existing object_cleanup retry queue. */

const QR_MAX_BYTES = 1024 * 1024;                 // 1 MB
const QR_MIN_PX = 100, QR_MAX_PX = 4096;
const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
/** Customers may fetch the QR only while their order is still waiting for payment (same moment the text instructions are shown). */
const OPEN_FOR_PAYMENT = ["pending", "awaiting_payment", "payment_review"];
const SETUP_MSG = "Payment QR is not set up in the database yet. Apply migrations/0008_payment_qr.sql in the D1 console, then try again.";

type Row = { object_key: string; mime_type: string; size_bytes: number; sha256: string; updated_at: string };
export type QrInfo = { v: string; mime: string };

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
const nowSql = () => new Date().toISOString().slice(0, 19).replace("T", " ");
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "shop";

async function row(env: Env, shopId: string) {
  return env.DB.prepare("SELECT object_key,mime_type,size_bytes,sha256,updated_at FROM shop_payment_qr WHERE shop_id=?").bind(shopId).first<Row>();
}
async function ownedShop(env: Env, user: AuthUser, shopId: string, write: boolean) {
  const s = await env.DB.prepare("SELECT id,name,status FROM shops WHERE id=? AND owner_account_id=?").bind(shopId, user.id).first<{ id: string; name: string; status: string }>();
  return !s || (write && s.status !== "active") ? null : s;
}
/** Queues the old object for deletion (R2 deletes are free) and tries once right away; the existing cron retries failures. */
async function dropObject(env: Env, key: string) {
  await env.DB.prepare("INSERT INTO object_cleanup(id,bucket,object_key) VALUES(?,?,?)").bind(id("clr_"), "proofs", key).run();
  try { await env.PAYMENT_PROOFS?.delete(key); await env.DB.prepare("DELETE FROM object_cleanup WHERE object_key=?").bind(key).run(); } catch { /* retried by processObjectCleanup */ }
}

/* ---------- lightweight lookups used by the order responses (never throw: a missing migration must not break ordering) ---------- */
export async function qrInfo(env: Env, shopId: string): Promise<QrInfo | null> {
  try { const r = await env.DB.prepare("SELECT updated_at,mime_type FROM shop_payment_qr WHERE shop_id=?").bind(shopId).first<any>(); return r ? { v: r.updated_at, mime: r.mime_type } : null; }
  catch { return null; }
}
export async function qrInfoByShopUid(env: Env, uids: string[]): Promise<Record<string, QrInfo>> {
  const out: Record<string, QrInfo> = {};
  if (!uids.length) return out;
  try {
    const rows = (await env.DB.prepare(`SELECT s.uid,q.updated_at,q.mime_type FROM shop_payment_qr q JOIN shops s ON s.id=q.shop_id WHERE s.uid IN (${uids.map(() => "?").join(",")})`).bind(...uids).all<any>()).results;
    for (const r of rows) out[r.uid] = { v: r.updated_at, mime: r.mime_type };
  } catch { /* table not created yet: no QR anywhere */ }
  return out;
}

/* ---------- serving ---------- */
async function serve(request: Request, env: Env, shopId: string, shopName: string) {
  let r: Row | null;
  try { r = await row(env, shopId); } catch { return error(SETUP_MSG, 503); }
  if (!r) return error("This shop has no payment QR.", 404);
  const download = new URL(request.url).searchParams.get("download") === "1";
  const etag = `"qr-${r.sha256.slice(0, 32)}"`;
  const headers: Record<string, string> = {
    etag, "cache-control": "private, max-age=86400", vary: "Cookie",
    "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox"
  };
  // Unchanged image the browser already holds: answer without touching R2.
  if (!download && (request.headers.get("if-none-match") || "").split(",").map(t => t.trim()).includes(etag)) return new Response(null, { status: 304, headers });
  const obj = await env.PAYMENT_PROOFS?.get(r.object_key);
  if (!obj) return error("The payment QR could not be loaded.", 404);
  headers["content-type"] = r.mime_type;
  headers["content-length"] = String(obj.size);
  headers["content-disposition"] = download ? `attachment; filename="${slug(shopName)}-payment-qr.${EXT[r.mime_type] ?? "png"}"` : "inline";
  return new Response(obj.body, { headers });
}

/** Customer: only their own order, only while it is waiting for payment. */
export async function orderQr(request: Request, env: Env, user: AuthUser, orderId: string) {
  const o = await env.DB.prepare("SELECT o.status,o.shop_id,s.name FROM orders o JOIN shops s ON s.id=o.shop_id WHERE o.id=? AND o.customer_account_id=?").bind(orderId, user.id).first<any>();
  if (!o || !OPEN_FOR_PAYMENT.includes(o.status)) return error("Payment QR not available.", 404);
  return serve(request, env, o.shop_id, o.name);
}

/* ---------- shop owner ---------- */
export async function ownerInfo(env: Env, user: AuthUser, shopId: string) {
  if (!await ownedShop(env, user, shopId, false)) return error("Shop not found.", 404);
  let r: Row | null;
  try { r = await row(env, shopId); } catch { return error(SETUP_MSG, 503); }
  return json({ qr: r ? { v: r.updated_at, mime: r.mime_type, sizeBytes: r.size_bytes } : null, canUpload: !!await activeBucket(env, "proofs"), maxBytes: QR_MAX_BYTES });
}
export async function ownerImage(request: Request, env: Env, user: AuthUser, shopId: string) {
  const s = await ownedShop(env, user, shopId, false);
  return s ? serve(request, env, s.id, s.name) : error("Shop not found.", 404);
}
export async function uploadQr(request: Request, env: Env, user: AuthUser, shopId: string) {
  const shop = await ownedShop(env, user, shopId, true); if (!shop) return error("Shop not found.", 404);
  const bucket = await activeBucket(env, "proofs");
  if (!bucket) return error("Uploading a payment QR needs file storage (R2), which the Platform Owner has not enabled yet. Text payment instructions still work.", 503);
  if (!await rateLimit(env, "qr:" + user.id, 20, 3600)) return error("Too many QR uploads. Try again later.", 429);
  let file: unknown;
  try { file = (await request.formData()).get("file"); } catch { return error("Invalid upload."); }
  if (!(file instanceof File) || file.size < 1) return error("Choose an image file.");
  if (file.size > QR_MAX_BYTES) return error("The QR image must be under 1 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const info = imageInfo(bytes);                                   // type and size come from the bytes, never the declared MIME type
  if (!info) return error("Only PNG, JPEG or WebP images are allowed.");
  if (info.width < QR_MIN_PX || info.height < QR_MIN_PX || info.width > QR_MAX_PX || info.height > QR_MAX_PX) return error(`The QR image must be between ${QR_MIN_PX}×${QR_MIN_PX} and ${QR_MAX_PX}×${QR_MAX_PX} pixels.`);
  const sha = hex(await crypto.subtle.digest("SHA-256", bytes));
  let cur: Row | null;
  try { cur = await row(env, shopId); } catch { return error(SETUP_MSG, 503); }
  if (cur && cur.sha256 === sha) return json({ ok: true, unchanged: true, qr: { v: cur.updated_at, mime: cur.mime_type, sizeBytes: cur.size_bytes } });   // identical image: zero R2 writes, zero D1 writes
  const key = `payment-qr/${shopId}/${crypto.randomUUID()}`, v = nowSql();
  await bucket.put(key, bytes, { httpMetadata: { contentType: info.mime } });          // the only R2 write, and only because the bytes changed
  try {
    await env.DB.prepare(`INSERT INTO shop_payment_qr(shop_id,object_key,mime_type,size_bytes,sha256,updated_at) VALUES(?,?,?,?,?,?)
      ON CONFLICT(shop_id) DO UPDATE SET object_key=excluded.object_key,mime_type=excluded.mime_type,size_bytes=excluded.size_bytes,sha256=excluded.sha256,updated_at=excluded.updated_at`)
      .bind(shopId, key, info.mime, bytes.length, sha, v).run();
  } catch { await bucket.delete(key).catch(() => {}); return error("Could not save the QR image. Please try again.", 500); }
  if (cur?.object_key) await dropObject(env, cur.object_key);
  await audit(env, user.id, "shop.payment_qr_upload", "shop", shopId);
  return json({ ok: true, unchanged: false, qr: { v, mime: info.mime, sizeBytes: bytes.length } });
}
export async function deleteQr(env: Env, user: AuthUser, shopId: string) {
  if (!await ownedShop(env, user, shopId, true)) return error("Shop not found.", 404);
  let cur: Row | null;
  try { cur = await row(env, shopId); } catch { return error(SETUP_MSG, 503); }
  if (!cur) return json({ ok: true });
  await env.DB.prepare("DELETE FROM shop_payment_qr WHERE shop_id=?").bind(shopId).run();
  await dropObject(env, cur.object_key);
  await audit(env, user.id, "shop.payment_qr_remove", "shop", shopId);
  return json({ ok: true });
}
