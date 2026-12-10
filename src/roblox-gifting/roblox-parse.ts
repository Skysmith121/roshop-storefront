/**
 * Pure input rules for Roblox values. No network, no database.
 * Everything a person types is reduced to a plain numeric ID or a checked name here, so nothing they type ever becomes part of a host or path.
 */

const PLACE_ID_RE = /^[1-9]\d{0,15}$/;
const ROBLOX_NAME_RE = /^[A-Za-z0-9_]{3,45}$/;                 // letters, digits and any number of underscores, 3-45 characters (e.g. roblox_user_809321520); used to decide whether a lookup is worth making
const CONTROL_CHARS = /[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

/** NFC-normalises, strips control and invisible characters, trims. Returns null for non-strings. */
export function cleanLine(value: unknown): string | null {
  return typeof value === "string" ? value.normalize("NFC").replace(CONTROL_CHARS, "").trim() : null;
}

/** A Roblox place ID from digits (string or number) or a roblox.com/games/<id>/... link. Returns the ID as a string, or null. */
export function parsePlaceId(input: unknown): string | null {
  if (typeof input === "number") return Number.isSafeInteger(input) && PLACE_ID_RE.test(String(input)) ? String(input) : null;
  if (typeof input !== "string") return null;
  const text = input.trim();
  if (PLACE_ID_RE.test(text)) return text;
  if (!text || text.length > 300 || /\s/.test(text)) return null;
  let url: URL;
  try { url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`); } catch { return null; }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase();
  if (host !== "roblox.com" && !host.endsWith(".roblox.com")) return null;
  const m = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?games\/(\d+)(?:\/|$)/i.exec(url.pathname);
  return m && PLACE_ID_RE.test(m[1]) ? m[1] : null;
}

/** True when the name has an acceptable username shape (3-45 letters, digits, underscores; multiple underscores allowed), so asking Roblox about it can succeed. */
export function isLookupableRobloxName(name: string): boolean {
  return ROBLOX_NAME_RE.test(name);
}

/** Only https links, at most 500 characters. Anything else is dropped (the caller stores NULL). */
export function safeHttpsUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 500) return null;
  try { return new URL(value).protocol === "https:" ? value : null; } catch { return null; }
}

export const robloxProfileUrl = (userId: string) => `https://www.roblox.com/users/${userId}/profile`;
export const robloxGameUrl = (placeId: string) => `https://www.roblox.com/games/${placeId}`;

export const isNumericId = (v: unknown): v is string => typeof v === "string" && /^[1-9]\d{0,19}$/.test(v);
