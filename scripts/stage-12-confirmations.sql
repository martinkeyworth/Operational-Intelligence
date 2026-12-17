-- Stage 12 amend: confirmation attestations, dual-role confirmations, subletting audit fields.
-- NOT APPLIED. Additive only; safe to run once. Apply before merging the code that uses it.
begin;

create table if not exists confirmation_attestations (
  id serial primary key,
  scope text not null check (scope in ('site-confirmation','takings-manager','payslip-manager','holiday-approval')),
  record_key text not null,
  period text not null,
  version text not null,
  text text not null,
  attested_by_user_id text not null,
  attested_by_name text not null,
  attested_at timestamptz not null default now(),
  values_json jsonb not null default '{}'::jsonb,
  values_fingerprint text not null,
  invalidated_at timestamptz,
  -- Which covered values changed, when invalidated by a later edit (re-attestation).
  invalidated_fields jsonb
);
alter table confirmation_attestations add column if not exists invalidated_fields jsonb;
alter table confirmation_attestations drop constraint if exists confirmation_attestations_scope_check;
alter table confirmation_attestations add constraint confirmation_attestations_scope_check
  check (scope in ('site-confirmation','takings-manager','payslip-manager','holiday-approval'));
create index if not exists confirmation_attestations_record_idx on confirmation_attestations (record_key, attested_at desc);
create unique index if not exists confirmation_attestations_live_uniq
  on confirmation_attestations (record_key) where invalidated_at is null;

create table if not exists role_confirmations (
  id serial primary key,
  site_id integer not null,
  week_ending date not null,
  user_id text not null,
  role text not null check (role in ('barber','site-manager')),
  attested boolean not null default false,
  confirmed_at timestamptz not null default now(),
  withdrawn_at timestamptz
);
create unique index if not exists role_confirmations_live_uniq
  on role_confirmations (site_id, week_ending, user_id, role) where withdrawn_at is null;

alter table subletting_takings add column if not exists updated_at timestamptz;
alter table subletting_takings add column if not exists confirmed_by_user_id text;
alter table subletting_takings add column if not exists confirmed_at timestamptz;

-- Rota-driven holiday deduction: the manager's confirmed reason for a rostered
-- day off, plus the hours snapshot taken when a deduction is applied so later
-- rota/contract changes can't rewrite history. Append-only via withdrawn_at.
create table if not exists holiday_day_reasons (
  id serial primary key,
  barber_id integer not null references barbers(id),
  day date not null,
  reason text not null check (reason in ('worked','holiday','recognised-holiday','sickness','other-authorised','unauthorised')),
  rostered_hours numeric(6,2) not null,
  rota_source text,
  hours_deducted numeric(6,2) not null default 0,
  rule_version text not null,
  confirmed_by_user_id text not null,
  confirmed_by_name text not null,
  confirmed_at timestamptz not null default now(),
  withdrawn_at timestamptz
);
create unique index if not exists holiday_day_reasons_live_uniq
  on holiday_day_reasons (barber_id, day) where withdrawn_at is null;

commit;
