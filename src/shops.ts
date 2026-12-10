import type { Env, AuthUser } from "./types";
import { json, error, id, makeUid, makeRef, audit, premiumSql, readJson, cleanText, rateLimit, looksLikeBot, activeBucket, r2Enabled } from "./security";
import { imageInfo } from "./images";
import { ICONS, COLORS, getSettings, effectiveTiers, tierFor, isPremium } from "./loyalty";
import { shopAccess } from "./staff";

/** The two offerings the marketplace filters by (must match OFFERINGS in public/core.js). */
export const OFFERINGS = ["Robux via Plus", "In-Game Gifting"];
/** Stored for a shop that sells both offerings. It is listed under either offering filter and shown as both badges. */
export const OFFERING_BOTH = "Both";
/** Every offering value a shop or an application may store (must match OFFERING_CHOICES in public/core.js). */
export const CATEGORIES = [...OFFERINGS, OFFERING_BOTH];
/** Shops created before this restriction may still carry an old category; public views hide it until the owner picks a supported one. */
export const publicCategory = (c: unknown) => (typeof c === "string" && CATEGORIES.includes(c) ? c : "");
const OPEN = ["pending_approval", "under_review", "requires_changes"];

/* ================= Applications ================= */
function parseApplication(b: any) {
  const shopName = cleanText(b?.shopName, 2, 60), description = cleanText(b?.description, 20, 1500), overview = cleanText(b?.productsOverview, 5, 600);
  const contact = b?.contactDetails ? cleanText(b.contactDetails, 0, 200) : "";
  if (!shopName || !description || !overview || contact === null || !CATEGORIES.includes(b?.category)) return null;
  return { shopName, description, overview, contact, category: b.category as string };
}
export async function submitApplication(request: Request, env: Env, user: AuthUser) {
  const b = await readJson(request);
  if (looksLikeBot(b, 3000)) return error("Please try again in a moment.", 429);
  const a = parseApplication(b);
  if (!a) return error("Please complete every required field. Descriptions need at least 20 characters.");
  if (/roshop/i.test(a.shopName)) return error("This shop name is reserved.");
  if (!await rateLimit(env, "apply:" + user.id, 5, 86400)) return error("Too many applications today. Try again tomorrow.", 429);
  const open = await env.DB.prepare(`SELECT COUNT(*) AS n FROM shop_applications WHERE applicant_account_id=? AND status IN ('pending_approval','under_review','requires_changes')`).bind(user.id).first<{ n: number }>();
  if ((open?.n ?? 0) >= 3) return error("You already have 3 open applications. Withdraw one or wait for a decision.", 409);
  const dupe = await env.DB.prepare(`SELECT 1 AS x FROM shops WHERE name=? COLLATE NOCASE AND status IN ('active','pending','suspended')`).bind(a.shopName).first();
  if (dupe) return error("A shop with this name already exists.", 409);
  const appId = id("app_"), ref = makeRef("APP-");
  await env.DB.prepare(`INSERT INTO shop_applications(id,applicant_account_id,shop_name,category,description,products_overview,contact_details,tracking_ref) VALUES(?,?,?,?,?,?,?,?)`)
    .bind(appId, user.id, a.shopName, a.category, a.description, a.overview, a.contact, ref).run();
  await audit(env, user.id, "application.submit", "shop_application", appId);
  return json({ ok: true, trackingReference: ref, status: "pending_approval" }, 201);
}
export async function myApplications(env: Env, user: AuthUser) {
  const rows = await env.DB.prepare("SELECT tracking_ref,shop_name,category,description,products_overview,contact_details,status,review_note,created_at,updated_at FROM shop_applications WHERE applicant_account_id=? ORDER BY created_at DESC LIMIT 50").bind(user.id).all();
  return json({ applications: rows.results });
}
export async function withdrawApplication(env: Env, user: AuthUser, ref: string) {
  const r = await env.DB.prepare(`UPDATE shop_applications SET status='withdrawn',updated_at=datetime('now') WHERE tracking_ref=? AND applicant_account_id=? AND status IN ('pending_approval','under_review','requires_changes')`).bind(ref, user.id).run();
  if (!r.meta.changes) return error("This application can no longer be withdrawn.", 409);
  await audit(env, user.id, "application.withdraw", "shop_application", ref);
  return json({ ok: true });
}
export async function resubmitApplication(request: Request, env: Env, user: AuthUser, ref: string) {
  const b = await readJson(request);
  if (looksLikeBot(b, 3000)) return error("Please try again in a moment.", 429);
  const a = parseApplication(b);
  if (!a || /roshop/i.test(a.shopName)) return error("Please complete every required field with a valid shop name.");
  const r = await env.DB.prepare(`UPDATE shop_applications SET shop_name=?,category=?,description=?,products_overview=?,contact_details=?,status='pending_approval',updated_at=datetime('now') WHERE tracking_ref=? AND applicant_account_id=? AND status='requires_changes'`)
    .bind(a.shopName, a.category, a.description, a.overview, a.contact, ref, user.id).run();
  if (!r.meta.changes) return error("Only applications that require changes can be resubmitted.", 409);
  await audit(env, user.id, "application.resubmit", "shop_application", ref);
  return json({ ok: true, trackingReference: ref, status: "pending_approval" });
}
export async function ownerApplications(env: Env) {
  const rows = await env.DB.prepare(`SELECT a.id,a.tracking_ref,a.shop_name,a.category,a.description,a.products_overview,a.contact_details,a.status,a.review_note,a.created_at,a.updated_at,u.username AS applicant_username
    FROM shop_applications a JOIN accounts u ON u.id=a.applicant_account_id ORDER BY CASE a.status WHEN 'pending_approval' THEN 0 WHEN 'under_review' THEN 1 ELSE 2 END, a.created_at DESC LIMIT 200`).all();
  return json({ applications: rows.results });
}
export async function reviewApplication(request: Request, env: Env, user: AuthUser, appId: string) {
  const b = await readJson(request);
  if (!b || !["under_review", "requires_changes", "approved", "rejected"].includes(b.status)) return error("Invalid review status.");
  const note = b.note ? cleanText(b.note, 0, 500) : "";
  if (note === null) return error("Note is too long.");
  if (["requires_changes", "rejected"].includes(b.status) && !note) return error("Add a note so the applicant knows why.");
  const app = await env.DB.prepare("SELECT * FROM shop_applications WHERE id=?").bind(appId).first<any>();
  if (!app) return error("Application not found.", 404);
  if (!OPEN.includes(app.status)) return error("This application is already closed.", 409);

  const claim = await env.DB.prepare(`UPDATE shop_applications SET status=?,reviewer_account_id=?,review_note=?,updated_at=datetime('now') WHERE id=? AND status IN ('pending_approval','under_review','requires_changes')`)
    .bind(b.status, user.id, note, appId).run();
  if (!claim.meta.changes) return error("This application is already closed.", 409);

  if (b.status === "approved") {
    const shopId = id("shp_"), uid = makeUid();
    try {
      await env.DB.batch([
        env.DB.prepare("INSERT INTO profiles(uid,entity_type,entity_id,display_name,description) VALUES(?,?,?,?,?)").bind(uid, "shop", shopId, app.shop_name, app.description),
        env.DB.prepare("INSERT INTO shops(id,owner_account_id,uid,name,description,category,status,contact_details) VALUES(?,?,?,?,?,?,'active',?)").bind(shopId, app.applicant_account_id, uid, app.shop_name, app.description, app.category, app.contact_details),
        env.DB.prepare("UPDATE accounts SET role=CASE WHEN role='customer' THEN 'shop_owner' ELSE role END WHERE id=?").bind(app.applicant_account_id),
        env.DB.prepare("INSERT INTO shop_loyalty_settings(shop_id,enabled) VALUES(?,0)").bind(shopId)
      ]);
    } catch {
      await env.DB.prepare("UPDATE shop_applications SET status=? WHERE id=?").bind(app.status, appId).run();
      return error("Could not create the shop. Nothing was changed; please try again.", 500);
    }
    await audit(env, user.id, "application.approve", "shop_application", appId, "success", { shopId, uid });
    return json({ ok: true, shopId, uid });
  }
  await audit(env, user.id, "application.review", "shop_application", appId, "success", { status: b.status });
  return json({ ok: true });
}

