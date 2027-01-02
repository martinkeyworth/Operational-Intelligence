-- Weekly close source figures (Academy: LTZ apprentices on the VLE + Training Classroom learners).
--
-- New tables only. Additive, no changes to existing data. Apply with
--   node scripts/apply-migration.mjs scripts/close-feed-intake.sql [--apply]
-- after its PR is merged.
--
-- close_feed_values:     one row per week ending. NULL = not received; 0 is a
--                        received, complete value. The intake never overwrites a
--                        field the line owner has already completed by hand.
-- close_feed_deliveries: append-only log of every accepted post.
begin;

create table if not exists close_feed_values (
  week_ending date primary key check (extract(dow from week_ending) = 6),
  academy_vle_apprentices integer check (academy_vle_apprentices >= 0),
  academy_received_at timestamptz,
  training_learners integer check (training_learners >= 0),
  training_received_at timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists close_feed_deliveries (
  id serial primary key,
  week_ending date not null,
  received_at timestamptz not null default now(),
  body_sha256 text not null check (body_sha256 ~ '^[0-9a-f]{64}$'),
  raw jsonb not null,
  filled text[] not null default '{}',
  kept_manual text[] not null default '{}'
);
create index if not exists close_feed_deliveries_week_idx on close_feed_deliveries (week_ending);

create or replace function close_feed_deliveries_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'close_feed_deliveries is append-only';
end $$;

drop trigger if exists close_feed_deliveries_no_change on close_feed_deliveries;
create trigger close_feed_deliveries_no_change before update or delete on close_feed_deliveries
  for each row execute function close_feed_deliveries_append_only();

commit;
