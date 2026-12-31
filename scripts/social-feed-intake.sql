-- LTZ daily social feed intake + required social cadence.
--
-- New tables only. Additive, no changes to existing data. Apply with
--   node scripts/apply-migration.mjs scripts/social-feed-intake.sql [--apply]
-- after its PR is merged.
--
-- social_feed_snapshots: one row per crawl date, the raw snapshot JSON as sent.
-- social_feed_rows:      normalised rows per account / page / Google profile /
--                        review listing for that date.
-- Both are append-only: a re-send for a date already held is skipped by the
-- intake (on conflict do nothing) and the triggers refuse any update/delete.
--
-- social_cadence_targets: required weekly minimum per brand x platform x content
-- type, editable in the app by the Marketing lead (Mario) and owners. Seeded
-- from the weekly posting targets the app already holds in the `kpis` table
-- (mkt_posts_* = 21/week, trn_posts_* = 7/week); rows with no existing in-app
-- target are seeded blank. Re-running inserts nothing new.
begin;

create table if not exists social_feed_snapshots (
  id serial primary key,
  snapshot_date date not null unique,
  received_at timestamptz not null default now(),
  body_sha256 text not null check (body_sha256 ~ '^[0-9a-f]{64}$'),
  raw jsonb not null,
  row_count integer not null check (row_count >= 0)
);

create table if not exists social_feed_rows (
  id serial primary key,
  snapshot_id integer not null references social_feed_snapshots(id),
  snapshot_date date not null,
  kind text not null check (kind in ('instagram', 'threads', 'facebook', 'google-profile', 'google-reviews', 'loop')),
  ref text not null check (char_length(ref) between 1 and 300),
  label text not null,
  url text,
  followers integer,
  following integer,
  post_count_total integer,
  new_post_count integer,
  followers_delta integer,
  posts jsonb not null default '[]'::jsonb,
  extra jsonb not null default '{}'::jsonb,
  constraint social_feed_rows_one_per_day unique (snapshot_date, kind, ref)
);

create index if not exists social_feed_rows_date on social_feed_rows (snapshot_date);

create or replace function social_feed_append_only() returns trigger language plpgsql as $$
begin
  raise exception '% rows are append-only (never updated or deleted)', tg_table_name;
end $$;

drop trigger if exists social_feed_snapshots_append_only on social_feed_snapshots;
create trigger social_feed_snapshots_append_only before update or delete on social_feed_snapshots
  for each row execute function social_feed_append_only();
drop trigger if exists social_feed_rows_append_only on social_feed_rows;
create trigger social_feed_rows_append_only before update or delete on social_feed_rows
  for each row execute function social_feed_append_only();

create table if not exists social_cadence_targets (
  id serial primary key,
  brand text not null check (brand in ('chesterfield', 'woodseats', 'academy', 'faf', 'group')),
  content_type text not null check (content_type in ('ig_grid', 'ig_reel', 'ig_stories', 'fb_post', 'google_post')),
  platform text not null check (platform in ('instagram', 'facebook', 'google')),
  weekly_minimum integer check (weekly_minimum is null or weekly_minimum between 0 and 500),
  seeded_from text,
  updated_at timestamptz not null default now(),
  updated_by text,
  constraint social_cadence_targets_one unique (brand, content_type),
  constraint social_cadence_no_woodseats_instagram check (not (brand = 'woodseats' and platform = 'instagram')),
  constraint social_cadence_no_faf_google check (not (brand = 'faf' and platform = 'google'))
);

insert into social_cadence_targets (brand, content_type, platform, weekly_minimum, seeded_from, updated_by)
select v.brand, v.content_type, v.platform, round(k.green_threshold)::int, v.kpi_code, 'seed: kpis table'
from (values
  ('chesterfield', 'ig_grid', 'instagram', 'mkt_posts_instagram'),
  ('chesterfield', 'ig_reel', 'instagram', null),
  ('chesterfield', 'ig_stories', 'instagram', null),
  ('chesterfield', 'fb_post', 'facebook', 'mkt_posts_facebook'),
  ('chesterfield', 'google_post', 'google', 'mkt_posts_google'),
  ('woodseats', 'fb_post', 'facebook', 'mkt_posts_facebook'),
  ('woodseats', 'google_post', 'google', 'mkt_posts_google'),
  ('academy', 'ig_grid', 'instagram', 'trn_posts_instagram'),
  ('academy', 'ig_reel', 'instagram', null),
  ('academy', 'ig_stories', 'instagram', null),
  ('academy', 'fb_post', 'facebook', 'trn_posts_facebook'),
  ('academy', 'google_post', 'google', 'trn_posts_google'),
  ('faf', 'ig_grid', 'instagram', 'mkt_posts_instagram'),
  ('faf', 'ig_reel', 'instagram', null),
  ('faf', 'ig_stories', 'instagram', null),
  ('faf', 'fb_post', 'facebook', null),
  ('group', 'ig_grid', 'instagram', null),
  ('group', 'ig_reel', 'instagram', null),
  ('group', 'ig_stories', 'instagram', null),
  ('group', 'fb_post', 'facebook', null),
  ('group', 'google_post', 'google', null)
) as v(brand, content_type, platform, kpi_code)
left join kpis k on k.code = v.kpi_code
on conflict (brand, content_type) do nothing;

commit;
