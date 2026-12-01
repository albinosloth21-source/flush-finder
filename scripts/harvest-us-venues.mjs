#!/usr/bin/env node
/**
 * Harvest US places that typically have restrooms from OpenStreetMap (ODbL).
 * Writes public/catalog/v/<lat>_<lng>.json (5-degree cells) and index.json.
 * Caches Overpass replies in .cache/venues. Reruns skip cached cells.
 *
 *   node scripts/harvest-us-venues.mjs
 *
 * Does not write to any database. Does not touch public/catalog/t or gas/grocery.
 */
import { mkdir, readFile, writeFile, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const ROOT = process.cwd();
const CACHE = process.env.VENUE_CACHE || join(ROOT, ".cache/venues");
const OUT = join(ROOT, "public/catalog/v");
export const V_TILE_DEG = 5;

const ENDPOINTS = [
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.openstreetmap.fr/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];

const CATEGORIES = [
  {
    key: "library",
    k: "l",
    query: (bb) => `nwr["amenity"="library"]["name"](${bb});`,
  },
  {
    key: "civic",
    k: "c",
    query: (bb) => `nwr["amenity"~"^(townhall|community_centre|courthouse)$"]["name"](${bb});`,
  },
  {
    key: "transit",
    k: "x",
    query: (bb) =>
      `nwr["railway"="station"]["name"](${bb});nwr["amenity"="bus_station"]["name"](${bb});nwr["amenity"="ferry_terminal"]["name"](${bb});nwr["public_transport"="station"]["name"](${bb});`,
  },
  {
    key: "rest_area",
    k: "r",
    query: (bb) => `nwr["highway"~"^(rest_area|services)$"](${bb});`,
  },
  {
    key: "museum",
    k: "m",
    query: (bb) =>
      `nwr["tourism"="museum"]["name"](${bb});nwr["information"="visitor_centre"]["name"](${bb});nwr["tourism"="information"]["information"="visitor_centre"]["name"](${bb});`,
  },
  {
    key: "food",
    k: "f",
    query: (bb) => `nwr["amenity"~"^(fast_food|restaurant|cafe|food_court)$"]["name"](${bb});`,
  },
  {
    key: "hotel",
    k: "h",
    query: (bb) => `nwr["tourism"~"^(hotel|motel)$"]["name"](${bb});`,
  },
];

function grid() {
  const list = [];
  for (let lat = 24; lat < 50; lat += 3) for (let lng = -125; lng < -66; lng += 4) list.push([lat, lng, lat + 3, lng + 4]);
  for (let lng = -180; lng < -129; lng += 10) list.push([51, lng, 72, lng + 10]);
  list.push([18.8, -160.5, 22.4, -154.7]);
  list.push([17.8, -67.4, 18.6, -64.5]);
  return list;
}

function activeCategories() {
  const only = process.env.VENUE_ONLY?.split(",").filter(Boolean);
  if (!only?.length) return CATEGORIES;
  return CATEGORIES.filter((c) => only.includes(c.k) || only.includes(c.key));
}

function cellQuery(bb) {
  return `[out:json][timeout:180][maxsize:1073741824];(${activeCategories().map((c) => c.query(bb)).join("")});out center tags;`;
}

async function overpass(query, tries = 3) {
  for (let attempt = 0; attempt < tries; attempt += 1) {
    for (const url of ENDPOINTS) {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent": "FlushFinder/1.0 venue harvest",
          },
          body: `data=${encodeURIComponent(query)}`,
          signal: AbortSignal.timeout(200_000),
        });
        if (!res.ok) {
          console.log(`  ${url} HTTP ${res.status}`);
          continue;
        }
        const json = await res.json();
        if (json.remark && /error|timed out|runtime/i.test(json.remark)) {
          console.log(`  ${url} ${String(json.remark).slice(0, 120)}`);
          continue;
        }
        return json.elements ?? [];
      } catch {
        /* next endpoint */
      }
    }
    await new Promise((r) => setTimeout(r, Math.min(120_000, 10_000 * 2 ** attempt)));
  }
  return null;
}

