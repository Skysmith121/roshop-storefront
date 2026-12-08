import type { Env } from "./types";
import { publicCategory } from "./shops";
import { json, error, validUid, premiumSql } from "./security";

/** JSON for /profile/RoShop, /profile/<UID> and /profile/premium/<UID>. The page itself is rendered by the front end. */
export async function getProfile(env: Env, rest: string) {
  if (rest === "RoShop") {
    // Official identity only. Nothing here references any account, owner or administrative authority.
    return json({ type: "official", displayName: "RoShop", official: true, description: "The official RoShop StoreFront platform profile." });
  }
  const premiumRoute = rest.startsWith("premium/");
  const uid = premiumRoute ? rest.slice(8) : rest;
  if (!validUid(uid)) return error("Profile not found.", 404);
  const p = await env.DB.prepare("SELECT uid,entity_type,entity_id,display_name,description,visibility,verified FROM profiles WHERE uid=?").bind(uid).first<any>();
  if (!p || p.visibility !== "public") return error("Profile not found.", 404);

  let premiumActive = false, shopInfo: any = null;
  if (p.entity_type === "shop") {
    const s = await env.DB.prepare(`SELECT s.status,s.category,s.icon,s.accent,${premiumSql("s")} AS premium FROM shops s WHERE s.id=?`).bind(p.entity_id).first<any>();
    if (!s || s.status !== "active") return error("Profile not found.", 404);
    premiumActive = !!s.premium;
    shopInfo = { category: publicCategory(s.category), icon: s.icon, accent: s.accent, shopUrl: `/shop/${p.uid}` };
  } else {
    // The platform owner account is never publicly visible; it is stored with visibility 'private'.
    const a = await env.DB.prepare("SELECT role,status FROM accounts WHERE id=?").bind(p.entity_id).first<any>();
    if (!a || a.status !== "active" || a.role === "platform_owner") return error("Profile not found.", 404);
    const e = await env.DB.prepare("SELECT expires_at FROM account_entitlements WHERE account_id=? AND feature='account_premium'").bind(p.entity_id).first<any>();
    premiumActive = !!e && (!e.expires_at || e.expires_at > new Date().toISOString().slice(0, 19).replace("T", " "));
  }
  if (premiumRoute && !premiumActive) return error("Profile not found.", 404);
  return json({ type: p.entity_type, uid: p.uid, displayName: p.display_name, description: p.description, verified: !!p.verified, premium: premiumActive, shop: shopInfo, route: premiumRoute ? "premium" : "standard" });
}
