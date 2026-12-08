import type { Env, AuthUser } from "./types";
import { json, error, id, makeRef, randomToken, digest, audit, readJson, cleanText } from "./security";

const DURATIONS = ["1_month", "12_months", "lifetime"];

async function setting(env: Env, key: string) {
  return (await env.DB.prepare("SELECT value FROM platform_settings WHERE key=?").bind(key).first<{ value: string }>())?.value ?? "";
}

/** Public-to-logged-in: what Premium Shop costs and how to pay. */
export async function premiumInfo(env: Env) {
  const rows = (await env.DB.prepare("SELECT key,value FROM platform_settings WHERE key LIKE 'premium_%' OR key='shop_premium_enabled'").all<any>()).results;
  const m = Object.fromEntries(rows.map(r => [r.key, r.value]));
  const price = (k: string) => (/^\d+$/.test(m[k] ?? "") ? Number(m[k]) : null);
  // A duration is offered only if the Platform Owner set a price AND left it available.
  const prices: Record<string, number | null> = {};
  for (const d of DURATIONS) prices[d] = m[`premium_available_${d}`] === "false" ? null : price(`premium_price_${d}`);
  return json({
    salesEnabled: m.premium_sales_enabled === "true" && m.shop_premium_enabled === "true",
    prices,
    paymentInstructions: m.premium_payment_instructions ?? "", currency: "PHP"
  });
}

export async function myPremiumRequests(env: Env, user: AuthUser) {
  const rows = await env.DB.prepare(`SELECT p.reference,p.target_id,s.name AS shop_name,p.duration_code,p.amount_minor,p.status,p.review_note,p.created_at FROM premium_purchase_requests p LEFT JOIN shops s ON s.id=p.target_id WHERE p.buyer_account_id=? ORDER BY p.created_at DESC LIMIT 50`).bind(user.id).all();
  return json({ requests: rows.results });
}

export async function createPremiumRequest(request: Request, env: Env, user: AuthUser) {
  if (await setting(env, "premium_sales_enabled") !== "true" || await setting(env, "shop_premium_enabled") !== "true") return error("Premium Shop purchases are not open yet.", 503);
  const b = await readJson(request);
  const method = cleanText(b?.paymentMethod, 2, 80), txn = b?.transactionReference ? cleanText(b.transactionReference, 0, 120) : "", note = b?.proofNote ? cleanText(b.proofNote, 0, 500) : "";
  if (!b || b.targetType !== "shop" || typeof b.targetId !== "string" || !DURATIONS.includes(b.duration) || !method || txn === null || note === null) return error("Choose a shop, a plan and a payment method.");
  // Premium belongs to one shop; account-level Premium is not sold.
  const shop = await env.DB.prepare("SELECT id FROM shops WHERE id=? AND owner_account_id=? AND status='active'").bind(b.targetId, user.id).first();
  if (!shop) return error("Shop not found.", 404);
  const open = await env.DB.prepare("SELECT 1 AS x FROM premium_purchase_requests WHERE target_id=? AND status IN ('pending','under_review')").bind(b.targetId).first();
  if (open) return error("This shop already has a Premium request awaiting review.", 409);
  if (await setting(env, `premium_available_${b.duration}`) === "false") return error("That plan is currently unavailable.", 409);
  const raw = await setting(env, `premium_price_${b.duration}`);
  if (!/^\d+$/.test(raw) || Number(raw) < 1) return error("This plan is not configured yet.", 503);
  const ref = makeRef("PREM-"), requestId = id("ppr_");
  await env.DB.prepare(`INSERT INTO premium_purchase_requests(id,reference,buyer_account_id,target_type,target_id,duration_code,amount_minor,payment_method,transaction_reference,proof_note) VALUES(?,?,?,?,?,?,?,?,?,?)`)
    .bind(requestId, ref, user.id, "shop", b.targetId, b.duration, Number(raw), method, txn, note).run();
  await audit(env, user.id, "premium.purchase_request", "premium_request", requestId);
  return json({ ok: true, reference: ref, status: "pending", amountMinor: Number(raw), currency: "PHP" }, 201);
}

export async function listPremiumRequests(env: Env) {
  const rows = await env.DB.prepare(`SELECT p.id,p.reference,p.target_id,s.name AS shop_name,p.duration_code,p.amount_minor,p.payment_method,p.transaction_reference,p.proof_note,p.status,p.review_note,p.created_at,a.username
    FROM premium_purchase_requests p JOIN accounts a ON a.id=p.buyer_account_id LEFT JOIN shops s ON s.id=p.target_id ORDER BY CASE p.status WHEN 'pending' THEN 0 WHEN 'under_review' THEN 1 ELSE 2 END, p.created_at DESC LIMIT 200`).all();
  return json({ requests: rows.results });
}

