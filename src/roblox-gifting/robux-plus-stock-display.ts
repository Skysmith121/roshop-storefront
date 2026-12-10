import type { Env } from "../types";

/**
 * "Show stock to customers" for Robux via Plus, kept per shop in the existing platform_settings key/value table (no schema change).
 * No row means shown, so shops that never touch the switch behave as before.
 */
const key = (shopId: string) => `robux_plus_show_stock:${shopId}`;

export async function readShowStock(env: Env, shopId: string): Promise<boolean> {
  const r = await env.DB.prepare("SELECT value FROM platform_settings WHERE key=?").bind(key(shopId)).first<{ value: string }>();
  return r?.value !== "false";
}

export async function writeShowStock(env: Env, userId: string, shopId: string, show: boolean): Promise<void> {
  await env.DB.prepare(`INSERT INTO platform_settings(key,value,updated_by_account_id,updated_at) VALUES(?,?,?,datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_by_account_id=excluded.updated_by_account_id,updated_at=datetime('now')`)
    .bind(key(shopId), show ? "true" : "false", userId).run();
}
