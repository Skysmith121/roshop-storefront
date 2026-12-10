import { cleanLine } from "./roblox-parse";

/**
 * Pure input rules shared by the Phase 2 modules. No network, no database.
 * Every parser returns a clean value, or undefined when the field was not sent, or null when it was sent but is not acceptable.
 */

export const MAX_PRICE_MINOR = 100_000_000;        // same ceiling products use (PHP 1,000,000.00)
export const MAX_ROBUX_AMOUNT = 100_000_000;
export const MAX_GIFT_ROBUX_PRICE = 10_000_000;    // keeps robux * rate safely inside an exact JavaScript integer
export const MAX_RATE_MINOR_PER_1000 = 100_000_000;
export const MAX_STOCK = 1_000_000;
export const MAX_SORT_ORDER = 1_000_000_000;

export type Parsed<T> = T | undefined | null;

const has = (b: any, key: string) => b != null && Object.prototype.hasOwnProperty.call(b, key) && b[key] !== undefined;

/** Text of min..max characters after cleaning control characters. */
export function textField(b: any, key: string, min: number, max: number): Parsed<string> {
  if (!has(b, key)) return undefined;
  const v = cleanLine(b[key]);
  return v !== null && v.length >= min && v.length <= max ? v : null;
}

/** Optional free text: a missing key means "not sent"; null or "" means an empty string. */
export function noteField(b: any, key: string, max: number): Parsed<string> {
  if (!has(b, key)) return undefined;
  if (b[key] === null) return "";
  const v = cleanLine(b[key]);
  return v !== null && v.length <= max ? v : null;
}

export function boolField(b: any, key: string): Parsed<boolean> {
  if (!has(b, key)) return undefined;
  return typeof b[key] === "boolean" ? b[key] : null;
}

export function intField(b: any, key: string, min: number, max: number): Parsed<number> {
  if (!has(b, key)) return undefined;
  const v = b[key];
  return typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max ? v : null;
}

/** Stock: a whole number, or null/"" for unlimited. Returns the sentinel "unlimited" for that case. */
export function stockField(b: any, key: string): Parsed<number | "unlimited"> {
  if (!has(b, key)) return undefined;
  const v = b[key];
  if (v === null || v === "") return "unlimited";
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v <= MAX_STOCK ? v : null;
}

export function enumField<T extends string>(b: any, key: string, allowed: readonly T[]): Parsed<T> {
  if (!has(b, key)) return undefined;
  return typeof b[key] === "string" && (allowed as readonly string[]).includes(b[key]) ? (b[key] as T) : null;
}

/** True when any parsed field came back null (sent but invalid). */
export const anyInvalid = (...values: unknown[]) => values.some(v => v === null);

/** Rejects an id that could not possibly be one of ours before it reaches the database. */
export const looksLikeId = (v: unknown, prefix: string): v is string => typeof v === "string" && v.startsWith(prefix) && /^[a-z]+_[a-f0-9]{32}$/.test(v);

/** Low stock threshold used by every customer-facing view (same number the product list uses). */
export const LOW_STOCK_AT = 5;
export const stockFlags = (stock: number | null) => ({ inStock: stock === null || stock > 0, lowStock: stock !== null && stock > 0 && stock <= LOW_STOCK_AT });

/** Builds "col=?" pieces for a partial UPDATE from a fixed list of known columns only. Values never become part of the SQL text. */
export function buildPatch(fields: [column: string, value: unknown][]) {
  const known = fields.filter(([, v]) => v !== undefined);
  return { sets: known.map(([c]) => `${c}=?`), binds: known.map(([, v]) => v as string | number | null) };
}

export const isUniqueViolation = (e: unknown) => /UNIQUE constraint failed/i.test(String(e));
