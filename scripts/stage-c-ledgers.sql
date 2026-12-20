-- Stage C: schema migration ledger + cron run ledger + payslip Blob pointer.
-- STATUS: NOT APPLIED to production. Preview shares the production database,
-- so this file must only be run after Martin approves, by a human, against
-- production (or against a disposable branch for rehearsal).
--
-- Additive and idempotent: every statement is IF NOT EXISTS / ON CONFLICT DO
-- NOTHING. Nothing is dropped, deleted, truncated or rewritten. Re-running it
-- is a no-op (rehearsed twice on an in-memory Postgres, fingerprints equal).

begin;

create table if not exists schema_migrations (
  id                 text primary key,
  file               text not null,
  checksum           text not null,
  description        text,
  applied_at         timestamptz not null default now(),
  applied_by         text not null,
  before_fingerprint text,
  after_fingerprint  text,
  before_counts      jsonb,
  after_counts       jsonb,
  notes              text
);

create table if not exists cron_runs (
  id            bigserial primary key,
  job           text not null,
  route         text not null,
  started_at    timestamptz not null default now(),
  finished_at   timestamptz,
  status        text not null default 'running'
                check (status in ('running', 'ok', 'skipped', 'error')),
  http_status   integer,
  duration_ms   integer,
  error_summary text,
  deployment    text
);

create index if not exists cron_runs_job_started_idx on cron_runs (job, started_at desc);
create index if not exists cron_runs_started_idx on cron_runs (started_at desc);

-- Pointer for the (flag-gated, OFF by default) private Blob copy of a payslip
-- PDF. Nullable; the existing bytea column stays the source of truth.
do $$
begin
  if to_regclass('public.apprentice_payslips') is not null then
    alter table apprentice_payslips add column if not exists pdf_blob_pathname text;
  end if;
end
$$;

insert into schema_migrations (id, file, checksum, description, applied_by, notes)
values (
  'stage-c-ledgers',
  'scripts/stage-c-ledgers.sql',
  'stage-c-ledgers/1',
  'Schema migration ledger, cron run ledger, payslip Blob pointer column',
  current_user,
  'Historical scripts are recorded as baseline rows by scripts/stage-c-ledger-baseline.ts after approval.'
)
on conflict (id) do nothing;

commit;
