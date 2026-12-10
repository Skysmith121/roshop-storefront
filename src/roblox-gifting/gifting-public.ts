import type { Env } from "../types";
import { json, error } from "../security";
import { robloxGameUrl } from "./roblox-parse";
import { publicShopByUid } from "./shop-owner-gate";
import { estimateGiftPriceMinor, readGiftingSettings, type GiftingSettings, type PricingMode } from "./gifting-pricing";

/**
 * In-Game Gifting: customer side. Items are joined to shop_experiences_usable, so an item is only ever offered while its
 * experience is switched on AND inside the shop's Free/Premium cap. Read-only.
 */
export interface CustomerGiftItem { id: string; kind: "item" | "gamepass"; name: string; description: string; robuxPrice: number; estimatedPriceMinor: number | null; }
export interface CustomerGiftExperience { id: string; placeId: string; title: string; iconUrl: string | null; gameUrl: string; verified: boolean; items: CustomerGiftItem[]; }
export interface CustomerGiftingView {
  enabled: boolean; pricingMode: PricingMode | null; finalPriceConfirmedByStaff: boolean; showRegionalPricingDisclaimer: boolean; allowCustomGame: boolean; note: string;
  experiences: CustomerGiftExperience[];
}

const JOIN = `FROM shop_gifting_items i JOIN shop_experiences_usable u ON u.id=i.experience_id AND u.shop_id=i.shop_id`;
const itemOut = (r: any, rate: number): CustomerGiftItem => ({ id: r.id, kind: r.kind, name: r.name, description: r.description, robuxPrice: r.robux_price, estimatedPriceMinor: estimateGiftPriceMinor(r.robux_price, rate) });

const off: CustomerGiftingView = { enabled: false, pricingMode: null, finalPriceConfirmedByStaff: false, showRegionalPricingDisclaimer: false, allowCustomGame: false, note: "", experiences: [] };

export async function listCustomerGifting(env: Env, shopId: string): Promise<CustomerGiftingView> {
  const s = await readGiftingSettings(env, shopId);
  if (!s.enabled || s.rateMinorPer1000Robux < 1) return off;
  const rows = (await env.DB.prepare(`SELECT i.id,i.kind,i.name,i.description,i.robux_price,u.id AS exp_id,u.place_id,u.title,u.icon_url,u.verified
    ${JOIN} WHERE i.shop_id=? AND i.active=1 ORDER BY u.sort_order,u.id,i.sort_order,i.created_at,i.id`).bind(shopId).all<any>()).results;
  const byExp = new Map<string, CustomerGiftExperience>();
  const games = (await env.DB.prepare("SELECT id,place_id,title,icon_url,verified FROM shop_experiences_usable WHERE shop_id=? ORDER BY sort_order,id").bind(shopId).all<any>()).results;
  for (const g of games) byExp.set(g.id, { id: g.id, placeId: g.place_id, title: g.title, iconUrl: g.icon_url ?? null, gameUrl: robloxGameUrl(g.place_id), verified: !!g.verified, items: [] });
  for (const r of rows) {
    let e = byExp.get(r.exp_id);
    if (!e) { e = { id: r.exp_id, placeId: r.place_id, title: r.title, iconUrl: r.icon_url ?? null, gameUrl: robloxGameUrl(r.place_id), verified: !!r.verified, items: [] }; byExp.set(r.exp_id, e); }
    e.items.push(itemOut(r, s.rateMinorPer1000Robux));
  }
  return {
    enabled: true, pricingMode: s.pricingMode, finalPriceConfirmedByStaff: s.pricingMode === "staff_confirmed",
    showRegionalPricingDisclaimer: s.showRegionalPricingDisclaimer, allowCustomGame: s.allowCustomGame, note: s.note, experiences: [...byExp.values()],
  };
}

/**
 * Checkout validation: one item, only if it is active, its experience is usable right now and the service is on with a rate.
 * Returns what the order needs to freeze (the experience details for orders.experience_snapshot, the estimate for orders.estimated_price)
 * and whether staff must confirm the final price.
 */
export async function getCustomerGiftItem(env: Env, shopId: string, itemId: unknown): Promise<{
  item: CustomerGiftItem; experience: Omit<CustomerGiftExperience, "items">; settings: GiftingSettings; staffConfirmsFinalPrice: boolean;
} | null> {
  if (typeof itemId !== "string" || itemId.length > 64) return null;
  const s = await readGiftingSettings(env, shopId);
  if (!s.enabled || s.rateMinorPer1000Robux < 1) return null;
  const r = await env.DB.prepare(`SELECT i.id,i.kind,i.name,i.description,i.robux_price,u.id AS exp_id,u.place_id,u.title,u.icon_url,u.verified
    ${JOIN} WHERE i.shop_id=? AND i.id=? AND i.active=1`).bind(shopId, itemId).first<any>();
  if (!r) return null;
  return {
    item: itemOut(r, s.rateMinorPer1000Robux),
    experience: { id: r.exp_id, placeId: r.place_id, title: r.title, iconUrl: r.icon_url ?? null, gameUrl: robloxGameUrl(r.place_id), verified: !!r.verified },
    settings: s, staffConfirmsFinalPrice: s.pricingMode === "staff_confirmed",
  };
}

/** GET /api/marketplace/shops/:uid/services/in-game-gifting */
export async function publicInGameGifting(env: Env, shopUid: string): Promise<Response> {
  const shop = await publicShopByUid(env, shopUid);
  if (!shop) return error("Shop not found.", 404);
  return json({ shopUid: shop.uid, acceptingOrders: shop.acceptingOrders, ...await listCustomerGifting(env, shop.id) });
}