function kindOf(tags) {
  const amenity = (tags.amenity ?? "").toLowerCase();
  const tourism = (tags.tourism ?? "").toLowerCase();
  const highway = (tags.highway ?? "").toLowerCase();
  const railway = (tags.railway ?? "").toLowerCase();
  const info = (tags.information ?? "").toLowerCase();
  const pt = (tags.public_transport ?? "").toLowerCase();
  if (amenity === "library") return "l";
  if (["townhall", "community_centre", "courthouse"].includes(amenity)) return "c";
  if (amenity === "bus_station" || amenity === "ferry_terminal" || railway === "station" || pt === "station") return "x";
  if (highway === "rest_area" || highway === "services") return "r";
  if (tourism === "museum" || info === "visitor_centre") return "m";
  if (["fast_food", "restaurant", "cafe", "food_court"].includes(amenity)) return "f";
  if (tourism === "hotel" || tourism === "motel") return "h";
  return null;
}

function defaultName(k, tags) {
  const named = tags.name || tags["name:en"] || tags.brand || tags.operator;
  if (named) return String(named).slice(0, 80);
  if (k === "r") return "Highway rest area";
  return null;
}

function tileOf(lat, lng) {
  return `${Math.floor(lat / V_TILE_DEG) * V_TILE_DEG}_${Math.floor(lng / V_TILE_DEG) * V_TILE_DEG}`;
}

function meters(a, b) {
  const p = Math.PI / 180;
  const x = (b[1] - a[1]) * p * Math.cos(((a[0] + b[0]) / 2) * p);
  const y = (b[0] - a[0]) * p;
  return 6371000 * Math.hypot(x, y);
}

async function existingPins() {
  const pins = [];
  for (const [file, kind] of [
    ["us-gas-stations.json.gz", "g"],
    ["us-grocery-stores.json.gz", "y"],
  ]) {
    try {
      const rows = JSON.parse(gunzipSync(await readFile(join(ROOT, "src/data", file))).toString("utf8"));
      for (const r of rows) pins.push([r.lat, r.lng, kind]);
    } catch {
      /* optional */
    }
  }
  const toilets = join(ROOT, "public/catalog/t");
  if (existsSync(toilets)) {
    for (const name of await readdir(toilets)) {
      if (!name.endsWith(".json") || name === "index.json") continue;
      try {
        const rows = JSON.parse(await readFile(join(toilets, name), "utf8"));
        for (const r of rows) pins.push([r.a, r.g, "t"]);
      } catch {
        /* skip bad tile */
      }
    }
  }
  return pins;
}

