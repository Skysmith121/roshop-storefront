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

/** Why close-match suggestions could not be loaded (never "no matches": that is just an empty list). */
export type SuggestionsError = "rate_limited" | "unavailable";

export type UserLookup =
  | { status: "found"; profile: RobloxUserProfile; cached: boolean }
  | { status: "not_found"; suggestions?: RobloxUserProfile[]; suggestionsError?: SuggestionsError }   // suggestions only when the caller asked for them (suggest: true)
  | { status: "invalid" }          // the text cannot be a Roblox username, so Roblox was not asked
  | { status: "rate_limited" }
  | { status: "unavailable" };

const POSITIVE_TTL_MS = 10 * 60_000;
const NO_AVATAR_TTL_MS = 60_000;     // a profile without an avatar is retried soon
const NEGATIVE_TTL_MS = 2 * 60_000;
const cache = new TtlCache<UserLookup>(300);
const SUGGEST_TTL_MS = 2 * 60_000;
const SUGGEST_ERROR_TTL_MS = 15_000;     // a failed suggestion attempt is retried soon
const suggestCache = new TtlCache<CloseMatches>(200);
const MAX_SUGGESTIONS = 5;
const SEARCH_LIMIT = 10;                 // Roblox's search only accepts 10, 25, 50 or 100; the top 5 are kept
const BATCH_MAX = 200;                   // usernames per POST
const VARIANT_MAX = 400;                 // at most two batches of one-character typo guesses

const short = (v: unknown, fallback: string) => (typeof v === "string" && v.length > 0 && v.length <= 60 ? v : fallback);

export interface LookupOptions { suggest?: boolean }
interface CloseMatches { profiles: RobloxUserProfile[]; error?: SuggestionsError }

/**
 * Looks one username up on Roblox (users API, then one avatar call). Cached for a few minutes, so repeating it costs nothing.
 * The avatar is optional: if only the avatar call fails the profile is still returned, with avatarUrl null.
 * With { suggest: true } a name Roblox does not know also returns up to 5 close matches (see closeMatches); other callers are unaffected.
 */
export async function lookupRobloxUser(rawUsername: string, opts: LookupOptions = {}): Promise<UserLookup> {
  const name = typeof rawUsername === "string" ? rawUsername.trim() : "";
  if (!isLookupableRobloxName(name)) return { status: "invalid" };
  const key = name.toLowerCase();
  const hit = cache.get(key);
  if (hit) {
    if (hit.status === "found") return { ...hit, cached: true };
    return hit.status === "not_found" && opts.suggest ? withSuggestions(name, hit) : hit;
  }

  const found = await robloxPost<{ data?: { id?: number; name?: string; displayName?: string }[] }>(
    "https://users.roblox.com/v1/usernames/users", { usernames: [name], excludeBannedUsers: true });
  if (!found.ok) {
    if (found.reason !== "not_found") return { status: found.reason };       // 429 / 5xx / network: never reported as "not found"
    return opts.suggest ? withSuggestions(name, { status: "not_found" }) : { status: "not_found" };
  }
  const rows = Array.isArray(found.json?.data) ? found.json.data : [];
  // Roblox echoes the requested name back as requestedUsername; prefer the exact (case-insensitive) match, never a stray row.
  const user = rows.find((r: any) => typeof r?.name === "string" && r.name.toLowerCase() === key) ?? rows[0];
  const id = user && Number.isSafeInteger(Number(user.id)) && Number(user.id) > 0 ? String(user.id) : null;
  if (!id || !isNumericId(id)) {
    const miss: UserLookup = { status: "not_found" }; cache.set(key, miss, NEGATIVE_TTL_MS);
    return opts.suggest ? withSuggestions(name, miss) : miss;
  }

  const avatars = await avatarMap([id]);
  const avatarUrl = avatars.get(id) ?? null;

  const username = short(user?.name, name);
  const profile: RobloxUserProfile = { id, username, displayName: short(user?.displayName, username), avatarUrl, profileUrl: robloxProfileUrl(id) };
  const result: UserLookup = { status: "found", profile, cached: false };
  cache.set(key, result, avatarUrl ? POSITIVE_TTL_MS : NO_AVATAR_TTL_MS);
  return result;
}

/** Headshots for several users in one call. Never throws and never fails the lookup: anything missing is simply absent from the map. */
async function avatarMap(ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const good = ids.filter(isNumericId);
  if (!good.length) return out;
  const thumb = await robloxGet<{ data?: { targetId?: number; imageUrl?: string | null }[] }>(
    `https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${good.join(",")}&size=150x150&format=Png&isCircular=false`);
  if (!thumb.ok) return out;
  const rows = Array.isArray(thumb.json?.data) ? thumb.json.data : [];
  rows.forEach((r, i) => {
    const url = safeHttpsUrl(r?.imageUrl);
    const id = r?.targetId !== undefined ? String(r.targetId) : good.length === rows.length ? good[i] : "";
    if (url && id) out.set(id, url);
  });
  return out;
}

