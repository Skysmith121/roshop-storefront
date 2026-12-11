import type { AuthUser, Env } from "../types";
import { json, error, audit, readJson } from "../security";
import { ownedShop, shopNotFound } from "./shop-owner-gate";
import { MAX_RATE_MINOR_PER_1000, anyInvalid, boolField, enumField, intField, noteField } from "./service-input";
import { MAX_CUSTOM_GAMEPASS_PRICES, MAX_CUSTOM_PRICE_MINOR, PRICING_METHODS, PRICING_MODES, readGamepassPricing, readGiftingSettings, writeGamepassPricing } from "./gifting-pricing";
import { ownerGiftingItems } from "./gifting-owner-items";

/** In-Game Gifting: owner settings. The catalog of items lives in gifting-owner-items.ts. */

/** GET /api/shops/:shopId/services/in-game-gifting. Settings plus every item, including items on switched-off or capped experiences (flagged). */
export async function ownerGetGifting(env: Env, user: AuthUser, shopId: string): Promise<Response> {
  if (!await ownedShop(env, user, shopId, false)) return shopNotFound();
  return json({ settings: await readGiftingSettings(env, shopId), pricing: await readGamepassPricing(env, shopId), ...await ownerGiftingItems(env, shopId) });
}

/**
 * PUT /api/shops/:shopId/services/in-game-gifting
 * body: any of { enabled, rateMinorPer1000Robux, pricingMode: "estimated"|"staff_confirmed", showRegionalPricingDisclaimer, allowCustomGame, note,
 *   pricingMethod: "custom"|"rate", customGamepassPrices: { [gamepassId]: centavos | null } }  (null removes a custom price; ids not listed are left as they are)
 * The service cannot be on while the rate is 0, because every estimate would be empty.
 */
export async function ownerSetGiftingSettings(request: Request, env: Env, user: AuthUser, shopId: string): Promise<Response> {
  if (!await ownedShop(env, user, shopId, true)) return shopNotFound();
  const b = await readJson(request);
  const enabled = boolField(b, "enabled"), rate = intField(b, "rateMinorPer1000Robux", 0, MAX_RATE_MINOR_PER_1000), mode = enumField(b, "pricingMode", PRICING_MODES);
  const disclaimer = boolField(b, "showRegionalPricingDisclaimer"), custom = boolField(b, "allowCustomGame"), note = noteField(b, "note", 600);
  const method = enumField(b, "pricingMethod", PRICING_METHODS);
  if (!b || anyInvalid(enabled, rate, mode, disclaimer, custom, note, method)) return error("Check the gifting settings.");

  let priceChanges: Record<string, number | null> | undefined;
  if (b.customGamepassPrices !== undefined) {
    const raw = b.customGamepassPrices;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return error("Check the gamepass prices.");
    const entries = Object.entries(raw as Record<string, unknown>);
    if (entries.length > 500) return error("Too many gamepass prices in one save.");
    priceChanges = {};
    for (const [passId, v] of entries) {
      if (!/^\d{1,16}$/.test(passId)) return error("Check the gamepass prices.");
      if (v === null) { priceChanges[passId] = null; continue; }
      if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 1 || v > MAX_CUSTOM_PRICE_MINOR) return error("Each gamepass price must be more than ₱0.00 and up to ₱1,000,000.00.");
      priceChanges[passId] = v;
    }
  }
  const settingsSent = [enabled, rate, mode, disclaimer, custom, note].some(v => v !== undefined);
  if (!settingsSent && method === undefined && priceChanges === undefined) return error("Nothing to change.");

  const cur = await readGiftingSettings(env, shopId);
  const next = {
    enabled: enabled ?? cur.enabled, rateMinorPer1000Robux: rate ?? cur.rateMinorPer1000Robux, pricingMode: mode ?? cur.pricingMode,
    showRegionalPricingDisclaimer: disclaimer ?? cur.showRegionalPricingDisclaimer, allowCustomGame: custom ?? cur.allowCustomGame, note: note ?? cur.note,
  };
  if (settingsSent && next.enabled && next.rateMinorPer1000Robux < 1) return error("Set your rate (price per 1,000 Robux) before turning In-Game Gifting on.", 409);

  const curPricing = await readGamepassPricing(env, shopId);
  const nextPricing = { method: method ?? curPricing.method, prices: { ...curPricing.prices } };
  for (const [passId, v] of Object.entries(priceChanges ?? {})) { if (v === null) delete nextPricing.prices[passId]; else nextPricing.prices[passId] = v; }
  if (Object.keys(nextPricing.prices).length > MAX_CUSTOM_GAMEPASS_PRICES) return error(`You can save up to ${MAX_CUSTOM_GAMEPASS_PRICES} custom gamepass prices.`, 409);

  if (settingsSent) await env.DB.prepare(`INSERT INTO shop_gifting_settings(shop_id,enabled,rate_minor_per_1000_robux,show_regional_pricing_disclaimer,require_staff_price_confirmation,allow_custom_game,note)
    VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(shop_id) DO UPDATE SET enabled=excluded.enabled,rate_minor_per_1000_robux=excluded.rate_minor_per_1000_robux,
      show_regional_pricing_disclaimer=excluded.show_regional_pricing_disclaimer,require_staff_price_confirmation=excluded.require_staff_price_confirmation,
      allow_custom_game=excluded.allow_custom_game,note=excluded.note,updated_at=datetime('now')`)
    .bind(shopId, next.enabled ? 1 : 0, next.rateMinorPer1000Robux, next.showRegionalPricingDisclaimer ? 1 : 0, next.pricingMode === "staff_confirmed" ? 1 : 0, next.allowCustomGame ? 1 : 0, next.note).run();
  if (method !== undefined || priceChanges !== undefined) await writeGamepassPricing(env, user.id, shopId, nextPricing);
  await audit(env, user.id, "service.gifting_settings", "shop", shopId, "success", { enabled: next.enabled, pricingMode: next.pricingMode, pricingMethod: nextPricing.method });
  return json({ ok: true, settings: next, pricing: nextPricing });
}
