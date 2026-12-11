import type { Env, AuthUser } from "./types";
import { json, error, id, audit, readJson, rateLimit, validUsernameFormat } from "./security";

/**
 * Platform staff: Platform Owner, Moderator, Customer Support.
 *
 * The Platform Owner is accounts.role='platform_owner' (unchanged) and holds every permission.
 * Moderators and Customer Support agents are ordinary accounts with one row in platform_staff.
 * Every check below runs in the Worker (and in the support chat Durable Object) on every request;
 * the dashboard only hides links for convenience. Disabling or removing a staff row takes effect on the very next request.
 */
export const DESIGNATIONS = ["moderator", "customer_support"] as const;
export type Designation = (typeof DESIGNATIONS)[number];
export const DESIGNATION_LABEL: Record<Designation | "platform_owner", string> = { platform_owner: "Platform Owner", moderator: "Moderator", customer_support: "Customer Support" };

export const PLATFORM_PERMISSIONS = ["reports", "moderation", "disputes", "support_requests", "live_support"] as const;
export type PlatformPermission = (typeof PLATFORM_PERMISSIONS)[number];
const GRANTS: Record<Designation, readonly PlatformPermission[]> = {
  moderator: ["reports", "moderation", "disputes"],
  customer_support: ["support_requests", "live_support"]
};
/** Which support_requests.kind values each designation may see and answer. The Platform Owner sees all (null). */
export const SUPPORT_KINDS: Record<Designation, string[]> = { moderator: ["dispute"], customer_support: ["question", "appeal"] };

export interface PlatformAccess { designation: Designation | "platform_owner"; owner: boolean; perms: Set<PlatformPermission>; }

async function accessFor(env: Env, accountId: string): Promise<PlatformAccess | null> {
  const r = await env.DB.prepare(`SELECT a.role,a.status AS astatus,p.designation,p.status AS pstatus FROM accounts a
    LEFT JOIN platform_staff p ON p.account_id=a.id WHERE a.id=?`).bind(accountId).first<any>();
  if (!r || r.astatus !== "active") return null;
  if (r.role === "platform_owner") return { designation: "platform_owner", owner: true, perms: new Set(PLATFORM_PERMISSIONS) };
  if (!r.designation || r.pstatus !== "active" || !(DESIGNATIONS as readonly string[]).includes(r.designation)) return null;
  return { designation: r.designation, owner: false, perms: new Set(GRANTS[r.designation as Designation]) };
}
/** The caller's platform access, or null for ordinary accounts and for disabled / removed staff. */
export const platformAccess = (env: Env, user: AuthUser) => accessFor(env, user.id);
/** True when this account may use `needed` right now (also used from the support chat Durable Object). */
export async function hasPlatformPermission(env: Env, accountId: string, needed: PlatformPermission) { return !!(await accessFor(env, accountId))?.perms.has(needed); }
/** Staff entries for /api/auth/me. The owner gets null (the owner panel is already role based). */
export async function publicAccess(env: Env, user: AuthUser) {
  if (user.role === "platform_owner") return null;
  const a = await accessFor(env, user.id);
  return a ? { designation: a.designation, label: DESIGNATION_LABEL[a.designation], permissions: [...a.perms] } : null;
}

/** Route gate for /api/admin/*: the permission a staff member needs for an endpoint, or "owner" for owner-only endpoints. */
export function adminNeeds(method: string, seg: string[]): PlatformPermission[] | "owner" {
  const [, , b, , d] = seg, n = seg.length;
  if (method === "GET" && n === 3 && b === "reports") return ["reports"];
  if (method === "POST" && n === 5 && b === "reports" && d === "review") return ["reports"];
  if (method === "GET" && n === 5 && b === "shops" && d === "products") return ["moderation"];
  if (method === "POST" && n === 5 && b === "products" && d === "moderate") return ["moderation"];
  if (method === "GET" && n === 3 && b === "support") return ["disputes", "support_requests"];
  if (method === "POST" && n === 5 && b === "support" && d === "respond") return ["disputes", "support_requests"];
  return "owner";
}
/** Which support kinds this access may touch (null = all). */
export function supportKindsFor(a: PlatformAccess): string[] | null {
  if (a.owner) return null;
  const kinds: string[] = [];
  if (a.perms.has("disputes")) kinds.push(...SUPPORT_KINDS.moderator);
  if (a.perms.has("support_requests")) kinds.push(...SUPPORT_KINDS.customer_support);
  return kinds;
}

/* ================= Platform Owner only: manage the staff roster ================= */
const nf = (what = "Staff member") => error(`${what} not found.`, 404);
const desig = (v: unknown): Designation | null => (typeof v === "string" && (DESIGNATIONS as readonly string[]).includes(v) ? (v as Designation) : null);
const STAFF_ID = /^pst_[a-f0-9]{8,64}$/i;

