/**
 * The only place that talks to Roblox. Fixed public hosts, strict per-call timeout, a small concurrency limit,
 * and a short pause after Roblox answers 429 so a busy moment never turns into a pile of failing calls.
 * It never throws: every problem becomes a plain outcome the caller can fall back from.
 */

const ALLOWED_HOSTS = new Set(["users.roblox.com", "thumbnails.roblox.com", "apis.roblox.com", "games.roblox.com"]);
export const ROBLOX_TIMEOUT_MS = 4000;
const MAX_BODY_CHARS = 100_000;
const MAX_CONCURRENT = 3;
const RATE_LIMIT_PAUSE_MS = 60_000;

export type HttpOutcome<T> =
  | { ok: true; json: T }
  | { ok: false; reason: "not_found" | "rate_limited" | "unavailable" };

let pausedUntil = 0;                                                    // set after a 429; calls inside the pause fail fast without touching Roblox
let active = 0;
const waiting: (() => void)[] = [];

async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= MAX_CONCURRENT) await new Promise<void>(resolve => waiting.push(resolve));
  active += 1;
  try { return await fn(); } finally { active -= 1; waiting.shift()?.(); }
}

async function send<T>(url: string, init: RequestInit): Promise<HttpOutcome<T>> {
  let host: string;
  try { const u = new URL(url); host = u.hostname; if (u.protocol !== "https:") return { ok: false, reason: "unavailable" }; } catch { return { ok: false, reason: "unavailable" }; }
  if (!ALLOWED_HOSTS.has(host)) return { ok: false, reason: "unavailable" };
  if (Date.now() < pausedUntil) return { ok: false, reason: "rate_limited" };

  return slot(async () => {
    let res: Response;
    try { res = await fetch(url, { ...init, signal: AbortSignal.timeout(ROBLOX_TIMEOUT_MS) }); }
    catch { return { ok: false, reason: "unavailable" } as const; }     // timeout, DNS, network
    if (res.status === 429) { pausedUntil = Date.now() + RATE_LIMIT_PAUSE_MS; return { ok: false, reason: "rate_limited" } as const; }
    if (res.status === 404) return { ok: false, reason: "not_found" } as const;
    if (!res.ok) return { ok: false, reason: "unavailable" } as const;
    try {
      const text = await res.text();
      if (text.length > MAX_BODY_CHARS) return { ok: false, reason: "unavailable" } as const;
      return { ok: true, json: JSON.parse(text) as T } as const;
    } catch { return { ok: false, reason: "unavailable" } as const; }
  });
}

const USER_AGENT = "RoShopStoreFront/1.0 (public username lookup)";
export const robloxGet = <T = any>(url: string) => send<T>(url, { method: "GET", headers: { accept: "application/json", "user-agent": USER_AGENT } });
export const robloxPost = <T = any>(url: string, body: unknown) =>
  send<T>(url, { method: "POST", headers: { accept: "application/json", "content-type": "application/json", "user-agent": USER_AGENT }, body: JSON.stringify(body) });

/** Test hook: clears the rate-limit pause. */
export function resetRobloxHttpState() { pausedUntil = 0; }
