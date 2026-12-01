import { catalogToBathroom, keysForBounds, type TilePoi } from "./poi-grid.ts";
import type { Bathroom } from "./types.ts";

export type CompactPoiKind = "g" | "y" | "t" | "l" | "x" | "r" | "c" | "m" | "f" | "h";

type CompactPoi = {
  i: string;
  o: string;
  n: string;
  a: number;
  g: number;
  /** g=gas y=grocery t=toilet l=library x=transit r=rest area c=civic m=museum f=food h=hotel */
  k: CompactPoiKind;
};

let venueKeys: Promise<Set<string>> | null = null;

export function unpackKind(k: CompactPoiKind): {
  kind: "gas" | "grocery" | "toilet" | "business" | "restaurant";
  accessType: "public" | "customers";
  unverified: boolean;
} {
  switch (k) {
    case "g":
      return { kind: "gas", accessType: "customers", unverified: false };
    case "y":
      return { kind: "grocery", accessType: "customers", unverified: false };
    case "t":
    case "r":
      return { kind: "toilet", accessType: "public", unverified: true };
    case "f":
      return { kind: "restaurant", accessType: "customers", unverified: true };
    case "l":
    case "x":
    case "c":
      return { kind: "business", accessType: "public", unverified: true };
    case "m":
    case "h":
      return { kind: "business", accessType: "customers", unverified: true };
    default:
      return { kind: "business", accessType: "public", unverified: true };
  }
}

/** Public restroom tiles are coarser (5 degree cells) to keep the file count small. */
export const RESTROOM_TILE_DEG = 5;

const tileCache = new Map<string, Bathroom[]>();
let restroomKeys: Promise<Set<string>> | null = null;

export function unpackPoi(row: CompactPoi): Bathroom {
  const meta = unpackKind(row.k);
  return catalogToBathroom(
    { id: row.i, osm: row.o, name: row.n, lat: row.a, lng: row.g },
    meta.kind,
    { accessType: meta.accessType, unverified: meta.unverified },
  );
}

export function restroomKeysForBounds(bounds: { south: number; west: number; north: number; east: number }): string[] {
  const d = RESTROOM_TILE_DEG;
  const keys: string[] = [];
  for (let lat = Math.floor(bounds.south / d) * d; lat <= Math.floor(bounds.north / d) * d; lat += d) {
    for (let lng = Math.floor(bounds.west / d) * d; lng <= Math.floor(bounds.east / d) * d; lng += d) {
      keys.push(`${lat}_${lng}`);
    }
  }
  return keys;
}

function knownRestroomKeys(): Promise<Set<string>> {
  restroomKeys ??= fetch("/catalog/t/index.json", { cache: "force-cache" })
    .then((res) => (res.ok ? res.json() : { keys: [] }))
    .then((json: { keys?: string[] }) => new Set(json.keys ?? []))
    .catch(() => new Set<string>());
  return restroomKeys;
}

function knownVenueKeys(): Promise<Set<string>> {
  venueKeys ??= fetch("/catalog/v/index.json", { cache: "force-cache" })
    .then((res) => (res.ok ? res.json() : { keys: [] }))
    .then((json: { keys?: string[] }) => new Set(json.keys ?? []))
    .catch(() => new Set<string>());
  return venueKeys;
}

async function loadTile(cacheKey: string, url: string, rooms: Bathroom[]) {
  const cached = tileCache.get(cacheKey);
  if (cached) {
    rooms.push(...cached);
    return;
  }
  try {
    const res = await fetch(url, { cache: "force-cache" });
    if (!res.ok) {
      tileCache.set(cacheKey, []);
      return;
    }
    const rows = (await res.json()) as CompactPoi[];
    const mapped = Array.isArray(rows) ? rows.map(unpackPoi) : [];
    tileCache.set(cacheKey, mapped);
    rooms.push(...mapped);
  } catch {
    tileCache.set(cacheKey, []);
  }
}

export async function loadPoiTiles(
  bounds: { south: number; west: number; north: number; east: number },
): Promise<Bathroom[]> {
  const rooms: Bathroom[] = [];
  const [knownToilets, knownVenues] = await Promise.all([knownRestroomKeys(), knownVenueKeys()]);
  const restroomKeys = restroomKeysForBounds(bounds).filter((key) => knownToilets.has(key));
  const venueTileKeys = restroomKeysForBounds(bounds).filter((key) => knownVenues.has(key));
  await Promise.all([
    ...keysForBounds(bounds).map((key) => loadTile(`c:${key}`, `/catalog/c/${key}.json`, rooms)),
    ...restroomKeys.map((key) => loadTile(`t:${key}`, `/catalog/t/${key}.json`, rooms)),
    ...venueTileKeys.map((key) => loadTile(`v:${key}`, `/catalog/v/${key}.json`, rooms)),
  ]);
  return rooms.filter(
    (row) =>
      row.lat >= bounds.south &&
      row.lat <= bounds.north &&
      row.lng >= bounds.west &&
      row.lng <= bounds.east,
  );
}

export { keysForBounds };
export type { TilePoi };
