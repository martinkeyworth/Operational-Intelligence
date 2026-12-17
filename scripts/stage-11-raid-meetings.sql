-- Stage 11: weekly RAID meeting workflow. Additive only. NOT APPLIED.
-- Requires scripts/stage-11-raid.sql first (outcome confirmations write raid_events).
-- Apply only after approval:  psql "$DATABASE_URL_UNPOOLED" -f scripts/stage-11-raid-meetings.sql

begin;

create table if not exists raid_meetings (
  id serial primary key,
  week_of date not null unique,
  meeting_date date not null,
  held_at timestamptz,
  chair_name text not null,
  chair_email text not null,
  attendees jsonb not null default '[]'::jsonb,
  apologies jsonb not null default '[]'::jsonb,
  -- Agenda as generated from the log at freeze time. Never edited after it's set.
  agenda jsonb,
  agenda_checksum text,
  agenda_frozen_at timestamptz,
  agenda_frozen_by text,
  dismissed_duplicates jsonb not null default '[]'::jsonb,
  created_by text not null,
  created_at timestamptz not null default now(),
  check (extract(isodow from week_of) = 1),
  check ((agenda is null) = (agenda_checksum is null))
);

create or replace function raid_meetings_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'raid_meetings are never deleted'; end if;
  if old.agenda is not null and (new.agenda is distinct from old.agenda or new.agenda_checksum is distinct from old.agenda_checksum) then
    raise exception 'the agenda snapshot is immutable once frozen';
  end if;
  return new;
end $$;
drop trigger if exists raid_meetings_guard on raid_meetings;
create trigger raid_meetings_guard before update or delete on raid_meetings
  for each row execute function raid_meetings_guard();

-- Minutes exactly as captured (Muse paste/import or typed). Append-only.
create table if not exists raid_meeting_minutes (
  id serial primary key,
  meeting_id integer not null references raid_meetings(id),
  text text not null check (length(btrim(text)) > 0),
  source text not null check (source in ('muse-paste','muse-import','typed')),
  file_name text,
  captured_by text not null,
  captured_at timestamptz not null default now()
);
create or replace function raid_meeting_minutes_append_only() returns trigger language plpgsql as $$
begin raise exception 'raid_meeting_minutes are append-only'; end $$;
drop trigger if exists raid_meeting_minutes_no_change on raid_meeting_minutes;
create trigger raid_meeting_minutes_no_change before update or delete on raid_meeting_minutes
  for each row execute function raid_meeting_minutes_append_only();

-- Outcomes extracted from minutes. Proposed until the chair confirms or rejects; then fixed.
create table if not exists raid_meeting_outcomes (
  id serial primary key,
  meeting_id integer not null references raid_meetings(id),
  minutes_id integer not null references raid_meeting_minutes(id),
  line integer not null,
  kind text not null check (kind in ('decision','action','new-item','closure','retest')),
  raw text not null,
  ref text,
  fields jsonb not null,
  signature text not null,
  status text not null default 'proposed' check (status in ('proposed','confirmed','rejected','duplicate')),
  resolved_by text,
  resolved_at timestamptz,
  note text,
  result_ref text,
  created_at timestamptz not null default now(),
  unique (meeting_id, minutes_id, line)
);
create index if not exists raid_meeting_outcomes_meeting on raid_meeting_outcomes (meeting_id, status);

create or replace function raid_meeting_outcomes_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'raid_meeting_outcomes are never deleted'; end if;
  if old.status <> 'proposed' then raise exception 'outcome % is already %', old.id, old.status; end if;
  if new.raw is distinct from old.raw or new.fields is distinct from old.fields or new.kind is distinct from old.kind then
    raise exception 'outcome text is fixed; reject it and capture a correction instead';
  end if;
  return new;
end $$;
drop trigger if exists raid_meeting_outcomes_guard on raid_meeting_outcomes;
create trigger raid_meeting_outcomes_guard before update or delete on raid_meeting_outcomes
  for each row execute function raid_meeting_outcomes_guard();

commit;
