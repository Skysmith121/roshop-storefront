import type { Env } from "../types";
import { checkRecipientUsername, checkRobloxUsername, checkSavedUsernameForPurchase, type PurchaseCheck, type RecipientSnapshot } from "./customer-username";
import { fail, type Outcome } from "./checkout-types";

/**
 * The purchase-time recipient check: ONE lightweight Roblox lookup (cached by the Phase 1 helper), then the result is frozen on the order.
 *  - No name typed -> the customer's privately saved Roblox username is used.
 *  - A name typed  -> that recipient is used instead (up to 45 characters; letters, numbers, underscores).
 *  - Roblox says the user does not exist -> the order is refused, so a typo never becomes a paid order.
 *  - Roblox is slow, down or rate limiting -> the order goes ahead with the name as typed, marked "unchecked", with no ID, avatar or profile link.
 */
export interface ResolvedRecipient { snapshot: RecipientSnapshot; verification: "verified" | "unchecked"; notice?: string; }

const UNCHECKED_NOTICE = "Roblox could not be reached to check this username right now. Your order was placed with the name as entered; please double-check it.";

export async function resolveRecipient(env: Env, accountId: string, typed: string | null): Promise<Outcome<ResolvedRecipient>> {
  let check: PurchaseCheck;
  if (typed) {
    const valid = checkRobloxUsername(typed);
    if (!valid.ok) return fail(400, valid.message, "RECIPIENT_INVALID");
    check = await checkRecipientUsername(valid.username);
  } else {
    check = await checkSavedUsernameForPurchase(env, accountId);
    if (check.status === "none") return fail(400, "Save your Roblox username in your account, or enter the recipient's username.", "RECIPIENT_REQUIRED");
  }
  switch (check.status) {
    case "verified": return { ok: true, value: { snapshot: check.snapshot, verification: "verified" } };
    case "unchecked": return { ok: true, value: { snapshot: check.snapshot, verification: "unchecked", notice: UNCHECKED_NOTICE } };
    case "not_found": return fail(422, "No Roblox user with that username was found. Check the spelling.", "RECIPIENT_NOT_FOUND");
    default: return fail(400, "Enter the recipient's Roblox username.", "RECIPIENT_REQUIRED");
  }
}
