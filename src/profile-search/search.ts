import type { Env } from "../types";
import { json } from "../security";

/** Public profiles only. Matches display_name and returns nothing private. The official platform profile (uid "Official") is searchable; no other platform_owner row is. */
export async function searchProfiles(env: Env, url: URL) {
  const q = (url.searchParams.get("q") || "").trim().slice(0, 40);
  if (q.length < 2) return json({ results: [] });
  const like = `%${q.replace(/[\\%_]/g, m => "\\" + m)}%`;
  const rows = await env.DB.prepare(`SELECT p.uid, p.display_name, p.entity_type, a.role FROM profiles p
    LEFT JOIN shops s ON p.entity_type='shop' AND s.id=p.entity_id
    LEFT JOIN accounts a ON p.entity_type<>'shop' AND a.id=p.entity_id
    WHERE p.visibility='public' AND (p.display_name LIKE ?1 ESCAPE '\\' OR (p.uid='Official' AND a.username LIKE ?1 ESCAPE '\\'))
      AND (s.status='active' OR (a.status='active' AND (a.role<>'platform_owner' OR p.uid='Official')))
    ORDER BY p.display_name COLLATE NOCASE LIMIT 15`).bind(like).all<{ uid: string; display_name: string; entity_type: string; role: string | null }>();
  return json({ results: rows.results.map(r => ({ uid: r.uid, name: r.display_name, type: r.entity_type === "shop" ? "Shop" : r.role === "platform_owner" ? "Official" : "User" })) });
}
