import type { Env } from "../types";
import { getCustomerGiftItem } from "./gifting-public";
import { experiencePasses } from "./gamepasses";
import { gamepassPriceMinor, readGamepassPricing, readGiftingSettings } from "./gifting-pricing";

async function livePass(env: Env, shopId: string, itemId: string) {
  const [, expId, passId] = itemId.split(":");
  const settings = await readGiftingSettings(env, shopId);
  const f = settings.enabled && expId ? await experiencePasses(env, shopId, expId) : null;
  const p = f?.result.ok ? f.result.passes.find(x => x.passId === passId) : undefined;
  if (!f || !p) return null;
  return { item: { id: itemId, kind: "gamepass" as const, name: p.name, description: "", robuxPrice: p.robuxPrice, estimatedPriceMinor: gamepassPriceMinor(p.passId, p.robuxPrice, settings.rateMinorPer1000Robux, await readGamepassPricing(env, shopId)) },
    experience: { id: f.exp.id as string, title: f.exp.title as string }, settings, staffConfirmsFinalPrice: settings.pricingMode === "staff_confirmed" };
}
import { safeHttpsUrl } from "./roblox-parse";
import { MAX_PRICE_MINOR } from "./service-input";
import { fail, type CheckoutInput, type Outcome, type PreparedService } from "./checkout-types";

/**
 * In-Game Gifting: validates every chosen item and freezes the experience.
 *  - Items come from getCustomerGiftItem, which joins shop_experiences_usable: an item whose experience is switched off, or pushed past the
 *    Free (30) / Premium (250) cap, is refused as "no longer available".
 *  - All items must belong to the SAME experience (one order = one game).
 *  - The experience is read once more from shop_experiences_usable (with its universe ID) for the order's experience_snapshot.
 *  - The estimate is the sum of each item's displayed estimate times its quantity. When the shop uses staff-confirmed pricing the estimate
 *    is only provisional: staff set the final price later (staff-final-price.ts) and payment cannot be approved before that.
 */
export async function prepareGifting(env: Env, shopId: string, input: CheckoutInput): Promise<Outcome<PreparedService>> {
  let experienceId: string | null = null;
  let staffConfirms = false;
  let rate = 0;
  const lines: PreparedService["lines"] = [];
  const chosen: Record<string, unknown>[] = [];
  let total = 0;
  let expTitle = "";

  for (const sel of input.items) {
    const isPass = sel.itemId.startsWith("gp:");
    if (isPass && sel.quantity !== 1) return fail(400, "A gamepass can only be gifted once per order.");
    const found = isPass ? await livePass(env, shopId, sel.itemId) : await getCustomerGiftItem(env, shopId, sel.itemId);
    if (!found) return fail(409, "One of the selected items is no longer available.", "ITEM_UNAVAILABLE");
    if (experienceId === null) { experienceId = found.experience.id; staffConfirms = found.staffConfirmsFinalPrice; rate = found.settings.rateMinorPer1000Robux; expTitle = found.experience.title; }
    else if (experienceId !== found.experience.id) return fail(400, "Gift items from one game per order. Place a separate order for the other game.", "MIXED_EXPERIENCES");
    const unit = found.item.estimatedPriceMinor;
    if (unit === null) return fail(409, "One of the selected items has no price yet.", "ITEM_UNAVAILABLE");
    const lineTotal = unit * sel.quantity;
    total += lineTotal;
    if (!Number.isSafeInteger(total) || total > MAX_PRICE_MINOR) return fail(400, "This order is too large. Remove some items.", "ORDER_TOO_LARGE");
    lines.push({ name: `${found.item.kind === "gamepass" ? "Gamepass" : "Item"}: ${found.item.name} (${found.experience.title})`, unitPriceMinor: unit, quantity: sel.quantity, lineTotalMinor: lineTotal });
    chosen.push({ itemId: found.item.id, kind: found.item.kind, name: found.item.name, description: found.item.description, robuxPrice: found.item.robuxPrice, quantity: sel.quantity, estimatedUnitMinor: unit, estimatedLineMinor: lineTotal });
  }
  if (experienceId === null || total < 1) return fail(409, "One of the selected items is no longer available.", "ITEM_UNAVAILABLE");

  const exp = await env.DB.prepare("SELECT place_id,universe_id,title,icon_url,verified FROM shop_experiences_usable WHERE shop_id=? AND id=?").bind(shopId, experienceId).first<any>();
  if (!exp) return fail(409, "That game is no longer offered by this shop.", "EXPERIENCE_UNAVAILABLE");

  if (input.expectedPriceMinor !== null && input.expectedPriceMinor !== total)
    return fail(409, "The estimated price changed. Please review the updated total and confirm again.", "TOTAL_CHANGED", { estimatedPriceMinor: total });

  return {
    ok: true,
    value: {
      service: "in_game_gifting", totalMinor: total, currency: "PHP", estimatedPriceMinor: total, requiresPriceConfirmation: staffConfirms,
      selectionSnapshot: { experienceTitle: expTitle, items: chosen, rateMinorPer1000Robux: rate, pricingMode: staffConfirms ? "staff_confirmed" : "estimated" },
      experienceSnapshot: { placeId: exp.place_id, universeId: exp.universe_id ?? null, title: exp.title, iconUrl: safeHttpsUrl(exp.icon_url), verified: !!exp.verified },
      lines, tierId: null, reserveTierStock: false,
    },
  };
}
