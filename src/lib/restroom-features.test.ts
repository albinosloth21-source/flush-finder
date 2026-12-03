import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  featureReports,
  featureSummary,
  hasFeature,
  reviewHasFeature,
} from "./restroom-features.ts";
import { matchesNearbyFilter } from "./search-radius.ts";

const base = { kind: "toilet", reviewCount: 1 };

test("a restroom shows a tag once one reviewer reports it", () => {
  assert.equal(hasFeature({}, "family"), false);
  assert.equal(hasFeature({ familyReports: 0, changingTableReports: 0 }, "changing"), false);
  assert.equal(hasFeature({ familyReports: 1 }, "family"), true);
  assert.equal(hasFeature({ familyReports: 1 }, "changing"), false);
  assert.equal(featureReports({ changingTableReports: 3 }, "changing"), 3);
  assert.equal(featureReports({ changingTableReports: -2 }, "changing"), 0);
  assert.equal(featureReports({ familyReports: Number.NaN }, "family"), 0);
});

test("summaries read plainly", () => {
  assert.equal(featureSummary(0, "changing"), "No reports of a changing table yet");
  assert.equal(featureSummary(1, "changing"), "1 reviewer says changing table");
  assert.equal(featureSummary(2, "changing"), "2 reviewers say changing table");
  assert.equal(featureSummary(1, "family"), "1 reviewer says family restroom");
  assert.equal(featureSummary(4, "family"), "4 reviewers say family restroom");
});

test("old reviews without the new fields count as not flagged", () => {
  assert.equal(reviewHasFeature({}, "family"), false);
  assert.equal(reviewHasFeature({ familyRestroom: true }, "family"), true);
  assert.equal(reviewHasFeature({ familyRestroom: true }, "changing"), false);
  assert.equal(reviewHasFeature({ changingTable: true }, "changing"), true);
});

test("family and changing-table map filters only keep reported restrooms", () => {
  const both = { ...base, familyReports: 2, changingTableReports: 1 };
  const onlyChanging = { ...base, changingTableReports: 1 };
  const none = { ...base };
  assert.ok(matchesNearbyFilter(both, "family"));
  assert.ok(matchesNearbyFilter(both, "changing"));
  assert.ok(!matchesNearbyFilter(onlyChanging, "family"));
  assert.ok(matchesNearbyFilter(onlyChanging, "changing"));
  assert.ok(!matchesNearbyFilter(none, "family"));
  assert.ok(!matchesNearbyFilter(none, "changing"));
  assert.ok(matchesNearbyFilter(none, "all"));
  assert.ok(matchesNearbyFilter(none, "toilet"));
});

test("migration 0022 is additive and defaults every old review to false", () => {
  const sql = readFileSync(new URL("../../migrations/0022_family_and_changing_table.sql", import.meta.url), "utf8")
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .toLowerCase();
  assert.match(sql, /add column if not exists family_restroom boolean not null default false/);
  assert.match(sql, /add column if not exists changing_table boolean not null default false/);
  assert.doesNotMatch(sql, /drop |delete |truncate |update |rename /);
});
