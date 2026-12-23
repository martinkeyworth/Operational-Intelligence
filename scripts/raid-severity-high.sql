-- RAID severity: stored 'critical' -> 'high' (Martin, 23 Dec 2026: no RAG/Critical anywhere,
-- including stored data). Display was remapped in PR #71; this fixes the stored values.
-- Scope: the 16 RAID items stored as 'critical' on 23 Dec 2026 (ids 4-17, 23, 24) only.
-- Idempotent: a second run finds no 'critical' rows, writes no audit rows, and re-creates the
-- same CHECK constraints. Apply with scripts/apply-raid-severity-high.mjs (dry run by default).
BEGIN;

CREATE TEMP TABLE raid_severity_changed ON COMMIT DROP AS
  SELECT id, state FROM raid_items
  WHERE severity = 'critical' AND id IN (4,5,6,7,8,9,10,11,12,13,14,15,16,17,23,24);

INSERT INTO raid_events (item_id, actor, kind, from_state, to_state, reason, detail)
SELECT id, 'Martin instruction 23 Dec 2026 (raid-severity-high)', 'edit', state, state,
       'Severity changed from critical to high: no RAG/Critical in stored data',
       jsonb_build_object('field', 'severity', 'from', 'critical', 'to', 'high', 'migration', 'raid-severity-high')
FROM raid_severity_changed;

UPDATE raid_items r SET severity = 'high', updated_at = now()
FROM raid_severity_changed c WHERE r.id = c.id;

INSERT INTO hr_audit_log (entity, entity_id, action, summary, detail, actor_name)
SELECT 'raid-severity', 'raid-severity-high', 'migrated',
       count(*) || ' RAID item(s) changed from severity critical to high',
       jsonb_build_object('itemIds', jsonb_agg(id ORDER BY id), 'from', 'critical', 'to', 'high'),
       'Martin instruction 23 Dec 2026'
FROM raid_severity_changed
HAVING count(*) > 0;

ALTER TABLE raid_items DROP CONSTRAINT IF EXISTS raid_items_severity_check;
ALTER TABLE raid_items ADD CONSTRAINT raid_items_severity_check CHECK (severity IN ('low', 'medium', 'high'));
ALTER TABLE raid_items DROP CONSTRAINT IF EXISTS raid_items_impact_check;
ALTER TABLE raid_items ADD CONSTRAINT raid_items_impact_check CHECK (impact IN ('low', 'medium', 'high'));
ALTER TABLE raid_items DROP CONSTRAINT IF EXISTS raid_items_likelihood_check;
ALTER TABLE raid_items ADD CONSTRAINT raid_items_likelihood_check CHECK (likelihood IN ('low', 'medium', 'high'));

COMMIT;
