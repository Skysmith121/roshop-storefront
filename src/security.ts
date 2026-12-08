import type { AuthUser, Env } from "./types";

/* ---------- responses ---------- */
export function json(data: unknown, status = 200, headers: HeadersInit = {}) {
  const h = new Headers(headers);
  h.set("content-type", "application/json; charset=utf-8");
  h.set("cache-control", "no-store");
  return new Response(JSON.stringify(data), { status, headers: h });
}
export function error(message: string, status = 400) {
  return json({ error: message }, status);
}
export async function readJson(request: Request): Promise<any | null> {
  try {
    const text = await request.text();
    if (text.length > 20000) return null;
    const v = JSON.parse(text);
    return v && typeof v === "object" ? v : null;
  } catch { return null; }
}

/* ---------- ids & tokens ---------- */
export function id(prefix = "") {
  return prefix + crypto.randomUUID().replaceAll("-", "");
}
export function randomToken(bytes = 32) {
  return [...crypto.getRandomValues(new Uint8Array(bytes))].map(x => x.toString(16).padStart(2, "0")).join("");
}
function randomFrom(alphabet: string, length: number) {
  // Rejection sampling avoids modulo bias.
  const limit = 256 - (256 % alphabet.length);
  let out = "";
  while (out.length < length) {
    for (const b of crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (b < limit && out.length < length) out += alphabet[b % alphabet.length];
    }
  }
  return out;
}
export function makeUid() { return "RS" + randomFrom("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789", 10); }
export function makeRef(prefix: string) { return prefix + randomFrom("ABCDEFGHJKLMNPQRSTUVWXYZ23456789", 10); }
export function makePin() { const p = randomFrom("0123456789", 8); return { raw: p, display: `${p.slice(0, 4)}-${p.slice(4)}` }; }
export function normalizePin(value: unknown) {
  if (typeof value !== "string") return null;
  const d = value.replace(/[\s-]/g, "");
  return /^\d{8}$/.test(d) ? d : null;
}

export async function digest(value: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(buf)].map(x => x.toString(16).padStart(2, "0")).join("");
}
export function safeEqual(a: string, b: string) {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/* ---------- Password hashing: PBKDF2-HMAC-SHA-256 (native Web Crypto) ----------
   Stored format: pbkdf2-sha256$<iterations>$<salt base64url, 16 bytes>$<hash base64url, 32 bytes>
   Legacy accounts hold Argon2id strings ("$argon2id$..."). They are still verified (the old library is loaded
   only on demand) and are re-hashed to PBKDF2 on the next successful login. */
// Cloudflare Workers' Web Crypto rejects PBKDF2 iteration counts above 100,000 (NotSupportedError), so this is the platform maximum.
export const PBKDF2_ITERATIONS = 100000;
const PBKDF2_PREFIX = "pbkdf2-sha256";
const b64u = (u: Uint8Array) => btoa(String.fromCharCode(...u)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const unb64u = (s: string) => Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), c => c.charCodeAt(0));

async function pbkdf2(secret: string, salt: Uint8Array, iterations: number) {
  try {
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), "PBKDF2", false, ["deriveBits"]);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256));
  } catch (e) {
    console.error("PBKDF2 failed", (e as Error)?.name, (e as Error)?.message);   // surfaces runtime limits in the Worker logs
    throw e;
  }
}
function equalBytes(a: Uint8Array, b: Uint8Array) {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}
export async function passwordHash(secret: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(secret, salt, PBKDF2_ITERATIONS);
  return `${PBKDF2_PREFIX}$${PBKDF2_ITERATIONS}$${b64u(salt)}$${b64u(hash)}`;
}
export async function verifyPassword(secret: string, encoded: string) {
  try {
    if (typeof encoded !== "string") return false;
    if (encoded.startsWith(PBKDF2_PREFIX + "$")) {
      const [, it, salt, hash] = encoded.split("$");
      const iterations = Number(it), saltBytes = unb64u(salt ?? ""), expected = unb64u(hash ?? "");
      if (!Number.isInteger(iterations) || iterations < 10000 || iterations > PBKDF2_ITERATIONS || saltBytes.length !== 16 || expected.length !== 32) return false;
      return equalBytes(await pbkdf2(secret, saltBytes, iterations), expected);
    }
    if (encoded.startsWith("$argon2id$")) {
      const { argon2Verify } = await import("argon2-wasm-edge");
      return await argon2Verify({ password: secret, hash: encoded });
    }
    return false;
  } catch (e) { console.error("Password verification failed", String(e)); return false; }
}
/** True when a stored hash is not the current PBKDF2 format (legacy Argon2id, or fewer iterations than today's setting). */
export function needsRehash(encoded: string) {
  if (typeof encoded !== "string" || !encoded.startsWith(PBKDF2_PREFIX + "$")) return true;
  return Number(encoded.split("$")[1]) < PBKDF2_ITERATIONS;
}
/** After a successful login, replace a legacy hash. Compare-and-swap on the old hash, so a concurrent change (e.g. recovery) is never overwritten. Never blocks login. */
export async function upgradePasswordHash(env: Env, accountId: string, oldHash: string, secret: string) {
  if (!needsRehash(oldHash)) return;
  try {
    const fresh = await passwordHash(secret);
    await env.DB.prepare("UPDATE accounts SET password_hash=? WHERE id=? AND password_hash=?").bind(fresh, accountId, oldHash).run();
  } catch (e) { console.error("Hash upgrade skipped", String(e)); }
}
const DUMMY_SALT = new Uint8Array(16);
/** Burns the same CPU as a real check so unknown usernames are not distinguishable by timing. */
export async function dummyVerify(secret: string) {
  await pbkdf2(secret, DUMMY_SALT, PBKDF2_ITERATIONS);
  return false;
}