const COUNTRIES_URL = "https://raw.githubusercontent.com/datasets/geo-countries/master/data/countries.geojson";
function inPoly(pt, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ay, ax] = poly[i];
    const [by, bx] = poly[j];
    if (ay > pt[0] !== by > pt[0] && pt[1] < ((bx - ax) * (pt[0] - ay)) / (by - ay) + ax) c = !c;
  }
  return c;
}
async function countryPolygons() {
  const file = join(ROOT, ".cache/countries.geojson");
  if (!existsSync(file)) {
    await mkdir(join(ROOT, ".cache"), { recursive: true });
    const res = await fetch(COUNTRIES_URL);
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

const COUNTRIES = await countryPolygons();
function isForeign(pt) {
  for (const p of COUNTRIES) {
    if (pt[0] < p.box[0] || pt[0] > p.box[2] || pt[1] < p.box[1] || pt[1] > p.box[3]) continue;
    if (inPoly(pt, p.ring)) return !p.us;
  }
  return false;
}

async function fetchCell(s, w, n, e, depth) {
  const els = await overpass(cellQuery(`${s},${w},${n},${e}`), depth === 0 ? 2 : 4);
  if (els || depth >= 2) return els;
  const mLat = (s + n) / 2;
  const mLng = (w + e) / 2;
  const seen = new Map();
  for (const [a, b, c, d] of [
    [s, w, mLat, mLng],
    [s, mLng, mLat, e],
    [mLat, w, n, mLng],
    [mLat, mLng, n, e],
  ]) {
    const part = await fetchCell(a, b, c, d, depth + 1);
    if (!part) return null;
    for (const el of part) seen.set(`${el.type}/${el.id}`, el);
  }
  return [...seen.values()];
}

const stats = { fetched: 0, excluded: {}, failedCells: [] };
const bump = (k) => (stats.excluded[k] = (stats.excluded[k] ?? 0) + 1);
const only = process.env.VENUE_ONLY?.split(",").filter(Boolean);

await mkdir(CACHE, { recursive: true });
const cells = grid();
const kept = new Map();
let n = 0;
for (const [s, w, nn, e] of cells) {
  n += 1;
  const file = join(CACHE, `${s}_${w}.json`);
  let els = existsSync(file) ? JSON.parse(await readFile(file, "utf8")) : null;
  if (!els) {
    els = await fetchCell(s, w, nn, e, 0);
    if (!els) {
      stats.failedCells.push(`${s}_${w}`);
      console.log(`cell ${n}/${cells.length} ${s},${w} FAILED`);
      continue;
    }
    await writeFile(file, JSON.stringify(els));
  }
  for (const el of els) {
    const t = el.tags ?? {};
    const k = kindOf(t);
    if (!k) continue;
    if (only && !only.includes(k)) continue;
    const lat = el.lat ?? el.center?.lat;
    const lng = el.lon ?? el.center?.lon;
    if (lat == null || lng == null || lat < s || lat >= nn || lng < w || lng >= e) continue;
    if (isForeign([lat, lng])) continue;
    stats.fetched += 1;
    const name = defaultName(k, t);
    if (!name) {
      bump("unnamed");
      continue;
    }
    const id = `osm:${el.type}:${el.id}`;
    if (kept.has(id)) continue;
    kept.set(id, {
      i: id,
      o: `${el.type}/${el.id}`,
      n: name,
      a: Math.round(lat * 1e6) / 1e6,
      g: Math.round(lng * 1e6) / 1e6,
      k,
    });
  }
  console.log(`cell ${n}/${cells.length} ${s},${w} kept ${kept.size}`);
}

const bucket = (lat, lng) => `${Math.round(lat * 500)}_${Math.round(lng * 500)}`;
function index(points) {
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

const existing = index(await existingPins());
const placed = new Map();
const final = [];
let deduped = 0;
let nearExisting = 0;
for (const r of kept.values()) {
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
  final.push(r);
}
stats.deduped = deduped;
stats.nearExisting = nearExisting;

await mkdir(OUT, { recursive: true });
for (const f of await readdir(OUT).catch(() => [])) {
  if (/^-?\d+_-?\d+\.json$/.test(f)) await writeFile(join(OUT, f), "[]");
}
const tiles = new Map();
for (const r of final) {
  const k = tileOf(r.a, r.g);
  (tiles.get(k) ?? tiles.set(k, []).get(k)).push(r);
}
for (const [k, list] of tiles) {
  list.sort((a, b) => a.a - b.a || a.g - b.g);
  await writeFile(join(OUT, `${k}.json`), JSON.stringify(list));
}
const byKind = {};
for (const r of final) byKind[r.k] = (byKind[r.k] ?? 0) + 1;
const index_ = {
  tile: V_TILE_DEG,
  files: tiles.size,
  pois: final.length,
  keys: [...tiles.keys()].sort(),
  kinds: byKind,
  stats: { ...stats, added: final.length },
  source:
    "OpenStreetMap contributors (ODbL): libraries, civic buildings, transit stations, highway rest areas, museums/visitor centres, restaurants/fast food, hotels/motels",
  harvested: new Date().toISOString().slice(0, 10),
};
await writeFile(join(OUT, "index.json"), JSON.stringify(index_, null, 1));
console.log(JSON.stringify(index_.stats), "kinds", byKind, "files", tiles.size);
if (stats.failedCells.length) process.exit(1);
