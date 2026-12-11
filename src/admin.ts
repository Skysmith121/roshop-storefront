import type { Env, AuthUser } from "./types";
import { json, error, id, makePin, randomToken, passwordHash, OFFICIAL_USERNAME, OFFICIAL_UID, OFFICIAL_NAME, audit, safeEqual, readJson, premiumSql, cooldownRemaining, recordFailure, clearFailures, clientKey, assertSameOrigin, looksLikeBot, cleanText, createSession } from "./security";

/** Browser-driven one-time setup: POST from the /setup page with the BOOTSTRAP_SECRET (x-bootstrap-secret header). Works only while no Platform Owner exists.
    The secret only AUTHORIZES creation of the official account (RoShop_Official, profile "Official"). It is never stored and never a login credential:
    the account is created with a random unusable password, and the owner sets a real password with the one-time recovery PIN (Reset password page). */
export async function bootstrapOwner(request: Request, env: Env) {
  if (!assertSameOrigin(request)) return error("Invalid request origin.", 403);
  if (!env.BOOTSTRAP_SECRET) return error("Setup is not configured. Add a BOOTSTRAP_SECRET to the Worker.", 503);
  // Only WRONG secrets count against the limit (5 free tries, then a growing lockout). A correct secret is never throttled by earlier mistakes.
  const key = "bootstrap:" + (request.headers.get("CF-Connecting-IP") || "unknown");
  const locked = await cooldownRemaining(env, key);
  if (locked) return error(`Too many incorrect setup attempts. Try again in ${locked < 90 ? locked + " seconds" : Math.ceil(locked / 60) + " minutes"}.`, 429);
  const b = await readJson(request);
  if (!b || looksLikeBot(b, 1000)) return error("The setup form could not be verified. Reload the page and try again.", 400);
  const supplied = request.headers.get("x-bootstrap-secret") || "";
  if (!supplied || !safeEqual(supplied, env.BOOTSTRAP_SECRET)) { await recordFailure(env, key, 5); return error("Incorrect setup secret.", 403); }
  await clearFailures(env, key);
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM accounts WHERE role='platform_owner'").first<{ n: number }>();
  if ((count?.n || 0) > 0) return error("Platform Owner has already been initialized.", 409);
  const squatter = await env.DB.prepare("SELECT 1 AS x FROM accounts WHERE username=? COLLATE NOCASE OR uid=? COLLATE NOCASE").bind(OFFICIAL_USERNAME, OFFICIAL_UID).first();
  if (squatter) return error("The reserved official username is already in use by another account. Remove that account from the database and retry.", 409);

  const accountId = id("acc_"), pin = makePin();
  let pHash: string, pinHash: string;
  try {
    // The login password is random and never revealed; the owner chooses one afterwards using the recovery PIN.
    [pHash, pinHash] = await Promise.all([passwordHash(randomToken(32)), passwordHash(pin.raw)]);
  } catch (e) {
    console.error("Bootstrap hashing failed", String(e));
    return error("Setup could not secure the account on this server. Check the Worker logs and try again.", 500);
  }
  try {
    // Both inserts run in one D1 transaction. The WHERE NOT EXISTS guard makes "first owner only" atomic.
    // The profile is the official public identity: uid "Official", display name "RoShop".
    const [created] = await env.DB.batch([
      env.DB.prepare("INSERT INTO accounts(id,uid,username,password_hash,recovery_pin_hash,role) SELECT ?,?,?,?,?,'platform_owner' WHERE NOT EXISTS (SELECT 1 FROM accounts WHERE role='platform_owner')").bind(accountId, OFFICIAL_UID, OFFICIAL_USERNAME, pHash, pinHash),
      env.DB.prepare("INSERT INTO profiles(uid,entity_type,entity_id,display_name,description,visibility) SELECT ?,'account',?,?,?,'public' WHERE EXISTS (SELECT 1 FROM accounts WHERE id=?)").bind(OFFICIAL_UID, accountId, OFFICIAL_NAME, "The official RoShop StoreFront platform profile.", accountId)
    ]);
    if (!created.meta.changes) return error("Platform Owner has already been initialized.", 409);
  } catch (e) {
    console.error("Bootstrap insert failed", String(e));
    const taken = await env.DB.prepare("SELECT 1 AS x FROM accounts WHERE username=? COLLATE NOCASE OR uid=? COLLATE NOCASE").bind(OFFICIAL_USERNAME, OFFICIAL_UID).first();
    if (taken) return error("The reserved official username is already in use. Setup cannot continue until it is cleared.", 409);
    return error("The database rejected the setup. Make sure all migrations (including 0004) have been applied, then try again.", 500);
  }
  // The owner exists from here on. Audit and session problems must not hide the recovery PIN or make a retry impossible.
  try { await audit(env, accountId, "platform.bootstrap", "account", accountId); } catch (e) { console.error("Bootstrap audit failed", String(e)); }
  let cookie: string | null = null;
  try { cookie = await createSession(env, accountId); } catch (e) { console.error("Bootstrap session failed", String(e)); }
  return json({ ok: true, username: OFFICIAL_USERNAME, recoveryPin: pin.display, signedIn: !!cookie }, 201, cookie ? { "set-cookie": cookie } : {});
}

