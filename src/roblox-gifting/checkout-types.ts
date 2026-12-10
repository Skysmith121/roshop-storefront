/** Shared shapes for the Phase 3 checkout modules. Types only. */
export type ServiceKind = "robux_plus" | "in_game_gifting";
export const SERVICE_KINDS: readonly ServiceKind[] = ["robux_plus", "in_game_gifting"];

export interface CheckoutInput {
  shopUid: string;
  service: ServiceKind;
  idempotencyKey: string;
  checkoutGroup: string | null;
  tierId: string | null;                                   // Robux via Plus
  expectedRobuxAmount: number | null;
  items: { itemId: string; quantity: number }[];           // In-Game Gifting
  recipientUsername: string | null;                        // null = use the username saved on the account
  expectedPriceMinor: number | null;                       // what the customer saw; a different live price is sent back for reconfirmation
}

export interface OrderLine { name: string; unitPriceMinor: number; quantity: number; lineTotalMinor: number; }

/** Everything the order needs, worked out and validated BEFORE any stock is taken or any row is written. */
export interface PreparedService {
  service: ServiceKind;
  totalMinor: number;
  currency: string;
  estimatedPriceMinor: number | null;                      // orders.estimated_price (gifting only)
  requiresPriceConfirmation: boolean;                      // staff must set the final price before payment is approved
  selectionSnapshot: Record<string, unknown>;              // order_service_details.selection_snapshot
  experienceSnapshot: { placeId: string; universeId: string | null; title: string; iconUrl: string | null; verified: boolean } | null;   // orders.experience_snapshot
  lines: OrderLine[];
  tierId: string | null;
  reserveTierStock: boolean;                               // true when the tier has a finite stock that must be decremented
}

export type Failure = { ok: false; status: number; message: string; code?: string; extra?: Record<string, unknown> };
export type Outcome<T> = { ok: true; value: T } | Failure;
export const fail = (status: number, message: string, code?: string, extra?: Record<string, unknown>): Failure => ({ ok: false, status, message, ...(code ? { code } : {}), ...(extra ? { extra } : {}) });
