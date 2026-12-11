import type { Env, AuthUser } from "./types";
import { json, error, id, makeRef, audit, readJson, cleanText, rateLimit, validUid } from "./security";
import { supportRequestsBlocked } from "./support-live";

export const REPORT_CATEGORIES = ["scam_or_fraud", "counterfeit_or_stolen", "prohibited_item", "misleading_listing", "harassment", "other"];

/** Report a shop (by public UID) or a product (by id). Only public, active targets can be reported. */
export async function submitReport(request: Request, env: Env, user: AuthUser) {
  const b = await readJson(request);
  const desc = cleanText(b?.description, 10, 1000);
  if (!b || !["shop", "product"].includes(b.targetType) || typeof b.targetId !== "string" || !REPORT_CATEGORIES.includes(b.category) || !desc) return error("Choose what you are reporting, a reason, and describe the problem (at least 10 characters).");
  if (!await rateLimit(env, "report:" + user.id, 10, 86400)) return error("You have reached today's report limit.", 429);
  let targetId: string, ownerId: string | null;
  if (b.targetType === "shop") {
    if (!validUid(b.targetId)) return error("Shop not found.", 404);
    const s = await env.DB.prepare("SELECT id,owner_account_id FROM shops WHERE uid=? AND status='active'").bind(b.targetId).first<any>();
    if (!s) return error("Shop not found.", 404);
    targetId = s.id; ownerId = s.owner_account_id;
  } else {
    const p = await env.DB.prepare("SELECT p.id,s.owner_account_id FROM products p JOIN shops s ON s.id=p.shop_id WHERE p.id=? AND p.active=1 AND s.status='active'").bind(b.targetId).first<any>();
    if (!p) return error("Product not found.", 404);
    targetId = p.id; ownerId = p.owner_account_id;
  }
  if (ownerId === user.id) return error("You cannot report your own shop or product.", 403);
  const dupe = await env.DB.prepare("SELECT reference FROM reports WHERE reporter_account_id=? AND target_type=? AND target_id=? AND status IN ('submitted','under_review')").bind(user.id, b.targetType, targetId).first<any>();
  if (dupe) return json({ ok: true, reference: dupe.reference, duplicate: true });
  const ref = makeRef("RPT-");
  await env.DB.prepare("INSERT INTO reports(id,reference,reporter_account_id,target_type,target_id,category,description) VALUES(?,?,?,?,?,?,?)").bind(id("rpt_"), ref, user.id, b.targetType, targetId, b.category, desc).run();
  await audit(env, user.id, "report.submit", b.targetType, targetId, "success", { reference: ref });
  return json({ ok: true, reference: ref }, 201);
}
export async function myReports(env: Env, user: AuthUser) {
  const rows = await env.DB.prepare("SELECT reference,target_type,category,status,created_at FROM reports WHERE reporter_account_id=? ORDER BY created_at DESC LIMIT 50").bind(user.id).all();
  return json({ reports: rows.results });
}

/** Questions, order disputes and appeals. Disputes hold payment-proof deletion for non-completed orders. */
export async function submitSupport(request: Request, env: Env, user: AuthUser) {
  const b = await readJson(request);
  const subject = cleanText(b?.subject, 3, 100), message = cleanText(b?.message, 10, 1500);
  if (!b || !["question", "dispute", "appeal"].includes(b.kind) || !subject || !message) return error("Choose a type and describe your request (at least 10 characters).");
  // Owner setting "Allow Support Requests While Away": enforced here so every route into the ticket flow follows it.
  const away = await supportRequestsBlocked(env);
  if (away.blocked) return json({ error: "Support requests are paused while the team is away. " + away.awayMessage, away: true, awayMessage: away.awayMessage }, 403);
  if (!await rateLimit(env, "support:" + user.id, 10, 86400)) return error("You have reached today's support request limit.", 429);
  let orderId: string | null = null, shopId: string | null = null;
  if (b.kind === "dispute") {
    const o = typeof b.orderId === "string" ? await env.DB.prepare("SELECT id FROM orders WHERE id=? AND customer_account_id=?").bind(b.orderId, user.id).first<any>() : null;
    if (!o) return error("Choose one of your own orders to dispute.", 404);
    const open = await env.DB.prepare("SELECT 1 AS x FROM support_requests WHERE order_id=? AND kind='dispute' AND status IN ('open','in_review')").bind(o.id).first();
    if (open) return error("This order already has an open dispute.", 409);
    orderId = o.id;
  }
  if (b.shopId) {
    const s = typeof b.shopId === "string" ? await env.DB.prepare("SELECT id FROM shops WHERE id=? AND owner_account_id=?").bind(b.shopId, user.id).first<any>() : null;
    if (!s) return error("Shop not found.", 404);
    shopId = s.id;
  }
  const ref = makeRef("SUP-");
  await env.DB.prepare("INSERT INTO support_requests(id,reference,account_id,kind,subject,message,order_id,shop_id) VALUES(?,?,?,?,?,?,?,?)").bind(id("sup_"), ref, user.id, b.kind, subject, message, orderId, shopId).run();
  await audit(env, user.id, "support.submit", "support_request", ref, "success", { kind: b.kind });
  return json({ ok: true, reference: ref }, 201);
}
export async function mySupport(env: Env, user: AuthUser) {
  const rows = await env.DB.prepare("SELECT reference,kind,subject,status,staff_note,created_at,updated_at FROM support_requests WHERE account_id=? ORDER BY created_at DESC LIMIT 50").bind(user.id).all();
  return json({ requests: rows.results });
}

/** Tracking by reference. Returns only records that belong to the signed-in user; everything else looks like "not found". */
export async function track(env: Env, user: AuthUser, ref: string) {
  const r = ref.toUpperCase();
  if (!/^[A-Z]{2,4}-[A-Z0-9]{6,12}$/.test(r)) return error("Reference not found.", 404);
  const q = async (sql: string) => env.DB.prepare(sql).bind(r, user.id).first<any>();
  let x: any;
  if (r.startsWith("APP-") && (x = await q("SELECT shop_name AS title,status,review_note AS note,updated_at FROM shop_applications WHERE tracking_ref=? AND applicant_account_id=?"))) return json({ kind: "application", ...x });
  if (r.startsWith("PREM-") && (x = await q("SELECT duration_code AS title,status,review_note AS note,updated_at FROM premium_purchase_requests WHERE reference=? AND buyer_account_id=?"))) return json({ kind: "premium_request", ...x });
  if (r.startsWith("SF-") && (x = await q("SELECT o.reference AS title,o.status,'' AS note,o.updated_at,o.total_minor FROM orders o WHERE o.reference=? AND o.customer_account_id=?"))) return json({ kind: "order", ...x });
  if (r.startsWith("RPT-") && (x = await q("SELECT category AS title,status,'' AS note,updated_at FROM reports WHERE reference=? AND reporter_account_id=?"))) return json({ kind: "report", ...x });
  if (r.startsWith("SUP-") && (x = await q("SELECT subject AS title,status,staff_note AS note,updated_at FROM support_requests WHERE reference=? AND account_id=?"))) return json({ kind: "support", ...x });
  return error("Reference not found.", 404);
}