export async function reviewPremiumRequest(request: Request, env: Env, user: AuthUser, requestId: string) {
  const b = await readJson(request);
  if (!b || !["approved", "rejected", "under_review"].includes(b.status)) return error("Invalid review decision.");
  const note = b.note ? cleanText(b.note, 0, 500) : "";
  if (note === null) return error("Note is too long.");
  const req = await env.DB.prepare("SELECT * FROM premium_purchase_requests WHERE id=?").bind(requestId).first<any>();
  if (!req) return error("Purchase request not found.", 404);
  if (["approved", "rejected"].includes(req.status)) return error("This request is already closed.", 409);
  const claim = await env.DB.prepare("UPDATE premium_purchase_requests SET status=?,reviewer_account_id=?,review_note=?,updated_at=datetime('now') WHERE id=? AND status IN ('pending','under_review')").bind(b.status, user.id, note, requestId).run();
  if (!claim.meta.changes) return error("This request is already closed.", 409);
  if (b.status !== "approved") { await audit(env, user.id, "premium.purchase_review", "premium_request", requestId, "success", { status: b.status }); return json({ ok: true }); }
  // Approval issues one single-use key. Only its hash is stored; the owner delivers it to the buyer.
  const rawKey = "RS-PREM-" + randomToken(16).toUpperCase();
  await env.DB.prepare("INSERT INTO premium_keys(id,key_hash,purchase_request_id,target_type,target_id,duration_code) VALUES(?,?,?,?,?,?)").bind(id("key_"), await digest(rawKey), requestId, "shop", req.target_id, req.duration_code).run();
  await audit(env, user.id, "premium.key.issue", "premium_request", requestId);
  return json({ ok: true, activationKey: rawKey, message: "Copy this key now and send it to the buyer. It will not be shown again." });
}

export async function revokeKeys(env: Env, user: AuthUser, requestId: string) {
  const r = await env.DB.prepare("UPDATE premium_keys SET status='revoked' WHERE purchase_request_id=? AND status='issued'").bind(requestId).run();
  await audit(env, user.id, "premium.key.revoke", "premium_request", requestId, "success", { revoked: r.meta.changes });
  return json({ ok: true, revoked: r.meta.changes });
}

export async function redeemPremiumKey(request: Request, env: Env, user: AuthUser) {
  const b = await readJson(request);
  if (!b || typeof b.key !== "string" || b.key.length > 100) return error("Enter a valid activation key.");
  const hash = await digest(b.key.trim().toUpperCase());
  const key = await env.DB.prepare("SELECT * FROM premium_keys WHERE key_hash=? AND status='issued'").bind(hash).first<any>();
  if (!key) return error("Activation key is invalid or already used.");
  const shop = await env.DB.prepare("SELECT id FROM shops WHERE id=? AND owner_account_id=? AND status='active'").bind(key.target_id, user.id).first();
  if (!shop) return error("This key belongs to a shop you do not own.", 403);
  // Atomic claim: only one redemption can ever flip issued -> redeemed.
  const claim = await env.DB.prepare("UPDATE premium_keys SET status='redeemed',redeemed_at=datetime('now') WHERE id=? AND status='issued'").bind(key.id).run();
  if (!claim.meta.changes) return error("Activation key is invalid or already used.");
  try {
    if (key.duration_code === "lifetime") {
      await env.DB.prepare("UPDATE shops SET premium_lifetime=1,premium_until=NULL,updated_at=datetime('now') WHERE id=?").bind(key.target_id).run();
    } else {
      // Renewals stack onto the remaining time; expired Premium starts from now. Lifetime shops are untouched.
      const mod = key.duration_code === "1_month" ? "+1 months" : "+12 months";
      await env.DB.prepare(`UPDATE shops SET premium_until=CASE WHEN premium_until IS NOT NULL AND premium_until > datetime('now') THEN datetime(premium_until,?1) ELSE datetime('now',?1) END,updated_at=datetime('now') WHERE id=? AND premium_lifetime=0`).bind(mod, key.target_id).run();
    }
  } catch {
    await env.DB.prepare("UPDATE premium_keys SET status='issued',redeemed_at=NULL WHERE id=?").bind(key.id).run();
    return error("Could not activate Premium. Your key was not used; please try again.", 500);
  }
  await audit(env, user.id, "premium.key.redeem", "premium_key", key.id, "success", { shopId: key.target_id });
  return json({ ok: true, activated: true });
}

/** Lost or revoked key: issue a fresh key for an approved request that has no usable or redeemed key. */
export async function reissueKey(env: Env, user: AuthUser, requestId: string) {
  const req = await env.DB.prepare("SELECT target_id,duration_code,status FROM premium_purchase_requests WHERE id=?").bind(requestId).first<any>();
  if (!req || req.status !== "approved") return error("Only approved requests can receive a key.", 409);
  const live = await env.DB.prepare("SELECT 1 AS x FROM premium_keys WHERE purchase_request_id=? AND status IN ('issued','redeemed')").bind(requestId).first();
  if (live) return error("This request already has an unused or redeemed key. Revoke the unused key first.", 409);
  const rawKey = "RS-PREM-" + randomToken(16).toUpperCase();
  await env.DB.prepare("INSERT INTO premium_keys(id,key_hash,purchase_request_id,target_type,target_id,duration_code) VALUES(?,?,?,?,?,?)").bind(id("key_"), await digest(rawKey), requestId, "shop", req.target_id, req.duration_code).run();
  await audit(env, user.id, "premium.key.reissue", "premium_request", requestId);
  return json({ ok: true, activationKey: rawKey, message: "Copy this key now and send it to the buyer. It will not be shown again." });
}
export async function listEntitlements(env: Env) {
  const rows = await env.DB.prepare(`SELECT s.id,s.uid,s.name,s.premium_until,s.premium_lifetime,s.premium_suspended,s.status,a.username AS owner_username,
    (SELECT COUNT(*) FROM premium_keys k WHERE k.target_id=s.id AND k.status='issued') AS unused_keys
    FROM shops s JOIN accounts a ON a.id=s.owner_account_id WHERE s.premium_lifetime=1 OR s.premium_until IS NOT NULL OR s.premium_suspended=1
    ORDER BY s.updated_at DESC LIMIT 300`).all();
  return json({ entitlements: rows.results });
}
