#!/usr/bin/env node
/**
 * Build catalog tiles from a local US OpenStreetMap PBF (ODbL).
 *
 * Preferred nationwide path: one Geofabrik extract, cached locally, no Overpass.
 *
 *   # download once (do not repeat if the file is already cached):
 *   mkdir -p /workspace/ff-osm-cache
 *   wget -c -U 'FlushFinder/1.0 (catalog harvest)' \
 *     -O /workspace/ff-osm-cache/us-latest.osm.pbf \
 *     https://download.geofabrik.de/north-america/us-latest.osm.pbf
 *
 *   OSM_PBF=/workspace/ff-osm-cache/us-latest.osm.pbf node --experimental-strip-types scripts/harvest-from-pbf.mjs
 *
 * Writes/merges:
 *   public/catalog/v  (venues, 1-degree tiles) — libraries, civic, transit,
 *                     rest areas, museums/visitor centres, food, hotels
 *   public/catalog/t  (toilets, 5-degree tiles) — additive: keeps existing
 *                     rows, adds new amenity=toilets and parks with toilets=*
 *
 * Does not write to any database. Does not touch gas/grocery tiles.
 */
import { spawn } from "node:child_process";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, readFile, writeFile, readdir } from "node:fs/promises";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { pathToFileURL } from "node:url";

const ROOT = process.cwd();
const PBF = process.env.OSM_PBF || "/workspace/ff-osm-cache/us-latest.osm.pbf";
const WORK = process.env.OSM_WORK || "/workspace/ff-osm-cache";
const V_OUT = join(ROOT, "public/catalog/v");
const T_OUT = join(ROOT, "public/catalog/t");
const V_TILE_DEG = 1;
const T_TILE_DEG = 5;
const SKIP_OSMIUM = process.env.SKIP_OSMIUM === "1";

