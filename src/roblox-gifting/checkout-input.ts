import { cleanLine } from "./roblox-parse";
import { MAX_PRICE_MINOR } from "./service-input";
import { fail, SERVICE_KINDS, type CheckoutInput, type Outcome, type ServiceKind } from "./checkout-types";

/** Same shape rule orders.ts uses for idempotency and checkout-group keys. */
const KEY = /^[A-Za-z0-9_-]{8,80}$/;
const SHOP_UID = /^RS[A-Z0-9]{10}$/;
const MAX_GIFT_LINES = 10;
const MAX_QUANTITY = 99;

/**
 * Pure checks on the checkout request body. Nothing here reads the database or Roblox.
 * Body: { shopUid, service: "robux_plus" | "in_game_gifting", idempotencyKey, checkoutGroup?, expectedPriceMinor?,
 *         recipientUsername? (omit or "" to use the saved one),
 *         robux_plus:      tierId, expectedRobuxAmount?
 *         in_game_gifting: items: [{ itemId, quantity }] (1-10 different items, quantity 1-99) }
 */
export function parseCheckoutInput(b: any): Outcome<CheckoutInput> {
  if (!b || typeof b !== "object") return fail(400, "Invalid checkout request.");
  if (typeof b.shopUid !== "string" || !SHOP_UID.test(b.shopUid)) return fail(404, "Shop unavailable.");
  if (typeof b.service !== "string" || !(SERVICE_KINDS as readonly string[]).includes(b.service)) return fail(400, "Choose Robux via Plus or In-Game Gifting.");
  if (typeof b.idempotencyKey !== "string" || !KEY.test(b.idempotencyKey)) return fail(400, "Missing checkout key. Please refresh and try again.");
  if (b.checkoutGroup != null && (typeof b.checkoutGroup !== "string" || !KEY.test(b.checkoutGroup))) return fail(400, "Invalid checkout group.");

  let expectedPriceMinor: number | null = null;
  if (b.expectedPriceMinor != null) {
    if (!Number.isSafeInteger(b.expectedPriceMinor) || b.expectedPriceMinor < 0 || b.expectedPriceMinor > MAX_PRICE_MINOR) return fail(400, "Invalid expected price.");
    expectedPriceMinor = b.expectedPriceMinor;
  }

  let recipientUsername: string | null = null;
  if (b.recipientUsername != null) {
    if (typeof b.recipientUsername !== "string") return fail(400, "Enter a Roblox username.");
    const v = cleanLine(b.recipientUsername);
    recipientUsername = v ? v : null;                       // blank means "use my saved username"
  }

  const service = b.service as ServiceKind;
  const base = { shopUid: b.shopUid as string, service, idempotencyKey: b.idempotencyKey as string, checkoutGroup: (b.checkoutGroup ?? null) as string | null, recipientUsername, expectedPriceMinor };

  if (service === "robux_plus") {
    if (typeof b.tierId !== "string" || !b.tierId || b.tierId.length > 64) return fail(400, "Choose a Robux amount.");
    let expectedRobuxAmount: number | null = null;
    if (b.expectedRobuxAmount != null) {
      if (!Number.isSafeInteger(b.expectedRobuxAmount) || b.expectedRobuxAmount < 1) return fail(400, "Invalid Robux amount.");
      expectedRobuxAmount = b.expectedRobuxAmount;
    }
    return { ok: true, value: { ...base, tierId: b.tierId, expectedRobuxAmount, items: [] } };
  }

  if (!Array.isArray(b.items) || b.items.length < 1 || b.items.length > MAX_GIFT_LINES) return fail(400, `Choose between 1 and ${MAX_GIFT_LINES} items to gift.`);
  const seen = new Set<string>(), items: { itemId: string; quantity: number }[] = [];
  for (const it of b.items) {
    if (!it || typeof it.itemId !== "string" || !it.itemId || it.itemId.length > 96) return fail(400, "Invalid gift item.");
    if (!Number.isSafeInteger(it.quantity) || it.quantity < 1 || it.quantity > MAX_QUANTITY) return fail(400, `Quantity must be between 1 and ${MAX_QUANTITY}.`);
    if (seen.has(it.itemId)) return fail(400, "Each item can only be listed once. Change its quantity instead.");
    seen.add(it.itemId);
    items.push({ itemId: it.itemId, quantity: it.quantity });
  }
  return { ok: true, value: { ...base, tierId: null, expectedRobuxAmount: null, items } };
}
