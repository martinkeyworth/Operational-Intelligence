-- Stage 5 (governance enforcement, RAG removal, wage reconciliation, SSP).
-- Additive and idempotent: safe to run before or after the code is deployed.
-- NOT yet applied to production. Run once, then deploy PR #18.

ALTER TABLE actions ADD COLUMN IF NOT EXISTS escalation_level integer NOT NULL DEFAULT 0;
ALTER TABLE actions ADD COLUMN IF NOT EXISTS last_chased_at timestamp;
ALTER TABLE actions ADD COLUMN IF NOT EXISTS next_review_date date;
ALTER TABLE actions ADD COLUMN IF NOT EXISTS duplicate_of_id integer;

ALTER TABLE decisions ADD COLUMN IF NOT EXISTS owner_user_id text;
ALTER TABLE decisions ADD COLUMN IF NOT EXISTS decision_by date;
ALTER TABLE decisions ADD COLUMN IF NOT EXISTS outcome text;
ALTER TABLE decisions ADD COLUMN IF NOT EXISTS source_action_id integer;

ALTER TABLE hr_compliance_issues ADD COLUMN IF NOT EXISTS wage_record_id integer;
ALTER TABLE hr_compliance_issues ADD COLUMN IF NOT EXISTS closure_requested_by_user_id text;
ALTER TABLE hr_compliance_issues ADD COLUMN IF NOT EXISTS closure_requested_by_name text;
ALTER TABLE hr_compliance_issues ADD COLUMN IF NOT EXISTS closure_requested_at timestamp;
ALTER TABLE hr_compliance_issues ADD COLUMN IF NOT EXISTS closure_reason text;
ALTER TABLE hr_compliance_issues ADD COLUMN IF NOT EXISTS closure_outcome text;

CREATE TABLE IF NOT EXISTS governance_events (
  id serial PRIMARY KEY,
  entity text NOT NULL,
  entity_id integer,
  action text NOT NULL,
  summary text NOT NULL,
  function_area text,
  actor_user_id text,
  actor_name text NOT NULL DEFAULT 'System',
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS governance_meetings (
  id serial PRIMARY KEY,
  forum text NOT NULL,
  held_on date NOT NULL,
  agenda text,
  attendees text,
  minutes text,
  actions_out text,
  completed boolean NOT NULL DEFAULT false,
  recorded_by_user_id text,
  recorded_by_name text,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS site_standards_checks (
  id serial PRIMARY KEY,
  site_id integer NOT NULL,
  week_ending date NOT NULL,
  items jsonb NOT NULL,
  failed_count integer NOT NULL DEFAULT 0,
  submitted_by_user_id text,
  submitted_by_name text,
  submitted_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT site_standards_checks_site_week UNIQUE (site_id, week_ending)
);

CREATE TABLE IF NOT EXISTS ssp_rates (
  id serial PRIMARY KEY,
  effective_from date NOT NULL,
  weekly_rate numeric NOT NULL,
  awe_percent integer NOT NULL DEFAULT 80,
  waiting_days integer NOT NULL DEFAULT 0,
  lower_earnings_limit numeric,
  max_weeks integer NOT NULL DEFAULT 28,
  awe_weeks integer NOT NULL DEFAULT 8,
  note text,
  created_by_name text,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sickness_absences (
  id serial PRIMARY KEY,
  leave_request_id integer NOT NULL,
  barber_id integer NOT NULL,
  evidence text NOT NULL DEFAULT 'none',
  fit_note_from date,
  fit_note_to date,
  confirmed_at timestamp,
  confirmed_by_user_id text,
  confirmed_by_name text,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT sickness_absences_leave UNIQUE (leave_request_id)
);

-- SSP rules from 6 Apr 2026 (Martin, Dec 2026): day one, no LEL,
-- lower of GBP 123.25/week or 80% of AWE, max 28 weeks, AWE over 8 weeks.
INSERT INTO ssp_rates (effective_from, weekly_rate, awe_percent, waiting_days, lower_earnings_limit, max_weeks, awe_weeks, note, created_by_name)
SELECT '2026-04-06', 123.25, 80, 0, NULL, 28, 8, 'Employment Rights Act 2025 changes from 6 Apr 2026', 'Stage 5 migration'
WHERE NOT EXISTS (SELECT 1 FROM ssp_rates WHERE effective_from = '2026-04-06');

-- Apprentice payslips in the apprentice's own record (structure only; the
-- historical backfill is a separate, later load).
CREATE TABLE IF NOT EXISTS apprentice_payslips (
  id serial PRIMARY KEY,
  barber_id integer NOT NULL,
  pay_date date NOT NULL,
  period_start date,
  period_end date,
  hours_paid numeric,
  gross_pay numeric NOT NULL,
  ssp_paid numeric,
  tax numeric,
  employee_ni numeric,
  pension numeric,
  net_pay numeric NOT NULL,
  tax_code text,
  note text,
  pdf_name text,
  pdf_size integer,
  pdf bytea,
  source text NOT NULL DEFAULT 'upload',
  supersedes_id integer,
  created_by_user_id text,
  created_by_name text,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS apprentice_payslips_barber ON apprentice_payslips (barber_id, pay_date DESC);