/* ================= Shop access ================= */
async function ownedShop(env: Env, user: AuthUser, shopId: string, write = false) {
  const s = await env.DB.prepare("SELECT id,uid,status FROM shops WHERE id=? AND owner_account_id=?").bind(shopId, user.id).first<{ id: string; uid: string; status: string }>();
  if (!s || (write && s.status !== "active")) return null;
  return s;
}
const notFound = () => error("Shop not found.", 404);

export async function listMyShops(env: Env, user: AuthUser) {
  const rows = await env.DB.prepare(`SELECT s.id,s.uid,s.name,s.description,s.category,s.status,s.icon,s.accent,s.accepting_orders,s.payment_instructions,s.proof_required,s.contact_details,s.premium_until,s.premium_lifetime,s.premium_suspended,
    ${premiumSql("s")} AS premium, p.verified, p.visibility, s.is_official_partner,
    EXISTS(SELECT 1 FROM shop_media m WHERE m.shop_id=s.id AND m.kind='logo') AS has_logo, EXISTS(SELECT 1 FROM shop_media m WHERE m.shop_id=s.id AND m.kind='banner') AS has_banner
    FROM shops s JOIN profiles p ON p.uid=s.uid WHERE s.owner_account_id=? ORDER BY s.created_at DESC`).bind(user.id).all();
  return json({ shops: rows.results, icons: ICONS, colors: COLORS, categories: CATEGORIES, r2: await r2Enabled(env) });
}

