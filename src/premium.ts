import type { Env, AuthUser } from "./types";
import { json, error, id, makeRef, randomToken, digest, audit, readJson, cleanText, rateLimit } from "./security";

const DURATIONS = ["1_month", "12_months", "lifetime"];   // plans a shop can BUY (priced in Platform Settings); generated keys may use any whole number of months
/** Smallest allowed key is 1 month. The ceiling is only a date-overflow guard (SQLite dates end in year 9999): 12,000 months is 1,000 years; Lifetime exists for anything longer. */
export const MAX_KEY_MONTHS = 12000;
/** '1_month' -> 1, '12_months' -> 12, '6_months' -> 6; 'lifetime' (or anything else) -> null. */
export const monthsOf = (code: string) => { const m = /^(\d{1,5})_months?$/.exec(code ?? ""); const n = m ? Number(m[1]) : 0; return n >= 1 && n <= MAX_KEY_MONTHS ? n : null; };
const monthsCode = (n: number) => (n === 1 ? "1_month" : `${n}_months`);
const planLabel = (code: string) => (code === "lifetime" ? "Lifetime" : (n => (n === null ? code : n === 1 ? "1 month" : `${n} months`))(monthsOf(code)));
/** SQL for "base + N calendar months" that clamps to the last day of a shorter month (Jan 31 + 1 month = Feb 28/29), keeps the time of day, and works in UTC. */
const addMonthsSql = (base: string, n: string) =>
  `(strftime('%Y-%m-', date(${base},'start of month','+'||${n}||' months')) || printf('%02d', MIN(CAST(strftime('%d',${base}) AS INTEGER), CAST(strftime('%d', date(${base},'start of month','+'||(${n}+1)||' months','-1 day')) AS INTEGER))) || strftime(' %H:%M:%S',${base}))`;
/** An unused activation key stays valid for this long after it is issued. */
const KEY_VALID_HOURS = 48;
const newKeyText = () => "RS-PREM-" + randomToken(16).toUpperCase();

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

/** Turns unused keys that passed their deadline into 'expired' and records each expiry. Safe to call repeatedly. */
export async function expireStaleKeys(env: Env) {
  const rows = (await env.DB.prepare("UPDATE premium_keys SET status='expired' WHERE status='issued' AND expires_at IS NOT NULL AND expires_at <= datetime('now') RETURNING id").all<{ id: string }>()).results;
  for (const r of rows) await audit(env, null, "premium.key.expire", "premium_key", r.id);
}

export async function listPremiumRequests(env: Env) {
  await expireStaleKeys(env);
  const rows = await env.DB.prepare(`SELECT p.id,p.reference,p.target_id,s.name AS shop_name,p.duration_code,p.amount_minor,p.payment_method,p.transaction_reference,p.proof_note,p.status,p.review_note,p.created_at,a.username,
    (SELECT CASE k.status WHEN 'issued' THEN 'unused' ELSE k.status END FROM premium_keys k WHERE k.purchase_request_id=p.id ORDER BY k.created_at DESC LIMIT 1) AS key_status,
    (SELECT k.expires_at FROM premium_keys k WHERE k.purchase_request_id=p.id ORDER BY k.created_at DESC LIMIT 1) AS key_expires_at
    FROM premium_purchase_requests p JOIN accounts a ON a.id=p.buyer_account_id LEFT JOIN shops s ON s.id=p.target_id ORDER BY CASE p.status WHEN 'pending' THEN 0 WHEN 'under_review' THEN 1 ELSE 2 END, p.created_at DESC LIMIT 200`).all();
  return json({ requests: rows.results });
}

