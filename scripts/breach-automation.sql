-- Breach automation (Martin approved 23 Dec 2026). Additive only.
--
-- 1. breaches.breach_type: 'fraud' (crime-report route) | 'non-fraud' (termination route).
--    Nullable for rows placed before this migration; the app requires it for every new breach.
-- 2. breaches.charge_basis / charge_label: the late charge follows the person's recorded
--    contract terms when they exist (e.g. 4% a year over Lloyds base after 21 days),
--    otherwise the app default of 10% of the amount owing. The database still checks the
--    10% figure for 'app-default' rows.
-- 3. person_contract_terms: append-only, effective-dated contract terms held for a person.
-- 4. breach_routes: one generated route per breach (police pack or termination drafts),
--    status moves forward only, generated content is immutable.
-- Nothing here submits, sends or emails anything.

begin;

alter table breaches add column if not exists breach_type text check (breach_type in ('fraud', 'non-fraud'));
alter table breaches add column if not exists charge_basis text not null default 'app-default'
  check (charge_basis in ('app-default', 'contract'));
alter table breaches add column if not exists charge_label text;

alter table breaches drop constraint if exists breaches_check;
alter table breaches drop constraint if exists breaches_charge_check;
alter table breaches add constraint breaches_charge_check check (
  (charge_basis = 'app-default' and charge_pence = round(amount_owing_pence * 10 / 100.0))
  or (charge_basis = 'contract' and charge_pence >= 0)
);

create or replace function breaches_guard() returns trigger language plpgsql as $$
begin
  if new.barber_id <> old.barber_id or new.relates_to <> old.relates_to or new.period_label <> old.period_label
     or new.week_ending is distinct from old.week_ending or new.amount_owing_pence <> old.amount_owing_pence
     or new.charge_pence <> old.charge_pence or new.reason <> old.reason or new.notice_ref <> old.notice_ref
     or new.notice_text <> old.notice_text or new.placed_by_user_id <> old.placed_by_user_id
     or new.placed_at <> old.placed_at
     or new.breach_type is distinct from old.breach_type
     or new.charge_basis is distinct from old.charge_basis
     or new.charge_label is distinct from old.charge_label
     or (old.notice_sent_at is not null and new.notice_sent_at is distinct from old.notice_sent_at) then
    raise exception 'breaches rows are immutable (only notice_sent_at may be set once)';
  end if;
  return new;
end $$;

create table if not exists person_contract_terms (
  id serial primary key,
  barber_id integer not null references barbers(id),
  effective_from date not null,
  notice_period_days integer check (notice_period_days is null or notice_period_days between 0 and 365),
  termination_clause text check (termination_clause is null or length(termination_clause) <= 2000),
  immediate_termination_unpaid_fees boolean not null default false,
  interest_basis text check (interest_basis in ('annual-over-base', 'fixed-percent')),
  interest_percent numeric(6, 3) check (interest_percent is null or interest_percent between 0 and 100),
  base_rate_label text check (base_rate_label is null or length(base_rate_label) <= 80),
  base_rate_percent numeric(6, 3) check (base_rate_percent is null or base_rate_percent between 0 and 100),
  interest_after_days integer check (interest_after_days is null or interest_after_days between 0 and 365),
  deductions_clause text check (deductions_clause is null or length(deductions_clause) <= 2000),
  source_note text not null check (length(btrim(source_note)) between 5 and 500),
  recorded_by_user_id text not null,
  recorded_by_name text not null,
  recorded_at timestamptz not null default now(),
  check (
    interest_basis is null
    or (interest_basis = 'fixed-percent' and interest_percent is not null)
    or (interest_basis = 'annual-over-base' and interest_percent is not null and base_rate_label is not null
        and base_rate_percent is not null and interest_after_days is not null)
  )
);
create index if not exists person_contract_terms_barber_idx on person_contract_terms (barber_id, effective_from desc, id desc);

create table if not exists breach_routes (
  id serial primary key,
  breach_id integer not null unique references breaches(id),
  barber_id integer not null references barbers(id),
  route text not null check (route in ('police', 'termination-employed', 'termination-self-employed')),
  status text not null check (status in ('flagged', 'pack-ready', 'submitted', 'reference-recorded', 'drafted', 'issued')),
  inputs jsonb not null,
  pack jsonb not null,
  draft_text text not null,
  issued_text text,
  action_ids integer[] not null default '{}',
  police_reference text check (police_reference is null or length(police_reference) between 3 and 60),
  notice_date date,
  termination_date date,
  flagged_at timestamptz not null default now(),
  pack_ready_at timestamptz,
  submitted_at timestamptz,
  submitted_by_name text,
  reference_recorded_at timestamptz,
  reference_recorded_by_name text,
  issued_at timestamptz,
  issued_by_name text,
  created_by_user_id text not null,
  created_by_name text not null,
  check (
    (route = 'police' and status in ('flagged', 'pack-ready', 'submitted', 'reference-recorded'))
    or (route <> 'police' and status in ('flagged', 'drafted', 'issued'))
  )
);

create or replace function breach_route_rank(s text) returns integer language sql immutable as $$
  select case s when 'flagged' then 0 when 'pack-ready' then 1 when 'drafted' then 1
                when 'submitted' then 2 when 'issued' then 2 when 'reference-recorded' then 3 end
$$;

create or replace function breach_routes_guard() returns trigger language plpgsql as $$
begin
  if new.breach_id <> old.breach_id or new.barber_id <> old.barber_id or new.route <> old.route
     or new.inputs <> old.inputs or new.pack <> old.pack or new.draft_text <> old.draft_text
     or new.flagged_at <> old.flagged_at or new.created_by_user_id <> old.created_by_user_id then
    raise exception 'breach_routes generated content is immutable';
  end if;
  if breach_route_rank(new.status) < breach_route_rank(old.status)
     or breach_route_rank(new.status) > breach_route_rank(old.status) + 1 then
    raise exception 'breach_routes status moves forward one step at a time';
  end if;
  if (old.police_reference is not null and new.police_reference is distinct from old.police_reference)
     or (old.issued_text is not null and new.issued_text is distinct from old.issued_text) then
    raise exception 'recorded reference / issued text cannot change';
  end if;
  return new;
end $$;

create or replace function breach_automation_no_change() returns trigger language plpgsql as $$
begin
  raise exception '% rows are append-only', tg_table_name;
end $$;

drop trigger if exists person_contract_terms_no_change on person_contract_terms;
create trigger person_contract_terms_no_change before update or delete on person_contract_terms
  for each row execute function breach_automation_no_change();
drop trigger if exists breach_routes_no_delete on breach_routes;
create trigger breach_routes_no_delete before delete on breach_routes
  for each row execute function breach_automation_no_change();
drop trigger if exists breach_routes_guard on breach_routes;
create trigger breach_routes_guard before update on breach_routes
  for each row execute function breach_routes_guard();

commit;
