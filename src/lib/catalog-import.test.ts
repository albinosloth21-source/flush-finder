import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyCatalogImport,
  planCatalogImport,
  reviewsStillOnPins,
  type ExistingPin,
  type ExistingReview,
  type ImportCandidate,
} from "./catalog-import.ts";
import {
  PUBLIC_PIN_MIN_ACCOUNTS,
  POINTS_PIN_MIN_ACCOUNTS,
  addedPinToast,
  isVisibleOnMap,
  publicPinHint,
  startingVisibility,
  tryAddPin,
  emptyWorld,
} from "./pin-policy.ts";

const userPin: ExistingPin = {
  id: "user-abc",
  osmId: null,
  name: "My stall",
  lat: 32.331,
  lng: -96.122,
  source: "user",
};
const seedPin: ExistingPin = {
  id: "seed-dal-atm",
  osmId: null,
  name: "Dallas City Hall",
  lat: 32.776,
  lng: -96.797,
  source: "seed",
};
const review: ExistingReview = { id: "rev-1", bathroomId: "user-abc", rating: 5 };
const seedReview: ExistingReview = { id: "rev-2", bathroomId: "seed-dal-atm", rating: 4 };

const nearbyOsm: ImportCandidate = {
  id: "osm:node:111",
  osmId: "node/111",
  name: "Public restroom",
  lat: 32.33105,
  lng: -96.12202,
  kind: "toilet",
  accessType: "public",
};
const farOsm: ImportCandidate = {
  id: "osm:node:222",
  osmId: "node/222",
  name: "Restroom at Zilker Park",
  lat: 30.266,
  lng: -97.77,
  kind: "toilet",
  accessType: "public",
};
const sameId: ImportCandidate = {
  id: "user-abc",
  osmId: "node/333",
  name: "Should not replace user pin",
  lat: 40.0,
  lng: -74.0,
  kind: "toilet",
  accessType: "public",
};

test("import is additive: existing pins and reviews survive, nearby duplicates are skipped", () => {
  const pins = [userPin, seedPin];
  const reviews = [review, seedReview];
  const pinSnapshot = JSON.stringify(pins);
  const reviewSnapshot = JSON.stringify(reviews);

  const plan = planCatalogImport(pins, [nearbyOsm, farOsm, sameId], reviews);

  assert.deepEqual(
    plan.toInsert.map((row) => row.id),
    ["osm:node:222"],
    "only the far OSM place is inserted",
  );
  assert.equal(plan.skipped.length, 2);
  assert.equal(plan.skipped.find((s) => s.row.id === nearbyOsm.id)?.existingId, "user-abc");
  assert.equal(plan.skipped.find((s) => s.row.id === nearbyOsm.id)?.reason, "nearby");
  assert.equal(plan.skipped.find((s) => s.row.id === sameId.id)?.reason, "id");
  assert.equal(plan.skipped.find((s) => s.row.id === sameId.id)?.existingId, "user-abc");

  assert.deepEqual(plan.unchangedPins, pins);
  assert.deepEqual(plan.unchangedReviews, reviews);
  assert.equal(JSON.stringify(pins), pinSnapshot, "planner does not mutate input pins");
  assert.equal(JSON.stringify(reviews), reviewSnapshot, "planner does not mutate input reviews");

  const next = applyCatalogImport(pins, reviews, plan);
  assert.equal(JSON.stringify(pins), pinSnapshot, "apply does not mutate input pins");
  assert.equal(JSON.stringify(reviews), reviewSnapshot, "apply does not mutate input reviews");

  const keptUser = next.pins.find((pin) => pin.id === "user-abc");
  const keptSeed = next.pins.find((pin) => pin.id === "seed-dal-atm");
  assert.ok(keptUser);
  assert.ok(keptSeed);
  assert.equal(keptUser?.name, "My stall");
  assert.equal(keptUser?.source, "user");
  assert.equal(keptUser?.lat, userPin.lat);
  assert.equal(keptUser?.lng, userPin.lng);
  assert.equal(keptSeed?.id, "seed-dal-atm");
  assert.ok(next.pins.some((pin) => pin.id === "osm:node:222"));
  assert.ok(!next.pins.some((pin) => pin.id === "osm:node:111"));
  assert.ok(!next.pins.some((pin) => pin.id === "user-abc" && pin.name === sameId.name));

  assert.deepEqual(next.reviews, reviews);
  assert.ok(reviewsStillOnPins(next.reviews, next.pins));
  assert.equal(next.reviews.find((row) => row.id === "rev-1")?.bathroomId, "user-abc");
  assert.equal(next.reviews.find((row) => row.id === "rev-2")?.bathroomId, "seed-dal-atm");
  assert.equal(next.reviews.find((row) => row.id === "rev-1")?.rating, 5);
  assert.equal(next.reviews.find((row) => row.id === "rev-2")?.rating, 4);
});

test("same OSM id is skipped rather than overwriting the existing pin", () => {
  const existing: ExistingPin = {
    id: "osm:node:9",
    osmId: "node/9",
    name: "Named restroom",
    lat: 40.75,
    lng: -73.99,
    source: "osm",
  };
  const dup: ImportCandidate = {
    id: "osm:node:9-new",
    osmId: "node/9",
    name: "Different label that must not replace",
    lat: 40.75,
    lng: -73.99,
    kind: "toilet",
    accessType: "public",
  };
  const plan = planCatalogImport([existing], [dup], []);
  assert.equal(plan.toInsert.length, 0);
  assert.equal(plan.skipped[0]?.reason, "osm_id");
  assert.equal(plan.unchangedPins[0]?.name, "Named restroom");
});

test("a pin placed by user A is immediately visible to user B and to guests", () => {
  assert.equal(PUBLIC_PIN_MIN_ACCOUNTS, 1);
  assert.equal(POINTS_PIN_MIN_ACCOUNTS, 6);
  assert.equal(startingVisibility(false), "public");
  assert.equal(startingVisibility(true), "personal");
  assert.equal(startingVisibility(false, 6), "pending");
  assert.match(publicPinHint(false), /Everyone will see this pin/);
  assert.match(publicPinHint(true), /Only you/);
  assert.match(publicPinHint(false, 6), /6 verified accounts/);

  const placed = tryAddPin(
    emptyWorld(),
    "userA",
    { id: "user-from-a", name: "New stall", lat: 32.4, lng: -96.2 },
    1_700_000_000_000,
  );
  assert.equal(placed.ok, true);
  if (!placed.ok) return;
  assert.equal(placed.pin.visibility, "public");
  assert.equal(isVisibleOnMap(placed.pin, "userA"), true);
  assert.equal(isVisibleOnMap(placed.pin, "userB"), true);
  assert.equal(isVisibleOnMap(placed.pin, null), true);
  assert.equal(addedPinToast({ visibility: "public" }), "Everyone can see this pin · add your review.");

  const personal = tryAddPin(
    placed.world,
    "userA",
    { id: "user-personal", name: "Home stall", lat: 32.41, lng: -96.21, personal: true },
    1_700_000_000_100,
  );
  assert.equal(personal.ok, true);
  if (!personal.ok) return;
  assert.equal(personal.pin.visibility, "personal");
  assert.equal(isVisibleOnMap(personal.pin, "userA"), true);
  assert.equal(isVisibleOnMap(personal.pin, "userB"), false);
  assert.equal(isVisibleOnMap(personal.pin, null), false);
});
