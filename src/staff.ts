import type { Env, AuthUser } from "./types";
import { json, error, id, audit, readJson, rateLimit, validUsernameFormat } from "./security";

/**
 * Shop staff. A staff member is an ordinary account that a Shop Owner has invited to ONE shop.
 * There is no separate Admin role: authority is the owner's (their own shop) or a list of individual permissions below.
 * Every check here runs in the Worker; the dashboard only hides buttons for convenience.
 */
export const PERMISSIONS = ["orders_view", "orders_update", "orders_refund", "customers_view", "promos_manage"] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** Keeps only known keys and fills in what a permission needs: refund needs update, update needs view. */
export function normalizePermissions(raw: unknown): Permission[] | null {
  if (!Array.isArray(raw) || raw.length > PERMISSIONS.length) return null;
  const set = new Set<string>();
  for (const p of raw) { if (typeof p !== "string" || !(PERMISSIONS as readonly string[]).includes(p)) return null; set.add(p); }
  if (set.has("orders_refund")) set.add("orders_update");
  if (set.has("orders_update")) set.add("orders_view");
  return PERMISSIONS.filter(p => set.has(p));
}
const parsePerms = (s: string | null): Permission[] => { try { return normalizePermissions(JSON.parse(s || "[]")) ?? []; } catch { return []; } };

export interface ShopAccess { shopId: string; uid: string; status: string; ownerId: string; isOwner: boolean; perms: Set<Permission>; }

/**
 * The single authorization gate for shop-level work.
 * Returns the caller's access to this shop, or null (callers answer "not found", so another shop's existence is never revealed).
 * The owner has every permission. Staff need an ACTIVE membership of THIS shop that includes `needed`.
 */
export async function shopAccess(env: Env, user: AuthUser, shopId: unknown, needed?: Permission): Promise<ShopAccess | null> {
  if (typeof shopId !== "string") return null;
  const r = await env.DB.prepare(`SELECT s.id,s.uid,s.status,s.owner_account_id,st.permissions FROM shops s
    LEFT JOIN shop_staff st ON st.shop_id=s.id AND st.account_id=? AND st.status='active' WHERE s.id=?`).bind(user.id, shopId).first<any>();
  if (!r) return null;
  const base = { shopId: r.id as string, uid: r.uid as string, status: r.status as string, ownerId: r.owner_account_id as string };
  if (r.owner_account_id === user.id) return { ...base, isOwner: true, perms: new Set(PERMISSIONS) };
  if (r.permissions == null) return null;
  const perms = new Set(parsePerms(r.permissions));
  if (needed && !perms.has(needed)) return null;
  return { ...base, isOwner: false, perms };
}
/** Same check by shop id for a given account (used where only an order's shop is known). */
export async function hasPermission(env: Env, accountId: string, shopId: string, needed: Permission) {
  const r = await env.DB.prepare("SELECT permissions FROM shop_staff WHERE shop_id=? AND account_id=? AND status='active'").bind(shopId, accountId).first<{ permissions: string }>();
  return !!r && parsePerms(r.permissions).includes(needed);
}
export async function isStaffOf(env: Env, accountId: string, shopId: string) {
  return !!await env.DB.prepare("SELECT 1 AS x FROM shop_staff WHERE shop_id=? AND account_id=? AND status='active'").bind(shopId, accountId).first();
}
/** Audit records for work done as staff carry the shop and a staff flag so the owner can review them. */
export const staffMeta = (a: ShopAccess, extra: Record<string, unknown> = {}) => (a.isOwner ? extra : { ...extra, shopId: a.shopId, staff: 1 });

/** For /api/auth/me: lets the page show the Staff link only to people who have a membership or an invitation. */
export async function counts(env: Env, user: AuthUser) {
  const r = await env.DB.prepare(`SELECT COALESCE(SUM(st.status='active' AND s.status IN ('active','suspended')),0) AS active, COALESCE(SUM(st.status='invited'),0) AS invited
    FROM shop_staff st JOIN shops s ON s.id=st.shop_id WHERE st.account_id=?`).bind(user.id).first<any>();
  return { active: r?.active ?? 0, invited: r?.invited ?? 0 };
}

