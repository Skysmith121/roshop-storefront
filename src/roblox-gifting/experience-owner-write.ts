import type { AuthUser, Env } from "../types";
import { json, error, id, audit, readJson, rateLimit, premiumSql } from "../security";
import { isPremium } from "../loyalty";
import { FREE_EXPERIENCE_LIMIT, PREMIUM_EXPERIENCE_LIMIT, experienceLimit } from "./experience-limits";
import { lookupRobloxExperience } from "./roblox-experiences";
import { cleanLine, parsePlaceId, safeHttpsUrl } from "./roblox-parse";
import { ownerExperienceById } from "./experience-owner-read";
import { ownedShop, shopNotFound } from "./shop-owner-gate";
import { MAX_SORT_ORDER, anyInvalid, boolField, buildPatch, intField, isUniqueViolation, looksLikeId, textField } from "./service-input";

/**
 * Owner writes for a shop's experiences: add, edit, switch on/off, reorder, delete.
 * The tier limit (30 Free / 250 Premium, from experience-limits.ts) is enforced INSIDE the INSERT statement,
 * so two requests sent at the same moment can never push a shop past it. Rows are never deleted because of a downgrade.
 */

const limitMessage = (premium: boolean) =>
  premium ? `This shop has reached the Premium limit of ${PREMIUM_EXPERIENCE_LIMIT} saved experiences.`
          : `Free shops can save up to ${FREE_EXPERIENCE_LIMIT} experiences. Delete one, or upgrade to Premium for up to ${PREMIUM_EXPERIENCE_LIMIT}.`;

const savedCount = async (env: Env, shopId: string) =>
  (await env.DB.prepare("SELECT COUNT(*) AS n FROM shop_experiences WHERE shop_id=?").bind(shopId).first<{ n: number }>())?.n ?? 0;

/**
 * POST /api/shops/:shopId/experiences   body { input, title?, iconUrl? }
 *  input    a Place ID or a roblox.com/games link
 *  title    only used when Roblox cannot be reached (manual fallback); required then
 *  iconUrl  optional https image for the manual fallback
 * Roblox answers -> its title and icon are saved and the row is marked verified.
 * Roblox is rate limiting or down -> the owner's typed title is saved (not verified); without one the reply is 422 "manual_required" so the page can ask.
 * Roblox says the place does not exist -> rejected.
 */
export async function createExperience(request: Request, env: Env, user: AuthUser, shopId: string): Promise<Response> {
  if (!await ownedShop(env, user, shopId, true)) return shopNotFound();
  const b = await readJson(request);
  const placeId = parsePlaceId(b?.input);
  if (!placeId) return error("Enter a Roblox Place ID or a roblox.com/games link.");
  const manualTitle = textField(b, "title", 1, 80), manualIcon = b?.iconUrl === undefined || b?.iconUrl === null || b?.iconUrl === "" ? undefined : safeHttpsUrl(b.iconUrl);
  if (manualTitle === null || manualIcon === null) return error("Check the title (1-80 characters) and that the icon link is an https address.");
  if (!await rateLimit(env, "experience-add:" + user.id, 60, 3600)) return error("Too many experiences added. Try again later.", 429);

  const premium = await isPremium(env, shopId), limit = experienceLimit(premium);
  const dupe = await env.DB.prepare("SELECT 1 AS x FROM shop_experiences WHERE shop_id=? AND place_id=?").bind(shopId, placeId).first();
  if (dupe) return error("This experience is already in your list.", 409);
  if (await savedCount(env, shopId) >= limit) return error(limitMessage(premium), 409);       // early exit: no Roblox call for a shop that is already full

  let universeId: string | null = null, title: string, iconUrl: string | null, verified = 0, usedManualFallback = false;
  const found = await lookupRobloxExperience(placeId);
  if (found.status === "found") {
    ({ universeId, title, iconUrl } = { universeId: found.experience.universeId, title: found.experience.title, iconUrl: found.experience.iconUrl });
    verified = 1;
  } else if (found.status === "not_found") {
    return error("Roblox could not find an experience with that Place ID.", 404);
  } else if (found.status === "invalid") {
    return error("Enter a Roblox Place ID or a roblox.com/games link.");
  } else {
    if (!manualTitle) return json({ error: "Roblox could not be reached right now. Type the experience's title to add it by hand.", code: "manual_required", placeId, reason: found.status }, 422);
    title = manualTitle; iconUrl = manualIcon ?? null; usedManualFallback = true;
  }

  const experienceId = id("exp_");
  try {
    // One statement: the row is inserted only while the shop's saved count is below its tier limit. The count and the insert cannot be separated.
    const res = await env.DB.prepare(`INSERT INTO shop_experiences(id,shop_id,place_id,universe_id,title,icon_url,verified,active,sort_order)
      SELECT ?1,s.id,?2,?3,?4,?5,?6,1,COALESCE((SELECT MAX(x.sort_order) FROM shop_experiences x WHERE x.shop_id=s.id),0)+10
      FROM shops s WHERE s.id=?7 AND (SELECT COUNT(*) FROM shop_experiences x WHERE x.shop_id=s.id) < CASE WHEN ${premiumSql("s")} THEN ?8 ELSE ?9 END`)
      .bind(experienceId, placeId, universeId, title, iconUrl, verified, shopId, PREMIUM_EXPERIENCE_LIMIT, FREE_EXPERIENCE_LIMIT).run();
    if (!res.meta.changes) return error(limitMessage(premium), 409);
  } catch (e) {
    if (isUniqueViolation(e)) return error("This experience is already in your list.", 409);
    throw e;
  }
  await audit(env, user.id, "experience.create", "shop", shopId, "success", { experienceId, placeId, verified: !!verified });
  return json({ ok: true, usedManualFallback, experience: await ownerExperienceById(env, shopId, experienceId) }, 201);
}

