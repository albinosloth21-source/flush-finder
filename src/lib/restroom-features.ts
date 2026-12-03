/** Reviewer-reported extras: family restroom and baby changing table. */
export type RestroomFeature = "family" | "changing";

export const FEATURE_LABELS: Record<RestroomFeature, { short: string; long: string; empty: string }> = {
  family: {
    short: "Family restroom",
    long: "Family restrooms",
    empty: "No one has said this is a family restroom yet. Been here? Tap it when you review.",
  },
  changing: {
    short: "Changing table",
    long: "Changing tables",
    empty: "No one has reported a baby changing table yet. Been here? Tap it when you review.",
  },
};

type Reports = { familyReports?: number | null; changingTableReports?: number | null };

/** How many reviewers reported the feature (0 when unknown). */
export function featureReports(room: Reports, feature: RestroomFeature): number {
  const raw = feature === "family" ? room.familyReports : room.changingTableReports;
  return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0;
}

/** A restroom shows the tag as soon as one reviewer reports it. */
export function hasFeature(room: Reports, feature: RestroomFeature): boolean {
  return featureReports(room, feature) > 0;
}

/** "1 reviewer says changing table" / "3 reviewers say family restroom". */
export function featureSummary(count: number, feature: RestroomFeature): string {
  const n = Math.max(0, Math.round(count));
  const what = feature === "family" ? "family restroom" : "changing table";
  if (n === 0) return `No reports of a ${what} yet`;
  return n === 1 ? `1 reviewer says ${what}` : `${n} reviewers say ${what}`;
}

export function reviewHasFeature(
  review: { familyRestroom?: boolean; changingTable?: boolean },
  feature: RestroomFeature,
): boolean {
  return Boolean(feature === "family" ? review.familyRestroom : review.changingTable);
}
