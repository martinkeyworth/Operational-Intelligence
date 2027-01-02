-- First-run sign-in (Build 2). Additive only.
--  * barbers.email: the address a sign-in invite may go to (person record).
--  * password_setup_requirements: one row per login that must set its own
--    password — 'invite' (created by an admin, no password yet) or 'admin-set'
--    (an admin typed the password; forced change on first sign-in).
-- Existing logins get no row, so nobody who already signs in is affected.

ALTER TABLE barbers ADD COLUMN IF NOT EXISTS email text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'barbers_email_format') THEN
    ALTER TABLE barbers ADD CONSTRAINT barbers_email_format
      CHECK (email IS NULL OR (email = lower(btrim(email)) AND email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS barbers_email_uniq ON barbers (email) WHERE email IS NOT NULL;

CREATE TABLE IF NOT EXISTS password_setup_requirements (
  user_id            text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  reason             text NOT NULL CHECK (reason IN ('invite', 'admin-set')),
  barber_id          integer REFERENCES barbers(id) ON DELETE SET NULL,
  created_by_user_id text,
  created_by_name    text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  cleared_at         timestamptz,
  cleared_reason     text
);
