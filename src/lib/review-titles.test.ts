import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BADGES, resolveReviewerBadge } from "./badges.ts";

describe("Reviewer titles on reviews", () => {
  it("prefers the title equipped now over the one saved on the review", () => {
    assert.equal(resolveReviewerBadge("royal-flush", "Flush Newbie")?.id, "royal-flush");
  });

  it("falls back to the saved title text when nothing is equipped", () => {
    assert.equal(resolveReviewerBadge(null, "Dr. Clean")?.id, "dr-clean");
    assert.equal(resolveReviewerBadge(undefined, " dr. clean ")?.id, "dr-clean");
  });

  it("shows no title when there is none, or it is unknown", () => {
    assert.equal(resolveReviewerBadge(null, null), null);
    assert.equal(resolveReviewerBadge("", ""), null);
    assert.equal(resolveReviewerBadge("not-a-title", null), null);
    assert.equal(resolveReviewerBadge(null, "Made Up Title"), null);
  });

  it("every title carries a color and a banner cut for the badge", () => {
    for (const badge of BADGES) {
      const got = resolveReviewerBadge(badge.id, null);
      assert.ok(got?.tone && got.cut, badge.id);
    }
  });

  it("the public review query exposes only the equipped title id, no private profile data", () => {
    const src = readFileSync(new URL("./bathrooms.ts", import.meta.url), "utf8");
    const block = src.slice(src.indexOf("const REVIEW_SELECT"), src.indexOf("const REVIEW_FROM"));
    assert.match(block, /p\.equipped_badge as reviewer_equipped_badge/);
    assert.doesNotMatch(block, /r\.user_id|p\.email|p\.points|p\.user_id/);
    const mapped = src.slice(src.indexOf("function mapReview"), src.indexOf("const BATHROOM_SELECT"));
    assert.doesNotMatch(mapped, /user_id|email|points/);
  });
});
