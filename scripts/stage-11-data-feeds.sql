-- Stage 11: automated data feeds.
-- STATUS: NOT APPLIED. Additive only (new tables + indexes); touches no existing table.
-- Until applied, /feeds renders every external feed as "not connected", the intake
-- API answers 503, and the poll job is a no-op. Apply only after Martin approves.

begin;

-- Intake queue: one row per normalised item, keyed for idempotency.
create table if not exists feed_queue (
  id bigserial primary key,
  dedupe_key text not null unique,
  source text not null,
  state text not null default 'received'
    check (state in ('received','queued','processing','processed','failed','dead-letter')),
  attempts integer not null default 0,
  next_attempt_at timestamptz,
  last_error text,
  -- Minimised normalised item only (allowlisted fields; no names, text or contact data).
  item jsonb not null,
  body_hash text not null,
  connector_identity text not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  record_id bigint
);
create index if not exists feed_queue_state_idx on feed_queue (state, next_attempt_at);
create index if not exists feed_queue_source_idx on feed_queue (source, received_at desc);

-- Every accepted snapshot/event, with provenance. History is kept; KPIs pick the newest as-of.
create table if not exists feed_records (
  id bigserial primary key,
  dedupe_key text not null unique,
  source text not null,
  kind text not null check (kind in ('metric','event')),
  metric text not null,
  dimension text not null default 'all',
  external_id text not null,
  version text,
  content_hash text not null,
  value numeric not null,
  as_of timestamptz not null,
  fetched_at timestamptz,
  received_at timestamptz not null default now(),
  connector_identity text not null,
  -- Reference to the raw request (sha256 of body) rather than the raw payload itself.
  payload_ref text not null,
  queue_id bigint references feed_queue(id),
  outcome text not null default 'accepted'
);
create index if not exists feed_records_metric_idx on feed_records (metric, dimension, as_of desc);
create index if not exists feed_records_source_idx on feed_records (source, as_of desc);

-- Adapter poll runs (in-app adapters only), for failing detection.
create table if not exists feed_runs (
  id bigserial primary key,
  source text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  ok boolean,
  items integer not null default 0,
  error text
);
create index if not exists feed_runs_source_idx on feed_runs (source, started_at desc);

-- Manual fallback values: only for KPIs whose source has no API/intake path.
create table if not exists feed_manual_values (
  id bigserial primary key,
  kpi_key text not null,
  value numeric not null check (value >= 0),
  as_of date not null,
  review_by date not null,
  owner_email text not null,
  reason_no_api text not null,
  source_note text not null,
  entered_by_user_id text not null,
  entered_by_name text not null,
  entered_at timestamptz not null default now(),
  superseded_by_id bigint references feed_manual_values(id),
  check (review_by > as_of)
);
create index if not exists feed_manual_values_kpi_idx on feed_manual_values (kpi_key, as_of desc);

-- Open feed exceptions (stale / failing / not connected / awaiting data), one open row per feed+kind.
create table if not exists feed_exceptions (
  id bigserial primary key,
  source text not null,
  kind text not null check (kind in ('stale','failing','not-connected','awaiting-data')),
  severity text not null,
  route_to text[] not null,
  detail text not null,
  opened_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  resolved_at timestamptz
);
create unique index if not exists feed_exceptions_open_uniq on feed_exceptions (source, kind) where resolved_at is null;

-- Append-only audit for manual entries, replays and supersessions.
create table if not exists feed_audit_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor_user_id text,
  actor_name text not null,
  action text not null,
  detail jsonb not null default '{}'::jsonb
);

commit;
