import type { Env } from "../types";
import { audit } from "../security";
import { isLookupableRobloxName, robloxProfileUrl } from "./roblox-parse";
import { lookupRobloxUser, type RobloxUserProfile, type SuggestionsError } from "./roblox-users";

/**
 * A customer's PRIVATE Roblox username.
 *  - Stored on accounts.roblox_username and read back only by the account's own owner (see customer-username-routes.ts).
 *    It is never part of any profile, marketplace, shop or admin listing.
 *  - It is a public-profile lookup only: no Roblox login, OAuth, password, cookie or 2FA is ever asked for,
 *    and finding a name on Roblox does NOT prove the customer owns that account.
 *  - Roblox is contacted when a name is attached or changed, for one lightweight check at purchase time, and (lazily) when /account or checkout finds the saved name still Pending.
 *    A name Roblox already confirmed is never looked up again on page loads.
 *  - Pending = saved but not yet confirmed (Roblox rate limited / unreachable). It is derived from the existing columns (roblox_username set, roblox_user_id NULL); no schema is involved.
 */

export const ROBLOX_USERNAME_MAX = 45;
export const ROBLOX_USERNAME_MIN = 3;
const ALLOWED = /^[A-Za-z0-9_]{3,45}$/;   // letters, digits, any number of underscores

export type UsernameCheck = { ok: true; username: string } | { ok: false; message: string };

/** Trims, then checks length (3-45) and characters (letters, numbers, underscore; several underscores are fine). */
export function checkRobloxUsername(raw: unknown): UsernameCheck {
  if (typeof raw !== "string") return { ok: false, message: "Enter your Roblox username." };
  const username = raw.trim();
  if (!username) return { ok: false, message: "Enter your Roblox username." };
  if (username.length > ROBLOX_USERNAME_MAX) return { ok: false, message: `Roblox usernames can be at most ${ROBLOX_USERNAME_MAX} characters.` };
  if (username.length < ROBLOX_USERNAME_MIN) return { ok: false, message: `Roblox usernames must be at least ${ROBLOX_USERNAME_MIN} characters.` };
  if (!ALLOWED.test(username)) return { ok: false, message: "Use letters, numbers and underscores only." };
  return { ok: true, username };
}

/** The customer's own view of what is saved. */
export type RobloxProfileView = { id: string; displayName: string; avatarUrl: string | null; profileUrl: string };
export type StoredStatus = "confirmed" | "pending" | "not_found";

export const PENDING_MESSAGE = "Pending verification: Roblox's lookup is temporarily rate limited or unavailable. Your username is saved and will be re-checked automatically.";
export const NOT_FOUND_MESSAGE = "No Roblox user with this username was found. Check the spelling and save the correct name.";

export interface StoredRobloxUsername {
  username: string;
  foundOnRoblox: boolean;     // true when Roblox returned a profile for this name (not proof of ownership)
  status: StoredStatus;       // confirmed | pending (still to be re-checked) | not_found (Roblox says it does not exist)
  message?: string;           // plain-language explanation for pending / not_found
  profile?: RobloxProfileView; // present when this call just resolved the profile
  suggestions?: RobloxUserProfile[];   // close matches, only with status "not_found"
  suggestionsError?: SuggestionsError; // why suggestions could not be loaded (Roblox busy / unreachable)
  updatedAt: string | null;
}

export async function getStoredUsername(env: Env, accountId: string): Promise<StoredRobloxUsername | null> {
  const r = await env.DB.prepare("SELECT roblox_username,roblox_user_id,roblox_username_updated_at FROM accounts WHERE id=?")
    .bind(accountId).first<{ roblox_username: string | null; roblox_user_id: string | null; roblox_username_updated_at: string | null }>();
  if (!r?.roblox_username) return null;
  return r.roblox_user_id
    ? { username: r.roblox_username, foundOnRoblox: true, status: "confirmed", updatedAt: r.roblox_username_updated_at }
    : { username: r.roblox_username, foundOnRoblox: false, status: "pending", message: PENDING_MESSAGE, updatedAt: r.roblox_username_updated_at };
}

const profileView = (p: RobloxUserProfile): RobloxProfileView => ({ id: p.id, displayName: p.displayName, avatarUrl: p.avatarUrl, profileUrl: p.profileUrl });

/** Turns a Pending name into a confirmed one using the existing columns. Only touches a row that is still unconfirmed and still holds the same name. */
async function promoteToConfirmed(env: Env, accountId: string, typedName: string, profile: RobloxUserProfile): Promise<void> {
  try {
    const res = await env.DB.prepare("UPDATE accounts SET roblox_username=?,roblox_user_id=? WHERE id=? AND status='active' AND roblox_user_id IS NULL AND lower(roblox_username)=lower(?)")
      .bind(profile.username, profile.id, accountId, typedName).run();
    if (res.meta.changes) await audit(env, accountId, "account.roblox_username_confirmed", "account", accountId, "success", { foundOnRoblox: true });
  } catch (e) { console.error("Roblox username promotion skipped", String(e)); }
}

// Keeps lazy retries gentle: one Roblox attempt per account per 20 seconds per worker instance, however often the page reloads.
const RETRY_GAP_MS = 20_000;
const lastRetry = new Map<string, number>();
function retryDue(accountId: string): boolean {
  const now = Date.now(), last = lastRetry.get(accountId) ?? 0;
  if (now - last < RETRY_GAP_MS) return false;
  if (lastRetry.size > 500) lastRetry.clear();
  lastRetry.set(accountId, now);
  return true;
}