/** Issues a customer-bound key for an approved request and drops the notification in the buyer's inbox, in one transaction. */
function deliveryStatements(env: Env, o: { keyId: string; keyHash: string; issuedBy: string; requestId: string; shopName: string; duration: string; guard: string }) {
  const title = "Premium purchase approved";
  const body = `Your ${planLabel(o.duration)} Premium plan for ${o.shopName} is ready. Press “Activate Premium” before the deadline shown; the plan starts only when you activate it.`;
  return [
    env.DB.prepare(`INSERT INTO premium_keys(id,key_hash,kind,purchase_request_id,target_type,target_id,duration_code,recipient_account_id,transferable,issued_by,expires_at)
      SELECT ?,?,'purchase',id,'shop',target_id,duration_code,buyer_account_id,0,?,datetime('now',?) FROM premium_purchase_requests WHERE id=? ${o.guard}`)
      .bind(o.keyId, o.keyHash, o.issuedBy, `+${KEY_VALID_HOURS} hours`, o.requestId),
    env.DB.prepare(`INSERT INTO notifications(id,account_id,title,body,kind,ref_id) SELECT ?,buyer_account_id,?,?,'premium_key',? FROM premium_purchase_requests WHERE id=? ${o.guard}`)
      .bind(id("ntf_"), title, body, o.keyId, o.requestId)
  ];
}

export async function reviewPremiumRequest(request: Request, env: Env, user: AuthUser, requestId: string) {
  const b = await readJson(request);
  if (!b || !["approved", "rejected", "under_review"].includes(b.status)) return error("Invalid review decision.");
  const note = b.note ? cleanText(b.note, 0, 500) : "";
  if (note === null) return error("Note is too long.");
  const req = await env.DB.prepare("SELECT * FROM premium_purchase_requests WHERE id=?").bind(requestId).first<any>();
  if (!req) return error("Purchase request not found.", 404);
  if (["approved", "rejected"].includes(req.status)) return error("This request is already closed.", 409);
  if (b.status !== "approved") {
    const claim = await env.DB.prepare("UPDATE premium_purchase_requests SET status=?,reviewer_account_id=?,review_note=?,updated_at=datetime('now') WHERE id=? AND status IN ('pending','under_review')").bind(b.status, user.id, note, requestId).run();
    if (!claim.meta.changes) return error("This request is already closed.", 409);
    await audit(env, user.id, "premium.purchase_review", "premium_request", requestId, "success", { status: b.status });
    return json({ ok: true });
  }
  // Approval = key + inbox notification + status change in ONE transaction, each guarded by the request still being open.
  // A repeated or concurrent approval therefore inserts nothing and is refused; the key text is never shown to anyone.
  const shop = await env.DB.prepare("SELECT name FROM shops WHERE id=?").bind(req.target_id).first<{ name: string }>();
  const keyId = id("key_"), guard = "AND status IN ('pending','under_review')";
  let res;
  try {
    res = await env.DB.batch([
      ...deliveryStatements(env, { keyId, keyHash: await digest(newKeyText()), issuedBy: user.id, requestId, shopName: shop?.name ?? "your shop", duration: req.duration_code, guard }),
      env.DB.prepare("UPDATE premium_purchase_requests SET status='approved',reviewer_account_id=?,review_note=?,updated_at=datetime('now') WHERE id=? AND status IN ('pending','under_review')").bind(user.id, note, requestId)
    ]);
  } catch { return error("Could not approve this request. Nothing was changed; please try again.", 500); }
  if (!res[2].meta.changes) return error("This request is already closed.", 409);
  await audit(env, user.id, "premium.purchase_review", "premium_request", requestId, "success", { status: "approved" });
  await audit(env, user.id, "premium.key.issue", "premium_request", requestId, "success", { keyId, kind: "purchase" });
  await audit(env, user.id, "premium.key.deliver", "premium_key", keyId, "success", { buyerAccountId: req.buyer_account_id });
  return json({ ok: true, delivered: true, message: `Approved. The buyer was notified in their StoreFront inbox and has ${KEY_VALID_HOURS} hours to activate.` });
}

export async function revokeKeys(env: Env, user: AuthUser, requestId: string) {
  const r = await env.DB.prepare("UPDATE premium_keys SET status='revoked',revoked_at=datetime('now') WHERE purchase_request_id=? AND status='issued'").bind(requestId).run();
  await audit(env, user.id, "premium.key.revoke", "premium_request", requestId, "success", { revoked: r.meta.changes });
  return json({ ok: true, revoked: r.meta.changes });
}

/**
 * The one place Premium is switched on. Used by the inbox "Activate Premium" button and by typed giveaway keys.
 * The claim and the shop update run in one transaction, and the shop update only applies for the attempt that won the claim,
 * so a double click, a retry or two devices can never activate (or extend) twice.
 */