/* ================= Shop Owner: manage this shop's staff (owner only; staff can never reach these) ================= */
async function ownerOf(env: Env, user: AuthUser, shopId: string, write: boolean) {
  const s = await env.DB.prepare("SELECT id,name,status FROM shops WHERE id=? AND owner_account_id=?").bind(shopId, user.id).first<{ id: string; name: string; status: string }>();
  return !s || (write && s.status !== "active") ? null : s;
}
const nf = (what = "Shop") => error(`${what} not found.`, 404);

export async function listStaff(env: Env, user: AuthUser, shopId: string) {
  if (!await ownerOf(env, user, shopId, false)) return nf();
  const rows = (await env.DB.prepare(`SELECT st.id,st.status,st.permissions,st.created_at,st.responded_at,a.username,a.uid
    FROM shop_staff st JOIN accounts a ON a.id=st.account_id WHERE st.shop_id=? AND st.status IN ('invited','active','declined') ORDER BY st.created_at DESC LIMIT 200`).bind(shopId).all<any>()).results;
  return json({ permissions: PERMISSIONS, staff: rows.map(r => ({ id: r.id, status: r.status, permissions: parsePerms(r.permissions), username: r.username, uid: r.uid, invitedAt: r.created_at, respondedAt: r.responded_at })) });
}

export async function inviteStaff(request: Request, env: Env, user: AuthUser, shopId: string) {
  const shop = await ownerOf(env, user, shopId, true); if (!shop) return nf();
  const b = await readJson(request);
  const perms = normalizePermissions(b?.permissions);
  const username = typeof b?.username === "string" ? b.username.trim() : "";
  if (!validUsernameFormat(username)) return error("Enter the exact username of the account you want to invite.");
  if (!perms || !perms.length) return error("Choose at least one permission for this staff member.");
  if (!await rateLimit(env, "staffinv:" + user.id, 30, 86400)) return error("Too many invitations today. Try again tomorrow.", 429);
  const acc = await env.DB.prepare("SELECT id,role FROM accounts WHERE username=? COLLATE NOCASE AND status='active'").bind(username).first<{ id: string; role: string }>();
  if (!acc || acc.role === "platform_owner") return error("No active account has that username.", 404);
  if (acc.id === user.id) return error("You already own this shop.", 409);
  const existing = await env.DB.prepare("SELECT id,status FROM shop_staff WHERE shop_id=? AND account_id=?").bind(shopId, acc.id).first<{ id: string; status: string }>();
  if (existing && (existing.status === "invited" || existing.status === "active")) return error(existing.status === "active" ? "That account is already staff for this shop." : "That account already has a pending invitation.", 409);
  const staffId = existing?.id ?? id("stf_");
  const stmts = [
    existing
      ? env.DB.prepare("UPDATE shop_staff SET status='invited',permissions=?,invited_by=?,updated_at=datetime('now'),responded_at=NULL WHERE id=?").bind(JSON.stringify(perms), user.id, staffId)
      : env.DB.prepare("INSERT INTO shop_staff(id,shop_id,account_id,status,permissions,invited_by) VALUES(?,?,?,'invited',?,?)").bind(staffId, shopId, acc.id, JSON.stringify(perms), user.id),
    env.DB.prepare("INSERT INTO notifications(id,account_id,title,body) VALUES(?,?,?,?)").bind(id("ntf_"), acc.id, "Staff invitation",
      `${shop.name} invited you to help run the shop as staff. Open Staff in the menu to accept or decline. You will only get the access the owner chose.`)
  ];
  await env.DB.batch(stmts);
  await audit(env, user.id, "staff.invite", "shop", shopId, "success", { staffId, permissions: perms });
  return json({ ok: true, staffId }, 201);
}

export async function updateStaff(request: Request, env: Env, user: AuthUser, shopId: string, staffId: string) {
  if (!await ownerOf(env, user, shopId, true)) return nf();
  const perms = normalizePermissions((await readJson(request))?.permissions);
  if (!perms || !perms.length) return error("Choose at least one permission. To end access, remove the staff member instead.");
  const r = await env.DB.prepare("UPDATE shop_staff SET permissions=?,updated_at=datetime('now') WHERE id=? AND shop_id=? AND status IN ('invited','active')").bind(JSON.stringify(perms), staffId, shopId).run();
  if (!r.meta.changes) return nf("Staff member");
  await audit(env, user.id, "staff.permissions", "shop", shopId, "success", { staffId, permissions: perms });
  return json({ ok: true, permissions: perms });
}

