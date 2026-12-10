import type { Env } from "../types";
import { json, error, readJson, rateLimit } from "../security";
import { currentTier } from "../loyalty";
import * as Promos from "../promos";
import { publicShopByUid } from "./shop-owner-gate";
import { parseCheckoutInput } from "./checkout-input";
import { prepareGifting } from "./checkout-gifting";
import { prepareRobuxPlus } from "./checkout-robux-plus";
import type { AuthUser } from "../types";

/** Same order as computeQuote: best shop-wide discount, then loyalty, then ONE promo code (shop or platform). */
export async function serviceQuote(env: Env, shopId: string, customerId: string, subtotal: number, rawCode: unknown, scope: unknown) {
  const ds = (await env.DB.prepare(`SELECT kind,amount,min_purchase_minor,label FROM discounts WHERE shop_id=? AND active=1 AND product_id IS NULL
    AND (starts_at IS NULL OR starts_at <= datetime('now')) AND (ends_at IS NULL OR ends_at > datetime('now'))`).bind(shopId).all<any>()).results;
  let best = { saving: 0, label: "" };
  for (const d of ds) {
    if (subtotal < d.min_purchase_minor) continue;
    const saving = d.kind === "percent" ? Math.floor(subtotal * d.amount / 100) : Math.min(d.amount, subtotal);
    if (saving > best.saving) best = { saving, label: d.label || "Shop discount" };
  }
  const breakdown: { type: string; label: string; amountMinor: number; scope?: string; code?: string }[] = [];
  if (best.saving) breakdown.push({ type: "discount", label: best.label, amountMinor: best.saving });
  const ct = await currentTier(env, shopId, customerId);
  const loyalty = ct.tier && ct.tier.benefit_percent > 0 ? Math.floor((subtotal - best.saving) * ct.tier.benefit_percent / 100) : 0;
  if (loyalty) breakdown.push({ type: "loyalty", label: `${ct.tier!.name} tier ${ct.tier!.benefit_percent}%`, amountMinor: loyalty });
  let total = Math.max(0, subtotal - best.saving - loyalty);
  let promo: Promos.PromoResult | null = null;
  if (typeof rawCode === "string" && rawCode.trim()) {
    promo = await Promos.evaluate(env, { shopId, customerId, rawCode, subtotal, remaining: total });
    if (promo.ok && (scope === "shop" || scope === "platform") && promo.scope !== scope) promo = { ok: false, message: `That is a ${promo.scope} promo code. Enter it under ${promo.scope === "shop" ? "Shop" : "Platform"} Promo Code.` };
    if (promo.ok) { total -= promo.saving; breakdown.push({ type: "promo", scope: promo.scope, code: promo.code, label: `Code ${promo.code}`, amountMinor: promo.saving }); }
  }
  return { subtotal, total, discount: subtotal - total, breakdown, tierName: ct.tier?.name ?? "", promo };
}

/** POST /api/orders/service/preview: the checkout body (no recipient needed), nothing is written. */
export async function previewServiceOrder(request: Request, env: Env, user: AuthUser) {
  const b: any = await readJson(request);
  const parsed = parseCheckoutInput({ ...b, expectedPriceMinor: null, idempotencyKey: "preview-only" });
  if (!parsed.ok) return error(parsed.message, parsed.status);
  const shop = await publicShopByUid(env, parsed.value.shopUid);
  if (!shop) return error("Shop unavailable.", 404);
  if (!await rateLimit(env, "svc-preview:" + user.id, 300, 3600)) return error("Too many checks. Try again later.", 429);
  const p = parsed.value.service === "robux_plus" ? await prepareRobuxPlus(env, shop.id, parsed.value) : await prepareGifting(env, shop.id, parsed.value);
  if (!p.ok) return error(p.message, p.status);
  const q = await serviceQuote(env, shop.id, user.id, p.value.totalMinor, b.promoCode, b.promoScope);
  return json({ subtotalMinor: q.subtotal, totalMinor: q.total, breakdown: q.breakdown, promoError: q.promo && !q.promo.ok ? q.promo.message : null });
}
