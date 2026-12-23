-- HMRC NMW compliance layer. Additive only.
begin;

create table if not exists standing_confirmations (
  id serial primary key,
  barber_id integer not null references barbers(id),
  kind text not null check (kind in ('contract','holidays')),
  side text not null check (side in ('individual','hr')),
  fingerprint text not null,
  terms jsonb not null,
  statement text not null,
  confirmed_by_user_id text not null,
  confirmed_by_name text not null,
  confirmed_at timestamptz not null default now()
);
create index if not exists standing_confirmations_barber on standing_confirmations(barber_id, kind, side, confirmed_at desc);

create or replace function standing_confirmations_guard() returns trigger language plpgsql as $$
declare owner text;
begin
  if tg_op <> 'INSERT' then
    raise exception 'standing_confirmations is append-only';
  end if;
  new.confirmed_at := now();
  select user_id into owner from barbers where id = new.barber_id;
  if new.side = 'individual' and (owner is null or owner <> new.confirmed_by_user_id) then
    raise exception 'individual confirmation must be made by the person themselves';
  end if;
  if new.side = 'hr' and owner is not null and owner = new.confirmed_by_user_id then
    raise exception 'HR cannot confirm their own record';
  end if;
  return new;
end $$;
drop trigger if exists standing_confirmations_guard on standing_confirmations;
create trigger standing_confirmations_guard before insert or update or delete on standing_confirmations
  for each row execute function standing_confirmations_guard();

create table if not exists nmw_weekly_statements (
  id serial primary key,
  barber_id integer not null references barbers(id),
  period_key text not null,
  source text not null check (source in ('wage-record','payslip')),
  result text not null check (result in ('PASS','BELOW_NMW','ZERO_HEADROOM','INSUFFICIENT_DATA')),
  statement jsonb not null,
  checksum text not null,
  generated_at timestamptz not null default now(),
  unique (barber_id, source, period_key, checksum)
);
create index if not exists nmw_weekly_statements_barber on nmw_weekly_statements(barber_id, period_key);

create or replace function nmw_statements_no_change() returns trigger language plpgsql as $$
begin
  raise exception 'nmw_weekly_statements is append-only (6-year HMRC retention)';
end $$;
drop trigger if exists nmw_statements_no_change on nmw_weekly_statements;
create trigger nmw_statements_no_change before update or delete on nmw_weekly_statements
  for each row execute function nmw_statements_no_change();

insert into schema_migrations (id, file, checksum, description, applied_by, notes)
select 'hmrc-nmw-compliance', 'scripts/hmrc-nmw-compliance.sql', 'hmrc-nmw-compliance/1',
       'Standing confirmations + NMW weekly statements', current_user, 'Additive; append-only triggers'
where not exists (select 1 from schema_migrations where id = 'hmrc-nmw-compliance');

commit;