async function withSuggestions(name: string, base: { status: "not_found" }): Promise<UserLookup> {
  const close = await closeMatches(name);
  return { ...base, suggestions: close.profiles, ...(close.error ? { suggestionsError: close.error } : {}) };
}

/* ---------- close-match discovery ---------- */

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789_";
const NAME_OK = /^[A-Za-z0-9_]{3,45}$/;

/** Edit distance, used only to rank a handful of candidates. */
function distance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]; prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return prev[b.length];
}

/** One-character typos of a name, most likely first: a missing letter is the most common slip (Indchels -> Indnchels), then extra or swapped letters. */
function typoVariants(name: string): string[] {
  const n = name.toLowerCase(), out = new Set<string>();
  for (let i = 0; i < n.length; i++) out.add(n.slice(0, i) + n.slice(i + 1));                                           // extra letter typed
  for (let i = 0; i < n.length - 1; i++) out.add(n.slice(0, i) + n[i + 1] + n[i] + n.slice(i + 2));                     // two letters swapped
  for (let i = 0; i <= n.length; i++) for (const c of ALPHABET) out.add(n.slice(0, i) + c + n.slice(i));                // letter missing
  for (let i = 0; i < n.length; i++) for (const c of ALPHABET.slice(0, 26)) out.add(n.slice(0, i) + c + n.slice(i + 1)); // letter mistyped
  out.delete(n);
  return [...out].filter(v => NAME_OK.test(v)).slice(0, VARIANT_MAX);
}

type Row = { id?: number; name?: string; displayName?: string };

/**
 * Up to 5 accounts whose usernames are close to a name Roblox does not know. Two sources run together:
 *  1. Roblox's own search (GET users/search), and
 *  2. one-character typo guesses resolved exactly in batches (POST usernames/users), which finds names a keyword search can miss.
 * If every source fails the result says why (rate_limited / unavailable) so the caller never mistakes a hiccup for "no matches".
 * Cached briefly per name; a failed attempt is cached for only a few seconds.
 */
export async function closeMatches(rawName: string): Promise<CloseMatches> {
  const name = rawName.trim(), key = name.toLowerCase();
  const hit = suggestCache.get(key); if (hit) return hit;

  const variants = typoVariants(name), batches: string[][] = [];
  for (let i = 0; i < variants.length; i += BATCH_MAX) batches.push(variants.slice(i, i + BATCH_MAX));
  const [search, ...resolved] = await Promise.all([
    robloxGet<{ data?: Row[] }>(`https://users.roblox.com/v1/users/search?keyword=${encodeURIComponent(name)}&limit=${SEARCH_LIMIT}`),
    ...batches.map(b => robloxPost<{ data?: Row[] }>("https://users.roblox.com/v1/usernames/users", { usernames: b, excludeBannedUsers: true }))]);

  const rows: Row[] = [];
  let failure: SuggestionsError | undefined;
  for (const r of [search, ...resolved]) {
    if (r.ok) { if (Array.isArray(r.json?.data)) rows.push(...r.json.data); }
    else if (r.reason === "rate_limited") failure = "rate_limited";
    else if (r.reason === "unavailable" && failure !== "rate_limited") failure = "unavailable";
  }

  // De-duplicate by id, drop anything that is not a clean numeric id and name, rank by closeness to what was typed.
  const seen = new Set<string>(), ranked: { row: Row; id: string; dist: number }[] = [];
  for (const row of rows) {
    const id = Number.isSafeInteger(Number(row?.id)) && Number(row.id) > 0 ? String(row.id) : "";
    if (!id || !isNumericId(id) || seen.has(id) || typeof row?.name !== "string" || !NAME_OK.test(row.name) || row.name.toLowerCase() === key) continue;
    seen.add(id); ranked.push({ row, id, dist: distance(key, row.name.toLowerCase()) });
  }
  ranked.sort((a, b) => a.dist - b.dist);
  const top = ranked.slice(0, MAX_SUGGESTIONS);

  const avatars = top.length ? await avatarMap(top.map(t => t.id)) : new Map<string, string>();
  const profiles = top.map(({ row, id }): RobloxUserProfile => {
    const username = short(row.name, "");
    return { id, username, displayName: short(row.displayName, username), avatarUrl: avatars.get(id) ?? null, profileUrl: robloxProfileUrl(id) };
  });
  // Matches found despite a partial failure are still worth showing; with nothing found, a failure is reported as such.
  const result: CloseMatches = profiles.length || !failure ? { profiles } : { profiles, error: failure };
  suggestCache.set(key, result, result.error ? SUGGEST_ERROR_TTL_MS : SUGGEST_TTL_MS);
  return result;
}

export const clearRobloxUserCache = () => { cache.clear(); suggestCache.clear(); };
