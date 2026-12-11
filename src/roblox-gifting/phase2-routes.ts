import type { AuthUser, Env } from "../types";
import { error, assertSameOrigin } from "../security";
import { publicGamepasses, ownerRefreshGamepasses, ownerListGamepasses } from "./gamepasses";
import { publicExperiences } from "./experience-public";
import { ownerListExperiences } from "./experience-owner-read";
import { createExperience, deleteExperience, reorderExperiences, updateExperience } from "./experience-owner-write";
import { ownerCreateRobuxTier, ownerDeleteRobuxTier, ownerGetRobuxPlus, ownerSetRobuxPlusSettings, ownerUpdateRobuxTier } from "./robux-plus-owner";
import { publicRobuxPlus } from "./robux-plus-public";
import { ownerGetGifting, ownerSetGiftingSettings } from "./gifting-owner-settings";
import { ownerCreateGiftingItem, ownerDeleteGiftingItem, ownerUpdateGiftingItem } from "./gifting-owner-items";
import { publicInGameGifting } from "./gifting-public";

/**
 * Phase 2 routers. Same style as handleCustomerRobloxRoute: each returns null when the request is not one of its routes,
 * so the existing router carries on. Nothing here is reachable until the two lines below are added to src/index.ts.
 *
 * PUBLIC (no sign-in; reads only; everything comes from shop_experiences_usable)
 *   GET /api/marketplace/shops/:uid/experiences
 *   GET /api/marketplace/shops/:uid/services/robux-plus
 *   GET /api/marketplace/shops/:uid/services/in-game-gifting
 *   Add ONE line in route(), right before the "public" section block:
 *     { const r = await handleShopServicesPublicRoute(request, env, method, seg); if (r) return r; }
 *
 * OWNER (signed in; the shop's owner only)
 *   GET    /api/shops/:shopId/experiences                          all saved experiences with live / capped / inactive status
 *   POST   /api/shops/:shopId/experiences                          add (Place ID or link; manual fallback)
 *   POST   /api/shops/:shopId/experiences/reorder                  { order: [ids] }
 *   PATCH  /api/shops/:shopId/experiences/:id                      edit, switch on/off, set sortOrder
 *   DELETE /api/shops/:shopId/experiences/:id
 *   GET|PUT /api/shops/:shopId/services/robux-plus                 settings + tiers
 *   POST   /api/shops/:shopId/services/robux-plus/tiers
 *   PATCH|DELETE /api/shops/:shopId/services/robux-plus/tiers/:id
 *   GET|PUT /api/shops/:shopId/services/in-game-gifting            settings + items
 *   POST   /api/shops/:shopId/services/in-game-gifting/items
 *   PATCH|DELETE /api/shops/:shopId/services/in-game-gifting/items/:id
 *   Add ONE line near the top of authed() in src/index.ts, next to the Roblox username line:
 *     { const r = await handleShopServicesOwnerRoute(request, env, user, method, seg); if (r) return r; }
 */

export async function handleShopServicesPublicRoute(_request: Request, env: Env, method: string, seg: string[]): Promise<Response | null> {
  if (method !== "GET" || seg[0] !== "api" || seg[1] !== "marketplace" || seg[2] !== "shops" || !seg[3]) return null;
  const uid = seg[3];
  if (seg.length === 7 && seg[4] === "experiences" && seg[6] === "gamepasses") return publicGamepasses(env, uid, seg[5]);
  if (seg.length === 5 && seg[4] === "experiences") return publicExperiences(env, uid);
  if (seg.length === 6 && seg[4] === "services" && seg[5] === "robux-plus") return publicRobuxPlus(env, uid);
  if (seg.length === 6 && seg[4] === "services" && seg[5] === "in-game-gifting") return publicInGameGifting(env, uid);
  return null;
}

export async function handleShopServicesOwnerRoute(request: Request, env: Env, user: AuthUser, method: string, seg: string[]): Promise<Response | null> {
  if (seg[0] !== "api" || seg[1] !== "shops" || !seg[2] || seg[2] === "mine") return null;
  const shopId = seg[2], area = seg[3], n = seg.length;
  if (area === "experiences" && seg.length === 6 && seg[5] === "gamepasses" && method === "POST") return ownerRefreshGamepasses(request, env, user, shopId, seg[4]);
  if (area === "experiences" && seg.length === 6 && seg[5] === "gamepasses" && method === "GET") return ownerListGamepasses(env, user, shopId, seg[4]);
  const isExperiences = area === "experiences" && n >= 4 && n <= 5;
  const isServices = area === "services" && n >= 5 && n <= 7 && (seg[4] === "robux-plus" || seg[4] === "in-game-gifting");
  if (!isExperiences && !isServices) return null;

  const guard = (): Response | null => (method !== "GET" && !assertSameOrigin(request) ? error("Invalid request origin.", 403) : null);

  if (isExperiences) {
    if (n === 4) {
      if (method === "GET") return ownerListExperiences(env, user, shopId);
      if (method === "POST") return guard() ?? createExperience(request, env, user, shopId);
      return error("Method not allowed.", 405);
    }
    if (seg[4] === "reorder") return method === "POST" ? guard() ?? reorderExperiences(request, env, user, shopId) : error("Method not allowed.", 405);
    if (method === "PATCH") return guard() ?? updateExperience(request, env, user, shopId, seg[4]);
    if (method === "DELETE") return guard() ?? deleteExperience(env, user, shopId, seg[4]);
    return error("Method not allowed.", 405);
  }

  if (seg[4] === "robux-plus") {
    if (n === 5) {
      if (method === "GET") return ownerGetRobuxPlus(env, user, shopId);
      if (method === "PUT") return guard() ?? ownerSetRobuxPlusSettings(request, env, user, shopId);
      return error("Method not allowed.", 405);
    }
    if (seg[5] !== "tiers") return null;
    if (n === 6) return method === "POST" ? guard() ?? ownerCreateRobuxTier(request, env, user, shopId) : error("Method not allowed.", 405);
    if (method === "PATCH") return guard() ?? ownerUpdateRobuxTier(request, env, user, shopId, seg[6]);
    if (method === "DELETE") return guard() ?? ownerDeleteRobuxTier(env, user, shopId, seg[6]);
    return error("Method not allowed.", 405);
  }

  if (n === 5) {
    if (method === "GET") return ownerGetGifting(env, user, shopId);
    if (method === "PUT") return guard() ?? ownerSetGiftingSettings(request, env, user, shopId);
    return error("Method not allowed.", 405);
  }
  if (seg[5] !== "items") return null;
  if (n === 6) return method === "POST" ? guard() ?? ownerCreateGiftingItem(request, env, user, shopId) : error("Method not allowed.", 405);
  if (method === "PATCH") return guard() ?? ownerUpdateGiftingItem(request, env, user, shopId, seg[6]);
  if (method === "DELETE") return guard() ?? ownerDeleteGiftingItem(env, user, shopId, seg[6]);
  return error("Method not allowed.", 405);
}
