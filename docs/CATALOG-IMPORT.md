# Nationwide catalog import

Restroom and “places that have restrooms” listings are built offline from
OpenStreetMap (© OpenStreetMap contributors, [ODbL](https://opendatacommons.org/licenses/odbl/))
and shipped as static tiles under `public/catalog/`. The live app does not call
Overpass when someone pans the map.

## Harvest (no production database)

From the repo root, with a cache directory (default `.cache/venues`):

```bash
node scripts/harvest-us-venues.mjs
```

This writes `public/catalog/v/*.json` and `public/catalog/v/index.json`.
Reruns reuse the cache. Existing toilet (`public/catalog/t`), gas, and grocery
tiles are left alone. Failed Overpass cells are listed in the index; rerun to
fill them.

To refresh public toilets (`amenity=toilets`):

```bash
node scripts/harvest-us-restrooms.mjs
```

## Additive database import (optional)

Tiles already show on the map without a database write. If you also want the
rows in the `bathrooms` table, use the additive importer. It only `INSERT`s
new rows. It never `UPDATE`s or `DELETE`s bathrooms or reviews, never changes
ids, and skips a candidate that matches an existing pin by id, OSM id, or
location within 32 meters (including same name).

Dry run (no writes):

```bash
node --experimental-strip-types scripts/import-catalog-additive.mjs --dry-run
```

Apply (after a backup/snapshot of the production database):

```bash
node --experimental-strip-types scripts/import-catalog-additive.mjs --apply
```

`DATABASE_URL` must already be in the environment (Render shell or a local
`.env` that is never printed or committed). The script prints counts only.

## Existing pending user pins

New public-use pins are visible to everyone immediately. Pins that were already
stored as `pending` stay as they are until you decide to run
`scripts/sql/publish-pending-user-pins.sql`. That file is an `UPDATE` and is
**not** applied on deploy.
