import { TtlCache } from "./roblox-cache";
import { robloxGet, robloxPost } from "./roblox-http";
import { isLookupableRobloxName, isNumericId, robloxProfileUrl, safeHttpsUrl } from "./roblox-parse";

/** Public Roblox profile data for one username. This is a public lookup, not a link to the person's account and not proof they own it. */
export interface RobloxUserProfile {
  id: string;
  username: string;          // Roblox's own spelling and capitalisation
  displayName: string;
  avatarUrl: string | null;
  profileUrl: string;
}

export type UserLookup =
  | { status: "found"; profile: RobloxUserProfile; cached: boolean }
  | { status: "not_found" }
  | { status: "invalid" }          // the text cannot be a Roblox username, so Roblox was not asked
  | { status: "rate_limited" }
  | { status: "unavailable" };

const POSITIVE_TTL_MS = 10 * 60_000;
const NO_AVATAR_TTL_MS = 60_000;     // a profile without an avatar is retried soon
const NEGATIVE_TTL_MS = 2 * 60_000;
const cache = new TtlCache<UserLookup>(300);

const short = (v: unknown, fallback: string) => (typeof v === "string" && v.length > 0 && v.length <= 60 ? v : fallback);

/**
 * Looks one username up on Roblox (users API, then one avatar call). Cached for a few minutes, so repeating it costs nothing.
 * The avatar is optional: if only the avatar call fails the profile is still returned, with avatarUrl null.
 */
export async function lookupRobloxUser(rawUsername: string): Promise<UserLookup> {
  const name = typeof rawUsername === "string" ? rawUsername.trim() : "";
  if (!isLookupableRobloxName(name)) return { status: "invalid" };
  const key = name.toLowerCase();
  const hit = cache.get(key);
  if (hit) return hit.status === "found" ? { ...hit, cached: true } : hit;

  const found = await robloxPost<{ data?: { id?: number; name?: string; displayName?: string }[] }>(
    "https://users.roblox.com/v1/usernames/users", { usernames: [name], excludeBannedUsers: false });
  if (!found.ok) return found.reason === "not_found" ? { status: "not_found" } : { status: found.reason };
  const rows = Array.isArray(found.json?.data) ? found.json.data : [];
  // Roblox echoes the requested name back as requestedUsername; prefer the exact (case-insensitive) match, never a stray row.
  const user = rows.find((r: any) => typeof r?.name === "string" && r.name.toLowerCase() === key) ?? rows[0];
  const id = user && Number.isSafeInteger(Number(user.id)) && Number(user.id) > 0 ? String(user.id) : null;
  if (!id || !isNumericId(id)) { const miss: UserLookup = { status: "not_found" }; cache.set(key, miss, NEGATIVE_TTL_MS); return miss; }

  const thumb = await robloxGet<{ data?: { imageUrl?: string | null }[] }>(
    `https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${id}&size=150x150&format=Png&isCircular=false`);
  const avatarUrl = thumb.ok ? safeHttpsUrl(thumb.json?.data?.[0]?.imageUrl) : null;

  const username = short(user?.name, name);
  const profile: RobloxUserProfile = { id, username, displayName: short(user?.displayName, username), avatarUrl, profileUrl: robloxProfileUrl(id) };
  const result: UserLookup = { status: "found", profile, cached: false };
  cache.set(key, result, avatarUrl ? POSITIVE_TTL_MS : NO_AVATAR_TTL_MS);
  return result;
}

export const clearRobloxUserCache = () => cache.clear();
