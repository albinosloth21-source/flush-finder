import { test } from "node:test";
import assert from "node:assert/strict";
import { restroomKeysForBounds, tileKeysForBounds, unpackKind, unpackPoi } from "./poi-tiles.ts";
import { matchesNearbyFilter } from "./search-radius.ts";

test("public restroom tile rows unpack as unverified public restrooms", () => {
  const room = unpackPoi({ i: "osm:node:1", o: "node/1", n: "Restroom at Zilker Park", a: 30.266, g: -97.77, k: "t" });
  assert.equal(room.kind, "toilet");
  assert.equal(room.accessType, "public");
  assert.equal(room.customersOnly, false);
  assert.equal(room.unverified, true);
  assert.ok(matchesNearbyFilter(room, "toilet"));
  assert.ok(!matchesNearbyFilter(room, "gas"));
});

test("gas and grocery rows stay customers-only and verified", () => {
  const gas = unpackPoi({ i: "osm:node:2", o: "node/2", n: "Buc-ee's", a: 30, g: -97, k: "g" });
  assert.equal(gas.kind, "gas");
  assert.equal(gas.customersOnly, true);
  assert.equal(gas.unverified, undefined);
});

test("restroom tiles use 5 degree cells", () => {
  assert.deepEqual(restroomKeysForBounds({ south: 30.1, west: -97.9, north: 30.4, east: -97.6 }), ["30_-100"]);
  assert.deepEqual(restroomKeysForBounds({ south: 34.9, west: -95.1, north: 35.1, east: -94.9 }), [
    "30_-100",
    "30_-95",
    "35_-100",
    "35_-95",
  ]);
});

test("venue catalog kinds unpack as public or customer places with restrooms", () => {
  const library = unpackPoi({ i: "osm:node:10", o: "node/10", n: "Austin Public Library", a: 30.26, g: -97.74, k: "l" });
  assert.equal(library.kind, "business");
  assert.equal(library.accessType, "public");
  assert.equal(library.unverified, true);
  assert.ok(matchesNearbyFilter(library, "business"));

  const transit = unpackPoi({ i: "osm:node:11", o: "node/11", n: "Union Station", a: 39.75, g: -105.0, k: "x" });
  assert.equal(transit.kind, "business");
  assert.equal(transit.accessType, "public");

  const rest = unpackPoi({ i: "osm:node:12", o: "node/12", n: "I-35 rest area", a: 32.0, g: -97.0, k: "r" });
  assert.equal(rest.kind, "toilet");
  assert.equal(rest.accessType, "public");

  const food = unpackPoi({ i: "osm:node:13", o: "node/13", n: "Whataburger", a: 32.7, g: -96.8, k: "f" });
  assert.equal(food.kind, "restaurant");
  assert.equal(food.customersOnly, true);

  assert.equal(unpackKind("c").kind, "business");
  assert.equal(unpackKind("h").accessType, "customers");
});

test("venue tiles can use 1 degree cells from the catalog index", () => {
  assert.deepEqual(tileKeysForBounds({ south: 32.3, west: -96.2, north: 32.4, east: -96.1 }, 1), ["32_-97"]);
  assert.deepEqual(tileKeysForBounds({ south: 32.9, west: -97.1, north: 33.1, east: -96.9 }, 1), [
    "32_-98",
    "32_-97",
    "33_-98",
    "33_-97",
  ]);
});