export async function activateKey(env: Env, user: AuthUser, keyId: string, shopIdInput: string | null, via: "inbox" | "key"): Promise<Response> {
  await expireStaleKeys(env);
  const key = await env.DB.prepare("SELECT * FROM premium_keys WHERE id=?").bind(keyId).first<any>();
  if (!key) return error("Activation key is invalid or already used.", 404);
  if (key.status === "redeemed") return error("This Premium activation was already used.", 409);
  if (key.status === "revoked") return error("This Premium activation was cancelled by the platform.", 409);
  if (key.status === "expired" || !key.expires_at || key.expires_at <= new Date().toISOString().slice(0, 19).replace("T", " ")) return error("This Premium activation has expired. Ask the platform for a new one.", 410);
  if (!key.transferable && key.recipient_account_id !== user.id) return error("This Premium activation belongs to a different account.", 403);
  const shopId = key.target_id ?? shopIdInput;
  if (!shopId) return error("Choose which of your shops to activate Premium for.");
  const shop = await env.DB.prepare("SELECT id,premium_lifetime FROM shops WHERE id=? AND owner_account_id=? AND status='active'").bind(shopId, user.id).first<any>();
  if (!shop) return error(key.target_id ? "This activation belongs to a shop you do not own." : "Choose one of your active shops.", 403);
  if (shop.premium_lifetime && key.duration_code !== "lifetime") return error("This shop already has Lifetime Premium, so a timed plan would add nothing.", 409);

  const token = randomToken(12), mine = "EXISTS(SELECT 1 FROM premium_keys WHERE id=?1 AND claim_token=?2)";
  const months = key.duration_code === "lifetime" ? null : monthsOf(key.duration_code);
  if (key.duration_code !== "lifetime" && months === null) return error("This activation has an invalid duration. Ask the platform for a new one.", 409);
  if (months !== null) {
    // Refuse before the key is used if the new end date would not fit in a date (only reachable by stacking absurdly long keys).
    const probe = await env.DB.prepare(`SELECT ${addMonthsSql("CASE WHEN premium_until IS NOT NULL AND premium_until > datetime('now') THEN premium_until ELSE datetime('now') END", "?2")} AS until FROM shops WHERE id=?1`).bind(shopId, months).first<{ until: string | null }>();
    if (!probe?.until) return error("That duration is too long to add to this shop. Nothing was used.", 409);
  }
  // The activation moment is the key's own redeemed_at (set by the claim in the same transaction), never the day the key was generated.
  const act = "(SELECT redeemed_at FROM premium_keys WHERE id=?1 AND claim_token=?2)";
  const base = `CASE WHEN premium_until IS NOT NULL AND premium_until > ${act} THEN premium_until ELSE ${act} END`;
  const apply = months === null
    ? env.DB.prepare(`UPDATE shops SET premium_lifetime=1,premium_until=NULL,updated_at=datetime('now') WHERE id=?3 AND ${mine}`).bind(key.id, token, shopId)
    // Premium time starts at activation; a renewal stacks onto remaining time. Lifetime shops are never touched.
    : env.DB.prepare(`UPDATE shops SET premium_until=${addMonthsSql(base, "?4")},updated_at=datetime('now') WHERE id=?3 AND premium_lifetime=0 AND ${mine}`).bind(key.id, token, shopId, months);
  let res;
  try {
    res = await env.DB.batch([
      env.DB.prepare("UPDATE premium_keys SET status='redeemed',redeemed_at=datetime('now'),redeemed_by=?1,redeemed_shop_id=?2,claim_token=?3 WHERE id=?4 AND status='issued' AND expires_at > datetime('now') AND (transferable=1 OR recipient_account_id=?1)").bind(user.id, shopId, token, key.id),
      apply,
      env.DB.prepare(`UPDATE notifications SET read_at=COALESCE(read_at,datetime('now')) WHERE kind='premium_key' AND ref_id=?1 AND EXISTS(SELECT 1 FROM premium_keys WHERE id=?1 AND claim_token=?2)`).bind(key.id, token)
    ]);
  } catch { return error("Could not activate Premium. Nothing was used; please try again.", 500); }
  if (!res[0].meta.changes) return error("This Premium activation is no longer available (already used, expired or cancelled).", 409);
  await audit(env, user.id, "premium.key.redeem", "premium_key", key.id, "success", { shopId, via, kind: key.kind });
  return json({ ok: true, activated: true, shopId });
}

