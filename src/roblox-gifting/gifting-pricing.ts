import type { Env } from "../types";

/**
 * In-Game Gifting pricing rules and settings access, shared by the owner and customer modules.
 * The shop sets ONE rate (centavos per 1,000 Robux). An item's estimated price is its Robux price times that rate, rounded UP to a whole centavo.
 *   estimated        the estimate is the price the customer pays (no staff confirmation step)
 *   staff_confirmed  the estimate is shown as an estimate; staff set the final price after reviewing the order
 *                    (orders.confirmed_final_price, which can be set once and never changed, per the Phase 1 triggers)
 * "staff_confirmed" is shop_gifting_settings.require_staff_price_confirmation = 1.
 */
export type PricingMode = "estimated" | "staff_confirmed";
export const PRICING_MODES = ["estimated", "staff_confirmed"] as const;

export interface GiftingSettings {
  enabled: boolean; rateMinorPer1000Robux: number; pricingMode: PricingMode;
  showRegionalPricingDisclaimer: boolean; allowCustomGame: boolean; note: string;
}

export const DEFAULT_GIFTING_SETTINGS: GiftingSettings = {
  enabled: false, rateMinorPer1000Robux: 40_000, pricingMode: "staff_confirmed", showRegionalPricingDisclaimer: true, allowCustomGame: false, note: "",
};

/** Whole centavos, rounded up. Returns null when the shop has no rate yet. */
export function estimateGiftPriceMinor(robuxPrice: number, rateMinorPer1000Robux: number): number | null {
  if (!Number.isSafeInteger(robuxPrice) || robuxPrice < 1 || !Number.isSafeInteger(rateMinorPer1000Robux) || rateMinorPer1000Robux < 1) return null;
  return Math.ceil((robuxPrice * rateMinorPer1000Robux) / 1000);
}

/**
 * Gamepass prices are whole pesos: Robux price x the shop's rate, rounded to the NEAREST peso (Math.round), returned in centavos (a multiple of 100).
 * A gamepass never rounds down to free: the lowest price is one peso. Returns null when the shop has no rate yet.
 * Used by the public gamepass list AND the checkout validation (checkout-gifting.ts), so the card, the cart and the order always agree to the peso.
 */
export function estimateGamepassPriceMinor(robuxPrice: number, rateMinorPer1000Robux: number): number | null {
  if (!Number.isSafeInteger(robuxPrice) || robuxPrice < 1 || !Number.isSafeInteger(rateMinorPer1000Robux) || rateMinorPer1000Robux < 1) return null;
  const pesos = Math.round((robuxPrice * rateMinorPer1000Robux) / 1000 / 100);
  return Math.max(1, pesos) * 100;
}

export async function readGiftingSettings(env: Env, shopId: string): Promise<GiftingSettings> {
  const r = await env.DB.prepare(`SELECT enabled,rate_minor_per_1000_robux,show_regional_pricing_disclaimer,require_staff_price_confirmation,allow_custom_game,note
    FROM shop_gifting_settings WHERE shop_id=?`).bind(shopId).first<any>();
  if (!r) return { ...DEFAULT_GIFTING_SETTINGS };
  return {
    enabled: !!r.enabled, rateMinorPer1000Robux: r.rate_minor_per_1000_robux > 0 ? r.rate_minor_per_1000_robux : DEFAULT_GIFTING_SETTINGS.rateMinorPer1000Robux, pricingMode: r.require_staff_price_confirmation ? "staff_confirmed" : "estimated",
    showRegionalPricingDisclaimer: !!r.show_regional_pricing_disclaimer, allowCustomGame: !!r.allow_custom_game, note: r.note ?? "",
  };
}
