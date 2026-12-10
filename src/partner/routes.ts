import type { Env, AuthUser } from "../types";
import { json, error, audit, readJson } from "../security";

/** Official Partner is granted or revoked by the Platform Owner only. */
export async function setPartner(request: Request, env: Env, user: AuthUser, shopId: string) {
  if (user.role !== "platform_owner") return error("Only the Platform Owner can manage Official Partners.", 403);
  const b = await readJson(request);
  if (typeof b?.partner !== "boolean") return error("Invalid request.");
  const v = b.partner ? 1 : 0;
  const r = await env.DB.prepare(
    "UPDATE shops SET is_official_partner=?1, official_partner_since=CASE WHEN ?1=1 THEN COALESCE(official_partner_since,datetime('now')) END WHERE id=?2"
  ).bind(v, shopId).run();
  if (!r.meta.changes) return error("Shop not found.", 404);
  await audit(env, user.id, b.partner ? "shop.partner_grant" : "shop.partner_revoke", "shop", shopId);
  return json({ ok: true });
}