/** Typed-key path, for giveaway keys the Platform Owner hands out. Purchased keys are never shown, so customers do not use this for them. */
export async function redeemPremiumKey(request: Request, env: Env, user: AuthUser) {
  if (!(await rateLimit(env, `redeem:${user.id}`, 10, 600))) return error("Too many attempts. Please wait a few minutes and try again.", 429);
  const b = await readJson(request);
  if (!b || typeof b.key !== "string" || b.key.length > 100) return error("Enter a valid activation key.");
  const key = await env.DB.prepare("SELECT id FROM premium_keys WHERE key_hash=?").bind(await digest(b.key.trim().toUpperCase())).first<{ id: string }>();
  if (!key) return error("Activation key is invalid or already used.");
  return activateKey(env, user, key.id, typeof b.shopId === "string" ? b.shopId : null, "key");
}

/** Lost, expired or revoked purchase key: issue a fresh customer-bound activation to the buyer's inbox. */
export async function reissueKey(env: Env, user: AuthUser, requestId: string) {
  await expireStaleKeys(env);
  const req = await env.DB.prepare("SELECT p.status,p.duration_code,s.name AS shop_name FROM premium_purchase_requests p LEFT JOIN shops s ON s.id=p.target_id WHERE p.id=?").bind(requestId).first<any>();
  if (!req || req.status !== "approved") return error("Only approved requests can receive a key.", 409);
  const live = await env.DB.prepare("SELECT 1 AS x FROM premium_keys WHERE purchase_request_id=? AND status IN ('issued','redeemed')").bind(requestId).first();
  if (live) return error("This request already has an unused or redeemed key. Revoke the unused key first.", 409);
  const keyId = id("key_");
  try { await env.DB.batch(deliveryStatements(env, { keyId, keyHash: await digest(newKeyText()), issuedBy: user.id, requestId, shopName: req.shop_name ?? "your shop", duration: req.duration_code, guard: "AND status='approved'" })); }
  catch { return error("A key was issued for this request at the same time. Refresh and check its status.", 409); }
  await audit(env, user.id, "premium.key.reissue", "premium_request", requestId, "success", { keyId });
  await audit(env, user.id, "premium.key.deliver", "premium_key", keyId, "success");
  return json({ ok: true, delivered: true, message: `A new activation was sent to the buyer's inbox. It is valid for ${KEY_VALID_HOURS} hours.` });
}

