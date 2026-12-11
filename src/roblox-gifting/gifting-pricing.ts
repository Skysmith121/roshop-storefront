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

/**
 * Gamepass pricing method, stored in the existing platform_settings table (one JSON row per shop, key "gifting_pricing:<shopId>"), so no table or column is added.
 *   rate    (default, the behaviour before this setting existed) every gamepass costs Robux price x the shop's rate per Robux
 *   custom  the owner sets a peso price per gamepass; a gamepass with no custom price yet cannot be ordered
 * prices maps a Roblox gamepass ID to a price in centavos.
 */
export type PricingMethod = "custom" | "rate";
export const PRICING_METHODS = ["custom", "rate"] as const;
export interface GamepassPricing { method: PricingMethod; prices: Record<string, number>; }
export const MAX_CUSTOM_GAMEPASS_PRICES = 2000;
export const MAX_CUSTOM_PRICE_MINOR = 100_000_000;
const pricingKey = (shopId: string) => `gifting_pricing:${shopId}`;

export async function readGamepassPricing(env: Env, shopId: string): Promise<GamepassPricing> {
  const r = await env.DB.prepare("SELECT value FROM platform_settings WHERE key=?").bind(pricingKey(shopId)).first<{ value: string }>();
  const out: GamepassPricing = { method: "rate", prices: {} };
  if (!r) return out;
  try {
    const v = JSON.parse(r.value);
    if (v?.method === "custom") out.method = "custom";
    if (v?.prices && typeof v.prices === "object") {
      for (const [k, n] of Object.entries(v.prices)) {
        if (/^\d{1,16}$/.test(k) && Number.isSafeInteger(n) && (n as number) >= 1 && (n as number) <= MAX_CUSTOM_PRICE_MINOR) out.prices[k] = n as number;
      }
    }
  } catch { /* an unreadable row behaves like no row: rate-based pricing */ }
  return out;
}

export async function writeGamepassPricing(env: Env, accountId: string, shopId: string, next: GamepassPricing): Promise<void> {
  await env.DB.prepare(`INSERT INTO platform_settings(key,value,updated_by_account_id,updated_at) VALUES(?,?,?,datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_by_account_id=excluded.updated_by_account_id,updated_at=datetime('now')`)
    .bind(pricingKey(shopId), JSON.stringify({ method: next.method, prices: next.prices }), accountId).run();
}

/** The one place a gamepass price is decided, used by the public list, checkout and the owner screen. Centavos, or null when the gamepass has no price yet. */
export function gamepassPriceMinor(passId: string, robuxPrice: number, rateMinorPer1000Robux: number, pricing: GamepassPricing): number | null {
  if (pricing.method === "custom") return pricing.prices[passId] ?? null;
  return estimateGamepassPriceMinor(robuxPrice, rateMinorPer1000Robux);
}
