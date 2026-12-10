import type { Env } from "../types";
import { getCustomerRobuxTier } from "./robux-plus-public";
import { fail, type CheckoutInput, type Outcome, type PreparedService } from "./checkout-types";

/**
 * Robux via Plus: validates the chosen tier against the live catalog and locks its price.
 * The tier must be active, inside a shop whose Robux via Plus service is on. If the customer saw a different Robux amount or price,
 * the order is refused with the live values so they can reconfirm. Stock is only CHECKED here; it is taken in checkout-create.ts.
 */
export async function prepareRobuxPlus(env: Env, shopId: string, input: CheckoutInput): Promise<Outcome<PreparedService>> {
  const tier = await getCustomerRobuxTier(env, shopId, input.tierId);
  if (!tier) return fail(409, "That Robux amount is no longer available.", "TIER_UNAVAILABLE");
  if (!tier.inStock) return fail(409, "That Robux amount is out of stock.", "OUT_OF_STOCK");
  const live = { tierId: tier.id, robuxAmount: tier.robuxAmount, priceMinor: tier.priceMinor, currency: tier.currency };
  if (input.expectedRobuxAmount !== null && input.expectedRobuxAmount !== tier.robuxAmount)
    return fail(409, "The Robux amount changed. Please review it and confirm again.", "TIER_CHANGED", { tier: live });
  if (input.expectedPriceMinor !== null && input.expectedPriceMinor !== tier.priceMinor)
    return fail(409, "The price changed. Please review the updated total and confirm again.", "TOTAL_CHANGED", { tier: live });
  return {
    ok: true,
    value: {
      service: "robux_plus", totalMinor: tier.priceMinor, currency: tier.currency, estimatedPriceMinor: null, requiresPriceConfirmation: false,
      selectionSnapshot: { tierId: tier.id, label: tier.label, robuxAmount: tier.robuxAmount, priceMinor: tier.priceMinor, currency: tier.currency, note: tier.note },
      experienceSnapshot: null,
      lines: [{ name: `Robux via Plus: ${tier.label} (${tier.robuxAmount.toLocaleString("en-US")} Robux)`, unitPriceMinor: tier.priceMinor, quantity: 1, lineTotalMinor: tier.priceMinor }],
      tierId: tier.id, reserveTierStock: tier.stock !== null,
    },
  };
}