/** Platform Owner only (route-guarded): create giveaway/promotional keys. Generating never activates Premium. */
export async function generateKeys(request: Request, env: Env, user: AuthUser) {
  const b = await readJson(request);
  const num = (v: unknown, d: number) => (v === undefined || v === null || v === "" ? d : Number(v));
  const count = num(b?.count, 1), hours = num(b?.validityHours, KEY_VALID_HOURS), label = b?.label ? cleanText(b.label, 0, 120) : "";
  // Duration is validated here, never trusted from the browser: "lifetime", or a whole number of months >= 1 (legacy plan codes still accepted).
  const months = b?.durationMonths === undefined || b?.durationMonths === null || b?.durationMonths === "" ? (typeof b?.duration === "string" ? monthsOf(b.duration) : null) : Number(b.durationMonths);
  const lifetime = b?.duration === "lifetime" && (b?.durationMonths === undefined || b?.durationMonths === null || b?.durationMonths === "");
  if (!lifetime && (months === null || !Number.isInteger(months) || months < 1))
    return error("Choose Lifetime, or a whole number of months of at least 1.");
  if (!lifetime && months !== null && months > MAX_KEY_MONTHS) return error(`The longest timed key is ${MAX_KEY_MONTHS} months (a date-range limit). Use Lifetime for anything longer.`);
  if (!b || !Number.isInteger(count) || count < 1 || count > 50 || !Number.isInteger(hours) || hours < 1 || hours > 720 || label === null)
    return error("Choose a quantity from 1 to 50, a validity of 1-720 hours and a label under 120 characters.");
  const durationCode = lifetime ? "lifetime" : monthsCode(months as number);
  const uname = typeof b.recipientUsername === "string" ? b.recipientUsername.trim() : "";
  let recipientId: string | null = null;
  if (uname) {
    if (count !== 1) return error("A key for a named recipient must be generated one at a time.");
    const acc = await env.DB.prepare("SELECT id FROM accounts WHERE lower(username)=lower(?) AND status='active'").bind(uname).first<{ id: string }>();
    if (!acc) return error("No active account has that username.", 404);
    recipientId = acc.id;
  }
  const transferable = b.transferable === true;
  if (!recipientId && !transferable) return error("Name a recipient, or explicitly mark these keys as transferable so anyone holding one can redeem it.");
  const items = Array.from({ length: count }, () => ({ id: id("key_"), text: newKeyText() }));
  await env.DB.batch(await Promise.all(items.map(async k => env.DB.prepare(
    `INSERT INTO premium_keys(id,key_hash,kind,duration_code,recipient_account_id,transferable,label,issued_by,expires_at) VALUES(?,?,'giveaway',?,?,?,?,?,datetime('now',?))`)
    .bind(k.id, await digest(k.text), durationCode, recipientId, transferable ? 1 : 0, label, user.id, `+${hours} hours`))));
  const first = await env.DB.prepare("SELECT expires_at FROM premium_keys WHERE id=?").bind(items[0].id).first<{ expires_at: string }>();
  await audit(env, user.id, "premium.key.generate", "premium_key", items[0].id, "success", { count, duration: durationCode, label, recipient: uname || null, transferable, keyIds: items.map(k => k.id) });
  return json({ ok: true, keys: items.map(k => k.text), expiresAt: first?.expires_at ?? null, message: "Copy these keys now. Only their hashes are stored, so they cannot be shown again." }, 201);
}

/** Platform Owner only: key history (never exposes key text or hashes). */
export async function listKeys(env: Env) {
  await expireStaleKeys(env);
  const rows = await env.DB.prepare(`SELECT k.id,k.kind,CASE k.status WHEN 'issued' THEN 'unused' ELSE k.status END AS status,k.duration_code,k.label,k.transferable,k.expires_at,k.redeemed_at,k.revoked_at,k.created_at,
      r.username AS recipient_username,rb.username AS redeemed_by_username,s.name AS shop_name,p.reference AS purchase_reference
    FROM premium_keys k LEFT JOIN accounts r ON r.id=k.recipient_account_id LEFT JOIN accounts rb ON rb.id=k.redeemed_by
      LEFT JOIN shops s ON s.id=COALESCE(k.redeemed_shop_id,k.target_id) LEFT JOIN premium_purchase_requests p ON p.id=k.purchase_request_id
    ORDER BY k.created_at DESC LIMIT 300`).all();
  return json({ keys: rows.results });
}

/** Platform Owner only: revoke one unused key. */
export async function revokeKey(env: Env, user: AuthUser, keyId: string) {
  await expireStaleKeys(env);
  const r = await env.DB.prepare("UPDATE premium_keys SET status='revoked',revoked_at=datetime('now') WHERE id=? AND status='issued'").bind(keyId).run();
  if (!r.meta.changes) return error("Only unused keys can be revoked.", 409);
  await audit(env, user.id, "premium.key.revoke", "premium_key", keyId);
  return json({ ok: true });
}

export async function listEntitlements(env: Env) {
  const rows = await env.DB.prepare(`SELECT s.id,s.uid,s.name,s.premium_until,s.premium_lifetime,s.premium_suspended,s.status,a.username AS owner_username,
    (SELECT COUNT(*) FROM premium_keys k WHERE k.target_id=s.id AND k.status='issued' AND k.expires_at > datetime('now')) AS unused_keys
    FROM shops s JOIN accounts a ON a.id=s.owner_account_id WHERE s.premium_lifetime=1 OR s.premium_until IS NOT NULL OR s.premium_suspended=1
    ORDER BY s.updated_at DESC LIMIT 300`).all();
  return json({ entitlements: rows.results });
}