export async function listPlatformStaff(env: Env) {
  const rows = (await env.DB.prepare(`SELECT p.id,p.designation,p.status,p.created_at,p.updated_at,a.username,a.uid,a.status AS account_status,b.username AS assigned_by
    FROM platform_staff p JOIN accounts a ON a.id=p.account_id LEFT JOIN accounts b ON b.id=p.assigned_by ORDER BY p.created_at DESC LIMIT 200`).all<any>()).results;
  return json({
    designations: DESIGNATIONS.map(d => ({ key: d, label: DESIGNATION_LABEL[d], permissions: GRANTS[d] })),
    staff: rows.map(r => ({ id: r.id, username: r.username, uid: r.uid, designation: r.designation, status: r.status, accountStatus: r.account_status, assignedBy: r.assigned_by, assignedAt: r.created_at, updatedAt: r.updated_at }))
  }, 200, { "cache-control": "no-store" });
}

export async function addPlatformStaff(request: Request, env: Env, owner: AuthUser) {
  const b = await readJson(request);
  const username = typeof b?.username === "string" ? b.username.trim() : "", designation = desig(b?.designation);
  if (!validUsernameFormat(username)) return error("Enter the exact username of the account.");
  if (!designation) return error("Choose Moderator or Customer Support.");
  if (!await rateLimit(env, "pstaff:" + owner.id, 40, 86400)) return error("Too many staff changes today. Try again tomorrow.", 429);
  const acc = await env.DB.prepare("SELECT id,role,status FROM accounts WHERE username=? COLLATE NOCASE").bind(username).first<{ id: string; role: string; status: string }>();
  if (!acc || acc.status !== "active") return error("No active account has that username.", 404);
  if (acc.role === "platform_owner" || acc.id === owner.id) return error("The Platform Owner already has full access and cannot be given a staff designation.", 409);
  const staffId = id("pst_");
  try {
    const r = await env.DB.prepare("INSERT INTO platform_staff(id,account_id,designation,status,assigned_by) SELECT ?,?,?,'active',? WHERE NOT EXISTS (SELECT 1 FROM platform_staff WHERE account_id=?)")
      .bind(staffId, acc.id, designation, owner.id, acc.id).run();
    if (!r.meta.changes) return error("That account is already on the staff roster. Change its designation there instead.", 409);
  } catch { return error("That account is already on the staff roster.", 409); }
  await env.DB.prepare("INSERT INTO notifications(id,account_id,title,body) VALUES(?,?,?,?)").bind(id("ntf_"), acc.id, "You joined the RoShop team",
    `You were given the ${DESIGNATION_LABEL[designation]} designation. Open Staff Panel in the menu to see what you can do. Your access can be changed or removed by the Platform Owner at any time.`).run();
  await audit(env, owner.id, "platform_staff.add", "account", acc.id, "success", { staffId, designation });
  return json({ ok: true, id: staffId }, 201);
}

export async function updatePlatformStaff(request: Request, env: Env, owner: AuthUser, staffId: string) {
  if (!STAFF_ID.test(staffId)) return nf();
  const b = await readJson(request);
  const designation = b?.designation === undefined ? null : desig(b.designation);
  const status = b?.status === undefined ? null : (b.status === "active" || b.status === "disabled" ? (b.status as string) : undefined);
  if ((b?.designation !== undefined && !designation) || status === undefined || (!designation && !status)) return error("Invalid request.");
  const row = await env.DB.prepare("SELECT account_id,designation,status FROM platform_staff WHERE id=?").bind(staffId).first<any>();
  if (!row) return nf();
  if (row.account_id === owner.id) return error("You cannot change your own access here.", 403);
  const nd = designation ?? row.designation, ns = status ?? row.status;
  if (nd === row.designation && ns === row.status) return json({ ok: true, unchanged: true });
  await env.DB.prepare("UPDATE platform_staff SET designation=?,status=?,updated_at=datetime('now') WHERE id=?").bind(nd, ns, staffId).run();
  if (nd !== row.designation) await env.DB.prepare("INSERT INTO notifications(id,account_id,title,body) VALUES(?,?,?,?)").bind(id("ntf_"), row.account_id, "Your staff designation changed", `You are now ${DESIGNATION_LABEL[nd as Designation]}.`).run();
  await audit(env, owner.id, nd !== row.designation ? "platform_staff.designation" : ns === "active" ? "platform_staff.enable" : "platform_staff.disable", "account", row.account_id, "success", { staffId, from: row.designation, designation: nd, status: ns });
  return json({ ok: true, designation: nd, status: ns });
}

export async function removePlatformStaff(env: Env, owner: AuthUser, staffId: string) {
  if (!STAFF_ID.test(staffId)) return nf();
  const row = await env.DB.prepare("SELECT account_id,designation FROM platform_staff WHERE id=?").bind(staffId).first<any>();
  if (!row) return nf();
  if (row.account_id === owner.id) return error("You cannot change your own access here.", 403);
  await env.DB.prepare("DELETE FROM platform_staff WHERE id=?").bind(staffId).run();
  await audit(env, owner.id, "platform_staff.remove", "account", row.account_id, "success", { staffId, designation: row.designation });
  return json({ ok: true });
}
