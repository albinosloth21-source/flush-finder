#!/usr/bin/env node
/**
 * Additive catalog import into the bathrooms table.
 * Never updates or deletes existing bathrooms or reviews. Never changes ids.
 * Usage:
 *   node --experimental-strip-types scripts/import-catalog-additive.mjs --dry-run
 *   node --experimental-strip-types scripts/import-catalog-additive.mjs --apply
 * Reads DATABASE_URL from the environment. Does not print it.
 */
import { readdir, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import pg from "pg";
import { planCatalogImport, reviewsStillOnPins } from "../src/lib/catalog-import.ts";
import { unpackKind } from "../src/lib/poi-tiles.ts";

const ROOT = process.cwd();
const APPLY = process.argv.includes("--apply");
const DRY = !APPLY || process.argv.includes("--dry-run");

function log(msg) {
  console.log(`[catalog-import] ${msg}`);
}

async function readJson(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

async function loadTileRows(dir) {
  if (!existsSync(dir)) return [];
  const names = (await readdir(dir)).filter((name) => name.endsWith(".json") && name !== "index.json");
  const rows = [];
  for (const name of names) {
    const part = JSON.parse(await readFile(join(dir, name), "utf8"));
    if (Array.isArray(part)) rows.push(...part);
  }
  return rows;
}

async function loadGzipCatalog(file, kind) {
  const path = join(ROOT, "src/data", file);
  if (!existsSync(path)) return [];
  const rows = JSON.parse(gunzipSync(await readFile(path)).toString("utf8"));
  return rows.map((row) => ({
    i: row.id,
    o: row.osm || row.osmId || "",
    n: row.name,
    a: row.lat,
    g: row.lng,
    k: kind,
  }));
}

function toCandidate(row) {
  if (!row?.i || !row?.n || !Number.isFinite(row.a) || !Number.isFinite(row.g)) return null;
  const meta = unpackKind(row.k ?? "t");
  return {
    id: String(row.i),
    osmId: String(row.o || ""),
    name: String(row.n).slice(0, 120),
    lat: row.a,
    lng: row.g,
    kind: meta.kind,
    accessType: meta.accessType,
  };
}

async function loadCandidates() {
  const compact = [
    ...(await loadTileRows(join(ROOT, "public/catalog/t"))),
    ...(await loadTileRows(join(ROOT, "public/catalog/v"))),
    ...(await loadTileRows(join(ROOT, "public/catalog/c"))),
  ];
  if (compact.length === 0) {
    compact.push(
      ...(await loadGzipCatalog("us-gas-stations.json.gz", "g")),
      ...(await loadGzipCatalog("us-grocery-stores.json.gz", "y")),
    );
  }
  const out = [];
  const seen = new Set();
  for (const row of compact) {
    const candidate = toCandidate(row);
    if (!candidate || seen.has(candidate.id)) continue;
    seen.add(candidate.id);
    out.push(candidate);
  }
  return out;
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    log("DATABASE_URL is not set — nothing to import. (Value is never printed.)");
    process.exit(1);
  }
  const candidates = await loadCandidates();
  log(`loaded ${candidates.length} catalog candidates from tiles/files`);

  const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 });
  try {
    const existing = await pool.query(
      `select id, osm_id as "osmId", name, lat, lng, source from bathrooms`,
    );
    const reviews = await pool.query(
      `select id, bathroom_id as "bathroomId", rating from reviews`,
    );
    const existingPins = existing.rows.map((row) => ({
      id: row.id,
      osmId: row.osmId,
      name: row.name,
      lat: Number(row.lat),
      lng: Number(row.lng),
      source: row.source,
    }));
    const existingReviews = reviews.rows.map((row) => ({
      id: row.id,
      bathroomId: row.bathroomId,
      rating: Number(row.rating),
    }));
    const beforePinCount = existingPins.length;
    const beforeReviewCount = existingReviews.length;
    const beforeReviewIds = new Set(existingReviews.map((row) => `${row.id}:${row.bathroomId}:${row.rating}`));

    if (!reviewsStillOnPins(existingReviews, existingPins)) {
      log("ABORT: some reviews already point at a missing bathroom id. No writes.");
      process.exit(2);
    }

    const plan = planCatalogImport(existingPins, candidates, existingReviews);
    log(`existing bathrooms ${beforePinCount}, reviews ${beforeReviewCount}`);
    log(`would insert ${plan.toInsert.length}, skip ${plan.skipped.length}`);
    const skipReasons = {};
    for (const row of plan.skipped) skipReasons[row.reason] = (skipReasons[row.reason] ?? 0) + 1;
    log(`skip reasons ${JSON.stringify(skipReasons)}`);

    if (plan.unchangedPins.length !== beforePinCount || plan.unchangedReviews.length !== beforeReviewCount) {
      log("ABORT: planner did not preserve existing pin or review counts. No writes.");
      process.exit(2);
    }
    if (!reviewsStillOnPins(plan.unchangedReviews, plan.unchangedPins)) {
      log("ABORT: planner would detach reviews. No writes.");
      process.exit(2);
    }

    if (DRY) {
      log("dry run — no database writes");
      return;
    }

    log("applying INSERT ... ON CONFLICT DO NOTHING in chunks");
    const chunk = 80;
    let inserted = 0;
    for (let i = 0; i < plan.toInsert.length; i += chunk) {
      const slice = plan.toInsert.slice(i, i + chunk);
      const params = [];
      const tuples = slice.map((row, idx) => {
        const o = idx * 10;
        params.push(
          row.id,
          row.osmId || null,
          row.name,
          row.lat,
          row.lng,
          row.accessType,
          "osm",
          row.kind,
          "public",
          null,
        );
        return `($${o + 1},$${o + 2},$${o + 3},$${o + 4},$${o + 5},$${o + 6},$${o + 7},$${o + 8},$${o + 9},$${o + 10})`;
      });
      const result = await pool.query(
        `insert into bathrooms (id, osm_id, name, lat, lng, access_type, source, kind, visibility, created_by)
         values ${tuples.join(",")}
         on conflict do nothing`,
        params,
      );
      inserted += result.rowCount ?? 0;
    }

    const afterPins = await pool.query(`select id from bathrooms`);
    const afterReviews = await pool.query(
      `select id, bathroom_id as "bathroomId", rating from reviews`,
    );
    const afterReviewKeys = new Set(
      afterReviews.rows.map((row) => `${row.id}:${row.bathroomId}:${row.rating}`),
    );
    const lostReviews = [...beforeReviewIds].filter((key) => !afterReviewKeys.has(key));
    if (lostReviews.length) {
      log(`ERROR after import: ${lostReviews.length} review fingerprints missing. Investigate before more writes.`);
      process.exit(3);
    }
    if (afterReviews.rows.length !== beforeReviewCount) {
      log("ERROR after import: review count changed.");
      process.exit(3);
    }
    log(`done — inserted ${inserted} new bathrooms (requested ${plan.toInsert.length})`);
    log(`bathrooms now ${afterPins.rows.length} (was ${beforePinCount}); reviews unchanged at ${beforeReviewCount}`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("[catalog-import] failed:", err?.message || err);
  process.exit(1);
});
