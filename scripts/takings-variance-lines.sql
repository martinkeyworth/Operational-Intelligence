-- Explained takings variances: a barber's own explanation of why the RTB they
-- entered (cash RTB + card RTB) differs from the RTB due for the week, e.g. a
-- no-show they legitimately took money off for. Attestation is only allowed
-- when entered + explained = due, to the penny (lib/takings-variance-shared.ts).
--
-- New table only. Additive, no data changes. Apply with
--   node scripts/apply-migration.mjs scripts/takings-variance-lines.sql [--apply]
-- after its PR is merged.
--
-- Lines are never deleted or edited in place: an edit/removal stamps
-- removed_at/removed_by on the old row and inserts a new one, so the history of
-- every explanation a barber or manager attested to is kept.
begin;

create table if not exists takings_variance_lines (
  id serial primary key,
  barber_id integer not null references barbers(id),
  week_ending date not null,
  amount_pence integer not null check (amount_pence > 0 and amount_pence <= 100000000),
  reason_code text not null
    check (reason_code in ('NO_SHOW', 'LATE_CANCELLATION', 'AUTHORISED_DISCOUNT', 'CLIENT_REFUND', 'OTHER')),
  note text check (note is null or char_length(note) <= 500),
  created_by text not null,
  created_by_name text,
  created_at timestamptz not null default now(),
  removed_at timestamptz,
  removed_by text,
  constraint takings_variance_lines_week_fk
    foreign key (barber_id, week_ending) references weekly_takings (barber_id, week_ending),
  constraint takings_variance_lines_other_note
    check (reason_code <> 'OTHER' or (note is not null and char_length(btrim(note)) > 0)),
  constraint takings_variance_lines_removed_pair
    check ((removed_at is null) = (removed_by is null))
);

create index if not exists takings_variance_lines_live
  on takings_variance_lines (barber_id, week_ending)
  where removed_at is null;
create index if not exists takings_variance_lines_week
  on takings_variance_lines (week_ending)
  where removed_at is null;

-- Only an insert, or stamping removed_at/removed_by once on a live row, is allowed.
create or replace function takings_variance_lines_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'takings_variance_lines rows are never deleted';
  end if;
  if tg_op = 'UPDATE' then
    if old.removed_at is not null then
      raise exception 'takings_variance_lines: a removed line cannot change';
    end if;
    if new.id is distinct from old.id
      or new.barber_id is distinct from old.barber_id
      or new.week_ending is distinct from old.week_ending
      or new.amount_pence is distinct from old.amount_pence
      or new.reason_code is distinct from old.reason_code
      or new.note is distinct from old.note
      or new.created_by is distinct from old.created_by
      or new.created_by_name is distinct from old.created_by_name
      or new.created_at is distinct from old.created_at then
      raise exception 'takings_variance_lines: only removed_at/removed_by may be set';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists takings_variance_lines_guard on takings_variance_lines;
create trigger takings_variance_lines_guard before update or delete on takings_variance_lines
  for each row execute function takings_variance_lines_guard();

commit;