export async function shopOverview(env: Env, user: AuthUser, shopId: string) {
  if (!await ownedShop(env, user, shopId)) return notFound();
  const q = (sql: string) => env.DB.prepare(sql).bind(shopId).first<any>();
  const [products, open, done, rev, customers, discounts] = await Promise.all([
    q("SELECT COUNT(*) n FROM products WHERE shop_id=? AND active=1"),
    q("SELECT COUNT(*) n FROM orders WHERE shop_id=? AND status IN ('awaiting_payment','payment_review','processing','pending')"),
    q("SELECT COUNT(*) n FROM orders WHERE shop_id=? AND status='completed'"),
    q("SELECT COALESCE(SUM(total_minor),0) n FROM orders WHERE shop_id=? AND status='completed'"),
    q("SELECT COUNT(DISTINCT customer_account_id) n FROM orders WHERE shop_id=?"),
    q("SELECT COUNT(*) n FROM discounts WHERE shop_id=? AND active=1")
  ]);
  return json({ products: products.n, openOrders: open.n, completedOrders: done.n, revenueMinor: rev.n, customers: customers.n, activeDiscounts: discounts.n });
}

/* ================= Shop profile & settings ================= */
export async function updateProfile(request: Request, env: Env, user: AuthUser, shopId: string) {
  const s = await ownedShop(env, user, shopId, true); if (!s) return notFound();
  const b = await readJson(request);
  const name = cleanText(b?.name, 2, 60), description = cleanText(b?.description, 10, 1500), contact = b?.contactDetails ? cleanText(b.contactDetails, 0, 200) : "";
  if (!name || !description || contact === null || !CATEGORIES.includes(b?.category) || !ICONS.includes(b?.icon) || !COLORS.includes(b?.accent)) return error("Check the shop details.");
  if (/roshop/i.test(name)) return error("This shop name is reserved.");
  const dupe = await env.DB.prepare("SELECT 1 AS x FROM shops WHERE name=? COLLATE NOCASE AND id<>? AND status IN ('active','pending','suspended')").bind(name, shopId).first();
  if (dupe) return error("A shop with this name already exists.", 409);
  await env.DB.batch([
    env.DB.prepare("UPDATE shops SET name=?,description=?,category=?,icon=?,accent=?,contact_details=?,updated_at=datetime('now') WHERE id=?").bind(name, description, b.category, b.icon, b.accent, contact, shopId),
    env.DB.prepare("UPDATE profiles SET display_name=?,description=? WHERE uid=?").bind(name, description, s.uid)
  ]);
  await audit(env, user.id, "shop.profile_update", "shop", shopId);
  return json({ ok: true });
}
export async function updateSettings(request: Request, env: Env, user: AuthUser, shopId: string) {
  if (!await ownedShop(env, user, shopId, true)) return notFound();
  const b = await readJson(request);
  const instr = b?.paymentInstructions === undefined ? "" : cleanText(b.paymentInstructions, 0, 600);
  if (!b || typeof b.acceptingOrders !== "boolean" || instr === null) return error("Invalid settings.");
  const proofRequired = b.proofRequired === true;
  if (proofRequired && !await activeBucket(env, "proofs")) return error("Requiring payment proof needs file storage (R2), which the Platform Owner has not enabled yet.", 409);
  await env.DB.prepare("UPDATE shops SET accepting_orders=?,payment_instructions=?,proof_required=?,updated_at=datetime('now') WHERE id=?").bind(b.acceptingOrders ? 1 : 0, instr, proofRequired ? 1 : 0, shopId).run();
  await audit(env, user.id, "shop.settings_update", "shop", shopId);
  return json({ ok: true });
}

