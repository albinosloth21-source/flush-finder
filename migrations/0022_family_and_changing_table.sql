-- Reviewers can mark a restroom as a family restroom and/or as having a baby
-- changing table. Additive only: two boolean columns, false for every existing
-- review, so old reviews keep working and nothing is counted until someone
-- reports it. Safe to re-run.
alter table reviews add column if not exists family_restroom boolean not null default false;
alter table reviews add column if not exists changing_table boolean not null default false;
