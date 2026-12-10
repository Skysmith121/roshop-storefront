import type { Env } from "../types";
import { id } from "../security";

/**
 * Immediate proof purge. RoShop keeps no transaction proof after an order closes.
 * Closed means completed, cancelled or rejected. When that happens, every payment proof and every delivery proof of the order is
 * deleted from R2 and its D1 row is removed, so no object key or proof record is left behind.
 *
 *  - Safe to call any number of times: R2 delete does not fail for a missing object, and a second call finds no rows.
 *  - Never throws into the caller. If R2 is slow, down or not bound, the object key moves to the existing object_cleanup retry
 *    queue (retried by the scheduled worker with backoff) and the proof row is still removed, so the order update is never blocked.
 *  - Refuses to touch an order that is not closed, so a wrong call can never remove proof from an order still being paid for.
 *  - This replaces the 30-day hold that orders.ts queues for cancelled / rejected orders: the queued deletion jobs are removed with the proofs.
 */
export const CLOSED_STATES = ["completed", "cancelled", "rejected"] as const;
export const isClosedState = (s: unknown): s is (typeof CLOSED_STATES)[number] => typeof s === "string" && (CLOSED_STATES as readonly string[]).includes(s);

export interface PurgeResult {
  purged: boolean;            // false only when the order is missing or not closed
  paymentProofs: number;      // proof rows removed
  deliveryProofs: number;
  deletedFromR2: number;      // objects confirmed deleted right now
  queuedForRetry: number;     // objects whose R2 delete failed and were handed to object_cleanup
}
const none: PurgeResult = { purged: false, paymentProofs: 0, deliveryProofs: 0, deletedFromR2: 0, queuedForRetry: 0 };

type ProofRow = { id: string; object_key: string };

/** Deletes one object. Returns true when R2 confirmed it (a missing object counts as deleted). */
async function deleteObject(env: Env, key: string): Promise<boolean> {
  if (!env.PAYMENT_PROOFS) return false;
  try { await env.PAYMENT_PROOFS.delete(key); return true; } catch (e) { console.error("Proof delete deferred", String(e).slice(0, 200)); return false; }
}

async function removeProofs(env: Env, table: "payment_proofs" | "order_delivery_proofs", rows: ProofRow[]) {
  let deleted = 0, queued = 0;
  for (const p of rows) {
    const ok = await deleteObject(env, p.object_key);
    const stmts = [];
    if (!ok) {
      queued += 1;
      stmts.push(env.DB.prepare("INSERT INTO object_cleanup(id,bucket,object_key) SELECT ?,'proofs',? WHERE NOT EXISTS (SELECT 1 FROM object_cleanup WHERE object_key=?)").bind(id("clr_"), p.object_key, p.object_key));
    } else deleted += 1;
    if (table === "payment_proofs") stmts.push(env.DB.prepare("DELETE FROM proof_deletion_jobs WHERE proof_id=?").bind(p.id));
    stmts.push(env.DB.prepare(`DELETE FROM ${table} WHERE id=?`).bind(p.id));
    await env.DB.batch(stmts);
  }
  return { deleted, queued };
}

export async function purgeOrderProofs(env: Env, orderId: string): Promise<PurgeResult> {
  try {
    const o = await env.DB.prepare("SELECT status FROM orders WHERE id=?").bind(orderId).first<{ status: string }>();
    if (!o || !isClosedState(o.status)) return none;
    const pay = (await env.DB.prepare("SELECT id,object_key FROM payment_proofs WHERE order_id=?").bind(orderId).all<ProofRow>()).results;
    const del = (await env.DB.prepare("SELECT id,object_key FROM order_delivery_proofs WHERE order_id=?").bind(orderId).all<ProofRow>()).results;
    const a = await removeProofs(env, "payment_proofs", pay);
    const b = await removeProofs(env, "order_delivery_proofs", del);
    return { purged: true, paymentProofs: pay.length, deliveryProofs: del.length, deletedFromR2: a.deleted + b.deleted, queuedForRetry: a.queued + b.queued };
  } catch (e) {
    console.error("Proof purge failed; the sweep will retry", String(e).slice(0, 200));
    return none;
  }
}

/**
 * Safety net for the scheduled worker. Finds closed orders that still hold proof, for example a proof uploaded in the same second the
 * order was closed, or a purge that hit a database error, and purges them. Does a small batch per run.
 * Add it to the scheduled() handler in src/index.ts (see order-service-routes.ts).
 */
export async function sweepClosedOrderProofs(env: Env, maxOrders = 25): Promise<number> {
  try {
    const rows = (await env.DB.prepare(`
      SELECT order_id FROM (
        SELECT p.order_id FROM payment_proofs p JOIN orders o ON o.id=p.order_id WHERE o.status IN ('completed','cancelled','rejected')
        UNION
        SELECT d.order_id FROM order_delivery_proofs d JOIN orders o ON o.id=d.order_id WHERE o.status IN ('completed','cancelled','rejected')
      ) LIMIT ?`).bind(maxOrders).all<{ order_id: string }>()).results;
    for (const r of rows) await purgeOrderProofs(env, r.order_id);
    return rows.length;
  } catch (e) {
    console.error("Proof sweep failed", String(e).slice(0, 200));
    return 0;
  }
}
