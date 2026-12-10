import type { Env } from "./types";
import { attachOnRegistration } from "./roblox-gifting/customer-username";
import { json, error, id, makeUid, makePin, normalizePin, passwordHash, verifyPassword, upgradePasswordHash, dummyVerify, digest, createSession, clearSessionCookie, getCookie,
  validUsername, validUsernameFormat, USERNAME_HELP, validPassword, audit, rateLimit, clientKey, assertSameOrigin, looksLikeBot, readJson, cooldownRemaining, recordFailure, clearFailures } from "./security";

const wait = (s: number) => error(`Too many attempts. Try again in ${s < 90 ? s + " seconds" : Math.ceil(s / 60) + " minutes"}.`, 429);

export async function register(request: Request, env: Env) {
  if (!assertSameOrigin(request)) return error("Invalid request origin.", 403);
  if (!await rateLimit(env, clientKey(request, "register"), 5, 3600)) return error("Please try again later.", 429);
  const body = await readJson(request);
  if (looksLikeBot(body)) return error("Please try again later.", 429);
  if (!validUsername(body.username)) return error(validUsernameFormat(body?.username) ? "That username is reserved. Please choose another." : USERNAME_HELP);
  if (!validPassword(body.password)) return error("Password must be at least 8 characters.");

  const username = body.username.trim();
  const accountId = id("acc_");
  const pin = makePin();
  const [pHash, pinHash] = await Promise.all([passwordHash(body.password), passwordHash(pin.raw)]);
  let uid = "";
  for (let attempt = 0; attempt < 4; attempt++) {
    uid = makeUid();
    try {
      await env.DB.batch([
        env.DB.prepare("INSERT INTO accounts(id,uid,username,password_hash,recovery_pin_hash) VALUES(?,?,?,?,?)").bind(accountId, uid, username, pHash, pinHash),
        env.DB.prepare("INSERT INTO profiles(uid,entity_type,entity_id,display_name) VALUES(?,?,?,?)").bind(uid, "account", accountId, username)
      ]);
      break;
    } catch {
      const taken = await env.DB.prepare("SELECT 1 AS x FROM accounts WHERE username=? COLLATE NOCASE").bind(username).first();
      if (taken) return error("That username is not available.", 409);   // UID collision falls through to retry
      if (attempt === 3) return error("Unable to create account. Please try again.", 500);
    }
  }
  await audit(env, accountId, "account.register", "account", accountId);
  const roblox = await attachOnRegistration(env, accountId, body.robloxUsername);   // optional, never blocks sign-up
  const cookie = await createSession(env, accountId);
  // The recovery PIN is returned exactly once; only its PBKDF2 hash is stored.
  return json({ ok: true, uid, recoveryPin: pin.display, roblox }, 201, { "set-cookie": cookie });
}

export async function login(request: Request, env: Env) {
  if (!assertSameOrigin(request)) return error("Invalid request origin.", 403);
  if (!await rateLimit(env, clientKey(request, "login"), 20, 900)) return error("Too many attempts. Try again later.", 429);
  const body = await readJson(request);
  if (looksLikeBot(body, 800)) return error("Invalid username or password.", 401);
  if (!validUsernameFormat(body.username) || typeof body.password !== "string" || body.password.length > 200) return error("Invalid username or password.", 401);

  const username = body.username.trim();
  const key = "login:" + username.toLowerCase();
  const locked = await cooldownRemaining(env, key);
  if (locked) return wait(locked);

  const row = await env.DB.prepare("SELECT id,password_hash,status FROM accounts WHERE username=? COLLATE NOCASE").bind(username).first<{ id: string; password_hash: string; status: string }>();
  const ok = row ? await verifyPassword(body.password, row.password_hash) : await dummyVerify(body.password);
  if (!row || !ok || row.status !== "active") {
    await recordFailure(env, key);
    return error("Invalid username or password.", 401);
  }
  await clearFailures(env, key);
  await upgradePasswordHash(env, row.id, row.password_hash, body.password);   // legacy Argon2id -> PBKDF2, no effect on login if it fails
  const cookie = await createSession(env, row.id);
  await audit(env, row.id, "account.login", "account", row.id);
  return json({ ok: true }, 200, { "set-cookie": cookie });
}

export async function logout(request: Request, env: Env) {
  if (!assertSameOrigin(request)) return error("Invalid request origin.", 403);
  const token = getCookie(request, "sf_session");
  if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await digest(token)).run();
  return json({ ok: true }, 200, { "set-cookie": clearSessionCookie() });
}

export async function recover(request: Request, env: Env) {
  if (!assertSameOrigin(request)) return error("Invalid request origin.", 403);
  if (!await rateLimit(env, clientKey(request, "recover"), 6, 3600)) return error("Please try again later.", 429);
  const body = await readJson(request);
  if (looksLikeBot(body)) return error("Unable to verify recovery details.", 401);
  const pinRaw = normalizePin(body.recoveryPin);
  if (!validUsernameFormat(body.username) || !pinRaw || !validPassword(body.newPassword)) return error("Enter your username, your 8-digit recovery PIN and a new password of at least 8 characters.");

  const username = body.username.trim();
  const key = "recover:" + username.toLowerCase();
  const locked = await cooldownRemaining(env, key);
  if (locked) return wait(locked);

  const row = await env.DB.prepare("SELECT id,recovery_pin_hash,status FROM accounts WHERE username=? COLLATE NOCASE").bind(username).first<{ id: string; recovery_pin_hash: string; status: string }>();
  const ok = row ? await verifyPassword(pinRaw, row.recovery_pin_hash) : await dummyVerify(pinRaw);
  if (!row || !ok || row.status !== "active") {
    await recordFailure(env, key, 2);
    return error("Unable to verify recovery details.", 401);
  }
  await clearFailures(env, key);
  const newPin = makePin();
  const [newHash, newPinHash] = await Promise.all([passwordHash(body.newPassword), passwordHash(newPin.raw)]);
  await env.DB.batch([
    env.DB.prepare("UPDATE accounts SET password_hash=?,recovery_pin_hash=?,updated_at=datetime('now') WHERE id=?").bind(newHash, newPinHash, row.id),
    env.DB.prepare("DELETE FROM sessions WHERE account_id=?").bind(row.id)
  ]);
  await clearFailures(env, "login:" + username.toLowerCase());
  await audit(env, row.id, "account.recovery", "account", row.id);
  return json({ ok: true, recoveryPin: newPin.display });
}
