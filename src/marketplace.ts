import type { Env, AuthUser } from "./types";
import { json, error, validUid, premiumSql } from "./security";
import { CATEGORIES, OFFERINGS, OFFERING_BOTH, publicCategory } from "./shops";
import { currentTier, effectiveTiers, isPremium, getSettings } from "./loyalty";
import { isStaffOf } from "./staff";

const esc = (s: string) => s.replace(/[\\%_]/g, m => "\\" + m);

/** Shared SELECT for shop cards: any ACTIVE shop, whatever its profile visibility (used only where access is checked separately). */
const CARD_ANY = `SELECT s.uid,s.name,s.description,s.category,s.icon,s.accent,s.accepting_orders,s.is_official_partner,p.verified,p.visibility,${premiumSql("s")} AS premium,
  (SELECT COUNT(*) FROM orders o WHERE o.shop_id=s.id AND o.status='completed') AS completed_orders,
  (SELECT COUNT(*) FROM products pr WHERE pr.shop_id=s.id AND pr.active=1 AND pr.moderated=0) AS product_count,
  (SELECT updated_at FROM shop_media m WHERE m.shop_id=s.id AND m.kind='logo') AS logo_v,
  (SELECT updated_at FROM shop_media m WHERE m.shop_id=s.id AND m.kind='banner') AS banner_v
  FROM shops s JOIN profiles p ON p.uid=s.uid WHERE s.status='active'`;
/** Public listings (marketplace, High-Rated shelf, offering filters, search). A shop its owner closed and hid (profile visibility not 'public') never appears. */
const CARD = `${CARD_ANY} AND p.visibility='public'`;

export function cardOut(r: any) {
  const premium = !!r.premium;
  return {
    uid: r.uid, name: r.name, description: r.description, category: publicCategory(r.category), icon: r.icon, accent: r.accent,
    acceptingOrders: !!r.accepting_orders, verified: !!r.verified, officialPartner: !!r.is_official_partner, premium,
    completedOrders: r.completed_orders, productCount: r.product_count,
    logo: premium && r.logo_v ? `/media/shop/${r.uid}/logo?v=${encodeURIComponent(r.logo_v)}` : null,
    banner: premium && r.banner_v ? `/media/shop/${r.uid}/banner?v=${encodeURIComponent(r.banner_v)}` : null
  };
}

export async function listShops(env: Env, url: URL) {
  const q = (url.searchParams.get("q") || "").trim().slice(0, 60);
  const category = url.searchParams.get("category") || "";
  const sort = url.searchParams.get("sort") === "new" ? "new" : "popular";
  const page = Math.min(Math.max(parseInt(url.searchParams.get("page") || "1", 10) || 1, 1), 200);
  const where: string[] = [], binds: unknown[] = [];
  if (category) {
    if (!CATEGORIES.includes(category)) return error("Unknown category.");
    // A shop that sells both offerings belongs under either offering filter.
    if (category === OFFERING_BOTH) { where.push("s.category=?"); binds.push(category); }
    else { where.push("s.category IN (?,?)"); binds.push(category, OFFERING_BOTH); }
  }
  if (q) { where.push("(s.name LIKE ? ESCAPE '\\' OR s.description LIKE ? ESCAPE '\\')"); binds.push(`%${esc(q)}%`, `%${esc(q)}%`); }
  // Premium never changes ranking: ordering is by activity or recency only.
  const order = sort === "new" ? "s.created_at DESC" : "completed_orders DESC, s.name COLLATE NOCASE";
  const rows = (await env.DB.prepare(`${CARD}${where.length ? " AND " + where.join(" AND ") : ""} ORDER BY ${order} LIMIT 25 OFFSET ?`).bind(...binds, (page - 1) * 24).all<any>()).results;
  return json({ shops: rows.slice(0, 24).map(cardOut), hasMore: rows.length > 24, page, categories: OFFERINGS });
}

export async function shopDetail(env: Env, uid: string, user: AuthUser | null) {
  if (!validUid(uid)) return error("Shop not found.", 404);
  const r = await env.DB.prepare(`${CARD_ANY} AND s.uid=?`).bind(uid).first<any>();
  if (!r) return error("Shop not found.", 404);
  const shopRow = await env.DB.prepare("SELECT id,owner_account_id FROM shops WHERE uid=?").bind(uid).first<{ id: string; owner_account_id: string }>();
  const shopId = shopRow!.id;
  // A shop closed and hidden by its owner is only visible to the owner, the shop's active staff and the Platform Owner (as a preview).
  // Everyone else gets the same answer as a missing shop, so the page shows a clean "unavailable" state.
  const hidden = r.visibility !== "public";
  if (hidden && !(user && (user.id === shopRow!.owner_account_id || user.role === "platform_owner" || await isStaffOf(env, user.id, shopId)))) return error("This shop is not available right now.", 404);
  const products = (await env.DB.prepare("SELECT id,name,description,price_minor,stock FROM products WHERE shop_id=? AND active=1 AND moderated=0 ORDER BY created_at DESC LIMIT 200").bind(shopId).all<any>()).results
    .map(p => ({ id: p.id, name: p.name, description: p.description, priceMinor: p.price_minor, inStock: p.stock === null || p.stock > 0, lowStock: p.stock !== null && p.stock > 0 && p.stock <= 5 }));
  const discounts = (await env.DB.prepare(`SELECT label,kind,amount,min_purchase_minor,ends_at,product_id FROM discounts WHERE shop_id=? AND active=1 AND (starts_at IS NULL OR starts_at <= datetime('now')) AND (ends_at IS NULL OR ends_at > datetime('now'))`).bind(shopId).all<any>()).results
    .map(d => ({ label: d.label, kind: d.kind, amount: d.amount, minPurchaseMinor: d.min_purchase_minor, endsAt: d.ends_at, productId: d.product_id }));
  const settings = await getSettings(env, shopId);
  const premium = !!r.premium;
  const tiers = settings.enabled ? (await effectiveTiers(env, shopId, premium)).map(t => ({ name: t.name, thresholdOrders: t.threshold_orders, thresholdSpendMinor: t.threshold_spend_minor, color: t.color, icon: t.icon, benefitPercent: t.benefit_percent })) : [];
  let mine = null;
  if (user && settings.enabled) {
    const c = await currentTier(env, shopId, user.id, premium);
    mine = { orders: c.orders, spendMinor: c.spend, tier: c.tier ? { name: c.tier.name, color: c.tier.color, icon: c.tier.icon, benefitPercent: c.tier.benefit_percent } : null,
      next: c.next ? { name: c.next.name, thresholdOrders: c.next.threshold_orders, thresholdSpendMinor: c.next.threshold_spend_minor } : null };
  }
  const shop = { ...cardOut(r), hidden, acceptingOrders: !hidden && !!r.accepting_orders };
  return json({ shop, shopId, products, discounts, loyalty: { enabled: settings.enabled, mode: settings.mode, tiers, mine }, isOwner: user?.id === shopRow!.owner_account_id });
}

export async function stats(env: Env) {
  const r = await env.DB.prepare("SELECT (SELECT COUNT(*) FROM shops s JOIN profiles p ON p.uid=s.uid WHERE s.status='active' AND p.visibility='public') AS shops, (SELECT COUNT(*) FROM orders WHERE status='completed') AS orders").first<any>();
  return json({ shops: r?.shops ?? 0, completedOrders: r?.orders ?? 0 });
}
export { isPremium };
