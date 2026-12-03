/** Tag classification for OSM restroom-relevant venues (ODbL). */

export type VenueKind = "l" | "c" | "x" | "r" | "m" | "f" | "h" | "t";

const CIVIC = new Set(["townhall", "community_centre", "courthouse"]);
const FOOD = new Set(["fast_food", "restaurant", "cafe", "food_court"]);
const PARK_LEISURE = new Set([
  "park",
  "recreation_ground",
  "nature_reserve",
  "playground",
  "sports_centre",
  "stadium",
  "beach_resort",
  "marina",
  "golf_course",
  "dog_park",
  "garden",
]);
const PARK_TOURISM = new Set(["attraction", "zoo", "theme_park", "camp_site", "picnic_site"]);

const PRIVATE_TOILET = new Set([
  "private",
  "no",
  "customers",
  "permissive_customers",
  "delivery",
  "employees",
  "staff",
  "students",
  "members",
]);

const PRIVATE_VENUE = new Set(["private", "no", "employees", "staff", "students", "members"]);

export const WORSHIP_NAME =
  /\b(church|chapel|cathedral|mosque|synagogue|parish|basilica|tabernacle|kingdom hall|ministries|baptist|methodist|presbyterian|lutheran|catholic|latter[- ]day|masjid|gurdwara|temple)\b/i;
export const SCHOOL_NAME = /\b(school|elementary|middle school|high school|academy|daycare|preschool)\b/i;

export function tagsOf(props: Record<string, unknown> | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!props) return out;
  for (const [key, value] of Object.entries(props)) {
    if (value == null || key.startsWith("@")) continue;
    out[key] = String(value);
  }
  return out;
}

function hasToilets(tags: Record<string, string>): boolean {
  const v = (tags.toilets ?? tags["toilets:access"] ?? "").toLowerCase();
  return v === "yes" || v === "public" || v === "customers" || v === "wheelchair";
}

function isParkish(tags: Record<string, string>): boolean {
  const leisure = (tags.leisure ?? "").toLowerCase();
  const tourism = (tags.tourism ?? "").toLowerCase();
  return (
    PARK_LEISURE.has(leisure) ||
    PARK_TOURISM.has(tourism) ||
    tags.boundary === "national_park" ||
    (tags.boundary === "protected_area" && hasToilets(tags))
  );
}

/** Prefer a dedicated toilet object, then a venue type, then a park that declares toilets. */
export function kindOf(tags: Record<string, string>): VenueKind | null {
  const amenity = (tags.amenity ?? "").toLowerCase();
  const tourism = (tags.tourism ?? "").toLowerCase();
  const highway = (tags.highway ?? "").toLowerCase();
  const railway = (tags.railway ?? "").toLowerCase();
  const info = (tags.information ?? "").toLowerCase();
  const pt = (tags.public_transport ?? "").toLowerCase();
  if (amenity === "toilets") return "t";
  if (amenity === "library") return "l";
  if (CIVIC.has(amenity)) return "c";
  if (amenity === "bus_station" || amenity === "ferry_terminal" || railway === "station" || pt === "station") return "x";
  if (highway === "rest_area" || highway === "services") return "r";
  if (tourism === "museum" || info === "visitor_centre") return "m";
  if (FOOD.has(amenity)) return "f";
  if (tourism === "hotel" || tourism === "motel") return "h";
  if (isParkish(tags) && hasToilets(tags)) return "t";
  return null;
}

export function exclusionReason(kind: VenueKind, tags: Record<string, string>): string | null {
  const name = `${tags.name ?? ""} ${tags.operator ?? ""} ${tags.brand ?? ""}`;
  if (kind === "t") {
    const access = (tags.access ?? tags["toilets:access"] ?? "").toLowerCase();
    if (PRIVATE_TOILET.has(access)) return `access_${access}`;
    if (tags.religion || tags.denomination || WORSHIP_NAME.test(name)) return "worship";
    if (SCHOOL_NAME.test(name)) return "school";
    if (tags.disused === "yes" || tags.opening_hours === "off" || tags.construction) return "closed";
    return null;
  }
  const access = (tags.access ?? "").toLowerCase();
  if (PRIVATE_VENUE.has(access)) return `access_${access}`;
  if (tags.disused === "yes" || tags.opening_hours === "off" || tags.construction) return "closed";
  return null;
}

export function defaultName(kind: VenueKind, tags: Record<string, string>): string | null {
  const named = tags.name || tags["name:en"] || tags.brand || tags.operator;
  if (kind === "t") {
    const generic = !named || /^(toilets?|restrooms?|public toilets?|bathrooms?|wc|comfort station)$/i.test(named.trim());
    if (isParkish(tags) && named) return `Restroom at ${named}`.slice(0, 80);
    if (!generic && named) return named.slice(0, 80);
    return "Public restroom";
  }
  if (named) return named.slice(0, 80);
  if (kind === "r") return "Highway rest area";
  return null;
}

export const OSMIUM_FILTERS = [
  "nwr/amenity=toilets",
  "nwr/amenity=library",
  "nwr/amenity=townhall",
  "nwr/amenity=community_centre",
  "nwr/amenity=courthouse",
  "nwr/railway=station",
  "nwr/amenity=bus_station",
  "nwr/amenity=ferry_terminal",
  "nwr/public_transport=station",
  "nwr/highway=rest_area",
  "nwr/highway=services",
  "nwr/tourism=museum",
  "nwr/information=visitor_centre",
  "nwr/amenity=fast_food",
  "nwr/amenity=restaurant",
  "nwr/amenity=cafe",
  "nwr/amenity=food_court",
  "nwr/tourism=hotel",
  "nwr/tourism=motel",
  "nwr/toilets=yes",
  "nwr/toilets=public",
] as const;
