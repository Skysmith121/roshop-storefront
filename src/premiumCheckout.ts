import type { Env, AuthUser } from "./types";
import { json, id, makeRef, randomToken, audit, readJson, cleanText, rateLimit, activeBucket } from "./security";
import { imageInfo, proofType } from "./images";
import { DURATIONS, monthsOf, planLabel, addMonthsSql } from "./premium";

/* ================= Premium payment-session checkout =================
   Flow: public Premium page -> POST checkout session (server-side, one account + one shop, 30 minutes) -> customer sees the Platform Owner's
   payment methods INSIDE the session only -> uploads proof + reference (one submission per session) -> ticket in Orders > Premium Activation
   -> Platform Owner marks Under Review / Approves / Rejects. Approval switches Premium on, starting at approval time.

   Rules this file follows:
   - Every session request re-checks the signed-in account AND expiry in SQL. A session that belongs to someone else answers exactly like one that does not exist.
   - Payment instructions and QR images are never returned by a public route; only by a session the caller owns (or the Platform Owner's own settings screens).
   - R2 discipline: a QR is written to R2 only when its SHA-256 changed; reads answer If-None-Match with 304 before touching R2; proof objects are written once per submission.
   - No polling or scheduled work lives here. */

const SESSION_MINUTES = 30;
const PROOF_MAX_BYTES = 3 * 1024 * 1024;
const QR_MAX_BYTES = 1024 * 1024, QR_MIN_PX = 100, QR_MAX_PX = 4096;
const MAX_METHODS = 20;
const SESSION_RE = /^pcs_[a-f0-9]{32}$/, TICKET_RE = /^pat_[a-f0-9]{32}$/, METHOD_RE = /^(ppm_[a-f0-9]{32}|ppm_legacy)$/;
const REF_RE = /^[A-Za-z0-9][A-Za-z0-9 \-_/.#]{2,38}[A-Za-z0-9]$/;          // 4-40 characters, letters/digits with a few separators
const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
const SETUP_MSG = "Premium checkout is not set up in the database yet. Apply migrations/0009_premium_checkout.sql in the D1 console, then try again.";
const NOT_AVAILABLE = "This checkout session is not available.";
const NOINDEX = { "x-robots-tag": "noindex, nofollow, noarchive" };
const ACTIVE = ["submitted", "under_review"];

const ok = (data: unknown, status = 200) => json(data, status, NOINDEX);
const fail = (message: string, status = 400) => json({ error: message }, status, NOINDEX);
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "method";
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
const nowSql = () => new Date().toISOString().slice(0, 19).replace("T", " ");

/** A missing migration must produce a clear message, never a bare 500. */
async function guarded(fn: () => Promise<Response>): Promise<Response> {
  try { return await fn(); }
  catch (e) { if (/no such (table|column)/i.test(String(e))) return fail(SETUP_MSG, 503); throw e; }
}
const ownerOnly = (user: AuthUser) => user.role === "platform_owner";

/* ---------- shared row shapes ---------- */
const ticketOut = (r: any) => ({
  id: r.id, requestId: r.request_id, shopId: r.shop_id, shopName: r.shop_name, duration: r.duration_code, durationLabel: planLabel(r.duration_code),
  amountMinor: r.amount_minor, methodLabel: r.method_label, referenceNumber: r.reference_number, status: r.status,
  rejectionReason: r.status === "rejected" ? r.rejection_reason : "", submittedAt: r.submitted_at, statusUpdatedAt: r.status_updated_at,
  approvedAt: r.approved_at ?? null, premiumStartsAt: r.premium_starts_at ?? null, premiumEndsAt: r.premium_ends_at ?? null, proofMime: r.proof_mime
});
const TICKET_COLS = `t.id,t.request_id,t.shop_id,s.name AS shop_name,t.duration_code,t.amount_minor,t.method_label,t.reference_number,t.status,t.rejection_reason,
  t.submitted_at,t.status_updated_at,t.approved_at,t.premium_starts_at,t.premium_ends_at,t.proof_mime`;

/** Queues an orphaned R2 object for deletion (R2 deletes are free) and tries once right away; the existing cron retries failures. */
async function dropObject(env: Env, key: string) {
  await env.DB.prepare("INSERT INTO object_cleanup(id,bucket,object_key) VALUES(?,?,?)").bind(id("clr_"), "proofs", key).run();
  try { await env.PAYMENT_PROOFS?.delete(key); await env.DB.prepare("DELETE FROM object_cleanup WHERE object_key=?").bind(key).run(); } catch { /* retried by processObjectCleanup */ }
}

/* =====================================================================
   Customer: checkout sessions
   ===================================================================== */
type Sess = { id: string; shop_id: string; duration_code: string; amount_minor: number; status: string; ticket_id: string | null; expires_at: string; expired: number; secs: number; shop_name: string };

/** Loads a session ONLY if it belongs to this account. Anything else is "not found", so a shared link reveals nothing. */
async function loadSession(env: Env, user: AuthUser, sid: string): Promise<Sess | null> {
  if (!SESSION_RE.test(sid)) return null;
  return env.DB.prepare(`SELECT s.id,s.shop_id,s.duration_code,s.amount_minor,s.status,s.ticket_id,s.expires_at,
      (s.expires_at <= datetime('now')) AS expired, CAST(strftime('%s',s.expires_at)-strftime('%s','now') AS INTEGER) AS secs, sh.name AS shop_name
    FROM premium_checkout_sessions s JOIN shops sh ON sh.id=s.shop_id WHERE s.id=? AND s.account_id=?`).bind(sid, user.id).first<Sess>();
}
async function activeMethods(env: Env) {
  return (await env.DB.prepare("SELECT id,label,instructions,qr_mime,qr_updated_at,qr_object_key FROM premium_payment_methods WHERE active=1 ORDER BY sort_order,created_at").all<any>()).results;
}

export function createSession(request: Request, env: Env, user: AuthUser) {
  return guarded(async () => {
    const b = await readJson(request);
    if (!b || typeof b.shopId !== "string" || typeof b.duration !== "string" || !DURATIONS.includes(b.duration)) return fail("Choose a shop and a plan.");
    if (!await rateLimit(env, `pcs:${user.id}`, 10, 3600)) return fail("Too many checkout attempts. Please wait a while and try again.", 429);
    const set = Object.fromEntries((await env.DB.prepare("SELECT key,value FROM platform_settings WHERE key IN ('premium_sales_enabled','shop_premium_enabled',?,?)").bind(`premium_available_${b.duration}`, `premium_price_${b.duration}`).all<any>()).results.map(r => [r.key, r.value]));
    if (set.premium_sales_enabled !== "true" || set.shop_premium_enabled !== "true") return fail("Premium Shop purchases are not open yet.", 503);
    const methods = (await env.DB.prepare("SELECT COUNT(*) AS n FROM premium_payment_methods WHERE active=1").first<{ n: number }>())?.n ?? 0;
    if (!methods) return fail("Premium payments are unavailable right now because no payment instructions have been set up. Please try again later.", 503);
    if (!await activeBucket(env, "proofs")) return fail("Premium payments are unavailable right now because proof uploads are not enabled. Please try again later.", 503);
    const shop = await env.DB.prepare("SELECT id,premium_lifetime FROM shops WHERE id=? AND owner_account_id=? AND status='active'").bind(b.shopId, user.id).first<{ id: string; premium_lifetime: number }>();
    if (!shop) return fail("Shop not found.", 404);
    if (shop.premium_lifetime) return fail("This shop already has Lifetime Premium.", 409);
    if (set[`premium_available_${b.duration}`] === "false") return fail("That plan is currently unavailable.", 409);
    const raw = set[`premium_price_${b.duration}`] ?? "";
    if (!/^\d+$/.test(raw) || Number(raw) < 1) return fail("This plan is not configured yet.", 503);
    const live = await env.DB.prepare("SELECT request_id FROM premium_activation_tickets WHERE shop_id=? AND status IN ('submitted','under_review')").bind(shop.id).first<{ request_id: string }>();
    if (live) return fail(`This shop already has a Premium activation request awaiting review (${live.request_id}).`, 409);
    const legacy = await env.DB.prepare("SELECT 1 AS x FROM premium_purchase_requests WHERE target_id=? AND status IN ('pending','under_review')").bind(shop.id).first();
    if (legacy) return fail("This shop already has an older Premium request awaiting review.", 409);

    const sid = "pcs_" + randomToken(16);
    await env.DB.batch([
      // One live session per account + shop: starting again closes the previous one.
      env.DB.prepare("UPDATE premium_checkout_sessions SET status='cancelled' WHERE account_id=? AND shop_id=? AND status='open'").bind(user.id, shop.id),
      env.DB.prepare("DELETE FROM premium_checkout_sessions WHERE account_id=? AND ticket_id IS NULL AND status IN ('open','cancelled') AND expires_at < datetime('now','-7 days')").bind(user.id),
      env.DB.prepare("INSERT INTO premium_checkout_sessions(id,account_id,shop_id,duration_code,amount_minor,expires_at) VALUES(?,?,?,?,?,datetime('now',?))")
        .bind(sid, user.id, shop.id, b.duration, Number(raw), `+${SESSION_MINUTES} minutes`)
    ]);
    await audit(env, user.id, "premium.checkout.start", "premium_checkout", sid, "success", { shopId: shop.id, duration: b.duration });
    const row = await env.DB.prepare("SELECT expires_at FROM premium_checkout_sessions WHERE id=?").bind(sid).first<{ expires_at: string }>();
    return ok({ ok: true, sessionId: sid, expiresAt: row?.expires_at ?? null, minutes: SESSION_MINUTES }, 201);
  });
}

export function getSession(env: Env, user: AuthUser, sid: string) {
  return guarded(async () => {
    const s = await loadSession(env, user, sid);
    if (!s) return fail(NOT_AVAILABLE, 404);
    if (s.status === "cancelled") return fail("This checkout session was closed. Please start a new one.", 410);
    if (s.status === "submitted") {
      const t = s.ticket_id ? await env.DB.prepare("SELECT id,request_id FROM premium_activation_tickets WHERE id=? AND account_id=?").bind(s.ticket_id, user.id).first<any>() : null;
      return ok({ status: "submitted", ticket: t ? { id: t.id, requestId: t.request_id } : null });
    }
    if (s.expired) return fail("This checkout session has expired. Please start a new one.", 410);
    const methods = await activeMethods(env), bucket = !!(await activeBucket(env, "proofs"));
    return ok({
      status: "open",
      session: { id: s.id, shopName: s.shop_name, duration: s.duration_code, durationLabel: planLabel(s.duration_code), amountMinor: s.amount_minor, currency: "PHP", expiresAt: s.expires_at, secondsLeft: Math.max(0, s.secs) },
      // Instructions and QR descriptors are returned here and nowhere public. The QR image itself is a separate session-checked request.
      methods: methods.map(m => ({ id: m.id, label: m.label, instructions: m.instructions, qr: m.qr_object_key ? { v: m.qr_updated_at, mime: m.qr_mime } : null })),
      submissionAvailable: methods.length > 0 && bucket,
      unavailableMessage: !methods.length ? "Premium payments are unavailable right now because no payment instructions have been set up. Please try again later." : !bucket ? "Premium payments are unavailable right now because proof uploads are not enabled. Please try again later." : ""
    });
  });
}

export function cancelSession(env: Env, user: AuthUser, sid: string) {
  return guarded(async () => {
    if (!SESSION_RE.test(sid)) return fail(NOT_AVAILABLE, 404);
    const r = await env.DB.prepare("UPDATE premium_checkout_sessions SET status='cancelled' WHERE id=? AND account_id=? AND status='open'").bind(sid, user.id).run();
    return r.meta.changes ? ok({ ok: true }) : fail(NOT_AVAILABLE, 404);
  });
}

/* ---------- QR serving (shared by the customer session route and the Owner's settings preview) ---------- */
async function serveQr(request: Request, env: Env, m: any) {
  const download = new URL(request.url).searchParams.get("download") === "1";
  const etag = `"pqr-${String(m.qr_sha256).slice(0, 32)}"`;
  // no-cache = the browser revalidates on every use (so authorization is re-checked), and a matching ETag is answered with 304 WITHOUT reading R2.
  const headers: Record<string, string> = { etag, "cache-control": "private, no-cache", vary: "Cookie", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox", ...NOINDEX };
  if (!download && (request.headers.get("if-none-match") || "").split(",").map(t => t.trim()).includes(etag)) return new Response(null, { status: 304, headers });
  const obj = await env.PAYMENT_PROOFS?.get(m.qr_object_key);
  if (!obj) return fail("The payment QR could not be loaded.", 404);
  headers["content-type"] = m.qr_mime; headers["content-length"] = String(obj.size);
  headers["content-disposition"] = download ? `attachment; filename="${slug(m.label)}-payment-qr.${EXT[m.qr_mime] ?? "png"}"` : "inline";
  return new Response(obj.body, { headers });
}

export function sessionQr(request: Request, env: Env, user: AuthUser, sid: string, methodId: string) {
  return guarded(async () => {
    const s = await loadSession(env, user, sid);
    if (!s || s.status !== "open" || s.expired || !METHOD_RE.test(methodId)) return fail("Payment QR not available.", 404);
    const m = await env.DB.prepare("SELECT label,qr_object_key,qr_mime,qr_sha256 FROM premium_payment_methods WHERE id=? AND active=1 AND qr_object_key IS NOT NULL").bind(methodId).first<any>();
    return m ? serveQr(request, env, m) : fail("Payment QR not available.", 404);
  });
}

/* =====================================================================
   Customer: proof submission (one per session)
   ===================================================================== */
export function submitProof(request: Request, env: Env, user: AuthUser, sid: string) {
  return guarded(async () => {
    if (!await rateLimit(env, `pcs-submit:${user.id}`, 20, 3600)) return fail("Too many submissions. Please wait a while and try again.", 429);
    let form: FormData; try { form = await request.formData(); } catch { return fail("Invalid upload."); }
    const s = await loadSession(env, user, sid);
    if (!s) return fail(NOT_AVAILABLE, 404);
    if (s.status === "submitted") return fail("This session already has a submitted request. Check Orders > Premium Activation.", 409);
    if (s.status === "cancelled") return fail("This checkout session was closed. Please start a new one.", 410);
    if (s.expired) return fail("This checkout session has expired. Please start a new one.", 410);
    const bucket = await activeBucket(env, "proofs");
    const count = (await env.DB.prepare("SELECT COUNT(*) AS n FROM premium_payment_methods WHERE active=1").first<{ n: number }>())?.n ?? 0;
    if (!count) return fail("Premium payments are unavailable right now because no payment instructions have been set up.", 503);
    if (!bucket) return fail("Premium payments are unavailable right now because proof uploads are not enabled.", 503);

    const methodId = String(form.get("methodId") || ""), file = form.get("file");
    const ref = cleanText(form.get("reference"), 4, 40);
    const method = METHOD_RE.test(methodId) ? await env.DB.prepare("SELECT id,label FROM premium_payment_methods WHERE id=? AND active=1").bind(methodId).first<{ id: string; label: string }>() : null;
    if (!method) return fail("Choose the payment method you used.");
    if (!ref || !REF_RE.test(ref)) return fail("Enter the transaction reference number exactly as shown on your receipt (4-40 letters, numbers, spaces, - _ / . #).");
    const norm = ref.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (norm.length < 4) return fail("The reference number is too short.");
    if (!(file instanceof File) || file.size < 1) return fail("Attach your payment proof (a screenshot, photo or PDF).");
    if (file.size > PROOF_MAX_BYTES) return fail("The proof file must be 3 MB or smaller.");

    // Cheap checks first so a refused submission never costs an R2 write.
    const shop = await env.DB.prepare("SELECT premium_lifetime FROM shops WHERE id=? AND owner_account_id=? AND status='active'").bind(s.shop_id, user.id).first<{ premium_lifetime: number }>();
    if (!shop) return fail("Shop not found.", 404);
    if (shop.premium_lifetime) return fail("This shop already has Lifetime Premium.", 409);
    if (await env.DB.prepare("SELECT 1 AS x FROM premium_activation_tickets WHERE shop_id=? AND status IN ('submitted','under_review')").bind(s.shop_id).first()) return fail("This shop already has a Premium activation request awaiting review.", 409);
    if (await env.DB.prepare("SELECT 1 AS x FROM premium_activation_tickets WHERE reference_norm=? AND status IN ('submitted','under_review','approved')").bind(norm).first()) return fail("That reference number is already attached to another Premium request.", 409);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const mime = proofType(bytes);                                  // decided from the file content, never the declared type
    if (!mime) return fail("Only JPEG, PNG, WebP or PDF files are accepted.");

    const ticketId = "pat_" + randomToken(16), requestId = makeRef("PA-"), key = `premium-proofs/${ticketId}/${crypto.randomUUID()}`;
    await bucket.put(key, bytes, { httpMetadata: { contentType: mime } });          // the only R2 write of a submission
    let res: D1Result[];
    try {
      res = await env.DB.batch([
        // 1) Claim the session. Only one concurrent attempt can win this; it also re-checks expiry at the moment of submission.
        env.DB.prepare("UPDATE premium_checkout_sessions SET status='submitted',ticket_id=?1 WHERE id=?2 AND account_id=?3 AND status='open' AND expires_at > datetime('now')").bind(ticketId, sid, user.id),
        // 2) The ticket copies shop, plan and price from the SERVER-side session (never from the browser), and exists only if step 1 won.
        env.DB.prepare(`INSERT INTO premium_activation_tickets(id,request_id,session_id,account_id,shop_id,duration_code,amount_minor,method_id,method_label,reference_number,reference_norm,proof_object_key,proof_mime,proof_size_bytes)
          SELECT ?,?,id,account_id,shop_id,duration_code,amount_minor,?,?,?,?,?,?,? FROM premium_checkout_sessions WHERE id=? AND ticket_id=?`)
          .bind(ticketId, requestId, method.id, method.label, ref, norm, key, mime, bytes.length, sid, ticketId),
        env.DB.prepare("INSERT INTO premium_ticket_events(id,ticket_id,event,actor_account_id,note) SELECT ?,?,'submitted',?,'' WHERE EXISTS (SELECT 1 FROM premium_activation_tickets WHERE id=?)").bind(id("pte_"), ticketId, user.id, ticketId)
      ]);
    } catch (e) {
      await bucket.delete(key).catch(() => {});
      const m = String(e);
      if (/reference_norm/.test(m)) return fail("That reference number is already attached to another Premium request.", 409);
      if (/premium_activation_tickets\.shop_id/.test(m)) return fail("This shop already has a Premium activation request awaiting review.", 409);
      if (/UNIQUE/i.test(m)) return fail("This session already has a submitted request.", 409);
      console.error("Premium submission failed", m);
      return fail("Could not save your submission. Nothing was sent; please try again.", 500);
    }
    if (!res[0].meta.changes) { await bucket.delete(key).catch(() => {}); return fail("This checkout session is no longer available (it expired or was already submitted).", 409); }
    await audit(env, user.id, "premium.activation.submit", "premium_ticket", ticketId, "success", { requestId, shopId: s.shop_id, duration: s.duration_code });
    return ok({ ok: true, ticket: { id: ticketId, requestId, status: "submitted" } }, 201);
  });
}

/* =====================================================================
   Customer: tracking and proof access
   ===================================================================== */
export function myTickets(env: Env, user: AuthUser) {
  return guarded(async () => {
    const [t, s] = await Promise.all([
      env.DB.prepare(`SELECT ${TICKET_COLS} FROM premium_activation_tickets t JOIN shops s ON s.id=t.shop_id WHERE t.account_id=? ORDER BY t.submitted_at DESC,t.id LIMIT 50`).bind(user.id).all<any>(),
      env.DB.prepare(`SELECT s.id,sh.name AS shop_name,s.duration_code,s.amount_minor,s.expires_at,CAST(strftime('%s',s.expires_at)-strftime('%s','now') AS INTEGER) AS secs
        FROM premium_checkout_sessions s JOIN shops sh ON sh.id=s.shop_id WHERE s.account_id=? AND s.status='open' AND s.expires_at > datetime('now') ORDER BY s.created_at DESC LIMIT 5`).bind(user.id).all<any>()
    ]);
    return ok({
      tickets: t.results.map(ticketOut),
      sessions: s.results.map(r => ({ id: r.id, shopName: r.shop_name, durationLabel: planLabel(r.duration_code), amountMinor: r.amount_minor, expiresAt: r.expires_at, secondsLeft: Math.max(0, r.secs) }))
    });
  });
}

/** Lightweight status check for the tickets the browser is currently watching (own records only). One small D1 read, no R2. */
export function ticketStatus(env: Env, user: AuthUser, url: URL) {
  return guarded(async () => {
    const ids = (url.searchParams.get("ids") || "").split(",").filter(x => TICKET_RE.test(x)).slice(0, 10);
    if (!ids.length) return ok({ tickets: [] });
    const rows = (await env.DB.prepare(`SELECT id,status,status_updated_at,rejection_reason FROM premium_activation_tickets WHERE account_id=? AND id IN (${ids.map(() => "?").join(",")})`).bind(user.id, ...ids).all<any>()).results;
    return ok({ tickets: rows.map(r => ({ id: r.id, status: r.status, statusUpdatedAt: r.status_updated_at, rejectionReason: r.status === "rejected" ? r.rejection_reason : "" })) });
  });
}

/** The submitting customer, or a Platform Owner. Everyone else (including Shop Owners and Shop Staff) gets "not found". */
export function ticketProof(env: Env, user: AuthUser, ticketId: string) {
  return guarded(async () => {
    if (!TICKET_RE.test(ticketId)) return fail("Proof not found.", 404);
    const t = await env.DB.prepare("SELECT account_id,request_id,proof_object_key,proof_mime FROM premium_activation_tickets WHERE id=?").bind(ticketId).first<any>();
    if (!t || (t.account_id !== user.id && !ownerOnly(user))) return fail("Proof not found.", 404);
    if (!env.PAYMENT_PROOFS) return fail("Proof storage is unavailable.", 503);
    const obj = await env.PAYMENT_PROOFS.get(t.proof_object_key);
    if (!obj) return fail("Proof not found.", 404);
    if (ownerOnly(user) && t.account_id !== user.id) await audit(env, user.id, "premium.activation.proof_view", "premium_ticket", ticketId);
    const pdf = t.proof_mime === "application/pdf";
    return new Response(obj.body, { headers: {
      "content-type": t.proof_mime, "cache-control": "private, no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox", ...NOINDEX,
      // PDFs are downloaded rather than rendered inline (browser PDF viewers refuse sandboxed documents); images display inline.
      "content-disposition": pdf ? `attachment; filename="${t.request_id}-proof.pdf"` : "inline"
    } });
  });
}

/* =====================================================================
   Platform Owner: payment methods (create, edit, order, optional QR)
   ===================================================================== */
const methodOut = (r: any) => ({ id: r.id, label: r.label, instructions: r.instructions, active: !!r.active, sortOrder: r.sort_order, qr: r.qr_object_key ? { v: r.qr_updated_at, mime: r.qr_mime, sizeBytes: r.qr_size_bytes } : null });
const METHOD_COLS = "id,label,instructions,active,sort_order,qr_object_key,qr_mime,qr_size_bytes,qr_updated_at";

export function listMethods(env: Env, user: AuthUser) {
  return guarded(async () => {
    if (!ownerOnly(user)) return fail("Not found.", 404);
    const rows = (await env.DB.prepare(`SELECT ${METHOD_COLS} FROM premium_payment_methods ORDER BY sort_order,created_at`).all<any>()).results;
    const bucket = await activeBucket(env, "proofs");
    return ok({ methods: rows.map(methodOut), canUpload: !!bucket, proofUploadsAvailable: !!bucket, qrMaxBytes: QR_MAX_BYTES, max: MAX_METHODS });
  });
}

export function createMethod(request: Request, env: Env, user: AuthUser) {
  return guarded(async () => {
    if (!ownerOnly(user)) return fail("Not found.", 404);
    const b = await readJson(request);
    const label = cleanText(b?.label, 2, 60), instructions = cleanText(b?.instructions, 3, 1000);
    if (!label || !instructions) return fail("Enter a name (2-60 characters) and the payment instructions (3-1000 characters).");
    const n = (await env.DB.prepare("SELECT COUNT(*) AS n FROM premium_payment_methods").first<{ n: number }>())?.n ?? 0;
    if (n >= MAX_METHODS) return fail(`You can keep up to ${MAX_METHODS} payment methods.`, 409);
    const mid = "ppm_" + randomToken(16);
    await env.DB.prepare("INSERT INTO premium_payment_methods(id,label,instructions,active,sort_order) SELECT ?,?,?,?,COALESCE(MAX(sort_order),0)+1 FROM premium_payment_methods")
      .bind(mid, label, instructions, b?.active === false ? 0 : 1).run();
    await audit(env, user.id, "premium.method.create", "premium_method", mid);
    return ok({ ok: true, id: mid }, 201);
  });
}

/** Text/active changes only. The QR image is never touched here, so editing instructions can never cause an R2 write. */
export function updateMethod(request: Request, env: Env, user: AuthUser, mid: string) {
  return guarded(async () => {
    if (!ownerOnly(user) || !METHOD_RE.test(mid)) return fail("Not found.", 404);
    const b = await readJson(request);
    const sets: string[] = [], binds: unknown[] = [];
    if (b && "label" in b) { const v = cleanText(b.label, 2, 60); if (!v) return fail("The name must be 2-60 characters."); sets.push("label=?"); binds.push(v); }
    if (b && "instructions" in b) { const v = cleanText(b.instructions, 3, 1000); if (!v) return fail("The instructions must be 3-1000 characters."); sets.push("instructions=?"); binds.push(v); }
    if (b && "active" in b) { if (typeof b.active !== "boolean") return fail("Invalid request."); sets.push("active=?"); binds.push(b.active ? 1 : 0); }
    if (!sets.length) return fail("Nothing to change.");
    const r = await env.DB.prepare(`UPDATE premium_payment_methods SET ${sets.join(",")},updated_at=datetime('now') WHERE id=?`).bind(...binds, mid).run();
    if (!r.meta.changes) return fail("Payment method not found.", 404);
    await audit(env, user.id, "premium.method.update", "premium_method", mid, "success", { fields: sets.map(x => x.split("=")[0]) });
    return ok({ ok: true });
  });
}

export function reorderMethods(request: Request, env: Env, user: AuthUser) {
  return guarded(async () => {
    if (!ownerOnly(user)) return fail("Not found.", 404);
    const b = await readJson(request);
    const order: unknown = b?.order;
    if (!Array.isArray(order) || order.some(x => typeof x !== "string")) return fail("Invalid request.");
    const cur = (await env.DB.prepare("SELECT id,sort_order FROM premium_payment_methods ORDER BY sort_order,created_at").all<{ id: string; sort_order: number }>()).results;
    if (order.length !== cur.length || new Set(order).size !== order.length || !cur.every(c => (order as string[]).includes(c.id))) return fail("The list changed. Reload and try again.", 409);
    // Only rows whose position actually changed are written.
    const changes = (order as string[]).map((mid, i) => ({ mid, pos: i + 1 })).filter(x => cur.find(c => c.id === x.mid)!.sort_order !== x.pos);
    if (changes.length) await env.DB.batch(changes.map(x => env.DB.prepare("UPDATE premium_payment_methods SET sort_order=? WHERE id=?").bind(x.pos, x.mid)));
    await audit(env, user.id, "premium.method.reorder", "premium_method", "all");
    return ok({ ok: true });
  });
}

export function deleteMethod(env: Env, user: AuthUser, mid: string) {
  return guarded(async () => {
    if (!ownerOnly(user) || !METHOD_RE.test(mid)) return fail("Not found.", 404);
    const m = await env.DB.prepare("SELECT qr_object_key FROM premium_payment_methods WHERE id=?").bind(mid).first<{ qr_object_key: string | null }>();
    if (!m) return fail("Payment method not found.", 404);
    await env.DB.prepare("DELETE FROM premium_payment_methods WHERE id=?").bind(mid).run();      // tickets keep their own copy of the method name
    if (m.qr_object_key) await dropObject(env, m.qr_object_key);
    await audit(env, user.id, "premium.method.delete", "premium_method", mid);
    return ok({ ok: true });
  });
}

export function methodQrImage(request: Request, env: Env, user: AuthUser, mid: string) {
  return guarded(async () => {
    if (!ownerOnly(user) || !METHOD_RE.test(mid)) return fail("Not found.", 404);
    const m = await env.DB.prepare("SELECT label,qr_object_key,qr_mime,qr_sha256 FROM premium_payment_methods WHERE id=? AND qr_object_key IS NOT NULL").bind(mid).first<any>();
    return m ? serveQr(request, env, m) : fail("This payment method has no QR.", 404);
  });
}

export function uploadMethodQr(request: Request, env: Env, user: AuthUser, mid: string) {
  return guarded(async () => {
    if (!ownerOnly(user) || !METHOD_RE.test(mid)) return fail("Not found.", 404);
    const bucket = await activeBucket(env, "proofs");
    if (!bucket) return fail("Uploading a QR needs file storage (R2). Turn on R2 in Platform Settings first. Text instructions work without it.", 503);
    if (!await rateLimit(env, "pqr:" + user.id, 30, 3600)) return fail("Too many QR uploads. Try again later.", 429);
    let file: unknown; try { file = (await request.formData()).get("file"); } catch { return fail("Invalid upload."); }
    if (!(file instanceof File) || file.size < 1) return fail("Choose an image file.");
    if (file.size > QR_MAX_BYTES) return fail("The QR image must be under 1 MB.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const info = imageInfo(bytes);
    if (!info) return fail("Only PNG, JPEG or WebP images are allowed.");
    if (info.width < QR_MIN_PX || info.height < QR_MIN_PX || info.width > QR_MAX_PX || info.height > QR_MAX_PX) return fail(`The QR image must be between ${QR_MIN_PX}×${QR_MIN_PX} and ${QR_MAX_PX}×${QR_MAX_PX} pixels.`);
    const cur = await env.DB.prepare("SELECT qr_object_key,qr_sha256,qr_mime,qr_size_bytes,qr_updated_at FROM premium_payment_methods WHERE id=?").bind(mid).first<any>();
    if (!cur) return fail("Payment method not found.", 404);
    const sha = hex(await crypto.subtle.digest("SHA-256", bytes));
    if (cur.qr_object_key && cur.qr_sha256 === sha) return ok({ ok: true, unchanged: true, qr: { v: cur.qr_updated_at, mime: cur.qr_mime, sizeBytes: cur.qr_size_bytes } });   // identical image: zero R2 writes, zero D1 writes
    const key = `premium-qr/${mid}/${crypto.randomUUID()}`, v = nowSql();
    await bucket.put(key, bytes, { httpMetadata: { contentType: info.mime } });          // the only R2 write, and only because the bytes changed
    try {
      await env.DB.prepare("UPDATE premium_payment_methods SET qr_object_key=?,qr_mime=?,qr_size_bytes=?,qr_sha256=?,qr_updated_at=?,updated_at=datetime('now') WHERE id=?").bind(key, info.mime, bytes.length, sha, v, mid).run();
    } catch { await bucket.delete(key).catch(() => {}); return fail("Could not save the QR image. Please try again.", 500); }
    if (cur.qr_object_key) await dropObject(env, cur.qr_object_key);
    await audit(env, user.id, "premium.method.qr_upload", "premium_method", mid);
    return ok({ ok: true, unchanged: false, qr: { v, mime: info.mime, sizeBytes: bytes.length } });
  });
}

export function deleteMethodQr(env: Env, user: AuthUser, mid: string) {
  return guarded(async () => {
    if (!ownerOnly(user) || !METHOD_RE.test(mid)) return fail("Not found.", 404);
    const cur = await env.DB.prepare("SELECT qr_object_key FROM premium_payment_methods WHERE id=?").bind(mid).first<{ qr_object_key: string | null }>();
    if (!cur) return fail("Payment method not found.", 404);
    if (!cur.qr_object_key) return ok({ ok: true });
    await env.DB.prepare("UPDATE premium_payment_methods SET qr_object_key=NULL,qr_mime=NULL,qr_size_bytes=NULL,qr_sha256=NULL,qr_updated_at=NULL,updated_at=datetime('now') WHERE id=?").bind(mid).run();
    await dropObject(env, cur.qr_object_key);
    await audit(env, user.id, "premium.method.qr_remove", "premium_method", mid);
    return ok({ ok: true });
  });
}

/* =====================================================================
   Platform Owner: review activation tickets
   ===================================================================== */
export function adminList(env: Env, user: AuthUser, url: URL) {
  return guarded(async () => {
    if (!ownerOnly(user)) return fail("Not found.", 404);
    const status = url.searchParams.get("status") || "";
    const where = ["submitted", "under_review", "approved", "rejected"].includes(status) ? "WHERE t.status=?" : "";
    const rows = (await env.DB.prepare(`SELECT ${TICKET_COLS},a.username,s.uid AS shop_uid FROM premium_activation_tickets t JOIN shops s ON s.id=t.shop_id JOIN accounts a ON a.id=t.account_id ${where}
      ORDER BY CASE t.status WHEN 'submitted' THEN 0 WHEN 'under_review' THEN 1 ELSE 2 END, t.submitted_at DESC LIMIT 200`).bind(...(where ? [status] : [])).all<any>()).results;
    return ok({ tickets: rows.map(r => ({ ...ticketOut(r), username: r.username, shopUid: r.shop_uid })) });
  });
}

export function adminDetail(env: Env, user: AuthUser, ticketId: string) {
  return guarded(async () => {
    if (!ownerOnly(user) || !TICKET_RE.test(ticketId)) return fail("Not found.", 404);
    const t = await env.DB.prepare(`SELECT ${TICKET_COLS},a.username,s.uid AS shop_uid,t.proof_size_bytes,ap.username AS approved_by_username,rv.username AS reviewed_by_username
      FROM premium_activation_tickets t JOIN shops s ON s.id=t.shop_id JOIN accounts a ON a.id=t.account_id LEFT JOIN accounts ap ON ap.id=t.approved_by LEFT JOIN accounts rv ON rv.id=t.reviewed_by WHERE t.id=?`).bind(ticketId).first<any>();
    if (!t) return fail("Request not found.", 404);
    const ev = (await env.DB.prepare("SELECT e.event,e.note,e.created_at,a.username AS actor FROM premium_ticket_events e LEFT JOIN accounts a ON a.id=e.actor_account_id WHERE e.ticket_id=? ORDER BY e.created_at,e.rowid").bind(ticketId).all<any>()).results;
    return ok({ ticket: { ...ticketOut(t), username: t.username, shopUid: t.shop_uid, proofSizeBytes: t.proof_size_bytes, approvedBy: t.approved_by_username ?? null, reviewedBy: t.reviewed_by_username ?? null },
      history: ev.map(e => ({ event: e.event, note: e.note, at: e.created_at, actor: e.actor })) });
  });
}

/** Approve and reject are each ONE transaction in which every statement is guarded by the ticket still being open and by this call's own claim token. A repeated or concurrent click changes nothing. */
export function adminReview(request: Request, env: Env, user: AuthUser, ticketId: string) {
  return guarded(async () => {
    if (!ownerOnly(user) || !TICKET_RE.test(ticketId)) return fail("Not found.", 404);
    const b = await readJson(request);
    const action = b?.action;
    if (!["under_review", "approve", "reject"].includes(action)) return fail("Invalid review decision.");
    const t = await env.DB.prepare("SELECT id,status,shop_id,duration_code FROM premium_activation_tickets WHERE id=?").bind(ticketId).first<any>();
    if (!t) return fail("Request not found.", 404);
    if (!ACTIVE.includes(t.status)) return fail("This request is already closed.", 409);
    const tok = randomToken(12), event = (name: string, note: string) =>
      env.DB.prepare("INSERT INTO premium_ticket_events(id,ticket_id,event,actor_account_id,note) SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM premium_activation_tickets WHERE id=? AND change_token=?)").bind(id("pte_"), ticketId, name, user.id, note, ticketId, tok);

    if (action === "under_review") {
      if (t.status !== "submitted") return fail("This request is already under review.", 409);
      const res = await env.DB.batch([
        env.DB.prepare("UPDATE premium_activation_tickets SET status='under_review',reviewed_by=?,change_token=?,status_updated_at=datetime('now') WHERE id=? AND status='submitted'").bind(user.id, tok, ticketId),
        event("under_review", "")
      ]);
      if (!res[0].meta.changes) return fail("This request was just updated by someone else. Refresh and check its status.", 409);
      await audit(env, user.id, "premium.activation.under_review", "premium_ticket", ticketId);
      return ok({ ok: true, status: "under_review" });
    }

    if (action === "reject") {
      const reason = cleanText(b?.reason, 3, 500);
      if (!reason) return fail("Enter a rejection reason (3-500 characters). The customer will see it.");
      const res = await env.DB.batch([
        env.DB.prepare("UPDATE premium_activation_tickets SET status='rejected',rejection_reason=?,reviewed_by=?,change_token=?,status_updated_at=datetime('now') WHERE id=? AND status IN ('submitted','under_review')").bind(reason, user.id, tok, ticketId),
        event("rejected", reason)
      ]);
      if (!res[0].meta.changes) return fail("This request is already closed.", 409);
      await audit(env, user.id, "premium.activation.reject", "premium_ticket", ticketId, "success", { reason });
      return ok({ ok: true, status: "rejected" });
    }

    // ---- approve: Premium starts at APPROVAL time (or after the time the shop still has, exactly like activating a key) ----
    const lifetime = t.duration_code === "lifetime", months = lifetime ? null : monthsOf(t.duration_code);
    if (!lifetime && months === null) return fail("This request has an invalid plan. Reject it with a reason instead.", 409);
    const shop = await env.DB.prepare("SELECT premium_lifetime FROM shops WHERE id=?").bind(t.shop_id).first<{ premium_lifetime: number }>();
    if (!shop) return fail("The shop no longer exists. Reject this request with a reason.", 409);
    if (!lifetime && shop.premium_lifetime) return fail("This shop already has Lifetime Premium, so a timed plan would add nothing. Reject this request and explain the refund.", 409);
    const start = "CASE WHEN COALESCE((SELECT premium_until FROM shops WHERE id=premium_activation_tickets.shop_id),'') > approved_at THEN (SELECT premium_until FROM shops WHERE id=premium_activation_tickets.shop_id) ELSE approved_at END";
    const mine = "EXISTS (SELECT 1 FROM premium_activation_tickets WHERE id=?1 AND change_token=?2 AND status='approved')";
    const stmts = [
      // 1) Claim: only the first approval of a still-open ticket gets through (and a timed plan is refused if the shop became Lifetime meanwhile).
      env.DB.prepare(`UPDATE premium_activation_tickets SET status='approved',reviewed_by=?3,approved_by=?3,approved_at=datetime('now'),status_updated_at=datetime('now'),change_token=?2
        WHERE id=?1 AND status IN ('submitted','under_review') AND (?4=1 OR NOT EXISTS (SELECT 1 FROM shops WHERE id=premium_activation_tickets.shop_id AND premium_lifetime=1))`).bind(ticketId, tok, user.id, lifetime ? 1 : 0),
      // 2) Work out the Premium window from the approval moment, using the shop's state BEFORE it changes.
      lifetime
        ? env.DB.prepare("UPDATE premium_activation_tickets SET premium_starts_at=approved_at,premium_ends_at=NULL WHERE id=?1 AND change_token=?2 AND status='approved'").bind(ticketId, tok)
        : env.DB.prepare(`UPDATE premium_activation_tickets SET premium_starts_at=${start},premium_ends_at=${addMonthsSql(start, "?3")} WHERE id=?1 AND change_token=?2 AND status='approved'`).bind(ticketId, tok, months),
      // 3) Switch Premium on for the shop, copying the window from the ticket. Runs only for the attempt that won step 1.
      lifetime
        ? env.DB.prepare(`UPDATE shops SET premium_lifetime=1,premium_until=NULL,updated_at=datetime('now') WHERE id=?3 AND ${mine}`).bind(ticketId, tok, t.shop_id)
        : env.DB.prepare(`UPDATE shops SET premium_until=(SELECT premium_ends_at FROM premium_activation_tickets WHERE id=?1 AND change_token=?2),updated_at=datetime('now') WHERE id=?3 AND premium_lifetime=0 AND ${mine}`).bind(ticketId, tok, t.shop_id),
      event("approved", "")
    ];
    let res: D1Result[];
    try { res = await env.DB.batch(stmts); } catch (e) { console.error("Premium approval failed", String(e)); return fail("Could not approve this request. Nothing was changed; please try again.", 500); }
    if (!res[0].meta.changes) {
      const now = await env.DB.prepare("SELECT status FROM premium_activation_tickets WHERE id=?").bind(ticketId).first<{ status: string }>();
      return fail(ACTIVE.includes(now?.status ?? "") ? "This shop already has Lifetime Premium, so a timed plan would add nothing. Reject this request and explain the refund." : "This request is already closed.", 409);
    }
    const done = await env.DB.prepare("SELECT approved_at,premium_starts_at,premium_ends_at FROM premium_activation_tickets WHERE id=?").bind(ticketId).first<any>();
    await audit(env, user.id, "premium.activation.approve", "premium_ticket", ticketId, "success", { shopId: t.shop_id, duration: t.duration_code, startsAt: done?.premium_starts_at, endsAt: done?.premium_ends_at ?? "lifetime" });
    return ok({ ok: true, status: "approved", approvedAt: done?.approved_at, premiumStartsAt: done?.premium_starts_at, premiumEndsAt: done?.premium_ends_at ?? null,
      message: lifetime ? "Approved. Lifetime Premium is now active for the shop." : `Approved. Premium is active until ${String(done?.premium_ends_at ?? "").slice(0, 16)} UTC.` });
  });
}
