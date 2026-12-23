-- Weekly leaders meeting (series, instances, Muse minutes, decisions, audit).
-- Additive only. Apply ONLY after the PR is merged, via:
--   node scripts/apply-migration.mjs scripts/leaders-meeting.sql --apply
-- Seeds the series (chair Cosmin, five leaders, 08:30 Europe/London) and its first
-- instance: a one-off on Tuesday 29 December 2026 08:30 UK time. The weekly series
-- then runs on Mondays 08:30 UK time from Monday 4 January 2027 (Martin, 23 Dec 2026).
-- `weekday` is the recurring weekday; `first_date` is the one-off first instance.

begin;

create table if not exists leaders_meeting_series (
  id serial primary key,
  key text not null unique,
  title text not null,
  weekday int not null check (weekday between 1 and 7),
  local_time text not null check (local_time ~ '^\d{2}:\d{2}$'),
  time_zone text not null default 'Europe/London',
  duration_minutes int not null default 60,
  chair_name text not null,
  chair_email text not null,
  attendees jsonb not null,
  first_date date not null,
  created_at timestamptz not null default now()
);

create table if not exists leaders_meeting_instances (
  id serial primary key,
  series_id int not null references leaders_meeting_series(id),
  meeting_date date not null,
  starts_at timestamptz not null,
  status text not null default 'scheduled' check (status in ('scheduled', 'held', 'cancelled')),
  attendance jsonb not null default '[]'::jsonb,
  held_at timestamptz,
  cancelled_reason text,
  agenda jsonb,
  agenda_checksum text,
  agenda_version int not null default 0,
  agenda_generated_at timestamptz,
  snapshot jsonb,
  snapshot_at timestamptz,
  -- Agenda + minutes are Google Drive documents; only their links are held here.
  agenda_doc_url text check (agenda_doc_url is null or agenda_doc_url ~ '^https://(docs|drive)\.google\.com/'),
  minutes_doc_url text check (minutes_doc_url is null or minutes_doc_url ~ '^https://(docs|drive)\.google\.com/'),
  created_by text not null,
  created_at timestamptz not null default now(),
  unique (series_id, meeting_date),
  check (status <> 'cancelled' or cancelled_reason is not null),
  check (status <> 'held' or held_at is not null)
);

-- Status only moves Scheduled -> Held / Cancelled; the start-time snapshot never changes.
create or replace function leaders_meeting_instances_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'leaders meeting instances are never deleted'; end if;
  if old.status <> 'scheduled' and new.status is distinct from old.status then
    raise exception 'meeting % is % and cannot change status', old.id, old.status;
  end if;
  if old.snapshot is not null and new.snapshot is distinct from old.snapshot then
    raise exception 'the agenda snapshot for meeting % is frozen', old.id;
  end if;
  if old.snapshot is not null and new.agenda is distinct from old.agenda then
    raise exception 'the agenda for meeting % is frozen at meeting start', old.id;
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists leaders_meeting_instances_guard on leaders_meeting_instances;
create trigger leaders_meeting_instances_guard before update or delete on leaders_meeting_instances
  for each row execute function leaders_meeting_instances_guard();

create table if not exists leaders_meeting_minutes (
  id serial primary key,
  instance_id int not null references leaders_meeting_instances(id),
  submission_id text not null unique,
  source text not null,
  minutes_doc_url text not null check (minutes_doc_url ~ '^https://(docs|drive)\.google\.com/'),
  payload jsonb not null,
  changes jsonb not null,
  submitted_at timestamptz not null default now()
);

create table if not exists leaders_meeting_decisions (
  id serial primary key,
  instance_id int not null references leaders_meeting_instances(id),
  minutes_id int not null references leaders_meeting_minutes(id),
  agenda_item_id text,
  text text not null check (length(btrim(text)) > 0),
  recorded_at timestamptz not null default now()
);

create table if not exists leaders_meeting_audit (
  id serial primary key,
  instance_id int references leaders_meeting_instances(id),
  actor text not null,
  action text not null,
  via text,
  target text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create or replace function leaders_meeting_append_only() returns trigger language plpgsql as $$
begin
  raise exception '% is append-only', tg_table_name;
end $$;
drop trigger if exists leaders_meeting_minutes_append_only on leaders_meeting_minutes;
create trigger leaders_meeting_minutes_append_only before update or delete on leaders_meeting_minutes
  for each row execute function leaders_meeting_append_only();
drop trigger if exists leaders_meeting_decisions_append_only on leaders_meeting_decisions;
create trigger leaders_meeting_decisions_append_only before update or delete on leaders_meeting_decisions
  for each row execute function leaders_meeting_append_only();
drop trigger if exists leaders_meeting_audit_append_only on leaders_meeting_audit;
create trigger leaders_meeting_audit_append_only before update or delete on leaders_meeting_audit
  for each row execute function leaders_meeting_append_only();

insert into leaders_meeting_series (key, title, weekday, local_time, time_zone, duration_minutes, chair_name, chair_email, attendees, first_date)
values (
  'weekly-leaders', 'Weekly leaders meeting', 1, '08:30', 'Europe/London', 60,
  'Cosmin Sustar', 'cosmin@lessthanzerobarbers.com',
  '[{"name":"Martin Wallis-Keyworth","email":"martin@lessthanzerobarbers.com"},
    {"name":"Cosmin Sustar","email":"cosmin@lessthanzerobarbers.com"},
    {"name":"Luke Dilly","email":"luke@lessthanzerobarbers.com"},
    {"name":"Mario Karaj","email":"mario@lessthanzerobarbers.com"},
    {"name":"Ravi Bhachoo","email":"ravi@lessthanzerobarbers.com"}]'::jsonb,
  '2026-12-29'
)
on conflict (key) do nothing;

insert into leaders_meeting_instances (series_id, meeting_date, starts_at, created_by)
select s.id, date '2026-12-29', (timestamp '2026-12-29 08:30' at time zone 'Europe/London'), 'migration leaders-meeting'
from leaders_meeting_series s where s.key = 'weekly-leaders'
on conflict (series_id, meeting_date) do nothing;

insert into leaders_meeting_audit (instance_id, actor, action, detail)
select i.id, 'migration leaders-meeting', 'instance-created', jsonb_build_object('meetingDate', i.meeting_date, 'startsAt', i.starts_at)
from leaders_meeting_instances i
where i.meeting_date = date '2026-12-29'
  and not exists (select 1 from leaders_meeting_audit a where a.instance_id = i.id and a.action = 'instance-created');

commit;