export async function overview(env: Env) {
  const n = async (sql: string) => (await env.DB.prepare(sql).first<any>())?.n ?? 0;
  const [shops, customers, owners, orders, apps, premium] = await Promise.all([
    n("SELECT COUNT(*) n FROM shops WHERE status='active'"), n("SELECT COUNT(*) n FROM accounts WHERE role='customer'"), n("SELECT COUNT(*) n FROM accounts WHERE role='shop_owner'"),
    n("SELECT COUNT(*) n FROM orders"), n("SELECT COUNT(*) n FROM shop_applications WHERE status IN ('pending_approval','under_review')"),
    n("SELECT COUNT(*) n FROM premium_purchase_requests WHERE status IN ('pending','under_review')")
  ]);
  const [reports, support] = await Promise.all([n("SELECT COUNT(*) n FROM reports WHERE status IN ('submitted','under_review')"), n("SELECT COUNT(*) n FROM support_requests WHERE status IN ('open','in_review')")]);
  return json({ shops, customers, shopOwners: owners, orders, pendingApplications: apps, pendingPremiumRequests: premium, openReports: reports, openSupport: support });
}

export async function listShops(env: Env) {
  const rows = await env.DB.prepare(`SELECT s.id,s.uid,s.name,s.category,s.status,s.premium_suspended,s.premium_until,s.premium_lifetime,s.is_official_partner,${premiumSql("s")} AS premium,p.verified,p.visibility,a.username AS owner_username
    FROM shops s JOIN profiles p ON p.uid=s.uid JOIN accounts a ON a.id=s.owner_account_id ORDER BY s.created_at DESC LIMIT 300`).all();
  return json({ shops: rows.results });
}
/** Verified is granted manually and is independent of Premium in both directions. */
export async function setVerified(request: Request, env: Env, user: AuthUser, shopId: string) {
  const b = await readJson(request);
  if (typeof b?.verified !== "boolean") return error("Invalid request.");
  const s = await env.DB.prepare("SELECT uid FROM shops WHERE id=?").bind(shopId).first<{ uid: string }>();
  if (!s) return error("Shop not found.", 404);
  await env.DB.prepare("UPDATE profiles SET verified=? WHERE uid=?").bind(b.verified ? 1 : 0, s.uid).run();
  await audit(env, user.id, b.verified ? "shop.verify" : "shop.unverify", "shop", shopId);
  return json({ ok: true });
}
export async function setPremiumSuspended(request: Request, env: Env, user: AuthUser, shopId: string) {
  const b = await readJson(request);
  if (typeof b?.suspended !== "boolean") return error("Invalid request.");
  const r = await env.DB.prepare("UPDATE shops SET premium_suspended=? WHERE id=?").bind(b.suspended ? 1 : 0, shopId).run();
  if (!r.meta.changes) return error("Shop not found.", 404);
  await audit(env, user.id, b.suspended ? "shop.premium_suspend" : "shop.premium_restore", "shop", shopId);
  return json({ ok: true });
}
export async function setShopStatus(request: Request, env: Env, user: AuthUser, shopId: string) {
  const b = await readJson(request);
  if (!["active", "suspended"].includes(b?.status)) return error("Invalid request.");
  const r = await env.DB.prepare("UPDATE shops SET status=?,updated_at=datetime('now') WHERE id=? AND status IN ('active','suspended')").bind(b.status, shopId).run();
  if (!r.meta.changes) return error("Shop not found.", 404);
  await audit(env, user.id, "shop.status", "shop", shopId, "success", { status: b.status });
  return json({ ok: true });
}

