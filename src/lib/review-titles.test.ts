import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BADGES, getBadge, resolveReviewerBadge } from "./badges.ts";
import { STARTER_BADGE_ID } from "./wallet-logic.ts";

describe("Reviewer titles on reviews", () => {
  it("prefers the title equipped now over the one saved on the review", () => {
    assert.equal(resolveReviewerBadge("royal-flush", "Flush Newbie")?.id, "royal-flush");
    assert.equal(resolveReviewerBadge("royal-flush", "Flush Newbie", true)?.id, "royal-flush");
  });

  it("falls back to the saved title text when nothing is equipped", () => {
    assert.equal(resolveReviewerBadge(null, "Dr. Clean")?.id, "dr-clean");
    assert.equal(resolveReviewerBadge(undefined, " dr. clean ")?.id, "dr-clean");
    assert.equal(resolveReviewerBadge(null, "Dr. Clean", true)?.id, "dr-clean");
  });

  it("shows Flush Newbie when a review still has an author but no equipped or saved title", () => {
    assert.equal(resolveReviewerBadge(null, null, true)?.id, STARTER_BADGE_ID);
    assert.equal(resolveReviewerBadge("", "", true)?.id, STARTER_BADGE_ID);
    assert.equal(resolveReviewerBadge("not-a-title", null, true)?.id, STARTER_BADGE_ID);
    assert.equal(resolveReviewerBadge(null, "Made Up Title", true)?.id, STARTER_BADGE_ID);
    assert.equal(resolveReviewerBadge(null, null, true)?.title, "Flush Newbie");
  });

  it("shows no title for deleted users or when there is no author", () => {
    assert.equal(resolveReviewerBadge(null, null), null);
    assert.equal(resolveReviewerBadge("", ""), null);
    assert.equal(resolveReviewerBadge(null, null, false), null);
    assert.equal(resolveReviewerBadge("", "", false), null);
    assert.equal(resolveReviewerBadge("not-a-title", null, false), null);
    assert.equal(resolveReviewerBadge(null, "Made Up Title", false), null);
  });

  it("every title carries a color and a banner cut for the badge", () => {
    for (const badge of BADGES) {
      const got = resolveReviewerBadge(badge.id, null);
      assert.ok(got?.tone && got.cut, badge.id);
    }
    const starter = getBadge(STARTER_BADGE_ID);
    assert.equal(starter?.title, "Flush Newbie");
    assert.ok(starter?.tone && starter.cut);
  });

  it("the public review query exposes only a has-author flag and the equipped title id, no private profile data", () => {
    const src = readFileSync(new URL("./bathrooms.ts", import.meta.url), "utf8");
    const block = src.slice(src.indexOf("const REVIEW_SELECT"), src.indexOf("const REVIEW_FROM"));
    assert.match(block, /p\.equipped_badge as reviewer_equipped_badge/);
    assert.match(block, /\(r\.user_id is not null\) as has_author/);
    assert.doesNotMatch(block, /p\.email|p\.points|p\.user_id|as user_id/);
    const mapped = src.slice(src.indexOf("function mapReview"), src.indexOf("const BATHROOM_SELECT"));
    assert.match(mapped, /hasAuthor/);
    assert.doesNotMatch(mapped, /user_id|email|points/);
  });
});
