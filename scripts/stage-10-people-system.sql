-- Stage 10: people system (effective-dated history, lifecycle, onboarding,
-- payroll instruction, dual payslip confirmation routing).
-- ADDITIVE ONLY: new tables + indexes. No existing table is altered, no
-- existing row is changed, nothing is backfilled from live data.
-- Approved by Martin 17 Dec 2026. History is filled afterwards by
-- scripts/stage-10-backfill.ts (additive, idempotent, ON CONFLICT DO NOTHING).
-- Rollback: unused by earlier code, so Vercel Instant Rollback is safe with
-- these left in place. Never drop them (they hold audit evidence).

begin;

-- Effective-dated attributes: employment type, site, manager, role, pay basis,
-- weekly hours. One row per change; the value in force on a date is the
-- latest row with effective_from <= date. Nothing is overwritten.
create table if not exists person_attribute_history (
  id serial primary key,
  barber_id integer not null references barbers(id),
  attr text not null check (attr in ('employmentType', 'siteId', 'managerId', 'role', 'payBasis', 'weeklyHours')),
  -- null = value not evidenced (shown as Unknown and listed for HR).
  value jsonb,
  effective_from date not null,
  -- false = the value is real but the exact start date is not evidenced;
  -- effective_from is then a bound, explained in `evidence`.
  date_evidenced boolean not null default true,
  evidence text,
  reason text not null,
  actor_user_id text not null,
  created_at timestamp not null default now(),
  unique (barber_id, attr, effective_from)
);
create index if not exists person_attribute_history_lookup on person_attribute_history (barber_id, attr, effective_from desc);

-- Lifecycle state machine; re-hire starts a new episode on the same person.
create table if not exists person_lifecycle_events (
  id serial primary key,
  barber_id integer not null references barbers(id),
  episode integer not null,
  from_state text check (from_state in ('candidate', 'offer', 'onboarding', 'active', 'suspended', 'leaver', 'alumni')),
  state text not null check (state in ('candidate', 'offer', 'onboarding', 'active', 'suspended', 'leaver', 'alumni')),
  effective_from date not null,
  date_evidenced boolean not null default true,
  evidence text,
  reason text not null,
  actor_user_id text not null,
  created_at timestamp not null default now(),
  unique (barber_id, episode, state, effective_from)
);
create index if not exists person_lifecycle_events_lookup on person_lifecycle_events (barber_id, effective_from desc);

create table if not exists onboarding_tasks (
  id serial primary key,
  barber_id integer not null references barbers(id),
  episode integer not null,
  task_key text not null,
  label text not null,
  mandatory boolean not null default true,
  due_date date not null,
  done_at timestamp,
  done_by_user_id text,
  unique (barber_id, episode, task_key)
);

create table if not exists right_to_work_checks (
  id serial primary key,
  barber_id integer not null references barbers(id),
  evidence_status text not null check (evidence_status in ('missing', 'pending', 'verified', 'expired')),
  checked_on date,
  expires_on date,
  recheck_on date,
  document_ref text,
  checked_by_user_id text,
  created_at timestamp not null default now()
);

-- Statutory rule versions; a version used by an approved instruction is locked.
create table if not exists statutory_rule_versions (
  id serial primary key,
  kind text not null,
  version integer not null,
  effective_from date not null,
  params jsonb not null,
  status text not null check (status in ('proposed', 'approved', 'rejected')),
  proposed_by_user_id text not null,
  approved_by_user_id text,
  created_at timestamp not null default now(),
  unique (kind, version),
  check (approved_by_user_id is null or approved_by_user_id <> proposed_by_user_id)
);

-- Payroll instruction (employed only). Idempotent per period; the content
-- hash is what HR approves, so any later change needs re-approval.
create table if not exists payroll_instructions (
  id serial primary key,
  idempotency_key text not null unique,
  period_start date not null,
  period_end date not null,
  status text not null check (status in ('draft', 'approved', 'superseded')),
  content_hash text not null,
  lines jsonb not null,
  rule_version_ids integer[] not null default '{}',
  approved_by_user_id text,
  approved_at timestamp,
  created_at timestamp not null default now()
);

-- Period routing for payslip manager confirmation: the manager in force on
-- the payslip period end, recorded so later manager changes don't reroute it.
create table if not exists payslip_confirmation_routes (
  payslip_id integer primary key references apprentice_payslips(id),
  manager_user_id text,
  manager_unable_reason text,
  individual_unable_reason text,
  routed_at timestamp not null default now()
);

commit;
