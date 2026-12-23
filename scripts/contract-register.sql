-- Contract register + potential-breach flags (Martin, 23 Dec 2026). Additive only.
--
-- person_contracts: append-only register. Each change is a new row (supersedes_id
--   points at the row it replaces); the current entry is the latest row per person.
--   Written by Muse via /api/people/contracts/intake (Muse reads Google Drive) or by
--   HR on the person record. Every write is also audit-logged in hr_audit_log.
-- contract_breach_flags: POTENTIAL breaches proposed by the weekly sweep with an
--   evidence summary. A flag is never a breach: only the existing two-step HR
--   confirmation creates a breach. Evidence is immutable; only the status may move
--   from open to dismissed, once.
-- Nothing here sends email.

begin;

create table if not exists person_contracts (
  id serial primary key,
  barber_id integer not null references barbers(id),
  status text not null check (status in ('on-file', 'missing')),
  contract_type text check (contract_type is null or length(btrim(contract_type)) between 2 and 120),
  contract_date date,
  drive_url text check (drive_url is null or drive_url ~ '^https://(drive|docs)\.google\.com/'),
  split_percent numeric(5, 2) check (split_percent is null or split_percent between 0 and 100),
  fixed_amount_pence integer check (fixed_amount_pence is null or fixed_amount_pence >= 0),
  payment_frequency text check (payment_frequency is null or payment_frequency in ('weekly', 'fortnightly', 'four-weekly', 'monthly')),
  payment_due_days integer check (payment_due_days is null or payment_due_days between 0 and 90),
  grace_days integer check (grace_days is null or grace_days between 0 and 90),
  notice_period_days integer check (notice_period_days is null or notice_period_days between 0 and 365),
  late_interest_terms text check (late_interest_terms is null or length(late_interest_terms) <= 1000),
  note text check (note is null or length(note) <= 1000),
  source text not null check (length(btrim(source)) between 3 and 300),
  source_kind text not null check (source_kind in ('muse-intake', 'hr-manual', 'script')),
  recorded_by_user_id text,
  recorded_by_name text not null,
  recorded_at timestamptz not null default now(),
  supersedes_id integer references person_contracts(id),
  check (status <> 'missing' or drive_url is null)
);
create index if not exists person_contracts_barber_idx on person_contracts (barber_id, id desc);

create or replace function person_contracts_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'person_contracts is append-only: record a new entry instead';
end $$;
drop trigger if exists person_contracts_no_update on person_contracts;
create trigger person_contracts_no_update before update or delete on person_contracts
  for each row execute function person_contracts_append_only();

create table if not exists contract_breach_flags (
  id serial primary key,
  barber_id integer not null references barbers(id),
  flag_key text not null unique,
  contract_id integer not null references person_contracts(id),
  first_week date not null,
  last_week date not null,
  weeks integer not null check (weeks > 0),
  total_shortfall_pence integer not null check (total_shortfall_pence > 0),
  evidence jsonb not null,
  action_id integer,
  raised_at timestamptz not null default now(),
  status text not null default 'open' check (status in ('open', 'dismissed')),
  status_note text check (status_note is null or length(btrim(status_note)) between 5 and 500),
  status_by_name text,
  status_at timestamptz
);

create or replace function contract_breach_flags_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'contract_breach_flags rows are never deleted';
  end if;
  if new.barber_id <> old.barber_id or new.flag_key <> old.flag_key or new.contract_id <> old.contract_id
     or new.first_week <> old.first_week or new.last_week <> old.last_week or new.weeks <> old.weeks
     or new.total_shortfall_pence <> old.total_shortfall_pence or new.evidence <> old.evidence
     or new.raised_at <> old.raised_at
     or (old.action_id is not null and new.action_id is distinct from old.action_id) then
    raise exception 'contract_breach_flags evidence is immutable';
  end if;
  if old.status <> 'open' and new.status is distinct from old.status then
    raise exception 'contract_breach_flags status can only move from open, once';
  end if;
  return new;
end $$;
drop trigger if exists contract_breach_flags_guard on contract_breach_flags;
create trigger contract_breach_flags_guard before update or delete on contract_breach_flags
  for each row execute function contract_breach_flags_guard();

commit;
