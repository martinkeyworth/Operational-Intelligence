-- Muse intake: production storage. NOT APPLIED.
-- Preview uses the in-memory store (lib/muse/intake-memory-shared.ts) because
-- preview shares the production database. Apply only after review, together
-- with a Postgres adapter implementing the same methods as MemoryIntakeStore.
-- Additive only; no existing table is changed.

BEGIN;

CREATE TABLE IF NOT EXISTS muse_intake_tokens (
  id             text PRIMARY KEY,
  token_hash     text NOT NULL UNIQUE,           -- sha256 of the token; the token itself is never stored
  week_ending    date NOT NULL,
  fact_pack_hash text NOT NULL,
  role           text NOT NULL CHECK (role IN ('ceo','coo','leadership')),
  allowed_types  text[] NOT NULL,
  issuer_user_id text NOT NULL,
  issuer_name    text NOT NULL,
  nonce          text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,
  used_at        timestamptz,
  revoked_at     timestamptz,
  attempts       integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS muse_intake_idempotency (
  token_id        text NOT NULL REFERENCES muse_intake_tokens(id),
  idempotency_key text NOT NULL,
  seen_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (token_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS muse_intake_submissions (
  id                text PRIMARY KEY,
  submission_type   text NOT NULL CHECK (submission_type IN ('coo','ceo','actions','raid','social')),
  week_ending       date NOT NULL,
  fact_pack_hash    text NOT NULL,
  fact_pack_version text NOT NULL,
  prompt_version    text NOT NULL,
  submitted_by      text NOT NULL,
  submitted_name    text NOT NULL,
  submitted_role    text NOT NULL,
  via               text NOT NULL CHECK (via IN ('paste','api')),
  muse_name         text NOT NULL,
  muse_version      text,
  payload           jsonb NOT NULL,              -- validated submission only
  content_hash      text NOT NULL,
  checks            text[] NOT NULL,
  cited_facts       text[] NOT NULL,
  status            text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  created_at        timestamptz NOT NULL DEFAULT now(),
  decided_at        timestamptz,
  decided_by        text,
  decided_name      text,
  CHECK ((status = 'pending') = (decided_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS muse_intake_submissions_content_live
  ON muse_intake_submissions (content_hash) WHERE status <> 'rejected';
CREATE INDEX IF NOT EXISTS muse_intake_submissions_week ON muse_intake_submissions (week_ending, submission_type, status);

CREATE TABLE IF NOT EXISTS muse_intake_register (
  id            text PRIMARY KEY,
  submission_id text NOT NULL REFERENCES muse_intake_submissions(id),
  week_ending   date NOT NULL,
  action        jsonb NOT NULL,
  approved_by   text NOT NULL,
  approved_at   timestamptz NOT NULL
);

-- Codes and ids only: never tokens, secrets or raw bodies.
CREATE TABLE IF NOT EXISTS muse_intake_audit (
  id     bigserial PRIMARY KEY,
  at     timestamptz NOT NULL DEFAULT now(),
  kind   text NOT NULL,
  actor  text NOT NULL,
  ref    text,
  codes  text[] NOT NULL DEFAULT '{}'
);

CREATE OR REPLACE FUNCTION muse_intake_audit_no_change() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'muse_intake_audit is append-only'; END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS muse_intake_audit_append_only ON muse_intake_audit;
CREATE TRIGGER muse_intake_audit_append_only BEFORE UPDATE OR DELETE ON muse_intake_audit
  FOR EACH ROW EXECUTE FUNCTION muse_intake_audit_no_change();

COMMIT;