/* ---------- sessions & cookies ---------- */
export function getCookie(request: Request, name: string) {
  const item = (request.headers.get("Cookie") || "").split(";").map(v => v.trim()).find(v => v.startsWith(name + "="));
  if (!item) return null;
  try { return decodeURIComponent(item.slice(name.length + 1)); } catch { return null; }
}
export function sessionCookie(token: string, maxAge: number) {
  return `sf_session=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAge}`;
}
export function clearSessionCookie() {
  return "sf_session=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0";
}
export async function createSession(env: Env, accountId: string) {
  const token = randomToken(32);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE account_id=? AND expires_at <= datetime('now')").bind(accountId),
    env.DB.prepare("DELETE FROM sessions WHERE id IN (SELECT id FROM sessions WHERE account_id=? ORDER BY created_at DESC LIMIT -1 OFFSET 9)").bind(accountId),
    env.DB.prepare("INSERT INTO sessions(id,account_id,token_hash,expires_at) VALUES(?,?,?,datetime('now','+4 hours'))").bind(id("ses_"), accountId, await digest(token))
  ]);
  return sessionCookie(token, 14400);
}
export async function requireUser(request: Request, env: Env): Promise<AuthUser | null> {
  const token = getCookie(request, "sf_session");
  if (!token) return null;
  const tokenHash = await digest(token);
  const row = await env.DB.prepare(`
    SELECT a.id, a.uid, a.username, a.role, a.status, s.last_seen_at
    FROM sessions s JOIN accounts a ON a.id=s.account_id
    WHERE s.token_hash=? AND s.expires_at > datetime('now') AND a.status='active'
  `).bind(tokenHash).first<AuthUser & { last_seen_at: string }>();
  if (!row) return null;
  if (Date.now() - Date.parse(row.last_seen_at.replace(" ", "T") + "Z") > 300000) {
    await env.DB.prepare("UPDATE sessions SET last_seen_at=datetime('now') WHERE token_hash=?").bind(tokenHash).run();
  }
  const { last_seen_at, ...user } = row;
  return user;
}

/* ---------- request checks ---------- */
/** Origin must match the host the Worker is served from (works on workers.dev and custom domains). */
export function assertSameOrigin(request: Request) {
  const origin = request.headers.get("Origin");
  if (!origin) return false;
  try { return new URL(origin).origin === new URL(request.url).origin; } catch { return false; }
}
export function isOwner(user: AuthUser | null) { return user?.role === "platform_owner"; }

/** Lightweight anti-bot: honeypot field + minimum time spent on the form. */
export function looksLikeBot(body: any, minMs = 1500) {
  if (!body) return true;
  if (typeof body.website === "string" && body.website !== "") return true;
  const e = Number(body.elapsed);
  return !(Number.isFinite(e) && e >= minMs && e < 7 * 86400000);
}

/* ---------- validation ---------- */
/* One username rule for registration, login, recovery and every other account flow (mirrored in public/core.js).
   6-24 characters: letters, digits, underscore, hyphen. Any capitalization. Uniqueness is case-insensitive (accounts.username is COLLATE NOCASE UNIQUE). */
