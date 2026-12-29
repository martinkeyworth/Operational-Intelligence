-- Booksy weekly import (PR F). Additive only: one new table, nothing existing
-- is altered. Apply through scripts/apply-migration.mjs after merge.
-- Rows are always 'unconfirmed'; the import never confirms a week.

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
  completed_count integer not null check (completed_count >= 0),
  cancelled_count integer not null check (cancelled_count >= 0),
  no_show_count integer not null check (no_show_count >= 0),
  other_count integer not null check (other_count >= 0),
  booksy_total_row_pence bigint,
  visit_minutes integer check (visit_minutes is null or visit_minutes >= 0),
  working_minutes integer check (working_minutes is null or working_minutes >= 0),
  status text not null default 'unconfirmed' check (status = 'unconfirmed'),
  source_file text,
  occupancy_source text not null check (occupancy_source in ('file', 'entered', 'none')),
  imported_by_user_id text not null,
  imported_by_name text not null,
  imported_at timestamptz not null default now(),
  check (extract(isodow from week_ending) = 6),
  check (period_from <= period_to and period_to <= week_ending)
);

create index if not exists booksy_weekly_imports_site_week on booksy_weekly_imports (site_id, week_ending);
