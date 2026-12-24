-- Payroll lock for apprentice wage weeks (24 Dec 2026, Martin instruction).
-- Additive only. A locked week keeps the payroll provider's figures; recalculation
-- from the hours sheet only refreshes the calculated_* columns beside them.
-- Apply only via: node scripts/apply-migration.mjs scripts/payroll-lock.sql --apply

alter table apprentice_wage_records
  add column if not exists payroll_locked_at timestamptz,
  add column if not exists payroll_source text,
  add column if not exists payroll_payslip_id integer,
  add column if not exists calculated_paid_mins integer,
  add column if not exists calculated_gross_pay numeric,
  add column if not exists calculated_lines jsonb;

-- Once locked, a week can't be silently unlocked or have its payroll source removed.
create or replace function apprentice_wage_payroll_lock_guard() returns trigger as $$
begin
  if old.payroll_locked_at is not null and (new.payroll_locked_at is null or new.payroll_source is null) then
    raise exception 'apprentice_wage_records %: payroll lock cannot be removed', old.id;
  end if;
  return new;
end $$ language plpgsql;

drop trigger if exists apprentice_wage_payroll_lock_guard on apprentice_wage_records;
create trigger apprentice_wage_payroll_lock_guard
  before update on apprentice_wage_records
  for each row execute function apprentice_wage_payroll_lock_guard();