const kindsUrl = pathToFileURL(join(ROOT, "src/lib/osm-venue-kinds.ts")).href;
const { kindOf, exclusionReason, defaultName, OSMIUM_FILTERS, tagsOf } = await import(kindsUrl);

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: "inherit", ...opts });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} ${args.join(" ")} exited ${code}`));
    });
  });
}

function tileOf(lat, lng, deg) {
  return `${Math.floor(lat / deg) * deg}_${Math.floor(lng / deg) * deg}`;
}

function meters(a, b) {
  const p = Math.PI / 180;
  const x = (b[1] - a[1]) * p * Math.cos(((a[0] + b[0]) / 2) * p);
  const y = (b[0] - a[0]) * p;
  return 6371000 * Math.hypot(x, y);
}

function centroid(geom) {
  if (!geom) return null;
  if (geom.type === "Point" && Array.isArray(geom.coordinates)) {
    const [lng, lat] = geom.coordinates;
    return [lat, lng];
  }
  const rings =
    geom.type === "Polygon"
      ? [geom.coordinates?.[0]]
      : geom.type === "MultiPolygon"
        ? (geom.coordinates ?? []).map((p) => p[0])
        : geom.type === "LineString"
          ? [geom.coordinates]
          : geom.type === "MultiLineString"
            ? geom.coordinates
            : null;
  if (!rings) return null;
  let lat = 0, lng = 0, n = 0;
  for (const ring of rings) {
    if (!ring?.length) continue;
    const end = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.length - 1 : ring.length;
    for (let i = 0; i < end; i += 1) {
      lng += ring[i][0];
      lat += ring[i][1];
      n += 1;
    }
  }
  if (!n) return null;
  return [lat / n, lng / n];
}

function osmTypeId(feature) {
  const props = feature.properties ?? {};
  const osmId = props["@id"] || props.id || feature.id;
  if (typeof osmId === "string" && osmId.includes("/")) {
    const [type, id] = osmId.split("/");
    return { type, id };
  }
  if (typeof feature.id === "string" && feature.id.includes("/")) {
    const [type, id] = feature.id.split("/");
    return { type, id };
  }
  const typ = props["@type"] || props.type || "node";
  const id = String(props["@osm_id"] ?? props.osm_id ?? osmId ?? "");
  return { type: typ, id };
}

async function countryPolygons() {
  const file = join(WORK, "countries.geojson");
  if (!existsSync(file)) {
    await mkdir(WORK, { recursive: true });
    const res = await fetch("https://raw.githubusercontent.com/datasets/geo-countries/master/data/countries.geojson");
    if (!res.ok) throw new Error(`countries.geojson HTTP ${res.status}`);
    await writeFile(file, Buffer.from(await res.arrayBuffer()));
  }
  const geo = JSON.parse(await readFile(file, "utf8"));
  const polys = [];
  for (const f of geo.features) {
    const iso = f.properties["ISO3166-1-Alpha-3"];
    if (!["USA", "PRI", "VIR", "CAN", "MEX", "BHS", "CUB", "RUS"].includes(iso)) continue;
    const us = ["USA", "PRI", "VIR"].includes(iso);
    const parts = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const part of parts) {
      const ring = part[0].map(([x, y]) => [y, x]);
      const ys = ring.map((v) => v[0]);
      const xs = ring.map((v) => v[1]);
      polys.push({ us, ring, box: [Math.min(...ys), Math.min(...xs), Math.max(...ys), Math.max(...xs)] });
    }
  }
  return polys;
}

function inPoly(pt, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ay, ax] = poly[i];
    const [by, bx] = poly[j];
    if (ay > pt[0] !== by > pt[0] && pt[1] < ((bx - ax) * (pt[0] - ay)) / (by - ay) + ax) c = !c;
  }
  return c;
}

function isForeign(pt, polys) {
  for (const p of polys) {
    if (pt[0] < p.box[0] || pt[0] > p.box[2] || pt[1] < p.box[1] || pt[1] > p.box[3]) continue;
    if (inPoly(pt, p.ring)) return !p.us;
  }
  return false;
}

async function existingPins() {
  const pins = [];
  for (const file of ["us-gas-stations.json.gz", "us-grocery-stores.json.gz"]) {
    try {
      const rows = JSON.parse(gunzipSync(await readFile(join(ROOT, "src/data", file))).toString("utf8"));
      for (const r of rows) pins.push([r.lat, r.lng]);
    } catch {
      /* optional */
    }
  }
  if (existsSync(T_OUT)) {
    for (const name of await readdir(T_OUT)) {
      if (!name.endsWith(".json") || name === "index.json") continue;
      try {
        const rows = JSON.parse(await readFile(join(T_OUT, name), "utf8"));
        for (const r of rows) pins.push([r.a, r.g]);
      } catch {
        /* skip */
      }
    }
  }
  return pins;
}

async function loadExistingToilets() {
  const kept = new Map();
  if (!existsSync(T_OUT)) return kept;
  for (const name of await readdir(T_OUT)) {
    if (!name.endsWith(".json") || name === "index.json") continue;
    try {
      const rows = JSON.parse(await readFile(join(T_OUT, name), "utf8"));
      for (const r of rows) if (r?.i) kept.set(r.i, r);
    } catch {
      /* skip */
    }
  }
  return kept;
}

const bucket = (lat, lng) => `${Math.round(lat * 500)}_${Math.round(lng * 500)}`;
function indexPoints(points) {
  const m = new Map();
  for (const p of points) {
    const k = bucket(p[0], p[1]);
    (m.get(k) ?? m.set(k, []).get(k)).push(p);
  }
  return m;
}
function anyNear(m, pt, r) {
  const by = Math.round(pt[0] * 500);
  const bx = Math.round(pt[1] * 500);
  for (let dy = -1; dy <= 1; dy += 1)
    for (let dx = -1; dx <= 1; dx += 1) {
      for (const q of m.get(`${by + dy}_${bx + dx}`) ?? []) if (meters(pt, q) < r) return true;
    }
  return false;
}

async function ensureExtract() {
  if (SKIP_OSMIUM) return join(WORK, "venues.geojsonseq");
  if (!existsSync(PBF)) throw new Error(`Missing OSM PBF at ${PBF}. Download the Geofabrik US extract once and set OSM_PBF.`);
  await mkdir(WORK, { recursive: true });
  const match = join(WORK, "venues-match.osm.pbf");
  const complete = join(WORK, "venues-complete.osm.pbf");
  const located = join(WORK, "venues-located.osm.pbf");
  const geojson = join(WORK, "venues.geojsonseq");
  if (!existsSync(match)) {
    console.log("osmium tags-filter");
    await run("osmium", ["tags-filter", "--overwrite", "-o", match, PBF, ...OSMIUM_FILTERS]);
  } else console.log("reuse", match);
  if (!existsSync(complete)) {
    console.log("osmium getid --add-referenced (reads the US extract once more)");
    await run("osmium", ["getid", "--overwrite", "--add-referenced", "--id-osm-file", match, "-o", complete, PBF]);
  } else console.log("reuse", complete);
  if (!existsSync(located)) {
    console.log("osmium add-locations-to-ways");
    await run("osmium", ["add-locations-to-ways", "--ignore-missing-nodes", "--overwrite", "-o", located, complete]);
  } else console.log("reuse", located);
  if (!existsSync(geojson)) {
    console.log("osmium export geojsonseq");
    await run("osmium", ["export", "--overwrite", "-a", "type,id", "-f", "geojsonseq", "-o", geojson, located]);
  } else console.log("reuse", geojson);
  return geojson;
}

async function writeTiles(dir, deg, rows, extra) {
  await mkdir(dir, { recursive: true });
  const tiles = new Map();
  for (const r of rows) {
    const k = tileOf(r.a, r.g, deg);
    (tiles.get(k) ?? tiles.set(k, []).get(k)).push(r);
  }
  const existingFiles = existsSync(dir) ? await readdir(dir) : [];
  for (const f of existingFiles) {
    if (/^-?\d+_-?\d+\.json$/.test(f) && !tiles.has(f.replace(/\.json$/, ""))) {
      await writeFile(join(dir, f), "[]");
    }
  }
  for (const [k, list] of tiles) {
    list.sort((a, b) => a.a - b.a || a.g - b.g);
    await writeFile(join(dir, `${k}.json`), JSON.stringify(list));
  }
  const byKind = {};
  for (const r of rows) byKind[r.k] = (byKind[r.k] ?? 0) + 1;
  const index = {
    tile: deg,
    files: tiles.size,
    pois: rows.length,
    keys: [...tiles.keys()].sort(),
    kinds: byKind,
    ...extra,
  };
  await writeFile(join(dir, "index.json"), JSON.stringify(index, null, 1));
  return index;
}

const geojson = await ensureExtract();
const polys = await countryPolygons();
const stats = { fetched: 0, excluded: {}, foreign: 0, unnamed: 0, noGeom: 0 };
const bump = (k) => (stats.excluded[k] = (stats.excluded[k] ?? 0) + 1);
const venues = new Map();
const toiletsNew = new Map();
const existingToilets = await loadExistingToilets();
const existingToiletIds = new Set(existingToilets.keys());

const rl = createInterface({ input: createReadStream(geojson), crlfDelay: Infinity });
for await (const line of rl) {
  if (!line) continue;
  let feature;
  try {
    feature = JSON.parse(line.replace(/^\x1e/, ""));
  } catch {
    continue;
  }
  const tags = tagsOf(feature.properties);
  const k = kindOf(tags);
  if (!k) continue;
  const pt = centroid(feature.geometry);
  if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) {
    stats.noGeom += 1;
    continue;
  }
  if (isForeign(pt, polys)) {
    stats.foreign += 1;
    continue;
  }
  stats.fetched += 1;
  const reason = exclusionReason(k, tags);
  if (reason) {
    bump(reason);
    continue;
  }
  const name = defaultName(k, tags);
  if (!name) {
    stats.unnamed += 1;
    continue;
  }
  const { type, id } = osmTypeId(feature);
  if (!id) continue;
  const rec = {
    i: `osm:${type}:${id}`,
    o: `${type}/${id}`,
    n: name,
    a: Math.round(pt[0] * 1e6) / 1e6,
    g: Math.round(pt[1] * 1e6) / 1e6,
    k,
  };
  if (k === "t") {
    if (existingToiletIds.has(rec.i) || toiletsNew.has(rec.i)) continue;
    toiletsNew.set(rec.i, rec);
  } else if (!venues.has(rec.i)) {
    venues.set(rec.i, rec);
  }
}

const existing = indexPoints(await existingPins());
const placed = new Map();
const venueFinal = [];
let deduped = 0;
let nearExisting = 0;
for (const r of venues.values()) {
  const pt = [r.a, r.g];
  if (anyNear(placed, pt, 15)) {
    deduped += 1;
    continue;
  }
  if (anyNear(existing, pt, 32)) {
    nearExisting += 1;
    continue;
  }
  const k = bucket(r.a, r.g);
  (placed.get(k) ?? placed.set(k, []).get(k)).push(pt);
  venueFinal.push(r);
}

const toiletPlaced = new Map();
const toiletKeep = [...existingToilets.values()];
for (const r of toiletKeep) {
  const k = bucket(r.a, r.g);
  (toiletPlaced.get(k) ?? toiletPlaced.set(k, []).get(k)).push([r.a, r.g]);
}
const toiletAdded = [];
const toiletRows = [...toiletsNew.values()].sort((a, b) => Number(b.n !== "Public restroom") - Number(a.n !== "Public restroom"));
let toiletDeduped = 0;
let toiletNear = 0;
for (const r of toiletRows) {
  const pt = [r.a, r.g];
  if (anyNear(toiletPlaced, pt, 15) || anyNear(placed, pt, 15)) {
    toiletDeduped += 1;
    continue;
  }
  if (anyNear(existing, pt, 32)) {
    toiletNear += 1;
    continue;
  }
  const k = bucket(r.a, r.g);
  (toiletPlaced.get(k) ?? toiletPlaced.set(k, []).get(k)).push(pt);
  toiletAdded.push(r);
  toiletKeep.push(r);
}

const harvested = new Date().toISOString().slice(0, 10);
const vIndex = await writeTiles(V_OUT, V_TILE_DEG, venueFinal, {
  stats: { ...stats, deduped, nearExisting, added: venueFinal.length },
  source:
    "OpenStreetMap contributors (ODbL) via Geofabrik US extract: libraries, civic buildings, transit stations, highway rest areas, museums/visitor centres, restaurants/fast food, hotels/motels",
  harvested,
});
const tIndex = await writeTiles(T_OUT, T_TILE_DEG, toiletKeep, {
  stats: {
    ...stats,
    preexisting: existingToilets.size,
    newCandidates: toiletsNew.size,
    deduped: toiletDeduped,
    nearExisting: toiletNear,
    added: toiletAdded.length,
    total: toiletKeep.length,
  },
  source: "OpenStreetMap contributors (ODbL), amenity=toilets and parks/venues with toilets=yes, merged additively",
  harvested,
});

console.log(JSON.stringify({ venues: vIndex.stats, venueKinds: vIndex.kinds, venueFiles: vIndex.files, toilets: tIndex.stats, toiletFiles: tIndex.files }, null, 2));
