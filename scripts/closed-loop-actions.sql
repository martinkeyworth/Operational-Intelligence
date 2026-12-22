-- Closed-loop actions (22 Dec 2026). Additive only: joint owners, external
-- reference, checklist and the instruction an action came from.
BEGIN;

ALTER TABLE actions ADD COLUMN IF NOT EXISTS co_owner_user_ids text[] NOT NULL DEFAULT '{}';
ALTER TABLE actions ADD COLUMN IF NOT EXISTS external_reference text;
ALTER TABLE actions ADD COLUMN IF NOT EXISTS checklist jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE actions ADD COLUMN IF NOT EXISTS source_note text;

ALTER TABLE actions DROP CONSTRAINT IF EXISTS actions_checklist_is_array;
ALTER TABLE actions ADD CONSTRAINT actions_checklist_is_array CHECK (jsonb_typeof(checklist) = 'array');

ALTER TABLE actions DROP CONSTRAINT IF EXISTS actions_external_reference_len;
ALTER TABLE actions ADD CONSTRAINT actions_external_reference_len CHECK (external_reference IS NULL OR length(external_reference) <= 200);

COMMIT;