const SETTING_KEYS = ["r2_enabled", "premium_available_1_month", "premium_available_12_months", "premium_available_lifetime", "premium_sales_enabled", "shop_premium_enabled", "custom_logo_uploads_enabled", "custom_banner_uploads_enabled", "marketplace_enabled", "premium_price_1_month", "premium_price_12_months", "premium_price_lifetime", "premium_payment_instructions"];
export async function getSettings(env: Env) {
  const rows = await env.DB.prepare(`SELECT key,value FROM platform_settings WHERE key IN (${SETTING_KEYS.map(() => "?").join(",")})`).bind(...SETTING_KEYS).all<any>();
  return json({ settings: Object.fromEntries(rows.results.map(r => [r.key, r.value])) });
}
export async function setSetting(request: Request, env: Env, user: AuthUser) {
  const b = await readJson(request);
  if (!b || typeof b.key !== "string" || typeof b.value !== "string" || !SETTING_KEYS.includes(b.key)) return error("Setting cannot be changed through this endpoint.", 403);
  const v = b.value.trim();
  if ((b.key.endsWith("_enabled") || b.key.startsWith("premium_available_")) && !["true", "false"].includes(v)) return error("Value must be true or false.");
  if (b.key.startsWith("premium_price_") && !/^\d{1,9}$/.test(v)) return error("Enter the price in centavos as a whole number.");
  if (b.key === "r2_enabled" && v === "true" && !env.PAYMENT_PROOFS && !env.MEDIA_BUCKET) return error("Add an R2 bucket binding to the Worker first. R2 stays off until a bucket is bound.", 409);
  if (b.key === "premium_payment_instructions" && cleanText(v, 0, 600) === null) return error("Instructions are too long.");
  await env.DB.prepare("INSERT INTO platform_settings(key,value,updated_by_account_id,updated_at) VALUES(?,?,?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_by_account_id=excluded.updated_by_account_id,updated_at=datetime('now')").bind(b.key, v, user.id).run();
  await audit(env, user.id, "platform.setting_update", "setting", b.key);
  return json({ ok: true });
}
export async function auditList(env: Env) {
  const rows = await env.DB.prepare("SELECT l.id,a.username AS actor,l.action,l.target_type,l.target_id,l.result,l.created_at FROM audit_logs l LEFT JOIN accounts a ON a.id=l.actor_account_id ORDER BY l.created_at DESC LIMIT 200").all();
  return json({ logs: rows.results });
}