/**
 * PATCH /api/shops/:shopId/experiences/:experienceId   body: any of { title, iconUrl, active, sortOrder }
 * Editing the title or icon by hand marks the row "not verified" (it no longer matches what Roblox returned).
 * Switching a row on is always allowed; if the shop is already at its cap the row is saved as "capped" until the owner makes room.
 */
export async function updateExperience(request: Request, env: Env, user: AuthUser, shopId: string, experienceId: string): Promise<Response> {
  if (!await ownedShop(env, user, shopId, true) || !looksLikeId(experienceId, "exp_")) return shopNotFound();
  const b = await readJson(request);
  const title = textField(b, "title", 1, 80), active = boolField(b, "active"), sortOrder = intField(b, "sortOrder", 0, MAX_SORT_ORDER);
  let iconUrl: string | null | undefined = undefined;
  if (b && Object.prototype.hasOwnProperty.call(b, "iconUrl")) {
    iconUrl = b.iconUrl === null || b.iconUrl === "" ? null : safeHttpsUrl(typeof b.iconUrl === "string" ? cleanLine(b.iconUrl) : b.iconUrl);
    if (b.iconUrl !== null && b.iconUrl !== "" && iconUrl === null) return error("The icon link must be an https address of 500 characters or less.");
  }
  if (!b || anyInvalid(title, active, sortOrder)) return error("Check the experience details.");
  const patch = buildPatch([["title", title], ["icon_url", iconUrl], ["active", active === undefined ? undefined : active ? 1 : 0], ["sort_order", sortOrder]]);
  if (!patch.sets.length) return error("Nothing to change.");
  if (title !== undefined || iconUrl !== undefined) patch.sets.push("verified=0");
  const res = await env.DB.prepare(`UPDATE shop_experiences SET ${patch.sets.join(",")},updated_at=datetime('now') WHERE id=? AND shop_id=?`).bind(...patch.binds, experienceId, shopId).run();
  if (!res.meta.changes) return error("Experience not found.", 404);
  await audit(env, user.id, "experience.update", "shop", shopId, "success", { experienceId, fields: patch.sets.map(s => s.split("=")[0]) });
  return json({ ok: true, experience: await ownerExperienceById(env, shopId, experienceId) });
}

/**
 * POST /api/shops/:shopId/experiences/reorder   body { order: [experienceId, ...] }
 * The list must contain every saved experience of the shop exactly once, first = highest priority.
 * Because only the first 30 (Free) or 250 (Premium) ACTIVE rows are offered, this is how an owner chooses which ones stay live.
 */
export async function reorderExperiences(request: Request, env: Env, user: AuthUser, shopId: string): Promise<Response> {
  if (!await ownedShop(env, user, shopId, true)) return shopNotFound();
  const order = (await readJson(request))?.order;
  if (!Array.isArray(order) || order.length === 0 || order.length > PREMIUM_EXPERIENCE_LIMIT || !order.every(v => looksLikeId(v, "exp_")) || new Set(order).size !== order.length)
    return error("Send every experience id once, in the order you want.");
  const saved = (await env.DB.prepare("SELECT id FROM shop_experiences WHERE shop_id=?").bind(shopId).all<{ id: string }>()).results.map(r => r.id);
  if (saved.length !== order.length || !saved.every(v => order.includes(v))) return error("Your list is out of date. Reload and try again.", 409);

  // One statement, so the whole new order lands or none of it does.
  await env.DB.prepare(`UPDATE shop_experiences SET sort_order=(SELECT (j.key+1)*10 FROM json_each(?1) j WHERE j.value=shop_experiences.id),updated_at=datetime('now')
    WHERE shop_id=?2 AND id IN (SELECT value FROM json_each(?1))`).bind(JSON.stringify(order), shopId).run();
  await audit(env, user.id, "experience.reorder", "shop", shopId, "success", { count: order.length });
  return json({ ok: true });
}

/** DELETE /api/shops/:shopId/experiences/:experienceId. Also removes the gifting items attached to it; past orders keep their own snapshot. */
export async function deleteExperience(env: Env, user: AuthUser, shopId: string, experienceId: string): Promise<Response> {
  if (!await ownedShop(env, user, shopId, true) || !looksLikeId(experienceId, "exp_")) return shopNotFound();
  const [, del] = await env.DB.batch([
    env.DB.prepare("DELETE FROM shop_gifting_items WHERE experience_id=? AND shop_id=?").bind(experienceId, shopId),
    env.DB.prepare("DELETE FROM shop_experiences WHERE id=? AND shop_id=?").bind(experienceId, shopId),
  ]);
  if (!del.meta.changes) return error("Experience not found.", 404);
  await audit(env, user.id, "experience.delete", "shop", shopId, "success", { experienceId });
  return json({ ok: true });
}
