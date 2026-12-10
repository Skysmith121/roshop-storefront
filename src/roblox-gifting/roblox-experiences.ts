import { TtlCache } from "./roblox-cache";
import { robloxGet } from "./roblox-http";
import { cleanLine, parsePlaceId, safeHttpsUrl } from "./roblox-parse";

/** What Roblox says about a place. Used when an owner adds an experience; the owner can still enter the details by hand if this fails. */
export interface RobloxExperience {
  placeId: string;
  universeId: string;
  title: string;
  iconUrl: string | null;
}

export type ExperienceLookup =
  | { status: "found"; experience: RobloxExperience }
  | { status: "not_found" }
  | { status: "invalid" }          // not a Place ID or roblox.com/games link
  | { status: "rate_limited" }
  | { status: "unavailable" };

const POSITIVE_TTL_MS = 30 * 60_000;
const NEGATIVE_TTL_MS = 2 * 60_000;
const cache = new TtlCache<ExperienceLookup>(200);
const TITLE_MAX = 80;

/** Place ID (or link) -> universe ID -> title and icon, over three fixed public Roblox endpoints. */
export async function lookupRobloxExperience(input: unknown): Promise<ExperienceLookup> {
  const placeId = parsePlaceId(input);
  if (!placeId) return { status: "invalid" };
  const hit = cache.get(placeId);
  if (hit) return hit;

  const uni = await robloxGet<{ universeId?: number }>(`https://apis.roblox.com/universes/v1/places/${placeId}/universe`);
  if (!uni.ok) return uni.reason === "not_found" ? missing(placeId) : { status: uni.reason };
  const universeNum = Number(uni.json?.universeId);
  if (!Number.isSafeInteger(universeNum) || universeNum < 1) return missing(placeId);
  const universeId = String(universeNum);

  const [meta, icon] = await Promise.all([
    robloxGet<{ data?: { name?: string }[] }>(`https://games.roblox.com/v1/games?universeIds=${universeId}`),
    robloxGet<{ data?: { imageUrl?: string | null }[] }>(`https://thumbnails.roblox.com/v1/games/icons?universeIds=${universeId}&returnPolicy=PlaceHolder&size=150x150&format=Png&isCircular=false`),
  ]);
  if (!meta.ok) return meta.reason === "not_found" ? missing(placeId) : { status: meta.reason };
  const raw = Array.isArray(meta.json?.data) ? meta.json.data[0]?.name : undefined;
  const title = (cleanLine(raw) ?? "").slice(0, TITLE_MAX).trim();
  if (!title) return missing(placeId);

  const result: ExperienceLookup = {
    status: "found",
    experience: { placeId, universeId, title, iconUrl: icon.ok ? safeHttpsUrl(icon.json?.data?.[0]?.imageUrl) : null },
  };
  cache.set(placeId, result, POSITIVE_TTL_MS);
  return result;
}

function missing(placeId: string): ExperienceLookup {
  const miss: ExperienceLookup = { status: "not_found" };
  cache.set(placeId, miss, NEGATIVE_TTL_MS);
  return miss;
}

export const clearRobloxExperienceCache = () => cache.clear();
