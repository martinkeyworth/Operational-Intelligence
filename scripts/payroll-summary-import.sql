-- Accountant payroll-summary import ("LTZ Barbers Ltd Employee Pay Details").
-- Separate from the TaxAssist payslip import (apprentice_payslips +
-- payslip_import_batches), which this migration does not touch.
--
-- One row per person per pay period, derived from the accountant's summary,
-- never from an original payslip: no PDF column on purpose. Every row is
-- historical and summary-derived, enforced by CHECK constraints, so chase,
-- receipt-confirmation and NMW/compliance logic (which only read
-- apprentice_payslips and the confirmation tables) can never pick them up.
--
-- Additive and idempotent. Apply with the gate, which records the
-- schema_migrations row (id 'payroll-summary-import'):
--   node scripts/apply-migration.mjs scripts/payroll-summary-import.sql            # dry run
--   node scripts/apply-migration.mjs scripts/payroll-summary-import.sql --apply    # commit
-- No RLS: like apprentice_payslips / payslip_import_batches, access is
-- enforced in the app (HR only via canManagePayslips).

-- Batch metadata, written once per committed batch (insert-only).
create table if not exists payroll_summary_batches (
  id serial primary key,
  source_filename text not null,
  source_label text not null default 'LTZ Barbers Ltd Employee Pay Details',
  imported_by_user_id text,
  imported_by_name text not null,
  imported_at timestamptz not null default now(),
  total_rows int not null default 0 check (total_rows >= 0),
  created_count int not null default 0 check (created_count >= 0),
  duplicate_count int not null default 0 check (duplicate_count >= 0),
  unmatched_count int not null default 0 check (unmatched_count >= 0),
  error_count int not null default 0 check (error_count >= 0),
  total_gross_pay numeric(12,2) not null default 0,
  total_income_tax numeric(12,2) not null default 0,
  total_employee_nic numeric(12,2) not null default 0,
  total_employer_nic numeric(12,2) not null default 0,
  total_net_pay numeric(12,2) not null default 0,
  report jsonb
);
create index if not exists payroll_summary_batches_imported_at on payroll_summary_batches(imported_at desc);

-- One row per period. Never overwritten: re-imports skip existing periods.
create table if not exists payroll_summary_periods (
  id serial primary key,
  person_id int not null references barbers(id),
  tax_year text not null check (tax_year in ('2020-21', '2021-22', '2022-23', '2023-24', '2024-25', '2025-26')),
  period_type text not null check (period_type in ('weekly', 'monthly')),
  period_number int not null check (
    (period_type = 'weekly' and period_number between 1 and 53)
    or (period_type = 'monthly' and period_number between 1 and 12)
  ),
  pay_date date not null,
  gross_pay numeric(12,2) not null check (gross_pay >= 0),
  income_tax numeric(12,2) not null check (income_tax >= 0),
  employee_nic numeric(12,2) not null check (employee_nic >= 0),
  employer_nic numeric(12,2) not null check (employer_nic >= 0),
  net_pay numeric(12,2) not null check (net_pay >= 0),
  batch_id int not null references payroll_summary_batches(id),
  source text not null default 'accountant_payroll_summary' check (source = 'accountant_payroll_summary'),
  source_label text not null default 'LTZ Barbers Ltd Employee Pay Details',
  is_historical boolean not null default true check (is_historical),
  is_summary_derived boolean not null default true check (is_summary_derived),
  created_by_name text not null,
  created_at timestamptz not null default now()
);
create unique index if not exists payroll_summary_periods_person_period_uniq
  on payroll_summary_periods(person_id, tax_year, period_type, period_number);
create index if not exists payroll_summary_periods_person on payroll_summary_periods(person_id, pay_date desc);
create index if not exists payroll_summary_periods_batch on payroll_summary_periods(batch_id);

-- Both tables are append-only: a committed figure is never edited in place.
create or replace function payroll_summary_append_only() returns trigger language plpgsql as $$
begin
  if tg_op <> 'INSERT' then raise exception '% rows are append-only', tg_table_name; end if;
  return new;
end $$;
drop trigger if exists payroll_summary_batches_append_only on payroll_summary_batches;
create trigger payroll_summary_batches_append_only before update or delete on payroll_summary_batches
  for each row execute function payroll_summary_append_only();
drop trigger if exists payroll_summary_periods_append_only on payroll_summary_periods;
create trigger payroll_summary_periods_append_only before update or delete on payroll_summary_periods
  for each row execute function payroll_summary_append_only();