/** Works on suspended shops too: an owner can always cut access. */
export async function removeStaff(env: Env, user: AuthUser, shopId: string, staffId: string) {
  if (!await ownerOf(env, user, shopId, false)) return nf();
  const r = await env.DB.prepare("UPDATE shop_staff SET status='removed',permissions='[]',updated_at=datetime('now') WHERE id=? AND shop_id=? AND status IN ('invited','active','declined')").bind(staffId, shopId).run();
  if (!r.meta.changes) return nf("Staff member");
  await audit(env, user.id, "staff.remove", "shop", shopId, "success", { staffId });
  return json({ ok: true });
}

/** What the staff did in THIS shop (their order, customer and promo actions), newest first. */
export async function staffActivity(env: Env, user: AuthUser, shopId: string) {
  if (!await ownerOf(env, user, shopId, false)) return nf();
  const rows = (await env.DB.prepare(`SELECT l.action,l.target_type,l.target_id,l.result,l.created_at,a.username,l.metadata_json
    FROM audit_logs l JOIN accounts a ON a.id=l.actor_account_id
    WHERE json_extract(l.metadata_json,'$.shopId')=? AND json_extract(l.metadata_json,'$.staff')=1 ORDER BY l.created_at DESC LIMIT 100`).bind(shopId).all<any>()).results;
  return json({ activity: rows.map(r => ({ action: r.action, targetType: r.target_type, targetId: r.target_id, result: r.result, at: r.created_at, username: r.username })) });
}

/* ================= Staff member: own memberships only ================= */
export async function myMemberships(env: Env, user: AuthUser) {
  const rows = (await env.DB.prepare(`SELECT st.id,st.status,st.permissions,st.created_at,s.id AS shop_id,s.uid AS shop_uid,s.name AS shop_name,s.status AS shop_status,o.username AS owner_username
    FROM shop_staff st JOIN shops s ON s.id=st.shop_id JOIN accounts o ON o.id=s.owner_account_id
    WHERE st.account_id=? AND st.status IN ('invited','active') ORDER BY s.name COLLATE NOCASE`).bind(user.id).all<any>()).results;
  const out = (r: any) => ({ id: r.id, shopId: r.shop_id, shopUid: r.shop_uid, shopName: r.shop_name, shopStatus: r.shop_status, ownerUsername: r.owner_username, permissions: parsePerms(r.permissions), since: r.created_at });
  return json({ permissions: PERMISSIONS, invitations: rows.filter(r => r.status === "invited").map(out), shops: rows.filter(r => r.status === "active").map(out) });
}

export async function respondToInvite(request: Request, env: Env, user: AuthUser, staffId: string) {
  const b = await readJson(request);
  if (typeof b?.accept !== "boolean") return error("Invalid request.");
  const inv = await env.DB.prepare("SELECT s.owner_account_id,s.status AS shop_status FROM shop_staff st JOIN shops s ON s.id=st.shop_id WHERE st.id=? AND st.account_id=? AND st.status='invited'").bind(staffId, user.id).first<any>();
  if (!inv) return nf("Invitation");
  if (b.accept && inv.shop_status !== "active") return error("This shop is not active, so the invitation cannot be accepted right now.", 409);
  if (b.accept && inv.owner_account_id === user.id) return error("You own this shop.", 409);
  const r = await env.DB.prepare("UPDATE shop_staff SET status=?,responded_at=datetime('now'),updated_at=datetime('now') WHERE id=? AND account_id=? AND status='invited'").bind(b.accept ? "active" : "declined", staffId, user.id).run();
  if (!r.meta.changes) return nf("Invitation");
  await audit(env, user.id, b.accept ? "staff.accept" : "staff.decline", "staff", staffId);
  return json({ ok: true, status: b.accept ? "active" : "declined" });
}

export async function leaveShop(env: Env, user: AuthUser, staffId: string) {
  const r = await env.DB.prepare("UPDATE shop_staff SET status='removed',permissions='[]',updated_at=datetime('now') WHERE id=? AND account_id=? AND status='active'").bind(staffId, user.id).run();
  if (!r.meta.changes) return nf("Membership");
  await audit(env, user.id, "staff.leave", "staff", staffId);
  return json({ ok: true });
}