/* ================= Block 2: users, orders, moderation, reports, support, R2 ================= */
export async function listUsers(env: Env, url: URL) {
  const role = url.searchParams.get("role") === "shop_owner" ? "shop_owner" : "customer";
  const rows = await env.DB.prepare(`SELECT a.id,a.uid,a.username,a.status,a.created_at,
      (SELECT COUNT(*) FROM orders o WHERE o.customer_account_id=a.id) AS orders,
      (SELECT COUNT(*) FROM shops s WHERE s.owner_account_id=a.id) AS shops
    FROM accounts a WHERE a.role=? ORDER BY a.created_at DESC LIMIT 300`).bind(role).all();
  return json({ users: rows.results });
}
/** Suspending an account never suspends its shops, and shop/Premium actions stay separate. */
export async function setUserStatus(request: Request, env: Env, user: AuthUser, targetId: string) {
  const b = await readJson(request);
  if (!["active", "suspended"].includes(b?.status)) return error("Invalid request.");
  const note = b.note ? cleanText(b.note, 0, 300) : "";
  if (note === null) return error("Note is too long.");
  const t = await env.DB.prepare("SELECT role FROM accounts WHERE id=?").bind(targetId).first<{ role: string }>();
  if (!t) return error("User not found.", 404);
  if (t.role === "platform_owner" || targetId === user.id) return error("This account cannot be changed here.", 403);
  await env.DB.batch([
    env.DB.prepare("UPDATE accounts SET status=?,updated_at=datetime('now') WHERE id=?").bind(b.status, targetId),
    ...(b.status === "suspended" ? [env.DB.prepare("DELETE FROM sessions WHERE account_id=?").bind(targetId)] : [])
  ]);
  await audit(env, user.id, b.status === "suspended" ? "user.suspend" : "user.restore", "account", targetId, "success", { note });
  return json({ ok: true });
}
export async function listOrders(env: Env, url: URL) {
  const status = url.searchParams.get("status") || "", q = (url.searchParams.get("q") || "").trim().toUpperCase().slice(0, 20);
  const where: string[] = [], binds: unknown[] = [];
  if (status) { where.push("o.status=?"); binds.push(status); }
  if (q) { where.push("o.reference LIKE ?"); binds.push(q.replace(/[%_\\]/g, "") + "%"); }
  const rows = await env.DB.prepare(`SELECT o.id,o.reference,o.status,o.payment_status,o.total_minor,o.created_at,s.name AS shop_name,a.username AS customer_username,
      (SELECT COUNT(*) FROM support_requests sr WHERE sr.order_id=o.id AND sr.kind='dispute' AND sr.status IN ('open','in_review')) AS open_disputes
    FROM orders o JOIN shops s ON s.id=o.shop_id JOIN accounts a ON a.id=o.customer_account_id ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY o.created_at DESC LIMIT 200`).bind(...binds).all();
  return json({ orders: rows.results });
}
export async function shopProducts(env: Env, shopId: string) {
  const rows = await env.DB.prepare("SELECT id,name,price_minor,active,moderated FROM products WHERE shop_id=? ORDER BY created_at DESC LIMIT 200").bind(shopId).all();
  return json({ products: rows.results });
}
export async function moderateProduct(request: Request, env: Env, user: AuthUser, productId: string) {
  const b = await readJson(request);
  if (typeof b?.hidden !== "boolean") return error("Invalid request.");
  const r = await env.DB.prepare("UPDATE products SET moderated=?,updated_at=datetime('now') WHERE id=?").bind(b.hidden ? 1 : 0, productId).run();
  if (!r.meta.changes) return error("Product not found.", 404);
  await audit(env, user.id, b.hidden ? "product.moderate_hide" : "product.moderate_restore", "product", productId);
  return json({ ok: true });
}
export async function listReports(env: Env) {
  const rows = await env.DB.prepare(`SELECT r.id,r.reference,r.target_type,r.target_id,r.category,r.description,r.status,r.internal_note,r.created_at,u.username AS reporter,
      CASE r.target_type WHEN 'shop' THEN (SELECT name FROM shops WHERE id=r.target_id) ELSE (SELECT name FROM products WHERE id=r.target_id) END AS target_name,
      CASE r.target_type WHEN 'shop' THEN r.target_id ELSE (SELECT shop_id FROM products WHERE id=r.target_id) END AS shop_id
    FROM reports r JOIN accounts u ON u.id=r.reporter_account_id ORDER BY CASE r.status WHEN 'submitted' THEN 0 WHEN 'under_review' THEN 1 ELSE 2 END, r.created_at DESC LIMIT 200`).all();
  return json({ reports: rows.results });
}
export async function reviewReport(request: Request, env: Env, user: AuthUser, reportId: string) {
  const b = await readJson(request);
  const note = b?.note ? cleanText(b.note, 0, 500) : "";
  if (!["under_review", "actioned", "dismissed"].includes(b?.status) || note === null) return error("Invalid request.");
  const r = await env.DB.prepare("UPDATE reports SET status=?,internal_note=?,updated_at=datetime('now') WHERE id=?").bind(b.status, note, reportId).run();
  if (!r.meta.changes) return error("Report not found.", 404);
  await audit(env, user.id, "report.review", "report", reportId, "success", { status: b.status });
  return json({ ok: true });
}
export async function listSupport(env: Env, kinds: string[] | null = null) {
  if (kinds && !kinds.length) return json({ requests: [] });
  const rows = await env.DB.prepare(`SELECT q.id,q.reference,q.kind,q.subject,q.message,q.status,q.staff_note,q.created_at,u.username,o.reference AS order_reference,s.name AS shop_name
    FROM support_requests q JOIN accounts u ON u.id=q.account_id LEFT JOIN orders o ON o.id=q.order_id LEFT JOIN shops s ON s.id=q.shop_id
    ${kinds ? `WHERE q.kind IN (${kinds.map(() => "?").join(",")})` : ""}
    ORDER BY CASE q.status WHEN 'open' THEN 0 WHEN 'in_review' THEN 1 ELSE 2 END, q.created_at DESC LIMIT 200`).bind(...(kinds ?? [])).all();
  return json({ requests: rows.results });
}
export async function respondSupport(request: Request, env: Env, user: AuthUser, supportId: string, kinds: string[] | null = null) {
  if (kinds && !kinds.length) return error("Request not found.", 404);
  const b = await readJson(request);
  const note = b?.note ? cleanText(b.note, 0, 1000) : "";
  if (!["in_review", "resolved", "closed"].includes(b?.status) || note === null) return error("Invalid request.");
  const r = await env.DB.prepare(`UPDATE support_requests SET status=?,staff_note=?,updated_at=datetime('now') WHERE id=?${kinds ? ` AND kind IN (${kinds.map(() => "?").join(",")})` : ""}`).bind(b.status, note, supportId, ...(kinds ?? [])).run();
  if (!r.meta.changes) return error("Request not found.", 404);
  await audit(env, user.id, "support.respond", "support_request", supportId, "success", kinds ? { status: b.status, staff: 1 } : { status: b.status });
  return json({ ok: true });
}
export async function r2Status(env: Env) {
  const r = await env.DB.prepare("SELECT value FROM platform_settings WHERE key='r2_enabled'").first<{ value: string }>();
  return json({ enabled: r?.value === "true", proofsBucketBound: !!env.PAYMENT_PROOFS, mediaBucketBound: !!env.MEDIA_BUCKET });
}
