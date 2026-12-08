import type { Env, AuthUser } from "./types";
import { json, error, rateLimit } from "./security";
import { expireStaleKeys, activateKey } from "./premium";

/** Every query here is scoped to the signed-in account; a customer can never read or act on someone else's notification. */

export async function unreadCount(env: Env, user: AuthUser) {
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM notifications WHERE account_id=? AND read_at IS NULL").bind(user.id).first<{ n: number }>();
  return json({ count: r?.n ?? 0 });
}

export async function listNotifications(env: Env, user: AuthUser) {
  await expireStaleKeys(env);
  const rows = (await env.DB.prepare(`SELECT n.id,n.title,n.body,n.kind,n.read_at,n.created_at,
      k.status AS key_status,k.expires_at,k.duration_code,k.redeemed_at,s.name AS shop_name,
      (k.status='issued' AND k.expires_at <= datetime('now')) AS lapsed
    FROM notifications n
    LEFT JOIN premium_keys k ON n.kind='premium_key' AND k.id=n.ref_id AND k.recipient_account_id=n.account_id
    LEFT JOIN shops s ON s.id=k.target_id
    WHERE n.account_id=? ORDER BY n.created_at DESC LIMIT 50`).bind(user.id).all<any>()).results;
  return json({
    notifications: rows.map(r => ({
      id: r.id, title: r.title, body: r.body, kind: r.kind, read: !!r.read_at, createdAt: r.created_at,
      // Never includes the key text or hash: the customer only ever sees the plan, the deadline and a state.
      premium: r.kind === "premium_key" && r.key_status ? {
        plan: r.duration_code, shopName: r.shop_name, expiresAt: r.expires_at, redeemedAt: r.redeemed_at,
        state: r.key_status === "redeemed" ? "activated" : r.key_status === "revoked" ? "revoked" : r.key_status === "expired" || r.lapsed ? "expired" : "pending"
      } : null
    }))
  });
}

export async function markRead(env: Env, user: AuthUser, notificationId: string) {
  const r = await env.DB.prepare("UPDATE notifications SET read_at=COALESCE(read_at,datetime('now')) WHERE id=? AND account_id=?").bind(notificationId, user.id).run();
  return r.meta.changes ? json({ ok: true }) : error("Notification not found.", 404);
}

/** One-click activation: ownership, validity and single use are all enforced inside activateKey. */
export async function activateFromNotification(env: Env, user: AuthUser, notificationId: string) {
  if (!(await rateLimit(env, `activate:${user.id}`, 20, 600))) return error("Too many attempts. Please wait a few minutes and try again.", 429);
  const n = await env.DB.prepare("SELECT kind,ref_id FROM notifications WHERE id=? AND account_id=?").bind(notificationId, user.id).first<{ kind: string; ref_id: string | null }>();
  if (!n || n.kind !== "premium_key" || !n.ref_id) return error("Notification not found.", 404);
  return activateKey(env, user, n.ref_id, null, "inbox");
}
