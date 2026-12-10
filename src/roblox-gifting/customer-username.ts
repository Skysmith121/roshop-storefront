import type { Env } from "../types";
import { audit } from "../security";
import { isLookupableRobloxName, robloxProfileUrl } from "./roblox-parse";
import { lookupRobloxUser, type RobloxUserProfile } from "./roblox-users";

/**
 * A customer's PRIVATE Roblox username.
 *  - Stored on accounts.roblox_username and read back only by the account's own owner (see customer-username-routes.ts).
 *    It is never part of any profile, marketplace, shop or admin listing.
 *  - It is a public-profile lookup only: no Roblox login, OAuth, password, cookie or 2FA is ever asked for,
 *    and finding a name on Roblox does NOT prove the customer owns that account.
 *  - Roblox is contacted only when a name is attached or changed (once) and for one lightweight check at purchase time. Page loads never call it.
 */

export const ROBLOX_USERNAME_MAX = 45;
const ALLOWED = /^[A-Za-z0-9_]+$/;

export type UsernameCheck = { ok: true; username: string } | { ok: false; message: string };

/** Trims, then checks length (1-45) and characters (letters, numbers, underscore). */
export function checkRobloxUsername(raw: unknown): UsernameCheck {
  if (typeof raw !== "string") return { ok: false, message: "Enter your Roblox username." };
  const username = raw.trim();
  if (!username) return { ok: false, message: "Enter your Roblox username." };
  if (username.length > ROBLOX_USERNAME_MAX) return { ok: false, message: `Roblox usernames can be at most ${ROBLOX_USERNAME_MAX} characters.` };
  if (!ALLOWED.test(username)) return { ok: false, message: "Use letters, numbers and underscores only." };
  return { ok: true, username };
}

/** The customer's own view of what is saved. */
export interface StoredRobloxUsername {
  username: string;
  foundOnRoblox: boolean;     // true when Roblox returned a profile for this name at save time (not proof of ownership)
  updatedAt: string | null;
}

export async function getStoredUsername(env: Env, accountId: string): Promise<StoredRobloxUsername | null> {
  const r = await env.DB.prepare("SELECT roblox_username,roblox_user_id,roblox_username_updated_at FROM accounts WHERE id=?")
    .bind(accountId).first<{ roblox_username: string | null; roblox_user_id: string | null; roblox_username_updated_at: string | null }>();
  if (!r?.roblox_username) return null;
  return { username: r.roblox_username, foundOnRoblox: !!r.roblox_user_id, updatedAt: r.roblox_username_updated_at };
}

export type SaveResult =
  | { ok: true; username: string; foundOnRoblox: boolean; unchanged: boolean; notice?: string }
  | { ok: false; code: "invalid" | "not_found" | "account_unavailable"; message: string };

/**
 * Attach or update the username. One Roblox lookup, and only when the name actually changed (or was never confirmed).
 *  - Roblox says the name does not exist -> rejected, nothing saved.
 *  - Roblox cannot be reached or is rate limiting -> saved as typed, marked "not confirmed yet"; the purchase-time check confirms it later.
 *  - Names outside Roblox's real 3-20 character shape are accepted within the 45-character cap but never looked up.
 */
export async function saveCustomerRobloxUsername(env: Env, accountId: string, raw: unknown): Promise<SaveResult> {
  const check = checkRobloxUsername(raw);
  if (!check.ok) return { ok: false, code: "invalid", message: check.message };

  const current = await env.DB.prepare("SELECT roblox_username,roblox_user_id FROM accounts WHERE id=? AND status='active'")
    .bind(accountId).first<{ roblox_username: string | null; roblox_user_id: string | null }>();
  if (!current) return { ok: false, code: "account_unavailable", message: "Account unavailable." };
  if (current.roblox_username && current.roblox_user_id && current.roblox_username.toLowerCase() === check.username.toLowerCase())
    return { ok: true, username: current.roblox_username, foundOnRoblox: true, unchanged: true };

  let username = check.username, userId: string | null = null, notice: string | undefined;
  if (isLookupableRobloxName(username)) {
    const found = await lookupRobloxUser(username);
    if (found.status === "found") { username = found.profile.username; userId = found.profile.id; }
    else if (found.status === "not_found") return { ok: false, code: "not_found", message: "No Roblox user with that username was found. Check the spelling." };
    else notice = "Saved. Roblox could not be reached to check this name right now; it will be checked again when you order.";
  } else {
    notice = "Saved. This does not look like a standard Roblox username, so it was not checked.";
  }

  const res = await env.DB.prepare("UPDATE accounts SET roblox_username=?,roblox_user_id=?,roblox_username_updated_at=datetime('now') WHERE id=? AND status='active'")
    .bind(username, userId, accountId).run();
  if (!res.meta.changes) return { ok: false, code: "account_unavailable", message: "Account unavailable." };
  // The audit entry records only that a change happened and whether Roblox confirmed it, never the name itself.
  await audit(env, accountId, "account.roblox_username_set", "account", accountId, "success", { foundOnRoblox: !!userId });
  return { ok: true, username, foundOnRoblox: !!userId, unchanged: false, ...(notice ? { notice } : {}) };
}