/**
 * Close & hide (owner only). Reuses the shop's existing profile visibility and order switch, so no new schema:
 *  - hidden: profile visibility 'hidden' and accepting_orders off. The shop leaves every public listing and search, and its public page shows "unavailable".
 *  - reopened: profile visibility back to 'public' and accepting_orders on.
 * The owner keeps full access to the dashboard, products, settings and existing orders either way.
 */
export async function setVisibility(request: Request, env: Env, user: AuthUser, shopId: string) {
  const s = await ownedShop(env, user, shopId, true); if (!s) return notFound();
  const b = await readJson(request);
  if (!b || typeof b.hidden !== "boolean") return error("Invalid request.");
  await env.DB.batch([
    env.DB.prepare("UPDATE profiles SET visibility=? WHERE uid=? AND entity_type='shop'").bind(b.hidden ? "hidden" : "public", s.uid),
    env.DB.prepare("UPDATE shops SET accepting_orders=?,updated_at=datetime('now') WHERE id=?").bind(b.hidden ? 0 : 1, shopId)
  ]);
  await audit(env, user.id, b.hidden ? "shop.closed_hidden" : "shop.reopened", "shop", shopId);
  return json({ ok: true, hidden: b.hidden, acceptingOrders: !b.hidden });
}

/* ================= Premium media (custom logo / banner) =================
   Uploads need the Platform Owner to enable R2. Files live in R2; D1 stores only the object key and metadata.
   Images saved before R2 (Block 1, stored in D1) are still served. */
