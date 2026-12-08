import type { Env } from "./types";

/**
 * Scheduled maintenance (runs every 5 minutes):
 *  1. Deletes payment proofs whose retention period has elapsed (see queueProofDeletion in orders.ts).
 *  2. Retries deletion of orphaned R2 objects (replaced/removed shop images).
 *  3. Purges expired sessions, stale rate-limit rows and old login cooldowns.
 */
export async function processProofDeletions(env: Env) {
  if (!env.PAYMENT_PROOFS) return;
  const jobs = await env.DB.prepare(`
    SELECT j.id AS job_id,j.proof_id,j.object_key,j.attempts
    FROM proof_deletion_jobs j JOIN payment_proofs p ON p.id=j.proof_id JOIN orders o ON o.id=p.order_id
    WHERE j.next_attempt_at <= datetime('now') AND (
        o.status='completed'
        OR (o.status IN ('cancelled','rejected','refunded') AND NOT EXISTS (
              SELECT 1 FROM support_requests sr WHERE sr.order_id=o.id AND sr.kind='dispute' AND sr.status IN ('open','in_review'))))
    ORDER BY j.created_at LIMIT 50
  `).all<any>();
  for (const job of jobs.results) {
    try {
      await env.PAYMENT_PROOFS.delete(job.object_key);
      await env.DB.batch([
        env.DB.prepare("UPDATE payment_proofs SET deletion_status='deleted',deleted_at=datetime('now') WHERE id=?").bind(job.proof_id),
        env.DB.prepare("DELETE FROM proof_deletion_jobs WHERE id=?").bind(job.job_id)
      ]);
    } catch (e) {
      const attempts = job.attempts + 1;
      const delay = Math.min(3600, Math.pow(2, Math.min(attempts, 10)) * 30);
      await env.DB.prepare("UPDATE proof_deletion_jobs SET attempts=?,next_attempt_at=datetime('now',?),last_error=? WHERE id=?").bind(attempts, `+${delay} seconds`, String(e).slice(0, 300), job.job_id).run();
      await env.DB.prepare("UPDATE payment_proofs SET deletion_status='failed' WHERE id=?").bind(job.proof_id).run();
    }
  }
}

export async function housekeeping(env: Env) {
  const now = Math.floor(Date.now() / 1000);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE expires_at <= datetime('now')"),
    env.DB.prepare("DELETE FROM rate_limits WHERE window_started < ?").bind(now - 86400),
    env.DB.prepare("DELETE FROM auth_cooldowns WHERE updated_at < ? AND locked_until < ?").bind(now - 86400, now)
  ]);
}

/** Removes R2 objects that no longer have a D1 reference (e.g. a replaced logo). Failures are retried with backoff. */
export async function processObjectCleanup(env: Env) {
  const jobs = (await env.DB.prepare("SELECT id,bucket,object_key,attempts FROM object_cleanup WHERE next_attempt_at <= datetime('now') LIMIT 50").all<any>()).results;
  for (const j of jobs) {
    const bucket = j.bucket === "media" ? env.MEDIA_BUCKET : env.PAYMENT_PROOFS;
    if (!bucket) continue;                      // binding not present: keep the job until it is
    try { await bucket.delete(j.object_key); await env.DB.prepare("DELETE FROM object_cleanup WHERE id=?").bind(j.id).run(); }
    catch { await env.DB.prepare("UPDATE object_cleanup SET attempts=attempts+1,next_attempt_at=datetime('now',?) WHERE id=?").bind(`+${Math.min(3600, 30 * 2 ** Math.min(j.attempts, 7))} seconds`, j.id).run(); }
  }
}