/** Removes the saved username and everything derived from it. */
export async function clearCustomerRobloxUsername(env: Env, accountId: string): Promise<{ ok: true; hadUsername: boolean }> {
  const res = await env.DB.prepare("UPDATE accounts SET roblox_username=NULL,roblox_user_id=NULL,roblox_username_updated_at=NULL WHERE id=? AND roblox_username IS NOT NULL")
    .bind(accountId).run();
  const hadUsername = !!res.meta.changes;
  if (hadUsername) await audit(env, accountId, "account.roblox_username_cleared", "account", accountId);
  return { ok: true, hadUsername };
}

/**
 * Optional username given while registering. Call it right after the account row exists.
 * It never throws and never blocks registration: any problem comes back as a status the sign-up page can show.
 */
export async function attachOnRegistration(env: Env, accountId: string, raw: unknown):
  Promise<{ status: "skipped" } | { status: "saved"; foundOnRoblox: boolean; notice?: string } | { status: "rejected"; message: string } | { status: "failed" }> {
  if (raw === undefined || raw === null || (typeof raw === "string" && !raw.trim())) return { status: "skipped" };
  try {
    const r = await saveCustomerRobloxUsername(env, accountId, raw);
    if (r.ok) return { status: "saved", foundOnRoblox: r.foundOnRoblox, ...(r.notice ? { notice: r.notice } : {}) };
    return { status: "rejected", message: r.message };
  } catch (e) {
    console.error("Roblox username attach skipped", String(e));
    return { status: "failed" };
  }
}

/* ---------- purchase-time check ---------- */

/** The recipient values frozen onto an order. Keys match the orders columns added by the delta SQL. */
export interface RecipientSnapshot {
  username: string;
  robloxId: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  profileUrl: string | null;
}

export type PurchaseCheck =
  | { status: "verified"; snapshot: RecipientSnapshot }      // Roblox returned a profile just now
  | { status: "unchecked"; snapshot: RecipientSnapshot }     // Roblox could not be reached; the typed name is kept and staff can re-check it
  | { status: "not_found" }                                  // Roblox says no such user: the order should not go ahead with this name
  | { status: "none" };                                      // nothing saved / nothing given

const fromProfile = (p: RobloxUserProfile): RecipientSnapshot => ({ username: p.username, robloxId: p.id, displayName: p.displayName, avatarUrl: p.avatarUrl, profileUrl: p.profileUrl });

/** One lightweight check of a recipient name (the customer's own, or a friend's they are gifting to). Cached, so repeats cost nothing. */
export async function checkRecipientUsername(raw: unknown): Promise<PurchaseCheck> {
  const check = checkRobloxUsername(raw);
  if (!check.ok) return { status: "none" };
  if (!isLookupableRobloxName(check.username)) return { status: "unchecked", snapshot: { username: check.username, robloxId: null, displayName: null, avatarUrl: null, profileUrl: null } };
  const found = await lookupRobloxUser(check.username);
  if (found.status === "found") return { status: "verified", snapshot: fromProfile(found.profile) };
  if (found.status === "not_found") return { status: "not_found" };
  return { status: "unchecked", snapshot: { username: check.username, robloxId: null, displayName: null, avatarUrl: null, profileUrl: null } };
}

/** Same check for the username saved on the customer's account. Read-only: it does not change the saved row. */
export async function checkSavedUsernameForPurchase(env: Env, accountId: string): Promise<PurchaseCheck> {
  const stored = await getStoredUsername(env, accountId);
  return stored ? checkRecipientUsername(stored.username) : { status: "none" };
}

/** Column values for the order INSERT (orders.recipient_*). The profile URL is rebuilt from the numeric ID, so it can only point at roblox.com. */
export function recipientOrderColumns(s: RecipientSnapshot) {
  return {
    recipient_username: s.username,
    recipient_roblox_id: s.robloxId,
    recipient_display_name: s.displayName,
    recipient_avatar_url: s.avatarUrl,
    recipient_profile_url: s.robloxId ? robloxProfileUrl(s.robloxId) : null,
  };
}
