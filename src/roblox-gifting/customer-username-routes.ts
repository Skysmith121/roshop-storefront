import type { AuthUser, Env } from "../types";
import { json, error, readJson, rateLimit, assertSameOrigin } from "../security";
import { clearCustomerRobloxUsername, refreshStoredUsername, saveCustomerRobloxUsername } from "./customer-username";

/**
 * Self-service endpoints. Every one acts on the signed-in account only; there is no account id in the URL or body, so no one can read or change anyone else's.
 *   GET    /api/account/roblox   -> { username: { username, foundOnRoblox, status: "confirmed"|"pending"|"not_found", message?, profile?, updatedAt } | null }
 *                                   A Pending name is lazily re-checked here; a Roblox 429 or error leaves it Pending and never fails the request.
 *   PUT    /api/account/roblox   body { username }  -> attach or update
 *   DELETE /api/account/roblox   -> clear
 * Returns null when the request is not one of these, so the caller's router can carry on.
 *
 * To switch it on later, add ONE line near the top of authed() in src/index.ts:
 *   { const r = await handleCustomerRobloxRoute(request, env, user, method, seg); if (r) return r; }
 */
export async function handleCustomerRobloxRoute(request: Request, env: Env, user: AuthUser, method: string, seg: string[]): Promise<Response | null> {
  if (seg.length !== 3 || seg[0] !== "api" || seg[1] !== "account" || seg[2] !== "roblox") return null;

  if (method === "GET") return json({ username: await refreshStoredUsername(env, user.id) });

  if (method !== "PUT" && method !== "DELETE") return error("Method not allowed.", 405);
  if (!assertSameOrigin(request)) return error("Invalid request origin.", 403);

  if (method === "DELETE") return json(await clearCustomerRobloxUsername(env, user.id));

  if (!await rateLimit(env, "roblox-username:" + user.id, 12, 3600)) return error("Too many changes. Try again later.", 429);
  const body = await readJson(request);
  const result = await saveCustomerRobloxUsername(env, user.id, body?.username);
  if (result.ok) return json(result);
  // Exact name unknown: 404 with up to 5 close matches (or why they could not be loaded), so the page can offer "Did you mean...".
  if (result.code === "not_found") return json({ error: result.message, code: "not_found", suggestions: result.suggestions, ...(result.suggestionsError ? { suggestionsError: result.suggestionsError } : {}) }, 404);
  return error(result.message, result.code === "invalid" ? 400 : 409);
}
