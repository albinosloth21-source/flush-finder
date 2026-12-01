-- OPTIONAL. Not run on deploy. This UPDATES existing rows (visibility only).
-- Do not run unless you want pins that were already placed, and are still
-- pending, to become visible to everyone. Personal pins are not changed.
-- Reviews, ids, names, and coordinates are not touched.
--
-- Before running: take a database backup/snapshot.
--
--   update bathrooms
--     set visibility = 'public'
--   where source = 'user'
--     and visibility = 'pending';
--
-- Preview first:
select id, name, visibility, created_by, source
from bathrooms
where source = 'user' and visibility = 'pending';
