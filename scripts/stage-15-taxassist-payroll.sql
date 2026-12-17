-- Stage 15: TaxAssist weekly payroll requirement (employed staff).
-- NOT APPLIED. Apply to production only with Martin's approval, before the
-- production deploy that should save runs. Additive only.
--
-- Pay week = Sunday -> Saturday, keyed by the Saturday week ending (existing
-- rota convention). One row per (week_end, version). Approved snapshots are
-- immutable: a trigger refuses any change to snapshot/hash/week/version, and an
-- approved row may only move to superseded or sent.
-- Audit entries go to the existing hr_audit_log (entity = 'taxassist-run').

begin;

create table if not exists taxassist_payroll_runs (
  id serial primary key,
  week_start date not null,
  week_end date not null,
  version integer not null check (version >= 1),
  idempotency_key text not null unique,
  status text not null check (status in ('pending_hr', 'changes_requested', 'rejected', 'approved', 'superseded', 'sent')),
  trigger text not null check (trigger in ('scheduled', 'manual', 'regenerate', 'edit')),
  snapshot jsonb not null,
  content_hash text not null,
  created_by_user_id text,
  created_by_name text not null,
  created_at timestamptz not null default now(),
  decision jsonb,
  superseded_by_version integer,
  sent_at timestamptz,
  constraint taxassist_week_is_sun_sat check (week_end - week_start = 6 and extract(dow from week_end) = 6),
  unique (week_end, version)
);

-- At most one scheduled generation per week, whatever retries happen.
create unique index if not exists taxassist_one_scheduled_per_week
  on taxassist_payroll_runs (week_end) where trigger = 'scheduled';

create or replace function taxassist_runs_guard() returns trigger language plpgsql as $$
begin
  if new.snapshot is distinct from old.snapshot or new.content_hash is distinct from old.content_hash
     or new.week_start is distinct from old.week_start or new.week_end is distinct from old.week_end
     or new.version is distinct from old.version or new.idempotency_key is distinct from old.idempotency_key then
    raise exception 'taxassist_payroll_runs: snapshot is immutable; create a new version';
  end if;
  if old.status = 'approved' and new.status not in ('approved', 'superseded', 'sent') then
    raise exception 'taxassist_payroll_runs: approved version can only be superseded or sent';
  end if;
  if old.status = 'approved' and new.decision is distinct from old.decision then
    raise exception 'taxassist_payroll_runs: approval decision is immutable';
  end if;
  if old.status in ('superseded', 'rejected', 'sent') and new.status is distinct from old.status then
    raise exception 'taxassist_payroll_runs: % is final', old.status;
  end if;
  return new;
end $$;

drop trigger if exists taxassist_runs_guard on taxassist_payroll_runs;
create trigger taxassist_runs_guard before update on taxassist_payroll_runs
  for each row execute function taxassist_runs_guard();

create or replace function taxassist_runs_no_delete() returns trigger language plpgsql as $$
begin
  raise exception 'taxassist_payroll_runs is append-only';
end $$;

drop trigger if exists taxassist_runs_no_delete on taxassist_payroll_runs;
create trigger taxassist_runs_no_delete before delete on taxassist_payroll_runs
  for each row execute function taxassist_runs_no_delete();

commit;