const MEDIA_LIMIT = { logo: 150 * 1024, banner: 500 * 1024 };
const DIMS = { logo: { minW: 64, maxW: 1024, minH: 64, maxH: 1024 }, banner: { minW: 600, maxW: 2400, minH: 120, maxH: 1200 } };
async function queueObjectDelete(env: Env, bucket: "media" | "proofs", key: string) {
  await env.DB.prepare("INSERT INTO object_cleanup(id,bucket,object_key) VALUES(?,?,?)").bind(id("clr_"), bucket, key).run();
  // The scheduled job retries; try once right away.
  try { await (bucket === "media" ? env.MEDIA_BUCKET : env.PAYMENT_PROOFS)?.delete(key); await env.DB.prepare("DELETE FROM object_cleanup WHERE object_key=?").bind(key).run(); } catch { /* retried later */ }
}
export async function uploadMedia(request: Request, env: Env, user: AuthUser, shopId: string, kind: string) {
  if (kind !== "logo" && kind !== "banner") return error("Not found.", 404);
  if (!await ownedShop(env, user, shopId, true)) return notFound();
  if (!await isPremium(env, shopId)) return error("Custom logos and banners are a Premium Shop feature.", 403);
  const flag = await env.DB.prepare("SELECT value FROM platform_settings WHERE key=?").bind(`custom_${kind}_uploads_enabled`).first<{ value: string }>();
  if (flag?.value !== "true") return error("Custom uploads are currently disabled by the platform.", 503);
  const bucket = await activeBucket(env, "media");
  if (!bucket) return error("Custom logo and banner uploads are unavailable until the Platform Owner enables R2 storage. Your built-in logo and colors still work.", 503);
  let file: unknown;
  try { file = (await request.formData()).get("file"); } catch { return error("Invalid upload."); }
  if (!(file instanceof File) || file.size < 1) return error("Choose an image file.");
  if (file.size > MEDIA_LIMIT[kind]) return error(`${kind === "logo" ? "Logos" : "Banners"} must be under ${MEDIA_LIMIT[kind] / 1024} KB.`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const info = imageInfo(bytes);
  if (!info) return error("Only PNG, JPEG or WebP images are allowed.");
  const d = DIMS[kind];
  if (info.width < d.minW || info.width > d.maxW || info.height < d.minH || info.height > d.maxH) return error(`${kind === "logo" ? "Logo" : "Banner"} size must be between ${d.minW}×${d.minH} and ${d.maxW}×${d.maxH} pixels.`);
  const key = `shops/${shopId}/${kind}-${crypto.randomUUID()}`;
  const old = await env.DB.prepare("SELECT object_key FROM shop_media WHERE shop_id=? AND kind=?").bind(shopId, kind).first<{ object_key: string | null }>();
  await bucket.put(key, bytes, { httpMetadata: { contentType: info.mime, cacheControl: "public, max-age=300" } });
  try {
    await env.DB.prepare(`INSERT INTO shop_media(shop_id,kind,mime_type,data_b64,object_key,updated_at) VALUES(?,?,?,'',?,datetime('now'))
      ON CONFLICT(shop_id,kind) DO UPDATE SET mime_type=excluded.mime_type,data_b64='',object_key=excluded.object_key,updated_at=datetime('now')`).bind(shopId, kind, info.mime, key).run();
  } catch { await bucket.delete(key).catch(() => {}); return error("Could not save the image. Please try again.", 500); }
  if (old?.object_key) await queueObjectDelete(env, "media", old.object_key);
  await audit(env, user.id, "shop.media_upload", "shop", shopId, "success", { kind });
  return json({ ok: true });
}
export async function deleteMedia(env: Env, user: AuthUser, shopId: string, kind: string) {
  if (kind !== "logo" && kind !== "banner") return error("Not found.", 404);
  if (!await ownedShop(env, user, shopId, true)) return notFound();
  const old = await env.DB.prepare("SELECT object_key FROM shop_media WHERE shop_id=? AND kind=?").bind(shopId, kind).first<{ object_key: string | null }>();
  await env.DB.prepare("DELETE FROM shop_media WHERE shop_id=? AND kind=?").bind(shopId, kind).run();
  if (old?.object_key) await queueObjectDelete(env, "media", old.object_key);
  return json({ ok: true });
}
/** Public. Custom media is only served while Premium is active; otherwise the built-in logo/colors are shown. */
export async function serveMedia(env: Env, uid: string, kind: string) {
  if (kind !== "logo" && kind !== "banner") return error("Not found.", 404);
  const r = await env.DB.prepare(`SELECT m.mime_type,m.data_b64,m.object_key FROM shop_media m JOIN shops s ON s.id=m.shop_id WHERE s.uid=? AND m.kind=? AND s.status='active' AND ${premiumSql("s")}`).bind(uid, kind).first<any>();
  if (!r) return error("Not found.", 404);
  const headers = { "content-type": r.mime_type, "cache-control": "public, max-age=300", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'" };
  if (r.object_key) {
    const obj = await env.MEDIA_BUCKET?.get(r.object_key);
    return obj ? new Response(obj.body, { headers }) : error("Not found.", 404);
  }
  const bin = atob(r.data_b64), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Response(bytes, { headers });
}

/* ================= Products ================= */
function parseProduct(b: any) {
  const name = cleanText(b?.name, 1, 100), description = b?.description ? cleanText(b.description, 0, 500) : "";
  const stock = b?.stock === null || b?.stock === undefined || b?.stock === "" ? null : Number(b.stock);
  if (!name || description === null || !Number.isSafeInteger(b?.priceMinor) || b.priceMinor < 0 || b.priceMinor > 100_000_000 || (stock !== null && (!Number.isInteger(stock) || stock < 0 || stock > 1_000_000))) return null;
  return { name, description, price: b.priceMinor as number, stock };
}
export async function listProducts(env: Env, user: AuthUser, shopId: string) {
  if (!await ownedShop(env, user, shopId)) return notFound();
  const rows = await env.DB.prepare("SELECT id,name,description,price_minor,currency,stock,active,moderated,created_at FROM products WHERE shop_id=? ORDER BY active DESC, created_at DESC LIMIT 500").bind(shopId).all();
  return json({ products: rows.results });
}
export async function createProduct(request: Request, env: Env, user: AuthUser, shopId: string) {
  if (!await ownedShop(env, user, shopId, true)) return notFound();
  const p = parseProduct(await readJson(request));
  if (!p) return error("Check the product details (name, price and stock).");
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM products WHERE shop_id=?").bind(shopId).first<{ n: number }>();
  if ((count?.n ?? 0) >= 500) return error("Product limit reached for this shop.", 403);
  const productId = id("prd_");
  await env.DB.prepare("INSERT INTO products(id,shop_id,name,description,price_minor,stock) VALUES(?,?,?,?,?,?)").bind(productId, shopId, p.name, p.description, p.price, p.stock).run();
  await audit(env, user.id, "product.create", "product", productId, "success", { shopId });
  return json({ ok: true, productId }, 201);
}
export async function updateProduct(request: Request, env: Env, user: AuthUser, shopId: string, productId: string) {
  if (!await ownedShop(env, user, shopId, true)) return notFound();
  const b = await readJson(request);
  const p = parseProduct(b);
  if (!p || typeof b.active !== "boolean") return error("Check the product details.");
  const r = await env.DB.prepare("UPDATE products SET name=?,description=?,price_minor=?,stock=?,active=?,updated_at=datetime('now') WHERE id=? AND shop_id=?").bind(p.name, p.description, p.price, p.stock, b.active ? 1 : 0, productId, shopId).run();
  if (!r.meta.changes) return error("Product not found.", 404);
  await audit(env, user.id, "product.update", "product", productId, "success", { shopId });
  return json({ ok: true });
}

/* ================= Discounts ================= */
const DT = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2})?$/;
const dt = (v: unknown) => (typeof v === "string" && DT.test(v) ? v.replace("T", " ") + (v.length <= 10 ? " 00:00" : "") + ":00" : null);
export async function listDiscounts(env: Env, user: AuthUser, shopId: string) {
  if (!await ownedShop(env, user, shopId)) return notFound();
  const rows = await env.DB.prepare(`SELECT d.id,d.label,d.kind,d.amount,d.min_purchase_minor,d.starts_at,d.ends_at,d.active,d.product_id,p.name AS product_name FROM discounts d LEFT JOIN products p ON p.id=d.product_id WHERE d.shop_id=? ORDER BY d.created_at DESC`).bind(shopId).all();
  return json({ discounts: rows.results });
}
export async function createDiscount(request: Request, env: Env, user: AuthUser, shopId: string) {
  if (!await ownedShop(env, user, shopId, true)) return notFound();
  const b = await readJson(request);
  const label = cleanText(b?.label, 1, 40);
  const amount = b?.amount, min = b?.minPurchaseMinor ?? 0;
  const starts = b?.startsAt ? dt(b.startsAt) : null, ends = b?.endsAt ? dt(b.endsAt) : null;
  if (!label || !["percent", "fixed"].includes(b?.kind) || !Number.isSafeInteger(amount) || amount < 1 || (b.kind === "percent" && amount > 100) || !Number.isSafeInteger(min) || min < 0 ||
    (b.startsAt && !starts) || (b.endsAt && !ends) || (starts && ends && ends <= starts)) return error("Check the discount details.");
  let productId: string | null = null;
  if (b.productId) {
    const p = await env.DB.prepare("SELECT id FROM products WHERE id=? AND shop_id=?").bind(b.productId, shopId).first<{ id: string }>();
    if (!p) return error("Product not found in this shop.", 404);
    productId = p.id;
  }
  const discountId = id("dsc_");
  await env.DB.prepare("INSERT INTO discounts(id,shop_id,product_id,label,kind,amount,min_purchase_minor,starts_at,ends_at) VALUES(?,?,?,?,?,?,?,?,?)").bind(discountId, shopId, productId, label, b.kind, amount, min, starts, ends).run();
  await audit(env, user.id, "discount.create", "discount", discountId, "success", { shopId });
  return json({ ok: true, discountId }, 201);
}
export async function setDiscountActive(request: Request, env: Env, user: AuthUser, shopId: string, discountId: string) {
  if (!await ownedShop(env, user, shopId, true)) return notFound();
  const b = await readJson(request);
  if (typeof b?.active !== "boolean") return error("Invalid request.");
  const r = await env.DB.prepare("UPDATE discounts SET active=? WHERE id=? AND shop_id=?").bind(b.active ? 1 : 0, discountId, shopId).run();
  return r.meta.changes ? json({ ok: true }) : error("Discount not found.", 404);
}
export async function deleteDiscount(env: Env, user: AuthUser, shopId: string, discountId: string) {
  if (!await ownedShop(env, user, shopId, true)) return notFound();
  const r = await env.DB.prepare("DELETE FROM discounts WHERE id=? AND shop_id=?").bind(discountId, shopId).run();
  return r.meta.changes ? json({ ok: true }) : error("Discount not found.", 404);
}

