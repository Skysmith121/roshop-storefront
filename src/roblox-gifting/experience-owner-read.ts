import type { AuthUser, Env } from "../types";
import { json } from "../security";
import { isPremium } from "../loyalty";
import { experienceLimit } from "./experience-limits";
import { robloxGameUrl } from "./roblox-parse";
import { ownedShop, shopNotFound } from "./shop-owner-gate";

/**
 * Owner dashboard read: EVERY saved experience, including rows beyond the cap after a downgrade and rows the owner switched off.
 * Each row carries a status so the owner can reorder which ones stay live:
 *   live     active and offered to customers right now (it is in shop_experiences_usable)
 *   capped   active, but beyond the Free/Premium cap, so it is stored but not offered; move it up or switch another off to bring it back
 *   inactive switched off by the owner
 * "live" is decided by the same view customers read, so this list can never disagree with the storefront.
 */
export type ExperienceStatus = "live" | "capped" | "inactive";

export interface OwnerExperience {
  id: string; placeId: string; universeId: string | null; title: string; iconUrl: string | null; gameUrl: string;
  verified: boolean; active: boolean; sortOrder: number; status: ExperienceStatus; createdAt: string; updatedAt: string;
}

const row = (r: any): OwnerExperience => ({
  id: r.id, placeId: r.place_id, universeId: r.universe_id ?? null, title: r.title, iconUrl: r.icon_url ?? null, gameUrl: robloxGameUrl(r.place_id),
  verified: !!r.verified, active: !!r.active, sortOrder: r.sort_order,
  status: !r.active ? "inactive" : r.usable_id ? "live" : "capped", createdAt: r.created_at, updatedAt: r.updated_at,
});

export async function ownerExperienceRows(env: Env, shopId: string): Promise<OwnerExperience[]> {
  const rows = await env.DB.prepare(`SELECT e.id,e.place_id,e.universe_id,e.title,e.icon_url,e.verified,e.active,e.sort_order,e.created_at,e.updated_at,u.id AS usable_id
    FROM shop_experiences e LEFT JOIN shop_experiences_usable u ON u.id=e.id
    WHERE e.shop_id=? ORDER BY e.sort_order,e.created_at,e.id`).bind(shopId).all<any>();
  return rows.results.map(row);
}

export async function ownerExperienceById(env: Env, shopId: string, experienceId: string): Promise<OwnerExperience | null> {
  const r = await env.DB.prepare(`SELECT e.id,e.place_id,e.universe_id,e.title,e.icon_url,e.verified,e.active,e.sort_order,e.created_at,e.updated_at,u.id AS usable_id
    FROM shop_experiences e LEFT JOIN shop_experiences_usable u ON u.id=e.id WHERE e.shop_id=? AND e.id=?`).bind(shopId, experienceId).first<any>();
  return r ? row(r) : null;
}

/** GET /api/shops/:shopId/experiences */
export async function ownerListExperiences(env: Env, user: AuthUser, shopId: string): Promise<Response> {
  if (!await ownedShop(env, user, shopId, false)) return shopNotFound();
  const premium = await isPremium(env, shopId);
  const experiences = await ownerExperienceRows(env, shopId);
  const count = (s: ExperienceStatus) => experiences.filter(e => e.status === s).length;
  return json({
    premium, limit: experienceLimit(premium), savedCount: experiences.length,
    liveCount: count("live"), cappedCount: count("capped"), inactiveCount: count("inactive"),
    experiences,
  });
}
