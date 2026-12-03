import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultName, exclusionReason, kindOf } from "./osm-venue-kinds.ts";

test("classifies restroom-relevant OSM tags", () => {
  assert.equal(kindOf({ amenity: "toilets" }), "t");
  assert.equal(kindOf({ amenity: "library", name: "Main Library" }), "l");
  assert.equal(kindOf({ amenity: "townhall", name: "City Hall" }), "c");
  assert.equal(kindOf({ railway: "station", name: "Union Station" }), "x");
  assert.equal(kindOf({ highway: "rest_area" }), "r");
  assert.equal(kindOf({ tourism: "museum", name: "The Met" }), "m");
  assert.equal(kindOf({ information: "visitor_centre", name: "Visitor Center" }), "m");
  assert.equal(kindOf({ amenity: "fast_food", name: "Whataburger" }), "f");
  assert.equal(kindOf({ tourism: "hotel", name: "Motel 6" }), "h");
  assert.equal(kindOf({ leisure: "park", toilets: "yes", name: "Zilker Park" }), "t");
  assert.equal(kindOf({ leisure: "park", name: "No toilets tagged" }), null);
  assert.equal(kindOf({ amenity: "fuel" }), null);
});

test("dedicated toilets win over a park or restaurant tag on the same object", () => {
  assert.equal(kindOf({ amenity: "toilets", leisure: "park", name: "Park toilets" }), "t");
  assert.equal(kindOf({ amenity: "restaurant", toilets: "yes", name: "Cafe" }), "f");
});

test("drops private or off-limits toilets and unnamed venues except rest areas", () => {
  assert.equal(exclusionReason("t", { access: "private" }), "access_private");
  assert.equal(exclusionReason("t", { access: "customers" }), "access_customers");
  assert.equal(exclusionReason("t", { name: "First Baptist Church restroom" }), "worship");
  assert.equal(exclusionReason("t", { name: "Lincoln Elementary" }), "school");
  assert.equal(exclusionReason("l", { access: "private" }), "access_private");
  assert.equal(exclusionReason("f", { access: "customers" }), null);
  assert.equal(defaultName("r", {}), "Highway rest area");
  assert.equal(defaultName("l", {}), null);
  assert.equal(defaultName("t", { amenity: "toilets" }), "Public restroom");
  assert.equal(defaultName("t", { leisure: "park", toilets: "yes", name: "Zilker Park" }), "Restroom at Zilker Park");
  assert.equal(defaultName("f", { name: "Whataburger" }), "Whataburger");
});
