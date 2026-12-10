import type { AuthUser, Env } from "../types";
import { json, error, audit, readJson } from "../security";
import { ownedShop, shopNotFound } from "./shop-owner-gate";
import { MAX_RATE_MINOR_PER_1000, anyInvalid, boolField, enumField, intField, noteField } from "./service-input";
import { PRICING_MODES, readGiftingSettings } from "./gifting-pricing";
import { ownerGiftingItems } from "./gifting-owner-items";

/** In-Game Gifting: owner settings. The catalog of items lives in gifting-owner-items.ts. */

/** GET /api/shops/:shopId/services/in-game-gifting. Settings plus every item, including items on switched-off or capped experiences (flagged). */
export async function ownerGetGifting(env: Env, user: AuthUser, shopId: string): Promise<Response> {
  if (!await ownedShop(env, user, shopId, false)) return shopNotFound();
  return json({ settings: await readGiftingSettings(env, shopId), ...await ownerGiftingItems(env, shopId) });
}

/**
 * PUT /api/shops/:shopId/services/in-game-gifting
 * body: any of { enabled, rateMinorPer1000Robux, pricingMode: "estimated"|"staff_confirmed", showRegionalPricingDisclaimer, allowCustomGame, note }
 * The service cannot be on while the rate is 0, because every estimate would be empty.
 */
export async function ownerSetGiftingSettings(request: Request, env: Env, user: AuthUser, shopId: string): Promise<Response> {
  if (!await ownedShop(env, user, shopId, true)) return shopNotFound();
  const b = await readJson(request);
  const enabled = boolField(b, "enabled"), rate = intField(b, "rateMinorPer1000Robux", 0, MAX_RATE_MINOR_PER_1000), mode = enumField(b, "pricingMode", PRICING_MODES);
  const disclaimer = boolField(b, "showRegionalPricingDisclaimer"), custom = boolField(b, "allowCustomGame"), note = noteField(b, "note", 600);
  if (!b || anyInvalid(enabled, rate, mode, disclaimer, custom, note)) return error("Check the gifting settings.");
  if ([enabled, rate, mode, disclaimer, custom, note].every(v => v === undefined)) return error("Nothing to change.");

  const cur = await readGiftingSettings(env, shopId);
  const next = {
    enabled: enabled ?? cur.enabled, rateMinorPer1000Robux: rate ?? cur.rateMinorPer1000Robux, pricingMode: mode ?? cur.pricingMode,
    showRegionalPricingDisclaimer: disclaimer ?? cur.showRegionalPricingDisclaimer, allowCustomGame: custom ?? cur.allowCustomGame, note: note ?? cur.note,
  };
  if (next.enabled && next.rateMinorPer1000Robux < 1) return error("Set your rate (price per 1,000 Robux) before turning In-Game Gifting on.", 409);

  await env.DB.prepare(`INSERT INTO shop_gifting_settings(shop_id,enabled,rate_minor_per_1000_robux,show_regional_pricing_disclaimer,require_staff_price_confirmation,allow_custom_game,note)
    VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(shop_id) DO UPDATE SET enabled=excluded.enabled,rate_minor_per_1000_robux=excluded.rate_minor_per_1000_robux,
      show_regional_pricing_disclaimer=excluded.show_regional_pricing_disclaimer,require_staff_price_confirmation=excluded.require_staff_price_confirmation,
      allow_custom_game=excluded.allow_custom_game,note=excluded.note,updated_at=datetime('now')`)
    .bind(shopId, next.enabled ? 1 : 0, next.rateMinorPer1000Robux, next.showRegionalPricingDisclaimer ? 1 : 0, next.pricingMode === "staff_confirmed" ? 1 : 0, next.allowCustomGame ? 1 : 0, next.note).run();
  await audit(env, user.id, "service.gifting_settings", "shop", shopId, "success", { enabled: next.enabled, pricingMode: next.pricingMode });
  return json({ ok: true, settings: next });
}
