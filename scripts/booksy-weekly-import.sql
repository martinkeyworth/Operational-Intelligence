-- Booksy weekly import (PR F, switched on in PR G). Additive only: new tables,
-- nothing existing is altered. Apply through scripts/apply-migration.mjs after merge.
-- Rows are always 'unconfirmed'; the import never confirms a week — the site
-- manager still confirms in-app.

create table if not exists booksy_weekly_imports (
  id serial primary key,
  import_id uuid not null,
  site_id integer not null,
  week_ending date not null,
  period_from date not null,
  period_to date not null,
  business_name text,
  staff_name text not null,
  barber_id integer,
  completed_service_value_pence bigint not null check (completed_service_value_pence >= 0),
  -- Takings = Service value + Add-ons value of Completed appointments.
  completed_addons_pence bigint not null default 0 check (completed_addons_pence >= 0),
  completed_count integer not null check (completed_count >= 0),
  cancelled_count integer not null check (cancelled_count >= 0),
  no_show_count integer not null check (no_show_count >= 0),
  other_count integer not null check (other_count >= 0),
  -- Booksy's own per-staff Total row (all statuses). Reference only, never takings.
  booksy_total_row_pence bigint,
  booksy_total_row_addons_pence bigint,
  visit_minutes integer check (visit_minutes is null or visit_minutes >= 0),
  working_minutes integer check (working_minutes is null or working_minutes >= 0),
  -- Booksy Staff Occupancy % for the week, as shown on Booksy's Staff statistics page.
  occupancy_percent numeric(6, 2) check (occupancy_percent is null or (occupancy_percent >= 0 and occupancy_percent <= 1000)),
  -- Appointments carried in from an earlier file (Booksy's Sunday before this app week).
  carried_in_count integer not null default 0 check (carried_in_count >= 0),
  status text not null default 'unconfirmed' check (status = 'unconfirmed'),
  source text not null default 'manual' check (source in ('manual', 'feed')),
  source_file text,
  occupancy_source text not null check (occupancy_source in ('file', 'entered', 'feed', 'none')),
  imported_by_user_id text not null,
  imported_by_name text not null,
  imported_at timestamptz not null default now(),
  check (extract(isodow from week_ending) = 6),
  check (period_from <= period_to and period_to <= week_ending + 1)
);

create index if not exists booksy_weekly_imports_site_week on booksy_weekly_imports (site_id, week_ending);

-- Appointments dated outside the file's app week (Booksy's week is Mon–Sun, the
-- app week ends Saturday). Kept so they count in the week they belong to.
-- No client names are stored.
create table if not exists booksy_carried_appointments (
  id serial primary key,
  site_id integer not null,
  week_ending date not null check (extract(isodow from week_ending) = 6),
  appointment_date date not null,
  booking_key text not null,
  booking_id text,
  staff_name text not null,
  service text,
  status text not null check (status in ('completed', 'cancelled', 'no-show', 'other')),
  service_value_pence bigint not null check (service_value_pence >= 0),
  addons_pence bigint not null check (addons_pence >= 0),
  from_import_id uuid not null,
  from_period_from date not null,
  from_period_to date not null,
  recorded_at timestamptz not null default now(),
  unique (site_id, booking_key)
);

create index if not exists booksy_carried_site_week on booksy_carried_appointments (site_id, week_ending);

-- Every delivery to the automatic Booksy intake, kept for audit. Append-only.
create table if not exists booksy_feed_deliveries (
  id serial primary key,
  received_at timestamptz not null default now(),
  site_id integer,
  week_ending date,
  body_sha256 text not null,
  result text not null check (result in ('stored', 'duplicate', 'refused')),
  detail text,
  import_id uuid
);

create or replace function booksy_feed_deliveries_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'booksy_feed_deliveries is append-only';
end;
$$;

drop trigger if exists booksy_feed_deliveries_no_change on booksy_feed_deliveries;
create trigger booksy_feed_deliveries_no_change
  before update or delete on booksy_feed_deliveries
  for each row execute function booksy_feed_deliveries_append_only();