/**
 * What /account shows. A confirmed name is returned as-is with no Roblox call. A Pending name is re-checked here:
 *  - Roblox confirms it  -> promoted to confirmed (stored id + Roblox's spelling) and returned with the resolved profile.
 *  - Roblox says no such user -> returned as "not_found" so the page can say so; the saved name is left for the customer to fix or remove.
 *  - 429, timeout or any other problem -> stays Pending, silently. This function never throws.
 */
export async function refreshStoredUsername(env: Env, accountId: string): Promise<StoredRobloxUsername | null> {
  const stored = await getStoredUsername(env, accountId);
  if (!stored || stored.status !== "pending") return stored;
  try {
    if (!retryDue(accountId)) return stored;
    const found = await lookupRobloxUser(stored.username, { suggest: true });
    if (found.status === "found") {
      await promoteToConfirmed(env, accountId, stored.username, found.profile);
      return { username: found.profile.username, foundOnRoblox: true, status: "confirmed", profile: profileView(found.profile), updatedAt: stored.updatedAt };
    }
    if (found.status === "not_found") return { ...stored, status: "not_found", message: NOT_FOUND_MESSAGE, ...(found.suggestions?.length ? { suggestions: found.suggestions } : {}), ...(found.suggestionsError ? { suggestionsError: found.suggestionsError } : {}) };
  } catch (e) { console.error("Roblox username re-check skipped", String(e)); }
  return stored;
}

export type SaveResult =
  | { ok: true; username: string; foundOnRoblox: boolean; unchanged: boolean; verification: "confirmed" | "pending"; profile?: RobloxProfileView; notice?: string }
  | { ok: false; code: "invalid" | "account_unavailable"; message: string }
  | { ok: false; code: "not_found"; message: string; suggestions: RobloxUserProfile[]; suggestionsError?: SuggestionsError };

/**
 * Attach or update the username. One Roblox lookup, and only when the name actually changed (or was never confirmed).
 *  - Roblox says the name does not exist -> rejected, nothing saved.
 *  - Roblox is rate limiting (429), cannot be reached or errors -> never blocks: saved as typed and marked Pending; /account and checkout re-check it automatically.
 *  - Every name that passes the 3-45 character check is looked up on Roblox; nothing is skipped as "non-standard".
 */
export async function saveCustomerRobloxUsername(env: Env, accountId: string, raw: unknown): Promise<SaveResult> {
  const check = checkRobloxUsername(raw);
  if (!check.ok) return { ok: false, code: "invalid", message: check.message };

  const current = await env.DB.prepare("SELECT roblox_username,roblox_user_id FROM accounts WHERE id=? AND status='active'")
    .bind(accountId).first<{ roblox_username: string | null; roblox_user_id: string | null }>();
  if (!current) return { ok: false, code: "account_unavailable", message: "Account unavailable." };
  if (current.roblox_username && current.roblox_user_id && current.roblox_username.toLowerCase() === check.username.toLowerCase())
    return { ok: true, username: current.roblox_username, foundOnRoblox: true, unchanged: true, verification: "confirmed" };

  let username = check.username, userId: string | null = null, notice: string | undefined;
  let profile: RobloxProfileView | undefined;
  const found = await lookupRobloxUser(username, { suggest: true });
  if (found.status === "found") {
    username = found.profile.username; userId = found.profile.id;
    profile = profileView(found.profile);
  } else if (found.status === "not_found") {
    // Exact name unknown: hand back up to 5 close matches so the customer can pick the right account with one tap.
    return { ok: false, code: "not_found", message: "No Roblox user with that exact username was found. Check the spelling or pick a close match below.",
      suggestions: found.suggestions ?? [], ...(found.suggestionsError ? { suggestionsError: found.suggestionsError } : {}) };
  } else {
    // 429, timeout or any upstream problem: this says nothing about the name's format, so the save goes ahead as Pending.
    notice = "Saved as Pending verification. Roblox's lookup is temporarily rate limited or unavailable, so we'll re-check automatically once it clears.";
  }

  const res = await env.DB.prepare("UPDATE accounts SET roblox_username=?,roblox_user_id=?,roblox_username_updated_at=datetime('now') WHERE id=? AND status='active'")
    .bind(username, userId, accountId).run();
  if (!res.meta.changes) return { ok: false, code: "account_unavailable", message: "Account unavailable." };
  // The audit entry records only that a change happened and whether Roblox confirmed it, never the name itself.
  await audit(env, accountId, "account.roblox_username_set", "account", accountId, "success", { foundOnRoblox: !!userId });
  return { ok: true, username, foundOnRoblox: !!userId, unchanged: false, verification: userId ? "confirmed" : "pending", ...(profile ? { profile } : {}), ...(notice ? { notice } : {}) };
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
  if (!stored) return { status: "none" };
  const check = await checkRecipientUsername(stored.username);
  // A Pending name that Roblox now confirms is promoted. Rate limits or errors leave it Pending and the order carries on as "unchecked".
  if (check.status === "verified" && stored.status === "pending" && check.snapshot.robloxId) {
    await promoteToConfirmed(env, accountId, stored.username, { id: check.snapshot.robloxId, username: check.snapshot.username, displayName: check.snapshot.displayName ?? check.snapshot.username, avatarUrl: check.snapshot.avatarUrl, profileUrl: check.snapshot.profileUrl ?? robloxProfileUrl(check.snapshot.robloxId) });
  }
  return check;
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
