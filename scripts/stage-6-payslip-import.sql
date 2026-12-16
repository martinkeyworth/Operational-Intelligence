-- Stage 6: payslip import (structure only, NO data).
-- NOT YET APPLIED to production. Apply only after Martin approves the merge,
-- BEFORE the merged code is deployed. Additive + idempotent: safe to re-run,
-- never drops or rewrites existing rows (apprentice_payslips had 0 rows when written).

BEGIN;

-- Extra extracted payslip fields (week/year, YTD figures, method, source file).
ALTER TABLE apprentice_payslips
  ADD COLUMN IF NOT EXISTS tax_year          text,
  ADD COLUMN IF NOT EXISTS tax_week          integer,
  ADD COLUMN IF NOT EXISTS basic_hours       numeric(8,2),
  ADD COLUMN IF NOT EXISTS rate              numeric(8,2),
  ADD COLUMN IF NOT EXISTS ssp_ytd           numeric(10,2),
  ADD COLUMN IF NOT EXISTS pension_ytd       numeric(10,2),
  ADD COLUMN IF NOT EXISTS total_deductions  numeric(10,2),
  ADD COLUMN IF NOT EXISTS pay_method        text,
  ADD COLUMN IF NOT EXISTS source_filename   text,
  ADD COLUMN IF NOT EXISTS import_batch_id   integer,
  ADD COLUMN IF NOT EXISTS updated_at        timestamp,
  ADD COLUMN IF NOT EXISTS updated_by_name   text,
  ADD COLUMN IF NOT EXISTS deleted_at        timestamp,
  ADD COLUMN IF NOT EXISTS deleted_by_name   text;

-- Tax year is "YYYY-YY", tax week 1..53.
DO $$ BEGIN
  ALTER TABLE apprentice_payslips
    ADD CONSTRAINT apprentice_payslips_tax_year_fmt CHECK (tax_year IS NULL OR tax_year ~ '^\d{4}-\d{2}$');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE apprentice_payslips
    ADD CONSTRAINT apprentice_payslips_tax_week_range CHECK (tax_week IS NULL OR tax_week BETWEEN 1 AND 53);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Dedupe key: one live payslip per employee + tax year + tax week.
-- Soft-deleted rows are excluded so a deleted payslip can be re-imported.
CREATE UNIQUE INDEX IF NOT EXISTS apprentice_payslips_employee_week_uniq
  ON apprentice_payslips (barber_id, tax_year, tax_week)
  WHERE deleted_at IS NULL AND tax_year IS NOT NULL AND tax_week IS NOT NULL;

CREATE INDEX IF NOT EXISTS apprentice_payslips_barber_idx
  ON apprentice_payslips (barber_id, pay_date DESC);

-- One row per bulk import run (who, when, what file, outcome + per-row report).
CREATE TABLE IF NOT EXISTS payslip_import_batches (
  id                 serial PRIMARY KEY,
  file_name          text NOT NULL,
  header_count       integer,
  created_count      integer NOT NULL DEFAULT 0,
  duplicate_count    integer NOT NULL DEFAULT 0,
  error_count        integer NOT NULL DEFAULT 0,
  status             text NOT NULL DEFAULT 'open',
  report             jsonb,
  created_by_user_id text,
  created_by_name    text NOT NULL,
  created_at         timestamp NOT NULL DEFAULT now(),
  completed_at       timestamp
);

-- The PDF itself stays in apprentice_payslips.pdf (bytea, private: never a public
-- URL, served only by the authenticated /api/payslips/[id] route).
-- The audit trail reuses the existing append-only hr_audit_log table.

COMMIT;

-- Verify:
-- SELECT column_name FROM information_schema.columns WHERE table_name='apprentice_payslips' ORDER BY ordinal_position;
-- SELECT indexname FROM pg_indexes WHERE tablename='apprentice_payslips';
-- SELECT to_regclass('public.payslip_import_batches');
