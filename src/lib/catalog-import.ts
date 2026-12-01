import { haversineMeters } from "./geo.ts";

/** Skip an imported place if it is this close to an existing pin. */
export const IMPORT_DEDUPE_METERS = 32;

export type ExistingPin = {
  id: string;
  osmId?: string | null;
  name: string;
  lat: number;
  lng: number;
  source: string;
};

export type ExistingReview = {
  id: string;
  bathroomId: string;
  rating?: number;
};

export type ImportCandidate = {
  id: string;
  osmId: string;
  name: string;
  lat: number;
  lng: number;
  kind: string;
  accessType: "public" | "customers";
};

export type SkipReason = "id" | "osm_id" | "nearby" | "same_name_nearby";

export type ImportSkip = {
  action: "skip";
  row: ImportCandidate;
  existingId: string;
  reason: SkipReason;
};

export type ImportPlan = {
  toInsert: ImportCandidate[];
  skipped: ImportSkip[];
  /** Frozen copies of the inputs — import never mutates existing pins or reviews. */
  unchangedPins: ExistingPin[];
  unchangedReviews: ExistingReview[];
};

function normName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

function clonePin(pin: ExistingPin): ExistingPin {
  return {
    id: pin.id,
    osmId: pin.osmId ?? null,
    name: pin.name,
    lat: pin.lat,
    lng: pin.lng,
    source: pin.source,
  };
}

function cloneReview(review: ExistingReview): ExistingReview {
  return { id: review.id, bathroomId: review.bathroomId, rating: review.rating };
}

/**
 * Decide which catalog rows can be inserted. Additive only: never updates,
 * deletes, or renames existing pins, and never retargets reviews.
 *
 * Duplicates (same id, same OSM id, or within 32 m — including same name) are
 * skipped and left linked to the existing pin id. User pins are never touched.
 */
export function planCatalogImport(
  existingPins: ExistingPin[],
  candidates: ImportCandidate[],
  reviews: ExistingReview[] = [],
  radiusM = IMPORT_DEDUPE_METERS,
): ImportPlan {
  const unchangedPins = existingPins.map(clonePin);
  const unchangedReviews = reviews.map(cloneReview);

  const byId = new Map(unchangedPins.map((pin) => [pin.id, pin]));
  const byOsm = new Map<string, ExistingPin>();
  for (const pin of unchangedPins) {
    if (pin.osmId) byOsm.set(pin.osmId, pin);
  }

  const toInsert: ImportCandidate[] = [];
  const skipped: ImportSkip[] = [];
  const accepted: ExistingPin[] = [];

  const nearbyExisting = (lat: number, lng: number): ExistingPin | undefined => {
    const point = { lat, lng };
    const pool = [...unchangedPins, ...accepted];
    let best: ExistingPin | undefined;
    let bestD = radiusM;
    for (const pin of pool) {
      const d = haversineMeters(point, pin);
      if (d < bestD) {
        best = pin;
        bestD = d;
      }
    }
    return best;
  };

  for (const row of candidates) {
    const sameId = byId.get(row.id);
    if (sameId) {
      skipped.push({ action: "skip", row, existingId: sameId.id, reason: "id" });
      continue;
    }
    const sameOsm = row.osmId ? byOsm.get(row.osmId) : undefined;
    if (sameOsm) {
      skipped.push({ action: "skip", row, existingId: sameOsm.id, reason: "osm_id" });
      continue;
    }
    const near = nearbyExisting(row.lat, row.lng);
    if (near) {
      const sameName = normName(near.name) === normName(row.name) && Boolean(normName(row.name));
      skipped.push({
        action: "skip",
        row,
        existingId: near.id,
        reason: sameName ? "same_name_nearby" : "nearby",
      });
      continue;
    }
    toInsert.push({ ...row });
    const placed: ExistingPin = {
      id: row.id,
      osmId: row.osmId,
      name: row.name,
      lat: row.lat,
      lng: row.lng,
      source: "osm",
    };
    accepted.push(placed);
    byId.set(placed.id, placed);
    if (placed.osmId) byOsm.set(placed.osmId, placed);
  }

  return { toInsert, skipped, unchangedPins, unchangedReviews };
}

export function reviewsStillOnPins(
  reviews: ExistingReview[],
  pins: ExistingPin[],
): boolean {
  const ids = new Set(pins.map((pin) => pin.id));
  return reviews.every((review) => ids.has(review.bathroomId));
}

/** Apply only the inserts. Existing pin and review arrays are not mutated. */
export function applyCatalogImport(
  existingPins: ExistingPin[],
  existingReviews: ExistingReview[],
  plan: ImportPlan,
): { pins: ExistingPin[]; reviews: ExistingReview[] } {
  return {
    pins: [...existingPins.map(clonePin), ...plan.toInsert.map((row) => ({
      id: row.id,
      osmId: row.osmId,
      name: row.name,
      lat: row.lat,
      lng: row.lng,
      source: "osm",
    }))],
    reviews: existingReviews.map(cloneReview),
  };
}