export const USERNAME_RE = /^[A-Za-z0-9_-]{6,24}$/;
export const OFFICIAL_USERNAME = "RoShop_Official";
export const OFFICIAL_UID = "Official";
export const OFFICIAL_NAME = "RoShop";
/** Lowercase with separators removed, so RoShop_Official, roshop-official and RO_SHOP_OFFICIAL all compare equal. */
const squash = (v: string) => v.toLowerCase().replace(/[_-]/g, "");
const RESERVED = ["roshopofficial", "roshop", "storefront", "official", "administrator", "moderator", "platform", "support"];
export const isOfficialUsername = (v: string) => v.toLowerCase() === OFFICIAL_USERNAME.toLowerCase();
/** Format only. Used by login and recovery, which must accept the official username. */
export function validUsernameFormat(value: unknown): value is string {
  return typeof value === "string" && USERNAME_RE.test(value);
}
/** Format + reservation. Used wherever a username is CLAIMED (registration, profile edits). The official identity is never claimable here. */
export function validUsername(value: unknown): value is string {
  return validUsernameFormat(value) && !RESERVED.includes(squash(value));
}
export const USERNAME_HELP = "Usernames are 6-24 characters: letters, numbers, underscores (_) or hyphens (-).";
export function validPassword(value: unknown): value is string {
  return typeof value === "string" && value.length >= 8 && value.length <= 128;
}
export function validUid(value: unknown): value is string {
  return typeof value === "string" && /^RS[A-Z0-9]{10}$/.test(value);
}
export function cleanText(value: unknown, min: number, max: number): string | null {
  if (typeof value !== "string") return null;
  const v = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim();
  return v.length >= min && v.length <= max ? v : null;
}

/* ---------- premium ---------- */
/** SQL predicate for an ACTIVE Premium Shop entitlement. Expired or suspended = not premium. */
export const premiumSql = (a = "s") =>
  `(${a}.premium_suspended=0 AND (${a}.premium_lifetime=1 OR (${a}.premium_until IS NOT NULL AND ${a}.premium_until > datetime('now'))))`;

/* ---------- audit ---------- */
export async function audit(env: Env, actor: string | null, action: string, targetType: string, targetId: string, result = "success", metadata: Record<string, unknown> = {}) {
  await env.DB.prepare(`INSERT INTO audit_logs(id,actor_account_id,action,target_type,target_id,result,metadata_json) VALUES(?,?,?,?,?,?,?)`)
    .bind(id("aud_"), actor, action, targetType, targetId, result, JSON.stringify(metadata)).run();
}

/* ---------- rate limits & progressive cooldown ---------- */
export function clientKey(request: Request, suffix: string) {
  return `${suffix}:${request.headers.get("CF-Connecting-IP") || "unknown"}`;
}
/** Atomic fixed-window limiter. Returns true while under the limit. */
export async function rateLimit(env: Env, key: string, max: number, windowSeconds: number) {
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare(`
    INSERT INTO rate_limits(key,count,window_started) VALUES(?,1,?)
    ON CONFLICT(key) DO UPDATE SET
      count = CASE WHEN ?2 - window_started >= ?3 THEN 1 ELSE count + 1 END,
      window_started = CASE WHEN ?2 - window_started >= ?3 THEN ?2 ELSE window_started END
    RETURNING count
  `).bind(key, now, windowSeconds).first<{ count: number }>();
  return (row?.count ?? 1) <= max;
}
export async function cooldownRemaining(env: Env, key: string) {
  const r = await env.DB.prepare("SELECT locked_until FROM auth_cooldowns WHERE key=?").bind(key).first<{ locked_until: number }>();
  const now = Math.floor(Date.now() / 1000);
  return r && r.locked_until > now ? r.locked_until - now : 0;
}
/** After `free` failures the lock doubles each time: 30s, 60s, 120s ... capped at 1 hour. Failures decay after 24h. */
export async function recordFailure(env: Env, key: string, free = 3) {
  const now = Math.floor(Date.now() / 1000);
  const r = await env.DB.prepare(`
    INSERT INTO auth_cooldowns(key,failures,locked_until,updated_at) VALUES(?,1,0,?)
    ON CONFLICT(key) DO UPDATE SET
      failures = CASE WHEN ?2 - updated_at > 86400 THEN 1 ELSE failures + 1 END,
      updated_at = ?2
    RETURNING failures
  `).bind(key, now).first<{ failures: number }>();
  const f = r?.failures ?? 1;
  if (f > free) {
    const lock = Math.min(3600, 30 * 2 ** Math.min(f - free - 1, 8));
    await env.DB.prepare("UPDATE auth_cooldowns SET locked_until=? WHERE key=?").bind(now + lock, key).run();
  }
}
export async function clearFailures(env: Env, key: string) {
  await env.DB.prepare("DELETE FROM auth_cooldowns WHERE key=?").bind(key).run();
}

/* ---------- R2 master switch (Platform Owner setting; OFF by default) ---------- */
export async function r2Enabled(env: Env) {
  const r = await env.DB.prepare("SELECT value FROM platform_settings WHERE key='r2_enabled'").first<{ value: string }>();
  return r?.value === "true";
}
/** Returns the bucket only when it is bound AND the Platform Owner has enabled R2. Otherwise null (feature inactive). */
export async function activeBucket(env: Env, which: "proofs" | "media") {
  const b = which === "proofs" ? env.PAYMENT_PROOFS : env.MEDIA_BUCKET;
  return b && await r2Enabled(env) ? b : null;
}