/* ================= Customers ================= */
export async function listCustomers(env: Env, user: AuthUser, shopId: string) {
  if (!await shopAccess(env, user, shopId, "customers_view")) return notFound();   // owner, or staff the owner allowed to see customers
  const rows = (await env.DB.prepare(`SELECT a.uid,a.username,COUNT(*) AS orders_total,
      SUM(CASE WHEN o.status='completed' THEN 1 ELSE 0 END) AS completed,
      COALESCE(SUM(CASE WHEN o.status='completed' THEN o.total_minor ELSE 0 END),0) AS spend,MAX(o.created_at) AS last_order
    FROM orders o JOIN accounts a ON a.id=o.customer_account_id WHERE o.shop_id=? GROUP BY a.id ORDER BY last_order DESC LIMIT 200`).bind(shopId).all<any>()).results;
  const settings = await getSettings(env, shopId);
  const tiers = settings.enabled ? await effectiveTiers(env, shopId, await isPremium(env, shopId)) : [];
  return json({ loyaltyEnabled: settings.enabled, customers: rows.map(r => {
    const t = settings.enabled ? tierFor(tiers, settings.mode, r.completed, r.spend) : null;
    return { uid: r.uid, username: r.username, ordersTotal: r.orders_total, completed: r.completed, spendMinor: r.spend, lastOrder: r.last_order, tier: t ? { name: t.name, color: t.color, icon: t.icon } : null };
  }) });
}
