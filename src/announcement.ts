import type { Env, AuthUser } from "./types";
import { json, error, audit, readJson, cleanText } from "./security";

/**
 * Global announcement banner. One announcement at a time, stored as a single JSON row in platform_settings
 * (no new table, no KV, no Durable Objects). Visitors poll GET /api/announcement every few seconds, so a change reaches them in about 5 seconds.
 * The Worker decides whether it is still showing: an expired or deactivated announcement is never returned to the public.
 * The text is plain text; the page only ever inserts it with textContent.
 */
const KEY = "announcement";
export const DEFAULT_SECONDS = 30;
export const MIN_SECONDS = 5;
export const MAX_SECONDS = 30 * 86400;
const MAX_TEXT = 500;

interface Stored { id: string; text: string; durationSeconds: number; publishedAt: number; expiresAt: number; active: boolean; }

async function load(env: Env): Promise<Stored | null> {
  const r = await env.DB.prepare("SELECT value FROM platform_settings WHERE key=?").bind(KEY).first<{ value: string }>();
  if (!r?.value) return null;
  try {
    const v = JSON.parse(r.value);
    return typeof v?.text === "string" && Number.isFinite(v.expiresAt) && Number.isFinite(v.publishedAt) ? v as Stored : null;
  } catch { return null; }
}
async function save(env: Env, user: AuthUser, value: Stored | null) {
  if (!value) { await env.DB.prepare("DELETE FROM platform_settings WHERE key=?").bind(KEY).run(); return; }
  await env.DB.prepare(`INSERT INTO platform_settings(key,value,updated_by_account_id,updated_at) VALUES(?,?,?,datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_by_account_id=excluded.updated_by_account_id,updated_at=datetime('now')`).bind(KEY, JSON.stringify(value), user.id).run();
}
const statusOf = (a: Stored, now: number) => (!a.active ? "inactive" : a.expiresAt <= now ? "expired" : "active");

/** Public. Returns only what visitors need, and only while the announcement is live. */
export async function current(env: Env) {
  const now = Date.now(), a = await load(env);
  const live = a && statusOf(a, now) === "active" ? { id: a.id, text: a.text, expiresAt: a.expiresAt } : null;
  return json({ announcement: live, now });
}

/** Platform Owner only (route-guarded). */
export async function adminView(env: Env) {
  const now = Date.now(), a = await load(env);
  return json({ announcement: a ? { ...a, status: statusOf(a, now) } : null, now, limits: { defaultSeconds: DEFAULT_SECONDS, minSeconds: MIN_SECONDS, maxSeconds: MAX_SECONDS, maxText: MAX_TEXT } });
}

export async function publish(request: Request, env: Env, user: AuthUser) {
  const b = await readJson(request);
  const text = cleanText(b?.text, 1, MAX_TEXT);
  const secs = b?.durationSeconds === undefined || b?.durationSeconds === null || b?.durationSeconds === "" ? DEFAULT_SECONDS : b.durationSeconds;
  if (!text) return error(`Enter the announcement text (up to ${MAX_TEXT} characters).`);
  if (!Number.isSafeInteger(secs) || secs < MIN_SECONDS || secs > MAX_SECONDS) return error("Choose a duration from 5 seconds up to 30 days.");
  const now = Date.now();
  const a: Stored = { id: crypto.randomUUID().replaceAll("-", ""), text, durationSeconds: secs, publishedAt: now, expiresAt: now + secs * 1000, active: true };
  await save(env, user, a);
  await audit(env, user.id, "announcement.publish", "announcement", a.id, "success", { durationSeconds: secs, length: text.length });
  return json({ ok: true, announcement: { ...a, status: "active" }, now }, 201);
}

/** Stops showing it but keeps the text on the owner's screen so it can be edited and published again. */
export async function deactivate(env: Env, user: AuthUser) {
  const a = await load(env);
  if (!a) return error("There is no announcement.", 404);
  await save(env, user, { ...a, active: false });
  await audit(env, user.id, "announcement.deactivate", "announcement", a.id);
  return json({ ok: true });
}
export async function clear(env: Env, user: AuthUser) {
  const a = await load(env);
  if (!a) return json({ ok: true });
  await save(env, user, null);
  await audit(env, user.id, "announcement.clear", "announcement", a.id);
  return json({ ok: true });
}
