import type { AuthUser, Env } from "../types";
import { json, error, rateLimit, assertSameOrigin } from "../security";
import { TtlCache } from "./roblox-cache";
import { robloxGet } from "./roblox-http";
import { cleanLine, safeHttpsUrl } from "./roblox-parse";
import { lookupRobloxExperience } from "./roblox-experiences";
import { ownedShop, publicShopByUid, shopNotFound } from "./shop-owner-gate";
import { gamepassPriceMinor, readGamepassPricing, readGiftingSettings } from "./gifting-pricing";

export interface Gamepass { passId: string; name: string; robuxPrice: number; iconUrl: string | null; }
type Result = { ok: true; passes: Gamepass[]; truncated: boolean } | { ok: false };
const cache = new TtlCache<Result>(100);
const MAX_PAGES = 5;

async function fetchPasses(universeId: string, fresh = false): Promise<Result> {
  const hit = fresh ? undefined : cache.get(universeId);
  if (hit) return hit;
  const found: Omit<Gamepass, "iconUrl">[] = [];
  let token = "", pages = 0;
  do {
    const r = await robloxGet<any>(`https://apis.roblox.com/game-passes/v1/universes/${universeId}/game-passes?passView=Full&pageSize=50${token ? "&pageToken=" + encodeURIComponent(token) : ""}`);
    if (!r.ok || !Array.isArray(r.json?.gamePasses)) { const bad: Result = { ok: false }; cache.set(universeId, bad, 60_000); return bad; }
    for (const g of r.json.gamePasses) {
      const price = Number(g?.price), name = (cleanLine(g?.displayName || g?.name) ?? "").slice(0, 80);
      // off-sale or unpriced passes are never offered
      if (g?.isForSale !== true || !Number.isSafeInteger(price) || price < 1 || !/^\d{1,16}$/.test(String(g?.id)) || !name) continue;
      found.push({ passId: String(g.id), name, robuxPrice: price });
    }
    token = typeof r.json.nextPageToken === "string" ? r.json.nextPageToken : "";
  } while (token && ++pages < MAX_PAGES);
  const icons = new Map<string, string | null>();
  for (let i = 0; i < found.length; i += 50) {
    const t = await robloxGet<any>(`https://thumbnails.roblox.com/v1/game-passes?gamePassIds=${found.slice(i, i + 50).map(p => p.passId).join(",")}&size=150x150&format=Png&isCircular=false`);
    if (t.ok) for (const d of t.json?.data ?? []) icons.set(String(d.targetId), safeHttpsUrl(d.imageUrl));
  }
  const out: Result = { ok: true, passes: found.map(p => ({ ...p, iconUrl: icons.get(p.passId) ?? null })), truncated: !!token };
  cache.set(universeId, out, 10 * 60_000);
  return out;
}

/** The game must be one of this shop's usable experiences. */
export async function experiencePasses(env: Env, shopId: string, experienceId: string, fresh = false) {
  const exp = await env.DB.prepare("SELECT id,place_id,universe_id,title,icon_url,verified FROM shop_experiences_usable WHERE shop_id=? AND id=?").bind(shopId, experienceId).first<any>();
  if (!exp) return null;
  let universeId: string | null = exp.universe_id ?? null;
  if (!universeId) { const l = await lookupRobloxExperience(exp.place_id); if (l.status === "found") universeId = l.experience.universeId; }
  const result: Result = universeId ? await fetchPasses(universeId, fresh) : { ok: false };
  return { exp, result };
}

export async function publicGamepasses(env: Env, shopUid: string, experienceId: string) {
  const shop = await publicShopByUid(env, shopUid);
  if (!shop) return error("Shop not found.", 404);
  const s = await readGiftingSettings(env, shop.id);
  const f = s.enabled ? await experiencePasses(env, shop.id, experienceId) : null;
  if (!f) return error("That game is not offered by this shop.", 404);
  const pricing = await readGamepassPricing(env, shop.id);
  if (!f.result.ok) return error("Gamepasses could not be loaded from Roblox. Try again shortly.", 503);
  return json({ truncated: f.result.truncated, items: f.result.passes.map(p => ({ id: `gp:${experienceId}:${p.passId}`, kind: "gamepass", name: p.name, description: "", robuxPrice: p.robuxPrice, iconUrl: p.iconUrl, estimatedPriceMinor: gamepassPriceMinor(p.passId, p.robuxPrice, s.rateMinorPer1000Robux, pricing), live: true })) });
}

export async function ownerRefreshGamepasses(request: Request, env: Env, user: AuthUser, shopId: string, experienceId: string) {
  if (!assertSameOrigin(request)) return error("Invalid request origin.", 403);
  if (!await ownedShop(env, user, shopId, true)) return shopNotFound();
  if (!await rateLimit(env, "gp-refresh:" + user.id, 30, 3600)) return error("Too many refreshes. Try again later.", 429);
  const f = await experiencePasses(env, shopId, experienceId, true);
  if (!f) return error("Switch this game on before refreshing it.", 404);
  if (!f.result.ok) return error("Roblox could not be reached. Try again shortly.", 503);
  return json({ ok: true, count: f.result.passes.length });
}

/** GET /api/shops/:shopId/experiences/:experienceId/gamepasses. The on-sale gamepasses of one of the shop's live games, for the owner's Gamepass Listings. */
export async function ownerListGamepasses(env: Env, user: AuthUser, shopId: string, experienceId: string) {
  if (!await ownedShop(env, user, shopId, false)) return shopNotFound();
  const f = await experiencePasses(env, shopId, experienceId);
  if (!f) return error("Switch this game on to see its gamepasses.", 404);
  if (!f.result.ok) return error("Gamepasses could not be loaded from Roblox. Try again shortly.", 503);
  return json({ truncated: f.result.truncated, items: f.result.passes.map(p => ({ passId: p.passId, name: p.name, robuxPrice: p.robuxPrice, iconUrl: p.iconUrl })) });
}
