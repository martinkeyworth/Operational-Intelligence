-- Decision layer: append-only decision audit log + notification ledger.
-- Additive only (new tables). Apply before the merge deploys.
begin;

create table if not exists decision_events (
  id bigserial primary key,
  decision_id text not null,
  type text not null check (type in ('decided', 'sub-item-resolved', 'decide-by-set')),
  actor_email text not null,
  at timestamptz not null,
  payload jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists decision_events_decision_idx on decision_events (decision_id, id);
-- One "decided" per decision instance (recurring instances carry their own id).
create unique index if not exists decision_events_one_decided on decision_events (decision_id) where type = 'decided';

create or replace function decision_events_no_change() returns trigger language plpgsql as $$
begin
  raise exception 'decision_events is append-only';
end $$;
drop trigger if exists decision_events_append_only on decision_events;
create trigger decision_events_append_only before update or delete on decision_events
  for each row execute function decision_events_no_change();

-- One row per notice sent (idempotency for the daily decisions-notify step).
create table if not exists decision_notifications (
  id bigserial primary key,
  notice_key text not null unique,
  decision_id text not null,
  recipient text not null,
  stage text not null check (stage in ('request', 'overdue', 'escalation')),
  sent_at timestamptz not null default now()
);

insert into schema_migrations (id, file, checksum, applied_by, description, notes)
values (
  'decision-layer',
  'scripts/decision-layer.sql',
  'decision-layer/1',
  current_user,
  'Decision layer: append-only decision_events audit log + decision_notifications ledger',
  'Additive, new tables only. Seeds: pipeline-approval decided by Luke+Cosmin 21 Dec 2026.'
)
on conflict (id) do nothing;
commit;
