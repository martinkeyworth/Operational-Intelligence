-- HR confirmation exceptions + breach of contract (21 Dec 2026). Additive only.
-- No backfill: no exception is recorded and nobody is placed in breach.
--
-- confirmation_exceptions: HR records that an individual's own confirmation
--   could not be obtained. Separate table from payslip_confirmations /
--   pay_week_confirmations so it can never be counted as the individual's
--   confirmation. Append-only (withdraw by setting withdrawn_at once).
-- breaches / breach_payments: append-only ledger. Charge is fixed at 10% of
--   the original amount owing (checked by the database). Balances are derived.

begin;

create table if not exists confirmation_exceptions (
  id serial primary key,
  barber_id integer not null references barbers(id),
  subject_kind text not null check (subject_kind in ('payslip', 'pay-week')),
  payslip_id integer references apprentice_payslips(id),
  week_ending date,
  reason text not null check (length(btrim(reason)) between 10 and 500),
  recorded_by_user_id text not null,
  recorded_by_name text not null,
  recorded_at timestamptz not null default now(),
  withdrawn_at timestamptz,
  withdrawn_by_user_id text,
  withdrawn_reason text,
  check ((subject_kind = 'payslip' and payslip_id is not null and week_ending is null)
      or (subject_kind = 'pay-week' and week_ending is not null and payslip_id is null))
);
create unique index if not exists confirmation_exceptions_live_payslip
  on confirmation_exceptions (payslip_id) where withdrawn_at is null and subject_kind = 'payslip';
create unique index if not exists confirmation_exceptions_live_week
  on confirmation_exceptions (barber_id, week_ending) where withdrawn_at is null and subject_kind = 'pay-week';

create table if not exists breaches (
  id serial primary key,
  barber_id integer not null references barbers(id),
  relates_to text not null check (relates_to in ('pay', 'rtb')),
  period_label text not null,
  week_ending date,
  amount_owing_pence integer not null check (amount_owing_pence > 0),
  charge_pence integer not null,
  reason text not null check (length(btrim(reason)) >= 10),
  notice_ref text not null unique,
  notice_text text not null,
  placed_by_user_id text not null,
  placed_by_name text not null,
  placed_at timestamptz not null default now(),
  notice_sent_at timestamptz,
  notice_sent_by_user_id text,
  check (charge_pence = round(amount_owing_pence * 10 / 100.0))
);
create index if not exists breaches_barber on breaches (barber_id, placed_at);

create table if not exists breach_payments (
  id serial primary key,
  barber_id integer not null references barbers(id),
  breach_id integer not null references breaches(id),
  amount_pence integer not null check (amount_pence > 0),
  paid_on date not null,
  note text,
  recorded_by_user_id text not null,
  recorded_by_name text not null,
  recorded_at timestamptz not null default now()
);
create index if not exists breach_payments_barber on breach_payments (barber_id, recorded_at);

create or replace function hr_exception_breach_no_delete() returns trigger language plpgsql as $$
begin
  raise exception '% is append-only', tg_table_name;
end $$;

create or replace function confirmation_exceptions_guard() returns trigger language plpgsql as $$
begin
  if old.withdrawn_at is not null then raise exception 'exception already withdrawn'; end if;
  if new.barber_id <> old.barber_id or new.subject_kind <> old.subject_kind
     or new.payslip_id is distinct from old.payslip_id or new.week_ending is distinct from old.week_ending
     or new.reason <> old.reason or new.recorded_by_user_id <> old.recorded_by_user_id
     or new.recorded_by_name <> old.recorded_by_name or new.recorded_at <> old.recorded_at then
    raise exception 'confirmation_exceptions rows are immutable (withdraw only)';
  end if;
  return new;
end $$;

create or replace function breaches_guard() returns trigger language plpgsql as $$
begin
  if new.barber_id <> old.barber_id or new.relates_to <> old.relates_to or new.period_label <> old.period_label
     or new.week_ending is distinct from old.week_ending or new.amount_owing_pence <> old.amount_owing_pence
     or new.charge_pence <> old.charge_pence or new.reason <> old.reason or new.notice_ref <> old.notice_ref
     or new.notice_text <> old.notice_text or new.placed_by_user_id <> old.placed_by_user_id
     or new.placed_at <> old.placed_at or (old.notice_sent_at is not null and new.notice_sent_at is distinct from old.notice_sent_at) then
    raise exception 'breaches rows are immutable (only notice_sent_at may be set once)';
  end if;
  return new;
end $$;

create or replace function breach_payments_insert_guard() returns trigger language plpgsql as $$
begin
  if not exists (select 1 from breaches b where b.id = new.breach_id and b.barber_id = new.barber_id) then
    raise exception 'payment must belong to the same person as the breach';
  end if;
  new.recorded_at := now();
  return new;
end $$;

drop trigger if exists confirmation_exceptions_no_delete on confirmation_exceptions;
create trigger confirmation_exceptions_no_delete before delete on confirmation_exceptions
  for each row execute function hr_exception_breach_no_delete();
drop trigger if exists confirmation_exceptions_guard on confirmation_exceptions;
create trigger confirmation_exceptions_guard before update on confirmation_exceptions
  for each row execute function confirmation_exceptions_guard();

drop trigger if exists breaches_no_delete on breaches;
create trigger breaches_no_delete before delete on breaches
  for each row execute function hr_exception_breach_no_delete();
drop trigger if exists breaches_guard on breaches;
create trigger breaches_guard before update on breaches
  for each row execute function breaches_guard();

drop trigger if exists breach_payments_no_change on breach_payments;
create trigger breach_payments_no_change before update or delete on breach_payments
  for each row execute function hr_exception_breach_no_delete();
drop trigger if exists breach_payments_insert_guard on breach_payments;
create trigger breach_payments_insert_guard before insert on breach_payments
  for each row execute function breach_payments_insert_guard();

insert into schema_migrations (id, file, checksum, description, applied_by, notes)
select 'hr-exception-breach', 'scripts/hr-exception-breach.sql', 'hr-exception-breach/1',
  'HR confirmation exceptions + breach of contract ledger (append-only)', current_user,
  'Additive, new tables only. No exceptions recorded, nobody placed in breach.'
where not exists (select 1 from schema_migrations where id = 'hr-exception-breach');

commit;
